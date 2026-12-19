# Backup and restore

A backup is one archive that holds everything needed to bring an instance back. Backups are made while the system runs, by hand or on a schedule, and can be encrypted with a password. This page covers where they go, how to schedule them and how to restore one, in the web app and from the command line.

## What a backup contains

| Content | Included |
| --- | --- |
| The database | Always. A consistent copy, taken while the system runs. It holds the records, users, settings, the audit log and the mail outbox. |
| Attachments (`files/`) | Always. |
| The server certificate and its key (`tls/`) | When the directory exists, which is the case unless the certificate comes from mounted files. An open certificate request and its key are in there too. |
| The secret key (`secret.key`) | When the key lives in the data directory. Not when it is given with `SECRET_KEY`. |
| A manifest | The version of the application, the schema version, the time and the label. |

Not included: the environment variables of the container, certificates mounted through `TLS_CERT` and `TLS_KEY`, and the other backups.

> [!WARNING]
> If you set `SECRET_KEY` as a variable, keep its value somewhere safe outside the instance. The backup does not contain it, and without the same value the stored passwords and API keys in the settings cannot be read after a restore.

### File names

```text
stellwerk-20261218-020000-nightly-1a2b3c.tar.gz
stellwerk-20261218-143012-manual.tar.gz.enc
```

The name holds the date and time (in the time zone of the server) and a label: the name of the schedule with the start of its ID, `manual` for a backup made by hand, `before-restore` for the one made before a restore, and `uploaded` for an uploaded file. Encrypted backups end in `.enc`. Only files with such a name are listed, so do not rename them.

## Where backups go

Backups are written to `BACKUP_DIR`, which is `DATA_DIR/backups` by default. That default is on the same volume as the data: if the volume is lost, the backups are lost with it. Mount a separate location, ideally on another disk or a network share:

```yaml
    environment:
      BACKUP_DIR: /backup
    volumes:
      - stellwerk-data:/data
      - /mnt/backup/stellwerk:/backup
```

The server runs as user 1000 in the container, so the folder must be writable for it:

```bash
sudo chown 1000:1000 /mnt/backup/stellwerk
```

*Settings → Backup* shows the *Backup folder*, its free space and the *Time zone*. It warns when the folder is not writable and when it is on the same disk as the data.

> [!TIP]
> A backup on the same host still does not protect against the loss of that host. Copy the backup folder to another system with the tools you already use for that.

## Backup password

Under *Settings → Backup*, enter a *Backup password* and save the settings with the button at the top of the page. From then on, new backups are encrypted with AES-256-GCM. The key is derived from the password with scrypt.

- Existing backups are not changed. Backups made before the password was set stay unencrypted, and backups made with an older password still need that older password.
- Without a password, a backup contains the secret key and the key of the server certificate in readable form. Protect the backup folder like the data in that case.
- Keep the password somewhere else, for example in a password manager. An encrypted backup cannot be restored without it. If you rebuild an instance from nothing, the saved password is gone with the old instance.

## Schedules

Under *Schedules*, choose *Add schedule*.

| Field | Meaning |
| --- | --- |
| *Name* | Shown in the list and used in the file name. |
| *How often* | *Every hour*, *Every day*, *Every week* or *Every month*. |
| Time | The time of day. For *Every hour*, only the minute counts. |
| *Day* | The weekday, for *Every week*. |
| *Day of the month* | 1 to 28, for *Every month*. |
| *Backups to keep* | 1 to 1000, 7 by default. After a successful run, older backups of this schedule are deleted. |
| *Active* | Switch a schedule off without deleting it. It is then shown as *Paused*. |

Times are in the time zone of the server, which the dialog shows. Set it with the variable `TZ`, for example `TZ=Europe/Zurich`.

How schedules behave:

- The server looks once a minute for schedules that are due. If it was down at the planned time, the backup is made soon after it is back.
- Each schedule only deletes its own backups. Backups made by hand, uploaded ones and the ones made before a restore are never deleted automatically.
- *Run now* runs a schedule at once, including the clean-up.
- Deleting a schedule keeps its backups.
- Several schedules are common, for example one every day that keeps 14 and one every month that keeps 12.

