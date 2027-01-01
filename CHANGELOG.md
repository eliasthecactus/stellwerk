# Changelog

What changed in each release of Stellwerk, newest first. The notes of a GitHub release are the section of its version in this file.

Before you upgrade, read the sections between your version and the new one, and see [Upgrading](docs/install/upgrading.md).

## Unreleased

## 0.41.0 - 2027-01-01

- Templates can be sets of entries too: one page with the 47 elementary threats, 26 common weaknesses, interested parties, internal and external issues, security objectives, trainings, exercise scenarios, areas for internal audits or typical processing activities. Choose the entries and the language, and add them to the register. What is there already is left out.
- The register *Threats and weaknesses* of a new installation starts empty. Its entries come from the templates, in German or English, when you want them. In an existing installation everything stays as it is.
- *From a template* is in every register the library has something for.
- 75 more templates: 15 playbooks, 12 plans and 48 policies, from a payment fraud to a power failure and from passwords to data protection. Every control of Annex A is now named by at least one template. New topics to filter by: risks, projects and development, industrial control systems, data protection, buildings and rooms.
- The search of the templates puts whole words first and no longer finds short ones inside of others, such as "NDA" in "Standard".

## 0.40.0 - 2027-01-01

Filling in a template is quicker, and names and phone numbers can come from Entra ID. There is nothing to do before you upgrade.

- The gaps of a template can be filled in one dialog, which opens right after you made the draft. Where a person is asked for, search for somebody: name and phone number go into the document. People and numbers come from Entra ID when the Microsoft 365 connection is on. It needs no permission beyond `User.Read.All`, which the search for reviewers uses already.

## 0.39.0 - 2027-01-01

Policies and continuity plans can start from a template and be printed as documents. There is nothing to do before you upgrade.

- New page *Templates*: a library of 15 playbooks, plans and policies in German and English, from a compromised account to an access control policy. Search it, and make a draft from a template with the name of your organisation, linked to its controls. What is still to be filled in is highlighted, and such a document goes to review only when nothing is left.
- Nothing about templates is updated by itself. An administrator can look for a newer library on GitHub or load one from a file; it is signed, and shown before it is loaded. When a template has a newer version, the documents made from it say so, and you decide field by field what to take over. Your own changes stay.
- Policies and continuity plans can be printed as documents, or saved as PDF: with your logo, reference, version, approval and page numbers, and without the rest of the page. *Print* is on the record and in the dialog of an earlier version. Drafts and versions that are no longer in force say so on paper. The print command of the browser on such a record now gives this document too, where it printed the page of the app before.
- The published versions of a continuity plan show the names of their fields in your language. They were always in English.
- A numbered list in a text that goes on after a heading or a paragraph keeps its numbers. It started again at 1.

## 0.38.2 - 2026-12-29

Single sign-on and the connections to AI, d.3 and TOPdesk now keep to what the documentation says about outgoing requests. **Before you upgrade**, check that the addresses for single sign-on and the AI provider are the final ones and do not redirect.

- Single sign-on and the connections to the AI provider, d.3 and TOPdesk refuse link-local and cloud metadata addresses, as Tenable, workflows and KPIs did already. For single sign-on this includes the addresses the identity provider names for tokens and keys.
- Single sign-on and the AI provider no longer follow redirects. If the address you entered only redirects to another one, such as from `http` to `https`, enter the final address before you upgrade. For all these connections the message now names where the redirect leads.

## 0.38.1 - 2026-12-28

Two gaps are closed: a stored secret no longer goes to an address it was not entered for, and a removed certificate is no longer trusted by the requests of KPIs and workflow steps.

- The example `docker-compose.yml` sets the time zone (`TZ: Europe/Zurich`). An installation that was started from an earlier example has no such line: add it, so that a day begins at midnight where you are.
- A stored password or key is only sent to the address it was entered for. When the issuer of single sign-on, the host or port of the mail server, the provider or address of the AI assistant, the address of d.3 or TOPdesk, or the base address of an HTTP connection changes, the secret must be entered again. Until now only Tenable worked this way: elsewhere, somebody with the permission to change the settings could have a stored secret sent to another address. A script that changes one of these addresses has to send the secret with it.
- Switching the AI assistant off removes its stored API key.
- After *Save and test* the settings show what is stored, so a secret that has to be entered again leaves an empty field.
- When a trusted certificate is removed, the requests of KPIs and workflow steps stop trusting it at once. Before, they could go on over a connection that was still open, or resume an earlier TLS session, without checking the server again.

## 0.38.0 - 2026-12-28

A release about robustness: every request is checked against what its route says it takes, the image is scanned and signed, and the web app opens faster. It also closes a hole through which somebody without an account could hold up the server.

**Worth knowing first**

- **Upgrade soon.** One overlong email address, sent to the sign-in without an account, kept the server from answering anybody for minutes. That no longer works.
- **The web app opens faster.** The first download is 0.20 MB instead of 0.82 MB, without a reverse proxy that compresses.
- **It is accessible to more people.** Every page is scanned in the light and in the dark theme; texts have enough contrast and screen readers name what they stand on.
- **The image is signed**, comes with a list of what is in it, and is scanned for known vulnerabilities before it is published. It runs on Node.js 26.

**Before you upgrade**

