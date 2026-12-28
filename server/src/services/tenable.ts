/**
 * Tenable as a source of references, like d.3 and TOPdesk: vulnerabilities (plugins) and assets are searched live in
 * Tenable Vulnerability Management (cloud) or Tenable Security Center (on premises) and linked to a record. Only the
 * reference is stored. Nothing is imported, no record is made or changed from Tenable, and nothing is written to it.
 */
import { HttpError, badRequest, noTrailingSlash } from '../http.js';
import type { ExternalItem } from './integrations.js';
import { checkHost } from './requests.js';
import { getSettings } from './settings.js';
import type { ConnectionTest } from '../shared.js';

type Config = ReturnType<typeof getSettings>['integrations']['tenable'];
const PRODUCT_NAME: Record<Config['product'], string> = {
  vm: 'Tenable Vulnerability Management',
  sc: 'Tenable Security Center',
};
const MAX_RESULTS = 20;
/** Tenable Vulnerability Management returns at most this many rows of a workbench. */
const WORKBENCH_LIMIT = 5000;

export function tenableConfig(): Config {
  const c = getSettings().integrations.tenable;
  if (!c.enabled || !c.baseUrl) throw new HttpError(409, 'The Tenable connection is not set up');
  if (!c.accessKey || !c.secretKey)
    throw new HttpError(409, 'Enter the access key and the secret key of the Tenable user');
  return c;
}

const headers = (c: Config): Record<string, string> =>
  c.product === 'vm'
    ? { 'X-ApiKeys': `accessKey=${c.accessKey};secretKey=${c.secretKey};`, accept: 'application/json' }
    : { 'x-apikey': `accesskey=${c.accessKey}; secretkey=${c.secretKey};`, accept: 'application/json' };

/** How Security Center reports a failure, with a status of 200. */
type ScError = { error_code?: unknown; error_msg?: unknown };

/** One call to Tenable. The keys only go to the configured address. With `missing`, these answers mean "not there". `T` is what the caller reads of the answer. */
async function call<T>(
  c: Config,
  method: 'GET' | 'POST',
  path: string,
  opts: { body?: unknown; missing?: number[] } = {},
): Promise<T | null> {
  const name = PRODUCT_NAME[c.product];
  const url = new URL(noTrailingSlash(c.baseUrl) + path);
  await checkHost(url);
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      headers: { ...headers(c), ...(opts.body === undefined ? {} : { 'content-type': 'application/json' }) },
      // oxlint-disable-next-line unicorn/no-invalid-fetch-options -- a body is only ever passed together with POST
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
  } catch (err) {
    throw new HttpError(
      502,
      (err as Error)?.name === 'TimeoutError' ? `${name} did not answer in time` : `${name} could not be reached`,
    );
  }
  if (opts.missing?.includes(res.status)) {
    await res.body?.cancel();
    return null;
  }
  if (res.status === 401 || res.status === 403) {
    throw new HttpError(
      502,
      `${name} rejected the keys (${res.status}). Check the access key and the secret key, and that their user may read vulnerabilities.`,
    );
  }
  if (res.status === 429)
    throw new HttpError(502, `${name} has too many requests at the moment. Try again in a minute.`);
  const raw = await res.text();
  if (!res.ok) throw new HttpError(502, `${name} answered with an error (${res.status}): ${raw.slice(0, 200)}`);
  let json: (T & ScError) | null;
  try {
    json = raw ? JSON.parse(raw) : null;
  } catch {
    throw new HttpError(502, `${name} did not answer with JSON. Check the address.`);
  }
  if (c.product === 'sc' && json && json.error_code !== undefined && Number(json.error_code) !== 0) {
    throw new HttpError(
      502,
      `${name} answered with an error: ${String(json.error_msg || json.error_code).slice(0, 200)}`,
    );
  }
  return json;
}

/** Save and test: who the keys belong to. */
export async function testTenable(): Promise<ConnectionTest> {
  const c = tenableConfig();
  if (c.product === 'sc') {
    const u = (await call<ScUser>(c, 'GET', '/rest/currentUser'))?.response ?? {};
    const who = [u.username, u.role?.name ? `(${u.role.name})` : ''].filter(Boolean).join(' ');
    return { ok: true, message: `Connected to Tenable Security Center${who ? ` as ${who}` : ''}.` };
  }
  const s = await call<{ username?: unknown; email?: unknown }>(c, 'GET', '/session', { missing: [404] });
  if (s)
    return {
      ok: true,
      message: `Connected to Tenable Vulnerability Management${s.username || s.email ? ` as ${s.username || s.email}` : ''}.`,
    };
  // Not every tenant answers /session to API keys; the permissions of the key's own user always work.
  await call(c, 'GET', '/api/v3/access-control/permissions/users/me');
  return { ok: true, message: 'Connected to Tenable Vulnerability Management.' };
}

