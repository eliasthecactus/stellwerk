import { one, run, tx } from './db.js';
import { now, uuid } from './crypto.js';
import { modules } from './modules.js';
import { config } from './config.js';
import { systemActor } from './http.js';
import { createRecord, linkRecords } from './services/records.js';
import { cleanDefinition } from './services/workflows.js';
import { cleanFormFields } from './services/forms.js';

const seeded = (key: string) => !!one('SELECT 1 FROM settings WHERE key = ?', `seeded.${key}`);
const markSeeded = (key: string) => run('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', `seeded.${key}`, JSON.stringify(now()));

const all = (suffixes: string[]) => modules.flatMap((m) => suffixes.map((s) => `${m.key}.${s}`));

const ROLES: [string, string, string[]][] = [
  ['Administrator', 'Full access, including users and settings.', ['*']],
  ['ISMS Manager', 'Runs the ISMS: all registers, forms, workflows and the audit log.', [...modules.map((m) => `${m.key}.*`), 'forms.manage', 'forms.read', 'workflows.manage', 'workflows.read', 'audit.read']],
  ['Contributor', 'Maintains records in all registers, without deleting.', [...all(['read', 'create', 'update']), 'forms.read', 'workflows.read']],
  ['Auditor', 'Read-only access to everything, including the audit log.', [...all(['read']), 'forms.read', 'workflows.read', 'audit.read']],
  ['Employee', 'Reports incidents and accidents, reads policies and works on assigned tasks.', ['incidents.create', 'policies.read', 'tasks.read', 'tasks.update']],
];

// ISO/IEC 27001:2022 Annex A: control numbers and titles.
const ANNEX_A: Record<string, string[]> = {
  organizational: [
    'Policies for information security', 'Information security roles and responsibilities', 'Segregation of duties', 'Management responsibilities', 'Contact with authorities',
    'Contact with special interest groups', 'Threat intelligence', 'Information security in project management', 'Inventory of information and other associated assets',
    'Acceptable use of information and other associated assets', 'Return of assets', 'Classification of information', 'Labelling of information', 'Information transfer',
    'Access control', 'Identity management', 'Authentication information', 'Access rights', 'Information security in supplier relationships',
    'Addressing information security within supplier agreements', 'Managing information security in the ICT supply chain', 'Monitoring, review and change management of supplier services',
    'Information security for use of cloud services', 'Information security incident management planning and preparation', 'Assessment and decision on information security events',
    'Response to information security incidents', 'Learning from information security incidents', 'Collection of evidence', 'Information security during disruption',
    'ICT readiness for business continuity', 'Legal, statutory, regulatory and contractual requirements', 'Intellectual property rights', 'Protection of records',
    'Privacy and protection of PII', 'Independent review of information security', 'Compliance with policies, rules and standards for information security', 'Documented operating procedures',
  ],
  people: [
    'Screening', 'Terms and conditions of employment', 'Information security awareness, education and training', 'Disciplinary process',
    'Responsibilities after termination or change of employment', 'Confidentiality or non-disclosure agreements', 'Remote working', 'Information security event reporting',
  ],
  physical: [
    'Physical security perimeters', 'Physical entry', 'Securing offices, rooms and facilities', 'Physical security monitoring', 'Protecting against physical and environmental threats',
    'Working in secure areas', 'Clear desk and clear screen', 'Equipment siting and protection', 'Security of assets off-premises', 'Storage media', 'Supporting utilities',
    'Cabling security', 'Equipment maintenance', 'Secure disposal or re-use of equipment',
  ],
  technological: [
    'User endpoint devices', 'Privileged access rights', 'Information access restriction', 'Access to source code', 'Secure authentication', 'Capacity management',
    'Protection against malware', 'Management of technical vulnerabilities', 'Configuration management', 'Information deletion', 'Data masking', 'Data leakage prevention',
    'Information backup', 'Redundancy of information processing facilities', 'Logging', 'Monitoring activities', 'Clock synchronization', 'Use of privileged utility programs',
    'Installation of software on operational systems', 'Networks security', 'Security of network services', 'Segregation of networks', 'Web filtering', 'Use of cryptography',
    'Secure development life cycle', 'Application security requirements', 'Secure system architecture and engineering principles', 'Secure coding',
    'Security testing in development and acceptance', 'Outsourced development', 'Separation of development, test and production environments', 'Change management',
    'Test information', 'Protection of information systems during audit testing',
  ],
};

