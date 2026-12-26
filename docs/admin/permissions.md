# Permissions

This page lists every permission key, what it allows, and which permissions the built-in roles hold. Permissions are bundled into roles under *Administration → Roles*, see [Users, groups and roles](./users-groups-roles.md).

## How a permission is checked

A permission is a key of the form `area.action`, for example `risks.read` or `workflows.manage`. A user holds a permission when one of their roles contains:

- the key itself, for example `risks.read`,
- the wildcard of its area, for example `risks.*`, which covers every key that starts with `risks.`,
- or `*`, which covers everything. This is what *Everything (administrator)* in the role editor sets.

There is no way to deny a permission. A user's permissions are the union of all their roles.

In the role editor an area wildcard such as `risks.*` shows as all four boxes of the register ticked. When you untick one box, the wildcard is replaced by the remaining single rights.

## Permissions per register

Every register has the same four rights. Replace `<register>` with the key of the register.

| Key | Label in the role editor | Allows |
| --- | --- | --- |
| `<register>.read` | *Read* | See all records of the register: lists, search, CSV export, the record with its links, comments, attachments and history. The register counts for the gap check and the dashboard of this person. |
| `<register>.create` | *Create* | Create records. Without `read`, the person sees only records they created or own (the "own" scope). Without `update`, status and owner cannot be set when creating. |
| `<register>.update` | *Update* | Edit records, add and remove links, attachments and references to d.3 and TOPdesk. |
| `<register>.delete` | *Delete* | Delete records. |

Details that follow from these rights:

- **Comments**: everybody who can see a record can comment on it.
- **Links**: adding a link needs `update` on the first record and `read` on the second. Removing a link needs `update` on one of the two. Linked records of a register the person may not read are not shown.
- **Attachments**: adding needs `update`, or being the creator of the record. Removing needs `update`, or being the person who uploaded the file.
- **AI text help**: needs `create` or `update` in the register.

### Register keys

| Register | Key | Reference prefix |
| --- | --- | --- |
| Assets | `assets` | AST |
| Risks | `risks` | RSK |
| Threats and weaknesses | `threats` | THR |
| Trainings | `trainings` | TRN |
| Continuity plans | `bc_plans` | BCP |
| Continuity exercises | `bc_exercises` | BCX |
| Vulnerabilities | `vulnerabilities` | VUL |
| Processing activities | `processing_activities` | PRA |
| DPIAs | `dpias` | DPI |
| Controls | `controls` | CTL |
| Evidence | `evidence` | EVD |
| Policies | `policies` | POL |
| Incidents & accidents | `incidents` | INC |
| Suppliers | `suppliers` | SUP |
| Audits | `audits` | AUD |
| Findings | `findings` | FND |
| Tasks | `tasks` | TSK |

Registers you create yourself get the same four rights under their own key, see [Registers and fields](./registers-and-fields.md).

Two register rights have an extra meaning:

- `controls.read` also opens the assurance overview of the controls.
- `evidence.create` allows recording a test result on a control, and `evidence.read` shows the evidence of a control.

## Other permissions

These rights do not belong to one register. In the role editor they are listed under *Other*.

| Key | Label | Allows |
| --- | --- | --- |
| `risks.accept` | Risks: accept formally | Accept a risk in one's own name and revoke an acceptance, see [Registers](../guide/registers.md). Part of `risks.*`, so the role *ISMS Manager* has it. |
| `dpias.sign_off` | DPIAs: sign off | Sign off a DPIA with a sealed decision, see [Data protection](../guide/data-protection.md). Part of `dpias.*`, so the role *ISMS Manager* has it. |
| `exceptions.approve` | Exceptions: approve or reject | Decide on an exception requested by somebody else, see [Exceptions](../guide/exceptions.md). Part of `exceptions.*`, so the role *ISMS Manager* has it. |
| `bc_plans.approve` | Continuity plans: approve, retire and confirm | The same for continuity plans, see [Business continuity](../guide/business-continuity.md). Part of `bc_plans.*`. |
| `policies.approve` | Policies: approve, retire and confirm | Approve a policy in review and publish it as the version in force, retire it, or confirm it without change, see [Document control](../guide/document-control.md). Part of `policies.*`, so the role *ISMS Manager* has it. |
| `forms.read` | Forms: read | See forms, what was sent and the answers. |
| `forms.manage` | Forms: build and send | Build and change forms, send them, revoke and delete them. Includes reading. |
| `workflows.read` | Workflows: read | See workflows, their runs and all approval requests. |
| `workflows.manage` | Workflows: manage | Create, change, delete and start workflows, decide any approval, use HTTP connections in steps and send test requests. Includes reading. |
| `frameworks.read` | Frameworks: read | See frameworks, requirements, ratings and mappings. |
| `frameworks.manage` | Frameworks: map and assess | Create and change frameworks, rate requirements, map controls, take snapshots. Includes reading. |
| `kpis.read` | KPIs: read | See KPIs and their values. |
| `kpis.manage` | KPIs: define and record | Create, change and delete KPIs, record values, run computed KPIs, use HTTP connections and send test requests. Includes reading. |
| `acknowledgements.read` | Acknowledgements: read | See acknowledgement campaigns and who has confirmed. |
| `acknowledgements.manage` | Acknowledgements: start and close campaigns | Send a policy for acknowledgement, add recipients, remind, close. Includes reading. |
| `campaigns.read` | Training campaigns: read | See training campaigns and phishing simulations with who completed. Per-person phishing results are not shown. See [Awareness and training](../guide/training.md). |
| `campaigns.manage` | Training campaigns: start, import and close | Assign trainings, import completions and phishing results, remind and close. Sees per-person phishing results when they are kept. Includes reading. |
| `access_reviews.read` | Access reviews: read | See access reviews with their accounts and how each was decided. See [Access reviews](../guide/access-reviews.md). |
| `access_reviews.manage` | Access reviews: start, load accounts and close | Start access reviews, load their accounts, send, remind and close. Includes reading. |
| `reports.read` | Reports: read | See reports and report types. A published report is shown in full, whatever registers the reader may read. |
| `reports.write` | Reports: create, fill in and publish | Create, fill in, publish, reopen and delete reports. Includes reading. |
| `reports.design` | Reports: design report types | Create, change, copy and delete report types. Includes reading. |
| `ai.chat` | AI chat: ask the ISMS | Use the chat *Ask the ISMS*, with and without changes, see [AI assistant](./ai.md). The chat answers from what the person may read; a change it prepares is applied with the person's own rights. Without it the entry is missing in the navigation. Text help and *AI review* do not need it. |
| `audit.read` | Audit log: read | Open *Administration → Audit log* and verify its integrity. |
| `admin.users` | Administer users, groups and roles | The pages *Users*, *Groups* and *Roles*. |
| `admin.settings` | Administer settings, registers and fields | The pages *Settings* (including mail, single sign-on, SCIM tokens, integrations, HTTP connections, certificates, backups) and *Registers and fields*. |

