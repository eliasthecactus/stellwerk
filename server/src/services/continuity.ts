/**
 * Business continuity: whether the recovery objectives of each process (BIA) are proven by an exercise of an approved
 * plan that covers it, when each plan is next to be exercised, tasks for exercises that are due, and evidence for the
 * controls of a plan once an exercise is held (ISO/IEC 27001 A.5.29, A.5.30, A.8.13).
 *
 * The results go to computed fields: recovery_proven and the achieved figures on BIAs, last_exercised and
 * next_exercise on plans. They are computed again after each change that can move them and once a day, because
 * "outdated" depends on the date.
 */
import { addDays, addMonths, dayOf, today } from '../day.js';
import { all, run, tx } from '../db.js';
import { systemActor } from '../http.js';
import { recordEvidence } from './assurance.js';
import { subscribe, type AppEvent } from './events.js';
import { createRecord, getRecord, linkRecords, mayRead, type RecData, type Viewer } from './records.js';
import type { RecordRow } from '../rows.js';
import type { ReadinessSummary, RecoveryVerdict } from '../shared.js';

type Row = {
  id: string;
  module: string;
  ref: string;
  title: string;
  status: string;
  owner_id: string | null;
  data: RecData;
};
export type Verdict = RecoveryVerdict;

const MONTHS: Record<string, number> = { half_yearly: 6, yearly: 12, two_years: 24 };
export const monthsOfPlan = (p: { data: RecData }) => MONTHS[String(p.data.exercise_frequency)] ?? 12;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** The day an exercise was held. Without a date the day it was recorded counts. */
const heldOn = (x: Row & { created_at?: string }) =>
  typeof x.data.held_on === 'string' ? x.data.held_on : dayOf(x.created_at ?? '');

function load() {
  const rows = all<Pick<RecordRow, 'id' | 'module' | 'ref' | 'title' | 'status' | 'owner_id' | 'data' | 'created_at'>>(
    `SELECT id, module, ref, title, status, owner_id, data, created_at FROM records WHERE deleted_at IS NULL AND module IN ('bia', 'bc_plans', 'bc_exercises')`,
  ).map((r) => ({ ...r, data: JSON.parse(r.data || '{}') }) as Row & { created_at: string });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const pairs = (relation: string, from: string, to: string) => {
    const out = new Map<string, string[]>();
    for (const l of all<{ a_id: string; b_id: string }>('SELECT a_id, b_id FROM links WHERE relation = ?', relation)) {
      const a = byId.get(l.a_id),
        b = byId.get(l.b_id);
      if (!a || !b) continue;
      // Either way round: the plan covers the process, the exercise tests the plan.
      const [x, y] =
        a.module === from && b.module === to ? [a, b] : b.module === from && a.module === to ? [b, a] : [null, null];
      if (!x || !y) continue;
      if (!out.has(y.id)) out.set(y.id, []);
      out.get(y.id)!.push(x.id);
    }
    return out;
  };
  // A plan in force: approved, or in revision while its published version still applies. Then the figures of that version count.
  const inForce = new Map(
    rows.filter((r) => r.module === 'bc_plans' && r.status === 'approved').map((r) => [r.id, r.data]),
  );
  for (const v of all<{ record_id: string; data: string }>(
    "SELECT record_id, data FROM document_versions WHERE module = 'bc_plans' AND state = 'current'",
  )) {
    const plan = byId.get(v.record_id);
    if (plan && !inForce.has(plan.id) && plan.status !== 'retired') inForce.set(plan.id, JSON.parse(v.data || '{}'));
  }
  return {
    rows,
    byId,
    inForce,
    plansOf: pairs('covers', 'bc_plans', 'bia'),
    exercisesOf: pairs('tests', 'bc_exercises', 'bc_plans'),
  };
}

type Data = ReturnType<typeof load>;
/** The fields of a plan as they apply: of the version in force, else of the working copy. */
const applying = (d: Data, plan: Row) => ({ data: d.inForce.get(plan.id) ?? plan.data });

/** The held exercises of a plan, the newest first. */
function heldOf(d: Data, planId: string) {
  return (d.exercisesOf.get(planId) ?? [])
    .map((id) => d.byId.get(id)!)
    .filter((x) => x.status === 'held')
    .sort((a, b) => heldOn(b).localeCompare(heldOn(a)));
}

