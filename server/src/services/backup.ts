/**
 * Backups and restore. A backup is one archive with a consistent copy of the database (SQLite online backup, taken
 * while the system runs), the attachments, the secret key and the server certificate. With a backup password set,
 * the archive is encrypted (AES-256-GCM, key from scrypt). Archives go to BACKUP_DIR, which is meant to be its own
 * mount. Schedules make them hourly, daily, weekly or monthly and keep a number of them.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebStream } from 'node:stream/web';
import Database from 'better-sqlite3';
import * as tar from 'tar';
import { config } from '../config.js';
import { SCHEMA_VERSION, all, db, one, run } from '../db.js';
import { now, scrypt, uuid } from '../crypto.js';
import { HttpError, badRequest, notFound, type Actor } from '../http.js';
import type { BackupScheduleRow } from '../rows.js';
import { audit } from './audit.js';
import { getSettings, productName } from './settings.js';
import { enqueueMail } from './mail.js';

const MAGIC = Buffer.from('SWKBAK01');
const HEAD = MAGIC.length + 16 + 12;
const NAME = /^stellwerk-(\d{8})-(\d{6})-([a-z0-9-]+)\.tar\.gz(\.enc)?$/;
const WORK = () => path.join(config.dataDir, '_backup');
const STAGE = () => path.join(config.dataDir, '_restore');
const MARKER = () => path.join(config.dataDir, '_restore.json');

export type BackupFile = { name: string; size: number; createdAt: string; label: string; encrypted: boolean };
export type Schedule = {
  id: string;
  name: string;
  frequency: 'hourly' | 'daily' | 'weekly' | 'monthly';
  time: string;
  weekday: number;
  dayOfMonth: number;
  keep: number;
  enabled: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: 'ok' | 'failed' | null;
  lastError: string | null;
  lastFile: string | null;
};

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 30) || 'backup';
const pad = (n: number, l = 2) => String(n).padStart(l, '0');
const stamp = (d: Date) =>
  `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
const keyFor = (password: string, salt: Buffer) =>
  scrypt(password, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

function fileInfo(name: string): BackupFile | null {
  const m = name.match(NAME);
  if (!m) return null;
  let size = 0;
  try {
    size = fs.statSync(path.join(config.backupDir, name)).size;
  } catch {
    return null;
  }
  const [d, t] = [m[1], m[2]];
  const created = new Date(
    +d.slice(0, 4),
    +d.slice(4, 6) - 1,
    +d.slice(6, 8),
    +t.slice(0, 2),
    +t.slice(2, 4),
    +t.slice(4, 6),
  );
  return { name, size, createdAt: created.toISOString(), label: m[3], encrypted: !!m[4] };
}

export function listBackups(): BackupFile[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(config.backupDir);
  } catch {
    return [];
  }
  return names
    .map(fileInfo)
    .filter((f): f is BackupFile => !!f)
    .sort((a, b) => b.name.localeCompare(a.name));
}

/** Where backups go, and whether that is really somewhere else than the data. */
export function backupLocation() {
  const dir = config.backupDir;
  let writable = false,
    sameDevice = true,
    free: number | null = null,
    total: number | null = null,
    error: string | null = null;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    writable = true;
    sameDevice = fs.statSync(dir).dev === fs.statSync(config.dataDir).dev;
    const st = fs.statfsSync(dir);
    free = st.bavail * st.bsize;
    total = st.blocks * st.bsize;
  } catch (err) {
    type Errno = NodeJS.ErrnoException;
    // prettier-ignore
    error = (err as Errno).code === 'EROFS' || (err as Errno).code === 'EACCES' ? 'not writable' : String((err as Errno).message);
  }
  return { dir, configured: !!process.env.BACKUP_DIR, writable, sameDevice, free, total, error };
}

