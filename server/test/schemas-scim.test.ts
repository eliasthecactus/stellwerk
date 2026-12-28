import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, setup, type Client } from './helpers.js';
import { buildOpenApi } from '../src/openapi.js';
import { all, one } from '../src/db.js';

// Provisioning says in its schemas what it takes. An identity provider sends more than this application reads, and
// that goes on being ignored. What is read must be of its kind: nothing of another kind is stored, and nothing of
// another kind ends in a server error. An error keeps the format of SCIM.
describe('schemas of provisioning', () => {
  const ERROR = 'urn:ietf:params:scim:api:messages:2.0:Error';
  const ENTERPRISE = 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User';
  let app: FastifyInstance;
  let admin: Client;
  let scim: Client;
  let token: string;
  let seq = 0;

  beforeAll(async () => {
    ({ app, admin } = await setup());
    await admin.put('/api/admin/settings', { scim: { enabled: true } });
    token = (await admin.post('/api/admin/scim-tokens', { name: 'Directory' })).body.token;
    scim = client(app, { authorization: `Bearer ${token}`, 'content-type': 'application/scim+json' });
  });
  afterAll(async () => {
    await app.close();
  });

  type Res = { status: number; body: any; headers: Record<string, unknown> };
  const json = (body: unknown) => JSON.stringify(body);
  /** The answer is an error of SCIM with these words, and of this kind. */
  const refused = (res: Res, detail: string, scimType: string | undefined, note: unknown = '', status = 400) => {
    expect(res.body, json(note)).toEqual({ schemas: [ERROR], status: String(status), scimType, detail });
    expect(res.status).toBe(status);
    expect(res.headers['content-type']).toContain('application/scim+json');
  };
  const newUser = async (over: object = {}) => {
    const n = ++seq;
    const res = await scim.post(
      '/scim/v2/Users',
      json({ userName: `user${n}@corp.example`, displayName: `User ${n}`, ...over }),
    );
    expect(res.status, json(res.body)).toBe(201);
    return res.body as { id: string; userName: string; displayName: string };
  };
  const newGroup = async (over: object = {}) => {
    const res = await scim.post('/scim/v2/Groups', json({ displayName: `Group ${++seq}`, ...over }));
    expect(res.status, json(res.body)).toBe(201);
    return res.body as { id: string; displayName: string };
  };
  const user = (id: string) =>
    one<{ name: string; email: string; active: number; external_id: string | null; manager_id: string | null }>(
      'SELECT name, email, active, external_id, manager_id FROM users WHERE id = ?',
      id,
    )!;
  const group = (id: string) =>
    one<{ name: string; external_id: string | null }>('SELECT name, external_id FROM groups WHERE id = ?', id)!;
  const members = (id: string) =>
    all<{ user_id: string }>('SELECT user_id FROM group_members WHERE group_id = ? ORDER BY user_id', id).map(
      (m) => m.user_id,
    );
  const patchUser = (id: string, ...Operations: unknown[]) => scim.patch(`/scim/v2/Users/${id}`, json({ Operations }));
  const patchGroup = (id: string, ...Operations: unknown[]) =>
    scim.patch(`/scim/v2/Groups/${id}`, json({ Operations }));

  it('asks for its token before it looks at a request, and looks at the request before the account', async () => {
    const nobody = client(app, { 'content-type': 'application/scim+json' });
    for (const res of [
      await nobody.post('/scim/v2/Users', json({ userName: 5 })),
      await nobody.get('/scim/v2/Users?count=many'),
      await nobody.patch('/scim/v2/Groups/none', json({ Operations: 5 })),
    ])
      refused(res, 'A valid SCIM bearer token is required', undefined, '', 401);
    // A session of the web app is no token of provisioning, whatever it sends.
    refused(
      await admin.post('/scim/v2/Users', { userName: 5 }),
      'A valid SCIM bearer token is required',
      undefined,
      '',
      401,
    );
    // With the token, a request that is not well formed is told so, also for an account that does not exist.
    refused(await scim.put('/scim/v2/Users/none', json({ userName: 5 })), 'userName must be text', 'invalidValue');
    refused(
      await scim.put('/scim/v2/Users/none', json({ userName: 'x@corp.example' })),
      'User not found',
      undefined,
      '',
      404,
    );
    refused(await patchGroup('none', { op: 'add' }), 'Group not found', undefined, '', 404);
  });

  describe('users', () => {
    it('refuses an attribute of the wrong kind, and stores nothing of it', async () => {
      const before = one<{ n: number }>('SELECT COUNT(*) AS n FROM users')!.n;
      const userName = 'kinds@corp.example';
      const cases: [unknown, string, string][] = [
        [{ userName: 5 }, 'userName must be text', 'invalidValue'],
        [{ userName, displayName: {} }, 'displayName must be text', 'invalidValue'],
        [{ userName, displayName: 5 }, 'displayName must be text', 'invalidValue'],
        [{ userName, displayName: 'x'.repeat(1001) }, 'displayName is too long', 'invalidValue'],
        [{ userName, name: 'Kinds' }, 'name must be an object', 'invalidValue'],
        [{ userName, name: { givenName: 5 } }, 'name.givenName must be text', 'invalidValue'],
        [{ userName, emails: 'kinds@corp.example' }, 'emails must be a list', 'invalidValue'],
        [{ emails: [null] }, 'emails[0] must be an object', 'invalidValue'],
        [{ emails: [{ value: 5 }] }, 'emails[0].value must be text', 'invalidValue'],
        [{ userName, externalId: {} }, 'externalId must be text', 'invalidValue'],
        [{ userName, externalId: 7 }, 'externalId must be text', 'invalidValue'],
        [{ userName, active: 1 }, 'active must be true or false or text', 'invalidValue'],
        [{ userName, [ENTERPRISE]: 'boss' }, `${ENTERPRISE} must be an object`, 'invalidValue'],
        [{ userName, [ENTERPRISE]: { manager: 5 } }, `${ENTERPRISE}.manager must be text or an object`, 'invalidValue'],
        [
          { userName, [ENTERPRISE]: { manager: { value: 5 } } },
          `${ENTERPRISE}.manager.value must be text`,
          'invalidValue',
        ],
        // The message itself is not what it should be.
        [[], 'The body of the request must be a JSON object', 'invalidSyntax'],
        ['kinds', 'The body of the request must be a JSON object', 'invalidSyntax'],
        [null, 'The body of the request must be a JSON object', 'invalidSyntax'],
      ];
      for (const [body, detail, scimType] of cases)
        refused(await scim.post('/scim/v2/Users', json(body)), detail, scimType, body);
      refused(await scim.post('/scim/v2/Users', '{'), 'Invalid JSON', 'invalidSyntax');
      // What the route says in its own words, it goes on saying.
      refused(await scim.post('/scim/v2/Users', json({})), 'userName must be an email address', 'invalidValue');
      refused(await scim.post('/scim/v2/Users', ''), 'userName must be an email address', 'invalidValue');
      refused(
        await scim.post('/scim/v2/Users', json({ userName: 'no address' })),
        'userName must be an email address',
        'invalidValue',
      );
      expect(one<{ n: number }>('SELECT COUNT(*) AS n FROM users')!.n).toBe(before);

      // The same holds for an account that is replaced: it stays as it was.
      const u = await newUser({ externalId: 'kept' });
      for (const [body, detail, scimType] of cases)
        refused(await scim.put(`/scim/v2/Users/${u.id}`, json(body)), detail, scimType, body);
      expect(user(u.id)).toMatchObject({ name: u.displayName, email: u.userName, active: 1, external_id: 'kept' });
    });

    it('takes a user as identity providers send it, and ignores what it does not read', async () => {
      // As Entra ID sends a new user.
      const entra = await scim.post(
        '/scim/v2/Users',
        json({
          schemas: ['urn:ietf:params:scim:schemas:core:2.0:User', ENTERPRISE],
          externalId: 'entra-1',
          userName: 'Entra.Person@Corp.Example',
          active: 'True',
          displayName: 'Entra Person',
          emails: [{ primary: true, type: 'work', value: 'entra.person@corp.example' }],
          meta: { resourceType: 'User' },
          name: { formatted: 'Entra Person', familyName: 'Person', givenName: 'Entra' },
          title: 'Engineer',
          addresses: [{ type: 'work', locality: 'Bern', primary: false }],
          phoneNumbers: [{ type: 'mobile', value: 5 }],
          [ENTERPRISE]: { department: 'IT', employeeNumber: 7 },
        }),
      );
      expect(entra.status).toBe(201);
      expect(entra.body).toMatchObject({
        userName: 'entra.person@corp.example',
        displayName: 'Entra Person',
        externalId: 'entra-1',
        active: true,
      });

      // As Okta replaces a user: the whole account, with attributes this application has no place for.
      const okta = await scim.put(
        `/scim/v2/Users/${entra.body.id}`,
        json({
          schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
          id: entra.body.id,
          userName: 'entra.person@corp.example',
          name: { givenName: 'Entra', familyName: 'Person-Meier' },
          emails: [{ primary: true, value: 'entra.person@corp.example', type: 'work' }],
          locale: 'en-US',
          groups: [],
          password: 'never read',
          active: false,
        }),
      );
      expect(okta.status).toBe(200);
      expect(user(entra.body.id)).toMatchObject({ name: 'Entra Person-Meier', active: 0, external_id: 'entra-1' });

      // Null is an attribute that is left out, as SCIM says: the address comes from the list, the name from its parts.
      const nulls = await scim.post(
        '/scim/v2/Users',
        json({
          userName: null,
          displayName: null,
          externalId: null,
          name: { formatted: null, givenName: 'Null', familyName: 'Values' },
          emails: [{ value: null }, { value: 'null.values@corp.example', primary: true }],
          [ENTERPRISE]: null,
        }),
      );
      expect(nulls.status).toBe(201);
      expect(nulls.body).toMatchObject({ userName: 'null.values@corp.example', displayName: 'Null Values' });
      expect(user(nulls.body.id).external_id).toBeNull();
    });

    it('reads the manager as text or as an object, and takes it away for null', async () => {
      const boss = await newUser({ externalId: 'boss-ext' });
      const other = await newUser();
      const byText = await newUser({ [ENTERPRISE]: { manager: boss.id } });
      expect(user(byText.id).manager_id).toBe(boss.id);
      const byObject = await newUser({
        [ENTERPRISE]: { manager: { value: 'boss-ext', displayName: 'Boss', $ref: '../Users/x' } },
      });
      expect(user(byObject.id).manager_id).toBe(boss.id);
      // Outside the extension, where SCIM has no manager: read as before, and now also as an object.
      expect(user((await newUser({ manager: boss.id })).id).manager_id).toBe(boss.id);
      expect(user((await newUser({ manager: { value: boss.id } })).id).manager_id).toBe(boss.id);

      const put = (body: object) =>
        scim.put(`/scim/v2/Users/${byText.id}`, json({ userName: byText.userName, ...body }));
      // Replacing the account without a word about the manager leaves the manager.
      expect((await put({})).status).toBe(200);
      expect(user(byText.id).manager_id).toBe(boss.id);
      expect((await put({ [ENTERPRISE]: { manager: null } })).status).toBe(200);
      expect(user(byText.id).manager_id).toBeNull();

      const path = `${ENTERPRISE}:manager`;
      expect((await patchUser(byText.id, { op: 'Add', path, value: boss.id })).status).toBe(200);
      expect(user(byText.id).manager_id).toBe(boss.id);
      expect((await patchUser(byText.id, { op: 'replace', path, value: { value: other.id } })).status).toBe(200);
      expect(user(byText.id).manager_id).toBe(other.id);
      // A value of another kind took the manager away without a word. Now it is refused, and the manager stays.
      for (const value of [5, [{ value: boss.id }], true])
        refused(
          await patchUser(byText.id, { op: 'replace', path, value }),
          'manager must be text or an object',
          'invalidValue',
          value,
        );
      refused(
        await patchUser(byText.id, { op: 'replace', path, value: { value: 5 } }),
        'manager.value must be text',
        'invalidValue',
      );
      expect(user(byText.id).manager_id).toBe(other.id);
      expect(
        (await patchUser(byText.id, { op: 'replace', value: { [ENTERPRISE]: { manager: boss.id } } })).status,
      ).toBe(200);
      expect(user(byText.id).manager_id).toBe(boss.id);
      expect((await patchUser(byText.id, { op: 'Remove', path })).status).toBe(200);
      expect(user(byText.id).manager_id).toBeNull();
    });

    it('refuses a patch that is no patch', async () => {
      const u = await newUser();
      const cases: [unknown, string][] = [
        [{}, 'Operations is required'],
        [{ operations: [] }, 'Operations is required'],
        [{ Operations: 5 }, 'Operations must be a list'],
        [{ Operations: 'replace' }, 'Operations must be a list'],
        [{ Operations: [null] }, 'Operations[0] must be an object'],
        [{ Operations: ['replace'] }, 'Operations[0] must be an object'],
        [{ Operations: [{ path: 'active', value: false }] }, 'Operations[0].op is required'],
        [{ Operations: [{ op: 5, path: 'active', value: false }] }, 'Operations[0].op must be text'],
        [{ Operations: [{ op: 'replace', path: 5, value: false }] }, 'Operations[0].path must be text'],
        [[], 'The body of the request must be a JSON object'],
      ];
      for (const send of [
        (body: unknown) => scim.patch(`/scim/v2/Users/${u.id}`, json(body)),
        (body: unknown) => scim.patch('/scim/v2/Users/none', json(body)),
        (body: unknown) => scim.patch('/scim/v2/Groups/none', json(body)),
      ])
        for (const [body, detail] of cases) refused(await send(body), detail, 'invalidSyntax', body);
      refused(
        await patchUser(u.id, { op: 'move', path: 'active', value: false }),
        'Unsupported operation move',
        'invalidSyntax',
      );
      // An operation that removes and does not say what: it used to switch the account off.
      for (const op of [{ op: 'remove' }, { op: 'Remove', value: { active: true } }, { op: 'remove', path: null }])
        refused(await patchUser(u.id, op), 'An operation that removes needs a path', 'noTarget', op);
      expect(user(u.id)).toMatchObject({ name: u.displayName, email: u.userName, active: 1 });
      // A patch without operations is one, and changes nothing.
      expect((await patchUser(u.id)).status).toBe(200);
    });

    it('checks the value of an operation against the attribute its path names', async () => {
      const u = await newUser({ externalId: 'ext-1' });
      const cases: [object, string][] = [
        [{ op: 'replace', path: 'displayName', value: {} }, 'displayName must be text'],
        [{ op: 'replace', path: 'displayName', value: 5 }, 'displayName must be text'],
        [{ op: 'replace', path: 'displayName', value: ['Somebody'] }, 'displayName must be text'],
        [{ op: 'replace', path: 'userName', value: 5 }, 'userName must be text'],
        [{ op: 'replace', path: 'externalId', value: {} }, 'externalId must be text'],
        [{ op: 'replace', path: 'active', value: 0 }, 'active must be true or false or text'],
        [{ op: 'replace', path: 'name.givenName', value: 5 }, 'name.givenName must be text'],
        [{ op: 'replace', path: 'emails', value: [null] }, 'emails[0] must be an object'],
        [{ op: 'replace', path: 'emails', value: [{ value: 5 }] }, 'emails[0].value must be text'],
        [{ op: 'replace', value: { displayName: 5 } }, 'displayName must be text'],
        [{ op: 'replace', value: { 'name.familyName': {} } }, 'name.familyName must be text'],
        [{ op: 'replace', value: { name: { familyName: 5 } } }, 'name.familyName must be text'],
      ];
      for (const [op, detail] of cases) {
        // One operation of the wrong kind refuses the patch as a whole: the proper one before it is not kept either.
        refused(
          await patchUser(u.id, { op: 'replace', path: 'externalId', value: 'ext-2' }, op),
          detail,
          'invalidValue',
          op,
        );
        refused(await patchUser(u.id, op), detail, 'invalidValue', op);
      }
      expect(user(u.id)).toMatchObject({ name: u.displayName, email: u.userName, active: 1, external_id: 'ext-1' });
    });

    it('asks for an address also where an account is replaced or patched, and for a name that is one', async () => {
      const u = await newUser();
      // Only a new account was asked for an address. A replaced or patched one took any text as its sign-in name.
      for (const res of [
        await scim.put(`/scim/v2/Users/${u.id}`, json({ userName: 'no address' })),
        await scim.put(`/scim/v2/Users/${u.id}`, json({ userName: '' })),
        await scim.put(`/scim/v2/Users/${u.id}`, json({ emails: [{ value: 'nobody', primary: true }] })),
        await patchUser(u.id, { op: 'replace', path: 'userName', value: 'no address' }),
        await patchUser(u.id, { op: 'replace', path: 'emails[type eq "work"].value', value: 'nobody' }),
        await patchUser(u.id, { op: 'replace', value: { userName: 'nobody@' } }),
      ])
        refused(res, 'userName must be an email address', 'invalidValue');
      expect(user(u.id).email).toBe(u.userName);
      // Without a word about the address, the account keeps the one it has.
      expect((await scim.put(`/scim/v2/Users/${u.id}`, json({ displayName: 'Still Here' }))).status).toBe(200);
      expect(user(u.id)).toMatchObject({ email: u.userName, name: 'Still Here' });

      // A name of nothing but spaces left the account without a name. The next place a name may stand in is asked.
      expect((await scim.put(`/scim/v2/Users/${u.id}`, json({ displayName: '  ' }))).status).toBe(200);
      expect(user(u.id).name).toBe('Still Here');
      expect((await patchUser(u.id, { op: 'replace', path: 'displayName', value: '' })).status).toBe(200);
      expect(user(u.id).name).toBe('Still Here');
      const parts = await newUser({
        displayName: '',
        name: { formatted: ' ', givenName: 'From', familyName: 'Parts' },
      });
      expect(user(parts.id).name).toBe('From Parts');
      const address = await scim.post(
        '/scim/v2/Users',
        json({ userName: 'only.address@corp.example', displayName: ' ' }),
      );
      expect(address.body.displayName).toBe('only.address@corp.example');
    });

    it('goes on ignoring what a patch says about attributes it does not read, whatever their kind', async () => {
      const u = await newUser();
      const res = await patchUser(
        u.id,
        { op: 'Add', path: 'addresses[type eq "work"].locality', value: { odd: true } },
        { op: 'Add', path: 'title', value: 5 },
        { op: 'Replace', path: `${ENTERPRISE}:department`, value: ['IT'] },
        { op: 'Remove', path: 'phoneNumbers[type eq "mobile"].value' },
        { op: 'replace', path: 'name', value: { givenName: 'Not', familyName: 'Read' } },
        { op: 'replace', value: 'no object' },
        { op: 'add', value: ['no', 'object'] },
        { op: 'add' },
        { op: 'Replace', path: 'name.familyName', value: 'Changed' },
      );
      expect(res.status).toBe(200);
      expect(user(u.id).name).toBe(`${u.displayName.split(' ')[0]} Changed`);
    });

    it('understands the patches of Entra ID, in the form before and after its switch to the standard', async () => {
      const u = await newUser({ displayName: 'Pat Old' });
      const before = await patchUser(
        u.id,
        { op: 'Replace', path: 'displayName', value: 'Pat Person' },
        { op: 'Replace', path: 'name.givenName', value: 'Pat' },
        { op: 'Replace', path: 'externalId', value: 'pat-ext' },
        { op: 'Replace', path: 'active', value: 'False' },
        { op: 'Add', path: 'nickName', value: 'Pat' },
      );
      expect(before.body).toMatchObject({ displayName: 'Pat Person', externalId: 'pat-ext', active: false });
      // After: attributes gathered in one value, named by their paths, next to one named by its own path.
      const after = await patchUser(
        u.id,
        { op: 'replace', path: 'emails[type eq "work"].value', value: 'Pat.Person@corp.example' },
        {
          op: 'replace',
          value: {
            active: true,
            'name.givenName': 'Patricia',
            'name.familyName': 'Persson',
            externalId: 'pat-ext-2',
            [`${ENTERPRISE}:employeeNumber`]: 7,
          },
        },
      );
      expect(after.body).toMatchObject({
        userName: 'pat.person@corp.example',
        displayName: 'Patricia Persson',
        externalId: 'pat-ext-2',
        active: true,
      });
      // As Okta switches an account off and on.
      expect((await patchUser(u.id, { op: 'replace', value: { active: false } })).body.active).toBe(false);
      expect((await patchUser(u.id, { op: 'replace', value: { active: true } })).body.active).toBe(true);
      expect((await patchUser(u.id, { op: 'Remove', path: 'active' })).body.active).toBe(false);
    });
  });

  describe('groups', () => {
    it('refuses a group of the wrong kind, and stores nothing of it', async () => {
      const before = one<{ n: number }>('SELECT COUNT(*) AS n FROM groups')!.n;
      const displayName = 'Kinds';
      // A new group needs its name. One that is replaced keeps the name it has where none is sent.
      const named: [unknown, string, string][] = [
        [{}, 'displayName is required', 'invalidValue'],
        [{ displayName: '' }, 'displayName is required', 'invalidValue'],
        [{ displayName: '   ' }, 'displayName is required', 'invalidValue'],
        [{ displayName: null }, 'displayName must be text', 'invalidValue'],
      ];
      const cases: [unknown, string, string][] = [
        [{ displayName: 5 }, 'displayName must be text', 'invalidValue'],
        [{ displayName: 'x'.repeat(1001) }, 'displayName is too long', 'invalidValue'],
        [{ displayName, externalId: {} }, 'externalId must be text', 'invalidValue'],
        [{ displayName, members: 5 }, 'members must be a list', 'invalidValue'],
        [{ displayName, members: 'everybody' }, 'members must be a list', 'invalidValue'],
        [{ displayName, members: [5] }, 'members[0] must be text or an object', 'invalidValue'],
        [{ displayName, members: [null] }, 'members[0] must be text or an object', 'invalidValue'],
        [{ displayName, members: [{ value: 5 }] }, 'members[0].value must be text', 'invalidValue'],
        [[], 'The body of the request must be a JSON object', 'invalidSyntax'],
      ];
      for (const [body, detail, scimType] of [...named, ...cases])
        refused(await scim.post('/scim/v2/Groups', json(body)), detail, scimType, body);
      expect(one<{ n: number }>('SELECT COUNT(*) AS n FROM groups')!.n).toBe(before);

      const u = await newUser();
      const g = await newGroup({ externalId: 'kept', members: [{ value: u.id }] });
      for (const [body, detail, scimType] of cases)
        refused(await scim.put(`/scim/v2/Groups/${g.id}`, json(body)), detail, scimType, body);
      expect(group(g.id)).toEqual({ name: g.displayName, external_id: 'kept' });
      expect(members(g.id)).toEqual([u.id]);
    });

    it('takes members as objects or as text, skips those it does not know, and keeps the group over a rename', async () => {
      const a = await newUser();
      const b = await newUser();
      const g = await newGroup({
        schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'],
        externalId: 'grp-1',
        members: [{ value: a.id, display: 'A', $ref: null }, b.id, { value: 'nobody' }, { value: null }, {}],
        meta: { resourceType: 'Group' },
      });
      expect(members(g.id)).toEqual([a.id, b.id].sort());
      // Replacing without a word about the name or the external id keeps both. Null members are no members.
      const kept = await scim.put(`/scim/v2/Groups/${g.id}`, json({ members: null }));
      expect(kept.status).toBe(200);
      expect(group(g.id)).toEqual({ name: g.displayName, external_id: 'grp-1' });
      expect(members(g.id)).toEqual([]);
      // A name of nothing but spaces used to leave the group without a name.
      expect((await scim.put(`/scim/v2/Groups/${g.id}`, json({ displayName: '   ' }))).status).toBe(200);
      expect(group(g.id).name).toBe(g.displayName);
      expect((await scim.put(`/scim/v2/Groups/${g.id}`, json({ displayName: ' Renamed once ' }))).status).toBe(200);
      expect(group(g.id).name).toBe('Renamed once');
    });

    it('says that a name is taken, where renaming used to end in a server error', async () => {
      const first = await newGroup();
      const second = await newGroup({ externalId: 'second' });
      const taken = [first.displayName, first.displayName.toUpperCase(), ` ${first.displayName} `];
      for (const displayName of taken) {
        refused(
          await scim.put(`/scim/v2/Groups/${second.id}`, json({ displayName })),
          'A group with this displayName already exists',
          'uniqueness',
          displayName,
          409,
        );
        for (const op of [
          { op: 'replace', path: 'displayName', value: displayName },
          { op: 'replace', value: { displayName } },
        ])
          // What the patch did before the name stays undone with it.
          refused(
            await patchGroup(second.id, { op: 'replace', path: 'externalId', value: 'changed' }, op),
            'A group with this displayName already exists',
            'uniqueness',
            op,
            409,
          );
      }
      expect(group(second.id)).toEqual({ name: second.displayName, external_id: 'second' });
      // Its own name, written another way, is not taken.
      expect(
        (await scim.put(`/scim/v2/Groups/${second.id}`, json({ displayName: second.displayName.toUpperCase() })))
          .status,
      ).toBe(200);
      expect(
        (await patchGroup(second.id, { op: 'replace', path: 'displayName', value: second.displayName })).status,
      ).toBe(204);
      expect(group(second.id).name).toBe(second.displayName);
    });

    it('changes members as a patch says, one alone as well as a list of them', async () => {
      const a = await newUser();
      const b = await newUser();
      const c = await newUser();
      const g = await newGroup();
      const both = [a.id, b.id].sort();
      const all3 = [a.id, b.id, c.id].sort();

      // As Entra ID adds members, and as Okta does.
      expect(
        (await patchGroup(g.id, { op: 'Add', path: 'members', value: [{ $ref: null, value: a.id }] })).status,
      ).toBe(204);
      expect(
        (await patchGroup(g.id, { op: 'add', path: 'members', value: [{ value: b.id, display: b.userName }] })).status,
      ).toBe(204);
      expect(members(g.id)).toEqual(both);
      // One member alone, as an object or as text.
      await patchGroup(g.id, { op: 'add', path: 'members', value: { value: c.id } });
      expect(members(g.id)).toEqual(all3);

      // Removing one member that is not in a list used to remove all of them.
      expect((await patchGroup(g.id, { op: 'remove', path: 'members', value: { value: c.id } })).status).toBe(204);
      expect(members(g.id)).toEqual(both);
      await patchGroup(g.id, { op: 'add', path: 'members', value: c.id });
      expect((await patchGroup(g.id, { op: 'remove', path: 'members', value: c.id })).status).toBe(204);
      expect(members(g.id)).toEqual(both);
      // As Entra ID removed members before its switch to the standard, and as it does since.
      await patchGroup(g.id, { op: 'Remove', path: 'members', value: [{ value: a.id }, {}, { value: 'nobody' }] });
      expect(members(g.id)).toEqual([b.id]);
      await patchGroup(g.id, { op: 'remove', path: `members[value eq "${b.id}"]` });
      expect(members(g.id)).toEqual([]);

      // Replacing puts the list in the place of the one before. Without a value, every member leaves.
      await patchGroup(g.id, { op: 'replace', path: 'members', value: [{ value: a.id }, { value: b.id }] });
      await patchGroup(g.id, { op: 'replace', path: 'members', value: [{ value: c.id }] });
      expect(members(g.id)).toEqual([c.id]);
      await patchGroup(g.id, { op: 'add', value: { members: [{ value: a.id }] } });
      expect(members(g.id)).toEqual([a.id, c.id].sort());
      expect((await patchGroup(g.id, { op: 'remove', path: 'members' })).status).toBe(204);
      expect(members(g.id)).toEqual([]);
    });

    it('refuses an operation it cannot carry out, where it used to do something else', async () => {
      const a = await newUser();
      const b = await newUser();
      const g = await newGroup({ externalId: 'ext-1', members: [{ value: a.id }] });
      const cases: [object, string, string][] = [
        // An unknown operation used to add.
        [{ op: 'move', path: 'members', value: [{ value: b.id }] }, 'Unsupported operation move', 'invalidSyntax'],
        // One that removes without a path used to add what its value named.
        [{ op: 'remove', value: { members: [{ value: b.id }] } }, 'An operation that removes needs a path', 'noTarget'],
        [{ op: 'add', path: 'members', value: 5 }, 'members[0] must be text or an object', 'invalidValue'],
        [
          { op: 'add', path: 'members', value: [{ value: b.id }, 5] },
          'members[1] must be text or an object',
          'invalidValue',
        ],
        [{ op: 'remove', path: 'members', value: [{ value: {} }] }, 'members[0].value must be text', 'invalidValue'],
        // A name that is missing used to be stored as the text "undefined", and an object as "[object Object]".
        [{ op: 'replace', path: 'displayName' }, 'displayName is required', 'invalidValue'],
        [{ op: 'remove', path: 'displayName' }, 'displayName is required', 'invalidValue'],
        [{ op: 'replace', path: 'displayName', value: '  ' }, 'displayName is required', 'invalidValue'],
        [{ op: 'replace', path: 'displayName', value: {} }, 'displayName must be text', 'invalidValue'],
        [{ op: 'replace', path: 'externalId', value: {} }, 'externalId must be text', 'invalidValue'],
        [{ op: 'replace', value: { displayName: 5 } }, 'displayName must be text', 'invalidValue'],
        [{ op: 'replace', value: { members: 'everybody' } }, 'members must be a list', 'invalidValue'],
      ];
      for (const [op, detail, scimType] of cases) {
        refused(
          await patchGroup(g.id, { op: 'add', path: 'members', value: [{ value: b.id }] }, op),
          detail,
          scimType,
          op,
        );
        refused(await patchGroup(g.id, op), detail, scimType, op);
      }
      expect(group(g.id)).toEqual({ name: g.displayName, external_id: 'ext-1' });
      expect(members(g.id)).toEqual([a.id]);
    });

    it('renames and changes the external id as a patch says, and ignores what it does not read', async () => {
      const g = await newGroup({ externalId: 'ext-1' });
      // As Okta renames a group: the id comes along and is not read.
      expect(
        (await patchGroup(g.id, { op: 'replace', value: { id: g.id, displayName: 'Renamed by Okta' } })).status,
      ).toBe(204);
      expect(group(g.id)).toEqual({ name: 'Renamed by Okta', external_id: 'ext-1' });
      expect((await patchGroup(g.id, { op: 'Replace', path: 'displayName', value: ' Renamed by Entra ' })).status).toBe(
        204,
      );
      expect((await patchGroup(g.id, { op: 'Replace', path: 'externalId', value: 'ext-2' })).status).toBe(204);
      expect(group(g.id)).toEqual({ name: 'Renamed by Entra', external_id: 'ext-2' });
      const ignored = await patchGroup(
        g.id,
        { op: 'add', path: 'description', value: { odd: true } },
        { op: 'replace', value: 'no object' },
        { op: 'replace', value: { displayName: '', externalId: '', description: 5 } },
        { op: 'add' },
      );
      expect(ignored.status).toBe(204);
      expect(group(g.id)).toEqual({ name: 'Renamed by Entra', external_id: 'ext-2' });
      expect((await patchGroup(g.id, { op: 'remove', path: 'externalId' })).status).toBe(204);
      expect(group(g.id).external_id).toBeNull();
      expect((await patchGroup(g.id)).status).toBe(204);
    });
  });

  describe('lists', () => {
    it('refuses a page that is not said in whole numbers, and brings one out of its range into it', async () => {
      for (const list of ['Users', 'Groups']) {
        for (const [query, detail] of [
          ['count=many', 'count must be a whole number'],
          ['count=2.5', 'count must be a whole number'],
          ['count=', 'count must be a whole number'],
          ['startIndex=first', 'startIndex must be a whole number'],
          ['startIndex=1.5', 'startIndex must be a whole number'],
        ])
          refused(await scim.get(`/scim/v2/${list}?${query}`), detail, 'invalidValue', `${list} ${query}`);
        const total = (await scim.get(`/scim/v2/${list}`)).body.totalResults as number;
        expect(total).toBeGreaterThan(2);
        const page = async (query: string) => {
          const res = await scim.get(`/scim/v2/${list}?${query}`);
          expect(res.status, `${list} ${query}`).toBe(200);
          expect(res.body.totalResults).toBe(total);
          return [res.body.startIndex, res.body.Resources.length];
        };
        expect(await page('count=2')).toEqual([1, 2]);
        expect(await page('count=0')).toEqual([1, 0]);
        expect(await page('count=-1')).toEqual([1, 0]);
        expect(await page('count=100000')).toEqual([1, Math.min(total, 500)]);
        expect(await page('startIndex=0')).toEqual([1, total]);
        expect(await page('startIndex=-5&count=1')).toEqual([1, 1]);
        expect(await page(`startIndex=${total}`)).toEqual([total, 1]);
        // Past the end, also by a number larger than the database counts to: this used to be a server error.
        expect(await page(`startIndex=${total + 1}`)).toEqual([total + 1, 0]);
        expect((await page('startIndex=99999999999999999999'))[1]).toBe(0);
        // What a provider asks for beyond this is not read, and not refused.
        expect(await page('attributes=userName,displayName&sortBy=userName&sortOrder=ascending&count=1')).toEqual([
          1, 1,
        ]);
      }
    });

    it('filters and leaves the members out as before', async () => {
      const u = await newUser({ externalId: 'filter-ext' });
      const g = await newGroup({ members: [{ value: u.id }] });
      const found = await scim.get('/scim/v2/Users?filter=' + encodeURIComponent('externalId eq "filter-ext"'));
      expect(found.body.Resources.map((r: { id: string }) => r.id)).toEqual([u.id]);
      expect((await scim.get('/scim/v2/Users?filter=')).status).toBe(200);
      refused(
        await scim.get('/scim/v2/Users?filter=' + encodeURIComponent('title co "x"')),
        'Only filters of the form `attribute eq "value"` are supported',
        'invalidFilter',
      );
      const byName = '/scim/v2/Groups?filter=' + encodeURIComponent(`displayName eq "${g.displayName}"`);
      expect((await scim.get(byName)).body.Resources[0].members).toHaveLength(1);
      expect((await scim.get(`${byName}&excludedAttributes=members`)).body.Resources[0].members).toBeUndefined();
      expect((await scim.get(`/scim/v2/Groups/${g.id}?excludedAttributes=members`)).body.members).toBeUndefined();
      expect(
        (await scim.get(`/scim/v2/Groups/${g.id}?excludedAttributes=meta&attributes=members`)).body.members,
      ).toHaveLength(1);
    });
  });

  it('stays out of the API reference, which describes the API of the application', () => {
    const paths = Object.keys((buildOpenApi(app.routeList) as { paths: object }).paths);
    expect(paths.filter((p) => p.startsWith('/scim'))).toEqual([]);
    // Every route of provisioning that takes something says so in a schema.
    const routes = app.routeList.filter((r) => r.url.startsWith('/scim/v2/') && r.method !== 'HEAD');
    const bare = routes.filter((r) => /Users|Groups/.test(r.url) && !r.schema).map((r) => `${r.method} ${r.url}`);
    expect(bare).toEqual([]);
    expect(routes.length).toBe(15);
  });
});
