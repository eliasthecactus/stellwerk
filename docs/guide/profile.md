# Profile

Your profile holds your personal settings: name, language, mail on assignment, password and API tokens. Open it by clicking your name in the header. The page shows your email address under the title.

## Name and language

In the card *Profile*:

| Field | Meaning |
| --- | --- |
| *Name* | Your name as others see it, for example as owner of a record or in the history |
| *Language* | *Default*, *English* or *Deutsch*. *Default* uses the language set for the installation. |

Click *Save* to store the changes.

Your email address cannot be changed here. An administrator manages it under [Users, groups and roles](../admin/users-groups-roles.md).

## Deputy and absence

In the card *Deputy and absence* you name a deputy and the days you are away.

| Field | Meaning |
| --- | --- |
| *Deputy* | The person who acts in your place while you are away |
| *Away from* | The first day of your absence |
| *Away until* | The last day. Empty means until you remove the absence. |

On those days your deputy:

- sees the approvals addressed to you in *My work*, marked *As deputy of* with your name, and can decide them. The decision is logged under the deputy's name.
- is asked together with you when a new approval is addressed to you
- gets the reminders about dates of your records, with a note that they are yours

Nothing is reassigned. Your records and approvals stay yours, you can still decide yourself, and when the absence ends everything is as before. Approvals addressed to a group are not affected. The weekly summary still goes to you.

*I am back* ends the absence at once. An administrator can set deputy and absence for somebody else under [Users, groups and roles](../admin/users-groups-roles.md), for example when somebody is away unexpectedly.

## Mail on assignment

The switch *Mail me when something is assigned to me* controls whether you get a mail when you become the owner of a record: a task, a risk, a finding or any other record. It makes no difference whether the assignment was made by hand, by a workflow, by a control test or through the API. You get no mail for what you assign to yourself.

Switch it off and click *Save* if you prefer to check *My work* instead.

> [!NOTE]
> This switch covers assignment mails only. Approval requests and requests to acknowledge a policy are sent regardless.

## Mail about what is due

The switch *Mail me about what is due* covers two kinds of mail:

- A **reminder** when a date of a record you own comes close or has passed: due date, review date, *Valid until* of evidence, end of a contract, and the reporting deadlines of an incident. You get one mail when the date comes close and one when it has passed, not one every day.
- A **weekly summary** of what is overdue, what is due in the next seven days, and which approvals and policy acknowledgements wait for you. In a week with nothing on your desk, no mail is sent.

An administrator decides under *Settings → Mail* whether these mails are sent at all, how many days ahead the reminder comes and on which weekday the summary goes out.

## Password

In the card *Change password*:

1. Enter your *Current password*. The field is shown only if your account has a password.
2. Enter the *New password*. It needs at least 10 characters.
3. Click *Change password*.

Changing the password signs you out everywhere else. The browser you are using stays signed in.

If you sign in through your organisation's single sign-on, you may not need a password in Stellwerk at all. See [Single sign-on](../admin/single-sign-on.md).

## Second factor

A second factor protects the sign-in with your password: after the password, Stellwerk asks for a code from an authenticator app. Any app for time-based codes (TOTP) works. The card is shown if your account has a password.

1. Enter your *Current password* in the card *Second factor* and click *Set up*.
2. Scan the QR code with the app, or type the key in.
3. Enter the 6-digit code the app shows and click *Switch on*.
4. Store the ten recovery codes somewhere safe, not on the phone. They are shown once.

Each recovery code signs you in once in place of a code from the app. The card shows how many are left. To get new ones, remove the second factor and set it up again.

*Remove second factor* asks for your password and a current code.

> [!NOTE]
> If you sign in through single sign-on, your identity provider asks for the second factor and this setting plays no part. If you lose the phone and the recovery codes, an administrator can remove the second factor under *Users*.

## API tokens

A personal API token lets a script or an AI assistant act in your name through the REST API or MCP. It has exactly your permissions.

### Creating a token

1. In the card *API tokens*, enter a *Name* that says what the token is for, for example "Reporting script".
2. Click *Create token*.
3. Copy the token from the dialog. It starts with `swk_`.

> [!WARNING]
> The token is shown only once. Copy it straight away and store it like a password. If you lose it, revoke it and create a new one.

### Using a token

Send the token as a bearer token:

```bash
curl -H "Authorization: Bearer swk_..." \
  "https://stellwerk.example.com/api/records/risks?open=true"
```

Details are in [API](../developers/api.md) and [MCP](../developers/mcp.md). The page *API & MCP* in the menu behind your name shows the addresses of your installation and has the same token card.

### Revoking a token

The list shows each token with its name, the first characters and when it was last used (*Never* if it has not been used). Click the delete button next to a token to revoke it. It stops working immediately.

Good practice:

- Create one token per script or assistant, so you can revoke one without breaking the others.
- Revoke tokens you no longer use. The last-used date helps to find them.
- Every change made with a token is recorded in the audit log.

Tokens can only be created in the browser, not through the API.
