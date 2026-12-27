import type { FastifyInstance, FastifyRequest } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { all, one, run, parse } from '../db.js';
import { config } from '../config.js';
import { now, sha256, uuid } from '../crypto.js';
import { AREAS, modules, permissionCatalogue } from '../modules.js';
import {
  HttpError,
  actorOf,
  authed,
  badRequest,
  can,
  forbidden,
  need,
  notFound,
  sendShared,
  type AuthUser,
} from '../http.js';
import { audit } from '../services/audit.js';
import {
  RELATIONS,
  addComment,
  canSee,
  commentsOf,
  createRecord,
  deleteRecord,
  getDeleted,
  getModule,
  getRecord,
  linkRecords,
  linksOf,
  listDeleted,
  listRecords,
  purgeRecord,
  restoreRecord,
  restoreVersion,
  unlink,
  updateRecord,
  versionAt,
  versionOf,
  visibleSql,
  type Rec,
} from '../services/records.js';
import { deadlinesOf, openDeadlines } from '../services/deadlines.js';
import { appetiteSummary } from '../services/riskAcceptance.js';
import { readinessSummary } from '../services/continuity.js';
import { riskMeta } from '../services/riskMethod.js';
import { refsOf } from '../services/integrations.js';
import { mine } from '../services/acknowledgements.js';
import { mine as myCampaigns } from '../services/campaigns.js';
import { dueItems } from '../services/reminders.js';
import type { MyWork, Notifications, OwnedRecord, PendingApproval, RecordVersion, RecycleBin } from '../shared.js';
import { markRead, notificationsOf } from '../services/inbox.js';
import { standsInFor } from '../services/absence.js';

/** How many tasks and how many other records the page "My work" lists at most. */
const MY_WORK_PAGE = 300;

/** Users with read permission see everything. Users who may only create see what they created or own. */
export function readScope(user: AuthUser, module: string): 'all' | 'own' {
  if (can(user, `${module}.read`)) return 'all';
  if (can(user, `${module}.create`)) return 'own';
  throw forbidden();
}

export function readable(req: FastifyRequest, idOrRef: string, module?: string): Rec {
  const user = authed(req);
  const rec = getRecord(idOrRef, module);
  if (readScope(user, rec.module) === 'own' && rec.created_by !== user.id && rec.owner_id !== user.id)
    throw notFound('Record not found');
  // A restricted record does not exist for people outside its groups.
  if (!canSee(user, rec)) throw notFound('Record not found');
  return rec;
}

