/**
 * Policy versions and acknowledgement campaigns. Approving a policy freezes its text as a version. A campaign asks
 * people to confirm that they have read one version: members of groups (also groups synced from Entra ID), single
 * users, and people outside the organisation by name and email. Everyone gets a personal link; signed-in users can
 * also confirm in the application. Each confirmation is sealed, like a signed form.
 */
import { all, one, parse, run, tx } from '../db.js';
import { config } from '../config.js';
import { canonical, hmac, now, sha256, uuid } from '../crypto.js';
import { HttpError, badRequest, isEmail, notFound, systemActor, type Actor, type AuthUser } from '../http.js';
import { audit } from './audit.js';
import { subscribe, type AppEvent } from './events.js';
import { enqueueMail } from './mail.js';
import { getRecord, type Rec } from './records.js';
import { getSettings, productName } from './settings.js';

type Locale = 'en' | 'de';
type Version = { id: string; record_id: string; version: string; title: string; summary: string; content: string; content_hash: string; approved_by: string | null; created_at: string };
type Person = { user_id: string | null; name: string; email: string; external: boolean; locale?: string | null };
export type Audience = { groups: string[]; users: string[]; externals: { name: string; email: string }[] };

const today = () => new Date().toISOString().slice(0, 10);
const swissDate = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

// ----- versions -----

/** Freezes the current text of a policy. The same text under the same version number is stored once. */
export function snapshotPolicy(policy: Rec, approvedBy: string | null): Version {
  const body = { title: policy.title, version: String(policy.data.version ?? ''), summary: String(policy.data.summary ?? ''), content: String(policy.data.content ?? '') };
  const hash = sha256(canonical(body));
  const existing = one<Version>('SELECT * FROM policy_versions WHERE record_id = ? AND content_hash = ?', policy.id, hash);
  if (existing) return existing;
  const id = uuid();
  run('INSERT INTO policy_versions (id, record_id, version, title, summary, content, content_hash, approved_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    id, policy.id, body.version, body.title, body.summary, body.content, hash, approvedBy, now());
  return one<Version>('SELECT * FROM policy_versions WHERE id = ?', id)!;
}

function onEvent(e: AppEvent): void {
  if (e.type !== 'record.created' && e.type !== 'record.updated') return;
  if (e.record.module !== 'policies' || e.record.status !== 'approved') return;
  const by = e.actorId ? one<{ name: string }>('SELECT name FROM users WHERE id = ?', e.actorId)?.name ?? null : null;
  snapshotPolicy(e.record, by);
}

let ready = false;
export function initAcknowledgements(): void {
  if (!ready) { subscribe(onEvent); ready = true; }
}

export function versionsOf(policyId: string) {
  return all<any>(
    `SELECT v.id, v.version, v.title, v.approved_by, v.created_at, v.content_hash,
       (SELECT COUNT(*) FROM ack_campaigns c WHERE c.version_id = v.id) AS campaigns
     FROM policy_versions v WHERE v.record_id = ? ORDER BY v.created_at DESC`, policyId);
}

export function getVersion(policyId: string, versionId: string): Version {
  const v = one<Version>('SELECT * FROM policy_versions WHERE id = ? AND record_id = ?', versionId, policyId);
  if (!v) throw notFound('Version not found');
  return v;
}

// ----- audience -----

function cleanAudience(input: any): Audience {
  const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : []);
  const externals: Audience['externals'] = [];
  for (const raw of Array.isArray(input?.externals) ? input.externals : []) {
    const email = String(raw?.email ?? '').trim().toLowerCase();
    if (!email) continue;
    if (!isEmail(email)) throw badRequest(`"${email}" is not an email address`);
    if (!externals.some((x) => x.email === email)) externals.push({ name: String(raw?.name ?? '').trim().slice(0, 200), email });
  }
  if (externals.length > 2000) throw badRequest('At most 2000 external recipients per campaign');
  return { groups: ids(input?.groups), users: ids(input?.users), externals };
}

