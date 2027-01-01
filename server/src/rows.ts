// Written by `npm run rows -w server` from the tables as the migrations leave them. Do not edit: a test compares.
//
// A row as SQLite hands it back. A column that may be empty is `| null`. A column that holds JSON is the text of it:
// read it with `parse<T>()`. A switch is the number 0 or 1.

/** A row of `ack_campaigns`. */
export type AckCampaignRow = {
  id: string;
  policy_id: string;
  version_id: string;
  message: string;
  due_date: string | null;
  reminder_days: number;
  audience: string;
  follow_groups: number;
  status: string;
  created_by: string | null;
  created_at: string;
  closed_at: string | null;
};

/** A row of `ack_excluded`. */
export type AckExcludedRow = {
  campaign_id: string;
  email: string;
};

/** A row of `ack_recipients`. */
export type AckRecipientRow = {
  id: string;
  campaign_id: string;
  user_id: string | null;
  name: string;
  email: string;
  external: number;
  token_hash: string;
  status: string;
  sent_at: string | null;
  reminded_at: string | null;
  reminders: number;
  opened_at: string | null;
  acknowledged_at: string | null;
  ack: string | null;
  seal: string | null;
};

/** A row of `api_tokens`. */
export type ApiTokenRow = {
  id: string;
  user_id: string | null;
  name: string;
  kind: string;
  token_hash: string;
  prefix: string;
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
};

/** A row of `approvals`. */
export type ApprovalRow = {
  id: string;
  run_id: string | null;
  step_index: number | null;
  record_id: string | null;
  title: string;
  description: string;
  assignee_user_id: string | null;
  assignee_group_id: string | null;
  status: string;
  decided_by: string | null;
  decided_at: string | null;
  comment: string | null;
  created_at: string;
  kind: string;
};

/** A row of `attachments`. */
export type AttachmentRow = {
  id: string;
  record_id: string;
  filename: string;
  mime: string;
  size: number;
  sha256: string;
  uploaded_by: string | null;
  created_at: string;
};

/** A row of `audit_log`. */
export type AuditLogRow = {
  seq: number;
  ts: string;
  actor_id: string | null;
  actor: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  summary: string;
  details: string;
  ip: string | null;
  prev_hash: string;
  hash: string;
};

/** A row of `backup_schedules`. */
export type BackupScheduleRow = {
  id: string;
  name: string;
  frequency: string;
  time: string;
  weekday: number;
  day_of_month: number;
  keep: number;
  enabled: number;
  next_run_at: string | null;
  last_run_at: string | null;
  last_status: string | null;
  last_error: string | null;
  last_file: string | null;
  created_at: string;
  updated_at: string;
};

/** A row of `campaign_excluded`. */
export type CampaignExcludedRow = {
  campaign_id: string;
  email: string;
};

/** A row of `campaign_items`. */
export type CampaignItemRow = {
  id: string;
  campaign_id: string;
  user_id: string | null;
  name: string;
  email: string | null;
  subject: string;
  reviewer_id: string | null;
  token_hash: string | null;
  status: string;
  due_date: string | null;
  result: string;
  decision_id: string | null;
  task_id: string | null;
  sent_at: string | null;
  reminded_at: string | null;
  reminders: number;
  done_at: string | null;
};

/** A row of `campaign_reviewers`. */
export type CampaignReviewerRow = {
  id: string;
  campaign_id: string;
  user_id: string | null;
  name: string;
  email: string;
  token_hash: string | null;
  sent_at: string | null;
  reminded_at: string | null;
  reminders: number;
  opened_at: string | null;
};

/** A row of `campaigns`. */
export type CampaignRow = {
  id: string;
  kind: string;
  record_id: string | null;
  title: string;
  message: string;
  due_date: string | null;
  reminder_days: number;
  audience: string;
  follow_groups: number;
  options: string;
  status: string;
  created_by: string | null;
  created_at: string;
  sent_at: string | null;
  closed_at: string | null;
  results: string;
};

/** A row of `certificates`. */
export type CertificateRow = {
  id: string;
  name: string;
  pem: string;
  subject: string;
  issuer: string;
  valid_from: string;
  valid_to: string;
  fingerprint: string;
  ca: number;
  created_at: string;
  created_by: string;
};

/** A row of `comments`. */
export type CommentRow = {
  id: string;
  record_id: string;
  user_id: string | null;
  body: string;
  created_at: string;
};

/** A row of `counters`. */
export type CounterRow = {
  module: string;
  value: number;
};

/** A row of `custom_fields`. */
export type CustomFieldRow = {
  module: string;
  key: string;
  definition: string;
  position: number;
};

/** A row of `custom_registers`. */
export type CustomRegisterRow = {
  key: string;
  definition: string;
  position: number;
  created_at: string;
};

