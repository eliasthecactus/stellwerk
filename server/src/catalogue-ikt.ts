/**
 * Wording of the 108 tasks of the IKT-Minimalstandard 2023, German edition.
 * Source: Bundesamt für wirtschaftliche Landesversorgung (BWL), "IKT-Minimalstandard 2023", licensed under CC BY 4.0
 * (https://creativecommons.org/licenses/by/4.0/). Changes: line breaks and hyphenation of the print layout removed.
 */
export const IKT_TEXT: Record<string, string> = {
  'ID.AM-1':
    'Erarbeiten Sie einen Inventarisierungsprozess, welcher sicherstellt, dass zu jedem Zeitpunkt ein vollständiges Inventar Ihrer IKT-Betriebsmittel (Assets) vorhanden ist.',
  'ID.AM-2':
    'Inventarisieren Sie all Ihre Softwareplattformen/-Lizenzen und Applikationen innerhalb Ihrer Organisation.',
  'ID.AM-3': 'Organisatorische Kommunikation und Datenflüsse werden abgebildet.',
  'ID.AM-4': 'Externe Informationssysteme werden katalogisiert.',
  'ID.AM-5':
    'Ressourcen (z. B. Hardware, Geräte, Daten, Zeit, Personal und Software) werden basierend auf ihrer Klassifizierung, Kritikalität und ihrem Geschäftswert priorisiert.',
  'ID.AM-6':
    'Cybersecurity-Rollen und -Verantwortlichkeiten für die gesamte Belegschaft und externe Stakeholder (z. B. Lieferanten, Kunden, Partner) sind festgelegt.',
  'ID.BE-1':
    'Die Rolle ihres Unternehmens innerhalb der (kritischen) Versorgungskette ist identifiziert, dokumentiert und kommuniziert.',
  'ID.BE-2':
    'Die Bedeutung der Organisation als kritische Infrastruktur und ihre Position innerhalb des kritischen Sektors ist identifiziert und kommuniziert.',
  'ID.BE-3': 'Die Ziele, Aufgaben und Aktivitäten innerhalb der Organisation sind bewertet und priorisiert.',
  'ID.BE-4': 'Abhängigkeiten und kritische Funktionen für die Bereitstellung kritischer Dienste sind festgelegt.',
  'ID.BE-5':
    'Für alle Betriebszustände (z. B. unter Zwang/Angriff, während der Wiederherstellung, im Normalbetrieb) sind die Anforderungen an die Widerstandsfähigkeit zur Unterstützung der Erbringung kritischer Dienste festgelegt.',
  'ID.GV-1': 'Vorgaben zur Informationssicherheit sind im Unternehmen festgelegt und kommuniziert.',
  'ID.GV-2':
    'Rollen und Verantwortlichkeiten im Bereich der Informationssicherheit sind mit internen Rollen (z.B. aus dem Riskmanagement) sowie externen Partnern koordiniert.',
  'ID.GV-3':
    'Stellen Sie sicher, dass Ihre Organisation alle gesetzlichen und regulatorischen Vorgaben im Bereich der Cybersecurity erfüllt, inkl. Vorgaben zum Datenschutz.',
  'ID.GV-4': 'Stellen Sie sicher, dass Cyberrisiken Teil des unternehmensweiten Risikomanagements sind.',
  'ID.RA-1': 'Identifizieren Sie die (technischen) Verwundbarkeiten Ihrer Betriebsmittel und dokumentieren Sie diese.',
  'ID.RA-2':
    'Aktuelle Informationen über Cyber-Bedrohungen werden durch regelmässigen Austausch in Foren und Gremien erhalten.',
  'ID.RA-3': 'Identifizieren und dokumentieren Sie interne und externe Cyber-Bedrohungen.',
  'ID.RA-4':
    'Identifizieren Sie mögliche Auswirkungen der Cyber-Bedrohungen auf die Geschäftstätigkeit und bewerten Sie ihre Eintretenswahrscheinlichkeit.',
  'ID.RA-5':
    'Bewerten Sie die Risiken für Ihre Organisation, basierend auf den Bedrohungen, Verwundbarkeiten, Auswirkungen (auf die Geschäftstätigkeit) und Eintretenswahrscheinlichkeiten.',
  'ID.RA-6': 'Definieren Sie mögliche Sofortmassnahmen bei Eintritt eines Risikos und priorisieren Sie diese.',
  'ID.RM-1':
    'Etablieren Sie Risikomanagementprozesse, bewirtschaften Sie diese aktiv und lassen Sie sich diesen von den beteiligten Personen/Anspruchsgruppen bestätigen.',
  'ID.RM-2': 'Definieren und kommunizieren Sie die maximal tragbaren Risiken Ihrer Organisation.',
  'ID.RM-3':
    'Stellen Sie sicher, dass die maximal tragbaren Risiken unter Berücksichtigung der Bedeutung Ihrer Organisation als Betreiber einer kritischen Infrastruktur bewertet werden. Berücksichtigen Sie dazu auch die sektorspezifischen Risikoanalysen.',
  'ID.SC-1':
    'Prozesse für das Risikomanagement in der Cyber-Supply-Chain sind identifiziert, etabliert, bewertet, verwaltet und von den organisatorischen Interessenvertretern vereinbart.',
  'ID.SC-2':
    'Lieferanten und Dienstleister von Informationssystemen, Komponenten und Dienstleistungen werden identifiziert, nach Prioritäten geordnet und anhand eines Risikobewertungsprozesses für die Cyber-Lieferkette bewertet, siehe ID.SC-1.',
  'ID.SC-3':
    'Verträge mit Lieferanten und Drittparteien verpflichten diese, Massnahmen, zur Erfüllung der Ziele des Cybersicherheitsprogramms und des Cyber-Lieferketten Risikomanagement Plans der Organisation umzusetzen und einzuhalten.',
  'ID.SC-4':
    'Etablieren Sie ein Monitoring, um sicherzustellen, dass all Ihre Lieferanten und Dienstleister ihre Verpflichtungen gemäss den Vorgaben erfüllen. Lassen Sie sich dies regelmässig in Audit-Berichten oder technische Prüfergebnissen bestätigen.',
  'ID.SC-5':
    'Definieren Sie mit Ihren Lieferanten und Dienstleistern Reaktions- und Widerherstellungsprozesse nach Cybersecurity-Vorfällen. Testen Sie diese Prozesse in Übungen.',
  'PR.AC-1':
    'Etablieren Sie einen klar definierten Prozess zur Erteilung und Verwaltung von Berechtigungen und Zugangsdaten für Benutzer, Geräte und Prozesse.',
  'PR.AC-2':
    'Stellen Sie sicher, dass nur autorisierte Personen physischen Zugriff auf die IKT-Betriebsmittel haben. Sorgen Sie mit (baulichen) Massnahmen dafür, dass die IKT-Betriebsmittel vor unautorisiertem physischem Zugriff geschützt sind.',
  'PR.AC-3': 'Etablieren Sie Prozesse zur Verwaltung der Fernzugriffe.',
  'PR.AC-4':
    'Definieren sie Zugriffsberechtigungen und Autorisierungen unter Berücksichtigung der Grundsätze der geringsten Rechte und der Aufgabentrennung.',
  'PR.AC-5':
    'Stellen Sie sicher, dass die Integrität Ihres Netzwerks geschützt ist. Segregieren Sie ihr Netzwerk logisch und physisch, wo notwendig und sinnvoll.',
  'PR.AC-6':
    'Stellen Sie sicher, dass digitale Identitäten eindeutig verifizierten Personen oder Prozessen zugeordnet sind.',
  'PR.AC-7':
    'Die Authentifizierung von Benutzern, Geräten und anderen Vermögenswerten (z. B. Ein-Faktor- oder Mehr-Faktor-Authentifizierung) erfolgt entsprechend dem Risiko der Transaktion (z. B. Sicherheits- und Datenschutzrisiken für Einzelpersonen und andere Unternehmensrisiken).',
  'PR.AT-1': 'Stellen Sie sicher, dass alle Mitarbeitenden bezüglich Cybersecurity informiert und geschult sind.',
  'PR.AT-2':
    'Stellen Sie sicher, dass Anwender mit höheren Berechtigungsstufen sich ihrer Rolle und Verantwortung besonders bewusst sind.',
  'PR.AT-3':
    'Stellen Sie sicher, dass sich alle beteiligten Akteure ausserhalb Ihres Unternehmens (Lieferanten, Kunden, Partner) ihrer Rolle und Verantwortung bewusst sind.',
  'PR.AT-4': 'Stellen Sie sicher, dass sich alle Führungskräfte ihrer besonderen Rolle und Verantwortung bewusst sind.',
  'PR.AT-5':
    'Stellen Sie sicher, dass die Verantwortlichen für physische Sicherheit und Informationssicherheit sich ihrer besonderen Rolle und Verantwortung bewusst sind.',
  'PR.DS-1':
    'Stellen Sie sicher, dass gespeicherte Daten geschützt sind (vor Verletzungen der Vertraulichkeit, Integrität und Verfügbarkeit).',
  'PR.DS-2':
    'Stellen Sie sicher, dass Daten während der Übertragung (vor Verletzungen der Vertraulichkeit, Integrität und Verfügbarkeit) geschützt sind.',
  'PR.DS-3':
    'Stellen Sie sicher, dass für Ihre IKT-Betriebsmittel ein formaler Prozess etabliert ist, welcher die Daten bei Entfernung, Verschiebung oder Ersatz der Betriebsmittel schützt.',
  'PR.DS-4':
    'Stellen Sie sicher, dass Ihre IKT-Betriebsmittel bezüglich der Verfügbarkeit der Daten über ausreichende Kapazitätsreserven verfügen.',
  'PR.DS-5':
    'Stellen Sie sicher, dass adäquate Massnahmen gegen den Abfluss von Daten (Datenlecks) implementiert sind.',
  'PR.DS-6':
    'Etablieren Sie einen Prozess, um Firmware, Betriebssysteme, Anwendungssoftware und Daten hinsichtlich ihrer Integrität zu verifizieren.',
  'PR.DS-7':
    'Stellen Sie eine IT-Umgebung für das Entwickeln und Testen zur Verfügung, welche komplett unabhängig von den produktiven Systemen ist.',
  'PR.DS-8': 'Etablieren Sie einen Prozess, um die eingesetzte Hardware hinsichtlich ihrer Integrität zu verifizieren.',
  'PR.IP-1':
    'Erstellen Sie eine Standardkonfiguration für die Informations- und Kommunikationsinfrastruktur sowie für die industriellen Kontrollsysteme. Stellen Sie sicher, dass diese Standardkonfiguration typische Security-Prinzipien (z.B. N-1-Redundanz, Minimalkonfiguration etc.) einhält.',
  'PR.IP-2': 'Etablieren Sie einen Lebenszyklus-Prozess für den Einsatz von IKT-Betriebsmitteln.',
  'PR.IP-3': 'Etablieren Sie einen Prozess zur Kontrolle von Konfigurationsänderungen.',
  'PR.IP-4':
    'Stellen Sie sicher, dass Sicherungen (Backups) Ihrer Informationen regelmässig durchgeführt, bewirtschaftet und getestet werden (Rückspielbarkeit der Backups testen).',
  'PR.IP-5':
    'Stellen Sie sicher, dass Sie alle (regulatorischen) Vorgaben und Richtlinien hinsichtlich den physischen Betriebsmitteln erfüllen.',
  'PR.IP-6': 'Stellen Sie sicher, dass Daten gemäss den Vorgaben vernichtet werden.',
  'PR.IP-7':
    'Stellen Sie sicher, dass Ihre Prozesse zur Informationssicherheit kontinuierlich weiterentwickelt und verbessert werden.',
  'PR.IP-8': 'Tauschen Sie sich bezüglich der Effektivität verschiedener Schutztechnologien mit Ihren Partnern aus.',
  'PR.IP-9':
    'Etablieren Sie Prozesse zur Reaktion auf eingetretene Cyber-Vorfälle (Incident Response-Planning, Business Continuity Management, Incident Recovery, Disaster Recovery).',
  'PR.IP-10': 'Testen Sie die Reaktions- und Wiederherstellungspläne.',
  'PR.IP-11':
    'Etablieren Sie Aspekte der Cybersecurity bereits in den Personalrekrutierungsprozess (z.B. durch die Etablierung von Background-Checks/Personensicherheitsprüfungen).',
  'PR.IP-12': 'Entwickeln und implementieren Sie einen Prozess zum Umgang mit erkannten Schwachstellen.',
  'PR.MA-1':
    'Stellen Sie sicher, dass der Betrieb, die Wartung und allfällige Reparaturen an den Betriebsmitteln aufgezeichnet und dokumentiert werden (Logging). Stellen Sie sicher, dass diese zeitnah durchgeführt werden und nur unter Einsatz von geprüften und freigegebenen Mitteln erfolgen.',
  'PR.MA-2':
    'Stellen Sie sicher, dass Unterhaltsarbeiten an Ihren Systemen, die über Fernzugriffe erfolgen, aufgezeichnet und dokumentiert werden. Stellen Sie sicher, dass kein unautorisierter Zugriff möglich ist.',
  'PR.PT-1':
    'Definieren Sie Vorgaben zu Audits und Log-Aufzeichnungen. Erstellen und prüfen Sie die regelmässigen Logs gemäss den Vorgaben und Richtlinien.',
  'PR.PT-2':
    'Stellen Sie sicher, dass Wechseldatenträger geschützt sind, und dass sie nur gemäss den Richtlinien eingesetzt werden.',
  'PR.PT-3':
    'Stellen Sie sicher, dass Ihr System so konfiguriert ist, dass jederzeit eine Minimalfunktionalität gewährleistet wird.',
  'PR.PT-4': 'Stellen Sie sicher, dass Ihre Kommunikations- und Steuernetzwerke geschützt sind.',
  'PR.PT-5':
    'Stellen sie sicher, dass Mechanismen (z.B. Ausfallsicherheit, Lastenausgleich, Hot-Swap) implementiert sind, um die Anforderungen an die Ausfallsicherheit in normalen und ungünstigen Situationen zu erfüllen.',
  'DE.AE-1':
    'Definieren Sie Standardwerte für zulässige Netzwerkoperationen und die zu erwartenden Datenflüsse für Anwender und Systeme. Managen Sie diese Werte fortlaufend.',
  'DE.AE-2':
    'Stellen Sie sicher, dass entdeckte Cybersecurity-Vorfälle hinsichtlich ihrer Ziele und ihrer Methoden analysiert werden.',
  'DE.AE-3':
    'Stellen Sie sicher, dass Informationen zu Cybersecurity-Vorfällen aus verschiedenen Quellen und Sensoren aggregiert und aufbereitet werden.',
  'DE.AE-4': 'Bestimmen sie die Auswirkungen möglicher Ereignissen.',
  'DE.AE-5': 'Definieren sie Schwellenwerte die für Vorfallswarnungen festgelegt sind.',
  'DE.CM-1':
    'Etablieren Sie ein kontinuierliches Netzwerkmonitoring, um potentielle Cybersecurity-Vorfälle zu entdecken.',
  'DE.CM-2':
    'Etablieren Sie ein kontinuierliches Monitoring/Überwachung aller physischen Betriebsmittel und Gebäude, um Cybersecurity-Vorfälle entdecken zu können.',
  'DE.CM-3': 'Die Aktivitäten der Mitarbeiter werden überwacht, um potenzielle Cybersicherheitsvorfälle zu erkennen.',
  'DE.CM-4': 'Stellen Sie sicher, dass Schadsoftware entdeckt werden kann.',
  'DE.CM-5': 'Stellen Sie sicher, dass Schadsoftware auf Mobilgeräten entdeckt werden kann.',
  'DE.CM-6':
    'Stellen Sie sicher, dass die Aktivitäten von externen Dienstleistern überwacht werden, so dass Cybersecurity-Vorfälle entdeckt werden können.',
  'DE.CM-7':
    'Überwachen Sie ihre Systeme laufend, um sicherzustellen, dass Aktivitäten/Zugriffe von unberechtigten Personen, Geräten und Software erkannt werden.',
  'DE.CM-8': 'Führen Sie Verwundbarkeitsscans durch.',
  'DE.DP-1':
    'Definieren Sie klare Rollen und Verantwortlichkeiten, so dass klar ist, wer wofür zuständig ist und wer welche Kompetenzen hat.',
  'DE.DP-2': 'Stellen Sie sicher, dass die Detektionsprozesse alle Vorgaben und Bedingungen erfüllen.',
  'DE.DP-3': 'Testen Sie Ihre Detektionsprozesse.',
  'DE.DP-4':
    'Kommunizieren Sie detektierte Vorfälle an die zuständigen Stellen (z.B. Lieferanten, Kunden, Partner, Behörden etc.).',
  'DE.DP-5': 'Verbessern Sie Ihre Detektionsprozesse kontinuierlich.',
  'RS.RP-1':
    'Stellen Sie sicher, dass der Reaktionsplan während oder nach einem detektierten Cybersecurity-Vorfall korrekt und zeitnah durchgeführt wird.',
  'RS.CO-1':
    'Stellen Sie sicher, dass alle Personen ihre Aufgaben bezüglich der Reaktion und der Reihenfolge ihrer Handlungen auf eingetretene Cybersecurity-Vorfälle kennen.',
  'RS.CO-2':
    'Definieren Sie Kriterien für Meldungen und stellen Sie sicher, dass Cybersecurity-Vorfälle gemäss diesen Kriterien gemeldet und bearbeitet werden.',
  'RS.CO-3':
    'Teilen Sie Informationen und Erkenntnisse zu detektierten Cybersecurity-Vorfällen gemäss den definierten Kriterien.',
  'RS.CO-4':
    'Die Koordinierung mit allen Beteiligten und den Anspruchsgruppen erfolgt im Einklang mit den Reaktionsplänen gemäss den vordefinierten Kriterien.',
  'RS.CO-5':
    'Es werden regelmässig freiwillig Informationen mit externen Akteuren ausgetauscht, um das Bewusstsein hinsichtlich der aktuellen Cybersicherheitssituation zu steigern.',
  'RS.AN-1':
    'Stellen Sie sicher, dass Benachrichtigungen aus Detektionssystemen berücksichtigt und Nachforschungen ausgelöst werden.',
  'RS.AN-2': 'Stellen sie sicher, dass die Auswirkungen eines Cybersecurityvorfalls bekannt ist und verstanden wird.',
  'RS.AN-3': 'Führen Sie nach einem eingetretenen Vorfall forensische Analysen durch.',
  'RS.AN-4': 'Kategorisieren Sie eingetretene Vorfälle gemäss den Vorgaben im Reaktionsplan.',
  'RS.AN-5':
    'Richten sie Prozesse ein, um Schwachstellen, die der Organisation aus internen und externen Quellen (z. B. interne Audits, Sicherheitsbulletins oder Sicherheitsforscher) bekannt werden, zu empfangen, zu analysieren und darauf zu reagieren.',
  'RS.MI-1':
    'Stellen Sie sicher, dass Cybersecurity-Vorfälle eingegrenzt werden können und die weitere Ausbreitung unterbrochen wird.',
  'RS.MI-2': 'Stellen Sie sicher, dass die Auswirkungen von Cybersecurity-Vorfällen gemindert werden können.',
  'RS.MI-3':
    'Stellen Sie sicher, dass neu identifizierte Verwundbarkeiten reduziert oder als akzeptierte Risiken dokumentiert werden.',
  'RS.IM-1':
    'Stellen Sie sicher, dass Erkenntnisse und Lehren aus vorangegangenen Cybersecurity-Vorfällen in Ihre Reaktionspläne einfliessen.',
  'RS.IM-2': 'Aktualisieren Sie Ihre Reaktionsstrategien.',
  'RC.RP-1':
    'Stellen Sie sicher, dass der Wiederherstellungsplan nach einem eingetretenen Cybersecurity-Vorfall korrekt durchgeführt werden kann.',
  'RC.IM-1':
    'Stellen Sie sicher, dass Erkenntnisse und Lehren aus früheren Cybersecurity-Vorfällen in Ihre Wiederherstellungspläne einfliessen.',
  'RC.IM-2': 'Aktualisieren Sie Ihre Wiederherstellungsstrategie.',
  'RC.CO-1': 'Stellen Sie sicher, dass Ihre öffentliche Wahrnehmung aktiv angegangen wird.',
  'RC.CO-2':
    'Stellen Sie sicher, dass Ihre Organisation nach einem eingetretenen Cybersecurity-Vorfall wieder positiv wahrgenommen wird.',
  'RC.CO-3':
    'Kommunizieren Sie alle Ihre Wiederherstellungsaktivitäten an die internen Anspruchsgruppen, insbesondere auch an das Management/die Geschäftsleitung.',
};
