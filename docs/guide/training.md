# Awareness and training

Stellwerk records which trainings people must take, assigns them in campaigns, and keeps who completed them and when: ISO/IEC 27001 clauses 7.2 and 7.3 and control A.6.3, NIS 2 Art. 20 para. 2 (training of the management body) and Art. 21 para. 2 g. Stellwerk does not play courses: people take them where they are (a learning platform, a classroom, a briefing) and the completion comes back to Stellwerk. Reading and confirming a policy stays with [policy acknowledgement](./policy-acknowledgement.md).

## Trainings

Register *Trainings* (prefix `TRN`). Statuses: *Draft*, *Active*, *Retired* (closed).

| Field | Notes |
| --- | --- |
| *Kind* * | E-learning, Classroom, Briefing, Phishing simulation, Policy reading, Exercise |
| *Who must take it* | In words. Who is actually assigned is set on the campaign |
| *Mandatory* | Counts for the figure *Mandatory training completed* and the gap check |
| *For management bodies* | A training of the management body (NIS 2 Art. 20 para. 2) |
| *Frequency* | Once, every year, every two years. A completion older than the frequency no longer counts |
| *Assign again after each completion* | See *Assigned continuously* below |
| *Duration (minutes)*, *Provider*, *Where the course is* | The link is in the email and on the page of the person |
| *Pass mark (%)* | An imported score below it counts as failed |
| *Assigned*, *Completed*, *Overdue*, *Completion (%)*, *Last completed* | Computed from the campaigns. Each person counts once, with their latest assignment |

Link the controls a training covers with *covers*, for example A.6.3. They receive the evidence when a campaign is closed.

## Campaigns

*Training campaigns* in the menu, under *Awareness* (permission *Training campaigns: read*; starting, importing and closing need *Training campaigns: start, import and close*). The page lists training campaigns only; access reviews have their own page, see [Access reviews](./access-reviews.md). *Assign a training* on the page or on a training asks for:

- the people: groups (also those from Entra ID through SCIM), single users, and people outside with name and email address;
- a due date and how often to remind;
- whether people confirm completion themselves. Then everyone gets a personal link; without it a trainer or an import records the completion;
- whether people who join one of the groups later are added. They get 30 days, or the campaign's date if that is further away.

*Send* sends the emails at once; *Save as draft* keeps the campaign until you send it. Somebody taken off a campaign by hand is not added again through a group.

### How completions come in

| Way | Who | Proof |
| --- | --- | --- |
| *I have completed this training* | The person: under *My work*, *My trainings*, or with the personal link (with their full name) | A sealed decision with date, method, address and browser. Cannot be changed afterwards, also not by an import |
| *Import* | A CSV from a learning platform or a trainer's list | First a preview line by line: completes, updates, not assigned, error. Nothing is saved until you choose *Save* |
| API or MCP | A learning platform that pushes completions: `POST /api/campaigns/{id}/items/complete`, MCP tool `record_completions` | Recorded with the source and the person or token that sent it |

The CSV needs a column `email`. Further columns: `completed` (date as 2026-12-21 or 21.12.2026), `score` (percent), `passed`, `status` (`completed`, `failed`, `exempt`). German headers such as *E-Mail*, *Datum*, *Ergebnis*, *Bestanden* work too. `passed` takes yes or no the way platforms write it: *yes*, *true*, *1*, *Passed*, *Bestanden*, or *no*, *false*, *0*, *Failed*, *Nicht bestanden*. Any other word is shown as an error in the preview and nothing is recorded for that line. A line for somebody who is not assigned is reported, or added with *Add people who are not assigned yet*.

### Closing

*Close* ends the campaign. Each control the training is linked to gets a piece of evidence with the list of people as CSV attached:

| Completion | Evidence |
| --- | --- |
| At or above the threshold (*Settings*, *Training*, default 90 %) | Pass |
| From 50 % | Pass with findings (partial) |
| Below 50 % | Fail |

The evidence is valid for the frequency of the training. A training with a frequency gets a draft for the next cycle with the same people and a date one cycle later.

### Assigned continuously

With *Assign again after each completion*, there is no campaign for everyone each year. Instead, 30 days before a person's completion runs out, they are added to the training's ongoing campaign with the date it runs out. Useful for onboarding and for trainings with people joining all the time.

## Phishing simulations

A training of the kind *Phishing simulation* has campaigns without emails: the simulation runs in Microsoft Defender or another tool, and the campaign takes the results.

- *Defender*: lists the attack simulations of the Microsoft 365 tenant and imports the results of one (permission `AttackSimulation.Read.All`, see [integrations](../admin/integrations.md)).
- *CSV*: columns `email`, `opened`, `clicked`, `submitted` (entered data), `reported`.

By default only the counts are kept: sent, opened, clicked, entered data, reported, and the click and report rates. The names in an import are not stored anywhere, not even in the audit log. Per-person results are employee data. Turn them on under *Settings*, *Training*, *Keep phishing results per person* only after agreeing on it with the employee representatives and data protection. Then only people with *Campaigns: manage* see them, and *Follow-up training* assigns a training to everyone who clicked or entered data.

## For each person

- *My work* lists the open trainings with their date.
- *Profile*, *My training record* shows each training with the last completion and until when it is valid.

## Figures, gap check and reports

| Gap | Severity |
| --- | --- |
| No active mandatory training at all (ISO/IEC 27001 7.3, A.6.3) | Serious |
| NIS 2 is assessed, and nobody completed a training for management bodies in the last 12 months | Medium |
| A mandatory training that was never assigned | Medium |
| Completion of a training below the threshold, with people overdue or the training mandatory | Medium |

Report tiles: *Mandatory training completed* (completed of assigned, over all active mandatory trainings) and *Phishing click rate (last simulation)*. The built-in report type *Training and access reviews* lists every training with its figures. The board brief and the management review show the tiles.

The MCP tool `isms_overview` includes `training` (active and mandatory trainings, completion, the last phishing simulation) for people who may read campaigns and trainings; `list_campaigns` and `campaign_status` give the details.
