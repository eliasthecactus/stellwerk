/**
 * Days, in one place. Moments are stored in UTC, but people count days on a clock: what is due today, what has passed,
 * on which day something was recorded. That clock is the server's own (`TZ`), for everything the server does. The web
 * app asks for its time zone and counts the same days (`web/src/day.ts`).
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n: number, length = 2) => String(n).padStart(length, '0');

/** The day of a moment. Text that is a day already stays as it is, and text that is no moment keeps its first ten characters. */
export function dayOf(at: Date | string): string {
  if (typeof at === 'string' && DAY.test(at)) return at;
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return String(at).slice(0, 10);
  return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const today = () => dayOf(new Date());

/** The time zone of that clock, by its name. */
export const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

// Counting on from a day needs no clock. UTC is used because it has no day of 23 or 25 hours.
export const addDays = (date: string, days: number) =>
  new Date(Date.parse(date + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);
export function addMonths(date: string, months: number): string {
  const d = new Date(date + 'T00:00:00Z');
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + months);
  if (d.getUTCDate() !== day) d.setUTCDate(0); // 31 January plus one month is the last day of February
  return d.toISOString().slice(0, 10);
}

const momentOf = (date: string, days: number, hours: number) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d + days, hours).getTime();
};
/** The first moment, noon and the last moment of a day, as the database writes moments. */
export const startOfDay = (date: string) => new Date(momentOf(date, 0, 0)).toISOString();
export const noonOf = (date: string) => new Date(momentOf(date, 0, 12)).toISOString();
export const endOfDay = (date: string) => new Date(momentOf(date, 1, 0) - 1).toISOString();
