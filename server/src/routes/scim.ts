import type { FastifyRequest } from 'fastify';
import { Type, type Static, type TSchema } from 'typebox';
import { all, one, run, tx } from '../db.js';
import { config } from '../config.js';
import { now, uuid } from '../crypto.js';
import { findToken } from '../auth.js';
import { audit } from '../services/audit.js';
import { forgetGroup } from '../services/records.js';
import { getSettings, productName } from '../services/settings.js';
import type { GroupRow, UserRow } from '../rows.js';
import { IdParams, Nullable, Text, type App } from '../schemas.js';
import { problemWith } from '../validation.js';

/**
 * SCIM 2.0 (RFC 7643/7644) for provisioning users and groups from an identity provider.
 * Written against the behaviour of Microsoft Entra ID, including its PATCH dialect.
 *
 * The schemas below say what a request may hold. An identity provider sends far more than this application reads:
 * what a schema does not name is dropped, as SCIM asks of an attribute a server does not know. What it does name
 * must be of its kind, so a number is never stored as a name. Null counts as left out, as SCIM says. An error keeps
 * the format of SCIM, also where a request does not fit its schema.
 */
const USER = 'urn:ietf:params:scim:schemas:core:2.0:User';
const GROUP = 'urn:ietf:params:scim:schemas:core:2.0:Group';
const LIST = 'urn:ietf:params:scim:api:messages:2.0:ListResponse';
const ERROR = 'urn:ietf:params:scim:api:messages:2.0:Error';
const ENTERPRISE = 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User';
/** The path a patch names the manager by. */
const MANAGER = `${ENTERPRISE}:manager`.toLowerCase();
const actor = { id: null, label: 'SCIM provisioning' };

class ScimError extends Error {
  constructor(
    public status: number,
    message: string,
    public scimType?: string,
  ) {
    super(message);
  }
}

/** Text as a directory holds it: a name, an address, an id. */
const Words = (description?: string) => Type.String({ maxLength: 1000, ...(description ? { description } : {}) });
/** An attribute a request may leave out, or send as null. */
const Loose = (description?: string) => Type.Optional(Nullable(Words(), description));

const Manager = Type.Union([Words(), Type.Object({ value: Loose() }), Type.Null()], {
  description:
    'The manager, by the id or the external id of that account: as text, or as an object with it under value. Null takes the manager away',
});

const userAttributes = {
  userName: Loose(
    'The email address, which is also the name to sign in with. Left out, the primary entry of emails counts',
  ),
  displayName: Loose('The name. Left out, name.formatted counts, then name.givenName with name.familyName'),
  name: Type.Optional(Nullable(Type.Object({ formatted: Loose(), givenName: Loose(), familyName: Loose() }))),
  emails: Type.Optional(Nullable(Type.Array(Type.Object({ value: Loose(), primary: Type.Optional(Type.Unknown()) })))),
  externalId: Loose('The id of the account in the directory'),
  active: Type.Optional(
    Type.Union([Type.Boolean(), Type.String(), Type.Null()], {
      description: 'Whether the account is active. Entra ID also sends the text "True" or "False"',
    }),
  ),
  [ENTERPRISE]: Type.Optional(Nullable(Type.Object({ manager: Type.Optional(Manager) }))),
  // Not an attribute of SCIM at this place, and read here since the manager is read at all.
  manager: Type.Optional(Manager),
};
/** A user as an identity provider sends it, to create one or to replace what is known of one. */
const UserBody = Type.Object(userAttributes);
type UserBody = Static<typeof UserBody>;

const Member = Type.Union([Words(), Type.Object({ value: Loose() })]);
type Member = Static<typeof Member>;
const groupAttributes = {
  displayName: Loose('The name of the group'),
  externalId: Loose('The id of the group in the directory'),
  members: Type.Optional(
    Nullable(Type.Array(Member), 'The members, by the id of each account: as objects with it under value, or as text'),
  ),
};
/** A group as an identity provider sends it, to replace what is known of one. */
const GroupBody = Type.Object(groupAttributes);
const NewGroup = Type.Object({ ...groupAttributes, displayName: Text(1000, 'The name of the group') });
/** The new name of a group, where a patch names it alone. */
const GroupName = Type.Object({ displayName: Text(1000) });

