/**
 * Frameworks: catalogues of requirements (IKT-Minimalstandard, ISO 27001 Annex A, NIS 2, DSG, own ones).
 * A control is mapped to the requirements it covers, once, and every framework shows from that how far it is covered.
 * Each requirement can also be rated on the scale of its framework, with a target, which gives the maturity picture
 * the IKT-Minimalstandard asks for.
 */
import { all, one, parse, run, tx } from '../db.js';
import { now, uuid } from '../crypto.js';
import { HttpError, badRequest, notFound, type Actor } from '../http.js';
import type { Label } from '../modules.js';
import { FULFILMENT, IKT, NIS2, REVDSG, iso27001, type Catalogue, type CatalogueGroup, type CatalogueLevel } from '../catalogue.js';
import { audit } from './audit.js';

type FrameworkRow = { id: string; key: string; name: string; version: string; description: string; builtin: number; scale: string; groups: string; default_target: number | null; position: number };
type ControlBrief = { id: string; ref: string; title: string; status: string; assurance: string | null };
export type Coverage = 'none' | 'mapped' | 'implemented' | 'proven';

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const avg = (xs: number[]) => (xs.length ? round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

function insertCatalogue(c: Catalogue, position: number, builtin: boolean): string {
  const id = uuid();
  run('INSERT INTO frameworks (id, key, name, version, description, builtin, scale, groups, position, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    id, c.key, c.name, c.version, JSON.stringify(c.description), builtin ? 1 : 0, JSON.stringify(c.scale), JSON.stringify(c.groups), position, now());
  c.requirements.forEach((r, i) => run('INSERT INTO requirements (id, framework_id, code, grp, title, description, suggest, position) VALUES (?,?,?,?,?,?,?,?)',
    uuid(), id, r.code, r.group, JSON.stringify(r.title), JSON.stringify(r.text ? { text: r.text } : {}), JSON.stringify(r.suggest ?? []), i));
  return id;
}

/**
 * Adds the catalogues that ship with the product. For one that exists, the wording (titles, texts, groups, scale,
 * suggestions) follows the shipped catalogue, while ratings, notes, targets and mappings stay as they are.
 */
export function seedFrameworks(annexA: Record<string, string[]>): void {
  [IKT, iso27001(annexA), NIS2, REVDSG].forEach((c, i) => {
    const have = one<{ id: string }>('SELECT id FROM frameworks WHERE key = ? AND builtin = 1', c.key);
    if (have) {
      run('UPDATE frameworks SET description = ?, scale = ?, groups = ? WHERE id = ?', JSON.stringify(c.description), JSON.stringify(c.scale), JSON.stringify(c.groups), have.id);
      for (const r of c.requirements) run('UPDATE requirements SET title = ?, description = ?, suggest = ? WHERE framework_id = ? AND code = ?',
        JSON.stringify(r.title), JSON.stringify(r.text ? { text: r.text } : {}), JSON.stringify(r.suggest ?? []), have.id, r.code);
      return;
    }
    if (one('SELECT 1 FROM frameworks WHERE key = ?', c.key)) return;
    const id = insertCatalogue(c, i, true);
    // Annex A controls already exist as records: each covers the requirement of the same number.
    if (c.key === 'iso27001') applySuggestionsOf(id);
  });
}

function getRow(idOrKey: string): FrameworkRow {
  const f = one<FrameworkRow>('SELECT * FROM frameworks WHERE id = ? OR key = ?', idOrKey, idOrKey);
  if (!f) throw notFound('Framework not found');
  return f;
}

function controlsByRequirement(frameworkId: string): Map<string, ControlBrief[]> {
  const map = new Map<string, ControlBrief[]>();
  for (const r of all<any>(
    `SELECT rc.requirement_id, c.id, c.ref, c.title, c.status, json_extract(c.data, '$.assurance') AS assurance
     FROM requirement_controls rc JOIN requirements q ON q.id = rc.requirement_id JOIN records c ON c.id = rc.control_id
     WHERE q.framework_id = ? AND c.deleted_at IS NULL ORDER BY c.ref`, frameworkId)) {
    const { requirement_id, ...c } = r;
    if (!map.has(requirement_id)) map.set(requirement_id, []);
    map.get(requirement_id)!.push(c);
  }
  return map;
}

/** How well the mapped controls cover a requirement. Controls marked as not applicable do not count. */
export function coverageOf(controls: ControlBrief[]): Coverage {
  const live = controls.filter((c) => c.status !== 'not_applicable');
  if (!live.length) return 'none';
  if (live.every((c) => c.status === 'implemented')) return live.every((c) => c.assurance === 'proven') ? 'proven' : 'implemented';
  return 'mapped';
}

/** Puts ratings back to what they were at `until`, by undoing every later assessment in reverse order. */
function ratingsAsOf(rows: any[], until: string): void {
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const a of all<{ entity_id: string; details: string }>("SELECT entity_id, details FROM audit_log WHERE entity_type = 'requirement' AND action = 'requirement.assessed' AND ts > ? ORDER BY seq DESC", until)) {
    const r = byId.get(a.entity_id);
    if (!r) continue;
    const changes = parse<{ changes?: Record<string, [unknown, unknown]> }>(a.details, {}).changes ?? {};
    for (const k of ['maturity', 'target', 'applicable'] as const) if (changes[k]) r[k] = changes[k][0];
  }
}

function load(f: FrameworkRow, until?: string) {
  const controls = controlsByRequirement(f.id);
  const rows = all<any>('SELECT * FROM requirements WHERE framework_id = ? ORDER BY position', f.id);
  if (until) ratingsAsOf(rows, until);
  const requirements = rows.map((r) => {
    const mapped = controls.get(r.id) ?? [];
    const target = r.target ?? f.default_target ?? null;
    return {
      id: r.id, code: r.code, group: r.grp, title: parse<Label>(r.title, { en: r.title, de: r.title }), text: (parse<{ text?: string }>(r.description, {}).text ?? null) as string | null, suggest: parse<string[]>(r.suggest, []),
      applicable: !!r.applicable, maturity: r.maturity as number | null, target: target as number | null, ownTarget: r.target as number | null, note: r.note as string,
      assessedAt: r.assessed_at as string | null, assessedBy: r.assessed_by as string | null, controls: mapped, coverage: coverageOf(mapped),
      gap: r.applicable && target !== null && r.maturity !== null ? round(Math.max(0, target - r.maturity)) : null,
    };
  });
  const scale = parse<CatalogueLevel[]>(f.scale, FULFILMENT);
  const groups = parse<CatalogueGroup[]>(f.groups, []);
  const stat = (rs: typeof requirements) => {
    const app = rs.filter((r) => r.applicable);
    const rated = app.filter((r) => r.maturity !== null);
    return {
      total: rs.length, applicable: app.length, assessed: rated.length, average: avg(rated.map((r) => r.maturity!)),
      target: avg(app.filter((r) => r.target !== null).map((r) => r.target!)),
      belowTarget: rated.filter((r) => r.target !== null && r.maturity! < r.target).length,
      coverage: { none: 0, mapped: 0, implemented: 0, proven: 0, ...Object.fromEntries(['none', 'mapped', 'implemented', 'proven'].map((c) => [c, app.filter((r) => r.coverage === c).length])) } as Record<Coverage, number>,
    };
  };
  const inGroup = (code: string) => requirements.filter((r) => r.group === code || groups.some((x) => x.code === r.group && x.parent === code));
  return {
    id: f.id, key: f.key, name: f.name, version: f.version, description: parse<Label>(f.description, { en: '', de: '' }), builtin: !!f.builtin,
    scale, max: Math.max(...scale.map((s) => s.value)), defaultTarget: f.default_target, stats: stat(requirements),
    groups: groups.map((x) => ({ ...x, stats: stat(inGroup(x.code)) })), requirements,
  };
}

export function listFrameworks() {
  return all<FrameworkRow>('SELECT * FROM frameworks ORDER BY position, name').map((f) => {
    const { requirements: _r, groups, ...rest } = load(f);
    return { ...rest, groups: groups.filter((x) => !x.parent) };
  });
}

/** With `until` (a timestamp) the ratings and their averages are those of that moment. The mapped controls are always today's. */
export function getFramework(idOrKey: string, until?: string) {
  const f = getRow(idOrKey);
  return {
    ...load(f, until),
    snapshots: all<any>('SELECT id, taken_at, label, average, target, data FROM framework_snapshots WHERE framework_id = ? ORDER BY taken_at', f.id).map((s) => ({ ...s, data: parse(s.data, {}) })),
  };
}

function getRequirement(frameworkId: string, idOrCode: string) {
  const r = one<any>('SELECT * FROM requirements WHERE framework_id = ? AND (id = ? OR code = ?)', frameworkId, idOrCode, idOrCode);
  if (!r) throw notFound('Requirement not found');
  return r;
}

export type AssessmentInput = { maturity?: unknown; target?: unknown; applicable?: unknown; note?: unknown };

export function assessRequirement(frameworkId: string, requirementId: string, input: AssessmentInput, actor: Actor) {
  const f = getRow(frameworkId);
  const r = getRequirement(f.id, requirementId);
  const values = parse<CatalogueLevel[]>(f.scale, FULFILMENT).map((s) => s.value);
  const max = Math.max(...values);
  const next = { maturity: r.maturity, target: r.target, applicable: r.applicable, note: r.note };
  if (input.maturity !== undefined) {
    if (input.maturity !== null && !values.includes(input.maturity as number)) throw badRequest(`maturity must be one of ${values.join(', ')} or null`);
    next.maturity = input.maturity;
  }
  if (input.target !== undefined) {
    if (input.target !== null && (typeof input.target !== 'number' || input.target < 0 || input.target > max)) throw badRequest(`target must be a number between 0 and ${max} or null`);
    next.target = input.target;
  }
  if (input.applicable !== undefined) next.applicable = input.applicable ? 1 : 0;
  if (input.note !== undefined) next.note = String(input.note ?? '').slice(0, 5000);
  const changed = (['maturity', 'target', 'applicable', 'note'] as const).filter((k) => next[k] !== r[k]);
  if (changed.length) {
    tx(() => {
      run('UPDATE requirements SET maturity = ?, target = ?, applicable = ?, note = ?, assessed_by = ?, assessed_at = ? WHERE id = ?', next.maturity, next.target, next.applicable, next.note, actor.label, now(), r.id);
      audit({ actor, action: 'requirement.assessed', entityType: 'requirement', entityId: r.id, summary: `${f.name} ${r.code}`,
        details: { changes: Object.fromEntries(changed.map((k) => [k, [r[k], next[k]]])) } });
    });
  }
  return load(f).requirements.find((x) => x.id === r.id)!;
}

export function setRequirementControls(frameworkId: string, requirementId: string, controlIds: unknown, actor: Actor) {
  const f = getRow(frameworkId);
  const r = getRequirement(f.id, requirementId);
  if (!Array.isArray(controlIds) || controlIds.some((c) => typeof c !== 'string')) throw badRequest('controls must be a list of control ids');
  const ids = [...new Set(controlIds as string[])];
  for (const id of ids) if (!one("SELECT 1 FROM records WHERE id = ? AND module = 'controls' AND deleted_at IS NULL", id)) throw badRequest('controls contains an unknown control');
  tx(() => {
    run('DELETE FROM requirement_controls WHERE requirement_id = ?', r.id);
    for (const id of ids) run('INSERT INTO requirement_controls (requirement_id, control_id, created_at) VALUES (?,?,?)', r.id, id, now());
    audit({ actor, action: 'requirement.mapped', entityType: 'requirement', entityId: r.id, summary: `${f.name} ${r.code}: ${ids.length} control(s)` });
  });
  return load(f).requirements.find((x) => x.id === r.id)!;
}

function applySuggestionsOf(frameworkId: string): number {
  const controls = new Map(all<{ id: string; cid: string }>("SELECT id, json_extract(data, '$.control_id') AS cid FROM records WHERE module = 'controls' AND deleted_at IS NULL AND cid IS NOT NULL").map((c) => [c.cid, c.id]));
  let added = 0;
  for (const r of all<{ id: string; suggest: string }>('SELECT id, suggest FROM requirements WHERE framework_id = ?', frameworkId)) {
    for (const code of parse<string[]>(r.suggest, [])) {
      const control = controls.get(code);
      if (control) added += run('INSERT OR IGNORE INTO requirement_controls (requirement_id, control_id, created_at) VALUES (?,?,?)', r.id, control, now()).changes;
    }
  }
  return added;
}

/** Maps the suggested Annex A controls to the requirements of a framework. Existing mappings stay. */
export function applySuggestions(frameworkId: string, actor: Actor): { added: number } {
  const f = getRow(frameworkId);
  const added = tx(() => applySuggestionsOf(f.id));
  audit({ actor, action: 'framework.suggestions_applied', entityType: 'framework', entityId: f.id, summary: `${f.name}: ${added} mapping(s) added` });
  return { added };
}

export function updateFramework(frameworkId: string, input: { defaultTarget?: unknown; name?: unknown; version?: unknown }, actor: Actor) {
  const f = getRow(frameworkId);
  const max = Math.max(...parse<CatalogueLevel[]>(f.scale, FULFILMENT).map((s) => s.value));
  if (input.defaultTarget !== undefined) {
    if (input.defaultTarget !== null && (typeof input.defaultTarget !== 'number' || input.defaultTarget < 0 || input.defaultTarget > max)) throw badRequest(`defaultTarget must be a number between 0 and ${max} or null`);
    run('UPDATE frameworks SET default_target = ? WHERE id = ?', input.defaultTarget, f.id);
  }
  if (!f.builtin && typeof input.name === 'string' && input.name.trim()) run('UPDATE frameworks SET name = ? WHERE id = ?', input.name.trim().slice(0, 120), f.id);
  if (!f.builtin && typeof input.version === 'string') run('UPDATE frameworks SET version = ? WHERE id = ?', input.version.trim().slice(0, 80), f.id);
  audit({ actor, action: 'framework.updated', entityType: 'framework', entityId: f.id, summary: f.name });
  return getFramework(f.id);
}

export type FrameworkInput = { name?: unknown; version?: unknown; description?: unknown; scale?: unknown; requirements?: unknown };

/** An own catalogue, for example customer requirements or an internal standard. */
export function createFramework(input: FrameworkInput, actor: Actor) {
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 120) : '';
  if (!name) throw badRequest('name is required');
  if (!Array.isArray(input.requirements) || !input.requirements.length) throw badRequest('requirements needs at least one entry');
  if (input.requirements.length > 1000) throw badRequest('A framework can hold at most 1000 requirements');
  const key = `custom-${uuid().slice(0, 8)}`;
  const groups: CatalogueGroup[] = [];
  const seen = new Set<string>();
  const requirements = input.requirements.map((raw: any, i: number) => {
    const code = String(raw?.code ?? '').trim().slice(0, 40);
    const title = String(raw?.title ?? '').trim().slice(0, 500);
    if (!code || !title) throw badRequest(`Requirement ${i + 1} needs a code and a title`);
    if (seen.has(code)) throw badRequest(`The code "${code}" appears twice`);
    seen.add(code);
    const group = String(raw?.group ?? '').trim().slice(0, 80);
    if (group && !groups.some((x) => x.code === group)) groups.push({ code: group, title: { en: group, de: group } });
    return { code, group, title: { en: title, de: title }, suggest: [] };
  });
  const scale = Array.isArray(input.scale) && input.scale.length >= 2 && input.scale.length <= 10
    ? input.scale.map((l: any, i: number) => ({ value: i, label: { en: String(l?.en ?? l).slice(0, 60), de: String(l?.de ?? l?.en ?? l).slice(0, 60) } }))
    : FULFILMENT;
  const description = String(input.description ?? '').slice(0, 1000);
  const id = tx(() => {
    const position = (one<{ p: number }>('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM frameworks')?.p ?? 1);
    const id = insertCatalogue({ key, name, version: String(input.version ?? '').trim().slice(0, 80), description: { en: description, de: description }, scale, groups, requirements }, position, false);
    audit({ actor, action: 'framework.created', entityType: 'framework', entityId: id, summary: `${name}: ${requirements.length} requirement(s)` });
    return id;
  });
  return getFramework(id);
}

