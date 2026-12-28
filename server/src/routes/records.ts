import { addDays, addMonths, dayOf, startOfDay, today as currentDay } from '../day.js';
import type { FastifyRequest } from 'fastify';
import { Type, type Static } from 'typebox';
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
import {
  IdOf,
  IdParams,
  Ids,
  Loose,
  ModuleParams,
  Nullable,
  RecordParams,
  created,
  shape,
  type App,
} from '../schemas.js';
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
import type {
  ActivityEntry,
  Attachment,
  DashboardFigures,
  MyWork,
  Notifications,
  OwnedRecord,
  PendingApproval,
  RecordAdditions,
  RecordVersion,
  RecycleBin,
  SearchHit,
} from '../shared.js';
import type { AttachmentRow, AuditLogRow, LinkRow } from '../rows.js';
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

/**
 * Which records of a register to list. A list is asked for by pages, by links and by scripts, so what is not a clear
 * mistake is read the way it always was: an order other than `asc` is descending, a sort by something unknown is by
 * the last change, and a page size out of its range is brought into it. Only a page that is not said in whole numbers
 * is refused.
 */
const ListQuery = Type.Object(
  {
    search: Type.Optional(Type.String({ description: 'Text in the title, in the reference or in a field' })),
    q: Type.Optional(Type.String({ description: 'The same as `search`, which counts where both are given' })),
    status: Type.Optional(Type.String({ description: 'One status or several separated by commas' })),
    open: Type.Optional(Type.String({ description: '`true` or `1`: leave out closed records' })),
    owner: Type.Optional(Type.String({ description: 'User id, or `me`' })),
    sort: Type.Optional(
      Type.String({
        description:
          '`ref`, `title`, `status`, `owner`, `created_at`, `updated_at` or the key of a field. Anything else: `updated_at`',
      }),
    ),
    order: Type.Optional(Type.String({ description: '`asc` or `desc`. Anything but `asc` is `desc`' })),
    // `limit=` with nothing after it counts as left out, like every other parameter of a list. "Or nothing" says
    // that: where nothing is allowed, the check reads empty text in an address as nothing.
    limit: Type.Optional(
      Nullable(
        Type.Integer(),
        'How many records to answer with: 50 if left out or 0, 1000 at most. A number out of that range counts as the nearest in it',
      ),
    ),
    offset: Type.Optional(Nullable(Type.Integer(), 'How many records to skip')),
  },
  {
    // A filter is named after the field it is for, so its name cannot be listed. The title is what the API reference
    // shows in the place of a name.
    patternProperties: {
      '^f\\.': Type.String({
        title: 'f.<field>',
        description: 'Filter by a field value, for example `f.severity=high`. Empty: no filter',
      }),
    },
  },
);

function queryOf(q: Static<typeof ListQuery>, user: AuthUser, module: string) {
  const filters: Record<string, string> = {};
  for (const [k, v] of Object.entries(q))
    if (k.startsWith('f.') && typeof v === 'string' && v !== '') filters[k.slice(2)] = v;
  return {
    search: q.search || q.q || undefined,
    status: q.status || undefined,
    owner: q.owner === 'me' ? user.id : q.owner || undefined,
    open: q.open === 'true' || q.open === '1',
    filters,
    sort: q.sort,
    order: q.order,
    limit: q.limit || undefined,
    offset: q.offset || undefined,
    restrictToUser: readScope(user, module) === 'own' ? user.id : undefined,
    viewer: user,
  };
}

/**
 * What a record is made of, next to the fields of its register. The fields are defined while the server runs, also
 * for registers made in the interface, so `data` is an object that keeps whatever it holds, and `validateData` checks
 * it against the register. The API reference describes the fields of every register under `<module>_data`.
 * `createRecord` and `updateRecord` say in their own words what a schema cannot: which statuses a register has,
 * whether a user or a group exists.
 */
