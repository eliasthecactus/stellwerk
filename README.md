# Stellwerk

A self-hosted information security management system (ISMS). One container holds the API, the web app and the database.

![Dashboard](docs/dashboard.jpg)

## What it does

- **Registers**: assets, risks (with a 5×5 matrix, inherent and residual), controls with a statement of applicability, policies, incidents and accidents, suppliers, audits, findings and tasks. ISO/IEC 27001:2022 Annex A (93 controls) is preloaded.
- **Links**: any record can be linked to any other (a control mitigates a risk, a risk affects an asset, an asset is provided by a supplier). Comments, attachments and a change history on every record.
- **Supplier forms with signature**: build questionnaires, send a personal link, and the supplier fills in, signs on screen and submits, without an account. The answers are sealed, so later changes are detected.
- **Workflows**: react to events (record created, status changed, form submitted, date reached, or started by hand) with steps: create a task, ask for approval, send a mail, send a form, set a field, add a comment, call a webhook.
- **Roles and groups**: permissions per register (read, create, edit, delete) are bundled into roles. Roles are given to groups or users. Groups and users can come from Entra ID.
- **Single sign-on**: OpenID Connect (Microsoft Entra ID, Keycloak, Okta, Authentik and others), with group claims.
- **Provisioning**: SCIM 2.0 for users and groups, written against the behaviour of Entra ID.
- **Mail**: SMTP, SMTPS or Exchange Online through Microsoft Graph.
- **API and MCP**: everything the web app does goes through the REST API (OpenAPI 3.1, reference at `/api/docs`). AI assistants connect through the Model Context Protocol at `/mcp`.
- **Audit log**: every change is recorded in a hash chain that can be verified.
- English and German interface, light and dark theme.

| Risk with links | Workflow builder | Signed supplier form |
| --- | --- | --- |
| ![Risk](docs/risk.jpg) | ![Workflow](docs/workflow.jpg) | ![Signed form](docs/signed-form.jpg) |

## Quick start

```bash
docker run -d --name stellwerk -p 8080:8080 -v stellwerk-data:/data \
  -e BASE_URL=http://localhost:8080 -e ADMIN_EMAIL=you@example.com \
  ghcr.io/eliasthecactus/stellwerk:latest
```

```bash
docker logs stellwerk | grep "First start"
```

The log shows the generated administrator password once. Sign in at <http://localhost:8080> and change it under *Profile*.

For production use [docker-compose.yml](docker-compose.yml) as a starting point and put a reverse proxy with TLS in front (or mount a certificate, see below). To look around with example content, start once with `SEED_DEMO=true`.

## Configuration

Environment variables cover what must be known before the first start. Everything else (single sign-on, SCIM, mail, organisation name) is set in the web app under *Settings*.

| Variable | Default | Meaning |
| --- | --- | --- |
| `BASE_URL` | `http://localhost:8080` | Public address. Used in mails, supplier links and the SSO redirect. |
| `ADMIN_EMAIL` | `admin@example.com` | Address of the first administrator, created when the database is empty. |
| `ADMIN_PASSWORD` | random, logged once | Password of the first administrator. |
| `PORT` | `8080` | Listening port. |
| `DATA_DIR` | `/data` | Database, attachments and the secret key. Back this up. |
| `SECRET_KEY` | generated into `DATA_DIR/secret.key` | Protects stored secrets and seals form submissions. At least 32 characters. |
| `TRUST_PROXY` | `false` | Set to `true` behind a reverse proxy, so client addresses are read from `X-Forwarded-For`. |
| `COOKIE_SECURE` | `true` when `BASE_URL` is https | Marks the session cookie as secure. |
| `TLS_CERT`, `TLS_KEY` | | Paths to a certificate and key, to serve HTTPS directly. |
| `SESSION_HOURS` | `12` | Lifetime of a browser session. |
| `MAX_UPLOAD_MB` | `25` | Largest attachment. |
| `SEED_DEMO` | `false` | Loads example records at the first start. |
| `LOG_LEVEL` | `info` | Log detail. Logs are JSON on standard output. |

Health endpoints: `/healthz` (process is up) and `/readyz` (database answers).

### Backup

Everything is in the data volume. *Settings → Download backup* (or `GET /api/admin/backup`) gives a consistent copy of the database while the system runs. Attachments are in `DATA_DIR/files`. Keep `secret.key` with the backup: without it, stored mail and SSO secrets cannot be read and form seals cannot be checked.

## Single sign-on with Entra ID

