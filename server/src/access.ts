import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Type } from 'typebox';
import { config } from './config.js';
import { HttpError, badRequest, decodedPath, escapeHtml, need, pathOf } from './http.js';
import { Loose, Nullable, type App } from './schemas.js';
import { getSettings, productName, type Settings } from './services/settings.js';
import {
  AREAS,
  DIRECT,
  clientAddress,
  decide,
  normalizeAccess,
  normalizeAddress,
  parseRange,
  viaOf,
  type Access,
  type Area,
  type Decision,
} from './services/acl.js';

/**
 * Enforces the access rules from the settings on every request, before sign-in is looked at.
 * The rules themselves live in services/acl.ts.
 */

/** What both the portal and the public links need: the scripts of the web app and its branding. */
type Target = Area | 'shared';

const BEARER = /^bearer\s/i;

/** Which part of the server a request is for. Takes the path as the router reads it (see pathOf), not the raw address. */
export function areaOf(url: string, authorization?: string): Target {
  const path = url.split(/[?#]/)[0];
  if (path === '/healthz' || path === '/readyz') return 'health';
  if (path === '/mcp' || path.startsWith('/mcp/')) return 'mcp';
  if (path === '/scim' || path.startsWith('/scim/')) return 'scim';
  if (path === '/api/openapi.json' || path === '/api/docs' || path.startsWith('/api/docs/')) return 'docs';
  if (path.startsWith('/api/public/') || path.startsWith('/f/') || path.startsWith('/a/') || path.startsWith('/c/'))
    return 'public';
  if (path === '/api/auth/config' || path.startsWith('/assets/') || /^\/[^/]+\.[a-z0-9]+$/i.test(path)) return 'shared';
  // Signing in belongs to the web app, whatever headers come along. A bearer header that names no token ends as
  // "not signed in" (see authenticate), so adding one never carries a browser session past the portal rules.
  if (path.startsWith('/api/auth/')) return 'portal';
  if (path.startsWith('/api/')) return authorization && BEARER.test(authorization) ? 'api' : 'portal';
  return 'portal';
}

const isLoopback = (address: string) => {
  const a = normalizeAddress(address);
  return a === '::1' || a.startsWith('127.');
};

/** Decides for one target. Shared files are open to whoever may reach the portal or the public links. */
export function decideTarget(access: Access, ip: string, via: string, target: Target): Decision {
  if (target !== 'shared') return decide(access, { ip, via, area: target });
  const portal = decide(access, { ip, via, area: 'portal' });
  return portal.action === 'allow' ? portal : decide(access, { ip, via, area: 'public' });
}

/** Tells Fastify whose forwarding headers to believe, so `req.ip` is the same address the rules see. */
export function trustsProxy(address: string): boolean {
  const access = getSettings().access;
  return access.proxies.length ? viaOf(access, address) !== DIRECT : config.trustProxy;
}

const peerOf = (req: FastifyRequest): string => normalizeAddress(req.socket.remoteAddress || '');
const proxyName = (access: Access, via: string): string | null =>
  via === DIRECT ? null : (access.proxies.find((p) => p.id === via)?.name ?? null);

// The last refused requests, kept in memory for the settings page. Tokens in personal links are cut off.
type Blocked = {
  at: string;
  ip: string;
  via: string | null;
  area: Target;
  method: string;
  path: string;
  rule: string | null;
};
const blocked: Blocked[] = [];
const BLOCKED_MAX = 50;
const shortPath = (url: string) =>
  decodedPath(url)
    .replace(/^(\/(?:api\/public\/[^/]+|f|a|c)\/).*/, '$1…')
    .slice(0, 120);

function refusalPage(): string {
  const n = escapeHtml(productName());
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${n}</title>` +
    '<style>body{font-family:system-ui,sans-serif;margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#fafafa;color:#18181b}' +
    'main{max-width:26rem;padding:2rem;text-align:center}h1{font-size:1.125rem;margin:0 0 .5rem}p{margin:0;color:#71717a;font-size:.875rem;line-height:1.5}' +
    '@media(prefers-color-scheme:dark){body{background:#09090b;color:#fafafa}p{color:#a1a1aa}}</style></head>' +
    `<body><main><h1>Not available from this network</h1><p>${n} cannot be reached from your network. Ask your administrator if you think this is a mistake.</p></main></body></html>`
  );
}

/** Refuses settings that would shut out the person who is saving them. */
export function lockoutCheck(req: FastifyRequest): (next: Settings) => void {
  return (next) => {
    const access = next.access;
    if (!access.enabled || !config.accessControl) return;
    const peer = peerOf(req);
    const via = viaOf(access, peer);
    const ip = clientAddress(access, peer, req.headers['x-forwarded-for'], config.trustProxy);
    const area: Area = req.user?.via === 'token' ? 'api' : 'portal';
    const d = decide(access, { ip, via, area });
    if (d.action === 'deny') {
      const how = proxyName(access, via);
      throw new HttpError(
        400,
        `These rules would lock you out: ${ip} (${how ? `through ${how}` : 'connected directly'}) could no longer reach the ${area === 'api' ? 'REST API' : 'web app'}` +
          `${d.rule ? `, because of the rule "${d.rule.name}"` : ', because no rule allows it'}. Add a rule that allows your own network first.`,
      );
    }
  };
}

export function registerAccess(app: FastifyInstance): void {
  app.addHook('onRequest', async (req, reply) => {
    const access = getSettings().access;
    if (!access.enabled || !config.accessControl) return;
    const peer = peerOf(req);
    const target = areaOf(pathOf(req), req.headers.authorization);
    // The container's own health check comes from inside and must not depend on the rules.
    if (target === 'health' && isLoopback(peer)) return;
    const via = viaOf(access, peer);
    const ip = normalizeAddress(req.ip);
    const d = decideTarget(access, ip, via, target);
    if (d.action === 'allow') return;
    blocked.unshift({
      at: new Date().toISOString(),
      ip,
      via: proxyName(access, via),
      area: target,
      method: req.method,
      path: shortPath(req.url),
      rule: d.rule?.name ?? null,
    });
    blocked.length = Math.min(blocked.length, BLOCKED_MAX);
    req.log.warn(
      { ip, via: proxyName(access, via) ?? DIRECT, area: target, rule: d.rule?.name ?? null },
      'Refused by the access rules',
    );
    reply.code(403).header('cache-control', 'no-store');
    const wantsPage =
      req.method === 'GET' &&
      (target === 'portal' || target === 'public') &&
      !pathOf(req).startsWith('/api/') &&
      String(req.headers.accept || '').includes('text/html');
    if (wantsPage) return reply.type('text/html').send(refusalPage());
    return reply.send({ error: 'Access from this network is not allowed' });
  });
}

const Trial = Type.Object({
  ip: Type.String({
    description: 'The address to try: one IPv4 or IPv6 address, not a range',
    examples: ['203.0.113.7'],
  }),
  via: Loose(
    'The id of the proxy the request comes through. Left out, null, direct or an id no proxy has: connected directly',
  ),
  access: Type.Optional(
    Nullable(
      Type.Record(Type.String(), Type.Unknown()),
      'The rules to try, shaped as the settings hold them under `access` and read the way saving reads them. Whether they are switched on does not count: the answer says what they do once they are. Left out or null: the saved rules',
    ),
  ),
});

export function registerAccessRoutes(app: App): void {
  const arrival = {
    summary:
      'How this request arrived (address, proxy), whether the access rules are enforced, and the last refused requests',
  };
  /** How the administrator's own request arrived, whether the rules are enforced, and what was refused lately. */
  app.get('/api/admin/access', { schema: arrival }, async (req) => {
    need(req, 'admin.settings');
    const access = getSettings().access;
    const peer = peerOf(req);
    return {
      connection: {
        ip: normalizeAddress(req.ip),
        peer,
        via: proxyName(access, viaOf(access, peer)),
        forwardedFor: String(req.headers['x-forwarded-for'] ?? ''),
      },
      enforced: config.accessControl,
      trustProxy: config.trustProxy,
      areas: AREAS,
      blocked,
    };
  });

  const trial = {
    summary: 'Try an address against the access rules, saved or not: the result for every area',
    body: Trial,
    shapes: { access: 'Access' },
  };
  /** Tries an address against rules, saved or not, and says for every area what would happen. */
  app.post('/api/admin/access/test', { schema: trial }, async (req) => {
    need(req, 'admin.settings');
    const { ip, via } = req.body;
    const access = req.body.access == null ? getSettings().access : normalizeAccess(req.body.access);
    if (!ip.trim()) throw badRequest('Enter an IP address');
    const range = parseRange(ip);
    if (range.text.includes('/')) throw badRequest('Enter a single IP address, not a range');
    const through = via && access.proxies.some((p) => p.id === via) ? via : DIRECT;
    return {
      ip: range.address,
      via: proxyName(access, through),
      results: AREAS.map((area) => ({ area, ...decide(access, { ip: range.address, via: through, area }) })),
    };
  });
}
