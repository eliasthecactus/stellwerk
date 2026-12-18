/**
 * Report types that ship with the product. They are ordinary types: people duplicate them and change the copy.
 * Texts are given in both languages and a report shows the one it was created in.
 */
import type { Label } from './modules.js';

const L = (en: string, de: string): Label => ({ en, de });
let n = 0;
const b = (type: string, x: number, y: number, w: number, h: number, options: Record<string, any> = {}, title?: Label) => ({ id: `b${++n}`, type, x, y, w, h, title: title ?? '', options });
const page = (title: Label | '', blocks: any[], hideIfEmpty = false) => ({ id: `p${++n}`, title, hideIfEmpty, blocks });
const footer = { text: L('{{org}} · Confidential', '{{org}} · Vertraulich'), pageNumbers: true, period: true };

const summary = { key: 'summary', label: L('Management summary', 'Management Summary'), type: 'longtext', help: L('Three to five sentences for the board: where we stand and what changed.', 'Drei bis fünf Sätze für den Verwaltungsrat: Wo stehen wir, was hat sich verändert.') };
const highlight = { key: 'highlight', label: L('Headline', 'Kernaussage'), type: 'text', help: L('One sentence the reader should remember.', 'Ein Satz, der hängen bleiben soll.') };
const topRisks = { key: 'top_risks', label: L('Top risks', 'Top-Risiken'), type: 'records', module: 'risks', limit: 8, help: L('Leave empty to show the highest open risks.', 'Leer lassen, um die höchsten offenen Risiken zu zeigen.') };
const threats = { key: 'threats', label: L('Threat landscape', 'Bedrohungslage'), type: 'list', columns: [
  { key: 'topic', label: L('Topic', 'Thema'), type: 'text' }, { key: 'detail', label: L('What we see', 'Beobachtung'), type: 'longtext' }, { key: 'trend', label: L('Trend', 'Trend'), type: 'choice', options: ['↑', '→', '↓'] }] };
const initiatives = { key: 'initiatives', label: L('Initiatives', 'Initiativen'), type: 'list', columns: [
  { key: 'name', label: L('Initiative', 'Initiative'), type: 'text' }, { key: 'status', label: L('Status', 'Status'), type: 'choice', options: ['On track', 'At risk', 'Delayed', 'Not started', 'Done'] },
  { key: 'progress', label: L('Progress %', 'Fortschritt %'), type: 'number' }, { key: 'note', label: L('Note', 'Bemerkung'), type: 'longtext' }] };
const decisions = { key: 'decisions', label: L('Decisions required', 'Benötigte Entscheide'), type: 'list', columns: [
  { key: 'decision', label: L('Decision', 'Entscheid'), type: 'text' }, { key: 'rationale', label: L('Rationale', 'Begründung'), type: 'longtext' }, { key: 'impact', label: L('Impact', 'Auswirkung'), type: 'longtext' }] };
const outlook = { key: 'outlook', label: L('Outlook', 'Ausblick'), type: 'longtext' };
const tile = (x: number, y: number, metric: string, w = 3, h = 2) => b('stat', x, y, w, h, { source: 'metric', metric, compare: true });
const incidentsInPeriod = (x: number, y: number, w: number, h: number) => b('records', x, y, w, h, { module: 'incidents', scope: 'period', dateField: 'occurred_at', columns: ['ref', 'title', 'severity', 'status', 'lessons_learned'], sort: 'occurred_at', dir: 'desc', overflow: 'continue' }, L('Incidents in the period', 'Vorfälle im Zeitraum'));

