/**
 * The threat and weakness catalogue that comes with Stellwerk. The threats follow the numbering of the elementary
 * threats of the BSI (IT-Grundschutz, G 0.1 to G 0.47), with short titles and descriptions in our own words: no text of
 * the BSI is copied. Protection goals: c confidentiality, i integrity, a availability. Controls: Annex A of
 * ISO/IEC 27001:2022 that usually counter the threat, as a starting point for "Suggest controls".
 */
type Entry = [code: string, en: string, de: string, descEn: string, descDe: string, goals: string, controls: string];

export const BSI_THREATS: Entry[] = [
  ['G 0.1', 'Fire', 'Feuer', 'A fire destroys rooms, devices, media or paper.', 'Ein Brand zerstört Räume, Geräte, Datenträger oder Papier.', 'ia', '7.5, 7.8, 7.11, 8.13, 8.14'],
  ['G 0.2', 'Unsuitable climate', 'Ungeeignetes Klima', 'Heat, cold or humidity make devices fail or age early.', 'Hitze, Kälte oder Feuchtigkeit lassen Geräte ausfallen oder früh altern.', 'ia', '7.5, 7.8, 7.11'],
  ['G 0.3', 'Water', 'Wasser', 'Water from pipes, rain or flooding reaches devices or archives.', 'Wasser aus Leitungen, Regen oder Hochwasser erreicht Geräte oder Archive.', 'ia', '7.5, 7.8, 8.13, 8.14'],
  ['G 0.4', 'Dirt, dust and corrosion', 'Schmutz, Staub und Korrosion', 'Dirt, dust or corrosion damage hardware over time.', 'Schmutz, Staub oder Korrosion beschädigen Hardware mit der Zeit.', 'ia', '7.8, 7.13'],
  ['G 0.5', 'Natural disaster', 'Naturkatastrophe', 'Earthquake, storm, avalanche or flood hit a site.', 'Erdbeben, Sturm, Lawine oder Hochwasser treffen einen Standort.', 'a', '5.29, 5.30, 7.5, 8.14'],
  ['G 0.6', 'Disaster nearby', 'Katastrophe im Umfeld', 'An accident near a site, for example at a plant or on a road, blocks access or forces evacuation.', 'Ein Unglück in der Nähe, etwa in einem Betrieb oder auf einer Strasse, sperrt den Zugang oder erzwingt eine Evakuierung.', 'a', '5.29, 5.30, 8.14'],
  ['G 0.7', 'Large event nearby', 'Grossereignis im Umfeld', 'A demonstration, strike or big event disturbs operations or access.', 'Eine Kundgebung, ein Streik oder eine Grossveranstaltung stört Betrieb oder Zugang.', 'a', '5.29, 5.30'],
  ['G 0.8', 'Power failure', 'Ausfall der Stromversorgung', 'Power is cut or unstable.', 'Der Strom fällt aus oder ist instabil.', 'ia', '7.11, 5.30'],
  ['G 0.9', 'Network failure', 'Ausfall von Kommunikationsnetzen', 'Internet, telephone or internal networks are not available.', 'Internet, Telefonie oder interne Netze sind nicht verfügbar.', 'a', '8.14, 8.20, 5.30'],
  ['G 0.10', 'Failure of utilities', 'Ausfall von Versorgungsnetzen', 'Water, heating, cooling or other supplies fail.', 'Wasser, Heizung, Kühlung oder andere Versorgungen fallen aus.', 'a', '7.11, 5.30'],
  ['G 0.11', 'Failure of a service provider', 'Ausfall eines Dienstleisters', 'A supplier or cloud service stops delivering.', 'Ein Lieferant oder Cloud-Dienst liefert nicht mehr.', 'a', '5.19, 5.20, 5.22, 5.23, 5.30'],
  ['G 0.12', 'Electromagnetic interference', 'Elektromagnetische Störungen', 'Electromagnetic fields disturb devices or transmissions.', 'Elektromagnetische Felder stören Geräte oder Übertragungen.', 'ia', '7.8, 7.12'],
  ['G 0.13', 'Interception of emanations', 'Abfangen von Abstrahlung', 'Signals that devices give off are captured and read.', 'Signale, die Geräte abgeben, werden aufgefangen und ausgewertet.', 'c', '7.8, 7.12'],
  ['G 0.14', 'Espionage', 'Spionage', 'Someone gathers information on purpose to gain an advantage.', 'Jemand sammelt gezielt Informationen, um sich einen Vorteil zu verschaffen.', 'c', '5.12, 5.15, 8.12, 8.16'],
  ['G 0.15', 'Eavesdropping', 'Abhören', 'Conversations or data in transit are listened to.', 'Gespräche oder übertragene Daten werden mitgehört.', 'c', '5.14, 8.20, 8.24'],
  ['G 0.16', 'Theft of devices, media or documents', 'Diebstahl von Geräten, Datenträgern oder Dokumenten', 'Devices, media or papers are stolen.', 'Geräte, Datenträger oder Unterlagen werden gestohlen.', 'ca', '7.1, 7.9, 7.10, 8.1, 8.24'],
  ['G 0.17', 'Loss of devices, media or documents', 'Verlust von Geräten, Datenträgern oder Dokumenten', 'Devices, media or papers are lost or left behind.', 'Geräte, Datenträger oder Unterlagen gehen verloren oder werden liegen gelassen.', 'ca', '7.9, 7.10, 8.1, 8.24'],
  ['G 0.18', 'Poor planning or missing adjustment', 'Fehlplanung oder fehlende Anpassung', 'Processes or systems are planned badly or not adapted to change.', 'Abläufe oder Systeme sind schlecht geplant oder nicht an Veränderungen angepasst.', 'cia', '5.1, 5.8, 8.27, 8.32'],
  ['G 0.19', 'Disclosure of information', 'Offenlegung schützenswerter Informationen', 'Information worth protecting reaches people who should not have it.', 'Schützenswerte Informationen gelangen an Personen, die sie nicht haben sollten.', 'c', '5.12, 5.13, 5.14, 8.11, 8.12'],
  ['G 0.20', 'Information or products from unreliable sources', 'Informationen oder Produkte aus unzuverlässiger Quelle', 'Data, software or hardware come from a source that cannot be trusted.', 'Daten, Software oder Hardware stammen aus einer nicht vertrauenswürdigen Quelle.', 'cia', '5.19, 5.21, 8.19'],
  ['G 0.21', 'Tampering with hardware or software', 'Manipulation von Hard- oder Software', 'Hardware or software is changed without authorisation.', 'Hardware oder Software wird unbefugt verändert.', 'cia', '8.9, 8.19, 8.32, 7.4'],
  ['G 0.22', 'Tampering with information', 'Manipulation von Informationen', 'Data are changed or falsified.', 'Daten werden verändert oder verfälscht.', 'i', '5.15, 8.3, 8.15, 8.24'],
  ['G 0.23', 'Intrusion into IT systems', 'Eindringen in IT-Systeme', 'An attacker gains access to systems or networks.', 'Ein Angreifer verschafft sich Zugang zu Systemen oder Netzen.', 'cia', '8.2, 8.5, 8.8, 8.16, 8.20, 8.22'],
  ['G 0.24', 'Destruction of devices or media', 'Zerstörung von Geräten oder Datenträgern', 'Devices or media are destroyed by accident or on purpose.', 'Geräte oder Datenträger werden versehentlich oder absichtlich zerstört.', 'ia', '7.8, 8.13'],
  ['G 0.25', 'Failure of devices or systems', 'Ausfall von Geräten oder Systemen', 'Devices or systems stop working.', 'Geräte oder Systeme funktionieren nicht mehr.', 'a', '7.13, 8.13, 8.14, 5.30'],
  ['G 0.26', 'Malfunction of devices or systems', 'Fehlfunktion von Geräten oder Systemen', 'Devices or systems work, but not correctly.', 'Geräte oder Systeme arbeiten, aber nicht korrekt.', 'ia', '7.13, 8.6, 8.16'],
  ['G 0.27', 'Lack of resources', 'Mangel an Ressourcen', 'Capacity, budget, people or storage are not enough.', 'Kapazität, Budget, Personal oder Speicher reichen nicht aus.', 'a', '8.6, 5.37'],
  ['G 0.28', 'Software flaws', 'Software-Schwachstellen oder -Fehler', 'Bugs or vulnerabilities in software are exploited or cause errors.', 'Fehler oder Schwachstellen in Software werden ausgenutzt oder verursachen Störungen.', 'cia', '8.8, 8.25, 8.28, 8.29'],
  ['G 0.29', 'Breach of laws or rules', 'Verstoss gegen Gesetze oder Regelungen', 'Laws, contracts or internal rules are not followed.', 'Gesetze, Verträge oder interne Vorgaben werden nicht eingehalten.', 'cia', '5.31, 5.34, 5.36'],
  ['G 0.30', 'Unauthorised use or administration', 'Unberechtigte Nutzung oder Administration', 'Devices or systems are used or administered by people who may not.', 'Geräte oder Systeme werden von Personen genutzt oder verwaltet, die dies nicht dürfen.', 'cia', '5.15, 5.18, 8.2, 8.5'],
  ['G 0.31', 'Wrong use or administration', 'Fehlerhafte Nutzung oder Administration', 'Devices or systems are used or administered wrongly.', 'Geräte oder Systeme werden falsch bedient oder verwaltet.', 'cia', '5.37, 6.3, 8.9'],
  ['G 0.32', 'Misuse of permissions', 'Missbrauch von Berechtigungen', 'Someone uses rights they have for purposes they are not meant for.', 'Jemand nutzt vorhandene Rechte für Zwecke, für die sie nicht gedacht sind.', 'cia', '5.3, 5.15, 5.18, 8.2, 8.15'],
  ['G 0.33', 'Absence of staff', 'Ausfall von Personal', 'Key people are absent or leave.', 'Schlüsselpersonen fallen aus oder gehen.', 'a', '5.2, 5.37, 6.5'],
  ['G 0.34', 'Attack', 'Anschlag', 'A violent attack targets people, buildings or systems.', 'Ein gewaltsamer Angriff richtet sich gegen Personen, Gebäude oder Systeme.', 'cia', '7.1, 7.2, 7.4, 5.29'],
  ['G 0.35', 'Coercion, blackmail or corruption', 'Nötigung, Erpressung oder Korruption', 'People are forced, blackmailed or bribed to act against the organisation.', 'Personen werden genötigt, erpresst oder bestochen, gegen die Organisation zu handeln.', 'cia', '5.3, 6.1, 6.4'],
  ['G 0.36', 'Identity theft', 'Identitätsdiebstahl', 'Someone uses the identity of another person or system.', 'Jemand verwendet die Identität einer anderen Person oder eines Systems.', 'ci', '5.16, 5.17, 8.5'],
  ['G 0.37', 'Repudiation', 'Abstreiten von Handlungen', 'Someone denies having done something, and it cannot be proven.', 'Jemand bestreitet eine Handlung, und sie lässt sich nicht nachweisen.', 'i', '8.15, 8.17'],
  ['G 0.38', 'Misuse of personal data', 'Missbrauch personenbezogener Daten', 'Personal data are used beyond their purpose.', 'Personendaten werden über ihren Zweck hinaus verwendet.', 'c', '5.34, 8.11, 5.12'],
  ['G 0.39', 'Malware', 'Schadsoftware', 'Malicious software infects systems, for example ransomware.', 'Schadsoftware befällt Systeme, zum Beispiel Ransomware.', 'cia', '8.7, 8.8, 8.13, 6.3'],
  ['G 0.40', 'Denial of service', 'Dienstverhinderung (Denial of Service)', 'A service is overloaded on purpose and becomes unavailable.', 'Ein Dienst wird gezielt überlastet und ist nicht mehr verfügbar.', 'a', '8.6, 8.20, 8.22, 8.14'],
  ['G 0.41', 'Sabotage', 'Sabotage', 'Someone disrupts or damages operations on purpose.', 'Jemand stört oder schädigt den Betrieb absichtlich.', 'ia', '7.1, 7.4, 8.15, 8.16'],
  ['G 0.42', 'Social engineering', 'Social Engineering', 'People are manipulated into giving information or access.', 'Personen werden manipuliert, Informationen oder Zugang preiszugeben.', 'ci', '6.3, 5.17, 8.23'],
  ['G 0.43', 'Replay or injection of messages', 'Einspielen von Nachrichten', 'Messages are recorded and sent again, or forged ones are injected.', 'Nachrichten werden aufgezeichnet und erneut gesendet oder gefälschte eingeschleust.', 'i', '8.20, 8.24, 8.26'],
  ['G 0.44', 'Unauthorised entry to premises', 'Unbefugter Zutritt zu Räumlichkeiten', 'People get into buildings or rooms they may not enter.', 'Personen gelangen in Gebäude oder Räume, die sie nicht betreten dürfen.', 'cia', '7.1, 7.2, 7.3, 7.4'],
  ['G 0.45', 'Data loss', 'Datenverlust', 'Data are gone and cannot be restored.', 'Daten sind weg und lassen sich nicht wiederherstellen.', 'a', '8.13, 8.10, 5.33'],
  ['G 0.46', 'Loss of integrity', 'Verlust der Integrität', 'Information can no longer be relied on to be complete and correct.', 'Man kann sich nicht mehr darauf verlassen, dass Informationen vollständig und korrekt sind.', 'i', '8.13, 8.15, 8.24, 5.33'],
  ['G 0.47', 'Harmful side effects of attacks', 'Schädliche Nebenwirkungen von Angriffen', 'An attack on others harms the organisation too, for example through shared infrastructure.', 'Ein Angriff auf andere schadet auch der Organisation, etwa über gemeinsame Infrastruktur.', 'cia', '5.7, 5.23, 8.20, 8.22'],
];