/**
 * A patch. The value of an operation is of the kind its path asks for, which a schema cannot say: the handler checks
 * it against the attributes above once it knows where the value goes (`taken`).
 */
const Operation = Type.Object({
  op: Type.String({ description: 'add, replace or remove, in upper or lower case' }),
  path: Type.Optional(
    Nullable(Type.String(), 'The attribute to change. Left out, the value is an object of attributes'),
  ),
  value: Type.Optional(Type.Unknown()),
});
type Operation = Static<typeof Operation>;
const PatchMessage = Type.Object({ Operations: Type.Array(Operation) });

const page = {
  filter: Type.Optional(Type.String({ description: 'Of the form: attribute eq "value"' })),
  startIndex: Type.Optional(Type.Integer({ description: 'The first entry to answer with, counted from 1' })),
  count: Type.Optional(Type.Integer({ description: 'How many entries to answer with: 100 if left out, at most 500' })),
};
const Excluded = Type.Optional(Type.String({ description: 'members leaves the list of members out of the answer' }));
const UserList = Type.Object(page);
const GroupList = Type.Object({ ...page, excludedAttributes: Excluded });
const GroupQuery = Type.Object({ excludedAttributes: Excluded });

const base = () => `${config.baseUrl}/scim/v2`;

function userResource(u: UserRow) {
  const [given, ...rest] = u.name.split(' ');
  return {
    schemas: u.manager_id ? [USER, ENTERPRISE] : [USER],
    id: u.id,
    externalId: u.external_id ?? undefined,
    userName: u.email,
    displayName: u.name,
    ...(u.manager_id ? { [ENTERPRISE]: { manager: { value: u.manager_id } } } : {}),
    name: { formatted: u.name, givenName: given, familyName: rest.join(' ') },
    emails: [{ value: u.email, type: 'work', primary: true }],
    active: !!u.active,
    meta: {
      resourceType: 'User',
      created: u.created_at,
      lastModified: u.updated_at,
      location: `${base()}/Users/${u.id}`,
    },
  };
}

function groupResource(g: GroupRow, withMembers = true) {
  return {
    schemas: [GROUP],
    id: g.id,
    externalId: g.external_id ?? undefined,
    displayName: g.name,
    members: withMembers
      ? all<{ id: string; name: string }>(
          'SELECT u.id, u.name FROM group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = ?',
          g.id,
        ).map((m) => ({ value: m.id, display: m.name, $ref: `${base()}/Users/${m.id}` }))
      : undefined,
    meta: {
      resourceType: 'Group',
      created: g.created_at,
      lastModified: g.updated_at,
      location: `${base()}/Groups/${g.id}`,
    },
  };
}

const truthy = (v: unknown) => v === true || (typeof v === 'string' && v.toLowerCase() === 'true');
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** The text if it holds more than spaces. */
const filled = (s: string | null | undefined) => (s?.trim() ? s : undefined);
const withoutMembers = (excluded: string | undefined) => (excluded ?? '').toLowerCase().includes('members');

/** Supports the filters identity providers actually send: `attr eq "value"`. */
function parseFilter(filter: string | undefined, columns: Record<string, string>): { sql: string; params: unknown[] } {
  if (!filter) return { sql: '', params: [] };
  const m = /^\s*([\w.]+)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(filter);
  if (!m) throw new ScimError(400, 'Only filters of the form `attribute eq "value"` are supported', 'invalidFilter');
  // Looked up by its own name only: every object also answers to "constructor" and the like.
  const name = m[1].toLowerCase();
  if (!Object.hasOwn(columns, name)) throw new ScimError(400, `Filtering by ${m[1]} is not supported`, 'invalidFilter');
  return { sql: `WHERE ${columns[name]} = ? COLLATE NOCASE`, params: [m[2].replace(/\\(.)/g, '$1')] };
}

/** The part of a list to answer with. A number out of its range is brought into it, as SCIM asks, not refused. */
function paging(q: { startIndex?: number; count?: number }) {
  // No list is longer than this, and the database takes no larger number for where to start.
  const startIndex = Math.min(Math.max(q.startIndex ?? 1, 1), Number.MAX_SAFE_INTEGER);
  const count = Math.min(Math.max(q.count ?? 100, 0), 500);
  return { startIndex, count };
}

