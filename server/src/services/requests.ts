/**
 * Outgoing HTTP requests that people define themselves: KPIs read numbers from an API, workflow steps call one.
 *
 * Credentials live in named connections (base address, authentication, fixed headers), kept encrypted and set by an
 * administrator. A request names a connection and a path, so the people who build KPIs and workflows never see the
 * secret, and the secret only goes to the connection's own address. Requests without a connection send no secret.
 */
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type { Readable } from 'node:stream';
import zlib from 'node:zlib';
import { all, one, parse, run } from '../db.js';
import { decrypt, encrypt, now, secretToKeep, uuid } from '../crypto.js';
import { HttpError, badRequest, noTrailingSlash, notFound, type Actor } from '../http.js';
import { audit } from './audit.js';
import type { HttpConnectionRow } from '../rows.js';
import type { HttpHeader, RequestSpec } from '../shared.js';

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const satisfies readonly RequestSpec['method'][];
export const BODY_TYPES = ['json', 'form', 'text', 'none'] as const satisfies readonly RequestSpec['bodyType'][];
export const AUTH_TYPES = ['none', 'bearer', 'basic', 'header'] as const;

export type Header = HttpHeader;
export type { RequestSpec };
export type Connection = {
  id: string;
  name: string;
  baseUrl: string;
  authType: (typeof AUTH_TYPES)[number];
  headers: Header[];
  // Only set on the server side. The API shows whether a secret is stored, never the secret.
  secret?: { token?: string; username?: string; password?: string; headerName?: string; headerValue?: string };
};
type Secret = NonNullable<Connection['secret']>;
type SecretKey = 'token' | 'password' | 'headerValue';
/** What a request sends as a connection or a request, before it is checked. */
export type ConnectionInput = {
  name?: unknown;
  baseUrl?: unknown;
  authType?: unknown;
  headers?: unknown;
  token?: unknown;
  username?: unknown;
  password?: unknown;
  headerName?: unknown;
  headerValue?: unknown;
};
export type RequestInput = {
  connection?: unknown;
  method?: unknown;
  url?: unknown;
  headers?: unknown;
  body?: unknown;
  bodyType?: unknown;
};
export type Response = {
  status: number;
  ok: boolean;
  contentType: string;
  headers: Record<string, string>;
  text: string;
  json: unknown;
  url: string;
  ms: number;
};

const TIMEOUT = 20_000;
const MAX_BYTES = 10 * 1024 * 1024;
const HEADER = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/;
const FORBIDDEN_HEADERS = new Set(['host', 'content-length', 'connection', 'transfer-encoding', 'cookie']);

// ----- connections -----

const view = (r: HttpConnectionRow, withSecret = false): Connection => ({
  id: r.id,
  name: r.name,
  baseUrl: r.base_url,
  authType: r.auth_type as Connection['authType'],
  headers: parse<Header[]>(r.headers, []),
  ...(withSecret ? { secret: r.secret ? JSON.parse(decrypt(r.secret)) : {} } : {}),
});

/** For administrators: everything but the secret, plus which parts of it are stored. */
export function listConnections() {
  return all<HttpConnectionRow>('SELECT * FROM http_connections ORDER BY name').map((r) => {
    const secret: Secret = r.secret ? JSON.parse(decrypt(r.secret)) : {};
    return {
      ...view(r),
      username: secret.username ?? '',
      headerName: secret.headerName ?? '',
      hasSecret: !!(secret.token || secret.password || secret.headerValue),
    };
  });
}
/** For people who build KPIs and workflows: names and addresses only. */
export const connectionChoices = () =>
  all<Pick<HttpConnectionRow, 'id' | 'name' | 'base_url'>>(
    'SELECT id, name, base_url FROM http_connections ORDER BY name',
  ).map((r) => ({
    id: r.id,
    name: r.name,
    baseUrl: r.base_url,
  }));

function connection(idOrName: string): Connection {
  const r = one<HttpConnectionRow>('SELECT * FROM http_connections WHERE id = ? OR name = ?', idOrName, idOrName);
  if (!r) throw badRequest(`There is no HTTP connection "${idOrName}"`);
  return view(r, true);
}

