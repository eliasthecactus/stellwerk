/**
 * Shapes of API answers that the web application reads. This file holds types only and is imported by both sides
 * (the web application with `import type`), so a change to an answer shows up as a type error where it is used.
 * It grows as areas are touched: an answer described here is no longer `any` in the browser.
 */

/** A date of a record that has passed or comes up: a due date, a review, a contract end, a control test. */
export type DueItem = {
  id: string;
  module: string;
  ref: string;
  title: string;
  field: string;
  date: string;
  overdue: boolean;
};

export type OwnedRecord = {
  id: string;
  module: string;
  ref: string;
  title: string;
  status: string;
  due_date: string | null;
  updated_at: string;
};

export type PendingApproval = {
  id: string;
  title: string;
  description: string;
  status: 'pending';
  created_at: string;
  run_id: string | null;
  step_index: number | null;
  record_id: string | null;
  record_ref: string | null;
  record_title: string | null;
  record_module: string | null;
  /** Set when the approval is addressed to somebody else and this person decides as their deputy. */
  on_behalf_of?: string | null;
};

export type MyAcknowledgement = {
  id: string;
  title: string;
  version: string;
  status: string;
  due_date: string | null;
  overdue: boolean;
};

/** A training assigned to the signed-in person. */
export type MyTraining = {
  id: string;
  campaignId: string;
  title: string;
  ref: string | null;
  trainingId: string | null;
  url: string | null;
  status: string;
  due: string | null;
  overdue: boolean;
  completedOn: string | null;
  selfDeclare: boolean;
};
/** An access review in which the signed-in person reviews accounts. */
export type MyReview = {
  id: string;
  title: string;
  due_date: string | null;
  total: number;
  pending: number;
  overdue: boolean;
};

/** GET /api/my-work. The lists are pages: the totals say how many there are in all. */
export type MyWork = {
  trainings: MyTraining[];
  reviews: MyReview[];
  approvals: PendingApproval[];
  tasks: OwnedRecord[];
  tasksTotal: number;
  owned: OwnedRecord[];
  ownedTotal: number;
  acknowledgements: MyAcknowledgement[];
  due: DueItem[];
};

export type WorkflowRunLog = { ts: string; step?: number; type?: string; ok: boolean; note: string };

/** One entry of GET /api/workflows/:id/runs, newest first. */
export type WorkflowRun = {
  id: string;
  status: 'running' | 'waiting' | 'completed' | 'failed' | 'rejected';
  started_at: string;
  finished_at: string | null;
  step_index: number;
  log: WorkflowRunLog[];
  record: { id: string; ref: string; title: string; module: string } | null;
  /** The version of the workflow the run follows. Null for runs from before versions were kept. */
  version: number | null;
};

/** A deleted record in the recycle bin. */
export type DeletedRecord = {
  id: string;
  module: string;
  ref: string;
  title: string;
  status: string;
  owner: string | null;
  deleted_at: string;
  deleted_by: string | null;
};

/** GET /api/recycle-bin. `can.purge` says whether this person may delete for good. */
export type RecycleBin = { items: DeletedRecord[]; total: number; can: { purge: boolean } };

/**
 * The details of a 409 answer to PATCH /api/records/:module/:id: fields the caller wanted to change that somebody
 * else changed after the version the caller started from.
 */
export type EditConflict = {
  conflict: true;
  version: number;
  fields: { key: string; by: string; at: string; theirs: unknown }[];
};

/** What a notification is about. The browser turns it into a sentence. */
export type NotificationKind = 'assigned' | 'approval' | 'comment' | 'approved' | 'rejected' | 'report';

export type Notification = {
  id: string;
  kind: NotificationKind;
  title: string;
  ref: string | null;
  link: string;
  actor: string | null;
  created_at: string;
  read_at: string | null;
};

/** GET /api/notifications: the latest notifications of the current user and how many are unread. */
export type Notifications = { items: Notification[]; unread: number };

/**
 * GET /api/records/:module/:id/versions/:seq: the record as it was right after the history entry `seq`, as the
 * fields that differ from today. `restorable` is false where the earlier value is no longer known in full or the
 * field cannot be set by hand.
 */
