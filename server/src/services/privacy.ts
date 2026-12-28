/**
 * Data protection: the register of processing activities and DPIAs (DSG Art. 12 and 22, GDPR Art. 30 and 35).
 * A processing activity says by a plain rule whether it needs a DPIA (modules.ts, dpiaRule). A DPIA is signed off only
 * through a sealed decision (services/decisions.ts) by somebody with the permission dpias.sign_off; a later change to
 * what was signed is detected against the sealed statement. A high residual risk sends it to the FDPIC first (Art. 23).
 */
import { one, parse, tx } from '../db.js';
import { badRequest, forbidden, type Actor, type AuthUser } from '../http.js';
import { dpiaRule, type Label } from '../modules.js';
import { audit } from './audit.js';
import { decisionsOf, recordDecision, revokeDecisions, type Decision } from './decisions.js';
import { getRecord, linksOf, mayRead, updateRecord, type Rec, type Viewer } from './records.js';
import { getSettings } from './settings.js';

/** The fields of a DPIA that a sign-off stands for. */
export const SIGNED_FIELDS = [
  'description',
  'necessity',
  'risks_to_subjects',
  'measures',
  'residual_risk',
  'dpo_consulted',
  'dpo_opinion',
] as const;

const filled = (v: unknown) => v !== null && v !== undefined && String(v).trim() !== '';
const norm = (v: unknown) => (v === undefined || v === '' ? null : v);

export function maySignOff(user: { permissions: string[] }): boolean {
  return user.permissions.some((p) => p === '*' || p === 'dpias.*' || p === 'dpias.sign_off');
}

/** The sign-off in force: the newest decision that was not revoked. */
export function currentSignOff(recordId: string): Decision | null {
  return decisionsOf(recordId, 'dpia.signed').find((d) => !d.revoked_at) ?? null;
}

/** The fields that differ from what was signed off, or [] when nothing was signed or nothing changed. */
export function changedSinceSignOff(
  rec: { id: string; data: Record<string, unknown> },
  signed = currentSignOff(rec.id),
): string[] {
  if (!signed) return [];
  const was = (signed.statement.fields ?? {}) as Record<string, unknown>;
  return SIGNED_FIELDS.filter((k) => JSON.stringify(norm(was[k])) !== JSON.stringify(norm(rec.data[k])));
}

function scoreOf(id: string) {
  const r = one<{ data: string }>('SELECT data FROM records WHERE id = ?', id);
  const d = parse<{ score?: number; residual_score?: number }>(r?.data, {});
  return { score: d.score ?? null, residual_score: d.residual_score ?? null };
}

function linked(rec: Rec, module: string, viewer?: Viewer) {
  return linksOf(rec.id, viewer)
    .filter((l) => l.record.module === module)
    .map((l) => l.record);
}

/** What the DPIA card shows: what it covers, the sign-offs, what changed since, and whether this person may sign off. */
export function dpiaState(recordId: string, user: AuthUser) {
  const rec = getRecord(recordId, 'dpias');
  const signed = currentSignOff(rec.id);
  const missing = missingForSignOff(rec);
  const s = getSettings().privacy;
  return {
    status: rec.status,
    activities: linked(rec, 'processing_activities', user),
    risks: linked(rec, 'risks', user).map((r) => ({ ...r, ...scoreOf(r.id) })),
    // A statement names every risk and activity that was linked when it was sealed: only those this person may read.
    decisions: decisionsOf(rec.id, 'dpia.').map((d) => ({
      ...d,
      statement: {
        ...d.statement,
        ...Object.fromEntries(
          (['activities', 'risks'] as const)
            .filter((k) => Array.isArray(d.statement[k]))
            .map((k) => [k, (d.statement[k] as { ref?: unknown }[]).filter((x) => mayRead(user, String(x.ref ?? '')))]),
        ),
      },
    })),
    changed: changedSinceSignOff(rec, signed),
    missing,
    advisor: s.advisorName || s.advisorEmail ? { name: s.advisorName, email: s.advisorEmail } : null,
    can: { signOff: maySignOff(user) && rec.status !== 'closed' && !missing.length },
    blocked: maySignOff(user) ? null : 'permission',
  };
}

function missingForSignOff(rec: Rec): string[] {
  const out: string[] = [];
  for (const k of ['necessity', 'risks_to_subjects', 'measures', 'residual_risk'] as const)
    if (!filled(rec.data[k])) out.push(k);
  if (!linksOf(rec.id).some((l) => l.record.module === 'processing_activities')) out.push('processing_activities');
  return out;
}

