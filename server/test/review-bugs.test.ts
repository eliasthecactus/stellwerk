import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { login, setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { loadUser } from '../src/auth.js';
import { all, one, run } from '../src/db.js';
import { recordContext } from '../src/routes/integrations.js';
import { startAssetReviews } from '../src/services/assetReviews.js';
import { listBackups, runSchedule, saveSchedule } from '../src/services/backup.js';
import { campaignHousekeeping } from '../src/services/campaigns.js';
import { settle } from '../src/services/events.js';
import { getRecord } from '../src/services/records.js';
import { Ctx, chartData, scoped } from '../src/services/reportData.js';
import { getSettings, resetSettingsCache } from '../src/services/settings.js';
import { matches } from '../src/services/workflows.js';

/** Findings of the review of the whole repository at version 0.36.1, each with what went wrong. */
let app: FastifyInstance;
let admin: Client;
let adminId: string;
let cookie = '';
let mock: http.Server;
const seen: string[] = [];
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const create = async (module: string, title: string, data: object = {}, extra: object = {}) => {
  const r = await admin.post(`/api/records/${module}`, { title, data, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
};
const groupOf = async (name: string, memberIds: string[] = []) =>
  (await admin.post('/api/admin/groups', { name, memberIds })).body.id as string;
/** Somebody with exactly these permissions. */
const userWith = async (name: string, permissions: string[]) => {
  const role = await admin.post('/api/admin/roles', { name: `Role of ${name}`, permissions });
  const email = `${name}@test.example`;
  const u = await admin.post('/api/admin/users', {
    email,
    name,
    password: 'another-long-password',
    roleIds: [role.body.id],
  });
  expect(u.status, JSON.stringify(u.body)).toBe(201);
  return { id: u.body.id as string, client: await login(app, email, 'another-long-password') };
};

beforeAll(async () => {
  ({ app, admin } = await setup());
  adminId = (await admin.get('/api/me')).body.id;
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { email: 'admin@test.example', password: 'correct-horse-battery' },
  });
  cookie = `sw_session=${res.cookies.find((c) => c.name === 'sw_session')!.value}`;
  mock = http.createServer((req, res) => {
    seen.push(req.url ?? '');
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });
  await new Promise<void>((r) => mock.listen(0, '127.0.0.1', r));
});
afterAll(async () => {
  await shutdown(app);
  await new Promise((r) => mock.close(r));
});

describe('the path of a request', () => {
  it('judges an encoded path by the route it reaches, for the access rules', async () => {
    const access = {
      enabled: true,
      defaultAction: 'deny',
      proxies: [],
      networks: [
        { id: 'local', name: 'This host', ranges: ['127.0.0.0/8', '::1'] },
        { id: 'office', name: 'Office', ranges: ['10.0.0.0/8'] },
      ],
      rules: [
        { id: 'a', name: 'This host', action: 'allow', via: ['direct'], from: ['local'] },
        {
          id: 'b',
          name: 'Office uses the web app',
          action: 'allow',
          via: ['direct'],
          from: ['office'],
          areas: ['portal'],
        },
      ],
    };
    expect((await admin.put('/api/admin/settings', { access })).status).toBe(200);
    const token = (await admin.post('/api/me/tokens', { name: 'ci' })).body.token as string;
    const bearer = { authorization: `Bearer ${token}` };
    const office = async (url: string, headers: Record<string, string> = {}, method: 'GET' | 'POST' = 'GET') =>
      (
        await app.inject({
          method,
          url,
          remoteAddress: '10.1.1.1',
          headers,
          ...(method === 'POST' ? { payload: {} } : {}),
        })
      ).statusCode;
    try {
      // The office reaches the web app, and nothing else, however the path is spelled.
      expect(await office('/api/auth/config')).toBe(200);
      expect(await office('/%61pi/auth/config')).toBe(200);
      for (const url of ['/mcp', '/%6dcp', '/%6Dcp', '/mcp#x', '/mcp?x=1'])
        expect(await office(url, bearer, 'POST'), url).toBe(403);
      for (const url of [
        '/scim/v2/Users',
        '/%73cim/v2/Users',
        '/api/openapi.json',
        '/%61pi/openapi.json',
        '/api/docs',
        '/%61pi/docs',
      ])
        expect(await office(url), url).toBe(403);
      for (const url of ['/api/records/risks', '/%61pi/records/risks', '/api/%72ecords/risks'])
        expect(await office(url, bearer), url).toBe(403);
      // An address the router does not decode a second time is no route, and nothing of the API answers there.
      expect(await office('/%2561pi/records/risks', bearer)).toBe(404);
    } finally {
      await admin.put('/api/admin/settings', { access: { enabled: false } });
    }
  });

  it('asks a browser session for the header on writes, also with an encoded path', async () => {
    for (const url of ['/api/records/tasks', '/%61pi/records/tasks', '/api/%72ecords/tasks']) {
      const res = await app.inject({
        method: 'POST',
        url,
        payload: { title: 'From another site' },
        headers: { cookie },
      });
      expect(res.statusCode, url).toBe(403);
    }
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/%61pi/records/tasks',
          payload: { title: 'From the web app' },
          headers: { cookie, 'x-requested-with': 'test' },
        })
      ).statusCode,
    ).toBe(201);
    expect(all("SELECT 1 FROM records WHERE title = 'From another site'")).toHaveLength(0);
  });
});

