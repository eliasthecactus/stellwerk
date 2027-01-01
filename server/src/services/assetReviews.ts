/**
 * Review cycle of assets. A system with a cycle is reviewed when its review date comes up: a task goes to the first
 * reviewer who is a user, else to the owner. Reviewers are users, people from Microsoft 365 or any name and address;
 * when the asset asks for it they get a mail at the start and once more when the date has passed. When the task is
 * done, the review is dated and the review date moves on by the cycle.
 */
import { all, one, parse, tx } from '../db.js';
import { config } from '../config.js';
import type { Actor } from '../http.js';
import { parsePeople, type NamedPerson } from '../modules.js';
import type { PeopleFound, PersonFound } from '../shared.js';
import { deputyOf } from './absence.js';
import { audit } from './audit.js';
import { addDays, addMonths, today } from '../day.js';
import { subscribe, type AppEvent } from './events.js';
import { graphItems } from './kpis.js';
import { enqueueMail } from './mail.js';
import { createRecord, getRecord, linkRecords, updateRecord } from './records.js';
import { getSettings } from './settings.js';

/** Months per value of the asset field "Review cycle" (see modules.ts). */
const MONTHS: Record<string, number> = { monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12, two_years: 24 };
/** A review starts this many days before its date, or one cycle before when the cycle is shorter. */
export const LEAD_DAYS = 30;
const SYSTEM: Actor = { id: null, label: 'Asset review' };
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v);
const monthsOf = (cycle: unknown) => (typeof cycle === 'string' && Object.hasOwn(MONTHS, cycle) ? MONTHS[cycle] : 0);
const leadOf = (cycle: unknown) => (monthsOf(cycle) === 1 ? 14 : LEAD_DAYS);

/** The review date after `from`. It follows the planned date, and dates that have passed are skipped. */
export function nextAssetReview(from: string | null, cycle: unknown, asOf = today()): string | null {
  const months = monthsOf(cycle);
  if (!months) return null;
  const start = isDate(from) ? from.slice(0, 10) : asOf;
  for (let n = 1; n < 400; n++) {
    const date = addMonths(start, months * n);
    if (date > asOf) return date;
  }
  return null;
}

type Asset = ReturnType<typeof getRecord>;
type Started = { for?: string; task?: string };
const lastStart = (assetId: string) =>
  parse<Started>(
    one<{ details: string }>(
      "SELECT details FROM audit_log WHERE entity_id = ? AND action = 'asset.review_started' ORDER BY seq DESC LIMIT 1",
      assetId,
    )?.details ?? '',
    {},
  );

type Recipient = { name: string; email: string; locale: string | null };
/** Where the mail for one reviewer goes: to the user with that address, to their deputy while they are away, or to the address as it is. */
function recipientOf(p: NamedPerson): Recipient | null {
  const u = one<{ id: string; name: string; email: string; locale: string | null; active: number; notify_due: number }>(
    'SELECT id, name, email, locale, active, notify_due FROM users WHERE lower(email) = ?',
    p.email,
  );
  if (!u) return { name: p.name, email: p.email, locale: null };
  // A user who left gets nothing, and one who switched reminders off under Profile is not reminded here either.
  if (!u.active || !u.notify_due) return null;
  return deputyOf(u.id) ?? u;
}

/** Mails the reviewers of an asset. Returns the addresses written to. */
function remind(asset: Asset, reviewDate: string, overdue: boolean): string[] {
  const s = getSettings();
  if (asset.data.review_reminders !== true || !s.notifications.reminders) return [];
  const sent: string[] = [];
  for (const p of parsePeople(asset.data.reviewers)) {
    const to = recipientOf(p);
    if (!to || sent.includes(to.email)) continue;
    const de = (to.locale === 'de' || to.locale === 'en' ? to.locale : s.general.locale) === 'de';
    const date = de ? `${reviewDate.slice(8, 10)}.${reviewDate.slice(5, 7)}.${reviewDate.slice(0, 4)}` : reviewDate;
    const name = `${asset.ref} ${asset.title}`;
    const subject = overdue
      ? de
        ? `Überprüfung überfällig: ${name}`
        : `Review overdue: ${name}`
      : de
        ? `Überprüfung fällig: ${name}`
        : `Review due: ${name}`;
    const body = [
      overdue
        ? de
          ? `Die Überprüfung von ${name} war am ${date} fällig und ist noch offen.`
          : `The review of ${name} was due on ${date} and is still open.`
        : de
          ? `${name} ist bis am ${date} zu überprüfen.`
          : `${name} is to be reviewed by ${date}.`,
      de
        ? 'Prüfen Sie, ob das System und die Angaben dazu noch stimmen (Beschreibung, Schutzbedarf, Standort, technische Kennungen, verknüpfte Risiken und Lieferanten), und passen Sie an, was sich geändert hat.'
        : 'Check that the system and what is recorded about it are still right (description, protection needs, location, technical identifiers, linked risks and suppliers), and update what has changed.',
      de
        ? 'Sie erhalten diese Mail, weil Sie als prüfende Person dieses Systems eingetragen sind.'
        : 'You get this mail because you are named as a reviewer of this system.',
    ].join('\n\n');
    enqueueMail(to.email, subject.slice(0, 200), body, {
      label: de ? `${asset.ref} öffnen` : `Open ${asset.ref}`,
      url: `${config.baseUrl}/m/assets/${asset.id}`,
    });
    sent.push(to.email);
  }
  return sent;
}

