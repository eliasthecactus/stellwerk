import type { Label } from './api';

export type Locale = 'en' | 'de';
let current: Locale = 'en';
export const setLocale = (l: Locale) => { current = l; document.documentElement.lang = l; };
export const getLocale = () => current;

// English is the source text. Only German needs a dictionary. Swiss spelling: no sharp s.
const de: Record<string, string> = {
  'Dashboard': 'Übersicht', 'My work': 'Meine Arbeit', 'Registers': 'Register', 'Assurance': 'Prüfung', 'Work': 'Arbeit', 'Automation': 'Automatisierung',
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
  'Control implementation': 'Umsetzung der Massnahmen', 'Open incidents by severity': 'Offene Vorfälle nach Schweregrad', 'Due and overdue': 'Fällig und überfällig', 'Recent activity': 'Letzte Aktivität',
  'Incidents per month': 'Vorfälle pro Monat', 'Report an incident': 'Vorfall melden', 'Nothing due in the next 30 days.': 'Nichts fällig in den nächsten 30 Tagen.', 'No open incidents.': 'Keine offenen Vorfälle.',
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

export const t = (s: string): string => (current === 'de' ? de[s] ?? s : s);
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
