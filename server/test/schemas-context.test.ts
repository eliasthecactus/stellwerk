import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { one } from '../src/db.js';
import { settle } from '../src/services/events.js';

// Continuity, data protection, exceptions and obligations say in their schema what they take. A sign-off and a
// decision are sealed with what they say, so a value of the wrong kind is refused before anything is recorded. What
// an exercise, a reason and an exception need to be taken, the services go on saying in their own words.
describe('schemas of continuity, data protection, exceptions and obligations', () => {
  let app: FastifyInstance;
  let admin: Client;
  let reader: Client;
  let writer: { id: string; client: Client };
  let session: Record<string, string>;
  let myId: string;
  let control: { id: string; ref: string };
  let activity: { id: string; ref: string };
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
  /** A call that sends no body at all, which the helpers never do. */
  const bare = async (url: string) => {
    const res = await app.inject({ method: 'POST', url, headers: session });
    return { status: res.statusCode, body: JSON.parse(res.body) };
  };
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const OBJECT = 'The body of the request must be a JSON object';
  const STATUS = 'status must be one of planned, held';
  const OUTCOME = 'outcome must be one of approved, rejected';

  const make = async (module: string, data: Record<string, unknown>, more: Record<string, unknown> = {}) =>
    (await done(
      admin.post(`/api/records/${module}`, { title: `Schema ${module} ${++n}`, data, ...more }),
      201,
    )) as Made;
  const link = async (a: string, b: string, relation: string) => {
    await done(admin.post('/api/links', { a, b, relation }), 201);
    await settle();
  };
  const plan = (more: Record<string, unknown> = {}) =>
    make('bc_plans', { kind: 'drp', exercise_frequency: 'yearly', steps: '1. Restore' }, more);
  /** A DPIA with everything a sign-off asks for, or with almost nothing. */
  const dpia = async (ready = true) => {
    const d = await make(
      'dpias',
      ready
        ? {
            necessity: 'Needed for limits.',
            risks_to_subjects: 'Wrong refusals.',
            measures: 'Human review.',
            residual_risk: 'medium',
          }
        : { necessity: 'Needed.' },
    );
    if (ready) await link(d.id, activity.id, 'related');
    return d;
  };
  /** A requested exception, with the control it deviates from or without one. */
  const exception = async (linked = true) => {
    const e = await make('exceptions', { description: 'x', reason: 'y', valid_until: day(90) });
    if (linked) await link(e.id, control.id, 'exempts');
    return e;
  };
  const exercisesOf = async (id: string) => (await done(admin.get(`/api/bc_plans/${id}/exercises`))) as any[];
  const kind = { kind: 'tabletop' };

  beforeAll(async () => {
    ({ app, admin } = await setup());
    reader = (await userWithRole(app, admin, 'Auditor', 'context.reader@test.example')).client;
    writer = await userWithRole(app, admin, 'Contributor', 'context.writer@test.example');
    const signIn = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@test.example', password: 'correct-horse-battery' },
    });
    session = { cookie: `sw_session=${signIn.cookies[0].value}`, 'x-requested-with': 'test' };
    myId = one<{ id: string }>("SELECT id FROM users WHERE email = 'admin@test.example'")!.id;
    // The administrator asks for exceptions and decides on them alone in these tests.
    await done(admin.put('/api/admin/settings', { exceptions: { maxMonths: 12, selfApproval: true } }));
    const found = (await done(admin.get('/api/records/controls?q=A.8.5'))).items as any[];
    control = found.find((c) => c.data.code === 'A.8.5' || c.title.startsWith('A.8.5'));
    activity = await make('processing_activities', { role: 'controller', purpose: 'Testing' });
  });
  afterAll(async () => {
    await shutdown(app);
  });

  it('records no exercise whose title, status, owner or fields are of the wrong kind', async () => {
    const p = await plan();
    await each(
      (body) => admin.post(`/api/bc_plans/${p.id}/exercises`, body),
      [
        [[], OBJECT],
        // 0 and false counted as no title: the exercise was recorded as "Exercise of BCP-…".
        [{ title: 0, data: kind }, 'title must be text'],
        [{ title: false, data: kind }, 'title must be text'],
        // These answered `title is required`, although there was one.
        [{ title: 5, data: kind }, 'title must be text'],
        [{ title: ['Tabletop'], data: kind }, 'title must be text'],
        [{ status: null, data: kind }, STATUS],
        [{ status: '', data: kind }, STATUS],
        // An exercise is planned or held here. Cancelling one is a change of the record.
        [{ status: 'cancelled', data: kind }, STATUS],
        [{ status: 'HELD', data: kind }, STATUS],
        [{ status: 5, data: kind }, STATUS],
        [{ status: ['held'], data: kind }, STATUS],
        // These answered `owner_id: unknown user`.
        [{ owner_id: 5, data: kind }, 'owner_id must be text'],
        [{ owner_id: [myId], data: kind }, 'owner_id must be text'],
        [{ owner_id: false, data: kind }, 'owner_id must be text'],
        [{ data: 'x' }, 'data must be an object'],
        [{ data: [] }, 'data must be an object'],
        [{ data: 5 }, 'data must be an object'],
      ],
    );
    expect(await exercisesOf(p.id)).toEqual([]);
  });

  it('signs off no DPIA and decides no exception with something of the wrong kind', async () => {
    const d = await dpia();
    await each(
      (body) => admin.post(`/api/dpias/${d.id}/sign-off`, body),
      [
        // A body that is no object was read as an empty one: the DPIA was signed off.
        [[], OBJECT],
        // And so it was with these, with the reason left out of the sealed decision.
        [{ reason: 5 }, 'reason must be text'],
        [{ reason: 0 }, 'reason must be text'],
        [{ reason: ['Acceptable.'] }, 'reason must be text'],
        [{ reason: { text: 'Acceptable.' } }, 'reason must be text'],
        [{ reason: true }, 'reason must be text'],
      ],
    );
    const unsigned = await done(admin.get(`/api/dpias/${d.id}/sign-off`));
    expect(unsigned.decisions).toEqual([]);
    expect(unsigned.status).toBe('draft');

    const e = await exception();
    await each(
      (body) => admin.post(`/api/exceptions/${e.id}/decision`, body),
      [
        [[], OBJECT],
        [{}, 'outcome is required'],
        [{ reason: 'Fine for now.' }, 'outcome is required'],
        [{ outcome: null }, OUTCOME],
        [{ outcome: '' }, OUTCOME],
        [{ outcome: 'nope' }, OUTCOME],
        [{ outcome: 'APPROVED' }, OUTCOME],
        [{ outcome: 5 }, OUTCOME],
        [{ outcome: ['approved'] }, OUTCOME],
        // These approved the exception, with the reason left out of the sealed decision.
        [{ outcome: 'approved', reason: 5 }, 'reason must be text'],
        [{ outcome: 'approved', reason: ['Segmented.'] }, 'reason must be text'],
        [{ outcome: 'approved', reason: true }, 'reason must be text'],
        // These answered that a reason is needed to reject, although there was one.
        [{ outcome: 'rejected', reason: 12345 }, 'reason must be text'],
        [{ outcome: 'rejected', reason: ['Not needed any more.'] }, 'reason must be text'],
      ],
    );
    await refused(bare(`/api/exceptions/${e.id}/decision`), 'outcome is required', 'no body');
    const open = await done(admin.get(`/api/exceptions/${e.id}/approval`));
    expect(open.decisions).toEqual([]);
    expect(open.status).toBe('requested');
  });

  it('goes on saying in the words of the services what an exercise, a sign-off and a decision need', async () => {
    const p = await plan();
    const ex = `/api/bc_plans/${p.id}/exercises`;
    await refused(admin.post(ex, { title: 't'.repeat(301), data: kind }), 'title is too long', 'title');
    await refused(admin.post(ex, { owner_id: 'none-such', data: kind }), 'owner_id: unknown user', 'owner');
    for (const body of [{}, { data: null }, { data: {} }, { title: 'No kind' }]) {
      const res = await admin.post(ex, body);
      expect(res.body, JSON.stringify(body)).toEqual({ error: 'Validation failed', details: ['kind: is required'] });
      expect(res.status).toBe(400);
    }
    const none = await bare(ex);
    expect(none.body).toEqual({ error: 'Validation failed', details: ['kind: is required'] });
    const wrong = await admin.post(ex, { data: { kind: 'nope' } });
    expect(wrong.status).toBe(400);
    expect(wrong.body.details[0]).toMatch(/^kind: must be one of walkthrough, tabletop/);
    expect(await exercisesOf(p.id)).toEqual([]);
    await says(admin.post('/api/bc_plans/none-such/exercises', { data: kind }), 404, 'Record not found');
    await says(admin.post(`/api/bc_plans/${control.id}/exercises`, { data: kind }), 404, 'Record not found');

    const half = await dpia(false);
    await refused(
      admin.post(`/api/dpias/${half.id}/sign-off`, {}),
      'Before the sign-off, fill in: risks_to_subjects, measures, residual_risk, processing_activities',
      'not ready',
    );
    const d = await dpia();
    await refused(admin.post(`/api/dpias/${d.id}/sign-off`, { reason: 'r'.repeat(4001) }), 'reason is too long', 4001);
    await says(writer.client.post(`/api/dpias/${d.id}/sign-off`, {}), 403, 'You may not sign off DPIAs');
    await says(admin.post('/api/dpias/none-such/sign-off', {}), 404, 'Record not found');
    expect((await done(admin.get(`/api/dpias/${d.id}/sign-off`))).decisions).toEqual([]);

    const e = await exception();
    const decide = `/api/exceptions/${e.id}/decision`;
    await each(
      (body) => admin.post(decide, body),
      [
        [{ outcome: 'rejected' }, 'reason: say why the exception is rejected'],
        [{ outcome: 'rejected', reason: null }, 'reason: say why the exception is rejected'],
        [{ outcome: 'rejected', reason: '' }, 'reason: say why the exception is rejected'],
        [{ outcome: 'rejected', reason: 'abcd  ' }, 'reason: say why the exception is rejected'],
        [{ outcome: 'rejected', reason: 'r'.repeat(4001) }, 'reason is too long'],
        [{ outcome: 'approved', reason: 'r'.repeat(4001) }, 'reason is too long'],
      ],
    );
    await says(reader.post(decide, { outcome: 'approved' }), 403, 'You may not decide on exceptions');
    await says(writer.client.post(decide, { outcome: 'approved' }), 403, 'You may not decide on exceptions');
    await refused(
      admin.post(`/api/exceptions/${e.id}/renew`, {}),
      'Only an approved or expired exception can be renewed',
      'requested',
    );
    const loose = await exception(false);
    await refused(
      admin.post(`/api/exceptions/${loose.id}/decision`, { outcome: 'approved' }),
      'Link the policies, controls or vulnerabilities the exception deviates from (relation "exempts") before approving it',
      'nothing exempted',
    );
    await done(admin.post(decide, { outcome: 'approved' }));
    await refused(admin.post(decide, { outcome: 'approved' }), 'Only a requested exception can be decided', 'again');
    await says(admin.post('/api/exceptions/none-such/decision', { outcome: 'approved' }), 404, 'Record not found');
    await says(admin.post(`/api/exceptions/${control.id}/renew`, {}), 404, 'Record not found');
    for (const url of [
      '/api/bia/none-such/readiness',
      `/api/bia/${p.id}/readiness`,
      '/api/bc_plans/none-such/exercises',
      '/api/dpias/none-such/sign-off',
      '/api/processing_activities/none-such/dpia',
      '/api/assets/none-such/protection',
      '/api/exceptions/none-such/approval',
      '/api/obligations/none-such/coverage',
      '/api/records/controls/none-such/exceptions',
      `/api/records/risks/${control.id}/exceptions`,
    ])
      await says(admin.get(url), 404, 'Record not found');
  });

  it('takes what the pages send, and null or nothing where a part may be left out', async () => {
    // The dialog of a plan: an exercise that was held, and one that is planned.
    const p = await plan();
    const ex = `/api/bc_plans/${p.id}/exercises`;
    const held = await done(
      admin.post(ex, {
        title: 'Tabletop IT recovery',
        status: 'held',
        data: { kind: 'tabletop', held_on: day(0), achieved_rto_hours: 4, result: 'passed' },
      }),
      201,
    );
    expect(held).toMatchObject({ title: 'Tabletop IT recovery', status: 'held', owner_id: null });
    expect(held.ref).toMatch(/^BCX-/);
    expect(held.data).toMatchObject({ kind: 'tabletop', held_on: day(0), achieved_rto_hours: 4, result: 'passed' });
    await done(
      admin.post(ex, { title: '  Restore test  ', status: 'planned', data: { kind: 'restore', planned_for: day(30) } }),
      201,
    );
    // Without a title, or with null or empty text as one, the exercise is named after the plan.
    for (const body of [
      { data: kind },
      { title: null, status: 'planned', owner_id: null, data: kind },
      { title: '', data: kind },
    ])
      expect(await done(admin.post(ex, body), 201)).toMatchObject({ title: `Exercise of ${p.ref}`, status: 'planned' });
    // Properties nobody knows are dropped: who may see the exercise is not said here.
    const more = await done(
      admin.post(`/api/bc_plans/${p.ref}/exercises`, { data: kind, ref: 'X-1', restricted_to: ['g'], more: 1 }),
      201,
    );
    expect(more.ref).toMatch(/^BCX-/);
    expect(more.restricted_to).toBeNull();
    await settle();
    const list = await exercisesOf(p.id);
    expect(list).toHaveLength(6);
    expect(list.map((x) => x.title)).toEqual(expect.arrayContaining(['Tabletop IT recovery', 'Restore test']));
    expect(list.find((x) => x.title === 'Tabletop IT recovery')).toMatchObject({ kind: 'tabletop', result: 'passed' });
    const links = (await done(admin.get(`/api/records/bc_exercises/${held.id}`))).links ?? [];
    expect(JSON.stringify(links)).toContain(p.id);

    // The owner of the plan becomes the owner of the exercise, unless the request names one or says nobody.
    const owned = await plan({ owner_id: writer.id });
    const of = `/api/bc_plans/${owned.id}/exercises`;
    expect((await done(admin.post(of, { data: kind }), 201)).owner_id).toBe(writer.id);
    expect((await done(admin.post(of, { owner_id: null, data: kind }), 201)).owner_id).toBe(writer.id);
    expect((await done(admin.post(of, { owner_id: '', data: kind }), 201)).owner_id).toBeNull();
    expect((await done(admin.post(of, { owner_id: myId, data: kind }), 201)).owner_id).toBe(myId);
    // Somebody who may create exercises records one, with a status and an owner.
    const theirs = await done(writer.client.post(of, { status: 'held', owner_id: myId, data: kind }), 201);
    expect(theirs).toMatchObject({ status: 'held', owner_id: myId });

    // A sign-off without a word, with none at all, and with a reason as it was typed.
    const d = await dpia();
    const sign = `/api/dpias/${d.id}/sign-off`;
    const first = await done(admin.post(sign, {}));
    expect(first.decision).toMatchObject({ kind: 'dpia.signed', outcome: 'signed_off', reason: '', sealValid: true });
    expect(first.state.status).toBe('signed_off');
    expect((await done(bare(sign))).decision.reason).toBe('');
    expect((await done(admin.post(sign, { reason: null }))).decision.reason).toBe('');
    expect(
      (await done(admin.post(sign, { reason: '  Acceptable.  ', outcome: 'consultation' }))).decision,
    ).toMatchObject({
      outcome: 'signed_off',
      reason: 'Acceptable.',
    });
    // The 4000 characters are counted without the spaces around them.
    expect(
      (await done(admin.post(`/api/dpias/${d.ref}/sign-off`, { reason: ` ${'r'.repeat(4000)} ` }))).decision.reason,
    ).toHaveLength(4000);
    // Signing off again replaces the sign-off before.
    expect((await done(admin.get(sign))).decisions.filter((x: { revoked_at: unknown }) => !x.revoked_at)).toHaveLength(
      1,
    );

    // The decision as the page sends it: the outcome, and a reason that may be empty to approve.
    const e = await exception();
    const approved = await done(admin.post(`/api/exceptions/${e.id}/decision`, { outcome: 'approved', reason: '' }));
    expect(approved.decision).toMatchObject({
      kind: 'exception.approved',
      outcome: 'approved',
      reason: '',
      sealValid: true,
    });
    expect(approved.state.status).toBe('approved');
    const e2 = await exception();
    expect(
      (
        await done(
          admin.post(`/api/exceptions/${e2.ref}/decision`, { outcome: 'approved', reason: null, validUntil: day(900) }),
        )
      ).decision.valid_until,
    ).toBe(day(90));
    const e3 = await exception(false);
    const rejected = await done(
      admin.post(`/api/exceptions/${e3.id}/decision`, { outcome: 'rejected', reason: '  Not needed any more.  ' }),
    );
    expect(rejected.decision).toMatchObject({ kind: 'exception.rejected', reason: 'Not needed any more.' });
    expect(rejected.state.status).toBe('rejected');
    const e4 = await exception();
    expect(
      (await done(admin.post(`/api/exceptions/${e4.id}/decision`, { outcome: 'approved', reason: '  Segmented.  ' })))
        .decision.reason,
    ).toBe('Segmented.');

    // Renewing takes no body, and passes one over.
    const again = await done(bare(`/api/exceptions/${e.id}/renew`), 201);
    expect(again).toMatchObject({ status: 'requested' });
    expect(again.ref).toMatch(/^EXC-/);
    expect(again.id).not.toBe(e.id);
    expect((await done(admin.post(`/api/exceptions/${e.ref}/renew`, { title: 'Other' }), 201)).title).not.toBe('Other');
    expect((await done(writer.client.post(`/api/exceptions/${e.id}/renew`, {}), 201)).status).toBe('requested');
    // The exceptions of the control, for somebody who may read them.
    const exempting = await done(reader.get(`/api/records/controls/${control.ref}/exceptions`));
    expect(exempting.map((x: { id: string }) => x.id)).toEqual(expect.arrayContaining([e.id, e2.id, again.id]));

    // The starter list of obligations, added once.
    const starter = await done(admin.get('/api/obligations/starter'));
    expect(starter.items.length).toBeGreaterThan(0);
    const added = await done(bare('/api/obligations/starter'));
    expect(added).toEqual({ added: starter.items.length, checked: starter.checked });
    expect(await done(admin.post('/api/obligations/starter', { more: 1 }))).toEqual({
      added: 0,
      checked: starter.checked,
    });
    const law = await make('obligations', { kind: 'law' });
    expect(await done(admin.get(`/api/obligations/${law.ref}/coverage`))).toBeNull();
  });

  it('asks who is calling before it says what is wrong with a request', async () => {
    const p = await plan();
    const d = await dpia();
    const e = await exception();
    const bia = await make('bia', { criticality: 'critical', rto_hours: 8, rpo_hours: 4, mtd_hours: 24 });
    const asset = await make('assets', { type: 'application' });
    const law = await make('obligations', { kind: 'law' });
    const nobody = client(app);
    for (const [url, body] of [
      [`/api/bc_plans/${p.id}/exercises`, { status: 5 }],
      [`/api/dpias/${d.id}/sign-off`, { reason: 5 }],
      [`/api/exceptions/${e.id}/decision`, {}],
      [`/api/exceptions/${e.id}/renew`, {}],
      ['/api/obligations/starter', {}],
    ] as const) {
      const res = await nobody.post(url, body);
      expect(res.body, url).toEqual({ error: 'Authentication required' });
      expect(res.status).toBe(401);
    }
    const reads = [
      `/api/bia/${bia.id}/readiness`,
      `/api/bc_plans/${p.id}/exercises`,
      `/api/dpias/${d.id}/sign-off`,
      `/api/processing_activities/${activity.id}/dpia`,
      `/api/assets/${asset.id}/protection`,
      `/api/exceptions/${e.id}/approval`,
      `/api/records/controls/${control.id}/exceptions`,
      `/api/obligations/${law.id}/coverage`,
      '/api/obligations/starter',
    ];
    for (const url of reads) expect((await nobody.get(url)).status, url).toBe(401);
    // Somebody who reads everything and decides nothing reads all of these.
    for (const url of reads) expect((await reader.get(url)).status, url).toBe(200);

    // They are told what is wrong with a request first, and then that they may not.
    await refused(reader.post(`/api/bc_plans/${p.id}/exercises`, { status: 5 }), STATUS, 'reader');
    await refused(reader.post(`/api/dpias/${d.id}/sign-off`, { reason: 5 }), 'reason must be text', 'reader');
    await refused(reader.post(`/api/exceptions/${e.id}/decision`, {}), 'outcome is required', 'reader');
    await says(
      reader.post(`/api/bc_plans/${p.id}/exercises`, { data: kind }),
      403,
      'You do not have permission to do this',
    );
    await says(reader.post(`/api/dpias/${d.id}/sign-off`, {}), 403, 'You may not sign off DPIAs');
    await says(
      reader.post(`/api/exceptions/${e.id}/decision`, { outcome: 'approved' }),
      403,
      'You may not decide on exceptions',
    );
    await says(reader.post(`/api/exceptions/${e.id}/renew`, {}), 403, 'You do not have permission to do this');
    await says(reader.post('/api/obligations/starter', {}), 403, 'You do not have permission to do this');
    // The same where there is no such record, or the exception was decided.
    await refused(admin.post('/api/bc_plans/none-such/exercises', { status: 5 }), STATUS, 'unknown');
    await refused(admin.post('/api/dpias/none-such/sign-off', { reason: 5 }), 'reason must be text', 'unknown');
    await refused(admin.post('/api/exceptions/none-such/decision', {}), 'outcome is required', 'unknown');
    await done(admin.post(`/api/exceptions/${e.id}/decision`, { outcome: 'rejected', reason: 'Not needed.' }));
    await refused(admin.post(`/api/exceptions/${e.id}/decision`, { outcome: 5 }), OUTCOME, 'decided');
    expect(await exercisesOf(p.id)).toEqual([]);
    expect((await done(admin.get(`/api/dpias/${d.id}/sign-off`))).decisions).toEqual([]);
  });

  it('describes these routes in the API reference from their schemas', async () => {
    const spec = (await admin.get('/api/openapi.json')).body;
    const at = (path: string, method = 'post') => spec.paths[path][method];
    const body = (path: string) => at(path).requestBody.content['application/json'].schema;
    const values = (property: { anyOf: { type: string; const?: string }[] }) =>
      property.anyOf.map((x) => (x.const === undefined ? x.type : x.const));

    const exercise = body('/api/bc_plans/{id}/exercises');
    expect(exercise.required).toBeUndefined();
    expect(Object.keys(exercise.properties)).toEqual(['title', 'status', 'owner_id', 'data']);
    expect(values(exercise.properties.status)).toEqual(['planned', 'held']);
    expect(values(exercise.properties.title)).toEqual(['string', 'null']);
    expect(exercise.properties.owner_id.description).toMatch(/the owner of the plan/);
    expect(exercise.properties.data.description).toMatch(/bc_exercises_data/);
    expect(Object.keys(spec.components.schemas)).toContain('bc_exercises_data');
    expect(at('/api/bc_plans/{id}/exercises').responses[201].content['application/json'].schema).toEqual({
      $ref: '#/components/schemas/Record',
    });
    expect(at('/api/bc_plans/{id}/exercises').responses[200]).toBeUndefined();
    expect(Object.keys(body('/api/dpias/{id}/sign-off').properties)).toEqual(['reason']);
    expect(body('/api/dpias/{id}/sign-off').required).toBeUndefined();
    const decision = body('/api/exceptions/{id}/decision');
    expect(decision.required).toEqual(['outcome']);
    expect(values(decision.properties.outcome)).toEqual(['approved', 'rejected']);
    expect(decision.properties.reason.description).toMatch(/Needed to reject/);
    expect(at('/api/exceptions/{id}/renew').requestBody).toBeUndefined();
    expect(Object.keys(at('/api/exceptions/{id}/renew').responses)).toEqual(['201']);
    expect(at('/api/obligations/starter').requestBody).toBeUndefined();

    // Every route keeps the line it had in the reference and its place, and says what its id is the id of.
    for (const [method, path, summary, id] of [
      [
        'get',
        '/api/bia/{id}/readiness',
        'Recovery readiness of a process: target RTO and RPO, covering plans with their designed capability, the last exercise that measured the recovery, and the verdict',
        'The id of the process, or its reference such as BIA-0001',
      ],
      [
        'get',
        '/api/bc_plans/{id}/exercises',
        'The exercises that test a continuity plan, the newest first',
        'The id of the continuity plan, or its reference such as BCP-0001',
      ],
      [
        'post',
        '/api/bc_plans/{id}/exercises',
        'Plan or record an exercise of a continuity plan: creates it and links it with "tests"',
        'The id of the continuity plan, or its reference such as BCP-0001',
      ],
      [
        'get',
        '/api/dpias/{id}/sign-off',
        'A DPIA: the processing activities and risks it covers, its sealed sign-offs, the fields changed since the last sign-off, what is missing for one, and whether the current user may sign off',
        'The id of the DPIA, or its reference such as DPI-0001',
      ],
      [
        'post',
        '/api/dpias/{id}/sign-off',
        'Sign off a DPIA (permission dpias.sign_off): a sealed decision over its text, activities and risks. With a high residual risk and no answer of the FDPIC it goes to consultation',
        'The id of the DPIA, or its reference such as DPI-0001',
      ],
      [
        'get',
        '/api/processing_activities/{id}/dpia',
        'Whether a processing activity needs a DPIA, by which rule, and the DPIAs linked to it with their sign-off',
        'The id of the processing activity, or its reference such as PRA-0001',
      ],
      [
        'get',
        '/api/assets/{id}/protection',
        'Protection needs of an asset per goal: the value set, the derived value and the records it comes from',
        'The id of the asset, or its reference such as AST-0001',
      ],
      [
        'get',
        '/api/exceptions/{id}/approval',
        'What an exception exempts, its sealed decisions with seal check, and whether the current user may decide',
        'The id of the exception, or its reference such as EXC-0001',
      ],
      [
        'post',
        '/api/exceptions/{id}/decision',
        'Approve or reject a requested exception (permission exceptions.approve; not the requester or owner unless the settings allow it). Writes a sealed decision',
        'The id of the exception, or its reference such as EXC-0001',
      ],
      [
        'post',
        '/api/exceptions/{id}/renew',
        'A new request with the same content and links, for an approved or expired exception that is still needed',
        'The id of the exception, or its reference such as EXC-0001',
      ],
      [
        'get',
        '/api/obligations/{id}/coverage',
        'For an obligation that names a framework: how far its requirements are rated and covered',
        'The id of the obligation, or its reference such as OBL-0001',
      ],
      [
        'get',
        '/api/obligations/starter',
        'The starter list of Swiss and EU obligations, with the day it was last checked',
        null,
      ],
      ['post', '/api/obligations/starter', 'Add the obligations of the starter list that are not there yet', null],
    ] as const) {
      expect(at(path, method).summary, `${method} ${path}`).toBe(summary);
      expect(at(path, method).tags, `${method} ${path}`).toEqual(['Assurance']);
      const params = at(path, method).parameters ?? [];
      expect(
        params.map((x: { description: string }) => x.description),
        `${method} ${path}`,
      ).toEqual(id ? [id] : []);
    }
    const exempting = at('/api/records/{module}/{id}/exceptions', 'get');
    expect(exempting.summary).toBe('The exceptions that exempt a policy or control, those in force first');
    expect(exempting.tags).toEqual(['Records']);
    expect(exempting.parameters.map((x: { name: string }) => x.name)).toEqual(['module', 'id']);
  });
});
