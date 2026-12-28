# Access control

Access rules decide which networks may reach which part of the server, and through which reverse proxy. They sit in front of everything else: a request that the rules refuse never gets to the sign-in page, the API or a personal link. You set them under *Settings*, *Access*.

Roles and permissions answer "what may this person do". Access rules answer "may this request get in at all". Both apply: someone inside an allowed network still signs in and still needs the permission.

Typical uses:

- The web app only from the office network and the VPN.
- API tokens and MCP only from the servers that run your scripts and assistants.
- From the internet, through the proxy in the DMZ, nothing but the personal links that suppliers get by mail.
- SCIM only from the addresses of your identity provider.

## How a request is judged

For every request the server works out three things, then reads the rules.

| Question | Answer | Where it comes from |
| --- | --- | --- |
| How did it arrive? | Directly, or through one of your reverse proxies | The address the connection comes from, compared with the list under *Reverse proxies* |
| Who is the client? | One IP address | The connection itself, or the `X-Forwarded-For` header if a listed proxy wrote it |
| What is it for? | One area, see below | The path of the request, and whether it carries an API token |

The rules are then read from top to bottom. The first rule that is switched on and matches all three decides: *Allow* or *Refuse*. The rules after it are not looked at. If no rule matches, the setting below the list decides (*A request that no rule matches is* allowed or refused).

A refused request gets status 403. A browser sees a short page that says the site is not available from this network. API, MCP and SCIM clients get `{ "error": "Access from this network is not allowed" }`.

## Areas

A rule opens or closes one or more areas. A rule without an area covers all of them.

| Area | What belongs to it |
| --- | --- |
| *Web app* | The site people sign in to: the pages, sign-in with password or single sign-on, and every API call the browser makes with its session. Includes this documentation. |
| *REST API* | Calls to `/api/...` that carry an API token (`Authorization: Bearer ...`). |
| *MCP* | The Model Context Protocol endpoint at `/mcp`. |
| *SCIM* | Provisioning at `/scim/v2`. |
| *API reference* | The Swagger page at `/api/docs` and the OpenAPI document at `/api/openapi.json`. |
| *Personal links* | What the links in mails open without an account: forms to fill in and sign (`/f/...`) and policies to confirm (`/a/...`), with the calls those pages make. |
| *Health checks* | `/healthz` and `/readyz`. |

Two details follow from how the web app is built:

- The scripts, styles and images of the web app, and the public branding (name, logo, colour), are needed by both the web app and the personal links. They are open to any request that may reach *Web app* or *Personal links*. They hold no data.
- The health check of the container itself connects from inside the container and always works, whatever the rules say. Health checks from other machines follow the rules.

> [!NOTE]
> *REST API* and *Web app* are told apart by the token. A network that may use the web app but not the REST API can sign in and work in the browser, but a script with an API token is refused from there.

## Reverse proxies

List every reverse proxy that stands in front of the server under *Reverse proxies*: a name and the addresses its connections come from, single addresses or ranges.

This does two things.

**The client address becomes trustworthy.** A proxy passes the address of the real client in the `X-Forwarded-For` header. Anyone can write that header, so the server believes it only when the connection comes from a listed proxy. Going back from the connection, the first address that is not one of your proxies is taken as the client. A request that reaches the server directly with a forged header is judged by its real address.

**Rules can tell the ways in apart.** Each rule says how the request must arrive: *Directly*, through one or several named proxies, or *Any way*. That is how an internal proxy can open everything while the one in the DMZ opens only the personal links, even if both forward requests from the same client ranges.

> [!WARNING]
> The older `TRUST_PROXY=true` setting believes `X-Forwarded-For` from every connection. As soon as at least one proxy is listed here, that setting is ignored and only the listed proxies are believed. If you use access rules behind a proxy, list the proxy. Otherwise whoever can reach the server directly can pretend to have any address.

The client address worked out here is also the one that shows up in the audit log and on sessions.

If you are unsure what the server sees, look at the top of the *Access* tab. It shows the address your own request came from, the proxy it came through, and warns if a forwarding header was sent but not believed.

## Networks

A network is a named set of client addresses: `10.0.0.0/8`, `192.168.10.0/24`, a single address such as `203.0.113.7`, or IPv6 such as `2001:db8::/32`. Several entries are separated by commas. Rules refer to networks by name, so a change of a range is made in one place.

A rule can name several networks: it matches if the client is in any of them. A rule without a network matches every address.

## Rules

Each rule has:

| Part | Meaning |
| --- | --- |
| Switch | A rule that is switched off is skipped. Useful for trying things out. |
| Name | Shown in the test, in the list of refused requests and in the log. |
| *Allow* or *Refuse* | What happens to a request that matches. |
| *Arrives* | *Any way*, *Directly*, or through the proxies you pick. |
| *From* | *Any address*, or the networks you pick. |
| *Reaches* | *Everything*, or the areas you pick. |

Use the arrows to change the order. Order matters, because the first match decides: put the narrow rules above the wide ones.

There are two ways to build a rule set:

