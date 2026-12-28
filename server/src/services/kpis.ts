/**
 * Key figures. A KPI is either recorded by hand or computed: one or more measures count or sum the items of a source
 * (TOPdesk assets and tickets, Microsoft Graph, the registers of this ISMS) that pass a filter, and a formula turns
 * the measures into the value, for example 100 * a / b. Values are kept over time.
 */
import { dayOf, noonOf, today } from '../day.js';
import { all, one, parse, run } from '../db.js';
import { now, uuid } from '../crypto.js';
import { HttpError, badRequest, notFound, systemActor, type Actor } from '../http.js';
import { isDate, moduleMap, type Label } from '../modules.js';
import { audit } from './audit.js';
import { getJson, topdeskConfig, topdeskHeaders } from './integrations.js';
import { getSettings } from './settings.js';
import { cleanRequest, connectionChoices, fetchItems, type RequestInput, type RequestSpec } from './requests.js';
import type { KpiRow, KpiValueRow, RecordRow } from '../rows.js';
import type { ConnectionTest, KpiStatus } from '../shared.js';

// ----- definition -----

export const OPS = [
  'eq',
  'ne',
  'contains',
  'not_contains',
  'starts_with',
  'ends_with',
  'in',
  'not_in',
  'gt',
  'gte',
  'lt',
  'lte',
  'empty',
  'not_empty',
  'true',
  'false',
  'older_than_days',
  'newer_than_days',
] as const;
export type Op = (typeof OPS)[number];
export type Cond = { all: Cond[] } | { any: Cond[] } | { not: Cond } | { field: string; op: Op; value?: unknown };
export const SOURCES = ['topdesk_assets', 'topdesk_incidents', 'graph', 'records', 'http'] as const;
export const AGGREGATES = ['count', 'sum', 'avg', 'min', 'max', 'distinct'] as const;
export type Measure = {
  name: string;
  source: (typeof SOURCES)[number];
  aggregate: (typeof AGGREGATES)[number];
  field?: string;
  filter?: Cond;
  template?: string;
  archived?: boolean;
  query?: string;
  path?: string;
  module?: string;
  request?: RequestSpec;
  itemsPath?: string;
  nextPath?: string;
};
export type Definition = { type: 'manual' } | { type: 'computed'; measures: Measure[]; formula: string };
export const FREQUENCIES: Record<string, number> = {
  manual: 0,
  hourly: 3_600_000,
  daily: 86_400_000,
  weekly: 7 * 86_400_000,
  monthly: 30 * 86_400_000,
};

/** An item of a source as it was fetched: free-form JSON. What a filter or a field names in it may be of any kind, or missing. */
export type Item = Record<string, unknown>;

/** What a request sends as a filter or a definition, before it is checked. */
export type CondInput = {
  all?: unknown;
  any?: unknown;
  not?: unknown;
  field?: unknown;
  op?: unknown;
  value?: unknown;
};
type Aggregate = Measure['aggregate'];
type MeasureInput = {
  name?: unknown;
  source?: unknown;
  aggregate?: unknown;
  field?: unknown;
  // Before the filter is checked, only whether its lists are empty is looked at.
  filter?: (CondInput & { all?: { length?: unknown }; any?: { length?: unknown } }) | null;
  template?: unknown;
  archived?: unknown;
  query?: unknown;
  path?: unknown;
  module?: unknown;
  request?: unknown;
  itemsPath?: unknown;
  nextPath?: unknown;
};
export type DefinitionInput = { type?: unknown; measures?: unknown; formula?: unknown };

const FIELD = /^[\w@$][\w@$ .\-/:]{0,119}$/;

export function cleanCond(c: CondInput | null | undefined, depth = 0): Cond {
  if (!c || typeof c !== 'object' || depth > 6) throw badRequest('A filter is nested too deeply or is not valid');
  if (Array.isArray(c.all)) return { all: c.all.slice(0, 50).map((x: CondInput) => cleanCond(x, depth + 1)) };
  if (Array.isArray(c.any)) return { any: c.any.slice(0, 50).map((x: CondInput) => cleanCond(x, depth + 1)) };
  if (c.not) return { not: cleanCond(c.not as CondInput, depth + 1) };
  if (typeof c.field !== 'string' || !FIELD.test(c.field.trim()))
    throw badRequest('A filter condition needs a field name');
  if (!OPS.includes(c.op as Op)) throw badRequest(`A filter operator must be one of ${OPS.join(', ')}`);
  const value = Array.isArray(c.value)
    ? c.value.slice(0, 200).map((v: unknown) => String(v).slice(0, 300))
    : c.value === undefined || c.value === null
      ? undefined
      : typeof c.value === 'object'
        ? undefined
        : c.value;
  return {
    field: c.field.trim(),
    op: c.op as Op,
    ...(value !== undefined ? { value: typeof value === 'string' ? value.slice(0, 500) : value } : {}),
  };
}

