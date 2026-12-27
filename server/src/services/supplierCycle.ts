/**
 * Supplier reassessment cycle. A supplier with a cycle is reassessed when its review date comes up: a task goes to
 * its owner, and the questionnaire last used for it can be sent again. When the task is done, the assessment is
 * dated and the review date moves on by the cycle. A person judges the answers; the dates follow the task.
 */
import { all, one, parse, tx } from '../db.js';
import type { Actor } from '../http.js';
import { audit } from './audit.js';
import { addDays, addMonths, today } from './assurance.js';
import { subscribe, type AppEvent } from './events.js';
import { createFormRequest } from './forms.js';
import { createRecord, getRecord, linkRecords, updateRecord } from './records.js';

/** Months per value of the supplier field "Reassessment" (see modules.ts). */
const MONTHS: Record<string, number> = { half_yearly: 6, yearly: 12, two_years: 24, three_years: 36 };
/** A reassessment starts this many days before the review date, so the answers are there in time. */
export const LEAD_DAYS = 30;
const SYSTEM: Actor = { id: null, label: 'Supplier reassessment' };

/** The review date after `from`. It follows the planned date, and dates that have passed are skipped. */
export function nextReview(from: string | null, cycle: string, asOf = today()): string | null {
  const months = Object.hasOwn(MONTHS, cycle) ? MONTHS[cycle] : 0;
  if (!months) return null;
  const start = from && /^\d{4}-\d{2}-\d{2}/.test(from) ? from.slice(0, 10) : asOf;
  for (let n = 1; n < 200; n++) {
    const date = addMonths(start, months * n);
    if (date > asOf) return date;
  }
  return null;
}

type Started = { for?: string; task?: string };
const lastStart = (supplierId: string) =>
  parse<Started>(
    one<{ details: string }>(
      "SELECT details FROM audit_log WHERE entity_id = ? AND action = 'supplier.reassessment_started' ORDER BY seq DESC LIMIT 1",
      supplierId,
    )?.details ?? '',
    {},
  );

/** Sends the form last used for this supplier again, when the supplier asks for it. Says in one sentence what happened. */
function sendQuestionnaire(
  supplier: ReturnType<typeof getRecord>,
  due: string,
): { note: string; request: string | null } {
  if (supplier.data.reassessment_send !== true)
    return {
      note: 'Send the questionnaire from the supplier with "Send form", or assess it another way.',
      request: null,
    };
  if (!supplier.data.contact_email)
    return { note: 'No questionnaire was sent: the supplier has no contact email.', request: null };
  const form = one<{ id: string; name: string }>(
    'SELECT f.id, f.name FROM form_requests fr JOIN forms f ON f.id = fr.form_id WHERE fr.record_id = ? AND f.active = 1 ORDER BY fr.created_at DESC LIMIT 1',
    supplier.id,
  );
  if (!form)
    return {
      note: 'No questionnaire was sent: no form has been sent to this supplier before, so there is none to repeat.',
      request: null,
    };
  try {
    const request = createFormRequest({ formId: form.id, recordId: supplier.id, dueDate: due }, SYSTEM);
    return {
      note: `The form "${form.name}" was sent to ${supplier.data.contact_email}, to be answered by ${due}. The answers appear on the supplier.`,
      request: request.id,
    };
  } catch (err) {
    return { note: `The questionnaire could not be sent: ${(err as Error).message}`, request: null };
  }
}