/** What the plan page and the BIA card explain: the verdict and the facts it rests on. */
export function readiness(d: Data, bia: Row, day = today()) {
  const plans = (d.plansOf.get(bia.id) ?? []).map((id) => d.byId.get(id)!).filter((p) => p.status !== 'retired');
  const approved = plans.filter((p) => d.inForce.has(p.id));
  const rto = num(bia.data.rto_hours),
    rpo = num(bia.data.rpo_hours);
  // The newest held exercise of any approved plan that measured the recovery time.
  let last: { ex: Row; plan: Row } | null = null;
  for (const p of approved)
    for (const ex of heldOf(d, p.id)) {
      if (num(ex.data.achieved_rto_hours) === null) continue;
      if (!last || heldOn(ex) > heldOn(last.ex)) last = { ex, plan: p };
    }
  let verdict: Verdict;
  if (!approved.length) verdict = 'no_plan';
  else if (!last) verdict = 'untested';
  else {
    const a = num(last.ex.data.achieved_rto_hours)!,
      p = num(last.ex.data.achieved_rpo_hours);
    const met =
      last.ex.data.result !== 'failed' && (rto === null || a <= rto) && (rpo === null || p === null || p <= rpo);
    verdict = !met
      ? 'not_met'
      : addMonths(heldOn(last.ex), monthsOfPlan(applying(d, last.plan))) < day
        ? 'outdated'
        : 'proven';
  }
  const designed = (p: Row) => {
    const x = applying(d, p).data;
    return { rto: num(x.achievable_rto_hours), rpo: num(x.achievable_rpo_hours) };
  };
  const short = approved.filter((p) => {
    const x = designed(p);
    return (rto !== null && x.rto !== null && x.rto > rto) || (rpo !== null && x.rpo !== null && x.rpo > rpo);
  });
  return {
    verdict,
    target: { rto, rpo },
    plans: plans.map((p) => ({
      id: p.id,
      ref: p.ref,
      title: p.title,
      status: p.status,
      inForce: d.inForce.has(p.id),
      designedRto: designed(p).rto,
      designedRpo: designed(p).rpo,
      lastExercised: p.data.last_exercised ?? null,
    })),
    short: short.map((p) => p.ref),
    last: last
      ? {
          id: last.ex.id,
          ref: last.ex.ref,
          title: last.ex.title,
          plan: last.plan.ref,
          heldOn: heldOn(last.ex),
          kind: last.ex.data.kind ?? null,
          result: last.ex.data.result ?? null,
          rto: num(last.ex.data.achieved_rto_hours),
          rpo: num(last.ex.data.achieved_rpo_hours),
        }
      : null,
  };
}

/** When a plan was last exercised and when it is next: the earlier of a planned exercise and the last one plus the frequency. */
function planDates(d: Data, plan: Row) {
  const held = heldOf(d, plan.id);
  const last = held[0] ? heldOn(held[0]) : null;
  const planned =
    (d.exercisesOf.get(plan.id) ?? [])
      .map((id) => d.byId.get(id)!)
      .filter((x) => x.status === 'planned' && typeof x.data.planned_for === 'string')
      .map((x) => x.data.planned_for as string)
      .sort()[0] ?? null;
  const due = last ? addMonths(last, monthsOfPlan(applying(d, plan))) : null;
  const next = [planned, due].filter((x): x is string => !!x).sort()[0] ?? null;
  return { last_exercised: last, next_exercise: plan.status === 'retired' ? null : next };
}

/** Computes verdicts and exercise dates again and stores what changed. Returns the number of records changed. */
export function recomputeContinuity(): number {
  const d = load();
  let changed = 0;
  tx(() => {
    for (const r of d.rows) {
      let patch: Record<string, unknown>;
      if (r.module === 'bia') {
        const x = readiness(d, r);
        patch =
          r.status === 'retired'
            ? {
                recovery_proven: null,
                recovery_tested_on: null,
                recovery_achieved_rto: null,
                recovery_achieved_rpo: null,
              }
            : {
                recovery_proven: x.verdict,
                recovery_tested_on: x.last?.heldOn ?? null,
                recovery_achieved_rto: x.last?.rto ?? null,
                recovery_achieved_rpo: x.last?.rpo ?? null,
              };
      } else if (r.module === 'bc_plans') patch = planDates(d, r);
      else continue;
      if (Object.entries(patch).every(([k, v]) => (r.data[k] ?? null) === v)) continue;
      run('UPDATE records SET data = ? WHERE id = ?', JSON.stringify({ ...r.data, ...patch }), r.id);
      changed++;
    }
  });
  return changed;
}

