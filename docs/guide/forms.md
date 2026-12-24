# Forms

Forms collect answers from people outside Stellwerk, typically a security self-assessment from a supplier. You build the questionnaire once, send it as a personal link, and get back answers that are signed on screen and protected by a seal.

Seeing forms and their answers needs the permission to read forms. Building, sending, withdrawing and deleting needs the permission to manage them. See [Permissions](../admin/permissions.md). A form sent for a record, such as a questionnaire for a supplier, belongs to that record: it can only be sent by somebody who may read the record, and only they see the request, its recipient and its answers.

## The Forms page

*Forms* in the sidebar shows:

- one card per form, with the number of questions, how many copies were submitted out of those sent, and the badges *Signature* and *Archived* where they apply,
- the table *Requests* with every sent copy: form, recipient, record, status, sent and due date.

## Building a form

1. Click *New form*.
2. Under *Settings*, enter the *Name*, a *Description* for internal use, and the *Introduction* the recipient reads first.
3. Add the questions with *Add question*.
4. Save.

| Setting | Meaning |
| --- | --- |
| *Requires signature* | The recipient must sign on screen before submitting. Switched on by default. |
| *Active* | Only active forms can be sent |

### Questions

Each question has a label, a type, an optional *Help text* and the switch *Required*. Questions are reordered with the up and down buttons. A form holds up to 200 questions.

| Type | The recipient |
| --- | --- |
| Short text | Types one line |
| Long text | Types several lines |
| Dropdown | Picks one option from a list |
| Single choice | Picks one option |
| Multiple choice | Picks any number of options |
| Yes / No | Answers yes or no |
| Date | Picks a date |
| Number | Enters a number |
| Email | Enters an email address |
| Section heading | Nothing to answer: structures the form |
| Information text | Nothing to answer: explains something |

For *Dropdown*, *Single choice* and *Multiple choice*, enter the choices under *Options (one per line)*.

## Sending a form

1. Click *Send form* on the *Forms* page, or in the *Forms* card of a record.
2. Choose the *Form*.
3. Choose the *Supplier*. The contact of the supplier record fills *Recipient name* and *Recipient email*. Adjust them if needed.
4. Set a *Due date* and write a *Message* if you like.
5. Leave *Send a copy of the link by mail* switched on to mail the link to the recipient.
6. Send. The dialog *Personal link* shows the link with a *Copy* button.

> [!WARNING]
> The personal link is shown only once. Copy it now if you want to pass it on yourself, for example in your own mail.

The link has the form `https://<your address>/f/<token>`. It needs no account, so anyone who has it can answer in the name of the recipient.

Each sent copy keeps the form as it was when it was sent. Changing the questions later does not change copies that are already out.

A sent copy has one of these statuses:

| Status | Meaning |
| --- | --- |
| sent | The link has been created and not opened yet |
| opened | The recipient has opened the link |
| submitted | The answers have been submitted |
| revoked | The request was withdrawn. The link no longer works. |

Forms can also be sent automatically by a workflow, see [Workflows](./workflows.md).

## What the recipient does

The page behind the link shows the introduction, your message, the date under *Please answer by*, and the questions.

1. The recipient answers the questions. *Save draft* stores the answers so far, so the form can be finished later through the same link.
2. If the form requires a signature, the recipient enters the *Full name* in the *Signature* section and draws the signature in the box with the mouse or a finger. *Clear* starts again.
3. *Sign and submit* sends the form (*Submit* for forms without signature).

Afterwards the page shows the answers, the signature and the *Seal*, with a *Print* button for the recipient's own records.

## When a form comes back

On submission, Stellwerk:

- adds a comment to the linked record,
- writes an entry to the audit log,
- starts workflows with the trigger *A form is submitted*,
- counts the supplier as assessed in the [gap check](./gap-check-and-ai.md).

Open the copy from the *Requests* table or from the *Forms* card of the record.

![Signed form](../signed-form.jpg)

| Part | Content |
| --- | --- |
| *Answers* | Every question with its answer |
| *Sent*, *Due date*, *Submitted* | The dates of the request |
| *Signature* | The drawn signature, *Signed by*, *Time* and the IP address |
| Seal check | *The answers match the seal.* or *The stored answers no longer match the seal!* |

Buttons: *Print* for a paper or PDF copy, *Withdraw* for a request that has not been submitted yet, and *Delete*.

## Signature and seal

The seal is a keyed hash over the questions, the answers, the name of the signer, the time and the image of the signature. If anything of this is changed in the database later, Stellwerk shows that the stored answers no longer match the seal.

> [!NOTE]
> The signature on screen is a simple electronic signature. It is not a qualified electronic signature under ZertES or eIDAS. Where the law requires a qualified signature or written form, this is not enough.

## Archiving and deleting

Deleting a form depends on whether it has been sent:

- **Never sent:** the form is deleted after a confirmation.
- **Sent at least once:** the dialog *Delete form* offers two ways.

| Choice | Effect |
| --- | --- |
| *Archive* | The form cannot be sent anymore. All sent copies, answers and signatures stay. Open links keep working until you withdraw them. |
| *Delete everything* | The form and all its copies, answers and signatures are deleted. Open links stop working. The audit log keeps a record of the deletion. |

> [!WARNING]
> *Delete everything* removes signed answers for good. If they are evidence for an audit, print or export them first, or choose *Archive*.

A single copy is removed with *Delete* on its page.