export function signOffDpia(recordId: string, input: { reason?: unknown }, user: AuthUser, actor: Actor) {
  const rec = getRecord(recordId, 'dpias');
  if (!maySignOff(user)) throw forbidden('You may not sign off DPIAs');
  if (rec.status === 'closed') throw badRequest('A closed DPIA cannot be signed off. Set it back to draft first.');
  const missing = missingForSignOff(rec);
  if (missing.length) throw badRequest(`Before the sign-off, fill in: ${missing.join(', ')}`);
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (reason.length > 4000) throw badRequest('reason is too long');
  const decision = sealSignOff(rec, { id: user.id, name: user.name }, reason, actor);
  return { decision, state: dpiaState(rec.id, user) };
}

/** Writes the sealed sign-off and moves the status. Checks are the caller's (the demo data uses it directly). */
export function sealSignOff(rec: Rec, by: { id: string | null; name: string }, reason: string, actor: Actor): Decision {
  const d = rec.data;
  const high = d.residual_risk === 'high';
  const consult = high && d.fdpic_consultation !== 'answered';
  const outcome = consult ? 'consultation' : 'signed_off';
  const statement = {
    record: rec.id,
    ref: rec.ref,
    title: rec.title,
    fields: Object.fromEntries(SIGNED_FIELDS.map((k) => [k, norm(d[k])])),
    fdpic_consultation: norm(d.fdpic_consultation),
    activities: linked(rec, 'processing_activities').map((a) => ({ ref: a.ref, title: a.title })),
    risks: linked(rec, 'risks').map((r) => ({ ref: r.ref, title: r.title, ...scoreOf(r.id) })),
  };
  return tx(() => {
    revokeDecisions(rec.id, 'dpia.signed', actor);
    const made = recordDecision({ kind: 'dpia.signed', recordId: rec.id, outcome, reason, statement, by });
    const patch: Record<string, unknown> = {};
    if (consult && !['submitted'].includes(String(d.fdpic_consultation))) patch.fdpic_consultation = 'needed';
    if (!high && !filled(d.fdpic_consultation)) patch.fdpic_consultation = 'not_needed';
    updateRecord(rec.id, { status: outcome, ...(Object.keys(patch).length ? { data: patch } : {}) }, actor, {
      decided: true,
    });
    audit({
      actor,
      action: 'dpia.signed',
      entityType: 'dpias',
      entityId: rec.id,
      summary: `${rec.ref} signed off${consult ? ', FDPIC consultation needed' : ''}`,
      details: { decision: made.id },
    });
    return made;
  });
}

/** What the card on a processing activity shows: the DPIA rule with its reasons, and the DPIAs linked to it. */
export function activityState(recordId: string, viewer: Viewer) {
  const rec = getRecord(recordId, 'processing_activities');
  const rule = dpiaRule(rec.data);
  const dpias = linked(rec, 'dpias', viewer).map((x) => {
    const signed = currentSignOff(x.id);
    const full = getRecord(x.id);
    return {
      ...x,
      signedAt: signed?.decided_at ?? null,
      signedBy: signed?.decided_by_name ?? null,
      changed: changedSinceSignOff(full, signed).length > 0,
    };
  });
  return { needed: rule.needed, reasons: rule.reasons as Label[], dpias };
}

/** For the AI overview: how many active processing activities need a DPIA, and how many of those have none signed. */
export function privacyOverview() {
  const r = one<{ n: number; req: number | null; open: number | null }>(
    `SELECT COUNT(*) AS n, SUM(CASE WHEN json_extract(p.data, '$.dpia_needed') = 'required' THEN 1 ELSE 0 END) AS req,
       SUM(CASE WHEN json_extract(p.data, '$.dpia_needed') = 'required' AND NOT EXISTS (
         SELECT 1 FROM links l JOIN records d ON d.id = CASE WHEN l.a_id = p.id THEN l.b_id ELSE l.a_id END
         JOIN decisions x ON x.record_id = d.id AND x.kind = 'dpia.signed' AND x.revoked_at IS NULL
         WHERE (l.a_id = p.id OR l.b_id = p.id) AND d.module = 'dpias' AND d.deleted_at IS NULL) THEN 1 ELSE 0 END) AS open
     FROM records p WHERE p.module = 'processing_activities' AND p.deleted_at IS NULL AND p.status != 'retired'`,
  );
  return { processingActivities: r?.n ?? 0, dpiaRequired: r?.req ?? 0, dpiaRequiredWithoutSignOff: r?.open ?? 0 };
}
