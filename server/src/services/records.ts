import { all, one, run, tx, parse } from '../db.js';
import { now, uuid } from '../crypto.js';
import { moduleMap, validateData, ValidationError, type ModuleDef } from '../modules.js';
import { HttpError, badRequest, can, notFound, type Actor } from '../http.js';
import { audit } from './audit.js';
import { emit } from './events.js';
import { notify } from './inbox.js';
import type { LinkRow, RecordRow } from '../rows.js';
import type { DeletedRecord, EditConflict, RecordVersion } from '../shared.js';

export type { RecordRow } from '../rows.js';
/** The fields of a record. Which ones there are is the business of its register, so here they are of no known type. */
export type RecData = Record<string, unknown>;
/**
 * A record with its fields unpacked. A caller that reads some of the fields names them with their types, as in
 * `getRecord<{ valid_until?: string }>(id)`. Like the type of a row in `one<T>()`, that is what the caller expects of
 * the register, not something that is checked when the record is read. Every other field stays of no known type.
 */
export type Rec<D = unknown> = Omit<RecordRow, 'data' | 'deleted_at' | 'restricted_to'> & {
  data: RecData & D;
  owner: { id: string; name: string } | null;
  /** Ids of the groups that may see the record besides its owner and creator. Null: everyone who may read the register. */
  restricted_to: string[] | null;
};
/** `bulk` marks a change that is one of many (import, bulk edit, sync), so nobody gets a mail per record. */
/** `baseVersion` is the version of the record the caller started editing from. With it, changes somebody else made to the same fields since are a conflict. */
/** `decided`: the change comes from an approval action, which may set a guarded status (see `ModuleDef.guard`). */
export type Opts = { depth?: number; bulk?: boolean; baseVersion?: number; decided?: boolean };

const guardedStatus = (mod: { guard?: { statuses: string[] } }, status: string) =>
  !!mod.guard?.statuses.includes(status);

/** Counts up with every logged change of a record. An editor remembers it to notice what happened in the meantime. */
export const versionOf = (recordId: string): number =>
  one<{ v: number }>('SELECT COALESCE(MAX(seq), 0) AS v FROM audit_log WHERE entity_id = ?', recordId)!.v;

/**
 * Two people edit the same record: the second one to save must not silently undo the first. Changes to different
 * fields simply add up, since an update only touches the fields it names. Only a field both of them changed is a conflict.
 */
function checkConflict(recordId: string, changes: Record<string, [unknown, unknown]>, baseVersion: number): void {
  const theirs = new Map<string, { by: string; at: string; theirs: unknown }>();
  for (const a of all<{ ts: string; actor: string; details: string }>(
    "SELECT ts, actor, details FROM audit_log WHERE entity_id = ? AND action = 'record.updated' AND seq > ? ORDER BY seq",
    recordId,
    baseVersion,
  )) {
    for (const [key, pair] of Object.entries(
      parse<{ changes?: Record<string, [unknown, unknown]> }>(a.details, {}).changes ?? {},
    ))
      theirs.set(key, { by: a.actor, at: a.ts, theirs: pair?.[1] ?? null });
  }
  const fields = Object.keys(changes)
    .filter((k) => theirs.has(k))
    .map((key) => ({ key, ...theirs.get(key)! }));
  if (fields.length)
    throw new HttpError(409, 'Somebody else changed this record in the meantime', {
      conflict: true,
      version: versionOf(recordId),
      fields,
    } satisfies EditConflict);
}

/** Who is looking. Used to leave out records that are restricted to other people. */
export type Viewer = { id: string; groups: string[]; permissions: string[] };
const seesAll = (v: Viewer) => v.permissions.includes('*');

/** A restricted record is seen by its owner, its creator, the members of its groups and administrators. */
export function canSee(v: Viewer, rec: Pick<Rec, 'restricted_to' | 'owner_id' | 'created_by'>): boolean {
  if (!rec.restricted_to || seesAll(v)) return true;
  return rec.owner_id === v.id || rec.created_by === v.id || rec.restricted_to.some((g) => v.groups.includes(g));
}

