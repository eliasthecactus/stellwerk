import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { one } from '../src/db.js';
import { setTestCompletion } from '../src/services/ai.js';

// The references to other systems, the searches, the assistant and the tests of the connections say in their schema
// what they take. A value of the wrong kind was passed over in silence: a reference was kept without the address it
// was given, the assistant was asked without the instruction. And a call that said nothing at all took the mark off
// the document a policy is kept in. Now these are refused. What a source holds, what a reference needs and what the
// assistant can work on, the services go on saying in their own words.
describe('schemas of the integrations', () => {
  let app: FastifyInstance;
  let admin: Client;
  let reader: Client;
  let session: Record<string, string>;
  let d3: http.Server;
  let asked: string[] = [];
  let n = 0;
  let x = 0;
  let calls = 0;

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
  /**
   * A call with the body as it is given, or with none at all, which the helpers never send. Each comes from an
   * address of its own: the assistant takes 30 calls a minute from one address, and this file makes more.
   */
  const bare = async (method: 'POST' | 'PUT' | 'DELETE', url: string, payload?: string) => {
    const res = await app.inject({
      method,
      url,
      remoteAddress: `10.20.${calls >> 8}.${calls++ & 255}`,
      headers: { ...session, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(payload === undefined ? {} : { payload }),
    });
    return { status: res.statusCode, body: JSON.parse(res.body) };
  };
  const OBJECT = 'The body of the request must be a JSON object';
  const NOT_OBJECTS = ['[]', '"x"', '5'];
  const WRONG = [5, 0, true, false, [], ['a'], {}, { a: 1 }];
  const wrong = (property: string, message: string, more: Record<string, unknown> = {}): [unknown, string][] =>
    WRONG.map((value) => [{ ...more, [property]: value }, message]);

  const make = async (module: string, data: Record<string, unknown> = {}) =>
    (await done(admin.post(`/api/records/${module}`, { title: `Schema ${module} ${++n}`, data }), 201)) as Made;
  const referencesOf = (r: Made, module = 'risks') => `/api/records/${module}/${r.id}/references`;
  /** A reference as a search result gives it: the id and the title come with it, nothing is fetched. */
  const given = (more: Record<string, unknown> = {}) => ({
    source: 'd3',
    kind: 'document',
    external_id: `S${++x}`,
    title: `Given ${x}`,
    ...more,
  });
  const fetched = (lookup: string) => ({ source: 'd3', kind: 'document', lookup });
  const roleOf = (id: string) => one<{ role: string | null }>('SELECT role FROM external_refs WHERE id = ?', id)!.role;
  const tested = () => one<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'integration.tested'")!.n;
  /** The assistant, asked by the administrator. The stand-in for the model answers with what it was asked. */
  const ASSIST = '/api/ai/assist';
  const assist = (body: unknown) => bare('POST', ASSIST, JSON.stringify(body));
  const ACTION =
    'action must be one of rewrite, expand, shorten, proofread, formal, simplify, translate_de, translate_en, draft, custom';
  const TEST = '/api/admin/settings/test-integration';
  const ROLE = 'role must be source or null';

  beforeAll(async () => {
    ({ app, admin } = await setup());
    reader = (await userWithRole(app, admin, 'Auditor', 'integrations.reader@test.example')).client;
    const signIn = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@test.example', password: 'correct-horse-battery' },
    });
    session = { cookie: `sw_session=${signIn.cookies[0].value}`, 'x-requested-with': 'test' };

    // d.3 is played by a server on this machine: one repository, one document that a search for "policy" finds, and
    // every document id but D999.
    const document = (id: string, caption: string) => ({
      id,
      sourceProperties: [
        { key: 'property_caption', value: caption },
        { key: 'property_filename', value: 'file.pdf' },
      ],
      sourceCategories: ['POL'],
    });
    d3 = http.createServer((req, res) => {
      const url = new URL(req.url!, 'http://d3');
      const json = (status: number, data: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(data));
      };
      const found = /^\/dms\/r\/[^/]+\/o2m\/(D\d+)$/.exec(url.pathname);
      if (url.pathname === '/dms/r') return json(200, { repositories: [{ id: 'repo-1', name: 'Main' }] });
      if (url.pathname === '/dms/r/repo-1/srm')
        return json(200, {
          page: 1,
          items: url.searchParams.get('fulltext') === 'policy' ? [document('D000000123', 'Security policy')] : [],
        });
      if (found && found[1] !== 'D999') return json(200, document(found[1], `Document ${found[1]}`));
      return json(404, {});
    });
    await new Promise<void>((r) => d3.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(d3.address() as AddressInfo).port}`;
    setTestCompletion(async (_system, user) => {
      asked.push(user);
      return user;
    });
    await done(
      admin.put('/api/admin/settings', {
        ai: { provider: 'litellm', baseUrl: `${base}/v1`, model: 'schema-model' },
        integrations: { d3: { enabled: true, baseUrl: `${base}/`, apiKey: 'schema-key' } },
      }),
    );
  });
  afterAll(async () => {
    setTestCompletion(null);
    await shutdown(app);
    await new Promise((r) => d3.close(r));
  });

  it('keeps no reference whose source, kind, id, title, address or details are of the wrong kind', async () => {
    const risk = await make('risks', { likelihood: 4, impact: 5 });
    const url = referencesOf(risk);
    const add = (body: unknown) => admin.post(url, body as object);
    await each(add, [
      ...wrong('source', 'source must be text', given()),
      ...wrong('kind', 'kind must be text', given()),
      [given({ source: null }), 'source must be text'],
      [given({ kind: null }), 'kind must be text'],
      [{ kind: 'document', lookup: 'D000000001' }, 'source is required'],
      [{ source: 'd3', lookup: 'D000000001' }, 'kind is required'],
      [{}, 'source is required'],
      [{ more: 1 }, 'source is required'],
      ...wrong('external_id', 'external_id must be text', given()),
      ...wrong('title', 'title must be text', given()),
      // These three were passed over where the rest was fine: the reference was kept without them.
      ...wrong('lookup', 'lookup must be text', given()),
      ...wrong('lookup', 'lookup must be text', { source: 'd3', kind: 'document' }),
      ...wrong('url', 'url must be text', given()),
    ]);
    // A list was taken for details, by its positions: {"0": "a", "1": "b"}.
    for (const meta of [5, 0, true, false, [], ['a', 'b'], '', 'x'])
      await refused(add(given({ meta })), 'meta must be an object', meta);
    await refused(bare('POST', url), 'source is required', 'no body');
    for (const raw of NOT_OBJECTS) await refused(bare('POST', url, raw), OBJECT, raw);
    expect(await done(admin.get(url))).toEqual([]);
  });

  it('marks and unmarks the source of a policy only when told which', async () => {
    const policy = await make('policies');
    const ref = await done(admin.post(referencesOf(policy, 'policies'), fetched('D000000789')), 201);
    const url = `/api/references/${ref.id}/role`;
    const mark = (body: unknown) => admin.put(url, body as object);
    expect((await done(mark({ role: 'source' }))).role).toBe('source');

    // A call that said nothing took the mark away, and so did a body that was no object.
    await refused(mark({}), 'role is required', {});
    await refused(mark({ more: 1, source: 'd3' }), 'role is required', 'other properties');
    await refused(bare('PUT', url), 'role is required', 'no body');
    for (const raw of NOT_OBJECTS) await refused(bare('PUT', url, raw), OBJECT, raw);
    for (const role of [...WRONG, '', 'owner', 'SOURCE', ' source ']) await refused(mark({ role }), ROLE, role);
    expect(roleOf(ref.id)).toBe('source');

    expect((await done(mark({ role: null }))).role).toBeNull();
    expect(roleOf(ref.id)).toBeNull();
  });

  it('hands the assistant nothing of the wrong kind', async () => {
    const risk = await make('risks', { likelihood: 4, impact: 5 });
    const fine = { action: 'shorten', text: 'T' };
    const ofRisk = { ...fine, module: 'risks', field: 'description', recordId: risk.id };
    asked = [];
    await each(assist, [
      ...wrong('action', ACTION, { text: 'T' }),
      [{ action: null, text: 'T' }, ACTION],
      [{ action: '', text: 'T' }, ACTION],
      [{ action: 'nonsense', text: 'T' }, ACTION],
      [{ action: 'SHORTEN', text: 'T' }, ACTION],
      [{ text: 'T' }, 'action is required'],
      [{}, 'action is required'],
      ...wrong('text', 'text must be text', { action: 'shorten' }),
      [{ action: 'shorten', text: null }, 'text must be text'],
      // What follows was passed over: the model was asked without it.
      ...wrong('instruction', 'instruction must be text', fine),
      ...wrong('instruction', 'instruction must be text', { action: 'custom', text: 'T' }),
      ...wrong('fieldLabel', 'fieldLabel must be text', fine),
      ...wrong('module', 'module must be text', fine),
      ...wrong('field', 'field must be text', { ...fine, module: 'risks' }),
      ...wrong('recordId', 'recordId must be text', { ...fine, module: 'risks' }),
    ]);
    for (const draft of [5, 0, true, false, [], ['a'], '', 'x'])
      await refused(assist({ ...ofRisk, draft }), 'draft must be an object', draft);
    await each(
      (draft) => assist({ ...ofRisk, draft }),
      [
        // A number, a list or an object was written into the context as the title or the status.
        ...wrong('title', 'draft.title must be text'),
        ...wrong('status', 'draft.status must be text'),
        ...[5, 0, true, false, [], ['a'], '', 'x'].map((data): [unknown, string] => [
          { data },
          'draft.data must be an object',
        ]),
      ],
    );
    await refused(bare('POST', ASSIST), 'action is required', 'no body');
    for (const raw of NOT_OBJECTS) await refused(bare('POST', ASSIST, raw), OBJECT, raw);
    // The model was asked nothing.
    expect(asked).toEqual([]);
  });

  it('tests a connection only when told which', async () => {
    const before = tested();
    await each(
      (body) => admin.post(TEST, body),
      [
        ...wrong('source', 'source must be one of d3, topdesk, m365, tenable'),
        [{ source: null }, 'source must be one of d3, topdesk, m365, tenable'],
        [{ source: '' }, 'source must be one of d3, topdesk, m365, tenable'],
        [{ source: 'nope' }, 'source must be one of d3, topdesk, m365, tenable'],
        [{ source: 'D3' }, 'source must be one of d3, topdesk, m365, tenable'],
        [{}, 'source is required'],
        [{ more: 1 }, 'source is required'],
      ],
    );
    await refused(bare('POST', TEST), 'source is required', 'no body');
    for (const raw of NOT_OBJECTS) await refused(bare('POST', TEST, raw), OBJECT, raw);
    expect(tested()).toBe(before);
  });

  it('goes on saying in the words of the services what a search, a reference, a mark and a text need', async () => {
    const risk = await make('risks', { likelihood: 4, impact: 5 });
    const url = referencesOf(risk);
    const search = (source: string, query: string) => admin.get(`/api/integrations/${source}/search${query}`);

    // Which system, the route says, in the words the service had. What a system holds, the service says.
    const SOURCE = 'source must be one of d3, topdesk, tenable';
    for (const source of ['nope', 'D3', 'm365'])
      await refused(search(source, '?kind=document&q=policy'), SOURCE, source);
    for (const query of ['?q=policy', '', '?q=policy&more=1'])
      await refused(search('d3', query), 'kind is required', query);
    for (const kind of ['', 'nope', 'asset', 'DOCUMENT'])
      await refused(search('d3', `?kind=${kind}&q=policy`), 'kind must be one of document for d3', kind);
    await refused(
      search('topdesk', '?kind=document&q=x'),
      'kind must be one of asset, incident for topdesk',
      'topdesk',
    );
    await refused(search('d3', `?kind=document&q=${'x'.repeat(201)}`), 'The search text is too long', '201 characters');
    await says(search('topdesk', '?kind=asset&q=SRV'), 409, 'The TOPdesk connection is not set up');
    await says(search('tenable', '?kind=vulnerability&q=openssh'), 409, 'The Tenable connection is not set up');

    const add = (body: object) => admin.post(url, body);
    for (const source of ['', 'nope', 'D3', ' d3 ']) await refused(add(given({ source })), SOURCE, source);
    for (const kind of ['', 'nope', 'asset'])
      await refused(add(given({ kind })), 'kind must be one of document for d3', kind);
    for (const external_id of ['', '   ', 'e'.repeat(201)])
      await refused(add(given({ external_id })), 'external_id is required', external_id.length);
    await refused(add({ source: 'd3', kind: 'document', title: 'Without an id' }), 'external_id is required', 'no id');
    for (const title of ['', '   ', 't'.repeat(301)])
      await refused(add(given({ title })), 'title is required', title.length);
    for (const address of ['ftp://x.example', 'x.example', `https://x.example/${'u'.repeat(1000)}`])
      await refused(add(given({ url: address })), 'url must be an http or https address', address.length);
    await refused(add(fetched('D'.repeat(501))), 'lookup is too long', '501 characters');
    await refused(add(fetched('no id!')), 'That does not look like a d.3 document id or link', 'no id');
    await says(add(fetched('D999')), 404, 'd.3 has no such document');
    const twice = given();
    await done(add(twice), 201);
    await says(add(twice), 409, 'This reference already exists on the record');
    await says(admin.post('/api/records/risks/none-such/references', given()), 404, 'Record not found');
    await says(admin.post(`/api/records/assets/${risk.id}/references`, given()), 404, 'Record not found');

    const onRisk = (await done(admin.get(url)))[0];
    const role = (id: string, value: unknown) => admin.put(`/api/references/${id}/role`, { role: value });
    await refused(role(onRisk.id, 'source'), 'Only a policy has a source document', 'a risk');
    expect((await done(role(onRisk.id, null))).role).toBeNull();
    await says(role('none-such', 'source'), 404, 'Reference not found');
    await says(admin.del('/api/references/none-such'), 404, 'Reference not found');

    await each(assist, [
      [{ action: 'custom', text: 'T' }, 'instruction is required for a custom request'],
      [{ action: 'custom', text: 'T', instruction: '   ' }, 'instruction is required for a custom request'],
      [{ action: 'custom', text: 'T', instruction: null }, 'instruction is required for a custom request'],
      [{ action: 'shorten' }, 'There is no text to work on'],
      [{ action: 'shorten', text: '   ' }, 'There is no text to work on'],
      [{ action: 'shorten', text: 't'.repeat(20_001) }, 'The text is too long (20,000 characters at most)'],
    ]);
    await says(assist({ action: 'shorten', text: 'T', module: 'nope' }), 404, 'Unknown module "nope"');
    await says(
      assist({ action: 'shorten', text: 'T', module: 'risks', recordId: 'none-such' }),
      404,
      'Record not found',
    );

    await says(admin.post(TEST, { source: 'topdesk' }), 409, 'The TOPdesk connection is not set up');
    await says(admin.post(TEST, { source: 'm365' }), 409, 'The Microsoft 365 connection is not set up');
    await says(admin.post(TEST, { source: 'tenable' }), 409, 'The Tenable connection is not set up');
  });

  it('takes what the pages send, and null or nothing where a part may be left out', async () => {
    const risk = await make('risks', { description: 'Long description', likelihood: 4, impact: 5 });
    const policy = await make('policies');
    const url = referencesOf(risk);

    const status = await done(admin.get('/api/integrations'));
    expect(Object.keys(status).sort()).toEqual(['ai', 'd3', 'm365', 'tenable', 'topdesk']);
    expect([status.ai.enabled, status.d3.enabled, status.topdesk.enabled]).toEqual([true, true, false]);

    // The search of the dialog, and the result as the dialog sends it back.
    const SEARCH = '/api/integrations/d3/search';
    const { items } = await done(admin.get(`${SEARCH}?kind=document&q=policy`));
    expect(items.map((i: any) => [i.source, i.kind, i.external_id, i.title])).toEqual([
      ['d3', 'document', 'D000000123', 'Security policy'],
    ]);
    // Words may be left out or too few: then nothing is found. What the route does not name is passed over.
    for (const query of ['?kind=document', '?kind=document&q=', '?kind=document&q=p', '?kind=document&q=nothing'])
      expect(await done(admin.get(`${SEARCH}${query}`)), query).toEqual({ items: [] });
    expect((await done(admin.get(`${SEARCH}?kind=document&q=policy&limit=1&more=x`))).items).toHaveLength(1);
    const added = await done(admin.post(url, items[0]), 201);
    expect(added).toMatchObject({ source: 'd3', external_id: 'D000000123', title: 'Security policy', role: null });
    expect(added.meta).toEqual({ category: 'POL', filename: 'file.pdf' });

    // People, as a field that names people asks for them.
    const PEOPLE = '/api/people/search';
    const people = await done(admin.get(`${PEOPLE}?q=integrations.re`));
    expect(people.items.map((p: any) => [p.email, p.source])).toEqual([['integrations.reader@test.example', 'user']]);
    for (const query of ['', '?q=', '?q=i', '?x=integrations', '?q=nobody-such'])
      expect(await done(admin.get(`${PEOPLE}${query}`)), query).toEqual({ items: [], note: null });
    expect((await done(admin.get(`${PEOPLE}?q=integrations.re&more=1`))).items).toHaveLength(1);

    // By what somebody typed: the object is fetched, and what else the body says does not count.
    const byId = await done(admin.post(url, fetched('  D000000456  ')), 201);
    expect([byId.external_id, byId.title]).toEqual(['D000000456', 'Document D000000456']);
    const both = await done(admin.post(url, given({ lookup: 'D000000457', title: 'Mine' })), 201);
    expect([both.external_id, both.title]).toEqual(['D000000457', 'Document D000000457']);
    // Null says the same as leaving a part out, empty text too.
    const bare1 = await done(admin.post(url, given({ lookup: null, url: null, meta: null })), 201);
    expect([bare1.url, bare1.meta]).toEqual(['', {}]);
    const bare2 = await done(admin.post(url, given({ lookup: '', url: '', meta: {} })), 201);
    expect([bare2.url, bare2.meta]).toEqual(['', {}]);
    // Of the details, the short texts are kept. What the route does not name is passed over: no mark, no other record.
    const more = given({ url: 'https://ok.example/x', meta: { a: 'b', n: 5, o: {}, e: '' }, role: 'source', id: 'x' });
    const kept = await done(admin.post(url, { ...more, record_id: policy.id, gone_at: '2026-01-01' }), 201);
    expect(kept).toMatchObject({ url: 'https://ok.example/x', meta: { a: 'b' }, role: null, gone_at: null });
    expect(kept.record_id).toBe(risk.id);
    expect(kept.id).not.toBe('x');
    // By the reference of the record, too.
    await done(admin.post(`/api/records/risks/${risk.ref}/references`, given()), 201);
    expect(await done(admin.get(url))).toHaveLength(7);
    expect(await done(admin.get(`/api/records/risks/${risk.ref}/references`))).toHaveLength(7);

    // The check needs no body, and passes one over.
    const CHECK = `${url}/refresh`;
    expect(await done(bare('POST', CHECK))).toHaveLength(7);
    for (const raw of [...NOT_OBJECTS, '{"more":1}']) expect(await done(bare('POST', CHECK, raw))).toHaveLength(7);

    // The mark, as the switch of the page sends it. It moves from one document of a policy to the next.
    const first = await done(admin.post(referencesOf(policy, 'policies'), fetched('D000000789')), 201);
    const second = await done(admin.post(referencesOf(policy, 'policies'), fetched('D000000790')), 201);
    const role = (id: string, body: object) => admin.put(`/api/references/${id}/role`, body);
    expect((await done(role(first.id, { role: 'source' }))).role).toBe('source');
    expect((await done(role(second.id, { role: 'source', title: 'Other', record_id: risk.id }))).role).toBe('source');
    expect([roleOf(first.id), roleOf(second.id)]).toEqual([null, 'source']);
    expect((await done(role(second.id, { role: null }))).role).toBeNull();
    expect(await done(admin.del(`/api/references/${first.id}`))).toEqual({ ok: true });
    expect(await done(bare('DELETE', `/api/references/${second.id}`, '{"role":"source"}'))).toEqual({ ok: true });
    expect(await done(admin.get(referencesOf(policy, 'policies')))).toEqual([]);

    // The assistant, as a text field of a record form asks it: with the record and what the form holds.
    const form = { title: 'Edited title', status: 'treated', data: { treatment_plan: 'Plan', likelihood: 2 } };
    const page = { action: 'shorten', text: 'Long text', module: 'risks', recordId: risk.id, field: 'description' };
    const answer = await done(assist({ ...page, draft: form }));
    expect(Object.keys(answer).sort()).toEqual(['model', 'text']);
    expect(answer.model).toBe('schema-model');
    for (const line of [
      'Register: Risk',
      `Reference: ${risk.ref}`,
      'Title: Edited title',
      'Treatment plan: Plan',
      'Likelihood: 2',
      'Impact: 5',
      '- d3 document: Security policy',
      'Field: Description',
      '<text>\nLong text\n</text>',
    ])
      expect(answer.text).toContain(line);
    expect(answer.text).not.toContain('Long description');
    // A new record has no id yet: the form is all there is.
    const fresh = await done(
      assist({ ...page, recordId: undefined, draft: { title: 'New one', status: '', data: {} } }),
    );
    expect(fresh.text).toContain('Title: New one');
    expect(fresh.text).not.toContain('Reference:');
    // Null says the same as leaving a part out, empty text too.
    const NOTHING = { instruction: null, module: null, recordId: null, field: null, fieldLabel: null, draft: null };
    const plain =
      'Task: Shorten the text to its essentials. Keep every fact that matters for the record.\n\n<text>\nT\n</text>';
    expect((await done(assist({ action: 'shorten', text: 'T' }))).text).toBe(plain);
    expect((await done(assist({ action: 'shorten', text: 'T', ...NOTHING }))).text).toBe(plain);
    const EMPTY = { instruction: '', module: '', recordId: '', field: '', fieldLabel: '' };
    expect((await done(assist({ action: 'shorten', text: 'T', ...EMPTY }))).text).toBe(plain);
    const blank = { title: null, status: null, data: null };
    for (const draft of [null, {}, blank, { more: 1 }]) {
      const text = (await done(assist({ ...page, draft }))).text;
      expect(text, JSON.stringify(draft)).toContain(`Title: Schema risks ${n - 1}`);
      expect(text).toContain('Likelihood: 4');
    }
    // What the route does not name is passed over: nobody writes the context themselves.
    const sly = await done(assist({ action: 'shorten', text: 'T', context: 'INJECTED', system: 'x', model: 'y' }));
    expect(sly).toEqual({ text: plain, model: 'schema-model' });
    // An instruction of one's own, a label of one's own, and a draft from nothing but the context.
    const custom = await done(assist({ action: 'custom', instruction: '  Greet the reader  ', text: '' }));
    expect(custom.text).toBe('Task: Greet the reader\n\n<text>\n\n</text>');
    const labelled = await done(assist({ action: 'rewrite', text: 'T', instruction: 'Be brief', fieldLabel: 'Notes' }));
    expect(labelled.text).toContain('Field: Notes\n\nTask: ');
    expect(labelled.text).toContain('\nAlso: Be brief');
    expect((await done(assist({ action: 'draft', module: 'risks', field: 'title' }))).text).toContain('Field: Title');

    // The tests of the connections, as the settings page sends them: one with an empty body, one with the name.
    const before = tested();
    for (const raw of [undefined, '{}', ...NOT_OBJECTS])
      expect(await done(bare('POST', '/api/admin/settings/test-ai', raw)), raw).toMatchObject({ ok: true });
    const d3Works = { ok: true, message: 'Connected to d.3. Repositories: Main (repo-1)' };
    expect(await done(admin.post(TEST, { source: 'd3' }))).toEqual(d3Works);
    // Where to connect to is in the settings, not in the call.
    expect(await done(admin.post(TEST, { source: 'd3', baseUrl: 'http://other.example', apiKey: 'x' }))).toEqual(
      d3Works,
    );
    expect(tested()).toBe(before + 2);
  });

  it('asks who is calling before it says what is wrong with a request', async () => {
    const risk = await make('risks', { likelihood: 4, impact: 5 });
    const url = referencesOf(risk);
    const ref = await done(admin.post(url, given()), 201);
    const nobody = client(app);
    for (const [method, path, body] of [
      ['post', url, { source: 5 }],
      ['post', `${url}/refresh`, {}],
      ['put', `/api/references/${ref.id}/role`, {}],
      ['post', ASSIST, { action: 5 }],
      ['post', '/api/admin/settings/test-ai', {}],
      ['post', TEST, {}],
    ] as const) {
      const res = await nobody[method](path, body);
      expect(res.body, path).toEqual({ error: 'Authentication required' });
      expect(res.status).toBe(401);
    }
    expect((await nobody.del(`/api/references/${ref.id}`)).status).toBe(401);
    for (const path of ['/api/integrations', '/api/integrations/nope/search', '/api/people/search', url])
      expect((await nobody.get(path)).status, path).toBe(401);

    // Somebody who reads everything and changes nothing sees what is switched on and the references of a record,
    // and may have them checked.
    expect((await reader.get('/api/integrations')).status).toBe(200);
    expect(await done(reader.get(url))).toHaveLength(1);
    expect(await done(reader.post(`${url}/refresh`, {}))).toHaveLength(1);
    // They are told what is wrong with a request first, and then that they may not.
    const NO = 'You do not have permission to do this';
    await refused(reader.get('/api/integrations/d3/search?q=policy'), 'kind is required', 'reader');
    await refused(reader.post(url, given({ title: 5 })), 'title must be text', 'reader');
    await refused(reader.put(`/api/references/${ref.id}/role`, { role: 5 }), ROLE, 'reader');
    await refused(reader.post(ASSIST, { action: 5, module: 'risks' }), ACTION, 'reader');
    await refused(reader.post(TEST, {}), 'source is required', 'reader');
    await says(reader.get('/api/integrations/d3/search?kind=document&q=policy'), 403, NO);
    await says(reader.get('/api/people/search?q=integrations'), 403, NO);
    await says(reader.get('/api/people/search'), 403, NO);
    await says(reader.post(url, given()), 403, NO);
    await says(reader.put(`/api/references/${ref.id}/role`, { role: null }), 403, NO);
    await says(reader.del(`/api/references/${ref.id}`), 403, NO);
    await says(reader.post(ASSIST, { action: 'shorten', text: 'T', module: 'risks' }), 403, NO);
    await says(reader.post('/api/admin/settings/test-ai', {}), 403, NO);
    await says(reader.post(TEST, { source: 'd3' }), 403, NO);
    // A text of their own, they may have rewritten: nothing of a record goes with it.
    expect((await done(reader.post(ASSIST, { action: 'shorten', text: 'T' }))).text).toContain('<text>\nT\n</text>');
    // The same where there is no such record or reference.
    await refused(admin.post('/api/records/risks/none-such/references', {}), 'source is required', 'unknown');
    await refused(admin.put('/api/references/none-such/role', { role: 5 }), ROLE, 'unknown');
    expect(await done(admin.get(url))).toHaveLength(1);
  });

  it('describes these routes in the API reference from their schemas', async () => {
    const spec = (await admin.get('/api/openapi.json')).body;
    const at = (path: string, method = 'post') => spec.paths[path][method];
    const body = (path: string, method = 'post') => at(path, method).requestBody.content['application/json'].schema;
    const values = (property: { anyOf: { type: string; const?: string }[] }) =>
      property.anyOf.map((v) => v.const ?? v.type);
    const answer = (path: string, method: string, status: number) =>
      at(path, method).responses[status].content['application/json'].schema;
    const ONE = { $ref: '#/components/schemas/ExternalReference' };
    const MANY = { type: 'array', items: ONE };

    const reference = body('/api/records/{module}/{id}/references');
    expect(reference.required).toEqual(['source', 'kind']);
    expect(Object.keys(reference.properties)).toEqual([
      'source',
      'kind',
      'lookup',
      'external_id',
      'title',
      'url',
      'meta',
    ]);
    expect(reference.properties.source).toEqual({ type: 'string', description: 'd3, topdesk or tenable' });
    expect(values(reference.properties.lookup)).toEqual(['string', 'null']);
    expect(values(reference.properties.meta)).toEqual(['object', 'null']);
    expect(Object.keys(at('/api/records/{module}/{id}/references').responses)).toEqual(['201']);
    expect(answer('/api/records/{module}/{id}/references', 'post', 201)).toEqual(ONE);
    expect(answer('/api/records/{module}/{id}/references', 'get', 200)).toEqual(MANY);
    expect(answer('/api/records/{module}/{id}/references/refresh', 'post', 200)).toEqual(MANY);
    expect(at('/api/records/{module}/{id}/references/refresh').requestBody).toBeUndefined();

    const role = body('/api/references/{id}/role', 'put');
    expect(role.required).toEqual(['role']);
    expect(values(role.properties.role)).toEqual(['source', 'null']);
    expect(answer('/api/references/{id}/role', 'put', 200)).toEqual(ONE);
    expect(at('/api/references/{id}', 'delete').requestBody).toBeUndefined();

    const text = body('/api/ai/assist');
    expect(text.required).toEqual(['action']);
    expect(Object.keys(text.properties)).toEqual([
      'action',
      'text',
      'instruction',
      'module',
      'recordId',
      'field',
      'fieldLabel',
      'draft',
    ]);
    expect(values(text.properties.action)).toEqual([
      'rewrite',
      'expand',
      'shorten',
      'proofread',
      'formal',
      'simplify',
      'translate_de',
      'translate_en',
      'draft',
      'custom',
    ]);
    expect(text.properties.text).toMatchObject({ type: 'string' });
    expect(values(text.properties.draft)).toEqual(['object', 'null']);
    expect(Object.keys(text.properties.draft.anyOf[0].properties)).toEqual(['title', 'status', 'data']);
    expect(Object.keys(answer('/api/ai/assist', 'post', 200).properties)).toEqual(['text', 'model']);

    const test = body('/api/admin/settings/test-integration');
    expect(test.required).toEqual(['source']);
    expect(values(test.properties.source)).toEqual(['d3', 'topdesk', 'm365', 'tenable']);
    expect(at('/api/admin/settings/test-ai').requestBody).toBeUndefined();

    const search = at('/api/integrations/{source}/search', 'get').parameters;
    expect(search.map((p: any) => [p.name, p.in, p.required])).toEqual([
      ['source', 'path', true],
      ['kind', 'query', true],
      ['q', 'query', false],
    ]);
    expect(values(search[0].schema)).toEqual(['d3', 'topdesk', 'tenable']);
    expect(search[1].description).toMatch(/document in d3, asset or incident in topdesk/);
    expect(answer('/api/integrations/{source}/search', 'get', 200).properties.items).toEqual(MANY);
    expect(at('/api/people/search', 'get').parameters.map((p: any) => [p.name, p.in, p.required])).toEqual([
      ['q', 'query', false],
      ['phones', 'query', false],
    ]);

    // Every route keeps the line it had in the reference, and its place.
    const RECORD = ['module', 'id'];
    for (const [method, path, summary, tag, params] of [
      ['get', '/api/integrations', 'Which connections are switched on (AI, d.3, TOPdesk, Tenable)', 'Integrations', []],
      [
        'get',
        '/api/integrations/{source}/search',
        'Search documents in d.3, assets and tickets in TOPdesk, or vulnerabilities and assets in Tenable',
        'Integrations',
        ['source', 'kind', 'q'],
      ],
      [
        'get',
        '/api/people/search',
        'People for a field that names people: users, and people of the Microsoft 365 tenant when that connection is on',
        'Records',
        ['q', 'phones'],
      ],
      ['get', '/api/records/{module}/{id}/references', 'External references of a record', 'Integrations', RECORD],
      [
        'post',
        '/api/records/{module}/{id}/references',
        'Reference a d.3 document, a TOPdesk asset or ticket, or a Tenable vulnerability or asset',
        'Integrations',
        RECORD,
      ],
      [
        'post',
        '/api/records/{module}/{id}/references/refresh',
        'Check the references of a record',
        'Integrations',
        RECORD,
      ],
      ['put', '/api/references/{id}/role', 'Mark a d.3 document as the source of a policy', 'Integrations', ['id']],
      ['delete', '/api/references/{id}', 'Remove an external reference', 'Integrations', ['id']],
      ['post', '/api/ai/assist', 'Rewrite, expand, shorten or draft the text of a field', 'Integrations', []],
      ['post', '/api/admin/settings/test-ai', 'Check the connection to the AI provider', 'Administration', []],
      [
        'post',
        '/api/admin/settings/test-integration',
        'Check the connection to d.3, TOPdesk, Microsoft 365 or Tenable',
        'Administration',
        [],
      ],
    ] as const) {
      const operation = at(path, method);
      expect(operation.summary, path).toBe(summary);
      expect(operation.tags, path).toEqual([tag]);
      expect(
        (operation.parameters ?? []).map((p: { name: string }) => p.name),
        path,
      ).toEqual(params);
    }
    const ID = 'The id of the reference, as the references of a record list it';
    expect(at('/api/references/{id}', 'delete').parameters[0].description).toBe(ID);
    expect(at('/api/references/{id}/role', 'put').parameters[0].description).toBe(ID);
  });
});
