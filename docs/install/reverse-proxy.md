# Reverse proxy

A reverse proxy in front of Stellwerk gives browsers a certificate they trust, lets several services share one address and port, and is the usual place for a web application firewall. This page shows what Stellwerk needs from the proxy and gives example configurations for nginx, Traefik and Caddy.

## What to set

| Where | Setting | Why |
| --- | --- | --- |
| Stellwerk | `BASE_URL=https://stellwerk.example.com` | The address people use, which is the address of the proxy. Links in mails and the single sign-on redirect are built from it. |
| Stellwerk | `TRUST_PROXY=true` | The client address is read from `X-Forwarded-For`. Without it, every request seems to come from the proxy. |
| Proxy | Talk HTTPS to the container | The container has no plain HTTP port. |
| Proxy | Accept the certificate of the container | It is self-signed by default. Either skip the check or give the proxy the certificate. |
| Proxy | Send `X-Forwarded-For` | With the real client address, not with what the client sent. |
| Proxy | Allow large request bodies | At least `MAX_UPLOAD_MB`, which is 25 MB by default. |

No WebSocket settings are needed.

No compression settings are needed either. Stellwerk sends the files of the web app (the page, scripts, styles) compressed itself, with Brotli or gzip, whichever the browser accepts, and marks them with `Content-Encoding` and `Vary: Accept-Encoding`. The proxy passes them on as they are. Answers of the API and downloads are not compressed, on purpose: an answer can hold a record next to text that somebody else wrote, and the length of a compressed answer tells somebody who watches the encrypted connection when the two agree. The one exception is the definitions of the registers (`/api/meta`), which hold no records. Compression that you switch on in the proxy applies to these answers too, so that decision is then yours.

## The client address matters

Stellwerk uses the client address in several places: in the audit log, in the stored session, in the seal of a signed form or an acknowledgement, and for the rate limits (for example 10 sign-in attempts in 5 minutes per address).

- Without `TRUST_PROXY`, all of these show the address of the proxy, and all users share one rate limit. A few failed sign-ins then block the sign-in for everybody for some minutes.
- With `TRUST_PROXY=true`, Stellwerk believes the `X-Forwarded-For` header of every request that reaches it, and takes the first address in it.

> [!WARNING]
> With `TRUST_PROXY=true`, make sure the container can only be reached through the proxy. Do not publish port 8080 to the network: bind it to the loopback address (`127.0.0.1:8080:8080`) or put proxy and container in a Docker network without a published port. Otherwise anybody who reaches the port can send their own `X-Forwarded-For` and appear under any address.

The proxy must also replace the `X-Forwarded-For` header of the client instead of extending it. The examples below do that.

### Trusted proxies under Settings

Which proxies are trusted and what each network may reach (the web app, the API, MCP, the links people get by mail) is set in the web app under *Settings → Access*. When proxies are defined there, only those are trusted for `X-Forwarded-For`, and the blanket `TRUST_PROXY` is ignored. That is the better choice once the instance is in use, because a request from any other address can then no longer claim a client address. See [Access control](../admin/access-control.md).

## The certificate of the container

The proxy connects to `https://<container>:8080`. There are two ways to deal with the certificate it finds there.

**Skip the check.** This is the simple way and is reasonable when proxy and container are on the same host or in the same Docker network. The connection is still encrypted, but the proxy does not verify whom it talks to.

**Check it.** Download the certificate under *Settings → Certificates → Server certificate* with *Download*, give the file to the proxy as a trusted certificate, and tell the proxy which name to expect. The self-signed certificate is made for the host of `BASE_URL`, so `stellwerk.example.com` is a name that works. Two things to know:

- The self-signed certificate is replaced once a year, 30 days before it expires, and when `BASE_URL` or `TLS_HOSTNAMES` change. The proxy then needs the new file.
- To avoid that, install a certificate of your own certificate authority in Stellwerk (see [HTTPS](./https.md)) and let the proxy trust that authority.

## Compose file behind a proxy on the same host

```yaml
services:
  stellwerk:
    image: ghcr.io/eliasthecactus/stellwerk:latest
    restart: unless-stopped
    ports:
      - "127.0.0.1:8080:8080"
    environment:
      BASE_URL: https://stellwerk.example.com
      ADMIN_EMAIL: admin@example.com
      TRUST_PROXY: "true"
      BACKUP_DIR: /backup
    volumes:
      - stellwerk-data:/data
      - ./backup:/backup
    read_only: true
    tmpfs:
      - /tmp
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL

volumes:
  stellwerk-data:
```

## nginx

```nginx
server {
    listen 80;
    server_name stellwerk.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    http2 on;
    server_name stellwerk.example.com;

    ssl_certificate     /etc/nginx/certs/stellwerk.example.com.crt;
    ssl_certificate_key /etc/nginx/certs/stellwerk.example.com.key;

    # At least MAX_UPLOAD_MB. The default of nginx is 1 MB.
    client_max_body_size 25m;

    location / {
        proxy_pass https://127.0.0.1:8080;
        proxy_http_version 1.1;

        # The container answers with a self-signed certificate. nginx does not check it by default.
        proxy_ssl_verify off;

        proxy_set_header Host              $host;
        proxy_set_header X-Forwarded-For   $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host  $host;

        proxy_read_timeout 300s;
    }
}
```

