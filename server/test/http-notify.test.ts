import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, userWithRole, type Client } from './helpers.js';
import { processOutbox, setTestSender, type Mail } from '../src/services/mail.js';

let app: FastifyInstance;
let admin: Client;
let api: http.Server;
let base = '';
const seen: { method: string; url: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
const sent: Mail[] = [];

/** A small API: a paged list of devices, and an endpoint that creates tickets. */
beforeAll(async () => {
  ({ app, admin } = await setup());
  setTestSender(async (m) => {
    sent.push(m);
  });
  api = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      seen.push({ method: req.method!, url: req.url!, headers: req.headers, body });
      res.setHeader('connection', 'close');
      if (req.headers.authorization !== 'Bearer s3cret-token') {
        res.statusCode = 401;
        return res.end('{"error":"no"}');
      }
      const u = new URL(req.url!, base);
      if (u.pathname === '/v1/devices') {
        res.setHeader('content-type', 'application/json');
        const page = Number(u.searchParams.get('page') ?? 1);
        const all = [
          { name: 'pc1', patched: true },
          { name: 'pc2', patched: false },
          { name: 'pc3', patched: true },
          { name: 'pc4', patched: false },
          { name: 'pc5', patched: false },
        ];
        return res.end(
          JSON.stringify({
            data: { items: all.slice((page - 1) * 2, page * 2) },
            links: { next: page < 3 ? `/v1/devices?page=${page + 1}` : null },
          }),
        );
      }
      if (u.pathname === '/v1/tickets' && req.method === 'POST') {
        res.statusCode = 201;
        res.setHeader('content-type', 'application/json');
        return res.end(JSON.stringify({ ticket: { key: 'OPS-42' }, received: JSON.parse(body) }));
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise<void>((ok) => api.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
});
afterAll(async () => {
  setTestSender(null);
  api.close();
  await app.close();
});

describe('HTTP connections and requests', () => {
  let conn: any;

  it('keeps the credentials of a connection secret', async () => {
    const r = await admin.post('/api/admin/http-connections', {
      name: 'Inventory',
      baseUrl: `${base}/v1/`,
      authType: 'bearer',
      token: 's3cret-token',
      headers: [{ name: 'Accept', value: 'application/json' }],
    });
    expect(r.status).toBe(201);
    conn = r.body;
    expect(conn).toMatchObject({ name: 'Inventory', baseUrl: `${base}/v1`, authType: 'bearer', hasSecret: true });
    expect(JSON.stringify(r.body)).not.toContain('s3cret');
    expect(JSON.stringify((await admin.get('/api/admin/http-connections')).body)).not.toContain('s3cret');
    expect(JSON.stringify((await admin.get('/api/http-connections')).body)).not.toContain('s3cret');
    // Saving without a new token keeps the old one.
    expect(
      (await admin.put(`/api/admin/http-connections/${conn.id}`, { name: 'Inventory', token: '' })).body.hasSecret,
    ).toBe(true);
    expect((await admin.post('/api/admin/http-connections', { name: 'Bad', baseUrl: 'ftp://x' })).status).toBe(400);
    const auditor = await userWithRole(app, admin, 'Auditor');
    expect((await auditor.client.get('/api/admin/http-connections')).status).toBe(403);
    expect((await auditor.client.post('/api/http/test', { request: { method: 'GET', url: base } })).status).toBe(403);
  });

  it('tests a request and never sends the secret to another address', async () => {
    const ok = await admin.post('/api/http/test', { request: { connection: conn.id, method: 'GET', url: '/devices' } });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 200, ok: true });
    expect(ok.body.json.data.items).toHaveLength(2);
    expect(seen.at(-1)!.headers.accept).toBe('application/json');
    const other = await admin.post('/api/http/test', {
      request: { connection: conn.id, method: 'GET', url: 'http://example.com/steal' },
    });
    expect(other.status).toBe(400);
    expect(other.body.error).toMatch(/address of the connection/);
    // Without a connection there is no secret: the API refuses.
    expect(
      (await admin.post('/api/http/test', { request: { method: 'GET', url: `${base}/v1/devices` } })).body.status,
    ).toBe(401);
    expect(
      (
        await admin.post('/api/http/test', {
          request: { method: 'GET', url: 'http://169.254.169.254/latest/meta-data' },
        })
      ).status,
    ).toBe(400);
    expect((await admin.post('/api/http/test', { request: { method: 'GET', url: 'file:///etc/passwd' } })).status).toBe(
      400,
    );
  });

  it('counts the items of an API in a KPI, across pages', async () => {
    const definition = {
      type: 'computed',
      formula: 'round(100 * a / b)',
      measures: [
        {
          name: 'a',
          source: 'http',
          request: { connection: conn.id, method: 'GET', url: '/devices' },
          itemsPath: 'data.items',
          nextPath: 'links.next',
          aggregate: 'count',
          filter: { field: 'patched', op: 'true' },
        },
        {
          name: 'b',
          source: 'http',
          request: { connection: conn.id, method: 'GET', url: '/devices' },
          itemsPath: 'data.items',
          nextPath: 'links.next',
          aggregate: 'count',
        },
      ],
    };
    const r = await admin.post('/api/kpis/test', { definition });
    expect(r.status).toBe(200);
    expect(r.body.measures.b.total).toBe(5);
    expect(r.body.value).toBe(40);
    expect(r.body.measures.a.fields).toContain('patched');
    const k = await admin.post('/api/kpis', {
      name: 'Patched devices',
      unit: '%',
      direction: 'up',
      target: 95,
      definition,
    });
    expect(k.status).toBe(201);
    expect(
      (
        await admin.post('/api/kpis/test', {
          definition: { ...definition, measures: [{ ...definition.measures[0], itemsPath: 'not there' }] },
        })
      ).status,
    ).toBe(400);
  });

  it('calls an API from a workflow, with escaped placeholders, and saves the answer', async () => {
    const wf = await admin.post('/api/workflows', {
      name: 'Open a ticket',
      enabled: true,
      definition: {
        trigger: { type: 'record.created', module: 'tasks' },
        conditions: [],
        steps: [
          {
            type: 'http_request',
            request: {
              connection: conn.id,
              method: 'POST',
              url: '/tickets?ref={{record.ref}}',
              bodyType: 'json',
              body: '{"summary": "{{record.title}}", "ref": {{json record.ref}}, "missing": {{json record.data.nothing}}}',
              headers: [{ name: 'X-Source', value: 'ISMS {{record.ref}}' }],
            },
            save: [{ path: 'ticket.key', field: 'description' }],
          },
        ],
      },
    });
    expect(wf.status).toBe(201);
    const task = (await admin.post('/api/records/tasks', { title: 'Quote " and \\ backslash & more' })).body;
    const call = seen.findLast((s) => s.url.startsWith('/v1/tickets'))!;
    expect(call.method).toBe('POST');
    expect(call.url).toBe(`/v1/tickets?ref=${encodeURIComponent(task.ref)}`);
    expect(call.headers['x-source']).toBe(`ISMS ${task.ref}`);
    expect(call.headers['content-type']).toBe('application/json');
    expect(JSON.parse(call.body)).toEqual({ summary: 'Quote " and \\ backslash & more', ref: task.ref, missing: null });
    expect((await admin.get(`/api/records/tasks/${task.id}`)).body.data.description).toBe('OPS-42');
    const runs = (await admin.get(`/api/workflows/${wf.body.id}/runs`)).body;
    expect(runs[0].status).toBe('completed');
    expect(runs[0].log[0].note).toContain('answered 201');
    await admin.put(`/api/workflows/${wf.body.id}`, { ...wf.body, enabled: false });
  });

  it('rejects broken request definitions', async () => {
    const bad = (request: object) =>
      admin.post('/api/workflows', {
        name: 'x',
        definition: { trigger: { type: 'manual' }, steps: [{ type: 'http_request', request }] },
      });
    expect((await bad({ method: 'TRACE', url: base })).status).toBe(400);
    expect((await bad({ method: 'GET', url: 'not a url' })).status).toBe(400);
    expect((await bad({ method: 'GET', url: base, headers: [{ name: 'Host', value: 'x' }] })).status).toBe(400);
    expect(
      (await bad({ method: 'GET', url: base, headers: [{ name: 'X-A', value: 'a\r\nInjected: 1' }] })).status,
    ).toBe(400);
  });
});

describe('mails for new work', () => {
  it('tells people when they become the owner, except for what they assign themselves', async () => {
    const bea = await userWithRole(app, admin, 'Contributor', 'bea@test.example');
    sent.length = 0;
    const me = (await admin.get('/api/me')).body;
    const mine = (await admin.post('/api/records/tasks', { title: 'My own task', owner_id: me.id })).body;
    const theirs = (
      await admin.post('/api/records/tasks', {
        title: 'Check the firewall rules',
        owner_id: bea.id,
        data: { due_date: '2030-01-31' },
      })
    ).body;
    const later = (await admin.post('/api/records/risks', { title: 'Old VPN', data: { likelihood: 2, impact: 2 } }))
      .body;
    await admin.patch(`/api/records/risks/${later.id}`, { owner_id: bea.id });
    await admin.patch(`/api/records/risks/${later.id}`, { title: 'Old VPN appliance' });
    await processOutbox();
    const toBea = sent.filter((m) => m.to === 'bea@test.example');
    expect(toBea.map((m) => m.subject)).toEqual([
      `Assigned to you: ${theirs.ref} Check the firewall rules`,
      `Assigned to you: ${later.ref} Old VPN`,
    ]);
    expect(toBea[0].text).toContain('Due on 2030-01-31');
    expect(toBea[0].text).toContain(`/m/tasks/${theirs.id}`);
    expect(sent.some((m) => m.subject.includes(mine.ref))).toBe(false);

    // Switched off in the profile.
    expect((await bea.client.patch('/api/me', { notifyAssigned: false })).body.notifyAssigned).toBe(false);
    sent.length = 0;
    await admin.post('/api/records/tasks', { title: 'Quiet task', owner_id: bea.id });
    await processOutbox();
    expect(sent.filter((m) => m.to === 'bea@test.example')).toHaveLength(0);
  });
});

describe('deleting forms', () => {
  it('archives a sent form unless everything is to go, and deletes single sent copies', async () => {
    const form = (
      await admin.post('/api/forms', {
        name: 'Short check',
        require_signature: false,
        fields: [{ type: 'text', label: 'Name', required: true }],
      })
    ).body;
    const r1 = (
      await admin.post('/api/form-requests', { formId: form.id, recipientName: 'A', recipientEmail: 'a@x.example' })
    ).body;
    await admin.post('/api/form-requests', { formId: form.id, recipientName: 'B', recipientEmail: 'b@x.example' });
    const del1 = await admin.del(`/api/form-requests/${r1.id}`);
    expect(del1.status).toBe(200);
    expect((await admin.get(`/api/form-requests/${r1.id}`)).status).toBe(404);
    const token = r1.url.split('/f/')[1];
    expect((await app.inject({ method: 'GET', url: `/api/public/forms/${token}` })).statusCode).toBe(404);

    const archived = await admin.del(`/api/forms/${form.id}`);
    expect(archived.body).toMatchObject({ archived: true, requests: 1 });
    expect((await admin.get(`/api/forms/${form.id}`)).body.active).toBe(false);
    const gone = await admin.del(`/api/forms/${form.id}?withRequests=true`);
    expect(gone.body).toMatchObject({ archived: false, requests: 1 });
    expect((await admin.get(`/api/forms/${form.id}`)).status).toBe(404);
    expect((await admin.get(`/api/form-requests?formId=${form.id}`)).body).toEqual([]);
    const audit = JSON.stringify((await admin.get('/api/admin/audit')).body);
    expect(audit).toContain('form-request.deleted');
    expect(audit).toContain('form.deleted');
  });
});
