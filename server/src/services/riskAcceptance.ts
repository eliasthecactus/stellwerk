/**
 * Risk appetite and formal acceptance. The appetite is the highest score that needs no decision (Settings, Risk).
 * A risk above it is either treated until it is below, or accepted by someone who may: with a reason, optionally
 * until a date, and sealed so that later changes to the statement are detected.
 */
import { all, one, parse, run, tx } from '../db.js';
import { canonical, hmac, now, safeEqual, uuid } from '../crypto.js';
import { badRequest, notFound, type Actor, type AuthUser } from '../http.js';
import { audit } from './audit.js';
import { getRecord, updateRecord, visibleSql, type RecData, type Viewer } from './records.js';
import { getSettings } from './settings.js';
import type { RecordRow } from '../rows.js';

const today = () => new Date().toISOString().slice(0, 10);
const seal = (statement: string) => hmac('risk-acceptance:' + statement);

/** The score that counts: after treatment if it was rated, before treatment otherwise. */
export const effectiveScore = (d: RecData): number | null =>
  typeof d.residual_score === 'number' ? d.residual_score : typeof d.score === 'number' ? d.score : null;

type Row = {
  id: string;
  record_id: string;
  statement: string;
  seal: string;
  score: number | null;
  accepted_by: string | null;
  accepted_by_name: string;
  accepted_at: string;
  valid_until: string | null;
  reason: string;
  revoked_at: string | null;
  revoked_by: string | null;
};

const isCurrent = (a: Row, score: number | null) =>
  !a.revoked_at &&
  (!a.valid_until || a.valid_until >= today()) &&
  (score === null || a.score === null || a.score >= score);

export function acceptancesOf(recordId: string) {
  const rec = getRecord(recordId, 'risks');
  const score = effectiveScore(rec.data);
  const appetite = getSettings().risk.appetite;
  const items = all<Row>('SELECT * FROM risk_acceptances WHERE record_id = ? ORDER BY accepted_at DESC', rec.id).map(
    (a) => ({
      id: a.id,
      score: a.score,
      accepted_by_name: a.accepted_by_name,
      accepted_at: a.accepted_at,
      valid_until: a.valid_until,
      reason: a.reason,
      revoked_at: a.revoked_at,
      revoked_by: a.revoked_by,
      sealValid: safeEqual(a.seal, seal(a.statement)),
      // Expired, revoked, or given for a lower score than the risk has now.
      current: isCurrent(a, score),
    }),
  );
  return {
    appetite,
    score,
    above: appetite > 0 && score !== null && score > appetite,
    accepted: items.some((a) => a.current),
    items,
  };
}

export function acceptRisk(
  recordId: string,
  input: { reason?: unknown; validUntil?: unknown },
  user: AuthUser,
  actor: Actor,
) {
  const rec = getRecord(recordId, 'risks');
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (reason.length < 10) throw badRequest('reason: say in a sentence why the risk is accepted');
  if (reason.length > 4000) throw badRequest('reason is too long');
  const validUntil =
    input.validUntil === undefined || input.validUntil === null || input.validUntil === ''
      ? null
      : String(input.validUntil);
  if (validUntil !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil) || validUntil < today()))
    throw badRequest('validUntil must be a date (YYYY-MM-DD) that is not in the past');
  const score = effectiveScore(rec.data);
  if (score === null) throw badRequest('Rate likelihood and impact first: a risk without a score cannot be accepted');
  const at = now();
  const statement = canonical({
    record: rec.id,
    ref: rec.ref,
    title: rec.title,
    score,
    inherent: rec.data.score ?? null,
    residual: rec.data.residual_score ?? null,
    appetite: getSettings().risk.appetite,
    accepted_by: user.id,
    accepted_by_name: user.name,
    accepted_at: at,
    valid_until: validUntil,
    reason,
  });
  const id = uuid();
  tx(() => {
    run(
      'INSERT INTO risk_acceptances (id, record_id, statement, seal, score, accepted_by, accepted_by_name, accepted_at, valid_until, reason) VALUES (?,?,?,?,?,?,?,?,?,?)',
      id,
      rec.id,
      statement,
      seal(statement),
      score,
      user.id,
      user.name,
      at,
      validUntil,
      reason,
    );
    audit({
      actor,
      action: 'risk.accepted',
      entityType: 'risks',
      entityId: rec.id,
      summary: `${rec.ref} accepted at score ${score}${validUntil ? ` until ${validUntil}` : ''}`,
      details: { acceptance: id, score, validUntil },
    });
  });
  if (rec.status !== 'accepted') {
    try {
      updateRecord(rec.id, { status: 'accepted' }, actor);
    } catch {
      /* the statuses of the register were changed */
    }
  }
  return acceptancesOf(rec.id);
}

export function revokeAcceptance(recordId: string, acceptanceId: string, actor: Actor) {
  const rec = getRecord(recordId, 'risks');
  const a = one<Row>('SELECT * FROM risk_acceptances WHERE id = ? AND record_id = ?', acceptanceId, rec.id);
  if (!a) throw notFound('Acceptance not found');
  if (!a.revoked_at) {
    tx(() => {
      run('UPDATE risk_acceptances SET revoked_at = ?, revoked_by = ? WHERE id = ?', now(), actor.label, a.id);
      audit({
        actor,
        action: 'risk.acceptance_revoked',
        entityType: 'risks',
        entityId: rec.id,
        summary: `${rec.ref} acceptance of ${a.accepted_at.slice(0, 10)} revoked`,
      });
    });
  }
  return acceptancesOf(rec.id);
}

/** For the gap check: per risk whether an acceptance is in force, and whether one ran out. */
export function acceptanceIndex(): Map<string, { current: (score: number | null) => boolean; lapsed: boolean }> {
  const by = new Map<string, Row[]>();
  for (const a of all<Row>('SELECT * FROM risk_acceptances WHERE revoked_at IS NULL')) {
    if (!by.has(a.record_id)) by.set(a.record_id, []);
    by.get(a.record_id)!.push(a);
  }
  return new Map(
    [...by].map(([id, rows]) => [
      id,
      {
        current: (score: number | null) => rows.some((a) => isCurrent(a, score)),
        lapsed: rows.some((a) => a.valid_until && a.valid_until < today()),
      },
    ]),
  );
}

type RiskAbove = Pick<RecordRow, 'id' | 'ref' | 'title' | 'status'> & { score: number | null; accepted: boolean };

/** Open risks above the appetite, the highest first, with whether each is accepted. */
export function appetiteSummary(viewer?: Viewer) {
  const appetite = getSettings().risk.appetite;
  if (!appetite) return { appetite: 0, above: [] as RiskAbove[], unaccepted: 0 };
  const v = viewer ? visibleSql(viewer) : { sql: '1 = 1', params: [] };
  const index = acceptanceIndex();
  const above = all<Pick<RecordRow, 'id' | 'ref' | 'title' | 'status' | 'data'>>(
    `SELECT r.id, r.ref, r.title, r.status, r.data FROM records r WHERE r.module = 'risks' AND r.deleted_at IS NULL AND r.status != 'closed' AND ${v.sql}`,
    ...v.params,
  )
    .map((r) => ({ id: r.id, ref: r.ref, title: r.title, status: r.status, score: effectiveScore(parse(r.data, {})) }))
    .filter((r) => r.score !== null && r.score > appetite)
    .map((r) => ({ ...r, accepted: index.get(r.id)?.current(r.score) ?? false }))
    .sort((a, b) => (b.score as number) - (a.score as number));
  return { appetite, above: above.slice(0, 50), unaccepted: above.filter((r) => !r.accepted).length };
}
