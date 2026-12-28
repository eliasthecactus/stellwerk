import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { settle } from '../src/services/events.js';

// The routes next to the records say in their schema what they take: the controls a risk suggests, the import, the
// change of several records at once, the decisions of a management review, the acceptance of a risk and the
// reporting deadlines of an incident. A flag that was text counted as its opposite or as nothing: "false" for `done`
// noted a report as made, and "true" for `delete` changed the records it should have removed. Now it is refused.
// What only the code behind a route can tell, it goes on saying in its own words.
describe('schemas of the routes next to the records', () => {
  let app: FastifyInstance;
  let admin: Client;
  let reader: Client;
  let session: Record<string, string>;
  let me: { id: string };

  type Res = { status: number; body: any };
  type Answer = Promise<Res>;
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
   * A call as the administrator from an address of its own (the import allows 30 a minute from one), with the body as
   * it is given: text as it stands, or none at all, which the helpers never send.
   */
  let calls = 0;
  const send = async (method: 'POST' | 'PUT', url: string, body?: unknown): Answer => {
    calls++;
    const res = await app.inject({
      method,
      url,
      remoteAddress: `10.9.${(calls >> 8) & 255}.${calls & 255}`,
      headers: { ...session, ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}) },
      ...(body === undefined ? {} : { payload: body as object }),
    });
    await settle();
    return { status: res.statusCode, body: JSON.parse(res.body) };
  };
  const OBJECT = 'The body of the request must be a JSON object';
  const NO = 'You do not have permission to do this';
  /** Kinds a property that is text does not take. */
  const NOT_TEXT = [5, true, [], { a: 1 }];
  const kinds = (property: string, message: string, values: unknown[], more: object = {}): [unknown, string][] =>
    values.map((value) => [{ ...more, [property]: value }, message]);
  const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
  const make = async (module: string, title: string, data: object = {}) =>
    (await done(admin.post(`/api/records/${module}`, { title, data }), 201)) as { id: string; ref: string };

  beforeAll(async () => {
    ({ app, admin } = await setup());
    reader = (await userWithRole(app, admin, 'Auditor', 'extras.reader@test.example')).client;
    const signIn = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@test.example', password: 'correct-horse-battery' },
    });
    session = { cookie: `sw_session=${signIn.cookies[0].value}`, 'x-requested-with': 'test' };
    me = (await admin.get('/api/me')).body;
  });
  afterAll(async () => {
    await shutdown(app);
  });

  describe('the controls a risk suggests', () => {
    let url: string;
    let offered: { id: string; linked: boolean }[];
    beforeAll(async () => {
      const risk = await make('risks', 'Phishing leads to fraud', { likelihood: 2, impact: 2 });
      const threats = (await admin.get('/api/records/threats?limit=200')).body.items;
      const social = threats.find((t: any) => t.data.code === 'G 0.42');
      await done(admin.post('/api/links', { a: social.id, b: risk.id, relation: 'threatens' }), 201);
      url = `/api/risks/${risk.id}/control-suggestions`;
      offered = (await done(admin.get(url))).suggestions;
      expect(offered.length).toBeGreaterThan(1);
    });

    it('links no control from a list of the wrong kind', async () => {
      const link = (body: unknown) => admin.post(url, body);
      await each(link, [
        ...kinds('controls', 'controls must be a list', [5, true, 'x', { a: 1 }, null]),
        [{}, 'controls is required'],
        [{ controls: [5] }, 'controls[0] must be text'],
        [{ controls: [offered[0].id, null] }, 'controls[1] must be text'],
        // What only the suggestions can tell, they go on saying.
        [{ controls: [] }, 'controls: choose at least one control'],
        [{ controls: ['nope'] }, 'controls: only suggested controls can be linked here'],
      ]);
      await refused(send('POST', url), 'controls is required', 'no body');
      for (const raw of ['[]', '"x"', '5']) await refused(send('POST', url, raw), OBJECT, raw);
      expect((await done(admin.get(url))).suggestions.filter((s: any) => s.linked)).toHaveLength(0);
    });

    it('links what the page sends', async () => {
      const first = await done(admin.post(url, { controls: [offered[0].id], more: 1 }));
      expect(Object.keys(first).sort()).toEqual(['added', 'suggestions', 'threats']);
      expect(first.added).toBe(1);
      expect((await done(admin.post(url, { controls: [offered[0].id, offered[1].id] }))).added).toBe(1);
      expect((await done(admin.get(url))).suggestions.filter((s: any) => s.linked)).toHaveLength(2);
    });
  });

  describe('the import', () => {
    const url = '/api/records/assets/import';
    const csv = 'Title;Type;Location\nImport one;hardware;Bern\nImport two;hardware;Thun\n';
    const bring = (body: unknown) => send('POST', url, body);
    const total = async () => (await admin.get('/api/records/assets?limit=1')).body.total as number;
    const targets = (b: any) => b.columns.map((c: any) => c.target);

    it('imports nothing from a request of the wrong kind', async () => {
      const before = await total();
      await each(bring, [
        ...kinds('csv', 'csv must be text', [...NOT_TEXT, null]),
        [{}, 'csv is required'],
        [{ mapping: {} }, 'csv is required'],
        // Read as "only try it" before, also where it said "false" as text.
        ...kinds('dryRun', 'dryRun must be true or false', ['false', 'true', 0, 1, [], {}], { csv }),
        ...kinds('skipErrors', 'skipErrors must be true or false', ['true', 1, [], {}], { csv, dryRun: false }),
        // Passed over before: the columns were matched by their names, as if nothing had been said.
        ...kinds('mapping', 'mapping must be an object', [5, true, 'x', [], ['title']], { csv }),
        ...kinds('mapping', 'mapping.Title must be text', [{ Title: 5 }, { Title: true }, { Title: ['title'] }], {
          csv,
        }),
        // What only the import can tell, it goes on saying.
        [{ csv: '' }, 'csv is required: the text of the file, with the column names in the first line'],
        [{ csv: '   ' }, 'csv is required: the text of the file, with the column names in the first line'],
        [{ csv: 'Title' }, 'The file needs a line with column names and at least one line with values'],
        [{ csv, mapping: { Title: 'nope' } }, '"nope" is not a field of Assets'],
        [{ csv, mapping: { Title: 'location' } }, 'Two columns are mapped to "location"'],
      ]);
      await refused(send('POST', url), 'csv is required', 'no body');
      for (const raw of ['[]', '"x"', '5']) await refused(send('POST', url, raw), OBJECT, raw);
      expect(await total()).toBe(before);
    });

    it('takes what the page sends, and null or nothing where a part may be left out', async () => {
      const before = await total();
      // The page asks first what would happen, with the columns as the server matches them.
      const plan = await done(bring({ csv, mapping: {}, dryRun: true }));
      expect(Object.keys(plan).sort()).toEqual(['applied', 'columns', 'dryRun', 'rows', 'summary', 'targets']);
      expect(plan).toMatchObject({ applied: false, dryRun: true, summary: { create: 2, error: 0 } });
      expect(targets(plan)).toEqual(['title', 'type', 'location']);
      // Left out and null say the same: only try it, match the columns by their names, refuse a file with an error.
      for (const body of [{ csv }, { csv, mapping: null, dryRun: null, skipErrors: null }, { csv, dryRun: true }])
        expect(await done(bring(body))).toMatchObject({ applied: false, summary: { create: 2 } });
      // A column that is named with empty text is left out, one that is named with null is matched by its name.
      expect(targets(await done(bring({ csv, mapping: { Location: '' } })))).toEqual(['title', 'type', '']);
      expect(targets(await done(bring({ csv, mapping: { Location: null } })))).toEqual(['title', 'type', 'location']);
      expect(targets(await done(bring({ csv, mapping: { Nothing: 'title' }, more: 1 })))).toEqual([
        'title',
        'type',
        'location',
      ]);
      // A heading over two lines, as a spreadsheet writes it, is a column name like any other.
      const two = '"Title\nof the asset","Where\nit is",Type\nImport three,Biel,hardware\n';
      const mapped = await done(bring({ csv: two, mapping: { 'Title\nof the asset': 'title', 'Where\nit is': '' } }));
      expect(targets(mapped)).toEqual(['title', '', 'type']);
      expect(mapped.summary).toMatchObject({ create: 1, error: 0 });
      expect(await total()).toBe(before);

      // Then it imports, with the columns of the plan.
      const mapping = Object.fromEntries(plan.columns.map((c: any) => [c.header, c.target]));
      const run = await done(bring({ csv, mapping, dryRun: false, skipErrors: true }));
      expect(run).toMatchObject({ applied: true, dryRun: false, summary: { create: 2 } });
      expect(await total()).toBe(before + 2);
      // A row in error stops the file, unless the rows in error are to be left out.
      const broken = 'Title;Type;Owner\nImport four;hardware;nobody@x.example\nImport five;hardware;\n';
      for (const skipErrors of [undefined, null, false])
        expect((await bring({ csv: broken, dryRun: false, skipErrors })).body.error).toMatch(
          /^1 of 2 rows have errors/,
        );
      expect(await total()).toBe(before + 2);
      expect((await done(bring({ csv: broken, dryRun: false, skipErrors: true }))).summary).toMatchObject({
        create: 1,
        error: 1,
      });
      expect(await total()).toBe(before + 3);
    });
  });

  describe('a change of several records at once', () => {
    const url = '/api/records/assets/bulk';
    let ids: string[];
    let refs: string[];
    const change = (body: unknown) => admin.post(url, body);
    /** Status, owner and place of the records of this part, in the order they were made. */
    const state = async () => {
      const items = (await admin.get('/api/records/assets?limit=200')).body.items as any[];
      return ids.map((id) => {
        const r = items.find((x) => x.id === id);
        return r ? `${r.status}/${r.owner?.name ?? '-'}/${r.data.location ?? '-'}` : 'gone';
      });
    };
    beforeAll(async () => {
      const made = [];
      for (const n of [1, 2, 3]) made.push(await make('assets', `Bulk ${n}`, { type: 'hardware' }));
      ids = made.map((r) => r.id);
      refs = made.map((r) => r.ref);
    });

    it('changes nothing from a request of the wrong kind', async () => {
      const set = { status: 'planned' };
      await each(change, [
        ...kinds('ids', 'ids must be a list', [5, true, 'x', { a: 1 }, null], { set }),
        [{ set }, 'ids is required'],
        [{}, 'ids is required'],
        [{ ids: [5], set }, 'ids[0] must be text'],
        [{ ids: [ids[0], null], set }, 'ids[1] must be text'],
        ...kinds('set', 'set must be an object', [5, true, 'x', [], ['status']], { ids }),
        // Answered per record before, as a status or a user that does not exist: nothing was changed there either.
        ...kinds('set', 'set.status must be text', [{ status: 5 }, { status: true }, { status: [] }], { ids }),
        ...kinds('set', 'set.owner_id must be text', [{ owner_id: 5 }, { owner_id: {} }], { ids }),
        ...kinds('set', 'set.restricted_to must be a list or false', [{ restricted_to: 'x' }, { restricted_to: 5 }], {
          ids,
        }),
        [{ ids, set: { restricted_to: [5] } }, 'set.restricted_to[0] must be text'],
        ...kinds('set', 'set.data must be an object', [{ data: 5 }, { data: 'x' }, { data: [] }], { ids }),
        ...kinds('delete', 'delete must be true or false', ['true', 'yes', 1, 0, [], {}], { ids }),
        // What only the route can tell, it goes on saying.
        [{ ids: [], set }, 'ids: a list of record ids or references is required'],
        [{ ids: Array.from({ length: 501 }, (_, i) => `x${i}`), set }, 'At most 500 records at once'],
        [{ ids }, 'set: give status, owner_id, restricted_to or data, or delete: true'],
        [{ ids, set: null }, 'set: give status, owner_id, restricted_to or data, or delete: true'],
        [{ ids, set: {} }, 'set: give status, owner_id, restricted_to or data, or delete: true'],
        [{ ids, set: { title: 'Nope' } }, 'set: give status, owner_id, restricted_to or data, or delete: true'],
        [{ ids, delete: false }, 'set: give status, owner_id, restricted_to or data, or delete: true'],
      ]);
      await refused(send('POST', url), 'ids is required', 'no body');
      for (const raw of ['[]', '"x"', '5']) await refused(send('POST', url, raw), OBJECT, raw);
      // "true" as text was not read as true: the records were not removed, they got the status that stood next to it.
      await each(change, kinds('delete', 'delete must be true or false', ['true', 'yes', 1], { ids, set }));
      expect(await state()).toEqual(['active/-/-', 'active/-/-', 'active/-/-']);
    });

    it('goes on saying per record what a record does not take', async () => {
      const failed = async (body: object, error: string, count = ids.length) => {
        const res = await done(change({ ids, ...body }));
        expect(res, JSON.stringify(body)).toMatchObject({ done: 0, failed: count });
        expect(res.results[0]).toEqual({ id: expect.any(String), ref: null, ok: false, error });
      };
      const STATUS = 'status must be one of active, planned, retired';
      await failed({ set: { status: 'nope' } }, STATUS);
      await failed({ set: { status: '' } }, STATUS);
      await failed({ set: { status: null } }, STATUS);
      await failed({ set: { owner_id: 'nope' } }, 'owner_id: unknown user');
      await failed({ set: { restricted_to: ['nope'] } }, 'restricted_to: unknown group');
      await failed({ set: { data: null } }, 'data must be an object');
      await failed({ set: { data: { location: 5 } } }, 'Validation failed: location: must be text');
      await failed({ ids: ['AST-9999', 'nope'], set: { status: 'planned' } }, 'Record not found', 2);
      // 500 are taken, and each is answered on its own.
      const many = { ids: Array.from({ length: 500 }, (_, i) => `x${i}`), set: { status: 'planned' } };
      expect(await done(change(many))).toMatchObject({ done: 0, failed: 500 });
      expect(await state()).toEqual(['active/-/-', 'active/-/-', 'active/-/-']);
    });

    it('takes what the page sends', async () => {
      const res = await done(change({ ids, set: { status: 'planned' } }));
      expect(Object.keys(res)).toEqual(['done', 'failed', 'results']);
      expect(res).toMatchObject({ done: 3, failed: 0 });
      expect(res.results[0]).toEqual({ id: ids[0], ref: refs[0], ok: true });
      expect((await done(change({ ids, set: { owner_id: me.id } }))).done).toBe(3);
      // Nobody as the owner, as the page says it, and as a script may.
      expect((await done(change({ ids: [ids[0]], set: { owner_id: null } }))).done).toBe(1);
      expect((await done(change({ ids: [ids[1]], set: { owner_id: '' } }))).done).toBe(1);
      expect((await done(change({ ids, set: { data: { location: 'Biel' } } }))).done).toBe(3);
      expect(await state()).toEqual(['planned/-/Biel', 'planned/-/Biel', 'planned/Administrator/Biel']);
      // A record by its reference, one that is named twice, one nobody has, and things the route does not name.
      const mixed = { ids: [refs[0], ids[0], 'AST-9999'], set: { status: 'active', title: 'Nope', more: 1 }, more: 1 };
      expect(await done(change(mixed))).toMatchObject({ done: 2, failed: 1 });
      expect((await admin.get(`/api/records/assets/${ids[0]}`)).body).toMatchObject({
        title: 'Bulk 1',
        status: 'active',
      });
      // Whether a record is open to everybody: no groups, `false` or `null` say so.
      for (const restricted_to of [[], false, null])
        expect((await done(change({ ids: [ids[2]], set: { restricted_to } }))).done, String(restricted_to)).toBe(1);
      // Null next to a change says the same as leaving `delete` out.
      expect((await done(change({ ids: [ids[2]], delete: null, set: { status: 'retired' } }))).done).toBe(1);
      expect((await state())[2]).toBe('retired/Administrator/Biel');
      // To the recycle bin, and what stands next to it is passed over.
      expect((await done(change({ ids: [ids[2]], delete: true, set: { status: 'nope' } }))).done).toBe(1);
      expect((await done(change({ ids: [ids[1]], delete: true }))).done).toBe(1);
      expect(await state()).toEqual(['active/-/Biel', 'gone', 'gone']);
    });
  });

  describe('the decisions of a management review', () => {
    let url: string;
    let ordinary: string;
    const decide = (body: unknown) => admin.post(url, body);
    beforeAll(async () => {
      const review = await make('audits', 'Management review', { type: 'management_review', start_date: day(-10) });
      url = `/api/audits/${review.id}/decisions`;
      ordinary = `/api/audits/${(await make('audits', 'Internal audit', { type: 'internal' })).id}/decisions`;
    });

    it('records no decision from a request of the wrong kind', async () => {
      await each(decide, [
        ...kinds('title', 'title must be text', [...NOT_TEXT, null]),
        [{}, 'title is required'],
        [{ description: 'x' }, 'title is required'],
        // Passed over before: the decision was recorded without what stood there.
        ...kinds('description', 'description must be text', NOT_TEXT, { title: 'T' }),
        ...kinds('due_date', 'due_date must be text', [5, true, false, 0, []], { title: 'T' }),
        ...kinds('owner_id', 'owner_id must be text', NOT_TEXT, { title: 'T' }),
        // What only the task can tell, it goes on saying.
        [{ title: '' }, 'title is required'],
        [{ title: '   ' }, 'title is required'],
        [{ title: 'x'.repeat(301) }, 'title is too long'],
        [{ title: 'T', owner_id: 'nope' }, 'owner_id: unknown user'],
      ]);
      for (const due_date of ['tomorrow', '2027-13-45', '2027-01-01T10:00:00Z']) {
        const res = await decide({ title: 'T', due_date });
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'Validation failed', details: ['due_date: must be a date (YYYY-MM-DD)'] });
      }
      await refused(send('POST', url), 'title is required', 'no body');
      for (const raw of ['[]', '"x"', '5']) await refused(send('POST', url, raw), OBJECT, raw);
      expect((await done(admin.get(url))).decisions).toHaveLength(0);
    });

    it('takes what the page sends, and null or nothing where a part may be left out', async () => {
      const full = { title: ' Approve the budget ', description: 'For the SOC', owner_id: me.id, due_date: day(30) };
      const task = await done(decide(full), 201);
      expect(task).toMatchObject({ module: 'tasks', title: 'Approve the budget', owner_id: me.id });
      expect(task.data).toMatchObject({ description: 'For the SOC', due_date: day(30) });
      // The form of the page with nothing but a title in it.
      const bare = await done(
        decide({ title: 'Train the staff', description: '', owner_id: null, due_date: null }),
        201,
      );
      expect(bare.owner_id).toBeNull();
      expect(bare.data.description ?? null).toBeNull();
      expect(bare.data.due_date ?? null).toBeNull();
      await done(decide({ title: 'Alone' }), 201);
      await done(decide({ title: 'Emptied', description: null, owner_id: '', due_date: '' }), 201);
      // A decision is a task of its own: what a task could take beyond this is not taken here.
      const more = await done(
        decide({ title: 'More', status: 'done', module: 'risks', data: { priority: 'high' } }),
        201,
      );
      expect(more).toMatchObject({ module: 'tasks', status: 'open' });
      const view = await done(admin.get(url));
      expect(Object.keys(view).sort()).toEqual(['can', 'carried', 'decisions', 'previous']);
      expect(view.decisions.map((d: any) => d.title).sort()).toEqual(
        ['Alone', 'Approve the budget', 'Emptied', 'More', 'Train the staff'].sort(),
      );
      // Only a management review has decisions, whatever the request says.
      await says(admin.get(ordinary), 400, 'Only a management review has decisions');
      await says(admin.post(ordinary, { title: 'T' }), 400, 'Only a management review has decisions');
    });
  });

  describe('the acceptance of a risk', () => {
    let url: string;
    const REASON = 'Offline backups are tested, the rest is insured.';
    const accept = (body: unknown) => admin.post(url, body);
    beforeAll(async () => {
      const risk = await make('risks', 'Ransomware', { likelihood: 4, impact: 5 });
      url = `/api/risks/${risk.id}/acceptance`;
    });

    it('accepts no risk from a request of the wrong kind', async () => {
      const NOT_PAST = 'validUntil must be a date (YYYY-MM-DD) that is not in the past';
      await each(accept, [
        ...kinds('reason', 'reason must be text', [...NOT_TEXT, null]),
        [{}, 'reason is required'],
        [{ validUntil: day(30) }, 'reason is required'],
        ...kinds('validUntil', 'validUntil must be text', [5, 20300101, true, false, [], {}], { reason: REASON }),
        ...kinds('validUntil', 'validUntil must be a date (YYYY-MM-DD)', ['tomorrow', '2030-01-01T10:00:00Z'], {
          reason: REASON,
        }),
        // A day no calendar has was kept as the last day of the acceptance.
        [{ reason: REASON, validUntil: '2030-13-45' }, 'validUntil must be a date (YYYY-MM-DD)'],
        [{ reason: REASON, validUntil: '2030-02-30' }, 'validUntil must be a date (YYYY-MM-DD)'],
        // What only the acceptance can tell, it goes on saying.
        [{ reason: REASON, validUntil: '2020-01-01' }, NOT_PAST],
        [{ reason: REASON, validUntil: day(-1) }, NOT_PAST],
        [{ reason: '' }, 'reason: say in a sentence why the risk is accepted'],
        [{ reason: 'short' }, 'reason: say in a sentence why the risk is accepted'],
        [{ reason: ' 123456789 ' }, 'reason: say in a sentence why the risk is accepted'],
        [{ reason: 'x'.repeat(4001) }, 'reason is too long'],
      ]);
      await refused(send('POST', url), 'reason is required', 'no body');
      for (const raw of ['[]', '"x"', '5']) await refused(send('POST', url, raw), OBJECT, raw);
      expect(await done(admin.get(url))).toMatchObject({ accepted: false, items: [] });
    });

    it('takes what the page sends, and takes an acceptance back', async () => {
      const first = await done(accept({ reason: REASON, validUntil: day(180), score: 1, accepted_by: 'x' }), 201);
      expect(Object.keys(first).sort()).toEqual(['above', 'accepted', 'appetite', 'items', 'score']);
      expect(first).toMatchObject({ score: 20, accepted: true });
      expect(first.items[0]).toMatchObject({ valid_until: day(180), reason: REASON, score: 20, sealValid: true });
      // Without an end: null as the page sends it, empty text, nothing, and today as the last day.
      for (const validUntil of [null, '', undefined])
        expect((await done(accept({ reason: ` ${REASON} `, validUntil }), 201)).items[0]).toMatchObject({
          valid_until: null,
          reason: REASON,
        });
      expect((await done(accept({ reason: REASON, validUntil: day(0) }), 201)).items[0].valid_until).toBe(day(0));
      expect((await done(accept({ reason: '1234567890' }), 201)).items).toHaveLength(6);

      const newest = (await done(admin.get(url))).items[0].id;
      await says(admin.del(`${url}/nope`), 404, 'Acceptance not found');
      const back = await done(admin.del(`${url}/${newest}`));
      expect(back.items[0].revoked_at).toBeTruthy();
      expect((await done(admin.del(`${url}/${newest}`))).items[0].revoked_at).toBe(back.items[0].revoked_at);
    });
  });

  describe('the reporting deadlines of an incident', () => {
    let url: string;
    const RULE = 'gdpr-breach';
    const mark = (body: unknown) => admin.put(`${url}/${RULE}`, body);
    const stateOf = (list: any[]) => list.find((d) => d.rule === RULE).state as string;
    const state = async () => stateOf(await done(admin.get(url)));
    const takeBack = async () => expect(stateOf(await done(mark({ done: false })))).toBe('open');
    beforeAll(async () => {
      const settings = (await admin.get('/api/admin/settings')).body.settings;
      const deadlines = settings.incidents.deadlines.map((d: any) => ({ ...d, enabled: d.id === RULE }));
      await done(admin.put('/api/admin/settings', { incidents: { deadlines } }));
      const incident = await make('incidents', 'Intrusion', {
        type: 'security',
        severity: 'critical',
        description: 'x',
        detected_at: new Date(Date.now() - 30 * 3_600_000).toISOString(),
        personal_data: true,
      });
      url = `/api/incidents/${incident.id}/deadlines`;
      expect(await state()).toBe('open');
    });

    it('notes no report from a request of the wrong kind', async () => {
      await each(mark, [
        // Everything but `false` noted the report as made: "false" as text, 0 and "no" too.
        ...kinds('done', 'done must be true or false', ['false', 'no', '', 0, 1, [], {}]),
        ...kinds('at', 'at must be text', [5, true, false, [], {}]),
        [{ done: false, at: 5 }, 'at must be text'],
        // What only the deadline can tell, it goes on saying.
        [{ at: 'yesterday' }, 'at must be a date and time'],
        [{ at: new Date(Date.now() + 86_400_000).toISOString() }, 'at cannot be in the future'],
      ]);
      // A body that was a number noted the report as made, and a list or text asked for a date.
      for (const raw of ['[]', '"x"', '5', 'null']) await refused(send('PUT', `${url}/${RULE}`, raw), OBJECT, raw);
      expect(await state()).toBe('open');
      await says(admin.put(`${url}/nope`, {}), 404, 'Unknown reporting deadline');
    });

    it('takes what the page sends, and null or nothing where a part may be left out', async () => {
      const marked = await done(mark({ done: true, by: 'x', rule: 'ch-isg' }));
      expect(Object.keys(marked[0]).sort()).toEqual(
        ['done_at', 'due', 'hours', 'hoursLeft', 'name', 'rule', 'start', 'state'].sort(),
      );
      expect(stateOf(marked)).toBe('met');
      await takeBack();
      // Nothing said, also no body at all: the report was made, now.
      for (const body of [{}, { done: null }, { at: null }, { at: '' }]) {
        expect(stateOf(await done(mark(body))), JSON.stringify(body)).toBe('met');
        await takeBack();
      }
      expect(stateOf(await done(send('PUT', `${url}/${RULE}`)))).toBe('met');
      await takeBack();
      // A moment in the past, as a date and time or as a day alone.
      const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
      const at = (await done(mark({ at: hourAgo }))).find((d: any) => d.rule === RULE);
      expect(at).toMatchObject({ state: 'met', done_at: hourAgo });
      expect(stateOf(await done(mark({ at: day(-1) })))).toBe('met');
      await takeBack();
    });
  });

  it('asks who is calling before it says what is wrong with a request', async () => {
    const nobody = client(app);
    const risk = await make('risks', 'Order', { likelihood: 1, impact: 1 });
    const review = await make('audits', 'Order', { type: 'management_review' });
    const incident = await make('incidents', 'Order', { type: 'security', severity: 'low', description: 'x' });
    const asset = await make('assets', 'Order', { type: 'hardware' });
    const REASON = 'Offline backups are tested, the rest is insured.';
    /** Each route with a body: its address, a request of the wrong kind with what it answers, and a proper one. */
    const routes: [string, 'post' | 'put', object, string, object][] = [
      [
        `/api/risks/${risk.id}/control-suggestions`,
        'post',
        { controls: 5 },
        'controls must be a list',
        { controls: ['x'] },
      ],
      ['/api/records/assets/import', 'post', { csv: 5 }, 'csv must be text', { csv: 'Title\nX\n' }],
      [
        '/api/records/assets/bulk',
        'post',
        { ids: [asset.id], set: 5 },
        'set must be an object',
        {
          ids: [asset.id],
          set: { status: 'planned' },
        },
      ],
      [`/api/audits/${review.id}/decisions`, 'post', { title: 5 }, 'title must be text', { title: 'T' }],
      [`/api/risks/${risk.id}/acceptance`, 'post', { reason: 5 }, 'reason must be text', { reason: REASON }],
      [`/api/incidents/${incident.id}/deadlines/gdpr-breach`, 'put', { done: 'x' }, 'done must be true or false', {}],
    ];
    for (const [url, method, wrong, message, right] of routes) {
      const signedOut = await nobody[method](url, wrong);
      expect(signedOut.body, url).toEqual({ error: 'Authentication required' });
      expect(signedOut.status).toBe(401);
      // Somebody who reads everything and changes nothing is told what is wrong first, and then that they may not.
      await refused(reader[method](url, wrong), message, url);
      await says(reader[method](url, right), 403, NO);
      // And so is somebody who names a record or a register that does not exist.
      const unknown = url.replace(/[0-9a-f-]{36}/, 'nope').replace('/records/assets/', '/records/nope/');
      await refused(admin[method](unknown, wrong), message, unknown);
      expect((await admin[method](unknown, right)).status, unknown).toBe(404);
    }
    // Reading stays open to those who may read the register.
    for (const url of [
      `/api/risks/${risk.id}/control-suggestions`,
      `/api/risks/${risk.ref}/score-history`,
      `/api/risks/${risk.id}/acceptance`,
      `/api/audits/${review.ref}/decisions`,
      `/api/incidents/${incident.id}/deadlines`,
    ]) {
      expect((await reader.get(`${url}?more=1`)).status, url).toBe(200);
      expect((await nobody.get(url)).status, url).toBe(401);
      expect((await admin.get(url.replace(/\/(risks|audits|incidents)\/[^/]+/, '/$1/nope'))).status, url).toBe(404);
    }
    await says(reader.del(`/api/risks/${risk.id}/acceptance/nope`), 403, NO);
    expect((await done(admin.get(`/api/risks/${risk.id}/score-history`))).points).toEqual([
      { ts: expect.any(String), actor: null, score: 1, residual: null },
    ]);
  });

  it('describes these routes in the API reference from their schemas', async () => {
    const spec = (await admin.get('/api/openapi.json')).body;
    const op = (method: string, path: string) => spec.paths[path][method];
    const bodyOf = (method: string, path: string) => op(method, path).requestBody.content['application/json'].schema;
    const param = (method: string, path: string, name: string) =>
      op(method, path).parameters.find((p: any) => p.name === name);
    const described: [string, string, string, string][] = [
      ['get', '/api/risks/{id}/control-suggestions', 'Assurance', 'Threats and weaknesses linked to a risk'],
      ['post', '/api/risks/{id}/control-suggestions', 'Assurance', 'Link suggested controls to the risk'],
      ['post', '/api/records/{module}/import', 'Records', 'Import records from CSV text'],
      ['post', '/api/records/{module}/bulk', 'Records', 'Change or delete several records at once'],
      ['get', '/api/audits/{id}/decisions', 'Assurance', 'The decisions of a management review'],
      ['post', '/api/audits/{id}/decisions', 'Assurance', 'Record a decision of a management review'],
      ['get', '/api/risks/{id}/score-history', 'Assurance', 'The inherent and residual score of a risk'],
      ['get', '/api/risks/{id}/acceptance', 'Assurance', 'Risk appetite, score and the formal acceptances'],
      ['post', '/api/risks/{id}/acceptance', 'Assurance', 'Accept a risk formally'],
      ['delete', '/api/risks/{id}/acceptance/{aid}', 'Assurance', 'Revoke an acceptance'],
      ['get', '/api/incidents/{id}/deadlines', 'Assurance', 'Reporting deadlines of an incident'],
      ['put', '/api/incidents/{id}/deadlines/{rule}', 'Assurance', 'Note that a report was made'],
    ];
    for (const [method, path, tag, summary] of described) {
      expect(op(method, path).tags, path).toEqual([tag]);
      expect(op(method, path).summary, path).toContain(summary);
      for (const [, name] of path.matchAll(/\{(\w+)\}/g))
        expect(param(method, path, name), `${path}: ${name}`).toMatchObject({ in: 'path', required: true });
    }
    expect(param('get', '/api/risks/{id}/acceptance', 'id').description).toMatch(/RSK-0001/);
    expect(param('get', '/api/audits/{id}/decisions', 'id').description).toMatch(/management review/);
    expect(param('put', '/api/incidents/{id}/deadlines/{rule}', 'rule').description).toMatch(/gdpr-breach/);
    expect(param('post', '/api/records/{module}/bulk', 'module').schema.enum).toContain('assets');

    expect(bodyOf('post', '/api/risks/{id}/control-suggestions')).toMatchObject({
      required: ['controls'],
      properties: { controls: { type: 'array', items: { type: 'string' } } },
    });
    const file = bodyOf('post', '/api/records/{module}/import');
    expect(file.required).toEqual(['csv']);
    expect(Object.keys(file.properties)).toEqual(['csv', 'mapping', 'dryRun', 'skipErrors']);
    expect(file.properties.dryRun.description).toMatch(/Left out, null or true: nothing is written/);
    const many = bodyOf('post', '/api/records/{module}/bulk');
    expect(many.required).toEqual(['ids']);
    expect(Object.keys(many.properties)).toEqual(['ids', 'set', 'delete']);
    expect(Object.keys(many.properties.set.anyOf[0].properties)).toEqual([
      'status',
      'owner_id',
      'restricted_to',
      'data',
    ]);
    expect(
      Object.keys(
        op('post', '/api/records/{module}/bulk').responses[200].content['application/json'].schema.properties,
      ),
    ).toEqual(['done', 'failed', 'results']);
    const decision = bodyOf('post', '/api/audits/{id}/decisions');
    expect(decision.required).toEqual(['title']);
    expect(Object.keys(decision.properties)).toEqual(['title', 'description', 'owner_id', 'due_date']);
    const acceptance = bodyOf('post', '/api/risks/{id}/acceptance');
    expect(acceptance.required).toEqual(['reason']);
    expect(acceptance.properties.validUntil.anyOf[0]).toEqual({ type: 'string', format: 'date' });
    const report = bodyOf('put', '/api/incidents/{id}/deadlines/{rule}');
    expect(report.required).toBeUndefined();
    expect(Object.keys(report.properties)).toEqual(['done', 'at']);
    // What is made answers 201, and the reference says so.
    expect(Object.keys(op('post', '/api/audits/{id}/decisions').responses)).toEqual(['201']);
    expect(op('post', '/api/audits/{id}/decisions').responses[201].content['application/json'].schema).toEqual({
      $ref: '#/components/schemas/Record',
    });
    expect(Object.keys(op('post', '/api/risks/{id}/acceptance').responses)).toEqual(['201']);
  });
});
