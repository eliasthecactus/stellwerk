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

// ----- the settings: GET and PUT /api/admin/settings -----

/** The parts of the server an access rule can open or close. */
export type Area = 'portal' | 'api' | 'mcp' | 'scim' | 'docs' | 'public' | 'health';
/** A reverse proxy in front of the server, known by the addresses its connections come from. */
export type AccessProxy = { id: string; name: string; addresses: string[] };
/** A named set of client addresses. */
export type AccessNetwork = { id: string; name: string; ranges: string[] };
export type AccessRule = {
  id: string;
  name: string;
  enabled: boolean;
  action: 'allow' | 'deny';
  /** How the request arrived: `direct` or the id of a proxy. Empty means any way. */
  via: string[];
  /** Ids of networks the client address must be in. Empty means any address. */
  from: string[];
  /** Areas the rule covers. Empty means all of them. */
  areas: Area[];
};
export type Access = {
  enabled: boolean;
  /** What happens to a request no rule matches. */
  defaultAction: 'allow' | 'deny';
  proxies: AccessProxy[];
  networks: AccessNetwork[];
  rules: AccessRule[];
};

export type AiProvider = 'none' | 'anthropic' | 'openai' | 'openrouter' | 'litellm' | 'foundry';
export type People = { users: string[]; groups: string[] };
/** Approvers of a document type. With `all`, every user and one member of every group must approve before it is published. */
export type Approvers = People & { all?: boolean };
export type Settings = {
  general: { orgName: string; locale: 'en' | 'de' };
  /**
   * Look of the site, mails and reports. Logos are data URLs, so they travel with the settings and need no file store.
   * `mailLogo` is a PNG the browser renders from the light logo, because mail clients do not show SVG or WebP.
   */
  branding: { name: string; accent: string; logo: string; logoDark: string; mailLogo: string };
  auth: {
    localEnabled: boolean;
    oidc: {
      enabled: boolean;
      issuer: string;
      clientId: string;
      clientSecret: string;
      scopes: string;
      groupsClaim: string;
      autoProvision: boolean;
      buttonLabel: string;
      defaultGroupId: string;
      domains: string;
    };
  };
  scim: { enabled: boolean };
  mail: {
    transport: 'none' | 'smtp' | 'graph';
    from: string;
    smtp: { host: string; port: number; security: 'tls' | 'starttls' | 'none'; user: string; password: string };
    graph: { tenantId: string; clientId: string; clientSecret: string; sender: string };
  };
  /** Password for encrypted backups (empty: backups are not encrypted) and who hears about failed ones. */
  backup: { password: string; notify: string };
  ai: {
    provider: AiProvider;
    baseUrl: string;
    apiKey: string;
    model: string;
    shareContext: boolean;
    foundryApi: 'auto' | 'openai' | 'anthropic';
  };
  integrations: {
    d3: { enabled: boolean; baseUrl: string; apiKey: string; repositoryId: string };
    topdesk: {
      enabled: boolean;
      baseUrl: string;
      username: string;
      password: string;
      /** Keeps the asset register in line with TOPdesk asset management. */
    };
    m365: { enabled: boolean; tenantId: string; clientId: string; clientSecret: string };
    /** Tenable Vulnerability Management (cloud) or Tenable Security Center (on premises): searched to link its vulnerabilities and assets, read only. */
    tenable: { enabled: boolean; product: 'vm' | 'sc'; baseUrl: string; accessKey: string; secretKey: string };
  };
  /** Trusted reverse proxies and the rules for who may reach which part of the server. */
  access: Access;
  /** Mails about what is due: one when a date comes close or passes, and a summary once a week. */
  notifications: {
    reminders: boolean;
    reminderDays: number;
    digest: boolean;
    digestWeekday: number;
    digestHour: number;
  };
  /** The highest risk score that needs no formal acceptance. 0: no appetite is set. The method is saved through services/riskMethod.ts. */
  risk: { appetite: number; method: RiskMethod; protection: ScaleLevel[] };
  /** Exceptions to policies and controls: the longest an exception may run, and whether its requester or owner may approve it (small teams). */
  exceptions: { maxMonths: number; selfApproval: boolean };
  /**
   * Protection needs that flow (services/protection.ts): which level of the protection scale a business process asks
   * for availability (by criticality and RTO), and a processing activity for confidentiality and integrity. 0: none.
   */
  protectionFlow: {
    criticality: { low: number; medium: number; high: number; critical: number };
    rto: { hours: number; level: number }[];
    sensitive: number;
    personal: number;
    integrity: number;
  };
  /** Data protection: the data protection advisor (DSG Art. 10), shown on DPIAs and in the register. */
  privacy: { advisorName: string; advisorEmail: string };
  /** Training: below this completion a campaign is a gap. Per-person phishing results only where a staff agreement allows them. */
  training: { completionThreshold: number; phishingPerPerson: boolean };
  /**
   * Vulnerability management: the deadlines for fixing by severity (shorter when listed as known exploited, or when an
   * affected asset is reachable from the internet), who owns a record when no asset says so, and the public sources of
   * CVE data. The sources are off until an administrator allows the server to reach them; only CVE IDs are sent.
   */
  vulnerabilities: {
    sla: {
      critical: number;
      high: number;
      medium: number;
      low: number;
      kevDays: number;
      internetFacingFactor: number;
      from: 'first_seen' | 'record_created';
    };
    defaultOwnerId: string;
    feeds: { nvd: { enabled: boolean; apiKey: string }; kev: { enabled: boolean }; epss: { enabled: boolean } };
  };
  /**
   * Document control. Per document type (or '*' for every type): who reviews and who may approve, in addition to the
   * permission <register>.approve. Empty: nobody reviews, everyone with the permission approves.
   */
  documents: {
    reviewers: Record<string, People>;
    approvers: Record<string, Approvers>;
    selfApproval: boolean;
    freezeSource: boolean;
    checkSource: boolean;
    /** The d.3 states that count as released, compared without regard to case. */
    releasedStates: string[];
  };
  /** Deadlines for reporting an incident to an authority, counted from the moment it was detected. */
  incidents: { deadlines: IncidentDeadline[] };
};
export type IncidentDeadline = {
  id: string;
  name: string;
  hours: number;
  enabled: boolean;
  /** Which incidents the deadline is for. */
  applies: 'all' | 'severe' | 'personal_data' | 'security_severe';
};
/** GET /api/admin/settings. A secret that is set comes as a mask, and sent back as that mask it stays as it is. */
export type SettingsAnswer = {
  settings: Settings;
  adminEmail: string;
  baseUrl: string;
  redirectUri: string;
  scimUrl: string;
};

