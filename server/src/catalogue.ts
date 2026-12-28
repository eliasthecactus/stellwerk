/**
 * Requirement catalogues that ship with the product. All titles are short summaries in our own words: they point at
 * a requirement, they do not replace the text of the standard or the law. The IKT-Minimalstandard also carries the
 * official German wording of each task (see catalogue-ikt.ts), which its CC BY 4.0 licence allows. Suggested controls name Annex A controls of
 * ISO/IEC 27001:2022 that usually cover a requirement; they are a starting point for the mapping, not an official one.
 */
import type { Label } from './modules.js';
import { IKT_TEXT } from './catalogue-ikt.js';

export type CatalogueGroup = { code: string; title: Label; parent?: string };
export type CatalogueRequirement = { code: string; group: string; title: Label; text?: string; suggest?: string[] };
export type CatalogueLevel = { value: number; label: Label; description?: Label };
export type Catalogue = {
  key: string;
  name: string;
  version: string;
  description: Label;
  scale: CatalogueLevel[];
  groups: CatalogueGroup[];
  requirements: CatalogueRequirement[];
};

const L = (en: string, de: string): Label => ({ en, de });
const g = (code: string, en: string, de: string, parent?: string): CatalogueGroup => ({
  code,
  title: L(en, de),
  parent,
});

/** Maturity levels of the IKT-Minimalstandard (0 to 4). */
const TIERS: CatalogueLevel[] = [
  { value: 0, label: L('Not implemented', 'Nicht umgesetzt') },
  {
    value: 1,
    label: L('Partial', 'Partiell'),
    description: L(
      'Partially implemented, not fully defined and approved.',
      'Partiell umgesetzt, nicht vollständig definiert und abgenommen.',
    ),
  },
  {
    value: 2,
    label: L('Partial, defined', 'Partiell, definiert'),
    description: L(
      'Partially implemented, fully defined and approved.',
      'Partiell umgesetzt, vollständig definiert und abgenommen.',
    ),
  },
  {
    value: 3,
    label: L('Implemented', 'Umgesetzt'),
    description: L(
      'Implemented fully or for the most part, static.',
      'Umgesetzt, vollständig oder grösstenteils umgesetzt, statisch.',
    ),
  },
  {
    value: 4,
    label: L('Dynamic', 'Dynamisch'),
    description: L(
      'Dynamic: implemented, continuously reviewed and improved.',
      'Dynamisch, umgesetzt, kontinuierlich überprüft, verbessert.',
    ),
  },
];

/** A plain degree-of-fulfilment scale for catalogues that define no maturity model of their own. */
export const FULFILMENT: CatalogueLevel[] = [
  { value: 0, label: L('Not met', 'Nicht erfüllt') },
  { value: 1, label: L('Partly met', 'Teilweise erfüllt') },
  { value: 2, label: L('Largely met', 'Weitgehend erfüllt') },
  { value: 3, label: L('Fully met', 'Vollständig erfüllt') },
];

// [code, English, German, suggested Annex A controls]
type Row = [string, string, string, string?];
const rows = (list: Row[]): CatalogueRequirement[] =>
  list.map(([code, en, de, s]) => ({
    code,
    text: IKT_TEXT[code],
    group: code.includes('-') ? code.split('-')[0] : code.replace(/\.[^.]+$/, ''),
    title: L(en, de),
    suggest: s ? s.split(' ').map((x) => `A.${x}`) : [],
  }));

