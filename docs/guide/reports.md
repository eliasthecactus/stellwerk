# Reports

A report presents the state of the ISMS for a period: figures, charts, risk tables and the texts you write around them. A report is built from a report type, which defines the pages and what the author fills in. While a report is a draft it shows current data. Publishing freezes it.

| Permission | Allows |
| --- | --- |
| Read reports | Opening, presenting and exporting reports |
| Write reports | Creating, filling in, publishing, reopening and deleting reports |
| Design reports | Creating and changing report types |

See [Permissions](../admin/permissions.md). The page *Reports* has two tabs: *Reports* and *Report types*.

## Built-in report types

| Report type | Content |
| --- | --- |
| Board report | Slides for the board of directors: summary, top risks, KPIs, incidents, vulnerabilities, maturity, initiatives and decisions |
| Board brief | Two pages for reading: headline, key figures, the risk picture and the decisions needed |
| Management review | The inputs and results of a management review of the ISMS (ISO/IEC 27001, clause 9.3) |
| Statement of applicability | All controls with applicability, justification, implementation status, evidence state and their policies with the version in force |
| Risk treatment plan | Open risks with rating, treatment decision, plan, residual risk and owner |
| Register of processing activities | All processing activities as DSG Art. 12 and GDPR Art. 30 ask for, with security measures and DPIAs, see [Data protection](./data-protection.md) |
| Protection needs | Assets with the protection needs set and derived |
| Business continuity status | Per process the recovery objectives and whether an exercise proved them, the plans and the exercises of the period, see [Business continuity](./business-continuity.md) |
| Training and access reviews | Every training with assigned, completed and overdue people, the phishing click rate, and the systems with an access review cycle with their last and next review, see [Awareness and training](./training.md) and [Access reviews](./access-reviews.md) |
| Vulnerability status | Open vulnerabilities by severity and deadline, how they developed month by month, and what was fixed in the period and how fast, see [Vulnerabilities](./vulnerabilities.md) |

## Creating a report

1. On the *Reports* tab, click *New report*.
2. Choose the *Report type*.
3. Choose the *Period*: *Last quarter*, *Last month*, *Last half-year*, *Last year*, *This year so far*, *Last 90 days*, or *Own dates* with *From* and *To*.
4. Decide on the comparison. With *Compare with an earlier period* switched on, figures show their change. Leave *Compared from* and *Compared to* empty to compare with the equally long span right before the period.
5. Check the *Title* (suggested from the type and the period) and the *Language* (English or Deutsch).
6. If an earlier report of the same type exists, you can start with its texts and lists. Selections of records are not carried over, so the new period picks its own.
7. Click *Create*.

### Reports on a past period

A report can cover a period that ended long ago. Its figures are then those of the end of that period, not today's:

- Registers are put back to that day from the change history.
- Whether a control was proven is worked out from the evidence and its validity on that day.
- Framework maturity uses the ratings of that day. Policy acknowledgements count the confirmations given until then, out of the recipients the campaign had until then: people added later do not change the rate of a past period. Recipients who were removed since are no longer counted.
- A record that was in the recycle bin on that day is left out, also when it has been restored since. A record that was deleted for good is in no report.
- The comparison is the end of the comparison period you chose. With the comparison switched off, no figure shows a change.

Two things cannot be put back: the *Gaps* block always shows today's checks and says so with the date, and long texts that were changed since keep today's wording.

## Filling in a report

The card *Content of this report* lists the fields the report type asks for. Changes are saved automatically (*Saving…*, then *Saved*), and the pages below update.

| Field type | How to fill it in |
| --- | --- |
| Short text, long text | Type the text |
| Number, date | Enter the value |
| Choice | Pick one option |
| Yes or no | Switch |
| List with columns | *Add row*, fill the columns, move or remove rows |
| Selection of records | *Choose* opens *Choose records*. Tick the records and confirm with *Use*. *Choose automatically* returns to the automatic selection. The field shows *Chosen by hand* or *Chosen automatically*. |
| Calculation | Nothing to fill in: *Calculated from the data* |

Until you choose records by hand, a selection shows the open records that match the filter of the report type, highest first for risks.

If the report contains data from registers you may not read, those parts stay empty and a warning names the registers.

### AI draft

When an AI provider is connected and sending records to it is switched on, text fields show the link *Draft from the data*. It writes a suggestion for this field from what the report shows: the figures and tables on its pages and the texts already written. A short text field gets one sentence, a long text field at most about 120 words. Take the suggestion with *Use* or drop it with *Discard*. Setting up the provider is described in [AI](../admin/ai.md).

