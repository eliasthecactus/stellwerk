import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { publish, setup, userWithRole, type Client, client } from './helpers.js';
import { one, run } from '../src/db.js';
import { processOutbox, setTestSender, type Mail } from '../src/services/mail.js';
import { setTestCompletion } from '../src/services/ai.js';
import { evaluateFormula, matches, setGraphEndpoints } from '../src/services/kpis.js';
import { expireEvidence, testReminders } from '../src/services/assurance.js';
import { acknowledgementHousekeeping } from '../src/services/acknowledgements.js';

let app: FastifyInstance;
let admin: Client;
let mock: http.Server;
let base = '';
const sent: Mail[] = [];
const seen: string[] = [];
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

const users = [
  {
    id: 'u1',
    userPrincipalName: 'a@x.example',
    isAdmin: false,
    isMfaRegistered: true,
    methodsRegistered: ['microsoftAuthenticatorPush'],
  },
  { id: 'u2', userPrincipalName: 'b@x.example', isAdmin: true, isMfaRegistered: false, methodsRegistered: [] },
  {
    id: 'u3',
    userPrincipalName: 'c@x.example',
    isAdmin: false,
    isMfaRegistered: true,
    methodsRegistered: ['mobilePhone'],
  },
  { id: 'u4', userPrincipalName: 'd@x.example', isAdmin: true, isMfaRegistered: true, methodsRegistered: ['fido2'] },
];
const laptops = [
  { id: 'a1', name: 'NB-001', bitlocker: true, location: { id: 'l1', name: 'Bern' }, 'purchase-price': 1200 },
  { id: 'a2', name: 'NB-002', bitlocker: false, location: { id: 'l1', name: 'Bern' }, 'purchase-price': 1500 },
  { id: 'a3', name: 'NB-003', bitlocker: true, location: { id: 'l2', name: 'Thun' }, 'purchase-price': 900 },
];

/** One local server plays Microsoft sign-in, Microsoft Graph and TOPdesk. */
function handler(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url!, base);
  const json = (status: number, data: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  const p = url.pathname;
  seen.push(`${req.method} ${req.url}`);
  if (p === '/login/tenant-1/oauth2/v2.0/token') return json(200, { access_token: 'graph-token', expires_in: 3600 });
  if (p.startsWith('/graph/')) {
    if (req.headers.authorization !== 'Bearer graph-token') return json(401, { error: { message: 'no token' } });
    if (p === '/graph/v1.0/organization') return json(200, { value: [{ displayName: 'Test tenant' }] });
    if (p === '/graph/v1.0/reports/authenticationMethods/userRegistrationDetails') {
      if (url.searchParams.get('page') === '2')
        return json(200, { value: users.slice(2), '@odata.nextLink': 'https://elsewhere.example/steal' });
      return json(200, {
        value: users.slice(0, 2),
        '@odata.nextLink': `${base}/graph/v1.0/reports/authenticationMethods/userRegistrationDetails?page=2`,
      });
    }
    return json(404, { error: { message: 'unknown' } });
  }
  if (p.startsWith('/tas/api/')) {
    if (p === '/tas/api/assetmgmt/templates')
      return json(200, {
        dataSet: [
          { id: 't-laptop', text: 'Laptop' },
          { id: 't-server', text: 'Server' },
        ],
      });
    if (p === '/tas/api/assetmgmt/assets') {
      if (url.searchParams.get('templateId') !== 't-laptop' || url.searchParams.get('archived') !== 'false')
        return json(200, { dataSet: [] });
      const start = Number(url.searchParams.get('pageStart'));
      return json(200, { dataSet: laptops.slice(start, start + 2) });
    }
    if (p === '/tas/api/incidents')
      return json(200, [
        { id: 'i1', number: 'I-1', majorCall: true, closed: false },
        { id: 'i2', number: 'I-2', majorCall: false, closed: false },
      ]);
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
});
afterAll(async () => {
  setGraphEndpoints(null, null);
  setTestCompletion(null);
  await app.close();
  await new Promise((r) => mock.close(r));
});

const create = async (module: string, body: object) => {
  const r = await admin.post(`/api/records/${module}`, body);
  expect(r.status).toBe(201);
  return r.body;
};
const controlByRef = async (controlId: string) =>
  (await admin.get(`/api/records/controls?q=${encodeURIComponent(controlId)}&pageSize=5`)).body.items.find(
    (c: any) => c.data.control_id === controlId,
  );

