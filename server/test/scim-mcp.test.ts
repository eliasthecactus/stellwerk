import tls from 'node:tls';
import { serverCertificatePem } from '../src/services/tls.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { client, login, setup, type Client } from './helpers.js';
import { loadUser } from '../src/auth.js';

let app: FastifyInstance;
let admin: Client;

beforeAll(async () => {
  ({ app, admin } = await setup());
});
afterAll(async () => {
  await app.close();
});

describe('SCIM provisioning', () => {
  let scim: Client;
  let userId: string;
  let groupId: string;

  it('is off by default and needs its own token', async () => {
    expect((await client(app).get('/scim/v2/Users')).status).toBe(404);
    await admin.put('/api/admin/settings', { scim: { enabled: true } });
    expect((await client(app).get('/scim/v2/Users')).status).toBe(401);
    const personal = (await admin.post('/api/me/tokens', { name: 'personal' })).body.token;
    expect((await client(app, { authorization: `Bearer ${personal}` }).get('/scim/v2/Users')).status).toBe(401);
    const token = (await admin.post('/api/admin/scim-tokens', { name: 'Entra' })).body.token;
    scim = client(app, { authorization: `Bearer ${token}`, 'content-type': 'application/scim+json' });
    // A SCIM token must not open the normal API.
    expect((await client(app, { authorization: `Bearer ${token}` }).get('/api/me')).status).toBe(401);
    const cfg = await scim.get('/scim/v2/ServiceProviderConfig');
    expect(cfg.body.patch.supported).toBe(true);
    expect(cfg.headers['content-type']).toContain('application/scim+json');
  });

  it('creates and finds users', async () => {
    const empty = await scim.get('/scim/v2/Users?filter=' + encodeURIComponent('userName eq "lea@corp.example"'));
    expect(empty.body.totalResults).toBe(0);
    const res = await scim.post(
      '/scim/v2/Users',
      JSON.stringify({
        schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
        userName: 'Lea@Corp.Example',
        externalId: 'lea-ext',
        active: true,
        name: { givenName: 'Lea', familyName: 'Meier' },
        emails: [{ primary: true, type: 'work', value: 'lea@corp.example' }],
      }),
    );
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      userName: 'lea@corp.example',
      displayName: 'Lea Meier',
      active: true,
      externalId: 'lea-ext',
    });
    userId = res.body.id;
    expect((await scim.post('/scim/v2/Users', JSON.stringify({ userName: 'lea@corp.example' }))).status).toBe(409);
    const found = await scim.get('/scim/v2/Users?filter=' + encodeURIComponent('externalId eq "lea-ext"'));
    expect(found.body.Resources[0].id).toBe(userId);
    expect((await scim.get('/scim/v2/Users?filter=' + encodeURIComponent('title co "x"'))).status).toBe(400);
  });

  it('assigns roles through a provisioned group', async () => {
    const res = await scim.post(
      '/scim/v2/Groups',
      JSON.stringify({ displayName: 'SG-ISMS-Managers', externalId: 'grp-ext', members: [] }),
    );
    expect(res.status).toBe(201);
    groupId = res.body.id;
    const roles = (await admin.get('/api/admin/roles')).body as any[];
    await admin.patch(`/api/admin/groups/${groupId}`, { roleIds: [roles.find((r) => r.name === 'ISMS Manager').id] });

    const add = await scim.patch(
      `/scim/v2/Groups/${groupId}`,
      JSON.stringify({
        schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
        Operations: [{ op: 'Add', path: 'members', value: [{ value: userId }] }],
      }),
    );
    expect(add.status).toBe(204);
    expect(loadUser(userId, 'session')!.permissions).toContain('risks.*');
    expect((await scim.get(`/scim/v2/Groups/${groupId}`)).body.members.map((m: any) => m.value)).toEqual([userId]);
    expect((await scim.get(`/scim/v2/Groups/${groupId}?excludedAttributes=members`)).body.members).toBeUndefined();

    await scim.patch(
      `/scim/v2/Groups/${groupId}`,
      JSON.stringify({ Operations: [{ op: 'Remove', path: `members[value eq "${userId}"]` }] }),
    );
    expect(loadUser(userId, 'session')!.permissions).toEqual([]);
    await scim.patch(
      `/scim/v2/Groups/${groupId}`,
      JSON.stringify({
        Operations: [{ op: 'replace', value: { displayName: 'SG-ISMS-Leads', members: [{ value: userId }] } }],
      }),
    );
    expect(
      (await scim.get('/scim/v2/Groups?filter=' + encodeURIComponent('displayName eq "SG-ISMS-Leads"'))).body
        .totalResults,
    ).toBe(1);
  });

  it('disables users the way Entra does and blocks their access', async () => {
    const res = await scim.patch(
      `/scim/v2/Users/${userId}`,
      JSON.stringify({
        Operations: [
          { op: 'Replace', path: 'active', value: 'False' },
          { op: 'Replace', path: 'name.familyName', value: 'Meier-Roth' },
        ],
      }),
    );
    expect(res.body).toMatchObject({ active: false, displayName: 'Lea Meier-Roth' });
    expect(loadUser(userId, 'session')).toBeNull();
    const again = await scim.patch(
      `/scim/v2/Users/${userId}`,
      JSON.stringify({ Operations: [{ op: 'replace', value: { active: true } }] }),
    );
    expect(again.body.active).toBe(true);
    expect((await scim.del(`/scim/v2/Users/${userId}`)).status).toBe(204);
    expect((await scim.get(`/scim/v2/Users/${userId}`)).body.active).toBe(false);
    expect((await scim.get('/scim/v2/Users/unknown')).status).toBe(404);
  });

  it('adopts a local account with the same address', async () => {
    const local = (
      await admin.post('/api/admin/users', {
        email: 'exists@corp.example',
        name: 'Existing',
        password: 'another-long-password',
      })
    ).body;
    const res = await scim.post(
      '/scim/v2/Users',
      JSON.stringify({ userName: 'exists@corp.example', displayName: 'Existing Person', externalId: 'x1' }),
    );
    expect(res.status).toBe(201);
    expect(res.body.id).toBe(local.id);
  });
});

