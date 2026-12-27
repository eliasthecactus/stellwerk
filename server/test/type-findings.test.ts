import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, type Client } from './helpers.js';
import { loadUser } from '../src/auth.js';
import { sendNow, setGraphMailEndpoints } from '../src/services/mail.js';
import { Ctx, chartData } from '../src/services/reportData.js';

/** What the types showed when the services were typed (pull request #35), each with what went wrong. */
let app: FastifyInstance;
let admin: Client;
let adminId: string;
let stub: http.Server;
let base = '';
/** What the stand-in for the Microsoft sign-in answers next, and what reached Graph. */
const signIn: { answers: object[]; asked: number } = { answers: [], asked: 0 };
const graphSaw: string[] = [];
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const create = async (module: string, title: string, data: object = {}, extra: object = {}) => {
  const r = await admin.post(`/api/records/${module}`, { title, data, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
};

/** One local server plays the Microsoft sign-in and Microsoft Graph. */
function handler(req: http.IncomingMessage, res: http.ServerResponse) {
  const path = new URL(req.url!, base).pathname;
  const json = (status: number, data: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  req.resume();
  req.on('end', () => {
    if (path.startsWith('/login/')) {
      signIn.asked++;
      return json(200, signIn.answers.shift() ?? {});
    }
    if (path.startsWith('/graph/')) {
      graphSaw.push(String(req.headers.authorization));
      return json(202, {});
    }
    json(404, {});
  });
}

beforeAll(async () => {
  ({ app, admin } = await setup());
  adminId = (await admin.get('/api/me')).body.id;
  stub = http.createServer(handler);
  await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
  setGraphMailEndpoints(`${base}/graph`, `${base}/login`);
});
afterAll(async () => {
  setGraphMailEndpoints(null, null);
  await app.close();
  await new Promise((r) => stub.close(r));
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

  it('shows a number field in a figure with the unit and the decimals of the field', async () => {
    const type = await admin.post('/api/report-types', {
      name: 'Budget',
      definition: {
        format: 'slide',
        fields: [{ key: 'budget', label: 'Budget', type: 'number', unit: 'CHF', decimals: 2 }],
        pages: [
          {
            title: 'One',
            blocks: [
              { id: 'tile', type: 'stat', x: 0, y: 0, w: 3, h: 1, options: { source: 'field', field: 'budget' } },
            ],
          },
        ],
      },
    });
    expect(type.status, JSON.stringify(type.body)).toBe(201);
    expect(type.body.definition.fields[0]).toMatchObject({ unit: 'CHF', decimals: 2 });
    const report = await admin.post('/api/reports', {
      typeId: type.body.id,
      title: 'Budget',
      language: 'en',
      period: { start: day(-30), end: day(0) },
    });
    expect(report.status, JSON.stringify(report.body)).toBe(201);
    expect((await admin.patch(`/api/reports/${report.body.id}`, { values: { budget: 1250.5 } })).status).toBe(200);
    const data = (await admin.get(`/api/reports/${report.body.id}`)).body.data;
    expect(data.blocks.tile).toMatchObject({ value: 1250.5, unit: 'CHF', decimals: 2, label: 'Budget' });
    // A block that shows the field itself gets them too.
    expect(data.fields.budget).toEqual({ type: 'number', label: 'Budget', value: 1250.5, unit: 'CHF', decimals: 2 });
  });
});

describe('mail through Microsoft Graph', () => {
  const mail = { to: 'somebody@test.example', subject: 'Hello', text: 'Hello', html: '<p>Hello</p>' };
  const connect = async (clientId: string) =>
    expect(
      (
        await admin.put('/api/admin/settings', {
          mail: {
            transport: 'graph',
            from: 'isms@test.example',
            graph: { tenantId: 'tenant', clientId, clientSecret: 'secret', sender: '' },
          },
        })
      ).status,
    ).toBe(200);

  it('says that the sign-in gave no token, and sends nothing to Graph', async () => {
    await connect('no-token');
    signIn.answers = [{ token_type: 'Bearer', expires_in: 3600 }];
    graphSaw.length = 0;
    await expect(sendNow(mail)).rejects.toThrow('Microsoft sign-in answered without an access token');
    expect(graphSaw).toEqual([]);
  });

  it('asks for a new token after a while when the sign-in does not say how long its token lasts', async () => {
    await connect('no-lifetime');
    signIn.answers = [{ access_token: 'first' }, { access_token: 'second', expires_in: 3600 }];
    signIn.asked = 0;
    graphSaw.length = 0;
    await sendNow(mail);
    await sendNow(mail);
    expect(graphSaw).toEqual(['Bearer first', 'Bearer first']);
    expect(signIn.asked).toBe(1);
    // An hour later the token of an app registration has run out.
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3_600_000);
    try {
      await sendNow(mail);
    } finally {
      later.mockRestore();
    }
    expect(graphSaw.at(-1)).toBe('Bearer second');
    expect(signIn.asked).toBe(2);
  });
});
