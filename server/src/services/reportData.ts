/**
 * Data behind report blocks. Everything here is read-only and answers for a timespan: what was true at the end of
 * the period, what was true just before it started, and what happened in between.
 *
 * The state of a register on a past day is rebuilt from the audit log: starting from today's records, every change
 * made after that day is undone in reverse order. Nothing has to be snapshotted in advance, so a report can cover
 * any period, also one that ended before reports existed.
 */
import { getSettings } from './settings.js';
import { all, one, parse } from '../db.js';
import { HttpError, badRequest, can, type AuthUser } from '../http.js';
import { moduleMap, type Field, type Label, type ModuleDef } from '../modules.js';
import {
  AGGREGATES,
  cleanCond,
  cleanDefinition,
  evaluate,
  evaluateFormula,
  matches,
  statusOf,
  valuesAt,
  type Cond,
  type Measure,
} from './kpis.js';
import { getFramework } from './frameworks.js';
import { checkAll } from './checks.js';
import { listCampaigns } from './acknowledgements.js';
import { handlerOf } from './campaigns.js';
import { assess } from './assurance.js';
import type { CampaignRow } from './campaigns.js';
import type { RecData } from './records.js';
import type { AckCampaignRow, KpiRow, RecordRow } from '../rows.js';

export type Lang = 'en' | 'de';
export type Period = { start: string; end: string; compareStart: string | null; compareEnd: string | null };
/** A record on a day, its fields next to its own columns. Who reads some of the fields names them: `ctx.at<{ due_date?: string }>(…)`. */
export type Item = RecData & {
  id: string;
  ref: string;
  title: string;
  status: string;
  owner: string | null;
  created_at: string;
  open: boolean;
};

const DAY = 86_400_000;
export const isDate = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v));
export const shiftDays = (date: string, days: number) =>
  new Date(Date.parse(date + 'T00:00:00Z') + days * DAY).toISOString().slice(0, 10);
const todayStr = () => new Date().toISOString().slice(0, 10);
const endOf = (date: string) => date + 'T23:59:59.999Z';

/** What `Ctx.at` reads of a record. */
type Read = Pick<RecordRow, 'id' | 'ref' | 'title' | 'status' | 'owner_id' | 'data' | 'created_at' | 'updated_at'> & {
  restricted: number;
};
/** The same with its fields unpacked, while the history is played back on it. */
type Past = Omit<Read, 'data'> & { data: RecData };

/** One evaluation of a report shares its lookups, since many blocks ask for the same register on the same day. */
export class Ctx {
  private cache = new Map<string, Item[]>();
  readonly denied = new Set<string>();
  constructor(
    readonly period: Period,
    readonly lang: Lang,
    readonly user: AuthUser,
  ) {}

  module(key: string): ModuleDef {
    const mod = moduleMap.get(key);
    if (!mod) throw badRequest(`Unknown register "${key}"`);
    return mod;
  }

  /** Reports only show what the person building them may read. A frozen report is then readable with the report right alone. */
  allowed(perm: string): boolean {
    const ok = can(this.user, perm);
    if (!ok) this.denied.add(perm.split('.')[0]);
    return ok;
  }

  /** The records of a register as they were at the end of the given day. */
  at<D = unknown>(module: string, date: string): (Item & D)[] {
    const key = `${module}|${date}`;
    const hit = this.cache.get(key);
    if (hit) return hit as (Item & D)[];
    const mod = this.module(module);
    const until = endOf(date);
    const rows = all<Read>(
      `SELECT r.id, r.ref, r.title, r.restricted_to IS NOT NULL AS restricted, r.status, r.owner_id, r.data, r.created_at, r.updated_at FROM records r
       WHERE r.module = ? AND r.created_at <= ?`,
      module,
      until,
    );
    // Whether a record was in the register on that day follows from its deletions and restorations up to then:
    // one that was deleted in March and restored in June was not there in April. `deleted_at` only knows today.
    const gone = new Map<string, boolean>();
    const logged = new Set<string>();
    for (const a of all<{ entity_id: string; action: string; ts: string }>(
      "SELECT entity_id, action, ts FROM audit_log WHERE entity_type = ? AND action IN ('record.deleted', 'record.restored') ORDER BY seq",
      module,
    )) {
      logged.add(a.entity_id);
      if (a.ts <= until) gone.set(a.entity_id, a.action === 'record.deleted');
    }
    const deletedNow = new Map(
      all<{ id: string; deleted_at: string }>(
        'SELECT id, deleted_at FROM records WHERE module = ? AND deleted_at IS NOT NULL',
        module,
      ).map((r) => [r.id, r.deleted_at]),
    );
    const there = (id: string) => (logged.has(id) ? !gone.get(id) : !deletedNow.has(id) || deletedNow.get(id)! > until);
    const byId = new Map<string, Past>(
      rows.filter((r) => there(r.id)).map((r) => [r.id, { ...r, data: parse<RecData>(r.data, {}) }]),
    );
    if (date < todayStr()) {
      for (const a of all<{ entity_id: string; details: string }>(
        "SELECT entity_id, details FROM audit_log WHERE entity_type = ? AND action = 'record.updated' AND ts > ? ORDER BY seq DESC",
        module,
        until,
      )) {
        const r = byId.get(a.entity_id);
        if (!r) continue;
        const d = parse<{ changes?: Record<string, [unknown, unknown]>; full?: Record<string, unknown> }>(
          a.details,
          {},
        );
        for (const [field, pair] of Object.entries(d.changes ?? {})) {
          const before = d.full && field in d.full ? d.full[field] : pair?.[0];
          // Long texts are shortened in the log. Those keep today's wording, which matters little for a comparison.
          if (typeof before === 'string' && before.length > 200 && before.endsWith('…')) continue;
          // The log keeps the earlier value of these three as the column had it.
          if (field === 'title' || field === 'status' || field === 'owner_id') r[field] = before as string;
          else r.data[field] = before;
        }
      }
    }
    const names = new Map(all<{ id: string; name: string }>('SELECT id, name FROM users').map((u) => [u.id, u.name]));
    let items = [...byId.values()]
      .map((r) => {
        const data = mod.compute ? derived(mod, r.data) : r.data;
        // A report is read by more people than a restricted record: it counts, but its title stays out. That is decided
        // here, after the history was played back, so an earlier title does not come back in.
        return {
          ...data,
          id: r.id,
          ref: r.ref,
          title: r.restricted ? 'Restricted record' : r.title,
          status: r.status,
          owner: r.owner_id ? (names.get(r.owner_id) ?? null) : null,
          created_at: r.created_at,
          updated_at: r.updated_at,
          open: !mod.closedStatuses.includes(r.status),
        } as Item;
      })
      .sort((a, b) => a.ref.localeCompare(b.ref));
    if (module === 'controls' && date < todayStr()) items = this.withAssurance(items, date);
    this.cache.set(key, items);
    return items as (Item & D)[];
  }

