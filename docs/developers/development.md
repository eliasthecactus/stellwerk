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

```bash
npm run lint
```

```bash
npm run format:check
```

The tests start the server in memory against an empty database per test file, so they need nothing else running. Continuous integration runs all five, then the [browser tests](#browser-tests), and builds the container and starts it once.

### Linting

The linter is [Oxlint](https://oxc.rs/docs/guide/usage/linter) with type information, configured in `.oxlintrc.json`. It reads types with the TypeScript 7 compiler the project builds with, so it finds a promise nobody waits for.

| Level | Meaning |
| --- | --- |
| Error | Stops continuous integration. `npm run lint` shows only these. |
| Warning | Known debt, listed in the configuration with its reason. `npm run lint:all` shows these too, and so does an editor with the Oxc extension. |

`any` is an error everywhere except in tests, which read answers of any shape. A database row comes from `server/src/rows.ts`, a request has the types of the schema of its route, and an answer is described in `server/src/shared.ts` for both sides. Anything else is `unknown` until it is read. That goes for the tools in `server/src/mcp.ts` too: nothing checks what an assistant sends against the schema it was given, so a tool reads each argument before it uses it.

A promise that is started and left alone on purpose is marked with `void`, as in `void qc.invalidateQueries(...)`. To switch a rule off for one line, write the reason next to it:

```ts
// oxlint-disable-next-line unicorn/no-invalid-fetch-options -- a body is only ever passed together with POST
```

### Formatting

[Prettier](https://prettier.io) formats the code at 120 columns, configured in `.prettierrc.json`. Markdown is left alone.

```bash
npm run format
```

The commit that formatted the whole repository is listed in `.git-blame-ignore-revs`. GitHub leaves it out of the blame view on its own. For `git blame` on your machine, set it once:

```bash
git config blame.ignoreRevsFile .git-blame-ignore-revs
```

### Browser tests

The browser tests drive the built application in Chromium and in WebKit, the engine of Safari, with [Playwright](https://playwright.dev). They start a server of their own on port 8491, with the example data in a data folder that is removed afterwards. A running installation is not touched.

Download the two browsers once:

```bash
npx playwright install chromium webkit
```

Then build and run:

```bash
npm run e2e
```

| To | Run |
| --- | --- |
| Use one browser | `npm run e2e -- --project=chromium` |
| Run one file without building again | `npx playwright test e2e/records.spec.ts` |
| Watch the browser | `npx playwright test --headed`, or `--ui` to step through |
| Use the Chrome that is installed instead of the download | `E2E_CHANNEL=chrome npx playwright test --project=chromium` |
| Use another port | `E2E_PORT=9000 npm run e2e` |

A failed test leaves a trace in `e2e/results`, which replays it step by step: `npx playwright show-trace e2e/results/<test>/trace.zip`. Continuous integration attaches the traces to the run as `browser-test-traces`.

| File in `e2e/` | Covers |
| --- | --- |
| `sign-in.spec.ts` | Signing in through the page, landing on the page asked for, signing out |
| `records.spec.ts` | Creating, editing and linking a risk |
| `people-field.spec.ts` | A person picked in a form field stays picked (the Safari bug of 0.37.2) |
| `navigation.spec.ts` | A closed navigation section stays closed when another is opened (0.36.1), and what was opened by hand is kept |
| `policy-approval.spec.ts` | A policy from draft to published, approved by a second person |
| `print.spec.ts` | What a plan and an earlier version of a policy show on paper |
| `templates.spec.ts` | Searching the library, making a draft, and comparing it with a newer version |
| `public-form.spec.ts` | A supplier fills in, signs and submits a form without an account |
| `language.spec.ts` | Switching to German |
| `error-card.spec.ts` | The card for a page that fails to render, and for a tab from before an update |
| `accessibility.spec.ts` | An [axe](https://github.com/dequelabs/axe-core) scan of every page, in the light and in the dark theme. A finding rated serious or critical fails. |

The accessibility scan opens every page a signed-in administrator can reach, a list and a record of each register, each tab of the settings, and the three pages for people without an account. It runs in Chromium only, because what axe reads hardly depends on the engine and two hundred pages take a few minutes. It does not open what is behind a click (a dialog, a menu, a tab without an address of its own), and it reads each page at one window size. A new page is one line in the list at the top of `accessibility.spec.ts`. A rule that is left out for a page stands there with its reason (`except`). At present there is none.

When you add a test:

- Start from a session, `test.use({ storageState: SESSION.admin })`. Signing in is limited to ten attempts in five minutes, so only the set-up and `sign-in.spec.ts` do it.
- Make the records the test needs, with `createRecord` and a title from `unique()`. All tests and both browsers share one server and run one after the other, and the example data belongs to all of them.
- Put back what you change for a user, the language for example, in `test.afterEach`.
- The administrator's password is made for each run. Nothing that could open an installation belongs in the repository.

The integrations (Microsoft 365, d.3, TOPdesk, Tenable) and mail are not exercised.

## Layout

| Path | Content |
| --- | --- |
| `server/` | The API: Fastify, SQLite, TypeScript |
| `server/src/modules.ts` | The registers. Validation, the API description, the MCP tools and the screens are derived from this file, so a new field or register is a change in one place. |
| `server/src/db.ts`, `server/src/rows.ts` | The database: the tables with their migrations, and the type of a row of each table, written from the tables |
| `server/src/routes/` | HTTP routes by topic |
| `server/src/services/` | The logic behind them |
| `server/src/schemas.ts`, `server/src/validation.ts` | What a route expects: the pieces of a schema that more than one route uses, and the check of a request against the schema of its route |
| `server/src/openapi.ts` | The OpenAPI description: every operation is written from the schema of its route. What is said once for all of them is here: the groups, how to sign in, and the shapes more than one route answers with. A test fails when a route is missing from it. |
| `server/src/shared.ts` | What the API answers with, as types that the server and the web app both read: a change to an answer is a type error where a page uses it. Types only, and no import of its own, because the web app reads it too. |
| `server/src/mcp.ts` | The MCP endpoint and its tools |
| `server/src/access.ts`, `server/src/services/acl.ts` | The access rules: the request hook, and the rule logic |
| `server/test/` | Tests |
| `e2e/`, `playwright.config.ts` | The browser tests |
| `web/` | The web app: React, Vite, Tailwind |
| `web/src/App.tsx` | The routes. Says which pages are part of the first download and which are fetched when opened. |
| `web/src/pages/` | One file per page or group of pages |
| `web/src/components/` | What more than one page shows |
| `docs/` | This documentation |

### Reading the database

`one<T>()` and `all<T>()` in `server/src/db.ts` return what a query selects, and the caller says what that is. Without a type the result is `unknown`, and nothing can be read from it.

- A whole row has the type of its table from `server/src/rows.ts`: `one<UserRow>('SELECT * FROM users WHERE id = ?', id)`.
- Some columns, a join or a count are built from those types: `Pick<UserRow, 'id' | 'name'>`, `KpiRow & { owner_name: string | null }`, `{ n: number }`. A column that comes through a `LEFT JOIN` may be `null`.
- A column that holds JSON is text in the row. `parse<T>()` reads it, and `T` names what is inside.
- The fields of a record are of no known type, because a register defines them at run time. A caller names the fields it reads: `getRecord<{ valid_until?: string }>(id)`.

These types say what the code expects. Nothing compares them with the database when a row is read, so a type is as right as the query it was written for.

`rows.ts` is written by a program, not by hand. After a migration that adds, removes or changes a column, write it again:

```sh
npm run rows -w server
```

The test `server/test/rows.test.ts` builds the types from the tables as the migrations leave them and fails when the file differs, so a run that was forgotten shows in the checks.

### Days and moments

Moments are stored in UTC. Days are counted on the clock of the server (`TZ`): `server/src/day.ts` says which day it is, which day a stored moment fell on, and where a day begins and ends. The web app gets the time zone with the sign-in configuration and counts the same days with `web/src/day.ts`. Never cut a day out of a moment (`toISOString().slice(0, 10)`): that is the day in UTC, and a test refuses it.

### Adding an API route

1. Add the route in `server/src/routes/`, with the permission check (`need(req, 'permission')`).
2. Say in its `schema` what it takes. The schema is written with [TypeBox](https://github.com/sinclairzx81/typebox), and the pieces more than one route uses are in `server/src/schemas.ts`.
3. Add a test.

```ts
const NewView = Type.Object({
  module: Type.String({ description: 'The key of the register' }),
  name: Text(80),
  shared: Type.Optional(Type.Boolean()),
});

app.post('/api/views', { schema: { summary: 'Save a list view', body: NewView } }, async (req) => {
  const user = authed(req);
  const name = req.body.name.trim(); // text, checked, and typed from the schema
});
```

The schema is the one place that says what the route takes:

- The server checks every request against it before the handler runs, and answers 400 with a message that names the field: `name is required`, `shared must be true or false`. The words are those of `server/src/validation.ts`.
- `req.body`, `req.query` and `req.params` have the types of `body`, `querystring` and `params`. No cast is needed.
- The API reference is written from it: `summary` is the line the route is listed under, a `description` of a property is shown next to it, and `tags` names the group if the one worked out from the address does not fit. Nothing is added to `server/src/openapi.ts`.

What to know when writing one:

- A property the schema does not name is dropped before the handler sees the request. It is not refused, so a client that sends more keeps working.
- A body is taken as it was sent: `5` is not text. In a query and in an address everything arrives as text, so there `Type.Integer()` reads `20` as a number.
- Somebody who is not signed in gets 401 before the request is checked. A route for everybody says `security: everybody` in its schema (`[]`, from `schemas.ts`). A personal link takes its secret as `TokenParams`.
- The schema is checked before the handler looks whether the thing asked for exists, and before it looks at the permission (`need`). A request of the wrong kind for a record or a link that does not exist answers 400, a proper one 404. Somebody who is signed in without the permission gets 400 for a request of the wrong kind and 403 for a proper one: the message says no more than the API reference does.
- A permission that depends on what was sent, such as the register named in the body, is still checked in the handler, after the schema.
- A request without any body is read as an empty one (`{}`) where the body of the route requires nothing, so a call such as `POST …/snapshots` works with or without one. Where the body requires a property, the answer names the first: `name is required`. A body that is there and is no object is refused in both cases.
- `Text(max)` is text that must be there. Cutting off the spaces around it is the handler's part (`trim()`), which a schema cannot do. `Nullable(...)` is for a field the web app sends as `null` when somebody emptied it, and `Emptyable(...)` where empty text has emptied it so far as well. `Loose()` is text that may be left out or be `null`, `Ids(...)` a list of ids, and `OneOf(words, description)` one of a fixed list of words, which the answer to a wrong one then names.
- Two shapes that more than one part of the application takes are in `schemas.ts` as well: `audience` (the groups, users and people outside the organisation something goes to, as properties to put among those of a body) and `Reference` (a document or an object in another system). A route that makes something says `answers: created()`, so the API reference lists 201.
- A check with words of its own stays where it is, in the handler or in the service behind it, and the schema then only says the kind: the sign-in page sends an address as it was typed and gets `Enter an email address` for one that is none, so its schema says text, not `Email`. A backup schedule says `weekday` is a whole number, and the service goes on saying `weekday is 0 (Sunday) to 6`. Put the range into the `description`, so the API reference has it too.
- Before you make a value strict, look at what the route did with it so far and at the tests that hold it to that. A page size out of its range is capped, not refused, and a user is switched off by `false`, `0` or empty text alike: the schema names those kinds, and the handler reads them as before.
- A format (`email`, `date`, `date-time`) is defined in `server/src/validation.ts`. One that is not defined there stops the server at its start. A day is taken only if the calendar has it: the 30th of February is refused. `password`, as in `Password()`, checks nothing: it tells the API reference to hide what is typed.
- A part whose shape is decided while the server runs, such as the answers to a form somebody built, is `Type.Record(Type.String(), Type.Unknown())`: an object that keeps whatever it holds. The code behind the route checks it against the definition.
- A part that the code behind the route reads in its own, forgiving way and refuses in its own words is such an object too: the access rules to try take a list of addresses as a list or as text with commas, as saving them does. When `openapi.ts` describes the shape of that part once for all routes, the route names it next to its body, `shapes: { access: 'Access' }`, and the API reference shows that shape under the property. The check of the request does not look at `shapes`.
- A choice (`Type.Union`) between two objects, between an object and a free-form one, or between two lists of objects stops the server at its start. The check would drop what the first branch does not name before it tries the second. Say it as one object with the properties of both, and let the handler look at which belong together. A value or nothing, such as `Nullable(Type.Object(...))`, is fine, and so is any choice whose branches take different kinds of value.
- Objects put together with `Type.Intersect` stop the server at its start for the same reason: each part would drop what the other names, and a request would arrive empty without a word. Say them as one object: `Type.Object({ ...Paging.properties, search: Type.Optional(Type.String()) })`.
- In a query, every value is text and of a name given twice the last one counts, so a query is never refused for holding a list. A number with nothing after its `=`, such as `limit=`, is refused by `Type.Integer()`. Where a list read that as nothing given, `Nullable(Type.Integer())` still does.
- A parameter whose name is not fixed, such as the filter `f.<field>` of a list of records, is an entry under `patternProperties` of the query: what fits the pattern is kept, everything else is dropped as usual. Its `title` is the name the API reference lists it under.
- An id in an address is `IdParams`, or `IdOf('The id of the control, or its reference such as CTL-0001')` where the reference should say what it is the id of. `ModuleParams` and `RecordParams` are the `:module` and the `:module/:id` of a record. For a parameter called `module` the API reference lists the registers there are. The schema cannot: they are known only while the server runs.
- A route that takes a file names no `body`: a schema does not check a file, and the handler reads it with `req.file()`. It says `consumes: ['multipart/form-data']` instead, and the API reference shows the form with its part `file`.
- A value whose kind depends on what stands next to it cannot be said in the schema of the route: the value of an operation of a SCIM patch is text for a name and a list for the members. The schema says `Type.Unknown()` there, and the handler checks the value once it knows where it goes, with `problemWith(schema, { displayName: value })` from `server/src/validation.ts`: the same rules and the same words. Never read such a value with `String(...)`: an object becomes the text `[object Object]`.
- Provisioning (`routes/scim.ts`) is the one place that is not for a signed-in user and still not for everybody: it asks for a token of its own in a hook of its own, which runs before a request is checked, and it answers in the error format of SCIM. Its routes have schemas without a `summary`, so they stay out of the API reference.
- Answers get no schema. The server would drop every property of an answer that the schema does not name, without a word. What a route answers with can be said for the reader of the API reference alone, in `answers`: `answers: { 302: 'Redirect' }`, or `{ 200: { description: 'Token', schema: … } }` to show a shape. The server neither checks an answer against it nor cuts anything from one. Left out, the reference says "Result". `shape('Record')` stands for a shape that `openapi.ts` describes once for all routes, and `produces: ['text/csv']` says that the answer is a file of that kind.

No route is described by hand: `server/src/openapi.ts` holds no operation of its own. The test `server/test/openapi.test.ts` compares the description with the registered routes in both directions, fails when a route under `/api/` has no `summary`, and fails when the description shows a body for a route whose schema names none.

### Adding a page

1. Write the page in `web/src/pages/` and give it a route in `web/src/App.tsx`.
2. Register it there with `lazy()`, as the others are. The browser then fetches it when somebody opens it. Only sign-in, the dashboard, My work, the registers and a record are part of the first download, because almost every visit opens one of them.
3. A piece that an always-loaded page shows as well, such as a tile on the dashboard or a card on a record, belongs in `web/src/components/`. If the dashboard imports it from the file of a page, that whole page is part of the first download again. The test `web/src/first-download.test.ts` fails and names both files. A type is imported with `import type`, which the build removes.
4. Add the German texts to `web/src/i18n.de.ts`. A test fails when one is missing.
5. Describe what the page reads from the API in `server/src/shared.ts`, let the server answer with that type, and read it with `api<TheType>('/api/…')`. An answer that is not described is `unknown` in the browser: `api('/api/…')` without a type hands back something no field can be read from, so the type check stops a page that reads one. The fields of a record are open in the same way, because a register's fields are set at run time: a card that is only drawn for one register says which fields it reads with `recOf<{ last_tested: string }>(rec)` from `web/src/api.ts`.
6. A page that edits one place of a larger value by its name, as the settings do with `mail.smtp.host`, takes the types from `web/src/paths.ts`: `Path<T>` is every place of a value, `At<T, P>` what is there, and `withAt` a copy with that place changed. A place that does not exist, or a value that does not fit it, is then a type error.

The build prints the size of every file and warns above 600 kB. React, the router and the query cache are in a file of their own (`vendor`), which keeps its name as long as those libraries stay the same, so browsers do not fetch it again after an update.

After that, `web/scripts/precompress.mjs` writes a Brotli and a gzip copy next to every text file of 1 kB or more (`index.js.br`, `index.js.gz`). The server sends the copy a browser accepts, so it compresses nothing while a request waits. A file the server finds without copies, such as one from a build made with `vite build` alone, is sent as it is. Answers of the API are not compressed, see the comment in `server/src/app.ts`.

The one exception is `GET /api/meta`, the definitions the web app reads at every start. It is sent with `sendShared` (`server/src/http.ts`): compressed, and with an `ETag`, so a browser that has the answer is told `304` instead of getting it again. That is right only for an answer that is the same for everybody who may have it and holds nothing a request chose. Use `sendShared` for another route only if both are true, and keep them true for `/api/meta`: `server/test/shared-answer.test.ts` checks both.

## Documentation

The pages under `docs/` are plain Markdown and are published twice from the same files:

- inside the web app, under *Documentation*, built into the web app at build time,
- on GitHub Pages, as a VitePress site, by the workflow `.github/workflows/docs.yml` on every push to `main` that touches `docs/`. This needs one setting in the repository, made once: *Settings*, *Pages*, *Source*: *GitHub Actions*.

`docs/nav.json` holds the sections and the order of the pages for both. A page's title is its first heading.

To add a page, create the Markdown file and add its path to `docs/nav.json`. Keep to what both renderers understand: headings, lists, tables, fenced code, links, images, and notes written as `> [!NOTE]`, `> [!TIP]` or `> [!WARNING]`. Link to other pages with relative paths that end in `.md`.

To preview the GitHub Pages site:

```bash
npx vitepress@1.6.4 dev docs
```

## Templates

The [template library](../guide/templates.md) comes from the repository [stellwerk-templates](https://github.com/eliasthecactus/stellwerk-templates), which has its own checks and says how to contribute. In this repository:

| Place | What it is |
| --- | --- |
| `server/templates.json` | The library each release brings along, as the other repository publishes it. Not edited here |
| `server/src/services/template-key.ts` | The public keys a library may be signed with. Without one, no newer library can be loaded |
| `server/src/services/templates.ts` | Search, drafts, comparison, and looking for a newer library |
| `server/src/services/merge.ts` | Brings two changes to one text together, line by line |

A template can fill only fields that belong to the content of a controlled register. One that names a field, a choice or a register this version does not have is left out, so a library may be newer than the server.

## Releases

A release is a version number, a section in the changelog and a tag:

1. Set the version in the three `package.json` files and the lock file with one command:

   ```bash
   npm run bump -- 1.2.3
   ```

2. In `CHANGELOG.md`, put what is under *Unreleased* under a new heading `## 1.2.3 - 2026-12-31` (the date of the release). `npm test` fails while the version has no section.
3. Take the newest [templates](../guide/templates.md) along, if there are any, and look at the difference before you commit it:

   ```bash
   curl -fsS https://eliasthecactus.github.io/stellwerk-templates/templates.json -o server/templates.json
   ```

   `npm test` makes a record from each of them in both languages.
4. Commit everything, tag the commit `v1.2.3` and push the tag.

The tag starts the release workflow. It runs the checks of every pull request, the scan of the image for known vulnerabilities and the container smoke test included. Then it takes the notes of the release from the section of the version in the changelog; when there is none it stops there, before anything is built or pushed. A pre-release such as `v1.2.3-rc.1` needs a section of its own too. Last, it builds the image for amd64 and arm64 with an SBOM and its provenance, pushes it to `ghcr.io/eliasthecactus/stellwerk`, scans it for known vulnerabilities, signs it and creates the GitHub release with these notes. [Security](../install/security.md) shows how to verify the signature.
