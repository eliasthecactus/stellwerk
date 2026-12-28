import { timeZone, today } from '../day.js';
import { deleteConnection, listConnections, saveConnection } from '../services/requests.js';
import { Type } from 'typebox';
import fs from 'node:fs';
import path from 'node:path';
import { all, db, one, run, tx, parse } from '../db.js';
import type { AuditLogRow, GroupRow, RoleRow, UserRow } from '../rows.js';
import type {
  AdminGroup,
  AdminRole,
  AdminUser,
  AuditEntry,
  AuditPage,
  CertificatesAdded,
  MailTest,
  Named,
  NewToken,
  OutboxMail,
  ScimToken,
  SettingsAnswer,
} from '../shared.js';
import { config } from '../config.js';
import { hashPassword, now, uuid } from '../crypto.js';
import { permissionCatalogue } from '../modules.js';
import { HttpError, actorOf, badRequest, isEmail, need, notFound } from '../http.js';
import { audit, verifyAuditChain } from '../services/audit.js';
import { setAbsence } from '../services/absence.js';
import { forgetGroup } from '../services/records.js';
import { lockoutCheck } from '../access.js';
import { maskedSettings, productName, updateSettings, getSettings } from '../services/settings.js';
import { riskMeta, saveRiskMethod, scaleUsage } from '../services/riskMethod.js';
import { recomputeProtection } from '../services/protection.js';
import { addCertificates, checkConnection, deleteCertificate, listCertificates } from '../services/certificates.js';
import {
  backupLocation,
  backupPath,
  createBackup,
  deleteBackup,
  deleteSchedule,
  listBackups,
  listSchedules,
  receiveUpload,
  restoreBackup,
  runSchedule,
  saveSchedule,
} from '../services/backup.js';
import {
  cancelCsr,
  certificateStatus,
  createCsr,
  installCertificate,
  serverCertificatePem,
  useSelfSigned,
} from '../services/tls.js';
import { renderMail, sendNow } from '../services/mail.js';
import { createApiToken } from '../auth.js';
import { Email, Emptyable, Id, IdParams, Ids, IsoDate, Loose, Nullable, Text, created, type App } from '../schemas.js';

const validPermSet = () =>
  new Set([
    '*',
    ...permissionCatalogue.map((p) => p.key),
    ...permissionCatalogue.map((p) => p.key.split('.')[0] + '.*'),
  ]);

function userView(u: UserRow): AdminUser {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    active: !!u.active,
    source: u.source,
    external_id: u.external_id,
    created_at: u.created_at,
    last_login_at: u.last_login_at,
    hasPassword: !!u.password_hash,
    secondFactor: !!u.totp_enabled,
    emergency: u.email === config.adminEmail,
    deputyId: u.deputy_id ?? null,
    absentFrom: u.absent_from ?? null,
    absentUntil: u.absent_until ?? null,
    managerId: u.manager_id ?? null,
    roles: all<Named>(
      'SELECT r.id, r.name FROM roles r JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = ? ORDER BY r.name',
      u.id,
    ),
    groups: all<AdminUser['groups'][number]>(
      'SELECT g.id, g.name, gm.source FROM groups g JOIN group_members gm ON gm.group_id = g.id WHERE gm.user_id = ? ORDER BY g.name',
      u.id,
    ),
  };
}

function groupView(g: GroupRow): AdminGroup {
  return {
    id: g.id,
    name: g.name,
    description: g.description,
    source: g.source,
    external_id: g.external_id,
    roles: all<Named>(
      'SELECT r.id, r.name FROM roles r JOIN group_roles gr ON gr.role_id = r.id WHERE gr.group_id = ? ORDER BY r.name',
      g.id,
    ),
    members: all<AdminGroup['members'][number]>(
      'SELECT u.id, u.name, u.email, gm.source FROM users u JOIN group_members gm ON gm.user_id = u.id WHERE gm.group_id = ? ORDER BY u.name',
      g.id,
    ),
  };
}

/** The ids a route was given, each of them once. One that does not exist is refused. */
const idList = (ids: string[], table: 'roles' | 'groups' | 'users', field: string): string[] => {
  for (const id of ids)
    if (!one(`SELECT 1 FROM ${table} WHERE id = ?`, id)) throw badRequest(`${field}: unknown id ${id}`);
  return [...new Set(ids)];
};

/** Text without the spaces around it. Left out or null, it is empty. */
const trimmed = (v: string | null | undefined): string => (v ?? '').trim();

/** Refuses a change that would leave the instance without any active administrator. */
function assertAdminRemains(): void {
  const admins = one<{ n: number }>(
    `SELECT COUNT(DISTINCT u.id) AS n FROM users u WHERE u.active = 1 AND (
       EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.permissions LIKE '%"*"%')
       OR EXISTS (SELECT 1 FROM group_members gm JOIN group_roles gr ON gr.group_id = gm.group_id JOIN roles r ON r.id = gr.role_id WHERE gm.user_id = u.id AND r.permissions LIKE '%"*"%'))`,
  )!.n;
  if (admins < 1) throw new HttpError(409, 'This change would remove the last administrator');
}

// What the routes below take. Where a service behind a route checks a value in words of its own (a name that is
// missing, an address that is none, a number out of its range), the schema says the kind of the value alone, and the
// service goes on saying what is wrong with it.

/** A secret, which the API reference hides while it is typed. */
const Secret = (description: string) => Type.Optional(Nullable(Type.String({ format: 'password' }), description));
const PasswordToSet = (description: string) =>
  Type.Optional(Nullable(Type.String({ maxLength: 1000, format: 'password' }), description));

const NewUser = Type.Object({
  email: Text(500, 'The address the user signs in with'),
  name: Text(200),
  password: PasswordToSet(
    'At least 10 characters, not counting spaces around it. Left out, null or empty: no password, for an account that signs in with single sign-on',
  ),
  roleIds: Type.Optional(Nullable(Ids('The roles of the user'))),
  groupIds: Type.Optional(Nullable(Ids('The groups the user is a member of'))),
});

