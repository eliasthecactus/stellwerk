import { all, one, run, parse } from '../db.js';
import { now, uuid } from '../crypto.js';
import { HttpError, badRequest, notFound, type Actor } from '../http.js';
import { audit } from './audit.js';
import { getSettings } from './settings.js';

/**
 * References from records to objects in other systems: documents in d.velop documents (d.3, cloud tenant or
 * on-premises d.3one), and assets and incidents in TOPdesk. Only the reference is stored (id, title, link);
 * the object itself stays in its system.
 */
export type Source = 'd3' | 'topdesk';
export type ExternalItem = { source: Source; kind: string; external_id: string; title: string; url: string; meta: Record<string, string> };
/** `seen_at`: when the object was last found in the other system. `gone_at`: since when it is missing there; title and details are then the copy kept here. */
export type ExternalRef = ExternalItem & { id: string; record_id: string; created_at: string; created_by_name: string | null; seen_at: string | null; gone_at: string | null };

export const SOURCES: Record<Source, { label: string; kinds: { key: string; label: { en: string; de: string } }[] }> = {
  d3: { label: 'd.3', kinds: [{ key: 'document', label: { en: 'Document', de: 'Dokument' } }] },
  topdesk: { label: 'TOPdesk', kinds: [{ key: 'asset', label: { en: 'Asset', de: 'Asset' } }, { key: 'incident', label: { en: 'Ticket', de: 'Ticket' } }] },
};

export function integrationStatus() {
  const { d3, topdesk } = getSettings().integrations;
  return {
    d3: { enabled: d3.enabled && !!d3.baseUrl, label: SOURCES.d3.label, kinds: SOURCES.d3.kinds },
    topdesk: { enabled: topdesk.enabled && !!topdesk.baseUrl, label: SOURCES.topdesk.label, kinds: SOURCES.topdesk.kinds },
  };
}

function checkSource(source: string, kind: string): asserts source is Source {
  const s = SOURCES[source as Source];
  if (!s) throw badRequest(`source must be one of ${Object.keys(SOURCES).join(', ')}`);
  if (!s.kinds.some((k) => k.key === kind)) throw badRequest(`kind must be one of ${s.kinds.map((k) => k.key).join(', ')} for ${source}`);
}

export async function getJson(name: string, url: string, headers: Record<string, string>, opts: { allow?: number[] } = {}): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(20_000) });
  } catch (err: any) {
    throw new HttpError(502, err?.name === 'TimeoutError' ? `${name} did not answer in time` : `${name} could not be reached`);
  }
  if (res.status === 204 || opts.allow?.includes(res.status)) return null;
  if (res.status === 401 || res.status === 403) throw new HttpError(502, `${name} rejected the credentials (${res.status})`);
  const raw = await res.text();
  if (!res.ok) throw new HttpError(502, `${name} answered with an error (${res.status}): ${raw.slice(0, 200)}`);
  try { return JSON.parse(raw); } catch { throw new HttpError(502, `${name} did not answer with JSON. Check the address.`); }
}

// ----- d.velop documents (d.3) -----
// The DMS app API is the same for a cloud tenant (https://<tenant>.d-velop.cloud) and for on-premises d.3one.