// ----- the administration: what the settings page lists and tests -----

/** GET /api/admin/scim-tokens. The token itself is shown once, when it is made. */
export type ScimToken = { id: string; name: string; prefix: string; created_at: string; last_used_at: string | null };
/** POST /api/admin/scim-tokens. */
export type NewToken = { id: string; token: string };
/** GET /api/me/tokens: a personal API token as its owner sees it. The token itself is shown once, when it is made. */
export type PersonalToken = {
  id: string;
  name: string;
  prefix: string;
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
};
/** GET /api/admin/outbox: a mail that was sent, waits or failed. */
export type OutboxMail = {
  id: string;
  recipient: string;
  subject: string;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
  sent_at: string | null;
};
/** POST /api/admin/settings/test-mail. */
export type MailTest = { ok: true; to: string };
/** POST /api/admin/settings/test-ai. */
export type AiTest = { ok: true; model: string; answer: string };
/** POST /api/admin/settings/test-integration. */
export type ConnectionTest = { ok: true; message: string };
/** A certificate the installation trusts in addition to the public ones. */
export type CertificateView = {
  id: string;
  name: string;
  subject: string;
  issuer: string;
  validFrom: string;
  validTo: string;
  fingerprint: string;
  ca: boolean;
  selfSigned: boolean;
  expired: boolean;
  createdAt: string;
  createdBy: string;
};
/** POST /api/admin/certificates: what was new in the upload, and the whole list after it. */
export type CertificatesAdded = { added: CertificateView[]; certificates: CertificateView[] };

