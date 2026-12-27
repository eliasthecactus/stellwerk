import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, login, setup, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { replacePassword } from '../src/auth.js';
import { hashPassword, hashPasswordSync, verifyPassword } from '../src/crypto.js';
import { one, run } from '../src/db.js';

// Hashes as they were stored before hashing moved off the main thread: scrypt, with the cost in the second part.
const BEFORE = {
  password: 'a-password-from-before',
  hash: 'scrypt$32768$AAECAwQFBgcICQoLDA0ODw==$+SCt+o83oGr3BxK5qnQkYIhDnVNRJqUbqaHObc9BAhSodG8IyRgbqdvEoBT8hYaRnf2CGyWSQ/z0g8DN1vqzjA==',
};
const LONG_AGO = {
  password: 'a-password-from-long-ago',
  hash: 'scrypt$16384$Dw4NDAsKCQgHBgUEAwIBAA==$+pPcm0QB29kaDXoRnDgF7WQGMWXiSQxiHF+2Ycke8G27ymTNV6dxlf3+LsBbKTZWVLf705z5lsqR4VCa3r6Z7A==',
};

describe('password hashes', () => {
  let app: FastifyInstance;
  let admin: Client;
  let userId = '';
  const EMAIL = 'hashes@test.example';
  const stored = () =>
    one<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', userId)!.password_hash;
  const signIn = (password: string) => client(app).post('/api/auth/login', { email: EMAIL, password });

  beforeAll(async () => {
    ({ app, admin } = await setup());
    const res = await admin.post('/api/admin/users', {
      email: EMAIL,
      name: 'Hashes',
      password: 'another-long-password',
    });
    expect(res.status).toBe(201);
    userId = res.body.id;
  });
  afterAll(async () => {
    await shutdown(app);
  });

  it('checks a password against a hash, with the cost the hash names', async () => {
    expect(await verifyPassword(BEFORE.password, BEFORE.hash)).toBe(true);
    expect(await verifyPassword(LONG_AGO.password, LONG_AGO.hash)).toBe(true);
    expect(await verifyPassword(BEFORE.password, LONG_AGO.hash)).toBe(false);
    expect(await verifyPassword('', BEFORE.hash)).toBe(false);
    expect(await verifyPassword(BEFORE.password, null)).toBe(false);
    expect(await verifyPassword(BEFORE.password, 'plain-text')).toBe(false);
  });

  it('writes the same kind of hash at the start and while running', async () => {
    const atStart = hashPasswordSync('correct-horse-battery'),
      running = await hashPassword('correct-horse-battery');
    expect(atStart).toMatch(/^scrypt\$32768\$[A-Za-z0-9+/]+=*\$[A-Za-z0-9+/]+=*$/);
    expect(running).toMatch(/^scrypt\$32768\$[A-Za-z0-9+/]+=*\$[A-Za-z0-9+/]+=*$/);
    expect(atStart).not.toBe(running);
    expect(await verifyPassword('correct-horse-battery', atStart)).toBe(true);
    expect(await verifyPassword('correct-horse-battery', running)).toBe(true);
  });

  it('signs in an account whose hash was stored before the change', async () => {
    run('UPDATE users SET password_hash = ? WHERE id = ?', BEFORE.hash, userId);
    expect((await signIn(BEFORE.password)).status).toBe(200);
    expect((await signIn('not-the-password')).status).toBe(401);
    run('UPDATE users SET password_hash = ? WHERE id = ?', LONG_AGO.hash, userId);
    expect((await signIn(LONG_AGO.password)).status).toBe(200);
  });

  it('answers sign-ins that arrive together', async () => {
    const answers = await Promise.all([
      signIn(LONG_AGO.password),
      signIn('not-the-password'),
      signIn(LONG_AGO.password),
    ]);
    expect(answers.map((a) => a.status)).toEqual([200, 401, 200]);
  });

  it('sets a new password only while the one that was checked is still stored', async () => {
    const next = await hashPassword('the-next-password');
    expect(replacePassword(userId, BEFORE.hash, next)).toBe(false);
    expect(stored()).toBe(LONG_AGO.hash);
    expect(replacePassword(userId, LONG_AGO.hash, next)).toBe(true);
    expect(stored()).toBe(next);
    // An account without a password, as single sign-on makes them, gets its first one the same way.
    run('UPDATE users SET password_hash = NULL WHERE id = ?', userId);
    expect(replacePassword(userId, next, BEFORE.hash)).toBe(false);
    expect(replacePassword(userId, null, BEFORE.hash)).toBe(true);
  });

  it('changes the own password in the browser, and the old one stops working', async () => {
    const me = await login(app, EMAIL, BEFORE.password);
    expect(
      (await me.post('/api/me/password', { currentPassword: 'not-the-password', newPassword: 'a-brand-new-password' }))
        .status,
    ).toBe(400);
    expect(
      (await me.post('/api/me/password', { currentPassword: BEFORE.password, newPassword: 'a-brand-new-password' }))
        .status,
    ).toBe(200);
    expect(await verifyPassword('a-brand-new-password', stored())).toBe(true);
    expect((await signIn(BEFORE.password)).status).toBe(401);
  });
});