export const record = {
  title: Loose('Needed for a new record. At most 300 characters'),
  status: Loose('One of the statuses of the register. A new record without one gets the first'),
  owner_id: Loose('A user, by id. Null or empty: nobody'),
  restricted_to: Type.Optional(
    Type.Union([Type.Array(Type.String()), Type.Null(), Type.Literal(false)], {
      description:
        'Group ids. Only their members, the owner, the creator and administrators see the record. Null or false: everyone who may read the register',
    }),
  ),
  data: Type.Optional(
    Nullable(Type.Record(Type.String(), Type.Unknown()), 'The fields of the register: see the `<module>_data` schemas'),
  ),
};
const NewRecord = Type.Object(record);
const RecordChange = Type.Object({
  ...record,
  base_version: Type.Optional(
    Type.Union([Type.Number(), Type.String(), Type.Null()], {
      description:
        'The `version` of the record as it was read: a whole number, also as text. With it, a change of a field that somebody else has changed since is answered with 409. Left out or null: never refused for that',
    }),
  ),
});

const VersionParams = Type.Object({
  ...RecordParams.properties,
  seq: Type.Integer({ minimum: 1, description: 'Number of a history entry of the record' }),
});
const FieldsToRestore = Type.Object({
  fields: Type.Optional(
    Type.Array(Type.String(), { description: 'The keys of the fields to bring back. Left out: all' }),
  ),
});
const NewComment = Type.Object({
  // No upper bound: `addComment` keeps the first 20,000 characters, as it always did.
  body: Type.String({ minLength: 1, pattern: '\\S', description: 'The text. Its first 20,000 characters are kept' }),
});
const NewLink = Type.Object({
  a: Type.String({ description: 'Record id or reference. The caller needs the update permission of its register' }),
  b: Type.String({ description: 'Record id or reference' }),
  relation: Loose(`One of ${RELATIONS.join(', ')}. Left out, null or empty: related`),
});
const Read = Type.Object({ ids: Type.Optional(Ids('The notifications to mark. Left out: all of them')) });
const DeletedParams = Type.Object({ id: IdOf('The id of the deleted record') });
const SearchQuery = Type.Object({
  q: Type.Optional(
    Type.String({ description: 'Text in a title or a reference. With fewer than two characters the answer is empty' }),
  ),
});

