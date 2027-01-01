/**
 * Document control (ISO/IEC 27001 7.5, A.5.1). A controlled document is edited as a draft (the record is the working
 * copy), submitted for review, approved by somebody who may approve it and did not write it, and then published as an
 * immutable version. At most one version per record is current; earlier ones are superseded, a retired one withdrawn.
 * Acknowledgements, exceptions, reports and the AI read the current version, not the working copy.
 *
 * Versions live in the table document_versions (kept under its old name, see db.ts) and every approval, retirement and
 * confirmation is a sealed decision (decisions.ts).
 */
import { dayOf, today } from '../day.js';
import fs from 'node:fs';
import path from 'node:path';
import { all, one, parse, run, tx } from '../db.js';
import { config } from '../config.js';
import { canonical, now, sha256, uuid } from '../crypto.js';
import { HttpError, badRequest, can, forbidden, notFound, type Actor, type AuthUser } from '../http.js';
import type { ModuleDef } from '../modules.js';
import { audit } from './audit.js';
import { decisionsOf, getDecision, recordDecision, revokeDecisions, type Decision } from './decisions.js';
import { notify, membersOf } from './inbox.js';
import { d3State, downloadD3, recheckNow, refsOf, type ExternalRef } from './integrations.js';
import { getModule, getRecord, updateRecord, type Rec, type RecData } from './records.js';
import { getSettings, type Approvers, type People } from './settings.js';
import { keepTemplateState, openPlaceholders, restoreTemplateState } from './templates.js';
import type { ApprovalRow } from '../rows.js';

export type VersionRow = {
  id: string;
  record_id: string;
  module: string;
  version: string;
  title: string;
  summary: string;
  content: string;
  content_hash: string;
  approved_by: string | null;
  approved_by_id: string | null;
  created_at: string;
  state: 'current' | 'superseded' | 'withdrawn';
  data: string;
  change_note: string;
  major: number;
  effective_from: string | null;
  decision_id: string | null;
  source: string;
  attachment_id: string | null;
};

/** The same day a year later; 29 February becomes 28 February. */
export const plusYear = (d: string) => `${Number(d.slice(0, 4)) + 1}${d.slice(4) === '-02-29' ? '-02-28' : d.slice(4)}`;

/** Version numbers count as the same when they differ only in a leading "v" or "version" or in trailing ".0". */
export const sameVersion = (a: unknown, b: unknown) => {
  const n = (v: unknown) => {
    const s = String(v ?? '')
      .trim()
      .toLowerCase()
      .replace(/^v(ersion)?\s*/, '');
    // Counted from the end. `replace(/(\.0)+$/, '')` starts over at every ".0" of a long run of them.
    let end = s.length;
    while (end >= 2 && s.startsWith('.0', end - 2)) end -= 2;
    return s.slice(0, end);
  };
  return n(a) === n(b);
};

type ControlledModule = ModuleDef & { controlled: NonNullable<ModuleDef['controlled']> };
export function controlledModule(key: string): ControlledModule {
  const mod = getModule(key);
  if (!mod.controlled) throw badRequest(`${key} is not a controlled document register`);
  return mod as ControlledModule;
}

/**
 * What a version's hash covers. For policies it is the same body as before document control, so the seals of
 * earlier acknowledgements stay valid.
 */
function bodyOf(mod: ModuleDef, title: string, data: RecData): Record<string, unknown> {
  const c = mod.controlled!;
  if (mod.key === 'policies')
    return {
      title,
      version: String(data.version ?? ''),
      summary: String(data.summary ?? ''),
      content: String(data.content ?? ''),
    };
  return Object.fromEntries(
    c.contentFields.filter((k) => k !== c.approvedOnField).map((k) => [k, k === 'title' ? title : (data[k] ?? null)]),
  );
}
const hashOf = (mod: ModuleDef, title: string, data: RecData) => sha256(canonical(bodyOf(mod, title, data)));

/**
 * The readable text kept with a published version. Policies have a summary and a content field; other controlled
 * registers (continuity plans) get their content fields written out as sections, so a version can be read and compared.
 */
export function versionText(mod: ModuleDef, data: RecData): { summary: string; content: string } {
  if (mod.key === 'policies') return { summary: String(data.summary ?? ''), content: String(data.content ?? '') };
  const c = mod.controlled!;
  const skip = new Set(['title', c.versionField, c.approvedOnField]);
  const parts = mod.fields
    .filter(
      (f) =>
        c.contentFields.includes(f.key) &&
        !skip.has(f.key) &&
        data[f.key] !== null &&
        data[f.key] !== undefined &&
        data[f.key] !== '',
    )
    .map((f) => {
      const v = data[f.key];
      const shown =
        f.type === 'select'
          ? (f.options?.find((o) => o.value === v)?.label.en ?? v)
          : f.type === 'boolean'
            ? v
              ? 'Yes'
              : 'No'
            : String(v);
      return `## ${f.label.en}\n\n${shown}`;
    });
  return { summary: '', content: parts.join('\n\n') };
}

