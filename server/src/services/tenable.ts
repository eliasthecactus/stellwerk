/**
 * Import of findings from Tenable, read only: Tenable Vulnerability Management (cloud, vulnerability export API) or
 * Tenable Security Center (on premises, analysis API). Nothing is ever written to Tenable.
 *
 * A finding is one plugin on one host and port. Each plugin gets one vulnerability record, from the record threshold
 * up or when one of its CVEs is known to be exploited; lower findings are kept without a record and count on the
 * asset. The first run reads what is open; later runs read only what changed since the last good run, so findings
 * that Tenable reports fixed close what is open here, and a host that comes back reopens its record.
 *
 * One run at a time. Every run is a row in vuln_imports (with its progress) and one audit entry with counts.
 */
import { all, one, parse, run, tx } from '../db.js';
import { uuid } from '../crypto.js';
import { HttpError, type Actor } from '../http.js';
import { audit } from './audit.js';
import { catalogOf, cvesIn } from './cve.js';
import type { ExternalItem } from './integrations.js';
import { createRecord, updateRecord } from './records.js';
import { checkHost } from './requests.js';
import { getSettings } from './settings.js';
import { SEVERITIES, afterFindings, hostIndex, type Severity } from './vulnerabilities.js';

type Config = ReturnType<typeof getSettings>['integrations']['tenable'];
type Product = 'vm' | 'sc';
export type TenableSource = 'tenable_vm' | 'tenable_sc';
const sourceOf = (p: Product): TenableSource => (p === 'vm' ? 'tenable_vm' : 'tenable_sc');
const PRODUCT_NAME: Record<Product, string> = { vm: 'Tenable Vulnerability Management', sc: 'Tenable Security Center' };
const rank = (s: unknown) => SEVERITIES.indexOf(s as Severity);
const nowIso = () => new Date(clock.now()).toISOString();
/** The first run of Security Center reads findings seen in this many days. */
const FIRST_DAYS = 30;
const SC_PAGE = 1000;

/** The time and the waiting, replaceable in tests. */
let clock = { now: () => Date.now(), sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) };
export function setTenableClock(c: typeof clock | null): void {
  clock = c ?? { now: () => Date.now(), sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) };
}

export function tenableConfig(): Config {
  const c = getSettings().integrations.tenable;
  if (!c.enabled || !c.baseUrl) throw new HttpError(409, 'The Tenable connection is not set up');
  if (!c.accessKey || !c.secretKey) throw new HttpError(409, 'Enter the access key and the secret key of the Tenable user');
  return c;
}

const headers = (c: Config): Record<string, string> => (c.product === 'vm'
  ? { 'X-ApiKeys': `accessKey=${c.accessKey};secretKey=${c.secretKey};`, accept: 'application/json' }
  : { 'x-apikey': `accesskey=${c.accessKey}; secretkey=${c.secretKey};`, accept: 'application/json' });

/**
 * One call to Tenable. The keys only go to the configured address. When Tenable asks to slow down (429), the call
 * waits as long as it says and tries again, a few times.
 */
async function call(c: Config, method: 'GET' | 'POST', path: string, body?: unknown, opts: { allow404?: boolean } = {}): Promise<any> {
  const name = PRODUCT_NAME[c.product];
  const url = new URL(c.baseUrl.replace(/\/+$/, '') + path);
  await checkHost(url);
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        method, redirect: 'error', signal: AbortSignal.timeout(120_000),
        headers: { ...headers(c), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err: any) {
      throw new HttpError(502, err?.name === 'TimeoutError' ? `${name} did not answer in time` : `${name} could not be reached`);
    }
    if (res.status === 429 && attempt < 5) {
      const wait = Math.min(300, Math.max(1, Number(res.headers.get('retry-after')) || 30));
      await res.body?.cancel();
      await clock.sleep(wait * 1000);
      continue;
    }
    if (res.status === 404 && opts.allow404) { await res.body?.cancel(); return null; }
    if (res.status === 401 || res.status === 403) {
      throw new HttpError(502, `${name} rejected the keys (${res.status}). Check the access key and the secret key, and that their user may read vulnerabilities.`);
    }
    const raw = await res.text();
    if (!res.ok) throw new HttpError(502, `${name} answered with an error (${res.status}): ${raw.slice(0, 200)}`);
    let json: any;
    try { json = raw ? JSON.parse(raw) : null; } catch { throw new HttpError(502, `${name} did not answer with JSON. Check the address.`); }
    if (c.product === 'sc' && json && json.error_code !== undefined && Number(json.error_code) !== 0) {
      throw new HttpError(502, `${name} answered with an error: ${String(json.error_msg ?? json.error_code).slice(0, 200)}`);
    }
    return json;
  }
}

