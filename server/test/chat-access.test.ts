import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { login, setup, userWithRole, type Client } from './helpers.js';
import { setTestCompletion } from '../src/services/ai.js';

let app: FastifyInstance;
let admin: Client;

beforeAll(async () => {
  ({ app, admin } = await setup());
});
afterAll(async () => {
  setTestCompletion(null);
  await app.close();
});

describe('who gets the AI chat', () => {
  it('goes by the permission ai.chat', async () => {
    const chatOf = async (c: Client) => (await c.get('/api/integrations')).body.ai.chat;
    const person = async (email: string, body: object) => {
      const res = await admin.post('/api/admin/users', {
        email,
        name: email,
        password: 'another-long-password',
        ...body,
      });
      expect(res.status).toBe(201);
      return { id: res.body.id as string, client: await login(app, email, 'another-long-password') };
    };
    // Without an AI connection there is no chat for anybody: the navigation leaves it out.
    expect(await chatOf(admin)).toBe(false);
    await admin.put('/api/admin/settings', {
      ai: { provider: 'openai', apiKey: 'sk-test', model: 'gpt-test', shareContext: true },
    });
    setTestCompletion(async () => 'Nothing is open.');
    expect(await chatOf(admin)).toBe(true);

    // The permission is in the catalogue of the role editor, and every role there was before it came holds it.
    expect((await admin.get('/api/meta')).body.permissions.map((p: any) => p.key)).toContain('ai.chat');
    const roles = (await admin.get('/api/admin/roles')).body as any[];
    for (const name of ['ISMS Manager', 'Contributor', 'Auditor', 'Employee'])
      expect(roles.find((r) => r.name === name).permissions).toContain('ai.chat');
    expect(await chatOf((await userWithRole(app, admin, 'Employee')).client)).toBe(true);

    // A role made afterwards has the chat only when it is ticked.
    const role = await admin.post('/api/admin/roles', {
      name: 'Asset reader',
      permissions: ['assets.read', 'assets.update'],
    });
    expect(role.status).toBe(201);
    const reader = await person('reader@test.example', { roleIds: [role.body.id] });
    expect(await chatOf(reader.client)).toBe(false);
    expect((await reader.client.post('/api/ai/ask', { question: 'Anything open?' })).status).toBe(403);
    expect((await reader.client.post('/api/ai/ask', { question: 'Change it', allowChanges: true })).status).toBe(403);
    // The permission is about the chat. Text help on a field stays.
    expect((await reader.client.get('/api/integrations')).body.ai.enabled).toBe(true);

    // Through a group: the group carries a role that holds nothing but the chat.
    const chatRole = await admin.post('/api/admin/roles', { name: 'AI chat', permissions: ['ai.chat'] });
    const group = await admin.post('/api/admin/groups', {
      name: 'Chat users',
      roleIds: [chatRole.body.id],
      memberIds: [reader.id],
    });
    expect(group.status).toBe(201);
    expect(await chatOf(reader.client)).toBe(true);
    expect((await reader.client.post('/api/ai/ask', { question: 'Anything open?' })).status).toBe(200);
    expect((await admin.del(`/api/admin/groups/${group.body.id}`)).status).toBe(200);
    expect(await chatOf(reader.client)).toBe(false);

    // Taken from a role, the chat is gone for the people who have only that role.
    const auditor = await userWithRole(app, admin, 'Auditor');
    expect(await chatOf(auditor.client)).toBe(true);
    const auditorRole = roles.find((r) => r.name === 'Auditor');
    expect(
      (
        await admin.patch(`/api/admin/roles/${auditorRole.id}`, {
          permissions: auditorRole.permissions.filter((p: string) => p !== 'ai.chat'),
        })
      ).status,
    ).toBe(200);
    expect(await chatOf(auditor.client)).toBe(false);
    expect((await auditor.client.post('/api/ai/ask', { question: 'Anything open?' })).status).toBe(403);
  });
});
