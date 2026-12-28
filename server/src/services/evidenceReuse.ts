/**
 * Evidence reuse: one piece of evidence can prove several controls, and through them requirements of several frameworks.
 * This view counts that, so one test serves many requirements, and evidence that proves nothing shows up as well.
 */
import { all, parse } from '../db.js';
import { can, type AuthUser } from '../http.js';
import type { EvidenceReuse, EvidenceUse } from '../shared.js';
import { visibleSql } from './records.js';

const LIMIT = 500;

/** What the given person may see of it: only visible evidence and controls, frameworks only with the right to read them. */
export function evidenceReuse(user: AuthUser, onlyId?: string): EvidenceReuse {
  const vis = visibleSql(user, 'r');
  const evidence = all<{ id: string; ref: string; title: string; status: string; data: string }>(
    `SELECT r.id, r.ref, r.title, r.status, r.data FROM records r WHERE r.module = 'evidence' AND r.deleted_at IS NULL AND ${vis.sql}${onlyId ? ' AND r.id = ?' : ''}`,
    ...vis.params,
    ...(onlyId ? [onlyId] : []),
  );
  const controls = new Map<string, { id: string; ref: string; title: string }>();
  if (can(user, 'controls.read')) {
    for (const c of all<{ id: string; ref: string; title: string }>(
      `SELECT r.id, r.ref, r.title FROM records r WHERE r.module = 'controls' AND r.deleted_at IS NULL AND ${vis.sql}`,
      ...vis.params,
    ))
      controls.set(c.id, c);
  }
  // A link has no direction that can be relied on: either end may be the evidence.
  const proves = new Map<string, Set<string>>();
  for (const l of all<{ a_id: string; b_id: string }>("SELECT a_id, b_id FROM links WHERE relation = 'evidence_for'")) {
    for (const [e, c] of [
      [l.a_id, l.b_id],
      [l.b_id, l.a_id],
    ])
      if (controls.has(c)) proves.set(e, (proves.get(e) ?? new Set()).add(c));
  }
  const requirements = new Map<string, { id: string; code: string; key: string; name: string }[]>();
  if (can(user, 'frameworks.read') || can(user, 'frameworks.manage')) {
    for (const q of all<{ control_id: string; id: string; code: string; key: string; name: string }>(
      'SELECT rc.control_id, q.id, q.code, f.key, f.name FROM requirement_controls rc JOIN requirements q ON q.id = rc.requirement_id JOIN frameworks f ON f.id = q.framework_id ORDER BY f.position, q.position',
    )) {
      requirements.set(q.control_id, [...(requirements.get(q.control_id) ?? []), q]);
    }
  }
  const items: EvidenceUse[] = evidence
    .map((e) => {
      const data = parse<{ result?: string; collected_on?: string; valid_until?: string }>(e.data, {});
      const mine = [...(proves.get(e.id) ?? [])]
        .map((id) => controls.get(id)!)
        .sort((a, b) => a.ref.localeCompare(b.ref));
      const frameworks = new Map<string, { key: string; name: string; codes: Map<string, string> }>();
      for (const c of mine)
        for (const q of requirements.get(c.id) ?? []) {
          const f = frameworks.get(q.key) ?? { key: q.key, name: q.name, codes: new Map() };
          frameworks.set(q.key, f);
          f.codes.set(q.id, q.code);
        }
      return {
        id: e.id,
        ref: e.ref,
        title: e.title,
        status: e.status,
        result: data.result ?? null,
        collected_on: data.collected_on ?? null,
        valid_until: data.valid_until ?? null,
        controls: mine,
        frameworks: [...frameworks.values()].map((f) => ({
          key: f.key,
          name: f.name,
          requirements: [...f.codes.values()],
        })),
      };
    })
    .sort(
      (a, b) =>
        b.controls.length - a.controls.length ||
        b.frameworks.length - a.frameworks.length ||
        a.ref.localeCompare(b.ref),
    );
  return {
    total: items.length,
    reused: items.filter((i) => i.controls.length > 1).length,
    unlinked: items.filter((i) => i.controls.length === 0).length,
    items: items.slice(0, LIMIT),
  };
}
