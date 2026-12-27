import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, type Client } from './helpers.js';
import { loadUser } from '../src/auth.js';
import { Ctx, chartData } from '../src/services/reportData.js';

/** What the types showed when the services were typed (pull request #35), each with what went wrong. */
let app: FastifyInstance;
let admin: Client;
let adminId: string;
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const create = async (module: string, title: string, data: object = {}, extra: object = {}) => {
  const r = await admin.post(`/api/records/${module}`, { title, data, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
};

beforeAll(async () => {
  ({ app, admin } = await setup());
  adminId = (await admin.get('/api/me')).body.id;
});
afterAll(async () => {
  await app.close();
});

describe('reports', () => {
  it('counts an incident nobody dated in the month it was recorded', async () => {
    const thisMonth = () =>
      chartData(
        new Ctx(
          { start: day(-1), end: day(0), compareStart: null, compareEnd: null },
          'en',
          loadUser(adminId, 'session')!,
        ),
        { source: 'records_time', module: 'incidents', dateField: 'occurred_at' },
        {},
      ).series[0].values.at(-1);
    const before = thisMonth();
    await create('incidents', 'Undated incident', { type: 'other', severity: 'low', description: 'x' });
    expect(thisMonth()).toBe(Number(before) + 1);
  });
});
