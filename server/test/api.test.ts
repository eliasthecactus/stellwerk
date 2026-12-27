import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, login, setup, userWithRole, SIGNATURE, type Client } from './helpers.js';
import { db, one, run } from '../src/db.js';
import { processOutbox, setTestSender, type Mail } from '../src/services/mail.js';
import { runDateTriggers } from '../src/services/workflows.js';
import { provisionSsoUser, loadUser } from '../src/auth.js';
import { settle } from '../src/services/events.js';

let app: FastifyInstance;
let admin: Client;
const sent: Mail[] = [];

beforeAll(async () => {
  ({ app, admin } = await setup());
  setTestSender(async (m) => {
    sent.push(m);
  });
});
afterAll(async () => {
  await app.close();
});

describe('authentication', () => {
  it('rejects wrong passwords and unauthenticated calls', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@test.example', password: 'nope' },
    });
    expect(res.statusCode).toBe(401);
    expect((await client(app).get('/api/me')).status).toBe(401);
    expect((await client(app).get('/api/records/risks')).status).toBe(401);
  });

  it('returns the signed-in user with permissions', async () => {
    const me = await admin.get('/api/me');
    expect(me.body.email).toBe('admin@test.example');
    expect(me.body.permissions).toContain('*');
  });

  it('refuses browser writes without the anti-forgery header', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@test.example', password: 'correct-horse-battery' },
    });
    const cookie = `sw_session=${res.cookies[0].value}`;
    const write = await app.inject({
      method: 'POST',
      url: '/api/records/tasks',
      payload: { title: 'x' },
      headers: { cookie },
    });
    expect(write.statusCode).toBe(403);
  });

  it('issues API tokens that work as bearer tokens and can be revoked', async () => {
    const t = await admin.post('/api/me/tokens', { name: 'ci' });
    expect(t.body.token).toMatch(/^swk_/);
    const api = client(app, { authorization: `Bearer ${t.body.token}` });
    expect((await api.get('/api/me')).body.via).toBe('token');
    await admin.del(`/api/me/tokens/${t.body.id}`);
    expect((await api.get('/api/me')).status).toBe(401);
  });
});

