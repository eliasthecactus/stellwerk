# Gap check and AI

Stellwerk helps you find what is missing in two ways. The gap check applies fixed rules to your records and needs no AI. The AI assistant, when an administrator has connected a provider, helps with writing, reviews single records and answers questions across the ISMS.

Connecting a provider and deciding whether records may be sent to it is described in [AI](../admin/ai.md). This page covers the use.

## The gap check

The gap check asks what an auditor would ask: is there an owner, is the review overdue, does the risk have a control, is the control proven. The rules are fixed and their results are reproducible.

Gaps have three severities: *Serious*, *Medium* and *Minor*.

### Where gaps appear

- **On a record:** the card *What is missing* lists the gaps of this record. When nothing is found it says *The checks found nothing.*
- **On the *Gaps* page:** all gaps across the registers you may read.
- **On the dashboard:** the card *Gaps* with the counts per severity.

### The Gaps page

The three tiles at the top show the number of *Serious*, *Medium* and *Minor* gaps. Click a tile to set how much is listed: serious gaps only, serious and medium gaps, or all gaps. The drop-down *Register* limits the list to one register and shows the number of gaps per register.

Each entry is a record with its gaps. Click it to open the record and fix them. The list shows up to 300 records.

### The rules

Records in a closed status are mostly left out.

**The ISMS as a whole**

These are shown in their own section at the top of the *Gaps* page, each only to people who may read the register it is about. See [Context and scope](context-and-scope.md).

| Gap | Severity |
| --- | --- |
| No approved policy of the type *ISMS scope* | Serious |
| No context issues, no interested parties or no obligations recorded | Medium each |
| The DSG framework is rated, but no processing activity is recorded | Medium |
| No active mandatory awareness training | Serious |
| NIS 2 is rated, and nobody completed a training for management bodies in the last 12 months | Medium |
| Hosts with open vulnerabilities are not in the asset register (A.5.9) | Minor |

**All registers**

