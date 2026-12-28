import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { client, login, publish, setup, userWithRole, type Client } from './helpers.js';
import { shutdown } from '../src/app.js';
import { areaOf } from '../src/access.js';
import { loadUser, provisionSsoUser } from '../src/auth.js';
import { all, one, run } from '../src/db.js';
import { isDate } from '../src/modules.js';
import { checkConnection } from '../src/services/certificates.js';
import { checkHost, unmapped } from '../src/services/requests.js';
import { refreshAllControls } from '../src/services/assurance.js';
import { dueItems } from '../src/services/reminders.js';
import { verifyAuditChain } from '../src/services/audit.js';
import { acknowledgementHousekeeping } from '../src/services/acknowledgements.js';
import { setTestToolChat } from '../src/services/ai.js';
import { settle } from '../src/services/events.js';
import { ismsDigest } from '../src/services/knowledge.js';
import { Ctx, assuranceData } from '../src/services/reportData.js';
import { startReassessments } from '../src/services/supplierCycle.js';
import { runDateTriggers } from '../src/services/workflows.js';

let app: FastifyInstance;
let admin: Client;
beforeAll(async () => {
  ({ app, admin } = await setup());
});
afterAll(async () => {
  setTestToolChat(null);
  await shutdown(app);
});

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe('sign-in and access rules', () => {
  it('does not let a made-up bearer token carry a browser session', async () => {
    expect(areaOf('/api/auth/login', 'Bearer x')).toBe('portal');
    expect(areaOf('/api/me', 'Bearer x')).toBe('api');
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@test.example', password: 'correct-horse-battery' },
    });
    const cookie = `sw_session=${res.cookies.find((c) => c.name === 'sw_session')!.value}`;
    expect((await client(app, { cookie }).get('/api/me')).status).toBe(200);
    expect((await client(app, { cookie, authorization: 'Bearer swk_made-up' }).get('/api/me')).status).toBe(401);
  });

  it('keeps an account with the identity it was linked to', async () => {
    await admin.post('/api/admin/users', { email: 'lea@corp.example', name: 'Lea', password: 'another-long-password' });
    const id = provisionSsoUser({ oid: 'oid-lea', email: 'lea@corp.example', name: 'Lea' });
    expect(provisionSsoUser({ oid: 'oid-lea', email: 'lea@corp.example', name: 'Lea' })).toBe(id);
    expect(() => provisionSsoUser({ oid: 'oid-other', email: 'lea@corp.example', name: 'Somebody' })).toThrow(
      /another identity/,
    );
    expect(() => provisionSsoUser({ oid: 'oid-other', preferred_username: 'lea@corp.example' })).toThrow(
      /another identity/,
    );
    await admin.post('/api/admin/users', { email: 'tom@corp.example', name: 'Tom', password: 'another-long-password' });
    expect(() => provisionSsoUser({ oid: 'oid-tom', email: 'tom@corp.example', email_verified: false })).toThrow(
      /not verified/,
    );
    // An account from provisioning carries the identifier of the provisioning and is still found by its address.
    run("UPDATE users SET source = 'scim', external_id = 'tom-nickname' WHERE email = 'tom@corp.example'");
    expect(
      one<any>('SELECT email FROM users WHERE id = ?', provisionSsoUser({ oid: 'oid-tom', email: 'tom@corp.example' }))!
        .email,
    ).toBe('tom@corp.example');
  });

  it('sends addresses of a single sign-on domain to the identity provider', async () => {
    await admin.post('/api/admin/users', { email: 'ida@sso.example', name: 'Ida', password: 'another-long-password' });
    const ida = await login(app, 'ida@sso.example', 'another-long-password');
    expect(
      (await admin.put('/api/admin/settings', { auth: { oidc: { enabled: true, domains: 'sso.example' } } })).status,
    ).toBe(200);
    const again = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'ida@sso.example', password: 'another-long-password' },
    });
    expect(again.statusCode).toBe(403);
    expect(
      (
        await ida.post('/api/me/password', {
          currentPassword: 'another-long-password',
          newPassword: 'yet-another-long-one',
        })
      ).status,
    ).toBe(403);
    // Everybody else, and the emergency administrator, still use their password.
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: 'admin@test.example', password: 'correct-horse-battery' },
        })
      ).statusCode,
    ).toBe(200);
    await admin.put('/api/admin/settings', { auth: { oidc: { enabled: false, domains: '' } } });
  });

  it('leaves the second factor of the emergency administrator to the command line', async () => {
    const users = (await admin.get('/api/admin/users')).body as any[];
    const manager = await userWithRole(app, admin, 'Administrator', 'second-admin@test.example');
    expect(
      (await manager.client.del(`/api/admin/users/${users.find((u) => u.email === 'admin@test.example').id}/totp`))
        .status,
    ).toBe(403);
  });
});