  /**
   * Whether a control is proven is derived from its evidence and kept on the control without a history of its own.
   * For a past day it is therefore worked out again, from the evidence and the links as they were on that day.
   */
  private withAssurance(controls: Item[], date: string): Item[] {
    const until = endOf(date);
    const evidence = new Map(this.at('evidence', date).map((e) => [e.id, e]));
    const pairs = all<{ a_id: string; b_id: string }>(
      "SELECT a_id, b_id FROM links WHERE relation = 'evidence_for' AND created_at <= ?",
      until,
    );
    // Links that were removed since then existed on that day.
    for (const a of all<{ entity_id: string; summary: string; details: string }>(
      "SELECT entity_id, summary, details FROM audit_log WHERE action = 'link.deleted' AND ts > ? AND summary LIKE '% evidence_for %'",
      until,
    )) {
      const d = parse<{ other?: string; created_at?: string }>(a.details, {});
      if (d.other && d.created_at) {
        if (d.created_at <= until) pairs.push({ a_id: a.entity_id, b_id: d.other });
        continue;
      }
      // Entries written before 0.10 only name the two references.
      const other = one<{ id: string }>('SELECT id FROM records WHERE ref = ?', a.summary.split(' ')[2] ?? '');
      if (
        other &&
        one(
          "SELECT 1 FROM audit_log WHERE action = 'link.created' AND entity_id = ? AND summary = ? AND ts <= ?",
          a.entity_id,
          a.summary,
          until,
        )
      )
        pairs.push({ a_id: a.entity_id, b_id: other.id });
    }
    const linked = new Map<string, Set<string>>();
    for (const { a_id, b_id } of pairs) {
      const [control, proof] = evidence.has(a_id) ? [b_id, a_id] : [a_id, b_id];
      if (!evidence.has(proof)) continue;
      if (!linked.has(control)) linked.set(control, new Set());
      linked.get(control)!.add(proof);
    }
    return controls.map((c) => {
      const rows = [...(linked.get(c.id) ?? [])]
        .map((id) => evidence.get(id)!)
        .sort(
          (a, b) =>
            String(b.collected_on ?? '').localeCompare(String(a.collected_on ?? '')) ||
            b.created_at.localeCompare(a.created_at),
        )
        .map((e) => ({ status: e.status, data: e }));
      return { ...c, ...assess({ status: c.status, data: c }, rows, date) };
    });
  }

  atEnd(module: string) {
    return this.at(module, this.period.end);
  }
  /** What the period is measured against: the end of the comparison period, or without one the day before the period began. */
  atStart(module: string) {
    return this.at(module, this.period.compareEnd ?? shiftDays(this.period.start, -1));
  }
}

function derived(mod: ModuleDef, data: RecData) {
  const d = { ...data };
  try {
    mod.compute?.(d);
  } catch {
    /* a derived value is a convenience, never a reason to fail a report */
  }
  return d;
}

const inSpan = (v: unknown, start: string, end: string) =>
  typeof v === 'string' && v.slice(0, 10) >= start && v.slice(0, 10) <= end;

// ----- values for display -----

export const L = (l: Label | undefined, lang: Lang) => (l ? l[lang] || l.en : '');
const BUILTIN: Record<string, Label> = {
  ref: { en: 'Reference', de: 'Referenz' },
  title: { en: 'Title', de: 'Titel' },
  status: { en: 'Status', de: 'Status' },
  owner: { en: 'Owner', de: 'Verantwortlich' },
  created_at: { en: 'Created', de: 'Erstellt' },
  updated_at: { en: 'Changed', de: 'Geändert' },
};
export const fieldLabel = (mod: ModuleDef, key: string, lang: Lang) =>
  L(mod.fields.find((f) => f.key === key)?.label ?? BUILTIN[key], lang) || key;

const fmtDate = (v: string, lang: Lang) => {
  const [y, m, d] = v.slice(0, 10).split('-');
  return lang === 'de' ? `${d}.${m}.${y}` : `${d}/${m}/${y}`;
};

/** A value as a reader should see it: option labels instead of keys, dates in the language of the report. */
export function display(mod: ModuleDef, key: string, value: unknown, lang: Lang): string {
  if (value === null || value === undefined || value === '') return '';
  if (key === 'status') return L(mod.statuses.find((s) => s.value === value)?.label, lang) || String(value);
  const f: Field | undefined = mod.fields.find((x) => x.key === key);
  if (f?.options) return L(f.options.find((o) => o.value === value)?.label, lang) || String(value);
  if (typeof value === 'boolean') return value ? (lang === 'de' ? 'Ja' : 'Yes') : lang === 'de' ? 'Nein' : 'No';
  if (f?.type === 'date' || f?.type === 'datetime' || key.endsWith('_at'))
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? fmtDate(value, lang) : String(value);
  return String(value);
}

// ----- measures and formulas -----

export type ReportMeasure = Measure & {
  scope?: 'all' | 'period' | 'compare';
  dateField?: string;
  at?: 'end' | 'start';
};

export function cleanMeasures(input: unknown, formula: unknown): { measures: ReportMeasure[]; formula: string } {
  const list = Array.isArray(input) ? input : [];
  const def = cleanDefinition({
    type: 'computed',
    measures: list,
    formula:
      typeof formula === 'string' && formula.trim()
        ? formula
        : (list.map((m: { name?: unknown } | null) => m?.name).filter(Boolean)[0] ?? ''),
  });
  if (def.type !== 'computed') throw badRequest('A calculation needs at least one measure');
  return {
    formula: def.formula,
    measures: def.measures.map((m, i) => {
      const raw: { scope?: unknown; dateField?: unknown; at?: unknown } = list[i] ?? {};
      const extra: Partial<ReportMeasure> = {};
      if (['period', 'compare'].includes(raw.scope as string)) extra.scope = raw.scope as ReportMeasure['scope'];
      if (typeof raw.dateField === 'string' && /^[\w.]{1,60}$/.test(raw.dateField)) extra.dateField = raw.dateField;
      if (raw.at === 'start') extra.at = 'start';
      return { ...m, ...extra };
    }),
  };
}

