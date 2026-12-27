# Stellwerk

A self-hosted information security management system (ISMS). One container holds the API, the web app and the database.

**Documentation: <https://eliasthecactus.github.io/stellwerk/>**, and inside the web app under *Documentation*. The pages are in [docs/](docs/index.md).

![Dashboard](docs/dashboard.jpg)

## What it does

- **Registers**: assets, risks with a 5×5 matrix, controls with a statement of applicability, policies, incidents, suppliers, audits, findings and tasks. ISO/IEC 27001:2022 Annex A is preloaded. Add fields or registers of your own.
- **Evidence**: every control gets a test plan. Each test result is dated evidence that expires.
- **Frameworks**: the Swiss IKT-Minimalstandard 2023, ISO/IEC 27001 Annex A, NIS 2 and the Swiss Data Protection Act side by side, and frameworks of your own.
- **Risk, continuity and data protection**: an own risk method with a threat catalogue, continuity plans with exercises, the register of processing activities and DPIAs.
- **Document control and acknowledgement**: policies are drafted, reviewed, approved and published as versions that cannot change, and people confirm them.
- **Training, access reviews and vulnerabilities**: campaigns with sealed decisions, and deadlines by severity.
- **KPIs and reports**: figures by hand or computed from the registers, TOPdesk, Microsoft 365 or any HTTP API. Reports in the browser, as PDF and as PowerPoint.
- **Forms and workflows**: questionnaires that suppliers sign without an account, and steps that react to events.
- **Gap check and AI**: fixed rules name what is missing. An optional AI assistant drafts text, reviews records and answers questions.
- **People and access**: roles and groups, single sign-on, SCIM, a second factor, and network access rules per area.
- **API and MCP**: everything is available through the REST API, and to AI assistants through MCP.
- **Audit log**: every change is recorded in a hash chain that can be verified.

The full list is in [Features](docs/features.md).

| Risk with links | Workflow builder | Signed supplier form |
| --- | --- | --- |
| ![Risk](docs/risk.jpg) | ![Workflow](docs/workflow.jpg) | ![Signed form](docs/signed-form.jpg) |

## Quick start

```bash
docker run -d --name stellwerk -p 8080:8080 -v stellwerk-data:/data \
  -e BASE_URL=https://localhost:8080 -e ADMIN_EMAIL=you@example.com \
  ghcr.io/eliasthecactus/stellwerk:latest
```

```bash
docker logs stellwerk | grep "First start"
```

The log shows the generated administrator password once (lost it? see [reset-admin](docs/install/command-line.md#reset-admin)). Sign in at <https://localhost:8080> and change it under *Profile*. The browser warns about the certificate at first: the server makes a self-signed one at the first start (see [HTTPS](docs/install/https.md)).

For production use [docker-compose.yml](docker-compose.yml) as a starting point, and either give the server a certificate of your CA or put a reverse proxy in front. To look around with example content, start once with `SEED_DEMO=true`.

## Documentation

| You want to | Read |
| --- | --- |
| Install and configure it | [Installation](docs/install/installation.md), [Configuration](docs/install/configuration.md), [HTTPS](docs/install/https.md), [Reverse proxy](docs/install/reverse-proxy.md) |
| Keep it running | [Backup and restore](docs/install/backup-and-restore.md), [Upgrading](docs/install/upgrading.md), [Command line](docs/install/command-line.md), [Troubleshooting](docs/install/troubleshooting.md) |
| Work in it | [Overview](docs/guide/overview.md), [Records](docs/guide/records.md), [Controls and evidence](docs/guide/controls-and-evidence.md), [Frameworks](docs/guide/frameworks.md), [Reports](docs/guide/reports.md) |
| Set up people and sign-in | [Users, groups and roles](docs/admin/users-groups-roles.md), [Permissions](docs/admin/permissions.md), [Single sign-on](docs/admin/single-sign-on.md), [SCIM](docs/admin/scim.md), [Access control](docs/admin/access-control.md) |
| Connect other systems | [Mail](docs/admin/mail.md), [AI assistant](docs/admin/ai.md), [d.3, TOPdesk and others](docs/admin/integrations.md), [HTTP connections](docs/admin/http-connections.md), [Certificates](docs/admin/certificates.md) |
| Script it | [REST API](docs/developers/api.md), [MCP](docs/developers/mcp.md) |

What changed in each release is in the [changelog](CHANGELOG.md).

## Security

[Security](docs/install/security.md) describes what Stellwerk does to protect itself and your data, what is left to you as the operator, and how to verify the signature of an image. To report a vulnerability, see [SECURITY.md](SECURITY.md).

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

The web app runs on <http://localhost:5173> and proxies API calls to the server at <https://localhost:8080>. [Development](docs/developers/development.md) has the checks, the layout of the code and how a release is made.

## Roadmap

- Word export of reports, and report types per framework assessment.
- KPI values as automatic evidence for a control (for example the MFA rate as evidence for the authentication control).
- Recurring acknowledgement, for example once a year for the same policy.

## What has not been tested against real systems

The PowerPoint export was checked for a valid file and for its layout in the macOS preview, which does not draw charts; the charts have not been opened in PowerPoint itself yet. The automated tests run against local stand-ins. Entra ID single sign-on and SCIM, Exchange Online, d.3, TOPdesk (references and KPI sources), Microsoft Graph for KPIs and the AI providers have not been tried against the real services yet. Expect small corrections on first contact, and please report them.

## About this project

Stellwerk was written with the help of an AI coding assistant (Claude). The code is covered by automated tests, but it has not had an independent security review. Review it against your own requirements before you rely on it.

## License

[MIT](LICENSE)
