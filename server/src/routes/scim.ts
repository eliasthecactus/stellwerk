import type { FastifyInstance, FastifyRequest } from 'fastify';
import { all, one, run, tx } from '../db.js';
import { config } from '../config.js';
import { now, uuid } from '../crypto.js';
import { findToken } from '../auth.js';
import { audit } from '../services/audit.js';
import { forgetGroup } from '../services/records.js';
import { getSettings, productName } from '../services/settings.js';

/**
 * SCIM 2.0 (RFC 7643/7644) for provisioning users and groups from an identity provider.
 * Written against the behaviour of Microsoft Entra ID, including its PATCH dialect.
 */
const USER = 'urn:ietf:params:scim:schemas:core:2.0:User';
const GROUP = 'urn:ietf:params:scim:schemas:core:2.0:Group';
const LIST = 'urn:ietf:params:scim:api:messages:2.0:ListResponse';
const ERROR = 'urn:ietf:params:scim:api:messages:2.0:Error';
const actor = { id: null, label: 'SCIM provisioning' };

class ScimError extends Error {
  constructor(
    public status: number,
    message: string,
    public scimType?: string,
  ) {
    super(message);
  }
}

const base = () => `${config.baseUrl}/scim/v2`;

function userResource(u: any) {
  const [given, ...rest] = String(u.name || '').split(' ');
  return {
    schemas: u.manager_id ? [USER, ENTERPRISE] : [USER],
    id: u.id,
    externalId: u.external_id ?? undefined,
    userName: u.email,
    displayName: u.name,
    ...(u.manager_id ? { [ENTERPRISE]: { manager: { value: u.manager_id } } } : {}),
    name: { formatted: u.name, givenName: given, familyName: rest.join(' ') },
    emails: [{ value: u.email, type: 'work', primary: true }],
    active: !!u.active,
    meta: {
      resourceType: 'User',
      created: u.created_at,
      lastModified: u.updated_at,
      location: `${base()}/Users/${u.id}`,
    },
  };
}

function groupResource(g: any, withMembers = true) {
  return {
    schemas: [GROUP],
    id: g.id,
    externalId: g.external_id ?? undefined,
    displayName: g.name,
    members: withMembers
      ? all<any>(
          'SELECT u.id, u.name FROM group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = ?',
          g.id,
        ).map((m) => ({ value: m.id, display: m.name, $ref: `${base()}/Users/${m.id}` }))
      : undefined,
    meta: {
      resourceType: 'Group',
      created: g.created_at,
      lastModified: g.updated_at,
      location: `${base()}/Groups/${g.id}`,
    },
  };
}

const truthy = (v: unknown) => v === true || (typeof v === 'string' && v.toLowerCase() === 'true');

/** Supports the filters identity providers actually send: `attr eq "value"`. */
function parseFilter(filter: string | undefined, columns: Record<string, string>): { sql: string; params: unknown[] } {
  if (!filter) return { sql: '', params: [] };
  const m = /^\s*([\w.]+)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(filter);
  if (!m) throw new ScimError(400, 'Only filters of the form `attribute eq "value"` are supported', 'invalidFilter');
  // Looked up by its own name only: every object also answers to "constructor" and the like.
  const name = m[1].toLowerCase();
  if (!Object.hasOwn(columns, name)) throw new ScimError(400, `Filtering by ${m[1]} is not supported`, 'invalidFilter');
  return { sql: `WHERE ${columns[name]} = ? COLLATE NOCASE`, params: [m[2].replace(/\\(.)/g, '$1')] };
}

function paging(q: Record<string, string>) {
  const startIndex = Math.max(Number(q.startIndex) || 1, 1);
  const count = Math.min(Math.max(q.count === undefined ? 100 : Number(q.count) || 0, 0), 500);
  return { startIndex, count };
}

function userFields(body: any, current?: any) {
  const email = String(
    body.userName ??
      body.emails?.find?.((e: any) => e.primary)?.value ??
      body.emails?.[0]?.value ??
      current?.email ??
      '',
  )
    .toLowerCase()
    .trim();
  const name = String(
    body.displayName ??
      body.name?.formatted ??
      ([body.name?.givenName, body.name?.familyName].filter(Boolean).join(' ') || current?.name || email),
  ).trim();
  // The enterprise extension names the manager by the SCIM id of another user; null takes it away.
  const ext = body[ENTERPRISE];
  const manager: string | null | undefined =
    ext && 'manager' in ext
      ? typeof ext.manager === 'string'
        ? ext.manager
        : (ext.manager?.value ?? null)
      : body.manager;
  return {
    email,
    name,
    externalId: body.externalId ?? current?.external_id ?? null,
    active: body.active === undefined ? (current ? !!current.active : true) : truthy(body.active),
    manager,
  };
}