/** The same rule as a condition for queries over the records table (alias `r` unless given). */
export function visibleSql(v: Viewer, alias = 'r'): { sql: string; params: unknown[] } {
  if (seesAll(v)) return { sql: '1 = 1', params: [] };
  const a = alias ? `${alias}.` : '';
  const groups = v.groups.length
    ? ` OR EXISTS (SELECT 1 FROM json_each(${a}restricted_to) j WHERE j.value IN (${v.groups.map(() => '?').join(',')}))`
    : '';
  return {
    sql: `(${a}restricted_to IS NULL OR ${a}owner_id = ? OR ${a}created_by = ?${groups})`,
    params: [v.id, v.id, ...v.groups],
  };
}

/**
 * Whether this person may read a record, given its id or reference. Deleted records count as they were, and one that
 * was removed for good is nothing to hide. For lists that name records of other registers.
 */
export function mayRead(v: Viewer, idOrRef: string): boolean {
  const r = one<RecordRow>('SELECT * FROM records WHERE id = ? OR ref = ?', idOrRef, idOrRef);
  if (!r) return true;
  const rec = hydrate(r);
  const own = rec.created_by === v.id || rec.owner_id === v.id;
  return (can(v, `${rec.module}.read`) || (own && can(v, `${rec.module}.create`))) && canSee(v, rec);
}

export function getModule(key: string): ModuleDef {
  const m = moduleMap.get(key);
  if (!m) throw notFound(`Unknown module "${key}"`);
  return m;
}

function hydrate(r: RecordRow & { owner_name?: string | null }): Rec {
  const { data, deleted_at: _d, owner_name, restricted_to, ...rest } = r;
  return {
    ...rest,
    restricted_to: restricted_to ? parse<string[]>(restricted_to, []) : null,
    data: parse(data, {}),
    owner: r.owner_id ? { id: r.owner_id, name: owner_name ?? '' } : null,
  };
}

const SELECT = 'SELECT r.*, u.name AS owner_name FROM records r LEFT JOIN users u ON u.id = r.owner_id';

export function findRecord<D = unknown>(idOrRef: string): Rec<D> | null {
  const r = one<RecordRow>(
    `${SELECT} WHERE (r.id = ? OR r.ref = ?) AND r.deleted_at IS NULL`,
    idOrRef,
    idOrRef.toUpperCase(),
  );
  return r ? (hydrate(r) as Rec<D>) : null;
}

export function getRecord<D = unknown>(idOrRef: string, module?: string): Rec<D> {
  const r = findRecord<D>(idOrRef);
  if (!r || (module && r.module !== module)) throw notFound('Record not found');
  return r;
}

function nextRef(mod: ModuleDef): string {
  run(
    'INSERT INTO counters (module, value) VALUES (?, 1) ON CONFLICT(module) DO UPDATE SET value = value + 1',
    mod.key,
  );
  const n = one<{ value: number }>('SELECT value FROM counters WHERE module = ?', mod.key)!.value;
  return `${mod.prefix}-${String(n).padStart(4, '0')}`;
}

function checkOwner(ownerId: unknown): string | null {
  if (ownerId === null || ownerId === undefined || ownerId === '') return null;
  if (typeof ownerId !== 'string' || !one('SELECT 1 FROM users WHERE id = ?', ownerId))
    throw badRequest('owner_id: unknown user');
  return ownerId;
}

function wrapValidation<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ValidationError) throw badRequest('Validation failed', e.issues);
    throw e;
  }
}

export type RecordInput = {
  title?: unknown;
  status?: unknown;
  owner_id?: unknown;
  data?: unknown;
  restricted_to?: unknown;
  base_version?: unknown;
};

