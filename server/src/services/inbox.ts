/**
 * The notification centre: what happened that concerns a person, shown behind the bell in the interface. It is fed
 * by the same events that send mail, and also reaches people who switched those mails off. Texts are built in the
 * browser from `kind`, so each person reads them in their own language.
 */
import { all, one, run } from '../db.js';
import { now, uuid } from '../crypto.js';
import type { Notification, NotificationKind, Notifications } from '../shared.js';

export type Notice = {
  kind: NotificationKind;
  title: string;
  ref?: string | null;
  link: string;
  recordId?: string | null;
  actorId?: string | null;
};

/** Puts a notification in front of each of the given people. Nobody is told about what they did themselves. */
export function notify(userIds: (string | null | undefined)[], n: Notice): void {
  const actor = n.actorId
    ? (one<{ name: string }>('SELECT name FROM users WHERE id = ?', n.actorId)?.name ?? null)
    : null;
  for (const userId of new Set(userIds)) {
    if (!userId || userId === n.actorId) continue;
    if (!one('SELECT 1 AS x FROM users WHERE id = ? AND active = 1', userId)) continue;
    run(
      'INSERT INTO notifications (id, user_id, kind, title, ref, link, record_id, actor, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      uuid(),
      userId,
      n.kind,
      n.title.slice(0, 300),
      n.ref ?? null,
      n.link,
      n.recordId ?? null,
      actor,
      now(),
    );
  }
}

export const membersOf = (groupId: string): string[] =>
  all<{ user_id: string }>('SELECT user_id FROM group_members WHERE group_id = ?', groupId).map((m) => m.user_id);

export function notificationsOf(userId: string, limit = 50): Notifications {
  return {
    items: all<Notification>(
      'SELECT id, kind, title, ref, link, actor, created_at, read_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?',
      userId,
      limit,
    ),
    unread: one<{ n: number }>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', userId)!
      .n,
  };
}

/** Marks the given notifications of a person as read, or all of them. */
export function markRead(userId: string, ids?: string[]): void {
  if (!ids) run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', now(), userId);
  else
    for (const id of ids.slice(0, 200))
      run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND id = ? AND read_at IS NULL', now(), userId, id);
}

/** Notifications are a pointer, not a record: after 90 days they go. The audit log and the records keep what happened. */
export function pruneNotifications(): void {
  run('DELETE FROM notifications WHERE created_at < ?', new Date(Date.now() - 90 * 86_400_000).toISOString());
}