> [!NOTE]
> A draft is a starting point. Check every statement against the figures before you publish.

## Draft and published

| State | Behaviour |
| --- | --- |
| *Draft* | Shows current data. Every time the report is opened, figures and lists are read again. Fields can be edited. |
| *Published* | Layout and data are frozen as they were at the moment of publishing. The report opens later exactly as it was issued, even if records or the report type change. |

*Publish* asks: *Publish this report? Its layout and data are frozen as they are now.* A published report cannot be edited.

*Reopen* turns a published report back into a draft after the confirmation *Reopen this report? The frozen data is dropped and the report shows current data again.* The frozen figures are lost.

*Period and title* changes the period, the comparison and the title of a draft. A report is deleted with the delete button after *Delete this report?*.

## Presenting and exporting

| Button | What it does |
| --- | --- |
| *Present* | Shows the report full screen, one page at a time |
| *PDF* | Opens the print dialog of the browser, with the page size of the report type. Choose "Save as PDF" there. The text in the file can be selected. |
| *PowerPoint* | Downloads the report as a PowerPoint file with real text boxes, tables and charts, which can be edited |

Keys while presenting:

| Key | Action |
| --- | --- |
| Right, Down, Page Down, Space, Enter, or a click | Next page |
| Left, Up, Page Up, Backspace | Previous page |
| Home, End | First and last page |
| Escape | Close |

## Building report types

The *Report types* tab lists all types. Built-in types carry the badge *Built in* and cannot be changed or deleted.

| Action | Effect |
| --- | --- |
| *New report type* | Starts an empty type with a *Name* and a *Page format* |
| *Duplicate* | Copies a type. The usual way to start: duplicate a built-in type and change the copy. |
| *Edit* | Opens the editor. For built-in types the button is *Show*. |
| *Create report* | Starts a report of this type |
| *Import* | Loads a type from a JSON file exported from the editor |
| Delete | Removes a type. Reports made from it must be deleted first. |

### The editor

The editor has three parts: pages and modules on the left, the page in the middle, and settings on the right with the tabs *Block*, *Page*, *Fields* and *Type*. The page is filled with real data of a sample period while you design. Choose that period under *Sample data* at the top.

Top bar: the name of the type, *Undo* and *Redo*, *Export as file* (downloads the type as JSON) and *Save*. When you open a built-in type, you can try things out and store the result with *Save as own type*.

### Type settings

On the *Type* tab:

| Setting | Options |
| --- | --- |
| *Description* | Shown in the list of types |
| *Page format* | *Slide 16:9*, *A4 landscape* or *A4 portrait* |
| *Header* | *Page title* and *Logo*. The logo comes from [Branding](../admin/branding.md). |
| *Footer* | A text on the left, *Period* and *Page numbers* |

### Pages

Under *Pages* on the left you add, reorder, duplicate and delete pages. On the *Page* tab:

- *Page title* is shown at the top of the page and in the table of contents. Without a title the page has no header, which suits a cover.
- *Leave the page out when it has nothing to show* drops the page from a report when its blocks are empty. In the editor every page is shown.

### Fields

Fields are what the author fills in for each report. Create them on the *Fields* tab with *Add field*. A type has up to 60 fields.

| Setting | Meaning |
| --- | --- |
| *Name* | The label the author sees |
| *Type* | *Short text*, *Long text*, *Number*, *Date*, *Choice*, *Yes or no*, *List with columns*, *Selection of records* or *Calculation* |
| *Key* | Lower-case letters, digits and underscores, unique. Used in placeholders as `{{key}}`. |
| *Help for the author* | Explains what belongs in the field. The AI draft uses it as well. |

Further settings by type:

| Type | Settings |
| --- | --- |
| *Choice* | *Options, one per line* |
| *Number*, *Calculation* | *Unit* and *Decimals* |
| *Calculation* | Measures and a formula, as for [KPIs](./kpis.md). Register measures can be limited to the period or the comparison period by a date field, and can take the state of the items at the end or at the start of the period. |
| *Selection of records* | *Register*, *Suggested number* and a *Filter* |
| *List with columns* | Up to eight columns of type *Short text*, *Long text*, *Number* or *Choice*. A number column named "Progress" is drawn as a bar, and choices like "On track" get a colour. |

To show a field on a page, use the plus button next to it (*Place on this page*) or the module *Report field*.

### Blocks

A page consists of blocks on a grid of twelve columns. The grid has eight rows on slides and A4 landscape, and twelve rows on A4 portrait. Add a block by clicking a module on the left or dragging it onto the page.

