/**
 * Sealed decisions. An approval or a rejection is kept as a canonical statement of what was decided, by whom and when,
 * with an HMAC seal over the kind and the statement: a later change to either is detected. Exceptions, document
 * approvals, DPIA sign-offs, access reviews and training use it.
 */
import { all, one, run } from '../db.js';
import { canonical, hmac, now, safeEqual, uuid } from '../crypto.js';
import { notFound, type Actor } from '../http.js';

type Row = {
  id: string;
  kind: string;
  record_id: string | null;
  subject_id: string | null;
  statement: string;
  seal: string;
  outcome: string;
  decided_by: string | null;
  decided_by_name: string;
  decided_at: string;
  valid_until: string | null;
  reason: string;
  revoked_at: string | null;
  revoked_by: string | null;
};
export type Decision = Omit<Row, 'statement' | 'seal'> & { statement: Record<string, unknown>; sealValid: boolean };

const sealOf = (kind: string, statement: string) => hmac(`decision:${kind}:${statement}`);

function view(r: Row): Decision {
  const { seal, statement, ...rest } = r;
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(statement);
  } catch {
    /* shown as empty, and the seal says whether it was touched */
  }
  return { ...rest, statement: parsed, sealValid: safeEqual(seal, sealOf(r.kind, statement)) };
}

export type DecisionInput = {
  kind: string;
  recordId: string | null;
  subjectId?: string | null;
  outcome: string;
  reason?: string;
  validUntil?: string | null;
  statement: Record<string, unknown>;
  by: { id: string | null; name: string };
};

/** Writes a decision. Call it inside the transaction that makes the change the decision stands for. */
export function recordDecision(input: DecisionInput): Decision {
  const id = uuid();
  const at = now();
  const statement = canonical({
    ...input.statement,
    kind: input.kind,
    outcome: input.outcome,
    decided_by: input.by.id,
    decided_by_name: input.by.name,
    decided_at: at,
    valid_until: input.validUntil ?? null,
    reason: input.reason ?? '',
  });
  run(
    'INSERT INTO decisions (id, kind, record_id, subject_id, statement, seal, outcome, decided_by, decided_by_name, decided_at, valid_until, reason) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    id,
    input.kind,
    input.recordId,
    input.subjectId ?? null,
    statement,
    sealOf(input.kind, statement),
    input.outcome,
    input.by.id,
    input.by.name,
    at,
    input.validUntil ?? null,
    input.reason ?? '',
  );
  return getDecision(id);
}

export function getDecision(id: string): Decision {
  const r = one<Row>('SELECT * FROM decisions WHERE id = ?', id);
  if (!r) throw notFound('Decision not found');
  return view(r);
}

/** The decisions about a record, the newest first. `kindPrefix` narrows them, for example to "exception.". */
export function decisionsOf(recordId: string, kindPrefix = ''): Decision[] {
  return all<Row>(
    "SELECT * FROM decisions WHERE record_id = ? AND kind LIKE ? ESCAPE '\\' ORDER BY decided_at DESC, rowid DESC",
    recordId,
    kindPrefix.replace(/[\\%_]/g, (c) => '\\' + c) + '%',
  ).map(view);
}

/** Marks the decisions of a record that are still in force as revoked. The statement and the seal stay as they were. */
export function revokeDecisions(recordId: string, kindPrefix: string, actor: Actor): number {
  return run(
    "UPDATE decisions SET revoked_at = ?, revoked_by = ? WHERE record_id = ? AND kind LIKE ? ESCAPE '\\' AND revoked_at IS NULL",
    now(),
    actor.label,
    recordId,
    kindPrefix.replace(/[\\%_]/g, (c) => '\\' + c) + '%',
  ).changes;
}
