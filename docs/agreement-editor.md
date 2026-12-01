<!-- Implementation contract and verification evidence for the plan-first agreement editor. -->
# Plan-first agreement editor

Agreement creation selects an independently saved immutable plan. Its designs are read-only in the Input parcels tab. Rules contains the decision scheme, compensation controls and buttons for the separate ownership-rights and lens dialogs. Output parcels assigns each piece to one input parcel's party, Proposer or Public. Persons shows each party's land and cash contributed/received, including the balancing sponsor, with no person-level cash edits.

Every input parcel is exactly one abstract party, `parcel-owner:<parcelId>`, shown as “Owner(s) of parcel X”; an affected neighbour (see [Affected neighbours](#affected-neighbours)) is a party of the same kind that gives a right and no land. Allocations and cash lines never name people; the rule can carry a rights snapshot naming them. Ownership rights (the Parcel ownership rights dialog, or the default snapshot from local owner records) live only in the rule and do not change the parties or allocations. When they name people, Input parcels lists each parcel's owners and shares and Persons adds **Persons by ownership rights**: per person, land put in and received and cash, derived by `AgreementPersons.personPositions` (person k co-owns every output allocated to parcel i's party at share s[k][i] and receives that share of the party's cash, split per parcel into whole cents by largest remainder). Parcels without complete rights stay one allocation party in the ledger; their placeholder identities never count as resolved owners for approval.

Area compensation is `(contributed area × (1 − contribution ratio) − allocated area) × rate`, rounded to integer cents per party. The selected scheme caps the allowed contribution ratio. The sponsor supplies or receives the cash difference. No-cash rules generate no cash lines. Saving and HTTP publication reject unbalanced land, unknown input areas, named input holders, missing or multiple output recipients, recipients that are not an input parcel's party and cash inconsistent with the rules.

This intentionally retires joint output allocations, implicit carried-holder outputs, manually entered cash terms and named input holders. Recreate affected experimental agreements. Input co-ownership is expressed by the rights snapshot, not by the agreement's parties.

## Ownership and the Colombian preset

The shared core keeps three identities separate: the parcel allocation party (`parcel-owner:<id>`),
the rights holder (`ownerId`) and the signer acting for that holder (`actorId`). Ownership can be
resolved after drafting without changing output recipients or parcel-level cash. Uploading it changes
the committed agreement CID and approval context, so prior decisions cannot carry over.

The Colombian preset requires at least 51% of the input area, at least two distinct approving input
owners and the separate authority decision. The Dutch minimum of three owners uses the same
`minParties` field and evaluator. Multiple parcels of one owner still count as one owner; two
co-owners of one ground parcel count as two. Unknown rights show an unresolved minimum check and
allow drafting/publication, but never pass the approval tally. A known insufficient owner count is
a scheme validation error. This intentionally corrects the experimental parcel-count behavior;
recreate affected agreements and collect new decisions rather than treating earlier decisions as
verified under the corrected evaluator.

Every area test uses the existing convention that all counted co-holders of a parcel or lease must
approve before its counted area is credited. This is explicit in the rule text; jurisdiction-specific
co-owner voting authority still needs confirmation. No alternative co-owner mode is implied.

The Bogotá demo uses ordinary ground lots. Horizontal-property apartments require a separate legal
unit/ground relationship: overlapping unit rights cannot be added as extra ground parcels. Community
polls remain separate from owner approval. A tenant beneficiary/obligation module is deferred until
a concrete eligibility unit, amount basis and funding responsibility can be specified.

Bogotá's native currency is COP. Colombian Spanish (`es-CO`) uses the Spanish dictionary with
Colombian number/date formatting; selecting a display locale does not convert cash. Agent-created
agreements use the plan city's currency when none is supplied, just like the human editor.

## MCP parity

`ugt_draft_agreement` requires an existing named plan. `ugt_edit_agreement` accepts terms, allocations, ownership rights, full decision rules (including authority policies, scheme identity and lens members) and settlement controls. Both draft the same abstract parties as the editor; supplied rights go into `rule.approvalConfig.rights` only. `ugt_draft_agreement` and `ugt_inspect_agreement` return `persons` (the derived per-person positions) when the rule carries rights, else null. It can select another existing plan, but cannot edit designs or invent a plan. Shared `AgreementRecord` normalization, settlement and validation drive browser, MCP and HTTP accounting. Runtime checks cover German authority rules, lens/rights revisions, derived payments, retained plan identity and rejection of composition edits.

## Verification

Final targeted headless unit checks: 401 tests across 16 explicitly selected files passed, in separate runs. This is not a full suite. Final headless Playwright checks: four tab/editor cases and one private-plan application case passed. A dedicated headed browser also created a real Zagreb layout, saved a plan, opened its agreement, changed its German scheme and public allocation, and saved/read back a valid balanced agreement. The resolved API was the local checkout; exact input parcel lookup returned one feature, and invalid POSTs to the plan/agreement routes returned validation errors without publication.

Iteration record (all runs completed unless noted):

| Targeted headless check | Result during iteration |
| --- | --- |
| Initial record/store/ground/named-plan unit files | 81 passed, 49 failed; obsolete contracts and sandbox HTTP binding errors |
| New accounting unit file | 6 passed, 1 formatting assertion failed; corrected, then passed |
| Record unit file | 47 passed after explicit-allocation fixture updates |
| Ground unit file (worker) | Tool timeout; result unverified, covered by subsequent completed runs |
| Five shared unit files | 129 passed, 1 invalid ground fixture failed; corrected |
| Four shared unit files | 83 passed |
| Publication/rendering/locale/docs unit files | 141 passed, 45 failed; old fixtures and translation/discovery assertions corrected |
| Seven shared/locale unit files | 166 passed |
| Sync/panel unit files | 69 passed |
| MCP focused unit runs | Passed at each completed revision; final four files contain 40 passing tests |
| Route/docs unit runs | Alternate-input fixtures corrected; 3 route failures were traced to running from the repository root where proj4 could not resolve; correct backend working directory: 81 passed |
| Final accounting/record/MCP unit files | 94 passed |
| Product-guide unit file | 44 passed, 1 retired valuation-copy assertion failed; corrected: 45 passed |
| Initial four Playwright cases | 1 passed, 3 failed; tab overflow and a dialog-close locator corrected |
| Four Playwright cases after layout correction | 4 passed |
| Four Playwright cases after concurrent Plans-dialog integration | 4 passed |
| Private saved-plan application Playwright case | 1 passed |

Concurrent plan-editor work changed shared entry points and locale dictionaries during this task. Its changes were preserved. Agreement tests were switched to the new Plans dialog; mixed files are left uncommitted rather than attributing another session's edits to this change.


## Input inspection and scheme copy follow-up

Input parcels and plan designs now share the same semantic button/list component and typography. Hover and keyboard focus draw temporary shared map outlines. Clicking (including Enter) keeps an inspection outline without opening another panel or changing the agreement; switching tabs, refreshing the plan or closing clears it. Parcel outlines use the immutable cadastral input even where the applied layout has replaced it. Parcel ownership rights is below the Input parcels plan selector; lens controls stay in Rules.

Research-template labels and legal/research disclaimers were removed from rendered agreement scheme controls and the approval card. A translated warning-colored Experimental pill sits beside the Rules control; scheme facts and sources remain visible.

MCP parity: these changes affect inspection and presentation only. Existing `ugt_inspect_agreement` still supplies input land, designs, output pieces, parties and rules; rights and lens edits use the existing agreement terms operations. No authored record, validation, schema or MCP mutation changed.

Verification: targeted headless unit runs passed (agreement store/accounting: 40 tests; approval setup/regimes/review and locale coverage: 60 tests). Two targeted headless Playwright cases passed for input inspection and rights/lens dialogs; one further case passed for the Experimental pill and absent English/Croatian disclaimers. The inspection-row case was rerun after aligning both row titles and passed again. None were stopped. Headed verification used real source parcel lookup and the same local frontend/API checkout.


## Proposer acquisition and bulk allocation follow-up

Output parcels offers Set individually, Proposer and Public land. The bulk choices write an explicit allocation for every output and disable/grey its individual selector. Switching to individual mode retains the assignments. Saved all-Proposer/all-Public allocations reopen in that bulk mode. Individual selectors also offer Proposer, supporting mixed private, owner and public allocations.

**Randomize** (2026-10-28) is an action in the same select, not a lasting mode: it shuffles the persons, gives each piece in turn to the next one, so every person receives a piece before anyone receives a second, then starts the order again. The selects stay editable and the select shows Set individually afterwards; choosing Randomize again reshuffles. It is disabled when the inputs name no persons. Above the pieces a line counts the persons without a parcel and those with more than one, when any. The tabs of the editor and of agreement details carry counts: Input parcels (n), Output parcels (n), Persons (n). MCP parity: no change, since an agent already sets every allocation explicitly through `ugt_edit_agreement`, and the counts are viewing only.

The shared contract adds `{kind: 'proposer'}`. It needs no input ownership or connected wallet. The ledger reports `proposerM2` separately from input parties and public land. Input owners retain scheme-derived compensation; the sponsor balances cash. Persons shows proposer land and balancing cash together; saved allocation/ledger views identify Proposer too. No existing record requires a migration.

MCP parity: `ugt_draft_agreement` and `ugt_edit_agreement` accept proposer allocations through their shared typed union; `ugt_inspect_agreement` reports proposer area and the derived cash schedule. Bulk assignment uses the existing explicit list of output hashes. Shared record normalization/settlement and HTTP validation accept the same recipient kind. Tool discovery copy and the public recipe JSON Schema describe it. Runtime and schema tests cover drafting, editing and inspecting proposer acquisition, with immutable prior agreement identity preserved.

Verification (targeted runs only, none stopped):

| Run | Result |
| --- | --- |
| Headless unit: accounting, store, panel, MCP, locale (5 files) | 111 passed, 1 failed: new MCP fixture lacked explicit output recipients |
| Headless unit: MCP, record, HTTP routes (3 files) | 96 passed, 21 failed; 20 route failures and 40 listen errors from sandbox socket binding; the MCP fixture correction had not applied |
| Headless unit: MCP and HTTP routes with local binding enabled (2 files) | 68 passed, 2 failed: incorrect inspection operation in the new test and one transient route HTTP 401 |
| Headless unit: MCP and panel after test corrections (2 files) | 48 passed, including the new saved-panel case |
| Headless HTTP unit: the single route case that returned 401 | 1 passed, 62 skipped |
| Headless Playwright: bulk proposer case | 1 passed |
| Headed Playwright: bulk proposer case in background Chrome | 1 passed; rendered screenshot confirms bulk selector and grey per-parcel selectors |

Across the seven unit files, all 223 distinct cases have a passing result. The new accounting case verifies HTTP validation of a published proposer allocation. Browser checks cover public/proposer bulk switching, disabled selectors, selective allocation, derived compensation, saving and reopening.


## Focused agreement authoring and shared lens follow-up

Agreement authoring now uses a native modal host around the existing dock. The map and all unrelated controls are inert, keyboard focus stays in the flow, and map highlighting still works from the input/design rows. Background clicks do not dismiss it. Ownership and shared lens dialogs are hosted in the same top layer. Create/Cancel restores the panel's original parent and normal page interaction; Escape remains owned by the modal router, and typing does not accidentally cancel the agreement.

The editor uses one spacing/type scale, a single tab treatment, shared parcel/design/allocation row padding, restrained section dividers and consistent field backgrounds. The redundant Agreement rules heading is removed. Footer buttons split the row equally: Cancel/Create agreement for a new record, Cancel/Save agreement for an existing one.

Lens is a small section with the same striped glasses button as agent details, centered in its own row. It lists up to eight members for any binding agreement, crowdfunding included. With two or more members a **Confirmations needed** select sets `rule.lensThreshold` (default any one, stored only above 1), and one line states the rule (“Any 1 of 3 must confirm”), lists every member key and says when the developer is one of the verifiers. Profile buttons match the avatar's outer width, including on phones. Agreement authoring opens the same shared lens dialog and preserves its chain-specific EVM/Solana editor. Edits update the persisted default; future agreements copy it. An existing agreement's snapshot can be edited independently, and opening it does not silently replace the default. Saved agreement snapshots remain unchanged when the profile/default changes.

MCP parity: the authored field remains `rule.lens`, with no new serialized lens preference or record format. Existing `ugt_draft_agreement`/`ugt_edit_agreement` full rule editing accepts the same explicit member keys and preserves revisions; `ugt_inspect_agreement` and returned canonical agreement content expose that snapshot. Browser persistence is the existing local lens preference; MCP callers supply the desired explicit lens. The existing MCP rule/lens runtime tests passed in the targeted unit run. Modality, visual styling and button labels add no authored fields or MCP operations.

Verification: seven targeted headless unit files passed (91 tests). Six targeted headless Playwright agreement cases passed, covering blocked map/page input, focus containment, Create/Cancel restoration, footer equality, shared lens defaults and saved snapshots, ownership dialogs, phone layout, map-list inspection and removed rule heading. Two additional targeted headless Playwright profile/lens cases passed, verifying avatar-width alignment at desktop/phone sizes and default/scoped edits on both EVM and Solana paths. No tests were stopped.


Two targeted headed Playwright layout cases passed, followed by three targeted headed cases after saving screenshot artifacts and adding Escape assertions. The latter checks that Escape first closes the lens dialog and then the agreement, with full interaction restored. Desktop screenshots of all four tabs and a phone Rules screenshot were visually inspected. The real preview additionally confirmed equal 179px footer buttons, the 70px centered lens button and native modal blocking. Its explicit local API returned one real cadastral parcel and a complete one-parcel design binding (both HTTP 200); frontend and API listening process working directories matched this checkout.


## Plan click-stack layout and return context

Plan section actions now share a two-column row with equal-sized Share plan and Create agreement buttons. Agreements and included designs use full-width rows with matching group insets and spacing, in both stack renderers. Creating an agreement from this section retains the caller behind the native modal. Header close, Cancel and Escape return to the same expanded plan, map point and selection, with map focus restored. Creating successfully opens the new agreement in the same stack, in its expanded Agreements section (ClickStack.showAgreement, as a counter-agreement does), instead of a different dock. Other entry points retain their existing post-save behavior. Phone dismissal uses the shared sheet handle, Cancel and Escape; its header X is intentionally hidden by the shared mobile sheet style.

MCP parity: these changes affect navigation, focus and presentation only. The authored plan and agreement formats and editing fields are unchanged. Existing plan inspection and agreement draft/edit operations still edit the same content; no new MCP mutation or schema is needed.

Targeted verification: five headless unit files passed (110 tests: memberships, stack sharing/panel, optional tool loading and agreement store). The initial three-case headless Playwright run had one pass and two failures: the creation assertion needed an explicit recipient selection, and the phone test tried to click the intentionally hidden header X. The creation check now selects Proposer and the phone check uses its visible sheet dismissal controls. No runs were stopped.

A two-case targeted headed Playwright run passed desktop return/create/list refresh; the phone case repeated the hidden-X locator issue before the phone test was corrected.

Final verification: the corrected phone case passed in a targeted headed Playwright run; its screenshot and the desktop screenshot were visually inspected. All three targeted headless Playwright cases then passed, covering both viewport widths and the independent-agreement list. The verified preview still resolved the local API; real parcel lookup and complete design binding both returned HTTP 200. No tests were stopped.


## Agreement stack section and Plan navigation

User decision: Agreements belongs above Plans in the click stack, scoped to the selected exact Plan revision. Multiple agreements use the shared instance selector. The section shows decision terms and owner allocations, with Agreement details opening the full record. Community agreements do not display allocation terms. The same controller serves map and model-view stacks, refreshes local saves, paginates the public index and rejects stale responses after a plan switch.

Agreement details now renders its Plan entry as a button for both saved and published records. It reads the exact plan/design snapshots, then selects/expands Plan in the current view. It does not navigate to a `/plans/` route, import/apply designs, replace the workspace or move the camera. Read-only agreement inspection can use the button too. Plan snapshots opened this way remain in the stack while reverse membership queries complete.

MCP parity: no authored field, schema or editing operation changed. Agreements still name one exact `planCid`. Existing `ugt_get_plan` and `ugt_inspect_agreement` inspect those revisions, and `ugt_parcel_context` supplies contextual agreements. The new stack section is read-only navigation over the same records. Exact-plan index filtering and cancellation are verified through the shared membership unit tests; no new MCP mutation is required.

Targeted verification runs (none stopped):

| Type and scope | Result |
| --- | --- |
| Headless unit: memberships, map model/panel, 3D stack, agreement panel, sharing (6 files) | Initially 120 passed, 8 failed: obsolete link/list assertions and incomplete module/translation fixtures |
| Same six headless unit files after fixture/API updates | 130 passed |
| Headless Playwright: Plan navigation and phone agreement section (2 cases) | 2 passed |
| Headless unit: memberships, locales, optional loader (3 matching files) | 60 passed, 1 failed on in-progress voting translations from another session |
| Headless Playwright: plan switching, return/create and 3D scope (5 cases) | 3 passed; 2 3D cases exposed missing scope initialization on direct plan opening |
| Headless Playwright: 3D scope at desktop/phone widths after initialization fix | 2 passed |
| Headless unit: memberships (including stale response), 3D stack and map model (3 files) | 51 passed |
| Headed Playwright: Plan navigation and phone layout | 2 passed; screenshots reviewed |
| Headless unit: locale coverage after concurrent translations completed | 22 passed |

Concurrent voting edits share agreement-panel.js, index.html, locale dictionaries and vocabulary.md. Their edits are preserved; mixed files are left uncommitted according to the workspace rule. The navigation hunks in agreement-panel.js replace the Plan link, allow the action in read-only inspection and call ClickStack.showPlan; locale hunks add clickStackRelations.chooseAgreement; vocabulary updates the plan/stack relationship.

A final targeted headless Playwright Plan-navigation case passed after omitting allocation terms for community agreements. The final case checks the shared selector/terms layout; the earlier headed screenshots were visually reviewed. The broader locale-coverage check is green after the concurrent voting translations were completed.

Preview verification: the frontend/API listening processes belong to this checkout; the browser resolved the explicit local backend. Real cadastral lookup returned one feature and a complete design-binding response (both HTTP 200). The 3D checks exercise the real stack DOM/CSS without booting the scene renderer. The changed Plan-button assertion in agreement-panel.test.js stays with its uncommitted mixed implementation file.

## Adjacent levels and integrated agreement properties

The stack now displays the selected level and its nearest available neighbour on either side in both views. The complete hit inventory remains intact, and clicking a neighbour moves the visible window. The raw-coordinate footer is removed. The expanded Agreements section hosts the existing full properties renderer and actions, replacing the compact summary and separate details surface. Published read-only records use the same surface without importing designs or agreements. Local edits return to the same section; changing the referenced plan reopens the agreement in its new context. Membership refreshes preserve the hosted body, its controls and current selection while updating pagination and selectors.

Phone properties scroll within the shared sheet. Long 3D source cards shrink within their available height so adjacent headings remain reachable. The duplicate agreement panel header is hidden when hosted; a single agreement retains its name in the stack heading.

MCP parity: no authored field or operation changed. The same AgreementDialog, AgreementStore and AgreementPanel controllers edit and display the existing record contract. Existing `ugt_draft_agreement`, `ugt_edit_agreement` and `ugt_inspect_agreement` cover the authored content; the targeted headless `mcp-plan` and `mcp-ground` checks passed (17 tests). No new tool or schema is needed for this navigation change.

Targeted verification runs:

| Type and scope | Result |
| --- | --- |
| Headless unit: model, map panel, 3D stack, relations, agreement panel and sync (6 files) | 154 passed |
| Headless Playwright: adjacent levels and full properties (1 case) | Passed |
| Headless Playwright: navigation, switching, mobile, read-only and 3D scope (7 cases) | Stopped after 3 failures: a noncanonical read-only fixture and 2 initial park-setup timeouts; 4 cases did not run |
| Headless Playwright: isolated Plan navigation with trace (1 case) | Passed |
| Headless Playwright: switching, mobile, read-only, 3D scope and editing (6 cases) | 5 passed; editing failed during initial page navigation before feature setup |
| Headless Playwright: isolated editing with a longer navigation allowance (1 case) | Passed |
| Headless unit: the six controller files plus memberships (7 files) | 177 passed, 2 stale action-button assertions failed after a concurrent action layout change |
| Headless unit: agreement panel after updating those assertions (1 file) | 41 passed |
| Headless Playwright: 3D stack sizing (10 cases) | 7 passed, 3 failed: 2 hardcoded padding expectations and 1 phone card-shrinking defect |
| Headed Playwright: phone agreement layout plus desktop/phone short and long cards (5 cases) | 5 passed after padding assertions and shrinking correction |
| Headed Playwright: phone agreement scroll reachability (1 case) | Passed; top and scrolled-bottom screenshots visually reviewed |

The read-only fixture now uses canonical PlanRecord creation. The 3D checks exercise stack DOM/CSS without starting the scene renderer. Browser source verification used the explicitly selected local API: one real cadastral parcel and complete design binding returned HTTP 200, and both listening processes belonged to this checkout. Dedicated verification Chrome was closed. Mixed files containing concurrent semantic, voting and layout changes remain uncommitted; their edits are preserved.

## Properties tabs

Agreement properties live in the expanded stack section, with status and primary actions above the
tabs. Overview holds the plan, designs, publication, applicable voting and chain controls; Input
parcels, Output parcels, Persons and Rules have their own tabs, with counts for inputs, outputs and
persons. Community agreements omit the allocation and person tabs. The tabs share the panel width
equally with wrapped labels, the selected tab survives refresh, and arrow keys, Home and End move
between tabs.

Design, input, output and person rows preview their geometry on hover or focus; a click frames and
highlights the object while the agreement stays open. Inputs show original cadastral geometry,
outputs the agreement's exact geometry, designs their displayed revision, and persons their
contributed parcels and explicitly allocated outputs. Published read-only records allow the same
spatial inspection without authoring actions. Hash-only outputs get no fabricated geometry. A
design's Overview metric is Source parcels; its Formed parcels list excludes remainder land, using
the shared formation helper's structure, building, corridor and layout-plot roles.

## Agreement record and signing review

**Agreement record** (an action of every agreement, read-only ones included) opens one page that
holds everything about the agreement: its identity (title, CID, plan and plan CID, sponsor wallet),
decision rule, deadline, lens members by directory name and key with the threshold, a crowdfunding
round's target and contract, input parcels with their owners, every allocation, the ledger by party
and by person, the on-chain account (status, decision, confirmations, account; read when the panel
has not read it yet) and the signed decisions the relay holds, verified. **Print or save as PDF**
prints that page alone from a frame that loads only `css/agreement-record.css`. The record has no
inspect controls. Accept and Approve reviews (proposals/approval-panel.js) include **What you sign**:
the same identity and terms, and the ledger rows of the signer's parcels (an authority sees every
row), with a link to the record. Both are built by `recordHtml` and `signingSummaryHtml` in
agreement-panel.js from the panel's own renderers.

A connected wallet that is one of a minted agreement's lens members sees **Confirm as lens member**
in On chain, also in a read-only view. It records that member's own decision and, when that
completes the lens, executes the agreement in the same transaction
(`AgreementBridge.confirmAsMember`; the rule in `agreement-decision-plan.js`, shared with the lens
service). MCP parity: `ugt_approval_link` action `confirm-member`; `ugt_inspect_agreement` already
returns the record's content.

An authority decides alone under a rule with no owner test: a scheme whose family is authority-led,
or Custom rules with no test and **An authority must also approve**. Such a rule needs no ownership
rights and no input parcels. When the authority's id is its wallet key and the same key is a lens
member, that wallet's **Confirm as lens member** is the authority's decision: one transaction records
it and executes the agreement, with no signed decision and no lens service. The Rules form says so
beside the authority id, and the Owner decisions card points to On chain while that authority has
not decided. A required authority keeps its own id even when the same body holds land under another.
MCP parity: the rule is the agreement's `rule.approvalConfig`, edited like every other rule field.

## Source parcel geometry in the commitment

A published agreement commits to each source parcel's own representation. An unchanged whole parcel
keeps its source MultiPolygon, even a one-component one the live fabric displays as a Polygon, after
a coordinate check; changed geometry still fails the current-ground check. There is no alternate
hash reader: agreements committed from flattened parcels must be recreated. Import rebuilds local
geometry and piece identifiers while keeping published output areas, provenance and roles, and
unchanged whole parcels carry their published input holders into the ledger. The approval card
warns about missing areas only for a rule that counts area and never edits the rights snapshot.
Binding execution is on-chain settlement; legal registration and construction are separate.

Agreements published before the optional `consultation` field keep their stored CID as the identity
for reads and decisions. Reserializing one with the current publisher adds that field, and no
compatibility serializer handles the difference.

## Plan creation opens the stack

Creating a plan or saving a revision now opens that exact saved snapshot in the current view's
expanded Plan section through ClickStack.showPlan, replacing the small post-save action dialog.
The section retains Share plan and Create agreement. Existing explicit PlanDialog.details callers
are unchanged. Creation still saves locally without publishing or applying designs.

MCP parity: only the post-save navigation changed; the same PlanComposition and PlanWorkspace
contracts create and validate the snapshot. Existing draft/edit/inspect/publish plan operations
remain sufficient, with no new field or schema. Two targeted headless unit files passed
(share-plan-panel-contract and mcp-plan, 11 tests). Three targeted headed Playwright named-plan
cases passed: desktop and phone creation opened the exact expanded Plan section without a details
dialog or premature publication, sharing retained the saved revision after a member's local edit,
and failed publication remained retryable. No full suites were run and no runs were stopped.

Related agreement, list and 3D-camera browser assertions now use the stack after creation; those
specs were updated but not executed in this pass. Mixed index.html, Lists spec, development guide
and memory changes remain uncommitted alongside concurrent work.

## Formed parcels when inspecting a plan member

The Plan stack was seeded with its members but no ground hits. Expanding its Design row or changing
the design selector only hosted the design panel, so no Formed parcel section appeared. Directly
opening the same design from Lists resolved ground at its geometry and exposed the inconsistency.

Design inspection now reads all current live outputs through LiveParcelFabric.producedBy and reads
the selected record's cadastral inputs from the immutable source repository. Expanding or switching
a plan member rebuilds that ground context while retaining peer designs and plan selection. Direct
design inspection uses the same lookup. It does not apply designs, create parcels, change authored
records or move the camera. Unapplied/missing designs do not acquire invented formed outputs.

MCP parity: only read-only navigation changed. Produced parcel geometry and cadastral provenance
retain their existing sources of truth and MCP inspection contracts; no editing field, operation,
tool or schema changed. Two targeted headless unit files passed (53 tests), covering all outputs,
missing/unapplied records and design-selector ground replacement. One targeted headed Playwright
case passed: Plan → Design exposes formed ground without another map click, retains stored records
and camera, and can expand the output to reveal its cadastral source. Its screenshot was reviewed.
No full suites were run and no runs were stopped. The original browser tab was inspected using
its saved records; a later browser connection timeout prevented final verification on that exact
tab. The automated check uses the real application with mocked source responses. Temporary
diagnostic logging was removed. Mixed stack-panel and entry-point changes remain uncommitted.

## Affected neighbours

User decision (2026-11-27): an owners' agreement may carry neighbours who give a right the plan
affects (daylight, sunlight, outlook and sky, a garden limit, privacy and overlooking, or another
right with a note) and no land, as Strong Suburbs' waivers and compensation require. The record's
`affected` list holds, per neighbouring parcel: `parcelId` (never an input parcel), `effect`
(`waiver` or `compensation`), `rights`, `note`, `readings` (the Effects on neighbours snapshot:
kind, before, after, guide, grade), `loss` (`{ amountCents, statedBy: sponsor | valuer, valuerRef }`
or null) and `considerationCents`. Its party is `parcel-owner:<parcelId>`; the sponsor pays it a
money line of its consideration under every land settlement (by area, by value or none). A
waiver's consideration is stated freely; compensation is `rule.neighbourCompensation.multipleBasisPoints`
(10000 = 1×, the default) × the stated loss, rounded to whole cents. The Strong Suburbs preset
(`gb-strong-suburbs@2026-11-27`, 150 %) is marked unverified until its citation is checked. The
app never derives a loss from its readings.

A waiver's owners are parties to the decision: the approval subject lists its parcel in
`waiverParcelIds`, every owner of it must approve whatever the owners' tests count (`tally.waivers`,
`waiverMet`), and a lens member checks those parcels' rights against its registry as it does the
inputs. Compensated neighbours approve nothing. Land balance, scheme caps and party counts ignore
affected parcels. `affected` and `neighbourCompensation` are left out of the published object when
absent, so agreements without neighbours keep their CIDs and context hashes.