const SUPPLIER_FORM = [
  { type: 'section', label: 'Organisation' },
  { key: 'company', type: 'text', label: 'Legal name of your company', required: true },
  { key: 'security_contact', type: 'email', label: 'Email of your security contact', required: true },
  { key: 'certifications', type: 'checkbox', label: 'Which certifications or attestations do you hold?', options: ['ISO/IEC 27001', 'SOC 2 Type II', 'ISAE 3402', 'TISAX', 'None'] },
  { type: 'section', label: 'Security practices' },
  { key: 'policy', type: 'yesno', label: 'Do you maintain a documented information security policy approved by management?', required: true },
  { key: 'awareness', type: 'yesno', label: 'Do all employees complete security awareness training at least once a year?', required: true },
  { key: 'mfa', type: 'yesno', label: 'Is multi-factor authentication enforced for remote and administrative access?', required: true },
  { key: 'encryption', type: 'radio', label: 'How is our data protected at rest?', options: ['Encrypted with keys you manage', 'Encrypted with keys of a cloud provider', 'Not encrypted', 'Not applicable'], required: true },
  { key: 'subprocessors', type: 'textarea', label: 'Which subcontractors have access to our data, and where are they located?' },
  { key: 'data_location', type: 'text', label: 'In which countries is our data stored and processed?', required: true },
  { type: 'section', label: 'Incidents and continuity' },
  { key: 'incident_notice', type: 'select', label: 'Within what time do you notify customers of a security incident affecting their data?', options: ['24 hours', '48 hours', '72 hours', 'Longer or not defined'], required: true },
  { key: 'recent_incidents', type: 'textarea', label: 'Describe security incidents of the past 24 months that affected customer data, or write "none".', required: true },
  { key: 'bcm_tested', type: 'yesno', label: 'Are backup restore and business continuity plans tested at least once a year?', required: true },
  { type: 'info', label: 'By signing, you confirm that the answers are complete and correct, and that you will inform us of material changes.' },
];

export function seed(): void {
  if (!seeded('roles')) {
    tx(() => {
      for (const [name, description, permissions] of ROLES) {
        run('INSERT OR IGNORE INTO roles (id, name, description, permissions, builtin) VALUES (?,?,?,?,1)', uuid(), name, description, JSON.stringify(permissions));
      }
      markSeeded('roles');
    });
  }
  if (!seeded('iso27001')) {
    tx(() => {
      const sections: [string, string][] = [['organizational', '5'], ['people', '6'], ['physical', '7'], ['technological', '8']];
      for (const [theme, clause] of sections) {
        ANNEX_A[theme].forEach((title, i) => {
          const id = `A.${clause}.${i + 1}`;
          const recId = uuid();
          run('INSERT INTO counters (module, value) VALUES (?, 1) ON CONFLICT(module) DO UPDATE SET value = value + 1', 'controls');
          const n = one<{ value: number }>("SELECT value FROM counters WHERE module = 'controls'")!.value;
          run('INSERT INTO records (id, module, ref, title, status, data, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', recId, 'controls', `CTL-${String(n).padStart(4, '0')}`, `${id} ${title}`, 'not_started',
            JSON.stringify({ control_id: id, framework: 'ISO/IEC 27001:2022', theme, applicable: true }), now(), now());
        });
      }
      markSeeded('iso27001');
    });
  }
  if (!seeded('starter')) {
    tx(() => {
      const formId = uuid();
      run('INSERT INTO forms (id, name, description, intro, fields, require_signature, active, created_at, updated_at) VALUES (?,?,?,?,?,1,1,?,?)', formId, 'Supplier security questionnaire',
        'Baseline security assessment for suppliers that handle our information.',
        'Thank you for taking the time. Your answers help us meet our duty of care for the information we share with you. You can save a draft and come back later with the same link.',
        JSON.stringify(cleanFormFields(SUPPLIER_FORM)), now(), now());
      const workflows: [string, string, boolean, any][] = [
        ['Escalate serious incidents', 'Creates a triage task when a high or critical incident or accident is reported.', true, {
          trigger: { type: 'record.created', module: 'incidents' },
          conditions: [{ field: 'severity', op: 'ne', value: 'low' }, { field: 'severity', op: 'ne', value: 'medium' }],
          steps: [
            { type: 'create_task', title: 'Triage {{record.ref}}: {{record.title}}', description: 'Assess scope and impact, assign an owner and decide on containment.', assignee: 'owner', dueInDays: 1, priority: 'critical' },
            { type: 'add_comment', body: 'Escalation started automatically because of severity {{record.data.severity}}.' },
          ],
        }],
        ['Policy approval', 'Asks the owner to approve a policy when it is moved to review.', true, {
          trigger: { type: 'status_changed', module: 'policies', toStatus: 'review' }, conditions: [],
          steps: [
            { type: 'approval', title: 'Approve {{record.ref}} {{record.title}}', description: 'Version {{record.data.version}}', approver: 'owner', onRejectStatus: 'draft' },
            { type: 'set_field', field: 'approved_on', value: '{{today}}' },
            { type: 'set_field', field: 'status', value: 'approved' },
          ],
        }],
        ['Risk review reminder', 'Creates a task for the owner two weeks before a risk is due for review.', true, {
          trigger: { type: 'date_reached', module: 'risks', field: 'review_date', daysBefore: 14 }, conditions: [],
          steps: [{ type: 'create_task', title: 'Review risk {{record.ref}}: {{record.title}}', description: 'The risk is due for review on {{record.data.review_date}}.', assignee: 'owner', dueInDays: 14, priority: 'medium' }],
        }],
        ['Supplier onboarding questionnaire', 'Sends the security questionnaire to the contact of a new supplier.', true, {
          trigger: { type: 'record.created', module: 'suppliers' }, conditions: [{ field: 'contact_email', op: 'not_empty' }],
          steps: [{ type: 'send_form', formId, dueInDays: 21, message: 'We are setting you up as a supplier and need a few answers about how you protect information.' }],
        }],
        ['Review supplier answers', 'Creates a review task when a supplier has submitted a questionnaire.', true, {
          trigger: { type: 'form.submitted', formId }, conditions: [],
          steps: [
            { type: 'set_field', field: 'last_assessment', value: '{{today}}' },
            { type: 'create_task', title: 'Review questionnaire of {{record.title}}', description: 'Submitted by {{form.recipient}} on {{today}}. Check the answers and set the criticality and next review date.', assignee: 'owner', dueInDays: 7, priority: 'medium' },
          ],
        }],
      ];
      for (const [name, description, enabled, def] of workflows) {
        run('INSERT INTO workflows (id, name, description, enabled, definition, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', uuid(), name, description, enabled ? 1 : 0, JSON.stringify(cleanDefinition(def)), now(), now());
      }
      markSeeded('starter');
    });
  }
}

