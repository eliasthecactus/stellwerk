/**
 * Reporting deadlines of incidents. An administrator names the duties that apply (Settings, Incidents); each one
 * gives a number of hours from the moment an incident was detected. The incident shows what is open, met or late.
 */
import { all, parse, run, tx } from '../db.js';
import { now } from '../crypto.js';
import { badRequest, notFound, type Actor } from '../http.js';
import { audit } from './audit.js';
import { getRecord, visibleSql, type Rec, type RecData, type Viewer } from './records.js';
import { getSettings, type IncidentDeadline } from './settings.js';
import type { RecordRow } from '../rows.js';

export type Deadline = {
  rule: string;
  name: string;
  hours: number;
  start: string;
  due: string;
  done_at: string | null;
  /** open: still time. overdue: the time is up and nothing was reported. met and late: reported in or after the time. */
  state: 'open' | 'overdue' | 'met' | 'late';
  hoursLeft: number;
};

const SEVERE = ['high', 'critical'];
const SECURITY = ['security', 'data_breach', 'outage'];
/**
 * The register asks for the severity and the type of an incident. One that has none was written past the register,
 * and the rules name the severities and types they are for: it is not severe, and not of any of those types.
 */
const among = (values: string[], v: unknown): boolean => typeof v === 'string' && values.includes(v);

function applies(rule: IncidentDeadline, d: RecData): boolean {
  switch (rule.applies) {
    case 'severe':
      return among(SEVERE, d.severity);
    case 'security_severe':
      return among(SEVERE, d.severity) && among(SECURITY, d.type);
    case 'personal_data':
      return d.personal_data === true || d.type === 'data_breach';
    default:
      return true;
  }
}

const time = (v: unknown): number | null => {
  const t = typeof v === 'string' && v ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};

/** The moment the clock starts: when the incident was detected, else when it happened, else when it was recorded. */
export const clockStart = (rec: Pick<Rec, 'data' | 'created_at'>): number =>
  time(rec.data.detected_at) ?? time(rec.data.occurred_at) ?? Date.parse(rec.created_at);

export function deadlinesOf(rec: Pick<Rec, 'module' | 'data' | 'created_at'>, at = Date.now()): Deadline[] {
  if (rec.module !== 'incidents') return [];
  const start = clockStart(rec);
  const done = (rec.data.deadline_done ?? {}) as Record<string, string>;
  return getSettings()
    .incidents.deadlines.filter((r) => r.enabled && applies(r, rec.data))
    .map((r) => {
      const due = start + r.hours * 3_600_000;
      const doneAt = time(done[r.id]);
      const state: Deadline['state'] =
        doneAt !== null ? (doneAt <= due ? 'met' : 'late') : at > due ? 'overdue' : 'open';
      return {
        rule: r.id,
        name: r.name,
        hours: r.hours,
        start: new Date(start).toISOString(),
        due: new Date(due).toISOString(),
        done_at: doneAt !== null ? new Date(doneAt).toISOString() : null,
        state,
        hoursLeft: Math.round(((due - at) / 3_600_000) * 10) / 10,
      };
    })
    .sort((a, b) => a.due.localeCompare(b.due));
}

/** Notes that a report was made (or takes the note back). The time defaults to now and cannot lie in the future. */
export function markDeadline(
  recordId: string,
  ruleId: string,
  input: { done?: unknown; at?: unknown },
  actor: Actor,
): Deadline[] {
  const rec = getRecord(recordId, 'incidents');
  const rule = getSettings().incidents.deadlines.find((r) => r.id === ruleId);
  if (!rule) throw notFound('Unknown reporting deadline');
  const done = { ...((rec.data.deadline_done ?? {}) as Record<string, string>) };
  if (input.done === false) delete done[ruleId];
  else {
    const at = input.at === undefined || input.at === null || input.at === '' ? Date.now() : time(input.at);
    if (at === null) throw badRequest('at must be a date and time');
    if (at > Date.now() + 60_000) throw badRequest('at cannot be in the future');
    done[ruleId] = new Date(at).toISOString();
  }
  tx(() => {
    run(
      'UPDATE records SET data = ?, updated_at = ? WHERE id = ?',
      JSON.stringify({ ...rec.data, deadline_done: done }),
      now(),
      rec.id,
    );
    audit({
      actor,
      action: 'incident.reported',
      entityType: 'incidents',
      entityId: rec.id,
      summary: `${rec.ref} ${rule.name}: ${done[ruleId] ? `reported at ${done[ruleId]}` : 'report taken back'}`,
    });
  });
  return deadlinesOf(getRecord(rec.id));
}

export type OpenDeadline = Deadline & {
  record: { id: string; ref: string; title: string; status: string; owner_id: string | null };
};

/** Deadlines nobody has met yet, the nearest first. Incidents older than 90 days are left out. */
export function openDeadlines(viewer?: Viewer, at = Date.now()): OpenDeadline[] {
  if (!getSettings().incidents.deadlines.some((r) => r.enabled)) return [];
  const v = viewer ? visibleSql(viewer) : { sql: '1 = 1', params: [] };
  const rows = all<Pick<RecordRow, 'id' | 'module' | 'ref' | 'title' | 'status' | 'owner_id' | 'data' | 'created_at'>>(
    `SELECT r.id, r.module, r.ref, r.title, r.status, r.owner_id, r.data, r.created_at FROM records r WHERE r.module = 'incidents' AND r.deleted_at IS NULL AND r.created_at >= ? AND ${v.sql}`,
    new Date(at - 90 * 86_400_000).toISOString(),
    ...v.params,
  );
  return rows
    .flatMap((r) =>
      deadlinesOf({ module: r.module, data: parse(r.data, {}), created_at: r.created_at }, at)
        .filter((d) => d.state === 'open' || d.state === 'overdue')
        .map((d) => ({
          ...d,
          record: { id: r.id, ref: r.ref, title: r.title, status: r.status, owner_id: r.owner_id },
        })),
    )
    .sort((a, b) => a.due.localeCompare(b.due));
}
