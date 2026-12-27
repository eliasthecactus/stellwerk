import type { Label } from './api';
import { more } from './i18n.de';

export type Locale = 'en' | 'de';
let current: Locale = 'en';
export const setLocale = (l: Locale) => { current = l; document.documentElement.lang = l; };
export const getLocale = () => current;

// English is the source text. Only German needs a dictionary. Swiss spelling: no sharp s.
const de: Record<string, string> = {
  'Deployment name': 'Deployment-Name', 'Automatic': 'Automatisch', 'The name you gave the deployment in Foundry, not the model name.': 'Der Name, den Sie dem Deployment in Foundry gegeben haben, nicht der Modellname.',
  'Endpoint of your Foundry resource, for example https://my-resource.services.ai.azure.com': 'Endpunkt Ihrer Foundry-Ressource, zum Beispiel https://my-resource.services.ai.azure.com',
  'Automatic uses the Claude API when the deployment name contains "claude". Choose it by hand if your deployment is named differently.': 'Automatisch verwendet die Claude-API, wenn der Deployment-Name "claude" enthält. Wählen Sie die API von Hand, wenn Ihr Deployment anders heisst.',
  'AI assistant': 'KI-Assistent', 'Integrations': 'Integrationen', 'Working…': 'Arbeitet…', 'Write a draft from the record': 'Entwurf aus dem Eintrag schreiben', 'Draft from these notes': 'Entwurf aus diesen Notizen',
  'Improve wording': 'Formulierung verbessern', 'Expand': 'Ausführlicher', 'Shorten': 'Kürzen', 'Fix spelling and grammar': 'Rechtschreibung und Grammatik korrigieren', 'More formal': 'Formeller',
  'Plain language': 'Einfache Sprache', 'Translate to German': 'Auf Deutsch übersetzen', 'Translate to English': 'Auf Englisch übersetzen', 'Tell the assistant what to do…': 'Dem Assistenten sagen, was zu tun ist…',
  'Go': 'Los', 'Suggestion': 'Vorschlag', 'Replace text': 'Text ersetzen', 'Insert below': 'Unten einfügen', 'Discard': 'Verwerfen', 'References': 'Referenzen',
  'No references yet.': 'Noch keine Referenzen.', 'Add reference': 'Referenz hinzufügen', 'Reference added': 'Referenz hinzugefügt', 'Add': 'Hinzufügen', 'Added': 'Hinzugefügt', 'Nothing found.': 'Nichts gefunden.',
  'Full-text search in d.3': 'Volltextsuche in d.3', 'Part of the asset name': 'Teil des Asset-Namens', 'Ticket number, or the start of the short description': 'Ticketnummer oder Anfang der Kurzbeschreibung',
  'Document ID or link': 'Dokument-ID oder Link', 'Exact asset name or link': 'Genauer Asset-Name oder Link', 'Ticket number or link': 'Ticketnummer oder Link',
  'Provider': 'Anbieter', 'Off': 'Aus', 'Address': 'Adresse', 'Model': 'Modell', 'Save and test': 'Speichern und testen', 'Connection works': 'Verbindung funktioniert',
  'Operator login': 'Bearbeiter-Login', 'Application password': 'Applikationspasswort', 'The model name as the provider spells it.': 'Der Modellname, wie ihn der Anbieter schreibt.',
  'Leave empty for the standard address of the provider.': 'Leer lassen für die Standardadresse des Anbieters.',
  'Address of your LiteLLM proxy, for example https://litellm.example.ch/v1': 'Adresse Ihres LiteLLM-Proxys, zum Beispiel https://litellm.example.ch/v1',
  'Send the other fields and links of the record as context': 'Die übrigen Felder und Verknüpfungen des Eintrags als Kontext mitsenden',
  'The text of the field, and with this switch the rest of the record, is sent to the provider. Choose a provider that your data protection rules allow.': 'Der Text des Felds und mit diesem Schalter der Rest des Eintrags werden an den Anbieter gesendet. Wählen Sie einen Anbieter, den Ihre Datenschutzvorgaben zulassen.',
  'Adds a menu to long text fields that rewrites, expands, shortens, translates or drafts text. Nothing is changed until the person accepts the suggestion.': 'Ergänzt lange Textfelder um ein Menü, das Text umformuliert, erweitert, kürzt, übersetzt oder entwirft. Geändert wird erst, wenn die Person den Vorschlag übernimmt.',
  'Lets people reference d.3 documents on any record. Works with a cloud tenant and with d.3one on your own servers.': 'Damit lassen sich d.3-Dokumente bei jedem Eintrag referenzieren. Funktioniert mit einem Cloud-Mandanten und mit d.3one auf eigenen Servern.',
  'Cloud: https://<tenant>.d-velop.cloud. On your own servers: the address of d.3one.': 'Cloud: https://<mandant>.d-velop.cloud. Auf eigenen Servern: die Adresse von d.3one.',
  'Created in d.velop under Configuration, Login options, API keys. Searches run with the rights of this user.': 'Wird in d.velop unter Konfiguration, Anmeldeoptionen, API-Schlüssel erstellt. Suchen laufen mit den Rechten dieses Benutzers.',
  'Leave empty to use the first repository. The test lists all of them.': 'Leer lassen für das erste Repository. Der Test listet alle auf.',
  'Lets people reference TOPdesk assets and tickets on any record.': 'Damit lassen sich TOPdesk-Assets und -Tickets bei jedem Eintrag referenzieren.',
  'Created in TOPdesk under My settings. The operator needs read access to the REST API, asset management and incidents.': 'Wird in TOPdesk unter Meine Einstellungen erstellt. Der Bearbeiter braucht Lesezugriff auf die REST-API, das Asset Management und die Tickets.',
  'Dashboard': 'Dashboard', 'My work': 'Meine Arbeit', 'Registers': 'Register', 'Assurance': 'Prüfung', 'Work': 'Arbeit', 'Automation': 'Automatisierung',
  'Forms': 'Formulare', 'Workflows': 'Workflows', 'Administration': 'Administration', 'Users': 'Benutzer', 'Groups': 'Gruppen', 'Roles': 'Rollen', 'Settings': 'Einstellungen',
  'Audit log': 'Audit-Log', 'API & MCP': 'API & MCP', 'Profile': 'Profil', 'Sign out': 'Abmelden', 'Sign in': 'Anmelden', 'Email': 'E-Mail', 'Password': 'Passwort',
  'Search records…': 'Einträge suchen…', 'Save': 'Speichern', 'Cancel': 'Abbrechen', 'Delete': 'Löschen', 'Edit': 'Bearbeiten', 'Create': 'Erstellen', 'New': 'Neu', 'Close': 'Schliessen',
  'Title': 'Titel', 'Status': 'Status', 'Owner': 'Verantwortlich', 'Updated': 'Geändert', 'Created': 'Erstellt', 'Reference': 'Referenz', 'Nobody': 'Niemand', 'All': 'Alle',
  'Open only': 'Nur offene', 'Mine': 'Meine', 'Export CSV': 'CSV exportieren', 'No entries yet': 'Noch keine Einträge', 'Nothing matches these filters.': 'Keine Einträge für diese Filter.',
  'Details': 'Details', 'Links': 'Verknüpfungen', 'Comments': 'Kommentare', 'History': 'Verlauf', 'Attachments': 'Anhänge', 'Add link': 'Verknüpfen', 'Upload': 'Hochladen',
  'Write a comment…': 'Kommentar schreiben…', 'Comment': 'Kommentieren', 'No links yet.': 'Noch keine Verknüpfungen.', 'No attachments.': 'Keine Anhänge.', 'No comments yet.': 'Noch keine Kommentare.',
  'Search for a record…': 'Eintrag suchen…', 'Relation': 'Beziehung', 'related': 'verwandt', 'mitigates': 'mindert', 'affects': 'betrifft', 'depends_on': 'hängt ab von', 'caused_by': 'verursacht durch',
  'evidence_for': 'Nachweis für', 'provided_by': 'bereitgestellt von', 'Delete this record?': 'Diesen Eintrag löschen?', 'Yes': 'Ja', 'No': 'Nein', 'Name': 'Name', 'Description': 'Beschreibung',
  'Tasks': 'Aufgaben', 'Approvals': 'Freigaben', 'Approve': 'Freigeben', 'Reject': 'Ablehnen', 'Records I own': 'Meine Einträge', 'Nothing is waiting for you.': 'Nichts wartet auf Sie.',
  'Due': 'Fällig', 'overdue': 'überfällig', 'Open': 'Offen', 'Total': 'Total', 'Risk matrix': 'Risikomatrix', 'Inherent': 'Brutto', 'Residual': 'Netto', 'Likelihood': 'Wahrscheinlichkeit', 'Impact': 'Auswirkung',
  'Control implementation': 'Umsetzung der Controls', 'Open incidents by severity': 'Offene Incidents nach Schweregrad', 'Due and overdue': 'Fällig und überfällig', 'Recent activity': 'Letzte Aktivität',
  'Incidents per month': 'Incidents pro Monat', 'Report an incident': 'Incident melden', 'Nothing due in the next 30 days.': 'Nichts fällig in den nächsten 30 Tagen.', 'No open incidents.': 'Keine offenen Incidents.',
  'Enabled': 'Aktiv', 'Disabled': 'Inaktiv', 'Trigger': 'Auslöser', 'Conditions': 'Bedingungen', 'Steps': 'Schritte', 'Runs': 'Ausführungen', 'Add condition': 'Bedingung hinzufügen', 'Add step': 'Schritt hinzufügen',
  'New workflow': 'Neuer Workflow', 'Run now': 'Jetzt ausführen', 'Module': 'Register', 'Field': 'Feld', 'Value': 'Wert', 'When': 'Wenn', 'Only if': 'Nur falls', 'Then': 'Dann',
  'A record is created': 'Ein Eintrag wird erstellt', 'A record is changed': 'Ein Eintrag wird geändert', 'The status changes': 'Der Status ändert sich', 'A form is submitted': 'Ein Formular wird eingereicht',
  'A date is reached': 'Ein Datum wird erreicht', 'Started by hand': 'Manuell gestartet', 'Create a task': 'Aufgabe erstellen', 'Send a mail': 'E-Mail senden', 'Set a field': 'Feld setzen',
  'Ask for approval': 'Freigabe einholen', 'Send a form': 'Formular senden', 'Add a comment': 'Kommentar hinzufügen', 'Call a webhook': 'Webhook aufrufen', 'To status': 'Zu Status', 'Any': 'Beliebig',
  'Days before': 'Tage vorher', 'Date field': 'Datumsfeld', 'Form': 'Formular', 'Any form': 'Beliebiges Formular', 'Assignee': 'Zuständig', 'Approver': 'Freigebende Person', 'Due in days': 'Fällig in Tagen',
  'Priority': 'Priorität', 'To': 'An', 'Subject': 'Betreff', 'Body': 'Text', 'On rejection set status': 'Bei Ablehnung Status setzen', 'Record owner': 'Verantwortliche Person', 'Record creator': 'Erfasser',
  'Supplier contact': 'Lieferantenkontakt', 'No runs yet.': 'Noch keine Ausführungen.', 'Message': 'Nachricht', 'New form': 'Neues Formular', 'Questions': 'Fragen', 'Add question': 'Frage hinzufügen',
  'Requires signature': 'Unterschrift erforderlich', 'Introduction': 'Einleitung', 'Required': 'Pflichtfeld', 'Options (one per line)': 'Optionen (eine pro Zeile)', 'Help text': 'Hilfetext', 'Label': 'Bezeichnung', 'Type': 'Typ',
  'Requests': 'Anfragen', 'Send form': 'Formular senden', 'Recipient name': 'Name des Empfängers', 'Recipient email': 'E-Mail des Empfängers', 'Due date': 'Fällig am', 'Supplier': 'Lieferant', 'None': 'Keiner',
  'Send': 'Senden', 'Personal link': 'Persönlicher Link', 'Copy': 'Kopieren', 'Copied': 'Kopiert', 'Withdraw': 'Zurückziehen', 'Print': 'Drucken', 'Signature': 'Unterschrift', 'Signed by': 'Unterzeichnet von',
  'Seal': 'Siegel', 'The answers match the seal.': 'Die Antworten stimmen mit dem Siegel überein.', 'The stored answers no longer match the seal!': 'Die gespeicherten Antworten stimmen nicht mehr mit dem Siegel überein!',
  'sent': 'gesendet', 'opened': 'geöffnet', 'submitted': 'eingereicht', 'revoked': 'zurückgezogen', 'Recipient': 'Empfänger', 'Submitted': 'Eingereicht', 'Sent': 'Gesendet', 'Answers': 'Antworten',
  'Save draft': 'Entwurf speichern', 'Draft saved': 'Entwurf gespeichert', 'Sign and submit': 'Unterschreiben und einreichen', 'Submit': 'Einreichen', 'Full name': 'Vollständiger Name', 'Clear': 'Löschen',
  'Draw your signature in the box.': 'Unterschreiben Sie im Feld.', 'Thank you. Your answers have been submitted.': 'Vielen Dank. Ihre Antworten wurden eingereicht.', 'Please answer by': 'Bitte antworten Sie bis',
  'This link is not valid': 'Dieser Link ist nicht gültig', 'Active': 'Aktiv', 'Inactive': 'Inaktiv', 'Source': 'Quelle', 'Last sign-in': 'Letzte Anmeldung', 'New user': 'Neuer Benutzer', 'New group': 'Neue Gruppe',
  'New role': 'Neue Rolle', 'Members': 'Mitglieder', 'Permissions': 'Berechtigungen', 'External ID': 'Externe ID', 'Built-in': 'Vordefiniert', 'General': 'Allgemein', 'Single sign-on': 'Single Sign-on',
  'Provisioning (SCIM)': 'Provisionierung (SCIM)', 'Mail': 'E-Mail', 'Organisation name': 'Name der Organisation', 'Default language': 'Standardsprache', 'Send test mail': 'Testmail senden',
  'Verify integrity': 'Integrität prüfen', 'Actor': 'Akteur', 'Action': 'Aktion', 'Time': 'Zeit', 'Summary': 'Zusammenfassung', 'Language': 'Sprache', 'Change password': 'Passwort ändern',
  'Current password': 'Aktuelles Passwort', 'New password': 'Neues Passwort', 'API tokens': 'API-Tokens', 'Create token': 'Token erstellen', 'Revoke': 'Widerrufen', 'Saved': 'Gespeichert',
  'Read': 'Lesen', 'Update': 'Bearbeiten', 'Everything (administrator)': 'Alles (Administrator)', 'Other': 'Weitere', 'Back': 'Zurück', 'Loading…': 'Lädt…', 'Light': 'Hell', 'Dark': 'Dunkel',
  'Download backup': 'Backup herunterladen', 'or': 'oder', 'Welcome back': 'Willkommen zurück', 'Sign in to the information security management system.': 'Melden Sie sich am Informationssicherheits-Managementsystem an.',
  'Password (leave empty to keep)': 'Passwort (leer lassen, um es zu behalten)', 'Download': 'Herunterladen', 'Developers': 'Entwickler', 'Never': 'Nie', 'records': 'Einträge', 'of': 'von',
  'Previous': 'Zurück', 'Next': 'Weiter', 'Decision': 'Entscheid', 'Optional comment': 'Optionaler Kommentar', 'changed': 'geändert', 'Send a copy of the link by mail': 'Link per E-Mail senden',
  'Record': 'Eintrag', 'Archive': 'Archivieren', 'Archived': 'Archiviert', 'Notes': 'Notizen', 'Page not found': 'Seite nicht gefunden',
};

/** The German text for an English one, or undefined when there is none. The test in i18n.test.ts asks for every text. */
export const german = (s: string): string | undefined => de[s] ?? more[s];
export const t = (s: string): string => (current === 'de' ? german(s) ?? s : s);
export const L = (label: Label | undefined | null): string => (label ? label[current] || label.en : '');

export const fmtDate = (s: string | null | undefined): string => {
  if (!s) return '';
  const d = new Date(s.length === 10 ? s + 'T00:00:00' : s);
  if (isNaN(d.getTime())) return s;
  return d.toLocaleDateString(current === 'de' ? 'de-CH' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
};
export const fmtDateTime = (s: string | null | undefined): string => {
  if (!s) return '';
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  return d.toLocaleString(current === 'de' ? 'de-CH' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};
