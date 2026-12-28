/**
 * The campaign engine: a campaign asks people to do something by a date, keeps one item per
 * person or account, sends personal mails with reminders, and is closed with a result. Two kinds use it:
 *
 * - training (services/training.ts): an item per person who must complete a training;
 * - access_review (services/accessReviews.ts): an item per account of a system, decided by a reviewer.
 *
 * Acknowledgement campaigns of policies are older and keep their own tables; both share services/audience.ts.
 * What is common lives here; each kind registers what differs: its mails, how an item is shown, what closing produces.
 */
import { addMonths, startOfDay, today } from '../day.js';
import fs from 'node:fs';
import path from 'node:path';
import { all, one, parse, run, tx } from '../db.js';
import { config } from '../config.js';
import { hmac, now, sha256, uuid } from '../crypto.js';
import { HttpError, badRequest, can, notFound, type Actor, type AuthUser } from '../http.js';
import { audit } from './audit.js';
import { cleanAudience, resolve, type Audience, type Person } from './audience.js';
import { enqueueMail } from './mail.js';
import { getRecord, mayRead, type RecData, type Viewer } from './records.js';
import { getSettings, productName } from './settings.js';
import type { CampaignItemRow, CampaignReviewerRow, CampaignRow as StoredCampaign, RecordRow } from '../rows.js';
import type { PhishingCounts } from './training.js';

export type Kind = 'training' | 'access_review';
export const KINDS: Kind[] = ['training', 'access_review'];
/**
 * Each kind has its own pair of permissions: training campaigns go by campaigns.read and campaigns.manage, access
 * reviews by access_reviews.read and access_reviews.manage. Managing includes reading.
 */
const permOf = (kind: string) => (kind === 'access_review' ? 'access_reviews' : 'campaigns');
type Holder = Pick<AuthUser, 'permissions'>;
export const mayManageKind = (user: Holder, kind: string): boolean => can(user, `${permOf(kind)}.manage`);
export const mayReadKind = (user: Holder, kind: string): boolean =>
  can(user, `${permOf(kind)}.read`) || mayManageKind(user, kind);
export type Locale = 'en' | 'de';

/** A row of `campaigns`, with the values its kind and its status can have. */
export type CampaignRow = Omit<StoredCampaign, 'kind' | 'status'> & {
  kind: Kind;
  status: 'draft' | 'active' | 'closed';
};
export type ItemRow = CampaignItemRow;
export type ReviewerRow = CampaignReviewerRow;
/** What `options` holds, as `prepare` of the two kinds cleaned it. Which ones are set depends on the kind. */
export type CampaignOptions = {
  selfDeclare?: boolean;
  phishing?: boolean;
  continuous?: boolean;
  byManager?: boolean;
  assets?: string[];
  reviewerEmail?: string | null;
  externalReviewers?: boolean;
  privileged?: boolean;
  /** The request of an HTTP source. It is kept as it came and checked when the accounts are loaded. */
  http?: { request?: unknown; itemsPath?: unknown; nextPath?: unknown; map?: unknown };
};
/** What `results` holds. Only the counts of a phishing simulation are read again, the rest is shown as it is. */
export type CampaignResults = Record<string, unknown> & { phishing?: PhishingCounts };
/** Somebody who gets mail from a campaign: a trainee (an item) or a reviewer. */
export type Target = {
  id: string;
  name: string;
  email: string;
  user_id: string | null;
  locale: Locale;
  link: string | null;
  external: boolean;
};
export type Mail = { subject: string; lines: string[]; button: string };

