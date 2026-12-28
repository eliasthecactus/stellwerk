import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { publish, setup, userWithRole, type Client } from './helpers.js';
import { all, one, run } from '../src/db.js';
import { runJobs } from '../src/app.js';
import { systemActor } from '../src/http.js';
import { loadCsvAccounts, startDueReviews } from '../src/services/accessReviews.js';
import { campaignHousekeeping } from '../src/services/campaigns.js';
import { migrateDocuments } from '../src/services/documents.js';
import { purgeRecord } from '../src/services/records.js';
import { assignContinuously } from '../src/services/training.js';

/** Findings of the review of document control, continuity, campaigns and vulnerabilities, each with what went wrong. */
let app: FastifyInstance;
let admin: Client;
let adminId: string;
let group: string;
let staff: { id: string; client: Client };
let auditor: { id: string; client: Client };
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const create = async (module: string, title: string, data: object = {}, extra: object = {}) => {
  const r = await admin.post(`/api/records/${module}`, { title, data, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
};
const link = async (a: string, b: string, relation: string) => {
  const r = await admin.post('/api/links', { a, b, relation });
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
  return r.body;
};
const get = async (module: string, id: string) => (await admin.get(`/api/records/${module}/${id}`)).body;
const doc = (module: string, id: string) => `/api/records/${module}/${id}/document`;
const itemsOf = (campaign: string) =>
  all<any>('SELECT * FROM campaign_items WHERE campaign_id = ? ORDER BY rowid', campaign);

beforeAll(async () => {
  ({ app, admin } = await setup());
  adminId =
    (await admin.get('/api/auth/me')).body.user?.id ??
    one<{ id: string }>("SELECT id FROM users WHERE email = 'admin@test.example'")!.id;
  staff = await userWithRole(app, admin, 'Contributor');
  auditor = await userWithRole(app, admin, 'Auditor');
  group = (await admin.post('/api/admin/groups', { name: 'Security team' })).body.id;
  run('INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)', group, adminId);
});
afterAll(() => app.close());

describe('background jobs', () => {
  it('go on when one of them fails', async () => {
    const ran: string[] = [],
      failed: string[] = [];
    await runJobs(
      [
        [
          'a',
          () => {
            ran.push('a');
          },
        ],
        [
          'b',
          () => {
            throw new Error('no');
          },
        ],
        [
          'c',
          async () => {
            ran.push('c');
          },
        ],
      ],
      (_e, job) => failed.push(job),
    );
    expect(ran).toEqual(['a', 'c']);
    expect(failed).toEqual(['b']);
  });

  it('survive a deleted training with a running campaign', async () => {
    const t = await create('trainings', 'Deleted later', { kind: 'elearning' }, { status: 'active' });
    const c = (await admin.post('/api/campaigns', { kind: 'training', recordId: t.id, users: [staff.id], send: true }))
      .body;
    run("UPDATE campaign_items SET sent_at = '2020-01-01T00:00:00.000Z' WHERE campaign_id = ?", c.id);
    await admin.del(`/api/records/trainings/${t.id}`);
    expect(() => campaignHousekeeping()).not.toThrow();
  });
});

describe('trainings assigned continuously', () => {
  it('are assigned again after every completion', async () => {
    const t = await create(
      'trainings',
      'Every year',
      { kind: 'elearning', frequency: 'yearly', assign_continuously: true },
      { status: 'active' },
    );
    const c = (await admin.post('/api/campaigns', { kind: 'training', recordId: t.id, users: [staff.id], send: true }))
      .body;
    const email = 'contributor@test.example';
    await admin.post(`/api/campaigns/${c.id}/items/complete`, { items: [{ email, completed_on: day(-700) }] });
    expect(assignContinuously()).toBe(1);
    const ongoing = one<{ id: string }>(
      "SELECT id FROM campaigns WHERE record_id = ? AND json_extract(options, '$.continuous') = 1",
      t.id,
    )!.id;
    await admin.post(`/api/campaigns/${ongoing}/items/complete`, { items: [{ email, completed_on: day(-350) }] });
    expect(assignContinuously()).toBe(1);
    expect(assignContinuously()).toBe(0);
    expect(itemsOf(ongoing).map((i) => i.status)).toEqual(['completed', 'assigned']);
    // The next completion belongs to the open assignment, and the earlier one stays.
    await admin.post(`/api/campaigns/${ongoing}/items/complete`, { items: [{ email, completed_on: day(0) }] });
    expect(itemsOf(ongoing).map((i) => JSON.parse(i.result).completed_on)).toEqual([day(-350), day(0)]);
  });
});

describe('access reviews', () => {
  const byManager = async (assets: string[], csv: string) => {
    // A CSV can only be loaded into a review of one system; more are added to the options afterwards.
    const r = await admin.post('/api/campaigns', {
      kind: 'access_review',
      options: { byManager: true, assets: assets.slice(0, 1) },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    loadCsvAccounts(r.body.id, csv, systemActor);
    run(
      "UPDATE campaigns SET options = json_set(options, '$.assets', json(?)) WHERE id = ?",
      JSON.stringify(assets),
      r.body.id,
    );
    return r.body.id as string;
  };

  it('never ask people about their own access when a reviewer is not sure', async () => {
    const a = await create('assets', 'Payroll', { type: 'application' }, { status: 'active', owner_id: staff.id });
    const c = await byManager([a.id], 'account,name\nadmin@test.example,Admin\nzoe@x.example,Zoe');
    expect((await admin.post(`/api/campaigns/${c}/send`, {})).status).toBe(200);
    const [own] = itemsOf(c);
    // The owner of the system reviews the admin's account, and the admin started the review.
    expect(one<any>('SELECT user_id FROM campaign_reviewers WHERE id = ?', own.reviewer_id).user_id).toBe(staff.id);
    run('UPDATE records SET owner_id = ? WHERE id = ?', adminId, a.id);
    const ask = () =>
      staff.client.post(`/api/campaigns/${c}/review`, {
        decisions: [{ id: own.id, decision: 'not_sure', note: 'Who is this?' }],
      });
    expect((await ask()).status).toBe(400);
    run('UPDATE records SET owner_id = ? WHERE id = ?', auditor.id, a.id);
    expect((await ask()).status).toBe(200);
    expect(
      one<any>(
        'SELECT v.user_id FROM campaign_items i JOIN campaign_reviewers v ON v.id = i.reviewer_id WHERE i.id = ?',
        own.id,
      ).user_id,
    ).toBe(auditor.id);
  });

  it('can be finished when a system was deleted, and the system can be removed for good', async () => {
    const a = await create('assets', 'Kept system', { type: 'application' }, { status: 'active' }),
      b = await create('assets', 'Deleted system', { type: 'application' }, { status: 'active' });
    const c = await byManager([a.id, b.id], 'account,name\nx@x.example,X\ny@x.example,Y');
    // One account of each system.
    const [, second] = itemsOf(c);
    run(
      "UPDATE campaign_items SET subject = json_set(subject, '$.asset.id', ?, '$.asset.ref', ?) WHERE id = ?",
      b.id,
      b.ref,
      second.id,
    );
    expect((await admin.post(`/api/campaigns/${c}/send`, {})).status).toBe(200);
    const mine = (await admin.get(`/api/campaigns/${c}/review`)).body.items;
    expect(mine.length).toBeGreaterThanOrEqual(2);
    await admin.del(`/api/records/assets/${b.id}`);
    const r = await admin.post(`/api/campaigns/${c}/review`, {
      decisions: mine.map((i: any) => ({ id: i.id, decision: i.id === second.id ? 'remove' : 'keep' })),
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(itemsOf(c).every((i) => i.status === 'decided')).toBe(true);
    expect(() => purgeRecord(b.id, systemActor)).not.toThrow();
    expect(one<any>('SELECT decision_id FROM campaign_items WHERE id = ?', second.id).decision_id).toBeNull();
  });

  it('read a header with a quoted comma', async () => {
    const a = await create('assets', 'HR', { type: 'application' }, { status: 'active' });
    const c = (await admin.post('/api/campaigns', { kind: 'access_review', recordId: a.id })).body;
    loadCsvAccounts(c.id, 'account,"Department, site",name,role\nx@x.example,"IT, Bern",Xaver,Admin', systemActor);
    expect(JSON.parse(itemsOf(c.id)[0].subject)).toMatchObject({
      account: 'x@x.example',
      display_name: 'Xaver',
      entitlement: 'Admin',
    });
  });

  it('do not start twice for a system that is in a review by manager', async () => {
    const a = await create(
      'assets',
      'CRM',
      { type: 'application', access_review: 'yearly', access_source: 'manual' },
      { status: 'active', owner_id: adminId },
    );
    await byManager([a.id], 'account,name\nx@x.example,X');
    run("UPDATE records SET data = json_set(data, '$.next_access_review', ?) WHERE id = ?", day(3), a.id);
    await startDueReviews();
    expect(one<any>('SELECT COUNT(*) AS n FROM campaigns WHERE record_id = ?', a.id).n).toBe(0);
  });
});

describe('document control', () => {
  it('discards a revision that is not needed after all', async () => {
    const p = await create('policies', 'Clean desk', { doc_type: 'policy', content: 'Tidy up.' });
    await publish(admin, 'policies', p.id, { version: '1.0' });
    expect((await admin.post(`${doc('policies', p.id)}/discard`, {})).status).toBe(409);
    await admin.post(`${doc('policies', p.id)}/revise`, {});
    await admin.patch(`/api/records/policies/${p.id}`, {
      title: 'Clean desk and screen',
      data: { content: 'Tidy up twice.', doc_type: 'standard' },
    });
    expect((await auditor.client.post(`${doc('policies', p.id)}/discard`, {})).status).toBe(403);
    const r = await admin.post(`${doc('policies', p.id)}/discard`, {});
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      status: 'approved',
      current: { version: '1.0' },
      working: { version: '1.0', changed: false },
    });
    expect(await get('policies', p.id)).toMatchObject({
      title: 'Clean desk',
      data: { content: 'Tidy up.', doc_type: 'policy' },
    });
  });

  it('refuses a version that would apply only later', async () => {
    const p = await create('policies', 'Later', { doc_type: 'policy', content: 'x' });
    await expect(publish(admin, 'policies', p.id, { version: '1.0', effectiveFrom: day(60) } as any)).rejects.toThrow(
      /future/,
    );
    expect((await get('policies', p.id)).status).toBe('review');
  });

  it('keeps the frozen copy of a version', async () => {
    const p = await create('policies', 'Frozen', { doc_type: 'policy', content: 'x' });
    await publish(admin, 'policies', p.id, { version: '1.0' });
    run(
      "INSERT INTO attachments (id, record_id, filename, mime, size, sha256, uploaded_by, created_at) VALUES ('frozen-1', ?, 'f.pdf', 'application/pdf', 1, 'x', NULL, '2026-01-01')",
      p.id,
    );
    run("UPDATE document_versions SET attachment_id = 'frozen-1' WHERE record_id = ?", p.id);
    expect((await admin.del('/api/attachments/frozen-1')).status).toBe(409);
    expect(one("SELECT 1 FROM attachments WHERE id = 'frozen-1'")).toBeTruthy();
  });

  it('migrates the stored version with the text of the policy, not just the newest', async () => {
    const p = await create('policies', 'Changed back', { doc_type: 'policy', content: 'A', version: '1' });
    await publish(admin, 'policies', p.id, { version: '1' });
    run(
      "UPDATE document_versions SET state = 'superseded', decision_id = NULL, created_at = '2025-01-01T00:00:00Z' WHERE record_id = ?",
      p.id,
    );
    run(
      `INSERT INTO document_versions (id, record_id, version, title, summary, content, content_hash, approved_by, created_at, module, data, state)
         VALUES ('v-other', ?, '1', 'Changed back', '', 'B', 'other', 'x', '2025-06-01T00:00:00Z', 'policies', '{}', 'superseded')`,
      p.id,
    );
    migrateDocuments();
    expect(
      one<any>("SELECT content FROM document_versions WHERE record_id = ? AND state = 'current'", p.id).content,
    ).toBe('A');
  });
});

describe('continuity plans', () => {
  it('stay in force during a revision, and a restricted plan is not named', async () => {
    const bia = await create('bia', 'Payments', { criticality: 'critical', rto_hours: 8 }, { status: 'approved' });
    const plan = await create('bc_plans', 'Secret plan', { kind: 'drp', steps: 'x', achievable_rto_hours: 4 });
    await link(plan.id, bia.id, 'covers');
    await publish(admin, 'bc_plans', plan.id, { version: '1.0' });
    await admin.post(`/api/bc_plans/${plan.id}/exercises`, {
      title: 'Restore',
      status: 'held',
      data: { kind: 'restore', held_on: day(-1), result: 'passed', achieved_rto_hours: 2 },
    });
    expect((await get('bia', bia.id)).data.recovery_proven).toBe('proven');
    await admin.post(`${doc('bc_plans', plan.id)}/revise`, {});
    // The draft is slower; what applies is still the published version.
    await admin.patch(`/api/records/bc_plans/${plan.id}`, { data: { achievable_rto_hours: 40 } });
    expect((await get('bia', bia.id)).data.recovery_proven).toBe('proven');
    const ready = (await admin.get(`/api/bia/${bia.id}/readiness`)).body;
    expect(ready).toMatchObject({ verdict: 'proven', short: [], plans: [{ inForce: true, designedRto: 4 }] });
    expect((await admin.patch(`/api/records/bc_plans/${plan.id}`, { restricted_to: [group] })).status).toBe(200);
    const seen = (await auditor.client.get(`/api/bia/${bia.id}/readiness`)).body;
    expect(seen).toMatchObject({ verdict: 'proven', plans: [], last: null });
  });
});

describe('restricted records', () => {
  it('are not named by exceptions, campaigns, findings or suggestions', async () => {
    const policy = await create('policies', 'Open policy', { doc_type: 'policy', content: 'x' });
    const secret = await create(
      'policies',
      'Secret policy',
      { doc_type: 'policy', content: 'x' },
      { restricted_to: [group] },
    );
    const ex = await create('exceptions', 'Open exception', { description: 'd', reason: 'r', valid_until: day(30) });
    const hidden = await create(
      'exceptions',
      'Secret exception',
      { description: 'd', reason: 'r', valid_until: day(30) },
      { restricted_to: [group] },
    );
    await link(ex.id, policy.id, 'exempts');
    await link(ex.id, secret.id, 'exempts');
    await link(hidden.id, policy.id, 'exempts');
    const state = (await auditor.client.get(`/api/exceptions/${ex.id}/approval`)).body;
    expect(state.exempts.map((x: any) => x.title)).toEqual(['Open policy']);
    expect(state.hidden).toBe(1);
    expect(
      (await auditor.client.get(`/api/records/policies/${policy.id}/exceptions`)).body.map((x: any) => x.title),
    ).toEqual(['Open exception']);
    expect((await admin.get(`/api/records/policies/${policy.id}/exceptions`)).body).toHaveLength(2);

    const asset = await create(
      'assets',
      'Secret system',
      { type: 'application', hostnames: 'vault01.corp.example' },
      { status: 'active', restricted_to: [group] },
    );
    const c = (
      await admin.post('/api/campaigns', { kind: 'access_review', options: { byManager: true, assets: [asset.id] } })
    ).body;
    expect((await auditor.client.get('/api/campaigns')).body.some((x: any) => x.id === c.id)).toBe(false);
    expect((await auditor.client.get(`/api/campaigns/${c.id}`)).status).toBe(404);
    expect((await auditor.client.get(`/api/campaigns/${c.id}/export.csv`)).status).toBe(404);
    expect((await admin.get(`/api/campaigns/${c.id}`)).status).toBe(200);

    const v = await create('vulnerabilities', 'Old TLS', { severity: 'high' });
    await admin.post(`/api/vulnerabilities/${v.id}/findings`, { host: 'vault01.corp.example' });
    expect(JSON.stringify((await admin.get(`/api/vulnerabilities/${v.id}/findings`)).body)).toContain('Secret system');
    expect(JSON.stringify((await auditor.client.get(`/api/vulnerabilities/${v.id}/findings`)).body)).not.toContain(
      'Secret system',
    );
  });
});

describe('vulnerabilities', () => {
  const accepted = async (title: string) => {
    const v = await create('vulnerabilities', title, { severity: 'high' });
    const ex = await create(
      'exceptions',
      `Exception ${title}`,
      { description: 'd', reason: 'Vendor has no fix', valid_until: day(30) },
      { owner_id: staff.id },
    );
    const l = await link(ex.id, v.id, 'exempts');
    const before = (await admin.get('/api/admin/settings')).body.settings.exceptions;
    await admin.put('/api/admin/settings', { exceptions: { ...before, selfApproval: true } });
    const r = await admin.post(`/api/exceptions/${ex.id}/decision`, { outcome: 'approved' });
    await admin.put('/api/admin/settings', { exceptions: before });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await get('vulnerabilities', v.id)).status).toBe('risk_accepted');
    return { v, ex, l };
  };

  it('are open again when their exception is deleted or unlinked', async () => {
    const one_ = await accepted('Deleted exception');
    await admin.del(`/api/records/exceptions/${one_.ex.id}`);
    expect((await get('vulnerabilities', one_.v.id)).status).toBe('open');
    const two = await accepted('Unlinked');
    const id = one<{ id: string }>(
      "SELECT id FROM links WHERE relation = 'exempts' AND ? IN (a_id, b_id)",
      two.v.id,
    )!.id;
    expect((await admin.del(`/api/links/${id}`)).status).toBeLessThan(300);
    expect((await get('vulnerabilities', two.v.id)).status).toBe('open');
  });

  it('stay fixed when the exception ends after every host was fixed', async () => {
    const { v, ex } = await accepted('Fixed meanwhile');
    await admin.post(`/api/vulnerabilities/${v.id}/findings`, { host: 'web77' });
    run("UPDATE vuln_findings SET state = 'fixed', fixed_at = ? WHERE record_id = ?", day(-1), v.id);
    await admin.del(`/api/records/exceptions/${ex.id}`);
    expect((await get('vulnerabilities', v.id)).status).toBe('fixed');
  });

  it('are the target of their exception for the gap check', async () => {
    const { ex } = await accepted('Has a target');
    const codes = (await admin.get(`/api/records/exceptions/${ex.id}/check`)).body.map((f: any) => f.code);
    expect(codes).not.toContain('exception.no_target');
  });

  it('are not matched to an asset of another domain', async () => {
    const a = await create(
      'assets',
      'Web server',
      { type: 'hardware', hostnames: 'web55.corp.example' },
      { status: 'active' },
    );
    const v = await create('vulnerabilities', 'By name', { severity: 'high' });
    for (const host of ['web55', 'web55.corp.example', 'web55.other.example'])
      await admin.post(`/api/vulnerabilities/${v.id}/findings`, { host });
    expect(
      all<any>('SELECT asset_record_id FROM vuln_findings WHERE record_id = ? ORDER BY host', v.id).map(
        (r) => r.asset_record_id,
      ),
    ).toEqual([a.id, a.id, null]);
  });

  it('are not matched to an asset by the first number of an address', async () => {
    const a = await create('assets', 'Printer', { type: 'hardware', hostnames: '10.1.1.1' }, { status: 'active' });
    const v = await create('vulnerabilities', 'By address', { severity: 'high' });
    await admin.post(`/api/vulnerabilities/${v.id}/findings`, { host: '10.99.0.7' });
    await admin.post(`/api/vulnerabilities/${v.id}/findings`, { host: '10.1.1.1' });
    const rows = all<any>('SELECT host, asset_record_id FROM vuln_findings WHERE record_id = ? ORDER BY host', v.id);
    expect(rows).toEqual([
      { host: '10.1.1.1', asset_record_id: a.id },
      { host: '10.99.0.7', asset_record_id: null },
    ]);
  });
});
