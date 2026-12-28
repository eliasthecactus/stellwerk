# HTTP connections

KPIs and workflow steps can call any API over HTTP. An HTTP connection holds what such a call needs and what the people who build KPIs and workflows should not see: the base address, the credentials and fixed headers. Connections are managed under *Settings → Integrations*, in the card *HTTP connections*, and need the permission `admin.settings`.

## Why connections

A request in a KPI or a workflow step is defined by people with the permission `kpis.manage` or `workflows.manage`. Everybody who can edit that KPI or workflow sees the whole request. Credentials therefore do not belong into the request. A connection separates the two:

- The administrator enters the address and the secret once.
- The people who build KPIs and workflows choose the connection by name and give only the path. They see the name and the base address, never the secret.
- The secret is only sent to addresses that start with the base address of the connection.

A request without a connection is for public addresses. It sends no secret.

## Adding a connection

Choose *Add connection* and fill in:

| Field | Meaning |
| --- | --- |
| *Name* | How the connection is called in the editors, for example "Jira". Must be unique, at most 80 characters. |
| *Base address* | A full address that starts with `https://` or `http://`, for example `https://jira.example.ch/rest/api/2`. Requests add their path to it. A trailing slash is removed. User name and password inside the address are refused. At most 2,000 characters. |
| *Authentication* | See below. |
| *Headers for every request* | Headers sent with each request of this connection, for example `Accept: application/json`. At most 30. |

### Authentication types

| *Authentication* | Fields | What is sent |
| --- | --- | --- |
| *No authentication* | none | Nothing. Use it for an API that needs only fixed headers, or none. |
| *Bearer token* | *Token* | `Authorization: Bearer <token>` |
| *User name and password* | *User name*, *Password* | `Authorization: Basic …` (HTTP basic authentication). |
| *Key in a header* | *Header*, *Key* | The key in the header you name, for example `X-API-Key: <key>`. |

There is no OAuth sign-in flow. For an API that needs one, use a long-lived token or API key if the API offers one. For Microsoft Graph use the Microsoft 365 connection, see [Integrations](./integrations.md).

### Headers

Header names must be valid HTTP header names. The headers `Host`, `Content-Length`, `Connection`, `Transfer-Encoding` and `Cookie` are set by the server and cannot be given. A header of a single request with the same name as a header of the connection replaces it for that request.

Do not put secrets into *Headers for every request*: these values are shown again when the connection is edited. Use *Key in a header* for a secret header.

## How secrets are kept

- Token, password and key are stored encrypted in the database, with a key derived from `SECRET_KEY`. See [Security](../install/security.md).
- They are never sent back to the browser. When you edit a connection, the secret field is empty and shows "Stored. Leave empty to keep it." Type a new value only to replace it.
- They are kept only while the base address stays the same. If you change it, the form asks for the secret again, see [Changing and deleting](#changing-and-deleting).
- The user name and the name of the key header are not secret and are shown.
- People with `kpis.manage` or `workflows.manage` get a list with the name and the base address of each connection, nothing else.
- The answer of a test request never shows `Set-Cookie` headers.

Creating, changing and deleting a connection is written to the [audit log](./audit-log.md) with its name and base address.

## Using a connection

In the editor of an HTTP request (KPI source *HTTP request*, workflow step *Call an API*) the field *Connection* lists the connections. With one chosen, the address field becomes *Path* and shows the base address in front of it:

| Entered as path | Called |
| --- | --- |
| `/issue/ISMS-1` | `<base address>/issue/ISMS-1` |
| `search?jql=project=ISMS` | `<base address>/search?jql=project=ISMS` |
| empty | The base address itself. |
| a full address | That address, if it starts with the base address. Otherwise the request is refused. |

With *None (public address)* the field is *URL* and takes a full address.

How requests are built, with method, body, placeholders and the handling of answers, is described in [KPIs](../guide/kpis.md) and [Workflows](../guide/workflows.md).

## The request test

The request editor has the button *Send test request*. It sends the request as it stands and shows the status, the address that was called, the time it took and the answer (shortened after 20,000 characters).

- The test needs `kpis.manage` or `workflows.manage`.
- It uses the connection with its stored secret, so the builder can test without knowing the secret.
- In a workflow step, placeholders are filled from a record chosen for the test.
- Each test is written to the audit log as "http.tested" with the method and the address.
- At most 30 tests per minute.

> [!WARNING]
> A test really sends the request. A test of a POST, PUT, PATCH or DELETE creates, changes or deletes something on the other side.

There is no separate test button on the connection itself. To check a new connection, build a GET request with it in a KPI or workflow and test it there. To check only whether the server is reachable and its certificate trusted, use *Check a connection* under *Settings → Certificates*.

## Limits and safeguards

These apply to every HTTP request of a KPI or workflow step, with or without a connection:

| Rule | Value |
| --- | --- |
| Methods | GET, POST, PUT, PATCH, DELETE |
| Protocols | `http` and `https` only |
| Time limit | 20 seconds |
| Largest answer | 10 MB |
| Redirects | Not followed. The request fails and names the target. Enter the final address. |
| Link-local and cloud metadata addresses, such as `169.254.169.254` | Refused. The check is made on the address the connection goes to, not only on the name. |
| Ports of other protocols, such as 25 (mail) or 22 (SSH) | Refused |
| User name and password inside the address | Refused. Use a connection. |
| Next page of a KPI | Followed on the same host only, so a secret never travels elsewhere. |

Addresses inside your network are allowed, since that is where most of these APIs are. This is why `kpis.manage` and `workflows.manage` should only go to people you trust with outbound requests from the server, see [Permissions](./permissions.md).

Servers with a certificate of an internal certificate authority work once its root is uploaded under *Settings → Certificates*, see [Trusted certificates](./certificates.md).

## Changing and deleting

- Renaming a connection or changing its base address takes effect for every KPI and workflow step that uses it. Requests refer to the connection itself, not to its name.
- When you change the base address, enter the token, password or key again. The stored one was entered for the old address and is not sent to the new one: without a new token the change is refused, and a stored password or key is removed. This also holds for another path on the same server. A slash at the end makes no difference.
- When you change the *Authentication* type, enter the credentials for the new type. The secret of the old type is not carried over.
- Deleting a connection asks for confirmation. KPIs and workflow steps that use it stop working until another connection is chosen in them.