function safeName(name: unknown): string {
  const n = path.basename(String(name ?? ''));
  if (!NAME.test(n) || !fs.existsSync(path.join(config.backupDir, n))) throw notFound('Backup not found');
  return n;
}
export const backupPath = (name: unknown) => path.join(config.backupDir, safeName(name));

async function* encrypt(source: AsyncIterable<Buffer>, password: string) {
  const salt = crypto.randomBytes(16),
    iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', await keyFor(password, salt), iv);
  yield Buffer.concat([MAGIC, salt, iv]);
  for await (const chunk of source) yield cipher.update(chunk);
  yield cipher.final();
  yield cipher.getAuthTag();
}

let running: Promise<BackupFile> | null = null;

/** Makes one backup now. Backups run one after the other. */
export async function createBackup(label: string, actor: Actor | null): Promise<BackupFile> {
  while (running) await running.catch(() => undefined);
  running = doBackup(label, actor);
  try {
    return await running;
  } finally {
    running = null;
  }
}

async function doBackup(label: string, actor: Actor | null): Promise<BackupFile> {
  const loc = backupLocation();
  if (!loc.writable)
    throw new HttpError(409, `The backup folder ${loc.dir} is ${loc.error ?? 'not writable'}. Mount a volume there.`);
  const work = WORK();
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  const password = getSettings().backup.password;
  const at = new Date();
  const name = `stellwerk-${stamp(at)}-${slug(label)}.tar.gz${password ? '.enc' : ''}`;
  const part = path.join(config.backupDir, `.${name}.part`);
  try {
    await db.backup(path.join(work, 'stellwerk.db'));
    const has = (p: string) => fs.existsSync(path.join(config.dataDir, p));
    const manifest = {
      app: 'stellwerk',
      format: 1,
      version: config.version,
      schema: SCHEMA_VERSION(),
      createdAt: at.toISOString(),
      label,
      product: productName(),
      secretKey: has('secret.key') && !process.env.SECRET_KEY,
      attachments: has('files') ? fs.readdirSync(path.join(config.dataDir, 'files')).length : 0,
    };
    fs.writeFileSync(path.join(work, 'manifest.json'), JSON.stringify(manifest, null, 2));
    const entries = ['_backup', ...['files', 'tls'].filter(has), ...(manifest.secretKey ? ['secret.key'] : [])];
    // tar hands out a web stream. Encryption and the file below take a Node stream.
    const archive = Readable.fromWeb(
      tar.c({ gzip: true, cwd: config.dataDir, portable: true }, entries) as NodeWebStream<Uint8Array>,
    );
    const out = fs.createWriteStream(part, { mode: 0o600 });
    if (password) await pipeline(archive, (src: AsyncIterable<Buffer>) => encrypt(src, password), out);
    else await pipeline(archive, out);
    fs.renameSync(part, path.join(config.backupDir, name));
  } catch (err) {
    fs.rmSync(part, { force: true });
    throw err;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  const info = fileInfo(name)!;
  audit({
    actor: actor ?? { id: null, label: 'Backup schedule' },
    action: 'backup.created',
    entityType: 'settings',
    summary: `${name} (${Math.round(info.size / 1024)} KB)`,
    details: { label, encrypted: info.encrypted },
  });
  return info;
}

export function deleteBackup(name: unknown, actor: Actor): void {
  const n = safeName(name);
  fs.rmSync(path.join(config.backupDir, n), { force: true });
  audit({ actor, action: 'backup.deleted', entityType: 'settings', summary: n });
}

/** Takes an uploaded archive into the backup folder, under a name of its own. */
export async function receiveUpload(source: Readable, originalName: string, actor: Actor): Promise<BackupFile> {
  const loc = backupLocation();
  if (!loc.writable) throw new HttpError(409, `The backup folder ${loc.dir} is ${loc.error ?? 'not writable'}`);
  const encrypted = /\.enc$/i.test(originalName);
  const name = `stellwerk-${stamp(new Date())}-uploaded.tar.gz${encrypted ? '.enc' : ''}`;
  const part = path.join(config.backupDir, `.${name}.part`);
  try {
    await pipeline(source, fs.createWriteStream(part, { mode: 0o600 }));
    if ((source as Readable & { truncated?: boolean }).truncated) throw badRequest('The file is too large');
    const head = Buffer.alloc(8);
    const fd = fs.openSync(part, 'r');
    fs.readSync(fd, head, 0, 8, 0);
    fs.closeSync(fd);
    const isEnc = head.equals(MAGIC),
      isGzip = head[0] === 0x1f && head[1] === 0x8b;
    if (!isEnc && !isGzip) throw badRequest('This is not a backup of this application');
    const final = isEnc === encrypted ? name : name.replace(/\.tar\.gz(\.enc)?$/, isEnc ? '.tar.gz.enc' : '.tar.gz');
    fs.renameSync(part, path.join(config.backupDir, final));
    audit({ actor, action: 'backup.uploaded', entityType: 'settings', summary: `${final} (${originalName})` });
    return fileInfo(final)!;
  } finally {
    fs.rmSync(part, { force: true });
  }
}

// ----- restore -----

/** What is read of `manifest.json` in an archive. The archive may have been uploaded, so nothing in it is certain. */
type Manifest = { app?: unknown; schema?: unknown; version?: unknown; createdAt?: unknown; secretKey?: unknown };

/** Unpacks and checks an archive into DATA_DIR/_restore. Nothing of the running system changes yet. */
async function unpack(file: string, password: string): Promise<{ manifest: Manifest; warnings: string[] }> {
  const stage = STAGE();
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });
  const allowed = (p: string) =>
    /^(_backup\/(manifest\.json|stellwerk\.db)|files(\/[^/]+)?\/?|tls(\/[^/]+)?\/?|secret\.key)$/.test(
      p.replace(/^\.\//, ''),
    );
  // Only plain files and directories at the known places are unpacked: no links, no devices, nothing elsewhere.
  const extract = (archive: string) =>
    tar.x({
      file: archive,
      cwd: stage,
      strict: true,
      filter: (p, entry) => allowed(p) && (entry.type === 'File' || entry.type === 'Directory'),
    });
  try {
    const size = fs.statSync(file).size;
    const head = Buffer.alloc(Math.min(HEAD, size));
    const fd = fs.openSync(file, 'r');
    fs.readSync(fd, head, 0, head.length, 0);
    if (head.subarray(0, 8).equals(MAGIC)) {
      if (!password) throw badRequest('This backup is encrypted. Enter its password.');
      if (size < HEAD + 16) throw badRequest('The backup is damaged');
      const tag = Buffer.alloc(16);
      fs.readSync(fd, tag, 0, 16, size - 16);
      fs.closeSync(fd);
      // Decrypt into a file first: only once the tag checks out is anything unpacked.
      const plain = path.join(stage, '_archive.tar.gz');
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        await keyFor(password, head.subarray(8, 24)),
        head.subarray(24, 36),
      );
      decipher.setAuthTag(tag);
      try {
        await pipeline(
          fs.createReadStream(file, { start: HEAD, end: size - 17 }),
          decipher,
          fs.createWriteStream(plain, { mode: 0o600 }),
        );
      } catch {
        throw badRequest('The password is wrong, or the backup was changed or damaged.');
      }
      await extract(plain);
      fs.rmSync(plain, { force: true });
    } else {
      fs.closeSync(fd);
      await extract(file);
    }
  } catch (err) {
    fs.rmSync(stage, { recursive: true, force: true });
    if (err instanceof HttpError) throw err;
    throw badRequest(`The backup cannot be read: ${String((err as Error | null)?.message || err).slice(0, 200)}`);
  }

  const fail: (msg: string) => never = (msg) => {
    fs.rmSync(stage, { recursive: true, force: true });
    throw badRequest(msg);
  };
  let manifest: Manifest | null = null;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(stage, '_backup', 'manifest.json'), 'utf8'));
  } catch {
    /* checked below */
  }
  if (manifest?.app !== 'stellwerk' || !fs.existsSync(path.join(stage, '_backup', 'stellwerk.db')))
    fail('This is not a backup of this application');
  if (Number(manifest.schema) > SCHEMA_VERSION())
    fail(`The backup comes from a newer version (${manifest.version}). Update this installation first.`);
  try {
    const check = new Database(path.join(stage, '_backup', 'stellwerk.db'), { readonly: true, fileMustExist: true });
    try {
      const ok = check.pragma('quick_check', { simple: true });
      if (ok !== 'ok') fail('The database in the backup is damaged');
      if (!check.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'").get())
        fail('The database in the backup is not complete');
    } finally {
      check.close();
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    fail('The database in the backup cannot be opened');
  }
  const warnings: string[] = [];
  if (!manifest.secretKey && !process.env.SECRET_KEY)
    warnings.push(
      'The backup has no secret key (it was made with SECRET_KEY set). Stored passwords and keys only work if SECRET_KEY has the same value here.',
    );
  return { manifest, warnings };
}

let restartHandler: (() => void) | null = null;
/** index.ts registers how the process restarts to apply a restore. */
export const setRestartHandler = (fn: (() => void) | null) => {
  restartHandler = fn;
};

/**
 * Checks a backup and stages it. The current state is backed up first. The restore itself happens at the next start:
 * the server restarts on its own when it runs in a container with a restart policy.
 */
export async function restoreBackup(
  input: { name?: unknown; file?: string; password?: unknown },
  actor: Actor,
  opts: { restart?: boolean; safetyBackup?: boolean } = {},
) {
  const file = input.file ?? backupPath(input.name);
  const password =
    typeof input.password === 'string' && input.password ? input.password : getSettings().backup.password;
  const { manifest, warnings } = await unpack(file, password);
  let safety: BackupFile | null = null;
  if (opts.safetyBackup !== false) {
    try {
      safety = await createBackup('before-restore', actor);
    } catch (err) {
      fs.rmSync(STAGE(), { recursive: true, force: true });
      throw new HttpError(
        409,
        `The current state could not be backed up first, so nothing was restored: ${(err as Error).message}`,
      );
    }
  }
  fs.writeFileSync(
    MARKER(),
    JSON.stringify({
      name: path.basename(file),
      createdAt: manifest.createdAt,
      version: manifest.version,
      requestedBy: actor.label,
      requestedAt: now(),
    }),
  );
  audit({
    actor,
    action: 'backup.restore-requested',
    entityType: 'settings',
    summary: path.basename(file),
    details: { backupCreatedAt: manifest.createdAt, safetyBackup: safety?.name ?? null },
  });
  const restarting = opts.restart !== false && !!restartHandler;
  if (restarting) setTimeout(() => restartHandler?.(), 800);
  return {
    staged: true,
    restarting,
    backup: { name: path.basename(file), createdAt: manifest.createdAt, version: manifest.version },
    safetyBackup: safety?.name ?? null,
    warnings,
  };
}

/** Called after migrations at start: logs an applied restore and ends the sessions it brought back. */
export function finishRestore(): void {
  const note = path.join(config.dataDir, '_restored.json');
  if (!fs.existsSync(note)) {
    fs.rmSync(path.join(config.dataDir, '_before-restore'), { recursive: true, force: true });
    return;
  }
  let info: { requestedBy?: unknown; name?: unknown } = {};
  try {
    info = JSON.parse(fs.readFileSync(note, 'utf8'));
  } catch {
    /* still log it */
  }
  run('DELETE FROM sessions');
  audit({
    actor: { id: null, label: String(info.requestedBy ?? 'Restore') },
    action: 'backup.restored',
    entityType: 'settings',
    summary: String(info.name ?? 'backup'),
    details: info,
  });
  fs.rmSync(note, { force: true });
}

// ----- schedules -----

const FREQ = ['hourly', 'daily', 'weekly', 'monthly'] as const;
const view = (r: BackupScheduleRow): Schedule => ({
  id: r.id,
  name: r.name,
  frequency: r.frequency as Schedule['frequency'],
  time: r.time,
  weekday: r.weekday,
  dayOfMonth: r.day_of_month,
  keep: r.keep,
  enabled: !!r.enabled,
  nextRunAt: r.next_run_at,
  lastRunAt: r.last_run_at,
  lastStatus: r.last_status as Schedule['lastStatus'],
  lastError: r.last_error,
  lastFile: r.last_file,
});
export const listSchedules = (): Schedule[] =>
  all<BackupScheduleRow>('SELECT * FROM backup_schedules ORDER BY created_at').map(view);
// Through `slug` once more: a name cut off at a hyphen would give "--", which the file name does not keep, and the
// backups of that schedule would never be found again to remove the oldest.
const labelOf = (s: { id: string; name: string }) => slug(`${slug(s.name).slice(0, 20)}-${s.id.slice(0, 6)}`);

/** The next time a schedule is due after `from`, in the time zone of the server (TZ). */
export function nextRun(s: Pick<Schedule, 'frequency' | 'time' | 'weekday' | 'dayOfMonth'>, from = new Date()): Date {
  const [h, m] = s.time.split(':').map(Number);
  const d = new Date(from);
  d.setSeconds(0, 0);
  if (s.frequency === 'hourly') {
    d.setMinutes(m);
    if (d <= from) d.setHours(d.getHours() + 1);
    return d;
  }
  d.setHours(h, m, 0, 0);
  if (s.frequency === 'daily') {
    if (d <= from) d.setDate(d.getDate() + 1);
    return d;
  }
  if (s.frequency === 'weekly') {
    const diff = (s.weekday - d.getDay() + 7) % 7;
    d.setDate(d.getDate() + diff);
    if (d <= from) d.setDate(d.getDate() + 7);
    return d;
  }
  d.setDate(s.dayOfMonth);
  if (d <= from) {
    d.setDate(1);
    d.setMonth(d.getMonth() + 1);
    d.setDate(s.dayOfMonth);
  }
  return d;
}

/** The fields of a schedule as somebody sends them. */
type ScheduleInput = {
  [K in 'name' | 'frequency' | 'time' | 'weekday' | 'dayOfMonth' | 'keep' | 'enabled']?: unknown;
};

function cleanSchedule(b: ScheduleInput, current?: Schedule) {
  const name = String(b.name ?? current?.name ?? '')
    .trim()
    .slice(0, 60);
  if (!name) throw badRequest('The schedule needs a name');
  const frequency = String(b.frequency ?? current?.frequency ?? 'daily');
  if (!FREQ.includes(frequency as Schedule['frequency']))
    throw badRequest(`frequency must be one of ${FREQ.join(', ')}`);
  const time = String(b.time ?? current?.time ?? '02:00');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw badRequest('The time must look like 02:30');
  const weekday = Number(b.weekday ?? current?.weekday ?? 1),
    dayOfMonth = Number(b.dayOfMonth ?? current?.dayOfMonth ?? 1),
    keep = Number(b.keep ?? current?.keep ?? 7);
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw badRequest('weekday is 0 (Sunday) to 6');
  if (!Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 28)
    throw badRequest('The day of the month is 1 to 28');
  if (!Number.isInteger(keep) || keep < 1 || keep > 1000) throw badRequest('Keep 1 to 1000 backups');
  return {
    name,
    frequency: frequency as Schedule['frequency'],
    time,
    weekday,
    dayOfMonth,
    keep,
    enabled: b.enabled === undefined ? (current?.enabled ?? true) : !!b.enabled,
  };
}

export function saveSchedule(id: string | null, body: unknown, actor: Actor): Schedule {
  const current = id ? listSchedules().find((s) => s.id === id) : undefined;
  if (id && !current) throw notFound('Schedule not found');
  const s = cleanSchedule(body ?? {}, current);
  const next = s.enabled ? nextRun(s).toISOString() : null;
  if (current) {
    run(
      'UPDATE backup_schedules SET name = ?, frequency = ?, time = ?, weekday = ?, day_of_month = ?, keep = ?, enabled = ?, next_run_at = ?, updated_at = ? WHERE id = ?',
      s.name,
      s.frequency,
      s.time,
      s.weekday,
      s.dayOfMonth,
      s.keep,
      s.enabled ? 1 : 0,
      next,
      now(),
      id,
    );
  } else {
    id = uuid();
    run(
      'INSERT INTO backup_schedules (id, name, frequency, time, weekday, day_of_month, keep, enabled, next_run_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      id,
      s.name,
      s.frequency,
      s.time,
      s.weekday,
      s.dayOfMonth,
      s.keep,
      s.enabled ? 1 : 0,
      next,
      now(),
      now(),
    );
  }
  audit({
    actor,
    action: current ? 'backup-schedule.updated' : 'backup-schedule.created',
    entityType: 'settings',
    entityId: id!,
    summary: s.name,
    details: s,
  });
  return listSchedules().find((x) => x.id === id)!;
}

export function deleteSchedule(id: string, actor: Actor): void {
  const s = listSchedules().find((x) => x.id === id);
  if (!s) throw notFound('Schedule not found');
  run('DELETE FROM backup_schedules WHERE id = ?', id);
  audit({ actor, action: 'backup-schedule.deleted', entityType: 'settings', entityId: id, summary: s.name });
}

/** Runs one schedule: makes the backup, removes the oldest beyond `keep`, reports failures by mail. */
export async function runSchedule(id: string, actor: Actor | null = null): Promise<Schedule> {
  const s = listSchedules().find((x) => x.id === id);
  if (!s) throw notFound('Schedule not found');
  const label = labelOf(s);
  const next = s.enabled ? nextRun(s).toISOString() : null;
  try {
    const file = await createBackup(label, actor);
    run(
      "UPDATE backup_schedules SET last_run_at = ?, last_status = 'ok', last_error = NULL, last_file = ?, next_run_at = ? WHERE id = ?",
      now(),
      file.name,
      next,
      id,
    );
    for (const old of listBackups()
      .filter((f) => f.label === label)
      .slice(s.keep))
      fs.rmSync(path.join(config.backupDir, old.name), { force: true });
  } catch (err) {
    const message = String((err as Error | null)?.message || err).slice(0, 500);
    run(
      "UPDATE backup_schedules SET last_run_at = ?, last_status = 'failed', last_error = ?, next_run_at = ? WHERE id = ?",
      now(),
      message,
      next,
      id,
    );
    audit({
      actor: actor ?? { id: null, label: 'Backup schedule' },
      action: 'backup.failed',
      entityType: 'settings',
      entityId: id,
      summary: `${s.name}: ${message}`,
    });
    for (const to of getSettings().backup.notify.split(', ').filter(Boolean)) {
      enqueueMail(
        to,
        `Backup failed: ${s.name}`,
        `The backup "${s.name}" of ${productName()} failed.\n\n${message}\n\nBackup folder: ${config.backupDir}`,
        { label: 'Open the backup settings', url: `${config.baseUrl}/admin/settings?tab=backup` },
      );
    }
  }
  return listSchedules().find((x) => x.id === id)!;
}

let ticking = false;
/** Called every minute: runs the schedules that are due. */
export async function runDueBackups(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    const due = all<{ id: string }>(
      'SELECT id FROM backup_schedules WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at',
      new Date().toISOString(),
    );
    for (const s of due) await runSchedule(s.id);
  } finally {
    ticking = false;
  }
}

export const scheduleExists = (id: string) => !!one('SELECT 1 FROM backup_schedules WHERE id = ?', id);
