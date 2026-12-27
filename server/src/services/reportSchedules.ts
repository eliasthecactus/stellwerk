/**
 * Scheduled reports. A schedule names a report type and a rhythm. When a calendar period (month, quarter, half
 * year, year) has ended, a draft for that period is created and the person who set up the schedule is told.
 * The draft is an ordinary report: somebody still reads it, writes the texts and publishes it.
 */
import { all, one, run } from '../db.js';
import { now, uuid } from '../crypto.js';
import { badRequest, notFound, type Actor } from '../http.js';
import type { ReportScheduleRow } from '../rows.js';
import type { ReportSchedule } from '../shared.js';
import { audit } from './audit.js';
import { notify } from './inbox.js';
import { createReport, previousOf } from './reports.js';

export const CADENCES = { monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12 } as const;
export type Cadence = keyof typeof CADENCES;

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
const MONTHS = {
  en: [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ],
  de: [
    'Januar',
    'Februar',
    'März',
    'April',
    'Mai',
    'Juni',
    'Juli',
    'August',
    'September',
    'Oktober',
    'November',
    'Dezember',
  ],
};

/** The latest calendar period of the cadence that has ended before the given day, with the name it goes by. */
export function lastPeriod(
  cadence: Cadence,
  today: string,
  lang: 'en' | 'de',
): { start: string; end: string; label: string } {
  const months = CADENCES[cadence];
  const [y, m] = today.split('-').map(Number);
  // First month (0-based) of the period that contains today, then one period back.
  const current = Math.floor((m - 1) / months) * months;
  const startMonth = current - months;
  const start = iso(y, startMonth, 1),
    end = iso(y, startMonth + months, 0);
  const year = Number(start.slice(0, 4)),
    first = Number(start.slice(5, 7)) - 1;
  const label =
    cadence === 'monthly'
      ? `${MONTHS[lang][first]} ${year}`
      : cadence === 'quarterly'
        ? `Q${first / 3 + 1} ${year}`
        : cadence === 'half_yearly'
          ? `H${first / 6 + 1} ${year}`
          : `${year}`;
  return { start, end, label };
}

type Row = ReportScheduleRow & { cadence: Cadence };
/** A schedule as `SELECT` below reads it. */
type Listed = Row & { type_name: string; owner: string | null; last_report_id: string | null };
/** What a request asks for. Nothing in it is checked before `clean`. */
export type ScheduleInput = {
  typeId?: unknown;
  title?: unknown;
  language?: unknown;
  cadence?: unknown;
  copyPrevious?: unknown;
  enabled?: unknown;
  startNow?: unknown;
};
const localDay = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const view = (r: Listed): ReportSchedule => ({
  id: r.id,
  typeId: r.type_id,
  typeName: r.type_name,
  title: r.title,
  language: r.language === 'de' ? 'de' : 'en',
  cadence: r.cadence,
  copyPrevious: !!r.copy_previous,
  enabled: !!r.enabled,
  lastPeriodEnd: r.last_period_end,
  lastReportId: r.last_report_id,
  owner: r.owner,
  // The day after the period that is running now ends.
  nextOn: nextRun(r.cadence),
});

function nextRun(cadence: Cadence, today = localDay()): string {
  const months = CADENCES[cadence];
  const [y, m] = today.split('-').map(Number);
  return iso(y, Math.floor((m - 1) / months) * months + months, 1);
}

const SELECT = `SELECT s.*, t.name AS type_name, u.name AS owner,
  (SELECT r.id FROM reports r WHERE r.schedule_id = s.id ORDER BY r.period_end DESC LIMIT 1) AS last_report_id
  FROM report_schedules s JOIN report_types t ON t.id = s.type_id LEFT JOIN users u ON u.id = s.created_by`;

export const listSchedules = (): ReportSchedule[] => all<Listed>(`${SELECT} ORDER BY t.name, s.created_at`).map(view);