function queryOf(req: FastifyRequest, user: AuthUser, module: string) {
  const q = req.query as Record<string, string>;
  const filters: Record<string, string> = {};
  for (const [k, v] of Object.entries(q)) if (k.startsWith('f.') && v !== '') filters[k.slice(2)] = v;
  return {
    search: q.search || q.q || undefined,
    status: q.status || undefined,
    owner: q.owner === 'me' ? user.id : q.owner || undefined,
    open: q.open === 'true' || q.open === '1',
    filters,
    sort: q.sort,
    order: q.order,
    limit: Number(q.limit) || undefined,
    offset: Number(q.offset) || undefined,
    restrictToUser: readScope(user, module) === 'own' ? user.id : undefined,
    viewer: user,
  };
}

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // keeps spreadsheet programs from running cell content as a formula
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function registerRecordRoutes(app: FastifyInstance): void {
  // The definitions, which the web app reads at every start: 100 kB that change when somebody with `admin.settings`
  // changes a register or the risk method, and with a new version. Nothing in them depends on who asks or on what
  // the request says, so they are sent the way `sendShared` describes. Keep it that way, or send them plainly again.
  app.get('/api/meta', async (req, reply) => {
    authed(req);
    return sendShared(req, reply, {
      version: config.version,
      modules: modules.map(({ compute: _c, ...m }) => m),
      areas: AREAS,
      permissions: permissionCatalogue,
      relations: RELATIONS,
      risk: riskMeta(),
    });
  });

  /** People and groups, for owner and approver pickers. */
  app.get('/api/directory', async (req) => {
    authed(req);
    return {
      users: all('SELECT id, name, email FROM users WHERE active = 1 ORDER BY name'),
      groups: all('SELECT id, name FROM groups ORDER BY name'),
    };
  });

  app.get('/api/records/:module', async (req) => {
    const { module } = req.params as { module: string };
    getModule(module);
    const user = authed(req);
    return listRecords(module, queryOf(req, user, module));
  });

  app.get('/api/records/:module/export.csv', async (req, reply) => {
    const { module } = req.params as { module: string };
    const mod = getModule(module);
    const user = authed(req);
    const { items } = listRecords(module, { ...queryOf(req, user, module), limit: 1000 });
    const head = ['ref', 'title', 'status', 'owner', ...mod.fields.map((f) => f.key), 'created_at', 'updated_at'];
    const rows = items.map((r) => [
      r.ref,
      r.title,
      r.status,
      r.owner?.name ?? '',
      ...mod.fields.map((f) => r.data[f.key]),
      r.created_at,
      r.updated_at,
    ]);
    reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="${module}.csv"`);
    return '﻿' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
  });

  app.post('/api/records/:module', async (req, reply) => {
    const { module } = req.params as { module: string };
    getModule(module);
    const user = need(req, `${module}.create`);
    const body = (req.body || {}) as any;
    // People who may only report (for example incidents) cannot set workflow fields themselves.
    const input = can(user, `${module}.update`) ? body : { title: body.title, data: body.data };
    reply.code(201);
    return createRecord(module, input, actorOf(req));
  });

  app.get('/api/records/:module/:id', async (req) => {
    const { module, id } = req.params as { module: string; id: string };
    const user = authed(req);
    const rec = readable(req, id, module);
    const links = linksOf(rec.id, user).filter((l) => can(user, `${l.record.module}.read`));
    return {
      ...rec,
      version: versionOf(rec.id),
      links,
      comments: commentsOf(rec.id),
      references: refsOf(rec.id),
      attachments: all(
        'SELECT a.id, a.filename, a.mime, a.size, a.created_at, u.name AS uploaded_by FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by WHERE a.record_id = ? ORDER BY a.created_at',
        rec.id,
      ),
      created_by_name: rec.created_by
        ? (one<any>('SELECT name FROM users WHERE id = ?', rec.created_by)?.name ?? null)
        : null,
      can: { update: can(user, `${rec.module}.update`), delete: can(user, `${rec.module}.delete`) },
      ...(rec.module === 'incidents' ? { deadlines: deadlinesOf(rec) } : {}),
    };
  });

  app.patch('/api/records/:module/:id', async (req) => {
    const { module, id } = req.params as { module: string; id: string };
    need(req, `${module}.update`);
    const body = (req.body || {}) as any;
    // An editor sends the version it started from. Other callers leave it out and are never refused for a conflict.
    const base = body.base_version === undefined || body.base_version === null ? undefined : Number(body.base_version);
    if (base !== undefined && !Number.isInteger(base)) throw badRequest('base_version must be a whole number');
    const rec = updateRecord(readable(req, id, module).id, body, actorOf(req), { baseVersion: base });
    return { ...rec, version: versionOf(rec.id) };
  });

  app.delete('/api/records/:module/:id', async (req) => {
    const { module, id } = req.params as { module: string; id: string };
    need(req, `${module}.delete`);
    deleteRecord(readable(req, id, module).id, actorOf(req));
    return { ok: true };
  });

  app.get('/api/records/:module/:id/activity', async (req) => {
    const { module, id } = req.params as { module: string; id: string };
    const rec = readable(req, id, module);
    return all<any>(
      'SELECT seq, ts, actor, action, summary, details FROM audit_log WHERE entity_id = ? ORDER BY seq DESC LIMIT 200',
      rec.id,
    ).map((a) => ({ ...a, details: parse(a.details, {}) }));
  });

  const seqOf = (req: FastifyRequest): number => {
    const seq = Number((req.params as { seq: string }).seq);
    if (!Number.isInteger(seq) || seq < 1) throw badRequest('seq must be the number of a history entry');
    return seq;
  };

  app.get('/api/records/:module/:id/versions/:seq', async (req): Promise<RecordVersion> => {
    const { module, id } = req.params as { module: string; id: string };
    return versionAt(readable(req, id, module), seqOf(req));
  });

  app.post('/api/records/:module/:id/versions/:seq/restore', async (req) => {
    const { module, id } = req.params as { module: string; id: string };
    need(req, `${module}.update`);
    const fields = ((req.body || {}) as { fields?: unknown }).fields;
    if (fields !== undefined && (!Array.isArray(fields) || fields.some((x) => typeof x !== 'string')))
      throw badRequest('fields must be a list of field keys');
    const rec = restoreVersion(readable(req, id, module), seqOf(req), fields as string[] | undefined, actorOf(req));
    return { ...rec, version: versionOf(rec.id) };
  });

  app.post('/api/records/:module/:id/comments', async (req, reply) => {
    const { module, id } = req.params as { module: string; id: string };
    const rec = readable(req, id, module);
    reply.code(201);
    return addComment(rec.id, (req.body as any)?.body, actorOf(req));
  });

  app.post('/api/links', async (req, reply) => {
    const user = authed(req);
    const body = (req.body || {}) as any;
    if (typeof body.a !== 'string' || typeof body.b !== 'string') throw badRequest('a and b are required');
    const a = getRecord(body.a),
      b = getRecord(body.b);
    if (!canSee(user, a) || !canSee(user, b)) throw notFound('Record not found');
    if (!can(user, `${a.module}.update`)) throw forbidden();
    if (!can(user, `${b.module}.read`)) throw forbidden();
    const l = linkRecords(a.id, b.id, body.relation || 'related', actorOf(req));
    reply.code(201);
    return { id: l.id, relation: l.relation, a: { id: a.id, ref: a.ref }, b: { id: b.id, ref: b.ref } };
  });

  // ----- notification centre -----

  app.get('/api/notifications', async (req): Promise<Notifications> => notificationsOf(authed(req).id));

  app.post('/api/notifications/read', async (req) => {
    const user = authed(req);
    const ids = ((req.body || {}) as { ids?: unknown }).ids;
    if (ids !== undefined && (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string')))
      throw badRequest('ids must be a list of notification ids');
    markRead(user.id, ids as string[] | undefined);
    return notificationsOf(user.id);
  });

  // ----- recycle bin -----
  // Whoever may delete in a register sees what was deleted there and may put it back. Deleting for good is for administrators.

  app.get('/api/recycle-bin', async (req): Promise<RecycleBin> => {
    const user = authed(req);
    return {
      ...listDeleted(
        modules.filter((m) => can(user, `${m.key}.delete`)).map((m) => m.key),
        user,
      ),
      can: { purge: can(user, 'admin.settings') },
    };
  });

  /** A deleted record as this person may handle it: same register rights and visibility as before it was deleted. */
  const inBin = (req: FastifyRequest): Rec => {
    const user = authed(req);
    const rec = getDeleted((req.params as { id: string }).id);
    if (!can(user, `${rec.module}.delete`) || !canSee(user, rec))
      throw notFound('This record is not in the recycle bin');
    return rec;
  };

  app.post('/api/recycle-bin/:id/restore', async (req) => restoreRecord(inBin(req).id, actorOf(req)));

  app.delete('/api/recycle-bin/:id', async (req) => {
    need(req, 'admin.settings');
    for (const file of purgeRecord(inBin(req).id, actorOf(req)))
      fs.rmSync(path.join(config.filesDir, file), { force: true });
    return { ok: true };
  });

  app.delete('/api/links/:id', async (req) => {
    const user = authed(req);
    const l = one<any>('SELECT * FROM links WHERE id = ?', (req.params as any).id);
    if (!l) throw notFound('Link not found');
    const a = getRecord(l.a_id),
      b = getRecord(l.b_id);
    if (!can(user, `${a.module}.update`) && !can(user, `${b.module}.update`)) throw forbidden();
    unlink(l.id, actorOf(req));
    return { ok: true };
  });

  app.post('/api/records/:module/:id/attachments', async (req, reply) => {
    const { module, id } = req.params as { module: string; id: string };
    const user = authed(req);
    const rec = readable(req, id, module);
    if (!can(user, `${module}.update`) && rec.created_by !== user.id) throw forbidden();
    const file = await req.file();
    if (!file) throw badRequest('No file was sent');
    const buf = await file.toBuffer();
    const attId = uuid();
    fs.writeFileSync(path.join(config.filesDir, attId), buf, { mode: 0o600 });
    const filename =
      path
        .basename(file.filename || 'file')
        .replace(/[^\w.\- ()äöüÄÖÜéèàç]/g, '_')
        .slice(0, 200) || 'file';
    run(
      'INSERT INTO attachments (id, record_id, filename, mime, size, sha256, uploaded_by, created_at) VALUES (?,?,?,?,?,?,?,?)',
      attId,
      rec.id,
      filename,
      file.mimetype || 'application/octet-stream',
      buf.length,
      sha256(buf),
      user.id,
      now(),
    );
    audit({
      actor: actorOf(req),
      action: 'attachment.added',
      entityType: rec.module,
      entityId: rec.id,
      summary: `${rec.ref} ${filename}`,
    });
    reply.code(201);
    return { id: attId, filename, size: buf.length };
  });

  app.get('/api/attachments/:id', async (req, reply) => {
    const a = one<any>('SELECT * FROM attachments WHERE id = ?', (req.params as any).id);
    if (!a) throw notFound();
    readable(req, a.record_id);
    const file = path.join(config.filesDir, a.id);
    if (!fs.existsSync(file)) throw notFound('The file is missing on disk');
    reply
      .header('content-type', 'application/octet-stream')
      .header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(a.filename)}`)
      .header('x-content-type-options', 'nosniff');
    return reply.send(fs.createReadStream(file));
  });

  app.delete('/api/attachments/:id', async (req) => {
    const user = authed(req);
    const a = one<any>('SELECT * FROM attachments WHERE id = ?', (req.params as any).id);
    if (!a) throw notFound();
    const rec = readable(req, a.record_id);
    if (!can(user, `${rec.module}.update`) && a.uploaded_by !== user.id) throw forbidden();
    if (one('SELECT 1 FROM document_versions WHERE attachment_id = ?', a.id))
      throw new HttpError(409, 'This file is the copy kept with a published version and cannot be deleted');
    run('DELETE FROM attachments WHERE id = ?', a.id);
    fs.rmSync(path.join(config.filesDir, a.id), { force: true });
    audit({
      actor: actorOf(req),
      action: 'attachment.deleted',
      entityType: rec.module,
      entityId: rec.id,
      summary: `${rec.ref} ${a.filename}`,
    });
    return { ok: true };
  });

  app.get('/api/search', async (req) => {
    const user = authed(req);
    const q = String((req.query as any).q || '').trim();
    if (q.length < 2) return [];
    const mods = modules.filter((m) => can(user, `${m.key}.read`)).map((m) => m.key);
    if (!mods.length) return [];
    const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%';
    const v = visibleSql(user, '');
    return all(
      `SELECT id, module, ref, title, status FROM records WHERE deleted_at IS NULL AND module IN (${mods.map(() => '?').join(',')})
       AND (title LIKE ? ESCAPE '\\' OR ref LIKE ? ESCAPE '\\') AND ${v.sql} ORDER BY updated_at DESC LIMIT 20`,
      ...mods,
      like,
      like,
      ...v.params,
    );
  });

  app.get('/api/dashboard', async (req) => {
    const user = authed(req);
    const today = new Date().toISOString().slice(0, 10);
    const soon = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    const visible = modules.filter((m) => can(user, `${m.key}.read`));
    const counts = visible.map((m) => {
      const rows = all<{ status: string; n: number }>(
        'SELECT status, COUNT(*) AS n FROM records WHERE module = ? AND deleted_at IS NULL GROUP BY status',
        m.key,
      );
      const byStatus = Object.fromEntries(rows.map((r) => [r.status, r.n]));
      const total = rows.reduce((s, r) => s + r.n, 0);
      const open = rows.filter((r) => !m.closedStatuses.includes(r.status)).reduce((s, r) => s + r.n, 0);
      return { module: m.key, total, open, byStatus };
    });
    const sees = (m: string) => visible.some((x) => x.key === m);
    const matrix = sees('risks')
      ? all<{ l: number; i: number; n: number }>(
          "SELECT json_extract(data,'$.likelihood') AS l, json_extract(data,'$.impact') AS i, COUNT(*) AS n FROM records WHERE module = 'risks' AND deleted_at IS NULL AND status != 'closed' AND l IS NOT NULL AND i IS NOT NULL GROUP BY l, i",
        )
      : [];
    const residual = sees('risks')
      ? all<{ l: number; i: number; n: number }>(
          "SELECT json_extract(data,'$.residual_likelihood') AS l, json_extract(data,'$.residual_impact') AS i, COUNT(*) AS n FROM records WHERE module = 'risks' AND deleted_at IS NULL AND status != 'closed' AND l IS NOT NULL AND i IS NOT NULL GROUP BY l, i",
        )
      : [];
    const incidentsBySeverity = sees('incidents')
      ? all(
          "SELECT json_extract(data,'$.severity') AS severity, COUNT(*) AS n FROM records WHERE module = 'incidents' AND deleted_at IS NULL AND status NOT IN ('resolved','closed') GROUP BY severity",
        )
      : [];
    const incidentsByMonth = sees('incidents')
      ? all(
          "SELECT substr(created_at, 1, 7) AS month, COUNT(*) AS n FROM records WHERE module = 'incidents' AND deleted_at IS NULL AND created_at >= date('now', '-11 months', 'start of month') GROUP BY month ORDER BY month",
        )
      : [];
    const due: any[] = [];
    const vis = visibleSql(user, '');
    for (const m of visible) {
      for (const f of m.fields.filter(
        (x) =>
          x.type === 'date' &&
          ['review_date', 'due_date', 'contract_end', 'valid_until', 'next_exercise'].includes(x.key),
      )) {
        const closed = m.closedStatuses.length
          ? `AND status NOT IN (${m.closedStatuses.map(() => '?').join(',')})`
          : '';
        due.push(
          ...all<any>(
            `SELECT id, module, ref, title, status, json_extract(data, '$.${f.key}') AS date FROM records
           WHERE module = ? AND deleted_at IS NULL ${closed} AND json_extract(data, '$.${f.key}') <= ? AND ${vis.sql} ORDER BY date LIMIT 20`,
            m.key,
            ...m.closedStatuses,
            soon,
            ...vis.params,
          ).map((r) => ({ ...r, field: f.key, overdue: r.date < today })),
        );
      }
    }
    due.sort((a, b) => a.date.localeCompare(b.date));
    const recent = can(user, 'audit.read')
      ? all(
          "SELECT seq, ts, actor, action, entity_type, entity_id, summary FROM audit_log WHERE action NOT LIKE 'auth.%' ORDER BY seq DESC LIMIT 12",
        )
      : [];
    return {
      counts,
      matrix,
      residual,
      incidentsBySeverity,
      incidentsByMonth,
      due: due.slice(0, 25),
      recent,
      appetite: sees('risks') ? appetiteSummary(user) : { appetite: 0, above: [], unaccepted: 0 },
      deadlines: sees('incidents') ? openDeadlines(user).slice(0, 20) : [],
      recovery: sees('bia') ? readinessSummary() : null,
    };
  });

  app.get('/api/my-work', async (req): Promise<MyWork> => {
    const user = authed(req);
    const placeholders = user.groups.map(() => '?').join(',') || "''";
    // Approvals of the people this person stands in for today are theirs to decide as well.
    const absent = standsInFor(user.id).map((p) => p.id);
    const approvals = all<PendingApproval>(
      `SELECT a.*, r.ref AS record_ref, r.title AS record_title, r.module AS record_module, CASE WHEN a.assignee_user_id IN (${absent.map(() => '?').join(',') || "''"}) THEN au.name END AS on_behalf_of
       FROM approvals a LEFT JOIN records r ON r.id = a.record_id LEFT JOIN users au ON au.id = a.assignee_user_id
       WHERE a.status = 'pending' AND (a.assignee_user_id IN (${[user.id, ...absent].map(() => '?').join(',')}) OR a.assignee_group_id IN (${placeholders})) ORDER BY a.created_at`,
      ...absent,
      user.id,
      ...absent,
      ...user.groups,
    );
    // Closed records are left out by the database, before the page size applies: an open task is never pushed out by closed records.
    const params: unknown[] = [user.id];
    const isOpen = modules
      .map((m) => {
        params.push(m.key, ...m.closedStatuses);
        return `(module = ?${m.closedStatuses.length ? ` AND status NOT IN (${m.closedStatuses.map(() => '?').join(',')})` : ''})`;
      })
      .join(' OR ');
    const from = `FROM records WHERE owner_id = ? AND deleted_at IS NULL AND (${isOpen})`;
    const cols = "id, module, ref, title, status, json_extract(data,'$.due_date') AS due_date, updated_at";
    const tasks = all<OwnedRecord>(
      `SELECT ${cols} ${from} AND module = 'tasks' ORDER BY due_date IS NULL, due_date, updated_at DESC LIMIT ${MY_WORK_PAGE}`,
      ...params,
    );
    const owned = all<OwnedRecord>(
      `SELECT ${cols} ${from} AND module != 'tasks' ORDER BY updated_at DESC LIMIT ${MY_WORK_PAGE}`,
      ...params,
    );
    const count = (rest: string) => one<{ n: number }>(`SELECT COUNT(*) AS n ${from} AND ${rest}`, ...params)!.n;
    // The totals say when a list is longer than what is shown.
    return {
      approvals,
      tasks,
      tasksTotal: count("module = 'tasks'"),
      owned,
      ownedTotal: count("module != 'tasks'"),
      acknowledgements: mine(user),
      ...myCampaigns(user),
      // Every date of the records this person owns that has passed or comes up in the next 30 days: due dates, reviews, contract ends, tests.
      due: dueItems(user.id, 30),
    };
  });
}