describe('registers and fields made in the interface', () => {
  it('adds a field to a built-in register and validates it', async () => {
    const res = await admin.patch('/api/admin/registers/assets', {
      fields: [
        { label: { en: 'Cost centre', de: 'Kostenstelle' }, type: 'text', list: true },
        {
          label: { en: 'Hosting', de: 'Hosting' },
          type: 'select',
          options: [{ label: { en: 'Cloud', de: 'Cloud' } }, { label: { en: 'On site', de: 'Vor Ort' } }],
        },
      ],
    });
    expect(res.status).toBe(200);
    const meta = (await admin.get('/api/meta')).body.modules.find((m: any) => m.key === 'assets');
    const cost = meta.fields.find((f: any) => f.label.en === 'Cost centre');
    expect(cost.key).toMatch(/^x_/);
    expect(cost.custom).toBe(true);
    const hosting = meta.fields.find((f: any) => f.label.en === 'Hosting');
    const a = await create('assets', {
      title: 'Billing system',
      data: { type: 'application', [cost.key]: 'CC-410', [hosting.key]: hosting.options[0].value },
    });
    expect(a.data[cost.key]).toBe('CC-410');
    expect(
      (
        await admin.post('/api/records/assets', {
          title: 'Bad',
          data: { type: 'application', [hosting.key]: 'nowhere' },
        })
      ).status,
    ).toBe(400);
    // The type of a field cannot change, because existing values would no longer fit.
    expect(
      (
        await admin.patch('/api/admin/registers/assets', {
          fields: [
            { key: cost.key, label: cost.label, type: 'number' },
            { key: hosting.key, label: hosting.label, type: 'select', options: hosting.options },
          ],
        })
      ).status,
    ).toBe(400);
  });

  it('creates a register with its own statuses, rights and references', async () => {
    const roles = (await admin.get('/api/admin/roles')).body as any[];
    const contributor = roles.find((r) => r.name === 'Contributor');
    const res = await admin.post('/api/admin/registers', {
      label: { en: 'Waiver', de: 'Verzicht' },
      labelPlural: { en: 'Waivers', de: 'Verzichte' },
      prefix: 'WVR',
      statuses: [
        { label: { en: 'Requested', de: 'Beantragt' }, color: 'amber' },
        { label: { en: 'Granted', de: 'Bewilligt' }, color: 'green' },
        { label: { en: 'Ended', de: 'Beendet' }, color: 'gray', closed: true },
      ],
      fields: [
        { label: { en: 'Reason', de: 'Begründung' }, type: 'textarea', required: true },
        { label: { en: 'Valid until', de: 'Gültig bis' }, type: 'date' },
      ],
      roles: { full: [contributor.id] },
    });
    expect(res.status).toBe(201);
    expect(res.body.key).toBe('waivers');
    // Without an area an own register goes under "More registers"; the three groups from before 0.35 are still understood.
    expect(res.body.area).toBe('more');
    expect((await admin.patch('/api/admin/registers/waivers', { area: 'governance' })).body.area).toBe('governance');
    expect((await admin.patch('/api/admin/registers/waivers', { group: 'assurance' })).body.area).toBe('audit');
    const navMeta = (await admin.get('/api/meta')).body;
    expect(navMeta.modules.find((m: any) => m.key === 'waivers')).toMatchObject({ area: 'audit' });
    expect(navMeta.modules.find((m: any) => m.key === 'waivers').group).toBeUndefined();
    expect(navMeta.modules.every((m: any) => navMeta.areas.some((a: any) => a.key === m.area))).toBe(true);
    expect((await admin.post('/api/records/waivers', { title: 'No reason' })).status).toBe(400);
    const reason = res.body.fields.find((f: any) => f.label.en === 'Reason').key;
    const { client: member } = await userWithRole(app, admin, 'Contributor');
    const made = await member.post('/api/records/waivers', {
      title: 'Legacy scanner without patches',
      data: { [reason]: 'Vendor support ended.' },
    });
    expect(made.status).toBe(201);
    expect(made.body.ref).toBe('WVR-0001');
    expect(made.body.status).toBe('requested');
    const { client: auditor } = await userWithRole(app, admin, 'Auditor');
    expect((await auditor.get('/api/records/waivers')).status).toBe(403);
    expect(
      (
        await admin.post('/api/admin/registers', {
          label: { en: 'X', de: 'X' },
          labelPlural: { en: 'Assets', de: 'Assets' },
          prefix: 'ZZ',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await admin.post('/api/admin/registers', {
          label: { en: 'Y', de: 'Y' },
          labelPlural: { en: 'Ys', de: 'Ys' },
          prefix: 'AST',
        })
      ).status,
    ).toBe(409);
    expect((await admin.del('/api/admin/registers/waivers')).status).toBe(409);
    expect((await admin.del('/api/admin/registers/assets')).status).toBe(400);
    expect((await member.get('/api/admin/registers')).status).toBe(403);
    expect(Object.keys((await admin.get('/api/openapi.json')).body.paths).length).toBeGreaterThan(40);
  });
});

describe('control testing and evidence', () => {
  it('moves a control from missing to proven, stale and failed', async () => {
    const c = await controlByRef('A.8.13');
    expect(c.data.assurance).toBe('missing');
    await admin.patch(`/api/records/controls/${c.id}`, {
      status: 'implemented',
      data: { test_frequency: 'quarterly', test_procedure: 'Restore a database.' },
    });
    const ev = await admin.post(`/api/controls/${c.id}/evidence`, {
      result: 'pass',
      method: 'test',
      description: 'Restore worked.',
    });
    expect(ev.status).toBe(201);
    expect(ev.body.ref).toMatch(/^EVD-/);
    let control = (await admin.get(`/api/records/controls/${c.id}`)).body;
    expect(control.data.assurance).toBe('proven');
    expect(control.data.last_tested).toBe(day(0));
    expect(control.data.next_test > day(80) && control.data.next_test < day(100)).toBe(true);
    expect(ev.body.data.valid_until).toBe(control.data.next_test);
    expect((await admin.get(`/api/controls/${c.id}/evidence`)).body.evidence).toHaveLength(1);

    run("UPDATE records SET data = json_set(data, '$.valid_until', ?) WHERE id = ?", day(-1), ev.body.id);
    expect(expireEvidence()).toBe(1);
    control = (await admin.get(`/api/records/controls/${c.id}`)).body;
    expect(control.data.assurance).toBe('stale');
    expect((await admin.get(`/api/records/evidence/${ev.body.id}`)).body.status).toBe('expired');

    await admin.post(`/api/controls/${c.id}/evidence`, { result: 'fail', description: 'Restore aborted.' });
    expect((await admin.get(`/api/records/controls/${c.id}`)).body.data.assurance).toBe('failed');
    const sum = (await admin.get('/api/assurance')).body;
    expect(sum.counts.failed).toBe(1);
    expect(sum.attention.map((a: any) => a.id)).toContain(c.id);
    expect((await admin.post(`/api/controls/${c.id}/evidence`, { result: 'maybe' })).status).toBe(400);
  });

  it('marks excluded controls as not required and reminds the owner of a due test', async () => {
    const c = await controlByRef('A.7.4');
    await admin.patch(`/api/records/controls/${c.id}`, {
      status: 'not_applicable',
      data: { applicable: false, justification: 'No own premises.' },
    });
    expect((await admin.get(`/api/records/controls/${c.id}`)).body.data.assurance).toBe('not_required');
    const me = (await admin.get('/api/me')).body;
    const d = await controlByRef('A.8.7');
    await admin.patch(`/api/records/controls/${d.id}`, {
      status: 'implemented',
      owner_id: me.id,
      data: { test_frequency: 'annual', next_test: day(5) },
    });
    expect(testReminders()).toBe(1);
    expect(testReminders()).toBe(0);
    const tasks = (await admin.get('/api/records/tasks?q=A.8.7')).body.items;
    expect(tasks).toHaveLength(1);
    expect(tasks[0].data.due_date).toBe(day(5));
  });

  it('lets an auditor read evidence but not record it', async () => {
    const auditor = client(
      app,
      (
        await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: 'auditor@test.example', password: 'another-long-password' },
        })
      ).cookies.reduce((h, c) => ({ ...h, cookie: `${c.name}=${c.value}` }), {}),
    );
    const c = await controlByRef('A.8.13');
    expect((await auditor.get(`/api/controls/${c.id}/evidence`)).body.evidence.length).toBe(2);
    expect((await auditor.post(`/api/controls/${c.id}/evidence`, { result: 'pass' })).status).toBe(403);
  });
});