`AgreementRecord.affectedIssues` (inside `settlementIssues`) refuses an input parcel listed as
affected, an unknown effect or right, another right without a note, a malformed reading, amounts
that are not whole cents of at least 0, a loss without its stater, compensation without a stated
loss under a multiple other than 1×, a compensation whose consideration is not the multiple of its
loss, a preset whose multiple differs, and affected parcels in a crowdfunding agreement. The
dialog, `validateAgreementContent` and MCP give the same message.

A community vote (a street vote or a block vote) carries the same `affected` list and
`rule.neighbourCompensation`, with compensation only: Strong Suburbs pays neighbours on other streets
built over beyond 30° from their boundary without their consent (paras 54–57), so the vote's pass
rule is unchanged and `approvalSubject` names no waiver parcels. `settle` derives each payment as
it does for owners (the multiple × the stated loss) but writes no money line, since a vote moves no
cash: the payment stays on the entry as a term of the vote, which the sponsor (the proposer) pays
if it passes. `affectedIssues` (run by `validate` for a vote, and by `validateAgreementContent`)
also refuses a waiver in a vote (`affected-vote-waiver`) and a voter's plot (`affected-voter`): a
plot of the voted block, or a plot of the voted street (paras 51–52) that is not one of its corner
plots (para 80.3). The street reference (`consultation.voting.street`) lists every plot along the
part on the chosen side (`parcelIds`, as Street here and `ugt_select_parcels` action street select
them) with its corner plots among them; `CommunityVoting.streetIssues` makes a named street without
them an error when the agreement is saved (`voting-street-plots-missing`) and the index refuses to
publish one. The editor lists the voters' plots but disables them among the measured candidates.
Waivers of the light planes (paras 35, 52) stay in the owners' agreement on the same plan.
Published votes keep their CIDs; a vote gains neighbours only by publishing a new one.

