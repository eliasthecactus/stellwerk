import { one, parse, run, tx } from './db.js';
import { now, uuid } from './crypto.js';
import { modules } from './modules.js';
import { config } from './config.js';
import { systemActor, type Actor } from './http.js';
import { createRecord, linkRecords, updateRecord } from './services/records.js';
import { expireEvidence, recordEvidence } from './services/assurance.js';
import { seedReportTypes } from './services/reports.js';
import { applySuggestions, assessRequirement, getFramework, seedFrameworks, updateFramework } from './services/frameworks.js';
import { PRESETS, createKpi, runKpi } from './services/kpis.js';
import { createCampaign } from './services/acknowledgements.js';
import { cleanDefinition } from './services/workflows.js';
import { cleanFormFields } from './services/forms.js';
import { recordDecision } from './services/decisions.js';

const seeded = (key: string) => !!one('SELECT 1 FROM settings WHERE key = ?', `seeded.${key}`);
const markSeeded = (key: string) => run('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', `seeded.${key}`, JSON.stringify(now()));

const all = (suffixes: string[]) => modules.flatMap((m) => suffixes.map((s) => `${m.key}.${s}`));

// Rights that came with evidence, frameworks, KPIs and acknowledgements. Installations from before get them added once.
const NEW_PERMS: Record<string, string[]> = {
  'ISMS Manager': ['evidence.*', 'frameworks.*', 'kpis.*', 'acknowledgements.*', 'reports.*'],
  Contributor: ['evidence.read', 'evidence.create', 'evidence.update', 'frameworks.read', 'kpis.read', 'acknowledgements.read', 'reports.read'],
  Auditor: ['evidence.read', 'frameworks.read', 'kpis.read', 'acknowledgements.read', 'reports.read'],
};

const ROLES: [string, string, string[]][] = [
  ['Administrator', 'Full access, including users and settings.', ['*']],
  ['ISMS Manager', 'Runs the ISMS: all registers, forms, workflows and the audit log.', [...modules.map((m) => `${m.key}.*`), 'forms.manage', 'forms.read', 'workflows.manage', 'workflows.read', 'audit.read', ...NEW_PERMS['ISMS Manager']]],
  ['Contributor', 'Maintains records in all registers, without deleting.', [...all(['read', 'create', 'update']), 'forms.read', 'workflows.read', ...NEW_PERMS.Contributor]],
  ['Auditor', 'Read-only access to everything, including the audit log.', [...all(['read']), 'forms.read', 'workflows.read', 'audit.read', ...NEW_PERMS.Auditor]],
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
  if (!seeded('rights-0.3')) {
    tx(() => {
      for (const [name, perms] of Object.entries(NEW_PERMS)) {
        const role = one<{ id: string; permissions: string }>('SELECT id, permissions FROM roles WHERE name = ? AND builtin = 1', name);
        if (role) run('UPDATE roles SET permissions = ? WHERE id = ?', JSON.stringify([...new Set([...parse<string[]>(role.permissions, []), ...perms])]), role.id);
      }
      markSeeded('rights-0.3');
    });
  }
  if (!seeded('rights-0.4')) {
    tx(() => {
      for (const [name, perms] of Object.entries(NEW_PERMS)) {
        const role = one<{ id: string; permissions: string }>('SELECT id, permissions FROM roles WHERE name = ? AND builtin = 1', name);
        if (role) run('UPDATE roles SET permissions = ? WHERE id = ?', JSON.stringify([...new Set([...parse<string[]>(role.permissions, []), ...perms.filter((p) => p.startsWith('reports.'))])]), role.id);
      }
      markSeeded('rights-0.4');
    });
  }
  // Registers that came with 0.21: the built-in roles of installations from before get the same rights a new one has.
  if (!seeded('rights-0.21')) {
    tx(() => {
      const added = ['objectives', 'bia', 'corrective_actions', 'audit_programme'];
      const rights: Record<string, string[]> = { 'ISMS Manager': ['*'], Contributor: ['read', 'create', 'update'], Auditor: ['read'] };
      for (const [name, suffixes] of Object.entries(rights)) {
        const role = one<{ id: string; permissions: string }>('SELECT id, permissions FROM roles WHERE name = ? AND builtin = 1', name);
        if (role) run('UPDATE roles SET permissions = ? WHERE id = ?', JSON.stringify([...new Set([...parse<string[]>(role.permissions, []), ...added.flatMap((m) => suffixes.map((s) => `${m}.${s}`))])]), role.id);
      }
      markSeeded('rights-0.21');
    });
  }
  // Registers that came with 0.27 (exceptions, context and scope): the same rights for the built-in roles of older installations.
  if (!seeded('rights-0.27')) {
    tx(() => {
      const added = ['exceptions', 'context_issues', 'interested_parties', 'obligations'];
      const rights: Record<string, string[]> = { 'ISMS Manager': ['*'], Contributor: ['read', 'create', 'update'], Auditor: ['read'] };
      for (const [name, suffixes] of Object.entries(rights)) {
        const role = one<{ id: string; permissions: string }>('SELECT id, permissions FROM roles WHERE name = ? AND builtin = 1', name);
        if (role) run('UPDATE roles SET permissions = ? WHERE id = ?', JSON.stringify([...new Set([...parse<string[]>(role.permissions, []), ...added.flatMap((m) => suffixes.map((s) => `${m}.${s}`))])]), role.id);
      }
      markSeeded('rights-0.27');
    });
  }
  tx(() => seedFrameworks(ANNEX_A));
  tx(() => seedReportTypes());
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
  seedDemoAssurance(o, ctl, pol.id);
  seedDemoContext(o, ctl, { risk: r1.id, supplier: sup.id, policy: pol.id });
}