export const currentVersion = (recordId: string) =>
  one<VersionRow>("SELECT * FROM document_versions WHERE record_id = ? AND state = 'current'", recordId) ?? null;
const published = (recordId: string) =>
  all<VersionRow>('SELECT * FROM document_versions WHERE record_id = ? ORDER BY created_at DESC, rowid DESC', recordId);

/** The fields of a version as it was approved. For policies the summary and content columns are the text; elsewhere the stored data is, and the columns only show it. */
function dataOf(mod: ModuleDef, v: VersionRow): RecData {
  return {
    ...parse<RecData>(v.data, {}),
    [mod.controlled?.versionField ?? 'version']: v.version,
    ...(mod.key === 'policies' ? { summary: v.summary, content: v.content } : {}),
  };
}

/** Whether the working copy says the same as a version. Only a new number is no change; another document type is one, although the hash of a policy leaves it out. */
function sameAs(mod: ModuleDef, rec: Rec, v: VersionRow): boolean {
  const c = mod.controlled!;
  if (hashOf(mod, rec.title, { ...rec.data, [c.versionField]: v.version }) !== v.content_hash) return false;
  const was = dataOf(mod, v);
  return c.contentFields
    .filter((k) => !['title', c.versionField, c.approvedOnField].includes(k))
    .every((k) => (rec.data[k] ?? '') === (was[k] ?? ''));
}

/** Whether a stored version still matches its hash and the sealed decision that published it. */
export function versionIntact(v: VersionRow): boolean {
  const mod = getModule(v.module);
  if (hashOf(mod, v.title, dataOf(mod, v)) !== v.content_hash) return false;
  if (!v.decision_id) return true;
  const d = getDecision(v.decision_id);
  return d.sealValid && d.statement.content_hash === v.content_hash && d.statement.version === v.version;
}

/** The last logged change of the record itself, leaving out comments and the like. */
const lastChange = (recordId: string): number =>
  one<{ v: number }>(
    "SELECT COALESCE(MAX(seq), 0) AS v FROM audit_log WHERE entity_id = ? AND action = 'record.updated'",
    recordId,
  )!.v;

/** The person who last changed the content of the working copy: they may not approve it (four eyes). */
function lastAuthor(rec: Rec, mod: ModuleDef): string | null {
  const fields = mod.controlled!.contentFields;
  for (const a of all<{ action: string; actor_id: string | null; details: string }>(
    "SELECT action, actor_id, details FROM audit_log WHERE entity_id = ? AND action IN ('record.updated', 'record.created') ORDER BY seq DESC LIMIT 500",
    rec.id,
  )) {
    if (a.action === 'record.created') return a.actor_id;
    const changes = parse<{ changes?: Record<string, unknown> }>(a.details, {}).changes ?? {};
    if (a.actor_id && fields.some((k) => k in changes)) return a.actor_id;
  }
  return rec.created_by;
}

const typeOf = (rec: Rec, mod: ModuleDef) =>
  mod.controlled!.typeField ? String(rec.data[mod.controlled!.typeField] ?? '') : '';
function peopleFor(map: Record<string, People>, type: string): People | null {
  const p = map[type] ?? map['*'];
  return p && (p.users.length || p.groups.length) ? p : null;
}
const inPeople = (p: People, user: AuthUser) =>
  p.users.includes(user.id) || p.groups.some((g) => user.groups.includes(g));

/** May this person approve, retire or confirm this document, and if not, why not. */
function mayApprove(
  rec: Rec,
  mod: ModuleDef,
  user: AuthUser,
): { ok: boolean; why?: 'permission' | 'approvers' | 'four_eyes' } {
  if (!can(user, `${mod.key}.approve`)) return { ok: false, why: 'permission' };
  const s = getSettings().documents;
  const approvers = peopleFor(s.approvers, typeOf(rec, mod));
  if (approvers && !inPeople(approvers, user)) return { ok: false, why: 'approvers' };
  return { ok: true };
}
function fourEyes(rec: Rec, mod: ModuleDef, user: AuthUser): boolean {
  return getSettings().documents.selfApproval || lastAuthor(rec, mod) !== user.id;
}

/**
 * Approval by all approvers. When the approvers of a document type are marked "all", every user named and one member of
 * every group named must approve before the version is published; each approval before the last is a sealed decision
 * of its own (document.approval_given). The last author does not count, unless self-approval is on, and neither do
 * users who are deactivated or groups without anybody left who could approve. A new submission or a return to draft
 * revokes the approvals given so far: they were given for that round.
 */
