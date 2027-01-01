# Security

This page describes what Stellwerk does to protect itself and your data, and what is left to you as the operator. It is written for the person who runs the instance and for the person who has to assess it.

> [!WARNING]
> Stellwerk was written with the help of an AI coding assistant. The code is covered by automated tests, but it has not had an independent security review. Review it against your own requirements before you rely on it.

## Transport

- The server only speaks HTTPS. There is no plain HTTP port, see [HTTPS](./https.md).
- The `Strict-Transport-Security` header is sent while the session cookie is marked as secure, which is the default with an `https://` address in `BASE_URL`.
- Outgoing connections (SMTP, single sign-on, integrations, the AI provider, webhooks) check the certificate of the other side. Internal certificate authorities are added under *Settings → Certificates*, see [Certificates](../admin/certificates.md).

## Browser protection

The server sends a content security policy and the other security headers of the `helmet` library with every answer. The policy:

| Directive | Value | Effect |
| --- | --- | --- |
| `default-src` | `'self'` | Everything is loaded from the instance itself. |
| `script-src` | `'self'` | No inline scripts and no scripts from other hosts. |
| `style-src` | `'self' 'unsafe-inline'` | Styles from the instance, inline styles allowed. |
| `img-src` | `'self' data: blob:` | Images from the instance and embedded images. |
| `font-src` | `'self' data:` | Fonts from the instance. |
| `connect-src` | `'self'` | The web app only talks to its own server. |
| `object-src` | `'none'` | No plug-ins. |
| `frame-ancestors` | `'none'` | The application cannot be embedded in a frame of another site. |
| `base-uri`, `form-action` | `'self'` | No redirection of links and forms to other hosts. |

The browser never calls a third party. Calls to the AI provider, to TOPdesk, d.3 and Microsoft Graph are made by the server.

## Sign-in and sessions

- **Passwords** are hashed with scrypt. A new password needs at least 10 characters.
- A **second factor** can be added to the password sign-in by each person: time-based codes (TOTP, RFC 6238) from an authenticator app. The key is stored encrypted, a code cannot be used twice, and ten single-use recovery codes are stored as hashes. Failed codes fall under the rate limit of the sign-in and are written to the audit log. Stellwerk cannot enforce the second factor for everyone. If you need that, use single sign-on and enforce it at the identity provider. See [Profile](../guide/profile.md).
- **Sessions** are a random token in the cookie `sw_session`. The cookie is HTTP-only, so scripts cannot read it, has `SameSite=Lax` and is marked as secure. The server stores only a SHA-256 hash of the token. A session ends after `SESSION_HOURS` (12 by default), at sign-out, and for all other devices when the password is changed.
- **Cross-site request forgery**: a request that changes something (`POST`, `PUT`, `PATCH`, `DELETE` under `/api/`) and is authenticated with the session cookie must carry the header `X-Requested-With`. The web app sends it. Other sites cannot add it to a request in the user's browser, so they cannot act with the user's session. Without the header the answer is 403 with *Missing X-Requested-With header*.
- **API tokens** start with `swk_`, are shown once and stored as a SHA-256 hash. They act with the permissions of their owner, can have an expiry date and can only be created in the browser, not with another token. Requests with a token do not need the `X-Requested-With` header. See [API](../developers/api.md).
- **Single sign-on** uses OpenID Connect with the authorisation code flow, PKCE, a state and a nonce. The ID token is verified against the keys of the issuer. See [Single sign-on](../admin/single-sign-on.md).
- **Failed sign-ins** are written to the audit log with the address they came from. The sign-in page does not reveal whether an account exists.
- The **emergency administrator** always signs in with its password. Protect that password accordingly, see [Command line](./command-line.md).

## Rate limits

Limits apply per client address to the endpoints that are worth attacking or expensive. A request over the limit gets status 429.