/** Null opens the record to everyone who may read the register. A list of group ids restricts it; an empty list leaves owner and creator. */
function checkRestriction(v: unknown): string[] | null {
  if (v === null || v === undefined || v === false) return null;
  if (!Array.isArray(v) || v.some((g) => typeof g !== 'string'))
    throw badRequest('restricted_to must be null or a list of group ids');
  const ids = [...new Set(v as string[])];
  if (ids.length > 50) throw badRequest('restricted_to: at most 50 groups');
  for (const g of ids)
    if (!one('SELECT 1 FROM groups WHERE id = ?', g)) throw badRequest('restricted_to: unknown group');
  return ids;
}

/**
 * A group that is deleted leaves the records restricted to it. They stay restricted, to the groups that remain and to
 * owner and creator. Left in, the unknown id would make every later save of the restriction fail.
 */
export function forgetGroup(groupId: string): void {
  run(
    `UPDATE records SET restricted_to = (SELECT json_group_array(j.value) FROM json_each(records.restricted_to) j WHERE j.value <> ?)
       WHERE restricted_to IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(records.restricted_to) j WHERE j.value = ?)`,
    groupId,
    groupId,
  );
}

/** The fields of a record come as an object. Text or a list is a mistake of the caller and is said so. */
function dataOf(v: unknown): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw badRequest('data must be an object');
  return v as Record<string, unknown>;
}

export function createRecord(moduleKey: string, input: RecordInput, actor: Actor, opts: Opts = {}): Rec {
  const mod = getModule(moduleKey);
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) throw badRequest('title is required');
  if (title.length > 300) throw badRequest('title is too long');
  const status =
    input.status === undefined || input.status === null || input.status === '' ? mod.statuses[0].value : input.status;
  if (!mod.statuses.some((s) => s.value === status))
    throw badRequest(`status must be one of ${mod.statuses.map((s) => s.value).join(', ')}`);
  if (guardedStatus(mod, status as string) && !opts.decided)
    throw badRequest(`The status ${status} is set by the approval, not by editing`);
  const data = wrapValidation(() => validateData(mod, dataOf(input.data ?? {})));
  const owner = checkOwner(input.owner_id);
  const restricted = checkRestriction(input.restricted_to);
  const id = uuid();
  const ts = now();
  tx(() => {
    const ref = nextRef(mod);
    run(
      'INSERT INTO records (id, module, ref, title, status, owner_id, data, created_by, created_at, updated_at, restricted_to) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      id,
      mod.key,
      ref,
      title,
      status as string,
      owner,
      JSON.stringify(data),
      actor.id,
      ts,
      ts,
      restricted ? JSON.stringify(restricted) : null,
    );
    audit({ actor, action: 'record.created', entityType: mod.key, entityId: id, summary: `${ref} ${title}` });
  });
  const record = getRecord(id);
  emit({ type: 'record.created', record, actorId: actor.id, depth: opts.depth ?? 0, bulk: opts.bulk });
  return record;
}

const short = (v: unknown) => (typeof v === 'string' && v.length > 200 ? v.slice(0, 200) + '…' : (v ?? null));

