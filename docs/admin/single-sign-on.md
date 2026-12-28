# Single sign-on

Stellwerk signs people in through OpenID Connect. It works with Microsoft Entra ID and with any other provider that publishes an OpenID Connect discovery document, such as Keycloak, Okta, Authentik or Google. Group memberships can follow a groups claim in the token. Everything is set under *Settings → Single sign-on*.

## What you need

- The public address of Stellwerk must be correct in `BASE_URL`, because the redirect URI is built from it. See [Configuration](../install/configuration.md).
- An application (client) registered in your identity provider, with a client secret.
- The server must reach the identity provider. If the provider uses a certificate of an internal certificate authority, upload its root first, see [Trusted certificates](./certificates.md).

## Settings

The card *OpenID Connect* has a switch in its title bar that turns single sign-on on and off. The page shows the redirect URI to copy:

```text
https://stellwerk.example.com/api/auth/oidc/callback
```

| Field | Default | Meaning |
| --- | --- | --- |
| *Issuer* | empty | The issuer address of the provider. Stellwerk reads `<issuer>/.well-known/openid-configuration` from it. A trailing slash is removed. |
| *Client ID* | empty | The ID of the application registered in the provider. |
| *Client secret* | empty | Its secret. Stored encrypted, shown as `********` afterwards. If the *Issuer* changes, the stored secret is removed and must be entered again. |
| *Scopes* | `openid profile email` | The scopes requested at sign-in, separated by spaces. |
| *Groups claim* | `groups` | The name of the claim in the ID token that lists the groups of the user. |
| *Button label* | `Sign in with Microsoft` | The text of the single sign-on button on the sign-in page. |
| *Domains for single sign-on* | empty | Mail domains whose people go straight to single sign-on after typing their address, for example `example.com, example.ch`. Separate several with commas or spaces. |
| *Group for new users* | *None* | A group that users created at their first sign-in are put into. |
| *Create users at their first sign-in* | on | Creates an account for a person who signs in through the provider and has none yet. |

The card *Password* below holds the switch *Allow sign-in with email and password*.

Press *Save* at the top of the page after changing anything.

## Step by step: Microsoft Entra ID

1. In the Entra admin centre open *App registrations → New registration*. Give it a name, and under *Redirect URI* choose the type *Web* and enter the redirect URI shown in Stellwerk.
2. On the overview of the new application copy the *Application (client) ID* and the *Directory (tenant) ID*.
3. Under *Certificates & secrets* create a client secret and copy its value. Note when it expires.
4. Under *Token configuration* choose *Add groups claim* and add the groups to the ID token: security groups, or the groups assigned to the application.
5. Under *API permissions* check that the delegated Microsoft Graph permissions `openid`, `profile` and `email` are listed (*Add a permission → Microsoft Graph → Delegated permissions → OpenId permissions*), then choose *Grant admin consent* for your organisation. Nothing else is needed for the sign-in: Stellwerk reads the ID token only and never calls Microsoft Graph with it. The permission `User.Read` that Entra adds by default is not used and can stay or go.
6. In Stellwerk open *Settings → Single sign-on* and enter:
   - *Issuer*: `https://login.microsoftonline.com/<tenant-id>/v2.0`
   - *Client ID* and *Client secret* from steps 2 and 3
   - *Domains for single sign-on*: your mail domains
7. Switch *OpenID Connect* on and *Save*.
8. Create the groups under *Administration → Groups*: for each Entra group that should carry permissions, a group with the object ID of the Entra group as *External ID* and the roles it should grant. With SCIM the groups are created for you, see [SCIM provisioning](./scim.md).
9. Test the sign-in in a private browser window. Leave password sign-in on until this works.

> [!NOTE]
> Entra ID sends no group list in the token for users who belong to more than about 200 groups. Use SCIM for the memberships in that case, or limit the claim to the groups assigned to the application.

## Other providers

Any provider works that meets these points:

- It serves a discovery document at `<issuer>/.well-known/openid-configuration` with an authorisation endpoint, a token endpoint and a key set.
- It supports the authorisation code flow with PKCE (S256).
- Its token endpoint accepts the client secret in the request body.
- The ID token is signed, its issuer is the one in the discovery document and its audience is the client ID.

For Keycloak the issuer is the address of the realm, usually `https://<host>/realms/<realm>`. Change *Button label* to something that fits your provider.

For groups, the provider must put a claim into the **ID token** that is a list of text values, and its name must be entered under *Groups claim*. Each value is compared with the *External ID* and with the *Name* of the Stellwerk groups, so both group IDs and group names work.

## What happens at sign-in

### The sign-in page asks for the email address first

