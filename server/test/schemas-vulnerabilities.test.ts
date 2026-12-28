import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { one } from '../src/db.js';
import { day } from './day.js';

// The hosts of a vulnerability, the import of findings, assets for hosts and the CVE search say in their schema what
// they take. A value of the wrong kind was turned into text and kept: a host named "[object object]", an import
// recorded as a penetration test whatever its source said. Now it is refused. What a host, a list of findings and a
// search need to be taken, the services go on saying in their own words.
describe('schemas of vulnerability management', () => {
  let app: FastifyInstance;
  let admin: Client;
  let reader: Client;
  let session: Record<string, string>;
  let n = 0;

  type Answer = Promise<{ status: number; body: any }>;
  type Made = { id: string; ref: string };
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
  const bare = async (method: 'POST' | 'PATCH', url: string, payload?: string) => {
    const res = await app.inject({
      method,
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

  const make = async (module: string, data: Record<string, unknown>) =>
    (await done(admin.post(`/api/records/${module}`, { title: `Schema ${module} ${++n}`, data }), 201)) as Made;
  const vulnerability = () => make('vulnerabilities', { severity: 'high' });
  const hostsOf = async (id: string) => (await done(admin.get(`/api/vulnerabilities/${id}/findings`))) as any[];
  const count = (table: string, where = '1 = 1') =>
    one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)!.n;
  const records = (module: string) => count('records', `module = '${module}'`);
  let lines = 0;
  const csv = () => `title,severity,host\nSchema finding ${++lines},high,schema${lines}.example`;
  const IMPORT = '/api/vulnerabilities/import';
  const ASSET = '/api/vulnerabilities/hosts/asset';

  beforeAll(async () => {
    ({ app, admin } = await setup());
    reader = (await userWithRole(app, admin, 'Auditor', 'vulnerabilities.reader@test.example')).client;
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

  it('adds no host whose name, address, port or day is of the wrong kind', async () => {
    const v = await vulnerability();
    const url = `/api/vulnerabilities/${v.id}/findings`;
    const add = (body: unknown) => admin.post(url, body as object);
    await each(add, [
      ...wrong('host', 'host must be text'),
      ...wrong('host', 'host must be text', { ip: '10.0.0.1' }),
      ...wrong('ip', 'ip must be text', { host: 'a' }),
      ...wrong('protocol', 'protocol must be text', { host: 'a' }),
      ...wrong('output', 'output must be text', { host: 'a' }),
      ...wrong('first_seen', 'first_seen must be text', { host: 'a' }),
    ]);
    // A port is a number, or text that may name the protocol too.
    for (const port of [true, false, [], ['a'], {}, 443.5])
      await refused(add({ host: 'a', port }), 'port must be text or a whole number', port);
    // A day is one the calendar has, written as the API writes days.
    for (const first_seen of [
      '2026-02-30',
      '2026-13-01',
      'yesterday',
      '01.12.2026',
      ' 2026-12-02 ',
      '2026-12-01T25:00',
    ])
      await refused(add({ host: 'a', first_seen }), 'first_seen must be a date (YYYY-MM-DD)', first_seen);
    for (const body of [[], 'x', 5]) await refused(bare('POST', url, JSON.stringify(body)), OBJECT, body);
    expect(await hostsOf(v.id)).toEqual([]);
  });

  it('marks no host, imports nothing and makes no asset from something of the wrong kind', async () => {
    const v = await vulnerability();
    const host = await done(admin.post(`/api/vulnerabilities/${v.id}/findings`, { host: 'state.example' }), 201);
    const state = (body: unknown) => admin.patch(`/api/vulnerability-findings/${host.id}`, body as object);
    const STATE = 'state must be one of fixed, open';
    await each(state, [
      [{}, 'state is required'],
      [{ more: 1 }, 'state is required'],
      ...wrong('state', STATE),
      ...['', 'FIXED', 'reopened', 'closed', ' fixed '].map((s): [unknown, string] => [{ state: s }, STATE]),
      [{ state: null }, STATE],
    ]);
    await refused(bare('PATCH', `/api/vulnerability-findings/${host.id}`), 'state is required', 'no body');
    for (const body of [[], 'x', 5])
      await refused(bare('PATCH', `/api/vulnerability-findings/${host.id}`, JSON.stringify(body)), OBJECT, body);
    expect((await hostsOf(v.id)).map((h) => h.state)).toEqual(['open']);

    // An import says where it comes from and whether it saves: neither is guessed.
    const before = { vulnerabilities: records('vulnerabilities'), assets: records('assets') };
    const SOURCE = 'source must be one of pentest, manual, supplier, cert';
    await each(
      (body) => admin.post(IMPORT, body),
      [
        [{}, 'csv is required'],
        [{ source: 'pentest' }, 'csv is required'],
        ...wrong('csv', 'csv must be text'),
        [{ csv: null }, 'csv must be text'],
        ...wrong('source', SOURCE, { csv: csv(), dryRun: false }),
        ...['', 'nessus', 'PENTEST', ' pentest '].map((s): [unknown, string] => [
          { csv: csv(), source: s, dryRun: false },
          SOURCE,
        ]),
        ...[5, 0, 1, [], {}, '', 'false', 'true', 'no'].map((d): [unknown, string] => [
          { csv: csv(), dryRun: d },
          'dryRun must be true or false',
        ]),
      ],
    );
    await refused(bare('POST', IMPORT), 'csv is required', 'no body');
    for (const body of [[], 'x', 5]) await refused(bare('POST', IMPORT, JSON.stringify(body)), OBJECT, body);

    const TYPE = 'type must be one of hardware, infrastructure, application, service';
    await each(
      (body) => admin.post(ASSET, body),
      [
        ...wrong('host', 'host must be text'),
        ...wrong('host', 'host must be text', { ip: '10.0.0.1' }),
        ...wrong('ip', 'ip must be text', { host: 'a.example' }),
        ...wrong('title', 'title must be text', { host: 'a.example' }),
        ...wrong('type', TYPE, { host: 'a.example' }),
        ...['', 'server', 'HARDWARE', ' hardware ', 'information'].map((t): [unknown, string] => [
          { host: 'a.example', type: t },
          TYPE,
        ]),
      ],
    );
    for (const body of [[], 'x', 5]) await refused(bare('POST', ASSET, JSON.stringify(body)), OBJECT, body);
    expect({ vulnerabilities: records('vulnerabilities'), assets: records('assets') }).toEqual(before);

    // A search names what it looks for.
    await says(admin.get('/api/cve/search'), 400, 'q is required');
    await says(admin.get('/api/cve/search?x=openssh'), 400, 'q is required');
  });

  it('goes on saying in the words of the services what a host, a list and a search need', async () => {
    const v = await vulnerability();
    const url = `/api/vulnerabilities/${v.id}/findings`;
    const HOST = 'Give a host name or an IP address';
    await each(
      (body) => admin.post(url, body),
      [
        [{}, HOST],
        [{ more: 1 }, HOST],
        [{ host: null, ip: null }, HOST],
        [{ host: '', ip: '' }, HOST],
        [{ host: '   ' }, HOST],
        [{ host: 'a', ip: 'not an ip' }, 'The IP address is not valid'],
        [{ host: 'a', ip: 'x'.repeat(70) }, 'The IP address is not valid'],
        [{ host: 'a', port: 'abc' }, 'The port is a number'],
        [{ host: 'a', port: '100000' }, 'The port is a number'],
        [{ host: 'a', port: -1 }, 'The port is a number'],
      ],
    );
    await refused(bare('POST', url), HOST, 'no body');
    expect(await hostsOf(v.id)).toEqual([]);

    await each(
      (body) => admin.post(IMPORT, body),
      [
        [{ csv: '' }, 'csv is required'],
        [{ csv: '   ' }, 'csv is required'],
        [{ csv: 'title,severity' }, 'The file needs a header line and at least one line of findings'],
        [{ csv: 'host\nx' }, 'The file needs a column "title" (or "cve")'],
        [{ csv: 'title\nx' }, 'The file needs a column "severity" (or "cvss")'],
      ],
    );
    await each(
      (body) => admin.post(ASSET, body),
      [
        [{}, HOST],
        [{ host: null, ip: '' }, HOST],
        [{ host: '   ', type: 'service' }, HOST],
      ],
    );
    await refused(bare('POST', ASSET), HOST, 'no body');

    const SHORT = 'Search for at least 3 characters, or a CVE ID';
    for (const q of ['', 'ab', '%20%20ab%20']) await says(admin.get(`/api/cve/search?q=${q}`), 400, SHORT);
    await says(admin.get(`/api/cve/search?q=${'x'.repeat(121)}`), 400, 'The search is too long');
    const OFF = 'The lookup in the NVD is switched off (Settings, Integrations, Vulnerability data)';
    await says(admin.get('/api/cve/search?q=openssh'), 400, OFF);
    await says(admin.get('/api/cve/search?q=openssh&more=1'), 400, OFF);
    await says(admin.get('/api/cve/nope'), 400, 'Give a CVE ID such as CVE-2024-3400');
    expect(await done(admin.get('/api/cve/cve-2024-3400'))).toEqual({ item: null });

    // A record, a host and an asset that are not there.
    const asset = await make('assets', { type: 'hardware' });
    for (const answer of [
      admin.get('/api/vulnerabilities/none-such/findings'),
      admin.post('/api/vulnerabilities/none-such/findings', { host: 'a' }),
      admin.post(`/api/vulnerabilities/${asset.id}/findings`, { host: 'a' }),
      admin.get('/api/vulnerabilities/none-such/intel'),
      admin.get('/api/assets/none-such/vulnerabilities'),
      admin.get(`/api/assets/${v.id}/vulnerabilities`),
      admin.patch('/api/vulnerability-findings/none-such', { state: 'fixed' }),
      admin.del('/api/vulnerability-findings/none-such'),
    ])
      await says(answer, 404, 'Record not found');
  });

  it('takes what the pages send, and null or nothing where a part may be left out', async () => {
    const v = await vulnerability();
    const url = `/api/vulnerabilities/${v.id}/findings`;
    const today = day(0);
    const add = async (body: object) => {
      const h = await done(admin.post(url, body), 201);
      return [h.host, h.ip, h.port, h.protocol, h.output, h.first_seen];
    };
    // The card of a record sends all four fields, empty where nothing was typed.
    expect(await add({ host: 'WEB01.Example.', ip: '', port: '', output: '' })).toEqual([
      'web01.example',
      '',
      '',
      '',
      '',
      today,
    ]);
    expect(await add({ ip: ' 10.0.0.5 ', port: '8443', output: '  seen  ' })).toEqual([
      '',
      '10.0.0.5',
      '8443',
      '',
      'seen',
      today,
    ]);
    // The port as a number, and as text that names the protocol.
    expect(await add({ host: 'p1', port: 443 })).toEqual(['p1', '', '443', '', '', today]);
    expect(await add({ host: 'p2', port: '53/UDP' })).toEqual(['p2', '', '53', 'udp', '', today]);
    expect(await add({ host: 'p3', port: 22, protocol: 'TCP' })).toEqual(['p3', '', '22', 'tcp', '', today]);
    // A day, a date and time of which the day counts, and nothing.
    expect(await add({ host: 'd1', first_seen: '2026-12-01' })).toEqual(['d1', '', '', '', '', '2026-12-01']);
    expect(await add({ host: 'd2', first_seen: '2026-12-01T10:00:00Z' })).toEqual(['d2', '', '', '', '', '2026-12-01']);
    expect(await add({ host: 'd3', first_seen: null })).toEqual(['d3', '', '', '', '', today]);
    expect(await add({ host: 'd4', first_seen: '' })).toEqual(['d4', '', '', '', '', today]);
    // Null where a part may be left out, and what nobody asked for is passed over.
    expect(
      await add({ host: null, ip: '10.0.0.9', port: null, protocol: null, output: null, first_seen: null }),
    ).toEqual(['', '10.0.0.9', '', '', '', today]);
    const more = await done(admin.post(url, { host: 'm1', state: 'fixed', severity: 'low', record_id: 'x' }), 201);
    expect([more.state, more.severity, more.record_id]).toEqual(['open', 'high', v.id]);
    expect((await done(admin.post(`/api/vulnerabilities/${v.ref}/findings`, { host: 'r1' }), 201)).host).toBe('r1');
    // Long text is cut off, as before.
    expect((await done(admin.post(url, { host: 'h'.repeat(300), output: 'o'.repeat(9000) }), 201)).host).toHaveLength(
      255,
    );
    expect(await hostsOf(v.id)).toHaveLength(13);

    // Fixed and open again, and removed.
    const at = `/api/vulnerability-findings/${more.id}`;
    expect((await done(admin.patch(at, { state: 'fixed' }))).state).toBe('fixed');
    expect((await done(admin.patch(at, { state: 'open', host: 'other' }))).state).toBe('reopened');
    expect((await done(admin.patch(at, { state: 'open' }))).host).toBe('m1');
    expect((await admin.del(at)).status).toBe(204);
    expect(await hostsOf(v.id)).toHaveLength(12);

    // The import dialog: a preview, then the same again to save.
    const list = csv();
    const preview = await done(admin.post(IMPORT, { csv: list, source: 'supplier', dryRun: true }));
    expect(preview).toMatchObject({ dryRun: true, summary: { create: 1, hosts: 1, errors: 0 } });
    const saved = await done(admin.post(IMPORT, { csv: list, source: 'supplier', dryRun: false }));
    expect(saved).toMatchObject({ dryRun: false, summary: { create: 1, hosts: 1 } });
    const sourceOf = async (ref: string) =>
      (await done(admin.get(`/api/records/vulnerabilities/${ref}`))).data.source as string;
    expect(await sourceOf(saved.lines[0].ref)).toBe('supplier');
    // Nothing said, or null: a preview, and a penetration test.
    const made = records('vulnerabilities');
    for (const body of [{ csv: csv() }, { csv: csv(), dryRun: null }, { csv: csv(), source: null, user: 'x' }])
      expect((await done(admin.post(IMPORT, body))).dryRun).toBe(true);
    expect(records('vulnerabilities')).toBe(made);
    for (const source of [undefined, null, 'pentest', 'manual', 'cert']) {
      const res = await done(
        admin.post(IMPORT, { csv: csv(), dryRun: false, ...(source === undefined ? {} : { source }) }),
      );
      expect(await sourceOf(res.lines[0].ref), String(source)).toBe(source ?? 'pentest');
    }

    // The list of hosts without an asset: an asset of the type chosen, named after the host.
    const asset = async (body: object) => {
      const a = await done(admin.post(ASSET, body), 201);
      return [a.title, a.status, a.data.type, a.data.hostnames ?? null, a.data.ip_addresses ?? null];
    };
    expect(await asset({ host: 'Ghost1.Example', ip: '10.9.9.1', type: 'infrastructure' })).toEqual([
      'ghost1.example',
      'active',
      'infrastructure',
      'ghost1.example',
      '10.9.9.1',
    ]);
    expect(await asset({ host: 'ghost2.example', ip: '', type: 'service' })).toEqual([
      'ghost2.example',
      'active',
      'service',
      'ghost2.example',
      null,
    ]);
    expect(await asset({ ip: '10.9.9.3' })).toEqual(['10.9.9.3', 'active', 'hardware', null, '10.9.9.3']);
    expect(await asset({ host: 'ghost4.example', ip: null, type: null, title: null })).toEqual([
      'ghost4.example',
      'active',
      'hardware',
      'ghost4.example',
      null,
    ]);
    expect(
      await asset({ host: 'ghost5.example', type: 'application', title: '  My app  ', status: 'retired' }),
    ).toEqual(['My app', 'active', 'application', 'ghost5.example', null]);

    // A call that only says "do it" needs no body, and one is passed over.
    const feeds = (body: any[]) => body.map((f) => f.name);
    expect(feeds((await bare('POST', '/api/admin/vulnerability-feeds/refresh')).body)).toEqual(['nvd', 'kev', 'epss']);
    expect(feeds(await done(admin.post('/api/admin/vulnerability-feeds/refresh', { more: 1 })))).toEqual([
      'nvd',
      'kev',
      'epss',
    ]);
    expect(feeds(await done(admin.get('/api/admin/vulnerability-feeds')))).toEqual(['nvd', 'kev', 'epss']);
    expect(Object.keys(await done(admin.get('/api/vulnerabilities/summary')))).toContain('unmappedHosts');
    expect(await done(admin.get('/api/vulnerabilities/hosts?more=1'))).toBeInstanceOf(Array);
    expect(Object.keys(await done(admin.get(`/api/vulnerabilities/${v.ref}/intel`)))).toEqual(['feeds', 'items']);
  });

  it('asks who is calling before it says what is wrong with a request', async () => {
    const v = await vulnerability();
    const asset = await make('assets', { type: 'hardware' });
    const host = await done(admin.post(`/api/vulnerabilities/${v.id}/findings`, { host: 'who.example' }), 201);
    const nobody = client(app);
    for (const [method, url, body] of [
      ['post', `/api/vulnerabilities/${v.id}/findings`, { host: 5 }],
      ['patch', `/api/vulnerability-findings/${host.id}`, {}],
      ['post', IMPORT, {}],
      ['post', ASSET, { host: 5 }],
      ['post', '/api/admin/vulnerability-feeds/refresh', {}],
    ] as const) {
      const res = await nobody[method](url, body);
      expect(res.body, url).toEqual({ error: 'Authentication required' });
      expect(res.status).toBe(401);
    }
    expect((await nobody.del(`/api/vulnerability-findings/${host.id}`)).status).toBe(401);
    const reads = [
      '/api/vulnerabilities/summary',
      `/api/vulnerabilities/${v.id}/findings`,
      `/api/vulnerabilities/${v.id}/intel`,
      `/api/assets/${asset.id}/vulnerabilities`,
      '/api/vulnerabilities/hosts',
      '/api/cve/CVE-2024-3400',
      '/api/admin/vulnerability-feeds',
    ];
    for (const url of [...reads, '/api/cve/search', '/api/cve/nope'])
      expect((await nobody.get(url)).status, url).toBe(401);
    // Somebody who reads everything and changes nothing reads all of these.
    for (const url of reads) expect((await reader.get(url)).status, url).toBe(200);

    // They are told what is wrong with a request first, and then that they may not.
    const NO = 'You do not have permission to do this';
    await refused(reader.post(`/api/vulnerabilities/${v.id}/findings`, { host: 5 }), 'host must be text', 'reader');
    await refused(reader.patch(`/api/vulnerability-findings/${host.id}`, {}), 'state is required', 'reader');
    await refused(reader.post(IMPORT, {}), 'csv is required', 'reader');
    await refused(reader.post(ASSET, { host: 5 }), 'host must be text', 'reader');
    await says(reader.post(`/api/vulnerabilities/${v.id}/findings`, { host: 'a' }), 403, NO);
    await says(reader.post(`/api/vulnerabilities/${v.id}/findings`, {}), 403, NO);
    await says(reader.patch(`/api/vulnerability-findings/${host.id}`, { state: 'fixed' }), 403, NO);
    await says(reader.del(`/api/vulnerability-findings/${host.id}`), 403, NO);
    await says(reader.post(IMPORT, { csv: csv() }), 403, NO);
    await says(reader.post(ASSET, { host: 'a.example' }), 403, NO);
    await says(reader.post('/api/admin/vulnerability-feeds/refresh', {}), 403, NO);
    // The same where there is no such record or host.
    await refused(admin.post('/api/vulnerabilities/none-such/findings', { host: 5 }), 'host must be text', 'unknown');
    await refused(admin.patch('/api/vulnerability-findings/none-such', {}), 'state is required', 'unknown');
    expect((await hostsOf(v.id)).map((h) => [h.host, h.state])).toEqual([['who.example', 'open']]);
  });

  it('describes these routes in the API reference from their schemas', async () => {
    const spec = (await admin.get('/api/openapi.json')).body;
    const at = (path: string, method = 'post') => spec.paths[path][method];
    const body = (path: string, method = 'post') => at(path, method).requestBody.content['application/json'].schema;
    const values = (property: { anyOf: { type: string; const?: string; format?: string }[] }) =>
      property.anyOf.map((x) => x.const ?? x.format ?? x.type);

    const host = body('/api/vulnerabilities/{id}/findings');
    expect(host.required).toBeUndefined();
    expect(Object.keys(host.properties)).toEqual(['host', 'ip', 'port', 'protocol', 'output', 'first_seen']);
    expect(values(host.properties.host)).toEqual(['string', 'null']);
    expect(values(host.properties.port)).toEqual(['string', 'integer', 'null']);
    expect(values(host.properties.first_seen)).toEqual(['date', 'date-time', 'null', '']);
    expect(host.properties.host.description).toMatch(/A host name or an IP address is needed/);
    expect(Object.keys(at('/api/vulnerabilities/{id}/findings').responses)).toEqual(['201']);
    const state = body('/api/vulnerability-findings/{id}', 'patch');
    expect(state.required).toEqual(['state']);
    expect(values(state.properties.state)).toEqual(['fixed', 'open']);
    expect(at('/api/vulnerability-findings/{id}', 'delete').requestBody).toBeUndefined();
    expect(at('/api/vulnerability-findings/{id}', 'delete').responses).toEqual({ 204: { description: 'Removed' } });
    const list = body('/api/vulnerabilities/import');
    expect(list.required).toEqual(['csv']);
    expect(Object.keys(list.properties)).toEqual(['csv', 'source', 'dryRun']);
    expect(values(list.properties.source)).toEqual(['pentest', 'manual', 'supplier', 'cert', 'null']);
    expect(values(list.properties.dryRun)).toEqual(['boolean', 'null']);
    expect(list.properties.csv.description).toMatch(/at most 2000/);
    const asset = body('/api/vulnerabilities/hosts/asset');
    expect(asset.required).toBeUndefined();
    expect(Object.keys(asset.properties)).toEqual(['host', 'ip', 'type', 'title']);
    expect(values(asset.properties.type)).toEqual(['hardware', 'infrastructure', 'application', 'service', 'null']);
    expect(at('/api/vulnerabilities/hosts/asset').responses[201].content['application/json'].schema).toEqual({
      $ref: '#/components/schemas/Record',
    });
    expect(at('/api/cve/search', 'get').parameters).toEqual([
      {
        name: 'q',
        in: 'query',
        required: true,
        description: 'A CVE ID, or words to search for: 3 to 120 characters',
        schema: { type: 'string' },
      },
    ]);
    expect(at('/api/admin/vulnerability-feeds/refresh').requestBody).toBeUndefined();

    // Every route keeps the line it had in the reference and its place, and says what its id is the id of.
    const RECORD = 'The id of the vulnerability record, or its reference such as VUL-0001';
    const HOST = 'The id of the host, as the hosts of a record list it';
    for (const [method, path, summary, id] of [
      [
        'get',
        '/api/vulnerabilities/summary',
        'Vulnerability figures: open by severity, past the deadline, known exploited, fixed in time over 90 days, hosts not in the asset register',
        null,
      ],
      [
        'get',
        '/api/vulnerabilities/{id}/findings',
        'The hosts of a vulnerability record, with the asset each is matched to',
        RECORD,
      ],
      [
        'post',
        '/api/vulnerabilities/{id}/findings',
        'Add a host to a vulnerability record (by hand, for example from a test)',
        RECORD,
      ],
      ['patch', '/api/vulnerability-findings/{id}', 'Mark a host entered by hand fixed or open again', HOST],
      ['delete', '/api/vulnerability-findings/{id}', 'Remove a host entered by hand', HOST],
      [
        'get',
        '/api/vulnerabilities/{id}/intel',
        'What the NVD, CISA KEV and EPSS say about the CVEs of a record',
        RECORD,
      ],
      [
        'get',
        '/api/assets/{id}/vulnerabilities',
        'The vulnerability records that affect an asset, and its open findings by severity',
        'The id of the asset, or its reference such as AST-0001',
      ],
      [
        'post',
        '/api/vulnerabilities/import',
        'Import findings from CSV (for example a penetration test): one line per finding and host. With dryRun true (the default) only a preview',
        null,
      ],
      ['get', '/api/vulnerabilities/hosts', 'Hosts with open findings that match no asset', null],
      ['post', '/api/vulnerabilities/hosts/asset', 'Create an asset for a host that is not in the register', null],
      [
        'get',
        '/api/cve/{id}',
        'One CVE from the catalogue, looked up in the NVD when switched on and older than 7 days',
        'A CVE ID such as CVE-2024-3400',
      ],
      [
        'get',
        '/api/admin/vulnerability-feeds',
        'Which public sources of CVE data are on, and when each was last reached',
        null,
      ],
      [
        'post',
        '/api/admin/vulnerability-feeds/refresh',
        'Fetch CISA KEV and EPSS now and look up CVEs of open records in the NVD',
        null,
      ],
    ] as const) {
      expect(at(path, method).summary, `${method} ${path}`).toBe(summary);
      expect(at(path, method).tags, `${method} ${path}`).toEqual([
        path.startsWith('/api/admin') ? 'Administration' : 'Assurance',
      ]);
      const params = at(path, method).parameters ?? [];
      expect(
        params.map((x: { description: string }) => x.description),
        `${method} ${path}`,
      ).toEqual(id ? [id] : []);
    }
    expect(at('/api/cve/search', 'get').summary).toBe(
      'Search the NVD by CVE ID or words (only when the source is switched on)',
    );
    expect(at('/api/cve/search', 'get').tags).toEqual(['Assurance']);
  });
});
