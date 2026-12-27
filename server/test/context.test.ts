import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { publish, setup, userWithRole, type Client } from './helpers.js';
import { run } from '../src/db.js';
import { expireExceptions } from '../src/services/exceptions.js';

let app: FastifyInstance;
let admin: Client;
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  ({ app, admin } = await setup());
});
afterAll(async () => {
  await app.close();
});

const control = async (code: string) =>
  ((await admin.get(`/api/records/controls?q=${encodeURIComponent(code)}`)).body.items as any[]).find(
    (c) => c.data.code === code || c.title.startsWith(code),
  );

describe('exceptions', () => {
  let requester: { id: string; client: Client };
  let manager: { id: string; client: Client };
  let exc: any;

  it('is requested by a contributor, linked to what it deviates from', async () => {
    requester = await userWithRole(app, admin, 'Contributor', 'requester@test.example');
    manager = await userWithRole(app, admin, 'ISMS Manager', 'approver@test.example');
    const mfa = await control('A.8.5');
    expect(
      (
        await requester.client.post('/api/records/exceptions', {
          title: 'No dates',
          data: { description: 'x', reason: 'y' },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await requester.client.post('/api/records/exceptions', {
          title: 'Backwards',
          data: { description: 'x', reason: 'y', valid_from: day(10), valid_until: day(5) },
        })
      ).status,
    ).toBe(400);
    // Nobody approves by setting the status.
    expect(
      (
        await requester.client.post('/api/records/exceptions', {
          title: 'Sneaky',
          status: 'approved',
          data: { description: 'x', reason: 'y', valid_until: day(30) },
        })
      ).status,
    ).toBe(400);
    const made = await requester.client.post('/api/records/exceptions', {
      title: 'Scanner without MFA',
      data: {
        description: 'The scanner cannot do MFA.',
        reason: 'Vendor support ended.',
        valid_until: day(90),
        risk_level: 'high',
      },
    });
    expect(made.status).toBe(201);
    exc = made.body;
    expect(exc.ref).toMatch(/^EXC-/);
    expect(exc.status).toBe('requested');
    const gaps = (await admin.get(`/api/records/exceptions/${exc.id}/check`)).body.map((f: any) => f.code);
    expect(gaps).toEqual(
      expect.arrayContaining(['exception.no_target', 'exception.no_risk', 'exception.no_compensation']),
    );
    expect((await admin.post(`/api/exceptions/${exc.id}/decision`, { outcome: 'approved' })).status).toBe(400); // nothing exempted yet
    expect((await requester.client.post('/api/links', { a: exc.id, b: mfa.id, relation: 'exempts' })).status).toBe(201);
    expect((await requester.client.patch(`/api/records/exceptions/${exc.id}`, { status: 'approved' })).status).toBe(
      400,
    );
  });

  it('is decided by somebody else, with a sealed statement', async () => {
    const own = (await requester.client.get(`/api/exceptions/${exc.id}/approval`)).body;
    expect(own.can.decide).toBe(false);
    expect(own.blocked).toBe('permission');
    expect((await requester.client.post(`/api/exceptions/${exc.id}/decision`, { outcome: 'approved' })).status).toBe(
      403,
    );
    // The owner may not approve either.
    await admin.patch(`/api/records/exceptions/${exc.id}`, { owner_id: manager.id });
    expect((await manager.client.get(`/api/exceptions/${exc.id}/approval`)).body.blocked).toBe('four_eyes');
    expect((await manager.client.post(`/api/exceptions/${exc.id}/decision`, { outcome: 'approved' })).status).toBe(403);
    // Changing the owner did not reset it: the owner is not part of what is approved.
    expect((await admin.get(`/api/records/exceptions/${exc.id}`)).body.status).toBe('requested');
    expect((await admin.post(`/api/exceptions/${exc.id}/decision`, { outcome: 'rejected', reason: '' })).status).toBe(
      400,
    );
    const ok = await admin.post(`/api/exceptions/${exc.id}/decision`, {
      outcome: 'approved',
      reason: 'Segmented network is enough for now.',
    });
    expect(ok.status).toBe(200);
    expect(ok.body.state.status).toBe('approved');
    const d = ok.body.decision;
    expect(d.sealValid).toBe(true);
    expect(d.valid_until).toBe(day(90));
    expect(d.statement.exempts[0].module).toBe('controls');
    expect(d.statement.description).toBe('The scanner cannot do MFA.');
    expect((await admin.post(`/api/exceptions/${exc.id}/decision`, { outcome: 'approved' })).status).toBe(400); // already decided
    expect((await admin.get(`/api/records/controls/${(await control('A.8.5')).id}/exceptions`)).body[0]).toMatchObject({
      id: exc.id,
      current: true,
    });
    // A changed statement is noticed.
    run(
      "UPDATE decisions SET statement = replace(statement, 'cannot do MFA', 'can do MFA') WHERE record_id = ?",
      exc.id,
    );
    expect((await admin.get(`/api/exceptions/${exc.id}/approval`)).body.decisions[0].sealValid).toBe(false);
  });

  it('goes back to requested when what was approved changes', async () => {
    await admin.patch(`/api/records/exceptions/${exc.id}`, { data: { compensating: 'Separate VLAN.' } });
    let rec = (await admin.get(`/api/records/exceptions/${exc.id}`)).body;
    expect(rec.status).toBe('requested');
    const state = (await admin.get(`/api/exceptions/${exc.id}/approval`)).body;
    expect(state.decisions[0].revoked_at).toBeTruthy();
    await admin.post(`/api/exceptions/${exc.id}/decision`, { outcome: 'approved', reason: 'With the VLAN.' });
    const other = await control('A.8.7');
    await admin.post('/api/links', { a: exc.id, b: other.id, relation: 'exempts' });
    rec = (await admin.get(`/api/records/exceptions/${exc.id}`)).body;
    expect(rec.status).toBe('requested');
  });

  it('expires at its end date and can be renewed', async () => {
    await admin.post(`/api/exceptions/${exc.id}/decision`, { outcome: 'approved', reason: 'Both controls.' });
    run("UPDATE records SET data = json_set(data, '$.valid_until', ?) WHERE id = ?", day(-1), exc.id);
    const gaps = (await admin.get(`/api/records/exceptions/${exc.id}/check`)).body.map((f: any) => f.code);
    expect(gaps).toContain('exception.expired_in_use');
    expect(expireExceptions()).toBe(1);
    expect((await admin.get(`/api/records/exceptions/${exc.id}`)).body.status).toBe('expired');
    const next = await requester.client.post(`/api/exceptions/${exc.id}/renew`, {});
    expect(next.status).toBe(201);
    expect(next.body.status).toBe('requested');
    expect(next.body.data.valid_from ?? null).toBe(null);
    const links = (await admin.get(`/api/records/exceptions/${next.body.id}`)).body.links as any[];
    expect(links.filter((l) => l.relation === 'exempts')).toHaveLength(2);
    expect(links.some((l) => l.relation === 'related' && l.record.id === exc.id)).toBe(true);
  });

  it('may be approved by the requester when the settings allow it', async () => {
    const solo = (
      await admin.post('/api/records/exceptions', {
        title: 'Small team',
        data: { description: 'x', reason: 'y', valid_until: day(20) },
      })
    ).body;
    await admin.post('/api/links', { a: solo.id, b: (await control('A.8.5')).id, relation: 'exempts' });
    expect((await admin.post(`/api/exceptions/${solo.id}/decision`, { outcome: 'approved' })).status).toBe(403);
    expect((await admin.put('/api/admin/settings', { exceptions: { maxMonths: 6, selfApproval: true } })).status).toBe(
      200,
    );
    expect((await admin.post(`/api/exceptions/${solo.id}/decision`, { outcome: 'approved' })).status).toBe(200);
    await admin.put('/api/admin/settings', { exceptions: { maxMonths: 12, selfApproval: false } });
  });

  it('can be requested through MCP, never approved there', async () => {
    const token = (await admin.post('/api/me/tokens', { name: 'mcp-exc' })).body.token;
    const call = async (name: string, args: object) => {
      const res = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      });
      return JSON.parse(res.body).result;
    };
    const mfa = await control('A.8.5');
    const made = await call('request_exception', {
      title: 'Via MCP',
      description: 'x',
      reason: 'y',
      valid_until: day(30),
      exempts: [mfa.ref],
    });
    const rec = JSON.parse(made.content[0].text);
    expect(rec.status).toBe('requested');
    const links = (await admin.get(`/api/records/exceptions/${rec.id}`)).body.links as any[];
    expect(links.map((l) => l.relation)).toEqual(['exempts']);
    const bad = await call('request_exception', {
      title: 'Wrong',
      description: 'x',
      reason: 'y',
      valid_until: day(30),
      exempts: [rec.ref],
    });
    expect(bad.isError).toBe(true);
    const updated = await call('update_record', { record: rec.ref, status: 'approved' });
    expect(updated.isError).toBe(true);
  });
});

