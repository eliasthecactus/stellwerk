/**
 * Exceptions to policies and controls. An exception is requested like any record, linked with "exempts" to what it
 * deviates from, and approved or rejected only through a decision that is sealed (services/decisions.ts). Whoever
 * requested it or owns it may not approve it, unless the settings allow it for small teams. A change to what was
 * approved sends it back to "requested" (ModuleDef.guard). At its end date it expires.
 */
import { all, one, parse, tx } from '../db.js';
import { badRequest, forbidden, systemActor, type Actor, type AuthUser } from '../http.js';
import { audit } from './audit.js';
import { decisionsOf, recordDecision, revokeDecisions } from './decisions.js';
import { subscribe, type AppEvent } from './events.js';
import {
  createRecord,
  getRecord,
  linkRecords,
  linksOf,
  mayRead,
  updateRecord,
  type Rec,
  type Viewer,
} from './records.js';
import { getSettings } from './settings.js';
import type { RecordRow } from '../rows.js';

const today = () => new Date().toISOString().slice(0, 10);

/** The records an exception exempts (policies and controls), and the risks it is linked to. */
function targetsOf(rec: Rec) {
  const links = linksOf(rec.id);
  const exempts = links.filter((l) => l.relation === 'exempts').map((l) => l.record);
  const risks = links.filter((l) => l.record.module === 'risks').map((l) => l.record);
  return { exempts, risks };
}

/** Whether this person may decide on this exception, and if not, why not. */
function mayDecide(rec: Rec, user: AuthUser): { ok: boolean; why?: string } {
  if (!user.permissions.some((p) => p === '*' || p === 'exceptions.*' || p === 'exceptions.approve'))
    return { ok: false, why: 'permission' };
  if (!getSettings().exceptions.selfApproval && (rec.created_by === user.id || rec.owner_id === user.id))
    return { ok: false, why: 'four_eyes' };
  return { ok: true };
}

export function exceptionState(recordId: string, user: AuthUser) {
  const rec = getRecord(recordId, 'exceptions');
  const all = targetsOf(rec);
  const may = mayDecide(rec, user);
  // Linked records this person may not read are only counted, here and in what the decisions say.
  const sees = (x: { ref?: unknown }) => mayRead(user, String(x.ref ?? ''));
  const exempts = all.exempts.filter(sees),
    risks = all.risks.filter(sees);
  const decisions = decisionsOf(rec.id, 'exception.').map((d) => ({
    ...d,
    statement: {
      ...d.statement,
      ...Object.fromEntries(
        (['exempts', 'risks'] as const)
          .filter((k) => Array.isArray(d.statement[k]))
          .map((k) => [k, (d.statement[k] as { ref?: unknown }[]).filter(sees)]),
      ),
    },
  }));
  return {
    status: rec.status,
    exempts,
    risks,
    hidden: all.exempts.length - exempts.length,
    decisions,
    can: { decide: may.ok && rec.status === 'requested', renew: ['approved', 'expired'].includes(rec.status) },
    blocked: may.ok ? null : may.why,
  };
}

export function decideException(
  recordId: string,
  input: { outcome?: unknown; reason?: unknown },
  user: AuthUser,
  actor: Actor,
) {
  const rec = getRecord<{ valid_until?: string }>(recordId, 'exceptions');
  const may = mayDecide(rec, user);
  if (!may.ok)
    throw forbidden(
      may.why === 'four_eyes'
        ? 'Somebody other than the requester and the owner must decide on an exception'
        : 'You may not decide on exceptions',
    );
  if (rec.status !== 'requested') throw badRequest('Only a requested exception can be decided');
  const outcome = input.outcome === 'approved' || input.outcome === 'rejected' ? input.outcome : null;
  if (!outcome) throw badRequest('outcome must be approved or rejected');
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (reason.length > 4000) throw badRequest('reason is too long');
  if (outcome === 'rejected' && reason.length < 5) throw badRequest('reason: say why the exception is rejected');
  const { exempts, risks } = targetsOf(rec);
  const d = rec.data;
  if (outcome === 'approved') {
    if (!exempts.length)
      throw badRequest(
        'Link the policies, controls or vulnerabilities the exception deviates from (relation "exempts") before approving it',
      );
    if (!d.valid_until || d.valid_until < today())
      throw badRequest('The exception must end on a date that has not passed');
  }
  const statement = {
    record: rec.id,
    ref: rec.ref,
    title: rec.title,
    description: d.description ?? null,
    reason: d.reason ?? null,
    scope: d.scope ?? null,
    compensating: d.compensating ?? null,
    risk_level: d.risk_level ?? null,
    valid_from: d.valid_from ?? null,
    valid_until: d.valid_until ?? null,
    exempts: exempts.map((x) => ({ ref: x.ref, module: x.module, title: x.title, ...versionOf(x) })),
    risks: risks.map((x) => ({ ref: x.ref, title: x.title, ...scoreOf(x.id) })),
    decision_reason: reason,
  };
  const decision = tx(() => {
    const made = recordDecision({
      kind: `exception.${outcome}`,
      recordId: rec.id,
      outcome,
      reason,
      validUntil: outcome === 'approved' ? d.valid_until : null,
      statement,
      by: { id: user.id, name: user.name },
    });
    updateRecord(rec.id, { status: outcome }, actor, { decided: true });
    audit({
      actor,
      action: `exception.${outcome}`,
      entityType: 'exceptions',
      entityId: rec.id,
      summary: `${rec.ref} ${outcome}${outcome === 'approved' ? ` until ${d.valid_until}` : ''}`,
      details: { decision: made.id },
    });
    return made;
  });
  return { decision, state: exceptionState(rec.id, user) };
}