function aggregate(items: Item[], m: Pick<Measure, 'aggregate' | 'field'>): number {
  if (m.aggregate === 'count' || !AGGREGATES.includes(m.aggregate)) return items.length;
  const vs = items.flatMap((i) => valuesAt(i, m.field ?? '')).filter((v) => v !== null && v !== undefined && v !== '');
  const nums = vs.map(Number).filter(Number.isFinite);
  if (m.aggregate === 'distinct') return new Set(vs.map((v) => String(v).toLowerCase())).size;
  if (!nums.length) return 0;
  if (m.aggregate === 'sum') return nums.reduce((a, b) => a + b, 0);
  if (m.aggregate === 'avg') return nums.reduce((a, b) => a + b, 0) / nums.length;
  return nums.reduce((a, b) => (m.aggregate === 'min' ? (b < a ? b : a) : b > a ? b : a));
}

/** Items of a register narrowed to what a block or measure asks for. `shift` evaluates the same question for the comparison period. */
/** The date a record counts by. An incident nobody dated counts from the day it was recorded, as in the key figures. */
const dateOf = (i: Item, field: string) => (field === 'occurred_at' ? i.occurred_at || i.created_at : i[field]);

export function scoped(
  ctx: Ctx,
  module: string,
  o: { scope?: string; dateField?: string; at?: string; filter?: Cond },
  shift = false,
): Item[] {
  const p = ctx.period;
  const span = shift
    ? p.compareStart && p.compareEnd
      ? { start: p.compareStart, end: p.compareEnd }
      : null
    : { start: p.start, end: p.end };
  if (!span) return [];
  const day = o.at === 'start' ? shiftDays(span.start, -1) : span.end;
  let items = ctx.at(module, day);
  if (o.scope === 'period' || o.scope === 'compare') {
    const s =
      o.scope === 'compare' && !shift
        ? p.compareStart && p.compareEnd
          ? { start: p.compareStart, end: p.compareEnd }
          : null
        : span;
    if (!s) return [];
    const field = o.dateField || 'created_at';
    items = items.filter((i) => inSpan(dateOf(i, field), s.start, s.end));
  } else if (o.scope === 'open') items = items.filter((i) => i.open);
  return o.filter ? items.filter((i) => matches(i, o.filter)) : items;
}

export async function calculate(
  ctx: Ctx,
  measures: ReportMeasure[],
  formula: string,
  shift = false,
): Promise<number | null> {
  const vars: Record<string, number> = {};
  for (const m of measures) {
    if (m.source === 'records') {
      if (!ctx.allowed(`${m.module}.read`)) return null;
      vars[m.name] = aggregate(scoped(ctx, m.module!, m, shift), m);
    } else {
      // Outside systems only know the present, so a comparison value does not exist for them.
      if (shift) return null;
      if (!ctx.allowed('kpis.manage')) return null;
      vars[m.name] = (await evaluate({ type: 'computed', measures: [m], formula: m.name })).value;
    }
  }
  const value = evaluateFormula(formula, vars);
  return Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : null;
}

// ----- risks -----

export type RiskRow = {
  id: string;
  ref: string;
  n: number;
  title: string;
  likelihood: number | null;
  impact: number | null;
  score: number | null;
  previous: number | null;
  movement: 'new' | 'worse' | 'better' | 'same';
  treatment: string;
  plan: string;
  owner: string;
  description: string;
  status: string;
  category: string;
  /** The codes of the threats and weaknesses from the catalogue linked to the risk, for example "G 0.39, W 8". */
  threats: string;
};

const rating = (r: Item | undefined, basis: string) => {
  if (!r) return { l: null, i: null, s: null };
  const res = basis !== 'inherent' && r.residual_likelihood && r.residual_impact;
  const l = Number(res ? r.residual_likelihood : r.likelihood) || null,
    i = Number(res ? r.residual_impact : r.impact) || null;
  return { l, i, s: l && i ? l * i : null };
};

export function riskRows(
  ctx: Ctx,
  o: { basis?: string; ids?: string[] | null; filter?: Cond; limit?: number; onlyOpen?: boolean },
): RiskRow[] {
  if (!ctx.allowed('risks.read')) return [];
  const mod = ctx.module('risks');
  const before = new Map(ctx.atStart('risks').map((r) => [r.id, r]));
  let now = ctx.atEnd('risks');
  if (o.ids) {
    const order = new Map(o.ids.map((id, i) => [id, i]));
    now = now.filter((r) => order.has(r.id)).sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  } else {
    if (o.onlyOpen !== false) now = now.filter((r) => r.open);
    if (o.filter) now = now.filter((r) => matches(r, o.filter));
    now = [...now].sort(
      (a, b) =>
        (rating(b, o.basis ?? 'residual').s ?? 0) - (rating(a, o.basis ?? 'residual').s ?? 0) ||
        a.ref.localeCompare(b.ref),
    );
  }
  return now.slice(0, Math.min(Math.max(Number(o.limit) || 200, 1), 500)).map((r, idx) => {
    const cur = rating(r, o.basis ?? 'residual'),
      prev = rating(before.get(r.id), o.basis ?? 'residual');
    const movement = !before.has(r.id)
      ? 'new'
      : cur.s === null || prev.s === null || cur.s === prev.s
        ? 'same'
        : cur.s > prev.s
          ? 'worse'
          : 'better';
    return {
      id: r.id,
      ref: r.ref,
      n: idx + 1,
      title: r.title,
      likelihood: cur.l,
      impact: cur.i,
      score: cur.s,
      previous: prev.s,
      movement,
      treatment: display(mod, 'treatment', r.treatment, ctx.lang),
      plan: String(r.treatment_plan ?? ''),
      owner: r.owner ?? '',
      description: String(r.description ?? ''),
      status: display(mod, 'status', r.status, ctx.lang),
      category: display(mod, 'category', r.category, ctx.lang),
      threats: threatCodes(r.id),
    };
  });
}

/** Threats first, then weaknesses, each by code. An entry without a code is named by its reference. */
function threatCodes(riskId: string): string {
  return all<{ ref: string; code: string | null; kind: string | null }>(
    `SELECT t.ref, json_extract(t.data, '$.code') AS code, json_extract(t.data, '$.kind') AS kind FROM links l
     JOIN records t ON t.id = CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END
     WHERE (l.a_id = ? OR l.b_id = ?) AND t.module = 'threats' AND t.deleted_at IS NULL`,
    riskId,
    riskId,
    riskId,
  )
    .map((t) => ({ kind: t.kind === 'weakness' ? 1 : 0, code: String(t.code || t.ref) }))
    .sort((a, b) => a.kind - b.kind || a.code.localeCompare(b.code, undefined, { numeric: true }))
    .map((t) => t.code)
    .filter((c, i, a) => a.indexOf(c) === i)
    .join(', ');
}

/**
 * The version of a controlled document in force at the end of a day: the newest published by then. A document retired
 * by then has none. Reports name this version, not the number of the working copy.
 */