| What | Limit |
| --- | --- |
| Sign-in with a password | 10 in 5 minutes |
| Looking up the sign-in method for an address | 30 a minute |
| Public links for supplier forms and acknowledgements | 60 a minute |
| Restore of a backup | 5 in 10 minutes |
| Creating a certificate request | 10 a minute |
| Checking a connection under *Certificates* | 20 a minute |
| AI assistant | 20 to 30 a minute, depending on the function |
| Testing an HTTP request, testing or running a KPI | 20 to 30 a minute |
| Drafting report texts with AI | 20 a minute |
| Preview in the report type editor | 120 a minute |

There is no general limit on the other endpoints. If you need one, set it in the reverse proxy.

> [!NOTE]
> The limits count per client address. Behind a reverse proxy they only work as intended when Stellwerk sees the real address of the client, see [Reverse proxy](./reverse-proxy.md).

## Secrets and the secret key

- The secret key is generated at the first start into `DATA_DIR/secret.key`, readable only for the user of the server, or given with `SECRET_KEY` (at least 32 characters).
- Secrets in the settings (SMTP password, client secrets, API keys, credentials of HTTP connections, the backup password) are encrypted at rest with AES-256-GCM and a key derived from the secret key. The API returns them masked.
- A stored secret is only sent to the address it was entered for, so somebody who may change the settings cannot read it by sending it to an address of their own. It is removed when its address changes and no new secret is entered with it. What counts as the address: the issuer of single sign-on, host and port of the mail server, provider and address of the AI assistant, the address of d.3 and TOPdesk, address and product of Tenable, and the base address of an HTTP connection. The secrets for Microsoft 365, Exchange Online and the NVD always go to the same address.
- The same key seals submitted supplier forms and acknowledgements with an HMAC, and signs the state of a single sign-on attempt.
- Whoever has the secret key and the database can read the stored secrets. Protect the data volume and the backups accordingly.
- The log leaves out the `Authorization` and `Cookie` headers of requests.

## Links for people without an account

- Supplier links are random 256-bit tokens. Acknowledgement links carry a personal random token as well. Only the hashes of these tokens are stored, so a copy of the database does not contain working links.
- A submitted form is sealed with an HMAC over the questions, answers, signer, time and signature image. A later change is detected.
- The on-screen signature is a simple electronic signature (name, drawn signature, time, IP address, seal). It is not a qualified electronic signature under ZertES or eIDAS.

## Audit log

Every change is written to the audit log: who, when, what, and from which address. Each entry carries the SHA-256 hash of the entry before it, so the entries form a chain. If an entry is changed or removed later, the chain breaks at that point.

*Verify integrity* on the page *Audit log* recomputes the whole chain and reports the number of entries, or the entry at which the chain is broken. See [Audit log](../admin/audit-log.md).

The chain detects changes to the log. It cannot prevent them, and somebody with write access to the database file could rebuild the whole chain. Limit access to the data volume, and keep backups somewhere the server administrators of the instance cannot change them if you need that separation.

## Outgoing requests from the server

Some functions make the server call addresses that a user enters. Those requests come from inside your network.

- Webhook and *Call an API* steps in workflows, and KPIs with the source *HTTP request*, call the addresses a workflow or KPI manager enters. Give the permissions `workflows.manage` and `kpis.manage` only to people you trust with outbound requests from the server.
- The AI, d.3, TOPdesk and Tenable connections and single sign-on call the addresses an administrator enters. Give `admin.settings` only to people you trust in the same way.
- Credentials belong in HTTP connections, which only administrators see and change. A secret is only sent to addresses that start with the base address of its connection. See [HTTP connections](../admin/http-connections.md).
- Redirects and link-local addresses such as the cloud metadata address `169.254.169.254` are refused for all of these requests and for single sign-on, there also for the addresses the identity provider names for tokens and keys.
- For the requests of workflows and KPIs the address is checked again when the connection is made, so a name that changes its answer cannot get around it. Ports of other protocols, such as 25 for mail, and answers larger than 10 MB are refused as well, and a request times out after 20 seconds.

