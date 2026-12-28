import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, userWithRole, type Client } from './helpers.js';
import { JOBS, runJobs } from '../src/app.js';
import { one, run } from '../src/db.js';
import { refreshStaleRefs } from '../src/services/integrations.js';
import { forgetTenableLists } from '../src/services/tenable.js';

let app: FastifyInstance;
let admin: Client;
let stub: http.Server;
let base = '';

type Hit = { method: string; path: string; query: URLSearchParams; body: any };
const hits: Hit[] = [];
const KEYS_VM = 'accessKey=ak;secretKey=sk;',
  KEYS_SC = 'accesskey=ak; secretkey=sk;';
const WEB = '11111111-1111-4111-8111-111111111111';
const state = { down: 0, assetGone: false, pluginName: 'OpenSSH < 9.8 RCE (regreSSHion)' };

const PLUGINS = () => [
  { plugin_id: 57608, plugin_name: 'SMB Signing not required', severity: 2, vpr_score: 0, count: 4 },
  { plugin_id: 201194, plugin_name: state.pluginName, severity: 4, vpr_score: 8.4, count: 2 },
];

function handler(req: http.IncomingMessage, res: http.ServerResponse) {
  let raw = '';
  req.on('data', (c) => {
    raw += c;
  });
  req.on('end', () => {
    const url = new URL(req.url!, base),
      path = url.pathname,
      q = url.searchParams;
    const body = raw ? JSON.parse(raw) : null;
    hits.push({ method: req.method!, path, query: q, body });
    const json = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (state.down) return json(state.down, { error: 'not now' });
    if (![KEYS_VM, KEYS_SC].includes(String(req.headers['x-apikeys'] ?? req.headers['x-apikey'] ?? '')))
      return json(401, { error: 'Invalid credentials' });
    // Tenable Vulnerability Management
    if (path === '/session') return json(200, { username: 'svc@example.ch' });
    if (path === '/filters/workbenches/vulnerabilities')
      return json(200, {
        filters: [
          { name: 'host.id', operators: ['eq'] },
          { name: 'plugin.attributes.cve.raw', operators: ['eq', 'neq'] },
        ],
      });
    if (path === '/workbenches/vulnerabilities') {
      if (q.get('filter.0.filter') === 'plugin.attributes.cve.raw')
        return json(200, { vulnerabilities: q.get('filter.0.value') === 'CVE-2024-6387' ? [PLUGINS()[1]] : [] });
      return json(200, { vulnerabilities: PLUGINS() });
    }
    if (path === '/workbenches/assets')
      return json(200, {
        assets: [
          { id: WEB, fqdn: ['web01.corp.example'], ipv4: ['10.0.0.10'], operating_system: ['Ubuntu 24.04'] },
          { id: '22222222-2222-4222-8222-222222222222', netbios_name: ['DB01'], ipv4: ['10.0.0.20'] },
        ],
      });
    if (path === '/plugins/plugin/201194')
      return json(200, {
        id: 201194,
        name: state.pluginName,
        vpr: { score: 8.4 },
        attributes: [{ attribute_name: 'risk_factor', attribute_value: 'Critical' }],
      });
    if (path === '/plugins/plugin/999')
      return json(200, {
        id: 999,
        name: 'Found nowhere yet',
        attributes: [{ attribute_name: 'risk_factor', attribute_value: 'None' }],
      });
    if (path === `/assets/${WEB}` && !state.assetGone)
      return json(200, { id: WEB, fqdn: ['web01.corp.example'], ipv4: ['10.0.0.10'] });
    // Tenable Security Center
    if (path === '/rest/currentUser')
      return json(200, { response: { username: 'stellwerk', role: { name: 'Auditor' } }, error_code: 0 });
    if (path === '/rest/plugin/201194')
      return json(200, {
        response: { id: '201194', name: state.pluginName, riskFactor: 'High', vprScore: '8.4' },
        error_code: 0,
      });
    if (path === '/rest/plugin/1') return json(200, { response: '', error_code: 146, error_msg: 'No such plugin' });
    if (path === '/rest/analysis') {
      const f = body.query.filters[0];
      const results =
        body.query.tool === 'sumid'
          ? [{ pluginID: '201194', name: state.pluginName, severity: { id: '3', name: 'High' }, vprScore: '8.4' }]
          : ['1', '2'].map((id) => ({
              ip: '10.1.0.1',
              dnsName: 'jump01.corp.example',
              repository: { id, name: `Repo ${id}` },
            }));
      return json(200, { error_code: 0, response: { results: f.value === 'nothing' ? [] : results } });
    }
    return json(404, { error: 'not found' });
  });
}

