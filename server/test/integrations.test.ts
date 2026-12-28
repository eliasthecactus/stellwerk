import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { publish, setup, userWithRole, type Client } from './helpers.js';
import { one } from '../src/db.js';
import { setTestCompletion } from '../src/services/ai.js';

let app: FastifyInstance;
let admin: Client;
let mock: http.Server;
let base = '';
const seen: { method: string; url: string; headers: http.IncomingHttpHeaders; body: any }[] = [];

const REPO = 'dee1f3d3-eae8-5d9d-84d8-2d758c5ddc27';
const ASSET = '11111111-2222-3333-4444-555555555555';
const INCIDENT = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const d3Doc = {
  id: 'D000000123',
  sourceProperties: [
    { key: 'property_caption', value: 'Information security policy v3' },
    { key: 'property_filename', value: 'policy.pdf' },
    { key: 'property_category', value: 'Policies' },
  ],
  sourceCategories: ['POL'],
};
const incident = {
  id: INCIDENT,
  number: 'I2612-042',
  briefDescription: 'Phishing mail reported',
  processingStatus: { name: 'In progress' },
  caller: { dynamicName: 'Muster, Anna' },
};

let ticketGone = false,
  ticket: Record<string, unknown> = {};
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
/** A test report and a policy file in d.3, both changeable from the tests. */
const docs: Record<string, { caption: string; version: string; state: string; modified: string; gone: boolean }> = {
  D000000456: {
    caption: 'Restore test report',
    version: '1',
    state: 'Fr',
    modified: `${daysAgo(30)}T10:00:00.000+01:00`,
    gone: false,
  },
  D000000789: {
    caption: 'Password policy',
    version: '3',
    state: 'Fr',
    modified: `${daysAgo(60)}T08:00:00.000+01:00`,
    gone: false,
  },
};
let d3Down = false;
const d3Of = (id: string) => ({
  id,
  sourceProperties: [
    { key: 'property_caption', value: docs[id].caption },
    { key: 'property_variant_number', value: docs[id].version },
    { key: 'property_state', value: docs[id].state },
    { key: 'property_last_modified_date', value: docs[id].modified },
  ],
});
let assetGone = false,
  assetArchived = false,
  topdeskDown = false,
  assetName = 'SRV-DC01';

/** One local server plays d.3, TOPdesk, an OpenAI-compatible proxy and the Anthropic API. */
function handler(req: http.IncomingMessage, res: http.ServerResponse, body: any) {
  const url = new URL(req.url!, 'http://mock');
  const json = (status: number, data?: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(data === undefined ? '' : JSON.stringify(data));
  };
  const p = url.pathname;
  if (p.startsWith('/dms/')) {
    if (req.headers.authorization !== 'Bearer d3-key') return json(401, {});
    if (p === '/dms/r') return json(200, { repositories: [{ id: REPO, name: 'Main' }] });
    if (p === `/dms/r/${REPO}/srm`)
      return json(200, { page: 1, items: url.searchParams.get('fulltext') === 'policy' ? [d3Doc] : [] });
    if (p === `/dms/r/${REPO}/o2m/D000000123`) return json(200, d3Doc);
    // The file of a document, for the frozen copy at approval.
    const blob = /^\/dms\/r\/[^/]+\/o2m\/([^/]+)\/v\/current\/b\/main\/c$/.exec(p);
    if (blob && docs[blob[1]]) {
      res.writeHead(200, { 'content-type': 'application/pdf' });
      res.end(`%PDF ${docs[blob[1]].caption} ${docs[blob[1]].version}`);
      return;
    }
    const id = p.split('/').pop()!;
    if (p.startsWith(`/dms/r/${REPO}/o2m/`) && docs[id])
      return d3Down ? json(500, {}) : docs[id].gone ? json(404, {}) : json(200, d3Of(id));
    return json(404, {});
  }
  if (p.startsWith('/tas/api/')) {
    if (req.headers.authorization !== 'Basic ' + Buffer.from('api-operator:app-pass').toString('base64'))
      return json(401, {});
    if (p === '/tas/api/version') return json(200, { version: '3.1.4' });
    if (p === '/tas/api/assetmgmt/assets')
      return json(200, {
        dataSet: url.searchParams.get('nameFragment') === 'SRV' ? [{ id: ASSET, name: 'SRV-DC01' }] : [],
      });
    if (p === `/tas/api/assetmgmt/assets/${ASSET}`)
      return topdeskDown
        ? json(500, {})
        : assetGone
          ? json(404, {})
          : json(200, { data: { unid: ASSET, name: assetName, archived: assetArchived } });
    if (p === `/tas/api/incidents/id/${INCIDENT}`)
      return ticketGone ? json(404, {}) : json(200, { ...incident, ...ticket });
    if (p === '/tas/api/incidents/number/I2612-042') return json(200, incident);
    if (p.startsWith('/tas/api/incidents/number/')) return json(404, {});
    if (p === '/tas/api/incidents')
      return url.searchParams.get('query')?.includes('Phishing') ? json(200, [incident]) : json(204);
    return json(404, {});
  }
  if (p === '/openai/v1/chat/completions') {
    if (req.headers['api-key'] !== 'foundry-key') return json(401, { error: { message: 'bad key' } });
    return json(200, {
      choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: `foundry openai ${body.model}` } }],
    });
  }
  if (p === '/anthropic/v1/messages') {
    if (req.headers['x-api-key'] !== 'foundry-key')
      return json(401, { type: 'error', error: { type: 'authentication_error', message: 'bad key' } });
    return json(200, {
      id: 'msg_2',
      type: 'message',
      role: 'assistant',
      model: body.model,
      content: [{ type: 'text', text: `foundry claude ${body.model}` }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    });
  }
  if (p === '/v1/chat/completions') {
    if (req.headers.authorization !== 'Bearer proxy-key') return json(401, { error: { message: 'bad key' } });
    return json(200, {
      choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: `[${body.model}] shorter text` } }],
    });
  }
  if (p === '/v1/messages') {
    if (req.headers['x-api-key'] !== 'claude-key' && req.headers.authorization !== 'Bearer claude-key')
      return json(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
    return json(200, {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: body.model,
      content: [{ type: 'text', text: 'Claude says hello' }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    });
  }
  json(404, {});
}

beforeAll(async () => {
  ({ app, admin } = await setup());
  mock = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
    });
    req.on('end', () => {
      let body: any = null;
      try {
        body = JSON.parse(raw);
      } catch {
        /* no body */
      }
      seen.push({ method: req.method!, url: req.url!, headers: req.headers, body });
      handler(req, res, body);
    });
  });
  await new Promise<void>((r) => mock.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await app.close();
  await new Promise((r) => mock.close(r));
});

