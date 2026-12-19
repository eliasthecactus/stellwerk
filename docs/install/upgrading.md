# Upgrading

An upgrade is a new image on the same data volume. The server brings the database to the new schema when it starts, so there is no separate migration step. This page describes the image tags, the steps and how to go back.

## Image tags

Every release is published to `ghcr.io/eliasthecactus/stellwerk` for `linux/amd64` and `linux/arm64` with three tags. For the release `v0.7.0` these are:

| Tag | Points to | Use it when |
| --- | --- | --- |
| `0.7.0` | Exactly this release. It never changes. | You want to decide yourself when to upgrade. Recommended for production. |
| `0.7` | The newest release of the 0.7 line. | You want patch releases without changing the tag. |
| `latest` | The newest release. | You try the application out. |

The tags have no leading `v`. Releases and their notes are on the releases page of the repository on GitHub.

To see which version runs:

```bash
curl -k https://localhost:8080/readyz
```

```json
{"status":"ready","version":"0.7.0"}
```

## Before you upgrade

1. Read the release notes of every version between yours and the new one.
2. Make a backup and check that it is in the list. Under *Settings → Backup* choose *Back up now*, or run:

```bash
docker exec stellwerk node server/dist/cli.js backup
```

3. If you use an encrypted backup, make sure you know the backup password.
4. Plan a short interruption. The application is not reachable while the container restarts.

> [!WARNING]
> Do not skip the backup. The upgrade changes the database, and the backup is the only supported way back to the previous version.

## Upgrade with Docker Compose

Set the new tag in `docker-compose.yml`:

```yaml
    image: ghcr.io/eliasthecactus/stellwerk:0.7.0
```

Then pull the image and recreate the container:

```bash
docker compose pull
docker compose up -d
docker compose logs -f stellwerk
```

With the tag `latest` or `0.7`, the file stays as it is and the same three commands fetch the newest image.

## Upgrade with docker run

A container cannot change its image, so remove it and start a new one with the same volumes and variables. The data is in the volume, not in the container.

```bash
docker pull ghcr.io/eliasthecactus/stellwerk:0.7.0
docker stop stellwerk
docker rm stellwerk
docker run -d --name stellwerk --restart unless-stopped -p 8080:8080 \
  -v stellwerk-data:/data -v /mnt/backup/stellwerk:/backup \
  -e BASE_URL=https://stellwerk.example.com -e ADMIN_EMAIL=admin@example.com \
  -e BACKUP_DIR=/backup \
  ghcr.io/eliasthecactus/stellwerk:0.7.0
```

> [!WARNING]
> Use `docker rm` without `-v`, and with Compose never `docker compose down -v`. The option `-v` deletes volumes.

## What happens at the start

1. A staged restore is applied, if there is one.
2. The database is brought to the schema of the new version. The server keeps a list of numbered schema changes and records in the database which ones were applied. At the start it applies the missing ones in order, each in its own transaction. If one fails, that change is rolled back and the server does not start.
3. Built-in content that the new version adds (for example a new framework, new report types or new permissions for the built-in roles) is loaded.
4. The server starts to listen.

You can skip versions: all missing schema changes are applied in one start.

## After the upgrade

- `curl -k https://localhost:8080/readyz` shows the new version.
- Sign in. Sessions survive an upgrade, so people normally stay signed in.
- Reload the web app in the browser once, so it loads the new version of the interface.
- Look at the log for errors: `docker logs stellwerk`.

## Going back

An older version does not know the schema of a newer one, and there are no downward migrations. To go back, restore the backup you made before the upgrade, on the old image:

1. Stop the container and start it again with the old image tag.
2. Restore the backup from before the upgrade:

```bash
docker exec stellwerk node server/dist/cli.js list-backups
docker exec stellwerk node server/dist/cli.js restore stellwerk-20261219-091500-manual.tar.gz
docker restart stellwerk
```

What was entered after that backup is lost. A backup that was made by the newer version cannot be restored on the older one: the restore refuses it and asks you to update first.

> [!NOTE]
> If the old version does not start at all on the upgraded database, start it with an empty data volume and the same backup folder, then restore the backup there. See [Backup and restore](./backup-and-restore.md).

## Automatic upgrades

Tools that watch a tag and replace the container work with Stellwerk, because the upgrade needs nothing but a restart on the new image. Combine them with a daily backup schedule, so there is always a recent backup from before an upgrade, and prefer a tag such as `0.7` over `latest` if you want to read the notes of larger releases first.
