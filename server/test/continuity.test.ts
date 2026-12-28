import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { settle } from '../src/services/events.js';
import { continuityHousekeeping, exerciseReminders } from '../src/services/continuity.js';
import { run } from '../src/db.js';
import { publish, setup, type Client } from './helpers.js';

let app: FastifyInstance;
let admin: Client;

beforeAll(async () => {
  ({ app, admin } = await setup());
});
afterAll(async () => {
  await app.close();
});

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const make = async (module: string, title: string, data: Record<string, unknown>, status?: string) => {
  const r = await admin.post(`/api/records/${module}`, { title, data, ...(status ? { status } : {}) });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
};
const get = async (module: string, id: string) => (await admin.get(`/api/records/${module}/${id}`)).body;
const link = async (a: string, b: string, relation: string) => {
  expect((await admin.post('/api/links', { a, b, relation })).status).toBeLessThan(300);
  await settle();
};
const codes = async (module: string, id: string) =>
  ((await admin.get(`/api/records/${module}/${id}/check`)).body as any[]).map((f) => f.code);
const verdict = async (id: string) => (await get('bia', id)).data.recovery_proven;
const exercise = async (planId: string, data: Record<string, unknown>, status = 'held') => {
  const r = await admin.post(`/api/bc_plans/${planId}/exercises`, { title: 'Exercise', status, data });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  await settle();
  return r.body;
};

