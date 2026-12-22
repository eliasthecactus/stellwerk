# Stellwerk

A self-hosted information security management system (ISMS). One container holds the API, the web app and the database.

**Documentation: <https://eliasthecactus.github.io/stellwerk/>**, and inside the web app under *Documentation*. The pages are in [docs/](docs/index.md).

![Dashboard](docs/dashboard.jpg)

## What it does

- **Registers**: assets, risks (with a 5×5 matrix, inherent and residual), controls with a statement of applicability, policies, exceptions, incidents and accidents, suppliers, audits, findings and tasks, and the context of the organisation. ISO/IEC 27001:2022 Annex A (93 controls) is preloaded.
- **Evidence and control testing**: each control gets a test plan (how it is tested, how often). Every test result is a dated piece of evidence that expires. The dashboard shows which controls are proven, which evidence has expired and which tests are due.
- **Frameworks**: the Swiss IKT-Minimalstandard 2023 with all 108 tasks in their official wording and its rating scale, ISO/IEC 27001 Annex A, NIS 2 and the Swiss Data Protection Act, side by side. Rate each requirement, set targets, map controls, and see one control count for several frameworks. Own frameworks can be added.
- **Data protection**: the register of processing activities (DSG Art. 12, GDPR Art. 30) with a rule that says whether a DPIA is needed, DPIAs signed off with a sealed decision and sent to the FDPIC when the residual risk stays high, and a report type for the register.
- **Business continuity**: continuity and recovery plans under document control, exercises with measured recovery times, and per process whether its RTO and RPO are proven by an exercise. Exercise results become evidence for the linked controls.
- **Protection needs that flow**: processes and processing activities pass their need on to the assets they use, and assets to what they depend on; risks start from the need of their assets.
- **Risk method and threat catalogue**: likelihood, impact and protection needs on scales of 3 to 6 levels with written meaning and impact dimensions, score bands and the "high" threshold, changed with a mapping of existing ratings. The 47 BSI elementary threats and common weaknesses as a register; a risk links its threats and gets the Annex A controls they usually call for as suggestions.
- **Document control**: policies are written as a draft, reviewed, approved by somebody other than the author and published as a version that cannot change. The version in force stays in force during a revision; versions can be compared line by line. With a source document in d.3, approval checks its version and state and can keep a copy of the file.
- **Policy acknowledgement**: send an approved policy to groups, users or external people. They confirm through a personal link or in the app. Each confirmation is sealed and tied to the exact version.
- **Awareness and training**: a register of trainings, campaigns that assign them to groups, users or people outside, and completions confirmed by the person (sealed), recorded by a trainer, imported from a learning platform with a preview, or pushed through the API. Phishing simulation results from Microsoft Defender or CSV, by default as counts only. Closing a campaign records evidence on the controls it covers and prepares the next cycle.
- **Vulnerability management**: a register of vulnerabilities with their hosts, matched to assets by host name or IP address. Vulnerabilities and assets of Tenable Vulnerability Management or Tenable Security Center are linked by search, like documents in d.3 (nothing is imported). Deadlines by severity, shorter for vulnerabilities known to be exploited and for assets reachable from the internet. CVE data from the NVD, CISA KEV and EPSS when switched on (only CVE IDs are sent). Findings imported from a penetration test report with a preview. A risk is accepted only through an approved exception.
- **Access reviews**: per system a review cycle and where its accounts come from (Entra ID group or enterprise application, any HTTP API, a CSV, or the last review). Reviewers, also by line manager or outside the organisation through a personal link, keep, remove or change each account; nobody decides their own. Decisions are sealed, removals become tasks, and closing records evidence for A.5.18 and the next review date.
- **KPIs**: figures recorded by hand or computed from TOPdesk, Microsoft 365 (Graph), the registers or any HTTP API, with nested filters, a formula, a target and a trend.
- **Reports**: board reports, management reviews, a statement of applicability and a risk treatment plan for any period you choose. Report types are built in an editor from ready-made modules (figures, charts, risk heat map, KPIs, record lists, maturity) and own fields. Present them in the browser, or export PDF and PowerPoint.
- **Branding**: your own product name, a logo for light and one for dark backgrounds, and an accent colour, across the site, in mails and in reports.
- **Own certificates**: upload the root certificate of an internal certificate authority, and SMTP, single sign-on, TOPdesk, d.3, the AI connection and webhooks accept servers it signed.
- **Import and bulk edit**: fill a register from a CSV file or from cells pasted out of a spreadsheet, with a check before anything is saved. Change status, owner or a date of many records at once, and save filters as views.
- **Asset reviews**: per asset a review cycle and reviewers, chosen from the users, from Microsoft 365 or entered by name and address. A task is created before each review, the reviewers can be reminded by mail, and closing the task dates the review and sets the next one.
- **Reminders**: owners get a mail when a due date, review date, contract end or expiring evidence comes close or has passed, and a weekly summary of what is on their desk.
- **Risk appetite and acceptance**: set the highest acceptable score. Risks above it stay visible until they are treated down or formally accepted, with a sealed statement of who accepted what, why and until when.
- **Exceptions**: request a deviation from a policy or control with an end date and compensating measures. Somebody other than the requester approves or rejects it, as a sealed statement; a change sends it back for a new decision, and it expires on its end date.
- **Context and scope**: the scope of the ISMS as an approved document, registers for internal and external issues, interested parties and legal and contractual obligations, with a starter list of Swiss and EU laws. The gap check reports what is missing for the ISMS as a whole.
- **Reporting deadlines**: an incident shows the time left for each duty you switched on (Swiss Information Security Act, NIS2, GDPR or your own), and who reported when.
- **Restricted records**: limit a sensitive record to its owner and chosen groups.
- **Gap check**: fixed rules name what is missing in a record and across the ISMS (a risk without a control, a control without evidence, a critical supplier never assessed).
- **Own registers and fields**: add fields to the built-in registers or create registers of your own in the interface.
- **Links**: any record can be linked to any other (a control mitigates a risk, a risk affects an asset, an asset is provided by a supplier). Comments, attachments and a change history on every record.
- **Supplier forms with signature**: build questionnaires, send a personal link, and the supplier fills in, signs on screen and submits, without an account. The answers are sealed, so later changes are detected. Deleting a form that was sent archives it, so the answers stay as evidence; deleting it with every sent copy, or deleting single copies, is possible and stays in the audit log.
- **Workflows**: react to events (record created, status changed, form submitted, date reached, or started by hand) with steps: create a task, ask for approval, send a mail, send a form, set a field, add a comment, call any API with your own method, headers and body (and keep values from the answer), or call a webhook.
- **Roles and groups**: permissions per register (read, create, edit, delete) are bundled into roles. Roles are given to groups or users. Groups and users can come from Entra ID.
- **Single sign-on**: OpenID Connect (Microsoft Entra ID, Keycloak, Okta, Authentik and others), with group claims.
- **Second factor**: time-based codes from an authenticator app for accounts that sign in with a password, with recovery codes.
- **Provisioning**: SCIM 2.0 for users and groups, written against the behaviour of Entra ID.
- **Mail**: SMTP, SMTPS or Exchange Online through Microsoft Graph.
- **Access rules**: decide which networks, through which reverse proxy, may reach the web app, the REST API, MCP, SCIM, the API reference and the personal links in mails. See [Access control](docs/admin/access-control.md).
- **API and MCP**: everything the web app does goes through the REST API (OpenAPI 3.1, complete Swagger reference at `/api/docs`, usable with a token or the browser session). AI assistants connect through the Model Context Protocol at `/mcp`.
- **AI assistant**: long text fields get a menu that rewrites, expands, shortens, corrects, translates or drafts text, using the rest of the record as context. It also reviews a record for what is missing and answers questions across the whole ISMS. Works with Claude, OpenAI, OpenRouter, Microsoft Foundry (Azure) or your own LiteLLM proxy, with any model.
- **d.3 and TOPdesk**: reference d.velop documents (d.3) and TOPdesk assets and tickets on any record. References are checked again every day and keep a copy, so they stay readable after they are removed there. A d.3 document can be recorded as the evidence of a control test (dated by its last change), or be the source document of a policy, whose version and state are then compared with the policy.
- **Audit log**: every change is recorded in a hash chain that can be verified.
- **Navigation**: a sidebar by area of the ISMS with sections that fold, pinned entries per person, and one box (`Ctrl+K`) that jumps to any page, starts a new record or finds one.
- English and German interface, light and dark theme.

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