describe('frameworks', () => {
  it('ships the IKT-Minimalstandard with 108 measures and rates them', async () => {
    const list = (await admin.get('/api/frameworks')).body as any[];
    expect(list.map((f) => f.key)).toEqual(
      expect.arrayContaining(['ikt-minimalstandard', 'iso27001', 'nis2', 'revdsg']),
    );
    const ikt = (await admin.get('/api/frameworks/ikt-minimalstandard')).body;
    const mobile = ikt.requirements.find((r: any) => r.code === 'DE.CM-5');
    expect(mobile.text).toBe('Stellen Sie sicher, dass Schadsoftware auf Mobilgeräten entdeckt werden kann.');
    expect(ikt.requirements.every((r: any) => r.text && r.text.endsWith('.'))).toBe(true);
    expect(ikt.requirements).toHaveLength(108);
    expect(ikt.groups.filter((g: any) => !g.parent).map((g: any) => g.code)).toEqual(['ID', 'PR', 'DE', 'RS', 'RC']);
    expect(ikt.max).toBe(4);
    const req = ikt.requirements.find((r: any) => r.code === 'PR.IP-4');
    expect(req.suggest).toContain('A.8.13');

    expect((await admin.patch(`/api/frameworks/${ikt.id}`, { defaultTarget: 3 })).status).toBe(200);
    expect((await admin.put(`/api/frameworks/${ikt.id}/requirements/${req.id}`, { maturity: 9 })).status).toBe(400);
    const rated = (
      await admin.put(`/api/frameworks/${ikt.id}/requirements/PR.IP-4`, {
        maturity: 2,
        note: 'Restore tests only for the ERP.',
      })
    ).body;
    expect(rated.maturity).toBe(2);
    expect(rated.gap).toBe(1);
    await admin.put(`/api/frameworks/${ikt.id}/requirements/PR.IP-9`, { maturity: 4, target: 4 });
    await admin.put(`/api/frameworks/${ikt.id}/requirements/RC.CO-1`, { applicable: false, note: 'Out of scope.' });

    const applied = (await admin.post(`/api/frameworks/${ikt.id}/apply-suggestions`)).body;
    expect(applied.added).toBeGreaterThan(100);
    expect((await admin.post(`/api/frameworks/${ikt.id}/apply-suggestions`)).body.added).toBe(0);
    const after = (await admin.get(`/api/frameworks/${ikt.id}`)).body;
    expect(after.stats.assessed).toBe(2);
    expect(after.stats.average).toBe(3);
    expect(after.stats.applicable).toBe(107);
    expect(after.stats.belowTarget).toBe(1);
    const backup = after.requirements.find((r: any) => r.code === 'PR.IP-4');
    expect(backup.controls.some((c: any) => c.title.startsWith('A.8.13'))).toBe(true);
    expect(backup.coverage).toBe('implemented');
    expect(after.groups.find((g: any) => g.code === 'PR').stats.assessed).toBe(2);

    const snap = await admin.post(`/api/frameworks/${ikt.id}/snapshots`, { label: 'Baseline' });
    expect(snap.status).toBe(201);
    expect((await admin.get(`/api/frameworks/${ikt.id}`)).body.snapshots).toHaveLength(1);
    const csv = await admin.get(`/api/frameworks/${ikt.id}/export.csv`);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(String(csv.body)).toContain('PR.IP-4');
  });

  it('maps Annex A to the control register and shows requirements on a control', async () => {
    const iso = (await admin.get('/api/frameworks/iso27001')).body;
    expect(iso.requirements).toHaveLength(93);
    expect(iso.requirements.every((r: any) => r.controls.length === 1)).toBe(true);
    const c = await controlByRef('A.8.13');
    const view = (await admin.get(`/api/controls/${c.id}/evidence`)).body;
    expect(view.requirements.map((r: any) => r.framework_key)).toEqual(
      expect.arrayContaining(['iso27001', 'ikt-minimalstandard']),
    );
    const keep = view.requirements.filter((r: any) => r.framework_key === 'iso27001').map((r: any) => r.id);
    expect((await admin.put(`/api/controls/${c.id}/requirements`, { requirements: keep })).status).toBe(200);
    expect((await admin.get(`/api/controls/${c.id}/evidence`)).body.requirements).toHaveLength(keep.length);
  });

  it('takes own frameworks and guards the built-in ones', async () => {
    const own = await admin.post('/api/frameworks', {
      name: 'Customer contract X',
      version: '2026',
      requirements: [
        { code: 'C-1', title: 'Encrypt backups', group: 'Data' },
        { code: 'C-2', title: 'Report incidents within 24 hours' },
      ],
    });
    expect(own.status).toBe(201);
    expect(own.body.requirements).toHaveLength(2);
    expect((await admin.del(`/api/frameworks/${own.body.id}`)).status).toBe(200);
    expect((await admin.del('/api/frameworks/iso27001')).status).toBe(409);
    const contributor = client(
      app,
      (
        await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: 'contributor@test.example', password: 'another-long-password' },
        })
      ).cookies.reduce((h, c) => ({ ...h, cookie: `${c.name}=${c.value}` }), {}),
    );
    expect((await contributor.get('/api/frameworks')).status).toBe(200);
    expect((await contributor.put('/api/frameworks/nis2/requirements/x', { maturity: 1 })).status).toBe(403);
  });
});

