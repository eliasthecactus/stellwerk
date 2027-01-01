import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { db, migrate } from '../src/db.js';

// `src/rows.ts` is written by this test, from the tables as the migrations leave them:
//
//   npm run rows -w server
//
// Without that, the test compares: a migration that adds a table or a column fails here until the file is written again.
// The code that reads the table then sees the new column, or no longer compiles where a column went away.

/** The type of a row of each table. A new table gets its name here. */
const NAMES: Record<string, string> = {
  ack_campaigns: 'AckCampaignRow',
  ack_excluded: 'AckExcludedRow',
  ack_recipients: 'AckRecipientRow',
  api_tokens: 'ApiTokenRow',
  approvals: 'ApprovalRow',
  attachments: 'AttachmentRow',
  audit_log: 'AuditLogRow',
  backup_schedules: 'BackupScheduleRow',
  campaign_excluded: 'CampaignExcludedRow',
  campaign_items: 'CampaignItemRow',
  campaign_reviewers: 'CampaignReviewerRow',
  campaigns: 'CampaignRow',
  certificates: 'CertificateRow',
  comments: 'CommentRow',
  counters: 'CounterRow',
  custom_fields: 'CustomFieldRow',
  custom_registers: 'CustomRegisterRow',
  cve_catalog: 'CveCatalogRow',
  decisions: 'DecisionRow',
  document_versions: 'DocumentVersionRow',
  external_refs: 'ExternalRefRow',
  form_requests: 'FormRequestRow',
  forms: 'FormRow',
  framework_snapshots: 'FrameworkSnapshotRow',
  frameworks: 'FrameworkRow',
  group_members: 'GroupMemberRow',
  group_roles: 'GroupRoleRow',
  groups: 'GroupRow',
  http_connections: 'HttpConnectionRow',
  kpi_values: 'KpiValueRow',
  kpis: 'KpiRow',
  links: 'LinkRow',
  notifications: 'NotificationRow',
  outbox: 'OutboxRow',
  record_templates: 'RecordTemplateRow',
  records: 'RecordRow',
  reminders_sent: 'ReminderSentRow',
  report_schedules: 'ReportScheduleRow',
  report_types: 'ReportTypeRow',
  reports: 'ReportRow',
  requirement_controls: 'RequirementControlRow',
  requirements: 'RequirementRow',
  risk_acceptances: 'RiskAcceptanceRow',
  roles: 'RoleRow',
  saved_views: 'SavedViewRow',
  schema_migrations: 'SchemaMigrationRow',
  sessions: 'SessionRow',
  settings: 'SettingRow',
  template_library: 'TemplateLibraryRow',
  user_roles: 'UserRoleRow',
  users: 'UserRow',
  vuln_feeds: 'VulnFeedRow',
  vuln_findings: 'VulnFindingRow',
  vuln_imports: 'VulnImportRow',
  workflow_fired: 'WorkflowFiredRow',
  workflow_runs: 'WorkflowRunRow',
  workflow_versions: 'WorkflowVersionRow',
  workflows: 'WorkflowRow',
};

/** What SQLite hands back for a column of this declared type. */
const TYPES: Record<string, string> = { TEXT: 'string', INTEGER: 'number', REAL: 'number' };

type Column = { name: string; type: string; notnull: number; pk: number };

function rowTypes(): string {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all() as { name: string }[];
  const out = [
    '// Written by `npm run rows -w server` from the tables as the migrations leave them. Do not edit: a test compares.',
    '//',
    '// A row as SQLite hands it back. A column that may be empty is `| null`. A column that holds JSON is the text of it:',
    '// read it with `parse<T>()`. A switch is the number 0 or 1.',
  ];
  for (const { name } of tables) {
    if (!NAMES[name]) throw new Error(`The table "${name}" has no type name: add it to NAMES in test/rows.test.ts`);
    const columns = db.prepare(`PRAGMA table_info(${name})`).all() as Column[];
    out.push('', `/** A row of \`${name}\`. */`, `export type ${NAMES[name]} = {`);
    for (const c of columns) {
      const type = TYPES[c.type];
      if (!type) throw new Error(`${name}.${c.name} is declared as "${c.type}": add that type to TYPES`);
      // A primary key is never empty here, though SQLite would let a text key be.
      out.push(`  ${c.name}: ${type}${c.notnull || c.pk ? '' : ' | null'};`);
    }
    out.push('};');
  }
  return out.join('\n') + '\n';
}

it('src/rows.ts describes the tables as the migrations leave them', () => {
  migrate();
  const file = path.join(import.meta.dirname, '../src/rows.ts');
  const text = rowTypes();
  if (process.env.UPDATE_ROWS) fs.writeFileSync(file, text);
  expect(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '', 'run `npm run rows -w server`').toBe(text);
});