/** Turns groups, users and external addresses into one list of people, each address once. */
function resolve(a: Audience): Person[] {
  const people = new Map<string, Person>();
  const add = (p: Person) => { const k = p.email.toLowerCase(); if (!people.has(k) || (people.get(k)!.external && !p.external)) people.set(k, p); };
  const marks = (xs: string[]) => xs.map(() => '?').join(',');
  if (a.groups.length) {
    for (const u of all<any>(`SELECT DISTINCT u.id, u.name, u.email, u.locale FROM group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id IN (${marks(a.groups)}) AND u.active = 1`, ...a.groups)) {
      add({ user_id: u.id, name: u.name, email: u.email, external: false, locale: u.locale });
    }
  }
  if (a.users.length) {
    for (const u of all<any>(`SELECT id, name, email, locale FROM users WHERE id IN (${marks(a.users)}) AND active = 1`, ...a.users)) add({ user_id: u.id, name: u.name, email: u.email, external: false, locale: u.locale });
  }
  for (const x of a.externals) {
    // An address that belongs to a user is that user, so they can also confirm after signing in.
    const u = one<any>('SELECT id, name, email, locale FROM users WHERE email = ? AND active = 1', x.email);
    add(u ? { user_id: u.id, name: u.name, email: u.email, external: false, locale: u.locale } : { user_id: null, name: x.name, email: x.email, external: true });
  }
  return [...people.values()];
}

// ----- mail -----

/** The personal link is derived from the recipient and the server secret, so a reminder can carry the same link. */
const tokenOf = (recipientId: string) => hmac(`acknowledgement:${recipientId}`);
const linkOf = (recipientId: string) => `${config.baseUrl}/a/${tokenOf(recipientId)}`;

function sendRequest(c: any, v: Version, r: { id: string; name: string; email: string; locale?: string | null }, reminder: boolean): void {
  const s = getSettings();
  const org = s.general.orgName || productName();
  const locale: Locale = r.locale === 'de' || r.locale === 'en' ? r.locale : s.general.locale;
  const version = v.version ? (locale === 'de' ? ` (Version ${v.version})` : ` (version ${v.version})`) : '';
  const lines = locale === 'de'
    ? [
      r.name ? `Guten Tag ${r.name}` : 'Guten Tag',
      reminder ? `Ihre Bestätigung für "${v.title}"${version} steht noch aus.` : `${org} bittet Sie, "${v.title}"${version} zu lesen und die Kenntnisnahme zu bestätigen.`,
      c.message || '',
      c.due_date ? `Bitte bestätigen Sie bis am ${swissDate(c.due_date)}.` : '',
      'Der Link ist persönlich. Bitte leiten Sie ihn nicht weiter.',
      `Freundliche Grüsse\n${org}`,
    ]
    : [
      r.name ? `Hello ${r.name},` : 'Hello,',
      reminder ? `Your confirmation for "${v.title}"${version} is still open.` : `${org} asks you to read "${v.title}"${version} and to confirm that you have done so.`,
      c.message || '',
      c.due_date ? `Please confirm by ${c.due_date}.` : '',
      'The link is personal. Please do not forward it.',
      `Kind regards\n${org}`,
    ];
  const subject = locale === 'de' ? `${reminder ? 'Erinnerung: ' : ''}Kenntnisnahme "${v.title}"` : `${reminder ? 'Reminder: ' : ''}Please acknowledge "${v.title}"`;
  enqueueMail(r.email, `${org}: ${subject}`, lines.filter(Boolean).join('\n\n'), { label: locale === 'de' ? 'Lesen und bestätigen' : 'Read and acknowledge', url: linkOf(r.id) });
}

function addRecipients(c: any, v: Version, people: Person[]): number {
  let added = 0;
  for (const p of people) {
    if (one('SELECT 1 FROM ack_recipients WHERE campaign_id = ? AND email = ?', c.id, p.email)) continue;
    const id = uuid();
    run('INSERT INTO ack_recipients (id, campaign_id, user_id, name, email, external, token_hash, status, sent_at) VALUES (?,?,?,?,?,?,?,?,?)',
      id, c.id, p.user_id, p.name, p.email, p.external ? 1 : 0, sha256(tokenOf(id)), 'pending', now());
    sendRequest(c, v, { id, ...p }, false);
    added++;
  }
  return added;
}

