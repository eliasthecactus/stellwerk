/**
 * Module registry. Every ISMS register (risks, incidents, suppliers, ...) is described here once.
 * The API, validation, OpenAPI document, MCP tools and the frontend are all derived from it.
 */
export type Label = { en: string; de: string };
export type Option = { value: string; label: Label; color?: string };
export type FieldType = 'text' | 'textarea' | 'markdown' | 'select' | 'number' | 'date' | 'datetime' | 'boolean' | 'email' | 'url' | 'rating';
export type Field = {
  key: string; label: Label; type: FieldType; options?: Option[]; required?: boolean;
  list?: boolean; help?: Label; computed?: boolean; section?: Label;
  /** Added by an administrator in the interface, not part of the product. */
  custom?: boolean;
};
export type ModuleDef = {
  key: string; prefix: string; label: Label; labelPlural: Label; icon: string; group: 'register' | 'assurance' | 'work';
  description: Label; statuses: Option[]; closedStatuses: string[]; fields: Field[];
  compute?: (data: Record<string, any>) => void;
  /** A register created by an administrator in the interface. */
  custom?: boolean;
};

const L = (en: string, de: string): Label => ({ en, de });
const o = (value: string, en: string, de: string, color?: string): Option => ({ value, label: L(en, de), color });

/** How often a task comes back. The steps belong to services/recurrence.ts. */
const RECURRENCE_OPTIONS = [['weekly', 'Weekly', 'Wöchentlich'], ['monthly', 'Monthly', 'Monatlich'], ['quarterly', 'Quarterly', 'Vierteljährlich'], ['half_yearly', 'Every six months', 'Halbjährlich'], ['yearly', 'Yearly', 'Jährlich']];

/** Test frequency of a control, with the number of months between two tests. */
export const TEST_FREQUENCIES: [string, string, string, number][] = [
  ['monthly', 'Monthly', 'Monatlich', 1], ['quarterly', 'Quarterly', 'Vierteljährlich', 3], ['semiannual', 'Every six months', 'Halbjährlich', 6],
  ['annual', 'Yearly', 'Jährlich', 12], ['biennial', 'Every two years', 'Alle zwei Jahre', 24],
];

const levels = [o('low', 'Low', 'Tief', 'green'), o('medium', 'Medium', 'Mittel', 'amber'), o('high', 'High', 'Hoch', 'orange'), o('critical', 'Critical', 'Kritisch', 'red')];