type Party = { kind: 'user' | 'group'; id: string; name: string; by: string | null; at: string | null };
const ROUND = 'document.approval_given';
function approvalRound(rec: Rec, mod: ModuleDef): { parties: Party[]; given: Decision[] } | null {
  const s = getSettings().documents;
  const set = peopleFor(s.approvers, typeOf(rec, mod)) as Approvers | null;
  if (!set?.all) return null;
  const author = s.selfApproval ? null : lastAuthor(rec, mod);
  const active = (id: string) => !!one('SELECT 1 FROM users WHERE id = ? AND active = 1', id);
  const given = decisionsOf(rec.id, ROUND)
    .filter((d) => d.kind === ROUND && !d.revoked_at)
    .reverse();
  const by = (match: (d: Decision) => boolean) => given.find(match) ?? null;
  const parties: Party[] = [];
  for (const id of set.users) {
    const u = id === author ? null : one<{ name: string }>('SELECT name FROM users WHERE id = ? AND active = 1', id);
    if (!u) continue;
    const d = by((x) => x.decided_by === id);
    parties.push({ kind: 'user', id, name: u.name, by: d?.decided_by_name ?? null, at: d?.decided_at ?? null });
  }
  for (const id of set.groups) {
    const g = one<{ name: string }>('SELECT name FROM groups WHERE id = ?', id);
    if (!g || !membersOf(id).some((m) => m !== author && active(m))) continue;
    const d = by((x) => Array.isArray(x.statement.groups) && (x.statement.groups as string[]).includes(id));
    parties.push({ kind: 'group', id, name: g.name, by: d?.decided_by_name ?? null, at: d?.decided_at ?? null });
  }
  return { parties, given };
}
/** The parties this person's approval would stand for. */
const covers = (p: Party, user: AuthUser) => (p.kind === 'user' ? p.id === user.id : user.groups.includes(p.id));

/** The next version numbers to offer: 2.1 → 2.2 (minor) and 3.0 (major). */
export function nextVersions(current: string | null | undefined): { minor: string; major: string } {
  const m = /^(\D*)(\d+)(?:\.(\d+))?/.exec(String(current ?? '').trim());
  if (!m) return { minor: '1.1', major: '1.0' };
  const [, pre, a, b] = m;
  return { minor: `${pre}${a}.${Number(b ?? 0) + 1}`, major: `${pre}${Number(a) + 1}.0` };
}

const sourceOf = (recordId: string): ExternalRef | null =>
  refsOf(recordId).find((r) => r.role === 'source' && r.source === 'd3') ?? null;
type Review = Pick<
  ApprovalRow,
  'id' | 'status' | 'comment' | 'created_at' | 'decided_at' | 'assignee_user_id' | 'assignee_group_id'
> & { assignee: string | null; group_name: string | null; decided_by_name: string | null };
const reviewsOf = (recordId: string) =>
  all<Review>(
    `SELECT a.id, a.status, a.comment, a.created_at, a.decided_at, a.assignee_user_id, a.assignee_group_id, u.name AS assignee, g.name AS group_name, d.name AS decided_by_name
   FROM approvals a LEFT JOIN users u ON u.id = a.assignee_user_id LEFT JOIN groups g ON g.id = a.assignee_group_id LEFT JOIN users d ON d.id = a.decided_by
   WHERE a.record_id = ? AND a.kind = 'document_review' ORDER BY a.created_at DESC`,
    recordId,
  );

function versionView(v: VersionRow) {
  return {
    id: v.id,
    version: v.version,
    title: v.title,
    state: v.state,
    major: !!v.major,
    change_note: v.change_note,
    approved_by: v.approved_by,
    created_at: v.created_at,
    effective_from: v.effective_from,
    source: parse<Record<string, unknown>>(v.source, {}),
    attachment_id: v.attachment_id,
    intact: versionIntact(v),
    campaigns: one<{ n: number }>('SELECT COUNT(*) AS n FROM ack_campaigns WHERE version_id = ?', v.id)!.n,
  };
}

/** Everything the document card shows, and what this person may do. */
export function documentState(module: string, recordId: string, user: AuthUser) {
  const mod = controlledModule(module);
  const rec = getRecord(recordId, module);
  const current = currentVersion(rec.id);
  const may = mayApprove(rec, mod, user);
  const own = !fourEyes(rec, mod, user);
  const edit = can(user, `${mod.key}.update`);
  const source = sourceOf(rec.id);
  const versions = published(rec.id);
  const round = rec.status === 'review' ? approvalRound(rec, mod) : null;
  const mine = !!round?.given.some((d) => d.decided_by === user.id);
  const first = round?.given[0]?.statement;
  return {
    status: rec.status,
    current: current ? versionView(current) : null,
    versions: versions.map(versionView),
    working: {
      version: rec.data[mod.controlled.versionField] ?? null,
      changed: !!current && hashOf(mod, rec.title, rec.data) !== current.content_hash,
    },
    suggest: nextVersions(current?.version ?? (rec.data[mod.controlled.versionField] as string | undefined)),
    reviews: reviewsOf(rec.id),
    decisions: decisionsOf(rec.id, 'document.'),
    source: source
      ? {
          id: source.id,
          title: source.title,
          version: source.meta.version ?? null,
          state: d3State(source.meta.state),
          gone: !!source.gone_at,
        }
      : null,
    can: {
      submit: edit && rec.status === 'draft',
      withdraw: edit && rec.status === 'review',
      approve: may.ok && !own && !mine && rec.status === 'review',
      revise: edit && rec.status === 'approved',
      discard: edit && rec.status === 'draft' && !!current,
      retire: may.ok && rec.status === 'approved',
      confirm: may.ok && rec.status === 'approved' && !!current,
    },
    blocked: !may.ok ? may.why : own && rec.status === 'review' ? 'four_eyes' : mine ? 'approved_already' : null,
    // With "all approvers": who must approve, who did, and the terms the first approver set, which the others confirm.
    approval: round
      ? {
          parties: round.parties.map(({ kind, name, by, at }) => ({ kind, name, by, at })),
          last: !mine && round.parties.every((p) => p.by || covers(p, user)),
          terms: first
            ? {
                version: first.version,
                changeNote: first.change_note,
                major: first.major,
                effectiveFrom: first.effective_from,
              }
            : null,
        }
      : null,
  };
}