// ----- campaigns -----

function getCampaign(id: string) {
  const c = one<any>('SELECT * FROM ack_campaigns WHERE id = ?', id);
  if (!c) throw notFound('Campaign not found');
  return c;
}

const COUNTS = `(SELECT COUNT(*) FROM ack_recipients r WHERE r.campaign_id = c.id) AS total,
  (SELECT COUNT(*) FROM ack_recipients r WHERE r.campaign_id = c.id AND r.status = 'acknowledged') AS acknowledged`;
const LIST = `SELECT c.id, c.policy_id, c.version_id, c.message, c.due_date, c.reminder_days, c.follow_groups, c.status, c.created_at, c.closed_at, c.audience,
  p.ref AS policy_ref, p.title AS policy_title, v.version, v.title AS version_title, u.name AS created_by_name, ${COUNTS}
  FROM ack_campaigns c JOIN records p ON p.id = c.policy_id JOIN policy_versions v ON v.id = c.version_id LEFT JOIN users u ON u.id = c.created_by`;

function shape(c: any) {
  const { audience, ...rest } = c;
  return {
    ...rest, follow_groups: !!c.follow_groups, audience: parse<Audience>(audience, { groups: [], users: [], externals: [] }),
    pending: c.total - c.acknowledged, rate: c.total ? Math.round((100 * c.acknowledged) / c.total) : 0,
    overdue: c.status === 'active' && !!c.due_date && c.due_date < today() && c.acknowledged < c.total,
  };
}

export function listCampaigns(policyId?: string) {
  return (policyId ? all<any>(`${LIST} WHERE c.policy_id = ? ORDER BY c.created_at DESC`, policyId) : all<any>(`${LIST} WHERE p.deleted_at IS NULL ORDER BY c.created_at DESC`)).map(shape);
}

export type CampaignInput = { policyId?: unknown; message?: unknown; dueDate?: unknown; reminderDays?: unknown; followGroups?: unknown; groups?: unknown; users?: unknown; externals?: unknown };

export function createCampaign(input: CampaignInput, actor: Actor) {
  const policy = getRecord(String(input.policyId ?? ''), 'policies');
  if (policy.status !== 'approved') throw new HttpError(409, 'Only an approved policy can be sent for acknowledgement');
  const due = input.dueDate ? String(input.dueDate) : null;
  if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) throw badRequest('dueDate must be a date (YYYY-MM-DD)');
  const reminderDays = input.reminderDays === undefined ? 7 : Number(input.reminderDays);
  if (!Number.isInteger(reminderDays) || reminderDays < 0 || reminderDays > 90) throw badRequest('reminderDays must be a whole number between 0 and 90');
  const audience = cleanAudience(input);
  const people = resolve(audience);
  if (!people.length) throw badRequest('Nobody would receive this request. Choose a group with members, a user or add an external address.');
  const id = uuid();
  tx(() => {
    const version = snapshotPolicy(policy, null);
    run('INSERT INTO ack_campaigns (id, policy_id, version_id, message, due_date, reminder_days, audience, follow_groups, status, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      id, policy.id, version.id, String(input.message ?? '').trim().slice(0, 3000), due, reminderDays, JSON.stringify(audience), input.followGroups === false ? 0 : 1, 'active', actor.id, now());
    const n = addRecipients(getCampaign(id), version, people);
    audit({ actor, action: 'acknowledgement.requested', entityType: 'policies', entityId: policy.id, summary: `${policy.ref} ${version.version || ''}: ${n} recipient(s)`.replace('  ', ' '), details: { campaign: id } });
  });
  return campaignDetail(id);
}

function sealOf(r: { id: string; campaign_id: string; email: string; acknowledged_at: string; ack: string }, contentHash: string): string {
  const a = parse<any>(r.ack, {});
  return hmac(canonical({ id: r.id, campaign: r.campaign_id, email: r.email.toLowerCase(), content: contentHash, at: r.acknowledged_at, name: a.name, method: a.method, ip: a.ip }));
}