// ----- what Tenable sends, as references -----

// What is read of the rows of the two products. The values go through text() and Number(), whatever they are.
type VmFinding = { plugin_id?: unknown; plugin_name?: unknown; severity?: unknown; vpr_score?: unknown };
type VmAsset = {
  id?: unknown;
  fqdn?: unknown;
  hostname?: unknown;
  netbios_name?: unknown;
  agent_name?: unknown;
  ipv4?: unknown;
  ipv6?: unknown;
  operating_system?: unknown;
};
type VmFilters = { filters?: { name?: unknown; operators?: unknown[] }[] };
/** A row of the workbench: a plugin or an asset, depending on the list that was asked for. */
type VmRow = VmFinding & VmAsset;
type ScFinding = { pluginID?: unknown; pluginName?: unknown; name?: unknown; severity?: unknown; vprScore?: unknown };
type ScAsset = { ip?: unknown; dnsName?: unknown; netbiosName?: unknown; repository?: { id?: unknown } | null };
type ScUser = { response?: { username?: unknown; role?: { name?: unknown } } };
/** One plugin, asked for by its number. */
type ScInfo = { response?: { id?: unknown; name?: unknown; riskFactor?: unknown; vprScore?: unknown } };
/** A row of an analysis: a plugin (sumid) or a host (sumip). */
type ScRow = ScFinding & ScAsset;

const text = (v: unknown, max = 200) =>
  String((Array.isArray(v) ? v[0] : v) ?? '')
    .trim()
    .slice(0, max);
/** The list of an answer. An empty entry in it is left out: there is nothing in it to show or to look for. */
const rows = <T>(v: (T | null | undefined)[] | null | undefined): T[] =>
  Array.isArray(v) ? v.filter((x): x is T => x !== null && x !== undefined) : [];
const metaOf = (o: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(o)
      .map(([k, v]) => [k, text(v)])
      .filter(([, v]) => v),
  );
const SEVERITY = ['info', 'low', 'medium', 'high', 'critical'];
/** A number (0 to 4), an object of Security Center, or a word: "None" is what a plugin calls informational. */
const severityOf = (v: unknown): string => {
  const s = text((v as { id?: unknown } | null | undefined)?.id ?? v).toLowerCase();
  return SEVERITY[Number(s || NaN)] ?? (s === 'none' ? 'info' : SEVERITY.includes(s) ? s : '');
};
const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const isAddress = (s: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s) || (s.includes(':') && /^[0-9a-f:.]+$/i.test(s));
const isCve = (s: string) => /^CVE-\d{4}-\d{4,7}$/i.test(s);

/** The link leads to the public page of the plugin: Tenable documents no address for it inside the products. */
const pluginItem = (id: unknown, name: unknown, severity: unknown, vpr: unknown): ExternalItem => ({
  source: 'tenable',
  kind: 'vulnerability',
  external_id: text(id),
  title: text(name, 300) || `Plugin ${text(id)}`,
  url: `https://www.tenable.com/plugins/nessus/${encodeURIComponent(text(id))}`,
  meta: metaOf({ plugin: id, severity: severityOf(severity), vpr }),
});

const assetItem = (c: Config, id: string, o: { name: string; ip: string; os?: unknown }): ExternalItem => ({
  source: 'tenable',
  kind: 'asset',
  external_id: id,
  title: o.name || o.ip || id,
  url: c.baseUrl,
  meta: metaOf({ ip: o.name ? o.ip : '', os: o.os }),
});
const vmAsset = (c: Config, a: VmAsset) =>
  assetItem(c, text(a.id).toLowerCase(), {
    name: text(a.fqdn, 255) || text(a.hostname, 255) || text(a.netbios_name, 255) || text(a.agent_name, 255),
    ip: text(a.ipv4) || text(a.ipv6),
    os: a.operating_system,
  });
/** Security Center knows a host by its address within a repository. */
const scAsset = (c: Config, a: ScAsset) =>
  assetItem(c, `${text(a.repository?.id) || '0'}/${text(a.ip)}`, {
    name: text(a.dnsName, 255) || text(a.netbiosName, 255),
    ip: text(a.ip),
  });

// ----- Tenable Vulnerability Management -----