/** An entry of the audit log. `hash` chains it to the entry before. */
export type AuditEntry = {
  seq: number;
  ts: string;
  actor: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  summary: string;
  details: Record<string, unknown>;
  ip: string | null;
  hash: string;
};
/** GET /api/admin/audit: one page, newest first, and how many entries match. */
export type AuditPage = { total: number; items: AuditEntry[] };
/** GET /api/admin/audit/verify. `brokenAt` is the number of the first entry that does not fit the one before. */
export type AuditCheck = { ok: boolean; entries: number; brokenAt: number | null };

// ----- workflows -----

export type HttpHeader = { name: string; value: string };
/** An HTTP request as a KPI or a step of a workflow makes it. With `connection`, the address and the sign-in come from there. */
export type RequestSpec = {
  connection?: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  headers: HttpHeader[];
  body?: string;
  bodyType: 'json' | 'form' | 'text' | 'none';
};
/** What starts a workflow. Which of the other values count depends on the type. */
export type WorkflowTrigger = {
  type: 'record.created' | 'record.updated' | 'status_changed' | 'form.submitted' | 'date_reached' | 'manual';
  module?: string;
  toStatus?: string;
  formId?: string;
  field?: string;
  daysBefore?: number;
};
export type WorkflowCondition = {
  field: string;
  op: 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'empty' | 'not_empty';
  value?: unknown;
};
/** A step as the server stores it. */
export type WorkflowStep =
  | { type: 'create_task'; title: string; description: string; assignee: string; dueInDays: number; priority: string }
  | { type: 'send_mail'; to: string; subject: string; body: string }
  | { type: 'set_field'; field: string; value: unknown }
  | { type: 'approval'; title: string; description: string; approver: string; onRejectStatus: string }
  | { type: 'send_form'; formId: string; dueInDays: number; message: string }
  | { type: 'add_comment'; body: string }
  | { type: 'webhook'; url: string }
  | { type: 'http_request'; request: RequestSpec; save: { path: string; field: string }[]; failOnError: boolean };
export type WorkflowDefinition = { trigger: WorkflowTrigger; conditions: WorkflowCondition[]; steps: WorkflowStep[] };
/** A workflow. GET /api/workflows lists them, each with how often it ran and when last. */
export type Workflow = {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  definition: WorkflowDefinition;
  created_at: string;
  updated_at: string;
  runs?: number;
  last_run?: string;
};
/** GET /api/workflows/:id: with the number of its current version, and how many of its runs wait for an approval. */
export type WorkflowDetail = Workflow & { version: number | null; waiting: number };
/** What starting a run and trying one again answer with: how far it came. */
export type WorkflowOutcome = { runId: string; status: string; log: WorkflowRunLog[] };

// ----- the dashboard: GET /api/dashboard and what GET /api/overview says about controls -----