/**
 * A value whose kind the schema of its route could not say, checked now that its place is known. What is wrong is
 * said in the words a body gets.
 */
function taken<T extends TSchema>(schema: T, value: unknown): Static<T> {
  const problem = problemWith(schema, value);
  if (problem) throw new ScimError(400, problem, 'invalidValue');
  return value as Static<T>;
}

/** What an operation of a patch does. One that removes has to say what. */
function kindOf(op: Operation): 'add' | 'replace' | 'remove' {
  const kind = op.op.toLowerCase();
  if (kind !== 'add' && kind !== 'replace' && kind !== 'remove')
    throw new ScimError(400, `Unsupported operation ${op.op}`, 'invalidSyntax');
  if (kind === 'remove' && !op.path) throw new ScimError(400, 'An operation that removes needs a path', 'noTarget');
  return kind;
}

function userFields(body: UserBody, current?: UserRow) {
  const email = (
    body.userName ??
    body.emails?.find((e) => e.primary)?.value ??
    body.emails?.[0]?.value ??
    current?.email ??
    ''
  )
    .toLowerCase()
    .trim();
  // Asked of every address that is about to be stored: of a new account, and of one that is replaced or patched.
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new ScimError(400, 'userName must be an email address', 'invalidValue');
  // A name of nothing but spaces is no name: the next place a name may stand in is asked.
  const name = (
    filled(body.displayName) ??
    filled(body.name?.formatted) ??
    ([body.name?.givenName, body.name?.familyName].filter(Boolean).join(' ') || current?.name || email)
  ).trim();
  // The enterprise extension names the manager by the SCIM id of another user; null takes it away.
  const ext = body[ENTERPRISE];
  const named = ext && 'manager' in ext ? ext.manager : body.manager;
  const manager = named === undefined || typeof named === 'string' ? named : (named?.value ?? null);
  return {
    email,
    name,
    externalId: body.externalId ?? current?.external_id ?? null,
    active: body.active === undefined ? (current ? !!current.active : true) : truthy(body.active),
    manager,
  };
}

/** Stores the manager of a user, for access reviews by manager. An unknown id is ignored, as is the user itself. */
function setManager(userId: string, manager: string | null | undefined): void {
  if (manager === undefined) return;
  const m = manager
    ? one<{ id: string }>(
        'SELECT id FROM users WHERE (id = ? OR external_id = ?) AND id != ?',
        manager,
        manager,
        userId,
      )
    : null;
  if (manager && !m) return;
  run('UPDATE users SET manager_id = ? WHERE id = ?', m?.id ?? null, userId);
}

/** The account a member is named by. One without it is skipped. */
const idOf = (m: Member) => (typeof m === 'string' ? m : m.value) || undefined;

/** The members an operation names: a list of them, or one alone. */
const membersOf = (value: unknown): Member[] =>
  value === undefined || value === null
    ? []
    : (taken(GroupBody, { members: Array.isArray(value) ? value : [value] }).members ?? []);

function setMembers(groupId: string, members: Member[], mode: 'replace' | 'add'): void {
  if (mode === 'replace') run("DELETE FROM group_members WHERE group_id = ? AND source = 'scim'", groupId);
  for (const m of members) {
    const id = idOf(m);
    if (id && one('SELECT 1 FROM users WHERE id = ?', id))
      run("INSERT OR IGNORE INTO group_members (group_id, user_id, source) VALUES (?,?,'scim')", groupId, id);
  }
}

/** The name a group gets. The table holds every name once, so a taken one is said here and not by the database. */
function freeName(given: string, group: GroupRow): string {
  const name = given.trim();
  if (one('SELECT 1 FROM groups WHERE name = ? AND id != ?', name, group.id))
    throw new ScimError(409, 'A group with this displayName already exists', 'uniqueness');
  return name;
}

/**
 * An error as SCIM says it. A request that does not fit the schema of its route arrives here as a 400 of the server:
 * `invalidSyntax` where the message itself is not what it should be (no object, or a patch whose operations are
 * not), `invalidValue` where an attribute is of the wrong kind.
 */
