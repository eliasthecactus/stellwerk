/**
 * Vulnerability management (ISO/IEC 27001 A.8.8, NIS 2 Art. 21 para. 2 e).
 *
 * Two levels: a finding is one host with one vulnerability, entered by hand or read from a CSV (table vuln_findings, no
 * history of its own). A vulnerability record is what people work on: one per vulnerability, with the hosts as its
 * findings, an owner and a deadline. This file keeps the two in step:
 *
 * - findings are matched to assets by host name or IP address, and the record is linked to those assets ("affects");
 * - the computed fields of a record (hosts affected, last seen, known exploitation, EPSS, deadline) follow its
 *   findings, the CVE catalogue (services/cve.ts) and the deadline rules in the settings;
 * - a record whose findings are all fixed is fixed, and one whose finding comes back is reopened;
 * - an approved exception that exempts a record accepts its risk; when the exception ends, the record is open again.
 */
import { addDays, dayOf, today } from '../day.js';
import { all, one, parse, run, tx } from '../db.js';
import { uuid } from '../crypto.js';
import { badRequest, notFound, systemActor, type Actor, type AuthUser } from '../http.js';
import { audit } from './audit.js';
import { catalogOf, cvesIn, feedsOn, lookupCve, nvdQueue, refreshEpss, refreshKev } from './cve.js';
import { subscribe, type AppEvent } from './events.js';
import { MAX_IMPORT_ROWS, parseCsv } from './import.js';
import { createRecord, getRecord, linkRecords, mayRead, updateRecord, visibleSql } from './records.js';
import type { RecData, RecordRow, Viewer } from './records.js';
import { getSettings } from './settings.js';
import type { AssetVulnerabilities, FindingsImport, FindingsImportLine, Severity } from '../shared.js';

export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const satisfies readonly Severity[];
export type { Severity };
const rank = (s: unknown) => SEVERITIES.indexOf(s as Severity);
const CLOSED = ['fixed', 'risk_accepted', 'false_positive'];
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const now = () => new Date().toISOString();

export type FindingRow = {
  id: string;
  source: string;
  source_key: string;
  record_id: string | null;
  asset_record_id: string | null;
  host: string;
  ip: string;
  port: string;
  protocol: string;
  external_asset: string;
  plugin_id: string;
  cves: string;
  severity: string;
  cvss: number | null;
  state: string;
  first_seen: string | null;
  last_seen: string | null;
  fixed_at: string | null;
  output: string;
  import_id: string | null;
  created_at: string;
};
type VulnRow = {
  id: string;
  ref: string;
  title: string;
  status: string;
  owner_id: string | null;
  created_at: string;
  data: RecData;
};

// ----- host mapping -----

const hostKey = (h: unknown) =>
  String(h ?? '')
    .trim()
    .toLowerCase()
    .replace(/\.$/, '');
const isIp = (h: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':');
/** The name without its domain. An IP address has none: cut at the first dot it would match its whole network. */
const shortName = (h: string) => (isIp(h) ? h : h.split('.')[0]);
const list = (v: unknown) =>
  String(v ?? '')
    .split(/[\s,;]+/)
    .map(hostKey)
    .filter(Boolean);

/**
 * Who an address belongs to: first by host name (also without its domain, when only one asset has that short name),
 * then by IP address. Retired and deleted assets are left out.
 */
export function hostIndex() {
  const names = new Map<string, string>(),
    short = new Map<string, string | null>(),
    ips = new Map<string, string>();
  for (const a of all<{ id: string; hostnames: string | null; ips: string | null }>(
    "SELECT id, json_extract(data, '$.hostnames') AS hostnames, json_extract(data, '$.ip_addresses') AS ips FROM records WHERE module = 'assets' AND deleted_at IS NULL AND status != 'retired' ORDER BY created_at",
  )) {
    for (const h of list(a.hostnames)) {
      if (!names.has(h)) names.set(h, a.id);
      const s = shortName(h);
      if (s !== h) short.set(s, short.has(s) && short.get(s) !== a.id ? null : a.id);
    }
    for (const ip of list(a.ips)) if (!ips.has(ip)) ips.set(ip, a.id);
  }
  return {
    match(f: { host: string; ip: string }): string | null {
      const h = hostKey(f.host);
      if (h) {
        if (names.has(h)) return names.get(h)!;
        const s = shortName(h);
        if (names.has(s)) return names.get(s)!;
        // Two full names that differ are two hosts: web01 of one domain is not web01 of another.
        if (s === h && short.get(s)) return short.get(s)!;
      }
      const ip = hostKey(f.ip);
      return ip && ips.has(ip) ? ips.get(ip)! : null;
    },
  };
}

/**
 * Matches findings to assets again and links each vulnerability record to the assets its findings are on. Only
 * rows whose asset changes are written. Returns the records whose assets changed.
 */
export function remapFindings(recordIds?: string[]): Set<string> {
  const idx = hostIndex();
  const touched = new Set<string>();
  const rows = recordIds?.length
    ? all<FindingRow>(
        `SELECT * FROM vuln_findings WHERE record_id IN (${recordIds.map(() => '?').join(',')})`,
        ...recordIds,
      )
    : all<FindingRow>('SELECT * FROM vuln_findings');
  tx(() => {
    for (const f of rows) {
      const asset = idx.match(f);
      if (asset === f.asset_record_id) continue;
      run('UPDATE vuln_findings SET asset_record_id = ? WHERE id = ?', asset, f.id);
      if (f.record_id) touched.add(f.record_id);
    }
  });
  linkAssets(recordIds?.length ? recordIds : [...touched]);
  return touched;
}

