import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { all, run } from '../src/db.js';

const day = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

describe('registers', () => {
  let app: FastifyInstance;
  let admin: Client;
  beforeAll(async () => {
    ({ app, admin } = await setup());
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await shutdown(app);
  });

  describe('import, bulk edit and saved views', () => {
    it('reports a dry run, then creates and updates', async () => {
      const csv =
        'Titel;Typ;Klassifizierung;Vertraulichkeit;Standort;Verantwortlich\r\nERP;Applikation;Vertraulich;4;Bern;admin@test.example\r\n"Laptop; pool";hardware;internal;2;;\r\nBroken;spaceship;;9;;nobody@x.example\r\n';
      const dry = await admin.post('/api/records/assets/import', { csv });
      expect(dry.status).toBe(200);
      expect(dry.body.applied).toBe(false);
      expect(dry.body.columns.map((c: any) => c.target)).toEqual([
        'title',
        'type',
        'classification',
        'confidentiality',
        'location',
        'owner',
      ]);
      expect(dry.body.summary).toEqual({ create: 2, update: 0, unchanged: 0, error: 1 });
      expect(dry.body.rows[2].errors.join(' ')).toMatch(/owner/);
      expect((await admin.get('/api/records/assets')).body.total).toBe(0);

      const refused = await admin.post('/api/records/assets/import', { csv, dryRun: false });
      expect(refused.status).toBe(400);
      const done = await admin.post('/api/records/assets/import', { csv, dryRun: false, skipErrors: true });
      expect(done.body.summary).toMatchObject({ create: 2, error: 1 });
      const list = (await admin.get('/api/records/assets?sort=ref&order=asc')).body.items;
      expect(list.map((r: any) => r.title)).toEqual(['ERP', 'Laptop; pool']);
      expect(list[0].data).toMatchObject({
        type: 'application',
        classification: 'confidential',
        confidentiality: 4,
        location: 'Bern',
      });
      expect(list[0].owner.name).toBe('Administrator');

      // The export goes back in: a row with a reference updates, an empty cell keeps what is there.
      const again = await admin.post('/api/records/assets/import', {
        csv: `ref,title,location,type\n${list[0].ref},ERP system,,\n,Printer,Thun,hardware\n`,
        dryRun: false,
      });
      expect(again.body.summary).toMatchObject({ create: 1, update: 1, error: 0 });
      const erp = (await admin.get(`/api/records/assets/${list[0].ref}`)).body;
      expect(erp.title).toBe('ERP system');
      expect(erp.data.location).toBe('Bern');
      // Nobody got a mail per imported record.
      expect(all("SELECT 1 FROM outbox WHERE subject LIKE 'Assigned%'").length).toBe(0);
    });

    it('needs the right to create or edit', async () => {
      const auditor = await userWithRole(app, admin, 'Auditor');
      expect((await auditor.client.post('/api/records/assets/import', { csv: 'title\nX\n' })).status).toBe(403);
    });

    it('changes and deletes several records at once', async () => {
      const ids = (await admin.get('/api/records/assets')).body.items.map((r: any) => r.id);
      const res = await admin.post('/api/records/assets/bulk', {
        ids: [...ids, 'AST-9999'],
        set: { status: 'planned', data: { location: 'Biel' } },
      });
      expect(res.body).toMatchObject({ done: 3, failed: 1 });
      expect((await admin.get('/api/records/assets?status=planned&f.location=Biel')).body.total).toBe(3);
      const bad = await admin.post('/api/records/assets/bulk', { ids, set: { status: 'nope' } });
      expect(bad.body.done).toBe(0);
      const del = await admin.post('/api/records/assets/bulk', { ids: ids.slice(0, 1), delete: true });
      expect(del.body.done).toBe(1);
      expect((await admin.get('/api/records/assets')).body.total).toBe(2);
    });

    it('keeps list views per person and shares them when asked', async () => {
      const mine = await admin.post('/api/views', {
        module: 'assets',
        name: 'Planned in Biel',
        query: { status: 'planned', filters: { location: 'Biel' }, junk: 1 },
      });
      expect(mine.status).toBe(201);
      expect(mine.body.query).toEqual({ status: 'planned', filters: { location: 'Biel' } });
      const shared = await admin.post('/api/views', {
        module: 'assets',
        name: 'Everything open',
        shared: true,
        query: { open: true },
      });
      const other = await userWithRole(app, admin, 'Contributor', 'views@test.example');
      const seen = (await other.client.get('/api/views?module=assets')).body;
      expect(seen.map((v: any) => v.name)).toEqual(['Everything open']);
      expect((await other.client.del(`/api/views/${shared.body.id}`)).status).toBe(403);
      expect((await other.client.del(`/api/views/${mine.body.id}`)).status).toBe(404);
      expect((await admin.del(`/api/views/${mine.body.id}`)).status).toBe(200);
    });
  });

  describe('record-level visibility', () => {
    it('hides a restricted record from everyone outside its groups', async () => {
      const insider = await userWithRole(app, admin, 'Contributor', 'in@test.example');
      const outsider = await userWithRole(app, admin, 'Contributor', 'out@test.example');
      const group = (await admin.post('/api/admin/groups', { name: 'HR cases', memberIds: [insider.id] })).body;
      const open = (
        await admin.post('/api/records/incidents', {
          title: 'Phishing wave',
          data: { type: 'security', severity: 'low', description: 'x' },
        })
      ).body;
      const secret = (
        await admin.post('/api/records/incidents', {
          title: 'Misconduct case Zebra',
          restricted_to: [group.id],
          data: { type: 'other', severity: 'high', description: 'x' },
        })
      ).body;
      expect(secret.restricted_to).toEqual([group.id]);
      await admin.post('/api/links', { a: open.id, b: secret.id });

      expect((await insider.client.get(`/api/records/incidents/${secret.id}`)).status).toBe(200);
      expect((await outsider.client.get(`/api/records/incidents/${secret.id}`)).status).toBe(404);
      expect((await outsider.client.patch(`/api/records/incidents/${secret.id}`, { title: 'x' })).status).toBe(404);
      expect((await outsider.client.get(`/api/records/incidents/${secret.id}/activity`)).status).toBe(404);
      expect((await outsider.client.get('/api/records/incidents')).body.items.map((r: any) => r.title)).toEqual([
        'Phishing wave',
      ]);
      expect((await outsider.client.get('/api/records/incidents/export.csv')).body).not.toMatch(/Zebra/);
      // The starter workflow made a triage task that names the incident: it is restricted with it.
      expect((await outsider.client.get('/api/search?q=Zebra')).body).toEqual([]);
      expect((await insider.client.get('/api/search?q=Zebra')).body.map((r: any) => r.module).sort()).toEqual([
        'incidents',
        'tasks',
      ]);
      expect((await outsider.client.get(`/api/records/incidents/${open.id}`)).body.links).toEqual([]);
      expect((await insider.client.get(`/api/records/incidents/${open.id}`)).body.links.length).toBe(1);
      expect(JSON.stringify((await outsider.client.get('/api/checks')).body)).not.toMatch(/Zebra/);
      expect(
        (await outsider.client.post('/api/links', { a: open.id, b: secret.id, relation: 'caused_by' })).status,
      ).toBe(404);
      expect(
        (await outsider.client.post('/api/records/incidents/bulk', { ids: [secret.id], set: { status: 'closed' } }))
          .body.done,
      ).toBe(0);

      // An empty list leaves the owner, the creator and administrators.
      await admin.patch(`/api/records/incidents/${secret.id}`, { restricted_to: [] });
      expect((await insider.client.get(`/api/records/incidents/${secret.id}`)).status).toBe(404);
      await admin.patch(`/api/records/incidents/${secret.id}`, { owner_id: insider.id });
      expect((await insider.client.get(`/api/records/incidents/${secret.id}`)).status).toBe(200);
      await admin.patch(`/api/records/incidents/${secret.id}`, { restricted_to: null });
      expect((await outsider.client.get(`/api/records/incidents/${secret.id}`)).status).toBe(200);
      expect((await outsider.client.get('/api/search?q=Zebra')).body.length).toBe(2);
      expect(
        (await admin.patch(`/api/records/incidents/${secret.id}`, { restricted_to: ['no-such-group'] })).status,
      ).toBe(400);
    });
  });

  describe('risk appetite and acceptance', () => {
    it('names risks above the appetite until somebody accepts them', async () => {
      const risk = (
        await admin.post('/api/records/risks', {
          title: 'Ransomware',
          data: { likelihood: 4, impact: 5, residual_likelihood: 3, residual_impact: 4 },
        })
      ).body;
      const codes = async () => (await admin.get(`/api/records/risks/${risk.id}/check`)).body.map((f: any) => f.code);
      expect(await codes()).not.toContain('risk.above_appetite');
      expect((await admin.put('/api/admin/settings', { risk: { appetite: 30 } })).status).toBe(400);
      expect((await admin.put('/api/admin/settings', { risk: { appetite: 9 } })).status).toBe(200);
      expect(await codes()).toContain('risk.above_appetite');
      expect((await admin.get('/api/dashboard')).body.appetite).toMatchObject({ appetite: 9, unaccepted: 1 });

      const contributor = await userWithRole(app, admin, 'Contributor', 'risk-reader@test.example');
      expect(
        (await contributor.client.post(`/api/risks/${risk.id}/acceptance`, { reason: 'We live with this one.' }))
          .status,
      ).toBe(403);
      expect((await admin.post(`/api/risks/${risk.id}/acceptance`, { reason: 'short' })).status).toBe(400);
      const acc = await admin.post(`/api/risks/${risk.id}/acceptance`, {
        reason: 'Offline backups are tested, the rest is insured.',
        validUntil: day(180),
      });
      expect(acc.status).toBe(201);
      expect(acc.body).toMatchObject({ appetite: 9, score: 12, above: true, accepted: true });
      expect(acc.body.items[0]).toMatchObject({
        sealValid: true,
        current: true,
        score: 12,
        accepted_by_name: 'Administrator',
      });
      expect((await admin.get(`/api/records/risks/${risk.id}`)).body.status).toBe('accepted');
      expect(await codes()).not.toContain('risk.above_appetite');
      expect((await admin.get('/api/dashboard')).body.appetite.unaccepted).toBe(0);

      // The risk got worse: the acceptance was for a lower score and no longer covers it.
      await admin.patch(`/api/records/risks/${risk.id}`, { data: { residual_impact: 5 } });
      expect((await admin.get(`/api/risks/${risk.id}/acceptance`)).body).toMatchObject({ score: 15, accepted: false });
      expect(await codes()).toContain('risk.above_appetite');

      // A statement changed in the database no longer fits its seal.
      run("UPDATE risk_acceptances SET statement = replace(statement, 'insured', 'ignored')");
      const tampered = (await admin.get(`/api/risks/${risk.id}/acceptance`)).body.items[0];
      expect(tampered.sealValid).toBe(false);
      const revoked = await admin.del(`/api/risks/${risk.id}/acceptance/${tampered.id}`);
      expect(revoked.body.items[0].revoked_at).toBeTruthy();
    });
  });

  describe('reporting deadlines of incidents', () => {
    it('counts from detection, for the incidents a rule is for', async () => {
      const settings = (await admin.get('/api/admin/settings')).body.settings;
      expect(settings.incidents.deadlines.every((d: any) => !d.enabled)).toBe(true);
      const deadlines = settings.incidents.deadlines.map((d: any) => ({
        ...d,
        enabled: d.id === 'ch-isg' || d.id === 'gdpr-breach',
      }));
      expect((await admin.put('/api/admin/settings', { incidents: { deadlines } })).status).toBe(200);

      const detected = new Date(Date.now() - 30 * 3_600_000).toISOString();
      const inc = (
        await admin.post('/api/records/incidents', {
          title: 'Intrusion',
          data: {
            type: 'security',
            severity: 'critical',
            description: 'x',
            detected_at: detected,
            personal_data: true,
          },
        })
      ).body;
      const minor = (
        await admin.post('/api/records/incidents', {
          title: 'Lost badge',
          data: { type: 'physical', severity: 'low', description: 'x' },
        })
      ).body;
      expect((await admin.get(`/api/incidents/${minor.id}/deadlines`)).body).toEqual([]);
      const list = (await admin.get(`/api/records/incidents/${inc.id}`)).body.deadlines;
      expect(list.map((d: any) => [d.rule, d.state])).toEqual([
        ['ch-isg', 'overdue'],
        ['gdpr-breach', 'open'],
      ]);
      expect(list[1].hoursLeft).toBeCloseTo(42, 0);
      expect((await admin.get('/api/dashboard')).body.deadlines.length).toBe(2);
      expect((await admin.get(`/api/records/incidents/${inc.id}/check`)).body.map((f: any) => f.code)).toEqual(
        expect.arrayContaining(['incident.deadline.ch-isg', 'incident.deadline.gdpr-breach']),
      );

      const marked = await admin.put(`/api/incidents/${inc.id}/deadlines/gdpr-breach`, {});
      expect(marked.body.find((d: any) => d.rule === 'gdpr-breach').state).toBe('met');
      const late = await admin.put(`/api/incidents/${inc.id}/deadlines/ch-isg`, {
        at: new Date(Date.now() - 3_600_000).toISOString(),
      });
      expect(late.body.find((d: any) => d.rule === 'ch-isg').state).toBe('late');
      expect(
        (
          await admin.put(`/api/incidents/${inc.id}/deadlines/ch-isg`, {
            at: new Date(Date.now() + 86_400_000).toISOString(),
          })
        ).status,
      ).toBe(400);
      expect((await admin.get('/api/dashboard')).body.deadlines).toEqual([]);
      // Editing the incident keeps what was noted.
      await admin.patch(`/api/records/incidents/${inc.id}`, { data: { root_cause: 'Unpatched gateway' } });
      expect((await admin.get(`/api/incidents/${inc.id}/deadlines`)).body.map((d: any) => d.state)).toEqual([
        'late',
        'met',
      ]);
      const undone = await admin.put(`/api/incidents/${inc.id}/deadlines/ch-isg`, { done: false });
      expect(undone.body.find((d: any) => d.rule === 'ch-isg').state).toBe('overdue');
    });
  });
});
