import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, userWithRole, type Client } from './helpers.js';
import { run } from '../src/db.js';

let app: FastifyInstance;
let admin: Client;
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

beforeAll(async () => {
  ({ app, admin } = await setup());
});
afterAll(async () => {
  await app.close();
});

describe('branding', () => {
  it('stores an accent colour and a logo and shows them before sign-in', async () => {
    expect((await admin.put('/api/admin/settings', { branding: { accent: '#0F766E', logo: png } })).status).toBe(200);
    const cfg = (await app.inject({ method: 'GET', url: '/api/auth/config' })).json();
    expect(cfg.branding).toEqual({ name: '', accent: '#0f766e', logo: png, logoDark: '' });
    expect((await admin.put('/api/admin/settings', { branding: { accent: 'red' } })).status).toBe(400);
    expect((await admin.put('/api/admin/settings', { branding: { logo: 'data:text/html;base64,PGI+' } })).status).toBe(
      400,
    );
  });
});

describe('report types', () => {
  it('ships built-in types that cannot be changed but can be copied', async () => {
    const types = (await admin.get('/api/report-types')).body;
    expect(types.map((t: any) => t.key)).toEqual(
      expect.arrayContaining([
        'board-report',
        'board-brief',
        'management-review',
        'statement-of-applicability',
        'risk-treatment-plan',
      ]),
    );
    const board = types.find((t: any) => t.key === 'board-report');
    expect((await admin.patch(`/api/report-types/${board.id}`, { name: 'x' })).status).toBe(409);
    const copy = await admin.post(`/api/report-types/${board.id}/duplicate`, { name: 'Our board report' });
    expect(copy.status).toBe(201);
    expect(copy.body.definition.pages.length).toBeGreaterThan(5);
    expect((await admin.del(`/api/report-types/${copy.body.id}`)).status).toBe(200);
  });

  it('checks a layout and keeps blocks on the grid', async () => {
    const bad = await admin.post('/api/report-types', {
      name: 'Bad',
      definition: { pages: [{ blocks: [{ type: 'script', x: 0, y: 0, w: 1, h: 1 }] }] },
    });
    expect(bad.status).toBe(400);
    const t = await admin.post('/api/report-types', {
      name: 'Grid',
      definition: {
        format: 'slide',
        pages: [
          {
            title: 'One',
            blocks: [
              { type: 'text', x: 11, y: 7, w: 9, h: 9, options: { text: 'Hi', filter: { field: 'x', op: 'nope' } } },
            ],
          },
        ],
      },
    });
    expect(t.status).toBe(201);
    const block = t.body.definition.pages[0].blocks[0];
    expect(block.x + block.w).toBeLessThanOrEqual(12);
    expect(block.y + block.h).toBeLessThanOrEqual(8);
    expect(block.options.filter).toBeUndefined();
    expect(
      (
        await admin.post('/api/report-types', {
          name: 'Dup',
          definition: {
            fields: [
              { key: 'a', type: 'text' },
              { key: 'a', type: 'text' },
            ],
          },
        })
      ).status,
    ).toBe(400);
  });
});