export function deleteFramework(frameworkId: string, actor: Actor): void {
  const f = getRow(frameworkId);
  if (f.builtin) throw new HttpError(409, 'Built-in frameworks cannot be deleted');
  run('DELETE FROM frameworks WHERE id = ?', f.id);
  audit({ actor, action: 'framework.deleted', entityType: 'framework', entityId: f.id, summary: f.name });
}

/** Freezes today's ratings, so progress can be shown from one assessment to the next. */
export function takeSnapshot(frameworkId: string, label: unknown, actor: Actor) {
  const f = load(getRow(frameworkId));
  const id = uuid();
  const data = {
    groups: Object.fromEntries(f.groups.map((x) => [x.code, { average: x.stats.average, target: x.stats.target }])),
    requirements: Object.fromEntries(f.requirements.map((r) => [r.code, { maturity: r.maturity, target: r.target, applicable: r.applicable }])),
  };
  run('INSERT INTO framework_snapshots (id, framework_id, taken_at, label, average, target, data, created_by) VALUES (?,?,?,?,?,?,?,?)',
    id, f.id, now(), String(label ?? '').trim().slice(0, 120), f.stats.average, f.stats.target, JSON.stringify(data), actor.label);
  audit({ actor, action: 'framework.snapshot', entityType: 'framework', entityId: f.id, summary: `${f.name}: ${f.stats.average ?? 'no'} average` });
  return getFramework(f.id);
}

