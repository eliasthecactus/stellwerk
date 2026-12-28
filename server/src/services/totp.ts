/**
 * Second factor for password sign-in: time-based one-time codes (RFC 6238, SHA-1, 6 digits, 30 seconds), as the
 * usual authenticator apps make them, and recovery codes for a lost phone. Single sign-on is not affected: there
 * the identity provider asks for the second factor.
 */
import crypto from 'node:crypto';
import { one, parse, run } from '../db.js';
import { decrypt, encrypt, sha256 } from '../crypto.js';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32(buf: Buffer): string {
  let bits = 0,
    value = 0,
    out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function fromBase32(s: string): Buffer {
  let bits = 0,
    value = 0;
  const out: number[] = [];
  for (const ch of s.toUpperCase().replace(/[^A-Z2-7]/g, '')) {
    value = (value << 5) | ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const stepAt = (ms = Date.now()) => Math.floor(ms / 30_000);

export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const offset = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** The step a code belongs to, one step of clock drift either way, or null when it fits none. */
export function matchStep(secret: string, code: string, ms = Date.now()): number | null {
  const c = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const now = stepAt(ms);
  for (const step of [now, now - 1, now + 1]) {
    const expected = codeAt(secret, step);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(c))) return step;
  }
  return null;
}

export const newSecret = () => base32(crypto.randomBytes(20));
export const otpauthUri = (secret: string, account: string, issuer: string) =>
  `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;

const recoveryHash = (code: string) => sha256('recovery:' + code.toUpperCase().replace(/[^A-Z0-9]/g, ''));
export function newRecoveryCodes(): { plain: string[]; hashed: string[] } {
  const plain = Array.from({ length: 10 }, () => {
    const s = base32(crypto.randomBytes(7)).slice(0, 10);
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
  return { plain, hashed: plain.map(recoveryHash) };
}

type UserRow = {
  id: string;
  totp_secret: string | null;
  totp_enabled: number;
  totp_recovery: string;
  totp_last_step: number;
};

export const storeSecret = (userId: string, secret: string) =>
  run(
    "UPDATE users SET totp_secret = ?, totp_enabled = 0, totp_recovery = '[]', totp_last_step = 0 WHERE id = ?",
    encrypt(secret),
    userId,
  );
export const pendingSecret = (u: Pick<UserRow, 'totp_secret'>): string | null => {
  try {
    return u.totp_secret ? decrypt(u.totp_secret) : null;
  } catch {
    return null;
  }
};
export const clearTotp = (userId: string) =>
  run(
    "UPDATE users SET totp_secret = NULL, totp_enabled = 0, totp_recovery = '[]', totp_last_step = 0 WHERE id = ?",
    userId,
  );

/**
 * Checks a code from the app or a recovery code. A code from the app counts once: the step it belongs to is
 * remembered, so a code somebody watched being typed cannot be used again. A recovery code is used up.
 */
export function verifySecondFactor(userId: string, input: unknown, ms = Date.now()): 'totp' | 'recovery' | null {
  const u = one<UserRow>(
    'SELECT id, totp_secret, totp_enabled, totp_recovery, totp_last_step FROM users WHERE id = ?',
    userId,
  );
  const secret = u ? pendingSecret(u) : null;
  const code = typeof input === 'string' ? input.trim() : '';
  if (!u || !secret || !code) return null;
  const step = matchStep(secret, code, ms);
  if (step !== null) {
    if (step <= u.totp_last_step) return null;
    run('UPDATE users SET totp_last_step = ? WHERE id = ?', step, u.id);
    return 'totp';
  }
  const hashes = parse<string[]>(u.totp_recovery, []);
  const i = hashes.indexOf(recoveryHash(code));
  if (i < 0 || code.replace(/[^A-Za-z0-9]/g, '').length !== 10) return null;
  hashes.splice(i, 1);
  run('UPDATE users SET totp_recovery = ? WHERE id = ?', JSON.stringify(hashes), u.id);
  return 'recovery';
}