export type RecordVersion = {
  seq: number;
  ts: string;
  actor: string;
  fields: { key: string; then: unknown; now: unknown; restorable: boolean }[];
};

/** One saved state of a workflow. GET /api/workflows/:id/versions lists them, newest first. */
export type WorkflowVersion = {
  version: number;
  name: string;
  description: string;
  definition: unknown;
  saved_by: string | null;
  saved_at: string;
  note: string | null;
  current: boolean;
};

/** Deputy and absence of a person, part of GET /api/me. `standsInFor` are the people this person deputises for today. */
export type Absence = {
  deputyId: string | null;
  deputyName: string | null;
  absentFrom: string | null;
  absentUntil: string | null;
  absentNow: boolean;
  standsInFor: { id: string; name: string }[];
};

/** A schedule that creates a draft report when a calendar period has ended. GET /api/report-schedules. */
export type ReportSchedule = {
  id: string;
  typeId: string;
  typeName: string;
  title: string;
  language: 'en' | 'de';
  cadence: 'monthly' | 'quarterly' | 'half_yearly' | 'yearly';
  copyPrevious: boolean;
  enabled: boolean;
  lastPeriodEnd: string | null;
  lastReportId: string | null;
  owner: string | null;
  nextOn: string;
};

// ----- forms -----

export type FormQuestionType =
  'text' | 'textarea' | 'select' | 'radio' | 'checkbox' | 'yesno' | 'date' | 'number' | 'email' | 'section' | 'info';
/** A question of a form. `section` is a heading and `info` a text to read: neither is answered. */
export type FormQuestion = {
  key: string;
  label: string;
  type: FormQuestionType;
  help?: string;
  required?: boolean;
  options?: string[];
};
/** A form as it was when a copy of it was sent: later changes to the form do not reach the copy. */
export type FormSnapshot = {
  name: string;
  description: string;
  intro: string;
  fields: FormQuestion[];
  require_signature: boolean;
};
/** The answer to one question: text, a number, yes or no, or the choices that were ticked. */
export type FormAnswer = string | number | boolean | string[] | null;
/** GET /api/forms: a form with how many copies of it were sent and how many came back. */
export type FormSummary = {
  id: string;
  name: string;
  description: string;
  intro: string;
  fields: FormQuestion[];
  require_signature: boolean;
  active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  requests: number;
  submitted: number;
};
/** GET /api/public/forms/:token: what somebody with a personal link sees of the copy that was sent to them. */
export type PublicFormView = {
  status: string;
  /** A copy whose stored form cannot be read is answered with 409, not with a view. */
  form: FormSnapshot;
  answers: Record<string, FormAnswer>;
  recipientName: string;
  message: string;
  dueDate: string | null;
  submittedAt: string | null;
  signature: { name: string; signedAt: string; image: string } | null;
  seal: string | null;
  orgName: string;
  locale: 'en' | 'de';
};

/** GET /api/search: a record whose title or reference matches. */
export type SearchHit = { id: string; module: string; ref: string; title: string; status: string };

// ----- a report with its data: GET /api/reports/:id `data`, POST /api/report-types/preview -----