/** Starts the reassessment of every supplier whose review date is within the lead time. Once per review date. */
export function startReassessments(asOf = today()): number {
  const due = all<{ id: string }>(
    `SELECT id FROM records WHERE module = 'suppliers' AND deleted_at IS NULL AND status != 'offboarded'
     AND json_extract(data, '$.reassessment') IN (${Object.keys(MONTHS)
       .map(() => '?')
       .join(',')}) AND json_extract(data, '$.review_date') <= ?`,
    ...Object.keys(MONTHS),
    addDays(asOf, LEAD_DAYS),
  );
  let started = 0;
  for (const { id } of due) {
    const supplier = getRecord(id);
    const reviewDate = String(supplier.data.review_date).slice(0, 10);
    if (lastStart(id).for === reviewDate) continue;
    // An answer needs time: a review date that is close or past still leaves two weeks.
    const answerBy = reviewDate > addDays(asOf, 14) ? reviewDate : addDays(asOf, 14);
    // All or nothing: when the task cannot be created, the questionnaire and its email are taken back too, so the
    // next run does not send them again. One supplier that fails does not hold up the others.
    try {
      tx(() => start(supplier, reviewDate, answerBy));
      started++;
    } catch (err) {
      console.error(`Supplier reassessment of ${supplier.ref} could not be started: ${(err as Error).message}`);
    }
  }
  return started;
}

function start(supplier: ReturnType<typeof getRecord>, reviewDate: string, answerBy: string): void {
  const sent = sendQuestionnaire(supplier, answerBy);
  const task = createRecord(
    'tasks',
    {
      title: `Reassess supplier: ${supplier.title}`.slice(0, 300),
      owner_id: supplier.owner_id,
      restricted_to: supplier.restricted_to,
      data: {
        description: `The review of ${supplier.ref} is due on ${reviewDate}.\n\n${sent.note}\n\nUpdate criticality, data access and certifications on the supplier. When this task is done, the supplier's last assessment is dated today and its next review moves on by its cycle.`,
        due_date: reviewDate,
        priority: supplier.data.criticality === 'critical' || supplier.data.criticality === 'high' ? 'high' : 'medium',
      },
    },
    SYSTEM,
  );
  linkRecords(task.id, supplier.id, 'related', SYSTEM);
  audit({
    actor: SYSTEM,
    action: 'supplier.reassessment_started',
    entityType: 'suppliers',
    entityId: supplier.id,
    summary: `${supplier.ref}: review due ${reviewDate}, ${task.ref}`,
    details: { for: reviewDate, task: task.id, request: sent.request },
  });
}

/** The reassessment task is done: the assessment is dated and the next review is set. Once per task. */
function onEvent(e: AppEvent): void {
  if (e.type !== 'record.updated' || e.record.module !== 'tasks' || !e.changes.status || e.record.status !== 'done')
    return;
  const task = e.record;
  const suppliers = all<{ id: string }>(
    "SELECT r.id FROM links l JOIN records r ON r.id = CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END WHERE (l.a_id = ? OR l.b_id = ?) AND r.module = 'suppliers' AND r.deleted_at IS NULL",
    task.id,
    task.id,
    task.id,
  );
  for (const { id } of suppliers) {
    const start = lastStart(id);
    if (start.task !== task.id) continue;
    if (
      one(
        "SELECT 1 AS x FROM audit_log WHERE entity_id = ? AND action = 'supplier.reassessed' AND json_extract(details, '$.task') = ? LIMIT 1",
        id,
        task.id,
      )
    )
      continue;
    const supplier = getRecord(id);
    const name = e.actorId ? one<{ name: string }>('SELECT name FROM users WHERE id = ?', e.actorId)?.name : null;
    const actor: Actor = { id: e.actorId, label: name ?? SYSTEM.label };
    const next = nextReview(start.for ?? null, String(supplier.data.reassessment ?? ''));
    updateRecord(id, { data: { last_assessment: today(), ...(next ? { review_date: next } : {}) } }, actor, {
      depth: e.depth + 1,
    });
    audit({
      actor,
      action: 'supplier.reassessed',
      entityType: 'suppliers',
      entityId: id,
      summary: `${supplier.ref}: assessed with ${task.ref}${next ? `, next review ${next}` : ''}`,
      details: { task: task.id, next },
    });
  }
}

let ready = false;
export function initSupplierCycle(): void {
  if (!ready) {
    subscribe(onEvent);
    ready = true;
  }
}
