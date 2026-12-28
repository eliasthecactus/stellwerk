import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import * as tar from 'tar';
import { client, login, setup, userWithRole, type Client } from './helpers.js';
import { setTestToolChat, type ChatTurn } from '../src/services/ai.js';
import { applyPendingRestore } from '../src/restore-boot.js';
import { nextRun, restoreBackup } from '../src/services/backup.js';
import { config } from '../src/config.js';

let app: FastifyInstance;
let admin: Client;

beforeAll(async () => {
  ({ app, admin } = await setup());
});
afterAll(async () => {
  setTestToolChat(null);
  await app.close();
});

const ADMIN = 'admin@test.example';
const discover = async (email: string) => (await client(app).post('/api/auth/discover', { email })).body.method;

describe('sign-in and the emergency administrator', () => {
  let adminId: string;

  it('asks for the email first and sends single sign-on domains to the identity provider', async () => {
    expect(await discover('someone@corp.example')).toBe('password');
    const r = await admin.put('/api/admin/settings', {
      auth: {
        oidc: {
          enabled: true,
          issuer: 'https://login.example/tenant/v2.0',
          clientId: 'id',
          clientSecret: 'secret',
          domains: '@Corp.Example; test.example',
        },
      },
    });
    expect(r.status).toBe(200);
    expect(r.body.settings.auth.oidc.domains).toBe('corp.example, test.example');
    expect(await discover('someone@corp.example')).toBe('sso');
    expect(await discover('Someone@CORP.example')).toBe('sso');
    expect(await discover('someone@elsewhere.example')).toBe('password');
    // The emergency administrator's domain is a single sign-on domain, and still it gets the password field.
    expect(await discover(ADMIN)).toBe('password');
    expect(await discover('other@test.example')).toBe('sso');
  });

  it('lets the emergency administrator in with the password when password sign-in is off', async () => {
    await userWithRole(app, admin, 'Auditor', 'auditor@elsewhere.example');
    expect((await admin.put('/api/admin/settings', { auth: { localEnabled: false } })).status).toBe(200);
    expect(await discover('auditor@elsewhere.example')).toBe('sso');
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'auditor@elsewhere.example', password: 'another-long-password' },
    });
    expect(blocked.statusCode).toBeGreaterThanOrEqual(400);
    const again = await login(app, ADMIN, 'correct-horse-battery');
    expect((await again.get('/api/me')).status).toBe(200);
    await admin.put('/api/admin/settings', { auth: { localEnabled: true } });
  });

  it('does not let anyone lock the emergency administrator out in the user admin', async () => {
    const users = (await admin.get('/api/admin/users')).body as any[];
    const me = users.find((u) => u.email === ADMIN);
    adminId = me.id;
    expect(me.emergency).toBe(true);
    expect(users.filter((u) => u.emergency)).toHaveLength(1);
    expect((await admin.patch(`/api/admin/users/${adminId}`, { active: false })).status).toBe(409);
    expect((await admin.patch(`/api/admin/users/${adminId}`, { email: 'new@test.example' })).body.error).toMatch(
      /ADMIN_EMAIL/,
    );
    expect((await admin.patch(`/api/admin/users/${adminId}`, { roleIds: [] })).status).toBe(409);
    // Another administrator cannot delete it either.
    const second = await userWithRole(app, admin, 'Administrator', 'second@elsewhere.example');
    expect((await second.client.del(`/api/admin/users/${adminId}`)).status).toBe(409);
    expect((await second.client.patch(`/api/admin/users/${adminId}`, { active: false })).status).toBe(409);
    expect((await admin.patch(`/api/admin/users/${adminId}`, { name: 'Chief admin' })).status).toBe(200);
  });

  it('keeps SCIM away from the emergency administrator', async () => {
    await admin.put('/api/admin/settings', { scim: { enabled: true } });
    const token = (await admin.post('/api/admin/scim-tokens', { name: 'Entra' })).body.token;
    const scim = client(app, { authorization: `Bearer ${token}`, 'content-type': 'application/scim+json' });
    const created = await scim.post(
      '/scim/v2/Users',
      JSON.stringify({ schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: ADMIN, active: true }),
    );
    expect(created.status).toBe(409);
    const patch = await scim.patch(
      `/scim/v2/Users/${adminId}`,
      JSON.stringify({
        schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
        Operations: [{ op: 'replace', path: 'active', value: false }],
      }),
    );
    expect(patch.status).toBe(409);
    expect((await scim.del(`/scim/v2/Users/${adminId}`)).status).toBe(409);
    expect((await admin.get('/api/me')).status).toBe(200);
  });
});