/**
 * The lists of the workbench, kept in memory for five minutes. Its text filters mind upper and lower case and it has
 * no paging, so a search looks through the list here instead of asking Tenable on every pause in typing.
 */
const lists = new Map<string, { at: number; rows: Promise<VmRow[]> }>();
const LIST_MS = 5 * 60_000;
function vmList(
  c: Config,
  what: 'vulnerabilities' | 'assets',
  filter?: { name: string; quality: string; value: string },
): Promise<VmRow[]> {
  const params = filter
    ? `?${new URLSearchParams({ 'filter.0.filter': filter.name, 'filter.0.quality': filter.quality, 'filter.0.value': filter.value })}`
    : '';
  const read = () =>
    call<{ [list in typeof what]?: VmRow[] }>(c, 'GET', `/workbenches/${what}${params}`).then((b) => rows(b?.[what]));
  if (filter) return read();
  const key = [c.baseUrl, c.accessKey, what].join('|');
  const known = lists.get(key);
  if (known && Date.now() - known.at < LIST_MS) return known.rows;
  for (const [k, v] of lists) if (Date.now() - v.at >= LIST_MS) lists.delete(k);
  const entry = { at: Date.now(), rows: read() };
  lists.set(key, entry);
  // A failed read is not kept: the next search asks again.
  entry.rows.catch(() => {
    if (lists.get(key) === entry) lists.delete(key);
  });
  return entry.rows;
}
/** Forgets the lists. For tests. */
export function forgetTenableLists(): void {
  lists.clear();
}

/** The filter for CVEs, by the name this tenant gives it. */
async function vmCveFilter(c: Config): Promise<{ name: string; quality: string }> {
  const f = rows((await call<VmFilters>(c, 'GET', '/filters/workbenches/vulnerabilities'))?.filters).find((x) =>
    /(^|\.)cve(\.raw)?$/i.test(text(x?.name)),
  );
  if (!f)
    throw new HttpError(502, 'Tenable Vulnerability Management offers no search by CVE. Search by name or plugin ID.');
  const operators = rows(f.operators).map(String);
  return { name: text(f.name), quality: operators.includes('eq') || !operators.includes('match') ? 'eq' : 'match' };
}

async function vmPlugin(c: Config, id: string): Promise<ExternalItem | null> {
  const p = await call<{
    id?: unknown;
    name?: unknown;
    attributes?: { attribute_name?: unknown; attribute_value?: unknown }[];
    vpr?: { score?: unknown } | null;
  }>(c, 'GET', `/plugins/plugin/${id}`, { missing: [404] });
  if (!p?.id) return null;
  const attr = (n: string) => rows(p.attributes).find((a) => a?.attribute_name === n)?.attribute_value;
  return pluginItem(p.id, p.name, attr('risk_factor'), p.vpr?.score);
}

const vmPluginRow = (v: VmFinding) => pluginItem(v.plugin_id, v.plugin_name, v.severity, v.vpr_score);
const assetText = (a: VmAsset) =>
  [a.id, a.fqdn, a.hostname, a.netbios_name, a.agent_name, a.ipv4, a.ipv6]
    .flat()
    .filter(Boolean)
    .join('\n')
    .toLowerCase();

async function vmSearch(c: Config, kind: string, q: string): Promise<ExternalItem[]> {
  const what = kind === 'asset' ? 'assets' : 'vulnerabilities';
  if (kind === 'vulnerability' && isCve(q)) {
    return (await vmList(c, what, { ...(await vmCveFilter(c)), value: q.toUpperCase() })).map(vmPluginRow);
  }
  const words = q.toLowerCase().split(/\s+/);
  const matches = (hay: string) => words.every((w) => hay.includes(w));
  const list = await vmList(c, what);
  let found = list.filter((r) =>
    matches(kind === 'asset' ? assetText(r) : `${text(r.plugin_name, 500)}\n${r.plugin_id}`.toLowerCase()),
  );
  // A tenant with more than Tenable lists at once: let it look for the words as they were typed as well.
  if (list.length >= WORKBENCH_LIMIT && found.length < MAX_RESULTS) {
    const more = await vmList(c, what, {
      name: kind === 'asset' ? 'host.target' : 'plugin.name',
      quality: 'match',
      value: q,
    });
    found = [...found, ...more];
  }
  if (kind === 'asset') return found.filter((a) => a?.id).map((a) => vmAsset(c, a));
  const items = found
    .filter((v) => v?.plugin_id)
    .sort((a, b) => Number(b.severity ?? 0) - Number(a.severity ?? 0))
    .map(vmPluginRow);
  // A plugin that found nothing so far is not in the list, but it has a number.
  if (/^\d+$/.test(q) && !items.some((i) => i.external_id === q)) {
    const exact = await vmPlugin(c, q);
    if (exact) items.unshift(exact);
  }
  return items;
}