export const IKT: Catalogue = {
  key: 'ikt-minimalstandard',
  name: 'IKT-Minimalstandard',
  version: '2023',
  description: L(
    'Minimum standard of the Swiss Confederation for improving ICT resilience. Its 108 tasks follow the NIST Cybersecurity Framework and are rated from 0 to 4. Wording of the tasks: Federal Office for National Economic Supply (FONES), IKT-Minimalstandard 2023, CC BY 4.0.',
    'Minimalstandard des Bundes zur Verbesserung der IKT-Resilienz. Die 108 Aufgaben folgen dem NIST Cybersecurity Framework und werden mit 0 bis 4 bewertet. Wortlaut der Aufgaben: Bundesamt für wirtschaftliche Landesversorgung (BWL), IKT-Minimalstandard 2023, CC BY 4.0.',
  ),
  scale: TIERS,
  groups: [
    g('ID', 'Identify', 'Identifizieren'),
    g('PR', 'Protect', 'Schützen'),
    g('DE', 'Detect', 'Erkennen'),
    g('RS', 'Respond', 'Reagieren'),
    g('RC', 'Recover', 'Wiederherstellen'),
    g('ID.AM', 'Asset management', 'Inventar Management', 'ID'),
    g('ID.BE', 'Business environment', 'Geschäftsumfeld', 'ID'),
    g('ID.GV', 'Governance', 'Vorgaben', 'ID'),
    g('ID.RA', 'Risk assessment', 'Risikoanalyse', 'ID'),
    g('ID.RM', 'Risk management strategy', 'Risikomanagementstrategie', 'ID'),
    g('ID.SC', 'Supply chain risk management', 'Lieferketten-Risikomanagement', 'ID'),
    g('PR.AC', 'Access management and control', 'Zugriffsmanagement und -steuerung', 'PR'),
    g('PR.AT', 'Awareness and training', 'Sensibilisierung und Ausbildung', 'PR'),
    g('PR.DS', 'Data security', 'Datensicherheit', 'PR'),
    g('PR.IP', 'Information protection processes', 'Informationsschutzrichtlinien', 'PR'),
    g('PR.MA', 'Maintenance', 'Unterhalt', 'PR'),
    g('PR.PT', 'Protective technology', 'Einsatz von Schutztechnologie', 'PR'),
    g('DE.AE', 'Anomalies and events', 'Auffälligkeiten und Vorfälle', 'DE'),
    g('DE.CM', 'Monitoring', 'Überwachung', 'DE'),
    g('DE.DP', 'Detection processes', 'Detektionsprozess', 'DE'),
    g('RS.RP', 'Response planning', 'Reaktionsplanung', 'RS'),
    g('RS.CO', 'Communication', 'Kommunikation', 'RS'),
    g('RS.AN', 'Analysis', 'Analyse', 'RS'),
    g('RS.MI', 'Mitigation', 'Schadensminderung', 'RS'),
    g('RS.IM', 'Improvements', 'Verbesserungen', 'RS'),
    g('RC.RP', 'Recovery planning', 'Wiederherstellungsplanung', 'RC'),
    g('RC.IM', 'Improvements', 'Verbesserungen', 'RC'),
    g('RC.CO', 'Communication', 'Kommunikation', 'RC'),
  ],
  requirements: rows([
    [
      'ID.AM-1',
      'A process keeps a complete inventory of the ICT assets at all times',
      'Ein Inventarisierungsprozess stellt jederzeit ein vollständiges Inventar der IKT-Betriebsmittel sicher',
      '5.9',
    ],
    [
      'ID.AM-2',
      'Software platforms, licences and applications are inventoried',
      'Softwareplattformen, Lizenzen und Applikationen sind inventarisiert',
      '5.9',
    ],
    [
      'ID.AM-3',
      'Communication and data flows are documented',
      'Kommunikations- und Datenflüsse sind dokumentiert',
      '5.14 8.20',
    ],
    [
      'ID.AM-4',
      'External information systems are catalogued',
      'Externe Informationssysteme sind katalogisiert',
      '5.19 5.23',
    ],
    [
      'ID.AM-5',
      'Resources are prioritised by classification, criticality and business value',
      'Ressourcen sind nach Klassifizierung, Kritikalität und Geschäftswert priorisiert',
      '5.12',
    ],
    [
      'ID.AM-6',
      'Security roles and responsibilities of staff and third parties are defined',
      'Rollen und Verantwortlichkeiten für die Cybersicherheit sind für Mitarbeitende und Dritte festgelegt',
      '5.2',
    ],
    [
      'ID.BE-1',
      'The role of the company in the critical supply chain is identified, documented and communicated',
      'Die Rolle des Unternehmens in der kritischen Versorgungskette ist identifiziert, dokumentiert und kommuniziert',
      '5.19 5.21',
    ],
    [
      'ID.BE-2',
      'The place of the organisation in the critical infrastructure and its sector is identified',
      'Die Stellung des Unternehmens in der kritischen Infrastruktur und in der Branche ist bestimmt',
    ],
    [
      'ID.BE-3',
      'Goals, tasks and activities of the organisation are assessed and prioritised',
      'Ziele, Aufgaben und Aktivitäten der Organisation sind bewertet und priorisiert',
    ],
    [
      'ID.BE-4',
      'Dependencies and critical functions for delivering critical services are known',
      'Abhängigkeiten und kritische Funktionen für die Erbringung kritischer Dienste sind bekannt',
      '7.11 7.12 8.6',
    ],
    [
      'ID.BE-5',
      'Resilience requirements for critical services are defined for all operating states',
      'Anforderungen an die Resilienz kritischer Dienste sind für alle Betriebszustände festgelegt',
      '5.29 5.30 8.14',
    ],
    [
      'ID.GV-1',
      'An information security policy is established and communicated',
      'Vorgaben zur Informationssicherheit sind festgelegt und kommuniziert',
      '5.1',
    ],
    [
      'ID.GV-2',
      'Security roles and responsibilities are coordinated with internal roles and external partners',
      'Rollen und Verantwortlichkeiten sind mit internen Rollen und externen Partnern abgestimmt',
      '5.2 5.4 5.19',
    ],
    [
      'ID.GV-3',
      'Legal and regulatory requirements, including privacy, are understood and managed',
      'Rechtliche und regulatorische Anforderungen, einschliesslich Datenschutz, sind bekannt und werden eingehalten',
      '5.31 5.34',
    ],
    [
      'ID.GV-4',
      'Cyber risks are part of the company-wide risk management',
      'Cyberrisiken sind Teil des unternehmensweiten Risikomanagements',
    ],
    [
      'ID.RA-1',
      'Vulnerabilities of assets are identified and documented',
      'Schwachstellen der Betriebsmittel sind identifiziert und dokumentiert',
      '8.8',
    ],
    [
      'ID.RA-2',
      'Current threat information is obtained through regular exchange in forums and committees',
      'Aktuelle Informationen zu Cyberbedrohungen stammen aus regelmässigem Austausch in Foren und Gremien',
      '5.6 5.7',
    ],
    [
      'ID.RA-3',
      'Internal and external threats are identified and documented',
      'Interne und externe Bedrohungen sind identifiziert und dokumentiert',
      '5.7',
    ],
    [
      'ID.RA-4',
      'Potential business impacts and their likelihood are identified',
      'Mögliche Auswirkungen auf die Geschäftstätigkeit und deren Eintrittswahrscheinlichkeit sind bestimmt',
    ],
    [
      'ID.RA-5',
      'Threats, vulnerabilities, likelihoods and impacts are used to determine risk',
      'Risiken werden aus Bedrohungen, Schwachstellen, Wahrscheinlichkeiten und Auswirkungen bestimmt',
    ],
    [
      'ID.RA-6',
      'Immediate measures for the case that a risk occurs are defined and prioritised',
      'Sofortmassnahmen für den Eintritt eines Risikos sind definiert und priorisiert',
    ],
    [
      'ID.RM-1',
      'Risk management processes are established, managed and agreed',
      'Risikomanagementprozesse sind etabliert, werden gesteuert und sind abgestimmt',
    ],
    [
      'ID.RM-2',
      'The maximum tolerable risks are defined and communicated',
      'Die maximal tragbaren Risiken sind definiert und kommuniziert',
    ],
    [
      'ID.RM-3',
      'The tolerable risks reflect the role as operator of critical infrastructure and the sector risk analyses',
      'Die tragbaren Risiken berücksichtigen die Rolle als Betreiber kritischer Infrastruktur und die sektorspezifischen Risikoanalysen',
    ],
    [
      'ID.SC-1',
      'Supply chain risk management processes are defined, assessed and agreed',
      'Prozesse für das Risikomanagement der Lieferkette sind definiert, beurteilt und abgestimmt',
      '5.19 5.21',
    ],
    [
      'ID.SC-2',
      'Suppliers and service providers are identified, prioritised and assessed',
      'Lieferanten und Dienstleister sind identifiziert, priorisiert und beurteilt',
      '5.19 5.22',
    ],
    [
      'ID.SC-3',
      'Contracts oblige suppliers to measures that meet the security objectives',
      'Verträge verpflichten Lieferanten zu Massnahmen, welche die Sicherheitsziele erfüllen',
      '5.20',
    ],
    [
      'ID.SC-4',
      'Suppliers are assessed regularly through audits, test results or other evaluations',
      'Lieferanten werden regelmässig durch Audits, Testergebnisse oder andere Beurteilungen überprüft',
      '5.22',
    ],
    [
      'ID.SC-5',
      'Response and recovery planning and testing are carried out with suppliers',
      'Reaktions- und Wiederherstellungsplanung sowie Tests erfolgen gemeinsam mit Lieferanten',
      '5.29 5.30',
    ],
    [
      'PR.AC-1',
      'A defined process governs how permissions and credentials for users, devices and processes are granted and managed',
      'Ein definierter Prozess regelt Erteilung und Verwaltung von Berechtigungen und Zugangsdaten für Benutzer, Geräte und Prozesse',
      '5.16 5.17 5.18',
    ],
    [
      'PR.AC-2',
      'Physical access to assets is managed and protected',
      'Der physische Zugang zu Betriebsmitteln ist geregelt und geschützt',
      '7.1 7.2 7.3',
    ],
    ['PR.AC-3', 'Remote access is managed', 'Fernzugriffe sind geregelt', '6.7 8.1 8.20'],
    [
      'PR.AC-4',
      'Access rights follow least privilege and separation of duties',
      'Zugriffsrechte folgen dem Prinzip der minimalen Rechte und der Funktionstrennung',
      '5.3 5.15 8.2 8.3',
    ],
    [
      'PR.AC-5',
      'Network integrity is protected, for example by segmentation',
      'Die Integrität des Netzwerks ist geschützt, zum Beispiel durch Segmentierung',
      '8.20 8.22',
    ],
    [
      'PR.AC-6',
      'Digital identities are assigned to uniquely verified persons or processes',
      'Digitale Identitäten sind eindeutig verifizierten Personen oder Prozessen zugeordnet',
      '5.16',
    ],
    [
      'PR.AC-7',
      'Users, devices and other assets are authenticated in line with the risk',
      'Benutzer, Geräte und weitere Betriebsmittel werden dem Risiko entsprechend authentifiziert',
      '5.17 8.5',
    ],
    [
      'PR.AT-1',
      'All employees are informed and trained in cybersecurity',
      'Alle Mitarbeitenden sind zur Cybersecurity informiert und geschult',
      '6.3',
    ],
    [
      'PR.AT-2',
      'Privileged users understand their roles and responsibilities',
      'Privilegierte Benutzer kennen ihre Rollen und Verantwortlichkeiten',
      '5.2 6.3 8.2',
    ],
    [
      'PR.AT-3',
      'Third parties understand their roles and responsibilities',
      'Dritte kennen ihre Rollen und Verantwortlichkeiten',
      '5.20 6.3',
    ],
    [
      'PR.AT-4',
      'Senior management understands its roles and responsibilities',
      'Führungskräfte kennen ihre Rollen und Verantwortlichkeiten',
      '5.4 6.3',
    ],
    [
      'PR.AT-5',
      'Physical and information security staff understand their roles and responsibilities',
      'Das Personal für physische Sicherheit und Informationssicherheit kennt seine Rollen und Verantwortlichkeiten',
      '5.2 6.3',
    ],
    ['PR.DS-1', 'Data at rest is protected', 'Gespeicherte Daten sind geschützt', '8.24 7.10'],
    ['PR.DS-2', 'Data in transit is protected', 'Daten sind bei der Übertragung geschützt', '5.14 8.24'],
    [
      'PR.DS-3',
      'A formal process protects data when assets are removed, moved or replaced',
      'Ein formaler Prozess schützt die Daten bei Entfernung, Verschiebung oder Ersatz von Betriebsmitteln',
      '5.11 7.10 7.14',
    ],
    [
      'PR.DS-4',
      'Adequate capacity is maintained to ensure availability',
      'Ausreichende Kapazitäten stellen die Verfügbarkeit sicher',
      '8.6',
    ],
    ['PR.DS-5', 'Protection against data leaks is in place', 'Massnahmen gegen Datenabfluss sind umgesetzt', '8.12'],
    [
      'PR.DS-6',
      'Integrity checks verify software, firmware and information',
      'Integritätsprüfungen verifizieren Software, Firmware und Informationen',
      '8.7 8.19',
    ],
    [
      'PR.DS-7',
      'Development and test environments are separate from production',
      'Entwicklungs- und Testumgebungen sind von der Produktion getrennt',
      '8.31',
    ],
    ['PR.DS-8', 'Integrity checks verify hardware', 'Integritätsprüfungen verifizieren die Hardware', '7.13'],
    [
      'PR.IP-1',
      'A baseline configuration of IT and control systems is defined and maintained',
      'Eine Standardkonfiguration der IT- und Steuerungssysteme ist definiert und wird gepflegt',
      '8.9',
    ],
    [
      'PR.IP-2',
      'A life cycle process for the use of ICT assets is established',
      'Ein Lebenszyklus-Prozess für den Einsatz von IKT-Betriebsmitteln ist etabliert',
      '5.9 7.14 8.25',
    ],
    ['PR.IP-3', 'Configuration changes are controlled', 'Konfigurationsänderungen werden gesteuert', '8.32'],
    [
      'PR.IP-4',
      'Backups are made, maintained and tested',
      'Datensicherungen werden erstellt, gepflegt und getestet',
      '8.13',
    ],
    [
      'PR.IP-5',
      'Regulatory requirements and policies for the physical assets are met',
      'Regulatorische Vorgaben und Richtlinien zu den physischen Betriebsmitteln werden erfüllt',
      '7.5 7.8 7.11',
    ],
    ['PR.IP-6', 'Data is destroyed according to policy', 'Daten werden gemäss Vorgaben vernichtet', '8.10 7.14'],
    ['PR.IP-7', 'Protection processes are improved', 'Schutzprozesse werden verbessert'],
    [
      'PR.IP-8',
      'The effectiveness of protective technologies is shared with suitable partners',
      'Die Wirksamkeit von Schutztechnologien wird mit geeigneten Partnern ausgetauscht',
      '5.6',
    ],
    [
      'PR.IP-9',
      'Processes for responding to cyber incidents are established (incident response, business continuity, recovery)',
      'Prozesse zur Reaktion auf Cyber-Vorfälle sind etabliert (Incident Response, Business Continuity, Recovery)',
      '5.24 5.29 5.30',
    ],
    [
      'PR.IP-10',
      'Response and recovery plans are tested',
      'Reaktions- und Wiederherstellungspläne werden getestet',
      '5.29 5.30',
    ],
    [
      'PR.IP-11',
      'Cybersecurity is part of recruitment, for example through background checks',
      'Cybersecurity ist Teil der Personalrekrutierung, zum Beispiel durch Personensicherheitsprüfungen',
      '6.1',
    ],
    [
      'PR.IP-12',
      'A vulnerability management plan is developed and implemented',
      'Ein Plan für das Schwachstellenmanagement ist entwickelt und umgesetzt',
      '8.8',
    ],
    [
      'PR.MA-1',
      'Maintenance and repair are performed and logged with approved tools',
      'Unterhalt und Reparatur erfolgen mit freigegebenen Mitteln und werden protokolliert',
      '7.13',
    ],
    [
      'PR.MA-2',
      'Remote maintenance is approved, logged and protected against unauthorised access',
      'Fernwartung ist genehmigt, wird protokolliert und ist vor unberechtigtem Zugriff geschützt',
      '7.13 5.19',
    ],
    [
      'PR.PT-1',
      'Logs are defined, documented, implemented and reviewed',
      'Protokolle sind festgelegt, dokumentiert, umgesetzt und werden ausgewertet',
      '8.15',
    ],
    [
      'PR.PT-2',
      'Removable media are protected and their use is restricted',
      'Wechseldatenträger sind geschützt und ihre Verwendung ist eingeschränkt',
      '7.10',
    ],
    [
      'PR.PT-3',
      'Systems are configured so that a minimal functionality is ensured at all times',
      'Systeme sind so konfiguriert, dass jederzeit eine Minimalfunktionalität gewährleistet ist',
      '8.9 5.15',
    ],
    [
      'PR.PT-4',
      'Communication and control networks are protected',
      'Kommunikations- und Steuerungsnetze sind geschützt',
      '8.20 8.21 8.22',
    ],
    [
      'PR.PT-5',
      'Mechanisms such as failover and redundancy meet the resilience requirements',
      'Mechanismen wie Ausfallsicherung und Redundanz erfüllen die Resilienzanforderungen',
      '8.14',
    ],
    [
      'DE.AE-1',
      'A baseline of network operations and expected data flows is defined and managed',
      'Ein Normalzustand des Netzwerkbetriebs und der erwarteten Datenflüsse ist definiert und wird gepflegt',
      '8.16 8.20',
    ],
    [
      'DE.AE-2',
      'Detected events are analysed to understand targets and methods of attacks',
      'Erkannte Ereignisse werden analysiert, um Ziele und Methoden von Angriffen zu verstehen',
      '5.25 8.15',
    ],
    [
      'DE.AE-3',
      'Event data is collected and correlated from several sources',
      'Ereignisdaten werden aus mehreren Quellen gesammelt und korreliert',
      '8.15 8.16',
    ],
    ['DE.AE-4', 'The impact of events is determined', 'Die Auswirkungen von Ereignissen werden bestimmt', '5.25'],
    [
      'DE.AE-5',
      'Thresholds for incident alerts are defined',
      'Schwellenwerte für die Alarmierung bei Vorfällen sind festgelegt',
      '5.25',
    ],
    [
      'DE.CM-1',
      'The network is monitored to detect security events',
      'Das Netzwerk wird überwacht, um Sicherheitsereignisse zu erkennen',
      '8.16',
    ],
    [
      'DE.CM-2',
      'Physical assets and buildings are monitored continuously',
      'Physische Betriebsmittel und Gebäude werden kontinuierlich überwacht',
      '7.4',
    ],
    ['DE.CM-3', 'Activity of personnel is monitored', 'Aktivitäten des Personals werden überwacht', '8.15 8.16'],
    ['DE.CM-4', 'Malicious code is detected', 'Schadsoftware wird erkannt', '8.7'],
    ['DE.CM-5', 'Malware on mobile devices is detected', 'Schadsoftware auf Mobilgeräten wird erkannt', '8.7'],
    [
      'DE.CM-6',
      'Activity of external service providers is monitored',
      'Aktivitäten externer Dienstleister werden überwacht',
      '5.22',
    ],
    [
      'DE.CM-7',
      'Unauthorised persons, connections, devices and software are monitored for',
      'Unberechtigte Personen, Verbindungen, Geräte und Software werden überwacht',
      '8.16',
    ],
    ['DE.CM-8', 'Vulnerability scans are performed', 'Schwachstellen-Scans werden durchgeführt', '8.8'],
    [
      'DE.DP-1',
      'Roles, responsibilities and authority are clearly defined',
      'Rollen, Verantwortlichkeiten und Kompetenzen sind klar festgelegt',
      '5.2',
    ],
    [
      'DE.DP-2',
      'Detection activities comply with the applicable requirements',
      'Detektionsaktivitäten erfüllen die geltenden Anforderungen',
      '5.36',
    ],
    ['DE.DP-3', 'Detection processes are tested', 'Detektionsprozesse werden getestet', '8.29'],
    [
      'DE.DP-4',
      'Detected incidents are communicated to the parties concerned',
      'Erkannte Vorfälle werden den zuständigen Stellen kommuniziert',
      '5.25 6.8',
    ],
    [
      'DE.DP-5',
      'Detection processes are continuously improved',
      'Detektionsprozesse werden laufend verbessert',
      '5.27',
    ],
    [
      'RS.RP-1',
      'The response plan is executed during or after an incident',
      'Der Reaktionsplan wird während oder nach einem Vorfall ausgeführt',
      '5.26',
    ],
    [
      'RS.CO-1',
      'Staff know their roles and the order of actions when a response is needed',
      'Mitarbeitende kennen ihre Rolle und die Abfolge der Schritte, wenn reagiert werden muss',
      '5.24',
    ],
    [
      'RS.CO-2',
      'Incidents are reported according to defined criteria',
      'Vorfälle werden gemäss festgelegten Kriterien gemeldet',
      '6.8 5.5',
    ],
    [
      'RS.CO-3',
      'Information on detected incidents is shared according to the defined criteria',
      'Informationen zu erkannten Vorfällen werden gemäss den definierten Kriterien geteilt',
      '5.26',
    ],
    [
      'RS.CO-4',
      'Coordination with stakeholders follows the response plans',
      'Die Koordination mit Anspruchsgruppen erfolgt gemäss den Reaktionsplänen',
      '5.26',
    ],
    [
      'RS.CO-5',
      'Information is shared voluntarily with external stakeholders',
      'Informationen werden freiwillig mit externen Anspruchsgruppen ausgetauscht',
      '5.6',
    ],
    [
      'RS.AN-1',
      'Notifications from detection systems are investigated',
      'Meldungen aus Detektionssystemen werden untersucht',
      '5.25 8.16',
    ],
    ['RS.AN-2', 'The impact of an incident is understood', 'Die Auswirkungen eines Vorfalls sind bekannt', '5.25 5.27'],
    ['RS.AN-3', 'Forensic analysis is performed', 'Forensische Analysen werden durchgeführt', '5.28'],
    [
      'RS.AN-4',
      'Incidents are categorised in line with the response plans',
      'Vorfälle werden gemäss den Reaktionsplänen kategorisiert',
      '5.25',
    ],
    [
      'RS.AN-5',
      'Processes exist to receive, analyse and respond to reported vulnerabilities',
      'Prozesse zum Empfang, zur Analyse und zur Behandlung gemeldeter Schwachstellen bestehen',
      '8.8',
    ],
    ['RS.MI-1', 'Incidents are contained', 'Vorfälle werden eingedämmt', '5.26'],
    ['RS.MI-2', 'Incidents are mitigated', 'Die Auswirkungen von Vorfällen werden gemindert', '5.26'],
    [
      'RS.MI-3',
      'New vulnerabilities are mitigated or documented as accepted risks',
      'Neue Schwachstellen werden behoben oder als akzeptierte Risiken dokumentiert',
      '8.8',
    ],
    [
      'RS.IM-1',
      'Response plans take lessons learned into account',
      'Erkenntnisse fliessen in die Reaktionspläne ein',
      '5.27',
    ],
    ['RS.IM-2', 'Response strategies are updated', 'Reaktionsstrategien werden aktualisiert', '5.27'],
    [
      'RC.RP-1',
      'The recovery plan can be carried out correctly after an incident',
      'Der Wiederherstellungsplan kann nach einem Vorfall korrekt durchgeführt werden',
      '5.26 5.30',
    ],
    [
      'RC.IM-1',
      'Recovery plans take lessons learned into account',
      'Erkenntnisse fliessen in die Wiederherstellungspläne ein',
      '5.27',
    ],
    ['RC.IM-2', 'Recovery strategies are updated', 'Wiederherstellungsstrategien werden aktualisiert', '5.27'],
    ['RC.CO-1', 'Public perception is actively managed', 'Die öffentliche Wahrnehmung wird aktiv angegangen'],
    [
      'RC.CO-2',
      'The organisation is perceived positively again after an incident',
      'Die Organisation wird nach einem Vorfall wieder positiv wahrgenommen',
    ],
    [
      'RC.CO-3',
      'Recovery activities are communicated to stakeholders and management',
      'Wiederherstellungsaktivitäten werden Anspruchsgruppen und Geschäftsleitung kommuniziert',
    ],
  ]),
};

