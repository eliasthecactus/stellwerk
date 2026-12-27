/**
 * The risk method: scales for likelihood, impact and protection needs, impact dimensions as guidance, and score bands
 * (ISO/IEC 27001 6.1.2 a). It lives in the settings (`risk.method`, `risk.protection`). Changing the number of levels
 * when records are rated needs a mapping from the old to the new values; it runs in one transaction.
 */
import { all, run, tx } from '../db.js';
import { now } from '../crypto.js';
import { HttpError, type Actor } from '../http.js';
import { modules, setScaleSize, type ModuleDef } from '../modules.js';
import type { ImpactDimension, RiskBand, RiskMeta, RiskMethod, ScaleKey, ScaleLevel } from '../shared.js';
import { audit } from './audit.js';
import { recomputeProtection } from './protection.js';
import { getSettings, storeRisk, updateSettings } from './settings.js';
export { DEFAULT_METHOD, DEFAULT_PROTECTION } from './riskDefaults.js';

type T = { en: string; de: string };

export const COLORS: RiskBand['color'][] = ['green', 'amber', 'orange', 'red', 'purple'];

const text = (v: unknown, max: number, what: string, required = true): T => {
  const one = (x: unknown) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : '');
  const out = { en: one((v as Partial<T> | null)?.en), de: one((v as Partial<T> | null)?.de) };
  if (!out.en && out.de) out.en = out.de;
  if (!out.de && out.en) out.de = out.en;
  if (required && !out.en) throw new HttpError(400, `${what} needs a name`);
  if (out.en.length > max || out.de.length > max) throw new HttpError(400, `${what}: at most ${max} characters`);
  return out;
};

function scale(v: unknown, what: string, min: number, max: number): ScaleLevel[] {
  if (!Array.isArray(v) || v.length < min || v.length > max)
    throw new HttpError(400, `${what} has ${min} to ${max} levels`);
  return v.map((x, i) => ({
    value: i + 1,
    label: text(x?.label, 40, `${what} level ${i + 1}`),
    description: text(x?.description, 400, `${what} level ${i + 1}`, false),
  }));
}

type MethodInput = {
  likelihood?: unknown;
  impact?: unknown;
  dimensions?: unknown;
  bands?: unknown;
  high?: unknown;
};
type DimensionInput = { key?: unknown; label?: unknown; levels?: unknown };
type BandInput = { min?: unknown; label?: unknown; color?: unknown };

/** Checks a method as sent by the editor. Values are positions: they are numbered again from 1. */
export function normalizeMethod(input: MethodInput | null | undefined): RiskMethod {
  const likelihood = scale(input?.likelihood, 'Likelihood', 3, 6);
  const impact = scale(input?.impact, 'Impact', 3, 6);
  const max = likelihood.length * impact.length;
  if (!Array.isArray(input?.dimensions) || input.dimensions.length > 8)
    throw new HttpError(400, 'At most 8 impact dimensions');
  const keys = new Set<string>();
  const dimensions: ImpactDimension[] = input.dimensions.map((d: DimensionInput | null, n: number) => {
    const label = text(d?.label, 40, `Impact dimension ${n + 1}`);
    let key =
      typeof d?.key === 'string' && /^[a-z][a-z0-9_]{0,29}$/.test(d.key)
        ? d.key
        : label.en
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 30) || `d${n + 1}`;
    if (!/^[a-z]/.test(key)) key = `d_${key}`.slice(0, 30);
    while (keys.has(key)) key = `${key}_`.slice(-30);
    keys.add(key);
    const levels = impact.map((_x, i) =>
      text(Array.isArray(d?.levels) ? d.levels[i] : null, 200, `${label.en}, impact ${i + 1}`, false),
    );
    return { key, label, levels };
  });
  if (!Array.isArray(input?.bands) || input.bands.length < 2 || input.bands.length > 6)
    throw new HttpError(400, 'The scores are split into 2 to 6 bands');
  const bands: RiskBand[] = input.bands
    .map((b: BandInput | null, i: number) => {
      const min = Number(b?.min);
      if (!Number.isInteger(min) || min < 1 || min > max)
        throw new HttpError(400, `Band ${i + 1} starts at a score from 1 to ${max}`);
      return {
        min,
        label: text(b?.label, 40, `Band ${i + 1}`),
        color: COLORS.includes(b?.color as RiskBand['color']) ? (b!.color as RiskBand['color']) : ('gray' as never),
      };
    })
    .sort((a: RiskBand, b: RiskBand) => a.min - b.min);
  if (bands[0].min !== 1) throw new HttpError(400, 'The lowest band starts at score 1');
  if (new Set(bands.map((b) => b.min)).size !== bands.length)
    throw new HttpError(400, 'Two bands start at the same score');
  if (bands.some((b) => !COLORS.includes(b.color)))
    throw new HttpError(400, `A band has one of the colours ${COLORS.join(', ')}`);
  const high = Number(input?.high);
  if (!Number.isInteger(high) || high < 1 || high > max)
    throw new HttpError(400, `A risk counts as high from a score between 1 and ${max}`);
  return { likelihood, impact, dimensions, bands, high };
}