The sign-in page shows one field, *Email*, and the button *Continue*. What comes next depends only on the address and the settings, not on whether an account exists:

| Address | Result |
| --- | --- |
| The emergency administrator (`ADMIN_EMAIL`) | Password field, always. |
| Domain is one of the *Domains for single sign-on*, and single sign-on is on | Straight to the identity provider, with the address as login hint. |
| Any other address, password sign-in on | Password field. |
| Any other address, password sign-in off, single sign-on on | Straight to the identity provider. |

When single sign-on is on, the page also shows the single sign-on button (with the *Button label*) below the email field, for people whose domain is not in the list.

If the identity provider cannot be reached, the person comes back to the sign-in page with the message "Single sign-on is not reachable right now. Try again later."

### Finding or creating the account

After the provider confirmed the identity, Stellwerk looks for the account:

1. by the ID of the identity (the claim `oid`, or `sub` if there is none), which is stored on the account at the first sign-in,
2. otherwise by the email address (the claim `email`, or `preferred_username`, or `upn`).

An existing local account with the same address is linked to the identity and keeps its roles and history. If no account is found:

- with *Create users at their first sign-in* on, an account is created with the name and address from the token and put into the *Group for new users*, if one is chosen. It shows the source *SSO* under *Users*.
- with the switch off, the sign-in is refused with "Your account has not been set up in this application yet". Use this when accounts should only come from SCIM or be created by hand.

The name of the account is updated from the token at every sign-in. A deactivated account cannot sign in.

> [!WARNING]
> A new account has no permissions unless it gets them from a group. Choose a *Group for new users* with a basic role such as Employee, or map the groups of your identity provider, or the person sees an almost empty application.

### Group memberships

If the ID token contains the groups claim as a list, the memberships of the user follow it at every sign-in:

- For each value, a Stellwerk group with that *External ID* or that *Name* is looked up. The user becomes a member of the groups found.
- Memberships from earlier sign-ins that are no longer in the token are removed.
- Memberships added by hand and memberships from SCIM stay untouched.
- Values without a matching group are ignored. Single sign-on does not create groups.

If the token has no such claim, the memberships are left as they are.

## Switching password sign-in off

When single sign-on is tested, you can switch *Allow sign-in with email and password* off under *Password*. From then on everybody goes to single sign-on, whatever their domain.

The emergency administrator is the exception: the account in `ADMIN_EMAIL` always signs in with its password, single sign-on never signs in as this account, and SCIM never changes it. Keep its password in a safe place. If it is lost, see [Command line](../install/command-line.md).

> [!WARNING]
> Leave password sign-in on until you have signed in through single sign-on yourself and checked that your account has the roles you expect.

## Troubleshooting

Failed attempts bring the person back to the sign-in page with a message. The server log has the details ("OIDC sign-in failed").

| Message | Likely cause |
| --- | --- |
| "Single sign-on is not reachable right now. Try again later." | The server cannot load the discovery document: wrong *Issuer*, no network route, a certificate that is not trusted, or an address that redirects, which is not followed. The server log names the reason ("Identity provider not reachable"). Check the address under *Settings → Certificates → Check a connection*. |
| Microsoft shows *Approval required* or *Need admin approval* instead of signing in | Your organisation does not let people consent to applications themselves, and nobody has consented for all yet. An administrator of Entra ID opens the application under *App registrations → API permissions* and chooses *Grant admin consent*, see step 5 above. |
| Microsoft says the person is not assigned to a role for the application (AADSTS50105) | *Assignment required* is on under *Enterprise applications → Properties*, and the person or their group is not listed under *Users and groups*. Add them, or switch the setting off. |
| A message from the provider, for example about the redirect URI | The redirect URI registered in the provider differs from the one shown in Stellwerk. Check `BASE_URL`. |
| "The identity provider rejected the sign-in" | Wrong or expired client secret, or the provider does not accept the secret in the request body. |
| "The sign-in attempt expired. Please try again." | More than ten minutes passed between the start and the return, or cookies were blocked. |
| "Your account has not been set up in this application yet" | *Create users at their first sign-in* is off and there is no account with this identity or address. |
| "The identity provider did not send an email address" | The token has none of the claims `email`, `preferred_username` or `upn` with an address. Add the scope or claim in the provider. |
| "Your account is disabled" | The account is switched off under *Users*, or was deprovisioned by SCIM. |
| The address of the emergency administrator "signs in with its password" | Intended: this account never uses single sign-on. |
| Sign-in works but the groups are missing | The claim is not in the ID token, has another name than *Groups claim*, or the values match neither the *External ID* nor the *Name* of a group. |

Every sign-in is written to the [audit log](./audit-log.md) with "Single sign-on" or "Password sign-in" as summary.
