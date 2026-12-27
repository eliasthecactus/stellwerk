/**
 * Threats and weaknesses on a risk, and the controls they suggest. A threat is linked to a risk with `threatens`, a
 * weakness with `related`. Each catalogue entry names the Annex A controls that usually counter it; "Suggest controls"
 * offers those that are not linked to the risk yet, and links the chosen ones with `mitigates`.
 */
import { all } from '../db.js';
import { badRequest, type Actor } from '../http.js';
import { getRecord, linkRecords, linksOf, mayRead, type Viewer } from './records.js';

export const annexNumbers = (text: unknown): string[] =>
  String(text ?? '')
    .split(/[\s,;]+/)
    .map((x) => x.replace(/^A\./i, ''))
    .filter((x) => /^[5-8]\.\d{1,2}$/.test(x));

export type ControlSuggestion = {
  id: string;
  ref: string;
  title: string;
  controlId: string;
  from: string[];
  linked: boolean;
};

export function controlSuggestions(riskId: string, viewer?: Viewer) {
  const risk = getRecord(riskId, 'risks');
  const links = linksOf(risk.id, viewer);
  const threats = links
    .filter((l) => l.record.module === 'threats')
    .map((l) => ({ ...getRecord<{ code?: string }>(l.record.id), relation: l.relation }));
  const mitigating = new Set(
    links.filter((l) => l.record.module === 'controls' && l.relation === 'mitigates').map((l) => l.record.id),
  );
  const wanted = new Map<string, string[]>();
  for (const t of threats)
    for (const n of annexNumbers(t.data.typical_controls))
      wanted.set(n, [...(wanted.get(n) ?? []), t.data.code || t.ref]);
  const controls = wanted.size
    ? all<{ id: string; ref: string; title: string; cid: string }>(
        `SELECT id, ref, title, json_extract(data, '$.control_id') AS cid FROM records WHERE module = 'controls' AND deleted_at IS NULL AND json_extract(data, '$.control_id') IN (${[...wanted.keys()].map(() => '?').join(',')})`,
        ...[...wanted.keys()].map((n) => `A.${n}`),
      )
    : [];
  const order = (cid: string) =>
    cid
      .replace(/^A\./, '')
      .split('.')
      .map((x) => x.padStart(2, '0'))
      .join('.');
  const suggestions: ControlSuggestion[] = controls
    .filter((c) => !viewer || mayRead(viewer, c.id))
    .map((c) => ({
      id: c.id,
      ref: c.ref,
      title: c.title,
      controlId: c.cid,
      from: wanted.get(c.cid.replace(/^A\./, '')) ?? [],
      linked: mitigating.has(c.id),
    }))
    .sort((a, b) => b.from.length - a.from.length || order(a.controlId).localeCompare(order(b.controlId)));
  return {
    threats: threats.map((t) => ({
      id: t.id,
      ref: t.ref,
      title: t.title,
      kind: t.data.kind,
      code: t.data.code ?? null,
      relation: t.relation,
    })),
    suggestions,
  };
}

/** Links the chosen controls to the risk with `mitigates`. Only controls the suggestion offered are accepted. */
export function applyControlSuggestions(riskId: string, controlIds: unknown, actor: Actor, viewer?: Viewer) {
  if (!Array.isArray(controlIds) || !controlIds.length) throw badRequest('controls: choose at least one control');
  const offered = new Map(controlSuggestions(riskId, viewer).suggestions.map((s) => [s.id, s]));
  const chosen = controlIds.map(String);
  const unknown = chosen.filter((id) => !offered.has(id));
  if (unknown.length) throw badRequest('controls: only suggested controls can be linked here');
  let added = 0;
  for (const id of chosen)
    if (!offered.get(id)!.linked) {
      linkRecords(id, riskId, 'mitigates', actor);
      added++;
    }
  return { added, ...controlSuggestions(riskId, viewer) };
}
