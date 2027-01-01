import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, withThreats, type Client } from './helpers.js';

let app: FastifyInstance;
let admin: Client;

beforeAll(async () => {
  ({ app, admin } = await setup());
});
afterAll(async () => {
  await app.close();
});

const risk = async (title: string, data: Record<string, unknown>) => {
  const r = await admin.post('/api/records/risks', { title, data });
  expect(r.status).toBe(201);
  return r.body;
};
const method = async () => (await admin.get('/api/admin/risk-method')).body;
const level = (en: string) => ({ label: { en, de: en }, description: { en: '', de: '' } });

describe('risk method', () => {
  let high: any, low: any;

  it('starts with the behaviour of earlier versions', async () => {
    const meta = (await admin.get('/api/meta')).body;
    expect(meta.risk.likelihood).toHaveLength(5);
    expect(meta.risk.impact).toHaveLength(5);
    expect(meta.risk.protection).toHaveLength(5);
    expect(meta.risk.max).toBe(25);
    expect(meta.risk.high).toBe(15);
    expect(meta.risk.bands.map((b: any) => b.min)).toEqual([1, 5, 10, 15]);
    expect(meta.modules.find((m: any) => m.key === 'risks').fields.find((f: any) => f.key === 'impact').scale).toBe(
      'impact',
    );
    high = await risk('Ransomware on the file server', { likelihood: 4, impact: 5, treatment: 'accept' });
    expect(high.data.score).toBe(20);
    expect(
      (await admin.post('/api/records/risks', { title: 'Too big', data: { likelihood: 6, impact: 1 } })).status,
    ).toBe(400);
    // The gap check uses the "high" threshold of the method.
    expect((await admin.get(`/api/records/risks/${high.id}/check`)).body.map((f: any) => f.code)).toEqual(
      expect.arrayContaining(['risk.no_residual', 'risk.high_accepted']),
    );
  });

  it('is checked when it is saved', async () => {
    const m = await method();
    const put = (patch: object) =>
      admin.put('/api/admin/risk-method', { method: { ...m, ...patch }, protection: m.protection });
    expect((await put({ likelihood: m.likelihood.slice(0, 2) })).status).toBe(400); // at least 3 levels
    expect(
      (
        await put({
          bands: [
            { min: 3, label: { en: 'x', de: 'x' }, color: 'green' },
            { min: 9, label: { en: 'y', de: 'y' }, color: 'red' },
          ],
        })
      ).status,
    ).toBe(400); // starts at 1
    expect(
      (
        await put({
          bands: [
            { min: 1, label: { en: 'x', de: 'x' }, color: 'pink' },
            { min: 9, label: { en: 'y', de: 'y' }, color: 'red' },
          ],
        })
      ).status,
    ).toBe(400);
    expect((await put({ high: 26 })).status).toBe(400);
    // The general settings do not change the method: it needs the mapping of this endpoint.
    const s = (await admin.get('/api/admin/settings')).body.settings;
    await admin.put('/api/admin/settings', { ...s, risk: { ...s.risk, method: { ...s.risk.method, high: 3 } } });
    expect((await method()).high).toBe(15);
    expect((await admin.put('/api/admin/settings', { ...s, risk: { ...s.risk, appetite: 26 } })).status).toBe(400);
  });

  it('changes names and bands without touching ratings', async () => {
    const m = await method();
    const r = await admin.put('/api/admin/risk-method', {
      method: {
        ...m,
        high: 12,
        likelihood: m.likelihood.map((l: any, i: number) =>
          i === 0 ? { ...l, label: { en: 'Very rare', de: 'Sehr selten' } } : l,
        ),
      },
      protection: m.protection,
    });
    expect(r.status).toBe(200);
    expect(r.body.changed).toBe(0);
    expect((await admin.get('/api/meta')).body.risk.likelihood[0].label.de).toBe('Sehr selten');
  });

  it('rescales to 4 × 4 with a mapping, and revokes acceptances given on the old scale', async () => {
    low = await risk('Old laptop', { likelihood: 2, impact: 1 });
    await admin.put('/api/admin/settings', {
      ...(await admin.get('/api/admin/settings')).body.settings,
      risk: { appetite: 10 },
    });
    expect(
      (await admin.post(`/api/risks/${high.id}/acceptance`, { reason: 'Insurance covers the loss of data.' })).status,
    ).toBe(201);
    const m = await method();
    const four = {
      ...m,
      likelihood: m.likelihood.slice(0, 4),
      impact: m.impact.slice(0, 4),
      bands: [m.bands[0], m.bands[1], { ...m.bands[3], min: 12 }],
      high: 12,
    };
    const refused = await admin.put('/api/admin/risk-method', { method: four, protection: m.protection });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/Say which new value/);
    const ok = await admin.put('/api/admin/risk-method', {
      method: four,
      protection: m.protection,
      mapping: { likelihood: [1, 2, 3, 4, 4], impact: [1, 2, 2, 3, 4] },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.changed).toBeGreaterThan(0);
    expect(ok.body.revoked).toBe(1);
    expect(ok.body.max).toBe(16);
    const after = (await admin.get(`/api/records/risks/${high.id}`)).body;
    expect(after.data).toMatchObject({ likelihood: 4, impact: 4, score: 16 });
    expect((await admin.get(`/api/records/risks/${low.id}`)).body.data).toMatchObject({
      likelihood: 2,
      impact: 1,
      score: 2,
    });
    const acc = (await admin.get(`/api/risks/${high.id}/acceptance`)).body;
    expect(acc.accepted).toBe(false);
    expect(acc.items[0].revoked_by).toBe('Change of the risk method');
    // Ratings are checked against the new scale.
    expect((await admin.patch(`/api/records/risks/${low.id}`, { data: { impact: 5 } })).status).toBe(400);
    expect((await admin.patch(`/api/records/risks/${low.id}`, { data: { impact: 4 } })).status).toBe(200);
    expect((await admin.get(`/api/records/risks/${high.id}/check`)).body.map((f: any) => f.code)).toContain(
      'risk.above_appetite',
    );
    const log = (await admin.get('/api/admin/audit?action=settings.risk_method')).body;
    expect(JSON.stringify(log)).toMatch(/Risk method saved: 4 × 4/);
  });

  it('keeps protection needs on their own scale', async () => {
    const a = await admin.post('/api/records/assets', {
      title: 'Payroll',
      data: { type: 'information', confidentiality: 5, integrity: 3 },
    });
    expect(a.status).toBe(201);
    const m = await method();
    const three = [level('Normal'), level('High'), level('Very high')];
    expect((await admin.put('/api/admin/risk-method', { method: m, protection: three })).status).toBe(409);
    const ok = await admin.put('/api/admin/risk-method', {
      method: m,
      protection: three,
      mapping: { protection: [1, 1, 2, 3, 3] },
    });
    expect(ok.status).toBe(200);
    expect((await admin.get(`/api/records/assets/${a.body.id}`)).body.data).toMatchObject({
      confidentiality: 3,
      integrity: 2,
    });
    expect(ok.body.revoked).toBe(0);
  });
});

