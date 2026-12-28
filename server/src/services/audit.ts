import { all, one, run, txImmediate } from '../db.js';
import { canonical, now, sha256 } from '../crypto.js';
import type { Actor } from '../http.js';
import type { AuditLogRow } from '../rows.js';
import type { AuditCheck } from '../shared.js';

export type AuditInput = {
  actor: Actor;
  action: string;
  entityType: string;
  entityId?: string | null;
  summary?: string;
  details?: unknown;
};

const GENESIS = '0'.repeat(64);

/** Appends an entry to the tamper-evident audit log. Each entry carries the hash of the one before it. */
export function audit(e: AuditInput): void {
  // The server and the command line tool both append. Reading the last hash and writing the next entry under one
  // write lock keeps the chain in one line.
  txImmediate(() => append(e));
}

function append(e: AuditInput): void {
  const prev = one<{ hash: string }>('SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1')?.hash ?? GENESIS;
  const entry = {
    ts: now(),
    actor_id: e.actor.id,
    actor: e.actor.label,
    action: e.action,
    entity_type: e.entityType,
    entity_id: e.entityId ?? null,
    summary: e.summary ?? '',
    details: JSON.stringify(e.details ?? {}),
    ip: e.actor.ip ?? null,
  };
  const hash = sha256(prev + canonical(entry));
  run(
    'INSERT INTO audit_log (ts, actor_id, actor, action, entity_type, entity_id, summary, details, ip, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    entry.ts,
    entry.actor_id,
    entry.actor,
    entry.action,
    entry.entity_type,
    entry.entity_id,
    entry.summary,
    entry.details,
    entry.ip,
    prev,
    hash,
  );
}

export function verifyAuditChain(): AuditCheck {
  let prev = GENESIS;
  let count = 0;
  for (const r of all<AuditLogRow>('SELECT * FROM audit_log ORDER BY seq')) {
    const entry = {
      ts: r.ts,
      actor_id: r.actor_id,
      actor: r.actor,
      action: r.action,
      entity_type: r.entity_type,
      entity_id: r.entity_id,
      summary: r.summary,
      details: r.details,
      ip: r.ip,
    };
    if (r.prev_hash !== prev || r.hash !== sha256(prev + canonical(entry)))
      return { ok: false, entries: count, brokenAt: r.seq };
    prev = r.hash;
    count++;
  }
  return { ok: true, entries: count, brokenAt: null };
}
