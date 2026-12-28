import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, userWithRole, client, type Client } from './helpers.js';
import { all, one, run } from '../src/db.js';
import { processOutbox, setTestSender, type Mail } from '../src/services/mail.js';
import { setGraphEndpoints } from '../src/services/kpis.js';
import { campaignHousekeeping } from '../src/services/campaigns.js';
import { assignContinuously } from '../src/services/training.js';
import { getDecision } from '../src/services/decisions.js';

let app: FastifyInstance;
let admin: Client;
let mock: http.Server;
let base = '';
const sent: Mail[] = [];
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** One local server plays Microsoft sign-in, Microsoft Graph and an HTTP API with accounts. */
function handler(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url!, base);
  const json = (status: number, data: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  const p = url.pathname;
  if (p === '/login/tenant-1/oauth2/v2.0/token') return json(200, { access_token: 'graph-token', expires_in: 3600 });
  if (p.startsWith('/graph/') && req.headers.authorization !== 'Bearer graph-token') return json(401, {});
  if (p === '/graph/v1.0/groups/group-0001') return json(200, { displayName: 'ERP users' });
  if (p === '/graph/v1.0/groups/group-0001/transitiveMembers') {
    if (url.searchParams.get('page') === '2')
      return json(200, {
        value: [
          {
            '@odata.type': '#microsoft.graph.user',
            id: 'm3',
            displayName: 'Contributor',
            userPrincipalName: 'contributor@test.example',
            accountEnabled: true,
          },
        ],
      });
    return json(200, {
      value: [
        {
          '@odata.type': '#microsoft.graph.user',
          id: 'm1',
          displayName: 'Anna Meier',
          userPrincipalName: 'anna@x.example',
          accountEnabled: true,
        },
        {
          '@odata.type': '#microsoft.graph.user',
          id: 'm2',
          displayName: 'Beat Huber',
          userPrincipalName: 'beat@x.example',
          accountEnabled: false,
        },
        { '@odata.type': '#microsoft.graph.group', id: 'g9', displayName: 'Nested group' },
      ],
      '@odata.nextLink': `${base}/graph/v1.0/groups/group-0001/transitiveMembers?page=2`,
    });
  }
  if (p === '/graph/v1.0/servicePrincipals/app-00001')
    return json(200, {
      displayName: 'CRM',
      appRoles: [
        { id: 'r-admin', displayName: 'CRM Administrator' },
        { id: 'r-user', displayName: 'CRM User' },
      ],
    });
  if (p === '/graph/v1.0/servicePrincipals/app-00001/appRoleAssignedTo') {
    return json(200, {
      value: [
        { principalType: 'User', principalId: 'u-1', principalDisplayName: 'Carla Rossi', appRoleId: 'r-admin' },
        { principalType: 'User', principalId: 'u-2', principalDisplayName: 'Dario Keller', appRoleId: 'r-user' },
        {
          principalType: 'Group',
          principalId: 'g-1',
          principalDisplayName: 'Sales',
          appRoleId: '00000000-0000-0000-0000-000000000000',
        },
      ],
    });
  }
  if (p === '/graph/v1.0/users')
    return json(200, {
      value: [
        { id: 'u-1', displayName: 'Carla Rossi', userPrincipalName: 'carla@x.example', accountEnabled: true },
        { id: 'u-2', displayName: 'Dario Keller', userPrincipalName: 'dario@x.example', accountEnabled: true },
      ],
    });
  if (p === '/graph/v1.0/security/attackSimulation/simulations')
    return json(200, {
      value: [
        { id: 'sim-1', displayName: 'Parcel notice', status: 'succeeded', launchDateTime: '2026-11-01T08:00:00Z' },
      ],
    });
  if (p === '/graph/v1.0/security/attackSimulation/simulations/sim-1/report/simulationUsers') {
    return json(200, {
      value: [
        {
          simulationUser: { email: 'a@x.example', displayName: 'A' },
          isCompromised: true,
          simulationEvents: [{ eventName: 'EmailLinkClicked' }, { eventName: 'CredentialSupplied' }],
        },
        {
          simulationUser: { email: 'b@x.example', displayName: 'B' },
          isCompromised: false,
          reportedPhishDateTime: '2026-11-01T09:00:00Z',
          simulationEvents: [{ eventName: 'MessageRead' }],
        },
        { simulationUser: { email: 'c@x.example', displayName: 'C' }, isCompromised: false, simulationEvents: [] },
      ],
    });
  }
  if (p === '/api/accounts') {
    const page = Number(url.searchParams.get('page') ?? 1);
    const rows = [
      { login: 'e.schmid', who: { name: 'Eva Schmid' }, role: 'Admin', admin: true },
      { login: 'f.graf', who: { name: 'Fabian Graf' }, role: 'Reader', admin: false },
      { login: 'g.weber', who: { name: 'Gina Weber' }, role: 'Reader', admin: false },
    ];
    return json(200, {
      data: rows.slice((page - 1) * 2, page * 2),
      next: page < 2 ? `${base}/api/accounts?page=${page + 1}` : null,
    });
  }
  return json(404, {});
}

