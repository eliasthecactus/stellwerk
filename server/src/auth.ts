import { timeZone } from './day.js';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Type } from 'typebox';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import crypto from 'node:crypto';
import { all, one, run, tx, parse } from './db.js';
import type { ApiTokenRow, SessionRow, UserRow } from './rows.js';
import { config } from './config.js';
import {
  hashPassword,
  hashPasswordSync,
  hmac,
  now,
  randomToken,
  safeEqual,
  sha256,
  uuid,
  verifyPassword,
} from './crypto.js';
import { HttpError, actorOf, authed, badRequest, isEmail, pathOf, type AuthUser } from './http.js';
import type { PersonalToken } from './shared.js';
import { audit } from './services/audit.js';
import { absenceLog, absenceOf, setAbsence } from './services/absence.js';
import { checkedFetch } from './services/requests.js';
import { getSettings, publicBranding, ssoDomains } from './services/settings.js';
import { verifySecondFactor } from './services/totp.js';
import { Emptyable, Id, IdParams, IsoDate, Nullable, Password, Text, everybody, type App } from './schemas.js';
import { asksForNothing } from './validation.js';

const SESSION_COOKIE = 'sw_session';
const OIDC_COOKIE = 'sw_oidc';
export const TOKEN_PREFIX = 'swk_';

export function loadUser(id: string, via: AuthUser['via']): AuthUser | null {
  const u = one<Pick<UserRow, 'id' | 'email' | 'name' | 'locale' | 'active'>>(
    'SELECT id, email, name, locale, active FROM users WHERE id = ?',
    id,
  );
  if (!u || !u.active) return null;
  const groups = all<{ group_id: string }>('SELECT group_id FROM group_members WHERE user_id = ?', id).map(
    (g) => g.group_id,
  );
  const roles = all<{ permissions: string }>(
    `SELECT r.permissions FROM roles r WHERE r.id IN (SELECT role_id FROM user_roles WHERE user_id = ?)
       OR r.id IN (SELECT gr.role_id FROM group_roles gr JOIN group_members gm ON gm.group_id = gr.group_id WHERE gm.user_id = ?)`,
    id,
    id,
  );
  const permissions = [...new Set(roles.flatMap((r) => parse<string[]>(r.permissions, [])))];
  return { id: u.id, email: u.email, name: u.name, locale: u.locale, permissions, groups, via };
}

export function createSession(reply: FastifyReply, userId: string, req: FastifyRequest): void {
  const token = randomToken(32);
  const expires = new Date(Date.now() + config.sessionHours * 3_600_000);
  run(
    'INSERT INTO sessions (id, user_id, created_at, expires_at, ip, user_agent) VALUES (?,?,?,?,?,?)',
    sha256(token),
    userId,
    now(),
    expires.toISOString(),
    req.ip,
    String(req.headers['user-agent'] || '').slice(0, 300),
  );
  run('UPDATE users SET last_login_at = ? WHERE id = ?', now(), userId);
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    expires,
  });
}

export function createApiToken(
  userId: string | null,
  name: string,
  kind: 'personal' | 'scim',
  expiresAt: string | null = null,
) {
  const token = TOKEN_PREFIX + randomToken(32);
  const id = uuid();
  run(
    'INSERT INTO api_tokens (id, user_id, name, kind, token_hash, prefix, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?)',
    id,
    userId,
    name,
    kind,
    sha256(token),
    token.slice(0, 10),
    now(),
    expiresAt,
  );
  return { id, token };
}