const UserChange = Type.Object({
  name: Type.Optional(Text(200)),
  email: Type.Optional(Text(500, 'The address the user signs in with')),
  active: Type.Optional(
    Type.Union([Type.Boolean(), Type.Number(), Type.String(), Type.Null()], {
      description:
        'false: the user can no longer sign in and is signed out everywhere. 0, null and empty text count as false too',
    }),
  ),
  password: PasswordToSet(
    'A new password of at least 10 characters, not counting spaces around it. It signs the user out everywhere. Left out, null or empty: the password stays',
  ),
  roleIds: Type.Optional(Ids('The roles of the user, all of them')),
  groupIds: Type.Optional(
    Ids('The groups the user is a member of, all of them. Memberships that come from the identity provider stay'),
  ),
  deputyId: Type.Optional(Emptyable(Id, 'Who stands in during an absence. null or empty text: nobody')),
  absentFrom: Type.Optional(Emptyable(IsoDate, 'The first day away. null or empty text clears it')),
  absentUntil: Type.Optional(Emptyable(IsoDate, 'The last day away. null or empty text clears it')),
  managerId: Type.Optional(
    Emptyable(Id, 'The line manager, for access reviews by manager. null or empty text: nobody'),
  ),
});

const Description = Type.Optional(Nullable(Type.String({ maxLength: 1000 })));
const ExternalId = Type.Optional(
  Nullable(Type.String({ maxLength: 500 }), 'The id of the group at the identity provider. null or empty text: none'),
);

const NewGroup = Type.Object({
  name: Text(200),
  description: Description,
  external_id: ExternalId,
  roleIds: Type.Optional(Nullable(Ids('The roles every member has'))),
  memberIds: Type.Optional(Nullable(Ids('The users in the group'))),
});

const GroupChange = Type.Object({
  name: Type.Optional(Text(200)),
  description: Description,
  external_id: ExternalId,
  roleIds: Type.Optional(Ids('The roles every member has, all of them')),
  memberIds: Type.Optional(
    Ids('The users in the group, all of them. Members that come from the identity provider stay'),
  ),
});

const Permissions = Type.Array(Type.String(), {
  description:
    'Keys of permissions as GET /api/meta lists them, such as audit.read. The part before the dot with .* stands for all of them there, and * for everything',
});

const NewRole = Type.Object({
  name: Text(100),
  description: Description,
  permissions: Type.Optional(Nullable(Permissions)),
});

const RoleChange = Type.Object({
  name: Type.Optional(Text(100, 'A built-in role keeps its name')),
  description: Description,
  permissions: Type.Optional(Permissions),
});

const SettingsChange = Type.Record(Type.String(), Nullable(Type.Record(Type.String(), Type.Unknown())), {
  description:
    'The groups of settings to change, each shaped as GET answers it. What is left out stays as it is, and so does a secret that is sent back the way GET masks it. A value of another kind than the setting has is not taken, with one exception: under access, such a value is refused.',
});

const RiskMethodChange = Type.Object({
  method: Type.Record(Type.String(), Type.Unknown(), {
    description:
      'The scales for likelihood and impact, the impact dimensions, the bands, and the score from which a risk counts as high: shaped as GET answers them',
  }),
  protection: Type.Array(Type.Unknown(), {
    description: 'The levels of protection needs, lowest first, shaped as GET answers them',
  }),
  mapping: Type.Optional(
    Nullable(
      Type.Record(Type.String(), Type.Unknown()),
      'For a scale (likelihood, impact, protection) that gets another number of levels while records are rated on it: a list with the new value of each old one, the first entry for the old value 1',
    ),
  ),
  appetite: Type.Optional(
    Nullable(Type.Integer(), 'The risk appetite as a score. 0 or null: none. Left out: it stays'),
  ),
});

const TestMail = Type.Object({
  to: Type.Optional(Emptyable(Email, 'Where to send it. Left out, null or empty: to your own address')),
});

const NewCertificates = Type.Object({
  content: Type.String({ description: 'One or more certificates in PEM form, or one as Base64' }),
  name: Loose('What to list them under, at most 120 characters. Left out: the name each certificate carries'),
});

const ServerToCheck = Type.Object({ target: Type.String({ description: 'Host, host:port or URL' }) });

const SigningRequest = Type.Object({
  commonName: Type.String({ description: 'Usually the host name, for example isms.example.com' }),
  altNames: Type.Optional(
    Type.Union([Type.Array(Type.String()), Type.String(), Type.Null()], {
      description: 'Further names the certificate is for: a list, or text with spaces or commas between them',
    }),
  ),
  organization: Loose(),
  unit: Loose(),
  locality: Loose(),
  state: Loose(),
  country: Loose('Two letters, such as CH'),
});

const IssuedCertificate = Type.Object({
  certificate: Type.String({ description: 'PEM, with the chain' }),
  key: Secret('PEM, without a password. Left out, null or empty: the key of the pending signing request'),
});

const NewScimToken = Type.Object({ name: Text(100) });

const AuditQuery = Type.Object({
  limit: Type.Optional(
    Type.Number({
      description:
        'How many entries to answer with: 100 if left out, 500 at most. A number out of that range counts as the nearest in it',
    }),
  ),
  offset: Type.Optional(Type.Number({ description: 'How many entries to skip' })),
  action: Type.Optional(Type.String({ description: 'Only entries whose action starts with this, such as user.' })),
  entity: Type.Optional(Type.String({ description: 'Only entries about this kind of thing, such as user' })),
  search: Type.Optional(
    Type.String({ description: 'Only entries with this text in the summary or in the name of who did it' }),
  ),
});