/** The timespan of a report, and the one it is compared with. */
export type ReportPeriod = { start: string; end: string; compareStart: string | null; compareEnd: string | null };
/** One entry of a list field: the values by the keys of its columns. */
export type ListRow = Record<string, string | number | null>;
export type ChartData = { categories: string[]; series: { name: string; values: (number | null)[] }[]; unit?: string };
/** A list of records as a report shows it: the cells are text, in the order of the columns. */
export type RecordTable = {
  module: string;
  total: number;
  columns: { key: string; long: boolean; label: string }[];
  rows: { id: string; ref: string; cells: string[] }[];
};
export type RiskRow = {
  id: string;
  ref: string;
  n: number;
  title: string;
  likelihood: number | null;
  impact: number | null;
  score: number | null;
  previous: number | null;
  movement: 'new' | 'worse' | 'better' | 'same';
  treatment: string;
  plan: string;
  owner: string;
  description: string;
  status: string;
  category: string;
  /** The codes of the threats and weaknesses from the catalogue linked to the risk, for example "G 0.39, W 8". */
  threats: string;
};
/** A risk in the comparison of two days, with its score on each. */
export type RiskMoved = { ref: string; title: string; from: number | null; to: number | null };
export type RiskMovement = { added: RiskMoved[]; worsened: RiskMoved[]; improved: RiskMoved[]; closed: RiskMoved[] };
export type KpiStatus = 'good' | 'warn' | 'bad' | 'none';
/** A KPI at the end of the period, with the value it is compared with and the samples that draw its trend. */
export type KpiLine = {
  id: string;
  name: string;
  description: string;
  unit: string;
  decimals: number;
  direction: string;
  target: number | null;
  value: number | null;
  previous: number | null;
  status: KpiStatus;
  series: { date: string; value: number }[];
};
/** The ratings of a framework at the end of the period, by function or by category. */
export type MaturityData = {
  name: string;
  max: number;
  average: number | null;
  previous: number | null;
  target: number | null;
  /** The day the comparison shows, if there is one. */
  snapshot: string | null;
  rows: { code: string; title: string; average: number | null; target: number | null; previous: number | null }[];
};
/** What an assurance block shows. Which one it is depends on the `kind` the editor chose. */
export type AssuranceData =
  | {
      kind: 'acknowledgements';
      rows: {
        ref: string;
        title: string;
        version: string;
        total: number;
        acknowledged: number;
        rate: number;
        due: string | null;
        status: string;
      }[];
    }
  | {
      kind: 'gaps';
      /** Set when the period is over: the checks read the records of this day, not of the period. */
      asOf: string | null;
      counts: { high: number; medium: number; low: number };
      rows: { ref: string; title: string; text: string }[];
    }
  | { kind: 'controls'; counts: Record<string, number>; applicable: number };

export type CalcField = {
  type: 'calc';
  label: string;
  value: number | null;
  previous: number | null;
  unit: string;
  decimals: number;
  error?: string;
};
export type RecordsField = {
  type: 'records';
  label: string;
  module?: string;
  /** Whether an author picked the records. If not, they are the ones the filter of the field finds. */
  chosen: boolean;
  ids: string[];
  table: RecordTable;
};
export type ListField = {
  type: 'list';
  label: string;
  columns: { key: string; label: string; type: 'text' | 'longtext' | 'number' | 'choice' }[];
  rows: ListRow[];
};
/** A field of a report with its value, as the pages show it. */
export type ResolvedField =
  | CalcField
  | RecordsField
  | ListField
  | { type: 'text' | 'longtext' | 'date' | 'choice'; label: string; value: string | null }
  | { type: 'number'; label: string; value: number | null; unit: string; decimals: number }
  | { type: 'boolean'; label: string; value: boolean };
export type StatData = {
  value: number | null;
  previous: number | null;
  unit: string;
  decimals: number;
  good: 'up' | 'down';
  label?: string;
};
export type RiskData = { basis: string; rows: RiskRow[] };
/** The data of a block, by the type of the block. */
export type BlockDataOf = {
  heading: { text: string };
  text: { text: string };
  callout: { text: string };
  image: { src: string };
  divider: Record<string, never>;
  toc: Record<string, never>;
  riskMethod: Record<string, never>;
  /** `missing`: the block names a field the report type no longer has. */
  field: ResolvedField | { type: 'missing' };
  stat: StatData;
  chart: ChartData;
  riskMatrix: RiskData;
  riskTable: RiskData;
  riskMovement: RiskMovement;
  kpis: { rows: KpiLine[] };
  records: RecordTable;
  maturity: MaturityData;
  assurance: AssuranceData;
};
export type BlockType = keyof BlockDataOf;
/** The data of a block, or why it could not be filled. */
export type BlockData = BlockDataOf[BlockType] | { error: string };
/** A report type filled with the data of a period: everything the pages draw. */
export type ResolvedReport = {
  period: ReportPeriod;
  periodLabel: string;
  language: 'en' | 'de';
  title: string;
  org: string;
  fields: Record<string, ResolvedField>;
  /** By the id of the block. */
  blocks: Record<string, BlockData>;
  texts: { pages: Record<string, string>; blocks: Record<string, string>; footer: string };
  /** Permissions the reader lacks for something the report would show. */
  denied: string[];
  /** The risk method when the report was made: heat maps and bands of a published report keep it. */
  scale: RiskMethod;
};