| Gap | Severity |
| --- | --- |
| No owner (not checked for evidence and incidents) | Minor |
| Review date or due date has passed | Medium |
| A required field is empty | Minor |
| A referenced d.3 document no longer exists (other registers than evidence; for a policy's source document see below) | Minor |

**Risks and incidents, if switched on in the settings**

| Gap | Severity |
| --- | --- |
| The score of a risk is above the risk appetite and nobody has accepted it | Major |
| A risk has the status *Accepted* without a formal acceptance in force | Medium |
| A reporting deadline of an incident has passed without a report | Major |
| A reporting deadline of an incident is running | Medium |

See [Registers](./registers.md) for the risk appetite and the reporting deadlines.

**Assets**

| Gap | Severity |
| --- | --- |
| No classification | Minor |
| Protection needs not rated | Minor |
| A protection need of 4 or 5, and no risk linked | Medium |
| A protection need set lower than derived, without a reason ([protection needs that flow](./risk-method.md#protection-needs-that-flow)) | Medium |
| A protection need of 4 or 5, and critical vulnerabilities are open | Serious |

**Risks**

| Gap | Severity |
| --- | --- |
| Treatment is *Mitigate* and no control is linked | Serious |
| No treatment decided although the risk is past *Identified* | Medium |
| A high score (by default 15 or more, see [risk method](./risk-method.md)) without a residual rating | Medium |
| Treatment is *Accept* with a high score | Medium |
| Beyond *Identified*, but no threat named: none linked from the catalogue and the field *Threat* empty | Minor |
| Treatment is *Mitigate* and there is no treatment plan | Minor |
| Residual score higher than the inherent score | Minor |
| No asset linked | Minor |
| Impact below the lowest impact from the protection needs of the affected assets | Minor |

Processing activities and DPIAs have their own rules, see [Data protection](./data-protection.md#gap-check). So do BIAs, continuity plans and exercises, see [Business continuity](./business-continuity.md#gap-check), trainings, see [Awareness and training](./training.md#figures-gap-check-and-reports), and the access reviews of assets, see [Access reviews](./access-reviews.md#gap-check-and-figures).

**Controls**

| Gap | Severity |
| --- | --- |
| Implemented, and the last test failed | Serious |
| Not started, while an open risk is linked with `mitigates` | Serious |
| Excluded without justification | Medium |
| Implemented, and the evidence has expired | Medium |
| Implemented, and there is no evidence | Medium |
| The test is overdue | Medium |
| Implemented without a description of the implementation | Minor |
| Implemented without a test frequency | Minor |
| Not mapped to any framework requirement | Minor |

**Evidence**

| Gap | Severity |
| --- | --- |
| Not linked to a control as evidence | Medium |
| Valid, with neither a description nor a document | Medium |
| Valid, and a referenced d.3 document no longer exists | Medium |
| Valid, and a referenced d.3 document was changed after the evidence was collected | Minor |

**Policies**

| Gap | Severity |
| --- | --- |
| Approved without text or document | Medium |
| No version | Minor |
| Approved without a review date | Minor |
| Never sent for acknowledgement, or the version in force is a major change that was not sent (a minor version counts with the last major one) | Minor |
| The source document no longer exists in d.3 | Medium |
| The source document in d.3 has another version than the version in force (before the first approval: than the policy) | Medium |
| Approved, while the source document in d.3 is in editing or in review | Minor |
| A published version no longer matches its approval | Serious |
| In draft for more than 90 days and never published | Minor |
| A revision has been open for more than 60 days while a version is in force | Minor |

**Incidents & accidents**

| Gap | Severity |
| --- | --- |
| Severity high or critical, open, and no owner | Serious |
| Resolved without a root cause | Medium for high and critical incidents, otherwise Minor |
| Personal data involved and the authority not notified | Medium |
| High or critical incident resolved without lessons learned | Minor |
| Open for more than 30 days | Minor |

**Suppliers**

| Gap | Severity |
| --- | --- |
| Never assessed | Serious for high and critical suppliers, otherwise Minor. A submitted form counts as an assessment. |
| Last assessment too old: more than one year for critical suppliers, more than two years otherwise | Medium |
| The contract has ended | Medium |
| No criticality | Minor |
| No contact email | Minor |

**Vulnerabilities** (see [Vulnerabilities](vulnerabilities.md))

The general check for a passed due date does not apply; the deadline rules below do.

| Gap | Severity |
| --- | --- |
| Not fixed by its deadline: critical or known exploited | Serious |
| Not fixed by its deadline: other | Medium |
| Listed by CISA as exploited in the wild, and still open | Serious |
| *Risk accepted* without an approved exception in force | Serious |
| *False positive* without a reason | Minor |
| No affected asset linked, and no host matches an asset | Minor |

**Exceptions** (see [Exceptions](exceptions.md))

| Gap | Severity |
| --- | --- |
| Approved, and *Valid until* has passed | Serious |
| Not linked with *exempts* to a policy or control | Medium |
| Risk level high or critical, and no risk linked | Medium |
| Runs longer than the longest duration in the settings | Minor |
| No compensating measures | Minor |

**Context issues, interested parties and obligations**

| Gap | Severity |
| --- | --- |
| Obligation not complied with, and neither a corrective action nor a risk linked | Serious |
| Obligation applies, and compliance not assessed | Medium |
| Obligation applies, and no control or policy linked | Minor |
| Context issue without what the ISMS does about it | Minor |
| Relevant context issue (high or critical) without a linked risk | Minor |
| Interested party without needs, or not addressed without a reason | Minor |

**Audits, findings and tasks**

| Gap | Severity |
| --- | --- |
| Finding without corrective action | Medium |
| Major or minor nonconformity without root cause | Minor |
| Finding without due date | Minor |
| Completed audit without summary | Minor |
| Open task without due date | Minor |

## The AI menu on text fields

When an AI provider is connected, long text fields in the record form show the button *AI*.

| Entry | What it does |
| --- | --- |
| *Write a draft from the record* | Shown when the field is empty: drafts the field from the rest of the record |
| *Draft from these notes* | Shown when the field has text: turns your notes into a draft |
| *Improve wording* | Clearer and better structured, same meaning |
| *Expand* | More detail and precision |
| *Shorten* | Down to the essentials |
| *Fix spelling and grammar* | Corrects errors and changes nothing else |
| *More formal* | A formal, factual tone that suits a policy or an audit record |
| *Plain language* | For readers outside IT and security |
| *Translate to German*, *Translate to English* | Translates the text |

The entries from *Improve wording* onwards need text in the field. You can also give your own instruction under *Tell the assistant what to do…* and click *Go*.

The result appears under *Suggestion*:

| Button | Effect |
| --- | --- |
| *Replace text* | Puts the suggestion in place of the field's text |
| *Insert below* | Adds the suggestion below the existing text. Shown when the field has text. |
| *Discard* | Drops the suggestion |

Nothing is stored until you save the record with *Save*.

> [!NOTE]
> The assistant writes from what is in the record. Check facts, figures and names before you save.

## AI review of a record

The card *What is missing* has the button *AI review*. It is shown when sending records to the AI provider is switched on. The review reads the record the way an internal auditor would and lists what is missing, unclear, inconsistent or not credible: at most eight points, the most important first. It does not repeat what the fixed rules found already.

The review is a text for you to read. It changes nothing in the record.

## Ask the ISMS

*Ask the ISMS* answers questions across your records, frameworks, KPIs and gaps. It is at the top of the sidebar, below *Dashboard* and *My work*.

The entry is only there when an AI connection is set up with sending records switched on, and when one of your roles holds the permission *AI chat: ask the ISMS*, see [AI assistant](../admin/ai.md).

Type a question and click *Ask*, or pick one under *Try one of these*, for example:

- Which high risks have no control that is proven by evidence?
- Where are we furthest below target in the IKT-Minimalstandard?
- Which suppliers are critical and when were they last assessed?
- Summarise the incidents of the last three months.

Things to know:

- Answers are built only from what you may read. The assistant does not see registers your role excludes.
- References such as `RSK-0007` in an answer are links to the records.
- You can ask follow-up questions. The conversation is kept until you click *New conversation* or leave the page.
- Check the records an answer names before you rely on it.

### Letting the assistant propose changes

By default the page is read only: the assistant answers questions and changes nothing. To let it prepare changes, switch on *Allow changes in this conversation*. The switch applies to the current conversation only. A new conversation starts read only again.

With the switch on you can describe a change, for example "Create a task for the owner of RSK-0007 to update the treatment plan, due in two weeks". The assistant then works with the same tools as the [MCP endpoint](../developers/mcp.md): it looks up what it needs itself, with the tools that only read. It does not carry out the change. It answers with one proposal per change, each showing what would be done and with which values.

| Button | Effect |
| --- | --- |
| *Apply* | Carries out this one proposal. It is then marked *Applied*, with a link to the record. |
| *Discard* | Drops this proposal. It is marked *Discarded*. |
| *Apply all* | Shown when several proposals are open: applies them one after the other |

The kinds of proposals are: create a record, change a record, link records, add a comment, add a reference, record evidence, assess a framework requirement, record a KPI value, create, change or publish a report, run a workflow, and send a form.

Rules:

- Nothing changes until you apply a proposal.
- A proposal is applied with your permissions. If you may not make the change yourself, applying fails and the proposal shows the error. It can be applied again later, for example after the permission was granted.
- Every applied change is written to the audit log.
- A proposal belongs to the person who received it and expires after two hours.

> [!WARNING]
> Read each proposal before you apply it, in particular the record it refers to and the values it sets. The assistant can misunderstand a request.
