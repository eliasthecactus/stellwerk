/**
 * Awareness and training (ISO/IEC 27001 7.2, 7.3, A.6.3; NIS 2 Art. 20 para. 2 and Art. 21 para. 2 g), on the campaign
 * engine. A training is a record of the register `trainings`; a campaign assigns it to people by a date. Completion
 * comes in four ways: declared by the person (sealed), recorded by a trainer, imported from a CSV of a learning
 * platform, or pushed through the API. Phishing simulations are trainings of their own kind: their campaign holds the
 * results, by default as counts only, because per-person results are sensitive employee data.
 */
import { addDays, addMonths, dayOf, today } from '../day.js';
import { all, one, parse, run, tx } from '../db.js';
import { now, uuid } from '../crypto.js';
import { HttpError, badRequest, forbidden, notFound, systemActor, type Actor, type AuthUser } from '../http.js';
import { recordEvidence } from './assurance.js';
import { audit } from './audit.js';
import { resolve, type Audience, type Person } from './audience.js';
import {
  addPeople,
  attachFile,
  createCampaign,
  csvOf,
  getCampaign,
  itemsOf,
  itemToken,
  linkOf,
  linkedControls,
  localeOf,
  optionsOf,
  registerKind,
  resultsOf,
  swissDate,
  type CampaignRow,
  type ItemRow,
  type Target,
} from './campaigns.js';
import { recordDecision } from './decisions.js';
import { parseCsv, MAX_IMPORT_ROWS } from './import.js';
import { graphItems } from './kpis.js';
import { findRecord, getRecord, type RecData } from './records.js';
import { getSettings } from './settings.js';
import type { RecordRow } from '../rows.js';

const FREQ: Record<string, number> = { yearly: 12, two_years: 24 };
const OPEN = ['assigned', 'overdue'];
type Result = {
  completed_on?: string;
  score?: number;
  passed?: boolean;
  source?: string;
  recorded_by?: string;
  opened?: boolean;
  clicked?: boolean;
  submitted?: boolean;
  reported?: boolean;
  note?: string;
};
const resultOf = (i: Pick<ItemRow, 'result'>) => parse<Result>(i.result, {});
const dueOf = (c: CampaignRow, i: ItemRow) => i.due_date ?? c.due_date;
const isPhishing = (c: CampaignRow) => !!optionsOf(c).phishing;

export type PhishingCounts = { sent: number; opened: number; clicked: number; submitted: number; reported: number };

// ----- figures -----

function phishingCounts(c: CampaignRow): PhishingCounts {
  const items = itemsOf(c.id);
  if (items.length) {
    const r = items.map(resultOf);
    return {
      sent: items.length,
      opened: r.filter((x) => x.opened || x.clicked).length,
      clicked: r.filter((x) => x.clicked).length,
      submitted: r.filter((x) => x.submitted).length,
      reported: r.filter((x) => x.reported).length,
    };
  }
  return { sent: 0, opened: 0, clicked: 0, submitted: 0, reported: 0, ...resultsOf(c).phishing };
}

const pct = (a: number, b: number) => (b ? Math.round((1000 * a) / b) / 10 : 0);

function trainingCounts(c: CampaignRow): Record<string, number | null> {
  if (isPhishing(c)) {
    const p = phishingCounts(c);
    return { ...p, clickRate: pct(p.clicked, p.sent), reportRate: pct(p.reported, p.sent) };
  }
  const rows = all<{ status: string; n: number }>(
    'SELECT status, COUNT(*) AS n FROM campaign_items WHERE campaign_id = ? GROUP BY status',
    c.id,
  );
  const by = (s: string) => rows.find((r) => r.status === s)?.n ?? 0;
  const assigned = rows.reduce((s, r) => s + r.n, 0) - by('exempt');
  const scores = itemsOf(c.id)
    .map(resultOf)
    .map((r) => r.score)
    .filter((x): x is number => typeof x === 'number');
  return {
    total: assigned,
    completed: by('completed'),
    failed: by('failed'),
    overdue: by('overdue'),
    exempt: by('exempt'),
    open: by('assigned') + by('overdue'),
    rate: pct(by('completed'), assigned),
    averageScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
  };
}

/**
 * The computed fields of a training: each person counts once, with their latest assignment in any campaign. A
 * completion older than the frequency no longer counts as completed.
 */
export function refreshTraining(trainingId: string): void {
  const rec = one<{ data: string }>("SELECT data FROM records WHERE id = ? AND module = 'trainings'", trainingId);
  if (!rec) return;
  const data = parse<RecData>(rec.data, {});
  let patch: Record<string, unknown>;
  if (data.kind === 'phishing')
    patch = {
      assigned_count: null,
      completed_count: null,
      overdue_count: null,
      completion_rate: null,
      last_completed: null,
    };
  else {
    const rows = all<ItemRow & { campaign_due: string | null }>(
      `SELECT i.*, c.due_date AS campaign_due FROM campaign_items i JOIN campaigns c ON c.id = i.campaign_id
       WHERE c.record_id = ? AND c.kind = 'training' AND c.status != 'draft' ORDER BY COALESCE(i.done_at, i.sent_at, c.sent_at, c.created_at)`,
      trainingId,
    );
    const latest = new Map<string, ItemRow>();
    for (const r of rows) {
      const k = (r.user_id ?? r.email ?? r.id).toLowerCase();
      const prev = latest.get(k);
      // An open assignment wins over an older completion; a completion over an older open one. An exemption has no
      // date of its own and wins over what came before it, or an old completion would still count the person.
      if (!prev || (r.done_at ?? '') >= (prev.done_at ?? '') || OPEN.includes(r.status) || r.status === 'exempt')
        latest.set(k, r);
    }
    const months = FREQ[String(data.frequency)];
    const people = [...latest.values()].filter((r) => r.status !== 'exempt');
    const done = people.filter(
      (r) =>
        r.status === 'completed' &&
        (!months || addMonths(resultOf(r).completed_on ?? dayOf(r.done_at!), months) >= today()),
    );
    const dates = rows
      .filter((r) => r.status === 'completed')
      .map((r) => resultOf(r).completed_on)
      .filter((x): x is string => !!x)
      .sort();
    patch = {
      assigned_count: people.length || null,
      completed_count: people.length ? done.length : null,
      overdue_count: people.length ? people.filter((r) => r.status === 'overdue').length : null,
      completion_rate: people.length ? pct(done.length, people.length) : null,
      last_completed: dates.at(-1) ?? null,
    };
  }
  if (Object.entries(patch).every(([k, v]) => (data[k] ?? null) === v)) return;
  run('UPDATE records SET data = ? WHERE id = ?', JSON.stringify({ ...data, ...patch }), trainingId);
}

