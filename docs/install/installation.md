# Installation

Stellwerk runs as one container that holds the API, the web app and the database (SQLite). This page takes you from an empty host to a signed-in administrator and explains what ends up in the data volume.

## Requirements

- A host that runs Linux containers, with Docker or another OCI runtime. The image is built for `linux/amd64` and `linux/arm64`.
- One persistent volume for the data, mounted at `/data`.
- A second location for backups, ideally on another disk or a network share (see [Backup and restore](./backup-and-restore.md)).
- A host name for the instance, for example `stellwerk.example.com`. It goes into `BASE_URL` and is used in mails, supplier links, the single sign-on redirect and the self-signed certificate.
- Port `8080` of the container, reachable directly or through a reverse proxy. The server only speaks HTTPS on that port (see [HTTPS](./https.md)).

There is no external database, cache or queue to set up. Outgoing connections are only needed for what you configure later: mail, single sign-on, integrations and the AI assistant.

## Quick start with docker run

```bash
docker run -d --name stellwerk -p 8080:8080 -v stellwerk-data:/data \
  -e BASE_URL=https://localhost:8080 -e ADMIN_EMAIL=you@example.com \
  ghcr.io/eliasthecactus/stellwerk:latest
```

Read the generated administrator password from the log:

```bash
docker logs stellwerk | grep "First start"
```

Open `https://localhost:8080` and sign in with the address from `ADMIN_EMAIL` and that password. The browser warns about the certificate, because the server made a self-signed one at the first start. [HTTPS](./https.md) explains how to replace it.

> [!NOTE]
> There is no plain HTTP port. `http://localhost:8080` does not answer, use `https://`.

## Docker Compose

For production, start from the `docker-compose.yml` in the repository. This version uses the example address of this documentation:

```yaml
services:
  stellwerk:
    image: ghcr.io/eliasthecactus/stellwerk:latest
    restart: unless-stopped
    ports:
      # Only this host reaches the port: the reverse proxy in front of it.
      - "127.0.0.1:8080:8080"
    environment:
      # Public address of the instance. Used in mails, supplier links and single sign-on.
      BASE_URL: https://stellwerk.example.com
      ADMIN_EMAIL: admin@example.com
      # Without ADMIN_PASSWORD a random password is printed to the log on first start.
      # ADMIN_PASSWORD: change-me-please
      # Your time zone. It decides when a day begins, and with that what is due or overdue, and when backups and
      # reminder mails go out. Without it the server counts in UTC.
      TZ: Europe/Zurich
      # Only with a reverse proxy in front, and only while nobody else reaches the port.
      TRUST_PROXY: "true"
      BACKUP_DIR: /backup
    volumes:
      - stellwerk-data:/data
      - ./backup:/backup
    read_only: true
    tmpfs:
      - /tmp
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL

volumes:
  stellwerk-data:
```

```bash
docker compose up -d
docker compose logs stellwerk | grep "First start"
```

What the settings do:

| Setting | Why |
| --- | --- |
| `restart: unless-stopped` | A restore ends the server process so that the restore is applied at the next start. Without a restart policy the container stays stopped. |
| `BASE_URL` | The public address. Set it before the first start, see [Configuration](./configuration.md). |
| `TZ` | Your time zone. It decides when a day begins, and with that what is due or overdue, and when backups and reminder mails go out. Without it the server counts in UTC. |
| `127.0.0.1:8080:8080` | The port is open to this host only, where the reverse proxy runs. With a proxy on another host, publish the port to that host only. Without a proxy, write `8080:8080` and remove `TRUST_PROXY`. |
| `TRUST_PROXY: "true"` | Only with a reverse proxy in front. Remove the line when browsers reach the container directly: with it, anybody who reaches the port can claim any client address. See [Reverse proxy](./reverse-proxy.md). |
| `BACKUP_DIR` and `./backup:/backup` | Backups go to their own mount, so a lost data volume does not take them with it. |
| `read_only`, `tmpfs`, `no-new-privileges`, `cap_drop` | The container works with a read-only root filesystem and without Linux capabilities, see [Security](./security.md). |

> [!WARNING]
> The server runs as user 1000 in the container. A bind mount such as `./backup` must be writable for that user: `sudo chown 1000:1000 ./backup`. Named volumes such as `stellwerk-data` need no change.

