# Users, groups and roles

Who can sign in and what they may do is set in three places under *Administration*: *Users*, *Groups* and *Roles*. A role is a set of permissions, roles are given to groups or directly to users, and a user's permissions are the sum of all of them. You need the permission `admin.users` (part of the Administrator role) to see these pages.

## How permissions add up

- A **role** holds permissions, for example "read risks" or "manage workflows". See [Permissions](./permissions.md) for every key.
- A **group** carries any number of roles. Everybody in the group gets them.
- A **user** can hold roles directly and be a member of any number of groups.

The permissions of a user are the union of the roles they hold directly and the roles of all their groups. There is no "deny": a permission that any one of the roles grants is granted. To take a right away, remove the role or the group membership that grants it.

Changes apply at the next request of the user. Nobody has to sign in again.

> [!TIP]
> Give roles to groups, not to single users. With single sign-on or SCIM the group memberships then follow your identity provider, and a new colleague gets the right permissions without anybody touching Stellwerk.

## Users

*Administration → Users* lists everybody who can sign in, with their roles, groups, source, last sign-in and status.

### Where users come from: the Source column

| Badge | Meaning |
| --- | --- |
| *local* | Created by hand under *Users*, or the first administrator created at the first start. |
| *SSO* | Created automatically at the first sign-in through single sign-on. See [Single sign-on](./single-sign-on.md). |
| *SCIM* | Created by your identity provider through SCIM provisioning, or a local account that SCIM adopted. See [SCIM provisioning](./scim.md). |

A local account that later signs in through single sign-on is linked to the identity (matched by email address) and keeps the badge *local*. A local account whose address the identity provider provisions through SCIM is adopted and becomes *SCIM*. In both cases the account keeps its roles, groups and history.

### Creating a user by hand

1. Open *Administration → Users* and choose *New user*.
2. Enter *Name* and *Email*. The address is the sign-in name and must be unique.
3. Set a *Password* of at least 10 characters, or leave it empty for an account that only uses single sign-on.
4. Choose *Roles* and *Groups*.
5. *Save*.

There is no invitation mail. Tell the person their password yourself, they change it under *Profile* (see [Profile](../guide/profile.md)).

### Editing a user

Click a row to open the user. You can change name, address, roles and groups, set a new password (*Password (leave empty to keep)*) and switch the account off with *Active*.

- Setting a new password ends all sessions of that user.
- Group memberships that come from the identity provider are ticked in the *Groups* field, carry the badge *SSO* or *SCIM* and cannot be changed here. They are managed in the identity provider. Memberships you add by hand stay untouched by single sign-on and SCIM.
- Name and address of a SCIM user are overwritten by the next update from the identity provider. Change them there.

### Deactivating and deleting

Switch *Active* off to deactivate a user. This is the right choice when somebody leaves:

- All their sessions end at once and they cannot sign in any more, neither with a password nor through single sign-on.
- Their API tokens stop working.
- They no longer appear in the pickers for owners and approvers, and they get no assignment mails.
- Their name stays on the records, comments and audit entries they touched.

*Delete* removes the account for good, together with its sessions, API tokens, role assignments and group memberships. Records the person owned or created stay, but lose their owner or creator. The audit log keeps the name, because it stores the name as text. You cannot delete your own account.

> [!NOTE]
> Users removed in the identity provider are deactivated by SCIM, never deleted.

Stellwerk refuses any change that would leave the system without an active administrator (a user with a role that holds "everything"). The message is "This change would remove the last administrator".

### The emergency administrator

The account whose address is set with `ADMIN_EMAIL` is marked *Emergency administrator*. It is the way back in when single sign-on fails:

- It always signs in with its password, also when password sign-in is switched off and when its domain is a single sign-on domain.
- Single sign-on never signs in as this account, and SCIM can neither create, change, deactivate nor delete it.
- Under *Users* it cannot be deactivated or deleted, its address cannot be changed and it keeps the Administrator role.

If its password is lost, reset it on the command line, see [Command line](../install/command-line.md).

## Groups

*Administration → Groups* lists the groups with their roles, the number of members and their source (*local* or *SCIM*). A group without a role shows a dash in the *Roles* column: its members get nothing from it.

To create a group choose *New group* and fill in:

| Field | Meaning |
| --- | --- |
| *Name* | Must be unique. With single sign-on, the name can be matched with the values of the groups claim. |
| *Description* | Free text. |
| *External ID* | The ID of the group in the identity provider, for Entra ID the object ID of the group. Used to match the groups claim at single sign-on. Set by SCIM for provisioned groups. |
| *Roles* | The roles every member gets. |
| *Members* | Users you add by hand. Members that come from the identity provider are ticked, carry the badge *SSO* or *SCIM* and cannot be changed here. |

Groups are also used outside permissions: as recipients of a policy acknowledgement, and as approvers in workflows.

How groups get their members:

- **By hand**: choose *Members* in the group, or *Groups* in the user.
- **Single sign-on**: at every sign-in, the groups in the token are matched with the *External ID* or the *Name* of existing groups, and the user's memberships from single sign-on follow the token. Single sign-on does not create groups. Create the group first and enter its external ID.
- **SCIM**: the identity provider creates the groups and keeps their members up to date.

Deleting a group removes its memberships and role assignments. The users stay.

## Roles

*Administration → Roles* shows one card per role. Built-in roles are marked *Built-in*.

### Built-in roles

| Role | Can |
| --- | --- |
| Administrator | Everything, including users and settings. |
| ISMS Manager | Everything in all built-in registers, frameworks, KPIs, acknowledgements, reports and report types, forms, workflows, and reading the audit log. |
| Contributor | Read, create and edit in all built-in registers (no deleting), record evidence, read forms, workflows, frameworks, KPIs, acknowledgements and reports. |
| Auditor | Read everything in the built-in registers, forms, workflows, frameworks, KPIs, acknowledgements and reports, and read the audit log. |
| Employee | Report incidents and accidents (and see the ones they reported or own), read policies, read and edit tasks. |

The exact permission keys of each role are in [Permissions](./permissions.md).

Built-in roles cannot be deleted or renamed. You can change their description and their permissions. Registers you create yourself are not part of the built-in roles automatically (except Administrator): you choose the roles when you create the register, see [Registers and fields](./registers-and-fields.md).

### Creating a role

1. Choose *New role* and give it a *Name* and a *Description*.
2. Tick the rights per register in the table: *Read*, *Create*, *Update*, *Delete*.
3. Tick the rights that do not belong to a register under *Other*, for example "Workflows: manage" or "Audit log: read".
4. *Save*, then give the role to a group or a user.

*Everything (administrator)* grants all permissions, including all future ones, and hides the table.

### Reporting without reading: the "own" scope

A role that may *create* in a register but not *read* it gives a restricted view: the person sees only the records they created or own. This is how the Employee role works for incidents: everybody can report an incident and follow up on their own reports, without seeing the incidents of others.

With "create" but without "update", a new record takes only the title and the fields from the person. Status and owner are set by the system or by somebody with the edit permission.

## Related pages

- [Permissions](./permissions.md): every permission key.
- [Single sign-on](./single-sign-on.md) and [SCIM provisioning](./scim.md): users and groups from your identity provider.
- [Audit log](./audit-log.md): every change to users, groups and roles is recorded.
