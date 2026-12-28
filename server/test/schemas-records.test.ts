import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { RELATIONS } from '../src/services/records.js';

// The records of a register, their history, comments, links and attachments, the notifications and the recycle bin
// say in their schema what they take. A value of the wrong kind is refused before anything is read or changed. What
// the register says about a record (its statuses, its fields, who may own it), it goes on saying in its own words.
describe('schemas of records', () => {
  let app: FastifyInstance;
  let admin: Client;
  let reader: { id: string; client: Client };
  let group: { id: string };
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
  const made = async (answer: Answer, status = 201) => {
    const res = await answer;
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    return res.body;
  };
  const task = (title: string, more: object = {}) => made(admin.post('/api/records/tasks', { title, ...more }));
  /** A call that sends no body at all, which the helpers never do. */
  const bare = (method: 'POST' | 'PATCH', url: string) => app.inject({ method, url, headers: session });
  /** The three tasks made for the lists, by their second word, in the order asked for. */
  const listed = async (query: string) => {
    const res = await admin.get(`/api/records/tasks?search=Zeta&${query}`);
    expect(res.status, `${query}: ${JSON.stringify(res.body)}`).toBe(200);
    return res.body.items.map((r: { title: string }) => r.title.slice(5)).join(' ');
  };
  const sorted = (query: string) => listed(`sort=title&order=asc&${query}`);

  beforeAll(async () => {
    ({ app, admin } = await setup());
    reader = await userWithRole(app, admin, 'Auditor', 'records.reader@test.example');
    group = (await admin.post('/api/admin/groups', { name: 'Records schema group' })).body;
    for (const [title, status, priority] of [
      ['Zeta Anchor', 'open', 'high'],
      ['Zeta Bolt', 'open', 'low'],
      ['Zeta Chain', 'done', 'high'],
    ]) {
      // Apart in time, so that the order by last change is the order they were made in.
      await new Promise((r) => setTimeout(r, 5));
      await task(title, { status, data: { priority } });
    }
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

  it('refuses a page of a list that is not said in whole numbers, and reads every other as before', async () => {
    for (const [query, error] of [
      ['limit=abc', 'limit must be a whole number'],
      // These two were answered with an error of the server.
      ['limit=2.5', 'limit must be a whole number'],
      ['offset=1.5', 'offset must be a whole number'],
      ['offset=abc', 'offset must be a whole number'],
    ]) {
      await refused(admin.get(`/api/records/tasks?${query}`), error, query);
      await refused(admin.get(`/api/records/tasks/export.csv?${query}`), error, query);
    }
    expect(await sorted('limit=2')).toBe('Anchor Bolt');
    expect(await sorted('limit=2&offset=1')).toBe('Bolt Chain');
    // A number out of the range counts as the nearest in it. Nothing or 0 is as good as left out.
    expect(await sorted('limit=-5')).toBe('Anchor');
    for (const query of ['limit=', 'limit=0', 'limit=5000', 'offset=', 'offset=-3', 'limit=&offset='])
      expect(await sorted(query), query).toBe('Anchor Bolt Chain');
    // Given twice, the last counts.
    expect(await sorted('limit=1&limit=2')).toBe('Anchor Bolt');
    // The export is of all the list would answer with, whatever the page.
    const csv = await admin.get('/api/records/tasks/export.csv?search=Zeta&limit=1');
    expect(csv.body.trim().split('\n')).toHaveLength(4);
  });

  it('keeps the filters by field of a list, and drops what it does not know', async () => {
    expect(await sorted('f.priority=high')).toBe('Anchor Chain');
    expect(await sorted('f.priority=high&open=1')).toBe('Anchor');
    expect(await sorted('f.priority=')).toBe('Anchor Bolt Chain');
    await refused(admin.get('/api/records/tasks?f.nope=1'), 'Unknown filter field "nope"', 'f.nope');
    await refused(admin.get('/api/records/tasks/export.csv?f.nope=1'), 'Unknown filter field "nope"', 'f.nope');
    const csv = await admin.get('/api/records/tasks/export.csv?search=Zeta&f.priority=low');
    expect(csv.body.trim().split('\n')).toHaveLength(2);

    expect(await sorted('open=true')).toBe('Anchor Bolt');
    for (const query of ['open=yes', 'open=0', 'open=', 'status=', 'owner=', 'status=done,open'])
      expect(await sorted(query), query).toBe('Anchor Bolt Chain');
    expect(await sorted('status=done')).toBe('Chain');
    expect(await sorted('owner=me')).toBe('');
    expect(await sorted('pageSize=1&another[]=2&unknown=x')).toBe('Anchor Bolt Chain');
    // `q` says the same as `search`, which counts where both are given.
    const byQ = await admin.get('/api/records/tasks?q=Zeta%20Bolt');
    expect(byQ.body.items.map((r: { title: string }) => r.title)).toEqual(['Zeta Bolt']);
    expect(await sorted('q=Bolt')).toBe('Anchor Bolt Chain');

    // An order other than `asc` is descending, a sort by something unknown is by the last change.
    expect(await listed('sort=title&order=up')).toBe('Chain Bolt Anchor');
    expect(await listed('sort=title&order=')).toBe('Chain Bolt Anchor');
    expect(await listed('sort=bogus')).toBe('Chain Bolt Anchor');
    expect(await listed('sort=&order=asc')).toBe('Anchor Bolt Chain');
  });

  it('refuses a new record of the wrong kind, and lets the register say the rest', async () => {
    const add = (body: unknown) => admin.post('/api/records/tasks', body);
    await each(add, [
      [{ title: 5 }, 'title must be text'],
      [{ title: ['Fix'] }, 'title must be text'],
      [{ title: 'Fix', status: 5 }, 'status must be text'],
      [{ title: 'Fix', status: ['open'] }, 'status must be text'],
      [{ title: 'Fix', owner_id: 5 }, 'owner_id must be text'],
      [{ title: 'Fix', owner_id: false }, 'owner_id must be text'],
      [{ title: 'Fix', restricted_to: 'x' }, 'restricted_to must be a list or false'],
      [{ title: 'Fix', restricted_to: true }, 'restricted_to must be a list or false'],
      [{ title: 'Fix', restricted_to: 0 }, 'restricted_to must be a list or false'],
      [{ title: 'Fix', restricted_to: [5] }, 'restricted_to[0] must be text'],
      [{ title: 'Fix', data: 'x' }, 'data must be an object'],
      [{ title: 'Fix', data: [] }, 'data must be an object'],
      [[], 'The body of the request must be a JSON object'],
      [['Fix'], 'The body of the request must be a JSON object'],
      // From here on in the words of the register, as before.
      [{}, 'title is required'],
      [{ title: null }, 'title is required'],
      [{ title: '   ' }, 'title is required'],
      [{ title: 'x'.repeat(301) }, 'title is too long'],
      [{ title: 'Fix', status: 'bogus' }, 'status must be one of open, in_progress, done, cancelled'],
      [{ title: 'Fix', owner_id: 'nobody' }, 'owner_id: unknown user'],
      [{ title: 'Fix', restricted_to: ['nope'] }, 'restricted_to: unknown group'],
    ]);
    const field = await add({ title: 'Fix', data: { priority: 'bogus', description: { a: 1 } } });
    expect(field.status).toBe(400);
    expect(field.body.error).toBe('Validation failed');
    expect(field.body.details).toEqual([
      'description: must be text',
      'priority: must be one of low, medium, high, critical',
    ]);

    // Nothing, said in one of the ways a page or a script says it.
    for (const more of [
      { status: null },
      { status: '' },
      { owner_id: null },
      { owner_id: '' },
      { restricted_to: null },
      { restricted_to: false },
      { data: null },
      // What a new record does not take is dropped, not refused.
      { base_version: 'abc', extra: { deep: [1, 2] } },
    ]) {
      const rec = await task('Fix', more);
      expect([rec.status, rec.owner_id, rec.restricted_to], JSON.stringify(more)).toEqual(['open', null, null]);
      expect(rec).not.toHaveProperty('extra');
    }
    const kept = await task(' Fix the door ', {
      status: 'in_progress',
      owner_id: reader.id,
      restricted_to: [group.id],
      // A field the register does not have is dropped by the register, not by the schema of the route.
      data: { priority: 'high', description: 'It squeaks', nope: 1 },
    });
    expect(kept).toMatchObject({
      title: 'Fix the door',
      status: 'in_progress',
      owner_id: reader.id,
      restricted_to: [group.id],
      data: { priority: 'high', description: 'It squeaks' },
    });
    expect(kept.data).not.toHaveProperty('nope');
    expect((await task('For nobody else', { restricted_to: [] })).restricted_to).toEqual([]);
  });

  it('checks the version a change started from, as a number or as text', async () => {
    const rec = await task('Versioned', { data: { description: 'One' } });
    const change = (body: unknown) => admin.patch(`/api/records/tasks/${rec.id}`, body);
    await each(change, [
      // These two were read as version 1.
      [{ base_version: true }, 'base_version must be a number or text'],
      [{ base_version: [1] }, 'base_version must be a number or text'],
      [{ base_version: {} }, 'base_version must be a number or text'],
      [{ base_version: 'abc' }, 'base_version must be a whole number'],
      [{ base_version: 1.5 }, 'base_version must be a whole number'],
      [{ base_version: '1.5' }, 'base_version must be a whole number'],
      [{ title: 5 }, 'title must be text'],
      [{ status: 5 }, 'status must be text'],
      [{ owner_id: 0 }, 'owner_id must be text'],
      [{ restricted_to: 'x' }, 'restricted_to must be a list or false'],
      [{ data: 'x' }, 'data must be an object'],
      [[], 'The body of the request must be a JSON object'],
      // In the words of the register.
      [{ title: null }, 'title is required'],
      [{ title: '' }, 'title is required'],
      [{ status: null }, 'status must be one of open, in_progress, done, cancelled'],
      [{ owner_id: 'nobody' }, 'owner_id: unknown user'],
      [{ data: null }, 'data must be an object'],
    ]);

    const read = (await admin.get(`/api/records/tasks/${rec.ref}`)).body;
    expect(read.version).toBeTypeOf('number');
    const first = await made(change({ data: { description: 'Two' }, base_version: read.version }), 200);
    const second = await made(change({ data: { description: 'Three' }, base_version: String(first.version) }), 200);
    expect(second.data.description).toBe('Three');
    const stale = await change({ data: { description: 'Four' }, base_version: read.version });
    expect(stale.status).toBe(409);
    expect(stale.body.details.fields.map((f: { key: string }) => f.key)).toEqual(['description']);
    // Without a version, a change is never refused for what happened in the meantime.
    for (const base_version of [null, '', undefined])
      await made(change({ data: { description: 'Five' }, base_version }), 200);
    // The title is cut to its length and around its ends, as before.
    const cut = await made(change({ title: ` ${'y'.repeat(400)} `, owner_id: '', restricted_to: false }), 200);
    expect(cut.title).toBe('y'.repeat(300));

    // Without any body nothing changes, and nothing is wrong.
    const none = await bare('PATCH', `/api/records/tasks/${rec.id}`);
    expect(none.statusCode).toBe(200);
    expect(none.json().data.description).toBe('Five');
  });

  it('takes the number of a history entry, and the fields to bring back as a list', async () => {
    const rec = await task('Remembered', { data: { description: 'First', priority: 'low' } });
    await made(admin.patch(`/api/records/tasks/${rec.id}`, { data: { description: 'Second', priority: 'high' } }), 200);
    const history = await made(admin.get(`/api/records/tasks/${rec.id}/activity`), 200);
    const { seq } = history.at(-1);
    const at = `/api/records/tasks/${rec.id}/versions`;
    for (const [bad, error] of [
      ['abc', 'seq must be a whole number'],
      ['1.5', 'seq must be a whole number'],
      ['0', 'seq must be at least 1'],
      ['-1', 'seq must be at least 1'],
    ]) {
      await refused(admin.get(`${at}/${bad}`), error, bad);
      await refused(admin.post(`${at}/${bad}/restore`, {}), error, bad);
    }
    const then = await made(admin.get(`${at}/${seq}`), 200);
    expect(then.fields.map((f: { key: string }) => f.key).sort()).toEqual(['description', 'priority']);
    expect((await admin.get(`${at}/99999999`)).status).toBe(404);

    const restore = (body: unknown) => admin.post(`${at}/${seq}/restore`, body);
    await each(restore, [
      [{ fields: 'description' }, 'fields must be a list'],
      [{ fields: null }, 'fields must be a list'],
      [{ fields: {} }, 'fields must be a list'],
      [{ fields: [5] }, 'fields[0] must be text'],
      [{ fields: [] }, 'Nothing of this version can be restored'],
      [{ fields: ['nope'] }, 'Nothing of this version can be restored'],
    ]);
    const one = await made(restore({ fields: ['description'] }), 200);
    expect(one.data).toMatchObject({ description: 'First', priority: 'high' });
    // Without a body: all that can be brought back.
    const all = await bare('POST', `${at}/${seq}/restore`);
    expect(all.statusCode).toBe(200);
    expect(all.json().data).toMatchObject({ description: 'First', priority: 'low' });
  });

  it('refuses a comment that is no text, and a link that does not name two records', async () => {
    const a = await task('Linked from');
    const b = await task('Linked to');
    const comment = (body: unknown) => admin.post(`/api/records/tasks/${a.id}/comments`, body);
    await each(comment, [
      [{ body: 5 }, 'body must be text'],
      [{ body: null }, 'body must be text'],
      [{ body: ['x'] }, 'body must be text'],
      [{}, 'body is required'],
      [{ body: '' }, 'body is required'],
      [{ body: '   ' }, 'body is required'],
      [[], 'The body of the request must be a JSON object'],
    ]);
    expect((await made(comment({ body: ' Looks fine ' }))).body).toBe('Looks fine');
    // A long comment is cut, not refused, as before.
    expect((await made(comment({ body: 'x'.repeat(20_050) }))).body).toHaveLength(20_000);

    const link = (body: unknown) => admin.post('/api/links', body);
    await each(link, [
      [{}, 'a is required'],
      [{ b: b.id }, 'a is required'],
      [{ a: a.id }, 'b is required'],
      [{ a: 5, b: b.id }, 'a must be text'],
      [{ a: a.id, b: null }, 'b must be text'],
      [{ a: a.id, b: b.id, relation: 5 }, 'relation must be text'],
      // These two made a link of the relation `related`.
      [{ a: a.id, b: b.id, relation: false }, 'relation must be text'],
      [{ a: a.id, b: b.id, relation: 0 }, 'relation must be text'],
      [[], 'The body of the request must be a JSON object'],
      // In the words of the service.
      [{ a: a.id, b: b.id, relation: 'bogus' }, `relation must be one of ${RELATIONS.join(', ')}`],
      [{ a: a.id, b: a.id }, 'A record cannot be linked to itself'],
    ]);
    expect((await link({ a: 'nothing', b: b.id })).status).toBe(404);
    for (const relation of [undefined, null, '']) {
      const made_ = await made(link({ a: a.ref, b: b.id, relation }));
      expect(made_.relation, JSON.stringify(relation)).toBe('related');
      await made(admin.del(`/api/links/${made_.id}`), 200);
    }
    expect((await made(link({ a: a.id, b: b.ref, relation: 'depends_on' }))).relation).toBe('depends_on');
    expect((await admin.del('/api/links/nothing')).status).toBe(404);
  });

  it('marks notifications as read by a list of ids, or all of them', async () => {
    const read = (body: unknown) => admin.post('/api/notifications/read', body);
    await each(read, [
      [{ ids: 'x' }, 'ids must be a list'],
      [{ ids: null }, 'ids must be a list'],
      [{ ids: {} }, 'ids must be a list'],
      [{ ids: [5] }, 'ids[0] must be text'],
      [{ ids: [null] }, 'ids[0] must be text'],
      [[], 'The body of the request must be a JSON object'],
    ]);
    for (const body of [{}, { ids: [] }, { ids: ['nothing'] }])
      expect(Object.keys(await made(read(body), 200)).sort()).toEqual(['items', 'unread']);
    const none = await bare('POST', '/api/notifications/read');
    expect(none.statusCode).toBe(200);
    expect(Object.keys(none.json()).sort()).toEqual(['items', 'unread']);
  });

  it('puts a deleted record back, with the empty body the page sends or with none', async () => {
    const rec = await task('Thrown away');
    for (const back of [
      () => admin.post(`/api/recycle-bin/${rec.id}/restore`, {}),
      async () => {
        const res = await bare('POST', `/api/recycle-bin/${rec.id}/restore`);
        return { status: res.statusCode, body: res.json() };
      },
    ]) {
      await made(admin.del(`/api/records/tasks/${rec.id}`), 200);
      expect((await admin.get(`/api/records/tasks/${rec.id}`)).status).toBe(404);
      expect((await made(back(), 200)).title).toBe('Thrown away');
      expect((await admin.get(`/api/records/tasks/${rec.id}`)).status).toBe(200);
    }
    expect((await admin.post('/api/recycle-bin/nothing/restore', {})).status).toBe(404);
    expect((await admin.del('/api/recycle-bin/nothing')).status).toBe(404);
  });

  it('takes a file as a form and not as JSON', async () => {
    const rec = await task('With a file');
    const boundary = 'xBOUNDARYx';
    const payload = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="note.txt"\r\nContent-Type: text/plain\r\n\r\nkept\r\n--${boundary}--\r\n`;
    const up = await app.inject({
      method: 'POST',
      url: `/api/records/tasks/${rec.ref}/attachments`,
      payload,
      headers: { ...session, 'content-type': `multipart/form-data; boundary=${boundary}` },
    });
    expect(up.statusCode, up.body).toBe(201);
    const { id } = up.json();
    expect((await admin.get(`/api/attachments/${id}`)).body).toBe('kept');

    const json = await admin.post(`/api/records/tasks/${rec.id}/attachments`, { file: 'kept' });
    expect([json.status, json.body]).toEqual([406, { error: 'the request is not multipart' }]);
    expect((await bare('POST', `/api/records/tasks/${rec.id}/attachments`)).statusCode).toBe(406);
    expect((await bare('POST', '/api/records/tasks/nothing/attachments')).statusCode).toBe(404);

    await made(admin.del(`/api/attachments/${id}`), 200);
    expect((await admin.get(`/api/attachments/${id}`)).status).toBe(404);
  });

  it('searches for a word of two characters or more, and finds nothing for less', async () => {
    for (const query of ['', '?q=', '?q=Z', '?q=%20Z%20', '?search=Zeta', '?q[]=Zeta'])
      expect((await made(admin.get(`/api/search${query}`), 200)) as unknown[], query).toEqual([]);
    const found = await made(admin.get('/api/search?q=%20Zeta%20Anch%20'), 200);
    expect(found.map((r: { title: string }) => r.title)).toEqual(['Zeta Anchor']);
  });

  it('answers who is not signed in first, then what is wrong with the request, then who may', async () => {
    const rec = await task('Guarded');
    const nobody = client(app);
    for (const answer of [
      nobody.get('/api/records/tasks?limit=abc'),
      nobody.get('/api/records/tasks/export.csv?limit=abc'),
      nobody.post('/api/records/tasks', { title: 5 }),
      nobody.patch(`/api/records/tasks/${rec.id}`, { title: 5 }),
      nobody.get(`/api/records/tasks/${rec.id}/versions/abc`),
      nobody.post(`/api/records/tasks/${rec.id}/comments`, {}),
      nobody.post('/api/links', {}),
      nobody.post('/api/notifications/read', { ids: 'x' }),
      nobody.get('/api/search?q=Zeta'),
      nobody.del('/api/attachments/nothing'),
      // This one said that there is no such file, to anybody.
      nobody.get('/api/attachments/nothing'),
    ]) {
      const res = await answer;
      expect([res.status, res.body]).toEqual([401, { error: 'Authentication required' }]);
    }

    // Somebody who may read and not write.
    const { client: reads } = reader;
    await refused(reads.post('/api/records/assets', { title: 5 }), 'title must be text', 'create');
    expect((await reads.post('/api/records/assets', { title: 'Mine' })).status).toBe(403);
    await refused(reads.patch(`/api/records/tasks/${rec.id}`, { title: 5 }), 'title must be text', 'change');
    expect((await reads.patch(`/api/records/tasks/${rec.id}`, { title: 'Mine' })).status).toBe(403);
    await refused(
      reads.post(`/api/records/tasks/${rec.id}/versions/1/restore`, { fields: 'x' }),
      'fields must be a list',
      'restore',
    );
    expect((await reads.post(`/api/records/tasks/${rec.id}/versions/1/restore`, {})).status).toBe(403);
    await refused(reads.get('/api/records/tasks?limit=abc'), 'limit must be a whole number', 'list');
    expect((await reads.get('/api/records/tasks?limit=1')).status).toBe(200);

    // A register or a record that is not there.
    await refused(admin.post('/api/records/nope', { title: 5 }), 'title must be text', 'register');
    expect((await admin.post('/api/records/nope', { title: 'Fine' })).body).toEqual({ error: 'Unknown module "nope"' });
    await refused(admin.get('/api/records/nope?limit=abc'), 'limit must be a whole number', 'register');
    expect((await admin.get('/api/records/nope')).status).toBe(404);
    await refused(admin.patch('/api/records/tasks/nothing', { title: 5 }), 'title must be text', 'record');
    expect((await admin.patch('/api/records/tasks/nothing', { title: 'Fine' })).status).toBe(404);
    await refused(admin.post('/api/records/tasks/nothing/comments', { body: 5 }), 'body must be text', 'record');
    expect((await admin.post('/api/records/tasks/nothing/comments', { body: 'Fine' })).status).toBe(404);
  });

  it('shows in the API reference what a list takes, which registers there are and how a file is sent', async () => {
    const spec = (await admin.get('/api/openapi.json')).body;
    const list = spec.paths['/api/records/{module}'].get;
    const named = Object.fromEntries(list.parameters.map((p: { name: string }) => [p.name, p]));
    expect(Object.keys(named)).toEqual([
      'module',
      'search',
      'q',
      'status',
      'open',
      'owner',
      'sort',
      'order',
      'limit',
      'offset',
      'f.<field>',
    ]);
    // The registers are known only while the server runs: the reference lists them, the schema of the route cannot.
    expect(named.module.schema.enum).toEqual(expect.arrayContaining(['risks', 'tasks', 'controls']));
    expect(spec.paths['/api/records/{module}/{id}/check'].get.parameters[0].schema.enum).toEqual(
      named.module.schema.enum,
    );
    expect(named['f.<field>']).toEqual({
      name: 'f.<field>',
      in: 'query',
      required: false,
      description: 'Filter by a field value, for example `f.severity=high`. Empty: no filter',
      schema: { type: 'string' },
    });
    expect(list.responses[200].content['application/json'].schema.properties.items.items).toEqual({
      $ref: '#/components/schemas/Record',
    });
    expect(spec.paths['/api/records/{module}/export.csv'].get.responses[200].content).toEqual({ 'text/csv': {} });

    const body = (method: string, path: string) =>
      Object.keys(spec.paths[path][method].requestBody.content['application/json'].schema.properties);
    expect(body('post', '/api/records/{module}')).toEqual(['title', 'status', 'owner_id', 'restricted_to', 'data']);
    expect(body('patch', '/api/records/{module}/{id}')).toEqual([
      'title',
      'status',
      'owner_id',
      'restricted_to',
      'data',
      'base_version',
    ]);
    expect(spec.paths['/api/records/{module}/{id}'].get.responses[200].content['application/json'].schema).toEqual({
      $ref: '#/components/schemas/Record',
    });
    // A file is not JSON: the route names no body, and says what it takes instead.
    expect(spec.paths['/api/records/{module}/{id}/attachments'].post.requestBody).toEqual({
      content: {
        'multipart/form-data': {
          schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
        },
      },
    });
    expect(spec.paths['/api/search'].get.parameters).toEqual([
      expect.objectContaining({ name: 'q', in: 'query', required: false }),
    ]);
    expect(Object.keys(spec.paths['/api/meta'].get.responses)).toEqual(['200', '304']);
    expect(spec.paths['/api/links'].post.tags).toEqual(['Links']);
    expect(spec.paths['/api/notifications/read'].post.tags).toEqual(['Records']);
  });
});