/** Links each record to the assets of its findings with "affects", unless the two are linked already. */
function linkAssets(recordIds: string[]): void {
  for (const id of recordIds) {
    const rec = one<{ deleted_at: string | null }>('SELECT deleted_at FROM records WHERE id = ?', id);
    if (!rec || rec.deleted_at) continue;
    for (const { asset } of all<{ asset: string }>(
      `SELECT DISTINCT f.asset_record_id AS asset FROM vuln_findings f WHERE f.record_id = ? AND f.asset_record_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM links l WHERE (l.a_id = f.record_id AND l.b_id = f.asset_record_id) OR (l.b_id = f.record_id AND l.a_id = f.asset_record_id))`,
      id,
    )) {
      linkRecords(id, asset, 'affects', systemActor);
    }
  }
}

// ----- computed fields -----

/** The assets a record affects: linked with any relation, or where one of its open findings is. */
function assetsOf(recordId: string): { id: string; internet: boolean }[] {
  return all<{ id: string; internet: number | null }>(
    `SELECT DISTINCT r.id, json_extract(r.data, '$.internet_facing') AS internet FROM records r WHERE r.module = 'assets' AND r.deleted_at IS NULL AND r.status != 'retired' AND (
       r.id IN (SELECT CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END FROM links l WHERE l.a_id = ? OR l.b_id = ?)
       OR r.id IN (SELECT asset_record_id FROM vuln_findings WHERE record_id = ? AND state != 'fixed'))`,
    recordId,
    recordId,
    recordId,
    recordId,
  ).map((a) => ({ id: a.id, internet: !!a.internet }));
}

/**
 * The deadline from the rules: the days for the severity, at most the days for known exploited vulnerabilities, times
 * the factor when an affected asset is reachable from the internet, counted from the first sighting (or from when the
 * record was made). A date set by hand counts when it is earlier.
 */
export function deadline(input: {
  severity: unknown;
  kev: boolean;
  internet: boolean;
  firstSeen: string | null;
  createdAt: string;
  earlier?: unknown;
}): string {
  const s = getSettings().vulnerabilities.sla;
  const base = s.from === 'first_seen' && isDay(input.firstSeen) ? input.firstSeen : dayOf(input.createdAt);
  // Without a severity, or with one the rules do not know, there is no such entry.
  let days = s[String(input.severity) as Severity] ?? s.medium;
  if (input.kev) days = Math.min(days, s.kevDays);
  if (input.internet) days = Math.max(1, Math.ceil(days * s.internetFacingFactor));
  const due = addDays(base, days);
  return isDay(input.earlier) && input.earlier < due ? input.earlier : due;
}

/** Computes the fields of these records (or all) again from findings, catalogue and rules, and stores what changed. */
export function refreshVulnerabilities(ids?: string[]): number {
  type Row = Pick<RecordRow, 'id' | 'ref' | 'title' | 'status' | 'owner_id' | 'created_at' | 'data'>;
  const rows: VulnRow[] = (
    ids?.length
      ? all<Row>(
          `SELECT id, ref, title, status, owner_id, created_at, data FROM records WHERE module = 'vulnerabilities' AND deleted_at IS NULL AND id IN (${ids.map(() => '?').join(',')})`,
          ...ids,
        )
      : all<Row>(
          "SELECT id, ref, title, status, owner_id, created_at, data FROM records WHERE module = 'vulnerabilities' AND deleted_at IS NULL",
        )
  ).map((r) => ({ ...r, data: parse<RecData>(r.data, {}) }));
  let changed = 0;
  tx(() => {
    for (const r of rows) {
      const d = r.data;
      const findings = all<{ state: string; first_seen: string | null; last_seen: string | null }>(
        'SELECT state, first_seen, last_seen FROM vuln_findings WHERE record_id = ?',
        r.id,
      );
      const cves = cvesIn(d.cves);
      const intel = [...catalogOf(cves).values()];
      const patch: Record<string, unknown> = {};
      const firsts = findings
        .map((f) => f.first_seen && dayOf(f.first_seen))
        .filter(isDay)
        .sort();
      // A sighting from the findings moves the first sighting earlier, never later. Without one, the day it was recorded.
      const first = [d.first_seen, firsts[0]].filter(isDay).sort()[0] ?? dayOf(r.created_at);
      patch.first_seen = first;
      patch.affected_count = findings.length ? findings.filter((f) => f.state !== 'fixed').length : null;
      patch.last_seen =
        findings
          .map((f) => f.last_seen && dayOf(f.last_seen))
          .filter(isDay)
          .sort()
          .pop() ?? null;
      const kev = intel.filter((c) => c.kev);
      patch.kev = cves.length ? kev.length > 0 : null;
      patch.kev_due =
        kev
          .map((c) => c.kev!.due)
          .filter(isDay)
          .sort()[0] ?? null;
      const epss = intel.filter((c) => c.epss).sort((a, b) => b.epss!.score - a.epss!.score)[0];
      patch.epss = epss ? epss.epss!.score : null;
      patch.epss_percentile = epss ? epss.epss!.percentile : null;
      // What the NVD says fills what nobody has entered; it never overwrites.
      const scored = intel.filter((c) => c.cvss).sort((a, b) => b.cvss!.score - a.cvss!.score)[0];
      if (scored && typeof d.cvss_score !== 'number') {
        patch.cvss_score = scored.cvss!.score;
        patch.cvss_vector = scored.cvss!.vector;
      }
      const described = intel.find((c) => c.description);
      if (described && !String(d.description ?? '').trim()) patch.description = described.description;
      // A closed record keeps the deadline it had: whether it was fixed in time is measured against it.
      if (!CLOSED.includes(r.status) || !isDay(d.due_date)) {
        patch.due_date = deadline({
          severity: d.severity,
          kev: !!patch.kev,
          internet: assetsOf(r.id).some((a) => a.internet),
          firstSeen: first,
          createdAt: r.created_at,
          earlier: d.due_date_set,
        });
      }
      if (Object.entries(patch).every(([k, v]) => (d[k] ?? null) === (v ?? null))) continue;
      run('UPDATE records SET data = ? WHERE id = ?', JSON.stringify({ ...d, ...patch }), r.id);
      changed++;
    }
  });
  return changed;
}

