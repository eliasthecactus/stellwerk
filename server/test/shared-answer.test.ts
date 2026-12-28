import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';

let app: FastifyInstance;
let admin: Client;
let cookie: string;

beforeAll(async () => {
  ({ app, admin } = await setup());
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { email: 'admin@test.example', password: 'correct-horse-battery' },
  });
  cookie = `sw_session=${res.cookies.find((c) => c.name === 'sw_session')!.value}`;
});
afterAll(async () => {
  await shutdown(app);
});

const BROWSER = 'gzip, deflate, br, zstd';
const meta = (headers: Record<string, string> = {}, url = '/api/meta') =>
  app.inject({ method: 'GET', url, headers: { cookie, ...headers } });

describe('the definitions the web app reads at every start', () => {
  it('come with a validator, and are kept by the browser alone', async () => {
    const res = await meta();
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(res.headers['etag']).toMatch(/^"[\w-]{22}"$/);
    // `private`: no cache between server and browser keeps it. `no-cache`: the browser asks before it uses its copy.
    expect(res.headers['cache-control']).toBe('private, no-cache');
    expect(res.headers['vary']).toBe('accept-encoding');
    expect(res.json().modules.length).toBeGreaterThan(10);
    expect(res.rawPayload.length).toBeGreaterThan(50_000);
  });

  it('are compressed when the request accepts it', async () => {
    const plain = await meta();
    const br = await meta({ 'accept-encoding': BROWSER });
    expect(br.statusCode).toBe(200);
    expect(br.headers['content-encoding']).toBe('br');
    expect(br.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(br.headers['vary']).toBe('accept-encoding');
    expect(zlib.brotliDecompressSync(br.rawPayload).equals(plain.rawPayload)).toBe(true);
    expect(br.rawPayload.length).toBeLessThan(plain.rawPayload.length / 3);

    const gz = await meta({ 'accept-encoding': 'gzip' });
    expect(gz.headers['content-encoding']).toBe('gzip');
    expect(zlib.gunzipSync(gz.rawPayload).equals(plain.rawPayload)).toBe(true);
    expect(gz.rawPayload.length).toBeLessThan(plain.rawPayload.length / 3);

    for (const refused of ['identity', 'zstd', 'br;q=0, gzip;q=0']) {
      const res = await meta({ 'accept-encoding': refused });
      expect(res.headers['content-encoding']).toBeUndefined();
      expect(res.rawPayload.equals(plain.rawPayload)).toBe(true);
    }
  });

  it('are not sent again to a browser that has them', async () => {
    for (const accepted of [undefined, 'gzip', BROWSER]) {
      const headers: Record<string, string> = accepted ? { 'accept-encoding': accepted } : {};
      const first = await meta(headers);
      const etag = String(first.headers['etag']);
      for (const sent of [etag, `W/${etag}`, `"something-else", ${etag}`, '*']) {
        const again = await meta({ ...headers, 'if-none-match': sent });
        expect(again.statusCode).toBe(304);
        expect(again.rawPayload.length).toBe(0);
        expect(again.headers['content-encoding']).toBeUndefined();
        // What a cache needs to keep its copy: the same three as on the full answer.
        expect(again.headers['etag']).toBe(etag);
        expect(again.headers['cache-control']).toBe('private, no-cache');
        expect(again.headers['vary']).toBe('accept-encoding');
      }
    }
  });

  it('give each encoding a validator of its own', async () => {
    const [plain, gz, br] = [
      await meta(),
      await meta({ 'accept-encoding': 'gzip' }),
      await meta({ 'accept-encoding': 'br' }),
    ];
    const etags = [plain, gz, br].map((res) => String(res.headers['etag']));
    expect(new Set(etags).size).toBe(3);
    // The validator of the uncompressed answer does not stand for the compressed one.
    const other = await meta({ 'accept-encoding': 'br', 'if-none-match': etags[0] });
    expect(other.statusCode).toBe(200);
    expect(other.headers['content-encoding']).toBe('br');
  });

  it('are sent again once a definition changed', async () => {
    const before = await meta({ 'accept-encoding': BROWSER });
    const etag = String(before.headers['etag']);
    const made = await admin.post('/api/admin/registers', {
      label: { en: 'Waiver', de: 'Verzicht' },
      labelPlural: { en: 'Waivers', de: 'Verzichte' },
      prefix: 'WVR',
      statuses: [
        { label: { en: 'Requested', de: 'Beantragt' }, color: 'amber' },
        { label: { en: 'Ended', de: 'Beendet' }, color: 'gray', closed: true },
      ],
      fields: [{ label: { en: 'Reason', de: 'Begründung' }, type: 'textarea' }],
    });
    expect(made.status).toBe(201);

    const after = await meta({ 'accept-encoding': BROWSER, 'if-none-match': etag });
    expect(after.statusCode).toBe(200);
    expect(after.headers['etag']).not.toBe(etag);
    const modules = JSON.parse(zlib.brotliDecompressSync(after.rawPayload).toString()).modules;
    expect(modules.map((m: any) => m.labelPlural.en)).toContain('Waivers');
  });

  // The two things `sendShared` relies on. If one of them stops being true, the route must send its answer plainly.
  it('are the same for everybody signed in', async () => {
    const employee = await userWithRole(app, admin, 'Employee');
    const theirs = await employee.client.raw('/api/meta');
    const mine = await meta();
    expect(theirs.status).toBe(200);
    expect(theirs.bytes.equals(mine.rawPayload)).toBe(true);
    expect(theirs.headers['etag']).toBe(mine.headers['etag']);
  });

  it('hold nothing that the request chose', async () => {
    const plain = await meta();
    const marked = await meta(
      { 'user-agent': 'marker-7f3a', referer: 'https://isms.test/marker-7f3a', 'x-marker': 'marker-7f3a' },
      '/api/meta?q=marker-7f3a&marker-7f3a=1',
    );
    expect(marked.statusCode).toBe(200);
    expect(marked.body).not.toContain('marker-7f3a');
    expect(marked.rawPayload.equals(plain.rawPayload)).toBe(true);
  });

  it('are not for somebody who is not signed in, with a validator or without', async () => {
    const etag = String((await meta()).headers['etag']);
    for (const headers of [{}, { 'if-none-match': etag }, { 'if-none-match': '*' }] as Record<string, string>[]) {
      const res = await app.inject({ method: 'GET', url: '/api/meta', headers });
      expect(res.statusCode).toBe(401);
      expect(res.headers['etag']).toBeUndefined();
    }
  });
});