beforeAll(async () => {
  ({ app, admin } = await setup());
  setTestSender(async (m) => {
    sent.push(m);
  });
  mock = http.createServer(handler);
  await new Promise<void>((r) => mock.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`;
  setGraphEndpoints(`${base}/graph`, `${base}/login`);
  await admin.put('/api/admin/settings', {
    integrations: { m365: { enabled: true, tenantId: 'tenant-1', clientId: 'client-1', clientSecret: 'graph-secret' } },
  });
});
afterAll(async () => {
  setGraphEndpoints(null, null);
  await app.close();
  await new Promise((r) => mock.close(r));
});

const create = async (module: string, body: object) => {
  const r = await admin.post(`/api/records/${module}`, body);
  expect(r.status).toBe(201);
  return r.body;
};
const control = async (controlId: string) =>
  (await admin.get(`/api/records/controls?q=${encodeURIComponent(controlId)}&pageSize=5`)).body.items.find(
    (c: any) => c.data.control_id === controlId,
  );
const mails = async () => {
  sent.length = 0;
  await processOutbox();
  return [...sent];
};
const tokenIn = (m: Mail) => /\/c\/([\w-]+)/.exec(JSON.stringify(m))![1];

describe('training', () => {
  let staff: { id: string; client: Client };
  let group: string;
  let training: any;
  let campaign: any;

  it('assigns a training to a group and to somebody outside, with personal links', async () => {
    staff = await userWithRole(app, admin, 'Contributor', 'staff-trn@test.example');
    const me = one<{ id: string }>("SELECT id FROM users WHERE email = 'admin@test.example'")!.id;
    group = (await admin.post('/api/admin/groups', { name: 'Training staff', memberIds: [staff.id, me] })).body.id;
    training = await create('trainings', {
      title: 'Security awareness',
      status: 'active',
      data: {
        kind: 'elearning',
        mandatory: true,
        frequency: 'yearly',
        pass_mark: 80,
        url: 'https://learn.example/awareness',
      },
    });
    expect(training.ref).toMatch(/^TRN-/);
    expect((await admin.post('/api/records/trainings', { title: 'Bad mark', data: { pass_mark: 120 } })).status).toBe(
      400,
    );
    await admin.post('/api/links', { a: training.id, b: (await control('A.6.3')).id, relation: 'covers' });
    // Nobody may start a campaign without campaigns.manage.
    expect((await staff.client.post('/api/campaigns', { kind: 'training', recordId: training.id })).status).toBe(403);
    await mails();
    const made = await admin.post('/api/campaigns', {
      kind: 'training',
      recordId: training.id,
      dueDate: day(20),
      groups: [group],
      externals: [{ name: 'Mara Keller', email: 'mara@supplier.example' }],
      send: true,
    });
    expect(made.status).toBe(201);
    campaign = made.body;
    expect(campaign.status).toBe('active');
    expect(campaign.items).toHaveLength(3);
    expect(campaign.counts).toMatchObject({ total: 3, completed: 0, open: 3, rate: 0 });
    const out = await mails();
    expect(out.map((m) => m.to).sort()).toEqual([
      'admin@test.example',
      'mara@supplier.example',
      'staff-trn@test.example',
    ]);
    expect(out[0].text).toContain('https://learn.example/awareness');
    // The training's computed fields follow.
    expect((await admin.get(`/api/records/trainings/${training.id}`)).body.data).toMatchObject({
      assigned_count: 3,
      completed_count: 0,
      completion_rate: 0,
    });
  });

  it('records a completion the person declares, sealed, once', async () => {
    const work = (await staff.client.get('/api/my-work')).body;
    expect(work.trainings).toHaveLength(1);
    const item = work.trainings[0];
    expect(item).toMatchObject({ title: 'Security awareness', status: 'assigned', selfDeclare: true, overdue: false });
    expect((await staff.client.post(`/api/campaigns/mine/${item.id}/complete`, {})).status).toBe(400);
    expect(
      (await staff.client.post(`/api/campaigns/mine/${item.id}/complete`, { confirm: true, completedOn: day(3) }))
        .status,
    ).toBe(400);
    const done = await staff.client.post(`/api/campaigns/mine/${item.id}/complete`, { confirm: true });
    expect(done.status).toBe(200);
    const d = getDecision(done.body.decision);
    expect(d.kind).toBe('training.completed');
    expect(d.sealValid).toBe(true);
    expect(d.statement).toMatchObject({ email: 'staff-trn@test.example', method: 'session' });
    expect((await staff.client.post(`/api/campaigns/mine/${item.id}/complete`, { confirm: true })).status).toBe(409);
    // Somebody else's item is not theirs to declare.
    const other = campaign.items.find((i: any) => i.email === 'admin@test.example');
    expect((await staff.client.post(`/api/campaigns/mine/${other.id}/complete`, { confirm: true })).status).toBe(403);
    const record = (await staff.client.get('/api/me/trainings')).body;
    expect(record[0]).toMatchObject({
      title: 'Security awareness',
      status: 'completed',
      sealed: true,
      validUntil: expect.any(String),
    });
  });

  it('takes a completion through the personal link, with a name', async () => {
    const r = await admin.post(`/api/campaigns/${campaign.id}/remind`, {});
    expect(r.body.sent).toBe(2);
    const mail = (await mails()).find((m) => m.to === 'mara@supplier.example')!;
    expect(mail.subject).toContain('Reminder');
    const anon = client(app);
    expect((await anon.get('/api/public/campaigns/nope')).status).toBe(404);
    const page = await anon.get(`/api/public/campaigns/${tokenIn(mail)}`);
    expect(page.body).toMatchObject({
      kind: 'training',
      status: 'assigned',
      training: { title: 'Security awareness' },
    });
    expect((await anon.post(`/api/public/campaigns/${tokenIn(mail)}/complete`, { confirm: true })).status).toBe(400);
    // The page keeps its own words for a name left empty, a tick that is not set, and a day that has not come.
    const said = async (body: object) =>
      (await anon.post(`/api/public/campaigns/${tokenIn(mail)}/complete`, body)).body.error;
    expect(await said({ confirm: true, name: '  ' })).toBe('Please enter your full name');
    expect(await said({ confirm: false, name: 'Mara Keller' })).toBe(
      'Please confirm that you have completed the training',
    );
    expect(await said({ confirm: true, name: 'Mara Keller', completedOn: '2999-01-01' })).toBe(
      'The completion date must be a date that has passed (YYYY-MM-DD)',
    );
    expect(
      (await anon.post(`/api/public/campaigns/${tokenIn(mail)}/complete`, { confirm: true, name: 'Mara Keller' }))
        .status,
    ).toBe(200);
  });

  it('shows what a CSV import would do before saving it', async () => {
    const csv =
      'E-Mail;Datum;Ergebnis\nadmin@test.example;01.12.2026;92\nnobody@test.example;2026-12-01;70\nadmin@test.example;bad;';
    const preview = await admin.post(`/api/campaigns/${campaign.id}/import`, { csv });
    expect(preview.status).toBe(200);
    expect(preview.body.dryRun).toBe(true);
    expect(preview.body.counts).toMatchObject({ complete: 1, notAssigned: 1, error: 1 });
    expect((await admin.get(`/api/campaigns/${campaign.id}`)).body.counts.completed).toBe(2);
    const saved = await admin.post(`/api/campaigns/${campaign.id}/import`, { csv, dryRun: false });
    expect(saved.body.counts.complete).toBe(1);
    const detail = (await admin.get(`/api/campaigns/${campaign.id}`)).body;
    expect(detail.counts).toMatchObject({ total: 3, completed: 3, rate: 100, averageScore: 92 });
    expect(detail.items.find((i: any) => i.email === 'admin@test.example')).toMatchObject({
      completed_on: '2026-12-01',
      score: 92,
      passed: true,
      source: 'import',
    });
    // A sealed completion is not overwritten by an import.
    const again = await admin.post(`/api/campaigns/${campaign.id}/items/complete`, {
      items: [{ email: 'staff-trn@test.example', completed_on: '2026-01-01' }],
    });
    expect(again.body.counts.unchanged).toBe(1);
  });

  it('adds people who join a followed group later, with 30 days', async () => {
    const late = await userWithRole(app, admin, 'Auditor', 'late-trn@test.example');
    const g = (await admin.get('/api/admin/groups')).body.find((x: any) => x.id === group);
    await admin.patch(`/api/admin/groups/${group}`, { memberIds: [...g.members.map((m: any) => m.id), late.id] });
    await mails();
    campaignHousekeeping();
    const item = (await admin.get(`/api/campaigns/${campaign.id}`)).body.items.find(
      (i: any) => i.email === 'late-trn@test.example',
    );
    expect(item).toMatchObject({ status: 'assigned', due: day(30) });
    expect((await mails()).map((m) => m.to)).toContain('late-trn@test.example');
    // Taken off by hand, the group does not bring them back.
    expect((await admin.del(`/api/campaigns/${campaign.id}/items/${item.id}`)).status).toBe(200);
    campaignHousekeeping();
    expect(
      (await admin.get(`/api/campaigns/${campaign.id}`)).body.items.some(
        (i: any) => i.email === 'late-trn@test.example',
      ),
    ).toBe(false);
  });

  it('makes evidence for the covered control at closing, and a draft for the next year', async () => {
    const closed = await admin.post(`/api/campaigns/${campaign.id}/close`, {});
    expect(closed.status).toBe(200);
    expect(closed.body.status).toBe('closed');
    const ev = (await admin.get(`/api/controls/${(await control('A.6.3')).id}/evidence`)).body.evidence.find((e: any) =>
      e.title.includes('Security awareness'),
    );
    expect(ev.data.result).toBe('pass');
    expect(
      one<{ n: number }>("SELECT COUNT(*) AS n FROM attachments WHERE record_id = ? AND mime = 'text/csv'", ev.id)!.n,
    ).toBe(1);
    const next = closed.body.results.nextCampaign;
    const draft = (await admin.get(`/api/campaigns/${next}`)).body;
    expect(draft.status).toBe('draft');
    expect(draft.due_date > day(370)).toBe(true);
    expect(draft.audience.groups).toEqual([group]);
    expect(
      (await admin.post(`/api/campaigns/${campaign.id}/items/complete`, { items: [{ email: 'admin@test.example' }] }))
        .status,
    ).toBe(409);
    await admin.del(`/api/campaigns/${next}`);
  });

  it('assigns a training again a year after it was completed, when assigned continuously', async () => {
    const t = await create('trainings', {
      title: 'Data protection basics',
      status: 'active',
      data: { kind: 'elearning', frequency: 'yearly', assign_continuously: true },
    });
    const c = (await admin.post('/api/campaigns', { kind: 'training', recordId: t.id, users: [staff.id], send: true }))
      .body;
    await admin.post(`/api/campaigns/${c.id}/items/complete`, {
      items: [{ email: 'staff-trn@test.example', completed_on: day(-350) }],
    });
    expect(assignContinuously()).toBe(1);
    const ongoing = (await admin.get(`/api/campaigns?recordId=${t.id}`)).body.find((x: any) => x.options.continuous);
    expect(ongoing.status).toBe('active');
    const item = (await admin.get(`/api/campaigns/${ongoing.id}`)).body.items[0];
    expect(item).toMatchObject({ email: 'staff-trn@test.example', status: 'assigned', due: day(15) });
    expect(assignContinuously()).toBe(0);
  });

  it('keeps only counts of a phishing simulation unless per-person results are allowed', async () => {
    const t = await create('trainings', { title: 'Phishing simulation', status: 'active', data: { kind: 'phishing' } });
    const c = (await admin.post('/api/campaigns', { kind: 'training', recordId: t.id })).body;
    expect(c.items).toHaveLength(0);
    const csv =
      'email,opened,clicked,submitted,reported\na@x.example,yes,yes,no,no\nb@x.example,yes,no,no,yes\nc@x.example,no,no,no,no\nd@x.example,yes,yes,yes,no';
    expect((await admin.post(`/api/campaigns/${c.id}/import`, { csv })).body).toMatchObject({
      dryRun: true,
      perPerson: false,
      people: 0,
    });
    const saved = await admin.post(`/api/campaigns/${c.id}/import`, { csv, dryRun: false });
    expect(saved.body.counts).toEqual({ sent: 4, opened: 3, clicked: 2, submitted: 1, reported: 1 });
    let detail = (await admin.get(`/api/campaigns/${c.id}`)).body;
    expect(detail.status).toBe('active');
    expect(detail.items).toHaveLength(0);
    expect(detail.counts).toMatchObject({ clickRate: 50, reportRate: 25 });
    expect(all('SELECT * FROM campaign_items WHERE campaign_id = ?', c.id)).toHaveLength(0);
    expect(JSON.stringify(all('SELECT * FROM audit_log WHERE entity_id = ?', c.id))).not.toContain('a@x.example');
    expect((await admin.post(`/api/campaigns/${c.id}/follow-up`, { trainingId: training.id })).status).toBe(409);

    // From Microsoft Defender, per person once the setting allows it; seen only by people who manage campaigns.
    const before = (await admin.get('/api/admin/settings')).body.settings.training;
    await admin.put('/api/admin/settings', { training: { ...before, phishingPerPerson: true } });
    expect((await admin.get('/api/campaigns/defender/simulations')).body[0]).toMatchObject({
      id: 'sim-1',
      name: 'Parcel notice',
    });
    const imported = await admin.post(`/api/campaigns/${c.id}/defender`, { simulationId: 'sim-1' });
    expect(imported.body).toMatchObject({
      perPerson: true,
      people: 3,
      counts: { sent: 3, clicked: 1, submitted: 1, reported: 1 },
    });
    detail = (await admin.get(`/api/campaigns/${c.id}`)).body;
    expect(detail.items.find((i: any) => i.email === 'a@x.example')).toMatchObject({ clicked: true, submitted: true });
    expect((await staff.client.get(`/api/campaigns/${c.id}`)).body.items).toHaveLength(0);
    const follow = await admin.post(`/api/campaigns/${c.id}/follow-up`, { trainingId: training.id, dueDate: day(14) });
    expect(follow.status).toBe(201);
    expect(follow.body.items.map((i: any) => i.email)).toEqual(['a@x.example']);
    await admin.put('/api/admin/settings', { training: before });
  });

  it('names a missing awareness training and a mandatory one never assigned', async () => {
    const codes = (await admin.get('/api/checks')).body.system.map((f: any) => f.code);
    expect(codes).not.toContain('isms.no_awareness');
    const t = await create('trainings', {
      title: 'Clean desk',
      status: 'active',
      data: { kind: 'briefing', mandatory: true },
    });
    const found = (await admin.get(`/api/records/trainings/${t.id}/check`)).body;
    expect(JSON.stringify(found)).toContain('training.no_campaign');
  });
});

describe('access reviews', () => {
  let reviewer: { id: string; client: Client };
  let asset: any;
  let review: any;

  it('loads the accounts of an Entra ID group into a draft, across pages', async () => {
    reviewer = await userWithRole(app, admin, 'Contributor', 'contributor@test.example');
    asset = await create('assets', {
      title: 'ERP',
      status: 'active',
      data: {
        type: 'application',
        confidentiality: 4,
        access_review: 'quarterly',
        access_source: 'entra_group',
        access_source_ref: 'group-0001',
        access_reviewer: 'contributor@test.example',
      },
    });
    expect((await admin.get(`/api/records/assets/${asset.id}`)).body.data.next_access_review).toBe(day(0));
    const made = await admin.post('/api/campaigns', { kind: 'access_review', recordId: asset.id, dueDate: day(14) });
    expect(made.status).toBe(201);
    review = made.body;
    const loaded = await admin.post(`/api/campaigns/${review.id}/load`, {});
    expect(loaded.status).toBe(200);
    expect(loaded.body.loaded).toBe(3);
    const items = (await admin.get(`/api/campaigns/${review.id}`)).body.items;
    expect(items.map((i: any) => i.account).sort()).toEqual([
      'anna@x.example',
      'beat@x.example',
      'contributor@test.example',
    ]);
    expect(items.find((i: any) => i.account === 'beat@x.example')).toMatchObject({
      enabled: false,
      entitlement: 'Member of ERP users',
    });
  });

  it('sends each reviewer their accounts, never their own, and freezes the accounts', async () => {
    await mails();
    const s = await admin.post(`/api/campaigns/${review.id}/send`, {});
    expect(s.status).toBe(200);
    // The reviewer's own account goes to the owner of the system (the admin).
    const own = s.body.items.find((i: any) => i.account === 'contributor@test.example');
    expect(own.reviewer.email).toBe('admin@test.example');
    expect(s.body.items.filter((i: any) => i.reviewer.email === 'contributor@test.example')).toHaveLength(2);
    expect((await mails()).map((m) => m.to).sort()).toEqual(['admin@test.example', 'contributor@test.example']);
    expect((await admin.post(`/api/campaigns/${review.id}/load`, {})).status).toBe(409);
    expect((await admin.del(`/api/campaigns/${review.id}/items/${own.id}`)).status).toBe(409);
    expect((await reviewer.client.get('/api/my-work')).body.reviews[0]).toMatchObject({
      id: review.id,
      total: 2,
      pending: 2,
    });
  });

  it('seals each decision and turns a removal into a task for the owner of the system', async () => {
    const mine = (await reviewer.client.get(`/api/campaigns/${review.id}/review`)).body;
    expect(mine.items).toHaveLength(2);
    const anna = mine.items.find((i: any) => i.account === 'anna@x.example');
    const beat = mine.items.find((i: any) => i.account === 'beat@x.example');
    const own = (await admin.get(`/api/campaigns/${review.id}`)).body.items.find(
      (i: any) => i.account === 'contributor@test.example',
    );
    expect(
      (
        await reviewer.client.post(`/api/campaigns/${review.id}/review`, {
          decisions: [{ id: own.id, decision: 'keep' }],
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await reviewer.client.post(`/api/campaigns/${review.id}/review`, {
          decisions: [{ id: anna.id, decision: 'change' }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await reviewer.client.post(`/api/campaigns/${review.id}/review`, {
          decisions: [
            { id: anna.id, decision: 'not_sure', note: 'Who is Anna?' },
            { id: beat.id, decision: 'remove' },
          ],
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await reviewer.client.post(`/api/campaigns/${review.id}/review`, {
          decisions: [{ id: beat.id, decision: 'keep' }],
        })
      ).status,
    ).toBe(409);
    const detail = (await admin.get(`/api/campaigns/${review.id}`)).body;
    const b = detail.items.find((i: any) => i.id === beat.id);
    expect(b).toMatchObject({
      status: 'decided',
      decision: 'remove',
      sealed: true,
      task: { status: expect.any(String) },
    });
    const sealed = all<{ id: string }>(
      "SELECT id FROM decisions WHERE kind = 'access_review.item' AND subject_id = ?",
      beat.id,
    );
    expect(getDecision(sealed[0].id)).toMatchObject({
      outcome: 'remove',
      sealValid: true,
      statement: { account: 'beat@x.example', asset: asset.ref },
    });
    // "Not sure" went to whoever started the review.
    const a = detail.items.find((i: any) => i.id === anna.id);
    expect(a).toMatchObject({
      status: 'pending',
      reviewer: { email: 'admin@test.example' },
      escalated: [{ note: 'Who is Anna?' }],
    });
    expect(detail.counts).toMatchObject({ total: 3, decided: 1, remove: 1, removalsOpen: 1 });
  });

  it('closes with evidence and the next date only when the work is done, or by force', async () => {
    expect((await admin.post(`/api/campaigns/${review.id}/close`, {})).status).toBe(409);
    const kept = await admin.post(`/api/campaigns/${review.id}/review/keep-remaining`, {});
    expect(kept.body.decided).toBe(2);
    const task = (await admin.get(`/api/campaigns/${review.id}`)).body.items.find(
      (i: any) => i.decision === 'remove',
    ).task;
    expect((await admin.get(`/api/records/assets/${asset.id}`)).body.data.access_removals_open).toBe(0);
    expect((await admin.post(`/api/campaigns/${review.id}/close`, {})).status).toBe(409);
    await admin.patch(`/api/records/tasks/${task.id}`, { status: 'done' });
    const closed = await admin.post(`/api/campaigns/${review.id}/close`, {});
    expect(closed.status).toBe(200);
    const data = (await admin.get(`/api/records/assets/${asset.id}`)).body.data;
    expect(data).toMatchObject({ last_access_review: day(0), access_removals_open: 0 });
    expect(data.next_access_review > day(85)).toBe(true);
    const ev = (await admin.get(`/api/controls/${(await control('A.5.18')).id}/evidence`)).body.evidence.find(
      (e: any) => e.title === review.title,
    );
    expect(ev.data).toMatchObject({ result: 'pass', method: 'inspection' });
    // The next review starts from a copy and leaves out what was removed.
    const next = (await admin.post('/api/campaigns', { kind: 'access_review', recordId: asset.id })).body;
    expect((await admin.post(`/api/campaigns/${next.id}/load`, { source: 'copy' })).body.loaded).toBe(2);
    const copied = (await admin.get(`/api/campaigns/${next.id}`)).body.items;
    expect(copied.every((i: any) => i.previous?.decision === 'keep')).toBe(true);
    await admin.del(`/api/campaigns/${next.id}`);
  });

  it('loads the users of an enterprise application with their roles', async () => {
    const crm = await create('assets', {
      title: 'CRM',
      status: 'active',
      data: { type: 'application', access_source: 'entra_app', access_source_ref: 'app-00001' },
    });
    const c = (await admin.post('/api/campaigns', { kind: 'access_review', recordId: crm.id })).body;
    expect((await admin.post(`/api/campaigns/${c.id}/load`, {})).body.loaded).toBe(3);
    const items = (await admin.get(`/api/campaigns/${c.id}`)).body.items;
    expect(items.find((i: any) => i.account === 'carla@x.example')).toMatchObject({
      entitlement: 'CRM Administrator',
      privileged: true,
    });
    expect(items.find((i: any) => i.account === 'dario@x.example')).toMatchObject({
      entitlement: 'CRM User',
      privileged: false,
    });
    expect(items.find((i: any) => i.account === 'Sales').entitlement).toContain('group Sales');
  });

  it('loads accounts from any API with paging, and sends a reviewer outside a personal link', async () => {
    const shop = await create('assets', {
      title: 'Web shop',
      status: 'active',
      data: { type: 'application', access_source: 'http' },
    });
    const c = (
      await admin.post('/api/campaigns', {
        kind: 'access_review',
        recordId: shop.id,
        options: { reviewerEmail: 'it@partner.example' },
      })
    ).body;
    const load = await admin.post(`/api/campaigns/${c.id}/load`, {
      request: { url: `${base}/api/accounts?page=1` },
      itemsPath: 'data',
      nextPath: 'next',
      map: { account: 'login', display_name: 'who.name', entitlement: 'role', privileged: 'admin' },
    });
    expect(load.status).toBe(200);
    expect(load.body.loaded).toBe(3);
    expect(
      (await admin.get(`/api/campaigns/${c.id}`)).body.items.find((i: any) => i.account === 'e.schmid'),
    ).toMatchObject({ display_name: 'Eva Schmid', privileged: true });
    // Not allowed for a reviewer without an account until the campaign allows it.
    expect((await admin.post(`/api/campaigns/${c.id}/send`, {})).status).toBe(400);
    await admin.patch(`/api/campaigns/${c.id}`, { options: { externalReviewers: true } });
    await mails();
    expect((await admin.post(`/api/campaigns/${c.id}/send`, {})).status).toBe(200);
    const mail = (await mails()).find((m) => m.to === 'it@partner.example')!;
    const anon = client(app);
    const page = (await anon.get(`/api/public/campaigns/${tokenIn(mail)}`)).body;
    expect(page.items).toHaveLength(3);
    expect((await anon.post(`/api/public/campaigns/${tokenIn(mail)}/decide`, { keepRemaining: true })).status).toBe(
      400,
    );
    const f = page.items.find((i: any) => i.account === 'f.graf');
    // What is to be decided is still checked where it is decided, in the words it had.
    const said = async (body: object) =>
      (await anon.post(`/api/public/campaigns/${tokenIn(mail)}/decide`, body)).body.error;
    expect(await said({ name: '  ', keepRemaining: true })).toBe('Please enter your full name');
    expect(await said({ name: 'Ida Partner' })).toBe('Nothing to decide');
    expect(await said({ name: 'Ida Partner', decisions: [{ id: f.id, decision: 'perhaps' }] })).toBe(
      'The decision must be keep, remove, change or not_sure',
    );
    expect(await said({ name: 'Ida Partner', decisions: [{ id: f.id, decision: 'change', note: null }] })).toBe(
      'Say what is to change',
    );
    expect(
      (
        await anon.post(`/api/public/campaigns/${tokenIn(mail)}/decide`, {
          name: 'Ida Partner',
          decisions: [{ id: f.id, decision: 'remove' }],
        })
      ).status,
    ).toBe(200);
    expect(
      (await anon.post(`/api/public/campaigns/${tokenIn(mail)}/decide`, { name: 'Ida Partner', keepRemaining: true }))
        .body.decided,
    ).toBe(2);
    const d = getDecision(all<{ id: string }>('SELECT id FROM decisions WHERE subject_id = ?', f.id)[0].id);
    expect(d).toMatchObject({ decided_by: null, decided_by_name: 'Ida Partner', statement: { method: 'link' } });
    // The saved request is used again next time.
    expect(
      JSON.parse(one<{ options: string }>('SELECT options FROM campaigns WHERE id = ?', c.id)!.options).http.map
        .account,
    ).toBe('login');
  });

  it('sends each line manager the accounts of their own people', async () => {
    const boss = await userWithRole(app, admin, 'Contributor', 'boss@test.example');
    const worker = await userWithRole(app, admin, 'Auditor', 'worker@test.example');
    expect((await admin.patch(`/api/admin/users/${boss.id}`, { managerId: boss.id })).status).toBe(400);
    expect((await admin.patch(`/api/admin/users/${worker.id}`, { managerId: boss.id })).status).toBe(200);
    expect((await admin.get('/api/admin/users')).body.find((u: any) => u.id === worker.id).managerId).toBe(boss.id);
    const fs = await create('assets', { title: 'File share', status: 'active', data: { type: 'application' } });
    const c = (
      await admin.post('/api/campaigns', { kind: 'access_review', options: { byManager: true, assets: [fs.id] } })
    ).body;
    expect(c.title).toContain('by manager');
    await admin.post(`/api/campaigns/${c.id}/import`, {
      csv: 'account,role\nworker@test.example,Write\nboss@test.example,Write',
    });
    const s = (await admin.post(`/api/campaigns/${c.id}/send`, {})).body;
    expect(s.items.find((i: any) => i.account === 'worker@test.example').reviewer.email).toBe('boss@test.example');
    // The boss has no manager: their own account goes to the owner of the system.
    expect(s.items.find((i: any) => i.account === 'boss@test.example').reviewer.email).toBe('admin@test.example');
    expect((await boss.client.get(`/api/campaigns/${c.id}/review`)).body.items).toHaveLength(1);
    expect((await worker.client.get(`/api/campaigns/${c.id}/review`)).status).toBe(403);
  });

  it('starts due reviews by itself and names overdue ones', async () => {
    // With an owner, the reviewer's own account has somebody else to go to.
    run(
      "UPDATE records SET owner_id = (SELECT id FROM users WHERE email = 'admin@test.example'), data = json_set(data, '$.next_access_review', ?) WHERE id = ?",
      day(-3),
      asset.id,
    );
    const checks = (await admin.get(`/api/records/assets/${asset.id}/check`)).body;
    expect(JSON.stringify(checks)).toContain('asset.access_review_overdue');
    const { startDueReviews } = await import('../src/services/accessReviews.js');
    await startDueReviews();
    const list = (await admin.get(`/api/campaigns?recordId=${asset.id}`)).body;
    const running = list.find((x: any) => x.status === 'active');
    expect(running.counts.total).toBe(3);
  });
});