function clean(input: ScheduleInput, before?: Row) {
  const typeId = input.typeId !== undefined ? String(input.typeId) : (before?.type_id ?? '');
  if (!one('SELECT 1 AS x FROM report_types WHERE id = ?', typeId)) throw badRequest('typeId must be a report type');
  const cadence = (input.cadence ?? before?.cadence) as Cadence;
  if (!Object.hasOwn(CADENCES, cadence)) throw badRequest(`cadence must be one of ${Object.keys(CADENCES).join(', ')}`);
  const title = (input.title !== undefined ? String(input.title) : (before?.title ?? '')).trim().slice(0, 150);
  if (!title) throw badRequest('title is required');
  const language = (input.language ?? before?.language) === 'de' ? 'de' : 'en';
  return {
    typeId,
    cadence,
    title,
    language,
    copyPrevious: input.copyPrevious !== undefined ? (input.copyPrevious ? 1 : 0) : (before?.copy_previous ?? 1),
    enabled: input.enabled !== undefined ? (input.enabled ? 1 : 0) : (before?.enabled ?? 1),
  };
}

export function createSchedule(input: ScheduleInput, actor: Actor): ReportSchedule {
  const c = clean(input || {});
  const id = uuid();
  // The period that has just ended counts as done: the first draft comes when the running period ends.
  // With `startNow` the draft for the period that has just ended is made right away.
  const done = input?.startNow ? null : lastPeriod(c.cadence, localDay(), 'en').end;
  run(
    'INSERT INTO report_schedules (id, type_id, title, language, cadence, copy_previous, enabled, last_period_end, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    id,
    c.typeId,
    c.title,
    c.language,
    c.cadence,
    c.copyPrevious,
    c.enabled,
    done,
    actor.id,
    now(),
  );
  audit({
    actor,
    action: 'report_schedule.created',
    entityType: 'report',
    entityId: id,
    summary: `${c.title} (${c.cadence})`,
  });
  if (input?.startNow) runDueReports();
  return view(one<Listed>(`${SELECT} WHERE s.id = ?`, id)!);
}

export function updateSchedule(id: string, input: ScheduleInput, actor: Actor): ReportSchedule {
  const before = one<Row>('SELECT * FROM report_schedules WHERE id = ?', id);
  if (!before) throw notFound('Schedule not found');
  const c = clean(input || {}, before);
  run(
    'UPDATE report_schedules SET type_id = ?, title = ?, language = ?, cadence = ?, copy_previous = ?, enabled = ? WHERE id = ?',
    c.typeId,
    c.title,
    c.language,
    c.cadence,
    c.copyPrevious,
    c.enabled,
    id,
  );
  // A new rhythm starts with its running period, like a new schedule.
  if (c.cadence !== before.cadence)
    run(
      'UPDATE report_schedules SET last_period_end = ? WHERE id = ?',
      lastPeriod(c.cadence, localDay(), 'en').end,
      id,
    );
  audit({
    actor,
    action: 'report_schedule.updated',
    entityType: 'report',
    entityId: id,
    summary: `${c.title} (${c.cadence})`,
  });
  return view(one<Listed>(`${SELECT} WHERE s.id = ?`, id)!);
}

export function deleteSchedule(id: string, actor: Actor): void {
  const s = one<Row>('SELECT * FROM report_schedules WHERE id = ?', id);
  if (!s) throw notFound('Schedule not found');
  run('DELETE FROM report_schedules WHERE id = ?', id);
  audit({ actor, action: 'report_schedule.deleted', entityType: 'report', entityId: id, summary: s.title });
}

/** Creates the drafts that are due. Called by the scheduler; safe to call any time. Returns the ids of the new reports. */
export function runDueReports(today = localDay()): string[] {
  const made: string[] = [];
  for (const s of all<Row>('SELECT * FROM report_schedules WHERE enabled = 1')) {
    const lang = s.language === 'de' ? 'de' : 'en';
    const p = lastPeriod(s.cadence, today, lang);
    if (s.last_period_end && s.last_period_end >= p.end) continue;
    try {
      const actor: Actor = { id: null, label: 'Report schedule' };
      const previous = s.copy_previous ? previousOf(s.type_id, p.start) : null;
      const { id } = createReport(
        {
          typeId: s.type_id,
          title: `${s.title} ${p.label}`,
          language: lang,
          period: { start: p.start, end: p.end },
          copyFrom: previous?.id,
        },
        actor,
      );
      run('UPDATE reports SET schedule_id = ? WHERE id = ?', s.id, id);
      run('UPDATE report_schedules SET last_period_end = ? WHERE id = ?', p.end, s.id);
      notify([s.created_by], { kind: 'report', title: `${s.title} ${p.label}`, link: `/reports/${id}` });
      made.push(id);
    } catch (err) {
      // A schedule whose report type no longer works must not stop the others. It is tried again at the next tick.
      console.error('Scheduled report failed', s.id, err);
    }
  }
  return made;
}