function cleanHeaders(input: unknown, where: string): Header[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw badRequest(`${where}: headers must be a list`);
  if (input.length > 30) throw badRequest(`${where}: at most 30 headers`);
  return input
    .filter((h: { name?: unknown } | null) => h && String(h.name ?? '').trim())
    .map((h: { name?: unknown; value?: unknown }) => {
      const name = String(h.name).trim();
      if (!HEADER.test(name)) throw badRequest(`${where}: "${name.slice(0, 50)}" is not a valid header name`);
      if (FORBIDDEN_HEADERS.has(name.toLowerCase()))
        throw badRequest(`${where}: the header ${name} is set by the server`);
      const value = String(h.value ?? '');
      if (/[\r\n]/.test(value) || value.length > 4000) throw badRequest(`${where}: the value of ${name} is not valid`);
      return { name, value };
    });
}

function cleanBaseUrl(v: unknown): string {
  const s = noTrailingSlash(String(v ?? '').trim());
  if (s.length > 2000) throw badRequest('The address may have at most 2000 characters');
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw badRequest('The address must be a full URL, for example https://api.example.com/v1');
  }
  if (!/^https?:$/.test(u.protocol)) throw badRequest('The address must start with https:// or http://');
  if (u.username || u.password) throw badRequest('Put credentials in the authentication fields, not in the address');
  return s;
}

export function saveConnection(id: string | null, b: ConnectionInput | null | undefined, actor: Actor) {
  const current = id ? one<HttpConnectionRow>('SELECT * FROM http_connections WHERE id = ?', id) : null;
  if (id && !current) throw notFound('Connection not found');
  const name = String(b?.name ?? current?.name ?? '')
    .trim()
    .slice(0, 80);
  if (!name) throw badRequest('The connection needs a name');
  if (one('SELECT 1 FROM http_connections WHERE name = ? AND id != ?', name, id ?? ''))
    throw badRequest(`A connection named "${name}" exists already`);
  const baseUrl = cleanBaseUrl(b?.baseUrl ?? current?.base_url);
  const authType = String(b?.authType ?? current?.auth_type ?? 'none');
  if (!AUTH_TYPES.includes(authType as Connection['authType']))
    throw badRequest(`authType must be one of ${AUTH_TYPES.join(', ')}`);
  const headers = cleanHeaders(b?.headers ?? (current ? parse(current.headers, []) : []), 'Connection');
  const old: Secret = current?.secret ? JSON.parse(decrypt(current.secret)) : {};
  // An empty secret field keeps the stored value while the address stays, as with the other secrets in the settings.
  const keep = (k: SecretKey) => {
    const v = b?.[k];
    return secretToKeep(typeof v === 'string' && v !== '' ? v : null, old[k] ?? '', current?.base_url, baseUrl);
  };
  const secret: Connection['secret'] =
    authType === 'bearer'
      ? { token: keep('token') }
      : authType === 'basic'
        ? { username: String(b?.username ?? old.username ?? ''), password: keep('password') }
        : authType === 'header'
          ? { headerName: String(b?.headerName ?? old.headerName ?? '').trim(), headerValue: keep('headerValue') }
          : {};
  if (authType === 'header' && !HEADER.test(secret.headerName ?? ''))
    throw badRequest('The header for the key needs a valid name, for example X-API-Key');
  if (authType === 'bearer' && !secret.token)
    throw badRequest(old.token ? 'The address has changed. Enter the token again' : 'Enter the token');
  if (authType === 'basic' && !secret.username) throw badRequest('Enter the user name');
  const stored = Object.values(secret).some(Boolean) ? encrypt(JSON.stringify(secret)) : '';
  if (current) {
    run(
      'UPDATE http_connections SET name = ?, base_url = ?, auth_type = ?, secret = ?, headers = ?, updated_at = ? WHERE id = ?',
      name,
      baseUrl,
      authType,
      stored,
      JSON.stringify(headers),
      now(),
      id,
    );
  } else {
    id = uuid();
    run(
      'INSERT INTO http_connections (id, name, base_url, auth_type, secret, headers, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
      id,
      name,
      baseUrl,
      authType,
      stored,
      JSON.stringify(headers),
      now(),
      now(),
    );
  }
  audit({
    actor,
    action: current ? 'http-connection.updated' : 'http-connection.created',
    entityType: 'settings',
    entityId: id!,
    summary: `${name} (${baseUrl})`,
  });
  return listConnections().find((c) => c.id === id)!;
}

