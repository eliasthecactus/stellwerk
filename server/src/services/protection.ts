/**
 * Protection needs that flow (BSI 200-2, maximum principle). Business processes (BIA) and processing activities set
 * what the assets they use need; an asset passes its need on to the assets it depends on (an application to its
 * server); a risk on an asset starts from the asset's need as the lowest sensible impact.
 *
 * The result goes to computed fields: derived_confidentiality, derived_integrity, derived_availability and derived_from
 * on assets, impact_floor on risks. They never overwrite what people set. Everything is computed again after a change
 * that can move it; one run covers all events of a request, so an import computes once.
 */
import { all, run, tx } from '../db.js';
import { can } from '../http.js';
import { moduleMap } from '../modules.js';
import { subscribe, type AppEvent } from './events.js';
import { visibleSql, type RecData, type Viewer } from './records.js';
import { getSettings, type Settings } from './settings.js';
import type { RecordRow } from '../rows.js';

export type Goal = 'c' | 'i' | 'a';
const GOALS: Goal[] = ['c', 'i', 'a'];
const SET: Record<Goal, string> = { c: 'confidentiality', i: 'integrity', a: 'availability' };
const DERIVED: Record<Goal, string> = {
  c: 'derived_confidentiality',
  i: 'derived_integrity',
  a: 'derived_availability',
};

type Row = { id: string; module: string; ref: string; title: string; status: string; data: RecData };
export type Source = {
  id: string;
  module: string;
  ref: string;
  title: string;
  level: number;
  via?: string;
  origin?: string;
};
type Derived = Record<Goal, { level: number | null; sources: Source[] }>;

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The level a BIA asks for availability: the higher of what its criticality and its RTO say. */
export function biaLevel(d: RecData, flow: Settings['protectionFlow'], max: number): number | null {
  let level = 0;
  const crit =
    typeof d.criticality === 'string' ? ((flow.criticality as Record<string, number>)[d.criticality] ?? 0) : 0;
  level = Math.max(level, crit);
  const rto = num(d.rto_hours);
  if (rto !== null) for (const t of flow.rto) if (rto <= t.hours) level = Math.max(level, t.level);
  return level > 0 ? Math.min(level, max) : null;
}

/** What a processing activity asks for: confidentiality from the kind of personal data, integrity as set. */
export function processingLevels(
  d: RecData,
  flow: Settings['protectionFlow'],
  max: number,
): Partial<Record<Goal, number>> {
  const out: Partial<Record<Goal, number>> = {};
  const c = d.sensitive === true ? flow.sensitive : flow.personal;
  if (c > 0) out.c = Math.min(c, max);
  if (flow.integrity > 0) out.i = Math.min(flow.integrity, max);
  return out;
}

function load() {
  const rows = all<Pick<RecordRow, 'id' | 'module' | 'ref' | 'title' | 'status' | 'data'>>(
    `SELECT id, module, ref, title, status, data FROM records WHERE deleted_at IS NULL AND module IN ('assets', 'bia', 'processing_activities', 'risks', 'threats')`,
  ).map((r) => ({ ...r, data: JSON.parse(r.data || '{}') }) as Row);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const links = all<{ a_id: string; b_id: string; relation: string }>(
    `SELECT a_id, b_id, relation FROM links WHERE relation IN ('depends_on', 'affects', 'threatens')`,
  ).filter((l) => byId.has(l.a_id) && byId.has(l.b_id));
  return { rows, byId, links };
}