const req = (code: string, group: string, en: string, de: string, s = ''): CatalogueRequirement => ({
  code,
  group,
  title: L(en, de),
  suggest: s ? s.split(' ').map((x) => `A.${x}`) : [],
});

export const NIS2: Catalogue = {
  key: 'nis2',
  name: 'NIS 2',
  version: 'Directive (EU) 2022/2555',
  description: L(
    'Duties of essential and important entities under the EU directive on network and information security.',
    'Pflichten wesentlicher und wichtiger Einrichtungen nach der EU-Richtlinie zur Netz- und Informationssicherheit.',
  ),
  scale: FULFILMENT,
  groups: [
    g('Art. 20', 'Governance', 'Governance'),
    g('Art. 21', 'Risk management measures', 'Risikomanagementmassnahmen'),
    g('Art. 23', 'Reporting obligations', 'Meldepflichten'),
  ],
  requirements: [
    req(
      'Art. 20(1)',
      'Art. 20',
      'The management body approves the risk management measures and oversees their implementation',
      'Das Leitungsorgan genehmigt die Risikomanagementmassnahmen und überwacht ihre Umsetzung',
      '5.1 5.4',
    ),
    req(
      'Art. 20(2)',
      'Art. 20',
      'Members of the management body and employees receive regular training',
      'Mitglieder des Leitungsorgans und Mitarbeitende werden regelmässig geschult',
      '6.3',
    ),
    req(
      'Art. 21(2)(a)',
      'Art. 21',
      'Policies on risk analysis and information system security',
      'Konzepte für Risikoanalyse und Sicherheit der Informationssysteme',
      '5.1',
    ),
    req('Art. 21(2)(b)', 'Art. 21', 'Incident handling', 'Bewältigung von Sicherheitsvorfällen', '5.24 5.25 5.26'),
    req(
      'Art. 21(2)(c)',
      'Art. 21',
      'Business continuity: backup management, disaster recovery and crisis management',
      'Aufrechterhaltung des Betriebs: Backup-Management, Wiederherstellung und Krisenmanagement',
      '5.29 5.30 8.13',
    ),
    req(
      'Art. 21(2)(d)',
      'Art. 21',
      'Supply chain security, including relations with direct suppliers and service providers',
      'Sicherheit der Lieferkette, einschliesslich der Beziehungen zu direkten Lieferanten und Dienstleistern',
      '5.19 5.20 5.21 5.22',
    ),
    req(
      'Art. 21(2)(e)',
      'Art. 21',
      'Security in acquisition, development and maintenance, including vulnerability handling and disclosure',
      'Sicherheit bei Erwerb, Entwicklung und Wartung, einschliesslich Umgang mit und Offenlegung von Schwachstellen',
      '8.8 8.25',
    ),
    req(
      'Art. 21(2)(f)',
      'Art. 21',
      'Policies and procedures to assess the effectiveness of the measures',
      'Konzepte und Verfahren zur Bewertung der Wirksamkeit der Massnahmen',
      '5.35 5.36',
    ),
    req(
      'Art. 21(2)(g)',
      'Art. 21',
      'Basic cyber hygiene and security training',
      'Grundlegende Cyberhygiene und Schulungen zur Cybersicherheit',
      '6.3',
    ),
    req(
      'Art. 21(2)(h)',
      'Art. 21',
      'Policies and procedures for cryptography and encryption',
      'Konzepte und Verfahren für Kryptografie und Verschlüsselung',
      '8.24',
    ),
    req(
      'Art. 21(2)(i)',
      'Art. 21',
      'Personnel security, access control and asset management',
      'Sicherheit des Personals, Zugriffskontrolle und Management von Anlagen',
      '6.1 5.15 5.9',
    ),
    req(
      'Art. 21(2)(j)',
      'Art. 21',
      'Multi-factor authentication, secured communication and secured emergency communication',
      'Multi-Faktor-Authentifizierung, gesicherte Kommunikation und gesicherte Notfallkommunikation',
      '8.5 5.14',
    ),
    req(
      'Art. 23(4)(a)',
      'Art. 23',
      'Early warning of a significant incident within 24 hours',
      'Frühwarnung bei einem erheblichen Sicherheitsvorfall innert 24 Stunden',
      '5.24 5.5',
    ),
    req(
      'Art. 23(4)(b)',
      'Art. 23',
      'Incident notification with a first assessment within 72 hours',
      'Meldung des Sicherheitsvorfalls mit erster Bewertung innert 72 Stunden',
      '5.24 5.5',
    ),
    req(
      'Art. 23(4)(d)',
      'Art. 23',
      'Final report no later than one month after the notification',
      'Abschlussbericht spätestens einen Monat nach der Meldung',
      '5.27',
    ),
  ],
};