describe('AI assistant with changes', () => {
  let calls: ChatTurn[][] = [];

  beforeAll(async () => {
    await admin.put('/api/admin/settings', {
      ai: { provider: 'openai', apiKey: 'test-key', model: 'test-model', shareContext: true },
    });
    // The fake model looks up the registers first, then proposes a new risk, then answers.
    setTestToolChat(async (_system, turns, tools) => {
      calls.push(turns);
      expect(tools.some((t) => t.name === 'create_record')).toBe(true);
      const last = turns.at(-1)!;
      if (last.role === 'user')
        return {
          text: '',
          calls: [{ id: 'c1', name: 'list_modules', args: {} }],
          raw: { role: 'assistant', content: null },
        };
      if (last.role === 'tool' && last.results[0].name === 'list_modules') {
        expect(last.results[0].content).toContain('risks');
        return {
          text: 'I will propose it.',
          calls: [
            {
              id: 'c2',
              name: 'create_record',
              args: { module: 'risks', title: 'Ransomware on the file server', data: { likelihood: 3, impact: 4 } },
            },
          ],
          raw: {},
        };
      }
      return { text: 'I proposed the risk "Ransomware on the file server".', calls: [], raw: {} };
    });
  });

  it('answers read only unless changes are switched on', async () => {
    const { setTestCompletion } = await import('../src/services/ai.js');
    setTestCompletion(async () => 'Read-only answer');
    const r = await admin.post('/api/ai/ask', { question: 'Add a risk for ransomware' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ answer: 'Read-only answer', proposals: [] });
    expect(calls).toHaveLength(0);
    setTestCompletion(null);
  });

  it('proposes changes and only applies them on request, with the permissions of the person', async () => {
    const before = (await admin.get('/api/records/risks')).body;
    const count = (before.items ?? before).length;
    const r = await admin.post('/api/ai/ask', { question: 'Add a risk for ransomware', allowChanges: true });
    expect(r.status).toBe(200);
    expect(r.body.answer).toContain('proposed');
    expect(r.body.proposals).toHaveLength(1);
    const p = r.body.proposals[0];
    expect(p).toMatchObject({ tool: 'create_record', title: 'Create record' });
    expect(p.fields).toEqual(
      expect.arrayContaining([
        { label: 'title', value: 'Ransomware on the file server' },
        { label: 'likelihood', value: '3' },
      ]),
    );
    const after = (await admin.get('/api/records/risks')).body;
    expect((after.items ?? after).length).toBe(count);

    // Somebody else cannot apply it.
    const auditor = await userWithRole(app, admin, 'Auditor', 'auditor2@elsewhere.example');
    expect((await auditor.client.post('/api/ai/apply', { id: p.id })).status).toBe(404);

    const applied = await admin.post('/api/ai/apply', { id: p.id });
    expect(applied.status).toBe(200);
    expect(applied.body.ref).toMatch(/^RSK-/);
    expect((await admin.post('/api/ai/apply', { id: p.id })).status).toBe(404);
    const audit = (await admin.get('/api/admin/audit?q=Ransomware')).body;
    const entries = audit.items ?? audit;
    expect(JSON.stringify(entries)).toContain('via AI assistant');
  });

  it('applies a proposal only with permissions the person has', async () => {
    const auditor = await login(app, 'auditor2@elsewhere.example', 'another-long-password');
    const r = await auditor.post('/api/ai/ask', { question: 'Add a risk', allowChanges: true });
    expect(r.body.proposals).toHaveLength(1);
    expect((await auditor.post('/api/ai/apply', { id: r.body.proposals[0].id })).status).toBe(403);
  });
});

