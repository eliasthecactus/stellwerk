import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { one } from '../src/db.js';
import { setTestSender } from '../src/services/mail.js';

// Training campaigns and access reviews say in their schema what they take. A value of the wrong kind is refused
// before anything is made, sent or recorded. What a kind of campaign needs, what a line of a list may say and what a
// decision may be, the services go on saying in their own words.
describe('schemas of campaigns', () => {
  let app: FastifyInstance;
  let admin: Client;
  let people: { id: string; client: Client }[];
  let group: { id: string };
  let training: { id: string };
  let phishing: { id: string };
  let asset: { id: string };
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
  /** A call that sends no body at all, which the helpers never do. */
  const bare = async (method: 'POST' | 'PATCH', url: string) => {
    const res = await app.inject({ method, url, headers: session });
    return { status: res.statusCode, body: JSON.parse(res.body) };
  };
  const mail = (n: number) => `campaigns.p${n}@test.example`;
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const add = (body: unknown) => admin.post('/api/campaigns', body);
  const count = () => one<{ n: number }>('SELECT COUNT(*) AS n FROM campaigns')!.n;
  const detail = async (id: string) => made(admin.get(`/api/campaigns/${id}`), 200);
  /** The people of a campaign with where each stands: `p1:assigned p2:completed`. */
  const standing = async (id: string) =>
    (await detail(id)).items
      .map((i: { email: string; status: string }) => `${i.email.slice(10, 12)}:${i.status}`)
      .sort()
      .join(' ');
  /** A training campaign that runs, for the people with these numbers. */
  const running = async (title: string, numbers: number[]) =>
    made(
      add({
        kind: 'training',
        recordId: training.id,
        title,
        users: numbers.map((n) => people[n - 1].id),
        send: true,
      }),
    );
  const itemOf = (campaign: { items: { id: string; email: string }[] }, n: number) =>
    campaign.items.find((i) => i.email === mail(n))!.id;

  beforeAll(async () => {
    ({ app, admin } = await setup());
    setTestSender(async () => {});
    people = [];
    for (const n of [1, 2, 3, 4, 5, 6]) people.push(await userWithRole(app, admin, 'Contributor', mail(n)));
    group = await made(admin.post('/api/admin/groups', { name: 'Campaign schema group', memberIds: [people[0].id] }));
    training = await made(
      admin.post('/api/records/trainings', {
        title: 'Schema training',
        status: 'active',
        data: { kind: 'elearning', pass_mark: 80 },
      }),
    );
    phishing = await made(
      admin.post('/api/records/trainings', {
        title: 'Schema simulation',
        status: 'active',
        data: { kind: 'phishing' },
      }),
    );
    asset = await made(
      admin.post('/api/records/assets', {
        title: 'Schema system',
        status: 'active',
        data: { type: 'application', access_source: 'manual', access_reviewer: mail(6) },
      }),
    );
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

  it('refuses a new campaign whose values are of the wrong kind, and makes none', async () => {
    const T = { kind: 'training', recordId: training.id };
    const A = { kind: 'access_review', recordId: asset.id };
    const before = count();
    await each(add, [
      [{}, 'kind is required'],
      // A list with one entry was read as that entry.
      [{ ...T, kind: ['training'] }, 'kind must be text'],
      [{ ...T, recordId: 5 }, 'recordId must be text'],
      // These made a campaign and left the value out, or wrote it down as text: "5", "[object Object]".
      [{ ...T, title: 5 }, 'title must be text'],
      [{ ...T, message: { a: 1 } }, 'message must be text'],
      [{ ...T, reminderDays: '7' }, 'reminderDays must be a whole number'],
      // null meant "never" and true meant "after one day".
      [{ ...T, reminderDays: null }, 'reminderDays must be a whole number'],
      [{ ...T, reminderDays: true }, 'reminderDays must be a whole number'],
      // Anything but false followed the groups, and anything but true left the campaign a draft.
      [{ ...T, followGroups: 'no' }, 'followGroups must be true or false'],
      [{ ...T, send: 'yes' }, 'send must be true or false'],
      [{ ...T, groups: group.id }, 'groups must be a list'],
      [{ ...T, users: [5] }, 'users[0] must be text'],
      [{ ...T, externals: ['a@b.example'] }, 'externals[0] must be an object'],
      [{ ...T, externals: [{ email: 'a@b.example', name: 5 }] }, 'externals[0].name must be text'],
      [{ ...T, options: 'x' }, 'options must be an object'],
      // "no" let people declare the training themselves, as if nothing had been said.
      [{ ...T, options: { selfDeclare: 'no' } }, 'options.selfDeclare must be true or false'],
      [{ ...T, options: { continuous: 'yes' } }, 'options.continuous must be true or false'],
      [{ ...A, options: { byManager: 'yes' } }, 'options.byManager must be true or false'],
      [{ kind: 'access_review', options: { byManager: true, assets: asset.id } }, 'options.assets must be a list'],
      [{ kind: 'access_review', options: { byManager: true, assets: [5] } }, 'options.assets[0] must be text'],
      [{ ...A, options: { reviewerEmail: 5 } }, 'options.reviewerEmail must be text'],
      [{ ...A, options: { externalReviewers: 'yes' } }, 'options.externalReviewers must be true or false'],
      [{ ...A, options: { privileged: 1 } }, 'options.privileged must be true or false'],
      [{ ...A, options: { http: 'x' } }, 'options.http must be an object'],
      [[], 'The body of the request must be a JSON object'],
    ]);
    await refused(bare('POST', '/api/campaigns'), 'kind is required', 'no body');
    expect(count()).toBe(before);
  });

  it('goes on saying in the words of the kind what a campaign needs', async () => {
    const T = { kind: 'training', recordId: training.id };
    await each(add, [
      [{ kind: 'bogus' }, 'Unknown kind of campaign "bogus"'],
      [{ kind: 'training' }, 'Choose the training to assign'],
      [{ kind: 'training', recordId: null }, 'Choose the training to assign'],
      [{ kind: 'training', recordId: '' }, 'Choose the training to assign'],
      [{ kind: 'access_review' }, 'Choose the system to review'],
      [{ kind: 'access_review', options: { byManager: true } }, 'Choose the systems whose access the managers review'],
      [
        { kind: 'access_review', recordId: asset.id, options: { reviewerEmail: 'nobody' } },
        'The reviewer must be an email address',
      ],
      [{ ...T, reminderDays: 91 }, 'reminderDays must be a whole number between 0 and 90'],
      [{ ...T, externals: [{ email: 'nobody' }] }, '"nobody" is not an email address'],
    ]);
    await refused(admin.get('/api/campaigns?kind=bogus'), 'Unknown kind of campaign "bogus"', 'list');
    // What says nothing is read as left out, as before.
    const plain = await made(
      add({
        ...T,
        title: null,
        message: null,
        dueDate: '',
        groups: null,
        users: null,
        externals: [{ name: 'No address' }, { email: ' Mara@Supplier.example ', name: ' Mara ' }],
        options: null,
        unknown: { deep: 1 },
      }),
    );
    expect(plain).toMatchObject({
      title: `Schema training ${new Date().getFullYear()}`,
      message: '',
      due_date: null,
      reminder_days: 7,
      follow_groups: true,
      status: 'draft',
      options: { selfDeclare: true, continuous: false },
      audience: { groups: [], users: [], externals: [{ name: 'Mara', email: 'mara@supplier.example' }] },
    });
    const set = await made(
      add({
        ...T,
        title: ' Named ',
        dueDate: null,
        reminderDays: 0,
        followGroups: false,
        groups: [group.id],
        options: { selfDeclare: false, source: 'lms', unknown: 1 },
      }),
    );
    expect(set).toMatchObject({
      title: 'Named',
      reminder_days: 0,
      follow_groups: false,
      options: { selfDeclare: false, source: 'lms' },
    });
    expect(set.options).not.toHaveProperty('unknown');
    expect(set.items).toHaveLength(1);
    expect((await admin.get('/api/campaigns?kind=')).status).toBe(200);
    expect((await admin.get('/api/campaigns?kind=training&unknown=1')).body.length).toBeGreaterThan(1);
  });

  it('takes a day the calendar has, and no other', async () => {
    const T = { kind: 'training', recordId: training.id };
    const before = count();
    for (const dueDate of ['2027-02-30', '2027-13-01', 'tomorrow', '2027-03-01T10:00'])
      await refused(add({ ...T, dueDate }), 'dueDate must be a date (YYYY-MM-DD)', dueDate);
    await refused(add({ ...T, dueDate: 5 }), 'dueDate must be text', 5);
    expect(count()).toBe(before);
    const draft = await made(add({ ...T, dueDate: '2027-03-01' }));
    expect(draft.due_date).toBe('2027-03-01');
    const change = (body: unknown) => admin.patch(`/api/campaigns/${draft.id}`, body);
    await refused(change({ dueDate: '2027-02-30' }), 'dueDate must be a date (YYYY-MM-DD)', 'change');
    expect((await detail(draft.id)).due_date).toBe('2027-03-01');
    expect((await made(change({ dueDate: '' }), 200)).due_date).toBeNull();
    // The follow-up of a simulation: the day is looked at before anybody is assigned.
    const simulation = await made(add({ kind: 'training', recordId: phishing.id }));
    const follow = (body: unknown) => admin.post(`/api/campaigns/${simulation.id}/follow-up`, body);
    await each(follow, [
      [{}, 'trainingId is required'],
      [{ trainingId: 5 }, 'trainingId must be text'],
      [{ trainingId: training.id, dueDate: '2027-02-30' }, 'dueDate must be a date (YYYY-MM-DD)'],
    ]);
    expect((await follow({ trainingId: 'nothing' })).status).toBe(404);
    expect((await follow({ trainingId: training.id, dueDate: day(14) })).status).toBe(409);
    await each(
      (body) => admin.post(`/api/campaigns/${simulation.id}/defender`, body),
      [
        [{}, 'simulationId is required'],
        [{ simulationId: ['sim-1'] }, 'simulationId must be text'],
        [{ simulationId: 'not an id!' }, 'Choose a simulation'],
      ],
    );
  });

  it('changes a campaign only with values of the right kind', async () => {
    const draft = await made(add({ kind: 'training', recordId: training.id, title: 'To change', message: 'Read it' }));
    const change = (body: unknown) => admin.patch(`/api/campaigns/${draft.id}`, body);
    await each(change, [
      // These were written down as the text "null", "a,b" and "[object Object]".
      [{ title: null }, 'title must be text'],
      [{ title: ['a', 'b'] }, 'title must be text'],
      [{ message: null }, 'message must be text'],
      [{ message: { a: 1 } }, 'message must be text'],
      [{ reminderDays: null }, 'reminderDays must be a whole number'],
      [{ followGroups: 0 }, 'followGroups must be true or false'],
      [{ options: [] }, 'options must be an object'],
      [{ options: null }, 'options must be an object'],
      [{ options: { selfDeclare: 'yes' } }, 'options.selfDeclare must be true or false'],
      [5, 'The body of the request must be a JSON object'],
      // In the words of the service, as before.
      [{ title: '  ' }, 'The title cannot be empty'],
      [{ reminderDays: -1 }, 'reminderDays must be a whole number between 0 and 90'],
    ]);
    expect(await detail(draft.id)).toMatchObject({
      title: 'To change',
      message: 'Read it',
      reminder_days: 7,
      follow_groups: true,
      options: { selfDeclare: true },
    });
    const changed = await made(
      change({
        title: ' Changed ',
        message: '',
        reminderDays: 3,
        followGroups: false,
        options: { selfDeclare: false },
        kind: 'access_review',
        send: true,
      }),
      200,
    );
    expect(changed).toMatchObject({
      kind: 'training',
      title: 'Changed',
      message: '',
      reminder_days: 3,
      follow_groups: false,
      status: 'draft',
      options: { selfDeclare: false, continuous: false },
    });
    // What is left out keeps its value, also among the options, and a call that says nothing changes nothing.
    expect((await made(change({ options: { continuous: true } }), 200)).options).toMatchObject({
      selfDeclare: false,
      continuous: true,
    });
    expect((await made(bare('PATCH', `/api/campaigns/${draft.id}`), 200)).title).toBe('Changed');

    const more = (body: unknown) => admin.post(`/api/campaigns/${draft.id}/people`, body);
    await each(more, [
      [{ users: people[0].id }, 'users must be a list'],
      [{ groups: [5] }, 'groups[0] must be text'],
      [{ externals: [null] }, 'externals[0] must be an object'],
    ]);
    expect((await detail(draft.id)).items).toHaveLength(0);
    expect((await made(more({ users: [people[0].id], groups: null }), 200)).items).toHaveLength(1);
    expect((await made(bare('POST', `/api/campaigns/${draft.id}/people`), 200)).items).toHaveLength(1);
    expect((await admin.del(`/api/campaigns/${draft.id}/items/nothing`)).status).toBe(404);
  });

  it('reminds everybody only when no one is named', async () => {
    const c = await running('To remind', [5, 6]);
    const remind = (body: unknown) => admin.post(`/api/campaigns/${c.id}/remind`, body);
    const reminders = () =>
      one<{ n: number }>('SELECT COALESCE(SUM(reminders), 0) AS n FROM campaign_items WHERE campaign_id = ?', c.id)!.n;
    // Each of these reminded everybody: a name of the wrong kind counted as no name.
    await each(remind, [
      [{ targetId: 5 }, 'targetId must be text'],
      [{ targetId: [itemOf(c, 5)] }, 'targetId must be text'],
      [{ targetId: { id: itemOf(c, 5) } }, 'targetId must be text'],
      [{ targetId: false }, 'targetId must be text'],
      [[], 'The body of the request must be a JSON object'],
    ]);
    expect(reminders()).toBe(0);
    expect((await made(remind({ targetId: itemOf(c, 5) }), 200)).sent).toBe(1);
    expect((await made(remind({ targetId: 'nothing' }), 200)).sent).toBe(0);
    for (const all of [{}, { targetId: '' }, { targetId: null }]) expect((await made(remind(all), 200)).sent).toBe(2);
    expect((await made(bare('POST', `/api/campaigns/${c.id}/remind`), 200)).sent).toBe(2);

    const close = (body: unknown) => admin.post(`/api/campaigns/${c.id}/close`, body);
    await each(close, [
      [{ force: 'yes' }, 'force must be true or false'],
      [{ force: 1 }, 'force must be true or false'],
      [{ force: null }, 'force must be true or false'],
    ]);
    expect((await detail(c.id)).status).toBe('active');
    // A training has no work that keeps it open, so it closes without a word about it.
    expect((await made(bare('POST', `/api/campaigns/${c.id}/close`), 200)).status).toBe('closed');
  });

  it('records completions only when a dry run is said as true or false', async () => {
    const c = await running('To record', [1, 2, 3, 4]);
    const record = (body: unknown) => admin.post(`/api/campaigns/${c.id}/items/complete`, body);
    const line = { email: mail(1) };
    // Anything but true recorded for real: somebody who asked for a dry run with "yes" got none.
    await each(record, [
      [{ items: [line], dryRun: 'yes' }, 'dryRun must be true or false'],
      [{ items: [line], dryRun: 1 }, 'dryRun must be true or false'],
      [{ items: [line], dryRun: null }, 'dryRun must be true or false'],
      [{ items: [line], addMissing: 'yes' }, 'addMissing must be true or false'],
      [{ items: [line], source: 5 }, 'source must be text'],
      [{}, 'items is required'],
      [{ items: line }, 'items must be a list'],
      // A line that is no line. The second of these was reported with an error of the server in its words.
      [{ items: [line, 5] }, 'items[1] must be an object'],
      [{ items: [null] }, 'items[0] must be an object'],
      [{ items: [line, { email: 5 }] }, 'items[1].email must be text'],
      // A list with one number in it was read as that number.
      [{ items: [{ ...line, score: [85] }] }, 'items[0].score must be a number or text'],
      [{ items: [{ ...line, passed: {} }] }, 'items[0].passed must be true or false or text or a number'],
      [{ items: [{ ...line, status: 5 }] }, 'items[0].status must be text'],
      [{ items: [{ ...line, completed_on: 5 }] }, 'items[0].completed_on must be text'],
      [{ items: [{ ...line, note: 5 }] }, 'items[0].note must be text'],
      [{ items: [] }, 'Nothing to record'],
    ]);
    expect(await standing(c.id)).toBe('p1:assigned p2:assigned p3:assigned p4:assigned');

    // A line that says something the service cannot read is reported, and the others are recorded.
    const body = {
      items: [
        { email: ` ${mail(1).toUpperCase()} `, score: '85 %', completed_on: '2026-12-01T10:00:00Z', note: 'In class' },
        { email: mail(2), score: 'abc' },
        { email: mail(3), passed: 'no', status: null, score: null },
        { email: mail(4), passed: 1, completed_on: '' },
        { email: 'nobody@x.example' },
        { completed_on: '2026-12-01' },
      ],
      source: 'moodle',
    };
    const tried = await made(record({ ...body, dryRun: true }), 200);
    expect(tried.dryRun).toBe(true);
    expect(await standing(c.id)).toBe('p1:assigned p2:assigned p3:assigned p4:assigned');
    const done = await made(record(body), 200);
    expect(done.rows.map((r: { action: string; errors: string[] }) => [r.action, ...r.errors])).toEqual([
      ['complete'],
      ['error', 'score "abc" is not a percentage'],
      ['complete'],
      ['complete'],
      ['not_assigned'],
      ['error', 'no email address'],
    ]);
    expect(await standing(c.id)).toBe('p1:completed p2:assigned p3:failed p4:completed');

    const fromCsv = (body: unknown) => admin.post(`/api/campaigns/${c.id}/import`, body);
    const csv = `email,score\n${mail(2)},90`;
    await each(fromCsv, [
      [{}, 'csv is required'],
      [{ csv: ['email', mail(2)] }, 'csv must be text'],
      [{ csv, dryRun: 'no' }, 'dryRun must be true or false'],
      [{ csv, addMissing: 1 }, 'addMissing must be true or false'],
      [{ csv: '' }, 'Paste or upload a CSV with a header row'],
      [{ csv: 'name\nx' }, 'The CSV needs a column "email"'],
    ]);
    // Without a word about it, an import only says what would change.
    expect((await made(fromCsv({ csv }), 200)).dryRun).toBe(true);
    expect(await standing(c.id)).toBe('p1:completed p2:assigned p3:failed p4:completed');
    expect((await made(fromCsv({ csv, dryRun: false }), 200)).dryRun).toBe(false);
    expect(await standing(c.id)).toBe('p1:completed p2:completed p3:failed p4:completed');
  });

  it('seals what somebody declares only for a tick and a day that are one', async () => {
    const c = await running('To declare', [1, 2, 3]);
    const declare = (n: number, body: unknown, item = n) =>
      people[n - 1].client.post(`/api/campaigns/mine/${itemOf(c, item)}/complete`, body);
    await each(
      (body) => declare(1, body),
      [
        [{}, 'confirm is required'],
        [{ confirm: 'yes' }, 'confirm must be true or false'],
        // A list with a day in it was read as that day, and a day the calendar does not have was sealed.
        [{ confirm: true, completedOn: ['2026-12-01'] }, 'completedOn must be text'],
        [{ confirm: true, completedOn: '2026-02-30' }, 'completedOn must be a date (YYYY-MM-DD)'],
        [{ confirm: true, completedOn: 'yesterday' }, 'completedOn must be a date (YYYY-MM-DD)'],
        // In the words of the service, as before.
        [{ confirm: false }, 'Please confirm that you have completed the training'],
        [{ confirm: true, completedOn: day(3) }, 'The completion date must be a date that has passed (YYYY-MM-DD)'],
      ],
    );
    expect(await standing(c.id)).toBe('p1:assigned p2:assigned p3:assigned');
    expect((await declare(2, { confirm: true }, 1)).status).toBe(403);
    expect(
      (await made(declare(1, { confirm: true, completedOn: '2026-12-01', name: 'Somebody else' }), 200)).completedOn,
    ).toBe('2026-12-01');
    expect((await made(declare(2, { confirm: true, completedOn: '' }), 200)).completedOn).toBe(day(0));
    expect((await made(declare(3, { confirm: true, completedOn: null }), 200)).completedOn).toBe(day(0));
    expect((await declare(1, { confirm: true })).status).toBe(409);
    expect((await people[0].client.get(`/api/campaigns/mine/${itemOf(c, 2)}`)).status).toBe(403);
    expect((await people[0].client.get(`/api/campaigns/mine/${itemOf(c, 1)}`)).body.status).toBe('completed');
  });

  it('loads accounts, takes decisions and closes a review only on values of the right kind', async () => {
    const review = await made(add({ kind: 'access_review', recordId: asset.id }));
    const load = (body: unknown) => admin.post(`/api/campaigns/${review.id}/load`, body);
    const from = { source: 'http', request: { url: 'https://stellwerk.invalid/accounts' } };
    await each(load, [
      [{ source: 5 }, 'source must be text'],
      [{ source: 'http', request: 'x' }, 'request must be an object'],
      [{ ...from, map: ['account'] }, 'map must be an object'],
      // A path that is no text was sent on, and the other system was asked.
      [{ ...from, map: { account: 5 } }, 'map.account must be text'],
      // A list with one id in it was read as that id.
      [{ source: 'entra_app', ref: ['app-00001'] }, 'ref must be text'],
      [{ csv: ['account', 'anna'] }, 'csv must be text'],
      [{ ...from, itemsPath: 5 }, 'itemsPath must be text'],
      // In the words of the service, as before.
      [{ ...from, map: {} }, 'Say where the account name is in each item (map.account)'],
      [{ source: 'http', request: {} }, 'The access source: enter a URL'],
      [{ csv: 'name\nx' }, 'The CSV needs a column "account"'],
    ]);
    expect((await load({})).body.error).toMatch(/upload the list of accounts as CSV$/);
    expect((await bare('POST', `/api/campaigns/${review.id}/load`)).body.error).toMatch(/upload the list of accounts/);
    expect((await load({ source: 'bogus' })).body.error).toMatch(/say where the accounts come from/);
    const accounts = `account,name\nanna,Anna\nbeat,Beat\ncarl,Carl\n${mail(6)},P6`;
    expect(
      (await made(load({ source: null, csv: accounts, ref: null, request: null, map: null, nextPath: null }), 200))
        .loaded,
    ).toBe(4);
    const sent = await made(admin.post(`/api/campaigns/${review.id}/send`, { unknown: 1 }), 200);
    const account = (name: string) => sent.items.find((i: { account: string }) => i.account === name).id;

    const reviewer = people[5].client;
    const decide = (body: unknown) => reviewer.post(`/api/campaigns/${review.id}/review`, body);
    const anna = account('anna');
    await each(decide, [
      [{}, 'decisions is required'],
      [{ decisions: { id: anna, decision: 'keep' } }, 'decisions must be a list'],
      // This one was answered with an error of the server.
      [{ decisions: [null] }, 'decisions[0] must be an object'],
      [{ decisions: [{ id: anna, decision: 'keep' }, 'x'] }, 'decisions[1] must be an object'],
      [{ decisions: [{ decision: 'keep' }] }, 'decisions[0].id is required'],
      [{ decisions: [{ id: anna }] }, 'decisions[0].decision is required'],
      [{ decisions: [{ id: anna, decision: 5 }] }, 'decisions[0].decision must be text'],
      [{ decisions: [{ id: anna, decision: 'keep', note: 5 }] }, 'decisions[0].note must be text'],
      // In the words of the service, as before.
      [{ decisions: [] }, 'Nothing to decide'],
      [{ decisions: [{ id: anna, decision: 'bogus' }] }, 'The decision must be keep, remove, change or not_sure'],
      [{ decisions: [{ id: anna, decision: 'change', note: '  ' }] }, 'Say what is to change'],
      [{ decisions: [{ id: anna, decision: 'not_sure', note: null }] }, 'Say what is unclear'],
    ]);
    expect((await made(reviewer.get(`/api/campaigns/${review.id}/review`), 200)).items).toHaveLength(3);
    // Somebody who reviews nothing here is told so, whatever they send that is well formed.
    const other = people[0].client;
    expect((await other.post(`/api/campaigns/${review.id}/review`, { decisions: [] })).status).toBe(403);
    expect((await other.post(`/api/campaigns/${review.id}/review/keep-remaining`, {})).status).toBe(403);
    expect((await decide({ decisions: [{ id: 'nothing', decision: 'keep' }] })).status).toBe(403);
    expect(
      (
        await made(
          decide({
            decisions: [
              { id: anna, decision: 'keep', note: null, unknown: 1 },
              { id: account('beat'), decision: 'change', note: ' Read only ' },
            ],
          }),
          200,
        )
      ).decided,
    ).toBe(2);
    // The page sends a body with it, and a call without one says the same.
    expect(
      (await made(reviewer.post(`/api/campaigns/${review.id}/review/keep-remaining`, { keep: true }), 200)).decided,
    ).toBe(1);
    // An account nobody decided and a change nobody made keep a review open, unless it is closed all the same.
    const close = (body: unknown) => admin.post(`/api/campaigns/${review.id}/close`, body);
    await refused(close({ force: 'true' }), 'force must be true or false', 'force');
    expect((await close({})).status).toBe(409);
    expect((await close({ force: false })).status).toBe(409);
    expect((await bare('POST', `/api/campaigns/${review.id}/close`)).status).toBe(409);
    expect((await detail(review.id)).status).toBe('active');
    expect((await made(close({ force: true }), 200)).status).toBe('closed');
    const again = await app.inject({
      method: 'POST',
      url: `/api/campaigns/${review.id}/review/keep-remaining`,
      headers: { ...session, cookie: '' },
    });
    expect(again.statusCode).toBe(401);
  });

  it('asks who is calling before it says what is wrong with a request', async () => {
    const nobody = client(app);
    const contributor = people[0].client;
    const c = await running('To guard', [2]);
    for (const [method, url, bad, good] of [
      ['post', '/api/campaigns', { kind: 5 }, { kind: 'training', recordId: training.id }],
      ['patch', `/api/campaigns/${c.id}`, { title: 5 }, { title: 'Taken over' }],
      ['post', `/api/campaigns/${c.id}/remind`, { targetId: 5 }, {}],
      ['post', `/api/campaigns/${c.id}/close`, { force: 'yes' }, { force: true }],
      ['post', `/api/campaigns/${c.id}/people`, { users: 'x' }, { users: [people[2].id] }],
      ['post', `/api/campaigns/${c.id}/items/complete`, { items: 'x' }, { items: [{ email: mail(2) }] }],
      ['post', `/api/campaigns/${c.id}/import`, { csv: 5 }, { csv: `email\n${mail(2)}`, dryRun: false }],
    ] as const) {
      expect((await nobody[method](url, bad)).status, `${url} without a session`).toBe(401);
      expect((await contributor[method](url, bad)).status, `${url}, not well formed`).toBe(400);
      expect((await contributor[method](url, good)).status, `${url}, well formed`).toBe(403);
    }
    expect((await nobody.get('/api/campaigns?kind=bogus')).status).toBe(401);
    expect((await nobody.get(`/api/campaigns/${c.id}/export.csv`)).status).toBe(401);
    expect(await detail(c.id)).toMatchObject({ title: 'To guard', status: 'active' });
    expect(await standing(c.id)).toBe('p2:assigned');
    const file = await admin.get(`/api/campaigns/${c.id}/export.csv`);
    expect(file.status).toBe(200);
    expect(String(file.body)).toContain(mail(2));
  });

  it('describes the campaign routes in the API reference from their schemas', async () => {
    const spec = (await admin.get('/api/openapi.json')).body;
    const body = (path: string, method = 'post') =>
      spec.paths[path][method].requestBody.content['application/json'].schema;
    const start = body('/api/campaigns');
    expect(start.required).toEqual(['kind']);
    expect(Object.keys(start.properties)).toEqual([
      'kind',
      'recordId',
      'title',
      'message',
      'dueDate',
      'reminderDays',
      'followGroups',
      'groups',
      'users',
      'externals',
      'options',
      'send',
    ]);
    expect(Object.keys(start.properties.options.anyOf[0].properties)).toEqual([
      'selfDeclare',
      'continuous',
      'source',
      'byManager',
      'assets',
      'reviewerEmail',
      'externalReviewers',
      'privileged',
      'http',
    ]);
    expect(spec.paths['/api/campaigns'].post.responses[201].description).toBe('The campaign, with its items');
    expect(spec.paths['/api/campaigns'].get.parameters.map((p: { name: string }) => p.name)).toEqual([
      'kind',
      'recordId',
    ]);
    expect(Object.keys(body('/api/campaigns/{id}', 'patch').properties)).toEqual([
      'title',
      'message',
      'dueDate',
      'reminderDays',
      'followGroups',
      'options',
    ]);
    const lines = body('/api/campaigns/{id}/items/complete');
    expect(lines.required).toEqual(['items']);
    expect(Object.keys(lines.properties.items.items.properties)).toEqual([
      'email',
      'completed_on',
      'score',
      'passed',
      'status',
      'note',
    ]);
    expect(body('/api/campaigns/{id}/review').properties.decisions.items.required).toEqual(['id', 'decision']);
    expect(body('/api/campaigns/mine/{iid}/complete').required).toEqual(['confirm']);
    expect(spec.paths['/api/campaigns/{id}/items/{iid}'].delete.parameters).toEqual([
      {
        name: 'id',
        in: 'path',
        required: true,
        description: 'The id of the campaign',
        schema: { type: 'string', minLength: 1, maxLength: 100 },
      },
      {
        name: 'iid',
        in: 'path',
        required: true,
        description: 'The id of the item: a person of a training, or an account of a review',
        schema: { type: 'string', minLength: 1, maxLength: 100 },
      },
    ]);
    expect(spec.paths['/api/campaigns/{id}/export.csv'].get.responses[200].content).toEqual({ 'text/csv': {} });
    // A call that only says "do it" has no body to describe.
    for (const path of ['/api/campaigns/{id}/send', '/api/campaigns/{id}/review/keep-remaining'])
      expect(spec.paths[path].post.requestBody).toBeUndefined();
    expect(spec.paths['/api/me/trainings'].get.tags).toEqual(['Account']);
    expect(spec.paths['/api/campaigns/mine'].get.tags).toEqual(['Assurance']);
  });
});
