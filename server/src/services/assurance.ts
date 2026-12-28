/**
 * Control testing. A control has a test plan (how, how often, when next); every test leaves a piece of evidence that
 * expires. From the evidence linked to a control this module derives whether the control is proven, and keeps that
 * answer on the control itself so lists, filters, exports and the dashboard can use it.
 */
import { all, one, parse, run } from '../db.js';
import { TEST_FREQUENCIES, isDate } from '../modules.js';
import { badRequest, systemActor, type Actor } from '../http.js';
import { subscribe, type AppEvent } from './events.js';
import { createRecord, getRecord, linkRecords, updateRecord, type Rec, type RecData } from './records.js';
import { insertRef, resolveRef, type RefInput } from './integrations.js';
import type { RecordRow } from '../rows.js';

export const today = () => new Date().toISOString().slice(0, 10);
export const addDays = (date: string, days: number) =>
  new Date(Date.parse(date + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);
export function addMonths(date: string, months: number): string {
  const d = new Date(date + 'T00:00:00Z');
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + months);
  if (d.getUTCDate() !== day) d.setUTCDate(0); // 31 January plus one month is the last day of February
  return d.toISOString().slice(0, 10);
}
const monthsOf = (frequency: unknown) => TEST_FREQUENCIES.find((f) => f[0] === frequency)?.[3] ?? null;

export type Assurance = 'proven' | 'stale' | 'failed' | 'missing' | 'not_required';
type EvidenceData = RecData & { collected_on?: string; valid_until?: string; result?: string };
type EvidenceRow = Pick<RecordRow, 'id' | 'ref' | 'title' | 'status' | 'data' | 'created_at'>;
type Row = Omit<EvidenceRow, 'data'> & { data: EvidenceData };
/** The fields of a control this module derives or plans with. */
type ControlData = RecData & {
  assurance?: Assurance;
  last_tested?: string | null;
  next_test?: string;
  test_frequency?: string;
};

/** Evidence records linked to a control, newest first. */
export function evidenceOf(controlId: string): Row[] {
  return all<EvidenceRow>(
    `SELECT r.id, r.ref, r.title, r.status, r.data, r.created_at FROM links l JOIN records r ON r.id = CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END
     WHERE (l.a_id = ? OR l.b_id = ?) AND l.relation = 'evidence_for' AND r.module = 'evidence' AND r.deleted_at IS NULL`,
    controlId,
    controlId,
    controlId,
  )
    .map((r) => ({ ...r, data: parse<EvidenceData>(r.data, {}) }))
    .sort(
      (a, b) =>
        String(b.data.collected_on ?? '').localeCompare(String(a.data.collected_on ?? '')) ||
        b.created_at.localeCompare(a.created_at),
    );
}

/** `at` is the day the answer is for. Reports pass a past day together with the evidence as it was then. */
export function assess(
  control: { status: string; data: RecData },
  evidence: Pick<Row, 'status' | 'data'>[],
  at = today(),
): { assurance: Assurance; last_tested: string | null } {
  if (control.status === 'not_applicable' || control.data.applicable === false)
    return { assurance: 'not_required', last_tested: null };
  const live = evidence.filter((e) => e.status !== 'withdrawn');
  if (!live.length) return { assurance: 'missing', last_tested: null };
  const last_tested = live[0].data.collected_on ?? null;
  if (live[0].data.result === 'fail') return { assurance: 'failed', last_tested };
  const t = at;
  const valid = live.some(
    (e) => e.data.result !== 'fail' && e.status === 'valid' && (!e.data.valid_until || e.data.valid_until >= t),
  );
  return { assurance: valid ? 'proven' : 'stale', last_tested };
}