function answerFor(err: unknown, patch: boolean): { status: number; scimType?: string; detail: string } {
  if (err instanceof ScimError) return { status: err.status, scimType: err.scimType, detail: err.message };
  const e = (err ?? {}) as {
    statusCode?: number;
    message?: string;
    validation?: { instancePath?: string; keyword?: string }[];
    validationContext?: string;
  };
  const status = e.statusCode && e.statusCode < 500 ? e.statusCode : 500;
  if (status >= 500) return { status, detail: 'Internal error' };
  const first = e.validation?.[0];
  const message = e.validationContext === 'body' && (patch || (!first?.instancePath && first?.keyword === 'type'));
  return {
    status,
    scimType: e.validation ? (message ? 'invalidSyntax' : 'invalidValue') : undefined,
    detail: e.message ?? '',
  };
}

export function registerScimRoutes(app: App): void {
  app.register(
    async (scim: App) => {
      scim.addContentTypeParser('application/scim+json', { parseAs: 'string' }, (_req, body, done) => {
        try {
          done(null, body ? JSON.parse(body as string) : {});
        } catch {
          done(new ScimError(400, 'Invalid JSON', 'invalidSyntax'));
        }
      });

      scim.addHook('onRequest', async (req: FastifyRequest) => {
        if (!getSettings().scim.enabled) throw new ScimError(404, 'SCIM provisioning is not enabled');
        const token = findToken(req.headers.authorization);
        if (!token || token.kind !== 'scim') throw new ScimError(401, 'A valid SCIM bearer token is required');
      });

      scim.setErrorHandler((err: unknown, req, reply) => {
        const { status, scimType, detail } = answerFor(err, req.method === 'PATCH');
        if (status >= 500) scim.log.error(err);
        reply
          .code(status)
          .header('content-type', 'application/scim+json')
          .send({ schemas: [ERROR], status: String(status), scimType, detail });
      });

      scim.addHook('onSend', async (_req, reply, payload) => {
        if (String(reply.getHeader('content-type') || '').includes('application/json'))
          reply.header('content-type', 'application/scim+json; charset=utf-8');
        return payload;
      });

      scim.get('/ServiceProviderConfig', async () => ({
        schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
        patch: { supported: true },
        bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
        filter: { supported: true, maxResults: 500 },
        changePassword: { supported: false },
        sort: { supported: false },
        etag: { supported: false },
        authenticationSchemes: [
          {
            type: 'oauthbearertoken',
            name: 'Bearer token',
            description: `Token created in the ${productName()} settings`,
          },
        ],
      }));

      scim.get('/ResourceTypes', async () => ({
        schemas: [LIST],
        totalResults: 2,
        startIndex: 1,
        itemsPerPage: 2,
        Resources: [
          {
            schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'],
            id: 'User',
            name: 'User',
            endpoint: '/Users',
            schema: USER,
          },
          {
            schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'],
            id: 'Group',
            name: 'Group',
            endpoint: '/Groups',
            schema: GROUP,
          },
        ],
      }));

      scim.get('/Schemas', async () => ({
        schemas: [LIST],
        totalResults: 0,
        startIndex: 1,
        itemsPerPage: 0,
        Resources: [],
      }));

      // ----- Users -----
      const listUsers = { schema: { querystring: UserList } };
      scim.get('/Users', listUsers, async (req) => {
        const f = parseFilter(req.query.filter, {
          username: 'email',
          externalid: 'external_id',
          'emails.value': 'email',
          displayname: 'name',
        });
        const { startIndex, count } = paging(req.query);
        const total = one<{ n: number }>(`SELECT COUNT(*) AS n FROM users ${f.sql}`, ...f.params)!.n;
        const rows = all<UserRow>(
          `SELECT * FROM users ${f.sql} ORDER BY created_at LIMIT ? OFFSET ?`,
          ...f.params,
          count,
          startIndex - 1,
        );
        return {
          schemas: [LIST],
          totalResults: total,
          startIndex,
          itemsPerPage: rows.length,
          Resources: rows.map(userResource),
        };
      });

      const getUser = (id: string) => {
        const u = one<UserRow>('SELECT * FROM users WHERE id = ?', id);
        if (!u) throw new ScimError(404, 'User not found');
        return u;
      };
      /** The emergency administrator is never changed or disabled by provisioning, so it works when the identity provider does not. */
      const writableUser = (id: string) => {
        const u = getUser(id);
        if (u.email === config.adminEmail)
          throw new ScimError(
            409,
            `${config.adminEmail} is the emergency administrator of this application and is not managed by provisioning`,
            'mutability',
          );
        return u;
      };

      const createUser = { schema: { body: UserBody } };
      scim.post('/Users', createUser, async (req, reply) => {
        const f = userFields(req.body);
        if (f.email === config.adminEmail)
          throw new ScimError(
            409,
            `${config.adminEmail} is the emergency administrator of this application and is not provisioned`,
            'uniqueness',
          );
        const existing = one<UserRow>('SELECT * FROM users WHERE email = ?', f.email);
        if (existing) {
          // A local account with the same address is adopted instead of rejected, so existing users keep their history.
          if (existing.source === 'scim')
            throw new ScimError(409, 'A user with this userName already exists', 'uniqueness');
          run(
            "UPDATE users SET source = 'scim', external_id = COALESCE(?, external_id), name = ?, active = ?, updated_at = ? WHERE id = ?",
            f.externalId,
            f.name,
            f.active ? 1 : 0,
            now(),
            existing.id,
          );
          setManager(existing.id, f.manager);
          audit({
            actor,
            action: 'user.updated',
            entityType: 'user',
            entityId: existing.id,
            summary: `${f.email} linked to identity provider`,
          });
          reply.code(201);
          return userResource(getUser(existing.id));
        }
        const id = uuid();
        run(
          "INSERT INTO users (id, email, name, active, external_id, source, created_at, updated_at) VALUES (?,?,?,?,?,'scim',?,?)",
          id,
          f.email,
          f.name,
          f.active ? 1 : 0,
          f.externalId,
          now(),
          now(),
        );
        setManager(id, f.manager);
        audit({ actor, action: 'user.created', entityType: 'user', entityId: id, summary: f.email });
        reply.code(201);
        return userResource(getUser(id));
      });

      function saveUser(current: UserRow, f: ReturnType<typeof userFields>) {
        if (f.email !== current.email && one('SELECT 1 FROM users WHERE email = ? AND id != ?', f.email, current.id))
          throw new ScimError(409, 'A user with this userName already exists', 'uniqueness');
        run(
          'UPDATE users SET email = ?, name = ?, external_id = ?, active = ?, updated_at = ? WHERE id = ?',
          f.email,
          f.name,
          f.externalId,
          f.active ? 1 : 0,
          now(),
          current.id,
        );
        setManager(current.id, f.manager);
        if (!f.active) run('DELETE FROM sessions WHERE user_id = ?', current.id);
        if (!!current.active !== f.active)
          audit({
            actor,
            action: f.active ? 'user.enabled' : 'user.disabled',
            entityType: 'user',
            entityId: current.id,
            summary: f.email,
          });
        return userResource(getUser(current.id));
      }

      const readUser = { schema: { params: IdParams } };
      scim.get('/Users/:id', readUser, async (req) => userResource(getUser(req.params.id)));

      const replaceUser = { schema: { params: IdParams, body: UserBody } };
      scim.put('/Users/:id', replaceUser, async (req) => {
        const current = writableUser(req.params.id);
        return saveUser(current, userFields(req.body, current));
      });

      const patchUser = { schema: { params: IdParams, body: PatchMessage } };
      scim.patch('/Users/:id', patchUser, async (req) => {
        const current = writableUser(req.params.id);
        // What the operations say, gathered as the attributes of a user and then checked like a body.
        const patch: Record<string, unknown> = {};
        const name: Record<string, unknown> = {};
        for (const op of req.body.Operations) {
          const kind = kindOf(op);
          const assign = (path: string, value: unknown) => {
            const p = path.toLowerCase();
            if (p === 'active') patch.active = kind === 'remove' ? false : value;
            else if (p === 'username') patch.userName = value;
            else if (p === 'displayname') patch.displayName = value;
            else if (p === 'externalid') patch.externalId = value;
            else if (p === MANAGER || p === `${MANAGER}.value`)
              patch.manager = kind === 'remove' ? null : (value ?? null);
            else if (p === 'name.formatted') patch.displayName ??= value;
            else if (p === 'name.givenname') name.givenName = value;
            else if (p === 'name.familyname') name.familyName = value;
            else if (p.startsWith('emails')) {
              // userFields reads the list form, whether the patch names one value (emails[type eq "work"].value) or the list.
              if (typeof value === 'string') patch.emails = [{ value, primary: true }];
              else if (Array.isArray(value)) patch.emails = value;
            }
          };
          if (op.path) assign(op.path, op.value);
          else if (isObject(op.value))
            for (const [k, v] of Object.entries(op.value)) {
              if (k === 'name' && isObject(v)) for (const [nk, nv] of Object.entries(v)) assign(`name.${nk}`, nv);
              else if (k === ENTERPRISE && isObject(v)) {
                if ('manager' in v) assign(MANAGER, v.manager);
              } else assign(k, v);
            }
        }
        if (Object.keys(name).length) patch.name = name;
        const sent = taken(UserBody, patch);
        // A patch of one part of the name keeps the other part as it is.
        if (sent.name && !sent.displayName) {
          const [given, ...rest] = current.name.split(' ');
          sent.displayName = [sent.name.givenName ?? given, sent.name.familyName ?? rest.join(' ')]
            .filter(Boolean)
            .join(' ');
          delete sent.name;
        }
        return saveUser(current, userFields(sent, current));
      });

      const removeUser = { schema: { params: IdParams } };
      scim.delete('/Users/:id', removeUser, async (req, reply) => {
        const u = writableUser(req.params.id);
        // Deprovisioned users are disabled, not erased: their name stays on the records and audit entries they touched.
        run('UPDATE users SET active = 0, updated_at = ? WHERE id = ?', now(), u.id);
        run('DELETE FROM sessions WHERE user_id = ?', u.id);
        run("DELETE FROM group_members WHERE user_id = ? AND source = 'scim'", u.id);
        audit({
          actor,
          action: 'user.disabled',
          entityType: 'user',
          entityId: u.id,
          summary: `${u.email} (deprovisioned)`,
        });
        reply.code(204);
      });

      // ----- Groups -----
      const listGroups = { schema: { querystring: GroupList } };
      scim.get('/Groups', listGroups, async (req) => {
        const f = parseFilter(req.query.filter, { displayname: 'name', externalid: 'external_id' });
        const { startIndex, count } = paging(req.query);
        const withMembers = !withoutMembers(req.query.excludedAttributes);
        const total = one<{ n: number }>(`SELECT COUNT(*) AS n FROM groups ${f.sql}`, ...f.params)!.n;
        const rows = all<GroupRow>(
          `SELECT * FROM groups ${f.sql} ORDER BY created_at LIMIT ? OFFSET ?`,
          ...f.params,
          count,
          startIndex - 1,
        );
        return {
          schemas: [LIST],
          totalResults: total,
          startIndex,
          itemsPerPage: rows.length,
          Resources: rows.map((g) => groupResource(g, withMembers)),
        };
      });

      const getGroup = (id: string) => {
        const g = one<GroupRow>('SELECT * FROM groups WHERE id = ?', id);
        if (!g) throw new ScimError(404, 'Group not found');
        return g;
      };

      const createGroup = { schema: { body: NewGroup } };
      scim.post('/Groups', createGroup, async (req, reply) => {
        const b = req.body;
        const name = b.displayName.trim();
        const existing = one<GroupRow>('SELECT * FROM groups WHERE name = ?', name);
        if (existing && existing.source === 'scim')
          throw new ScimError(409, 'A group with this displayName already exists', 'uniqueness');
        const id = existing?.id ?? uuid();
        tx(() => {
          if (existing)
            run(
              "UPDATE groups SET source = 'scim', external_id = COALESCE(?, external_id), updated_at = ? WHERE id = ?",
              b.externalId ?? null,
              now(),
              id,
            );
          else
            run(
              "INSERT INTO groups (id, name, external_id, source, created_at, updated_at) VALUES (?,?,?,'scim',?,?)",
              id,
              name,
              b.externalId ?? null,
              now(),
              now(),
            );
          setMembers(id, b.members ?? [], 'replace');
        });
        audit({
          actor,
          action: existing ? 'group.updated' : 'group.created',
          entityType: 'group',
          entityId: id,
          summary: name,
        });
        reply.code(201);
        return groupResource(getGroup(id));
      });

      const readGroup = { schema: { params: IdParams, querystring: GroupQuery } };
      scim.get('/Groups/:id', readGroup, async (req) =>
        groupResource(getGroup(req.params.id), !withoutMembers(req.query.excludedAttributes)),
      );

      const replaceGroup = { schema: { params: IdParams, body: GroupBody } };
      scim.put('/Groups/:id', replaceGroup, async (req) => {
        const g = getGroup(req.params.id);
        const b = req.body;
        // A name of nothing but spaces is no name: the group keeps the one it has.
        const name = b.displayName?.trim() ? freeName(b.displayName, g) : g.name;
        tx(() => {
          run(
            'UPDATE groups SET name = ?, external_id = ?, updated_at = ? WHERE id = ?',
            name,
            b.externalId ?? g.external_id,
            now(),
            g.id,
          );
          setMembers(g.id, b.members ?? [], 'replace');
        });
        audit({ actor, action: 'group.updated', entityType: 'group', entityId: g.id, summary: g.name });
        return groupResource(getGroup(g.id));
      });

      const patchGroup = { schema: { params: IdParams, body: PatchMessage } };
      scim.patch('/Groups/:id', patchGroup, async (req, reply) => {
        const g = getGroup(req.params.id);
        const rename = (to: string) => run('UPDATE groups SET name = ? WHERE id = ?', freeName(to, g), g.id);
        const leave = (userId: string) =>
          run("DELETE FROM group_members WHERE group_id = ? AND user_id = ? AND source = 'scim'", g.id, userId);
        tx(() => {
          for (const op of req.body.Operations) {
            const kind = kindOf(op);
            const path = op.path ?? '';
            const lower = path.toLowerCase();
            if (lower === 'members' || lower.startsWith('members[')) {
              const selected = /members\[\s*value\s+eq\s+"([^"]+)"\s*\]/i.exec(path)?.[1];
              if (kind !== 'remove') setMembers(g.id, membersOf(op.value), kind);
              else if (selected) leave(selected);
              // Without a value, every member that provisioning made leaves. With one, those it names: also where
              // the value is one member alone and not a list of them.
              else if (op.value === undefined || op.value === null)
                run("DELETE FROM group_members WHERE group_id = ? AND source = 'scim'", g.id);
              else
                for (const m of membersOf(op.value)) {
                  const id = idOf(m);
                  if (id) leave(id);
                }
            } else if (lower === 'displayname') {
              rename(taken(GroupName, { displayName: op.value }).displayName);
            } else if (lower === 'externalid') {
              const { externalId } = taken(GroupBody, { externalId: op.value });
              run('UPDATE groups SET external_id = ? WHERE id = ?', externalId ?? null, g.id);
            } else if (!path && isObject(op.value)) {
              const sent = taken(GroupBody, op.value);
              if (sent.displayName?.trim()) rename(sent.displayName);
              if (sent.externalId) run('UPDATE groups SET external_id = ? WHERE id = ?', sent.externalId, g.id);
              if (sent.members) setMembers(g.id, sent.members, kind === 'replace' ? 'replace' : 'add');
            }
          }
          run('UPDATE groups SET updated_at = ? WHERE id = ?', now(), g.id);
        });
        audit({ actor, action: 'group.updated', entityType: 'group', entityId: g.id, summary: g.name });
        reply.code(204);
      });

      const removeGroup = { schema: { params: IdParams } };
      scim.delete('/Groups/:id', removeGroup, async (req, reply) => {
        const g = getGroup(req.params.id);
        tx(() => {
          run('DELETE FROM groups WHERE id = ?', g.id);
          forgetGroup(g.id);
        });
        audit({ actor, action: 'group.deleted', entityType: 'group', entityId: g.id, summary: g.name });
        reply.code(204);
      });
    },
    { prefix: '/scim/v2' },
  );
}