/** Returns the token row for a bearer token, or null. */
export function findToken(header: string | undefined): ApiTokenRow | null {
  if (!header?.toLowerCase().startsWith('bearer ')) return null;
  const t = one<ApiTokenRow>('SELECT * FROM api_tokens WHERE token_hash = ?', sha256(header.slice(7).trim()));
  if (!t || (t.expires_at && t.expires_at < now())) return null;
  if (!t.last_used_at || t.last_used_at < new Date(Date.now() - 60_000).toISOString())
    run('UPDATE api_tokens SET last_used_at = ? WHERE id = ?', now(), t.id);
  return t;
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function authenticate(req: FastifyRequest): void {
  req.user = null;
  const token = findToken(req.headers.authorization);
  if (token) {
    if (token.kind === 'personal' && token.user_id) req.user = loadUser(token.user_id, 'token');
    return;
  }
  // A request that presents a bearer token is judged by the access rules for the API. It must not fall back to the
  // browser session, or a made-up token would carry a session past the rules for the web app.
  const path = pathOf(req);
  if (/^bearer\s/i.test(req.headers.authorization ?? '') && !path.startsWith('/api/auth/')) return;
  const cookie = req.cookies[SESSION_COOKIE];
  if (!cookie) return;
  const s = one<SessionRow>('SELECT * FROM sessions WHERE id = ?', sha256(cookie));
  if (!s || s.expires_at < now()) return;
  // Browser sessions must send a custom header on writes. Other sites cannot add it, which stops request forgery.
  if (MUTATING.has(req.method) && path.startsWith('/api/') && !req.headers['x-requested-with'])
    throw new HttpError(403, 'Missing X-Requested-With header');
  req.user = loadUser(s.user_id, 'session');
}

// ---------- OpenID Connect ----------

type Discovery = { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string };
let discoveryCache: { issuer: string; doc: Discovery; jwks: ReturnType<typeof createRemoteJWKSet>; at: number } | null =
  null;

async function discover(issuer: string) {
  if (discoveryCache && discoveryCache.issuer === issuer && Date.now() - discoveryCache.at < 3_600_000)
    return discoveryCache;
  const res = await checkedFetch(`${issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`OpenID discovery failed (${res.status})`);
  const doc = (await res.json()) as Discovery;
  if (!doc.authorization_endpoint || !doc.token_endpoint || !doc.jwks_uri)
    throw new Error('OpenID discovery document is incomplete');
  const jwks = createRemoteJWKSet(new URL(doc.jwks_uri), { [customFetch]: checkedFetch });
  discoveryCache = { issuer, doc, jwks, at: Date.now() };
  return discoveryCache;
}

const redirectUri = () => `${config.baseUrl}/api/auth/oidc/callback`;

/** Finds or creates the local user for a verified identity and brings group memberships in line with the token. */
export function provisionSsoUser(claims: Record<string, unknown>): string {
  const o = getSettings().auth.oidc;
  const externalId = String(claims.oid || claims.sub || '');
  const email = String(claims.email || claims.preferred_username || claims.upn || '').toLowerCase();
  const name = String(claims.name || [claims.given_name, claims.family_name].filter(Boolean).join(' ') || email);
  if (!externalId) throw new Error('The identity provider did not send a subject');
  // An account that is made here has no more than its id until it is read again.
  let user: (Pick<UserRow, 'id' | 'active'> & Partial<UserRow>) | undefined = one<UserRow>(
    'SELECT * FROM users WHERE external_id = ?',
    externalId,
  );
  if (!user && isEmail(email)) {
    // Matching by address links an account on its first sign-in. An account that is already linked to another
    // identity is not handed to whoever arrives with the same address, and an unverified address links nothing.
    // Provisioned accounts carry the identifier of the provisioning, which need not be the subject of the token.
    const byEmail = one<UserRow>('SELECT * FROM users WHERE email = ?', email);
    if (byEmail) {
      if (claims.email_verified === false || claims.email_verified === 'false')
        throw new Error('The identity provider has not verified your email address');
      if (byEmail.external_id && byEmail.source !== 'scim')
        throw new Error(
          'This email address belongs to an account that is linked to another identity. Ask an administrator.',
        );
      user = byEmail;
    }
  }
  // The emergency administrator never signs in through the identity provider, so it works when single sign-on does not.
  if (email === config.adminEmail || user?.email === config.adminEmail)
    throw new Error(`${config.adminEmail} is the emergency administrator and signs in with its password.`);
  const sysActor = { id: null, label: 'Single sign-on' };
  if (!user) {
    if (!o.autoProvision) throw new Error('Your account has not been set up in this application yet');
    if (!isEmail(email)) throw new Error('The identity provider did not send an email address');
    const id = uuid();
    run(
      "INSERT INTO users (id, email, name, active, external_id, source, created_at, updated_at) VALUES (?,?,?,1,?,'oidc',?,?)",
      id,
      email,
      name,
      externalId,
      now(),
      now(),
    );
    if (o.defaultGroupId && one('SELECT 1 FROM groups WHERE id = ?', o.defaultGroupId))
      run("INSERT OR IGNORE INTO group_members (group_id, user_id, source) VALUES (?,?,'local')", o.defaultGroupId, id);
    audit({
      actor: sysActor,
      action: 'user.created',
      entityType: 'user',
      entityId: id,
      summary: `${email} (first sign-in)`,
    });
    user = { id, active: 1 };
  } else {
    if (!user.active) throw new Error('Your account is disabled');
    run(
      'UPDATE users SET external_id = COALESCE(external_id, ?), name = ?, updated_at = ? WHERE id = ?',
      externalId,
      name || user.name,
      now(),
      user.id,
    );
  }
  const claim = claims[o.groupsClaim];
  if (Array.isArray(claim)) {
    tx(() => {
      run("DELETE FROM group_members WHERE user_id = ? AND source = 'oidc'", user.id);
      for (const g of claim) {
        const group = one<{ id: string }>(
          'SELECT id FROM groups WHERE external_id = ? OR name = ?',
          String(g),
          String(g),
        );
        if (group)
          run("INSERT OR IGNORE INTO group_members (group_id, user_id, source) VALUES (?,?,'oidc')", group.id, user.id);
      }
    });
  }
  return user.id;
}

/** Where to go after signing in: a path inside this application, never another site. */
export const safeNext = (v: unknown): string =>
  typeof v === 'string' &&
  v.length <= 2000 &&
  /^\/(?![/\\])/.test(v) &&
  !/[\\\x00-\x1f]/.test(v) &&
  !v.startsWith('/login') &&
  !v.startsWith('/api/')
    ? v
    : '/';

function signState(payload: object): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${hmac('oidc:' + body)}`;
}
/** What `signState` packed when the sign-in started. */
type SavedState = { state: string; nonce: string; verifier: string; next: string; exp: number };
function readState(value: string | undefined): SavedState | null {
  if (!value) return null;
  const [body, sig] = value.split('.');
  if (!body || !sig || !safeEqual(sig, hmac('oidc:' + body))) return null;
  const p = parse<SavedState | null>(Buffer.from(body, 'base64url').toString(), null);
  return p && p.exp > Date.now() ? p : null;
}

/** How someone with this address signs in. */
export function signInMethod(email: string): 'password' | 'sso' {
  const s = getSettings().auth;
  if (email === config.adminEmail) return 'password';
  const sso = s.oidc.enabled;
  if (sso && ssoDomains().includes(email.split('@')[1])) return 'sso';
  if (s.localEnabled) return 'password';
  if (sso) return 'sso';
  return 'password';
}

/**
 * Sets a new password only if the stored one is still `was`. The new hash is computed while other requests run, so
 * somebody may have set another password since the current one was checked.
 */
export function replacePassword(userId: string, was: string | null, hashed: string): boolean {
  return (
    run(
      'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ? AND password_hash IS ?',
      hashed,
      now(),
      userId,
      was,
    ).changes > 0
  );
}

export function ensureAdmin(logger: { warn: (m: string) => void }): void {
  if (one('SELECT 1 FROM users LIMIT 1')) return;
  const password = config.adminPassword || randomToken(12);
  const id = uuid();
  run(
    "INSERT INTO users (id, email, name, password_hash, active, source, created_at, updated_at) VALUES (?,?,?,?,1,'local',?,?)",
    id,
    config.adminEmail,
    'Administrator',
    hashPasswordSync(password),
    now(),
    now(),
  );
  const role = one<{ id: string }>("SELECT id FROM roles WHERE name = 'Administrator'");
  if (role) run('INSERT INTO user_roles (user_id, role_id) VALUES (?,?)', id, role.id);
  if (!config.adminPassword)
    logger.warn(
      `\n\n  First start: created administrator ${config.adminEmail} with password ${password}\n  Sign in and change it. This message is shown only once.\n`,
    );
}

/** What the profile page shows about the own account. */
function account(userId: string) {
  const row = one<Pick<UserRow, 'password_hash' | 'notify_assigned' | 'notify_due' | 'totp_enabled' | 'totp_recovery'>>(
    'SELECT password_hash, notify_assigned, notify_due, totp_enabled, totp_recovery FROM users WHERE id = ?',
    userId,
  );
  return {
    hasPassword: !!row?.password_hash,
    notifyAssigned: !!row?.notify_assigned,
    notifyDue: !!row?.notify_due,
    totpEnabled: !!row?.totp_enabled,
    recoveryCodesLeft: row?.totp_enabled ? parse<string[]>(row.totp_recovery, []).length : 0,
    absence: absenceOf(userId),
  };
}

// What the sign-in page sends. The address is taken as it was typed, spaces around it included, and the page has its
// own words for one that is none: so it is plain text here, and the handlers look at it.
const Address = Type.Object({ email: Type.String({ description: 'The address as it was typed' }) });

const SignIn = Type.Object({
  email: Text(500, 'The address of the account'),
  password: Password(),
  code: Type.Optional(
    Nullable(
      Type.String({ maxLength: 100 }),
      'Code from the authenticator app or a recovery code, for accounts with a second factor. Without it the answer is 401 with `details.totp`.',
    ),
  ),
});

const SingleSignOn = Type.Object({
  login_hint: Type.Optional(
    Type.String({
      description: 'The address to sign in with. An email address is passed on to the identity provider.',
    }),
  ),
  next: Type.Optional(Type.String({ description: 'The page of the app to open after the sign-in' })),
});

// What the identity provider sends along. Everything else it adds is not read.
const SignedInElsewhere = Type.Object({
  code: Type.Optional(Type.String({ description: 'What the identity provider hands out for a sign-in that worked' })),
  state: Type.Optional(Type.String({ description: 'What the server sent along when it started the sign-in' })),
  error: Type.Optional(Type.String({ description: 'Why the sign-in did not work' })),
  error_description: Type.Optional(Type.String()),
});

const AccountChange = Type.Object({
  name: Type.Optional(Text(200)),
  locale: Type.Optional(
    Type.Union([Type.Literal('en'), Type.Literal('de'), Type.Null()], {
      description: 'The language of the interface. null: the one of the organisation',
    }),
  ),
  notifyAssigned: Type.Optional(Type.Boolean({ description: 'A mail when something is assigned' })),
  notifyDue: Type.Optional(Type.Boolean({ description: 'Reminders and the weekly summary' })),
  deputyId: Type.Optional(Emptyable(Id, 'Who stands in during an absence. null or empty text: nobody')),
  absentFrom: Type.Optional(Emptyable(IsoDate, 'The first day away. null or empty text clears it')),
  absentUntil: Type.Optional(Emptyable(IsoDate, 'The last day away. null or empty text clears it')),
});

const PasswordChange = Type.Object({
  currentPassword: Type.Optional(
    Type.String({ maxLength: 1000, format: 'password', description: 'Needed when the account has a password' }),
  ),
  newPassword: Password('At least 10 characters, not counting spaces around it'),
});

const NewToken = Type.Object({
  name: Text(100),
  expiresInDays: Type.Optional(
    Nullable(
      Type.Integer({ minimum: 0 }),
      'After how many days the token stops working. 0, null or left out: it does not expire',
    ),
  ),
});

export function registerAuth(app: App): void {
  app.decorateRequest('user', null);
  app.addHook('onRequest', async (req) => {
    authenticate(req);
  });
  // A route whose schema names what it takes has its request checked before its handler runs. Somebody who is not
  // signed in is told that first, and learns nothing about what the route expects. A route for everybody says so in
  // its schema: `security: []`.
  app.addHook('preValidation', async (req) => {
    const { schema, url } = req.routeOptions;
    if (!schema || !(schema.body || schema.querystring || schema.params || schema.headers)) return;
    // Provisioning has no user: it asks for a token of its own, in a hook of its own that has run by now. The
    // address is the one the route was registered under, not the one that was typed.
    if (url?.startsWith('/scim/')) return;
    if (!(Array.isArray(schema.security) && !schema.security.length)) authed(req);
    // A call without any body, to a route that asks for nothing in it, is one with an empty body.
    if (req.body === undefined && asksForNothing(schema.body)) req.body = {};
  });

  const signInPage = {
    schema: {
      summary: 'What the sign-in page needs: name, branding, language, time zone and the sign-in methods',
      security: everybody,
    },
  };
  app.get('/api/auth/config', signInPage, async () => {
    const s = getSettings();
    return {
      version: config.version,
      orgName: s.general.orgName,
      branding: publicBranding(),
      locale: s.general.locale,
      // Which day it is for the server. The web app marks what is overdue by the same day.
      timeZone: timeZone(),
      localEnabled: s.auth.localEnabled,
      oidc: {
        enabled: s.auth.oidc.enabled && !!s.auth.oidc.issuer && !!s.auth.oidc.clientId,
        buttonLabel: s.auth.oidc.buttonLabel,
      },
    };
  });

  /**
   * Tells the sign-in page what to ask for after the email address: a password, or a redirect to single sign-on.
   * The answer depends only on the address and the settings, not on whether an account exists.
   */
  const howToSignIn = {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: {
      summary: 'How someone with this address signs in: password or single sign-on',
      security: everybody,
      body: Address,
    },
  };
  app.post('/api/auth/discover', howToSignIn, async (req) => {
    const email = req.body.email.trim().toLowerCase();
    if (!isEmail(email)) throw badRequest('Enter an email address');
    return { method: signInMethod(email) };
  });

  const passwordSignIn = {
    config: { rateLimit: { max: 10, timeWindow: '5 minutes' } },
    schema: {
      summary: 'Sign in with email and password; sets the session cookie',
      security: everybody,
      body: SignIn,
    },
  };
  app.post('/api/auth/login', passwordSignIn, async (req, reply) => {
    const body = req.body;
    const email = body.email.trim().toLowerCase();
    // The emergency administrator may always use its password, also when password sign-in is switched off.
    if (!getSettings().auth.localEnabled && email !== config.adminEmail)
      throw new HttpError(403, 'Password sign-in is disabled. Use single sign-on.');
    // Addresses of a single sign-on domain go through the identity provider, also when passwords are allowed for others.
    if (signInMethod(email) === 'sso') throw new HttpError(403, 'This address signs in with single sign-on.');
    // Cut as it is where a password is set, so that the two always agree.
    const password = body.password.trim();
    const found = one<{ password_hash: string | null }>('SELECT password_hash FROM users WHERE email = ?', email);
    const matches = await verifyPassword(
      password,
      found?.password_hash ?? 'scrypt$32768$AAAAAAAAAAAAAAAAAAAAAA==$' + 'A'.repeat(86) + '==',
    );
    // Read after the check: it ran on another thread, and the account may have been disabled or its password changed meanwhile.
    const u = one<UserRow>('SELECT * FROM users WHERE email = ?', email);
    const ok = matches && !!u && u.password_hash === found?.password_hash;
    if (!u || !ok || !u.active) {
      audit({
        actor: { id: u?.id ?? null, label: email, ip: req.ip },
        action: 'auth.login_failed',
        entityType: 'user',
        entityId: u?.id,
        summary: email,
      });
      throw new HttpError(401, 'Email or password is not correct');
    }
    // The second factor is asked for only after the password was right, so it tells nobody which accounts have one.
    let second = '';
    if (u.totp_enabled) {
      if (body.code === undefined || body.code === null || body.code === '')
        throw new HttpError(401, 'Enter the code from your authenticator app', { totp: true });
      const how = verifySecondFactor(u.id, body.code);
      if (!how) {
        audit({
          actor: { id: u.id, label: email, ip: req.ip },
          action: 'auth.login_failed',
          entityType: 'user',
          entityId: u.id,
          summary: `${email} (second factor)`,
        });
        throw new HttpError(401, 'The code is not correct', { totp: true });
      }
      second = how === 'recovery' ? ' with a recovery code' : ' with second factor';
    }
    createSession(reply, u.id, req);
    audit({
      actor: { id: u.id, label: u.name, ip: req.ip },
      action: 'auth.login',
      entityType: 'user',
      entityId: u.id,
      summary: `Password sign-in${second}`,
    });
    return { ok: true };
  });

  app.post('/api/auth/logout', { schema: { summary: 'End the browser session' } }, async (req, reply) => {
    const cookie = req.cookies[SESSION_COOKIE];
    if (cookie) run('DELETE FROM sessions WHERE id = ?', sha256(cookie));
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  const ssoStart = {
    schema: {
      summary: 'Start single sign-on: redirects to the identity provider',
      security: everybody,
      querystring: SingleSignOn,
      answers: { 302: 'Redirect' },
    },
  };
  app.get('/api/auth/oidc/login', ssoStart, async (req, reply) => {
    const hint = req.query.login_hint ?? '';
    const o = getSettings().auth.oidc;
    if (!o.enabled) throw new HttpError(404, 'Single sign-on is not enabled');
    let doc: Discovery;
    try {
      ({ doc } = await discover(o.issuer));
    } catch (err) {
      // Back to the sign-in page with a message, where the emergency administrator can still use the password.
      req.log.warn({ err }, 'Identity provider not reachable');
      return reply.redirect(
        `/login?error=${encodeURIComponent('Single sign-on is not reachable right now. Try again later.')}${isEmail(hint) ? `&email=${encodeURIComponent(hint)}` : ''}`,
      );
    }
    const state = randomToken(16),
      nonce = randomToken(16),
      verifier = randomToken(32);
    reply.setCookie(
      OIDC_COOKIE,
      signState({ state, nonce, verifier, next: safeNext(req.query.next), exp: Date.now() + 600_000 }),
      { path: '/api/auth/oidc', httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, maxAge: 600 },
    );
    const url = new URL(doc.authorization_endpoint);
    url.search = new URLSearchParams({
      client_id: o.clientId,
      response_type: 'code',
      redirect_uri: redirectUri(),
      scope: o.scopes,
      state,
      nonce,
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      ...(isEmail(hint) ? { login_hint: hint.toLowerCase() } : {}),
    }).toString();
    return reply.redirect(url.toString());
  });

  const ssoReturn = {
    schema: {
      summary: 'Where the identity provider sends the browser back to',
      security: everybody,
      querystring: SignedInElsewhere,
      answers: { 302: 'Redirect into the app, or to the sign-in page with an error' },
    },
  };
  app.get('/api/auth/oidc/callback', ssoReturn, async (req, reply) => {
    const fail = (message: string) => reply.redirect(`/login?error=${encodeURIComponent(message)}`);
    try {
      const o = getSettings().auth.oidc;
      if (!o.enabled) return fail('Single sign-on is not enabled');
      const q = req.query;
      if (q.error) return fail(q.error_description || q.error);
      const saved = readState(req.cookies[OIDC_COOKIE]);
      reply.clearCookie(OIDC_COOKIE, { path: '/api/auth/oidc' });
      if (!saved || !q.state || !safeEqual(saved.state, q.state) || !q.code)
        return fail('The sign-in attempt expired. Please try again.');
      const d = await discover(o.issuer);
      const res = await checkedFetch(d.doc.token_endpoint, {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: q.code,
          redirect_uri: redirectUri(),
          client_id: o.clientId,
          client_secret: o.clientSecret,
          code_verifier: saved.verifier,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const tokens: { id_token?: string; error_description?: string } = await res.json().catch(() => ({}));
      if (!res.ok || !tokens.id_token)
        return fail(tokens.error_description || 'The identity provider rejected the sign-in');
      const { payload } = await jwtVerify(tokens.id_token, d.jwks, { issuer: d.doc.issuer, audience: o.clientId });
      if (payload.nonce !== saved.nonce) return fail('The sign-in response could not be verified');
      const userId = provisionSsoUser(payload);
      createSession(reply, userId, req);
      audit({
        actor: { id: userId, label: String(payload.name || payload.email || userId), ip: req.ip },
        action: 'auth.login',
        entityType: 'user',
        entityId: userId,
        summary: 'Single sign-on',
      });
      return reply.redirect(safeNext(saved.next));
    } catch (err) {
      req.log.warn({ err }, 'OIDC sign-in failed');
      return fail((err as Error | undefined)?.message || 'Single sign-on failed');
    }
  });

  const user = { 200: { description: 'User' } };

  app.get('/api/me', { schema: { summary: 'Current user and permissions', answers: user } }, async (req) => {
    const u = authed(req);
    return { ...u, ...account(u.id) };
  });

  const changeAccount = {
    summary: 'Change name, language, which mails to get, and deputy and absence',
    body: AccountChange,
    answers: user,
  };
  app.patch('/api/me', { schema: changeAccount }, async (req) => {
    const u = authed(req);
    const body = req.body;
    if (body.name !== undefined)
      run('UPDATE users SET name = ?, updated_at = ? WHERE id = ?', body.name.trim(), now(), u.id);
    if (body.locale !== undefined) run('UPDATE users SET locale = ? WHERE id = ?', body.locale, u.id);
    if (body.notifyAssigned !== undefined)
      run('UPDATE users SET notify_assigned = ? WHERE id = ?', body.notifyAssigned ? 1 : 0, u.id);
    if (body.notifyDue !== undefined) run('UPDATE users SET notify_due = ? WHERE id = ?', body.notifyDue ? 1 : 0, u.id);
    if (body.deputyId !== undefined || body.absentFrom !== undefined || body.absentUntil !== undefined) {
      setAbsence(u.id, body);
      audit({
        actor: actorOf(req),
        action: 'user.absence',
        entityType: 'user',
        entityId: u.id,
        summary: u.email,
        details: absenceLog(u.id),
      });
    }
    return { ...loadUser(u.id, u.via), ...account(u.id) };
  });

  const changePassword = { summary: 'Change the own password (browser session only)', body: PasswordChange };
  app.post('/api/me/password', { schema: changePassword }, async (req) => {
    const u = authed(req);
    if (u.via !== 'session') throw new HttpError(403, 'Passwords can only be changed in the browser');
    if (signInMethod(u.email) === 'sso')
      throw new HttpError(403, 'Your account signs in with single sign-on and has no password here.');
    const next = req.body.newPassword.trim();
    if (next.length < 10) throw badRequest('The new password needs at least 10 characters');
    // The account is the one that is signed in, so the row is there.
    const row = one<Pick<UserRow, 'password_hash'>>('SELECT password_hash FROM users WHERE id = ?', u.id)!;
    if (row.password_hash && !(await verifyPassword(req.body.currentPassword ?? '', row.password_hash)))
      throw badRequest('The current password is not correct');
    if (!replacePassword(u.id, row.password_hash, await hashPassword(next)))
      throw new HttpError(409, 'The password was changed in the meantime. Try again.');
    run('DELETE FROM sessions WHERE user_id = ? AND id != ?', u.id, sha256(req.cookies[SESSION_COOKIE] || ''));
    audit({
      actor: { id: u.id, label: u.name, ip: req.ip },
      action: 'auth.password_changed',
      entityType: 'user',
      entityId: u.id,
    });
    return { ok: true };
  });

  const listTokens = {
    summary: 'List personal API tokens',
    answers: { 200: { description: 'Tokens', schema: { type: 'array', items: { type: 'object' } } } },
  };
  app.get('/api/me/tokens', { schema: listTokens }, async (req): Promise<PersonalToken[]> => {
    const u = authed(req);
    return all<PersonalToken>(
      "SELECT id, name, prefix, created_at, last_used_at, expires_at FROM api_tokens WHERE user_id = ? AND kind = 'personal' ORDER BY created_at DESC",
      u.id,
    );
  });

  const createToken = {
    summary: 'Create a personal API token (browser session only); the answer shows it once',
    body: NewToken,
    answers: {
      200: {
        description: 'Token',
        schema: { type: 'object', properties: { id: { type: 'string' }, token: { type: 'string' } } },
      },
    },
  };
  app.post('/api/me/tokens', { schema: createToken }, async (req) => {
    const u = authed(req);
    if (u.via !== 'session') throw new HttpError(403, 'API tokens can only be created in the browser');
    const name = req.body.name.trim();
    const days = req.body.expiresInDays ?? 0;
    const until = days > 0 ? new Date(Date.now() + days * 86_400_000) : null;
    if (until && Number.isNaN(until.getTime()))
      throw badRequest('expiresInDays is too far in the future. Leave it out for a token that does not expire.');
    const t = createApiToken(u.id, name, 'personal', until ? until.toISOString() : null);
    audit({
      actor: { id: u.id, label: u.name, ip: req.ip },
      action: 'token.created',
      entityType: 'api_token',
      entityId: t.id,
      summary: name,
    });
    return t;
  });

  const revokeToken = { summary: 'Revoke a personal API token', params: IdParams };
  app.delete('/api/me/tokens/:id', { schema: revokeToken }, async (req) => {
    const u = authed(req);
    const { id } = req.params;
    const r = run("DELETE FROM api_tokens WHERE id = ? AND user_id = ? AND kind = 'personal'", id, u.id);
    if (r.changes)
      audit({
        actor: { id: u.id, label: u.name, ip: req.ip },
        action: 'token.revoked',
        entityType: 'api_token',
        entityId: id,
      });
    return { ok: true };
  });
}
