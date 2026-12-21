# Integrations

Under *Settings → Integrations* you connect Stellwerk to three other systems: Microsoft 365 (through Microsoft Graph), d.velop documents (d.3) and TOPdesk. All three connections only read. The same tab holds the *HTTP connections* for any other API, described in [HTTP connections](./http-connections.md).

| Connection | Used for |
| --- | --- |
| *Microsoft 365* | KPIs that read figures from Microsoft Graph, for example MFA registration or device compliance. |
| *d.velop documents (d.3)* | Referencing d.3 documents on any record. |
| *TOPdesk* | Referencing TOPdesk assets and tickets on any record, and KPIs computed from TOPdesk assets and tickets. |

Each card has a switch in its title bar and a button *Save and test*, which saves the settings and tries the connection. A connection is active when its switch is on and its address (for Microsoft 365: the tenant ID) is filled in. Secrets are stored encrypted and shown as `********` afterwards.

If one of the systems uses a certificate of an internal certificate authority, upload its root first, see [Trusted certificates](./certificates.md).

## Microsoft 365 (Graph)

Lets computed KPIs read from Microsoft Graph. Stellwerk only sends GET requests, and only to `graph.microsoft.com`. Sending mail through Exchange Online is a separate setting with its own app registration, see [Mail](./mail.md).

### In Entra ID

1. Register an application under *App registrations → New registration*. No redirect URI is needed.
2. Under *API permissions* add the Microsoft Graph **application** permissions for what your KPIs read, and grant admin consent.
3. Under *Certificates & secrets* create a client secret.

Which permissions you need depends on the Graph requests your KPIs make. For the ready-made KPIs:

| Ready-made KPI | Reads | Permission, for example |
| --- | --- | --- |
| MFA registration, administrators without MFA | `/v1.0/reports/authenticationMethods/userRegistrationDetails` | `AuditLog.Read.All` |
| Intune compliance, encryption, devices without contact | `/v1.0/deviceManagement/managedDevices` | `DeviceManagementManagedDevices.Read.All` |
| Secure Score | `/v1.0/security/secureScores` | `SecurityEvents.Read.All` |

For KPIs with other Graph requests, look up the permission in the Microsoft Graph documentation of that request. Grant only read permissions.

### In Stellwerk

| Field | Enter |
| --- | --- |
| *Tenant ID* | The directory (tenant) ID, or the domain name of the tenant. |
| *Application (client) ID* | The ID of the app registration. |
| *Client secret* | The value of the secret. |

*Save and test* signs in to Microsoft with these values. A success says "Microsoft accepted the app registration". This proves the tenant, the client ID and the secret. It does not prove the permissions: whether a KPI may read its data shows when you use *Try it* on the KPI. See [KPIs](../guide/kpis.md).

## d.velop documents (d.3)

Lets people reference d.3 documents on records. Works with a d.velop cloud tenant and with d.3one on your own servers. Stellwerk stores only the reference (ID, title and link). The document stays in d.3 and opens there, with the rights of the person who clicks the link.

### In d.velop

Create an API key for a user who may read the documents that should be referenced: *Configuration → Login options → API keys*. Searches run with the rights of this user, so everybody who may search in Stellwerk can find the titles of the documents this user sees. Use a dedicated user with read access to what the ISMS needs, not an administrator.

### In Stellwerk

| Field | Enter |
| --- | --- |
| *Address* | Cloud: `https://<tenant>.d-velop.cloud`. On your own servers: the address of d.3one. |
| *API key* | The key from d.velop. |
| *Repository ID* | Leave empty to use the first repository the key sees. Enter an ID to use another one. |

*Save and test* connects and lists all repositories with their names and IDs. If a *Repository ID* is entered that is not among them, the test says so and lists the ones available.

### What people can do