describe('outgoing requests', () => {
  it('reads an IPv4 address written as IPv6', async () => {
    expect(unmapped('::ffff:a9fe:a9fe')).toBe('169.254.169.254');
    expect(unmapped('::ffff:169.254.169.254')).toBe('169.254.169.254');
    expect(unmapped('64:ff9b::a9fe:a9fe')).toBe('169.254.169.254');
    expect(unmapped('2001:db8::1')).toBe('2001:db8::1');
    await expect(checkHost(new URL('http://[::ffff:169.254.169.254]/latest/meta-data'))).rejects.toThrow(
      /link-local or metadata/,
    );
    await expect(checkHost(new URL('http://169.254.169.254/'))).rejects.toThrow(/link-local or metadata/);
    await expect(checkHost(new URL('http://127.0.0.1/'))).resolves.toBeUndefined();
  });
});

describe('checking a mail server', () => {
  const server = (talk: (sock: net.Socket) => void) =>
    new Promise<{ port: number; close: () => void }>((resolve) => {
      const s = net.createServer(talk);
      s.listen(0, '127.0.0.1', () => resolve({ port: (s.address() as net.AddressInfo).port, close: () => s.close() }));
    });

  it('reads the code of a reply with one line', async () => {
    const s = await server((sock) => {
      sock.write('220 mail.example ESMTP\r\n');
      sock.on('data', (d) =>
        sock.write(
          String(d).startsWith('EHLO') ? '250-mail.example\r\n250 SIZE 1000\r\n' : '454 TLS not available\r\n',
        ),
      );
    });
    await expect(checkConnection(`smtp://127.0.0.1:${s.port}`)).rejects.toThrow(/does not offer STARTTLS/);
    s.close();
  });

  it('gives up when the server hangs up', async () => {
    const s = await server((sock) => sock.end());
    await expect(checkConnection(`smtp://127.0.0.1:${s.port}`)).rejects.toThrow(/closed the connection/);
    s.close();
  });
});

describe('dates and reminders', () => {
  it('takes only days that exist', async () => {
    expect(isDate('2026-02-28')).toBe(true);
    for (const wrong of ['2026-02-30', '2026-99-99', '2026-1-1', '', null, 20260101]) expect(isDate(wrong)).toBe(false);
    expect(
      (await admin.post('/api/records/evidence', { title: 'Scan', data: { collected_on: '2026-99-99' } })).status,
    ).toBe(400);
  });

  it('starts with a date that was saved before dates were checked', async () => {
    const control = (await admin.post('/api/records/controls', { title: 'Backups are tested' })).body;
    const evidence = (
      await admin.post('/api/records/evidence', {
        title: 'Restore test',
        data: { collected_on: '2026-01-10', result: 'pass' },
      })
    ).body;
    expect(
      (await admin.post('/api/links', { a: evidence.id, b: control.id, relation: 'evidence_for' })).status,
    ).toBeLessThan(300);
    run(
      "UPDATE records SET data = json_set(data, '$.collected_on', '2026-99-99', '$.result', 'fail') WHERE id = ?",
      evidence.id,
    );
    expect(() => refreshAllControls()).not.toThrow();
  });

  it('reminds of the review of an implemented control', async () => {
    const me = (await admin.get('/api/me')).body;
    const control = (
      await admin.post('/api/records/controls', {
        title: 'Access reviews',
        owner_id: me.id,
        status: 'implemented',
        data: { review_date: '2020-01-01' },
      })
    ).body;
    const na = (
      await admin.post('/api/records/controls', {
        title: 'Not ours',
        owner_id: me.id,
        status: 'not_applicable',
        data: { review_date: '2020-01-01' },
      })
    ).body;
    const due = dueItems(me.id, 7).map((d) => d.id);
    expect(due).toContain(control.id);
    expect(due).not.toContain(na.id);
  });
});