1. In Entra ID, register an application (*App registrations → New registration*) with the redirect URI shown under *Settings → Single sign-on* (`<BASE_URL>/api/auth/oidc/callback`, type *Web*).
2. Create a client secret.
3. Under *Token configuration*, add the *groups* claim to the ID token (security groups, or groups assigned to the application).
4. In Stellwerk, enter the issuer `https://login.microsoftonline.com/<tenant-id>/v2.0`, the client ID and the secret, and switch it on.

At sign-in, the group IDs in the token are matched with the *external ID* (or the name) of a Stellwerk group, and the memberships follow the token. Give each group its roles under *Groups*. Users who belong to more than about 200 groups get no group list in the token from Entra ID. Use SCIM in that case.

Leave password sign-in on until SSO is tested, so you cannot lock yourself out.

## Provisioning with SCIM

1. Switch on SCIM under *Settings → Provisioning* and create a token.
2. In Entra ID, open the enterprise application → *Provisioning* → *Automatic*. Tenant URL: `<BASE_URL>/scim/v2`. Secret token: the token from step 1.
3. Assign the users and groups that should be provisioned.

Provisioned groups appear under *Groups*, where you give them roles. Users removed in Entra ID are disabled, not erased, so their name stays on the records they touched.

## Mail

*Settings → Mail* offers two ways:

- **SMTP**: host, port, STARTTLS or TLS (SMTPS), optional user and password.
- **Exchange Online**: an app registration with the application permission `Mail.Send` and admin consent. Restrict it to the sender mailbox with an application access policy.

Mails are queued and retried. The outbox with errors is shown on the same page.

## Roles

| Role | Can |
| --- | --- |
| Administrator | Everything, including users and settings |
| ISMS Manager | All registers, forms, workflows, audit log |
| Contributor | Read, create and edit in all registers |
| Auditor | Read everything, including the audit log |
| Employee | Report incidents and accidents (and see their own), read policies, work on tasks |

Create your own roles under *Roles*. A user's permissions are the sum of the roles they hold directly and through groups.

## API and MCP

Create a token under *Profile → API tokens*. It acts with your permissions.

```bash
curl -H "Authorization: Bearer swk_..." "https://isms.example.com/api/records/risks?open=true"
```

The interactive reference is at `/api/docs`, the OpenAPI document at `/api/openapi.json`.

For MCP clients, the endpoint is `<BASE_URL>/mcp` (Streamable HTTP) with the same token:

```bash
claude mcp add --transport http stellwerk https://isms.example.com/mcp --header "Authorization: Bearer swk_..."
```

Tools: `list_modules`, `search_records`, `get_record`, `create_record`, `update_record`, `link_records`, `add_comment`, `isms_overview`, `my_work`, `list_workflows`, `run_workflow`, `list_forms`, `send_form`. Changes made through MCP are marked as such in the audit log.

## Security notes

- Passwords are hashed with scrypt. Sessions are HTTP-only cookies, and browser writes need a custom header, which blocks cross-site request forgery.
- Secrets in the settings are encrypted at rest with a key derived from `SECRET_KEY`.
- Supplier links are random 256-bit tokens, stored only as hashes. A submitted form is sealed with an HMAC over the questions, answers, signer, time and signature image.
- The on-screen signature is a simple electronic signature (name, drawn signature, time, IP address, seal). It is not a qualified electronic signature under ZertES or eIDAS.
- Webhook steps call the URL a workflow manager enters. Give `workflows.manage` only to people you trust with outbound requests from the server.
- The container runs as a non-root user and works with a read-only root filesystem.

## Development

Needs Node.js 22 or newer.

```bash
npm install
```

```bash
ADMIN_PASSWORD=dev-password-123 SEED_DEMO=true npm run dev:server
```

```bash
npm run dev:web
```

The web app runs on <http://localhost:5173> and proxies API calls to the server on port 8080.

```bash
npm test
```

Layout: `server/` (Fastify, SQLite, TypeScript) and `web/` (React, Vite, Tailwind). The registers are defined once in [server/src/modules.ts](server/src/modules.ts). Validation, the API description, the MCP tools and the screens are derived from that file, so a new field or register is a change in one place.

Releases: pushing a tag `v1.2.3` runs the tests, builds the image for amd64 and arm64, pushes it to GHCR and creates a GitHub release.

## About this project

Stellwerk was written with the help of an AI coding assistant (Claude). The code is covered by automated tests, but it has not had an independent security review. Review it against your own requirements before you rely on it.

## License

[MIT](LICENSE)
