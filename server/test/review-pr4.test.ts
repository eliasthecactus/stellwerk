import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { publish, setup, userWithRole, type Client } from './helpers.js';
import { all, one, run } from '../src/db.js';
import { systemActor } from '../src/http.js';
import { assetsOf, loadCsvAccounts } from '../src/services/accessReviews.js';
import { getCampaign } from '../src/services/campaigns.js';
import { plusYear } from '../src/services/documents.js';
import { assignContinuously } from '../src/services/training.js';

/** Findings of the review of pull request 4, each with what went wrong. */
let app: FastifyInstance;
let admin: Client;
let adminId: string;
let group: string;
let staff: { id: string; client: Client };
let auditor: { id: string; client: Client };
let manager: { id: string; client: Client };
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const create = async (module: string, title: string, data: object = {}, extra: object = {}) => {
  const r = await admin.post(`/api/records/${module}`, { title, data, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
};
const link = async (a: string, b: string, relation: string) => {
  const r = await admin.post('/api/links', { a, b, relation });
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
};
const get = async (module: string, id: string) => (await admin.get(`/api/records/${module}/${id}`)).body;
const itemsOf = (campaign: string) =>
  all<any>('SELECT * FROM campaign_items WHERE campaign_id = ? ORDER BY rowid', campaign);
const systemCodes = async () => (await admin.get('/api/checks')).body.system.map((f: any) => f.code) as string[];

beforeAll(async () => {
  ({ app, admin } = await setup());
  adminId = one<{ id: string }>("SELECT id FROM users WHERE email = 'admin@test.example'")!.id;
  staff = await userWithRole(app, admin, 'Contributor');
  auditor = await userWithRole(app, admin, 'Auditor');
  manager = await userWithRole(app, admin, 'ISMS Manager');
  group = (await admin.post('/api/admin/groups', { name: 'Security team' })).body.id;
  run('INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)', group, adminId);
});
afterAll(() => app.close());

describe('restricted records', () => {
  it('are not named by the sealed sign-off of a DPIA', async () => {
    const activity = await create('processing_activities', 'Scoring', {
      role: 'controller',
      purpose: 'Limits',
      profiling: 'high_risk',
    });
    const risk = await create(
      'risks',
      'Misconduct case Zebra',
      { likelihood: 2, impact: 2, treatment: 'mitigate' },
      { restricted_to: [group] },
    );
    const dpia = await create('dpias', 'DPIA scoring', {
      necessity: 'n',
      risks_to_subjects: 'r',
      measures: 'm',
      residual_risk: 'medium',
    });
    await link(dpia.id, activity.id, 'related');
    await link(dpia.id, risk.id, 'related');
    const signed = await admin.post(`/api/dpias/${dpia.id}/sign-off`, { reason: 'Acceptable.' });
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    const mine = (await admin.get(`/api/dpias/${dpia.id}/sign-off`)).body;
    expect(mine.decisions[0].statement.risks.map((r: any) => r.title)).toEqual(['Misconduct case Zebra']);
    const seen = await auditor.client.get(`/api/dpias/${dpia.id}/sign-off`);
    expect(seen.status).toBe(200);
    expect(seen.body.decisions[0].statement.risks).toEqual([]);
    expect(seen.body.decisions[0].statement.activities.map((a: any) => a.ref)).toEqual([activity.ref]);
    expect(JSON.stringify(seen.body)).not.toContain('Zebra');
  });

  it('keep their hosts out of the list of hosts without an asset', async () => {
    const open = await create('vulnerabilities', 'Old TLS', { severity: 'low' });
    const secret = await create(
      'vulnerabilities',
      'Pentest finding',
      { severity: 'critical' },
      { restricted_to: [group] },
    );
    await admin.post(`/api/vulnerabilities/${open.id}/findings`, { host: 'plain01.corp.example' });
    await admin.post(`/api/vulnerabilities/${secret.id}/findings`, { host: 'db-prod-01.corp.example', ip: '10.0.0.5' });
    const hosts = async (c: Client) => {
      const r = await c.get('/api/vulnerabilities/hosts');
      expect(r.status).toBe(200);
      return r.body.map((h: any) => h.host) as string[];
    };
    expect(await hosts(admin)).toEqual(expect.arrayContaining(['plain01.corp.example', 'db-prod-01.corp.example']));
    const seen = await hosts(auditor.client);
    expect(seen).toContain('plain01.corp.example');
    expect(seen).not.toContain('db-prod-01.corp.example');
    const count = async (c: Client) => (await c.get('/api/vulnerabilities/summary')).body.unmappedHosts as number;
    expect(await count(auditor.client)).toBe((await count(admin)) - 1);
  });

  it('cannot be put into an access review by somebody who may not read them', async () => {
    const mine = await create('assets', 'Open system', { type: 'application' }, { status: 'active' });
    const secret = await create(
      'assets',
      'Secret system',
      { type: 'application' },
      { status: 'active', restricted_to: [group] },
    );
    const refused = await manager.client.post('/api/campaigns', {
      kind: 'access_review',
      options: { byManager: true, assets: [secret.id] },
    });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    const made = await manager.client.post('/api/campaigns', {
      kind: 'access_review',
      options: { byManager: true, assets: [mine.id] },
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const patched = await manager.client.patch(`/api/campaigns/${made.body.id}`, {
      options: { byManager: true, assets: [mine.id, secret.id] },
    });
    expect(patched.status).toBe(refused.status);
    expect(assetsOf(getCampaign(made.body.id))).toEqual([mine.id]);
    // What they may read can still be added.
    const other = await create('assets', 'Other system', { type: 'application' }, { status: 'active' });
    expect(
      (
        await manager.client.patch(`/api/campaigns/${made.body.id}`, {
          options: { byManager: true, assets: [mine.id, other.id] },
        })
      ).status,
    ).toBe(200);
  });
});

describe('access reviews', () => {
  it('by manager cover every system named, also when started from one of them', async () => {
    const a = await create('assets', 'System A', { type: 'application' }, { status: 'active' });
    const b = await create('assets', 'System B', { type: 'application' }, { status: 'active' });
    const c = await admin.post('/api/campaigns', {
      kind: 'access_review',
      recordId: a.id,
      options: { byManager: true, assets: [b.id] },
    });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect([...assetsOf(getCampaign(c.body.id))].sort()).toEqual([a.id, b.id].sort());
    // A review of one system is still that system alone.
    const single = (await admin.post('/api/campaigns', { kind: 'access_review', recordId: a.id })).body;
    expect(assetsOf(getCampaign(single.id))).toEqual([a.id]);
  });

  it('tell the person an unclear access is handed on to', async () => {
    const a = await create('assets', 'Payroll', { type: 'application' }, { status: 'active', owner_id: staff.id });
    const c = (
      await admin.post('/api/campaigns', { kind: 'access_review', options: { byManager: true, assets: [a.id] } })
    ).body.id as string;
    loadCsvAccounts(c, 'account,name\nadmin@test.example,Admin\nzoe@x.example,Zoe', systemActor);
    expect((await admin.post(`/api/campaigns/${c}/send`, {})).status).toBe(200);
    const [own] = itemsOf(c);
    expect(one<any>('SELECT user_id FROM campaign_reviewers WHERE id = ?', own.reviewer_id).user_id).toBe(staff.id);
    run('UPDATE records SET owner_id = ? WHERE id = ?', auditor.id, a.id);
    const mails = () =>
      one<{ n: number }>("SELECT COUNT(*) AS n FROM outbox WHERE recipient = 'auditor@test.example'")!.n;
    const before = mails();
    const r = await staff.client.post(`/api/campaigns/${c}/review`, {
      decisions: [{ id: own.id, decision: 'not_sure', note: 'Who is this?' }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(
      one<any>(
        'SELECT v.user_id FROM campaign_items i JOIN campaign_reviewers v ON v.id = i.reviewer_id WHERE i.id = ?',
        own.id,
      ).user_id,
    ).toBe(auditor.id);
    expect(mails()).toBe(before + 1);
    const mail = one<any>(
      "SELECT subject, text FROM outbox WHERE recipient = 'auditor@test.example' ORDER BY rowid DESC",
    )!;
    expect(mail.subject).toMatch(/Access review|Zugriffsüberprüfung/);
    expect(mail.subject).not.toMatch(/Reminder|Erinnerung/);
  });

  it('are first due on the day the cycle is set, not the day the asset was made', async () => {
    const a = await create('assets', 'Old system', { type: 'application' }, { status: 'active' });
    run("UPDATE records SET created_at = '2024-03-01T08:00:00.000Z' WHERE id = ?", a.id);
    expect(
      (await admin.patch(`/api/records/assets/${a.id}`, { data: { access_review: 'yearly', access_source: 'manual' } }))
        .status,
    ).toBe(200);
    expect((await get('assets', a.id)).data.next_access_review).toBe(day(0));
    // The date stays when the asset changes again.
    run("UPDATE records SET data = json_set(data, '$.next_access_review', ?) WHERE id = ?", day(-5), a.id);
    await admin.patch(`/api/records/assets/${a.id}`, { data: { access_review: 'quarterly' } });
    expect((await get('assets', a.id)).data.next_access_review).toBe(day(-5));
  });
});

describe('trainings assigned continuously', () => {
  it('do not take a failed attempt for a completion', async () => {
    const t = await create(
      'trainings',
      'Every year',
      { kind: 'elearning', frequency: 'yearly', assign_continuously: true },
      { status: 'active' },
    );
    const c = (await admin.post('/api/campaigns', { kind: 'training', recordId: t.id, users: [staff.id], send: true }))
      .body;
    const email = 'contributor@test.example';
    await admin.post(`/api/campaigns/${c.id}/items/complete`, { items: [{ email, completed_on: day(-350) }] });
    expect(assignContinuously()).toBe(1);
    const ongoing = one<{ id: string }>(
      "SELECT id FROM campaigns WHERE record_id = ? AND json_extract(options, '$.continuous') = 1",
      t.id,
    )!.id;
    const failed = await admin.post(`/api/campaigns/${ongoing}/items/complete`, {
      items: [{ email, status: 'failed', completed_on: day(0) }],
    });
    expect(failed.status, JSON.stringify(failed.body)).toBe(200);
    expect(itemsOf(ongoing).map((i) => i.status)).toEqual(['failed']);
    expect((await get('trainings', t.id)).data.last_completed).toBe(day(-350));
    // The completion of last year still runs out soon, so the person is assigned again.
    expect(assignContinuously()).toBe(1);
  });
});

describe('vulnerabilities', () => {
  it('imported from a list do not tell the owner about each record', async () => {
    await create(
      'assets',
      'File server',
      { type: 'hardware', hostnames: 'fs77.corp.example' },
      { status: 'active', owner_id: staff.id },
    );
    const csv = 'title,severity,host\nWeak cipher,high,fs77.corp.example\nOld kernel,medium,fs77.corp.example';
    const r = await admin.post('/api/vulnerabilities/import', { csv, source: 'pentest', dryRun: false });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const made = all<any>(
      "SELECT id, owner_id FROM records WHERE module = 'vulnerabilities' AND title IN ('Weak cipher', 'Old kernel')",
    );
    expect(made.map((m) => m.owner_id)).toEqual([staff.id, staff.id]);
    expect(
      all(
        `SELECT 1 FROM notifications WHERE user_id = ? AND record_id IN (${made.map(() => '?').join(',')})`,
        staff.id,
        ...made.map((m) => m.id),
      ),
    ).toHaveLength(0);
  });
});

describe('the scope of the ISMS', () => {
  it('counts as approved while its document is being revised', async () => {
    expect(await systemCodes()).toContain('isms.no_scope');
    const scope = await create('policies', 'Scope of the ISMS', { doc_type: 'scope', content: 'All sites.' });
    await publish(admin, 'policies', scope.id, { version: '1.0' });
    expect(await systemCodes()).not.toContain('isms.no_scope');
    expect((await admin.post(`/api/records/policies/${scope.id}/document/revise`, {})).status).toBe(200);
    expect((await get('policies', scope.id)).status).toBe('draft');
    expect(await systemCodes()).not.toContain('isms.no_scope');
    await admin.post(`/api/records/policies/${scope.id}/document/discard`, {});
    expect(
      (await admin.post(`/api/records/policies/${scope.id}/document/retire`, { reason: 'Replaced by a new scope.' }))
        .status,
    ).toBe(200);
    expect(await systemCodes()).toContain('isms.no_scope');
  });
});

describe('document control', () => {
  it('sets the default next review on a day that exists', () => {
    expect(plusYear('2028-02-29')).toBe('2029-02-28');
    expect(plusYear('2026-12-21')).toBe('2027-12-21');
    expect(plusYear('2027-02-28')).toBe('2028-02-28');
  });
});