describe('MCP endpoint', () => {
  let token: string;
  const rpc = (body: object, auth = token) =>
    client(app, auth ? { authorization: `Bearer ${auth}` } : {}).post('/mcp', body);

  beforeAll(async () => {
    token = (await admin.post('/api/me/tokens', { name: 'assistant' })).body.token;
  });

  it('requires a token and ignores browser sessions', async () => {
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, '')).status).toBe(401);
    expect((await admin.post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401);
  });

  it('speaks JSON-RPC', async () => {
    const init = await rpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } },
    });
    expect(init.body.result).toMatchObject({ protocolVersion: '2025-03-26', serverInfo: { name: 'stellwerk' } });
    expect((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
    expect((await rpc({ jsonrpc: '2.0', id: 2, method: 'nope' })).body.error.code).toBe(-32601);
    const list = await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    expect(list.body.result.tools.map((t: any) => t.name)).toEqual(
      expect.arrayContaining([
        'list_modules',
        'search_records',
        'create_record',
        'link_records',
        'run_workflow',
        'send_form',
      ]),
    );
  });

  it('works with the official MCP client over HTTP', async () => {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address() as { port: number };
    // The server speaks HTTPS with its self-signed certificate, which is made for 127.0.0.1 too.
    (tls as any).setDefaultCACertificates([...(tls as any).getCACertificates('default'), serverCertificatePem()]);
    const transport = new StreamableHTTPClientTransport(new URL(`https://127.0.0.1:${address.port}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    });
    const mcp = new McpClient({ name: 'test', version: '1.0.0' });
    await mcp.connect(transport);
    const { tools } = await mcp.listTools();
    expect(tools.length).toBeGreaterThan(8);

    const call = async (name: string, args: object) => {
      const res: any = await mcp.callTool({ name, arguments: args as any });
      return { isError: res.isError, value: res.isError ? res.content[0].text : JSON.parse(res.content[0].text) };
    };
    const created = await call('create_record', {
      module: 'incidents',
      title: 'Reported by the assistant',
      data: { type: 'near_miss', severity: 'low', description: 'Ladder left unsecured.' },
    });
    expect(created.value.ref).toMatch(/^INC-/);
    const risk = await call('create_record', {
      module: 'risks',
      title: 'Falls from height',
      data: { likelihood: 2, impact: 5 },
    });
    expect(risk.value.data.score).toBe(10);
    expect(
      (await call('link_records', { from: created.value.ref, to: risk.value.ref, relation: 'related' })).value.relation,
    ).toBe('related');
    expect((await call('update_record', { record: risk.value.ref, status: 'assessed' })).value.status).toBe('assessed');
    const got = await call('get_record', { record: risk.value.ref });
    expect(got.value.links[0].ref).toBe(created.value.ref);
    expect((await call('search_records', { module: 'risks', search: 'height' })).value.total).toBe(1);
    expect((await call('isms_overview', {})).value.topRisks[0].score).toBe(10);
    const invalid = await call('create_record', { module: 'risks', title: 'Bad', data: { likelihood: 7, impact: 1 } });
    expect(invalid.isError).toBe(true);
    expect(invalid.value).toContain('likelihood');
    const audit = (await admin.get('/api/admin/audit?action=record.created')).body.items[0];
    expect(audit.actor).toContain('via MCP');
    await mcp.close();
  });

  it('applies the permissions of the token owner', async () => {
    const roles = (await admin.get('/api/admin/roles')).body as any[];
    await admin.post('/api/admin/users', {
      email: 'limited@test.example',
      name: 'Limited',
      password: 'another-long-password',
      roleIds: [roles.find((r) => r.name === 'Employee').id],
    });
    const limited = await login(app, 'limited@test.example', 'another-long-password');
    const t = (await limited.post('/api/me/tokens', { name: 'mine' })).body.token;
    const res = await rpc(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'search_records', arguments: { module: 'risks' } },
      },
      t,
    );
    expect(res.body.result.isError).toBe(true);
    const ok = await rpc(
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'create_record',
          arguments: { module: 'incidents', title: 'Mine', data: { type: 'other', severity: 'low', description: 'x' } },
        },
      },
      t,
    );
    expect(ok.body.result.isError).toBe(false);
  });
});
