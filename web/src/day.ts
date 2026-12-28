/**
 * Days as the server counts them (`server/src/day.ts`): on its clock, not on the one of the browser. A date that is
 * suggested here is then one the server takes, and what is marked overdue is overdue there too.
 */
let zone: string | undefined;

/** Set from the sign-in configuration, which every page loads first. Until then the clock of the browser counts. */
export function setTimeZone(name: string | undefined) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    zone = name;
  } catch {
    // A browser may not know every name. Its own clock is the closest there is.
    zone = undefined;
  }
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The day of a moment as YYYY-MM-DD. Text that is a day already stays as it is, and text that is no moment gives ''. */
export function dayOf(at: Date | string): string {
  if (typeof at === 'string' && DAY.test(at)) return at;
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: zone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const of = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${of('year').padStart(4, '0')}-${of('month')}-${of('day')}`;
}

/** Today, or so many days from today. */
export const today = (days = 0): string => {
  const day = dayOf(new Date());
  return days ? new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10) : day;
};