/** For the BIA card: the verdict for everybody who may read the process, the plans and the exercise only as far as this person may read them. */
export function readinessOf(biaId: string, viewer: Viewer) {
  const d = load();
  const bia = d.byId.get(biaId);
  if (!bia || bia.module !== 'bia') return null;
  const x = readiness(d, bia);
  const sees = (ref: string) => mayRead(viewer, ref);
  return {
    ...x,
    plans: x.plans.filter((p) => sees(p.id)),
    short: x.short.filter(sees),
    last: x.last && sees(x.last.id) && sees(x.last.plan) ? x.last : null,
  };
}

/** For the gap check: plans designed too slowly for a process they cover, plans with a held exercise, processes covered by an approved plan. */
export function continuityIndex() {
  const d = load();
  const short = new Map<string, string[]>();
  for (const bia of d.rows.filter((r) => r.module === 'bia' && r.status !== 'retired')) {
    for (const ref of readiness(d, bia).short) {
      const plan = d.rows.find((p) => p.ref === ref)!;
      if (!short.has(plan.id)) short.set(plan.id, []);
      short.get(plan.id)!.push(bia.ref);
    }
  }
  const exercised = new Set(d.rows.filter((r) => r.module === 'bc_plans' && heldOf(d, r.id).length).map((r) => r.id));
  return { short, exercised, inForce: new Set(d.inForce.keys()) };
}

/** For the AI overview and the dashboard: processes of high or critical criticality by verdict. */
export function readinessSummary(): ReadinessSummary {
  const rows = all<{
    v: string | null;
    n: number;
  }>(`SELECT json_extract(data, '$.recovery_proven') AS v, COUNT(*) AS n FROM records
    WHERE module = 'bia' AND deleted_at IS NULL AND status != 'retired' AND json_extract(data, '$.criticality') IN ('high', 'critical') GROUP BY v`);
  // A verdict the checks do not know would be counted under its own name, as before: the type names the five they do.
  const by: Record<RecoveryVerdict, number> & Record<string, number> = {
    proven: 0,
    not_met: 0,
    outdated: 0,
    untested: 0,
    no_plan: 0,
  };
  for (const r of rows) by[r.v ?? 'no_plan'] = (by[r.v ?? 'no_plan'] ?? 0) + r.n;
  return { critical: rows.reduce((s, r) => s + r.n, 0), ...by };
}

/** 30 days before a plan is next to be exercised its owner gets a task. One task per date. */
export function exerciseReminders(): number {
  const limit = addDays(today(), 30);
  let created = 0;
  for (const p of all<{ id: string }>(
    `SELECT id FROM records WHERE module = 'bc_plans' AND deleted_at IS NULL AND owner_id IS NOT NULL
    AND (status = 'approved' OR (status != 'retired' AND EXISTS (SELECT 1 FROM document_versions v WHERE v.record_id = records.id AND v.state = 'current')))
    AND json_extract(data, '$.next_exercise') <= ? AND COALESCE(json_extract(data, '$.exercise_reminded'), '') != json_extract(data, '$.next_exercise')`,
    limit,
  )) {
    const plan = getRecord(p.id);
    const task = createRecord(
      'tasks',
      {
        title: `Exercise of ${plan.ref} due: ${plan.title}`.slice(0, 300),
        owner_id: plan.owner_id,
        data: {
          due_date: plan.data.next_exercise,
          priority: 'medium',
          description: `The plan ${plan.ref} is to be exercised by ${plan.data.next_exercise}. Plan the exercise on the plan's card "Exercises", hold it and record the result there.`,
        },
      },
      systemActor,
      { depth: 99 },
    );
    linkRecords(task.id, plan.id, 'related', systemActor);
    run(
      "UPDATE records SET data = json_set(data, '$.exercise_reminded', json_extract(data, '$.next_exercise')) WHERE id = ?",
      plan.id,
    );
    created++;
  }
  return created;
}