/** What a route that answers with one record says for the API reference. */
const oneRecord = { 200: { description: 'Record', schema: shape('Record') } };
/** The routes that are neither under `/api/records` nor of another part: they are listed with the records. */
const tags = ['Records'];

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // keeps spreadsheet programs from running cell content as a formula
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function registerRecordRoutes(app: App): void {
  // The definitions, which the web app reads at every start: 100 kB that change when somebody with `admin.settings`
  // changes a register or the risk method, and with a new version. Nothing in them depends on who asks or on what
  // the request says, so they are sent the way `sendShared` describes. Keep it that way, or send them plainly again.
  const definitions = {
    tags,
    summary: 'Modules, fields, statuses and permissions',
    description:
      'The answer carries an `ETag`. Sent back as `If-None-Match`, it is answered with `304` and no body as long as nothing changed.',
    answers: { 200: { description: 'Metadata' }, 304: 'Nothing changed since the answer with this `ETag`' },
  };
  app.get('/api/meta', { schema: definitions }, async (req, reply) => {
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
  const directory = { summary: 'Active users and groups, for pickers' };
  app.get('/api/directory', { schema: directory }, async (req) => {
    authed(req);
    return {
      users: all('SELECT id, name, email FROM users WHERE active = 1 ORDER BY name'),
      groups: all('SELECT id, name FROM groups ORDER BY name'),
    };
  });

  const list = {
    summary: 'List records',
    params: ModuleParams,
    querystring: ListQuery,
    answers: {
      200: {
        description: 'Records',
        schema: {
          type: 'object',
          properties: { total: { type: 'integer' }, items: { type: 'array', items: shape('Record') } },
        },
      },
    },
  };
  app.get('/api/records/:module', { schema: list }, async (req) => {
    const { module } = req.params;
    getModule(module);
    const user = authed(req);
    return listRecords(module, queryOf(req.query, user, module));
  });

  const exportList = {
    summary: 'Export records as CSV',
    description: 'The records the list would answer with, up to 1000 of them, whatever `limit` says.',
    params: ModuleParams,
    querystring: ListQuery,
    produces: ['text/csv'],
  };
  app.get('/api/records/:module/export.csv', { schema: exportList }, async (req, reply) => {
    const { module } = req.params;
    const mod = getModule(module);
    const user = authed(req);
    const { items } = listRecords(module, { ...queryOf(req.query, user, module), limit: 1000 });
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

  const add = {
    summary: 'Create a record',
    params: ModuleParams,
    body: NewRecord,
    answers: { 201: { description: 'Created', schema: shape('Record') } },
  };
  app.post('/api/records/:module', { schema: add }, async (req, reply) => {
    const { module } = req.params;
    getModule(module);
    const user = need(req, `${module}.create`);
    const body = req.body;
    // People who may only report (for example incidents) cannot set workflow fields themselves.
    const input = can(user, `${module}.update`) ? body : { title: body.title, data: body.data };
    reply.code(201);
    return createRecord(module, input, actorOf(req));
  });

  const read = {
    summary: 'Get a record with links, comments and attachments',
    params: RecordParams,
    answers: oneRecord,
  };
  app.get('/api/records/:module/:id', { schema: read }, async (req): Promise<Rec & RecordAdditions> => {
    const { module, id } = req.params;
    const user = authed(req);
    const rec = readable(req, id, module);
    const links = linksOf(rec.id, user).filter((l) => can(user, `${l.record.module}.read`));
    return {
      ...rec,
      version: versionOf(rec.id),
      links,
      comments: commentsOf(rec.id),
      references: refsOf(rec.id),
      attachments: all<Attachment>(
        'SELECT a.id, a.filename, a.mime, a.size, a.created_at, u.name AS uploaded_by FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by WHERE a.record_id = ? ORDER BY a.created_at',
        rec.id,
      ),
      created_by_name: rec.created_by
        ? (one<{ name: string }>('SELECT name FROM users WHERE id = ?', rec.created_by)?.name ?? null)
        : null,
      can: { update: can(user, `${rec.module}.update`), delete: can(user, `${rec.module}.delete`) },
      ...(rec.module === 'incidents' ? { deadlines: deadlinesOf(rec) } : {}),
    };
  });

  const change = {
    summary: 'Update a record',
    description:
      'Only the given properties and data fields change. With `base_version` (the `version` of the record as read), the answer is 409 when somebody else has changed one of the same fields since; its details name those fields, who changed them and to what. Without it the change is never refused for that.',
    params: RecordParams,
    body: RecordChange,
    answers: oneRecord,
  };
  app.patch('/api/records/:module/:id', { schema: change }, async (req) => {
    const { module, id } = req.params;
    need(req, `${module}.update`);
    const body = req.body;
    // An editor sends the version it started from. Other callers leave it out and are never refused for a conflict.
    const base = body.base_version === undefined || body.base_version === null ? undefined : Number(body.base_version);
    if (base !== undefined && !Number.isInteger(base)) throw badRequest('base_version must be a whole number');
    const rec = updateRecord(readable(req, id, module).id, body, actorOf(req), { baseVersion: base });
    return { ...rec, version: versionOf(rec.id) };
  });

  const remove = {
    summary: 'Delete a record',
    description: 'The record goes to the recycle bin, from where it can be put back.',
    params: RecordParams,
    answers: { 200: 'Deleted' },
  };
  app.delete('/api/records/:module/:id', { schema: remove }, async (req) => {
    const { module, id } = req.params;
    need(req, `${module}.delete`);
    deleteRecord(readable(req, id, module).id, actorOf(req));
    return { ok: true };
  });

  const history = {
    summary: 'Change history of a record',
    params: RecordParams,
    answers: { 200: { description: 'History', schema: { type: 'array', items: { type: 'object' } } } },
  };
  app.get('/api/records/:module/:id/activity', { schema: history }, async (req): Promise<ActivityEntry[]> => {
    const { module, id } = req.params;
    const rec = readable(req, id, module);
    return all<Pick<AuditLogRow, 'seq' | 'ts' | 'actor' | 'action' | 'summary' | 'details'>>(
      'SELECT seq, ts, actor, action, summary, details FROM audit_log WHERE entity_id = ? ORDER BY seq DESC LIMIT 200',
      rec.id,
    ).map((a) => ({ ...a, details: parse<ActivityEntry['details']>(a.details, {}) }));
  });

  const earlier = {
    summary: 'The record as it was after a history entry, as the fields that differ from today',
    params: VersionParams,
    answers: { 200: { description: 'Version' } },
  };
  app.get('/api/records/:module/:id/versions/:seq', { schema: earlier }, async (req): Promise<RecordVersion> => {
    const { module, id, seq } = req.params;
    return versionAt(readable(req, id, module), seq);
  });

  const bringBack = {
    summary: 'Bring fields back to their values of an earlier version',
    description: 'With `fields` only those, without all that can be restored. The change is logged like any other.',
    params: VersionParams,
    body: FieldsToRestore,
    answers: oneRecord,
  };
  app.post('/api/records/:module/:id/versions/:seq/restore', { schema: bringBack }, async (req) => {
    const { module, id, seq } = req.params;
    need(req, `${module}.update`);
    const rec = restoreVersion(readable(req, id, module), seq, req.body.fields, actorOf(req));
    return { ...rec, version: versionOf(rec.id) };
  });

  const comment = { summary: 'Add a comment', params: RecordParams, body: NewComment, answers: created() };
  app.post('/api/records/:module/:id/comments', { schema: comment }, async (req, reply) => {
    const { module, id } = req.params;
    const rec = readable(req, id, module);
    reply.code(201);
    return addComment(rec.id, req.body.body, actorOf(req));
  });

  const link = { tags: ['Links'], summary: 'Link two records', body: NewLink, answers: created() };
  app.post('/api/links', { schema: link }, async (req, reply) => {
    const user = authed(req);
    const body = req.body;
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

  const feed = {
    tags,
    summary: 'The latest notifications of the current user and the number of unread ones',
    answers: { 200: { description: 'Notifications' } },
  };
  app.get('/api/notifications', { schema: feed }, async (req): Promise<Notifications> =>
    notificationsOf(authed(req).id),
  );

  const markAsRead = {
    tags,
    summary: 'Mark notifications as read',
    description: 'With `ids` only those, without all of them.',
    body: Read,
    answers: { 200: { description: 'Notifications' } },
  };
  app.post('/api/notifications/read', { schema: markAsRead }, async (req) => {
    const user = authed(req);
    markRead(user.id, req.body.ids);
    return notificationsOf(user.id);
  });

  // ----- recycle bin -----
  // Whoever may delete in a register sees what was deleted there and may put it back. Deleting for good is for administrators.

  const bin = {
    tags,
    summary: 'Deleted records of the registers the caller may delete in',
    answers: {
      200: {
        description: 'Deleted records',
        schema: {
          type: 'object',
          properties: {
            total: { type: 'integer' },
            items: { type: 'array', items: { type: 'object' } },
            can: { type: 'object', properties: { purge: { type: 'boolean' } } },
          },
        },
      },
    },
  };
  app.get('/api/recycle-bin', { schema: bin }, async (req): Promise<RecycleBin> => {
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
  const inBin = (req: FastifyRequest, id: string): Rec => {
    const user = authed(req);
    const rec = getDeleted(id);
    if (!can(user, `${rec.module}.delete`) || !canSee(user, rec))
      throw notFound('This record is not in the recycle bin');
    return rec;
  };

  const putBack = {
    tags,
    summary: 'Put a deleted record back',
    description:
      'The record returns with its fields, links, comments, attachments and history. Needs the delete permission of its register.',
    params: DeletedParams,
    answers: oneRecord,
  };
  app.post('/api/recycle-bin/:id/restore', { schema: putBack }, async (req) =>
    restoreRecord(inBin(req, req.params.id).id, actorOf(req)),
  );

  const purge = {
    tags,
    summary: 'Delete a record for good',
    description:
      'Removes a deleted record with its links, comments and attachments. This cannot be undone. Needs admin.settings.',
    params: DeletedParams,
    answers: { 200: 'Deleted' },
  };
  app.delete('/api/recycle-bin/:id', { schema: purge }, async (req) => {
    need(req, 'admin.settings');
    for (const file of purgeRecord(inBin(req, req.params.id).id, actorOf(req)))
      fs.rmSync(path.join(config.filesDir, file), { force: true });
    return { ok: true };
  });

  const unlinkTwo = { tags: ['Links'], summary: 'Remove a link', params: IdParams, answers: { 200: 'Deleted' } };
  app.delete('/api/links/:id', { schema: unlinkTwo }, async (req) => {
    const user = authed(req);
    const l = one<LinkRow>('SELECT * FROM links WHERE id = ?', req.params.id);
    if (!l) throw notFound('Link not found');
    const a = getRecord(l.a_id),
      b = getRecord(l.b_id);
    if (!can(user, `${a.module}.update`) && !can(user, `${b.module}.update`)) throw forbidden();
    unlink(l.id, actorOf(req));
    return { ok: true };
  });

  const upload = {
    summary: 'Upload an attachment',
    params: RecordParams,
    consumes: ['multipart/form-data'],
    answers: created(),
  };
  app.post('/api/records/:module/:id/attachments', { schema: upload }, async (req, reply) => {
    const { module, id } = req.params;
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

  const download = { tags, summary: 'Download an attachment', params: IdParams, answers: { 200: 'File' } };
  app.get('/api/attachments/:id', { schema: download }, async (req, reply) => {
    const a = one<AttachmentRow>('SELECT * FROM attachments WHERE id = ?', req.params.id);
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

  const discard = { tags, summary: 'Delete an attachment', params: IdParams, answers: { 200: 'Deleted' } };
  app.delete('/api/attachments/:id', { schema: discard }, async (req) => {
    const user = authed(req);
    const a = one<AttachmentRow>('SELECT * FROM attachments WHERE id = ?', req.params.id);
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

  const search = {
    tags,
    summary: 'Search across all registers',
    querystring: SearchQuery,
    answers: { 200: { description: 'Matches', schema: { type: 'array', items: { type: 'object' } } } },
  };
  app.get('/api/search', { schema: search }, async (req) => {
    const user = authed(req);
    const q = (req.query.q || '').trim();
    if (q.length < 2) return [];
    const mods = modules.filter((m) => can(user, `${m.key}.read`)).map((m) => m.key);
    if (!mods.length) return [];
    const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%';
    const v = visibleSql(user, '');
    return all<SearchHit>(
      `SELECT id, module, ref, title, status FROM records WHERE deleted_at IS NULL AND module IN (${mods.map(() => '?').join(',')})
       AND (title LIKE ? ESCAPE '\\' OR ref LIKE ? ESCAPE '\\') AND ${v.sql} ORDER BY updated_at DESC LIMIT 20`,
      [...mods, like, like, ...v.params],
    );
  });

  /** How many records were made in each month, for the months that have some. */
  const perMonth = (records: { created_at: string }[]): DashboardFigures['incidentsByMonth'] => {
    const months = new Map<string, number>();
    for (const r of records) {
      const month = dayOf(r.created_at).slice(0, 7);
      months.set(month, (months.get(month) ?? 0) + 1);
    }
    return [...months].map(([month, n]) => ({ month, n }));
  };

  const figures = { tags, summary: 'Figures for the dashboard', answers: { 200: { description: 'Dashboard' } } };
  app.get('/api/dashboard', { schema: figures }, async (req): Promise<DashboardFigures> => {
    const user = authed(req);
    const today = currentDay();
    const soon = addDays(today, 30);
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
      ? all<DashboardFigures['incidentsBySeverity'][number]>(
          "SELECT json_extract(data,'$.severity') AS severity, COUNT(*) AS n FROM records WHERE module = 'incidents' AND deleted_at IS NULL AND status NOT IN ('resolved','closed') GROUP BY severity",
        )
      : [];
    const incidentsByMonth = sees('incidents')
      ? perMonth(
          all<{ created_at: string }>(
            "SELECT created_at FROM records WHERE module = 'incidents' AND deleted_at IS NULL AND created_at >= ? ORDER BY created_at",
            startOfDay(`${addMonths(today, -11).slice(0, 7)}-01`),
          ),
        )
      : [];
    type Due = { id: string; module: string; ref: string; title: string; status: string; date: string };
    const due: (Due & { field: string; overdue: boolean })[] = [];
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
          ...all<Due>(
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
      ? all<DashboardFigures['recent'][number]>(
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

  const work = {
    tags,
    summary: 'Tasks, owned records and approvals of the current user',
    answers: { 200: { description: 'Work' } },
  };
  app.get('/api/my-work', { schema: work }, async (req): Promise<MyWork> => {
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
