# KPIs

A KPI is a figure you follow over time against a target, such as the share of users with multi-factor authentication or the number of overdue tasks. Values are either recorded by hand or computed on a schedule from Stellwerk's own registers and from connected systems.

Viewing KPIs needs the permission to read them. Defining KPIs and recording values needs the permission to manage them. See [Permissions](../admin/permissions.md).

## The KPI page

*KPIs* in the sidebar shows one tile per KPI with the latest value, the target, the change against the previous value and a small trend line of the last 30 values. The status of a KPI is one of:

| Status | Meaning |
| --- | --- |
| *On target* | The latest value meets the target |
| *Close to target* | The value lies between *Warning from* and the target |
| *Off target* | The value misses the warning threshold |
| *No target* | No target is set |

## Creating a KPI

Click *New KPI*. Under *Start from* you can pick a ready-made KPI and adjust it:

| Ready-made KPI | Source |
| --- | --- |
| Users with MFA registered, Administrators without MFA | Microsoft 365 |
| Compliant devices in Intune, Encrypted Windows devices, Devices without contact for 30 days | Microsoft 365 |
| Microsoft Secure Score | Microsoft 365 |
| TOPdesk assets with a box ticked, Open major incidents in TOPdesk | TOPdesk |
| Controls with valid evidence, Open serious incidents, Overdue tasks | Stellwerk registers |

### General settings

| Field | Meaning |
| --- | --- |
| *Name*, *Description* | What the KPI measures |
| *Unit* | For example `%` |
| *Decimal places* | 0 to 3 |
| *Better is* | *a higher value* or *a lower value*. Decides how target and warning are read. |
| *Owner* | The person responsible for the KPI |
| *Target* | The value you aim for |
| *Warning from* | Between this value and the target the KPI shows as close to target |
| *Show on the dashboard* | Pins the KPI to the dashboard (up to eight are shown there) |

Then choose how values arrive: *Recorded by hand* or *Computed*.

## KPIs recorded by hand

Open the KPI and use the form above the *Values* table:

1. Enter the *Value*.
2. Set the *Date* (not in the future).
3. Add a *Note* if useful.
4. Click *Add value*.

Single values can be deleted in the table.

## Computed KPIs

A computed KPI consists of one or more measures and a formula that combines them. Stellwerk computes it at the chosen frequency: hourly, daily, weekly or monthly.

### Measures

A measure fetches a list of items from a source, keeps the ones that match a filter, and reduces them to one number. A KPI has up to eight measures. Add one with *Add measure*.

| Field | Meaning |
| --- | --- |
| *Name in the formula* | A short name starting with a lower-case letter, for example `a` or `compliant` |
| *Source* | Where the items come from (see below) |
| *Which items count* | The filter |
| *Result* | How the matching items become a number |

### Sources

| Source | Settings | Requires |
| --- | --- | --- |
| Register | *Register* | Nothing |
| TOPdesk assets | *Asset template*, *Include archived assets* | TOPdesk connected, see [Integrations](../admin/integrations.md) |
| TOPdesk tickets | *TOPdesk query (FIQL)* | TOPdesk connected |
| Microsoft 365 (Graph) | *Graph request*: a GET path starting with `/v1.0/` or `/beta/` | Microsoft 365 connected, see [Integrations](../admin/integrations.md) |
| HTTP request (any API) | The request, *Where the list is in the answer*, *Next page* | For protected APIs a connection, see [HTTP connections](../admin/http-connections.md) |

Items from a register expose the keys of the register's fields plus `ref`, `title`, `status`, `owner`, `created_at`, `updated_at` and `open`.

The HTTP request uses the same request editor as workflows, described in [Workflows](./workflows.md). *Where the list is in the answer* is the path to the list of items, for example `data.items`. Leave it empty when the answer itself is the list. *Next page* is the path to the address of the next page, for example `links.next`. Further pages of an answer are followed only on the same host, up to 200 pages.

To take a single number from an answer, leave the list path empty and choose the result *Largest value* with the field that holds the number.

### Filters

Under *Which items count* you build conditions and groups of conditions. Add them with *Condition* and *Group*. Groups can be nested up to six levels.

| Group | Matches when |
| --- | --- |
| *All of these apply* | Every condition in the group holds |
| *At least one applies* | One or more hold |
| *None of these apply* | No condition holds |
| *Not all of these apply* | At least one condition does not hold |

A condition compares one field of the item with a value. Fields inside nested data are written as a path, for example `location.name`. Text comparisons ignore upper and lower case.

| Kind | Operators |
| --- | --- |
| Equality | is, is not, is one of, is none of |
| Text | contains, does not contain, starts with, ends with |
| Numbers | greater than, greater than or equal, less than, less than or equal |
| Presence | is empty, is filled, is checked, is not checked |
| Dates | older than (days), within the last (days) |

### Result

| Result | Gives |
| --- | --- |
| Number of items | How many items match |
| Sum of a field | The total of a numeric *Field* |
| Average of a field | The average of a *Field* |
| Smallest value, Largest value | The minimum or maximum of a *Field* |
| Number of different values | How many distinct values a *Field* has |

### Formula

The *Formula* combines the measures by name. It supports `+`, `-`, `*`, `/` and brackets, and these functions:

| Function | Meaning |
| --- | --- |
| `pct(a, b)` | `a` as a percentage of `b` |
| `round(x, places)` | Rounds `x` |
| `min(a, b)`, `max(a, b)` | Smaller or larger value |
| `abs(x)` | Absolute value |

Example: the share of compliant devices, with measure `a` counting compliant devices and measure `b` counting all devices:

```text
pct(a, b)
```

A second example, the share of laptops in Bern with BitLocker: two measures on the TOPdesk asset template *Laptop*, both with the condition `location.name` is `Bern`, the second also with `bitlocker` is checked. Measure `a` then counts all laptops in Bern and `b` those with BitLocker:

```text
pct(b, a)
```

A division by zero gives an error instead of a value.

### Trying it out

*Try it* runs the KPI once without saving a value. It shows the result, how many items matched out of the total per measure, and under *Sample of matching items and their fields* a few matching items. Use the sample to find the exact field names for your conditions.

*Edit as JSON* shows the definition as JSON, which is useful to copy a KPI. *Back to the form* returns to the form.

## The KPI detail page

| Element | Content |
| --- | --- |
| *Over time* | Chart of the values with the target as a dashed line. Needs at least two values. |
| *Latest value*, *Target*, *Warning from* | The current state |
| *Source*, *Owner*, *Last run* | Where the values come from, and when the KPI was last computed |
| *Values* | All values with date and note |

Buttons: *Compute now* runs a computed KPI immediately, *Edit* opens the definition, *Delete* removes the KPI.

If a scheduled run fails, for example because the source cannot be reached, no value is stored and the error is shown on the KPI until the next successful run.

## Where KPIs are used

- On the dashboard, as tiles, when *Show on the dashboard* is on.
- In [Reports](./reports.md), as tiles, tables or charts over time.
- In the answers of [Ask the ISMS](./gap-check-and-ai.md).
