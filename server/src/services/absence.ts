/**
 * Deputies and absence. A person names a deputy and the days they are away. During those days the deputy decides
 * the approvals addressed to that person and gets their reminders. Nothing is reassigned: the records and approvals
 * stay with their owner, and when the absence ends everything is as before.
 */
import { all, one, run } from '../db.js';
import { badRequest } from '../http.js';
import type { Absence } from '../shared.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Days are those of the server's clock, like due dates and reminders. */
export const localDay = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const AWAY = '(u.absent_from IS NOT NULL AND u.absent_from <= ? AND (u.absent_until IS NULL OR u.absent_until >= ?))';

export function absenceOf(userId: string): Absence {
  const u = one<{
    deputy_id: string | null;
    absent_from: string | null;
    absent_until: string | null;
    deputy: string | null;
  }>(
    'SELECT u.deputy_id, u.absent_from, u.absent_until, d.name AS deputy FROM users u LEFT JOIN users d ON d.id = u.deputy_id WHERE u.id = ?',
    userId,
  );
  const day = localDay();
  return {
    deputyId: u?.deputy_id ?? null,
    deputyName: u?.deputy ?? null,
    absentFrom: u?.absent_from ?? null,
    absentUntil: u?.absent_until ?? null,
    absentNow: !!u?.absent_from && u.absent_from <= day && (!u.absent_until || u.absent_until >= day),
    standsInFor: standsInFor(userId, day),
  };
}

/** The people who are away today and named this person as their deputy. */
export function standsInFor(userId: string, day = localDay()): { id: string; name: string }[] {
  return all<{ id: string; name: string }>(
    `SELECT u.id, u.name FROM users u WHERE u.deputy_id = ? AND u.active = 1 AND ${AWAY} ORDER BY u.name`,
    userId,
    day,
    day,
  );
}

/** The deputy of a person who is away today, if that deputy can act. Null when the person is here or has nobody. */
export function deputyOf(
  userId: string | null | undefined,
  day = localDay(),
): { id: string; name: string; email: string; locale: string | null } | null {
  if (!userId) return null;
  return (
    one<{ id: string; name: string; email: string; locale: string | null }>(
      `SELECT d.id, d.name, d.email, d.locale FROM users u JOIN users d ON d.id = u.deputy_id AND d.active = 1 WHERE u.id = ? AND ${AWAY}`,
      userId,
      day,
      day,
    ) ?? null
  );
}

/** Sets deputy and absence of a person. Only the given properties change; null clears one. */
export function setAbsence(
  userId: string,
  input: { deputyId?: unknown; absentFrom?: unknown; absentUntil?: unknown },
): void {
  const now = one<{ deputy_id: string | null; absent_from: string | null; absent_until: string | null }>(
    'SELECT deputy_id, absent_from, absent_until FROM users WHERE id = ?',
    userId,
  );
  if (!now) return;
  const date = (v: unknown, name: string): string | null => {
    if (v === null || v === '') return null;
    if (typeof v !== 'string' || !DATE.test(v) || Number.isNaN(Date.parse(v)))
      throw badRequest(`${name} must be a date (YYYY-MM-DD)`);
    return v;
  };
  let deputy = now.deputy_id;
  if (input.deputyId !== undefined) {
    deputy = input.deputyId === null || input.deputyId === '' ? null : String(input.deputyId);
    if (deputy === userId) throw badRequest('Nobody can be their own deputy');
    if (deputy && !one('SELECT 1 AS x FROM users WHERE id = ? AND active = 1', deputy))
      throw badRequest('The deputy must be an active user');
  }
  const from = input.absentFrom !== undefined ? date(input.absentFrom, 'absentFrom') : now.absent_from;
  const until = input.absentUntil !== undefined ? date(input.absentUntil, 'absentUntil') : now.absent_until;
  if (until && !from) throw badRequest('An absence needs its first day');
  if (from && until && until < from) throw badRequest('The absence ends before it starts');
  run('UPDATE users SET deputy_id = ?, absent_from = ?, absent_until = ? WHERE id = ?', deputy, from, until, userId);
}

/** What the audit log keeps about a change of deputy or absence. */
export function absenceLog(userId: string): object {
  const a = absenceOf(userId);
  return { deputy: a.deputyName, from: a.absentFrom, until: a.absentUntil };
}
