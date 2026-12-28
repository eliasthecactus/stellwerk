import dnsPromises from 'node:dns/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, type Client } from './helpers.js';
import { chatWithTools } from '../src/services/ai.js';
import { downloadD3 } from '../src/services/integrations.js';

// The connections of the settings call the addresses an administrator enters, but never a link-local or metadata
// address, and they do not follow a redirect, which could lead to one and would take the request along.

let app: FastifyInstance;
let admin: Client;
/** The system the settings name. What it answers is set by each test. */
let system: http.Server;
let base = '';
let answer: (req: http.IncomingMessage, res: http.ServerResponse) => void;
/** Where a redirect leads. Nothing may arrive there. */
let elsewhere: http.Server;
let away = '';
let arrived: string[] = [];
/** The hosts `fetch` was asked for. Those that must not be called are not called by the tests either. */
let called: string[] = [];
const FORBIDDEN = /^(169\.254\.|\[fd00:ec2:|metadata\.test)/;

const json = (res: http.ServerResponse, body: unknown) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
const redirect = (_req: http.IncomingMessage, res: http.ServerResponse) => {
  res.writeHead(307, { location: `${away}/taken?token=secret` });
  res.end();
};

beforeAll(async () => {
  ({ app, admin } = await setup());
  system = http.createServer((req, res) => answer(req, res));
  elsewhere = http.createServer((req, res) => {
    arrived.push(String(req.url));
    json(res, {});
  });
  for (const s of [system, elsewhere]) await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(system.address() as AddressInfo).port}`;
  away = `http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}`;
});
beforeEach(() => {
  arrived = [];
  called = [];
  answer = redirect;
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const { host } = new URL(input instanceof Request ? input.url : input);
    called.push(host);
    if (FORBIDDEN.test(host)) throw new TypeError('fetch failed');
    return real(input, init);
  });
  const lookup = dnsPromises.lookup;
  vi.spyOn(dnsPromises, 'lookup').mockImplementation((async (host: string, options: any) => {
    if (host === 'metadata.test') return [{ address: '169.254.169.254', family: 4 }];
    if (host === 'unknown.test') throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
    return lookup(host, options);
  }) as never);
});
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await app.close();
  for (const s of [system, elsewhere]) await new Promise((ok) => s.close(ok));
});

const save = async (settings: unknown) => {
  const r = await admin.put('/api/admin/settings', settings);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};
const said = (r: { status: number; body: any }) => `${r.status} ${r.body.error ?? r.body.message ?? ''}`;
const failure = (p: Promise<unknown>) =>
  p.then(
    () => 'no error',
    (err) => `${err.status} ${err.message}`,
  );
const tested = async (source: string) => said(await admin.post('/api/admin/settings/test-integration', { source }));
const ai = (provider: string, model = 'm') => ({
  set: (baseUrl: string) => ({ ai: { provider, model, baseUrl, apiKey: 'k' } }),
  use: async () => said(await admin.post('/api/admin/settings/test-ai')),
});
const chat = () => failure(chatWithTools('s', [{ role: 'user', text: 'q' }], []));

const CONNECTIONS: Record<string, { set: (address: string) => unknown; use: () => Promise<string> }> = {
  'd.3': {
    set: (baseUrl) => ({ integrations: { d3: { enabled: true, baseUrl, apiKey: 'k', repositoryId: 'r' } } }),
    use: async () => said(await admin.get('/api/integrations/d3/search?kind=document&q=policy')),
  },
  TOPdesk: {
    set: (baseUrl) => ({ integrations: { topdesk: { enabled: true, baseUrl, username: 'u', password: 'p' } } }),
    use: () => tested('topdesk'),
  },
  Tenable: {
    set: (baseUrl) => ({ integrations: { tenable: { enabled: true, baseUrl, accessKey: 'a', secretKey: 's' } } }),
    use: () => tested('tenable'),
  },
  'AI, OpenAI-compatible': ai('litellm'),
  'AI, Anthropic': ai('anthropic'),
  'AI, Foundry': ai('foundry'),
  'AI, Claude in Foundry': ai('foundry', 'claude'),
  'AI chat, OpenAI-compatible': { ...ai('litellm'), use: chat },
  'AI chat, Anthropic': { ...ai('anthropic'), use: chat },
  'AI chat, Claude in Foundry': { ...ai('foundry', 'claude'), use: chat },
};

describe.each(Object.entries(CONNECTIONS))('%s', (_name, { set, use }) => {
  it.each(['http://169.254.169.254', 'http://[fd00:ec2::254]', 'http://metadata.test'])(
    'does not call %s',
    async (address) => {
      await save(set(address));
      expect(await use()).toBe(
        `400 ${new URL(address).hostname.replace(/^\[|\]$/g, '')} is a link-local or metadata address and cannot be called`,
      );
      expect(called).toEqual([]);
    },
  );

  it('does not follow a redirect, and says where it leads without what follows the path', async () => {
    await save(set(base));
    expect(await use()).toBe(
      `502 ${new URL(base).host} answered with a redirect (307) to ${away}/taken. Use the final address.`,
    );
    expect(arrived).toEqual([]);
  });

  it('says of a name that leads nowhere what it said before', async () => {
    await save(set('http://unknown.test'));
    expect(await use()).toMatch(/^502 .+ could not be reached$/);
  });
});

it('does not follow a redirect for the file of a d.3 document', async () => {
  await save(CONNECTIONS['d.3'].set(base));
  answer = (req, res) => (req.url!.includes('/blob') ? redirect(req, res) : json(res, document));
  const document = { id: 'd', _links: { mainblobcontent: { href: '/blob' } } };
  expect(await failure(downloadD3('d'))).toMatch(/^502 .+ answered with a redirect \(307\)/);
  expect(arrived).toEqual([]);
});

describe('single sign-on', () => {
  let n = 0;
  /** What was found out about an issuer is kept for an hour, so each test has one of its own. */
  const issuer = async (address: string) => {
    const it = `${address}/${++n}`;
    await save({ auth: { oidc: { enabled: true, issuer: it, clientId: 'c', clientSecret: 's' } } });
    return it;
  };
  const start = () => app.inject({ method: 'GET', url: '/api/auth/oidc/login' });
  /** Signs in at a provider whose discovery document names these addresses, and gives the message at the end. */
  const signIn = async (doc: { token_endpoint: string; jwks_uri: string }) => {
    const it = await issuer(base);
    const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const id_token = `${part({ alg: 'RS256', kid: 'k' })}.${part({ iss: it, aud: 'c' })}.${part('signature')}`;
    answer = (req, res) => {
      if (req.url!.endsWith('/.well-known/openid-configuration'))
        return json(res, { issuer: it, authorization_endpoint: `${base}/auth`, ...doc });
      return req.url === '/token' ? json(res, { id_token }) : redirect(req, res);
    };
    const begun = await start();
    const { name, value } = begun.cookies[0];
    const state = new URL(String(begun.headers.location)).searchParams.get('state');
    const end = await app.inject({
      method: 'GET',
      url: `/api/auth/oidc/callback?code=c&state=${state}`,
      cookies: { [name]: value },
    });
    return new URL(String(end.headers.location), base).searchParams.get('error');
  };
  const REFUSED = '169.254.169.254 is a link-local or metadata address and cannot be called';

  it.each(['http://169.254.169.254', 'http://metadata.test'])('does not call %s', async (address) => {
    await issuer(address);
    expect((await start()).headers.location).toMatch(/^\/login\?error=Single%20sign-on%20is%20not%20reachable/);
    expect(called).toEqual([]);
  });

  it('does not follow a redirect to the discovery document', async () => {
    await issuer(base);
    expect((await start()).headers.location).toMatch(/^\/login\?error=Single%20sign-on%20is%20not%20reachable/);
    expect(arrived).toEqual([]);
  });

  it('does not call a metadata address the provider names for the tokens or the keys', async () => {
    const metadata = 'http://169.254.169.254/latest';
    expect(await signIn({ token_endpoint: metadata, jwks_uri: `${base}/keys` })).toBe(REFUSED);
    expect(await signIn({ token_endpoint: `${base}/token`, jwks_uri: metadata })).toBe(REFUSED);
    expect(called.filter((h) => FORBIDDEN.test(h))).toEqual([]);
  });

  it('does not follow a redirect for the tokens or the keys', async () => {
    const follow = /answered with a redirect \(307\)/;
    expect(await signIn({ token_endpoint: `${base}/moved`, jwks_uri: `${base}/keys` })).toMatch(follow);
    expect(await signIn({ token_endpoint: `${base}/token`, jwks_uri: `${base}/moved` })).toMatch(follow);
    expect(arrived).toEqual([]);
  });
});