export function campaignDetail(id: string) {
  const c = one<any>(`${LIST} WHERE c.id = ?`, id);
  if (!c) throw notFound('Campaign not found');
  const hash = one<{ content_hash: string }>('SELECT content_hash FROM policy_versions WHERE id = ?', c.version_id)!.content_hash;
  const recipients = all<any>('SELECT * FROM ack_recipients WHERE campaign_id = ? ORDER BY status DESC, name, email', id).map((r) => {
    const a = parse<any>(r.ack, null);
    return {
      id: r.id, user_id: r.user_id, name: r.name, email: r.email, external: !!r.external, status: r.status, sent_at: r.sent_at, reminded_at: r.reminded_at, reminders: r.reminders,
      opened_at: r.opened_at, acknowledged_at: r.acknowledged_at, method: a?.method ?? null, signedAs: a?.name ?? null, ip: a?.ip ?? null, seal: r.seal,
      sealValid: r.status === 'acknowledged' ? sealOf(r, hash) === r.seal : null,
    };
  });
  const groups = c.audience ? parse<Audience>(c.audience, { groups: [], users: [], externals: [] }).groups : [];
  const groupNames = groups.length ? all<{ name: string }>(`SELECT name FROM groups WHERE id IN (${groups.map(() => '?').join(',')}) ORDER BY name`, ...groups).map((g) => g.name) : [];
  return { ...shape(c), groupNames, recipients };
}

export function closeCampaign(id: string, actor: Actor) {
  const c = getCampaign(id);
  if (c.status === 'active') {
    run("UPDATE ack_campaigns SET status = 'closed', closed_at = ? WHERE id = ?", now(), id);
    audit({ actor, action: 'acknowledgement.closed', entityType: 'policies', entityId: c.policy_id, summary: 'Acknowledgement campaign closed', details: { campaign: id } });
  }
  return campaignDetail(id);
}

export function extendCampaign(id: string, input: CampaignInput, actor: Actor) {
  const c = getCampaign(id);
  if (c.status !== 'active') throw new HttpError(409, 'This campaign is closed');
  const extra = cleanAudience(input);
  const current = parse<Audience>(c.audience, { groups: [], users: [], externals: [] });
  const merged: Audience = {
    groups: [...new Set([...current.groups, ...extra.groups])], users: [...new Set([...current.users, ...extra.users])],
    externals: [...current.externals, ...extra.externals.filter((x) => !current.externals.some((y) => y.email === x.email))],
  };
  const version = one<Version>('SELECT * FROM policy_versions WHERE id = ?', c.version_id)!;
  const n = tx(() => {
    run('UPDATE ack_campaigns SET audience = ? WHERE id = ?', JSON.stringify(merged), id);
    const people = resolve(extra);
    // Adding somebody by hand takes back an earlier removal.
    for (const p of people) run('DELETE FROM ack_excluded WHERE campaign_id = ? AND email = ?', id, p.email);
    return addRecipients(c, version, people);
  });
  audit({ actor, action: 'acknowledgement.extended', entityType: 'policies', entityId: c.policy_id, summary: `${n} recipient(s) added`, details: { campaign: id } });
  return campaignDetail(id);
}

export function removeRecipient(campaignId: string, recipientId: string, actor: Actor) {
  const r = one<any>('SELECT * FROM ack_recipients WHERE id = ? AND campaign_id = ?', recipientId, campaignId);
  if (!r) throw notFound('Recipient not found');
  if (r.status === 'acknowledged') throw new HttpError(409, 'A confirmation that was given cannot be removed');
  const c = getCampaign(campaignId);
  tx(() => {
    run('DELETE FROM ack_recipients WHERE id = ?', r.id);
    // Remembered, so the background job that follows the groups does not add and write to the person again.
    run('INSERT OR IGNORE INTO ack_excluded (campaign_id, email) VALUES (?,?)', campaignId, r.email);
  });
  audit({ actor, action: 'acknowledgement.recipient_removed', entityType: 'policies', entityId: c.policy_id, summary: r.email, details: { campaign: campaignId } });
  return campaignDetail(campaignId);
}

