# Context and scope

Clause 4 of ISO/IEC 27001 asks for the context of the organisation before anything else: what influences information security, who expects what, which laws and contracts apply and what the ISMS covers. Stellwerk keeps these in three registers and a policy.

## Scope of the ISMS

The scope is a document like a policy. Create it in *Policies* with the type *ISMS scope*, write what is in scope, what is out and the interfaces to others, and approve it like any policy. Versions and acknowledgements work the same way (see [Policy acknowledgement](policy-acknowledgement.md)).

As long as there is no approved policy of the type *ISMS scope*, the gap check shows a serious finding for the ISMS as a whole.

## Internal and external issues

The register *Context issues* (references ISS) holds what helps or hinders the ISMS: a shortage of skilled staff, a move to the cloud, new law. For each issue note whether it is internal or external, its category and relevance, its effect on the ISMS and what the ISMS does about it. Link the risks it raises with *affects*. Give it a review date, so it is looked at again.

## Interested parties

The register *Interested parties* (references IPT) lists who has a stake: customers, employees, owners, authorities, insurers, suppliers. Note their needs and expectations, whether the ISMS addresses them fully, partly or not, and how. Link the controls, policies or contracts that meet them.

## Legal and contractual obligations

The register *Legal and contractual obligations* (references OBL) holds the laws, ordinances, supervisory rules and contracts that apply (control A.5.31). For each:

| Field | Notes |
| --- | --- |
| *Kind*, *Jurisdiction*, *Reference* | For example a law of CH, SR 235.1 |
| *Source* | Link to the official text |
| *What it requires* | In your own words |
| *Why it applies or not* | The reason for the status *Applicable* or *Not applicable* |
| *Framework in Stellwerk* | The key of a framework that holds its requirements, for example `revdsg` or `nis2`. Only keys of existing frameworks are accepted. The card *Framework* on the obligation then shows how far its requirements are rated. |
| *Compliance* | *Compliant*, *Partly compliant*, *Not compliant* or *Not assessed* |

Link the controls and policies that meet an obligation. If it is not complied with, link a corrective action or a risk; the gap check reports it as serious otherwise.

### Starter list

While the register is empty, the button *Start with the Swiss list* adds the laws most organisations in Switzerland have to look at: the Data Protection Act and Ordinance, the Information Security Act, the rules on keeping business records, the Copyright Act, and from the EU the GDPR and NIS 2. They come in as *Identified*: decide for each whether it applies. The summaries are Stellwerk's own; the binding text is the one in the official collection. The dialog shows when the list was last checked. Entries with the same title are not added twice.

## The ISMS as a whole

The gap check (see [Gap check and AI](gap-check-and-ai.md)) has a section *The ISMS as a whole* at the top of the *Gaps* page. It reports a missing approved scope (serious) and empty registers of issues, interested parties and obligations (medium). Each finding is only shown to people who may read the register it is about.