// ----- the kind -----

registerKind('training', {
  module: 'trainings',
  prepare(input, record) {
    if (!record) throw badRequest('Choose the training to assign');
    if (record.status === 'retired') throw new HttpError(409, 'The training is retired');
    const phishing = record.data.kind === 'phishing';
    return {
      options: {
        selfDeclare: input.selfDeclare !== false,
        phishing,
        continuous: input.continuous === true,
        ...(typeof input.source === 'string' ? { source: input.source.slice(0, 40) } : {}),
      },
      title: `${getRecord(record.id).title} ${phishing ? today() : new Date().getFullYear()}`,
    };
  },
  usesAudience: (c) => !isPhishing(c),
  targets(c, onlyOpen) {
    if (isPhishing(c)) return [];
    return all<ItemRow & { locale: string | null; active: number | null }>(
      `SELECT i.*, u.locale, u.active FROM campaign_items i LEFT JOIN users u ON u.id = i.user_id WHERE i.campaign_id = ? ${onlyOpen ? "AND i.status IN ('assigned', 'overdue')" : ''}`,
      c.id,
    )
      .filter((i) => i.email && (i.user_id === null || i.active === 1))
      .map((i): Target => ({
        id: i.id,
        name: i.name,
        email: i.email!,
        user_id: i.user_id,
        locale: localeOf(i.locale),
        link: linkOf(itemToken(i.id)),
        external: !i.user_id,
      }));
  },
  mail(c, t, reminder, org) {
    const training = c.record_id ? findRecord(c.record_id) : null;
    const name = training?.title ?? c.title;
    const url = training?.data.url ? String(training.data.url) : '';
    const item = one<ItemRow>('SELECT * FROM campaign_items WHERE id = ?', t.id);
    const due = item ? dueOf(c, item) : c.due_date;
    const self = optionsOf(c).selfDeclare !== false;
    if (t.locale === 'de')
      return {
        subject: `${reminder ? 'Erinnerung: ' : ''}Schulung "${name}"`,
        lines: [
          t.name ? `Guten Tag ${t.name}` : 'Guten Tag',
          reminder
            ? `Die Schulung "${name}" ist für Sie noch offen.`
            : `${org} bittet Sie, die Schulung "${name}" zu absolvieren.`,
          c.message,
          url ? `Zur Schulung: ${url}` : '',
          due ? `Bitte schliessen Sie sie bis am ${swissDate(due)} ab.` : '',
          self
            ? 'Bestätigen Sie den Abschluss danach mit dem persönlichen Link. Bitte leiten Sie ihn nicht weiter.'
            : '',
          `Freundliche Grüsse\n${org}`,
        ],
        button: self ? 'Abschluss bestätigen' : 'Schulung ansehen',
      };
    return {
      subject: `${reminder ? 'Reminder: ' : ''}Training "${name}"`,
      lines: [
        t.name ? `Hello ${t.name},` : 'Hello,',
        reminder
          ? `The training "${name}" is still open for you.`
          : `${org} asks you to complete the training "${name}".`,
        c.message,
        url ? `The training: ${url}` : '',
        due ? `Please complete it by ${due}.` : '',
        self ? 'Afterwards, confirm it with your personal link. Please do not forward it.' : '',
        `Kind regards\n${org}`,
      ],
      button: self ? 'Confirm completion' : 'View the training',
    };
  },
  shapeItem(c, i, manage) {
    // Per-person phishing results are seen only by people who run campaigns.
    if (isPhishing(c) && !manage) return null;
    const r = resultOf(i);
    const due = dueOf(c, i);
    return {
      id: i.id,
      name: i.name,
      email: i.email,
      user_id: i.user_id,
      status: i.status,
      due,
      overdue: i.status === 'overdue' || (i.status === 'assigned' && !!due && due < today()),
      completed_on: r.completed_on ?? null,
      score: r.score ?? null,
      passed: r.passed ?? null,
      source: r.source ?? null,
      recorded_by: r.recorded_by ?? null,
      sealed: !!i.decision_id,
      opened: r.opened ?? null,
      clicked: r.clicked ?? null,
      submitted: r.submitted ?? null,
      reported: r.reported ?? null,
      note: r.note ?? null,
      sent_at: i.sent_at,
      reminders: i.reminders,
      done_at: i.done_at,
    };
  },
  counts: trainingCounts,
  openWork: () => [],
  close(c, actor) {
    const counts = trainingCounts(c);
    // The campaign of a deleted training can still be closed; it leaves no evidence.
    const training = c.record_id ? findRecord(c.record_id) : null;
    const results: Record<string, unknown> = { counts, evidence: [] as string[] };
    if (!training) return results;
    const months = FREQ[String(training.data.frequency)] ?? 12;
    const threshold = getSettings().training.completionThreshold;
    const phishing = isPhishing(c);
    // The rate of a training is always a number: only the average score can be missing.
    const outcome = phishing
      ? 'pass'
      : (counts.rate as number) >= threshold
        ? 'pass'
        : (counts.rate as number) >= 50
          ? 'partial'
          : 'fail';
    const description = phishing
      ? `Phishing simulation "${c.title}": ${counts.sent} sent, ${counts.clicked} clicked (${counts.clickRate} %), ${counts.submitted} entered data, ${counts.reported} reported (${counts.reportRate} %).`
      : `Training campaign "${c.title}": ${counts.completed} of ${counts.total} completed (${counts.rate} %), ${counts.failed} failed, ${counts.open} not completed${counts.averageScore !== null ? `, average score ${counts.averageScore} %` : ''}. Threshold ${threshold} %.`;
    const list =
      !phishing || itemsOf(c.id).length
        ? csvOf(
            [
              'name',
              'email',
              'status',
              'due',
              'completed_on',
              'score',
              'passed',
              'source',
              'sealed',
              'opened',
              'clicked',
              'submitted',
              'reported',
            ],
            itemsOf(c.id).map((i) => {
              const r = resultOf(i);
              return [
                i.name,
                i.email,
                i.status,
                dueOf(c, i),
                r.completed_on,
                r.score,
                r.passed,
                r.source,
                i.decision_id ? 'yes' : '',
                r.opened,
                r.clicked,
                r.submitted,
                r.reported,
              ];
            }),
          )
        : null;
    for (const controlId of linkedControls(training.id)) {
      // Only the controls the training covers (or is otherwise linked to) get evidence; it stays valid one cycle.
      const ev = recordEvidence(
        controlId,
        {
          title: `${training.ref} ${c.title}`.slice(0, 300),
          result: outcome,
          method: phishing ? 'test' : 'report',
          collected_on: today(),
          valid_until: addMonths(today(), months),
          description,
        },
        actor,
      );
      if (list) attachFile(ev.id, `${c.title}.csv`, 'text/csv', list, actor.id);
      (results.evidence as string[]).push(ev.id);
    }
    // A training with a frequency gets a draft for the next cycle, with the same people, unless it is assigned continuously.
    if (
      !phishing &&
      FREQ[String(training.data.frequency)] &&
      !training.data.assign_continuously &&
      !optionsOf(c).continuous &&
      training.status === 'active'
    ) {
      const audience = parse<Audience>(c.audience, { groups: [], users: [], externals: [] });
      const next = createCampaign(
        {
          kind: 'training',
          recordId: training.id,
          title: `${training.title} ${new Date().getFullYear() + months / 12}`,
          message: c.message,
          dueDate: c.due_date ? addMonths(c.due_date, months) : addMonths(today(), months),
          reminderDays: c.reminder_days,
          followGroups: !!c.follow_groups,
          groups: audience.groups,
          users: audience.users,
          externals: audience.externals,
          options: { selfDeclare: optionsOf(c).selfDeclare !== false },
        },
        { id: c.created_by ?? '', name: 'Stellwerk' } as AuthUser,
        systemActor,
      );
      results.nextCampaign = next.id;
    }
    refreshTraining(training.id);
    return results;
  },
  changed(c) {
    if (c.record_id) refreshTraining(c.record_id);
  },
  housekeeping(c) {
    if (isPhishing(c)) return;
    const audience = parse<Audience>(c.audience, { groups: [], users: [], externals: [] });
    if (c.follow_groups && audience.groups.length) {
      // Somebody who joins a group later gets 30 days when the campaign's own date has passed or is too close.
      const due = !c.due_date || c.due_date < addDays(today(), 30) ? addDays(today(), 30) : null;
      const added = addPeople(c, resolve({ groups: audience.groups, users: [], externals: [] }), due);
      if (added.length)
        audit({
          actor: systemActor,
          action: 'campaign.extended',
          entityType: 'campaigns',
          entityId: c.id,
          summary: `${added.length} new group member(s) added`,
        });
    }
    run(
      `UPDATE campaign_items SET status = 'overdue' WHERE campaign_id = ? AND status = 'assigned' AND COALESCE(due_date, ?) < ?`,
      c.id,
      c.due_date,
      today(),
    );
    // And back, once the date was moved out or taken off.
    run(
      `UPDATE campaign_items SET status = 'assigned' WHERE campaign_id = ? AND status = 'overdue' AND COALESCE(COALESCE(due_date, ?) >= ?, 1)`,
      c.id,
      c.due_date,
      today(),
    );
    if (c.record_id) refreshTraining(c.record_id);
  },
  daily() {
    assignContinuously();
    for (const t of all<{ id: string }>("SELECT id FROM records WHERE module = 'trainings' AND deleted_at IS NULL"))
      refreshTraining(t.id);
  },
});

