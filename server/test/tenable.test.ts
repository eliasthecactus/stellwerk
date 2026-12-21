import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, type Client } from './helpers.js';
import { all, one, run } from '../src/db.js';
import { setTenableClock, tenableIdle, tenableTick } from '../src/services/tenable.js';

let app: FastifyInstance;
let admin: Client;
let stub: http.Server;
let base = '';

type Hit = { method: string; path: string; body: any; auth: string };
const hits: Hit[] = [];
/** What the stand-in answers next, per product. */
const vm = { exports: [] as any[][][], tooMany: 0, status: [] as string[] };
const sc = { cumulative: [] as any[][], patched: [] as any[][], total: 0 };
const KEYS_VM = 'accessKey=ak;secretKey=sk;';
const KEYS_SC = 'accesskey=ak; secretkey=sk;';

function handler(req: http.IncomingMessage, res: http.ServerResponse) {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const url = new URL(req.url!, base);
    const body = raw ? JSON.parse(raw) : null;
    const auth = String(req.headers['x-apikeys'] ?? req.headers['x-apikey'] ?? '');
    hits.push({ method: req.method!, path: url.pathname, body, auth });
    const json = (status: number, data: unknown, extra: Record<string, string> = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...extra }); res.end(JSON.stringify(data)); };
    if (auth !== KEYS_VM && auth !== KEYS_SC) return json(401, { error: 'Invalid credentials' });
    // Tenable Vulnerability Management
    if (url.pathname === '/session') return json(200, { username: 'svc-stellwerk@example.ch', email: 'svc-stellwerk@example.ch' });
    if (url.pathname === '/vulns/export' && req.method === 'POST') {
      if (vm.tooMany > 0) { vm.tooMany--; return json(429, { error: 'slow down' }, { 'retry-after': '7' }); }
      return json(200, { export_uuid: 'a1b2c3d4-0000-4000-8000-000000000001' });
    }
    const m = /^\/vulns\/export\/[\w-]+\/(status|chunks\/(\d+))$/.exec(url.pathname);
    if (m && m[1] === 'status') {
      const chunks = vm.exports[0] ?? [];
      const step = vm.status.shift() ?? 'FINISHED';
      const available = step === 'FINISHED' ? chunks.map((_, n) => n + 1) : [1];
      return json(200, { status: step, chunks_available: available, total_chunks: chunks.length, chunks_failed: [] });
    }
    if (m && m[2]) {
      const chunks = vm.exports[0] ?? [];
      const n = Number(m[2]);
      if (n === chunks.length) vm.exports.shift();
      return json(200, chunks[n - 1] ?? []);
    }
    // Tenable Security Center
    if (url.pathname === '/rest/currentUser') return json(200, { type: 'regular', response: { username: 'stellwerk-reader', role: { name: 'Auditor' } }, error_code: 0, error_msg: '' });
    if (url.pathname === '/rest/analysis') {
      const pages = body.sourceType === 'patched' ? sc.patched : sc.cumulative;
      const page = pages[body.query.startOffset / 1000] ?? [];
      return json(200, { type: 'regular', response: { totalRecords: String(body.sourceType === 'patched' ? pages.flat().length : sc.total), returnedRecords: page.length, results: page }, error_code: 0, error_msg: '' });
    }
    return json(404, { error: 'not found' });
  });
}

const settle = async () => { await tenableIdle(); await new Promise((r) => setTimeout(r, 30)); };
const runImport = async (body: object = {}) => {
  const r = await admin.post('/api/admin/tenable/import', body);
  expect(r.status, JSON.stringify(r.body)).toBe(202);
  await settle();
  return (await admin.get('/api/admin/tenable/imports')).body.items.find((i: any) => i.id === r.body.id);
};
const byPlugin = (plugin: string, source = 'tenable_vm') => one<any>(
  "SELECT id, ref, status, data FROM records WHERE module = 'vulnerabilities' AND deleted_at IS NULL AND json_extract(data, '$.source') = ? AND CAST(json_extract(data, '$.plugin_id') AS TEXT) = ?", source, plugin);
const dataOf = (r: any) => JSON.parse(r.data);

