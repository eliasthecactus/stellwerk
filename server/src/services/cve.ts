/**
 * What public sources know about a CVE: the NVD (description, CVSS, CWE, references), the CISA catalogue of known
 * exploited vulnerabilities (KEV) and the exploit prediction of FIRST (EPSS). All three are off until an administrator
 * switches them on, because the server must then reach the internet. Only CVE IDs, or the words someone searches for,
 * are ever sent; never a host name, an address or anything else about the organisation.
 *
 * Answers are kept in cve_catalog. The NVD is asked again after 7 days at the earliest, and never faster than it
 * allows: 5 requests in 30 seconds without an API key, 50 with one.
 */
import { today } from '../day.js';
import { all, one, parse, run, tx } from '../db.js';
import { HttpError, badRequest } from '../http.js';
import { getSettings } from './settings.js';

export const CVE_RE = /^CVE-\d{4}-\d{4,7}$/;
export const normalCve = (v: unknown) =>
  String(v ?? '')
    .trim()
    .toUpperCase();
/** The CVE IDs in a field, without repeats. */
export const cvesIn = (v: unknown): string[] => [
  ...new Set(
    String(v ?? '')
      .split(/[\s,;]+/)
      .map(normalCve)
      .filter((c) => CVE_RE.test(c)),
  ),
];

const DAY = 86_400_000;
const NVD_MAX_AGE = 7 * DAY;
const now = () => new Date().toISOString();

let endpoints = {
  nvd: 'https://services.nvd.nist.gov/rest/json/cves/2.0',
  kev: 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json',
  epss: 'https://api.first.org/data/v1/epss',
};
const DEFAULT_ENDPOINTS = { ...endpoints };
/** For tests: where the sources are. Null puts the public addresses back. */
export const setFeedEndpoints = (e: Partial<typeof endpoints> | null) => {
  endpoints = e ? { ...endpoints, ...e } : { ...DEFAULT_ENDPOINTS };
};

type Clock = { now: () => number; sleep: (ms: number) => Promise<void> };
const realClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };
let clock = realClock;
/** For tests: a clock that does not really wait. */
export const setFeedClock = (c: Clock | null) => {
  clock = c ?? realClock;
  calls.length = 0;
};

const feeds = () => getSettings().vulnerabilities.feeds;
export const feedsOn = () => {
  const f = feeds();
  return { nvd: f.nvd.enabled, kev: f.kev.enabled, epss: f.epss.enabled };
};

// ----- the NVD rate -----

const calls: number[] = [];
const WINDOW = 30_000;
/** Waits until one more request to the NVD stays within its rate. */
async function nvdTurn(): Promise<void> {
  const limit = feeds().nvd.apiKey ? 50 : 5;
  for (;;) {
    const t = clock.now();
    while (calls.length && calls[0] <= t - WINDOW) calls.shift();
    if (calls.length < limit) {
      calls.push(t);
      return;
    }
    await clock.sleep(calls[0] + WINDOW - t + 50);
  }
}

async function fetchJson<T>(name: string, url: string, headers: Record<string, string> = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { accept: 'application/json', ...headers },
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new HttpError(
      502,
      (err as Error)?.name === 'TimeoutError'
        ? `${name} did not answer in time`
        : `${name} could not be reached. The server needs access to the internet for it.`,
    );
  }
  const raw = await res.text();
  if (res.status === 403 && name === 'The NVD')
    throw new HttpError(502, 'The NVD refused the request (403): the API key is wrong, or too many requests were sent');
  if (!res.ok) throw new HttpError(502, `${name} answered with an error (${res.status}): ${raw.slice(0, 160)}`);
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new HttpError(502, `${name} did not answer with JSON`);
  }
}

function noteFeed(name: string, ok: boolean, message: string, count?: number) {
  run(
    `INSERT INTO vuln_feeds (name, fetched_at, ok, message, count) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET fetched_at = excluded.fetched_at, ok = excluded.ok, message = excluded.message, count = CASE WHEN excluded.count < 0 THEN vuln_feeds.count ELSE excluded.count END`,
    name,
    now(),
    ok ? 1 : 0,
    message.slice(0, 300),
    count ?? -1,
  );
}

// ----- the catalogue -----