/**
 * Trainings assigned continuously: one frequency after somebody last completed a training, they get it again, 30 days
 * before it runs out. The assignments go to the training's ongoing campaign, which is made when needed.
 */
export function assignContinuously(): number {
  let n = 0;
  for (const t of all<{
    id: string;
  }>(`SELECT id FROM records WHERE module = 'trainings' AND deleted_at IS NULL AND status = 'active'
    AND json_extract(data, '$.assign_continuously') = 1 AND json_extract(data, '$.frequency') IN ('yearly', 'two_years')`)) {
    const training = getRecord(t.id);
    const months = FREQ[String(training.data.frequency)];
    const rows = all<ItemRow>(
      `SELECT i.* FROM campaign_items i JOIN campaigns c ON c.id = i.campaign_id WHERE c.record_id = ? AND c.kind = 'training' AND c.status != 'draft'`,
      t.id,
    );
    const people = new Map<string, ItemRow[]>();
    for (const r of rows) {
      const k = (r.email ?? '').toLowerCase();
      if (k) people.set(k, [...(people.get(k) ?? []), r]);
    }
    const due: { person: Person; date: string }[] = [];
    for (const [, items] of people) {
      if (
        items.some(
          (i) =>
            OPEN.includes(i.status) && one("SELECT 1 FROM campaigns WHERE id = ? AND status = 'active'", i.campaign_id),
        )
      )
        continue;
      // A failed attempt carries a date too, and is no completion.
      const last = items
        .filter((i) => i.status === 'completed')
        .map((i) => resultOf(i).completed_on)
        .filter((x): x is string => !!x)
        .sort()
        .at(-1);
      if (!last) continue;
      const runsOut = addMonths(last, months);
      if (addDays(runsOut, -30) > today()) continue;
      const i = items[0];
      const user = i.user_id
        ? one<{ id: string; name: string; email: string; locale: string | null; active: number }>(
            'SELECT id, name, email, locale, active FROM users WHERE id = ?',
            i.user_id,
          )
        : null;
      if (i.user_id && (!user || !user.active)) continue;
      due.push({
        person: user
          ? { user_id: user.id, name: user.name, email: user.email, external: false, locale: user.locale }
          : { user_id: null, name: i.name, email: i.email!, external: true },
        date: runsOut < today() ? addDays(today(), 14) : runsOut,
      });
    }
    if (!due.length) continue;
    let c = one<CampaignRow>(
      "SELECT * FROM campaigns WHERE record_id = ? AND kind = 'training' AND status = 'active' AND json_extract(options, '$.continuous') = 1 ORDER BY created_at DESC",
      t.id,
    );
    if (!c) {
      const made = createCampaign(
        {
          kind: 'training',
          recordId: t.id,
          title: `${training.title} (${getSettings().general.locale === 'de' ? 'laufend' : 'ongoing'})`,
          followGroups: false,
          options: { continuous: true, selfDeclare: true },
        },
        { id: training.owner_id ?? '', name: 'Stellwerk' } as AuthUser,
        systemActor,
      );
      run("UPDATE campaigns SET status = 'active', sent_at = ? WHERE id = ?", now(), made.id);
      c = getCampaign(made.id);
    }
    for (const d of due) n += addPeople(c, [d.person], d.date, { evenIfRemoved: true, again: true }).length;
  }
  return n;
}