/** The state of a reporting deadline. open: still time. overdue: the time is up and nothing was reported. met and late: reported in or after the time. */
export type Deadline = {
  rule: string;
  name: string;
  hours: number;
  start: string;
  due: string;
  done_at: string | null;
  state: 'open' | 'overdue' | 'met' | 'late';
  hoursLeft: number;
};
/** A deadline nobody has met yet, with the incident it is for. */
export type OpenDeadline = Deadline & {
  record: { id: string; ref: string; title: string; status: string; owner_id: string | null };
};
/** An open risk above the appetite, and whether it is accepted. */
export type RiskAbove = {
  id: string;
  ref: string;
  title: string;
  status: string;
  score: number | null;
  accepted: boolean;
};
/** Open risks above the appetite, the highest first. `appetite` 0: none is set. */
export type AppetiteSummary = { appetite: number; above: RiskAbove[]; unaccepted: number };
/** How many open risks have this likelihood and impact. */
export type RiskCell = { l: number; i: number; n: number };
/** Whether the recovery of a process is proven, as the continuity checks see it. */
export type RecoveryVerdict = 'proven' | 'not_met' | 'outdated' | 'untested' | 'no_plan';
/** Processes of high or critical criticality: how many there are, and how many of each verdict. */
export type ReadinessSummary = { critical: number } & Record<RecoveryVerdict, number>;
export type Assurance = 'proven' | 'stale' | 'failed' | 'missing' | 'not_required';
/** A control as the lists of the dashboard show it. */
export type ControlBrief = {
  id: string;
  module: string;
  ref: string;
  title: string;
  status: string;
  owner_id: string | null;
  assurance: Assurance | null;
  next_test: string | null;
  last_tested: string | null;
};
/** How well the applicable controls are proven, and what needs attention next. */
export type AssuranceSummary = {
  counts: Record<Assurance, number>;
  /** Every control that is not marked as not required. */
  applicable: number;
  /** Controls whose next test is due within 30 days or has passed. */
  testsDue: (ControlBrief & { next_test: string; overdue: boolean })[];
  /** Controls whose test failed or whose evidence expired. */
  attention: ControlBrief[];
  /** Valid evidence that expires within 30 days. */
  expiring: { id: string; module: string; ref: string; title: string; status: string; valid_until: string }[];
};
/** GET /api/dashboard: figures of the registers this person may read. What they may not read is empty. */
export type DashboardFigures = {
  counts: { module: string; total: number; open: number; byStatus: Record<string, number> }[];
  matrix: RiskCell[];
  residual: RiskCell[];
  /** Open incidents by severity. An incident without one counts under `null`. */
  incidentsBySeverity: { severity: string | null; n: number }[];
  /** Incidents by the month they were recorded in, as `YYYY-MM`, for the last twelve months. */
  incidentsByMonth: { month: string; n: number }[];
  /** Dates that have passed or come up in the next 30 days, the nearest first. `field` names the date. */
  due: {
    id: string;
    module: string;
    ref: string;
    title: string;
    status: string;
    date: string;
    field: string;
    overdue: boolean;
  }[];
  /** The latest entries of the audit log, for those who may read it. */
  recent: Pick<AuditEntry, 'seq' | 'ts' | 'actor' | 'action' | 'entity_type' | 'entity_id' | 'summary'>[];
  appetite: AppetiteSummary;
  deadlines: OpenDeadline[];
  recovery: ReadinessSummary | null;
};

// ----- vulnerabilities -----

export type Severity = 'low' | 'medium' | 'high' | 'critical';
/** GET /api/assets/:id/vulnerabilities: the records that affect an asset, the most urgent first. */
export type AssetVulnerabilities = {
  records: {
    id: string;
    ref: string;
    title: string;
    status: string;
    severity: string | null;
    due_date: string | null;
    /** Listed as known exploited. */
    kev: boolean;
    /** How many findings on this asset are not fixed. */
    hosts: number;
    open: boolean;
  }[];
  /** Findings on the asset that are not fixed, counted by severity. */
  openFindings: Record<Severity, number>;
};
/** A line of an import of findings, and what the import does with it. */
export type FindingsImportLine = {
  line: number;
  action: 'create' | 'add' | 'skip' | 'error';
  title: string;
  severity: string | null;
  host: string;
  ref: string | null;
  note: string;
};
/** POST /api/vulnerabilities/import. With `dryRun` nothing was saved, and there is no `import`. */
export type FindingsImport = {
  dryRun: boolean;
  summary: { create: number; update: number; hosts: number; skipped: number; errors: number };
  lines: FindingsImportLine[];
  /** The id of the run that saved them. */
  import?: string;
};

// ----- the administration: people -----

/** A role or a group by its name, where one is listed with something else. */
export type Named = { id: string; name: string };
/**
 * GET /api/admin/users: a user as the administration sees them. `source` says where something comes from: `local`
 * for what was made here, `oidc` for single sign-on and `scim` for provisioning.
 */