export function deleteConnection(id: string, actor: Actor): void {
  const c = one<Pick<HttpConnectionRow, 'name'>>('SELECT name FROM http_connections WHERE id = ?', id);
  if (!c) throw notFound('Connection not found');
  run('DELETE FROM http_connections WHERE id = ?', id);
  audit({ actor, action: 'http-connection.deleted', entityType: 'settings', entityId: id, summary: c.name });
}

// ----- requests -----

export function cleanRequest(input: RequestInput | null | undefined, where = 'Request'): RequestSpec {
  if (!input || typeof input !== 'object') throw badRequest(`${where}: the request is missing`);
  const method = String(input.method ?? 'GET').toUpperCase();
  if (!METHODS.includes(method as RequestSpec['method']))
    throw badRequest(`${where}: method must be one of ${METHODS.join(', ')}`);
  const connectionId = input.connection ? String(input.connection) : '';
  if (connectionId && !one('SELECT 1 FROM http_connections WHERE id = ?', connectionId))
    throw badRequest(`${where}: the HTTP connection no longer exists`);
  const url = String(input.url ?? '').trim();
  if (!url && !connectionId) throw badRequest(`${where}: enter a URL`);
  if (url.length > 4000) throw badRequest(`${where}: the URL is too long`);
  // Without a connection the URL must be complete; it may contain placeholders that are filled in later.
  if (!connectionId && !/^https?:\/\/[^\s/]/i.test(url) && !url.startsWith('{{'))
    throw badRequest(`${where}: the URL must start with https:// or http://`);
  const bodyType = BODY_TYPES.includes(input.bodyType as RequestSpec['bodyType'])
    ? (input.bodyType as RequestSpec['bodyType'])
    : method === 'GET' || method === 'DELETE'
      ? 'none'
      : 'json';
  const body = bodyType === 'none' ? undefined : String(input.body ?? '').slice(0, 100_000);
  return {
    ...(connectionId ? { connection: connectionId } : {}),
    method: method as RequestSpec['method'],
    url,
    headers: cleanHeaders(input.headers, where),
    bodyType,
    ...(body !== undefined ? { body } : {}),
  };
}

/**
 * An IPv4 address written as IPv6 (::ffff:169.254.169.254, which a URL turns into ::ffff:a9fe:a9fe, or the NAT64
 * form 64:ff9b::a9fe:a9fe) is the IPv4 address, so it is checked as one.
 */
export function unmapped(address: string): string {
  const a = address.toLowerCase();
  const m = /^(?:::ffff:|0:0:0:0:0:ffff:|64:ff9b::)(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(a);
  if (!m) return address;
  if (m[1]) return m[1];
  const hi = parseInt(m[2], 16),
    lo = parseInt(m[3], 16);
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

/** Link-local addresses, and where cloud providers serve metadata and credentials to the machine itself. */
function refused(address: string): boolean {
  const a = unmapped(address).toLowerCase();
  return (
    a.startsWith('169.254.') || // link-local: the metadata service of most providers is 169.254.169.254
    /^fe[89ab][0-9a-f]:/.test(a) || // link-local, IPv6
    a === '100.100.100.200' || // Alibaba Cloud
    a.startsWith('fd00:ec2::') || // AWS over IPv6
    a === 'fd20:ce::254' || // Google Cloud over IPv6
    a === '168.63.129.16' // Azure: the address of the platform, which hands a machine its configuration
  );
}
const refusal = (host: string) =>
  new HttpError(400, `${host} is a link-local or metadata address and cannot be called`);

const hostOf = (u: URL) => u.hostname.replace(/^\[|\]$/g, '');
const addressesOf = async (host: string): Promise<string[]> =>
  net.isIP(host) ? [host] : (await dns.promises.lookup(host, { all: true })).map((a) => a.address);

/** Link-local and cloud metadata addresses are never called, whatever a definition says. */
export async function checkHost(u: URL): Promise<void> {
  const host = hostOf(u);
  const addrs = await addressesOf(host).catch(() => {
    throw new HttpError(502, `${host} cannot be resolved`);
  });
  if (addrs.some(refused)) throw refusal(host);
}

/**
 * The same check at the moment the connection is made, on the address it is made to. A name is looked up again to
 * connect, and whoever runs its name server can answer differently the second time.
 */
const checkedLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, options, (err, address, family) => {
    const found = typeof address === 'string' ? [address] : (address ?? []).map((a) => a.address);
    callback(err ?? (found.some(refused) ? refusal(hostname) : null), address, family);
  });
};

