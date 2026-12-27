import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { login, setup, type Client } from './helpers.js';

let app: FastifyInstance;
let admin: Client;

beforeAll(async () => {
  ({ app, admin } = await setup());
});
afterAll(async () => {
  await app.close();
});

/** Somebody with one role that holds exactly these permissions. */
async function person(name: string, permissions: string[]): Promise<Client> {
  const role = await admin.post('/api/admin/roles', { name, permissions });
  expect(role.status).toBe(201);
  const email = `${name.toLowerCase().replace(/\W/g, '')}@test.example`;
  expect(
    (await admin.post('/api/admin/users', { email, name, password: 'another-long-password', roleIds: [role.body.id] }))
      .status,
  ).toBe(201);
  return login(app, email, 'another-long-password');
}

describe('training campaigns and access reviews have permissions of their own', () => {
  it('gives the roles there were the access review rights they had through campaigns', async () => {
    const roles = (await admin.get('/api/admin/roles')).body as any[];
    const of = (name: string) => roles.find((r) => r.name === name).permissions as string[];
    expect(of('ISMS Manager')).toEqual(
      expect.arrayContaining(['campaigns.read', 'campaigns.manage', 'access_reviews.read', 'access_reviews.manage']),
    );
    for (const name of ['Contributor', 'Auditor']) {
      expect(of(name)).toEqual(expect.arrayContaining(['campaigns.read', 'access_reviews.read']));
      expect(of(name)).not.toContain('access_reviews.manage');
    }
    expect(of('Employee')).not.toContain('access_reviews.read');
    const keys = (await admin.get('/api/meta')).body.permissions.map((p: any) => p.key);
    expect(keys).toEqual(
      expect.arrayContaining(['campaigns.read', 'campaigns.manage', 'access_reviews.read', 'access_reviews.manage']),
    );
  });

  it('keeps the two kinds apart', async () => {
    const record = async (module: string, body: object) => {
      const r = await admin.post(`/api/records/${module}`, body);
      expect(r.status).toBe(201);
      return r.body;
    };
    const training = await record('trainings', {
      title: 'Security awareness',
      status: 'active',
      data: { kind: 'elearning' },
    });
    const asset = await record('assets', {
      title: 'ERP',
      status: 'active',
      data: { type: 'application', access_review: 'yearly' },
    });
    const campaign = (await admin.post('/api/campaigns', { kind: 'training', recordId: training.id })).body;
    const review = (await admin.post('/api/campaigns', { kind: 'access_review', recordId: asset.id })).body;
    expect(campaign.kind).toBe('training');
    expect(review.kind).toBe('access_review');
    const kindsOf = async (c: Client, query = '') => [
      ...new Set((await c.get(`/api/campaigns${query}`)).body.map((x: any) => x.kind)),
    ];
    expect(await kindsOf(admin)).toEqual(expect.arrayContaining(['training', 'access_review']));

    // Training campaigns only: access reviews are refused, in the list, by address and when starting one.
    const trainer = await person('Trainer', ['trainings.read', 'assets.read', 'campaigns.manage']);
    expect(await kindsOf(trainer)).toEqual(['training']);
    expect(await kindsOf(trainer, '?kind=training')).toEqual(['training']);
    expect((await trainer.get('/api/campaigns?kind=access_review')).status).toBe(403);
    expect((await trainer.get(`/api/campaigns?recordId=${asset.id}`)).body).toEqual([]);
    expect((await trainer.get(`/api/campaigns/${campaign.id}`)).status).toBe(200);
    expect((await trainer.get(`/api/campaigns/${review.id}`)).status).toBe(403);
    expect((await trainer.raw(`/api/campaigns/${review.id}/export.csv`)).status).toBe(403);
    expect((await trainer.post(`/api/campaigns/${review.id}/load`, {})).status).toBe(403);
    expect((await trainer.post(`/api/campaigns/${review.id}/send`, {})).status).toBe(403);
    expect((await trainer.del(`/api/campaigns/${review.id}`)).status).toBe(403);
    expect((await trainer.post('/api/campaigns', { kind: 'access_review', recordId: asset.id })).status).toBe(403);
    expect((await trainer.post('/api/campaigns', { kind: 'training', recordId: training.id })).status).toBe(201);

    // Access reviews, reading only.
    const reader = await person('Review reader', ['trainings.read', 'assets.read', 'access_reviews.read']);
    expect(await kindsOf(reader)).toEqual(['access_review']);
    expect((await reader.get('/api/campaigns?kind=training')).status).toBe(403);
    expect((await reader.get(`/api/campaigns/${review.id}`)).status).toBe(200);
    expect((await reader.get(`/api/campaigns/${campaign.id}`)).status).toBe(403);
    expect((await reader.post('/api/campaigns', { kind: 'access_review', recordId: asset.id })).status).toBe(403);
    expect((await reader.del(`/api/campaigns/${review.id}`)).status).toBe(403);

    // Access reviews, managing: starts and deletes reviews, and nothing of the trainings.
    const owner = await person('Review manager', ['trainings.read', 'assets.read', 'access_reviews.manage']);
    expect(await kindsOf(owner)).toEqual(['access_review']);
    const made = await owner.post('/api/campaigns', { kind: 'access_review', recordId: asset.id });
    expect(made.status).toBe(201);
    expect((await owner.del(`/api/campaigns/${made.body.id}`)).status).toBe(200);
    expect((await owner.post('/api/campaigns', { kind: 'training', recordId: training.id })).status).toBe(403);
    expect((await owner.del(`/api/campaigns/${campaign.id}`)).status).toBe(403);
    expect((await owner.get('/api/campaigns/defender/simulations')).status).toBe(403);
    expect((await owner.post(`/api/campaigns/${campaign.id}/follow-up`, { trainingId: training.id })).status).toBe(403);

    // Neither: nothing is listed, and nothing is looked up.
    const nobody = await person('Asset reader', ['trainings.read', 'assets.read']);
    expect((await nobody.get('/api/campaigns')).status).toBe(403);
    expect((await nobody.get(`/api/campaigns/${review.id}`)).status).toBe(403);
    expect((await nobody.get('/api/campaigns/no-such-campaign')).status).toBe(403);
    // Somebody who may read one kind learns of a missing campaign that it is missing.
    expect((await reader.get('/api/campaigns/no-such-campaign')).status).toBe(404);
  });
});