describe('business continuity', () => {
  let bia: any, plan: any, control: any;

  it('has no plan until an approved plan covers the process', async () => {
    bia = await make(
      'bia',
      'Order processing',
      { criticality: 'critical', rto_hours: 8, rpo_hours: 4, mtd_hours: 24 },
      'approved',
    );
    expect(await verdict(bia.id)).toBe('no_plan');
    expect(await codes('bia', bia.id)).toContain('bia.no_plan');
    plan = await make('bc_plans', 'IT recovery ERP', {
      kind: 'drp',
      achievable_rto_hours: 12,
      achievable_rpo_hours: 4,
      exercise_frequency: 'half_yearly',
      steps: '1. Restore',
    });
    await link(plan.id, bia.id, 'covers');
    // A draft does not count.
    expect(await verdict(bia.id)).toBe('no_plan');
    // Plans are controlled documents: approved only through document control.
    expect(
      (await admin.patch(`/api/records/bc_plans/${plan.id}`, { status: 'approved' })).status,
    ).toBeGreaterThanOrEqual(400);
    await publish(admin, 'bc_plans', plan.id, { version: '1.0' });
    expect((await get('bc_plans', plan.id)).status).toBe('approved');
    const doc = (await admin.get(`/api/records/bc_plans/${plan.id}/document`)).body;
    const v = (await admin.get(`/api/records/bc_plans/${plan.id}/document/versions/${doc.versions[0].id}`)).body;
    expect(v.content).toMatch(/## Recovery steps/);
    expect(doc.versions[0].intact).toBe(true);
    expect(await verdict(bia.id)).toBe('untested');
    const plans = await codes('bc_plans', plan.id);
    expect(plans).toEqual(expect.arrayContaining(['plan.capability_short', 'plan.never_exercised']));
  });

  it('is not met when the exercise took longer than the RTO, and proven when it did not', async () => {
    control = await make('controls', 'ICT readiness', { control_id: 'X.5.30' });
    await link(plan.id, control.id, 'related');
    // A tabletop measures no recovery time: still untested.
    await exercise(plan.id, { kind: 'tabletop', held_on: day(-30), result: 'passed' });
    expect(await verdict(bia.id)).toBe('untested');
    const slow = await exercise(plan.id, {
      kind: 'restore',
      held_on: day(-20),
      achieved_rto_hours: 10,
      achieved_rpo_hours: 2,
      result: 'partly',
    });
    expect(await verdict(bia.id)).toBe('not_met');
    const b = await get('bia', bia.id);
    expect(b.data).toMatchObject({ recovery_achieved_rto: 10, recovery_tested_on: day(-20) });
    expect(await codes('bia', bia.id)).toContain('bia.not_proven');
    expect(await codes('bc_exercises', slow.id)).toContain('exercise.failed_no_action');
    // Evidence for the controls of the plan, once per exercise.
    const ev = ((await admin.get('/api/records/evidence?limit=50')).body.items as any[]).filter((e) =>
      e.title.startsWith(slow.ref),
    );
    expect(ev).toHaveLength(1);
    expect(ev[0].data.result).toBe('partial');
    await admin.patch(`/api/records/bc_exercises/${slow.id}`, { data: { lessons: 'Prepare an image.' } });
    expect(
      ((await admin.get('/api/records/evidence?limit=50')).body.items as any[]).filter((e) =>
        e.title.startsWith(slow.ref),
      ),
    ).toHaveLength(1);

    const fast = await exercise(plan.id, {
      kind: 'failover',
      held_on: day(-5),
      achieved_rto_hours: 6,
      achieved_rpo_hours: 1,
      result: 'passed',
    });
    expect(await verdict(bia.id)).toBe('proven');
    expect((await get('controls', control.id)).data.assurance).toBe('proven');
    const p = await get('bc_plans', plan.id);
    expect(p.data.last_exercised).toBe(day(-5));
    expect(p.data.next_exercise > day(170)).toBe(true);
    // A failed one turns the control to failed, as the control did not work.
    await admin.patch(`/api/records/bc_exercises/${fast.id}`, { data: { result: 'failed' } });
    await settle();
    expect(await verdict(bia.id)).toBe('not_met');
  });

  it('becomes outdated after the exercise cycle, and reminds the owner before the next exercise', async () => {
    const other = await make('bia', 'Payroll', { criticality: 'high', rto_hours: 48 }, 'approved');
    const p = await make('bc_plans', 'Payroll fallback', {
      kind: 'bcp',
      achievable_rto_hours: 24,
      exercise_frequency: 'yearly',
    });
    await link(p.id, other.id, 'covers');
    await publish(admin, 'bc_plans', p.id, { version: '1.0' });
    await exercise(p.id, { kind: 'simulation', held_on: day(-400), achieved_rto_hours: 20, result: 'passed' });
    expect(await verdict(other.id)).toBe('outdated');
    expect((await get('bc_plans', p.id)).data.next_exercise < day(0)).toBe(true);
    expect(await codes('bc_plans', p.id)).toContain('plan.exercise_overdue');
    // A planned exercise is the next one, when it comes before the cycle says.
    await exercise(p.id, { kind: 'full', planned_for: day(10) }, 'planned');
    run('UPDATE records SET owner_id = (SELECT id FROM users LIMIT 1) WHERE id = ?', p.id);
    continuityHousekeeping();
    expect(exerciseReminders()).toBe(0); // the housekeeping already made the task
    const tasks = ((await admin.get('/api/records/tasks?limit=100')).body.items as any[]).filter((x) =>
      x.title.includes(p.ref),
    );
    expect(tasks).toHaveLength(1);
  });

  it('counts in the overview and the report figure', async () => {
    const d = (await admin.get('/api/dashboard')).body.recovery;
    expect(d.critical).toBeGreaterThanOrEqual(2);
    expect(d.not_met + d.outdated).toBeGreaterThanOrEqual(2);
    const r = (await admin.get(`/api/bia/${bia.id}/readiness`)).body;
    expect(r).toMatchObject({ verdict: 'not_met', target: { rto: 8, rpo: 4 } });
    expect(r.short).toEqual([plan.ref]);
    expect(r.plans[0].designedRto).toBe(12);
    const list = (await admin.get(`/api/bc_plans/${plan.id}/exercises`)).body;
    expect(list).toHaveLength(3);
    expect(list[0].held_on).toBe(day(-5));
  });
});