const ENTERPRISE = 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User';

/** Stores the manager of a user, for access reviews by manager. An unknown id is ignored, as is the user itself. */
function setManager(userId: string, manager: string | null | undefined): void {
  if (manager === undefined) return;
  const m = manager
    ? one<{ id: string }>(
        'SELECT id FROM users WHERE (id = ? OR external_id = ?) AND id != ?',
        manager,
        manager,
        userId,
      )
    : null;
  if (manager && !m) return;
  run('UPDATE users SET manager_id = ? WHERE id = ?', m?.id ?? null, userId);
}

function setMembers(groupId: string, members: any[], mode: 'replace' | 'add'): void {
  if (mode === 'replace') run("DELETE FROM group_members WHERE group_id = ? AND source = 'scim'", groupId);
  for (const m of members || []) {
    const id = typeof m === 'string' ? m : m?.value;
    if (id && one('SELECT 1 FROM users WHERE id = ?', id))
      run("INSERT OR IGNORE INTO group_members (group_id, user_id, source) VALUES (?,?,'scim')", groupId, id);
  }
}

export function registerScimRoutes(app: FastifyInstance): void {
  app.register(
    async (scim) => {
      scim.addContentTypeParser('application/scim+json', { parseAs: 'string' }, (_req, body, done) => {
        try {
          done(null, body ? JSON.parse(body as string) : {});
        } catch {
          done(new ScimError(400, 'Invalid JSON', 'invalidSyntax'));
        }
      });

      scim.addHook('onRequest', async (req: FastifyRequest) => {
        if (!getSettings().scim.enabled) throw new ScimError(404, 'SCIM provisioning is not enabled');
        const token = findToken(req.headers.authorization);
        if (!token || token.kind !== 'scim') throw new ScimError(401, 'A valid SCIM bearer token is required');
      });

      scim.setErrorHandler((err: any, _req, reply) => {
        const status =
          err instanceof ScimError ? err.status : err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
        if (status >= 500) scim.log.error(err);
        reply
          .code(status)
          .header('content-type', 'application/scim+json')
          .send({
            schemas: [ERROR],
            status: String(status),
            scimType: err.scimType,
            detail: status >= 500 ? 'Internal error' : err.message,
          });
      });

      scim.addHook('onSend', async (_req, reply, payload) => {
        if (String(reply.getHeader('content-type') || '').includes('application/json'))
          reply.header('content-type', 'application/scim+json; charset=utf-8');
        return payload;
      });

      scim.get('/ServiceProviderConfig', async () => ({
        schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
        patch: { supported: true },
        bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
        filter: { supported: true, maxResults: 500 },
        changePassword: { supported: false },
        sort: { supported: false },
        etag: { supported: false },
        authenticationSchemes: [
          {
            type: 'oauthbearertoken',
            name: 'Bearer token',
            description: `Token created in the ${productName()} settings`,
          },
        ],
      }));

      scim.get('/ResourceTypes', async () => ({
        schemas: [LIST],
        totalResults: 2,
        startIndex: 1,
        itemsPerPage: 2,
        Resources: [
          {
            schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'],
            id: 'User',
            name: 'User',
            endpoint: '/Users',
            schema: USER,
          },
          {
            schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'],
            id: 'Group',
            name: 'Group',
            endpoint: '/Groups',
            schema: GROUP,
          },
        ],
      }));

      scim.get('/Schemas', async () => ({
        schemas: [LIST],
        totalResults: 0,
        startIndex: 1,
        itemsPerPage: 0,
        Resources: [],
      }));

      // ----- Users -----
      scim.get('/Users', async (req) => {
        const q = req.query as Record<string, string>;
        const f = parseFilter(q.filter, {
          username: 'email',
          externalid: 'external_id',
          'emails.value': 'email',
          displayname: 'name',
        });
        const { startIndex, count } = paging(q);
        const total = one<{ n: number }>(`SELECT COUNT(*) AS n FROM users ${f.sql}`, ...f.params)!.n;
        const rows = all(
          `SELECT * FROM users ${f.sql} ORDER BY created_at LIMIT ? OFFSET ?`,
          ...f.params,
          count,
          startIndex - 1,
        );
        return {
          schemas: [LIST],
          totalResults: total,
          startIndex,
          itemsPerPage: rows.length,
          Resources: rows.map(userResource),
        };
      });

      scim.post('/Users', async (req, reply) => {
        const f = userFields(req.body || {});
        if (!/^[^@\s]+@[^@\s]+$/.test(f.email))
          throw new ScimError(400, 'userName must be an email address', 'invalidValue');
        if (f.email === config.adminEmail)
          throw new ScimError(
            409,
            `${config.adminEmail} is the emergency administrator of this application and is not provisioned`,
            'uniqueness',
          );
        const existing = one<any>('SELECT * FROM users WHERE email = ?', f.email);
        if (existing) {
          // A local account with the same address is adopted instead of rejected, so existing users keep their history.
          if (existing.source === 'scim')
            throw new ScimError(409, 'A user with this userName already exists', 'uniqueness');
          run(
            "UPDATE users SET source = 'scim', external_id = COALESCE(?, external_id), name = ?, active = ?, updated_at = ? WHERE id = ?",
            f.externalId,
            f.name,
            f.active ? 1 : 0,
            now(),
            existing.id,
          );
          setManager(existing.id, f.manager);
          audit({
            actor,
            action: 'user.updated',
            entityType: 'user',
            entityId: existing.id,
            summary: `${f.email} linked to identity provider`,
          });
          reply.code(201);
          return userResource(one('SELECT * FROM users WHERE id = ?', existing.id));
        }
        const id = uuid();
        run(
          "INSERT INTO users (id, email, name, active, external_id, source, created_at, updated_at) VALUES (?,?,?,?,?,'scim',?,?)",
          id,
          f.email,
          f.name,
          f.active ? 1 : 0,
          f.externalId,
          now(),
          now(),
        );
        setManager(id, f.manager);
        audit({ actor, action: 'user.created', entityType: 'user', entityId: id, summary: f.email });
        reply.code(201);
        return userResource(one('SELECT * FROM users WHERE id = ?', id));
      });

      const getUser = (id: string) => {
        const u = one<any>('SELECT * FROM users WHERE id = ?', id);
        if (!u) throw new ScimError(404, 'User not found');
        return u;
      };
      /** The emergency administrator is never changed or disabled by provisioning, so it works when the identity provider does not. */
      const writableUser = (id: string) => {
        const u = getUser(id);
        if (u.email === config.adminEmail)
          throw new ScimError(
            409,
            `${config.adminEmail} is the emergency administrator of this application and is not managed by provisioning`,
            'mutability',
          );
        return u;
      };

      function saveUser(current: any, f: ReturnType<typeof userFields>) {
        if (f.email !== current.email && one('SELECT 1 FROM users WHERE email = ? AND id != ?', f.email, current.id))
          throw new ScimError(409, 'A user with this userName already exists', 'uniqueness');
        run(
          'UPDATE users SET email = ?, name = ?, external_id = ?, active = ?, updated_at = ? WHERE id = ?',
          f.email,
          f.name,
          f.externalId,
          f.active ? 1 : 0,
          now(),
          current.id,
        );
        setManager(current.id, f.manager);
        if (!f.active) run('DELETE FROM sessions WHERE user_id = ?', current.id);
        if (!!current.active !== f.active)
          audit({
            actor,
            action: f.active ? 'user.enabled' : 'user.disabled',
            entityType: 'user',
            entityId: current.id,
            summary: f.email,
          });
        return userResource(getUser(current.id));
      }

      scim.get('/Users/:id', async (req) => userResource(getUser((req.params as any).id)));

      scim.put('/Users/:id', async (req) => {
        const current = writableUser((req.params as any).id);
        return saveUser(current, userFields(req.body || {}, current));
      });

      scim.patch('/Users/:id', async (req) => {
        const current = writableUser((req.params as any).id);
        const patch: any = {};
        for (const op of ((req.body as any)?.Operations || []) as any[]) {
          const kind = String(op.op || '').toLowerCase();
          if (!['add', 'replace', 'remove'].includes(kind))
            throw new ScimError(400, `Unsupported operation ${op.op}`, 'invalidSyntax');
          const assign = (path: string, value: any) => {
            const p = path.toLowerCase();
            if (p === 'active') patch.active = kind === 'remove' ? false : value;
            else if (p === 'username') patch.userName = value;
            else if (p === 'displayname') patch.displayName = value;
            else if (p === 'externalid') patch.externalId = value;
            else if (p === `${ENTERPRISE}:manager`.toLowerCase() || p === `${ENTERPRISE}:manager.value`.toLowerCase())
              patch.manager = kind === 'remove' ? null : typeof value === 'string' ? value : (value?.value ?? null);
            else if (p === 'name.formatted') patch.displayName = patch.displayName ?? value;
            else if (p === 'name.givenname') patch.name = { ...patch.name, givenName: value };
            else if (p === 'name.familyname') patch.name = { ...patch.name, familyName: value };
            else if (p.startsWith('emails')) {
              // userFields reads the list form, whether the patch names one value (emails[type eq "work"].value) or the list.
              if (typeof value === 'string') patch.emails = [{ value, primary: true }];
              else if (Array.isArray(value)) patch.emails = value;
            }
          };
          if (op.path) assign(String(op.path), op.value);
          else if (op.value && typeof op.value === 'object')
            for (const [k, v] of Object.entries(op.value)) {
              if (k === 'name' && v && typeof v === 'object')
                for (const [nk, nv] of Object.entries(v)) assign(`name.${nk}`, nv);
              else if (k === ENTERPRISE && v && typeof v === 'object') {
                if ('manager' in v) assign(`${ENTERPRISE}:manager`, (v as any).manager);
              } else assign(k, v);
            }
        }
        if (patch.name && !patch.displayName) {
          const [given, ...rest] = String(current.name).split(' ');
          patch.displayName = [patch.name.givenName ?? given, patch.name.familyName ?? rest.join(' ')]
            .filter(Boolean)
            .join(' ');
          delete patch.name;
        }
        return saveUser(current, userFields(patch, current));
      });

      scim.delete('/Users/:id', async (req, reply) => {
        const u = writableUser((req.params as any).id);
        // Deprovisioned users are disabled, not erased: their name stays on the records and audit entries they touched.
        run('UPDATE users SET active = 0, updated_at = ? WHERE id = ?', now(), u.id);
        run('DELETE FROM sessions WHERE user_id = ?', u.id);
        run("DELETE FROM group_members WHERE user_id = ? AND source = 'scim'", u.id);
        audit({
          actor,
          action: 'user.disabled',
          entityType: 'user',
          entityId: u.id,
          summary: `${u.email} (deprovisioned)`,
        });
        reply.code(204);
      });

      // ----- Groups -----
      scim.get('/Groups', async (req) => {
        const q = req.query as Record<string, string>;
        const f = parseFilter(q.filter, { displayname: 'name', externalid: 'external_id' });
        const { startIndex, count } = paging(q);
        const withMembers = !String(q.excludedAttributes || '')
          .toLowerCase()
          .includes('members');
        const total = one<{ n: number }>(`SELECT COUNT(*) AS n FROM groups ${f.sql}`, ...f.params)!.n;
        const rows = all(
          `SELECT * FROM groups ${f.sql} ORDER BY created_at LIMIT ? OFFSET ?`,
          ...f.params,
          count,
          startIndex - 1,
        );
        return {
          schemas: [LIST],
          totalResults: total,
          startIndex,
          itemsPerPage: rows.length,
          Resources: rows.map((g) => groupResource(g, withMembers)),
        };
      });

      const getGroup = (id: string) => {
        const g = one<any>('SELECT * FROM groups WHERE id = ?', id);
        if (!g) throw new ScimError(404, 'Group not found');
        return g;
      };

      scim.post('/Groups', async (req, reply) => {
        const b = (req.body || {}) as any;
        const name = String(b.displayName || '').trim();
        if (!name) throw new ScimError(400, 'displayName is required', 'invalidValue');
        const existing = one<any>('SELECT * FROM groups WHERE name = ?', name);
        if (existing && existing.source === 'scim')
          throw new ScimError(409, 'A group with this displayName already exists', 'uniqueness');
        const id = existing?.id ?? uuid();
        tx(() => {
          if (existing)
            run(
              "UPDATE groups SET source = 'scim', external_id = COALESCE(?, external_id), updated_at = ? WHERE id = ?",
              b.externalId ?? null,
              now(),
              id,
            );
          else
            run(
              "INSERT INTO groups (id, name, external_id, source, created_at, updated_at) VALUES (?,?,?,'scim',?,?)",
              id,
              name,
              b.externalId ?? null,
              now(),
              now(),
            );
          setMembers(id, b.members, 'replace');
        });
        audit({
          actor,
          action: existing ? 'group.updated' : 'group.created',
          entityType: 'group',
          entityId: id,
          summary: name,
        });
        reply.code(201);
        return groupResource(getGroup(id));
      });

      scim.get('/Groups/:id', async (req) => {
        const q = req.query as Record<string, string>;
        return groupResource(
          getGroup((req.params as any).id),
          !String(q.excludedAttributes || '')
            .toLowerCase()
            .includes('members'),
        );
      });

      scim.put('/Groups/:id', async (req) => {
        const g = getGroup((req.params as any).id);
        const b = (req.body || {}) as any;
        tx(() => {
          run(
            'UPDATE groups SET name = ?, external_id = ?, updated_at = ? WHERE id = ?',
            String(b.displayName || g.name).trim(),
            b.externalId ?? g.external_id,
            now(),
            g.id,
          );
          setMembers(g.id, b.members, 'replace');
        });
        audit({ actor, action: 'group.updated', entityType: 'group', entityId: g.id, summary: g.name });
        return groupResource(getGroup(g.id));
      });

      scim.patch('/Groups/:id', async (req, reply) => {
        const g = getGroup((req.params as any).id);
        tx(() => {
          for (const op of ((req.body as any)?.Operations || []) as any[]) {
            const kind = String(op.op || '').toLowerCase();
            const path = String(op.path || '');
            const lower = path.toLowerCase();
            if (lower === 'members' || lower.startsWith('members[')) {
              const selected = /members\[\s*value\s+eq\s+"([^"]+)"\s*\]/i.exec(path)?.[1];
              if (kind === 'remove') {
                const ids = selected
                  ? [selected]
                  : Array.isArray(op.value)
                    ? op.value.map((m: any) => m?.value ?? m)
                    : null;
                if (ids)
                  for (const id of ids)
                    run("DELETE FROM group_members WHERE group_id = ? AND user_id = ? AND source = 'scim'", g.id, id);
                else run("DELETE FROM group_members WHERE group_id = ? AND source = 'scim'", g.id);
              } else {
                setMembers(
                  g.id,
                  Array.isArray(op.value) ? op.value : [op.value],
                  kind === 'replace' ? 'replace' : 'add',
                );
              }
            } else if (lower === 'displayname') {
              run('UPDATE groups SET name = ? WHERE id = ?', String(op.value), g.id);
            } else if (lower === 'externalid') {
              run('UPDATE groups SET external_id = ? WHERE id = ?', op.value ?? null, g.id);
            } else if (!path && op.value && typeof op.value === 'object') {
              if (op.value.displayName)
                run('UPDATE groups SET name = ? WHERE id = ?', String(op.value.displayName), g.id);
              if (op.value.externalId)
                run('UPDATE groups SET external_id = ? WHERE id = ?', String(op.value.externalId), g.id);
              if (Array.isArray(op.value.members))
                setMembers(g.id, op.value.members, kind === 'replace' ? 'replace' : 'add');
            }
          }
          run('UPDATE groups SET updated_at = ? WHERE id = ?', now(), g.id);
        });
        audit({ actor, action: 'group.updated', entityType: 'group', entityId: g.id, summary: g.name });
        reply.code(204);
      });

      scim.delete('/Groups/:id', async (req, reply) => {
        const g = getGroup((req.params as any).id);
        tx(() => {
          run('DELETE FROM groups WHERE id = ?', g.id);
          forgetGroup(g.id);
        });
        audit({ actor, action: 'group.deleted', entityType: 'group', entityId: g.id, summary: g.name });
        reply.code(204);
      });
    },
    { prefix: '/scim/v2' },
  );
}