export const REVDSG: Catalogue = {
  key: 'revdsg',
  name: 'Datenschutzgesetz (DSG)',
  version: 'SR 235.1, in Kraft seit 01.09.2023',
  description: L(
    'Core duties of private controllers under the revised Swiss Federal Act on Data Protection and its ordinance (DSV).',
    'Zentrale Pflichten privater Verantwortlicher nach dem revidierten Datenschutzgesetz und der Datenschutzverordnung (DSV).',
  ),
  scale: FULFILMENT,
  groups: [
    g('Grundsätze', 'Principles and security', 'Grundsätze und Sicherheit'),
    g('Pflichten', 'Duties of the controller', 'Pflichten des Verantwortlichen'),
    g('Rechte', 'Rights of data subjects', 'Rechte der betroffenen Personen'),
  ],
  requirements: [
    req(
      'Art. 6',
      'Grundsätze',
      'Processing principles: lawfulness, good faith, proportionality, purpose limitation, accuracy, deletion',
      'Bearbeitungsgrundsätze: Rechtmässigkeit, Treu und Glauben, Verhältnismässigkeit, Zweckbindung, Richtigkeit, Löschung',
      '5.34',
    ),
    req(
      'Art. 7',
      'Grundsätze',
      'Data protection by design and by default',
      'Datenschutz durch Technik und datenschutzfreundliche Voreinstellungen',
      '5.34 8.25',
    ),
    req(
      'Art. 8',
      'Grundsätze',
      'Data security through suitable technical and organisational measures (DSV Art. 1 to 3)',
      'Datensicherheit durch geeignete technische und organisatorische Massnahmen (DSV Art. 1 bis 3)',
      '5.34 8.24 5.15',
    ),
    req(
      'DSV Art. 4',
      'Grundsätze',
      'Logging of processing where sensitive data is processed on a large scale or high-risk profiling takes place',
      'Protokollierung bei umfangreicher Bearbeitung besonders schützenswerter Personendaten oder Profiling mit hohem Risiko',
      '8.15',
    ),
    req(
      'DSV Art. 5',
      'Grundsätze',
      'Processing regulations for such processing',
      'Bearbeitungsreglement für solche Bearbeitungen',
    ),
    req(
      'Art. 9',
      'Pflichten',
      'Processors are bound by contract, keep the data secure and use sub-processors only with approval',
      'Auftragsbearbeiter sind vertraglich gebunden, gewährleisten die Datensicherheit und ziehen Dritte nur mit Genehmigung bei',
      '5.19 5.20',
    ),
    req(
      'Art. 12',
      'Pflichten',
      'A record of processing activities is kept',
      'Ein Verzeichnis der Bearbeitungstätigkeiten wird geführt',
      '5.9',
    ),
    req(
      'Art. 16 und 17',
      'Pflichten',
      'Disclosure abroad only with adequate protection or a valid exception',
      'Bekanntgabe ins Ausland nur bei angemessenem Schutz oder mit gültiger Ausnahme',
      '5.14 5.23',
    ),
    req(
      'Art. 19 und 20',
      'Pflichten',
      'Data subjects are informed when personal data is collected',
      'Betroffene Personen werden bei der Beschaffung von Personendaten informiert',
    ),
    req(
      'Art. 21',
      'Pflichten',
      'Information on automated individual decisions',
      'Information bei automatisierten Einzelentscheidungen',
    ),
    req(
      'Art. 22',
      'Pflichten',
      'Data protection impact assessment where the risk is high',
      'Datenschutz-Folgenabschätzung bei hohem Risiko',
    ),
    req(
      'Art. 24',
      'Pflichten',
      'Data security breaches with a high risk are reported to the FDPIC as soon as possible',
      'Verletzungen der Datensicherheit mit hohem Risiko werden dem EDÖB so rasch als möglich gemeldet',
      '5.24 5.26',
    ),
    req(
      'Art. 25',
      'Rechte',
      'Right of access is answered within 30 days',
      'Auskunftsbegehren werden innert 30 Tagen beantwortet',
    ),
    req('Art. 28', 'Rechte', 'Right to data portability', 'Recht auf Datenherausgabe oder -übertragung'),
    req(
      'Art. 32',
      'Rechte',
      'Rectification, deletion and objection are handled',
      'Berichtigung, Löschung und Widerspruch werden bearbeitet',
      '8.10',
    ),
  ],
};

const ISO_GROUPS: [string, string, string, string][] = [
  ['A.5', 'organizational', 'Organizational controls', 'Organisatorische Massnahmen'],
  ['A.6', 'people', 'People controls', 'Personenbezogene Massnahmen'],
  ['A.7', 'physical', 'Physical controls', 'Physische Massnahmen'],
  ['A.8', 'technological', 'Technological controls', 'Technologische Massnahmen'],
];

/** Annex A as a catalogue. Every requirement is covered by the control of the same number in the controls register. */
export function iso27001(annexA: Record<string, string[]>): Catalogue {
  return {
    key: 'iso27001',
    name: 'ISO/IEC 27001',
    version: '2022, Annex A',
    description: L('The 93 reference controls of Annex A.', 'Die 93 Referenzmassnahmen aus Anhang A.'),
    scale: FULFILMENT,
    groups: ISO_GROUPS.map(([code, , en, de]) => g(code, en, de)),
    requirements: ISO_GROUPS.flatMap(([code, theme]) =>
      (annexA[theme] ?? []).map((title, i) => ({
        code: `${code}.${i + 1}`,
        group: code,
        title: L(title, title),
        suggest: [`${code}.${i + 1}`],
      })),
    ),
  };
}