describe('audit log', () => {
  it('caps the page size and keeps the chain whole', async () => {
    const page = await admin.get('/api/admin/audit?limit=-1');
    expect(page.status).toBe(200);
    expect(page.body.items.length).toBe(1);
    expect((await admin.get('/api/admin/audit?limit=2.5')).body.items.length).toBe(2);
    expect(verifyAuditChain().ok).toBe(true);
  });
});

describe('restricted records', () => {
  it('keeps them out of the gaps and the proposals of people who may not see them', async () => {
    const outsider = await userWithRole(app, admin, 'Contributor', 'out@test.example');
    const group = (await admin.post('/api/admin/groups', { name: 'HR cases' })).body;
    const high = async (c: Client) => (await c.get('/api/overview')).body.gaps.counts.high as number;
    const before = { admin: await high(admin), outsider: await high(outsider.client) };
    // A risk that is to be reduced and has no control is a serious gap.
    const secret = (
      await admin.post('/api/records/risks', {
        title: 'Misconduct case Zebra',
        restricted_to: [group.id],
        data: { likelihood: 2, impact: 2, treatment: 'mitigate' },
      })
    ).body;
    expect(secret.restricted_to).toEqual([group.id]);
    expect(await high(admin)).toBe(before.admin + 1);
    expect(await high(outsider.client)).toBe(before.outsider);

    const viewer = loadUser(outsider.id, 'session')!;
    const boss = loadUser((await admin.get('/api/me')).body.id, 'session')!;
    expect(ismsDigest(boss, 'Zebra')).toContain('Zebra');
    expect(ismsDigest(viewer, 'Zebra')).not.toContain('Zebra');
    const period = { start: day(-30), end: day(0), compareStart: null, compareEnd: null };
    const gaps = (u: typeof viewer) => assuranceData(new Ctx(period, 'en', u), 'gaps') as any;
    expect(gaps(boss).counts.high).toBe(gaps(viewer).counts.high + 1);
    expect(JSON.stringify(gaps(viewer))).not.toContain('Zebra');

    // The model names the record in a change. The proposal shows its title only to somebody who may see it.
    await admin.put('/api/admin/settings', {
      ai: { provider: 'openai', apiKey: 'test-key', model: 'test-model', shareContext: true },
    });
    setTestToolChat(async (_system, turns) =>
      turns.at(-1)!.role === 'user'
        ? {
            text: '',
            calls: [
              { id: 'c1', name: 'link_records', args: { from: secret.ref, to: secret.id, relation: 'related' } },
              { id: 'c2', name: 'add_comment', args: { record: secret.ref, body: 'Seen' } },
            ],
            raw: {},
          }
        : { text: 'Proposed.', calls: [], raw: {} },
    );
    const mine = (await admin.post('/api/ai/ask', { question: 'Comment on it', allowChanges: true })).body.proposals;
    expect(mine[1].target).toMatchObject({ ref: secret.ref, title: 'Misconduct case Zebra' });
    expect(mine[0].fields).toContainEqual({ label: 'to', value: `${secret.ref} Misconduct case Zebra` });
    const theirs = await outsider.client.post('/api/ai/ask', { question: 'Comment on it', allowChanges: true });
    expect(theirs.status).toBe(200);
    expect(theirs.body.proposals).toHaveLength(2);
    expect(theirs.body.proposals.map((p: any) => p.target)).toEqual([null, null]);
    expect(JSON.stringify(theirs.body)).not.toContain('Zebra');
    setTestToolChat(null);
  });
});