/** GET /api/risks/:id/score-history: the scores of a risk after each change, oldest first, and the risk appetite (0: none). */
export type RiskHistory = {
  appetite: number;
  points: { ts: string; actor: string | null; score: number | null; residual: number | null }[];
};

/** One piece of evidence with the controls it proves and, through them, the requirements it serves, per framework. */
export type EvidenceUse = {
  id: string;
  ref: string;
  title: string;
  status: string;
  result: string | null;
  collected_on: string | null;
  valid_until: string | null;
  controls: { id: string; ref: string; title: string }[];
  frameworks: { key: string; name: string; requirements: string[] }[];
};
/** GET /api/evidence/reuse: the most reused evidence first. `total` counts all, `items` holds at most 500. */
export type EvidenceReuse = { total: number; reused: number; unlinked: number; items: EvidenceUse[] };

/** A decision of a management review: a task linked to it. `review` names the earlier review it comes from. */
export type ReviewDecision = {
  id: string;
  ref: string;
  title: string;
  status: string;
  open: boolean;
  owner: string | null;
  due_date: string | null;
  review?: { id: string; ref: string; title: string; date: string };
};
/** GET /api/audits/:id/decisions: the decisions of this review, the open ones of all earlier reviews, and how the previous one stands. */
export type ReviewDecisions = {
  decisions: ReviewDecision[];
  carried: ReviewDecision[];
  previous: { id: string; ref: string; title: string; date: string; decisions: number; open: number } | null;
  can: { add: boolean };
};

/** How one edition of a framework rates a requirement and how many controls it maps to it. */
export type EditionSide = {
  title: { en: string; de: string };
  applicable: boolean;
  maturity: number | null;
  target: number | null;
  note: string;
  controls: number;
};
/**
 * One requirement code in the comparison of two editions. `carry` says what the newer edition would take over from
 * the older one: the rating when it has none of its own, and the mapped controls it does not have yet.
 */
export type EditionRow = {
  code: string;
  status: 'same' | 'changed' | 'added' | 'removed';
  from: EditionSide | null;
  to: EditionSide | null;
  carry: { rating: boolean; controls: number };
};
/** GET /api/frameworks/:id/compare/:other: `to` is the framework asked for, `from` the edition it is compared with. */
export type EditionComparison = {
  from: { id: string; key: string; name: string; version: string };
  to: { id: string; key: string; name: string; version: string };
  /** False when the two rate on different scales: ratings then cannot be taken over, mapped controls can. */
  sameScale: boolean;
  counts: Record<EditionRow['status'], number>;
  carry: { ratings: number; controls: number };
  rows: EditionRow[];
};

/** One level of a scale: the value is its position, 1 to the number of levels. */
export type ScaleLevel = { value: number; label: { en: string; de: string }; description: { en: string; de: string } };
/** A range of risk scores from `min` up to the next band. Colours are a fixed set the interface and reports know. */
export type RiskBand = {
  min: number;
  label: { en: string; de: string };
  color: 'green' | 'amber' | 'orange' | 'red' | 'purple';
};
/** Guidance for choosing an impact: one text per impact level, for example what "major" means in money. */
export type ImpactDimension = { key: string; label: { en: string; de: string }; levels: { en: string; de: string }[] };
/** The risk criteria of ISO/IEC 27001 6.1.2: scales, how impact is judged, and how scores are banded. */
export type RiskMethod = {
  likelihood: ScaleLevel[];
  impact: ScaleLevel[];
  dimensions: ImpactDimension[];
  bands: RiskBand[];
  high: number;
};
export type ScaleKey = 'likelihood' | 'impact' | 'protection';
/** GET /api/meta `risk`: what the interface needs to draw ratings, heat maps and bands. */
export type RiskMeta = RiskMethod & { protection: ScaleLevel[]; appetite: number; max: number };
