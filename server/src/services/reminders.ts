/**
 * Mails about what is due. Owners hear once when a date of one of their open records comes close, once when it
 * has passed, and at once when a reporting deadline of an incident starts to run. Once a week everybody gets a
 * summary of what is overdue, what is due soon and which approvals wait. Both can be switched off for the
 * organisation (Settings, Mail) and by each person (Profile).
 */
import { all, one, run } from '../db.js';
import { config } from '../config.js';
import { now } from '../crypto.js';
import { modules } from '../modules.js';
import { enqueueMail } from './mail.js';
import { deputyOf } from './absence.js';
import { openDeadlines } from './deadlines.js';
import { getSettings, productName } from './settings.js';

/** Date fields that mean "something has to happen by then". The test date of a control is covered by the task made for it. */
export const DUE_FIELDS = ['due_date', 'review_date', 'valid_until', 'contract_end'];

import type { RecordRow } from '../rows.js';
import type { DueItem } from '../shared.js';
export type { DueItem };

const day = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plusDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const swiss = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

/** Open records of one owner with a date up to `days` ahead, the oldest date first. */
export function dueItems(userId: string, days: number, at = new Date()): DueItem[] {
  const today = day(at),
    limit = day(plusDays(at, days));
  const out: DueItem[] = [];
  for (const m of modules) {
    const fields = m.fields.filter((f) => f.type === 'date' && DUE_FIELDS.includes(f.key));
    if (!fields.length) continue;
    for (const f of fields) {
      // A review is due on a control because it is implemented, so "implemented" does not end the reminder for it.
      const done =
        m.key === 'controls' && f.key === 'review_date'
          ? m.closedStatuses.filter((s) => s !== 'implemented')
          : m.closedStatuses;
      const closed = done.length ? `AND status NOT IN (${done.map(() => '?').join(',')})` : '';
      for (const r of all<Pick<RecordRow, 'id' | 'module' | 'ref' | 'title'> & { date: unknown }>(
        `SELECT id, module, ref, title, json_extract(data, '$.${f.key}') AS date FROM records
         WHERE module = ? AND deleted_at IS NULL AND owner_id = ? ${closed} AND json_extract(data, '$.${f.key}') <= ? ORDER BY json_extract(data, '$.${f.key}') LIMIT 200`,
        m.key,
        userId,
        ...done,
        limit,
      )) {
        if (typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(r.date))
          out.push({ ...r, date: r.date.slice(0, 10), field: f.key, overdue: r.date.slice(0, 10) < today });
      }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
}

type Person = { id: string; email: string; name: string; locale: string | null; digest_sent_on: string | null };
const people = () =>
  all<Person>('SELECT id, email, name, locale, digest_sent_on FROM users WHERE active = 1 AND notify_due = 1');
const localeOf = (u: Person) => (u.locale === 'de' || u.locale === 'en' ? u.locale : getSettings().general.locale);

function fieldLabel(module: string, field: string, de: boolean): string {
  const l = modules.find((m) => m.key === module)?.fields.find((f) => f.key === field)?.label;
  return l ? (de ? l.de : l.en) : field;
}
const line = (i: DueItem, de: boolean) =>
  `${i.ref} ${i.title}\n   ${fieldLabel(i.module, i.field, de)}: ${de ? swiss(i.date) : i.date}${i.overdue ? (de ? ' (überfällig)' : ' (overdue)') : ''}`;

/** One mail per person with the items they have not heard about yet. Returns the number of mails. */
export function sendReminders(at = new Date()): number {
  const s = getSettings().notifications;
  if (!s.reminders) return 0;
  const deadlines = openDeadlines(undefined, at.getTime());
  let mails = 0;
  for (const u of people()) {
    const sent = new Set(
      all<{ k: string }>("SELECT record_id || '|' || key AS k FROM reminders_sent WHERE user_id = ?", u.id).map(
        (r) => r.k,
      ),
    );
    const fresh = dueItems(u.id, s.reminderDays, at)
      .map((i) => ({ i, key: `${i.field}:${i.date}:${i.overdue ? 'overdue' : 'soon'}` }))
      .filter((x) => !sent.has(`${x.i.id}|${x.key}`));
    const clocks = deadlines
      .filter((d) => d.record.owner_id === u.id)
      .map((d) => ({ d, key: `deadline:${d.rule}:${d.due}:${d.state}` }))
      .filter((x) => !sent.has(`${x.d.record.id}|${x.key}`));
    if (!fresh.length && !clocks.length) continue;
    // Somebody who is away does not act on a reminder: it goes to their deputy, who is told for whom.
    const deputy = deputyOf(u.id, day(at));
    const to = deputy ?? u;
    const de = (to.locale === 'de' || to.locale === 'en' ? to.locale : getSettings().general.locale) === 'de';
    const when = (iso: string) => {
      const d = new Date(iso);
      return de
        ? `${swiss(day(d))}, ${String(d.getHours()).padStart(2, '0')}.${String(d.getMinutes()).padStart(2, '0')} Uhr`
        : `${day(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    };
    const parts = [de ? `Guten Tag ${to.name}` : `Hello ${to.name}`];
    if (deputy)
      parts.push(
        de
          ? `${u.name} ist abwesend und hat Sie als Stellvertretung eingetragen. Die folgenden Einträge gehören ${u.name}.`
          : `${u.name} is away and named you as deputy. The following records belong to ${u.name}.`,
      );
    if (clocks.length) {
      parts.push(de ? 'Für diese Incidents läuft eine Meldefrist:' : 'A reporting deadline runs for these incidents:');
      parts.push(
        clocks
          .map(
            ({ d }) =>
              `${d.record.ref} ${d.record.title}\n   ${d.name}: ${de ? 'bis' : 'by'} ${when(d.due)}${d.state === 'overdue' ? (de ? ' (abgelaufen)' : ' (passed)') : ''}`,
          )
          .join('\n'),
      );
    }
    if (fresh.length) {
      parts.push(
        deputy
          ? de
            ? 'Bei diesen Einträgen steht ein Termin an oder ist verstrichen:'
            : 'These records have a date coming up or passed:'
          : de
            ? 'Bei diesen Einträgen, für die Sie verantwortlich sind, steht ein Termin an oder ist verstrichen:'
            : 'These records you own have a date coming up or passed:',
      );
      parts.push(fresh.map(({ i }) => line(i, de)).join('\n'));
    }
    if (!deputy)
      parts.push(
        de
          ? 'Sie erhalten diese Mail, weil Sie verantwortlich sind. Unter Profil können Sie Erinnerungen abschalten.'
          : 'You get this mail because you are the owner. You can switch reminders off under Profile.',
      );
    const n = fresh.length + clocks.length;
    const first = clocks[0]
      ? `${clocks[0].d.record.ref} ${clocks[0].d.record.title}`
      : `${fresh[0].i.ref} ${fresh[0].i.title}`;
    const subject = clocks.length
      ? de
        ? `Meldefrist läuft: ${first}`
        : `Reporting deadline: ${first}`
      : n === 1
        ? de
          ? `Fällig: ${first}`
          : `Due: ${first}`
        : de
          ? `${n} Einträge werden fällig`
          : `${n} records are due`;
    enqueueMail(
      to.email,
      subject.slice(0, 200),
      parts.join('\n\n'),
      deputy ? undefined : { label: de ? 'Meine Arbeit öffnen' : 'Open my work', url: `${config.baseUrl}/work` },
    );
    const ts = now();
    for (const x of fresh)
      run(
        'INSERT OR IGNORE INTO reminders_sent (user_id, record_id, key, sent_at) VALUES (?,?,?,?)',
        u.id,
        x.i.id,
        x.key,
        ts,
      );
    for (const x of clocks)
      run(
        'INSERT OR IGNORE INTO reminders_sent (user_id, record_id, key, sent_at) VALUES (?,?,?,?)',
        u.id,
        x.d.record.id,
        x.key,
        ts,
      );
    mails++;
  }
  return mails;
}

/** The weekly summary, on the chosen weekday from the chosen hour on (server time), once per person and day. Nothing to say: no mail. */
export function sendDigests(at = new Date(), force = false): number {
  const s = getSettings().notifications;
  if (!s.digest) return 0;
  if (!force && (at.getDay() !== s.digestWeekday || at.getHours() < s.digestHour)) return 0;
  const today = day(at);
  let mails = 0;
  for (const u of people()) {
    if (u.digest_sent_on === today) continue;
    const items = dueItems(u.id, 7, at);
    const groups = all<{ group_id: string }>('SELECT group_id FROM group_members WHERE user_id = ?', u.id).map(
      (g) => g.group_id,
    );
    const approvals = one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM approvals WHERE status = 'pending' AND (assignee_user_id = ? OR assignee_group_id IN (${groups.map(() => '?').join(',') || "''"}))`,
      u.id,
      ...groups,
    )!.n;
    const acks = one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM ack_recipients r JOIN ack_campaigns c ON c.id = r.campaign_id WHERE r.user_id = ? AND r.status = 'pending' AND c.status = 'active'",
      u.id,
    )!.n;
    run('UPDATE users SET digest_sent_on = ? WHERE id = ?', today, u.id);
    if (!items.length && !approvals && !acks) continue;
    const de = localeOf(u) === 'de';
    const overdue = items.filter((i) => i.overdue),
      soon = items.filter((i) => !i.overdue);
    const parts = [
      de ? `Guten Tag ${u.name}` : `Hello ${u.name}`,
      de ? `Ihre Woche in ${productName()}:` : `Your week in ${productName()}:`,
    ];
    if (overdue.length)
      parts.push(
        `${de ? 'Überfällig' : 'Overdue'} (${overdue.length})\n${overdue
          .slice(0, 30)
          .map((i) => line(i, de))
          .join('\n')}`,
      );
    if (soon.length)
      parts.push(
        `${de ? 'Fällig in den nächsten 7 Tagen' : 'Due in the next 7 days'} (${soon.length})\n${soon
          .slice(0, 30)
          .map((i) => line(i, de))
          .join('\n')}`,
      );
    if (approvals)
      parts.push(
        de
          ? `${approvals} Freigabe(n) warten auf Ihren Entscheid.`
          : `${approvals} approval(s) wait for your decision.`,
      );
    if (acks)
      parts.push(
        de
          ? `${acks} Richtlinie(n) warten auf Ihre Kenntnisnahme.`
          : `${acks} policy or policies wait for your acknowledgement.`,
      );
    parts.push(
      de
        ? 'Unter Profil können Sie diese Zusammenfassung abschalten.'
        : 'You can switch this summary off under Profile.',
    );
    const subject = de
      ? `Ihre Woche: ${overdue.length} überfällig, ${soon.length} fällig`
      : `Your week: ${overdue.length} overdue, ${soon.length} due`;
    enqueueMail(u.email, subject, parts.join('\n\n'), {
      label: de ? 'Meine Arbeit öffnen' : 'Open my work',
      url: `${config.baseUrl}/work`,
    });
    mails++;
  }
  return mails;
}