const RESULT: Record<string, string> = { passed: 'pass', partly: 'partial', failed: 'fail' };

/**
 * A held exercise with a result is evidence for the controls linked to the plans it tests: passed, passed with
 * findings or failed, valid for the exercise frequency of the plan. Once per exercise and control.
 */
export function exerciseEvidence(exerciseId: string): number {
  const ex = all<{ id: string }>(
    "SELECT id FROM records WHERE id = ? AND module = 'bc_exercises' AND deleted_at IS NULL AND status = 'held'",
    exerciseId,
  )[0];
  if (!ex) return 0;
  const rec = getRecord(exerciseId);
  const result = RESULT[String(rec.data.result)];
  if (!result) return 0;
  const held = typeof rec.data.held_on === 'string' ? rec.data.held_on : today();
  const linked = (id: string, module: string, relation?: string) =>
    all<{ id: string }>(
      `SELECT r.id FROM links l JOIN records r ON r.id = CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END
     WHERE (l.a_id = ? OR l.b_id = ?) AND r.module = ? AND r.deleted_at IS NULL ${relation ? 'AND l.relation = ?' : ''}`,
      id,
      id,
      id,
      module,
      ...(relation ? [relation] : []),
    ).map((r) => r.id);
  const done = new Set(linked(rec.id, 'evidence', 'related').flatMap((e) => linked(e, 'controls', 'evidence_for')));
  let n = 0;
  for (const planId of linked(rec.id, 'bc_plans', 'tests')) {
    const plan = getRecord(planId);
    for (const controlId of linked(planId, 'controls')) {
      if (done.has(controlId)) continue;
      const figures = [
        rec.data.achieved_rto_hours != null ? `recovery after ${rec.data.achieved_rto_hours} h` : '',
        rec.data.achieved_rpo_hours != null ? `data loss ${rec.data.achieved_rpo_hours} h` : '',
      ]
        .filter(Boolean)
        .join(', ');
      const evidence = recordEvidence(
        controlId,
        {
          title: `${rec.ref} exercise of ${plan.ref}: ${rec.title}`.slice(0, 300),
          result,
          method: 'test',
          collected_on: held,
          valid_until: addMonths(held, monthsOfPlan(plan)),
          description: `${rec.data.kind ?? 'Exercise'} of ${plan.ref} ${plan.title}, held on ${held}${figures ? `: ${figures}` : ''}.${rec.data.lessons ? `\n\nLessons: ${rec.data.lessons}` : ''}`,
        },
        systemActor,
      );
      linkRecords(evidence.id, rec.id, 'related', systemActor);
      done.add(controlId);
      n++;
    }
  }
  return n;
}

let scheduled: Promise<void> | null = null;
function schedule(): Promise<void> {
  if (!scheduled)
    scheduled = Promise.resolve().then(() => {
      scheduled = null;
      recomputeContinuity();
    });
  return scheduled;
}

const WATCHED = ['bia', 'bc_plans', 'bc_exercises'];
function onEvent(e: AppEvent): void | Promise<void> {
  if (e.type === 'link.changed') {
    if (e.relation !== 'covers' && e.relation !== 'tests') return;
    const ex = [e.a, e.b].find((r) => r.module === 'bc_exercises');
    if (ex && e.relation === 'tests') exerciseEvidence(ex.id);
    return schedule();
  }
  if (
    (e.type === 'record.created' || e.type === 'record.updated' || e.type === 'record.deleted') &&
    WATCHED.includes(e.record.module)
  ) {
    if (e.type !== 'record.deleted' && e.record.module === 'bc_exercises') exerciseEvidence(e.record.id);
    return schedule();
  }
}

let ready = false;
export function initContinuity(): void {
  if (!ready) {
    subscribe(onEvent);
    ready = true;
  }
  recomputeContinuity();
}

/** Once a day is enough: "outdated" moves with the date. Called by the scheduler. */
export function continuityHousekeeping(): void {
  recomputeContinuity();
  exerciseReminders();
}
