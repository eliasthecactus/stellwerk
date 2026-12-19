# Frameworks

A framework is a catalogue of requirements, such as a standard or a law. In Stellwerk you rate how far you meet each requirement, set a target, and map the controls that cover it. The result is a maturity figure per area and a view of what is covered, implemented and proven.

## Built-in frameworks

| Framework | Rating scale |
| --- | --- |
| IKT-Minimalstandard 2023 | 0 *Not implemented*, 1 *Partial*, 2 *Partial, defined*, 3 *Implemented*, 4 *Dynamic* |
| ISO/IEC 27001:2022 Annex A | 0 *Not met*, 1 *Partly met*, 2 *Largely met*, 3 *Fully met* |
| NIS 2 | Same as ISO/IEC 27001 |
| DSG | Same as ISO/IEC 27001 |

Frameworks you add yourself use the scale from 0 *Not met* to 3 *Fully met*.

## The list of frameworks

*Frameworks* in the sidebar shows one card per framework with the average maturity against the maximum of the scale, the *Target* (or *No target set*), and how many requirements are rated, covered by controls and below target.

Viewing needs the permission to read frameworks. Rating, mapping and everything else that changes a framework needs the permission to manage them. See [Permissions](../admin/permissions.md).

## Rating requirements

Open a framework to see its requirements, grouped by area.

1. Find the requirement. Use the filters *All*, *Below target*, *Not rated*, *No control* and *Not proven*, or type into *Filter requirements…*.
2. Click the maturity level in the row of the requirement. Click the same level again to clear the rating.
3. Expand the row for the details:

| Element | Purpose |
| --- | --- |
| *Wording in the standard* | The text of the requirement |
| *Note* | Your reasoning for the rating. Saved when you leave the field. |
| *Own target* | A target for this requirement that differs from the framework target. *Default* uses the framework target. |
| *Applies to us* | Untick to exclude a requirement. Excluded requirements are left out of all figures. |
| *Controls that cover this* | The mapped controls, see below |

The card *Rating scale* can be expanded to read what each level means.

## Targets

Choose the default target for the whole framework in the *Target* drop-down at the top. Set *Own target* on single requirements where you aim higher or lower.

The gap of a requirement is its target minus its maturity. A requirement with a positive gap counts as below target.

## The figures at the top

| Figure | Meaning |
| --- | --- |
| *Average maturity* | Average over the rated requirements that apply to you, with the change since the last snapshot |
| *Target* | The default target |
| Rated | How many applicable requirements have a rating |
| Below target | How many rated requirements are below their target |
| Proven by evidence | How many requirements are covered by controls that are all implemented and proven |

*Maturity by area* shows the average per area of the framework. As long as there is no maturity to show, the card is titled *Coverage by controls* instead.

## Mapping controls

Mapping says which of your controls cover a requirement. Stellwerk then shows the coverage on each requirement:

| Badge | Meaning |
| --- | --- |
| *No control* | No control is mapped |
| *Control mapped* | At least one control is mapped, but not all mapped controls are implemented |
| *Implemented* | All mapped controls are implemented |
| *Proven* | All mapped controls are implemented and proven by valid evidence |

Controls with the status *Not applicable* are ignored. What "proven" means is described in [Controls and evidence](./controls-and-evidence.md).

To map a control:

1. Expand the requirement.
2. Click *Map a control* under *Controls that cover this*.
3. Type into *Search controls…* and pick the control.

Remove a mapping with the button next to the control. On the control itself, the card *Covers requirements* lists the requirements it is mapped to, per framework.

### Suggestions

For many requirements of the built-in frameworks, Stellwerk suggests controls from ISO/IEC 27001 Annex A, matched by their *Control ID*. The suggested codes are shown on the requirement. When requirements without a mapping have suggestions, the button *Apply suggested mappings* appears at the top. It maps all suggestions in one step. Mappings that exist already stay as they are.

> [!TIP]
> Review the result after applying suggestions. A suggestion says that a control is related to the requirement, not that it covers it fully.

## Snapshots

A snapshot stores the ratings of a framework as they are at one moment, so you can show progress later.

1. Click *Save snapshot*.
2. Enter a name, for example "Self-assessment 2026".

The card *Average maturity* then shows the change since the last snapshot. Take a snapshot after each self-assessment or before an audit.

## Own frameworks

Add your own catalogue, for example internal requirements or a customer's requirements.

1. On the *Frameworks* page, click *Own framework*.
2. Enter *Name* and *Version*.
3. Enter the *Requirements*, one per line, in the form `code; requirement; group`.
4. Save.

```text
A.1; Access to the server room is logged; Physical security
A.2; Visitors are accompanied; Physical security
B.1; Backups are tested every quarter; Operations
```

Notes:

- Columns can be separated by a semicolon, a tab or a vertical bar, so pasting from a spreadsheet works.
- Give every requirement a code and a text. The group is optional. Codes must be unique within the framework.
- A framework holds up to 1,000 requirements.

Own frameworks can be deleted with *Delete*, after the confirmation *Delete this framework with all ratings?*. Built-in frameworks cannot be deleted.

## CSV export

*CSV* downloads the framework with its ratings. Columns: `code`, `group`, `title`, `wording`, `applicable`, `maturity`, `target`, `gap`, `coverage`, `controls`, `note`, `assessed_at`, `assessed_by`.

## Where the ratings are used

- The dashboard shows the IKT-Minimalstandard, or the first framework you have rated, with average maturity, target and maturity per function.
- The [gap check](./gap-check-and-ai.md) reports controls that are not mapped to any requirement.
- [Reports](./reports.md) can show framework maturity as a block or a chart.

## Evidence package for an audit

*Evidence package* on the page of a framework downloads one ZIP file to hand to an auditor. It holds the state at the moment of the download and can be read without an account:

| In the package | Content |
| --- | --- |
| `index.html` | The way in: the requirements with rating, target, coverage and mapped controls, then each control with its status, assurance, test procedure and evidence. File names are links into the package. |
| `requirements.csv`, `controls.csv`, `evidence.csv` | The same as tables |
| `files/` | Every file attached to a control or to its evidence, in a folder named after the record, such as `files/EVD-0012/` |
| `manifest.json` | Who created the package and when, the counts, the number and hash of the latest audit log entry, and the SHA-256 of every file |

The package needs the permission to read frameworks, controls and evidence. It contains only what you may see: records restricted to groups you are not in are left out, and `index.html` says how many. All evidence of a control is included, also expired and withdrawn evidence, each with its status.

The language follows your profile. Creating a package is recorded in the audit log. Files that are missing on the server or do not fit (the package holds about 3.5 GB) are listed at the end of `index.html` under *Not included*.
