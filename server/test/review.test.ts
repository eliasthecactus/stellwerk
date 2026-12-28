import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { config } from '../src/config.js';
import { sha256 } from '../src/crypto.js';
import { publish, setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { all, one, run } from '../src/db.js';
import { safeNext } from '../src/auth.js';
import { addDays, expireEvidence } from '../src/services/assurance.js';
import { sendDigests, sendReminders } from '../src/services/reminders.js';
import { nextDue } from '../src/services/recurrence.js';
import { lastPeriod, runDueReports } from '../src/services/reportSchedules.js';
import { settle } from '../src/services/events.js';
import { nextReview, startReassessments } from '../src/services/supplierCycle.js';

// Regressions for the findings of the review of 0.9.0.
// The server counts days on two clocks, and a test has to take the one of the code it checks. Review cycles,
// evidence and reports go by the day in UTC (`today()` in assurance.ts): that is `day`. Reminders, what is due in
// "my work", absences and report schedules go by the day of the server's own clock (`localDay` in absence.ts): that
// is `localDay`. The two differ for the hours around midnight by which the time zone is off UTC.
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const localDay = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

describe('review findings', () => {
  let app: FastifyInstance;
  let admin: Client;
  beforeAll(async () => {
    ({ app, admin } = await setup());
  });
  afterAll(async () => {
    await shutdown(app);
  });

  it('links reminder mails to the page that exists', async () => {
    const owner = await userWithRole(app, admin, 'Contributor', 'due@test.example');
    await admin.post('/api/records/tasks', { title: 'Soon', owner_id: owner.id, data: { due_date: localDay(2) } });
    expect(sendReminders()).toBe(1);
    expect(sendDigests(new Date(), true)).toBeGreaterThan(0);
    const texts = all<{ text: string }>(
      "SELECT text FROM outbox WHERE recipient = 'due@test.example' AND text LIKE '%Open my work%'",
    ).map((m) => m.text);
    expect(texts.length).toBe(2);
    for (const text of texts) {
      expect(text).toContain('http://isms.test/work');
      expect(text).not.toContain('/my-work');
    }
  });

  it('only returns to a path inside the application after signing in', () => {
    expect(safeNext('/m/risks/abc?tab=history')).toBe('/m/risks/abc?tab=history');
    for (const bad of [
      '//evil.example',
      '/\\evil.example',
      'https://evil.example',
      'javascript:alert(1)',
      '/login?next=/x',
      '/api/auth/logout',
      '/a\nb',
      undefined,
      7,
      '',
    ])
      expect(safeNext(bad)).toBe('/');
  });

  it('tests a control again within 30 days when a second test on the same day fails', async () => {
    const c = (
      await admin.post('/api/records/controls', {
        title: 'Restore test',
        status: 'implemented',
        data: { test_frequency: 'annual' },
      })
    ).body;
    expect(
      (await admin.post(`/api/controls/${c.id}/evidence`, { result: 'pass', description: 'Morning run.' })).status,
    ).toBe(201);
    const today = new Date().toISOString().slice(0, 10);
    let control = (await admin.get(`/api/records/controls/${c.id}`)).body;
    expect(control.data.next_test > addDays(today, 300)).toBe(true);
    const failed = (
      await admin.post(`/api/controls/${c.id}/evidence`, { result: 'fail', description: 'Afternoon run.' })
    ).body;
    control = (await admin.get(`/api/records/controls/${c.id}`)).body;
    expect(control.data.assurance).toBe('failed');
    expect(control.data.next_test).toBe(addDays(today, 30));
    // The failed test is withdrawn: the passed one counts again, and so does its interval.
    await admin.patch(`/api/records/evidence/${failed.id}`, { status: 'withdrawn' });
    control = (await admin.get(`/api/records/controls/${c.id}`)).body;
    expect(control.data.assurance).toBe('proven');
    expect(control.data.next_test > addDays(today, 300)).toBe(true);
  });

  it('finishes a run with the steps it started with when the workflow is edited meanwhile', async () => {
    const me = (await admin.get('/api/me')).body;
    const steps = [
      { type: 'add_comment', body: 'Started' },
      { type: 'approval', title: 'Approve {{record.ref}}', approver: `user:${me.id}` },
      { type: 'add_comment', body: 'Finished as planned' },
    ];
    const wf = (
      await admin.post('/api/workflows', {
        name: 'Edited while waiting',
        definition: { trigger: { type: 'manual' }, conditions: [], steps },
      })
    ).body;
    const task = (await admin.post('/api/records/tasks', { title: 'Needs a decision' })).body;
    expect((await admin.post(`/api/workflows/${wf.id}/run`, { recordId: task.ref })).body.status).toBe('waiting');
    expect((await admin.get(`/api/workflows/${wf.id}`)).body.waiting).toBe(1);

    // Somebody puts a step in front while the approval is open. With the old step position this run would decide twice.
    const edited = [
      { type: 'add_comment', body: 'New first step' },
      steps[0],
      steps[1],
      { type: 'set_field', field: 'status', value: 'cancelled' },
    ];
    expect(
      (
        await admin.put(`/api/workflows/${wf.id}`, {
          definition: { trigger: { type: 'manual' }, conditions: [], steps: edited },
        })
      ).status,
    ).toBe(200);

    const approval = (await admin.get('/api/my-work')).body.approvals.find((a: any) => a.record_id === task.id);
    expect((await admin.post(`/api/approvals/${approval.id}/decide`, { decision: 'approved' })).status).toBe(200);
    const after = (await admin.get(`/api/records/tasks/${task.id}`)).body;
    expect(after.status).toBe('open');
    expect(after.comments.map((c: any) => c.body)).toContain('Finished as planned');
    expect(after.comments.map((c: any) => c.body)).not.toContain('New first step');
    expect((await admin.get('/api/my-work')).body.approvals.some((a: any) => a.record_id === task.id)).toBe(false);
    const runs = (await admin.get(`/api/workflows/${wf.id}/runs?limit=1`)).body;
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe('completed');

    // A new run follows the edited workflow.
    const next = (await admin.post('/api/records/tasks', { title: 'Later' })).body;
    await admin.post(`/api/workflows/${wf.id}/run`, { recordId: next.ref });
    expect((await admin.get(`/api/records/tasks/${next.id}`)).body.comments.map((c: any) => c.body)).toContain(
      'New first step',
    );
  });

  it('keeps open tasks in "My work" for somebody who owns hundreds of records', async () => {
    const busy = await userWithRole(app, admin, 'Contributor', 'busy@test.example');
    const ts = new Date().toISOString();
    for (let i = 0; i < 320; i++)
      run(
        "INSERT INTO records (id, module, ref, title, status, owner_id, data, created_at, updated_at) VALUES (?, 'assets', ?, ?, ?, ?, '{}', ?, ?)",
        `bulk-${i}`,
        `BULK-${i}`,
        `Asset ${i}`,
        i < 10 ? 'retired' : 'active',
        busy.id,
        ts,
        ts,
      );
    const task = (
      await admin.post('/api/records/tasks', { title: 'Do not lose me', owner_id: busy.id, data: { due_date: day(1) } })
    ).body;
    await admin.post('/api/records/tasks', { title: 'Finished', owner_id: busy.id, status: 'done' });
    const work = (await busy.client.get('/api/my-work')).body;
    expect(work.tasks.map((t: any) => t.id)).toEqual([task.id]);
    expect(work.tasksTotal).toBe(1);
    expect(work.owned).toHaveLength(300);
    expect(work.ownedTotal).toBe(310);
    expect(work.owned.every((r: any) => r.status === 'active')).toBe(true);
  });
  it('puts a deleted record back with everything that belongs to it, and removes it for good only for administrators', async () => {
    const risk = (
      await admin.post('/api/records/risks', { title: 'Deleted by mistake', data: { likelihood: 3, impact: 3 } })
    ).body;
    const asset = (await admin.post('/api/records/tasks', { title: 'Patch the file server' })).body;
    await admin.post(`/api/records/risks/${risk.id}/comments`, { body: 'Keep me' });
    const linked = await admin.post('/api/links', { a: risk.id, b: asset.id, relation: 'affects' });
    expect(linked.body.id, JSON.stringify(linked.body)).toBeTruthy();
    expect((await admin.del(`/api/records/risks/${risk.id}`)).status).toBe(200);
    expect((await admin.get(`/api/records/risks/${risk.id}`)).status).toBe(404);
    expect((await admin.get(`/api/records/tasks/${asset.id}`)).body.links).toHaveLength(0);

    const bin = (await admin.get('/api/recycle-bin')).body;
    expect(bin.can.purge).toBe(true);
    expect(bin.items.find((r: any) => r.id === risk.id)).toMatchObject({
      ref: risk.ref,
      module: 'risks',
      deleted_by: 'Administrator',
    });

    // A contributor may not delete, so the bin is empty for them and they can neither restore nor purge.
    const other = await userWithRole(app, admin, 'Contributor', 'nobin@test.example');
    expect((await other.client.get('/api/recycle-bin')).body.items).toEqual([]);
    expect((await other.client.post(`/api/recycle-bin/${risk.id}/restore`)).status).toBe(404);
    expect((await other.client.del(`/api/recycle-bin/${risk.id}`)).status).toBe(403);
    // A record that is not deleted is not in the bin.
    expect((await admin.post(`/api/recycle-bin/${asset.id}/restore`)).status).toBe(404);

    expect((await admin.post(`/api/recycle-bin/${risk.id}/restore`)).status).toBe(200);
    const back = (await admin.get(`/api/records/risks/${risk.id}`)).body;
    expect(back.comments.map((c: any) => c.body)).toEqual(['Keep me']);
    expect(back.links.map((l: any) => l.record.id)).toEqual([asset.id]);
    expect((await admin.get(`/api/records/risks/${risk.id}/activity`)).body.map((a: any) => a.action)).toEqual(
      expect.arrayContaining(['record.deleted', 'record.restored']),
    );

    await admin.del(`/api/records/risks/${risk.id}`);
    expect((await admin.del(`/api/recycle-bin/${risk.id}`)).status).toBe(200);
    expect((await admin.get('/api/recycle-bin')).body.items.some((r: any) => r.id === risk.id)).toBe(false);
    expect(one('SELECT 1 AS x FROM records WHERE id = ?', risk.id)).toBeFalsy();
    expect(one('SELECT 1 AS x FROM comments WHERE record_id = ?', risk.id)).toBeFalsy();
    expect(
      one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM audit_log WHERE entity_id = ? AND action = 'record.purged'",
        risk.id,
      )!.n,
    ).toBe(1);
  });

  it('counts evidence again for its control once it is restored', async () => {
    const c = (
      await admin.post('/api/records/controls', {
        title: 'Backup check',
        status: 'implemented',
        data: { test_frequency: 'annual' },
      })
    ).body;
    const e = (await admin.post(`/api/controls/${c.id}/evidence`, { result: 'pass', description: 'Restore worked.' }))
      .body;
    const state = async () => (await admin.get(`/api/records/controls/${c.id}`)).body.data.assurance;
    expect(await state()).toBe('proven');
    await admin.del(`/api/records/evidence/${e.id}`);
    expect(await state()).toBe('missing');
    await admin.post(`/api/recycle-bin/${e.id}/restore`);
    expect(await state()).toBe('proven');
  });

  it('refuses to overwrite a field somebody else changed in the meantime, and lets changes to other fields add up', async () => {
    const made = (
      await admin.post('/api/records/risks', {
        title: 'Shared risk',
        data: { likelihood: 2, impact: 2, description: 'First' },
      })
    ).body;
    const url = `/api/records/risks/${made.id}`;
    const base = (await admin.get(url)).body.version;
    expect(base).toBeGreaterThan(0);

    // Somebody else saves the description and the status while the first editor still has the form open.
    const second = (await admin.patch(url, { status: 'assessed', data: { description: 'Second' }, base_version: base }))
      .body;
    expect(second.version).toBeGreaterThan(base);

    // A different field: no conflict, and the other change stays.
    expect((await admin.patch(url, { data: { impact: 4 }, base_version: base })).status).toBe(200);
    const merged = (await admin.get(url)).body;
    expect(merged.data).toMatchObject({ impact: 4, description: 'Second' });

    // The same field: refused, with who changed it and to what. Nothing is saved, not even the other field of this call.
    const refused = await admin.patch(url, { title: 'Renamed', data: { description: 'Mine' }, base_version: base });
    expect(refused.status).toBe(409);
    expect(refused.body.details).toMatchObject({
      conflict: true,
      fields: [{ key: 'description', by: 'Administrator', theirs: 'Second' }],
    });
    expect((await admin.get(url)).body).toMatchObject({ title: 'Shared risk', data: { description: 'Second' } });

    // From the current version, or without a version (scripts, the API), the change goes through.
    expect(
      (await admin.patch(url, { data: { description: 'Mine' }, base_version: refused.body.details.version })).status,
    ).toBe(200);
    expect((await admin.patch(url, { data: { description: 'Script' } })).status).toBe(200);
    expect((await admin.patch(url, { title: 'x', base_version: 'abc' })).status).toBe(400);
    // The reports below count the risks that exist.
    await admin.del(url);
    await admin.del(`/api/recycle-bin/${made.id}`);
  });

  it('follows a recurring task that is done with the next one, once, and not when it is cancelled', async () => {
    const control = (await admin.post('/api/records/controls', { title: 'Access review', status: 'implemented' })).body;
    const first = (
      await admin.post('/api/records/tasks', {
        title: 'Review access rights',
        data: { description: 'All systems', priority: 'high', due_date: '2020-01-31', recurrence: 'monthly' },
      })
    ).body;
    await admin.post('/api/links', { a: first.id, b: control.id, relation: 'related' });
    const followers = async (id: string) =>
      (await admin.get(`/api/records/tasks/${id}`)).body.links
        .filter((l: any) => l.record.module === 'tasks')
        .map((l: any) => l.record);

    await admin.patch(`/api/records/tasks/${first.id}`, { status: 'in_progress' });
    expect(await followers(first.id)).toHaveLength(0);
    await admin.patch(`/api/records/tasks/${first.id}`, { status: 'done' });
    await settle();
    const [next] = await followers(first.id);
    const made = (await admin.get(`/api/records/tasks/${next.id}`)).body;
    expect(made).toMatchObject({
      title: 'Review access rights',
      status: 'open',
      data: { description: 'All systems', priority: 'high', recurrence: 'monthly' },
    });
    // Passed dates are skipped, and the day of the month is kept where the month has it.
    const today = new Date().toISOString().slice(0, 10);
    expect(made.data.due_date > today).toBe(true);
    expect(nextDue('2020-01-31', 'monthly', '2020-02-10')).toBe('2020-02-29');
    expect(nextDue('2020-01-31', 'monthly', '2020-03-01')).toBe('2020-03-31');
    expect(nextDue('2020-01-06', 'weekly', '2020-01-06')).toBe('2020-01-13');
    expect(nextDue(null, 'yearly', '2020-05-05')).toBe('2021-05-05');
    expect(nextDue('2020-01-31', '', '2020-02-10')).toBeNull();
    // The series keeps the day it started with: after a February on the 28th, March is the 31st again.
    expect(nextDue('2021-02-28', 'monthly', '2021-02-28', '2021-01-31')).toBe('2021-03-31');
    expect(nextDue('2021-02-28', 'monthly', '2021-02-28')).toBe('2021-03-28');
    expect(nextDue('2021-04-30', 'monthly', '2021-04-12', '2021-01-31')).toBe('2021-05-31');
    // Closed early: the follower is the next date, not the same one again.
    expect(nextDue('2021-02-28', 'monthly', '2021-02-10', '2021-01-31')).toBe('2021-03-31');
    // A due date moved by hand starts a new rhythm.
    expect(nextDue('2021-02-15', 'monthly', '2021-02-15', '2021-01-31')).toBe('2021-03-15');
    expect(made.links.map((l: any) => l.record.id).sort()).toEqual([control.id, first.id].sort());

    // A series that starts on the 31st comes back to the 31st after February, task after task.
    const year = new Date().getFullYear() + 2;
    let task = (
      await admin.post('/api/records/tasks', {
        title: 'Month end',
        data: { due_date: `${year}-01-31`, recurrence: 'monthly' },
      })
    ).body;
    const dues: string[] = [];
    for (let i = 0; i < 3; i++) {
      await admin.patch(`/api/records/tasks/${task.id}`, { status: 'done' });
      await settle();
      const seen = task.id;
      const all = await followers(task.id);
      task = (await admin.get(`/api/records/tasks/${all.find((t: any) => t.status === 'open' && t.id !== seen).id}`))
        .body;
      dues.push(task.data.due_date.slice(5));
    }
    expect([dues[0].slice(0, 2), dues[1], dues[2]]).toEqual(['02', '03-31', '04-30']);

    // Reopened and closed again: still one follower.
    await admin.patch(`/api/records/tasks/${first.id}`, { status: 'open' });
    await admin.patch(`/api/records/tasks/${first.id}`, { status: 'done' });
    await settle();
    expect(await followers(first.id)).toHaveLength(1);

    // Cancelling ends the series.
    await admin.patch(`/api/records/tasks/${next.id}`, { status: 'cancelled' });
    await settle();
    expect(await followers(next.id)).toHaveLength(1);
  });

  it('tells people in the notification centre what lands on their desk, and nobody about their own doing', async () => {
    const other = await userWithRole(app, admin, 'Contributor', 'bell@test.example');
    const userId = other.id;
    const feed = async (c: Client = other.client) => (await c.get('/api/notifications')).body;
    expect(await feed()).toEqual({ items: [], unread: 0 });

    const task = (await admin.post('/api/records/tasks', { title: 'Check the firewall rules', owner_id: userId })).body;
    await settle();
    await admin.post(`/api/records/tasks/${task.id}/comments`, { body: 'Please before Friday.' });
    // Their own comment is not news to them, but it is to the person who wrote before.
    await other.client.post(`/api/records/tasks/${task.id}/comments`, { body: 'Will do.' });

    const mine = await feed();
    expect(mine.unread).toBe(2);
    expect(mine.items.map((n: any) => n.kind)).toEqual(['comment', 'assigned']);
    expect(mine.items[1]).toMatchObject({
      ref: task.ref,
      title: 'Check the firewall rules',
      actor: 'Administrator',
      link: `/m/tasks/${task.id}`,
      read_at: null,
    });
    expect((await feed(admin)).items.filter((n: any) => n.ref === task.ref).map((n: any) => n.kind)).toEqual([
      'comment',
    ]);

    // Read one, then all. Nobody can mark somebody else's notifications.
    await admin.post('/api/notifications/read', { ids: [mine.items[0].id] });
    expect((await feed()).unread).toBe(2);
    expect((await other.client.post('/api/notifications/read', { ids: [mine.items[0].id] })).body.unread).toBe(1);
    expect((await other.client.post('/api/notifications/read', {})).body.unread).toBe(0);
    expect((await other.client.post('/api/notifications/read', { ids: 'x' })).status).toBe(400);

    // A purged record takes its notifications with it.
    await admin.del(`/api/records/tasks/${task.id}`);
    await admin.del(`/api/recycle-bin/${task.id}`);
    expect((await feed()).items).toEqual([]);
  });

  it('shows an earlier version of a record against today and brings chosen fields back', async () => {
    const long = 'A long description. '.repeat(30).trim();
    const made = (
      await admin.post('/api/records/tasks', { title: 'First title', data: { description: long, priority: 'low' } })
    ).body;
    const url = `/api/records/tasks/${made.id}`;
    const created = (await admin.get(`${url}/activity`)).body.find((a: any) => a.action === 'record.created').seq;
    await admin.patch(url, { title: 'Second title', data: { description: 'Short now', priority: 'high' } });
    const second = (await admin.get(url)).body.version;
    await admin.patch(url, { status: 'in_progress', data: { priority: 'medium' } });

    // Against today, the version after the second save differs in what the third one changed.
    expect((await admin.get(`${url}/versions/${second}`)).body.fields).toEqual([
      { key: 'status', then: 'open', now: 'in_progress', restorable: true },
      { key: 'priority', then: 'high', now: 'medium', restorable: true },
    ]);
    // The first version knows the long text in full.
    const first = (await admin.get(`${url}/versions/${created}`)).body;
    expect(Object.fromEntries(first.fields.map((f: any) => [f.key, f.then]))).toEqual({
      title: 'First title',
      status: 'open',
      description: long,
      priority: 'low',
    });

    // Only the chosen fields come back, as a new change.
    expect((await admin.post(`${url}/versions/${created}/restore`, { fields: ['description', 'title'] })).status).toBe(
      200,
    );
    const now = (await admin.get(url)).body;
    expect(now).toMatchObject({
      title: 'First title',
      status: 'in_progress',
      data: { description: long, priority: 'medium' },
    });
    const actions = (await admin.get(`${url}/activity`)).body.map((a: any) => a.action);
    expect(actions.slice(0, 2)).toEqual(['record.version_restored', 'record.updated']);

    // A version of another record, nothing to restore, and no right to update.
    expect((await admin.get(`${url}/versions/1`)).status).toBe(404);
    expect((await admin.post(`${url}/versions/${now.version}/restore`, {})).status).toBe(400);
    const reader = await userWithRole(app, admin, 'Auditor', 'reader@test.example');
    expect((await reader.client.get(`${url}/versions/${created}`)).status).toBe(200);
    expect((await reader.client.post(`${url}/versions/${created}/restore`, {})).status).toBe(403);
  });

  it('keeps every saved state of a workflow, restores one, and tries a failed run again from its failed step', async () => {
    const steps = [
      { type: 'add_comment', body: 'Before' },
      { type: 'approval', title: 'Decide {{record.ref}}', approver: 'owner' },
      { type: 'add_comment', body: 'After' },
    ];
    const def = (s: object[]) => ({ trigger: { type: 'manual' }, conditions: [], steps: s });
    const wf = (await admin.post('/api/workflows', { name: 'Versioned', definition: def(steps) })).body;
    const versions = async () => (await admin.get(`/api/workflows/${wf.id}/versions`)).body;
    expect((await versions()).map((v: any) => [v.version, v.current, v.saved_by])).toEqual([
      [1, true, 'Administrator'],
    ]);

    // Switching it off is not a version, a changed step is.
    await admin.put(`/api/workflows/${wf.id}`, { enabled: false });
    expect(await versions()).toHaveLength(1);
    await admin.put(`/api/workflows/${wf.id}`, {
      enabled: true,
      definition: def([{ type: 'add_comment', body: 'Only this' }]),
    });
    expect((await versions()).map((v: any) => v.version)).toEqual([2, 1]);

    // Version 1 comes back as version 3.
    const back = await admin.post(`/api/workflows/${wf.id}/versions/1/restore`, {});
    expect(back.body.definition.steps).toHaveLength(3);
    expect((await versions()).map((v: any) => [v.version, v.note])).toEqual([
      [3, 'Version 1 restored'],
      [2, null],
      [1, null],
    ]);
    expect((await admin.post(`/api/workflows/${wf.id}/versions/9/restore`, {})).status).toBe(404);

    // The approval has nobody to ask: the run fails at the second step.
    const task = (await admin.post('/api/records/tasks', { title: 'Nobody owns me' })).body;
    const started = (await admin.post(`/api/workflows/${wf.id}/run`, { recordId: task.ref })).body;
    expect(started.status).toBe('failed');
    const run = async () => (await admin.get(`/api/workflows/${wf.id}/runs?limit=1`)).body[0];
    expect(await run()).toMatchObject({ id: started.runId, status: 'failed', step_index: 1, version: 3 });

    // With an owner it goes on from there: the first step is not repeated.
    const me = (await admin.get('/api/me')).body;
    await admin.patch(`/api/records/tasks/${task.id}`, { owner_id: me.id });
    expect((await admin.post(`/api/workflow-runs/${started.runId}/retry`, {})).body.status).toBe('waiting');
    expect((await admin.get(`/api/records/tasks/${task.id}`)).body.comments.map((c: any) => c.body)).toEqual([
      'Before',
    ]);
    expect((await run()).log.map((l: any) => l.ok)).toEqual([true, false, true, true]);
    // Only a failed run can be tried again.
    expect((await admin.post(`/api/workflow-runs/${started.runId}/retry`, {})).status).toBe(400);
    await admin.del(`/api/workflows/${wf.id}`);
  });

  it('lets the deputy of somebody who is away decide their approvals and get their reminders, and nobody else', async () => {
    const away = await userWithRole(app, admin, 'Contributor', 'away@test.example');
    const deputy = await userWithRole(app, admin, 'Contributor', 'deputy@test.example');
    const other = await userWithRole(app, admin, 'Contributor', 'bystander@test.example');
    const wf = (
      await admin.post('/api/workflows', {
        name: 'Ask the absent',
        definition: {
          trigger: { type: 'manual' },
          conditions: [],
          steps: [{ type: 'approval', title: 'Sign off {{record.ref}}', approver: `user:${away.id}` }],
        },
      })
    ).body;
    const ask = async () => {
      const task = (await admin.post('/api/records/tasks', { title: 'Needs a decision' })).body;
      await admin.post(`/api/workflows/${wf.id}/run`, { recordId: task.ref });
      return one<{ id: string }>("SELECT id FROM approvals WHERE record_id = ? AND status = 'pending'", task.id)!.id;
    };
    const mine = async (c: Client) => (await c.get('/api/my-work')).body.approvals;

    // Nobody is away: the deputy has nothing to do with it.
    expect((await away.client.patch('/api/me', { deputyId: away.id })).status).toBe(400);
    expect((await away.client.patch('/api/me', { deputyId: deputy.id })).status).toBe(200);
    const first = await ask();
    expect(await mine(deputy.client)).toEqual([]);
    expect((await deputy.client.post(`/api/approvals/${first}/decide`, { decision: 'approved' })).status).toBe(403);

    // An absence that is over changes nothing, one that runs does.
    expect((await away.client.patch('/api/me', { absentFrom: localDay(-10), absentUntil: localDay(-12) })).status).toBe(
      400,
    );
    await away.client.patch('/api/me', { absentFrom: localDay(-10), absentUntil: localDay(-1) });
    expect(await mine(deputy.client)).toEqual([]);
    await admin.patch(`/api/admin/users/${away.id}`, { absentFrom: localDay(-1), absentUntil: localDay(3) });
    expect((await away.client.get('/api/me')).body.absence).toMatchObject({
      absentNow: true,
      deputyName: 'Contributor',
    });
    expect((await deputy.client.get('/api/me')).body.absence.standsInFor).toEqual([
      { id: away.id, name: 'Contributor' },
    ]);
    expect((await mine(deputy.client)).map((a: any) => [a.id, a.on_behalf_of])).toEqual([[first, 'Contributor']]);
    expect(await mine(other.client)).toEqual([]);
    expect((await other.client.post(`/api/approvals/${first}/decide`, { decision: 'approved' })).status).toBe(403);
    expect((await deputy.client.post(`/api/approvals/${first}/decide`, { decision: 'approved' })).status).toBe(200);
    expect(one<{ decided_by: string }>('SELECT decided_by FROM approvals WHERE id = ?', first)!.decided_by).toBe(
      deputy.id,
    );

    // A new approval asks both, and the person who is away can still decide.
    const second = await ask();
    expect(
      (await deputy.client.get('/api/notifications')).body.items.filter((n: any) => n.kind === 'approval'),
    ).toHaveLength(1);
    expect(
      all("SELECT 1 FROM outbox WHERE recipient = 'deputy@test.example' AND subject LIKE 'Approval requested%'"),
    ).toHaveLength(1);
    expect((await away.client.post(`/api/approvals/${second}/decide`, { decision: 'rejected' })).status).toBe(200);

    // The reminder for a record of the absent person goes to the deputy.
    await admin.post('/api/records/tasks', {
      title: 'Due while away',
      owner_id: away.id,
      data: { due_date: localDay(1) },
    });
    sendReminders();
    const reminder = all<{ recipient: string; text: string }>(
      "SELECT recipient, text FROM outbox WHERE text LIKE '%Due while away%' AND subject NOT LIKE 'Assigned%'",
    );
    expect(reminder.map((m) => m.recipient)).toEqual(['deputy@test.example']);
    expect(reminder[0].text).toContain('is away and named you as deputy');
    await admin.del(`/api/workflows/${wf.id}`);
  });

  it('creates a draft report when a calendar period has ended, once, and tells who set it up', async () => {
    expect(lastPeriod('monthly', '2026-03-15', 'de')).toEqual({
      start: '2026-02-01',
      end: '2026-02-28',
      label: 'Februar 2026',
    });
    expect(lastPeriod('quarterly', '2026-01-01', 'en')).toEqual({
      start: '2025-10-01',
      end: '2025-12-31',
      label: 'Q4 2025',
    });
    expect(lastPeriod('half_yearly', '2026-08-02', 'en')).toEqual({
      start: '2026-01-01',
      end: '2026-06-30',
      label: 'H1 2026',
    });
    expect(lastPeriod('yearly', '2026-12-31', 'en')).toEqual({ start: '2025-01-01', end: '2025-12-31', label: '2025' });

    const writer = await userWithRole(app, admin, 'ISMS Manager', 'reports@test.example');
    const type = (await admin.get('/api/report-types')).body[0];
    expect(
      (await writer.client.post('/api/report-schedules', { typeId: type.id, title: 'x', cadence: 'weekly' })).status,
    ).toBe(400);
    const made = await writer.client.post('/api/report-schedules', {
      typeId: type.id,
      title: 'Board report',
      cadence: 'quarterly',
      language: 'en',
    });
    expect(made.status).toBe(201);
    const mine = () =>
      all<{ id: string; title: string; period_start: string; period_end: string; status: string }>(
        'SELECT id, title, period_start, period_end, status FROM reports WHERE schedule_id = ? ORDER BY period_end',
        made.body.id,
      );

    // Nothing for the period that had already ended when the schedule was set up.
    expect(runDueReports(localDay(0))).toEqual([]);
    // The quarter after: one draft, however often the scheduler looks.
    const later = made.body.nextOn;
    expect(runDueReports(later)).toHaveLength(1);
    expect(runDueReports(later)).toEqual([]);
    const [draft] = mine();
    const p = lastPeriod('quarterly', later, 'en');
    expect(draft).toMatchObject({
      title: `Board report ${p.label}`,
      period_start: p.start,
      period_end: p.end,
      status: 'draft',
    });
    expect((await writer.client.get('/api/notifications')).body.items[0]).toMatchObject({
      kind: 'report',
      link: `/reports/${draft.id}`,
      title: draft.title,
    });
    expect((await writer.client.get(`/api/reports/${draft.id}`)).status).toBe(200);
    expect((await writer.client.get('/api/report-schedules')).body[0]).toMatchObject({
      lastReportId: draft.id,
      lastPeriodEnd: p.end,
      owner: 'ISMS Manager',
    });

    // Paused: nothing. Deleted: the report stays.
    await writer.client.patch(`/api/report-schedules/${made.body.id}`, { enabled: false });
    expect(runDueReports('2099-01-01')).toEqual([]);
    expect((await writer.client.del(`/api/report-schedules/${made.body.id}`)).status).toBe(200);
    expect(one('SELECT 1 AS x FROM reports WHERE id = ?', draft.id)).toBeTruthy();
    await admin.del(`/api/reports/${draft.id}`);
  });

  it('packs a framework with its controls, evidence and attached files into one archive', async () => {
    const fw = (
      await admin.post('/api/frameworks', {
        name: 'Package test',
        version: '1',
        requirements: [
          { code: 'P.1', title: 'Backups are tested' },
          { code: 'P.2', title: 'Nothing mapped' },
        ],
      })
    ).body;
    const full = (await admin.get(`/api/frameworks/${fw.id}`)).body;
    const control = (
      await admin.post('/api/records/controls', {
        title: 'Restore test <b>',
        status: 'implemented',
        data: { test_frequency: 'annual' },
      })
    ).body;
    expect(
      (
        await admin.put(`/api/frameworks/${fw.id}/requirements/${full.requirements[0].id}/controls`, {
          controls: [control.id],
        })
      ).status,
    ).toBe(200);
    const ev = (
      await admin.post(`/api/controls/${control.id}/evidence`, {
        result: 'pass',
        description: 'Restored the file server.',
      })
    ).body;
    const content = Buffer.from('restore log, all files back');
    for (const filename of ['log.txt', 'log.txt', '../evil?.txt']) {
      const id = `pkg-${Math.random().toString(36).slice(2)}`;
      fs.writeFileSync(path.join(config.filesDir, id), content);
      run(
        'INSERT INTO attachments (id, record_id, filename, mime, size, sha256, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?)',
        id,
        ev.id,
        filename,
        'text/plain',
        content.length,
        sha256(content),
        null,
        new Date().toISOString(),
      );
    }
    const res = await admin.raw(`/api/frameworks/${fw.id}/evidence-package.zip`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pkg-test-'));
    fs.writeFileSync(path.join(dir, 'p.zip'), res.bytes);
    // A real unpacker reads it, and nothing leaves the folder.
    execFileSync('unzip', ['-q', path.join(dir, 'p.zip'), '-d', path.join(dir, 'out')]);
    const out = (p: string) => path.join(dir, 'out', p);
    expect(fs.readdirSync(out(`files/${ev.ref}`)).sort()).toEqual(['2-log.txt', '__evil_.txt', 'log.txt']);
    expect(fs.readFileSync(out(`files/${ev.ref}/log.txt`))).toEqual(content);
    const html = fs.readFileSync(out('index.html'), 'utf8');
    expect(html).toContain('Restore test &lt;b&gt;');
    expect(html).toContain(`href="files/${ev.ref}/log.txt"`);
    expect(html).toContain('Restored the file server.');
    expect(fs.readFileSync(out('controls.csv'), 'utf8')).toContain(control.ref);
    const manifest = JSON.parse(fs.readFileSync(out('manifest.json'), 'utf8'));
    expect(manifest.counts).toMatchObject({
      requirements: 2,
      controls: 1,
      evidence: 1,
      files: 3,
      notIncluded: 0,
      hiddenRecords: 0,
    });
    for (const f of manifest.files) expect(sha256(fs.readFileSync(out(f.path)))).toBe(f.sha256);
    fs.rmSync(dir, { recursive: true, force: true });

    await admin.del(`/api/frameworks/${fw.id}`);
  });

  it('has the ISMS registers: objectives, impact analyses with checked recovery objectives, corrective actions and the audit programme', async () => {
    const meta = (await admin.get('/api/meta')).body.modules.map((m: any) => m.key);
    expect(meta).toEqual(expect.arrayContaining(['objectives', 'bia', 'corrective_actions', 'audit_programme']));

    const bia = async (data: object) => (await admin.post('/api/records/bia', { title: 'Payroll', data })).body;
    expect((await bia({ mtd_hours: 72, rto_hours: 24, rpo_hours: 4 })).data.objectives_met).toBe('consistent');
    expect((await bia({ mtd_hours: 8, rto_hours: 24, rpo_hours: 4 })).data.objectives_met).toBe('rto_over_mtd');
    const open = await bia({ mtd_hours: 8 });
    expect(open.data.objectives_met).toBe('incomplete');
    expect(
      (
        await admin.patch(`/api/records/bia/${open.id}`, {
          data: { rto_hours: 4, rpo_hours: 1, objectives_met: 'rto_over_mtd' },
        })
      ).body.data.objectives_met,
    ).toBe('consistent');

    // A corrective action that is implemented is still open until its effectiveness was checked: the check date is due.
    const me = (await admin.get('/api/me')).body;
    const due = async () =>
      (await admin.get('/api/my-work')).body.due
        .filter((d: any) => d.module === 'corrective_actions')
        .map((d: any) => [d.ref, d.field]);
    const cap = (
      await admin.post('/api/records/corrective_actions', {
        title: 'Offboarding misses accounts',
        status: 'implemented',
        owner_id: me.id,
        data: { source: 'audit', review_date: localDay(3) },
      })
    ).body;
    expect(cap.ref).toMatch(/^CAP-/);
    expect(await due()).toEqual([[cap.ref, 'review_date']]);
    await admin.patch(`/api/records/corrective_actions/${cap.id}`, {
      status: 'effective',
      data: { effectiveness: 'effective' },
    });
    expect(await due()).toEqual([]);

    // The built-in roles reach the new registers like the others: an auditor reads, and does not write.
    const roles = (await admin.get('/api/admin/roles')).body as { name: string; permissions: string[] }[];
    const rights = (name: string) =>
      roles
        .find((r) => r.name === name)!
        .permissions.filter((p) => p.startsWith('objectives.') || p.startsWith('bia.'))
        .sort();
    expect(rights('Auditor')).toEqual(['bia.read', 'objectives.read']);
    expect(rights('Contributor')).toEqual([
      'bia.create',
      'bia.read',
      'bia.update',
      'objectives.create',
      'objectives.read',
      'objectives.update',
    ]);
    expect(
      (
        await admin.post('/api/records/objectives', {
          title: 'Phishing click rate below 3 %',
          status: 'on_track',
          data: { measure: 'Phishing click rate', target: '< 3 %', due_date: day(200) },
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await admin.post('/api/records/audit_programme', {
          title: 'Access management',
          data: { frequency: 'yearly', type: 'internal', due_date: day(90) },
        })
      ).body.ref,
    ).toMatch(/^APG-/);
  });

  it('tells the course of a risk from its history: both scores after each change', async () => {
    const risk = (await admin.post('/api/records/risks', { title: 'Course', data: { likelihood: 4, impact: 5 } })).body;
    const url = `/api/records/risks/${risk.id}`;
    const history = async () =>
      (await admin.get(`/api/risks/${risk.id}/score-history`)).body.points.map((p: any) => [p.score, p.residual]);
    expect(await history()).toEqual([[20, null]]);
    await admin.patch(url, { title: 'Course of a risk' });
    await admin.patch(url, { data: { residual_likelihood: 2, residual_impact: 5 } });
    await admin.patch(url, { data: { likelihood: 3, residual_impact: 3 } });
    expect(await history()).toEqual([
      [20, null],
      [20, 10],
      [15, 6],
    ]);
    await admin.del(url);
    await admin.del(`/api/recycle-bin/${risk.id}`);
  });

  it('shows what a piece of evidence proves: its controls and the requirements behind them, the most reused first', async () => {
    const control = async (title: string) =>
      (await admin.post('/api/records/controls', { title, status: 'implemented' })).body;
    const [a, b] = [await control('Reuse A'), await control('Reuse B')];
    const fw = (await admin.get('/api/frameworks')).body[0];
    const reqs = (await admin.get(`/api/frameworks/${fw.id}`)).body.requirements.slice(0, 3);
    await admin.put(`/api/controls/${a.id}/requirements`, { requirements: [reqs[0].id, reqs[1].id] });
    await admin.put(`/api/controls/${b.id}/requirements`, { requirements: [reqs[1].id, reqs[2].id] });
    const shared = (
      await admin.post(`/api/controls/${a.id}/evidence`, { result: 'pass', title: 'Shared access review' })
    ).body;
    expect((await admin.post('/api/links', { a: shared.id, b: b.id, relation: 'evidence_for' })).status).toBe(201);
    const loose = (
      await admin.post('/api/records/evidence', {
        title: 'Loose export',
        data: { result: 'pass', collected_on: day(0) },
      })
    ).body;

    const reuse = (await admin.get('/api/evidence/reuse')).body;
    expect(reuse.items[0]).toMatchObject({ ref: shared.ref, controls: [{ ref: a.ref }, { ref: b.ref }] });
    // A requirement both controls cover counts once.
    expect(reuse.items[0].frameworks).toEqual([
      { key: fw.key, name: fw.name, requirements: reqs.map((r: any) => r.code) },
    ]);
    expect(reuse.items.find((i: any) => i.id === loose.id).controls).toEqual([]);
    expect(reuse.reused).toBe(1);
    expect(reuse.unlinked).toBeGreaterThanOrEqual(1);
    expect((await admin.get(`/api/evidence/${loose.id}/reuse`)).body).toMatchObject({
      ref: loose.ref,
      controls: [],
      frameworks: [],
    });
    expect((await admin.get(`/api/evidence/${shared.id}/reuse`)).body.controls).toHaveLength(2);
  });

  it('reassesses a supplier on its cycle: a task before the review date, the questionnaire again, and new dates when the task is done', async () => {
    expect(nextReview('2026-03-31', 'yearly', '2026-03-01')).toBe('2027-03-31');
    expect(nextReview('2024-03-31', 'two_years', '2026-12-19')).toBe('2028-03-31');
    expect(nextReview(null, 'half_yearly', '2026-08-31')).toBe('2027-02-28');
    expect(nextReview('2026-03-31', '', '2026-03-01')).toBeNull();

    const me = (await admin.get('/api/me')).body;
    const supplier = (
      await admin.post('/api/records/suppliers', {
        title: 'Cycle Hosting AG',
        status: 'active',
        owner_id: me.id,
        data: {
          contact_email: 'security@cycle.example',
          criticality: 'high',
          reassessment: 'yearly',
          review_date: day(60),
        },
      })
    ).body;
    const url = `/api/records/suppliers/${supplier.id}`;
    const tasks = async () =>
      (await admin.get(url)).body.links.filter((l: any) => l.record.module === 'tasks').map((l: any) => l.record);

    // A workflow of the demo data may already have sent a form when the supplier was created.
    await settle();
    const sent = () =>
      all<{ due_date: string; recipient_email: string; form_id: string }>(
        'SELECT due_date, recipient_email, form_id FROM form_requests WHERE record_id = ? ORDER BY created_at',
        supplier.id,
      );
    const before = sent().length;

    // Not yet: the review is further away than the lead time.
    expect(startReassessments()).toBe(0);
    await admin.patch(url, { data: { review_date: day(20) } });
    expect(startReassessments()).toBe(1);
    expect(startReassessments()).toBe(0);
    const [task] = await tasks();
    expect(task.title).toBe('Reassess supplier: Cycle Hosting AG');
    const full = (await admin.get(`/api/records/tasks/${task.id}`)).body;
    expect(full).toMatchObject({ owner_id: me.id, data: { due_date: day(20), priority: 'high' } });
    // Nothing goes to the supplier unless the supplier is set to it.
    expect(sent()).toHaveLength(before);

    await admin.patch(`/api/records/tasks/${task.id}`, { status: 'done' });
    await settle();
    const after = (await admin.get(url)).body;
    expect(after.data).toMatchObject({
      last_assessment: day(0),
      review_date: addDays(day(20), 0).replace(/^(\d{4})/, (y) => String(Number(y) + 1)),
    });
    // Reopening and closing the task does not move the dates again.
    await admin.patch(`/api/records/tasks/${task.id}`, { status: 'open' });
    await admin.patch(`/api/records/tasks/${task.id}`, { status: 'done' });
    await settle();
    expect((await admin.get(url)).body.data.review_date).toBe(after.data.review_date);

    // With the questionnaire: the form used last for this supplier goes out again.
    const form = (
      await admin.post('/api/forms', {
        name: 'Cycle questionnaire',
        require_signature: false,
        fields: [{ type: 'text', label: 'ISO certificate' }],
      })
    ).body;
    expect(
      (await admin.post('/api/form-requests', { formId: form.id, recordId: supplier.id, notify: false })).status,
    ).toBe(201);
    await admin.patch(url, { data: { reassessment_send: true, review_date: day(5) } });
    expect(startReassessments()).toBe(1);
    const requests = sent();
    expect(requests).toHaveLength(before + 2);
    expect(requests.at(-1)).toEqual({ due_date: day(14), recipient_email: 'security@cycle.example', form_id: form.id });
    expect(
      one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM outbox WHERE recipient = 'security@cycle.example' AND subject LIKE '%Cycle questionnaire'",
      )!.n,
    ).toBe(1);
    const second = (await tasks()).find((t: any) => t.id !== task.id);
    expect((await admin.get(`/api/records/tasks/${second.id}`)).body.data.description).toContain(
      'The form "Cycle questionnaire" was sent to security@cycle.example',
    );

    // An offboarded supplier is left alone.
    await admin.patch(url, { status: 'offboarded', data: { review_date: day(1) } });
    expect(startReassessments()).toBe(0);
  });

  it('turns the decisions of a management review into tasks and carries the open ones into the next review', async () => {
    const review = async (title: string, start: string) =>
      (await admin.post('/api/records/audits', { title, data: { type: 'management_review', start_date: start } })).body;
    const first = await review('Management review spring', day(-200));
    const second = await review('Management review autumn', day(-10));
    const me = (await admin.get('/api/me')).body;
    const decide = async (r: any, title: string) =>
      (await admin.post(`/api/audits/${r.id}/decisions`, { title, owner_id: me.id, due_date: day(30) })).body;
    const [budget, training] = [
      await decide(first, 'Approve the budget for the SOC'),
      await decide(first, 'Train all managers'),
    ];
    expect(budget).toMatchObject({ module: 'tasks', owner_id: me.id, data: { due_date: day(30) } });
    await admin.patch(`/api/records/tasks/${budget.id}`, { status: 'done' });
    const own = await decide(second, 'Review the supplier list');

    const view = (await admin.get(`/api/audits/${second.id}/decisions`)).body;
    expect(view.decisions.map((d: any) => d.ref)).toEqual([own.ref]);
    // The open decision of the earlier review comes along, the settled one does not.
    expect(view.carried).toEqual([
      expect.objectContaining({
        ref: training.ref,
        open: true,
        review: expect.objectContaining({ ref: first.ref, date: day(-200) }),
      }),
    ]);
    expect(view.previous).toMatchObject({ ref: first.ref, decisions: 2, open: 1 });
    // The earlier review does not look forward.
    const back = (await admin.get(`/api/audits/${first.id}/decisions`)).body;
    expect(back.decisions).toHaveLength(2);
    expect(back.carried).toEqual([]);
    expect(back.previous).toBeNull();

    // A decision taken up again in the next review is listed there once.
    await admin.post('/api/links', { a: training.id, b: second.id, relation: 'related' });
    const again = (await admin.get(`/api/audits/${second.id}/decisions`)).body;
    expect(again.decisions.map((d: any) => d.ref).sort()).toEqual([training.ref, own.ref].sort());
    expect(again.carried).toEqual([]);

    const audit = (await admin.post('/api/records/audits', { title: 'Internal audit', data: { type: 'internal' } }))
      .body;
    expect((await admin.get(`/api/audits/${audit.id}/decisions`)).status).toBe(400);
    expect((await admin.post(`/api/audits/${second.id}/decisions`, { title: ' ' })).status).toBe(400);
  });

  it('compares two editions of a framework by code and carries ratings and mappings over to the new one', async () => {
    const edition = async (version: string, requirements: [string, string][], scale?: string[]) =>
      (
        await admin.post('/api/frameworks', {
          name: 'Customer standard',
          version,
          scale,
          requirements: requirements.map(([code, title]) => ({ code, title })),
        })
      ).body;
    const v1 = await edition('2024', [
      ['C.1', 'Access is reviewed'],
      ['C.2', 'Backups are tested'],
      ['C.3', 'Fax machines are locked'],
    ]);
    const v2 = await edition('2026', [
      ['c.1', 'Access is reviewed'],
      ['C.2', 'Backups are tested and restored'],
      ['C.4', 'Use of AI is governed'],
    ]);
    const control = (await admin.post('/api/records/controls', { title: 'Edition control', status: 'implemented' }))
      .body;
    const req = (f: any, code: string) => f.requirements.find((r: any) => r.code === code);
    await admin.put(`/api/frameworks/${v1.id}/requirements/${req(v1, 'C.1').id}`, {
      maturity: 2,
      target: 3,
      note: 'Quarterly',
    });
    await admin.put(`/api/frameworks/${v1.id}/requirements/${req(v1, 'C.1').id}/controls`, { controls: [control.id] });
    await admin.put(`/api/frameworks/${v1.id}/requirements/${req(v1, 'C.2').id}`, { applicable: false });
    // A rating the new edition already has is its own and stays.
    await admin.put(`/api/frameworks/${v2.id}/requirements/${req(v2, 'C.2').id}`, { maturity: 1 });

    const cmp = (await admin.get(`/api/frameworks/${v2.id}/compare/${v1.id}`)).body;
    expect(cmp).toMatchObject({
      from: { version: '2024' },
      to: { version: '2026' },
      sameScale: true,
      counts: { same: 1, changed: 1, added: 1, removed: 1 },
      carry: { ratings: 1, controls: 1 },
    });
    expect(cmp.rows.map((r: any) => [r.code, r.status])).toEqual([
      ['c.1', 'same'],
      ['C.2', 'changed'],
      ['C.4', 'added'],
      ['C.3', 'removed'],
    ]);
    expect(cmp.rows[1]).toMatchObject({
      from: { title: { en: 'Backups are tested' }, applicable: false },
      to: { maturity: 1 },
      carry: { rating: false, controls: 0 },
    });

    const reader = (await admin.post(`/api/frameworks/${v2.id}/carry-over`, {})).status;
    expect(reader).toBe(400);
    expect((await admin.post(`/api/frameworks/${v2.id}/carry-over`, { from: v1.id })).body).toEqual({
      ratings: 1,
      controls: 1,
    });
    const after = (await admin.get(`/api/frameworks/${v2.id}`)).body;
    expect(req(after, 'c.1')).toMatchObject({
      maturity: 2,
      ownTarget: 3,
      note: 'Quarterly',
      controls: [{ id: control.id }],
    });
    expect(req(after, 'C.2')).toMatchObject({ maturity: 1, applicable: true });
    expect((await admin.post(`/api/frameworks/${v2.id}/carry-over`, { from: v1.id })).body).toEqual({
      ratings: 0,
      controls: 0,
    });

    // Another scale: the ratings mean something else, so only the mapped controls can be taken over.
    const v3 = await edition('2027', [['C.1', 'Access is reviewed']], ['No', 'Partly', 'Yes']);
    expect((await admin.get(`/api/frameworks/${v3.id}/compare/${v1.id}`)).body).toMatchObject({
      sameScale: false,
      carry: { ratings: 0, controls: 1 },
    });
    expect((await admin.get(`/api/frameworks/${v3.id}/compare/${v3.id}`)).status).toBe(400);
    for (const f of [v1, v2, v3]) await admin.del(`/api/frameworks/${f.id}`);
  });

  describe('a report on a past period', () => {
    const ago = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    const stats = (metric: string, id: string) => ({
      id,
      type: 'stat',
      x: 0,
      y: 0,
      w: 3,
      h: 1,
      options: { source: 'metric', metric },
    });
    let typeId = '';
    const report = async (period: object) => {
      const made = await admin.post('/api/reports', { typeId, title: 'Check', language: 'en', period });
      expect(made.status).toBe(201);
      return (await admin.get(`/api/reports/${made.body.id}`)).body.data.blocks;
    };
    /** A control that exists since 100 days, with one passed test `days` ago that was valid for `valid` days. */
    const tested = async (title: string, days: number, valid: number) => {
      const c = (
        await admin.post('/api/records/controls', { title, status: 'implemented', data: { test_frequency: 'annual' } })
      ).body;
      run('UPDATE records SET created_at = ? WHERE id = ?', ago(100), c.id);
      if (!days && !valid) return { control: c, evidence: null as any };
      const e = (await admin.post(`/api/controls/${c.id}/evidence`, { result: 'pass', description: 'Sample checked.' }))
        .body;
      run(
        "UPDATE records SET created_at = ?, data = json_set(data, '$.collected_on', ?, '$.valid_until', ?) WHERE id = ?",
        ago(days),
        day(-days),
        day(valid - days),
        e.id,
      );
      run('UPDATE links SET created_at = ? WHERE a_id = ? OR b_id = ?', ago(days), e.id, e.id);
      run("UPDATE audit_log SET ts = ? WHERE action = 'link.created' AND summary LIKE ?", ago(days), `%${e.ref}%`);
      return { control: c, evidence: e };
    };

    beforeAll(async () => {
      const t = await admin.post('/api/report-types', {
        name: 'History',
        definition: {
          format: 'a4p',
          fields: [],
          pages: [
            {
              title: 'p',
              blocks: [
                stats('risks_open', 'open'),
                { ...stats('controls_proven', 'proven'), x: 3 },
                { ...stats('maturity', 'mat'), x: 6 },
                { ...stats('kpis_off_target', 'kpi'), x: 9 },
                { id: 'ctl', type: 'assurance', x: 0, y: 1, w: 6, h: 3, options: { kind: 'controls' } },
                { id: 'gaps', type: 'assurance', x: 6, y: 1, w: 6, h: 3, options: { kind: 'gaps' } },
                { id: 'acks', type: 'assurance', x: 0, y: 4, w: 6, h: 3, options: { kind: 'acknowledgements' } },
                { id: 'fw', type: 'maturity', x: 6, y: 4, w: 6, h: 3, options: { framework: 'ikt-minimalstandard' } },
                { id: 'move', type: 'riskMovement', x: 0, y: 7, w: 12, h: 2, options: {} },
              ],
            },
          ],
        },
      });
      expect(t.status).toBe(201);
      typeId = t.body.id;
    });

    it('shows control assurance as it was, not as it is', async () => {
      // Everything created by this file so far is from today. These controls are older.
      await tested('No evidence yet, proven later', 0, 0).then(({ control }) =>
        admin.post(`/api/controls/${control.id}/evidence`, { result: 'pass', description: 'Tested this week.' }),
      );
      const lapsed = await tested('Proven then, expired since', 60, 50);
      const unlinked = await tested('Proven then, evidence removed since', 60, 365);
      const legacy = await tested('Proven then, removed before 0.10', 60, 365);
      expect(expireEvidence()).toBe(1);
      for (const x of [unlinked, legacy]) {
        const link = (await admin.get(`/api/records/controls/${x.control.id}`)).body.links.find(
          (l: any) => l.record.id === x.evidence.id,
        );
        expect((await admin.del(`/api/links/${link.id}`)).status).toBe(200);
      }
      // What older versions wrote when a link was removed: the two references, nothing else.
      run(
        "UPDATE audit_log SET details = '{}' WHERE action = 'link.deleted' AND summary LIKE ?",
        `%${legacy.evidence.ref}%`,
      );
      const now = async (c: any) => (await admin.get(`/api/records/controls/${c.id}`)).body.data.assurance;
      expect([await now(lapsed.control), await now(unlinked.control), await now(legacy.control)]).toEqual([
        'stale',
        'missing',
        'missing',
      ]);

      const past = await report({ start: day(-60), end: day(-30) });
      expect(past.ctl.counts).toEqual({ proven: 3, stale: 0, failed: 0, missing: 1 });
      expect(past.proven.value).toBe(75);
      // Five days ago the first evidence had run out, and nothing else had changed yet.
      expect((await report({ start: day(-20), end: day(-5) })).ctl.counts).toEqual({
        proven: 2,
        stale: 1,
        failed: 0,
        missing: 1,
      });
      expect(past.gaps.asOf).toBe(new Date().toISOString().slice(0, 10));
      expect((await report({ start: day(-30), end: day(0) })).gaps.asOf).toBeNull();
    });

    it('compares with the chosen period, and with nothing when the comparison is off', async () => {
      const first = (
        await admin.post('/api/records/risks', { title: 'From last year', data: { likelihood: 2, impact: 2 } })
      ).body;
      const second = (
        await admin.post('/api/records/risks', { title: 'From last quarter', data: { likelihood: 2, impact: 2 } })
      ).body;
      run('UPDATE records SET created_at = ? WHERE id = ?', ago(400), first.id);
      run('UPDATE records SET created_at = ? WHERE id = ?', ago(100), second.id);
      const apart = await report({ start: day(-30), end: day(0), compareStart: day(-395), compareEnd: day(-365) });
      expect([apart.open.value, apart.open.previous]).toEqual([2, 1]);
      expect(apart.move.added.map((r: any) => r.title)).toEqual(['From last quarter']);
      const adjacent = await report({ start: day(-30), end: day(0) });
      expect([adjacent.open.value, adjacent.open.previous]).toEqual([2, 2]);
      expect(adjacent.move.added).toEqual([]);
      const off = await report({ start: day(-30), end: day(0), compare: 'none' });
      expect([off.open.value, off.open.previous, off.proven.previous, off.mat.previous, off.fw.previous]).toEqual([
        2,
        null,
        null,
        null,
        null,
      ]);
    });

    it('shows maturity ratings and confirmations of that time', async () => {
      const fw = (await admin.get('/api/frameworks/ikt-minimalstandard')).body;
      const req = fw.requirements[0];
      await admin.put(`/api/frameworks/${fw.id}/requirements/${req.id}`, { maturity: 2 });
      run("UPDATE audit_log SET ts = ? WHERE action = 'requirement.assessed' AND entity_id = ?", ago(60), req.id);
      await admin.put(`/api/frameworks/${fw.id}/requirements/${req.id}`, { maturity: 4 });
      const past = await report({ start: day(-45), end: day(-30), compareStart: day(-120), compareEnd: day(-90) });
      expect([past.fw.average, past.fw.previous, past.mat.value, past.mat.previous]).toEqual([2, null, 2, null]);
      const today = await report({ start: day(-30), end: day(0) });
      expect([today.fw.average, today.fw.previous, today.fw.snapshot]).toEqual([4, 2, day(-31)]);

      const me = (await admin.get('/api/me')).body;
      const policy = (
        await admin.post('/api/records/policies', {
          title: 'Clean desk',
          owner_id: me.id,
          data: { version: '1.0', content: 'Tidy up.' },
        })
      ).body;
      await publish(admin, 'policies', policy.id);
      const campaign = await admin.post('/api/acknowledgements', { policyId: policy.id, users: [me.id] });
      expect(campaign.status).toBe(201);
      run('UPDATE ack_campaigns SET created_at = ? WHERE id = ?', ago(50), campaign.body.id);
      run('UPDATE ack_recipients SET sent_at = ? WHERE campaign_id = ?', ago(50), campaign.body.id);
      const mine = (await admin.get('/api/acknowledgements/mine')).body;
      expect((await admin.post(`/api/acknowledgements/mine/${mine[0].id}/confirm`, { confirm: true })).status).toBe(
        200,
      );
      const then = (await report({ start: day(-45), end: day(-30) })).acks.rows;
      expect(then.map((r: any) => [r.total, r.acknowledged, r.rate])).toEqual([[1, 0, 0]]);
      expect(
        (await report({ start: day(-30), end: day(0) })).acks.rows.map((r: any) => [r.acknowledged, r.rate]),
      ).toEqual([[1, 100]]);
      expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM ack_recipients WHERE status = 'acknowledged'")!.n).toBe(1);

      // Somebody added to the campaign today does not change the rate of a past period.
      const late = (
        await admin.post('/api/admin/users', {
          email: 'late-reader@test.example',
          name: 'Late reader',
          password: 'another-long-password',
          roleIds: [],
        })
      ).body;
      expect(
        (await admin.post(`/api/acknowledgements/${campaign.body.id}/recipients`, { users: [late.id] })).status,
      ).toBeLessThan(300);
      run(
        'UPDATE ack_recipients SET acknowledged_at = ? WHERE campaign_id = ? AND acknowledged_at IS NOT NULL',
        ago(40),
        campaign.body.id,
      );
      expect(
        (await report({ start: day(-45), end: day(-30) })).acks.rows.map((r: any) => [r.total, r.acknowledged, r.rate]),
      ).toEqual([[1, 1, 100]]);
      expect(
        (await report({ start: day(-30), end: day(0) })).acks.rows.map((r: any) => [r.total, r.acknowledged, r.rate]),
      ).toEqual([[2, 1, 50]]);
    });

    it('leaves a record out of the days on which it was in the recycle bin', async () => {
      const open = async (from: number, to: number) => (await report({ start: day(from), end: day(to) })).open.value;
      const base = [await open(-90, -70), await open(-60, -30), await open(-30, 0)];
      const risk = (
        await admin.post('/api/records/risks', { title: 'Deleted for a while', data: { likelihood: 2, impact: 2 } })
      ).body;
      run('UPDATE records SET created_at = ? WHERE id = ?', ago(100), risk.id);
      await admin.del(`/api/records/risks/${risk.id}`);
      run("UPDATE audit_log SET ts = ? WHERE action = 'record.deleted' AND entity_id = ?", ago(60), risk.id);
      expect((await admin.post(`/api/recycle-bin/${risk.id}/restore`, {})).status).toBe(200);
      run("UPDATE audit_log SET ts = ? WHERE action = 'record.restored' AND entity_id = ?", ago(20), risk.id);
      // There before the deletion, gone while deleted, back after the restoration.
      expect([await open(-90, -70), await open(-60, -30), await open(-30, 0)]).toEqual([
        base[0] + 1,
        base[1],
        base[2] + 1,
      ]);
      await admin.del(`/api/records/risks/${risk.id}`);
      await admin.del(`/api/recycle-bin/${risk.id}`);
    });
  });
});
