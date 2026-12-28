# Troubleshooting

Common problems when installing and running Stellwerk, with their cause and what to do. Start with the logs: most problems leave a clear line there.

## Where the logs are

The server writes its log as JSON lines to standard output. Docker collects it:

```bash
docker logs stellwerk
docker logs -f --since 10m stellwerk
docker compose logs -f stellwerk
```

- Set `LOG_LEVEL=debug` for more detail and restart the container. The default is `info`.
- The headers `Authorization` and `Cookie` are left out of the log.
- What people did in the application is not in this log but in the *Audit log* in the navigation, see [Audit log](../admin/audit-log.md).
- Mails that could not be sent are listed with their error under *Settings → Mail*, in the card *Outbox*.
- The state of the last run of every backup schedule is under *Settings → Backup*.

Two quick checks from the host:

```bash
docker ps --filter name=stellwerk
curl -k https://localhost:8080/readyz
```

`docker ps` shows `healthy` when the process answers. `/readyz` answers with the version when the database works.

## The page does not open

| Symptom | Cause | What to do |
| --- | --- | --- |
| `http://...:8080` gives no answer or an empty reply. | The server only speaks HTTPS. | Use `https://`. |
| The browser warns about the certificate. | The self-signed certificate is in use. | Accept it for a test. For daily use install a certificate or use a reverse proxy, see [HTTPS](./https.md). |
| The reverse proxy answers with a gateway error. | The proxy talks plain HTTP to the container, or refuses its self-signed certificate. | Point the proxy at `https://` and tell it to accept the certificate, see [Reverse proxy](./reverse-proxy.md). |
| The container restarts again and again. | The server stops at the start. | Read `docker logs stellwerk`. Typical causes are below. |

### The container does not start

- **The data directory is not writable.** The server runs as user 1000. For a bind mount: `sudo chown -R 1000:1000 /path/to/data`.
- **`TLS_CERT` or `TLS_KEY` cannot be read.** The paths must exist inside the container and be readable for user 1000. Check the mount and the permissions of the files.
- **A schema change failed after an upgrade.** The log shows the database error. Go back to the previous image and restore the backup from before the upgrade, see [Upgrading](./upgrading.md).

## Certificate warning

A warning in the browser means the certificate was not issued by an authority the browser trusts, or not for the name in the address bar.

- With the self-signed certificate the warning is expected. Replace the certificate under *Settings → Certificates → Server certificate*, mount one with `TLS_CERT` and `TLS_KEY`, or put a reverse proxy in front.
- If the page *Server certificate* says *The certificate is not made for {host}, the name you use right now*, set `BASE_URL` to the address people use or add the name to `TLS_HOSTNAMES`, and restart. A self-signed certificate is then made again with the new names. An own certificate has to be issued again with the right names.
- If an own certificate shows *Expired*, install a new one. If you cannot wait, *Back to self-signed* gives you a valid self-signed one at once.
- A certificate of an internal authority only works in browsers that trust that authority. That is a matter of the devices, not of Stellwerk.

Behind a reverse proxy, the browser sees the certificate of the proxy. A warning then comes from the proxy.

## Lost administrator password

Set a new password for the emergency administrator, the account in `ADMIN_EMAIL`:

```bash
docker exec -it stellwerk node server/dist/cli.js reset-admin
```

The command prints a new random password. It also enables the account, gives it the role *Administrator* and ends its sessions. See [Command line](./command-line.md).

### The password of the first start is not in the log

The line `First start: created administrator ...` appears only once, at the start that created the database, and only when `ADMIN_PASSWORD` was not set.

- With `ADMIN_PASSWORD` set, that value is the password and nothing is logged.
- If the container was recreated since, its old log is gone. The data in the volume is still there.
- `ADMIN_PASSWORD` has no effect on a database that already has users.

In all these cases, use `reset-admin`.

## Locked out