export function cleanDefinition(input: DefinitionInput | null | undefined): Definition {
  if (!input || input.type !== 'computed') return { type: 'manual' };
  if (!Array.isArray(input.measures) || !input.measures.length)
    throw badRequest('A computed KPI needs at least one measure');
  if (input.measures.length > 8) throw badRequest('A KPI can have at most 8 measures');
  // An entry may also be null or no object at all. The check of the source turns that away.
  const measures: Measure[] = input.measures.map((m: MeasureInput, i: number) => {
    const name = String(m?.name ?? String.fromCharCode(97 + i)).trim();
    if (!/^[a-z][a-z0-9_]{0,19}$/.test(name))
      throw badRequest('A measure name starts with a lower-case letter and has only letters, digits and underscores');
    if (!SOURCES.includes(m?.source as Measure['source']))
      throw badRequest(`${name}: source must be one of ${SOURCES.join(', ')}`);
    const aggregate = AGGREGATES.includes(m?.aggregate as Aggregate) ? (m.aggregate as Aggregate) : 'count';
    const out: Measure = { name, source: m.source as Measure['source'], aggregate };
    if (aggregate !== 'count') {
      if (typeof m.field !== 'string' || !FIELD.test(m.field.trim()))
        throw badRequest(`${name}: ${aggregate} needs a field`);
      out.field = m.field.trim();
    }
    if (m.filter && (m.filter.all?.length || m.filter.any?.length || m.filter.not || m.filter.field))
      out.filter = cleanCond(m.filter);
    if (m.source === 'topdesk_assets') {
      out.template = String(m.template ?? '')
        .trim()
        .slice(0, 200);
      out.archived = m.archived === true;
    }
    if (m.source === 'topdesk_incidents')
      out.query = String(m.query ?? '')
        .trim()
        .slice(0, 1000);
    if (m.source === 'graph') {
      out.path = String(m.path ?? '').trim();
      if (!/^\/(v1\.0|beta)\/[A-Za-z0-9_\-./()'$=&?,:%@ ]{1,900}$/.test(out.path) || out.path.includes('..'))
        throw badRequest(`${name}: the Graph path must start with /v1.0/ or /beta/`);
    }
    if (m.source === 'http') {
      out.request = cleanRequest(m.request as RequestInput, name);
      const path = (v: unknown) =>
        String(v ?? '')
          .trim()
          .slice(0, 200);
      out.itemsPath = path(m.itemsPath);
      out.nextPath = path(m.nextPath);
      if (![out.itemsPath, out.nextPath].every((p) => /^[\w@$.-]*$/.test(p)))
        throw badRequest(`${name}: a path is written like data.items`);
    }
    if (m.source === 'records') {
      out.module = String(m.module ?? '');
      if (!moduleMap.has(out.module)) throw badRequest(`${name}: unknown register "${out.module}"`);
    }
    return out;
  });
  if (new Set(measures.map((m) => m.name)).size !== measures.length)
    throw badRequest('Two measures have the same name');
  const formula =
    String(input.formula ?? '')
      .trim()
      .slice(0, 300) || measures[0].name;
  evaluateFormula(formula, Object.fromEntries(measures.map((m) => [m.name, 1]))); // rejects a formula that cannot be read
  return { type: 'computed', measures, formula };
}

// ----- formula: numbers, measure names, + - * / ( ), and min, max, round, abs, pct -----

const FUNCTIONS: Record<string, (...a: number[]) => number> = {
  min: Math.min,
  max: Math.max,
  abs: (x) => Math.abs(x),
  round: (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d,
  pct: (a, b) => (b ? (100 * a) / b : NaN),
};

export function evaluateFormula(formula: string, vars: Record<string, number>): number {
  const tokens = formula.match(/\s*(\d+(?:\.\d+)?|[a-z][a-z0-9_]*|[-+*/(),])\s*/gy)?.map((t) => t.trim()) ?? [];
  if (tokens.join('') !== formula.replace(/\s+/g, ''))
    throw badRequest('The formula contains a character that is not allowed');
  let i = 0;
  const fail = (): never => {
    throw badRequest('The formula cannot be read. Example: 100 * a / b');
  };
  const primary = (): number => {
    const t = tokens[i++];
    if (t === undefined) return fail();
    if (t === '(') {
      const v = sum();
      if (tokens[i++] !== ')') fail();
      return v;
    }
    if (t === '-') return -primary();
    if (/^\d/.test(t)) return Number(t);
    if (/^[a-z]/.test(t)) {
      if (tokens[i] === '(') {
        // Asked by its own name only: every object also answers to "constructor" and the like.
        if (!Object.hasOwn(FUNCTIONS, t)) throw badRequest(`The formula uses an unknown function "${t}"`);
        const fn = FUNCTIONS[t];
        i++;
        const args: number[] = [];
        if (tokens[i] !== ')') {
          do {
            args.push(sum());
          } while (tokens[i] === ',' && ++i);
        }
        if (tokens[i++] !== ')') fail();
        return fn(...args);
      }
      if (!Object.hasOwn(vars, t)) throw badRequest(`The formula uses "${t}", which is not a measure`);
      return vars[t];
    }
    return fail();
  };
  const product = (): number => {
    let v = primary();
    while (tokens[i] === '*' || tokens[i] === '/') {
      const op = tokens[i++];
      const r = primary();
      v = op === '*' ? v * r : v / r;
    }
    return v;
  };
  function sum(): number {
    let v = product();
    while (tokens[i] === '+' || tokens[i] === '-') {
      const op = tokens[i++];
      const r = product();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  const v = sum();
  if (i !== tokens.length) fail();
  return v;
}

// ----- filter -----

/** What can stand in one place of an item. */
type Value = Item | unknown[] | string | number | boolean | null | undefined;
/** A value as people would write it: the name of a drop-down option or person, not the object around it. */
const scalar = (v: Value): unknown =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v.name ?? v.displayName ?? v.text ?? v.value ?? v.id ?? JSON.stringify(v))
    : v;

/** Reads a dotted path. A list on the way yields the values of all its entries. */
export function valuesAt(item: unknown, path: string): unknown[] {
  let current: unknown[] = [item];
  const direct = item && typeof item === 'object' && path in item;
  for (const seg of direct ? [path] : path.split('.')) {
    current = current
      .flatMap((c) => (Array.isArray(c) ? c : [c]))
      .map((c) => (c && typeof c === 'object' ? (c as Item)[seg] : undefined));
  }
  return current.flatMap((c) => (Array.isArray(c) ? c : [c])).map(scalar);
}

const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim().toLowerCase());
const truthy = (v: unknown) => v === true || v === 1 || ['true', 'yes', 'ja', '1', 'x', 'on'].includes(text(v));
const isEmpty = (v: unknown) => v === null || v === undefined || text(v) === '';
function compare(a: unknown, b: unknown): number | null {
  const x = typeof a === 'number' ? a : Number(a),
    y = typeof b === 'number' ? b : Number(b);
  if (!isEmpty(a) && !isEmpty(b) && Number.isFinite(x) && Number.isFinite(y)) return x - y;
  const dx = Date.parse(String(a)),
    dy = Date.parse(String(b));
  if (Number.isFinite(dx) && Number.isFinite(dy)) return dx - dy;
  return isEmpty(a) || isEmpty(b) ? null : text(a).localeCompare(text(b));
}
const list = (v: unknown) => (Array.isArray(v) ? v : String(v ?? '').split(',')).map(text).filter(Boolean);

export function matches(item: unknown, c: Cond | undefined): boolean {
  if (!c) return true;
  if ('all' in c) return c.all.every((x) => matches(item, x));
  if ('any' in c) return c.any.some((x) => matches(item, x));
  if ('not' in c) return !matches(item, c.not);
  const vs = valuesAt(item, c.field);
  const some = (fn: (v: unknown) => boolean) => vs.some(fn);
  const days = (v: unknown) => (Date.now() - Date.parse(String(v))) / 86_400_000;
  switch (c.op) {
    case 'eq':
      return some((v) => (typeof c.value === 'boolean' ? truthy(v) === c.value : text(v) === text(c.value)));
    case 'ne':
      return !some((v) => (typeof c.value === 'boolean' ? truthy(v) === c.value : text(v) === text(c.value)));
    case 'contains':
      return some((v) => text(v).includes(text(c.value)));
    case 'not_contains':
      return !some((v) => text(v).includes(text(c.value)));
    case 'starts_with':
      return some((v) => text(v).startsWith(text(c.value)));
    case 'ends_with':
      return some((v) => text(v).endsWith(text(c.value)));
    case 'in':
      return some((v) => list(c.value).includes(text(v)));
    case 'not_in':
      return !some((v) => list(c.value).includes(text(v)));
    case 'gt':
      return some((v) => (compare(v, c.value) ?? -1) > 0);
    case 'gte':
      return some((v) => (compare(v, c.value) ?? -1) >= 0);
    case 'lt':
      return some((v) => (compare(v, c.value) ?? 1) < 0);
    case 'lte':
      return some((v) => (compare(v, c.value) ?? 1) <= 0);
    case 'empty':
      return vs.every(isEmpty);
    case 'not_empty':
      return some((v) => !isEmpty(v));
    case 'true':
      return some(truthy);
    case 'false':
      return !some(truthy);
    case 'older_than_days':
      return some((v) => !isEmpty(v) && days(v) > Number(c.value));
    case 'newer_than_days':
      return some((v) => !isEmpty(v) && days(v) <= Number(c.value));
  }
}

function fieldsUsed(m: Measure): string[] {
  const out = new Set<string>();
  const walk = (c: Cond | undefined) => {
    if (!c) return;
    if ('all' in c) c.all.forEach(walk);
    else if ('any' in c) c.any.forEach(walk);
    else if ('not' in c) walk(c.not);
    else out.add(c.field);
  };
  walk(m.filter);
  if (m.field) out.add(m.field);
  return [...out];
}

// ----- sources -----

const MAX_ITEMS = 200_000;

async function topdeskTemplates(): Promise<{ id: string; name: string }[]> {
  const c = topdeskConfig();
  const body = await getJson<{ dataSet?: unknown }>(
    'TOPdesk',
    `${c.baseUrl}/tas/api/assetmgmt/templates`,
    topdeskHeaders(c),
  );
  return (Array.isArray(body?.dataSet) ? body.dataSet : [])
    .filter((t: Item | null) => t?.id)
    .map((t: Item) => ({ id: String(t.id), name: String(t.text ?? t.name ?? t.id) }));
}

async function topdeskAssets(template: string, archived: boolean, fields: string[]): Promise<Item[]> {
  const c = topdeskConfig();
  const h = topdeskHeaders(c);
  let templateId = '';
  if (template) {
    const all = await topdeskTemplates();
    const hit = all.find((t) => t.id === template) ?? all.find((t) => t.name.toLowerCase() === template.toLowerCase());
    if (!hit)
      throw new HttpError(
        502,
        `TOPdesk has no asset template "${template}". Templates: ${all
          .map((t) => t.name)
          .slice(0, 30)
          .join(', ')}`,
      );
    templateId = hit.id;
  }
  const names = [...new Set(['name', ...fields.map((f) => f.split('.')[0])])];
  const items = new Map<string, Item>();
  for (const arch of archived ? [false, true] : [false]) {
    let previous = '';
    // The list ends with an empty page. A short page does not end it, because TOPdesk may cap the page size.
    for (let start = 0, pages = 0; ; pages++) {
      const q = new URLSearchParams({
        ...(templateId ? { templateId } : {}),
        archived: String(arch),
        pageStart: String(start),
        pageSize: '100',
        fields: names.join(','),
      });
      const body = await getJson<{ dataSet?: unknown }>('TOPdesk', `${c.baseUrl}/tas/api/assetmgmt/assets?${q}`, h);
      const page: Item[] = Array.isArray(body?.dataSet) ? body.dataSet : [];
      if (!page.length) break;
      const ids = page.map((p) => String(p.id ?? p.unid ?? p.name)).join(',');
      if (ids === previous || pages > 2000)
        throw new HttpError(502, 'TOPdesk returned the same page of assets twice. The list would be incomplete.');
      previous = ids;
      for (const p of page) items.set(String(p.id ?? p.unid ?? p.name), { ...p, archived: arch });
      if (items.size > MAX_ITEMS)
        throw new HttpError(502, 'The asset list is too large for a KPI. Narrow it down with a template.');
      start += page.length;
    }
  }
  return [...items.values()];
}

async function topdeskIncidents(query: string): Promise<Item[]> {
  const c = topdeskConfig();
  const h = topdeskHeaders(c);
  const items: Item[] = [];
  for (let start = 0; ;) {
    const q = new URLSearchParams({ pageStart: String(start), pageSize: '1000', ...(query ? { query } : {}) });
    const body = await getJson('TOPdesk', `${c.baseUrl}/tas/api/incidents?${q}`, h);
    const page: Item[] = Array.isArray(body) ? body : [];
    items.push(...page);
    if (page.length < 1000) break;
    start += page.length;
    if (items.length > MAX_ITEMS)
      throw new HttpError(502, 'The ticket list is too large for a KPI. Narrow it down with a query.');
  }
  return items;
}

type TokenAnswer = { access_token?: string; expires_in?: number | string; error?: string; error_description?: string };
let graphToken: { key: string; token: string; expires: number } | null = null;

export async function graphAccessToken(): Promise<string> {
  const g = getSettings().integrations.m365;
  if (!g.enabled || !g.tenantId || !g.clientId || !g.clientSecret)
    throw new HttpError(409, 'The Microsoft 365 connection is not set up');
  const key = `${g.tenantId}:${g.clientId}`;
  if (graphToken && graphToken.key === key && graphToken.expires > Date.now() + 60_000) return graphToken.token;
  let res: Response;
  try {
    res = await fetch(`${graphLogin}/${encodeURIComponent(g.tenantId)}/oauth2/v2.0/token`, {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: g.clientId,
        client_secret: g.clientSecret,
        scope: 'https://graph.microsoft.com/.default',
      }),
    });
  } catch {
    throw new HttpError(502, 'Microsoft sign-in could not be reached');
  }
  const body: TokenAnswer = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token)
    throw new HttpError(
      502,
      `Microsoft sign-in failed: ${String(body.error_description || body.error || res.status)
        .split('\n')[0]
        .slice(0, 300)}`,
    );
  graphToken = { key, token: body.access_token, expires: Date.now() + (Number(body.expires_in) || 3000) * 1000 };
  return graphToken.token;
}