/** The requirements a control covers, over all frameworks. */
export function requirementsOfControl(controlId: string) {
  return all<any>(
    `SELECT q.id, q.code, q.title, q.maturity, f.id AS framework_id, f.key AS framework_key, f.name AS framework FROM requirement_controls rc
     JOIN requirements q ON q.id = rc.requirement_id JOIN frameworks f ON f.id = q.framework_id WHERE rc.control_id = ? ORDER BY f.position, q.position`, controlId,
  ).map((r) => ({ ...r, title: parse<Label>(r.title, { en: r.title, de: r.title }) }));
}

export function setControlRequirements(controlId: string, requirementIds: unknown, actor: Actor) {
  if (!Array.isArray(requirementIds) || requirementIds.some((c) => typeof c !== 'string')) throw badRequest('requirements must be a list of requirement ids');
  const ids = [...new Set(requirementIds as string[])];
  for (const id of ids) if (!one('SELECT 1 FROM requirements WHERE id = ?', id)) throw badRequest('requirements contains an unknown requirement');
  tx(() => {
    run('DELETE FROM requirement_controls WHERE control_id = ?', controlId);
    for (const id of ids) run('INSERT INTO requirement_controls (requirement_id, control_id, created_at) VALUES (?,?,?)', id, controlId, now());
    audit({ actor, action: 'control.mapped', entityType: 'controls', entityId: controlId, summary: `${ids.length} requirement(s)` });
  });
  return requirementsOfControl(controlId);
}

/** A flat list of all requirements, for pickers. */
export function requirementIndex() {
  return all<any>('SELECT q.id, q.code, q.title, f.id AS framework_id, f.name AS framework FROM requirements q JOIN frameworks f ON f.id = q.framework_id ORDER BY f.position, q.position')
    .map((r) => ({ ...r, title: parse<Label>(r.title, { en: r.title, de: r.title }) }));
}

export function frameworkCsv(frameworkId: string, locale: 'en' | 'de'): string {
  const f = load(getRow(frameworkId));
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['code', 'group', 'title', 'wording', 'applicable', 'maturity', 'target', 'gap', 'coverage', 'controls', 'note', 'assessed_at', 'assessed_by'];
  const rows = f.requirements.map((r) => [r.code, r.group, r.title[locale] || r.title.en, r.text, r.applicable ? 'yes' : 'no', r.maturity, r.target, r.gap, r.coverage, r.controls.map((c) => c.ref).join(' '), r.note, r.assessedAt, r.assessedBy]);
  return '\ufeff' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}
