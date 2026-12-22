# Registers

Stellwerk comes with ten registers. Each has its own reference prefix, statuses and fields. This page lists them as they are delivered. Administrators can add fields and whole registers, see [Registers and fields](../admin/registers-and-fields.md). Added fields appear in a section called *Additional fields*.

How to work with records in general is described in [Records](./records.md).

## Summary

| Register | Prefix | Sidebar section | Purpose |
| --- | --- | --- | --- |
| Assets | `AST` | *Risk* | What you protect: information, applications, hardware, sites, people |
| Risks | `RSK` | *Risk* | What could go wrong, how likely and how severe, and what you do about it |
| Controls | `CTL` | *Controls and compliance* | The measures you apply, with the statement of applicability and testing |
| Policies | `POL` | *Governance* | Policies, standards, procedures and guidelines |
| Incidents & accidents | `INC` | *Operations* | Security incidents, data breaches, accidents and near misses |
| Suppliers | `SUP` | *Operations* | Suppliers, their criticality and their assessment |
| Security objectives | `OBJ` | *Governance* | What the ISMS is to achieve, how it is measured and by when |
| Business impact analyses | `BIA` | *Continuity* | Per process: what an outage costs and how fast it must be back |
| Trainings | `TRN` | *Awareness* | Courses, briefings and phishing simulations, see [Awareness and training](./training.md) |
| Continuity plans | `BCP` | *Continuity* | Continuity, recovery and crisis plans, see [Business continuity](./business-continuity.md) |
| Vulnerabilities | `VUL` | *Risk* | Technical vulnerabilities with their hosts, deadlines and CVE data, see [Vulnerabilities](./vulnerabilities.md) |
| Processing activities | `PRA` | *Data protection* | The register of processing activities, see [Data protection](./data-protection.md) |
| Evidence | `EVD` | *Controls and compliance* | Results of control tests |
| Audits | `AUD` | *Audit and improvement* | Internal and external audits and management reviews |
| Findings | `FND` | *Audit and improvement* | Nonconformities, observations and opportunities for improvement |
| Continuity exercises | `BCX` | *Continuity* | Exercises and tests of the plans, see [Business continuity](./business-continuity.md) |
| DPIAs | `DPI` | *Data protection* | Data protection impact assessments with a sealed sign-off, see [Data protection](./data-protection.md) |
| Corrective actions | `CAP` | *Audit and improvement* | From nonconformity to proof that the fix worked |
| Audit programme | `APG` | *Audit and improvement* | Which areas are audited how often, when last and when next |
| Tasks | `TSK` | *Work* | Follow-up work with owner and due date |

In the lists below, fields marked with an asterisk are required. Statuses marked "(closed)" take the record out of the open counts.

## Assets

Statuses: *Active*, *Planned*, *Retired* (closed).