const builtin: ModuleDef[] = [
  {
    key: 'assets', prefix: 'AST', icon: 'box', group: 'register',
    label: L('Asset', 'Asset'), labelPlural: L('Assets', 'Assets'),
    description: L('Inventory of information and associated assets.', 'Inventar der Informationen und zugehörigen Werte.'),
    statuses: [o('active', 'Active', 'Aktiv', 'green'), o('planned', 'Planned', 'Geplant', 'blue'), o('retired', 'Retired', 'Ausgemustert', 'gray')],
    closedStatuses: ['retired'],
    fields: [
      { key: 'type', label: L('Type', 'Typ'), type: 'select', list: true, required: true, options: [
        o('information', 'Information', 'Information'), o('application', 'Application', 'Applikation'), o('hardware', 'Hardware', 'Hardware'),
        o('infrastructure', 'Infrastructure', 'Infrastruktur'), o('service', 'Service', 'Dienst'), o('site', 'Site', 'Standort'), o('people', 'People', 'Personen')] },
      { key: 'description', label: L('Description', 'Beschreibung'), type: 'textarea' },
      { key: 'classification', label: L('Classification', 'Klassifizierung'), type: 'select', list: true, options: [
        o('public', 'Public', 'Öffentlich', 'green'), o('internal', 'Internal', 'Intern', 'blue'), o('confidential', 'Confidential', 'Vertraulich', 'orange'), o('secret', 'Strictly confidential', 'Streng vertraulich', 'red')] },
      { key: 'confidentiality', label: L('Confidentiality', 'Vertraulichkeit'), type: 'rating', section: L('Protection needs', 'Schutzbedarf') },
      { key: 'integrity', label: L('Integrity', 'Integrität'), type: 'rating' },
      { key: 'availability', label: L('Availability', 'Verfügbarkeit'), type: 'rating' },
      { key: 'location', label: L('Location', 'Standort'), type: 'text' },
    ],
  },
  {
    key: 'risks', prefix: 'RSK', icon: 'flame', group: 'register',
    label: L('Risk', 'Risiko'), labelPlural: L('Risks', 'Risiken'),
    description: L('Risk register with assessment and treatment.', 'Risikoregister mit Bewertung und Behandlung.'),
    statuses: [o('identified', 'Identified', 'Identifiziert', 'gray'), o('assessed', 'Assessed', 'Bewertet', 'blue'), o('treatment', 'In treatment', 'In Behandlung', 'amber'), o('accepted', 'Accepted', 'Akzeptiert', 'purple'), o('closed', 'Closed', 'Geschlossen', 'green')],
    closedStatuses: ['closed'],
    fields: [
      { key: 'description', label: L('Description', 'Beschreibung'), type: 'textarea' },
      { key: 'category', label: L('Category', 'Kategorie'), type: 'select', list: true, options: [
        o('operational', 'Operational', 'Betrieblich'), o('technical', 'Technical', 'Technisch'), o('compliance', 'Compliance', 'Compliance'),
        o('supplier', 'Supplier', 'Lieferanten'), o('physical', 'Physical', 'Physisch'), o('people', 'People', 'Personal'), o('strategic', 'Strategic', 'Strategisch')] },
      { key: 'threat', label: L('Threat', 'Bedrohung'), type: 'text' },
      { key: 'vulnerability', label: L('Vulnerability', 'Schwachstelle'), type: 'text' },
      { key: 'likelihood', label: L('Likelihood', 'Eintrittswahrscheinlichkeit'), type: 'rating', required: true, section: L('Inherent risk', 'Bruttorisiko') },
      { key: 'impact', label: L('Impact', 'Auswirkung'), type: 'rating', required: true },
      { key: 'score', label: L('Score', 'Risikowert'), type: 'number', computed: true, list: true },
      { key: 'treatment', label: L('Treatment', 'Behandlung'), type: 'select', list: true, section: L('Treatment', 'Behandlung'), options: [
        o('mitigate', 'Mitigate', 'Reduzieren'), o('accept', 'Accept', 'Akzeptieren'), o('transfer', 'Transfer', 'Übertragen'), o('avoid', 'Avoid', 'Vermeiden')] },
      { key: 'treatment_plan', label: L('Treatment plan', 'Massnahmenplan'), type: 'textarea' },
      { key: 'residual_likelihood', label: L('Residual likelihood', 'Wahrscheinlichkeit nach Behandlung'), type: 'rating', section: L('Residual risk', 'Nettorisiko') },
      { key: 'residual_impact', label: L('Residual impact', 'Auswirkung nach Behandlung'), type: 'rating' },
      { key: 'residual_score', label: L('Residual score', 'Restrisikowert'), type: 'number', computed: true, list: true },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date', list: true },
    ],
    compute(d) {
      d.score = d.likelihood && d.impact ? d.likelihood * d.impact : null;
      d.residual_score = d.residual_likelihood && d.residual_impact ? d.residual_likelihood * d.residual_impact : null;
    },
  },
  {
    key: 'controls', prefix: 'CTL', icon: 'shield-check', group: 'register',
    label: L('Control', 'Massnahme'), labelPlural: L('Controls', 'Massnahmen (SoA)'),
    description: L('Controls and statement of applicability.', 'Massnahmen und Erklärung zur Anwendbarkeit.'),
    statuses: [o('not_started', 'Not started', 'Nicht begonnen', 'gray'), o('in_progress', 'In progress', 'In Umsetzung', 'amber'), o('implemented', 'Implemented', 'Umgesetzt', 'green'), o('not_applicable', 'Not applicable', 'Nicht anwendbar', 'slate')],
    closedStatuses: ['implemented', 'not_applicable'],
    fields: [
      { key: 'control_id', label: L('Control ID', 'Massnahmen-ID'), type: 'text', list: true },
      { key: 'framework', label: L('Framework', 'Rahmenwerk'), type: 'text' },
      { key: 'theme', label: L('Theme', 'Themenbereich'), type: 'select', list: true, options: [
        o('organizational', 'Organizational', 'Organisatorisch'), o('people', 'People', 'Personenbezogen'), o('physical', 'Physical', 'Physisch'), o('technological', 'Technological', 'Technologisch')] },
      { key: 'description', label: L('Description', 'Beschreibung'), type: 'textarea' },
      { key: 'applicable', label: L('Applicable', 'Anwendbar'), type: 'boolean', section: L('Statement of applicability', 'Erklärung zur Anwendbarkeit') },
      { key: 'justification', label: L('Justification', 'Begründung'), type: 'textarea' },
      { key: 'implementation', label: L('Implementation', 'Umsetzung'), type: 'markdown' },
      { key: 'evidence', label: L('Evidence notes', 'Hinweise zum Nachweis'), type: 'textarea' },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date' },
      { key: 'test_procedure', label: L('How it is tested', 'Wie geprüft wird'), type: 'textarea', section: L('Testing', 'Prüfung'),
        help: L('What the tester checks and what counts as evidence.', 'Was geprüft wird und was als Nachweis gilt.') },
      { key: 'test_frequency', label: L('Test frequency', 'Prüfintervall'), type: 'select', options: TEST_FREQUENCIES.map(([v, en, de]) => o(v, en, de)) },
      { key: 'next_test', label: L('Next test due', 'Nächste Prüfung fällig'), type: 'date', list: true },
      { key: 'last_tested', label: L('Last tested', 'Zuletzt geprüft'), type: 'date', computed: true },
      { key: 'assurance', label: L('Assurance', 'Nachweisstand'), type: 'select', computed: true, list: true, options: [
        o('proven', 'Proven', 'Nachgewiesen', 'green'), o('stale', 'Evidence expired', 'Nachweis abgelaufen', 'amber'), o('failed', 'Test failed', 'Prüfung nicht bestanden', 'red'),
        o('missing', 'No evidence', 'Kein Nachweis', 'gray'), o('not_required', 'Not required', 'Nicht erforderlich', 'slate')] },
    ],
  },
  {
    key: 'evidence', prefix: 'EVD', icon: 'badge-check', group: 'assurance',
    label: L('Evidence', 'Nachweis'), labelPlural: L('Evidence', 'Nachweise'),
    description: L('Dated proof that a control works: test results, samples, reports. Each piece expires.', 'Datierte Belege, dass eine Massnahme wirkt: Prüfergebnisse, Stichproben, Berichte. Jeder Nachweis läuft ab.'),
    statuses: [o('valid', 'Valid', 'Gültig', 'green'), o('expired', 'Expired', 'Abgelaufen', 'amber'), o('withdrawn', 'Withdrawn', 'Zurückgezogen', 'slate')],
    closedStatuses: ['expired', 'withdrawn'],
    fields: [
      { key: 'result', label: L('Result', 'Ergebnis'), type: 'select', required: true, list: true, options: [
        o('pass', 'Passed', 'Bestanden', 'green'), o('partial', 'Passed with findings', 'Bestanden mit Feststellungen', 'amber'), o('fail', 'Failed', 'Nicht bestanden', 'red')] },
      { key: 'method', label: L('Method', 'Methode'), type: 'select', list: true, options: [
        o('test', 'Test', 'Test'), o('inspection', 'Inspection', 'Einsichtnahme'), o('sample', 'Sample', 'Stichprobe'), o('report', 'Report or export', 'Bericht oder Export'),
        o('interview', 'Interview', 'Befragung'), o('automated', 'Automated check', 'Automatische Prüfung')] },
      { key: 'collected_on', label: L('Collected on', 'Erhoben am'), type: 'date', required: true, list: true },
      { key: 'valid_until', label: L('Valid until', 'Gültig bis'), type: 'date', list: true,
        help: L('Left empty, the date follows from the test frequency of the control.', 'Bleibt das Feld leer, ergibt sich das Datum aus dem Prüfintervall der Massnahme.') },
      { key: 'description', label: L('What was checked and found', 'Was geprüft und festgestellt wurde'), type: 'textarea' },
    ],
  },
  {
    key: 'policies', prefix: 'POL', icon: 'file-text', group: 'register',
    label: L('Policy', 'Richtlinie'), labelPlural: L('Policies', 'Richtlinien'),
    description: L('Policies, standards and procedures.', 'Richtlinien, Standards und Verfahren.'),
    statuses: [o('draft', 'Draft', 'Entwurf', 'gray'), o('review', 'In review', 'In Prüfung', 'amber'), o('approved', 'Approved', 'Freigegeben', 'green'), o('retired', 'Retired', 'Zurückgezogen', 'slate')],
    closedStatuses: ['retired'],
    fields: [
      { key: 'doc_type', label: L('Type', 'Typ'), type: 'select', list: true, options: [
        o('policy', 'Policy', 'Richtlinie'), o('standard', 'Standard', 'Standard'), o('procedure', 'Procedure', 'Verfahren'), o('guideline', 'Guideline', 'Leitfaden'), o('record', 'Record', 'Aufzeichnung')] },
      { key: 'version', label: L('Version', 'Version'), type: 'text', list: true },
      { key: 'summary', label: L('Summary', 'Zusammenfassung'), type: 'textarea' },
      { key: 'content', label: L('Content', 'Inhalt'), type: 'markdown' },
      { key: 'approved_on', label: L('Approved on', 'Freigegeben am'), type: 'date' },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date', list: true },
    ],
  },
  {
    key: 'incidents', prefix: 'INC', icon: 'siren', group: 'register',
    label: L('Incident', 'Vorfall'), labelPlural: L('Incidents & accidents', 'Vorfälle & Unfälle'),
    description: L('Security incidents, accidents, near misses and data breaches.', 'Sicherheitsvorfälle, Unfälle, Beinaheereignisse und Datenschutzverletzungen.'),
    statuses: [o('reported', 'Reported', 'Gemeldet', 'red'), o('triage', 'Triage', 'Triage', 'orange'), o('investigating', 'Investigating', 'In Untersuchung', 'amber'), o('contained', 'Contained', 'Eingedämmt', 'blue'), o('resolved', 'Resolved', 'Behoben', 'green'), o('closed', 'Closed', 'Geschlossen', 'gray')],
    closedStatuses: ['resolved', 'closed'],
    fields: [
      { key: 'type', label: L('Type', 'Art'), type: 'select', required: true, list: true, options: [
        o('security', 'Security incident', 'Sicherheitsvorfall'), o('data_breach', 'Data breach', 'Datenschutzverletzung'), o('accident', 'Accident', 'Unfall'),
        o('near_miss', 'Near miss', 'Beinaheereignis'), o('outage', 'Outage', 'Ausfall'), o('physical', 'Physical security', 'Physische Sicherheit'), o('other', 'Other', 'Anderes')] },
      { key: 'severity', label: L('Severity', 'Schweregrad'), type: 'select', required: true, list: true, options: levels },
      { key: 'occurred_at', label: L('Occurred at', 'Zeitpunkt des Ereignisses'), type: 'datetime', list: true },
      { key: 'detected_at', label: L('Detected at', 'Entdeckt am'), type: 'datetime' },
      { key: 'location', label: L('Location', 'Ort'), type: 'text' },
      { key: 'description', label: L('What happened?', 'Was ist passiert?'), type: 'textarea', required: true },
      { key: 'affected', label: L('Affected people, systems or data', 'Betroffene Personen, Systeme oder Daten'), type: 'textarea' },
      { key: 'immediate_actions', label: L('Immediate actions', 'Sofortmassnahmen'), type: 'textarea' },
      { key: 'personal_data', label: L('Personal data involved', 'Personendaten betroffen'), type: 'boolean', section: L('Assessment', 'Beurteilung') },
      { key: 'authority_notified', label: L('Authority notified', 'Behörde informiert'), type: 'boolean' },
      { key: 'root_cause', label: L('Root cause', 'Ursache'), type: 'textarea' },
      { key: 'lessons_learned', label: L('Lessons learned', 'Erkenntnisse'), type: 'textarea' },
      { key: 'resolved_at', label: L('Resolved at', 'Behoben am'), type: 'datetime' },
    ],
  },
  {
    key: 'suppliers', prefix: 'SUP', icon: 'truck', group: 'register',
    label: L('Supplier', 'Lieferant'), labelPlural: L('Suppliers', 'Lieferanten'),
    description: L('Suppliers and their security assessments.', 'Lieferanten und ihre Sicherheitsbeurteilungen.'),
    statuses: [o('onboarding', 'Onboarding', 'In Aufnahme', 'blue'), o('active', 'Active', 'Aktiv', 'green'), o('under_review', 'Under review', 'In Überprüfung', 'amber'), o('offboarded', 'Offboarded', 'Beendet', 'gray')],
    closedStatuses: ['offboarded'],
    fields: [
      { key: 'service', label: L('Service provided', 'Erbrachte Leistung'), type: 'textarea' },
      { key: 'contact_name', label: L('Contact person', 'Kontaktperson'), type: 'text', list: true },
      { key: 'contact_email', label: L('Contact email', 'Kontakt-E-Mail'), type: 'email' },
      { key: 'website', label: L('Website', 'Website'), type: 'url' },
      { key: 'country', label: L('Country', 'Land'), type: 'text' },
      { key: 'criticality', label: L('Criticality', 'Kritikalität'), type: 'select', list: true, options: levels, section: L('Assessment', 'Beurteilung') },
      { key: 'data_access', label: L('Data access', 'Datenzugriff'), type: 'select', list: true, options: [
        o('none', 'None', 'Keiner'), o('internal', 'Internal data', 'Interne Daten'), o('confidential', 'Confidential data', 'Vertrauliche Daten'), o('personal', 'Personal data', 'Personendaten')] },
      { key: 'certifications', label: L('Certifications', 'Zertifizierungen'), type: 'text' },
      { key: 'contract_end', label: L('Contract end', 'Vertragsende'), type: 'date' },
      { key: 'last_assessment', label: L('Last assessment', 'Letzte Beurteilung'), type: 'date' },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date', list: true },
    ],
  },
  {
    key: 'audits', prefix: 'AUD', icon: 'clipboard-check', group: 'assurance',
    label: L('Audit', 'Audit'), labelPlural: L('Audits', 'Audits'),
    description: L('Internal and external audits and reviews.', 'Interne und externe Audits und Überprüfungen.'),
    statuses: [o('planned', 'Planned', 'Geplant', 'blue'), o('in_progress', 'In progress', 'Laufend', 'amber'), o('completed', 'Completed', 'Abgeschlossen', 'green')],
    closedStatuses: ['completed'],
    fields: [
      { key: 'type', label: L('Type', 'Typ'), type: 'select', list: true, options: [
        o('internal', 'Internal audit', 'Internes Audit'), o('external', 'External audit', 'Externes Audit'), o('certification', 'Certification audit', 'Zertifizierungsaudit'),
        o('supplier', 'Supplier audit', 'Lieferantenaudit'), o('management_review', 'Management review', 'Managementbewertung')] },
      { key: 'scope', label: L('Scope', 'Geltungsbereich'), type: 'textarea' },
      { key: 'auditor', label: L('Auditor', 'Auditor'), type: 'text', list: true },
      { key: 'start_date', label: L('Start', 'Beginn'), type: 'date', list: true },
      { key: 'end_date', label: L('End', 'Ende'), type: 'date' },
      { key: 'summary', label: L('Summary', 'Zusammenfassung'), type: 'markdown' },
    ],
  },
  {
    key: 'findings', prefix: 'FND', icon: 'search-x', group: 'assurance',
    label: L('Finding', 'Feststellung'), labelPlural: L('Findings', 'Feststellungen'),
    description: L('Nonconformities, observations and improvements.', 'Abweichungen, Beobachtungen und Verbesserungen.'),
    statuses: [o('open', 'Open', 'Offen', 'red'), o('in_progress', 'In progress', 'In Arbeit', 'amber'), o('resolved', 'Resolved', 'Behoben', 'blue'), o('verified', 'Verified', 'Verifiziert', 'green'), o('closed', 'Closed', 'Geschlossen', 'gray')],
    closedStatuses: ['verified', 'closed'],
    fields: [
      { key: 'type', label: L('Type', 'Typ'), type: 'select', required: true, list: true, options: [
        o('major', 'Major nonconformity', 'Hauptabweichung', 'red'), o('minor', 'Minor nonconformity', 'Nebenabweichung', 'orange'),
        o('observation', 'Observation', 'Beobachtung', 'blue'), o('improvement', 'Opportunity for improvement', 'Verbesserungspotenzial', 'green')] },
      { key: 'description', label: L('Description', 'Beschreibung'), type: 'textarea' },
      { key: 'root_cause', label: L('Root cause', 'Ursache'), type: 'textarea' },
      { key: 'corrective_action', label: L('Corrective action', 'Korrekturmassnahme'), type: 'textarea' },
      { key: 'due_date', label: L('Due date', 'Fällig am'), type: 'date', list: true },
    ],
  },
  {
    key: 'tasks', prefix: 'TSK', icon: 'check-square', group: 'work',
    label: L('Task', 'Aufgabe'), labelPlural: L('Tasks', 'Aufgaben'),
    description: L('Actions, measures and follow-ups.', 'Aufgaben, Massnahmen und Pendenzen.'),
    statuses: [o('open', 'Open', 'Offen', 'blue'), o('in_progress', 'In progress', 'In Arbeit', 'amber'), o('done', 'Done', 'Erledigt', 'green'), o('cancelled', 'Cancelled', 'Abgebrochen', 'gray')],
    closedStatuses: ['done', 'cancelled'],
    fields: [
      { key: 'description', label: L('Description', 'Beschreibung'), type: 'textarea' },
      { key: 'priority', label: L('Priority', 'Priorität'), type: 'select', list: true, options: levels },
      { key: 'due_date', label: L('Due date', 'Fällig am'), type: 'date', list: true },
      { key: 'recurrence', label: L('Repeats', 'Wiederholung'), type: 'select', help: L('When the task is done, the next one is created with the next due date.', 'Sobald die Aufgabe erledigt ist, entsteht die nächste mit dem nächsten Fälligkeitsdatum.'), options: RECURRENCE_OPTIONS.map(([v, en, de]) => o(v, en, de)) },
    ],
  },
];