describe('settings', () => {
  it('keeps the reviewers and approvers per document type over a restart', async () => {
    const put = await admin.put('/api/admin/settings', {
      documents: {
        approvers: { policy: { users: [adminId], groups: [], all: true } },
        reviewers: { policy: { users: [adminId], groups: [] } },
      },
    });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    const saved = structuredClone(getSettings().documents);
    expect(saved.approvers.policy).toMatchObject({ users: [adminId], all: true });
    resetSettingsCache();
    expect(getSettings().documents).toEqual(saved);
    // The next save of anything else writes back what it read.
    await admin.put('/api/admin/settings', { general: { orgName: 'Any other save' } });
    resetSettingsCache();
    expect(getSettings().documents).toEqual(saved);
    await admin.put('/api/admin/settings', { documents: { approvers: {}, reviewers: {} } });
  });
});

describe('restricted records', () => {
  it('does not attach a form request to a record the sender may not read, and keeps its requests from others', async () => {
    const g = await groupOf('Procurement only');
    const supplier = await create(
      'suppliers',
      'Secret supplier',
      { contact_email: 'ceo@secret.example', contact_name: 'Hidden Contact' },
      { restricted_to: [g] },
    );
    const form = (
      await admin.post('/api/forms', {
        name: 'Questionnaire',
        fields: [{ key: 'q1', label: 'Question', type: 'text' }],
      })
    ).body;
    const sender = await userWith('formsender', ['forms.manage', 'forms.read']);
    for (const recordId of [supplier.id, supplier.ref, supplier.ref.toLowerCase()]) {
      expect(
        (await sender.client.post('/api/form-requests', { formId: form.id, recordId, notify: false })).status,
        recordId,
      ).toBe(404);
    }
    // Sent by somebody who may. The request carries the contact of the supplier and later its answers.
    const sent = await admin.post('/api/form-requests', { formId: form.id, recordId: supplier.id, notify: false });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    const own = await sender.client.post('/api/form-requests', {
      formId: form.id,
      recipientEmail: 'someone@else.example',
      notify: false,
    });
    expect(own.status, JSON.stringify(own.body)).toBe(201);
    expect((await sender.client.get('/api/form-requests')).body.map((r: any) => r.id)).toEqual([own.body.id]);
    expect((await sender.client.get(`/api/form-requests?recordId=${supplier.id}`)).body).toHaveLength(0);
    expect((await sender.client.get(`/api/form-requests/${sent.body.id}`)).status).toBe(404);
    expect((await sender.client.post(`/api/form-requests/${sent.body.id}/revoke`)).status).toBe(404);
    expect((await sender.client.del(`/api/form-requests/${sent.body.id}`)).status).toBe(404);
    expect((await admin.get(`/api/form-requests/${sent.body.id}`)).body).toMatchObject({
      status: 'sent',
      recipientEmail: 'ceo@secret.example',
      record: { ref: supplier.ref, title: 'Secret supplier' },
    });
    expect((await admin.get('/api/form-requests')).body.map((r: any) => r.id)).toContain(sent.body.id);
  });

  it('does not fill a test request with a record the person may not see', async () => {
    const port = (mock.address() as AddressInfo).port;
    const g = await groupOf('Risk board');
    const risk = await create(
      'risks',
      'Board-only risk',
      { likelihood: 4, impact: 5, description: 'very secret text' },
      { restricted_to: [g] },
    );
    const open = await create('risks', 'Known risk', { likelihood: 1, impact: 1 });
    const u = await userWith('kpiperson', ['kpis.manage', 'kpis.read', 'risks.read']);
    const request = { method: 'GET', url: `http://127.0.0.1:${port}/?t={{record.title}}` };
    expect((await u.client.post('/api/http/test', { recordId: risk.ref, request })).status).toBe(404);
    expect(seen).toHaveLength(0);
    expect((await u.client.post('/api/http/test', { recordId: open.ref, request })).status).toBe(200);
    expect(seen).toEqual(['/?t=Known%20risk']);
  });

  it('leaves linked records the person may not see out of what the AI is told', async () => {
    const g = await groupOf('Legal');
    const hidden = await create('risks', 'Pending lawsuit', { likelihood: 2, impact: 5 }, { restricted_to: [g] });
    const shown = await create('risks', 'Late deliveries', { likelihood: 2, impact: 2 });
    const asset = await create('assets', 'Contract archive', { type: 'application' });
    for (const r of [hidden, shown])
      expect((await admin.post('/api/links', { a: r.id, b: asset.id, relation: 'affects' })).status).toBeLessThan(300);
    const auditor = await userWithRole(app, admin, 'Auditor', 'aud.ai@test.example');
    const told = recordContext(loadUser(auditor.id, 'session')!, 'assets', 'description', getRecord(asset.id), {});
    expect(told).toContain('Late deliveries');
    expect(told).not.toContain('Pending lawsuit');
    expect(recordContext(loadUser(adminId, 'session')!, 'assets', 'description', getRecord(asset.id), {})).toContain(
      'Pending lawsuit',
    );
  });

  it('keeps the earlier title of a restricted record out of a report on a past period', async () => {
    const g = await groupOf('Board');
    const risk = await create('risks', 'Takeover of Example AG', { likelihood: 3, impact: 5 }, { restricted_to: [g] });
    run(
      'UPDATE records SET created_at = ? WHERE id = ?',
      new Date(Date.now() - 10 * 86_400_000).toISOString(),
      risk.id,
    );
    expect((await admin.patch(`/api/records/risks/${risk.id}`, { title: 'Project Alpha' })).status).toBe(200);
    const ctx = new Ctx(
      { start: day(-9), end: day(-1), compareStart: null, compareEnd: null },
      'en',
      loadUser(adminId, 'session')!,
    );
    for (const at of [day(-1), day(0)])
      expect(ctx.at('risks', at).find((r) => r.id === risk.id)?.title, at).toBe('Restricted record');
  });

  it('stays usable after one of its groups is deleted', async () => {
    const [gone, stays] = [await groupOf('Gone soon'), await groupOf('Stays')];
    const asset = await create(
      'assets',
      'Restricted asset',
      { type: 'application', review_cycle: 'yearly', review_date: day(5) },
      { restricted_to: [gone, stays] },
    );
    const task = await create(
      'tasks',
      'Recurring restricted',
      { recurrence: 'weekly', due_date: day(1) },
      { restricted_to: [gone] },
    );
    expect((await admin.del(`/api/admin/groups/${gone}`)).status).toBe(200);
    // Still restricted, to who is left: the other group, and owner and creator.
    expect((await admin.get(`/api/records/assets/${asset.id}`)).body.restricted_to).toEqual([stays]);
    expect((await admin.get(`/api/records/tasks/${task.id}`)).body.restricted_to).toEqual([]);
    const auditor = await userWithRole(app, admin, 'Auditor', 'aud.grp@test.example');
    expect((await auditor.client.get(`/api/records/tasks/${task.id}`)).status).toBe(404);
    // What copies the restriction to a new record works again: the review of the asset, the next recurring task.
    expect(startAssetReviews()).toBe(1);
    expect((await admin.patch(`/api/records/tasks/${task.id}`, { status: 'done' })).status).toBe(200);
    await settle();
    expect(
      all<{ restricted_to: string }>(
        "SELECT restricted_to FROM records WHERE module = 'tasks' AND title = 'Recurring restricted'",
      ).map((t) => t.restricted_to),
    ).toEqual(['[]', '[]']);
    expect((await admin.patch(`/api/records/assets/${asset.id}`, { restricted_to: [stays] })).status).toBe(200);
  });
});