/** Recomputes the derived fields of one control. Derived values are not audited: the evidence that caused them is. */
export function refreshControl(controlId: string): void {
  const row = one<{ id: string; status: string; data: string }>(
    "SELECT id, status, data FROM records WHERE id = ? AND module = 'controls' AND deleted_at IS NULL",
    controlId,
  );
  if (!row) return;
  const data = parse<ControlData>(row.data, {});
  const { assurance, last_tested } = assess({ status: row.status, data }, evidenceOf(row.id));
  const next: ControlData = { ...data, assurance, last_tested };
  const months = monthsOf(data.test_frequency);
  // A new test moves the next one out by one interval. A date somebody planned by hand stays until then.
  // After a failed test the control is tested again within 30 days, whatever the interval.
  // The same holds when the result changes without a new date: a second test on the same day, or a corrected result.
  const failedChanged = (assurance === 'failed') !== (data.assurance === 'failed');
  // A date that is none (saved before dates were checked) must not stop the start of the server.
  if (isDate(last_tested) && (last_tested !== data.last_tested || failedChanged)) {
    if (assurance === 'failed') next.next_test = addDays(last_tested, 30);
    else if (months) next.next_test = addMonths(last_tested, months);
  }
  if (next.assurance !== data.assurance || next.last_tested !== data.last_tested || next.next_test !== data.next_test) {
    run('UPDATE records SET data = ? WHERE id = ?', JSON.stringify(next), row.id);
  }
}

export function refreshAllControls(): void {
  for (const c of all<{ id: string }>("SELECT id FROM records WHERE module = 'controls' AND deleted_at IS NULL"))
    refreshControl(c.id);
}

function controlsOfEvidence(evidenceId: string): string[] {
  return all<{ id: string }>(
    `SELECT r.id FROM links l JOIN records r ON r.id = CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END
     WHERE (l.a_id = ? OR l.b_id = ?) AND l.relation = 'evidence_for' AND r.module = 'controls'`,
    evidenceId,
    evidenceId,
    evidenceId,
  ).map((r) => r.id);
}

function onEvent(e: AppEvent): void {
  if (e.type === 'link.changed') {
    if (e.relation !== 'evidence_for') return;
    for (const r of [e.a, e.b]) if (r.module === 'controls') refreshControl(r.id);
  } else if (e.type !== 'form.submitted') {
    if (e.record.module === 'controls' && e.type !== 'record.deleted') refreshControl(e.record.id);
    if (e.record.module === 'evidence') for (const id of controlsOfEvidence(e.record.id)) refreshControl(id);
  }
}

let ready = false;
export function initAssurance(): void {
  if (!ready) {
    subscribe(onEvent);
    ready = true;
  }
  refreshAllControls();
}

/** Evidence whose validity has run out is marked as expired, which in turn makes its control stale. */
export function expireEvidence(): number {
  const rows = all<{ id: string }>(
    "SELECT id FROM records WHERE module = 'evidence' AND deleted_at IS NULL AND status = 'valid' AND json_extract(data, '$.valid_until') < ?",
    today(),
  );
  for (const r of rows) updateRecord(r.id, { status: 'expired' }, systemActor);
  return rows.length;
}

/**
 * Two weeks before a test is due, the owner of the control gets a task. One task per planned date.
 * This lives here and not in a workflow, because an implemented control counts as closed and workflows skip those.
 */
export function testReminders(): number {
  const limit = addDays(today(), 14);
  let created = 0;
  for (const c of all<{ id: string }>(
    `SELECT id FROM records WHERE module = 'controls' AND deleted_at IS NULL AND owner_id IS NOT NULL AND json_extract(data, '$.next_test') <= ?
     AND COALESCE(json_extract(data, '$.assurance'), '') != 'not_required' AND COALESCE(json_extract(data, '$.test_reminded'), '') != json_extract(data, '$.next_test')`,
    limit,
  )) {
    const control = getRecord<{ control_id?: string }>(c.id);
    const task = createRecord(
      'tasks',
      {
        title:
          `Test control ${control.data.control_id ?? control.ref}: ${control.title.replace(control.data.control_id ?? '', '').trim()}`.slice(
            0,
            300,
          ),
        owner_id: control.owner_id,
        data: {
          due_date: control.data.next_test,
          priority: 'medium',
          description: `The test of ${control.ref} is due on ${control.data.next_test}. Open the control, carry out the test as described there and record the result as evidence.`,
        },
      },
      systemActor,
      { depth: 99 },
    );
    linkRecords(task.id, control.id, 'related', systemActor);
    run(
      "UPDATE records SET data = json_set(data, '$.test_reminded', json_extract(data, '$.next_test')) WHERE id = ?",
      control.id,
    );
    created++;
  }
  return created;
}

export type EvidenceInput = {
  title?: unknown;
  result?: unknown;
  method?: unknown;
  collected_on?: unknown;
  valid_until?: unknown;
  description?: unknown;
};

