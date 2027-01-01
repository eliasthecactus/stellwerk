# Integrations

Under *Settings → Integrations* you connect Stellwerk to four other systems: Microsoft 365 (through Microsoft Graph), d.velop documents (d.3), TOPdesk and Tenable. All four connections only read. The same tab holds the public [vulnerability data](#vulnerability-data) sources and the *HTTP connections* for any other API, described in [HTTP connections](./http-connections.md).

| Connection | Used for |
| --- | --- |
| *Microsoft 365* | KPIs that read figures from Microsoft Graph, for example MFA registration or device compliance. The accounts of Entra ID groups and enterprise applications for [access reviews](../guide/access-reviews.md), and the results of attack simulations in Microsoft Defender for [phishing simulations](../guide/training.md#phishing-simulations). |
| *d.velop documents (d.3)* | Referencing d.3 documents on any record. |
| *TOPdesk* | Referencing TOPdesk assets and tickets on any record, and KPIs computed from TOPdesk assets and tickets. |
| *Tenable* | Linking vulnerabilities and assets of Tenable Vulnerability Management or Tenable Security Center to vulnerabilities and assets. Nothing is imported. |

Each card has a switch in its title bar and a button *Save and test*, which saves the settings and tries the connection. A connection is active when its switch is on and its address (for Microsoft 365: the tenant ID) is filled in. Secrets are stored encrypted and shown as `********` afterwards.

A secret is only sent to the address it was entered for. If you change the address of d.3, TOPdesk or Tenable, the stored secret is removed: enter it again together with the new address. The same address written in another way, for example with a slash at its end, is no change. Microsoft 365 is always reached at the same address, so its secret stays.

If one of the systems uses a certificate of an internal certificate authority, upload its root first, see [Trusted certificates](./certificates.md).

## Microsoft 365 (Graph)

Lets computed KPIs, access reviews and phishing simulations read from Microsoft Graph. Stellwerk only sends GET requests, and only to `graph.microsoft.com`. Sending mail through Exchange Online is a separate setting with its own app registration, see [Mail](./mail.md).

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

For access reviews, phishing simulations and choosing people:

| Used for | Reads | Permission |
| --- | --- | --- |
| Access review of an Entra ID group | `/v1.0/groups/{id}/transitiveMembers` | `GroupMember.Read.All` |
| Access review of an enterprise application | `/v1.0/servicePrincipals/{id}/appRoleAssignedTo`, `/v1.0/users` | `Application.Read.All`, `User.Read.All` |
| Results of a phishing simulation | `/v1.0/security/attackSimulation/simulations` | `AttackSimulation.Read.All` |
| Searching people as reviewers of an asset, and with their phone numbers for the gaps of a [template](../guide/templates.md) | `/v1.0/users` with `$search` | `User.Read.All` |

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

## Tenable

Links vulnerabilities and assets of **Tenable Vulnerability Management** (the cloud service) or **Tenable Security Center** (on your own servers) to your records, the same way as documents of d.3 and assets of TOPdesk. **Nothing is imported**: no record is made or changed from Tenable, and there is no schedule. You create a vulnerability in the [vulnerability register](../guide/vulnerabilities.md) and link what belongs to it. Nothing is ever written to Tenable either.

### How to set it up

1. **Create a user of its own in Tenable** for Stellwerk, not an administrator.
   - *Tenable Vulnerability Management*: a user with the role **Basic** and, under *Settings → Access control*, the permission **Can View** on the assets to search (on the object *All Assets* for all of them).
   - *Tenable Security Center*: a user in an organisation whose group sees the **repositories** to search, with a role that may look at vulnerability data (for example *Auditor* or a role of your own with read access only).
2. **Create the API keys** of that user.
   - *Tenable Vulnerability Management*: sign in as an administrator, open the user under *Settings → Access control → Users*, and choose *Generate API keys*. Make sure API access is allowed for the user.
   - *Tenable Security Center*: API keys must be allowed under *System → Configuration → Security*. Then open the user under *Users*, and choose *Generate API keys*.
   - You get an access key and a secret key. The secret key is shown once.
3. **In Stellwerk**, under *Settings → Integrations*, card *Tenable*: switch it on, choose the product, and enter the *Access key* and the *Secret key*. *Address* is `https://cloud.tenable.com` for Tenable Vulnerability Management (the default), or the address of your Security Center, for example `https://sc.example.ch`.
4. Click **Save and test**. The message names the user the keys belong to (for Security Center also its role).

If your Security Center uses a certificate of an internal certificate authority, upload its root under *Settings → Certificates* first.

Everybody who may edit records can search Tenable with the rights of this user. Give it access only to what these people may see.

### What can be linked

| Kind | On | Search by |
| --- | --- | --- |
| *Vulnerability* (a plugin, one check of Tenable) | Vulnerabilities | Name, CVE or plugin ID |
| *Asset* | Vulnerabilities and assets | Host name or IP address |

Only the reference is stored: name, ID, severity and VPR of a vulnerability, or name, address and operating system of an asset. The fields of the record stay as people filled them in.

- The link of a vulnerability opens the public page of the plugin on `www.tenable.com`; the link of an asset opens your Tenable.
- *Tenable Vulnerability Management* lists at most 5000 vulnerabilities and assets at once. The search keeps that list in memory for five minutes, so something new can take that long to appear. In a larger tenant, search by CVE or plugin ID when a name is not found.
- *Tenable Security Center* searches an asset by its complete IP address or its DNS name.

### When something changes in Tenable

Stellwerk looks a linked object up again when the record is opened (at most every 15 minutes) and once a day in the background. A new name, severity or VPR is taken over on the reference, never on the record. What Tenable no longer has stays with its last copy and is marked *No longer in Tenable*. If Tenable cannot be reached, nothing changes.

As with the other connections, the keys are sent only to the address entered with them. For Tenable the product counts as well: if the address or the product changes, the stored keys are removed and must be entered again.

## Vulnerability data

The card *Vulnerability data* switches on three public sources for what is known about a CVE. They need no account. All are off by default, and while they are off Stellwerk makes no request to them at all.

| Source | Address | What is sent |
| --- | --- | --- |
| NVD (NIST) | `services.nvd.nist.gov` | One CVE ID per request, or the words of a search |
| CISA KEV | `www.cisa.gov` | Nothing: the whole catalogue is downloaded |
| EPSS (FIRST) | `api.first.org` | The CVE IDs of open vulnerabilities, up to 100 per request |

Host names, addresses and anything else about your organisation are never sent. The server must be allowed to reach these addresses over HTTPS (port 443).

The NVD allows 5 requests in 30 seconds without an API key and 50 with one. Stellwerk keeps to that limit, asks per CVE at most once a week and keeps the answer. Request a free key on the NVD website and enter it under *API key (optional)*; it is stored encrypted. KEV and EPSS are fetched once a day by the background job.

*Save and fetch now* saves the settings and fetches all switched-on sources at once. The card shows per source when it was last fetched and with what result.

See [Vulnerabilities](../guide/vulnerabilities.md) for what the data is used for.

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
| "… answered with a redirect (…) to …. Use the final address." | The address leads to another one, and redirects are not followed. Enter the address the message names, without the path that Stellwerk adds. |
| "… is a link-local or metadata address and cannot be called" | The address, or what its name resolves to, belongs to the machine or the cloud platform itself. Such addresses are never called, see [Security](../install/security.md#outgoing-requests-from-the-server). |
| "… rejected the credentials (401)" or "(403)" | Wrong key or password, or the account lacks the rights listed above. |
| "… did not answer with JSON. Check the address." | The address points at a web page, not at the system's API. For TOPdesk and d.3 enter the base address without a path. |
| "… did not answer in time" | No answer within 20 seconds. |
| "Microsoft sign-in failed: …" | Wrong tenant ID, client ID or secret, or an expired secret. The text after the colon comes from Microsoft. |
| "Connected to d.3, but the API key sees no repository" | The user of the API key has no access to a repository. |

Requests to d.3, TOPdesk, Tenable and Graph do not follow redirects. Enter the final address.

> [!WARNING]
> The connections call the addresses an administrator enters, from the server. Give `admin.settings` only to people you trust with that, see [Permissions](./permissions.md).