type CatalogRow = {
  cve: string;
  published: string | null;
  modified: string | null;
  description: string;
  cvss_score: number | null;
  cvss_vector: string | null;
  cvss_version: string | null;
  cwe: string;
  refs: string;
  nvd_fetched_at: string | null;
  kev: number;
  kev_name: string | null;
  kev_added: string | null;
  kev_due: string | null;
  kev_ransomware: string | null;
  epss: number | null;
  epss_percentile: number | null;
  epss_date: string | null;
};
export type CveInfo = {
  cve: string;
  published: string | null;
  modified: string | null;
  description: string;
  cvss: { score: number; vector: string | null; version: string | null } | null;
  cwe: string[];
  references: { url: string; tags: string[] }[];
  kev: { name: string | null; added: string | null; due: string | null; ransomware: string | null } | null;
  epss: { score: number; percentile: number | null; date: string | null } | null;
  nvdFetchedAt: string | null;
  url: string;
};

const view = (r: CatalogRow): CveInfo => ({
  cve: r.cve,
  published: r.published,
  modified: r.modified,
  description: r.description,
  cvss: r.cvss_score === null ? null : { score: r.cvss_score, vector: r.cvss_vector, version: r.cvss_version },
  cwe: parse<string[]>(r.cwe, []),
  references: parse<{ url: string; tags: string[] }[]>(r.refs, []),
  kev: r.kev ? { name: r.kev_name, added: r.kev_added, due: r.kev_due, ransomware: r.kev_ransomware } : null,
  epss: r.epss === null ? null : { score: r.epss, percentile: r.epss_percentile, date: r.epss_date },
  nvdFetchedAt: r.nvd_fetched_at,
  url: `https://nvd.nist.gov/vuln/detail/${r.cve}`,
});

const rowOf = (cve: string) => one<CatalogRow>('SELECT * FROM cve_catalog WHERE cve = ?', cve);
/** What is known about these CVEs, from the catalogue only. */
export function catalogOf(cves: string[]): Map<string, CveInfo> {
  if (!cves.length) return new Map();
  return new Map(
    all<CatalogRow>(`SELECT * FROM cve_catalog WHERE cve IN (${cves.map(() => '?').join(',')})`, ...cves).map((r) => [
      r.cve,
      view(r),
    ]),
  );
}

// What is read of the NVD's answer. Nothing in it is taken for granted: each value is checked where it is used.
type NvdText = { lang?: unknown; value?: unknown } | null;
type NvdMetric = {
  type?: unknown;
  cvssData?: { baseScore?: unknown; vectorString?: unknown; version?: unknown } | null;
} | null;
type NvdReference = { url?: unknown; tags?: unknown[] } | null;
type NvdCve = {
  id?: unknown;
  published?: unknown;
  lastModified?: unknown;
  descriptions?: NvdText[];
  weaknesses?: ({ description?: NvdText[] } | null)[];
  references?: NvdReference[];
  metrics?: Record<string, NvdMetric[] | undefined> | null;
};
type NvdAnswer = { vulnerabilities?: ({ cve?: NvdCve | null } | null)[]; totalResults?: unknown } | null;

/** The CVSS metric the NVD gives: v3.1 first, then v3.0, v4.0 and v2, each preferring the NVD's own rating. */
function cvssOf(metrics: NvdCve['metrics']): { score: number; vector: string | null; version: string | null } | null {
  for (const key of ['cvssMetricV31', 'cvssMetricV30', 'cvssMetricV40', 'cvssMetricV2']) {
    const list = Array.isArray(metrics?.[key]) ? metrics[key] : [];
    const m = list.find((x) => x?.type === 'Primary') ?? list[0];
    const score = Number(m?.cvssData?.baseScore);
    // A finite score comes from cvssData, so that is there.
    if (m && Number.isFinite(score))
      return {
        score,
        vector: typeof m.cvssData!.vectorString === 'string' ? m.cvssData!.vectorString : null,
        version: String(m.cvssData!.version ?? key.slice(10)),
      };
  }
  return null;
}

