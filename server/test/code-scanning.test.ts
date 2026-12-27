/**
 * What the triage of the code-scanning alerts found to be real. Each test here failed before its fix.
 *
 * The patterns under "long input" took a time that grows with the square of the input: three to four seconds for
 * 100 kB, and a request body may have 2 MB. While a pattern runs, the server answers nobody.
 */
import dns from 'node:dns';
import dnsPromises from 'node:dns/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, setup, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { isEmail, noTrailingSlash } from '../src/http.js';
import { pemBlocks } from '../src/services/certificates.js';
import { sameVersion } from '../src/services/documents.js';
import { evaluateFormula } from '../src/services/kpis.js';
import { checkHost, send, type RequestSpec } from '../src/services/requests.js';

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

describe('requests to addresses that people enter', () => {
  const get = (url: string): RequestSpec => ({ method: 'GET', url, headers: [], bodyType: 'none' });

  it('checks the address the connection is made to, not only the one the name had a moment before', async () => {
    // The name is looked up twice: once for the check, once to connect. Here it answers differently the second time.
    const lookup = dns.lookup;
    const first = vi.spyOn(dnsPromises, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as never);
    const second = vi.spyOn(dns, 'lookup').mockImplementation(((host: string, options: any, callback: any) => {
      if (host !== 'changing.test') return (lookup as any)(host, options, callback);
      const done = typeof options === 'function' ? options : callback;
      const metadata = { address: '169.254.169.254', family: 4 };
      process.nextTick(() => (options?.all ? done(null, [metadata]) : done(null, metadata.address, metadata.family)));
    }) as never);
    try {
      await expect(send(get('http://changing.test:8080/latest/meta-data'))).rejects.toThrow(
        'changing.test is a link-local or metadata address and cannot be called',
      );
      expect(first).toHaveBeenCalled();
      expect(second).toHaveBeenCalled();
    } finally {
      first.mockRestore();
      second.mockRestore();
    }
  }, 30_000);

  it('refuses the metadata addresses of Google Cloud over IPv6 and the platform address of Azure', async () => {
    for (const url of ['http://[fd20:ce::254]/computeMetadata/v1/', 'http://168.63.129.16/machine'])
      await expect(checkHost(new URL(url)), url).rejects.toThrow(/link-local or metadata/);
    await expect(checkHost(new URL('http://[fd20:ce::1]/'))).resolves.toBeUndefined();
    await expect(checkHost(new URL('http://10.0.0.5/'))).resolves.toBeUndefined();
  });

  it('sends and reads a request as before', async () => {
    const seen: { method: string; url: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
    const api = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        seen.push({ method: req.method!, url: req.url!, headers: req.headers, body });
        if (req.url === '/packed') {
          res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' });
          return res.end(zlib.gzipSync(JSON.stringify({ packed: true })));
        }
        if (req.url === '/moved') {
          res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' });
          return res.end();
        }
        if (req.url === '/large') {
          res.writeHead(200, { 'content-type': 'text/plain' });
          return res.end(Buffer.alloc(11 * 1024 * 1024, 'x'));
        }
        res.writeHead(201, { 'content-type': 'application/json', 'set-cookie': 'a=b', 'x-request': '7' });
        res.end(JSON.stringify({ got: body }));
      });
    });
    await new Promise<void>((ok) => api.listen(0, '127.0.0.1', ok));
    const base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    try {
      const posted = await send({
        method: 'POST',
        url: `${base}/tickets?x=1`,
        headers: [{ name: 'X-Trace', value: 'abc' }],
        bodyType: 'json',
        body: '{"title":"ä"}',
      });
      expect(posted).toMatchObject({
        status: 201,
        ok: true,
        contentType: 'application/json',
        url: `${base}/tickets?x=1`,
      });
      expect(posted.json).toEqual({ got: '{"title":"ä"}' });
      expect(posted.headers['x-request']).toBe('7');
      expect(posted.headers['set-cookie']).toBeUndefined();
      expect(seen[0]).toMatchObject({ method: 'POST', url: '/tickets?x=1', body: '{"title":"ä"}' });
      expect(seen[0].headers).toMatchObject({
        'user-agent': 'Stellwerk',
        'content-type': 'application/json',
        'content-length': '14',
        'x-trace': 'abc',
        'accept-encoding': 'gzip, deflate',
      });
      expect(seen[0].headers['transfer-encoding']).toBeUndefined();

      expect((await send(get(`${base}/packed`))).json).toEqual({ packed: true });
      await expect(send(get(`${base}/moved`))).rejects.toThrow(
        /answered with a redirect \(302\) to http:\/\/169\.254\.169\.254\/latest\/meta-data\. Use the final address\./,
      );
      await expect(send(get(`${base}/large`))).rejects.toThrow(/is larger than 10 MB/);
      await expect(send(get(`http://user:secret@127.0.0.1:${(api.address() as AddressInfo).port}/`))).rejects.toThrow();
      expect(seen.some((r) => r.headers.authorization)).toBe(false);
    } finally {
      api.closeAllConnections();
      await new Promise((ok) => api.close(ok));
    }
    // A port nothing listens on, and that no connection was kept open to.
    const idle = http.createServer();
    await new Promise<void>((ok) => idle.listen(0, '127.0.0.1', ok));
    const free = (idle.address() as AddressInfo).port;
    await new Promise((ok) => idle.close(ok));
    await expect(send(get(`http://127.0.0.1:${free}/`))).rejects.toThrow(
      `127.0.0.1:${free} could not be reached (ECONNREFUSED)`,
    );
  });

  it('delivers a webhook step as before, and names the reason when it cannot', async () => {
    const seen: { type?: string; body: any }[] = [];
    const hook = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        seen.push({ type: req.headers['content-type'], body: JSON.parse(body) });
        res.writeHead(req.url === '/broken' ? 500 : 200, { 'content-type': 'text/plain' });
        res.end('read by nobody');
      });
    });
    await new Promise<void>((ok) => hook.listen(0, '127.0.0.1', ok));
    const base = `http://127.0.0.1:${(hook.address() as AddressInfo).port}`;
    const run = async (url: string) => {
      const wf = await admin.post('/api/workflows', {
        name: `Webhook to ${url}`,
        definition: { trigger: { type: 'manual' }, steps: [{ type: 'webhook', url }] },
      });
      return (await admin.post(`/api/workflows/${wf.body.id}/run`, {})).body;
    };
    try {
      const delivered = await run(`${base}/hook`);
      expect(delivered.log[0].note).toBe('Webhook delivered (200)');
      expect(delivered.status).not.toBe('failed');
      expect(seen[0].type).toBe('application/json');
      expect(seen[0].body).toMatchObject({ event: 'manual' });
      const broken = await run(`${base}/broken`);
      expect(broken.status).toBe('failed');
      expect(broken.log[0].note).toBe('Webhook answered with status 500');
    } finally {
      hook.closeAllConnections();
      await new Promise((ok) => hook.close(ok));
    }
    const gone = await run('http://127.0.0.1:25/hook');
    expect(gone.status).toBe('failed');
    expect(gone.log[0].note).toBe('Port 25 is not for HTTP and cannot be called');
  });

  it('still refuses the ports of other protocols, and says so', async () => {
    await expect(send(get('http://127.0.0.1:25/'))).rejects.toThrow('Port 25 is not for HTTP and cannot be called');
    await expect(send(get('http://127.0.0.1:6667/'))).rejects.toThrow('Port 6667 is not for HTTP and cannot be called');
  });
});