describe('policy acknowledgement', () => {
  let policy: any;
  let campaign: any;
  let groupId = '';

  it('freezes each approved version', async () => {
    policy = await create('policies', {
      title: 'Acceptable use policy',
      data: { version: '1.0', content: 'Lock your screen.', summary: 'Rules for everyone.' },
    });
    expect(
      (
        await admin.post('/api/acknowledgements', {
          policyId: policy.id,
          externals: [{ name: 'A', email: 'a@x.example' }],
        })
      ).status,
    ).toBe(409);
    await publish(admin, 'policies', policy.id);
    expect(
      (await admin.patch(`/api/records/policies/${policy.id}`, { data: { content: 'Changed while approved.' } }))
        .status,
    ).toBe(409);
    await admin.post(`/api/records/policies/${policy.id}/document/revise`, {});
    await admin.patch(`/api/records/policies/${policy.id}`, {
      data: { content: 'Lock your screen. Use the password manager.' },
    });
    await publish(admin, 'policies', policy.id, { version: '1.1' });
    const v = (await admin.get(`/api/policies/${policy.id}/versions`)).body;
    expect(v.versions.map((x: any) => x.version)).toEqual(['1.1', '1.0']);
    expect(v.can.request).toBe(true);
    expect((await admin.get(`/api/policies/${policy.id}/versions/${v.versions[1].id}`)).body.content).toBe(
      'Lock your screen.',
    );
  });

  it('asks groups, users and externals and collects sealed confirmations', async () => {
    const staff = await userWithRole(app, admin, 'Contributor', 'staff@test.example');
    const g = await admin.post('/api/admin/groups', { name: 'Field service', memberIds: [staff.id] });
    expect(g.status).toBe(201);
    groupId = g.body.id;
    const me = (await admin.get('/api/me')).body;
    await processOutbox(); // earlier mails, for example about control tests assigned to the admin
    sent.length = 0;
    const res = await admin.post('/api/acknowledgements', {
      policyId: policy.id,
      groups: [groupId],
      users: [me.id],
      externals: [
        { name: 'Mara Keller', email: 'Mara@Supplier.example' },
        { name: 'Dup', email: 'staff@test.example' },
      ],
      dueDate: day(14),
      followGroups: true,
      message: 'Please read.',
    });
    expect(res.status).toBe(201);
    campaign = res.body;
    expect(campaign.total).toBe(3);
    expect(campaign.version).toBe('1.1');
    await processOutbox();
    expect(sent.map((m) => m.to).sort()).toEqual(['admin@test.example', 'mara@supplier.example', 'staff@test.example']);
    const mail = sent.find((m) => m.to === 'mara@supplier.example')!;
    const token = /\/a\/([\w-]+)/.exec(JSON.stringify(mail))![1];

    const anon = client(app);
    expect((await anon.get('/api/public/acknowledgements/nope')).status).toBe(404);
    const page = await anon.get(`/api/public/acknowledgements/${token}`);
    expect(page.status).toBe(200);
    expect(page.body.policy.content).toContain('password manager');
    expect((await anon.post(`/api/public/acknowledgements/${token}/confirm`, { name: 'Mara Keller' })).status).toBe(
      400,
    );
    // The page keeps its own words for a name left empty and for a tick that is not set.
    const said = async (body: object) =>
      (await anon.post(`/api/public/acknowledgements/${token}/confirm`, body)).body.error;
    expect(await said({ name: '  ', confirm: true })).toBe('Please enter your full name');
    expect(await said({ name: 'Mara Keller', confirm: false })).toBe(
      'Please confirm that you have read and understood the document',
    );
    const ok = await anon.post(`/api/public/acknowledgements/${token}/confirm`, { name: 'Mara Keller', confirm: true });
    expect(ok.status).toBe(200);
    expect(ok.body.seal).toMatch(/^[0-9a-f]{64}$/);
    expect(
      (await anon.post(`/api/public/acknowledgements/${token}/confirm`, { name: 'Mara Keller', confirm: true })).status,
    ).toBe(409);

    // Staff confirm in the app without the link.
    const mine = (await staff.client.get('/api/acknowledgements/mine')).body;
    expect(mine).toHaveLength(1);
    expect((await staff.client.get('/api/my-work')).body.acknowledgements).toHaveLength(1);
    expect((await admin.get(`/api/acknowledgements/mine/${mine[0].id}`)).status).toBe(404);
    expect(
      (await staff.client.post(`/api/acknowledgements/mine/${mine[0].id}/confirm`, { confirm: true })).status,
    ).toBe(200);

    const detail = (await admin.get(`/api/acknowledgements/${campaign.id}`)).body;
    expect(detail.acknowledged).toBe(2);
    expect(detail.rate).toBe(67);
    const done = detail.recipients.filter((r: any) => r.status === 'acknowledged');
    expect(done.map((r: any) => r.method).sort()).toEqual(['link', 'session']);
    expect(done.every((r: any) => r.sealValid === true)).toBe(true);
    // A confirmation that was changed afterwards no longer matches its seal.
    run("UPDATE ack_recipients SET acknowledged_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", done[0].id);
    expect(
      (await admin.get(`/api/acknowledgements/${campaign.id}`)).body.recipients.find((r: any) => r.id === done[0].id)
        .sealValid,
    ).toBe(false);
    expect(String((await admin.get(`/api/acknowledgements/${campaign.id}/export.csv`)).body)).toContain(
      'mara@supplier.example',
    );
    expect((await staff.client.post('/api/acknowledgements', { policyId: policy.id, users: [staff.id] })).status).toBe(
      403,
    );
  });

  it('reminds, follows new group members and closes', async () => {
    await processOutbox();
    sent.length = 0;
    expect((await admin.post(`/api/acknowledgements/${campaign.id}/remind`)).body.sent).toBe(1);
    const late = await userWithRole(app, admin, 'Auditor', 'late@test.example');
    await admin.patch(`/api/admin/groups/${groupId}`, { memberIds: [late.id] });
    acknowledgementHousekeeping();
    await processOutbox();
    expect(sent.map((m) => m.to).sort()).toEqual(['admin@test.example', 'late@test.example']);
    expect((await admin.get(`/api/acknowledgements/${campaign.id}`)).body.total).toBe(4);
    run(
      "UPDATE ack_recipients SET sent_at = '2020-01-01T00:00:00.000Z', reminded_at = NULL WHERE campaign_id = ? AND email = 'late@test.example'",
      campaign.id,
    );
    sent.length = 0;
    acknowledgementHousekeeping();
    await processOutbox();
    expect(sent.map((m) => m.to)).toContain('late@test.example');
    expect((await admin.post(`/api/acknowledgements/${campaign.id}/close`)).body.status).toBe('closed');
    expect((await late.client.get('/api/acknowledgements/mine')).body).toHaveLength(0);
    const token = one<{ id: string }>(
      "SELECT id FROM ack_recipients WHERE campaign_id = ? AND email = 'late@test.example'",
      campaign.id,
    )!;
    expect((await late.client.post(`/api/acknowledgements/mine/${token.id}/confirm`, { confirm: true })).status).toBe(
      410,
    );
  });
});

