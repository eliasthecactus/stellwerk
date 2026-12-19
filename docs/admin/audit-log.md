# Audit log

Stellwerk records every change in an audit log: who did what, when and from which address. Each entry carries the hash of the one before it, so changes to the log itself can be detected. The log is under *Administration → Audit log* and needs the permission `audit.read`, which the roles Administrator, ISMS Manager and Auditor hold.

## What is recorded

| Area | Actions |
| --- | --- |
| Signing in | Sign-in with password or single sign-on (`auth.login`), failed password sign-ins (`auth.login_failed`), password changes (`auth.password_changed`), a password reset on the command line (`user.password-reset`). |
| Users, groups, roles | Created, changed, deleted, enabled and disabled (`user.…`, `group.…`, `role.…`), also when single sign-on or SCIM does it. |
| API and SCIM tokens | Created and revoked (`token.created`, `token.revoked`). |
| Records | Created, changed, deleted (`record.…`), comments, links (`link.…`), attachments (`attachment.…`), references to d.3 and TOPdesk (`reference.…`). |
| Frameworks and controls | Frameworks created, changed, deleted, snapshots, requirements rated and mapped (`framework.…`, `requirement.…`, `control.mapped`). |
| KPIs | Defined, changed, deleted, values recorded and deleted, tests (`kpi.…`). |
| Policy acknowledgement | Campaigns started, extended, reminded and closed, recipients removed, and each confirmation (`acknowledgement.…`). |
| Forms | Forms created, changed, archived and deleted, forms sent, revoked and submitted, sent copies deleted (`form.…`, `form-request.deleted`). |
| Workflows | Created, changed, deleted, started, and approval decisions (`workflow.…`, `approval.…`). |
| Reports | Reports and report types created, changed, published, reopened and deleted (`report.…`, `report_type.…`). |
| Registers and fields | Registers created, changed and deleted (`register.…`). |
| Settings | Settings changed (`settings.updated`), integration tests (`integration.tested`), HTTP connections (`http-connection.…`), HTTP test requests (`http.tested`). |
| Certificates | Trusted certificates added and removed (`certificate.…`), the server certificate requested, installed or reset (`server-certificate.…`). |
| Backups | Made, failed, downloaded, uploaded, deleted, restore requested and restored, schedules changed (`backup.…`, `backup-schedule.…`). |

Reading is not recorded: opening a record or a list leaves no entry.

### What an entry holds

| Field | Content |
| --- | --- |
| *Time* | When it happened. |
| *Actor* | Who did it, as a name. |
| *Action* | The kind of action, for example `record.updated`. |
| *Summary* | What it was about, for example the reference and title of a record, or the address of a user. |
| *IP* | The address the request came from, where there was one. |
| Details | Further data for some actions, for example which fields of a record changed. Kept in the entry and available through the API. |
| Hash | The hash of the entry. Hover over a row to see it. |

The *Actor* is a person, or one of these:

| Actor | Meaning |
| --- | --- |
| A name followed by "(via MCP)" | The person acted through an MCP client with their API token. |
| A name followed by "(via AI assistant)" | The person applied a change the AI assistant proposed. |
| "Workflow engine" | A workflow step did it. |
| "Single sign-on" | An account was created at the first sign-in. |
| "SCIM provisioning" | The identity provider did it through SCIM. |
| An email address | A failed sign-in with this address. |

Secrets are not written to the log. A changed password is recorded as the fact that it changed, not as its value. A change of the settings is recorded as "Settings changed", without the values.

> [!NOTE]
> Behind a reverse proxy the *IP* column shows the proxy unless `TRUST_PROXY` is set. See [Reverse proxy](../install/reverse-proxy.md).

## Reading the log

The page shows the newest entries first, 100 per page, with *Previous* and *Next* at the bottom.

The search field above the table finds entries whose summary or actor contains the text. Type, for example, a reference such as `RSK-0012`, an email address or a name, and press Enter.

Through the API the log can also be filtered by the start of the action (for example `user.` for everything about users) and by the type of the thing concerned, and read in pages of up to 500 entries. See [API](../developers/api.md).

The history shown on each record is taken from the same log: it lists the entries of that record.

## The hash chain

Every entry is stored with two hashes:

- the hash of the entry before it,
- its own hash: SHA-256 over the hash before it and the content of the entry (time, actor, action, the thing concerned, summary, details and IP address).

The first entry builds on a fixed starting value of 64 zeros. Because each hash includes the one before, changing or removing an entry anywhere in the log breaks the chain from that point on.

### Verifying integrity

Press *Verify integrity* at the top of the page. Stellwerk recomputes every hash from the first entry to the last and compares it with what is stored.

| Result | Meaning |
| --- | --- |
| "OK" and a number | The chain is intact. The number is the count of entries checked. |
| "Chain broken at entry …" | The entry with this number, or the one before it, was changed, or entries before it were removed. |

A broken chain means that somebody or something changed the database outside the application. Keep the database as it is, compare it with a backup from before, and find out who had access to the data folder.

### What the chain can and cannot show

The chain shows that an entry was changed or removed after it was written. It protects against quiet edits of single entries.

It cannot protect against somebody who has full write access to the database file and rebuilds all hashes after a change, and it does not notice when the newest entries are cut off the end. For that, keep backups outside the reach of the server, protect the data folder, and note the number of entries and the newest hash at regular intervals if you need to prove the state of the log at a point in time. See [Backup and restore](../install/backup-and-restore.md) and [Security](../install/security.md).

## What the log keeps when things are deleted

The application never deletes or changes audit entries. There is no retention period and no function to clear the log.

| Deleted | What stays in the log |
| --- | --- |
| A record | All its entries, and a `record.deleted` entry with its reference and title. |
| A user | All entries of the person, with their name. The log stores the name as text, so it does not depend on the account. |
| A group, a role, a register of your own | The entries about it, and an entry for the deletion with its name. |
| A form with its sent copies, or single copies | An entry for each deletion, see [Forms](../guide/forms.md). |
| An attachment | An entry with the reference of the record and the file name. The file itself is gone. |
| A trusted certificate, an HTTP connection, a backup | An entry with its name. |

Users removed by SCIM are deactivated, not deleted, so their accounts stay as well.

The one thing that replaces the log is restoring a backup: a restore brings back all data in the state of the backup, the audit log included. Entries written after the backup was made are no longer in the live log. The state before the restore is backed up automatically first, so they are not lost. See [Backup and restore](../install/backup-and-restore.md).