describe('names that every object has', () => {
  // A table of names written as an object also answers to "constructor", "toString" and the like.
  const INHERITED = ['constructor', 'tostring', 'valueof', 'hasownproperty', '__proto__'];

  it('knows no function and no measure of a formula by such a name', () => {
    expect(() => evaluateFormula('constructor(1)', { a: 1 })).toThrow(
      'The formula uses an unknown function "constructor"',
    );
    expect(() => evaluateFormula('a + constructor', { a: 1 })).toThrow(
      'The formula uses "constructor", which is not a measure',
    );
    expect(() => evaluateFormula('a + valueof', { a: 1 })).toThrow(
      'The formula uses "valueof", which is not a measure',
    );
    // A measure may still be called that, and the functions are the ones there were.
    expect(evaluateFormula('constructor * 2', { constructor: 4 })).toBe(8);
    expect(evaluateFormula('max(a, 2) + a', { a: 1 })).toBe(3);
  });

  it('refuses such a formula when a KPI is tried out', async () => {
    const tryOut = (formula: string) =>
      admin.post('/api/kpis/test', {
        definition: { type: 'computed', formula, measures: [{ name: 'a', source: 'records', module: 'risks' }] },
      });
    const fn = await tryOut('constructor(a)');
    expect(fn.status).toBe(400);
    expect(fn.body.error).toBe('The formula uses an unknown function "constructor"');
    const name = await tryOut('a + constructor');
    expect(name.status).toBe(400);
    expect(name.body.error).toBe('The formula uses "constructor", which is not a measure');
    expect((await tryOut('a + 1')).status).toBe(200);
  });

  it('says that a SCIM filter by such a name is not supported', async () => {
    await admin.put('/api/admin/settings', { scim: { enabled: true } });
    const token = (await admin.post('/api/admin/scim-tokens', { name: 'Directory' })).body.token;
    const scim = client(app, { authorization: `Bearer ${token}` });
    for (const name of INHERITED) {
      for (const list of ['Users', 'Groups']) {
        const res = await scim.get(`/scim/v2/${list}?filter=` + encodeURIComponent(`${name} eq "x"`));
        expect(res.status, `${list} ${name}`).toBe(400);
        expect(res.body.detail).toBe(`Filtering by ${name} is not supported`);
      }
    }
    expect((await scim.get('/scim/v2/Users?filter=' + encodeURIComponent('userName eq "x"'))).status).toBe(200);
  });
});
