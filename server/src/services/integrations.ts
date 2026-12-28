import { all, one, run, parse, tx } from '../db.js';
import { now, uuid } from '../crypto.js';
import { HttpError, badRequest, notFound, type Actor } from '../http.js';
import { audit } from './audit.js';
import { getSettings } from './settings.js';
import { lookupTenable, searchTenable } from './tenable.js';
import type { ExternalRefRow } from '../rows.js';
import type { ConnectionTest } from '../shared.js';

/**
 * References from records to objects in other systems: documents in d.velop documents (d.3, cloud tenant or
 * on-premises d.3one), assets and incidents in TOPdesk, and vulnerabilities and assets in Tenable. Only the reference is stored (id, title, link);
 * the object itself stays in its system.
 */
export type Source = 'd3' | 'topdesk' | 'tenable';
export type ExternalItem = {
  source: Source;
  kind: string;
  external_id: string;
  title: string;
  url: string;
  meta: Record<string, string>;
};
/** `seen_at`: when the object was last found in the other system. `gone_at`: since when it is missing there; title and details are then the copy kept here. */
/** `role`: 'source' marks the d.3 document a policy is kept in. */
export type ExternalRef = ExternalItem & {
  id: string;
  record_id: string;
  role: 'source' | null;
  created_at: string;
  created_by_name: string | null;
  seen_at: string | null;
  gone_at: string | null;
};

export const SOURCES: Record<Source, { label: string; kinds: { key: string; label: { en: string; de: string } }[] }> = {
  d3: { label: 'd.3', kinds: [{ key: 'document', label: { en: 'Document', de: 'Dokument' } }] },
  topdesk: {
    label: 'TOPdesk',
    kinds: [
      { key: 'asset', label: { en: 'Asset', de: 'Asset' } },
      { key: 'incident', label: { en: 'Ticket', de: 'Ticket' } },
    ],
  },
  tenable: {
    label: 'Tenable',
    kinds: [
      { key: 'vulnerability', label: { en: 'Vulnerability', de: 'Schwachstelle' } },
      { key: 'asset', label: { en: 'Asset', de: 'Asset' } },
    ],
  },
};

export function integrationStatus() {
  const { d3, topdesk, tenable } = getSettings().integrations;
  return {
    tenable: {
      enabled: tenable.enabled && !!tenable.baseUrl,
      label: SOURCES.tenable.label,
      kinds: SOURCES.tenable.kinds,
    },
    d3: { enabled: d3.enabled && !!d3.baseUrl, label: SOURCES.d3.label, kinds: SOURCES.d3.kinds },
    topdesk: {
      enabled: topdesk.enabled && !!topdesk.baseUrl,
      label: SOURCES.topdesk.label,
      kinds: SOURCES.topdesk.kinds,
    },
  };
}

function checkSource(source: string, kind: string): asserts source is Source {
  const s = SOURCES[source as Source];
  if (!s) throw badRequest(`source must be one of ${Object.keys(SOURCES).join(', ')}`);
  if (!s.kinds.some((k) => k.key === kind))
    throw badRequest(`kind must be one of ${s.kinds.map((k) => k.key).join(', ')} for ${source}`);
}

/** Null: the other system answered that there is nothing. `T` is what the caller expects of the answer, it is not checked. */
export async function getJson<T = unknown>(
  name: string,
  url: string,
  headers: Record<string, string>,
  opts: { allow?: number[] } = {},
): Promise<T | null> {
  let res: Response;
  try {
    res = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(20_000) });
  } catch (err) {
    throw new HttpError(
      502,
      (err as Error)?.name === 'TimeoutError' ? `${name} did not answer in time` : `${name} could not be reached`,
    );
  }
  if (res.status === 204 || opts.allow?.includes(res.status)) return null;
  if (res.status === 401 || res.status === 403)
    throw new HttpError(502, `${name} rejected the credentials (${res.status})`);
  const raw = await res.text();
  if (!res.ok) throw new HttpError(502, `${name} answered with an error (${res.status}): ${raw.slice(0, 200)}`);
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new HttpError(502, `${name} did not answer with JSON. Check the address.`);
  }
}

