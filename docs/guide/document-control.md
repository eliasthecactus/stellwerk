# Document control

An approved policy is a promise: somebody who may approve it has read this exact text, and the text does not change without a new approval. Document control in Stellwerk keeps that promise (ISO/IEC 27001 7.5 and A.5.1, NIS 2 Art. 20). It applies to the register *Policies*, which also holds standards, procedures, guidelines and the scope of the ISMS, and in the same way to *Continuity plans* (see [Business continuity](./business-continuity.md)). Acknowledgement campaigns are for policies only.

## The working copy and the version in force

The fields of a policy are its **working copy**. A **version** is published from it by approval and never changes afterwards. At most one version is **in force**; earlier ones are **superseded**, the version of a retired policy is **withdrawn**.

What people read through Stellwerk is the version in force: acknowledgement campaigns, the approval statement of an exception, and the AI assistant (through `get_record`). The working copy may already be a draft of the next version.

The card *Document control* on the policy says which version is in force since when, and what is being worked on, for example: *Version 2.1 is in force since 03.02.2026. You are editing a draft of 2.2.* Below it are the actions you may take and the list of published versions.

## Lifecycle

| From | Action | To | Who |
| --- | --- | --- | --- |
| Draft | *Submit for review* | In review | Anybody who may edit policies |
| In review | *Back to draft*, or a reviewer asks for changes | Draft | Editors, reviewers |
| In review | *Approve and publish* | Approved | Permission *Policies: approve, retire and confirm*, not the last author |
| Approved | *Start revision* | Draft | Editors. The version in force stays in force. |
| Draft | *Discard revision* | Approved | Editors. The text of the version in force comes back. |
| Approved | *Confirm without change* | Approved | As for approval |
| Approved | *Retire* | Retired | As for approval |

The status *In review*, *Approved* and *Retired* can only be reached through these actions, not by editing the status. The title, type, version, summary and content can only be changed in a draft; outside a draft the edit form shows them read-only, and the API answers with *Start a revision first*. Owner, next review date and visibility can be changed at any time.

### Review

*Submit for review* locks the content. A document made from a [template](./templates.md) can be submitted once its placeholders are filled in. If reviewers are set for the type of the document (see *Settings → Risk and incidents → Documents*), each of them, or each group, gets a review in *My work*. Accepting a review adds a comment. Asking for changes sends the document back to draft, with the comment. Without reviewers, the document waits directly for approval.

### Approval

*Approve and publish* asks for:

| Field | Notes |
| --- | --- |
| *Version* | Must differ from every version published before. Stellwerk suggests the next minor and major number, for example 2.2 and 3.0. |
| *In force from* | The date from which the version applies: today or earlier, because a version is in force as soon as it is approved. It becomes *Approved on* of the policy. |
| *Major change* | A major change asks the people of the last acknowledgement campaign to confirm again. Switch it off for corrections of spelling or layout. |
| *Change note* | What changed. It is shown with the version and used as message for a new campaign. |

The approver may not be the last person who changed the content (four eyes). For small teams an administrator can allow it under *Settings → Risk and incidents → Documents*. If approvers are set for the document type, only they may approve, in addition to needing the permission.

### Approval by all approvers

By default one approval is enough. For a document type whose approvers are set to *All of them approve* (for example the top-level policy, approved by the management board as NIS 2 Art. 20 asks), every user named and one member of every group named must approve:

- The first approver sets the version number, the change note, the date and whether it is a major change. The others see them and confirm the same; they cannot change them. To change them, send the document back to draft.
- Each approval before the last is a sealed decision of its own. The document card lists who must approve, who did and when.
- The last approval publishes the version. Only then is d.3 read again. The version names all approvers, and its sealed statement lists the earlier approvals.
- The last author is not asked, unless the last author may approve their own document. Neither are deactivated users, nor groups without a member who could approve.
- Sending the document back to draft, by the editor or because a reviewer asks for changes, revokes the approvals given so far. After the next submission everybody approves again.

Approval writes a sealed statement: the hash of the text, the version, the change note, the previous version and the d.3 source document as read at that moment. The version list shows *Seal broken* if a stored version no longer matches its approval, which can only happen through a change directly in the database.

### Revision

*Start revision* opens a draft with the next minor version number. Change the text, then submit it again. A draft that only has a new number and no other change cannot be submitted.

*Discard revision* ends a revision that is not needed after all: the draft gets the text of the version in force again and is approved. If the review date has come, use *Confirm without change* afterwards.