function versionAt(recordId: string, date: string): { version: string; since: string } | null {
  const v = one<{ version: string; effective_from: string | null; created_at: string }>(
    'SELECT version, effective_from, created_at FROM document_versions WHERE record_id = ? AND created_at <= ? ORDER BY created_at DESC, rowid DESC LIMIT 1',
    recordId,
    endOf(date),
  );
  return v ? { version: v.version, since: v.effective_from ?? v.created_at } : null;
}

/** Columns a record list can show that are not fields: the policies of a control, with their version in force. */
export const EXTRA_COLUMNS: Record<string, Record<string, Label>> = {
  controls: { policies: { en: 'Policies', de: 'Richtlinien' } },
};

function policiesOf(ctx: Ctx, controlId: string): string {
  if (!can(ctx.user, 'policies.read')) return '';
  const end = ctx.period.end;
  return all<{ id: string; title: string; restricted: number; created_at: string }>(
    `SELECT p.id, p.title, p.restricted_to IS NOT NULL AS restricted, p.created_at FROM links l
     JOIN records p ON p.id = CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END
     WHERE (l.a_id = ? OR l.b_id = ?) AND p.module = 'policies' AND p.deleted_at IS NULL ORDER BY p.ref`,
    controlId,
    controlId,
    controlId,
  )
    .filter((p) => !p.restricted && p.created_at <= endOf(end))
    .map((p) => {
      const v = ctx.at('policies', end).find((x) => x.id === p.id)?.status === 'retired' ? null : versionAt(p.id, end);
      return v
        ? `${p.title}, ${ctx.lang === 'de' ? 'Version' : 'version'} ${v.version}`
        : `${p.title} (${ctx.lang === 'de' ? 'nicht freigegeben' : 'not approved'})`;
    })
    .join('\n');
}

/** A risk in the comparison of two days, with its score on each. */
type Moved = { ref: string; title: string; from: number | null; to: number | null };
export type RiskMovement = { added: Moved[]; worsened: Moved[]; improved: Moved[]; closed: Moved[] };

export function riskMovement(ctx: Ctx, o: { basis?: string; filter?: Cond }): RiskMovement {
  if (!ctx.allowed('risks.read')) return { added: [], worsened: [], improved: [], closed: [] };
  const brief = (r: Item, from: number | null, to: number | null): Moved => ({ ref: r.ref, title: r.title, from, to });
  const keep = (r: Item) => !o.filter || matches(r, o.filter);
  const before = new Map(
    ctx
      .atStart('risks')
      .filter(keep)
      .map((r) => [r.id, r]),
  );
  const now = new Map(
    ctx
      .atEnd('risks')
      .filter(keep)
      .map((r) => [r.id, r]),
  );
  const out = { added: [] as Moved[], worsened: [] as Moved[], improved: [] as Moved[], closed: [] as Moved[] };
  for (const r of now.values()) {
    const b = before.get(r.id),
      cur = rating(r, o.basis ?? 'residual').s,
      prev = rating(b, o.basis ?? 'residual').s;
    if (!b) {
      if (r.open) out.added.push(brief(r, null, cur));
      continue;
    }
    if (b.open && !r.open) {
      out.closed.push(brief(r, prev, cur));
      continue;
    }
    if (!r.open || cur === null || prev === null) continue;
    if (cur > prev) out.worsened.push(brief(r, prev, cur));
    else if (cur < prev) out.improved.push(brief(r, prev, cur));
  }
  for (const b of before.values())
    if (b.open && !now.has(b.id)) out.closed.push(brief(b, rating(b, o.basis ?? 'residual').s, null));
  return out;
}

// ----- KPIs -----

export function kpiRows(ctx: Ctx, o: { ids?: string[]; limit?: number; all?: boolean }) {
  if (!ctx.allowed('kpis.read') && !ctx.allowed('kpis.manage')) return [];
  const { end, compareEnd } = ctx.period;
  const rows = o.ids?.length
    ? (o.ids.map((id) => one<KpiRow>('SELECT * FROM kpis WHERE id = ?', id)).filter(Boolean) as KpiRow[])
    : all<KpiRow>('SELECT * FROM kpis WHERE pinned = 1 ORDER BY name');
  // A block shows a limited number of KPIs. A figure that counts KPIs looks at all of them.
  return (o.all ? rows : rows.slice(0, Math.min(Math.max(Number(o.limit) || 24, 1), 60))).map((k) => {
    // The 60 latest samples draw the trend line. The value to compare with is looked up on its own, however far back it is.
    const upTo = all<{ ts: string; value: number }>(
      'SELECT ts, value FROM kpi_values WHERE kpi_id = ? AND ts <= ? ORDER BY ts DESC LIMIT 60',
      k.id,
      endOf(end),
    ).reverse();
    const latest = upTo.at(-1) ?? null;
    const before = compareEnd
      ? (one<{ value: number }>(
          'SELECT value FROM kpi_values WHERE kpi_id = ? AND ts <= ? ORDER BY ts DESC LIMIT 1',
          k.id,
          endOf(compareEnd),
        ) ?? null)
      : null;
    return {
      id: k.id,
      name: k.name,
      description: k.description,
      unit: k.unit,
      decimals: k.decimals,
      direction: k.direction,
      target: k.target,
      value: latest?.value ?? null,
      previous: before?.value ?? null,
      status: statusOf(k, latest?.value),
      series: upTo.map((v) => ({ date: v.ts.slice(0, 10), value: v.value })),
    };
  });
}

// ----- record lists and charts -----

export type TableOptions = {
  module?: string;
  scope?: string;
  dateField?: string;
  filter?: Cond;
  ids?: string[] | null;
  columns?: string[];
  sort?: string;
  dir?: string;
  limit?: number;
};
export type RecordTable = {
  module: string;
  total: number;
  columns: { key: string; long: boolean; label: string }[];
  rows: { id: string; ref: string; cells: string[] }[];
};

