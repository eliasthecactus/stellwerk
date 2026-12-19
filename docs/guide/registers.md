# Registers

Stellwerk comes with ten registers. Each has its own reference prefix, statuses and fields. This page lists them as they are delivered. Administrators can add fields and whole registers, see [Registers and fields](../admin/registers-and-fields.md). Added fields appear in a section called *Additional fields*.

How to work with records in general is described in [Records](./records.md).

## Summary

| Register | Prefix | Sidebar group | Purpose |
| --- | --- | --- | --- |
| Assets | `AST` | *Registers* | What you protect: information, applications, hardware, sites, people |
| Risks | `RSK` | *Registers* | What could go wrong, how likely and how severe, and what you do about it |
| Controls | `CTL` | *Registers* | The measures you apply, with the statement of applicability and testing |
| Policies | `POL` | *Registers* | Policies, standards, procedures and guidelines |
| Incidents & accidents | `INC` | *Registers* | Security incidents, data breaches, accidents and near misses |
| Suppliers | `SUP` | *Registers* | Suppliers, their criticality and their assessment |
| Evidence | `EVD` | *Assurance* | Results of control tests |
| Audits | `AUD` | *Assurance* | Internal and external audits and management reviews |
| Findings | `FND` | *Assurance* | Nonconformities, observations and opportunities for improvement |
| Tasks | `TSK` | *Work* | Follow-up work with owner and due date |

In the lists below, fields marked with an asterisk are required. Statuses marked "(closed)" take the record out of the open counts.

## Assets

Statuses: *Active*, *Planned*, *Retired* (closed).

| Field | Notes |
| --- | --- |
| *Type* * | Information, Application, Hardware, Infrastructure, Service, Site, People |
| *Description* | |
| *Classification* | Public, Internal, Confidential, Strictly confidential |
| *Confidentiality*, *Integrity*, *Availability* | Section *Protection needs*, each rated 1 to 5 |
| *Location* | |

Link the risks that affect an asset. An asset with a protection need of 4 or 5 and no linked risk is reported as a gap.

## Risks

Statuses: *Identified*, *Assessed*, *In treatment*, *Accepted*, *Closed* (closed).

![Risk](../risk.jpg)

| Section | Field | Notes |
| --- | --- | --- |
| | *Description* | |
| | *Category* | Operational, Technical, Compliance, Supplier, Physical, People, Strategic |
| | *Threat*, *Vulnerability* | |
| *Inherent risk* | *Likelihood* *, *Impact* * | Each rated 1 to 5, before treatment |
| *Inherent risk* | *Score* | Computed |
| *Treatment* | *Treatment* | Mitigate, Accept, Transfer, Avoid |
| *Treatment* | *Treatment plan* | |
| *Residual risk* | *Residual likelihood*, *Residual impact* | Each rated 1 to 5, after treatment |
| *Residual risk* | *Residual score* | Computed |
| *Residual risk* | *Next review* | |

### Risk score and matrix

The score is likelihood multiplied by impact, so it ranges from 1 to 25. Stellwerk computes it twice:

- **Inherent:** *Likelihood* x *Impact*, the risk before any treatment.
- **Residual:** *Residual likelihood* x *Residual impact*, the risk that remains after treatment.

The score is shown as a coloured badge:

| Score | Colour |
| --- | --- |
| 15 to 25 | Red |
| 10 to 14 | Orange |
| 5 to 9 | Amber |
| 1 to 4 | Green |

The *Risk matrix* on the dashboard places every risk that is not closed on a 5 x 5 grid, with likelihood on the vertical axis and impact on the horizontal axis. Each cell shows the number of risks in it. Use the switch *Inherent* / *Residual* to change the view. A click on a cell opens the risk register filtered to that cell.

### Working through a risk

1. Create the risk with *Description*, *Likelihood* and *Impact*.
2. Link the assets it affects.
3. Decide the *Treatment*. For *Mitigate*, describe the *Treatment plan* and link the controls with the relation `mitigates`.
4. Rate *Residual likelihood* and *Residual impact* and set *Next review*.
5. Move the status forward as you go.

The [gap check](./gap-check-and-ai.md) points out what is missing, for example a risk to be mitigated without a linked control, or a high risk that is accepted.

### Risk appetite and formal acceptance

The risk appetite is the highest score a risk may have without a decision. An administrator sets it under *Settings → Risk and incidents* (1 to 25, 0 switches it off). The score after treatment counts if the residual risk is rated, otherwise the inherent score.

A risk above the appetite shows up in the gap check and in the card *Risks above the appetite* on the dashboard, until one of two things happens: treatment brings the score down, or somebody accepts the risk formally.

To accept a risk, open it and click *Accept risk* in the card *Risk acceptance*. Enter the reason (at least 10 characters) and, if the acceptance is limited in time, a date under *Valid until*. This needs the permission *Risks: accept formally*, which the roles *ISMS Manager* and *Administrator* have.

- The acceptance records who accepted which score, when, why and until when. The statement is sealed: a later change to it would show as *Seal broken*.
- The status of the risk becomes *Accepted*.
- An acceptance covers the score it was given for. If the score rises later, or the date passes, it is *no longer in force* and the risk counts as not accepted again.
- *Revoke* withdraws an acceptance. It stays in the list.

Setting the status to *Accepted* by hand is not a formal acceptance. If an appetite is set, the gap check names such risks.

## Controls

Statuses: *Not started*, *In progress*, *Implemented* (closed), *Not applicable* (closed).