const ConnectionHeader = Type.Object({ name: Loose(), value: Loose() });
const connection = {
  authType: Type.Optional(
    Type.Union([Type.Literal('none'), Type.Literal('bearer'), Type.Literal('basic'), Type.Literal('header')], {
      description: 'How the requests sign in. Left out for a new connection: none',
    }),
  ),
  token: Secret('For bearer. Left out or empty: the stored one stays'),
  username: Loose('For basic'),
  password: Secret('For basic. Left out or empty: the stored one stays'),
  headerName: Loose('For header: the name of the header that carries the key, for example X-API-Key'),
  headerValue: Secret('For header: the key. Left out or empty: the stored one stays'),
  headers: Type.Optional(
    Nullable(Type.Array(ConnectionHeader), 'Headers every request carries, at most 30. One without a name is left out'),
  ),
};
const NewConnection = Type.Object({
  name: Type.String({ description: 'What the connection is listed under, at most 80 characters' }),
  baseUrl: Type.String({ description: 'The address requests start with, for example https://api.example.com/v1' }),
  ...connection,
});
const ConnectionChange = Type.Object({
  name: Loose('What the connection is listed under, at most 80 characters'),
  baseUrl: Loose('The address requests start with'),
  ...connection,
});

const BackupName = Type.Object({ name: Type.String({ description: 'The file name of the backup' }) });

const Restore = Type.Object({
  confirm: Type.Literal(true, { description: 'Says that the restore is meant: it replaces everything there is' }),
  password: Secret('For an encrypted backup. Left out, null or empty: the password in the backup settings'),
});

const schedule = {
  frequency: Type.Optional(
    Type.Union([Type.Literal('hourly'), Type.Literal('daily'), Type.Literal('weekly'), Type.Literal('monthly')], {
      description: 'Left out for a new schedule: daily',
    }),
  ),
  time: Loose('When it runs, as 02:00. Left out for a new schedule: 02:00'),
  weekday: Type.Optional(Nullable(Type.Integer(), 'For weekly: 0 (Sunday) to 6. Left out for a new schedule: 1')),
  dayOfMonth: Type.Optional(Nullable(Type.Integer(), 'For monthly: 1 to 28. Left out for a new schedule: 1')),
  keep: Type.Optional(
    Nullable(Type.Integer(), 'How many backups of this schedule to keep: 1 to 1000. Left out for a new schedule: 7'),
  ),
  enabled: Type.Optional(Type.Boolean({ description: 'Left out for a new schedule: true' })),
};
const NewSchedule = Type.Object({ name: Type.String({ description: 'At most 60 characters' }), ...schedule });
const ScheduleChange = Type.Object({ name: Loose('At most 60 characters'), ...schedule });

// What a route answers with, for the API reference.
const answer = (description: string) => ({ 200: { description } });
const list = { 200: { description: 'List', schema: { type: 'array', items: { type: 'object' } } } };