export function recordTable(ctx: Ctx, o: TableOptions): RecordTable {
  const mod = ctx.module(String(o.module ?? ''));
  if (!ctx.allowed(`${mod.key}.read`)) return { module: mod.key, columns: [], rows: [], total: 0 };
  let items = o.ids ? ctx.atEnd(mod.key).filter((i) => o.ids!.includes(i.id)) : scoped(ctx, mod.key, o);
  if (o.ids) {
    const order = new Map(o.ids.map((id, i) => [id, i]));
    items = [...items].sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  } else if (o.sort) {
    const dir = o.dir === 'desc' ? -1 : 1;
    items = [...items].sort((a, b) => {
      const x = a[o.sort!],
        y = b[o.sort!];
      if (x === y) return a.ref.localeCompare(b.ref);
      if (x === null || x === undefined || x === '') return 1;
      if (y === null || y === undefined || y === '') return -1;
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * dir;
    });
  }
  const columns = (o.columns?.length ? o.columns : ['ref', 'title', 'status', 'owner']).slice(0, 10);
  const limit = Math.min(Math.max(Number(o.limit) || 200, 1), 1000);
  const extra = EXTRA_COLUMNS[mod.key] ?? {};
  // A controlled document shows the version in force at the end of the period, with the day it came into force.
  const versionKey = mod.controlled?.versionField;
  const cell = (i: Item, c: string): string => {
    if (c === 'policies' && extra.policies) return policiesOf(ctx, i.id);
    if (c === versionKey) {
      const v = i.status === 'retired' ? null : versionAt(i.id, ctx.period.end);
      return v ? `${v.version} (${fmtDate(v.since, ctx.lang)})` : '';
    }
    return display(mod, c, i[c], ctx.lang);
  };
  return {
    module: mod.key,
    total: items.length,
    columns: columns.map((key) => ({
      key,
      long:
        ['textarea', 'markdown'].includes(mod.fields.find((f) => f.key === key)?.type ?? '') ||
        key === 'title' ||
        !!extra[key],
      label: extra[key]
        ? L(extra[key], ctx.lang)
        : key === versionKey
          ? ctx.lang === 'de'
            ? 'Gültige Version'
            : 'Version in force'
          : fieldLabel(mod, key, ctx.lang),
    })),
    rows: items.slice(0, limit).map((i) => ({ id: i.id, ref: i.ref, cells: columns.map((c) => cell(i, c)) })),
  };
}

/** What the editor sets for a chart. Which of these are there depends on `source`. */
export type ChartOptions = {
  source?: string;
  kpis?: string[];
  field?: string;
  labelColumn?: string;
  valueColumns?: string[];
  valueLabels?: Record<string, string>;
  framework?: string;
  level?: string;
  module?: string;
  scope?: string;
  at?: string;
  filter?: Cond;
  dateField?: string;
  interval?: string;
  lookback?: number;
  groupBy?: string;
  aggregate?: Measure['aggregate'];
  valueField?: string;
};
/** One entry of a list field: the values by the keys of its columns. */
export type ListRow = Record<string, string | number | null>;
export type ChartData = { categories: string[]; series: { name: string; values: (number | null)[] }[]; unit?: string };

const monthsBetween = (start: string, end: string, step: number) => {
  const out: string[] = [];
  let y = Number(start.slice(0, 4)),
    m = Number(start.slice(5, 7)) - 1;
  m -= m % step;
  for (let guard = 0; guard < 120; guard++) {
    const key = `${y}-${String(m + 1).padStart(2, '0')}`;
    if (key > end.slice(0, 7)) break;
    out.push(key);
    m += step;
    if (m > 11) {
      m -= 12;
      y++;
    }
  }
  return out;
};
const bucketLabel = (key: string, step: number, lang: Lang) => {
  const y = key.slice(0, 4),
    m = Number(key.slice(5, 7));
  if (step === 3) return `Q${Math.floor((m - 1) / 3) + 1} ${y}`;
  if (step === 12) return y;
  return new Date(Date.UTC(Number(y), m - 1, 1)).toLocaleDateString(lang === 'de' ? 'de-CH' : 'en-GB', {
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
  });
};