/**
 * `fetch` for the addresses of the settings: single sign-on, AI, d.3, TOPdesk and Tenable. It refuses link-local and
 * metadata addresses, and a redirect, which could lead to one and would take the request along. Both are an HttpError
 * that says so; whoever catches what `fetch` throws lets it pass. The address is checked before the call only. The
 * requests below are checked once more when the connection is made, as not only administrators enter their addresses.
 */
export const checkedFetch: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  // A name that cannot be resolved here is left to fetch: it says so, or hands the name to a proxy that can.
  const addrs = await addressesOf(hostOf(url)).catch(() => []);
  if (addrs.some(refused)) throw refusal(hostOf(url));
  const res = await fetch(input, { ...init, redirect: 'manual' });
  const location = res.headers.get('location');
  if (res.status < 300 || res.status >= 400 || !location) return res;
  await res.body?.cancel();
  // Without the query: the address of a sign-in page carries what belongs to one sign-in there.
  const to = URL.canParse(location, url) ? new URL(location, url) : null;
  throw new HttpError(
    502,
    `${url.host} answered with a redirect (${res.status}) to ${to ? to.origin + to.pathname : '?'}. Use the final address.`,
  );
};

/**
 * Ports of other protocols, as browsers and fetch refuse them (the list of the Fetch standard): a request shaped with
 * care is read as commands by a mail server and the like.
 */
const BAD_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110,
  111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532,
  540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061,
  6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

// Connections are kept for the next page of a list, and closed when nothing used them for a few seconds.
const secureAgent = () => new https.Agent({ keepAlive: true, timeout: 4000 });
const agents = { 'http:': new http.Agent({ keepAlive: true, timeout: 4000 }), 'https:': secureAgent() };

/**
 * For when the list of trusted certificates changed: the next request makes a connection of its own. One that is still
 * open, or that resumes an earlier TLS session, is not checked against the new list. What is under way finishes on the
 * old connections, which then close like any other that nothing uses.
 */
export const renewConnections = () => {
  agents['https:'] = secureAgent();
};

export type Answer = { status: number; ok: boolean; headers: Record<string, string>; body: Buffer };

function unpacked(res: http.IncomingMessage): Readable {
  const how = String(res.headers['content-encoding'] ?? '')
    .trim()
    .toLowerCase();
  // An answer that was cut short gives what arrived, as fetch does.
  const lenient = { flush: zlib.constants.Z_SYNC_FLUSH, finishFlush: zlib.constants.Z_SYNC_FLUSH };
  const unpack =
    how === 'gzip' || how === 'x-gzip'
      ? zlib.createGunzip(lenient)
      : how === 'deflate'
        ? zlib.createInflate(lenient)
        : how === 'br'
          ? zlib.createBrotliDecompress()
          : null;
  if (!unpack) return res;
  res.on('error', (err) => unpack.destroy(err));
  return res.pipe(unpack);
}

/**
 * One request to an address somebody entered, and its answer. Never to a link-local or metadata address, also when the
 * name changes its answer between the check and the connection: that is why this is not fetch, which gives no say in
 * the address it connects to. Redirects are not followed; the answer says where one points. With `read: false` the
 * answer is not read, only its status.
 */
