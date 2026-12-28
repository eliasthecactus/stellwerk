/**
 * Mails to people when work lands on their desk: they become the owner of a record (a task, a risk, a finding),
 * by hand, through a workflow or through the API. Nobody gets a mail for what they assigned to themselves, and
 * everybody can switch these mails off in their profile. Approvals and form returns have their own mails.
 */
import { config } from '../config.js';
import { one } from '../db.js';
import { subscribe, type AppEvent } from './events.js';
import { enqueueMail } from './mail.js';
import { notify } from './inbox.js';
import { getModule } from './records.js';
import { getSettings, productName } from './settings.js';

let ready = false;
export function initNotifications(): void {
  if (!ready) {
    subscribe(onEvent);
    ready = true;
  }
}

const label = (l: { en: string; de: string } | undefined, locale: string) => (l ? (locale === 'de' ? l.de : l.en) : '');

function onEvent(e: AppEvent): void {
  // Imports and bulk changes touch many records at once: no mail per record.
  if ((e.type === 'record.created' || e.type === 'record.updated') && e.bulk) return;
  let ownerId: string | null = null;
  if (e.type === 'record.created') ownerId = e.record.owner_id;
  else if (e.type === 'record.updated' && e.changes.owner_id) ownerId = e.record.owner_id;
  if (!ownerId || (e.type !== 'record.created' && e.type !== 'record.updated')) return;
  if (ownerId === e.actorId) return;
  // In the interface everybody is told, also those who switched the mails off.
  notify([ownerId], {
    kind: 'assigned',
    title: e.record.title,
    ref: e.record.ref,
    link: `/m/${e.record.module}/${e.record.id}`,
    recordId: e.record.id,
    actorId: e.actorId,
  });
  const user = one<{ email: string; name: string; locale: string | null; notify_assigned: number; active: number }>(
    'SELECT email, name, locale, notify_assigned, active FROM users WHERE id = ?',
    ownerId,
  );
  if (!user || !user.active || !user.notify_assigned) return;
  const by = e.actorId ? (one<{ name: string }>('SELECT name FROM users WHERE id = ?', e.actorId)?.name ?? null) : null;
  const r = e.record;
  const s = getSettings();
  const locale = user.locale === 'de' || user.locale === 'en' ? user.locale : s.general.locale;
  let mod;
  try {
    mod = getModule(r.module);
  } catch {
    return;
  }
  const kind = label(mod.label, locale);
  const due = typeof r.data.due_date === 'string' && r.data.due_date ? r.data.due_date : null;
  const dueText = due ? (locale === 'de' ? `Fällig am ${due.split('-').reverse().join('.')}.` : `Due on ${due}.`) : '';
  const desc = typeof r.data.description === 'string' ? r.data.description.slice(0, 1500) : '';
  const lines =
    locale === 'de'
      ? [
          `Guten Tag ${user.name}`,
          `${by ? `${by} hat` : 'Ein Workflow hat'} Ihnen in ${productName()} folgenden Eintrag zugewiesen: ${kind} ${r.ref} "${r.title}".`,
          dueText,
          desc,
          'Sie erhalten diese Mail, weil Sie verantwortlich sind. Unter Profil können Sie diese Mails abschalten.',
        ]
      : [
          `Hello ${user.name}`,
          `${by ? `${by} assigned` : 'A workflow assigned'} this to you in ${productName()}: ${kind} ${r.ref} "${r.title}".`,
          dueText,
          desc,
          'You get this mail because you are now the owner. You can switch these mails off under Profile.',
        ];
  const subject = locale === 'de' ? `Zugewiesen: ${r.ref} ${r.title}` : `Assigned to you: ${r.ref} ${r.title}`;
  enqueueMail(user.email, subject, lines.filter(Boolean).join('\n\n'), {
    label: locale === 'de' ? `${r.ref} öffnen` : `Open ${r.ref}`,
    url: `${config.baseUrl}/m/${r.module}/${r.id}`,
  });
}