/** Save and test: who the keys belong to. */
export async function testTenable(): Promise<{ ok: true; message: string }> {
  const c = tenableConfig();
  if (c.product === 'sc') {
    const u = (await call(c, 'GET', '/rest/currentUser'))?.response ?? {};
    const who = [u.username, u.role?.name ? `(${u.role.name})` : ''].filter(Boolean).join(' ');
    return { ok: true, message: `Connected to Tenable Security Center${who ? ` as ${who}` : ''}.` };
  }
  const s = await call(c, 'GET', '/session', undefined, { allow404: true });
  if (s) return { ok: true, message: `Connected to Tenable Vulnerability Management${s.username || s.email ? ` as ${s.username || s.email}` : ''}.` };
  // Not every tenant answers /session to API keys; the permissions of the key's own user always work.
  await call(c, 'GET', '/api/v3/access-control/permissions/users/me');
  return { ok: true, message: 'Connected to Tenable Vulnerability Management.' };
}

// ----- what Tenable sends, made the same for both products -----

export type Item = {
  assetUuid: string; host: string; ip: string; port: string; protocol: string; pluginId: string; pluginName: string;
  synopsis: string; description: string; solution: string; cves: string[]; severity: Severity; cvss: number | null; vector: string | null;
  vpr: number | null; state: 'open' | 'reopened' | 'fixed'; firstSeen: string | null; lastSeen: string | null; fixedAt: string | null; output: string;
};

const text = (v: unknown, max = 8000) => String(v ?? '').trim().slice(0, max);
const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const iso = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '' || v === '-1' || v === -1) return null;
  if (/^\d{9,11}$/.test(String(v))) return new Date(Number(v) * 1000).toISOString();
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};
const cleanHost = (v: unknown) => text(first(v), 255).toLowerCase().replace(/\.$/, '').replace(/^.*\\/, '');
const stateOf = (v: unknown): Item['state'] | null => ({ OPEN: 'open', REOPENED: 'reopened', FIXED: 'fixed' } as const)[String(v ?? '').toUpperCase() as 'OPEN'] ?? null;

/** One vulnerability of a Tenable VM export chunk. Informational findings are left out. */
export function fromVm(v: any): Item | null {
  const severity = String(v?.severity ?? '').toLowerCase();
  const state = stateOf(v?.state ?? 'OPEN');
  if (rank(severity) < 0 || !state) return null;
  const p = v.plugin ?? {}, a = v.asset ?? {};
  const raw = text(p.cvss3_vector?.raw ?? p.cvss_vector?.raw, 200);
  return {
    assetUuid: text(a.uuid, 64).toLowerCase(),
    host: cleanHost(a.fqdn) || cleanHost(a.hostname) || cleanHost(a.netbios_name),
    ip: text(first(a.ipv4) || first(a.ipv6), 64),
    port: num(v.port?.port) ? String(v.port.port) : '', protocol: text(v.port?.protocol, 10).toLowerCase(),
    pluginId: text(p.id, 20), pluginName: text(p.name, 300), synopsis: text(p.synopsis), description: text(p.description), solution: text(p.solution),
    cves: (Array.isArray(p.cve) ? p.cve : cvesIn(p.cve)).map((x: unknown) => String(x).toUpperCase()).filter((x: string) => /^CVE-\d{4}-\d{4,}$/.test(x)),
    severity: severity as Severity, cvss: num(p.cvss3_base_score) ?? num(p.cvss_base_score),
    vector: raw || null,
    vpr: num(p.vpr?.score), state, firstSeen: iso(v.first_found), lastSeen: iso(v.last_found),
    fixedAt: state === 'fixed' ? iso(v.last_fixed) ?? nowIso() : null, output: text(v.output),
  };
}