- **Closed by default.** Set *A request that no rule matches is* to *refused* and write *Allow* rules for what you want open. This is the safer way: something you forgot stays closed.
- **Open by default.** Leave it at *allowed* and write *Refuse* rules for what you want closed. Simpler when you only want to take one thing away, for example MCP from outside.

## Examples

### Internal use, personal links from the internet

The server is reached two ways: employees connect through an internal proxy, and a second proxy in the DMZ publishes the server to the internet.

Reverse proxies:

| Name | Addresses |
| --- | --- |
| Internal proxy | `10.0.0.5` |
| DMZ proxy | `172.16.0.9` |

Networks:

| Name | Ranges |
| --- | --- |
| Office and VPN | `10.0.0.0/8` |
| Automation servers | `10.20.30.0/28` |

Rules, with unmatched requests *refused*:

| # | Name | Action | Arrives | From | Reaches |
| --- | --- | --- | --- | --- | --- |
| 1 | Staff use the web app | Allow | Internal proxy | Office and VPN | Web app, API reference |
| 2 | Scripts and assistants | Allow | Internal proxy | Automation servers | REST API, MCP |
| 3 | Suppliers answer from anywhere | Allow | DMZ proxy | Any address | Personal links |

A supplier who opens the link from a mail gets the form. The same person trying the address of the sign-in page through the DMZ gets the "not available" page. A token that leaks is of no use outside the automation servers.

### Only close MCP and the API reference from outside

Unmatched requests stay *allowed*.

| # | Name | Action | Arrives | From | Reaches |
| --- | --- | --- | --- | --- | --- |
| 1 | Inside may do everything | Allow | Any way | Office and VPN | Everything |
| 2 | No MCP or API reference from elsewhere | Refuse | Any way | Any address | MCP, API reference |

Rule 1 comes first, so requests from inside never get to rule 2.

### SCIM only from the identity provider

Add a network with the addresses your identity provider provisions from, then:

| # | Name | Action | Arrives | From | Reaches |
| --- | --- | --- | --- | --- | --- |
| 1 | Provisioning | Allow | Any way | Identity provider | SCIM |
| 2 | Nobody else provisions | Refuse | Any way | Any address | SCIM |

### No proxy at all

If clients connect straight to the server, leave *Reverse proxies* empty. Every request then counts as *Directly*, and rules work with networks alone.

## Setting it up safely

1. List your reverse proxies and save. Check at the top of the tab that your own address and proxy are shown as you expect.
2. Add the networks.
3. Write the rules, with the switch at the top of the tab still off.
4. Use *Try an address* for a few clients: one from each network, one from outside, each way they can arrive. The table shows for every area whether the request would be allowed and which rule decides. It works with the rules as they are on the screen, saved or not.
5. Switch the rules on and save.

Saving refuses rules that would shut out your own connection, and tells you which rule would do it. Add a rule that allows your own network first.

Changes to the rules are written to the [audit log](./audit-log.md) as `access.updated`, with the complete rule set.

## Seeing what was refused

*Refused lately* at the bottom of the tab lists the last 50 refused requests since the server started: time, client address, proxy, area, request and the rule that decided. Tokens of personal links are cut off. Every refusal is also written to the server log at level `warn` with the message `Refused by the access rules`.

Use this list when someone reports that they cannot get in: their address and the rule that stopped them are there.

## If you are locked out

Saving protects the connection you are on, but not the one you use tomorrow. If the rules shut you out, for example after a change of your own network, there are two ways back in. Neither deletes the rules.

Switch the rules off from inside the container, then restart it:

```bash
docker exec -it stellwerk node server/dist/cli.js access-off
```

```bash
docker restart stellwerk
```

Or start the container with the environment variable `ACCESS_CONTROL=off`. While it is set, the rules are not enforced and the *Access* tab says so. Correct the rules, then remove the variable.

See also [Command line](../install/command-line.md).

## Through the API

The rules are part of the settings: read them with `GET /api/admin/settings` and change them with `PUT /api/admin/settings` (the `access` object). Proxies, networks and rules are lists, and each list is replaced as a whole: one that is left out stays as it is, and anything but a list in its place is refused. An action (`action` of a rule, `defaultAction`) is `allow` or `deny` in lower case and `enabled` is `true` or `false`: a rule that leaves `action` out allows, one that leaves `enabled` out is switched on, and any other value, such as `Deny` or `"no"`, is refused. `GET /api/admin/access` returns how the request arrived and the refused requests. `POST /api/admin/access/test` tries an address (`ip`, and `via` with the id of a proxy for a request that comes through one): against the saved rules, or against rules sent along as `access`, which are not saved by it. The answer says for every area what would happen once the rules are switched on. All of these need the `admin.settings` permission. The shapes are in the [API reference](../developers/api.md).

## What access rules do not do

- They do not replace a firewall. Requests still reach the server and are answered with 403. Close ports at the network level where you can.
- They work with addresses, not with people. Who may do what after signing in is set with [roles](./users-groups-roles.md).
- They do not see behind a proxy that is not listed. Everyone behind such a proxy looks like one client: the proxy.