- Search: the d.3 full-text search, up to 20 results.
- Add a document by its ID or by pasting its link from d.3.
- Record a document as evidence of a control test, see [Controls and evidence](../guide/controls-and-evidence.md).
- Mark a document as the source document of a policy, so its version and state are compared with the policy, see [Policy acknowledgement](../guide/policy-acknowledgement.md).

Stellwerk looks referenced documents up again when a record is opened and once a day in the background, at most 60 every five minutes. Title, version, state and the date of the last change follow d.3. A document d.3 no longer returns is marked as gone and keeps its last copy. Because these checks run with the rights of the API key's user, do not take that user's read access away from documents the ISMS references.

## TOPdesk

Lets people reference TOPdesk assets and tickets on records, and lets KPIs count TOPdesk assets and tickets.

### In TOPdesk

Use an operator account with an **application password** (created in TOPdesk under *My settings*). The operator needs read access to:

- the REST API,
- asset management,
- incidents.

This is the same kind of access [TopFeed](https://github.com/eliasthecactus/topfeed) uses. Searches and KPIs run with the rights of this operator. Use a dedicated operator with read access only.

### In Stellwerk

| Field | Enter |
| --- | --- |
| *Address* | The address of TOPdesk, for example `https://company.topdesk.net`. A pasted address that ends in `/tas` or `/tas/api` is shortened when saving. |
| *Operator login* | The login name of the operator. |
| *Application password* | The application password, not the password the operator signs in with. |

*Save and test* asks TOPdesk for its API version. A success says "Connected to TOPdesk".

### What people can do

- Assets are found by a part of their name.
- Tickets are found by their number or by the start of their short description. TOPdesk offers no "contains" search for tickets.
- A ticket can also be added by its number or by pasting its link, an asset by pasting its link.
- KPIs can use the assets of a template and the tickets as a source, see [KPIs](../guide/kpis.md).

### Read only, with a copy

Stellwerk only reads from TOPdesk. It never creates, changes or archives anything there, and it does not copy TOPdesk assets into the asset register. You search for an asset or ticket and reference it on a record.

With the reference, Stellwerk keeps a copy of the name and the details shown on the card. When somebody opens the record, the referenced assets and tickets are read again, at most every 15 minutes each:

- If the name or the status changed, the copy follows. An archived asset is marked *Archived in TOPdesk*.
- If the asset or ticket no longer exists in TOPdesk, the reference stays. It shows the last copy with the note *No longer in TOPdesk* and the date of that copy, and no longer links to TOPdesk.
- If TOPdesk cannot be reached, nothing changes.

## References on records

When d.3 or TOPdesk is connected, every record shows a *References* card.

- Searching needs the right to edit records in at least one register, because results come with the rights of the configured account, not of the person.
- Adding and removing a reference needs the edit permission of the register the record belongs to.
- Both are written to the history of the record and to the [audit log](./audit-log.md).

Switching a connection off hides the search. References that were already added stay on the records.

See [Records](../guide/records.md) for how references are used.

## Testing and errors

*Save and test* writes "integration.tested" to the audit log. Typical failures:

| Message | Likely cause |
| --- | --- |
| "… could not be reached" | Wrong address, no network route from the server, or a certificate that is not trusted. Check the address under *Settings → Certificates → Check a connection*. |
| "… rejected the credentials (401)" or "(403)" | Wrong key or password, or the account lacks the rights listed above. |
| "… did not answer with JSON. Check the address." | The address points at a web page, not at the system's API. For TOPdesk and d.3 enter the base address without a path. |
| "… did not answer in time" | No answer within 20 seconds. |
| "Microsoft sign-in failed: …" | Wrong tenant ID, client ID or secret, or an expired secret. The text after the colon comes from Microsoft. |
| "Connected to d.3, but the API key sees no repository" | The user of the API key has no access to a repository. |

Requests to d.3, TOPdesk and Graph do not follow redirects. Enter the final address.

> [!WARNING]
> The connections call the addresses an administrator enters, from the server. Give `admin.settings` only to people you trust with that, see [Permissions](./permissions.md).
