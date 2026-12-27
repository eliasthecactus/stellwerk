import { deleteConnection, listConnections, saveConnection, type ConnectionInput } from '../services/requests.js';
import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { all, db, one, run, tx, parse } from '../db.js';
import { config } from '../config.js';
import { hashPassword, now, uuid } from '../crypto.js';
import { permissionCatalogue } from '../modules.js';
import { HttpError, actorOf, badRequest, isEmail, need, notFound, str } from '../http.js';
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

const validPermSet = () =>
  new Set([
    '*',
    ...permissionCatalogue.map((p) => p.key),
    ...permissionCatalogue.map((p) => p.key.split('.')[0] + '.*'),
  ]);

function userView(u: any) {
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
    roles: all(
      'SELECT r.id, r.name FROM roles r JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = ? ORDER BY r.name',
      u.id,
    ),
    groups: all(
      'SELECT g.id, g.name, gm.source FROM groups g JOIN group_members gm ON gm.group_id = g.id WHERE gm.user_id = ? ORDER BY g.name',
      u.id,
    ),
  };
}

function groupView(g: any) {
  return {
    id: g.id,
    name: g.name,
    description: g.description,
    source: g.source,
    external_id: g.external_id,
    roles: all(
      'SELECT r.id, r.name FROM roles r JOIN group_roles gr ON gr.role_id = r.id WHERE gr.group_id = ? ORDER BY r.name',
      g.id,
    ),
    members: all(
      'SELECT u.id, u.name, u.email, gm.source FROM users u JOIN group_members gm ON gm.user_id = u.id WHERE gm.group_id = ? ORDER BY u.name',
      g.id,
    ),
  };
}

const idList = (v: unknown, table: string, field: string): string[] => {
  if (!Array.isArray(v)) throw badRequest(`${field} must be a list of ids`);
  for (const id of v)
    if (typeof id !== 'string' || !one(`SELECT 1 FROM ${table} WHERE id = ?`, id))
      throw badRequest(`${field}: unknown id ${id}`);
  return [...new Set(v as string[])];
};

/** Refuses a change that would leave the instance without any active administrator. */
function assertAdminRemains(): void {
  const admins = one<{ n: number }>(
    `SELECT COUNT(DISTINCT u.id) AS n FROM users u WHERE u.active = 1 AND (
       EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.permissions LIKE '%"*"%')
       OR EXISTS (SELECT 1 FROM group_members gm JOIN group_roles gr ON gr.group_id = gm.group_id JOIN roles r ON r.id = gr.role_id WHERE gm.user_id = u.id AND r.permissions LIKE '%"*"%'))`,
  )!.n;
  if (admins < 1) throw new HttpError(409, 'This change would remove the last administrator');
}