A new vote held under the Strong Suburbs street vote or the Create Mews block vote, or on a plan
claiming the Strong Suburbs or Create Mews code, starts with Compensation to neighbours at the Strong
Suburbs preset (150%; Create Mews para 34, p. 60, entitles neighbours not on the block to Strong
Suburbs' compensation), shown in Rules (`AgreementRecord.defaultNeighbourCompensation`). Once the
author chooses a multiple, or for an agreement saved before, it is left as it is. MCP drafting does
the same when `neighbourCompensation` is not given (`null` keeps 1×).

The editor's **Neighbours** tab (last of five) has **Find affected neighbours**, which measures the
plan as the plan panel's Effects on neighbours does and lists its plots with tick boxes (those
beyond a guide ticked; input parcels and parcels already added disabled), **Add ticked plots**, and
**Add a neighbouring parcel by its id** for places without neighbour guides. Each neighbour is a card
with Case, Rights given, a note, its readings, Stated loss, Loss stated by, Valuer reference and
Payment (read-only while it follows a stated loss). Rules has **Compensation to neighbours** (1×,
the Strong Suburbs preset with its source, or another multiple), for an owners' agreement under
its compensation and for a vote on its own. In a vote the tab opens with a note that compensation
needs no consent and the voted street's or block's plots are voters; Case offers compensation only,
measured plots are added as compensation, and the voted plots are listed but disabled ("on the
voted street or block: a voter"). Persons marks neighbour parties;
the agreement panel's Persons tab (a vote's Decisions tab), the agreement record and What you sign
list the neighbours and their terms (Neighbour, Case, Rights given, Readings when added, Stated
loss, Neighbour's payment), the multiple with its preset's source and, for a vote, that the
payments are terms of the vote; the approval card lists each waiver as approved or pending. An
agreement opened from the index (`/agreements/<cid>`) keeps its `affected` list.

MCP parity: `ugt_draft_agreement` and `ugt_edit_agreement` take `affected` (the whole list; an edit
replaces it, null removes all) and `neighbourCompensation` (null returns to 1×);
`ugt_inspect_agreement` returns `affected`, `neighbourCompensation` and the parties with neighbours
marked `affected`. A `community-vote` draft or edit takes the same `affected` and
`neighbourCompensation` (compensation only) and inspection returns them; turning an owners'
agreement into a vote keeps them. MCP has no effects tool, so an agent states readings itself when
it has them.

## Value-basis settlement and scheme distribution rules (2026-10-28)

Rules offers three compensations. By area (as before): a rate per m² and a land contribution the
scheme caps. By value: a whole-cent value per m² for every input parcel (before the designs) and
every resulting piece (after them), entered in Input parcels and Output parcels, one field per row
plus a field that sets them all, prefilled with the city's land price. Each party is entitled to
the share of the value of the land distributed to parties and the proposer that matches the value
it put in; it receives the entitlement minus the value it got and pays the scheme's share of its
value gain (all of it under a German Umlegung, half under the Gujarat scheme, none otherwise). No
cash: no money lines. Persons shows land and value side by side with each entitlement.

The record stores `valuation: { inputs: [{ parcelId, unitValueCents }], outputs: [{ output,
unitValueCents }] }` only when the settlement is by value; it is part of the published object and
its CID. `rule.settlement.method` is `area`, `value` or `none`; by value the rate and contribution
are 0. Schemes carry their distribution rules as data (`approval-regimes.js`): a cap per owner or per
pool with its basis, the share of a value gain settled in money (`valueGain`), the fewest parties
(`minParties`), and the family. A scheme whose rules changed got a second version dated 2026-10-28
beside its 2026-10-11 version; agreements that pinned the older version keep reading as before.

One shared judgement, `AgreementRecord.settlementIssues`, lists the settlement terms, the land
values, the named scheme's rules (per-owner and pool caps, area or value basis, party count, no
proposer acquisition under an authority-led scheme) and the derived cash against the stored lines.
The dialog, the HTTP index (`validateAgreementContent`) and MCP (`agreementObject`) refuse the same
agreements with the same message. The dropdown marks every scheme the current plan does not meet
("— not met by this plan"), the scheme card lists the check line by line, and a broken rule is a
save-blocking error; the selection itself is never refused, because the outputs are allocated
after the rule is chosen and an agent has no dropdown to refuse.