export function updateRecord(id: string, input: RecordInput, actor: Actor, opts: Opts = {}): Rec {
  const before = getRecord(id);
  const mod = getModule(before.module);
  const changes: Record<string, [unknown, unknown]> = {};
  const full: Record<string, unknown> = {};
  let title = before.title,
    status = before.status,
    owner = before.owner_id,
    data = before.data;
  if (input.title !== undefined) {
    if (typeof input.title !== 'string' || !input.title.trim()) throw badRequest('title is required');
    title = input.title.trim().slice(0, 300);
    if (title !== before.title) changes.title = [before.title, title];
  }
  if (input.status !== undefined) {
    if (!mod.statuses.some((s) => s.value === input.status))
      throw badRequest(`status must be one of ${mod.statuses.map((s) => s.value).join(', ')}`);
    status = input.status as string;
    if (status !== before.status) changes.status = [before.status, status];
    if (status !== before.status && guardedStatus(mod, status) && !opts.decided)
      throw badRequest(`The status ${status} is set by the approval, not by editing`);
  }
  if (input.owner_id !== undefined) {
    owner = checkOwner(input.owner_id);
    if (owner !== before.owner_id) changes.owner_id = [before.owner_id, owner];
  }
  if (input.data !== undefined) {
    const given = dataOf(input.data);
    data = wrapValidation(() => validateData(mod, given, before.data));
    for (const f of mod.fields) {
      const a = before.data[f.key] ?? null,
        b = data[f.key] ?? null;
      if (a !== b) {
        changes[f.key] = [short(a), short(b)];
        // The history shows the short form. An earlier version can only be brought back from the full text.
        if (short(a) !== a) full[f.key] = a;
      }
    }
  }
  let restricted = before.restricted_to;
  if (input.restricted_to !== undefined) {
    restricted = checkRestriction(input.restricted_to);
    if (JSON.stringify(restricted) !== JSON.stringify(before.restricted_to))
      changes.restricted_to = [before.restricted_to, restricted];
  }
  if (!Object.keys(changes).length) return before;
  // What was approved is no longer what the record says: it goes back for a new decision.
  const g = mod.guard;
  if (
    g?.resetTo &&
    !opts.decided &&
    g.resetFrom?.includes(before.status) &&
    status === before.status &&
    g.resetFields?.some((k) => k in changes)
  ) {
    status = g.resetTo;
    changes.status = [before.status, status];
  }
  // A controlled document changes its content only as a draft. What was approved stays as it was until a revision.
  const c = mod.controlled;
  // Its status moves only through the document actions, which cancel open reviews, seal decisions and keep versions.
  if (c && !opts.decided && status !== before.status)
    throw new HttpError(
      409,
      'The status of a controlled document changes through its document actions: submit, withdraw, approve, revise or retire.',
    );
  if (c && !opts.decided && status !== 'draft') {
    const touched = c.contentFields.filter((k) => k in changes);
    if (touched.length)
      throw new HttpError(409, `${touched.join(', ')} can only be changed in a draft. Start a revision first.`);
  }
  if (opts.baseVersion !== undefined) checkConflict(before.id, changes, opts.baseVersion);
  tx(() => {
    run(
      'UPDATE records SET title = ?, status = ?, owner_id = ?, data = ?, restricted_to = ?, updated_at = ? WHERE id = ?',
      title,
      status,
      owner,
      JSON.stringify(data),
      restricted ? JSON.stringify(restricted) : null,
      now(),
      before.id,
    );
    audit({
      actor,
      action: 'record.updated',
      entityType: mod.key,
      entityId: before.id,
      summary: `${before.ref} ${title}`,
      details: Object.keys(full).length ? { changes, full } : { changes },
    });
    // Tasks a workflow made for this record carry its name: they follow its restriction.
    if (changes.restricted_to) {
      run(
        `UPDATE records SET restricted_to = ? WHERE module = 'tasks' AND created_by IS NULL AND deleted_at IS NULL AND id IN (
             SELECT CASE WHEN a_id = ? THEN b_id ELSE a_id END FROM links WHERE (a_id = ? OR b_id = ?) AND relation = 'related')`,
        restricted ? JSON.stringify(restricted) : null,
        before.id,
        before.id,
        before.id,
      );
    }
  });
  const record = getRecord(before.id);
  emit({
    type: 'record.updated',
    record,
    previous: before,
    changes,
    actorId: actor.id,
    depth: opts.depth ?? 0,
    bulk: opts.bulk,
  });
  return record;
}

export function deleteRecord(id: string, actor: Actor): void {
  const rec = getRecord(id);
  tx(() => {
    run('UPDATE records SET deleted_at = ? WHERE id = ?', now(), rec.id);
    audit({
      actor,
      action: 'record.deleted',
      entityType: rec.module,
      entityId: rec.id,
      summary: `${rec.ref} ${rec.title}`,
    });
  });
  emit({ type: 'record.deleted', record: rec, actorId: actor.id, depth: 0 });
}

