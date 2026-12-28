# Trusted certificates

Servers inside a company often use certificates from an internal certificate authority (CA). Stellwerk does not know that authority and refuses such connections until you upload its root certificate. This page covers the certificates Stellwerk trusts for **outgoing** connections, under *Settings → Certificates*.

> [!NOTE]
> The certificate the server itself presents to browsers is a different topic. It is shown in the card *Server certificate* on the same tab and described in [HTTPS](../install/https.md).

## What uses the trusted certificates

An uploaded certificate is trusted for every outgoing TLS connection at once, without a restart:

| Connection | Set up under |
| --- | --- |
| Mail through SMTP | [Mail](./mail.md) |
| Single sign-on (OpenID Connect) | [Single sign-on](./single-sign-on.md) |
| TOPdesk and d.3 | [Integrations](./integrations.md) |
| The AI connection, for example a LiteLLM proxy in your network | [AI assistant](./ai.md) |
| Microsoft Graph | [Integrations](./integrations.md), [Mail](./mail.md) |
| HTTP connections and requests of KPIs and workflow steps, and webhooks | [HTTP connections](./http-connections.md) |

The publicly trusted certificate authorities keep working. Your certificates are added to them, they do not replace them.

## Uploading a certificate

1. Get the **root certificate** of your certificate authority from your IT, as a `.pem`, `.crt`, `.cer` or `.der` file (PEM or DER).
2. Open *Settings → Certificates* and, in the card *Trusted certificates*, choose *Upload certificate*.
3. The certificate appears in the list and is trusted from this moment.

Details:

- A PEM file may hold several certificates, for example a root and an intermediate. All are added, at most 20 per file.
- A certificate that is already in the list is not added twice. The message is "This certificate is already trusted".
- A file that contains a private key is refused. Upload only the certificate, never the key.
- Besides a CA certificate you can also upload the self-signed certificate of a single server.

Each entry shows:

| Shown | Meaning |
| --- | --- |
| Name | The common name of the certificate. |
| Kind | *Root CA*, *Intermediate CA*, *Self-signed* or *Server certificate*. |
| *Expired* | The certificate is past its end date. Replace it. |
| Subject | Who the certificate was issued to. |
| *Valid until* | The end date. |
| SHA-256 | The start of the fingerprint. Hover over it to see all of it. |

Remove a certificate with the bin icon and confirm *Stop trusting this certificate?*. New connections to servers that depend on it fail from then on.

The requests of KPIs and workflow steps never use an older connection after that. The other connections, such as single sign-on, TOPdesk, d.3 or the AI connection, may still use one that is open at that moment, until it closes: usually after a few seconds without a request, at the latest after ten minutes without one. Restart Stellwerk if it has to end at once.

Adding and removing certificates is written to the [audit log](./audit-log.md), with the subject, issuer, end date and fingerprint.

## Checking a connection

The card *Check a connection* shows whether a server is trusted from the point of view of Stellwerk and which certificates it presents. Use it before you set up a connection, and when one fails with a certificate error.

Enter an address and press *Check*:

| Input | Checked |
| --- | --- |
| `https://topdesk.example.local` | TLS on port 443. |
| `topdesk.example.local:8443` | TLS on the given port. |
| `smtp.example.local:587` or `smtp.example.local:25` | SMTP with STARTTLS. |
| `smtp://smtp.example.local` | SMTP with STARTTLS on port 587. |
| `smtps://smtp.example.local` | TLS on port 465. |
| `ldaps://dc.example.local` | TLS on port 636. |

The result says whether the server is trusted and, if not, why:

| Message | What to do |
| --- | --- |
| The server certificate was issued by an authority that is not trusted. | Upload the root certificate of that authority. |
| The authority that issued the certificate is not trusted. | Upload the root certificate of that authority. |
| The chain ends in a root certificate that is not trusted. | Trust the root shown in the list, after checking its fingerprint. |
| The server uses a self-signed certificate. | Trust that certificate, after checking its fingerprint, or give the server a certificate of your CA. |
| The server certificate has expired. | Renew the certificate on that server. Trusting it here does not help. |
| The certificate is not issued for this name. | Use the name the certificate was issued for, or get a certificate for this name. |

Below, the chain the server sent is listed from the server certificate upwards, each with kind, issuer, end date and fingerprint. Certificates already in your list are marked *Trusted here*.

### Trusting a certificate from the check

If the server is not trusted and it sends a CA certificate or a self-signed certificate, that entry has a *Trust* button. It asks for confirmation and shows the full SHA-256 fingerprint.

> [!WARNING]
> Compare the fingerprint with the one your IT gives you before you confirm. Somebody between Stellwerk and the server could present a certificate of their own. The fingerprint is how you tell.

Many servers do not send their root certificate. Then there is no button and the note "The server does not send its root certificate. Upload it from your certificate authority." Get the file from your CA and upload it.

## Managing certificates outside the application

The environment variable `NODE_EXTRA_CA_CERTS`, a path to a PEM file inside the container, works as well. Certificates given this way are trusted in addition to the uploaded ones, but they do not show in the list and need a restart to change. See [Configuration](../install/configuration.md).

## Backups

Uploaded certificates are stored in the database and are part of every backup, see [Backup and restore](../install/backup-and-restore.md).
