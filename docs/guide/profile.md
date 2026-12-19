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

## Mail on assignment

The switch *Mail me when something is assigned to me* controls whether you get a mail when you become the owner of a record: a task, a risk, a finding or any other record. It makes no difference whether the assignment was made by hand, by a workflow, by a control test or through the API. You get no mail for what you assign to yourself.

Switch it off and click *Save* if you prefer to check *My work* instead.

> [!NOTE]
> This switch covers assignment mails only. Approval requests and requests to acknowledge a policy are sent regardless.

## Password

In the card *Change password*:

1. Enter your *Current password*. The field is shown only if your account has a password.
2. Enter the *New password*. It needs at least 10 characters.
3. Click *Change password*.

Changing the password signs you out everywhere else. The browser you are using stays signed in.

If you sign in through your organisation's single sign-on, you may not need a password in Stellwerk at all. See [Single sign-on](../admin/single-sign-on.md).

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

Details are in [API](../developers/api.md) and [MCP](../developers/mcp.md). The page *API & MCP* in the sidebar shows the addresses of your installation and has the same token card.

### Revoking a token

The list shows each token with its name, the first characters and when it was last used (*Never* if it has not been used). Click the delete button next to a token to revoke it. It stops working immediately.

Good practice:

- Create one token per script or assistant, so you can revoke one without breaking the others.
- Revoke tokens you no longer use. The last-used date helps to find them.
- Every change made with a token is recorded in the audit log.

Tokens can only be created in the browser, not through the API.