MCP parity: `ugt_draft_agreement` and `ugt_edit_agreement` take `settlement.method: 'value'` and
`valuation`; `ugt_inspect_agreement` reports `valuation`, the value ledger and the scheme check
(`scheme`); the help topic `schemes` lists every scheme with its rules and sources so an agent can
pin one; the recipe JSON Schema and `docs-agents.md` describe `valuation`. The runtime test drafts,
edits and inspects a value agreement, has an over-cap German edit and an area deal under a value
scheme refused, and reads the catalogue.

### Scheme guide

The scheme card's "How this scheme works…" opens a dialog generated from the template's data
(`ProposalApprovalSetup.schemeGuideHtml`, `openSchemeGuide`), organized by the scheme dimensions
(`ProposalApprovalRegimes.DIMENSIONS`, `dimensionsOf`; worded by `ProposalApprovalText.dimensionText`),
so every scheme reads in the same vocabulary:

- **How it is decided:** a flow (who starts it → owner support, one gauge per test filled to its
  threshold → the authority's decision → what passing unlocks), then each decision dimension as a
  badge and a sentence.
- **How the land is shared:** each distribution dimension, then three example owners giving up the
  cap (or a quarter of their land where the scheme sets none), uncompensated.

Those two groups are **The scheme's rules**. With an agreement open, **this agreement against the
scheme** follows as a part of its own: the check, the owners chart (`ownersModel`) and what would
meet a broken rule in the editor's own controls. The chart has the owners in rows (the people the
rule's ownership rights name, via `AgreementPersons.personPositions`; a parcel without complete
rights stays one party, its owners), then Public and the proposer or sponsor; its columns are Puts in
and Gets back, each a land line and a money line. An owner below a per-owner cap is shown in red with
the least land the cap lets them get back; a pool cap is a gauge. The
caption says what an owner is owed (the land put in less the uncompensated contribution, or by value
a share of the new land's value), so the money reads as the difference. Then how to set the scheme
up here (Compensation, Land contribution, Output parcels, Parcel ownership rights, Authority,
Persons) and the sources.

With a picker (from the agreement editor and panel), **Compare all schemes** (`compareHtml`) lists
every scheme in the same dimensions, one row each; a name picks it. Colours and type come from
`proposal-editor.css`; bar lengths reach it as `--scheme-length` and `--scheme-at`. MCP's `schemes`
help topic carries each scheme's `dimensions` (coded value, short and long wording).

### Verification (2026-10-28)

Targeted headless unit runs, typed file paths from `backend/`, none stopped:

| Run | Result |
| --- | --- |
| 9 agreement/scheme/route/MCP files | 214 tests, 8 failed: fixtures that gave all land away under Umlegung (now refused), a keptTerms shape, and 4 route failures from running 9 files at once |
| `agreements-route` alone | 63 passed |
| accounting, store, regimes, setup | 82 tests, 2 failed on the dialog's English wording in node (require fallback added) |
| accounting, mcp-plan, mcp-discovery, agreement-objects | 43 tests, 2 failed: catalogue wrapper, a one-cent rounding of a single owner's entitlement (now rounded once from exact sums) |
| 8 files after the fixes | 152 tests, 1 failed on a help call the plan tools do not expose (assertion moved to the discovery file) |
| mcp-plan, mcp-discovery, sync, boundary, repository, lens registry, setup | all passed (8, 5, 48 and 15 tests) |
| i18n style | Title Case 31 against a ceiling of 30 and duplicate groups 236 against 227, both failing at HEAD before this change; this change adds none |

Targeted headless Playwright (`agreement-editor-map.spec.ts`): three existing cases passed with the
new one, which checks the German scheme against the plan (met, then broken by a public allocation:
card, dropdown mark, disabled save and error line), opens the guide and reads its check, fix and
schematic, then settles by value (bulk and per-row values, Persons with values and entitlements,
saved valuation and derived cash, reopening). Its screenshots of the Rules card, the guide, the
input values and Persons were reviewed. The control contract gained the two value fields and the
guide button. The preview `http://localhost:5680/?backend=http://localhost:4680&city=zagreb&at=45.8,15.96,17`
resolved the local API, city zagreb, EUR, and returned one real cadastral parcel.