export async function exchange(
  target: URL,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    timeout: number;
    maxBytes?: number;
    read?: boolean;
  },
): Promise<Answer> {
  if (!/^https?:$/.test(target.protocol)) throw badRequest('Only http and https addresses can be called');
  if (target.username || target.password)
    throw badRequest('Put credentials in an HTTP connection or a header, not in the address');
  if (BAD_PORTS.has(Number(target.port))) throw badRequest(`Port ${target.port} is not for HTTP and cannot be called`);
  await checkHost(target);
  const signal = AbortSignal.timeout(init.timeout);
  const secure = target.protocol === 'https:';
  const failure = (err: NodeJS.ErrnoException | null | undefined) =>
    err instanceof HttpError
      ? err
      : new HttpError(
          502,
          signal.aborted
            ? `${target.host} did not answer within ${init.timeout / 1000} seconds`
            : `${target.host} could not be reached (${err?.code ?? err?.name ?? err?.message})`,
        );
  return new Promise<Answer>((resolve, reject) => {
    const fail = (err: unknown) => {
      req.destroy();
      reject(failure(err as NodeJS.ErrnoException));
    };
    const req = (secure ? https : http).request(
      target,
      {
        method: init.method,
        // Header names come in lower case. A packed answer is asked for as fetch asked for it.
        headers: { 'accept-encoding': secure ? 'br, gzip, deflate' : 'gzip, deflate', ...init.headers },
        agent: agents[secure ? 'https:' : 'http:'],
        lookup: checkedLookup,
        signal,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers[k] = [v].flat().join(', ');
        const done = (body: Buffer) => resolve({ status, ok: status >= 200 && status < 300, headers, body });
        if (init.read === false) {
          // What follows the status is let go by. A connection that breaks meanwhile is nothing to report.
          res.on('error', () => {});
          res.resume();
          return done(Buffer.alloc(0));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        const body = unpacked(res);
        body.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (init.maxBytes && size > init.maxBytes) {
            body.destroy();
            return fail(
              new HttpError(502, `The answer of ${target.host} is larger than ${init.maxBytes / 1024 / 1024} MB`),
            );
          }
          chunks.push(chunk);
        });
        body.on('end', () => done(Buffer.concat(chunks)));
        body.on('error', fail);
      },
    );
    req.on('error', fail);
    req.end(init.body);
  }).catch((err) => {
    // Also what is refused before anything is sent, such as a header value with a character no header may have.
    throw failure(err);
  });
}