const board = {
  key: 'board-report', name: 'Board report', description: 'Slides for the board of directors: summary, top risks, KPIs, incidents, maturity, initiatives and decisions.',
  definition: {
    format: 'slide', header: { logo: true, title: true }, footer, fields: [highlight, summary, topRisks, threats, initiatives, decisions, outlook],
    pages: [
      page('', [b('heading', 0, 2, 12, 2, { text: '{{title}}', size: 'xl' }), b('text', 0, 4, 12, 1, { text: L('{{org}} · Reporting period {{period}}', '{{org}} · Berichtszeitraum {{period}}') })]),
      page(L('Summary', 'Zusammenfassung'), [
        b('callout', 0, 0, 12, 1, { text: '{{highlight}}', tone: 'accent' }), b('field', 0, 1, 7, 7, { field: 'summary', overflow: 'continue' }),
        tile(7, 1, 'risks_high', 5), tile(7, 3, 'incidents_serious', 5), tile(7, 5, 'controls_proven', 5)]),
      page(L('Top risks', 'Top-Risiken'), [
        b('riskMatrix', 0, 0, 5, 8, { source: 'field', field: 'top_risks', basis: 'residual' }),
        b('riskTable', 5, 0, 7, 8, { source: 'field', field: 'top_risks', basis: 'residual', show: { rating: true, movement: true, plan: true, owner: true }, overflow: 'continue' })]),
      page(L('How the risks moved', 'Entwicklung der Risiken'), [
        tile(0, 0, 'risks_open'), tile(3, 0, 'risks_high'), tile(6, 0, 'risks_new'), b('chart', 9, 0, 3, 3, { kind: 'donut', source: 'records_group', module: 'risks', scope: 'open', groupBy: 'treatment' }, L('By treatment', 'Nach Behandlung')),
        b('riskMovement', 0, 2, 9, 6, { basis: 'residual' })]),
      page(L('Key figures', 'Kennzahlen'), [b('kpis', 0, 0, 12, 8, { display: 'tiles', overflow: 'continue' })], true),
      page(L('Incidents', 'Vorfälle'), [
        tile(0, 0, 'incidents', 3), tile(0, 2, 'incidents_serious', 3),
        b('chart', 0, 4, 3, 4, { kind: 'bar', source: 'records_time', module: 'incidents', dateField: 'occurred_at', interval: 'quarter', lookback: 365 }, L('Last four quarters', 'Letzte vier Quartale')),
        incidentsInPeriod(3, 0, 9, 8)]),
      page(L('Threat landscape', 'Bedrohungslage'), [b('field', 0, 0, 12, 8, { field: 'threats', overflow: 'continue' })], true),
      page(L('Maturity and assurance', 'Reifegrad und Nachweise'), [
        b('maturity', 0, 0, 7, 8, { framework: 'ikt-minimalstandard', level: 'functions' }, L('IKT-Minimalstandard', 'IKT-Minimalstandard')),
        b('assurance', 7, 0, 5, 4, { kind: 'controls' }, L('Controls proven by evidence', 'Massnahmen mit Nachweis')),
        b('assurance', 7, 4, 5, 4, { kind: 'acknowledgements' }, L('Policy acknowledgement', 'Kenntnisnahme von Richtlinien'))]),
      page(L('Initiatives', 'Initiativen'), [b('field', 0, 0, 12, 8, { field: 'initiatives', overflow: 'continue' })], true),
      page(L('Decisions and outlook', 'Entscheide und Ausblick'), [
        b('field', 0, 0, 7, 8, { field: 'decisions', overflow: 'continue', showLabel: true }), b('field', 7, 0, 5, 8, { field: 'outlook', overflow: 'continue', showLabel: true })]),
    ],
  },
};

const brief = {
  key: 'board-brief', name: 'Board brief', description: 'Two pages for reading: headline, key figures, the risk picture and the decisions needed.',
  definition: {
    format: 'a4p', header: { logo: true, title: true }, footer, fields: [highlight, summary, topRisks, decisions, outlook],
    pages: [
      page(L('{{title}}', '{{title}}'), [
        b('callout', 0, 0, 12, 1, { text: '{{highlight}}', tone: 'accent' }),
        tile(0, 1, 'risks_high', 3, 1), tile(3, 1, 'incidents_serious', 3, 1), tile(6, 1, 'controls_proven', 3, 1), tile(9, 1, 'maturity', 3, 1),
        b('field', 0, 2, 12, 3, { field: 'summary', overflow: 'clip' }),
        b('riskMatrix', 0, 5, 5, 7, { source: 'field', field: 'top_risks', basis: 'residual' }, L('Top risks', 'Top-Risiken')),
        b('riskTable', 5, 5, 7, 7, { source: 'field', field: 'top_risks', basis: 'residual', show: { rating: true, movement: true, owner: true }, overflow: 'clip' })]),
      page(L('Development and decisions', 'Entwicklung und Entscheide'), [
        b('riskMovement', 0, 0, 12, 3, { basis: 'residual' }, L('How the risks moved', 'Entwicklung der Risiken')),
        b('kpis', 0, 3, 12, 3, { display: 'table', overflow: 'clip' }, L('Key figures', 'Kennzahlen')),
        b('field', 0, 6, 12, 4, { field: 'decisions', showLabel: true, overflow: 'continue' }), b('field', 0, 10, 12, 2, { field: 'outlook', showLabel: true, overflow: 'clip' })]),
    ],
  },
};