### When a scheduled backup fails

The schedule shows *Last run failed* with the reason, the failure is written to the audit log, and a mail goes to the addresses under *Mail on failure* (separated by commas). Fill that field in and make sure mail works, see [Mail](../admin/mail.md). Save the settings at the top after changing the addresses.

## Backups by hand

In the card *Backups*:

- *Back up now* makes a backup at once.
- *Download* fetches an archive, for example to keep a copy elsewhere.
- *Upload* takes an archive from your computer into the backup folder, for example to move to a new host. The file is checked to be a backup before it is accepted.
- *Delete* removes an archive for good.

Making, downloading, uploading and deleting backups is written to the audit log.

> [!NOTE]
> `GET /api/admin/backup` still returns a copy of the database alone, for scripts that used it. It contains neither attachments nor keys. Use the archives for real backups.

## Restore in the web app

A restore replaces all records, settings, users, attachments and the audit log with the state of the backup. Everybody is signed out.

1. Open *Settings → Backup* and choose *Restore* next to the backup.
2. If the backup is encrypted with another password than the saved one, enter it under *Backup password*. Leave the field empty to use the saved one.
3. Tick *I want to replace the current data with this backup.* and choose *Restore*.

What happens then:

1. The archive is unpacked into a staging folder and checked: the password, that it is a backup of this application, that it does not come from a newer version, and that the database in it is intact. If a check fails, nothing changes and the message says why.
2. The current state is backed up first, with the label `before-restore` (shown as *Before restore*). If that backup cannot be made, nothing is restored.
3. The server process ends. The restart policy of the container starts it again.
4. At the start, before the database is opened, the restored files take the place of the current ones. Then the database is brought to the schema of the running version, all sessions are ended and the restore is written to the audit log.
5. The browser takes you to the sign-in page when the server is back.

> [!WARNING]
> The container needs a restart policy such as `restart: unless-stopped`. Without one it stays stopped after step 3. Start it again by hand in that case (`docker start stellwerk`), the restore is applied at that start.

### Undoing a restore

- The backup made in step 2 is in the list. Restore it to go back.
- The previous files are also kept in `DATA_DIR/_before-restore` until the next start after the restore.

### What is replaced

Only what the backup contains is replaced. The database always is. The attachments, the secret key and the server certificate are replaced when they are in the backup. A backup made with `SECRET_KEY` set carries no secret key: the restore warns about that, and the instance must run with the same `SECRET_KEY`.

A backup from an older version can be restored: the database is upgraded at the start. A backup from a newer version is refused with a message that names that version and asks you to update this installation first.

## Restore with the command line

Use the command line when the web app is not reachable. The commands run inside the container.

```bash
docker exec stellwerk node server/dist/cli.js backup
docker exec stellwerk node server/dist/cli.js list-backups
docker exec stellwerk node server/dist/cli.js restore stellwerk-20261218-020000-nightly-1a2b3c.tar.gz --password 'your backup password'
docker restart stellwerk
```

`restore` does the same checks as the web app, backs up the current state first and stages the restore. It is applied when the container restarts. All options are described in [Command line](./command-line.md).

## Moving to a new host or recovering from nothing

1. Start a new instance with the same image version or a newer one, with its own empty data volume and the backup folder mounted. If the old instance used `SECRET_KEY`, set the same value.
2. Put the backup file into the backup folder of the new instance, under its original name. Or sign in to the new instance and use *Upload* under *Settings → Backup*.
3. Restore it, in the web app or with the command line:

```bash
docker exec stellwerk node server/dist/cli.js restore stellwerk-20261218-020000-nightly-1a2b3c.tar.gz --password 'your backup password'
docker restart stellwerk
```

4. Sign in with an account from the backup. The users of the fresh instance are gone, including the administrator password from its first start. Keep `ADMIN_EMAIL` the same as on the old instance, so the same account stays the emergency administrator.

The backup password itself is a setting inside the backup. After the restore, the instance uses the password that was saved when the backup was made.

## Test your backups

A backup that was never restored is a hope, not a backup. Restore one into a separate test instance from time to time (another container, another volume, another port) and check that records, attachments and sign-in work.
