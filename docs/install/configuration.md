# Configuration

Environment variables cover what the server must know before it starts: its address, where the data lives and how it is reached. Everything else is set in the web app under *Settings* and stored in the database.

## How variables are read

- Variables are read once, when the server starts. Restart the container after a change.
- Switches (`TRUST_PROXY`, `ACCESS_CONTROL`, `COOKIE_SECURE`, `SEED_DEMO`) are on with `1`, `true`, `yes` or `on`, in any case. Any other value, such as `off`, switches them off. An empty value uses the default.
- In Docker Compose, write switches in quotes (`TRUST_PROXY: "true"`), so YAML passes them on as text.

## Address and sign-in

| Variable | Default | Meaning |
| --- | --- | --- |
| `BASE_URL` | `https://localhost:8080` (with the value of `PORT`) | Public address of the instance, without a path. Used for links in mails, supplier and acknowledgement links, the single sign-on redirect (`<BASE_URL>/api/auth/oidc/callback`), the SCIM address (`<BASE_URL>/scim/v2`) and as a name in the self-signed certificate. A slash at the end is removed. |
| `ADMIN_EMAIL` | `admin@example.com` | Address of the first administrator, created when the database has no users. It stays the emergency administrator, see [Command line](./command-line.md). |
| `ADMIN_PASSWORD` | random, logged once | Password of the first administrator. Only used when that account is created. |
| `SESSION_HOURS` | `12` | Lifetime of a browser session in hours. After that, people sign in again. |
| `COOKIE_SECURE` | `true` when `BASE_URL` is not set or starts with `https://` | Marks the session cookie as secure, so browsers send it over HTTPS only. It also switches the `Strict-Transport-Security` header on. Leave it alone unless you know why you change it. |

> [!WARNING]
> Set `BASE_URL` to the address people really use, for example `https://stellwerk.example.com`. With a wrong value, links in mails lead nowhere and single sign-on fails, because the redirect address does not match the one registered with the identity provider.

## Network

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8080` | Listening port. The server speaks HTTPS on it. |
| `HOST` | `0.0.0.0` | Address the server listens on. |
| `TRUST_PROXY` | `false` | Set to `true` behind a reverse proxy, so client addresses are read from `X-Forwarded-For`. Ignored as soon as proxies are listed under *Settings → Access*: then only those are believed. See [Reverse proxy](./reverse-proxy.md). |
| `ACCESS_CONTROL` | `on` | Set to `off` to stop the [access rules](../admin/access-control.md) from being enforced. The way back in after a lockout. Remove it again once the rules are corrected. |
| `MAX_UPLOAD_MB` | `25` | Largest attachment in megabytes. |

## HTTPS

| Variable | Default | Meaning |
| --- | --- | --- |
| `TLS_CERT` | | Path to a mounted certificate in PEM format, with its chain. |
| `TLS_KEY` | | Path to the key of that certificate. Both variables must be set, one alone is ignored. Mounted files take precedence over the certificate from the settings. |
| `TLS_HOSTNAMES` | | More names or IP addresses for the self-signed certificate, separated by commas. |
| `TLS_ORGANIZATION` | `Stellwerk` | Organisation name in the subject of the self-signed certificate. |
| `NODE_EXTRA_CA_CERTS` | | Path to a PEM file with certificate authorities that outgoing connections should trust. This is a variable of Node.js. The usual way is to upload them in the web app, see [Certificates](../admin/certificates.md). |

Details are in [HTTPS](./https.md).

## Storage

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATA_DIR` | `/data` in the image | Database, attachments, the secret key and the server certificate. Outside the image, for example in development, the default is `./data`. |
| `DB_FILE` | `DATA_DIR/stellwerk.db` | Path of the database file. There is rarely a reason to change it. |
| `BACKUP_DIR` | `DATA_DIR/backups` | Where backups go. Mount a separate volume there, see [Backup and restore](./backup-and-restore.md). |
| `BACKUP_PASSWORD` | | Only read by the `restore` command of the command line tool, as an alternative to `--password`. The password that encrypts new backups is set in the web app. |
| `SECRET_KEY` | generated into `DATA_DIR/secret.key` | Protects stored secrets and seals form submissions and acknowledgements. At least 32 characters. |
| `TZ` | time zone of the container, usually UTC | The clock of the server, for example `Europe/Zurich`. It decides which day it is, and with that what is due, overdue or expired and where the days of a report begin and end. Backup schedules, reminder mails and the time in backup file names follow it too. |

> [!WARNING]
> A `SECRET_KEY` shorter than 32 characters is ignored without a message, and the key in `DATA_DIR/secret.key` is used instead. If you change the key of an instance that already holds data, stored passwords and API keys in the settings can no longer be read, and existing seals no longer verify. Choose one way at the start (the generated file or the variable) and keep it.

## Logging and other

| Variable | Default | Meaning |
| --- | --- | --- |
| `LOG_LEVEL` | `info` | Log detail: `trace`, `debug`, `info`, `warn`, `error` or `fatal`. Logs are JSON on standard output. |
| `SEED_DEMO` | `false` | Loads example records once, see [Installation](./installation.md). |

The image sets three more variables that you normally leave alone: `NODE_ENV=production`, `WEB_DIR=/app/web/dist` (where the built web app lies) and `APP_VERSION` (the version shown by `/readyz`).

## Example

```yaml
    environment:
      BASE_URL: https://stellwerk.example.com
      ADMIN_EMAIL: admin@example.com
      TRUST_PROXY: "true"
      BACKUP_DIR: /backup
      TZ: Europe/Zurich
      MAX_UPLOAD_MB: "50"
```

## What is configured in the web app

Everything below is under *Settings* in the navigation. It needs the permission `admin.settings`, which the role *Administrator* has. Changes take effect without a restart.

| Tab | What you set there | More |
| --- | --- | --- |
| *General* | *Organisation name* and *Default language*. | |
| *Branding* | Product name, logos and accent colour. | [Branding](../admin/branding.md) |
| *Single sign-on* | OpenID Connect: issuer, client, group claim, *Domains for single sign-on*, and whether sign-in with email and password is allowed. | [Single sign-on](../admin/single-sign-on.md) |
| *Provisioning (SCIM)* | SCIM for users and groups, and its tokens. | [SCIM](../admin/scim.md) |
| *Mail* | SMTP or Exchange Online, the sender address, a test mail and the outbox. | [Mail](../admin/mail.md) |
| *AI assistant* | Provider, address, model and API key. | [AI assistant](../admin/ai.md) |
| *Integrations* | d.3, TOPdesk, Microsoft 365 and HTTP connections. | [Integrations](../admin/integrations.md), [HTTP connections](../admin/http-connections.md) |
| *Certificates* | The server certificate, and the certificate authorities that outgoing connections trust. | [HTTPS](./https.md), [Certificates](../admin/certificates.md) |
| *Access* | Trusted reverse proxies, networks, and the rules for which network may reach which part of the server. | [Access control](../admin/access-control.md) |
| *Backup* | Backup password, schedules, the list of backups and restore. | [Backup and restore](./backup-and-restore.md) |

Which reverse proxies are trusted and what each network may reach is also set in the web app, see [Access control](../admin/access-control.md).

Users, groups and roles, registers and fields, and the audit log have their own pages in the navigation: see [Users, groups and roles](../admin/users-groups-roles.md), [Registers and fields](../admin/registers-and-fields.md) and [Audit log](../admin/audit-log.md).

Secrets that you enter in the settings (passwords, client secrets, API keys, the backup password) are stored encrypted with a key derived from the secret key.
