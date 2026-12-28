import { all as rowsOf, one, parse, run, tx } from './db.js';
import { BSI_THREATS, WEAKNESSES } from './threats.js';
import { getSettings } from './services/settings.js';
import { now, uuid } from './crypto.js';
import { modules } from './modules.js';
import { config } from './config.js';
import { systemActor, type Actor } from './http.js';
import { audit } from './services/audit.js';
import { createRecord, getRecord, linkRecords, updateRecord } from './services/records.js';
import type { AuthUser } from './http.js';
import { sealSignOff } from './services/privacy.js';
import { expireEvidence, recordEvidence } from './services/assurance.js';
import { seedReportTypes } from './services/reports.js';
import {
  applySuggestions,
  assessRequirement,
  getFramework,
  seedFrameworks,
  updateFramework,
} from './services/frameworks.js';
import { PRESETS, createKpi, runKpi } from './services/kpis.js';
import { createCampaign } from './services/acknowledgements.js';
import { cleanDefinition, type Definition } from './services/workflows.js';
import { cleanFormFields } from './services/forms.js';
import { recordDecision } from './services/decisions.js';
import { migrateDocuments, seedPublish } from './services/documents.js';
import { exerciseEvidence } from './services/continuity.js';
import { closeCampaign, createCampaign as createTrainingCampaign, sendCampaign } from './services/campaigns.js';
import { importPhishing, recordCompletions } from './services/training.js';
import { decide, loadCsvAccounts, refreshAccessFields } from './services/accessReviews.js';
import { addFinding, refreshVulnerabilities } from './services/vulnerabilities.js';

const seeded = (key: string) => !!one('SELECT 1 FROM settings WHERE key = ?', `seeded.${key}`);
const markSeeded = (key: string) =>
  run('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', `seeded.${key}`, JSON.stringify(now()));

const all = (suffixes: string[]) => modules.flatMap((m) => suffixes.map((s) => `${m.key}.${s}`));

// Rights that came with evidence, frameworks, KPIs and acknowledgements. Installations from before get them added once.
const NEW_PERMS: Record<string, string[]> = {
  'ISMS Manager': ['evidence.*', 'frameworks.*', 'kpis.*', 'acknowledgements.*', 'reports.*'],
  Contributor: [
    'evidence.read',
    'evidence.create',
    'evidence.update',
    'frameworks.read',
    'kpis.read',
    'acknowledgements.read',
    'reports.read',
  ],
  Auditor: ['evidence.read', 'frameworks.read', 'kpis.read', 'acknowledgements.read', 'reports.read'],
};

const ROLES: [string, string, string[]][] = [
  ['Administrator', 'Full access, including users and settings.', ['*']],
  [
    'ISMS Manager',
    'Runs the ISMS: all registers, forms, workflows and the audit log.',
    [
      ...modules.map((m) => `${m.key}.*`),
      'forms.manage',
      'forms.read',
      'workflows.manage',
      'workflows.read',
      'audit.read',
      ...NEW_PERMS['ISMS Manager'],
    ],
  ],
  [
    'Contributor',
    'Maintains records in all registers, without deleting.',
    [...all(['read', 'create', 'update']), 'forms.read', 'workflows.read', ...NEW_PERMS.Contributor],
  ],
  [
    'Auditor',
    'Read-only access to everything, including the audit log.',
    [...all(['read']), 'forms.read', 'workflows.read', 'audit.read', ...NEW_PERMS.Auditor],
  ],
  [
    'Employee',
    'Reports incidents and accidents, reads policies and works on assigned tasks.',
    ['incidents.create', 'policies.read', 'tasks.read', 'tasks.update'],
  ],
];

// ISO/IEC 27001:2022 Annex A: control numbers and titles.
const ANNEX_A: Record<string, string[]> = {
  organizational: [
    'Policies for information security',
    'Information security roles and responsibilities',
    'Segregation of duties',
    'Management responsibilities',
    'Contact with authorities',
    'Contact with special interest groups',
    'Threat intelligence',
    'Information security in project management',
    'Inventory of information and other associated assets',
    'Acceptable use of information and other associated assets',
    'Return of assets',
    'Classification of information',
    'Labelling of information',
    'Information transfer',
    'Access control',
    'Identity management',
    'Authentication information',
    'Access rights',
    'Information security in supplier relationships',
    'Addressing information security within supplier agreements',
    'Managing information security in the ICT supply chain',
    'Monitoring, review and change management of supplier services',
    'Information security for use of cloud services',
    'Information security incident management planning and preparation',
    'Assessment and decision on information security events',
    'Response to information security incidents',
    'Learning from information security incidents',
    'Collection of evidence',
    'Information security during disruption',
    'ICT readiness for business continuity',
    'Legal, statutory, regulatory and contractual requirements',
    'Intellectual property rights',
    'Protection of records',
    'Privacy and protection of PII',
    'Independent review of information security',
    'Compliance with policies, rules and standards for information security',
    'Documented operating procedures',
  ],
  people: [
    'Screening',
    'Terms and conditions of employment',
    'Information security awareness, education and training',
    'Disciplinary process',
    'Responsibilities after termination or change of employment',
    'Confidentiality or non-disclosure agreements',
    'Remote working',
    'Information security event reporting',
  ],
  physical: [
    'Physical security perimeters',
    'Physical entry',
    'Securing offices, rooms and facilities',
    'Physical security monitoring',
    'Protecting against physical and environmental threats',
    'Working in secure areas',
    'Clear desk and clear screen',
    'Equipment siting and protection',
    'Security of assets off-premises',
    'Storage media',
    'Supporting utilities',
    'Cabling security',
    'Equipment maintenance',
    'Secure disposal or re-use of equipment',
  ],
  technological: [
    'User endpoint devices',
    'Privileged access rights',
    'Information access restriction',
    'Access to source code',
    'Secure authentication',
    'Capacity management',
    'Protection against malware',
    'Management of technical vulnerabilities',
    'Configuration management',
    'Information deletion',
    'Data masking',
    'Data leakage prevention',
    'Information backup',
    'Redundancy of information processing facilities',
    'Logging',
    'Monitoring activities',
    'Clock synchronization',
    'Use of privileged utility programs',
    'Installation of software on operational systems',
    'Networks security',
    'Security of network services',
    'Segregation of networks',
    'Web filtering',
    'Use of cryptography',
    'Secure development life cycle',
    'Application security requirements',
    'Secure system architecture and engineering principles',
    'Secure coding',
    'Security testing in development and acceptance',
    'Outsourced development',
    'Separation of development, test and production environments',
    'Change management',
    'Test information',
    'Protection of information systems during audit testing',
  ],
};

const SUPPLIER_FORM = [
  { type: 'section', label: 'Organisation' },
  { key: 'company', type: 'text', label: 'Legal name of your company', required: true },
  { key: 'security_contact', type: 'email', label: 'Email of your security contact', required: true },
  {
    key: 'certifications',
    type: 'checkbox',
    label: 'Which certifications or attestations do you hold?',
    options: ['ISO/IEC 27001', 'SOC 2 Type II', 'ISAE 3402', 'TISAX', 'None'],
  },
  { type: 'section', label: 'Security practices' },
  {
    key: 'policy',
    type: 'yesno',
    label: 'Do you maintain a documented information security policy approved by management?',
    required: true,
  },
  {
    key: 'awareness',
    type: 'yesno',
    label: 'Do all employees complete security awareness training at least once a year?',
    required: true,
  },
  {
    key: 'mfa',
    type: 'yesno',
    label: 'Is multi-factor authentication enforced for remote and administrative access?',
    required: true,
  },
  {
    key: 'encryption',
    type: 'radio',
    label: 'How is our data protected at rest?',
    options: [
      'Encrypted with keys you manage',
      'Encrypted with keys of a cloud provider',
      'Not encrypted',
      'Not applicable',
    ],
    required: true,
  },
  {
    key: 'subprocessors',
    type: 'textarea',
    label: 'Which subcontractors have access to our data, and where are they located?',
  },
  { key: 'data_location', type: 'text', label: 'In which countries is our data stored and processed?', required: true },
  { type: 'section', label: 'Incidents and continuity' },
  {
    key: 'incident_notice',
    type: 'select',
    label: 'Within what time do you notify customers of a security incident affecting their data?',
    options: ['24 hours', '48 hours', '72 hours', 'Longer or not defined'],
    required: true,
  },
  {
    key: 'recent_incidents',
    type: 'textarea',
    label: 'Describe security incidents of the past 24 months that affected customer data, or write "none".',
    required: true,
  },
  {
    key: 'bcm_tested',
    type: 'yesno',
    label: 'Are backup restore and business continuity plans tested at least once a year?',
    required: true,
  },
  {
    type: 'info',
    label:
      'By signing, you confirm that the answers are complete and correct, and that you will inform us of material changes.',
  },
];

