import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { settle } from '../src/services/events.js';

export type Client = {
  get: (url: string) => Promise<{ status: number; body: any; headers: Record<string, any> }>;
  post: (url: string, body?: unknown) => Promise<{ status: number; body: any; headers: Record<string, any> }>;
  put: (url: string, body?: unknown) => Promise<{ status: number; body: any; headers: Record<string, any> }>;
  patch: (url: string, body?: unknown) => Promise<{ status: number; body: any; headers: Record<string, any> }>;
  del: (url: string) => Promise<{ status: number; body: any; headers: Record<string, any> }>;
  /** A download as it comes: the bytes, not parsed. */
  raw: (url: string) => Promise<{ status: number; bytes: Buffer; headers: Record<string, any> }>;
};

export function client(app: FastifyInstance, headers: Record<string, string> = {}): Client {
  const call = async (method: string, url: string, payload?: unknown) => {
    const res = await app.inject({
      method: method as any,
      url,
      payload: payload as any,
      headers: { 'x-requested-with': 'test', ...headers },
    });
    await settle();
    let body: any = res.body;
    try {
      body = JSON.parse(res.body);
    } catch {
      /* not JSON */
    }
    return { status: res.statusCode, body, headers: res.headers };
  };
  return {
    get: (u) => call('GET', u),
    post: (u, b) => call('POST', u, b ?? {}),
    put: (u, b) => call('PUT', u, b ?? {}),
    patch: (u, b) => call('PATCH', u, b ?? {}),
    del: (u) => call('DELETE', u),
    raw: async (url) => {
      const res = await app.inject({ method: 'GET', url, headers: { 'x-requested-with': 'test', ...headers } });
      return { status: res.statusCode, bytes: res.rawPayload, headers: res.headers };
    },
  };
}

export async function login(app: FastifyInstance, email: string, password: string): Promise<Client> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  if (res.statusCode !== 200) throw new Error(`login failed: ${res.body}`);
  const cookie = res.cookies.find((c) => c.name === 'sw_session')!;
  return client(app, { cookie: `sw_session=${cookie.value}` });
}

export async function setup() {
  const app = await buildApp({ logger: false });
  const admin = await login(app, 'admin@test.example', 'correct-horse-battery');
  return { app, admin };
}

/** The threat catalogue starts empty. Takes the threats and weaknesses from the template library. */
export async function withThreats(admin: Client): Promise<void> {
  for (const set of ['set-elementary-threats', 'set-weaknesses']) {
    const res = await admin.post(`/api/templates/${set}/entries`, { language: 'en' });
    if (res.status !== 200) throw new Error(`${set}: ${JSON.stringify(res.body)}`);
  }
}

/** Creates a user with one of the built-in roles and returns a signed-in client. */
export async function userWithRole(
  app: FastifyInstance,
  admin: Client,
  role: string,
  email = `${role.toLowerCase().replace(/\W/g, '')}@test.example`,
) {
  const roles = (await admin.get('/api/admin/roles')).body as any[];
  const res = await admin.post('/api/admin/users', {
    email,
    name: role,
    password: 'another-long-password',
    roleIds: [roles.find((r) => r.name === role).id],
  });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return { id: res.body.id as string, client: await login(app, email, 'another-long-password') };
}

// A tiny valid PNG, long enough to count as a drawn signature.
export const SIGNATURE =
  'data:image/png;base64,' +
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
    .repeat(3)
    .replace(/=/g, '') +
  '==';

/**
 * Publishes a controlled document through document control: submit, then approve. The admin wrote it, so self-approval
 * is allowed for the moment of the approval.
 */
export async function publish(
  admin: Client,
  module: string,
  id: string,
  input: { version?: string; major?: boolean; changeNote?: string } = {},
) {
  const submit = await admin.post(`/api/records/${module}/${id}/document/submit`, {});
  if (submit.status !== 200) throw new Error(JSON.stringify(submit.body));
  const before = (await admin.get('/api/admin/settings')).body.settings.documents;
  await admin.put('/api/admin/settings', { documents: { ...before, selfApproval: true } });
  const res = await admin.post(`/api/records/${module}/${id}/document/approve`, input);
  await admin.put('/api/admin/settings', { documents: before });
  if (res.status !== 200) throw new Error(JSON.stringify(res.body));
  return res.body;
}