export type KindHandlers = {
  /** The register of `record_id`, or null when a campaign of this kind may have none. */
  module: string;
  /** Checks and cleans the options of a new campaign; may also check the record. */
  prepare(
    input: Record<string, unknown>,
    record: { id: string; module: string; status: string; data: RecData } | null,
    user: AuthUser,
  ): { options: Record<string, unknown>; title: string };
  /** Items for the audience of a new campaign, or of people added later. Access reviews load accounts instead. */
  usesAudience(c: CampaignRow): boolean;
  /** Who gets mail when the campaign is sent or reminded, and the mail itself. */
  targets(c: CampaignRow, onlyOpen: boolean): Target[];
  mail(c: CampaignRow, t: Target, reminder: boolean, org: string): Mail;
  /** Runs when a draft is sent, before the mails: access reviews assign their reviewers here. */
  beforeSend?(c: CampaignRow, actor: Actor): void;
  /** The item as the campaign page shows it. `manage`: the viewer may start and close campaigns. */
  shapeItem(c: CampaignRow, i: ItemRow, manage: boolean): Record<string, unknown> | null;
  counts(c: CampaignRow): Record<string, number | null | undefined>;
  /** What must be true before closing without force: a list of reasons, empty when it may close. */
  openWork(c: CampaignRow): { en: string; de: string }[];
  /** Closing: evidence, next dates. Returns what is kept in `results`. */
  close(c: CampaignRow, actor: Actor): Record<string, unknown>;
  /** After people or their state changed (sent, added, taken off): the training's figures follow. */
  changed?(c: CampaignRow): void;
  /** Background work for one active campaign: followed groups, overdue items. */
  housekeeping?(c: CampaignRow): void;
  /** Background work across the kind: starting campaigns that are due, assigning again. */
  daily?(): void;
};

const handlers = new Map<Kind, KindHandlers>();
export function registerKind(kind: Kind, h: KindHandlers): void {
  handlers.set(kind, h);
}
export function handlerOf(kind: string): KindHandlers {
  const h = handlers.get(kind as Kind);
  if (!h) throw badRequest(`Unknown kind of campaign "${kind}"`);
  return h;
}

export const swissDate = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
export const optionsOf = (c: Pick<CampaignRow, 'options'>) => parse<CampaignOptions>(c.options, {});
export const resultsOf = (c: Pick<CampaignRow, 'results'>) => parse<CampaignResults>(c.results, {});
export const localeOf = (l: string | null | undefined): Locale =>
  l === 'de' || l === 'en' ? l : getSettings().general.locale;

// ----- personal links -----

/** A link is derived from the row and the server secret, so a reminder carries the same link and none is stored. */
export const itemToken = (id: string) => hmac(`campaign-item:${id}`);
export const reviewerToken = (id: string) => hmac(`campaign-reviewer:${id}`);
export const linkOf = (token: string) => `${config.baseUrl}/c/${token}`;

// ----- reading -----

export function getCampaign(id: string): CampaignRow {
  const c = one<CampaignRow>('SELECT * FROM campaigns WHERE id = ?', id);
  if (!c) throw notFound('Campaign not found');
  return c;
}

export const itemsOf = (campaignId: string) =>
  all<ItemRow>('SELECT * FROM campaign_items WHERE campaign_id = ? ORDER BY name, email, rowid', campaignId);

function brief(c: CampaignRow) {
  const record = c.record_id
    ? one<{ id: string; ref: string; title: string; module: string; deleted_at: string | null }>(
        'SELECT id, ref, title, module, deleted_at FROM records WHERE id = ?',
        c.record_id,
      )
    : null;
  const options = optionsOf(c);
  return {
    id: c.id,
    kind: c.kind,
    title: c.title,
    message: c.message,
    due_date: c.due_date,
    reminder_days: c.reminder_days,
    follow_groups: !!c.follow_groups,
    status: c.status,
    created_at: c.created_at,
    sent_at: c.sent_at,
    closed_at: c.closed_at,
    options,
    results: resultsOf(c),
    created_by_name: c.created_by
      ? (one<{ name: string }>('SELECT name FROM users WHERE id = ?', c.created_by)?.name ?? null)
      : null,
    record: record ? { id: record.id, ref: record.ref, title: record.title, module: record.module } : null,
    counts: handlerOf(c.kind).counts(c),
    overdue: c.status === 'active' && !!c.due_date && c.due_date < today(),
  };
}

/** The records a campaign is about: its training or system, or the systems of a review by manager. */
const recordsOf = (c: CampaignRow): string[] => [
  ...(c.record_id ? [c.record_id] : []),
  ...((optionsOf(c).assets as string[] | undefined) ?? []),
];

/** A campaign shows what its records are about, so it is seen only by people who may read all of them. */
export const campaignVisible = (viewer: Viewer, c: CampaignRow): boolean =>
  recordsOf(c).every((id) => mayRead(viewer, id));