export function registerAdminRoutes(app: FastifyInstance): void {
  // ----- users -----
  app.get('/api/admin/users', async (req) => {
    need(req, 'admin.users');
    return all('SELECT * FROM users ORDER BY name').map(userView);
  });

  app.post('/api/admin/users', async (req, reply) => {
    need(req, 'admin.users');
    const b = (req.body || {}) as any;
    const email = str(b.email, 'email').toLowerCase();
    if (!isEmail(email)) throw badRequest('email must be an email address');
    // Hashed before anything is read, so that the checks below and the insert still run in one go.
    const passwordHash = b.password && String(b.password).length >= 10 ? await hashPassword(String(b.password)) : null;
    if (one('SELECT 1 FROM users WHERE email = ?', email))
      throw new HttpError(409, 'A user with this email already exists');
    if (b.password && String(b.password).length < 10) throw badRequest('The password needs at least 10 characters');
    const id = uuid();
    tx(() => {
      run(
        "INSERT INTO users (id, email, name, password_hash, active, source, created_at, updated_at) VALUES (?,?,?,?,1,'local',?,?)",
        id,
        email,
        str(b.name, 'name', { max: 200 }),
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
    return userView(one('SELECT * FROM users WHERE id = ?', id));
  });

  app.patch('/api/admin/users/:id', async (req) => {
    need(req, 'admin.users');
    const { id } = req.params as { id: string };
    const b = (req.body || {}) as any;
    // Hashed before anything is read, so that the checks below and the changes still run in one go.
    const passwordHash = b.password && String(b.password).length >= 10 ? await hashPassword(String(b.password)) : null;
    const u = one<any>('SELECT * FROM users WHERE id = ?', id);
    if (!u) throw notFound('User not found');
    if (u.email === config.adminEmail) {
      // The emergency administrator must stay usable: same address, active, with the Administrator role.
      if (b.email !== undefined && String(b.email).toLowerCase() !== u.email)
        throw new HttpError(
          409,
          'The address of the emergency administrator is set with ADMIN_EMAIL and cannot be changed here',
        );
      if (b.active !== undefined && !b.active)
        throw new HttpError(409, 'The emergency administrator cannot be disabled');
      const adminRole = one<{ id: string }>("SELECT id FROM roles WHERE name = 'Administrator'");
      if (b.roleIds !== undefined && adminRole && !(Array.isArray(b.roleIds) && b.roleIds.includes(adminRole.id)))
        throw new HttpError(409, 'The emergency administrator keeps the Administrator role');
    }
    tx(() => {
      if (b.name !== undefined) run('UPDATE users SET name = ? WHERE id = ?', str(b.name, 'name', { max: 200 }), id);
      if (b.email !== undefined) {
        const email = str(b.email, 'email').toLowerCase();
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
        if (String(b.password).length < 10) throw badRequest('The password needs at least 10 characters');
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
        const m = b.managerId ? one<{ id: string }>('SELECT id FROM users WHERE id = ?', String(b.managerId)) : null;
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
    return userView(one('SELECT * FROM users WHERE id = ?', id));
  });

  app.delete('/api/admin/users/:id', async (req) => {
    const me = need(req, 'admin.users');
    const { id } = req.params as { id: string };
    if (id === me.id) throw badRequest('You cannot delete your own account');
    const u = one<any>('SELECT * FROM users WHERE id = ?', id);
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
  app.get('/api/admin/groups', async (req) => {
    need(req, 'admin.users');
    return all('SELECT * FROM groups ORDER BY name').map(groupView);
  });

  app.post('/api/admin/groups', async (req, reply) => {
    need(req, 'admin.users');
    const b = (req.body || {}) as any;
    const name = str(b.name, 'name', { max: 200 });
    if (one('SELECT 1 FROM groups WHERE name = ?', name))
      throw new HttpError(409, 'A group with this name already exists');
    const id = uuid();
    tx(() => {
      run(
        "INSERT INTO groups (id, name, description, external_id, source, created_at, updated_at) VALUES (?,?,?,?,'local',?,?)",
        id,
        name,
        str(b.description, 'description', { optional: true, max: 1000 }),
        str(b.external_id, 'external_id', { optional: true }) || null,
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
    return groupView(one('SELECT * FROM groups WHERE id = ?', id));
  });

  app.patch('/api/admin/groups/:id', async (req) => {
    need(req, 'admin.users');
    const { id } = req.params as { id: string };
    const g = one<any>('SELECT * FROM groups WHERE id = ?', id);
    if (!g) throw notFound('Group not found');
    const b = (req.body || {}) as any;
    tx(() => {
      if (b.name !== undefined) {
        const name = str(b.name, 'name', { max: 200 });
        if (one('SELECT 1 FROM groups WHERE name = ? AND id != ?', name, id))
          throw new HttpError(409, 'A group with this name already exists');
        run('UPDATE groups SET name = ? WHERE id = ?', name, id);
      }
      if (b.description !== undefined)
        run(
          'UPDATE groups SET description = ? WHERE id = ?',
          str(b.description, 'description', { optional: true, max: 1000 }),
          id,
        );
      if (b.external_id !== undefined)
        run(
          'UPDATE groups SET external_id = ? WHERE id = ?',
          str(b.external_id, 'external_id', { optional: true }) || null,
          id,
        );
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
    return groupView(one('SELECT * FROM groups WHERE id = ?', id));
  });

  app.delete('/api/admin/groups/:id', async (req) => {
    need(req, 'admin.users');
    const { id } = req.params as { id: string };
    const g = one<any>('SELECT * FROM groups WHERE id = ?', id);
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
  const roleView = (r: any) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    builtin: !!r.builtin,
    permissions: parse<string[]>(r.permissions, []),
  });
  const cleanPerms = (v: unknown): string[] => {
    if (!Array.isArray(v) || v.some((p) => !validPermSet().has(p)))
      throw badRequest('permissions contains an unknown permission');
    return [...new Set(v as string[])];
  };

  app.get('/api/admin/roles', async (req) => {
    need(req, 'admin.users');
    return all('SELECT * FROM roles ORDER BY builtin DESC, name').map(roleView);
  });

  app.post('/api/admin/roles', async (req, reply) => {
    need(req, 'admin.users');
    const b = (req.body || {}) as any;
    const name = str(b.name, 'name', { max: 100 });
    if (one('SELECT 1 FROM roles WHERE name = ?', name))
      throw new HttpError(409, 'A role with this name already exists');
    const id = uuid();
    run(
      'INSERT INTO roles (id, name, description, permissions, builtin) VALUES (?,?,?,?,0)',
      id,
      name,
      str(b.description, 'description', { optional: true, max: 1000 }),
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
    return roleView(one('SELECT * FROM roles WHERE id = ?', id));
  });

  app.patch('/api/admin/roles/:id', async (req) => {
    need(req, 'admin.users');
    const { id } = req.params as { id: string };
    const r = one<any>('SELECT * FROM roles WHERE id = ?', id);
    if (!r) throw notFound('Role not found');
    const b = (req.body || {}) as any;
    tx(() => {
      if (b.name !== undefined && !r.builtin)
        run('UPDATE roles SET name = ? WHERE id = ?', str(b.name, 'name', { max: 100 }), id);
      if (b.description !== undefined)
        run(
          'UPDATE roles SET description = ? WHERE id = ?',
          str(b.description, 'description', { optional: true, max: 1000 }),
          id,
        );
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
    return roleView(one('SELECT * FROM roles WHERE id = ?', id));
  });

  app.delete('/api/admin/roles/:id', async (req) => {
    need(req, 'admin.users');
    const { id } = req.params as { id: string };
    const r = one<any>('SELECT * FROM roles WHERE id = ?', id);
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
  app.get('/api/admin/settings', async (req) => {
    need(req, 'admin.settings');
    return {
      settings: maskedSettings(),
      adminEmail: config.adminEmail,
      baseUrl: config.baseUrl,
      redirectUri: `${config.baseUrl}/api/auth/oidc/callback`,
      scimUrl: `${config.baseUrl}/scim/v2`,
    };
  });

  app.put('/api/admin/settings', async (req) => {
    need(req, 'admin.settings');
    const before = JSON.stringify(getSettings().access);
    const { access } = updateSettings(req.body, lockoutCheck(req));
    if ((req.body as any)?.protectionFlow !== undefined) recomputeProtection();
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
  app.get('/api/admin/risk-method', async (req) => {
    need(req, 'admin.settings');
    return { ...riskMeta(), usage: scaleUsage() };
  });
  app.put('/api/admin/risk-method', async (req) => {
    need(req, 'admin.settings');
    const b = (req.body ?? {}) as any;
    return saveRiskMethod(
      { method: b.method, protection: b.protection, mapping: b.mapping, appetite: b.appetite },
      actorOf(req),
    );
  });

  app.post('/api/admin/settings/test-mail', async (req) => {
    const user = need(req, 'admin.settings');
    const to = String((req.body as any)?.to || user.email);
    if (!isEmail(to)) throw badRequest('to must be an email address');
    const subject = `Test mail from ${productName()}`;
    const mail = renderMail({
      subject,
      body: 'Mail delivery works.\n\nThis message was sent to check the mail settings.',
    });
    try {
      await sendNow({ to, subject, ...mail });
    } catch (err: any) {
      throw new HttpError(502, `Sending failed: ${err?.message || err}`);
    }
    return { ok: true, to };
  });

  // ----- trusted certificates -----
  app.get('/api/admin/certificates', async (req) => {
    need(req, 'admin.settings');
    return listCertificates();
  });
  app.post('/api/admin/certificates', async (req, reply) => {
    need(req, 'admin.settings');
    const added = addCertificates((req.body || {}) as any, actorOf(req).label);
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
  app.delete('/api/admin/certificates/:id', async (req) => {
    need(req, 'admin.settings');
    const c = deleteCertificate((req.params as any).id);
    audit({
      actor: actorOf(req),
      action: 'certificate.deleted',
      entityType: 'certificate',
      entityId: c.id,
      summary: c.name,
    });
    return { ok: true };
  });
  app.post(
    '/api/admin/certificates/check',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req) => {
      need(req, 'admin.settings');
      return checkConnection((req.body as any)?.target);
    },
  );

  // ----- the server's own certificate -----
  app.get('/api/admin/server-certificate', async (req) => {
    need(req, 'admin.settings');
    return certificateStatus();
  });
  app.get('/api/admin/server-certificate/pem', async (req, reply) => {
    need(req, 'admin.settings');
    return reply
      .header('content-type', 'application/x-pem-file')
      .header('content-disposition', 'attachment; filename="server.crt"')
      .send(serverCertificatePem());
  });
  app.post(
    '/api/admin/server-certificate/csr',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      need(req, 'admin.settings');
      const r = await createCsr((req.body || {}) as any);
      audit({
        actor: actorOf(req),
        action: 'server-certificate.requested',
        entityType: 'settings',
        summary: r.pending!.subject,
        details: { altNames: r.pending!.altNames },
      });
      return r;
    },
  );
  app.delete('/api/admin/server-certificate/csr', async (req) => {
    need(req, 'admin.settings');
    return cancelCsr();
  });
  app.post('/api/admin/server-certificate', async (req) => {
    need(req, 'admin.settings');
    const r = installCertificate((req.body || {}) as any);
    audit({
      actor: actorOf(req),
      action: 'server-certificate.installed',
      entityType: 'settings',
      summary: r.certificate.subject,
      details: { issuer: r.certificate.issuer, validTo: r.certificate.validTo, fingerprint: r.certificate.fingerprint },
    });
    return r;
  });
  app.post('/api/admin/server-certificate/self-signed', async (req) => {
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

  app.get('/api/admin/outbox', async (req) => {
    need(req, 'admin.settings');
    return all(
      'SELECT id, recipient, subject, status, attempts, last_error, created_at, sent_at FROM outbox ORDER BY created_at DESC LIMIT 100',
    );
  });

  // ----- SCIM tokens -----
  app.get('/api/admin/scim-tokens', async (req) => {
    need(req, 'admin.settings');
    return all(
      "SELECT id, name, prefix, created_at, last_used_at FROM api_tokens WHERE kind = 'scim' ORDER BY created_at DESC",
    );
  });

  app.post('/api/admin/scim-tokens', async (req) => {
    need(req, 'admin.settings');
    const name = str((req.body as any)?.name, 'name', { max: 100 });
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

  app.delete('/api/admin/scim-tokens/:id', async (req) => {
    need(req, 'admin.settings');
    const { id } = req.params as { id: string };
    run("DELETE FROM api_tokens WHERE id = ? AND kind = 'scim'", id);
    audit({ actor: actorOf(req), action: 'token.revoked', entityType: 'api_token', entityId: id });
    return { ok: true };
  });

  // ----- audit log -----
  app.get('/api/admin/audit', async (req) => {
    need(req, 'audit.read');
    const q = req.query as Record<string, string>;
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
    const limit = Math.min(Math.max(Math.trunc(Number(q.limit)) || 100, 1), 500),
      offset = Math.max(Math.trunc(Number(q.offset)) || 0, 0);
    return {
      total: one<{ n: number }>(`SELECT COUNT(*) AS n FROM audit_log ${w}`, ...params)!.n,
      items: all<any>(
        `SELECT seq, ts, actor, action, entity_type, entity_id, summary, details, ip, hash FROM audit_log ${w} ORDER BY seq DESC LIMIT ? OFFSET ?`,
        ...params,
        limit,
        offset,
      ).map((a) => ({ ...a, details: parse(a.details, {}) })),
    };
  });

  app.get('/api/admin/audit/verify', async (req) => {
    need(req, 'audit.read');
    return verifyAuditChain();
  });

  // ----- HTTP connections for KPIs and workflow steps -----
  app.get('/api/admin/http-connections', async (req) => {
    need(req, 'admin.settings');
    return listConnections();
  });
  app.post('/api/admin/http-connections', async (req, reply) => {
    need(req, 'admin.settings');
    reply.code(201);
    return saveConnection(null, req.body as ConnectionInput, actorOf(req));
  });
  app.put('/api/admin/http-connections/:id', async (req) => {
    need(req, 'admin.settings');
    return saveConnection((req.params as any).id, req.body as ConnectionInput, actorOf(req));
  });
  app.delete('/api/admin/http-connections/:id', async (req) => {
    need(req, 'admin.settings');
    deleteConnection((req.params as any).id, actorOf(req));
    return { ok: true };
  });

  // ----- backups and restore -----
  app.get('/api/admin/backups', async (req) => {
    need(req, 'admin.settings');
    return {
      location: backupLocation(),
      encrypted: !!getSettings().backup.password,
      backups: listBackups(),
      schedules: listSchedules(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
  });
  app.post('/api/admin/backups', async (req, reply) => {
    need(req, 'admin.settings');
    reply.code(201);
    return createBackup('manual', actorOf(req));
  });
  app.get('/api/admin/backups/:name/download', async (req, reply) => {
    need(req, 'admin.settings');
    const file = backupPath((req.params as any).name);
    audit({ actor: actorOf(req), action: 'backup.downloaded', entityType: 'settings', summary: path.basename(file) });
    reply
      .header('content-type', 'application/octet-stream')
      .header('content-disposition', `attachment; filename="${path.basename(file)}"`)
      .header('content-length', fs.statSync(file).size);
    return reply.send(fs.createReadStream(file));
  });
  app.delete('/api/admin/backups/:name', async (req) => {
    need(req, 'admin.settings');
    deleteBackup((req.params as any).name, actorOf(req));
    return { ok: true };
  });
  app.post('/api/admin/backups/upload', async (req, reply) => {
    need(req, 'admin.settings');
    const part = await (req as any).file({ limits: { fileSize: 64 * 1024 ** 3 } });
    if (!part) throw badRequest('No file');
    reply.code(201);
    return receiveUpload(part.file, String(part.filename || 'backup'), actorOf(req));
  });
  app.post(
    '/api/admin/backups/:name/restore',
    { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } },
    async (req) => {
      need(req, 'admin.settings');
      const b = (req.body || {}) as any;
      if (b.confirm !== true) throw badRequest('Confirm the restore');
      return restoreBackup({ name: (req.params as any).name, password: b.password }, actorOf(req));
    },
  );
  app.post('/api/admin/backup-schedules', async (req, reply) => {
    need(req, 'admin.settings');
    reply.code(201);
    return saveSchedule(null, req.body, actorOf(req));
  });
  app.patch('/api/admin/backup-schedules/:id', async (req) => {
    need(req, 'admin.settings');
    return saveSchedule((req.params as any).id, req.body, actorOf(req));
  });
  app.delete('/api/admin/backup-schedules/:id', async (req) => {
    need(req, 'admin.settings');
    deleteSchedule((req.params as any).id, actorOf(req));
    return { ok: true };
  });
  app.post('/api/admin/backup-schedules/:id/run', async (req) => {
    need(req, 'admin.settings');
    return runSchedule((req.params as any).id, actorOf(req));
  });

  // Kept for scripts that used it: a copy of the database alone. The archives above are the complete backup.
  app.get('/api/admin/backup', async (req, reply) => {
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
      .header('content-disposition', `attachment; filename="stellwerk-${new Date().toISOString().slice(0, 10)}.db"`);
    return reply.send(stream);
  });
}
