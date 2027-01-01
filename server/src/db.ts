import Database from 'better-sqlite3';
import { config } from './config.js';

export const db = new Database(config.dbFile);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
db.pragma('synchronous = NORMAL');

/**
 * The values of a statement, in the order of its `?`. They can also be given as one list, `all(sql, [a, b])`: the
 * database binds the entries of a list one by one. That reads better where the values are collected first, and it
 * keeps the statement apart from them for the code scanning, which loses track of what is what behind a `...`.
 */
type P = unknown[];
export const all = <T = unknown>(sql: string, ...p: P): T[] => db.prepare(sql).all(...p) as T[];
export const one = <T = unknown>(sql: string, ...p: P): T | undefined => db.prepare(sql).get(...p) as T | undefined;
export const run = (sql: string, ...p: P) => db.prepare(sql).run(...p);
export const tx = <T>(fn: () => T): T => db.transaction(fn)();
/** Takes the write lock before reading, so what is read still holds when it is written. Inside a transaction it is a savepoint. */
export const txImmediate = <T>(fn: () => T): T => db.transaction(fn).immediate();
export const parse = <T = unknown>(s: string | null | undefined, fallback: T): T => {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};

const migrations: string[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
    password_hash TEXT, active INTEGER NOT NULL DEFAULT 1, external_id TEXT, source TEXT NOT NULL DEFAULT 'local',
    locale TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_login_at TEXT
  );
  CREATE INDEX users_external ON users(external_id);
  CREATE TABLE groups (
    id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, description TEXT NOT NULL DEFAULT '',
    external_id TEXT, source TEXT NOT NULL DEFAULT 'local', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE INDEX groups_external ON groups(external_id);
  CREATE TABLE group_members (
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source TEXT NOT NULL DEFAULT 'local', PRIMARY KEY (group_id, user_id)
  );
  CREATE TABLE roles (
    id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, description TEXT NOT NULL DEFAULT '',
    permissions TEXT NOT NULL DEFAULT '[]', builtin INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE group_roles (
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE, PRIMARY KEY (group_id, role_id)
  );
  CREATE TABLE user_roles (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE, PRIMARY KEY (user_id, role_id)
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL, expires_at TEXT NOT NULL, ip TEXT, user_agent TEXT
  );
  CREATE TABLE api_tokens (
    id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'personal', token_hash TEXT NOT NULL UNIQUE, prefix TEXT NOT NULL,
    created_at TEXT NOT NULL, last_used_at TEXT, expires_at TEXT
  );
  CREATE TABLE counters (module TEXT PRIMARY KEY, value INTEGER NOT NULL);
  CREATE TABLE records (
    id TEXT PRIMARY KEY, module TEXT NOT NULL, ref TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
    status TEXT NOT NULL, owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    data TEXT NOT NULL DEFAULT '{}', created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
  );
  CREATE INDEX records_module ON records(module, deleted_at, status);
  CREATE INDEX records_owner ON records(owner_id);
  CREATE TABLE links (
    id TEXT PRIMARY KEY, a_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    b_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE, relation TEXT NOT NULL DEFAULT 'related',
    created_by TEXT, created_at TEXT NOT NULL, UNIQUE (a_id, b_id, relation)
  );
  CREATE INDEX links_b ON links(b_id);
  CREATE TABLE comments (
    id TEXT PRIMARY KEY, record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL, body TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE INDEX comments_record ON comments(record_id);
  CREATE TABLE attachments (
    id TEXT PRIMARY KEY, record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    filename TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL,
    uploaded_by TEXT, created_at TEXT NOT NULL
  );
  CREATE INDEX attachments_record ON attachments(record_id);
  CREATE TABLE forms (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', intro TEXT NOT NULL DEFAULT '',
    fields TEXT NOT NULL DEFAULT '[]', require_signature INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1,
    created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE form_requests (
    id TEXT PRIMARY KEY, form_id TEXT NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
    snapshot TEXT NOT NULL, record_id TEXT REFERENCES records(id) ON DELETE SET NULL,
    recipient_name TEXT NOT NULL DEFAULT '', recipient_email TEXT NOT NULL DEFAULT '', message TEXT NOT NULL DEFAULT '',
    token_hash TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'sent', due_date TEXT,
    answers TEXT NOT NULL DEFAULT '{}', signature TEXT, seal TEXT,
    created_by TEXT, created_at TEXT NOT NULL, opened_at TEXT, submitted_at TEXT
  );
  CREATE INDEX form_requests_record ON form_requests(record_id);
  CREATE TABLE workflows (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1,
    definition TEXT NOT NULL, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE workflow_runs (
    id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    status TEXT NOT NULL, context TEXT NOT NULL DEFAULT '{}', step_index INTEGER NOT NULL DEFAULT 0,
    log TEXT NOT NULL DEFAULT '[]', started_at TEXT NOT NULL, finished_at TEXT
  );
  CREATE INDEX workflow_runs_wf ON workflow_runs(workflow_id, started_at);
  CREATE TABLE workflow_fired (
    workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE, record_id TEXT NOT NULL, key TEXT NOT NULL,
    PRIMARY KEY (workflow_id, record_id, key)
  );
  CREATE TABLE approvals (
    id TEXT PRIMARY KEY, run_id TEXT REFERENCES workflow_runs(id) ON DELETE CASCADE, step_index INTEGER,
    record_id TEXT REFERENCES records(id) ON DELETE CASCADE, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    assignee_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    assignee_group_id TEXT REFERENCES groups(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'pending', decided_by TEXT, decided_at TEXT, comment TEXT, created_at TEXT NOT NULL
  );
  CREATE INDEX approvals_status ON approvals(status);
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE audit_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, actor_id TEXT, actor TEXT NOT NULL, action TEXT NOT NULL,
    entity_type TEXT NOT NULL, entity_id TEXT, summary TEXT NOT NULL DEFAULT '', details TEXT NOT NULL DEFAULT '{}',
    ip TEXT, prev_hash TEXT NOT NULL, hash TEXT NOT NULL
  );
  CREATE INDEX audit_entity ON audit_log(entity_type, entity_id);
  CREATE TABLE outbox (
    id TEXT PRIMARY KEY, recipient TEXT NOT NULL, subject TEXT NOT NULL, html TEXT NOT NULL, text TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT,
    created_at TEXT NOT NULL, sent_at TEXT
  );
  CREATE INDEX outbox_status ON outbox(status);
  `,
  `
  CREATE TABLE external_refs (
    id TEXT PRIMARY KEY, record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    source TEXT NOT NULL, kind TEXT NOT NULL, external_id TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL DEFAULT '',
    meta TEXT NOT NULL DEFAULT '{}', created_by TEXT, created_at TEXT NOT NULL,
    UNIQUE (record_id, source, kind, external_id)
  );
  CREATE INDEX external_refs_record ON external_refs(record_id);
  CREATE INDEX external_refs_external ON external_refs(source, kind, external_id);
  `,
  `
  CREATE TABLE custom_registers (key TEXT PRIMARY KEY, definition TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
  CREATE TABLE custom_fields (module TEXT NOT NULL, key TEXT NOT NULL, definition TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (module, key));

  CREATE TABLE frameworks (
    id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL, version TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '{}',
    builtin INTEGER NOT NULL DEFAULT 0, scale TEXT NOT NULL, groups TEXT NOT NULL DEFAULT '[]', default_target REAL,
    position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  );
  CREATE TABLE requirements (
    id TEXT PRIMARY KEY, framework_id TEXT NOT NULL REFERENCES frameworks(id) ON DELETE CASCADE, code TEXT NOT NULL, grp TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '{}', suggest TEXT NOT NULL DEFAULT '[]', position INTEGER NOT NULL DEFAULT 0,
    applicable INTEGER NOT NULL DEFAULT 1, maturity INTEGER, target REAL, note TEXT NOT NULL DEFAULT '', assessed_by TEXT, assessed_at TEXT,
    UNIQUE (framework_id, code)
  );
  CREATE TABLE requirement_controls (
    requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
    control_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE, created_at TEXT NOT NULL, PRIMARY KEY (requirement_id, control_id)
  );
  CREATE INDEX requirement_controls_control ON requirement_controls(control_id);
  CREATE TABLE framework_snapshots (
    id TEXT PRIMARY KEY, framework_id TEXT NOT NULL REFERENCES frameworks(id) ON DELETE CASCADE, taken_at TEXT NOT NULL, label TEXT NOT NULL DEFAULT '',
    average REAL, target REAL, data TEXT NOT NULL DEFAULT '{}', created_by TEXT
  );

  CREATE TABLE policy_versions (
    id TEXT PRIMARY KEY, record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE, version TEXT NOT NULL, title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '', content TEXT NOT NULL DEFAULT '', content_hash TEXT NOT NULL, approved_by TEXT, created_at TEXT NOT NULL
  );
  CREATE INDEX policy_versions_record ON policy_versions(record_id, created_at);
  CREATE TABLE ack_campaigns (
    id TEXT PRIMARY KEY, policy_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE, version_id TEXT NOT NULL REFERENCES policy_versions(id) ON DELETE CASCADE,
    message TEXT NOT NULL DEFAULT '', due_date TEXT, reminder_days INTEGER NOT NULL DEFAULT 7, audience TEXT NOT NULL DEFAULT '{}',
    follow_groups INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'active', created_by TEXT, created_at TEXT NOT NULL, closed_at TEXT
  );
  CREATE INDEX ack_campaigns_policy ON ack_campaigns(policy_id);
  CREATE TABLE ack_recipients (
    id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES ack_campaigns(id) ON DELETE CASCADE, user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    name TEXT NOT NULL DEFAULT '', email TEXT NOT NULL COLLATE NOCASE, external INTEGER NOT NULL DEFAULT 0, token_hash TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending', sent_at TEXT, reminded_at TEXT, reminders INTEGER NOT NULL DEFAULT 0, opened_at TEXT,
    acknowledged_at TEXT, ack TEXT, seal TEXT, UNIQUE (campaign_id, email)
  );
  CREATE INDEX ack_recipients_user ON ack_recipients(user_id, status);

  CREATE TABLE kpis (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', unit TEXT NOT NULL DEFAULT '', decimals INTEGER NOT NULL DEFAULT 0,
    direction TEXT NOT NULL DEFAULT 'up', target REAL, warn REAL, frequency TEXT NOT NULL DEFAULT 'manual', definition TEXT NOT NULL DEFAULT '{}',
    owner_id TEXT REFERENCES users(id) ON DELETE SET NULL, pinned INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1,
    last_run_at TEXT, last_error TEXT, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE kpi_values (
    id TEXT PRIMARY KEY, kpi_id TEXT NOT NULL REFERENCES kpis(id) ON DELETE CASCADE, ts TEXT NOT NULL, value REAL NOT NULL, note TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'manual', details TEXT NOT NULL DEFAULT '{}', created_by TEXT, created_at TEXT NOT NULL
  );
  CREATE INDEX kpi_values_kpi ON kpi_values(kpi_id, ts);
  `,
  `
  CREATE TABLE report_types (
    id TEXT PRIMARY KEY, key TEXT UNIQUE, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', builtin INTEGER NOT NULL DEFAULT 0,
    definition TEXT NOT NULL DEFAULT '{}', created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE reports (
    id TEXT PRIMARY KEY, type_id TEXT NOT NULL REFERENCES report_types(id), title TEXT NOT NULL, language TEXT NOT NULL DEFAULT 'en',
    period_start TEXT NOT NULL, period_end TEXT NOT NULL, compare_start TEXT, compare_end TEXT,
    status TEXT NOT NULL DEFAULT 'draft', field_values TEXT NOT NULL DEFAULT '{}', snapshot TEXT,
    created_by TEXT, created_by_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, published_at TEXT, published_by TEXT
  );
  CREATE INDEX reports_type ON reports(type_id, period_end);
  `,
  `
  CREATE TABLE certificates (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, pem TEXT NOT NULL, subject TEXT NOT NULL, issuer TEXT NOT NULL,
    valid_from TEXT NOT NULL, valid_to TEXT NOT NULL, fingerprint TEXT NOT NULL UNIQUE, ca INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, created_by TEXT NOT NULL DEFAULT ''
  );
  `,
  `
  CREATE TABLE backup_schedules (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, frequency TEXT NOT NULL, time TEXT NOT NULL DEFAULT '02:00', weekday INTEGER NOT NULL DEFAULT 1,
    day_of_month INTEGER NOT NULL DEFAULT 1, keep INTEGER NOT NULL DEFAULT 7, enabled INTEGER NOT NULL DEFAULT 1,
    next_run_at TEXT, last_run_at TEXT, last_status TEXT, last_error TEXT, last_file TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  `,
  `
  CREATE TABLE http_connections (
    id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, base_url TEXT NOT NULL, auth_type TEXT NOT NULL DEFAULT 'none',
    secret TEXT NOT NULL DEFAULT '', headers TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  ALTER TABLE users ADD COLUMN notify_assigned INTEGER NOT NULL DEFAULT 1;
  `,
  `
  ALTER TABLE records ADD COLUMN restricted_to TEXT;
  ALTER TABLE external_refs ADD COLUMN checked_at TEXT;
  ALTER TABLE external_refs ADD COLUMN seen_at TEXT;
  ALTER TABLE external_refs ADD COLUMN gone_at TEXT;
  ALTER TABLE users ADD COLUMN notify_due INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE users ADD COLUMN digest_sent_on TEXT;
  ALTER TABLE users ADD COLUMN totp_secret TEXT;
  ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN totp_recovery TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE users ADD COLUMN totp_last_step INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE saved_views (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, module TEXT NOT NULL, name TEXT NOT NULL,
    query TEXT NOT NULL DEFAULT '{}', shared INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  );
  CREATE INDEX saved_views_module ON saved_views(module, user_id);
  CREATE TABLE reminders_sent (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    key TEXT NOT NULL, sent_at TEXT NOT NULL, PRIMARY KEY (user_id, record_id, key)
  );
  CREATE TABLE risk_acceptances (
    id TEXT PRIMARY KEY, record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE, statement TEXT NOT NULL, seal TEXT NOT NULL,
    score INTEGER, accepted_by TEXT REFERENCES users(id) ON DELETE SET NULL, accepted_by_name TEXT NOT NULL, accepted_at TEXT NOT NULL,
    valid_until TEXT, reason TEXT NOT NULL DEFAULT '', revoked_at TEXT, revoked_by TEXT
  );
  CREATE INDEX risk_acceptances_record ON risk_acceptances(record_id, accepted_at);
  `,
  // A run keeps the definition it started with. Runs from before this have none: see RUN_WITH_DEFINITION in the workflows.
  `
  ALTER TABLE workflow_runs ADD COLUMN definition TEXT;
  `,
  // The notification centre. A notification outlives the record it points to only as a line of text.
  `
  CREATE TABLE notifications (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL,
    title TEXT NOT NULL, ref TEXT, link TEXT NOT NULL, record_id TEXT REFERENCES records(id) ON DELETE CASCADE,
    actor TEXT, created_at TEXT NOT NULL, read_at TEXT
  );
  CREATE INDEX notifications_user ON notifications(user_id, created_at);
  `,
  // Every saved state of a workflow is kept, so a change can be compared and taken back. Existing workflows start at version 1.
  `
  CREATE TABLE workflow_versions (
    workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE, version INTEGER NOT NULL,
    name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', definition TEXT NOT NULL,
    saved_by TEXT, saved_at TEXT NOT NULL, note TEXT, PRIMARY KEY (workflow_id, version)
  );
  INSERT INTO workflow_versions (workflow_id, version, name, description, definition, saved_by, saved_at)
    SELECT id, 1, name, description, definition, NULL, updated_at FROM workflows;
  ALTER TABLE workflow_runs ADD COLUMN workflow_version INTEGER;
  `,
  // Deputy and absence. The deputy acts for a person on the days between the two dates (no end: until further notice).
  `
  ALTER TABLE users ADD COLUMN deputy_id TEXT REFERENCES users(id) ON DELETE SET NULL;
  ALTER TABLE users ADD COLUMN absent_from TEXT;
  ALTER TABLE users ADD COLUMN absent_until TEXT;
  `,
  // Scheduled reports: a draft per ended calendar period. last_period_end is the end of the latest period that is done.
  `
  CREATE TABLE report_schedules (
    id TEXT PRIMARY KEY, type_id TEXT NOT NULL REFERENCES report_types(id) ON DELETE CASCADE, title TEXT NOT NULL,
    language TEXT NOT NULL DEFAULT 'en', cadence TEXT NOT NULL, copy_previous INTEGER NOT NULL DEFAULT 1, enabled INTEGER NOT NULL DEFAULT 1,
    last_period_end TEXT, created_by TEXT REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL
  );
  ALTER TABLE reports ADD COLUMN schedule_id TEXT REFERENCES report_schedules(id) ON DELETE SET NULL;
  `,
  // People taken off a campaign by hand. Following the groups of the campaign does not bring them back.
  `
  CREATE TABLE ack_excluded (
    campaign_id TEXT NOT NULL REFERENCES ack_campaigns(id) ON DELETE CASCADE, email TEXT NOT NULL COLLATE NOCASE, PRIMARY KEY (campaign_id, email)
  );
  `,
  // What a reference stands for on its record. 'source': the d.3 document a policy is kept in. Background checks pick the oldest first.
  `
  ALTER TABLE external_refs ADD COLUMN role TEXT;
  CREATE INDEX external_refs_checked ON external_refs(checked_at);
  `,
  // Sealed decisions: approvals of exceptions now, later document approvals, DPIA sign-off and access review decisions.
  // The seal covers the kind and the statement, so a statement cannot be moved to another kind of decision.
  `
  CREATE TABLE decisions (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, record_id TEXT REFERENCES records(id) ON DELETE CASCADE, subject_id TEXT,
    statement TEXT NOT NULL, seal TEXT NOT NULL, outcome TEXT NOT NULL,
    decided_by TEXT REFERENCES users(id) ON DELETE SET NULL, decided_by_name TEXT NOT NULL, decided_at TEXT NOT NULL,
    valid_until TEXT, reason TEXT NOT NULL DEFAULT '', revoked_at TEXT, revoked_by TEXT
  );
  CREATE INDEX decisions_record ON decisions(record_id, kind, decided_at);
  `,
  // Document control: a published version is immutable and at most one per record is current. The table keeps its old
  // name, so acknowledgement campaigns go on pointing at the same rows. Reviews are approvals of their own kind.
  `
  ALTER TABLE policy_versions ADD COLUMN module TEXT NOT NULL DEFAULT 'policies';
  ALTER TABLE policy_versions ADD COLUMN state TEXT NOT NULL DEFAULT 'superseded';
  ALTER TABLE policy_versions ADD COLUMN data TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE policy_versions ADD COLUMN change_note TEXT NOT NULL DEFAULT '';
  ALTER TABLE policy_versions ADD COLUMN major INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE policy_versions ADD COLUMN effective_from TEXT;
  ALTER TABLE policy_versions ADD COLUMN decision_id TEXT REFERENCES decisions(id);
  ALTER TABLE policy_versions ADD COLUMN source TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE policy_versions ADD COLUMN attachment_id TEXT;
  ALTER TABLE policy_versions ADD COLUMN approved_by_id TEXT;
  CREATE INDEX policy_versions_current ON policy_versions(record_id, state);
  ALTER TABLE approvals ADD COLUMN kind TEXT NOT NULL DEFAULT 'workflow';
  `,
  // The campaign engine (training, access reviews). An item is one person to train or one account to review. Reviewers
  // of an access review have their own rows, so one personal link covers all the accounts they review. Items are frozen
  // when a review is sent: the decision refers to what was there. The manager of a user decides reviews by manager.
  `
  CREATE TABLE campaigns (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, record_id TEXT REFERENCES records(id) ON DELETE CASCADE,
    title TEXT NOT NULL, message TEXT NOT NULL DEFAULT '', due_date TEXT, reminder_days INTEGER NOT NULL DEFAULT 7,
    audience TEXT NOT NULL DEFAULT '{}', follow_groups INTEGER NOT NULL DEFAULT 1, options TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'draft', created_by TEXT REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL,
    sent_at TEXT, closed_at TEXT, results TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX campaigns_kind ON campaigns(kind, status);
  CREATE INDEX campaigns_record ON campaigns(record_id);
  CREATE TABLE campaign_reviewers (
    id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL, name TEXT NOT NULL DEFAULT '', email TEXT NOT NULL COLLATE NOCASE,
    token_hash TEXT UNIQUE, sent_at TEXT, reminded_at TEXT, reminders INTEGER NOT NULL DEFAULT 0, opened_at TEXT
  );
  CREATE INDEX campaign_reviewers_campaign ON campaign_reviewers(campaign_id);
  CREATE TABLE campaign_items (
    id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL, name TEXT NOT NULL DEFAULT '', email TEXT COLLATE NOCASE,
    subject TEXT NOT NULL DEFAULT '{}', reviewer_id TEXT REFERENCES campaign_reviewers(id) ON DELETE SET NULL,
    token_hash TEXT UNIQUE, status TEXT NOT NULL DEFAULT 'pending', due_date TEXT,
    result TEXT NOT NULL DEFAULT '{}', decision_id TEXT REFERENCES decisions(id), task_id TEXT REFERENCES records(id) ON DELETE SET NULL,
    sent_at TEXT, reminded_at TEXT, reminders INTEGER NOT NULL DEFAULT 0, done_at TEXT
  );
  CREATE INDEX campaign_items_campaign ON campaign_items(campaign_id, status);
  CREATE INDEX campaign_items_user ON campaign_items(user_id, status);
  CREATE INDEX campaign_items_reviewer ON campaign_items(reviewer_id, status);
  CREATE TABLE campaign_excluded (
    campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE, email TEXT NOT NULL COLLATE NOCASE, PRIMARY KEY (campaign_id, email)
  );
  ALTER TABLE users ADD COLUMN manager_id TEXT REFERENCES users(id) ON DELETE SET NULL;
  `,
  // Vulnerability management. A finding is one host and one vulnerability as a scanner or a test saw it: many rows that
  // change with every import, so they are not records and have no history of their own. The vulnerability record is
  // what people work on. The catalogue keeps what public sources say about a CVE; only CVE IDs are ever sent there.
  `
  CREATE TABLE vuln_findings (
    id TEXT PRIMARY KEY, source TEXT NOT NULL, source_key TEXT NOT NULL,
    record_id TEXT REFERENCES records(id) ON DELETE SET NULL, asset_record_id TEXT REFERENCES records(id) ON DELETE SET NULL,
    host TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '', port TEXT NOT NULL DEFAULT '', protocol TEXT NOT NULL DEFAULT '',
    external_asset TEXT NOT NULL DEFAULT '', plugin_id TEXT NOT NULL DEFAULT '', cves TEXT NOT NULL DEFAULT '[]', severity TEXT NOT NULL, cvss REAL,
    state TEXT NOT NULL DEFAULT 'open', first_seen TEXT, last_seen TEXT, fixed_at TEXT, output TEXT NOT NULL DEFAULT '',
    import_id TEXT, created_at TEXT NOT NULL, UNIQUE (source, source_key)
  );
  CREATE INDEX vuln_findings_record ON vuln_findings(record_id, state);
  CREATE INDEX vuln_findings_asset ON vuln_findings(asset_record_id, state);
  CREATE TABLE vuln_imports (
    id TEXT PRIMARY KEY, source TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT, status TEXT NOT NULL,
    counts TEXT NOT NULL DEFAULT '{}', error TEXT, cursor TEXT, actor TEXT
  );
  CREATE INDEX vuln_imports_source ON vuln_imports(source, started_at);
  CREATE TABLE cve_catalog (
    cve TEXT PRIMARY KEY, published TEXT, modified TEXT, description TEXT NOT NULL DEFAULT '',
    cvss_score REAL, cvss_vector TEXT, cvss_version TEXT, cwe TEXT NOT NULL DEFAULT '[]', refs TEXT NOT NULL DEFAULT '[]', nvd_fetched_at TEXT,
    kev INTEGER NOT NULL DEFAULT 0, kev_name TEXT, kev_added TEXT, kev_due TEXT, kev_ransomware TEXT,
    epss REAL, epss_percentile REAL, epss_date TEXT
  );
  CREATE TABLE vuln_feeds (name TEXT PRIMARY KEY, fetched_at TEXT, ok INTEGER NOT NULL DEFAULT 0, message TEXT NOT NULL DEFAULT '', count INTEGER NOT NULL DEFAULT 0);
  `,
  // Published versions are kept for every controlled register, not only policies: the table gets the name it stands for.
  // SQLite moves the references of ack_campaigns and the indexes with it.
  `
  ALTER TABLE policy_versions RENAME TO document_versions;
  DROP INDEX policy_versions_record;
  DROP INDEX policy_versions_current;
  CREATE INDEX document_versions_record ON document_versions(record_id, created_at);
  CREATE INDEX document_versions_current ON document_versions(record_id, state);
  `,
  // When reading a reference last failed, so one that cannot be read does not keep the others from being checked.
  `
  ALTER TABLE external_refs ADD COLUMN tried_at TEXT;
  `,
  // Groups deleted before this version stayed in the restrictions of records, where an unknown group cannot be saved.
  `
  UPDATE records SET restricted_to = (SELECT json_group_array(j.value) FROM json_each(records.restricted_to) j WHERE j.value IN (SELECT id FROM groups))
  WHERE restricted_to IS NOT NULL AND json_valid(restricted_to) AND EXISTS (SELECT 1 FROM json_each(records.restricted_to) j WHERE j.value NOT IN (SELECT id FROM groups));
  `,
  // The template library. The one of the release is a file; here is the one an administrator loaded since. A record
  // made from a template remembers the text it began with, so that a newer version can be compared with both.
  // `before_revision` is that memory as it belongs to the version in force, for a revision that is discarded.
  `
  CREATE TABLE template_library (
    id INTEGER PRIMARY KEY CHECK (id = 1), published TEXT NOT NULL, source TEXT NOT NULL, loaded_at TEXT NOT NULL, content TEXT NOT NULL
  );
  CREATE TABLE record_templates (
    record_id TEXT PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE, template_id TEXT NOT NULL, version INTEGER NOT NULL, language TEXT NOT NULL,
    organisation TEXT NOT NULL, texts TEXT NOT NULL, skipped INTEGER, before_revision TEXT, imported_by TEXT REFERENCES users(id) ON DELETE SET NULL, imported_at TEXT NOT NULL
  );
  CREATE INDEX record_templates_template ON record_templates(template_id);
  `,
];

/** The number of migrations this version knows. A backup from a newer version cannot be restored here. */
export const SCHEMA_VERSION = (): number => migrations.length;

export function migrate(): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const current = one<{ v: number }>('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations')!.v;
  for (let i = current; i < migrations.length; i++) {
    tx(() => {
      db.exec(migrations[i]);
      run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', i + 1, new Date().toISOString());
    });
  }
}
