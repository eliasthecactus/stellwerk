# REST API

Everything the web app does goes through the REST API, so everything you can do in the browser you can also script. The API is described in OpenAPI 3.1, and an interactive reference (Swagger UI) is part of every installation.

## The API reference (Swagger)

| What | Where |
| --- | --- |
| Interactive reference | `https://stellwerk.example.com/api/docs` |
| OpenAPI document (JSON) | `https://stellwerk.example.com/api/openapi.json` |

In the web app, *API & MCP* at the bottom of the navigation links to both.

The reference lists every operation with its parameters and request body, grouped by topic: records, links, forms, workflows, assurance, reports, administration, access, backup, account, sign-in and public links. Use the filter box at the top to find an operation by its group.

The description is built from the registers as they are at that moment. A register or field added under *Registers and fields* shows up in the reference and in the OpenAPI document straight away, with its fields and statuses in the `<register>_data` schemas.

### Trying calls from the reference

You can send requests straight from the page with *Try it out*.

- **With your browser session.** If you are signed in to the web app in the same browser, calls from the reference use that session. Nothing to set up.
- **With a token.** Press *Authorize*, paste a personal API token into the `bearer` field and confirm. The page remembers it in this browser until you press *Logout* there.

> [!WARNING]
> Calls from the reference are real. A `DELETE` deletes, with your permissions, and ends up in the audit log like any other change.

### Generating a client

The OpenAPI document works with the usual generators and tools, for example to import the API into Postman or Insomnia, or to generate a typed client:

```bash
curl -s https://stellwerk.example.com/api/openapi.json -o stellwerk-openapi.json
```

### Who can open the reference

The reference and the OpenAPI document need no sign-in: they describe the API, they hold no data. If you do not want them reachable from everywhere, close the *API reference* area with an [access rule](../admin/access-control.md).

## Authentication

Create a token under *Profile*, *API tokens* (see [Profile](../guide/profile.md)). The token is shown once. Send it as a bearer token:

```bash
curl -H "Authorization: Bearer swk_..." \
  "https://stellwerk.example.com/api/records/risks?open=true"
```

- A token acts with the permissions of the user it belongs to, no more. For automation, create a user of its own with a role that holds only what the script needs.
- Tokens start with `swk_`. Only a hash is stored, so a lost token cannot be shown again: revoke it and create a new one.
- A token can have an expiry in days. Without one it is valid until revoked.
- Tokens can only be created and passwords only be changed in the browser, not with another token.
- If the user is deactivated, the token stops working.

The same token works for [MCP](./mcp.md). SCIM uses its own tokens, see [SCIM](../admin/scim.md).

## Conventions

| Topic | How it works |
| --- | --- |
| Format | JSON in, JSON out. Send `Content-Type: application/json` with a body. |
| Errors | `{ "error": "message", "details": [...] }` with a matching status code. |
| Status codes | 200 and 201 for success, 400 invalid input, 401 not signed in, 403 no permission or refused by the access rules, 404 not found, 409 conflict, 413 file too large, 429 too many requests. |
| Dates | ISO 8601: `2026-03-01` for dates, `2026-03-01T09:30:00.000Z` for times. |
| Record ids | Wherever a record id is expected, the reference works too, for example `RSK-0001`. |
| Body size | Up to 2 MB of JSON. Attachments up to `MAX_UPLOAD_MB`. |

## Records

All registers share one API. The register is part of the path: `risks`, `controls`, `assets`, `incidents` and so on, including registers of your own. `GET /api/meta` lists them with their fields and statuses. Its answer carries an `ETag`: send it back as `If-None-Match`, and the answer is `304` without a body as long as no definition changed.

### List and filter

```bash
curl -H "Authorization: Bearer swk_..." \
  "https://stellwerk.example.com/api/records/incidents?open=true&f.severity=high&sort=updated_at&order=desc&limit=20"
```

