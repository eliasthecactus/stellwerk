# Records

A record is one entry in a register: one risk, one control, one supplier. All registers work the same way, so what you learn here applies everywhere. The registers themselves are described in [Registers](./registers.md).

## What every record has

| Part | Description |
| --- | --- |
| Reference | Assigned automatically from the prefix of the register and a running number, for example `RSK-0001`. It does not change. |
| *Title* | Required, up to 300 characters |
| *Status* | One of the statuses of the register. Some statuses count as closed, for example *Closed* for a risk. Closed records drop out of the open counts and of most checks. |
| *Owner* | The person responsible. May be left as *Nobody*. |
| Fields | The fields of the register, grouped in sections |
| *Created*, *Updated* | Set automatically |

## The list of a register

Open a register in the sidebar to see its records.

- **Search:** type into the search field and press Enter. It searches the title, the reference and the contents of the fields.
- **Filters:** the *Status* drop-down, up to two further drop-downs for the first choice fields of the register (for example *Category* for risks), and the checkboxes *Open only* and *Mine*. Filters that come from elsewhere, for example from a click on the dashboard, appear as chips you can remove.
- **Sorting:** click a column header. Click again to reverse the order. By default the most recently updated records come first. Controls are sorted by reference.
- **Pages:** 50 records per page, with *Previous* and *Next*.

The columns are *Reference*, *Title*, *Status*, the list fields of the register, *Owner* and *Updated*.

### Saved views

A view remembers the search, the filters and the sorting of a list.

1. Set the list up the way you need it.
2. Click *Views*, enter a name and click *Save*.
3. Open the view again from the same menu.

Tick *Show this view to everyone* to offer it to all who may read the register. A shared view can be removed by the person who saved it and by administrators.

### Changing several records at once

Tick the box in front of the records, or the box in the header for all records on the page. A bar appears above the list:

- **Set status** and **Set owner** apply at once to all ticked records.
- A **date field** of the register (for example *Next review*) is set with *Set*.
- **Delete** removes the ticked records after a confirmation.

Up to 500 records can be changed in one go. Each record is checked like a single edit: records you may not change, or that would become invalid, are left out and counted as *failed*. Every change is in the history of its record. Owners get no assignment mail for a change made this way.

## Importing from a spreadsheet

*Import* in the header of a register takes records from a CSV file or from cells copied out of a spreadsheet. You need the right to create records in the register, and to update them if the file changes existing ones.

1. Click *Import*. Choose a CSV file, or copy the cells in your spreadsheet and paste them into the field. The first line holds the column names.
2. Click *Check*. Each column is matched to a field by its name, in English or German. Correct the match where needed, or choose *Leave out*.
3. The check lists every row as *new*, *update* or *error*, with the reason. Nothing is saved yet.
4. Click *Import*. Rows with errors are left out.

| Column | Meaning |
| --- | --- |
| `ref` or *Reference* | Updates the record with this reference. Rows without it create records. Empty cells keep the value the record has. |
| *Title* | Required for new records |
| *Status* | The name or key of a status. Empty: the first status of the register. |
| *Owner* | Email address or name of a user |
| A field of the register | Choice fields take the label or the key, dates `2026-11-05` or `05.11.2026`, yes/no fields `yes`, `no`, `ja`, `nein`, `1` or `0` |

Commas, semicolons and tabs are recognised as separators. The one used in the heading row counts, and a heading may stand on two lines. A file may hold up to 2000 rows and 2 MB.

> [!NOTE]
> Excel files (`.xlsx`) are not read directly. Save the sheet as CSV, or copy the cells and paste them.

## Creating and editing

1. Open the register and click *New*.
2. Enter a *Title*, choose *Status* and *Owner*, and fill in the fields. Fields marked as required must be filled.
3. Click *Save*.

To change a record, open it and click *Edit*. *Status* and *Owner* can also be changed directly in the card on the right of the record. These two changes are saved immediately.

*Delete* asks first and names the record. A deleted record leaves all lists, reports and linked records and moves to the recycle bin.

### When two people edit the same record

Saving the form changes only the fields you changed. If somebody else changed other fields of the record while you were editing, both changes stay.