// ----- completions -----

export type Completion = {
  email?: unknown;
  completed_on?: unknown;
  score?: unknown;
  passed?: unknown;
  status?: unknown;
  note?: unknown;
};

function cleanCompletion(x: Completion, training: { data: RecData }) {
  const email = String(x.email ?? '')
    .trim()
    .toLowerCase();
  if (!email) throw new Error('no email address');
  const status = x.status === undefined || x.status === null || x.status === '' ? null : String(x.status);
  if (status && !['completed', 'failed', 'exempt'].includes(status))
    throw new Error(`status "${status}" is not completed, failed or exempt`);
  const completedOn =
    x.completed_on === undefined || x.completed_on === null || x.completed_on === ''
      ? status === 'exempt'
        ? null
        : today()
      : String(x.completed_on).slice(0, 10);
  if (completedOn && (!/^\d{4}-\d{2}-\d{2}$/.test(completedOn) || Number.isNaN(Date.parse(completedOn))))
    throw new Error(`"${x.completed_on}" is not a date (YYYY-MM-DD)`);
  if (completedOn && completedOn > today()) throw new Error('the completion date is in the future');
  let score: number | undefined;
  if (x.score !== undefined && x.score !== null && x.score !== '') {
    score = Number(String(x.score).replace('%', '').replace(',', '.').trim());
    if (!Number.isFinite(score) || score < 0 || score > 100) throw new Error(`score "${x.score}" is not a percentage`);
  }
  const passMark = typeof training.data.pass_mark === 'number' ? training.data.pass_mark : null;
  const passed =
    typeof x.passed === 'boolean'
      ? x.passed
      : x.passed !== undefined && x.passed !== null && x.passed !== ''
        ? passedOf(x.passed)
        : score !== undefined && passMark !== null
          ? score >= passMark
          : undefined;
  const final = status ?? (passed === false ? 'failed' : 'completed');
  return {
    email,
    status: final,
    completedOn,
    score,
    passed,
    note: typeof x.note === 'string' ? x.note.slice(0, 500) : undefined,
  };
}

// Learning platforms write the result as a word. One that is neither yes nor no is refused: read as "no", it would
// record a failure that nobody reported.
const PASSED = /^(pass|passed|bestanden|erfüllt|ok)$/i,
  NOT_PASSED = /^(0|false|no|n|nein|falsch|fail|failed|not passed|nicht bestanden|durchgefallen)$/i;
function passedOf(v: unknown): boolean {
  const s = String(v).trim();
  if (truthy(s) || PASSED.test(s)) return true;
  if (NOT_PASSED.test(s)) return false;
  throw new Error(`passed "${s}" is neither yes nor no`);
}

const truthy = (v: unknown) =>
  typeof v === 'boolean'
    ? v
    : /^(1|true|yes|ja|x|y|wahr)$/i.test(String(v ?? '').trim()) || /^\d{4}-\d{2}-\d{2}/.test(String(v ?? '').trim());