function resolveUrl(spec: RequestSpec, conn: Connection | null, url: string): URL {
  let target: URL;
  try {
    if (!conn) target = new URL(url);
    else if (/^https?:\/\//i.test(url)) target = new URL(url);
    else target = new URL(conn.baseUrl + (url && !url.startsWith('/') && !url.startsWith('?') ? '/' : '') + url);
  } catch {
    throw badRequest(`"${url.slice(0, 200)}" is not a valid address`);
  }
  if (!/^https?:$/.test(target.protocol)) throw badRequest('Only http and https addresses can be called');
  // The secret of a connection only goes to the connection's own address. Both are compared as URL writes them, or an
  // address saved with capitals in the host or with the default port would never match itself.
  const base = conn ? new URL(conn.baseUrl).href.replace(/\/+$/, '') : '';
  if (conn && !(target.href === base || target.href.startsWith(base + '/') || target.href.startsWith(base + '?'))) {
    throw badRequest(`The address must start with the address of the connection "${conn.name}" (${conn.baseUrl})`);
  }
  return target;
}

export type Fill = (s: string, mode: 'text' | 'url' | 'json') => string;
const plain: Fill = (s) => s;

/** Sends one request. `fill` replaces placeholders, with escaping that suits the URL, a JSON body or text. */
export async function send(spec: RequestSpec, fill: Fill = plain, urlOverride?: string): Promise<Response> {
  const conn = spec.connection ? connection(spec.connection) : null;
  const target = resolveUrl(spec, conn, urlOverride ?? fill(spec.url, 'url'));
  const headers: Record<string, string> = {
    'user-agent': 'Stellwerk',
    accept: 'application/json, text/plain;q=0.9, */*;q=0.5',
  };
  for (const h of conn?.headers ?? []) headers[h.name.toLowerCase()] = h.value;
  const s = conn?.secret ?? {};
  if (conn?.authType === 'bearer') headers.authorization = `Bearer ${s.token}`;
  if (conn?.authType === 'basic')
    headers.authorization = `Basic ${Buffer.from(`${s.username}:${s.password ?? ''}`).toString('base64')}`;
  if (conn?.authType === 'header' && s.headerName) headers[s.headerName.toLowerCase()] = s.headerValue ?? '';
  for (const h of spec.headers) headers[h.name.toLowerCase()] = fill(h.value, 'text').replace(/[\r\n]/g, ' ');
  let body: string | undefined;
  if (spec.bodyType !== 'none' && spec.body !== undefined && spec.method !== 'GET') {
    body = fill(spec.body, spec.bodyType === 'json' ? 'json' : spec.bodyType === 'form' ? 'url' : 'text');
    headers['content-type'] ??=
      spec.bodyType === 'json'
        ? 'application/json'
        : spec.bodyType === 'form'
          ? 'application/x-www-form-urlencoded'
          : 'text/plain; charset=utf-8';
    if (spec.bodyType === 'json') {
      try {
        JSON.parse(body);
      } catch {
        throw badRequest(
          'The body is not valid JSON after the placeholders were filled in. Use {{json …}} for values inside JSON.',
        );
      }
    }
  }
  const started = Date.now();
  const res = await exchange(target, { method: spec.method, headers, body, timeout: TIMEOUT, maxBytes: MAX_BYTES });
  if (res.status >= 300 && res.status < 400)
    throw new HttpError(
      502,
      `${target.host} answered with a redirect (${res.status}) to ${res.headers.location ?? '?'}. Use the final address.`,
    );
  const text = res.body.toString('utf8');
  const contentType = res.headers['content-type'] ?? '';
  let json: unknown = undefined;
  if (/json/i.test(contentType) || /^\s*[[{]/.test(text)) {
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON after all */
    }
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(res.headers)) if (!/set-cookie/i.test(k)) out[k] = v;
  return {
    status: res.status,
    ok: res.ok,
    contentType,
    headers: out,
    text,
    json,
    url: target.href,
    ms: Date.now() - started,
  };
}

/** A step on the way through an answer. It may also be a plain value, such as a text. */
type Step = { [key: string]: Step } | null | undefined;

/** Reads a value from an answer by a dotted path: data.items, value.0.id, or empty for the whole answer. */
export function pick(value: unknown, path: string | undefined): unknown {
  if (!path) return value;
  return path
    .split('.')
    .filter(Boolean)
    .reduce<Step>(
      (x, k) => (x === null || x === undefined ? undefined : Array.isArray(x) && /^\d+$/.test(k) ? x[Number(k)] : x[k]),
      value as Step,
    );
}

/** The items of an answer, for KPIs: the list at `itemsPath`, or the answer itself. Follows `nextPath` for pages. */
export async function fetchItems(spec: RequestSpec, itemsPath?: string, nextPath?: string): Promise<unknown[]> {
  const items: unknown[] = [];
  let res = await send(spec);
  for (let page = 0; ; page++) {
    if (!res.ok)
      throw new HttpError(
        502,
        `${new URL(res.url).host} answered with status ${res.status}: ${res.text.slice(0, 200)}`,
      );
    if (res.json === undefined)
      throw new HttpError(
        502,
        `${new URL(res.url).host} did not answer with JSON (${res.contentType || 'no content type'})`,
      );
    const list = pick(res.json, itemsPath);
    if (list === undefined) throw new HttpError(502, `The answer has nothing at "${itemsPath}"`);
    if (Array.isArray(list)) items.push(...list);
    else items.push(list);
    if (items.length > 200_000) throw new HttpError(502, 'The answer has too many items for a KPI');
    const next = nextPath ? pick(res.json, nextPath) : undefined;
    if (typeof next !== 'string' || !next || page >= 200) break;
    // A next page link is followed only on the same host, so a secret never travels elsewhere.
    const nextUrl = new URL(next, res.url);
    if (nextUrl.origin !== new URL(res.url).origin) break;
    res = await send(spec, plain, nextUrl.href);
  }
  return items;
}

/** For the test button in the editors: the answer, shortened. */
export async function tryRequest(input: unknown, fill?: Fill) {
  const spec = cleanRequest(input as RequestInput);
  const r = await send(spec, fill);
  return {
    status: r.status,
    ok: r.ok,
    ms: r.ms,
    url: r.url,
    contentType: r.contentType,
    headers: r.headers,
    body: r.text.length > 20_000 ? `${r.text.slice(0, 20_000)}…` : r.text,
    json: r.json !== undefined && r.text.length <= 200_000 ? r.json : undefined,
  };
}
