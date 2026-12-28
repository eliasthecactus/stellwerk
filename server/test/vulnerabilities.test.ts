import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, userWithRole, type Client } from './helpers.js';
import { all, one, run } from '../src/db.js';
import { lookupCve, setFeedClock, setFeedEndpoints } from '../src/services/cve.js';
import { vulnerabilityHousekeeping } from '../src/services/vulnerabilities.js';
import { Ctx, metric } from '../src/services/reportData.js';

let app: FastifyInstance;
let admin: Client;
let mock: http.Server;
let base = '';
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const addDays = (d: string, n: number) =>
  new Date(Date.parse(d + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);

/** Every request to the public sources, with the time of the (fake) clock when the NVD was asked. */
const hits: { path: string; query: string; apiKey?: string; at: number }[] = [];
let fakeNow = 0;
const nvdItem = (id: string, score = 9.8) => ({
  cve: {
    id,
    published: '2024-04-12T08:15:00.000',
    lastModified: '2024-05-01T00:00:00.000',
    descriptions: [
      { lang: 'en', value: `Description of ${id}.` },
      { lang: 'es', value: 'Descripción.' },
    ],
    metrics: {
      cvssMetricV31: [
        { type: 'Secondary', cvssData: { baseScore: 5, vectorString: 'x', version: '3.1' } },
        {
          type: 'Primary',
          cvssData: { baseScore: score, vectorString: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', version: '3.1' },
        },
      ],
    },
    weaknesses: [
      {
        description: [
          { lang: 'en', value: 'CWE-77' },
          { lang: 'en', value: 'NVD-CWE-Other' },
        ],
      },
    ],
    references: [{ url: 'https://vendor.example/advisory', tags: ['Vendor Advisory'] }, { url: 'javascript:alert(1)' }],
  },
});

function handler(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url!, base);
  const json = (status: number, data: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  hits.push({ path: url.pathname, query: url.search, apiKey: req.headers.apikey as string | undefined, at: fakeNow });
  if (url.pathname === '/nvd') {
    const id = url.searchParams.get('cveId');
    if (id === 'CVE-2099-0001') return json(200, { totalResults: 0, vulnerabilities: [] });
    if (id) return json(200, { totalResults: 1, vulnerabilities: [nvdItem(id)] });
    return json(200, {
      totalResults: 57,
      vulnerabilities: [nvdItem('CVE-2024-3400', 10), nvdItem('CVE-2023-1111', 6.5)],
    });
  }
  if (url.pathname === '/kev.json')
    return json(200, {
      vulnerabilities: [
        {
          cveID: 'CVE-2024-3400',
          vulnerabilityName: 'PAN-OS Command Injection',
          dateAdded: '2024-04-12',
          dueDate: '2024-04-19',
          knownRansomwareCampaignUse: 'Unknown',
        },
      ],
    });
  if (url.pathname === '/epss') {
    const cves = (url.searchParams.get('cve') ?? '').split(',');
    return json(200, {
      data: cves
        .filter((cve) => !cve.startsWith('CVE-2099'))
        .map((cve) => ({ cve, epss: cve === 'CVE-2024-3400' ? '0.94' : '0.01', percentile: '0.99', date: day(0) })),
    });
  }
  return json(404, {});
}

beforeAll(async () => {
  ({ app, admin } = await setup());
  mock = http.createServer(handler);
  await new Promise<void>((r) => mock.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`;
  setFeedEndpoints({ nvd: `${base}/nvd`, kev: `${base}/kev.json`, epss: `${base}/epss` });
});
afterAll(async () => {
  setFeedEndpoints(null);
  setFeedClock(null);
  await app.close();
  await new Promise((r) => mock.close(r));
});

const create = async (module: string, body: object) => {
  const r = await admin.post(`/api/records/${module}`, body);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
};
const get = async (id: string) => (await admin.get(`/api/records/vulnerabilities/${id}`)).body;
const codes = async (id: string) =>
  ((await admin.get(`/api/records/vulnerabilities/${id}/check`)).body as any[]).map((f) => f.code);

describe('deadlines', () => {
  it('follow severity, known exploitation and assets reachable from the internet', async () => {
    const v = await create('vulnerabilities', {
      title: 'Weak cipher',
      data: { severity: 'critical', first_seen: day(-2) },
    });
    expect((await get(v.id)).data.due_date).toBe(addDays(day(-2), 15));
    const host = await create('assets', {
      title: 'Edge router',
      data: { type: 'infrastructure', internet_facing: true },
    });
    await admin.post('/api/links', { a: v.id, b: host.id, relation: 'affects' });
    expect((await get(v.id)).data.due_date).toBe(addDays(day(-2), 8)); // 15 × 0.5, rounded up
    // A date set by hand only counts when it is earlier.
    await admin.patch(`/api/records/vulnerabilities/${v.id}`, { data: { due_date_set: day(30) } });
    expect((await get(v.id)).data.due_date).toBe(addDays(day(-2), 8));
    await admin.patch(`/api/records/vulnerabilities/${v.id}`, { data: { due_date_set: day(1) } });
    expect((await get(v.id)).data.due_date).toBe(day(1));
    // Severity is read again on change; the computed field cannot be written.
    await admin.patch(`/api/records/vulnerabilities/${v.id}`, {
      data: { severity: 'low', due_date_set: null, due_date: '2000-01-01' },
    });
    expect((await get(v.id)).data.due_date).toBe(addDays(day(-2), 90));
  });

  it('are counted from the record when the settings say so', async () => {
    await admin.put('/api/admin/settings', { vulnerabilities: { sla: { from: 'record_created', high: 10 } } });
    const v = await create('vulnerabilities', {
      title: 'Old finding',
      data: { severity: 'high', first_seen: day(-100) },
    });
    expect((await get(v.id)).data.due_date).toBe(day(10));
    expect((await admin.put('/api/admin/settings', { vulnerabilities: { sla: { high: 0 } } })).status).toBe(400);
    expect(
      (await admin.put('/api/admin/settings', { vulnerabilities: { sla: { internetFacingFactor: 2 } } })).status,
    ).toBe(400);
    await admin.put('/api/admin/settings', { vulnerabilities: { sla: { from: 'first_seen', high: 30 } } });
  });

  it('rejects what is not a CVE ID', async () => {
    expect(
      (
        await admin.post('/api/records/vulnerabilities', {
          title: 'x',
          data: { severity: 'low', cves: 'CVE-2024-3400, 2024-1' },
        })
      ).status,
    ).toBe(400);
  });
});

describe('hosts', () => {
  it('are matched to assets by name, short name and address, and link the record', async () => {
    const web = await create('assets', {
      title: 'Web server',
      data: { type: 'hardware', hostnames: 'web01.corp.example', ip_addresses: '10.0.0.5' },
    });
    const v = await create('vulnerabilities', { title: 'Outdated nginx', data: { severity: 'high' } });
    const a = await admin.post(`/api/vulnerabilities/${v.id}/findings`, { host: 'WEB01', port: '443/tcp' });
    expect(a.status).toBe(201);
    expect(a.body.asset_record_id).toBe(web.id);
    expect(a.body.protocol).toBe('tcp');
    const b = await admin.post(`/api/vulnerabilities/${v.id}/findings`, { ip: '10.0.0.5', port: '8443' });
    expect(b.body.asset_record_id).toBe(web.id);
    await admin.post(`/api/vulnerabilities/${v.id}/findings`, { host: 'ghost.corp.example', ip: '10.0.0.99' });
    const rec = await get(v.id);
    expect(rec.data.affected_count).toBe(3);
    expect(rec.links.filter((l: any) => l.relation === 'affects').map((l: any) => l.record.id)).toEqual([web.id]);
    expect((await admin.get(`/api/assets/${web.id}/vulnerabilities`)).body.records.map((r: any) => r.ref)).toEqual([
      v.ref,
    ]);
    // A host nobody knows is an inventory gap until an asset is made for it.
    const hosts = (await admin.get('/api/vulnerabilities/hosts')).body;
    expect(hosts.map((h: any) => h.host)).toContain('ghost.corp.example');
    expect((await admin.get('/api/checks')).body.system.map((f: any) => f.code)).toContain('isms.unmapped_hosts');
    const made = await admin.post('/api/vulnerabilities/hosts/asset', {
      host: 'ghost.corp.example',
      ip: '10.0.0.99',
      type: 'hardware',
    });
    expect(made.status).toBe(201);
    expect((await admin.get('/api/vulnerabilities/hosts')).body.map((h: any) => h.host)).not.toContain(
      'ghost.corp.example',
    );
    const findings = (await admin.get(`/api/vulnerabilities/${v.id}/findings`)).body;
    expect(findings.every((f: any) => f.asset)).toBe(true);
    // Making the asset reachable from the internet shortens the deadline of what is on it.
    const before = (await get(v.id)).data.due_date;
    await admin.patch(`/api/records/assets/${made.body.id}`, { data: { internet_facing: true } });
    expect((await get(v.id)).data.due_date < before).toBe(true);
  });

  it('decide the status of a record that has any', async () => {
    const v = await create('vulnerabilities', { title: 'Default SNMP community', data: { severity: 'medium' } });
    const f1 = (await admin.post(`/api/vulnerabilities/${v.id}/findings`, { host: 'sw01' })).body;
    const f2 = (await admin.post(`/api/vulnerabilities/${v.id}/findings`, { host: 'sw02' })).body;
    expect((await admin.post(`/api/vulnerabilities/${v.id}/findings`, {})).status).toBe(400);
    await admin.patch(`/api/vulnerability-findings/${f1.id}`, { state: 'fixed' });
    expect((await get(v.id)).status).toBe('open');
    await admin.patch(`/api/vulnerability-findings/${f2.id}`, { state: 'fixed' });
    let rec = await get(v.id);
    expect(rec.status).toBe('fixed');
    expect(rec.data.fixed_on).toBe(day(0));
    expect(rec.data.affected_count).toBe(0);
    await admin.patch(`/api/vulnerability-findings/${f2.id}`, { state: 'open' });
    rec = await get(v.id);
    expect(rec.status).toBe('reopened');
    expect(rec.data.fixed_on ?? null).toBeNull();
    // Fixed by hand: the hosts entered by hand are fixed with it.
    await admin.patch(`/api/records/vulnerabilities/${v.id}`, { status: 'fixed' });
    expect((await admin.get(`/api/vulnerabilities/${v.id}/findings`)).body.every((f: any) => f.state === 'fixed')).toBe(
      true,
    );
    expect((await admin.del(`/api/vulnerability-findings/${f2.id}`)).status).toBe(204);
  });

  it('need the right to edit the record', async () => {
    const auditor = await userWithRole(app, admin, 'Auditor');
    const v = await create('vulnerabilities', { title: 'Auditor test', data: { severity: 'low' } });
    expect((await auditor.client.get(`/api/vulnerabilities/${v.id}/findings`)).status).toBe(200);
    expect((await auditor.client.post(`/api/vulnerabilities/${v.id}/findings`, { host: 'x1' })).status).toBe(403);
    expect((await auditor.client.post('/api/vulnerabilities/import', { csv: 'title,severity\nx,high' })).status).toBe(
      403,
    );
    expect((await auditor.client.post('/api/admin/vulnerability-feeds/refresh')).status).toBe(403);
  });
});

describe('accepting the risk', () => {
  it('takes an approved exception, and ends with it', async () => {
    const v = await create('vulnerabilities', { title: 'Legacy SCADA protocol', data: { severity: 'high' } });
    expect((await admin.patch(`/api/records/vulnerabilities/${v.id}`, { status: 'risk_accepted' })).status).toBe(400);
    const requester = await userWithRole(app, admin, 'Contributor', 'vuln-requester@test.example');
    const exc = (
      await requester.client.post('/api/records/exceptions', {
        title: 'SCADA until replacement',
        data: { description: 'Keep the protocol', reason: 'No vendor fix', valid_until: day(90) },
      })
    ).body;
    await requester.client.post('/api/links', { a: exc.id, b: v.id, relation: 'exempts' });
    expect(
      (await admin.post(`/api/exceptions/${exc.id}/decision`, { outcome: 'approved', reason: 'Segmented.' })).status,
    ).toBe(200);
    expect((await get(v.id)).status).toBe('risk_accepted');
    expect(await codes(v.id)).not.toContain('vulnerability.accepted_without_exception');
    await admin.patch(`/api/records/exceptions/${exc.id}`, { status: 'revoked' });
    expect((await get(v.id)).status).toBe('open');
    // Set some other way, without an exception in force, it is a gap.
    run("UPDATE records SET status = 'risk_accepted' WHERE id = ?", v.id);
    expect(await codes(v.id)).toContain('vulnerability.accepted_without_exception');
  });
});

describe('import', () => {
  const csv = [
    'Titel;CVE;Schweregrad;Host;IP-Adresse;Port;Beschreibung;Empfehlung;Gefunden am',
    'SMB signing not required;;Mittel;fs01.corp.example;10.1.0.10;445;Relay possible;Require signing;01.12.2026',
    'SMB signing not required;;Hoch;fs02.corp.example;10.1.0.11;445;;;02.12.2026',
    'Exposed admin panel;CVE-2024-3400;Kritisch;vpn.corp.example;;443/tcp;;;',
    'Server banner;;Informational;fs01.corp.example;;;;;',
    'Broken line;;unbekannt;x;;;;;',
  ].join('\n');

  it('previews, refuses errors, groups lines and adds to open records', async () => {
    const existing = await create('vulnerabilities', {
      title: 'Palo Alto issue',
      data: { severity: 'critical', cves: 'cve-2024-3400' },
    });
    const preview = await admin.post('/api/vulnerabilities/import', { csv, source: 'pentest' });
    expect(preview.status).toBe(200);
    expect(preview.body.summary).toEqual({ create: 1, update: 1, hosts: 3, skipped: 1, errors: 1 });
    expect(preview.body.lines.find((l: any) => l.line === 4)).toMatchObject({ action: 'add', ref: existing.ref });
    expect(preview.body.lines.find((l: any) => l.line === 6).action).toBe('error');
    expect(all("SELECT id FROM vuln_findings WHERE host LIKE 'fs0%'")).toHaveLength(0);
    expect((await admin.post('/api/vulnerabilities/import', { csv, dryRun: false })).status).toBe(400);
    const ok = await admin.post('/api/vulnerabilities/import', {
      csv: csv.split('\n').slice(0, 5).join('\n'),
      source: 'pentest',
      dryRun: false,
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const smb = (await admin.get('/api/records/vulnerabilities?q=SMB')).body.items[0];
    expect(smb.data).toMatchObject({
      severity: 'high',
      source: 'pentest',
      description: 'Relay possible',
      solution: 'Require signing',
      first_seen: '2026-12-01',
      affected_count: 2,
    });
    expect((await get(existing.id)).data.affected_count).toBe(1);
    // One audit entry for the run, with counts and without the hosts.
    const entries = all<any>("SELECT summary, details FROM audit_log WHERE action = 'vulnerability.imported'");
    expect(entries).toHaveLength(1);
    expect(JSON.parse(entries[0].details)).toMatchObject({ records_created: 1, records_updated: 1, hosts: 3 });
    expect(entries[0].details).not.toContain('fs01');
    expect(one<any>("SELECT counts FROM vuln_imports WHERE source = 'csv'")).toBeTruthy();
  });
});

describe('public vulnerability data', () => {
  it('is not asked anything while switched off', async () => {
    hits.length = 0;
    const v = await create('vulnerabilities', { title: 'Off test', data: { severity: 'high', cves: 'CVE-2024-6387' } });
    expect((await admin.get(`/api/vulnerabilities/${v.id}/intel`)).body.items[0].missing).toBe(true);
    expect((await admin.get('/api/cve/CVE-2024-6387')).body.item).toBeNull();
    expect((await admin.get('/api/cve/search?q=openssh')).status).toBe(400);
    await vulnerabilityHousekeeping(true);
    expect(hits).toHaveLength(0);
  });

  it('fills a record from the NVD, keeps it a week, and marks known exploitation', async () => {
    await admin.put('/api/admin/settings', {
      vulnerabilities: {
        feeds: { nvd: { enabled: true, apiKey: 'nvd-key' }, kev: { enabled: true }, epss: { enabled: true } },
      },
    });
    expect((await admin.get('/api/admin/settings')).body.settings.vulnerabilities.feeds.nvd.apiKey).toBe('********');
    hits.length = 0;
    const v = await create('vulnerabilities', {
      title: 'GlobalProtect',
      data: { severity: 'high', cves: 'CVE-2024-3400' },
    });
    let rec = await get(v.id);
    expect(rec.data.cvss_score).toBe(9.8);
    expect(rec.data.description).toBe('Description of CVE-2024-3400.');
    expect(hits.filter((h) => h.path === '/nvd')).toHaveLength(1);
    expect(hits[0].apiKey).toBe('nvd-key');
    // Only the CVE ID went out.
    expect(hits[0].query).toBe('?cveId=CVE-2024-3400');
    const intel = (await admin.get(`/api/vulnerabilities/${v.id}/intel`)).body.items[0];
    expect(intel).toMatchObject({ cve: 'CVE-2024-3400', cwe: ['CWE-77'], cvss: { score: 9.8 } });
    expect(intel.references).toEqual([{ url: 'https://vendor.example/advisory', tags: ['Vendor Advisory'] }]);
    expect((await admin.get('/api/cve/CVE-2024-3400')).status).toBe(200);
    expect(hits.filter((h) => h.path === '/nvd')).toHaveLength(1);

    // Looking up one CVE is not the daily refresh of EPSS and does not put it off.
    expect(hits.filter((h) => h.path === '/epss').length).toBeGreaterThan(0);
    expect(one("SELECT 1 FROM vuln_feeds WHERE name = 'epss'")).toBeUndefined();

    const refreshed = await admin.post('/api/admin/vulnerability-feeds/refresh');
    expect(refreshed.body.map((f: any) => [f.name, f.ok])).toEqual([
      ['nvd', true],
      ['kev', true],
      ['epss', true],
    ]);
    rec = await get(v.id);
    expect(rec.data).toMatchObject({ kev: true, kev_due: '2024-04-19', epss: 0.94, epss_percentile: 0.99 });
    expect(rec.data.due_date).toBe(addDays(rec.data.first_seen, 14));
    expect(await codes(v.id)).toContain('vulnerability.kev_open');
    // Asked again within the day, KEV and EPSS are not fetched.
    hits.length = 0;
    await vulnerabilityHousekeeping();
    expect(hits.filter((h) => h.path !== '/nvd')).toHaveLength(0);
    // A CVE the NVD does not know is remembered as such.
    expect(await lookupCve('CVE-2099-0001')).toBeNull();
    expect(await lookupCve('CVE-2099-0001')).toBeNull();
    expect(hits.filter((h) => h.query.includes('CVE-2099-0001') && h.path === '/nvd')).toHaveLength(1);
    expect(hits.filter((h) => h.query.includes('CVE-2099-0001') && h.path === '/epss')).toHaveLength(1);
  });

  it('searches the NVD without keeping the results', async () => {
    const r = await admin.get('/api/cve/search?q=globalprotect');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(57);
    expect(r.body.items.map((i: any) => [i.cve, !!i.kev])).toEqual([
      ['CVE-2024-3400', true],
      ['CVE-2023-1111', false],
    ]);
    expect(one('SELECT 1 FROM cve_catalog WHERE cve = ?', 'CVE-2023-1111')).toBeUndefined();
  });

  it('never asks the NVD faster than it allows', async () => {
    await admin.put('/api/admin/settings', { vulnerabilities: { feeds: { nvd: { enabled: true, apiKey: '' } } } });
    fakeNow = 1_000_000;
    setFeedClock({
      now: () => fakeNow,
      sleep: async (ms) => {
        fakeNow += ms;
      },
    });
    hits.length = 0;
    for (let i = 0; i < 12; i++) await lookupCve(`CVE-2025-${String(1000 + i)}`);
    const times = hits.filter((h) => h.path === '/nvd').map((h) => h.at);
    expect(times).toHaveLength(12);
    for (const t of times) expect(times.filter((x) => x > t - 30_000 && x <= t).length).toBeLessThanOrEqual(5);
    setFeedClock(null);
    await admin.put('/api/admin/settings', {
      vulnerabilities: { feeds: { nvd: { enabled: false }, kev: { enabled: false }, epss: { enabled: false } } },
    });
  });
});

describe('gap check, figures and MCP', () => {
  it('names what is open, late or unaccounted for', async () => {
    const v = await create('vulnerabilities', {
      title: 'Late one',
      data: { severity: 'critical', first_seen: day(-40) },
    });
    expect(await codes(v.id)).toEqual(expect.arrayContaining(['vulnerability.overdue', 'vulnerability.no_asset']));
    expect(
      (await admin.get(`/api/records/vulnerabilities/${v.id}/check`)).body.find(
        (f: any) => f.code === 'vulnerability.overdue',
      ).severity,
    ).toBe('high');
    expect(await codes(v.id)).not.toContain('overdue');
    const db = await create('assets', {
      title: 'Customer database',
      data: { type: 'application', confidentiality: 5, hostnames: 'db01' },
    });
    await admin.post(`/api/vulnerabilities/${v.id}/findings`, { host: 'db01' });
    expect(await codes(v.id)).not.toContain('vulnerability.no_asset');
    expect(((await admin.get(`/api/records/assets/${db.id}/check`)).body as any[]).map((f) => f.code)).toContain(
      'asset.critical_vulns',
    );
    const fp = await create('vulnerabilities', {
      title: 'Not real',
      status: 'false_positive',
      data: { severity: 'low' },
    });
    expect(await codes(fp.id)).toContain('vulnerability.false_positive_no_reason');
  });

  it('counts for reports', async () => {
    const v = await create('vulnerabilities', {
      title: 'Fixed in time',
      data: { severity: 'high', first_seen: day(-6) },
    });
    await admin.patch(`/api/records/vulnerabilities/${v.id}`, { status: 'fixed' });
    const me = (await admin.get('/api/auth/me')).body;
    const ctx = new Ctx({ start: day(-30), end: day(0), compareStart: null, compareEnd: null }, 'en', {
      ...me,
      permissions: ['*'],
      groups: [],
      via: 'session',
    });
    expect(metric(ctx, 'vulns_open_critical', false)).toBeGreaterThanOrEqual(1);
    expect(metric(ctx, 'vulns_overdue', false)).toBeGreaterThanOrEqual(1);
    const within = metric(ctx, 'vulns_within_sla', false)!;
    expect(within).toBeGreaterThan(0);
    expect(metric(ctx, 'vulns_mttr', false)).toBeGreaterThanOrEqual(0);
    const summary = (await admin.get('/api/vulnerabilities/summary')).body;
    expect(summary.bySeverity.critical).toBeGreaterThanOrEqual(1);
    expect(summary.overdue).toBeGreaterThanOrEqual(1);
  });

  it('answers through MCP', async () => {
    const token = (await admin.post('/api/me/tokens', { name: 'mcp-vuln' })).body.token;
    const call = async (name: string, args: object) => {
      const res = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      });
      return JSON.parse(JSON.parse(res.body).result.content[0].text);
    };
    const late = await call('search_vulnerabilities', { overdue: true, severity: ['critical'] });
    expect(late.items.map((i: any) => i.title)).toContain('Late one');
    expect(late.items.every((i: any) => i.severity === 'critical')).toBe(true);
    const onDb = await call('search_vulnerabilities', {
      asset: (await admin.get('/api/records/assets?q=Customer%20database')).body.items[0].ref,
    });
    expect(onDb.items.map((i: any) => i.title)).toEqual(['Late one']);
    expect((await call('vulnerability_summary', {})).overdue).toBeGreaterThanOrEqual(1);
    expect((await call('cve_lookup', { cve: 'CVE-2024-3400' })).kev).toBeTruthy();
    expect((await call('isms_overview', {})).vulnerabilities.open).toBeGreaterThanOrEqual(1);
  });
});