/** Example content for trying the application out. Enabled with SEED_DEMO=true. */
export function seedDemo(): void {
  if (!config.seedDemo || seeded('demo')) return;
  const admin = one<{ id: string }>('SELECT id FROM users ORDER BY created_at LIMIT 1');
  if (!admin) return;
  markSeeded('demo');
  const o = admin.id;
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const mk = (module: string, title: string, status: string, data: object) => createRecord(module, { title, status, owner_id: o, data }, systemActor, { depth: 99 });
  const erp = mk('assets', 'ERP system', 'active', { type: 'application', classification: 'confidential', confidentiality: 4, integrity: 5, availability: 4, description: 'Finance, purchasing and inventory.' });
  const hr = mk('assets', 'Personnel files', 'active', { type: 'information', classification: 'secret', confidentiality: 5, integrity: 4, availability: 2 });
  mk('assets', 'Head office network', 'active', { type: 'infrastructure', classification: 'internal', confidentiality: 3, integrity: 4, availability: 5, location: 'Head office' });
  mk('assets', 'Customer portal', 'active', { type: 'application', classification: 'confidential', confidentiality: 4, integrity: 4, availability: 4 });
  const r1 = mk('risks', 'Ransomware encrypts file shares and ERP', 'treatment', { category: 'technical', threat: 'Organised crime', vulnerability: 'Flat network, incomplete offline backups', likelihood: 4, impact: 5, treatment: 'mitigate', treatment_plan: 'Segment the network, immutable backups, quarterly restore tests.', residual_likelihood: 2, residual_impact: 4, review_date: day(10) });
  const r2 = mk('risks', 'Unauthorised access to personnel files', 'assessed', { category: 'compliance', likelihood: 2, impact: 4, treatment: 'mitigate', residual_likelihood: 1, residual_impact: 4, review_date: day(60) });
  const r3 = mk('risks', 'Outage of cloud ERP provider', 'accepted', { category: 'supplier', likelihood: 2, impact: 3, treatment: 'accept', residual_likelihood: 2, residual_impact: 3, review_date: day(120) });
  mk('risks', 'Phishing leads to account takeover', 'treatment', { category: 'people', likelihood: 4, impact: 3, treatment: 'mitigate', residual_likelihood: 2, residual_impact: 3, review_date: day(-5) });
  mk('risks', 'Loss of an unencrypted notebook', 'assessed', { category: 'physical', likelihood: 3, impact: 2, treatment: 'mitigate', residual_likelihood: 1, residual_impact: 1, review_date: day(200) });
  mk('risks', 'Key person leaves without handover', 'identified', { category: 'people', likelihood: 3, impact: 3 });
  const sup = mk('suppliers', 'Nordlicht Cloud AG', 'active', { service: 'Hosting of the ERP system', contact_name: 'Mara Keller', contact_email: 'security@nordlicht.example', criticality: 'high', data_access: 'confidential', country: 'CH', certifications: 'ISO/IEC 27001', review_date: day(25) });
  mk('suppliers', 'Papierwerk Entsorgung GmbH', 'active', { service: 'Document destruction', contact_name: 'Jonas Frei', contact_email: 'jonas.frei@papierwerk.example', criticality: 'low', data_access: 'confidential', country: 'CH', review_date: day(180) });
  const inc = mk('incidents', 'Phishing mail with credential entry in finance', 'investigating', { type: 'security', severity: 'high', occurred_at: new Date(Date.now() - 2 * 86_400_000).toISOString(), description: 'An employee entered credentials on a fake sign-in page. The password was reset 20 minutes later.', immediate_actions: 'Password reset, sessions revoked, mailbox rules checked.', personal_data: false });
  mk('incidents', 'Slip on wet floor in warehouse', 'resolved', { type: 'accident', severity: 'medium', occurred_at: new Date(Date.now() - 20 * 86_400_000).toISOString(), location: 'Warehouse, gate 2', description: 'A colleague slipped on a wet floor and sprained a wrist.', immediate_actions: 'First aid, area closed and dried.', root_cause: 'Leaking roof drain.' });
  mk('incidents', 'Visitor without badge in server corridor', 'closed', { type: 'physical', severity: 'low', occurred_at: new Date(Date.now() - 45 * 86_400_000).toISOString(), description: 'A visitor was found unaccompanied near the server room.', lessons_learned: 'Visitors are now always collected at reception.' });
  const pol = mk('policies', 'Information security policy', 'approved', { doc_type: 'policy', version: '2.1', summary: 'Sets the objectives, scope and responsibilities for information security.', content: '## Purpose\n\nThis policy sets out how we protect the confidentiality, integrity and availability of information.\n\n## Scope\n\nAll employees, contractors and systems.\n\n## Principles\n\n- Information is classified and handled according to its classification.\n- Access is granted on a need-to-know basis.\n- Incidents are reported without delay.', approved_on: day(-200), review_date: day(165) });
  mk('policies', 'Acceptable use policy', 'draft', { doc_type: 'policy', version: '0.9', review_date: day(300) });
  const audit = mk('audits', 'Internal audit 2026: access management', 'completed', { type: 'internal', auditor: 'Internal audit', start_date: day(-40), end_date: day(-38), scope: 'A.5.15 to A.5.18, A.8.2, A.8.5' });
  const fnd = mk('findings', 'Leavers not removed from two applications within 5 days', 'in_progress', { type: 'minor', description: 'Two of 25 sampled leavers kept access for more than 5 working days.', corrective_action: 'Connect both applications to the identity provider.', due_date: day(30) });
  const task = mk('tasks', 'Run quarterly restore test', 'open', { priority: 'high', due_date: day(7), description: 'Restore the ERP database to the test environment and document the result.' });
  mk('tasks', 'Update the asset inventory', 'in_progress', { priority: 'medium', due_date: day(-3) });
  const ctl = (id: string) => one<{ id: string }>("SELECT id FROM records WHERE module = 'controls' AND json_extract(data, '$.control_id') = ?", id)!.id;
  for (const [id, status] of [['A.5.1', 'implemented'], ['A.5.15', 'implemented'], ['A.5.19', 'in_progress'], ['A.8.13', 'in_progress'], ['A.8.7', 'implemented'], ['A.6.3', 'in_progress'], ['A.8.5', 'implemented'], ['A.5.24', 'implemented'], ['A.7.2', 'implemented'], ['A.8.30', 'not_applicable']] as const) {
    run("UPDATE records SET status = ?, owner_id = ? WHERE id = ?", status, o, ctl(id));
  }
  linkRecords(r1.id, erp.id, 'affects', systemActor);
  linkRecords(ctl('A.8.13'), r1.id, 'mitigates', systemActor);
  linkRecords(ctl('A.8.7'), r1.id, 'mitigates', systemActor);
  linkRecords(r2.id, hr.id, 'affects', systemActor);
  linkRecords(r3.id, sup.id, 'related', systemActor);
  linkRecords(erp.id, sup.id, 'provided_by', systemActor);
  linkRecords(fnd.id, audit.id, 'related', systemActor);
  linkRecords(task.id, r1.id, 'related', systemActor);
  linkRecords(pol.id, ctl('A.5.1'), 'evidence_for', systemActor);
  linkRecords(inc.id, ctl('A.6.3'), 'related', systemActor);
}