export function chartData(ctx: Ctx, o: ChartOptions, fieldValues: Record<string, unknown>): ChartData {
  const src = String(o.source ?? 'records_group');
  if (src === 'kpis') {
    const rows = kpiRows(ctx, { ids: Array.isArray(o.kpis) ? o.kpis : [] });
    const dates = [...new Set(rows.flatMap((k) => k.series.map((s) => s.date)))].sort().slice(-24);
    return {
      categories: dates.map((d) => fmtDate(d, ctx.lang).slice(0, 6) + d.slice(2, 4)),
      series: rows.map((k) => ({
        name: k.name,
        values: dates.map((d) => k.series.find((s) => s.date === d)?.value ?? null),
      })),
      unit: rows[0]?.unit,
    };
  }
  if (src === 'list') {
    // Without a field the lookup finds nothing and the chart stays empty.
    const rows: ListRow[] = Array.isArray(fieldValues[o.field!]) ? (fieldValues[o.field!] as ListRow[]) : [];
    const cols: string[] = Array.isArray(o.valueColumns) ? o.valueColumns : [];
    return {
      // Without a label column the names stay empty.
      categories: rows.map((r) => String(r?.[o.labelColumn!] ?? '')),
      series: cols.map((c) => ({
        name: String(o.valueLabels?.[c] ?? c),
        values: rows.map((r) => (Number.isFinite(Number(r?.[c])) && r?.[c] !== '' ? Number(r[c]) : null)),
      })),
    };
  }
  if (src === 'maturity') {
    const m = maturity(ctx, { framework: o.framework, level: o.level });
    return {
      categories: m.rows.map((r) => r.code),
      series: [
        { name: m.name, values: m.rows.map((r) => r.average) },
        ...(m.rows.some((r) => r.target !== null)
          ? [{ name: ctx.lang === 'de' ? 'Ziel' : 'Target', values: m.rows.map((r) => r.target) }]
          : []),
      ],
    };
  }
  const mod = ctx.module(String(o.module ?? ''));
  if (!ctx.allowed(`${mod.key}.read`)) return { categories: [], series: [] };
  if (src === 'records_time') {
    const step = o.interval === 'quarter' ? 3 : o.interval === 'year' ? 12 : 1;
    const field = String(o.dateField || 'created_at');
    // The trend may look further back than the period, so a short report still shows a line.
    const from = o.lookback ? shiftDays(ctx.period.start, -Math.min(Number(o.lookback) || 0, 1500)) : ctx.period.start;
    const buckets = monthsBetween(from, ctx.period.end, step);
    const items = ctx
      .atEnd(mod.key)
      .filter((i) => inSpan(dateOf(i, field), from, ctx.period.end) && (!o.filter || matches(i, o.filter)));
    const bucketOf = (v: string) => {
      const m = Number(v.slice(5, 7)) - 1;
      return `${v.slice(0, 4)}-${String(m - (m % step) + 1).padStart(2, '0')}`;
    };
    const groups = o.groupBy
      ? [...new Set(items.map((i) => display(mod, o.groupBy!, i[o.groupBy!], ctx.lang) || '–'))].slice(0, 8)
      : [L(mod.labelPlural, ctx.lang)];
    return {
      categories: buckets.map((b) => bucketLabel(b, step, ctx.lang)),
      series: groups.map((gname) => ({
        name: gname,
        values: buckets.map(
          (b) =>
            items.filter(
              (i) =>
                // An incident nobody dated passed the filter above by the day it was recorded, but has no value here: no bucket counts it.
                bucketOf(String(i[field])) === b &&
                (!o.groupBy || (display(mod, o.groupBy, i[o.groupBy], ctx.lang) || '–') === gname),
            ).length,
        ),
      })),
    };
  }
  if (src === 'records_open') {
    // How many were open at the end of each month (or quarter, year): the register as it was on that day.
    const step = o.interval === 'quarter' ? 3 : o.interval === 'year' ? 12 : 1;
    const from = o.lookback ? shiftDays(ctx.period.start, -Math.min(Number(o.lookback) || 0, 1500)) : ctx.period.start;
    const buckets = monthsBetween(from, ctx.period.end, step);
    const endOfBucket = (b: string) => {
      const d = new Date(Date.UTC(Number(b.slice(0, 4)), Number(b.slice(5, 7)) - 1 + step, 0))
        .toISOString()
        .slice(0, 10);
      return d < ctx.period.end ? d : ctx.period.end;
    };
    const perBucket = buckets.map((b) =>
      ctx.at(mod.key, endOfBucket(b)).filter((i) => i.open && (!o.filter || matches(i, o.filter))),
    );
    const f = o.groupBy ? mod.fields.find((x) => x.key === o.groupBy) : null;
    // Only used with a grouping. Without one the lookup finds nothing.
    const seen = [...new Set(perBucket.flat().map((i) => String(i[o.groupBy!] ?? '')))];
    const order = f?.options?.map((x) => x.value) ?? [];
    const keys = o.groupBy
      ? seen
          .sort(
            (a, b) => (order.indexOf(b) < 0 ? -1 : order.indexOf(b)) - (order.indexOf(a) < 0 ? -1 : order.indexOf(a)),
          )
          .slice(0, 8)
      : [''];
    return {
      categories: buckets.map((b) => bucketLabel(b, step, ctx.lang)),
      series: keys.map((k) => ({
        name: o.groupBy
          ? k
            ? display(mod, o.groupBy, k, ctx.lang)
            : ctx.lang === 'de'
              ? 'Ohne Angabe'
              : 'Not set'
          : L(mod.labelPlural, ctx.lang),
        values: perBucket.map((items) => items.filter((i) => !o.groupBy || String(i[o.groupBy] ?? '') === k).length),
      })),
    };
  }
  const items = scoped(ctx, mod.key, o);
  const key = String(o.groupBy || 'status');
  const f = mod.fields.find((x) => x.key === key);
  const order = key === 'status' ? mod.statuses.map((s) => s.value) : (f?.options?.map((x) => x.value) ?? []);
  const counts = new Map<string, { label: string; rank: number; items: Item[] }>();
  for (const i of items) {
    const raw = i[key];
    const id = raw === null || raw === undefined || raw === '' ? '' : String(raw);
    if (!counts.has(id))
      counts.set(id, {
        label: id ? display(mod, key, raw, ctx.lang) : ctx.lang === 'de' ? 'Ohne Angabe' : 'Not set',
        rank: order.indexOf(id) < 0 ? 999 : order.indexOf(id),
        items: [],
      });
    counts.get(id)!.items.push(i);
  }
  const groups = [...counts.values()].sort((a, b) => a.rank - b.rank || b.items.length - a.items.length).slice(0, 12);
  // Without a choice, or with one that does not exist, the records are counted.
  const agg = { aggregate: AGGREGATES.includes(o.aggregate!) ? o.aggregate : 'count', field: o.valueField } as Pick<
    Measure,
    'aggregate' | 'field'
  >;
  return {
    categories: groups.map((x) => x.label),
    series: [
      {
        name: fieldLabel(mod, key, ctx.lang),
        values: groups.map((x) => Math.round(aggregate(x.items, agg) * 100) / 100),
      },
    ],
  };
}

// ----- frameworks and assurance -----

export function maturity(ctx: Ctx, o: { framework?: string; level?: string }) {
  const empty = {
    name: '',
    max: 4,
    average: null as number | null,
    previous: null as number | null,
    target: null as number | null,
    snapshot: null as string | null,
    rows: [] as {
      code: string;
      title: string;
      average: number | null;
      target: number | null;
      previous: number | null;
    }[],
  };
  if (!ctx.allowed('frameworks.read') && !ctx.allowed('frameworks.manage')) return empty;
  const key = String(o.framework || 'ikt-minimalstandard');
  // Ratings are those at the end of the period, and the comparison is the end of the comparison period.
  const { end, compareEnd } = ctx.period;
  let f: ReturnType<typeof getFramework>, before: ReturnType<typeof getFramework> | null;
  try {
    f = getFramework(key, end < todayStr() ? endOf(end) : undefined);
    before = compareEnd ? getFramework(key, endOf(compareEnd)) : null;
  } catch {
    return empty;
  }
  const pick = (x: { parent?: string | null }) => (o.level === 'categories' ? !!x.parent : !x.parent);
  const previous = new Map((before?.groups ?? []).map((x) => [x.code, x.stats.average]));
  return {
    name: f.name,
    max: f.max,
    average: f.stats.average,
    previous: before?.stats.average ?? null,
    target: f.stats.target,
    snapshot: before ? compareEnd : null,
    rows: f.groups.filter(pick).map((x) => ({
      code: x.code,
      title: L(x.title, ctx.lang),
      average: x.stats.average,
      target: x.stats.target,
      previous: previous.get(x.code) ?? null,
    })),
  };
}

/** What the report reads of a campaign for acknowledgements. */
type AckCampaign = Pick<AckCampaignRow, 'id' | 'status' | 'due_date' | 'created_at' | 'closed_at'> & {
  policy_ref: string;
  policy_title: string;
  version: string;
  /** Never there: the list calls it `version_title`. The title of the document always is, so nothing falls back to it. */
  title?: string;
};