const review = {
  key: 'management-review', name: 'Management review', description: 'The inputs and results of a management review of the ISMS (ISO/IEC 27001, clause 9.3).',
  definition: {
    format: 'a4p', header: { logo: true, title: true }, footer,
    fields: [
      { key: 'participants', label: L('Participants', 'Teilnehmende'), type: 'text' }, { key: 'review_date', label: L('Date of the review', 'Datum des Reviews'), type: 'date' },
      { key: 'previous_actions', label: L('Actions from earlier reviews', 'Massnahmen aus früheren Reviews'), type: 'list', columns: [
        { key: 'action', label: L('Action', 'Massnahme'), type: 'text' }, { key: 'status', label: L('Status', 'Status'), type: 'choice', options: ['Done', 'In progress', 'Open'] }, { key: 'note', label: L('Note', 'Bemerkung'), type: 'longtext' }] },
      { key: 'changes', label: L('Changes in context, needs and expectations', 'Änderungen im Umfeld, bei Anforderungen und Erwartungen'), type: 'longtext' },
      { key: 'feedback', label: L('Feedback from interested parties', 'Rückmeldungen interessierter Parteien'), type: 'longtext' },
      { key: 'improvements', label: L('Opportunities for improvement', 'Verbesserungsmöglichkeiten'), type: 'list', columns: [
        { key: 'topic', label: L('Topic', 'Thema'), type: 'text' }, { key: 'detail', label: L('Description', 'Beschreibung'), type: 'longtext' }] },
      { key: 'decisions', label: L('Decisions and actions', 'Entscheide und Massnahmen'), type: 'list', columns: [
        { key: 'decision', label: L('Decision', 'Entscheid'), type: 'text' }, { key: 'owner', label: L('Owner', 'Verantwortlich'), type: 'text' }, { key: 'due', label: L('Due', 'Termin'), type: 'text' }] },
    ],
    pages: [
      page(L('{{title}}', '{{title}}'), [
        b('text', 0, 0, 12, 1, { text: L('Period under review: {{period}}\nDate of the review: {{review_date}} · Participants: {{participants}}', 'Betrachteter Zeitraum: {{period}}\nDatum des Reviews: {{review_date}} · Teilnehmende: {{participants}}') }),
        b('field', 0, 1, 12, 4, { field: 'previous_actions', showLabel: true, overflow: 'continue' }),
        b('field', 0, 5, 12, 4, { field: 'changes', showLabel: true, overflow: 'continue' }), b('field', 0, 9, 12, 3, { field: 'feedback', showLabel: true, overflow: 'continue' })]),
      page(L('Performance of the ISMS', 'Leistung des ISMS'), [
        tile(0, 0, 'controls_implemented', 3, 1), tile(3, 0, 'controls_proven', 3, 1), tile(6, 0, 'findings_open', 3, 1), tile(9, 0, 'incidents', 3, 1),
        b('kpis', 0, 1, 12, 4, { display: 'table', overflow: 'continue' }, L('Monitoring and measurement', 'Überwachung und Messung')),
        b('maturity', 0, 5, 7, 4, { framework: 'ikt-minimalstandard', level: 'functions' }, L('IKT-Minimalstandard', 'IKT-Minimalstandard')),
        b('assurance', 7, 5, 5, 4, { kind: 'controls' }, L('Controls proven by evidence', 'Massnahmen mit Nachweis')),
        b('records', 0, 9, 12, 3, { module: 'audits', scope: 'period', dateField: 'created_at', columns: ['ref', 'title', 'status', 'owner'], overflow: 'continue' }, L('Audits in the period', 'Audits im Zeitraum'))]),
      page(L('Nonconformities, incidents and risks', 'Abweichungen, Vorfälle und Risiken'), [
        b('records', 0, 0, 12, 4, { module: 'findings', scope: 'open', columns: ['ref', 'title', 'type', 'status', 'due_date', 'owner'], sort: 'due_date', overflow: 'continue' }, L('Open findings and corrective actions', 'Offene Feststellungen und Korrekturmassnahmen')),
        incidentsInPeriod(0, 4, 12, 4),
        b('riskTable', 0, 8, 12, 4, { source: 'filter', basis: 'residual', limit: 10, show: { rating: true, movement: true, treatment: true, owner: true }, overflow: 'continue' }, L('Highest risks and their treatment', 'Höchste Risiken und ihre Behandlung'))]),
      page(L('Results of the review', 'Ergebnisse des Reviews'), [
        b('field', 0, 0, 12, 5, { field: 'improvements', showLabel: true, overflow: 'continue' }), b('field', 0, 5, 12, 7, { field: 'decisions', showLabel: true, overflow: 'continue' })]),
    ],
  },
};