export function listCampaigns(filter: { kind?: string; recordId?: string } = {}, viewer?: Viewer) {
  const where = ['1=1'];
  const params: unknown[] = [];
  if (filter.kind) {
    handlerOf(filter.kind);
    where.push('kind = ?');
    params.push(filter.kind);
  }
  if (filter.recordId) {
    where.push(
      "(record_id = ? OR EXISTS (SELECT 1 FROM json_each(json_extract(options, '$.assets')) WHERE value = ?))",
    );
    params.push(filter.recordId, filter.recordId);
  }
  return all<CampaignRow>(
    `SELECT * FROM campaigns WHERE ${where.join(' AND ')} ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, created_at DESC LIMIT 500`,
    params,
  )
    .filter((c) => !viewer || campaignVisible(viewer, c))
    .map(brief);
}

export function campaignDetail(id: string, manage: boolean) {
  const c = getCampaign(id);
  const h = handlerOf(c.kind);
  const audience = parse<Audience>(c.audience, { groups: [], users: [], externals: [] });
  const groupNames = audience.groups?.length
    ? all<{ name: string }>(
        `SELECT name FROM groups WHERE id IN (${audience.groups.map(() => '?').join(',')}) ORDER BY name`,
        ...audience.groups,
      ).map((g) => g.name)
    : [];
  const reviewers = all<ReviewerRow>(
    'SELECT * FROM campaign_reviewers WHERE campaign_id = ? ORDER BY name, email',
    id,
  ).map((r) => ({
    id: r.id,
    name: r.name,
    email: r.email,
    user_id: r.user_id,
    external: !r.user_id,
    sent_at: r.sent_at,
    reminders: r.reminders,
    opened_at: r.opened_at,
    pending: one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM campaign_items WHERE reviewer_id = ? AND status = 'pending'",
      r.id,
    )!.n,
  }));
  return {
    ...brief(c),
    audience,
    groupNames,
    reviewers,
    items: itemsOf(id)
      .map((i) => h.shapeItem(c, i, manage))
      .filter((x): x is Record<string, unknown> => !!x),
    openWork: c.status === 'closed' ? [] : h.openWork(c),
  };
}

// ----- creating and changing -----

export type CampaignInput = {
  kind?: unknown;
  recordId?: unknown;
  title?: unknown;
  message?: unknown;
  dueDate?: unknown;
  reminderDays?: unknown;
  followGroups?: unknown;
  groups?: unknown;
  users?: unknown;
  externals?: unknown;
  options?: unknown;
  send?: unknown;
};

const cleanDate = (v: unknown, name: string): string | null => {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw badRequest(`${name} must be a date (YYYY-MM-DD)`);
  return v;
};
const cleanReminder = (v: unknown) => {
  const n = v === undefined ? 7 : Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 90) throw badRequest('reminderDays must be a whole number between 0 and 90');
  return n;
};

export function createCampaign(input: CampaignInput, user: AuthUser, actor: Actor): ReturnType<typeof campaignDetail> {
  const kind = String(input.kind ?? '');
  const h = handlerOf(kind);
  const record = input.recordId ? getRecord(String(input.recordId), h.module) : null;
  const options =
    input.options && typeof input.options === 'object' && !Array.isArray(input.options)
      ? (input.options as Record<string, unknown>)
      : {};
  const prepared = h.prepare({ ...options }, record, user);
  const title =
    typeof input.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 300) : prepared.title;
  const audience = cleanAudience(input);
  const id = uuid();
  tx(() => {
    run(
      `INSERT INTO campaigns (id, kind, record_id, title, message, due_date, reminder_days, audience, follow_groups, options, status, created_by, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,'draft',?,?)`,
      id,
      kind,
      record?.id ?? null,
      title,
      String(input.message ?? '')
        .trim()
        .slice(0, 3000),
      cleanDate(input.dueDate, 'dueDate'),
      cleanReminder(input.reminderDays),
      JSON.stringify(audience),
      input.followGroups === false ? 0 : 1,
      JSON.stringify(prepared.options),
      user.id || null,
      now(),
    );
    const c = getCampaign(id);
    if (h.usesAudience(c)) addPeople(c, resolve(audience), null);
    audit({
      actor,
      action: 'campaign.created',
      entityType: record?.module ?? 'campaigns',
      entityId: record?.id ?? id,
      summary: `${kind}: ${title}`,
      details: { campaign: id },
    });
  });
  if (input.send === true) sendCampaign(id, actor);
  return campaignDetail(id, true);
}