describe('workflows', () => {
  it('does not call a metadata address from a webhook step', async () => {
    const wf = (
      await admin.post('/api/workflows', {
        name: 'Metadata',
        definition: {
          trigger: { type: 'manual' },
          steps: [{ type: 'webhook', url: 'http://[::ffff:169.254.169.254]/latest/meta-data' }],
        },
      })
    ).body;
    const res = await admin.post(`/api/workflows/${wf.id}/run`, {});
    expect(res.body.status).toBe('failed');
    expect(res.body.log[0].note).toMatch(/link-local or metadata/);
  });

  it('fires a date trigger when the conditions are met later', async () => {
    const wf = await admin.post('/api/workflows', {
      name: 'Review when ready',
      definition: {
        trigger: { type: 'date_reached', module: 'risks', field: 'review_date', daysBefore: 14 },
        conditions: [{ field: 'title', op: 'eq', value: 'Ready now' }],
        steps: [{ type: 'add_comment', body: 'The date is reached.' }],
      },
    });
    expect(wf.status).toBe(201);
    const risk = (
      await admin.post('/api/records/risks', {
        title: 'Not yet',
        data: { likelihood: 2, impact: 2, review_date: day(3) },
      })
    ).body;
    const comments = async () =>
      JSON.stringify((await admin.get(`/api/records/risks/${risk.id}`)).body.comments).split('The date is reached.')
        .length - 1;
    await runDateTriggers();
    await settle();
    expect(await comments()).toBe(0);
    await admin.patch(`/api/records/risks/${risk.id}`, { title: 'Ready now' });
    await runDateTriggers();
    await settle();
    await runDateTriggers();
    await settle();
    expect(await comments()).toBe(1);
  });
});

describe('supplier reassessment', () => {
  it('sends nothing when the task cannot be created, and goes on with the other suppliers', async () => {
    const me = (await admin.get('/api/me')).body;
    const supplier = async (title: string, email: string) =>
      (
        await admin.post('/api/records/suppliers', {
          title,
          status: 'active',
          owner_id: me.id,
          data: {
            contact_email: email,
            criticality: 'high',
            reassessment: 'yearly',
            reassessment_send: true,
            review_date: day(5),
          },
        })
      ).body;
    const broken = await supplier('Broken Hosting AG', 'security@broken.example');
    const fine = await supplier('Fine Hosting AG', 'security@fine.example');
    const form = (
      await admin.post('/api/forms', {
        name: 'Hardening questionnaire',
        require_signature: false,
        fields: [{ type: 'text', label: 'ISO certificate' }],
      })
    ).body;
    for (const s of [broken, fine])
      expect((await admin.post('/api/form-requests', { formId: form.id, recordId: s.id, notify: false })).status).toBe(
        201,
      );
    await settle();
    // A group the supplier was restricted to has been deleted since: the task for it cannot be created.
    run(`UPDATE records SET restricted_to = '["group-that-is-gone"]' WHERE id = ?`, broken.id);
    const requests = (id: string) =>
      one<{ n: number }>('SELECT COUNT(*) AS n FROM form_requests WHERE record_id = ?', id)!.n;
    const mails = (to: string) =>
      one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM outbox WHERE recipient = ? AND subject LIKE '%Hardening questionnaire'",
        to,
      )!.n;
    const before = requests(broken.id);

    expect(startReassessments()).toBe(1);
    expect(startReassessments()).toBe(0);
    expect(requests(broken.id)).toBe(before);
    expect(mails('security@broken.example')).toBe(0);
    expect(mails('security@fine.example')).toBe(1);

    run('UPDATE records SET restricted_to = NULL WHERE id = ?', broken.id);
    expect(startReassessments()).toBe(1);
    expect(mails('security@broken.example')).toBe(1);
  });
});

describe('policy acknowledgement', () => {
  it('does not bring back somebody who was taken off a campaign', async () => {
    const staff = await userWithRole(app, admin, 'Contributor', 'staff@test.example');
    const group = (await admin.post('/api/admin/groups', { name: 'Field service', memberIds: [staff.id] })).body;
    const policy = (
      await admin.post('/api/records/policies', {
        title: 'Clean desk policy',
        data: { version: '1.0', content: 'Lock your screen.', summary: 'Rules.' },
      })
    ).body;
    await publish(admin, 'policies', policy.id);
    const created = await admin.post('/api/acknowledgements', {
      policyId: policy.id,
      groups: [group.id],
      followGroups: true,
    });
    expect(created.status).toBe(201);
    const url = `/api/acknowledgements/${created.body.id}`;
    const mails = () =>
      one<{ n: number }>("SELECT COUNT(*) AS n FROM outbox WHERE recipient = 'staff@test.example'")!.n;
    const recipients = async () => (await admin.get(url)).body.recipients as any[];
    const sent = mails();
    expect(await recipients()).toHaveLength(1);

    expect((await admin.del(`${url}/recipients/${(await recipients())[0].id}`)).status).toBe(200);
    acknowledgementHousekeeping();
    acknowledgementHousekeeping();
    expect(await recipients()).toHaveLength(0);
    expect(mails()).toBe(sent);

    // Asking the person again by hand takes the removal back, also for the background job.
    expect((await admin.post(`${url}/recipients`, { users: [staff.id] })).status).toBe(200);
    expect(await recipients()).toHaveLength(1);
    expect(mails()).toBe(sent + 1);
    expect(all('SELECT 1 FROM ack_excluded WHERE campaign_id = ?', created.body.id)).toHaveLength(0);
  });
});