describe('context of the organisation', () => {
  it('reports what is missing for the ISMS as a whole', async () => {
    const checks = (await admin.get('/api/checks')).body;
    const codes = checks.system.map((f: any) => f.code);
    expect(codes).toEqual(
      expect.arrayContaining(['isms.no_scope', 'isms.no_issues', 'isms.no_parties', 'isms.no_obligations']),
    );
    expect(checks.system[0].severity).toBe('high');
    const { client: auditor } = await userWithRole(app, admin, 'Auditor', 'ctx-auditor@test.example');
    expect((await auditor.get('/api/records/obligations')).status).toBe(200);
    expect((await auditor.post('/api/records/obligations', { title: 'x' })).status).toBe(403);

    const scope = (
      await admin.post('/api/records/policies', {
        title: 'Scope of the ISMS',
        data: { doc_type: 'scope', version: '1.0' },
      })
    ).body;
    expect((await admin.get('/api/checks')).body.system.map((f: any) => f.code)).toContain('isms.no_scope');
    await publish(admin, 'policies', scope.id);
    await admin.post('/api/records/context_issues', { title: 'Skills shortage', data: { kind: 'external' } });
    await admin.post('/api/records/interested_parties', {
      title: 'Customers',
      data: { kind: 'customer', needs: 'Confidentiality.' },
    });
    // Training has its own system check (0.32), tested in campaigns.test.ts.
    const left = (await admin.get('/api/checks')).body.system
      .map((f: any) => f.code)
      .filter((c: string) => c !== 'isms.no_awareness');
    expect(left).toEqual(['isms.no_obligations']);
  });

  it('imports the starter obligations once and checks the framework key', async () => {
    const list = (await admin.get('/api/obligations/starter')).body;
    expect(list.items.length).toBeGreaterThan(5);
    const first = await admin.post('/api/obligations/starter', {});
    expect(first.body.added).toBe(list.items.length);
    expect((await admin.post('/api/obligations/starter', {})).body.added).toBe(0);
    expect(
      (await admin.get('/api/checks')).body.system.filter((f: any) => f.code !== 'isms.no_awareness'),
    ).toHaveLength(0);
    expect(
      (await admin.post('/api/records/obligations', { title: 'Bad key', data: { framework_key: 'no-such-thing' } }))
        .status,
    ).toBe(400);
    const dsg = ((await admin.get('/api/records/obligations?q=DSG')).body.items as any[]).find(
      (o) => o.data.framework_key === 'revdsg',
    );
    expect(dsg).toBeTruthy();
    const cov = (await admin.get(`/api/obligations/${dsg.id}/coverage`)).body;
    expect(cov.key).toBe('revdsg');
    expect(cov.applicable).toBeGreaterThan(0);
    await admin.patch(`/api/records/obligations/${dsg.id}`, {
      status: 'applicable',
      data: { compliance: 'not_compliant' },
    });
    const codes = (await admin.get(`/api/records/obligations/${dsg.id}/check`)).body.map((f: any) => f.code);
    expect(codes).toEqual(expect.arrayContaining(['obligation.not_compliant', 'obligation.no_measure']));
  });
});
