/**
 * What the triage of the code-scanning alerts found to be real. Each test here failed before its fix.
 *
 * The patterns under "long input" took a time that grows with the square of the input: three to four seconds for
 * 100 kB, and a request body may have 2 MB. While a pattern runs, the server answers nobody.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { isEmail, noTrailingSlash } from '../src/http.js';
import { pemBlocks } from '../src/services/certificates.js';
import { sameVersion } from '../src/services/documents.js';

let app: FastifyInstance;
let admin: Client;
beforeAll(async () => {
  ({ app, admin } = await setup());
});
afterAll(async () => {
  await shutdown(app);
});

/** Every text of up to `max` pieces. */
function* texts(pieces: string[], max: number, prefix = ''): Generator<string> {
  yield prefix;
  if (max > 0) for (const p of pieces) yield* texts(pieces, max - 1, prefix + p);
}

/** A pattern that reads its input once is done with this in a few milliseconds. The old ones took over ten seconds. */
const QUICK = 1000;
const timed = async <T>(fn: () => T | Promise<T>): Promise<{ ms: number; value: T }> => {
  const start = performance.now();
  const value = await fn();
  return { ms: performance.now() - start, value };
};

describe('long input', () => {
  // An address that the old pattern tried to split at every one of its dots.
  const address = `!@${'!.'.repeat(100_000)}@`;

  it('accepts the same email addresses as before', () => {
    const before = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
    for (const s of texts(['a', '@', '.', ' ', '\n'], 7)) expect(isEmail(s), JSON.stringify(s)).toBe(before.test(s));
    expect(isEmail('anna.muster@example.com')).toBe(true);
    expect(isEmail('anna@localhost')).toBe(false);
    expect(isEmail(undefined)).toBe(false);
  });

  it('reads a long email address once', async () => {
    expect((await timed(() => isEmail(address))).ms).toBeLessThan(QUICK);
  });

  it('answers the sign-in page at once, whatever it is sent as an address', async () => {
    const r = await timed(() => app.inject({ method: 'POST', url: '/api/auth/discover', payload: { email: address } }));
    expect(r.value.statusCode).toBe(400);
    expect(r.value.json().error).toBe('Enter an email address');
    expect(r.ms).toBeLessThan(QUICK);
  });

  it('checks an email field of a record and the addresses for backup failures the same way', async () => {
    const record = await timed(() =>
      admin.post('/api/records/suppliers', { title: 'Acme', data: { contact_email: address } }),
    );
    expect(record.value.status).toBe(400);
    expect(JSON.stringify(record.value.body)).toContain('contact_email: must be an email address');
    expect(record.ms).toBeLessThan(QUICK);
    const settings = await timed(() => admin.put('/api/admin/settings', { backup: { notify: address } }));
    expect(settings.value.status).toBe(400);
    expect(settings.value.body.error).toBe('The addresses for backup failures must be email addresses');
    expect(settings.ms).toBeLessThan(QUICK);
  });

  it('compares version numbers as before, and a long one at once', async () => {
    for (const [a, b, same] of [
      ['1.0', '1', true],
      ['v2.0.0', '2', true],
      ['Version 3', '3.0', true],
      ['1.0.1', '1.0.1.0', true],
      ['.0', '', true],
      ['1.00', '1', false],
      ['1.10', '1.1', false],
      ['1.0x', '1', false],
      ['2.0', '1', false],
    ] as const)
      expect(sameVersion(a, b), `${a} and ${b}`).toBe(same);
    expect((await timed(() => sameVersion(`1${'.0'.repeat(100_000)}x`, '1'))).ms).toBeLessThan(QUICK);
  });

  it('finds the certificates of a file as before, and reads a long file once', async () => {
    const BEGIN = '-----BEGIN CERTIFICATE-----',
      END = '-----END CERTIFICATE-----';
    const before = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;
    for (const s of texts([BEGIN, END, 'MIIB', '\n'], 6))
      expect(pemBlocks(s), JSON.stringify(s)).toEqual(s.match(before) ?? []);
    const many = BEGIN.repeat(40_000);
    expect((await timed(() => pemBlocks(many))).ms).toBeLessThan(QUICK);
    const added = await timed(() => admin.post('/api/admin/certificates', { content: many }));
    expect(added.value.status).toBe(400);
    expect(added.ms).toBeLessThan(QUICK);
    const installed = await timed(() => admin.post('/api/admin/server-certificate', { certificate: many, key: 'x' }));
    expect(installed.value.status).toBe(400);
    expect(installed.ms).toBeLessThan(QUICK);
  });

  it('takes the slashes off the end of an address as before, and off a long one at once', async () => {
    for (const s of texts(['/', 'a', ' '], 8))
      expect(noTrailingSlash(s), JSON.stringify(s)).toBe(s.replace(/\/+$/, ''));
    expect((await timed(() => noTrailingSlash(`https://x${'/'.repeat(200_000)}x`))).ms).toBeLessThan(QUICK);
  });

  it('refuses an address in the settings that is longer than any address', async () => {
    const slashes = `https://x.example${'/'.repeat(200_000)}x`;
    for (const [patch, name] of [
      [{ auth: { oidc: { issuer: slashes } } }, 'single sign-on'],
      [{ integrations: { d3: { baseUrl: slashes } } }, 'd.3'],
      [{ integrations: { topdesk: { baseUrl: slashes } } }, 'TOPdesk'],
      [{ integrations: { tenable: { baseUrl: `https://t.example${'/tio/'.repeat(40_000)}\nx` } } }, 'Tenable'],
      [{ ai: { provider: 'foundry', baseUrl: `https://f.example${'/models/'.repeat(25_000)}\nx` } }, 'AI'],
    ] as const) {
      const r = await timed(() => admin.put('/api/admin/settings', patch));
      expect(r.value.status, name).toBe(400);
      expect(r.value.body.error).toBe(`The ${name} address may have at most 2000 characters`);
      expect(r.ms, name).toBeLessThan(QUICK);
    }
    // An address of ordinary length is saved as before, without the slashes and the API path at its end.
    const ok = await admin.put('/api/admin/settings', {
      integrations: { tenable: { baseUrl: 'https://sc.example.local/rest/' } },
      auth: { oidc: { issuer: 'https://idp.example.com/realms/main//' } },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.settings.integrations.tenable.baseUrl).toBe('https://sc.example.local');
    expect(ok.body.settings.auth.oidc.issuer).toBe('https://idp.example.com/realms/main');
    await admin.put('/api/admin/settings', {
      integrations: { tenable: { baseUrl: 'https://cloud.tenable.com' } },
      auth: { oidc: { issuer: '' } },
    });
  });

  it('refuses a base address of an HTTP connection that is longer than any address', async () => {
    const r = await timed(() =>
      admin.post('/api/admin/http-connections', { name: 'Long', baseUrl: `https://x.example${'/'.repeat(200_000)}x` }),
    );
    expect(r.value.status).toBe(400);
    expect(r.value.body.error).toBe('The address may have at most 2000 characters');
    expect(r.ms).toBeLessThan(QUICK);
    const ok = await admin.post('/api/admin/http-connections', {
      name: 'Short',
      baseUrl: 'https://api.example.com/v1//',
    });
    expect(ok.status).toBe(201);
    expect(ok.body.baseUrl).toBe('https://api.example.com/v1');
    await admin.del(`/api/admin/http-connections/${ok.body.id}`);
  });
});
