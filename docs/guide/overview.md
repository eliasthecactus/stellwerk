# Overview

Stellwerk keeps the parts of an information security management system (ISMS) in one place: registers of records, the evidence that controls work, framework ratings, policy acknowledgements, key figures, reports, forms and workflows. This page explains how the web app is organised and how the pieces fit together.

![Dashboard](../dashboard.jpg)

## Navigation

The sidebar on the left is divided into groups. You only see the entries your role allows. A register appears when you may read it or create records in it.

| Group | Entries | What you find there |
| --- | --- | --- |
| (top) | *Dashboard*, *My work* | The overall picture, and what is waiting for you personally |
| *Registers* | Assets, Risks, Controls, Policies, Incidents & accidents, Suppliers | The core registers of the ISMS, see [Registers](./registers.md) |
| *Assurance* | Evidence, Audits, Findings, *Frameworks*, *KPIs*, *Acknowledgements*, *Reports*, *Gaps*, *Ask the ISMS* | Everything that shows whether the ISMS works |
| *Work* | Tasks, *Forms*, *Workflows* | Day-to-day work and automation |
| *Administration* | *Users*, *Groups*, *Roles*, *Audit log*, *Registers and fields*, *Settings* | Set-up, for administrators |
| (bottom) | *API & MCP* | Connection details for developers, see [API](../developers/api.md) and [MCP](../developers/mcp.md) |

Administrators can add their own registers and fields, so your installation may show more entries than listed here. See [Registers and fields](../admin/registers-and-fields.md).

The header holds the search box, the switch between light and dark, your name (which opens your [profile](./profile.md)) and *Sign out*.

## Dashboard

The *Dashboard* summarises the state of the ISMS. What you see depends on what you may read.

| Element | What it shows |
| --- | --- |
| Register tiles | Open and total records per register. Click a tile to open the register. |
| *Report an incident* | Opens a new incident. Shown when you may create incidents. |
| Confirmation banner | Appears when policies are waiting for your confirmation. *Read and confirm* opens them. |
| KPI tiles | KPIs with *Show on the dashboard* switched on (up to eight), see [KPIs](./kpis.md) |
| *Controls proven by evidence* | Share of applicable controls with valid evidence, with bars for *Proven*, *Evidence expired*, *Test failed* and *No evidence*, and the list *Tests due*. See [Controls and evidence](./controls-and-evidence.md). |
| Framework card | Average maturity, target, and maturity per function of the IKT-Minimalstandard, or of the first framework you have rated. See [Frameworks](./frameworks.md). |
| *Gaps* | Number of *Serious*, *Medium* and *Minor* gaps, see [Gap check and AI](./gap-check-and-ai.md) |
| *Policy acknowledgements* | Progress of running campaigns, see [Policy acknowledgement](./policy-acknowledgement.md) |
| *Risk matrix* | Open risks on a 5 x 5 grid, switchable between *Inherent* and *Residual*. Click a cell to list its risks. |
| *Control implementation* | Share of implemented controls and a bar per status |
| *Open incidents by severity*, *Incidents per month* | Open incidents by severity and the number of incidents over the last twelve months |
| *Due and overdue* | Open records with a review date, due date, contract end or validity date within the next 30 days or already past |
| *Recent activity* | The latest entries of the audit log. Shown only when you may read the [audit log](../admin/audit-log.md). |

Most elements are links: a bar or a matrix cell opens the register with the matching filter already set.

## My work

*My work* collects what is waiting for you:

| Card | Content |
| --- | --- |
| *Policies to confirm* | Policies you have been asked to acknowledge. *Read and confirm* opens the text. |
| *Approvals* | Approval requests from workflows. Decide with *Approve* or *Reject*, with an *Optional comment*. |
| *Tasks* | Open tasks you own, with their due date |
| *Records I own* | Other open records of which you are the owner |

When nothing is open, the page says *Nothing is waiting for you.*

## Search

The box *Search records…* in the header searches titles and references in all registers you may read. Type at least two characters. Up to 20 hits are shown. To search the contents of fields as well, use the search field inside a register, see [Records](./records.md).

## How the pieces fit together

Everything in a register is a record with a reference such as `RSK-0007`. Records are connected by links, and several features build on these connections.

| From | To | Connection | Why it matters |
| --- | --- | --- | --- |
| Risk | Asset | Link | Shows what the risk threatens. An asset with high protection needs and no risk is reported as a gap. |
| Control | Risk | Link with relation `mitigates` | Shows how a risk is treated. A risk to be mitigated without a control is a serious gap. |
| Evidence | Control | Link with relation `evidence_for` | Proves that the control works. Decides whether the control counts as *Proven*. |
| Control | Framework requirement | Mapping in the framework | Shows which requirements are covered, implemented and proven. |
| Policy | People | Acknowledgement campaign | Records who has read and confirmed which version. |
| Supplier | Form | Sent form | Collects a signed self-assessment from the supplier. |
| Finding | Audit | Link | Keeps findings with the audit that raised them. |
| Task | Any record | Link | Follow-up work, created by hand, by a workflow or as a reminder for a control test. |

A typical chain: you record an asset, describe a risk to it, decide to mitigate the risk, link the controls that do so, test the controls and record the evidence, and map the controls to the requirements of a framework. The dashboard, the gap check, the KPIs and the reports then read from these records.

## Language and theme

The app is available in English and German. Choose your language under *Language* in your [profile](./profile.md). Mails such as acknowledgement requests are sent in your language as well.

The button in the header switches between *Light* and *Dark*. The choice is stored in your browser, so it applies to this browser only.

## Notifications

The bell in the header shows what happened that concerns you, with the number of unread entries:

- somebody, or a workflow, made you the owner of a record
- an approval waits for your decision, for you or for one of your groups
- somebody commented on a record you own or commented on before
- an approval on a record you own was approved or rejected

A click opens the record, or *My work* for an approval, and marks the entry as read. *Mark all as read* clears the count. You are not notified about what you did yourself. Entries are removed after 90 days; the records and the audit log keep what happened.

Notifications do not depend on mail: they also appear when you switched the assignment mails off in your profile.
