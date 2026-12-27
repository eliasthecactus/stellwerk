# Stellwerk documentation

Stellwerk is a self-hosted information security management system (ISMS). One container holds the API, the web app and the database. This documentation covers installing and running it, working in it, administering it, and connecting other systems to it.

![Dashboard](./dashboard.jpg)

## Where to start

| You want to | Start here |
| --- | --- |
| Get Stellwerk running | [Installation](./install/installation.md), then [Configuration](./install/configuration.md) and [HTTPS](./install/https.md) |
| Put it behind a reverse proxy and decide who may reach what | [Reverse proxy](./install/reverse-proxy.md) and [Access control](./admin/access-control.md) |
| Understand how the app is organised | [Overview](./guide/overview.md) and [Records](./guide/records.md) |
| Run your ISMS in it | [Registers](./guide/registers.md), [Controls and evidence](./guide/controls-and-evidence.md), [Frameworks](./guide/frameworks.md) |
| Set up people and sign-in | [Users, groups and roles](./admin/users-groups-roles.md), [Single sign-on](./admin/single-sign-on.md), [SCIM](./admin/scim.md) |
| Script it or connect an AI assistant | [REST API](./developers/api.md) and [MCP](./developers/mcp.md) |
| Keep it safe | [Backup and restore](./install/backup-and-restore.md), [Security](./install/security.md) |

## What Stellwerk does

- **Registers**: assets, risks with a 5×5 matrix, controls with a statement of applicability, policies, incidents, suppliers, audits, findings and tasks. ISO/IEC 27001:2022 Annex A is preloaded. Add fields or registers of your own.
- **Evidence**: every control gets a test plan. Each test result is dated evidence that expires.
- **Frameworks**: the Swiss IKT-Minimalstandard 2023, ISO/IEC 27001 Annex A, NIS 2 and the Swiss Data Protection Act side by side, and frameworks of your own.
- **Policy acknowledgement**: people confirm an approved policy in the app or through a personal link. Each confirmation is sealed.
- **KPIs**: recorded by hand or computed from the registers, TOPdesk, Microsoft 365 or any HTTP API.
- **Reports**: built from report types you design, presented in the browser, exported as PDF or PowerPoint.
- **Forms with signature**: questionnaires that suppliers fill in and sign without an account.
- **Workflows**: react to events with tasks, approvals, mails, forms and HTTP requests.
- **Gap check and AI**: fixed rules name what is missing. An optional AI assistant drafts text, reviews records and answers questions.
- **People and access**: roles and groups, single sign-on, SCIM, and network access rules per area.
- **API and MCP**: everything is available through the REST API, and to AI assistants through MCP.
- **Audit log**: every change is recorded in a hash chain that can be verified.

The full list is on the page [Features](./features.md).

## The sections

**Install and operate** is for whoever runs the container: installation, environment variables, certificates, reverse proxies, backups, upgrades and what to do when something goes wrong.

**Using Stellwerk** is for the people who work in it every day: security officers, risk and control owners, auditors.

**Administration** covers what is set up in the web app under *Administration*: people, sign-in, mail, branding, registers, integrations and access rules.

**Developers** describes the REST API with its Swagger reference, MCP for AI assistants, and how to work on Stellwerk itself.

## Where this documentation lives

You can read it in two places with the same content: inside the web app under *Documentation*, and on the web at <https://eliasthecactus.github.io/stellwerk/>. The copy in the web app always matches the version you are running.
