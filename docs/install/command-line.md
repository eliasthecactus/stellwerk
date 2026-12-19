# Command line

The image contains a small command line tool for the moments the web app cannot help: a lost administrator password, a backup from a script, a restore while nobody can sign in. This page describes every command and the emergency administrator that the tool can reset.

## Running a command

The tool runs inside the container, next to the running server:

```bash
docker exec -it stellwerk node server/dist/cli.js <command>
```

With Docker Compose:

```bash
docker compose exec stellwerk node server/dist/cli.js <command>
```

It reads the same environment variables as the server (`DATA_DIR`, `BACKUP_DIR`, `ADMIN_EMAIL` and so on), so it works on the same data. It exits with code 0 when the command worked and 1 when it did not, and prints the reason.

| Command | What it does |
| --- | --- |
| `help` | Shows the usage. |
| `reset-admin` | Sets a new password for the emergency administrator. |
| `backup` | Makes a backup now. |
| `list-backups` | Lists the backups. |
| `restore` | Checks a backup and stages it for the next start. |
| `access-off` | Switches the access rules off after a lockout. |

> [!NOTE]
> Every command except `help` first applies a restore that was staged earlier and then brings the database to the current schema, exactly as the server does when it starts.

## help

```bash
docker exec stellwerk node server/dist/cli.js help
```

Prints the usage. `--help` does the same. Without any command the usage is printed too, with exit code 1.

## reset-admin

```bash
docker exec -it stellwerk node server/dist/cli.js reset-admin
```

```text
Administrator: admin@example.com
New password:  ...
Sign in and change it under Profile.
```

Sets a new password for the account in `ADMIN_EMAIL`. In detail, the command:

- creates the account if it does not exist;
- sets the password;
- enables the account if it was disabled;
- removes its second factor;
- gives it the role *Administrator*;
- ends all its sessions;
- writes the reset to the audit log, with the actor *Command line*.

| Option | Meaning |
| --- | --- |
| `--password <new password>` | Sets this password instead of a random one. At least 10 characters. The password is then not printed. |

```bash
docker exec -it stellwerk node server/dist/cli.js reset-admin --password 'a long new password'
```

> [!TIP]
> A password given on the command line ends up in the history of your shell. Without `--password`, the tool prints a random one that you change under *Profile* after signing in.

## backup

```bash
docker exec stellwerk node server/dist/cli.js backup
```

```text
/backup/stellwerk-20261218-143012-manual.tar.gz (1832 KB)
```

Makes a backup into `BACKUP_DIR` now, with the label `manual`. If a backup password is saved in the settings, the backup is encrypted and the line says `encrypted`. The server keeps running. The command is suited for a cron job on the host, although schedules in the web app do the same without one.

## list-backups

```bash
docker exec stellwerk node server/dist/cli.js list-backups
```

Lists the backups in `BACKUP_DIR`, newest first, with their size and whether they are encrypted. Use the names with `restore`.

## restore

```bash
docker exec stellwerk node server/dist/cli.js restore <name or path> [--password <backup password>] [--no-safety-backup]
docker restart stellwerk
```

Checks a backup and stages it. The restore itself is applied at the next start of the server, so restart the container afterwards.

| Argument or option | Meaning |
| --- | --- |
| `<name or path>` | A file name from `list-backups`, or a path inside the container. Anything that contains a `/` is taken as a path. |
| `--password <backup password>` | The password of an encrypted backup. |
| `--no-safety-backup` | Skips the backup of the current state that is otherwise made first. |

The password is taken from `--password`, then from the environment variable `BACKUP_PASSWORD`, then from the backup password saved in the settings. For a backup that was made with the currently saved password you need neither.

```text
Checked and staged: stellwerk-20261218-020000-nightly-1a2b3c.tar.gz (made 2026-12-18T01:00:00.000Z, version 0.7.0).
The current state was backed up first: stellwerk-20261219-091500-before-restore.tar.gz
Restart the container to apply it, for example: docker restart stellwerk
```

The checks are the same as in the web app: the password, that the file is a backup of this application, that it does not come from a newer version, and that its database is intact. If one fails, nothing is staged. Lines that start with `Note:` are warnings, for example that the backup has no secret key.

> [!WARNING]
> Restart the container right after `restore`. Do not run another command of the tool in between: every command applies a staged restore first, and that would swap the database while the server is still running on the old one.

Use `--no-safety-backup` only when the backup of the current state cannot work, for example because the backup folder is full or the current database is damaged.

To pass the password without putting it on the command line of the host:

```bash
docker exec -e BACKUP_PASSWORD stellwerk node server/dist/cli.js restore stellwerk-20261218-020000-nightly-1a2b3c.tar.gz
```

With `-e BACKUP_PASSWORD` and no value, Docker passes the variable on from your shell.

More about backups: [Backup and restore](./backup-and-restore.md).

## access-off

Switches the [access rules](../admin/access-control.md) off when they keep you out of the web app. The rules themselves stay as they are, only the switch at the top of *Settings → Access* is turned off.

```bash
docker exec -it stellwerk node server/dist/cli.js access-off
```

The running server keeps its settings in memory, so restart the container afterwards:

```bash
docker restart stellwerk
```

Then sign in, correct the rules and switch them on again. The change is written to the audit log with the actor *Command line*.

If you cannot run commands in the container, starting it with `ACCESS_CONTROL=off` has the same effect for as long as the variable is set, see [Configuration](./configuration.md).

## Emergency administrator

The account in `ADMIN_EMAIL` is the way back in when single sign-on fails or everybody else is locked out. It is created at the first start and treated differently from all other accounts.

What it can always do:

- It signs in with its password, also when *Allow sign-in with email and password* is switched off under *Settings → Single sign-on*.
- It gets the password field on the sign-in page, also when its mail domain is one of the *Domains for single sign-on*.

What cannot happen to it:

- Single sign-on never signs in as this account. An attempt ends with a message that it signs in with its password.
- SCIM can neither create, change, deactivate nor delete it.
- In the user administration it cannot be deactivated or deleted, its address cannot be changed and it cannot lose the role *Administrator*. It is marked *Emergency administrator*.

What this means for you:

- Choose `ADMIN_EMAIL` on purpose. A shared mailbox of the IT team or a dedicated address is common. The address of a person who signs in through single sign-on every day is a poor choice, because that person could then only use the password.
- Give it a long random password and keep it where the people who need it in an emergency find it, for example in the password manager of the team.
- Its sign-ins are in the audit log like all others. Look at them from time to time.
- If you change `ADMIN_EMAIL` later, the role of emergency administrator moves to the new address. The old account stays as a normal user. Run `reset-admin` once to create the new account or to give it a password and the role.

### Lost password

```bash
docker exec -it stellwerk node server/dist/cli.js reset-admin
```

Sign in with the printed password and change it under *Profile*. See [Troubleshooting](./troubleshooting.md) for other ways of being locked out.