/** Draft to review. The reviewers set for the document type each get a review in "My work". */
export function submitForReview(
  module: string,
  recordId: string,
  input: { note?: unknown },
  user: AuthUser,
  actor: Actor,
) {
  const mod = controlledModule(module);
  const rec = getRecord(recordId, module);
  if (!can(user, `${mod.key}.update`)) throw forbidden();
  if (rec.status !== 'draft') throw new HttpError(409, 'Only a draft can be submitted for review');
  const current = currentVersion(rec.id);
  if (current && sameAs(mod, rec, current))
    throw new HttpError(
      409,
      'The draft is the same as the version in force. Change it first, or discard the revision.',
    );
  const open = openPlaceholders(rec);
  if (open.length)
    throw new HttpError(
      409,
      `The template has placeholders that are still to be filled in: ${open.slice(0, 5).join(' · ')}${open.length > 5 ? ` · and ${open.length - 5} more` : ''}`,
    );
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 3000) : '';
  const reviewers = peopleFor(getSettings().documents.reviewers, typeOf(rec, mod));
  tx(() => {
    updateRecord(rec.id, { status: 'review' }, actor, { decided: true });
    run(
      "UPDATE approvals SET status = 'cancelled' WHERE record_id = ? AND kind = 'document_review' AND status = 'pending'",
      rec.id,
    );
    revokeDecisions(rec.id, ROUND, actor);
    const title = `Review ${rec.ref} ${rec.title}`.slice(0, 300);
    const assignees: [string | null, string | null][] = [
      ...(reviewers?.users ?? []).filter((u) => u !== user.id).map((u) => [u, null] as [string, null]),
      ...(reviewers?.groups ?? []).map((g) => [null, g] as [null, string]),
    ];
    for (const [u, g] of assignees) {
      run(
        "INSERT INTO approvals (id, run_id, step_index, record_id, title, description, assignee_user_id, assignee_group_id, status, created_at, kind) VALUES (?,NULL,NULL,?,?,?,?,?,'pending',?,'document_review')",
        uuid(),
        rec.id,
        title,
        note,
        u,
        g,
        now(),
      );
    }
    const people = assignees.flatMap(([u, g]) => (u ? [u] : membersOf(g!)));
    notify(people, {
      kind: 'approval',
      title,
      ref: rec.ref,
      link: `/m/${mod.key}/${rec.id}`,
      recordId: rec.id,
      actorId: user.id,
    });
    audit({
      actor,
      action: 'document.submitted',
      entityType: mod.key,
      entityId: rec.id,
      summary: `${rec.ref} submitted for review${assignees.length ? ` (${assignees.length} reviewer${assignees.length > 1 ? 's' : ''})` : ''}`,
      details: { note },
    });
  });
  return documentState(module, rec.id, user);
}

/** Back from review to draft, by the editor (withdraw) or because a reviewer asked for changes. */
export function backToDraft(module: string, recordId: string, user: AuthUser, actor: Actor, reason = '') {
  const mod = controlledModule(module);
  const rec = getRecord(recordId, module);
  if (rec.status !== 'review') throw new HttpError(409, 'The document is not in review');
  tx(() => {
    run(
      "UPDATE approvals SET status = 'cancelled' WHERE record_id = ? AND kind = 'document_review' AND status = 'pending'",
      rec.id,
    );
    revokeDecisions(rec.id, ROUND, actor);
    updateRecord(rec.id, { status: 'draft' }, actor, { decided: true });
    audit({
      actor,
      action: reason ? 'document.changes_requested' : 'document.withdrawn',
      entityType: mod.key,
      entityId: rec.id,
      summary: `${rec.ref} back to draft`,
      details: reason ? { reason } : undefined,
    });
  });
  return documentState(module, rec.id, user);
}

/** Called when a review in "My work" is decided. Asking for changes sends the document back to draft. */
export function reviewDecided(
  approval: { record_id: string | null },
  decision: 'approved' | 'rejected',
  comment: string,
  user: AuthUser,
): void {
  if (!approval.record_id || decision !== 'rejected') return;
  const rec = one<{ module: string; status: string }>(
    'SELECT module, status FROM records WHERE id = ? AND deleted_at IS NULL',
    approval.record_id,
  );
  if (!rec || rec.status !== 'review' || !getModule(rec.module).controlled) return;
  backToDraft(rec.module, approval.record_id, user, { id: user.id, label: user.name }, comment || 'Changes requested');
}