/** Records the result of a control test as evidence and links it to the control. */
export function recordEvidence(controlId: string, input: EvidenceInput, actor: Actor): Rec {
  const control = getRecord<{ control_id?: string }>(controlId, 'controls');
  const collected = typeof input.collected_on === 'string' && input.collected_on ? input.collected_on : today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(collected)) throw badRequest('collected_on must be a date (YYYY-MM-DD)');
  if (collected > today()) throw badRequest('collected_on cannot be in the future');
  const validUntil =
    typeof input.valid_until === 'string' && input.valid_until
      ? input.valid_until
      : addMonths(collected, monthsOf(control.data.test_frequency) ?? 12);
  const name = control.data.control_id
    ? `${control.data.control_id} ${control.title.replace(control.data.control_id, '').trim()}`
    : control.title;
  const title =
    typeof input.title === 'string' && input.title.trim() ? input.title.trim() : `${name}: ${collected}`.slice(0, 300);
  const rec = createRecord(
    'evidence',
    {
      title,
      status: validUntil < today() ? 'expired' : 'valid',
      owner_id: actor.id,
      data: {
        result: input.result,
        method: input.method ?? 'test',
        collected_on: collected,
        valid_until: validUntil,
        description: input.description ?? null,
      },
    },
    actor,
  );
  linkRecords(rec.id, control.id, 'evidence_for', actor);
  refreshControl(control.id);
  return rec;
}

/**
 * The same, with a document that proves it: a d.3 document (or a TOPdesk object) is looked up first and referenced
 * on the new evidence. Without a date the evidence counts from the day the document was last changed, so an old
 * document does not pass for a fresh test.
 */
export async function recordEvidenceWith(
  controlId: string,
  input: EvidenceInput & { reference?: unknown },
  actor: Actor,
): Promise<Rec> {
  getRecord(controlId, 'controls');
  const item =
    input.reference && typeof input.reference === 'object' ? await resolveRef(input.reference as RefInput) : null;
  const values = { ...input };
  const changed = item?.meta.modified?.slice(0, 10);
  if (item && !values.collected_on && isDate(changed) && changed <= today()) values.collected_on = changed;
  const rec = recordEvidence(controlId, values, actor);
  if (item) insertRef(rec.id, item, actor);
  return rec;
}

type ControlBrief = Pick<RecordRow, 'id' | 'module' | 'ref' | 'title' | 'status' | 'owner_id'> & {
  assurance: Assurance | null;
  next_test: string | null;
  last_tested: string | null;
};

/** Figures for the dashboard: how well the applicable controls are proven and what needs attention next. */
export function assuranceSummary() {
  const soon = addDays(today(), 30);
  const counts: Record<Assurance, number> = { proven: 0, stale: 0, failed: 0, missing: 0, not_required: 0 };
  for (const r of all<{ a: string | null; n: number }>(
    "SELECT json_extract(data, '$.assurance') AS a, COUNT(*) AS n FROM records WHERE module = 'controls' AND deleted_at IS NULL GROUP BY a",
  )) {
    counts[(r.a ?? 'missing') as Assurance] = (counts[(r.a ?? 'missing') as Assurance] ?? 0) + r.n;
  }
  const brief =
    "id, module, ref, title, status, owner_id, json_extract(data, '$.assurance') AS assurance, json_extract(data, '$.next_test') AS next_test, json_extract(data, '$.last_tested') AS last_tested";
  return {
    counts,
    applicable: counts.proven + counts.stale + counts.failed + counts.missing,
    testsDue: all<ControlBrief & { next_test: string }>(
      `SELECT ${brief} FROM records WHERE module = 'controls' AND deleted_at IS NULL AND COALESCE(json_extract(data, '$.assurance'), '') != 'not_required' AND json_extract(data, '$.next_test') <= ? ORDER BY next_test LIMIT 50`,
      soon,
    ).map((r) => ({ ...r, overdue: r.next_test < today() })),
    attention: all<ControlBrief>(
      `SELECT ${brief} FROM records WHERE module = 'controls' AND deleted_at IS NULL AND json_extract(data, '$.assurance') IN ('failed', 'stale') ORDER BY assurance, ref LIMIT 50`,
    ),
    expiring: all(
      "SELECT id, module, ref, title, status, json_extract(data, '$.valid_until') AS valid_until FROM records WHERE module = 'evidence' AND deleted_at IS NULL AND status = 'valid' AND json_extract(data, '$.valid_until') <= ? ORDER BY valid_until LIMIT 50",
      soon,
    ),
  };
}