- **Scripts that call the API:** a value of the wrong kind is refused with status 400 and a message that names it, such as `dryRun must be true or false`. Before, `"no"` could count as yes and a number as text, often without a word. Some refusals also have other words or another status. If a script gets a 400 after the upgrade, the message says what to change.
- **Time zone:** days are counted on the clock of the server now. Set `TZ`, for example `TZ=Europe/Zurich`, if you have not. Without it a day begins at 01.00 or 02.00 Swiss time, as before.
- **Access rules** that a script wrote with an action such as `Deny` or `block` were stored as `allow`. Look through the rules once.
- **Published reports** show their small grey text in a darker grey.

**All changes**

- A page that fails to render no longer blanks the whole application: a card says what happened and offers to reload.
- Checking a password no longer holds up every other request.
- Backups are packed and unpacked with tar 8, and no dependency has an open advisory. Backups of earlier versions still restore.
- Release images carry an SBOM and their provenance, are scanned for known vulnerabilities and are signed. [Security](docs/install/security.md) shows how to verify the signature.
- A release runs the same checks as every pull request, the container smoke test included. `latest` only moves with a full release.
- Dependencies, GitHub Actions and the base image are watched for updates and advisories, and pinned to exact versions.
- `SECURITY.md` says how to report a vulnerability.
- The README is short and points to the documentation. Its full list of features is a page of the documentation now.
- This changelog. One command sets the version in all three `package.json` files.
- The code is linted with type information (Oxlint) and formatted (Prettier), and continuous integration checks both.
- An overlong email address, version number, certificate file or address no longer holds up the server. Before, one such email address kept it from answering anybody for minutes, and sending it needed no sign-in.
- Addresses in the settings and the base address of an HTTP connection may have at most 2,000 characters.
- Requests of workflows and KPIs check for link-local and metadata addresses on the address the connection is made to, so a name that changes its answer in between no longer gets around the check. The metadata address of Google Cloud over IPv6 and the platform address of Azure are refused too.
- Such a request to a port of another protocol, or with user name and password in its address, is refused with a message that says so. A webhook step that cannot reach its address names the reason.
- A KPI formula or a SCIM filter that uses a name such as `constructor` is refused with the usual message.
- The web app opens faster: a page is fetched when somebody opens it, no longer all of them at the start. The first download is 0.74 MB of scripts instead of 1.18 MB. After an update a browser fetches 0.44 MB of that again: the libraries are in a file of their own that stays in its cache.
- The server sends the web app compressed, with Brotli or gzip, whichever the browser accepts: the first download travels as 0.20 MB instead of 0.82 MB (0.24 MB with gzip). Until now that took a reverse proxy that compresses. Answers of the API and downloads are sent as before.
- The definitions of the registers, which the web app reads at every start, travel once: 0.02 MB the first time instead of 0.10 MB, and nothing after that until a register or the risk method changes.
- Screen readers announce the status and owner lists on a record page by name, and the dates below them as a list. The small grey texts of the top bar, the sidebar, the dashboard and the record page are dark enough to read.
- Browser tests drive the built application in Chromium and WebKit on every pull request: signing in, records, approvals, the public form, German, the error card and an accessibility scan of three pages.
- The accessibility scan reads every page, in the light and in the dark theme, and what it found is fixed. Grey text is dark enough to read on all pages, which in the dark theme it was on almost none. Screen readers name the switches of the settings, the cells of the impact table and the fields to copy from. The lists on My work and of the answers to a form are valid lists, and the keyboard reaches the code examples, the outbox and the audit log when they scroll.
- The services of the server say what they read from the database: the type of a row of every table is written from the tables, and `any` is gone from the services. Nothing changes in what the application does.
- A route of the API can say in one place what it takes. The server then checks every request against it, and the API reference is written from it. The saved list views are the first to do so; the other routes follow.
- Saving a list view with a value of the wrong kind, such as a number as its name, is refused with a message that names the field. Before, such a value was ignored without a word. Asking for the list views without naming a register answers 400 instead of 404.
- Signing in, the own account, personal API tokens and the second factor say in their schema what they take. A value of the wrong kind is refused with a message that names the field: `true` or `false` for a setting of the own account and not `1` or `"yes"`, a whole number of days for a token and not `"30"` or `-1`, text for a code of the second factor and not a number. What these routes did with a proper request is unchanged.
- The API reference lists what the own account takes for deputy and absence, and what single sign-on reads from its address.
- The personal links for forms, policies, trainings and access reviews say in their schema what they take. The pages behind them work as before and keep their words for a name left empty or a signature that is missing. A request of the wrong kind is refused with a message that names the field, also when the link does not exist.
- A training can no longer be declared completed through a personal link on a day that does not exist, such as the 45th of month 13. Such a day was taken and sealed before.
- The administration says in its schema what it takes: users, groups, roles, settings, the risk method, certificates, HTTP connections, the audit log and backups. A value of the wrong kind is refused with a message that names the field: a list for the roles of a user and not text, a whole number for the day of a backup schedule and not `"3"`, text for a password and not a number, `true` to confirm a restore. What these routes did with a proper request is unchanged, and the API reference lists what each of them takes.
- A password that an administrator sets for a user is kept without the spaces around it, the way signing in reads what somebody types. Before, a password pasted with a space or a line break at its end was stored with it, and the user could not sign in.
- A change of the settings that puts text where a group of settings belongs no longer ends in an error of the server. It is refused, or not taken like any other value of the wrong kind.
- A day the calendar does not have, such as the 30th of February, is refused for the absence of a user and for the day a training was completed through a personal link. Until now only a month above 12 or a day above 31 was.
- The audit log refuses a page that is not said in numbers, such as `limit=many`. A number out of its range is brought into it as before.
- Provisioning (SCIM) says in its schemas what it takes. An attribute it reads must be of its kind: a number as a name, text as a list of members or anything but a list as the operations of a patch is refused with 400 and a message that names the attribute, and nothing of the request is stored. Before, such a value ended in an error of the server or was stored as text such as `[object Object]`. What an identity provider sends beyond the attributes Stellwerk reads is ignored as before.
- Renaming a provisioned group to the name of another group answers 409 as creating it does. Before, it ended in an error of the server.
- An account can no longer get a sign-in name that is no email address through SCIM. A new account was asked for one, a changed one was not.
- A SCIM patch that removes one group member, named alone and not in a list, removes that member. Before, it removed every provisioned member of the group. A patch with an operation other than add, replace or remove is refused for a group as it is for a user, and so is one that removes without saying what: the first used to add members, the second to switch a user off.
- A provisioned group or user no longer ends up without a name, or with the name `undefined`, when a request sends an empty one or none: the name stays, or the request is refused.
- Own registers, evidence of controls, frameworks, acknowledgement campaigns, KPIs and the assistant say in their schema what they take. A value of the wrong kind is refused with a message that names the field, and nothing of the request is stored: `true` or `false` for *applicable* and not `"no"`, a whole number for the days between reminders and not `"7"`, a list for the people outside the organisation and not their addresses as text. Before, such a value was ignored without a word, read as something else, or stored as text such as `[object Object]`. What these routes did with a proper request stays as it was, and the web app sends nothing they refuse.
- Changing an own register with statuses that are no list is refused. Before, it put *Open* and *Closed* in the place of the statuses the register had.
- Reminding one recipient of an acknowledgement campaign with an id that is no text is refused. Before, it reminded every recipient who had not confirmed.
- Records say in their schema what they take: the list and its export, a new record and a change, the history, comments, links, attachments, notifications, the recycle bin and the search. A value of the wrong kind is refused with a message that names it: text for a title and not a number, a list for the groups a record is restricted to, text for a relation. What a register says about its own records stays in its words: its statuses, its fields, the owner, the groups. The web app sends nothing these routes refuse.
- A list of records refuses a page that is not said in whole numbers, such as `limit=many`. `limit=2.5` ended in an error of the server before. A number out of the range is brought into it as before, and so is everything else a list is asked with: an unknown sort, an order other than `asc`, an empty parameter.
- The version a change of a record started from (`base_version`) is a whole number, also as text. `true` or a list with one entry used to count as version 1.
- A link between two records with a relation that is no text, such as `false` or `0`, is refused. Before, it was made as *related*.
- Downloading an attachment without being signed in answers 401 whether the file exists or not. Before, a file that does not exist answered 404 to anybody.
- The API reference lists every parameter of the list of records with what it does, shows the body of a new record and of a change in place, and names the registers there are under every address that takes one.
- A day the calendar does not have, such as the 30th of February, is refused as the day to confirm a policy by and as the day of a KPI value. Both were stored before.
- A KPI whose definition is no object is refused. Before, it was created as a KPI recorded by hand. A direction other than `up` or `down` is refused and no longer read as `up`.
- The codes of the requirements of an own framework must be text: a number such as `5.10` would arrive as `5.1`. The version, the description and the titles must be text too.
- The API reference lists 201 for the routes that create something, where it said 200, and everything a register, a campaign and a KPI take, where it named a part.
- A SCIM list refuses a page that is not said in whole numbers, such as `count=2.5`, which used to end in an error of the server. So did a `startIndex` larger than the database counts to, which now answers with an empty page.
- The documentation of SCIM lists the manager of the enterprise extension, which Stellwerk reads for access reviews by line manager.
- Training campaigns and access reviews say in their schema what they take: a new campaign and a change, people added later, reminders, completions and their import, the accounts of a review, decisions and closing. A value of the wrong kind is refused with a message that names it: `true` or `false` to send a campaign at once and not `"yes"`, a whole number for the days until a reminder, a list for groups and users. What a kind of campaign needs, it goes on saying in its own words.
- Recording completions (`POST /api/campaigns/{id}/items/complete`) with a `dryRun` that is not `true` or `false`, such as `"yes"`, is refused. Before, anything but `true` recorded for real.
- A line of completions that is no object, or holds a value of the wrong kind such as a list as its score, refuses the request and names the line. A line that says something Stellwerk cannot read, such as a score of `abc`, is reported with its number as before, and the other lines are recorded.
- Reminding one person of a training or one reviewer with an id that is no text is refused. Before, it reminded everybody who was still open.
- A day the calendar does not have, such as the 30th of February, is refused as the due date of a training campaign, an access review and a follow-up training, and as the day somebody who is signed in completed a training. Such a day was stored before, and for a completion sealed.
- Changing a campaign with `null` as its title or message is refused. Before, the text "null" was stored. An option of a campaign such as `selfDeclare` must be `true` or `false`: `"no"` counted as yes.
- A decision of an access review that is no object answers 400 with the number of the entry. `null` in the list ended in an error of the server.
- The API reference lists the options of each kind of campaign and every value a line of completions takes, and says 201 for a new campaign and a follow-up.
- Workflows, their runs, approvals and the test of a request say in their schema what they take. A value of the wrong kind is refused with a message that names it, such as `definition.steps[0].description must be text`. What a trigger and a step need, Stellwerk goes on saying in its own words.
- A workflow step whose description, assignee, priority, approver or message is no text is refused. Before, it was saved as it came, and every run of the workflow then failed with "template.replace is not a function" or a similar message.
- A request to another system, in a workflow step and in the test of the editors, takes its method, address, headers and body as text only. A body given as an object was saved as the text "[object Object]", and a number as the name of a header was sent as that header.
- Switching a workflow on or off takes `true` or `false`. For a new workflow anything but `false` switched it on, also `"no"` and 0. A change switched it off for `null` and 0, and on for `"false"`.
- The conditions of a workflow must be a list. Anything else used to count as no condition, so the workflow ran for every record. Days (`daysBefore`, `dueInDays`) must be a number, and `failOnError` must be `true` or `false`: `"no"` and 0 counted as true.
- Starting a workflow by hand or testing a request for a record named with 0 or `false` is refused. Before, the workflow started without any record. A list with one reference counted as that record.
- A decision on an approval with a comment that is no text is refused. Before, the approval was decided and the comment dropped without a word.
- The runs of a workflow refuse a page that is not said in whole numbers. `limit=2.5` and `offset=1.5` ended in an error of the server before. Restoring a version of a workflow by something that is no whole number answers 400, where it said that there is no such version.
- The API reference describes a workflow: its trigger, its conditions, and every property of a step with the step types that read it. It lists approvals, the HTTP connections and the test of a request under *Workflows*.
- Report types, reports and their schedules say in their schema what they take. A value of the wrong kind is refused with a message that names it, such as `definition.pages[0].blocks[0].title must be text or an object`. What a field, a block and a period need, Stellwerk goes on saying in its own words, and it goes on bringing a layout into shape: blocks onto the grid, numbers into their range, texts cut.
- A report type whose format is called `toString`, `constructor` or `__proto__` gets the format of a slide, like any other format there is none of. Before, that word was saved as the format of the type.
- The period of a report is made of days the calendar has. The 30th of February was taken as its first day, for a report and for the preview of the editor. A span to compare with that is no date is refused: before, the report compared with the span right before its period, without a word.
- A new report without a report type answers 400 with `typeId is required`, where it answered 404. The report to take the texts from (`copyFrom`) is named as text: 0 and `false` counted as none, and a list with one id as that report.
- A schedule takes `true` or `false` for `copyPrevious`, `enabled` and `startNow`. `"no"` and `"false"` counted as yes, so such a `startNow` made a draft at once. On a change, `null` switched a schedule off.
- Changing a report type, a report or a schedule with `null` as its name, description or title is refused. Before, the text "null" was stored. A number or a list as a name is refused too: it was stored as text.
- The numbers of a layout are numbers: where a block stands and how large it is, how many records a field shows, the decimals of a figure. `"6"` was read as 6 before, and `null` as 0.
- The values of a report are an object with the keys of its fields. Text, a number or a list in their place was passed over without a word. A single value that does not fit its field is saved as empty, as before.
- Asking for the report before a date without naming the report type answers 400, where it answered that there is none. A date that is none is refused there as well.
- The API reference describes the layout of a report type: header and footer, every property of a field with the field types that read it, pages and blocks. It says what a period, a new report and a schedule take, that a report type needs no layout to start with, and 201 for a new report type, report and schedule.
- Document control says in its schema what it takes: submitting, approving, revising, retiring and confirming a controlled document. A value of the wrong kind is refused with a message that names it, such as `major must be true or false`, before anything is decided. What a version number, a day and a reason must be to be taken, Stellwerk goes on saying in its own words.
- The number of a version is text. A number, `true` or an object in its place was published as the version "2", "true" or "[object Object]", and a number loses what makes a version number: 1.10 arrives as 1.1.
- `major` of an approval and `fromSource` of a revision take `true` or `false`. `"no"`, `"false"` and 0 made a major version, which asks everybody to acknowledge the document again, and `"true"` started a revision with the next number instead of the one of d.3.
- The note of a submission, the change note and the reason of an approval, and the note of a confirmation are text. A number or a list in their place was left out of the sealed decision without a word. The same for the day a version is in force from and the day of the next review: a number there counted as today, or as in a year.
- A day the calendar does not have is refused under the name it was sent with: `effectiveFrom must be a date (YYYY-MM-DD)`. Before, the answer was "Validation failed" for `approved_on` or `review_date`, fields of the record the request does not name, and for month 13 that the day cannot be in the future.
- Submitting, approving, revising, retiring and confirming refuse a body that is a list or text. Before, it was read as an empty one: the document was submitted, approved with the number of its draft, or confirmed for a year.
- Retiring a document without a reason answers `reason is required`, and with a number as reason `reason must be text`. A reason of fewer than five characters is refused in the words it had.
- The API reference describes for document control what each property is, what leaving it out means, the parameters of every route and what approving answers with.
- Continuity, data protection, exceptions and obligations say in their schema what they take: the exercise of a continuity plan, the sign-off of a DPIA, the decision on an exception and the reads next to them. A value of the wrong kind is refused with a message that names it, such as `reason must be text`, before anything is recorded. What an exercise, a sign-off and a decision need, Stellwerk goes on saying in its own words.
- The reason of a sign-off and of a decision is text. A number or a list in its place was left out without a word: the DPIA was signed off and the exception approved, sealed without the reason. A body that is a list or text signed a DPIA off: it was read as an empty one.
- An exercise with 0 or `false` as its title is refused. Before, it was recorded under the name of its plan. A title or an owner of the wrong kind is named as such, where the answer was `title is required` or `owner_id: unknown user`.
- The decision on an exception answers `outcome is required` or `outcome must be one of approved, rejected`, and says so before it says that the caller may not decide or that the exception is decided already. The status of an exercise answers `status must be one of planned, held`. Both said the same in other words.
- The API reference describes what an exercise, a sign-off and a decision take and what leaving a part out means, says for each of these routes what its id is the id of, and 201 for a new exercise and a renewed exception.
- Vulnerability management says in its schema what it takes: the hosts of a vulnerability, the import of findings, an asset for a host that has none, and the CVE search. A value of the wrong kind is refused with a message that names it, such as `host must be text`. Before, it was turned into text and kept: a host named "[object object]", an asset with the address "true". What a host, a list of findings and a search need, Stellwerk goes on saying in its own words.
- An import of findings whose `source` is not one of `pentest`, `manual`, `supplier` and `cert` is refused. Before, it was recorded as a penetration test, whatever it said. The same holds for the `type` of an asset made for a host, which became hardware. `dryRun` is `true` or `false`: text such as `"false"` was read as a preview, without a word.
- The day a host was first seen is a day the calendar has. `2026-02-30` was kept as it stood, and text that is no day was replaced by today, both without a word. A date and time still counts as its day.
- Marking a host answers `state is required` or `state must be one of fixed, open`, and says so before it says that the caller may not or that there is no such host. The CVE search answers `q is required` when nothing is searched for. Both said the same in other words.
- The API reference describes what a host, an import and an asset for a host take and what leaving a part out means, says for each of these routes what its id is the id of, 201 for a new host and a new asset, and 204 for a removed host.
- The connections to other systems say in their schema what they take: the references of a record to d.3, TOPdesk and Tenable, the searches there and for people, the AI assistant, and the tests of the connections. A value of the wrong kind is refused with a message that names it, such as `url must be text`. Before, it was passed over without a word: the reference was kept without the address it was given, the assistant was asked without the instruction. What a source holds, what a reference needs and what the assistant can work on, Stellwerk goes on saying in its own words.
- Marking the d.3 document a policy is kept in takes `"source"` or `null`, and one of them must be there. A call without `role`, or with a body that is a list or text, took the mark away, and with it the comparison of the policy with its file in the gap checks. It now answers `role is required`.
- The details kept with a reference (`meta`) are an object of short texts. A list in their place was kept by its positions, as `{"0": "a"}`, and a number or text was passed over. The unsaved values of a form that go to the AI assistant as context (`draft`) are an object with a title, a status and the fields: a number or a list as the title was written into what the model reads.
- A search in another system answers `kind is required` when it does not say what to search for. The test of a connection answers `source must be one of d3, topdesk, m365, tenable`, where it answered `Unknown integration`. Both, like every refusal named here, come before the answer that the caller may not or that there is no such record.
- The API reference describes what a reference, a mark, a text for the assistant and a search take and what leaving a part out means, says that the words of a search may be left out, and names the parameters of every one of these routes.
- Trying an address against the access rules says in its schema what it takes. Rules of the wrong kind (a number, text, a list, `true`) were read as no rules at all, and the answer said that the address is allowed everywhere: they are refused now, with `access must be an object`. A proxy that is not text was read as "connected directly", so the answer was about another way in than the one asked for: it is refused with `via must be text`.
- In that call `"access": null` now says the same as leaving `access` out: the saved rules are tried. It was read as rules that say nothing, which allow everything.
- A call without an address answers `ip is required`, and an address that is not text `ip must be text`, where both answered `Enter an IP address`. An empty address, one that is none and a range are answered in the same words as before. Both refusals, like every refusal named here, come before the look at the permission: somebody who may not change the settings gets 400 for such a call, where they got 403.
- The API reference says for trying an address what the address and the proxy are, that the proxy may be `null`, and what leaving the rules out means. The rules are still shown in the shape the settings hold them in.
- The routes next to the records say in their schema what they take: the controls the threats of a risk suggest, the import from CSV, the change of several records at once, the decisions of a management review, the acceptance of a risk and the reporting deadlines of an incident. A value of the wrong kind is refused with a message that names it, such as `set.status must be text` or `mapping.Title must be text`, before anything is looked up or changed.
- Noting that an incident was reported takes `done` as `true`, `false` or `null`. Everything but `false` noted the report as made: `"false"` as text, `0` and `"no"` too, and so did a body that was nothing but a number. All of them are refused now.
- A change of several records takes `delete` as `true`, `false` or `null`. `"true"` as text was not read as true: the records were not deleted, they got the change that stood next to it. It is refused now. A status, an owner, groups or fields of the wrong kind in `set` are refused as a whole with 400, where the answer was 200 and named the refusal once per record. A status or a user that does not exist is still answered per record.
- The acceptance of a risk refuses a last day that no calendar has, such as `2030-13-45`. It was kept as it stood.
- The import takes `dryRun` and `skipErrors` as `true`, `false` or `null`, and a `mapping` whose values are text or `null`. Other values were passed over without a word: `"false"` for `dryRun` only tried the import, and a mapping that was a list or text counted as none. They are refused now.
- A decision of a management review refuses a description or a due date of the wrong kind. It was recorded without them.
- Some refusals of these routes have other words. A missing part answers `csv is required`, `ids is required`, `controls is required` or `reason is required`, and one of the wrong kind `csv must be text`, `ids must be a list`, `title must be text` and their like. An empty file, an empty list and a reason that is too short keep their words. All of these, like every refusal named here, come before the look at the record and at the permission: 400 where it was 404 or 403.
- The API reference describes for these routes what each property is and what leaving it out means, names their path parameters, says 201 for a new decision and a new acceptance, and shows what a change of several records answers. It no longer says that the moment of a report needs a time: a day alone was always taken.
- Building and sending forms say in their schema what they take: a new form, a change to one, deleting one, sending one and the list of the copies that were sent. A value of the wrong kind is refused with a message that names it, such as `fields[0].required must be true or false` or `recipientName must be text`, before anything is looked up or changed.
- Sending a form no longer fails with 500 when `recordId`, `recipientName`, `recipientEmail` or `message` is a number, a list or an object. The answer is 400 and names the property.
- Sending a form takes `notify` as `true`, `false` or `null`. Everything but `false` mailed the link: `"false"` as text, `0` and `"no"` too. They are refused now, and nothing is sent.
- The day the answers to a form are due is refused if no calendar has it, such as `2030-13-45`. It was kept as it stood.
- The flags of a form are `true` or `false`: whether the recipient signs (`require_signature`), whether the form is active (`active`), and whether a question must be answered (`required`). `"false"` as text left the signature on and the form active, `"true"` as text left a question optional, and `0`, empty text or `null` switched a flag of an existing form off. All of them are refused now. For a new form, `null` for the signature still says the same as leaving it out.
- A question of a form refuses a key, a hint or choices of the wrong kind. They were passed over: a choice that was a number was left out of the list without a word.
- Deleting a form takes `withRequests` as `true` or `false`. `TRUE`, `1` and `yes` archived the form where the caller asked for more. They are refused now, and the form stays as it is.
- A change to a form whose body is a list, text or a number is refused. It answered 200 and changed nothing.
- Some refusals of these routes have other words: `fields[0] must be an object` for a question that is none, `fields[0].label must be text`, `fields[0].type is required`, `fields[0].options must be a list`, `dueDate must be text`, and `name must be text` or `formId must be text` for `null`. What a form says in its own words stays: `fields[0] needs at least one option`, `A form can have at most 200 fields`, `This form is archived`, `recipientEmail must be an email address`. All of these come before the look at the form and at the permission: 400 where it was 404 or 403.
- The API reference describes the questions of a form, what every part of sending one means, and what deleting a form answers. Every operation in it is now written from the schema of its route, which is what the server checks a request against: none is described by hand any more.
- The report builder, the PowerPoint export and the public form read what the server answers with as described types, no longer as anything: the data of every block of a report, a form as it was sent, and a search hit are described once in `server/src/shared.ts`, and the server answers with those types. A change to one of them is now a type error where a page draws it. Nothing changes on screen or in an exported file.
- A report chart of incidents over time by the date of the incident counts an incident without that date in the month it was recorded. Before, no month counted it.
- A figure in a report that shows a number field has the unit and the decimals set on that field. Before, it showed the number without a unit and rounded to a whole number.
- Mail through Microsoft Graph asks for a new token after 50 minutes when the sign-in does not say how long its token lasts. Before, that token was kept until the server restarted. A sign-in that gives no token is reported as that, and nothing is sent to Graph.
- A workflow run from before version 0.9.3 that still waits for an approval goes on with the steps its workflow had when the run started. Before, it went on with the workflow as it is now, so after a change another step could run than the one that was approved. Where the steps are not known any more, the run fails and its log says why.
- The preview of a KPI that reads a list of plain texts from an API shows the texts and offers no fields for them. Before, it offered fields named 0, 1, 2 and showed each text letter by letter.
- A form whose stored copy cannot be read says so to the person who opens, fills in or sends it, and changing an own register whose stored definition cannot be read says so too. Before, both ended in a server error.
- A search in Tenable no longer fails when Tenable sends an empty row in a list, and the AI chat no longer fails when a provider sends an empty tool call. Such entries are left out.
- Access rules with a value that cannot be read are refused, when they are saved and when an address is tried against them. An action other than `allow` or `deny`, such as `Deny`, `DENY` or `block`, was stored as `allow`, for a rule and for the requests no rule matches, and saving answered 200: a script that wrote `"action": "DENY"` saved a rule that allows. Anything but `true` or `false` for the `enabled` of a rule, such as `"no"` or `0`, was stored as switched on. The message names the rule and the value: `The rule "R" has an unknown action: "DENY" (allow or deny)`. An action or `enabled` that is left out or `null` is read as before: the rule allows and is switched on.
- Switching the access rules on or off with anything but `true` or `false`, such as `"true"` or `1`, is refused when the settings are saved, and so is a `defaultAction` that is no text. Before, such a value was passed over and saving answered 200: the rules stayed off, or went on allowing what no rule matches, and nothing said so.
- A rule that says through which proxies, from which networks or for which areas it holds (`via`, `from`, `areas`) with a number, `true` or an object is refused. Before, it was stored as a rule for every way in, every address or every area. A list is read as before, and so is text with commas or spaces.
- The proxies, networks or rules of the access rules sent as anything but a list, such as one rule without the brackets around it, a number or `true`, are refused: `The access rules need a list for rules, not 5`. Before, saving passed such a value over and answered 200, so the rule was not saved and nothing said so, and trying an address read it as an empty list. Text in their place is refused when saving, as it was when trying. A list that is left out or `null` stays as it is, as before.
- The API reference says that the access rules are the exception to what the settings do with a value of another kind, which is not to take it.
- The administration reads what the server answers with as described types, no longer as anything: users, groups and roles, the settings, the outbox, SCIM tokens, trusted certificates, the audit log, and the import of findings and the vulnerabilities of an asset. What the settings hold and the access rules are described once in `server/src/shared.ts`, for the server and for the pages that edit them, and the settings page writes a setting by a path that is checked: a place that does not exist, or a value that does not fit it, is a type error. Nothing changes on screen or in what is saved.
- The dashboard and the workflow editor read what the server answers with as described types, no longer as anything. What a workflow is made of (the trigger, the conditions and the eight kinds of step) and the figures of the dashboard are described once in `server/src/shared.ts`, for the server and for the pages. `no-explicit-any` is now an error for three more files of the web app; 19 files are left on the list of those still to do. A workflow whose stored definition cannot be read is shown as one that starts by hand and has no steps, so that the list and the editor open and it can be set up again or deleted. Before, the server answered with an empty definition and both pages failed on it.
- The reports and the report type editor read what the server answers with as described types, no longer as anything. The two lists (reports, report types) and what an author fills into a report are described once in `server/src/shared.ts`, for the server and for the pages. A figure's direction may be "neither" in the types too, as the editor has always offered it. `no-explicit-any` is now an error for two more files of the web app; 17 files are left.
- The page of a record, its form and the lists of the registers read what the server answers with as described types, no longer as anything: a record's links, comments, files and references, its history, the forms sent about it, saved views, and the evidence and requirements of a control. They are described once in `server/src/shared.ts`, for the server and for the pages. A field of a record is read as the kind of the field has it, and a form control hands back text, a number, yes or no, or nothing. `no-explicit-any` is now an error for eight more files of the web app; 9 files are left.
- A dialog lies over the whole page wherever it is opened. Two did not: choosing the records of a draft report on a wide window, where the pages of the report covered half of the dialog and its buttons, and mapping a control to a requirement that does not apply, where the dialog was see-through and lay under the sidebar and the top bar.
- The last pages read what the server answers with as described types: forms and the copies that were sent, campaigns, the assistant, the documentation, KPIs, frameworks and the personal tokens. A call to the API without a type now hands back `unknown` instead of `any`, and so do the fields of a record and what a refusal says besides its message, so the type check stops a page that reads a field nobody described. The web app is free of `any`, and the linter refuses a new one in every file of `web/src`. Nothing changes on screen.
- A call of an MCP tool with an argument of the wrong kind (a number as the search text, a list as the message of a form) says what is wrong, such as "message must be text". It used to end in "Something went wrong on the server". The server is now free of `any` as well, and the linter refuses a new one everywhere except in tests.
- A screen reader says the title of a dialog when it opens, such as "Choose records, dialog". Before, every dialog of the application was announced only as "dialog", the questions before deleting or discarding included. The dialog of a user, a group or a role keeps a title while the name in it is empty.
- There is one answer to which day it is: the one on the clock of the server (`TZ`). Reminders, backups and report schedules already went by it, while due dates, reviews, checks and the web app counted days in UTC, so for an hour or two after midnight Swiss time something could be overdue in the mail and not on the page, and a date of today was refused as lying in the future. Reports count a record made just after midnight to the new day. Without `TZ` the server runs in UTC as before; set it to your time zone, for example `Europe/Zurich`.
- An import from CSV finds the separator also when a heading stands on two lines, as spreadsheets write it, or holds a comma. Before, a file separated by semicolons could be read as one with commas, and none of its columns was recognised. A heading of two lines is recognised for the findings of a scanner as well.
- The numbers on the orange and red cells of a heat map, and the small grey text in reports (footers, notes, axes), are easier to read: dark numbers on orange, a slightly darker red, and a darker grey. They now have the contrast that WCAG asks for (4.5 to 1). Reports that are published already show the new grey too, on screen, on paper and in PowerPoint; their content is unchanged.
- Updated to Node.js 26, the current version with long-term support, in the image and in the checks, and to new major versions of the libraries that send mail (nodemailer 11) and make certificates (@peculiar/x509 3). Mails, certificates and signing requests come out as before. A sender address that stands in quotes as a whole is refused by the new version; the settings do not allow one, only a value set through the API could be affected.
- The image no longer holds npm and yarn. Stellwerk never used them, and they brought old libraries with known vulnerabilities along.