describe('provisioning', () => {
  it('takes a new address from a patch and leaves memberships it did not make', async () => {
    await admin.put('/api/admin/settings', { scim: { enabled: true } });
    const token = (await admin.post('/api/admin/scim-tokens', { name: 'Entra' })).body.token;
    const scim = client(app, { authorization: `Bearer ${token}`, 'content-type': 'application/scim+json' });
    const user = (
      await scim.post(
        '/scim/v2/Users',
        JSON.stringify({ userName: 'mia@corp.example', displayName: 'Mia', active: true }),
      )
    ).body;
    const byPath = await scim.patch(
      `/scim/v2/Users/${user.id}`,
      JSON.stringify({
        Operations: [{ op: 'replace', path: 'emails[type eq "work"].value', value: 'Mia.Meier@corp.example' }],
      }),
    );
    expect(byPath.body).toMatchObject({
      userName: 'mia.meier@corp.example',
      emails: [{ value: 'mia.meier@corp.example' }],
    });
    const byList = await scim.patch(
      `/scim/v2/Users/${user.id}`,
      JSON.stringify({
        Operations: [{ op: 'replace', value: { emails: [{ value: 'mia@corp.example', primary: true }] } }],
      }),
    );
    expect(byList.body.userName).toBe('mia@corp.example');

    // One group with a member added in the application, one with a member from provisioning.
    const local = (await admin.post('/api/admin/groups', { name: 'Local reviewers', memberIds: [user.id] })).body;
    const remove = (group: string) =>
      scim.patch(
        `/scim/v2/Groups/${group}`,
        JSON.stringify({ Operations: [{ op: 'remove', path: `members[value eq "${user.id}"]` }] }),
      );
    const member = (group: string) =>
      !!one('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?', group, user.id);
    expect((await remove(local.id)).status).toBe(204);
    expect(member(local.id)).toBe(true);
    const synced = (
      await scim.post('/scim/v2/Groups', JSON.stringify({ displayName: 'SG-Reviewers', members: [{ value: user.id }] }))
    ).body;
    expect(member(synced.id)).toBe(true);
    await remove(synced.id);
    expect(member(synced.id)).toBe(false);
  });
});

describe('command line tool', () => {
  it('leaves a staged restore to the server', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stellwerk-cli-'));
    const staged = path.join(dir, '_restore', '_backup', 'stellwerk.db');
    fs.mkdirSync(path.dirname(staged), { recursive: true });
    fs.writeFileSync(staged, 'not a database, and never opened');
    fs.writeFileSync(path.join(dir, '_restore.json'), JSON.stringify({ name: 'staged.tar.gz' }));
    const root = path.resolve(import.meta.dirname, '..');
    const cli = (...args: string[]) =>
      spawnSync(path.join(root, '..', 'node_modules', '.bin', 'tsx'), [path.join(root, 'src', 'cli.ts'), ...args], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, DATA_DIR: dir, DB_FILE: '', BACKUP_DIR: '' },
      });

    const list = cli('list-backups');
    expect(list.status, list.stderr).toBe(0);
    expect(fs.existsSync(staged)).toBe(true);
    expect(fs.existsSync(path.join(dir, '_restore.json'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '_before-restore'))).toBe(false);

    // What these commands change would be replaced by the restore, so they wait for it.
    for (const command of ['access-off', 'reset-admin']) {
      const res = cli(command);
      expect(res.status).toBe(1);
      expect(res.stdout).toMatch(/restore is staged/);
    }
    expect(fs.existsSync(staged)).toBe(true);
  }, 60_000);
});