async function vmAssetLookup(c: Config, id: string): Promise<ExternalItem | null> {
  if (isUuid(id)) {
    const a = await call<VmAsset & { deleted_at?: unknown; terminated_at?: unknown }>(
      c,
      'GET',
      `/assets/${id.toLowerCase()}`,
      { missing: [404] },
    );
    return a?.id && !a.deleted_at && !a.terminated_at ? vmAsset(c, a) : null;
  }
  const wanted = id.toLowerCase();
  const a = (await vmList(c, 'assets')).find((x) => assetText(x).split('\n').includes(wanted));
  return a ? vmAsset(c, a) : null;
}

// ----- Tenable Security Center -----

async function scAnalysis(
  c: Config,
  tool: 'sumid' | 'sumip',
  filterName: string,
  value: string,
  count = MAX_RESULTS,
): Promise<ScRow[]> {
  const res = await call<{ response?: { results?: ScRow[] } }>(c, 'POST', '/rest/analysis', {
    body: {
      type: 'vuln',
      sourceType: 'cumulative',
      query: {
        type: 'vuln',
        tool,
        sourceType: 'cumulative',
        startOffset: 0,
        endOffset: count,
        filters: [{ filterName, operator: '=', value }],
      },
    },
  });
  return rows(res?.response?.results);
}

async function scPlugin(c: Config, id: string): Promise<ExternalItem | null> {
  const p = (await call<ScInfo>(c, 'GET', `/rest/plugin/${id}?fields=id,name,riskFactor,vprScore`, { missing: [404] }))
    ?.response;
  return p?.id && p.name ? pluginItem(p.id, p.name, p.riskFactor, p.vprScore) : null;
}

async function scSearch(c: Config, kind: string, q: string): Promise<ExternalItem[]> {
  if (kind === 'asset')
    return (await scAnalysis(c, 'sumip', isAddress(q) ? 'ip' : 'dnsName', q))
      .filter((a) => a?.ip)
      .map((a) => scAsset(c, a));
  if (/^\d+$/.test(q)) {
    const p = await scPlugin(c, q);
    return p ? [p] : [];
  }
  return (await scAnalysis(c, 'sumid', isCve(q) ? 'cveID' : 'pluginName', isCve(q) ? q.toUpperCase() : q))
    .filter((v) => v?.pluginID)
    .map((v) => pluginItem(v.pluginID, v.pluginName ?? v.name, v.severity, v.vprScore));
}

async function scAssetLookup(c: Config, id: string): Promise<ExternalItem | null> {
  const m = /^(\d+)\/(.+)$/.exec(id);
  const host = m ? m[2] : id;
  // The same address can be in several repositories.
  const found = (await scAnalysis(c, 'sumip', isAddress(host) ? 'ip' : 'dnsName', host, 200))
    .filter((a) => a?.ip)
    .map((a) => ({ a, item: scAsset(c, a) }));
  if (m) return found.find((x) => x.item.external_id === id)?.item ?? null;
  return (
    found.find((x) => [text(x.a.ip), text(x.a.dnsName, 255)].some((v) => v.toLowerCase() === host.toLowerCase()))
      ?.item ?? null
  );
}

// ----- shared -----

export async function searchTenable(kind: string, q: string): Promise<ExternalItem[]> {
  const c = tenableConfig();
  const found = c.product === 'vm' ? await vmSearch(c, kind, q) : await scSearch(c, kind, q);
  return [...new Map(found.map((i) => [i.external_id, i])).values()].slice(0, MAX_RESULTS);
}

/** One plugin by its ID or a link to its page, or one asset by its ID, host name or IP address. */
export async function lookupTenable(kind: string, idOrUrl: string): Promise<ExternalItem | null> {
  const c = tenableConfig();
  const v = idOrUrl.trim();
  if (kind === 'asset') return c.product === 'vm' ? vmAssetLookup(c, v) : scAssetLookup(c, v);
  const id = /^\d{1,10}$/.test(v) ? v : /\/plugins\/(?:[\w-]+\/)*(\d{1,10})(?:[/?#]|$)/.exec(v)?.[1];
  if (!id) throw badRequest('That does not look like a Tenable plugin ID or link');
  return c.product === 'vm' ? vmPlugin(c, id) : scPlugin(c, id);
}