The log shows the generated administrator password once (lost it? see [Emergency administrator](#emergency-administrator)). Sign in at <https://localhost:8080> and change it under *Profile*. The browser warns about the certificate at first: the server makes a self-signed one at the first start (see [HTTPS](#https)).

For production use [docker-compose.yml](docker-compose.yml) as a starting point, and either give the server a certificate of your CA or put a reverse proxy in front. To look around with example content, start once with `SEED_DEMO=true`.

## Configuration

Environment variables cover what must be known before the first start. Everything else (single sign-on, SCIM, mail, organisation name) is set in the web app under *Settings*.

| Variable | Default | Meaning |
| --- | --- | --- |
| `BASE_URL` | `https://localhost:8080` | Public address. Used in mails, supplier links, the SSO redirect and as a name in the self-signed certificate. |
| `ADMIN_EMAIL` | `admin@example.com` | Address of the first administrator, created when the database is empty. It stays the [emergency administrator](#emergency-administrator). |
| `ADMIN_PASSWORD` | random, logged once | Password of the first administrator. |
| `PORT` | `8080` | Listening port. |
| `DATA_DIR` | `/data` | Database, attachments and the secret key. |
| `BACKUP_DIR` | `DATA_DIR/backups` | Where backups go. Mount a separate volume here (see [Backup and restore](#backup-and-restore)). |
| `SECRET_KEY` | generated into `DATA_DIR/secret.key` | Protects stored secrets and seals form submissions. At least 32 characters. |
| `TRUST_PROXY` | `false` | Set to `true` behind a reverse proxy, so client addresses are read from `X-Forwarded-For`. Ignored once proxies are listed under *Settings → Access*: then only those are believed. |
| `ACCESS_CONTROL` | `on` | `off` stops the access rules from being enforced, the way back in after a lockout. |
| `COOKIE_SECURE` | `true` when `BASE_URL` is https | Marks the session cookie as secure. |
| `TLS_CERT`, `TLS_KEY` | | Paths to a mounted certificate (with chain) and key. They take precedence over the settings and are reloaded when the files change. |
| `TLS_HOSTNAMES` | | More names for the self-signed certificate, separated by commas. |
| `SESSION_HOURS` | `12` | Lifetime of a browser session. |
| `MAX_UPLOAD_MB` | `25` | Largest attachment. |
| `SEED_DEMO` | `false` | Loads example records at the first start. |
| `LOG_LEVEL` | `info` | Log detail. Logs are JSON on standard output. |

Health endpoints: `/healthz` (process is up) and `/readyz` (database answers).

### HTTPS

The server only speaks HTTPS, there is no plain HTTP port. The certificate comes from one of three places:

- **Self-signed** (the default). Made at the first start for the host of `BASE_URL`, the container's host name, `localhost`, `127.0.0.1` and `TLS_HOSTNAMES`. It is valid for a year and replaced 30 days before it expires, or when `BASE_URL` changes. Browsers warn about it.
- **Your CA**, under *Settings → Certificates → Server certificate*: create a certificate request (CSR), have it signed and upload the result. The key is made on the server and never leaves it. A certificate with its key (for example a wildcard certificate) can be uploaded as well. Both take effect without a restart. These certificates are not renewed automatically: the page shows how many days are left.
- **Mounted files** in `TLS_CERT` and `TLS_KEY`, for example from cert-manager or certbot. They are checked twice a day and reloaded after a change.

Behind a reverse proxy, let the proxy talk HTTPS to the container. With the self-signed certificate, nginx does not check it by default (`proxy_ssl_verify off`); to check it, download the certificate on the same page and use it in `proxy_ssl_trusted_certificate`.

### Backup and restore

A backup is one archive with a consistent copy of the database (taken while the system runs), the attachments, the secret key and the server certificate. Backups go to `BACKUP_DIR`. Mount a separate volume there, ideally on another disk or a network share, so a lost data volume does not take the backups with it:

```yaml
    environment:
      BACKUP_DIR: /backup
    volumes:
      - ./data/stellwerk:/data
      - /mnt/backup/stellwerk:/backup
```

The server runs as user 1000 in the container, so the folder must be writable for it (`sudo chown 1000:1000 /mnt/backup/stellwerk`). *Settings → Backup* shows the folder and its free space, and warns when it is on the same disk as the data. There you:

- add **schedules**: hourly, daily, weekly or monthly at a time in the server's time zone (`TZ`), each keeping its newest *n* backups;
- set a **backup password**: new backups are then encrypted (AES-256-GCM, key derived with scrypt). Without it, a backup contains the secret key in readable form. Keep the password elsewhere: an encrypted backup cannot be restored without it;
- name addresses that get a mail when a scheduled backup fails;
- make a backup now, download, upload or delete one.

**Restore** checks the archive first (password, format, database integrity, not from a newer version), then backs up the current state, then restarts the server. The restore is applied at the start, before the database opens; everybody has to sign in again. The previous data stays in `DATA_DIR/_before-restore` until the next start. The container needs a restart policy (`restart: unless-stopped`) to come back on its own.

The same from the command line, for example when the web app is not reachable:

```bash
docker exec stellwerk node server/dist/cli.js backup
docker exec stellwerk node server/dist/cli.js list-backups
docker exec stellwerk node server/dist/cli.js restore stellwerk-20261218-020000-nightly-1a2b3c.tar.gz --password '…'
docker restart stellwerk
```

`GET /api/admin/backup` still returns a copy of the database alone, for scripts that used it.

### Emergency administrator

The account in `ADMIN_EMAIL` is the way back in when single sign-on fails:

- It always signs in with its password, also when password sign-in is switched off and when its domain is a single sign-on domain.
- Single sign-on never signs in as this account, and SCIM can neither create, change, deactivate nor delete it. In the user admin it cannot be deactivated, deleted, renamed to another address or lose the Administrator role. It is marked *Emergency administrator*.

If its password is lost, set a new one in the container. This also enables the account, gives it the Administrator role and ends its sessions:

```bash
docker exec -it stellwerk node server/dist/cli.js reset-admin
```

Without `--password` a random password is printed.

## Single sign-on with Entra ID

1. In Entra ID, register an application (*App registrations → New registration*) with the redirect URI shown under *Settings → Single sign-on* (`<BASE_URL>/api/auth/oidc/callback`, type *Web*).
2. Create a client secret.
3. Under *Token configuration*, add the *groups* claim to the ID token (security groups, or groups assigned to the application).
4. In Stellwerk, enter the issuer `https://login.microsoftonline.com/<tenant-id>/v2.0`, the client ID and the secret, and switch it on.

At sign-in, the group IDs in the token are matched with the *external ID* (or the name) of a Stellwerk group, and the memberships follow the token. Give each group its roles under *Groups*. Users who belong to more than about 200 groups get no group list in the token from Entra ID. Use SCIM in that case.

The sign-in page asks for the email address first. Addresses in one of the *Domains for single sign-on* go straight to the identity provider (with the address as login hint); all others get the password field. With password sign-in switched off, everybody goes to single sign-on except the [emergency administrator](#emergency-administrator).

Leave password sign-in on until SSO is tested.

## Provisioning with SCIM

1. Switch on SCIM under *Settings → Provisioning* and create a token.
2. In Entra ID, open the enterprise application → *Provisioning* → *Automatic*. Tenant URL: `<BASE_URL>/scim/v2`. Secret token: the token from step 1.
3. Assign the users and groups that should be provisioned.

Provisioned groups appear under *Groups*, where you give them roles. Users removed in Entra ID are disabled, not erased, so their name stays on the records they touched.

## AI assistant

*Settings → AI assistant* connects one provider:

| Provider | Address | Model, for example |
| --- | --- | --- |
| Claude (Anthropic) | leave empty | `claude-opus-5-5` |
| OpenAI | leave empty | the model name from OpenAI |
| OpenRouter | leave empty | `anthropic/claude-opus-5.5`, any model OpenRouter offers |
| LiteLLM | your proxy, for example `https://litellm.example.ch/v1` | the model name configured in the proxy |
| Microsoft Foundry (Azure) | the endpoint of your resource, for example `https://my-resource.services.ai.azure.com` | the name of your deployment |

With Microsoft Foundry, enter the API key of the resource and the name of the deployment. Claude deployments are called through the Claude API of the resource (`/anthropic`), all other models (GPT, Llama, Mistral and others) through its OpenAI-compatible API (`/openai/v1`). The choice is automatic when the deployment name contains "claude" and can be set by hand.

Any other service that speaks the OpenAI chat completions protocol works through the OpenAI or LiteLLM entry with its own address.

Once a provider is set, the long text fields of every record show an **AI** button: improve wording, expand, shorten, fix spelling, more formal, plain language, translate, write a draft from the record, or a free instruction. The answer appears as a suggestion below the field. Nothing changes until someone chooses *Replace text* or *Insert below*, and the record is only saved with the normal *Save*.

### Ask the ISMS, with changes

*Ask the ISMS* answers questions from the records, frameworks, KPIs and gaps the person may read. By default it only reads. With *Allow changes in this conversation* switched on (for that conversation only; a new conversation starts read only again), the assistant uses the same tools as the [MCP endpoint](#api-and-mcp): it looks things up itself and can prepare new records, changes, links, comments, evidence, KPI values and reports. These are never carried out by the model. Each one appears as a card with what would change, and the person applies or discards it (or applies all). Applying runs with that person's own permissions and is logged as "<name> (via AI assistant)". This needs a model that supports tool calling; all Claude models and the current OpenAI models do.

What is sent to the provider: the text of the field and, if *Send the other fields and links of the record as context* is on, the other fields of the record and the titles of its linked records and references. Choose a provider that your data protection rules allow, or point the assistant at a LiteLLM proxy in your own network. The API key is stored encrypted and all calls are made by the server, never by the browser.

## d.3 and TOPdesk

*Settings → Integrations*. Both connections only read. Stellwerk stores the reference (id, title, link), the object itself stays where it is.

**d.velop documents (d.3)**: the address of the cloud tenant (`https://<tenant>.d-velop.cloud`) or of d.3one on your own servers, and an API key of a user who may read the documents (in d.velop: *Configuration → Login options → API keys*). Leave the repository ID empty to use the first repository; *Save and test* lists all of them. Searching is the d.3 full-text search, and a document can also be added by its ID or by pasting its link.

**TOPdesk**: the address (`https://company.topdesk.net`), an operator login and an application password, the same kind of access [TopFeed](https://github.com/eliasthecactus/topfeed) uses. The operator needs read access to the REST API, asset management and incidents. Assets are found by a part of their name. Tickets are found by number or by the start of their short description (TOPdesk offers no "contains" search), or added by number or link.

When a connection is on, every record shows a *References* card. Adding and removing needs the edit permission of the register and is written to the history of the record. Searches run with the rights of the configured account, so only people who may edit records can search.

## Evidence and control testing

Open a control and fill in *How it is tested* and *Test frequency* (monthly to every two years). *Record test result* stores the outcome (passed, passed with remarks, failed), the method, the date and what was found as a record in the *Evidence* register and links it to the control. Files and d.3 documents can be attached to it.

A control is then one of:

| State | Meaning |
| --- | --- |
| Proven | The latest test passed and the evidence is still valid |
| Evidence expired | The last valid evidence has run out |
| Test failed | The latest test failed. A retest is planned 30 days later |
| No evidence | Nothing has been recorded |
| Not required | The control is excluded in the statement of applicability |

Evidence is valid until the next test is due, unless you set another date. Two weeks before a test is due, the owner of the control gets a task.

## Frameworks

*Assurance → Frameworks*. Four catalogues are built in:

- **IKT-Minimalstandard 2023** of the Swiss Confederation: 5 functions, 23 categories and 108 tasks, following the NIST Cybersecurity Framework, each rated from 0 (not implemented) to 4 (dynamic).
- **ISO/IEC 27001:2022 Annex A**: the 93 controls, mapped one to one to the control register.
- **NIS 2**, Article 21 and the reporting duties, and the **Swiss Data Protection Act (DSG)**, as short checklists.

For each requirement you set the maturity, a note, whether it applies, and optionally its own target. The framework has a default target. *Apply suggested mappings* links each IKT measure to the Annex A controls that usually cover it, and every mapping can be changed. A requirement then shows whether it has a control, whether that control is implemented and whether it is proven by evidence. *Save snapshot* freezes the ratings, so the next assessment shows the change per function. The assessment exports as CSV.

Own frameworks (a customer contract, an internal standard) are pasted in as a list.

For the IKT-Minimalstandard, each task shows its official German wording next to a short title in our own words. The wording, the category names and the rating scale were checked against the 2023 edition. Source: Bundesamt für wirtschaftliche Landesversorgung (BWL), *IKT-Minimalstandard 2023*, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); line breaks of the print layout were removed. The suggested mappings to Annex A are ours, not part of the standard. For ISO 27001, NIS 2 and the DSG the titles are short summaries in our own words, so work with the original documents for the exact text.

## Policy acknowledgement

Every time a policy is set to *Approved*, its title, version, summary and text are frozen as a version. *Request acknowledgement* on the policy sends that version to:

- **groups**, including groups that come from Entra ID through SCIM. With *Also ask people who join these groups later*, new members are added on their own.
- **users**
- **external people**, entered as name and email address. They need no account.

Everyone gets a mail with a personal link. Signed-in users can also confirm under *My work*. A confirmation stores who confirmed, when, how (signed in or by link, with the name they typed) and from which address, sealed with a keyed hash over the content of the version. If a confirmation is changed afterwards, the seal no longer matches and the page says so. Reminders go out every few days, and the list exports as CSV.

## KPIs

*Assurance → KPIs*. A KPI has a unit, a direction (higher or lower is better), a target and a warning value. Its values are either typed in, or computed on a schedule (hourly to monthly).

A computed KPI is built from **measures** and a **formula**. A measure takes items from a source, keeps those that match a filter and counts them (or sums, averages, takes the minimum, maximum or the number of different values of a field):

| Source | Items |
| --- | --- |
| TOPdesk assets | The assets of a template, with their fields |
| TOPdesk tickets | Incidents, optionally narrowed with a FIQL query |
| Microsoft 365 (Graph) | The items a Graph GET request returns, for example `/v1.0/reports/authenticationMethods/userRegistrationDetails` |
| Stellwerk register | The records of any register |
| HTTP request | The items of the JSON answer of any API, see [HTTP requests](#http-requests) |

Filters are nested groups of conditions (all, at least one, none, not all) with comparisons such as *is*, *contains*, *is one of*, *is checked*, *is empty*, *greater than* or *older than n days*. Fields inside objects and lists are reached with a path such as `location.name`. The formula combines the measures: `100 * encrypted / laptops`, with `pct`, `round`, `min`, `max` and `abs`.

Example, the share of laptops in Bern with BitLocker: two measures on the TOPdesk template *Laptop*, both filtered by `location.name is Bern`, the second also by `bitlocker is checked`, and the formula `pct(b, a)`. *Try it* shows the result, how many items matched and a sample of the items with their field names. Ready-made KPIs exist for MFA registration, administrators without MFA, Intune compliance and encryption, devices without contact, the Secure Score, TOPdesk checkboxes and the registers. The definition can also be edited as JSON.

**Microsoft 365** is connected under *Settings → Integrations*: an app registration with tenant ID, client ID and secret, and the application permissions the KPIs need (for example `AuditLog.Read.All`, `DeviceManagementManagedDevices.Read.All`, `SecurityEvents.Read.All`) with admin consent. Stellwerk only sends GET requests to `graph.microsoft.com`.

## HTTP requests

KPIs and workflow steps can call any API with their own method (GET, POST, PUT, PATCH, DELETE), headers and body.

**Connections** (*Settings → Integrations → HTTP connections*, administrators only) hold a base address, the authentication (bearer token, user name and password, or a key in a header) and headers sent with every request. The secrets are stored encrypted. People who build KPIs and workflows choose a connection and give only the path; they never see the secret, and it is only sent to addresses that start with the connection's base address. A request without a connection is for public addresses and sends no secret. Servers with certificates of an internal CA work once the CA is uploaded under *Certificates*.

**In a KPI**, choose the source *HTTP request*. *Where the list is in the answer* is the path to the list of items, for example `data.items`; empty takes the answer itself. *Next page* is the path to the address of the next page, for example `links.next`, and is followed on the same host only. The items are then filtered and counted like any other source. To take a single number from an answer, leave the list path empty and use *Largest value* with the field of the number.

**In a workflow**, the step *Call an API* sends the request when the workflow runs. Placeholders fill in the record, the form answers and the date. They are escaped for where they stand: URL-encoded in the address, as string content in a JSON body. `{{json record.data.priority}}` inserts a value as JSON (numbers, lists, true/false, text with quotes), `{{raw …}}` unchanged. Values of the answer can be saved into fields of the record, for example the key of a ticket the call created (`ticket.key` → *Description*). An answer with status 400 or higher stops the workflow unless that is switched off.

```json
{
  "summary": "{{record.ref}}: {{record.title}}",
  "priority": {{json record.data.priority}},
  "link": "{{url}}"
}
```

The editors have a test button that sends the request and shows the answer; a test of a POST really creates something on the other side. Answers larger than 10 MB, redirects and link-local addresses (such as the cloud metadata address 169.254.169.254) are refused; requests time out after 20 seconds.

## Reports

A report is a **report type** filled with the data of a **period**. The period is free: a quarter, a month, a year, or any two dates. The comparison period defaults to the equally long span before, and can be set or switched off.

- **Data of the period.** Figures show the state at the end of the period, not today's. Stellwerk works this out from the change history of the records, so a report for last spring shows last spring's risks and ratings, without snapshots having been taken. Changes against the comparison period (new, higher, lower, closed) come from the same history.
- **Draft and published.** A draft shows current data and can be edited. Publishing freezes layout and data: a published report always shows what was presented, also after records or the report type change. It can be reopened.
- **Filled in per report.** Each type defines the fields an author fills in: short and long text, number, date, choice, yes or no, a list with own columns, a selection of records, or a calculation over the data. A new report can start with the texts and lists of the previous one. With an AI connection, text fields can be drafted from the data of the report.
- **Output.** *Present* shows the pages full screen (arrow keys). *PDF* uses the print dialog of the browser, with the page size of the type and selectable text. *PowerPoint* writes a file with real text boxes, tables and charts that can be edited.

Five types ship with the product: board report (slides), board brief (two A4 pages), management review, statement of applicability and risk treatment plan. They cannot be changed, but duplicated.

### Building report types

Under *Reports → Report types*, people with the right `reports.design` build their own types:

- **Pages** in one of three formats: slide 16:9, A4 landscape or A4 portrait. Each page has an optional title and can be left out when it has nothing to show.
- **Blocks** on a grid of twelve columns: drag to move, drag the handles to resize, arrow keys to nudge, undo and redo. The page shows real data of a sample period while you design.
- **Modules**: heading, text, callout, image, divider, table of contents, a figure with its change, charts (bars, stacked bars, line, donut) over registers, KPIs, lists or framework maturity, risk heat map, risk table, risk movement, KPI tiles or table, a record list from any register (also your own) with columns, filter, sorting and limit, framework maturity, and assurance (controls proven, acknowledgements, gaps).
- **Too much for one page**: tables, texts and KPI tiles either stop with a note how many are left, or continue on further pages.
- **Placeholders** in texts and titles: `{{title}}`, `{{period}}`, `{{start}}`, `{{end}}`, `{{org}}`, `{{today}}` and `{{key}}` for a field.
- Texts can be given in English and German; a report uses the language it was created in. Types can be exported and imported as a file.

A report only includes registers its author may read. Whoever may read reports sees a published report in full.

Logo and accent colour are set once under *Settings → Branding* and apply to the whole site.

## Branding

Under *Settings → Branding*:

- **Product name**: replaces "Stellwerk" in the navigation, the browser tab, on the sign-in page, in mails and in the API description. Empty keeps Stellwerk.
- **Logos**: one for light backgrounds and, optionally, one for dark mode. PNG, JPEG, WebP or SVG, below 300 KB. Reports always use the light one, because their pages are white.
- **Accent colour**: buttons, links and highlights, mails and reports.

Mails carry the logo as an attached PNG (the browser converts SVG and WebP when the logo is saved), so mail clients show it without loading images from the web.

## Trusted certificates

Servers inside the company often use certificates from an internal certificate authority. Upload its root certificate under *Settings → Certificates* (PEM or DER, `.pem`, `.crt`, `.cer`). It is trusted for every outgoing connection at once, without a restart: SMTP, single sign-on, TOPdesk, d.3, the AI connection, Microsoft Graph and webhooks. Publicly trusted certificates keep working.

*Check a connection* on the same page shows whether a server is trusted and which certificates it sends, and offers to trust its root with one click after you compare the fingerprint. SMTP on port 25 and 587 is checked with STARTTLS. Adding and removing certificates is written to the audit log.

The environment variable `NODE_EXTRA_CA_CERTS` (a path to a PEM file in the container) works as well, if you prefer to manage certificates outside the application.

## Gap check and questions

Every record shows *What is missing*, and *Assurance → Gaps* lists the findings across all registers you may read, by severity. The rules are fixed and need no AI. Examples: a risk that is to be reduced but has no control, a high risk without a residual rating, an implemented control without evidence, an exclusion without a justification, an approved policy that was never sent for acknowledgement, a critical supplier that was never assessed, a resolved incident without a root cause.

With an AI connection, *AI review* on a record adds what a rule cannot see, and *Ask the ISMS* answers questions such as "Which high risks have no control that is proven by evidence?". The model receives a digest of the registers, frameworks, KPIs and gaps the asking person may read, and names the records it relies on. Both need *Send the other fields and links of the record as context* to be on.

## Registers and fields

*Administration → Registers and fields*. Add fields to a built-in register (text, long text, selection, number, date, yes or no, email, link, rating), or create a register of your own with a name, a prefix for its references, statuses and fields. Own registers get everything the built-in ones have: lists and filters, links, comments, attachments, workflows, permissions per role, CSV export, the API and MCP. Removing a field keeps its values, and the type of a saved field cannot change. A register can only be deleted while it is empty.

## Mail

*Settings → Mail* offers two ways:

- **SMTP**: host, port, STARTTLS or TLS (SMTPS), optional user and password.
- **Exchange Online**: an app registration with the application permission `Mail.Send` and admin consent. Restrict it to the sender mailbox with an application access policy.

Mails are queued and retried. The outbox with errors is shown on the same page.

People get a mail when work is assigned to them: when they become the owner of a record (a task, a risk, a finding and so on), by hand, by a workflow, by a control test or through the API. Not for what they assign to themselves. Each person can switch this off under *Profile*. Approval requests, policy acknowledgements, form returns and failed backups have their own mails.

## Roles

| Role | Can |
| --- | --- |
| Administrator | Everything, including users and settings |
| ISMS Manager | All registers, frameworks, KPIs, acknowledgements, reports and report types, forms, workflows, audit log |
| Contributor | Read, create and edit in all registers, record evidence, read frameworks, KPIs, acknowledgements and reports |
| Auditor | Read everything, including the audit log |
| Employee | Report incidents and accidents (and see their own), read policies, work on tasks |

Create your own roles under *Roles*. A user's permissions are the sum of the roles they hold directly and through groups.

## API and MCP

Create a token under *Profile → API tokens*. It acts with your permissions.

```bash
curl -H "Authorization: Bearer swk_..." "https://isms.example.com/api/records/risks?open=true"
```

The interactive reference (Swagger) is at `/api/docs`, the OpenAPI document at `/api/openapi.json`. Both describe every route and follow registers added in the interface. More in [REST API](docs/developers/api.md).

For MCP clients, the endpoint is `<BASE_URL>/mcp` (Streamable HTTP) with the same token:

```bash
claude mcp add --transport http stellwerk https://isms.example.com/mcp --header "Authorization: Bearer swk_..."
```

Tools: `list_modules`, `search_records`, `get_record`, `create_record`, `update_record`, `link_records`, `add_comment`, `isms_overview`, `my_work`, `list_workflows`, `run_workflow`, `search_external`, `add_reference`, `list_forms`, `send_form`, `record_evidence`, `control_assurance`, `list_frameworks`, `get_framework`, `assess_requirement`, `list_kpis`, `record_kpi_value`, `find_gaps`, `list_acknowledgements`, `list_report_types`, `list_reports`, `get_report`, `create_report`, `update_report`, `publish_report`. Changes made through MCP are marked as such in the audit log.

## Security notes

- Passwords are hashed with scrypt. Sessions are HTTP-only cookies, and browser writes need a custom header, which blocks cross-site request forgery.
- Secrets in the settings are encrypted at rest with a key derived from `SECRET_KEY`.
- Supplier links are random 256-bit tokens, stored only as hashes. A submitted form is sealed with an HMAC over the questions, answers, signer, time and signature image.
- The on-screen signature is a simple electronic signature (name, drawn signature, time, IP address, seal). It is not a qualified electronic signature under ZertES or eIDAS.
- Webhook and HTTP request steps, and HTTP KPIs, call the addresses a workflow or KPI manager enters, also inside your network. Give `workflows.manage` and `kpis.manage` only to people you trust with outbound requests from the server. Credentials belong in connections, which only administrators see and change.
- The AI, d.3 and TOPdesk connections call the addresses an administrator enters. Give `admin.settings` only to people you trust with outbound requests from the server.
- The container runs as a non-root user and works with a read-only root filesystem.
- The AI chat never changes anything by itself. With changes allowed, write tools only produce proposals; applying one runs with the permissions of the person who applies it, and proposals are bound to that person and expire after two hours.
- Backups without a backup password contain the secret key in readable form. Set a password, or protect the backup folder like the data.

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

The web app runs on <http://localhost:5173> and proxies API calls to the server at <https://localhost:8080> (self-signed, not checked by the development proxy).

```bash
npm test
```

Layout: `server/` (Fastify, SQLite, TypeScript) and `web/` (React, Vite, Tailwind). The registers are defined once in [server/src/modules.ts](server/src/modules.ts). Validation, the API description, the MCP tools and the screens are derived from that file, so a new field or register is a change in one place.

Documentation: the Markdown files in `docs/` are built into the web app and published on GitHub Pages by `.github/workflows/docs.yml` (once: repository *Settings → Pages → Source: GitHub Actions*). Preview with `npx vitepress@1.6.4 dev docs`.

Releases: pushing a tag `v1.2.3` runs the tests, builds the image for amd64 and arm64, pushes it to GHCR and creates a GitHub release.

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
