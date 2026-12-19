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

## Creating and editing

1. Open the register and click *New*.
2. Enter a *Title*, choose *Status* and *Owner*, and fill in the fields. Fields marked as required must be filled.
3. Click *Save*.

To change a record, open it and click *Edit*. *Status* and *Owner* can also be changed directly in the card on the right of the record. These two changes are saved immediately.

*Delete* removes the record after the confirmation *Delete this record?*.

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
| Rating | Buttons 1 to 5 |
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

## Comments

The *Comments* tab holds the discussion about a record. Write into *Write a comment…* and click *Comment*. Everyone who may read the record may comment. Workflows and returned forms add comments as well, for example the decision on an approval.

## History

The *History* tab lists what happened to the record: who did what and when, and for changed fields the old and the new value. It is built from the audit log and shows the last 200 entries. Added links, references and attachments appear there too.

## Attachments

Use *Upload* in the *Attachments* card to add files to a record, such as a contract, a screenshot or a report. Files can be downloaded and deleted there. Uploading needs the permission to update the record, or you must be the person who created it. The maximum file size is set by the administrator (25 MB unless changed, see [Configuration](../install/configuration.md)).

## External references (d.3 and TOPdesk)

A record can point to documents in d.3 and to assets or tickets in TOPdesk without copying them. The *References* card appears when one of these systems is connected, or when the record already has references. Connecting the systems is described in [Integrations](../admin/integrations.md).

1. Click *Add* in the *References* card.
2. Choose the source and the kind of reference.
3. Search for the item, or enter it directly:

| Source | Search | Direct entry |
| --- | --- | --- |
| d.3 document | *Full-text search in d.3* | *Document ID or link* |
| TOPdesk asset | *Part of the asset name* | *Exact asset name or link* |
| TOPdesk ticket | *Ticket number, or the start of the short description* | *Ticket number or link* |

Adding and removing references needs the permission to edit the record and is written to the history.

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