const SC_SEVERITY: Record<string, Severity> = { 1: 'low', 2: 'medium', 3: 'high', 4: 'critical' };

/** One result of the Security Center analysis (tool vulndetails). `patched`: from the patched source, so fixed. */
export function fromSc(r: any, patched: boolean): Item | null {
  const severity = SC_SEVERITY[String(r?.severity?.id ?? r?.severity ?? '')];
  if (!severity) return null;
  const firstSeen = iso(r.firstSeen), lastSeen = iso(r.lastSeen);
  return {
    assetUuid: text(r.hostUUID || r.uuid, 64).toLowerCase(),
    host: cleanHost(r.dnsName) || cleanHost(r.netbiosName), ip: text(r.ip, 64),
    port: num(r.port) ? String(r.port) : '', protocol: text(r.protocol, 10).toLowerCase(),
    pluginId: text(r.pluginID, 20), pluginName: text(r.pluginName ?? r.name, 300), synopsis: text(r.synopsis), description: text(r.description), solution: text(r.solution),
    cves: cvesIn(r.cve), severity, cvss: num(r.cvssV3BaseScore) ?? num(r.baseScore), vector: text(r.cvssV3Vector, 200) || null, vpr: num(r.vprScore),
    state: patched ? 'fixed' : String(r.hasBeenMitigated) === '1' ? 'reopened' : 'open',
    firstSeen, lastSeen, fixedAt: patched ? iso(r.lastMitigated) ?? lastSeen ?? nowIso() : null,
    output: text(String(r.pluginText ?? '').replace(/<\/?plugin_output>/g, '')),
  };
}

// ----- reading from Tenable -----

type Batch = { label: string; items: Item[] };

/**
 * Tenable VM: one export, polled until it is finished, read chunk by chunk as they become available. With `since`
 * (Unix seconds) only what changed since then, fixed findings included.
 */
async function* vmBatches(c: Config, since: number | null, progress: (p: string) => void): AsyncGenerator<Batch> {
  const filters: Record<string, unknown> = { severity: SEVERITIES.slice(rank(c.minSeverity)) };
  if (since) { filters.since = since; filters.state = ['OPEN', 'REOPENED', 'FIXED']; } else filters.state = ['OPEN', 'REOPENED'];
  const started = await call(c, 'POST', '/vulns/export', { num_assets: 500, include_unlicensed: false, filters });
  const id = String(started?.export_uuid ?? '');
  if (!/^[\w-]{8,64}$/.test(id)) throw new HttpError(502, 'Tenable Vulnerability Management did not start the export');
  const done = new Set<number>();
  const begun = clock.now();
  for (;;) {
    const st = await call(c, 'GET', `/vulns/export/${id}/status`);
    const ready = (Array.isArray(st?.chunks_available) ? st.chunks_available : []).map(Number).filter((n: number) => Number.isInteger(n) && !done.has(n)).sort((a: number, b: number) => a - b);
    for (const n of ready) {
      const chunk = await call(c, 'GET', `/vulns/export/${id}/chunks/${n}`);
      done.add(n);
      progress(`chunk ${done.size}${st?.total_chunks ? ` of ${st.total_chunks}` : ''}`);
      yield { label: `chunk ${n}`, items: (Array.isArray(chunk) ? chunk : []).map(fromVm).filter((x): x is Item => !!x) };
    }
    const status = String(st?.status ?? '');
    if (status === 'FINISHED') {
      if (Number(st?.chunks_failed?.length ?? 0) > 0) throw new HttpError(502, 'Tenable Vulnerability Management could not create every part of the export. Run the import again.');
      return;
    }
    if (status === 'ERROR' || status === 'CANCELLED') throw new HttpError(502, `Tenable Vulnerability Management stopped the export (${status}${st?.reason ? `: ${String(st.reason).slice(0, 200)}` : ''})`);
    if (clock.now() - begun > 3 * 3_600_000) throw new HttpError(502, 'The export of Tenable Vulnerability Management took longer than three hours');
    progress(`waiting for the export (${status.toLowerCase() || 'unknown'})`);
    await clock.sleep(10_000);
  }
}