/** A row of `cve_catalog`. */
export type CveCatalogRow = {
  cve: string;
  published: string | null;
  modified: string | null;
  description: string;
  cvss_score: number | null;
  cvss_vector: string | null;
  cvss_version: string | null;
  cwe: string;
  refs: string;
  nvd_fetched_at: string | null;
  kev: number;
  kev_name: string | null;
  kev_added: string | null;
  kev_due: string | null;
  kev_ransomware: string | null;
  epss: number | null;
  epss_percentile: number | null;
  epss_date: string | null;
};

/** A row of `decisions`. */
export type DecisionRow = {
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

/** A row of `document_versions`. */
export type DocumentVersionRow = {
  id: string;
  record_id: string;
  version: string;
  title: string;
  summary: string;
  content: string;
  content_hash: string;
  approved_by: string | null;
  created_at: string;
  module: string;
  state: string;
  data: string;
  change_note: string;
  major: number;
  effective_from: string | null;
  decision_id: string | null;
  source: string;
  attachment_id: string | null;
  approved_by_id: string | null;
};

/** A row of `external_refs`. */
export type ExternalRefRow = {
  id: string;
  record_id: string;
  source: string;
  kind: string;
  external_id: string;
  title: string;
  url: string;
  meta: string;
  created_by: string | null;
  created_at: string;
  checked_at: string | null;
  seen_at: string | null;
  gone_at: string | null;
  role: string | null;
  tried_at: string | null;
};

/** A row of `form_requests`. */
export type FormRequestRow = {
  id: string;
  form_id: string;
  snapshot: string;
  record_id: string | null;
  recipient_name: string;
  recipient_email: string;
  message: string;
  token_hash: string;
  status: string;
  due_date: string | null;
  answers: string;
  signature: string | null;
  seal: string | null;
  created_by: string | null;
  created_at: string;
  opened_at: string | null;
  submitted_at: string | null;
};

/** A row of `forms`. */
export type FormRow = {
  id: string;
  name: string;
  description: string;
  intro: string;
  fields: string;
  require_signature: number;
  active: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** A row of `framework_snapshots`. */
export type FrameworkSnapshotRow = {
  id: string;
  framework_id: string;
  taken_at: string;
  label: string;
  average: number | null;
  target: number | null;
  data: string;
  created_by: string | null;
};

/** A row of `frameworks`. */
export type FrameworkRow = {
  id: string;
  key: string;
  name: string;
  version: string;
  description: string;
  builtin: number;
  scale: string;
  groups: string;
  default_target: number | null;
  position: number;
  created_at: string;
};

/** A row of `group_members`. */
export type GroupMemberRow = {
  group_id: string;
  user_id: string;
  source: string;
};

/** A row of `group_roles`. */
export type GroupRoleRow = {
  group_id: string;
  role_id: string;
};

/** A row of `groups`. */
export type GroupRow = {
  id: string;
  name: string;
  description: string;
  external_id: string | null;
  source: string;
  created_at: string;
  updated_at: string;
};

/** A row of `http_connections`. */
export type HttpConnectionRow = {
  id: string;
  name: string;
  base_url: string;
  auth_type: string;
  secret: string;
  headers: string;
  created_at: string;
  updated_at: string;
};

/** A row of `kpi_values`. */
export type KpiValueRow = {
  id: string;
  kpi_id: string;
  ts: string;
  value: number;
  note: string;
  source: string;
  details: string;
  created_by: string | null;
  created_at: string;
};

/** A row of `kpis`. */
export type KpiRow = {
  id: string;
  name: string;
  description: string;
  unit: string;
  decimals: number;
  direction: string;
  target: number | null;
  warn: number | null;
  frequency: string;
  definition: string;
  owner_id: string | null;
  pinned: number;
  enabled: number;
  last_run_at: string | null;
  last_error: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** A row of `links`. */
export type LinkRow = {
  id: string;
  a_id: string;
  b_id: string;
  relation: string;
  created_by: string | null;
  created_at: string;
};

/** A row of `notifications`. */
export type NotificationRow = {
  id: string;
  user_id: string;
  kind: string;
  title: string;
  ref: string | null;
  link: string;
  record_id: string | null;
  actor: string | null;
  created_at: string;
  read_at: string | null;
};

/** A row of `outbox`. */
export type OutboxRow = {
  id: string;
  recipient: string;
  subject: string;
  html: string;
  text: string;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
  sent_at: string | null;
};

/** A row of `record_templates`. */
export type RecordTemplateRow = {
  record_id: string;
  template_id: string;
  version: number;
  language: string;
  organisation: string;
  texts: string;
  skipped: number | null;
  before_revision: string | null;
  imported_by: string | null;
  imported_at: string;
};

/** A row of `records`. */
export type RecordRow = {
  id: string;
  module: string;
  ref: string;
  title: string;
  status: string;
  owner_id: string | null;
  data: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  restricted_to: string | null;
};

/** A row of `reminders_sent`. */
export type ReminderSentRow = {
  user_id: string;
  record_id: string;
  key: string;
  sent_at: string;
};

/** A row of `report_schedules`. */
export type ReportScheduleRow = {
  id: string;
  type_id: string;
  title: string;
  language: string;
  cadence: string;
  copy_previous: number;
  enabled: number;
  last_period_end: string | null;
  created_by: string | null;
  created_at: string;
};

/** A row of `report_types`. */
export type ReportTypeRow = {
  id: string;
  key: string | null;
  name: string;
  description: string;
  builtin: number;
  definition: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** A row of `reports`. */
export type ReportRow = {
  id: string;
  type_id: string;
  title: string;
  language: string;
  period_start: string;
  period_end: string;
  compare_start: string | null;
  compare_end: string | null;
  status: string;
  field_values: string;
  snapshot: string | null;
  created_by: string | null;
  created_by_name: string;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  published_by: string | null;
  schedule_id: string | null;
};

/** A row of `requirement_controls`. */
export type RequirementControlRow = {
  requirement_id: string;
  control_id: string;
  created_at: string;
};

/** A row of `requirements`. */
export type RequirementRow = {
  id: string;
  framework_id: string;
  code: string;
  grp: string;
  title: string;
  description: string;
  suggest: string;
  position: number;
  applicable: number;
  maturity: number | null;
  target: number | null;
  note: string;
  assessed_by: string | null;
  assessed_at: string | null;
};

/** A row of `risk_acceptances`. */
export type RiskAcceptanceRow = {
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

/** A row of `roles`. */
export type RoleRow = {
  id: string;
  name: string;
  description: string;
  permissions: string;
  builtin: number;
};

/** A row of `saved_views`. */
export type SavedViewRow = {
  id: string;
  user_id: string;
  module: string;
  name: string;
  query: string;
  shared: number;
  created_at: string;
};

/** A row of `schema_migrations`. */
export type SchemaMigrationRow = {
  version: number;
  applied_at: string;
};

/** A row of `sessions`. */
export type SessionRow = {
  id: string;
  user_id: string;
  created_at: string;
  expires_at: string;
  ip: string | null;
  user_agent: string | null;
};

/** A row of `settings`. */
export type SettingRow = {
  key: string;
  value: string;
};

/** A row of `template_library`. */
export type TemplateLibraryRow = {
  id: number;
  published: string;
  source: string;
  loaded_at: string;
  content: string;
};

/** A row of `user_roles`. */
export type UserRoleRow = {
  user_id: string;
  role_id: string;
};

/** A row of `users`. */
export type UserRow = {
  id: string;
  email: string;
  name: string;
  password_hash: string | null;
  active: number;
  external_id: string | null;
  source: string;
  locale: string | null;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
  notify_assigned: number;
  notify_due: number;
  digest_sent_on: string | null;
  totp_secret: string | null;
  totp_enabled: number;
  totp_recovery: string;
  totp_last_step: number;
  deputy_id: string | null;
  absent_from: string | null;
  absent_until: string | null;
  manager_id: string | null;
};

/** A row of `vuln_feeds`. */
export type VulnFeedRow = {
  name: string;
  fetched_at: string | null;
  ok: number;
  message: string;
  count: number;
};

/** A row of `vuln_findings`. */
export type VulnFindingRow = {
  id: string;
  source: string;
  source_key: string;
  record_id: string | null;
  asset_record_id: string | null;
  host: string;
  ip: string;
  port: string;
  protocol: string;
  external_asset: string;
  plugin_id: string;
  cves: string;
  severity: string;
  cvss: number | null;
  state: string;
  first_seen: string | null;
  last_seen: string | null;
  fixed_at: string | null;
  output: string;
  import_id: string | null;
  created_at: string;
};

/** A row of `vuln_imports`. */
export type VulnImportRow = {
  id: string;
  source: string;
  started_at: string;
  finished_at: string | null;
  status: string;
  counts: string;
  error: string | null;
  cursor: string | null;
  actor: string | null;
};

/** A row of `workflow_fired`. */
export type WorkflowFiredRow = {
  workflow_id: string;
  record_id: string;
  key: string;
};

/** A row of `workflow_runs`. */
export type WorkflowRunRow = {
  id: string;
  workflow_id: string;
  status: string;
  context: string;
  step_index: number;
  log: string;
  started_at: string;
  finished_at: string | null;
  definition: string | null;
  workflow_version: number | null;
};

/** A row of `workflow_versions`. */
export type WorkflowVersionRow = {
  workflow_id: string;
  version: number;
  name: string;
  description: string;
  definition: string;
  saved_by: string | null;
  saved_at: string;
  note: string | null;
};

/** A row of `workflows`. */
export type WorkflowRow = {
  id: string;
  name: string;
  description: string;
  enabled: number;
  definition: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
