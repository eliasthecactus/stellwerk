import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, type Client } from './helpers.js';
import tls from 'node:tls';
import { processOutbox, setTestSender, type Mail } from '../src/services/mail.js';
import { send } from '../src/services/requests.js';

let app: FastifyInstance;
let admin: Client;
let server: https.Server;
let url = '';
let dir = '';
/** How often the server was connected to. */
let connections = 0;
const pem = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');

/** A private CA and a server certificate it signed, made with openssl. */
function makePki() {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stellwerk-pki-'));
  const ssl = (...args: string[]) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
  ssl(
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    'ca.key',
    '-out',
    'ca.pem',
    '-days',
    '30',
    '-subj',
    '/CN=Stellwerk Test Root CA',
  );
  ssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'srv.key', '-out', 'srv.csr', '-subj', '/CN=localhost');
  fs.writeFileSync(path.join(dir, 'ext'), 'subjectAltName=DNS:localhost,IP:127.0.0.1\n');
  ssl(
    'x509',
    '-req',
    '-in',
    'srv.csr',
    '-CA',
    'ca.pem',
    '-CAkey',
    'ca.key',
    '-CAcreateserial',
    '-out',
    'srv.pem',
    '-days',
    '30',
    '-extfile',
    'ext',
  );
}

beforeAll(async () => {
  ({ app, admin } = await setup());
  makePki();
  server = https.createServer({ key: pem('srv.key'), cert: pem('srv.pem') }, (req, res) => {
    if (!req.url!.startsWith('/kept')) res.setHeader('connection', 'close');
    setTimeout(() => res.end('hello'), req.url === '/kept/slow' ? 300 : 0);
  });
  server.on('secureConnection', () => connections++);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  url = `https://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.close();
  await app.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const reach = async () => {
  try {
    return await (await fetch(url)).text();
  } catch (e: any) {
    return `fail ${e.cause?.code ?? e.message}`;
  }
};

/** The same through a request of a KPI or a workflow step, which makes its own connections. */
const request = async (path = '') => {
  try {
    return (await send({ method: 'GET', url: url + path, headers: [], bodyType: 'none' })).text;
  } catch (e: any) {
    return `fail ${e.message}`;
  }
};

describe('trusted certificates', () => {
  it('accepts an internal CA for every outgoing connection once it is uploaded', async () => {
    expect(await reach()).toMatch(/^fail/);
    expect(await request()).toMatch(/^fail localhost:\d+ could not be reached \(UNABLE_TO_VERIFY_LEAF_SIGNATURE\)/);
    const before = (await admin.post('/api/admin/certificates/check', { target: url })).body;
    expect(before.trusted).toBe(false);
    expect(before.chain[0].subject).toContain('CN=localhost');

    expect((await admin.post('/api/admin/certificates', { content: pem('srv.key') })).status).toBe(400);
    expect((await admin.post('/api/admin/certificates', { content: 'nonsense' })).status).toBe(400);

    const added = await admin.post('/api/admin/certificates', { content: pem('ca.pem') });
    expect(added.status).toBe(201);
    expect(added.body.added[0]).toMatchObject({
      name: 'Stellwerk Test Root CA',
      ca: true,
      selfSigned: true,
      expired: false,
    });
    expect((await admin.post('/api/admin/certificates', { content: pem('ca.pem') })).body.added).toEqual([]);

    expect(await reach()).toBe('hello');
    expect(await request()).toBe('hello');
    expect((await admin.post('/api/admin/certificates/check', { target: url })).body.trusted).toBe(true);

    // DER works as well, sent as base64.
    const der = Buffer.from(pem('ca.pem').replace(/-----[^-]+-----|\s/g, ''), 'base64').toString('base64');
    expect((await admin.post('/api/admin/certificates', { content: der })).body.added).toEqual([]);

    const list = (await admin.get('/api/admin/certificates')).body;
    expect(list).toHaveLength(1);
    expect((await admin.del(`/api/admin/certificates/${list[0].id}`)).status).toBe(200);
    expect(await reach()).toMatch(/^fail/);
    expect(await request()).toMatch(/^fail/);

    const log = (await admin.get('/api/admin/audit')).body;
    expect(JSON.stringify(log)).toContain('certificate.added');
  });

  it('stops trusting a removed CA on connections that are still open', async () => {
    const { id } = (await admin.post('/api/admin/certificates', { content: pem('ca.pem') })).body.added[0];
    connections = 0;
    expect(await request('/kept')).toBe('hello');
    expect(await request('/kept')).toBe('hello');
    // The second one went over the connection of the first: that is what must not outlive the certificate.
    expect(connections).toBe(1);
    // What is under way when the certificate is removed still gets its answer.
    const underWay = request('/kept/slow');
    await new Promise((ok) => setTimeout(ok, 100));
    expect((await admin.del(`/api/admin/certificates/${id}`)).status).toBe(200);
    expect(await request('/kept')).toMatch(/^fail localhost:\d+ could not be reached/);
    expect(await underWay).toBe('hello');
    // Its connection is free again now, and is not used either.
    expect(await request('/kept')).toMatch(/^fail localhost:\d+ could not be reached/);
  });

  it('is for administrators only', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/admin/certificates' });
    expect(res.statusCode).toBe(401);
  });
});

describe('branding', () => {
  const png =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  it('uses the own product name and the dark logo, and puts the logo into mails', async () => {
    const s = (await admin.get('/api/admin/settings')).body.settings;
    s.branding = { ...s.branding, name: '  Muster ISMS  ', logo: png, logoDark: png, mailLogo: png };
    expect((await admin.put('/api/admin/settings', s)).status).toBe(200);

    const cfg = (await app.inject({ method: 'GET', url: '/api/auth/config' })).json();
    expect(cfg.branding).toEqual({ name: 'Muster ISMS', accent: '', logo: png, logoDark: png });
    expect((await admin.get('/api/openapi.json')).body.info.title).toBe('Muster ISMS ISMS API');

    const sent: Mail[] = [];
    setTestSender(async (m) => {
      sent.push(m);
    });
    await admin.post('/api/admin/settings/test-mail', { to: 'someone@test.example' });
    expect(sent[0].subject).toBe('Test mail from Muster ISMS');
    expect(sent[0].html).toContain('src="cid:brand-logo"');
    await processOutbox();
    setTestSender(null);

    s.branding.logoDark = 'data:text/html;base64,PGgxPg==';
    expect((await admin.put('/api/admin/settings', s)).status).toBe(400);
    s.branding = { ...s.branding, name: 'x'.repeat(41), logoDark: '' };
    expect((await admin.put('/api/admin/settings', s)).status).toBe(400);
    s.branding = { ...s.branding, name: '', logo: '', mailLogo: png };
    await admin.put('/api/admin/settings', s);
    const after = (await admin.get('/api/admin/settings')).body.settings.branding;
    expect(after.mailLogo).toBe('');
  });
});

/** What the running server answers with right now. */
async function liveCertificate(port: number): Promise<string> {
  return new Promise((ok, fail) => {
    const s = tls.connect({ host: '127.0.0.1', port, rejectUnauthorized: false, servername: 'isms.test' }, () => {
      const c = s.getPeerCertificate();
      s.end();
      ok(c.subject.CN as string);
    });
    s.on('error', fail);
  });
}

describe('server certificate', () => {
  it('starts with a self-signed certificate, takes a CA-signed one from a CSR and a pair with key, without a restart', async () => {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as AddressInfo).port;

    const start = (await admin.get('/api/admin/server-certificate')).body;
    expect(start.source).toBe('self-signed');
    expect(start.certificate.altNames).toEqual(expect.arrayContaining(['isms.test', 'localhost', '127.0.0.1']));
    expect(start.certificate.daysLeft).toBeGreaterThan(300);
    expect(await liveCertificate(port)).toBe('isms.test');

    expect((await admin.post('/api/admin/server-certificate/csr', { commonName: 'bad name!' })).status).toBe(400);
    const req = (
      await admin.post('/api/admin/server-certificate/csr', {
        commonName: 'ISMS.example.ch',
        altNames: 'isms, 10.0.0.15',
        organization: 'Muster AG',
        country: 'ch',
      })
    ).body;
    expect(req.pending.subject).toBe('CN=isms.example.ch, O=Muster AG, C=CH');
    expect(req.pending.altNames).toEqual(['isms.example.ch', 'isms', '10.0.0.15']);
    expect(req.pending.csr).toContain('BEGIN CERTIFICATE REQUEST');

    // The CA signs the request.
    fs.writeFileSync(path.join(dir, 'req.csr'), req.pending.csr);
    fs.writeFileSync(path.join(dir, 'san'), 'subjectAltName=DNS:isms.example.ch,DNS:isms,IP:10.0.0.15\n');
    execFileSync(
      'openssl',
      [
        'x509',
        '-req',
        '-in',
        'req.csr',
        '-CA',
        'ca.pem',
        '-CAkey',
        'ca.key',
        '-CAcreateserial',
        '-out',
        'signed.pem',
        '-days',
        '90',
        '-extfile',
        'san',
      ],
      { cwd: dir, stdio: 'pipe' },
    );

    expect((await admin.post('/api/admin/server-certificate', { certificate: pem('srv.pem') })).status).toBe(400);
    const done = await admin.post('/api/admin/server-certificate', { certificate: pem('ca.pem') + pem('signed.pem') });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({
      source: 'uploaded',
      pending: null,
      certificate: { subject: 'CN=isms.example.ch, O=Muster AG, C=CH', chainLength: 2 },
    });
    expect(await liveCertificate(port)).toBe('isms.example.ch');

    // A certificate with its own key, for example a wildcard certificate.
    expect(
      (await admin.post('/api/admin/server-certificate', { certificate: pem('srv.pem'), key: pem('ca.key') })).status,
    ).toBe(400);
    expect(
      (await admin.post('/api/admin/server-certificate', { certificate: pem('srv.pem'), key: pem('srv.key') })).body
        .certificate.subject,
    ).toBe('CN=localhost');
    expect(await liveCertificate(port)).toBe('localhost');

    const back = (await admin.post('/api/admin/server-certificate/self-signed', {})).body;
    expect(back.source).toBe('self-signed');
    expect(await liveCertificate(port)).toBe('isms.test');
    expect(JSON.stringify((await admin.get('/api/admin/audit')).body)).toContain('server-certificate.installed');
  });
});