/** The version of a policy as approved last, so the statement says which text the exception deviates from. */
function versionOf(r: { id: string; module: string }): Record<string, unknown> {
  if (r.module !== 'policies') return {};
  const v = one<{ version: string; id: string }>(
    "SELECT id, version FROM document_versions WHERE record_id = ? AND state = 'current'",
    r.id,
  );
  return v ? { policy_version: v.version, policy_version_id: v.id } : {};
}
function scoreOf(id: string): Record<string, unknown> {
  const r = one<{ data: string }>('SELECT data FROM records WHERE id = ?', id);
  const d = parse<{ score?: number; residual_score?: number }>(r?.data, {});
  return { score: d.score ?? null, residual_score: d.residual_score ?? null };
}

/** A new request with the same content and the same links, for an exception that is still needed after its end. */
export function renewException(recordId: string, actor: Actor): Rec {
  const rec = getRecord(recordId, 'exceptions');
  if (!['approved', 'expired'].includes(rec.status))
    throw badRequest('Only an approved or expired exception can be renewed');
  const { valid_from: _f, valid_until: _u, ...data } = rec.data;
  return tx(() => {
    const next = createRecord(
      'exceptions',
      {
        title: rec.title,
        owner_id: rec.owner_id,
        data: { ...data, valid_until: addMonths(today(), getSettings().exceptions.maxMonths) },
      },
      actor,
    );
    for (const l of linksOf(rec.id))
      if (l.relation !== 'related' || l.record.module !== 'exceptions')
        linkRecords(next.id, l.record.id, l.relation, actor);
    linkRecords(next.id, rec.id, 'related', actor);
    return next;
  });
}

function addMonths(date: string, months: number): string {
  const d = new Date(date + 'T00:00:00Z');
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + months);
  if (d.getUTCDate() !== day) d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}

/** The exceptions linked to a policy or control with "exempts" that this person may read, those in force first. */
export function exceptionsFor(recordId: string, viewer: Viewer) {
  return all<Pick<RecordRow, 'id' | 'ref' | 'title' | 'status'> & { valid_until: string | null }>(
    `SELECT r.id, r.ref, r.title, r.status, json_extract(r.data, '$.valid_until') AS valid_until FROM links l JOIN records r ON r.id = CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END
     WHERE (l.a_id = ? OR l.b_id = ?) AND l.relation = 'exempts' AND r.module = 'exceptions' AND r.deleted_at IS NULL ORDER BY r.status = 'approved' DESC, valid_until`,
    recordId,
    recordId,
    recordId,
  )
    .filter((r) => mayRead(viewer, r.id))
    .map((r) => ({ ...r, current: r.status === 'approved' && (!r.valid_until || r.valid_until >= today()) }));
}

/** Approved exceptions whose end date has passed are set to expired. Owners hear of it through the usual notifications. */
export function expireExceptions(): number {
  const rows = all<{ id: string }>(
    "SELECT id FROM records WHERE module = 'exceptions' AND deleted_at IS NULL AND status = 'approved' AND json_extract(data, '$.valid_until') < ?",
    today(),
  );
  for (const r of rows) updateRecord(r.id, { status: 'expired' }, systemActor);
  return rows.length;
}

function onEvent(e: AppEvent): void {
  // Linking an approved exception to another policy or control changes what was approved.
  if (e.type === 'link.changed' && e.relation === 'exempts') {
    for (const r of [e.a, e.b]) {
      const now =
        r.module === 'exceptions' ? one<{ status: string }>('SELECT status FROM records WHERE id = ?', r.id) : null;
      if (now?.status === 'approved') updateRecord(r.id, { status: 'requested' }, systemActor, { depth: e.depth + 1 });
    }
  }
  // A revoked or reopened exception: the approval is no longer in force.
  if (
    e.type === 'record.updated' &&
    e.record.module === 'exceptions' &&
    e.changes.status &&
    e.previous.status === 'approved' &&
    e.record.status !== 'expired'
  ) {
    const who = e.actorId ? one<{ name: string }>('SELECT name FROM users WHERE id = ?', e.actorId)?.name : null;
    revokeDecisions(e.record.id, 'exception.approved', who ? { id: e.actorId, label: who } : systemActor);
  }
}

let ready = false;
export function initExceptions(): void {
  if (!ready) {
    subscribe(onEvent);
    ready = true;
  }
}