describe('reports over a timespan', () => {
  let typeId = '';
  let riskId = '';

  it('rebuilds the state at the start of the period from the change history', async () => {
    const risk = await admin.post('/api/records/risks', {
      title: 'Ransomware on file servers',
      data: { likelihood: 4, impact: 5, residual_likelihood: 2, residual_impact: 3, treatment: 'mitigate' },
    });
    riskId = risk.body.id;
    const old = await admin.post('/api/records/risks', {
      title: 'Old paper archive',
      data: { likelihood: 2, impact: 2 },
    });
    // Both risks existed 40 days ago. One was re-rated 10 days ago, so a 30-day report must show it as worsened.
    run(
      'UPDATE records SET created_at = ? WHERE id IN (?, ?)',
      new Date(Date.now() - 40 * 86_400_000).toISOString(),
      riskId,
      old.body.id,
    );
    await admin.patch(`/api/records/risks/${riskId}`, { data: { residual_likelihood: 4, residual_impact: 4 } });
    run(
      "UPDATE audit_log SET ts = ? WHERE entity_id = ? AND action = 'record.updated'",
      new Date(Date.now() - 10 * 86_400_000).toISOString(),
      riskId,
    );
    await admin.post('/api/records/risks', { title: 'Brand new risk', data: { likelihood: 3, impact: 3 } });
    await admin.post('/api/records/incidents', {
      title: 'Phishing wave',
      data: {
        type: 'security',
        severity: 'high',
        description: 'Mails with a fake login page.',
        occurred_at: `${day(-5)}T08:00`,
      },
    });
    await admin.post('/api/records/incidents', {
      title: 'Long ago',
      data: { type: 'security', severity: 'low', description: 'Old.', occurred_at: `${day(-200)}T08:00` },
    });

    const t = await admin.post('/api/report-types', {
      name: 'Test report',
      definition: {
        format: 'a4p',
        fields: [
          { key: 'summary', label: 'Summary', type: 'longtext' },
          {
            key: 'decisions',
            label: 'Decisions',
            type: 'list',
            columns: [
              { key: 'what', label: 'What', type: 'text' },
              { key: 'cost', label: 'Cost', type: 'number' },
            ],
          },
          { key: 'picked', label: 'Picked risks', type: 'records', module: 'risks', limit: 5 },
          {
            key: 'share',
            label: 'Share of high risks',
            type: 'calc',
            unit: '%',
            decimals: 1,
            formula: 'pct(high, total)',
            measures: [
              {
                name: 'high',
                source: 'records',
                module: 'risks',
                aggregate: 'count',
                filter: { field: 'residual_score', op: 'gte', value: 15 },
              },
              { name: 'total', source: 'records', module: 'risks', aggregate: 'count' },
            ],
          },
        ],
        pages: [
          {
            title: '{{title}} ({{period}})',
            blocks: [
              {
                id: 'head',
                type: 'text',
                x: 0,
                y: 0,
                w: 12,
                h: 1,
                options: { text: 'Summary: {{summary}} / {{share}}' },
              },
              { id: 'move', type: 'riskMovement', x: 0, y: 1, w: 12, h: 2, options: {} },
              {
                id: 'matrix',
                type: 'riskMatrix',
                x: 0,
                y: 3,
                w: 6,
                h: 3,
                options: { source: 'field', field: 'picked' },
              },
              {
                id: 'inc',
                type: 'records',
                x: 6,
                y: 3,
                w: 6,
                h: 3,
                options: {
                  module: 'incidents',
                  scope: 'period',
                  dateField: 'occurred_at',
                  columns: ['ref', 'title', 'severity'],
                },
              },
              { id: 'tile', type: 'stat', x: 0, y: 6, w: 3, h: 1, options: { source: 'metric', metric: 'risks_new' } },
              { id: 'calc', type: 'stat', x: 3, y: 6, w: 3, h: 1, options: { source: 'field', field: 'share' } },
              {
                id: 'chart',
                type: 'chart',
                x: 6,
                y: 6,
                w: 6,
                h: 3,
                options: {
                  kind: 'bar',
                  source: 'list',
                  field: 'decisions',
                  labelColumn: 'what',
                  valueColumns: ['cost'],
                },
              },
              {
                id: 'grp',
                type: 'chart',
                x: 0,
                y: 9,
                w: 6,
                h: 3,
                options: {
                  kind: 'donut',
                  source: 'records_group',
                  module: 'incidents',
                  scope: 'period',
                  dateField: 'occurred_at',
                  groupBy: 'severity',
                },
              },
              { id: 'mat', type: 'maturity', x: 6, y: 9, w: 6, h: 3, options: { framework: 'ikt-minimalstandard' } },
            ],
          },
        ],
      },
    });
    expect(t.status).toBe(201);
    typeId = t.body.id;

    const created = await admin.post('/api/reports', {
      typeId,
      title: 'Last 30 days',
      language: 'en',
      period: { start: day(-30), end: day(0) },
    });
    expect(created.status).toBe(201);
    await admin.patch(`/api/reports/${created.body.id}`, {
      values: {
        summary: 'All calm.',
        decisions: [
          { what: 'Buy EDR', cost: '40000' },
          { what: 'Hire', cost: 120000, extra: 'dropped' },
        ],
      },
    });
    const r = (await admin.get(`/api/reports/${created.body.id}`)).body;
    expect(r.period.compareEnd).toBe(day(-31));
    const d = r.data;
    expect(d.texts.pages[r.definition.pages[0].id]).toContain('Last 30 days (');
    expect(d.blocks.head.text).toMatch(/^Summary: All calm\. \/ \d+\.\d %$/);
    expect(d.blocks.move.worsened.map((x: any) => [x.title, x.from, x.to])).toEqual([
      ['Ransomware on file servers', 6, 16],
    ]);
    expect(d.blocks.move.added.map((x: any) => x.title)).toContain('Brand new risk');
    expect(d.blocks.matrix.rows[0]).toMatchObject({
      title: 'Ransomware on file servers',
      score: 16,
      previous: 6,
      movement: 'worse',
      n: 1,
    });
    expect(d.blocks.inc.rows.map((x: any) => x.cells[1])).toEqual(['Phishing wave']);
    expect(d.blocks.inc.rows[0].cells[2]).toBe('High');
    expect(d.blocks.tile.value).toBeGreaterThanOrEqual(1);
    expect(d.fields.decisions.rows).toEqual([
      { what: 'Buy EDR', cost: 40000 },
      { what: 'Hire', cost: 120000 },
    ]);
    expect(d.blocks.chart).toMatchObject({ categories: ['Buy EDR', 'Hire'], series: [{ values: [40000, 120000] }] });
    expect(d.blocks.grp.categories).toEqual(['High']);
    expect(d.blocks.mat.rows.map((x: any) => x.code)).toEqual(['ID', 'PR', 'DE', 'RS', 'RC']);
    expect(d.blocks.calc.unit).toBe('%');

    // A hand-picked selection wins over the automatic one and keeps its order.
    await admin.patch(`/api/reports/${created.body.id}`, { values: { picked: [riskId] } });
    const picked = (await admin.get(`/api/reports/${created.body.id}`)).body.data;
    expect(picked.blocks.matrix.rows.map((x: any) => x.id)).toEqual([riskId]);
    await admin.patch(`/api/reports/${created.body.id}`, { values: { picked: null } });
    expect((await admin.get(`/api/reports/${created.body.id}`)).body.data.fields.picked.chosen).toBe(false);

    // In German the option labels and dates follow.
    const de = await admin.post('/api/reports', {
      typeId,
      title: 'Letzte 30 Tage',
      language: 'de',
      period: { start: day(-30), end: day(0), compare: 'none' },
    });
    const g = (await admin.get(`/api/reports/${de.body.id}`)).body;
    expect(g.period.compareStart).toBeNull();
    expect(g.data.blocks.inc.rows[0].cells[2]).toBe('Hoch');
    expect(g.data.periodLabel).toMatch(/^\d{2}\.\d{2}\.\d{4} bis \d{2}\.\d{2}\.\d{4}$/);
  });

  it('freezes a published report and carries texts into the next one', async () => {
    const list = (await admin.get('/api/reports')).body.reports;
    const id = list.find((r: any) => r.title === 'Last 30 days').id;
    expect((await admin.post(`/api/reports/${id}/publish`)).status).toBe(200);
    expect((await admin.patch(`/api/reports/${id}`, { title: 'Changed' })).status).toBe(409);
    // The world moves on: the risk gets better and the type loses a block. The published report shows neither.
    await admin.patch(`/api/records/risks/${riskId}`, { data: { residual_likelihood: 1, residual_impact: 1 } });
    const type = (await admin.get(`/api/report-types/${typeId}`)).body;
    type.definition.pages[0].blocks = type.definition.pages[0].blocks.filter((b: any) => b.id !== 'move');
    await admin.patch(`/api/report-types/${typeId}`, { definition: type.definition });
    const frozen = (await admin.get(`/api/reports/${id}`)).body;
    expect(frozen.status).toBe('published');
    expect(frozen.data.blocks.matrix.rows[0].score).toBe(16);
    expect(frozen.definition.pages[0].blocks.some((b: any) => b.id === 'move')).toBe(true);

    const prev = (await admin.get(`/api/reports/previous?type=${typeId}`)).body.previous;
    expect(prev.id).toBeTruthy();
    const next = await admin.post('/api/reports', {
      typeId,
      title: 'Next',
      period: { start: day(1), end: day(30) },
      copyFrom: id,
    });
    const n = (await admin.get(`/api/reports/${next.body.id}`)).body;
    expect(n.values.summary).toBe('All calm.');
    expect(n.values.decisions.length).toBe(2);
    expect(n.data.blocks.move).toBeUndefined();

    expect((await admin.post(`/api/reports/${id}/reopen`)).status).toBe(200);
    expect((await admin.get(`/api/reports/${id}`)).body.data.blocks.matrix.rows[0].score).toBe(1);
    expect((await admin.del(`/api/report-types/${typeId}`)).status).toBe(409);
  });

  it('only fills blocks with what the author may read, and keeps writing to those with the right', async () => {
    await admin.post('/api/admin/roles', { name: 'Report reader', permissions: ['reports.read'] });
    await admin.post('/api/admin/roles', { name: 'Report writer', permissions: ['reports.write'] });
    const reader = (await userWithRole(app, admin, 'Report reader')).client;
    expect(
      (await reader.post('/api/reports', { typeId, title: 'x', period: { start: day(-1), end: day(0) } })).status,
    ).toBe(403);
    expect((await reader.post('/api/report-types', { name: 'x' })).status).toBe(403);
    const writer = (await userWithRole(app, admin, 'Report writer')).client;
    const mine = await writer.post('/api/reports', {
      typeId,
      title: 'Blind',
      period: { start: day(-30), end: day(0) },
    });
    expect(mine.status).toBe(201);
    const data = (await writer.get(`/api/reports/${mine.body.id}`)).body.data;
    expect(data.blocks.matrix.rows).toEqual([]);
    expect(data.blocks.inc.rows).toEqual([]);
    expect(data.denied).toEqual(expect.arrayContaining(['risks', 'incidents']));
  });

  it('offers reports through MCP', async () => {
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
    expect(JSON.stringify(await rpc('list_report_types'))).toContain('board-report');
    const made = await rpc('create_report', {
      type: 'risk-treatment-plan',
      title: 'Plan',
      start: day(-30),
      end: day(0),
    });
    expect(JSON.stringify(made)).toContain('id');
    const id = JSON.stringify(made).match(/"id":"([^"]+)"/)![1];
    const got = await rpc('get_report', { report: id });
    expect(JSON.stringify(got)).toContain('"status":"draft"');
    await rpc('publish_report', { report: id });
    expect(JSON.stringify(await rpc('list_reports'))).toContain('published');
  });
});