/**
 * Records completions for a list of people, by email: from a trainer, a learning platform or the API. People not
 * assigned are reported, or assigned first with `addMissing`. Returns what was done per line.
 */
export function recordCompletions(
  campaignId: string,
  entries: Completion[],
  opts: { source: string; actor: Actor; addMissing?: boolean; dryRun?: boolean },
) {
  const c = getCampaign(campaignId);
  if (c.kind !== 'training' || isPhishing(c))
    throw badRequest('Completions are recorded on a training campaign; phishing results are imported');
  if (c.status !== 'active')
    throw new HttpError(409, c.status === 'draft' ? 'Send the campaign first' : 'This campaign is closed');
  if (!Array.isArray(entries) || !entries.length) throw badRequest('Nothing to record');
  if (entries.length > MAX_IMPORT_ROWS) throw badRequest(`At most ${MAX_IMPORT_ROWS} lines at a time`);
  const training = getRecord(c.record_id!);
  const rows: {
    line: number;
    email: string;
    name: string;
    action: 'complete' | 'update' | 'add' | 'unchanged' | 'not_assigned' | 'error';
    status?: string;
    errors: string[];
  }[] = [];
  const run1 = () =>
    entries.forEach((x, n) => {
      let v: ReturnType<typeof cleanCompletion>;
      try {
        v = cleanCompletion(x, training);
      } catch (e) {
        rows.push({
          line: n + 1,
          email: String(x?.email ?? ''),
          name: '',
          action: 'error',
          errors: [(e as Error).message],
        });
        return;
      }
      // In the ongoing campaign of a training somebody can have several items: the open one counts, else the latest.
      let item = one<ItemRow>(
        "SELECT * FROM campaign_items WHERE campaign_id = ? AND email = ? ORDER BY status IN ('assigned', 'overdue') DESC, done_at DESC, rowid DESC LIMIT 1",
        c.id,
        v.email,
      );
      let action: (typeof rows)[number]['action'] = item
        ? OPEN.includes(item.status)
          ? 'complete'
          : 'update'
        : opts.addMissing
          ? 'add'
          : 'not_assigned';
      if (item && item.decision_id) action = 'unchanged';
      if (item && !item.decision_id) {
        const r = resultOf(item);
        if (item.status === v.status && r.completed_on === (v.completedOn ?? undefined) && r.score === v.score)
          action = 'unchanged';
      }
      rows.push({ line: n + 1, email: v.email, name: item?.name ?? '', action, status: v.status, errors: [] });
      if (opts.dryRun || action === 'unchanged' || action === 'not_assigned') return;
      if (!item) {
        const u = one<{ id: string; name: string; email: string; locale: string | null }>(
          'SELECT id, name, email, locale FROM users WHERE email = ? AND active = 1',
          v.email,
        );
        // Added without a mail: the completion is already there.
        item = addPeople(
          { ...c, status: 'draft' },
          [
            u
              ? { user_id: u.id, name: u.name, email: u.email, external: false, locale: u.locale }
              : { user_id: null, name: '', email: v.email, external: true },
          ],
          null,
          { evenIfRemoved: true },
        )[0];
        if (!item) return;
      }
      const result: Result = {
        ...(v.completedOn ? { completed_on: v.completedOn } : {}),
        ...(v.score !== undefined ? { score: v.score } : {}),
        ...(v.passed !== undefined ? { passed: v.passed } : {}),
        source: opts.source,
        recorded_by: opts.actor.label,
        ...(v.note ? { note: v.note } : {}),
      };
      run(
        'UPDATE campaign_items SET status = ?, result = ?, done_at = ? WHERE id = ?',
        v.status,
        JSON.stringify(result),
        v.status === 'exempt' ? null : now(),
        item.id,
      );
    });
  if (opts.dryRun) run1();
  else tx(run1);
  const count = (a: string) => rows.filter((r) => r.action === a).length;
  if (!opts.dryRun) {
    refreshTraining(training.id);
    audit({
      actor: opts.actor,
      action: 'training.completions',
      entityType: 'trainings',
      entityId: training.id,
      summary: `${count('complete') + count('update') + count('add')} recorded (${opts.source})`,
      details: { campaign: c.id },
    });
  }
  return {
    dryRun: !!opts.dryRun,
    rows,
    counts: {
      complete: count('complete'),
      update: count('update'),
      add: count('add'),
      unchanged: count('unchanged'),
      notAssigned: count('not_assigned'),
      error: count('error'),
    },
  };
}

const ALIASES: Record<string, string[]> = {
  email: ['email', 'e-mail', 'mail', 'user', 'upn', 'userprincipalname', 'login', 'benutzer'],
  name: ['name', 'display name', 'displayname', 'full name'],
  completed_on: [
    'completed_on',
    'completed',
    'completion date',
    'completed at',
    'date',
    'datum',
    'abgeschlossen',
    'abschluss',
  ],
  score: ['score', 'result', 'percent', 'punkte', 'ergebnis'],
  passed: ['passed', 'pass', 'bestanden'],
  status: ['status'],
  opened: ['opened', 'geöffnet', 'email opened'],
  clicked: ['clicked', 'link clicked', 'geklickt'],
  submitted: ['submitted', 'submitted_data', 'credentials', 'data entered', 'compromised', 'daten eingegeben'],
  reported: ['reported', 'gemeldet'],
};