export const normalizeProtection = (v: unknown): ScaleLevel[] => scale(v, 'Protection needs', 3, 5);

export const maxScore = (m: RiskMethod = getSettings().risk.method): number => m.likelihood.length * m.impact.length;

export function scaleSize(key: ScaleKey): number {
  const r = getSettings().risk;
  return key === 'protection' ? r.protection.length : r.method[key].length;
}

export function bandOf(score: number | null | undefined, m: RiskMethod = getSettings().risk.method): RiskBand | null {
  if (!score) return null;
  return [...m.bands].reverse().find((b) => score >= b.min) ?? m.bands[0];
}

export const riskMeta = (): RiskMeta => {
  const r = getSettings().risk;
  return { ...r.method, protection: r.protection, appetite: r.appetite, max: maxScore(r.method) };
};

/** The fields rated on a scale, per register. */
const scaled = (): { mod: ModuleDef; key: string; scale: ScaleKey }[] =>
  modules.flatMap((mod) =>
    mod.fields.filter((f) => f.scale && !f.computed).map((f) => ({ mod, key: f.key, scale: f.scale! })),
  );

/** How many ratings there are per scale and value: what a change of the number of levels touches. */
export function scaleUsage(): Record<ScaleKey, Record<number, number>> {
  const out: Record<ScaleKey, Record<number, number>> = { likelihood: {}, impact: {}, protection: {} };
  for (const s of scaled()) {
    for (const r of all<{ v: number; n: number }>(
      `SELECT json_extract(data, '$.${s.key}') AS v, COUNT(*) AS n FROM records WHERE module = ? AND deleted_at IS NULL AND json_extract(data, '$.${s.key}') IS NOT NULL GROUP BY v`,
      s.mod.key,
    )) {
      out[s.scale][r.v] = (out[s.scale][r.v] ?? 0) + r.n;
    }
  }
  return out;
}

/** Per scale, the new value of each old one. As it was sent: what is in it is checked where it is used. */
export type Mapping = Partial<Record<ScaleKey, unknown>>;

/**
 * Saves a new method. When a scale gets another number of levels and records are rated on it, `mapping[scale][old - 1]`
 * says the new value of each old one. Ratings are rewritten, scores recomputed, and acceptances given for a score the
 * risk no longer has are revoked: they were decided on another scale.
 */