function d3Config() {
  const c = getSettings().integrations.d3;
  if (!c.enabled || !c.baseUrl) throw new HttpError(409, 'The d.3 connection is not set up');
  return c;
}
const d3Headers = (apiKey: string) => ({ accept: 'application/hal+json, application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) });

async function d3Repositories(): Promise<{ id: string; name: string }[]> {
  const c = d3Config();
  const body = await getJson('d.3', `${c.baseUrl}/dms/r`, d3Headers(c.apiKey));
  return (Array.isArray(body?.repositories) ? body.repositories : []).map((r: any) => ({ id: String(r.id), name: String(r.name ?? r.id) }));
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

function d3Item(repo: string, o: any): ExternalItem {
  const props: Record<string, string> = {};
  for (const p of Array.isArray(o?.sourceProperties) ? o.sourceProperties : []) if (p?.key && p.value !== undefined && p.value !== null && p.value !== '') props[String(p.key)] = String(p.value);
  const id = String(o.id);
  const meta: Record<string, string> = {};
  const put = (k: string, v?: string) => { if (v) meta[k] = v.slice(0, 200); };
  put('category', props.property_category || (Array.isArray(o?.sourceCategories) ? String(o.sourceCategories[0] ?? '') : ''));
  put('filename', props.property_filename);
  put('state', props.property_state);
  put('modified', props.property_last_modified_date);
  return {
    source: 'd3', kind: 'document', external_id: id,
    title: (props.property_caption || props.property_filename || id).slice(0, 300),
    url: `${getSettings().integrations.d3.baseUrl}/dms/r/${encodeURIComponent(repo)}/o2/${encodeURIComponent(id)}`,
    meta,
  };
}

async function d3Search(q: string): Promise<ExternalItem[]> {
  const c = d3Config();
  const repo = await d3Repository();
  const params = new URLSearchParams({ sourceid: `/dms/r/${repo}/source`, fulltext: q, page: '1', pagesize: '20' });
  const body = await getJson('d.3', `${c.baseUrl}/dms/r/${encodeURIComponent(repo)}/srm?${params}`, d3Headers(c.apiKey));
  return (Array.isArray(body?.items) ? body.items : []).filter((o: any) => o?.id).map((o: any) => d3Item(repo, o));
}

async function d3Lookup(idOrUrl: string): Promise<ExternalItem | null> {
  const c = d3Config();
  // A pasted link looks like https://tenant.d-velop.cloud/dms/r/<repository>/o2/<document id>#details
  const m = /\/dms\/r\/([^/?#]+)\/o2m?\/([^/?#]+)/.exec(idOrUrl);
  const repo = m ? decodeURIComponent(m[1]) : await d3Repository();
  const id = m ? decodeURIComponent(m[2]) : idOrUrl.trim();
  if (!/^[\w.-]{1,100}$/.test(id)) throw badRequest('That does not look like a d.3 document id or link');
  const params = new URLSearchParams({ sourceid: `/dms/r/${repo}/source` });
  const body = await getJson('d.3', `${c.baseUrl}/dms/r/${encodeURIComponent(repo)}/o2m/${encodeURIComponent(id)}?${params}`, d3Headers(c.apiKey), { allow: [404] });
  return body?.id ? d3Item(repo, body) : null;
}

// ----- TOPdesk -----
// Same access as TopFeed uses: operator login and application password (Basic auth), asset management API and incident API.

export function topdeskConfig() {
  const c = getSettings().integrations.topdesk;
  if (!c.enabled || !c.baseUrl) throw new HttpError(409, 'The TOPdesk connection is not set up');
  return c;
}
export const topdeskHeaders = (c: { username: string; password: string }) => ({ accept: 'application/json', authorization: 'Basic ' + Buffer.from(`${c.username}:${c.password}`, 'utf8').toString('base64') });

function topdeskAsset(base: string, o: any): ExternalItem {
  const id = String(o.id ?? o.unid);
  const meta: Record<string, string> = {};
  if (o['@type'] || o.type) meta.type = String(o['@type'] ?? o.type).slice(0, 200);
  if (o['@status']) meta.status = String(o['@status']).slice(0, 200);
  if (o.archived === true) meta.archived = 'yes';
  return { source: 'topdesk', kind: 'asset', external_id: id, title: String(o.name ?? o.text ?? id).slice(0, 300), url: `${base}/tas/secure/assetmgmt/card.html?unid=${encodeURIComponent(id)}`, meta };
}

function topdeskIncident(base: string, o: any): ExternalItem {
  const id = String(o.id);
  const number = String(o.number ?? '');
  const meta: Record<string, string> = {};
  const put = (k: string, v: unknown) => { if (typeof v === 'string' && v) meta[k] = v.slice(0, 200); };
  put('number', number);
  put('status', o.processingStatus?.name);
  put('caller', o.caller?.dynamicName);
  put('operator', o.operator?.name);
  put('category', o.category?.name);
  put('created', o.creationDate);
  if (o.closed === true) meta.closed = 'yes';
  const brief = String(o.briefDescription ?? '').trim();
  return { source: 'topdesk', kind: 'incident', external_id: id, title: [number, brief].filter(Boolean).join(' · ').slice(0, 300) || id, url: `${base}/tas/secure/incident?unid=${encodeURIComponent(id)}`, meta };
}

const looksLikeIncidentNumber = (q: string) => /^[A-Za-z]{0,4}\s?\d{2,}[\d\s-]*$/.test(q.trim());
const isUuid = (q: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q.trim());
const fiql = (v: string) => `'${v.replace(/[\\']/g, (c) => '\\' + c)}'`;

async function topdeskIncidentByNumber(q: string): Promise<ExternalItem | null> {
  const c = topdeskConfig();
  const o = await getJson('TOPdesk', `${c.baseUrl}/tas/api/incidents/number/${encodeURIComponent(q.trim())}`, topdeskHeaders(c), { allow: [404] });
  return o?.id ? topdeskIncident(c.baseUrl, o) : null;
}

async function topdeskSearch(kind: string, q: string): Promise<ExternalItem[]> {
  const c = topdeskConfig();
  const h = topdeskHeaders(c);
  if (kind === 'asset') {
    const params = new URLSearchParams({ nameFragment: q, fields: 'name', pageSize: '20' });
    const body = await getJson('TOPdesk', `${c.baseUrl}/tas/api/assetmgmt/assets?${params}`, h);
    return (Array.isArray(body?.dataSet) ? body.dataSet : []).filter((o: any) => o?.id || o?.unid).map((o: any) => topdeskAsset(c.baseUrl, o));
  }
  const found: ExternalItem[] = [];
  if (looksLikeIncidentNumber(q)) {
    const exact = await topdeskIncidentByNumber(q);
    if (exact) found.push(exact);
  }
  // FIQL knows "starts with" for text, not "contains".
  const query = looksLikeIncidentNumber(q) ? `number=sw=${fiql(q.trim())}` : `briefDescription=sw=${fiql(q)}`;
  const params = new URLSearchParams({ pageSize: '20', sort: 'creationDate:desc', query });
  const body = await getJson('TOPdesk', `${c.baseUrl}/tas/api/incidents?${params}`, h);
  for (const o of Array.isArray(body) ? body : []) if (o?.id && !found.some((f) => f.external_id === String(o.id))) found.push(topdeskIncident(c.baseUrl, o));
  return found;
}

async function topdeskLookup(kind: string, idOrUrl: string): Promise<ExternalItem | null> {
  const c = topdeskConfig();
  const h = topdeskHeaders(c);
  const unid = /[?&]unid=([0-9a-f-]{36})/i.exec(idOrUrl)?.[1] ?? idOrUrl.trim();
  if (kind === 'incident') {
    if (!isUuid(unid)) return topdeskIncidentByNumber(unid);
    const o = await getJson('TOPdesk', `${c.baseUrl}/tas/api/incidents/id/${encodeURIComponent(unid)}`, h, { allow: [404] });
    return o?.id ? topdeskIncident(c.baseUrl, o) : null;
  }
  if (isUuid(unid)) {
    const o = await getJson('TOPdesk', `${c.baseUrl}/tas/api/assetmgmt/assets/${encodeURIComponent(unid)}`, h, { allow: [404] });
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
  return source === 'd3' ? d3Search(query) : topdeskSearch(kind, query);
}

export async function lookupExternal(source: string, kind: string, idOrUrl: string): Promise<ExternalItem | null> {
  checkSource(source, kind);
  return source === 'd3' ? d3Lookup(idOrUrl) : topdeskLookup(kind, idOrUrl);
}

export async function testIntegration(source: string): Promise<{ ok: true; message: string }> {
  if (source === 'd3') {
    const repos = await d3Repositories();
    if (!repos.length) throw new HttpError(502, 'Connected to d.3, but the API key sees no repository');
    const wanted = getSettings().integrations.d3.repositoryId;
    if (wanted && !repos.some((r) => r.id === wanted)) throw new HttpError(502, `Connected to d.3, but the repository ${wanted} is not among: ${repos.map((r) => `${r.name} (${r.id})`).join(', ')}`);
    return { ok: true, message: `Connected to d.3. Repositories: ${repos.map((r) => `${r.name} (${r.id})`).join(', ')}` };
  }
  if (source === 'topdesk') {
    const c = topdeskConfig();
    const v = await getJson('TOPdesk', `${c.baseUrl}/tas/api/version`, topdeskHeaders(c));
    return { ok: true, message: `Connected to TOPdesk${v?.version ? ` (API ${v.version})` : ''}.` };
  }
  throw badRequest('Unknown integration');
}

const refView = (r: any): ExternalRef => ({ ...r, meta: parse(r.meta, {}) });

export function refsOf(recordId: string): ExternalRef[] {
  return all<any>('SELECT r.id, r.record_id, r.source, r.kind, r.external_id, r.title, r.url, r.meta, r.created_at, r.seen_at, r.gone_at, u.name AS created_by_name FROM external_refs r LEFT JOIN users u ON u.id = r.created_by WHERE r.record_id = ? ORDER BY r.source, r.kind, r.title COLLATE NOCASE', recordId).map(refView);
}

/**
 * Reads the TOPdesk objects referenced on a record again, at most every `maxAgeMinutes`, and only reads: nothing is
 * ever written to TOPdesk. What is found refreshes the copy kept here. What TOPdesk no longer has is marked as gone
 * and keeps its last copy. If TOPdesk cannot be reached, nothing changes.
 */
export async function refreshRefs(recordId: string, maxAgeMinutes = 15): Promise<ExternalRef[]> {
  const c = getSettings().integrations.topdesk;
  if (c.enabled && c.baseUrl) {
    const before = new Date(Date.now() - maxAgeMinutes * 60_000).toISOString();
    const due = all<any>("SELECT * FROM external_refs WHERE record_id = ? AND source = 'topdesk' AND (checked_at IS NULL OR checked_at < ?) LIMIT 30", recordId, before).filter((r) => isUuid(r.external_id));
    await Promise.all(due.map(async (r) => {
      let item: ExternalItem | null;
      try { item = await topdeskLookup(r.kind, r.external_id); } catch { return; }
      const at = now();
      if (!item) { run('UPDATE external_refs SET checked_at = ?, gone_at = COALESCE(gone_at, ?) WHERE id = ?', at, at, r.id); return; }
      // The answer for one object carries fewer details than a search result, so what is known stays unless it changed.
      const meta: Record<string, string> = { ...parse(r.meta, {}), ...item.meta };
      if (r.kind === 'asset' && !item.meta.archived) delete meta.archived;
      if (r.kind === 'incident' && !item.meta.closed) delete meta.closed;
      const title = item.title && item.title !== item.external_id ? item.title : r.title;
      run('UPDATE external_refs SET title = ?, url = ?, meta = ?, checked_at = ?, seen_at = ?, gone_at = NULL WHERE id = ?', title, item.url || r.url, JSON.stringify(meta), at, at, r.id);
    }));
  }
  return refsOf(recordId);
}

export type RefInput = { source?: unknown; kind?: unknown; external_id?: unknown; title?: unknown; url?: unknown; meta?: unknown; lookup?: unknown };

/**
 * Adds a reference. With `lookup` (an id, a number or a pasted link) the object is fetched from the other system, so
 * the stored title and link are the real ones. Without it the caller gives id and title, for example from a search result.
 */
export async function addRef(recordId: string, input: RefInput, actor: Actor): Promise<ExternalRef> {
  const source = String(input.source ?? ''), kind = String(input.kind ?? '');
  checkSource(source, kind);
  let item: ExternalItem;
  if (typeof input.lookup === 'string' && input.lookup.trim()) {
    if (input.lookup.length > 500) throw badRequest('lookup is too long');
    const found = await lookupExternal(source, kind, input.lookup);
    if (!found) throw notFound(`${SOURCES[source].label} has no such ${kind}`);
    item = found;
  } else {
    const external_id = typeof input.external_id === 'string' ? input.external_id.trim() : '';
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!external_id || external_id.length > 200) throw badRequest('external_id is required');
    if (!title || title.length > 300) throw badRequest('title is required');
    const url = typeof input.url === 'string' ? input.url.trim() : '';
    if (url && (!/^https?:\/\//i.test(url) || url.length > 1000)) throw badRequest('url must be an http or https address');
    const meta: Record<string, string> = {};
    if (input.meta && typeof input.meta === 'object') for (const [k, v] of Object.entries(input.meta as object).slice(0, 12)) if (typeof v === 'string' && v) meta[k.slice(0, 40)] = v.slice(0, 200);
    item = { source, kind, external_id, title, url, meta };
  }
  const existing = one<any>('SELECT id FROM external_refs WHERE record_id = ? AND source = ? AND kind = ? AND external_id = ?', recordId, item.source, item.kind, item.external_id);
  if (existing) throw new HttpError(409, 'This reference already exists on the record');
  const id = uuid();
  const at = now();
  run('INSERT INTO external_refs (id, record_id, source, kind, external_id, title, url, meta, created_by, created_at, checked_at, seen_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    id, recordId, item.source, item.kind, item.external_id, item.title, item.url, JSON.stringify(item.meta), actor.id, at, at, at);
  audit({ actor, action: 'reference.added', entityType: 'record', entityId: recordId, summary: `${SOURCES[item.source].label} ${item.kind}: ${item.title}` });
  return refsOf(recordId).find((r) => r.id === id)!;
}

export function getRef(id: string): ExternalRef {
  const r = one<any>('SELECT r.*, NULL AS created_by_name FROM external_refs r WHERE r.id = ?', id);
  if (!r) throw notFound('Reference not found');
  return refView(r);
}

export function removeRef(id: string, actor: Actor): void {
  const r = getRef(id);
  run('DELETE FROM external_refs WHERE id = ?', id);
  audit({ actor, action: 'reference.removed', entityType: 'record', entityId: r.record_id, summary: `${SOURCES[r.source]?.label ?? r.source} ${r.kind}: ${r.title}` });
}