If somebody else changed one of the same fields, nothing is saved yet. A dialog names those fields, who changed them and when. *Replace with my values* saves your version; *Cancel* returns to the form with your changes, so you can look at the history first.

### Recurring tasks

A task with a value in *Repeats* (weekly, monthly, quarterly, every six months, yearly) comes back. When it is set to *Done*, the next task is created with the same title, description, priority, owner, visibility and links, and with the next due date. The two tasks are linked, and the history of the finished one names its successor.

- The rhythm follows the due date, not the day the work was done. A monthly task due on the 15th stays on the 15th.
- A series keeps the day it started with. One that starts on 31 January is due on 28 February, then on 31 March again. If you move the due date of one task by hand, the series continues from that date.
- Due dates that have already passed are skipped. A task closed three months late is followed by one task, not three.
- A task without a due date counts from the day it is done.
- *Cancelled* ends the series. To stop a series otherwise, clear *Repeats* before closing the task.
- A task is followed once, also when it is reopened and closed again.

### Recycle bin

*Recycle bin* in the menu behind your name lists the deleted records of the registers you may delete in, with who deleted them and when.

- *Restore* puts a record back as it was, with its links, comments, attachments and history. A restored control or piece of evidence counts again for control assurance.
- *Delete for good* removes a record with its links, comments and attachments. This cannot be undone and needs the permission to administer settings. The audit log keeps its entries about the record.

Deleted records stay in the recycle bin until somebody deletes them for good. Nothing is emptied automatically.

> [!NOTE]
> What you can do depends on your role, per register: read, create, update and delete. If you may create but not read records in a register, you see only the records you created or own, and the form shows only the *Title* and the fields. See [Permissions](../admin/permissions.md).

### Field types

| Type | How you fill it in |
| --- | --- |
| Text | One line |
| Long text | Several lines. Has the *AI* menu when an AI provider is connected. |
| Formatted text (Markdown) | Several lines with Markdown formatting. Has the *AI* menu as well. |
| Choice | Drop-down with fixed options |
| Number | A number |
| Date, date and time | A date picker |
| Yes / no | Two buttons |
| Email, link | An email address or a web address |
| Rating | Buttons 1 to 5, or the levels of the risk method with their names for likelihood, impact and protection needs |
| Computed | Filled by Stellwerk, for example the *Score* of a risk or the *Assurance* of a control. Not editable. |

The *AI* menu is described in [Gap check and AI](./gap-check-and-ai.md).

## Links and relations

Links connect records, also across registers. They appear in the *Links* card of both records.

1. Open a record and click *Add link*.
2. Choose the relation.
3. Type into *Search for a record…* and pick the other record.

| Relation | Typical use |
| --- | --- |
| `related` | General connection without a specific meaning |
| `mitigates` | A control mitigates a risk |
| `affects` | A risk or an incident affects an asset |
| `depends_on` | An asset depends on another asset or on a supplier |
| `caused_by` | An incident or a finding was caused by something recorded elsewhere |
| `evidence_for` | An evidence record proves a control |
| `provided_by` | An asset or a service is provided by a supplier |

A link has a direction. The arrow in the *Links* card shows whether it leads away from this record or towards it. Remove a link with the X next to it.

Rules:

- To link, you must be allowed to update this record and to read the other one.
- A record cannot be linked to itself, and the same link is stored only once.
- Links to records in registers you may not read are hidden from you.

> [!TIP]
> The relations `mitigates` and `evidence_for` carry meaning for the gap check and for control assurance. Use them where they apply instead of `related`.

## Restricting who sees a record

Some records are not for everyone who may read the register: a personnel incident, a risk about a named supplier, a finding under investigation. Such a record can be restricted.

1. Open the record. In the card on the right, click *Change* next to *Visible to*.
2. Click *Restrict* and choose the groups that may see the record. Without a group, only the owner, the person who created it and administrators see it.
3. *Open to everyone* lifts the restriction.

You need the right to edit the record. For everybody else a restricted record does not exist: it is missing in lists, the search, links on other records, the gap check, the CSV export, the API, MCP and the answers of the AI assistant. In the list, a lock marks restricted records.

Tasks that a workflow creates for a restricted record are restricted in the same way.