// ----- earlier versions -----
// The history knows every change with the value before it. Undoing the changes after a point gives the record of that time.

const shortened = (v: unknown) => typeof v === 'string' && v.length > 200 && v.endsWith('…');

/** The record as it was right after the history entry `seq`, as the fields that differ from today. */
export function versionAt(rec: Rec, seq: number): RecordVersion {
  const entry = one<{ seq: number; ts: string; actor: string }>(
    'SELECT seq, ts, actor FROM audit_log WHERE entity_id = ? AND seq = ?',
    rec.id,
    seq,
  );
  if (!entry) throw notFound('This entry is not part of the history of the record');
  const mod = getModule(rec.module);
  const then = new Map<string, unknown>();
  const unknown = new Set<string>();
  // Newest first: the last value written for a field is the oldest one, the value right after `seq`.
  for (const a of all<{ details: string }>(
    "SELECT details FROM audit_log WHERE entity_id = ? AND action = 'record.updated' AND seq > ? ORDER BY seq DESC",
    rec.id,
    seq,
  )) {
    const d = parse<{ changes?: Record<string, [unknown, unknown]>; full?: Record<string, unknown> }>(a.details, {});
    for (const [key, pair] of Object.entries(d.changes ?? {})) {
      const before = d.full && key in d.full ? d.full[key] : (pair?.[0] ?? null);
      then.set(key, before);
      // Before 0.16 long texts were only logged in their short form.
      if (shortened(before)) unknown.add(key);
      else unknown.delete(key);
    }
  }
  const now = (key: string): unknown =>
    key === 'title'
      ? rec.title
      : key === 'status'
        ? rec.status
        : key === 'owner_id'
          ? rec.owner_id
          : key === 'restricted_to'
            ? rec.restricted_to
            : (rec.data[key] ?? null);
  const settable = (key: string) =>
    key === 'title' || key === 'status' || key === 'owner_id' || mod.fields.some((f) => f.key === key && !f.computed);
  const fields = [...then]
    .filter(([key, v]) => JSON.stringify(v ?? null) !== JSON.stringify(now(key) ?? null))
    .map(([key, v]) => ({
      key,
      then: v ?? null,
      now: now(key) ?? null,
      restorable: settable(key) && !unknown.has(key),
    }));
  return { ...entry, fields };
}

/**
 * Brings the given fields (or all that can be) back to their values of an earlier version. It is an ordinary change:
 * validated, logged, and nothing of the history in between is lost.
 */
export function restoreVersion(rec: Rec, seq: number, keys: string[] | undefined, actor: Actor): Rec {
  const version = versionAt(rec, seq);
  const chosen = version.fields.filter((f) => f.restorable && (!keys || keys.includes(f.key)));
  if (!chosen.length) throw badRequest('Nothing of this version can be restored');
  const input: RecordInput = {};
  const data: Record<string, unknown> = {};
  for (const f of chosen) {
    if (f.key === 'title' || f.key === 'status' || f.key === 'owner_id') input[f.key] = f.then;
    else data[f.key] = f.then;
  }
  if (Object.keys(data).length) input.data = data;
  const out = updateRecord(rec.id, input, actor);
  audit({
    actor,
    action: 'record.version_restored',
    entityType: rec.module,
    entityId: rec.id,
    summary: `${rec.ref} ${version.ts.slice(0, 10)}`,
    details: { from: seq, fields: chosen.map((f) => f.key) },
  });
  return out;
}

// ----- recycle bin -----
// Deleting a record only marks it. Until somebody deletes it for good it can be put back with everything that hangs on it.