| Situation | Way back in |
| --- | --- |
| Single sign-on is down or misconfigured, and sign-in with a password is switched off. | The emergency administrator still signs in with its password: enter the address from `ADMIN_EMAIL` on the sign-in page. Fix the settings under *Settings → Single sign-on*. |
| Nobody knows the password of the emergency administrator. | `reset-admin`, see above. |
| The emergency administrator was disabled or lost its role in an older state of the data. | `reset-admin` enables it and gives it the role *Administrator* again. |
| The sign-in is refused with status 429 (too many requests). | Sign-in is limited to 10 attempts in 5 minutes per client address. Wait five minutes. If this hits many people at once, see "Wrong client address behind a proxy". |
| An access rule keeps you out: the browser shows "Not available from this network", or the API answers 403 with `Access from this network is not allowed`. | Run `access-off` in the container and restart it, or start the container with `ACCESS_CONTROL=off`. Then correct the rules. See [Access control](../admin/access-control.md) and [Command line](./command-line.md). |
| Your own account is disabled or has no roles. | Another administrator changes it under *Users*. If there is none, use the emergency administrator. |

## Mails are not sent

Open *Settings → Mail* and look at the card *Outbox*. It lists the last 100 mails with their state and the last error.

| State | Meaning |
| --- | --- |
| `queued` | Waiting to be sent, or waiting for the next attempt. The outbox is worked through every 15 seconds. |
| `sent` | Handed over to the mail server. |
| `failed` | Given up after five attempts. The error is shown next to the recipient. |

What to check:

1. **Is a transport chosen?** While no mail transport is set, mails stay `queued` and nothing is tried. They are sent once a transport is configured.
2. **Send a test.** Enter your address under *Send test mail* and choose the button. The error of the mail server is shown at once.
3. **Read the error in the outbox.** Typical causes are a wrong host or port, wrong credentials, a sender address the server does not accept, or a firewall between the container and the mail server.
4. **Certificate errors.** If the mail server uses a certificate of an internal authority, upload its root certificate under *Settings → Certificates*. *Check a connection* on that page shows what the server sends. See [Certificates](../admin/certificates.md).
5. **Exchange Online.** The app registration needs the application permission `Mail.Send` with admin consent, and an application access policy must allow the sender mailbox.
6. **The mail was sent but did not arrive.** `sent` means the mail server accepted it. Look in the spam folder and in the message trace of the mail server.

The links in mails are built from `BASE_URL`. If they point to `localhost` or to a wrong host, correct that variable and restart.

People only get a mail about work assigned to them when they did not assign it to themselves and have not switched that mail off under *Profile*. More in [Mail](../admin/mail.md).

## Single sign-on is not reachable

| Message on the sign-in page | Cause | What to do |
| --- | --- | --- |
| *Single sign-on is not reachable right now. Try again later.* | The server could not load the configuration of the identity provider from `<issuer>/.well-known/openid-configuration`. | Check the *Issuer* under *Settings → Single sign-on*, that the container can reach it (DNS, firewall, outgoing proxy), and its certificate. For an internal identity provider, upload the root certificate under *Settings → Certificates*. The log has a line *Identity provider not reachable* with the reason. |
| *The sign-in attempt expired. Please try again.* | The sign-in at the identity provider took longer than 10 minutes, or the browser did not send the cookie of the attempt back. | Try again. Make sure people use the address in `BASE_URL` and not another name for the same server. |
| An error of the identity provider about the redirect URI. | The redirect URI registered there differs from `<BASE_URL>/api/auth/oidc/callback`. | Register exactly the address shown under *Settings → Single sign-on*. Correct `BASE_URL` if it is wrong. |
| *Your account has not been set up in this application yet* | The user does not exist and *Create users at their first sign-in* is off. | Create the user, provision it with SCIM, or switch the option on. |
| *Your account is disabled* | The user was deactivated here or through SCIM. | Enable the user again under *Users*, or in the identity provider if SCIM manages it. |
| A message that the address is the emergency administrator and signs in with its password. | Somebody tried to sign in through single sign-on with the address in `ADMIN_EMAIL`. | That account only uses its password. Use another account for daily work. |

While single sign-on is broken, the emergency administrator signs in with its password and can correct the settings. The log has a line *OIDC sign-in failed* with the reason for every failed attempt. More in [Single sign-on](../admin/single-sign-on.md).

## Wrong client address behind a proxy

Symptoms: the audit log shows the address of the proxy for every entry, signed forms carry the address of the proxy, or the sign-in is blocked with status 429 for many people at once, because they all share one rate limit.

1. Set `TRUST_PROXY=true` and restart the container.
2. Make sure the proxy sends `X-Forwarded-For` with the address of the client. Caddy and Traefik do. nginx needs `proxy_set_header X-Forwarded-For $remote_addr;`.
3. If proxies are defined under *Settings → Access*, only those are trusted and `TRUST_PROXY` is ignored. Check that the address the proxy connects from is in that list. With Docker this is often an address of a Docker network, not the address of the host. See [Access control](../admin/access-control.md).
4. Sign in again and look at the newest entry in the *Audit log*.