const vuln = (o: { asset: string; host?: string; ip: string; plugin: number; name: string; severity: string; cve?: string[]; state?: string; port?: number; vpr?: number; fixed?: string }) => ({
  asset: { uuid: o.asset, fqdn: o.host, hostname: o.host?.split('.')[0], ipv4: o.ip },
  plugin: { id: o.plugin, name: o.name, synopsis: `Synopsis of ${o.name}.`, description: `Description of ${o.name}.`, solution: 'Upgrade.', cve: o.cve ?? [], cvss3_base_score: 9.8, cvss3_vector: { raw: 'AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }, vpr: o.vpr ? { score: o.vpr } : undefined },
  port: { port: o.port ?? 443, protocol: 'TCP' }, severity: o.severity, state: o.state ?? 'OPEN',
  first_found: '2026-11-20T08:00:00.000Z', last_found: '2026-12-20T08:00:00.000Z', last_fixed: o.fixed, output: `Seen on ${o.host ?? o.ip}`,
});
const UUID_WEB = '11111111-1111-4111-8111-111111111111', UUID_DB = '22222222-2222-4222-8222-222222222222', UUID_X = '33333333-3333-4333-8333-333333333333';

beforeAll(async () => {
  ({ app, admin } = await setup());
  stub = http.createServer(handler);
  await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
  setTenableClock({ now: () => Date.now(), sleep: async () => undefined });
});
afterAll(async () => { setTenableClock(null); await app.close(); await new Promise((r) => stub.close(r)); });

describe('the connection', () => {
  it('keeps the keys secret, sends them only to their address, and says whose they are', async () => {
    expect((await admin.post('/api/admin/tenable/import', {})).status).toBe(409);
    await admin.put('/api/admin/settings', { integrations: { tenable: { enabled: true, product: 'vm', baseUrl: `${base}/`, accessKey: 'ak', secretKey: 'sk', schedule: 'manual' } } });
    const s = (await admin.get('/api/admin/settings')).body.settings.integrations.tenable;
    expect(s).toMatchObject({ baseUrl: base, accessKey: '********', secretKey: '********', minSeverity: 'medium', recordThreshold: 'high' });
    const test = await admin.post('/api/admin/settings/test-integration', { source: 'tenable' });
    expect(test.status).toBe(200);
    expect(test.body.message).toContain('svc-stellwerk@example.ch');
    // A new address needs the keys entered again.
    await admin.put('/api/admin/settings', { integrations: { tenable: { baseUrl: 'https://cloud.tenable.example', accessKey: '********', secretKey: '********' } } });
    expect((await admin.get('/api/admin/settings')).body.settings.integrations.tenable.accessKey).toBe('');
    expect((await admin.put('/api/admin/settings', { integrations: { tenable: { minSeverity: 'high', recordThreshold: 'medium' } } })).status).toBe(400);
    // Wrong keys give a clear message.
    await admin.put('/api/admin/settings', { integrations: { tenable: { baseUrl: base, accessKey: 'wrong', secretKey: 'wrong' } } });
    const bad = await admin.post('/api/admin/settings/test-integration', { source: 'tenable' });
    expect(bad.status).toBe(502);
    expect(bad.body.error).toContain('rejected the keys (401)');
    const failed = await runImport();
    expect(failed).toMatchObject({ status: 'failed', source: 'tenable_vm' });
    expect(failed.error).toContain('rejected the keys');
    await admin.put('/api/admin/settings', { integrations: { tenable: { accessKey: 'ak', secretKey: 'sk' } } });
  });
});

describe('Tenable Vulnerability Management', () => {
  it('imports the open findings: one record per plugin from the threshold up, the rest as findings', async () => {
    const web = (await admin.post('/api/records/assets', { title: 'Web shop', data: { type: 'application', hostnames: 'web01.corp.example', internet_facing: true } })).body;
    // A known exploited CVE gets a record whatever its severity.
    run("INSERT INTO cve_catalog (cve, kev, kev_name) VALUES ('CVE-2023-4966', 1, 'Citrix Bleed')");
    vm.tooMany = 1;
    vm.status = ['PROCESSING', 'FINISHED'];
    vm.exports = [[
      [vuln({ asset: UUID_WEB, host: 'web01.corp.example', ip: '10.0.0.5', plugin: 1001, name: 'Apache httpd < 2.4.62', severity: 'critical', cve: ['CVE-2024-38476'], vpr: 8.4 }),
        vuln({ asset: UUID_X, ip: '10.0.0.99', plugin: 1001, name: 'Apache httpd < 2.4.62', severity: 'critical', cve: ['CVE-2024-38476'], vpr: 8.4 }),
        vuln({ asset: UUID_DB, host: 'db01.corp.example', ip: '10.0.0.6', plugin: 2002, name: 'SSL certificate expired', severity: 'medium' })],
      [vuln({ asset: UUID_DB, host: 'db01.corp.example', ip: '10.0.0.6', plugin: 3003, name: 'Citrix NetScaler information disclosure', severity: 'medium', cve: ['CVE-2023-4966'] }),
        vuln({ asset: UUID_DB, host: 'db01.corp.example', ip: '10.0.0.6', plugin: 9999, name: 'Nessus scan information', severity: 'info' })],
    ]];
    hits.length = 0;
    const r = await runImport();
    expect(r.status, r.error).toBe('done');
    expect(r.counts).toMatchObject({ findings: 4, findings_new: 4, records_created: 2, without_record: 1, hosts_unmapped: 2 });
    // The export asks for open findings from the lowest severity up, and waited once when Tenable said so.
    const exports = hits.filter((h) => h.path === '/vulns/export');
    expect(exports).toHaveLength(2);
    expect(exports[1].body.filters).toEqual({ severity: ['medium', 'high', 'critical'], state: ['OPEN', 'REOPENED'] });
    // Read only: nothing but reading calls.
    expect(hits.every((h) => h.method === 'GET' || ['/vulns/export'].includes(h.path))).toBe(true);
    const apache = byPlugin('1001');
    expect(apache.status).toBe('open');
    expect(dataOf(apache)).toMatchObject({ severity: 'critical', vpr: 8.4, cvss_score: 9.8, cvss_vector: 'AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', affected_count: 2, first_seen: '2026-11-20' });
    expect(dataOf(apache).description).toContain('Synopsis of Apache');
    // The internet-facing asset halves the 15 days.
    expect(dataOf(apache).due_date).toBe('2026-11-28');
    expect(one('SELECT 1 FROM links WHERE (a_id = ? AND b_id = ?) OR (a_id = ? AND b_id = ?)', apache.id, web.id, web.id, apache.id)).toBeTruthy();
    expect(byPlugin('3003')).toBeTruthy();
    expect(byPlugin('2002')).toBeUndefined();
    expect(one<any>("SELECT record_id FROM vuln_findings WHERE plugin_id = '2002'").record_id).toBeNull();
    // One audit entry with counts, not hosts.
    const entry = one<any>("SELECT details FROM audit_log WHERE action = 'vulnerability.imported' ORDER BY rowid DESC LIMIT 1");
    expect(JSON.parse(entry.details)).toMatchObject({ source: 'tenable_vm', delta: false, records_created: 2 });
    expect(entry.details).not.toContain('10.0.0');
  });

  it('maps a host through a referenced Tenable asset', async () => {
    const x = (await admin.post('/api/records/assets', { title: 'Old appliance', data: { type: 'hardware' } })).body;
    const found = (await admin.get('/api/integrations/tenable/search?kind=asset&q=10.0.0.99')).body.items;
    expect(found.map((i: any) => i.external_id)).toEqual([UUID_X]);
    const ref = await admin.post(`/api/records/assets/${x.id}/references`, { source: 'tenable', kind: 'asset', lookup: UUID_X });
    expect(ref.status, JSON.stringify(ref.body)).toBe(201);
    await admin.patch(`/api/records/assets/${x.id}`, { data: { location: 'Basement' } });
    await admin.patch(`/api/records/assets/${x.id}`, { status: 'active' });
    run("UPDATE vuln_findings SET asset_record_id = NULL WHERE external_asset = ?", UUID_X);
    // The next run maps it.
    vm.exports = [[[]]];
    await runImport();
    expect(one<any>('SELECT asset_record_id FROM vuln_findings WHERE external_asset = ?', UUID_X).asset_record_id).toBe(x.id);
  });

  it('reads only what changed: fixed closes, a host coming back reopens', async () => {
    const before = (await admin.get('/api/admin/tenable/imports')).body.items.find((i: any) => i.status === 'done');
    vm.exports = [[[
      vuln({ asset: UUID_WEB, host: 'web01.corp.example', ip: '10.0.0.5', plugin: 1001, name: 'Apache httpd < 2.4.62', severity: 'critical', state: 'FIXED', fixed: '2026-12-10T09:00:00.000Z' }),
      vuln({ asset: UUID_X, ip: '10.0.0.99', plugin: 1001, name: 'Apache httpd < 2.4.62', severity: 'critical', state: 'FIXED', fixed: '2026-12-12T09:00:00.000Z' }),
      vuln({ asset: UUID_WEB, host: 'web01.corp.example', ip: '10.0.0.5', plugin: 4004, name: 'Old fixed thing', severity: 'high', state: 'FIXED', fixed: '2026-12-01T09:00:00.000Z' }),
    ]]];
    hits.length = 0;
    const r = await runImport();
    expect(r.counts).toMatchObject({ findings_fixed: 2, findings_new: 0 });
    expect(hits.find((h) => h.path === '/vulns/export')!.body.filters).toEqual({ severity: ['medium', 'high', 'critical'], since: Math.floor(Date.parse(before.cursor) / 1000), state: ['OPEN', 'REOPENED', 'FIXED'] });
    let apache = byPlugin('1001');
    expect(apache.status).toBe('fixed');
    expect(dataOf(apache).fixed_on).toBe('2026-12-12');
    expect(byPlugin('4004')).toBeUndefined();
    vm.exports = [[[vuln({ asset: UUID_WEB, host: 'web01.corp.example', ip: '10.0.0.5', plugin: 1001, name: 'Apache httpd < 2.4.62', severity: 'critical', state: 'REOPENED', vpr: 9.1 })]]];
    expect((await runImport()).counts).toMatchObject({ findings_reopened: 1, records_updated: 1 });
    apache = byPlugin('1001');
    expect(apache.status).toBe('reopened');
    expect(dataOf(apache)).toMatchObject({ fixed_on: null, vpr: 9.1, affected_count: 1 });
  });

  it('gives a plugin its record when the threshold is lowered and everything is read again', async () => {
    await admin.put('/api/admin/settings', { integrations: { tenable: { recordThreshold: 'medium' } } });
    vm.exports = [[[vuln({ asset: UUID_DB, host: 'db01.corp.example', ip: '10.0.0.6', plugin: 2002, name: 'SSL certificate expired', severity: 'medium' })]]];
    hits.length = 0;
    const r = await runImport({ full: true });
    expect(hits.find((h) => h.path === '/vulns/export')!.body.filters.since).toBeUndefined();
    expect(r.counts.records_created).toBe(1);
    const ssl = byPlugin('2002');
    expect(one<any>("SELECT record_id FROM vuln_findings WHERE plugin_id = '2002'").record_id).toBe(ssl.id);
    expect(dataOf(ssl).affected_count).toBe(1);
  });

  it('runs one import at a time and on its schedule', async () => {
    vm.status = Array(40).fill('PROCESSING');
    vm.exports = [[[]]];
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    setTenableClock({ now: () => Date.now(), sleep: () => gate });
    expect((await admin.post('/api/admin/tenable/import', {})).status).toBe(202);
    expect((await admin.post('/api/admin/tenable/import', {})).status).toBe(409);
    expect((await admin.get('/api/admin/tenable/imports')).body.running).toBe(true);
    vm.status = [];
    setTenableClock({ now: () => Date.now(), sleep: async () => undefined });
    release();
    await settle();
    // Hourly: nothing is due right after a run, an hour later one is.
    await admin.put('/api/admin/settings', { integrations: { tenable: { schedule: 'hourly' } } });
    const n = all('SELECT id FROM vuln_imports').length;
    vm.exports = [[[]]];
    tenableTick();
    await settle();
    expect(all('SELECT id FROM vuln_imports')).toHaveLength(n);
    setTenableClock({ now: () => Date.now() + 3_600_000, sleep: async () => undefined });
    tenableTick();
    await settle();
    expect(all('SELECT id FROM vuln_imports')).toHaveLength(n + 1);
    expect(one<any>('SELECT actor FROM vuln_imports ORDER BY started_at DESC LIMIT 1').actor).toBe('Tenable import');
    setTenableClock({ now: () => Date.now(), sleep: async () => undefined });
    await admin.put('/api/admin/settings', { integrations: { tenable: { schedule: 'manual' } } });
  });
});

describe('Tenable Security Center', () => {
  const sv = (o: { plugin: string; name: string; severity: number; ip: string; host?: string; cve?: string; seen?: string; mitigated?: string; uuid?: string }) => ({
    pluginID: o.plugin, pluginName: o.name, severity: { id: String(o.severity), name: 'x' }, ip: o.ip, dnsName: o.host ?? '', netbiosName: '', port: '22', protocol: 'TCP',
    cve: o.cve ?? '', cvssV3BaseScore: '8.1', cvssV3Vector: 'AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:H', vprScore: '7.4', firstSeen: '1765000000', lastSeen: o.seen ?? '1766000000',
    lastMitigated: o.mitigated ?? '', hasBeenMitigated: '0', pluginText: '<plugin_output>OpenSSH 9.6 found</plugin_output>', synopsis: 'Remote code execution.', description: 'Race condition.', solution: 'Upgrade OpenSSH.',
    hostUUID: o.uuid ?? '',
  });

  it('pages through the cumulative findings, and the patched ones close what is open', async () => {
    await admin.put('/api/admin/settings', { integrations: { tenable: { product: 'sc', baseUrl: base, accessKey: 'ak', secretKey: 'sk', recordThreshold: 'high' } } });
    const test = await admin.post('/api/admin/settings/test-integration', { source: 'tenable' });
    expect(test.body.message).toBe('Connected to Tenable Security Center as stellwerk-reader (Auditor).');
    sc.total = 1500;
    sc.cumulative = [
      [sv({ plugin: '201194', name: 'OpenSSH < 9.8 RCE (regreSSHion)', severity: 3, ip: '10.1.0.1', host: 'jump01.corp.example', cve: 'CVE-2024-6387' })],
      [sv({ plugin: '201194', name: 'OpenSSH < 9.8 RCE (regreSSHion)', severity: 3, ip: '10.1.0.2', cve: 'CVE-2024-6387' })],
    ];
    hits.length = 0;
    const r = await runImport();
    expect(r).toMatchObject({ status: 'done', source: 'tenable_sc' });
    const calls = hits.filter((h) => h.path === '/rest/analysis');
    expect(calls.map((h) => [h.body.sourceType, h.body.query.startOffset])).toEqual([['cumulative', 0], ['cumulative', 1000]]);
    expect(calls[0].body.query).toMatchObject({ tool: 'vulndetails', filters: [{ filterName: 'severity', value: '2,3,4' }, { filterName: 'lastSeen', value: '0:30' }] });
    expect(calls[0].auth).toBe(KEYS_SC);
    const ssh = byPlugin('201194', 'tenable_sc');
    expect(dataOf(ssh)).toMatchObject({ severity: 'high', cves: 'CVE-2024-6387', vpr: 7.4, affected_count: 2 });
    expect(one<any>("SELECT output FROM vuln_findings WHERE ip = '10.1.0.1'").output).toBe('OpenSSH 9.6 found');

    sc.total = 0;
    sc.cumulative = [];
    sc.patched = [[
      sv({ plugin: '201194', name: 'OpenSSH < 9.8 RCE (regreSSHion)', severity: 3, ip: '10.1.0.1', host: 'jump01.corp.example', cve: 'CVE-2024-6387', mitigated: '1766100000' }),
      sv({ plugin: '201194', name: 'OpenSSH < 9.8 RCE (regreSSHion)', severity: 3, ip: '10.1.0.2', cve: 'CVE-2024-6387', mitigated: '1766200000' }),
    ]];
    hits.length = 0;
    const d = await runImport();
    expect(d.counts.findings_fixed).toBe(2);
    expect(hits.filter((h) => h.path === '/rest/analysis').map((h) => [h.body.sourceType, h.body.query.filters[1].filterName, h.body.query.filters[1].value]))
      .toEqual([['cumulative', 'lastSeen', '0:2'], ['patched', 'lastMitigated', '0:2']]);
    const fixed = byPlugin('201194', 'tenable_sc');
    expect(fixed.status).toBe('fixed');
    expect(dataOf(fixed).fixed_on).toBe(new Date(1766200000 * 1000).toISOString().slice(0, 10));
  });

  it('shows up in the gap check when no import went through for three days', async () => {
    const codes = async () => ((await admin.get('/api/checks')).body.system as any[]).map((f) => f.code);
    expect(await codes()).not.toContain('isms.tenable_stale');
    run("UPDATE vuln_imports SET finished_at = '2026-01-01T00:00:00.000Z' WHERE status = 'done'");
    expect(await codes()).toContain('isms.tenable_stale');
  });
});