export type ApproveInput = {
  version?: unknown;
  changeNote?: unknown;
  major?: unknown;
  effectiveFrom?: unknown;
  override?: unknown;
};

/**
 * Review to approved: publishes the working copy as the new current version. With a d.3 source document, d.3 is read
 * once more: its version must be the one approved and it must be released, unless the approver gives a reason to
 * override. With "freeze source copy" switched on, the file is copied from d.3 and kept with the version.
 */
export async function approveDocument(
  module: string,
  recordId: string,
  input: ApproveInput,
  user: AuthUser,
  actor: Actor,
) {
  const mod = controlledModule(module);
  const c = mod.controlled;
  let rec = getRecord(recordId, module);
  const may = mayApprove(rec, mod, user);
  if (!may.ok)
    throw forbidden(
      may.why === 'approvers'
        ? 'Only the approvers set for this document type may approve it'
        : 'You may not approve documents in this register',
    );
  if (!fourEyes(rec, mod, user)) throw forbidden('Somebody other than the last author must approve the document');
  if (rec.status !== 'review') throw new HttpError(409, 'Only a document in review can be approved');
  const round = approvalRound(rec, mod);
  if (round?.given.some((d) => d.decided_by === user.id))
    throw new HttpError(409, 'You approved this version already. It is published when all approvers have approved it.');
  const first = round?.given[0]?.statement;
  if (first) {
    // Those who approve after the first confirm what the first approved: the same number, note and date.
    if (
      input.version !== undefined &&
      input.version !== null &&
      String(input.version).trim() &&
      !sameVersion(input.version, first.version)
    )
      throw new HttpError(
        409,
        `Version ${first.version} was approved by the others. Approve the same version, or send the document back to draft.`,
      );
    input = {
      ...input,
      version: first.version,
      changeNote: first.change_note,
      major: first.major,
      effectiveFrom: first.effective_from,
    };
  }
  const version = String(input.version ?? rec.data[c.versionField] ?? '').trim();
  if (!version || version.length > 40) throw badRequest('version: give the version number, at most 40 characters');
  if (published(rec.id).some((v) => sameVersion(v.version, version)))
    throw badRequest(`version: ${version} was published already. Give a new number.`);
  const changeNote = typeof input.changeNote === 'string' ? input.changeNote.trim().slice(0, 4000) : '';
  const major = input.major !== false;
  const effectiveFrom = typeof input.effectiveFrom === 'string' && input.effectiveFrom ? input.effectiveFrom : today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) throw badRequest('effectiveFrom must be a date (YYYY-MM-DD)');
  // The version is in force as soon as it is published, so it cannot say that it applies only later.
  if (effectiveFrom > today())
    throw badRequest('effectiveFrom: a version is in force from its approval on, so the date cannot be in the future');
  const override = typeof input.override === 'string' ? input.override.trim().slice(0, 2000) : '';

  if (round) {
    const groups = round.parties.filter((p) => p.kind === 'group' && covers(p, user)).map((p) => p.id);
    const missing = round.parties.filter((p) => !p.by && !covers(p, user));
    if (missing.length) {
      const data = { ...rec.data, [c.versionField]: version, [c.approvedOnField]: effectiveFrom };
      tx(() => {
        recordDecision({
          kind: ROUND,
          recordId: rec.id,
          outcome: 'approved',
          reason: changeNote,
          by: { id: user.id, name: user.name },
          statement: {
            record: rec.id,
            ref: rec.ref,
            module: mod.key,
            title: rec.title,
            version,
            content_hash: hashOf(mod, rec.title, data),
            change_note: changeNote,
            major,
            effective_from: effectiveFrom,
            groups,
          },
        });
        audit({
          actor,
          action: 'document.approval_given',
          entityType: mod.key,
          entityId: rec.id,
          summary: `${rec.ref} version ${version} approved by ${user.name}, waiting for ${missing.map((p) => p.name).join(', ')}`,
        });
      });
      return { ...documentState(module, rec.id, user), offerCampaign: null, published: null };
    }
  }

  // What is approved is the document as it is now. Reading d.3 takes time, and it could be changed and submitted again meanwhile.
  const seen = lastChange(rec.id);

  // The d.3 source document, as d.3 has it now.
  const s = getSettings();
  let source: Record<string, unknown> = {};
  let frozen: { buf: Buffer; filename: string; mime: string } | null = null;
  const ref = sourceOf(rec.id);
  if (ref && s.integrations.d3.enabled) {
    const problems: string[] = [];
    let fresh: ExternalRef | null = null;
    if (s.documents.checkSource) {
      try {
        fresh = await recheckNow(ref.id);
      } catch (err) {
        problems.push(`d.3 could not be read: ${(err as Error | null)?.message ?? err}`);
      }
      if (fresh?.gone_at) problems.push('The source document no longer exists in d.3');
      else if (fresh) {
        if (fresh.meta.version && !sameVersion(fresh.meta.version, version))
          problems.push(`The source document has version ${fresh.meta.version} in d.3, not ${version}`);
        if (fresh.meta.state && d3State(fresh.meta.state) !== 'released')
          problems.push(`The source document is not released in d.3 (state ${fresh.meta.state})`);
      }
    }
    if (problems.length && override.length < 10)
      throw new HttpError(
        409,
        `${problems.join('. ')}. Fix it in d.3, or give a reason of at least 10 characters to approve anyway.`,
      );
    const r = fresh ?? ref;
    source = {
      reference: r.id,
      document: r.external_id,
      title: r.title,
      d3_version: r.meta.version ?? null,
      d3_state: r.meta.state ?? null,
      read_at: fresh ? now() : null,
      problems,
      override: problems.length ? override : null,
    };
    if (s.documents.freezeSource && !r.gone_at) {
      try {
        frozen = await downloadD3(r.url || r.external_id);
      } catch (err) {
        if (override.length < 10)
          throw new HttpError(
            409,
            `The file could not be copied from d.3: ${(err as Error | null)?.message ?? err}. Give a reason of at least 10 characters to approve without the copy.`,
          );
        source.copy_failed = String((err as Error | null)?.message ?? err);
      }
    }
  }

  rec = getRecord(recordId, module);
  if (rec.status !== 'review' || lastChange(rec.id) !== seen)
    throw new HttpError(409, 'The document changed while d.3 was read. Read it again before you approve it.');
  const result = tx(() => {
    const data = { ...rec.data, [c.versionField]: version, [c.approvedOnField]: effectiveFrom };
    const hash = hashOf(mod, rec.title, data);
    const previous = currentVersion(rec.id);
    let attachmentId: string | null = null;
    if (frozen) {
      attachmentId = uuid();
      fs.writeFileSync(path.join(config.filesDir, attachmentId), frozen.buf, { mode: 0o600 });
      run(
        'INSERT INTO attachments (id, record_id, filename, mime, size, sha256, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?)',
        attachmentId,
        rec.id,
        `${version} ${frozen.filename}`.slice(0, 200),
        frozen.mime,
        frozen.buf.length,
        sha256(frozen.buf),
        user.id,
        now(),
      );
      source.file_sha256 = sha256(frozen.buf);
      source.file_name = frozen.filename;
    }
    const decision = recordDecision({
      kind: 'document.approved',
      recordId: rec.id,
      outcome: 'approved',
      reason: changeNote,
      by: { id: user.id, name: user.name },
      statement: {
        record: rec.id,
        ref: rec.ref,
        module: mod.key,
        title: rec.title,
        version,
        content_hash: hash,
        change_note: changeNote,
        major,
        effective_from: effectiveFrom,
        previous: previous?.version ?? null,
        source,
        ...(round
          ? { approvals: round.given.map((d) => ({ decision: d.id, by: d.decided_by_name, at: d.decided_at })) }
          : {}),
      },
    });
    if (previous) run("UPDATE document_versions SET state = 'superseded' WHERE id = ?", previous.id);
    const id = uuid();
    run(
      `INSERT INTO document_versions (id, record_id, module, version, title, summary, content, content_hash, approved_by, approved_by_id, created_at, state, data, change_note, major, effective_from, decision_id, source, attachment_id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,'current',?,?,?,?,?,?,?)`,
      id,
      rec.id,
      mod.key,
      version,
      rec.title,
      versionText(mod, data).summary,
      versionText(mod, data).content,
      hash,
      [...(round?.given.map((d) => d.decided_by_name) ?? []), user.name].join(', '),
      user.id,
      now(),
      JSON.stringify(data),
      changeNote,
      major ? 1 : 0,
      effectiveFrom,
      decision.id,
      JSON.stringify(source),
      attachmentId,
    );
    run(
      "UPDATE approvals SET status = 'cancelled' WHERE record_id = ? AND kind = 'document_review' AND status = 'pending'",
      rec.id,
    );
    updateRecord(
      rec.id,
      { status: 'approved', data: { [c.versionField]: version, [c.approvedOnField]: effectiveFrom } },
      actor,
      { decided: true },
    );
    keepTemplateState(rec.id);
    audit({
      actor,
      action: 'document.approved',
      entityType: mod.key,
      entityId: rec.id,
      summary: `${rec.ref} version ${version} approved${major ? '' : ' (minor)'}`,
      details: { version: id, decision: decision.id, previous: previous?.version ?? null },
    });
    return { versionId: id, previous };
  });
  // A major version asks for a new acknowledgement: the audience of the last campaign is offered again.
  const last = major
    ? one<{ audience: string; follow_groups: number }>(
        'SELECT audience, follow_groups FROM ack_campaigns WHERE policy_id = ? ORDER BY created_at DESC LIMIT 1',
        rec.id,
      )
    : null;
  return {
    ...documentState(module, rec.id, user),
    offerCampaign: last
      ? { audience: parse(last.audience, {}), followGroups: !!last.follow_groups, message: changeNote }
      : null,
    published: result.versionId,
  };
}

