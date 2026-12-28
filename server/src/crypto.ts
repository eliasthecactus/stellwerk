import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config } from './config.js';

export const uuid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
export const sha256 = (s: string | Buffer) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const hmac = (s: string) => crypto.createHmac('sha256', config.secret).update(s).digest('hex');

const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

/** scrypt on a thread of its own: the 100 ms or so that one hash takes do not hold up every other request. */
export const scrypt = promisify(crypto.scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: crypto.ScryptOptions,
) => Promise<Buffer>;
const stored = (salt: Buffer, hash: Buffer) =>
  `scrypt$${SCRYPT.N}$${salt.toString('base64')}$${hash.toString('base64')}`;

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  return stored(salt, await scrypt(password, salt, 64, SCRYPT));
}

/** For the start and the command line, where nothing else is waiting. */
export function hashPasswordSync(password: string): string {
  const salt = crypto.randomBytes(16);
  return stored(salt, crypto.scryptSync(password, salt, 64, SCRYPT));
}

export async function verifyPassword(password: string, hashed: string | null | undefined): Promise<boolean> {
  if (!hashed) return false;
  const [algo, n, salt, hash] = hashed.split('$');
  if (algo !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = await scrypt(password, Buffer.from(salt, 'base64'), expected.length, { ...SCRYPT, N: Number(n) });
  return crypto.timingSafeEqual(expected, actual);
}

const encKey = () =>
  crypto
    .createHash('sha256')
    .update('enc:' + config.secret)
    .digest();

/** Encrypts a secret for storage in the settings table (AES-256-GCM). */
export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `enc:v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${data.toString('base64')}`;
}

export function decrypt(stored: string): string {
  if (!stored.startsWith('enc:v1:')) return stored;
  const [, , iv, tag, data] = stored.split(':');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encKey(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}

/**
 * What is stored of a secret when its connection is saved. A secret only ever goes to the address it was entered for:
 * when that changes and no new secret comes with the change (`sent` is null), the stored one is removed. Otherwise
 * whoever may change the address could have the secret sent to one of their own. `was` and `is` are what decides where
 * the secret goes, before and after, both tidied: the same address written in another way is no change.
 */
export function secretToKeep(sent: string | null, stored: string, was: unknown, is: unknown): string {
  if (sent !== null) return sent;
  return JSON.stringify(was) === JSON.stringify(is) ? stored : '';
}

/** Stable JSON serialisation, used for hashes that must be reproducible. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const obj = value as Record<string, unknown>;
  return (
    '{' +
    Object.keys(obj)
      .sort()
      .filter((k) => obj[k] !== undefined)
      .map((k) => JSON.stringify(k) + ':' + canonical(obj[k]))
      .join(',') +
    '}'
  );
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
