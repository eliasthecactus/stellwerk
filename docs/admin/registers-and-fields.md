# Registers and fields

Under *Administration → Registers and fields* you add fields to the built-in registers and create registers of your own. Own registers and fields behave like the built-in ones: lists and filters, links, comments, attachments, workflows, permissions per role, CSV export, the API and MCP. You need the permission `admin.settings`.

The page lists every register with its reference prefix, the number of records and its additional fields. Registers you created carry the badge *Own*. Click a row to edit.

## Adding fields to a built-in register

1. Click a built-in register, for example *Risks*. The dialog lists the built-in fields for orientation.
2. Choose *Add field*.
3. Enter the label in English and in German. If you fill in only one, it is used for both languages.
4. Choose the type.
5. Tick *Required* if the field must be filled in when a record is created, and *Show as a column in the list* if it should appear in the list of the register.
6. For the type *Selection*, add the options, each with a label in both languages and a colour.
7. Order the fields with the arrows and *Save*.

The fields appear on the record in a section called *Additional fields*, below the built-in ones. A built-in register can have up to 80 additional fields.

The built-in fields, the statuses, the name and the prefix of a built-in register cannot be changed.

### Field types

| Type | Holds |
| --- | --- |
| *Short text* | One line of text. |
| *Long text* | Several lines of plain text. Gets the AI menu if an [AI provider](./ai.md) is connected. |
| *Formatted text* | Text with Markdown formatting. Gets the AI menu as well. |
| *Selection* | One of the options you define, up to 60. |
| *Number* | A number. |
| *Date* | A date. |
| *Date and time* | A date with a time. |
| *Yes / No* | A switch. |
| *Email address* | An email address, checked for its form. |
| *Link* | An address that starts with `http://` or `https://`. |
| *Rating 1 to 5* | A whole number from 1 to 5. The built-in ratings of risks and assets follow the scales of the [risk method](../guide/risk-method.md) instead. |

### Field keys

When a field is saved for the first time it gets a key, made from its English label: lower-case letters, digits and underscores. Fields added to a built-in register get the prefix `x_`, for example `x_cost_centre`. The key is shown in grey below the field after saving.

The key is what the API, CSV exports, workflows (`{{record.data.x_cost_centre}}`), KPI filters and report types use. It never changes, also when you rename the label.

## Creating a register of your own

Choose *New register* and fill in:

| Field | Meaning |
| --- | --- |
| *Name (plural)* | The name of the register in the navigation and in lists, in English and German, for example "Exceptions". The key of the register is made from the English plural name. |
| *Name (singular)* | The name of one record, for example "Exception". |
| *Description* | Optional. |
| *Prefix for references* | 2 to 5 letters. `EXC` gives the references EXC-0001, EXC-0002 and so on. Must not be used by another register. |
| *Icon* | The icon in the navigation. |
| *Shown under* | The section of the navigation, for example *Governance*, *Risk* or *Audit and improvement*. Without a choice the register appears under *More registers*. |
| *Statuses* | The statuses a record can have, each with a label, a colour and the box *counts as done*. |
| *Roles that may edit* | Roles that get all four rights of the new register. |
| *Roles that may read* | Roles that get the read right. |
| *Fields* | The fields of the register, as described above. Their keys have no prefix. |

Every record has a title, a status and an owner in addition to the fields you define.

### Statuses

- A new register starts with *Open* and *Closed*. Change, add and order them as you need.
- The first status is given to new records.
- Statuses with *counts as done* mark a record as finished. Such records no longer count as open, for example in the filter for open records. At least one status must count as open.
- A status can only be removed when no record uses it. Move the records to another status first.

### Permissions of an own register

An own register gets the same four rights as a built-in one: read, create, edit, delete, under its own key (for example `exceptions.read`). See [Permissions](./permissions.md).

- The Administrator role, and every role with "everything", may always use it.
- The roles you choose under *Roles that may edit* and *Roles that may read* get their rights when the register is created. These two fields only show when creating.
- Later, change the rights under *Administration → Roles*: the register has its own row in the table of each role.
- The other built-in roles, such as ISMS Manager or Auditor, do not get the new register by themselves. Choose them when creating it if they should.

> [!NOTE]
> People only see a register in the navigation when one of their roles lets them read it or create records in it. If nobody sees the new register, check the roles.

## What cannot be changed later

| Thing | Rule |
| --- | --- |
| Prefix of a register | Fixed when the register is created. |
| Key of a register | Made from the English plural name when the register is created. Renaming the register later does not change it. |
| Key of a field | Fixed when the field is first saved. |
| Type of a field | Cannot change once the field is saved. Remove the field and add a new one instead. |
| Value of a selection option or a status | Fixed once saved. You can change its label and colour at any time. |
| Built-in registers | Only their additional fields can be changed. They cannot be deleted. |

You can always change labels, descriptions, the icon, the navigation section, the order of fields, *Required* and *Show as a column in the list*.

> [!WARNING]
> Choose the English plural name and the prefix with care before the first save. The key made from the name is used in permissions, in addresses of the API and in workflows.

## Removing fields and registers

**Removing a field** takes it off the forms and lists. The values already entered stay stored. If you later add a field with the same English label again (so that it gets the same key), the values come back. To change the type of a field, remove it and add a new one under a different label: the old values do not carry over.

**Deleting a register** is only possible for own registers, and only while they hold no records. The *Delete* button is greyed out otherwise. Delete the records first. Deleting the register also removes its rights from all roles.

A name is refused when its key is already taken by another register or by a part of the product: `forms`, `workflows`, `frameworks`, `kpis`, `acknowledgements`, `audit`, `admin`, `records`, `api`, `meta`, `links`, `search`, `reports`, `docs`, `access`.

Creating, changing and deleting registers is written to the [audit log](./audit-log.md).

## Related pages

- [Registers](../guide/registers.md) and [Records](../guide/records.md): working with registers.
- [API](../developers/api.md): own registers and fields in the API.