describe('administration', () => {
  it('removes the oldest backups of a schedule whatever its name is', async () => {
    const actor = { id: null, label: 'test' };
    // Cut off after 20 characters this name ends in a hyphen.
    const s = saveSchedule(
      null,
      { name: 'Daily database dump 1', frequency: 'daily', time: '02:00', keep: 1, enabled: true },
      actor,
    );
    await runSchedule(s.id, actor);
    await new Promise((r) => setTimeout(r, 1100));
    const last = await runSchedule(s.id, actor);
    expect(last.lastStatus).toBe('ok');
    expect(listBackups().map((f) => f.name)).toEqual([last.lastFile]);
  });

  it('does not disable the emergency administrator, however "off" is written', async () => {
    const roles = (await admin.get('/api/admin/roles')).body as any[];
    await admin.post('/api/admin/users', {
      email: 'second.admin@test.example',
      name: 'Second',
      password: 'another-long-password',
      roleIds: [roles.find((r) => r.name === 'Administrator').id],
    });
    const second = await login(app, 'second.admin@test.example', 'another-long-password');
    for (const active of [false, 0, null, ''])
      expect((await second.patch(`/api/admin/users/${adminId}`, { active })).status, String(active)).toBe(409);
    expect((await admin.get('/api/me')).status).toBe(200);
    expect((await second.patch(`/api/admin/users/${adminId}`, { active: true, name: 'Still here' })).status).toBe(200);
  });

  it('uses a connection whose address was saved with capitals or the default port', async () => {
    const port = (mock.address() as AddressInfo).port;
    seen.length = 0;
    const c = await admin.post('/api/admin/http-connections', {
      name: 'Capitals',
      baseUrl: `http://LOCALHOST:${port}/v1`,
      authType: 'none',
    });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const t = await admin.post('/api/http/test', { request: { method: 'GET', connection: c.body.id, url: '/items' } });
    expect(t.status, JSON.stringify(t.body)).toBe(200);
    expect(seen).toEqual(['/v1/items']);
    // Another host that only starts the same way is still refused.
    const other = await admin.post('/api/http/test', {
      request: { method: 'GET', connection: c.body.id, url: `http://localhost:${port}.example.com/v1/items` },
    });
    expect(other.status).toBe(400);
  });

  it('answers a request it cannot read with what is wrong, not with a server error', async () => {
    expect((await admin.post('/api/records/tasks', { title: 'Text as data', data: 'abc' })).status).toBe(400);
    expect((await admin.post('/api/records/tasks', { title: 'A list as data', data: [1] })).status).toBe(400);
    const task = await create('tasks', 'Zebra crossing');
    expect((await admin.patch(`/api/records/tasks/${task.id}`, { data: 'abc' })).status).toBe(400);
    expect((await admin.get('/api/records/tasks?status=open&status=done')).status).toBe(200);
    expect((await admin.get('/api/records/tasks?search=a&search=Zebra')).body.total).toBe(1);
    expect((await admin.post('/api/me/tokens', { name: 'Far', expiresInDays: 1e12 })).status).toBe(400);
    expect((await admin.post('/api/me/tokens', { name: 'Near', expiresInDays: 30 })).body.token).toMatch(/^swk_/);
  });
});

