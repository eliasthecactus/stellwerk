import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { all } from '../src/db.js';
import { formatPeople, parsePeople } from '../src/modules.js';
import { nextAssetReview, startAssetReviews } from '../src/services/assetReviews.js';
import { settle } from '../src/services/events.js';
import { setGraphEndpoints } from '../src/services/kpis.js';
import { day } from './day.js';

// The review cycle counts its days in UTC (`day(0)` in assurance.ts), so the test does too.
const mails = (to: string) =>
  all<{ subject: string }>('SELECT subject FROM outbox WHERE recipient = ? ORDER BY created_at', to).map(
    (m) => m.subject,
  );

describe('asset review cycle', () => {
  let app: FastifyInstance;
  let admin: Client;
  let mock: http.Server;
  let searches: string[] = [];
  let selected: string[] = [];
  beforeAll(async () => {
    ({ app, admin } = await setup());
    mock = http.createServer((req, res) => {
      const url = new URL(req.url!, 'http://x');
      const json = (code: number, body: object) => {
        res.writeHead(code, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (url.pathname.endsWith('/oauth2/v2.0/token')) return json(200, { access_token: 't', expires_in: 3600 });
      if (url.pathname === '/graph/v1.0/users') {
        searches.push(url.searchParams.get('$search') ?? '');
        selected.push(url.searchParams.get('$select') ?? '');
        return json(200, {
          value: [
            {
              displayName: 'Meier, Anna',
              mail: 'Anna.Meier@x.example',
              mobilePhone: ' 079 000  00 01 ',
              businessPhones: ['031 000 00 01', ''],
            },
            { displayName: 'No Mailbox', mail: null, userPrincipalName: 'nomail@x.example', businessPhones: [] },
            { displayName: 'Anna Local', mail: 'Anna.Local@test.example', mobilePhone: '079 000 00 02' },
          ],
          '@odata.nextLink': `http://${req.headers.host}/graph/v1.0/users?page=2`,
        });
      }
      return json(404, {});
    });
    await new Promise<void>((r) => mock.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`;
    setGraphEndpoints(`${base}/graph`, `${base}/login`);
  });
  afterAll(async () => {
    setGraphEndpoints(null, null);
    await shutdown(app);
    await new Promise((r) => mock.close(r));
  });

  it('keeps people as names with addresses', () => {
    expect(parsePeople('Meier, Anna <Anna@x.example>; bob@x.example\n bob@x.example ')).toEqual([
      { name: 'Meier, Anna', email: 'anna@x.example' },
      { name: '', email: 'bob@x.example' },
    ]);
    expect(formatPeople([{ name: 'A; <B>', email: 'a@x.example' }])).toBe('A   B <a@x.example>');
    expect(nextAssetReview('2026-01-31', 'monthly', '2026-02-10')).toBe('2026-02-28');
    expect(nextAssetReview(null, 'none')).toBeNull();
  });

  it('finds people among the users and in Microsoft 365', async () => {
    await userWithRole(app, admin, 'Contributor', 'anna.local@test.example');
    const local = (await admin.get('/api/people/search?q=contrib')).body;
    expect(local.items).toEqual([{ name: 'Contributor', email: 'anna.local@test.example', source: 'user' }]);
    expect(searches).toHaveLength(0);

    await admin.put('/api/admin/settings', {
      integrations: {
        m365: { enabled: true, tenantId: 'tenant-1', clientId: 'client-1', clientSecret: 'graph-secret' },
      },
    });
    const both = (await admin.get(`/api/people/search?q=${encodeURIComponent('an"na')}`)).body;
    // Only the first page is read, and a quote cannot leave the search term.
    expect(searches).toEqual(['"displayName:an na" OR "mail:an na" OR "userPrincipalName:an na"']);
    expect(both.items).toContainEqual({ name: 'Meier, Anna', email: 'anna.meier@x.example', source: 'm365' });
    expect(both.items).toContainEqual({ name: 'No Mailbox', email: 'nomail@x.example', source: 'm365' });

    // Phone numbers only where they are asked for. Somebody who is a user as well is there once.
    expect(selected).toEqual(['displayName,mail,userPrincipalName']);
    expect(both.items.some((p: any) => 'phones' in p)).toBe(false);
    const { items } = (await admin.get('/api/people/search?q=anna&phones=true')).body;
    expect(selected[1]).toBe('displayName,mail,userPrincipalName,mobilePhone,businessPhones');
    expect(items).toHaveLength(3);
    expect(Object.fromEntries(items.map((p: any) => [p.email, [p.source, p.phones]]))).toEqual({
      'anna.local@test.example': ['user', [{ kind: 'mobile', number: '079 000 00 02' }]],
      'anna.meier@x.example': [
        'm365',
        [
          { kind: 'mobile', number: '079 000 00 01' },
          { kind: 'office', number: '031 000 00 01' },
        ],
      ],
      'nomail@x.example': ['m365', []],
    });
    expect((await admin.get('/api/people/search?q=anna&phones=maybe')).status).toBe(400);

    const auditor = await userWithRole(app, admin, 'Auditor', 'auditor.people@test.example');
    expect((await auditor.client.get('/api/people/search?q=anna')).status).toBe(403);
    await admin.put('/api/admin/settings', { integrations: { m365: { enabled: false } } });
  });

  it('starts a review, reminds the reviewers and moves the date on when the task is done', async () => {
    const me = (await admin.get('/api/me')).body;
    expect(
      (
        await admin.post('/api/records/assets', {
          title: 'Bad',
          data: { type: 'application', reviewers: 'not an address' },
        })
      ).status,
    ).toBe(400);
    const asset = (
      await admin.post('/api/records/assets', {
        title: 'Payroll system',
        owner_id: me.id,
        data: {
          type: 'application',
          review_cycle: 'yearly',
          reviewers: 'Meier, Anna <Anna.Meier@x.example>; anna.local@test.example',
          review_reminders: true,
        },
      })
    ).body;
    expect(asset.data.reviewers).toBe('Meier, Anna <anna.meier@x.example>; anna.local@test.example');
    const url = `/api/records/assets/${asset.id}`;
    await settle();
    // A cycle without a date starts one cycle from today.
    expect((await admin.get(url)).body.data.review_date).toBe(nextAssetReview(null, 'yearly'));
    expect(startAssetReviews()).toBe(0);

    await admin.patch(url, { data: { review_date: day(20) } });
    expect(startAssetReviews()).toBe(1);
    expect(startAssetReviews()).toBe(0);
    const tasks = async () =>
      (await admin.get(url)).body.links.filter((l: any) => l.record.module === 'tasks').map((l: any) => l.record);
    const [task] = await tasks();
    expect(task.title).toBe('Review asset: Payroll system');
    const full = (await admin.get(`/api/records/tasks/${task.id}`)).body;
    // The task goes to the first reviewer who can sign in, not to somebody who only has an address.
    expect(full.owner.name).toBe('Contributor');
    expect(full.data.due_date).toBe(day(20));
    expect(mails('anna.meier@x.example')).toEqual([`Review due: ${asset.ref} Payroll system`]);
    expect(mails('anna.local@test.example')).toContain(`Review due: ${asset.ref} Payroll system`);

    // Past its date and still open: one more mail, once.
    await admin.patch(url, { data: { review_date: day(-2) } });
    expect(startAssetReviews()).toBe(1);
    expect(mails('anna.meier@x.example')).toHaveLength(2);
    startAssetReviews();
    startAssetReviews();
    expect(mails('anna.meier@x.example')).toEqual([
      `Review due: ${asset.ref} Payroll system`,
      `Review due: ${asset.ref} Payroll system`,
      `Review overdue: ${asset.ref} Payroll system`,
    ]);

    const second = (await tasks()).find((t: any) => t.id !== task.id);
    await admin.patch(`/api/records/tasks/${second.id}`, { status: 'done' });
    await settle();
    const after = (await admin.get(url)).body.data;
    expect(after.last_review).toBe(day(0));
    expect(after.review_date).toBe(nextAssetReview(day(-2), 'yearly'));

    // Without the switch nobody is mailed, and a retired asset is left alone.
    await admin.patch(url, { data: { review_reminders: false, review_date: day(3) } });
    expect(startAssetReviews()).toBe(1);
    expect(mails('anna.meier@x.example')).toHaveLength(3);
    await admin.patch(url, { status: 'retired', data: { review_date: day(1) } });
    expect(startAssetReviews()).toBe(0);
  });
});
