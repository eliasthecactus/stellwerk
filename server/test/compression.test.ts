import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
// @ts-expect-error A plain script of the repository, without types.
import { MIN_BYTES, precompress } from '../../web/scripts/precompress.mjs';
import { buildApp, shutdown } from '../src/app.js';
import { config } from '../src/config.js';

// A small built web app of its own: the server tests run without the real one (see setup.ts).
const web = config.webDir;
const page =
  '<!doctype html>\n<html lang="en">\n  <head>\n    <title>Stellwerk</title>\n' +
  Array.from({ length: 30 }, (_, i) => `    <link rel="modulepreload" href="/assets/chunk-${i}.js">\n`).join('') +
  '  </head>\n  <body>\n    <div id="root"></div>\n  </body>\n</html>\n';
const script = 'export const greeting = (name) => "Good morning, " + name;\n'.repeat(400);
const smallScript = 'export const answer = 42;\n';
const photo = crypto.randomBytes(4096);

const SCRIPT = '/assets/app-1a2b3c4d.js';
const SMALL = '/assets/small-1a2b3c4d.js';
const PHOTO = '/assets/photo-1a2b3c4d.jpg';

let app: FastifyInstance;
let cookie: string;
let written: { file: string; size: number; br?: number; gz?: number }[];

beforeAll(async () => {
  fs.mkdirSync(path.join(web, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(web, 'index.html'), page);
  fs.writeFileSync(path.join(web, SCRIPT), script);
  fs.writeFileSync(path.join(web, SMALL), smallScript);
  fs.writeFileSync(path.join(web, PHOTO), photo);
  // Left from an earlier build, when the small script was longer.
  fs.writeFileSync(path.join(web, `${SMALL}.br`), 'stale');
  written = precompress(web);

  app = await buildApp({ logger: false });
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

const get = (url: string, acceptEncoding?: string, headers: Record<string, string> = {}) =>
  app.inject({
    method: 'GET',
    url,
    headers: { cookie, ...headers, ...(acceptEncoding === undefined ? {} : { 'accept-encoding': acceptEncoding }) },
  });

describe('the web build', () => {
  it('writes a Brotli and a gzip copy next to a text file, and both hold the file', () => {
    expect(page.length).toBeGreaterThan(MIN_BYTES);
    expect(written.map((f) => f.file).sort()).toEqual([path.join('assets', path.basename(SCRIPT)), 'index.html']);
    for (const [file, text] of [
      ['index.html', page],
      [SCRIPT, script],
    ]) {
      const br = fs.readFileSync(path.join(web, `${file}.br`));
      const gz = fs.readFileSync(path.join(web, `${file}.gz`));
      expect(zlib.brotliDecompressSync(br).toString()).toBe(text);
      expect(zlib.gunzipSync(gz).toString()).toBe(text);
      expect(br.length).toBeLessThan(text.length / 2);
      expect(gz.length).toBeLessThan(text.length / 2);
    }
  });

  it('leaves a short file and an image as they are, and removes a copy that is no longer wanted', () => {
    expect(smallScript.length).toBeLessThan(MIN_BYTES);
    for (const file of [SMALL, PHOTO])
      for (const ext of ['.br', '.gz']) expect(fs.existsSync(path.join(web, file + ext))).toBe(false);
  });
});

describe('compressed answers', () => {
  it('sends a script compressed when the request accepts it', async () => {
    const br = await get(SCRIPT, 'gzip, br');
    expect(br.statusCode).toBe(200);
    expect(br.headers['content-encoding']).toBe('br');
    expect(br.headers['content-type']).toBe('application/javascript; charset=utf-8');
    expect(br.headers['vary']).toBe('accept-encoding');
    expect(br.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(zlib.brotliDecompressSync(br.rawPayload).toString()).toBe(script);
    expect(br.rawPayload.length).toBeLessThan(script.length / 2);

    const gz = await get(SCRIPT, 'gzip');
    expect(gz.headers['content-encoding']).toBe('gzip');
    expect(gz.headers['vary']).toBe('accept-encoding');
    expect(zlib.gunzipSync(gz.rawPayload).toString()).toBe(script);
  });

  it('sends the script as it is when the request does not accept a compressed one', async () => {
    for (const accepted of [undefined, 'identity', 'zstd']) {
      const res = await get(SCRIPT, accepted);
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-encoding']).toBeUndefined();
      expect(res.body).toBe(script);
      // A cache between server and browser must not hand this answer to a browser that asked for a compressed one.
      expect(res.headers['vary']).toBe('accept-encoding');
      expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    }
  });

  it('gives each encoding its own validator, and answers a repeated request without the file', async () => {
    const [plain, br, gz] = [await get(SCRIPT), await get(SCRIPT, 'br'), await get(SCRIPT, 'gzip')];
    const etags = [plain, br, gz].map((res) => res.headers['etag']);
    expect(new Set(etags).size).toBe(3);
    const again = await get(SCRIPT, 'br', { 'if-none-match': String(br.headers['etag']) });
    expect(again.statusCode).toBe(304);
    expect(again.rawPayload.length).toBe(0);
  });

  it('sends the page compressed too, also under an address of the single-page app', async () => {
    for (const url of ['/', '/index.html', '/risks/R-1']) {
      const br = await get(url, 'gzip, deflate, br, zstd');
      expect(br.statusCode).toBe(200);
      expect(br.headers['content-encoding']).toBe('br');
      expect(br.headers['content-type']).toBe('text/html; charset=utf-8');
      expect(br.headers['vary']).toBe('accept-encoding');
      expect(br.headers['cache-control']).toBe('no-cache');
      expect(zlib.brotliDecompressSync(br.rawPayload).toString()).toBe(page);

      const plain = await get(url);
      expect(plain.statusCode).toBe(200);
      expect(plain.headers['content-encoding']).toBeUndefined();
      expect(plain.headers['vary']).toBe('accept-encoding');
      expect(plain.headers['cache-control']).toBe('no-cache');
      expect(plain.body).toBe(page);
    }
  });

  it('sends a short file and an image as they are', async () => {
    const small = await get(SMALL, 'gzip, br');
    expect(small.headers['content-encoding']).toBeUndefined();
    expect(small.body).toBe(smallScript);
    const image = await get(PHOTO, 'gzip, br');
    expect(image.headers['content-encoding']).toBeUndefined();
    expect(image.rawPayload.equals(photo)).toBe(true);
  });

  it('gives the copies no address of their own', async () => {
    expect((await get(`${SCRIPT}.br`)).statusCode).toBe(404);
    expect((await get(`${SCRIPT}.gz`)).statusCode).toBe(404);
    // Like every unknown address outside /assets, this one shows the page, not the bytes of the copy.
    expect((await get('/index.html.br')).body).toBe(page);
  });
});

describe('answers that stay as they are', () => {
  it('sends an attachment byte for byte, whatever the request accepts', async () => {
    const write = { cookie, 'x-requested-with': 'test' };
    const task = await app.inject({
      method: 'POST',
      url: '/api/records/tasks',
      payload: { title: 'With a log file' },
      headers: write,
    });
    // Text that would shrink to a fraction: a server that compressed downloads would not leave it alone.
    const log = 'restore ok, 0 errors, 12 tables checked\n'.repeat(600);
    const boundary = 'xBOUNDARYx';
    const up = await app.inject({
      method: 'POST',
      url: `/api/records/tasks/${task.json().id}/attachments`,
      payload: `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="restore.log"\r\nContent-Type: text/plain\r\n\r\n${log}\r\n--${boundary}--\r\n`,
      headers: { ...write, 'content-type': `multipart/form-data; boundary=${boundary}` },
    });
    expect(up.statusCode).toBe(201);

    const url = `/api/attachments/${up.json().id}`;
    const plain = await get(url);
    const asked = await get(url, 'gzip, deflate, br, zstd');
    expect(plain.statusCode).toBe(200);
    expect(asked.statusCode).toBe(200);
    expect(plain.rawPayload.toString()).toBe(log);
    expect(asked.rawPayload.equals(plain.rawPayload)).toBe(true);
    for (const res of [plain, asked]) {
      expect(res.headers['content-encoding']).toBeUndefined();
      expect(res.headers['content-disposition']).toContain('restore.log');
    }
  });

  // Decided, not forgotten: an answer of the API can hold a record next to text that somebody else chose (a title, a
  // form a supplier filled in), and the length of a compressed answer tells an observer when the two agree (BREACH).
  // The definitions under /api/meta are the one exception, see shared-answer.test.ts.
  it('does not compress an answer of the API', async () => {
    for (const url of ['/api/openapi.json', '/api/records/tasks', '/api/search?q=log']) {
      const plain = await get(url);
      const asked = await get(url, 'gzip, deflate, br, zstd');
      expect(asked.statusCode).toBe(200);
      expect(asked.headers['content-encoding']).toBeUndefined();
      expect(asked.headers['content-length']).toBe(plain.headers['content-length']);
    }
  });
});