describe('workflows, trainings and reports', () => {
  it('compares dates in a workflow condition', async () => {
    const r = await create('risks', 'With a review date', { likelihood: 2, impact: 3, review_date: '2026-12-01' });
    const holds = (field: string, op: string, value: unknown) =>
      matches([{ field, op, value } as any], {
        record: getRecord(r.id),
        answers: { sent: '2026-12-01T08:30:00.000Z' },
      });
    expect(holds('review_date', 'lt', '2027-01-01')).toBe(true);
    expect(holds('review_date', 'gt', '2026-01-01')).toBe(true);
    expect(holds('review_date', 'gt', '2027-01-01')).toBe(false);
    expect(holds('review_date', 'gte', '2026-12-01')).toBe(true);
    expect(holds('review_date', 'lte', '2026-11-30')).toBe(false);
    // A date with a time against a day counts by the day.
    expect(holds('answers.sent', 'lte', '2026-12-01')).toBe(true);
    expect(holds('answers.sent', 'gt', '2026-12-01')).toBe(false);
    // Numbers as before, and text has no order.
    expect(holds('likelihood', 'lt', '3')).toBe(true);
    expect(holds('likelihood', 'gt', 10)).toBe(false);
    expect(holds('title', 'gt', 'A')).toBe(false);
  });

  it('reads the result of a training as learning platforms write it', async () => {
    const staff = await userWithRole(app, admin, 'Contributor', 'staff.words@test.example');
    const t = await create('trainings', 'Phishing basics', { kind: 'elearning' }, { status: 'active' });
    const c = (
      await admin.post('/api/campaigns', { kind: 'training', recordId: t.id, users: [staff.id, adminId], send: true })
    ).body;
    const csv =
      'email,passed\nstaff.words@test.example,Bestanden\nadmin@test.example,Nicht bestanden\nstaff.words@test.example,perhaps';
    const preview = (await admin.post(`/api/campaigns/${c.id}/import`, { csv })).body;
    expect(preview.rows.map((r: any) => [r.action, r.status ?? null])).toEqual([
      ['complete', 'completed'],
      ['complete', 'failed'],
      ['error', null],
    ]);
    expect(preview.rows[2].errors[0]).toContain('perhaps');
    for (const [word, status] of [
      ['Passed', 'completed'],
      ['yes', 'completed'],
      ['Failed', 'failed'],
      ['0', 'failed'],
    ]) {
      const row = (
        await admin.post(`/api/campaigns/${c.id}/items/complete`, {
          dryRun: true,
          items: [{ email: 'staff.words@test.example', passed: word }],
        })
      ).body.rows[0];
      expect(row.status, word).toBe(status);
    }
  });

  it('takes an item out of overdue once the date is moved out', async () => {
    const staff = await userWithRole(app, admin, 'Contributor', 'staff.due@test.example');
    const t = await create('trainings', 'Clean desk', { kind: 'elearning' }, { status: 'active' });
    const c = (
      await admin.post('/api/campaigns', {
        kind: 'training',
        recordId: t.id,
        users: [staff.id],
        dueDate: day(5),
        send: true,
      })
    ).body;
    const status = () =>
      one<{ status: string }>('SELECT status FROM campaign_items WHERE campaign_id = ?', c.id)!.status;
    run('UPDATE campaigns SET due_date = ? WHERE id = ?', day(-2), c.id);
    campaignHousekeeping();
    expect(status()).toBe('overdue');
    expect((await admin.get(`/api/records/trainings/${t.id}`)).body.data.overdue_count).toBe(1);
    expect((await admin.patch(`/api/campaigns/${c.id}`, { dueDate: day(10) })).status).toBe(200);
    campaignHousekeeping();
    expect(status()).toBe('assigned');
    expect((await admin.get(`/api/records/trainings/${t.id}`)).body.data.overdue_count).toBe(0);
  });

  it('does not count somebody who is exempt, also with an older completion that has lapsed', async () => {
    const staff = await userWithRole(app, admin, 'Contributor', 'staff.exempt@test.example');
    const t = await create(
      'trainings',
      'Fire safety',
      { kind: 'classroom', frequency: 'yearly' },
      { status: 'active' },
    );
    const first = (
      await admin.post('/api/campaigns', { kind: 'training', recordId: t.id, users: [staff.id], send: true })
    ).body;
    expect(
      (
        await admin.post(`/api/campaigns/${first.id}/items/complete`, {
          items: [{ email: 'staff.exempt@test.example', completed_on: day(-500) }],
        })
      ).body.counts.complete,
    ).toBe(1);
    expect((await admin.post(`/api/campaigns/${first.id}/close`, {})).status).toBe(200);
    expect((await admin.get(`/api/records/trainings/${t.id}`)).body.data).toMatchObject({
      assigned_count: 1,
      completed_count: 0,
      completion_rate: 0,
    });
    // The item of the second round is dated by when it was sent, after the completion above was recorded.
    await new Promise((r) => setTimeout(r, 20));
    const second = (
      await admin.post('/api/campaigns', { kind: 'training', recordId: t.id, users: [staff.id], send: true })
    ).body;
    expect(
      (
        await admin.post(`/api/campaigns/${second.id}/items/complete`, {
          items: [{ email: 'staff.exempt@test.example', status: 'exempt' }],
        })
      ).body.counts.complete,
    ).toBe(1);
    expect((await admin.get(`/api/records/trainings/${t.id}`)).body.data).toMatchObject({
      assigned_count: null,
      completion_rate: null,
    });
  });

  it('lists an incident nobody dated where the key figure counts it', async () => {
    const incident = await create('incidents', 'Undated incident', {
      type: 'other',
      severity: 'low',
      description: 'x',
    });
    const ctx = new Ctx(
      { start: day(-1), end: day(0), compareStart: null, compareEnd: null },
      'en',
      loadUser(adminId, 'session')!,
    );
    expect(scoped(ctx, 'incidents', { scope: 'period', dateField: 'occurred_at' }).map((i) => i.id)).toContain(
      incident.id,
    );
    // A date that is simply not set stays out, as before.
    expect(scoped(ctx, 'incidents', { scope: 'period', dateField: 'closed_at' }).map((i) => i.id)).not.toContain(
      incident.id,
    );
  });

  it('writes the short dates of a KPI chart the way the language does', async () => {
    const made = await admin.post('/api/kpis', { name: 'Open tasks', unit: '', source: { type: 'manual' } });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(
      (await admin.post(`/api/kpis/${made.body.id}/values`, { date: '2026-12-24', value: 3 })).status,
    ).toBeLessThan(300);
    const period = { start: '2026-12-01', end: '2026-12-31', compareStart: null, compareEnd: null };
    const categories = (lang: 'en' | 'de') =>
      chartData(new Ctx(period, lang, loadUser(adminId, 'session')!), { source: 'kpis', kpis: [made.body.id] }, {})
        .categories;
    expect(categories('en')).toEqual(['24/12/26']);
    expect(categories('de')).toEqual(['24.12.26']);
  });
});
