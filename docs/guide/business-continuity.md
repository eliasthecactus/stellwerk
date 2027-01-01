# Business continuity

A business impact analysis (BIA) says how fast a process has to run again. A continuity plan says how that is done. An exercise shows whether it works. Stellwerk links the three and says per process whether its recovery objectives are **proven**: ISO/IEC 27001 A.5.29, A.5.30 and A.8.13, ISO 22301 clause 8.5, and NIS 2 Art. 21 para. 2 c.

## Continuity plans

Register *Continuity plans* (prefix `BCP`). Statuses: *Draft*, *In review*, *Approved*, *Retired* (closed). Plans are controlled documents like policies: they are approved and published as versions through [document control](./document-control.md), and changing an approved plan starts a new revision. The permission *Continuity plans: approve, retire and confirm* (`bc_plans.approve`) is needed to approve one.

*From a template* starts a plan with a text that is already there, for example a playbook for a compromised account or for ransomware, see [Templates](./templates.md).

| Field | Notes |
| --- | --- |
| *Kind* * | Business continuity plan, IT disaster recovery plan, Crisis management plan, Incident response playbook, Backup and restore procedure |
| *Version* | Set when the plan is approved |
| *Processes and systems covered*, *Activation* | |
| *Roles and contacts*, *Recovery steps* | Markdown |
| *Strategy* | Section *Capability*: hot, warm or cold standby, restore from backup, manual workaround, by a supplier |
| *Designed RTO (hours)*, *Designed RPO (hours)* | What the plan is built to achieve. If it is slower than a process it covers needs, the gap check says so before any exercise |
| *Exercise* | Section *Exercises*: every six months, every year or every two years |
| *Last exercised*, *Next exercise* | Computed, see below |
| *Next review*, *Approved on* | |

Link what belongs to a plan:

- the processes it covers: BIAs, with *covers*. Only these links count for the verdict;
- the assets and suppliers it needs, with *depends on*;
- the controls it implements, with *related*, for example A.5.29, A.5.30 or A.8.13. They receive the results of the exercises as evidence.

*Print* on a plan gives a document with your logo, the version and who approved it, on paper or as PDF, see [Document control](./document-control.md#printing). Keep a copy outside Stellwerk: a plan for an outage is needed when systems are down.

*Next exercise* is the earlier of a planned exercise and the last held exercise plus the exercise cycle. A plan that has never been exercised has a next exercise only once one is planned; until then the gap check reports it. 30 days before the next exercise, the owner of an approved plan gets a task, once per date.

## Exercises

Register *Continuity exercises* (prefix `BCX`). Statuses: *Planned*, *Held* (closed), *Cancelled* (closed). The card *Exercises* on a plan lists them, newest first, and *Record an exercise* creates one that is already linked to the plan with *tests*, as planned or as held.

| Field | Notes |
| --- | --- |
| *Kind* * | Walkthrough, Tabletop exercise, Simulation, Technical restore test, Failover test, Full test, Real event. A real event is an outage handled with the plan: link the incident |
| *Planned for*, *Held on* | |
| *Scenario*, *Participants*, *Objectives* | |
| *Achieved RTO (hours)*, *Achieved RPO (hours)* | Section *Result*: what was measured |
| *Result* | Passed, Partly passed, Failed |
| *Observations*, *Lessons learned* | Link a corrective action for what must change |

Once an exercise is held and has a result, each control linked to a plan it tests gets a piece of evidence: *Passed* gives a pass, *Partly passed* a pass with findings, *Failed* a fail. The evidence is valid for the exercise cycle of the plan and is linked back to the exercise. It is created once per exercise and control; changing the exercise later does not create more.

## Recovery readiness

Each BIA shows the card *Recovery readiness* and has the computed field *Recovery proven*:

| Value | Meaning |
| --- | --- |
| *Proven* | The latest held exercise of an approved plan that covers the process and that measured a recovery time stayed within the RTO and, where both are given, within the RPO, did not fail, and is within the plan's exercise cycle |
| *Not met* | That exercise took longer than the RTO, lost more data than the RPO allows, or failed |
| *Outdated* | It met the objectives, but it is older than the exercise cycle |
| *Untested* | An approved plan covers the process, but no exercise has measured a recovery time. A tabletop exercise or walkthrough without a measured time does not prove the RTO |
| *No plan* | No approved plan covers the process |

The fields *Recovery last tested*, *Achieved RTO* and *Achieved RPO* hold the figures of that exercise. Everything is computed again when a BIA, plan or exercise changes or a link between them, and once a day, because *Outdated* moves with the date.

The dashboard shows *Critical processes with proven recovery*: the share of BIAs of high or critical criticality that are proven, and the others by reason. The same figure is available for report tiles as *Critical processes with proven recovery*.

## Gap check

| Gap | Severity |
| --- | --- |
| BIA of high or critical criticality without an approved plan | Serious |
| The last exercise did not meet the recovery objectives | Serious |
| BIA of high or critical criticality: untested, or the proof is outdated | Medium |
| RTO longer than the MTD | Medium |
| A plan is designed for a slower recovery than a process it covers requires | Serious |
| Approved plan never exercised | Medium |
| Next exercise of an approved plan is past | Medium |
| Plan linked to no BIA (playbooks excepted) | Minor |
| Held exercise partly passed or failed, and no corrective action linked | Medium |
| Restore, failover, full test or real event without a measured recovery time | Minor |
| Held exercise without a result | Medium |
| Exercise not linked to a plan | Minor |

## Reports and the AI assistant

The built-in report type *Business continuity status* shows per process the target and the achieved RTO and RPO with the verdict, then the plans and the exercises of the period. Use it in the management review.

The MCP tool `isms_overview` includes `recoveryReadiness` for people who may read BIAs: the processes of high or critical criticality by verdict.