describe('records', () => {
  it('seeds the ISO 27001 Annex A controls', async () => {
    const res = await admin.get('/api/records/controls?limit=1');
    expect(res.body.total).toBe(93);
  });

  it('creates, validates, computes and updates', async () => {
    const bad = await admin.post('/api/records/risks', { title: 'No rating', data: { likelihood: 9 } });
    expect(bad.status).toBe(400);
    expect(bad.body.details.join(' ')).toContain('likelihood');

    const res = await admin.post('/api/records/risks', {
      title: 'Laptop theft',
      data: { likelihood: 3, impact: 4, category: 'physical', unknown: 'dropped' },
    });
    expect(res.status).toBe(201);
    expect(res.body.ref).toMatch(/^RSK-\d{4}$/);
    expect(res.body.data.score).toBe(12);
    expect(res.body.data.unknown).toBeUndefined();
    expect(res.body.status).toBe('identified');

    const upd = await admin.patch(`/api/records/risks/${res.body.ref}`, {
      status: 'assessed',
      data: { residual_likelihood: 1, residual_impact: 4 },
    });
    expect(upd.body.status).toBe('assessed');
    expect(upd.body.data).toMatchObject({ likelihood: 3, residual_score: 4 });

    expect((await admin.patch(`/api/records/risks/${res.body.id}`, { status: 'nonsense' })).status).toBe(400);

    const activity = await admin.get(`/api/records/risks/${res.body.id}/activity`);
    expect(activity.body.map((a: any) => a.action)).toEqual(['record.updated', 'record.created']);
    expect(activity.body[0].details.changes.status).toEqual(['identified', 'assessed']);
  });

  it('filters, searches and exports', async () => {
    await admin.post('/api/records/assets', {
      title: 'Payroll database',
      data: { type: 'application', classification: 'secret' },
    });
    await admin.post('/api/records/assets', {
      title: 'Canteen menu',
      data: { type: 'information', classification: 'public' },
    });
    expect(
      (await admin.get('/api/records/assets?f.classification=secret')).body.items.map((r: any) => r.title),
    ).toEqual(['Payroll database']);
    expect((await admin.get('/api/records/assets?search=canteen')).body.total).toBe(1);
    expect((await admin.get('/api/records/assets?f.bogus=1')).status).toBe(400);
    expect((await admin.get('/api/search?q=payroll')).body[0].module).toBe('assets');
    const csv = await admin.get('/api/records/assets/export.csv');
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body).toContain('Payroll database');
  });

  it('links records in both directions and adds comments', async () => {
    const a = (await admin.post('/api/records/assets', { title: 'File server', data: { type: 'hardware' } })).body;
    const r = (await admin.post('/api/records/risks', { title: 'Disk failure', data: { likelihood: 2, impact: 3 } }))
      .body;
    const link = await admin.post('/api/links', { a: r.ref, b: a.ref, relation: 'affects' });
    expect(link.status).toBe(201);
    expect((await admin.post('/api/links', { a: a.id, b: r.id, relation: 'affects' })).body.id).toBe(link.body.id);
    expect((await admin.post('/api/links', { a: a.id, b: a.id })).status).toBe(400);
    await admin.post(`/api/records/assets/${a.id}/comments`, { body: 'Replaced in March' });
    const detail = (await admin.get(`/api/records/assets/${a.id}`)).body;
    expect(detail.links).toHaveLength(1);
    expect(detail.links[0]).toMatchObject({ relation: 'affects', direction: 'in', record: { ref: r.ref } });
    expect(detail.comments[0].body).toBe('Replaced in March');
    await admin.del(`/api/links/${link.body.id}`);
    expect((await admin.get(`/api/records/assets/${a.id}`)).body.links).toHaveLength(0);
  });

  it('soft-deletes', async () => {
    const t = (await admin.post('/api/records/tasks', { title: 'Temporary' })).body;
    expect((await admin.del(`/api/records/tasks/${t.id}`)).status).toBe(200);
    expect((await admin.get(`/api/records/tasks/${t.id}`)).status).toBe(404);
    expect(one<any>('SELECT deleted_at FROM records WHERE id = ?', t.id).deleted_at).toBeTruthy();
  });

  it('stores and returns attachments', async () => {
    const t = (await admin.post('/api/records/tasks', { title: 'With evidence' })).body;
    const boundary = 'xBOUNDARYx';
    const payload = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="evidence.txt"\r\nContent-Type: text/plain\r\n\r\nrestore ok\r\n--${boundary}--\r\n`;
    const login1 = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@test.example', password: 'correct-horse-battery' },
    });
    const headers = { cookie: `sw_session=${login1.cookies[0].value}`, 'x-requested-with': 'test' };
    const up = await app.inject({
      method: 'POST',
      url: `/api/records/tasks/${t.id}/attachments`,
      payload,
      headers: { ...headers, 'content-type': `multipart/form-data; boundary=${boundary}` },
    });
    expect(up.statusCode).toBe(201);
    const down = await app.inject({ method: 'GET', url: `/api/attachments/${up.json().id}`, headers });
    expect(down.body).toBe('restore ok');
    expect(down.headers['content-disposition']).toContain('evidence.txt');
  });
});

describe('roles and permissions', () => {
  it('lets employees report incidents but keeps the registers closed', async () => {
    const emp = await userWithRole(app, admin, 'Employee');
    expect((await emp.client.get('/api/records/risks')).status).toBe(403);
    expect(
      (await emp.client.post('/api/records/risks', { title: 'x', data: { likelihood: 1, impact: 1 } })).status,
    ).toBe(403);
    const inc = await emp.client.post('/api/records/incidents', {
      title: 'Lost badge',
      status: 'closed',
      data: { type: 'physical', severity: 'low', description: 'Lost my badge on the train.' },
    });
    expect(inc.status).toBe(201);
    expect(inc.body.status).toBe('reported'); // reporters cannot pick the status
    await admin.post('/api/records/incidents', {
      title: 'Somebody else',
      data: { type: 'other', severity: 'low', description: 'Other report' },
    });
    const list = await emp.client.get('/api/records/incidents');
    expect(list.body.items.map((r: any) => r.title)).toEqual(['Lost badge']);
    expect((await emp.client.patch(`/api/records/incidents/${inc.body.id}`, { status: 'closed' })).status).toBe(403);
    expect((await emp.client.get('/api/admin/users')).status).toBe(403);
  });

  it('gives auditors read-only access', async () => {
    const aud = await userWithRole(app, admin, 'Auditor');
    expect((await aud.client.get('/api/records/risks')).status).toBe(200);
    expect((await aud.client.get('/api/admin/audit')).status).toBe(200);
    expect((await aud.client.post('/api/records/tasks', { title: 'x' })).status).toBe(403);
  });

  it('grants permissions through groups', async () => {
    const roles = (await admin.get('/api/admin/roles')).body as any[];
    const user = (
      await admin.post('/api/admin/users', {
        email: 'groupie@test.example',
        name: 'Group Member',
        password: 'another-long-password',
      })
    ).body;
    const c = await login(app, 'groupie@test.example', 'another-long-password');
    expect((await c.get('/api/records/risks')).status).toBe(403);
    const group = await admin.post('/api/admin/groups', {
      name: 'Security team',
      roleIds: [roles.find((r) => r.name === 'ISMS Manager').id],
      memberIds: [user.id],
    });
    expect(group.status).toBe(201);
    expect((await c.get('/api/records/risks')).status).toBe(200);
    expect((await c.post('/api/records/tasks', { title: 'From the team' })).status).toBe(201);
    await admin.patch(`/api/admin/groups/${group.body.id}`, { memberIds: [] });
    expect((await c.get('/api/records/risks')).status).toBe(403);
  });

  it('supports custom roles and protects the last administrator', async () => {
    const role = await admin.post('/api/admin/roles', { name: 'Risk reader', permissions: ['risks.read'] });
    expect(role.body.permissions).toEqual(['risks.read']);
    expect((await admin.post('/api/admin/roles', { name: 'Bad', permissions: ['root.everything'] })).status).toBe(400);
    const me = (await admin.get('/api/me')).body;
    expect((await admin.patch(`/api/admin/users/${me.id}`, { roleIds: [] })).status).toBe(409);
    expect((await admin.patch(`/api/admin/users/${me.id}`, { active: false })).status).toBe(409);
    expect((await admin.get('/api/me')).body.permissions).toContain('*');
  });
});

describe('workflows', () => {
  it('escalates serious incidents with a linked task', async () => {
    const inc = (
      await admin.post('/api/records/incidents', {
        title: 'Forklift collision',
        data: { type: 'accident', severity: 'critical', description: 'Two forklifts collided in hall 3.' },
      })
    ).body;
    const detail = (await admin.get(`/api/records/incidents/${inc.id}`)).body;
    const task = detail.links.find((l: any) => l.record.module === 'tasks');
    expect(task.record.title).toBe(`Triage ${inc.ref}: Forklift collision`);
    expect(detail.comments[0].body).toContain('severity critical');
    const low = (
      await admin.post('/api/records/incidents', {
        title: 'Paper cut',
        data: { type: 'accident', severity: 'low', description: 'Minor.' },
      })
    ).body;
    expect((await admin.get(`/api/records/incidents/${low.id}`)).body.links).toHaveLength(0);
  });

  it('runs an approval and continues after the decision', async () => {
    const me = (await admin.get('/api/me')).body;
    const wf = await admin.post('/api/workflows', {
      name: 'Verify fixes',
      enabled: true,
      definition: {
        trigger: { type: 'status_changed', module: 'findings', toStatus: 'resolved' },
        conditions: [],
        steps: [
          {
            type: 'approval',
            title: 'Verify {{record.ref}} {{record.title}}',
            approver: 'owner',
            onRejectStatus: 'in_progress',
          },
          { type: 'set_field', field: 'status', value: 'verified' },
        ],
      },
    });
    expect(wf.status).toBe(201);
    const f = (
      await admin.post('/api/records/findings', { title: 'Weak passwords', owner_id: me.id, data: { type: 'minor' } })
    ).body;
    await admin.patch(`/api/records/findings/${f.id}`, { status: 'resolved' });
    const approval = (await admin.get('/api/my-work')).body.approvals.find((a: any) => a.record_id === f.id);
    expect(approval.title).toBe(`Verify ${f.ref} Weak passwords`);
    expect(
      sent.some((m) => m.subject.startsWith('Approval requested')) ||
        one<any>("SELECT 1 AS x FROM outbox WHERE subject LIKE 'Approval requested%'"),
    ).toBeTruthy();

    const outsider = await userWithRole(app, admin, 'Contributor');
    expect((await outsider.client.post(`/api/approvals/${approval.id}/decide`, { decision: 'approved' })).status).toBe(
      403,
    );

    expect(
      (await admin.post(`/api/approvals/${approval.id}/decide`, { decision: 'approved', comment: 'Looks good' }))
        .status,
    ).toBe(200);
    expect((await admin.get(`/api/records/findings/${f.id}`)).body.status).toBe('verified');
    expect((await admin.post(`/api/approvals/${approval.id}/decide`, { decision: 'approved' })).status).toBe(400);
  });

  it('returns a rejected record to its fallback status', async () => {
    const me = (await admin.get('/api/me')).body;
    const f = (
      await admin.post('/api/records/findings', { title: 'Open share', owner_id: me.id, data: { type: 'minor' } })
    ).body;
    await admin.patch(`/api/records/findings/${f.id}`, { status: 'resolved' });
    const approval = (await admin.get('/api/my-work')).body.approvals.find((a: any) => a.record_id === f.id);
    await admin.post(`/api/approvals/${approval.id}/decide`, { decision: 'rejected', comment: 'Still open' });
    expect((await admin.get(`/api/records/findings/${f.id}`)).body.status).toBe('in_progress');
  });

  it('validates definitions and runs custom workflows by hand', async () => {
    expect(
      (
        await admin.post('/api/workflows', {
          name: 'Broken',
          definition: {
            trigger: { type: 'record.created', module: 'nope' },
            steps: [{ type: 'add_comment', body: 'x' }],
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (await admin.post('/api/workflows', { name: 'Empty', definition: { trigger: { type: 'manual' }, steps: [] } }))
        .status,
    ).toBe(400);
    const wf = await admin.post('/api/workflows', {
      name: 'Close and notify',
      definition: {
        trigger: { type: 'manual' },
        conditions: [],
        steps: [
          { type: 'set_field', field: 'status', value: 'done' },
          {
            type: 'send_mail',
            to: 'owner, ciso@test.example',
            subject: 'Closed {{record.ref}}',
            body: '{{record.title}} was closed.',
          },
        ],
      },
    });
    expect(wf.status).toBe(201);
    const task = (await admin.post('/api/records/tasks', { title: 'Manual target' })).body;
    const run1 = await admin.post(`/api/workflows/${wf.body.id}/run`, { recordId: task.ref });
    expect(run1.body.status).toBe('completed');
    expect((await admin.get(`/api/records/tasks/${task.id}`)).body.status).toBe('done');
    await processOutbox();
    const mail = sent.find((m) => m.subject === `Closed ${task.ref}`)!;
    expect(mail.to).toBe('ciso@test.example');
    expect(mail.html).toContain('Manual target was closed.');
    const runs = (await admin.get(`/api/workflows/${wf.body.id}/runs`)).body;
    expect(runs[0].log.map((l: any) => l.ok)).toEqual([true, true]);
  });

  it('records a failed step instead of crashing', async () => {
    const wf = (
      await admin.post('/api/workflows', {
        name: 'Bad status',
        definition: {
          trigger: { type: 'manual' },
          steps: [{ type: 'set_field', field: 'status', value: 'not-a-status' }],
        },
      })
    ).body;
    const task = (await admin.post('/api/records/tasks', { title: 'Will fail' })).body;
    const res = await admin.post(`/api/workflows/${wf.id}/run`, { recordId: task.id });
    expect(res.body.status).toBe('failed');
    expect(res.body.log[0].note).toContain('status must be one of');
  });

  it('fires date triggers once per record and date', async () => {
    const me = (await admin.get('/api/me')).body;
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const risk = (
      await admin.post('/api/records/risks', {
        title: 'Due soon',
        owner_id: me.id,
        data: { likelihood: 2, impact: 2, review_date: soon },
      })
    ).body;
    await runDateTriggers();
    await settle();
    await runDateTriggers();
    await settle();
    const links = (await admin.get(`/api/records/risks/${risk.id}`)).body.links.filter(
      (l: any) => l.record.module === 'tasks',
    );
    expect(links).toHaveLength(1);
    expect(links[0].record.title).toContain('Review risk');
  });
});

describe('supplier forms with signature', () => {
  let formId: string;

  it('builds a form', async () => {
    expect(
      (await admin.post('/api/forms', { name: 'Bad', fields: [{ type: 'select', label: 'No options' }] })).status,
    ).toBe(400);
    const form = await admin.post('/api/forms', {
      name: 'NDA confirmation',
      require_signature: true,
      fields: [
        { key: 'company', type: 'text', label: 'Company', required: true },
        { key: 'agree', type: 'yesno', label: 'Do you accept the terms?', required: true },
        { type: 'radio', label: 'Size', options: ['Small', 'Large'] },
      ],
    });
    expect(form.status).toBe(201);
    expect(form.body.fields[2].key).toBe('q3');
    formId = form.body.id;
  });

  it('sends the starter questionnaire when a supplier is created', async () => {
    const sup = (
      await admin.post('/api/records/suppliers', {
        title: 'Acme Hosting',
        data: { contact_name: 'Ada', contact_email: 'ada@acme.example' },
      })
    ).body;
    const requests = (await admin.get(`/api/form-requests?recordId=${sup.id}`)).body;
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      form_name: 'Supplier security questionnaire',
      recipient_email: 'ada@acme.example',
      status: 'sent',
    });
    await processOutbox();
    expect(sent.find((m) => m.to === 'ada@acme.example')!.text).toContain('http://isms.test/f/');
  });

  it('lets the supplier fill in, sign and submit through the personal link', async () => {
    const me = (await admin.get('/api/me')).body;
    const sup = (await admin.post('/api/records/suppliers', { title: 'Signer Ltd', owner_id: me.id })).body;
    const req = await admin.post('/api/form-requests', {
      formId,
      recordId: sup.id,
      recipientName: 'Sam Signer',
      recipientEmail: 'sam@signer.example',
      dueDate: '2030-01-31',
    });
    expect(req.status).toBe(201);
    const token = req.body.url.split('/f/')[1];
    const pub = client(app);

    expect((await pub.get('/api/public/forms/not-a-token')).status).toBe(404);
    const view = await pub.get(`/api/public/forms/${token}`);
    expect(view.body.form.name).toBe('NDA confirmation');
    expect(view.body.status).toBe('opened');

    expect((await pub.put(`/api/public/forms/${token}`, { answers: { company: 'Signer Ltd' } })).status).toBe(200);
    expect((await pub.get(`/api/public/forms/${token}`)).body.answers).toEqual({ company: 'Signer Ltd' });

    const incomplete = await pub.post(`/api/public/forms/${token}/submit`, {
      answers: { company: 'Signer Ltd' },
      signature: { name: 'Sam Signer', image: SIGNATURE },
    });
    expect(incomplete.status).toBe(400);
    const unsigned = await pub.post(`/api/public/forms/${token}/submit`, {
      answers: { company: 'Signer Ltd', agree: true },
    });
    expect(unsigned.status).toBe(400);

    const done = await pub.post(`/api/public/forms/${token}/submit`, {
      answers: { company: 'Signer Ltd', agree: true, q3: 'Small' },
      signature: { name: 'Sam Signer', image: SIGNATURE },
    });
    expect(done.status).toBe(200);
    expect(done.body.seal).toMatch(/^[0-9a-f]{64}$/);
    expect(
      (
        await pub.post(`/api/public/forms/${token}/submit`, {
          answers: { company: 'Other', agree: true },
          signature: { name: 'X', image: SIGNATURE },
        })
      ).status,
    ).toBe(409);

    const detail = (await admin.get(`/api/form-requests/${req.body.id}`)).body;
    expect(detail).toMatchObject({
      status: 'submitted',
      sealValid: true,
      answers: { company: 'Signer Ltd', agree: true, q3: 'Small' },
    });
    expect(detail.signature.name).toBe('Sam Signer');

    // Changing stored answers afterwards breaks the seal.
    run("UPDATE form_requests SET answers = json_set(answers, '$.agree', json('false')) WHERE id = ?", req.body.id);
    expect((await admin.get(`/api/form-requests/${req.body.id}`)).body.sealValid).toBe(false);

    const comments = (await admin.get(`/api/records/suppliers/${sup.id}`)).body.comments;
    expect(comments[0].body).toContain('completed and signed by Sam Signer');
  });

  it('withdraws open requests', async () => {
    const req = (await admin.post('/api/form-requests', { formId, recipientEmail: 'late@x.example' })).body;
    await admin.post(`/api/form-requests/${req.id}/revoke`);
    expect((await client(app).get(`/api/public/forms/${req.url.split('/f/')[1]}`)).status).toBe(410);
  });
});

describe('administration', () => {
  it('masks secrets in settings and keeps them when the mask is sent back', async () => {
    await admin.put('/api/admin/settings', {
      mail: {
        transport: 'smtp',
        from: 'isms@test.example',
        smtp: { host: 'smtp.test', port: 465, security: 'tls', user: 'u', password: 'hunter2hunter2' },
      },
    });
    const s = (await admin.get('/api/admin/settings')).body.settings;
    expect(s.mail.smtp.password).toBe('********');
    expect(one<any>("SELECT value FROM settings WHERE key = 'mail'").value).not.toContain('hunter2');
    await admin.put('/api/admin/settings', { mail: { smtp: { host: 'smtp2.test', password: '********' } } });
    const { getSettings } = await import('../src/services/settings.js');
    expect(getSettings().mail.smtp).toMatchObject({ host: 'smtp2.test', password: 'hunter2hunter2', port: 465 });
  });

  it('sends a test mail through the configured transport', async () => {
    const res = await admin.post('/api/admin/settings/test-mail', { to: 'probe@test.example' });
    expect(res.status).toBe(200);
    expect(sent.at(-1)!.to).toBe('probe@test.example');
  });

  it('keeps a verifiable audit chain and detects tampering', async () => {
    expect((await admin.get('/api/admin/audit/verify')).body.ok).toBe(true);
    const row = one<any>('SELECT seq FROM audit_log ORDER BY seq LIMIT 1 OFFSET 5');
    run("UPDATE audit_log SET summary = 'tampered' WHERE seq = ?", row.seq);
    const res = (await admin.get('/api/admin/audit/verify')).body;
    expect(res).toMatchObject({ ok: false, brokenAt: row.seq });
  });

  it('serves the OpenAPI document and a database backup', async () => {
    const spec = (await client(app).get('/api/openapi.json')).body;
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.components.schemas.risks_data.properties.likelihood).toBeTruthy();
    const backup = await app.inject({
      method: 'GET',
      url: '/api/admin/backup',
      headers: { authorization: `Bearer ${(await admin.post('/api/me/tokens', { name: 'backup' })).body.token}` },
    });
    expect(backup.statusCode).toBe(200);
    expect(backup.rawPayload.subarray(0, 15).toString()).toBe('SQLite format 3');
  });
});

describe('single sign-on provisioning', () => {
  it('creates users on first sign-in and follows group claims', async () => {
    const roles = (await admin.get('/api/admin/roles')).body as any[];
    const group = (
      await admin.post('/api/admin/groups', {
        name: 'Entra ISMS',
        external_id: '11111111-aaaa',
        roleIds: [roles.find((r) => r.name === 'Auditor').id],
      })
    ).body;
    const id = provisionSsoUser({
      oid: 'oid-1',
      preferred_username: 'Nina@Corp.Example',
      name: 'Nina Novak',
      groups: ['11111111-aaaa', 'unknown-group'],
    });
    const user = loadUser(id, 'session')!;
    expect(user.email).toBe('nina@corp.example');
    expect(user.groups).toEqual([group.id]);
    expect(user.permissions).toContain('audit.read');
    provisionSsoUser({ oid: 'oid-1', preferred_username: 'nina@corp.example', name: 'Nina Novak', groups: [] });
    expect(loadUser(id, 'session')!.permissions).toEqual([]);
    run('UPDATE users SET active = 0 WHERE id = ?', id);
    expect(() => provisionSsoUser({ oid: 'oid-1', email: 'nina@corp.example' })).toThrow(/disabled/);
  });
});

it('reports health without authentication', async () => {
  expect((await client(app).get('/healthz')).body).toEqual({ status: 'ok' });
  expect((await client(app).get('/readyz')).body.status).toBe('ready');
  expect(db.open).toBe(true);
});