// Tests point these at a local stand-in.
let graphBase = 'https://graph.microsoft.com';
let graphLogin = 'https://login.microsoftonline.com';
export const setGraphEndpoints = (base: string | null, login: string | null) => {
  graphBase = base ?? 'https://graph.microsoft.com';
  graphLogin = login ?? 'https://login.microsoftonline.com';
  graphToken = null;
};

/**
 * All items of a Graph list, page after page. Also used by training (attack simulations) and access reviews.
 * A caller that knows what the list holds names it, as in `graphItems<GraphMember>(…)`. As with a row in `one<T>()`,
 * that is what the caller expects of Graph, not something that is checked here.
 */
export async function graphItems<T = Item>(
  path: string,
  purpose = 'a KPI',
  opts: { pages?: number } = {},
): Promise<T[]> {
  const token = await graphAccessToken();
  const headers = { accept: 'application/json', authorization: `Bearer ${token}`, ConsistencyLevel: 'eventual' };
  const items: Item[] = [];
  let url: string | null = graphBase + path;
  for (let pages = 0; url; pages++) {
    const body: Item | null = await getJson<Item>('Microsoft Graph', url, headers);
    if (Array.isArray(body?.value)) items.push(...body.value);
    else if (body) items.push(body);
    const next: unknown = body?.['@odata.nextLink'];
    // Only links back to Graph are followed, so the token never travels to another host.
    url = typeof next === 'string' && next.startsWith(graphBase + '/') ? next : null;
    // A search for a picker wants the first matches, not every page.
    if (opts.pages && pages + 1 >= opts.pages) break;
    if (pages > 500 || items.length > MAX_ITEMS)
      throw new HttpError(
        502,
        `Microsoft Graph returned too many items for ${purpose}. Narrow the request with $filter.`,
      );
  }
  return items as T[];
}

