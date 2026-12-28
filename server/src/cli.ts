/**
 * Command line tool for the moments the web app cannot help, run inside the container:
 *
 *   docker exec -it stellwerk node server/dist/cli.js reset-admin
 *   docker exec -it stellwerk node server/dist/cli.js backup
 *   docker exec -it stellwerk node server/dist/cli.js list-backups
 *   docker exec -it stellwerk node server/dist/cli.js restore <file> [--password <backup password>]
 *   docker exec -it stellwerk node server/dist/cli.js access-off
 */
import { restorePending } from './restore-boot.js';
import type { UserRow } from './rows.js';

const [command, ...args] = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const flag = (name: string) => args.includes(`--${name}`);
const out = (s: string) => process.stdout.write(s + '\n');

const USAGE = `Usage: node server/dist/cli.js <command>

  reset-admin [--password <new password>]
      Sets a new password for the emergency administrator (ADMIN_EMAIL), enables the account, gives it the
      Administrator role, removes its second factor and ends its sessions. Without --password a random one is printed.

  backup
      Makes a backup into BACKUP_DIR now.

  list-backups
      Lists the backups in BACKUP_DIR.

  restore <name or path> [--password <backup password>] [--no-safety-backup]
      Checks a backup and stages it. It is applied at the next start of the server: restart the container.

  access-off
      Switches the access rules off (Settings, Access) after a lockout. The rules stay as they are.
      Restart the container afterwards.`;

async function main(): Promise<number> {
  if (!command || command === 'help' || command === '--help') {
    out(USAGE);
    return command ? 0 : 1;
  }
  // A staged restore is applied by the server when it starts, never here: this tool usually runs next to a running
  // server, and swapping the database under it would lose data. What these two commands change would be replaced
  // by the restore at the next start, so they wait for it.
  if (restorePending() && (command === 'reset-admin' || command === 'access-off')) {
    out(
      'A restore is staged and is applied at the next start. Restart the container first (docker restart stellwerk), then run this command again.',
    );
    return 1;
  }
  const { config } = await import('./config.js');
  const { migrate, one, run } = await import('./db.js');
  migrate();
  const actor = { id: null, label: 'Command line' };

  if (command === 'reset-admin') {
    const { seed } = await import('./seed.js');
    seed();
    const { hashPasswordSync, now, randomToken, uuid } = await import('./crypto.js');
    const { audit } = await import('./services/audit.js');
    const password = option('password') ?? randomToken(14);
    if (password.length < 10) {
      out('The password needs at least 10 characters.');
      return 1;
    }
    let user = one<UserRow>('SELECT * FROM users WHERE email = ?', config.adminEmail);
    if (!user) {
      run(
        "INSERT INTO users (id, email, name, active, source, created_at, updated_at) VALUES (?,?,?,1,'local',?,?)",
        uuid(),
        config.adminEmail,
        'Administrator',
        now(),
        now(),
      );
      // It was written a line above.
      user = one<UserRow>('SELECT * FROM users WHERE email = ?', config.adminEmail)!;
    }
    run(
      "UPDATE users SET password_hash = ?, active = 1, totp_secret = NULL, totp_enabled = 0, totp_recovery = '[]', totp_last_step = 0, updated_at = ? WHERE id = ?",
      hashPasswordSync(password),
      now(),
      user.id,
    );
    const role = one<{ id: string }>("SELECT id FROM roles WHERE name = 'Administrator'");
    if (role) run('INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?,?)', user.id, role.id);
    run('DELETE FROM sessions WHERE user_id = ?', user.id);
    audit({
      actor,
      action: 'user.password-reset',
      entityType: 'user',
      entityId: user.id,
      summary: `${config.adminEmail} (command line)`,
    });
    out(`Administrator: ${config.adminEmail}`);
    if (!option('password')) out(`New password:  ${password}\nSign in and change it under Profile.`);
    else out('The password was set.');
    return 0;
  }

  if (command === 'backup') {
    const { createBackup } = await import('./services/backup.js');
    const f = await createBackup('manual', actor);
    out(`${config.backupDir}/${f.name} (${Math.round(f.size / 1024)} KB${f.encrypted ? ', encrypted' : ''})`);
    return 0;
  }

  if (command === 'list-backups') {
    const { listBackups } = await import('./services/backup.js');
    const list = listBackups();
    if (!list.length) out(`No backups in ${config.backupDir}`);
    for (const f of list) out(`${f.name}\t${Math.round(f.size / 1024)} KB${f.encrypted ? '\tencrypted' : ''}`);
    return 0;
  }

  if (command === 'restore') {
    const target = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--password');
    if (!target) {
      out('Name the backup: a file name from list-backups or a path.');
      return 1;
    }
    const { restoreBackup } = await import('./services/backup.js');
    const path = await import('node:path');
    const fs = await import('node:fs');
    const file = target.includes('/') ? path.resolve(target) : undefined;
    if (file && !fs.existsSync(file)) {
      out(`${file} does not exist.`);
      return 1;
    }
    const r = await restoreBackup(
      { name: file ? undefined : target, file, password: option('password') ?? process.env.BACKUP_PASSWORD },
      actor,
      { restart: false, safetyBackup: !flag('no-safety-backup') },
    );
    out(`Checked and staged: ${r.backup.name} (made ${r.backup.createdAt}, version ${r.backup.version}).`);
    if (r.safetyBackup) out(`The current state was backed up first: ${r.safetyBackup}`);
    for (const w of r.warnings) out(`Note: ${w}`);
    out('Restart the container to apply it, for example: docker restart stellwerk');
    return 0;
  }

  if (command === 'access-off') {
    const { getSettings, updateSettings } = await import('./services/settings.js');
    const { audit } = await import('./services/audit.js');
    if (!getSettings().access.enabled) {
      out('The access rules are already switched off.');
      return 0;
    }
    updateSettings({ access: { enabled: false } });
    audit({
      actor,
      action: 'settings.updated',
      entityType: 'settings',
      summary: 'Access rules switched off (command line)',
    });
    out(
      'The access rules are switched off. Restart the container so the running server notices, for example: docker restart stellwerk',
    );
    return 0;
  }

  out(`Unknown command: ${command}\n\n${USAGE}`);
  return 1;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    process.stderr.write(`${err?.message || err}\n`);
    process.exit(1);
  },
);