describe('threat and weakness catalogue', () => {
  let r: any;

  it('starts empty, and takes the elementary threats and common weaknesses from the templates', async () => {
    expect((await admin.get('/api/records/threats')).body.total).toBe(0);
    await withThreats(admin);
    const list = (await admin.get('/api/records/threats?limit=200')).body;
    expect(list.items.filter((t: any) => t.data.kind === 'threat')).toHaveLength(47);
    expect(list.items.filter((t: any) => t.data.kind === 'weakness').length).toBeGreaterThanOrEqual(5);
    const malware = list.items.find((t: any) => t.data.code === 'G 0.39');
    expect(malware.data).toMatchObject({ source: 'bsi', affects_c: true, affects_a: true });
    expect(
      (
        await admin.post('/api/records/threats', {
          title: 'Bad',
          data: { kind: 'threat', typical_controls: '5.7, 9.9' },
        })
      ).status,
    ).toBe(400);
  });

  it('names a missing threat and suggests the controls of the linked ones', async () => {
    r = await risk('Phishing leads to fraud', { likelihood: 2, impact: 2, treatment: 'mitigate' });
    await admin.patch(`/api/records/risks/${r.id}`, { status: 'assessed' });
    expect((await admin.get(`/api/records/risks/${r.id}/check`)).body.map((f: any) => f.code)).toContain(
      'risk.no_threat',
    );
    const items = (await admin.get('/api/records/threats?limit=200')).body.items;
    const social = items.find((t: any) => t.data.code === 'G 0.42');
    const auth = items.find((t: any) => t.data.code === 'W 2');
    expect((await admin.post('/api/links', { a: social.id, b: r.id, relation: 'threatens' })).status).toBe(201);
    expect((await admin.post('/api/links', { a: r.id, b: auth.id, relation: 'related' })).status).toBe(201);
    expect((await admin.get(`/api/records/risks/${r.id}/check`)).body.map((f: any) => f.code)).not.toContain(
      'risk.no_threat',
    );
    const s = (await admin.get(`/api/risks/${r.id}/control-suggestions`)).body;
    expect(s.threats.map((t: any) => t.code).sort()).toEqual(['G 0.42', 'W 2']);
    // 5.17 is named by both, so it comes first.
    expect(s.suggestions[0]).toMatchObject({ controlId: 'A.5.17', from: ['G 0.42', 'W 2'], linked: false });
    expect(s.suggestions.map((x: any) => x.controlId)).toEqual(expect.arrayContaining(['A.6.3', 'A.8.5', 'A.8.23']));
    const other = items.find((t: any) => t.data.code === 'G 0.1');
    expect((await admin.post(`/api/risks/${r.id}/control-suggestions`, { controls: [other.id] })).status).toBe(400);
    const applied = await admin.post(`/api/risks/${r.id}/control-suggestions`, {
      controls: [s.suggestions[0].id, s.suggestions[1].id],
    });
    expect(applied.status).toBe(200);
    expect(applied.body.added).toBe(2);
    expect(applied.body.suggestions.filter((x: any) => x.linked)).toHaveLength(2);
    const links = (await admin.get(`/api/records/risks/${r.id}`)).body.links;
    expect(links.filter((l: any) => l.relation === 'mitigates')).toHaveLength(2);
  });

  it('is offered to assistants, with the scales', async () => {
    const token = (await admin.post('/api/me/tokens', { name: 'mcp-threats' })).body.token;
    const call = async (name: string, args: object) => {
      const res = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      });
      return JSON.parse(JSON.parse(res.body).result.content[0].text);
    };
    const s = await call('suggest_controls', { risk: r.ref });
    expect(s.suggestions.length).toBeGreaterThan(2);
    const o = await call('isms_overview', {});
    expect(o.riskMethod.likelihood).toHaveLength(4);
    expect(o.riskMethod.highFrom).toBe(12);
  });
});
