import { one } from './db.js';
import { isEmail } from './http.js';

/**
 * Module registry. Every ISMS register (risks, incidents, suppliers, ...) is described here once.
 * The API, validation, OpenAPI document, MCP tools and the frontend are all derived from it.
 */
export type Label = { en: string; de: string };
export type Option = { value: string; label: Label; color?: string };
export type FieldType =
  'text' | 'textarea' | 'markdown' | 'select' | 'number' | 'date' | 'datetime' | 'boolean' | 'email' | 'url' | 'rating';
export type Field = {
  key: string;
  label: Label;
  type: FieldType;
  options?: Option[];
  required?: boolean;
  list?: boolean;
  help?: Label;
  computed?: boolean;
  section?: Label;
  /** Added by an administrator in the interface, not part of the product. */
  custom?: boolean;
  /** A rating on one of the scales of the risk method (Settings, Risk). Without it a rating goes from 1 to 5. */
  scale?: 'likelihood' | 'impact' | 'protection';
  /** A text field that holds people as "Name <email>; Name <email>". The form offers users, Microsoft 365 and free entry. */
  people?: boolean;
};

/** The people of a field with `people`: "Name <email>" or a bare address, separated by semicolons or line breaks. */
export type NamedPerson = { name: string; email: string };
export function parsePeople(v: unknown): NamedPerson[] {
  const out: NamedPerson[] = [];
  for (const part of typeof v === 'string' ? v.split(/[;\n]/) : []) {
    const m = part.trim().match(/^(.*)<([^<>]+)>$/);
    const email = (m ? m[2] : part).trim().toLowerCase();
    if (email && !out.some((x) => x.email === email)) out.push({ name: (m ? m[1] : '').trim(), email });
  }
  return out;
}
export const formatPeople = (people: NamedPerson[]): string =>
  people
    .map((x) => {
      const name = x.name.replace(/[;<>\n]/g, ' ').trim();
      return name ? `${name} <${x.email}>` : x.email;
    })
    .join('; ');
/**
 * The areas of the ISMS, in the order of the navigation. Every register belongs to one. 'reporting' holds pages only,
 * 'more' the own registers that were given no area.
 */
export const AREAS = [
  { key: 'governance', label: { en: 'Governance', de: 'Governance' } },
  { key: 'risk', label: { en: 'Risk', de: 'Risiko' } },
  { key: 'compliance', label: { en: 'Controls and compliance', de: 'Controls und Compliance' } },
  { key: 'operations', label: { en: 'Operations', de: 'Betrieb' } },
  { key: 'awareness', label: { en: 'Awareness', de: 'Awareness' } },
  { key: 'continuity', label: { en: 'Continuity', de: 'Business Continuity' } },
  { key: 'privacy', label: { en: 'Data protection', de: 'Datenschutz' } },
  { key: 'audit', label: { en: 'Audit and improvement', de: 'Audit und Verbesserung' } },
  { key: 'more', label: { en: 'More registers', de: 'Weitere Register' } },
  { key: 'reporting', label: { en: 'Reporting', de: 'Berichtswesen' } },
  { key: 'work', label: { en: 'Work', de: 'Arbeit' } },
] as const satisfies readonly { key: string; label: Label }[];
export type AreaKey = (typeof AREAS)[number]['key'];
/** Before 0.35 a register had one of three groups. An own register stored with a group gets the area that replaced it. */
const AREA_OF_GROUP: Record<string, AreaKey> = { register: 'more', assurance: 'audit', work: 'work' };
export const areaOf = (area: unknown, group?: unknown): AreaKey =>
  AREAS.some((a) => a.key === area) ? (area as AreaKey) : (AREA_OF_GROUP[String(group)] ?? 'more');

export type ModuleDef = {
  key: string;
  prefix: string;
  label: Label;
  labelPlural: Label;
  icon: string;
  /** The section of the navigation the register is shown under: one of AREAS. */
  area: AreaKey;
  description: Label;
  statuses: Option[];
  closedStatuses: string[];
  fields: Field[];
  compute?: (data: Record<string, unknown>) => void;
  /** Further checks of the data, after the field types. Returns what is wrong. */
  validate?: (data: Record<string, unknown>) => string[];
  /**
   * Statuses only an action may set (an approval with a sealed decision), never an edit. While a record is in one of
   * `resetFrom`, a change to one of `resetFields` sends it back to `resetTo`: what was approved is no longer what it says.
   */
  guard?: { statuses: string[]; resetFrom?: string[]; resetFields?: string[]; resetTo?: string };
  /**
   * A controlled document (services/documents.ts): edited as a draft, reviewed, approved by somebody else and published
   * as an immutable version. Outside the draft status the content fields cannot change; a revision opens the draft
   * again while the published version stays in force. 'title' may be named among the content fields.
   */
  controlled?: { contentFields: string[]; versionField: string; approvedOnField: string; typeField?: string };
  /** A register created by an administrator in the interface. */
  custom?: boolean;
};

const L = (en: string, de: string): Label => ({ en, de });
const o = (value: string, en: string, de: string, color?: string): Option => ({ value, label: L(en, de), color });

/** How often a task comes back. The steps belong to services/recurrence.ts. */
/** How often an asset is reviewed. The months belong to services/assetReviews.ts. */
const REVIEW_CYCLES = [
  ['monthly', 'Every month', 'Monatlich'],
  ['quarterly', 'Every three months', 'Vierteljährlich'],
  ['half_yearly', 'Every six months', 'Halbjährlich'],
  ['yearly', 'Every year', 'Jährlich'],
  ['two_years', 'Every two years', 'Alle zwei Jahre'],
];
const RECURRENCE_OPTIONS = [
  ['weekly', 'Weekly', 'Wöchentlich'],
  ['monthly', 'Monthly', 'Monatlich'],
  ['quarterly', 'Quarterly', 'Vierteljährlich'],
  ['half_yearly', 'Every six months', 'Halbjährlich'],
  ['yearly', 'Yearly', 'Jährlich'],
];

/** Test frequency of a control, with the number of months between two tests. */
export const TEST_FREQUENCIES: [string, string, string, number][] = [
  ['monthly', 'Monthly', 'Monatlich', 1],
  ['quarterly', 'Quarterly', 'Vierteljährlich', 3],
  ['semiannual', 'Every six months', 'Halbjährlich', 6],
  ['annual', 'Yearly', 'Jährlich', 12],
  ['biennial', 'Every two years', 'Alle zwei Jahre', 24],
];

const levels = [
  o('low', 'Low', 'Tief', 'green'),
  o('medium', 'Medium', 'Mittel', 'amber'),
  o('high', 'High', 'Hoch', 'orange'),
  o('critical', 'Critical', 'Kritisch', 'red'),
];