/** Deleted records of the given registers that this person could see before, the latest deletion first. */
export function listDeleted(
  moduleKeys: string[],
  viewer: Viewer,
  limit = 500,
): { items: DeletedRecord[]; total: number } {
  if (!moduleKeys.length) return { items: [], total: 0 };
  const v = visibleSql(viewer);
  const where = `r.deleted_at IS NOT NULL AND r.module IN (${moduleKeys.map(() => '?').join(',')}) AND ${v.sql}`;
  const params = [...moduleKeys, ...v.params];
  const items = all<DeletedRecord>(
    `SELECT r.id, r.module, r.ref, r.title, r.status, u.name AS owner, r.deleted_at,
       (SELECT a.actor FROM audit_log a WHERE a.entity_id = r.id AND a.action = 'record.deleted' ORDER BY a.seq DESC LIMIT 1) AS deleted_by
     FROM records r LEFT JOIN users u ON u.id = r.owner_id WHERE ${where} ORDER BY r.deleted_at DESC LIMIT ?`,
    ...params,
    limit,
  );
  return { items, total: one<{ n: number }>(`SELECT COUNT(*) AS n FROM records r WHERE ${where}`, ...params)!.n };
}

/** A deleted record, or "not found" also when it exists but is not in the bin. */
export function getDeleted(idOrRef: string): Rec {
  const id = idOrRef;
  const r = one<RecordRow>(
    `${SELECT} WHERE (r.id = ? OR r.ref = ?) AND r.deleted_at IS NOT NULL`,
    id,
    id.toUpperCase(),
  );
  if (!r) throw notFound('This record is not in the recycle bin');
  return hydrate(r);
}

/** Puts a deleted record back as it was: its fields, links, comments, attachments and history were never removed. */
export function restoreRecord(id: string, actor: Actor): Rec {
  const rec = getDeleted(id);
  tx(() => {
    run('UPDATE records SET deleted_at = NULL WHERE id = ?', rec.id);
    audit({
      actor,
      action: 'record.restored',
      entityType: rec.module,
      entityId: rec.id,
      summary: `${rec.ref} ${rec.title}`,
    });
  });
  // What is derived from the record follows (a control's assurance, for one). The depth keeps workflows out: nothing about the record changed.
  emit({ type: 'record.updated', record: rec, previous: rec, changes: {}, actorId: actor.id, depth: 99, bulk: true });
  return rec;
}

/** Removes a deleted record for good, with its links, comments and attachments. Returns the ids of the attachment files to remove from disk. */
export function purgeRecord(id: string, actor: Actor): string[] {
  const rec = getDeleted(id);
  const files = all<{ id: string }>('SELECT id FROM attachments WHERE record_id = ?', rec.id).map((a) => a.id);
  tx(() => {
    run('DELETE FROM workflow_fired WHERE record_id = ?', rec.id);
    // Decisions go with the record. An access review by manager stays, so its items let go of them first.
    run(
      'UPDATE campaign_items SET decision_id = NULL WHERE decision_id IN (SELECT id FROM decisions WHERE record_id = ?)',
      rec.id,
    );
    run('DELETE FROM records WHERE id = ?', rec.id);
    audit({
      actor,
      action: 'record.purged',
      entityType: rec.module,
      entityId: rec.id,
      summary: `${rec.ref} ${rec.title}`,
      details: { attachments: files.length },
    });
  });
  return files;
}

export type ListQuery = {
  search?: string;
  status?: string;
  owner?: string;
  open?: boolean;
  filters?: Record<string, string>;
  sort?: string;
  order?: string;
  limit?: number;
  offset?: number;
  restrictToUser?: string;
  viewer?: Viewer;
  ids?: string[];
};