function recordItems(module: string): Item[] {
  const mod = moduleMap.get(module);
  if (!mod) throw badRequest(`Unknown register "${module}"`);
  return all<
    Pick<RecordRow, 'ref' | 'title' | 'status' | 'data' | 'created_at' | 'updated_at'> & { owner: string | null }
  >(
    'SELECT r.ref, r.title, r.status, r.data, r.created_at, r.updated_at, u.name AS owner FROM records r LEFT JOIN users u ON u.id = r.owner_id WHERE r.module = ? AND r.deleted_at IS NULL',
    module,
  ).map((r) => ({
    ...parse<Record<string, unknown>>(r.data, {}),
    ref: r.ref,
    title: r.title,
    status: r.status,
    owner: r.owner,
    created_at: r.created_at,
    updated_at: r.updated_at,
    open: !mod.closedStatuses.includes(r.status),
  }));
}

// ----- evaluation -----

/** `sample` holds the first items that matched, shortened: an object with its fields, or the value of an item that is none. */
export type MeasureResult = { value: number; matched: number; total: number; sample: unknown[]; fields: string[] };

/** An item with fields. A list from an HTTP source may also hold plain texts, numbers or lists, which have none. */
const hasFields = (v: unknown): v is Item => !!v && typeof v === 'object' && !Array.isArray(v);

function fieldNames(items: unknown[]): string[] {
  const out = new Set<string>();
  const walk = (o: Item, prefix: string, depth: number) => {
    for (const [k, v] of Object.entries(o)) {
      const p = prefix ? `${prefix}.${k}` : k;
      if (k.startsWith('@odata')) continue;
      if (hasFields(v) && depth < 2 && !('name' in v || 'displayName' in v)) walk(v, p, depth + 1);
      else out.add(p);
    }
  };
  for (const i of items.slice(0, 50)) if (hasFields(i)) walk(i, '', 0);
  return [...out].sort().slice(0, 300);
}

const short = (v: unknown): unknown =>
  typeof v === 'string' ? v.slice(0, 200) : Array.isArray(v) ? v.slice(0, 5).map(scalar) : scalar(v as Value);
/** An item for the preview. One without fields, such as a text in a list of texts, is shown as that one value. */
const trim = (item: unknown): unknown =>
  hasFields(item)
    ? Object.fromEntries(
        Object.entries(item)
          .filter(([k]) => !k.startsWith('@odata'))
          .slice(0, 40)
          .map(([k, v]) => [k, short(v)]),
      )
    : short(item);

