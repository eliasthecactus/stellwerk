import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';

// Trying an address against the access rules says in its schema what it takes. Rules of the wrong kind were read as
// no rules at all, and the answer said that the address is allowed everywhere. A proxy of the wrong kind was read as
// "connected directly". Now both are refused. What an address and rules need, the rules go on saying in their own
// words: they are read the way saving reads them.
describe('schemas of the access rules', () => {
  let app: FastifyInstance;
  let admin: Client;
  let reader: Client;
  let session: Record<string, string>;

  type Answer = Promise<{ status: number; body: any }>;
  const refused = async (answer: Answer, error: string, note: unknown) => {
    const res = await answer;
    expect(res.body, JSON.stringify(note)).toEqual({ error });
    expect(res.status).toBe(400);
  };
  const each = async (send: (body: any) => Answer, cases: [unknown, string][]) => {
    for (const [body, error] of cases) await refused(send(body), error, body);
  };
  const done = async (answer: Answer, status = 200) => {
    const res = await answer;
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    return res.body;
  };
  const says = async (answer: Answer, status: number, error: string) => {
    const res = await answer;
    expect(res.body).toEqual({ error });
    expect(res.status).toBe(status);
  };
  /** A call with the body as it is given, or with none at all, which the helpers never send. */
  const bare = async (url: string, payload?: string) => {
    const res = await app.inject({
      method: 'POST',
      url,
      headers: { ...session, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(payload === undefined ? {} : { payload }),
    });
    return { status: res.statusCode, body: JSON.parse(res.body) };
  };
  const OBJECT = 'The body of the request must be a JSON object';
  const WRONG = [5, 0, true, false, [], ['a'], {}, { a: 1 }];
  const wrong = (property: string, message: string, more: Record<string, unknown> = {}): [unknown, string][] =>
    WRONG.map((value) => [{ ...more, [property]: value }, message]);

  const INFO = '/api/admin/access';
  const TEST = '/api/admin/access/test';
  const test = (body: unknown) => admin.post(TEST, body as object);
  /** Rules that let this host do everything, the office use the portal, and the DMZ proxy pass the personal links. */
  const rules = {
    enabled: true,
    defaultAction: 'deny',
    proxies: [{ id: 'dmz', name: 'DMZ proxy', addresses: ['192.0.2.10'] }],
    networks: [
      { id: 'local', name: 'This host', ranges: ['127.0.0.0/8', '::1'] },
      { id: 'office', name: 'Office', ranges: ['10.0.0.0/8'] },
    ],
    rules: [
      { id: 'a', name: 'This host', action: 'allow', via: ['direct'], from: ['local'] },
      {
        id: 'b',
        name: 'Office uses the portal',
        action: 'allow',
        via: ['direct'],
        from: ['office'],
        areas: ['portal'],
      },
      { id: 'c', name: 'Links through the DMZ', action: 'allow', via: ['dmz'], areas: ['public'] },
    ],
  };
  const OUTSIDE = '203.0.113.7';
  /** The areas the answer allows, and the proxy it names. */
  const allowed = (b: any) => [b.via, b.results.filter((r: any) => r.action === 'allow').map((r: any) => r.area)];
  const EVERYWHERE = ['portal', 'api', 'mcp', 'scim', 'docs', 'public', 'health'];

  beforeAll(async () => {
    ({ app, admin } = await setup());
    reader = (await userWithRole(app, admin, 'Auditor', 'access.reader@test.example')).client;
    const signIn = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@test.example', password: 'correct-horse-battery' },
    });
    session = { cookie: `sw_session=${signIn.cookies[0].value}`, 'x-requested-with': 'test' };
  });
  afterAll(async () => {
    await shutdown(app);
  });

  it('tries no address with an address, a proxy or rules of the wrong kind', async () => {
    await each(test, [
      ...wrong('ip', 'ip must be text', { access: rules }),
      [{ access: rules, ip: null }, 'ip must be text'],
      [{ access: rules }, 'ip is required'],
      [{}, 'ip is required'],
      [{ more: 1 }, 'ip is required'],
      // Read as "connected directly" before: the answer was about another way in than the one asked for.
      ...wrong('via', 'via must be text', { access: rules, ip: OUTSIDE }),
    ]);
    // Read as no rules at all before: the answer said that the address is allowed everywhere.
    for (const access of [5, 0, true, false, [], ['a', 'b'], '', 'x'])
      await refused(test({ access, ip: OUTSIDE }), 'access must be an object', access);
    await refused(bare(TEST), 'ip is required', 'no body');
    for (const raw of ['[]', '"x"', '5']) await refused(bare(TEST, raw), OBJECT, raw);
  });

  it('goes on saying in the words of the rules what an address and rules need', async () => {
    const RANGE = 'is not an IP address or a range such as 10.0.0.0/8';
    await each(
      (ip) => test({ access: rules, ip }),
      [
        ['', 'Enter an IP address'],
        ['   ', 'Enter an IP address'],
        ['nonsense', `"nonsense" ${RANGE}`],
        ['300.1.1.1', `"300.1.1.1" ${RANGE}`],
        ['10.1.2.3, 10.1.2.4', `"10.1.2.3, 10.1.2.4" ${RANGE}`],
        ['10.0.0.0/8', 'Enter a single IP address, not a range'],
      ],
    );
    // Rules are read the way saving reads them, and say the same.
    await each(
      (more) => test({ access: { ...rules, ...(more as object) }, ip: OUTSIDE, via: 'dmz' }),
      [
        [{ proxies: 'x' }, 'Every proxy needs a name'],
        [{ proxies: [{ id: 'dmz', addresses: ['192.0.2.10'] }] }, 'Every proxy needs a name'],
        [{ proxies: [{ id: 'dmz', name: 'DMZ', addresses: ['nope'] }] }, `"nope" ${RANGE}`],
        [{ proxies: [{ id: 'dmz', name: 'DMZ' }] }, '"DMZ" needs at least one address or range'],
        // Read as no proxies before, so that the rule which names one was refused in its place.
        [{ proxies: 5 }, 'The access rules need a list for proxies, not 5'],
        [{ rules: [{ name: 'R', from: ['nope'] }] }, 'The rule "R" names a network that does not exist'],
        [{ rules: [{ name: 'R', areas: ['nope'] }] }, 'The rule "R" names an unknown area: nope'],
        [{ rules: [{ action: 'deny' }] }, 'Every rule needs a name'],
        [{ rules: [null] }, 'Every rule needs a name'],
      ],
    );
  });

  it('takes what the page sends, and null or nothing where a part may be left out', async () => {
    const info = await done(admin.get(INFO));
    expect(Object.keys(info).sort()).toEqual(['areas', 'blocked', 'connection', 'enforced', 'trustProxy']);
    expect(info.connection).toEqual({ ip: '127.0.0.1', peer: '127.0.0.1', via: null, forwardedFor: '' });
    expect(info.areas).toEqual(EVERYWHERE);
    expect(Object.keys(await done(admin.get(`${INFO}?more=1`))).sort()).toEqual(Object.keys(info).sort());

    // The card of the settings page: the rules as the form holds them, an address, and the proxy picked.
    const answer = await done(test({ access: rules, ip: OUTSIDE, via: 'dmz' }));
    expect(Object.keys(answer)).toEqual(['ip', 'via', 'results']);
    expect(answer.results.map((r: any) => r.area)).toEqual(EVERYWHERE);
    expect(allowed(answer)).toEqual(['DMZ proxy', ['public']]);
    expect(allowed(await done(test({ access: rules, ip: '10.1.2.3', via: 'direct' })))).toEqual([null, ['portal']]);
    expect(allowed(await done(test({ access: rules, ip: '127.0.0.1', via: 'direct' })))).toEqual([null, EVERYWHERE]);
    // No proxy, an empty one or one nobody has: connected directly.
    for (const via of [undefined, null, '', 'direct', 'nope', 'DMZ'])
      expect(allowed(await done(test({ access: rules, ip: OUTSIDE, via }))), String(via)).toEqual([null, []]);
    // An address as people write it.
    for (const [ip, read, areas] of [
      [' 10.1.2.3 ', '10.1.2.3', ['portal']],
      ['::ffff:10.1.2.3', '10.1.2.3', ['portal']],
      ['10.1.2.3/32', '10.1.2.3', ['portal']],
      ['2001:DB8::1', '2001:db8::1', []],
      ['::1', '::1', EVERYWHERE],
    ] as const) {
      const res = await done(test({ access: rules, ip }));
      expect([res.ip, allowed(res)[1]], ip).toEqual([read, areas]);
    }
    // Whether the rules are switched on does not count: the answer says what they do once they are.
    expect(allowed(await done(test({ access: { ...rules, enabled: false }, ip: OUTSIDE })))).toEqual([null, []]);
    // What the route does not name is passed over.
    const more = { access: rules, ip: '10.1.2.3', via: 'direct', area: 'mcp', enforced: false };
    expect(allowed(await done(test(more)))).toEqual([null, ['portal']]);

    // Without rules of its own the call tries the saved ones. Nothing is saved yet: everything is allowed.
    expect(allowed(await done(test({ ip: OUTSIDE })))).toEqual([null, EVERYWHERE]);
    await done(admin.put('/api/admin/settings', { access: rules }));
    expect(allowed(await done(test({ ip: OUTSIDE })))).toEqual([null, []]);
    expect(allowed(await done(test({ ip: OUTSIDE, via: 'dmz' })))).toEqual(['DMZ proxy', ['public']]);
    // Null says the same as leaving the rules out. It was read as rules that say nothing: allowed everywhere.
    expect(allowed(await done(test({ access: null, ip: OUTSIDE })))).toEqual([null, []]);
    // Rules that say nothing are still rules of their own.
    expect(allowed(await done(test({ access: {}, ip: OUTSIDE })))).toEqual([null, EVERYWHERE]);
    // Trying saves nothing.
    expect((await done(admin.get('/api/admin/settings'))).settings.access.rules).toHaveLength(3);
    await done(admin.put('/api/admin/settings', { access: { enabled: false } }));
  });

  it('asks who is calling before it says what is wrong with a request', async () => {
    const nobody = client(app);
    expect((await nobody.get(INFO)).status).toBe(401);
    for (const body of [{ ip: 5 }, {}, { access: rules, ip: OUTSIDE }]) {
      const res = await nobody.post(TEST, body);
      expect(res.body).toEqual({ error: 'Authentication required' });
      expect(res.status).toBe(401);
    }
    // Somebody who may not change the settings is told what is wrong with a request first, and then that they may not.
    const NO = 'You do not have permission to do this';
    await refused(reader.post(TEST, { ip: 5 }), 'ip must be text', 'reader');
    await refused(reader.post(TEST, {}), 'ip is required', 'reader');
    await says(reader.post(TEST, { access: rules, ip: OUTSIDE }), 403, NO);
    await says(reader.post(TEST, { ip: '' }), 403, NO);
    await says(reader.get(INFO), 403, NO);
  });

  it('describes these routes in the API reference from their schemas', async () => {
    const spec = (await admin.get('/api/openapi.json')).body;
    const info = spec.paths['/api/admin/access'].get;
    expect(info.summary).toBe(
      'How this request arrived (address, proxy), whether the access rules are enforced, and the last refused requests',
    );
    expect(info.tags).toEqual(['Access']);
    expect(info.requestBody).toBeUndefined();

    const trial = spec.paths['/api/admin/access/test'].post;
    expect(trial.summary).toBe('Try an address against the access rules, saved or not: the result for every area');
    expect(trial.tags).toEqual(['Access']);
    const body = trial.requestBody.content['application/json'].schema;
    expect(body.required).toEqual(['ip']);
    expect(Object.keys(body.properties)).toEqual(['ip', 'via', 'access']);
    expect(body.properties.ip).toMatchObject({ type: 'string', examples: ['203.0.113.7'] });
    expect(body.properties.via.anyOf).toEqual([{ type: 'string' }, { type: 'null' }]);
    // The rules are any object for the check, and the shape of the rules for the reader.
    expect(body.properties.access.anyOf).toEqual([{ $ref: '#/components/schemas/Access' }, { type: 'null' }]);
    expect(body.properties.access.description).toMatch(/Left out or null: the saved rules/);
    expect(Object.keys(spec.components.schemas.Access.properties)).toEqual([
      'enabled',
      'defaultAction',
      'proxies',
      'networks',
      'rules',
    ]);
  });
});