/**
 * The status follows the findings of a record that has any: all fixed, the record is fixed; one open again after
 * the record was fixed, it is reopened. Records without findings are left to people.
 */
function syncStatus(recordId: string, depth = 0): void {
  const r = one<{ status: string; deleted_at: string | null }>(
    'SELECT status, deleted_at FROM records WHERE id = ?',
    recordId,
  );
  if (!r || r.deleted_at) return;
  const n = one<{ total: number; open: number }>(
    "SELECT COUNT(*) AS total, SUM(state != 'fixed') AS open FROM vuln_findings WHERE record_id = ?",
    recordId,
  )!;
  if (!n.total) return;
  if (!n.open && ['open', 'in_progress', 'reopened'].includes(r.status)) {
    // Fixed on the day the last host was fixed.
    const at = one<{ at: string | null }>(
      'SELECT MAX(fixed_at) AS at FROM vuln_findings WHERE record_id = ?',
      recordId,
    )?.at;
    const last = at && dayOf(at);
    updateRecord(recordId, { status: 'fixed', data: isDay(last) ? { fixed_on: last } : {} }, systemActor, {
      depth: depth + 1,
    });
  } else if (n.open && r.status === 'fixed')
    updateRecord(recordId, { status: 'reopened', data: { fixed_on: null } }, systemActor, { depth: depth + 1 });
}

// ----- findings by hand -----

export type FindingInput = {
  host?: unknown;
  ip?: unknown;
  port?: unknown;
  protocol?: unknown;
  output?: unknown;
  first_seen?: unknown;
};
const str = (v: unknown, max: number) =>
  String(v ?? '')
    .trim()
    .slice(0, max);

function cleanFinding(input: FindingInput) {
  const host = hostKey(str(input.host, 255)),
    ip = str(input.ip, 64);
  if (!host && !ip) throw badRequest('Give a host name or an IP address');
  if (ip && !/^[0-9a-f.:/]+$/i.test(ip)) throw badRequest('The IP address is not valid');
  const portRaw = str(input.port, 20);
  const [port, protoFromPort] = portRaw.includes('/') ? portRaw.split('/') : [portRaw, ''];
  if (port && !/^\d{1,5}$/.test(port)) throw badRequest('The port is a number');
  const first = str(input.first_seen, 10);
  return {
    host,
    ip,
    port,
    protocol: (str(input.protocol, 10) || protoFromPort).toLowerCase(),
    output: str(input.output, 8000),
    first_seen: isDay(first) ? first : null,
  };
}

const keyOf = (recordId: string, f: { host: string; ip: string; port: string; protocol: string }) =>
  [recordId, f.host, f.ip.toLowerCase(), f.port, f.protocol].join('|');