export async function evaluate(def: Definition): Promise<{ value: number; measures: Record<string, MeasureResult> }> {
  if (def.type !== 'computed') throw badRequest('This KPI is recorded by hand');
  const cache = new Map<string, Promise<unknown[]>>();
  const wanted = (pred: (m: Measure) => boolean) => [...new Set(def.measures.filter(pred).flatMap(fieldsUsed))];
  const fetchFor = (m: Measure): Promise<unknown[]> => {
    const key = JSON.stringify([
      m.source,
      m.template,
      m.archived,
      m.query,
      m.path,
      m.module,
      m.request,
      m.itemsPath,
      m.nextPath,
    ]);
    if (!cache.has(key)) {
      cache.set(
        key,
        m.source === 'topdesk_assets'
          ? topdeskAssets(
              m.template ?? '',
              !!m.archived,
              wanted((x) => x.source === 'topdesk_assets' && x.template === m.template),
            )
          : m.source === 'topdesk_incidents'
            ? topdeskIncidents(m.query ?? '')
            : m.source === 'graph'
              ? graphItems(m.path!)
              : m.source === 'http'
                ? fetchItems(m.request!, m.itemsPath, m.nextPath)
                : Promise.resolve(recordItems(m.module!)),
      );
    }
    return cache.get(key)!;
  };
  const measures: Record<string, MeasureResult> = {};
  for (const m of def.measures) {
    const items = await fetchFor(m);
    const hit = items.filter((i) => matches(i, m.filter));
    let value = hit.length;
    if (m.aggregate !== 'count') {
      const vs = hit.flatMap((i) => valuesAt(i, m.field!)).filter((v) => v !== null && v !== undefined && v !== '');
      const nums = vs.map(Number).filter(Number.isFinite);
      value =
        m.aggregate === 'distinct'
          ? new Set(vs.map((v) => String(v).toLowerCase())).size
          : !nums.length
            ? 0
            : m.aggregate === 'sum'
              ? nums.reduce((a, b) => a + b, 0)
              : m.aggregate === 'avg'
                ? nums.reduce((a, b) => a + b, 0) / nums.length
                : nums.reduce((a, b) => (m.aggregate === 'min' ? (b < a ? b : a) : b > a ? b : a));
    }
    measures[m.name] = {
      value,
      matched: hit.length,
      total: items.length,
      sample: hit.slice(0, 5).map(trim),
      fields: fieldNames(items),
    };
  }
  const value = evaluateFormula(
    def.formula,
    Object.fromEntries(Object.entries(measures).map(([k, v]) => [k, v.value])),
  );
  if (!Number.isFinite(value))
    throw new HttpError(422, 'The formula gave no number. A measure it divides by is probably zero.');
  return { value: Math.round(value * 1e6) / 1e6, measures };
}

// ----- storage -----

export type { KpiStatus };
export function statusOf(
  k: { direction: string; target: number | null; warn: number | null },
  value: number | null | undefined,
): KpiStatus {
  if (value === null || value === undefined || k.target === null) return 'none';
  const up = k.direction !== 'down';
  if (up ? value >= k.target : value <= k.target) return 'good';
  if (k.warn !== null && (up ? value >= k.warn : value <= k.warn)) return 'warn';
  return 'bad';
}

type Listed = KpiRow & { owner_name: string | null };

function shape(k: Listed, trend = 30) {
  const values = all<{ ts: string; value: number }>(
    'SELECT ts, value FROM kpi_values WHERE kpi_id = ? ORDER BY ts DESC LIMIT ?',
    k.id,
    trend,
  ).reverse();
  const latest = values.at(-1) ?? null;
  return {
    id: k.id,
    name: k.name,
    description: k.description,
    unit: k.unit,
    decimals: k.decimals,
    direction: k.direction,
    target: k.target,
    warn: k.warn,
    frequency: k.frequency,
    definition: parse<Definition>(k.definition, { type: 'manual' }),
    owner_id: k.owner_id,
    owner: k.owner_name ?? null,
    pinned: !!k.pinned,
    enabled: !!k.enabled,
    last_run_at: k.last_run_at,
    last_error: k.last_error,
    created_at: k.created_at,
    updated_at: k.updated_at,
    latest,
    previous: values.at(-2) ?? null,
    status: statusOf(k, latest?.value),
    trend: values,
  };
}
const SELECT = 'SELECT k.*, u.name AS owner_name FROM kpis k LEFT JOIN users u ON u.id = k.owner_id';

export const listKpis = () => all<Listed>(`${SELECT} ORDER BY k.pinned DESC, k.name`).map((k) => shape(k));

function getRow(id: string) {
  const k = one<Listed>(`${SELECT} WHERE k.id = ?`, id);
  if (!k) throw notFound('KPI not found');
  return k;
}

/** How a computed value came about. A value recorded by hand has none of it. */
type ValueDetails = {
  formula?: string;
  measures?: Record<string, Pick<MeasureResult, 'value' | 'matched' | 'total'>>;
};

export function getKpi(id: string) {
  const k = getRow(id);
  return {
    ...shape(k, 400),
    values: all<Omit<KpiValueRow, 'kpi_id' | 'created_at'>>(
      'SELECT v.id, v.ts, v.value, v.note, v.source, v.details, u.name AS created_by FROM kpi_values v LEFT JOIN users u ON u.id = v.created_by WHERE v.kpi_id = ? ORDER BY v.ts DESC LIMIT 500',
      id,
    ).map((v) => ({ ...v, details: parse<ValueDetails>(v.details, {}) })),
  };
}

export type KpiInput = {
  name?: unknown;
  description?: unknown;
  unit?: unknown;
  decimals?: unknown;
  direction?: unknown;
  target?: unknown;
  warn?: unknown;
  frequency?: unknown;
  definition?: unknown;
  owner_id?: unknown;
  pinned?: unknown;
  enabled?: unknown;
};

