# Plan: closing the ISMS gaps

Status: decisions taken (Part G, 21.12.2026). Release 0.27 (sealed decisions, ISMS-wide checks, new relations, exceptions, context and scope) is committed (PR #4). Releases 0.28 (document control), 0.29 (risk method B.1 and 2a, threat catalogue 2b), 0.30 (data protection, item 3; protection needs that flow, 2c) 0.31 (business continuity plans and exercises, item 10) 0.32 (campaign engine B.3, training item 4, access reviews item 7) and 0.33 (vulnerability management item 6: register, findings by hand and by CSV, NVD, CISA KEV and EPSS) are implemented and not committed. 0.34 (Tenable VM and Tenable Security Center import, item 6) is implemented and not committed; it was built against the Tenable API documentation of 21.12.2026 and tested against a stand-in, not against a real tenant. In 0.34 the Tenable asset reference is searched among the hosts the imports have seen, not in Tenable itself; VM's "Save and test" uses GET /session and falls back to the permissions of the key's own user. In 0.33 the CSV import has no column mapping of its own: it knows English and German header names. In 0.32 a training is tracked, not played; phishing results come from Microsoft Defender or CSV and are kept as counts unless per-person results are switched on; access reviews take their accounts from Entra ID (group or enterprise application), an HTTP connection, a CSV or the last review, may go to line managers and to reviewers outside the organisation, and do not remove accounts themselves (removals are tasks). In 0.31 the exercise kind "Real event" counts as an exercise, and the verdict needs an exercise that measured the recovery time: a tabletop alone leaves a process untested. What 0.28 and 0.29 had left out is done in the same uncommitted work: approval by one or all approvers per document type, the d.3 states that count as released (Settings, Documents), `policy_versions` renamed to `document_versions`, reports and the SoA naming the version in force, and the threat codes as a column of the risk table. The version number is still 0.26.3. Written against version 0.26.3.

This plan covers nine gaps found in a review of Stellwerk against ISO/IEC 27001:2022, NIS 2 and the Swiss Data Protection Act (DSG):

| # | Gap | Size |
| --- | --- | --- |
| 1 | Context and scope: issues, interested parties, legal, regulatory and contractual obligations | M |
| 2 | Configurable risk method: own scales, threat and weakness catalogue, protection needs that flow from processes and assets to risks | L |
| 3 | Data protection: register of processing activities, data protection impact assessment (DPIA) | M |
| 4 | Awareness and training: courses, assignments, completion, phishing simulations | L |
| 5 | Exceptions to policies and controls, with approver and expiry | S |
| 6 | Vulnerability management: register, Tenable import, manual entry, NVD, CISA KEV and EPSS lookup, remediation deadlines | L |
| 7 | Access review campaigns | M |
| 8 | Document control: draft, review, approve, publish, with a sealed approval and a frozen published version | M |
| 10 | Business continuity and disaster recovery plans, and exercises that prove recovery time and data loss objectives | M |

Gaps 9 (organisational units) and 11 (asset sync) are not part of this plan.

The d.3 work that runs at the same time (re-checking d.3 references, a d.3 document as the source of a policy, d.3 documents as evidence) is not planned here. Where an item depends on it, this plan says so.

Sizes: S is a few days, M is one to two weeks, L is two to four weeks, for one developer who knows the code base. They include tests and documentation.

---

## Part A: how Stellwerk is extended today

Every item below follows the same paths. They are listed once here so the items can refer to them.

### A.1 A new built-in register

1. Add a `ModuleDef` to the `builtin` list in `server/src/modules.ts`: key, unique prefix, icon (from the list in `customize.ts`), group (`register`, `assurance` or `work`), labels in English and German, statuses with colours, closed statuses, fields, and an optional `compute`.
2. The REST API, validation, list views, record pages, CSV import, bulk edit, saved views, workflows (triggers and conditions), the MCP tools `list_modules`, `search_records`, `create_record` and `update_record`, the OpenAPI document and the KPI source `records` pick the register up without further work.
3. Rights: new installations get them through the role definitions in `seed.ts`. Existing installations need a one-time step like `rights-0.21` in `seed.ts` that adds `<module>.*` to *ISMS Manager*, read, create and update to *Contributor*, and read to *Auditor*.
4. Gap checks: add a function to `RULES` in `server/src/services/checks.ts`. The general checks (no owner, overdue `review_date` or `due_date`, required fields empty) apply on their own.
5. Reminders: a date field named `due_date`, `review_date`, `valid_until` or `contract_end` is covered by `reminders.ts` (`DUE_FIELDS`) without more work.
6. A panel on the record page that the generic form cannot show: a card in `web/src/components/RecordPanels.tsx`, placed in `web/src/pages/RecordDetail.tsx` with `mod.key === '...'` (like `RiskAcceptanceCard` and `DeadlinesCard`).
7. Demo data in `seed.ts` (only with `SEED_DEMO=true`).
8. Report modules: a stat tile is a `case` in `reportData.ts` (like `risks_open`), plus the choice in `web/src/pages/ReportTypeEditor.tsx`.

### A.2 Tables that are not records

Migrations are an array in `server/src/db.ts`. Each release appends one string and never changes an earlier one. `SCHEMA_VERSION` is the length of the array; a backup from a newer schema cannot be restored. Every item that needs tables adds one entry.

### A.3 New routes

New routes go in a file under `server/src/routes/` and must be described in `server/src/openapi.ts`. `server/test/openapi.test.ts` fails if a route is missing there.

### A.4 Documentation

Each item gets a page under `docs/guide/` (or `docs/admin/` for connections), an entry in `docs/nav.json`, and a line in the feature list in `README.md`. `server/test/docs.test.ts` checks that every page is listed once, has one title and links only to what exists.

### A.5 Tests

One test file per item in `server/test/` (pattern of `isms.test.ts`: `setup()` from `helpers.ts`, then API calls as administrator and as a role with fewer rights). Outbound calls (Tenable, NVD, Graph) are tested against a local stub server, as `integrations.test.ts` does for TOPdesk and d.3.

---

## Part B: decisions shared by several items

These are worth deciding before the items, because three or more items depend on each one.

### B.1 Scales are data, not code (items 2, 3, 10)

Today the `rating` field type is fixed to 1 to 5 (`validateData` in `modules.ts`), the risk score is likelihood × impact, and the colour bands are written into the code in at least these places:

| Place | What is fixed |
| --- | --- |
| `server/src/services/checks.ts:56`, `:58` | "high" means score ≥ 15 |
| `server/src/services/reportData.ts:467` | `risks_high` means residual score ≥ 15 |
| `web/src/components/fields.tsx:17`, `:29`, `:63` | colour bands 15, 10, 5 and five rating dots |
| `web/src/pages/Dashboard.tsx:22`, `:32` | heat map 5 × 5, colour bands |
| `web/src/report/model.ts:71`, `:72` | colour bands 15, 8, 4 (different from the dashboard) |
| `web/src/report/render.tsx:155`, `web/src/report/pptx.ts:132` | heat map 5 × 5 |
| `web/src/pages/AdminSettings.tsx:271` | appetite 0 to 25 |

**Decision:** add `risk.method` to the settings (`settings.ts`, merged over defaults like every other setting):

```ts
risk: {
  appetite: number;
  method: {
    likelihood: Level[];          // 3 to 6 levels
    impact: Level[];              // 3 to 6 levels
    impactDimensions: Dimension[]; // financial, operational, legal, reputation, people (texts per level)
    bands: Band[];                // score ranges with label and colour, low to high
    high: number;                 // the score from which a risk counts as high (today 15)
  };
  protection: { levels: Level[] }; // protection needs of assets, 3 to 5 levels
}
type Level = { value: number; label: Label; description: Label };
type Band = { min: number; label: Label; color: string };
type Dimension = { key: string; label: Label; levels: Label[] }; // one text per impact level
```

- The defaults are today's behaviour: five levels each, the bands the dashboard uses, `high: 15`. An installation that changes nothing sees no difference.
- `Field` gets an optional `scale: 'likelihood' | 'impact' | 'protection'`. `validateData` checks a `rating` with a scale against the number of levels of that scale, and a `rating` without one against 1 to 5 as today (custom fields keep working).
- The browser reads the scales from `GET /api/meta` (or the integrations call that already gives the interface what is switched on) and draws heat maps and dots from them. A shared helper `bandOf(score)` replaces the five copies of the colour logic. The report renderer and the PowerPoint export get the scales with the report data, so a published report keeps the scale it was made with.
- `checks.ts` and `reportData.ts` read `risk.method.high` instead of 15.
- **Changing the number of levels** when records exist needs a mapping (old value → new value). *Settings → Risk* shows how many records each change touches and refuses to save without a mapping. The mapping runs in one transaction, writes to the audit log, and recomputes scores. Risk acceptances (`risk_acceptances.score`) were given for an old score: after a rescale they are marked as no longer current, which the gap check already reports (`risk.acceptance_missing`). This is said in the confirmation.
- The scales and their descriptions go into a new report module "Risk method" (table of levels and bands), because auditors ask for the risk criteria (ISO 27001 6.1.2 a).

### B.2 One table for sealed decisions (items 3, 5, 7, 8, 10)

`risk_acceptances` (`riskAcceptance.ts`) already shows the pattern: a canonical statement, an HMAC seal (`hmac` from `crypto.js`), who decided and when, optional end date, revocation. Exceptions, document approvals, DPIA sign-off and access review decisions need the same.

**Decision:** a new table, used by all new items:

```sql
CREATE TABLE decisions (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL,            -- exception.approved, document.approved, dpia.signed, access_review.item, ...
  record_id TEXT REFERENCES records(id) ON DELETE CASCADE,
  subject_id TEXT,                                    -- e.g. a policy version or a campaign item
  statement TEXT NOT NULL, seal TEXT NOT NULL,
  decided_by TEXT REFERENCES users(id) ON DELETE SET NULL, decided_by_name TEXT NOT NULL, decided_at TEXT NOT NULL,
  valid_until TEXT, outcome TEXT NOT NULL,            -- approved, rejected, keep, remove, ...
  reason TEXT NOT NULL DEFAULT '', revoked_at TEXT, revoked_by TEXT
);
CREATE INDEX decisions_record ON decisions(record_id, kind, decided_at);
```

A service `services/decisions.ts` offers `seal(kind, statement)`, `verify(row)` and `revoke(...)`. The seal is `hmac(kind + ':' + statement)`, so a statement cannot be moved from one kind to another. `risk_acceptances` stays as it is; moving it into this table later is possible but not needed.

The record page gets one generic card "Decisions" that lists the sealed decisions of a record with a "seal valid" mark, like the risk acceptance card.

### B.3 One campaign engine (items 4 and 7, later 1 and 3)

Acknowledgement campaigns (`acknowledgements.ts`) already have everything a campaign needs: an audience of groups (also groups from Entra ID), users and external people (`cleanAudience`, `resolve`), personal links with a token hash, reminders, sealed answers, closing. But the tables are tied to a policy version (`ack_campaigns.policy_id`, `version_id NOT NULL`).

**Decision:** keep acknowledgement campaigns as they are (they work and have data), and build a second, generic engine next to them:

- Move `cleanAudience` and `resolve` from `acknowledgements.ts` into `services/audience.ts`. Acknowledgements import them from there. No change in behaviour.
- New tables:

```sql
CREATE TABLE campaigns (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL,                 -- training, access_review
  record_id TEXT REFERENCES records(id) ON DELETE CASCADE, -- the course, or the system under review
  title TEXT NOT NULL, message TEXT NOT NULL DEFAULT '', due_date TEXT, reminder_days INTEGER NOT NULL DEFAULT 7,
  audience TEXT NOT NULL DEFAULT '{}', follow_groups INTEGER NOT NULL DEFAULT 1, options TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active', created_by TEXT, created_at TEXT NOT NULL, closed_at TEXT, evidence_id TEXT
);
CREATE TABLE campaign_items (
  id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL, name TEXT NOT NULL DEFAULT '', email TEXT COLLATE NOCASE,
  subject TEXT NOT NULL DEFAULT '{}',       -- training: nothing; access review: the account and its rights
  reviewer_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  token_hash TEXT UNIQUE, status TEXT NOT NULL DEFAULT 'pending',
  result TEXT NOT NULL DEFAULT '{}', decision_id TEXT REFERENCES decisions(id),
  sent_at TEXT, reminded_at TEXT, reminders INTEGER NOT NULL DEFAULT 0, done_at TEXT
);
CREATE INDEX campaign_items_campaign ON campaign_items(campaign_id, status);
CREATE INDEX campaign_items_user ON campaign_items(user_id, status);
```

- `services/campaigns.ts` holds what is common: create, add people, send, remind (one job in `startScheduler` in `app.ts`, next to `acknowledgementHousekeeping`), close, list "mine". Each kind registers its handlers (what an item looks like, what "done" means, what closing produces).
- *My work* (`/work`, `GET /api/my-work`, type `MyWork` in `shared.ts`) gets one list "Campaigns" with open items of the current user, next to approvals and acknowledgements.
- Public links: `/c/:token` for people without an account, served like `/a/:token` and `/f/:token`, and under the access area `public` (`acl.ts`).

### B.4 Controlled documents (items 1, 8, 10)

Item 8 builds draft, review, approval and publication for policies. The ISMS scope (item 1) and continuity plans (item 10) need the same. **Decision:** build it as a capability that a register switches on with `controlled: true` on its `ModuleDef`, not as code for policies only. Details are in item 8.

### B.5 Checks across the whole ISMS (items 1, 3, 4, 6, 10)

`checks.ts` looks at one record at a time. Several new checks are about something that does not exist at all: "there is no approved scope", "nobody has done the yearly awareness training", "no processing activity is recorded". **Decision:** add `systemChecks(ctx)` that returns findings without a record. `checkAll` adds them under a pseudo register "ISMS". The gap page (`/gaps`) shows them first. The MCP tool `find_gaps` returns them too.

### B.6 New link relations

`RELATIONS` in `records.ts` is a fixed list. Add:

| Relation | From → to | Used by |
| --- | --- | --- |
| `threatens` | threat → risk | item 2 |
| `exempts` | exception → policy or control | item 5 |
| `covers` | continuity plan → BIA, training → control | items 4, 10 |
| `tests` | exercise → continuity plan | item 10 |

Each needs labels in `web/src/i18n.ts` and `i18n.de.ts`. Other links use the existing `related`, `affects`, `depends_on`, `provided_by`, `evidence_for`.

### B.7 Work that produces evidence (items 4, 7, 10)

`recordEvidence(controlId, input, actor)` in `assurance.ts` already makes an evidence record, links it with `evidence_for` and refreshes the assurance of the control. A closed training campaign, a closed access review and a finished exercise call it for the controls they are linked to. The evidence gets a description with the figures (completion rate, decisions, achieved recovery time) and the campaign report as an attachment. This is what makes the new features count on the dashboard and in the statement of applicability.

### B.8 Outbound connections (item 6, item 4 for Graph, item 7)

Rules that the existing integrations follow and the new ones must follow too:

- Settings under `integrations.<name>` in `settings.ts`. Secrets are added to `SECRET_PATHS`, so they are stored encrypted and shown as `********` (`maskedSettings`).
- Calls go through the helpers in `integrations.ts` (`getJson`: 20 second timeout, `redirect: 'error'`, clear error messages for 401, 403 and non-JSON). A POST variant `postJson` is needed for Tenable.
- Addresses are checked with `checkHost` from `requests.ts`, so link-local and cloud metadata addresses are never called.
- Certificates uploaded under *Settings → Certificates* apply to all outbound TLS (`certificates.ts`), which matters for an on-premises Tenable Security Center.
- *Save and test* per connection, as for d.3 and TOPdesk (`testIntegration`).
- Every import run is written to the audit log with counts, not with every row.

---

## Part C: the items

### Item 1: Context and scope

**Goal.** Record what the ISMS is about and who it is for, so clauses 4.1 to 4.3 can be shown, and keep the obligations the organisation must meet in one place with an owner.

**Requirements.** ISO 27001:2022 4.1 (issues), 4.2 (interested parties and their requirements, which of them the ISMS addresses), 4.3 (scope, interfaces, dependencies), 6.1.3 d (statement of applicability with justification), Annex A 5.31 (legal, statutory, regulatory and contractual requirements), 5.32 (intellectual property), 5.34 (privacy). NIS 2 article 21 requires an all-hazards approach; the scope shows which services are in it. DSG: obligations are the link from the DSG framework to the owners.

**Data model.** Three new built-in registers:

`context_issues`, prefix `ISS`, group `register`, icon `landmark`:

| Field | Type | Notes |
| --- | --- | --- |
| `kind` | select | internal, external (required, list) |
| `category` | select | political, economic, social, technological, legal, environmental, organisational, people (list) |
| `description` | textarea | |
| `effect` | textarea | How it affects the ISMS and its intended outcomes |
| `response` | textarea | What the ISMS does about it |
| `relevance` | select | low, medium, high, critical (`levels`) |
| `review_date` | date | list |

Statuses: `active`, `monitoring`, `closed` (closed: `closed`).

`interested_parties`, prefix `IPT`, icon `users`:

| Field | Type | Notes |
| --- | --- | --- |
| `kind` | select | customer, employee, management, shareholder, authority, regulator, supplier, partner, public, other |
| `needs` | textarea | Needs and expectations (4.2 b) |
| `addressed` | select | fully, partly, not addressed (4.2 c) |
| `how_addressed` | textarea | Through which controls, policies, contracts |
| `influence` | rating | 1 to 5 |
| `interest` | rating | 1 to 5 |
| `contact` | text | |
| `review_date` | date | |

Statuses: `active`, `inactive`.

`obligations`, prefix `OBL`, icon `gavel`:

| Field | Type | Notes |
| --- | --- | --- |
| `kind` | select | law, ordinance, regulation, contract, licence, standard, internal (required, list) |
| `jurisdiction` | text | e.g. CH, EU, Canton Zurich |
| `reference` | text | SR number, article, contract number (list) |
| `url` | url | Link to the source (fedlex, eur-lex) |
| `summary` | textarea | What it requires, in own words |
| `applies` | boolean | |
| `applicability_reason` | textarea | Why it does or does not apply |
| `framework_key` | text | Optional: the framework in Stellwerk that holds its requirements (e.g. `revdsg`, `nis2`) |
| `compliance` | select | compliant, partly compliant, not compliant, not assessed (list) |
| `last_assessed` | date | |
| `review_date` | date | |

Statuses: `identified`, `applicable`, `not_applicable`, `retired` (closed: `not_applicable`, `retired`).

Links: obligation `related` interested party (who imposes it), obligation `related` control or policy (how it is met), issue `affects` risk, contract obligations `provided_by` supplier.

**The scope.** The scope is one document, not a register. It becomes a new `doc_type` option `scope` in the policies register, so it is versioned and approved through item 8. Its content has a fixed outline (in scope, out of scope with reason, interfaces and dependencies, locations, links to the issues and interested parties), offered as a template when the type is chosen. Until item 8 ships, the scope is a policy record like any other.

**Server.**
- The registers through `modules.ts` (A.1).
- `framework_key`: validated on save in a small hook in `records.ts` (or a `validate` callback on `ModuleDef`, if B.4 introduces one) against `listFrameworks()`. The record page shows the coverage of that framework (`coverageOf`) on a card, so an obligation shows "DSG: 34 of 41 requirements rated, average 2.1".
- `systemChecks` (B.5):
  - no approved policy record of type `scope` (high)
  - no issues recorded (medium)
  - no interested parties recorded (medium)
  - no obligations recorded (medium)
- Per-record rules:
  - `obligation.not_assessed`: applies, but compliance is "not assessed" (medium)
  - `obligation.not_compliant`: applies and is not compliant, and no linked corrective action or risk (high)
  - `obligation.no_measure`: applies, and no control or policy is linked (low)
  - `party.not_addressed`: needs are "not addressed" and no reason in `how_addressed` (low)

**Web.**
- Registers appear in the menu by themselves.
- Card "Framework coverage" on obligations with a `framework_key`.
- Dashboard: one line "Context and scope" in the readiness block, using the system checks.

**Reports.**
- The management review report type (`reportTypes.ts`, key `management-review`) has free-text fields `changes` and `feedback`. Add record list modules filled from `context_issues` (changed in the period) and `interested_parties`, so the inputs of 9.3.2 b and c come from data.
- New built-in report type "Context of the organisation" (4.1 to 4.3): scope document, issues, interested parties, obligations.

**MCP / OpenAPI.** Covered by the registers. `isms_overview` (`mcp.ts`) adds counts of the three registers.

**Seed.**
- Demo data:
  - issues: shortage of skilled staff; cloud migration; DSG in force since 01.09.2023
  - interested parties: customers, FINMA or the canton as authority, employees, cyber insurer
  - obligations: DSG SR 235.1, DSV SR 235.11, NIS 2 for EU business, the ISG with its reporting duty, customer contracts with security annex
- Optionally a starter list of Swiss obligations that an administrator can import from the register's empty state, with titles in our own words and links to fedlex.

**Docs.** `docs/guide/context-and-scope.md`.

**Tests.**
- The registers exist with rights for the built-in roles, also after an upgrade (the rights seed).
- System checks fire and clear.
- `framework_key` is rejected when unknown.
- The management review shows issues and parties.

**Open questions.**
- Should obligations be able to point at single requirements of a framework (requirement IDs), or is the whole framework enough? Recommendation: whole framework first.
- Should a starter list of Swiss legal obligations ship? It needs upkeep when laws change.

**Size.** M.

---

### Item 2: Configurable risk method, threat and weakness catalogue, protection needs that flow

**Goal.** Let each organisation use its own risk criteria with written definitions, pick threats and weaknesses from a catalogue instead of typing them, and derive protection needs from the processes and data that use an asset, so that risk impact is not guessed.

**Requirements.** ISO 27001 6.1.2 a to e (risk criteria, consistent and comparable results, identification, analysis, evaluation), 8.2, A.5.9 (inventory), A.5.12 (classification). BSI standard 200-2 (protection needs, maximum principle) as the method many Swiss public bodies use; the IKT-Minimalstandard points to it.

**Part 2a: the scales.** As decided in B.1. Additionally:
- `risks.likelihood`, `risks.impact`, `risks.residual_likelihood`, `risks.residual_impact` get `scale: 'likelihood'` or `scale: 'impact'`.
- `assets.confidentiality`, `integrity` and `availability` get `scale: 'protection'`.
- The rating input shows the level label and, on hover, its description. For impact, a small table with one text per dimension (financial, operational and so on) helps people choose.
- *Settings → Risk* gets the editor: levels, descriptions, dimensions, bands with a live preview of the heat map.

**Part 2b: threat and weakness catalogue.** A built-in register, so it can be linked, filtered, imported and extended like everything else:

`threats`, prefix `THR`, group `register`, icon `bug`:

| Field | Type | Notes |
| --- | --- | --- |
| `kind` | select | threat, weakness (required, list) |
| `code` | text | e.g. G 0.18 (list) |
| `source` | select | BSI elementary threats, ISO 27005 Annex A examples, own (list) |
| `description` | textarea | |
| `affects_c`, `affects_i`, `affects_a` | boolean | Which protection goal it endangers (section "Protection goals") |
| `typical_controls` | text | Annex A controls that usually counter it, e.g. "5.7, 8.7" |

Statuses: `active`, `retired`.

- Seed: the BSI elementary threats (G 0.1 to G 0.47) as `threats` with short titles in our own words, the same way `catalogue.ts` treats standards ("short summaries in our own words"). Check the licence of the BSI texts before shipping any of the original wording. A short weakness list (missing patches, weak authentication, missing backup, single point of failure, lack of awareness, insecure configuration, missing logging) as `weakness`.
- A risk links threats with `threatens` (threat → risk) and weaknesses with `related`. The free-text fields `risks.threat` and `risks.vulnerability` stay for existing data and for cases the catalogue lacks. The risk page shows the linked catalogue entries above them.
- "Suggest controls": on a risk, the button reads `typical_controls` of the linked threats and offers to link those controls with `mitigates`. Same idea as `applySuggestions` in `frameworks.ts`.
- Check `risk.no_threat`: an assessed risk without a linked threat and with an empty `threat` field (low).

**Part 2c: protection needs that flow.** The direction follows BSI 200-2: business processes and the data they handle set the need; the assets they use inherit it (maximum principle); risks on an asset start from the asset's need.

| From | Link | To | What flows |
| --- | --- | --- | --- |
| BIA (process) | `depends_on` asset | asset | availability need from BIA criticality and RTO (mapping in settings, e.g. RTO ≤ 4 h → highest level) |
| Processing activity (item 3) | `depends_on` asset | asset | confidentiality need when sensitive personal data is processed; integrity per setting |
| Asset | `depends_on` asset | asset | all three, from the asset that depends on it (an application on a server) |
| Asset | `affects` risk | risk | the highest need of the affected protection goals as an impact floor |

- New computed fields on assets: `derived_confidentiality`, `derived_integrity`, `derived_availability`, and `derived_from` (text: which records set the value). They never overwrite the fields people set. The asset page shows "set: 2, derived: 4 (from BIA-0003 Payroll)" with a button that takes the derived value over.
- New computed field on risks: `impact_floor`. The impact input shows a warning when the chosen impact is below it.
- Service `services/protection.ts`:
  - Subscribes to `record.created`, `record.updated`, `record.deleted` and `link.changed` (`events.ts`).
  - Recomputes the affected assets, then their dependent assets (with a cycle guard and the `depth` in the event, like the workflow guard).
  - Stores the result through `updateRecord` with `systemActor`, in one transaction per event.
  - A full recompute runs at start and after a scale change, like `refreshAllControls` in `assurance.ts`.
  - Settings `protection.mapping`: BIA criticality → availability level, RTO thresholds → availability level, sensitive personal data → confidentiality level.
- Optional cumulation and distribution effects (BSI 200-2) are left to people: a field `protection_note` on assets for the reason when they set a value other than the derived one.
- Checks:
  - `asset.below_derived`: a set need is lower than the derived one, and `protection_note` is empty (medium).
  - `risk.impact_below_floor`: impact below `impact_floor` (low).

**Web.**
- Settings editor (2a).
- Rating input with labels.
- Heat maps from the scales.
- Asset card "Derived protection needs" with the explanation.
- Risk card "Threats and weaknesses" with a catalogue picker (search over `threats`), and "Suggest controls".

**Reports.**
- Module "Risk method" (B.1).
- The risk table module gets the threat codes as a column.
- A new module "Protection needs": assets with set and derived values.

**MCP.**
- `isms_overview` includes the scales, so an assistant writes "likelihood 4 (likely)" and not just a number.
- New tool `suggest_controls(risk)`.

**Migration.** None for data when the defaults are kept. The settings gain `risk.method` and `protection` with the defaults.

**Docs.** `docs/guide/risk-method.md` (new), updates to `docs/guide/registers.md` and the settings description.

**Tests.**
- Default scales give today's scores and bands (a snapshot test over the seed data).
- A 4 × 4 method validates 1 to 4 and refuses 5.
- A rescale with a mapping changes records and invalidates acceptances.
- Derived needs follow links and stop at cycles.
- A derived value never overwrites a set one.

**Open questions.**
- Score method: only likelihood × impact, or also a lookup matrix (each cell set by hand), which some methods use? Recommendation: product first, matrix as option later.
- Can the BSI elementary threats be shipped in their original German wording (licence of the IT-Grundschutz-Kompendium)? If not, own short titles with the code.
- Should a risk be allowed to have its own impact per dimension (financial 3, legal 5), with the highest counting? It is more precise but more input.

**Size.** L (2a: M, 2b: S, 2c: M).

---

### Item 3: Data protection: processing activities and DPIA

**Goal.** Keep the register of processing activities that the DSG and the GDPR require, decide per activity whether a DPIA is needed, and carry out the DPIA with a sealed sign-off.

**Requirements.**
- DSG (SR 235.1):
  - Art. 12: register of processing activities, for controllers and processors.
  - Art. 12 para. 5 with DSV Art. 24: exemption for fewer than 250 employees, unless sensitive data is processed on a large scale or there is high-risk profiling.
  - Art. 16 and 17: disclosure abroad.
  - Art. 22: DPIA.
  - Art. 23: prior consultation of the FDPIC.
  - Art. 7: privacy by design.
  - Art. 8: data security.
- GDPR: Art. 30, 35 and 36.
- ISO 27001 A.5.34.

The DSG framework (`REVDSG` in `catalogue.ts`) already rates the requirements. These registers are the operational side.

**Data model.**

`processing_activities`, prefix `PRA`, group `register`, icon `database`:

| Field | Type | Notes |
| --- | --- | --- |
| `role` | select | controller, joint controller, processor (required, list) |
| `controller` | text | Identity of the controller, when acting as processor |
| `purpose` | textarea | required |
| `legal_basis` | select | consent, contract, legal obligation, vital interest, public task, legitimate interest, not needed (DSG) |
| `data_subjects` | text | Categories, e.g. employees, customers, applicants |
| `data_categories` | textarea | Categories of personal data |
| `sensitive` | boolean | Sensitive personal data (DSG Art. 5 c) or special categories (GDPR Art. 9) |
| `profiling` | select | none, profiling, high-risk profiling |
| `scale` | select | small, medium, large |
| `recipients` | textarea | Categories of recipients |
| `abroad` | boolean | Disclosed abroad (section "Abroad") |
| `countries` | text | |
| `safeguard` | select | adequacy (Federal Council list), standard contractual clauses, binding corporate rules, consent, other exception |
| `retention` | text | Period or criteria |
| `security_measures` | textarea | General description; the controls are linked |
| `dpia_needed` | select | computed: required, recommended, not required, not assessed |
| `review_date` | date | |

Statuses: `draft`, `active`, `retired`.

- `compute` sets `dpia_needed`. It is "required" when sensitive data meets a large scale, or profiling is high-risk, or the data is going abroad without a safeguard. It is "recommended" when the data is sensitive or there is profiling. Otherwise it is "not required". These rules follow DSG Art. 22 para. 2 and are shown on the record as such; people decide in the end.
- Links: `depends_on` asset (systems used, which feeds 2c), `provided_by` supplier (processors), `related` control (security measures), `related` DPIA.

`dpias`, prefix `DPI`, group `assurance`, icon `scale`:

| Field | Type | Notes |
| --- | --- | --- |
| `description` | markdown | Planned processing |
| `necessity` | textarea | Necessity and proportionality |
| `risks_to_subjects` | textarea | Risks to the personality and fundamental rights of the people concerned; the risks are also linked |
| `measures` | textarea | Planned measures |
| `residual_risk` | select | low, medium, high (list) |
| `dpo_consulted` | boolean | Data protection advisor consulted (DSG Art. 10, 23 para. 4) |
| `dpo_opinion` | textarea | |
| `fdpic_consultation` | select | not needed, needed, submitted, answered (list) |
| `fdpic_answer` | textarea | |
| `review_date` | date | |

Statuses: `draft`, `in_review`, `signed_off`, `consultation`, `closed`.

- Risks to data subjects are risks in the risk register with category `compliance` (or a new category `privacy` added to `risks.category`), linked with `related`. This keeps one risk method (item 2).
- Sign-off: an action "Sign off" for people with the new fixed permission `dpias.sign_off`. It writes a sealed decision (B.2) of kind `dpia.signed`. The statement holds the DPIA's text fields, the linked risks with their scores, and the residual risk. The status moves to `signed_off`, or to `consultation` when the residual risk is high (DSG Art. 23 para. 1).

**Checks.**
- `processing.dpia_missing`: `dpia_needed` is required and no linked DPIA is signed off (high).
- `processing.no_safeguard`: abroad without a safeguard (high).
- `processing.no_retention`: no retention (medium).
- `processing.no_measures`: no linked control and empty `security_measures` (medium).
- `processing.processor_unassessed`: a linked supplier with `data_access` set was never assessed (reuse of the supplier rule; medium).
- `dpia.high_without_consultation`: residual risk high and the FDPIC consultation not submitted (high).
- `dpia.seal_broken`: a sealed DPIA changed after sign-off (medium). The record shows which fields differ from the sealed statement.
- `systemChecks`: no processing activity recorded while the DSG framework is in use (medium).
- Incidents: the existing `incident.notification` check gains a link. An incident linked to a processing activity with sensitive data raises the severity to high.

**Web.**
- Card on the processing activity: the DPIA decision with the rule that produced it.
- Card on the DPIA: sign-off and sealed decisions.
- Export of the register of processing activities as a CSV and as a printable page (it must be shown to the FDPIC on request). This can be a built-in report type "Register of processing activities" with a record list module over `processing_activities`, so it uses the existing report and PDF export.

**Reports.**
- Report type "Register of processing activities" (above).
- Report type "DPIA" (one DPIA, A4, with the linked risks and the seal state).

**MCP.**
- Registers are covered.
- `isms_overview` adds counts of activities that need a DPIA.

**Seed.**
- Demo data:
  - Payroll (employees, sensitive: no, abroad: no)
  - Applicant management (cloud provider in the EU, abroad: yes, adequacy)
  - Video surveillance of the entrance (DPIA recommended)
  - Customer CRM (US provider, standard contractual clauses)
- One signed DPIA.

**Docs.** `docs/guide/data-protection.md`.

**Tests.**
- `dpia_needed` for each rule.
- Sign-off needs the permission and seals.
- A change after sign-off is detected.
- Checks fire.

**Open questions.**
- Should Stellwerk offer to apply the exemption of DSG Art. 12 para. 5 (fewer than 250 employees) as a setting that silences the register checks, or only explain it in help text? Recommendation: help text only; the register is good practice anyway.
- Who is the data protection advisor: a setting (name, email), or a user with a role? Recommendation: a setting plus an optional user.
- Do processors need their own view ("activities we perform for customers"), or is the `role` field enough? Recommendation: the field and a saved view.

**Size.** M.

---

### Item 4: Awareness and training

**Goal.** Define what people must learn, assign it, track who completed it and when it is due again, and record phishing simulation results, so that 7.2, 7.3 and A.6.3 are shown with figures, not with a sentence.

**Requirements.** ISO 27001 7.2 (competence, with evidence), 7.3 (awareness), A.6.3 (awareness, education and training), A.6.1 (screening, via onboarding training as a condition). NIS 2 Art. 20 para. 2 (training of management bodies) and Art. 21 para. 2 g (basic cyber hygiene and training).

**Data model.**

`trainings` (the course), prefix `TRN`, group `register`, icon `graduation-cap`:

| Field | Type | Notes |
| --- | --- | --- |
| `kind` | select | e-learning, classroom, briefing, phishing simulation, policy reading, exercise (required, list) |
| `description` | textarea | |
| `audience_note` | text | Who must take it, in words (the real audience is the campaign) |
| `mandatory` | boolean | |
| `frequency` | select | once, yearly, every two years (list) |
| `duration_minutes` | number | |
| `provider` | text | Internal, or a supplier (linked with `provided_by`) |
| `url` | url | Where the course is |
| `pass_mark` | number | Percentage, if there is a test |
| `management` | boolean | Meant for management bodies (NIS 2 Art. 20) |
| `review_date` | date | |

Statuses: `draft`, `active`, `retired`. Links: training `covers` control (usually A.6.3, 5.10, 8.7), training `related` policy.

A **training campaign** (B.3, kind `training`) assigns one training to an audience with a due date. A campaign item per person holds:

| `result` key | Meaning |
| --- | --- |
| `completed_on` | date |
| `score` | percentage, when there is a test |
| `passed` | boolean |
| `source` | self-declared, imported, recorded by trainer, LMS |
| `certificate` | attachment ID |

Item statuses: `assigned`, `completed`, `failed`, `exempt`, `overdue` (set by the job).

**How completion comes in.**
1. **Self-declared** in *My work* or via the personal link: "I completed this on ...". Sealed like an acknowledgement. Allowed per campaign (`options.selfDeclare`).
2. **Recorded by a trainer** for classroom sessions: a list with checkboxes, plus the date.
3. **CSV import** from a learning platform: email, date, score. Same check-before-save flow as `import.ts` (parse, show what will change, then save).
4. **API**: `POST /api/campaigns/:id/items/complete` with a list, for an LMS that can push.

**Phishing simulations.** A training of kind "phishing simulation" has a campaign like the others, with different item results: `clicked`, `submitted_data`, `reported`, `opened`. Two ways in:
- **CSV import** (works with any provider).
- **Microsoft Defender attack simulation training** through the existing Microsoft 365 connection (`integrations.m365`, `graphAccessToken` in `kpis.ts`):
  - `GET /v1.0/security/attackSimulation/simulations` lists them.
  - `.../simulations/{id}/report/simulationUsers` gives per-user events.
  - It needs the application permission `AttackSimulation.Read.All`. *Save and test* names it, like the KPI test does for its permissions.
- People who clicked can be added to a follow-up training campaign with one action ("assign training to those who clicked").

Per-person phishing results are sensitive employee data. Two safeguards:
- A setting `training.phishingPerPerson` (default off). When it is off, results are stored per campaign as counts only (sent, opened, clicked, submitted, reported), and the import throws the names away.
- The campaign is a restricted record by default (`restricted_to`), so only its owner and chosen groups see it.

**Recurrence.**
- When a campaign of a training with a yearly frequency closes, a draft campaign for the next cycle is created.
- Alternatively, a per-training setting "assign continuously" re-assigns each person one frequency after their last completion. This is the better fit for yearly mandatory training with staff turnover.
- New members of a followed group are added automatically (`follow_groups`, as with acknowledgements). New employees thus get onboarding training without anyone acting.

**Server.**
- `services/campaigns.ts` (B.3) plus `services/training.ts` (handlers, CSV mapping, Graph import, recurrence).
- Routes in `routes/campaigns.ts`:
  - `GET /api/campaigns?kind=`, `POST /api/campaigns`, `GET/PATCH /api/campaigns/:id`
  - `POST /api/campaigns/:id/send`, `POST /api/campaigns/:id/close`
  - `POST /api/campaigns/:id/items`, `POST /api/campaigns/:id/import` (preview and save)
  - `POST /api/campaigns/:id/items/complete`
  - `GET /api/my-campaigns`
  - public `GET/POST /api/public/campaigns/:token`
- Fixed permissions `campaigns.read` and `campaigns.manage`, plus the register rights of `trainings`.
- Job in `startScheduler`: send reminders, mark overdue items, follow groups, start recurring assignments.

**Checks.**
- `training.no_campaign`: an active mandatory training never assigned (medium).
- `training.low_completion`: a closed or overdue campaign with completion below a threshold (setting, default 90 %) (medium).
- `systemChecks`:
  - No active mandatory awareness training (high).
  - No management training in the last 12 months when the NIS 2 framework is in use (medium).
- Per person (on the *My work* page, not in the gap check): overdue assignments.

**Evidence.** Closing a campaign creates an evidence record for each control the training `covers` (B.7). The description holds completion rate, average score, overdue people; the campaign list is attached as a PDF. `valid_until` is the next due date from the frequency.

**KPIs and reports.**
- KPI presets (`PRESETS` in `kpis.ts`) need a new source: `campaigns`, a measure over campaign items with filters (kind, status, training). Then:
  - "Training completion rate" = completed / assigned for active mandatory trainings.
  - "Phishing click rate" = clicked / sent for the last simulation.
  - "Phishing report rate" = reported / sent.
- Report modules:
  - stat tiles `training_completion` and `phishing_click_rate`
  - a table module "Training status" (training, assigned, completed, overdue, due date)
- The board report and the management review get these tiles in their built-in layouts.

**Web.**
- Page `/campaigns` with tabs per kind, and `/campaigns/:id` (people, status, import, send, close).
- Card "Campaigns" on a training record.
- *My work*: "My trainings".
- Profile: "My training record" (what I completed and when it is due again). People ask for this, and it is the evidence for 7.2 per person.

**MCP.**
- `list_campaigns`
- `campaign_status`
- `record_completions` (for an assistant that reads an LMS export)

**Seed.**
- Trainings: yearly security awareness, onboarding, phishing simulation, management briefing (NIS 2).
- One closed campaign with 92 % completion and its evidence.
- One phishing simulation with counts only.

**Docs.** `docs/guide/training.md`. A note in `docs/admin/integrations.md` on the Graph permission.

**Tests.**
- Audience resolution is shared with acknowledgements and both still pass.
- Self-declared completion is sealed.
- A CSV import previews before it saves.
- Per-person phishing data is not stored when the setting is off.
- Closing creates evidence linked to the covered control.
- Recurring assignment after one year.
- A group member added later gets the assignment.

**Open questions.**
- Is a built-in "course player" (show a text or video, ask questions, compute a score) wanted, or does Stellwerk only track courses held elsewhere? Recommendation: track only, plus "policy reading" through the existing acknowledgements.
- **Decided:** Microsoft only (Defender attack simulation training through Graph). Other providers (KnowBe4, SoSafe, Lucy) are not planned; the CSV import of completions stays for courses held elsewhere.
- Works council or staff agreement: does the organisation want per-person phishing results at all? The setting defaults to off.

**Size.** L (campaign engine M, training on top S to M, phishing import S).

---

### Item 5: Exceptions to policies and controls

**Goal.** Record and approve deviations from a policy or a control for a limited time, with a reason and compensating measures, so that "we know and accepted it until ..." is documented and comes back when it runs out.

**Requirements.** ISO 27001 5.1 and A.5.1 (policies), A.5.36 (compliance with policies, rules and standards), 6.1.3 (risk treatment), 10.2 (nonconformity). In practice every certification audit asks for the exception process.

**Data model.**

`exceptions`, prefix `EXC`, group `register`, icon `key-round`:

| Field | Type | Notes |
| --- | --- | --- |
| `description` | textarea | What deviates from what (required) |
| `reason` | textarea | Why it is needed (required) |
| `scope` | text | Systems, people or locations concerned |
| `compensating` | textarea | Compensating measures |
| `requested_by` | text | |
| `valid_from` | date | |
| `valid_until` | date | Required: no open-ended exceptions. Default limit from settings (e.g. 12 months) |
| `risk_level` | select | low, medium, high, critical (list) |

Statuses: `requested`, `approved`, `rejected`, `expired`, `revoked`, `closed` (closed: `rejected`, `expired`, `revoked`, `closed`).

Links:
- `exempts` → policy or control (at least one)
- `related` → risk (the risk the exception leaves open, required when `risk_level` is high or critical)
- `related` → asset
- `related` → vulnerability (item 6: a vulnerability that cannot be fixed in time is accepted through an exception)

**Approval.**
- Fixed permission `exceptions.approve`.
- The action "Approve" or "Reject" writes a sealed decision (B.2) of kind `exception.approved` or `exception.rejected`. The statement holds:
  - description, reason, compensating measures, scope
  - `valid_until`
  - the linked policies and controls (with policy version, once item 8 is there)
  - the linked risk with its score
- Four eyes: the approver may not be the person who requested it (`created_by`) or its owner. A setting allows exceptions to that rule for small teams.
- Setting the status `approved` through `PATCH` is refused; only the action sets it. Same guard as item 8 (B.4), built here first in its small form.
- Changing `valid_until`, `description`, `compensating` or the links after approval puts the exception back to `requested`. The old decision stays in the history.
- Optional: an approval through a workflow step (existing `approval` step) for organisations that want a chain. The workflow's last step calls the same action.

**Expiry.** A job like `expireEvidence` in `assurance.ts` sets `approved` exceptions past `valid_until` to `expired` and notifies the owner. Reminders before that come from `DUE_FIELDS` (`valid_until` is already in the list). "Renew" copies the exception into a new request, linked with `related`.

**Effect on other registers.**
- A control with a current exception shows it on its page and in the statement of applicability report (column "Exception until"), so the SoA is honest.
- The policy page lists its current exceptions.
- The assurance of a control is not changed by an exception; it is shown next to it.

**Checks.**
- `exception.expired_in_use`: status approved and past `valid_until` (only between job runs; high).
- `exception.no_target`: no `exempts` link (medium).
- `exception.no_risk`: high or critical without a linked risk (medium).
- `exception.long`: `valid_until` more than the configured limit after `valid_from` (low).
- On policies: `policy.many_exceptions`: more than n current exceptions (low). This is a hint that the policy does not fit reality.

**Web.**
- Card "Approval" on the exception (approve, reject, sealed decisions).
- Card "Current exceptions" on policies and controls.
- Dashboard tile "Exceptions running out in 30 days".

**Reports.**
- Stat tile `exceptions_current`.
- Record list module filtered on exceptions.
- SoA column (above).

**MCP.**
- Register covered.
- New tool `request_exception` (create plus links in one call), because assistants are often asked "we need an exception for ...".

**Seed.** Two exceptions: a legacy system without MFA until a set date (linked to control 8.5 and a risk), and a supplier without an ISO certificate.

**Docs.** `docs/guide/exceptions.md`.

**Tests.**
- Approval only through the action and with the permission.
- Four eyes.
- Sealed and verifiable.
- A change after approval resets the status.
- Expiry job.
- The SoA column shows it.

**Open questions.**
- Is approval by one person enough, or does a high-risk exception need two (ISMS manager and system owner)? Recommendation: one by default, plus the workflow option for more.
- Should risk acceptance (`risk_acceptances`) and exception approval be merged in the interface ("accept a risk" = "approve an exception for it")? They answer different questions; keep them apart, but link them.

**Size.** S.

---

### Item 6: Vulnerability management

**Goal.** See the open technical vulnerabilities, who owns them and by when they must be fixed, from Tenable or entered by hand. Add what public sources know about each CVE (severity, known exploitation, exploit likelihood), and report on remediation within deadlines.

**Requirements.** ISO 27001 A.8.8 (management of technical vulnerabilities), A.8.9 (configuration), A.5.7 (threat intelligence), A.8.32 (change management for patches). NIS 2 Art. 21 para. 2 e (vulnerability handling and disclosure). IKT-Minimalstandard tasks on vulnerability management.

**The main design decision: two levels.** A scanner produces one finding per host and plugin: thousands of rows that change every scan. Putting each into the `records` table would flood the registers, the audit log (every update is audited with its changes) and the gap check.

- **Findings** (host × plugin or CVE) live in their own table `vuln_findings`. They are not records, have no history per change, and are replaced by each import. An import run is one audit log entry with counts.
- **Vulnerability records** (register `vulnerabilities`) are what people work on: one per vulnerability (plugin or CVE) that needs action, aggregated over the affected hosts. They have an owner, a deadline, links and comments. Manual entries (from a penetration test, a supplier notice, a CERT warning) are records with or without findings.

**Data model.**

`vulnerabilities`, prefix `VUL`, group `register`, icon `bug`:

| Field | Type | Notes |
| --- | --- | --- |
| `cves` | text | Comma-separated CVE IDs (list) |
| `source` | select | Tenable VM, Tenable Security Center, penetration test, manual, supplier, CERT/NCSC (list) |
| `plugin_id` | text | Scanner plugin, when from Tenable |
| `severity` | select | low, medium, high, critical (required, list). From the scanner, or set by hand |
| `cvss_score` | number | Base score (from NVD or the scanner) |
| `cvss_vector` | text | |
| `kev` | boolean | Listed in CISA Known Exploited Vulnerabilities (computed from the catalogue) |
| `kev_due` | date | Due date CISA gives, informational |
| `epss` | number | Exploit prediction score, 0 to 1 (computed) |
| `epss_percentile` | number | (computed) |
| `affected_count` | number | Open findings (computed) |
| `first_seen` | date | Earliest finding (computed for imports, set for manual) |
| `last_seen` | date | (computed) |
| `due_date` | date | From the deadline rules (computed, see below); can be set by hand to an earlier date |
| `solution` | markdown | From the scanner or written |
| `description` | textarea | |
| `fixed_on` | date | |

Statuses:
- `open`, `in_progress`, `fixed`, `risk_accepted`, `false_positive`, `reopened`
- closed: `fixed`, `risk_accepted`, `false_positive`
- `risk_accepted` requires a linked approved exception (item 5) and is set by the exception action, not by hand.

Links: `affects` asset (from the findings, see host mapping), `related` exception, `related` task, `related` incident.

```sql
CREATE TABLE vuln_findings (
  id TEXT PRIMARY KEY, source TEXT NOT NULL, source_key TEXT NOT NULL,     -- e.g. tenable_io + asset uuid + plugin id + port
  record_id TEXT REFERENCES records(id) ON DELETE SET NULL,                -- the vulnerability record it belongs to
  asset_record_id TEXT REFERENCES records(id) ON DELETE SET NULL,          -- the asset in Stellwerk, when mapped
  host TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '', port TEXT NOT NULL DEFAULT '', protocol TEXT NOT NULL DEFAULT '',
  plugin_id TEXT NOT NULL DEFAULT '', cves TEXT NOT NULL DEFAULT '[]', severity TEXT NOT NULL, cvss REAL,
  state TEXT NOT NULL,                                                      -- open, reopened, fixed
  first_seen TEXT, last_seen TEXT, fixed_at TEXT, output TEXT NOT NULL DEFAULT '',
  import_id TEXT, UNIQUE (source, source_key)
);
CREATE INDEX vuln_findings_record ON vuln_findings(record_id, state);
CREATE INDEX vuln_findings_asset ON vuln_findings(asset_record_id, state);

CREATE TABLE vuln_imports (
  id TEXT PRIMARY KEY, source TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT, status TEXT NOT NULL,
  counts TEXT NOT NULL DEFAULT '{}', error TEXT, cursor TEXT                -- since-timestamp for the next delta
);

CREATE TABLE cve_catalog (
  cve TEXT PRIMARY KEY, published TEXT, modified TEXT, description TEXT NOT NULL DEFAULT '',
  cvss_score REAL, cvss_vector TEXT, cvss_version TEXT, cwe TEXT NOT NULL DEFAULT '[]', references_ TEXT NOT NULL DEFAULT '[]',
  kev INTEGER NOT NULL DEFAULT 0, kev_added TEXT, kev_due TEXT, kev_ransomware TEXT,
  epss REAL, epss_percentile REAL, epss_date TEXT, fetched_at TEXT NOT NULL
);
```

**Which findings become a record.** A setting, because organisations differ:
- Default: one record per plugin (Tenable) for severity high and critical, plus every finding listed in KEV whatever its severity.
- Lower severities stay as findings and show in counts and on the asset page, without a record. An administrator can lower the threshold.
- A record is created by the import, owned by the owner of the first mapped asset (or a default owner from the settings), and closed by the import when all its findings are fixed (status `fixed`, `fixed_on` set). If a finding comes back, the record goes to `reopened`.

**Host mapping.** A finding is mapped to an asset record in this order:
1. An `external_refs` entry on an asset with source `tenable` and the Tenable asset UUID. The references mechanism of `integrations.ts` gets a third source `tenable` with kind `asset`, so people can attach a Tenable asset to an asset record the same way as a TOPdesk asset.
2. An asset with a matching host name or IP address. New optional asset fields `hostnames` and `ip_addresses` (text, comma-separated) in a section "Technical identifiers".
3. Unmapped. These show on the vulnerability page under "Hosts not in the asset register", with a button to create the asset. This is also a useful inventory check (A.5.9).

**Tenable import.** New settings under `integrations.tenable`:

```ts
tenable: {
  enabled: boolean;
  product: 'vm' | 'sc';           // Tenable Vulnerability Management (cloud) or Tenable Security Center (on premises)
  baseUrl: string;                 // https://cloud.tenable.com, or the Security Center address
  accessKey: string; secretKey: string;   // both in SECRET_PATHS
  minSeverity: 'low' | 'medium' | 'high' | 'critical';
  recordThreshold: 'medium' | 'high' | 'critical';
  schedule: 'manual' | 'daily' | 'hourly';
  defaultOwnerId: string;
}
```

- **Tenable Vulnerability Management:**
  - Authentication: header `X-ApiKeys: accessKey=…;secretKey=…;`.
  - Export API:
    - `POST /vulns/export` with filters (severity, state open, reopened and fixed, `since` the cursor of the last import)
    - then poll `GET /vulns/export/{uuid}/status`
    - then fetch each chunk with `GET /vulns/export/{uuid}/chunks/{n}`.
  - A delta import passes `since`, so only changes come back. Fixed findings come back with state `fixed` and close what is open here.
  - Tenable answers 429 with `Retry-After` when rate limited; the importer waits and retries a few times.
- **Tenable Security Center:**
  - Authentication: header `x-apikey: accesskey=…; secretkey=…;`.
  - `POST /rest/analysis` with `type: 'vuln'`, `sourceType: 'cumulative'`, query tool `vulndetails`, filters on severity and last seen, paged with `startOffset` and `endOffset`.
  - Fixed findings come from `sourceType: 'patched'`.
  - Often runs with an internal certificate: the uploaded certificates apply (B.8).
- Both endpoints must be checked against the current Tenable API documentation before building. The plan assumes the export API (VM) and the analysis API (SC) as they are documented today.
- The secret only goes to `baseUrl` (same rule as HTTP connections), `checkHost` applies, and calls use the helpers in `integrations.ts` (with a new `postJson` and a `fetchWithRetry` for 429).
- *Save and test*: VM calls `GET /session` or `GET /server/properties`, SC calls `GET /rest/currentUser`; the message names the user the key belongs to.
- Runs: a job in `startScheduler` per the schedule, one run at a time (a lock row in `vuln_imports`), and "Import now" in the settings. Large exports run in the background; the page shows progress from `vuln_imports`.
- Why a dedicated connection and not an HTTP connection (`requests.ts`): the export needs a sequence of calls, polling and chunk handling, which a single `RequestSpec` cannot describe. The credentials still follow the same rules: encrypted, masked, sent only to their own address.

**Manual entry.**
- "New vulnerability" is a normal record form.
- Entering a CVE ID fills the fields from the CVE lookup (below) as a suggestion that people confirm.
- A penetration test report can be imported as CSV (title, CVE, severity, host, description, solution) through the existing import with a mapping. Each row becomes a record, hosts become findings with source `manual`.

**Public vulnerability data.** Three sources, all optional, all only receiving CVE IDs (never host names, IPs or anything about the organisation):

| Source | What it adds | Access | Limits |
| --- | --- | --- | --- |
| NVD CVE API 2.0 (`https://services.nvd.nist.gov/rest/json/cves/2.0`) | description, CVSS score and vector, CWE, references | Without a key, or with a free API key requested on the NVD website, sent in the header `apiKey` | Without a key: 5 requests in a rolling 30 seconds. With a key: 50 in a rolling 30 seconds. NVD asks bulk clients to sleep about 6 seconds between requests. Up to 2000 results per page; date-range queries at most 120 days. |
| CISA KEV (`known_exploited_vulnerabilities.json` on cisa.gov) | whether it is exploited in the wild, date added, CISA due date, ransomware use | One file, no key | Download once a day |
| EPSS by FIRST (`https://api.first.org/data/v1/epss?cve=…`) | probability of exploitation in the next 30 days, percentile | No key; several CVEs per call, comma-separated | Batch the IDs; the daily CSV is the alternative for large sets |

- New settings `vulnerabilities.feeds`: `nvd: { enabled, apiKey }` (apiKey in `SECRET_PATHS`), `kev: { enabled }`, `epss: { enabled }`. All three are off by default, because the server must be allowed to reach the internet. The access settings and proxies of the organisation decide that, not Stellwerk.
- Service `services/cve.ts`:
  - `lookup(cve)`: cache first; NVD when older than 7 days.
  - `refreshKev()`: daily, sets `kev` on all cached CVEs and recomputes affected records.
  - `refreshEpss(cves)`: daily for CVEs of open records.
  - A token bucket enforces the NVD rate (5 or 50 per 30 s) inside the process, so a large import does not get the instance blocked.
  - The NVD lookup for an import is queued and processed by the job, not inline.
- **Search** ("maybe also with a search on a vuln database"): a search box on the vulnerability register and in the "New vulnerability" form:
  - A CVE ID is looked up directly.
  - Free text goes to NVD `keywordSearch` (and `cpeName` when a product is chosen).
  - Results show CVSS, KEV and EPSS. "Create record" takes one over.
  - Search results are not cached beyond the CVEs looked at.
- When the feeds are off, records keep what the scanner provides (Tenable gives CVSS and its own VPR), and the search box says the lookup is switched off.

**Remediation deadlines.** Settings `vulnerabilities.sla`:

```ts
sla: {
  days: { critical: 15, high: 30, medium: 90, low: 180 };
  kevDays: 14;                // when listed in KEV, whichever is earlier
  internetFacingFactor: 0.5;  // halves the days for assets marked internet-facing
  from: 'first_seen';         // or 'record_created'
}
```

- `due_date` is computed when the record is created and when severity or KEV status changes, unless someone set an earlier date by hand.
- New asset field `internet_facing` (boolean).
- The days are defaults, not a standard. Organisations set their own.

**Checks.**
- `vulnerability.overdue`: past `due_date` and open (high for critical or KEV, else medium).
- `vulnerability.kev_open`: listed in KEV and open (high).
- `vulnerability.no_asset`: no affected asset linked and no mapped finding (low).
- `vulnerability.accepted_without_exception`: `risk_accepted` without a current exception (high).
- `vulnerability.stale`: open, from an import, but `last_seen` older than 30 days. The scanner may no longer see the host; check the scan coverage (low).
- `systemChecks`: Tenable enabled and the last successful import older than 3 days (medium). Hosts not in the asset register (low, with the count).
- On assets: `asset.critical_vulns`: an asset with high protection need (item 2) and open critical findings (high).

**KPIs and reports.**
- The KPI source `records` works on the register without change (open critical, overdue, by severity).
- New derived figures as stat tiles in `reportData.ts`:
  - `vulns_open_critical`
  - `vulns_overdue`
  - `vulns_within_sla` (share of records closed in the period that were closed by their due date)
  - `vulns_mttr` (median days from `first_seen` to `fixed_on` in the period)
- Report module "Vulnerability trend": open by severity at the end of each month. It is built from records `at(...)` as the existing period logic does, plus findings counts kept per import in `vuln_imports.counts`.
- The board report gets the tiles in its built-in layout.

**Web.**
- Register list with severity, KEV badge, EPSS, due date, affected count.
- Record page:
  - card "Affected hosts" (findings, with filters and the scanner output)
  - card "CVE details" (NVD description, CVSS vector, KEV entry, EPSS, references)
- Asset page: card "Vulnerabilities" (open findings and records).
- *Settings → Integrations*: Tenable and the feeds, with the last import and its counts.
- Dashboard: tile with open critical and overdue.

**Workflows.**
- The register triggers work as for any register (e.g. "when a critical vulnerability is created, create a TOPdesk ticket" through an HTTP step).
- A new trigger `vulnerability.reopened` is not needed: `status_changed` to `reopened` covers it.

**MCP.**
- `search_vulnerabilities` with filters (severity, KEV, overdue, asset)
- `cve_lookup(cve)`
- `vulnerability_summary`

**Seed.** Five records:
- a KEV-listed critical vulnerability on a VPN gateway (internet-facing, overdue)
- a high one in progress
- a medium one
- a false positive
- one accepted through an exception

Also findings for two hosts, one of them unmapped. No calls to the real feeds.

**Docs.**
- `docs/guide/vulnerabilities.md`
- a section in `docs/admin/integrations.md` for Tenable (both products, how to create the API keys, the least rights needed: a user who can read vulnerabilities, not an administrator) and for the feeds (that the server must reach the internet, and that only CVE IDs are sent)

**Tests.**
- Against a stub of each Tenable product:
  - export with chunks
  - delta with `since`
  - fixed findings close records
  - reopened
  - a 429 with Retry-After
  - a wrong key gives the clear 502 message
- Host mapping in its three steps.
- Record threshold.
- Due date computation including KEV and internet-facing.
- NVD rate limiter: no more than 5 calls per 30 s without a key.
- Cache: no second call within 7 days.
- Feeds off: no outbound call at all.
- Import audit entry has counts, not rows.

**Open questions.**
- One record per plugin across all hosts, or per plugin and asset owner (so each owner gets their own record)? Recommendation: per plugin; tasks per owner when needed.
- Should a vulnerability record ever write back to Tenable (accept risk, recast severity)? Recommendation: no; read-only like the other integrations.
- **Decided:** Tenable is the only scanner connection for now. Other scanners are not planned.
- Is a VPR (Tenable's own priority rating) wanted next to CVSS and EPSS?

**Size.** L (register and findings M, Tenable M, feeds and search S to M).

---

### Item 7: Access review campaigns

**Goal.** Have the owner of each important system confirm, on a schedule, who has access and with which rights, record every decision, and follow up on removals.

**Requirements.** ISO 27001 A.5.18 (access rights: review at planned intervals), A.5.15 (access control), A.8.2 (privileged access rights), A.5.16 (identity management). NIS 2 Art. 21 para. 2 i (access control policies). Often a finding in IT general controls audits.

**Data model.**
- Campaign kind `access_review` (B.3). The campaign's `record_id` is the asset (the system) under review.
- One campaign item per account or entitlement. `subject` holds:

| `subject` key | Meaning |
| --- | --- |
| `account` | User name or UPN |
| `display_name` | |
| `entitlement` | Role, group or right being reviewed |
| `privileged` | boolean |
| `last_sign_in` | When known |
| `source_id` | The ID in the source system |

- The item's `reviewer_id` is the asset owner by default, or a person or group set on the campaign. For large systems, the line manager of each account (from Entra ID, `manager`) can be the reviewer.
- Decision per item: `keep`, `remove`, `change` (with a note), `not_sure`. Each decision is a sealed decision (B.2) of kind `access_review.item`; the statement holds the subject as reviewed, the decision and the reviewer.

New asset fields, in a section "Access review":

| Field | Type | Notes |
| --- | --- | --- |
| `access_review` | select | none, quarterly, every six months, yearly |
| `access_source` | select | manual list, Entra ID group, Entra ID application, HTTP connection |
| `access_source_ref` | text | Group ID, application ID, or the HTTP connection and path |
| `next_access_review` | date | Computed from the cycle, like `next_test` |

**Where the accounts come from.**
1. **Entra ID group** through the Microsoft 365 connection: `GET /v1.0/groups/{id}/transitiveMembers` (permission `GroupMember.Read.All`).
2. **Entra ID enterprise application**: `GET /v1.0/servicePrincipals/{id}/appRoleAssignedTo` (permission `Application.Read.All`). Gives users and groups with their app role.
3. **Any API** through an HTTP connection: the same `fetchItems(spec, itemsPath, nextPath)` that KPIs use (`requests.ts`), plus a mapping of item paths to `account`, `entitlement` and so on.
4. **CSV upload** or pasted cells (the same parser as `import.ts`), for systems with no API.
5. **Copy of the last campaign**, with the decisions shown as a hint.

The sign-in date (`signInActivity`) needs `AuditLog.Read.All` and a Microsoft Entra ID P1 licence. Optional: shown when available.

**Flow.**
1. The job starts a campaign 14 days before `next_access_review`, or someone starts it by hand.
2. Accounts are fetched and frozen into items. The list does not change during the review, so the decision refers to what was there.
3. Reviewers get a mail and an entry in *My work*, and decide item by item, with "keep all remaining" for long lists. The reviewer may not review their own account: that item goes to the campaign owner.
4. Each `remove` or `change` creates a task linked to the asset, assigned to the asset owner or a set group (the administrators of the system). Optional: a workflow with an HTTP step can open a ticket in TOPdesk or call a deprovisioning API. This is configured by the organisation; Stellwerk does not remove accounts itself.
5. The campaign closes when all items are decided and all tasks are done, or by hand with the open items listed.
6. Closing:
   - creates evidence for the controls linked to the asset with `related` and for control 5.18 if it exists (B.7)
   - attaches the full list with decisions as a PDF
   - sets `next_access_review`

**Checks.**
- `asset.access_review_overdue`: `next_access_review` passed and no campaign running (high for assets with high protection need, else medium).
- `asset.access_review_missing`: an asset of type application or IT service with high confidentiality need and `access_review` set to none (medium).
- `campaign.removals_open`: a closed access review with removal tasks not done (high).

**Web.**
- `/campaigns?kind=access_review` and the campaign page.
- Reviewer view: a fast table with keep, remove and change per row, filters for privileged and inactive accounts, and keyboard use. Long lists (hundreds of accounts) are the normal case.
- Asset page: card "Access reviews" (last, next, start now).

**Reports.**
- Stat tile `access_reviews_on_time` (share of assets with a cycle whose last review was on time).
- Module "Access review status" (asset, cycle, last, next, removals open).

**MCP.**
- `list_campaigns`, `campaign_status` (shared with item 4).
- Deciding items is not offered through MCP: the decision must be the reviewer's own.

**Seed.** Two assets with a quarterly cycle. One closed review (2 removals, done) with evidence. One running review with a few items.

**Docs.**
- `docs/guide/access-reviews.md`
- Graph permissions in `docs/admin/integrations.md`

**Tests.**
- Items are frozen.
- A reviewer cannot decide their own account.
- Decisions are sealed.
- Removals create tasks.
- Closing creates evidence and sets the next date.
- A Graph stub for groups and app role assignments.
- An HTTP connection source with a paged answer.

**Open questions.**
- **Decided: yes.** Reviewers outside the organisation decide through a personal link (`/c/:token`), like acknowledgements and supplier forms. The decision is sealed with the name they type and the address it came from. A campaign option `externalReviewers` switches it on; off by default.
- **Decided: yes.** Besides campaigns per system, a campaign of kind `access_review` with `options.byManager` collects the access of all systems in the campaign and groups the items by the line manager of each account (Entra ID `manager`, or a manager set by hand on the user). Each manager gets one list of their people. Built in the same release as campaigns per system.

**Size.** M (on top of the campaign engine from item 4).

---

### Item 8: Document control

**Goal.** Make an approval mean something: a policy is approved by someone who may approve it, the approved text cannot change without a new version, earlier versions stay readable, and acknowledgements, reports and exceptions refer to the exact version that was in force.

**Requirements.** ISO 27001 7.5.2 (identification, format, review and approval for suitability), 7.5.3 (availability, protection, distribution, version control, retention, documents of external origin), 5.2 and A.5.1 (policies approved by management, communicated, reviewed). NIS 2 Art. 20 para. 1 (management bodies approve the cybersecurity risk management measures).

**What is there today.**
- Policies have the statuses draft, in review, approved and retired, a free-text `version` and an `approved_on` date.
- `snapshotPolicy` in `acknowledgements.ts` freezes the text as a `policy_versions` row when a policy is created or updated in the approved status. Rows are deduplicated by content hash.

The weaknesses:
- Anyone with `policies.update` can set the status to approved. There is no approval as such.
- The text can be edited while approved. Each edit then creates a new frozen version silently, often with the same version number.
- `approved_by` is whoever saved the record, not who approved it.
- The live record fields are what people see, so a draft revision of an approved policy cannot be prepared without taking the approved one down.

**The model.**
- The **record is the working copy.** Its fields are edited in draft.
- A **published version** is a row in `policy_versions`, extended to a general `document_versions` table (B.4). It is immutable: no route changes it.
- At most one version is **current** per record. Older ones are **superseded**, a withdrawn one is **withdrawn**.
- Acknowledgements, reports, the d.3 source check, exceptions and the AI context read the current version, not the working copy.

```sql
-- policy_versions is renamed in the same migration, its rows kept:
ALTER TABLE policy_versions RENAME TO document_versions;
ALTER TABLE document_versions ADD COLUMN module TEXT NOT NULL DEFAULT 'policies';
ALTER TABLE document_versions ADD COLUMN state TEXT NOT NULL DEFAULT 'superseded';   -- current, superseded, withdrawn
ALTER TABLE document_versions ADD COLUMN data TEXT NOT NULL DEFAULT '{}';           -- all fields of the record at publication
ALTER TABLE document_versions ADD COLUMN change_note TEXT NOT NULL DEFAULT '';
ALTER TABLE document_versions ADD COLUMN major INTEGER NOT NULL DEFAULT 1;          -- a major change asks for new acknowledgement
ALTER TABLE document_versions ADD COLUMN effective_from TEXT;
ALTER TABLE document_versions ADD COLUMN decision_id TEXT REFERENCES decisions(id);
ALTER TABLE document_versions ADD COLUMN source TEXT NOT NULL DEFAULT '{}';         -- d.3 document id, d.3 version and state at publication
ALTER TABLE document_versions ADD COLUMN attachment_id TEXT;                        -- frozen copy of the source file, if any
-- then: per policy, the newest row of an approved policy becomes 'current'.
```

`ack_campaigns.version_id` keeps pointing at the same rows. Nothing about existing campaigns changes.

**The lifecycle.**

| From | Action | To | Who | What happens |
| --- | --- | --- | --- | --- |
| draft | Submit for review | in review | editor | Reviewers (set per document or per document type) get an approval in *My work*. Content fields are locked while in review. |
| in review | Review: accept or ask for changes | in review or draft | reviewers | Each review is a comment and an entry in the history. "Ask for changes" sends it back to draft. |
| in review | Approve | approved | permission `<module>.approve` | Four eyes: not the last person who changed the content. A sealed decision (B.2, kind `document.approved`). The statement holds the content hash, version, change note and source document. A new version row becomes current; the previous one becomes superseded. `approved_on` is set. |
| approved | Start revision | draft | editor | The working copy opens for editing. The current version stays current and is what everyone sees until the next approval. |
| approved | Retire | retired | permission `<module>.approve` | The current version becomes withdrawn. Open acknowledgement campaigns are closed. |

Rules enforced on the server:
- A `PATCH` that sets the status to approved is refused; only the action does that. A `PATCH` that changes content fields of a document in review or approved is refused with a clear message ("start a revision first").
- The version number must differ from every published one. The approve dialog suggests the next major or minor number. The `version` field becomes read-only in the form and is set by the action.
- The review and approval requests reuse the `approvals` table and *My work*. The approvals table gets a column `kind` (`workflow`, `document_review`, `document_approval`). `decideApproval` in `workflows.ts` already returns early when there is no `run_id`; it gets a dispatch to the document service for the new kinds.
- An organisation that wants a longer chain (for example the management board for the top-level policy, NIS 2 Art. 20) can set per document type: reviewers, approvers (users or groups), and whether approval needs one or all of them.

**As a capability (B.4).**
- `ModuleDef` gets `controlled?: { contentFields: string[]; versionField: string; approvedOnField?: string }`.
- `policies` sets it now. The scope (item 1) is a policy. `bc_plans` (item 10) sets it too.
- The generic code lives in `services/documents.ts`. The guard sits in `updateRecord` (`records.ts`), one check before validation: "is this a controlled module, and does the change touch content while not in draft".

**Interaction with policy acknowledgement.**
- Campaigns already refer to one version (`version_id`). They now refer to a version that cannot change, which makes the seal of each acknowledgement mean what it says.
- Publishing a version marked **major** offers to start a campaign for the same audience as the last campaign of the document (copy of `audience`), with the change note as the message. A **minor** version (spelling, layout) needs no new acknowledgement; the gap check accepts acknowledgements of the previous major version.
- The gap check `policy.no_acknowledgement` changes from "never sent" to "the current major version was never sent for acknowledgement".
- When a newer major version exists, campaigns for an older version that are still running show a warning with "close and start for the current version".
- The public acknowledgement page (`/a/:token`) shows the frozen version text, as now. For d.3-sourced documents see below.

**Interaction with the d.3 source document** (being built separately).
- A policy can mark one d.3 reference as its source. Stellwerk re-checks the d.3 document's version and state, and a gap check flags when the policy's version differs.
- With document control:
  - **At approval**, the statement includes the d.3 document ID, its d.3 version and state as last read, and when they were read. The approve action reads d.3 once more. If the d.3 version differs from the version being approved, or the d.3 state is not a released state (configurable list, e.g. "Freigegeben"), approval is refused with the reason. The approver can override with a written reason, which goes into the statement.
  - **Frozen copy:** optional per organisation (`documents.freezeSource`). At approval, the source file is downloaded from d.3 once and stored as an attachment of the version, with its SHA-256 in the statement. This makes the published version independent of d.3. People who acknowledge a policy may have no d.3 rights, and an auditor wants the exact text years later. Download uses the d.3 API with the service account and is read-only, like everything else in the integration.
  - **Later:** when the d.3 re-check finds a newer d.3 version than the current published one, the gap check (from the d.3 work) flags it. With document control it also offers "start revision from the new d.3 version", which opens the working copy and fills `version` and the source data from d.3.
  - The two pieces are independent: the d.3 check works without document control (comparing with the record's `version` field), and document control works without d.3. Only the approve action and the "current version" source need to agree on which version field counts. Recommendation: once both exist, the d.3 check compares with the current published version, not the working copy.

**Other registers that read the version.**
- Exceptions (item 5) record the version of each exempted policy in their approval statement. A new major version of the policy shows "approved against version 2.1, now 3.0" on the exception.
- Reports: the policy record list module shows the current published version and its date.
- The SoA report lists policies by their current version.

**Checks.**
- `document.never_published`: a controlled document in draft for more than 90 days with no published version (low).
- `document.review_overdue`: the existing `review_overdue` applies through `review_date`. Additionally: when `review_date` passes and the content was confirmed unchanged, "Confirm without change" sets the next `review_date` and records a sealed decision without a new version.
- `document.seal_broken`: a version whose stored data no longer matches its sealed hash (cannot happen through the API; this detects changes made directly in the database; high).
- `document.revision_stuck`: in draft or review with a current version, for more than 60 days (low).
- `document.approver_is_author` cannot happen by rule; no check needed.

**Web.**
- Record page of a controlled document:
  - Banner with the state ("Version 2.1 is in force since 03.02.2026. You are editing a draft of 2.2.")
  - Actions: submit, approve, start revision, retire, confirm without change.
  - Tab "Versions": list of published versions with who approved, seal state, and a diff between any two. The existing `RecordVersions.tsx` shows field history; a version diff of the markdown content is new.
- Content fields are read-only outside draft, with the reason shown.
- *Settings → Documents*: reviewers and approvers per document type, release states of d.3, freeze source copy.

**MCP.**
- `get_record` returns the current published version of a controlled document, plus the working copy marked as such.
- New tools:
  - `list_document_versions`
  - `submit_for_review`
  - no approve tool: approval stays with a person
- The AI assistant's context (`recordContext` in `routes/integrations.ts`) uses the current version for answers about "what the policy says".

**Migration.**
- Rename and extend `policy_versions` (above).
- For each policy in the approved status: newest version current, others superseded. Approved policies without a version row get one from their current fields, with `approved_by` taken from the existing row or empty.
- Policies in review stay in review; they can be approved through the new action.
- One sealed decision is written per migrated current version with the note "migrated from version 0.26; approval before document control". That way every current version has a decision, and the history is honest about what it knows.

**Docs.**
- `docs/guide/document-control.md`
- Update `docs/guide/policy-acknowledgement.md`

**Tests.**
- Status approved cannot be set by `PATCH`.
- Content cannot change outside draft.
- Four eyes.
- The version number must be new.
- Approval seals; tampering in the database is detected.
- A revision keeps the current version visible.
- Migration of the seed data and of a database from 0.26 (fixture).
- A major version offers a campaign; a minor one keeps acknowledgements valid.
- With a d.3 stub:
  - approval is refused when the d.3 version differs
  - the override is recorded
  - the frozen copy hash matches

**Open questions.**
- Minor and major: does the organisation decide per version (recommended), or does the version number decide (x.0 is major)?
- Is a qualified electronic signature (Swiss ZertES) for approvals needed by anyone? Recommendation: no. The sealed decision with the audit log is a controlled approval, not a legal signature. Say so in the docs.
- Should other registers (procedures as their own register, the BIA) be controlled? The capability allows it; switch it on per register in *Settings → Registers* later.

**Size.** M.

---

### Item 10: Business continuity and disaster recovery plans and exercises

**Goal.** Hold the continuity and recovery plans next to the BIA they serve, test them, and show for each critical process whether its recovery objectives were met in the last exercise.

**Requirements.** ISO 27001 A.5.29 (information security during disruption), A.5.30 (ICT readiness for business continuity: plans, and testing that recovery objectives are met), A.8.13 (backup: restore tests), A.8.14 (redundancy), A.5.24 to 5.26 (incident response, where playbooks are plans). NIS 2 Art. 21 para. 2 c (business continuity, backup management, disaster recovery, crisis management). ISO 22301 is the reference for organisations that go further.

**Data model.**

`bc_plans`, prefix `BCP`, group `register`, icon `life-buoy`, `controlled` (item 8):

| Field | Type | Notes |
| --- | --- | --- |
| `kind` | select | business continuity plan, IT disaster recovery plan, crisis management plan, incident response playbook, backup and restore procedure (required, list) |
| `scope` | textarea | Processes and systems covered |
| `activation` | textarea | When and by whom the plan is activated |
| `roles` | markdown | Roles, deputies and contacts |
| `steps` | markdown | Recovery steps, in order |
| `strategy` | select | hot standby, warm standby, cold standby, restore from backup, manual workaround, supplier |
| `achievable_rto_hours` | number | What the plan is designed to achieve (section "Capability") |
| `achievable_rpo_hours` | number | |
| `exercise_frequency` | select | every six months, yearly, every two years |
| `next_exercise` | date | Computed from the last exercise and the frequency (list) |
| `last_exercised` | date | Computed |
| `review_date` | date | |
| `version` | text | Managed by document control |

Statuses (document control): `draft`, `review`, `approved`, `retired`. Links: plan `covers` BIA, plan `depends_on` asset or supplier, plan `related` control (5.29, 5.30, 8.13).

`bc_exercises`, prefix `BCX`, group `assurance`, icon `calendar`:

| Field | Type | Notes |
| --- | --- | --- |
| `kind` | select | walkthrough, tabletop, simulation, technical restore test, failover test, full test (required, list) |
| `planned_for` | date | list |
| `held_on` | date | list |
| `scenario` | textarea | |
| `participants` | text | |
| `objectives` | textarea | What the exercise was to show |
| `achieved_rto_hours` | number | Measured time to recovery (section "Result") |
| `achieved_rpo_hours` | number | Measured data loss |
| `result` | select | passed, partly passed, failed (list) |
| `observations` | markdown | |
| `lessons` | textarea | |

Statuses: `planned`, `held`, `cancelled` (closed: `held`, `cancelled`). Links: exercise `tests` plan (one or more), exercise `caused_by` corrective action (for findings), exercise `related` incident (a real outage counts as an exercise: entered as kind "real event", which adds an option `real_event`).

**Whether the objectives are met.**
- A new computed field on BIA: `recovery_proven`, with the values:
  - proven
  - not met
  - untested
  - outdated (last exercise older than the frequency of the plan)
  - no plan
- It is computed by `services/continuity.ts`:
  - For each BIA, take the plans that `covers` it.
  - For each plan, take the latest held exercise that `tests` it.
  - Compare the exercise's achieved RTO and RPO with the BIA's `rto_hours` and `rpo_hours`. "Proven" needs both within target and the exercise passed or partly passed.
  - Also compare the plan's designed capability with the BIA targets. A plan designed for 24 h cannot serve a 4 h RTO; this is flagged even before any exercise.
- It runs on `record.*` and `link.changed` events for these registers and once at start, the same pattern as `refreshControl` in `assurance.ts`.
- `bc_plans.next_exercise` and `last_exercised` are computed the same way.
- Tasks for due exercises: like `testReminders` in `assurance.ts`, a task "Exercise of BCP-0002 due" is created 30 days before `next_exercise` for the plan owner.

**Evidence.** A held exercise that passed creates evidence for the controls linked to its plans (B.7), with the achieved figures in the description and `valid_until` from the plan's frequency. A failed one creates evidence with result failed, which turns the control's assurance to "failed" through the existing logic. That is correct: the control did not work.

**Checks.**
- `bia.no_plan`: BIA with criticality high or critical and no approved plan that covers it (high).
- `bia.not_proven`: `recovery_proven` is not met (high) or untested or outdated (medium).
- `plan.capability_short`: designed RTO or RPO longer than a BIA it covers requires (high).
- `plan.never_exercised`: approved plan without a held exercise (medium).
- `plan.exercise_overdue`: `next_exercise` passed (medium; the general `overdue` rule does not cover it because the field is not called `due_date`, so a specific rule).
- `exercise.failed_no_action`: failed or partly passed, and no linked corrective action (medium).
- `exercise.no_measurement`: a technical restore, failover or full test held without achieved RTO (low).
- The existing BIA check `objectives_met` (RTO longer than MTD) stays.

**Web.**
- BIA page:
  - card "Recovery readiness": target RTO and RPO, covering plans with designed capability, the last exercise with achieved values, and the verdict
  - colours from the verdict
- Plan page:
  - card "Exercises" with history and "Record an exercise"
  - controlled document banner (item 8)
- Dashboard tile: "Critical processes with proven recovery: 4 of 7".

**Reports.**
- Module "Recovery readiness": table of BIA, criticality, target RTO and RPO, designed, achieved, date of the last exercise, verdict.
- Stat tile `recovery_proven` (share of high and critical BIAs proven).
- Built-in report type "Business continuity status" for the management review and for NIS 2 reporting.

**MCP.**
- Registers covered.
- `isms_overview` adds the recovery readiness counts.

**Seed.** Three plans:
- crisis management
- IT recovery for the ERP
- backup and restore procedure

Exercises:
- a tabletop exercise, passed
- a restore test that took 10 h against an RTO of 8 h, partly passed, with a corrective action

One BIA without a plan.

**Docs.** `docs/guide/business-continuity.md` (BIA, plans, exercises and the verdict together).

**Tests.**
- Verdict for each case (proven, not met, untested, outdated, no plan).
- Designed capability shorter than target.
- Next exercise and the task.
- Evidence created and assurance follows.
- Plans are controlled documents (the guard from item 8 applies).

**Open questions.**
- Should a plan be "approved" only through document control, or is a simpler approval enough for small organisations? Recommendation: document control, since plans are documented information (7.5) and auditors ask for the approved version.
- Should incidents with an outage feed the verdict automatically (`related` incident with a measured recovery time)? Recommendation: yes, through the `real_event` exercise kind, entered by a person after the incident; not inferred.
- Crisis contact lists change often. Should they be a separate register (people and phone numbers) instead of markdown in the plan? It would be personal data with its own upkeep; markdown first.

**Size.** M.

---

## Part D: order of delivery

The order follows the dependencies (Part E) and puts what auditors ask for first.

| Release | Content | Why in this order |
| --- | --- | --- |
| 0.27 | B.2 sealed decisions, B.5 system checks, B.6 relations. Item 5 exceptions. Item 1 context and scope (without the scope as a controlled document). | Small, high value, and lays the shared ground. Exceptions are the first user of sealed decisions and the approval guard. |
| 0.28 | B.4 and item 8 document control, including the migration of `policy_versions`. The scope (item 1) becomes controlled. Integration with the d.3 source document, which should be done by then. | Everything that is approved later (plans, DPIA, exceptions referring to policy versions) builds on it. The migration is easier while fewer features read `policy_versions`. |
| 0.29 | B.1 and item 2a scales. Item 2b threat and weakness catalogue. | Touches many places in the web app; best done in one go before more heat maps and tiles appear. |
| 0.30 | Item 3 data protection. Item 2c protection needs that flow (needs processing activities and BIA). | Item 2c is most useful once processing activities exist. |
| 0.31 | Item 10 continuity plans and exercises (needs document control). | Builds on BIA, document control and evidence. |
| 0.32 | B.3 campaign engine. Item 4 training. Item 7 access reviews. | The engine is the largest shared piece. Doing both kinds together keeps it from being built for one. |
| 0.33 | Item 6 vulnerability management: register, findings, manual entry, NVD, KEV and EPSS. | Independent of the rest except exceptions (0.27) and protection needs (0.30) for deadlines and checks. |
| 0.34 | Item 6: Tenable VM and Tenable Security Center import. | Separated so the register can be used with manual and CSV data first, and the import is tested against real tenants. |

Item 6 has no dependency on 0.28 to 0.32 apart from the ones named. It can move earlier if vulnerability management is more urgent than training. In that case, deadlines ignore protection needs until 0.30, and the "internet-facing" factor works from the start.

---

## Part E: dependencies

| Item | Needs | Optional, if present |
| --- | --- | --- |
| 1 Context and scope | B.5, B.6 | 8 (scope as controlled document) |
| 2a Scales | B.1 | |
| 2b Threat catalogue | B.6 (`threatens`) | |
| 2c Protection needs | 2a, BIA (exists) | 3 (processing activities as a source) |
| 3 Data protection | B.2 (DPIA sign-off), B.5 | 2c (feeds asset needs), 2a (risk scales for privacy risks) |
| 4 Training | B.3, B.7 | M365 connection (exists) for phishing results |
| 5 Exceptions | B.2, B.6 (`exempts`) | 8 (policy version in the statement), 6 (accepted vulnerabilities) |
| 6 Vulnerabilities | B.8 | 5 (`risk_accepted` through an exception), 2c (protection needs in checks), TOPdesk or HTTP step for tickets (exists) |
| 7 Access reviews | B.3, B.2, B.7 | M365 connection (exists), HTTP connections (exist) |
| 8 Document control | B.2, B.4 | d.3 source document (in progress), acknowledgements (exist) |
| 10 Continuity | 8 (plans are controlled), B.6 (`covers`, `tests`), B.7 | 2c (availability needs from BIA) |

---

## Part F: things to watch across all items

- **Rights after an upgrade.** Every release with new registers needs its own `rights-0.xx` step in `seed.ts`, or existing installations see the new registers only as administrators. A test per release that starts from a database with the previous roles catches this.
- **Restricted records.** New registers with sensitive content default to restricted: DPIAs, phishing campaigns, access reviews of privileged accounts, and vulnerabilities on critical assets (open question: on by default or a setting?). The visibility rules in `records.ts` (`visibleSql`, `canSee`) already apply to records. Campaign items and findings are not records, so their routes must check the visibility of the record they belong to (`readable(req, id, module)` in `routes/records.ts`).
- **Audit log volume.** Findings and campaign items are not records on purpose. Their changes are audited per import or per decision, not per row.
- **Backups and restore.** New tables are in the same SQLite database and are covered by the backup. `SCHEMA_VERSION` grows with each migration, so an older version refuses a newer backup, as today.
- **Outbound calls.** Only items 4 (Graph), 6 (Tenable, NVD, KEV, EPSS) and 7 (Graph, HTTP connections) call out. All are off until an administrator enables them, and all follow B.8.
- **German and English.** Every label is `L(en, de)` in `modules.ts` and every interface text is in `web/src/i18n.de.ts`. German texts follow Swiss spelling (no ß).
- **Docs and tests per release.** Each release updates `README.md` (feature list), `docs/nav.json`, and the OpenAPI description. The `docs.test.ts` and `openapi.test.ts` checks hold the line.

---

## Part G: decisions

Taken on 21.12.2026. Where the answer was "as recommended", the recommendation in the item stands and is now binding.

| # | Question | Decision |
| --- | --- | --- |
| 1 | Item 1: obligations against single requirements or the whole framework? Swiss starter list? | Whole framework first. A starter list of Swiss obligations ships as an import from the empty register, titles in own words, links to fedlex, with a "last checked" date in the list so its age is visible. |
| 2 | Item 2: product or hand-set matrix? BSI wording? Impact per dimension? | Product (likelihood × impact) first; a hand-set matrix later as an option. Threats in own wording with a reference to the BSI number, no BSI text copied. Impact dimensions are texts per level in the method (for guidance), the risk keeps one impact value. |
| 3 | Item 3: DSG Art. 12 para. 5 exemption, advisor, processor view? | Exemption as help text only. Advisor as a setting (name, email) plus an optional user. Processor activities through the `role` field and a saved view. |
| 4 | Item 4: course player? Phishing providers? Per-person phishing results? | Tracking only, plus policy reading through acknowledgements. **Microsoft only** for phishing simulations. Per-person results are not stored by default: counts per campaign and group; a setting allows per-person results where a staff agreement permits it. |
| 5 | Item 5: one or two approvers? Merge with risk acceptance? | One approver by default; chains through the workflow `approval` step. Exceptions and risk acceptance stay separate and are linked with `related`. |
| 6 | Item 6: record per plugin? Write back? Other scanners? VPR? Restricted? | Kept simple: a vulnerability is a record that can be entered by hand, linked to assets, and moves through a small status flow (best practice below). One record per plugin. **Tenable is the only scanner connection.** Read-only, no write back. VPR shown when Tenable gives it. Not restricted by default; single records can be restricted as any record. The docs get a step-by-step "How to use the Tenable connection" (API keys, what is imported, how findings become records), because it is new to the team. |
| 7 | Item 7: personal links for outside reviewers? Recertification by manager? | **Yes to both.** See item 7, open questions. |
| 8 | Item 8: who decides minor or major? Qualified signature? Other controlled registers? | The approver decides at approval (minor: no new acknowledgement; major: the acknowledgement campaign of the previous version is offered again). No qualified electronic signature; the docs say the sealed decision is a controlled approval, not a legal signature. Controlled registers: policies (including scope) and continuity plans. |
| 9 | Item 10: document control for plans? Real outages as exercises? Contact lists? | Plans through document control. Real outages are recorded by a person as an exercise of kind `real_event`. Contact lists stay a section of the plan, not a register. |
| 10 | Release order | Order of Part D stands. |

**Vulnerability statuses (item 6, best practice).** The flow in item 6 stands: `open` (found, not triaged) → `in_progress` (owner assigned, fix planned) → `fixed` (a later scan or a check confirms it is gone; Tenable imports set this themselves), with the side exits `risk_accepted` (only through an approved exception, item 5) and `false_positive` (with a reason), and `reopened` when a scan finds it again. The remediation deadlines of item 6 (critical 15 days, high 30, medium 90, low 180, KEV 14, halved for internet-facing assets) are the defaults and a setting.