/** Sends a reminder to one pending recipient, or to all of them. */
export function remind(campaignId: string, recipientId: string | null, actor: Actor): { sent: number } {
  const c = getCampaign(campaignId);
  if (c.status !== 'active') throw new HttpError(409, 'This campaign is closed');
  const version = one<Version>('SELECT * FROM policy_versions WHERE id = ?', c.version_id)!;
  const rows = all<any>(
    `SELECT r.*, u.locale, u.active FROM ack_recipients r LEFT JOIN users u ON u.id = r.user_id WHERE r.campaign_id = ? AND r.status = 'pending' ${recipientId ? 'AND r.id = ?' : ''}`,
    ...(recipientId ? [campaignId, recipientId] : [campaignId])).filter((r) => r.user_id === null || r.active === 1);
  for (const r of rows) {
    sendRequest(c, version, r, true);
    run('UPDATE ack_recipients SET reminded_at = ?, reminders = reminders + 1 WHERE id = ?', now(), r.id);
  }
  if (rows.length) audit({ actor, action: 'acknowledgement.reminded', entityType: 'policies', entityId: c.policy_id, summary: `${rows.length} reminder(s)`, details: { campaign: campaignId } });
  return { sent: rows.length };
}

/** Background work: people who joined a group since the campaign started are added, and reminders go out. */
export function acknowledgementHousekeeping(): void {
  for (const c of all<any>("SELECT c.* FROM ack_campaigns c JOIN records p ON p.id = c.policy_id WHERE c.status = 'active' AND p.deleted_at IS NULL")) {
    const audience = parse<Audience>(c.audience, { groups: [], users: [], externals: [] });
    const version = one<Version>('SELECT * FROM policy_versions WHERE id = ?', c.version_id)!;
    if (c.follow_groups && audience.groups.length) {
      const removed = new Set(all<{ email: string }>('SELECT email FROM ack_excluded WHERE campaign_id = ?', c.id).map((x) => x.email.toLowerCase()));
      const n = addRecipients(c, version, resolve({ groups: audience.groups, users: [], externals: [] }).filter((p) => !removed.has(p.email.toLowerCase())));
      if (n) audit({ actor: systemActor, action: 'acknowledgement.extended', entityType: 'policies', entityId: c.policy_id, summary: `${n} new group member(s) added`, details: { campaign: c.id } });
    }
    if (c.reminder_days > 0) {
      const before = new Date(Date.now() - c.reminder_days * 86_400_000).toISOString();
      const due = all<any>(
        `SELECT r.*, u.locale, u.active FROM ack_recipients r LEFT JOIN users u ON u.id = r.user_id
         WHERE r.campaign_id = ? AND r.status = 'pending' AND r.reminders < 6 AND COALESCE(r.reminded_at, r.sent_at) <= ?`, c.id, before).filter((r) => r.user_id === null || r.active === 1);
      for (const r of due) {
        sendRequest(c, version, r, true);
        run('UPDATE ack_recipients SET reminded_at = ?, reminders = reminders + 1 WHERE id = ?', now(), r.id);
      }
    }
  }
}

// ----- reading and confirming -----

function view(r: any) {
  const c = getCampaign(r.campaign_id);
  const v = one<Version>('SELECT * FROM policy_versions WHERE id = ?', c.version_id)!;
  const s = getSettings();
  return {
    id: r.id, status: r.status, closed: c.status !== 'active', name: r.name, message: c.message, dueDate: c.due_date, acknowledgedAt: r.acknowledged_at,
    signedAs: parse<any>(r.ack, null)?.name ?? null, seal: r.seal, orgName: s.general.orgName || productName(), locale: s.general.locale,
    policy: { title: v.title, version: v.version, summary: v.summary, content: v.content },
  };
}