export function assuranceData(ctx: Ctx, kind: string) {
  if (kind === 'acknowledgements') {
    if (!ctx.allowed('acknowledgements.read') && !ctx.allowed('acknowledgements.manage')) return { kind, rows: [] };
    // Confirmations and recipients carry their time, so both counts are those at the end of the period: people
    // added later change neither. Recipients who were removed since then are gone and no longer counted.
    const until = endOf(ctx.period.end);
    const asked = new Map(
      all<{ id: string; n: number }>(
        'SELECT r.campaign_id AS id, COUNT(*) AS n FROM ack_recipients r JOIN ack_campaigns c ON c.id = r.campaign_id WHERE COALESCE(r.sent_at, c.created_at) <= ? OR (r.acknowledged_at IS NOT NULL AND r.acknowledged_at <= ?) GROUP BY r.campaign_id',
        until,
        until,
      ).map((r) => [r.id, r.n]),
    );
    const confirmed = new Map(
      all<{ id: string; n: number }>(
        'SELECT campaign_id AS id, COUNT(*) AS n FROM ack_recipients WHERE acknowledged_at IS NOT NULL AND acknowledged_at <= ? GROUP BY campaign_id',
        until,
      ).map((r) => [r.id, r.n]),
    );
    const rows = listCampaigns()
      .filter(
        (c: AckCampaign) =>
          c.created_at.slice(0, 10) <= ctx.period.end &&
          (c.status === 'active' || (c.closed_at ?? c.created_at).slice(0, 10) >= ctx.period.start),
      )
      .slice(0, 30)
      .map((c: AckCampaign) => {
        const total = asked.get(c.id) ?? 0;
        const acknowledged = Math.min(confirmed.get(c.id) ?? 0, total);
        return {
          ref: c.policy_ref,
          title: c.policy_title ?? c.title ?? '',
          version: c.version ?? '',
          total,
          acknowledged,
          rate: total ? Math.round((100 * acknowledged) / total) : 0,
          due: c.due_date,
          status: c.closed_at && c.closed_at > until ? 'active' : c.status,
        };
      });
    return { kind, rows };
  }
  if (kind === 'gaps') {
    const res = checkAll((m) => can(ctx.user, `${m.key}.read`), ctx.user);
    // The checks read today's records and cannot be put back in time. A report on a past period says which day it shows.
    return {
      kind,
      asOf: ctx.period.end < todayStr() ? todayStr() : null,
      counts: res.counts,
      rows: res.items
        .filter((i) => i.findings.some((f) => f.severity === 'high'))
        .slice(0, 12)
        .map((i) => ({
          ref: i.record.ref,
          title: i.record.title,
          text: i.findings
            .filter((f) => f.severity === 'high')
            .map((f) => L(f.message, ctx.lang))
            .join(' '),
        })),
    };
  }
  if (!ctx.allowed('controls.read')) return { kind: 'controls', counts: {}, applicable: 0 };
  const counts: Record<string, number> = { proven: 0, stale: 0, failed: 0, missing: 0 };
  for (const c of ctx.atEnd('controls')) {
    const a = String(c.assurance ?? 'missing');
    if (a in counts) counts[a]++;
  }
  return { kind: 'controls', counts, applicable: Object.values(counts).reduce((a, b) => a + b, 0) };
}

// ----- ready-made figures -----

export const METRICS: { key: string; label: Label; unit?: string; good: 'up' | 'down' }[] = [
  { key: 'risks_open', label: { en: 'Open risks', de: 'Offene Risiken' }, good: 'down' },
  { key: 'risks_high', label: { en: 'High risks', de: 'Hohe Risiken' }, good: 'down' },
  { key: 'risks_new', label: { en: 'New risks in the period', de: 'Neue Risiken im Zeitraum' }, good: 'down' },
  { key: 'incidents', label: { en: 'Incidents in the period', de: 'Incidents im Zeitraum' }, good: 'down' },
  {
    key: 'incidents_serious',
    label: { en: 'Serious incidents in the period', de: 'Schwere Incidents im Zeitraum' },
    good: 'down',
  },
  {
    key: 'controls_proven',
    label: { en: 'Controls proven by evidence', de: 'Controls mit Nachweis' },
    unit: '%',
    good: 'up',
  },
  {
    key: 'controls_implemented',
    label: { en: 'Controls implemented', de: 'Controls umgesetzt' },
    unit: '%',
    good: 'up',
  },
  { key: 'findings_open', label: { en: 'Open audit findings', de: 'Offene Feststellungen' }, good: 'down' },
  { key: 'tasks_overdue', label: { en: 'Overdue tasks', de: 'Überfällige Aufgaben' }, good: 'down' },
  { key: 'suppliers_critical', label: { en: 'Critical suppliers', de: 'Kritische Lieferanten' }, good: 'down' },
  { key: 'kpis_off_target', label: { en: 'KPIs off target', de: 'Kennzahlen neben dem Ziel' }, good: 'down' },
  {
    key: 'maturity',
    label: { en: 'Maturity (IKT-Minimalstandard)', de: 'Reifegrad (IKT-Minimalstandard)' },
    good: 'up',
  },
  {
    key: 'recovery_proven',
    label: { en: 'Critical processes with proven recovery', de: 'Kritische Prozesse mit nachgewiesenem Wiederanlauf' },
    unit: '%',
    good: 'up',
  },
  {
    key: 'training_completion',
    label: { en: 'Mandatory training completed', de: 'Obligatorische Schulungen abgeschlossen' },
    unit: '%',
    good: 'up',
  },
  {
    key: 'phishing_click_rate',
    label: { en: 'Phishing click rate (last simulation)', de: 'Klickrate Phishing (letzte Simulation)' },
    unit: '%',
    good: 'down',
  },
  {
    key: 'access_reviews_on_time',
    label: { en: 'Access reviews on time', de: 'Zugriffsüberprüfungen fristgerecht' },
    unit: '%',
    good: 'up',
  },
  {
    key: 'vulns_open_critical',
    label: { en: 'Open critical vulnerabilities', de: 'Offene kritische Schwachstellen' },
    good: 'down',
  },
  {
    key: 'vulns_overdue',
    label: { en: 'Vulnerabilities past their deadline', de: 'Schwachstellen über der Frist' },
    good: 'down',
  },
  {
    key: 'vulns_within_sla',
    label: { en: 'Vulnerabilities fixed in time', de: 'Schwachstellen fristgerecht behoben' },
    unit: '%',
    good: 'up',
  },
  {
    key: 'vulns_mttr',
    label: { en: 'Median days to fix a vulnerability', de: 'Median Tage bis zur Behebung einer Schwachstelle' },
    unit: 'd',
    good: 'down',
  },
];

const pct = (a: number, b: number) => (b ? Math.round((1000 * a) / b) / 10 : null);