// ----- d.velop documents (d.3) -----
// The DMS app API is the same for a cloud tenant (https://<tenant>.d-velop.cloud) and for on-premises d.3one.

type D3Document = {
  id?: unknown;
  sourceProperties?: ({ key?: unknown; value?: unknown } | null)[];
  sourceCategories?: unknown[];
  _links?: { mainblobcontent?: { href?: unknown } };
};

function d3Config() {
  const c = getSettings().integrations.d3;
  if (!c.enabled || !c.baseUrl) throw new HttpError(409, 'The d.3 connection is not set up');
  return c;
}
const d3Headers = (apiKey: string) => ({
  accept: 'application/hal+json, application/json',
  ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
});

async function d3Repositories(): Promise<{ id: string; name: string }[]> {
  const c = d3Config();
  const body = await getJson<{ repositories?: { id?: unknown; name?: unknown }[] }>(
    'd.3',
    `${c.baseUrl}/dms/r`,
    d3Headers(c.apiKey),
  );
  return (Array.isArray(body?.repositories) ? body.repositories : []).map((r) => ({
    id: String(r.id),
    name: String(r.name ?? r.id),
  }));
}

let d3RepoCache: { key: string; id: string } | null = null;
async function d3Repository(): Promise<string> {
  const c = d3Config();
  if (c.repositoryId) return c.repositoryId;
  if (d3RepoCache?.key === c.baseUrl) return d3RepoCache.id;
  const repos = await d3Repositories();
  if (!repos.length) throw new HttpError(502, 'd.3 lists no repository for this API key');
  d3RepoCache = { key: c.baseUrl, id: repos[0].id };
  return repos[0].id;
}

function d3Item(repo: string, o: D3Document): ExternalItem {
  const props: Record<string, string> = {};
  for (const p of Array.isArray(o?.sourceProperties) ? o.sourceProperties : [])
    if (p?.key && p.value !== undefined && p.value !== null && p.value !== '') props[String(p.key)] = String(p.value);
  const id = String(o.id);
  const meta: Record<string, string> = {};
  const put = (k: string, v?: string) => {
    if (v) meta[k] = v.slice(0, 200);
  };
  put(
    'category',
    props.property_category || (Array.isArray(o?.sourceCategories) ? String(o.sourceCategories[0] ?? '') : ''),
  );
  put('filename', props.property_filename);
  put('state', props.property_state);
  // d.3 counts versions as variants. Some systems name the property differently.
  put('version', props.property_variant_number || props.property_version_number || props.property_version);
  put('modified', props.property_last_modified_date || props.property_last_alteration_date);
  return {
    source: 'd3',
    kind: 'document',
    external_id: id,
    title: (props.property_caption || props.property_filename || id).slice(0, 300),
    url: `${getSettings().integrations.d3.baseUrl}/dms/r/${encodeURIComponent(repo)}/o2/${encodeURIComponent(id)}`,
    meta,
  };
}

async function d3Search(q: string): Promise<ExternalItem[]> {
  const c = d3Config();
  const repo = await d3Repository();
  const params = new URLSearchParams({ sourceid: `/dms/r/${repo}/source`, fulltext: q, page: '1', pagesize: '20' });
  const body = await getJson<{ items?: D3Document[] }>(
    'd.3',
    `${c.baseUrl}/dms/r/${encodeURIComponent(repo)}/srm?${params}`,
    d3Headers(c.apiKey),
  );
  return (Array.isArray(body?.items) ? body.items : []).filter((o) => o?.id).map((o) => d3Item(repo, o));
}

/**
 * The state of a d.3 document as one word. d.3 gives a short code (Be, Pr, Fr, AR) or, depending on the version, the
 * spelled-out name in the language of the system. Anything else is unknown.
 */
/**
 * What a d.3 state means here. Which states count as released is set under Settings, Documents (by default Freigabe,
 * Freigegeben, FR and Released), compared without regard to case; the others are recognised by their usual names.
 */
