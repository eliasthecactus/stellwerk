import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { settle } from '../src/services/events.js';
import { setup, userWithRole, type Client } from './helpers.js';

let app: FastifyInstance;
let admin: Client;

beforeAll(async () => {
  ({ app, admin } = await setup());
});
afterAll(async () => {
  await app.close();
});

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
const base = { role: 'controller', purpose: 'Testing' };

describe('processing activities', () => {
  it('say by rule whether a DPIA is needed', async () => {
    expect((await make('processing_activities', 'Unassessed', base)).data.dpia_needed).toBe('not_assessed');
    expect(
      (await make('processing_activities', 'Plain', { ...base, sensitive: false, scale: 'small' })).data.dpia_needed,
    ).toBe('not_required');
    expect(
      (await make('processing_activities', 'Health, few', { ...base, sensitive: true, scale: 'small' })).data
        .dpia_needed,
    ).toBe('recommended');
    expect(
      (await make('processing_activities', 'Health, many', { ...base, sensitive: true, scale: 'large' })).data
        .dpia_needed,
    ).toBe('required');
    expect((await make('processing_activities', 'Scoring', { ...base, profiling: 'high_risk' })).data.dpia_needed).toBe(
      'required',
    );
    expect(
      (await make('processing_activities', 'Camera', { ...base, monitoring: true, scale: 'medium' })).data.dpia_needed,
    ).toBe('recommended');
    const cam = await make('processing_activities', 'Square', { ...base, monitoring: true, scale: 'large' });
    const why = (await admin.get(`/api/processing_activities/${cam.id}/dpia`)).body;
    expect(why.needed).toBe('required');
    expect(why.reasons[0].en).toMatch(/monitoring/);
  });

  it('are checked for safeguards, retention and measures', async () => {
    const p = await make('processing_activities', 'Abroad', { ...base, abroad: true, countries: 'USA' });
    expect(await codes('processing_activities', p.id)).toEqual(
      expect.arrayContaining(['processing.no_safeguard', 'processing.no_retention', 'processing.no_measures']),
    );
    const sup = await make('suppliers', 'Cloud CRM Inc.', { data_access: 'personal' });
    await link(p.id, sup.id, 'provided_by');
    expect(await codes('processing_activities', p.id)).toContain('processing.processor_unassessed');
  });
});

describe('DPIAs', () => {
  let activity: any, dpia: any;

  it('are signed off only with the permission, and seal what was signed', async () => {
    activity = await make('processing_activities', 'Credit scoring', {
      ...base,
      profiling: 'high_risk',
      retention: '2 years',
    });
    expect(await codes('processing_activities', activity.id)).toContain('processing.dpia_missing');
    dpia = await make('dpias', 'DPIA credit scoring', {
      necessity: 'Needed for limits.',
      risks_to_subjects: 'Wrong refusals.',
      measures: 'Human review.',
    });
    // A signed status is not set by editing.
    expect((await admin.patch(`/api/records/dpias/${dpia.id}`, { status: 'signed_off' })).status).toBe(400);
    let s = (await admin.post(`/api/dpias/${dpia.id}/sign-off`, {})).body;
    expect(s.error ?? s.message).toMatch(/residual_risk/);
    await admin.patch(`/api/records/dpias/${dpia.id}`, { data: { residual_risk: 'medium' } });
    const second = (await admin.post(`/api/dpias/${dpia.id}/sign-off`, {})).body;
    expect(second.error ?? second.message).toMatch(/processing_activities/);
    await link(dpia.id, activity.id, 'related');

    const contributor = await userWithRole(app, admin, 'Contributor');
    expect((await contributor.client.get(`/api/dpias/${dpia.id}/sign-off`)).body.can.signOff).toBe(false);
    expect((await contributor.client.post(`/api/dpias/${dpia.id}/sign-off`, {})).status).toBe(403);

    const r = await admin.post(`/api/dpias/${dpia.id}/sign-off`, { reason: 'Acceptable.' });
    expect(r.status).toBe(200);
    expect(r.body.decision.kind).toBe('dpia.signed');
    expect(r.body.decision.sealValid).toBe(true);
    expect(r.body.decision.statement.activities[0].ref).toBe(activity.ref);
    const after = await get('dpias', dpia.id);
    expect(after.status).toBe('signed_off');
    expect(after.data.fdpic_consultation).toBe('not_needed');
    expect(await codes('processing_activities', activity.id)).not.toContain('processing.dpia_missing');
  });

  it('notice a change after the sign-off', async () => {
    const p = await admin.patch(`/api/records/dpias/${dpia.id}`, { data: { measures: 'Human review, sometimes.' } });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    const s = (await admin.get(`/api/dpias/${dpia.id}/sign-off`)).body;
    expect(s.changed).toEqual(['measures']);
    expect(await codes('dpias', dpia.id)).toContain('dpia.seal_broken');
    expect((await admin.get(`/api/processing_activities/${activity.id}/dpia`)).body.dpias[0].changed).toBe(true);
    // Signing again replaces the earlier sign-off.
    await admin.post(`/api/dpias/${dpia.id}/sign-off`, {});
    const again = (await admin.get(`/api/dpias/${dpia.id}/sign-off`)).body;
    expect(again.changed).toEqual([]);
    expect(again.decisions.filter((d: any) => !d.revoked_at)).toHaveLength(1);
  });

  it('go to the FDPIC with a high residual risk', async () => {
    const d = await make('dpias', 'DPIA health app', {
      necessity: 'n',
      risks_to_subjects: 'r',
      measures: 'm',
      residual_risk: 'high',
    });
    await link(d.id, activity.id, 'related');
    expect(await codes('dpias', d.id)).toContain('dpia.high_without_consultation');
    await admin.post(`/api/dpias/${d.id}/sign-off`, {});
    const rec = await get('dpias', d.id);
    expect(rec.status).toBe('consultation');
    expect(rec.data.fdpic_consultation).toBe('needed');
    await admin.patch(`/api/records/dpias/${d.id}`, { data: { fdpic_consultation: 'submitted' } });
    expect(await codes('dpias', d.id)).not.toContain('dpia.high_without_consultation');
  });

  it('raise an incident with sensitive data to high', async () => {
    const health = await make('processing_activities', 'Sick leave', { ...base, sensitive: true, scale: 'small' });
    const inc = await make('incidents', 'Lost laptop', {
      type: 'data_breach',
      severity: 'medium',
      description: 'Laptop lost on the train.',
    });
    await link(inc.id, health.id, 'related');
    const f = ((await admin.get(`/api/records/incidents/${inc.id}/check`)).body as any[]).find(
      (x) => x.code === 'incident.notification',
    );
    expect(f.severity).toBe('high');
  });

  it('are counted in the AI overview', async () => {
    const token = (await admin.post('/api/me/tokens', { name: 'mcp' })).body.token;
    const r = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'isms_overview', arguments: {} } },
    });
    const body = JSON.parse(r.body.startsWith('{') ? r.body : r.body.split('data: ')[1]);
    const overview = JSON.parse(body.result.content[0].text);
    expect(overview.dataProtection.dpiaRequired).toBeGreaterThanOrEqual(3);
    expect(overview.dataProtection.dpiaRequiredWithoutSignOff).toBeLessThan(overview.dataProtection.dpiaRequired);
  });
});