function byToken(token: string) {
  const r = one<any>('SELECT * FROM ack_recipients WHERE token_hash = ?', sha256(token || ''));
  if (!r) throw notFound('This link is not valid');
  return r;
}

function confirm(r: any, name: string, method: 'link' | 'session', meta: { ip: string; userAgent: string }) {
  if (r.status === 'acknowledged') throw new HttpError(409, 'You have already confirmed this');
  const c = getCampaign(r.campaign_id);
  if (c.status !== 'active') throw new HttpError(410, 'This request has been closed');
  const hash = one<{ content_hash: string }>('SELECT content_hash FROM policy_versions WHERE id = ?', c.version_id)!.content_hash;
  const ts = now();
  const ack = JSON.stringify({ name, method, ip: meta.ip, userAgent: meta.userAgent.slice(0, 300) });
  const seal = sealOf({ id: r.id, campaign_id: r.campaign_id, email: r.email, acknowledged_at: ts, ack }, hash);
  run("UPDATE ack_recipients SET status = 'acknowledged', acknowledged_at = ?, ack = ?, seal = ? WHERE id = ?", ts, ack, seal, r.id);
  audit({ actor: { id: r.user_id, label: method === 'session' ? name : `${name} (personal link)`, ip: meta.ip }, action: 'acknowledgement.given', entityType: 'policies', entityId: c.policy_id,
    summary: `${name} <${r.email}>`, details: { campaign: c.id, seal } });
  return { seal, acknowledgedAt: ts };
}

export function publicView(token: string) {
  const r = byToken(token);
  if (!r.opened_at) run('UPDATE ack_recipients SET opened_at = ? WHERE id = ?', now(), r.id);
  return view(r);
}

export function publicConfirm(token: string, body: { name?: unknown; confirm?: unknown }, meta: { ip: string; userAgent: string }) {
  const r = byToken(token);
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 200) : '';
  if (!name) throw badRequest('Please enter your full name');
  if (body?.confirm !== true) throw badRequest('Please confirm that you have read and understood the document');
  return confirm(r, name, 'link', meta);
}

/** What the signed-in user still has to confirm, and what they confirmed lately. */
export function mine(user: AuthUser) {
  return all<any>(
    `SELECT r.id, r.status, r.acknowledged_at, c.due_date, c.status AS campaign_status, v.title, v.version FROM ack_recipients r
     JOIN ack_campaigns c ON c.id = r.campaign_id JOIN policy_versions v ON v.id = c.version_id JOIN records p ON p.id = c.policy_id
     WHERE r.user_id = ? AND p.deleted_at IS NULL AND ((r.status = 'pending' AND c.status = 'active') OR r.status = 'acknowledged') ORDER BY r.status DESC, c.due_date, r.acknowledged_at DESC LIMIT 100`, user.id,
  ).map((r) => ({ ...r, overdue: r.status === 'pending' && !!r.due_date && r.due_date < today() }));
}

function own(recipientId: string, user: AuthUser) {
  const r = one<any>('SELECT * FROM ack_recipients WHERE id = ? AND user_id = ?', recipientId, user.id);
  if (!r) throw notFound('Not found');
  return r;
}

export const mineView = (recipientId: string, user: AuthUser) => view(own(recipientId, user));
export const mineConfirm = (recipientId: string, user: AuthUser, body: { confirm?: unknown }, meta: { ip: string; userAgent: string }) => {
  if (body?.confirm !== true) throw badRequest('Please confirm that you have read and understood the document');
  return confirm(own(recipientId, user), user.name, 'session', meta);
};

export function campaignCsv(id: string): string {
  const c = campaignDetail(id);
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['name', 'email', 'external', 'status', 'sent_at', 'reminders', 'acknowledged_at', 'method', 'signed_as', 'ip', 'seal', 'seal_valid'];
  const rows = c.recipients.map((r: any) => [r.name, r.email, r.external ? 'yes' : 'no', r.status, r.sent_at, r.reminders, r.acknowledged_at, r.method, r.signedAs, r.ip, r.seal, r.sealValid === null ? '' : r.sealValid ? 'yes' : 'no']);
  return '\ufeff' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}
