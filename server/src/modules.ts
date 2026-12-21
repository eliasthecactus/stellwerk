import { one } from './db.js';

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
  /** Further checks of the data, after the field types. Returns what is wrong. */
  validate?: (data: Record<string, any>) => string[];
  /**
   * Statuses only an action may set (an approval with a sealed decision), never an edit. While a record is in one of
   * `resetFrom`, a change to one of `resetFields` sends it back to `resetTo`: what was approved is no longer what it says.
   */
  guard?: { statuses: string[]; resetFrom: string[]; resetFields: string[]; resetTo: string };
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
        o('policy', 'Policy', 'Richtlinie'), o('standard', 'Standard', 'Standard'), o('procedure', 'Procedure', 'Verfahren'), o('guideline', 'Guideline', 'Leitfaden'), o('record', 'Record', 'Aufzeichnung'),
        o('scope', 'ISMS scope', 'Geltungsbereich des ISMS')] },
      { key: 'version', label: L('Version', 'Version'), type: 'text', list: true },
      { key: 'summary', label: L('Summary', 'Zusammenfassung'), type: 'textarea' },
      { key: 'content', label: L('Content', 'Inhalt'), type: 'markdown' },
      { key: 'approved_on', label: L('Approved on', 'Freigegeben am'), type: 'date' },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date', list: true },
    ],
  },
  {
    key: 'exceptions', prefix: 'EXC', icon: 'key-round', group: 'register',
    label: L('Exception', 'Ausnahme'), labelPlural: L('Exceptions', 'Ausnahmen'),
    description: L('Approved deviations from a policy or control, with a reason, compensating measures and an end date.', 'Genehmigte Abweichungen von einer Richtlinie oder Massnahme, mit Begründung, kompensierenden Massnahmen und Enddatum.'),
    statuses: [o('requested', 'Requested', 'Beantragt', 'amber'), o('approved', 'Approved', 'Genehmigt', 'green'), o('rejected', 'Rejected', 'Abgelehnt', 'red'),
      o('expired', 'Expired', 'Abgelaufen', 'gray'), o('revoked', 'Revoked', 'Widerrufen', 'slate'), o('closed', 'Closed', 'Abgeschlossen', 'gray')],
    closedStatuses: ['rejected', 'expired', 'revoked', 'closed'],
    guard: { statuses: ['approved', 'rejected'], resetFrom: ['approved'], resetFields: ['description', 'reason', 'scope', 'compensating', 'valid_from', 'valid_until', 'risk_level'], resetTo: 'requested' },
    fields: [
      { key: 'description', label: L('What deviates from what', 'Was wovon abweicht'), type: 'textarea', required: true, help: L('Link the policies and controls it deviates from with the relation "exempts".', 'Verknüpfen Sie die Richtlinien und Massnahmen, von denen abgewichen wird, mit der Beziehung "nimmt aus".') },
      { key: 'reason', label: L('Why it is needed', 'Weshalb sie nötig ist'), type: 'textarea', required: true },
      { key: 'scope', label: L('Systems, people or sites concerned', 'Betroffene Systeme, Personen oder Standorte'), type: 'text' },
      { key: 'compensating', label: L('Compensating measures', 'Kompensierende Massnahmen'), type: 'textarea' },
      { key: 'requested_by', label: L('Requested by', 'Beantragt von'), type: 'text', list: true },
      { key: 'risk_level', label: L('Risk', 'Risiko'), type: 'select', list: true, options: levels, help: L('With high or critical, link the risk the exception leaves open.', 'Bei hoch oder kritisch verknüpfen Sie das Risiko, das die Ausnahme offen lässt.') },
      { key: 'valid_from', label: L('Valid from', 'Gültig ab'), type: 'date', section: L('Validity', 'Gültigkeit') },
      { key: 'valid_until', label: L('Valid until', 'Gültig bis'), type: 'date', required: true, list: true, help: L('Every exception ends. Renew it when it is still needed.', 'Jede Ausnahme endet. Erneuern Sie sie, wenn sie weiter nötig ist.') },
    ],
    validate: (d) => (isDate(d.valid_from) && isDate(d.valid_until) && d.valid_until < d.valid_from ? ['valid_until: must not be before valid_from'] : []),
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
      { key: 'reassessment', label: L('Reassessment', 'Neubeurteilung'), type: 'select', section: L('Reassessment cycle', 'Zyklus der Neubeurteilung'), options: [
        o('half_yearly', 'Every six months', 'Halbjährlich'), o('yearly', 'Every year', 'Jährlich'), o('two_years', 'Every two years', 'Alle zwei Jahre'), o('three_years', 'Every three years', 'Alle drei Jahre')],
        help: L('30 days before the next review a task goes to the owner. When it is done, the next review moves on by this cycle.', '30 Tage vor der nächsten Überprüfung geht eine Aufgabe an die verantwortliche Person. Ist sie erledigt, rückt die nächste Überprüfung um diesen Zyklus weiter.') },
      { key: 'reassessment_send', label: L('Send the questionnaire automatically', 'Fragebogen automatisch senden'), type: 'boolean',
        help: L('The form last sent to this supplier goes to the contact email again, without anybody looking at it first.', 'Das zuletzt an diesen Lieferanten gesendete Formular geht erneut an die Kontakt-E-Mail, ohne dass es vorher jemand ansieht.') },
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
    key: 'objectives', prefix: 'OBJ', icon: 'target', group: 'register',
    label: L('Security objective', 'Sicherheitsziel'), labelPlural: L('Security objectives', 'Sicherheitsziele'),
    description: L('What the ISMS is to achieve, how it is measured and by when.', 'Was das ISMS erreichen soll, woran es gemessen wird und bis wann.'),
    statuses: [o('planned', 'Planned', 'Geplant', 'gray'), o('on_track', 'On track', 'Auf Kurs', 'blue'), o('at_risk', 'At risk', 'Gefährdet', 'amber'), o('achieved', 'Achieved', 'Erreicht', 'green'), o('missed', 'Missed', 'Verfehlt', 'red'), o('dropped', 'Dropped', 'Aufgegeben', 'slate')],
    closedStatuses: ['achieved', 'missed', 'dropped'],
    fields: [
      { key: 'description', label: L('Objective', 'Ziel'), type: 'textarea', help: L('What is to be achieved and why it matters.', 'Was erreicht werden soll und weshalb es wichtig ist.') },
      { key: 'measure', label: L('Measured by', 'Gemessen an'), type: 'text', list: true, help: L('The KPI or figure that shows progress.', 'Die Kennzahl, die den Fortschritt zeigt.') },
      { key: 'baseline', label: L('Starting value', 'Ausgangswert'), type: 'text' },
      { key: 'target', label: L('Target value', 'Zielwert'), type: 'text', list: true },
      { key: 'current', label: L('Current value', 'Aktueller Wert'), type: 'text', list: true },
      { key: 'resources', label: L('What it needs', 'Was es braucht'), type: 'textarea', help: L('People, budget and means.', 'Personen, Budget und Mittel.') },
      { key: 'due_date', label: L('To be achieved by', 'Zu erreichen bis'), type: 'date', list: true },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date' },
    ],
  },
  {
    key: 'context_issues', prefix: 'ISS', icon: 'landmark', group: 'register',
    label: L('Issue', 'Thema'), labelPlural: L('Internal and external issues', 'Interne und externe Themen'),
    description: L('What inside and outside the organisation affects what the ISMS can achieve (ISO/IEC 27001, 4.1).', 'Was innerhalb und ausserhalb der Organisation beeinflusst, was das ISMS erreichen kann (ISO/IEC 27001, 4.1).'),
    statuses: [o('active', 'Active', 'Aktiv', 'blue'), o('monitoring', 'Monitoring', 'Beobachten', 'amber'), o('closed', 'Closed', 'Erledigt', 'gray')],
    closedStatuses: ['closed'],
    fields: [
      { key: 'kind', label: L('Internal or external', 'Intern oder extern'), type: 'select', required: true, list: true, options: [o('internal', 'Internal', 'Intern'), o('external', 'External', 'Extern')] },
      { key: 'category', label: L('Category', 'Kategorie'), type: 'select', list: true, options: [
        o('political', 'Political', 'Politisch'), o('economic', 'Economic', 'Wirtschaftlich'), o('social', 'Social', 'Gesellschaftlich'), o('technological', 'Technological', 'Technologisch'),
        o('legal', 'Legal', 'Rechtlich'), o('environmental', 'Environmental', 'Umwelt'), o('organisational', 'Organisational', 'Organisatorisch'), o('people', 'People', 'Personal')] },
      { key: 'description', label: L('Description', 'Beschreibung'), type: 'textarea' },
      { key: 'effect', label: L('Effect on the ISMS', 'Wirkung auf das ISMS'), type: 'textarea', help: L('How it helps or hinders the intended outcomes.', 'Wie es die beabsichtigten Ergebnisse fördert oder behindert.') },
      { key: 'response', label: L('What the ISMS does about it', 'Was das ISMS dagegen tut'), type: 'textarea', help: L('Link the risks it raises with the relation "affects".', 'Verknüpfen Sie die Risiken, die daraus entstehen, mit der Beziehung "betrifft".') },
      { key: 'relevance', label: L('Relevance', 'Bedeutung'), type: 'select', list: true, options: levels },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date', list: true },
    ],
  },
  {
    key: 'interested_parties', prefix: 'IPT', icon: 'users', group: 'register',
    label: L('Interested party', 'Interessierte Partei'), labelPlural: L('Interested parties', 'Interessierte Parteien'),
    description: L('Who has a stake in information security, what they need and which of it the ISMS addresses (ISO/IEC 27001, 4.2).', 'Wer ein Interesse an der Informationssicherheit hat, was sie brauchen und was davon das ISMS abdeckt (ISO/IEC 27001, 4.2).'),
    statuses: [o('active', 'Active', 'Aktiv', 'blue'), o('inactive', 'Inactive', 'Inaktiv', 'gray')],
    closedStatuses: ['inactive'],
    fields: [
      { key: 'kind', label: L('Kind', 'Art'), type: 'select', list: true, options: [
        o('customer', 'Customer', 'Kunde'), o('employee', 'Employees', 'Mitarbeitende'), o('management', 'Management', 'Geschäftsleitung'), o('owner', 'Owners and shareholders', 'Eigentümer und Aktionäre'),
        o('authority', 'Authority', 'Behörde'), o('regulator', 'Regulator or supervisor', 'Aufsicht'), o('supplier', 'Supplier', 'Lieferant'), o('partner', 'Partner', 'Partner'),
        o('insurer', 'Insurer', 'Versicherung'), o('public', 'Public', 'Öffentlichkeit'), o('other', 'Other', 'Andere')] },
      { key: 'needs', label: L('Needs and expectations', 'Bedürfnisse und Erwartungen'), type: 'textarea' },
      { key: 'addressed', label: L('Addressed by the ISMS', 'Durch das ISMS abgedeckt'), type: 'select', list: true, options: [
        o('fully', 'Fully', 'Vollständig', 'green'), o('partly', 'Partly', 'Teilweise', 'amber'), o('not', 'Not addressed', 'Nicht abgedeckt', 'gray')] },
      { key: 'how_addressed', label: L('How, or why not', 'Wie, oder weshalb nicht'), type: 'textarea', help: L('Through which controls, policies or contracts. Link them as well.', 'Durch welche Massnahmen, Richtlinien oder Verträge. Verknüpfen Sie diese zusätzlich.') },
      { key: 'influence', label: L('Influence', 'Einfluss'), type: 'rating' },
      { key: 'interest', label: L('Interest', 'Interesse'), type: 'rating' },
      { key: 'contact', label: L('Contact', 'Kontakt'), type: 'text' },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date' },
    ],
  },
  {
    key: 'obligations', prefix: 'OBL', icon: 'gavel', group: 'register',
    label: L('Obligation', 'Verpflichtung'), labelPlural: L('Legal and contractual obligations', 'Rechtliche und vertragliche Verpflichtungen'),
    description: L('Laws, regulations and contracts the organisation must meet, whether they apply and how well (ISO/IEC 27001, A.5.31).', 'Gesetze, Vorschriften und Verträge, welche die Organisation einhalten muss, ob sie gelten und wie gut (ISO/IEC 27001, A.5.31).'),
    statuses: [o('identified', 'Identified', 'Erfasst', 'gray'), o('applicable', 'Applicable', 'Anwendbar', 'blue'), o('not_applicable', 'Not applicable', 'Nicht anwendbar', 'slate'), o('retired', 'Retired', 'Ausser Kraft', 'gray')],
    closedStatuses: ['not_applicable', 'retired'],
    fields: [
      { key: 'kind', label: L('Kind', 'Art'), type: 'select', required: true, list: true, options: [
        o('law', 'Law', 'Gesetz'), o('ordinance', 'Ordinance', 'Verordnung'), o('regulation', 'Regulation or supervisory rule', 'Aufsichtsrecht'), o('contract', 'Contract', 'Vertrag'),
        o('licence', 'Licence', 'Lizenz'), o('standard', 'Standard', 'Standard'), o('internal', 'Internal requirement', 'Interne Vorgabe')] },
      { key: 'jurisdiction', label: L('Jurisdiction', 'Geltungsgebiet'), type: 'text', help: L('For example CH, EU or a canton.', 'Zum Beispiel CH, EU oder ein Kanton.') },
      { key: 'reference', label: L('Reference', 'Fundstelle'), type: 'text', list: true, help: L('SR number, article or contract number.', 'SR-Nummer, Artikel oder Vertragsnummer.') },
      { key: 'url', label: L('Source', 'Quelle'), type: 'url' },
      { key: 'summary', label: L('What it requires', 'Was sie verlangt'), type: 'textarea' },
      { key: 'applicability_reason', label: L('Why it applies or not', 'Weshalb sie gilt oder nicht'), type: 'textarea', section: L('Applicability and compliance', 'Anwendbarkeit und Einhaltung') },
      { key: 'framework_key', label: L('Framework in Stellwerk', 'Rahmenwerk in Stellwerk'), type: 'text', help: L('The key of a framework that holds its requirements, for example revdsg or nis2. Its coverage is then shown here.', 'Der Schlüssel eines Rahmenwerks mit ihren Anforderungen, zum Beispiel revdsg oder nis2. Dessen Abdeckung wird dann hier gezeigt.') },
      { key: 'compliance', label: L('Compliance', 'Einhaltung'), type: 'select', list: true, options: [
        o('compliant', 'Compliant', 'Eingehalten', 'green'), o('partly', 'Partly compliant', 'Teilweise eingehalten', 'amber'), o('not_compliant', 'Not compliant', 'Nicht eingehalten', 'red'), o('not_assessed', 'Not assessed', 'Nicht beurteilt', 'gray')] },
      { key: 'last_assessed', label: L('Last assessed', 'Zuletzt beurteilt'), type: 'date' },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date', list: true },
    ],
    validate: (d) => {
      const key = typeof d.framework_key === 'string' ? d.framework_key.trim() : '';
      if (!key) return [];
      d.framework_key = key;
      return one('SELECT 1 FROM frameworks WHERE key = ?', key) ? [] : [`framework_key: there is no framework with the key ${key}`];
    },
  },
  {
    key: 'bia', prefix: 'BIA', icon: 'life-buoy', group: 'register',
    label: L('Business impact analysis', 'Business-Impact-Analyse'), labelPlural: L('Business impact analyses', 'Business-Impact-Analysen'),
    description: L('Per process: what an outage costs and how fast it must be back.', 'Pro Prozess: was ein Ausfall kostet und wie schnell er wieder laufen muss.'),
    statuses: [o('draft', 'Draft', 'Entwurf', 'gray'), o('approved', 'Approved', 'Freigegeben', 'green'), o('outdated', 'Outdated', 'Veraltet', 'amber'), o('retired', 'Retired', 'Ausser Betrieb', 'slate')],
    closedStatuses: ['retired'],
    fields: [
      { key: 'description', label: L('Process or service', 'Prozess oder Dienst'), type: 'textarea' },
      { key: 'criticality', label: L('Criticality', 'Kritikalität'), type: 'select', list: true, options: levels },
      { key: 'impact', label: L('Impact of an outage', 'Auswirkung eines Ausfalls'), type: 'textarea', help: L('Financial, legal, operational and on reputation, over time.', 'Finanziell, rechtlich, betrieblich und auf den Ruf, im Zeitverlauf.') },
      { key: 'mtd_hours', label: L('MTD (hours)', 'MTD (Stunden)'), type: 'number', list: true, section: L('Recovery objectives', 'Wiederanlaufziele'),
        help: L('Maximum tolerable downtime: after this the damage is no longer acceptable.', 'Maximal tolerierbare Ausfallzeit: Danach ist der Schaden nicht mehr tragbar.') },
      { key: 'rto_hours', label: L('RTO (hours)', 'RTO (Stunden)'), type: 'number', list: true,
        help: L('Recovery time objective: when it is to run again. Not longer than the MTD.', 'Wiederanlaufzeit: wann es wieder laufen soll. Nicht länger als die MTD.') },
      { key: 'rpo_hours', label: L('RPO (hours)', 'RPO (Stunden)'), type: 'number', list: true,
        help: L('Recovery point objective: how much data may be lost at most.', 'Maximal tolerierbarer Datenverlust.') },
      { key: 'objectives_met', label: L('Recovery objectives', 'Wiederanlaufziele'), type: 'select', computed: true, list: true, options: [
        o('consistent', 'Consistent', 'Stimmig', 'green'), o('rto_over_mtd', 'RTO longer than MTD', 'RTO länger als MTD', 'red'), o('incomplete', 'Incomplete', 'Unvollständig', 'gray')] },
      { key: 'dependencies', label: L('Depends on', 'Abhängig von'), type: 'textarea', help: L('Systems, suppliers, people and sites. Link the assets and suppliers as well.', 'Systeme, Lieferanten, Personen und Standorte. Verknüpfen Sie zusätzlich die Assets und Lieferanten.') },
      { key: 'workaround', label: L('Emergency operation', 'Notbetrieb'), type: 'textarea' },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date', list: true },
    ],
    compute: (d) => {
      const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
      const mtd = n(d.mtd_hours), rto = n(d.rto_hours);
      d.objectives_met = mtd === null || rto === null || n(d.rpo_hours) === null ? 'incomplete' : rto > mtd ? 'rto_over_mtd' : 'consistent';
    },
  },
  {
    key: 'corrective_actions', prefix: 'CAP', icon: 'wrench', group: 'assurance',
    label: L('Corrective action', 'Korrekturmassnahme'), labelPlural: L('Corrective actions', 'Korrekturmassnahmen'),
    description: L('From nonconformity to proof that the fix worked: cause, correction, action, effectiveness.', 'Von der Abweichung bis zum Beleg, dass die Korrektur gewirkt hat: Ursache, Korrektur, Massnahme, Wirksamkeit.'),
    statuses: [o('open', 'Open', 'Offen', 'red'), o('analysis', 'Cause analysis', 'Ursachenanalyse', 'orange'), o('in_progress', 'In progress', 'In Umsetzung', 'amber'), o('implemented', 'Implemented', 'Umgesetzt', 'blue'),
      o('effective', 'Effective', 'Wirksam', 'green'), o('not_effective', 'Not effective', 'Nicht wirksam', 'red'), o('closed', 'Closed', 'Geschlossen', 'gray')],
    closedStatuses: ['effective', 'closed'],
    fields: [
      { key: 'source', label: L('Source', 'Herkunft'), type: 'select', list: true, options: [
        o('audit', 'Audit finding', 'Auditfeststellung'), o('incident', 'Incident', 'Vorfall'), o('management_review', 'Management review', 'Managementbewertung'),
        o('risk', 'Risk assessment', 'Risikobeurteilung'), o('complaint', 'Complaint', 'Reklamation'), o('other', 'Other', 'Anderes')] },
      { key: 'description', label: L('Nonconformity', 'Abweichung'), type: 'textarea', help: L('What was found, and against which requirement.', 'Was festgestellt wurde und gegen welche Anforderung.') },
      { key: 'correction', label: L('Correction', 'Sofortkorrektur'), type: 'textarea', help: L('What was done at once to contain it.', 'Was sofort getan wurde, um die Abweichung einzudämmen.') },
      { key: 'root_cause', label: L('Root cause', 'Ursache'), type: 'textarea', help: L('Why it happened, and whether it can happen elsewhere.', 'Weshalb es geschah und ob es andernorts auch geschehen kann.') },
      { key: 'action', label: L('Corrective action', 'Korrekturmassnahme'), type: 'textarea', help: L('What removes the cause, so it does not happen again.', 'Was die Ursache beseitigt, damit es nicht wieder geschieht.') },
      { key: 'due_date', label: L('To be implemented by', 'Umzusetzen bis'), type: 'date', list: true },
      { key: 'review_date', label: L('Effectiveness check on', 'Wirksamkeitsprüfung am'), type: 'date', list: true, section: L('Effectiveness', 'Wirksamkeit') },
      { key: 'effectiveness', label: L('Result of the check', 'Ergebnis der Prüfung'), type: 'select', list: true, options: [
        o('effective', 'Effective', 'Wirksam', 'green'), o('partly', 'Partly effective', 'Teilweise wirksam', 'amber'), o('not_effective', 'Not effective', 'Nicht wirksam', 'red')] },
      { key: 'effectiveness_notes', label: L('How it was checked', 'Wie geprüft wurde'), type: 'textarea' },
    ],
  },
  {
    key: 'audit_programme', prefix: 'APG', icon: 'calendar', group: 'assurance',
    label: L('Audit programme item', 'Auditprogramm-Eintrag'), labelPlural: L('Audit programme', 'Auditprogramm'),
    description: L('Which areas are audited how often, when last and when next.', 'Welche Bereiche wie oft auditiert werden, wann zuletzt und wann wieder.'),
    statuses: [o('planned', 'Planned', 'Geplant', 'blue'), o('scheduled', 'Scheduled', 'Terminiert', 'amber'), o('done', 'Done for this cycle', 'In diesem Zyklus erledigt', 'green'), o('dropped', 'Dropped', 'Gestrichen', 'slate')],
    closedStatuses: ['dropped'],
    fields: [
      { key: 'description', label: L('Area and scope', 'Bereich und Umfang'), type: 'textarea', help: L('The process, site, system or clauses to be audited.', 'Der Prozess, Standort, das System oder die Kapitel, die auditiert werden.') },
      { key: 'criteria', label: L('Audit criteria', 'Auditkriterien'), type: 'text', list: true, help: L('For example ISO/IEC 27001 clauses 4 to 10, or a policy.', 'Zum Beispiel ISO/IEC 27001 Kapitel 4 bis 10 oder eine Richtlinie.') },
      { key: 'type', label: L('Type', 'Typ'), type: 'select', list: true, options: [
        o('internal', 'Internal audit', 'Internes Audit'), o('external', 'External audit', 'Externes Audit'), o('supplier', 'Supplier audit', 'Lieferantenaudit'), o('management_review', 'Management review', 'Managementbewertung')] },
      { key: 'frequency', label: L('Frequency', 'Rhythmus'), type: 'select', list: true, options: [
        o('yearly', 'Every year', 'Jährlich'), o('two_years', 'Every two years', 'Alle zwei Jahre'), o('three_years', 'Every three years', 'Alle drei Jahre'), o('on_demand', 'When needed', 'Bei Bedarf')] },
      { key: 'reason', label: L('Why this frequency', 'Begründung des Rhythmus'), type: 'textarea', help: L('Importance of the area, changes and results of earlier audits.', 'Bedeutung des Bereichs, Änderungen und Ergebnisse früherer Audits.') },
      { key: 'auditor', label: L('Auditor', 'Auditor'), type: 'text', help: L('Somebody who does not audit their own work.', 'Jemand, der nicht die eigene Arbeit auditiert.') },
      { key: 'last_audit', label: L('Last audited', 'Zuletzt auditiert'), type: 'date', list: true },
      { key: 'due_date', label: L('Next audit', 'Nächstes Audit'), type: 'date', list: true },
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

/**
 * Built-in registers that a register created in the interface already stands in for: it has the same key or the
 * same prefix, because it was made before the built-in one came with an update. The own register stays and keeps
 * its records; the built-in one is left out on that installation.
 */
export const shadowedBuiltins: string[] = [];

export function applyCustom(customModules: ModuleDef[] = [], customFields: Record<string, Field[]> = {}): void {
  modules.length = 0;
  moduleMap.clear();
  shadowedBuiltins.length = 0;
  for (const b of builtin) {
    if (customModules.some((c) => c.key === b.key || c.prefix === b.prefix)) { shadowedBuiltins.push(b.key); continue; }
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
/** A day that exists: 2026-02-30 and 2026-99-99 have the right shape and are not dates. */
export const isDate = (v: unknown): v is string => {
  if (typeof v !== 'string' || !DATE.test(v)) return false;
  const d = new Date(v + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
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
        if (!isDate(v)) issues.push(`${f.key}: must be a date (YYYY-MM-DD)`); else out[f.key] = v;
        break;
      case 'datetime':
        if (typeof v !== 'string' || !DATETIME.test(v) || Number.isNaN(Date.parse(v))) issues.push(`${f.key}: must be an ISO date-time`); else out[f.key] = v;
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
  if (!issues.length && mod.validate) issues.push(...mod.validate(out));
  if (issues.length) throw new ValidationError(issues);
  mod.compute?.(out);
  return out;
}

/** Rights that do not belong to one register. */
const FIXED_PERMISSIONS: { key: string; label: Label }[] = [
  { key: 'risks.accept', label: L('Risks: accept formally', 'Risiken: formell akzeptieren') },
  { key: 'exceptions.approve', label: L('Exceptions: approve or reject', 'Ausnahmen: genehmigen oder ablehnen') },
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