type Due = { due_date?: string };
/** A ready-made figure at the end of the period (`shift` false) or for the time before it. */
export function metric(ctx: Ctx, key: string, shift: boolean): number | null {
  const p = ctx.period;
  // The comparison is the end of the comparison period, which need not be the day before this one. Without one there is nothing to compare.
  const day = shift ? p.compareEnd : p.end;
  const span = shift
    ? p.compareStart && p.compareEnd
      ? { start: p.compareStart, end: p.compareEnd }
      : null
    : { start: p.start, end: p.end };
  const reg = <D = unknown>(m: string) => (day && ctx.allowed(`${m}.read`) ? ctx.at<D>(m, day) : null);
  switch (key) {
    case 'risks_open':
      return reg('risks')?.filter((r) => r.open).length ?? null;
    case 'risks_high':
      return (
        reg('risks')?.filter((r) => r.open && (rating(r, 'residual').s ?? 0) >= getSettings().risk.method.high)
          .length ?? null
      );
    case 'risks_new':
      return span && ctx.allowed('risks.read')
        ? ctx.at('risks', span.end).filter((r) => inSpan(r.created_at, span.start, span.end)).length
        : null;
    case 'incidents':
      return span && ctx.allowed('incidents.read')
        ? ctx.at('incidents', span.end).filter((r) => inSpan(r.occurred_at ?? r.created_at, span.start, span.end))
            .length
        : null;
    case 'incidents_serious':
      return span && ctx.allowed('incidents.read')
        ? ctx
            .at('incidents', span.end)
            .filter(
              (r) =>
                inSpan(r.occurred_at ?? r.created_at, span.start, span.end) &&
                ['high', 'critical'].includes(r.severity as string),
            ).length
        : null;
    case 'controls_proven': {
      const c = reg('controls')?.filter((r) => r.status !== 'not_applicable' && r.applicable !== false);
      return c ? pct(c.filter((r) => r.assurance === 'proven').length, c.length) : null;
    }
    case 'controls_implemented': {
      const c = reg('controls')?.filter((r) => r.status !== 'not_applicable' && r.applicable !== false);
      return c ? pct(c.filter((r) => r.status === 'implemented').length, c.length) : null;
    }
    case 'findings_open':
      return reg('findings')?.filter((r) => r.open).length ?? null;
    case 'tasks_overdue':
      return reg<Due>('tasks')?.filter((r) => r.open && r.due_date && r.due_date < day!).length ?? null;
    case 'suppliers_critical':
      return reg('suppliers')?.filter((r) => r.open && r.criticality === 'critical').length ?? null;
    case 'kpis_off_target':
      return shift
        ? null
        : kpiRows(ctx, { ids: all<{ id: string }>('SELECT id FROM kpis').map((k) => k.id), all: true }).filter(
            (k) => k.status === 'bad',
          ).length;
    case 'recovery_proven': {
      const b = reg('bia')?.filter((r) => r.open && ['high', 'critical'].includes(r.criticality as string));
      return b ? pct(b.filter((r) => r.recovery_proven === 'proven').length, b.length) : null;
    }
    case 'training_completion': {
      const t = reg<{ assigned_count?: number | null; completed_count?: number | null }>('trainings')?.filter(
        (r) => r.open && r.mandatory && r.kind !== 'phishing' && typeof r.assigned_count === 'number',
      );
      return t
        ? pct(
            t.reduce((s, r) => s + (r.completed_count ?? 0), 0),
            t.reduce((s, r) => s + r.assigned_count!, 0),
          )
        : null;
    }
    case 'phishing_click_rate': {
      // Campaigns are not kept as history: the last simulation sent by the day counts.
      if (!day || !(ctx.allowed('campaigns.read') || ctx.allowed('campaigns.manage'))) return null;
      const c = one<CampaignRow>(
        "SELECT * FROM campaigns WHERE kind = 'training' AND json_extract(options, '$.phishing') = 1 AND sent_at IS NOT NULL AND substr(sent_at, 1, 10) <= ? ORDER BY sent_at DESC",
        day,
      );
      if (!c) return null;
      const n = handlerOf('training').counts(c) as Record<string, number>;
      return n.sent ? pct(n.clicked, n.sent) : null;
    }
    case 'access_reviews_on_time': {
      const a = reg<{ next_access_review?: string }>('assets')?.filter(
        (r) => r.open && ['quarterly', 'half_yearly', 'yearly'].includes(r.access_review as string),
      );
      return a ? pct(a.filter((r) => r.next_access_review && r.next_access_review >= day!).length, a.length) : null;
    }
    case 'vulns_open_critical':
      return reg('vulnerabilities')?.filter((r) => r.open && r.severity === 'critical').length ?? null;
    case 'vulns_overdue':
      return reg<Due>('vulnerabilities')?.filter((r) => r.open && r.due_date && r.due_date < day!).length ?? null;
    case 'vulns_within_sla':
    case 'vulns_mttr': {
      // Fixed in the period: by the fixed date, as the records were at its end.
      if (!span || !ctx.allowed('vulnerabilities.read')) return null;
      const fixed = ctx
        .at<{ fixed_on?: string; due_date?: string; first_seen?: string }>('vulnerabilities', span.end)
        .filter((r) => r.status === 'fixed' && inSpan(r.fixed_on, span.start, span.end));
      if (key === 'vulns_within_sla')
        return pct(fixed.filter((r) => r.due_date && r.fixed_on! <= r.due_date).length, fixed.length);
      const days = fixed
        .filter((r) => isDate(r.first_seen))
        .map((r) => (Date.parse(r.fixed_on!) - Date.parse(r.first_seen!)) / DAY)
        .sort((a, b) => a - b);
      if (!days.length) return null;
      const mid = Math.floor(days.length / 2);
      return Math.round(days.length % 2 ? days[mid] : (days[mid - 1] + days[mid]) / 2);
    }
    case 'maturity': {
      const m = maturity(ctx, {});
      return shift ? m.previous : m.average;
    }
    default:
      throw new HttpError(400, `Unknown figure "${key}"`);
  }
}

/** Everything the editor needs to offer choices: registers with their fields, KPIs, frameworks and ready-made figures. */
export function sources(user: AuthUser, lang: Lang) {
  return {
    modules: [...moduleMap.values()]
      .filter((m) => can(user, `${m.key}.read`))
      .map((m) => ({
        key: m.key,
        label: L(m.labelPlural, lang),
        fields: [
          ...Object.keys(BUILTIN).map((k) => ({
            key: k,
            label: L(BUILTIN[k], lang),
            type: k.endsWith('_at') ? 'date' : k === 'status' ? 'select' : 'text',
          })),
          ...m.fields.map((f) => ({ key: f.key, label: L(f.label, lang), type: f.type })),
        ],
        // Only for the columns of a record list: they cannot be filtered or sorted by.
        columns: Object.entries(EXTRA_COLUMNS[m.key] ?? {}).map(([key, label]) => ({ key, label: L(label, lang) })),
      })),
    kpis:
      can(user, 'kpis.read') || can(user, 'kpis.manage')
        ? all<{ id: string; name: string; unit: string }>('SELECT id, name, unit FROM kpis ORDER BY name')
        : [],
    frameworks:
      can(user, 'frameworks.read') || can(user, 'frameworks.manage')
        ? all<{ key: string; name: string }>('SELECT key, name FROM frameworks ORDER BY position, name')
        : [],
    metrics: METRICS.map((m) => ({ key: m.key, label: L(m.label, lang), unit: m.unit ?? '', good: m.good })),
  };
}

export { cleanCond };