> [!WARNING]
> `admin.users` lets a person give any role to anybody, including Administrator to themselves. `workflows.manage` and `kpis.manage` let a person make the server call addresses they enter, also inside your network. `admin.settings` lets a person change where the server sends data (mail, AI, integrations). Give these four only to people you trust with that.

Training campaigns and access reviews were covered by `campaigns.read` and `campaigns.manage` together until the permissions were separated. Every role that held one of them then got its counterpart for access reviews once, so nobody lost anything by the update.

Everybody who is signed in can do the following without a special permission: see their own work and approvals addressed to them or their groups, confirm policies sent to them, complete the trainings assigned to them, decide the accounts of access reviews sent to them, change their profile and create personal API tokens. An API token acts with the permissions of its owner, see [API](../developers/api.md).

## Built-in roles

The built-in roles are created at the first start with these permissions. "All built-in registers" means the ten registers in the table above.

| Role | Permissions |
| --- | --- |
| Administrator | `*` |
| ISMS Manager | `<register>.*` for all built-in registers, `forms.read`, `forms.manage`, `workflows.read`, `workflows.manage`, `frameworks.*`, `kpis.*`, `acknowledgements.*`, `campaigns.read`, `campaigns.manage`, `access_reviews.read`, `access_reviews.manage`, `reports.*`, `ai.chat`, `audit.read` |
| Contributor | `<register>.read`, `<register>.create` and `<register>.update` for all built-in registers, `forms.read`, `workflows.read`, `frameworks.read`, `kpis.read`, `acknowledgements.read`, `campaigns.read`, `access_reviews.read`, `reports.read`, `ai.chat` |
| Auditor | `<register>.read` for all built-in registers, `forms.read`, `workflows.read`, `frameworks.read`, `kpis.read`, `acknowledgements.read`, `campaigns.read`, `access_reviews.read`, `reports.read`, `ai.chat`, `audit.read` |
| Employee | `incidents.create`, `policies.read`, `tasks.read`, `tasks.update`, `ai.chat` |

The same as a matrix:

| | Administrator | ISMS Manager | Contributor | Auditor | Employee |
| --- | --- | --- | --- | --- | --- |
| Built-in registers: read | yes | yes | yes | yes | policies and tasks, own incidents |
| Built-in registers: create | yes | yes | yes | no | incidents |
| Built-in registers: edit | yes | yes | yes | no | tasks |
| Built-in registers: delete | yes | yes | no | no | no |
| Forms | manage | manage | read | read | no |
| Workflows | manage | manage | read | read | no |
| Frameworks | manage | manage | read | read | no |
| KPIs | manage | manage | read | read | no |
| Acknowledgements | manage | manage | read | read | no |
| Training campaigns | manage | manage | read | read | no |
| Access reviews | manage | manage | read | read | no |
| Reports | read, write, design | read, write, design | read | read | no |
| AI chat | yes | yes | yes | yes | yes |
| Audit log | read | read | no | read | no |
| Users, groups, roles | yes | no | no | no | no |
| Settings, registers and fields | yes | no | no | no | no |

Notes:

- Only Administrator holds `admin.users` and `admin.settings`.
- The built-in roles other than Administrator do not cover registers you create yourself. Choose the roles when you create the register, or tick the rights under *Roles* afterwards.
- You can change the permissions of the built-in roles. The tables above show the state after installation.
- When a register of your own is deleted, its permissions are removed from all roles.
