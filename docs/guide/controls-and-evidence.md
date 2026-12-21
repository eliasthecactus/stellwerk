# Controls and evidence

A control that is marked as implemented is a claim. Evidence is what backs the claim: the result of a test, with a date and a period of validity. Stellwerk derives from the evidence whether a control counts as proven, reminds the owner when the next test is due, and shows the overall picture on the dashboard.

## Planning the test of a control

The test plan is part of the control record, in the section *Testing*:

| Field | What to enter |
| --- | --- |
| *How it is tested* | What the tester checks and what counts as evidence. This text is shown again when a test result is recorded. |
| *Test frequency* | *Monthly*, *Quarterly*, *Every six months*, *Yearly* or *Every two years* |
| *Next test due* | The date of the next test. Stellwerk moves it forward after each test. A date you set by hand stays until the next test is recorded. |

The fields *Last tested* and *Assurance* are computed and cannot be edited.

Give every control an owner. The reminder for the next test goes to the owner, and a control without an owner gets no reminder.

## Recording a test result

1. Open the control. The *Evidence* card shows the current assurance, *Last tested*, *Next test* and the latest evidence entries.
2. Click *Record test result*. The dialog shows the *Test procedure* from the control.
3. Fill in the dialog and save. The message *Evidence recorded* confirms it.

| Field | Notes |
| --- | --- |
| *Result* | *Passed*, *Passed with remarks* or *Failed* |
| *Method* | *Test*, *Inspection*, *Sample*, *Report*, *Interview* or *Automated check* |
| *Tested on* | Not in the future |
| *Valid until* | Left empty, the date follows from the test frequency of the control. Without a frequency the evidence is valid for twelve months. |
| *What was checked and found* | A short description of the check and its outcome |

The button needs the permission to create evidence, and the control must not be excluded (see "Not required" below).

What happens when you save:

- An evidence record is created in the *Evidence* register, titled with the control and the date. You become its owner.
- The evidence is linked to the control with the relation `evidence_for`.
- *Last tested*, *Assurance* and *Next test due* of the control are updated.

Files and d.3 documents can be attached to the evidence record afterwards: open it from the *Evidence* card and use *Attachments* or *References*, see [Records](./records.md).

### A d.3 document as evidence

When d.3 is connected, a document in d.3 can prove the test directly:

- In the *Record test result* dialog, enter the ID or the link of the document under *d.3 document*.
- Or reference the document on the control first (card *References*), then click the check mark next to it: *Record as evidence*. The dialog opens with the document.

Stellwerk looks the document up in d.3 and references it on the new evidence record. Without another date, *Tested on* is the day the document was last changed in d.3, so an old report does not pass for a fresh test. *Valid until* then follows from that day. An unknown document stops the evidence from being saved.

Stellwerk checks referenced d.3 documents again once a day, and when a record is opened. The [gap check](./gap-check-and-ai.md) then names valid evidence whose document was deleted in d.3, or changed after the evidence was collected. The evidence itself is not changed: decide whether to record the test again or to withdraw it.

> [!TIP]
> Evidence that exists already can be used as well. Create or open a record in the *Evidence* register and link it to the control with the relation `evidence_for`. It counts in the same way.

## How assurance is determined

*Assurance* is worked out from the evidence linked to the control. Withdrawn evidence is ignored.

| Assurance | When |
| --- | --- |
| *Not required* | The control has the status *Not applicable*, or *Applicable* is set to no |
| *No evidence* | No evidence is linked |
| *Test failed* | The most recent evidence (by collection date) has the result *Failed* |
| *Proven* | The most recent test did not fail, and at least one evidence record that did not fail is *Valid* and not past its *Valid until* date |
| *Evidence expired* | There is evidence, the most recent test did not fail, but none of it is still valid |

A control is "proven" only as long as its evidence is valid. When the validity runs out and no new test has been recorded, the control drops back to *Evidence expired*.

## Next test date

After a test is recorded, *Next test due* is set as follows:

| Outcome | Next test due |
| --- | --- |
| Passed, or passed with remarks | Date of the test plus the *Test frequency* |
| Failed | 30 days after the test |

## Expiry

Evidence with the status *Valid* whose *Valid until* date has passed is set to *Expired* automatically. Nothing needs to be done by hand. The check runs in the background every few minutes.

To take evidence out of consideration, for example because it was recorded against the wrong control, set its status to *Withdrawn*.

## Using one piece of evidence for several controls

One test often proves more than one control: an access review covers access rights, privileged access and the supplier's accounts. Record the result on one control, then open the evidence and link it to the other controls with the relation *evidence for*. Each of them counts it for its assurance.

The card *What it proves* on a piece of evidence lists the requirements it serves through its controls, per framework. A requirement that several of its controls cover is counted once.

The page *Evidence reuse*, opened with *Reuse* in the evidence register, lists all evidence with its controls and the number of requirements per framework, the most reused first. Two filters narrow the list:

| Filter | Shows |
| --- | --- |
| *Proves several controls* | Evidence that is already reused |
| *Proves no control* | Evidence that is linked to no control and therefore proves nothing |

The page shows the controls you may see, and frameworks only with the permission to read them. It lists at most 500 pieces of evidence.

## Reminders

14 days before *Next test due*, the owner of the control receives a task:

- titled "Test control" followed by the control,
- with priority medium and the test date as due date,
- linked to the control.

One task is created per planned test date. The task appears under *My work* and, unless the owner has switched it off in the [profile](./profile.md), is announced by mail.

## Figures on the dashboard

The card *Controls proven by evidence* on the dashboard shows:

- **The percentage:** proven controls divided by applicable controls. Applicable means every control whose assurance is not *Not required*.
- **Four bars:** *Proven*, *Evidence expired*, *Test failed* and *No evidence*. Each bar opens the control register filtered to those controls.
- ***Tests due*:** up to five controls whose next test is due within 30 days. Overdue tests are shown in red.

The card *Control implementation* next to it is a different figure: it counts the status of the controls (how many are *Implemented*), regardless of evidence. Comparing the two shows how much of what is claimed to be implemented is also proven.

## Where else assurance appears

- **Frameworks:** a requirement counts as *Proven* when all controls mapped to it are implemented and proven. See [Frameworks](./frameworks.md).
- **Gap check:** an implemented control without evidence, with expired evidence or with a failed test is reported, as is an overdue test. See [Gap check and AI](./gap-check-and-ai.md).
- **KPIs and reports:** the ready-made KPI "Controls with valid evidence" and the report blocks for assurance use the same figures. See [KPIs](./kpis.md) and [Reports](./reports.md).
