# Development

How to run Stellwerk from source, how the code is laid out, and how the documentation is built.

## Running from source

You need Node.js 22 or newer.

```bash
npm install
```

Start the server with example data. It listens on `https://localhost:8080` with a self-signed certificate:

```bash
ADMIN_PASSWORD=dev-password-123 SEED_DEMO=true npm run dev:server
```

Start the web app in a second terminal:

```bash
npm run dev:web
```

The web app runs on `http://localhost:5173` and proxies `/api`, `/scim` and `/mcp` to the server. The proxy does not check the self-signed certificate. Sign in as `admin@example.com` with the password you set.

## Checks

```bash
npm test
```

```bash
npm run typecheck
```

```bash
npm run build
```

The tests start the server in memory against an empty database per test file, so they need nothing else running. Continuous integration runs all three, then builds the container and starts it once.

## Layout

| Path | Content |
| --- | --- |
| `server/` | The API: Fastify, SQLite, TypeScript |
| `server/src/modules.ts` | The registers. Validation, the API description, the MCP tools and the screens are derived from this file, so a new field or register is a change in one place. |
| `server/src/routes/` | HTTP routes by topic |
| `server/src/services/` | The logic behind them |
| `server/src/openapi.ts` | The OpenAPI description. A test fails when a route is missing from it. |
| `server/src/mcp.ts` | The MCP endpoint and its tools |
| `server/src/access.ts`, `server/src/services/acl.ts` | The access rules: the request hook, and the rule logic |
| `server/test/` | Tests |
| `web/` | The web app: React, Vite, Tailwind |
| `docs/` | This documentation |

### Adding an API route

1. Add the route in `server/src/routes/`, with the permission check (`need(req, 'permission')`).
2. Describe it in `server/src/openapi.ts`. The test `server/test/openapi.test.ts` compares the description with the registered routes in both directions.
3. Add a test.

## Documentation

The pages under `docs/` are plain Markdown and are published twice from the same files:

- inside the web app, under *Documentation*, built into the web app at build time,
- on GitHub Pages, as a VitePress site, by the workflow `.github/workflows/docs.yml` on every push to `main` that touches `docs/`.

`docs/nav.json` holds the sections and the order of the pages for both. A page's title is its first heading.

To add a page, create the Markdown file and add its path to `docs/nav.json`. Keep to what both renderers understand: headings, lists, tables, fenced code, links, images, and notes written as `> [!NOTE]`, `> [!TIP]` or `> [!WARNING]`. Link to other pages with relative paths that end in `.md`.

To preview the GitHub Pages site:

```bash
npx vitepress@1.6.4 dev docs
```

## Releases

Pushing a tag such as `v1.2.3` runs the tests, builds the image for amd64 and arm64, pushes it to `ghcr.io/eliasthecactus/stellwerk` and creates a GitHub release.