/** The derived needs of every asset, with the records that set them. */
function derive(data = load()): Map<string, Derived> {
  const { rows, byId, links } = data;
  const flow = getSettings().protectionFlow;
  const max = getSettings().risk.protection.length;
  const out = new Map<string, Derived>();
  const assets = rows.filter((r) => r.module === 'assets');
  for (const a of assets)
    out.set(a.id, {
      c: { level: null, sources: [] },
      i: { level: null, sources: [] },
      a: { level: null, sources: [] },
    });
  const raise = (assetId: string, g: Goal, src: Source) => {
    const d = out.get(assetId)![g];
    if (d.level === null || src.level > d.level) {
      d.level = src.level;
      d.sources = [src];
      return true;
    }
    if (src.level === d.level && !d.sources.some((s) => s.id === src.id)) d.sources.push(src);
    return false;
  };
  const active = (r: Row) => !(moduleMap.get(r.module)?.closedStatuses ?? []).includes(r.status);
  const brief = (r: Row, level: number, via?: string): Source => ({
    id: r.id,
    module: r.module,
    ref: r.ref,
    title: r.title,
    level,
    ...(via ? { via } : {}),
  });
  // Processes and processing activities on the assets they depend on, whichever way the link was drawn.
  for (const l of links) {
    if (l.relation !== 'depends_on') continue;
    const [x, y] = [byId.get(l.a_id)!, byId.get(l.b_id)!];
    const [src, asset] = x.module === 'assets' ? [y, x] : [x, y];
    if (asset.module !== 'assets' || src.module === 'assets' || !active(src)) continue;
    if (src.module === 'bia') {
      const level = biaLevel(src.data, flow, max);
      if (level) raise(asset.id, 'a', brief(src, level));
    } else if (src.module === 'processing_activities') {
      for (const [g, level] of Object.entries(processingLevels(src.data, flow, max)) as [Goal, number][])
        raise(asset.id, g, brief(src, level));
    }
  }
  // An asset passes its need to what it depends on: a depends_on b, so b needs at least what a needs.
  const effective = (id: string, g: Goal) => Math.max(num(byId.get(id)!.data[SET[g]]) ?? 0, out.get(id)![g].level ?? 0);
  const chain = links.filter(
    (l) =>
      l.relation === 'depends_on' && byId.get(l.a_id)!.module === 'assets' && byId.get(l.b_id)!.module === 'assets',
  );
  // Levels only rise and are bounded, so this ends, cycles included; the bound is a second guard.
  for (let round = 0, moved = true; moved && round <= assets.length; round++) {
    moved = false;
    for (const l of chain) {
      const from = byId.get(l.a_id)!;
      if (!active(from)) continue;
      for (const g of GOALS) {
        const level = effective(from.id, g);
        if (!level) continue;
        const top = out.get(from.id)![g];
        // Says where the need came from: the asset's own value, or what it got from further up.
        const set = num(from.data[SET[g]]) ?? 0;
        const own = set >= (top.level ?? 0);
        const via = own ? undefined : top.sources[0]?.ref;
        // In a cycle a value must not come back to the asset it started from.
        const origin = own ? from.id : (top.sources[0]?.origin ?? top.sources[0]?.id);
        if (origin === l.b_id) continue;
        if (raise(l.b_id, g, { ...brief(from, level, via), origin })) moved = true;
      }
    }
  }
  return out;
}

const fromText = (d: Derived) =>
  GOALS.filter((g) => d[g].level !== null)
    .map((g) => `${g.toUpperCase()}: ${d[g].sources.map((s) => s.ref).join(', ')}`)
    .join(' · ') || null;

/** The lowest impact a risk should have: the highest need of the affected goals of its assets, on the impact scale. */
function floors(data: ReturnType<typeof load>, derived: Map<string, Derived>): Map<string, number | null> {
  const { rows, byId, links } = data;
  const p = getSettings().risk.protection.length,
    i = getSettings().risk.method.impact.length;
  const toImpact = (level: number) =>
    Math.min(i, Math.max(1, Math.round(1 + ((level - 1) * (i - 1)) / Math.max(1, p - 1))));
  const out = new Map<string, number | null>();
  for (const r of rows.filter((x) => x.module === 'risks')) {
    const other = (l: { a_id: string; b_id: string }) => byId.get(l.a_id === r.id ? l.b_id : l.a_id)!;
    const mine = links.filter((l) => l.a_id === r.id || l.b_id === r.id);
    const threats = mine
      .filter((l) => l.relation === 'threatens')
      .map(other)
      .filter((t) => t.module === 'threats');
    // Without linked threats every protection goal counts.
    const goals = threats.length ? GOALS.filter((g) => threats.some((t) => t.data[`affects_${g}`] === true)) : GOALS;
    let need = 0;
    for (const a of mine
      .filter((l) => l.relation === 'affects')
      .map(other)
      .filter((x) => x.module === 'assets')) {
      for (const g of goals.length ? goals : GOALS)
        need = Math.max(need, num(a.data[SET[g]]) ?? 0, derived.get(a.id)?.[g].level ?? 0);
    }
    out.set(r.id, need ? toImpact(need) : null);
  }
  return out;
}

