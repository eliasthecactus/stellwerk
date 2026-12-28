import { addDays, today } from '../src/day.js';

/** The day so many days from today, on the clock of the server like everything it checks. */
export const day = (n: number) => addDays(today(), n);