/** The task of a review goes to the first reviewer who can sign in, else to the owner of the asset. */
function taskOwner(asset: Asset): string | null {
  for (const p of parsePeople(asset.data.reviewers)) {
    const u = one<{ id: string }>('SELECT id FROM users WHERE lower(email) = ? AND active = 1', p.email);
    if (u) return u.id;
  }
  return asset.owner_id;
}

function start(asset: Asset, reviewDate: string): void {
  const reviewers = parsePeople(asset.data.reviewers);
  const mailed = remind(asset, reviewDate, false);
  const who = reviewers.length
    ? `Reviewers: ${reviewers.map((p) => (p.name ? `${p.name} (${p.email})` : p.email)).join(', ')}.${mailed.length ? ` A mail went to ${mailed.join(', ')}.` : ''}\n\n`
    : '';
  const task = createRecord(
    'tasks',
    {
      title: `Review asset: ${asset.title}`.slice(0, 300),
      owner_id: taskOwner(asset),
      restricted_to: asset.restricted_to,
      data: {
        description: `The review of ${asset.ref} is due on ${reviewDate}.\n\n${who}Check that the asset and what is recorded about it are still right, and update what has changed. When this task is done, the asset's last review is dated today and its next review moves on by its cycle.`,
        due_date: reviewDate,
        priority: 'medium',
      },
    },
    SYSTEM,
  );
  linkRecords(task.id, asset.id, 'related', SYSTEM);
  audit({
    actor: SYSTEM,
    action: 'asset.review_started',
    entityType: 'assets',
    entityId: asset.id,
    summary: `${asset.ref}: review due ${reviewDate}, ${task.ref}`,
    details: { for: reviewDate, task: task.id, mailed },
  });
}

/** Starts the review of every asset whose review date is within the lead time, once per review date. Returns how many started. */
export function startAssetReviews(asOf = today()): number {
  const due = all<{ id: string }>(
    `SELECT id FROM records WHERE module = 'assets' AND deleted_at IS NULL AND status != 'retired'
     AND json_extract(data, '$.review_cycle') IN (${Object.keys(MONTHS)
       .map(() => '?')
       .join(',')}) AND json_extract(data, '$.review_date') <= ?`,
    ...Object.keys(MONTHS),
    addDays(asOf, LEAD_DAYS),
  );
  let started = 0;
  for (const { id } of due) {
    const asset = getRecord(id);
    if (!isDate(asset.data.review_date)) continue;
    const reviewDate = asset.data.review_date.slice(0, 10);
    if (reviewDate > addDays(asOf, leadOf(asset.data.review_cycle))) continue;
    const last = lastStart(id);
    if (last.for === reviewDate) {
      remindOverdue(asset, reviewDate, last, asOf);
      continue;
    }
    // All or nothing: when the task cannot be created, the mails are taken back too. One asset that fails does not hold up the others.
    try {
      tx(() => start(asset, reviewDate));
      started++;
    } catch (err) {
      console.error(`Review of ${asset.ref} could not be started: ${(err as Error).message}`);
    }
  }
  return started;
}

/** One more mail when the date has passed and the task of the review is still open. */
function remindOverdue(asset: Asset, reviewDate: string, last: Started, asOf: string): void {
  if (reviewDate >= asOf || !last.task) return;
  if (
    !one(
      "SELECT 1 AS x FROM records WHERE id = ? AND deleted_at IS NULL AND status NOT IN ('done', 'cancelled')",
      last.task,
    )
  )
    return;
  if (
    one(
      "SELECT 1 AS x FROM audit_log WHERE entity_id = ? AND action = 'asset.review_reminded' AND json_extract(details, '$.for') = ? LIMIT 1",
      asset.id,
      reviewDate,
    )
  )
    return;
  const mailed = remind(asset, reviewDate, true);
  if (mailed.length)
    audit({
      actor: SYSTEM,
      action: 'asset.review_reminded',
      entityType: 'assets',
      entityId: asset.id,
      summary: `${asset.ref}: review overdue since ${reviewDate}`,
      details: { for: reviewDate, mailed },
    });
}