/** Computes all derived needs and impact floors again and stores what changed. Returns the number of records changed. */
export function recomputeProtection(): number {
  const data = load();
  const derived = derive(data);
  const floor = floors(data, derived);
  let changed = 0;
  tx(() => {
    for (const r of data.rows) {
      const next = { ...r.data };
      if (r.module === 'assets') {
        const d = derived.get(r.id)!;
        for (const g of GOALS) next[DERIVED[g]] = d[g].level;
        next.derived_from = fromText(d);
      } else if (r.module === 'risks') next.impact_floor = floor.get(r.id) ?? null;
      else continue;
      const keys = r.module === 'assets' ? [...GOALS.map((g) => DERIVED[g]), 'derived_from'] : ['impact_floor'];
      if (keys.every((k) => (r.data[k] ?? null) === (next[k] ?? null))) continue;
      run('UPDATE records SET data = ? WHERE id = ?', JSON.stringify(next), r.id);
      changed++;
    }
  });
  return changed;
}

/** For the asset page: per goal the value people set, the derived one and where it comes from, as far as this person may see. */
export function protectionOf(assetId: string, viewer: Viewer) {
  const data = load();
  const asset = data.byId.get(assetId);
  if (!asset || asset.module !== 'assets') return null;
  const d = derive(data).get(assetId)!;
  const ids = [...new Set(GOALS.flatMap((g) => d[g].sources.map((s) => s.id)))];
  const v = visibleSql(viewer);
  const visible = new Set(
    ids.length
      ? all<{ id: string }>(
          `SELECT r.id FROM records r WHERE r.id IN (${ids.map(() => '?').join(',')}) AND ${v.sql}`,
          ...ids,
          ...v.params,
        ).map((x) => x.id)
      : [],
  );
  const show = ({ origin: _o, ...s }: Source) =>
    visible.has(s.id) && can(viewer, `${s.module}.read`)
      ? s
      : { id: '', module: s.module, ref: '', title: '', level: s.level };
  return Object.fromEntries(
    GOALS.map((g) => [SET[g], { set: num(asset.data[SET[g]]), derived: d[g].level, sources: d[g].sources.map(show) }]),
  );
}

const WATCH: Record<string, string[]> = {
  assets: ['confidentiality', 'integrity', 'availability'],
  bia: ['criticality', 'rto_hours'],
  processing_activities: ['sensitive'],
  threats: ['affects_c', 'affects_i', 'affects_a'],
  risks: [],
};
let scheduled: Promise<void> | null = null;
/** One computation for all events that came in together. */
function schedule(): Promise<void> {
  if (!scheduled)
    scheduled = Promise.resolve().then(() => {
      scheduled = null;
      recomputeProtection();
    });
  return scheduled;
}

function onEvent(e: AppEvent): void | Promise<void> {
  if (e.type === 'link.changed')
    return ['depends_on', 'affects', 'threatens'].includes(e.relation) ? schedule() : undefined;
  if (e.type === 'record.created' || e.type === 'record.deleted')
    return e.record.module in WATCH && e.record.module !== 'risks' ? schedule() : undefined;
  if (
    e.type === 'record.updated' &&
    e.record.module in WATCH &&
    ('status' in e.changes || WATCH[e.record.module].some((k) => k in e.changes))
  )
    return schedule();
}

let ready = false;
export function initProtection(): void {
  if (!ready) {
    subscribe(onEvent);
    ready = true;
  }
  recomputeProtection();
}