`http2 on;` needs nginx 1.25.1 or newer. On older versions write `listen 443 ssl http2;` instead.

`X-Forwarded-For $remote_addr` replaces whatever the client sent. Do not use `$proxy_add_x_forwarded_for` here: it keeps the header of the client and adds to it, and Stellwerk would take the first address, the one the client made up. If another proxy that you control sits in front of nginx, let nginx work out the real address with its `realip` module and still pass `$remote_addr` on.

To check the certificate of the container, replace the `proxy_ssl_verify` line:

```nginx
        proxy_ssl_verify              on;
        proxy_ssl_trusted_certificate /etc/nginx/certs/stellwerk-backend.crt;
        proxy_ssl_name                stellwerk.example.com;
        proxy_ssl_server_name         on;
```

## Traefik

With the Docker provider, the router and the service are labels on the container. The entry point `websecure` and the certificate resolver `letsencrypt` are names from your own Traefik configuration, replace them with yours.

```yaml
services:
  stellwerk:
    image: ghcr.io/eliasthecactus/stellwerk:latest
    restart: unless-stopped
    environment:
      BASE_URL: https://stellwerk.example.com
      ADMIN_EMAIL: admin@example.com
      TRUST_PROXY: "true"
      BACKUP_DIR: /backup
    volumes:
      - stellwerk-data:/data
      - ./backup:/backup
    labels:
      - traefik.enable=true
      - traefik.http.routers.stellwerk.rule=Host(`stellwerk.example.com`)
      - traefik.http.routers.stellwerk.entrypoints=websecure
      - traefik.http.routers.stellwerk.tls.certresolver=letsencrypt
      - traefik.http.services.stellwerk.loadbalancer.server.port=8080
      - traefik.http.services.stellwerk.loadbalancer.server.scheme=https
      - traefik.http.services.stellwerk.loadbalancer.serverstransport=stellwerk-backend@file

volumes:
  stellwerk-data:
```

`server.scheme=https` makes Traefik talk HTTPS to the container. The servers transport says how the certificate is treated. It is defined in the dynamic configuration of the file provider:

```yaml
http:
  serversTransports:
    stellwerk-backend:
      insecureSkipVerify: true
```

To check the certificate instead:

```yaml
http:
  serversTransports:
    stellwerk-backend:
      serverName: stellwerk.example.com
      rootCAs:
        - /etc/traefik/stellwerk-backend.crt
```

Traefik sets `X-Forwarded-For` itself and does not keep the header of the client, unless you configured trusted addresses for forwarded headers on the entry point. It has no limit for request bodies by default. If you use its buffering middleware with `maxRequestBodyBytes`, allow at least `MAX_UPLOAD_MB`.

## Caddy

```text
stellwerk.example.com {
    reverse_proxy https://127.0.0.1:8080 {
        transport http {
            tls_insecure_skip_verify
        }
    }
}
```

Caddy gets a public certificate for the site by itself, sets `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host`, and ignores the header of the client unless you configured `trusted_proxies`. It has no limit for request bodies by default.

To check the certificate of the container (Caddy 2.8 or newer):

```text
stellwerk.example.com {
    reverse_proxy https://127.0.0.1:8080 {
        transport http {
            tls_trust_pool file /etc/caddy/stellwerk-backend.crt
            tls_server_name stellwerk.example.com
        }
    }
}
```

## Large uploads

Three sizes matter:

| What | Limit in Stellwerk | What the proxy must allow |
| --- | --- | --- |
| Attachments | `MAX_UPLOAD_MB`, 25 MB by default | The same, plus a little for the form data around the file. |
| Uploading a backup under *Settings → Backup* | 64 GB | The size of your largest backup, and enough time for the transfer. |
| Everything else (JSON requests) | 2 MB | Nothing to do. |

If you raise `MAX_UPLOAD_MB`, raise the limit of the proxy too. In nginx that is `client_max_body_size`. When the proxy refuses a file, the browser gets an error page of the proxy with status 413. When Stellwerk refuses it, the message is *The file is larger than {n} MB*.

If you do not want to open the proxy for very large bodies, copy a backup file into the backup folder on the host instead of uploading it. A file there appears in the list as long as it keeps its original name, see [Backup and restore](./backup-and-restore.md).

## Health checks through the proxy

`/healthz` and `/readyz` answer without signing in and are suited for the health check of a load balancer. See [Installation](./installation.md).

## Checking the result

1. Open `https://stellwerk.example.com`. The browser shows the certificate of the proxy, without a warning.
2. Sign in, then open *Audit log*. The entry of your sign-in shows your own address, not the one of the proxy.
3. Attach a file of a few megabytes to a record.

If one of these fails, see [Troubleshooting](./troubleshooting.md).
