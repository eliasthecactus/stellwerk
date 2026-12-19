import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { all, run } from '../src/db.js';
import { safeNext } from '../src/auth.js';
import { addDays } from '../src/services/assurance.js';
import { sendDigests, sendReminders } from '../src/services/reminders.js';

// Regressions for the findings of the review of 0.9.0.
const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

describe('review findings', () => {
  let app: FastifyInstance;
  let admin: Client;
  beforeAll(async () => { ({ app, admin } = await setup()); });
  afterAll(async () => { await shutdown(app); });

  it('links reminder mails to the page that exists', async () => {
    const owner = await userWithRole(app, admin, 'Contributor', 'due@test.example');
    await admin.post('/api/records/tasks', { title: 'Soon', owner_id: owner.id, data: { due_date: day(2) } });
    expect(sendReminders()).toBe(1);
    expect(sendDigests(new Date(), true)).toBeGreaterThan(0);
    const texts = all<{ text: string }>("SELECT text FROM outbox WHERE recipient = 'due@test.example' AND text LIKE '%Open my work%'").map((m) => m.text);
    expect(texts.length).toBe(2);
    for (const text of texts) {
      expect(text).toContain('http://isms.test/work');
      expect(text).not.toContain('/my-work');
    }
  });

  it('only returns to a path inside the application after signing in', () => {
    expect(safeNext('/m/risks/abc?tab=history')).toBe('/m/risks/abc?tab=history');
    for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '/login?next=/x', '/api/auth/logout', '/a\nb', undefined, 7, '']) expect(safeNext(bad)).toBe('/');
  });

  it('tests a control again within 30 days when a second test on the same day fails', async () => {
    const c = (await admin.post('/api/records/controls', { title: 'Restore test', status: 'implemented', data: { test_frequency: 'annual' } })).body;
    expect((await admin.post(`/api/controls/${c.id}/evidence`, { result: 'pass', description: 'Morning run.' })).status).toBe(201);
    const today = new Date().toISOString().slice(0, 10);
    let control = (await admin.get(`/api/records/controls/${c.id}`)).body;
    expect(control.data.next_test > addDays(today, 300)).toBe(true);
    const failed = (await admin.post(`/api/controls/${c.id}/evidence`, { result: 'fail', description: 'Afternoon run.' })).body;
    control = (await admin.get(`/api/records/controls/${c.id}`)).body;
    expect(control.data.assurance).toBe('failed');
    expect(control.data.next_test).toBe(addDays(today, 30));
    // The failed test is withdrawn: the passed one counts again, and so does its interval.
    await admin.patch(`/api/records/evidence/${failed.id}`, { status: 'withdrawn' });
    control = (await admin.get(`/api/records/controls/${c.id}`)).body;
    expect(control.data.assurance).toBe('proven');
    expect(control.data.next_test > addDays(today, 300)).toBe(true);
  });

  it('keeps open tasks in "My work" for somebody who owns hundreds of records', async () => {
    const busy = await userWithRole(app, admin, 'Contributor', 'busy@test.example');
    const ts = new Date().toISOString();
    for (let i = 0; i < 320; i++) run("INSERT INTO records (id, module, ref, title, status, owner_id, data, created_at, updated_at) VALUES (?, 'assets', ?, ?, ?, ?, '{}', ?, ?)", `bulk-${i}`, `BULK-${i}`, `Asset ${i}`, i < 10 ? 'retired' : 'active', busy.id, ts, ts);
    const task = (await admin.post('/api/records/tasks', { title: 'Do not lose me', owner_id: busy.id, data: { due_date: day(1) } })).body;
    await admin.post('/api/records/tasks', { title: 'Finished', owner_id: busy.id, status: 'done' });
    const work = (await busy.client.get('/api/my-work')).body;
    expect(work.tasks.map((t: any) => t.id)).toEqual([task.id]);
    expect(work.tasksTotal).toBe(1);
    expect(work.owned).toHaveLength(300);
    expect(work.ownedTotal).toBe(310);
    expect(work.owned.every((r: any) => r.status === 'active')).toBe(true);
  });
});