/** Approved to draft: the working copy opens again. The current version stays in force until the next approval. */
export async function startRevision(
  module: string,
  recordId: string,
  input: { fromSource?: unknown },
  user: AuthUser,
  actor: Actor,
) {
  const mod = controlledModule(module);
  const rec = getRecord(recordId, module);
  if (!can(user, `${mod.key}.update`)) throw forbidden();
  if (rec.status !== 'approved') throw new HttpError(409, 'Only an approved document can be revised');
  const data: Record<string, unknown> = {};
  if (input.fromSource === true) {
    const ref = sourceOf(rec.id);
    if (!ref) throw badRequest('The document has no source document in d.3');
    const fresh = await recheckNow(ref.id).catch(() => ref);
    if (fresh.meta.version) data[mod.controlled.versionField] = fresh.meta.version;
  } else {
    data[mod.controlled.versionField] = nextVersions(
      currentVersion(rec.id)?.version ?? (rec.data[mod.controlled.versionField] as string | undefined),
    ).minor;
  }
  tx(() => {
    updateRecord(rec.id, { status: 'draft', data }, actor, { decided: true });
    audit({
      actor,
      action: 'document.revision_started',
      entityType: mod.key,
      entityId: rec.id,
      summary: `${rec.ref} revision started${input.fromSource === true ? ' from d.3' : ''}`,
    });
  });
  return documentState(module, rec.id, user);
}