/**
 * Tenable SC: the cumulative findings seen in the last `days` days, and from the second run on also the findings
 * fixed (patched) in that time, a page at a time.
 */
async function* scBatches(c: Config, days: number, delta: boolean, progress: (p: string) => void): AsyncGenerator<Batch> {
  const severities = Object.entries(SC_SEVERITY).filter(([, s]) => rank(s) >= rank(c.minSeverity)).map(([id]) => id).join(',');
  for (const patched of delta ? [false, true] : [false]) {
    const sourceType = patched ? 'patched' : 'cumulative';
    const window = { filterName: patched ? 'lastMitigated' : 'lastSeen', operator: '=', value: `0:${days}` };
    for (let start = 0; ; start += SC_PAGE) {
      const end = start + SC_PAGE;
      const res = await call(c, 'POST', '/rest/analysis', {
        type: 'vuln', sourceType, startOffset: start, endOffset: end,
        query: { type: 'vuln', tool: 'vulndetails', sourceType, startOffset: start, endOffset: end, filters: [{ filterName: 'severity', operator: '=', value: severities }, window] },
      });
      const results: any[] = Array.isArray(res?.response?.results) ? res.response.results : [];
      const total = Number(res?.response?.totalRecords ?? 0);
      progress(`${sourceType} ${Math.min(end, total)} of ${total}`);
      yield { label: `${sourceType} ${start}`, items: results.map((r) => fromSc(r, patched)).filter((x): x is Item => !!x) };
      if (!results.length || end >= total) break;
    }
  }
}

// ----- applying what was read -----

export type Counts = {
  findings: number; findings_new: number; findings_fixed: number; findings_reopened: number; records_created: number; records_updated: number;
  hosts_unmapped: number; without_record: number; progress?: string;
};

type Ctx = {
  importId: string; source: TenableSource; threshold: Severity; actor: Actor; counts: Counts; touched: Set<string>;
  created: Set<string>; byPlugin: Map<string, string | null>; idx: ReturnType<typeof hostIndex>; fallbackOwner: string | null; updated: Set<string>;
};

const keyOf = (i: Item) => [i.assetUuid || i.host || i.ip, i.pluginId, i.port, i.protocol].join('|').toLowerCase();
const day = (v: string | null) => (v ? v.slice(0, 10) : null);

/** The record of a plugin, open or not: a plugin has one record, and a finding that comes back reopens it. */
function recordOfPlugin(ctx: Ctx, pluginId: string): string | null {
  if (ctx.byPlugin.has(pluginId)) return ctx.byPlugin.get(pluginId)!;
  const r = one<{ id: string }>(
    `SELECT id FROM records WHERE module = 'vulnerabilities' AND deleted_at IS NULL AND json_extract(data, '$.source') = ? AND CAST(json_extract(data, '$.plugin_id') AS TEXT) = ?
     ORDER BY status IN ('fixed', 'risk_accepted', 'false_positive'), created_at DESC LIMIT 1`, ctx.source, pluginId);
  ctx.byPlugin.set(pluginId, r?.id ?? null);
  return r?.id ?? null;
}

const knownExploited = (cves: string[]) => cves.length > 0 && [...catalogOf(cves).values()].some((c) => c.kev);

function createFor(ctx: Ctx, i: Item): string {
  const asset = ctx.idx.match({ host: i.host, ip: i.ip, external_asset: i.assetUuid });
  const owner = (asset && one<{ owner_id: string | null }>('SELECT owner_id FROM records WHERE id = ?', asset)?.owner_id) || ctx.fallbackOwner;
  const rec = createRecord('vulnerabilities', {
    title: i.pluginName || `Tenable plugin ${i.pluginId}`, owner_id: owner,
    data: {
      cves: i.cves.join(', ') || null, severity: i.severity, source: ctx.source, plugin_id: i.pluginId,
      description: [i.synopsis, i.description].filter(Boolean).filter((x, n, a) => a.indexOf(x) === n).join('\n\n') || null,
      solution: i.solution || null, cvss_score: i.cvss, cvss_vector: i.vector, vpr: i.vpr, first_seen: day(i.firstSeen),
    },
  }, ctx.actor, { bulk: true });
  ctx.byPlugin.set(i.pluginId, rec.id);
  ctx.created.add(rec.id);
  ctx.counts.records_created++;
  // Findings of the plugin kept before without a record (below the threshold then) belong to it now.
  run('UPDATE vuln_findings SET record_id = ? WHERE source = ? AND plugin_id = ? AND record_id IS NULL', rec.id, ctx.source, i.pluginId);
  return rec.id;
}

