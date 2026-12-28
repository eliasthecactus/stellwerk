/** The risk method that matches Stellwerk before 0.29: five levels each, the bands of the dashboard, high from 15. */
import type { RiskMethod, ScaleLevel } from '../shared.js';

type T = { en: string; de: string };
const L = (en: string, de: string): T => ({ en, de });
const lv = (rows: [string, string, string, string][]): ScaleLevel[] =>
  rows.map(([en, de, den, dde], i) => ({ value: i + 1, label: L(en, de), description: L(den, dde) }));

export const DEFAULT_METHOD: RiskMethod = {
  likelihood: lv([
    ['Rare', 'Selten', 'Less than once in ten years.', 'Seltener als einmal in zehn Jahren.'],
    ['Unlikely', 'Unwahrscheinlich', 'Once in five to ten years.', 'Einmal in fünf bis zehn Jahren.'],
    ['Possible', 'Möglich', 'Once in one to five years.', 'Einmal in einem bis fünf Jahren.'],
    ['Likely', 'Wahrscheinlich', 'About once a year.', 'Etwa einmal pro Jahr.'],
    ['Almost certain', 'Fast sicher', 'Several times a year.', 'Mehrmals pro Jahr.'],
  ]),
  impact: lv([
    ['Negligible', 'Unbedeutend', 'Hardly noticed outside the team.', 'Ausserhalb des Teams kaum bemerkt.'],
    ['Minor', 'Gering', 'Some disruption, handled within a day.', 'Einige Störungen, innerhalb eines Tages behoben.'],
    [
      'Moderate',
      'Mittel',
      'Noticeable damage, handled within a week.',
      'Spürbarer Schaden, innerhalb einer Woche behoben.',
    ],
    [
      'Major',
      'Erheblich',
      'Serious damage to operations, money or reputation.',
      'Ernsthafter Schaden für Betrieb, Finanzen oder Ruf.',
    ],
    ['Severe', 'Existenzbedrohend', 'Threatens the organisation or people.', 'Bedroht die Organisation oder Menschen.'],
  ]),
  dimensions: [
    {
      key: 'financial',
      label: L('Financial', 'Finanziell'),
      levels: [
        L("Below 10'000", "Unter 10'000"),
        L("10'000 to 100'000", "10'000 bis 100'000"),
        L("100'000 to 1 million", "100'000 bis 1 Mio."),
        L('1 to 10 million', '1 bis 10 Mio.'),
        L('Above 10 million', 'Über 10 Mio.'),
      ],
    },
    {
      key: 'operational',
      label: L('Operations', 'Betrieb'),
      levels: [
        L('No interruption', 'Keine Unterbrechung'),
        L('Interruption of hours', 'Unterbrechung von Stunden'),
        L('Interruption of a day', 'Unterbrechung von einem Tag'),
        L('Interruption of several days', 'Unterbrechung von mehreren Tagen'),
        L('Interruption of weeks', 'Unterbrechung von Wochen'),
      ],
    },
    {
      key: 'legal',
      label: L('Legal and compliance', 'Recht und Compliance'),
      levels: [
        L('No breach', 'Kein Verstoss'),
        L('Minor breach, no report', 'Geringer Verstoss, keine Meldung'),
        L('Breach to report to an authority', 'Meldepflichtiger Verstoss'),
        L('Sanction or lawsuit', 'Sanktion oder Klage'),
        L('Loss of a licence, criminal liability', 'Verlust einer Bewilligung, strafrechtliche Haftung'),
      ],
    },
    {
      key: 'reputation',
      label: L('Reputation', 'Reputation'),
      levels: [
        L('Not noticed outside', 'Aussen nicht bemerkt'),
        L('Single complaints', 'Einzelne Beschwerden'),
        L('Local or trade press', 'Lokal- oder Fachpresse'),
        L('National press', 'Nationale Presse'),
        L('Lasting loss of trust', 'Nachhaltiger Vertrauensverlust'),
      ],
    },
    {
      key: 'people',
      label: L('People', 'Personen'),
      levels: [
        L('No harm', 'Kein Schaden'),
        L('Inconvenience', 'Unannehmlichkeit'),
        L('Personal data of many exposed', 'Personendaten vieler offengelegt'),
        L('Sensitive data exposed, injury', 'Besonders schützenswerte Daten offengelegt, Verletzung'),
        L('Serious injury or death', 'Schwere Verletzung oder Tod'),
      ],
    },
  ],
  bands: [
    { min: 1, label: L('Low', 'Tief'), color: 'green' },
    { min: 5, label: L('Moderate', 'Mässig'), color: 'amber' },
    { min: 10, label: L('Significant', 'Erheblich'), color: 'orange' },
    { min: 15, label: L('High', 'Hoch'), color: 'red' },
  ],
  high: 15,
};

export const DEFAULT_PROTECTION: ScaleLevel[] = lv([
  ['Low', 'Tief', 'Damage would hardly be noticed.', 'Ein Schaden würde kaum bemerkt.'],
  ['Normal', 'Normal', 'Damage is limited and can be handled.', 'Der Schaden ist begrenzt und beherrschbar.'],
  ['Elevated', 'Erhöht', 'Damage is noticeable for the organisation.', 'Der Schaden ist für die Organisation spürbar.'],
  ['High', 'Hoch', 'Damage is considerable.', 'Der Schaden ist beträchtlich.'],
  ['Very high', 'Sehr hoch', 'Damage threatens the organisation.', 'Der Schaden bedroht die Organisation.'],
]);