| Section | Field | Notes |
| --- | --- | --- |
| | *Control ID* | The identifier from your control set, for example an Annex A number |
| | *Framework* | |
| | *Theme* | Organizational, People, Physical, Technological |
| | *Description* | |
| *Statement of applicability* | *Applicable* | Yes or no |
| *Statement of applicability* | *Justification* | Why the control applies or is excluded |
| *Statement of applicability* | *Implementation* | Formatted text: how the control is implemented |
| *Statement of applicability* | *Evidence notes*, *Next review* | |
| *Testing* | *How it is tested* | What the tester checks and what counts as evidence |
| *Testing* | *Test frequency* | Monthly, Quarterly, Every six months, Yearly, Every two years |
| *Testing* | *Next test due* | |
| *Testing* | *Last tested* | Computed |
| *Testing* | *Assurance* | Computed: Proven, Evidence expired, Test failed, No evidence, Not required |

Testing and assurance are described in [Controls and evidence](./controls-and-evidence.md). Mapping controls to requirements is described in [Frameworks](./frameworks.md).

## Policies

Statuses: *Draft*, *In review*, *Approved*, *Retired* (closed).

| Field | Notes |
| --- | --- |
| *Type* | Policy, Standard, Procedure, Guideline, Record |
| *Version* | |
| *Summary* | |
| *Content* | Formatted text: the wording of the policy |
| *Approved on*, *Next review* | |

Once a policy is *Approved*, it can be sent for acknowledgement. See [Policy acknowledgement](./policy-acknowledgement.md).

## Incidents & accidents

Statuses: *Reported*, *Triage*, *Investigating*, *Contained*, *Resolved* (closed), *Closed* (closed).

| Section | Field | Notes |
| --- | --- | --- |
| | *Type* * | Security incident, Data breach, Accident, Near miss, Outage, Physical security, Other |
| | *Severity* * | Low, Medium, High, Critical |
| | *Occurred at*, *Detected at* | Date and time |
| | *Location* | |
| | *What happened?* * | |
| | *Affected people, systems or data* | |
| | *Immediate actions* | |
| *Assessment* | *Personal data involved*, *Authority notified* | Yes or no |
| *Assessment* | *Root cause*, *Lessons learned* | |
| *Assessment* | *Resolved at* | |

The button *Report an incident* on the dashboard opens a new incident directly.

### Reporting deadlines

Some incidents must be reported to an authority within a fixed time. An administrator switches on the duties that apply under *Settings → Risk and incidents*, or adds own ones (a contract, an insurer):

| Deadline | Time | Applies to |
| --- | --- | --- |
| Cyberattack on critical infrastructure: report to the BACS (Swiss Information Security Act) | 24 hours | Security incidents, data breaches and outages of severity high or critical |
| NIS2: early warning | 24 hours | Severity high or critical |
| NIS2: incident notification | 72 hours | Severity high or critical |
| GDPR: personal data breach to the supervisory authority | 72 hours | Incidents with *Personal data affected* |

All four are switched off after installation. The clock starts at *Detected*, otherwise at *Occurred*, otherwise when the incident was recorded.

An incident that falls under a deadline shows the card *Reporting deadlines* with the time left. Click *Mark as reported* once the report is made. The card then says whether it was in time, and the audit log keeps who marked it. Open deadlines also appear on the dashboard, in the gap check and in the reminder mails of the owner.

> [!WARNING]
> Which duties apply to your organisation is a legal question. The list is a starting point and does not replace that assessment.

## Suppliers

Statuses: *Onboarding*, *Active*, *Under review*, *Offboarded* (closed).

| Section | Field | Notes |
| --- | --- | --- |
| | *Service provided* | |
| | *Contact person*, *Contact email* | The contact receives forms you send to the supplier |
| | *Website*, *Country* | |
| *Assessment* | *Criticality* | Low, Medium, High, Critical |
| *Assessment* | *Data access* | None, Internal data, Confidential data, Personal data |
| *Assessment* | *Certifications* | |
| *Assessment* | *Contract end*, *Last assessment*, *Next review* | |

To assess a supplier with a questionnaire, see [Forms](./forms.md).

## Evidence

Statuses: *Valid*, *Expired* (closed), *Withdrawn* (closed).

| Field | Notes |
| --- | --- |
| *Result* * | Passed, Passed with findings, Failed |
| *Method* | Test, Inspection, Sample, Report or export, Interview, Automated check |
| *Collected on* * | |
| *Valid until* | Left empty, the date follows from the test frequency of the control |
| *What was checked and found* | |

You normally do not create evidence here but with *Record test result* on the control. See [Controls and evidence](./controls-and-evidence.md).

## Audits

Statuses: *Planned*, *In progress*, *Completed*.

| Field | Notes |
| --- | --- |
| *Type* | Internal audit, External audit, Certification audit, Supplier audit, Management review |
| *Scope*, *Auditor* | |
| *Start*, *End* | |
| *Summary* | Formatted text |

Link the findings of an audit to the audit record.

## Findings

Statuses: *Open*, *In progress*, *Resolved*, *Verified* (closed), *Closed* (closed).

| Field | Notes |
| --- | --- |
| *Type* * | Major nonconformity, Minor nonconformity, Observation, Opportunity for improvement |
| *Description* | |
| *Root cause*, *Corrective action* | |
| *Due date* | |

## Tasks

Statuses: *Open*, *In progress*, *Done* (closed), *Cancelled* (closed).

| Field | Notes |
| --- | --- |
| *Description* | |
| *Priority* | Low, Medium, High, Critical |
| *Due date* | |

Tasks are created by hand, by [workflows](./workflows.md) and as reminders for control tests. Your open tasks appear under *My work*.