/** Demo content for the context of the organisation and for exceptions. */
function seedDemoContext(o: string, ctl: (id: string) => string, ids: { risk: string; supplier: string; policy: string }): void {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const mk = (module: string, title: string, status: string, data: object) => createRecord(module, { title, status, owner_id: o, data }, systemActor, { depth: 99 });
  mk('policies', 'Scope of the ISMS', 'approved', { doc_type: 'scope', version: '1.0', approved_on: day(-60), review_date: day(300), summary: 'Which sites, services and systems the ISMS covers, and what it leaves out.',
    content: '## In scope\n\nHead office and warehouse, the ERP system, the customer portal and all employees.\n\n## Out of scope\n\nThe holiday home of the foundation: run separately, no shared systems.\n\n## Interfaces\n\nERP hosting by Nordlicht Cloud AG; payroll by an external provider.' });
  const skills = mk('context_issues', 'Shortage of skilled IT staff', 'active', { kind: 'external', category: 'people', relevance: 'high', effect: 'Few people can run and secure the systems; knowledge sits with single persons.', response: 'Documented operations, a managed service for monitoring.', review_date: day(180) });
  mk('context_issues', 'Move of the ERP to a cloud provider', 'monitoring', { kind: 'internal', category: 'technological', relevance: 'medium', effect: 'Security now depends on a supplier.', response: 'Supplier assessment, exit plan.', review_date: day(120) });
  mk('context_issues', 'Data Protection Act in force since 01.09.2023', 'active', { kind: 'external', category: 'legal', relevance: 'high', effect: 'New duties: register of processing activities, breach reporting.', response: 'DSG framework rated, obligations recorded.' });
  linkRecords(skills.id, ids.risk, 'affects', systemActor);
  mk('interested_parties', 'Customers', 'active', { kind: 'customer', needs: 'Their data is kept confidential and the portal is available.', addressed: 'fully', how_addressed: 'Access control, backups, the customer contract annex.', influence: 4, interest: 5 });
  mk('interested_parties', 'Employees', 'active', { kind: 'employee', needs: 'Clear rules, their personal data protected.', addressed: 'partly', how_addressed: 'Acceptable use policy in draft.', influence: 3, interest: 4 });
  mk('interested_parties', 'Cyber insurer', 'active', { kind: 'insurer', needs: 'MFA, offline backups and an incident response plan as conditions of the policy.', addressed: 'partly', how_addressed: 'MFA gap on one legacy system, see the exception.', influence: 4, interest: 3 });
  const dsg = mk('obligations', 'Federal Act on Data Protection (DSG)', 'applicable', { kind: 'law', jurisdiction: 'CH', reference: 'SR 235.1', framework_key: 'revdsg', compliance: 'partly', last_assessed: day(-30), review_date: day(335),
    summary: 'Processing of personal data: principles, information duties, rights of data subjects, register of processing activities, breach reporting.', applicability_reason: 'We process personal data of customers and employees.' });
  linkRecords(dsg.id, ctl('A.5.34'), 'related', systemActor);
  mk('obligations', 'Customer contract: security annex', 'applicable', { kind: 'contract', jurisdiction: 'CH', reference: 'Framework agreement 2025', compliance: 'not_assessed', summary: 'Report security incidents within 24 hours; yearly penetration test of the portal.' });
  const mfa = mk('exceptions', 'Legacy production scanner without MFA', 'requested', { description: 'The scanner software in the warehouse cannot use MFA (control A.8.5).', reason: 'The vendor ended support; the replacement is ordered for next quarter.',
    scope: 'Warehouse scanner station', compensating: 'Separate network segment, account only valid on that station, weekly log review.', requested_by: 'Warehouse lead', risk_level: 'medium', valid_from: day(-30), valid_until: day(60) });
  linkRecords(mfa.id, ctl('A.8.5'), 'exempts', systemActor);
  updateRecord(mfa.id, { status: 'approved' }, systemActor, { depth: 99, decided: true });
  recordDecision({ kind: 'exception.approved', recordId: mfa.id, outcome: 'approved', reason: 'Compensating measures are adequate until the replacement.', validUntil: day(60),
    statement: { record: mfa.id, ref: mfa.ref, title: mfa.title, valid_until: day(60), exempts: [{ control: 'A.8.5' }] }, by: { id: o, name: 'Demo' } });
  const iso = mk('exceptions', 'Supplier without ISO 27001 certificate', 'requested', { description: 'Papierwerk Entsorgung GmbH has no ISO 27001 certificate, as the supplier policy asks for.', reason: 'Only local provider for certified document destruction.',
    compensating: 'Destruction certificate per collection, yearly site visit.', requested_by: 'Facility management', risk_level: 'low', valid_until: day(365) });
  linkRecords(iso.id, ids.policy, 'exempts', systemActor);
}