export function seed(): void {
  if (!seeded('roles')) {
    tx(() => {
      for (const [name, description, permissions] of ROLES) {
        run(
          'INSERT OR IGNORE INTO roles (id, name, description, permissions, builtin) VALUES (?,?,?,?,1)',
          uuid(),
          name,
          description,
          JSON.stringify(permissions),
        );
      }
      markSeeded('roles');
    });
  }
  if (!seeded('iso27001')) {
    tx(() => {
      const sections: [string, string][] = [
        ['organizational', '5'],
        ['people', '6'],
        ['physical', '7'],
        ['technological', '8'],
      ];
      for (const [theme, clause] of sections) {
        ANNEX_A[theme].forEach((title, i) => {
          const id = `A.${clause}.${i + 1}`;
          const recId = uuid();
          run(
            'INSERT INTO counters (module, value) VALUES (?, 1) ON CONFLICT(module) DO UPDATE SET value = value + 1',
            'controls',
          );
          const n = one<{ value: number }>("SELECT value FROM counters WHERE module = 'controls'")!.value;
          run(
            'INSERT INTO records (id, module, ref, title, status, data, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
            recId,
            'controls',
            `CTL-${String(n).padStart(4, '0')}`,
            `${id} ${title}`,
            'not_started',
            JSON.stringify({ control_id: id, framework: 'ISO/IEC 27001:2022', theme, applicable: true }),
            now(),
            now(),
          );
        });
      }
      markSeeded('iso27001');
    });
  }
  if (!seeded('rights-0.3')) {
    tx(() => {
      for (const [name, perms] of Object.entries(NEW_PERMS)) {
        const role = one<{ id: string; permissions: string }>(
          'SELECT id, permissions FROM roles WHERE name = ? AND builtin = 1',
          name,
        );
        if (role)
          run(
            'UPDATE roles SET permissions = ? WHERE id = ?',
            JSON.stringify([...new Set([...parse<string[]>(role.permissions, []), ...perms])]),
            role.id,
          );
      }
      markSeeded('rights-0.3');
    });
  }
  if (!seeded('rights-0.4')) {
    tx(() => {
      for (const [name, perms] of Object.entries(NEW_PERMS)) {
        const role = one<{ id: string; permissions: string }>(
          'SELECT id, permissions FROM roles WHERE name = ? AND builtin = 1',
          name,
        );
        if (role)
          run(
            'UPDATE roles SET permissions = ? WHERE id = ?',
            JSON.stringify([
              ...new Set([...parse<string[]>(role.permissions, []), ...perms.filter((p) => p.startsWith('reports.'))]),
            ]),
            role.id,
          );
      }
      markSeeded('rights-0.4');
    });
  }
  // Registers that came with 0.21: the built-in roles of installations from before get the same rights a new one has.
  if (!seeded('rights-0.21')) {
    tx(() => {
      const added = ['objectives', 'bia', 'corrective_actions', 'audit_programme'];
      const rights: Record<string, string[]> = {
        'ISMS Manager': ['*'],
        Contributor: ['read', 'create', 'update'],
        Auditor: ['read'],
      };
      for (const [name, suffixes] of Object.entries(rights)) {
        const role = one<{ id: string; permissions: string }>(
          'SELECT id, permissions FROM roles WHERE name = ? AND builtin = 1',
          name,
        );
        if (role)
          run(
            'UPDATE roles SET permissions = ? WHERE id = ?',
            JSON.stringify([
              ...new Set([
                ...parse<string[]>(role.permissions, []),
                ...added.flatMap((m) => suffixes.map((s) => `${m}.${s}`)),
              ]),
            ]),
            role.id,
          );
      }
      markSeeded('rights-0.21');
    });
  }
  // Registers that came with 0.27 (exceptions, context and scope): the same rights for the built-in roles of older installations.
  // Document control (0.28): approved policies get a version in force and a decision that says they were migrated.
  if (!seeded('documents-0.28')) {
    tx(() => {
      migrateDocuments();
      // The built-in workflow that approved a policy by setting its status is replaced by document reviews and approval.
      for (const w of rowsOf<{ id: string; name: string; definition: string }>(
        'SELECT id, name, definition FROM workflows WHERE enabled = 1',
      )) {
        const def = parse<Partial<Definition>>(w.definition, {});
        if (
          def?.trigger?.module !== 'policies' ||
          !(def.steps ?? []).some((st) => st.type === 'set_field' && st.field === 'status' && st.value === 'approved')
        )
          continue;
        run('UPDATE workflows SET enabled = 0, updated_at = ? WHERE id = ?', now(), w.id);
        audit({
          actor: systemActor,
          action: 'workflow.disabled',
          entityType: 'workflow',
          entityId: w.id,
          summary: `${w.name}: switched off, policies are now approved through document control`,
        });
      }
      markSeeded('documents-0.28');
    });
  }
  if (!seeded('rights-0.27')) {
    tx(() => {
      const added = ['exceptions', 'context_issues', 'interested_parties', 'obligations'];
      const rights: Record<string, string[]> = {
        'ISMS Manager': ['*'],
        Contributor: ['read', 'create', 'update'],
        Auditor: ['read'],
      };
      for (const [name, suffixes] of Object.entries(rights)) {
        const role = one<{ id: string; permissions: string }>(
          'SELECT id, permissions FROM roles WHERE name = ? AND builtin = 1',
          name,
        );
        if (role)
          run(
            'UPDATE roles SET permissions = ? WHERE id = ?',
            JSON.stringify([
              ...new Set([
                ...parse<string[]>(role.permissions, []),
                ...added.flatMap((m) => suffixes.map((s) => `${m}.${s}`)),
              ]),
            ]),
            role.id,
          );
      }
      markSeeded('rights-0.27');
    });
  }
  // Data protection (0.30): the built-in roles of older installations get the rights a new one has.
  // Business continuity (0.31): the same for plans and exercises; approving plans is part of bc_plans.* (ISMS Manager).
  // Training and access reviews (0.32): the register of trainings and the campaigns.
  // Vulnerability management (0.33): the register of vulnerabilities, as for any built-in register.
  if (!seeded('vulnerabilities-0.33')) {
    tx(() => {
      const rights: Record<string, string[]> = {
        'ISMS Manager': ['*'],
        Contributor: ['read', 'create', 'update'],
        Auditor: ['read'],
      };
      for (const [name, suffixes] of Object.entries(rights)) {
        const role = one<{ id: string; permissions: string }>(
          'SELECT id, permissions FROM roles WHERE name = ? AND builtin = 1',
          name,
        );
        if (role)
          run(
            'UPDATE roles SET permissions = ? WHERE id = ?',
            JSON.stringify([
              ...new Set([...parse<string[]>(role.permissions, []), ...suffixes.map((x) => `vulnerabilities.${x}`)]),
            ]),
            role.id,
          );
      }
      markSeeded('vulnerabilities-0.33');
    });
  }
  if (!seeded('campaigns-0.32')) {
    tx(() => {
      const rights: Record<string, string[]> = {
        'ISMS Manager': ['trainings.*', 'campaigns.read', 'campaigns.manage'],
        Contributor: ['trainings.read', 'trainings.create', 'trainings.update', 'campaigns.read'],
        Auditor: ['trainings.read', 'campaigns.read'],
      };
      for (const [name, perms] of Object.entries(rights)) {
        const role = one<{ id: string; permissions: string }>(
          'SELECT id, permissions FROM roles WHERE name = ? AND builtin = 1',
          name,
        );
        if (role)
          run(
            'UPDATE roles SET permissions = ? WHERE id = ?',
            JSON.stringify([...new Set([...parse<string[]>(role.permissions, []), ...perms])]),
            role.id,
          );
      }
      markSeeded('campaigns-0.32');
    });
  }
  if (!seeded('continuity-0.31')) {
    tx(() => {
      const rights: Record<string, string[]> = {
        'ISMS Manager': ['*'],
        Contributor: ['read', 'create', 'update'],
        Auditor: ['read'],
      };
      for (const [name, suffixes] of Object.entries(rights)) {
        const role = one<{ id: string; permissions: string }>(
          'SELECT id, permissions FROM roles WHERE name = ? AND builtin = 1',
          name,
        );
        if (role)
          run(
            'UPDATE roles SET permissions = ? WHERE id = ?',
            JSON.stringify([
              ...new Set([
                ...parse<string[]>(role.permissions, []),
                ...['bc_plans', 'bc_exercises'].flatMap((m) => suffixes.map((x) => `${m}.${x}`)),
              ]),
            ]),
            role.id,
          );
      }
      markSeeded('continuity-0.31');
    });
  }
  if (!seeded('privacy-0.30')) {
    tx(() => {
      const rights: Record<string, string[]> = {
        'ISMS Manager': ['*'],
        Contributor: ['read', 'create', 'update'],
        Auditor: ['read'],
      };
      for (const [name, suffixes] of Object.entries(rights)) {
        const role = one<{ id: string; permissions: string }>(
          'SELECT id, permissions FROM roles WHERE name = ? AND builtin = 1',
          name,
        );
        if (role)
          run(
            'UPDATE roles SET permissions = ? WHERE id = ?',
            JSON.stringify([
              ...new Set([
                ...parse<string[]>(role.permissions, []),
                ...['processing_activities', 'dpias'].flatMap((m) => suffixes.map((x) => `${m}.${x}`)),
              ]),
            ]),
            role.id,
          );
      }
      markSeeded('privacy-0.30');
    });
  }
  if (!seeded('threats-0.29')) {
    // Reference data, not demo: every installation gets the catalogue, and it can be extended or retired like any register.
    tx(() => {
      const put = (
        kind: string,
        source: string,
        [code, en, de, descEn, descDe, goals, controls]: (typeof BSI_THREATS)[number],
      ) => {
        run(
          'INSERT INTO counters (module, value) VALUES (?, 1) ON CONFLICT(module) DO UPDATE SET value = value + 1',
          'threats',
        );
        const n = one<{ value: number }>("SELECT value FROM counters WHERE module = 'threats'")!.value;
        const de_ = getSettings().general.locale === 'de';
        run(
          'INSERT INTO records (id, module, ref, title, status, data, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
          uuid(),
          'threats',
          `THR-${String(n).padStart(4, '0')}`,
          de_ ? de : en,
          'active',
          JSON.stringify({
            kind,
            code,
            source,
            description: de_ ? descDe : descEn,
            affects_c: goals.includes('c'),
            affects_i: goals.includes('i'),
            affects_a: goals.includes('a'),
            typical_controls: controls,
          }),
          now(),
          now(),
        );
      };
      for (const e of BSI_THREATS) put('threat', 'bsi', e);
      for (const e of WEAKNESSES) put('weakness', 'own', e);
      const rights: Record<string, string[]> = {
        'ISMS Manager': ['*'],
        Contributor: ['read', 'create', 'update'],
        Auditor: ['read'],
      };
      for (const [name, suffixes] of Object.entries(rights)) {
        const role = one<{ id: string; permissions: string }>(
          'SELECT id, permissions FROM roles WHERE name = ? AND builtin = 1',
          name,
        );
        if (role)
          run(
            'UPDATE roles SET permissions = ? WHERE id = ?',
            JSON.stringify([
              ...new Set([...parse<string[]>(role.permissions, []), ...suffixes.map((x) => `threats.${x}`)]),
            ]),
            role.id,
          );
      }
      markSeeded('threats-0.29');
    });
  }
  // The AI chat became a permission of its own. Until then everybody had the chat, so every role there is gets the
  // permission once and nobody loses it by the update. A role created later has it only when it is ticked.
  if (!seeded('ai-chat')) {
    tx(() => {
      for (const role of rowsOf<{ id: string; permissions: string }>('SELECT id, permissions FROM roles')) {
        const perms = parse<string[]>(role.permissions, []);
        if (!perms.includes('*') && !perms.includes('ai.*') && !perms.includes('ai.chat'))
          run('UPDATE roles SET permissions = ? WHERE id = ?', JSON.stringify([...perms, 'ai.chat']), role.id);
      }
      markSeeded('ai-chat');
    });
  }
  // Access reviews got permissions of their own. Until then campaigns.read and campaigns.manage covered them, so every
  // role that holds one of these gets its counterpart once and nobody loses access reviews by the update.
  if (!seeded('access-review-rights')) {
    tx(() => {
      const twin: Record<string, string> = {
        'campaigns.read': 'access_reviews.read',
        'campaigns.manage': 'access_reviews.manage',
        'campaigns.*': 'access_reviews.*',
      };
      for (const role of rowsOf<{ id: string; permissions: string }>('SELECT id, permissions FROM roles')) {
        const perms = parse<string[]>(role.permissions, []);
        const added = perms.filter((p) => twin[p] && !perms.includes(twin[p])).map((p) => twin[p]);
        if (added.length)
          run('UPDATE roles SET permissions = ? WHERE id = ?', JSON.stringify([...perms, ...added]), role.id);
      }
      markSeeded('access-review-rights');
    });
  }
  tx(() => seedFrameworks(ANNEX_A));
  tx(() => seedReportTypes());
  if (!seeded('starter')) {
    tx(() => {
      const formId = uuid();
      run(
        'INSERT INTO forms (id, name, description, intro, fields, require_signature, active, created_at, updated_at) VALUES (?,?,?,?,?,1,1,?,?)',
        formId,
        'Supplier security questionnaire',
        'Baseline security assessment for suppliers that handle our information.',
        'Thank you for taking the time. Your answers help us meet our duty of care for the information we share with you. You can save a draft and come back later with the same link.',
        JSON.stringify(cleanFormFields(SUPPLIER_FORM)),
        now(),
        now(),
      );
      const workflows: [string, string, boolean, Definition][] = [
        [
          'Escalate serious incidents',
          'Creates a triage task when a high or critical incident or accident is reported.',
          true,
          {
            trigger: { type: 'record.created', module: 'incidents' },
            conditions: [
              { field: 'severity', op: 'ne', value: 'low' },
              { field: 'severity', op: 'ne', value: 'medium' },
            ],
            steps: [
              {
                type: 'create_task',
                title: 'Triage {{record.ref}}: {{record.title}}',
                description: 'Assess scope and impact, assign an owner and decide on containment.',
                assignee: 'owner',
                dueInDays: 1,
                priority: 'critical',
              },
              {
                type: 'add_comment',
                body: 'Escalation started automatically because of severity {{record.data.severity}}.',
              },
            ],
          },
        ],
        [
          'Risk review reminder',
          'Creates a task for the owner two weeks before a risk is due for review.',
          true,
          {
            trigger: { type: 'date_reached', module: 'risks', field: 'review_date', daysBefore: 14 },
            conditions: [],
            steps: [
              {
                type: 'create_task',
                title: 'Review risk {{record.ref}}: {{record.title}}',
                description: 'The risk is due for review on {{record.data.review_date}}.',
                assignee: 'owner',
                dueInDays: 14,
                priority: 'medium',
              },
            ],
          },
        ],
        [
          'Supplier onboarding questionnaire',
          'Sends the security questionnaire to the contact of a new supplier.',
          true,
          {
            trigger: { type: 'record.created', module: 'suppliers' },
            conditions: [{ field: 'contact_email', op: 'not_empty' }],
            steps: [
              {
                type: 'send_form',
                formId,
                dueInDays: 21,
                message:
                  'We are setting you up as a supplier and need a few answers about how you protect information.',
              },
            ],
          },
        ],
        [
          'Review supplier answers',
          'Creates a review task when a supplier has submitted a questionnaire.',
          true,
          {
            trigger: { type: 'form.submitted', formId },
            conditions: [],
            steps: [
              { type: 'set_field', field: 'last_assessment', value: '{{today}}' },
              {
                type: 'create_task',
                title: 'Review questionnaire of {{record.title}}',
                description:
                  'Submitted by {{form.recipient}} on {{today}}. Check the answers and set the criticality and next review date.',
                assignee: 'owner',
                dueInDays: 7,
                priority: 'medium',
              },
            ],
          },
        ],
      ];
      for (const [name, description, enabled, def] of workflows) {
        run(
          'INSERT INTO workflows (id, name, description, enabled, definition, created_at, updated_at) VALUES (?,?,?,?,?,?,?)',
          uuid(),
          name,
          description,
          enabled ? 1 : 0,
          JSON.stringify(cleanDefinition(def)),
          now(),
          now(),
        );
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
  const mk = (module: string, title: string, status: string, data: object) =>
    createRecord(module, { title, status, owner_id: o, data }, systemActor, { depth: 99 });
  // An approved document is published as a version, as the approval would do.
  const mkDoc = (module: string, title: string, status: string, data: object) => {
    const r = createRecord(module, { title, status, owner_id: o, data }, systemActor, { depth: 99, decided: true });
    if (status === 'approved') seedPublish(r.id, 'Demo');
    return r;
  };
  const erp = mk('assets', 'ERP system', 'active', {
    type: 'application',
    classification: 'confidential',
    confidentiality: 4,
    integrity: 5,
    availability: 4,
    description: 'Finance, purchasing and inventory.',
  });
  const hr = mk('assets', 'Personnel files', 'active', {
    type: 'information',
    classification: 'secret',
    confidentiality: 5,
    integrity: 4,
    availability: 2,
  });
  mk('assets', 'Head office network', 'active', {
    type: 'infrastructure',
    classification: 'internal',
    confidentiality: 3,
    integrity: 4,
    availability: 5,
    location: 'Head office',
  });
  mk('assets', 'Customer portal', 'active', {
    type: 'application',
    classification: 'confidential',
    confidentiality: 4,
    integrity: 4,
    availability: 4,
  });
  const r1 = mk('risks', 'Ransomware encrypts file shares and ERP', 'treatment', {
    category: 'technical',
    threat: 'Organised crime',
    vulnerability: 'Flat network, incomplete offline backups',
    likelihood: 4,
    impact: 5,
    treatment: 'mitigate',
    treatment_plan: 'Segment the network, immutable backups, quarterly restore tests.',
    residual_likelihood: 2,
    residual_impact: 4,
    review_date: day(10),
  });
  const r2 = mk('risks', 'Unauthorised access to personnel files', 'assessed', {
    category: 'compliance',
    likelihood: 2,
    impact: 4,
    treatment: 'mitigate',
    residual_likelihood: 1,
    residual_impact: 4,
    review_date: day(60),
  });
  const r3 = mk('risks', 'Outage of cloud ERP provider', 'accepted', {
    category: 'supplier',
    likelihood: 2,
    impact: 3,
    treatment: 'accept',
    residual_likelihood: 2,
    residual_impact: 3,
    review_date: day(120),
  });
  mk('risks', 'Phishing leads to account takeover', 'treatment', {
    category: 'people',
    likelihood: 4,
    impact: 3,
    treatment: 'mitigate',
    residual_likelihood: 2,
    residual_impact: 3,
    review_date: day(-5),
  });
  mk('risks', 'Loss of an unencrypted notebook', 'assessed', {
    category: 'physical',
    likelihood: 3,
    impact: 2,
    treatment: 'mitigate',
    residual_likelihood: 1,
    residual_impact: 1,
    review_date: day(200),
  });
  mk('risks', 'Key person leaves without handover', 'identified', { category: 'people', likelihood: 3, impact: 3 });
  const sup = mk('suppliers', 'Nordlicht Cloud AG', 'active', {
    service: 'Hosting of the ERP system',
    contact_name: 'Mara Keller',
    contact_email: 'security@nordlicht.example',
    criticality: 'high',
    data_access: 'confidential',
    country: 'CH',
    certifications: 'ISO/IEC 27001',
    review_date: day(25),
  });
  mk('suppliers', 'Papierwerk Entsorgung GmbH', 'active', {
    service: 'Document destruction',
    contact_name: 'Jonas Frei',
    contact_email: 'jonas.frei@papierwerk.example',
    criticality: 'low',
    data_access: 'confidential',
    country: 'CH',
    review_date: day(180),
  });
  const inc = mk('incidents', 'Phishing mail with credential entry in finance', 'investigating', {
    type: 'security',
    severity: 'high',
    occurred_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    description: 'An employee entered credentials on a fake sign-in page. The password was reset 20 minutes later.',
    immediate_actions: 'Password reset, sessions revoked, mailbox rules checked.',
    personal_data: false,
  });
  mk('incidents', 'Slip on wet floor in warehouse', 'resolved', {
    type: 'accident',
    severity: 'medium',
    occurred_at: new Date(Date.now() - 20 * 86_400_000).toISOString(),
    location: 'Warehouse, gate 2',
    description: 'A colleague slipped on a wet floor and sprained a wrist.',
    immediate_actions: 'First aid, area closed and dried.',
    root_cause: 'Leaking roof drain.',
  });
  mk('incidents', 'Visitor without badge in server corridor', 'closed', {
    type: 'physical',
    severity: 'low',
    occurred_at: new Date(Date.now() - 45 * 86_400_000).toISOString(),
    description: 'A visitor was found unaccompanied near the server room.',
    lessons_learned: 'Visitors are now always collected at reception.',
  });
  const pol = mkDoc('policies', 'Information security policy', 'approved', {
    doc_type: 'policy',
    version: '2.1',
    summary: 'Sets the objectives, scope and responsibilities for information security.',
    content:
      '## Purpose\n\nThis policy sets out how we protect the confidentiality, integrity and availability of information.\n\n## Scope\n\nAll employees, contractors and systems.\n\n## Principles\n\n- Information is classified and handled according to its classification.\n- Access is granted on a need-to-know basis.\n- Incidents are reported without delay.',
    approved_on: day(-200),
    review_date: day(165),
  });
  mk('policies', 'Acceptable use policy', 'draft', { doc_type: 'policy', version: '0.9', review_date: day(300) });
  const audit = mk('audits', 'Internal audit 2026: access management', 'completed', {
    type: 'internal',
    auditor: 'Internal audit',
    start_date: day(-40),
    end_date: day(-38),
    scope: 'A.5.15 to A.5.18, A.8.2, A.8.5',
  });
  const fnd = mk('findings', 'Leavers not removed from two applications within 5 days', 'in_progress', {
    type: 'minor',
    description: 'Two of 25 sampled leavers kept access for more than 5 working days.',
    corrective_action: 'Connect both applications to the identity provider.',
    due_date: day(30),
  });
  const task = mk('tasks', 'Run quarterly restore test', 'open', {
    priority: 'high',
    due_date: day(7),
    description: 'Restore the ERP database to the test environment and document the result.',
  });
  mk('tasks', 'Update the asset inventory', 'in_progress', { priority: 'medium', due_date: day(-3) });
  const ctl = (id: string) =>
    one<{ id: string }>(
      "SELECT id FROM records WHERE module = 'controls' AND json_extract(data, '$.control_id') = ?",
      id,
    )!.id;
  for (const [id, status] of [
    ['A.5.1', 'implemented'],
    ['A.5.15', 'implemented'],
    ['A.5.19', 'in_progress'],
    ['A.8.13', 'in_progress'],
    ['A.8.7', 'implemented'],
    ['A.6.3', 'in_progress'],
    ['A.8.5', 'implemented'],
    ['A.5.24', 'implemented'],
    ['A.7.2', 'implemented'],
    ['A.8.30', 'not_applicable'],
  ] as const) {
    run('UPDATE records SET status = ?, owner_id = ? WHERE id = ?', status, o, ctl(id));
  }
  linkRecords(r1.id, erp.id, 'affects', systemActor);
  linkRecords(ctl('A.8.13'), r1.id, 'mitigates', systemActor);
  linkRecords(ctl('A.8.7'), r1.id, 'mitigates', systemActor);
  linkRecords(r2.id, hr.id, 'affects', systemActor);
  linkRecords(r3.id, sup.id, 'related', systemActor);
  // The risks name their threats and weaknesses from the catalogue.
  const thr = (code: string) =>
    one<{ id: string }>("SELECT id FROM records WHERE module = 'threats' AND json_extract(data, '$.code') = ?", code)
      ?.id;
  for (const [risk, code, rel] of [
    [r1, 'G 0.39', 'threatens'],
    [r1, 'W 8', 'related'],
    [r1, 'W 3', 'related'],
    [r2, 'G 0.32', 'threatens'],
    [r2, 'G 0.30', 'threatens'],
    [r3, 'G 0.11', 'threatens'],
    [r3, 'W 4', 'related'],
  ] as const) {
    const id = thr(code);
    if (id) linkRecords(rel === 'threatens' ? id : risk.id, rel === 'threatens' ? risk.id : id, rel, systemActor);
  }
  linkRecords(erp.id, sup.id, 'provided_by', systemActor);
  linkRecords(fnd.id, audit.id, 'related', systemActor);
  linkRecords(task.id, r1.id, 'related', systemActor);
  linkRecords(pol.id, ctl('A.5.1'), 'evidence_for', systemActor);
  linkRecords(inc.id, ctl('A.6.3'), 'related', systemActor);
  const staff = seedDemoAssurance(o, ctl, pol.id);
  seedDemoContext(o, ctl, { risk: r1.id, supplier: sup.id, policy: pol.id });
  const privacy = seedDemoPrivacy(o, ctl, { erp: erp.id, hr: hr.id });
  seedDemoContinuity(o, ctl, { erp: erp.id, orders: privacy.orders, supplier: sup.id });
  seedDemoCampaigns(o, ctl, { erp: erp.id, staff });
  seedDemoVulnerabilities(o, ctl, { erp: erp.id });
}

/**
 * Demo content for vulnerability management: a known exploited vulnerability on the internet-facing VPN gateway that
 * is past its deadline, one in progress with a host that is not in the asset register, a medium one from the
 * penetration test, a false positive and one whose risk is accepted through an exception. The CVE details are kept
 * in the catalogue as the public sources give them; the seed calls none of them.
 */
function seedDemoVulnerabilities(o: string, ctl: (id: string) => string, ids: { erp: string }): void {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const mk = (module: string, title: string, status: string, data: object, decided = false) =>
    createRecord(module, { title, status, owner_id: o, data }, systemActor, { depth: 99, decided });
  mk('assets', 'VPN gateway', 'active', {
    type: 'infrastructure',
    classification: 'confidential',
    confidentiality: 4,
    integrity: 4,
    availability: 5,
    hostnames: 'vpn-gw01.example.ch',
    ip_addresses: '203.0.113.10',
    internet_facing: true,
    location: 'Head office',
  });
  const portal = rowsOf<{ id: string; data: string }>(
    "SELECT id, data FROM records WHERE module = 'assets' AND title = 'Customer portal'",
  )[0];
  run(
    'UPDATE records SET data = ? WHERE id = ?',
    JSON.stringify({
      ...parse<Record<string, unknown>>(portal?.data, {}),
      hostnames: 'portal.example.ch',
      internet_facing: true,
    }),
    portal?.id ?? '',
  );
  const erp = getRecord(ids.erp);
  run(
    'UPDATE records SET data = ? WHERE id = ?',
    JSON.stringify({
      ...erp.data,
      hostnames: 'erp-app01.corp.example, erp-db01.corp.example',
      ip_addresses: '10.10.4.21, 10.10.4.22',
    }),
    erp.id,
  );
  const catalog = (
    cve: string,
    d: {
      published: string;
      description: string;
      score: number;
      vector: string;
      cwe: string;
      kev?: { name: string; added: string; due: string };
      epss: number;
      pct: number;
    },
  ) =>
    run(
      `INSERT OR IGNORE INTO cve_catalog (cve, published, modified, description, cvss_score, cvss_vector, cvss_version, cwe, refs, nvd_fetched_at, kev, kev_name, kev_added, kev_due, epss, epss_percentile, epss_date)
         VALUES (?, ?, ?, ?, ?, ?, '3.1', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      cve,
      d.published,
      d.published,
      d.description,
      d.score,
      d.vector,
      JSON.stringify([d.cwe]),
      JSON.stringify([{ url: `https://nvd.nist.gov/vuln/detail/${cve}`, tags: [] }]),
      now(),
      d.kev ? 1 : 0,
      d.kev?.name ?? null,
      d.kev?.added ?? null,
      d.kev?.due ?? null,
      d.epss,
      d.pct,
      day(0),
    );
  catalog('CVE-2024-3400', {
    published: '2024-04-12',
    description:
      'A command injection in the GlobalProtect feature of Palo Alto Networks PAN-OS lets an unauthenticated attacker run code with root privileges on the firewall.',
    score: 10,
    vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H',
    cwe: 'CWE-77',
    kev: { name: 'Palo Alto Networks PAN-OS Command Injection Vulnerability', added: '2024-04-12', due: '2024-04-19' },
    epss: 0.943,
    pct: 0.999,
  });
  catalog('CVE-2024-6387', {
    published: '2024-07-01',
    description:
      'A signal handler race condition in the OpenSSH server (sshd) can let an unauthenticated attacker run code as root on glibc-based Linux systems.',
    score: 8.1,
    vector: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:H',
    cwe: 'CWE-362',
    epss: 0.39,
    pct: 0.97,
  });
  catalog('CVE-2021-44228', {
    published: '2021-12-10',
    description:
      'Apache Log4j2 JNDI features do not protect against attacker-controlled LDAP and other endpoints, which allows remote code execution.',
    score: 10,
    vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H',
    cwe: 'CWE-502',
    kev: { name: 'Apache Log4j2 Remote Code Execution Vulnerability', added: '2021-12-10', due: '2021-12-24' },
    epss: 0.944,
    pct: 1,
  });

  const gp = mk('vulnerabilities', 'PAN-OS GlobalProtect command injection', 'open', {
    cves: 'CVE-2024-3400',
    severity: 'critical',
    source: 'cert',
    solution:
      'Install the hotfix release of PAN-OS for the running version, then check the device for signs of compromise as the vendor describes.',
  });
  addFinding(
    gp.id,
    {
      host: 'vpn-gw01.example.ch',
      ip: '203.0.113.10',
      port: '443/tcp',
      first_seen: day(-12),
      output: 'GlobalProtect portal and gateway enabled, PAN-OS 10.2.9',
    },
    systemActor,
  );
  const ssh = mk('vulnerabilities', 'OpenSSH regreSSHion race condition', 'in_progress', {
    cves: 'CVE-2024-6387',
    severity: 'high',
    source: 'pentest',
    solution:
      'Update OpenSSH to 9.8p1 or the patched package of the distribution. Until then set LoginGraceTime 0 in sshd_config.',
  });
  addFinding(
    ssh.id,
    { host: 'erp-app01.corp.example', ip: '10.10.4.21', port: '22/tcp', first_seen: day(-10) },
    systemActor,
  );
  addFinding(
    ssh.id,
    { host: 'build-07.corp.example', ip: '10.10.9.77', port: '22/tcp', first_seen: day(-10) },
    systemActor,
  );
  const tls = mk('vulnerabilities', 'TLS 1.0 and 1.1 enabled on the customer portal', 'open', {
    severity: 'medium',
    source: 'pentest',
    description: 'The portal still accepts TLS 1.0 and 1.1 with CBC ciphers.',
    solution: 'Allow TLS 1.2 and 1.3 only, with the cipher suites recommended by the BSI (TR-02102-2).',
  });
  addFinding(tls.id, { host: 'portal.example.ch', port: '443/tcp', first_seen: day(-20) }, systemActor);
  mk('vulnerabilities', 'Apache Log4j remote code execution (Log4Shell)', 'false_positive', {
    cves: 'CVE-2021-44228',
    severity: 'critical',
    source: 'pentest',
    first_seen: day(-40),
    status_reason:
      'The ERP uses Logback. The scanner matched a library name in an old backup folder, which was removed.',
  });
  const fw = mk(
    'vulnerabilities',
    'Outdated firmware on the building access controllers',
    'risk_accepted',
    {
      severity: 'high',
      source: 'supplier',
      first_seen: day(-60),
      description:
        'The supplier announced that the controllers of the door system run firmware with known weaknesses; the new firmware needs new hardware.',
    },
    true,
  );
  const exc = mk('exceptions', 'Door controllers until the hardware is replaced', 'requested', {
    description: 'The access controllers of the door system keep their old firmware.',
    reason: 'The fixed firmware needs new controllers, which are ordered for the next budget year.',
    scope: 'Door system, head office',
    compensating: 'Controllers in their own network segment without internet access; monthly check of the door logs.',
    requested_by: 'Facility management',
    risk_level: 'medium',
    valid_from: day(-30),
    valid_until: day(150),
  });
  linkRecords(exc.id, fw.id, 'exempts', systemActor);
  linkRecords(exc.id, ctl('A.8.8'), 'related', systemActor);
  updateRecord(exc.id, { status: 'approved' }, systemActor, { depth: 99, decided: true });
  recordDecision({
    kind: 'exception.approved',
    recordId: exc.id,
    outcome: 'approved',
    reason: 'Segmentation is adequate until the new controllers are installed.',
    validUntil: day(150),
    statement: { record: exc.id, ref: exc.ref, title: exc.title, valid_until: day(150), exempts: [{ ref: fw.ref }] },
    by: { id: o, name: 'Demo' },
  });
  for (const v of [gp, ssh, tls]) linkRecords(v.id, ctl('A.8.8'), 'related', systemActor);
  refreshVulnerabilities();
}

/** Demo content for business continuity: three approved plans, two exercises, one critical process without a plan. */
function seedDemoContinuity(
  o: string,
  ctl: (id: string) => string,
  ids: { erp: string; orders: string; supplier: string },
): void {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const mk = (module: string, title: string, status: string, data: object) =>
    createRecord(module, { title, status, owner_id: o, data }, systemActor, { depth: 99 });
  const plan = (title: string, data: object) => {
    const r = createRecord(
      'bc_plans',
      { title, status: 'approved', owner_id: o, data: { version: '1.0', approved_on: day(-120), ...data } },
      systemActor,
      { depth: 99, decided: true },
    );
    seedPublish(r.id, 'Demo');
    return r;
  };
  const link = (a: string, b: string, relation: string) => linkRecords(a, b, relation, systemActor);
  const crisis = plan('Crisis management plan', {
    kind: 'crisis',
    scope: 'All sites and processes: how the crisis team is called together and decides.',
    activation: 'By the CEO or a deputy, when a process stops for more than four hours or the media ask.',
    roles:
      '- **Head of crisis team:** CEO, deputy CFO\n- **IT lead:** Head of IT, deputy IT operations\n- **Communication:** Head of marketing',
    steps:
      '1. Call the crisis team\n2. Assess the situation and decide on plans to activate\n3. Inform staff, customers and authorities\n4. Meet every four hours until the end',
    exercise_frequency: 'yearly',
  });
  const drp = plan('IT recovery plan ERP', {
    kind: 'drp',
    scope: 'ERP system and its database server.',
    activation: 'By the head of IT, when the ERP is down for more than one hour.',
    strategy: 'restore',
    achievable_rto_hours: 8,
    achievable_rpo_hours: 4,
    steps:
      '1. Provision a new server at Nordlicht Cloud\n2. Restore the latest database backup\n3. Check row counts and the last bookings\n4. Switch DNS and inform users',
    exercise_frequency: 'half_yearly',
  });
  const backup = plan('Backup and restore procedure', {
    kind: 'backup',
    scope: 'File shares, ERP database, mail.',
    strategy: 'restore',
    achievable_rto_hours: 12,
    achievable_rpo_hours: 4,
    steps: 'Daily backups to the offline copy; restores as described per system.',
    exercise_frequency: 'yearly',
  });
  for (const p of [crisis, drp, backup]) link(p.id, ids.orders, 'covers');
  link(drp.id, ids.erp, 'depends_on');
  link(drp.id, ids.supplier, 'depends_on');
  link(drp.id, ctl('A.5.30'), 'related');
  link(backup.id, ctl('A.8.13'), 'related');
  link(crisis.id, ctl('A.5.29'), 'related');
  // The order process has to be back within 8 hours.
  updateRecord(ids.orders, { data: { rto_hours: 8 } }, systemActor, { depth: 99 });
  const table = mk('bc_exercises', 'Tabletop: ransomware on a Monday morning', 'planned', {
    kind: 'tabletop',
    planned_for: day(-60),
    scenario: 'All file shares and the ERP are encrypted at half past seven in the morning.',
    participants: 'Crisis team',
    objectives: 'The crisis team meets within one hour and decides on the plans.',
  });
  link(table.id, crisis.id, 'tests');
  updateRecord(
    table.id,
    {
      status: 'held',
      data: {
        held_on: day(-60),
        result: 'passed',
        observations: 'The team met after 40 minutes. The phone list was out of date for two people.',
        lessons: 'Check the phone list every quarter.',
      },
    },
    systemActor,
    { depth: 99 },
  );
  const restore = mk('bc_exercises', 'Restore test of the ERP database', 'planned', {
    kind: 'restore',
    planned_for: day(-20),
    scenario: 'Database server lost; restore at the cloud provider.',
    participants: 'IT operations, Nordlicht Cloud',
    objectives: 'The ERP runs again within 8 hours with at most 4 hours of data lost.',
  });
  link(restore.id, drp.id, 'tests');
  updateRecord(
    restore.id,
    {
      status: 'held',
      data: {
        held_on: day(-20),
        achieved_rto_hours: 10,
        achieved_rpo_hours: 2,
        result: 'partly',
        observations: 'Restore worked; provisioning the server took four hours instead of one.',
        lessons: 'Keep a prepared server image at the provider.',
      },
    },
    systemActor,
    { depth: 99 },
  );
  const cap = mk('corrective_actions', 'Prepared server image for the ERP recovery', 'in_progress', {
    source: 'other',
    description: 'The restore test took 10 hours against an RTO of 8 hours.',
    root_cause: 'The server is built from scratch during recovery.',
    action: 'Keep a prepared image at Nordlicht Cloud and test it.',
    due_date: day(40),
  });
  link(restore.id, cap.id, 'caused_by');
  // The demo is seeded before the continuity service listens to events: the evidence of the two exercises is made here.
  exerciseEvidence(table.id);
  exerciseEvidence(restore.id);
  mk('bia', 'Payroll run', 'approved', {
    description: 'Monthly salaries on the 25th.',
    criticality: 'high',
    mtd_hours: 72,
    rto_hours: 48,
    rpo_hours: 24,
    impact: 'Late salaries: legal and reputational damage.',
    review_date: day(250),
  });
}

/** Demo content for data protection and protection needs that flow. */
function seedDemoPrivacy(o: string, ctl: (id: string) => string, ids: { erp: string; hr: string }): { orders: string } {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const mk = (module: string, title: string, status: string, data: object) =>
    createRecord(module, { title, status, owner_id: o, data }, systemActor, { depth: 99 });
  const link = (a: string, b: string, relation: string) => linkRecords(a, b, relation, systemActor);
  // The database server is rated lower than the ERP that runs on it: the derived need shows the gap.
  const db = mk('assets', 'ERP database server', 'active', {
    type: 'hardware',
    classification: 'confidential',
    confidentiality: 3,
    integrity: 3,
    availability: 3,
    location: 'Data centre Nordlicht',
  });
  link(ids.erp, db.id, 'depends_on');
  const orders = mk('bia', 'Order processing', 'approved', {
    description: 'From the customer order to delivery and invoice.',
    criticality: 'high',
    impact: 'After one day orders pile up; after three days customers are lost.',
    mtd_hours: 72,
    rto_hours: 24,
    rpo_hours: 4,
    dependencies: 'ERP system, warehouse scanners, logistics partner.',
    review_date: day(200),
  });
  link(orders.id, ids.erp, 'depends_on');
  const payroll = mk('processing_activities', 'Payroll', 'active', {
    role: 'controller',
    purpose: 'Paying salaries, social insurance and withholding tax.',
    legal_basis: 'legal_obligation',
    data_subjects: 'Employees',
    data_categories: 'Name, address, AHV number, salary, bank account, marital status, children.',
    sensitive: false,
    profiling: 'none',
    monitoring: false,
    scale: 'small',
    recipients: 'Social insurance offices, tax authority, bank.',
    abroad: false,
    retention: '10 years after the last payment (OR Art. 958f).',
    security_measures: 'Access only for HR and finance; ERP with role concept.',
    review_date: day(300),
  });
  link(payroll.id, ids.hr, 'depends_on');
  link(payroll.id, ids.erp, 'depends_on');
  link(payroll.id, ctl('A.5.15'), 'related');
  mk('processing_activities', 'Applicant management', 'active', {
    role: 'controller',
    purpose: 'Selecting candidates for open positions.',
    legal_basis: 'contract',
    data_subjects: 'Applicants',
    data_categories: 'CV, certificates, references, interview notes.',
    sensitive: false,
    profiling: 'none',
    monitoring: false,
    scale: 'medium',
    recipients: 'Hiring managers; the recruiting platform as processor.',
    abroad: true,
    countries: 'Germany',
    safeguard: 'adequacy',
    retention: 'Six months after the decision, longer only with consent.',
  });
  mk('processing_activities', 'Video surveillance of the entrance', 'active', {
    role: 'controller',
    purpose: 'Protecting the building against break-ins and vandalism.',
    legal_basis: 'legitimate_interest',
    data_subjects: 'Employees, visitors, passers-by',
    data_categories: 'Video images.',
    sensitive: false,
    profiling: 'none',
    monitoring: true,
    scale: 'small',
    abroad: false,
    retention: '72 hours, unless an incident is under investigation.',
    security_measures: 'Recorder in a locked room, viewing only by two persons together.',
  });
  const crm = mk('processing_activities', 'Customer CRM and credit scoring', 'active', {
    role: 'controller',
    purpose: 'Customer relationship and credit limits for invoice customers.',
    legal_basis: 'contract',
    data_subjects: 'Customers and their contact persons',
    data_categories: 'Contact data, order history, payment behaviour, credit score.',
    sensitive: false,
    profiling: 'high_risk',
    monitoring: false,
    scale: 'medium',
    recipients: 'Sales; the CRM provider as processor; a credit agency.',
    abroad: true,
    countries: 'USA',
    safeguard: 'scc',
    retention: 'Two years after the last order.',
    review_date: day(150),
  });
  link(crm.id, ctl('A.5.34'), 'related');
  const risk = mk('risks', 'Customers refused credit by a wrong score', 'treatment', {
    category: 'privacy',
    threat: 'Wrong or outdated data in the scoring',
    vulnerability: 'Automated decision without review',
    likelihood: 2,
    impact: 3,
    treatment: 'mitigate',
    treatment_plan: 'A person reviews every refusal; customers can ask for the reasons.',
    residual_likelihood: 1,
    residual_impact: 3,
  });
  const dpia = mk('dpias', 'DPIA customer credit scoring', 'in_review', {
    description: 'Invoice customers get a credit limit from their payment behaviour and a score of a credit agency.',
    necessity:
      'Losses from unpaid invoices are significant; the score is the least intrusive way to set limits for many customers.',
    risks_to_subjects: 'Wrong refusals; customers do not understand why they were refused.',
    measures: 'Human review of every refusal, the right to be heard, yearly check of the score against actual losses.',
    residual_risk: 'medium',
    dpo_consulted: true,
    dpo_opinion: 'Acceptable with the human review in place.',
    fdpic_consultation: 'not_needed',
    review_date: day(365),
  });
  link(dpia.id, crm.id, 'related');
  link(dpia.id, risk.id, 'related');
  sealSignOff(
    getRecord(dpia.id),
    { id: o, name: 'Demo' },
    'The measures bring the risk down to an acceptable level.',
    systemActor,
  );
  return { orders: orders.id };
}

/** Demo content for the context of the organisation and for exceptions. */
function seedDemoContext(
  o: string,
  ctl: (id: string) => string,
  ids: { risk: string; supplier: string; policy: string },
): void {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const mk = (module: string, title: string, status: string, data: object) =>
    createRecord(module, { title, status, owner_id: o, data }, systemActor, { depth: 99 });
  // An approved document is published as a version, as the approval would do.
  const mkDoc = (module: string, title: string, status: string, data: object) => {
    const r = createRecord(module, { title, status, owner_id: o, data }, systemActor, { depth: 99, decided: true });
    if (status === 'approved') seedPublish(r.id, 'Demo');
    return r;
  };
  mkDoc('policies', 'Scope of the ISMS', 'approved', {
    doc_type: 'scope',
    version: '1.0',
    approved_on: day(-60),
    review_date: day(300),
    summary: 'Which sites, services and systems the ISMS covers, and what it leaves out.',
    content:
      '## In scope\n\nHead office and warehouse, the ERP system, the customer portal and all employees.\n\n## Out of scope\n\nThe holiday home of the foundation: run separately, no shared systems.\n\n## Interfaces\n\nERP hosting by Nordlicht Cloud AG; payroll by an external provider.',
  });
  const skills = mk('context_issues', 'Shortage of skilled IT staff', 'active', {
    kind: 'external',
    category: 'people',
    relevance: 'high',
    effect: 'Few people can run and secure the systems; knowledge sits with single persons.',
    response: 'Documented operations, a managed service for monitoring.',
    review_date: day(180),
  });
  mk('context_issues', 'Move of the ERP to a cloud provider', 'monitoring', {
    kind: 'internal',
    category: 'technological',
    relevance: 'medium',
    effect: 'Security now depends on a supplier.',
    response: 'Supplier assessment, exit plan.',
    review_date: day(120),
  });
  mk('context_issues', 'Data Protection Act in force since 01.09.2023', 'active', {
    kind: 'external',
    category: 'legal',
    relevance: 'high',
    effect: 'New duties: register of processing activities, breach reporting.',
    response: 'DSG framework rated, obligations recorded.',
  });
  linkRecords(skills.id, ids.risk, 'affects', systemActor);
  mk('interested_parties', 'Customers', 'active', {
    kind: 'customer',
    needs: 'Their data is kept confidential and the portal is available.',
    addressed: 'fully',
    how_addressed: 'Access control, backups, the customer contract annex.',
    influence: 4,
    interest: 5,
  });
  mk('interested_parties', 'Employees', 'active', {
    kind: 'employee',
    needs: 'Clear rules, their personal data protected.',
    addressed: 'partly',
    how_addressed: 'Acceptable use policy in draft.',
    influence: 3,
    interest: 4,
  });
  mk('interested_parties', 'Cyber insurer', 'active', {
    kind: 'insurer',
    needs: 'MFA, offline backups and an incident response plan as conditions of the policy.',
    addressed: 'partly',
    how_addressed: 'MFA gap on one legacy system, see the exception.',
    influence: 4,
    interest: 3,
  });
  const dsg = mk('obligations', 'Federal Act on Data Protection (DSG)', 'applicable', {
    kind: 'law',
    jurisdiction: 'CH',
    reference: 'SR 235.1',
    framework_key: 'revdsg',
    compliance: 'partly',
    last_assessed: day(-30),
    review_date: day(335),
    summary:
      'Processing of personal data: principles, information duties, rights of data subjects, register of processing activities, breach reporting.',
    applicability_reason: 'We process personal data of customers and employees.',
  });
  linkRecords(dsg.id, ctl('A.5.34'), 'related', systemActor);
  mk('obligations', 'Customer contract: security annex', 'applicable', {
    kind: 'contract',
    jurisdiction: 'CH',
    reference: 'Framework agreement 2025',
    compliance: 'not_assessed',
    summary: 'Report security incidents within 24 hours; yearly penetration test of the portal.',
  });
  const mfa = mk('exceptions', 'Legacy production scanner without MFA', 'requested', {
    description: 'The scanner software in the warehouse cannot use MFA (control A.8.5).',
    reason: 'The vendor ended support; the replacement is ordered for next quarter.',
    scope: 'Warehouse scanner station',
    compensating: 'Separate network segment, account only valid on that station, weekly log review.',
    requested_by: 'Warehouse lead',
    risk_level: 'medium',
    valid_from: day(-30),
    valid_until: day(60),
  });
  linkRecords(mfa.id, ctl('A.8.5'), 'exempts', systemActor);
  updateRecord(mfa.id, { status: 'approved' }, systemActor, { depth: 99, decided: true });
  recordDecision({
    kind: 'exception.approved',
    recordId: mfa.id,
    outcome: 'approved',
    reason: 'Compensating measures are adequate until the replacement.',
    validUntil: day(60),
    statement: {
      record: mfa.id,
      ref: mfa.ref,
      title: mfa.title,
      valid_until: day(60),
      exempts: [{ control: 'A.8.5' }],
    },
    by: { id: o, name: 'Demo' },
  });
  const iso = mk('exceptions', 'Supplier without ISO 27001 certificate', 'requested', {
    description: 'Papierwerk Entsorgung GmbH has no ISO 27001 certificate, as the supplier policy asks for.',
    reason: 'Only local provider for certified document destruction.',
    compensating: 'Destruction certificate per collection, yearly site visit.',
    requested_by: 'Facility management',
    risk_level: 'low',
    valid_until: day(365),
  });
  linkRecords(iso.id, ids.policy, 'exempts', systemActor);
}

/** Demo content for control testing, the IKT-Minimalstandard, KPIs and acknowledgements. */
function seedDemoAssurance(o: string, ctl: (id: string) => string, policyId: string): string {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const admin: Actor = { id: o, label: 'Demo' };
  const plan = (id: string, frequency: string, procedure: string) =>
    updateRecord(ctl(id), { data: { test_frequency: frequency, test_procedure: procedure } }, systemActor, {
      depth: 99,
    });
  plan('A.8.13', 'quarterly', 'Restore one production database to the test environment and compare row counts.');
  plan('A.5.15', 'semiannual', 'Sample 25 accounts and compare their rights with the approved role.');
  plan('A.8.7', 'quarterly', 'Export the endpoint protection report and check coverage and signature age.');
  plan('A.8.5', 'annual', 'Check that MFA is enforced for all users in the identity provider.');
  plan('A.7.2', 'annual', 'Walk through the entrances and test badge readers.');
  recordEvidence(
    ctl('A.8.13'),
    {
      result: 'pass',
      method: 'test',
      collected_on: day(-20),
      description: 'ERP database restored in 42 minutes, row counts identical.',
    },
    admin,
  );
  recordEvidence(
    ctl('A.5.15'),
    {
      result: 'partial',
      method: 'sample',
      collected_on: day(-70),
      description: '25 accounts sampled, 2 with rights beyond their role. Both corrected.',
    },
    admin,
  );
  recordEvidence(
    ctl('A.8.7'),
    {
      result: 'pass',
      method: 'report',
      collected_on: day(-130),
      valid_until: day(-40),
      description: 'Coverage 99.2 %, no signature older than 3 days.',
    },
    admin,
  );
  recordEvidence(
    ctl('A.7.2'),
    {
      result: 'fail',
      method: 'inspection',
      collected_on: day(-10),
      description: 'Side entrance reader accepted a revoked badge.',
    },
    admin,
  );
  expireEvidence();
  const ikt = getFramework('ikt-minimalstandard');
  applySuggestions(ikt.id, systemActor);
  updateFramework(ikt.id, { defaultTarget: 3 }, systemActor);
  // A plausible first self-assessment: identification and protection further along than detection and recovery.
  const base: Record<string, number[]> = {
    ID: [3, 2, 3, 2, 3, 2],
    PR: [3, 3, 2, 3, 2, 3, 2],
    DE: [2, 1, 2, 2, 1],
    RS: [2, 2, 1, 2, 3],
    RC: [1, 2, 1],
  };
  ikt.requirements.forEach((r, i) => {
    const levels = base[r.code.slice(0, 2)];
    if (r.code === 'RC.CO-2')
      return assessRequirement(
        ikt.id,
        r.id,
        { applicable: false, note: 'Covered by corporate communications, outside the scope of the ISMS.' },
        systemActor,
      );
    if (r.code.startsWith('RC.IM')) return undefined;
    return assessRequirement(ikt.id, r.id, { maturity: levels[i % levels.length] }, systemActor);
  });
  run(
    'INSERT INTO framework_snapshots (id, framework_id, taken_at, label, average, target, data, created_by) VALUES (?,?,?,?,?,?,?,?)',
    uuid(),
    ikt.id,
    new Date(Date.now() - 365 * 86_400_000).toISOString(),
    'Self-assessment last year',
    1.74,
    3,
    JSON.stringify({
      groups: {
        ID: { average: 2.1, target: 3 },
        PR: { average: 2.0, target: 3 },
        DE: { average: 1.3, target: 3 },
        RS: { average: 1.5, target: 3 },
        RC: { average: 1.0, target: 3 },
      },
      requirements: {},
    }),
    'Demo',
  );
  const kpi = (preset: string, values: number[], extra: object = {}) => {
    const p = PRESETS.find((x) => x.key === preset)!;
    const k = createKpi(
      {
        name: p.name.en,
        description: p.description.en,
        unit: p.unit,
        direction: p.direction,
        target: p.target,
        definition: { type: 'manual' },
        pinned: true,
        owner_id: o,
        ...extra,
      },
      systemActor,
    );
    values.forEach((v, i) =>
      run(
        'INSERT INTO kpi_values (id, kpi_id, ts, value, note, source, created_at) VALUES (?,?,?,?,?,?,?)',
        uuid(),
        k.id,
        new Date(Date.now() - (values.length - 1 - i) * 30 * 86_400_000).toISOString(),
        v,
        '',
        'manual',
        now(),
      ),
    );
  };
  kpi('m365_mfa', [81, 84, 88, 91, 93, 96, 97], { warn: 95 });
  kpi('intune_encrypted', [88, 90, 91, 95, 97, 98, 99], { warn: 95 });
  kpi('m365_admins_no_mfa', [4, 3, 3, 1, 1, 0, 0]);
  const live = PRESETS.find((x) => x.key === 'controls_proven')!;
  const k = createKpi(
    {
      name: live.name.en,
      description: live.description.en,
      unit: '%',
      decimals: 1,
      direction: 'up',
      target: 90,
      warn: 50,
      frequency: 'daily',
      definition: live.definition,
      pinned: true,
      owner_id: o,
    },
    systemActor,
  );
  void runKpi(k.id);
  const staff = uuid();
  run(
    'INSERT INTO groups (id, name, description, created_at, updated_at) VALUES (?,?,?,?,?)',
    staff,
    'All staff',
    'Everyone with an account.',
    now(),
    now(),
  );
  run('INSERT INTO group_members (group_id, user_id) VALUES (?,?)', staff, o);
  createCampaign(
    {
      policyId,
      groups: [staff],
      externals: [
        { name: 'Mara Keller', email: 'security@nordlicht.example' },
        { name: 'Jonas Frei', email: 'jonas.frei@papierwerk.example' },
      ],
      dueDate: day(21),
      message: 'Please read the updated policy. It applies to everyone who works with our information.',
    },
    admin,
  );
  return staff;
}

/** Demo content for training and access reviews: four trainings, a closed campaign at 92 %, a phishing simulation, two reviews. */
function seedDemoCampaigns(o: string, ctl: (id: string) => string, ids: { erp: string; staff: string }): void {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const mk = (module: string, title: string, status: string, data: object) =>
    createRecord(module, { title, status, owner_id: o, data }, systemActor, { depth: 99 });
  const user = { id: o, name: 'Demo' } as AuthUser;
  const awareness = mk('trainings', 'Security awareness', 'active', {
    kind: 'elearning',
    mandatory: true,
    frequency: 'yearly',
    duration_minutes: 45,
    provider: 'Internal',
    pass_mark: 80,
    audience_note: 'Everyone with an account',
    description: 'Passwords and MFA, phishing, handling of confidential information, reporting incidents.',
  });
  mk('trainings', 'Onboarding: information security', 'active', {
    kind: 'briefing',
    mandatory: true,
    frequency: 'once',
    duration_minutes: 30,
    audience_note: 'New employees in their first week',
  });
  const phishing = mk('trainings', 'Phishing simulation', 'active', {
    kind: 'phishing',
    frequency: 'yearly',
    provider: 'Microsoft Defender',
  });
  mk('trainings', 'Management briefing NIS 2', 'active', {
    kind: 'briefing',
    management: true,
    mandatory: true,
    frequency: 'yearly',
    duration_minutes: 90,
    audience_note: 'Executive board',
  });
  linkRecords(awareness.id, ctl('A.6.3'), 'covers', systemActor);
  // Last year's awareness campaign: 23 of 25 completed (92 %), closed with evidence.
  const people = Array.from({ length: 24 }, (_, n) => ({
    name: `Employee ${n + 1}`,
    email: `employee${n + 1}@demo.example`,
  }));
  const last = createTrainingCampaign(
    {
      kind: 'training',
      recordId: awareness.id,
      title: `Security awareness ${new Date().getFullYear() - 1}`,
      dueDate: day(-30),
      groups: [ids.staff],
      externals: people,
      followGroups: false,
    },
    user,
    systemActor,
  );
  // Sent without mails: the demo people do not exist.
  run(
    "UPDATE campaigns SET status = 'active', sent_at = ? WHERE id = ?",
    new Date(Date.now() - 90 * 86_400_000).toISOString(),
    last.id,
  );
  recordCompletions(
    last.id,
    [
      {
        email: one<{ email: string }>('SELECT email FROM users WHERE id = ?', o)!.email,
        completed_on: day(-45),
        score: 95,
      },
      ...people.slice(0, 22).map((p, n) => ({ email: p.email, completed_on: day(-60 + n), score: 80 + (n % 20) })),
    ],
    { source: 'import', actor: systemActor },
  );
  closeCampaign(last.id, systemActor);
  // A phishing simulation, counts only.
  const sim = createTrainingCampaign(
    { kind: 'training', recordId: phishing.id, title: `Phishing simulation ${day(-14)}` },
    user,
    systemActor,
  );
  importPhishing(
    sim.id,
    {
      rows: Array.from({ length: 40 }, (_, n) => ({
        email: `employee${n + 1}@demo.example`,
        opened: n < 30,
        clicked: n < 5,
        submitted: n < 2,
        reported: n >= 22,
      })),
    },
    systemActor,
    'csv',
  );
  // Two systems reviewed every quarter: one review closed with two removals done, one running.
  const files = mk('assets', 'File server', 'active', {
    type: 'application',
    classification: 'confidential',
    confidentiality: 4,
    integrity: 3,
    availability: 3,
    access_review: 'quarterly',
    access_source: 'manual',
  });
  updateRecord(ids.erp, { data: { access_review: 'quarterly', access_source: 'manual' } }, systemActor, { depth: 99 });
  const accounts = (names: string[]) =>
    [
      'account,name,entitlement,privileged',
      ...names.map(
        (n, i) =>
          `${n.toLowerCase().replace(' ', '.')}@demo.example,${n},${i === 0 ? 'Administrator' : 'User'},${i === 0 ? 'yes' : 'no'}`,
      ),
    ].join('\n');
  const done = createTrainingCampaign(
    { kind: 'access_review', recordId: files.id, dueDate: day(-70) },
    user,
    systemActor,
  );
  loadCsvAccounts(
    done.id,
    accounts(['Anna Meier', 'Beat Huber', 'Carla Rossi', 'Dario Keller', 'Eva Schmid', 'Fabian Graf']),
    systemActor,
  );
  sendCampaign(done.id, systemActor);
  const reviewer = rowsOf<{ id: string }>('SELECT id FROM campaign_reviewers WHERE campaign_id = ?', done.id).map(
    (r) => r.id,
  );
  const items = rowsOf<{ id: string; name: string }>(
    'SELECT id, name FROM campaign_items WHERE campaign_id = ? ORDER BY name',
    done.id,
  );
  decide(
    done.id,
    reviewer,
    items.map((i) => ({
      id: i.id,
      decision: ['Dario Keller', 'Fabian Graf'].includes(i.name) ? 'remove' : 'keep',
      note: '',
    })),
    { user_id: o, name: 'Demo', method: 'session', ip: '127.0.0.1', userAgent: 'seed' },
  );
  for (const t of rowsOf<{ task_id: string }>(
    'SELECT task_id FROM campaign_items WHERE campaign_id = ? AND task_id IS NOT NULL',
    done.id,
  ))
    updateRecord(t.task_id, { status: 'done' }, systemActor, { depth: 99 });
  closeCampaign(done.id, systemActor);
  run('UPDATE campaigns SET closed_at = ? WHERE id = ?', new Date(Date.now() - 75 * 86_400_000).toISOString(), done.id);
  refreshAccessFields(files.id);
  const running = createTrainingCampaign(
    { kind: 'access_review', recordId: ids.erp, dueDate: day(10), message: 'Quarterly review of the ERP accounts.' },
    user,
    systemActor,
  );
  loadCsvAccounts(running.id, accounts(['Anna Meier', 'Beat Huber', 'Gina Weber', 'Hans Brunner']), systemActor);
  sendCampaign(running.id, systemActor);
  // The seed runs before the events are subscribed to: the dates on the asset are set here.
  refreshAccessFields(ids.erp);
}
