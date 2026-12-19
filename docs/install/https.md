# HTTPS

The server only speaks HTTPS. There is no plain HTTP port and no switch to turn encryption off. This page explains where the certificate comes from, how to replace it and how it is renewed.

## The three sources

| Source | When it is used | Renewal | Changed where |
| --- | --- | --- | --- |
| Self-signed | The default, when nothing else is set. | Automatic, 30 days before it expires. | Made by the server. |
| Own certificate | After you install a certificate under *Settings → Certificates*. | By hand. The page shows the days left. | In the web app. |
| Mounted files | When `TLS_CERT` and `TLS_KEY` are both set. | By whatever writes the files. The server reloads them. | On the host. |

Mounted files take precedence over the other two. The page *Settings → Certificates → Server certificate* shows which source is in use with a badge: *Self-signed*, *Own certificate* or *From files*. It also shows the subject, *Issued by*, *Names*, *Valid until* and the days left.

Behind a reverse proxy, the certificate that browsers see is the one of the proxy. The certificate described here then only protects the connection between the proxy and the container, and the self-signed one is usually enough. See [Reverse proxy](./reverse-proxy.md).

## Self-signed certificate

At the first start the server makes a certificate with an RSA key of 2048 bits, valid for 365 days. It is made for these names:

- the host of `BASE_URL`;
- the host name of the container;
- `localhost`, `127.0.0.1` and `::1`;
- every name in `TLS_HOSTNAMES`, separated by commas.

The server checks twice a day, and at every start, whether the certificate needs replacing. It makes a new one when less than 30 days are left, or when a name is missing, for example after you changed `BASE_URL` or `TLS_HOSTNAMES`. The new certificate is used at once, without a restart.

Browsers warn about a self-signed certificate. For a test that is fine. For daily use, install a certificate of your own, mount one, or put a reverse proxy in front.

> [!NOTE]
> If the page says *The certificate is not made for {host}, the name you use right now*, the name in the address bar is not in the certificate. Set `BASE_URL` to that address, or add the name to `TLS_HOSTNAMES`, and restart the container.

To let another system trust the self-signed certificate, download it with *Download* on the same page. Keep in mind that it is replaced once a year, so whoever pinned it needs the new file then.

## Own certificate through the settings

Open *Settings → Certificates*. The card *Server certificate* offers two ways. Both check the certificate first and then use it at once, without a restart. Both are written to the audit log.

### With a certificate request (CSR)

Use this when your certificate authority signs requests. The key is made on the server and never leaves it.

1. Choose *Create certificate request (CSR)*.
2. Fill in *Host name (common name)*, the name in the address bar, for example `stellwerk.example.com`.
3. Optionally fill in *Further names* (other host names or IP addresses, separated by commas), *Organisation*, *Department*, *Place*, *Canton or state* and *Country* (two letters, for example `CH`).
4. Choose *Create*. The server makes an RSA key with 2048 bits and the request. The current certificate stays in use.
5. Under *Open certificate request*, choose *Download request* or *Copy*, and send the request to your certificate authority.
6. When the signed certificate comes back, choose *Upload signed certificate*, paste or upload it in PEM format, with the intermediate certificates of the CA if you have them, and choose *Install*.

The host name is always added to the alternative names of the request. Wildcard names such as `*.example.com` are accepted.

Only one request can be open. *Discard* removes the request and its key. A certificate that was issued for a discarded request can no longer be installed, because its key is gone.

### With a certificate and its key

Use this when you already have both, for example a wildcard certificate.

1. Choose *Upload certificate and key*.
2. In *Certificate*, give the certificate in PEM format, with the intermediate certificates.
3. In *Private key*, give the key in PEM format, without a password.
4. Choose *Install*.

### What is checked

| Check | Message when it fails |
| --- | --- |
| The file is a PEM certificate. | *This is not a certificate in PEM format (-----BEGIN CERTIFICATE-----).* |
| The key is not protected with a password. | *The key is protected with a password. Upload it without a password.* |
| Certificate and key belong together. | *The certificate does not belong to the open request. Was it issued for another request?* or *The certificate and the key do not belong together.* |
| The certificate is valid today. | *The certificate has expired.* or *The certificate is not valid yet.* |

The order of the certificates in the file does not matter. The server finds the one that matches the key and puts the chain in order.

### Going back

With an own certificate installed, *Back to self-signed* replaces it with a new self-signed one, for example after the own one was revoked. Browsers warn again after that.

## Mounted files

Use this when something outside the container manages the certificate, for example cert-manager or certbot.

```yaml
    environment:
      TLS_CERT: /certs/fullchain.pem
      TLS_KEY: /certs/privkey.pem
    volumes:
      - /etc/letsencrypt/live/stellwerk.example.com:/certs:ro
```

- `TLS_CERT` is the certificate with its chain, `TLS_KEY` the key, both in PEM format and without a password.
- Both variables must be set. With only one of them, the server uses the certificate from the data directory instead.
- The files must be readable for user 1000, the user the server runs as. If they cannot be read, the server does not start.
- The server checks twice a day whether the certificate file has changed (by its modification time) and then reloads both files, without a restart. To apply a new certificate at once, restart the container.
- While files are mounted, the certificate cannot be changed in the web app. The page says so, and requests to do it are refused.

> [!NOTE]
> Directories written by certbot contain symbolic links into `../../archive`. Mount a directory in which the links resolve inside the container, or copy the two files to a directory of their own in a renewal hook.

## Renewal at a glance

| Source | What you do |
| --- | --- |
| Self-signed | Nothing. A new one is made 30 days before the old one expires. Systems that pinned the old certificate need the new one. |
| Own certificate | Create a new request or upload a new certificate before the old one expires. The page shows *{n} days left* and *Expired*. There is no automatic renewal and no reminder mail. |
| Mounted files | Let your tool replace the files. The server picks them up within twelve hours, or at the next restart. |

## Outgoing connections

The server certificate is about connections to Stellwerk. Whether Stellwerk trusts the servers it connects to (SMTP, the identity provider, TOPdesk, d.3, the AI provider, webhooks) is a separate matter. Upload the root certificate of an internal certificate authority under *Settings → Certificates*, see [Certificates](../admin/certificates.md).