describe('KPIs', () => {
  it('evaluates formulas and nested filters', () => {
    expect(evaluateFormula('100 * a / b', { a: 3, b: 4 })).toBe(75);
    expect(evaluateFormula('round(pct(a, b), 1) + max(1, 2) - min(4, abs(-3))', { a: 1, b: 3 })).toBe(32.3);
    expect(evaluateFormula('pct(a, b)', { a: 1, b: 0 })).toBeNaN();
    expect(() => evaluateFormula('a + process', { a: 1 })).toThrow();
    expect(() => evaluateFormula('a +', { a: 1 })).toThrow();
    const item = {
      name: 'NB-001',
      bitlocker: true,
      location: { name: 'Bern' },
      tags: [{ k: 'x' }, { k: 'y' }],
      seen: new Date(Date.now() - 40 * 86_400_000).toISOString(),
    };
    expect(
      matches(item, {
        all: [
          { field: 'location.name', op: 'eq', value: 'bern' },
          {
            any: [
              { field: 'bitlocker', op: 'true' },
              { field: 'name', op: 'starts_with', value: 'SRV' },
            ],
          },
          { not: { field: 'tags.k', op: 'contains', value: 'z' } },
        ],
      }),
    ).toBe(true);
    expect(matches(item, { field: 'tags.k', op: 'in', value: ['y', 'q'] })).toBe(true);
    expect(matches(item, { field: 'seen', op: 'older_than_days', value: 30 })).toBe(true);
    expect(matches(item, { field: 'missing', op: 'empty' })).toBe(true);
  });

  it('keeps manual values and derives the status', async () => {
    const k = await admin.post('/api/kpis', {
      name: 'Phishing click rate',
      unit: '%',
      direction: 'down',
      target: 5,
      warn: 10,
      definition: { type: 'manual' },
    });
    expect(k.status).toBe(201);
    expect(k.body.status).toBe('none');
    expect((await admin.post(`/api/kpis/${k.body.id}/values`, { value: 12, date: day(-30) })).body.status).toBe('bad');
    expect((await admin.post(`/api/kpis/${k.body.id}/values`, { value: 8, date: day(-10) })).body.status).toBe('warn');
    const last = (await admin.post(`/api/kpis/${k.body.id}/values`, { value: 4, note: 'Campaign of this month' })).body;
    expect(last.status).toBe('good');
    expect(last.values).toHaveLength(3);
    expect(last.latest.value).toBe(4);
    expect((await admin.post(`/api/kpis/${k.body.id}/values`, { value: 'many' })).status).toBe(400);
    expect((await admin.post(`/api/kpis/${k.body.id}/run`)).status).toBe(400);
  });

  it('computes from Microsoft Graph, following pages only on the Graph host', async () => {
    expect(
      (
        await admin.post('/api/kpis/test', {
          definition: {
            type: 'computed',
            formula: 'a',
            measures: [{ name: 'a', source: 'graph', path: '/v1.0/organization', aggregate: 'count' }],
          },
        })
      ).status,
    ).toBe(409);
    const s = await admin.put('/api/admin/settings', {
      integrations: {
        m365: { enabled: true, tenantId: 'tenant-1', clientId: 'client-1', clientSecret: 'graph-secret' },
      },
    });
    expect(s.status).toBe(200);
    expect(s.body.settings.integrations.m365.clientSecret).toBe('********');
    expect((await admin.post('/api/admin/settings/test-integration', { source: 'm365' })).body.ok).toBe(true);
    const path = '/v1.0/reports/authenticationMethods/userRegistrationDetails';
    const definition = {
      type: 'computed',
      formula: 'round(pct(mfa, users), 1)',
      measures: [
        { name: 'users', source: 'graph', path, aggregate: 'count' },
        { name: 'mfa', source: 'graph', path, aggregate: 'count', filter: { field: 'isMfaRegistered', op: 'true' } },
      ],
    };
    const test = await admin.post('/api/kpis/test', { definition });
    expect(test.status).toBe(200);
    expect(test.body.value).toBe(75);
    expect(test.body.measures.users.total).toBe(4);
    expect(test.body.measures.mfa.fields).toContain('methodsRegistered');
    expect(seen.some((u) => u.includes('elsewhere'))).toBe(false);
    const k = (
      await admin.post('/api/kpis', {
        name: 'MFA',
        unit: '%',
        direction: 'up',
        target: 95,
        frequency: 'daily',
        definition,
      })
    ).body;
    const ran = (await admin.post(`/api/kpis/${k.id}/run`)).body;
    expect(ran.latest.value).toBe(75);
    expect(ran.status).toBe('bad');
    const admins = {
      type: 'computed',
      formula: 'n',
      measures: [
        {
          name: 'n',
          source: 'graph',
          path,
          aggregate: 'count',
          filter: {
            all: [
              { field: 'isAdmin', op: 'true' },
              { field: 'isMfaRegistered', op: 'false' },
            ],
          },
        },
      ],
    };
    expect((await admin.post('/api/kpis/test', { definition: admins })).body.value).toBe(1);
    expect(
      (
        await admin.post('/api/kpis/test', {
          definition: { ...admins, measures: [{ ...admins.measures[0], path: 'https://evil.example/v1.0/users' }] },
        })
      ).status,
    ).toBe(400);
  });

  it('computes from TOPdesk assets of a template and from the registers', async () => {
    await admin.put('/api/admin/settings', {
      integrations: {
        topdesk: { enabled: true, baseUrl: `${base}/tas/api`, username: 'api-operator', password: 'app-password' },
      },
    });
    expect((await admin.get('/api/kpis/sources/topdesk-templates')).body.map((t: any) => t.name)).toEqual([
      'Laptop',
      'Server',
    ]);
    const def = (filter: object) => ({
      type: 'computed',
      formula: 'round(pct(ok, all), 0)',
      measures: [
        { name: 'all', source: 'topdesk_assets', template: 'Laptop', aggregate: 'count', filter },
        {
          name: 'ok',
          source: 'topdesk_assets',
          template: 'Laptop',
          aggregate: 'count',
          filter: { all: [filter, { field: 'bitlocker', op: 'true' }] },
        },
      ],
    });
    const bern = (
      await admin.post('/api/kpis/test', { definition: def({ field: 'location.name', op: 'eq', value: 'Bern' }) })
    ).body;
    expect(bern.measures.all.value).toBe(2);
    expect(bern.value).toBe(50);
    expect(
      seen.some((u) => u.includes('/assetmgmt/assets') && u.includes('pageStart=2') && u.includes('bitlocker')),
    ).toBe(true);
    const sum = {
      type: 'computed',
      formula: 'v',
      measures: [
        { name: 'v', source: 'topdesk_assets', template: 't-laptop', aggregate: 'sum', field: 'purchase-price' },
      ],
    };
    expect((await admin.post('/api/kpis/test', { definition: sum })).body.value).toBe(3600);
    expect(
      (
        await admin.post('/api/kpis/test', {
          definition: { ...sum, measures: [{ ...sum.measures[0], template: 'Printer' }] },
        })
      ).status,
    ).toBe(502);
    const major = {
      type: 'computed',
      formula: 'm',
      measures: [
        { name: 'm', source: 'topdesk_incidents', aggregate: 'count', filter: { field: 'majorCall', op: 'true' } },
      ],
    };
    expect((await admin.post('/api/kpis/test', { definition: major })).body.value).toBe(1);

    const own = {
      type: 'computed',
      formula: 'pct(proven, applicable)',
      measures: [
        {
          name: 'applicable',
          source: 'records',
          module: 'controls',
          aggregate: 'count',
          filter: { field: 'assurance', op: 'ne', value: 'not_required' },
        },
        {
          name: 'proven',
          source: 'records',
          module: 'controls',
          aggregate: 'count',
          filter: { field: 'assurance', op: 'eq', value: 'proven' },
        },
      ],
    };
    const r = (await admin.post('/api/kpis/test', { definition: own })).body;
    expect(r.measures.applicable.value).toBe(92);
    const sources = (await admin.get('/api/kpis/sources')).body;
    expect(sources.presets.length).toBeGreaterThan(5);
    const { client: reader } = await userWithRole(app, admin, 'Auditor', 'kpi-reader@test.example');
    expect((await reader.get('/api/kpis')).status).toBe(200);
    expect((await reader.post('/api/kpis/test', { definition: own })).status).toBe(403);
  });
});