const saveSettings = async (patch: object) => {
  const r = await admin.put('/api/admin/settings', patch);
  expect(r.status).toBe(200);
  return r.body.settings;
};

describe('AI assistant', () => {
  it('is off by default and says so', async () => {
    expect((await admin.get('/api/integrations')).body.ai.enabled).toBe(false);
    const r = await admin.post('/api/ai/assist', { action: 'shorten', text: 'Some text' });
    expect(r.status).toBe(409);
  });

  it('talks to an OpenAI-compatible endpoint (LiteLLM, OpenRouter, OpenAI) and masks the key', async () => {
    const s = await saveSettings({
      ai: { provider: 'litellm', baseUrl: `${base}/v1/`, apiKey: 'proxy-key', model: 'azure/gpt-custom' },
    });
    expect(s.ai.apiKey).toBe('********');
    expect(s.ai.baseUrl).toBe(`${base}/v1`);
    expect(one<any>("SELECT value FROM settings WHERE key = 'ai'").value).not.toContain('proxy-key');
    expect((await admin.get('/api/integrations')).body.ai.enabled).toBe(true);

    const risk = (
      await admin.post('/api/records/risks', {
        title: 'Ransomware on file servers',
        data: { description: 'Long description', likelihood: 4, impact: 5 },
      })
    ).body;
    const asset = (
      await admin.post('/api/records/assets', { title: 'File server cluster', data: { type: 'infrastructure' } })
    ).body;
    await admin.post('/api/links', { a: risk.id, b: asset.id, relation: 'affects' });
    seen.length = 0;
    const r = await admin.post('/api/ai/assist', {
      action: 'shorten',
      text: 'A very long treatment plan.',
      module: 'risks',
      recordId: risk.id,
      field: 'treatment_plan',
      draft: { title: 'Ransomware on file servers (edited)' },
    });
    expect(r.status).toBe(200);
    expect(r.body.text).toBe('[azure/gpt-custom] shorter text');
    const call = seen.find((c) => c.url === '/v1/chat/completions')!;
    const user = call.body.messages[1].content as string;
    expect(call.body.messages[0].role).toBe('system');
    expect(user).toContain('Ransomware on file servers (edited)');
    expect(user).toContain('File server cluster');
    expect(user).toContain('<text>\nA very long treatment plan.\n</text>');
    expect(user).toContain('Shorten');

    expect((await admin.post('/api/admin/settings/test-ai')).body.ok).toBe(true);
  });

  it('leaves the record out when sharing context is switched off, and reports provider errors', async () => {
    await saveSettings({ ai: { shareContext: false } });
    const risk = (await admin.get('/api/records/risks')).body.items[0];
    seen.length = 0;
    await admin.post('/api/ai/assist', {
      action: 'rewrite',
      text: 'Text',
      module: 'risks',
      recordId: risk.id,
      field: 'description',
    });
    expect(seen[0].body.messages[1].content).not.toContain('Ransomware');
    await saveSettings({ ai: { apiKey: 'wrong', shareContext: true } });
    const bad = await admin.post('/api/ai/assist', { action: 'rewrite', text: 'Text' });
    expect(bad.status).toBe(502);
    expect(bad.body.error).toContain('API key');
  });

  it('talks to Claude through the Anthropic SDK', async () => {
    await saveSettings({
      ai: { provider: 'anthropic', baseUrl: base, apiKey: 'claude-key', model: 'claude-opus-5-5' },
    });
    seen.length = 0;
    const r = await admin.post('/api/ai/assist', { action: 'custom', instruction: 'Greet the reader', text: '' });
    expect(r.body.error).toBeUndefined();
    expect(r.status).toBe(200);
    expect(r.body.text).toBe('Claude says hello');
    const call = seen.find((c) => c.url.startsWith('/v1/messages'))!;
    expect(call.body.model).toBe('claude-opus-5-5');
    expect(call.body.system).toContain('ISMS');
    expect(call.body.messages[0].content).toContain('Greet the reader');
  });

  it('talks to Microsoft Foundry: Claude deployments through the Claude API, others through the OpenAI-compatible one', async () => {
    const s = await saveSettings({
      ai: { provider: 'foundry', baseUrl: `${base}/openai/v1/`, apiKey: 'foundry-key', model: 'gpt-prod' },
    });
    expect(s.ai.baseUrl).toBe(base);
    expect((await admin.post('/api/ai/assist', { action: 'rewrite', text: 'Text' })).body.text).toBe(
      'foundry openai gpt-prod',
    );
    await saveSettings({ ai: { model: 'claude-opus-5-5' } });
    expect((await admin.post('/api/ai/assist', { action: 'rewrite', text: 'Text' })).body.text).toBe(
      'foundry claude claude-opus-5-5',
    );
    await saveSettings({ ai: { model: 'writer-eu', foundryApi: 'anthropic' } });
    expect((await admin.post('/api/ai/assist', { action: 'rewrite', text: 'Text' })).body.text).toBe(
      'foundry claude writer-eu',
    );
    await saveSettings({ ai: { foundryApi: 'openai', apiKey: 'wrong' } });
    expect((await admin.post('/api/ai/assist', { action: 'rewrite', text: 'Text' })).status).toBe(502);
    await saveSettings({ ai: { baseUrl: '', apiKey: 'foundry-key' } });
    expect((await admin.get('/api/integrations')).body.ai.enabled).toBe(false);
    await saveSettings({ ai: { baseUrl: base } });
  });

  it('validates input and respects permissions', async () => {
    setTestCompletion(async () => 'ok');
    expect((await admin.post('/api/ai/assist', { action: 'nonsense', text: 'x' })).status).toBe(400);
    expect((await admin.post('/api/ai/assist', { action: 'custom', text: 'x' })).status).toBe(400);
    expect((await admin.post('/api/ai/assist', { action: 'shorten', text: '' })).status).toBe(400);
    expect(
      (
        await admin.post('/api/ai/assist', {
          action: 'draft',
          text: '',
          module: 'policies',
          field: 'content',
          draft: { title: 'Backup policy' },
        })
      ).status,
    ).toBe(200);
    const auditor = await userWithRole(app, admin, 'Auditor');
    expect(
      (await auditor.client.post('/api/ai/assist', { action: 'shorten', text: 'x', module: 'risks' })).status,
    ).toBe(403);
    expect((await auditor.client.post('/api/admin/settings/test-ai')).status).toBe(403);
    setTestCompletion(null);
  });
});

