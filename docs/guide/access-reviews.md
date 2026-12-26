# Access reviews

An access review has the owner of a system confirm who has access to it and with which rights. Stellwerk loads the accounts, sends each reviewer their list, seals every decision, turns removals into tasks, and records evidence when the review is closed: ISO/IEC 27001 A.5.18, A.5.15 and A.8.2, NIS 2 Art. 21 para. 2 i. Stellwerk does not remove accounts itself; the task says what to do.

## On the asset

Each asset has the section *Access review*:

| Field | Notes |
| --- | --- |
| *Access review* | None, every quarter, every six months, every year |
| *Accounts come from* | A list uploaded per review, an Entra ID group, an Entra ID enterprise application, an HTTP connection |
| *Group, application or path* | Entra ID: the object ID of the group or of the enterprise application |
| *Reviewer* | Email address of the person who reviews, when it is not the owner |
| *Last access review*, *Next access review*, *Removals not done* | Computed |

*Next access review* is the date the last review was closed plus the cycle; for a system never reviewed, the day the asset was recorded, so its first review is due at once. 14 days before it, a review starts by itself: the accounts are loaded from the source and the review is sent. When the accounts are a list to upload, or loading fails, a draft is ready and the owner of the asset gets a task to finish it.

The card *Access reviews* on the asset shows these dates and the reviews of the system.

## Starting a review

*Access reviews* in the menu, under *Operations*, then *Start an access review*. Seeing the page needs the permission *Access reviews: read*; starting a review, loading accounts, reminding and closing need *Access reviews: start, load accounts and close*. Both are separate from the permissions for training campaigns, which have their own page, see [Awareness and training](./training.md). A review starts as a draft:

1. Choose the system, or switch to *Review by manager* and choose several (see below).
2. *Load accounts* from the source set on the asset, or choose one:
   - *Entra ID group*: the members, nested groups included, with whether the account is enabled (permission `GroupMember.Read.All`);
   - *Entra ID enterprise application*: the users and groups assigned to it with their app role. A role whose name contains admin, owner or privileged marks the account as privileged (permission `Application.Read.All`);
   - *HTTP request*: any API that lists accounts. Give the URL (through an [HTTP connection](../admin/http-connections.md) for sign-in), where the items are, where the next page is, and which field holds the account, name, entitlement, privileged and last sign-in. The request is kept for the next review;
   - *Copy of the last review*: the accounts of the last closed review without those that were removed. Each account shows its earlier decision;
   - *CSV*: columns `account` (or `email`, `upn`), `name`, `entitlement` (or `role`, `group`), `privileged`, `last sign-in`.
3. Check the list, then *Send*. The accounts are frozen: nothing is added or taken off after this.

Each account goes to the reviewer named on the campaign, else the reviewer set on the asset, else the owner of the asset, else whoever started the review. **Nobody reviews their own account**: it goes to the next one in that order. A reviewer without an account in Stellwerk gets a personal link only if *Allow reviewers outside the organisation* is on; otherwise the review is not sent.

### Review by manager

Each line manager reviews the accounts of their own people across the chosen systems. The manager of a person comes from Entra ID through [SCIM](../admin/scim.md) (enterprise extension, attribute `manager`) or is set under *Users*. An account whose person has no manager, or that belongs to no known person, goes to the owner of the system.

## Deciding

Reviewers find the review under *My work*, *Access reviews*, or open the personal link. For each account:

| Decision | What follows |
| --- | --- |
| *Keep* | Nothing |
| *Remove* | A task for the owner of the system, linked to the asset, due on the review's date, or in 14 days once that date has passed. Privileged accounts get a high priority |
| *Change* | The same, with the note saying what is to change. A note is required |
| *Not sure* | The account goes to whoever started the review, with the note. A note is required |

The filters show open, privileged, and inactive or disabled accounts (no sign-in for 90 days). *Keep all remaining* keeps every account not decided yet. Each decision is sealed with the reviewer's name, the method (signed in or personal link), address and browser, and cannot be changed afterwards.

## Closing

*Close* is possible once every account is decided and every removal or change task is done or cancelled. *Close anyway* closes earlier and records what was open. Closing:

- creates evidence on the controls linked to the asset and on A.5.18: a pass when nothing was open, else partial. The list of accounts with each decision and task is attached as CSV. The evidence is valid for the cycle of the asset, at most a year;
- sets *Last access review* and *Next access review* on the asset.

## Gap check and figures

| Gap | Severity |
| --- | --- |
| *Next access review* is past and no review is running | Serious when the confidentiality need is high, else medium |
| An application or service with high confidentiality and no review cycle | Medium |
| Removals or changes from a closed review are not done | Serious |

Report tile *Access reviews on time*: the share of assets with a cycle whose next review is not past. The built-in report type *Training and access reviews* lists the systems with a cycle and their dates. The MCP tool `isms_overview` includes `accessReviews` (systems with a cycle, on time, running reviews, open removals).