describe('gap checks and questions', () => {
  it('names what is missing in a record and across the ISMS', async () => {
    const risk = await create('risks', {
      title: 'Ransomware on file servers',
      status: 'treatment',
      data: { likelihood: 4, impact: 5, treatment: 'mitigate' },
    });
    let f = (await admin.get(`/api/records/risks/${risk.id}/check`)).body;
    expect(f[0].code).toBe('risk.no_control');
    expect(f[0].severity).toBe('high');
    expect(f.map((x: any) => x.code)).toEqual(expect.arrayContaining(['risk.no_residual', 'risk.no_plan', 'owner']));
    expect(f[0].message.de).not.toMatch(/ß|–|—/);
    const c = await controlByRef('A.8.13');
    await admin.post('/api/links', { a: c.id, b: risk.id, relation: 'mitigates' });
    f = (await admin.get(`/api/records/risks/${risk.id}/check`)).body;
    expect(f.map((x: any) => x.code)).not.toContain('risk.no_control');
    expect((await admin.get(`/api/records/controls/${c.id}/check`)).body.map((x: any) => x.code)).toContain(
      'control.test_failed',
    );
    const sup = await create('suppliers', { title: 'Hosting AG', data: { criticality: 'critical' } });
    expect((await admin.get(`/api/records/suppliers/${sup.id}/check`)).body[0].code).toBe('supplier.never_assessed');
    const all = (await admin.get('/api/checks')).body;
    expect(all.counts.high).toBeGreaterThanOrEqual(2);
    expect(all.items[0].findings[0].severity).toBe('high');
    expect(all.byModule.find((m: any) => m.module === 'risks').records).toBe(1);
    const overview = (await admin.get('/api/overview')).body;
    expect(overview.gaps.total).toBe(all.total);
    expect(overview.frameworks.length).toBeGreaterThanOrEqual(4);
  });

  it('answers questions with what the person may read, and reviews a record', async () => {
    expect((await admin.post('/api/ai/ask', { question: 'Which risks are open?' })).status).toBe(409);
    await admin.put('/api/admin/settings', { ai: { provider: 'openai', apiKey: 'sk-test', model: 'gpt-test' } });
    const calls: { system: string; user: string }[] = [];
    setTestCompletion(async (system, user) => {
      calls.push({ system, user });
      return 'RSK-0001 is the only open risk.';
    });
    const res = await admin.post('/api/ai/ask', {
      question: 'Which ransomware risks are open?',
      history: [
        { role: 'user', text: 'Hello' },
        { role: 'assistant', text: 'Hi' },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.answer).toContain('RSK-0001');
    expect(calls[0].user).toContain('Ransomware on file servers');
    expect(calls[0].user).toContain('Records that match the question');
    expect(calls[0].user).toContain('IKT-Minimalstandard');
    expect(calls[0].user).toContain('<conversation>');

    // Someone without rights on risks gets a digest without them.
    await admin.get('/api/admin/roles');
    const role = await admin.post('/api/admin/roles', {
      name: 'Asset reader',
      permissions: ['assets.read', 'ai.chat'],
    });
    expect(role.status).toBe(201);
    const u = await admin.post('/api/admin/users', {
      email: 'narrow@test.example',
      name: 'Narrow',
      password: 'another-long-password',
      roleIds: [role.body.id],
    });
    const cookie = (
      await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'narrow@test.example', password: 'another-long-password' },
      })
    ).cookies.find((c) => c.name === 'sw_session')!;
    expect(u.status).toBe(201);
    const narrow = client(app, { cookie: `sw_session=${cookie.value}` });
    await narrow.post('/api/ai/ask', { question: 'Which ransomware risks are open?' });
    expect(calls[1].user).not.toContain('Ransomware');
    expect(calls[1].user).not.toContain('## Frameworks');
    expect(calls[1].user).toContain('Billing system');

    const risk = (await admin.get('/api/records/risks')).body.items[0];
    const rev = await admin.post('/api/ai/review', { module: 'risks', id: risk.id });
    expect(rev.status).toBe(200);
    expect(calls[2].user).toContain('Already found');
    expect(calls[2].user).toContain('High risk without a residual rating');
    expect((await narrow.post('/api/ai/review', { module: 'risks', id: risk.id })).status).toBe(403);
    await admin.put('/api/admin/settings', { ai: { shareContext: false } });
    expect((await admin.post('/api/ai/ask', { question: 'Anything?' })).status).toBe(409);
  });
});