If the audit log shows an address that a client can choose freely, the proxy passes the header of the client on. See [Reverse proxy](./reverse-proxy.md).

## Uploads fail

| Symptom | Cause | What to do |
| --- | --- | --- |
| *The file is larger than {n} MB* | The limit of Stellwerk. | Raise `MAX_UPLOAD_MB` and restart. |
| An error page of the proxy with status 413. | The limit of the reverse proxy. | Raise it, in nginx with `client_max_body_size`. |
| The upload of a backup stops. | The limit or the timeout of the proxy. | Copy the file into the backup folder on the host instead, under its original name. |

## Backups fail

- **The folder is not writable.** *Settings → Backup* says so. Mount a volume at `BACKUP_DIR` and make it writable for user 1000: `sudo chown 1000:1000 /mnt/backup/stellwerk`.
- **The disk is full.** The page shows the free space. Lower *Backups to keep* or delete old backups.
- **A schedule shows *Last run failed*.** The reason is shown with it and is in the audit log. Addresses under *Mail on failure* get a mail.
- **A backup file is not in the list.** Only files named like `stellwerk-20261218-020000-nightly-1a2b3c.tar.gz` (or with `.enc` at the end) are listed. A renamed file is ignored.
- **Schedules run at the wrong hour.** Times are in the time zone of the server. Set `TZ`, for example `TZ=Europe/Zurich`.
- **Something is overdue a few hours too late, or a date of today is refused after midnight.** Days are counted on the clock of the server as well. Without `TZ` that is UTC, where a day begins at 01.00 or 02.00 Swiss time.

## A restore did not apply

A restore is staged first and applied when the server starts the next time.

| Symptom | Cause | What to do |
| --- | --- | --- |
| After a restore in the web app, the server does not come back. | The container has no restart policy and stayed stopped. | `docker start stellwerk`. The restore is applied at that start. Add `restart: unless-stopped`. |
| After `restore` on the command line, the old data is still there. | The container was not restarted. | `docker restart stellwerk`. |
| *This backup is encrypted. Enter its password.* | The backup is encrypted and no password is saved or given. | Give the password in the dialog, or with `--password`. |
| *The password is wrong, or the backup was changed or damaged.* | The password does not match this backup, or the file is damaged. | Use the password that was set when the backup was made. Try another backup. |
| A message that the backup comes from a newer version. | The backup was made by a newer version than the one running. | Upgrade this installation first, then restore. |
| *The current state could not be backed up first, so nothing was restored* | The backup of the current state failed, usually because the backup folder is full or not writable. | Fix the folder. On the command line, `--no-safety-backup` skips that backup. |
| Sign-in works, but connections (mail, single sign-on, integrations) fail after the restore. | The secret key differs from the one the backup was made with, so stored secrets cannot be read. | Run the instance with the same `SECRET_KEY` as before, or enter the secrets again in the settings. |

To see what happened, read the log of the start:

```bash
docker logs stellwerk | grep -i restor
```

- `Restored the backup ...` means the restore was applied. The audit log then has an entry `backup.restored`.
- `A staged restore has no database. It is skipped.` means the staged files were incomplete. Stage the restore again.

After a restore everybody has to sign in again, with the accounts and passwords of the restored state. To undo a restore, restore the backup labelled *Before restore*. See [Backup and restore](./backup-and-restore.md).

## Stored passwords and keys stopped working

If mail, single sign-on, integrations and the AI assistant all fail at once after a move or a change of the configuration, the secret key has probably changed. This happens when `SECRET_KEY` was added, removed or changed, or when `secret.key` in the data directory was lost.

- Go back to the previous key if you still have it.
- Otherwise enter the secrets again under *Settings*. Seals of forms and acknowledgements that were made with the old key no longer verify.

A `SECRET_KEY` shorter than 32 characters is ignored, and the key in the data directory is used instead. See [Configuration](./configuration.md).

## Still stuck

Collect the version (`/readyz`), the relevant lines of `docker logs stellwerk` and what you did, and open an issue in the repository on GitHub. Remove addresses, names and secrets from the log before you post it.