## First start

At the first start the server:

1. creates the database and brings it to the current schema;
2. creates `secret.key` in the data directory, unless `SECRET_KEY` is set;
3. makes a self-signed certificate, unless a certificate is mounted;
4. loads the built-in content: the registers, the roles, ISO/IEC 27001:2022 Annex A with its 93 controls and the built-in frameworks;
5. creates the first administrator with the address in `ADMIN_EMAIL`.

### The administrator password

If `ADMIN_PASSWORD` is not set, the server generates a random password and writes it to the log once:

```text
First start: created administrator admin@example.com with password ...
Sign in and change it. This message is shown only once.
```

The line is written as a warning, so it is also visible with `LOG_LEVEL=warn`. With `ADMIN_PASSWORD` set, nothing is logged and that value is the password.

After signing in, change the password under *Profile* in the card *Change password*. A new password needs at least 10 characters.

The administrator is only created while the database has no users. Changing `ADMIN_EMAIL` or `ADMIN_PASSWORD` later does not change the existing account. If the password is lost, see [Command line](./command-line.md).

> [!NOTE]
> The account in `ADMIN_EMAIL` stays the emergency administrator: it can always sign in with its password, also when single sign-on is the only sign-in method for everybody else. Use a mailbox that you control and a strong password.

## Demo data

To look around with example content, start once with `SEED_DEMO=true`:

```bash
docker run -d --name stellwerk-demo -p 8080:8080 -v stellwerk-demo:/data \
  -e BASE_URL=https://localhost:8080 -e ADMIN_EMAIL=you@example.com \
  -e SEED_DEMO=true \
  ghcr.io/eliasthecactus/stellwerk:latest
```

The server then adds example assets, risks, suppliers, incidents, policies, an audit with a finding, tasks and links between them, and example content for control testing, frameworks, KPIs and acknowledgements. They are added once and are owned by the first user. Removing `SEED_DEMO` later does not remove them, so use a separate volume for a demo and not the one of your production instance.

## Health endpoints

Both endpoints answer without signing in, over HTTPS.

| Endpoint | Meaning | Answer |
| --- | --- | --- |
| `/healthz` | The process is up. | `{"status":"ok"}` |
| `/readyz` | The database answers. | `{"status":"ready","version":"..."}` |

```bash
curl -k https://localhost:8080/readyz
```

`-k` skips the certificate check and is only needed with the self-signed certificate. The image has a Docker health check that calls `/healthz` every 30 seconds, so `docker ps` shows the container as `healthy`.

## What lives in the data volume

Everything the instance needs to keep is in `DATA_DIR`, which is `/data` in the image.

| Path | Content |
| --- | --- |
| `stellwerk.db` | The SQLite database: records, users, settings, the audit log, the mail outbox. The files `stellwerk.db-wal` and `stellwerk.db-shm` next to it belong to it. |
| `files/` | Attachments. |
| `secret.key` | The secret key that protects stored secrets and seals form submissions. It is not created when `SECRET_KEY` is set. |
| `tls/` | The server certificate and its key (`server.crt`, `server.key`, `state.json`) and an open certificate request (`pending.csr`, `pending.key`, `pending.json`). |
| `backups/` | Backups, only when `BACKUP_DIR` is not set. |
| `_backup/`, `_restore/`, `_restore.json`, `_restored.json` | Working files of a running backup or a staged restore. They are removed again. |
| `_before-restore/` | The data as it was before the last restore. It is removed at the next start after the restore. |

> [!WARNING]
> Do not copy `stellwerk.db` on its own from a running instance as a backup. Use the backups of the application, which take a consistent copy and include the attachments, the key and the certificate.

## Next steps

- Give the server a certificate that browsers trust, or put a proxy in front: [HTTPS](./https.md), [Reverse proxy](./reverse-proxy.md).
- Add a backup schedule and a backup password: [Backup and restore](./backup-and-restore.md).
- Set up mail and sign-in: [Mail](../admin/mail.md), [Single sign-on](../admin/single-sign-on.md).
- Add people and give them roles: [Users, groups and roles](../admin/users-groups-roles.md).