describe('MCP tools for the new features', () => {
  it('lists and runs them with the rights of the token owner', async () => {
    const token = (await admin.post('/api/me/tokens', { name: 'mcp' })).body.token;
    const rpc = async (name: string, args: object = {}) => {
      const res = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      });
      const body = JSON.parse(res.body);
      return body.result?.structuredContent ?? JSON.parse(body.result.content[0].text);
    };
    const fw = await rpc('list_frameworks');
    expect(JSON.stringify(fw)).toContain('ikt-minimalstandard');
    const rated = await rpc('assess_requirement', {
      framework: 'ikt-minimalstandard',
      requirement: 'ID.AM-1',
      maturity: 3,
    });
    expect(JSON.stringify(rated)).toContain('ID.AM-1');
    const ev = await rpc('record_evidence', {
      control: (await controlByRef('A.5.15')).ref,
      result: 'pass',
      description: 'Access review done.',
    });
    expect(JSON.stringify(ev)).toContain('EVD-');
    expect(JSON.stringify(await rpc('find_gaps', { severity: 'high' }))).toContain('SUP-0001');
    expect(JSON.stringify(await rpc('list_kpis'))).toContain('MFA');
    expect(JSON.stringify(await rpc('list_acknowledgements'))).toContain('Acceptable use policy');
    expect(JSON.stringify(await rpc('control_assurance'))).toContain('proven');
  });
});