| Parameter | Meaning |
| --- | --- |
| `search` | Free text |
| `status` | One status, or several separated by commas |
| `open` | `true` leaves out closed records |
| `owner` | A user id, or `me` |
| `f.<field>` | Value of a field, for example `f.severity=high` |
| `sort`, `order` | Field to sort by, `asc` or `desc` |
| `limit`, `offset` | Paging. `limit` is 50 by default and 1000 at most |

The answer is `{ "total": 123, "items": [...] }`. `GET /api/records/{module}/export.csv` returns the same list as CSV.

### Create

```bash
curl -X POST -H "Authorization: Bearer swk_..." -H "Content-Type: application/json" \
  -d '{"title":"Lost notebook","data":{"type":"security","severity":"medium","description":"Left on the train."}}' \
  "https://stellwerk.example.com/api/records/incidents"
```

`title`, `status` and `owner_id` are the same for every register. Everything else goes into `data`, with the field keys of that register.

### Read, change, delete

```bash
curl -H "Authorization: Bearer swk_..." "https://stellwerk.example.com/api/records/risks/RSK-0001"
```

```bash
curl -X PATCH -H "Authorization: Bearer swk_..." -H "Content-Type: application/json" \
  -d '{"status":"treated","data":{"treatment":"mitigate"}}' \
  "https://stellwerk.example.com/api/records/risks/RSK-0001"
```

`PATCH` changes only what you send: other properties and other fields in `data` stay as they are. `DELETE` on the same path deletes the record.

A single record comes with its links, comments and attachments. Related calls:

| Call | Purpose |
| --- | --- |
| `POST /api/records/{module}/{id}/comments` | Add a comment |
| `GET /api/records/{module}/{id}/activity` | Change history |
| `POST /api/records/{module}/{id}/attachments` | Upload a file (multipart, field `file`) |
| `GET /api/attachments/{id}` | Download a file |
| `POST /api/links` | Link two records, with a relation |
| `GET /api/search?q=...` | Search across all registers |

```bash
curl -X POST -H "Authorization: Bearer swk_..." -H "Content-Type: application/json" \
  -d '{"a":"CTL-0012","b":"RSK-0001","relation":"mitigates"}' \
  "https://stellwerk.example.com/api/links"
```

## Beyond records

The other parts of the system have their own operations. The reference has the details, this is the map:

| Group in the reference | Covers |
| --- | --- |
| Records | Besides the records themselves: import from CSV, changes to several records at once and saved views |
| Assurance | Control evidence, frameworks and ratings, policy acknowledgements, KPIs and their values, gap checks. Also what hangs on one risk, review or incident: the controls the threats of a risk suggest, its score over time and its acceptance, the decisions of a management review, and the reporting deadlines of an incident |
| Reports | Report types and reports, including publishing |
| Forms | Forms and the copies sent to people |
| Workflows | Workflows, their runs, approvals, HTTP request tests |
| Integrations | AI text help, references to d.3 and TOPdesk |
| Administration | Users, groups, roles, settings, registers and fields, certificates, audit log |
| Access | How a request arrived and what the [access rules](../admin/access-control.md) would do with an address |
| Backup | Backups, schedules and restore |

Each operation needs the same permission as the matching screen, see [Permissions](../admin/permissions.md).

## Calls from a browser session

Scripts should use tokens. If you call the API from a page in the browser with the session cookie instead, every writing request (`POST`, `PUT`, `PATCH`, `DELETE`) must carry an `X-Requested-With` header with any value. Other sites cannot add that header, which blocks cross-site request forgery. Requests with a token do not need it.

## Limits

Sign-in, the public links and a few expensive operations (KPI tests and runs, certificate checks) are rate limited per client address and answer with 429 when the limit is reached. Ordinary API calls are not limited.

If a call is answered with 403 and the message `Access from this network is not allowed`, an [access rule](../admin/access-control.md) refused it before your token was looked at.

## Audit

Every change made through the API is recorded in the [audit log](../admin/audit-log.md) under the user the token belongs to, with the client address.