describe('protection needs that flow', () => {
  it('pass from processes and processing activities to assets and along dependencies, and stop at cycles', async () => {
    const app_ = await make('assets', 'HR application', { type: 'application', confidentiality: 2 });
    const server = await make('assets', 'HR server', { type: 'hardware', confidentiality: 1, availability: 1 });
    const storage = await make('assets', 'Storage', { type: 'hardware' });
    await link(app_.id, server.id, 'depends_on');
    await link(server.id, storage.id, 'depends_on');
    await link(storage.id, app_.id, 'depends_on'); // a cycle
    const health = await make('processing_activities', 'Occupational health', { ...base, sensitive: true });
    await link(health.id, app_.id, 'depends_on');
    const bia = await make('bia', 'HR service', { criticality: 'medium', rto_hours: 4 });
    await link(server.id, bia.id, 'depends_on'); // drawn the other way round: still the process depends on the asset
    let a = await get('assets', app_.id),
      s = await get('assets', server.id),
      st = await get('assets', storage.id);
    expect(a.data.derived_confidentiality).toBe(4); // sensitive personal data
    expect(a.data.confidentiality).toBe(2); // never overwritten
    expect(s.data.derived_confidentiality).toBe(4);
    expect(s.data.derived_availability).toBe(5); // RTO of 4 hours
    expect(st.data.derived_availability).toBe(5);
    expect(st.data.derived_from).toMatch(/A: /);
    expect(await codes('assets', server.id)).toContain('asset.below_derived');
    await admin.patch(`/api/records/assets/${server.id}`, {
      data: { protection_note: 'Replicated, so availability is spread.' },
    });
    expect(await codes('assets', server.id)).not.toContain('asset.below_derived');
    const why = (await admin.get(`/api/assets/${server.id}/protection`)).body;
    expect(why.availability).toMatchObject({ set: 1, derived: 5 });
    expect(why.availability.sources[0].ref).toBe(bia.ref);
    expect(why.confidentiality.sources[0]).toMatchObject({ ref: app_.ref, via: health.ref });

    // A risk on the asset starts from its need.
    const risk = await make('risks', 'HR data leak', { likelihood: 2, impact: 2 });
    await link(risk.id, server.id, 'affects');
    expect((await get('risks', risk.id)).data.impact_floor).toBe(5);
    expect(await codes('risks', risk.id)).toContain('risk.impact_below_floor');

    // When the source goes, the derived need goes with it.
    await admin.del(`/api/records/bia/${bia.id}`);
    await settle();
    s = await get('assets', server.id);
    expect(s.data.derived_availability).toBeNull();
    // The application still gets the server's own value through the cycle, but nothing comes back to the server.
    a = await get('assets', app_.id);
    expect(a.data.derived_availability).toBe(1);
  });

  it('follow the settings and a smaller protection scale', async () => {
    const asset = await make('assets', 'Order app', { type: 'application' });
    const bia = await make('bia', 'Orders', { criticality: 'critical' });
    await link(bia.id, asset.id, 'depends_on');
    expect((await get('assets', asset.id)).data.derived_availability).toBe(5);
    const s = (await admin.get('/api/admin/settings')).body.settings;
    expect(
      (
        await admin.put('/api/admin/settings', {
          ...s,
          protectionFlow: { ...s.protectionFlow, criticality: { ...s.protectionFlow.criticality, critical: 3 } },
        })
      ).status,
    ).toBe(200);
    expect((await get('assets', asset.id)).data.derived_availability).toBe(3);
    // Down to three levels: the rules and the derived values move with the mapping.
    const m = (await admin.get('/api/admin/risk-method')).body;
    const r = await admin.put('/api/admin/risk-method', {
      method: { likelihood: m.likelihood, impact: m.impact, dimensions: m.dimensions, bands: m.bands, high: m.high },
      protection: m.protection.slice(0, 3),
      mapping: { protection: [1, 1, 2, 3, 3] },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const after = (await admin.get('/api/admin/settings')).body.settings.protectionFlow;
    expect(after.criticality.critical).toBe(2);
    expect(after.rto[0].level).toBe(3);
    expect((await get('assets', asset.id)).data.derived_availability).toBe(2);
  });
});