/** Reads a CSV by its header row: known column names in English or German, case and spaces ignored. */
export function readTable(csv: unknown): { head: string[]; columns: Record<string, number>; rows: string[][] } {
  if (typeof csv !== 'string' || !csv.trim()) throw badRequest('Paste or upload a CSV with a header row');
  const all1 = parseCsv(csv);
  if (all1.length < 2) throw badRequest('The CSV has no lines below the header');
  if (all1.length - 1 > MAX_IMPORT_ROWS) throw badRequest(`At most ${MAX_IMPORT_ROWS} lines at a time`);
  const head = all1[0].map((h) =>
    h
      .trim()
      .toLowerCase()
      .replace(/[_\s]+/g, ' '),
  );
  const columns: Record<string, number> = {};
  for (const [k, names] of Object.entries(ALIASES)) {
    const at = head.findIndex((h) => names.some((n) => n.replace(/[_\s]+/g, ' ') === h));
    if (at >= 0) columns[k] = at;
  }
  return { head, columns, rows: all1.slice(1) };
}

export function importCompletions(
  campaignId: string,
  input: { csv?: unknown; dryRun?: unknown; addMissing?: unknown },
  actor: Actor,
) {
  const c = getCampaign(campaignId);
  if (isPhishing(c)) return importPhishing(campaignId, input, actor, 'csv');
  const t = readTable(input.csv);
  if (t.columns.email === undefined) throw badRequest('The CSV needs a column "email"');
  const at = (r: string[], k: string) => (t.columns[k] === undefined ? undefined : (r[t.columns[k]] ?? '').trim());
  const entries: Completion[] = t.rows.map((r) => ({
    email: at(r, 'email'),
    completed_on: normalDate(at(r, 'completed_on')),
    score: at(r, 'score'),
    passed: at(r, 'passed'),
    status: at(r, 'status')?.toLowerCase() || undefined,
  }));
  return recordCompletions(campaignId, entries, {
    source: 'import',
    actor,
    addMissing: input.addMissing === true,
    dryRun: input.dryRun !== false,
  });
}

/** 21.12.2026, 21/12/2026 and 2026-12-21T10:00 all become 2026-12-21. */
function normalDate(v: string | undefined): string | undefined {
  if (!v) return v;
  const swiss = /^(\d{1,2})[./](\d{1,2})[./](\d{4})/.exec(v);
  if (swiss) return `${swiss[3]}-${swiss[2].padStart(2, '0')}-${swiss[1].padStart(2, '0')}`;
  return v.slice(0, 10);
}

/** The person declares completion: in the application or by the personal link. Sealed as a decision. */
export function selfDeclare(
  itemId: string,
  by: { id: string | null; name: string; method: 'session' | 'link'; ip: string; userAgent: string },
  completedOn: unknown,
) {
  const i = one<ItemRow>('SELECT * FROM campaign_items WHERE id = ?', itemId);
  if (!i) throw notFound('Not found');
  const c = getCampaign(i.campaign_id);
  if (c.kind !== 'training' || isPhishing(c)) throw notFound('Not found');
  if (c.status !== 'active') throw new HttpError(410, 'This assignment has been closed');
  if (optionsOf(c).selfDeclare === false)
    throw new HttpError(409, 'Completion is recorded by the trainer for this training');
  if (!OPEN.includes(i.status)) throw new HttpError(409, 'Completion is already recorded');
  const day = completedOn === undefined || completedOn === null || completedOn === '' ? today() : String(completedOn);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today())
    throw badRequest('The completion date must be a date that has passed (YYYY-MM-DD)');
  const training = getRecord(c.record_id!);
  return tx(() => {
    const d = recordDecision({
      kind: 'training.completed',
      recordId: training.id,
      subjectId: i.id,
      outcome: 'completed',
      by: { id: by.id, name: by.name },
      statement: {
        campaign: c.id,
        item: i.id,
        training: training.ref,
        title: training.title,
        email: (i.email ?? '').toLowerCase(),
        completed_on: day,
        method: by.method,
        ip: by.ip,
        user_agent: by.userAgent.slice(0, 300),
      },
    });
    run(
      "UPDATE campaign_items SET status = 'completed', result = ?, decision_id = ?, done_at = ? WHERE id = ?",
      JSON.stringify({ completed_on: day, source: 'self' }),
      d.id,
      now(),
      i.id,
    );
    audit({
      actor: { id: by.id, label: by.method === 'link' ? `${by.name} (personal link)` : by.name, ip: by.ip },
      action: 'training.completed',
      entityType: 'trainings',
      entityId: training.id,
      summary: `${by.name} <${i.email}>`,
      details: { campaign: c.id, decision: d.id },
    });
    refreshTraining(training.id);
    return { completedOn: day, decision: d.id };
  });
}

export function trainingView(i: ItemRow) {
  const c = getCampaign(i.campaign_id);
  const training = c.record_id ? getRecord(c.record_id) : null;
  const s = getSettings();
  return {
    kind: 'training' as const,
    id: i.id,
    name: i.name,
    status: i.status,
    closed: c.status !== 'active',
    due: dueOf(c, i),
    message: c.message,
    selfDeclare: optionsOf(c).selfDeclare !== false,
    completedOn: resultOf(i).completed_on ?? null,
    orgName: s.general.orgName,
    locale: s.general.locale,
    training: training
      ? {
          title: training.title,
          description: training.data.description ?? '',
          url: training.data.url ?? null,
          duration: training.data.duration_minutes ?? null,
        }
      : null,
  };
}

// ----- phishing -----

/**
 * Phishing results from a CSV or from Microsoft Defender. Without the setting for per-person results only the counts
 * are kept: the names in the import are not stored anywhere.
 */