export function d3State(state: unknown): 'editing' | 'verification' | 'released' | 'archived' | null {
  const s = String(state ?? '')
    .trim()
    .toLowerCase();
  if (!s) return null;
  if (getSettings().documents.releasedStates.some((x) => x.trim().toLowerCase() === s)) return 'released';
  if (s === 'be' || s.startsWith('bearbeitung') || s.startsWith('processing') || s.startsWith('editing'))
    return 'editing';
  if (s === 'pr' || s.startsWith('prüfung') || s.startsWith('pruefung') || s.startsWith('verification'))
    return 'verification';
  if (s === 'ar' || s.startsWith('archiv')) return 'archived';
  return null;
}

/** A pasted link looks like https://tenant.d-velop.cloud/dms/r/<repository>/o2/<document id>#details */
const d3Link = (v: string) => /\/dms\/r\/([^/?#]+)\/o2m?\/([^/?#]+)/.exec(v);

async function d3Lookup(idOrUrl: string): Promise<ExternalItem | null> {
  const c = d3Config();
  const m = d3Link(idOrUrl);
  const repo = m ? decodeURIComponent(m[1]) : await d3Repository();
  const id = m ? decodeURIComponent(m[2]) : idOrUrl.trim();
  if (!/^[\w.-]{1,100}$/.test(id)) throw badRequest('That does not look like a d.3 document id or link');
  if (!/^[\w.-]{1,100}$/.test(repo)) throw badRequest('That does not look like a d.3 link');
  const params = new URLSearchParams({ sourceid: `/dms/r/${repo}/source` });
  const body = await getJson<D3Document>(
    'd.3',
    `${c.baseUrl}/dms/r/${encodeURIComponent(repo)}/o2m/${encodeURIComponent(id)}?${params}`,
    d3Headers(c.apiKey),
    { allow: [404] },
  );
  return body?.id ? d3Item(repo, body) : null;
}

/**
 * Downloads the file of a d.3 document once, read-only, for a frozen copy of a published version. Follows the link the
 * document itself names for its main file; without one, the usual path of the DMS API. At most 50 MB.
 */
export async function downloadD3(idOrUrl: string): Promise<{ buf: Buffer; filename: string; mime: string }> {
  const c = d3Config();
  const m = d3Link(idOrUrl);
  const repo = m ? decodeURIComponent(m[1]) : await d3Repository();
  const id = m ? decodeURIComponent(m[2]) : idOrUrl.trim();
  if (!/^[\w.-]{1,100}$/.test(id) || !/^[\w.-]{1,100}$/.test(repo))
    throw badRequest('That does not look like a d.3 document');
  const doc = await getJson<D3Document>(
    'd.3',
    `${c.baseUrl}/dms/r/${encodeURIComponent(repo)}/o2m/${encodeURIComponent(id)}?${new URLSearchParams({ sourceid: `/dms/r/${repo}/source` })}`,
    d3Headers(c.apiKey),
  );
  const href =
    typeof doc?._links?.mainblobcontent?.href === 'string'
      ? doc._links.mainblobcontent.href
      : `/dms/r/${encodeURIComponent(repo)}/o2m/${encodeURIComponent(id)}/v/current/b/main/c`;
  const url = new URL(href, c.baseUrl);
  // The link must stay on the d.3 server: the API key is sent with it.
  if (url.origin !== new URL(c.baseUrl).origin) throw new HttpError(502, 'd.3 named a file on another server');
  let res: Response;
  try {
    res = await fetch(url, {
      headers: c.apiKey ? { authorization: `Bearer ${c.apiKey}` } : {},
      redirect: 'error',
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    throw new HttpError(
      502,
      (err as Error)?.name === 'TimeoutError' ? 'd.3 did not send the file in time' : 'd.3 could not be reached',
    );
  }
  if (!res.ok) throw new HttpError(502, `d.3 did not send the file (${res.status})`);
  const size = Number(res.headers.get('content-length') ?? 0);
  if (size > 50 * 1024 * 1024) throw new HttpError(502, 'The file in d.3 is larger than 50 MB');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 50 * 1024 * 1024) throw new HttpError(502, 'The file in d.3 is larger than 50 MB');
  const props: Record<string, string> = {};
  for (const p of Array.isArray(doc?.sourceProperties) ? doc.sourceProperties : [])
    if (p?.key) props[String(p.key)] = String(p.value ?? '');
  const disposition = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(res.headers.get('content-disposition') ?? '')?.[1];
  const mime = (res.headers.get('content-type') ?? 'application/octet-stream').split(';')[0].trim();
  const ext =
    (
      {
        'application/pdf': '.pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
        'application/msword': '.doc',
        'text/plain': '.txt',
        'text/markdown': '.md',
        'text/html': '.html',
      } as Record<string, string>
    )[mime] ?? '';
  const filename = (
    props.property_filename ||
    (disposition ? decodeURIComponent(disposition) : '') ||
    `${props.property_caption || id}${ext}`
  )
    .replace(/[^\w.\- ()äöüÄÖÜéèàç]/g, '_')
    .slice(0, 200);
  return { buf, filename, mime };
}

// ----- TOPdesk -----
// Same access as TopFeed uses: operator login and application password (Basic auth), asset management API and incident API.

type TopdeskAsset = {
  id?: unknown;
  unid?: unknown;
  '@type'?: unknown;
  type?: unknown;
  '@status'?: unknown;
  archived?: unknown;
  name?: unknown;
  text?: unknown;
};
type TopdeskIncident = {
  id?: unknown;
  number?: unknown;
  processingStatus?: { name?: unknown } | null;
  caller?: { dynamicName?: unknown } | null;
  operator?: { name?: unknown } | null;
  category?: { name?: unknown } | null;
  creationDate?: unknown;
  closed?: unknown;
  briefDescription?: unknown;
};

export function topdeskConfig() {
  const c = getSettings().integrations.topdesk;
  if (!c.enabled || !c.baseUrl) throw new HttpError(409, 'The TOPdesk connection is not set up');
  return c;
}
export const topdeskHeaders = (c: { username: string; password: string }) => ({
  accept: 'application/json',
  authorization: 'Basic ' + Buffer.from(`${c.username}:${c.password}`, 'utf8').toString('base64'),
});

function topdeskAsset(base: string, o: TopdeskAsset): ExternalItem {
  const id = String(o.id ?? o.unid);
  const meta: Record<string, string> = {};
  if (o['@type'] || o.type) meta.type = String(o['@type'] ?? o.type).slice(0, 200);
  if (o['@status']) meta.status = String(o['@status']).slice(0, 200);
  if (o.archived === true) meta.archived = 'yes';
  return {
    source: 'topdesk',
    kind: 'asset',
    external_id: id,
    title: String(o.name ?? o.text ?? id).slice(0, 300),
    url: `${base}/tas/secure/assetmgmt/card.html?unid=${encodeURIComponent(id)}`,
    meta,
  };
}

function topdeskIncident(base: string, o: TopdeskIncident): ExternalItem {
  const id = String(o.id);
  const number = String(o.number ?? '');
  const meta: Record<string, string> = {};
  const put = (k: string, v: unknown) => {
    if (typeof v === 'string' && v) meta[k] = v.slice(0, 200);
  };
  put('number', number);
  put('status', o.processingStatus?.name);
  put('caller', o.caller?.dynamicName);
  put('operator', o.operator?.name);
  put('category', o.category?.name);
  put('created', o.creationDate);
  if (o.closed === true) meta.closed = 'yes';
  const brief = String(o.briefDescription ?? '').trim();
  return {
    source: 'topdesk',
    kind: 'incident',
    external_id: id,
    title: [number, brief].filter(Boolean).join(' · ').slice(0, 300) || id,
    url: `${base}/tas/secure/incident?unid=${encodeURIComponent(id)}`,
    meta,
  };
}

const looksLikeIncidentNumber = (q: string) => /^[A-Za-z]{0,4}\s?\d{2,}[\d\s-]*$/.test(q.trim());
const isUuid = (q: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q.trim());
const fiql = (v: string) => `'${v.replace(/[\\']/g, (c) => '\\' + c)}'`;

async function topdeskIncidentByNumber(q: string): Promise<ExternalItem | null> {
  const c = topdeskConfig();
  const o = await getJson<TopdeskIncident>(
    'TOPdesk',
    `${c.baseUrl}/tas/api/incidents/number/${encodeURIComponent(q.trim())}`,
    topdeskHeaders(c),
    { allow: [404] },
  );
  return o?.id ? topdeskIncident(c.baseUrl, o) : null;
}

async function topdeskSearch(kind: string, q: string): Promise<ExternalItem[]> {
  const c = topdeskConfig();
  const h = topdeskHeaders(c);
  if (kind === 'asset') {
    const params = new URLSearchParams({ nameFragment: q, fields: 'name', pageSize: '20' });
    const body = await getJson<{ dataSet?: TopdeskAsset[] }>(
      'TOPdesk',
      `${c.baseUrl}/tas/api/assetmgmt/assets?${params}`,
      h,
    );
    return (Array.isArray(body?.dataSet) ? body.dataSet : [])
      .filter((o) => o?.id || o?.unid)
      .map((o) => topdeskAsset(c.baseUrl, o));
  }
  const found: ExternalItem[] = [];
  if (looksLikeIncidentNumber(q)) {
    const exact = await topdeskIncidentByNumber(q);
    if (exact) found.push(exact);
  }
  // FIQL knows "starts with" for text, not "contains".
  const query = looksLikeIncidentNumber(q) ? `number=sw=${fiql(q.trim())}` : `briefDescription=sw=${fiql(q)}`;
  const params = new URLSearchParams({ pageSize: '20', sort: 'creationDate:desc', query });
  const body = await getJson<TopdeskIncident[]>('TOPdesk', `${c.baseUrl}/tas/api/incidents?${params}`, h);
  for (const o of Array.isArray(body) ? body : [])
    if (o?.id && !found.some((f) => f.external_id === String(o.id))) found.push(topdeskIncident(c.baseUrl, o));
  return found;
}

async function topdeskLookup(kind: string, idOrUrl: string): Promise<ExternalItem | null> {
  const c = topdeskConfig();
  const h = topdeskHeaders(c);
  const unid = /[?&]unid=([0-9a-f-]{36})/i.exec(idOrUrl)?.[1] ?? idOrUrl.trim();
  if (kind === 'incident') {
    if (!isUuid(unid)) return topdeskIncidentByNumber(unid);
    const o = await getJson<TopdeskIncident>(
      'TOPdesk',
      `${c.baseUrl}/tas/api/incidents/id/${encodeURIComponent(unid)}`,
      h,
      {
        allow: [404],
      },
    );
    return o?.id ? topdeskIncident(c.baseUrl, o) : null;
  }
  if (isUuid(unid)) {
    const o = await getJson<TopdeskAsset & { data?: TopdeskAsset }>(
      'TOPdesk',
      `${c.baseUrl}/tas/api/assetmgmt/assets/${encodeURIComponent(unid)}`,
      h,
      {
        allow: [404],
      },
    );
    const data = o?.data ?? o;
    return data?.unid || data?.id ? topdeskAsset(c.baseUrl, { ...data, id: data.unid ?? data.id }) : null;
  }
  const exact = (await topdeskSearch('asset', unid)).find((a) => a.title.toLowerCase() === unid.toLowerCase());
  return exact ?? null;
}

// ----- shared -----

export async function searchExternal(source: string, kind: string, q: string): Promise<ExternalItem[]> {
  checkSource(source, kind);
  const query = q.trim();
  if (query.length < 2) return [];
  if (query.length > 200) throw badRequest('The search text is too long');
  if (source === 'tenable') return searchTenable(kind, query);
  return source === 'd3' ? d3Search(query) : topdeskSearch(kind, query);
}

export async function lookupExternal(source: string, kind: string, idOrUrl: string): Promise<ExternalItem | null> {
  checkSource(source, kind);
  if (source === 'tenable') return lookupTenable(kind, idOrUrl);
  return source === 'd3' ? d3Lookup(idOrUrl) : topdeskLookup(kind, idOrUrl);
}

export async function testIntegration(source: string): Promise<ConnectionTest> {
  if (source === 'd3') {
    const repos = await d3Repositories();
    if (!repos.length) throw new HttpError(502, 'Connected to d.3, but the API key sees no repository');
    const wanted = getSettings().integrations.d3.repositoryId;
    if (wanted && !repos.some((r) => r.id === wanted))
      throw new HttpError(
        502,
        `Connected to d.3, but the repository ${wanted} is not among: ${repos.map((r) => `${r.name} (${r.id})`).join(', ')}`,
      );
    return {
      ok: true,
      message: `Connected to d.3. Repositories: ${repos.map((r) => `${r.name} (${r.id})`).join(', ')}`,
    };
  }
  if (source === 'topdesk') {
    const c = topdeskConfig();
    const v = await getJson<{ version?: unknown }>('TOPdesk', `${c.baseUrl}/tas/api/version`, topdeskHeaders(c));
    return { ok: true, message: `Connected to TOPdesk${v?.version ? ` (API ${v.version})` : ''}.` };
  }
  throw badRequest('Unknown integration');
}

/** A stored reference with the details still as text. */
type RefRow = Omit<ExternalRef, 'meta'> & Pick<ExternalRefRow, 'meta'>;
const refView = (r: RefRow): ExternalRef => ({ ...r, meta: parse<ExternalItem['meta']>(r.meta, {}) });

export function refsOf(recordId: string): ExternalRef[] {
  return all<RefRow>(
    'SELECT r.id, r.record_id, r.source, r.kind, r.external_id, r.title, r.url, r.meta, r.role, r.created_at, r.seen_at, r.gone_at, u.name AS created_by_name FROM external_refs r LEFT JOIN users u ON u.id = r.created_by WHERE r.record_id = ? ORDER BY r.source, r.kind, r.title COLLATE NOCASE',
    recordId,
  ).map(refView);
}

/** The sources whose connection is set up. References to the others are left as they are. */
function connectedSources(): Source[] {
  const c = getSettings().integrations;
  return (['d3', 'topdesk', 'tenable'] as const).filter((s) => c[s].enabled && !!c[s].baseUrl);
}

type DueRef = {
  id: string;
  source: Source;
  kind: string;
  external_id: string;
  title: string;
  url: string;
  meta: string;
};

/**
 * Reads one referenced object again. What is found refreshes the copy kept here. What the other system no longer has
 * is marked as gone and keeps its last copy. If the other system cannot be reached or answers with an error, only the
 * time of the attempt is noted (tried_at, empty again after an answer), so one that always fails does not hold up the others.
 */
async function recheck(r: DueRef): Promise<void> {
  let item: ExternalItem | null;
  try {
    if (r.source === 'd3') item = await d3Lookup(d3Link(r.url) ? r.url : r.external_id);
    else if (r.source === 'tenable') item = await lookupTenable(r.kind, r.external_id);
    else if (isUuid(r.external_id)) item = await topdeskLookup(r.kind, r.external_id);
    else return;
  } catch {
    run('UPDATE external_refs SET tried_at = ? WHERE id = ?', now(), r.id);
    return;
  }
  const at = now();
  if (!item) {
    run(
      'UPDATE external_refs SET checked_at = ?, tried_at = NULL, gone_at = COALESCE(gone_at, ?) WHERE id = ?',
      at,
      at,
      r.id,
    );
    return;
  }
  // The answer for one object can carry fewer details than a search result, so what is known stays unless it changed.
  const meta: Record<string, string> = { ...parse(r.meta, {}), ...item.meta };
  if (r.kind === 'asset' && !item.meta.archived) delete meta.archived;
  if (r.kind === 'incident' && !item.meta.closed) delete meta.closed;
  const title = item.title && item.title !== item.external_id ? item.title : r.title;
  run(
    'UPDATE external_refs SET title = ?, url = ?, meta = ?, checked_at = ?, tried_at = NULL, seen_at = ?, gone_at = NULL WHERE id = ?',
    title,
    item.url || r.url,
    JSON.stringify(meta),
    at,
    at,
    r.id,
  );
}

/** Reads one reference again now and returns it as stored afterwards. Errors of the other system are passed on. */
export async function recheckNow(refId: string): Promise<ExternalRef> {
  const r = one<DueRef>(
    'SELECT id, source, kind, external_id, title, url, meta FROM external_refs WHERE id = ?',
    refId,
  );
  if (!r) throw notFound('Reference not found');
  const item = r.source === 'd3' ? await d3Lookup(d3Link(r.url) ? r.url : r.external_id) : null;
  if (r.source === 'd3' && !item) {
    const at = now();
    run(
      'UPDATE external_refs SET checked_at = ?, tried_at = NULL, gone_at = COALESCE(gone_at, ?) WHERE id = ?',
      at,
      at,
      r.id,
    );
  } else await recheck(r);
  return getRef(r.id);
}

/** A few at a time, so the other system is not flooded. */
async function recheckAll(rows: DueRef[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 5) await Promise.all(rows.slice(i, i + 5).map(recheck));
}

/**
 * Reads the objects in d.3, TOPdesk and Tenable referenced on a record again, at most every `maxAgeMinutes`, and only
 * reads: nothing is ever written to them.
 */
export async function refreshRefs(recordId: string, maxAgeMinutes = 15): Promise<ExternalRef[]> {
  const sources = connectedSources();
  if (sources.length) {
    const before = new Date(Date.now() - maxAgeMinutes * 60_000).toISOString();
    await recheckAll(
      all<DueRef>(
        `SELECT id, source, kind, external_id, title, url, meta FROM external_refs WHERE record_id = ? AND source IN (${sources.map(() => '?').join(',')})
       AND (checked_at IS NULL OR checked_at < ?) LIMIT 30`,
        recordId,
        ...sources,
        before,
      ),
    );
  }
  return refsOf(recordId);
}

/**
 * Background check: the references not checked for `maxAgeHours`, the oldest first, at most `limit` per call. One that failed is tried again after an hour. TOPdesk objects without an id of TOPdesk cannot be read. So a
 * document that is changed or deleted in d.3 shows in the gap checks without anybody opening the record.
 */
export async function refreshStaleRefs(maxAgeHours = 24, limit = 60): Promise<number> {
  const sources = connectedSources();
  if (!sources.length) return 0;
  const before = new Date(Date.now() - maxAgeHours * 3_600_000).toISOString();
  const rows = all<DueRef>(
    `SELECT x.id, x.source, x.kind, x.external_id, x.title, x.url, x.meta FROM external_refs x JOIN records r ON r.id = x.record_id
     WHERE r.deleted_at IS NULL AND x.source IN (${sources.map(() => '?').join(',')}) AND (x.checked_at IS NULL OR x.checked_at < ?)
       AND (x.tried_at IS NULL OR x.tried_at < ?) AND (x.source != 'topdesk' OR x.external_id LIKE '________-____-____-____-____________')
     ORDER BY COALESCE(x.tried_at, x.checked_at) IS NOT NULL, COALESCE(x.tried_at, x.checked_at) LIMIT ?`,
    ...sources,
    before,
    new Date(Date.now() - 3_600_000).toISOString(),
    limit,
  );
  await recheckAll(rows);
  return rows.length;
}

export type RefInput = {
  source?: unknown;
  kind?: unknown;
  external_id?: unknown;
  title?: unknown;
  url?: unknown;
  meta?: unknown;
  lookup?: unknown;
};

/**
 * What a reference points to. With `lookup` (an id, a number or a pasted link) the object is fetched from the other
 * system, so the stored title and link are the real ones. Without it the caller gives id and title, for example from a search result.
 */
export async function resolveRef(input: RefInput): Promise<ExternalItem> {
  const source = String(input.source ?? ''),
    kind = String(input.kind ?? '');
  checkSource(source, kind);
  if (typeof input.lookup === 'string' && input.lookup.trim()) {
    if (input.lookup.length > 500) throw badRequest('lookup is too long');
    const found = await lookupExternal(source, kind, input.lookup);
    if (!found) throw notFound(`${SOURCES[source].label} has no such ${kind}`);
    return found;
  }
  const external_id = typeof input.external_id === 'string' ? input.external_id.trim() : '';
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!external_id || external_id.length > 200) throw badRequest('external_id is required');
  if (!title || title.length > 300) throw badRequest('title is required');
  const url = typeof input.url === 'string' ? input.url.trim() : '';
  if (url && (!/^https?:\/\//i.test(url) || url.length > 1000))
    throw badRequest('url must be an http or https address');
  const meta: Record<string, string> = {};
  if (input.meta && typeof input.meta === 'object')
    for (const [k, v] of Object.entries(input.meta as object).slice(0, 12))
      if (typeof v === 'string' && v) meta[k.slice(0, 40)] = v.slice(0, 200);
  return { source, kind, external_id, title, url, meta };
}

/** Stores a reference that `resolveRef` produced. Synchronous, so it can follow other writes without a gap. */
export function insertRef(recordId: string, item: ExternalItem, actor: Actor): ExternalRef {
  const existing = one<Pick<ExternalRefRow, 'id'>>(
    'SELECT id FROM external_refs WHERE record_id = ? AND source = ? AND kind = ? AND external_id = ?',
    recordId,
    item.source,
    item.kind,
    item.external_id,
  );
  if (existing) throw new HttpError(409, 'This reference already exists on the record');
  const id = uuid();
  const at = now();
  run(
    'INSERT INTO external_refs (id, record_id, source, kind, external_id, title, url, meta, created_by, created_at, checked_at, seen_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    id,
    recordId,
    item.source,
    item.kind,
    item.external_id,
    item.title,
    item.url,
    JSON.stringify(item.meta),
    actor.id,
    at,
    at,
    at,
  );
  audit({
    actor,
    action: 'reference.added',
    entityType: 'record',
    entityId: recordId,
    summary: `${SOURCES[item.source].label} ${item.kind}: ${item.title}`,
  });
  return refsOf(recordId).find((r) => r.id === id)!;
}

export async function addRef(recordId: string, input: RefInput, actor: Actor): Promise<ExternalRef> {
  return insertRef(recordId, await resolveRef(input), actor);
}

/**
 * Marks a d.3 document as the source of a policy: the file the policy is kept in. A policy has at most one, so the
 * mark moves. `null` takes it away. Its version and state are compared with the policy in the gap checks.
 */
export function setRefRole(id: string, role: unknown, actor: Actor): ExternalRef {
  const r = getRef(id);
  if (role !== null && role !== 'source') throw badRequest('role must be "source" or null');
  if (role === 'source') {
    const module = one<{ module: string }>('SELECT module FROM records WHERE id = ?', r.record_id)?.module;
    if (module !== 'policies') throw badRequest('Only a policy has a source document');
    if (r.source !== 'd3' || r.kind !== 'document')
      throw badRequest('Only a d.3 document can be the source of a policy');
  }
  if ((r.role ?? null) === role) return r;
  tx(() => {
    if (role === 'source')
      run("UPDATE external_refs SET role = NULL WHERE record_id = ? AND role = 'source'", r.record_id);
    run('UPDATE external_refs SET role = ? WHERE id = ?', role, id);
  });
  audit({
    actor,
    action: role ? 'reference.source_set' : 'reference.source_cleared',
    entityType: 'record',
    entityId: r.record_id,
    summary: `${SOURCES[r.source]?.label ?? r.source} ${r.kind}: ${r.title}`,
  });
  return getRef(id);
}

export function getRef(id: string): ExternalRef {
  const r = one<ExternalRefRow & RefRow>('SELECT r.*, NULL AS created_by_name FROM external_refs r WHERE r.id = ?', id);
  if (!r) throw notFound('Reference not found');
  return refView(r);
}

export function removeRef(id: string, actor: Actor): void {
  const r = getRef(id);
  run('DELETE FROM external_refs WHERE id = ?', id);
  audit({
    actor,
    action: 'reference.removed',
    entityType: 'record',
    entityId: r.record_id,
    summary: `${SOURCES[r.source]?.label ?? r.source} ${r.kind}: ${r.title}`,
  });
}