### Confirm without change

When the review date has come and the text still holds, *Confirm without change* records a sealed confirmation and sets the next review date (one year ahead unless you choose another). No new version is made.

### Retire

*Retire* asks for a reason. The version in force becomes withdrawn and running acknowledgement campaigns are closed. The policy and all its versions stay readable.

## Comparing versions

Click a version in the list to read it as approved. *Compare* shows what changed against an earlier version, line by line: removed lines struck through, added lines highlighted.

## Printing

*Print* on a policy or a continuity plan prints the document and not the page of the app. Choose "Save as PDF" in the print dialog for a file. The print command of the browser gives the same.

| On paper | Content |
| --- | --- |
| Head of the first page | The logo for light backgrounds and the organisation name, see [Branding](../admin/branding.md) |
| About the document | Kind, title, reference, version, in force from, approved by, owner, next review and change note |
| Text | The fields that hold something, with their names in your language |
| Every page | Logo, reference and version at the top, the day it was printed and the page number at the bottom |
| End | The address of the document, where the version in force is found |

What is printed is what the page shows: the version in force, or the draft of the next one. A draft carries the remark *Draft, not approved*. To print an earlier version, click it in the list and then *Print* in its dialog. It says that it is superseded or withdrawn.

> [!NOTE]
> Chrome and Edge print the line at the top and the page numbers on every page. Firefox and Safari do not support this. There the first page has the logo and all details, and the print dialog can add page numbers of its own.

Keep a printed or saved copy of the plans you need when Stellwerk itself cannot be reached, and replace it when a new version is approved.

## d.3 source document

If the policy has a source document in d.3 (see [Policy acknowledgement](policy-acknowledgement.md)), approval reads d.3 once more:

- The d.3 version must be the version being approved ("3", "v3" and "3.0" count as the same).
- The document must be released in d.3. Which d.3 states count as released is set under *Settings → Risk and incidents → Documents*, by default *Freigabe*, *Freigegeben*, *FR* and *Released*, compared without regard to case.

If either does not hold, or d.3 cannot be read, approval is refused with the reason. To approve anyway, give a reason of at least 10 characters in *If d.3 does not match*; it becomes part of the sealed statement. The check can be switched off under *Settings → Risk and incidents → Documents*.

With *Keep a copy of the d.3 file with each published version* switched on, approval downloads the file from d.3 once, read-only, and keeps it as an attachment of the policy, linked from the version as *Frozen copy*. Its SHA-256 hash is part of the statement. The published version then no longer depends on d.3: people who acknowledge it may have no rights in d.3, and an auditor can read the exact file years later.

When d.3 has a newer version than the one in force, the *References* card offers *Start revision from d.3*: a draft with the version number from d.3.

## Settings

Under *Settings → Risk and incidents → Documents*:

- **Reviewers and approvers** per document type, as users or groups. *All types* applies to every type without its own setting. With more than one approver: *One of them approves* or *All of them approve*.
- **The last author may approve their own document**, for small teams.
- **At approval, check the d.3 source document.**
- **Keep a copy of the d.3 file with each published version.**
- **d.3 states that count as released**, one per line, as d.3 shows them. The gap check uses the same list.

## In reports

A *Record list* of policies shows in the column *Version* the version in force at the end of the report period, with the day it came into force, not the number of the draft being worked on. A policy without a published version, or retired by then, shows nothing. The *Statement of applicability* names for each control its linked policies with the version in force, and *not approved* for those without one.

The sealed decision together with the audit log is a controlled approval in the sense of ISO/IEC 27001. It is not a qualified electronic signature (ZertES).

## Upgrading from an earlier version

- Every approved policy gets the frozen version with its present text as the version in force (one is made from the policy if there is none), with a decision that says it was migrated and approved before document control.
- The built-in workflow *Policy approval*, which approved a policy by setting its status, is switched off; reviews and approval replace it. Own workflows that set a policy to *Approved* fail at that step and need to be changed.
- Policies in review stay in review and can be approved with the new action.
- From this version on the published versions are kept in the table `document_versions`, the former `policy_versions`. The table is renamed when the server starts; nothing else changes. Own queries or exports that read the table directly need the new name.

## Gap check

| Gap | Severity |
| --- | --- |
| A published version no longer matches its approval | Serious |
| In draft for more than 90 days and never published | Minor |
| A revision has been open for more than 60 days | Minor |
| The version in force is a major change and was not sent for acknowledgement | Minor |