export type AdminUser = {
  id: string;
  email: string;
  name: string;
  active: boolean;
  source: string;
  external_id: string | null;
  created_at: string;
  last_login_at: string | null;
  hasPassword: boolean;
  secondFactor: boolean;
  /** The administrator the installation was set up with: signs in with a password, never changed by a provider. */
  emergency: boolean;
  deputyId: string | null;
  absentFrom: string | null;
  absentUntil: string | null;
  managerId: string | null;
  roles: Named[];
  /** The groups of the user, each with who set the membership. */
  groups: (Named & { source: string })[];
};
/** GET /api/admin/groups. */
export type AdminGroup = {
  id: string;
  name: string;
  description: string;
  source: string;
  external_id: string | null;
  roles: Named[];
  /** The members of the group, each with who set the membership. One that is no longer active is still listed. */
  members: (Named & { email: string; source: string })[];
};
/** GET /api/admin/roles. A permission is `module.action`, `module.*` or `*`. */
export type AdminRole = { id: string; name: string; description: string; builtin: boolean; permissions: string[] };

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
/** GET /api/forms/:id: a form as its editor reads it. */
export type FormDetail = Omit<FormSummary, 'requests' | 'submitted'>;
/** A signature as it is stored with the answers. The seal covers its name, time, address and the hash of the image. */
export type FormSignature = {
  name: string;
  image: string;
  imageHash: string;
  signedAt: string;
  ip: string;
  userAgent: string;
};
/**
 * GET /api/form-requests/:id: one copy of a form that was sent, with what came back. `sealValid` says whether the
 * stored answers still match the seal, and is null until the copy is submitted.
 */
