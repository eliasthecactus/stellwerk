import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { one } from '../src/db.js';

// Document control says in its schema what it takes. What a decision says is sealed with it, so a value of the wrong
// kind is refused before anything is submitted, approved, revised, retired or confirmed. What a version number, a day
// and a reason must be to be taken, the service goes on saying in its own words.
describe('schemas of document control', () => {
  let app: FastifyInstance;
  let admin: Client;
  let reader: Client;
  let writer: Client;
  let session: Record<string, string>;
  let n = 0;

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
  /** A call that sends no body at all, which the helpers never do. */
  const bare = async (url: string) => {
    const res = await app.inject({ method: 'POST', url, headers: session });
    return { status: res.statusCode, body: JSON.parse(res.body) };
  };
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const today = day(0);
  const OBJECT = 'The body of the request must be a JSON object';
  const DATE = 'must be a date (YYYY-MM-DD)';

  const doc = (id: string) => `/api/records/policies/${id}/document`;
  const state = async (id: string) => (await done(admin.get(doc(id)))) as any;
  const draft = async () =>
    (await done(
      admin.post('/api/records/policies', {
        title: `Schema policy ${++n}`,
        data: { version: '1.0', content: `Text ${n}.` },
      }),
      201,
    )) as { id: string; ref: string };
  const inReview = async () => {
    const p = await draft();
    await done(admin.post(`${doc(p.id)}/submit`, {}));
    return p;
  };
  const approved = async () => {
    const p = await inReview();
    await done(admin.post(`${doc(p.id)}/approve`, {}));
    return p;
  };
  /** What the last submission of a document told the reviewers. */
  const noteOf = (id: string) =>
    JSON.parse(
      one<{ details: string }>(
        "SELECT details FROM audit_log WHERE entity_id = ? AND action = 'document.submitted' ORDER BY ts DESC, rowid DESC LIMIT 1",
        id,
      )!.details,
    ).note;
  const reviewOf = async (id: string) => (await done(admin.get(`/api/records/policies/${id}`))).data.review_date;

  beforeAll(async () => {
    ({ app, admin } = await setup());
    reader = (await userWithRole(app, admin, 'Auditor', 'documents.reader@test.example')).client;
    writer = (await userWithRole(app, admin, 'Contributor', 'documents.writer@test.example')).client;
    const signIn = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@test.example', password: 'correct-horse-battery' },
    });
    session = { cookie: `sw_session=${signIn.cookies[0].value}`, 'x-requested-with': 'test' };
    // The administrator writes and approves alone in these tests.
    const { documents } = (await done(admin.get('/api/admin/settings'))).settings;
    await done(admin.put('/api/admin/settings', { documents: { ...documents, selfApproval: true } }));
  });
  afterAll(async () => {
    await shutdown(app);
  });

  it('submits and approves nothing whose note, number, day or switch is of the wrong kind', async () => {
    const d = await draft();
    await each(
      (body) => admin.post(`${doc(d.id)}/submit`, body),
      [
        // A body that is no object was read as an empty one: the draft went to review.
        [[], OBJECT],
        // These notes were dropped without a word.
        [{ note: 5 }, 'note must be text'],
        [{ note: ['For you'] }, 'note must be text'],
        [{ note: true }, 'note must be text'],
      ],
    );
    expect((await state(d.id)).status).toBe('draft');

    const r = await inReview();
    await each(
      (body) => admin.post(`${doc(r.id)}/approve`, body),
      [
        // This approved the document, with the number of the draft.
        [[], OBJECT],
        // These were published as the versions "2", "1.1", "true" and "[object Object]". A number loses what makes a
        // version number: 1.10 arrives as 1.1.
        [{ version: 2 }, 'version must be text'],
        [{ version: 1.1 }, 'version must be text'],
        [{ version: true }, 'version must be text'],
        [{ version: { v: 2 } }, 'version must be text'],
        [{ version: ['2.0'] }, 'version must be text'],
        // A note that is no text was left out of the sealed decision.
        [{ version: '2.0', changeNote: 5 }, 'changeNote must be text'],
        [{ version: '2.0', changeNote: ['a'] }, 'changeNote must be text'],
        // "no" and 0 made a major version, which asks everybody to acknowledge again.
        [{ version: '2.0', major: 'no' }, 'major must be true or false'],
        [{ version: '2.0', major: 'false' }, 'major must be true or false'],
        [{ version: '2.0', major: 0 }, 'major must be true or false'],
        // A day that is no text counted as today.
        [{ version: '2.0', effectiveFrom: 20260201 }, 'effectiveFrom must be text'],
        [{ version: '2.0', effectiveFrom: ['2026-02-01'] }, 'effectiveFrom must be text'],
        [{ version: '2.0', effectiveFrom: true }, 'effectiveFrom must be text'],
        [{ version: '2.0', effectiveFrom: '01.02.2026' }, `effectiveFrom ${DATE}`],
        [{ version: '2.0', override: 5 }, 'override must be text'],
        [{ version: '2.0', override: ['d.3 is down'] }, 'override must be text'],
      ],
    );
    const still = await state(r.id);
    expect(still).toMatchObject({ status: 'review', current: null, versions: [] });
    expect(still.decisions).toEqual([]);
  });

  it('revises, retires and confirms nothing whose reason, day or switch is of the wrong kind', async () => {
    const a = await approved();
    const was = await state(a.id);
    const review = await reviewOf(a.id);
    await each(
      (body) => admin.post(`${doc(a.id)}/revise`, body),
      [
        [[], OBJECT],
        // "true" and "yes" started the revision with the next number, not with the one of d.3.
        [{ fromSource: 'true' }, 'fromSource must be true or false'],
        [{ fromSource: 'yes' }, 'fromSource must be true or false'],
        [{ fromSource: 1 }, 'fromSource must be true or false'],
      ],
    );
    await each(
      (body) => admin.post(`${doc(a.id)}/retire`, body),
      [
        [[], OBJECT],
        [{}, 'reason is required'],
        [{ reason: null }, 'reason must be text'],
        [{ reason: 12345 }, 'reason must be text'],
        [{ reason: ['Replaced by another.'] }, 'reason must be text'],
      ],
    );
    await refused(bare(`${doc(a.id)}/retire`), 'reason is required', 'no body');
    await each(
      (body) => admin.post(`${doc(a.id)}/confirm`, body),
      [
        // This confirmed the document for a year.
        [[], OBJECT],
        // And so did a day that is no text.
        [{ nextReview: 20270201 }, 'nextReview must be text'],
        [{ nextReview: ['2027-02-01'] }, 'nextReview must be text'],
        [{ nextReview: true }, 'nextReview must be text'],
        [{ nextReview: 'abc' }, `nextReview ${DATE}`],
        [{ nextReview: '01.02.2099' }, `nextReview ${DATE}`],
        // A note that is no text was left out of the sealed confirmation.
        [{ note: 5 }, 'note must be text'],
        [{ note: { a: 1 } }, 'note must be text'],
      ],
    );
    const still = await state(a.id);
    expect(still.status).toBe('approved');
    expect(still.working).toEqual(was.working);
    expect(still.decisions).toEqual(was.decisions);
    expect(await reviewOf(a.id)).toBe(review);
  });

  it('names what was sent when a day is one the calendar does not have', async () => {
    const r = await inReview();
    const approve = (effectiveFrom: string) => admin.post(`${doc(r.id)}/approve`, { version: '2.0', effectiveFrom });
    // The answer was "Validation failed" with `approved_on`, a field of the record the request does not name.
    await refused(approve('2026-02-30'), `effectiveFrom ${DATE}`, '30th of February');
    await refused(approve('2025-02-29'), `effectiveFrom ${DATE}`, 'no leap year');
    // And for month 13 that the day cannot be in the future.
    await refused(approve('2026-13-01'), `effectiveFrom ${DATE}`, 'month 13');
    expect((await done(approve('2024-02-29'))).current.effective_from).toBe('2024-02-29');

    const a = await approved();
    const year = Number(today.slice(0, 4)) + 1;
    const leap = [1, 2, 3, 4].map((i) => year + i).find((y) => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0))!;
    const confirm = (nextReview: string) => admin.post(`${doc(a.id)}/confirm`, { nextReview });
    // The answer was "Validation failed" with `review_date`.
    await refused(confirm(`${year}-02-30`), `nextReview ${DATE}`, '30th of February');
    await refused(confirm(`${year}-13-01`), `nextReview ${DATE}`, 'month 13');
    await refused(confirm(`${leap + 1}-02-29`), `nextReview ${DATE}`, 'no leap year');
    await done(confirm(`${leap}-02-29`));
    expect(await reviewOf(a.id)).toBe(`${leap}-02-29`);
    expect((await state(a.id)).decisions.filter((x: { kind: string }) => x.kind === 'document.confirmed')).toHaveLength(
      1,
    );
  });

  it('goes on saying in the words of the service what a number, a day and a reason must be', async () => {
    const d = await draft();
    const NUMBER = 'version: give the version number, at most 40 characters';
    await says(admin.post(`${doc(d.id)}/withdraw`, {}), 409, 'The document is not in review');
    await says(admin.post(`${doc(d.id)}/approve`, {}), 409, 'Only a document in review can be approved');
    await says(admin.post(`${doc(d.id)}/revise`, {}), 409, 'Only an approved document can be revised');
    await says(admin.post(`${doc(d.id)}/discard`, {}), 409, 'Only a draft with a version in force can be discarded');
    await says(
      admin.post(`${doc(d.id)}/retire`, { reason: 'Replaced by another.' }),
      409,
      'Only an approved document can be retired',
    );
    await says(
      admin.post(`${doc(d.id)}/confirm`, {}),
      409,
      'Only an approved document with a version in force can be confirmed',
    );
    await done(admin.post(`${doc(d.id)}/submit`, {}));
    await says(admin.post(`${doc(d.id)}/submit`, {}), 409, 'Only a draft can be submitted for review');
    await each(
      (body) => admin.post(`${doc(d.id)}/approve`, body),
      [
        [{ version: '' }, NUMBER],
        [{ version: '   ' }, NUMBER],
        [{ version: 'v'.repeat(41) }, NUMBER],
        [
          { version: '2.0', effectiveFrom: day(1) },
          'effectiveFrom: a version is in force from its approval on, so the date cannot be in the future',
        ],
      ],
    );
    expect((await state(d.id)).status).toBe('review');
    await done(admin.post(`${doc(d.id)}/approve`, { version: 'v'.repeat(40) }));

    // A number that was published once is never given again.
    await done(admin.post(`${doc(d.id)}/revise`, {}));
    await done(admin.patch(`/api/records/policies/${d.id}`, { data: { content: 'Changed.' } }));
    await done(admin.post(`${doc(d.id)}/submit`, {}));
    await refused(
      admin.post(`${doc(d.id)}/approve`, { version: 'v'.repeat(40) }),
      `version: ${'v'.repeat(40)} was published already. Give a new number.`,
      'again',
    );

    const a = await approved();
    await each(
      (body) => admin.post(`${doc(a.id)}/retire`, body),
      [
        [{ reason: '' }, 'reason: say why the document is retired'],
        [{ reason: 'abc' }, 'reason: say why the document is retired'],
        [{ reason: 'abcd  ' }, 'reason: say why the document is retired'],
      ],
    );
    await each(
      (body) => admin.post(`${doc(a.id)}/confirm`, body),
      [
        [{ nextReview: today }, 'nextReview must be a date after today'],
        [{ nextReview: day(-1) }, 'nextReview must be a date after today'],
      ],
    );
    await refused(
      admin.post(`${doc(a.id)}/revise`, { fromSource: true }),
      'The document has no source document in d.3',
      'no source',
    );
    expect((await state(a.id)).status).toBe('approved');

    // A register that is not under document control, a record there is none of, and a version of another document.
    const risk = await done(
      admin.post('/api/records/risks', { title: 'No document', data: { likelihood: 2, impact: 2 } }),
      201,
    );
    const riskDoc = `/api/records/risks/${risk.id}/document`;
    await refused(admin.get(riskDoc), 'risks is not a controlled document register', 'risk');
    await refused(admin.post(`${riskDoc}/submit`, {}), 'risks is not a controlled document register', 'risk');
    await says(admin.get(doc('none-such')), 404, 'Record not found');
    await says(admin.post(`${doc('none-such')}/submit`, {}), 404, 'Record not found');
    const other = await approved();
    const version = (await state(other.id)).versions[0].id;
    await says(admin.get(`${doc(a.id)}/versions/${version}`), 404, 'Version not found');
    await says(admin.get(`${doc(a.id)}/versions/none-such`), 404, 'Version not found');
  });

  it('takes what the pages send, and null or nothing where a part may be left out', async () => {
    // The page: a note for the reviewers, then number, kind, note and day of the approval.
    const p = await draft();
    expect((await done(admin.post(`${doc(p.id)}/submit`, { note: '  For you  ', more: 1 }))).status).toBe('review');
    expect(noteOf(p.id)).toBe('For you');
    const first = await done(
      admin.post(`${doc(p.id)}/approve`, {
        version: ' 1.0 ',
        major: false,
        changeNote: ' First release ',
        effectiveFrom: today,
      }),
    );
    expect(first.current).toMatchObject({
      version: '1.0',
      major: false,
      change_note: 'First release',
      effective_from: today,
    });
    expect(first.published).toBe(first.current.id);
    expect(first.offerCampaign).toBeNull();
    expect(first.decisions[0]).toMatchObject({ kind: 'document.approved', reason: 'First release' });
    const full = await done(admin.get(`${doc(p.ref)}/versions/${first.current.id}`));
    expect(full).toMatchObject({
      version: '1.0',
      major: false,
      change_note: 'First release',
      content: expect.any(String),
    });

    // The confirmation at the review, as the page sends it and with nothing in it.
    const confirmed = await done(admin.post(`${doc(p.id)}/confirm`, { nextReview: day(200), note: '' }));
    expect(confirmed.decisions[0]).toMatchObject({ kind: 'document.confirmed', reason: '' });
    expect(await reviewOf(p.id)).toBe(day(200));
    await done(admin.post(`${doc(p.id)}/confirm`, { nextReview: '', note: null, version: '9' }));
    const inAYear = `${Number(today.slice(0, 4)) + 1}${today.slice(4) === '-02-29' ? '-02-28' : today.slice(4)}`;
    expect(await reviewOf(p.id)).toBe(inAYear);
    await done(admin.post(`${doc(p.id)}/confirm`, { nextReview: day(100), note: ' Still right ' }));
    expect((await state(p.id)).decisions[0]).toMatchObject({ kind: 'document.confirmed', reason: 'Still right' });
    await done(bare(`${doc(p.id)}/confirm`));
    await done(admin.post(`${doc(p.id)}/confirm`, { nextReview: null }));
    expect(await reviewOf(p.id)).toBe(inAYear);

    // A revision is started and discarded without a body, as the buttons do it.
    expect(await done(bare(`${doc(p.id)}/revise`))).toMatchObject({ status: 'draft', working: { version: '1.1' } });
    expect(await done(bare(`${doc(p.id)}/discard`))).toMatchObject({ status: 'approved', working: { version: '1.0' } });
    for (const fromSource of [null, false]) {
      expect((await done(admin.post(`${doc(p.id)}/revise`, { fromSource }))).status).toBe('draft');
      await done(admin.post(`${doc(p.id)}/discard`, { more: 1 }));
    }

    // Null where a part may be left out: the number of the draft, a major version, today.
    await done(admin.post(`${doc(p.id)}/revise`, {}));
    await done(admin.patch(`/api/records/policies/${p.id}`, { data: { content: 'Changed.' } }));
    await done(admin.post(`${doc(p.id)}/submit`, { note: null }));
    expect(noteOf(p.id)).toBe('');
    await done(bare(`${doc(p.id)}/withdraw`));
    await done(bare(`${doc(p.id)}/submit`));
    const second = await done(
      admin.post(`${doc(p.id)}/approve`, {
        version: null,
        major: null,
        changeNote: null,
        effectiveFrom: null,
        override: null,
        status: 'retired',
      }),
    );
    expect(second.status).toBe('approved');
    expect(second.current).toMatchObject({ version: '1.1', major: true, change_note: '', effective_from: today });
    expect(second.versions).toHaveLength(2);

    // Nothing at all, an empty day, and a day in the past.
    const q = await inReview();
    expect((await done(bare(`${doc(q.id)}/approve`))).current).toMatchObject({ version: '1.0', major: true });
    const e = await inReview();
    const past = await done(
      admin.post(`${doc(e.ref)}/approve`, { effectiveFrom: '', override: 'Because d.3 is down today' }),
    );
    expect(past.current.effective_from).toBe(today);
    const y = await inReview();
    expect((await done(admin.post(`${doc(y.id)}/approve`, { effectiveFrom: day(-1) }))).current.effective_from).toBe(
      day(-1),
    );

    // Retiring, with the reason sealed as it was typed, without the spaces around it.
    const retired = await done(
      admin.post(`${doc(p.id)}/retire`, { reason: '  Replaced by another.  ', status: 'draft' }),
    );
    expect(retired).toMatchObject({ status: 'retired', current: null });
    expect(retired.decisions[0]).toMatchObject({ kind: 'document.retired', reason: 'Replaced by another.' });
  });

  it('asks who is calling before it says what is wrong with a request', async () => {
    const r = await inReview();
    const a = await approved();
    const version = (await state(a.id)).versions[0].id;
    const nobody = client(app);
    for (const [url, body] of [
      [`${doc(r.id)}/submit`, { note: 5 }],
      [`${doc(r.id)}/withdraw`, {}],
      [`${doc(r.id)}/approve`, { major: 'no' }],
      [`${doc(a.id)}/revise`, { fromSource: 'yes' }],
      [`${doc(a.id)}/discard`, {}],
      [`${doc(a.id)}/retire`, {}],
      [`${doc(a.id)}/confirm`, { nextReview: 5 }],
    ] as const) {
      const res = await nobody.post(url, body);
      expect(res.body, url).toEqual({ error: 'Authentication required' });
      expect(res.status).toBe(401);
    }
    expect((await nobody.get(doc(a.id))).status).toBe(401);
    expect((await nobody.get(`${doc(a.id)}/versions/${version}`)).status).toBe(401);

    // Somebody who may read documents and not decide on them is told what is wrong first, and then that they may not.
    await refused(reader.post(`${doc(r.id)}/approve`, { version: 5 }), 'version must be text', 'reader');
    await refused(writer.post(`${doc(r.id)}/approve`, { major: 'no' }), 'major must be true or false', 'writer');
    await refused(
      reader.post(`${doc(a.id)}/revise`, { fromSource: 'yes' }),
      'fromSource must be true or false',
      'reader',
    );
    await refused(reader.post(`${doc(a.id)}/retire`, {}), 'reason is required', 'reader');
    await refused(reader.post(`${doc(a.id)}/confirm`, { nextReview: 5 }), 'nextReview must be text', 'reader');
    await says(
      reader.post(`${doc(r.id)}/approve`, { version: '2.0' }),
      403,
      'You may not approve documents in this register',
    );
    await says(writer.post(`${doc(r.id)}/approve`, {}), 403, 'You may not approve documents in this register');
    await says(reader.post(`${doc(a.id)}/revise`, {}), 403, 'You do not have permission to do this');
    await says(reader.post(`${doc(r.id)}/withdraw`, {}), 403, 'You do not have permission to do this');
    await says(reader.post(`${doc(a.id)}/discard`, {}), 403, 'You do not have permission to do this');
    await says(
      reader.post(`${doc(a.id)}/retire`, { reason: 'Replaced by another.' }),
      403,
      'You may not retire documents in this register',
    );
    await says(writer.post(`${doc(a.id)}/confirm`, {}), 403, 'You may not confirm documents in this register');
    // The same where the document is in another state, or there is none.
    await refused(admin.post(`${doc(a.id)}/approve`, { major: 'no' }), 'major must be true or false', 'approved');
    await refused(admin.post(`${doc(r.id)}/retire`, {}), 'reason is required', 'in review');
    await refused(admin.post(`${doc('none-such')}/confirm`, { nextReview: 5 }), 'nextReview must be text', 'unknown');
    // What a reader may: read the state and a version.
    expect((await done(reader.get(doc(a.id)))).can).toEqual({
      submit: false,
      withdraw: false,
      approve: false,
      revise: false,
      discard: false,
      retire: false,
      confirm: false,
    });
    expect((await done(reader.get(`${doc(a.id)}/versions/${version}`))).version).toBe('1.0');
    expect((await state(r.id)).status).toBe('review');
    expect((await state(a.id)).status).toBe('approved');
  });

  it('describes document control in the API reference from its schemas', async () => {
    const spec = (await admin.get('/api/openapi.json')).body;
    const base = '/api/records/{module}/{id}/document';
    const at = (path: string, method = 'post') => spec.paths[`${base}${path}`][method];
    const body = (path: string) => at(path).requestBody.content['application/json'].schema;
    const kinds = (property: { anyOf: { type: string; const?: string }[] }) =>
      property.anyOf.map((x) => (x.const === undefined ? x.type : x.const));

    expect(body('/submit').required).toBeUndefined();
    expect(Object.keys(body('/submit').properties)).toEqual(['note']);
    const approval = body('/approve');
    expect(approval.required).toBeUndefined();
    expect(Object.keys(approval.properties)).toEqual(['version', 'changeNote', 'major', 'effectiveFrom', 'override']);
    expect(kinds(approval.properties.version)).toEqual(['string', 'null']);
    expect(kinds(approval.properties.major)).toEqual(['boolean', 'null']);
    expect(approval.properties.effectiveFrom.anyOf[0]).toEqual({ type: 'string', format: 'date' });
    expect(kinds(approval.properties.effectiveFrom)).toEqual(['string', 'null', '']);
    expect(approval.properties.effectiveFrom.description).toMatch(/today at the latest/);
    expect(at('/approve').responses[200].description).toMatch(/`published`.*`offerCampaign`/);
    expect(Object.keys(body('/revise').properties)).toEqual(['fromSource']);
    expect(body('/retire').required).toEqual(['reason']);
    expect(body('/retire').properties.reason).toEqual({
      type: 'string',
      description: 'Why the document is retired, at least 5 characters. Cut after 2000',
    });
    expect(Object.keys(body('/confirm').properties)).toEqual(['nextReview', 'note']);
    expect(at('/withdraw').requestBody).toBeUndefined();
    expect(at('/discard').requestBody).toBeUndefined();
    expect(at('/versions/{vid}', 'get').parameters.map((p: { name: string }) => p.name)).toEqual([
      'module',
      'id',
      'vid',
    ]);
    expect(at('', 'get').parameters[1].description).toBe('The id of the record, or its reference such as RSK-0001');

    // Every route keeps the line it had in the reference, under Records.
    for (const [method, path, summary] of [
      [
        'get',
        '',
        'Document control of a controlled document (policies): status, version in force, published versions with seal check, reviews, decisions, d.3 source and what the current user may do',
      ],
      ['post', '/submit', 'Submit a draft for review. The reviewers set for its type each get a review in My work'],
      ['post', '/withdraw', 'Take a document in review back to draft'],
      [
        'post',
        '/approve',
        'Approve a document in review and publish it as the version in force (permission <register>.approve; not the last author unless the settings allow it). With a d.3 source document, d.3 is read again first',
      ],
      [
        'post',
        '/revise',
        'Start a revision of an approved document. The version in force stays in force until the next approval',
      ],
      ['post', '/discard', 'Discard a revision: the draft becomes the version in force again'],
      [
        'post',
        '/retire',
        'Retire an approved document: its version is withdrawn and running acknowledgement campaigns are closed',
      ],
      [
        'post',
        '/confirm',
        'Confirm at its review that the version in force still holds: a sealed confirmation and the next review date',
      ],
      ['get', '/versions/{vid}', 'The full text of one published version'],
    ] as const) {
      expect(at(path, method).summary, `${method} ${path}`).toBe(summary);
      expect(at(path, method).tags, `${method} ${path}`).toEqual(['Records']);
    }
  });
});