export const WEAKNESSES: Entry[] = [
  ['W 1', 'Missing or late patches', 'Fehlende oder späte Updates', 'Known vulnerabilities stay open because updates are not installed in time.', 'Bekannte Schwachstellen bleiben offen, weil Updates nicht rechtzeitig installiert werden.', 'cia', '8.8, 8.19'],
  ['W 2', 'Weak authentication', 'Schwache Authentisierung', 'Passwords alone, shared accounts or no multi-factor authentication.', 'Nur Passwörter, geteilte Konten oder keine Mehrfaktor-Authentisierung.', 'ci', '5.17, 8.5'],
  ['W 3', 'Missing or untested backup', 'Fehlende oder ungeprüfte Datensicherung', 'There is no backup, no offline copy, or restoring was never tried.', 'Es gibt keine Datensicherung, keine Offline-Kopie, oder die Wiederherstellung wurde nie geprüft.', 'ia', '8.13, 5.30'],
  ['W 4', 'Single point of failure', 'Einzelne Fehlerquelle', 'One device, line, supplier or person has no replacement.', 'Ein Gerät, eine Leitung, ein Lieferant oder eine Person hat keinen Ersatz.', 'a', '8.14, 5.30'],
  ['W 5', 'Lack of awareness', 'Fehlendes Sicherheitsbewusstsein', 'People do not know the risks or the rules.', 'Mitarbeitende kennen die Risiken oder Regeln nicht.', 'cia', '6.3, 5.10'],
  ['W 6', 'Insecure configuration', 'Unsichere Konfiguration', 'Defaults, open services or broad rights remain in place.', 'Standardeinstellungen, offene Dienste oder weitreichende Rechte bleiben bestehen.', 'cia', '8.9, 8.2, 8.20'],
  ['W 7', 'Missing logging and monitoring', 'Fehlende Protokollierung und Überwachung', 'Attacks and errors go unnoticed because nothing is logged or watched.', 'Angriffe und Fehler bleiben unbemerkt, weil nichts protokolliert oder überwacht wird.', 'cia', '8.15, 8.16'],
  ['W 8', 'Flat network', 'Flaches Netzwerk', 'The network is not segmented, so one compromised device reaches all others.', 'Das Netz ist nicht segmentiert, ein kompromittiertes Gerät erreicht alle anderen.', 'cia', '8.20, 8.22'],
];
