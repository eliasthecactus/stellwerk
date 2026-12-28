import { all, one, parse } from '../db.js';
import type { Actor } from '../http.js';
import { audit } from './audit.js';
import { addDays, addMonths, today } from './assurance.js';
import { subscribe, type AppEvent } from './events.js';
import { createRecord, linkRecords } from './records.js';

/** The step from one due date to the next, per value of the task field "Repeats" (see modules.ts). */
const STEPS: Record<string, { days?: number; months?: number }> = {
  weekly: { days: 7 },
  monthly: { months: 1 },
  quarterly: { months: 3 },
  half_yearly: { months: 6 },
  yearly: { months: 12 },
};

/**
 * The due date after `from`. The rhythm follows the planned date, not the day the work was done, so a monthly task
 * stays on its day of the month. Dates that have already passed are skipped: a task closed late is not followed by
 * a pile of overdue ones.
 *
 * `anchor` is the due date the series started with. A series that began on the 31st has a February task on the
 * 28th; counted from that task, every later one would stay on the 28th. Counted from the anchor, March is the 31st
 * again. The anchor only holds while `from` is one of its dates: a due date somebody moved by hand starts a new rhythm.
 */
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v);
type Step = { days?: number; months?: number };
// Always counted from the first date, so the 31st does not drift to the 28th for good after a February.
const series = (step: Step, start: string, n: number) =>
  step.days ? addDays(start, step.days * n) : addMonths(start, step.months! * n);

/** The date the rhythm is counted from: the anchor while the planned date is one of its dates, else the planned date. */
export function rhythmStart(planned: string | null, recurrence: string, anchor?: string | null): string | null {
  const step = Object.hasOwn(STEPS, recurrence) ? STEPS[recurrence] : undefined;
  if (!step || !planned || !isDate(anchor) || anchor.slice(0, 10) >= planned) return planned;
  const first = anchor.slice(0, 10);
  for (let n = 1; n < 1000; n++) {
    const date = series(step, first, n);
    if (date === planned) return first;
    if (date > planned) break;
  }
  return planned;
}

export function nextDue(
  from: string | null,
  recurrence: string,
  asOf = today(),
  anchor?: string | null,
): string | null {
  const step = Object.hasOwn(STEPS, recurrence) ? STEPS[recurrence] : undefined;
  if (!step) return null;
  const planned = isDate(from) ? from.slice(0, 10) : null;
  const start = rhythmStart(planned, recurrence, anchor) ?? asOf;
  const floor = planned && planned > asOf ? planned : asOf;
  for (let n = 1; n < 1000; n++) {
    const date = series(step, start, n);
    if (date > floor) return date;
  }
  return null;
}

/** The due date the series of this task started with: handed on from task to task in the log of each follow-up. */
function anchorOf(taskId: string): string | null {
  const made = one<{ details: string; entity_id: string }>(
    `SELECT a.details, a.entity_id FROM audit_log a WHERE a.action = 'task.recurred' AND json_extract(a.details, '$.next') = ?
     AND a.entity_id IN (SELECT CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END FROM links l WHERE l.a_id = ? OR l.b_id = ?) LIMIT 1`,
    taskId,
    taskId,
    taskId,
    taskId,
  );
  if (!made) return null;
  const d = parse<{ anchor?: string }>(made.details, {});
  if (d.anchor) return d.anchor;
  // Follow-ups made before 0.26.1 did not note the anchor: the task before this one is the best that is known.
  const before = one<{ due: string | null }>(
    "SELECT json_extract(data, '$.due_date') AS due FROM records WHERE id = ?",
    made.entity_id,
  );
  return before?.due ?? null;
}

/**
 * A recurring task that is done is followed by the next one: same title, description, priority, owner, visibility
 * and links, with the next due date. A cancelled task ends its series. A task is followed only once, also when it
 * is reopened and closed again.
 */
function onEvent(e: AppEvent): void {
  if (e.type !== 'record.updated' || e.record.module !== 'tasks' || !e.changes.status || e.record.status !== 'done')
    return;
  const task = e.record;
  const recurrence = typeof task.data.recurrence === 'string' ? task.data.recurrence : '';
  const planned = typeof task.data.due_date === 'string' ? task.data.due_date : null;
  const anchor = anchorOf(task.id);
  const due = nextDue(planned, recurrence, today(), anchor);
  if (!due) return;
  if (one("SELECT 1 AS x FROM audit_log WHERE entity_id = ? AND action = 'task.recurred' LIMIT 1", task.id)) return;
  const name = e.actorId ? one<{ name: string }>('SELECT name FROM users WHERE id = ?', e.actorId)?.name : null;
  const actor: Actor = { id: e.actorId, label: name ?? 'Recurring tasks' };
  const next = createRecord(
    'tasks',
    {
      title: task.title,
      owner_id: task.owner_id,
      restricted_to: task.restricted_to,
      data: { ...task.data, due_date: due },
    },
    actor,
    { depth: e.depth + 1 },
  );
  // What the task was about (a control, a supplier) is what the next one is about. The two tasks are linked as well.
  for (const l of all<{ a_id: string; b_id: string; relation: string }>(
    'SELECT l.a_id, l.b_id, l.relation FROM links l JOIN records r ON r.id = CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END WHERE (l.a_id = ? OR l.b_id = ?) AND r.deleted_at IS NULL AND r.module != ?',
    task.id,
    task.id,
    task.id,
    'tasks',
  )) {
    if (l.a_id === task.id) linkRecords(next.id, l.b_id, l.relation, actor);
    else linkRecords(l.a_id, next.id, l.relation, actor);
  }
  linkRecords(next.id, task.id, 'related', actor);
  audit({
    actor,
    action: 'task.recurred',
    entityType: 'tasks',
    entityId: task.id,
    summary: `${task.ref} → ${next.ref}, ${due}`,
    details: { next: next.id, due, anchor: rhythmStart(planned?.slice(0, 10) ?? null, recurrence, anchor) ?? due },
  });
}

let ready = false;
export function initRecurrence(): void {
  if (!ready) {
    subscribe(onEvent);
    ready = true;
  }
}