export function saveRiskMethod(
  input: { method: unknown; protection: unknown; mapping?: Mapping | null; appetite?: unknown },
  actor: Actor,
) {
  const before = getSettings().risk;
  const method = normalizeMethod(input.method as MethodInput | null | undefined);
  const protection = normalizeProtection(input.protection);
  const sizes = {
    likelihood: [before.method.likelihood.length, method.likelihood.length],
    impact: [before.method.impact.length, method.impact.length],
    protection: [before.protection.length, protection.length],
  } as Record<ScaleKey, [number, number]>;
  const usage = scaleUsage();
  const maps: Partial<Record<ScaleKey, number[]>> = {};
  for (const k of Object.keys(sizes) as ScaleKey[]) {
    const [from, to] = sizes[k];
    if (from === to || !Object.keys(usage[k]).length) continue;
    const m = input.mapping?.[k];
    if (!Array.isArray(m) || m.length !== from || m.some((v) => !Number.isInteger(v) || v < 1 || v > to)) {
      throw new HttpError(
        409,
        `${k} changes from ${from} to ${to} levels and records are rated on it. Say which new value each old one becomes.`,
      );
    }
    maps[k] = m;
  }
  const max = method.likelihood.length * method.impact.length;
  let appetite = input.appetite === undefined ? before.appetite : Number(input.appetite);
  if (!Number.isInteger(appetite) || appetite < 0)
    throw new HttpError(400, 'The risk appetite is a score, or 0 for none');
  if (appetite > max) {
    if (input.appetite !== undefined)
      throw new HttpError(400, `The risk appetite is a score from 1 to ${max}, or 0 for none`);
    appetite = 0;
  }
  let changed = 0,
    revoked = 0;
  tx(() => {
    storeRisk({ appetite, method, protection });
    // The rules for protection needs that flow name levels of the protection scale: they move with it.
    const pm = maps.protection;
    if (pm || sizes.protection[0] !== sizes.protection[1]) {
      const f = structuredClone(getSettings().protectionFlow);
      const to = (v: number) => (v > 0 ? (pm ? (pm[v - 1] ?? protection.length) : Math.min(v, protection.length)) : 0);
      for (const k of ['low', 'medium', 'high', 'critical'] as const) f.criticality[k] = to(f.criticality[k]);
      f.rto = f.rto.map((t) => ({ ...t, level: to(t.level) }));
      f.sensitive = to(f.sensitive);
      f.personal = to(f.personal);
      f.integrity = to(f.integrity);
      updateSettings({ protectionFlow: f });
    }
    for (const s of scaled()) {
      const m = maps[s.scale];
      if (!m) continue;
      for (const r of all<{ id: string; data: string }>(
        `SELECT id, data FROM records WHERE module = ? AND json_extract(data, '$.${s.key}') IS NOT NULL`,
        s.mod.key,
      )) {
        const data = JSON.parse(r.data);
        const old = Number(data[s.key]);
        const next = m[old - 1] ?? Math.min(old, sizes[s.scale][1]);
        if (next === old) continue;
        data[s.key] = next;
        s.mod.compute?.(data);
        run('UPDATE records SET data = ?, updated_at = ? WHERE id = ?', JSON.stringify(data), now(), r.id);
        changed++;
      }
    }
    if (maps.likelihood || maps.impact) {
      // An acceptance was given for a score on the old scale. It no longer says anything about the new one.
      revoked = run(
        'UPDATE risk_acceptances SET revoked_at = ?, revoked_by = ? WHERE revoked_at IS NULL',
        now(),
        'Change of the risk method',
      ).changes;
    }
    audit({
      actor,
      action: 'settings.risk_method',
      entityType: 'settings',
      entityId: 'risk',
      summary: `Risk method saved: ${method.likelihood.length} × ${method.impact.length}, protection needs ${protection.length} levels`,
      details: { sizes, mapping: maps, changed, revoked },
    });
  });
  recomputeProtection();
  return { ...riskMeta(), changed, revoked };
}

/** Ratings check against the scale of their field. Set once at start, so modules.ts needs no settings. */
export function initRiskMethod(): void {
  setScaleSize(scaleSize);
}
