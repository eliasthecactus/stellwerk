import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { login, publish, setup, type Client } from './helpers.js';
import { one } from '../src/db.js';
import { d3State } from '../src/services/integrations.js';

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
async function person(name: string, role: string) {
  const roles = (await admin.get('/api/admin/roles')).body as any[];
  const email = `${name.toLowerCase().replace(/\W/g, '')}@test.example`;
  const res = await admin.post('/api/admin/users', {
    email,
    name,
    password: 'another-long-password',
    roleIds: [roles.find((r) => r.name === role).id],
  });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return { id: res.body.id as string, client: await login(app, email, 'another-long-password') };
}

describe('approval by all approvers', () => {
  let anna: Awaited<ReturnType<typeof person>>,
    ben: Awaited<ReturnType<typeof person>>,
    cleo: Awaited<ReturnType<typeof person>>,
    author: Awaited<ReturnType<typeof person>>;
  let pol: any;
  let board: string;

  it('waits for every user and one member of every group', async () => {
    anna = await person('Anna Approver', 'ISMS Manager');
    ben = await person('Ben Approver', 'ISMS Manager');
    cleo = await person('Cleo Board', 'ISMS Manager');
    author = await person('Dora Author', 'Contributor');
    board = (await admin.post('/api/admin/groups', { name: 'Board', memberIds: [cleo.id] })).body.id;
    expect(
      (
        await admin.put('/api/admin/settings', {
          documents: { approvers: { '*': { users: [anna.id, ben.id], groups: [board], all: true } } },
        })
      ).status,
    ).toBe(200);
    expect((await admin.get('/api/admin/settings')).body.settings.documents.approvers['*']).toEqual({
      users: [anna.id, ben.id],
      groups: [board],
      all: true,
    });

    pol = (
      await author.client.post('/api/records/policies', {
        title: 'Top-level policy',
        data: { version: '1.0', content: 'We protect information.' },
      })
    ).body;
    expect((await author.client.post(`${doc(pol.id)}/submit`, {})).status).toBe(200);
    const s = (await anna.client.get(doc(pol.id))).body;
    expect(s.approval.parties.map((p: any) => [p.name, p.by])).toEqual([
      ['Anna Approver', null],
      ['Ben Approver', null],
      ['Board', null],
    ]);
    expect(s.approval.last).toBe(false);

    const first = await anna.client.post(`${doc(pol.id)}/approve`, {
      version: '1.0',
      changeNote: 'First release',
      major: true,
      effectiveFrom: day(0),
    });
    expect(first.status).toBe(200);
    expect(first.body.status).toBe('review');
    expect(first.body.published).toBeNull();
    expect(first.body.current).toBeNull();
    expect(first.body.can.approve).toBe(false);
    expect(first.body.blocked).toBe('approved_already');
    expect((await anna.client.post(`${doc(pol.id)}/approve`, {})).status).toBe(409);

    // The others confirm what the first approved.
    const other = await ben.client.post(`${doc(pol.id)}/approve`, { version: '2.0' });
    expect(other.status).toBe(409);
    expect(other.body.error).toMatch(/Version 1.0 was approved by the others/);
    expect((await ben.client.post(`${doc(pol.id)}/approve`, {})).status).toBe(200);
    const s2 = (await cleo.client.get(doc(pol.id))).body;
    expect(s2.approval.terms).toEqual({
      version: '1.0',
      changeNote: 'First release',
      major: true,
      effectiveFrom: day(0),
    });
    expect(s2.approval.last).toBe(true);

    const last = await cleo.client.post(`${doc(pol.id)}/approve`, { changeNote: 'ignored' });
    expect(last.status).toBe(200);
    expect(last.body.status).toBe('approved');
    expect(last.body.current).toMatchObject({
      version: '1.0',
      approved_by: 'Anna Approver, Ben Approver, Cleo Board',
      change_note: 'First release',
      effective_from: day(0),
      intact: true,
    });
    const sealed = last.body.decisions.find((d: any) => d.kind === 'document.approved');
    expect(sealed.statement.approvals.map((a: any) => a.by)).toEqual(['Anna Approver', 'Ben Approver']);
    expect(sealed.sealValid).toBe(true);
  });

  it('starts over when the document goes back to draft', async () => {
    expect((await author.client.post(`${doc(pol.id)}/revise`, {})).status).toBe(200);
    await author.client.patch(`/api/records/policies/${pol.id}`, {
      data: { content: 'We protect information, also on paper.' },
    });
    expect((await author.client.post(`${doc(pol.id)}/submit`, {})).status).toBe(200);
    expect((await anna.client.post(`${doc(pol.id)}/approve`, { version: '1.1' })).status).toBe(200);
    expect((await author.client.post(`${doc(pol.id)}/withdraw`, {})).status).toBe(200);
    expect((await author.client.post(`${doc(pol.id)}/submit`, {})).status).toBe(200);
    const s = (await anna.client.get(doc(pol.id))).body;
    expect(s.approval.parties.every((p: any) => p.by === null)).toBe(true);
    expect(s.can.approve).toBe(true);
    expect(s.decisions.find((d: any) => d.kind === 'document.approval_given').revoked_at).not.toBeNull();
  });

  it('does not wait for the author or for a deactivated approver', async () => {
    // Ben writes the next draft: he cannot approve it, so only Anna and the board are asked.
    await admin.put('/api/admin/settings', {
      documents: { approvers: { '*': { users: [anna.id, ben.id], groups: [board], all: true } } },
    });
    const p = (
      await ben.client.post('/api/records/policies', {
        title: 'Ben wrote this',
        data: { version: '1.0', content: 'x' },
      })
    ).body;
    expect((await ben.client.post(`${doc(p.id)}/submit`, {})).status).toBe(200);
    expect((await anna.client.get(doc(p.id))).body.approval.parties.map((x: any) => x.name)).toEqual([
      'Anna Approver',
      'Board',
    ]);
    await admin.patch(`/api/admin/users/${anna.id}`, { active: false });
    expect((await cleo.client.get(doc(p.id))).body.approval.parties.map((x: any) => x.name)).toEqual(['Board']);
    const done = await cleo.client.post(`${doc(p.id)}/approve`, {});
    expect(done.body.status).toBe('approved');
    await admin.patch(`/api/admin/users/${anna.id}`, { active: true });
    await admin.put('/api/admin/settings', { documents: { approvers: {} } });
  });
});

