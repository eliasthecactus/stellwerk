import crypto from 'node:crypto';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import negotiate from '@fastify/accept-negotiator';
import type { FastifyReply, FastifyRequest } from 'fastify';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}
export const badRequest = (m: string, d?: unknown) => new HttpError(400, m, d);
export const notFound = (m = 'Not found') => new HttpError(404, m);
export const forbidden = (m = 'You do not have permission to do this') => new HttpError(403, m);

export type AuthUser = {
  id: string;
  email: string;
  name: string;
  locale: string | null;
  permissions: string[];
  groups: string[];
  via: 'session' | 'token';
};
export type Actor = { id: string | null; label: string; ip?: string };

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthUser | null;
  }
}

export function can(user: Pick<AuthUser, 'permissions'> | null | undefined, perm: string): boolean {
  if (!user) return false;
  const p = user.permissions;
  return p.includes('*') || p.includes(perm) || p.includes(perm.split('.')[0] + '.*');
}

export function authed(req: FastifyRequest): AuthUser {
  if (!req.user) throw new HttpError(401, 'Authentication required');
  return req.user;
}

export function need(req: FastifyRequest, ...perms: string[]): AuthUser {
  const user = authed(req);
  if (!perms.some((p) => can(user, p))) throw forbidden();
  return user;
}

/**
 * The path a request is for, the way the router reads it: the route it found, or else the decoded address. The router
 * decodes `%61` to `a` and ends the path at `#`, so the raw address must not decide what a request may reach.
 */
export const pathOf = (req: FastifyRequest): string => req.routeOptions.url ?? decodedPath(req.url);
export function decodedPath(url: string): string {
  const raw = url.split(/[?#]/)[0];
  try {
    return decodeURI(raw);
  } catch {
    return raw;
  }
}

export const actorOf = (req: FastifyRequest): Actor => ({
  id: req.user?.id ?? null,
  label: req.user?.name ?? 'anonymous',
  ip: req.ip,
});
export const systemActor: Actor = { id: null, label: 'Workflow engine' };

export function str(v: unknown, field: string, opts: { max?: number; optional?: boolean } = {}): string {
  if (v === undefined || v === null || v === '') {
    if (opts.optional) return '';
    throw badRequest(`${field} is required`);
  }
  if (typeof v !== 'string') throw badRequest(`${field} must be text`);
  const s = v.trim();
  if (!s && !opts.optional) throw badRequest(`${field} is required`);
  if (s.length > (opts.max ?? 500)) throw badRequest(`${field} is too long`);
  return s;
}

/**
 * Something before the @, and after it a name with a dot inside. The pattern names the first dot it may stop at, so it
 * reads a text once. Written as `[^@\s]+\.[^@\s]+` it tried every dot of a long text in turn, which took minutes for
 * the largest body a request may have, and the server answered nobody meanwhile.
 */
const EMAIL = /^[^@\s]+@[^@\s][^@\s.]*\.[^@\s]+$/;
export const isEmail = (s: unknown): s is string => typeof s === 'string' && EMAIL.test(s);

/** The text without the slashes at its end. `replace(/\/+$/, '')` starts over at every slash of a long run of them. */
export function noTrailingSlash(s: string): string {
  let end = s.length;
  while (end > 0 && s[end - 1] === '/') end--;
  return s.slice(0, end);
}
export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);
// The highest level takes 80 ms for 100 kB and gains a tenth. This one takes 1 ms.
const BROTLI = { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } };

/** Whether `if-none-match` names the validator. The comparison is the weak one: `W/` in front makes no difference. */
const namedIn = (header: string | undefined, etag: string): boolean =>
  header !== undefined &&
  header.split(',').some((part) => {
    const tag = part.trim();
    return tag === '*' || tag.replace(/^W\//, '') === etag;
  });

/**
 * Sends an answer that is the same for everybody who may have it and holds nothing that a request chose, such as the
 * definitions of the registers. Only then are both of these right:
 *
 * - The answer gets a validator. A browser keeps it and asks again with `if-none-match`, and as long as nothing
 *   changed it is told so (`304`) and gets no body. Whoever signs in on that browser next reads what the person
 *   before left there, which is fine because both get the same.
 * - The answer is compressed. Other answers of the API are not: one that holds a record next to text somebody else
 *   chose tells an observer of the connection, by its compressed length, when the two agree.
 *
 * Call it after the permission check. A `304` also says that the caller may have the answer.
 */
export async function sendShared(req: FastifyRequest, reply: FastifyReply, value: unknown): Promise<FastifyReply> {
  const json = Buffer.from(JSON.stringify(value));
  const accepted = req.headers['accept-encoding'];
  const encoding = typeof accepted === 'string' ? negotiate(accepted.toLowerCase(), ['br', 'gzip']) : null;
  // Each encoding has a validator of its own, because it is other bytes.
  const hash = crypto.createHash('sha256').update(json).digest('base64url').slice(0, 22);
  const etag = `"${hash}${encoding ? `-${encoding}` : ''}"`;
  reply.header('cache-control', 'private, no-cache').header('vary', 'accept-encoding').header('etag', etag);
  if (namedIn(req.headers['if-none-match'], etag)) return reply.code(304).send();
  // Written with `header` on purpose. The code scanner does not know `reply.type`, and takes bytes that are sent
  // without a content type it can read for a page that could carry a script.
  reply.header('content-type', 'application/json; charset=utf-8');
  if (!encoding) return reply.send(json);
  const packed = await (encoding === 'br' ? brotli(json, BROTLI) : gzip(json));
  return reply.header('content-encoding', encoding).send(packed);
}