export type SentFormDetail = {
  id: string;
  formId: string;
  formName: string;
  status: string;
  recipientName: string;
  recipientEmail: string;
  message: string;
  dueDate: string | null;
  createdAt: string;
  openedAt: string | null;
  submittedAt: string | null;
  record: { id: string; ref: string | null; title: string | null; module: string | null } | null;
  form: FormSnapshot | null;
  answers: Record<string, FormAnswer>;
  signature: FormSignature | null;
  seal: string | null;
  sealValid: boolean | null;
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

// ----- a record as its page shows it: GET /api/records/:module/:id, its history, and the lists around it -----

/** The other systems a record can point into. */
export type ExternalSource = 'd3' | 'topdesk' | 'tenable';
/** An object in another system, as a search there finds it. Only id, title and link are kept; the object stays where it is. */
export type ExternalItem = {
  source: ExternalSource;
  kind: string;
  external_id: string;
  title: string;
  url: string;
  meta: Record<string, string>;
};
/**
 * A reference from a record to such an object. `role`: 'source' marks the d.3 document a policy is kept in.
 * `seen_at`: when the object was last found in the other system. `gone_at`: since when it is missing there; title and
 * details are then the copy kept here.
 */
export type ExternalRef = ExternalItem & {
  id: string;
  record_id: string;
  role: 'source' | null;
  created_at: string;
  created_by_name: string | null;
  seen_at: string | null;
  gone_at: string | null;
};
/** A link to another record, seen from this one: `out` when this record is the one the link starts at. */
export type RecordLink = { id: string; relation: string; direction: 'out' | 'in'; record: SearchHit };
/** A comment on a record. Without a person it was written by the system. */
export type RecordComment = { id: string; body: string; created_at: string; user_id: string | null; user_name: string };
/** A file that hangs on a record. `uploaded_by` is the name of the person, where there still is one. */
export type Attachment = {
  id: string;
  filename: string;
  mime: string;
  size: number;
  created_at: string;
  uploaded_by: string | null;
};
/** What GET /api/records/:module/:id says besides the record itself. `version` counts its logged changes. */
export type RecordAdditions = {
  version: number;
  links: RecordLink[];
  comments: RecordComment[];
  references: ExternalRef[];
  attachments: Attachment[];
  created_by_name: string | null;
  can: { update: boolean; delete: boolean };
  /** Only an incident has reporting deadlines. */
  deadlines?: Deadline[];
};
/**
 * GET /api/records/:module/:id/activity: what the audit log has about a record, newest first. For a change,
 * `details.changes` holds the old and the new value by field.
 */
export type ActivityEntry = Pick<AuditEntry, 'seq' | 'ts' | 'actor' | 'action' | 'summary'> & {
  details: Record<string, unknown> & { changes?: Record<string, [unknown, unknown]> };
};
/** GET /api/form-requests: a form that was sent, with the record it is about. */
export type SentForm = {
  id: string;
  form_id: string;
  form_name: string;
  status: string;
  recipient_name: string;
  recipient_email: string;
  due_date: string | null;
  created_at: string;
  submitted_at: string | null;
  record_id: string | null;
  record_ref: string | null;
  record_title: string | null;
  record_module: string | null;
};
/** What a saved view of a list remembers: the search, the filters and the order. */
export type ViewQuery = {
  search?: string;
  status?: string;
  owner?: string;
  sort?: string;
  order?: string;
  open?: boolean;
  filters?: Record<string, string>;
};
/** A piece of evidence that is linked to a control, with the fields the control's card reads. */
export type ControlEvidenceItem = {
  id: string;
  ref: string;
  title: string;
  status: string;
  created_at: string;
  data: Record<string, unknown> & {
    description?: string;
    collected_on?: string;
    valid_until?: string;
    result?: string;
  };
};
/** A requirement of a framework that a control is mapped to. */
export type MappedRequirement = {
  id: string;
  code: string;
  title: { en: string; de: string };
  maturity: number | null;
  framework_id: string;
  framework_key: string;
  framework: string;
};
/** GET /api/controls/:id/evidence. Each list is empty for somebody who may not read it. */
export type ControlEvidence = {
  evidence: ControlEvidenceItem[];
  requirements: MappedRequirement[];
  can: { record: boolean; map: boolean };
};
/** An approved version of a policy as GET /api/policies/:id/versions lists it. `campaigns`: how often it was sent for acknowledgement. */
export type PolicyVersionBrief = {
  id: string;
  version: string;
  title: string;
  approved_by: string | null;
  created_at: string;
  content_hash: string;
  state: string;
  major: number;
  change_note: string;
  effective_from: string | null;
  campaigns: number;
};
/** GET /api/views: a saved view of a register, an own one or one somebody shared. */
export type SavedView = {
  id: string;
  name: string;
  query: ViewQuery;
  shared: boolean;
  mine: boolean;
  owner: string | null;
};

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
  /** Whether a higher value is good or bad. `none`: neither, the change is shown without a colour. */
  good: 'up' | 'down' | 'none';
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

// ----- reports and report types: the lists, and what an author fills in -----

/** The page format of a report type. */
export type ReportFormat = 'slide' | 'a4l' | 'a4p';
/** One entry of GET /api/report-types. GET /api/report-types/:id adds the layout under `definition`. */
export type ReportTypeSummary = {
  id: string;
  /** Of a built-in type: the name it is known by in the code. */
  key: string | null;
  name: string;
  description: string;
  builtin: boolean;
  format: ReportFormat;
  /** How many pages and how many fields the layout has. */
  pages: number;
  fields: number;
  updated_at: string;
  /** How many reports were made from it. */
  reports: number;
};
/** One entry of GET /api/reports. */
export type ListedReport = {
  id: string;
  type_id: string;
  type_name: string;
  title: string;
  language: 'en' | 'de';
  period_start: string;
  period_end: string;
  status: 'draft' | 'published';
  created_by_name: string;
  updated_at: string;
  published_at: string | null;
};
/** GET /api/reports: the 500 with the latest period, and what the caller may do with reports. */
export type ReportList = { reports: ListedReport[]; can: { write: boolean; design: boolean } };
/** The value of a field of a report. Which one it is depends on the type of the field. */
export type ReportValue = string | number | boolean | null | string[] | ListRow[];
/** What an author filled in, by the key of the field. */
export type ReportValues = Record<string, ReportValue>;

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

// ----- the template library -----

export type TemplateLanguage = 'en' | 'de';
type InBoth = Record<TemplateLanguage, string>;

/** A template as the list shows it. */
export type TemplateSummary = {
  id: string;
  /** The register a record made from it belongs to. */
  register: string;
  version: number;
  /** The day of this version. */
  updated: string;
  topic: string;
  /** Annex A numbers such as A.5.24. */
  controls: string[];
  /** The values that are the same in every language, such as the kind of a plan. */
  data: Record<string, string>;
  title: InBoth;
  description: InBoth;
  /** The records made from it that the reader may see. */
  records: { id: string; ref: string; title: string; version: number }[];
  /** For a set: how many entries it has, and how many of them are in the register. Null for a document. */
  entries: { total: number; there: number } | null;
};
/** One entry of a set, such as a threat of the catalogue. */
export type TemplateEntry = {
  key: string;
  title: InBoth;
  /** The values that are the same in every language. */
  data: Record<string, string | number | boolean>;
  /** The texts by language and field. */
  texts: Record<TemplateLanguage, Record<string, string>>;
  /** The record of the register that says the same already, if the reader may see one. */
  there: { id: string; ref: string } | null;
};
export type TemplateDetail = TemplateSummary & {
  /** The texts by language and field, with the name of the organisation filled in. */
  texts: Record<TemplateLanguage, Record<string, string>>;
  /** What the newest version changed. Null for the first one. */
  changes: InBoth | null;
  /** The entries of a set. Empty for a document. */
  list: TemplateEntry[];
};
export type TemplateLibrary = {
  templates: TemplateSummary[];
  topics: Record<string, InBoth>;
  /** When the library was published, and how it came here. */
  published: string;
  source: 'release' | 'online' | 'file';
  loadedAt: string | null;
  /** How many templates the reader could find without a search or filter. */
  total: number;
  /** Templates that need a newer version of Stellwerk. */
  leftOut: number;
  /** Whether this version knows a key, so that a newer library can be loaded. */
  renewable: boolean;
};
type NamedTemplate = { id: string; title: InBoth; version: number };
/** What a newer library brings. `loaded` says whether it was taken over or only looked at. */
export type LibraryChange = {
  published: string;
  /** False: the library here is this one already. */
  newer: boolean;
  loaded: boolean;
  added: NamedTemplate[];
  changed: (NamedTemplate & { from: number; changes: InBoth | null })[];
  removed: NamedTemplate[];
};

/** Somebody a search for people found: a user of Stellwerk, or a person of the Microsoft 365 tenant. */
export type PersonFound = {
  name: string;
  email: string;
  source: 'user' | 'm365';
  /** From Microsoft 365, and only when the search asked for it. */
  phones?: { kind: 'mobile' | 'office'; number: string }[];
};
/** `note` says why Microsoft 365 found nobody, when the connection failed. */
export type PeopleFound = { items: PersonFound[]; note: string | null };

/** The template a record was made from. */
export type TemplateOrigin = {
  id: string;
  /** The title in the language that was used. Null when the library no longer has the template. */
  title: string | null;
  version: number;
  language: TemplateLanguage;
  importedAt: string;
  importedBy: string | null;
  /** What is still to be filled in, such as "name, phone", as often as it is there. */
  open: string[];
  /** A newer version of the template. Nothing of it is in the record until somebody takes it over. */
  newer: { version: number; updated: string; changes: string | null; skipped: boolean } | null;
};
export type MergeConflict = { mine: string; theirs: string };
export type TemplateChoice = 'mine' | 'merged' | 'theirs';
export type TemplateUpdate = {
  from: number;
  to: number;
  changes: string | null;
  /** The version of the record the comparison was made with. */
  recordVersion: number;
  fields: {
    key: string;
    mine: string;
    theirs: string;
    /** Both together. Null where there is nothing to bring together, or the field holds no text of several lines. */
    merged: string | null;
    /** Where both changed the same lines. There `merged` keeps the text of the record. */
    conflicts: MergeConflict[];
    suggestion: TemplateChoice;
  }[];
};