const soa = {
  key: 'statement-of-applicability', name: 'Statement of applicability', description: 'All controls with applicability, justification, implementation status and evidence state.',
  definition: {
    format: 'a4l', header: { logo: true, title: true }, footer,
    fields: [{ key: 'version', label: L('Version', 'Version'), type: 'text' }, { key: 'approved_by', label: L('Approved by', 'Freigegeben durch'), type: 'text' }],
    pages: [
      page(L('{{title}}', '{{title}}'), [
        b('text', 0, 0, 8, 1, { text: L('Version {{version}} · Status on {{end}} · Approved by {{approved_by}}', 'Version {{version}} · Stand {{end}} · Freigegeben durch {{approved_by}}') }),
        tile(8, 0, 'controls_implemented', 2, 1), tile(10, 0, 'controls_proven', 2, 1),
        b('records', 0, 1, 12, 7, { module: 'controls', scope: 'all', columns: ['title', 'applicable', 'justification', 'status', 'assurance', 'owner'], sort: 'ref', overflow: 'continue' })]),
    ],
  },
};

const treatment = {
  key: 'risk-treatment-plan', name: 'Risk treatment plan', description: 'Open risks with rating, treatment decision, plan, residual risk and owner.',
  definition: {
    format: 'a4l', header: { logo: true, title: true }, footer,
    fields: [{ key: 'approved_by', label: L('Approved by', 'Freigegeben durch'), type: 'text' }, { key: 'comment', label: L('Comment', 'Kommentar'), type: 'longtext' }],
    pages: [
      page(L('{{title}}', '{{title}}'), [
        b('text', 0, 0, 6, 1, { text: L('Status on {{end}} · Approved by {{approved_by}}', 'Stand {{end}} · Freigegeben durch {{approved_by}}') }),
        tile(6, 0, 'risks_open', 2, 1), tile(8, 0, 'risks_high', 2, 1), tile(10, 0, 'risks_new', 2, 1),
        b('riskMatrix', 0, 1, 4, 7, { source: 'filter', basis: 'residual', limit: 40 }, L('Residual risk', 'Nettorisiko')),
        b('chart', 4, 1, 4, 3, { kind: 'bar', source: 'records_group', module: 'risks', scope: 'open', groupBy: 'treatment' }, L('By treatment', 'Nach Behandlung')),
        b('chart', 8, 1, 4, 3, { kind: 'donut', source: 'records_group', module: 'risks', scope: 'open', groupBy: 'category' }, L('By category', 'Nach Kategorie')),
        b('field', 4, 4, 8, 4, { field: 'comment', showLabel: true, overflow: 'clip' })]),
      page(L('Risks and their treatment', 'Risiken und ihre Behandlung'), [
        b('records', 0, 0, 12, 8, { module: 'risks', scope: 'open', columns: ['ref', 'title', 'score', 'treatment', 'treatment_plan', 'residual_score', 'owner', 'review_date'], sort: 'residual_score', dir: 'desc', overflow: 'continue' })]),
    ],
  },
};

export const BUILTIN_TYPES: { key: string; name: string; description: string; definition: any }[] = [board, brief, review, soa, treatment];
