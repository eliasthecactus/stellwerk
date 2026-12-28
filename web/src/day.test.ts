import { afterEach, describe, expect, it, vi } from 'vitest';
import { dayOf, setTimeZone, today } from './day';

describe('days in the web app', () => {
  afterEach(() => {
    vi.useRealTimers();
    setTimeZone(undefined);
  });

  it('counts on the clock of the server, wherever the browser is', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-14T22:30:00.000Z') });
    setTimeZone('UTC');
    expect([today(), today(1), today(-14)]).toEqual(['2026-07-14', '2026-07-15', '2026-06-30']);
    setTimeZone('Europe/Zurich');
    expect([today(), today(1), today(-14)]).toEqual(['2026-07-15', '2026-07-16', '2026-07-01']);
    setTimeZone('America/New_York');
    expect(today()).toBe('2026-07-14');
  });

  it('gives the day of a moment, leaves a day as it is and says nothing about other text', () => {
    setTimeZone('Europe/Zurich');
    expect(dayOf('2026-12-31T23:30:00.000Z')).toBe('2027-01-01');
    expect(dayOf('2026-12-31')).toBe('2026-12-31');
    expect([dayOf(''), dayOf('sometime')]).toEqual(['', '']);
  });

  it('goes by the clock of the browser when it does not know the time zone', () => {
    setTimeZone('Mars/Olympus');
    expect(dayOf(new Date(2026, 6, 14, 12))).toBe('2026-07-14');
  });
});
