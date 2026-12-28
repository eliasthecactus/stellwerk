/**
 * Applies a staged restore before anything else starts. It runs first in index.ts and in the command line tool,
 * before the configuration reads the secret key and before the database is opened, so it only uses the file system.
 *
 * A restore is staged by services/backup.ts: the archive is unpacked into DATA_DIR/_restore and checked, then
 * DATA_DIR/_restore.json marks it as ready. Here the current files move to DATA_DIR/_before-restore and the restored
 * ones take their place. DATA_DIR/_restored.json tells the starting application to log it and to end old sessions.
 */
import fs from 'node:fs';
import path from 'node:path';

/** Whether a restore is staged and waits for the next start of the server. */
export function restorePending(): boolean {
  return fs.existsSync(path.join(path.resolve(process.env.DATA_DIR || './data'), '_restore.json'));
}

export function applyPendingRestore(log: (msg: string) => void = (m) => console.log(m)): boolean {
  const dataDir = path.resolve(process.env.DATA_DIR || './data');
  const dbFile = path.resolve(process.env.DB_FILE || path.join(dataDir, 'stellwerk.db'));
  const stage = path.join(dataDir, '_restore');
  const marker = path.join(dataDir, '_restore.json');
  if (!fs.existsSync(marker)) {
    if (fs.existsSync(stage)) fs.rmSync(stage, { recursive: true, force: true });
    return false;
  }
  let info: Record<string, unknown> = {};
  try {
    info = JSON.parse(fs.readFileSync(marker, 'utf8'));
  } catch {
    /* keep going without details */
  }
  const restoredDb = path.join(stage, '_backup', 'stellwerk.db');
  if (!fs.existsSync(restoredDb)) {
    log('A staged restore has no database. It is skipped.');
    fs.rmSync(marker, { force: true });
    fs.rmSync(stage, { recursive: true, force: true });
    return false;
  }

  const keep = path.join(dataDir, '_before-restore');
  fs.rmSync(keep, { recursive: true, force: true });
  fs.mkdirSync(keep, { recursive: true });
  const move = (from: string, to: string) => {
    try {
      fs.renameSync(from, to);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
      fs.cpSync(from, to, { recursive: true });
      fs.rmSync(from, { recursive: true, force: true });
    }
  };

  for (const suffix of ['', '-wal', '-shm'])
    if (fs.existsSync(dbFile + suffix)) move(dbFile + suffix, path.join(keep, path.basename(dbFile) + suffix));
  move(restoredDb, dbFile);
  // Only what the backup contains is replaced. A backup made with SECRET_KEY set carries no secret.key, for example.
  for (const name of ['files', 'secret.key', 'tls']) {
    const from = path.join(stage, name);
    if (!fs.existsSync(from)) continue;
    const current = path.join(dataDir, name);
    if (fs.existsSync(current)) move(current, path.join(keep, name));
    move(from, current);
  }
  fs.mkdirSync(path.join(dataDir, 'files'), { recursive: true });
  fs.writeFileSync(
    path.join(dataDir, '_restored.json'),
    JSON.stringify({ ...info, appliedAt: new Date().toISOString() }),
  );
  fs.rmSync(stage, { recursive: true, force: true });
  fs.rmSync(marker, { force: true });
  log(`Restored the backup ${String(info.name ?? '')}. The previous data is in ${keep} until the next start.`);
  return true;
}