export function importPhishing(
  campaignId: string,
  input: { csv?: unknown; dryRun?: unknown; rows?: PhishingRow[] },
  actor: Actor,
  source: 'csv' | 'defender',
) {
  const c = getCampaign(campaignId);
  if (!isPhishing(c)) throw badRequest('This is not a phishing simulation');
  if (c.status === 'closed') throw new HttpError(409, 'This campaign is closed');
  let rows: PhishingRow[];
  if (input.rows) rows = input.rows;
  else {
    const t = readTable(input.csv);
    if (t.columns.email === undefined) throw badRequest('The CSV needs a column "email"');
    const at = (r: string[], k: string) => (t.columns[k] === undefined ? '' : (r[t.columns[k]] ?? '').trim());
    rows = t.rows
      .map((r) => ({
        email: at(r, 'email').toLowerCase(),
        name: at(r, 'name'),
        opened: truthy(at(r, 'opened')),
        clicked: truthy(at(r, 'clicked')),
        submitted: truthy(at(r, 'submitted')),
        reported: truthy(at(r, 'reported')),
      }))
      .filter((r) => r.email);
  }
  const counts: PhishingCounts = {
    sent: rows.length,
    opened: rows.filter((r) => r.opened || r.clicked).length,
    clicked: rows.filter((r) => r.clicked).length,
    submitted: rows.filter((r) => r.submitted).length,
    reported: rows.filter((r) => r.reported).length,
  };
  const perPerson = getSettings().training.phishingPerPerson;
  if (input.dryRun !== false && !input.rows)
    return { dryRun: true, perPerson, counts, people: perPerson ? rows.length : 0 };
  tx(() => {
    if (perPerson) {
      run('DELETE FROM campaign_items WHERE campaign_id = ?', c.id);
      for (const r of rows) {
        const u = one<{ id: string; name: string }>('SELECT id, name FROM users WHERE email = ?', r.email);
        run(
          "INSERT INTO campaign_items (id, campaign_id, user_id, name, email, status, result, done_at) VALUES (?,?,?,?,?,'completed',?,?)",
          uuid(),
          c.id,
          u?.id ?? null,
          u?.name ?? r.name ?? '',
          r.email,
          JSON.stringify({
            opened: r.opened || r.clicked,
            clicked: r.clicked,
            submitted: r.submitted,
            reported: r.reported,
            source,
          }),
          now(),
        );
      }
    } else run('DELETE FROM campaign_items WHERE campaign_id = ?', c.id);
    const results = { ...resultsOf(c), phishing: counts, importedAt: now(), importSource: source };
    run(
      `UPDATE campaigns SET results = ?, status = CASE status WHEN 'draft' THEN 'active' ELSE status END, sent_at = COALESCE(sent_at, ?) WHERE id = ?`,
      JSON.stringify(results),
      now(),
      c.id,
    );
    audit({
      actor,
      action: 'training.phishing_imported',
      entityType: 'campaigns',
      entityId: c.id,
      summary: `${counts.sent} sent, ${counts.clicked} clicked, ${counts.reported} reported (${perPerson ? 'per person' : 'counts only'})`,
    });
  });
  return { dryRun: false, perPerson, counts, people: perPerson ? rows.length : 0 };
}

export type PhishingRow = {
  email: string;
  name?: string;
  opened: boolean;
  clicked: boolean;
  submitted: boolean;
  reported: boolean;
};

/** A simulation as Microsoft Graph lists it, with what is read of it. */
type GraphSimulation = {
  id: string;
  displayName?: string | null;
  status?: string | null;
  launchDateTime?: string | null;
  completionDateTime?: string | null;
  attackTechnique?: string | null;
};
/** What one person did in a simulation. */
type GraphSimulationUser = {
  simulationUser?: { email?: string | null; displayName?: string | null } | null;
  simulationEvents?: ({ eventName?: string | null } | null)[] | null;
  isCompromised?: boolean | null;
  reportedPhishDateTime?: string | null;
};

/** Attack simulations in Microsoft Defender, newest first (permission AttackSimulation.Read.All). */
export async function defenderSimulations() {
  const items = await graphItems<GraphSimulation>(
    '/v1.0/security/attackSimulation/simulations',
    'the list of simulations',
  );
  return items
    .map((s: GraphSimulation) => ({
      id: String(s.id),
      name: String(s.displayName ?? ''),
      status: s.status ?? null,
      launched: s.launchDateTime ?? null,
      completed: s.completionDateTime ?? null,
      technique: s.attackTechnique ?? null,
    }))
    .sort((a, b) => String(b.launched ?? '').localeCompare(String(a.launched ?? '')));
}

export async function importDefender(campaignId: string, simulationId: unknown, actor: Actor) {
  if (typeof simulationId !== 'string' || !/^[\w-]{1,100}$/.test(simulationId)) throw badRequest('Choose a simulation');
  const users = await graphItems(
    `/v1.0/security/attackSimulation/simulations/${encodeURIComponent(simulationId)}/report/simulationUsers`,
    'a simulation',
  );
  const has = (u: GraphSimulationUser, ...names: string[]) =>
    Array.isArray(u.simulationEvents) && u.simulationEvents.some((e) => names.includes(String(e?.eventName)));
  const rows: PhishingRow[] = users
    .map((u: GraphSimulationUser) => ({
      email: String(u.simulationUser?.email ?? '').toLowerCase(),
      name: String(u.simulationUser?.displayName ?? ''),
      opened: has(u, 'MessageRead', 'EmailOpened'),
      clicked: !!u.isCompromised || has(u, 'EmailLinkClicked', 'AttachmentOpened', 'AttachmentLinkClicked'),
      submitted: has(u, 'CredentialSupplied', 'CredentialHarvested'),
      reported: !!u.reportedPhishDateTime || has(u, 'ReportedEmail'),
    }))
    .filter((r) => r.email);
  const c = getCampaign(campaignId);
  run(
    'UPDATE campaigns SET options = ? WHERE id = ?',
    JSON.stringify({ ...optionsOf(c), defenderSimulation: simulationId }),
    c.id,
  );
  return importPhishing(campaignId, { rows }, actor, 'defender');
}