## 0.37.2 - 2026-12-26

- A person picked in a form field is no longer removed again in Safari.

## 0.37.1 - 2026-12-26

- Memberships that come from the identity provider are ticked and locked in the user and group editors.

## 0.37.0 - 2026-12-26

- The AI chat is a permission of its own.
- Access reviews are apart from training campaigns, each with its own pages.
- An account without a role sees no Gaps entry, and the dashboard says that a role is missing.
- German terms were revised.

## 0.36.2 - 2026-12-24

- Fixes for the findings of a review of the whole repository.

## 0.36.1 - 2026-12-22

- A closed navigation section stays closed, and entries are indented under their section.

## 0.36.0 - 2026-12-22

- Review cycle for assets, with reviewers from the users, from Microsoft 365 or entered by hand, and reminders by mail.

## 0.35.0 - 2026-12-21

- The navigation is grouped by area of the ISMS, with pinned entries and a command palette (`Ctrl+K`).

## 0.34.0 - 2026-12-21

- A d.3 document as the evidence of a control test or as the source of a policy.
- Exceptions to policies and controls, with an approver and an end date.
- Context and scope: issues, interested parties and obligations.
- Document control: draft, review, approval and published versions that cannot change.
- A risk method with own scales, a threat catalogue, and protection needs that flow from processes to assets.
- Data protection: the register of processing activities and DPIAs.
- Business continuity: plans, exercises and proven recovery times.
- Campaigns for training and for access reviews.
- Vulnerability management, with CVE data from the NVD, CISA KEV and EPSS, and links to Tenable.