/**
 * The registers as they are in use: the built-in ones with the fields an administrator added, followed by the
 * registers an administrator created. Both collections are rebuilt in place, so every importer sees changes at once.
 */
export const modules: ModuleDef[] = [];
export const moduleMap = new Map<string, ModuleDef>();
export const builtinKeys = new Set(builtin.map((m) => m.key));
export const builtinPrefixes = new Set(builtin.map((m) => m.prefix));

export function applyCustom(customModules: ModuleDef[] = [], customFields: Record<string, Field[]> = {}): void {
  modules.length = 0;
  moduleMap.clear();
  for (const b of builtin) {
    const extra = (customFields[b.key] ?? []).map((f, i) => ({ ...f, custom: true, ...(i === 0 && !f.section ? { section: L('Additional fields', 'Weitere Angaben') } : {}) }));
    modules.push({ ...b, fields: [...b.fields, ...extra] });
  }
  for (const c of customModules) modules.push({ ...c, custom: true, fields: c.fields.map((f) => ({ ...f, custom: true })) });
  for (const m of modules) moduleMap.set(m.key, m);
  permissionCatalogue.length = 0;
  permissionCatalogue.push(...modules.flatMap((m) => [
    { key: `${m.key}.read`, label: L(`${m.labelPlural.en}: read`, `${m.labelPlural.de}: lesen`) },
    { key: `${m.key}.create`, label: L(`${m.labelPlural.en}: create`, `${m.labelPlural.de}: erfassen`) },
    { key: `${m.key}.update`, label: L(`${m.labelPlural.en}: edit`, `${m.labelPlural.de}: bearbeiten`) },
    { key: `${m.key}.delete`, label: L(`${m.labelPlural.en}: delete`, `${m.labelPlural.de}: löschen`) },
  ]), ...FIXED_PERMISSIONS);
}