/** What the scanner says about severity and VPR is kept up to date on records it made; the rest belongs to people. */
function updateFromScanner(ctx: Ctx, recordId: string, i: Item): void {
  if (ctx.created.has(recordId) || ctx.updated.has(recordId) || i.state === 'fixed') return;
  const r = one<{ data: string }>('SELECT data FROM records WHERE id = ?', recordId);
  const d = parse<Record<string, any>>(r?.data, {});
  if (d.source !== ctx.source) return;
  const patch: Record<string, unknown> = {};
  if (d.severity !== i.severity) patch.severity = i.severity;
  if (i.vpr !== null && d.vpr !== i.vpr) patch.vpr = i.vpr;
  ctx.updated.add(recordId);
  if (!Object.keys(patch).length) return;
  updateRecord(recordId, { data: patch }, ctx.actor, { bulk: true });
  ctx.counts.records_updated++;
}

function apply(ctx: Ctx, items: Item[]): void {
  tx(() => {
    for (const i of items) {
      if (rank(i.severity) < rank(getSettings().integrations.tenable.minSeverity) || !i.pluginId || (!i.host && !i.ip && !i.assetUuid)) continue;
      ctx.counts.findings++;
      const key = keyOf(i);
      const existing = one<{ id: string; state: string; record_id: string | null }>('SELECT id, state, record_id FROM vuln_findings WHERE source = ? AND source_key = ?', ctx.source, key);
      // A fix of something never seen open here is history, not news.
      if (!existing && i.state === 'fixed') continue;
      let recordId = existing?.record_id ?? recordOfPlugin(ctx, i.pluginId);
      if (!recordId && i.state !== 'fixed' && (rank(i.severity) >= rank(ctx.threshold) || knownExploited(i.cves))) recordId = createFor(ctx, i);
      if (recordId) updateFromScanner(ctx, recordId, i);
      const asset = ctx.idx.match({ host: i.host, ip: i.ip, external_asset: i.assetUuid });
      const seen = i.lastSeen ?? nowIso();
      if (!existing) {
        run(`INSERT INTO vuln_findings (id, source, source_key, record_id, asset_record_id, host, ip, port, protocol, external_asset, plugin_id, cves, severity, cvss, state, first_seen, last_seen, fixed_at, output, import_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
        uuid(), ctx.source, key, recordId, asset, i.host, i.ip, i.port, i.protocol, i.assetUuid, i.pluginId, JSON.stringify(i.cves), i.severity, i.cvss,
        i.state, i.firstSeen ?? seen, seen, i.output, ctx.importId, nowIso());
        ctx.counts.findings_new++;
      } else {
        // Open here and open there stays as it is; fixed there closes it; seen again after a fix reopens it.
        const state = i.state === 'fixed' ? 'fixed' : existing.state === 'fixed' ? 'reopened' : i.state === 'reopened' ? 'reopened' : existing.state;
        if (state === 'fixed' && existing.state !== 'fixed') ctx.counts.findings_fixed++;
        if (state === 'reopened' && existing.state === 'fixed') ctx.counts.findings_reopened++;
        run(`UPDATE vuln_findings SET record_id = ?, asset_record_id = ?, host = ?, ip = ?, external_asset = ?, cves = ?, severity = ?, cvss = ?, state = ?,
               last_seen = CASE WHEN ? = 'fixed' THEN last_seen ELSE ? END, fixed_at = ?, output = CASE WHEN ? != '' THEN ? ELSE output END, import_id = ? WHERE id = ?`,
        recordId, asset, i.host, i.ip, i.assetUuid, JSON.stringify(i.cves), i.severity, i.cvss, state, state, seen,
        state === 'fixed' ? i.fixedAt ?? nowIso() : null, i.output, i.output, ctx.importId, existing.id);
      }
      if (recordId) ctx.touched.add(recordId);
    }
  });
}

// ----- runs -----

export type ImportRow = { id: string; source: string; started_at: string; finished_at: string | null; status: string; counts: Counts | Record<string, never>; error: string | null; cursor: string | null; actor: string | null };
const view = (r: any): ImportRow => ({ ...r, counts: parse(r.counts, {}) });

let current: Promise<void> | null = null;

/** Waits for the run in progress, if any. For tests and for shutting down. */
export async function tenableIdle(): Promise<void> {
  await current?.catch(() => undefined);
}

/** The last runs, newest first, and whether one is running. */
export function tenableImports(limit = 10): { running: boolean; items: ImportRow[] } {
  return { running: !!current, items: all<any>("SELECT * FROM vuln_imports WHERE source IN ('tenable_vm', 'tenable_sc') ORDER BY started_at DESC LIMIT ?", limit).map(view) };
}

/** When the last run that went through finished, for the gap check. */
export function lastGoodImport(): ImportRow | null {
  const r = one<any>("SELECT * FROM vuln_imports WHERE source IN ('tenable_vm', 'tenable_sc') AND status = 'done' ORDER BY started_at DESC LIMIT 1");
  return r ? view(r) : null;
}

/**
 * Starts a run in the background and returns its row. `full`: read everything open again instead of what changed
 * since the last good run (after lowering the thresholds, for example).
 */
export function startTenableImport(actor: Actor, opts: { full?: boolean } = {}): ImportRow {
  const c = tenableConfig();
  if (current) throw new HttpError(409, 'An import from Tenable is running. Wait until it has finished.');
  // A run that was going when the server stopped did not finish.
  run("UPDATE vuln_imports SET status = 'failed', error = 'Stopped: the server was restarted', finished_at = ? WHERE status = 'running' AND source IN ('tenable_vm', 'tenable_sc')", nowIso());
  const source = sourceOf(c.product);
  const last = opts.full ? null : one<{ cursor: string | null }>("SELECT cursor FROM vuln_imports WHERE source = ? AND status = 'done' AND cursor IS NOT NULL ORDER BY started_at DESC LIMIT 1", source);
  const id = uuid();
  const startedAt = nowIso();
  run("INSERT INTO vuln_imports (id, source, started_at, status, counts, actor) VALUES (?, ?, ?, 'running', '{}', ?)", id, source, startedAt, actor.label);
  current = execute(c, id, startedAt, last?.cursor ?? null, actor).finally(() => { current = null; });
  current.catch(() => undefined);
  return view(one('SELECT * FROM vuln_imports WHERE id = ?', id));
}

async function execute(c: Config, importId: string, startedAt: string, cursor: string | null, actor: Actor): Promise<void> {
  const source = sourceOf(c.product);
  const counts: Counts = { findings: 0, findings_new: 0, findings_fixed: 0, findings_reopened: 0, records_created: 0, records_updated: 0, hosts_unmapped: 0, without_record: 0 };
  const defaultOwner = getSettings().vulnerabilities.defaultOwnerId;
  const ctx: Ctx = {
    importId, source, threshold: c.recordThreshold, actor, counts, touched: new Set(), created: new Set(), updated: new Set(), byPlugin: new Map(), idx: hostIndex(),
    fallbackOwner: (defaultOwner && one('SELECT 1 FROM users WHERE id = ? AND active = 1', defaultOwner) ? defaultOwner : null) ?? actor.id ?? null,
  };
  const save = (status: string, error: string | null = null) => run('UPDATE vuln_imports SET status = ?, counts = ?, error = ?, finished_at = ?, cursor = ? WHERE id = ?',
    status, JSON.stringify(counts), error, status === 'running' ? null : nowIso(), status === 'done' ? startedAt : null, importId);
  const progress = (p: string) => { counts.progress = p; save('running'); };
  try {
    const batches = c.product === 'vm'
      ? vmBatches(c, cursor ? Math.floor(Date.parse(cursor) / 1000) : null, progress)
      : scBatches(c, cursor ? Math.max(1, Math.ceil((clock.now() - Date.parse(cursor)) / 86_400_000) + 1) : FIRST_DAYS, !!cursor, progress);
    for await (const b of batches) { apply(ctx, b.items); save('running'); }
    counts.progress = 'records';
    afterFindings([...ctx.touched]);
    counts.hosts_unmapped = one<{ n: number }>("SELECT COUNT(DISTINCT lower(host) || '|' || ip) AS n FROM vuln_findings WHERE source = ? AND asset_record_id IS NULL AND state != 'fixed'", source)!.n;
    counts.without_record = one<{ n: number }>("SELECT COUNT(*) AS n FROM vuln_findings WHERE source = ? AND record_id IS NULL AND state != 'fixed'", source)!.n;
    delete counts.progress;
    save('done');
    // One entry for the run, with counts: records have their own entries, hosts are not worth one each.
    audit({ actor, action: 'vulnerability.imported', entityType: 'vulnerabilities', entityId: null,
      summary: `Findings imported (${PRODUCT_NAME[c.product]}): ${counts.findings} findings, ${counts.records_created} new records, ${counts.findings_fixed} fixed, ${counts.findings_reopened} reopened`,
      details: { import: importId, source, delta: !!cursor, ...counts } });
  } catch (err: any) {
    delete counts.progress;
    const message = String(err?.message ?? err).slice(0, 500);
    save('failed', message);
    // What was read up to the error is kept: those findings are right, and the next run reads the rest.
    try { afterFindings([...ctx.touched]); } catch { /* reported with the run */ }
    audit({ actor, action: 'vulnerability.import_failed', entityType: 'vulnerabilities', entityId: null, summary: `Import from ${PRODUCT_NAME[c.product]} failed: ${message}`, details: { import: importId, source, ...counts } });
  }
}

const scheduler: Actor = { id: null, label: 'Tenable import' };

/** Part of the scheduler: starts a run when the schedule says one is due. */
export function tenableTick(): void {
  const c = getSettings().integrations.tenable;
  if (!c.enabled || !c.baseUrl || !c.accessKey || !c.secretKey || c.schedule === 'manual' || current) return;
  const last = one<{ started_at: string }>("SELECT started_at FROM vuln_imports WHERE source IN ('tenable_vm', 'tenable_sc') ORDER BY started_at DESC LIMIT 1");
  const every = c.schedule === 'hourly' ? 55 * 60_000 : 23 * 3_600_000;
  if (last && clock.now() - Date.parse(last.started_at) < every) return;
  try { startTenableImport(scheduler); } catch { /* noted on the next run or in the settings */ }
}

// ----- Tenable assets as references on asset records -----

/**
 * The Tenable assets the imports have seen, by host name, IP address or UUID. Referencing one on an asset record
 * maps its findings to that asset whatever its names. Read from the findings here: no call to Tenable.
 */
export function searchTenableAssets(q: string): ExternalItem[] {
  const like = `%${q.toLowerCase().replace(/[%_]/g, '')}%`;
  return all<{ external_asset: string; host: string; ip: string; n: number }>(
    `SELECT external_asset, MAX(host) AS host, MAX(ip) AS ip, COUNT(*) AS n FROM vuln_findings WHERE source IN ('tenable_vm', 'tenable_sc') AND external_asset != ''
     AND (lower(host) LIKE ? OR ip LIKE ? OR external_asset LIKE ?) GROUP BY external_asset ORDER BY MAX(host), MAX(ip) LIMIT 20`, like, like, like,
  ).map((a) => assetItem(a));
}

export function lookupTenableAsset(id: string): ExternalItem | null {
  const a = one<{ external_asset: string; host: string; ip: string; n: number }>(
    "SELECT external_asset, MAX(host) AS host, MAX(ip) AS ip, COUNT(*) AS n FROM vuln_findings WHERE source IN ('tenable_vm', 'tenable_sc') AND external_asset = ? GROUP BY external_asset", id.trim().toLowerCase());
  return a ? assetItem(a) : null;
}

function assetItem(a: { external_asset: string; host: string; ip: string; n: number }): ExternalItem {
  const base = getSettings().integrations.tenable.baseUrl.replace(/\/+$/, '');
  return {
    source: 'tenable', kind: 'asset', external_id: a.external_asset, title: a.host || a.ip || a.external_asset,
    url: /^https?:\/\//.test(base) ? base : '', meta: { ...(a.ip ? { ip: a.ip } : {}), findings: String(a.n) },
  };
}