function clean(input: KpiInput, before?: KpiRow) {
  const num = (v: unknown, what: string) => {
    if (v === null || v === '' || v === undefined) return null;
    const n = Number(v);
    if (!Number.isFinite(n)) throw badRequest(`${what} must be a number`);
    return n;
  };
  const name =
    input.name === undefined
      ? before?.name
      : String(input.name ?? '')
          .trim()
          .slice(0, 160);
  if (!name) throw badRequest('name is required');
  const definition =
    input.definition === undefined
      ? parse<Definition>(before?.definition, { type: 'manual' })
      : cleanDefinition(input.definition as DefinitionInput);
  let frequency = input.frequency === undefined ? (before?.frequency ?? 'manual') : String(input.frequency);
  if (!(frequency in FREQUENCIES)) throw badRequest(`frequency must be one of ${Object.keys(FREQUENCIES).join(', ')}`);
  if (definition.type === 'manual') frequency = 'manual';
  const owner = input.owner_id === undefined ? (before?.owner_id ?? null) : input.owner_id || null;
  if (owner && !one('SELECT 1 FROM users WHERE id = ?', owner)) throw badRequest('owner_id: unknown user');
  const decimals = input.decimals === undefined ? (before?.decimals ?? 0) : Number(input.decimals);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 4) throw badRequest('decimals must be between 0 and 4');
  return {
    name,
    description:
      input.description === undefined ? (before?.description ?? '') : String(input.description ?? '').slice(0, 2000),
    unit:
      input.unit === undefined
        ? (before?.unit ?? '')
        : String(input.unit ?? '')
            .trim()
            .slice(0, 20),
    decimals,
    direction:
      (input.direction === undefined ? (before?.direction ?? 'up') : input.direction) === 'down' ? 'down' : 'up',
    target: input.target === undefined ? (before?.target ?? null) : num(input.target, 'target'),
    warn: input.warn === undefined ? (before?.warn ?? null) : num(input.warn, 'warn'),
    frequency,
    definition: JSON.stringify(definition),
    owner_id: owner as string | null,
    pinned: (input.pinned === undefined ? !!before?.pinned : input.pinned === true) ? 1 : 0,
    enabled: (input.enabled === undefined ? (before?.enabled ?? 1) : input.enabled !== false) ? 1 : 0,
  };
}

export function createKpi(input: KpiInput, actor: Actor) {
  const k = clean(input);
  const id = uuid();
  run(
    'INSERT INTO kpis (id, name, description, unit, decimals, direction, target, warn, frequency, definition, owner_id, pinned, enabled, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id,
    k.name,
    k.description,
    k.unit,
    k.decimals,
    k.direction,
    k.target,
    k.warn,
    k.frequency,
    k.definition,
    k.owner_id,
    k.pinned,
    k.enabled,
    actor.id,
    now(),
    now(),
  );
  audit({ actor, action: 'kpi.created', entityType: 'kpi', entityId: id, summary: k.name });
  return getKpi(id);
}

export function updateKpi(id: string, input: KpiInput, actor: Actor) {
  const k = clean(input, getRow(id));
  run(
    'UPDATE kpis SET name = ?, description = ?, unit = ?, decimals = ?, direction = ?, target = ?, warn = ?, frequency = ?, definition = ?, owner_id = ?, pinned = ?, enabled = ?, updated_at = ? WHERE id = ?',
    k.name,
    k.description,
    k.unit,
    k.decimals,
    k.direction,
    k.target,
    k.warn,
    k.frequency,
    k.definition,
    k.owner_id,
    k.pinned,
    k.enabled,
    now(),
    id,
  );
  audit({ actor, action: 'kpi.updated', entityType: 'kpi', entityId: id, summary: k.name });
  return getKpi(id);
}

export function deleteKpi(id: string, actor: Actor): void {
  const k = getRow(id);
  run('DELETE FROM kpis WHERE id = ?', id);
  audit({ actor, action: 'kpi.deleted', entityType: 'kpi', entityId: id, summary: k.name });
}

export function addValue(id: string, input: { value?: unknown; date?: unknown; note?: unknown }, actor: Actor) {
  const k = getRow(id);
  const value = typeof input.value === 'string' && input.value.trim() ? Number(input.value) : input.value;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw badRequest('value must be a number');
  let ts = now();
  if (input.date) {
    if (
      typeof input.date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}/.test(input.date) ||
      !Number.isFinite(Date.parse(input.date)) ||
      // Reading alone takes the 30th of February, as the 2nd of March.
      !isDate(input.date.slice(0, 10))
    )
      throw badRequest('date must be a date (YYYY-MM-DD)');
    if (Date.parse(input.date) > Date.now() + 86_400_000) throw badRequest('date cannot be in the future');
    ts =
      input.date.length === 10
        ? input.date === today()
          ? ts
          : noonOf(input.date)
        : new Date(input.date).toISOString();
  }
  run(
    'INSERT INTO kpi_values (id, kpi_id, ts, value, note, source, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)',
    uuid(),
    id,
    ts,
    value,
    String(input.note ?? '').slice(0, 500),
    'manual',
    actor.id,
    now(),
  );
  audit({
    actor,
    action: 'kpi.value_recorded',
    entityType: 'kpi',
    entityId: id,
    summary: `${k.name}: ${value}${k.unit ? ' ' + k.unit : ''}`,
  });
  return getKpi(id);
}

export function deleteValue(id: string, valueId: string, actor: Actor) {
  const k = getRow(id);
  const v = one<KpiValueRow>('SELECT * FROM kpi_values WHERE id = ? AND kpi_id = ?', valueId, id);
  if (!v) throw notFound('Value not found');
  run('DELETE FROM kpi_values WHERE id = ?', valueId);
  audit({
    actor,
    action: 'kpi.value_deleted',
    entityType: 'kpi',
    entityId: id,
    summary: `${k.name}: ${v.value} (${dayOf(v.ts)})`,
  });
  return getKpi(id);
}