function nvdItem(c: NvdCve | null | undefined) {
  const description = (Array.isArray(c?.descriptions) ? c.descriptions : []).find((d) => d?.lang === 'en')?.value ?? '';
  const cwe = [
    ...new Set(
      (Array.isArray(c?.weaknesses) ? c.weaknesses : [])
        .flatMap((w) => (Array.isArray(w?.description) ? w.description : []).map((d) => String(d?.value ?? '')))
        .filter((v) => /^CWE-\d+$/.test(v)),
    ),
  ];
  const references = (Array.isArray(c?.references) ? c.references : [])
    .slice(0, 40)
    .filter((r): r is { url: string; tags?: unknown[] } => typeof r?.url === 'string' && /^https?:\/\//.test(r.url))
    .map((r) => ({
      url: String(r.url).slice(0, 500),
      tags: Array.isArray(r.tags) ? r.tags.map(String).slice(0, 6) : [],
    }));
  return {
    cve: normalCve(c?.id),
    published: typeof c?.published === 'string' ? c.published.slice(0, 10) : null,
    modified: typeof c?.lastModified === 'string' ? c.lastModified.slice(0, 10) : null,
    description: String(description).slice(0, 4000),
    cvss: cvssOf(c?.metrics),
    cwe,
    references,
  };
}

async function nvd(params: Record<string, string>): Promise<NvdAnswer> {
  await nvdTurn();
  const key = feeds().nvd.apiKey;
  return fetchJson('The NVD', `${endpoints.nvd}?${new URLSearchParams(params)}`, key ? { apiKey: key } : {});
}

/** Asks the NVD for one CVE and keeps the answer. A CVE the NVD does not know is kept as such, so it is not asked again for a week. */
async function fetchNvd(cve: string): Promise<void> {
  let json: NvdAnswer;
  try {
    json = await nvd({ cveId: cve });
  } catch (err) {
    noteFeed('nvd', false, (err as Error)?.message ?? String(err));
    throw err;
  }
  const c = json?.vulnerabilities?.[0]?.cve;
  const x = c ? nvdItem(c) : null;
  run(
    `INSERT INTO cve_catalog (cve, published, modified, description, cvss_score, cvss_vector, cvss_version, cwe, refs, nvd_fetched_at) VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(cve) DO UPDATE SET published = excluded.published, modified = excluded.modified, description = excluded.description, cvss_score = excluded.cvss_score,
       cvss_vector = excluded.cvss_vector, cvss_version = excluded.cvss_version, cwe = excluded.cwe, refs = excluded.refs, nvd_fetched_at = excluded.nvd_fetched_at`,
    cve,
    x?.published ?? null,
    x?.modified ?? null,
    x?.description ?? '',
    x?.cvss?.score ?? null,
    x?.cvss?.vector ?? null,
    x?.cvss?.version ?? null,
    JSON.stringify(x?.cwe ?? []),
    JSON.stringify(x?.references ?? []),
    now(),
  );
  noteFeed(
    'nvd',
    true,
    x ? `${cve} looked up` : `${cve} is not known to the NVD`,
    one<{ n: number }>('SELECT COUNT(*) AS n FROM cve_catalog WHERE nvd_fetched_at IS NOT NULL')!.n,
  );
}

const stale = (r: CatalogRow | null | undefined) =>
  !r?.nvd_fetched_at || Date.parse(r.nvd_fetched_at) < Date.now() - NVD_MAX_AGE;

/**
 * One CVE: from the catalogue, asking the NVD first when it is on and the entry is missing or older than 7 days.
 * Null when nothing is known and the NVD is off. When the NVD fails, what is kept is returned if there is anything.
 */
export async function lookupCve(input: unknown): Promise<CveInfo | null> {
  const cve = normalCve(input);
  if (!CVE_RE.test(cve)) throw badRequest('Give a CVE ID such as CVE-2024-3400');
  if (feeds().nvd.enabled && stale(rowOf(cve))) {
    try {
      await fetchNvd(cve);
    } catch (err) {
      if (!rowOf(cve)) throw err;
    }
  }
  if (feeds().epss.enabled) {
    const r = rowOf(cve);
    if (!r?.epss_date || Date.parse(r.epss_date) < Date.now() - 2 * DAY) await storeEpss([cve]).catch(() => 0);
  }
  const r = rowOf(cve);
  // An entry for a CVE the NVD does not know holds nothing but the date it was asked.
  return r && ((r.nvd_fetched_at && (r.description || r.cvss_score !== null)) || r.kev || r.epss !== null)
    ? view(r)
    : null;
}

/** The CVEs of open work the NVD has not been asked about for a week, up to what the rate allows in one go. */
export async function nvdQueue(cves: string[]): Promise<number> {
  if (!feeds().nvd.enabled || !cves.length) return 0;
  const limit = feeds().nvd.apiKey ? 50 : 5;
  const due = cves.filter((c) => stale(rowOf(c))).slice(0, limit);
  let n = 0;
  for (const c of due) {
    try {
      await fetchNvd(c);
      n++;
    } catch {
      break;
    }
  }
  return n;
}

/**
 * Search: a CVE ID is looked up, other words go to the keyword search of the NVD. Search results are not kept;
 * known exploitation is added from the catalogue and EPSS asked for the results, when those sources are on.
 */
export async function searchCves(q: unknown): Promise<{ items: Omit<CveInfo, 'nvdFetchedAt'>[]; total: number }> {
  const text = String(q ?? '').trim();
  if (text.length < 3) throw badRequest('Search for at least 3 characters, or a CVE ID');
  if (text.length > 120) throw badRequest('The search is too long');
  if (CVE_RE.test(normalCve(text))) {
    const one_ = await lookupCve(text);
    if (!one_ && !feeds().nvd.enabled)
      throw badRequest('The lookup in the NVD is switched off (Settings, Integrations, Vulnerability data)');
    return { items: one_ ? [one_] : [], total: one_ ? 1 : 0 };
  }
  if (!feeds().nvd.enabled)
    throw badRequest('The lookup in the NVD is switched off (Settings, Integrations, Vulnerability data)');
  let json: NvdAnswer;
  try {
    json = await nvd({ keywordSearch: text, resultsPerPage: '20', startIndex: '0' });
  } catch (err) {
    noteFeed('nvd', false, (err as Error)?.message ?? String(err));
    throw err;
  }
  const found = (Array.isArray(json?.vulnerabilities) ? json.vulnerabilities : [])
    .map((v) => nvdItem(v?.cve))
    .filter((x) => CVE_RE.test(x.cve));
  const known = catalogOf(found.map((x) => x.cve));
  const epss = feeds().epss.enabled ? await epssOf(found.map((x) => x.cve)).catch(() => new Map()) : new Map();
  return {
    total: Number(json?.totalResults) || found.length,
    items: found.map((x) => ({
      ...x,
      kev: known.get(x.cve)?.kev ?? null,
      url: `https://nvd.nist.gov/vuln/detail/${x.cve}`,
      epss: (epss.get(x.cve) as Epss | undefined) ?? known.get(x.cve)?.epss ?? null,
    })),
  };
}

// ----- CISA KEV -----

/** What is read of the KEV catalogue. As with the NVD, each value is checked where it is used. */
type KevAnswer = {
  vulnerabilities?: ({
    cveID?: unknown;
    vulnerabilityName?: unknown;
    dateAdded?: unknown;
    dueDate?: unknown;
    knownRansomwareCampaignUse?: unknown;
  } | null)[];
} | null;

/** Downloads the KEV catalogue (once a day unless forced) and marks every CVE in it. Returns the number listed, or null when nothing was done. */
export async function refreshKev(force = false): Promise<number | null> {
  if (!feeds().kev.enabled) return null;
  const last = one<{ fetched_at: string; ok: number }>("SELECT fetched_at, ok FROM vuln_feeds WHERE name = 'kev'");
  if (!force && last?.ok && Date.parse(last.fetched_at) > Date.now() - 20 * 3_600_000) return null;
  let json: KevAnswer;
  try {
    json = await fetchJson('The CISA KEV catalogue', endpoints.kev);
  } catch (err) {
    noteFeed('kev', false, (err as Error)?.message ?? String(err));
    throw err;
  }
  const list = Array.isArray(json?.vulnerabilities) ? json.vulnerabilities : [];
  if (!list.length) {
    noteFeed('kev', false, 'The KEV catalogue was empty');
    throw new HttpError(502, 'The CISA KEV catalogue was empty');
  }
  const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
  tx(() => {
    run(
      'UPDATE cve_catalog SET kev = 0, kev_name = NULL, kev_added = NULL, kev_due = NULL, kev_ransomware = NULL WHERE kev = 1',
    );
    for (const v of list) {
      const cve = normalCve(v?.cveID);
      if (!CVE_RE.test(cve)) continue;
      run(
        `INSERT INTO cve_catalog (cve, kev, kev_name, kev_added, kev_due, kev_ransomware) VALUES (?, 1, ?, ?, ?, ?)
           ON CONFLICT(cve) DO UPDATE SET kev = 1, kev_name = excluded.kev_name, kev_added = excluded.kev_added, kev_due = excluded.kev_due, kev_ransomware = excluded.kev_ransomware`,
        cve,
        String(v?.vulnerabilityName ?? '').slice(0, 300) || null,
        day(v?.dateAdded),
        day(v?.dueDate),
        typeof v?.knownRansomwareCampaignUse === 'string' ? v.knownRansomwareCampaignUse : null,
      );
    }
  });
  noteFeed('kev', true, `${list.length} known exploited vulnerabilities`, list.length);
  return list.length;
}

// ----- EPSS -----

type Epss = NonNullable<CveInfo['epss']>;
/** What is read of the answer of FIRST. The numbers come as text. */
type EpssAnswer = {
  data?: ({ cve?: unknown; epss?: unknown; percentile?: unknown; date?: unknown } | null)[];
} | null;

async function epssOf(cves: string[]): Promise<Map<string, Epss>> {
  const out = new Map<string, Epss>();
  for (let i = 0; i < cves.length; i += 100) {
    const part = cves.slice(i, i + 100);
    const json = await fetchJson<EpssAnswer>(
      'FIRST (EPSS)',
      `${endpoints.epss}?${new URLSearchParams({ cve: part.join(','), limit: String(part.length) })}`,
    );
    for (const d of Array.isArray(json?.data) ? json.data : []) {
      const score = Number(d?.epss);
      if (!Number.isFinite(score)) continue;
      const p = Number(d?.percentile);
      out.set(normalCve(d?.cve), {
        score,
        percentile: Number.isFinite(p) ? p : null,
        date: typeof d?.date === 'string' ? d.date.slice(0, 10) : null,
      });
    }
  }
  return out;
}

/** Asks FIRST for the EPSS of these CVEs (once a day unless forced) and keeps it. Returns the number updated, or null when nothing was done. */
export async function refreshEpss(cves: string[], force = false): Promise<number | null> {
  if (!feeds().epss.enabled || !cves.length) return null;
  const last = one<{ fetched_at: string; ok: number }>("SELECT fetched_at, ok FROM vuln_feeds WHERE name = 'epss'");
  if (!force && last?.ok && Date.parse(last.fetched_at) > Date.now() - 20 * 3_600_000) return null;
  let n: number;
  try {
    n = await storeEpss(cves);
  } catch (err) {
    noteFeed('epss', false, (err as Error)?.message ?? String(err));
    throw err;
  }
  noteFeed('epss', true, `EPSS for ${n} CVEs`, n);
  return n;
}

/** Asks FIRST for these CVEs and keeps the answer. It says nothing about the daily refresh, so a lookup does not delay it. */
async function storeEpss(cves: string[]): Promise<number> {
  const got = await epssOf(cves);
  tx(() => {
    for (const [cve, e] of got) {
      run(
        `INSERT INTO cve_catalog (cve, epss, epss_percentile, epss_date) VALUES (?, ?, ?, ?)
           ON CONFLICT(cve) DO UPDATE SET epss = excluded.epss, epss_percentile = excluded.epss_percentile, epss_date = excluded.epss_date`,
        cve,
        e.score,
        e.percentile,
        e.date ?? today(),
      );
    }
    // A CVE without a score is noted as asked, so it is not asked again before the next day.
    for (const cve of cves)
      if (!got.has(cve)) run('UPDATE cve_catalog SET epss_date = ? WHERE cve = ? AND epss IS NULL', today(), cve);
  });
  return got.size;
}

/** For the settings page: which sources are on, when each was last reached and what it said. */
export function feedState() {
  const on = feedsOn();
  const rows = new Map(
    all<{ name: string; fetched_at: string; ok: number; message: string; count: number }>(
      'SELECT * FROM vuln_feeds',
    ).map((r) => [r.name, r]),
  );
  return (['nvd', 'kev', 'epss'] as const).map((name) => {
    const r = rows.get(name);
    return {
      name,
      enabled: on[name],
      lastAt: r?.fetched_at ?? null,
      ok: r ? !!r.ok : null,
      message: r?.message ?? '',
      count: r?.count ?? 0,
    };
  });
}