export function listRecords(moduleKey: string, q: ListQuery = {}): { items: Rec[]; total: number } {
  const mod = getModule(moduleKey);
  const where = ['r.module = ?', 'r.deleted_at IS NULL'];
  const params: unknown[] = [mod.key];
  if (q.search) {
    where.push("(r.title LIKE ? ESCAPE '\\' OR r.ref LIKE ? ESCAPE '\\' OR r.data LIKE ? ESCAPE '\\')");
    const like = '%' + q.search.replace(/[\\%_]/g, '\\$&') + '%';
    params.push(like, like, like);
  }
  if (q.status) {
    const list = q.status.split(',').filter(Boolean);
    where.push(`r.status IN (${list.map(() => '?').join(',')})`);
    params.push(...list);
  }
  if (q.open && mod.closedStatuses.length) {
    where.push(`r.status NOT IN (${mod.closedStatuses.map(() => '?').join(',')})`);
    params.push(...mod.closedStatuses);
  }
  if (q.owner) {
    where.push('r.owner_id = ?');
    params.push(q.owner);
  }
  if (q.restrictToUser) {
    where.push('(r.created_by = ? OR r.owner_id = ?)');
    params.push(q.restrictToUser, q.restrictToUser);
  }
  if (q.viewer) {
    const v = visibleSql(q.viewer);
    where.push(v.sql);
    params.push(...v.params);
  }
  if (q.ids) {
    where.push(`r.id IN (${q.ids.map(() => '?').join(',') || "''"})`);
    params.push(...q.ids);
  }
  // What a request names is looked up, and the statement is written with what was found: the key of a field as the
  // register has it, the name of a column as it stands here. Nothing a request sent becomes part of the statement.
  for (const [key, value] of Object.entries(q.filters || {})) {
    const field = mod.fields.find((f) => f.key === key);
    if (!field) throw badRequest(`Unknown filter field "${key}"`);
    where.push(`CAST(json_extract(r.data, '$.${field.key}') AS TEXT) = ?`);
    params.push(value === 'true' ? '1' : value === 'false' ? '0' : value);
  }
  const column = ['ref', 'title', 'status', 'created_at', 'updated_at'].find((c) => c === q.sort);
  const sortField = mod.fields.find((f) => f.key === q.sort);
  let sort = 'r.updated_at';
  if (column) sort = `r.${column}`;
  else if (q.sort === 'owner') sort = 'u.name';
  else if (sortField) sort = `json_extract(r.data, '$.${sortField.key}')`;
  const order = q.order === 'asc' ? 'ASC' : 'DESC';
  const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 1000);
  const offset = Math.max(Number(q.offset) || 0, 0);
  const w = where.join(' AND ');
  // The values go in as one list each (see `db.ts`), so that it is plain which argument is the statement.
  const total = one<{ n: number }>(`SELECT COUNT(*) AS n FROM records r WHERE ${w}`, params)!.n;
  const items = all<RecordRow>(
    `${SELECT} WHERE ${w} ORDER BY ${sort} ${order} NULLS LAST, r.ref ASC LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  ).map(hydrate);
  return { items, total };
}

export const RELATIONS = [
  'related',
  'mitigates',
  'affects',
  'depends_on',
  'caused_by',
  'evidence_for',
  'provided_by',
  'exempts',
  'threatens',
  'covers',
  'tests',
];

export function linkRecords(aId: string, bId: string, relation: string, actor: Actor) {
  const a = getRecord(aId),
    b = getRecord(bId);
  if (a.id === b.id) throw badRequest('A record cannot be linked to itself');
  if (!RELATIONS.includes(relation)) throw badRequest(`relation must be one of ${RELATIONS.join(', ')}`);
  const existing = one<{ id: string }>(
    'SELECT id FROM links WHERE ((a_id = ? AND b_id = ?) OR (a_id = ? AND b_id = ?)) AND relation = ?',
    a.id,
    b.id,
    b.id,
    a.id,
    relation,
  );
  if (existing) return { id: existing.id, a, b, relation };
  const id = uuid();
  run(
    'INSERT INTO links (id, a_id, b_id, relation, created_by, created_at) VALUES (?,?,?,?,?,?)',
    id,
    a.id,
    b.id,
    relation,
    actor.id,
    now(),
  );
  audit({
    actor,
    action: 'link.created',
    entityType: a.module,
    entityId: a.id,
    summary: `${a.ref} ${relation} ${b.ref}`,
    details: { other: b.id },
  });
  emit({ type: 'link.changed', a, b, relation, depth: 0 });
  return { id, a, b, relation };
}

export function unlink(linkId: string, actor: Actor): void {
  const l = one<LinkRow>('SELECT * FROM links WHERE id = ?', linkId);
  if (!l) throw notFound('Link not found');
  const a = findRecord(l.a_id),
    b = findRecord(l.b_id);
  run('DELETE FROM links WHERE id = ?', linkId);
  audit({
    actor,
    action: 'link.deleted',
    entityType: a?.module ?? 'record',
    entityId: l.a_id,
    summary: `${a?.ref ?? '?'} ${l.relation} ${b?.ref ?? '?'}`,
    // Enough to know later that the link existed on a past day.
    details: { other: l.b_id, relation: l.relation, created_at: l.created_at },
  });
  if (a && b) emit({ type: 'link.changed', a, b, relation: l.relation, depth: 0 });
}

export type LinkView = {
  id: string;
  relation: string;
  direction: 'out' | 'in';
  record: Pick<Rec, 'id' | 'module' | 'ref' | 'title' | 'status'>;
};

export function linksOf(recordId: string, viewer?: Viewer): LinkView[] {
  const v = viewer ? visibleSql(viewer) : { sql: '1 = 1', params: [] };
  return all<
    Pick<LinkRow, 'id' | 'relation'> & { direction: 'out' | 'in'; rid: string } & Pick<
        RecordRow,
        'module' | 'ref' | 'title' | 'status'
      >
  >(
    `SELECT l.id, l.relation, CASE WHEN l.a_id = ? THEN 'out' ELSE 'in' END AS direction,
            r.id AS rid, r.module, r.ref, r.title, r.status
     FROM links l JOIN records r ON r.id = CASE WHEN l.a_id = ? THEN l.b_id ELSE l.a_id END
     WHERE (l.a_id = ? OR l.b_id = ?) AND r.deleted_at IS NULL AND ${v.sql} ORDER BY r.module, r.ref`,
    recordId,
    recordId,
    recordId,
    recordId,
    ...v.params,
  ).map((x) => ({
    id: x.id,
    relation: x.relation,
    direction: x.direction,
    record: { id: x.rid, module: x.module, ref: x.ref, title: x.title, status: x.status },
  }));
}

export function addComment(recordId: string, body: unknown, actor: Actor) {
  const rec = getRecord(recordId);
  if (typeof body !== 'string' || !body.trim()) throw badRequest('body is required');
  const c = { id: uuid(), record_id: rec.id, user_id: actor.id, body: body.trim().slice(0, 20_000), created_at: now() };
  run(
    'INSERT INTO comments (id, record_id, user_id, body, created_at) VALUES (?,?,?,?,?)',
    c.id,
    c.record_id,
    c.user_id,
    c.body,
    c.created_at,
  );
  audit({ actor, action: 'comment.created', entityType: rec.module, entityId: rec.id, summary: `${rec.ref} comment` });
  // The owner hears about a comment, and so does whoever wrote on this record before.
  notify(
    [
      rec.owner_id,
      ...all<{ user_id: string }>(
        'SELECT DISTINCT user_id FROM comments WHERE record_id = ? AND user_id IS NOT NULL',
        rec.id,
      ).map((x) => x.user_id),
    ],
    {
      kind: 'comment',
      title: rec.title,
      ref: rec.ref,
      link: `/m/${rec.module}/${rec.id}`,
      recordId: rec.id,
      actorId: actor.id,
    },
  );
  return { ...c, user_name: actor.label };
}

export function commentsOf(recordId: string) {
  return all(
    "SELECT c.id, c.body, c.created_at, c.user_id, COALESCE(u.name, 'System') AS user_name FROM comments c LEFT JOIN users u ON u.id = c.user_id WHERE c.record_id = ? ORDER BY c.created_at",
    recordId,
  );
}