/** Everybody who clicked or entered data gets a training: a new campaign, sent at once. Needs per-person results. */
export function followUp(
  campaignId: string,
  input: { trainingId?: unknown; dueDate?: unknown },
  user: AuthUser,
  actor: Actor,
) {
  const c = getCampaign(campaignId);
  if (!isPhishing(c)) throw badRequest('This is not a phishing simulation');
  const people = itemsOf(c.id).filter((i) => {
    const r = resultOf(i);
    return r.clicked || r.submitted;
  });
  if (!people.length)
    throw new HttpError(
      409,
      getSettings().training.phishingPerPerson
        ? 'Nobody clicked'
        : 'Only counts are kept for phishing simulations, so there is nobody to assign. See Settings, Training.',
    );
  return createCampaign(
    {
      kind: 'training',
      recordId: input.trainingId,
      title: `${getSettings().general.locale === 'de' ? 'Nachschulung' : 'Follow-up'}: ${c.title}`,
      dueDate: input.dueDate,
      followGroups: false,
      send: true,
      users: people.filter((p) => p.user_id).map((p) => p.user_id),
      externals: people.filter((p) => !p.user_id && p.email).map((p) => ({ name: p.name, email: p.email })),
    },
    user,
    actor,
  );
}

// ----- per person -----

type RecordedItem = Pick<ItemRow, 'id' | 'status' | 'due_date' | 'result' | 'decision_id'> &
  Pick<RecordRow, 'ref' | 'title'> & {
    campaign_due: string | null;
    campaign_status: CampaignRow['status'];
    campaign: string;
    training_id: string;
    frequency: string | null;
    mandatory: number | null;
  };

/** My training record: what I completed, when it runs out, and what is open. */
export function trainingRecord(userId: string) {
  return all<RecordedItem>(
    `SELECT i.id, i.status, i.due_date, i.result, i.decision_id, c.due_date AS campaign_due, c.status AS campaign_status, c.title AS campaign, r.id AS training_id, r.ref, r.title,
       json_extract(r.data, '$.frequency') AS frequency, json_extract(r.data, '$.mandatory') AS mandatory
     FROM campaign_items i JOIN campaigns c ON c.id = i.campaign_id JOIN records r ON r.id = c.record_id
     WHERE i.user_id = ? AND c.kind = 'training' AND c.status != 'draft' AND r.deleted_at IS NULL AND COALESCE(json_extract(c.options, '$.phishing'), 0) = 0
     ORDER BY r.title, COALESCE(json_extract(i.result, '$.completed_on'), '') DESC`,
    userId,
  ).map((x) => {
    const r = parse<Result>(x.result, {});
    const months = FREQ[String(x.frequency)];
    return {
      id: x.id,
      trainingId: x.training_id,
      ref: x.ref,
      title: x.title,
      campaign: x.campaign,
      status: x.status,
      mandatory: !!x.mandatory,
      due: x.due_date ?? x.campaign_due,
      completedOn: r.completed_on ?? null,
      score: r.score ?? null,
      source: r.source ?? null,
      sealed: !!x.decision_id,
      validUntil: r.completed_on && months ? addMonths(r.completed_on, months) : null,
      open: OPEN.includes(x.status) && x.campaign_status === 'active',
    };
  });
}

/** For the AI overview, the checks and report figures. */
export function trainingSummary() {
  const rows = all<{ rate: number | null; mandatory: number | null }>(
    "SELECT json_extract(data, '$.completion_rate') AS rate, json_extract(data, '$.mandatory') AS mandatory FROM records WHERE module = 'trainings' AND deleted_at IS NULL AND status = 'active' AND json_extract(data, '$.kind') != 'phishing'",
  );
  const m = rows.filter((r) => r.mandatory && r.rate !== null);
  const assigned = one<{ a: number | null; c: number | null }>(
    "SELECT SUM(json_extract(data, '$.assigned_count')) AS a, SUM(json_extract(data, '$.completed_count')) AS c FROM records WHERE module = 'trainings' AND deleted_at IS NULL AND status = 'active' AND json_extract(data, '$.mandatory') = 1",
  )!;
  const last = one<CampaignRow>(
    "SELECT * FROM campaigns WHERE kind = 'training' AND json_extract(options, '$.phishing') = 1 AND status != 'draft' ORDER BY COALESCE(sent_at, created_at) DESC",
  );
  const p = last ? phishingCounts(last) : null;
  return {
    activeTrainings: rows.length,
    mandatoryTrainings: m.length,
    mandatoryCompletion: assigned.a ? pct(assigned.c ?? 0, assigned.a) : null,
    lastPhishing:
      last && p
        ? { title: last.title, sent: p.sent, clickRate: pct(p.clicked, p.sent), reportRate: pct(p.reported, p.sent) }
        : null,
  };
}

export function mayDeclare(user: AuthUser, itemId: string): ItemRow {
  const i = one<ItemRow>('SELECT * FROM campaign_items WHERE id = ? AND user_id = ?', itemId, user.id);
  if (!i) throw forbidden();
  return i;
}

export const initTraining = () => {
  /* the kind registers itself when this module is loaded */
};
