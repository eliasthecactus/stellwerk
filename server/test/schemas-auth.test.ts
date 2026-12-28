import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';

// The routes for signing in and for the own account say in their schema what they take. What they did with a
// request before is kept: an address is cut and read without regard to case, a field is emptied with null.
describe('schemas of sign-in and account', () => {
  let app: FastifyInstance;
  let admin: Client;
  let me: Client;
  beforeAll(async () => {
    ({ app, admin } = await setup());
    me = (await userWithRole(app, admin, 'Contributor', 'schemas@test.example')).client;
  });
  afterAll(async () => {
    await shutdown(app);
  });

  // As somebody who is not signed in, from an address of its own each time: sign-in is limited per address.
  const from = () => `10.8.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  const send = async (method: 'GET' | 'POST', url: string, payload?: object) => {
    const res = await app.inject({ method, url, payload, remoteAddress: from() });
    return { status: res.statusCode, location: res.headers.location, body: res.body ? res.json() : null };
  };
  const refused = async (answer: Promise<{ status: number; body: unknown }>, error: string, note: unknown) => {
    const res = await answer;
    expect(res.body, JSON.stringify(note)).toEqual({ error });
    expect(res.status).toBe(400);
  };

  describe('sign-in', () => {
    it('answers the sign-in page without a session, and reads an address as it was typed', async () => {
      expect((await send('GET', '/api/auth/config')).status).toBe(200);
      const how = await send('POST', '/api/auth/discover', { email: '  Admin@Test.Example ' });
      expect(how).toMatchObject({ status: 200, body: { method: 'password' } });
    });

    it('has its own words for what is no address, and the usual ones for what is no text', async () => {
      const cases: [object, string][] = [
        [{ email: 'somebody' }, 'Enter an email address'],
        [{ email: '' }, 'Enter an email address'],
        [{ email: 5 }, 'email must be text'],
        [{ email: ['a@b.example'] }, 'email must be text'],
        [{}, 'email is required'],
      ];
      for (const [body, error] of cases) await refused(send('POST', '/api/auth/discover', body), error, body);
    });

    it('refuses a sign-in that is not an address and a password as text', async () => {
      const email = 'admin@test.example';
      const cases: [object, string][] = [
        [{}, 'email is required'],
        [{ email: 5, password: 'x' }, 'email must be text'],
        [{ email: '  ', password: 'x' }, 'email is required'],
        [{ email }, 'password is required'],
        [{ email, password: '' }, 'password is required'],
        [{ email, password: '   ' }, 'password is required'],
        [{ email, password: 12345678 }, 'password must be text'],
        [{ email, password: 'x'.repeat(1001) }, 'password is too long'],
        [{ email, password: 'correct-horse-battery', code: 123456 }, 'code must be text'],
      ];
      for (const [body, error] of cases) await refused(send('POST', '/api/auth/login', body), error, body);
    });

    it('signs in as before: spaces around address and password do not count, nor does a code that is not asked for', async () => {
      const typed = { email: '  ADMIN@test.example ', password: ' correct-horse-battery ' };
      expect((await send('POST', '/api/auth/login', typed)).status).toBe(200);
      expect((await send('POST', '/api/auth/login', { ...typed, code: null, remember: true })).status).toBe(200);
      const wrong = await send('POST', '/api/auth/login', { ...typed, password: 'not-the-password' });
      expect(wrong).toMatchObject({ status: 401, body: { error: 'Email or password is not correct' } });
    });

    it('reads the query of single sign-on, and answers a browser with a page to go to', async () => {
      // Not switched on here: the start says so, the way back leads to the sign-in page.
      const start = await send('GET', '/api/auth/oidc/login?login_hint=anna@test.example&next=/risks&more=1');
      expect(start).toMatchObject({ status: 404, body: { error: 'Single sign-on is not enabled' } });
      // A query holds text and nothing else, and of a name given twice the last one counts: nothing to refuse.
      expect((await send('GET', '/api/auth/oidc/login?next=/a&next=/b')).status).toBe(404);
      const back = await send('GET', '/api/auth/oidc/callback?state=1&code=2&session_state=3');
      expect(back.status).toBe(302);
      expect(back.location).toBe(`/login?error=${encodeURIComponent('Single sign-on is not enabled')}`);
    });
  });

  describe('the own account', () => {
    it('refuses a change of the wrong kind and names the field', async () => {
      const cases: [object, string][] = [
        [{ name: '' }, 'name is required'],
        [{ name: 5 }, 'name must be text'],
        [{ name: 'x'.repeat(201) }, 'name is too long'],
        [{ locale: 'fr' }, 'locale must be one of en, de'],
        [{ locale: 1 }, 'locale must be one of en, de'],
        [{ notifyAssigned: 'yes' }, 'notifyAssigned must be true or false'],
        [{ notifyDue: 1 }, 'notifyDue must be true or false'],
        [{ deputyId: 7 }, 'deputyId must be text'],
        [{ absentFrom: '27.12.2026' }, 'absentFrom must be a date (YYYY-MM-DD)'],
        [{ absentUntil: 20261227 }, 'absentUntil must be text'],
      ];
      for (const [body, error] of cases) await refused(me.patch('/api/me', body), error, body);
    });

    it('changes what is named, cuts the name, and leaves alone what the schema does not know', async () => {
      const res = await me.patch('/api/me', {
        name: '  Ada Schema ',
        locale: 'de',
        notifyDue: false,
        email: 'somebody-else@test.example',
        permissions: ['admin.users'],
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ name: 'Ada Schema', locale: 'de', email: 'schemas@test.example' });
      expect(res.body.notifyDue).toBe(false);
      expect(res.body.permissions).not.toContain('admin.users');
      expect((await me.patch('/api/me', { locale: null })).body.locale).toBeNull();
    });

    it('empties deputy and absence with null and with empty text', async () => {
      const day = '2031-05-04';
      const set = await me.patch('/api/me', { absentFrom: day, absentUntil: day });
      expect(set.body.absence).toMatchObject({ absentFrom: day, absentUntil: day });
      expect((await me.patch('/api/me', { absentFrom: '', absentUntil: null, deputyId: '' })).status).toBe(200);
      expect((await me.get('/api/me')).body.absence).toMatchObject({ absentFrom: null, absentUntil: null });
    });

    it('checks a new password as text, and counts its length without the spaces around it', async () => {
      const cases: [object, string][] = [
        [{}, 'newPassword is required'],
        [{ newPassword: 1234567890 }, 'newPassword must be text'],
        [{ newPassword: ' '.repeat(12) }, 'newPassword is required'],
        [{ newPassword: 'x'.repeat(1001) }, 'newPassword is too long'],
        [{ newPassword: 'a-long-new-password', currentPassword: 5 }, 'currentPassword must be text'],
        [{ newPassword: '  short    ' }, 'The new password needs at least 10 characters'],
        [{ newPassword: 'a-long-new-password' }, 'The current password is not correct'],
      ];
      for (const [body, error] of cases) await refused(me.post('/api/me/password', body), error, body);
    });

    it('takes days as a whole number for a token, and none for one that does not expire', async () => {
      const cases: [object, string][] = [
        [{}, 'name is required'],
        [{ name: 7 }, 'name must be text'],
        [{ name: 'x'.repeat(101) }, 'name is too long'],
        [{ name: 'T', expiresInDays: '30' }, 'expiresInDays must be a whole number'],
        [{ name: 'T', expiresInDays: 1.5 }, 'expiresInDays must be a whole number'],
        [{ name: 'T', expiresInDays: -1 }, 'expiresInDays must be at least 0'],
      ];
      for (const [body, error] of cases) await refused(me.post('/api/me/tokens', body), error, body);
      const lasting = await me.post('/api/me/tokens', { name: ' Lasting ', expiresInDays: null });
      const short = await me.post('/api/me/tokens', { name: 'Short', expiresInDays: 30 });
      expect(lasting.body.token).toMatch(/^swk_/);
      const list = (await me.get('/api/me/tokens')).body as { id: string; name: string; expires_at: string | null }[];
      expect(list.find((t) => t.id === lasting.body.id)).toMatchObject({ name: 'Lasting', expires_at: null });
      expect(list.find((t) => t.id === short.body.id)?.expires_at).toMatch(/^\d{4}-/);
      expect((await me.del(`/api/me/tokens/${short.body.id}`)).status).toBe(200);
      expect(((await me.get('/api/me/tokens')).body as unknown[]).length).toBe(1);
    });

    it('checks password and code of the second factor as text', async () => {
      await refused(me.post('/api/me/totp/setup', {}), 'password is required', 'setup');
      await refused(me.post('/api/me/totp/setup', { password: 5 }), 'password must be text', 'setup');
      await refused(me.post('/api/me/totp/setup', { password: 'not-it' }), 'The password is not correct', 'setup');
      await refused(me.post('/api/me/totp/enable', {}), 'code is required', 'enable');
      await refused(me.post('/api/me/totp/enable', { code: 123456 }), 'code must be text', 'enable');
      await refused(me.post('/api/me/totp/enable', { code: '123456' }), 'Start the setup first', 'enable');
      await refused(me.post('/api/me/totp/disable', { password: 5 }), 'password must be text', 'disable');
      // Nothing is set up: there is nothing to prove, as before.
      expect((await me.post('/api/me/totp/disable', {})).body).toEqual({ ok: true });
    });

    it('asks somebody who is not signed in to sign in, whatever they sent', async () => {
      const stranger = client(app);
      for (const res of [
        await stranger.patch('/api/me', { name: 5 }),
        await stranger.post('/api/me/password', {}),
        await stranger.post('/api/me/tokens', { name: 7 }),
        await stranger.del('/api/me/tokens/1'),
        await stranger.post('/api/me/totp/setup', {}),
        await stranger.post('/api/me/totp/enable', {}),
        await stranger.post('/api/me/totp/disable', { password: 5 }),
        await stranger.del('/api/admin/users/1/totp'),
      ])
        expect(res).toMatchObject({ status: 401, body: { error: 'Authentication required' } });
    });
  });
});