/** Computes a KPI now and stores the value. A failure is kept on the KPI and never thrown into the scheduler. */
export async function runKpi(id: string, actor: Actor = systemActor) {
  const k = getRow(id);
  const def = parse<Definition>(k.definition, { type: 'manual' });
  if (def.type !== 'computed') throw badRequest('This KPI is recorded by hand');
  try {
    const result = await evaluate(def);
    const details = {
      formula: def.formula,
      measures: Object.fromEntries(
        Object.entries(result.measures).map(([n, m]) => [n, { value: m.value, matched: m.matched, total: m.total }]),
      ),
    };
    run(
      'INSERT INTO kpi_values (id, kpi_id, ts, value, note, source, details, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      uuid(),
      id,
      now(),
      result.value,
      '',
      'auto',
      JSON.stringify(details),
      actor.id,
      now(),
    );
    run('UPDATE kpis SET last_run_at = ?, last_error = NULL WHERE id = ?', now(), id);
  } catch (err) {
    run(
      'UPDATE kpis SET last_run_at = ?, last_error = ? WHERE id = ?',
      now(),
      String((err as Error | null)?.message || err).slice(0, 500),
      id,
    );
    if (actor !== systemActor) throw err;
  }
  return getKpi(id);
}

export async function runDueKpis(): Promise<void> {
  for (const k of all<Pick<KpiRow, 'id' | 'frequency' | 'last_run_at'>>(
    "SELECT id, frequency, last_run_at FROM kpis WHERE enabled = 1 AND frequency != 'manual'",
  )) {
    const every = FREQUENCIES[k.frequency];
    if (!every || (k.last_run_at && Date.parse(k.last_run_at) + every > Date.now())) continue;
    await runKpi(k.id).catch(() => undefined);
  }
}

export async function testM365(): Promise<ConnectionTest> {
  graphToken = null;
  await graphAccessToken();
  return {
    ok: true,
    message:
      'Microsoft accepted the app registration. Whether a KPI may read its data depends on the API permissions of the app.',
  };
}

export async function sourceInfo() {
  const s = getSettings().integrations;
  return {
    topdesk: s.topdesk.enabled && !!s.topdesk.baseUrl,
    m365: s.m365.enabled && !!s.m365.tenantId && !!s.m365.clientId,
    ops: OPS,
    aggregates: AGGREGATES,
    frequencies: Object.keys(FREQUENCIES),
    presets: PRESETS,
    connections: connectionChoices(),
  };
}
export const topdeskTemplateList = () => topdeskTemplates();

// ----- ready-made definitions -----

const L = (en: string, de: string): Label => ({ en, de });
const share = (source: Measure['source'], params: Partial<Measure>, base: Cond | undefined, hit: Cond): Definition => ({
  type: 'computed',
  formula: '100 * a / b',
  measures: [
    { name: 'a', source, aggregate: 'count', ...params, filter: base ? { all: [base, hit] } : hit },
    { name: 'b', source, aggregate: 'count', ...params, ...(base ? { filter: base } : {}) },
  ],
});
const REG = '/v1.0/reports/authenticationMethods/userRegistrationDetails';
const DEVICES =
  '/v1.0/deviceManagement/managedDevices?$select=id,deviceName,operatingSystem,complianceState,isEncrypted,lastSyncDateTime,managedDeviceOwnerType';