describe('d.3 release states', () => {
  it('counts the states set under Settings as released, and only those', async () => {
    expect(d3State('Freigabe')).toBe('released');
    expect(d3State('released')).toBe('released');
    expect(
      (
        await admin.put('/api/admin/settings', {
          documents: { releasedStates: ['Gültig', ' ', 'gültig', 'Veröffentlicht'] },
        })
      ).status,
    ).toBe(200);
    expect((await admin.get('/api/admin/settings')).body.settings.documents.releasedStates).toEqual([
      'Gültig',
      'gültig',
      'Veröffentlicht',
    ]);
    expect(d3State('GÜLTIG')).toBe('released');
    expect(d3State('Freigabe')).toBeNull();
    expect(d3State('Bearbeitung')).toBe('editing');
    expect((await admin.put('/api/admin/settings', { documents: { releasedStates: [] } })).status).toBe(400);
    await admin.put('/api/admin/settings', {
      documents: { releasedStates: ['Freigabe', 'Freigegeben', 'FR', 'Released'] },
    });
  });
});

describe('versions in reports', () => {
  it('keeps the versions in document_versions', () => {
    expect(one("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'policy_versions'")).toBeUndefined();
    expect(one("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'document_versions'")).toBeTruthy();
    const fk = one<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'ack_campaigns'")!.sql;
    expect(fk).toContain('document_versions');
  });

  it('names the version in force, the policies of a control and the threat codes of a risk', async () => {
    const pol = (
      await admin.post('/api/records/policies', {
        title: 'Access policy',
        data: { version: '1.0', content: 'Least privilege.' },
      })
    ).body;
    await publish(admin, 'policies', pol.id, { version: '1.0' });
    await admin.post(`${doc(pol.id)}/revise`, {});
    await admin.patch(`/api/records/policies/${pol.id}`, {
      data: { version: '1.1', content: 'Least privilege, reviewed yearly.' },
    });
    const draft = (await admin.post('/api/records/policies', { title: 'Draft policy', data: { content: 'Not yet.' } }))
      .body;
    const ctl = (await admin.post('/api/records/controls', { title: 'Access rights', data: { applicable: true } }))
      .body;
    await admin.post('/api/links', { a: pol.id, b: ctl.id, relation: 'evidence_for' });
    await admin.post('/api/links', { a: draft.id, b: ctl.id, relation: 'related' });
    const risk = (
      await admin.post('/api/records/risks', { title: 'Account takeover', data: { likelihood: 4, impact: 4 } })
    ).body;
    const thr = (code: string) =>
      one<{ id: string }>("SELECT id FROM records WHERE module = 'threats' AND json_extract(data, '$.code') = ?", code)!
        .id;
    await admin.post('/api/links', { a: thr('W 3'), b: risk.id, relation: 'related' });
    await admin.post('/api/links', { a: thr('G 0.43'), b: risk.id, relation: 'threatens' });
    await admin.post('/api/links', { a: thr('G 0.18'), b: risk.id, relation: 'threatens' });

    const t = await admin.post('/api/report-types', {
      name: 'Versions',
      definition: {
        format: 'a4p',
        fields: [],
        pages: [
          {
            title: 'x',
            blocks: [
              {
                id: 'pol',
                type: 'records',
                x: 0,
                y: 0,
                w: 12,
                h: 3,
                options: { module: 'policies', scope: 'all', columns: ['title', 'version', 'status'], sort: 'ref' },
              },
              {
                id: 'soa',
                type: 'records',
                x: 0,
                y: 3,
                w: 12,
                h: 3,
                options: { module: 'controls', scope: 'all', columns: ['title', 'policies'], sort: 'ref' },
              },
              { id: 'risks', type: 'riskTable', x: 0, y: 6, w: 12, h: 3, options: { show: { threats: true } } },
            ],
          },
        ],
      },
    });
    expect(t.status).toBe(201);
    const r = (
      await admin.post('/api/reports', {
        typeId: t.body.id,
        title: 'Now',
        language: 'en',
        period: { start: day(-30), end: day(0) },
      })
    ).body;
    const data = (await admin.get(`/api/reports/${r.id}`)).body.data;
    const pols = data.blocks.pol;
    expect(pols.columns.map((c: any) => c.label)).toEqual(['Title', 'Version in force', 'Status']);
    const row = (title: string) => pols.rows.find((x: any) => x.cells[0] === title).cells;
    expect(row('Access policy')[1]).toMatch(/^1\.0 \(\d{2}\/\d{2}\/\d{4}\)$/);
    expect(row('Draft policy')[1]).toBe('');
    const soa = data.blocks.soa;
    expect(soa.columns[1].label).toBe('Policies');
    expect(soa.rows.find((x: any) => x.cells[0] === 'Access rights').cells[1]).toBe(
      'Access policy, version 1.0\nDraft policy (not approved)',
    );
    expect(data.blocks.risks.rows.find((x: any) => x.title === 'Account takeover').threats).toBe('G 0.18, G 0.43, W 3');

    const sources = (await admin.get('/api/report-sources')).body;
    expect(sources.modules.find((m: any) => m.key === 'controls').columns).toEqual([
      { key: 'policies', label: 'Policies' },
    ]);
    const soaType = (await admin.get('/api/report-types')).body.find(
      (x: any) => x.key === 'statement-of-applicability',
    );
    expect(
      JSON.stringify(soaType.definition ?? (await admin.get(`/api/report-types/${soaType.id}`)).body.definition),
    ).toContain('"policies"');
  });
});
