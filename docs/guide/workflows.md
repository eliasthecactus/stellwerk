# Workflows

A workflow carries out steps by itself when something happens: a record is created, a status changes, a form comes back, a date approaches. Use workflows to create follow-up tasks, send mails, ask for approvals, send forms and exchange data with other systems.

Seeing workflows and their runs needs the permission to read workflows. Creating, changing and starting them needs the permission to manage them. See [Permissions](../admin/permissions.md).

![Workflow](../workflow.jpg)

## Structure

A workflow has four parts:

| Part | Card in the editor | Content |
| --- | --- | --- |
| Trigger | *When* | What starts the workflow, and for which register |
| Conditions | *Only if* | Optional checks. The workflow runs only if all of them hold. |
| Steps | Steps | 1 to 30 steps, carried out in order |
| Settings | Settings | *Name*, *Description* and the switch *Enabled* |

Only enabled workflows start by themselves.

## Triggers

Choose the *Trigger* and the *Module* (the register) in the card *When*.

| Trigger | Starts when | Options |
| --- | --- | --- |
| *A record is created* | A record is created in the register | |
| *A record is changed* | A record of the register is changed | |
| *The status changes* | The status of a record changes | *To status*: a particular status, or *Any* |
| *A form is submitted* | A recipient submits a form | *Form*: a particular form, or *Any form* |
| *A date is reached* | A date field of a record is reached or approaching | *Date field*, and *Days before* from 0 to 365 |
| *Started by hand* | Somebody clicks *Run now* | *Module* may be *Any* |

Notes:

- *A date is reached* starts once per record and date value. If the date is changed, the workflow can start again for the new date. Closed records are skipped. Dates are checked in the background every few minutes.
- Deleting a record and adding or removing links do not start workflows.
- Changes made by a workflow can start other workflows, up to three levels deep. This prevents endless loops.

## Conditions

Under *Only if*, click *Add condition* and choose a field, an operator and a value. All conditions must hold.

| Operator | Meaning |
| --- | --- |
| `=`, `≠` | Equal, not equal |
| `>`, `≥`, `<`, `≤` | Comparison of numbers or dates |
| contains | The value contains the text |
| is empty, is not empty | Whether the field has a value |

Fields are *Status*, *Title* and the fields of the register. For the trigger *A form is submitted* you can also test an answer by typing `answers.` followed by the key of the question.

## Steps

Add steps with *Add step*, reorder them with the arrows and remove them with the delete button. Text settings accept placeholders (see below).

### Create a task

Creates a task and links it to the record.

| Option | Meaning |
| --- | --- |
| *Title*, *Description* | Text of the task |
| *Assignee* | *Record owner*, *Record creator*, or a particular user |
| *Due in days* | Due date, counted from the day the step runs |
| *Priority* | low, medium, high or critical |

### Send a mail

| Option | Meaning |
| --- | --- |
| *To* | *Record owner*, *Record creator*, *Supplier contact*, a user, a group, or an address you type under *Email* |
| *Subject*, *Body* | Text of the mail |

Mail must be set up, see [Mail](../admin/mail.md).

### Set a field

Changes the record. *Field* is one of the register's fields, *Status* or *Owner*. *Value* is the new value.

### Ask for approval

Pauses the workflow until somebody decides. See "Approvals" below.

| Option | Meaning |
| --- | --- |
| *Title*, *Description* | What is to be approved |
| *Approver* | Record owner, record creator, a user or a group |
| *On rejection set status* | Optional: the status the record gets when the request is rejected |

### Send a form

Sends a form to the contact of the supplier record. Options: *Form*, *Due in days* and *Message*. See [Forms](./forms.md).

### Add a comment

Adds a comment with the text in *Body* to the record.

### Call an API (HTTP request)

Sends a request to another system and can store parts of the answer in the record. See "HTTP request steps" below.

### Call a webhook

Sends a POST request to a URL. The body is JSON with the event, the record, the form answers and the link to the record. The request times out after 10 seconds, and an answer with an error status makes the step fail. Use this step for simple notifications. For anything that needs a method, headers, sign-in or the answer, use *Call an API (HTTP request)*.

## Placeholders

Placeholders are replaced when the step runs.

| Placeholder | Value |
| --- | --- |
| `{{record.ref}}` | Reference, for example `RSK-0007` |
| `{{record.title}}` | Title |
| `{{record.status}}` | Status |
| `{{record.data.<field>}}` | A field of the record, by its key |
| `{{answers.<question>}}` | An answer of the submitted form, by the key of the question |
| `{{form.recipient}}` | Recipient of the submitted form |
| `{{url}}` | Link to the record in Stellwerk |
| `{{today}}` | Today's date |

Example for the body of a mail:

```text
The risk {{record.ref}} "{{record.title}}" is now {{record.status}}.
Please review it: {{url}}
```

## Approvals

When a run reaches *Ask for approval*:

1. The run waits. Its status is *waiting*.
2. The approver gets a mail. The request appears under *My work* in the card *Approvals*. If the approver is a group, any member can decide.
3. The approver clicks *Approve* or *Reject* and may add a comment.
4. The decision is added as a comment to the record.

| Decision | Effect |
| --- | --- |
| *Approve* | The run continues with the next step |
| *Reject* | The run ends with the status *rejected*. If *On rejection set status* is set, the record gets that status. |

People who may manage workflows can decide on any approval.

> [!NOTE]
> If the approver is the record owner and the record has no owner, the step fails. Make sure records have an owner before the workflow reaches the approval.

## HTTP request steps

The step *Call an API (HTTP request)* uses the request editor:

| Field | Meaning |
| --- | --- |
| *Connection* | A stored connection that holds the base address and the sign-in, or *None (public address)*. Connections are set up by an administrator, see [HTTP connections](../admin/http-connections.md). |
| *Method* | GET, POST, PUT, PATCH or DELETE |
| *Path* | The path below the address of the connection, or a full URL without connection |
| *Headers* | Extra headers, added with *Add header* |
| *Request body* | *JSON*, *Form fields*, *Text* or *No body* |

> [!WARNING]
> Do not put API keys or passwords into headers or the body. They belong in a connection, so they do not appear in the workflow.

### Placeholders in requests

Placeholders work in the path, the headers and the body. A value is escaped for where it stands: encoded in the address, and as text inside quotes in JSON. Two forms change this:

| Form | Inserts |
| --- | --- |
| `{{json record.data.score}}` | The value as JSON, with quotes for text. Use it for numbers, lists and true/false. |
| `{{raw record.title}}` | The value unchanged |

```json
{
  "summary": "{{record.title}}",
  "severity": {{json record.data.severity}},
  "link": "{{url}}"
}
```

A JSON body must be valid JSON after the placeholders are filled in, otherwise the step fails.

### Testing

*Send test request* sends the request once. In a workflow, *Test with the record* takes the reference of a record to fill the placeholders.

> [!WARNING]
> A test really sends the request, including changes on the other side.

### Saving values from the answer

Under *Save from the answer into the record*, click *Add a value* and enter where the value is in the answer (a path such as `ticket.number`) and the field of the record it goes into. Up to ten values per step. A value that is a list or an object is stored as JSON text.

### Errors

The switch *Stop the workflow when the answer is an error (status 400 or higher)* decides what happens on an error status. Switched on, the step fails and the run stops. Switched off, the run continues, and nothing is saved from the answer.

### Limits

| Limit | Value |
| --- | --- |
| Time per request | 20 seconds |
| Size of the answer | 10 MB |
| Redirects | Not followed |
| Headers | At most 30. `Host`, `Content-Length`, `Connection`, `Transfer-Encoding` and `Cookie` cannot be set. |
| Addresses | Link-local and cloud metadata addresses are refused, and so are ports of other protocols, such as 25 for mail |

## Running and following workflows

Enabled workflows start by themselves. To start one by hand, open it and use the card *Run now*. You can enter the reference of a record the run should work on, for example `RSK-0001`.

The card *Runs* lists the last 100 runs of the workflow with the record, the status and a log line per step.

| Status | Meaning |
| --- | --- |
| running | The run is in progress |
| waiting | The run waits for an approval |
| completed | All steps were carried out |
| failed | A step failed. The run stopped at that step, and the log shows the error. |
| rejected | An approval was rejected |

When a run fails, read the log line of the failed step.

- If the cause is outside the workflow (the record has no owner, the mail server or an endpoint did not answer), correct that and choose *Try again from the failed step* on the run. The steps before it are not repeated, and the run keeps the version of the workflow and the data it started with.
- If the workflow itself is wrong, correct and save it, and start it again with *Run now*. Trying a run again does not pick up the corrected workflow.
- If the log says that the steps of the run are not known any more, the run is from before version 0.9.3 and its workflow was changed before versions were kept. It cannot go on. Start the workflow again with *Run now*.

### Versions

Every save that changes the name, the description, the trigger, the conditions or the steps is kept as a version, with who saved it and when. The card *Versions* lists them. Each run shows the version it follows.

*Compare* shows an earlier version against the current one, line by line. *Restore this version* makes it the current one again: it is saved as a new version, so nothing in between is lost, and it is checked like any other save. Runs that are under way keep the version they started with. Switching a workflow on or off is not a version.

## Examples

| Goal | Trigger | Steps |
| --- | --- | --- |
| Follow up on serious incidents | *A record is created* in incidents, only if severity is high | *Create a task* for the record owner, *Send a mail* to a group |
| Approve risk acceptance | *The status changes* to *Accepted* in risks | *Ask for approval* with *On rejection set status* set to *In treatment* |
| Reassess suppliers before the contract ends | *A date is reached* on *Contract end*, 90 days before | *Send a form*, *Create a task* |
| Open a ticket in another system | *A record is created* in findings | *Call an API (HTTP request)* and save the ticket number into a field |
