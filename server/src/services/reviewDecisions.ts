/**
 * Decisions of a management review. A decision is a task linked to the review, so it has an owner, a due date and
 * a status like any other work. The next review shows what is still open from the earlier ones: the status of
 * earlier actions is an input every management review needs.
 */
import { dayOf } from '../day.js';
import { all } from '../db.js';
import { badRequest, can, type Actor, type AuthUser } from '../http.js';
import { moduleMap } from '../modules.js';
import type { ReviewDecision, ReviewDecisions } from '../shared.js';
import { canSee, createRecord, getRecord, linkRecords, type Rec } from './records.js';

/** The day a review counts for: its start, or the day it was entered. */
const heldOn = (r: Pick<Rec, 'data' | 'created_at'>) =>
  typeof r.data.start_date === 'string' && r.data.start_date ? r.data.start_date.slice(0, 10) : dayOf(r.created_at);
export const isManagementReview = (r: Pick<Rec, 'module' | 'data'>) =>
  r.module === 'audits' && r.data.type === 'management_review';

function tasksOf(reviewId: string, user: AuthUser): Rec[] {
  if (!can(user, 'tasks.read')) return [];
  return all<{ id: string }>(
    "SELECT r.id FROM links l JOIN records r ON r.id = CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END WHERE (l.a_id = ? OR l.b_id = ?) AND r.module = 'tasks' AND r.deleted_at IS NULL ORDER BY r.created_at",
    reviewId,
    reviewId,
    reviewId,
  )
    .map((t) => getRecord(t.id))
    .filter((t) => canSee(user, t));
}

export function decisionsOf(review: Rec, user: AuthUser): ReviewDecisions {
  const closed = new Set(moduleMap.get('tasks')?.closedStatuses ?? []);
  const brief = (t: Rec, from?: Rec): ReviewDecision => ({
    id: t.id,
    ref: t.ref,
    title: t.title,
    status: t.status,
    open: !closed.has(t.status),
    owner: t.owner?.name ?? null,
    due_date: typeof t.data.due_date === 'string' ? t.data.due_date : null,
    ...(from ? { review: { id: from.id, ref: from.ref, title: from.title, date: heldOn(from) } } : {}),
  });
  const own = tasksOf(review.id, user);
  const mine = new Set(own.map((t) => t.id));
  const at = heldOn(review);
  const earlier = all<{ id: string }>(
    "SELECT id FROM records WHERE module = 'audits' AND deleted_at IS NULL AND json_extract(data, '$.type') = 'management_review' AND id != ?",
    review.id,
  )
    .map((r) => getRecord(r.id))
    .filter((r) => canSee(user, r) && (heldOn(r) < at || (heldOn(r) === at && r.created_at < review.created_at)))
    .sort((a, b) => heldOn(b).localeCompare(heldOn(a)) || b.created_at.localeCompare(a.created_at));
  const carried: ReviewDecision[] = [];
  const seen = new Set<string>();
  let previous: ReviewDecisions['previous'] = null;
  earlier.forEach((r, i) => {
    const tasks = tasksOf(r.id, user);
    if (i === 0)
      previous = {
        id: r.id,
        ref: r.ref,
        title: r.title,
        date: heldOn(r),
        decisions: tasks.length,
        open: tasks.filter((t) => !closed.has(t.status)).length,
      };
    // A decision that was taken up again in this review is listed with this review, not twice.
    for (const t of tasks)
      if (!closed.has(t.status) && !mine.has(t.id) && !seen.has(t.id)) {
        seen.add(t.id);
        carried.push(brief(t, r));
      }
  });
  return {
    decisions: own.map((t) => brief(t)),
    carried,
    previous,
    can: { add: can(user, 'tasks.create') && can(user, 'audits.update') },
  };
}

export type DecisionInput = { title?: unknown; description?: unknown; owner_id?: unknown; due_date?: unknown };

/** Records a decision as a task and links it to the review. The task takes the visibility of the review. */
export function addDecision(review: Rec, input: DecisionInput, actor: Actor): Rec {
  if (typeof input.title !== 'string' || !input.title.trim()) throw badRequest('title is required');
  const task = createRecord(
    'tasks',
    {
      title: input.title,
      owner_id: input.owner_id ?? null,
      restricted_to: review.restricted_to,
      data: {
        description: typeof input.description === 'string' ? input.description : null,
        due_date: input.due_date || null,
      },
    },
    actor,
  );
  linkRecords(task.id, review.id, 'related', actor);
  return task;
}
