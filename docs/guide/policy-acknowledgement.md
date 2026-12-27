# Policy acknowledgement

A policy only works when the people it applies to know it. With an acknowledgement campaign you ask employees and external people to read one exact version of a policy and to confirm it. Stellwerk records who confirmed what and when, and protects each confirmation with a seal.

## Versions

A campaign always refers to one published version of a policy: the version in force when the campaign starts. Versions are published by approval, see [Document control](document-control.md). The card *Document control* on the policy lists them; click one to read the text as it was approved.

If the policy is revised and approved again later, earlier confirmations still refer to the text people actually read. A *major* version asks for confirmation again: after approving it, Stellwerk offers to send the new version to the people of the last campaign, with the change note as message. A *minor* version (spelling, layout) needs no new confirmation; the gap check accepts the confirmations of the last major version.

### Source document in d.3

Many organisations keep the binding file of a policy in d.3. Reference that document on the policy (card *References*), then click the book icon next to it: *Use as source document*. A policy has one source document; marking another one moves the mark.

The card then shows the version and the state of the document in d.3. When d.3 has another version than the policy, the card says so. In a draft, *Take over* sets the version of the draft to the one in d.3. On an approved policy the button is *Start revision from d.3*: it opens a draft with the version number from d.3, while the version in force stays in force until the draft is approved. "3", "v3" and "3.0" count as the same version.

At approval, d.3 is read once more. See [Document control](document-control.md) for what is checked and how a copy of the file can be kept with the version.

The [gap check](./gap-check-and-ai.md) names a policy whose source document has another version, was deleted in d.3, or is still in editing or in review in d.3 while the policy is approved. Stellwerk reads the version from the d.3 property *variant number*, and the state from the document state (*Bearbeitung*, *Prüfung*, *Freigabe*, *Archiv*). Which states count as released is set under *Settings → Risk and incidents → Documents* (see [Document control](./document-control.md#settings)).

## Starting a campaign

You need the permission to manage acknowledgements, and the policy must have a version in force. Until then the card *Acknowledgements* on the policy says *A policy can be sent for acknowledgement once a version is in force.* During a revision, campaigns go out for the version in force, not for the draft.

1. Open the policy and click *Request acknowledgement* in the *Acknowledgements* card.
2. Choose the recipients and the options (see below). The dialog reminds you: *People confirm exactly this version*.
3. Click *Send request*.

### Recipients

| Field | Who is asked |
| --- | --- |
| *Groups* | All members of the chosen groups, also of groups that come from Entra ID through SCIM |
| *Users* | Individual users |
| *External people* | People without an account, one per line with name and email address |

```text
Mara Keller, mara@supplier.example
```

Every address is asked only once, even if it is reached through several groups. An external address that belongs to a user is treated as that user. A campaign takes up to 2,000 external people. Inactive users are skipped.

### Options

| Option | Meaning |
| --- | --- |
| *Due date* | When the confirmation is expected. Suggested: 21 days from today. |
| *Remind every* | *Never*, or every 3, 7 or 14 days. Suggested: 7 days. |
| *Message in the email* | Your own text in the request mail |
| *Also ask people who join these groups later* | New members of the chosen groups are added to the running campaign automatically. Switched on by default. |

## What recipients see

Each recipient gets a mail in their language with the button *Read and acknowledge*. It leads to a personal link of the form `https://<your address>/a/<token>`. The link belongs to one recipient and one campaign.

On the page, the recipient reads the policy and then:

1. ticks *I have read and understood this document and will follow it.*,
2. enters *Your full name* (only when coming through the personal link),
3. clicks *Confirm*.

Afterwards the page shows the *Seal* of the confirmation and a *Print* button.

Users who are signed in do not need the mail. Open policies appear on the dashboard and under *My work* in the card *Policies to confirm*. *Read and confirm* opens the text, and the confirmation needs no typed name.

> [!NOTE]
> Anyone who has the personal link can confirm in the name of the recipient. Recipients should not forward the mail.

## Following a campaign

*Acknowledgements* in the sidebar lists all campaigns with their progress and a badge:

| Badge | Meaning |
| --- | --- |
| *Running* | Open, not yet due |
| *Overdue* | Open and past the due date |
| *Complete* | Everyone has confirmed |
| *Closed* | Closed by hand |

Open a campaign to see the recipients. Filter them with *All*, *Open* and *Confirmed*.

| Column | Content |
| --- | --- |
| *Name* | Recipient |
| *Status* | *Open* (sent), *Opened* (the link was opened) or *Confirmed* |
| *Sent* | When the request was sent |
| *Confirmed* | When the recipient confirmed |
| *Proof* | How it was confirmed (*Signed in*, or *Personal link, signed as* with the typed name), the IP address, and the state of the seal |

Actions on a campaign:

| Action | Effect |
| --- | --- |
| *Remind all* | Sends a reminder to everyone who has not confirmed |
| *Remind* (per recipient) | Sends a reminder to one person |
| *Add people* | Adds further groups, users or external people |
| Remove (per recipient) | Takes a person out of the campaign. A confirmation that has been given cannot be removed. |
| *CSV* | Downloads the list |
| *Close* | Ends the campaign after the confirmation *Close this request? Open links stop working.* |

Viewing campaigns needs the permission to read or to manage acknowledgements. Starting and changing them needs the permission to manage.

## Reminders

Stellwerk sends reminders by itself at the interval chosen under *Remind every*. Each recipient gets at most six automatic reminders. With *Never*, only the reminders you send by hand go out.

## Seals

Each confirmation is sealed. The seal is a keyed hash over the recipient, the campaign, the email address, the content of the policy version, the time, the name, the method and the IP address. If any of these is changed in the database afterwards, the seal no longer matches.

The *Proof* column shows the result:

- *Seal intact*: the entry is as it was when the person confirmed.
- *Seal broken: this entry was changed afterwards*: the stored entry no longer matches its seal.

## CSV export

*CSV* on a campaign downloads one row per recipient with the columns `name`, `email`, `external`, `status`, `sent_at`, `reminders`, `acknowledged_at`, `method`, `signed_as`, `ip`, `seal` and `seal_valid`. Use it as proof for an audit.

## Related checks

The [gap check](./gap-check-and-ai.md) reports approved policies that were never sent for acknowledgement. The dashboard card *Policy acknowledgements* shows the progress of the running campaigns.
