<!-- Practical entry point for local development and documentation/media maintenance. -->
# Local development

[Overview](../readme.md) · [Documentation index](README.md) · [Test scope](#verify-a-change)

## Choose the code you need

Production runs [`main`](https://github.com/Poglavar/consensus-builder/tree/main), which contains the protocol, prediction-market and agent build. The hackathon submission is preserved as the tag [`colosseum-worlds-fair`](https://github.com/Poglavar/consensus-builder/tree/colosseum-worlds-fair). Check your branch before reproducing a live UI issue; public guides describe the deployed app.

## Where to change a feature

Use the same record and editing operations in the browser and MCP. For parcel sources, see
[how to register a provider](source-adapters.md#register-a-parcel-provider).

| Flow | Owner | Browser surface | MCP surface | Persisted record | Behavior test |
| --- | --- | --- | --- | --- | --- |
| Parcel/design geometry edit | `frontend/js/proposal-manager.js`, `frontend/js/proposals.js`, `frontend/js/parcels/live-fabric.js` | Map proposal editor and parcel controls | `ugt_edit_design`, `ugt_modify_design`, `ugt_draft_parcel_layout` | `design/v1` JSON and proposal storage | `backend/test/mcp-edit.test.js`, `e2e/tests/proposal-editor.spec.ts` |
| Source discovery and reads | `frontend/js/source-contracts.js`, `frontend/js/source-runtime.js`, owning `backend/*/sources.js` | Source explorer and map readers | `ugt_list_sources`, `ugt_parcel_context`, `ugt_get_design` | Source descriptors in `frontend/data/source-catalog.json` | `backend/test/source-contracts.test.js`, `backend/test/source-runtime.test.js` |
| Existing buildings' facts (height, storeys) | `frontend/js/buildings/building-fact-store.js`, `frontend/js/buildings/building-fact-sources.js` ([building facts](building-facts.md)) | No surface of its own: the Growth and Block editors, Permitted check, Effects, Plan stats, Compare plans, an agreement's Money tab and the square critic read through it | `ugt_compare` (removed buildings' heights, `removedHeights`); parcel context and Growth drafting still read the survey directly (step D2) | None: answers are kept for the session; a design snapshots the value it rests on | `backend/test/building-fact-store.test.js`, `backend/test/building-fact-sources.test.js`, `backend/test/mcp-compare.test.js` |
| Building/floor evidence | `backend/buildings/floor-models.js`, `frontend/js/building-floor-plans.js` | Building context and floor-model display | `ugt_inspect_design`, `ugt_import_model`, `ugt_edit_design` | Published floor-plan records and proposal attachments | `backend/test/mcp-assets.test.js` |
| Shared-plan editing | `backend/routes/shared-plan-sessions.js`, `frontend/js/shared-plan-session.js` | Owner handover, inspect and edit controls | `ugt_inspect_shared_plan`, `ugt_edit_shared_plan` | Accepted shared-plan revision/session | `backend/test/mcp-shared-plan-tools.test.js`, `backend/test/shared-plan-browser.test.js` |
| Corridors, roads and stations | `frontend/js/road-drawing.js`, `frontend/js/corridor-editor.js`, `frontend/js/corridor-profile.js`, `frontend/js/transit-stations.js` | Road/track draw tools and corridor/station editors | `ugt_draft_road`, `ugt_draft_track`, `ugt_draft_station`, `ugt_import_design` | Corridor/station `design/v1` JSON | `backend/test/corridor-profile.test.js`, `backend/test/transit-stations.test.js`, `e2e/tests/road-editor-complete-controls.spec.ts` |
| Buildings, blocks and spaces | `frontend/js/building-blocks.js`, `frontend/js/single-building.js`, `frontend/js/structures.js`, `frontend/js/structure-geometry-editor.js` | Building, urban-rule and park/square/lake editors | `ugt_draft_building`, `ugt_draft_urban_rule`, `ugt_draft_space` | Structure/building `design/v1` JSON | `backend/test/building-use.test.js`, `backend/test/single-building-geometry.test.js`, `backend/test/frontend-structure-edit-history.test.js` |
| Growth rule (existing buildings may grow) | `frontend/js/raised-existing-buildings.js`, `frontend/js/growth-entry.js`, `frontend/js/building-blocks.js` | +1, +2, +3 and Other on a clicked building and on a parcel selection, "Which buildings grow?", the Growth editor | `ugt_draft_building` (`typology: "growth"`, `growth`), `ugt_modify_design` (`set_floors`, `set_height`) | Building `design/v1` JSON, `typologyType: "growth"` | `backend/test/raised-existing-buildings.test.js`, `backend/test/mcp-constructors.test.js`, `backend/test/mcp-drafts.test.js`, `e2e/tests/growth-rule.spec.ts` |
| Design market cost and print report | `frontend/js/land-value-sources.js`, `frontend/js/proposals/design-market.js`, `design-market-ui.js`, `design-report.js` | Design → Market cost, Download design → Print or save as PDF | Read-only calculation and local printing. No design edits or new MCP writes. | Derived from the design site, immutable cadastral polygons and the city's configured market price zones | `backend/test/design-market.test.js`, `e2e/tests/design-market.spec.ts` |
| Named plans, stats and critics | `frontend/js/plan-workspace.js`, `frontend/js/plan-analysis.js`, `frontend/js/proposals/plan-measurements.js`, `frontend/js/proposals/plan-stats.js`, `frontend/js/proposals/plan-money.js`, `frontend/js/lists-panel.js` | Lists → Plans, Plan stats, Compare and critics, an agreement's Money tab | `ugt_draft_plan`, `ugt_inspect_plan`, `ugt_edit_plan`, `ugt_compare`, `ugt_publish_plan` | `plan/v1` JSON and `consensus.plan` index | `backend/test/mcp-named-plans.test.js`, `backend/test/plan-stats-render.test.js`, `backend/test/plan-money.test.js`, `e2e/tests/plan-stats.spec.ts` |
| Agreements and voting | `frontend/js/agreement-record.js`, `frontend/js/agreement-dialog.js`, `frontend/js/agreement-panel.js`, `backend/routes/agreements.js` | Agreement composer, details panel and voting | `ugt_draft_agreement`, `ugt_inspect_agreement`, `ugt_edit_agreement`, `ugt_propose_agreement`, `ugt_cast_community_vote` | `agreement/v1` JSON and `consensus.agreement` | `backend/test/agreement-accounting.test.js`, `backend/test/agreement-bridge.test.js`, `e2e/tests/agreement-editor-map.spec.ts` |
| Property offers and holdings | `frontend/js/property-offer-record.js`, `frontend/js/solana/property-offer-client.js`, `frontend/js/solana/property-offer-bridge.js`, `backend/routes/property-offers.js`, `backend/routes/holding-requests.js` | Market sheet, plot/building Ownership tabs, Lens requests and X-ray flat actions | `ugt_draft_property_offer`, `ugt_edit_property_offer`, `ugt_list_property_offer`, `ugt_get_property_offer`, `ugt_publish_property_offer`, `ugt_request_holding`, `ugt_list_holding_requests` | `property-offer/v2` JSON, `consensus.property_offer` and `consensus.holding_request` | `backend/test/property-offer-layout.test.js`, `backend/test/property-offers-route.test.js`, `backend/test/mcp-property-offers.test.js` |
| Prediction markets and points | `frontend/js/bets/bets-model.js`, `frontend/js/bets/bets-dialog.js`, `frontend/js/bets/lmsr.js`, `backend/routes/markets.js`, `backend/routes/bets-points.js` | Bets sheet, market dialog and points ledger | `ugt_markets`, `ugt_activity`, `ugt_approval_link`, and local market tools in `backend/agents/ugt-agent-tools.js` | On-chain LMSR markets and points ledger tables | `backend/test/bets-model.test.js`, `backend/test/bets-points.test.js`, `e2e/tests/bets-plan-plot.spec.ts` |
| Solana chain clients | `frontend/js/solana/`, `backend/solana/`, `blockchain/solana/programs/` | Wallet actions, funding progress and claims | Local agent scripts (`backend/agents/ugt-agent-tools.js`) | On-chain Solana accounts and transaction mirror | `backend/test/pledge-client.test.js`, `backend/test/funding-progress.test.js` |
| 3D model and photo views | `frontend/js/map-mode-loader.js`, `frontend/js/three-mode.js`, `frontend/js/three-snapshot-navigation.js` (camera and scenery bounds), `frontend/js/photoreal-mode.js`; X-ray on both views: `frontend/js/xray-controls.js`, `frontend/js/xray-2d.js`, `frontend/js/estimated-layouts.js` | 2D / Model / Photo mode switch and X-ray | `ugt_map_view`, `ugt_render_preview` | View state in URL and `plan/v1` saved view | `backend/test/three-mode-lifecycle.test.js`, `backend/test/three-snapshot-navigation.test.js`, `backend/test/photoreal-frame.test.js`, `e2e/tests/3d-mode.spec.ts` |
| In-app chat and MCP runtime | `frontend/js/chat/`, `backend/routes/chat.js`, `backend/agents/mcp-server.mjs`, `backend/agents/mcp-ground-runtime.js` | Hippodamus chat panel and hosted `/mcp` | All public `ugt_*` tools (`backend/agents/mcp-discovery.js`) | Private chat conversations and private MCP drafts | `backend/test/chat-conversations.test.js`, `backend/test/mcp-ground.test.js` |
| Parcel adapters and contracts | `backend/parcels/sources.js`, `backend/parcels/oss-database-source.js` (Croatian cadastre), `backend/parcels/source-contract.js`, `backend/parcels/byte-utils.js`, `backend/routes/parcel-provider-relay.js` | Map parcel loading and source settings | `ugt_list_sources`, `ugt_select_parcels` | Provider descriptors in `frontend/data/cities/*.js` | `backend/test/parcel-byte-utils.test.js`, `backend/test/parcel-ba.test.js`, `backend/test/parcels-under-versions.node.test.js` (PostGIS), `backend/test/source-contracts.test.js` |
| Static build and ratchets | `frontend/build-static.cjs`, `frontend/js/optional-tools-loader.js`, `backend/test/helpers/frontend-architecture-ratchets.mjs` | Production bundle staging and lazy loaders | None | `backend/test/fixtures/bare-scripts-baseline.json`, `code-file-ceilings.json` | `backend/test/frontend-static-build.test.js`, `backend/test/frontend-architecture-ratchets.test.js` |

## Run the map and API

Install Node.js, npm and the `serve` CLI used by `dev.sh`. Install the backend dependencies:

```sh
cd backend
npm ci
```

Configure the ignored `backend/.env` for the existing PostgreSQL/PostGIS installation and required datasets. Use one `DATABASE_URL` connection URL pointing at the shared `geodata` database and the appropriate application role. Keep credentials out of source control. Optional imagery, chain and AI integrations require their own configuration.

From the repository root:

```sh
./dev.sh
```

The launcher starts this checkout’s frontend and API on available local ports and prints the URL. Stop it with Ctrl-C. The map is plain HTML, CSS and JavaScript; its data-dependent flows still require a working API and datasets.

When running the hosted MCP worker locally, it listens on loopback port 3097 for public MCP access
and port 3098 for trusted API calls. Both listeners use the same private draft store; keep the
internal listener local to the API process.

## Languages and translation loading

`frontend/i18n/<language>.json` is the only source of translated UI copy, including feature,
feedback, privacy, report and language-switcher strings. Keep language names and locale metadata
in `LOCALE_CHOICES` in `frontend/js/i18n.js`; the first locale for a language is its default.
The map picker and satellite-page selects use this registry. Mark a satellite select with
`data-i18n-locale-select="locale"` (regional preferences) or `"language"` (one option per language).

`i18n-loader.js` loads English as a fallback and the selected language at startup. A switch loads
only that language. `i18n.loadLanguage(language)` shares in-flight and successful requests; failures
are reported and may be retried. All requests use one build token per page. Features must use this
loader rather than fetch or register their own dictionaries. Wait for `i18n.translationsReady`
before initial rendering; generated content should also listen for `i18n:translationsLoaded`.
That event follows dictionary registration and DOM translation, including on a language switch.
Locale-picker buttons use `BusyControl.track` while the dictionary loads.

To add a language, add its locale metadata and dictionary, and extend `PlanRecord`’s saved-view
language set. The parity test checks that the supported UI and saved-plan languages agree. Then run
the targeted headless unit checks below. Keep interpolation names identical (`{name}` and
`{{name}}` are both supported).
Plural entries use CLDR categories (`zero`, `one`, `two`, `few`, `many`, `other`) under the key;
`count` selects the form through `Intl.PluralRules`. The selected dictionary is exhausted before
English is considered, and English fallback uses English plural rules. Arabic uses `ar-EG` with
right-to-left reading. French defaults to `fr-FR`, Portuguese to `pt-PT`, Russian to `ru-RU`, and
Kazakh to `kk-KZ` with Cyrillic, left-to-right copy.
Registry metadata supplies document direction and resets it on a language switch. Native
names remain visible in every locale picker. Arabic quantities define all six CLDR forms. Map
geometry and technical addresses keep left-to-right direction; interface copy follows the locale.
For additional right-to-left languages, declare `direction: 'rtl'` and verify both desktop and phone
layouts, including a switch back to a left-to-right language.

```sh
cd backend
npx vitest run --maxWorkers=1 test/i18n-loader.test.js test/i18n-infrastructure.test.js test/i18n-locale.test.js test/i18n-locale-coverage.test.js test/building-count-plurals.test.js
```

These checks cover lazy requests, deduplication, retries, stale completions, dictionary shape,
duplicate keys, placeholders, coverage, plural forms and accidental inline multilingual tables.
Locale preferences add no new MCP operation. A saved plan can carry any supported UI language;
`PlanRecord` validates that language and supplies the MCP saved-view input schema and discovered
plan JSON Schema. `plan-record-schema.test.js` verifies registry parity and drafts plans in the new
languages through the real in-process MCP transport. Release the API and MCP service with this
shared-validator change before publishing the frontend, so saved plans in the new languages are
accepted throughout the write path. No database migration is needed.

## Private feedback inbox and Telegram

The web form at `/feedback.html` and MCP `ugt_submit_feedback` store reports in the same private
`consensus.feedback` inbox. Read it with the backend's database environment:

```sh
cd backend
node --env-file=.env scripts/feedback-inbox.mjs --list --limit 20
node --env-file=.env scripts/feedback-inbox.mjs --id RECEIPT_UUID
```

The API sends notifications through the existing `TELEGRAM_ACTIVITY_BOT_TOKEN`,
`TELEGRAM_ACTIVITY_CHAT_ID` and `TELEGRAM_ACTIVITY_THREAD_ID` configuration. Set these secrets in
the backend's ignored environment on the API host. Reports include their receipt, source, text
excerpt and optional page URL; link previews are disabled. Full text remains in the private inbox.
There is no public inbox endpoint.

Apply `backend/routes/feedback-ddl.sql` before starting the updated API; `deploy-backend.sh` includes
this step. The API owns delivery, with no extra cron job: it checks pending reports at startup,
after submissions and every minute, processing up to five per check. A failed attempt becomes
eligible again after five minutes. Missing Telegram configuration leaves reports pending.
`telegram_notified_at`, `telegram_attempted_at` and `telegram_attempts` in the inbox CLI show delivery
state. Identical submission retries do not resend a confirmed notification. Telegram and the
database do not share a transaction: a lost Telegram receipt or crash before saving success can
cause another delivery. The receipt ID identifies such duplicates. Test-mode API processes never
send notifications.

## Verify a change

Run the headless unit test files for the behavior you changed. For the public guide contracts:

```sh
cd backend
npx vitest run test/product-guides.test.js
```

Name the test files by hand and run backend tests from `backend/`. An entire suite is a separate,
potentially expensive run; choose it deliberately rather than treating it as a quick smoke check.

### Test layers

| Layer | Tooling and location | Targeted run | Whole suite |
| --- | --- | --- | --- |
| Backend API and frontend characterization | Vitest and Supertest in `backend/test/`; Node test runner for `*.node.test.js` (`backend/scripts/run-node-tests.mjs`, two files at a time) | `cd backend && npx vitest run test/<file>.test.js` | `cd backend && npm test` |
| Browser | Playwright in `e2e/tests/`, local frontend with fixture-backed API responses | `cd e2e && npx playwright test tests/<file>.spec.ts` | `cd e2e && npm test` (headless) or `npm run test:headed`; tagged subsets `test:smoke`, `test:core`, `test:features` |
| Feature and control inventories | `e2e/feature-inventory.json`, `e2e/control-contract.json` | `cd e2e && npm run check:features`, `npm run check:controls` | |
| EVM contracts | Foundry in `blockchain/forge-test/` (Hardhat tooling remains but holds no regression coverage) | | `cd blockchain && forge test` |
| Solana programs | Anchor and TypeScript in `blockchain/solana/tests/`, against a local validator | | `cd blockchain/solana && yarn test`, plus the [real SAS lifecycle test](../blockchain/solana/README.md#localnet-tests) |
| Production parcel smoke | `backend/scripts/smoke-production-bbox.mjs`, read-only | `cd backend && npm run smoke:prod:parcels` | |

### GitHub Actions

The [backend workflow](../.github/workflows/backend-tests.yml) runs Vitest, the native Node tests
and the Solana Rust unit tests. Vitest also uses the existing lockfile in `blockchain/solana`
for Anchor fixtures. The native tests use a disposable PostGIS database for mesh footprints,
planning diagnostics, points and city-token transactions. The workflow summary identifies the
live source-data checks that need a populated geodata database. Tests of the operator's shared
LLM pricing and ledger run where the sibling `agents/lib/llm-cost` checkout is present.

The [portable plan files](../.github/workflows/portable-plan-files.yml) and
[planning diagnostics](../.github/workflows/planning-diagnostics.yml) workflows run focused
regressions and Chromium file-handling checks. The workflows use the dependencies already locked
in this repository.

### Resumable test runs

A whole-suite run can be named, and then continues instead of starting over when it is killed:
the runner records every finished unit as it ends, and running it again under the same name skips
what is recorded. Name every whole-suite run.

| Suite | Named run | Unit recorded | Ledger |
| --- | --- | --- | --- |
| Vitest | `cd backend && TEST_RUN=<name> npm run test:unit` | test file | `backend/test-runs/<name>/vitest.jsonl` |
| Node test runner | `cd backend && TEST_RUN=<name> npm run test:node` | test file | `backend/test-runs/<name>/node.jsonl` |
| Playwright | `cd e2e && node scripts/run-resumable.mjs <name> [playwright args]` | test | `e2e/test-runs/<name>/playwright.jsonl` |
| Controls coverage | `cd e2e && TEST_RUN=<name> npm run test:controls` | test, with its control events | `e2e/test-runs/<name>/playwright.controls.jsonl` |

- A unit counts as finished when it passed, failed, timed out or was skipped. A unit that was
  running when the run was killed is not recorded and runs again; failures are not rerun (use a new
  name, or Playwright's `--last-failed`, for that).
- Every part ends with a summary across all parts, and its exit code is non-zero when any part
  had a failure. The controls report is built from the ledger, so it covers every part.
- Playwright runs need the wrapper, which passes the finished tests back as `--test-list-invert`;
  `TEST_RUN` without it is refused. An explicit `--reporter=<name>` keeps the ledger reporter.
- A failed Playwright test keeps its error messages and artefact paths in the ledger, and each part
  writes artefacts to its own folder (`<output>/playwright-<start time>`), because Playwright empties
  its output folder at the start of a run.
- A new name starts a fresh run. Delete `test-runs/<name>/` to reuse a name from the start.

### What the tests do not establish

- Browser specs check user actions and observable UI, map-layer, storage, geometry and request
  effects. Their API responses are fixtures and their wallet providers and RPC are mocked, so they
  do not verify production data, real wallet signing, RPC availability or devnet transactions.
  Real chain behaviour uses the local validator or the explicitly opt-in devnet path in the
  [hackathon build guide](hackathon-build.md).
- The feature inventory check confirms that the command registry and its index agree. Only a
  behavioral assertion in a passing run shows that a command works.
- The production parcel smoke checks `/health` and `/parcels?bbox=...` (response shape, CORS header,
  timings and a small concurrent burst). It does not establish broad production API parity.
- Visual regression and load testing are deliberately out of scope; accessibility testing is not
  set up yet.

Known gaps: read-only live checks for critical endpoints beyond the parcel bbox; one real,
low-value devnet transaction lifecycle verified apart from the mocked browser specs; documented
prerequisites for skipped cases; and browser-global calculations that are still tested through DOM
or script globals rather than as pure modules.

### Accessible map editing

Shared map editors use native fields, actions and disclosures, with presentation in
`frontend/css/geometry-controls.css` and the existing semantic theme tokens. The shared polygon
editor exposes numbered vertices, coordinate fields, metre-based moves and add/remove actions.
Park, square and building-surroundings editors expose an **Objects** list with search, position,
tree properties and removal; area editors also expose **Move area** and coordinate placement.
Changes use the existing geometry commit, validation and Undo paths. Coordinate moves use the
entered position directly; pointer snapping remains a pointer interaction.

Keep native controls mounted during geometry redraws so focus, typed values and expanded sections
survive. Use the shared map editor's `announce` method for results and progress, preserve focus on
entry and return, and retain an operable collapse button on narrow screens. Image descriptions
identify the authored design; enlarged duplicates remain decorative.

See [accessible map editing](accessible-map-editing.md) for controls, targeted coverage, MCP parity
and remaining limitations. No stored record or identity contract changes
are needed for these controls.

### MCP parity check

Every change to human editing includes this check, even when no MCP code change is needed:

- Identify the authored records and operations changed by the site editor. Confirm that an agent
  can inspect the relevant state and make the equivalent edits using existing granular tools.
- Reuse shared generators and validators. If existing primitives cannot express the operation,
  expose it through MCP and update the affected input/output schemas, discovery and editing docs
  in the same change. Preserve coupled fields, revision identity and confirmation requirements.
- Verify the affected MCP path with a targeted headless check or an existing relevant test, and
  report the evidence. If no MCP change is required, state which shared code or existing operation
  provides parity. A successful browser edit alone does not establish MCP parity.
- When releasing, include the MCP service deployment/restart if its code or imported shared modules
  changed, then verify discovery and the affected operation against that release. Update directory
  copy and packaged plugin instructions when their claims change; the endpoint normally stays the
  same. Release authorization remains separate from this checklist.

See [MCP editing](mcp-editing.md) for supported primitives and authored-field boundaries.

### Private shared plans: MCP parity

A browser owner starts a private session from an ordinary plan revision and grants an invited
agent editing control. `ugt_inspect_shared_plan` reads that exact accepted artifact;
`ugt_edit_shared_plan` delegates its granular operations to the existing plan editor. Browser
saves use the same plan and design validators. Both paths compare the session version and current
controller at commit, including after expensive edit work. Session saves and publication retain
canonical design and plan bytes on the server without an IPFS upload. Hosted discovery advertises
shared-session tools only when that service is available.

The browser uses ordinary plan import and parcel mutation for accepted changes, retains the
camera and unrelated local designs, and guards connected members before a local mutation commits.
Owner edits advance a pending local ordinary plan revision, retaining construction windows and
exact membership in both click stacks. The accepted server pointer stays fixed until explicit
save or handover. Saved/pending feedback and downloads use that same current revision; the existing
MCP inspection and editing operations provide parity without additional tools. The owner can undo
the latest eligible agent change after taking control and resolving pending local edits. An agent
holding control uses `ugt_edit_shared_plan` with `undoLastAgentChange: true`, the inspected version
and CID, and no content edit. Both paths restore the same stored artifact as a new session version.

Authenticated session events report the current version, CID, controller and actual agent-edit
activity; the browser fetches full state on a revision change. It retains unchanged map members
and applies the changed membership atomically. Receipts describe accepted changes outside the
canonical records; presentation only animates correspondence it can establish.

Owner lifecycle controls are separate from authored editing. Disconnect uses the same
owner-authenticated DELETE through the hosted MCP session API and the backend API. It removes
the current session regardless of version or turn; invitation capabilities cannot perform it.
The invited agent retains inspect/edit/undo parity without receiving owner control or a termination
tool. Browser-owner publication approval is a separate exact-version grant; the existing
`ugt_publish_plan` accepts a shared-session reference and checks that grant through the API before
calling the ordinary publication path. No new publication tool or account is required. Owner
takeover uses the latest accepted revision despite a stale browser version, and later agent saves
are rejected. MCP recovery distinguishes expired/deleted sessions, rejected capabilities, editing
turns and publication approval; only revision conflicts direct immediate reinspection and retry.

See [Student AI assistance](student-ai.md) for the handover, update and save workflow.

### Space models, furniture, enclosures and trees: MCP parity

- **Space models and GeoJSON corridors:** Parks, squares and lakes carry uploaded GLBs
  (`/structureProposal/modelUrl`, `modelName`, `rotation`, `source: 'upload'`), and roads/tracks
  import GeoJSON centrelines. `ugt_import_model` accepts `kind` (`building`, `park`, `square`,
  `lake`, `furniture`); `ugt_import_design` accepts GeoJSON polygons for spaces and
  LineString/MultiLineString centrelines through the site's `parseGeoJson` and `recordsFromImport`.
- **Furniture models, lamps and stalls:** Parks and squares assign one uploaded GLB per furniture
  kind (`/structureProposal/decorationDesign/models/<kind>` = `{url, name}`) and carry `lamps` and
  `stalls`. `ugt_import_model` (`kind: 'furniture'`) validates via `FurnitureModels.validateModelSummary`
  and `ugt_edit_design` normalizes furniture via `FurnitureModels` (refusing disallowed kinds with
  `furniture-kind-not-allowed`).
- **Park enclosures and play equipment:** `decorationDesign.enclosures`, `swings`, `seesaws` and
  `slides` are validated by `ParkEnclosures` through `ugt_edit_design` and refused on squares.
- **Tree height steps and pavement trees:** `ugt_edit_design` patches
  `/structureProposal/decorationDesign/trees/<i>/heightM` and `/pit` (`grille`, `grass` or `soil` on
  squares and paved surroundings; refused on green ground with `invalid-tree`).

## Lists and authoring boundaries

The agreement record, store and list labels load with the map. `optional-tools-loader.js` loads
the details panel for inspection, signing reviews and agreement term comparisons. Creating or
editing an agreement loads the editor and its stylesheet. Both views reuse the wording in
`agreement-presentation.js`. Ordinary Lists rows and plan comparisons use `AgreementList`
for labels. Apartment funding in the 3D view loads its own scripts independently.

The **Lists panel** contains **Designs**, **Plans**, and **Agreements** tabs. Each tab is one list: the
server's published objects and this browser's drafts, one row per object (a browser's copy of a
published object is its cache and joins that object's row). One **filters** section keeps the search,
the stage filter (Draft, Published and, for agreements, On chain), the ordering and, on Designs and
Agreements, the **Author** field across tabs. Author keeps the records whose author text equals it
(trimmed, ignoring case), asked of the index as `GET /designs?author=` and `GET /agreements?author=`;
chain-only rows carry no author and drop out while it is set. While it is set the address names the
list: `?city=<id>&lists=<designs|agreements>&author=<text>` opens that list filtered by that author
(`?lists=plans` opens Plans), and closing the sheet or clearing the field removes it.
Above the list, **Read from** shows the app-wide read source (**Our server**, **Chain** or **Both**;
the same choice as Settings → Read published records from, not a list filter, so Reset filters
leaves it). Our server lists every tab from its index; Chain lists agreements from the agreement
program's accounts, and Plans and Designs the plans those agreements name and the designs of those
plans (read from IPFS when the tab is shown, with progress in the list status and anything left out
named there), beside this browser's own and nothing from our server; Both lists the union. Whenever
the chain is read, each row is badged with the sources that hold it
([blockchain-flows.md](blockchain-flows.md), Flow 1).
Each tab starts newest first, using the same timestamp shown on its rows. Published records use
publication time when available, and drafts use their recorded creation time. Undated rows follow
dated rows. The published plan browse endpoint applies timestamp order before pagination. The
shared body supplies the inset for every tab. Plan-file import and imported-plan controls live
in Plans. The file format remains a plan, even with a single member; this presentation change
adds no authored fields or MCP editing operations. Record icons and subtle tints follow their type,
while action buttons retain accessible names and shared busy controls.
Search operates on loaded rows; published plans and agreements expose Load more. Designs retain
an explicit 1,000-row limit. Rows open their details in the click stack, which highlights their
geometry without applying a plan. Sharing uses each record's existing publication flow.

**Create plan** in Designs starts **Plan selection**: check designs, then Continue to the
**Plan composer** with those exact members selected. Saving opens the exact saved plan in the
current view's expanded Plan click-stack section. The composer chooses a name, member revisions
and saved view and writes only local storage. **Add to plan** opens a new composition or a reviewed
revision. A plan row offers **Create agreement** with that exact plan as its subject. Draft agreements
are reviewed and proposed in agreement details before their public link can be shared.

**Plan stats** and **Urban rooster** belong to each saved plan row. For Plan stats, `PlanAnalysis`
resolves exact members, obtains their source bindings and source parcels, and calls
`AgreementHeadless.materialize` with private fabric, ownership and storage ports; it does not read
or change the displayed composition, unapplied members count, unrelated applied designs do not.
Plan stats stays unapplied on purpose (user ruling 2026-10-28): plans that cannot stand on the map
together must still be comparable. A member this device holds a copy of is replayed on that copy's
own `cadastreParcelIds`, as applying it would; only members held nowhere here use the server
binding, which for an unpublished design can name fewer parcels than its pieces stand on.
**Compare plans** (Lists → Plans) adds checkboxes; **Compare** measures each chosen plan that way at
the default assumptions (`comparePlanStats` in `plan-stats.js`) and shows one table whose **Swap
rows and columns** turns between plans as columns and plans as rows. A plan that cannot be measured
keeps its place with the reason and a **Measure again** button; a column measured late joins the
scope and basis choices and is counted, checked and backed like the others. The figures are Plan
stats' own (`summaryTexts`), including **Plan area**: every parcel the plan stands on, once, plus its
open ground.
The table reads as a decision sheet for a city choosing among competing plans: beside Plan stats'
figures each column gives the existing parcels taken and buildings demolished (whole, in part,
footprint, floor area), the tallest new building, the floor-area ratio and site coverage over the
plan's land of everything standing after it, green (parks) and road area, the build-out in brief
(first–last period), its **Permitted limits** and the **agreements backing the plan**. The pure rules
are `proposals/plan-decision.js`, which MCP `ugt_compare` reads by too. Permitted limits run after the
core figures, one plan at a time, through `PermittedAdvisor.checkPlan` (the editors' check, never
superseded) on each new building of the whole plan: within limits, how many break them and their
floor area, no Permitted source here, or not checked with the reason. The backing block lists the
agreements published on that exact plan revision (`GET /agreements?plan=`, the design memberships'
reader) and this browser's drafts on it: decision rule, stage and chain status, and for a developer
crowdfunding round its lead (the sponsor's wallet, linked to Solana Explorer), lens and threshold,
target and deadline, and its progress read from Solana in one batched account read
(`solana/funding-progress.js`, loaded with `ensureOptionalTool('fundingProgress')`): USDC raised less
refunds, contributors, apartments reserved of offered. The user chose chain reads over storing
progress on the server; a failed read says why, never 0, and a failed agreements lookup offers Retry. The same progress line is a row of Compare
agreements' terms and a line under each crowdfunding card in Lists → Agreements. **Download CSV**
saves every row with a header of the columns' titles and CIDs, the agreements' terms and the
assumptions; **Print** prints the comparison alone (`@media print` in `css/modals.css`).
`proposals/present-state.js` (user decisions 2026-10-28) adds the ground: **Public land** is road
parcels, OpenStreetMap parks and squares (our server's Overpass chain via
`GET /osm-public-spaces` first, public Overpass from the browser when it cannot answer; user
decision 2026-10-28) and design pieces that are corridors, parks, squares or lakes; **Private land** is the rest
of the parcels. Each plan counts the existing buildings its designs do not clear (`/buildings/under`
over its parcels, demolition ground from `__demolitionPrefetch.collectDemolitionRegions` plus its
corridor pieces) beside its new ones, as **of which existing that remain** and **of which new**.
The first column, **Present state**, measures what stands today on the land chosen in **Present
state over the land of** (all compared plans, one of them, or another saved plan). Plan stats
shows the same land and building figures once they are read, after its other figures.
**Choose a critic** on a plan row opens the critic picker. The inspected plan's **Stats & analysis**
tab shares the same Plan stats and critic controls for that revision. Urban rooster runs the parcel grain
assessment. Cat measures the exterior sides of an authored square in the selected plan revision.
The Cat walks the square in the 2D map, marks walls and gaps, and lists each side for keyboard
inspection. It reads existing footprints near the square through the map's building sources and
uses the shared demolition rules for the plan. If that read fails, it shows a minimum based on
the plan's buildings and marks the remaining edge unknown. Beaver reads the construction schedule
and tests opening assumptions against an external road connection delay. The same evaluator accepts
the browser's month, test dates, access and servicing through `ugt_inspect_plan.openingScenario`.
Dog uses the plan's sidewalks, footways and crossings to measure walking access within five and ten
minutes. It shows one selected route on the map and can return the same route and coverage through
`ugt_inspect_plan.walkability`. Hare shares that routing and checks the directions and crossings
available to bicycles. Its lane score uses measured length by direction, separately from the share
of reached places and buildings with routes. `ugt_inspect_plan.cycling` returns the same assessment
and accepts an optional destination ID for a route. Closing a critic returns to its original plan
row or **Stats & analysis** tab and focuses the launch button. The Cat walks the measured square
perimeter. The Beaver visits sampled members in completion order and shows their opening status.
The Dog and Hare trace sampled routes from named residential buildings, highlighting their authored
plot or building footprint. These tours can be skipped and respect reduced motion. Owl and Crow are disabled
until their assessments are available.
Critic assessment introduces no authored edit;
square and building authoring still use the existing `ugt_draft_space`, `ugt_draft_building`, and
`ugt_edit_design` primitives.
The rooster scores the plan as it stands on the map (user ruling 2026-10-28): every member must be
applied, and `GrainScoreRules.appliedPlanGround` reads the members' pieces and ground from the
live fabric and the cadastral repository, with no binding and no headless replay. An unapplied
member is refused with the "apply every design" message. The rooster retains its colored portrait.
The old map-wide statistics button and `?planStats=1` applied-composition follower are removed.
No authored contract changes or new MCP editing operations are needed; MCP ground inspection uses
`AgreementHeadless.derive` over the same formation handlers. Targeted tests check the shared host,
exact-member/source resolution and unchanged map state while inspecting an unapplied plan member.

Record removal belongs only to Lists. **Delete draft** confirms and deletes an unpublished record,
which lives only in this browser; a published one has no delete (it is the server's, cached here),
but this browser's copy of it is removed with **Remove from this device**, and the published object
stays available through its link. A row only on the server has neither. Both confirmations are
destructive, and a design on the map comes off it first (`deleteProposal` unapplies before it
deletes). Removing a plan deletes its library entry, not its members or any
agreement's embedded plan reference. Membership inspection can still follow that reference.
The stored-plan list deliberately excludes plans inferred only from an agreement. The Share plan
dialog publishes or copies one saved revision and never edits membership.

`PlanComposition` carries canonical member content alongside the immutable `plan/v1` content so
later local design edits cannot change a saved plan. `PlanWorkspace` resolves and publishes those
exact revisions. The public plan format and publication policy are unchanged. Presentation uses
shared `CbDialog`, `BusyControl`, `btn` and `cb-actions` categories; `css/plan-dialog.css` and `css/lists.css` supply
layout and reads the shared theme roles from `css/primitives.css`.

MCP parity uses existing `ugt_draft_plan`, `ugt_inspect_plan`, `ugt_edit_plan` and `ugt_publish_plan`
operations, with the same `PlanRecord` validator and immutable member content. Adding a design is
an `ugt_edit_plan` add operation against the inspected CID; it returns a new private revision.
No new MCP editing tool or schema is needed: list removal changes browser storage only, not a
published record or authored membership. Lists adds no new authored fields. Targeted
`mcp-named-plans.test.js`, `plan-composition.test.js` and `plan-workspace.test.js` cover independent
creation, membership edits, old-revision isolation and exact dependency publication.

## Parcel layout handle presentation

On screens with a fine pointer and hover, parcel-layout nodes, midpoint insertion handles and
the rotation handle appear on hover or while dragging. Their hit areas stay active; boundary
segments retain their hover highlight. Screens without hover keep visible handles. This is a CSS-only
presentation change: authored geometry, editing gestures and validation are unchanged, so the
existing MCP `ugt_edit_design` geometry operations provide parity without a tool or schema change.

## Public guides and videos

English `frontend/how-to-use*.html` and Croatian `frontend/kako-koristiti*.html` share `frontend/css/howto.css`. Keep the language pairs, navigation anchors and procedures aligned. The hub links to each relevant walkthrough. Keep domain wording aligned with the [code-grounded vocabulary](vocabulary.md): distinguish source parcels, formed ground and authored plots; local application from named-plan membership; and observed evidence from legal or physical completion. State units, currencies and valuation bases wherever a money amount appears.

The deployed guide sources and [current packaged media](https://github.com/Poglavar/consensus-builder/tree/main/frontend/videos/howto/2026-10-26) are maintained on `main`. That media directory contains MP4, poster, WebVTT/SRT captions, transcript and a manifest. Players load on demand, expose fullscreen controls and include a readable transcript. Raw captures and browser state remain outside the public frontend. Videos are demonstrations of a recorded UI version; re-record them when that workflow materially changes.

## Deployment

Use the intended branch’s `frontend/deploy-frontend.sh` after committing and pushing the reviewed changes. The protocol branch supports a `BRANCH` override; inspect the entrypoint before running it. A normal frontend deploy builds and mirrors a complete release. A documentation-only publication must include its CSS and media before swapping HTML, and the committed files must also reach the production branch so a later release preserves them.

Verify the served HTML, captions, media content types and byte-range playback after publication. A successful upload alone does not establish that the CDN serves the new files.

### Newer-deployment check

Settings → Information shows the running build, which is the deployment-stamped `__BUILD_INFO`, and
a Check for updates button. `frontend/js/ui/app-updates.js` reads the same-origin `release.json`
with a fresh query parameter, `no-store` and a 15-second timeout, and validates its component,
schema, deployment counter, build ID and date. A larger deployment counter is an update, including
a redeployed rollback; an invalid or older response is a failed check and never reports the tab as
current. Deployed tabs check at startup, every five minutes while visible and on returning to the
tab, and overlapping checks share one request. An update shows a notice in the feedback stack.
Reloading is always explicit, uses the ordinary browser reload and is refused while an editor, road
drawing, blocking dialog or busy control is active. The review dialog names these blockers and
lists saved unpublished designs, plans and agreements from Lists. Its review buttons open the
corresponding draft-filtered Lists tab, where existing publication and deletion controls apply.
When there are no active blockers, Reload and keep drafts preserves these saved records without
requiring public publication. Local development builds are labelled
Development build and do not poll. `AppUpdates.check()` and `snapshot()` give browser agents the
same read-only state; no authored record or MCP operation is involved.


## Verified local preview links

Every localhost preview link shared with the user must explicitly include `backend`, `city` and
the intended location (`at`, plus camera/selection when relevant). This applies even when a local
API is running. Local pages normally target port 3000 and can retain `cb_dev_backend_base` and a
city in browser storage; a link must work independently of those saved settings.

Before sharing a preview, check the listening checkout, the browser's `getBackendBase()` and a
real parcel/building data response. A static page loading successfully or a backend health check
is not a source-data readiness check. Use a verified local API for local backend changes; the
production API can supply read-only source data. Copy the complete tested URL into the final
answer and check that its backend parameter survived: do not manually shorten the URL afterward.
Production read access does not establish write access: the production origin guard rejects uploads
from localhost. For model uploads and authoring, use this checkout’s local development API and verify
a real upload returns a retrievable model URL, plus complete building stock for land-take review.
A link without a city retains the browser's saved city. Do not change cities just to conceal a
source failure, and do not describe a mocked browser check as proof of live source availability.

### Bare-ground menu presentation

The first action reads **Draw a parcel**; its existing drawing operation is unchanged. It spans
both columns above three equal-width pairs of transport actions. Bare-ground copy reads
“Unsurveyed ground or a gap between parcels.” in all nine languages.

### Refreshing and closing the editor

There is no blanket native leave-page warning for unpublished designs. Publication is separate
from saving: designs persist automatically in the browser workspace, editor drafts persist as
edited, and saved plans and agreements remain in that workspace. Existing draft-flush and cleanup
handlers still run on exit. Unfinished SiteTool drawings and unsubmitted plan/agreement forms are
transient; removing the publication-based guard does not add autosave to those forms.

### Station placement and building inspection

The transport palette groups station creation into Road station and Track station. The latter
chooses Ground level, Elevated station or Underground before starting the existing map placement
tool; Cancel and Escape create nothing. Existing station geometry editors do not change levels.
MCP parity uses `ugt_draft_station` with the same canonical `stationType` values (`bus`, `tram`,
`elevated`, `underground`) and shared footprint/attachment validation. No new authored fields or
MCP operations are introduced. The station-tool schema descriptions and discovery metadata explain
the Road/Track grouping and canonical level mapping. `mcp-constructors.test.js` verifies the existing
creation path and `mcp-discovery.test.js` verifies that mapping.

Observed-building inspection has one UI owner: the Built section of the click stack. Public
inspection and restored selections enter that section in either map view. The planning inspector
is shared rendered content, kept hidden when an observed-building record is not hosted.
These read-only presentation changes do not change MCP source-data inspection.
