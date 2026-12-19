# SCIM provisioning

With SCIM 2.0 your identity provider creates, updates and deactivates users and groups in Stellwerk by itself. The implementation is written against the behaviour of Microsoft Entra ID. SCIM takes care of accounts and group memberships, not of signing in: combine it with [single sign-on](./single-sign-on.md).

## Enabling SCIM

1. Open *Settings → Provisioning (SCIM)*.
2. Switch *SCIM 2.0* on with the switch in the title bar of the card and press *Save* at the top of the page.
3. Copy the *Tenant URL*. It is the public address followed by `/scim/v2`:

```text
https://stellwerk.example.com/scim/v2
```

4. Under *Secret tokens* choose *Create token*. The token is shown once. Copy it now, it cannot be shown again.

While SCIM is switched off, every request to the SCIM address is answered with 404.

### Secret tokens

- A token is named "SCIM" with the date it was created. The list shows the first characters of each token and when it was last used.
- Tokens do not expire. Only their hash is stored.
- Remove a token with the bin icon (*Revoke*). The identity provider can no longer provision until you give it a new one.
- You can keep several tokens, for example to replace one without an interruption: create the new one, enter it in the identity provider, then revoke the old one.
- A SCIM token only works for SCIM. It cannot be used for the REST API, and a personal API token cannot be used for SCIM.

Creating and revoking tokens is written to the [audit log](./audit-log.md).

## Setting up Entra ID

1. In the Entra admin centre open the enterprise application for Stellwerk (create one under *Enterprise applications → New application → Create your own application* if you have none), then *Provisioning*.
2. Set the provisioning mode to *Automatic*.
3. Enter the *Tenant URL* and, as *Secret token*, the token from Stellwerk.
4. Test the connection and save.
5. Under *Users and groups* assign the users and groups that should be provisioned.
6. Start provisioning.

The default attribute mappings of Entra ID fit. What Stellwerk reads is listed below. `userName` must be an email address, so map it to an attribute that holds one (the user principal name by default).

## Giving roles to provisioned groups

Provisioned users have no permissions of their own. They get them through groups:

1. After the first provisioning run, open *Administration → Groups*. The provisioned groups carry the badge *SCIM*.
2. Open each group and choose its *Roles*.

A group without a role shows a dash in the *Roles* column. See [Users, groups and roles](./users-groups-roles.md).

Roles, the description and members you add by hand stay yours: SCIM only changes the name, the external ID and the members it provisioned.

## What SCIM does to users and groups

### Users

| Event in the identity provider | Effect in Stellwerk |
| --- | --- |
| User assigned | An account is created with the source *SCIM*, without a password. The person signs in through single sign-on. |
| The address already exists as a local or single sign-on account | The account is adopted: it becomes a SCIM account and keeps its roles, groups and history. |
| Name, address or external ID changed | The account is updated. |
| User disabled (`active` false) | The account is deactivated and all its sessions end. |
| User removed or unassigned (delete) | The account is deactivated, not erased, so the name stays on records and audit entries. Its sessions end and its group memberships from SCIM are removed. |
| User enabled again | The account is activated. |

The emergency administrator (the address in `ADMIN_EMAIL`) is never touched: a request to create, change or delete it is refused.

### Groups

| Event in the identity provider | Effect in Stellwerk |
| --- | --- |
| Group assigned | A group is created with the source *SCIM*. A local group with the same name is adopted instead and keeps its roles. |
| Members added or removed | The memberships follow. Members you added by hand stay when the identity provider replaces the member list. |
| Group renamed | The name is updated. |
| Group removed or unassigned (delete) | The group is deleted with its memberships and role assignments. The users stay. |

> [!WARNING]
> Deleting a group in the identity provider also removes the roles it granted in Stellwerk. If the group is provisioned again later, give it its roles again.

## What is supported

### Endpoints

All addresses are below the tenant URL. Requests and answers use `application/scim+json`.

| Address | Methods |
| --- | --- |
| `/ServiceProviderConfig` | GET |
| `/ResourceTypes` | GET (User and Group) |
| `/Schemas` | GET (answers with an empty list) |
| `/Users` | GET (list), POST |
| `/Users/{id}` | GET, PUT, PATCH, DELETE |
| `/Groups` | GET (list), POST |
| `/Groups/{id}` | GET, PUT, PATCH, DELETE |

Authentication is a bearer token: `Authorization: Bearer <token>`.

### User attributes

| SCIM attribute | In Stellwerk |
| --- | --- |
| `userName` | Email address and sign-in name. Must be an email address. If it is missing, the primary entry of `emails` is used. |
| `displayName` | Name. If it is missing, `name.formatted` or `name.givenName` and `name.familyName` are used. |
| `externalId` | External ID of the account. |
| `active` | Whether the account is active. |

Other attributes are ignored. Passwords cannot be set through SCIM.

### Group attributes

| SCIM attribute | In Stellwerk |
| --- | --- |
| `displayName` | Name of the group. Required. |
| `externalId` | *External ID* of the group. |
| `members` | The members, by the Stellwerk ID of each user. |

### Filters and paging

- Filters of the form `attribute eq "value"` only. The comparison ignores upper and lower case.
- Users can be filtered by `userName`, `externalId`, `emails.value` and `displayName`.
- Groups can be filtered by `displayName` and `externalId`.
- Paging with `startIndex` and `count`. Without `count`, 100 entries are returned, the maximum is 500.
- `excludedAttributes=members` leaves the member list out of group answers.

### PATCH

- Operations `add`, `replace` and `remove`, with a path or with a value object without a path.
- Users: `active`, `userName`, `displayName`, `externalId`, `name.formatted`, `name.givenName`, `name.familyName` and `emails`. The text values `"True"` and `"False"` that Entra ID sends for `active` are understood.
- Groups: `displayName`, `externalId` and `members`, including removing one member with a path such as `members[value eq "<id>"]`.

### Not supported

- Bulk operations, sorting, ETags and changing passwords.
- Filters with other operators than `eq`, or combined with `and` and `or`.
- Other resource types than users and groups.

## Troubleshooting

| Answer | Meaning |
| --- | --- |
| 404 "SCIM provisioning is not enabled" | SCIM is switched off, or the change was not saved. |
| 401 "A valid SCIM bearer token is required" | The token is wrong or revoked, or it is a personal API token. |
| 400 "userName must be an email address" | The mapped attribute holds no address. |
| 409 for the emergency administrator | Intended: this account is not managed by provisioning. Exclude it from the scope in the identity provider. |
| 409 "already exists" | A SCIM account with this `userName`, or a SCIM group with this name, exists already. |

Everything SCIM does appears in the [audit log](./audit-log.md) with the actor "SCIM provisioning".

If you restrict which addresses may reach the SCIM endpoint, see [Access control](./access-control.md).
