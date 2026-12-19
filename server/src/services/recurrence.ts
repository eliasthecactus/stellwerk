import { all, one } from '../db.js';
import type { Actor } from '../http.js';
import { audit } from './audit.js';
import { addDays, addMonths, today } from './assurance.js';
import { subscribe, type AppEvent } from './events.js';
import { createRecord, linkRecords } from './records.js';

/** The step from one due date to the next, per value of the task field "Repeats" (see modules.ts). */
const STEPS: Record<string, { days?: number; months?: number }> = {
  weekly: { days: 7 }, monthly: { months: 1 }, quarterly: { months: 3 }, half_yearly: { months: 6 }, yearly: { months: 12 },
};

/**
 * The due date after `from`. The rhythm follows the planned date, not the day the work was done, so a monthly task
 * stays on its day of the month. Dates that have already passed are skipped: a task closed late is not followed by
 * a pile of overdue ones.
 */
export function nextDue(from: string | null, recurrence: string, asOf = today()): string | null {
  const step = Object.hasOwn(STEPS, recurrence) ? STEPS[recurrence] : undefined;
  if (!step) return null;
  const start = from && /^\d{4}-\d{2}-\d{2}/.test(from) ? from.slice(0, 10) : asOf;
  for (let n = 1; n < 1000; n++) {
    // Always counted from the first date, so the 31st does not drift to the 28th for good after a February.
    const date = step.days ? addDays(start, step.days * n) : addMonths(start, step.months! * n);
    if (date > asOf) return date;
  }
  return null;
}

/**
 * A recurring task that is done is followed by the next one: same title, description, priority, owner, visibility
 * and links, with the next due date. A cancelled task ends its series. A task is followed only once, also when it
 * is reopened and closed again.
 */
function onEvent(e: AppEvent): void {
  if (e.type !== 'record.updated' || e.record.module !== 'tasks' || !e.changes.status || e.record.status !== 'done') return;
  const task = e.record;
  const recurrence = typeof task.data.recurrence === 'string' ? task.data.recurrence : '';
  const due = nextDue(typeof task.data.due_date === 'string' ? task.data.due_date : null, recurrence);
  if (!due) return;
  if (one("SELECT 1 AS x FROM audit_log WHERE entity_id = ? AND action = 'task.recurred' LIMIT 1", task.id)) return;
  const name = e.actorId ? one<{ name: string }>('SELECT name FROM users WHERE id = ?', e.actorId)?.name : null;
  const actor: Actor = { id: e.actorId, label: name ?? 'Recurring tasks' };
  const next = createRecord('tasks', {
    title: task.title, owner_id: task.owner_id, restricted_to: task.restricted_to,
    data: { ...task.data, due_date: due },
  }, actor, { depth: e.depth + 1 });
  // What the task was about (a control, a supplier) is what the next one is about. The two tasks are linked as well.
  for (const l of all<{ a_id: string; b_id: string; relation: string }>(
    'SELECT l.a_id, l.b_id, l.relation FROM links l JOIN records r ON r.id = CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END WHERE (l.a_id = ? OR l.b_id = ?) AND r.deleted_at IS NULL AND r.module != ?',
    task.id, task.id, task.id, 'tasks')) {
    if (l.a_id === task.id) linkRecords(next.id, l.b_id, l.relation, actor); else linkRecords(l.a_id, next.id, l.relation, actor);
  }
  linkRecords(next.id, task.id, 'related', actor);
  audit({ actor, action: 'task.recurred', entityType: 'tasks', entityId: task.id, summary: `${task.ref} → ${next.ref}, ${due}`, details: { next: next.id, due } });
}

let ready = false;
export function initRecurrence(): void {
  if (!ready) { subscribe(onEvent); ready = true; }
}