export const PRESETS: {
  key: string;
  requires: 'm365' | 'topdesk' | null;
  name: Label;
  description: Label;
  unit: string;
  direction: 'up' | 'down';
  target: number | null;
  frequency: string;
  definition: Definition;
}[] = [
  {
    key: 'm365_mfa',
    requires: 'm365',
    unit: '%',
    direction: 'up',
    target: 100,
    frequency: 'daily',
    name: L('Users with MFA registered', 'Benutzer mit registrierter MFA'),
    description: L(
      'Share of member accounts that have registered a multi-factor method. Needs the Graph permission AuditLog.Read.All.',
      'Anteil der Mitgliederkonten mit registrierter Multi-Faktor-Methode. Benötigt die Graph-Berechtigung AuditLog.Read.All.',
    ),
    definition: share(
      'graph',
      { path: REG },
      { field: 'userType', op: 'eq', value: 'member' },
      { field: 'isMfaRegistered', op: 'true' },
    ),
  },
  {
    key: 'm365_admins_no_mfa',
    requires: 'm365',
    unit: '',
    direction: 'down',
    target: 0,
    frequency: 'daily',
    name: L('Administrators without MFA', 'Administratoren ohne MFA'),
    description: L(
      'Accounts with an administrator role that have no multi-factor method registered.',
      'Konten mit Administratorrolle ohne registrierte Multi-Faktor-Methode.',
    ),
    definition: {
      type: 'computed',
      formula: 'a',
      measures: [
        {
          name: 'a',
          source: 'graph',
          aggregate: 'count',
          path: REG,
          filter: {
            all: [
              { field: 'isAdmin', op: 'true' },
              { field: 'isMfaRegistered', op: 'false' },
            ],
          },
        },
      ],
    },
  },
  {
    key: 'intune_compliant',
    requires: 'm365',
    unit: '%',
    direction: 'up',
    target: 95,
    frequency: 'daily',
    name: L('Compliant devices in Intune', 'Konforme Geräte in Intune'),
    description: L(
      'Share of managed devices that Intune reports as compliant. Needs DeviceManagementManagedDevices.Read.All.',
      'Anteil der verwalteten Geräte, die Intune als konform meldet. Benötigt DeviceManagementManagedDevices.Read.All.',
    ),
    definition: share('graph', { path: DEVICES }, undefined, {
      field: 'complianceState',
      op: 'eq',
      value: 'compliant',
    }),
  },
  {
    key: 'intune_encrypted',
    requires: 'm365',
    unit: '%',
    direction: 'up',
    target: 100,
    frequency: 'daily',
    name: L('Encrypted Windows devices', 'Verschlüsselte Windows-Geräte'),
    description: L(
      'Share of Windows devices in Intune with an encrypted disk (BitLocker).',
      'Anteil der Windows-Geräte in Intune mit verschlüsseltem Datenträger (BitLocker).',
    ),
    definition: share(
      'graph',
      { path: DEVICES },
      { field: 'operatingSystem', op: 'eq', value: 'Windows' },
      { field: 'isEncrypted', op: 'true' },
    ),
  },
  {
    key: 'intune_stale',
    requires: 'm365',
    unit: '',
    direction: 'down',
    target: 0,
    frequency: 'daily',
    name: L('Devices without contact for 30 days', 'Geräte ohne Kontakt seit 30 Tagen'),
    description: L(
      'Managed devices that have not synchronised with Intune for more than 30 days.',
      'Verwaltete Geräte, die sich seit mehr als 30 Tagen nicht mit Intune synchronisiert haben.',
    ),
    definition: {
      type: 'computed',
      formula: 'a',
      measures: [
        {
          name: 'a',
          source: 'graph',
          aggregate: 'count',
          path: DEVICES,
          filter: { field: 'lastSyncDateTime', op: 'older_than_days', value: 30 },
        },
      ],
    },
  },
  {
    key: 'secure_score',
    requires: 'm365',
    unit: '%',
    direction: 'up',
    target: 70,
    frequency: 'daily',
    name: L('Microsoft Secure Score', 'Microsoft Secure Score'),
    description: L(
      'Current Secure Score as a share of the maximum. Needs SecurityEvents.Read.All.',
      'Aktueller Secure Score als Anteil am Maximum. Benötigt SecurityEvents.Read.All.',
    ),
    definition: {
      type: 'computed',
      formula: '100 * a / b',
      measures: [
        {
          name: 'a',
          source: 'graph',
          aggregate: 'max',
          field: 'currentScore',
          path: '/v1.0/security/secureScores?$top=1',
        },
        { name: 'b', source: 'graph', aggregate: 'max', field: 'maxScore', path: '/v1.0/security/secureScores?$top=1' },
      ],
    },
  },
  {
    key: 'topdesk_checkbox',
    requires: 'topdesk',
    unit: '%',
    direction: 'up',
    target: 100,
    frequency: 'daily',
    name: L('TOPdesk assets with a box ticked', 'TOPdesk-Assets mit gesetztem Häkchen'),
    description: L(
      'Example: of all assets of one template that match a field, the share with a check box ticked, such as BitLocker. Replace the template and the field names with yours.',
      'Beispiel: Anteil der Assets einer Vorlage, die ein Feld erfüllen und bei denen ein Häkchen gesetzt ist, etwa BitLocker. Ersetzen Sie Vorlage und Feldnamen durch Ihre eigenen.',
    ),
    definition: share(
      'topdesk_assets',
      { template: 'Notebook' },
      { field: 'status', op: 'eq', value: 'In use' },
      { field: 'bitlocker', op: 'true' },
    ),
  },
  {
    key: 'topdesk_open_major',
    requires: 'topdesk',
    unit: '',
    direction: 'down',
    target: 0,
    frequency: 'hourly',
    name: L('Open major incidents in TOPdesk', 'Offene Major Incidents in TOPdesk'),
    description: L(
      'Tickets that are not closed and are marked as major incident. Adjust the query to your set-up.',
      'Tickets, die nicht geschlossen und als Major Incident markiert sind. Passen Sie die Abfrage an Ihre Umgebung an.',
    ),
    definition: {
      type: 'computed',
      formula: 'a',
      measures: [
        {
          name: 'a',
          source: 'topdesk_incidents',
          aggregate: 'count',
          query: 'closed==false',
          filter: { field: 'majorCall', op: 'true' },
        },
      ],
    },
  },
  {
    key: 'controls_proven',
    requires: null,
    unit: '%',
    direction: 'up',
    target: 90,
    frequency: 'daily',
    name: L('Controls with valid evidence', 'Controls mit gültigem Nachweis'),
    description: L(
      'Share of applicable controls whose effectiveness is proven by evidence that has not expired.',
      'Anteil der anwendbaren Controls, deren Wirksamkeit durch einen nicht abgelaufenen Nachweis belegt ist.',
    ),
    definition: share(
      'records',
      { module: 'controls' },
      { field: 'assurance', op: 'ne', value: 'not_required' },
      { field: 'assurance', op: 'eq', value: 'proven' },
    ),
  },
  {
    key: 'open_serious_incidents',
    requires: null,
    unit: '',
    direction: 'down',
    target: 0,
    frequency: 'hourly',
    name: L('Open serious incidents', 'Offene schwere Incidents'),
    description: L(
      'Incidents of high or critical severity that are not resolved.',
      'Incidents mit hohem oder kritischem Schweregrad, die nicht behoben sind.',
    ),
    definition: {
      type: 'computed',
      formula: 'a',
      measures: [
        {
          name: 'a',
          source: 'records',
          module: 'incidents',
          aggregate: 'count',
          filter: {
            all: [
              { field: 'open', op: 'true' },
              { field: 'severity', op: 'in', value: ['high', 'critical'] },
            ],
          },
        },
      ],
    },
  },
  {
    key: 'overdue_tasks',
    requires: null,
    unit: '',
    direction: 'down',
    target: 0,
    frequency: 'daily',
    name: L('Overdue tasks', 'Überfällige Aufgaben'),
    description: L('Open tasks whose due date has passed.', 'Offene Aufgaben, deren Fälligkeit überschritten ist.'),
    definition: {
      type: 'computed',
      formula: 'a',
      measures: [
        {
          name: 'a',
          source: 'records',
          module: 'tasks',
          aggregate: 'count',
          filter: {
            all: [
              { field: 'open', op: 'true' },
              { field: 'due_date', op: 'older_than_days', value: 1 },
            ],
          },
        },
      ],
    },
  },
];
