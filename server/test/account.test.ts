import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { all } from '../src/db.js';
import { sendDigests, sendReminders } from '../src/services/reminders.js';
import { codeAt, stepAt } from '../src/services/totp.js';

// Reminders go by the day of the server's own clock (`day` in reminders.ts), not by the day in UTC, so these do too.
const day = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

describe('reminders and second factor', () => {
  let app: FastifyInstance;
  let admin: Client;
  beforeAll(async () => {
    ({ app, admin } = await setup());
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await shutdown(app);
  });

  describe('reminders and the weekly summary', () => {
    const mails = (like: string) =>
      all<{ recipient: string; subject: string; text: string }>(
        'SELECT recipient, subject, text FROM outbox WHERE subject LIKE ? ORDER BY created_at',
        like,
      );

    it('tells an owner once when a date comes close and once when it has passed', async () => {
      const owner = await userWithRole(app, admin, 'Contributor', 'owner@test.example');
      await admin.post('/api/records/tasks', {
        title: 'Renew certificate',
        owner_id: owner.id,
        data: { due_date: day(3) },
      });
      await admin.post('/api/records/tasks', { title: 'Far away', owner_id: owner.id, data: { due_date: day(60) } });
      await admin.post('/api/records/tasks', {
        title: 'Done already',
        owner_id: owner.id,
        status: 'done',
        data: { due_date: day(-5) },
      });
      const overdue = (
        await admin.post('/api/records/risks', {
          title: 'Old risk',
          owner_id: owner.id,
          data: { likelihood: 2, impact: 2, review_date: day(-2) },
        })
      ).body;

      expect(sendReminders()).toBe(1);
      const first = mails('2 records are due');
      expect(first.length).toBe(1);
      expect(first[0].recipient).toBe('owner@test.example');
      expect(first[0].text).toMatch(/Renew certificate/);
      expect(first[0].text).toMatch(/Old risk[\s\S]*overdue/);
      expect(first[0].text).not.toMatch(/Far away|Done already/);
      expect(sendReminders()).toBe(0);

      // The date passes: one more mail, for that record only.
      const later = new Date();
      later.setDate(later.getDate() + 4);
      expect(sendReminders(later)).toBe(1);
      expect(mails('Due: %Renew certificate').length).toBe(1);

      // Moving the date starts over.
      await admin.patch(`/api/records/risks/${overdue.id}`, { data: { review_date: day(5) } });
      expect(sendReminders()).toBe(1);

      await owner.client.patch('/api/me', { notifyDue: false });
      await admin.post('/api/records/tasks', { title: 'Quiet', owner_id: owner.id, data: { due_date: day(1) } });
      expect(sendReminders()).toBe(0);
      await owner.client.patch('/api/me', { notifyDue: true });
      await admin.put('/api/admin/settings', { notifications: { reminders: false } });
      expect(sendReminders()).toBe(0);
    });

    it('sends the summary on its weekday, once, and only to people with something on their desk', async () => {
      const monday = new Date(2031, 0, 6, 9, 0),
        tuesday = new Date(2031, 0, 7, 9, 0),
        early = new Date(2031, 0, 6, 5, 0);
      expect(sendDigests(tuesday)).toBe(0);
      expect(sendDigests(early)).toBe(0);
      await admin.put('/api/admin/settings', { notifications: { digest: false } });
      expect(sendDigests(new Date(), true)).toBe(0);
      await admin.put('/api/admin/settings', { notifications: { digest: true } });
      expect(monday.getDay()).toBe(1);
      expect(sendDigests(new Date(), true)).toBe(1);
      const mail = mails('Your week:%');
      expect(mail.length).toBe(1);
      expect(mail[0].recipient).toBe('owner@test.example');
      expect(mail[0].text).toMatch(/Due in the next 7 days/);
      expect(sendDigests(new Date(), true)).toBe(0);
    });
  });

  describe('second factor', () => {
    const signIn = (email: string, password: string, code?: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email, password, code },
        remoteAddress: `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
      });

    it('matches the test vector of RFC 6238', () => {
      // Secret "12345678901234567890" in base32, at 59 seconds: 94287082, of which six digits are used.
      expect(codeAt('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', stepAt(59_000))).toBe('287082');
    });

    it('asks for a code after the password, takes each code once, and falls back to recovery codes', async () => {
      const user = await userWithRole(app, admin, 'Contributor', 'mfa@test.example');
      expect((await user.client.post('/api/me/totp/setup', { password: 'wrong' })).status).toBe(400);
      const start = await user.client.post('/api/me/totp/setup', { password: 'another-long-password' });
      expect(start.body.uri).toMatch(/^otpauth:\/\/totp\/.+secret=[A-Z2-7]{32}&/);
      expect((await user.client.post('/api/me/totp/enable', { code: '000000' })).status).toBe(400);
      // Not switched on yet: the password alone still signs in.
      expect((await signIn('mfa@test.example', 'another-long-password')).statusCode).toBe(200);
      const now = stepAt();
      const enabled = await user.client.post('/api/me/totp/enable', { code: codeAt(start.body.secret, now) });
      expect(enabled.body.recoveryCodes.length).toBe(10);
      expect((await user.client.get('/api/me')).body).toMatchObject({ totpEnabled: true, recoveryCodesLeft: 10 });

      const without = await signIn('mfa@test.example', 'another-long-password');
      expect(without.statusCode).toBe(401);
      expect(JSON.parse(without.body).details).toEqual({ totp: true });
      // A wrong password says nothing about the second factor.
      expect(
        JSON.parse((await signIn('mfa@test.example', 'wrong-password-here', '123456')).body).details,
      ).toBeUndefined();
      // The code used for the setup is spent.
      expect(
        (await signIn('mfa@test.example', 'another-long-password', codeAt(start.body.secret, now))).statusCode,
      ).toBe(401);
      expect(
        (await signIn('mfa@test.example', 'another-long-password', codeAt(start.body.secret, now + 1))).statusCode,
      ).toBe(200);
      expect(
        (await signIn('mfa@test.example', 'another-long-password', codeAt(start.body.secret, now + 1))).statusCode,
      ).toBe(401);
      const recovery = enabled.body.recoveryCodes[0];
      expect((await signIn('mfa@test.example', 'another-long-password', recovery.toLowerCase())).statusCode).toBe(200);
      expect((await signIn('mfa@test.example', 'another-long-password', recovery)).statusCode).toBe(401);
      expect((await user.client.get('/api/me')).body.recoveryCodesLeft).toBe(9);

      // An administrator takes the second factor off for someone who lost it.
      expect((await user.client.del(`/api/admin/users/${user.id}/totp`)).status).toBe(403);
      expect((await admin.del(`/api/admin/users/${user.id}/totp`)).status).toBe(200);
      expect((await signIn('mfa@test.example', 'another-long-password')).statusCode).toBe(200);
    });
  });
});