If the server should not reach certain networks at all, block that in the firewall of the host or the container network.
- The [template library](../guide/templates.md) is fetched from GitHub only when an administrator asks for it, never by the server on its own. Nothing about the installation is sent, redirects are not followed, and a library is used only if its Ed25519 signature fits a key built into this version.

## AI assistant

- All calls to the AI provider are made by the server. The API key is stored encrypted and never reaches the browser.
- The chat never changes anything by itself. With changes allowed, the model only produces proposals. Applying one runs with the permissions of the person who applies it. Proposals are bound to that person and expire after two hours.
- Text of your records is sent to the provider you configure. Choose one that your data protection rules allow. See [AI assistant](../admin/ai.md).

## The container

- The process runs as the user `node` (ID 1000), not as root.
- The image works with a read-only root filesystem. Only `/data`, the backup folder and `/tmp` need to be writable.
- The example Compose file sets `read_only: true`, a `tmpfs` for `/tmp`, `no-new-privileges` and `cap_drop: ALL`. Keep these settings.
- The image contains the server, the built web app and their dependencies, on a slim Debian base with Node.js.

## Verifying the image

The release workflow of the repository builds each image, scans it for known vulnerabilities and signs it with [cosign](https://github.com/sigstore/cosign). The signature needs no key that could leak: it is tied to the workflow run that built the image and is recorded in the public transparency log of Sigstore. An image with a known vulnerability of high or critical severity that has a fix is not signed and gets no release on GitHub. Releases up to 0.37.2 have no signature.

To check that an image was built by the release workflow of this repository from the tag of its version, with cosign 3 or newer:

```bash
VERSION=1.2.3
cosign verify "ghcr.io/eliasthecactus/stellwerk:$VERSION" \
  --certificate-identity "https://github.com/eliasthecactus/stellwerk/.github/workflows/release.yml@refs/tags/v$VERSION" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

The command prints the signature it found and ends with an error when there is none that matches. The tags `latest` and `1.2` move from release to release. For them, accept any version tag instead of one:

```bash
cosign verify ghcr.io/eliasthecactus/stellwerk:latest \
  --certificate-identity-regexp '^https://github\.com/eliasthecactus/stellwerk/\.github/workflows/release\.yml@refs/tags/v' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

The image also carries the list of what it contains (an SBOM in SPDX format) and a record of how it was built (SLSA provenance). To read the list:

```bash
docker buildx imagetools inspect ghcr.io/eliasthecactus/stellwerk:1.2.3 --format '{{ json .SBOM }}'
```

## Access by network

Which networks may reach the web app, the API, MCP and the public links, and which reverse proxies are trusted, is set in the web app. See [Access control](../admin/access-control.md).

## Backups

- A backup without a backup password contains the secret key and the key of the server certificate in readable form. Set a password, or protect the backup folder like the data.
- With a password, backups are encrypted with AES-256-GCM and a key derived with scrypt.
- Making, downloading, uploading, deleting and restoring backups is written to the audit log.

See [Backup and restore](./backup-and-restore.md).

## Checklist for the operator

1. Use a certificate that browsers trust, or a reverse proxy with one.
2. Set `BASE_URL` to the real address.
3. Give the emergency administrator a long random password and store it safely.
4. Set up single sign-on and, once it is tested, consider switching off sign-in with email and password for everybody else.
5. Set a backup password, add a schedule, mount the backup folder on another disk and test a restore.
6. Behind a proxy: do not publish the port of the container, and define the trusted proxies.
7. Give `admin.settings`, `workflows.manage` and `kpis.manage` to few people. See [Permissions](../admin/permissions.md).
8. Keep the image up to date, see [Upgrading](./upgrading.md).
9. Run *Verify integrity* on the audit log from time to time.

## Reporting a vulnerability

Report a vulnerability in Stellwerk in private, not in a public issue. How to do that, which versions get fixes and what you can expect is in the [security policy](https://github.com/eliasthecactus/stellwerk/blob/main/SECURITY.md) of the repository.