const connect = (tenable: object) => admin.put('/api/admin/settings', { integrations: { tenable } });
const search = async (kind: string, q: string) =>
  admin.get(`/api/integrations/tenable/search?kind=${kind}&q=${encodeURIComponent(q)}`);
const create = async (module: string, body: object) => (await admin.post(`/api/records/${module}`, body)).body;
const refer = (module: string, id: string, body: object) =>
  admin.post(`/api/records/${module}/${id}/references`, { source: 'tenable', ...body });
const count = (sql: string) => one<{ n: number }>(sql)!.n;

beforeAll(async () => {
  ({ app, admin } = await setup());
  stub = http.createServer(handler);
  await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
});
beforeEach(() => {
  hits.length = 0;
  Object.assign(state, { down: 0, assetGone: false, pluginName: 'OpenSSH < 9.8 RCE (regreSSHion)' });
  forgetTenableLists();
});
afterAll(async () => {
  await app.close();
  await new Promise((r) => stub.close(r));
});

describe('the connection', () => {
  it('keeps the keys secret, sends them only to their address, and says whose they are', async () => {
    expect((await search('vulnerability', 'openssh')).status).toBe(409);
    await connect({ enabled: true, product: 'vm', baseUrl: `${base}/`, accessKey: 'ak', secretKey: 'sk' });
    expect((await admin.get('/api/admin/settings')).body.settings.integrations.tenable).toEqual({
      enabled: true,
      product: 'vm',
      baseUrl: base,
      accessKey: '********',
      secretKey: '********',
    });
    expect((await admin.post('/api/admin/settings/test-integration', { source: 'tenable' })).body.message).toContain(
      'svc@example.ch',
    );
    // A new address needs the keys entered again.
    await connect({ baseUrl: 'https://cloud.tenable.example', accessKey: '********', secretKey: '********' });
    expect((await admin.get('/api/admin/settings')).body.settings.integrations.tenable.accessKey).toBe('');
    await connect({ baseUrl: base, accessKey: 'wrong', secretKey: 'wrong' });
    const bad = await admin.post('/api/admin/settings/test-integration', { source: 'tenable' });
    expect(bad.status).toBe(502);
    expect(bad.body.error).toContain('rejected the keys (401)');
    await connect({ accessKey: 'ak', secretKey: 'sk' });
  });

  it('imports nothing: no job reads findings, and there is no way to start one', async () => {
    const before = count('SELECT COUNT(*) AS n FROM records');
    expect(JOBS.map(([name]) => name)).not.toContain('Tenable');
    await runJobs(
      JOBS.filter(([name]) => ['references', 'vulnerabilities'].includes(name)),
      () => undefined,
    );
    expect(hits).toEqual([]);
    expect((await admin.post('/api/admin/tenable/import', {})).status).toBe(404);
    expect(count('SELECT COUNT(*) AS n FROM records')).toBe(before);
    expect(count('SELECT COUNT(*) AS n FROM vuln_findings')).toBe(0);
  });
});