/** Adds a host to a record (a test, a notice, or something found by hand). The same host and port again only reopens it. */
export function addFinding(recordId: string, input: FindingInput, actor: Actor): FindingRow {
  const rec = getRecord(recordId, 'vulnerabilities');
  const f = cleanFinding(input);
  const key = keyOf(rec.id, f);
  const day = today();
  const existing = one<FindingRow>("SELECT * FROM vuln_findings WHERE source = 'manual' AND source_key = ?", key);
  const id = existing?.id ?? uuid();
  tx(() => {
    if (existing)
      run(
        "UPDATE vuln_findings SET state = CASE WHEN state = 'fixed' THEN 'reopened' ELSE state END, fixed_at = NULL, last_seen = ?, output = CASE WHEN ? != '' THEN ? ELSE output END WHERE id = ?",
        day,
        f.output,
        f.output,
        id,
      );
    else {
      run(
        `INSERT INTO vuln_findings (id, source, source_key, record_id, host, ip, port, protocol, cves, severity, cvss, state, first_seen, last_seen, output, created_at)
           VALUES (?, 'manual', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
        id,
        key,
        rec.id,
        f.host,
        f.ip,
        f.port,
        f.protocol,
        JSON.stringify(cvesIn(rec.data.cves)),
        String(rec.data.severity ?? 'medium'),
        typeof rec.data.cvss_score === 'number' ? rec.data.cvss_score : null,
        f.first_seen ?? day,
        day,
        f.output,
        now(),
      );
    }
    audit({
      actor,
      action: 'vulnerability.host_added',
      entityType: 'vulnerabilities',
      entityId: rec.id,
      summary: `${rec.ref}: ${f.host || f.ip}${f.port ? `:${f.port}` : ''}`,
    });
  });
  afterFindings([rec.id]);
  return one<FindingRow>('SELECT * FROM vuln_findings WHERE id = ?', id)!;
}

function findingWithRecord(id: string): FindingRow & { record: VulnRow } {
  const f = one<FindingRow>('SELECT * FROM vuln_findings WHERE id = ?', id);
  if (!f || !f.record_id) throw notFound('Finding not found');
  return { ...f, record: getRecord(f.record_id, 'vulnerabilities') };
}

/** Marks a host fixed or open again. */
export function setFindingState(id: string, state: unknown, actor: Actor): FindingRow {
  if (state !== 'fixed' && state !== 'open') throw badRequest('state must be fixed or open');
  const f = findingWithRecord(id);
  if ((state === 'fixed') === (f.state === 'fixed')) return f;
  tx(() => {
    run(
      'UPDATE vuln_findings SET state = ?, fixed_at = ? WHERE id = ?',
      state === 'fixed' ? 'fixed' : 'reopened',
      state === 'fixed' ? now() : null,
      id,
    );
    audit({
      actor,
      action: state === 'fixed' ? 'vulnerability.host_fixed' : 'vulnerability.host_reopened',
      entityType: 'vulnerabilities',
      entityId: f.record.id,
      summary: `${f.record.ref}: ${f.host || f.ip}`,
    });
  });
  afterFindings([f.record.id]);
  return one<FindingRow>('SELECT * FROM vuln_findings WHERE id = ?', id)!;
}

export function deleteFinding(id: string, actor: Actor): void {
  const f = findingWithRecord(id);
  tx(() => {
    run('DELETE FROM vuln_findings WHERE id = ?', id);
    audit({
      actor,
      action: 'vulnerability.host_removed',
      entityType: 'vulnerabilities',
      entityId: f.record.id,
      summary: `${f.record.ref}: ${f.host || f.ip}`,
    });
  });
  afterFindings([f.record.id]);
}

/** After findings changed: assets, computed fields, status. */
export function afterFindings(ids: string[]): void {
  remapFindings(ids);
  refreshVulnerabilities(ids);
  for (const id of ids) syncStatus(id);
}

// ----- views -----

/** The hosts of a record. An asset is named only to people who may read it. */
export function findingsOf(recordId: string, viewer: Viewer) {
  const seen = new Map<string, boolean>();
  const readable = (id: string) => {
    if (!seen.has(id)) seen.set(id, mayRead(viewer, id));
    return seen.get(id)!;
  };
  return all<FindingRow & { asset_ref: string | null; asset_title: string | null }>(
    `SELECT f.*, a.ref AS asset_ref, a.title AS asset_title FROM vuln_findings f LEFT JOIN records a ON a.id = f.asset_record_id AND a.deleted_at IS NULL
     WHERE f.record_id = ? ORDER BY f.state = 'fixed', f.host, f.ip, f.port`,
    recordId,
  ).map((f) => ({
    id: f.id,
    host: f.host,
    ip: f.ip,
    port: f.port,
    protocol: f.protocol,
    state: f.state,
    severity: f.severity,
    firstSeen: f.first_seen,
    lastSeen: f.last_seen,
    fixedAt: f.fixed_at,
    output: f.output,
    asset:
      f.asset_record_id && f.asset_ref && readable(f.asset_record_id)
        ? { id: f.asset_record_id, ref: f.asset_ref, title: f.asset_title }
        : null,
  }));
}

/** The CVE details of a record, from the catalogue. CVEs not known yet are looked up when the NVD is on. */
export async function intelOf(recordId: string) {
  const rec = getRecord(recordId, 'vulnerabilities');
  const cves = cvesIn(rec.data.cves);
  const known = catalogOf(cves);
  const on = feedsOn();
  if (on.nvd)
    for (const c of cves.filter((x) => !known.get(x)?.nvdFetchedAt).slice(0, 3)) {
      try {
        await lookupCve(c);
      } catch {
        /* shown as not looked up */
      }
    }
  const after = catalogOf(cves);
  if (after.size !== known.size || on.nvd) refreshVulnerabilities([rec.id]);
  return {
    feeds: on,
    items: cves.map((cve) => after.get(cve) ?? { cve, url: `https://nvd.nist.gov/vuln/detail/${cve}`, missing: true }),
  };
}

/** For the asset page: the vulnerability records that affect it, and its open findings. */
export function assetVulnerabilities(assetId: string, viewer: Viewer): AssetVulnerabilities {
  const vis = visibleSql(viewer, 'r');
  const records = all<
    Pick<RecordRow, 'id' | 'ref' | 'title' | 'status'> & {
      severity: string | null;
      due_date: string | null;
      kev: number | null;
      hosts: number;
    }
  >(
    `SELECT r.id, r.ref, r.title, r.status, json_extract(r.data, '$.severity') AS severity, json_extract(r.data, '$.due_date') AS due_date, json_extract(r.data, '$.kev') AS kev,
       (SELECT COUNT(*) FROM vuln_findings f WHERE f.record_id = r.id AND f.asset_record_id = ? AND f.state != 'fixed') AS hosts
     FROM records r WHERE r.module = 'vulnerabilities' AND r.deleted_at IS NULL AND ${vis.sql} AND (
       r.id IN (SELECT CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END FROM links l WHERE l.a_id = ? OR l.b_id = ?)
       OR r.id IN (SELECT record_id FROM vuln_findings WHERE asset_record_id = ?))`,
    assetId,
    ...vis.params,
    assetId,
    assetId,
    assetId,
    assetId,
  )
    .map((r) => ({ ...r, kev: !!r.kev, open: !CLOSED.includes(r.status) }))
    .sort(
      (a, b) =>
        Number(b.open) - Number(a.open) ||
        rank(b.severity) - rank(a.severity) ||
        String(a.due_date ?? '9').localeCompare(String(b.due_date ?? '9')),
    );
  const counts = Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Record<Severity, number>;
  for (const f of all<{ severity: string; n: number }>(
    "SELECT severity, COUNT(*) AS n FROM vuln_findings WHERE asset_record_id = ? AND state != 'fixed' GROUP BY severity",
    assetId,
  )) {
    if (f.severity in counts) counts[f.severity as Severity] = f.n;
  }
  return { records, openFindings: counts };
}

/** Hosts with open findings that match no asset: what the asset inventory misses (A.5.9). */
export function unmappedHosts(viewer: Viewer) {
  const vis = visibleSql(viewer, 'r');
  return all<{ host: string; ip: string; findings: number; records: number; severity: string }>(
    `SELECT f.host AS host, f.ip AS ip, COUNT(*) AS findings, COUNT(DISTINCT f.record_id) AS records,
       CASE MAX(CASE f.severity WHEN 'critical' THEN 3 WHEN 'high' THEN 2 WHEN 'medium' THEN 1 ELSE 0 END) WHEN 3 THEN 'critical' WHEN 2 THEN 'high' WHEN 1 THEN 'medium' ELSE 'low' END AS severity
     FROM vuln_findings f JOIN records r ON r.id = f.record_id
     WHERE f.asset_record_id IS NULL AND f.state != 'fixed' AND r.deleted_at IS NULL AND ${vis.sql}
     GROUP BY lower(f.host), f.ip ORDER BY MAX(CASE f.severity WHEN 'critical' THEN 3 WHEN 'high' THEN 2 WHEN 'medium' THEN 1 ELSE 0 END) DESC, f.host, f.ip`,
    ...vis.params,
  );
}

const ASSET_TYPES = ['hardware', 'infrastructure', 'application', 'service'];
/** Creates an asset for a host that is not in the register, and matches the findings to it. */
export function createAssetForHost(
  input: { host?: unknown; ip?: unknown; type?: unknown; title?: unknown },
  actor: Actor,
) {
  const host = hostKey(str(input.host, 255)),
    ip = str(input.ip, 64);
  if (!host && !ip) throw badRequest('Give a host name or an IP address');
  const type = ASSET_TYPES.includes(String(input.type)) ? String(input.type) : 'hardware';
  const title = str(input.title, 300) || host || ip;
  const asset = createRecord(
    'assets',
    { title, status: 'active', owner_id: actor.id, data: { type, hostnames: host || null, ip_addresses: ip || null } },
    actor,
  );
  const touched = remapFindings();
  refreshVulnerabilities([...touched]);
  return asset;
}

/** Figures for the dashboard, the MCP tools and reports, over the records the viewer may see. */
export function vulnerabilitySummary(viewer: Viewer) {
  const vis = visibleSql(viewer, 'r');
  type Dates = { first_seen?: string | null; fixed_on?: string | null; due_date?: string | null };
  const rows = all<Pick<RecordRow, 'id' | 'status' | 'data'>>(
    `SELECT r.id, r.status, r.data FROM records r WHERE r.module = 'vulnerabilities' AND r.deleted_at IS NULL AND ${vis.sql}`,
    ...vis.params,
  ).map((r) => ({ status: r.status, d: parse<RecData & Dates>(r.data, {}) }));
  const day = today();
  const open = rows.filter((r) => !CLOSED.includes(r.status));
  const bySeverity = Object.fromEntries(SEVERITIES.map((s) => [s, open.filter((r) => r.d.severity === s).length]));
  const since = addDays(day, -90);
  const fixed = rows.filter((r) => r.status === 'fixed' && isDay(r.d.fixed_on) && r.d.fixed_on >= since);
  // Every record in `fixed` has a day in fixed_on, which the compiler does not carry over from the filter.
  const days = fixed
    .filter((r) => isDay(r.d.first_seen))
    .map((r) => (Date.parse(r.d.fixed_on!) - Date.parse(r.d.first_seen!)) / 86_400_000)
    .sort((a, b) => a - b);
  return {
    open: open.length,
    bySeverity,
    overdue: open.filter((r) => isDay(r.d.due_date) && r.d.due_date < day).length,
    dueSoon: open.filter((r) => isDay(r.d.due_date) && r.d.due_date >= day && r.d.due_date <= addDays(day, 7)).length,
    kevOpen: open.filter((r) => r.d.kev === true).length,
    accepted: rows.filter((r) => r.status === 'risk_accepted').length,
    fixedLast90: fixed.length,
    withinSlaLast90: fixed.length
      ? Math.round(
          (1000 * fixed.filter((r) => isDay(r.d.due_date) && r.d.fixed_on! <= r.d.due_date).length) / fixed.length,
        ) / 10
      : null,
    medianDaysToFix: days.length
      ? Math.round(
          days.length % 2 ? days[(days.length - 1) / 2] : (days[days.length / 2 - 1] + days[days.length / 2]) / 2,
        )
      : null,
    unmappedHosts: unmappedHosts(viewer).length,
    feeds: feedsOn(),
  };
}

// ----- import of a penetration test or a list of findings -----

const ALIASES: Record<string, string[]> = {
  title: ['title', 'name', 'finding', 'vulnerability', 'titel', 'befund', 'schwachstelle', 'bezeichnung'],
  cves: ['cve', 'cves', 'cve id', 'cve ids', 'cve-id', 'cve-nummer'],
  severity: ['severity', 'risk', 'rating', 'risiko', 'schweregrad', 'kritikalität', 'kritikalitaet', 'stufe'],
  host: ['host', 'hostname', 'host name', 'fqdn', 'system', 'server', 'dns name', 'hostnamen'],
  ip: ['ip', 'ip address', 'ip-address', 'ip-adresse', 'ip adresse', 'address', 'adresse'],
  port: ['port', 'ports'],
  protocol: ['protocol', 'protokoll'],
  description: ['description', 'beschreibung', 'details', 'synopsis'],
  solution: [
    'solution',
    'remediation',
    'recommendation',
    'fix',
    'lösung',
    'loesung',
    'empfehlung',
    'massnahme',
    'behebung',
  ],
  first_seen: ['first seen', 'found', 'found on', 'date', 'gefunden', 'gefunden am', 'datum', 'erstmals gesehen'],
  cvss: ['cvss', 'cvss score', 'cvss base score', 'cvss-wert', 'score'],
};
const SEVERITY_WORDS: Record<string, Severity | 'skip'> = {
  critical: 'critical',
  kritisch: 'critical',
  high: 'high',
  hoch: 'high',
  medium: 'medium',
  moderate: 'medium',
  mittel: 'medium',
  low: 'low',
  tief: 'low',
  niedrig: 'low',
  gering: 'low',
  info: 'skip',
  informational: 'skip',
  information: 'skip',
  none: 'skip',
  keine: 'skip',
  keiner: 'skip',
};
const severityFrom = (v: string): Severity | 'skip' | null => {
  const t = v.trim().toLowerCase();
  if (t in SEVERITY_WORDS) return SEVERITY_WORDS[t];
  const n = Number(t.replace(',', '.'));
  if (t && Number.isFinite(n) && n >= 0 && n <= 10)
    return n >= 9 ? 'critical' : n >= 7 ? 'high' : n >= 4 ? 'medium' : n > 0 ? 'low' : 'skip';
  return null;
};
const dayFrom = (v: string): string | null => {
  const t = v.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(t);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
};

export type ImportLine = FindingsImportLine;
const SOURCES = ['pentest', 'manual', 'supplier', 'cert'];

/**
 * A list of findings as CSV, typically a penetration test report: one line per finding and host. Lines with the
 * same title and CVEs make one record; a record that is still open with the same CVEs (or, without CVEs, the same
 * title) gets the hosts added. Informational lines are left out. With dryRun nothing is saved.
 */
export function importFindings(
  input: { csv?: unknown; source?: unknown; dryRun?: unknown },
  user: AuthUser,
  actor: Actor,
): FindingsImport {
  if (typeof input.csv !== 'string' || !input.csv.trim()) throw badRequest('csv is required');
  const source = SOURCES.includes(String(input.source)) ? String(input.source) : 'pentest';
  const dry = input.dryRun !== false;
  const rows = parseCsv(input.csv);
  if (rows.length < 2) throw badRequest('The file needs a header line and at least one line of findings');
  if (rows.length - 1 > MAX_IMPORT_ROWS) throw badRequest(`At most ${MAX_IMPORT_ROWS} lines at a time`);
  const header = rows[0].map((h) =>
    h
      .trim()
      .toLowerCase()
      .replace(/^\ufeff/, '')
      // A heading may stand on two lines.
      .replace(/\s+/g, ' '),
  );
  const col = Object.fromEntries(
    Object.entries(ALIASES).map(([k, names]) => [k, header.findIndex((h) => names.includes(h))]),
  ) as Record<string, number>;
  if (col.title < 0 && col.cves < 0) throw badRequest('The file needs a column "title" (or "cve")');
  if (col.severity < 0 && col.cvss < 0) throw badRequest('The file needs a column "severity" (or "cvss")');
  const cell = (r: string[], k: string) => (col[k] >= 0 ? String(r[col[k]] ?? '').trim() : '');

  type Group = {
    key: string;
    title: string;
    cves: string[];
    severity: Severity;
    description: string;
    solution: string;
    cvss: number | null;
    first: string | null;
    lines: number[];
    hosts: ReturnType<typeof cleanFinding>[];
    existing: { id: string; ref: string } | null;
  };
  const groups = new Map<string, Group>();
  const lines: ImportLine[] = [];
  const openRecords = all<{ id: string; ref: string; title: string; cves: string | null }>(
    "SELECT id, ref, title, json_extract(data, '$.cves') AS cves FROM records WHERE module = 'vulnerabilities' AND deleted_at IS NULL AND status IN ('open', 'in_progress', 'reopened')",
  );
  const findExisting = (title: string, cves: string[]) => {
    const key = cves.slice().sort().join(',');
    return (
      openRecords.find((r) =>
        key
          ? cvesIn(r.cves).sort().join(',') === key
          : !cvesIn(r.cves).length && r.title.trim().toLowerCase() === title.toLowerCase(),
      ) ?? null
    );
  };
  rows.slice(1).forEach((r, i) => {
    const line = i + 2;
    if (r.every((c) => !String(c ?? '').trim())) return;
    const cves = cvesIn(cell(r, 'cves'));
    const title = (cell(r, 'title') || cves.join(', ')).slice(0, 300);
    const cvssRaw = cell(r, 'cvss');
    const cvss =
      cvssRaw && Number.isFinite(Number(cvssRaw.replace(',', '.'))) ? Number(cvssRaw.replace(',', '.')) : null;
    const sev = severityFrom(cell(r, 'severity') || (cvss !== null ? String(cvss) : ''));
    const host = cell(r, 'host'),
      ip = cell(r, 'ip');
    const base = {
      line,
      title,
      severity: sev && sev !== 'skip' ? sev : null,
      host: host || ip,
      ref: null as string | null,
    };
    if (!title) {
      lines.push({ ...base, action: 'error', note: 'No title and no CVE' });
      return;
    }
    if (!sev) {
      lines.push({ ...base, action: 'error', note: `Unknown severity "${cell(r, 'severity')}"` });
      return;
    }
    if (sev === 'skip') {
      lines.push({ ...base, action: 'skip', note: 'Informational' });
      return;
    }
    if (cvss !== null && (cvss < 0 || cvss > 10)) {
      lines.push({ ...base, action: 'error', note: 'The CVSS score is between 0 and 10' });
      return;
    }
    let finding: ReturnType<typeof cleanFinding> | null = null;
    if (host || ip) {
      try {
        finding = cleanFinding({
          host,
          ip,
          port: cell(r, 'port'),
          protocol: cell(r, 'protocol'),
          first_seen: dayFrom(cell(r, 'first_seen')) ?? undefined,
        });
      } catch (err) {
        lines.push({ ...base, action: 'error', note: (err as Error).message });
        return;
      }
    }
    const key = `${title.toLowerCase()}|${cves.slice().sort().join(',')}`;
    let g = groups.get(key);
    if (!g) {
      const existing = findExisting(title, cves);
      g = {
        key,
        title,
        cves,
        severity: sev,
        description: '',
        solution: '',
        cvss: null,
        first: null,
        lines: [],
        hosts: [],
        existing: existing ? { id: existing.id, ref: existing.ref } : null,
      };
      groups.set(key, g);
    }
    if (rank(sev) > rank(g.severity)) g.severity = sev;
    g.description ||= cell(r, 'description').slice(0, 8000);
    g.solution ||= cell(r, 'solution').slice(0, 8000);
    if (cvss !== null && (g.cvss === null || cvss > g.cvss)) g.cvss = cvss;
    const first = dayFrom(cell(r, 'first_seen'));
    if (first && (!g.first || first < g.first)) g.first = first;
    if (finding) g.hosts.push(finding);
    g.lines.push(line);
    lines.push({
      ...base,
      action: g.existing ? 'add' : 'create',
      ref: g.existing?.ref ?? null,
      note: g.existing ? `Hosts added to ${g.existing.ref}` : '',
    });
  });
  lines.sort((a, b) => a.line - b.line);
  const summary = {
    create: [...groups.values()].filter((g) => !g.existing).length,
    update: [...groups.values()].filter((g) => g.existing).length,
    hosts: [...groups.values()].reduce((n, g) => n + g.hosts.length, 0),
    skipped: lines.filter((l) => l.action === 'skip').length,
    errors: lines.filter((l) => l.action === 'error').length,
  };
  if (dry) return { dryRun: true, summary, lines };
  if (summary.errors)
    throw badRequest('Correct the lines with errors first, or remove them', {
      lines: lines.filter((l) => l.action === 'error'),
    });
  if (!groups.size) throw badRequest('There is nothing to import');

  const importId = uuid();
  const idx = hostIndex();
  const fallbackOwner = (() => {
    const id = getSettings().vulnerabilities.defaultOwnerId;
    return id && one('SELECT 1 FROM users WHERE id = ? AND active = 1', id) ? id : user.id || null;
  })();
  const touched: string[] = [];
  tx(() => {
    run(
      "INSERT INTO vuln_imports (id, source, started_at, status, actor) VALUES (?, 'csv', ?, 'running', ?)",
      importId,
      now(),
      actor.label,
    );
    for (const g of groups.values()) {
      let recordId = g.existing?.id;
      if (!recordId) {
        const asset = g.hosts.map((h) => idx.match(h)).find(Boolean);
        const owner = asset
          ? (one<{ owner_id: string | null }>('SELECT owner_id FROM records WHERE id = ?', asset)?.owner_id ??
            fallbackOwner)
          : fallbackOwner;
        const rec = createRecord(
          'vulnerabilities',
          {
            title: g.title,
            owner_id: owner,
            data: {
              cves: g.cves.join(', ') || null,
              severity: g.severity,
              source,
              description: g.description || null,
              solution: g.solution || null,
              cvss_score: g.cvss,
              first_seen: g.first,
            },
          },
          actor,
          { bulk: true },
        );
        recordId = rec.id;
        for (const l of lines) if (g.lines.includes(l.line)) l.ref = rec.ref;
      }
      touched.push(recordId);
      for (const h of g.hosts) {
        const key = keyOf(recordId, h);
        const day = h.first_seen ?? g.first ?? today();
        run(
          `INSERT INTO vuln_findings (id, source, source_key, record_id, host, ip, port, protocol, cves, severity, cvss, state, first_seen, last_seen, output, import_id, created_at)
             VALUES (?, 'manual', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, '', ?, ?)
             ON CONFLICT(source, source_key) DO UPDATE SET state = CASE WHEN vuln_findings.state = 'fixed' THEN 'reopened' ELSE vuln_findings.state END, fixed_at = NULL, last_seen = excluded.last_seen, import_id = excluded.import_id`,
          uuid(),
          key,
          recordId,
          h.host,
          h.ip,
          h.port,
          h.protocol,
          JSON.stringify(g.cves),
          g.severity,
          g.cvss,
          day,
          today(),
          importId,
          now(),
        );
      }
    }
    const counts = {
      records_created: summary.create,
      records_updated: summary.update,
      hosts: summary.hosts,
      skipped: summary.skipped,
    };
    run(
      "UPDATE vuln_imports SET finished_at = ?, status = 'done', counts = ? WHERE id = ?",
      now(),
      JSON.stringify(counts),
      importId,
    );
    // One entry for the run, with counts: the records have their own entries, the hosts are not worth one each.
    audit({
      actor,
      action: 'vulnerability.imported',
      entityType: 'vulnerabilities',
      entityId: null,
      summary: `Findings imported (${source}): ${summary.create} new, ${summary.update} updated, ${summary.hosts} hosts`,
      details: { import: importId, source, ...counts },
    });
  });
  afterFindings(touched);
  return { dryRun: false, summary, lines, import: importId };
}

// ----- events and the daily run -----

/** Whether an approved exception that has not ended exempts this record. */
const acceptedBy = (recordId: string, except?: string) =>
  one<{ id: string }>(
    `SELECT e.id FROM links l JOIN records e ON e.id = CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END
   WHERE (l.a_id = ? OR l.b_id = ?) AND l.relation = 'exempts' AND e.module = 'exceptions' AND e.deleted_at IS NULL AND e.status = 'approved'
     AND COALESCE(json_extract(e.data, '$.valid_until'), '9999') >= ? AND e.id != ?`,
    recordId,
    recordId,
    recordId,
    today(),
    except ?? '',
  );

function exemptedBy(exceptionId: string): { id: string; status: string }[] {
  return all<{ id: string; status: string }>(
    `SELECT r.id, r.status FROM links l JOIN records r ON r.id = CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END
     WHERE (l.a_id = ? OR l.b_id = ?) AND l.relation = 'exempts' AND r.module = 'vulnerabilities' AND r.deleted_at IS NULL`,
    exceptionId,
    exceptionId,
    exceptionId,
  );
}

/** An approved exception accepts the risk of the vulnerabilities it exempts. */
function acceptThrough(exceptionId: string, depth: number): void {
  for (const v of exemptedBy(exceptionId)) {
    if (!CLOSED.includes(v.status))
      updateRecord(v.id, { status: 'risk_accepted' }, systemActor, { depth: depth + 1, decided: true });
  }
}

/** Without an exception in force the risk is not accepted any more: open again, or fixed when every host is by now. */
function reopenAccepted(id: string, depth: number, except?: string): void {
  const v = one<{ status: string }>(
    "SELECT status FROM records WHERE id = ? AND module = 'vulnerabilities' AND deleted_at IS NULL",
    id,
  );
  if (v?.status !== 'risk_accepted' || acceptedBy(id, except)) return;
  updateRecord(id, { status: 'open' }, systemActor, { depth: depth + 1 });
  syncStatus(id, depth + 1);
}

async function onEvent(e: AppEvent): Promise<void> {
  if (e.type === 'record.created' && e.record.module === 'vulnerabilities') {
    remapFindings([e.record.id]);
    refreshVulnerabilities([e.record.id]);
    if (!e.bulk && feedsOn().nvd)
      await nvdQueue(cvesIn(e.record.data.cves).slice(0, 3))
        .then((n) => {
          if (n) refreshVulnerabilities([e.record.id]);
        })
        .catch(() => 0);
  }
  if (e.type === 'record.updated' && e.record.module === 'vulnerabilities') {
    const c = e.changes;
    if (c.status) {
      if (e.record.status === 'fixed') {
        // The hosts are fixed with the record.
        run(
          "UPDATE vuln_findings SET state = 'fixed', fixed_at = ? WHERE record_id = ? AND state != 'fixed'",
          now(),
          e.record.id,
        );
        if (!isDay(e.record.data.fixed_on))
          updateRecord(e.record.id, { data: { fixed_on: today() } }, systemActor, { depth: e.depth + 1 });
      }
    }
    refreshVulnerabilities([e.record.id]);
    if (c.cves && !e.bulk && feedsOn().nvd)
      await nvdQueue(cvesIn(e.record.data.cves).slice(0, 3))
        .then((n) => {
          if (n) refreshVulnerabilities([e.record.id]);
        })
        .catch(() => 0);
  }
  if (e.type === 'record.updated' && e.record.module === 'exceptions') {
    // A record restored from the recycle bin comes without changes: an approved exception is in force again.
    if (e.record.status === 'approved' && (e.changes.status || !Object.keys(e.changes).length))
      acceptThrough(e.record.id, e.depth);
    else if (e.changes.status && e.previous.status === 'approved')
      for (const v of exemptedBy(e.record.id)) reopenAccepted(v.id, e.depth, e.record.id);
  }
  if (e.type === 'record.deleted' && e.record.module === 'exceptions')
    for (const v of exemptedBy(e.record.id)) reopenAccepted(v.id, e.depth, e.record.id);
  if (e.type === 'link.changed' && e.relation === 'exempts') {
    // Taken off its exception. While the link is there, the status of the exception decides.
    const vulnerability = [e.a, e.b].find((r) => r.module === 'vulnerabilities'),
      exception = [e.a, e.b].find((r) => r.module === 'exceptions');
    if (vulnerability && exception && !exemptedBy(exception.id).some((v) => v.id === vulnerability.id))
      reopenAccepted(vulnerability.id, e.depth, exception.id);
  }
  // Host names, addresses and whether an asset faces the internet change which findings it has and how fast they are due.
  if ((e.type === 'record.created' || e.type === 'record.updated') && e.record.module === 'assets') {
    const c = e.type === 'record.updated' ? e.changes : null;
    if (!c || c.hostnames || c.ip_addresses || c.status) refreshVulnerabilities([...remapFindings()]);
    if (c?.internet_facing) refreshVulnerabilities(vulnerabilitiesOfAsset(e.record.id));
  }
  if (e.type === 'record.deleted' && e.record.module === 'assets') refreshVulnerabilities([...remapFindings()]);
  if (e.type === 'link.changed' && [e.a.module, e.b.module].includes('vulnerabilities')) {
    refreshVulnerabilities([e.a, e.b].filter((r) => r.module === 'vulnerabilities').map((r) => r.id));
  }
}

function vulnerabilitiesOfAsset(assetId: string): string[] {
  return all<{ id: string }>(
    `SELECT DISTINCT r.id FROM records r WHERE r.module = 'vulnerabilities' AND r.deleted_at IS NULL AND (
       r.id IN (SELECT CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END FROM links l WHERE l.a_id = ? OR l.b_id = ?)
       OR r.id IN (SELECT record_id FROM vuln_findings WHERE asset_record_id = ?))`,
    assetId,
    assetId,
    assetId,
    assetId,
  ).map((r) => r.id);
}

/** The CVEs of open records. */
const openCves = () => [
  ...new Set(
    all<{ cves: string | null }>(
      "SELECT json_extract(data, '$.cves') AS cves FROM records WHERE module = 'vulnerabilities' AND deleted_at IS NULL AND status IN ('open', 'in_progress', 'reopened')",
    ).flatMap((r) => cvesIn(r.cves)),
  ),
];

/**
 * Part of the scheduler: the KEV catalogue and EPSS once a day, the NVD for CVEs of open records not looked up for a
 * week (as many as its rate allows in one go), then the computed fields of all records, because deadlines move with
 * the catalogue. A failing source is noted on the settings page and does not stop the others.
 */
export async function vulnerabilityHousekeeping(force = false): Promise<void> {
  const cves = openCves();
  await refreshKev(force).catch(() => null);
  await refreshEpss(cves, force).catch(() => null);
  await nvdQueue(cves).catch(() => 0);
  refreshVulnerabilities();
}

let ready = false;
export function initVulnerabilities(): void {
  if (!ready) {
    subscribe(onEvent);
    ready = true;
  }
}