/** Ends a revision that is not needed after all: the working copy becomes the version in force again. */
export function discardRevision(module: string, recordId: string, user: AuthUser, actor: Actor) {
  const mod = controlledModule(module);
  const c = mod.controlled;
  const rec = getRecord(recordId, module);
  if (!can(user, `${mod.key}.update`)) throw forbidden();
  const current = currentVersion(rec.id);
  if (rec.status !== 'draft' || !current)
    throw new HttpError(409, 'Only a draft with a version in force can be discarded');
  const was = dataOf(mod, current);
  const data = Object.fromEntries(c.contentFields.filter((k) => k !== 'title').map((k) => [k, was[k] ?? null]));
  // The approval date is the day the version came into force, also for versions from before document control.
  data[c.approvedOnField] = current.effective_from ?? data[c.approvedOnField];
  tx(() => {
    updateRecord(rec.id, { title: current.title, status: 'approved', data }, actor, { decided: true });
    restoreTemplateState(rec.id);
    audit({
      actor,
      action: 'document.revision_discarded',
      entityType: mod.key,
      entityId: rec.id,
      summary: `${rec.ref} revision discarded, version ${current.version} stays in force`,
    });
  });
  return documentState(module, rec.id, user);
}

/** Approved to retired: the current version is withdrawn and running acknowledgement campaigns are closed. */
export function retireDocument(
  module: string,
  recordId: string,
  input: { reason?: unknown },
  user: AuthUser,
  actor: Actor,
) {
  const mod = controlledModule(module);
  const rec = getRecord(recordId, module);
  const may = mayApprove(rec, mod, user);
  if (!may.ok) throw forbidden('You may not retire documents in this register');
  if (rec.status !== 'approved') throw new HttpError(409, 'Only an approved document can be retired');
  const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 2000) : '';
  if (reason.length < 5) throw badRequest('reason: say why the document is retired');
  const current = currentVersion(rec.id);
  tx(() => {
    recordDecision({
      kind: 'document.retired',
      recordId: rec.id,
      outcome: 'retired',
      reason,
      by: { id: user.id, name: user.name },
      statement: { record: rec.id, ref: rec.ref, title: rec.title, version: current?.version ?? null },
    });
    if (current) run("UPDATE document_versions SET state = 'withdrawn' WHERE id = ?", current.id);
    const closed = run(
      "UPDATE ack_campaigns SET status = 'closed', closed_at = ? WHERE policy_id = ? AND status = 'active'",
      now(),
      rec.id,
    ).changes;
    updateRecord(rec.id, { status: 'retired' }, actor, { decided: true });
    audit({
      actor,
      action: 'document.retired',
      entityType: mod.key,
      entityId: rec.id,
      summary: `${rec.ref} retired${closed ? `, ${closed} acknowledgement campaign(s) closed` : ''}`,
      details: { reason },
    });
  });
  return documentState(module, rec.id, user);
}