export class ValidationError extends Error {
  constructor(public issues: string[]) { super(issues.join('; ')); }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** Validates and normalises the custom data of a record. Unknown keys are dropped. */
export function validateData(mod: ModuleDef, input: Record<string, unknown>, existing?: Record<string, unknown>): Record<string, any> {
  const out: Record<string, any> = { ...(existing || {}) };
  const issues: string[] = [];
  for (const f of mod.fields) {
    if (f.computed) continue;
    if (!(f.key in input)) continue;
    let v = input[f.key];
    if (v === '' || v === undefined) v = null;
    if (v === null) { out[f.key] = null; continue; }
    switch (f.type) {
      case 'number': case 'rating': {
        const n = typeof v === 'string' ? Number(v) : v;
        if (typeof n !== 'number' || !Number.isFinite(n)) issues.push(`${f.key}: must be a number`);
        else if (f.type === 'rating' && (!Number.isInteger(n) || n < 1 || n > 5)) issues.push(`${f.key}: must be between 1 and 5`);
        else out[f.key] = n;
        break;
      }
      case 'boolean':
        if (typeof v !== 'boolean') issues.push(`${f.key}: must be true or false`); else out[f.key] = v;
        break;
      case 'select':
        if (typeof v !== 'string' || !f.options!.some((x) => x.value === v)) issues.push(`${f.key}: must be one of ${f.options!.map((x) => x.value).join(', ')}`);
        else out[f.key] = v;
        break;
      case 'date':
        if (typeof v !== 'string' || !DATE.test(v)) issues.push(`${f.key}: must be a date (YYYY-MM-DD)`); else out[f.key] = v;
        break;
      case 'datetime':
        if (typeof v !== 'string' || !DATETIME.test(v)) issues.push(`${f.key}: must be an ISO date-time`); else out[f.key] = v;
        break;
      case 'email':
        if (typeof v !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) issues.push(`${f.key}: must be an email address`); else out[f.key] = v.trim();
        break;
      case 'url':
        if (typeof v !== 'string' || !/^https?:\/\//i.test(v)) issues.push(`${f.key}: must be an http(s) URL`); else out[f.key] = v.trim();
        break;
      default:
        if (typeof v !== 'string') issues.push(`${f.key}: must be text`);
        else if (v.length > 100_000) issues.push(`${f.key}: too long`);
        else out[f.key] = v;
    }
  }
  if (!existing) {
    for (const f of mod.fields) if (f.required && (out[f.key] === null || out[f.key] === undefined)) issues.push(`${f.key}: is required`);
  } else {
    for (const f of mod.fields) if (f.required && f.key in input && out[f.key] === null) issues.push(`${f.key}: is required`);
  }
  if (issues.length) throw new ValidationError(issues);
  mod.compute?.(out);
  return out;
}

/** Rights that do not belong to one register. */
const FIXED_PERMISSIONS: { key: string; label: Label }[] = [
  { key: 'risks.accept', label: L('Risks: accept formally', 'Risiken: formell akzeptieren') },
  { key: 'forms.read', label: L('Forms: read', 'Formulare: lesen') },
  { key: 'forms.manage', label: L('Forms: build and send', 'Formulare: erstellen und versenden') },
  { key: 'workflows.read', label: L('Workflows: read', 'Workflows: lesen') },
  { key: 'workflows.manage', label: L('Workflows: manage', 'Workflows: verwalten') },
  { key: 'frameworks.read', label: L('Frameworks: read', 'Rahmenwerke: lesen') },
  { key: 'frameworks.manage', label: L('Frameworks: map and assess', 'Rahmenwerke: zuordnen und bewerten') },
  { key: 'kpis.read', label: L('KPIs: read', 'Kennzahlen: lesen') },
  { key: 'kpis.manage', label: L('KPIs: define and record', 'Kennzahlen: definieren und erfassen') },
  { key: 'acknowledgements.read', label: L('Acknowledgements: read', 'Kenntnisnahmen: lesen') },
  { key: 'acknowledgements.manage', label: L('Acknowledgements: start and close campaigns', 'Kenntnisnahmen: Kampagnen starten und schliessen') },
  { key: 'reports.read', label: L('Reports: read', 'Berichte: lesen') },
  { key: 'reports.write', label: L('Reports: create, fill in and publish', 'Berichte: erstellen, ausfüllen und veröffentlichen') },
  { key: 'reports.design', label: L('Reports: design report types', 'Berichte: Berichtstypen gestalten') },
  { key: 'audit.read', label: L('Audit log: read', 'Audit-Log: lesen') },
  { key: 'admin.users', label: L('Administer users, groups and roles', 'Benutzer, Gruppen und Rollen verwalten') },
  { key: 'admin.settings', label: L('Administer settings, registers and fields', 'Einstellungen, Register und Felder verwalten') },
];

/** Permission catalogue: per-register rights plus the fixed ones. Rebuilt by applyCustom. */
export const permissionCatalogue: { key: string; label: Label }[] = [];

applyCustom();