## 0.26.3 - 2026-12-21

- Fixes for review findings: access rules, sign-in, restricted records and background jobs.

## 0.26.2 - 2026-12-19

- Ask the ISMS: a better chat, and tools for models that take them only on the Responses API.

## 0.26.1 - 2026-12-19

- Past reports and recurring tasks: three findings of a review fixed.

## 0.26.0 - 2026-12-19

- Frameworks: compare editions and take ratings over.

## 0.25.0 - 2026-12-19

- Management review: decisions become tasks and are carried into the next review.

## 0.24.0 - 2026-12-19

- Suppliers: reassessment cycle.

## 0.23.0 - 2026-12-19

- Evidence reuse: what each piece of evidence proves.

## 0.22.0 - 2026-12-19

- Risks: the score over time.

## 0.21.0 - 2026-12-19

- New registers: objectives, impact analyses, corrective actions and the audit programme.

## 0.20.0 - 2026-12-19

- Audit evidence package: a framework with its controls, evidence and files as one ZIP.

## 0.19.0 - 2026-12-19

- Scheduled reports: a draft appears when a period has ended.

## 0.18.0 - 2026-12-19

- Deputies and absence: somebody decides while a person is away.

## 0.17.0 - 2026-12-19

- Workflows: versions to compare and restore, and failed runs can be retried.