function onEvent(e: AppEvent): void {
  // A cycle without a date starts one cycle from today, so nobody has to work the first date out.
  if ((e.type === 'record.created' || e.type === 'record.updated') && e.record.module === 'assets' && e.depth < 5) {
    const d = e.record.data;
    const first = !d.review_date && e.record.status !== 'retired' ? nextAssetReview(null, d.review_cycle) : null;
    if (first) updateRecord(e.record.id, { data: { review_date: first } }, SYSTEM, { depth: e.depth + 1 });
    return;
  }
  // The task of a review is done: the review is dated and the next one is set. Once per task.
  if (e.type !== 'record.updated' || e.record.module !== 'tasks' || !e.changes.status || e.record.status !== 'done')
    return;
  const task = e.record;
  const assets = all<{ id: string }>(
    "SELECT r.id FROM links l JOIN records r ON r.id = CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END WHERE (l.a_id = ? OR l.b_id = ?) AND r.module = 'assets' AND r.deleted_at IS NULL",
    task.id,
    task.id,
    task.id,
  );
  for (const { id } of assets) {
    const started = lastStart(id);
    if (started.task !== task.id) continue;
    if (
      one(
        "SELECT 1 AS x FROM audit_log WHERE entity_id = ? AND action = 'asset.reviewed' AND json_extract(details, '$.task') = ? LIMIT 1",
        id,
        task.id,
      )
    )
      continue;
    const asset = getRecord(id);
    const name = e.actorId ? one<{ name: string }>('SELECT name FROM users WHERE id = ?', e.actorId)?.name : null;
    const actor: Actor = { id: e.actorId, label: name ?? SYSTEM.label };
    const next = nextAssetReview(started.for ?? null, asset.data.review_cycle);
    updateRecord(id, { data: { last_review: today(), ...(next ? { review_date: next } : {}) } }, actor, {
      depth: e.depth + 1,
    });
    audit({
      actor,
      action: 'asset.reviewed',
      entityType: 'assets',
      entityId: id,
      summary: `${asset.ref}: reviewed with ${task.ref}${next ? `, next review ${next}` : ''}`,
      details: { task: task.id, next },
    });
  }
}

let ready = false;
export function initAssetReviews(): void {
  if (!ready) {
    subscribe(onEvent);
    ready = true;
  }
}

/** The numbers Entra ID has for a person. In a document for an emergency, the mobile one comes first. */
function phonesOf(u: Record<string, unknown>): NonNullable<PersonFound['phones']> {
  const office = Array.isArray(u.businessPhones) ? u.businessPhones : [];
  return [
    { kind: 'mobile' as const, number: u.mobilePhone },
    ...office.map((number: unknown) => ({ kind: 'office' as const, number })),
  ].flatMap(({ kind, number }) => {
    const text = typeof number === 'string' ? number.replace(/\s+/g, ' ').trim() : '';
    return text ? [{ kind, number: text }] : [];
  });
}

/**
 * People for a field that names people: users of Stellwerk and, when the Microsoft 365 connection is on, people of the
 * tenant. Needs the application permission User.Read.All there, which covers the phone numbers. Those are asked for
 * only where they are needed (`phones`). A failing connection is said in `note`; the users still come.
 */
export async function searchPeople(q: string, { phones = false } = {}): Promise<PeopleFound> {
  const term = q.replace(/["\\]/g, ' ').trim().slice(0, 80);
  if (term.length < 2) return { items: [], note: null };
  const like = `%${term.toLowerCase().replace(/[%_]/g, '')}%`;
  const items: PersonFound[] = all<NamedPerson>(
    'SELECT name, lower(email) AS email FROM users WHERE active = 1 AND (lower(name) LIKE ? OR lower(email) LIKE ?) ORDER BY name LIMIT 10',
    like,
    like,
  ).map((u) => ({ ...u, source: 'user' as const }));
  const m = getSettings().integrations.m365;
  let note: string | null = null;
  if (m.enabled && m.tenantId && m.clientId) {
    try {
      const search = encodeURIComponent(`"displayName:${term}" OR "mail:${term}" OR "userPrincipalName:${term}"`);
      const found = await graphItems(
        `/v1.0/users?$search=${search}&$select=displayName,mail,userPrincipalName${phones ? ',mobilePhone,businessPhones' : ''}&$top=15`,
        'a search for people',
        { pages: 1 },
      );
      for (const u of found) {
        const email = String(u.mail || u.userPrincipalName || '')
          .trim()
          .toLowerCase();
        if (!email.includes('@')) continue;
        const numbers = phones ? { phones: phonesOf(u) } : {};
        // Somebody who is a user as well is listed once, with the numbers Entra ID has.
        const known = items.find((x) => x.email === email);
        if (known) Object.assign(known, numbers);
        else items.push({ name: String(u.displayName ?? '').trim(), email, source: 'm365', ...numbers });
      }
    } catch (err) {
      note = (err as Error).message;
    }
  }
  return { items: items.slice(0, 20), note };
}