| Group | Module | Shows |
| --- | --- | --- |
| Text | *Heading* | A large line of text, with size and alignment |
| Text | *Text* | Fixed text with placeholders |
| Text | *Callout* | One highlighted statement, in accent colour, neutral or as a warning |
| Text | *Image* | A PNG, JPEG, WebP or SVG file below 400 KB |
| Text | *Divider* | A thin line |
| Text | *Contents* | Page titles with page numbers |
| Filled in per report | *Report field* | A field of the type, with or without its name as title |
| Figures | *Figure* | One number with its change: a ready-made figure, your own calculation, or a number or calculation field |
| Figures | *Chart* | Bars, stacked bars, a line or a donut. Data: records by a field, records over time, open records at the end of each month (optionally by a field), key figures over time, a list of the report, or framework maturity. |
| Figures | *Key figures* | Your KPIs as tiles with trend or as a table |
| Risks | *Risk heat map* | Risks by likelihood and impact, before or after treatment |
| Risks | *Risk table* | Risks numbered as on the heat map, with optional columns for rating, change, the codes of their threats and weaknesses (for example G 0.18, W 3), treatment, plan, owner and description |
| Risks | *Risk method* | The scales with their meaning and the score bands, as the report was made |
| Risks | *Risk movement* | New, higher, lower and closed risks against the comparison period |
| Data | *Record list* | Rows from any register with chosen columns, filter, sorting and a maximum number. For policies the column *Version* is the version in force at the end of the period; for controls the column *Policies* lists the linked policies with their version in force |
| Data | *Framework maturity* | Rating per function or per category of a framework |
| Data | *Assurance* | Controls proven by evidence, acknowledgement of policies, or open gaps |

The ready-made figures for the *Figure* block are: Open risks, High risks, New risks in the period, Incidents in the period, Serious incidents in the period, Controls proven by evidence, Controls implemented, Open audit findings, Overdue tasks, Critical suppliers, KPIs off target, Maturity (IKT-Minimalstandard), Open critical vulnerabilities, Vulnerabilities past their deadline, Vulnerabilities fixed in time (of those fixed in the period) and Median days to fix a vulnerability.

Working with blocks:

- **Move and resize:** drag the block or its handles. Or select it and use the arrow keys to move and Shift with the arrow keys to resize. The exact position is under *Position and size on the grid*.
- **Duplicate and delete:** the buttons on the *Block* tab, or Ctrl+D (Cmd+D on a Mac) and the Delete key.
- **Undo, redo and save:** Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y, and Ctrl+S.
- **Move to another page:** *Move to page* on the *Block* tab.
- **Long content:** blocks with lists or long text have the setting *If it does not fit*: *Stop and say how many are left* or *Continue on further pages*.

> [!TIP]
> For a risk heat map with a matching table, create a field of type *Selection of records* on the risk register and choose *The selection of a report field* in both blocks. The numbers on the map and in the table then match.

### Placeholders

Texts, titles and the footer can contain placeholders:

| Placeholder | Replaced by |
| --- | --- |
| `{{title}}` | Title of the report |
| `{{period}}` | The period, for example 01.07.2026 to 30.09.2026 |
| `{{start}}`, `{{end}}` | First and last day of the period |
| `{{org}}` | Name of the organisation |
| `{{today}}` | Today's date |
| `{{key}}` | Value of the field with this key |

### Two languages

Every text in a type can be written once for all languages or separately for English and German. Click *EN/DE* in a text input to split it, then switch between the two. A report uses the texts of its own language.

## Scheduled reports

The tab *Schedules* on the *Reports* page holds schedules that create a draft by themselves. A schedule has a report type, a title and a rhythm: every month, quarter, half year or year.

When such a calendar period has ended, a draft for exactly that period appears on the day after, for example on 1 October for the third quarter. Its title is the title of the schedule followed by the period, such as "ISMS report Q3 2026". Whoever set up the schedule finds a notification behind the bell.

| Setting | Meaning |
| --- | --- |
| *Start from the texts of the previous report* | Texts and lists are copied from the latest earlier report of the same type, as with *New report* |
| *Also create the draft for the period that has just ended* | Only when creating a schedule: makes the first draft right away. Otherwise the first draft comes when the running period ends. |
| *Enabled* | A paused schedule creates nothing. Periods that end while it is paused are not made up later, except the latest one. |

A scheduled draft is an ordinary report. It shows live data until somebody publishes it, and it is never published by itself. Setting up schedules needs the permission to write reports. Deleting a schedule keeps the reports it created.
