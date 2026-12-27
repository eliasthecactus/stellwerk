import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, userWithRole, type Client } from './helpers.js';
import { one, run } from '../src/db.js';
import { migrateDocuments } from '../src/services/documents.js';

let app: FastifyInstance;
let admin: Client;
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  ({ app, admin } = await setup());
});
afterAll(async () => {
  await app.close();
});

const doc = (id: string) => `/api/records/policies/${id}/document`;
const state = async (c: Client, id: string) => (await c.get(doc(id))).body;
const codes = async (id: string) => (await admin.get(`/api/records/policies/${id}/check`)).body.map((f: any) => f.code);

describe('document control', () => {
  let author: { id: string; client: Client };
  let approver: { id: string; client: Client };
  let pol: any;

  it('locks the status and the content outside the draft', async () => {
    author = await userWithRole(app, admin, 'Contributor', 'author@test.example');
    approver = await userWithRole(app, admin, 'ISMS Manager', 'policy-approver@test.example');
    expect((await author.client.post('/api/records/policies', { title: 'Sneaky', status: 'approved' })).status).toBe(
      400,
    );
    pol = (
      await author.client.post('/api/records/policies', {
        title: 'Backup policy',
        data: { version: '1.0', summary: 'How we back up.', content: 'Daily backups.' },
      })
    ).body;
    expect(pol.status).toBe('draft');
    expect((await author.client.patch(`/api/records/policies/${pol.id}`, { status: 'review' })).status).toBe(400);
    expect((await author.client.patch(`/api/records/policies/${pol.id}`, { status: 'approved' })).status).toBe(400);
    const s = await state(author.client, pol.id);
    expect(s.can).toMatchObject({ submit: true, approve: false });
    expect((await author.client.post(`${doc(pol.id)}/submit`, { note: 'First version' })).status).toBe(200);
    const r = await author.client.patch(`/api/records/policies/${pol.id}`, { data: { content: 'Weekly backups.' } });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/Start a revision/);
    // Back to draft only through the action, which also cancels open reviews.
    const back = await author.client.patch(`/api/records/policies/${pol.id}`, { status: 'draft' });
    expect(back.status).toBe(409);
    expect(back.body.error).toMatch(/document actions/);
    // The owner is not content and can change in review.
    expect((await author.client.patch(`/api/records/policies/${pol.id}`, { owner_id: author.id })).status).toBe(200);
  });

  it('is approved by somebody else, as a sealed new version', async () => {
    expect((await author.client.post(`${doc(pol.id)}/approve`, {})).status).toBe(403); // no permission
    expect((await admin.get(doc(pol.id))).body.can.approve).toBe(true);
    // The approver edits a field that is not content: they still did not write it.
    const s = await state(approver.client, pol.id);
    expect(s.can.approve).toBe(true);
    const ok = await approver.client.post(`${doc(pol.id)}/approve`, {
      changeNote: 'First release',
      effectiveFrom: day(0),
    });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('approved');
    expect(ok.body.current).toMatchObject({
      version: '1.0',
      state: 'current',
      approved_by: 'ISMS Manager',
      intact: true,
      major: true,
    });
    expect(ok.body.decisions[0]).toMatchObject({ kind: 'document.approved', sealValid: true });
    expect(ok.body.offerCampaign).toBeNull();
    const rec = (await admin.get(`/api/records/policies/${pol.id}`)).body;
    expect(rec.data.approved_on).toBe(day(0));
    expect((await admin.get(`/api/records/policies/${pol.id}/check`)).body.map((f: any) => f.code)).not.toContain(
      'document.seal_broken',
    );
  });

  it('keeps the version in force during a revision and wants a new number', async () => {
    expect((await author.client.post(`${doc(pol.id)}/revise`, {})).status).toBe(200);
    let s = await state(author.client, pol.id);
    expect(s.status).toBe('draft');
    expect(s.current.version).toBe('1.0');
    expect(s.working.version).toBe('1.1');
    expect((await author.client.post(`${doc(pol.id)}/submit`, {})).status).toBe(409); // nothing changed
    await author.client.patch(`/api/records/policies/${pol.id}`, {
      data: { content: 'Daily backups, one copy offline.', version: '1.0' },
    });
    await author.client.post(`${doc(pol.id)}/submit`, {});
    expect((await approver.client.post(`${doc(pol.id)}/approve`, {})).body.error).toMatch(/1.0 was published already/);
    // Acknowledgements go out for the version in force, not for the draft.
    const campaign = await admin.post('/api/acknowledgements', { policyId: pol.id, users: [author.id] });
    expect(campaign.status).toBe(201);
    expect(campaign.body.version).toBe('1.0');
    const ok = await approver.client.post(`${doc(pol.id)}/approve`, {
      version: '1.1',
      major: false,
      changeNote: 'Offline copy',
    });
    expect(ok.status).toBe(200);
    s = ok.body;
    expect(s.versions.map((v: any) => [v.version, v.state])).toEqual([
      ['1.1', 'current'],
      ['1.0', 'superseded'],
    ]);
    // A minor version needs no new acknowledgement.
    expect(await codes(pol.id)).not.toContain('policy.no_acknowledgement');
    const text = (await admin.get(`${doc(pol.id)}/versions/${s.versions[1].id}`)).body;
    expect(text.content).toBe('Daily backups.');
  });

  it('offers a campaign for a major version and notices a changed text', async () => {
    await author.client.post(`${doc(pol.id)}/revise`, {});
    await author.client.patch(`/api/records/policies/${pol.id}`, {
      data: { content: 'Backups follow the 3-2-1 rule.' },
    });
    await author.client.post(`${doc(pol.id)}/submit`, {});
    const ok = await approver.client.post(`${doc(pol.id)}/approve`, { version: '2.0', changeNote: 'New rule' });
    expect(ok.body.offerCampaign).toMatchObject({ message: 'New rule' });
    expect(ok.body.offerCampaign.audience.users).toEqual([author.id]);
    expect(await codes(pol.id)).toContain('policy.no_acknowledgement');
    run("UPDATE document_versions SET content = 'Tampered.' WHERE record_id = ? AND version = '1.1'", pol.id);
    expect(await codes(pol.id)).toContain('document.seal_broken');
    expect((await state(admin, pol.id)).versions.find((v: any) => v.version === '1.1').intact).toBe(false);
  });

  it('is confirmed without change and retired by an approver', async () => {
    expect((await author.client.post(`${doc(pol.id)}/confirm`, {})).status).toBe(403);
    const c = await approver.client.post(`${doc(pol.id)}/confirm`, { nextReview: day(200) });
    expect(c.status).toBe(200);
    expect((await admin.get(`/api/records/policies/${pol.id}`)).body.data.review_date).toBe(day(200));
    expect(c.body.decisions[0].kind).toBe('document.confirmed');
    expect((await approver.client.post(`${doc(pol.id)}/retire`, {})).status).toBe(400);
    const r = await approver.client.post(`${doc(pol.id)}/retire`, { reason: 'Replaced by the IT operations manual.' });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('retired');
    expect(r.body.current).toBeNull();
    expect(r.body.versions[0].state).toBe('withdrawn');
    expect(
      one<{ n: number }>("SELECT COUNT(*) AS n FROM ack_campaigns WHERE policy_id = ? AND status = 'active'", pol.id)!
        .n,
    ).toBe(0);
  });

  it('sends a draft to the reviewers of its type and back when they ask for changes', async () => {
    const reviewer = await userWithRole(app, admin, 'Auditor', 'reviewer@test.example');
    const settings = (await admin.get('/api/admin/settings')).body.documents;
    const me = (await admin.get('/api/me')).body;
    await admin.put('/api/admin/settings', {
      documents: {
        ...settings,
        reviewers: { policy: { users: [reviewer.id], groups: [] } },
        approvers: { policy: { users: [me.id], groups: [] } },
      },
    });
    const p = (
      await author.client.post('/api/records/policies', {
        title: 'Mobile devices',
        data: { doc_type: 'policy', version: '1.0', content: 'Use MDM.' },
      })
    ).body;
    await author.client.post(`${doc(p.id)}/submit`, {});
    const review = (await reviewer.client.get('/api/my-work')).body.approvals.find((a: any) => a.record_id === p.id);
    expect(review.title).toBe(`Review ${p.ref} Mobile devices`);
    // Only the approvers set for the type may approve.
    expect((await state(approver.client, p.id)).blocked).toBe('approvers');
    expect((await approver.client.post(`${doc(p.id)}/approve`, {})).status).toBe(403);
    expect(
      (
        await reviewer.client.post(`/api/approvals/${review.id}/decide`, {
          decision: 'rejected',
          comment: 'Name the MDM product.',
        })
      ).status,
    ).toBe(200);
    const s = await state(admin, p.id);
    expect(s.status).toBe('draft');
    expect(s.reviews[0]).toMatchObject({ status: 'rejected', comment: 'Name the MDM product.' });
    await admin.put('/api/admin/settings', { documents: settings });
  });

  it('brings approved policies from before document control into the model', async () => {
    const p = (
      await admin.post('/api/records/policies', { title: 'Old policy', data: { version: '3', content: 'Old text.' } })
    ).body;
    run("UPDATE records SET status = 'approved' WHERE id = ?", p.id);
    expect(migrateDocuments()).toBe(1);
    expect(migrateDocuments()).toBe(0);
    const s = await state(admin, p.id);
    expect(s.current).toMatchObject({ version: '3', intact: true });
    expect(s.decisions[0].statement.migrated).toBe(true);
    expect(s.decisions[0].reason).toMatch(/Migrated/);
  });

  it('offers versions and submission through MCP, never approval', async () => {
    const token = (await admin.post('/api/me/tokens', { name: 'mcp-docs' })).body.token;
    const call = async (name: string, args: object) => {
      const res = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      });
      return JSON.parse(res.body).result;
    };
    const versions = JSON.parse((await call('list_document_versions', { record: pol.ref })).content[0].text);
    expect(versions.versions.map((v: any) => v.version)).toEqual(['2.0', '1.1', '1.0']);
    const p = (await admin.post('/api/records/policies', { title: 'Via MCP', data: { content: 'x' } })).body;
    const submitted = JSON.parse((await call('submit_for_review', { record: p.ref })).content[0].text);
    expect(submitted.status).toBe('review');
    const got = JSON.parse((await call('get_record', { record: pol.ref })).content[0].text);
    expect(got.document).toMatchObject({ status: 'retired' });
  });
});
