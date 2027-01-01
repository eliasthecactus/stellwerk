# Branding

You can give Stellwerk your own product name, your logo for light and dark backgrounds, and your accent colour. They apply across the site, in mails and in reports. Everything is set under *Settings → Branding* and takes effect when you press *Save* at the top of the page.

## Product name

*Product name* replaces "Stellwerk" wherever the product names itself. Leave it empty to keep Stellwerk. It may have at most 40 characters.

| Where | What shows |
| --- | --- |
| Navigation | The product name next to the product mark, as long as no logo is uploaded. With a logo, the navigation shows only the logo. |
| Browser tab | The product name. |
| Sign-in page | The organisation name as heading, or the product name if no organisation name is set. The product name and version below the form. |
| Mails | The organisation name, or the product name if no organisation name is set. Also in the subject of the test mail and in the text of assignment mails. |
| API reference and OpenAPI document | "*name* ISMS API" as title. |
| MCP | The title the server reports to clients. |

The **organisation name** is a separate setting: *Settings → General → Organisation name*. It names your company on the sign-in page, in mails, on forms for suppliers and on reports. A typical setup uses both: the product name for what the tool is called internally, the organisation name for who runs it.

## Logos

| Field | Used |
| --- | --- |
| *Logo for light backgrounds* | In the navigation, on the sign-in page, on the pages for suppliers and external people, in mails and in reports. |
| *Logo for dark backgrounds* | Optional. Shown in dark mode. Without it, the logo for light backgrounds is used there too. |

Requirements:

- PNG, JPEG, WebP or SVG.
- Below 300 KB.
- A wide logo works best: it is shown at a fixed height and at most about four and a half times as wide.

Choose a file with *Choose file*, remove it again with *Remove*. The preview next to the field shows the logo on a white and on a dark background.

Where each logo appears:

| Place | Logo |
| --- | --- |
| Navigation, sign-in page, page for confirming a policy | Follows the theme: the dark logo in dark mode if there is one, otherwise the light logo. |
| Form for suppliers | Always the light logo. |
| Reports (browser, PDF, PowerPoint) | Always the light logo, because report pages are white. |
| Printed policies and continuity plans | Always the light logo. Without a logo, the organisation name stands alone. |
| Mails | A PNG copy of the light logo, see below. |

Without any logo, the product mark (a shield on the accent colour) is shown on the site, and mails carry the organisation name in capitals instead.

### The logo in mails

Mail clients show neither SVG nor WebP and usually block images loaded from the web. When you choose a light logo, the browser therefore draws a PNG copy of it, and this copy is saved with the settings. It travels inside each mail as an attached image, so mail clients show it without loading anything.

- The copy is made from the *Logo for light backgrounds*. Mails have a light background.
- Removing the light logo removes the copy.
- A mail that was already queued when the logo was removed goes out with the organisation name instead.

The preview *Mails* at the bottom of the tab shows how the head of a mail looks.

## Accent colour

*Accent colour* is used for buttons, links and highlights across the site, for the button and the heading line in mails, and in reports. Pick it with the colour field, type a hex value such as `#0f766e`, or click one of the six suggestions. The default is `#4f46e5`.

- The value must be a six-digit hex colour.
- The site derives lighter and darker shades from it, so one colour is enough.
- The page takes on the new colour while you choose, so you can judge it with the *Example button*, *Example link* and *Example label*. It is only kept when you *Save*.

> [!TIP]
> Choose a colour that is dark enough for white text. Buttons and the mail button put white text on the accent colour.

## What people without an account see

The sign-in page, forms for suppliers and the page for confirming a policy are shown before or without signing in. They show the product name, the logos and the accent colour, so do not put anything confidential into them.

## Related pages

- [Mail](./mail.md): delivery and the mails the system sends.
- [Reports](../guide/reports.md): where logo and colour appear in reports.
