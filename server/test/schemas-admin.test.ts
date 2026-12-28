import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, login, setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';

// The routes of the administration say in their schema what they take. A value of the wrong kind is refused before
// anything is read or changed. What a service behind a route says in its own words, it goes on saying.
describe('schemas of the administration', () => {
  let app: FastifyInstance;
  let admin: Client;
  let employee: Client;
  let roles: { id: string; name: string }[];
  beforeAll(async () => {
    ({ app, admin } = await setup());
    employee = (await userWithRole(app, admin, 'Contributor', 'no.admin@test.example')).client;
    roles = (await admin.get('/api/admin/roles')).body;
  });
  afterAll(async () => {
    await shutdown(app);
  });

  type Answer = Promise<{ status: number; body: unknown }>;
  const refused = async (answer: Answer, error: string, note: unknown) => {
    const res = await answer;
    expect(res.body, JSON.stringify(note)).toEqual({ error });
    expect(res.status).toBe(400);
  };
  const each = async (send: (body: any) => Answer, cases: [unknown, string][]) => {
    for (const [body, error] of cases) await refused(send(body), error, body);
  };

  it('asks who it is before it looks at a request, and checks the request before the permission', async () => {
    const nobody = client(app);
    expect((await nobody.post('/api/admin/users', { email: 5 })).status).toBe(401);
    expect((await nobody.get('/api/admin/audit?limit=many')).status).toBe(401);
    expect((await nobody.del('/api/admin/roles/some')).status).toBe(401);
    // Somebody without the permission learns from a request that is not well formed what the API reference says.
    expect((await employee.post('/api/admin/users', { email: 5 })).status).toBe(400);
    const proper = { email: 'never@test.example', name: 'Never' };
    expect((await employee.post('/api/admin/users', proper)).status).toBe(403);
    expect((await employee.put('/api/admin/settings', { general: { orgName: 'Taken over' } })).status).toBe(403);
    expect((await employee.get('/api/admin/audit')).status).toBe(403);
    expect((await admin.get('/api/admin/users')).body.map((u: { email: string }) => u.email)).not.toContain(
      proper.email,
    );
  });

  describe('users', () => {
    it('refuses a user of the wrong kind, in the words the route used before', async () => {
      const email = 'kinds@test.example';
      await each(
        (body) => admin.post('/api/admin/users', body),
        [
          [{}, 'email is required'],
          [{ email }, 'name is required'],
          [{ email: 5, name: 'Kinds' }, 'email must be text'],
          [{ email: '   ', name: 'Kinds' }, 'email is required'],
          [{ email: 'somebody', name: 'Kinds' }, 'email must be an email address'],
          [{ email, name: ['Kinds'] }, 'name must be text'],
          [{ email, name: 'x'.repeat(201) }, 'name is too long'],
          [{ email, name: 'Kinds', password: 12345678901 }, 'password must be text'],
          [{ email, name: 'Kinds', password: 'short' }, 'The password needs at least 10 characters'],
          [{ email, name: 'Kinds', password: '          ' }, 'The password needs at least 10 characters'],
          [{ email, name: 'Kinds', roleIds: 'all' }, 'roleIds must be a list'],
          [{ email, name: 'Kinds', roleIds: [5] }, 'roleIds[0] must be text'],
          [{ email, name: 'Kinds', roleIds: ['nothing'] }, 'roleIds: unknown id nothing'],
          [{ email, name: 'Kinds', groupIds: { a: 1 } }, 'groupIds must be a list'],
        ],
      );
      expect((await admin.get('/api/admin/users')).body.map((u: { email: string }) => u.email)).not.toContain(email);
    });

    it('reads an address as it was typed, and takes nothing for a list that is left empty', async () => {
      const made = await admin.post('/api/admin/users', {
        email: '  Typed.Address@Test.Example ',
        name: '  Typed Address ',
        password: null,
        roleIds: null,
        groupIds: null,
        somethingElse: 'not read',
      });
      expect(made.status).toBe(201);
      expect(made.body).toMatchObject({
        email: 'typed.address@test.example',
        name: 'Typed Address',
        hasPassword: false,
        roles: [],
        groups: [],
      });
      const twice = await admin.post('/api/admin/users', { email: 'TYPED.address@test.example', name: 'Again' });
      expect(twice.status).toBe(409);
    });

    it('sets a password that signing in accepts, also when it was pasted with a space around it', async () => {
      const email = 'pasted@test.example';
      const contributor = roles.find((r) => r.name === 'Contributor')!.id;
      const made = await admin.post('/api/admin/users', {
        email,
        name: 'Pasted',
        password: ' pasted-from-a-message \n',
        roleIds: [contributor],
      });
      expect(made.status).toBe(201);
      // Signing in cuts the spaces off what somebody types, so the password is kept without them.
      expect((await (await login(app, email, 'pasted-from-a-message')).get('/api/me')).status).toBe(200);
      const changed = await admin.patch(`/api/admin/users/${made.body.id}`, { password: '\tanother-pasted-one  ' });
      expect(changed.status).toBe(200);
      const me = await login(app, email, 'another-pasted-one');
      expect((await me.get('/api/me')).status).toBe(200);
      // Nine characters and a space are not ten.
      await refused(
        admin.patch(`/api/admin/users/${made.body.id}`, { password: 'nine-char ' }),
        'The password needs at least 10 characters',
        'nine and a space',
      );
      // Nothing, null and empty text leave the password as it is, and the user signed in.
      for (const password of [undefined, null, ''])
        expect((await admin.patch(`/api/admin/users/${made.body.id}`, { password, name: 'Pasted' })).status).toBe(200);
      expect((await me.get('/api/me')).status).toBe(200);
    });

    it('refuses a change of the wrong kind and leaves the user as they were', async () => {
      const made = await admin.post('/api/admin/users', { email: 'changed@test.example', name: 'Changed' });
      const id = made.body.id as string;
      await each(
        (body) => admin.patch(`/api/admin/users/${id}`, body),
        [
          [{ name: null }, 'name must be text'],
          [{ name: '  ' }, 'name is required'],
          [{ email: 5 }, 'email must be text'],
          [{ email: 'no address' }, 'email must be an email address'],
          [{ active: ['no'] }, 'active must be true or false or a number or text'],
          [{ roleIds: null }, 'roleIds must be a list'],
          [{ groupIds: 'none' }, 'groupIds must be a list'],
          [{ deputyId: 5 }, 'deputyId must be text'],
          [{ absentFrom: '1.1.2027' }, 'absentFrom must be a date (YYYY-MM-DD)'],
          [{ absentFrom: '2027-02-30' }, 'absentFrom must be a date (YYYY-MM-DD)'],
          [{ absentUntil: 20270101 }, 'absentUntil must be text'],
          [{ managerId: ['x'] }, 'managerId must be text'],
          [{ managerId: 'nobody' }, 'The manager is not a user'],
          [{ managerId: id }, 'Nobody is their own manager'],
        ],
      );
      expect((await admin.get('/api/admin/users')).body.find((u: { id: string }) => u.id === id)).toMatchObject({
        name: 'Changed',
        email: 'changed@test.example',
        active: true,
        managerId: null,
        absentFrom: null,
      });
    });

    it('takes a manager, an absence and "off" as the web app and scripts write them', async () => {
      const made = await admin.post('/api/admin/users', { email: 'away@test.example', name: 'Away' });
      const id = made.body.id as string;
      const me = (await admin.get('/api/me')).body;
      const set = await admin.patch(`/api/admin/users/${id}`, {
        managerId: me.id,
        deputyId: me.id,
        absentFrom: '2027-03-01',
        absentUntil: '2027-03-05',
      });
      expect(set.body).toMatchObject({
        managerId: me.id,
        deputyId: me.id,
        absentFrom: '2027-03-01',
        absentUntil: '2027-03-05',
      });
      const cleared = await admin.patch(`/api/admin/users/${id}`, {
        managerId: '',
        deputyId: null,
        absentFrom: '',
        absentUntil: null,
      });
      expect(cleared.body).toMatchObject({ managerId: null, deputyId: null, absentFrom: null, absentUntil: null });
      for (const active of [0, '', null, false]) {
        expect((await admin.patch(`/api/admin/users/${id}`, { active: true })).body.active).toBe(true);
        expect((await admin.patch(`/api/admin/users/${id}`, { active })).body.active, String(active)).toBe(false);
      }
    });

    it('keeps out of the audit log what the route does not read', async () => {
      const made = await admin.post('/api/admin/users', { email: 'logged@test.example', name: 'Logged' });
      await admin.patch(`/api/admin/users/${made.body.id}`, {
        name: 'Logged twice',
        password: 'a-password-of-its-own',
        note: 'not a property of a user',
      });
      const log = (await admin.get('/api/admin/audit?action=user.updated&limit=1')).body.items[0];
      expect(log.details).toEqual({ name: 'Logged twice', passwordChanged: true });
    });
  });

  describe('groups and roles', () => {
    it('refuses a group or a role of the wrong kind', async () => {
      await each(
        (body) => admin.post('/api/admin/groups', body),
        [
          [{}, 'name is required'],
          [{ name: 7 }, 'name must be text'],
          [{ name: 'Kinds', description: 7 }, 'description must be text'],
          [{ name: 'Kinds', description: 'x'.repeat(1001) }, 'description is too long'],
          [{ name: 'Kinds', external_id: 5 }, 'external_id must be text'],
          [{ name: 'Kinds', memberIds: 'everybody' }, 'memberIds must be a list'],
          [{ name: 'Kinds', memberIds: ['nobody'] }, 'memberIds: unknown id nobody'],
          [{ name: 'Kinds', roleIds: [null] }, 'roleIds[0] must be text'],
        ],
      );
      await each(
        (body) => admin.post('/api/admin/roles', body),
        [
          [{}, 'name is required'],
          [{ name: 'x'.repeat(101) }, 'name is too long'],
          [{ name: 'Kinds', permissions: 'everything' }, 'permissions must be a list'],
          [{ name: 'Kinds', permissions: [1] }, 'permissions[0] must be text'],
          [{ name: 'Kinds', permissions: ['no.such.permission'] }, 'permissions contains an unknown permission'],
        ],
      );
      expect((await admin.get('/api/admin/groups')).body.map((g: { name: string }) => g.name)).not.toContain('Kinds');
      expect((await admin.get('/api/admin/roles')).body.map((r: { name: string }) => r.name)).not.toContain('Kinds');
    });

    it('takes a group and a role with what is left empty, and changes them', async () => {
      const group = await admin.post('/api/admin/groups', {
        name: '  Night shift ',
        description: null,
        external_id: '',
        roleIds: null,
        memberIds: null,
      });
      expect(group.status).toBe(201);
      expect(group.body).toMatchObject({ name: 'Night shift', description: '', external_id: null, members: [] });
      const me = (await admin.get('/api/me')).body;
      const changed = await admin.patch(`/api/admin/groups/${group.body.id}`, {
        description: ' From ten to six ',
        external_id: ' hr-17 ',
        memberIds: [me.id, me.id],
      });
      expect(changed.body).toMatchObject({ description: 'From ten to six', external_id: 'hr-17' });
      expect(changed.body.members).toHaveLength(1);
      await refused(
        admin.patch(`/api/admin/groups/${group.body.id}`, { memberIds: null }),
        'memberIds must be a list',
        'no members as null',
      );

      const role = await admin.post('/api/admin/roles', { name: ' Reader of the log ', permissions: null });
      expect(role.body).toMatchObject({ name: 'Reader of the log', description: '', permissions: [] });
      const wider = await admin.patch(`/api/admin/roles/${role.body.id}`, {
        permissions: ['audit.read', 'audit.read', 'risks.*'],
        description: null,
      });
      expect(wider.body).toMatchObject({ permissions: ['audit.read', 'risks.*'], description: '' });
      await refused(
        admin.patch(`/api/admin/roles/${role.body.id}`, { permissions: ['audit.read', 'made.up'] }),
        'permissions contains an unknown permission',
        'made.up',
      );
    });
  });

  describe('settings and the risk method', () => {
    it('takes a change of the settings as deep as it goes, and answers no error of the server to text for a group', async () => {
      const changed = await admin.put('/api/admin/settings', {
        general: { orgName: 'Schema Ltd' },
        auth: { oidc: { issuer: 'https://login.example.test/realm' } },
        notifications: null,
      });
      expect(changed.status).toBe(200);
      expect(changed.body.settings.general.orgName).toBe('Schema Ltd');
      expect(changed.body.settings.auth.oidc.issuer).toBe('https://login.example.test/realm');
      await each(
        (body) => admin.put('/api/admin/settings', body),
        [
          [{ auth: 'off' }, 'auth must be an object'],
          [{ general: ['Schema Ltd'] }, 'general must be an object'],
          [{ general: 5 }, 'general must be an object'],
          [[{ general: { orgName: 'In a list' } }], 'The body of the request must be a JSON object'],
        ],
      );
      // Further in, a value of another kind than the setting has is not taken, as before. It was an error of the
      // server where text stood for a group of settings.
      const deeper = await admin.put('/api/admin/settings', { auth: { oidc: 'off' }, general: { orgName: 7 } });
      expect(deeper.status).toBe(200);
      expect(deeper.body.settings.auth.oidc.issuer).toBe('https://login.example.test/realm');
      expect(deeper.body.settings.general.orgName).toBe('Schema Ltd');
      // As the settings page saves: everything GET answered is sent back, with the secrets masked.
      const all = (await admin.get('/api/admin/settings')).body.settings;
      const back = await admin.put('/api/admin/settings', all);
      expect(back.status).toBe(200);
      expect(back.body.settings).toEqual(all);
    });

    it('refuses a risk method of the wrong kind, and leaves what is in it to the service', async () => {
      const now = (await admin.get('/api/admin/risk-method')).body;
      await each(
        (body) => admin.put('/api/admin/risk-method', body),
        [
          [{}, 'method is required'],
          [{ method: now }, 'protection is required'],
          [{ method: 'the usual', protection: now.protection }, 'method must be an object'],
          [{ method: now, protection: 'three levels' }, 'protection must be a list'],
          [{ method: now, protection: now.protection, mapping: [1, 2] }, 'mapping must be an object'],
          [{ method: now, protection: now.protection, appetite: 'low' }, 'appetite must be a whole number'],
          [{ method: now, protection: now.protection, appetite: 2.5 }, 'appetite must be a whole number'],
          [{ method: { ...now, likelihood: [] }, protection: now.protection }, 'Likelihood has 3 to 6 levels'],
          [{ method: now, protection: [] }, 'Protection needs has 3 to 5 levels'],
          [{ method: now, protection: now.protection, appetite: -1 }, 'The risk appetite is a score, or 0 for none'],
        ],
      );
      // As the editor sends it: the answer of GET with everything in it, and nothing to map.
      const saved = await admin.put('/api/admin/risk-method', {
        method: now,
        protection: now.protection,
        mapping: {},
        appetite: null,
      });
      expect(saved.status).toBe(200);
      expect(saved.body).toMatchObject({ likelihood: now.likelihood, bands: now.bands, appetite: 0 });
    });

    it('sends a test mail to the own address unless another one is given', async () => {
      await each(
        (body) => admin.post('/api/admin/settings/test-mail', body),
        [
          [{ to: 'somebody' }, 'to must be an email address'],
          [{ to: 5 }, 'to must be text'],
        ],
      );
      // Mail is not set up here, so it gets as far as sending and no further.
      for (const body of [{}, { to: '' }, { to: null }, { to: 'other@test.example' }]) {
        const sent = await admin.post('/api/admin/settings/test-mail', body);
        expect(sent, JSON.stringify(body)).toMatchObject({
          status: 502,
          body: { error: expect.stringMatching(/^Sending failed/) },
        });
      }
    });
  });

  describe('certificates, connections and backups', () => {
    it('refuses certificates of the wrong kind, and lets the service say what is no certificate', async () => {
      await each(
        (body) => admin.post('/api/admin/certificates', body),
        [
          [{}, 'content is required'],
          [{ content: 5 }, 'content must be text'],
          [{ content: 'x', name: 5 }, 'name must be text'],
          [{ content: '' }, 'The file is empty'],
          [{ content: 'not one' }, 'This is not a certificate. Use a .pem, .crt or .cer file (Base64 or DER).'],
        ],
      );
      await each(
        (body) => admin.post('/api/admin/certificates/check', body),
        [
          [{}, 'target is required'],
          [{ target: 443 }, 'target must be text'],
          [{ target: '' }, 'Give an address like https://topdesk.example.local or smtp.example.local:587'],
        ],
      );
      await each(
        (body) => admin.post('/api/admin/server-certificate/csr', body),
        [
          [{}, 'commonName is required'],
          [{ commonName: 5 }, 'commonName must be text'],
          [{ commonName: 'isms.example.test', altNames: 5 }, 'altNames must be a list or text'],
          [{ commonName: 'isms.example.test', altNames: [5] }, 'altNames[0] must be text'],
          [{ commonName: 'isms.example.test', country: 41 }, 'country must be text'],
          [{ commonName: '' }, 'The common name is required, usually the host name, for example isms.example.com'],
          [{ commonName: 'isms.example.test', country: '41' }, 'The country is a two-letter code such as CH'],
          [
            { commonName: 'isms.example.test', altNames: 'www.example.test, bad_name' },
            '"bad_name" is not a host name',
          ],
        ],
      );
      await each(
        (body) => admin.post('/api/admin/server-certificate', body),
        [
          [{}, 'certificate is required'],
          [{ certificate: ['pem'] }, 'certificate must be text'],
          [{ certificate: 'x', key: 5 }, 'key must be text'],
          [{ certificate: 'x', key: null }, 'This is not a certificate in PEM format (-----BEGIN CERTIFICATE-----).'],
        ],
      );
      await each(
        (body) => admin.post('/api/admin/scim-tokens', body),
        [
          [{}, 'name is required'],
          [{ name: 5 }, 'name must be text'],
          [{ name: 'x'.repeat(101) }, 'name is too long'],
        ],
      );
    });

    it('refuses a connection of the wrong kind, and takes one as the editor sends it', async () => {
      const proper = { name: 'Ticket system', baseUrl: 'https://tickets.example.test/api' };
      await each(
        (body) => admin.post('/api/admin/http-connections', body),
        [
          [{}, 'name is required'],
          [{ name: 'Ticket system' }, 'baseUrl is required'],
          [{ ...proper, name: 5 }, 'name must be text'],
          [{ ...proper, authType: 'oauth' }, 'authType must be one of none, bearer, basic, header'],
          [{ ...proper, authType: 'bearer', token: 5 }, 'token must be text'],
          [{ ...proper, headers: { accept: 'text/plain' } }, 'headers must be a list'],
          [{ ...proper, headers: ['accept'] }, 'headers[0] must be an object'],
          [{ ...proper, headers: [{ name: 'X-Count', value: 5 }] }, 'headers[0].value must be text'],
          [{ ...proper, name: '  ' }, 'The connection needs a name'],
          [{ ...proper, baseUrl: 'tickets' }, 'The address must be a full URL, for example https://api.example.com/v1'],
          [{ ...proper, authType: 'bearer' }, 'Enter the token'],
          [
            { ...proper, headers: [{ name: 'Not a name!', value: 'x' }] },
            'Connection: "Not a name!" is not a valid header name',
          ],
        ],
      );
      // The editor sends the whole row back, with what the list answered and a row for a header nobody filled in.
      const made = await admin.post('/api/admin/http-connections', {
        ...proper,
        id: 'not-this-one',
        hasSecret: false,
        authType: 'basic',
        username: 'isms',
        password: 'kept-on-the-server',
        token: null,
        headers: [
          { name: 'Accept', value: 'application/json', shown: true },
          { name: '', value: '' },
        ],
      });
      expect(made.status).toBe(201);
      expect(made.body.id).not.toBe('not-this-one');
      expect(made.body).toMatchObject({
        name: 'Ticket system',
        authType: 'basic',
        headers: [{ name: 'Accept', value: 'application/json' }],
      });
      const renamed = await admin.put(`/api/admin/http-connections/${made.body.id}`, { name: 'Tickets', password: '' });
      expect(renamed.body).toMatchObject({ name: 'Tickets', authType: 'basic', baseUrl: proper.baseUrl });
      await refused(
        admin.put(`/api/admin/http-connections/${made.body.id}`, { baseUrl: 5 }),
        'baseUrl must be text',
        'address as a number',
      );
      expect((await admin.del(`/api/admin/http-connections/${made.body.id}`)).status).toBe(200);
    });

    it('refuses a schedule and a restore of the wrong kind, and keeps the ranges in the words of the service', async () => {
      await each(
        (body) => admin.post('/api/admin/backup-schedules', body),
        [
          [{}, 'name is required'],
          [{ name: 5 }, 'name must be text'],
          [{ name: 'Nightly', frequency: 'yearly' }, 'frequency must be one of hourly, daily, weekly, monthly'],
          [{ name: 'Nightly', time: 230 }, 'time must be text'],
          [{ name: 'Nightly', weekday: '3' }, 'weekday must be a whole number'],
          [{ name: 'Nightly', keep: 2.5 }, 'keep must be a whole number'],
          [{ name: 'Nightly', enabled: 'yes' }, 'enabled must be true or false'],
          [{ name: '  ' }, 'The schedule needs a name'],
          [{ name: 'Nightly', time: '25:00' }, 'The time must look like 02:30'],
          [{ name: 'Nightly', weekday: 9 }, 'weekday is 0 (Sunday) to 6'],
          [{ name: 'Nightly', dayOfMonth: 31 }, 'The day of the month is 1 to 28'],
          [{ name: 'Nightly', keep: 0 }, 'Keep 1 to 1000 backups'],
        ],
      );
      const made = await admin.post('/api/admin/backup-schedules', { name: 'Nightly', keep: null, enabled: false });
      expect(made.status).toBe(201);
      expect(made.body).toMatchObject({ name: 'Nightly', frequency: 'daily', time: '02:00', keep: 7, enabled: false });
      // The editor sends the schedule back as the list answered it.
      const changed = await admin.patch(`/api/admin/backup-schedules/${made.body.id}`, {
        ...made.body,
        frequency: 'weekly',
        weekday: 6,
      });
      expect(changed.body).toMatchObject({ id: made.body.id, frequency: 'weekly', weekday: 6, keep: 7 });
      await refused(
        admin.patch(`/api/admin/backup-schedules/${made.body.id}`, { dayOfMonth: 'last' }),
        'dayOfMonth must be a whole number',
        'last day',
      );
      expect((await admin.del(`/api/admin/backup-schedules/${made.body.id}`)).status).toBe(200);

      await each(
        (body) => admin.post('/api/admin/backups/nothing.tar.gz/restore', body),
        [
          [{}, 'confirm is required'],
          [{ confirm: false }, 'confirm must be true'],
          [{ confirm: 'yes' }, 'confirm must be true or false'],
          [{ confirm: true, password: 5 }, 'password must be text'],
        ],
      );
      const none = await admin.post('/api/admin/backups/nothing.tar.gz/restore', { confirm: true, password: null });
      expect(none).toMatchObject({ status: 404, body: { error: 'Backup not found' } });
    });
  });

  describe('audit log', () => {
    it('filters the log, and refuses a page that is not said in numbers', async () => {
      await admin.post('/api/admin/roles', { name: 'Seen in the log' });
      const byAction = (await admin.get('/api/admin/audit?action=role.&entity=role&search=Seen%20in&more=1')).body;
      expect(byAction.total).toBe(1);
      expect(byAction.items[0]).toMatchObject({ action: 'role.created', summary: 'Seen in the log' });
      // As the page of the web app asks: an empty search finds everything.
      const page = (await admin.get('/api/admin/audit?limit=100&offset=1&search=')).body;
      expect(page.items.length).toBe(page.total - 1);
      expect((await admin.get('/api/admin/audit?limit=3&offset=-5')).body.items).toHaveLength(3);
      for (const query of ['limit=many', 'offset=second', 'limit=']) {
        const res = await admin.get(`/api/admin/audit?${query}`);
        expect(res.status, query).toBe(400);
        expect(res.body.error, query).toMatch(/^(limit|offset) must be a number$/);
      }
    });
  });

  it('writes the API reference of these routes from their schemas', async () => {
    const paths = (await admin.get('/api/openapi.json')).body.paths;
    const body = (path: string, verb: string) => paths[path][verb].requestBody.content['application/json'].schema;
    expect(paths['/api/admin/users'].get).toMatchObject({ tags: ['Administration'], summary: 'List users' });
    expect(body('/api/admin/users', 'post').required).toEqual(['email', 'name']);
    expect(body('/api/admin/users', 'post').properties.password.anyOf[0]).toMatchObject({ format: 'password' });
    expect(Object.keys(body('/api/admin/users/{id}', 'patch').properties)).toContain('managerId');
    expect(body('/api/admin/settings', 'put').type).toBe('object');
    expect(body('/api/admin/backups/{name}/restore', 'post').properties.confirm).toMatchObject({ const: true });
    expect(paths['/api/admin/backups/{name}/restore'].post.tags).toEqual(['Backup']);
    expect(paths['/api/admin/backup'].get.tags).toEqual(['Administration']);
    expect(paths['/api/admin/audit'].get.parameters.map((p: { name: string }) => p.name)).toEqual([
      'limit',
      'offset',
      'action',
      'entity',
      'search',
    ]);
    expect(paths['/api/admin/backups/upload'].post.requestBody).toBeUndefined();
  });
});