| Field | Notes |
| --- | --- |
| *Type* * | Information, Application, Hardware, Infrastructure, Service, Site, People |
| *Description* | |
| *Classification* | Public, Internal, Confidential, Strictly confidential |
| *Confidentiality*, *Integrity*, *Availability* | Section *Protection needs*, each rated on the protection needs scale of the [risk method](./risk-method.md) (by default 1 to 5) |
| *Confidentiality, derived* and so on, *Derived from* | Computed from the processes, processing activities and assets that depend on the asset, see [Protection needs that flow](./risk-method.md#protection-needs-that-flow) |
| *Reason for a different need* | Why a need is set lower than the derived one |
| *Location* | |
| *Host names*, *IP addresses*, *Reachable from the internet* | Section *Technical identifiers*, comma-separated. Findings of [vulnerabilities](./vulnerabilities.md) are matched to the asset by them, and an asset reachable from the internet shortens the deadline to fix them |
| *Access review*, *Accounts come from*, *Group, application or path*, *Reviewer* | Section *Access review*: how often and from where its accounts are reviewed, see [Access reviews](./access-reviews.md) |
| *Last access review*, *Next access review*, *Removals not done* | Computed from the access reviews |
| *Review cycle*, *Reviewers*, *Remind by email*, *Last review*, *Next review* | Section *Review*: how often somebody checks that the asset and what is recorded about it are still right, see [Review cycle of an asset](#review-cycle-of-an-asset) |

Link the risks that affect an asset. An asset with a protection need of 4 or 5 and no linked risk is reported as a gap.

### Review cycle of an asset

An asset with a value in *Review cycle* (every month, every three months, every six months, every year, every two years) is reviewed whenever its *Next review* comes up:

1. Choose the *Reviewers*. Type a name or address to search the users of Stellwerk and, when the [Microsoft 365 connection](../admin/integrations.md#microsoft-365-graph) is on, the people of your tenant. *Other person* adds anybody else by name and email address. Without reviewers, the owner reviews.
2. Set *Next review*, or leave it empty: it is then set one cycle from today.
3. 30 days before *Next review* (14 days with a monthly cycle), a task "Review asset: ..." is created, due on the review date and linked to the asset. It goes to the first reviewer who is a user of Stellwerk, else to the owner of the asset.
4. With *Remind by email* set, every reviewer gets a mail at that moment, and once more when the date has passed and the task is still open. The mail links to the asset. The owner is reminded as for any date, see [Reminders](../admin/mail.md#reminders).
5. The reviewer checks the asset, updates what has changed and sets the task to *Done*. With that, *Last review* is set to today and *Next review* moves on by the cycle. It follows the planned date, also when the task is closed late.

A reviewer who has only an address cannot sign in: they get the mails and tell the owner of the task what has changed. No mail goes out when reminders are switched off for the organisation (*Settings → Mail*), or to a user who switched them off under *Profile*; a mail for a user who is away goes to their deputy. If the task is cancelled, the dates stay as they are; set *Next review* by hand to start the next round. Assets with the status *Retired* are left out.

## Risks

Statuses: *Identified*, *Assessed*, *In treatment*, *Accepted*, *Closed* (closed).

![Risk](../risk.jpg)

| Section | Field | Notes |
| --- | --- | --- |
| | *Description* | |
| | *Category* | Operational, Technical, Compliance, Supplier, Physical, People, Strategic |
| | *Threat*, *Vulnerability* | |
| *Inherent risk* | *Likelihood* *, *Impact* * | Each rated on the scale of the [risk method](./risk-method.md) (by default 1 to 5), before treatment |
| *Inherent risk* | *Score* | Computed |
| *Treatment* | *Treatment* | Mitigate, Accept, Transfer, Avoid |
| *Treatment* | *Treatment plan* | |
| *Residual risk* | *Residual likelihood*, *Residual impact* | The same scales, after treatment |
| *Residual risk* | *Residual score* | Computed |
| *Residual risk* | *Next review* | |

### Risk score and matrix

The score is likelihood multiplied by impact. With the default five levels each it ranges from 1 to 25; the [risk method](./risk-method.md) sets the scales. Stellwerk computes it twice:

- **Inherent:** *Likelihood* x *Impact*, the risk before any treatment.
- **Residual:** *Residual likelihood* x *Residual impact*, the risk that remains after treatment.

The score is shown as a coloured badge, in the colour of its band. By default:

| Score | Band | Colour |
| --- | --- | --- |
| 15 to 25 | High | Red |
| 10 to 14 | Significant | Orange |
| 5 to 9 | Moderate | Amber |
| 1 to 4 | Low | Green |

The card *Threats and weaknesses* links the threats and weaknesses of a risk from the catalogue and suggests the controls that usually counter them, see [Risk method and threat catalogue](./risk-method.md).

The *Risk matrix* on the dashboard places every risk that is not closed on a 5 x 5 grid, with likelihood on the vertical axis and impact on the horizontal axis. Each cell shows the number of risks in it. Use the switch *Inherent* / *Residual* to change the view. A click on a cell opens the risk register filtered to that cell.

### Score over time

Once one of the two scores of a risk has changed, the card *Score over time* on the risk shows its course: the inherent and the residual score after each new rating, with the risk appetite as a dashed line, and below it the latest changes with date and person. It is read from the history of the record, so it also covers the time before this card existed.

### Working through a risk

1. Create the risk with *Description*, *Likelihood* and *Impact*.
2. Link the assets it affects.
3. Decide the *Treatment*. For *Mitigate*, describe the *Treatment plan* and link the controls with the relation `mitigates`.
4. Rate *Residual likelihood* and *Residual impact* and set *Next review*.
5. Move the status forward as you go.

The [gap check](./gap-check-and-ai.md) points out what is missing, for example a risk to be mitigated without a linked control, or a high risk that is accepted.

### Risk appetite and formal acceptance

The risk appetite is the highest score a risk may have without a decision. An administrator sets it under *Settings → Risk and incidents* (up to the highest score of the risk method, 0 switches it off). The score after treatment counts if the residual risk is rated, otherwise the inherent score.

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
| *Reassessment cycle* | *Reassessment* | Every six months, Every year, Every two years, Every three years. Empty: no cycle |
| *Reassessment cycle* | *Send the questionnaire automatically* | Yes or no |

To assess a supplier with a questionnaire, see [Forms](./forms.md).

### Reassessment cycle

A supplier with a value in *Reassessment* is reassessed whenever its *Next review* comes up:

1. 30 days before *Next review*, a task "Reassess supplier: ..." goes to the owner of the supplier, due on the review date and linked to the supplier. A supplier whose review date is already past gets the task on the same day.
2. If *Send the questionnaire automatically* is set, the form that was last sent to this supplier goes to its *Contact email* again, to be answered by the review date, at the earliest in 14 days. The task says what was sent, or why nothing was sent: no contact email, or no form was ever sent to this supplier.
3. Read the answers on the supplier, update *Criticality*, *Data access* and *Certifications*, and set the task to *Done*.
4. With that, *Last assessment* is set to today and *Next review* moves on by the cycle. It follows the planned date: a yearly review due on 31.03. stays on 31.03., also when the task is closed late.

One task is created per review date. If the task is cancelled, the dates stay as they are and the supplier remains due; set *Next review* by hand to start the next round. Suppliers with the status *Offboarded* are left out.

The questionnaire is sent without anybody looking at it first, so set the option only for suppliers whose contact and form are right. Without it, send the form from the supplier with *Send form*.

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

### Decisions of a management review

An audit record of the type *Management review* has a card *Decisions*.

- *Add decision* records a decision with owner and due date. It becomes a task that is linked to the review and has the visibility of the review. From then on it is worked on like any task: it appears in *My work* and is reminded.
- Every task linked to the review counts as one of its decisions, also a task you link by hand.
- *Open from earlier reviews* lists the decisions of all earlier management reviews that are not done or cancelled, each with the review it comes from. They stay on every later review until they are settled. The line above them says how many decisions of the previous review are settled.

Which review is earlier follows from *Start*, or from the day the record was created when *Start* is empty. To take an open decision up again as a decision of the current review, link its task to this review; it is then listed once, with this review.

Adding a decision needs the permission to create tasks and to edit audits.

## Findings

Statuses: *Open*, *In progress*, *Resolved*, *Verified* (closed), *Closed* (closed).

| Field | Notes |
| --- | --- |
| *Type* * | Major nonconformity, Minor nonconformity, Observation, Opportunity for improvement |
| *Description* | |
| *Root cause*, *Corrective action* | |
| *Due date* | |

## Security objectives

Statuses: Planned, On track, At risk, Achieved (closed), Missed (closed), Dropped (closed).

| Field | Content |
| --- | --- |
| *Objective* | What is to be achieved and why it matters |
| *Measured by* | The KPI or figure that shows progress, by name |
| *Starting value*, *Target value*, *Current value* | Free text, so units and ranges fit |
| *What it needs* | People, budget and means |
| *To be achieved by*, *Next review* | Both dates appear in *My work* and in reminders |

Link an objective to the risks, controls and tasks that serve it. *Measured by* names a KPI; it is not connected to the KPI's values, so update *Current value* at each review.

## Business impact analyses

One record per process or service. Statuses: Draft, Approved, Outdated, Retired (closed).

| Field | Content |
| --- | --- |
| *Process or service* | |
| *Criticality* | Low, Medium, High, Critical |
| *Impact of an outage* | Financial, legal, operational and on reputation, over time |
| *MTD (hours)* | Maximum tolerable downtime: after this the damage is no longer acceptable |
| *RTO (hours)* | Recovery time objective: when it is to run again |
| *RPO (hours)* | Recovery point objective: how much data may be lost at most |
| *Recovery objectives* | Computed: Consistent, RTO longer than MTD, or Incomplete while one of the three figures is missing |
| *Depends on*, *Emergency operation* | |
| *Next review* | |
| *Recovery proven*, *Recovery last tested*, *Achieved RTO*, *Achieved RPO* | Section *Recovery readiness*, computed from the plans that cover the process and their exercises, see [Business continuity](./business-continuity.md#recovery-readiness) |

Link the assets and suppliers the process depends on, so an outage of one of them leads to the processes it affects. Link the continuity plans that cover it with *covers*.

## Corrective actions

One record per nonconformity that needs more than a quick fix. Statuses: Open, Cause analysis, In progress, Implemented, Effective (closed), Not effective, Closed (closed).

| Section | Field | Content |
| --- | --- | --- |
| | *Source* | Audit finding, Incident, Management review, Risk assessment, Complaint, Other |
| | *Nonconformity* | What was found, and against which requirement |
| | *Correction* | What was done at once to contain it |
| | *Root cause* | Why it happened, and whether it can happen elsewhere |
| | *Corrective action* | What removes the cause |
| | *To be implemented by* | |
| *Effectiveness* | *Effectiveness check on* | The date on which somebody checks whether it worked |
| *Effectiveness* | *Result of the check* | Effective, Partly effective, Not effective |
| *Effectiveness* | *How it was checked* | |

A corrective action stays open until its effectiveness was checked: *Implemented* still counts as open and its check date is reminded. *Not effective* is open as well, because the cause is still there. Link the finding or incident it came from.

## Audit programme

One record per area that is audited regularly. The audits themselves are in the register *Audits*; link each audit to its programme item. Statuses: Planned, Scheduled, Done for this cycle, Dropped (closed).

| Field | Content |
| --- | --- |
| *Area and scope* | The process, site, system or clauses to be audited |
| *Audit criteria* | For example ISO/IEC 27001 clauses 4 to 10, or a policy |
| *Type* | Internal audit, External audit, Supplier audit, Management review |
| *Frequency* | Every year, Every two years, Every three years, When needed |
| *Why this frequency* | Importance of the area, changes and results of earlier audits |
| *Auditor* | Somebody who does not audit their own work |
| *Last audited*, *Next audit* | *Next audit* appears in *My work* and in reminders |

After an audit, set *Last audited* and the new *Next audit* and put the status back to *Planned*. The dates are not moved automatically.

## Tasks

Statuses: *Open*, *In progress*, *Done* (closed), *Cancelled* (closed).

| Field | Notes |
| --- | --- |
| *Description* | |
| *Priority* | Low, Medium, High, Critical |
| *Due date* | |

Tasks are created by hand, by [workflows](./workflows.md) and as reminders for control tests. Your open tasks appear under *My work*.