## 0.16.0 - 2026-12-19

- Records: compare an earlier version with today and restore single fields.

## 0.15.0 - 2026-12-19

- Notification centre: a bell for what lands on your desk.

## 0.14.0 - 2026-12-19

- Recurring tasks: a finished task is followed by the next one.

## 0.13.0 - 2026-12-19

- Records: two people editing the same record no longer overwrite each other.

## 0.12.0 - 2026-12-19

- Recycle bin: deleted records can be put back.

## 0.11.1 - 2026-12-19

- Shared answer types between server and web app, visible limits, first tests of the web app.

## 0.11.0 - 2026-12-19

- Dashboard, My work, lists and dialogs reworked for daily use.

## 0.10.0 - 2026-12-19

- Reports: the figures of a past period are those of that time.

## 0.9.3 - 2026-12-19

- Workflows: a run keeps the definition it started with.

## 0.9.2 - 2026-12-19

- Reports: only what was saved is published and exported.

## 0.9.1 - 2026-12-19

- Reminder links, the destination after sign-in, My work, retest dates and load errors.

## 0.9.0 - 2026-12-19

- Import from CSV, reminders, risk acceptance, reporting deadlines and the second factor.

## 0.8.0 - 2026-12-19

- Access rules, the complete Swagger reference and this documentation.

## 0.7.0 - 2026-12-18

- Mails on assignment, deleting forms, and HTTP requests in KPIs and workflows.

## 0.6.0 - 2026-12-18

- Sign-in that asks for the email first, the emergency administrator, backups with restore, and changes by the AI assistant.

## 0.5.0 - 2026-12-18

- HTTPS only, trusted certificates, an own product name and a logo for dark backgrounds.

## 0.4.0 - 2026-12-18

- Reports with a report type editor, and branding.

## 0.3.0 - 2026-12-18

- Evidence, frameworks, acknowledgements, KPIs, the gap check and own registers.

## 0.2.1 - 2026-12-18

- Microsoft Foundry (Azure) as an AI provider.

## 0.2.0 - 2026-12-18

- The AI text assistant, and references to d.3 and TOPdesk.

## 0.1.0 - 2026-12-17

- First version.