> [!WARNING]
> Figures still count restricted records: the tiles and charts of the dashboard, KPIs and the numbers in reports. Lists in reports show *Restricted record* instead of the title. A mail that a workflow sends about a restricted record is not held back, so check the workflows of the register before you rely on a restriction.

## Comments

The *Comments* tab holds the discussion about a record. Write into *Write a comment…* and click *Comment*. Everyone who may read the record may comment. Workflows and returned forms add comments as well, for example the decision on an approval.

## History

The *History* tab lists what happened to the record: who did what and when, and for changed fields the old and the new value. It is built from the audit log and shows the last 200 entries. Added links, references and attachments appear there too.

### Earlier versions

Every change in the history that was followed by another one has *Compare with today*. It lists the fields that were different after that change, with the value then and the value today.

With the permission to update the record, tick the fields you want back and choose *Restore selected fields*. Restoring is a new change like any other: it is checked, logged, and nothing of the history in between is lost.

Not everything can be restored from here: the visibility of a record is changed on the record itself, calculated fields follow their inputs, and long texts changed before version 0.16 are only known in their shortened form.


## Attachments

Use *Upload* in the *Attachments* card to add files to a record, such as a contract, a screenshot or a report. Files can be downloaded and deleted there. Uploading needs the permission to update the record, or you must be the person who created it. The maximum file size is set by the administrator (25 MB unless changed, see [Configuration](../install/configuration.md)).

## External references (d.3, TOPdesk and Tenable)

A record can point to documents in d.3 and to assets or tickets in TOPdesk without copying them. Vulnerabilities and assets can also point to Tenable. The *References* card appears when one of these systems is connected, or when the record already has references. Connecting the systems is described in [Integrations](../admin/integrations.md).

1. Click *Add* in the *References* card.
2. Choose the source and the kind of reference.
3. Search for the item, or enter it directly:

| Source | Search | Direct entry |
| --- | --- | --- |
| d.3 document | *Full-text search in d.3* | *Document ID or link* |
| TOPdesk asset | *Part of the asset name* | *Exact asset name or link* |
| TOPdesk ticket | *Ticket number, or the start of the short description* | *Ticket number or link* |
| Tenable vulnerability (on vulnerabilities) | *Name, CVE or plugin ID* | *Plugin ID or link* |
| Tenable asset (on vulnerabilities and assets) | *Host name or IP address* | *Exact host name, IP address or asset ID* |

Adding and removing references needs the permission to edit the record and is written to the history.

Stellwerk only reads from d.3, TOPdesk and Tenable. It looks referenced objects up again when the record is opened (at most every 15 minutes) and once a day in the background. A changed title or version is taken over. An object the other system no longer has stays on the record with the last copy and is marked *No longer in d.3*, *No longer in TOPdesk* or *No longer in Tenable*. The gap check names d.3 documents that are gone. Note that the check runs with the rights of the d.3 user of the connection: a document that user may no longer read counts as gone.

On a control, a d.3 document can be recorded as evidence, see [Controls and evidence](./controls-and-evidence.md). On a policy, a d.3 document can be its source document, see [Policy acknowledgement](./policy-acknowledgement.md).

## Other cards on a record

Depending on the register and on your permissions, a record shows further cards:

| Card | Where | Described in |
| --- | --- | --- |
| *What is missing* | All records | [Gap check and AI](./gap-check-and-ai.md) |
| *Evidence*, *Covers requirements* | Controls | [Controls and evidence](./controls-and-evidence.md), [Frameworks](./frameworks.md) |
| *Acknowledgements*, *Approved versions* | Policies | [Policy acknowledgement](./policy-acknowledgement.md) |
| *Forms* | Shown when you may see forms | [Forms](./forms.md) |

## CSV export

*Export CSV* in the list of a register downloads the records as a CSV file.

- The export applies the filters and the search that are currently set.
- It contains at most 1,000 rows.
- Columns: `ref`, `title`, `status`, `owner`, every field of the register, `created_at` and `updated_at`.
- The file is UTF-8 with a byte order mark, so spreadsheet programs open it with the right characters.
- Cells that start with `=`, `+`, `-` or `@` get a leading apostrophe, so a spreadsheet program does not run them as formulas.
