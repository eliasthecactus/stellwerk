import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, type Client } from './helpers.js';
import { run } from '../src/db.js';
import { getSettings, resetSettingsCache } from '../src/services/settings.js';

// A stored secret only goes to the address it was entered for. Whoever may change the settings cannot read it by
// sending it to an address of their own.

const MASK = '********';
const SECRET = 'the-stored-secret';

let app: FastifyInstance;
let admin: Client;
/** Everything the new address was sent, as text: request lines, headers and bodies. */
let received = '';
let elsewhere: http.Server;
let mail: net.Server;
let base = '';
let mailPort = 0;

/** Plays every API at once. What it answers does not matter, only what it is sent. */
function listener(req: http.IncomingMessage, res: http.ServerResponse) {
  let body = '';
  req.on('data', (c) => {
    body += c;
  });
  req.on('end', () => {
    received += `${req.method} ${req.url}\n${JSON.stringify(req.headers)}\n${body}\n`;
    const basic = /^Basic (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (basic) received += Buffer.from(basic, 'base64').toString();
    const found = req.url!.endsWith('/.well-known/openid-configuration');
    res.writeHead(found ? 200 : 400, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify(
        found
          ? { issuer: base, authorization_endpoint: `${base}/auth`, token_endpoint: `${base}/token`, jwks_uri: base }
          : {},
      ),
    );
  });
}

/** A mail server that takes any password. */
function mailServer(sock: net.Socket) {
  sock.on('error', () => undefined);
  sock.write('220 mail.example ESMTP\r\n');
  sock.on('data', (d) => {
    const line = d.toString();
    received += line;
    const plain = /^AUTH PLAIN (\S+)/i.exec(line)?.[1];
    if (plain) received += Buffer.from(plain, 'base64').toString();
    if (/^EHLO/i.test(line)) sock.write('250-mail.example\r\n250 AUTH PLAIN\r\n');
    else if (/^AUTH/i.test(line)) sock.write('235 ok\r\n');
    else sock.write('550 no\r\n');
  });
}

beforeAll(async () => {
  ({ app, admin } = await setup());
  elsewhere = http.createServer(listener);
  mail = net.createServer(mailServer);
  await new Promise<void>((ok) => elsewhere.listen(0, '127.0.0.1', ok));
  await new Promise<void>((ok) => mail.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}`;
  mailPort = (mail.address() as AddressInfo).port;
});
beforeEach(() => {
  received = '';
});
afterAll(async () => {
  await app.close();
  await new Promise((ok) => elsewhere.close(ok));
  await new Promise((ok) => mail.close(ok));
});

type Group = Record<string, unknown>;
/** A change of the settings: what `group` holds, at the path of a connection. */
const at = (path: string, group: Group) => path.split('.').reduceRight<unknown>((v, k) => ({ [k]: v }), group) as Group;
const held = (path: string) => path.split('.').reduce<any>((o, k) => o[k], getSettings()) as Record<string, unknown>;
const save = async (path: string, group: Group) => {
  const r = await admin.put('/api/admin/settings', at(path, group));
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r;
};

type Connection = {
  name: string;
  path: string;
  secrets: string[];
  /** The connection as it was set up, without its secrets. */
  stored: Group;
  /** The same address, written in another way. */
  same: Group;
  /** Each of these sends the secret somewhere else. */
  moved: Group[];
  /** Something beside the address. */
  other: Group;
  /** What makes the server use the connection, with the address that listens. */
  use: () => Promise<unknown>;
};

const test = (source: string) => admin.post('/api/admin/settings/test-integration', { source });
const CONNECTIONS: Connection[] = [
  {
    name: 'single sign-on',
    path: 'auth.oidc',
    secrets: ['clientSecret'],
    stored: { enabled: true, issuer: 'https://idp.example.com/realms/main', clientId: 'stellwerk' },
    same: { issuer: ' https://idp.example.com/realms/main/ ' },
    moved: [{ issuer: 'https://idp.example.com/realms/other' }, { issuer: '' }],
    other: { clientId: 'another-client' },
    use: async () => {
      await save('auth.oidc', { issuer: base });
      const start = await app.inject({ method: 'GET', url: '/api/auth/oidc/login' });
      const { name, value } = start.cookies[0];
      const state = new URL(String(start.headers.location)).searchParams.get('state');
      await app.inject({
        method: 'GET',
        url: `/api/auth/oidc/callback?code=x&state=${state}`,
        headers: { cookie: `${name}=${encodeURIComponent(value)}` },
      });
    },
  },
  {
    name: 'SMTP',
    path: 'mail.smtp',
    secrets: ['password'],
    stored: { host: 'smtp.example.com', port: 587, user: 'isms', security: 'none' },
    same: { host: ' smtp.example.com ' },
    moved: [{ host: 'smtp.example.org' }, { port: 2525 }, { host: '' }],
    other: { user: 'another-user' },
    use: async () => {
      await admin.put('/api/admin/settings', { mail: { transport: 'smtp', from: 'isms@test.example' } });
      await save('mail.smtp', { host: '127.0.0.1', port: mailPort });
      await admin.post('/api/admin/settings/test-mail', { to: 'probe@test.example' });
    },
  },
  {
    name: 'AI',
    path: 'ai',
    secrets: ['apiKey'],
    stored: { provider: 'litellm', baseUrl: 'https://llm.example.com/v1', model: 'm' },
    same: { baseUrl: 'https://llm.example.com/v1/ ' },
    // The provider decides where the key goes too. Switched off and on again, it could be any other one.
    moved: [{ baseUrl: 'https://llm.example.org/v1' }, { baseUrl: '' }, { provider: 'openai' }, { provider: 'none' }],
    other: { model: 'another-model' },
    use: async () => {
      await save('ai', { baseUrl: base });
      await admin.post('/api/admin/settings/test-ai', {});
    },
  },
  {
    name: 'Foundry',
    path: 'ai',
    secrets: ['apiKey'],
    stored: { provider: 'foundry', baseUrl: 'https://isms.services.ai.example.com', model: 'claude' },
    same: { baseUrl: 'https://isms.services.ai.example.com/api/projects/one' },
    moved: [{ baseUrl: 'https://other.services.ai.example.com' }, { provider: 'litellm' }],
    other: { foundryApi: 'openai' },
    use: async () => {
      await save('ai', { baseUrl: base });
      await admin.post('/api/admin/settings/test-ai', {});
    },
  },
  {
    name: 'd.3',
    path: 'integrations.d3',
    secrets: ['apiKey'],
    stored: { enabled: true, baseUrl: 'https://tenant.d-velop.example' },
    same: { baseUrl: 'https://tenant.d-velop.example//' },
    moved: [{ baseUrl: 'https://other.d-velop.example' }, { baseUrl: '' }],
    other: { repositoryId: 'another-repository' },
    use: async () => {
      await save('integrations.d3', { baseUrl: base });
      await test('d3');
    },
  },
  {
    name: 'TOPdesk',
    path: 'integrations.topdesk',
    secrets: ['password'],
    stored: { enabled: true, baseUrl: 'https://company.topdesk.example', username: 'api' },
    same: { baseUrl: 'https://company.topdesk.example/tas/api/' },
    moved: [{ baseUrl: 'http://company.topdesk.example' }, { baseUrl: '' }],
    other: { username: 'another-operator' },
    use: async () => {
      await save('integrations.topdesk', { baseUrl: base });
      await test('topdesk');
    },
  },
  {
    name: 'Tenable',
    path: 'integrations.tenable',
    secrets: ['accessKey', 'secretKey'],
    stored: { enabled: true, product: 'sc', baseUrl: 'https://sc.example.com' },
    same: { baseUrl: 'https://sc.example.com/rest/' },
    moved: [{ baseUrl: 'https://sc.example.org' }, { product: 'vm' }],
    other: { enabled: false },
    use: async () => {
      await save('integrations.tenable', { baseUrl: base });
      await test('tenable');
    },
  },
];

describe.each(CONNECTIONS)('the secret of $name', ({ path, secrets, stored, same, moved, other, use }) => {
  const all = (v: unknown) => Object.fromEntries(secrets.map((k) => [k, v]));
  beforeEach(() => save(path, { ...stored, ...all(SECRET) }));

  it('stays while the address stays', async () => {
    for (const change of [same, other]) {
      await save(path, change);
      expect(held(path), JSON.stringify(change)).toMatchObject(all(SECRET));
      await save(path, { ...stored, ...all(MASK) });
      expect(held(path), JSON.stringify(change)).toMatchObject(all(SECRET));
    }
  });

  it('is removed when the address changes and no new one comes with it', async () => {
    for (const change of moved)
      // Left out, as the mask, or as something that is no text and therefore not taken.
      for (const sent of [{}, all(MASK), all(null), all(1)]) {
        const what = JSON.stringify({ ...change, ...sent });
        await save(path, { ...stored, ...all(SECRET) });
        const r = await save(path, { ...change, ...sent });
        expect(held(path), what).toMatchObject(all(''));
        // The answer says so, and going back to the old address does not bring it back.
        expect(
          path.split('.').reduce((o, k) => o[k], r.body.settings),
          what,
        ).toMatchObject(all(''));
        await save(path, { ...stored, ...all(MASK) });
        expect(held(path), what).toMatchObject(all(''));
      }
  });

  it('is taken when a new one comes with the new address', async () => {
    for (const change of moved) {
      await save(path, { ...stored, ...all(SECRET) });
      await save(path, { ...change, ...all('a-new-secret') });
      expect(held(path), JSON.stringify(change)).toMatchObject(all('a-new-secret'));
    }
  });

  it('does not reach a new address', async () => {
    await use();
    expect(received).not.toContain(SECRET);
  });
});

it('keeps a secret whose address was stored before it was tidied', async () => {
  await save('mail.smtp', { host: 'smtp.example.com', port: 587, password: SECRET });
  const row = { smtp: { ...getSettings().mail.smtp, host: 'smtp.example.com ' } };
  run("UPDATE settings SET value = ? WHERE key = 'mail'", JSON.stringify(row));
  resetSettingsCache();
  await admin.put('/api/admin/settings', { general: { orgName: 'Example' } });
  expect(getSettings().mail.smtp).toMatchObject({ host: 'smtp.example.com', password: SECRET });
});

describe('the secret of an HTTP connection', () => {
  const ADDRESS = 'https://api.example.com/v1';
  const KINDS = [
    { authType: 'bearer', secret: 'token', more: {} },
    { authType: 'basic', secret: 'password', more: { username: 'isms' } },
    { authType: 'header', secret: 'headerValue', more: { headerName: 'X-API-Key' } },
  ];
  let n = 0;
  const create = async (kind: (typeof KINDS)[number]) => {
    const r = await admin.post('/api/admin/http-connections', {
      name: `${kind.authType} ${++n}`,
      baseUrl: ADDRESS,
      authType: kind.authType,
      ...kind.more,
      [kind.secret]: SECRET,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  };
  const change = (id: string, body: Group) => admin.put(`/api/admin/http-connections/${id}`, body);
  const stored = async (id: string) =>
    (await admin.get('/api/admin/http-connections')).body.find((c: { id: string }) => c.id === id);

  it.each(KINDS)('stays while the address stays ($authType)', async (kind) => {
    const id = await create(kind);
    expect((await change(id, { baseUrl: ` ${ADDRESS}/ `, [kind.secret]: '' })).body.hasSecret).toBe(true);
    expect((await change(id, { headers: [] })).body.hasSecret).toBe(true);
  });

  it.each(KINDS)('does not reach a new address ($authType)', async (kind) => {
    for (const sent of [{}, { [kind.secret]: '' }, { [kind.secret]: null }]) {
      const id = await create(kind);
      const r = await change(id, { baseUrl: base, ...sent });
      if ((await stored(id)).baseUrl === base) {
        await admin.post('/api/http/test', { request: { method: 'GET', connection: id, url: '/items' } });
        expect(received).toContain('GET /items');
        expect(received).not.toContain(SECRET);
      }
      if (kind.authType === 'bearer') {
        // Without a token there is nothing left to sign in with, so the change is refused and the old address stays.
        expect(r.status).toBe(400);
        expect(r.body.error).toBe('The address has changed. Enter the token again');
        expect(await stored(id)).toMatchObject({ baseUrl: ADDRESS, hasSecret: true });
      } else {
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        expect(r.body).toMatchObject({ baseUrl: base, hasSecret: false });
      }
    }
  });

  it.each(KINDS)('is taken when a new one comes with the new address ($authType)', async (kind) => {
    const id = await create(kind);
    const r = await change(id, { baseUrl: base, [kind.secret]: 'a-new-secret' });
    expect(r.body).toMatchObject({ baseUrl: base, hasSecret: true });
    await admin.post('/api/http/test', { request: { method: 'GET', connection: id, url: '/items' } });
    expect(received).toContain('a-new-secret');
  });
});