/** The review date has come and the content still holds: a sealed confirmation and the next review date, no new version. */
export function confirmUnchanged(
  module: string,
  recordId: string,
  input: { nextReview?: unknown; note?: unknown },
  user: AuthUser,
  actor: Actor,
) {
  const mod = controlledModule(module);
  const rec = getRecord(recordId, module);
  const may = mayApprove(rec, mod, user);
  if (!may.ok) throw forbidden('You may not confirm documents in this register');
  const current = currentVersion(rec.id);
  if (rec.status !== 'approved' || !current)
    throw new HttpError(409, 'Only an approved document with a version in force can be confirmed');
  const next = typeof input.nextReview === 'string' && input.nextReview ? input.nextReview : plusYear(today());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(next) || next <= today()) throw badRequest('nextReview must be a date after today');
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 2000) : '';
  tx(() => {
    recordDecision({
      kind: 'document.confirmed',
      recordId: rec.id,
      outcome: 'confirmed',
      reason: note,
      by: { id: user.id, name: user.name },
      statement: {
        record: rec.id,
        ref: rec.ref,
        version: current.version,
        content_hash: current.content_hash,
        next_review: next,
      },
    });
    updateRecord(rec.id, { data: { review_date: next } }, actor, { decided: true });
    audit({
      actor,
      action: 'document.confirmed',
      entityType: mod.key,
      entityId: rec.id,
      summary: `${rec.ref} version ${current.version} confirmed without change, next review ${next}`,
    });
  });
  return documentState(module, rec.id, user);
}

export function getPublished(recordId: string, versionId: string): VersionRow {
  const v = one<VersionRow>('SELECT * FROM document_versions WHERE id = ? AND record_id = ?', versionId, recordId);
  if (!v) throw notFound('Version not found');
  return v;
}

/**
 * Brings documents from before document control into the model: per approved policy the frozen version with the text
 * of the record becomes current (one is made from the record if there is none), and each gets a decision that says it was migrated, so the
 * history is honest about what it knows. Runs once.
 */
export function migrateDocuments(): number {
  let n = 0;
  for (const mod of [getModule('policies')]) {
    for (const r of all<{ id: string }>(
      "SELECT id FROM records WHERE module = ? AND status = 'approved' AND deleted_at IS NULL",
      mod.key,
    )) {
      if (currentVersion(r.id)) continue;
      const rec = getRecord(r.id);
      // Not simply the newest: a text that was changed and changed back was stored only the first time.
      let v = one<VersionRow>(
        'SELECT * FROM document_versions WHERE record_id = ? AND content_hash = ? ORDER BY created_at DESC, rowid DESC LIMIT 1',
        rec.id,
        hashOf(mod, rec.title, rec.data),
      );
      if (!v) {
        const id = uuid();
        run(
          "INSERT INTO document_versions (id, record_id, module, version, title, summary, content, content_hash, approved_by, created_at, state, data) VALUES (?,?,?,?,?,?,?,?,NULL,?,'superseded',?)",
          id,
          rec.id,
          mod.key,
          String(rec.data.version ?? ''),
          rec.title,
          String(rec.data.summary ?? ''),
          String(rec.data.content ?? ''),
          hashOf(mod, rec.title, rec.data),
          now(),
          JSON.stringify(rec.data),
        );
        v = one<VersionRow>('SELECT * FROM document_versions WHERE id = ?', id)!;
      }
      const decision = recordDecision({
        kind: 'document.approved',
        recordId: rec.id,
        outcome: 'approved',
        reason: 'Migrated from version 0.26: approved before document control.',
        by: { id: null, name: v.approved_by || 'Migration' },
        statement: {
          record: rec.id,
          ref: rec.ref,
          module: mod.key,
          title: v.title,
          version: v.version,
          content_hash: v.content_hash,
          migrated: true,
          approved_at: v.created_at,
        },
      });
      run(
        "UPDATE document_versions SET state = 'current', decision_id = ?, effective_from = COALESCE(effective_from, ?), data = CASE WHEN data = '{}' THEN ? ELSE data END WHERE id = ?",
        decision.id,
        String(rec.data.approved_on ?? dayOf(v.created_at)),
        JSON.stringify(rec.data),
        v.id,
      );
      n++;
    }
  }
  return n;
}

/** Publishes the record as it is as its version in force, for demo content made in the approved status. */
export function seedPublish(recordId: string, by: string): void {
  const rec = getRecord(recordId);
  const mod = controlledModule(rec.module);
  const hash = hashOf(mod, rec.title, rec.data);
  const version = String(rec.data[mod.controlled.versionField] ?? '');
  const decision = recordDecision({
    kind: 'document.approved',
    recordId: rec.id,
    outcome: 'approved',
    reason: 'Demo content.',
    by: { id: null, name: by },
    statement: {
      record: rec.id,
      ref: rec.ref,
      module: mod.key,
      title: rec.title,
      version,
      content_hash: hash,
      change_note: '',
      major: true,
      effective_from: rec.data[mod.controlled.approvedOnField] ?? today(),
      previous: null,
      source: {},
    },
  });
  run(
    `INSERT INTO document_versions (id, record_id, module, version, title, summary, content, content_hash, approved_by, created_at, state, data, major, effective_from, decision_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,'current',?,1,?,?)`,
    uuid(),
    rec.id,
    mod.key,
    version,
    rec.title,
    versionText(mod, rec.data).summary,
    versionText(mod, rec.data).content,
    hash,
    by,
    now(),
    JSON.stringify(rec.data),
    rec.data[mod.controlled.approvedOnField] ?? today(),
    decision.id,
  );
}