describe('d.3 and TOPdesk references', () => {
  let policy: any;

  it('is hidden until configured', async () => {
    const s = (await admin.get('/api/integrations')).body;
    expect(s.d3.enabled).toBe(false);
    expect(s.topdesk.enabled).toBe(false);
    expect((await admin.get('/api/integrations/d3/search?kind=document&q=policy')).status).toBe(409);
  });

  it('tests the connections and keeps secrets encrypted', async () => {
    const s = await saveSettings({
      integrations: {
        d3: { enabled: true, baseUrl: `${base}/`, apiKey: 'd3-key' },
        topdesk: { enabled: true, baseUrl: `${base}/tas/api`, username: 'api-operator', password: 'app-pass' },
      },
    });
    expect(s.integrations.d3.apiKey).toBe('********');
    expect(s.integrations.topdesk.password).toBe('********');
    expect(s.integrations.topdesk.baseUrl).toBe(base);
    const stored = one<any>("SELECT value FROM settings WHERE key = 'integrations'").value;
    expect(stored).not.toContain('d3-key');
    expect(stored).not.toContain('app-pass');
    const d3 = await admin.post('/api/admin/settings/test-integration', { source: 'd3' });
    expect(d3.body.message).toContain('Main');
    const td = await admin.post('/api/admin/settings/test-integration', { source: 'topdesk' });
    expect(td.body.message).toContain('3.1.4');
  });

  it('searches d.3 documents and references one on a policy', async () => {
    policy = (await admin.post('/api/records/policies', { title: 'Information security policy' })).body;
    seen.length = 0;
    const found = (await admin.get('/api/integrations/d3/search?kind=document&q=policy')).body.items;
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      source: 'd3',
      kind: 'document',
      external_id: 'D000000123',
      title: 'Information security policy v3',
      url: `${base}/dms/r/${REPO}/o2/D000000123`,
    });
    expect(seen.find((c) => c.url.includes('/srm'))!.url).toContain(
      `sourceid=${encodeURIComponent(`/dms/r/${REPO}/source`)}`,
    );
    const add = await admin.post(`/api/records/policies/${policy.id}/references`, found[0]);
    expect(add.status).toBe(201);
    expect((await admin.post(`/api/records/policies/${policy.id}/references`, found[0])).status).toBe(409);
    const detail = (await admin.get(`/api/records/policies/${policy.id}`)).body;
    expect(detail.references).toHaveLength(1);
    expect(detail.references[0].meta.category).toBe('Policies');
  });

  it('adds a d.3 document from a pasted link', async () => {
    const risk = (
      await admin.post('/api/records/risks', { title: 'Outdated policy', data: { likelihood: 2, impact: 2 } })
    ).body;
    const add = await admin.post(`/api/records/risks/${risk.id}/references`, {
      source: 'd3',
      kind: 'document',
      lookup: `https://tenant.d-velop.cloud/dms/r/${REPO}/o2/D000000123#details`,
    });
    expect(add.status).toBe(201);
    expect(add.body.title).toBe('Information security policy v3');
    expect(
      (await admin.post(`/api/records/risks/${risk.id}/references`, { source: 'd3', kind: 'document', lookup: 'D999' }))
        .status,
    ).toBe(404);
  });

  it('searches TOPdesk assets and tickets and references them on an incident', async () => {
    const inc = (
      await admin.post('/api/records/incidents', {
        title: 'Phishing wave',
        data: { type: 'security', severity: 'high', description: 'Several people received the same mail.' },
      })
    ).body;
    const assets = (await admin.get('/api/integrations/topdesk/search?kind=asset&q=SRV')).body.items;
    expect(assets[0]).toMatchObject({
      kind: 'asset',
      external_id: ASSET,
      title: 'SRV-DC01',
      url: `${base}/tas/secure/assetmgmt/card.html?unid=${ASSET}`,
    });
    expect((await admin.get('/api/integrations/topdesk/search?kind=asset&q=nothing')).body.items).toEqual([]);
    const byText = (await admin.get('/api/integrations/topdesk/search?kind=incident&q=Phishing')).body.items;
    expect(byText[0].title).toBe('I2612-042 · Phishing mail reported');
    expect((await admin.get('/api/integrations/topdesk/search?kind=incident&q=Nothing')).body.items).toEqual([]);
    const byNumber = (await admin.get('/api/integrations/topdesk/search?kind=incident&q=I2612-042')).body.items;
    expect(byNumber).toHaveLength(1);
    expect(byNumber[0].meta).toMatchObject({ number: 'I2612-042', status: 'In progress', caller: 'Muster, Anna' });

    expect((await admin.post(`/api/records/incidents/${inc.id}/references`, assets[0])).status).toBe(201);
    const ticket = await admin.post(`/api/records/incidents/${inc.id}/references`, {
      source: 'topdesk',
      kind: 'incident',
      lookup: 'I2612-042',
    });
    expect(ticket.status).toBe(201);
    expect(ticket.body.url).toBe(`${base}/tas/secure/incident?unid=${INCIDENT}`);
    const refs = (await admin.get(`/api/records/incidents/${inc.id}/references`)).body;
    expect(refs.map((r: any) => r.kind).sort()).toEqual(['asset', 'incident']);
    const history = (await admin.get(`/api/records/incidents/${inc.id}/activity`)).body;
    expect(history.filter((h: any) => h.action === 'reference.added')).toHaveLength(2);

    expect((await admin.del(`/api/references/${ticket.body.id}`)).status).toBe(200);
    expect((await admin.get(`/api/records/incidents/${inc.id}/references`)).body).toHaveLength(1);
  });

  it('keeps a copy of a TOPdesk asset and shows it once the asset is gone there', async () => {
    const { run } = await import('../src/db.js');
    const stale = () => run("UPDATE external_refs SET checked_at = '2020-01-01T00:00:00.000Z'");
    const asset = (await admin.post('/api/records/assets', { title: 'Domain controller', data: { type: 'hardware' } }))
      .body;
    const found = (await admin.get('/api/integrations/topdesk/search?kind=asset&q=SRV')).body.items[0];
    const added = (await admin.post(`/api/records/assets/${asset.id}/references`, found)).body;
    expect(added).toMatchObject({ title: 'SRV-DC01', gone_at: null });
    const refresh = async () => (await admin.post(`/api/records/assets/${asset.id}/references/refresh`)).body[0];

    // Renamed and archived in TOPdesk: the copy follows, but not more often than every 15 minutes.
    assetName = 'SRV-DC01 (old)';
    assetArchived = true;
    expect((await refresh()).title).toBe('SRV-DC01');
    stale();
    expect(await refresh()).toMatchObject({ title: 'SRV-DC01 (old)', meta: { archived: 'yes' }, gone_at: null });

    // TOPdesk does not answer: nothing changes.
    topdeskDown = true;
    stale();
    expect(await refresh()).toMatchObject({ title: 'SRV-DC01 (old)', gone_at: null });
    topdeskDown = false;

    // Removed in TOPdesk: the reference stays, with the last copy.
    assetGone = true;
    stale();
    const gone = await refresh();
    expect(gone).toMatchObject({ title: 'SRV-DC01 (old)', external_id: ASSET, meta: { archived: 'yes' } });
    expect(gone.gone_at).toBeTruthy();
    expect(gone.seen_at <= gone.gone_at).toBe(true);
    expect((await admin.get(`/api/records/assets/${asset.id}`)).body.references[0].gone_at).toBe(gone.gone_at);

    // Back again: the mark goes away.
    assetGone = false;
    assetArchived = false;
    stale();
    const back = await refresh();
    expect(back.gone_at).toBeNull();
    expect(back.meta.archived).toBeUndefined();
  });

  it('keeps a copy of a TOPdesk ticket and shows it once the ticket is gone there', async () => {
    const { run } = await import('../src/db.js');
    const stale = () => run("UPDATE external_refs SET checked_at = '2020-01-01T00:00:00.000Z'");
    const inc = (
      await admin.post('/api/records/incidents', {
        title: 'Mail outage',
        data: { type: 'outage', severity: 'medium', description: 'No mail for an hour.' },
      })
    ).body;
    const added = (
      await admin.post(`/api/records/incidents/${inc.id}/references`, {
        source: 'topdesk',
        kind: 'incident',
        lookup: 'I2612-042',
      })
    ).body;
    expect(added).toMatchObject({
      kind: 'incident',
      external_id: INCIDENT,
      title: 'I2612-042 · Phishing mail reported',
      gone_at: null,
    });
    const refresh = async () => (await admin.post(`/api/records/incidents/${inc.id}/references/refresh`)).body[0];

    // Closed and reworded in TOPdesk: the copy follows.
    ticket = { briefDescription: 'Phishing mail, accounts reset', processingStatus: { name: 'Closed' }, closed: true };
    stale();
    expect(await refresh()).toMatchObject({
      title: 'I2612-042 · Phishing mail, accounts reset',
      meta: { status: 'Closed', closed: 'yes', caller: 'Muster, Anna' },
      gone_at: null,
    });

    // Deleted in TOPdesk: the reference stays, with the last copy.
    ticketGone = true;
    stale();
    const gone = await refresh();
    expect(gone).toMatchObject({
      title: 'I2612-042 · Phishing mail, accounts reset',
      external_id: INCIDENT,
      meta: { number: 'I2612-042', status: 'Closed', closed: 'yes' },
    });
    expect(gone.gone_at).toBeTruthy();
    expect(gone.seen_at <= gone.gone_at).toBe(true);

    // Still gone at the next check: the date it went missing does not move.
    stale();
    expect((await refresh()).gone_at).toBe(gone.gone_at);

    // Back again and reopened: the mark goes away.
    ticketGone = false;
    ticket = {};
    stale();
    const back = await refresh();
    expect(back).toMatchObject({
      title: 'I2612-042 · Phishing mail reported',
      gone_at: null,
      meta: { status: 'In progress' },
    });
    expect(back.meta.closed).toBeUndefined();
  });

  it('checks d.3 documents again and marks the ones deleted there', async () => {
    const { run } = await import('../src/db.js');
    const stale = () => run("UPDATE external_refs SET checked_at = '2020-01-01T00:00:00.000Z'");
    const risk = (
      await admin.post('/api/records/risks', { title: 'Lost restore know-how', data: { likelihood: 2, impact: 3 } })
    ).body;
    const added = (
      await admin.post(`/api/records/risks/${risk.id}/references`, {
        source: 'd3',
        kind: 'document',
        lookup: 'D000000456',
      })
    ).body;
    expect(added).toMatchObject({ title: 'Restore test report', role: null, meta: { version: '1', state: 'Fr' } });
    const refresh = async () => (await admin.post(`/api/records/risks/${risk.id}/references/refresh`)).body[0];

    docs.D000000456.caption = 'Restore test report 2026';
    expect((await refresh()).title).toBe('Restore test report');
    stale();
    expect(await refresh()).toMatchObject({ title: 'Restore test report 2026', gone_at: null });

    // d.3 answers with an error: nothing changes.
    d3Down = true;
    stale();
    expect((await refresh()).gone_at).toBeNull();
    d3Down = false;

    docs.D000000456.gone = true;
    stale();
    const gone = await refresh();
    expect(gone).toMatchObject({ title: 'Restore test report 2026' });
    expect(gone.gone_at).toBeTruthy();
    const findings = (await admin.get(`/api/records/risks/${risk.id}/check`)).body;
    expect(findings.find((f: any) => f.code === 'reference.gone').message.en).toContain('Restore test report 2026');

    docs.D000000456.gone = false;
    docs.D000000456.caption = 'Restore test report';
    stale();
    expect((await refresh()).gone_at).toBeNull();
  });

  it('does not let references that cannot be read hold up the others', async () => {
    const { run } = await import('../src/db.js');
    const { refreshStaleRefs } = await import('../src/services/integrations.js');
    const holder = (
      await admin.post('/api/records/assets', { title: 'Many references', data: { type: 'application' } })
    ).body;
    for (let i = 0; i < 3; i++)
      run(
        "INSERT INTO external_refs (id, record_id, source, kind, external_id, title, url, meta, created_at) VALUES (?, ?, 'topdesk', 'incident', ?, 'No id', '', '{}', '2020-01-01')",
        `noid-${i}`,
        holder.id,
        `I 2020 ${i}`,
      );
    run("UPDATE external_refs SET checked_at = '2020-01-01T00:00:00.000Z', tried_at = NULL WHERE id NOT LIKE 'noid-%'");
    const readable = one<any>("SELECT COUNT(*) AS n FROM external_refs WHERE id NOT LIKE 'noid-%'").n;
    expect(await refreshStaleRefs(24, 100)).toBe(readable);
    // One whose last read failed waits an hour.
    run("UPDATE external_refs SET checked_at = '2020-01-01T00:00:00.000Z' WHERE id NOT LIKE 'noid-%'");
    run(
      "UPDATE external_refs SET tried_at = ? WHERE id = (SELECT MIN(id) FROM external_refs WHERE id NOT LIKE 'noid-%')",
      new Date().toISOString(),
    );
    expect(await refreshStaleRefs(24, 100)).toBe(readable - 1);
    run('UPDATE external_refs SET tried_at = NULL');
    await admin.del(`/api/records/assets/${holder.id}`);
    run("DELETE FROM external_refs WHERE id LIKE 'noid-%'");
  });

  it('checks references in the background, the oldest first', async () => {
    const { run } = await import('../src/db.js');
    const { refreshStaleRefs } = await import('../src/services/integrations.js');
    run("UPDATE external_refs SET checked_at = '2020-01-01T00:00:00.000Z'");
    const total = one<any>('SELECT COUNT(*) AS n FROM external_refs').n;
    expect(await refreshStaleRefs(24, 2)).toBe(2);
    expect(one<any>("SELECT COUNT(*) AS n FROM external_refs WHERE checked_at > '2021-01-01'").n).toBe(2);
    expect(await refreshStaleRefs(24, 100)).toBe(total - 2);
    expect(await refreshStaleRefs(24, 100)).toBe(0);
  });

  it('records a d.3 document as evidence, dated by the document', async () => {
    const { run } = await import('../src/db.js');
    const { refreshStaleRefs } = await import('../src/services/integrations.js');
    const control = (
      await admin.post('/api/records/controls', {
        title: 'Restore tests',
        status: 'implemented',
        data: { test_frequency: 'annual' },
      })
    ).body;
    const r = await admin.post(`/api/controls/${control.id}/evidence`, {
      result: 'pass',
      method: 'report',
      reference: { source: 'd3', kind: 'document', lookup: `${base}/dms/r/${REPO}/o2/D000000456` },
    });
    expect(r.status).toBe(201);
    const evidence = (await admin.get(`/api/records/evidence/${r.body.id}`)).body;
    expect(evidence.data.collected_on).toBe(daysAgo(30));
    expect(evidence.status).toBe('valid');
    expect(evidence.references).toHaveLength(1);
    expect(evidence.references[0]).toMatchObject({ source: 'd3', external_id: 'D000000456' });
    expect((await admin.get(`/api/records/controls/${control.id}`)).body.data.assurance).toBe('proven');
    const codes = async () =>
      (await admin.get(`/api/records/evidence/${r.body.id}/check`)).body.map((f: any) => f.code);
    expect(await codes()).not.toContain('evidence.document_changed');

    // An unknown document stops the evidence from being recorded at all.
    expect(
      (
        await admin.post(`/api/controls/${control.id}/evidence`, {
          result: 'pass',
          reference: { source: 'd3', kind: 'document', lookup: 'D404' },
        })
      ).status,
    ).toBe(404);
    expect((await admin.get(`/api/controls/${control.id}/evidence`)).body.evidence).toHaveLength(1);

    // Changed in d.3 after the test: the evidence no longer shows what was found.
    docs.D000000456.modified = `${daysAgo(2)}T09:00:00.000+01:00`;
    run("UPDATE external_refs SET checked_at = '2020-01-01T00:00:00.000Z'");
    await refreshStaleRefs();
    expect(await codes()).toContain('evidence.document_changed');

    docs.D000000456.gone = true;
    run("UPDATE external_refs SET checked_at = '2020-01-01T00:00:00.000Z'");
    await refreshStaleRefs();
    expect(await codes()).toContain('evidence.document_gone');
    docs.D000000456.gone = false;
  });

  it('compares a policy with its source document in d.3', async () => {
    const { run } = await import('../src/db.js');
    const pol = (
      await admin.post('/api/records/policies', {
        title: 'Password policy',
        data: { version: '2', content: 'Long passwords.' },
      })
    ).body;
    const src = (
      await admin.post(`/api/records/policies/${pol.id}/references`, {
        source: 'd3',
        kind: 'document',
        lookup: 'D000000789',
      })
    ).body;
    const codes = async () => (await admin.get(`/api/records/policies/${pol.id}/check`)).body.map((f: any) => f.code);
    expect(await codes()).not.toContain('policy.source_version');

    const marked = await admin.put(`/api/references/${src.id}/role`, { role: 'source' });
    expect(marked.status).toBe(200);
    expect(marked.body.role).toBe('source');
    const findings = (await admin.get(`/api/records/policies/${pol.id}/check`)).body;
    expect(findings.find((f: any) => f.code === 'policy.source_version').message.en).toContain(
      'version 3, the policy in force 2',
    );

    // "v3" and "3.0" are the same version as 3.
    await admin.patch(`/api/records/policies/${pol.id}`, { data: { version: 'v3.0' } });
    expect(await codes()).not.toContain('policy.source_version');
    await publish(admin, 'policies', pol.id);

    docs.D000000789.state = 'Be';
    run("UPDATE external_refs SET checked_at = '2020-01-01T00:00:00.000Z'");
    await admin.post(`/api/records/policies/${pol.id}/references/refresh`);
    expect(await codes()).toContain('policy.source_not_released');
    docs.D000000789.state = 'Fr';

    // One source per policy: the mark moves.
    const other = (
      await admin.post(`/api/records/policies/${pol.id}/references`, {
        source: 'd3',
        kind: 'document',
        lookup: 'D000000456',
      })
    ).body;
    await admin.put(`/api/references/${other.id}/role`, { role: 'source' });
    const roles = (await admin.get(`/api/records/policies/${pol.id}/references`)).body.map((x: any) => [
      x.external_id,
      x.role,
    ]);
    expect(roles).toEqual(
      expect.arrayContaining([
        ['D000000456', 'source'],
        ['D000000789', null],
      ]),
    );
    expect((await admin.put(`/api/references/${other.id}/role`, { role: null })).body.role).toBeNull();
    await admin.put(`/api/references/${src.id}/role`, { role: 'source' });

    docs.D000000789.gone = true;
    run("UPDATE external_refs SET checked_at = '2020-01-01T00:00:00.000Z'");
    await admin.post(`/api/records/policies/${pol.id}/references/refresh`);
    const now = await codes();
    expect(now).toContain('policy.source_gone');
    expect(now).not.toContain('reference.gone');
    docs.D000000789.gone = false;

    // Only a d.3 document on a policy can be a source, and only editors may set it.
    const risk = (await admin.get('/api/records/risks')).body.items[0];
    const onRisk = (await admin.get(`/api/records/risks/${risk.id}/references`)).body.find(
      (x: any) => x.source === 'd3',
    );
    expect((await admin.put(`/api/references/${onRisk.id}/role`, { role: 'source' })).status).toBe(400);
    expect((await admin.put(`/api/references/${src.id}/role`, { role: 'owner' })).status).toBe(400);
    const auditor = await userWithRole(app, admin, 'Auditor', 'auditor3@test.example');
    expect((await auditor.client.put(`/api/references/${src.id}/role`, { role: null })).status).toBe(403);
    const history = (await admin.get(`/api/records/policies/${pol.id}/activity`)).body;
    expect(history.some((h: any) => h.action === 'reference.source_set')).toBe(true);
  });

  it('enforces permissions and validates input', async () => {
    const auditor = await userWithRole(app, admin, 'Auditor', 'auditor2@test.example');
    expect((await auditor.client.get(`/api/records/policies/${policy.id}/references`)).status).toBe(200);
    expect(
      (
        await auditor.client.post(`/api/records/policies/${policy.id}/references`, {
          source: 'd3',
          kind: 'document',
          external_id: 'X1',
          title: 'x',
        })
      ).status,
    ).toBe(403);
    expect((await auditor.client.get('/api/integrations/d3/search?kind=document&q=policy')).status).toBe(403);
    const ref = (await admin.get(`/api/records/policies/${policy.id}/references`)).body[0];
    expect((await auditor.client.del(`/api/references/${ref.id}`)).status).toBe(403);
    expect(
      (
        await admin.post(`/api/records/policies/${policy.id}/references`, {
          source: 'sap',
          kind: 'document',
          external_id: 'X',
          title: 'x',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await admin.post(`/api/records/policies/${policy.id}/references`, {
          source: 'd3',
          kind: 'asset',
          external_id: 'X',
          title: 'x',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await admin.post(`/api/records/policies/${policy.id}/references`, {
          source: 'd3',
          kind: 'document',
          external_id: 'X',
          title: 'x',
          url: 'javascript:alert(1)',
        })
      ).status,
    ).toBe(400);
    expect((await admin.put('/api/admin/settings', { integrations: { d3: { baseUrl: 'ftp://nope' } } })).status).toBe(
      400,
    );
  });

  it('reports wrong credentials clearly', async () => {
    await saveSettings({ integrations: { topdesk: { password: 'wrong' } } });
    const r = await admin.post('/api/admin/settings/test-integration', { source: 'topdesk' });
    expect(r.status).toBe(502);
    expect(r.body.error).toContain('credentials');
  });

  it('reads d.3 again at approval and keeps a frozen copy', async () => {
    const { one } = await import('../src/db.js');
    const { sha256 } = await import('../src/crypto.js');
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { config } = await import('../src/config.js');
    const pol = (
      await admin.post('/api/records/policies', {
        title: 'Restore policy',
        data: { version: '2', content: 'Restore monthly.' },
      })
    ).body;
    const src = (
      await admin.post(`/api/records/policies/${pol.id}/references`, {
        source: 'd3',
        kind: 'document',
        lookup: 'D000000456',
      })
    ).body;
    await admin.put(`/api/references/${src.id}/role`, { role: 'source' });
    const before = (await admin.get('/api/admin/settings')).body.documents;
    await admin.put('/api/admin/settings', { documents: { ...before, selfApproval: true, freezeSource: true } });
    await admin.post(`/api/records/policies/${pol.id}/document/submit`, {});
    const refused = await admin.post(`/api/records/policies/${pol.id}/document/approve`, { version: '2' });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain('version 1 in d.3, not 2');
    // Changed and submitted again while d.3 is read: what is approved must be what was read.
    const { updateRecord } = await import('../src/services/records.js');
    const { systemActor } = await import('../src/http.js');
    const d3doc = docs.D000000456;
    let changed = false;
    docs.D000000456 = new Proxy(d3doc, {
      get: (t, k) => {
        if (!changed) {
          changed = true;
          updateRecord(pol.id, { status: 'draft' }, systemActor, { decided: true });
          updateRecord(pol.id, { data: { content: 'Restore yearly.' } }, systemActor);
          updateRecord(pol.id, { status: 'review' }, systemActor, { decided: true });
        }
        return Reflect.get(t, k);
      },
    });
    const raced = await admin.post(`/api/records/policies/${pol.id}/document/approve`, {
      version: '2',
      override: 'Approved in spite of the version.',
    });
    docs.D000000456 = d3doc;
    expect(changed).toBe(true);
    expect(raced.status).toBe(409);
    expect(raced.body.error).toContain('changed while d.3 was read');
    docs.D000000456.state = 'Be';
    expect(
      (await admin.post(`/api/records/policies/${pol.id}/document/approve`, { version: '1' })).body.error,
    ).toContain('not released');
    const ok = await admin.post(`/api/records/policies/${pol.id}/document/approve`, {
      version: '2',
      override: 'd.3 is updated next week by the DMS team.',
    });
    docs.D000000456.state = 'Fr';
    expect(ok.status).toBe(200);
    const cur = ok.body.current;
    expect(cur.source).toMatchObject({
      document: 'D000000456',
      d3_version: '1',
      d3_state: 'Be',
      override: 'd.3 is updated next week by the DMS team.',
    });
    expect(cur.source.problems).toHaveLength(2);
    const att = one<{ id: string; sha256: string; filename: string }>(
      'SELECT id, sha256, filename FROM attachments WHERE id = ?',
      cur.attachment_id,
    )!;
    expect(att.filename).toContain('Restore');
    expect(att.sha256).toBe(cur.source.file_sha256);
    expect(sha256(fs.readFileSync(path.join(config.filesDir, att.id)))).toBe(att.sha256);
    expect(ok.body.decisions[0].statement.source.override).toBe('d.3 is updated next week by the DMS team.');
    // A newer version in d.3 starts a revision with its number.
    docs.D000000456.version = '3';
    const rev = await admin.post(`/api/records/policies/${pol.id}/document/revise`, { fromSource: true });
    expect(rev.body.working.version).toBe('3');
    expect(rev.body.current.version).toBe('2');
    docs.D000000456.version = '1';
    await admin.put('/api/admin/settings', { documents: before });
  });

  it('offers references through MCP', async () => {
    const token = (await admin.post('/api/me/tokens', { name: 'mcp' })).body.token;
    const call = async (name: string, args: object) => {
      const res = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      });
      return JSON.parse(JSON.parse(res.body).result.content[0].text);
    };
    const found = await call('search_external', { source: 'd3', kind: 'document', query: 'policy' });
    expect(found.items[0].external_id).toBe('D000000123');
    const rec = await call('get_record', { record: policy.ref });
    expect(rec.references[0].title).toBe('Information security policy v3');
    const added = await call('add_reference', {
      record: policy.ref,
      source: 'topdesk',
      kind: 'asset',
      external_id: ASSET,
      title: 'SRV-DC01',
    });
    expect(added.kind).toBe('asset');
    const source = await call('add_reference', {
      record: policy.ref,
      source: 'd3',
      kind: 'document',
      lookup: 'D000000789',
      policy_source: true,
    });
    expect(source).toMatchObject({ role: 'source', external_id: 'D000000789' });
    const control = (
      await admin.post('/api/records/controls', { title: 'Backups', data: { test_frequency: 'quarterly' } })
    ).body;
    // Dated by the document, which the evidence test above changed two days ago.
    const evidence = await call('record_evidence', { control: control.ref, result: 'pass', document: 'D000000456' });
    expect(evidence.data.collected_on).toBe(daysAgo(2));
  });
});