describe('Tenable Vulnerability Management', () => {
  it('finds vulnerabilities by name in any case, CVE and plugin ID', async () => {
    const byName = (await search('vulnerability', 'openssh rce')).body.items;
    expect(byName).toEqual([
      {
        source: 'tenable',
        kind: 'vulnerability',
        external_id: '201194',
        title: 'OpenSSH < 9.8 RCE (regreSSHion)',
        url: 'https://www.tenable.com/plugins/nessus/201194',
        meta: { plugin: '201194', severity: 'critical', vpr: '8.4' },
      },
    ]);
    await search('vulnerability', 'smb');
    expect(hits.filter((h) => h.path === '/workbenches/vulnerabilities')).toHaveLength(1);
    expect((await search('vulnerability', 'cve-2024-6387')).body.items.map((i: any) => i.external_id)).toEqual([
      '201194',
    ]);
    expect((await search('vulnerability', 'CVE-2020-0001')).body.items).toEqual([]);
    // Known to Tenable, but on no host.
    expect((await search('vulnerability', '999')).body.items).toMatchObject([
      { external_id: '999', meta: { severity: 'info' } },
    ]);
  });

  it('links one to a vulnerability made by hand and leaves the record as it is', async () => {
    const v = await create('vulnerabilities', { title: 'SSH on the jump hosts', data: { severity: 'low' } });
    const added = await refer('vulnerabilities', v.id, {
      kind: 'vulnerability',
      lookup: 'https://www.tenable.com/plugins/nessus/201194',
    });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ external_id: '201194', meta: { severity: 'critical' } });
    expect((await refer('vulnerabilities', v.id, { kind: 'vulnerability', lookup: '201194' })).status).toBe(409);
    expect((await refer('vulnerabilities', v.id, { kind: 'vulnerability', lookup: '404404' })).status).toBe(404);
    expect((await refer('vulnerabilities', v.id, { kind: 'vulnerability', lookup: 'openssh' })).status).toBe(400);
    const after = (await admin.get(`/api/records/vulnerabilities/${v.id}`)).body;
    expect(after).toMatchObject({ title: 'SSH on the jump hosts', status: 'open' });
    expect(after.data.severity).toBe('low');
    expect(after.data.plugin_id ?? null).toBeNull();
    expect(after.references).toHaveLength(1);
    expect(count('SELECT COUNT(*) AS n FROM vuln_findings')).toBe(0);
    const auditor = await userWithRole(app, admin, 'Auditor');
    expect((await auditor.client.get('/api/integrations/tenable/search?kind=vulnerability&q=openssh')).status).toBe(
      403,
    );
  });

  it('finds and links assets, follows changes, and marks what is gone', async () => {
    expect((await search('asset', 'WEB01')).body.items).toMatchObject([
      { external_id: WEB, title: 'web01.corp.example', meta: { ip: '10.0.0.10', os: 'Ubuntu 24.04' } },
    ]);
    expect((await search('asset', '10.0.0.')).body.items).toHaveLength(2);
    const a = await create('assets', { title: 'Web server', data: { type: 'hardware' } });
    expect((await refer('assets', a.id, { kind: 'asset', lookup: 'web01.corp.example' })).body.external_id).toBe(WEB);
    const v = await create('vulnerabilities', { title: 'Renamed there', data: { severity: 'high' } });
    await refer('vulnerabilities', v.id, { kind: 'vulnerability', lookup: '201194' });
    const old = () => run("UPDATE external_refs SET checked_at = '2026-01-01T00:00:00.000Z', tried_at = NULL");
    const ref = (id: string) => one<any>('SELECT title, gone_at, tried_at FROM external_refs WHERE record_id = ?', id);

    // Not reachable, or asked to slow down: nothing is marked as gone.
    old();
    state.down = 429;
    await refreshStaleRefs();
    expect(ref(a.id)).toMatchObject({ gone_at: null });
    expect(ref(a.id).tried_at).toBeTruthy();

    old();
    state.down = 0;
    state.assetGone = true;
    state.pluginName = 'OpenSSH RCE';
    await refreshStaleRefs();
    expect(ref(a.id)).toMatchObject({ title: 'web01.corp.example' });
    expect(ref(a.id).gone_at).toBeTruthy();
    expect(ref(v.id)).toMatchObject({ title: 'OpenSSH RCE', gone_at: null });
    expect((await admin.get(`/api/records/vulnerabilities/${v.id}`)).body.title).toBe('Renamed there');
  });
});

describe('Tenable Security Center', () => {
  it('finds and links vulnerabilities and assets', async () => {
    await connect({ product: 'sc', baseUrl: base, accessKey: 'ak', secretKey: 'sk' });
    expect((await admin.post('/api/admin/settings/test-integration', { source: 'tenable' })).body.message).toContain(
      'stellwerk (Auditor)',
    );
    hits.length = 0;
    expect((await search('vulnerability', 'openssh')).body.items).toMatchObject([
      { external_id: '201194', meta: { severity: 'high', vpr: '8.4' } },
    ]);
    await search('vulnerability', 'cve-2024-6387');
    await search('asset', '10.1.0.1');
    await search('asset', 'jump01.corp.example');
    expect(
      hits.map((h) => [h.body.query.tool, h.body.query.filters[0].filterName, h.body.query.filters[0].value]),
    ).toEqual([
      ['sumid', 'pluginName', 'openssh'],
      ['sumid', 'cveID', 'CVE-2024-6387'],
      ['sumip', 'ip', '10.1.0.1'],
      ['sumip', 'dnsName', 'jump01.corp.example'],
    ]);
    // The same address in two repositories is two hosts.
    expect((await search('asset', '10.1.0.1')).body.items.map((i: any) => i.external_id)).toEqual([
      '1/10.1.0.1',
      '2/10.1.0.1',
    ]);
    const a = await create('assets', { title: 'Jump host', data: { type: 'hardware' } });
    expect((await refer('assets', a.id, { kind: 'asset', lookup: '2/10.1.0.1' })).body).toMatchObject({
      external_id: '2/10.1.0.1',
      title: 'jump01.corp.example',
    });
    const v = await create('vulnerabilities', { title: 'SSH', data: { severity: 'high' } });
    expect((await refer('vulnerabilities', v.id, { kind: 'vulnerability', lookup: '201194' })).status).toBe(201);
    expect((await refer('vulnerabilities', v.id, { kind: 'vulnerability', lookup: '1' })).body.error).toContain(
      'No such plugin',
    );
  });
});