const builtin: ModuleDef[] = [
  {
    key: 'assets',
    prefix: 'AST',
    icon: 'box',
    area: 'risk',
    label: L('Asset', 'Asset'),
    labelPlural: L('Assets', 'Assets'),
    description: L(
      'Inventory of information and associated assets.',
      'Inventar der Informationen und zugehörigen Werte.',
    ),
    statuses: [
      o('active', 'Active', 'Aktiv', 'green'),
      o('planned', 'Planned', 'Geplant', 'blue'),
      o('retired', 'Retired', 'Ausgemustert', 'gray'),
    ],
    closedStatuses: ['retired'],
    fields: [
      {
        key: 'type',
        label: L('Type', 'Typ'),
        type: 'select',
        list: true,
        required: true,
        options: [
          o('information', 'Information', 'Information'),
          o('application', 'Application', 'Applikation'),
          o('hardware', 'Hardware', 'Hardware'),
          o('infrastructure', 'Infrastructure', 'Infrastruktur'),
          o('service', 'Service', 'Dienst'),
          o('site', 'Site', 'Standort'),
          o('people', 'People', 'Personen'),
        ],
      },
      { key: 'description', label: L('Description', 'Beschreibung'), type: 'textarea' },
      {
        key: 'classification',
        label: L('Classification', 'Klassifizierung'),
        type: 'select',
        list: true,
        options: [
          o('public', 'Public', 'Öffentlich', 'green'),
          o('internal', 'Internal', 'Intern', 'blue'),
          o('confidential', 'Confidential', 'Vertraulich', 'orange'),
          o('secret', 'Strictly confidential', 'Streng vertraulich', 'red'),
        ],
      },
      {
        key: 'confidentiality',
        label: L('Confidentiality', 'Vertraulichkeit'),
        type: 'rating',
        scale: 'protection',
        section: L('Protection needs', 'Schutzbedarf'),
      },
      { key: 'integrity', label: L('Integrity', 'Integrität'), type: 'rating', scale: 'protection' },
      { key: 'availability', label: L('Availability', 'Verfügbarkeit'), type: 'rating', scale: 'protection' },
      {
        key: 'derived_confidentiality',
        label: L('Confidentiality, derived', 'Vertraulichkeit, abgeleitet'),
        type: 'rating',
        scale: 'protection',
        computed: true,
        help: L(
          'The highest need of the processing activities, processes and assets that depend on this asset.',
          'Der höchste Bedarf der Bearbeitungstätigkeiten, Prozesse und Assets, die von diesem Asset abhängen.',
        ),
      },
      {
        key: 'derived_integrity',
        label: L('Integrity, derived', 'Integrität, abgeleitet'),
        type: 'rating',
        scale: 'protection',
        computed: true,
      },
      {
        key: 'derived_availability',
        label: L('Availability, derived', 'Verfügbarkeit, abgeleitet'),
        type: 'rating',
        scale: 'protection',
        computed: true,
      },
      { key: 'derived_from', label: L('Derived from', 'Abgeleitet von'), type: 'text', computed: true },
      {
        key: 'protection_note',
        label: L('Reason for a different need', 'Begründung für einen abweichenden Bedarf'),
        type: 'textarea',
        help: L(
          'Why a need is set lower than the derived one, for example because the load is spread (distribution effect, BSI 200-2).',
          'Weshalb ein Bedarf tiefer als der abgeleitete gesetzt ist, zum Beispiel wegen Verteilung (Verteilungseffekt, BSI 200-2).',
        ),
      },
      { key: 'location', label: L('Location', 'Standort'), type: 'text' },
      {
        key: 'hostnames',
        label: L('Host names', 'Hostnamen'),
        type: 'text',
        section: L('Technical identifiers', 'Technische Kennungen'),
        help: L(
          'Comma-separated. Findings of a scanner or a penetration test are matched to the asset by host name or IP address.',
          'Durch Komma getrennt. Befunde eines Scanners oder eines Penetrationstests werden dem Asset über Hostname oder IP-Adresse zugeordnet.',
        ),
      },
      {
        key: 'ip_addresses',
        label: L('IP addresses', 'IP-Adressen'),
        type: 'text',
        help: L('Comma-separated.', 'Durch Komma getrennt.'),
      },
      {
        key: 'internet_facing',
        label: L('Reachable from the internet', 'Aus dem Internet erreichbar'),
        type: 'boolean',
        help: L(
          'Shortens the deadline for fixing its vulnerabilities (Settings, Vulnerabilities).',
          'Verkürzt die Frist für das Beheben seiner Schwachstellen (Einstellungen, Schwachstellen).',
        ),
      },
      {
        key: 'access_review',
        label: L('Access review', 'Zugriffsüberprüfung'),
        type: 'select',
        section: L('Access review', 'Zugriffsüberprüfung'),
        help: L(
          'How often the owner confirms who has access and with which rights (ISO/IEC 27001 A.5.18).',
          'Wie oft die verantwortliche Person bestätigt, wer mit welchen Rechten Zugriff hat (ISO/IEC 27001 A.5.18).',
        ),
        options: [
          o('none', 'None', 'Keine'),
          o('quarterly', 'Every quarter', 'Vierteljährlich'),
          o('half_yearly', 'Every six months', 'Halbjährlich'),
          o('yearly', 'Every year', 'Jährlich'),
        ],
      },
      {
        key: 'access_source',
        label: L('Accounts come from', 'Konten stammen aus'),
        type: 'select',
        options: [
          o('manual', 'A list uploaded per review', 'Einer Liste, pro Überprüfung hochgeladen'),
          o('entra_group', 'An Entra ID group', 'Einer Entra-ID-Gruppe'),
          o('entra_app', 'An Entra ID enterprise application', 'Einer Entra-ID-Unternehmensanwendung'),
          o('http', 'An HTTP connection', 'Einer HTTP-Verbindung'),
        ],
      },
      {
        key: 'access_source_ref',
        label: L('Group, application or path', 'Gruppe, Anwendung oder Pfad'),
        type: 'text',
        help: L(
          'Entra ID: the object ID of the group or of the enterprise application. HTTP: set up on the first review and kept for the next.',
          'Entra ID: die Objekt-ID der Gruppe oder der Unternehmensanwendung. HTTP: bei der ersten Überprüfung eingerichtet und für die nächste übernommen.',
        ),
      },
      {
        key: 'access_reviewer',
        label: L('Reviewer', 'Prüfende Person'),
        type: 'email',
        help: L(
          'Email address of the person who reviews, when it is not the owner.',
          'E-Mail-Adresse der prüfenden Person, wenn es nicht die verantwortliche Person ist.',
        ),
      },
      {
        key: 'last_access_review',
        label: L('Last access review', 'Letzte Zugriffsüberprüfung'),
        type: 'date',
        computed: true,
      },
      {
        key: 'next_access_review',
        label: L('Next access review', 'Nächste Zugriffsüberprüfung'),
        type: 'date',
        computed: true,
        list: true,
      },
      { key: 'access_removals_open', label: L('Removals not done', 'Offene Entzüge'), type: 'number', computed: true },
      {
        key: 'review_cycle',
        label: L('Review cycle', 'Überprüfungszyklus'),
        type: 'select',
        section: L('Review', 'Überprüfung'),
        options: REVIEW_CYCLES.map(([v, en, de]) => o(v, en, de)),
        help: L(
          'How often somebody checks that the system and what is recorded about it are still right. 30 days before the next review a task is created. When it is done, the next review moves on by this cycle.',
          'Wie oft jemand prüft, ob das System und die Angaben dazu noch stimmen. 30 Tage vor der nächsten Überprüfung entsteht eine Aufgabe. Ist sie erledigt, rückt die nächste Überprüfung um diesen Zyklus weiter.',
        ),
      },
      {
        key: 'reviewers',
        label: L('Reviewers', 'Prüfende Personen'),
        type: 'text',
        people: true,
        help: L(
          'Who checks the system: users, people from Microsoft 365, or any name and email address. Left empty, the owner reviews.',
          'Wer das System prüft: Benutzer, Personen aus Microsoft 365 oder ein beliebiger Name mit E-Mail-Adresse. Bleibt das Feld leer, prüft die verantwortliche Person.',
        ),
      },
      {
        key: 'review_reminders',
        label: L('Remind by email', 'Per E-Mail erinnern'),
        type: 'boolean',
        help: L(
          'The reviewers get a mail when the review starts, and once more when its date has passed.',
          'Die prüfenden Personen erhalten eine E-Mail, wenn die Überprüfung beginnt, und noch einmal, wenn ihr Datum verstrichen ist.',
        ),
      },
      { key: 'last_review', label: L('Last review', 'Letzte Überprüfung'), type: 'date' },
      {
        key: 'review_date',
        label: L('Next review', 'Nächste Überprüfung'),
        type: 'date',
        list: true,
        help: L(
          'Left empty with a cycle, it is set one cycle from today.',
          'Bleibt das Feld bei gesetztem Zyklus leer, wird es auf einen Zyklus ab heute gesetzt.',
        ),
      },
    ],
    validate: (d) =>
      parsePeople(d.reviewers)
        .filter((x) => !isEmail(x.email))
        .map((x) => `reviewers: "${x.email}" is not an email address`),
    compute: (d) => {
      if (typeof d.reviewers === 'string') d.reviewers = formatPeople(parsePeople(d.reviewers)) || null;
    },
  },
  {
    key: 'risks',
    prefix: 'RSK',
    icon: 'flame',
    area: 'risk',
    label: L('Risk', 'Risiko'),
    labelPlural: L('Risks', 'Risiken'),
    description: L('Risk register with assessment and treatment.', 'Risikoregister mit Bewertung und Behandlung.'),
    statuses: [
      o('identified', 'Identified', 'Identifiziert', 'gray'),
      o('assessed', 'Assessed', 'Bewertet', 'blue'),
      o('treatment', 'In treatment', 'In Behandlung', 'amber'),
      o('accepted', 'Accepted', 'Akzeptiert', 'purple'),
      o('closed', 'Closed', 'Geschlossen', 'green'),
    ],
    closedStatuses: ['closed'],
    fields: [
      { key: 'description', label: L('Description', 'Beschreibung'), type: 'textarea' },
      {
        key: 'category',
        label: L('Category', 'Kategorie'),
        type: 'select',
        list: true,
        options: [
          o('operational', 'Operational', 'Betrieblich'),
          o('technical', 'Technical', 'Technisch'),
          o('compliance', 'Compliance', 'Compliance'),
          o('supplier', 'Supplier', 'Lieferanten'),
          o('physical', 'Physical', 'Physisch'),
          o('people', 'People', 'Personal'),
          o('strategic', 'Strategic', 'Strategisch'),
          o('privacy', 'Data protection', 'Datenschutz'),
        ],
      },
      { key: 'threat', label: L('Threat', 'Bedrohung'), type: 'text' },
      { key: 'vulnerability', label: L('Vulnerability', 'Schwachstelle'), type: 'text' },
      {
        key: 'likelihood',
        label: L('Likelihood', 'Eintrittswahrscheinlichkeit'),
        type: 'rating',
        scale: 'likelihood',
        required: true,
        section: L('Inherent risk', 'Bruttorisiko'),
      },
      { key: 'impact', label: L('Impact', 'Auswirkung'), type: 'rating', scale: 'impact', required: true },
      {
        key: 'impact_floor',
        label: L('Lowest impact from the assets', 'Tiefste Auswirkung aus den Assets'),
        type: 'rating',
        scale: 'impact',
        computed: true,
        help: L(
          'The highest protection need of the affected assets, on the impact scale.',
          'Der höchste Schutzbedarf der betroffenen Assets, auf der Skala der Auswirkung.',
        ),
      },
      { key: 'score', label: L('Score', 'Risikowert'), type: 'number', computed: true, list: true },
      {
        key: 'treatment',
        label: L('Treatment', 'Behandlung'),
        type: 'select',
        list: true,
        section: L('Treatment', 'Behandlung'),
        options: [
          o('mitigate', 'Mitigate', 'Reduzieren'),
          o('accept', 'Accept', 'Akzeptieren'),
          o('transfer', 'Transfer', 'Übertragen'),
          o('avoid', 'Avoid', 'Vermeiden'),
        ],
      },
      { key: 'treatment_plan', label: L('Treatment plan', 'Massnahmenplan'), type: 'textarea' },
      {
        key: 'residual_likelihood',
        label: L('Residual likelihood', 'Wahrscheinlichkeit nach Behandlung'),
        type: 'rating',
        scale: 'likelihood',
        section: L('Residual risk', 'Nettorisiko'),
      },
      {
        key: 'residual_impact',
        label: L('Residual impact', 'Auswirkung nach Behandlung'),
        type: 'rating',
        scale: 'impact',
      },
      {
        key: 'residual_score',
        label: L('Residual score', 'Restrisikowert'),
        type: 'number',
        computed: true,
        list: true,
      },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date', list: true },
    ],
    compute(d) {
      const score = (likelihood: unknown, impact: unknown) =>
        likelihood && impact ? Number(likelihood) * Number(impact) : null;
      d.score = score(d.likelihood, d.impact);
      d.residual_score = score(d.residual_likelihood, d.residual_impact);
    },
  },
  {
    key: 'threats',
    prefix: 'THR',
    icon: 'bug',
    area: 'risk',
    label: L('Threat or weakness', 'Bedrohung oder Schwachstelle'),
    labelPlural: L('Threats and weaknesses', 'Bedrohungen und Schwachstellen'),
    description: L(
      'Catalogue of threats and weaknesses that risks are built from, with the controls that usually counter them.',
      'Katalog der Bedrohungen und Schwachstellen, aus denen Risiken gebildet werden, mit den Controls, die ihnen üblicherweise begegnen.',
    ),
    statuses: [o('active', 'Active', 'Aktiv', 'green'), o('retired', 'Retired', 'Ausser Gebrauch', 'gray')],
    closedStatuses: ['retired'],
    fields: [
      {
        key: 'kind',
        label: L('Kind', 'Art'),
        type: 'select',
        required: true,
        list: true,
        options: [o('threat', 'Threat', 'Bedrohung', 'red'), o('weakness', 'Weakness', 'Schwachstelle', 'amber')],
      },
      {
        key: 'code',
        label: L('Code', 'Kennung'),
        type: 'text',
        list: true,
        help: L(
          'For example G 0.18 for the elementary threats of the BSI.',
          'Zum Beispiel G 0.18 für die elementaren Gefährdungen des BSI.',
        ),
      },
      {
        key: 'source',
        label: L('Source', 'Quelle'),
        type: 'select',
        list: true,
        options: [
          o('bsi', 'BSI elementary threats', 'BSI elementare Gefährdungen'),
          o('iso27005', 'ISO/IEC 27005 examples', 'Beispiele ISO/IEC 27005'),
          o('own', 'Own', 'Eigene'),
        ],
      },
      { key: 'description', label: L('Description', 'Beschreibung'), type: 'textarea' },
      {
        key: 'affects_c',
        label: L('Confidentiality', 'Vertraulichkeit'),
        type: 'boolean',
        section: L('Protection goals it endangers', 'Gefährdete Schutzziele'),
      },
      { key: 'affects_i', label: L('Integrity', 'Integrität'), type: 'boolean' },
      { key: 'affects_a', label: L('Availability', 'Verfügbarkeit'), type: 'boolean' },
      {
        key: 'typical_controls',
        label: L('Controls that usually counter it', 'Üblicherweise wirksame Controls'),
        type: 'text',
        section: L('Treatment', 'Behandlung'),
        help: L(
          'Annex A numbers of ISO/IEC 27001:2022, for example "5.7, 8.7". "Suggest controls" on a risk links them.',
          'Nummern aus Anhang A der ISO/IEC 27001:2022, zum Beispiel "5.7, 8.7". "Controls vorschlagen" auf einem Risiko verknüpft sie.',
        ),
      },
    ],
    validate(d) {
      const bad = String(d.typical_controls ?? '')
        .split(/[\s,;]+/)
        .filter(Boolean)
        .filter((x) => !/^(A\.)?[5-8]\.\d{1,2}$/i.test(x));
      return bad.length ? [`typical_controls: ${bad.join(', ')} is not an Annex A number such as 5.7`] : [];
    },
  },
  {
    key: 'controls',
    prefix: 'CTL',
    icon: 'shield-check',
    area: 'compliance',
    label: L('Control', 'Control'),
    labelPlural: L('Controls', 'Controls (SoA)'),
    description: L('Controls and statement of applicability.', 'Controls und Erklärung zur Anwendbarkeit.'),
    statuses: [
      o('not_started', 'Not started', 'Nicht begonnen', 'gray'),
      o('in_progress', 'In progress', 'In Umsetzung', 'amber'),
      o('implemented', 'Implemented', 'Umgesetzt', 'green'),
      o('not_applicable', 'Not applicable', 'Nicht anwendbar', 'slate'),
    ],
    closedStatuses: ['implemented', 'not_applicable'],
    fields: [
      { key: 'control_id', label: L('Control ID', 'Control-ID'), type: 'text', list: true },
      { key: 'framework', label: L('Framework', 'Framework'), type: 'text' },
      {
        key: 'theme',
        label: L('Theme', 'Themenbereich'),
        type: 'select',
        list: true,
        options: [
          o('organizational', 'Organizational', 'Organisatorisch'),
          o('people', 'People', 'Personenbezogen'),
          o('physical', 'Physical', 'Physisch'),
          o('technological', 'Technological', 'Technologisch'),
        ],
      },
      { key: 'description', label: L('Description', 'Beschreibung'), type: 'textarea' },
      {
        key: 'applicable',
        label: L('Applicable', 'Anwendbar'),
        type: 'boolean',
        section: L('Statement of applicability', 'Erklärung zur Anwendbarkeit'),
      },
      { key: 'justification', label: L('Justification', 'Begründung'), type: 'textarea' },
      { key: 'implementation', label: L('Implementation', 'Umsetzung'), type: 'markdown' },
      { key: 'evidence', label: L('Evidence notes', 'Hinweise zum Nachweis'), type: 'textarea' },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date' },
      {
        key: 'test_procedure',
        label: L('How it is tested', 'Wie geprüft wird'),
        type: 'textarea',
        section: L('Testing', 'Prüfung'),
        help: L('What the tester checks and what counts as evidence.', 'Was geprüft wird und was als Nachweis gilt.'),
      },
      {
        key: 'test_frequency',
        label: L('Test frequency', 'Prüfintervall'),
        type: 'select',
        options: TEST_FREQUENCIES.map(([v, en, de]) => o(v, en, de)),
      },
      { key: 'next_test', label: L('Next test due', 'Nächste Prüfung fällig'), type: 'date', list: true },
      { key: 'last_tested', label: L('Last tested', 'Zuletzt geprüft'), type: 'date', computed: true },
      {
        key: 'assurance',
        label: L('Assurance', 'Nachweisstand'),
        type: 'select',
        computed: true,
        list: true,
        options: [
          o('proven', 'Proven', 'Nachgewiesen', 'green'),
          o('stale', 'Evidence expired', 'Nachweis abgelaufen', 'amber'),
          o('failed', 'Test failed', 'Prüfung nicht bestanden', 'red'),
          o('missing', 'No evidence', 'Kein Nachweis', 'gray'),
          o('not_required', 'Not required', 'Nicht erforderlich', 'slate'),
        ],
      },
    ],
  },
  {
    key: 'evidence',
    prefix: 'EVD',
    icon: 'badge-check',
    area: 'compliance',
    label: L('Evidence', 'Nachweis'),
    labelPlural: L('Evidence', 'Nachweise'),
    description: L(
      'Dated proof that a control works: test results, samples, reports. Each piece expires.',
      'Datierte Belege, dass ein Control wirkt: Prüfergebnisse, Stichproben, Berichte. Jeder Nachweis läuft ab.',
    ),
    statuses: [
      o('valid', 'Valid', 'Gültig', 'green'),
      o('expired', 'Expired', 'Abgelaufen', 'amber'),
      o('withdrawn', 'Withdrawn', 'Zurückgezogen', 'slate'),
    ],
    closedStatuses: ['expired', 'withdrawn'],
    fields: [
      {
        key: 'result',
        label: L('Result', 'Ergebnis'),
        type: 'select',
        required: true,
        list: true,
        options: [
          o('pass', 'Passed', 'Bestanden', 'green'),
          o('partial', 'Passed with findings', 'Bestanden mit Feststellungen', 'amber'),
          o('fail', 'Failed', 'Nicht bestanden', 'red'),
        ],
      },
      {
        key: 'method',
        label: L('Method', 'Methode'),
        type: 'select',
        list: true,
        options: [
          o('test', 'Test', 'Test'),
          o('inspection', 'Inspection', 'Einsichtnahme'),
          o('sample', 'Sample', 'Stichprobe'),
          o('report', 'Report or export', 'Bericht oder Export'),
          o('interview', 'Interview', 'Befragung'),
          o('automated', 'Automated check', 'Automatische Prüfung'),
        ],
      },
      { key: 'collected_on', label: L('Collected on', 'Erhoben am'), type: 'date', required: true, list: true },
      {
        key: 'valid_until',
        label: L('Valid until', 'Gültig bis'),
        type: 'date',
        list: true,
        help: L(
          'Left empty, the date follows from the test frequency of the control.',
          'Bleibt das Feld leer, ergibt sich das Datum aus dem Prüfintervall des Controls.',
        ),
      },
      {
        key: 'description',
        label: L('What was checked and found', 'Was geprüft und festgestellt wurde'),
        type: 'textarea',
      },
    ],
  },
  {
    key: 'policies',
    prefix: 'POL',
    icon: 'file-text',
    area: 'governance',
    label: L('Policy', 'Richtlinie'),
    labelPlural: L('Policies', 'Richtlinien'),
    description: L('Policies, standards and procedures.', 'Richtlinien, Standards und Verfahren.'),
    statuses: [
      o('draft', 'Draft', 'Entwurf', 'gray'),
      o('review', 'In review', 'In Prüfung', 'amber'),
      o('approved', 'Approved', 'Freigegeben', 'green'),
      o('retired', 'Retired', 'Zurückgezogen', 'slate'),
    ],
    closedStatuses: ['retired'],
    guard: { statuses: ['review', 'approved', 'retired'] },
    controlled: {
      contentFields: ['title', 'doc_type', 'version', 'summary', 'content', 'approved_on'],
      versionField: 'version',
      approvedOnField: 'approved_on',
      typeField: 'doc_type',
    },
    fields: [
      {
        key: 'doc_type',
        label: L('Type', 'Typ'),
        type: 'select',
        list: true,
        options: [
          o('policy', 'Policy', 'Richtlinie'),
          o('standard', 'Standard', 'Standard'),
          o('procedure', 'Procedure', 'Verfahren'),
          o('guideline', 'Guideline', 'Leitfaden'),
          o('record', 'Record', 'Aufzeichnung'),
          o('scope', 'ISMS scope', 'Geltungsbereich des ISMS'),
        ],
      },
      { key: 'version', label: L('Version', 'Version'), type: 'text', list: true },
      { key: 'summary', label: L('Summary', 'Zusammenfassung'), type: 'textarea' },
      { key: 'content', label: L('Content', 'Inhalt'), type: 'markdown' },
      { key: 'approved_on', label: L('Approved on', 'Freigegeben am'), type: 'date' },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date', list: true },
    ],
  },
  {
    key: 'exceptions',
    prefix: 'EXC',
    icon: 'key-round',
    area: 'governance',
    label: L('Exception', 'Ausnahme'),
    labelPlural: L('Exceptions', 'Ausnahmen'),
    description: L(
      'Approved deviations from a policy or control, with a reason, compensating measures and an end date.',
      'Genehmigte Abweichungen von einer Richtlinie oder einem Control, mit Begründung, kompensierenden Massnahmen und Enddatum.',
    ),
    statuses: [
      o('requested', 'Requested', 'Beantragt', 'amber'),
      o('approved', 'Approved', 'Genehmigt', 'green'),
      o('rejected', 'Rejected', 'Abgelehnt', 'red'),
      o('expired', 'Expired', 'Abgelaufen', 'gray'),
      o('revoked', 'Revoked', 'Widerrufen', 'slate'),
      o('closed', 'Closed', 'Abgeschlossen', 'gray'),
    ],
    closedStatuses: ['rejected', 'expired', 'revoked', 'closed'],
    guard: {
      statuses: ['approved', 'rejected'],
      resetFrom: ['approved'],
      resetFields: ['description', 'reason', 'scope', 'compensating', 'valid_from', 'valid_until', 'risk_level'],
      resetTo: 'requested',
    },
    fields: [
      {
        key: 'description',
        label: L('What deviates from what', 'Was wovon abweicht'),
        type: 'textarea',
        required: true,
        help: L(
          'Link the policies and controls it deviates from with the relation "exempts".',
          'Verknüpfen Sie die Richtlinien und Controls, von denen abgewichen wird, mit der Beziehung "nimmt aus".',
        ),
      },
      { key: 'reason', label: L('Why it is needed', 'Weshalb sie nötig ist'), type: 'textarea', required: true },
      {
        key: 'scope',
        label: L('Systems, people or sites concerned', 'Betroffene Systeme, Personen oder Standorte'),
        type: 'text',
      },
      { key: 'compensating', label: L('Compensating measures', 'Kompensierende Massnahmen'), type: 'textarea' },
      { key: 'requested_by', label: L('Requested by', 'Beantragt von'), type: 'text', list: true },
      {
        key: 'risk_level',
        label: L('Risk', 'Risiko'),
        type: 'select',
        list: true,
        options: levels,
        help: L(
          'With high or critical, link the risk the exception leaves open.',
          'Bei hoch oder kritisch verknüpfen Sie das Risiko, das die Ausnahme offen lässt.',
        ),
      },
      { key: 'valid_from', label: L('Valid from', 'Gültig ab'), type: 'date', section: L('Validity', 'Gültigkeit') },
      {
        key: 'valid_until',
        label: L('Valid until', 'Gültig bis'),
        type: 'date',
        required: true,
        list: true,
        help: L(
          'Every exception ends. Renew it when it is still needed.',
          'Jede Ausnahme endet. Erneuern Sie sie, wenn sie weiter nötig ist.',
        ),
      },
    ],
    validate: (d) =>
      isDate(d.valid_from) && isDate(d.valid_until) && d.valid_until < d.valid_from
        ? ['valid_until: must not be before valid_from']
        : [],
  },
  {
    key: 'vulnerabilities',
    prefix: 'VUL',
    icon: 'bug',
    area: 'risk',
    label: L('Vulnerability', 'Schwachstelle'),
    labelPlural: L('Vulnerabilities', 'Schwachstellen'),
    description: L(
      'Technical vulnerabilities to fix: from a scanner, a penetration test, a supplier or a CERT warning, with a deadline by severity.',
      'Technische Schwachstellen, die zu beheben sind: aus einem Scanner, einem Penetrationstest, von einem Lieferanten oder aus einer CERT-Warnung, mit einer Frist nach Schweregrad.',
    ),
    statuses: [
      o('open', 'Open', 'Offen', 'red'),
      o('in_progress', 'In progress', 'In Bearbeitung', 'amber'),
      o('fixed', 'Fixed', 'Behoben', 'green'),
      o('risk_accepted', 'Risk accepted', 'Risiko akzeptiert', 'slate'),
      o('false_positive', 'False positive', 'False Positive', 'gray'),
      o('reopened', 'Reopened', 'Wieder offen', 'red'),
    ],
    closedStatuses: ['fixed', 'risk_accepted', 'false_positive'],
    // Accepting the risk takes an approved exception (relation "exempts"); its approval sets the status.
    guard: { statuses: ['risk_accepted'] },
    fields: [
      {
        key: 'cves',
        label: L('CVE', 'CVE'),
        type: 'text',
        list: true,
        help: L(
          'One or more CVE IDs, comma-separated, for example CVE-2024-3400.',
          'Eine oder mehrere CVE-Nummern, durch Komma getrennt, zum Beispiel CVE-2024-3400.',
        ),
      },
      {
        key: 'severity',
        label: L('Severity', 'Schweregrad'),
        type: 'select',
        required: true,
        list: true,
        options: levels,
      },
      {
        key: 'source',
        label: L('Source', 'Quelle'),
        type: 'select',
        list: true,
        options: [
          o('tenable_vm', 'Tenable Vulnerability Management', 'Tenable Vulnerability Management'),
          o('tenable_sc', 'Tenable Security Center', 'Tenable Security Center'),
          o('pentest', 'Penetration test', 'Penetrationstest'),
          o('manual', 'Found by hand', 'Von Hand erfasst'),
          o('supplier', 'Supplier notice', 'Meldung eines Lieferanten'),
          o('cert', 'CERT or NCSC warning', 'Warnung von CERT oder NCSC'),
        ],
      },
      { key: 'plugin_id', label: L('Scanner plugin', 'Scanner-Plugin'), type: 'text' },
      { key: 'description', label: L('Description', 'Beschreibung'), type: 'textarea' },
      { key: 'solution', label: L('Solution', 'Lösung'), type: 'markdown' },
      {
        key: 'cvss_score',
        label: L('CVSS base score', 'CVSS-Basiswert'),
        type: 'number',
        section: L('Rating', 'Bewertung'),
        help: L('From the NVD when empty, or set by hand.', 'Aus der NVD, wenn leer, oder von Hand gesetzt.'),
      },
      { key: 'cvss_vector', label: L('CVSS vector', 'CVSS-Vektor'), type: 'text' },
      {
        key: 'vpr',
        label: L('VPR (Tenable)', 'VPR (Tenable)'),
        type: 'number',
        help: L(
          'The Vulnerability Priority Rating of Tenable, 0.1 to 10, as Tenable shows it.',
          'Das Vulnerability Priority Rating von Tenable, 0.1 bis 10, wie Tenable es anzeigt.',
        ),
      },
      {
        key: 'kev',
        label: L('Known exploited (CISA KEV)', 'Bekannt ausgenutzt (CISA KEV)'),
        type: 'boolean',
        computed: true,
        list: true,
      },
      { key: 'kev_due', label: L('Due date given by CISA', 'Frist von CISA'), type: 'date', computed: true },
      {
        key: 'epss',
        label: L('EPSS', 'EPSS'),
        type: 'number',
        computed: true,
        list: true,
        help: L(
          'Probability of exploitation in the next 30 days (FIRST), from 0 to 1.',
          'Wahrscheinlichkeit einer Ausnutzung in den nächsten 30 Tagen (FIRST), von 0 bis 1.',
        ),
      },
      { key: 'epss_percentile', label: L('EPSS percentile', 'EPSS-Perzentil'), type: 'number', computed: true },
      {
        key: 'affected_count',
        label: L('Affected hosts', 'Betroffene Hosts'),
        type: 'number',
        computed: true,
        list: true,
        section: L('Deadline', 'Frist'),
      },
      {
        key: 'first_seen',
        label: L('First seen', 'Erstmals gesehen'),
        type: 'date',
        help: L(
          'From the findings when there are any; else the day it was found.',
          'Aus den Befunden, wenn es welche gibt; sonst der Tag, an dem sie gefunden wurde.',
        ),
      },
      { key: 'last_seen', label: L('Last seen', 'Zuletzt gesehen'), type: 'date', computed: true },
      {
        key: 'due_date',
        label: L('Fix by', 'Beheben bis'),
        type: 'date',
        computed: true,
        list: true,
        help: L(
          'From the deadline rules: severity, CISA KEV and whether an affected asset is reachable from the internet.',
          'Aus den Fristregeln: Schweregrad, CISA KEV und ob ein betroffenes Asset aus dem Internet erreichbar ist.',
        ),
      },
      {
        key: 'due_date_set',
        label: L('Earlier deadline', 'Frühere Frist'),
        type: 'date',
        help: L('Only a date before the computed one counts.', 'Zählt nur, wenn sie vor der berechneten Frist liegt.'),
      },
      {
        key: 'fixed_on',
        label: L('Fixed on', 'Behoben am'),
        type: 'date',
        help: L('Set when the status becomes fixed.', 'Wird gesetzt, wenn der Status auf behoben wechselt.'),
      },
      {
        key: 'status_reason',
        label: L('Reason for a false positive', 'Begründung für ein False Positive'),
        type: 'textarea',
      },
    ],
    validate: (d) => {
      const bad = String(d.cves ?? '')
        .split(/[\s,;]+/)
        .filter(Boolean)
        .filter((c) => !/^CVE-\d{4}-\d{4,7}$/i.test(c));
      const out = bad.length ? [`cves: not a CVE ID: ${bad.slice(0, 3).join(', ')}`] : [];
      if (typeof d.cvss_score === 'number' && (d.cvss_score < 0 || d.cvss_score > 10))
        out.push('cvss_score: between 0 and 10');
      if (typeof d.vpr === 'number' && (d.vpr < 0 || d.vpr > 10)) out.push('vpr: between 0 and 10');
      return out;
    },
  },
  {
    key: 'incidents',
    prefix: 'INC',
    icon: 'siren',
    area: 'operations',
    label: L('Incident', 'Incident'),
    labelPlural: L('Incidents & accidents', 'Incidents & Unfälle'),
    description: L(
      'Security incidents, accidents, near misses and data breaches.',
      'Security Incidents, Unfälle, Beinaheereignisse und Datenschutzverletzungen.',
    ),
    statuses: [
      o('reported', 'Reported', 'Gemeldet', 'red'),
      o('triage', 'Triage', 'Triage', 'orange'),
      o('investigating', 'Investigating', 'In Untersuchung', 'amber'),
      o('contained', 'Contained', 'Eingedämmt', 'blue'),
      o('resolved', 'Resolved', 'Behoben', 'green'),
      o('closed', 'Closed', 'Geschlossen', 'gray'),
    ],
    closedStatuses: ['resolved', 'closed'],
    fields: [
      {
        key: 'type',
        label: L('Type', 'Art'),
        type: 'select',
        required: true,
        list: true,
        options: [
          o('security', 'Security incident', 'Security Incident'),
          o('data_breach', 'Data breach', 'Datenschutzverletzung'),
          o('accident', 'Accident', 'Unfall'),
          o('near_miss', 'Near miss', 'Beinaheereignis'),
          o('outage', 'Outage', 'Ausfall'),
          o('physical', 'Physical security', 'Physische Sicherheit'),
          o('other', 'Other', 'Anderes'),
        ],
      },
      {
        key: 'severity',
        label: L('Severity', 'Schweregrad'),
        type: 'select',
        required: true,
        list: true,
        options: levels,
      },
      { key: 'occurred_at', label: L('Occurred at', 'Zeitpunkt des Ereignisses'), type: 'datetime', list: true },
      { key: 'detected_at', label: L('Detected at', 'Entdeckt am'), type: 'datetime' },
      { key: 'location', label: L('Location', 'Ort'), type: 'text' },
      { key: 'description', label: L('What happened?', 'Was ist passiert?'), type: 'textarea', required: true },
      {
        key: 'affected',
        label: L('Affected people, systems or data', 'Betroffene Personen, Systeme oder Daten'),
        type: 'textarea',
      },
      { key: 'immediate_actions', label: L('Immediate actions', 'Sofortmassnahmen'), type: 'textarea' },
      {
        key: 'personal_data',
        label: L('Personal data involved', 'Personendaten betroffen'),
        type: 'boolean',
        section: L('Assessment', 'Beurteilung'),
      },
      { key: 'authority_notified', label: L('Authority notified', 'Behörde informiert'), type: 'boolean' },
      { key: 'root_cause', label: L('Root cause', 'Ursache'), type: 'textarea' },
      { key: 'lessons_learned', label: L('Lessons learned', 'Lessons Learned'), type: 'textarea' },
      { key: 'resolved_at', label: L('Resolved at', 'Behoben am'), type: 'datetime' },
    ],
  },
  {
    key: 'suppliers',
    prefix: 'SUP',
    icon: 'truck',
    area: 'operations',
    label: L('Supplier', 'Lieferant'),
    labelPlural: L('Suppliers', 'Lieferanten'),
    description: L('Suppliers and their security assessments.', 'Lieferanten und ihre Sicherheitsbeurteilungen.'),
    statuses: [
      o('onboarding', 'Onboarding', 'In Aufnahme', 'blue'),
      o('active', 'Active', 'Aktiv', 'green'),
      o('under_review', 'Under review', 'In Überprüfung', 'amber'),
      o('offboarded', 'Offboarded', 'Beendet', 'gray'),
    ],
    closedStatuses: ['offboarded'],
    fields: [
      { key: 'service', label: L('Service provided', 'Erbrachte Leistung'), type: 'textarea' },
      { key: 'contact_name', label: L('Contact person', 'Kontaktperson'), type: 'text', list: true },
      { key: 'contact_email', label: L('Contact email', 'Kontakt-E-Mail'), type: 'email' },
      { key: 'website', label: L('Website', 'Website'), type: 'url' },
      { key: 'country', label: L('Country', 'Land'), type: 'text' },
      {
        key: 'criticality',
        label: L('Criticality', 'Kritikalität'),
        type: 'select',
        list: true,
        options: levels,
        section: L('Assessment', 'Beurteilung'),
      },
      {
        key: 'data_access',
        label: L('Data access', 'Datenzugriff'),
        type: 'select',
        list: true,
        options: [
          o('none', 'None', 'Keiner'),
          o('internal', 'Internal data', 'Interne Daten'),
          o('confidential', 'Confidential data', 'Vertrauliche Daten'),
          o('personal', 'Personal data', 'Personendaten'),
        ],
      },
      { key: 'certifications', label: L('Certifications', 'Zertifizierungen'), type: 'text' },
      { key: 'contract_end', label: L('Contract end', 'Vertragsende'), type: 'date' },
      { key: 'last_assessment', label: L('Last assessment', 'Letzte Beurteilung'), type: 'date' },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date', list: true },
      {
        key: 'reassessment',
        label: L('Reassessment', 'Neubeurteilung'),
        type: 'select',
        section: L('Reassessment cycle', 'Zyklus der Neubeurteilung'),
        options: [
          o('half_yearly', 'Every six months', 'Halbjährlich'),
          o('yearly', 'Every year', 'Jährlich'),
          o('two_years', 'Every two years', 'Alle zwei Jahre'),
          o('three_years', 'Every three years', 'Alle drei Jahre'),
        ],
        help: L(
          '30 days before the next review a task goes to the owner. When it is done, the next review moves on by this cycle.',
          '30 Tage vor der nächsten Überprüfung geht eine Aufgabe an die verantwortliche Person. Ist sie erledigt, rückt die nächste Überprüfung um diesen Zyklus weiter.',
        ),
      },
      {
        key: 'reassessment_send',
        label: L('Send the questionnaire automatically', 'Fragebogen automatisch senden'),
        type: 'boolean',
        help: L(
          'The form last sent to this supplier goes to the contact email again, without anybody looking at it first.',
          'Das zuletzt an diesen Lieferanten gesendete Formular geht erneut an die Kontakt-E-Mail, ohne dass es vorher jemand ansieht.',
        ),
      },
    ],
  },
  {
    key: 'audits',
    prefix: 'AUD',
    icon: 'clipboard-check',
    area: 'audit',
    label: L('Audit', 'Audit'),
    labelPlural: L('Audits', 'Audits'),
    description: L('Internal and external audits and reviews.', 'Interne und externe Audits und Überprüfungen.'),
    statuses: [
      o('planned', 'Planned', 'Geplant', 'blue'),
      o('in_progress', 'In progress', 'Laufend', 'amber'),
      o('completed', 'Completed', 'Abgeschlossen', 'green'),
    ],
    closedStatuses: ['completed'],
    fields: [
      {
        key: 'type',
        label: L('Type', 'Typ'),
        type: 'select',
        list: true,
        options: [
          o('internal', 'Internal audit', 'Internes Audit'),
          o('external', 'External audit', 'Externes Audit'),
          o('certification', 'Certification audit', 'Zertifizierungsaudit'),
          o('supplier', 'Supplier audit', 'Lieferantenaudit'),
          o('management_review', 'Management review', 'Managementbewertung'),
        ],
      },
      { key: 'scope', label: L('Scope', 'Geltungsbereich'), type: 'textarea' },
      { key: 'auditor', label: L('Auditor', 'Auditor'), type: 'text', list: true },
      { key: 'start_date', label: L('Start', 'Beginn'), type: 'date', list: true },
      { key: 'end_date', label: L('End', 'Ende'), type: 'date' },
      { key: 'summary', label: L('Summary', 'Zusammenfassung'), type: 'markdown' },
    ],
  },
  {
    key: 'findings',
    prefix: 'FND',
    icon: 'search-x',
    area: 'audit',
    label: L('Finding', 'Feststellung'),
    labelPlural: L('Findings', 'Feststellungen'),
    description: L(
      'Nonconformities, observations and improvements.',
      'Abweichungen, Beobachtungen und Verbesserungen.',
    ),
    statuses: [
      o('open', 'Open', 'Offen', 'red'),
      o('in_progress', 'In progress', 'In Arbeit', 'amber'),
      o('resolved', 'Resolved', 'Behoben', 'blue'),
      o('verified', 'Verified', 'Verifiziert', 'green'),
      o('closed', 'Closed', 'Geschlossen', 'gray'),
    ],
    closedStatuses: ['verified', 'closed'],
    fields: [
      {
        key: 'type',
        label: L('Type', 'Typ'),
        type: 'select',
        required: true,
        list: true,
        options: [
          o('major', 'Major nonconformity', 'Hauptabweichung', 'red'),
          o('minor', 'Minor nonconformity', 'Nebenabweichung', 'orange'),
          o('observation', 'Observation', 'Beobachtung', 'blue'),
          o('improvement', 'Opportunity for improvement', 'Verbesserungspotenzial', 'green'),
        ],
      },
      { key: 'description', label: L('Description', 'Beschreibung'), type: 'textarea' },
      { key: 'root_cause', label: L('Root cause', 'Ursache'), type: 'textarea' },
      { key: 'corrective_action', label: L('Corrective action', 'Korrekturmassnahme'), type: 'textarea' },
      { key: 'due_date', label: L('Due date', 'Fällig am'), type: 'date', list: true },
    ],
  },
  {
    key: 'objectives',
    prefix: 'OBJ',
    icon: 'target',
    area: 'governance',
    label: L('Security objective', 'Sicherheitsziel'),
    labelPlural: L('Security objectives', 'Sicherheitsziele'),
    description: L(
      'What the ISMS is to achieve, how it is measured and by when.',
      'Was das ISMS erreichen soll, woran es gemessen wird und bis wann.',
    ),
    statuses: [
      o('planned', 'Planned', 'Geplant', 'gray'),
      o('on_track', 'On track', 'Auf Kurs', 'blue'),
      o('at_risk', 'At risk', 'Gefährdet', 'amber'),
      o('achieved', 'Achieved', 'Erreicht', 'green'),
      o('missed', 'Missed', 'Verfehlt', 'red'),
      o('dropped', 'Dropped', 'Aufgegeben', 'slate'),
    ],
    closedStatuses: ['achieved', 'missed', 'dropped'],
    fields: [
      {
        key: 'description',
        label: L('Objective', 'Ziel'),
        type: 'textarea',
        help: L('What is to be achieved and why it matters.', 'Was erreicht werden soll und weshalb es wichtig ist.'),
      },
      {
        key: 'measure',
        label: L('Measured by', 'Gemessen an'),
        type: 'text',
        list: true,
        help: L('The KPI or figure that shows progress.', 'Die Kennzahl, die den Fortschritt zeigt.'),
      },
      { key: 'baseline', label: L('Starting value', 'Ausgangswert'), type: 'text' },
      { key: 'target', label: L('Target value', 'Zielwert'), type: 'text', list: true },
      { key: 'current', label: L('Current value', 'Aktueller Wert'), type: 'text', list: true },
      {
        key: 'resources',
        label: L('What it needs', 'Was es braucht'),
        type: 'textarea',
        help: L('People, budget and means.', 'Personen, Budget und Mittel.'),
      },
      { key: 'due_date', label: L('To be achieved by', 'Zu erreichen bis'), type: 'date', list: true },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date' },
    ],
  },
  {
    key: 'context_issues',
    prefix: 'ISS',
    icon: 'landmark',
    area: 'governance',
    label: L('Issue', 'Thema'),
    labelPlural: L('Internal and external issues', 'Interne und externe Themen'),
    description: L(
      'What inside and outside the organisation affects what the ISMS can achieve (ISO/IEC 27001, 4.1).',
      'Was innerhalb und ausserhalb der Organisation beeinflusst, was das ISMS erreichen kann (ISO/IEC 27001, 4.1).',
    ),
    statuses: [
      o('active', 'Active', 'Aktiv', 'blue'),
      o('monitoring', 'Monitoring', 'Beobachten', 'amber'),
      o('closed', 'Closed', 'Erledigt', 'gray'),
    ],
    closedStatuses: ['closed'],
    fields: [
      {
        key: 'kind',
        label: L('Internal or external', 'Intern oder extern'),
        type: 'select',
        required: true,
        list: true,
        options: [o('internal', 'Internal', 'Intern'), o('external', 'External', 'Extern')],
      },
      {
        key: 'category',
        label: L('Category', 'Kategorie'),
        type: 'select',
        list: true,
        options: [
          o('political', 'Political', 'Politisch'),
          o('economic', 'Economic', 'Wirtschaftlich'),
          o('social', 'Social', 'Gesellschaftlich'),
          o('technological', 'Technological', 'Technologisch'),
          o('legal', 'Legal', 'Rechtlich'),
          o('environmental', 'Environmental', 'Umwelt'),
          o('organisational', 'Organisational', 'Organisatorisch'),
          o('people', 'People', 'Personal'),
        ],
      },
      { key: 'description', label: L('Description', 'Beschreibung'), type: 'textarea' },
      {
        key: 'effect',
        label: L('Effect on the ISMS', 'Wirkung auf das ISMS'),
        type: 'textarea',
        help: L(
          'How it helps or hinders the intended outcomes.',
          'Wie es die beabsichtigten Ergebnisse fördert oder behindert.',
        ),
      },
      {
        key: 'response',
        label: L('What the ISMS does about it', 'Was das ISMS dagegen tut'),
        type: 'textarea',
        help: L(
          'Link the risks it raises with the relation "affects".',
          'Verknüpfen Sie die Risiken, die daraus entstehen, mit der Beziehung "betrifft".',
        ),
      },
      { key: 'relevance', label: L('Relevance', 'Bedeutung'), type: 'select', list: true, options: levels },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date', list: true },
    ],
  },
  {
    key: 'interested_parties',
    prefix: 'IPT',
    icon: 'users',
    area: 'governance',
    label: L('Interested party', 'Interessierte Partei'),
    labelPlural: L('Interested parties', 'Interessierte Parteien'),
    description: L(
      'Who has a stake in information security, what they need and which of it the ISMS addresses (ISO/IEC 27001, 4.2).',
      'Wer ein Interesse an der Informationssicherheit hat, was sie brauchen und was davon das ISMS abdeckt (ISO/IEC 27001, 4.2).',
    ),
    statuses: [o('active', 'Active', 'Aktiv', 'blue'), o('inactive', 'Inactive', 'Inaktiv', 'gray')],
    closedStatuses: ['inactive'],
    fields: [
      {
        key: 'kind',
        label: L('Kind', 'Art'),
        type: 'select',
        list: true,
        options: [
          o('customer', 'Customer', 'Kunde'),
          o('employee', 'Employees', 'Mitarbeitende'),
          o('management', 'Management', 'Geschäftsleitung'),
          o('owner', 'Owners and shareholders', 'Eigentümer und Aktionäre'),
          o('authority', 'Authority', 'Behörde'),
          o('regulator', 'Regulator or supervisor', 'Aufsicht'),
          o('supplier', 'Supplier', 'Lieferant'),
          o('partner', 'Partner', 'Partner'),
          o('insurer', 'Insurer', 'Versicherung'),
          o('public', 'Public', 'Öffentlichkeit'),
          o('other', 'Other', 'Andere'),
        ],
      },
      { key: 'needs', label: L('Needs and expectations', 'Bedürfnisse und Erwartungen'), type: 'textarea' },
      {
        key: 'addressed',
        label: L('Addressed by the ISMS', 'Durch das ISMS abgedeckt'),
        type: 'select',
        list: true,
        options: [
          o('fully', 'Fully', 'Vollständig', 'green'),
          o('partly', 'Partly', 'Teilweise', 'amber'),
          o('not', 'Not addressed', 'Nicht abgedeckt', 'gray'),
        ],
      },
      {
        key: 'how_addressed',
        label: L('How, or why not', 'Wie, oder weshalb nicht'),
        type: 'textarea',
        help: L(
          'Through which controls, policies or contracts. Link them as well.',
          'Durch welche Controls, Richtlinien oder Verträge. Verknüpfen Sie diese zusätzlich.',
        ),
      },
      { key: 'influence', label: L('Influence', 'Einfluss'), type: 'rating' },
      { key: 'interest', label: L('Interest', 'Interesse'), type: 'rating' },
      { key: 'contact', label: L('Contact', 'Kontakt'), type: 'text' },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date' },
    ],
  },
  {
    key: 'obligations',
    prefix: 'OBL',
    icon: 'gavel',
    area: 'governance',
    label: L('Obligation', 'Verpflichtung'),
    labelPlural: L('Legal and contractual obligations', 'Rechtliche und vertragliche Verpflichtungen'),
    description: L(
      'Laws, regulations and contracts the organisation must meet, whether they apply and how well (ISO/IEC 27001, A.5.31).',
      'Gesetze, Vorschriften und Verträge, welche die Organisation einhalten muss, ob sie gelten und wie gut (ISO/IEC 27001, A.5.31).',
    ),
    statuses: [
      o('identified', 'Identified', 'Erfasst', 'gray'),
      o('applicable', 'Applicable', 'Anwendbar', 'blue'),
      o('not_applicable', 'Not applicable', 'Nicht anwendbar', 'slate'),
      o('retired', 'Retired', 'Ausser Kraft', 'gray'),
    ],
    closedStatuses: ['not_applicable', 'retired'],
    fields: [
      {
        key: 'kind',
        label: L('Kind', 'Art'),
        type: 'select',
        required: true,
        list: true,
        options: [
          o('law', 'Law', 'Gesetz'),
          o('ordinance', 'Ordinance', 'Verordnung'),
          o('regulation', 'Regulation or supervisory rule', 'Aufsichtsrecht'),
          o('contract', 'Contract', 'Vertrag'),
          o('licence', 'Licence', 'Lizenz'),
          o('standard', 'Standard', 'Standard'),
          o('internal', 'Internal requirement', 'Interne Vorgabe'),
        ],
      },
      {
        key: 'jurisdiction',
        label: L('Jurisdiction', 'Geltungsgebiet'),
        type: 'text',
        help: L('For example CH, EU or a canton.', 'Zum Beispiel CH, EU oder ein Kanton.'),
      },
      {
        key: 'reference',
        label: L('Reference', 'Fundstelle'),
        type: 'text',
        list: true,
        help: L('SR number, article or contract number.', 'SR-Nummer, Artikel oder Vertragsnummer.'),
      },
      { key: 'url', label: L('Source', 'Quelle'), type: 'url' },
      { key: 'summary', label: L('What it requires', 'Was sie verlangt'), type: 'textarea' },
      {
        key: 'applicability_reason',
        label: L('Why it applies or not', 'Weshalb sie gilt oder nicht'),
        type: 'textarea',
        section: L('Applicability and compliance', 'Anwendbarkeit und Einhaltung'),
      },
      {
        key: 'framework_key',
        label: L('Framework in Stellwerk', 'Framework in Stellwerk'),
        type: 'text',
        help: L(
          'The key of a framework that holds its requirements, for example revdsg or nis2. Its coverage is then shown here.',
          'Der Schlüssel eines Frameworks mit seinen Anforderungen, zum Beispiel revdsg oder nis2. Dessen Abdeckung wird dann hier gezeigt.',
        ),
      },
      {
        key: 'compliance',
        label: L('Compliance', 'Einhaltung'),
        type: 'select',
        list: true,
        options: [
          o('compliant', 'Compliant', 'Eingehalten', 'green'),
          o('partly', 'Partly compliant', 'Teilweise eingehalten', 'amber'),
          o('not_compliant', 'Not compliant', 'Nicht eingehalten', 'red'),
          o('not_assessed', 'Not assessed', 'Nicht beurteilt', 'gray'),
        ],
      },
      { key: 'last_assessed', label: L('Last assessed', 'Zuletzt beurteilt'), type: 'date' },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date', list: true },
    ],
    validate: (d) => {
      const key = typeof d.framework_key === 'string' ? d.framework_key.trim() : '';
      if (!key) return [];
      d.framework_key = key;
      return one('SELECT 1 FROM frameworks WHERE key = ?', key)
        ? []
        : [`framework_key: there is no framework with the key ${key}`];
    },
  },
  {
    key: 'bia',
    prefix: 'BIA',
    icon: 'life-buoy',
    area: 'continuity',
    label: L('Business impact analysis', 'Business-Impact-Analyse'),
    labelPlural: L('Business impact analyses', 'Business-Impact-Analysen'),
    description: L(
      'Per process: what an outage costs and how fast it must be back.',
      'Pro Prozess: was ein Ausfall kostet und wie schnell er wieder laufen muss.',
    ),
    statuses: [
      o('draft', 'Draft', 'Entwurf', 'gray'),
      o('approved', 'Approved', 'Freigegeben', 'green'),
      o('outdated', 'Outdated', 'Veraltet', 'amber'),
      o('retired', 'Retired', 'Ausser Betrieb', 'slate'),
    ],
    closedStatuses: ['retired'],
    fields: [
      { key: 'description', label: L('Process or service', 'Prozess oder Dienst'), type: 'textarea' },
      { key: 'criticality', label: L('Criticality', 'Kritikalität'), type: 'select', list: true, options: levels },
      {
        key: 'impact',
        label: L('Impact of an outage', 'Auswirkung eines Ausfalls'),
        type: 'textarea',
        help: L(
          'Financial, legal, operational and on reputation, over time.',
          'Finanziell, rechtlich, betrieblich und auf den Ruf, im Zeitverlauf.',
        ),
      },
      {
        key: 'mtd_hours',
        label: L('MTD (hours)', 'MTD (Stunden)'),
        type: 'number',
        list: true,
        section: L('Recovery objectives', 'Wiederanlaufziele'),
        help: L(
          'Maximum tolerable downtime: after this the damage is no longer acceptable.',
          'Maximal tolerierbare Ausfallzeit: Danach ist der Schaden nicht mehr tragbar.',
        ),
      },
      {
        key: 'rto_hours',
        label: L('RTO (hours)', 'RTO (Stunden)'),
        type: 'number',
        list: true,
        help: L(
          'Recovery time objective: when it is to run again. Not longer than the MTD.',
          'Wiederanlaufzeit: wann es wieder laufen soll. Nicht länger als die MTD.',
        ),
      },
      {
        key: 'rpo_hours',
        label: L('RPO (hours)', 'RPO (Stunden)'),
        type: 'number',
        list: true,
        help: L('Recovery point objective: how much data may be lost at most.', 'Maximal tolerierbarer Datenverlust.'),
      },
      {
        key: 'objectives_met',
        label: L('Recovery objectives', 'Wiederanlaufziele'),
        type: 'select',
        computed: true,
        list: true,
        options: [
          o('consistent', 'Consistent', 'Stimmig', 'green'),
          o('rto_over_mtd', 'RTO longer than MTD', 'RTO länger als MTD', 'red'),
          o('incomplete', 'Incomplete', 'Unvollständig', 'gray'),
        ],
      },
      {
        key: 'dependencies',
        label: L('Depends on', 'Abhängig von'),
        type: 'textarea',
        help: L(
          'Systems, suppliers, people and sites. Link the assets and suppliers as well.',
          'Systeme, Lieferanten, Personen und Standorte. Verknüpfen Sie zusätzlich die Assets und Lieferanten.',
        ),
      },
      { key: 'workaround', label: L('Emergency operation', 'Notbetrieb'), type: 'textarea' },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date', list: true },
      {
        key: 'recovery_proven',
        label: L('Recovery proven', 'Wiederanlauf nachgewiesen'),
        type: 'select',
        computed: true,
        list: true,
        section: L('Recovery readiness', 'Bereitschaft zum Wiederanlauf'),
        help: L(
          'From the approved continuity plans that cover the process and their latest exercise that measured the recovery.',
          'Aus den freigegebenen Kontinuitätsplänen, die den Prozess abdecken, und ihrer letzten Übung, die den Wiederanlauf gemessen hat.',
        ),
        options: [
          o('proven', 'Proven', 'Nachgewiesen', 'green'),
          o('not_met', 'Not met', 'Nicht erreicht', 'red'),
          o('outdated', 'Outdated', 'Veraltet', 'amber'),
          o('untested', 'Untested', 'Ungetestet', 'gray'),
          o('no_plan', 'No plan', 'Kein Plan', 'slate'),
        ],
      },
      {
        key: 'recovery_tested_on',
        label: L('Recovery last tested', 'Wiederanlauf zuletzt getestet'),
        type: 'date',
        computed: true,
      },
      {
        key: 'recovery_achieved_rto',
        label: L('Achieved RTO (hours)', 'Erreichte RTO (Stunden)'),
        type: 'number',
        computed: true,
      },
      {
        key: 'recovery_achieved_rpo',
        label: L('Achieved RPO (hours)', 'Erreichte RPO (Stunden)'),
        type: 'number',
        computed: true,
      },
    ],
    compute: (d) => {
      const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
      const mtd = n(d.mtd_hours),
        rto = n(d.rto_hours);
      d.objectives_met =
        mtd === null || rto === null || n(d.rpo_hours) === null
          ? 'incomplete'
          : rto > mtd
            ? 'rto_over_mtd'
            : 'consistent';
    },
  },
  {
    key: 'trainings',
    prefix: 'TRN',
    icon: 'graduation-cap',
    area: 'awareness',
    label: L('Training', 'Schulung'),
    labelPlural: L('Trainings', 'Schulungen'),
    description: L(
      'Courses, briefings and phishing simulations: what people must learn. Campaigns assign them and track who completed them.',
      'Kurse, Unterweisungen und Phishing-Simulationen: was Mitarbeitende lernen müssen. Kampagnen weisen sie zu und halten fest, wer sie abgeschlossen hat.',
    ),
    statuses: [
      o('draft', 'Draft', 'Entwurf', 'gray'),
      o('active', 'Active', 'Aktiv', 'green'),
      o('retired', 'Retired', 'Zurückgezogen', 'slate'),
    ],
    closedStatuses: ['retired'],
    fields: [
      {
        key: 'kind',
        label: L('Kind', 'Art'),
        type: 'select',
        required: true,
        list: true,
        options: [
          o('elearning', 'E-learning', 'E-Learning'),
          o('classroom', 'Classroom', 'Präsenzschulung'),
          o('briefing', 'Briefing', 'Unterweisung'),
          o('phishing', 'Phishing simulation', 'Phishing-Simulation'),
          o('reading', 'Policy reading', 'Lesen einer Richtlinie'),
          o('exercise', 'Exercise', 'Übung'),
        ],
      },
      { key: 'description', label: L('Description', 'Beschreibung'), type: 'textarea' },
      {
        key: 'audience_note',
        label: L('Who must take it', 'Wer sie absolvieren muss'),
        type: 'text',
        help: L(
          'In words. Who is actually assigned is set on the campaign.',
          'In Worten. Wer tatsächlich zugewiesen ist, legt die Kampagne fest.',
        ),
      },
      { key: 'mandatory', label: L('Mandatory', 'Obligatorisch'), type: 'boolean', list: true },
      {
        key: 'management',
        label: L('For management bodies', 'Für Leitungsorgane'),
        type: 'boolean',
        help: L(
          'Training of the management body (NIS 2 Art. 20 para. 2).',
          'Schulung des Leitungsorgans (NIS 2 Art. 20 Abs. 2).',
        ),
      },
      {
        key: 'frequency',
        label: L('Frequency', 'Häufigkeit'),
        type: 'select',
        list: true,
        options: [
          o('once', 'Once', 'Einmalig'),
          o('yearly', 'Every year', 'Jährlich'),
          o('two_years', 'Every two years', 'Alle zwei Jahre'),
        ],
      },
      {
        key: 'assign_continuously',
        label: L('Assign again after each completion', 'Nach jedem Abschluss erneut zuweisen'),
        type: 'boolean',
        help: L(
          'Each person gets the training again one frequency after they last completed it, instead of a new campaign for everyone.',
          'Jede Person erhält die Schulung eine Häufigkeit nach ihrem letzten Abschluss erneut, statt einer neuen Kampagne für alle.',
        ),
      },
      { key: 'duration_minutes', label: L('Duration (minutes)', 'Dauer (Minuten)'), type: 'number' },
      {
        key: 'provider',
        label: L('Provider', 'Anbieter'),
        type: 'text',
        help: L(
          'Internal, or a supplier (link it with "provided by").',
          'Intern, oder ein Lieferant (verknüpfen mit "erbracht von").',
        ),
      },
      { key: 'url', label: L('Where the course is', 'Wo die Schulung ist'), type: 'url' },
      { key: 'pass_mark', label: L('Pass mark (%)', 'Bestehensgrenze (%)'), type: 'number' },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date' },
      {
        key: 'assigned_count',
        label: L('Assigned', 'Zugewiesen'),
        type: 'number',
        computed: true,
        section: L('Status', 'Stand'),
        help: L(
          'From the campaigns: each person counts once, with their latest assignment.',
          'Aus den Kampagnen: Jede Person zählt einmal, mit ihrer letzten Zuweisung.',
        ),
      },
      { key: 'completed_count', label: L('Completed', 'Abgeschlossen'), type: 'number', computed: true },
      { key: 'overdue_count', label: L('Overdue', 'Überfällig'), type: 'number', computed: true },
      {
        key: 'completion_rate',
        label: L('Completion (%)', 'Abschlussquote (%)'),
        type: 'number',
        computed: true,
        list: true,
      },
      { key: 'last_completed', label: L('Last completed', 'Zuletzt abgeschlossen'), type: 'date', computed: true },
    ],
    validate: (d) =>
      typeof d.pass_mark === 'number' && (d.pass_mark < 0 || d.pass_mark > 100) ? ['pass_mark: between 0 and 100'] : [],
  },
  {
    key: 'bc_plans',
    prefix: 'BCP',
    icon: 'life-buoy',
    area: 'continuity',
    label: L('Continuity plan', 'Kontinuitätsplan'),
    labelPlural: L('Continuity plans', 'Kontinuitätspläne'),
    description: L(
      'Business continuity, disaster recovery and crisis plans, playbooks and restore procedures: approved through document control and tested in exercises.',
      'Pläne für Geschäftsfortführung, IT-Wiederherstellung und Krisen, Playbooks und Wiederherstellungsverfahren: über die Dokumentenlenkung freigegeben und in Übungen getestet.',
    ),
    statuses: [
      o('draft', 'Draft', 'Entwurf', 'gray'),
      o('review', 'In review', 'In Prüfung', 'amber'),
      o('approved', 'Approved', 'Freigegeben', 'green'),
      o('retired', 'Retired', 'Zurückgezogen', 'slate'),
    ],
    closedStatuses: ['retired'],
    guard: { statuses: ['review', 'approved', 'retired'] },
    controlled: {
      contentFields: [
        'title',
        'kind',
        'scope',
        'activation',
        'roles',
        'steps',
        'strategy',
        'achievable_rto_hours',
        'achievable_rpo_hours',
        'exercise_frequency',
        'version',
        'approved_on',
      ],
      versionField: 'version',
      approvedOnField: 'approved_on',
    },
    fields: [
      {
        key: 'kind',
        label: L('Kind', 'Art'),
        type: 'select',
        required: true,
        list: true,
        options: [
          o('bcp', 'Business continuity plan', 'Geschäftsfortführungsplan'),
          o('drp', 'IT disaster recovery plan', 'IT-Disaster-Recovery-Plan'),
          o('crisis', 'Crisis management plan', 'Krisenmanagementplan'),
          o('playbook', 'Incident response playbook', 'Incident-Response-Playbook'),
          o('backup', 'Backup and restore procedure', 'Backup- und Restore-Verfahren'),
        ],
      },
      { key: 'version', label: L('Version', 'Version'), type: 'text', list: true },
      {
        key: 'scope',
        label: L('Processes and systems covered', 'Abgedeckte Prozesse und Systeme'),
        type: 'textarea',
        help: L(
          'Link the business impact analyses it covers (relation "covers") and the assets and suppliers it needs.',
          'Verknüpfen Sie die abgedeckten Business-Impact-Analysen (Beziehung "deckt ab") und die benötigten Assets und Lieferanten.',
        ),
      },
      {
        key: 'activation',
        label: L('Activation', 'Auslösung'),
        type: 'textarea',
        help: L('When the plan is activated, and by whom.', 'Wann der Plan ausgelöst wird, und von wem.'),
      },
      {
        key: 'roles',
        label: L('Roles and contacts', 'Rollen und Kontakte'),
        type: 'markdown',
        help: L(
          'Roles with deputies and how to reach them.',
          'Rollen mit Stellvertretungen und wie sie erreichbar sind.',
        ),
      },
      { key: 'steps', label: L('Recovery steps', 'Schritte zum Wiederanlauf'), type: 'markdown' },
      {
        key: 'strategy',
        label: L('Strategy', 'Strategie'),
        type: 'select',
        section: L('Capability', 'Leistungsfähigkeit'),
        options: [
          o('hot', 'Hot standby', 'Hot Standby'),
          o('warm', 'Warm standby', 'Warm Standby'),
          o('cold', 'Cold standby', 'Cold Standby'),
          o('restore', 'Restore from backup', 'Wiederherstellung aus dem Backup'),
          o('manual', 'Manual workaround', 'Manueller Notbetrieb'),
          o('supplier', 'By a supplier', 'Durch einen Lieferanten'),
        ],
      },
      {
        key: 'achievable_rto_hours',
        label: L('Designed RTO (hours)', 'Ausgelegte RTO (Stunden)'),
        type: 'number',
        help: L(
          'What the plan is designed to achieve. It must not be longer than the RTO of the processes it covers.',
          'Wofür der Plan ausgelegt ist. Sie darf nicht länger sein als die RTO der abgedeckten Prozesse.',
        ),
      },
      { key: 'achievable_rpo_hours', label: L('Designed RPO (hours)', 'Ausgelegte RPO (Stunden)'), type: 'number' },
      {
        key: 'exercise_frequency',
        label: L('Exercise', 'Übung'),
        type: 'select',
        section: L('Exercises', 'Übungen'),
        options: [
          o('half_yearly', 'Every six months', 'Halbjährlich'),
          o('yearly', 'Every year', 'Jährlich'),
          o('two_years', 'Every two years', 'Alle zwei Jahre'),
        ],
      },
      { key: 'last_exercised', label: L('Last exercised', 'Zuletzt geübt'), type: 'date', computed: true },
      { key: 'next_exercise', label: L('Next exercise', 'Nächste Übung'), type: 'date', computed: true, list: true },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date' },
      { key: 'approved_on', label: L('Approved on', 'Freigegeben am'), type: 'date' },
    ],
  },
  {
    key: 'bc_exercises',
    prefix: 'BCX',
    icon: 'calendar',
    area: 'continuity',
    label: L('Exercise', 'Übung'),
    labelPlural: L('Continuity exercises', 'Kontinuitätsübungen'),
    description: L(
      'Exercises and tests of continuity plans, and real events that showed how recovery works.',
      'Übungen und Tests der Kontinuitätspläne, und echte Ereignisse, die gezeigt haben, wie der Wiederanlauf funktioniert.',
    ),
    statuses: [
      o('planned', 'Planned', 'Geplant', 'blue'),
      o('held', 'Held', 'Durchgeführt', 'green'),
      o('cancelled', 'Cancelled', 'Abgesagt', 'gray'),
    ],
    closedStatuses: ['held', 'cancelled'],
    fields: [
      {
        key: 'kind',
        label: L('Kind', 'Art'),
        type: 'select',
        required: true,
        list: true,
        options: [
          o('walkthrough', 'Walkthrough', 'Durchsprache'),
          o('tabletop', 'Tabletop exercise', 'Planspiel'),
          o('simulation', 'Simulation', 'Simulation'),
          o('restore', 'Technical restore test', 'Technischer Wiederherstellungstest'),
          o('failover', 'Failover test', 'Failover-Test'),
          o('full', 'Full test', 'Volltest'),
          o('real_event', 'Real event', 'Echtes Ereignis'),
        ],
        help: L(
          'Real event: an outage that was handled with the plan. Link the incident.',
          'Echtes Ereignis: ein Ausfall, der mit dem Plan bewältigt wurde. Verknüpfen Sie den Incident.',
        ),
      },
      { key: 'planned_for', label: L('Planned for', 'Geplant für'), type: 'date', list: true },
      { key: 'held_on', label: L('Held on', 'Durchgeführt am'), type: 'date', list: true },
      {
        key: 'scenario',
        label: L('Scenario', 'Szenario'),
        type: 'textarea',
        help: L(
          'Link the plans it tests (relation "tests").',
          'Verknüpfen Sie die getesteten Pläne (Beziehung "prüft").',
        ),
      },
      { key: 'participants', label: L('Participants', 'Teilnehmende'), type: 'text' },
      {
        key: 'objectives',
        label: L('Objectives', 'Ziele'),
        type: 'textarea',
        help: L('What the exercise was to show.', 'Was die Übung zeigen sollte.'),
      },
      {
        key: 'achieved_rto_hours',
        label: L('Achieved RTO (hours)', 'Erreichte RTO (Stunden)'),
        type: 'number',
        section: L('Result', 'Ergebnis'),
        help: L('Measured time until the process ran again.', 'Gemessene Zeit, bis der Prozess wieder lief.'),
      },
      {
        key: 'achieved_rpo_hours',
        label: L('Achieved RPO (hours)', 'Erreichte RPO (Stunden)'),
        type: 'number',
        help: L('Measured data loss.', 'Gemessener Datenverlust.'),
      },
      {
        key: 'result',
        label: L('Result', 'Ergebnis'),
        type: 'select',
        list: true,
        options: [
          o('passed', 'Passed', 'Bestanden', 'green'),
          o('partly', 'Partly passed', 'Teilweise bestanden', 'amber'),
          o('failed', 'Failed', 'Nicht bestanden', 'red'),
        ],
      },
      { key: 'observations', label: L('Observations', 'Beobachtungen'), type: 'markdown' },
      {
        key: 'lessons',
        label: L('Lessons learned', 'Lessons Learned'),
        type: 'textarea',
        help: L(
          'Link a corrective action for what must change.',
          'Verknüpfen Sie eine Korrekturmassnahme für das, was sich ändern muss.',
        ),
      },
    ],
    validate: (d) => {
      const out: string[] = [];
      for (const k of ['achieved_rto_hours', 'achieved_rpo_hours'])
        if (typeof d[k] === 'number' && d[k] < 0) out.push(`${k}: must not be negative`);
      if (isDate(d.held_on) && d.held_on > new Date().toISOString().slice(0, 10))
        out.push('held_on: cannot be in the future');
      return out;
    },
  },
  {
    key: 'processing_activities',
    prefix: 'PRA',
    icon: 'database',
    area: 'privacy',
    label: L('Processing activity', 'Bearbeitungstätigkeit'),
    labelPlural: L('Processing activities', 'Bearbeitungstätigkeiten'),
    description: L(
      'Register of processing activities (DSG Art. 12, GDPR Art. 30): what personal data is processed, why, for whom and how long, and whether a DPIA is needed.',
      'Verzeichnis der Bearbeitungstätigkeiten (DSG Art. 12, DSGVO Art. 30): welche Personendaten wozu, für wen und wie lange bearbeitet werden, und ob eine DSFA nötig ist.',
    ),
    statuses: [
      o('draft', 'Draft', 'Entwurf', 'gray'),
      o('active', 'Active', 'Aktiv', 'green'),
      o('retired', 'Retired', 'Ausser Betrieb', 'slate'),
    ],
    closedStatuses: ['retired'],
    fields: [
      {
        key: 'role',
        label: L('Our role', 'Unsere Rolle'),
        type: 'select',
        required: true,
        list: true,
        options: [
          o('controller', 'Controller', 'Verantwortlicher'),
          o('joint', 'Joint controller', 'Gemeinsam Verantwortlicher'),
          o('processor', 'Processor', 'Auftragsbearbeiter'),
        ],
        help: L(
          'Processor: we process the data on behalf of a customer. Filter the list by this field to see those activities.',
          'Auftragsbearbeiter: Wir bearbeiten die Daten im Auftrag eines Kunden. Filtern Sie die Liste nach diesem Feld, um diese Tätigkeiten zu sehen.',
        ),
      },
      {
        key: 'controller',
        label: L('Controller', 'Verantwortlicher'),
        type: 'text',
        help: L(
          'Name and contact of the controller, when we act as processor.',
          'Name und Kontakt des Verantwortlichen, wenn wir Auftragsbearbeiter sind.',
        ),
      },
      { key: 'purpose', label: L('Purpose', 'Bearbeitungszweck'), type: 'textarea', required: true },
      {
        key: 'legal_basis',
        label: L('Legal basis', 'Rechtsgrundlage'),
        type: 'select',
        options: [
          o('consent', 'Consent', 'Einwilligung'),
          o('contract', 'Contract', 'Vertrag'),
          o('legal_obligation', 'Legal obligation', 'Rechtliche Verpflichtung'),
          o('vital_interest', 'Vital interest', 'Lebenswichtige Interessen'),
          o('public_task', 'Public task', 'Öffentliche Aufgabe'),
          o('legitimate_interest', 'Legitimate interest', 'Berechtigtes Interesse'),
          o('not_needed', 'Not needed (DSG)', 'Nicht nötig (DSG)'),
        ],
        help: L(
          'The DSG needs a justification only where processing infringes personality rights; the GDPR always needs a legal basis.',
          'Das DSG verlangt einen Rechtfertigungsgrund nur bei einer Persönlichkeitsverletzung; die DSGVO verlangt immer eine Rechtsgrundlage.',
        ),
      },
      {
        key: 'data_subjects',
        label: L('Data subjects', 'Betroffene Personen'),
        type: 'text',
        list: true,
        help: L(
          'Categories, for example employees, customers, applicants.',
          'Kategorien, zum Beispiel Mitarbeitende, Kunden, Bewerbende.',
        ),
      },
      {
        key: 'data_categories',
        label: L('Categories of personal data', 'Kategorien von Personendaten'),
        type: 'textarea',
      },
      {
        key: 'sensitive',
        label: L('Sensitive personal data', 'Besonders schützenswerte Personendaten'),
        type: 'boolean',
        section: L('Risk to the people concerned', 'Risiko für die betroffenen Personen'),
        help: L(
          'Health, religion, political views, biometric or genetic data, criminal proceedings, social aid (DSG Art. 5 c, GDPR Art. 9).',
          'Gesundheit, Religion, politische Ansichten, biometrische oder genetische Daten, Strafverfahren, Sozialhilfe (DSG Art. 5 Bst. c, DSGVO Art. 9).',
        ),
      },
      {
        key: 'profiling',
        label: L('Profiling', 'Profiling'),
        type: 'select',
        options: [
          o('none', 'None', 'Keines'),
          o('profiling', 'Profiling', 'Profiling'),
          o('high_risk', 'High-risk profiling', 'Profiling mit hohem Risiko'),
        ],
      },
      {
        key: 'monitoring',
        label: L('Systematic monitoring of public areas', 'Systematische Überwachung öffentlicher Bereiche'),
        type: 'boolean',
      },
      {
        key: 'scale',
        label: L('Scale', 'Umfang'),
        type: 'select',
        options: [o('small', 'Small', 'Klein'), o('medium', 'Medium', 'Mittel'), o('large', 'Large', 'Umfangreich')],
      },
      {
        key: 'dpia_needed',
        label: L('DPIA', 'DSFA'),
        type: 'select',
        computed: true,
        list: true,
        options: [
          o('required', 'Required', 'Nötig', 'red'),
          o('recommended', 'Recommended', 'Empfohlen', 'amber'),
          o('not_required', 'Not required', 'Nicht nötig', 'green'),
          o('not_assessed', 'Not assessed', 'Nicht beurteilt', 'gray'),
        ],
      },
      {
        key: 'recipients',
        label: L('Recipients', 'Empfänger'),
        type: 'textarea',
        section: L('Disclosure', 'Bekanntgabe'),
        help: L(
          'Categories of recipients. Link the suppliers that process the data for us.',
          'Kategorien von Empfängern. Verknüpfen Sie die Lieferanten, die die Daten für uns bearbeiten.',
        ),
      },
      { key: 'abroad', label: L('Disclosed abroad', 'Bekanntgabe ins Ausland'), type: 'boolean' },
      { key: 'countries', label: L('Countries', 'Staaten'), type: 'text' },
      {
        key: 'safeguard',
        label: L('Safeguard', 'Garantie'),
        type: 'select',
        options: [
          o(
            'adequacy',
            'Adequate level of protection (Federal Council list)',
            'Angemessener Schutz (Liste des Bundesrates)',
          ),
          o('scc', 'Standard contractual clauses', 'Standardvertragsklauseln'),
          o('bcr', 'Binding corporate rules', 'Verbindliche unternehmensinterne Datenschutzvorschriften'),
          o('consent', 'Consent', 'Einwilligung'),
          o('exception', 'Other exception (DSG Art. 17)', 'Andere Ausnahme (DSG Art. 17)'),
        ],
      },
      {
        key: 'retention',
        label: L('Retention', 'Aufbewahrung'),
        type: 'text',
        section: L('Retention and security', 'Aufbewahrung und Sicherheit'),
        help: L(
          'How long the data is kept, or the criteria for it.',
          'Wie lange die Daten aufbewahrt werden, oder die Kriterien dafür.',
        ),
      },
      {
        key: 'security_measures',
        label: L('Security measures', 'Massnahmen zur Datensicherheit'),
        type: 'textarea',
        help: L(
          'A general description. Link the controls and the systems (assets) used.',
          'Eine allgemeine Beschreibung. Verknüpfen Sie die Controls und die genutzten Systeme (Assets).',
        ),
      },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date', list: true },
    ],
    compute: (d) => {
      d.dpia_needed = dpiaRule(d).needed;
    },
  },
  {
    key: 'dpias',
    prefix: 'DPI',
    icon: 'scale',
    area: 'privacy',
    label: L('Data protection impact assessment', 'Datenschutz-Folgenabschätzung'),
    labelPlural: L('DPIAs', 'DSFA'),
    description: L(
      'Data protection impact assessments (DSG Art. 22, GDPR Art. 35), signed off with a sealed decision.',
      'Datenschutz-Folgenabschätzungen (DSG Art. 22, DSGVO Art. 35), mit einem versiegelten Entscheid abgeschlossen.',
    ),
    statuses: [
      o('draft', 'Draft', 'Entwurf', 'gray'),
      o('in_review', 'In review', 'In Prüfung', 'blue'),
      o('signed_off', 'Signed off', 'Abgeschlossen', 'green'),
      o('consultation', 'FDPIC consultation', 'Konsultation EDÖB', 'orange'),
      o('closed', 'Closed', 'Erledigt', 'slate'),
    ],
    closedStatuses: ['closed'],
    guard: { statuses: ['signed_off', 'consultation'] },
    fields: [
      {
        key: 'description',
        label: L('Planned processing', 'Geplante Bearbeitung'),
        type: 'markdown',
        help: L(
          'Link the processing activities this DPIA is for.',
          'Verknüpfen Sie die Bearbeitungstätigkeiten, für die diese DSFA gilt.',
        ),
      },
      {
        key: 'necessity',
        label: L('Necessity and proportionality', 'Notwendigkeit und Verhältnismässigkeit'),
        type: 'textarea',
      },
      {
        key: 'risks_to_subjects',
        label: L('Risks to the people concerned', 'Risiken für die betroffenen Personen'),
        type: 'textarea',
        help: L(
          'Risks to their personality and fundamental rights. Record them as risks of the category "Data protection" as well, and link them.',
          'Risiken für ihre Persönlichkeit und Grundrechte. Erfassen Sie sie zusätzlich als Risiken der Kategorie "Datenschutz" und verknüpfen Sie sie.',
        ),
      },
      { key: 'measures', label: L('Planned measures', 'Vorgesehene Massnahmen'), type: 'textarea' },
      {
        key: 'residual_risk',
        label: L('Residual risk', 'Restrisiko'),
        type: 'select',
        list: true,
        options: [
          o('low', 'Low', 'Tief', 'green'),
          o('medium', 'Medium', 'Mittel', 'amber'),
          o('high', 'High', 'Hoch', 'red'),
        ],
        help: L(
          'High despite the measures: the FDPIC must be consulted before the processing starts (DSG Art. 23).',
          'Trotz der Massnahmen hoch: Der EDÖB muss vor Beginn der Bearbeitung konsultiert werden (DSG Art. 23).',
        ),
      },
      {
        key: 'dpo_consulted',
        label: L('Data protection advisor consulted', 'Datenschutzberater konsultiert'),
        type: 'boolean',
        section: L('Consultation', 'Konsultation'),
      },
      { key: 'dpo_opinion', label: L('Opinion of the advisor', 'Stellungnahme des Beraters'), type: 'textarea' },
      {
        key: 'fdpic_consultation',
        label: L('FDPIC consultation', 'Konsultation EDÖB'),
        type: 'select',
        list: true,
        options: [
          o('not_needed', 'Not needed', 'Nicht nötig', 'gray'),
          o('needed', 'Needed', 'Nötig', 'red'),
          o('submitted', 'Submitted', 'Eingereicht', 'amber'),
          o('answered', 'Answered', 'Beantwortet', 'green'),
        ],
      },
      { key: 'fdpic_answer', label: L('Answer of the FDPIC', 'Antwort des EDÖB'), type: 'textarea' },
      { key: 'review_date', label: L('Next review', 'Nächste Überprüfung'), type: 'date', list: true },
    ],
  },
  {
    key: 'corrective_actions',
    prefix: 'CAP',
    icon: 'wrench',
    area: 'audit',
    label: L('Corrective action', 'Korrekturmassnahme'),
    labelPlural: L('Corrective actions', 'Korrekturmassnahmen'),
    description: L(
      'From nonconformity to proof that the fix worked: cause, correction, action, effectiveness.',
      'Von der Abweichung bis zum Beleg, dass die Korrektur gewirkt hat: Ursache, Korrektur, Massnahme, Wirksamkeit.',
    ),
    statuses: [
      o('open', 'Open', 'Offen', 'red'),
      o('analysis', 'Cause analysis', 'Ursachenanalyse', 'orange'),
      o('in_progress', 'In progress', 'In Umsetzung', 'amber'),
      o('implemented', 'Implemented', 'Umgesetzt', 'blue'),
      o('effective', 'Effective', 'Wirksam', 'green'),
      o('not_effective', 'Not effective', 'Nicht wirksam', 'red'),
      o('closed', 'Closed', 'Geschlossen', 'gray'),
    ],
    closedStatuses: ['effective', 'closed'],
    fields: [
      {
        key: 'source',
        label: L('Source', 'Herkunft'),
        type: 'select',
        list: true,
        options: [
          o('audit', 'Audit finding', 'Auditfeststellung'),
          o('incident', 'Incident', 'Incident'),
          o('management_review', 'Management review', 'Managementbewertung'),
          o('risk', 'Risk assessment', 'Risikobeurteilung'),
          o('complaint', 'Complaint', 'Reklamation'),
          o('other', 'Other', 'Anderes'),
        ],
      },
      {
        key: 'description',
        label: L('Nonconformity', 'Abweichung'),
        type: 'textarea',
        help: L(
          'What was found, and against which requirement.',
          'Was festgestellt wurde und gegen welche Anforderung.',
        ),
      },
      {
        key: 'correction',
        label: L('Correction', 'Sofortkorrektur'),
        type: 'textarea',
        help: L('What was done at once to contain it.', 'Was sofort getan wurde, um die Abweichung einzudämmen.'),
      },
      {
        key: 'root_cause',
        label: L('Root cause', 'Ursache'),
        type: 'textarea',
        help: L(
          'Why it happened, and whether it can happen elsewhere.',
          'Weshalb es geschah und ob es andernorts auch geschehen kann.',
        ),
      },
      {
        key: 'action',
        label: L('Corrective action', 'Korrekturmassnahme'),
        type: 'textarea',
        help: L(
          'What removes the cause, so it does not happen again.',
          'Was die Ursache beseitigt, damit es nicht wieder geschieht.',
        ),
      },
      { key: 'due_date', label: L('To be implemented by', 'Umzusetzen bis'), type: 'date', list: true },
      {
        key: 'review_date',
        label: L('Effectiveness check on', 'Wirksamkeitsprüfung am'),
        type: 'date',
        list: true,
        section: L('Effectiveness', 'Wirksamkeit'),
      },
      {
        key: 'effectiveness',
        label: L('Result of the check', 'Ergebnis der Prüfung'),
        type: 'select',
        list: true,
        options: [
          o('effective', 'Effective', 'Wirksam', 'green'),
          o('partly', 'Partly effective', 'Teilweise wirksam', 'amber'),
          o('not_effective', 'Not effective', 'Nicht wirksam', 'red'),
        ],
      },
      { key: 'effectiveness_notes', label: L('How it was checked', 'Wie geprüft wurde'), type: 'textarea' },
    ],
  },
  {
    key: 'audit_programme',
    prefix: 'APG',
    icon: 'calendar',
    area: 'audit',
    label: L('Audit programme item', 'Auditprogramm-Eintrag'),
    labelPlural: L('Audit programme', 'Auditprogramm'),
    description: L(
      'Which areas are audited how often, when last and when next.',
      'Welche Bereiche wie oft auditiert werden, wann zuletzt und wann wieder.',
    ),
    statuses: [
      o('planned', 'Planned', 'Geplant', 'blue'),
      o('scheduled', 'Scheduled', 'Terminiert', 'amber'),
      o('done', 'Done for this cycle', 'In diesem Zyklus erledigt', 'green'),
      o('dropped', 'Dropped', 'Gestrichen', 'slate'),
    ],
    closedStatuses: ['dropped'],
    fields: [
      {
        key: 'description',
        label: L('Area and scope', 'Bereich und Umfang'),
        type: 'textarea',
        help: L(
          'The process, site, system or clauses to be audited.',
          'Der Prozess, Standort, das System oder die Kapitel, die auditiert werden.',
        ),
      },
      {
        key: 'criteria',
        label: L('Audit criteria', 'Auditkriterien'),
        type: 'text',
        list: true,
        help: L(
          'For example ISO/IEC 27001 clauses 4 to 10, or a policy.',
          'Zum Beispiel ISO/IEC 27001 Kapitel 4 bis 10 oder eine Richtlinie.',
        ),
      },
      {
        key: 'type',
        label: L('Type', 'Typ'),
        type: 'select',
        list: true,
        options: [
          o('internal', 'Internal audit', 'Internes Audit'),
          o('external', 'External audit', 'Externes Audit'),
          o('supplier', 'Supplier audit', 'Lieferantenaudit'),
          o('management_review', 'Management review', 'Managementbewertung'),
        ],
      },
      {
        key: 'frequency',
        label: L('Frequency', 'Rhythmus'),
        type: 'select',
        list: true,
        options: [
          o('yearly', 'Every year', 'Jährlich'),
          o('two_years', 'Every two years', 'Alle zwei Jahre'),
          o('three_years', 'Every three years', 'Alle drei Jahre'),
          o('on_demand', 'When needed', 'Bei Bedarf'),
        ],
      },
      {
        key: 'reason',
        label: L('Why this frequency', 'Begründung des Rhythmus'),
        type: 'textarea',
        help: L(
          'Importance of the area, changes and results of earlier audits.',
          'Bedeutung des Bereichs, Änderungen und Ergebnisse früherer Audits.',
        ),
      },
      {
        key: 'auditor',
        label: L('Auditor', 'Auditor'),
        type: 'text',
        help: L('Somebody who does not audit their own work.', 'Jemand, der nicht die eigene Arbeit auditiert.'),
      },
      { key: 'last_audit', label: L('Last audited', 'Zuletzt auditiert'), type: 'date', list: true },
      { key: 'due_date', label: L('Next audit', 'Nächstes Audit'), type: 'date', list: true },
    ],
  },
  {
    key: 'tasks',
    prefix: 'TSK',
    icon: 'check-square',
    area: 'work',
    label: L('Task', 'Aufgabe'),
    labelPlural: L('Tasks', 'Aufgaben'),
    description: L('Actions, measures and follow-ups.', 'Aufgaben, Massnahmen und Pendenzen.'),
    statuses: [
      o('open', 'Open', 'Offen', 'blue'),
      o('in_progress', 'In progress', 'In Arbeit', 'amber'),
      o('done', 'Done', 'Erledigt', 'green'),
      o('cancelled', 'Cancelled', 'Abgebrochen', 'gray'),
    ],
    closedStatuses: ['done', 'cancelled'],
    fields: [
      { key: 'description', label: L('Description', 'Beschreibung'), type: 'textarea' },
      { key: 'priority', label: L('Priority', 'Priorität'), type: 'select', list: true, options: levels },
      { key: 'due_date', label: L('Due date', 'Fällig am'), type: 'date', list: true },
      {
        key: 'recurrence',
        label: L('Repeats', 'Wiederholung'),
        type: 'select',
        help: L(
          'When the task is done, the next one is created with the next due date.',
          'Sobald die Aufgabe erledigt ist, entsteht die nächste mit dem nächsten Fälligkeitsdatum.',
        ),
        options: RECURRENCE_OPTIONS.map(([v, en, de]) => o(v, en, de)),
      },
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
    if (customModules.some((c) => c.key === b.key || c.prefix === b.prefix)) {
      shadowedBuiltins.push(b.key);
      continue;
    }
    const extra = (customFields[b.key] ?? []).map((f, i) => ({
      ...f,
      custom: true,
      ...(i === 0 && !f.section ? { section: L('Additional fields', 'Weitere Angaben') } : {}),
    }));
    modules.push({ ...b, fields: [...b.fields, ...extra] });
  }
  for (const c of customModules) {
    const { group, ...rest } = c as ModuleDef & { group?: string };
    modules.push({
      ...rest,
      area: areaOf(c.area, group),
      custom: true,
      fields: c.fields.map((f) => ({ ...f, custom: true })),
    });
  }
  for (const m of modules) moduleMap.set(m.key, m);
  permissionCatalogue.length = 0;
  permissionCatalogue.push(
    ...modules.flatMap((m) => [
      { key: `${m.key}.read`, label: L(`${m.labelPlural.en}: read`, `${m.labelPlural.de}: lesen`) },
      { key: `${m.key}.create`, label: L(`${m.labelPlural.en}: create`, `${m.labelPlural.de}: erfassen`) },
      { key: `${m.key}.update`, label: L(`${m.labelPlural.en}: edit`, `${m.labelPlural.de}: bearbeiten`) },
      { key: `${m.key}.delete`, label: L(`${m.labelPlural.en}: delete`, `${m.labelPlural.de}: löschen`) },
      ...(m.controlled
        ? [
            {
              key: `${m.key}.approve`,
              label: L(
                `${m.labelPlural.en}: approve, retire and confirm`,
                `${m.labelPlural.de}: freigeben, zurückziehen und bestätigen`,
              ),
            },
          ]
        : []),
    ]),
    ...FIXED_PERMISSIONS,
  );
}

export class ValidationError extends Error {
  constructor(public issues: string[]) {
    super(issues.join('; '));
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A day that exists: 2026-02-30 and 2026-99-99 have the right shape and are not dates. */
export const isDate = (v: unknown): v is string => {
  if (typeof v !== 'string' || !DATE.test(v)) return false;
  const d = new Date(v + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/**
 * Whether a processing activity needs a data protection impact assessment, after DSG Art. 22 para. 2 and GDPR Art. 35
 * para. 3: a hint with its reasons, people decide in the end. Not assessed until the risk questions are answered.
 */
export function dpiaRule(d: Record<string, unknown>): {
  needed: 'required' | 'recommended' | 'not_required' | 'not_assessed';
  reasons: Label[];
} {
  if (d.sensitive == null && d.profiling == null && d.monitoring == null && d.scale == null)
    return { needed: 'not_assessed', reasons: [] };
  const large = d.scale === 'large';
  const required: Label[] = [],
    recommended: Label[] = [];
  if (d.sensitive === true && large)
    required.push(
      L('Sensitive personal data on a large scale', 'Besonders schützenswerte Personendaten in grossem Umfang'),
    );
  else if (d.sensitive === true)
    recommended.push(L('Sensitive personal data', 'Besonders schützenswerte Personendaten'));
  if (d.profiling === 'high_risk') required.push(L('High-risk profiling', 'Profiling mit hohem Risiko'));
  else if (d.profiling === 'profiling') recommended.push(L('Profiling', 'Profiling'));
  if (d.monitoring === true && large)
    required.push(
      L(
        'Systematic monitoring of public areas on a large scale',
        'Systematische umfangreiche Überwachung öffentlicher Bereiche',
      ),
    );
  else if (d.monitoring === true)
    recommended.push(L('Systematic monitoring of public areas', 'Systematische Überwachung öffentlicher Bereiche'));
  if (required.length) return { needed: 'required', reasons: required };
  if (recommended.length) return { needed: 'recommended', reasons: recommended };
  return { needed: 'not_required', reasons: [] };
}

let scaleSize: (scale: NonNullable<Field['scale']>) => number = () => 5;
/** services/riskMethod.ts says how many levels each scale has. */
export const setScaleSize = (fn: typeof scaleSize) => {
  scaleSize = fn;
};

/** Validates and normalises the custom data of a record. Unknown keys are dropped. */
export function validateData(
  mod: ModuleDef,
  input: Record<string, unknown>,
  existing?: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...existing };
  const issues: string[] = [];
  for (const f of mod.fields) {
    if (f.computed) continue;
    if (!(f.key in input)) continue;
    let v = input[f.key];
    if (v === '' || v === undefined) v = null;
    if (v === null) {
      out[f.key] = null;
      continue;
    }
    switch (f.type) {
      case 'number':
      case 'rating': {
        const n = typeof v === 'string' ? Number(v) : v;
        if (typeof n !== 'number' || !Number.isFinite(n)) issues.push(`${f.key}: must be a number`);
        else if (f.type === 'rating' && (!Number.isInteger(n) || n < 1 || n > (f.scale ? scaleSize(f.scale) : 5)))
          issues.push(`${f.key}: must be between 1 and ${f.scale ? scaleSize(f.scale) : 5}`);
        else out[f.key] = n;
        break;
      }
      case 'boolean':
        if (typeof v !== 'boolean') issues.push(`${f.key}: must be true or false`);
        else out[f.key] = v;
        break;
      case 'select':
        if (typeof v !== 'string' || !f.options!.some((x) => x.value === v))
          issues.push(`${f.key}: must be one of ${f.options!.map((x) => x.value).join(', ')}`);
        else out[f.key] = v;
        break;
      case 'date':
        if (!isDate(v)) issues.push(`${f.key}: must be a date (YYYY-MM-DD)`);
        else out[f.key] = v;
        break;
      case 'datetime':
        if (typeof v !== 'string' || !DATETIME.test(v) || Number.isNaN(Date.parse(v)))
          issues.push(`${f.key}: must be an ISO date-time`);
        else out[f.key] = v;
        break;
      case 'email':
        if (!isEmail(v)) issues.push(`${f.key}: must be an email address`);
        else out[f.key] = v.trim();
        break;
      case 'url':
        if (typeof v !== 'string' || !/^https?:\/\//i.test(v)) issues.push(`${f.key}: must be an http(s) URL`);
        else out[f.key] = v.trim();
        break;
      default:
        if (typeof v !== 'string') issues.push(`${f.key}: must be text`);
        else if (v.length > 100_000) issues.push(`${f.key}: too long`);
        else out[f.key] = v;
    }
  }
  if (!existing) {
    for (const f of mod.fields)
      if (f.required && (out[f.key] === null || out[f.key] === undefined)) issues.push(`${f.key}: is required`);
  } else {
    for (const f of mod.fields)
      if (f.required && f.key in input && out[f.key] === null) issues.push(`${f.key}: is required`);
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
  { key: 'dpias.sign_off', label: L('DPIAs: sign off', 'DSFA: abschliessen') },
  { key: 'forms.read', label: L('Forms: read', 'Formulare: lesen') },
  { key: 'forms.manage', label: L('Forms: build and send', 'Formulare: erstellen und versenden') },
  { key: 'workflows.read', label: L('Workflows: read', 'Workflows: lesen') },
  { key: 'workflows.manage', label: L('Workflows: manage', 'Workflows: verwalten') },
  { key: 'frameworks.read', label: L('Frameworks: read', 'Frameworks: lesen') },
  { key: 'frameworks.manage', label: L('Frameworks: map and assess', 'Frameworks: zuordnen und bewerten') },
  { key: 'kpis.read', label: L('KPIs: read', 'Kennzahlen: lesen') },
  { key: 'kpis.manage', label: L('KPIs: define and record', 'Kennzahlen: definieren und erfassen') },
  { key: 'acknowledgements.read', label: L('Acknowledgements: read', 'Kenntnisnahmen: lesen') },
  {
    key: 'acknowledgements.manage',
    label: L('Acknowledgements: start and close campaigns', 'Kenntnisnahmen: Kampagnen starten und schliessen'),
  },
  { key: 'campaigns.read', label: L('Training campaigns: read', 'Schulungskampagnen: lesen') },
  {
    key: 'campaigns.manage',
    label: L('Training campaigns: start, import and close', 'Schulungskampagnen: starten, importieren und schliessen'),
  },
  { key: 'access_reviews.read', label: L('Access reviews: read', 'Zugriffsüberprüfungen: lesen') },
  {
    key: 'access_reviews.manage',
    label: L(
      'Access reviews: start, load accounts and close',
      'Zugriffsüberprüfungen: starten, Konten laden und schliessen',
    ),
  },
  { key: 'reports.read', label: L('Reports: read', 'Berichte: lesen') },
  {
    key: 'reports.write',
    label: L('Reports: create, fill in and publish', 'Berichte: erstellen, ausfüllen und veröffentlichen'),
  },
  { key: 'reports.design', label: L('Reports: design report types', 'Berichte: Berichtstypen gestalten') },
  { key: 'ai.chat', label: L('AI chat: ask the ISMS', 'KI-Chat: ISMS fragen') },
  { key: 'audit.read', label: L('Audit log: read', 'Audit-Log: lesen') },
  { key: 'admin.users', label: L('Administer users, groups and roles', 'Benutzer, Gruppen und Rollen verwalten') },
  {
    key: 'admin.settings',
    label: L('Administer settings, registers and fields', 'Einstellungen, Register und Felder verwalten'),
  },
];

/** Permission catalogue: per-register rights plus the fixed ones. Rebuilt by applyCustom. */
export const permissionCatalogue: { key: string; label: Label }[] = [];

applyCustom();