describe('backups and restore', () => {
  const backups = () => config.backupDir;

  it('computes the next run of a schedule', () => {
    const from = new Date(2026, 11, 18, 10, 30);
    expect(nextRun({ frequency: 'hourly', time: '00:15', weekday: 0, dayOfMonth: 1 }, from)).toEqual(
      new Date(2026, 11, 18, 11, 15),
    );
    expect(nextRun({ frequency: 'daily', time: '02:00', weekday: 0, dayOfMonth: 1 }, from)).toEqual(
      new Date(2026, 11, 19, 2, 0),
    );
    expect(nextRun({ frequency: 'daily', time: '23:00', weekday: 0, dayOfMonth: 1 }, from)).toEqual(
      new Date(2026, 11, 18, 23, 0),
    );
    expect(nextRun({ frequency: 'weekly', time: '03:00', weekday: 1, dayOfMonth: 1 }, from)).toEqual(
      new Date(2026, 11, 21, 3, 0),
    );
    expect(nextRun({ frequency: 'monthly', time: '04:00', weekday: 0, dayOfMonth: 1 }, from)).toEqual(
      new Date(2027, 0, 1, 4, 0),
    );
    expect(nextRun({ frequency: 'monthly', time: '04:00', weekday: 0, dayOfMonth: 28 }, from)).toEqual(
      new Date(2026, 11, 28, 4, 0),
    );
  });

  it('runs schedules and keeps only the newest backups of each', async () => {
    const s = await admin.post('/api/admin/backup-schedules', {
      name: 'Nightly',
      frequency: 'daily',
      time: '02:00',
      keep: 2,
    });
    expect(s.status).toBe(201);
    expect(s.body.nextRunAt).toBeTruthy();
    expect((await admin.post('/api/admin/backup-schedules', { name: 'Bad', frequency: 'yearly' })).status).toBe(400);
    for (let i = 0; i < 3; i++) {
      const r = await admin.post(`/api/admin/backup-schedules/${s.body.id}/run`);
      expect(r.body.lastStatus).toBe('ok');
      await new Promise((ok) => setTimeout(ok, 1100)); // names carry the second
    }
    const list = (await admin.get('/api/admin/backups')).body;
    expect(list.backups.filter((b: any) => b.label.startsWith('nightly-'))).toHaveLength(2);
    expect(list.location.writable).toBe(true);
  });

  it('makes an encrypted backup and refuses to restore it with a wrong password', async () => {
    expect((await admin.put('/api/admin/settings', { backup: { password: 'short' } })).status).toBe(400);
    expect((await admin.put('/api/admin/settings', { backup: { password: 'a-long-backup-password' } })).status).toBe(
      200,
    );
    const b = await admin.post('/api/admin/backups');
    expect(b.status).toBe(201);
    expect(b.body.encrypted).toBe(true);
    const raw = fs.readFileSync(path.join(backups(), b.body.name));
    expect(raw.subarray(0, 8).toString()).toBe('SWKBAK01');
    expect(raw.includes(Buffer.from('SQLite format 3'))).toBe(false);
    const wrong = await admin.post(`/api/admin/backups/${b.body.name}/restore`, {
      confirm: true,
      password: 'not-the-password',
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toMatch(/password/);
    expect(fs.existsSync(path.join(config.dataDir, '_restore.json'))).toBe(false);
    expect((await admin.get('/api/admin/backups/..%2Fstellwerk.db/download')).status).toBe(404);
    await admin.put('/api/admin/settings', { backup: { password: '' } });
  });

  // An archive of the shape doBackup() writes, made with tar 7 before the move to tar 8.
  const TAR7 = path.join(import.meta.dirname, 'fixtures', 'backup-tar7.tar.gz');
  const stage = (...p: string[]) => path.join(config.dataDir, '_restore', ...p);
  // Straight to the service: the route allows five restores in ten minutes, and the tests around these use them.
  const stageRestore = (name: string) =>
    restoreBackup({ name }, { id: null, label: 'Test' }, { restart: false, safetyBackup: false });
  /** Takes a staged restore back, so the next test starts clean. */
  const unstage = () => {
    fs.rmSync(path.join(config.dataDir, '_restore.json'), { force: true });
    fs.rmSync(stage(), { recursive: true, force: true });
  };

  it('reads a backup that an earlier version wrote', async () => {
    const name = 'stellwerk-20261227-000000-tar7.tar.gz';
    fs.mkdirSync(backups(), { recursive: true });
    fs.copyFileSync(TAR7, path.join(backups(), name));
    const r = await stageRestore(name);
    expect(r).toMatchObject({ staged: true, backup: { name, version: '0.37.2' } });
    expect(fs.existsSync(stage('_backup', 'stellwerk.db'))).toBe(true);
    expect(fs.readFileSync(stage('files', 'attachment-1'), 'utf8')).toMatch(/written by tar 7/);
    unstage();
  });

  it('restores an encrypted backup with its password', async () => {
    expect((await admin.put('/api/admin/settings', { backup: { password: 'a-long-backup-password' } })).status).toBe(
      200,
    );
    const b = (await admin.post('/api/admin/backups')).body;
    expect(b.encrypted).toBe(true);
    // Without the password in the settings, the one that is typed in counts.
    await admin.put('/api/admin/settings', { backup: { password: '' } });
    const r = await restoreBackup(
      { name: b.name, password: 'a-long-backup-password' },
      { id: null, label: 'Test' },
      { restart: false, safetyBackup: false },
    );
    expect(r).toMatchObject({ staged: true, backup: { name: b.name } });
    const db = new Database(stage('_backup', 'stellwerk.db'), { readonly: true });
    expect(db.prepare('SELECT COUNT(*) AS n FROM users').get()).toMatchObject({ n: expect.any(Number) });
    db.close();
    expect(fs.existsSync(stage('_archive.tar.gz'))).toBe(false);
    unstage();
  });

  it('unpacks only plain files at the known places: no links, nothing elsewhere', async () => {
    const src = fs.mkdtempSync(path.join(os.tmpdir(), 'stellwerk-crafted-'));
    await tar.x({ file: TAR7, cwd: src });
    fs.writeFileSync(path.join(src, 'elsewhere.txt'), 'not part of a backup');
    fs.mkdirSync(path.join(src, 'files', 'deep'));
    fs.writeFileSync(path.join(src, 'files', 'deep', 'nested'), 'too deep');
    fs.symlinkSync('/etc/hosts', path.join(src, 'files', 'link'));
    fs.linkSync(path.join(src, '_backup', 'manifest.json'), path.join(src, 'files', 'hardlink'));
    // A link where the folder of the certificate is expected, pointing out of the folder a restore unpacks into.
    fs.symlinkSync('../outside', path.join(src, 'tls'));
    const name = 'stellwerk-20261227-000001-crafted.tar.gz';
    fs.mkdirSync(backups(), { recursive: true });
    await tar.c({ file: path.join(backups(), name), gzip: true, cwd: src, portable: true }, [
      '_backup',
      'files',
      'tls',
      'elsewhere.txt',
    ]);
    fs.rmSync(src, { recursive: true, force: true });
    const types = new Map<string, string>();
    await tar.t({
      file: path.join(backups(), name),
      onEntry: (e) => {
        types.set(e.path.replace(/\/$/, ''), e.type);
      },
    });
    expect(types.get('files/link')).toBe('SymbolicLink');
    expect(types.get('files/hardlink')).toBe('Link');
    expect(types.get('tls')).toBe('SymbolicLink');

    expect(await stageRestore(name)).toMatchObject({ staged: true });
    expect(fs.readdirSync(stage()).sort()).toEqual(['_backup', 'files']);
    expect(fs.readdirSync(stage('files')).sort()).toEqual(['attachment-1', 'deep']);
    expect(fs.readdirSync(stage('files', 'deep'))).toEqual([]);
    expect(fs.existsSync(path.join(config.dataDir, 'outside'))).toBe(false);
    unstage();
  });

  it('restores a backup at the next start, after backing up the current state', async () => {
    const b = (await admin.post('/api/admin/backups')).body;
    expect(b.encrypted).toBe(false);
    const created = await admin.post('/api/records/risks', {
      title: 'Made after the backup',
      data: { likelihood: 2, impact: 2 },
    });
    expect(created.status).toBe(201);
    expect((await admin.post(`/api/admin/backups/${b.name}/restore`, {})).status).toBe(400);
    const r = await admin.post(`/api/admin/backups/${b.name}/restore`, { confirm: true });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ staged: true, backup: { name: b.name } });
    expect(r.body.safetyBackup).toMatch(/before-restore/);
    expect(fs.existsSync(path.join(config.dataDir, '_restore.json'))).toBe(true);

    // What a start does: swap the files before the database opens.
    expect(applyPendingRestore(() => undefined)).toBe(true);
    const db = new Database(config.dbFile, { readonly: true });
    const titles = db
      .prepare("SELECT title FROM records WHERE module = 'risks'")
      .all()
      .map((x: any) => x.title);
    db.close();
    expect(titles).not.toContain('Made after the backup');
    expect(titles).toContain('Ransomware on the file server');
    expect(fs.existsSync(path.join(config.dataDir, '_before-restore', 'stellwerk.db'))).toBe(true);
    expect(fs.existsSync(path.join(config.dataDir, '_restored.json'))).toBe(true);
    expect(fs.existsSync(path.join(config.dataDir, '_restore'))).toBe(false);
    expect(applyPendingRestore(() => undefined)).toBe(false);
  });

  it('refuses files that are not backups', async () => {
    const name = 'stellwerk-20260101-000000-uploaded.tar.gz';
    fs.writeFileSync(path.join(backups(), name), 'not an archive');
    const r = await admin.post(`/api/admin/backups/${name}/restore`, { confirm: true });
    expect(r.status).toBe(400);
  });
});