/** Demo content for control testing, the IKT-Minimalstandard, KPIs and acknowledgements. */
function seedDemoAssurance(o: string, ctl: (id: string) => string, policyId: string): void {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const admin: Actor = { id: o, label: 'Demo' };
  const plan = (id: string, frequency: string, procedure: string) => updateRecord(ctl(id), { data: { test_frequency: frequency, test_procedure: procedure } }, systemActor, { depth: 99 });
  plan('A.8.13', 'quarterly', 'Restore one production database to the test environment and compare row counts.');
  plan('A.5.15', 'semiannual', 'Sample 25 accounts and compare their rights with the approved role.');
  plan('A.8.7', 'quarterly', 'Export the endpoint protection report and check coverage and signature age.');
  plan('A.8.5', 'annual', 'Check that MFA is enforced for all users in the identity provider.');
  plan('A.7.2', 'annual', 'Walk through the entrances and test badge readers.');
  recordEvidence(ctl('A.8.13'), { result: 'pass', method: 'test', collected_on: day(-20), description: 'ERP database restored in 42 minutes, row counts identical.' }, admin);
  recordEvidence(ctl('A.5.15'), { result: 'partial', method: 'sample', collected_on: day(-70), description: '25 accounts sampled, 2 with rights beyond their role. Both corrected.' }, admin);
  recordEvidence(ctl('A.8.7'), { result: 'pass', method: 'report', collected_on: day(-130), valid_until: day(-40), description: 'Coverage 99.2 %, no signature older than 3 days.' }, admin);
  recordEvidence(ctl('A.7.2'), { result: 'fail', method: 'inspection', collected_on: day(-10), description: 'Side entrance reader accepted a revoked badge.' }, admin);
  expireEvidence();
  const ikt = getFramework('ikt-minimalstandard');
  applySuggestions(ikt.id, systemActor);
  updateFramework(ikt.id, { defaultTarget: 3 }, systemActor);
  // A plausible first self-assessment: identification and protection further along than detection and recovery.
  const base: Record<string, number[]> = { ID: [3, 2, 3, 2, 3, 2], PR: [3, 3, 2, 3, 2, 3, 2], DE: [2, 1, 2, 2, 1], RS: [2, 2, 1, 2, 3], RC: [1, 2, 1] };
  ikt.requirements.forEach((r, i) => {
    const levels = base[r.code.slice(0, 2)];
    if (r.code === 'RC.CO-2') return assessRequirement(ikt.id, r.id, { applicable: false, note: 'Covered by corporate communications, outside the scope of the ISMS.' }, systemActor);
    if (r.code.startsWith('RC.IM')) return undefined;
    return assessRequirement(ikt.id, r.id, { maturity: levels[i % levels.length] }, systemActor);
  });
  run("INSERT INTO framework_snapshots (id, framework_id, taken_at, label, average, target, data, created_by) VALUES (?,?,?,?,?,?,?,?)", uuid(), ikt.id, new Date(Date.now() - 365 * 86_400_000).toISOString(), 'Self-assessment last year', 1.74, 3,
    JSON.stringify({ groups: { ID: { average: 2.1, target: 3 }, PR: { average: 2.0, target: 3 }, DE: { average: 1.3, target: 3 }, RS: { average: 1.5, target: 3 }, RC: { average: 1.0, target: 3 } }, requirements: {} }), 'Demo');
  const kpi = (preset: string, values: number[], extra: object = {}) => {
    const p = PRESETS.find((x) => x.key === preset)!;
    const k = createKpi({ name: p.name.en, description: p.description.en, unit: p.unit, direction: p.direction, target: p.target, definition: { type: 'manual' }, pinned: true, owner_id: o, ...extra }, systemActor);
    values.forEach((v, i) => run('INSERT INTO kpi_values (id, kpi_id, ts, value, note, source, created_at) VALUES (?,?,?,?,?,?,?)', uuid(), k.id, new Date(Date.now() - (values.length - 1 - i) * 30 * 86_400_000).toISOString(), v, '', 'manual', now()));
  };
  kpi('m365_mfa', [81, 84, 88, 91, 93, 96, 97], { warn: 95 });
  kpi('intune_encrypted', [88, 90, 91, 95, 97, 98, 99], { warn: 95 });
  kpi('m365_admins_no_mfa', [4, 3, 3, 1, 1, 0, 0]);
  const live = PRESETS.find((x) => x.key === 'controls_proven')!;
  const k = createKpi({ name: live.name.en, description: live.description.en, unit: '%', decimals: 1, direction: 'up', target: 90, warn: 50, frequency: 'daily', definition: live.definition, pinned: true, owner_id: o }, systemActor);
  void runKpi(k.id);
  const staff = uuid();
  run('INSERT INTO groups (id, name, description, created_at, updated_at) VALUES (?,?,?,?,?)', staff, 'All staff', 'Everyone with an account.', now(), now());
  run('INSERT INTO group_members (group_id, user_id) VALUES (?,?)', staff, o);
  createCampaign({ policyId, groups: [staff], externals: [{ name: 'Mara Keller', email: 'security@nordlicht.example' }, { name: 'Jonas Frei', email: 'jonas.frei@papierwerk.example' }], dueDate: day(21), message: 'Please read the updated policy. It applies to everyone who works with our information.' }, admin);
}