export function updateCampaign(id: string, input: CampaignInput, actor: Actor) {
  const c = getCampaign(id);
  if (c.status === 'closed') throw new HttpError(409, 'This campaign is closed');
  const sets: string[] = [];
  const params: unknown[] = [];
  if (input.title !== undefined) {
    const t = String(input.title).trim();
    if (!t) throw badRequest('The title cannot be empty');
    sets.push('title = ?');
    params.push(t.slice(0, 300));
  }
  if (input.message !== undefined) {
    sets.push('message = ?');
    params.push(String(input.message).trim().slice(0, 3000));
  }
  if (input.dueDate !== undefined) {
    sets.push('due_date = ?');
    params.push(cleanDate(input.dueDate, 'dueDate'));
  }
  if (input.reminderDays !== undefined) {
    sets.push('reminder_days = ?');
    params.push(cleanReminder(input.reminderDays));
  }
  if (input.followGroups !== undefined) {
    sets.push('follow_groups = ?');
    params.push(input.followGroups === false ? 0 : 1);
  }
  if (input.options !== undefined) {
    if (!input.options || typeof input.options !== 'object') throw badRequest('options must be an object');
    const record = c.record_id ? getRecord(c.record_id) : null;
    const merged = handlerOf(c.kind).prepare({ ...optionsOf(c), ...(input.options as object) }, record, {
      id: actor.id ?? '',
      name: actor.label,
    } as AuthUser);
    sets.push('options = ?');
    params.push(JSON.stringify(merged.options));
  }
  if (sets.length) {
    run(`UPDATE campaigns SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
    audit({ actor, action: 'campaign.updated', entityType: 'campaigns', entityId: id, summary: c.title });
  }
  return campaignDetail(id, true);
}

export function deleteCampaign(id: string, actor: Actor): void {
  const c = getCampaign(id);
  if (c.status !== 'draft') throw new HttpError(409, 'Only a draft can be deleted. Close a campaign that was sent.');
  run('DELETE FROM campaigns WHERE id = ?', id);
  audit({ actor, action: 'campaign.deleted', entityType: 'campaigns', entityId: id, summary: c.title });
}

/**
 * Adds people as items (training). Somebody taken off by hand is not added again by following the groups. With `again`
 * somebody who finished an earlier item of the campaign gets a new one (trainings assigned continuously).
 */
export function addPeople(
  c: CampaignRow,
  people: Person[],
  due: string | null,
  opts: { evenIfRemoved?: boolean; again?: boolean } = {},
): ItemRow[] {
  const removed = opts.evenIfRemoved
    ? new Set<string>()
    : new Set(
        all<{ email: string }>('SELECT email FROM campaign_excluded WHERE campaign_id = ?', c.id).map((x) =>
          x.email.toLowerCase(),
        ),
      );
  const added: ItemRow[] = [];
  for (const p of people) {
    if (removed.has(p.email.toLowerCase())) continue;
    if (
      one(
        `SELECT 1 FROM campaign_items WHERE campaign_id = ? AND email = ? ${opts.again ? "AND status NOT IN ('completed', 'failed')" : ''}`,
        c.id,
        p.email,
      )
    )
      continue;
    const id = uuid();
    run(
      'INSERT INTO campaign_items (id, campaign_id, user_id, name, email, token_hash, status, due_date) VALUES (?,?,?,?,?,?,?,?)',
      id,
      c.id,
      p.user_id,
      p.name,
      p.email,
      sha256(itemToken(id)),
      'assigned',
      due,
    );
    const item = one<ItemRow>('SELECT * FROM campaign_items WHERE id = ?', id)!;
    added.push(item);
    if (c.status === 'active') mailItems(c, [item.id], false);
  }
  return added;
}

export function extendCampaign(id: string, input: CampaignInput, actor: Actor) {
  const c = getCampaign(id);
  if (c.status === 'closed') throw new HttpError(409, 'This campaign is closed');
  if (!handlerOf(c.kind).usesAudience(c))
    throw new HttpError(409, 'People are not added to this campaign: its accounts are loaded from a source');
  const extra = cleanAudience(input);
  const current = parse<Audience>(c.audience, { groups: [], users: [], externals: [] });
  const merged: Audience = {
    groups: [...new Set([...current.groups, ...extra.groups])],
    users: [...new Set([...current.users, ...extra.users])],
    externals: [
      ...current.externals,
      ...extra.externals.filter((x) => !current.externals.some((y) => y.email === x.email)),
    ],
  };
  const n = tx(() => {
    run('UPDATE campaigns SET audience = ? WHERE id = ?', JSON.stringify(merged), id);
    const people = resolve(extra);
    for (const p of people) run('DELETE FROM campaign_excluded WHERE campaign_id = ? AND email = ?', id, p.email);
    return addPeople(getCampaign(id), people, null).length;
  });
  handlerOf(c.kind).changed?.(getCampaign(id));
  audit({ actor, action: 'campaign.extended', entityType: 'campaigns', entityId: id, summary: `${n} added` });
  return campaignDetail(id, true);
}

export function removeItem(campaignId: string, itemId: string, actor: Actor) {
  const c = getCampaign(campaignId);
  const i = one<ItemRow>('SELECT * FROM campaign_items WHERE id = ? AND campaign_id = ?', itemId, campaignId);
  if (!i) throw notFound('Not found');
  if (c.status === 'closed') throw new HttpError(409, 'This campaign is closed');
  if (i.decision_id) throw new HttpError(409, 'A recorded completion or decision cannot be removed');
  if (c.kind === 'access_review' && c.status !== 'draft')
    throw new HttpError(409, 'The accounts of a review that was sent are frozen');
  tx(() => {
    run('DELETE FROM campaign_items WHERE id = ?', i.id);
    if (i.email) run('INSERT OR IGNORE INTO campaign_excluded (campaign_id, email) VALUES (?,?)', campaignId, i.email);
  });
  handlerOf(c.kind).changed?.(c);
  audit({
    actor,
    action: 'campaign.item_removed',
    entityType: 'campaigns',
    entityId: campaignId,
    summary: i.email ?? i.name,
  });
  return campaignDetail(campaignId, true);
}

// ----- mail -----

function org() {
  const s = getSettings();
  return s.general.orgName || productName();
}

function deliver(c: CampaignRow, t: Target, reminder: boolean): void {
  const m = handlerOf(c.kind).mail(c, t, reminder, org());
  enqueueMail(
    t.email,
    `${org()}: ${m.subject}`,
    m.lines.filter(Boolean).join('\n\n'),
    t.link ? { label: m.button, url: t.link } : undefined,
  );
}

function mailItems(c: CampaignRow, itemIds: string[], reminder: boolean): void {
  const ids = new Set(itemIds);
  for (const t of handlerOf(c.kind)
    .targets(c, true)
    .filter((x) => ids.has(x.id))) {
    deliver(c, t, reminder);
    run(
      `UPDATE campaign_items SET ${reminder ? 'reminded_at = ?, reminders = reminders + 1' : 'sent_at = ?'} WHERE id = ?`,
      now(),
      t.id,
    );
  }
}

const touch = (c: CampaignRow, id: string, reminder: boolean) => {
  const table = c.kind === 'access_review' ? 'campaign_reviewers' : 'campaign_items';
  run(
    `UPDATE ${table} SET ${reminder ? 'reminded_at = ?, reminders = reminders + 1' : 'sent_at = ?'} WHERE id = ?`,
    now(),
    id,
  );
};

/** The first mail to targets that got work after the campaign was sent, such as an access handed on to somebody else. */
export function notifyTargets(c: CampaignRow, targetIds: string[]): void {
  const ids = new Set(targetIds);
  for (const t of handlerOf(c.kind)
    .targets(c, true)
    .filter((x) => ids.has(x.id))) {
    deliver(c, t, false);
    touch(c, t.id, false);
  }
}

export function sendCampaign(id: string, actor: Actor) {
  const c = getCampaign(id);
  if (c.status !== 'draft') throw new HttpError(409, 'This campaign was already sent');
  const h = handlerOf(c.kind);
  tx(() => {
    h.beforeSend?.(c, actor);
    if (!one('SELECT 1 FROM campaign_items WHERE campaign_id = ?', id) && !optionsOf(c).phishing)
      throw badRequest('The campaign has nobody in it yet');
    run("UPDATE campaigns SET status = 'active', sent_at = ? WHERE id = ?", now(), id);
    const active = getCampaign(id);
    for (const t of h.targets(active, true)) {
      deliver(active, t, false);
      touch(active, t.id, false);
    }
    audit({ actor, action: 'campaign.sent', entityType: 'campaigns', entityId: id, summary: c.title });
  });
  h.changed?.(getCampaign(id));
  return campaignDetail(id, true);
}

/** Sends a reminder to one open target (an item or a reviewer), or to all of them. */
export function remind(id: string, targetId: string | null, actor: Actor): { sent: number } {
  const c = getCampaign(id);
  if (c.status !== 'active') throw new HttpError(409, 'Only a running campaign sends reminders');
  const targets = handlerOf(c.kind)
    .targets(c, true)
    .filter((t) => !targetId || t.id === targetId);
  for (const t of targets) {
    deliver(c, t, true);
    touch(c, t.id, true);
  }
  if (targets.length)
    audit({
      actor,
      action: 'campaign.reminded',
      entityType: 'campaigns',
      entityId: id,
      summary: `${targets.length} reminder(s)`,
    });
  return { sent: targets.length };
}

export function closeCampaign(id: string, actor: Actor, force = false) {
  const c = getCampaign(id);
  if (c.status === 'closed') return campaignDetail(id, true);
  if (c.status === 'draft') throw new HttpError(409, 'A draft is deleted, not closed');
  const h = handlerOf(c.kind);
  const open = h.openWork(c);
  if (open.length && !force)
    throw new HttpError(
      409,
      `The campaign still has open work: ${open.map((o) => o.en).join('; ')}. Close it anyway to record what is open.`,
    );
  tx(() => {
    run("UPDATE campaigns SET status = 'closed', closed_at = ? WHERE id = ?", now(), id);
    const results = {
      ...h.close(getCampaign(id), actor),
      ...(open.length ? { openAtClose: open.map((o) => o.en) } : {}),
    };
    run(
      'UPDATE campaigns SET results = ? WHERE id = ?',
      JSON.stringify({ ...resultsOf(getCampaign(id)), ...results }),
      id,
    );
    audit({
      actor,
      action: 'campaign.closed',
      entityType: 'campaigns',
      entityId: id,
      summary: c.title,
      details: results,
    });
  });
  return campaignDetail(id, true);
}

/**
 * Background work: followed groups, overdue items, reminders, and what each kind starts by itself. Campaigns of a
 * deleted record rest until it is restored. One that fails does not keep the others from being worked on.
 */
export function campaignHousekeeping(): void {
  const errors: unknown[] = [];
  const attempt = (work: () => void) => {
    try {
      work();
    } catch (err) {
      errors.push(err);
    }
  };
  for (const c of all<CampaignRow>(`SELECT * FROM campaigns c WHERE status = 'active'
    AND NOT EXISTS (SELECT 1 FROM records r WHERE r.id = c.record_id AND r.deleted_at IS NOT NULL)`))
    attempt(() => workOn(c));
  for (const h of handlers.values()) attempt(() => h.daily?.());
  if (errors.length)
    throw errors.length === 1
      ? errors[0]
      : new AggregateError(errors, `${errors.length} campaigns could not be worked on`);
}

function workOn(c: CampaignRow): void {
  const h = handlers.get(c.kind);
  if (!h) return;
  h.housekeeping?.(c);
  if (c.reminder_days <= 0) return;
  const before = new Date(Date.now() - c.reminder_days * 86_400_000).toISOString();
  const table = c.kind === 'access_review' ? 'campaign_reviewers' : 'campaign_items';
  const due = new Set(
    all<{ id: string }>(
      `SELECT id FROM ${table} WHERE campaign_id = ? AND reminders < 6 AND COALESCE(reminded_at, sent_at) <= ?`,
      c.id,
      before,
    ).map((x) => x.id),
  );
  for (const t of h.targets(c, true).filter((x) => due.has(x.id))) {
    deliver(c, t, true);
    touch(c, t.id, true);
  }
}

// ----- tokens and "mine" -----

export function byToken(token: string): { item?: ItemRow; reviewer?: ReviewerRow; campaign: CampaignRow } {
  const hash = sha256(token || '');
  const item = one<ItemRow>('SELECT * FROM campaign_items WHERE token_hash = ?', hash);
  if (item) return { item, campaign: getCampaign(item.campaign_id) };
  const reviewer = one<ReviewerRow>('SELECT * FROM campaign_reviewers WHERE token_hash = ?', hash);
  if (reviewer) {
    if (!reviewer.opened_at) run('UPDATE campaign_reviewers SET opened_at = ? WHERE id = ?', now(), reviewer.id);
    return { reviewer, campaign: getCampaign(reviewer.campaign_id) };
  }
  throw notFound('This link is not valid');
}

type MyItem = Pick<ItemRow, 'id' | 'status' | 'due_date' | 'done_at' | 'result'> &
  Pick<CampaignRow, 'title' | 'options'> & {
    campaign_id: string;
    campaign_due: string | null;
    campaign_status: CampaignRow['status'];
    training_id: string | null;
    ref: RecordRow['ref'] | null;
    training_title: string | null;
    url: string | null;
  };
type MyReviews = Pick<CampaignRow, 'id' | 'title' | 'due_date'> & { total: number; pending: number };

/** The open training items and the review lists of the signed-in user, for My work. */
export function mine(user: AuthUser) {
  const trainings = all<MyItem>(
    `SELECT i.id, i.status, i.due_date, i.done_at, i.result, c.id AS campaign_id, c.title, c.due_date AS campaign_due, c.status AS campaign_status, c.options, r.id AS training_id, r.ref, r.title AS training_title,
       json_extract(r.data, '$.url') AS url
     FROM campaign_items i JOIN campaigns c ON c.id = i.campaign_id LEFT JOIN records r ON r.id = c.record_id
     WHERE c.kind = 'training' AND i.user_id = ? AND c.status != 'draft' AND (r.id IS NULL OR r.deleted_at IS NULL)
       AND ((i.status IN ('assigned', 'overdue') AND c.status = 'active') OR (i.status IN ('completed', 'failed') AND i.done_at >= ?))
       AND COALESCE(json_extract(c.options, '$.phishing'), 0) = 0
     ORDER BY CASE WHEN i.status IN ('assigned', 'overdue') THEN 0 ELSE 1 END, COALESCE(i.due_date, c.due_date), i.done_at DESC LIMIT 100`,
    user.id,
    startOfDay(addMonths(today(), -24)),
  ).map((x) => {
    const o = parse<CampaignOptions>(x.options, {});
    const due = x.due_date ?? x.campaign_due;
    return {
      id: x.id,
      campaignId: x.campaign_id,
      title: x.training_title ?? x.title,
      ref: x.ref,
      trainingId: x.training_id,
      url: x.url,
      status: x.status,
      due,
      overdue: x.status === 'overdue' || (x.status === 'assigned' && !!due && due < today()),
      completedOn: parse<{ completed_on?: string }>(x.result, {}).completed_on ?? null,
      selfDeclare: o.selfDeclare !== false,
    };
  });
  const reviews = all<MyReviews>(
    `SELECT c.id, c.title, c.due_date, COUNT(i.id) AS total, SUM(CASE WHEN i.status = 'pending' THEN 1 ELSE 0 END) AS pending
     FROM campaign_reviewers rv JOIN campaigns c ON c.id = rv.campaign_id JOIN campaign_items i ON i.reviewer_id = rv.id
     WHERE rv.user_id = ? AND c.status = 'active' GROUP BY c.id ORDER BY c.due_date`,
    user.id,
  ).map((x) => ({ ...x, overdue: !!x.due_date && x.due_date < today() && x.pending > 0 }));
  return { trainings, reviews };
}

// ----- shared helpers for the kinds -----

/** Stores a file on a record, as an upload would, for example the list of a closed campaign on its evidence. */
export function attachFile(
  recordId: string,
  filename: string,
  mime: string,
  content: string | Buffer,
  by: string | null,
): string {
  const buf = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
  const id = uuid();
  fs.writeFileSync(path.join(config.filesDir, id), buf, { mode: 0o600 });
  run(
    'INSERT INTO attachments (id, record_id, filename, mime, size, sha256, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?)',
    id,
    recordId,
    filename.slice(0, 200),
    mime,
    buf.length,
    sha256(buf),
    by,
    now(),
  );
  return id;
}

export function csvOf(head: string[], rows: unknown[][]): string {
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\ufeff' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}

/** The controls a record is linked to, in either direction and by any relation. */
export function linkedControls(recordId: string): string[] {
  return all<{ id: string }>(
    `SELECT r.id FROM links l JOIN records r ON r.id = CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END
     WHERE (l.a_id = ? OR l.b_id = ?) AND r.module = 'controls' AND r.deleted_at IS NULL`,
    recordId,
    recordId,
    recordId,
  ).map((r) => r.id);
}

export const MONTHS: Record<string, number> = { quarterly: 3, half_yearly: 6, yearly: 12, two_years: 24 };