export function registerAdminRoutes(app: App): void {
  // ----- users -----
  const listUsers = { summary: 'List users', answers: list };
  app.get('/api/admin/users', { schema: listUsers }, async (req) => {
    need(req, 'admin.users');
    return all<UserRow>('SELECT * FROM users ORDER BY name').map(userView);
  });

  const createUser = { summary: 'Create a user', body: NewUser, answers: created() };
  app.post('/api/admin/users', { schema: createUser }, async (req, reply) => {
    need(req, 'admin.users');
    const b = req.body;
    const email = b.email.trim().toLowerCase();
    if (!isEmail(email)) throw badRequest('email must be an email address');
    // Without the spaces around it, as signing in reads what somebody types.
    const password = trimmed(b.password);
    const tooShort = !!b.password && password.length < 10;
    // Hashed before anything is read, so that the checks below and the insert still run in one go.
    const passwordHash = b.password && !tooShort ? await hashPassword(password) : null;
    if (one('SELECT 1 FROM users WHERE email = ?', email))
      throw new HttpError(409, 'A user with this email already exists');
    if (tooShort) throw badRequest('The password needs at least 10 characters');
    const id = uuid();
    tx(() => {
      run(
        "INSERT INTO users (id, email, name, password_hash, active, source, created_at, updated_at) VALUES (?,?,?,?,1,'local',?,?)",
        id,
        email,
        b.name.trim(),
        passwordHash,
        now(),
        now(),
      );
      for (const r of idList(b.roleIds ?? [], 'roles', 'roleIds'))
        run('INSERT INTO user_roles (user_id, role_id) VALUES (?,?)', id, r);
      for (const g of idList(b.groupIds ?? [], 'groups', 'groupIds'))
        run("INSERT INTO group_members (group_id, user_id, source) VALUES (?,?,'local')", g, id);
      audit({ actor: actorOf(req), action: 'user.created', entityType: 'user', entityId: id, summary: email });
    });
    reply.code(201);
    return userView(one<UserRow>('SELECT * FROM users WHERE id = ?', id)!);
  });

  const changeUser = { summary: 'Update a user', params: IdParams, body: UserChange, answers: answer('User') };
  app.patch('/api/admin/users/:id', { schema: changeUser }, async (req) => {
    need(req, 'admin.users');
    const { id } = req.params;
    const b = req.body;
    const email = b.email?.trim().toLowerCase();
    // Without the spaces around it, as signing in reads what somebody types.
    const password = trimmed(b.password);
    const tooShort = !!b.password && password.length < 10;
    // Hashed before anything is read, so that the checks below and the changes still run in one go.
    const passwordHash = b.password && !tooShort ? await hashPassword(password) : null;
    const u = one<UserRow>('SELECT * FROM users WHERE id = ?', id);
    if (!u) throw notFound('User not found');
    if (u.email === config.adminEmail) {
      // The emergency administrator must stay usable: same address, active, with the Administrator role.
      if (email !== undefined && email !== u.email)
        throw new HttpError(
          409,
          'The address of the emergency administrator is set with ADMIN_EMAIL and cannot be changed here',
        );
      // However "off" is written: the change below reads it the same way.
      if (b.active !== undefined && !b.active)
        throw new HttpError(409, 'The emergency administrator cannot be disabled');
      const adminRole = one<{ id: string }>("SELECT id FROM roles WHERE name = 'Administrator'");
      if (b.roleIds && adminRole && !b.roleIds.includes(adminRole.id))
        throw new HttpError(409, 'The emergency administrator keeps the Administrator role');
    }
    tx(() => {
      if (b.name !== undefined) run('UPDATE users SET name = ? WHERE id = ?', b.name.trim(), id);
      if (email !== undefined) {
        if (!isEmail(email)) throw badRequest('email must be an email address');
        if (one('SELECT 1 FROM users WHERE email = ? AND id != ?', email, id))
          throw new HttpError(409, 'A user with this email already exists');
        run('UPDATE users SET email = ? WHERE id = ?', email, id);
      }
      if (b.active !== undefined) {
        run('UPDATE users SET active = ? WHERE id = ?', b.active ? 1 : 0, id);
        if (!b.active) {
          run('DELETE FROM sessions WHERE user_id = ?', id);
        }
      }
      if (b.password) {
        if (tooShort) throw badRequest('The password needs at least 10 characters');
        run('UPDATE users SET password_hash = ? WHERE id = ?', passwordHash, id);
        run('DELETE FROM sessions WHERE user_id = ?', id);
      }
      if (b.roleIds !== undefined) {
        run('DELETE FROM user_roles WHERE user_id = ?', id);
        for (const r of idList(b.roleIds, 'roles', 'roleIds'))
          run('INSERT INTO user_roles (user_id, role_id) VALUES (?,?)', id, r);
      }
      if (b.groupIds !== undefined) {
        // Memberships that come from the identity provider are managed there and stay untouched.
        run("DELETE FROM group_members WHERE user_id = ? AND source = 'local'", id);
        for (const g of idList(b.groupIds, 'groups', 'groupIds'))
          run("INSERT OR IGNORE INTO group_members (group_id, user_id, source) VALUES (?,?,'local')", g, id);
      }
      // An administrator can set this for somebody who is away without having planned it.
      if (b.deputyId !== undefined || b.absentFrom !== undefined || b.absentUntil !== undefined) setAbsence(id, b);
      // The line manager, for access reviews by manager. Provisioning sets it too; a value set here is overwritten by the next sync.
      if (b.managerId !== undefined) {
        const m = b.managerId ? one<{ id: string }>('SELECT id FROM users WHERE id = ?', b.managerId) : null;
        if (b.managerId && !m) throw badRequest('The manager is not a user');
        if (m?.id === id) throw badRequest('Nobody is their own manager');
        run('UPDATE users SET manager_id = ? WHERE id = ?', m?.id ?? null, id);
      }
      run('UPDATE users SET updated_at = ? WHERE id = ?', now(), id);
      assertAdminRemains();
      const { password: _p, ...logged } = b;
      audit({
        actor: actorOf(req),
        action: 'user.updated',
        entityType: 'user',
        entityId: id,
        summary: u.email,
        details: { ...logged, passwordChanged: !!b.password },
      });
    });
    return userView(one<UserRow>('SELECT * FROM users WHERE id = ?', id)!);
  });

  const deleteUser = { summary: 'Delete a user', params: IdParams, answers: answer('Deleted') };
  app.delete('/api/admin/users/:id', { schema: deleteUser }, async (req) => {
    const me = need(req, 'admin.users');
    const { id } = req.params;
    if (id === me.id) throw badRequest('You cannot delete your own account');
    const u = one<UserRow>('SELECT * FROM users WHERE id = ?', id);
    if (!u) throw notFound('User not found');
    if (u.email === config.adminEmail) throw new HttpError(409, 'The emergency administrator cannot be deleted');
    tx(() => {
      run('DELETE FROM users WHERE id = ?', id);
      assertAdminRemains();
      audit({ actor: actorOf(req), action: 'user.deleted', entityType: 'user', entityId: id, summary: u.email });
    });
    return { ok: true };
  });

  // ----- groups -----
  const listGroups = { summary: 'List groups', answers: list };
  app.get('/api/admin/groups', { schema: listGroups }, async (req) => {
    need(req, 'admin.users');
    return all<GroupRow>('SELECT * FROM groups ORDER BY name').map(groupView);
  });

  const createGroup = { summary: 'Create a group', body: NewGroup, answers: created() };
  app.post('/api/admin/groups', { schema: createGroup }, async (req, reply) => {
    need(req, 'admin.users');
    const b = req.body;
    const name = b.name.trim();
    if (one('SELECT 1 FROM groups WHERE name = ?', name))
      throw new HttpError(409, 'A group with this name already exists');
    const id = uuid();
    tx(() => {
      run(
        "INSERT INTO groups (id, name, description, external_id, source, created_at, updated_at) VALUES (?,?,?,?,'local',?,?)",
        id,
        name,
        trimmed(b.description),
        trimmed(b.external_id) || null,
        now(),
        now(),
      );
      for (const r of idList(b.roleIds ?? [], 'roles', 'roleIds'))
        run('INSERT INTO group_roles (group_id, role_id) VALUES (?,?)', id, r);
      for (const m of idList(b.memberIds ?? [], 'users', 'memberIds'))
        run("INSERT INTO group_members (group_id, user_id, source) VALUES (?,?,'local')", id, m);
      audit({ actor: actorOf(req), action: 'group.created', entityType: 'group', entityId: id, summary: name });
    });
    reply.code(201);
    return groupView(one<GroupRow>('SELECT * FROM groups WHERE id = ?', id)!);
  });

  const changeGroup = {
    summary: 'Update a group, its members and roles',
    params: IdParams,
    body: GroupChange,
    answers: answer('Group'),
  };
  app.patch('/api/admin/groups/:id', { schema: changeGroup }, async (req) => {
    need(req, 'admin.users');
    const { id } = req.params;
    const g = one<GroupRow>('SELECT * FROM groups WHERE id = ?', id);
    if (!g) throw notFound('Group not found');
    const b = req.body;
    tx(() => {
      if (b.name !== undefined) {
        const name = b.name.trim();
        if (one('SELECT 1 FROM groups WHERE name = ? AND id != ?', name, id))
          throw new HttpError(409, 'A group with this name already exists');
        run('UPDATE groups SET name = ? WHERE id = ?', name, id);
      }
      if (b.description !== undefined)
        run('UPDATE groups SET description = ? WHERE id = ?', trimmed(b.description), id);
      if (b.external_id !== undefined)
        run('UPDATE groups SET external_id = ? WHERE id = ?', trimmed(b.external_id) || null, id);
      if (b.roleIds !== undefined) {
        run('DELETE FROM group_roles WHERE group_id = ?', id);
        for (const r of idList(b.roleIds, 'roles', 'roleIds'))
          run('INSERT INTO group_roles (group_id, role_id) VALUES (?,?)', id, r);
      }
      if (b.memberIds !== undefined) {
        run("DELETE FROM group_members WHERE group_id = ? AND source = 'local'", id);
        for (const m of idList(b.memberIds, 'users', 'memberIds'))
          run("INSERT OR IGNORE INTO group_members (group_id, user_id, source) VALUES (?,?,'local')", id, m);
      }
      run('UPDATE groups SET updated_at = ? WHERE id = ?', now(), id);
      assertAdminRemains();
      audit({
        actor: actorOf(req),
        action: 'group.updated',
        entityType: 'group',
        entityId: id,
        summary: g.name,
        details: b,
      });
    });
    return groupView(one<GroupRow>('SELECT * FROM groups WHERE id = ?', id)!);
  });

  const deleteGroup = { summary: 'Delete a group', params: IdParams, answers: answer('Deleted') };
  app.delete('/api/admin/groups/:id', { schema: deleteGroup }, async (req) => {
    need(req, 'admin.users');
    const { id } = req.params;
    const g = one<GroupRow>('SELECT * FROM groups WHERE id = ?', id);
    if (!g) throw notFound('Group not found');
    tx(() => {
      run('DELETE FROM groups WHERE id = ?', id);
      forgetGroup(id);
      assertAdminRemains();
      audit({ actor: actorOf(req), action: 'group.deleted', entityType: 'group', entityId: id, summary: g.name });
    });
    return { ok: true };
  });

  // ----- roles -----
  const roleView = (r: RoleRow): AdminRole => ({
    id: r.id,
    name: r.name,
    description: r.description,
    builtin: !!r.builtin,
    permissions: parse<string[]>(r.permissions, []),
  });
  const cleanPerms = (v: string[]): string[] => {
    const valid = validPermSet();
    if (v.some((p) => !valid.has(p))) throw badRequest('permissions contains an unknown permission');
    return [...new Set(v)];
  };

  const listRoles = { summary: 'List roles', answers: list };
  app.get('/api/admin/roles', { schema: listRoles }, async (req) => {
    need(req, 'admin.users');
    return all<RoleRow>('SELECT * FROM roles ORDER BY builtin DESC, name').map(roleView);
  });

  const createRole = { summary: 'Create a role', body: NewRole, answers: created() };
  app.post('/api/admin/roles', { schema: createRole }, async (req, reply) => {
    need(req, 'admin.users');
    const b = req.body;
    const name = b.name.trim();
    if (one('SELECT 1 FROM roles WHERE name = ?', name))
      throw new HttpError(409, 'A role with this name already exists');
    const id = uuid();
    run(
      'INSERT INTO roles (id, name, description, permissions, builtin) VALUES (?,?,?,?,0)',
      id,
      name,
      trimmed(b.description),
      JSON.stringify(cleanPerms(b.permissions ?? [])),
    );
    audit({
      actor: actorOf(req),
      action: 'role.created',
      entityType: 'role',
      entityId: id,
      summary: name,
      details: { permissions: b.permissions },
    });
    reply.code(201);
    return roleView(one<RoleRow>('SELECT * FROM roles WHERE id = ?', id)!);
  });

  const changeRole = { summary: 'Update a role', params: IdParams, body: RoleChange, answers: answer('Role') };
  app.patch('/api/admin/roles/:id', { schema: changeRole }, async (req) => {
    need(req, 'admin.users');
    const { id } = req.params;
    const r = one<RoleRow>('SELECT * FROM roles WHERE id = ?', id);
    if (!r) throw notFound('Role not found');
    const b = req.body;
    tx(() => {
      if (b.name !== undefined && !r.builtin) run('UPDATE roles SET name = ? WHERE id = ?', b.name.trim(), id);
      if (b.description !== undefined) run('UPDATE roles SET description = ? WHERE id = ?', trimmed(b.description), id);
      if (b.permissions !== undefined)
        run('UPDATE roles SET permissions = ? WHERE id = ?', JSON.stringify(cleanPerms(b.permissions)), id);
      assertAdminRemains();
      audit({
        actor: actorOf(req),
        action: 'role.updated',
        entityType: 'role',
        entityId: id,
        summary: r.name,
        details: b,
      });
    });
    return roleView(one<RoleRow>('SELECT * FROM roles WHERE id = ?', id)!);
  });

  const deleteRole = { summary: 'Delete a role', params: IdParams, answers: answer('Deleted') };
  app.delete('/api/admin/roles/:id', { schema: deleteRole }, async (req) => {
    need(req, 'admin.users');
    const { id } = req.params;
    const r = one<RoleRow>('SELECT * FROM roles WHERE id = ?', id);
    if (!r) throw notFound('Role not found');
    if (r.builtin) throw badRequest('Built-in roles cannot be deleted');
    tx(() => {
      run('DELETE FROM roles WHERE id = ?', id);
      assertAdminRemains();
      audit({ actor: actorOf(req), action: 'role.deleted', entityType: 'role', entityId: id, summary: r.name });
    });
    return { ok: true };
  });

  // ----- settings -----
  const readSettings = { summary: 'Read settings (secrets masked)', answers: answer('Settings') };
  app.get('/api/admin/settings', { schema: readSettings }, async (req): Promise<SettingsAnswer> => {
    need(req, 'admin.settings');
    return {
      settings: maskedSettings(),
      adminEmail: config.adminEmail,
      baseUrl: config.baseUrl,
      redirectUri: `${config.baseUrl}/api/auth/oidc/callback`,
      scimUrl: `${config.baseUrl}/scim/v2`,
    };
  });

  const changeSettings = { summary: 'Change settings', body: SettingsChange, answers: answer('Settings') };
  app.put('/api/admin/settings', { schema: changeSettings }, async (req) => {
    need(req, 'admin.settings');
    const before = JSON.stringify(getSettings().access);
    const { access } = updateSettings(req.body, lockoutCheck(req));
    if (req.body.protectionFlow !== undefined) recomputeProtection();
    audit({ actor: actorOf(req), action: 'settings.updated', entityType: 'settings', summary: 'Settings changed' });
    // Who may reach the server is worth its own line in the log, with the rules as they are now.
    if (JSON.stringify(access) !== before)
      audit({
        actor: actorOf(req),
        action: 'access.updated',
        entityType: 'settings',
        summary: `Access rules ${access.enabled ? 'on' : 'off'}: ${access.rules.length} rules, otherwise ${access.defaultAction}`,
        details: access,
      });
    return { settings: maskedSettings() };
  });

  /** The risk method: scales, impact dimensions and bands. Changing a number of levels needs a mapping of the ratings. */
  const readRiskMethod = {
    summary: 'Read the risk method (scales, impact dimensions, bands) and how many ratings use each value',
    answers: answer('Risk method'),
  };
  app.get('/api/admin/risk-method', { schema: readRiskMethod }, async (req) => {
    need(req, 'admin.settings');
    return { ...riskMeta(), usage: scaleUsage() };
  });
  const changeRiskMethod = {
    summary:
      'Save the risk method. When a scale gets another number of levels and records are rated on it, mapping.<scale> gives the new value of each old one',
    body: RiskMethodChange,
    answers: answer('Risk method'),
  };
  app.put('/api/admin/risk-method', { schema: changeRiskMethod }, async (req) => {
    need(req, 'admin.settings');
    return saveRiskMethod(req.body, actorOf(req));
  });

  const testMail = { summary: 'Send a test mail with the saved mail settings', body: TestMail };
  app.post('/api/admin/settings/test-mail', { schema: testMail }, async (req): Promise<MailTest> => {
    const user = need(req, 'admin.settings');
    const to = req.body.to || user.email;
    const subject = `Test mail from ${productName()}`;
    const mail = renderMail({
      subject,
      body: 'Mail delivery works.\n\nThis message was sent to check the mail settings.',
    });
    try {
      await sendNow({ to, subject, ...mail });
    } catch (err) {
      throw new HttpError(502, `Sending failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    return { ok: true, to };
  });

  // ----- trusted certificates -----
  const trusted = { summary: 'Trusted certificates of own certificate authorities' };
  app.get('/api/admin/certificates', { schema: trusted }, async (req) => {
    need(req, 'admin.settings');
    return listCertificates();
  });
  const trust = { summary: 'Add trusted certificates', body: NewCertificates };
  app.post('/api/admin/certificates', { schema: trust }, async (req, reply): Promise<CertificatesAdded> => {
    need(req, 'admin.settings');
    const added = addCertificates(req.body, actorOf(req).label);
    for (const c of added)
      audit({
        actor: actorOf(req),
        action: 'certificate.added',
        entityType: 'certificate',
        entityId: c.id,
        summary: `${c.name} (${c.fingerprint.slice(0, 23)})`,
        details: { subject: c.subject, issuer: c.issuer, validTo: c.validTo },
      });
    reply.code(201);
    return { added, certificates: listCertificates() };
  });
  const distrust = { summary: 'Remove a trusted certificate', params: IdParams };
  app.delete('/api/admin/certificates/:id', { schema: distrust }, async (req) => {
    need(req, 'admin.settings');
    const c = deleteCertificate(req.params.id);
    audit({
      actor: actorOf(req),
      action: 'certificate.deleted',
      entityType: 'certificate',
      entityId: c.id,
      summary: c.name,
    });
    return { ok: true };
  });
  const checkServer = {
    schema: { summary: 'Connect to a server and say whether its certificate is trusted', body: ServerToCheck },
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
  };
  app.post('/api/admin/certificates/check', checkServer, async (req) => {
    need(req, 'admin.settings');
    return checkConnection(req.body.target);
  });

  // ----- the server's own certificate -----
  const presented = { summary: 'The certificate the server presents, and a pending signing request' };
  app.get('/api/admin/server-certificate', { schema: presented }, async (req) => {
    need(req, 'admin.settings');
    return certificateStatus();
  });
  const presentedPem = { summary: 'Download the certificate the server presents' };
  app.get('/api/admin/server-certificate/pem', { schema: presentedPem }, async (req, reply) => {
    need(req, 'admin.settings');
    return reply
      .header('content-type', 'application/x-pem-file')
      .header('content-disposition', 'attachment; filename="server.crt"')
      .send(serverCertificatePem());
  });
  const requestCertificate = {
    schema: {
      summary: 'Make a key and a certificate signing request for your certificate authority',
      body: SigningRequest,
    },
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  };
  app.post('/api/admin/server-certificate/csr', requestCertificate, async (req) => {
    need(req, 'admin.settings');
    const r = await createCsr(req.body);
    audit({
      actor: actorOf(req),
      action: 'server-certificate.requested',
      entityType: 'settings',
      summary: r.pending!.subject,
      details: { altNames: r.pending!.altNames },
    });
    return r;
  });
  const dropRequest = { summary: 'Drop the pending signing request' };
  app.delete('/api/admin/server-certificate/csr', { schema: dropRequest }, async (req) => {
    need(req, 'admin.settings');
    return cancelCsr();
  });
  const install = {
    summary: 'Install the certificate your certificate authority issued, or a certificate with its key',
    body: IssuedCertificate,
  };
  app.post('/api/admin/server-certificate', { schema: install }, async (req) => {
    need(req, 'admin.settings');
    const r = installCertificate(req.body);
    audit({
      actor: actorOf(req),
      action: 'server-certificate.installed',
      entityType: 'settings',
      summary: r.certificate.subject,
      details: { issuer: r.certificate.issuer, validTo: r.certificate.validTo, fingerprint: r.certificate.fingerprint },
    });
    return r;
  });
  const selfSigned = { summary: 'Go back to a self-signed certificate' };
  app.post('/api/admin/server-certificate/self-signed', { schema: selfSigned }, async (req) => {
    need(req, 'admin.settings');
    const r = await useSelfSigned();
    audit({
      actor: actorOf(req),
      action: 'server-certificate.self-signed',
      entityType: 'settings',
      summary: r.certificate.subject,
    });
    return r;
  });

  const outbox = { summary: 'The last 100 mails with their delivery state' };
  app.get('/api/admin/outbox', { schema: outbox }, async (req) => {
    need(req, 'admin.settings');
    return all<OutboxMail>(
      'SELECT id, recipient, subject, status, attempts, last_error, created_at, sent_at FROM outbox ORDER BY created_at DESC LIMIT 100',
    );
  });

  // ----- SCIM tokens -----
  const scimTokens = { summary: 'Secret tokens for SCIM provisioning (never the token itself)' };
  app.get('/api/admin/scim-tokens', { schema: scimTokens }, async (req) => {
    need(req, 'admin.settings');
    return all<ScimToken>(
      "SELECT id, name, prefix, created_at, last_used_at FROM api_tokens WHERE kind = 'scim' ORDER BY created_at DESC",
    );
  });

  const createScimToken = { summary: 'Create a SCIM token; the answer shows it once', body: NewScimToken };
  app.post('/api/admin/scim-tokens', { schema: createScimToken }, async (req): Promise<NewToken> => {
    need(req, 'admin.settings');
    const name = req.body.name.trim();
    const t = createApiToken(null, name, 'scim');
    audit({
      actor: actorOf(req),
      action: 'token.created',
      entityType: 'api_token',
      entityId: t.id,
      summary: `SCIM: ${name}`,
    });
    return t;
  });

  const revokeScimToken = { summary: 'Revoke a SCIM token', params: IdParams };
  app.delete('/api/admin/scim-tokens/:id', { schema: revokeScimToken }, async (req) => {
    need(req, 'admin.settings');
    const { id } = req.params;
    run("DELETE FROM api_tokens WHERE id = ? AND kind = 'scim'", id);
    audit({ actor: actorOf(req), action: 'token.revoked', entityType: 'api_token', entityId: id });
    return { ok: true };
  });

  // ----- audit log -----
  const readAudit = {
    summary: 'Read the audit log, newest first',
    querystring: AuditQuery,
    answers: answer('Entries'),
  };
  app.get('/api/admin/audit', { schema: readAudit }, async (req): Promise<AuditPage> => {
    need(req, 'audit.read');
    const q = req.query;
    const where: string[] = [],
      params: unknown[] = [];
    if (q.action) {
      where.push('action LIKE ?');
      params.push(q.action + '%');
    }
    if (q.entity) {
      where.push('entity_type = ?');
      params.push(q.entity);
    }
    if (q.search) {
      where.push('(summary LIKE ? OR actor LIKE ?)');
      params.push(`%${q.search}%`, `%${q.search}%`);
    }
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const limit = Math.min(Math.max(Math.trunc(q.limit ?? 0) || 100, 1), 500),
      offset = Math.max(Math.trunc(q.offset ?? 0), 0);
    // The values go in as one list each (see `db.ts`), so that it is plain which argument is the statement.
    return {
      total: one<{ n: number }>(`SELECT COUNT(*) AS n FROM audit_log ${w}`, params)!.n,
      items: all<Omit<AuditLogRow, 'actor_id' | 'prev_hash'>>(
        `SELECT seq, ts, actor, action, entity_type, entity_id, summary, details, ip, hash FROM audit_log ${w} ORDER BY seq DESC LIMIT ? OFFSET ?`,
        [...params, limit, offset],
      ).map((a) => ({ ...a, details: parse<AuditEntry['details']>(a.details, {}) })),
    };
  });

  const verifyAudit = { summary: 'Verify the hash chain of the audit log' };
  app.get('/api/admin/audit/verify', { schema: verifyAudit }, async (req) => {
    need(req, 'audit.read');
    return verifyAuditChain();
  });

  // ----- HTTP connections for KPIs and workflow steps -----
  const connections = {
    summary: 'HTTP connections for KPIs and workflow steps (secrets never returned)',
    answers: answer('Connections'),
  };
  app.get('/api/admin/http-connections', { schema: connections }, async (req) => {
    need(req, 'admin.settings');
    return listConnections();
  });
  const addConnection = { summary: 'Add an HTTP connection', body: NewConnection, answers: created('Connection') };
  app.post('/api/admin/http-connections', { schema: addConnection }, async (req, reply) => {
    need(req, 'admin.settings');
    reply.code(201);
    return saveConnection(null, req.body, actorOf(req));
  });
  const changeConnection = {
    summary: 'Change an HTTP connection; empty secrets keep the stored ones',
    params: IdParams,
    body: ConnectionChange,
    answers: answer('Connection'),
  };
  app.put('/api/admin/http-connections/:id', { schema: changeConnection }, async (req) => {
    need(req, 'admin.settings');
    return saveConnection(req.params.id, req.body, actorOf(req));
  });
  const removeConnection = { summary: 'Delete an HTTP connection', params: IdParams, answers: answer('Deleted') };
  app.delete('/api/admin/http-connections/:id', { schema: removeConnection }, async (req) => {
    need(req, 'admin.settings');
    deleteConnection(req.params.id, actorOf(req));
    return { ok: true };
  });

  // ----- backups and restore -----
  const backups = { summary: 'Backup folder, backups and schedules', answers: answer('Backups') };
  app.get('/api/admin/backups', { schema: backups }, async (req) => {
    need(req, 'admin.settings');
    return {
      location: backupLocation(),
      encrypted: !!getSettings().backup.password,
      backups: listBackups(),
      schedules: listSchedules(),
      timezone: timeZone(),
    };
  });
  const backUpNow = { summary: 'Make a backup now', answers: created('The new backup') };
  app.post('/api/admin/backups', { schema: backUpNow }, async (req, reply) => {
    need(req, 'admin.settings');
    reply.code(201);
    return createBackup('manual', actorOf(req));
  });
  const download = { summary: 'Download a backup archive', params: BackupName, answers: { 200: 'Archive' } };
  app.get('/api/admin/backups/:name/download', { schema: download }, async (req, reply) => {
    need(req, 'admin.settings');
    const file = backupPath(req.params.name);
    audit({ actor: actorOf(req), action: 'backup.downloaded', entityType: 'settings', summary: path.basename(file) });
    reply
      .header('content-type', 'application/octet-stream')
      .header('content-disposition', `attachment; filename="${path.basename(file)}"`)
      .header('content-length', fs.statSync(file).size);
    return reply.send(fs.createReadStream(file));
  });
  const removeBackup = { summary: 'Delete a backup', params: BackupName, answers: answer('Deleted') };
  app.delete('/api/admin/backups/:name', { schema: removeBackup }, async (req) => {
    need(req, 'admin.settings');
    deleteBackup(req.params.name, actorOf(req));
    return { ok: true };
  });
  // The archive comes as a file, which a schema does not describe.
  const upload = {
    summary: 'Upload a backup archive (multipart, field file)',
    answers: created('The stored backup'),
  };
  app.post('/api/admin/backups/upload', { schema: upload }, async (req, reply) => {
    need(req, 'admin.settings');
    const part = await req.file({ limits: { fileSize: 64 * 1024 ** 3 } });
    if (!part) throw badRequest('No file');
    reply.code(201);
    return receiveUpload(part.file, String(part.filename || 'backup'), actorOf(req));
  });
  const restore = {
    schema: {
      summary: 'Check a backup, back up the current state and restore it at a restart',
      params: BackupName,
      body: Restore,
      answers: answer('Staged'),
    },
    config: { rateLimit: { max: 5, timeWindow: '10 minutes' } },
  };
  app.post('/api/admin/backups/:name/restore', restore, async (req) => {
    need(req, 'admin.settings');
    return restoreBackup({ name: req.params.name, password: req.body.password }, actorOf(req));
  });
  const addSchedule = { summary: 'Add a backup schedule', body: NewSchedule, answers: created('Schedule') };
  app.post('/api/admin/backup-schedules', { schema: addSchedule }, async (req, reply) => {
    need(req, 'admin.settings');
    reply.code(201);
    return saveSchedule(null, req.body, actorOf(req));
  });
  const changeSchedule = {
    summary: 'Change a backup schedule',
    params: IdParams,
    body: ScheduleChange,
    answers: answer('Schedule'),
  };
  app.patch('/api/admin/backup-schedules/:id', { schema: changeSchedule }, async (req) => {
    need(req, 'admin.settings');
    return saveSchedule(req.params.id, req.body, actorOf(req));
  });
  const removeSchedule = { summary: 'Delete a backup schedule', params: IdParams, answers: answer('Deleted') };
  app.delete('/api/admin/backup-schedules/:id', { schema: removeSchedule }, async (req) => {
    need(req, 'admin.settings');
    deleteSchedule(req.params.id, actorOf(req));
    return { ok: true };
  });
  const runNow = { summary: 'Run a backup schedule now', params: IdParams, answers: answer('Schedule') };
  app.post('/api/admin/backup-schedules/:id/run', { schema: runNow }, async (req) => {
    need(req, 'admin.settings');
    return runSchedule(req.params.id, actorOf(req));
  });

  // Kept for scripts that used it: a copy of the database alone. The archives above are the complete backup.
  const databaseAlone = {
    tags: ['Administration'],
    summary: 'Download a copy of the database alone (the archives under /api/admin/backups are the complete backup)',
    answers: { 200: 'SQLite database file' },
  };
  app.get('/api/admin/backup', { schema: databaseAlone }, async (req, reply) => {
    need(req, 'admin.settings');
    const file = path.join(config.dataDir, `backup-${uuid()}.db`);
    await db.backup(file);
    audit({
      actor: actorOf(req),
      action: 'backup.downloaded',
      entityType: 'settings',
      summary: 'Database backup downloaded',
    });
    const stream = fs.createReadStream(file);
    stream.on('close', () => fs.rm(file, { force: true }, () => {}));
    reply
      .header('content-type', 'application/octet-stream')
      .header('content-disposition', `attachment; filename="stellwerk-${today()}.db"`);
    return reply.send(stream);
  });
}
