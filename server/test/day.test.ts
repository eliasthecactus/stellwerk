import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { addDays, addMonths, dayOf, endOfDay, noonOf, startOfDay, today } from '../src/day.js';

/** Runs with the clock of a server that stands in this time zone. */
const inZone = <T>(zone: string, run: () => T): T => {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try {
    return run();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
};

describe('days on the clock of the server', () => {
  it('gives the day of a moment in the time zone of the server', () => {
    const late = '2026-07-14T22:30:00.000Z';
    expect(inZone('UTC', () => dayOf(late))).toBe('2026-07-14');
    expect(inZone('Europe/Zurich', () => dayOf(late))).toBe('2026-07-15');
    expect(inZone('America/New_York', () => dayOf('2026-07-15T02:00:00.000Z'))).toBe('2026-07-14');
    // A day is a day everywhere, and text that is no moment is left to whoever checks it.
    for (const zone of ['Pacific/Honolulu', 'Pacific/Kiritimati'])
      expect(inZone(zone, () => dayOf('2026-07-14'))).toBe('2026-07-14');
    expect(dayOf('sometime in spring')).toBe('sometime i');
    expect(dayOf('')).toBe('');
  });

  it('knows where a day begins and ends, also when it has 23 or 25 hours', () => {
    inZone('Europe/Zurich', () => {
      expect([startOfDay('2026-07-14'), noonOf('2026-07-14'), endOfDay('2026-07-14')]).toEqual([
        '2026-07-13T22:00:00.000Z',
        '2026-07-14T10:00:00.000Z',
        '2026-07-14T21:59:59.999Z',
      ]);
      const hours = (day: string) => (Date.parse(endOfDay(day)) + 1 - Date.parse(startOfDay(day))) / 3_600_000;
      expect(hours('2026-03-29')).toBe(23);
      expect(hours('2026-10-25')).toBe(25);
      for (const day of ['2026-03-29', '2026-10-25', '2026-12-31'])
        expect([startOfDay(day), noonOf(day), endOfDay(day)].map((x) => dayOf(x))).toEqual([day, day, day]);
    });
    expect(inZone('UTC', () => endOfDay('2026-07-14'))).toBe('2026-07-14T23:59:59.999Z');
  });

  it('counts on from a day the same way in every time zone', () => {
    for (const zone of ['UTC', 'Europe/Zurich', 'Pacific/Honolulu', 'Pacific/Kiritimati'])
      inZone(zone, () => {
        expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
        expect(addDays('2026-10-26', -2)).toBe('2026-10-24');
        expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
        expect(addMonths('2028-02-29', -12)).toBe('2027-02-28');
      });
  });
});

describe('the sources', () => {
  // The day in UTC looks right all day long and is yesterday's for an hour or two after midnight.
  it('ask day.ts for a day and never cut one out of a moment in UTC', () => {
    const found: string[] = [];
    for (const root of ['../src', '../../web/src']) {
      const dir = new URL(`${root}/`, import.meta.url);
      for (const file of fs.readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
        if (!/\.tsx?$/.test(file) || /(^|\/)day\.ts$/.test(file) || file.includes('.test.')) continue;
        fs.readFileSync(new URL(file, dir), 'utf8')
          .split('\n')
          .forEach((line, i) => {
            if (
              /new Date\((Date\.now\(\)[^)]*)?\)\.toISOString\(\)\.slice\(0, 10\)|date\('now'|_at, 1, 10\)|_at\.slice\(0, 10\)/.test(
                line,
              )
            )
              found.push(`${root}/${file}:${i + 1}`);
          });
      }
    }
    expect(found).toEqual([]);
  });
});

describe('half an hour after midnight in Zurich', () => {
  let app: FastifyInstance;
  let admin: Client;
  const zone = process.env.TZ;
  // In UTC it is still the evening of the 14th.
  const YESTERDAY = '2026-07-14',
    TODAY = '2026-07-15';
  beforeAll(async () => {
    process.env.TZ = 'Europe/Zurich';
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-14T22:30:00.000Z') });
    ({ app, admin } = await setup());
  });
  afterAll(async () => {
    vi.useRealTimers();
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
    await shutdown(app);
  });

  it('says it is the new day, to the pages too', async () => {
    expect(today()).toBe(TODAY);
    const cfg = await app.inject({ method: 'GET', url: '/api/auth/config' });
    expect(cfg.json().timeZone).toBe('Europe/Zurich');
  });

  it('calls what was due yesterday overdue, in the figures and in the reminders alike', async () => {
    const me = (await admin.get('/api/me')).body;
    const task = async (title: string, due_date: string) =>
      (await admin.post('/api/records/tasks', { title, owner_id: me.id, data: { due_date } })).body;
    const late = await task('Due yesterday', YESTERDAY),
      now = await task('Due today', TODAY);
    const overdue = (items: { id: string; overdue: boolean }[]) =>
      items.filter((x) => [late.id, now.id].includes(x.id)).map((x) => [x.id, x.overdue]);
    const expected = [
      [late.id, true],
      [now.id, false],
    ];
    expect(overdue((await admin.get('/api/dashboard')).body.due)).toEqual(expected);
    expect(overdue((await admin.get('/api/my-work')).body.due)).toEqual(expected);
  });

  it('takes a date of the new day as one that has come, and refuses the next', async () => {
    const exercise = (held_on: string) =>
      admin.post('/api/records/bc_exercises', { title: 'Exercise', data: { kind: 'tabletop', held_on } });
    expect((await exercise(TODAY)).status).toBe(201);
    const refused = await exercise('2026-07-16');
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain('cannot be in the future');
  });

  it('counts a record of this half hour to the new day, not to yesterday', async () => {
    const { Ctx } = await import('../src/services/reportData.js');
    const { one } = await import('../src/db.js');
    const r = (
      await admin.post('/api/records/risks', { title: 'Made after midnight', data: { likelihood: 2, impact: 2 } })
    ).body;
    expect(one<{ at: string }>('SELECT created_at AS at FROM records WHERE id = ?', r.id)!.at.slice(0, 10)).toBe(
      YESTERDAY,
    );
    const user = { ...(await admin.get('/api/me')).body, permissions: new Set(['*']) };
    const until = (day: string) =>
      new Ctx({ start: '2026-07-01', end: day }, 'en', user).at('risks', day).map((x) => x.id);
    expect(until(TODAY)).toContain(r.id);
    expect(until(YESTERDAY)).not.toContain(r.id);
  });
});
