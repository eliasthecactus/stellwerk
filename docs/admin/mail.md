# Mail

Stellwerk sends mails for assignments, approvals, forms, policy acknowledgements and failed backups. It can deliver them through an SMTP server or through Exchange Online with Microsoft Graph. Everything is set under *Settings → Mail*.

## Choosing the delivery

| *Delivery* | Use it when |
| --- | --- |
| *Off* | No mail is sent. This is the default. Mails are still queued and go out once a delivery is set up. |
| *SMTP* | You have a mail server or relay that accepts SMTP, with STARTTLS, with TLS from the start (SMTPS), or without encryption. |
| *Exchange Online (Microsoft Graph)* | Your mailboxes are in Microsoft 365 and you do not want to open SMTP. |

*Sender address* is the address the mails come from, for example `isms@example.com`. With SMTP it is the From address. With Exchange Online it is also the mailbox that sends, unless you enter another one under *Sender mailbox*.

Press *Save* at the top of the page after changing anything. *Send test mail* saves too.

## SMTP

| Field | Meaning |
| --- | --- |
| *Host* | Name or address of the mail server. |
| *Port* | 587 by default. Usually 587 for STARTTLS, 465 for SMTPS, 25 for a relay inside the network. |
| *Security* | *STARTTLS*: the connection starts unencrypted and must switch to TLS, otherwise nothing is sent. *TLS (SMTPS)*: TLS from the first byte. *None*: no encryption, TLS is not used even if the server offers it. |
| *User* | Leave empty for a relay that needs no sign-in. |
| *Password* | Stored encrypted. Shown as `********` afterwards. Leave the mask in place to keep it. If *Host* or *Port* changes, the stored password is removed and must be entered again. |

If the mail server uses a certificate of an internal certificate authority, upload its root under *Settings → Certificates*, see [Trusted certificates](./certificates.md). *Check a connection* on that page tests port 25 and 587 with STARTTLS.

> [!WARNING]
> With *None* the mails and the password travel unencrypted. Use it only for a relay inside a trusted network.

## Exchange Online through Microsoft Graph

Stellwerk signs in to Microsoft with an app registration (client credentials) and sends through the `sendMail` call of Microsoft Graph. Sent mails are not saved to the *Sent Items* folder of the mailbox.

### In Entra ID

1. Register an application under *App registrations → New registration*. No redirect URI is needed.
2. Under *API permissions* add the Microsoft Graph **application** permission `Mail.Send` and grant admin consent.
3. Under *Certificates & secrets* create a client secret.
4. Restrict the application to the sender mailbox with an application access policy in Exchange Online. Without it, `Mail.Send` as an application permission allows sending as any mailbox of the tenant.

### In Stellwerk

| Field | Meaning |
| --- | --- |
| *Tenant ID* | The directory (tenant) ID. |
| *Client ID* | The application (client) ID. |
| *Client secret* | The value of the secret. Stored encrypted. |
| *Sender mailbox* | The mailbox to send from. Defaults to the *Sender address*. |

The server must reach `login.microsoftonline.com` and `graph.microsoft.com`.

> [!NOTE]
> This app registration is separate from the Microsoft 365 connection for KPIs under *Settings → Integrations*, see [Integrations](./integrations.md).

## Test mail

When a delivery is chosen, the card shows *Send test mail* with an address field, filled with your own address. The button saves the settings and sends a mail with the subject "Test mail from Stellwerk" (or your product name) right away, without the queue. A failure shows the answer of the mail server or of Microsoft, for example a rejected sign-in.

## The outbox

All other mails are queued and sent in the background:

- The queue is worked on every 15 seconds.
- A mail that fails is tried again, up to five times in total. After that it is marked as failed.
- While *Delivery* is *Off*, mails stay queued.

The card *Outbox* on the same page lists the last 100 mails with time, subject, recipient, the last error and a status:

| Status | Meaning |
| --- | --- |
| `queued` | Waiting, or failed and waiting for the next attempt. The last error is shown next to the recipient. |
| `sent` | Handed over to the mail server or to Microsoft Graph. |
| `failed` | Given up after five attempts. |

A failed mail is not sent again by itself. Fix the cause and trigger the mail again where it came from, for example with a reminder in the acknowledgement campaign.

## Which mails the system sends

| Mail | Goes to | When |
| --- | --- | --- |
| Assignment ("Assigned to you: …") | The new owner of a record | Somebody else, a workflow, a control test or the API makes them the owner of a record. Not for what people assign to themselves, not to deactivated users, and not if the person switched these mails off under *Profile*. |
| Approval request ("Approval requested: …") | The approvers | A workflow reaches an approval step. |
| Reminder ("Due: …", "Reporting deadline: …") | The owner of the records | A date of a record comes within the days set under *Reminders*, or has passed. One mail per person and run, each date once when it is close and once when it has passed. |
| Asset review ("Review due: …", "Review overdue: …") | The reviewers of an asset with *Remind by email*, also people without an account | The review of the asset starts, and once more when its date has passed. See [Review cycle of an asset](../guide/registers.md#review-cycle-of-an-asset). |
| Weekly summary ("Your week: …") | Everybody with something on their desk | On the weekday and from the hour set under *Reminders*. Lists overdue and upcoming records, open approvals and policies to acknowledge. |
| Workflow mail | The recipients set in the step | A workflow reaches a *send mail* step. Subject and text come from the step. |
| Form | The recipient of the form | A form is sent to an email address, by hand or by a workflow. The mail carries the personal link. |
| Policy acknowledgement and reminder | The recipients of the campaign, internal and external | A policy is sent for acknowledgement, and again as a reminder while the confirmation is open. |
| Backup failed | The addresses under *Settings → Backup → Mail on failure* | A scheduled backup fails. |
| Test mail | The address you enter | You press *Send test mail*. |

Assignment mails and acknowledgement mails are written in the language of the recipient (English or German), or in the *Default language* under *Settings → General*.

See [Workflows](../guide/workflows.md), [Forms](../guide/forms.md), [Policy acknowledgement](../guide/policy-acknowledgement.md), [Profile](../guide/profile.md) and [Backup and restore](../install/backup-and-restore.md) for these features.

## Reminders

The card *Reminders* under *Settings → Mail* controls the mails about dates:

| Setting | Meaning |
| --- | --- |
| *Remind owners when a date comes close or has passed* | Switches the reminder mails on. Covered are due dates, review dates, *Valid until*, contract ends and the reporting deadlines of incidents, for records in an open status. |
| *Days ahead* | How many days before the date the first reminder is sent, 1 to 60. Default: 7. |
| *Send a weekly summary* | Switches the summary on |
| *Weekday* and *From (hour, server time)* | When the summary goes out. The hour follows the time zone of the server (`TZ`). Default: Monday from 7. |

Both are switched on after installation and need a working mail delivery. Each person can switch them off for themselves under *Profile*.

## How mails look

Every mail has the same frame: the logo or the organisation name at the top, the text, an optional button in the accent colour (for example "Open RSK-0001") and the line "Sent by the ISMS of" with the organisation name. The name is the *Organisation name* under *Settings → General*, or the product name if it is empty. Logo and colour come from [Branding](./branding.md).

Links in mails start with the public address in `BASE_URL`, see [Configuration](../install/configuration.md).
