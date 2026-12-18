# `backend/agents/` — the agent runners

Status (2026-10-22, plan-design-agreement M3): the agents publish designs and agreements
(`plan-design-agreement.md`). A proposer publishes a design (a building on a parcel it owns alone in the
lens member's devnet owner registry), proposes a binding owners' agreement over that parcel, mints it on
Solana devnet (the `agreement` program, `blockchain/solana/programs/agreement`), records its account in
the index and stakes on its market; on its next run it approves the agreement as the owner, has the lens
member it operates attest the decision, records it on chain and executes it. A vote (community or
owners, not binding) is a poll in the index: never minted, no market. Supporters and society personas
bet and pledge on agreement markets. Written, not yet run: the agreement program is not deployed (its id
in `frontend/js/solana/agreement-client.js` is a placeholder), and the lens member's approval facts must
read the devnet owner registry (today they read only a `--rights` file).

## Data flow

```
personas.json ──▶ parcel-source.js ──▶ planner.js ──▶ candidate-preflight.js ──▶ algorithmic-picker.js ──▶ record-builder.js
  (who, where)      parcels + rules      candidates     the design binds exactly      picks + text ($0)       design + terms
                                                        its parcel                └─▶ llm-picker.js (explicit optional controller)

record-builder ──▶ agreement-objects ──▶ publication-client ──▶ lens-owner-registry ──▶ agreement-objects ──▶ publication-client ──▶ agreement-minter ──▶ index ──▶ bettor
                   design/v1 + CID       POST /designs           the parcel's owners       binding owners'         POST /agreements          create + fund        onchain    YES stake
                                                                 (--seed-owners)           agreement + CID

next run: lens-approval-client ──▶ publication-client ──▶ lens-approval-client ──▶ agreement-minter ──▶ lifecycle-actions
          owner approval receipt     POST /decisions        lens decision (operator)    attest, execute       resolve YES, claim
```

| module | what it is | pure? |
|---|---|---|
| `parcel-source.js` | one SQL statement: parcels in a persona's bbox with area, geometry, the GDI buildings on them and the urban rule over them | no |
| `building-baseline.js` | nullable existing-stock quantities qualified by source and inventory coverage | yes |
| `planner.js` | envelope, one legal build-out, GFA, supported gain in the city's currency and persona score | yes (turf injected) |
| `candidate-preflight.js` | the binding the index will give the candidate's design (`proposals/binding.js` checkProposalBinding, as POST /designs runs it): kept only when it is exactly the candidate parcel with complete coverage | orchestration (checker injected) |
| `algorithmic-picker.js` | guardrails plus seeded variation among the near-best candidates | yes |
| `llm-picker.js` | the Anthropic Batches step: request building, parsing, cost estimate, submit/await/collect | pure except `runPickBatch` |
| `record-builder.js` | the recipe of one pick: the local design record (goal `buildings`, single-building typology: the massing stands on its parcel and forms no new piece) and the agreement terms (title, `deadlineDays`, `lamports` from the persona) | yes |
| `agreement-objects.js` | design/v1 and agreement/v1 objects and their CIDs, built on the browser's own `design-record.js`, `agreement-record.js` and `cid.js`; `ownersRule` (binding, unanimous, one lens), `registryRights` (parcel-rights/v1 from the devnet owner registry), `partyKey` (an input parcel's abstract owners' party), `personPositions` (per-person land and cash derived from the parties and a rights snapshot), `communityRule` (a poll: the restatement scripts), `parcelOutputs`, `deadlineAfterDays` | yes |
| `lens-owner-registry.js` | the lens member's devnet owner registry (`consensus.lens_devnet_owner`): read a parcel's owners, plan and register a persona as sole owner (never replacing another owner) | no |
| `lens-approval-client.js` | the owner's approval receipt as the browser makes it (lens challenge → rights and authority facts → signed `agreement-decision/v1`, admitted by the relay's own rules) and the lens operator's `POST /lens/agreements/:cid/decision` | no |
| `publication-client.js` | the index client: index designs and agreements (publication pins nothing), `POST /designs/binding`, relay owner decisions (`GET`/`POST /agreements/:cid/decisions`), `POST /agreements/:cid/onchain`, reads; every CID computed locally, every write repeatable | no |
| `agreement-minter.js` | `mintAgreement` (create + fund up to the escrow in one transaction), `fundAgreement`, `recordAgreementDecision` (attest), `executeAgreement`, `expireAgreement`, `readAgreementAccount`; every step reads the chain first | no |
| `bettor.js`, `pledger.js`, `donor.js`, `lifecycle-actions.js` | market stake, soft pledge, donation, and their resolve/claim/refund/release/fulfil/void steps, all on the agreement account as subject; the proposer's settlement (`inspectSettlement`, `executeSettlement`) | no |

Several runs a day: `--slot auto|LABEL` (all three runners) puts the slot into the run id
(`<day>-<slot>-<persona>`), the pick ids and the seed, while `consensus.agent_run.day` stays the date;
`auto` is `h` + the UTC hour.

Server RPC reads retry transient transport, rate-limit and provider failures up to four total
attempts, with 1/2/4-second backoff. The shared transaction sender (`solana-send.js`) checks the
locally derived signature even if the submission response is lost, and rebroadcasts the identical
signed bytes up to three times while the blockhash remains valid. Confirmation polls
`getSignatureStatuses` (Alchemy's devnet RPC has no `signatureSubscribe`). Proposer parcel reads get at
most three attempts within 180 seconds (`parcel-read-retry.js`); signed actions are never retried by
that policy.

Funding: with `AGENT_SOL_FUNDING_ENABLED=1` a configured bot below 0.05 SOL is topped up to 0.2 SOL
from the main bot wallet before it signs; with `AGENT_USDC_FUNDING_ENABLED=1` an actor about to stake
or donate is topped up to 0.5 test USDC (`funding.js`). The escrow lamports an agreement is funded with
come from the proposer's own SOL and return to it when the agreement expires or is cancelled.
When the main bot wallet (densifier-01) cannot cover a top-up or its own market seed, the run ends
`done` with outcome `funding-short` and `summary.fundingShort` naming the wallet and asset, not
`failed`: the personas are not at fault, and one funding check in alerts-server-telegram reports the
wallet to refill. A rerun of the same slot resumes where it stopped.

## The proposer run (`run.mjs`)

Existing-building totals require `buildingSourceId` and `buildingCoverage: 'complete'`, with
finite nonnegative measurements. A documented empty inventory can report zero. Missing or partial
coverage leaves the baseline unknown; a missing height leaves GFA unknown even if footprints are
measured. `parcel-source.js` retains GDI query results in `buildingObservations` (including the
3.5 m storey-height assumption, missing-height count, and source evidence). The City of Zagreb
describes ZG3D 2022 as covering the city, with building models based on mixed capture years
(2008, 2019, 2020, and 2022); published coverage evidence does not assure a complete inventory.
Accordingly, source-wide coverage is recorded as `partial`, while every parcel baseline remains
`unknown`: a source-level caveat cannot prove completeness for a particular parcel. Height-derived
floor area remains an estimate under the stated storey-height assumption, not surveyed GFA.
Promoting a parcel baseline to `complete` requires evidence for the relevant area and edition,
verified import integrity, and sufficient height/floor-area evidence for the claimed quantity.

Unknown stock still permits a geometry preview. Gain, offers and score components that depend on
unknown quantities remain null. The uplift selection policy requires a complete named
baseline, a mapped urban rule and positive supported uplift; the publication/minting path checks
the same eligibility on resume. This intentionally invalidates older numeric-only candidate
checkpoints: replan them with the required evidence rather than adapting their assumed zeros.
Builder, Densifier and Gentle explicitly use `planningPolicy: 'proposed-design'`. Its separate
`designPolicy.score` ranks proposed floor area and ground outside the proposed footprint using
the persona's `designWeights`. It never substitutes for baseline-dependent score, gain or offer.
Mapped controls retain their provenance; missing controls are recorded and described as design
assumptions. All policies retain exact-parcel binding preflight and known non-positive floor-area
uplift rejection. A proposer tries at most three configured areas in deterministic rotation when
a source fails or yields no eligible candidate; attempts are recorded, and an exhausted search
with source failures fails visibly. Gentle answers current rivals and waits when none exist.

Sponsor market opening is optional under `AGENT_MARKET_SEED_USDC_CAP` (default `0`, disabled).
The scheduled proposers explicitly enable a `3.5` allowance. A new canonical market uses
liquidity b = 5 devnet USDC, so `3.465737` devnet USDC of seed (b = 100 and a 69.31472 seed
before 2026-10-30, when one seed outran the devnet faucet; those markets keep their terms). This allowance
admits one seed per run; two new seeds fail preflight. The ordinary `AGENT_DAILY_USDC_CAP`
remains separate. Opening uses the sponsor PDA, existing canonical terms and verified devnet,
checks balance and deadline, and checkpoints seed-funding receipts before opening. A restart
reads an existing canonical market and never seeds it twice. Sponsor self-trading remains
forbidden. The existing configured funding wallet and shared reserve lock fund only the exact
seed shortfall under the explicit allowance. The configured source retains at least one devnet USDC.

HTTP 429 is handled once by the index client, honoring the longer body/header cooldown
(including HTTP-date Retry-After), up to four attempts and at most 16 minutes per wait.
Transport/5xx retries remain separate. A retired experimental
agreement gets a durable `retired` automation skip, without claiming chain settlement or retrying
it on every subsequent run.

The separately screened housing-research policy can select explicit concepts, with unknown gain
and offer; it does not claim net uplift over existing stock.

For each proposer persona: plan → choose → for each pick, in order, each stage checkpointed in
`consensus.agent_run.summary` before the next starts:

| stage | what happens | checkpoint |
|---|---|---|
| `planned` | candidates in this run's area window, preflighted against the index's binding rule | `candidates`, `candidatePreflight`, `city`, `area` |
| `chosen` | the controller's picks (`pickId` = `agent-<persona>-<runKey>-<n>`, a stable pick id, not a record) | `picks`, `decisionInput`, `decisionResult` |
| `designed` | the design/v1 object is built and checkpointed with its CID **before** it leaves the machine, then indexed (`POST /designs` with the candidate's `parcelSourceId`); the index's binding must be exactly the candidate parcel with complete coverage, or the pick fails | `designs[candidateId] = { cid, content, terms, city, binding: { parcelIds, coverage }, indexedAt }` |
| `proposed` | the parcel's owners are read from the devnet owner registry (with `--seed-owners` a parcel nobody owns is registered to the persona first; a parcel without owners fails the pick); then the binding owners' agreement/v1 object (`rule = { electorate: 'owners', binding: true, approvalConfig: { schema: 'proposal-approval/v1', rights: <parcel-rights/v1 from the registry, provider lens-devnet-owners>, policy: { type: 'unanimous' } }, lens: [<the operated lens member>] }`; inputs = the design's binding with the registered owners as holders; outputs = that parcel as it stands, role `parcel`, hashed over the parcel geometry its source serves; `deadline` = build time + `agreement.deadlineDays`; `sponsor` = the persona's wallet; `author` = the persona) is built and checkpointed, then indexed (`POST /agreements`) | `owners[candidateId] = { parcelId, owners, soleOwner, readAt }`, `agreements[candidateId] = { cid, content, title, deadline, lamports, soleOwner, indexedAt }` |
| `minted` | `create(cid, lens, deadline, open_ground = false, required_lamports = lamports, payout = sponsor)` and `fund(lamports)` in one transaction; an existing account is read and only funded up to what it lacks | `mints[candidateId] = { account, signature, createSignature, created, fundedLamports, escrowLamports, status, cluster, mintedAt }` |
| `recorded` | `POST /agreements/:cid/onchain { chain: 'solana', cluster: 'devnet', account, signature }`: the index reads the account itself (201 first record, 200 refresh) | `onchain[candidateId]` |
| `staked` | YES stake of `stakeUsdc` on the agreement's market (created when missing); skipped when `stakeUsdc` is 0 | `stakes[candidateId]` |

`--until STAGE` stops after a stage; a rerun resumes at the first unfinished one and never builds a
second CID for a pick (the stored content is reused). The run also stores `lens`, `bindingFailures`,
`activities` (action-engine events: `design`, `propose`, `mint`, `stake`, `decide`, `lens-decision`,
`attest`, `execute`, `expire`, `resolve`, `claim`, `reclaim-seed`, entity `{ type: 'agreement' | 'design', id: <cid> }`), `executionPolicy` and `outcome`
(`completed`, `partial`, `no-picks`, `failed`). The headline `AGENT DAILY RUN — status=completed` is the
monitor's success sentinel; Telegram carries failures only.

`run-policy.js` refuses a live plan before it touches a wallet when it would exceed
`AGENT_DAILY_ACTION_CAP` signed actions (default 4; a pick needs at most 3: create+fund, market
creation, stake) or `AGENT_DAILY_USDC_CAP` (default 0.35). Indexing signs nothing.

**Lens.** An agreement program account holds one lens key, so every agreement names exactly one: the
lens member this runner operates, a `lens-member` persona whose `service` names an `operatorTokenEnv`
(`--lens NAME|KEY`, else `AGENT_LENS`, else the only such persona: `lifecycle-01`). Its approval facts
verify the owners' receipts, and its operator-only decision is what the program records, so a live run
refuses to start without that token. Its key is checkpointed as `summary.lens`.

**Settlement phase.** Before anything new, each run settles the persona's own agreements of earlier runs
(`ownedAgreementsFromRuns` over its runs, leaving out accounts already settled → `inspectSettlement`
reads the account, market and YES position), so every market stays open for at least one run:

- **decidable** (Active, before its deadline, decision pending, the persona owns all its land alone, its
  lens is the operated member): `confirm-funding` (permissionless, only for an agreement with a
  contribution target its escrow's credited contributions have reached) → `decide` (the approval receipt, signed and relayed to
  `POST /agreements/:cid/decisions`; nothing when the relay holds one) → `lens-decision` (the operated
  member's `AgreementDecision-v1`, `POST /lens/agreements/:cid/decision`; only while the lens has fewer
  confirmations than its threshold) → `attest` → `execute` (once
  the escrow holds what it requires; the whole escrow goes to the payout, the sponsor) → `resolve` (YES)
  → `claim` the YES winnings;
- **due** (Active, past its deadline): `expire` (the escrow returns to the sponsor) → `resolve` (NO) →
  `claim` the YES refund (a full refund when nobody staked NO; otherwise the stake is lost);
- **executed / cancelled / expired**: `resolve` → `claim` when still open; **awaiting-owners** (a contest
  answer on land the persona does not own), **lens-not-operated**, **awaiting-lens** (other lens
  members' confirmations are still missing), **awaiting-contributions** (the funding target is not
  reached yet) and **awaiting-funds** wait.
- after any of these, on a market the persona opened: `reclaim` (`reclaim_seed`) takes back what the
  payouts leave of its b·ln2 seed, so a market costs cents instead of ~3.47 USDC (since 2026-11-12;
  `reclaim-seeds.mjs --dry-run|--apply` did it once for the markets settled before, and sweeps persona
  USDC above the 0.5 top-up target back to densifier-01).

Each step goes through the action engine and is checkpointed under `summary.settlements[account]`; the
index is then refreshed (`POST /agreements/:cid/onchain`), and an account that reached its end is marked
`settled: true` so later runs skip it. At most `AGENT_SETTLE_MAX_PER_RUN` (default 3) agreements a run;
their transactions (attest, execute, expire, resolve, claim, reclaim: at most 5 each) share
`AGENT_DAILY_ACTION_CAP` with the picks. `--dry-run` lists what would be settled.

**Contest mode.** An area `{ mode: 'contest', floorCap, withinDays }` answers other proposers'
agreements on the same parcels (proposed in the last `withinDays` days, deadline still ahead, still
open) with a lower build-out. The planner keeps an answer only when its building takes ground the
answered building takes (`geometry-tolerances.js` `reachesInto`), because a market contest groups
agreements whose designs take overlapping ground, not agreements that merely share a parcel.
Whether a rival is still open comes from the chain, by two routes: its index row's `onchain.status`
(read with `GET /agreements/:cid`; written when it is minted and refreshed, with `onchain.endedAt`, the
chain time it ended, on every pass of the lifecycle oracle, `oracle/agreement-lifecycle.js`), which
knows an agreement whoever executed, cancelled or expired it; and its author's own settlement
checkpoints (`execution`, `expiry`), which say so before the next oracle pass. An executed agreement
already settled its land; a cancelled or expired one can never execute. The rival does not own that
land: its agreement names the registered owners, waits for them and expires when they do not decide it.

**Owner registry.** `scripts/seed-lens-owners.mjs` registers proposer personas as the sole owners of the
parcels their runs picked (`--day [--slot] [--persona]`, from the runs' checkpoints; or `--parcel ID
--persona NAME`), dry run unless `--apply`; a parcel another wallet holds is reported, never replaced.
`run.mjs --seed-owners` does the same for each pick as it reaches `proposed`.

**Affordabot** (`AFFORDABOT.md`) is a proposer persona with `housingResearch`; its published
agreements fill `summary.outreach` (drafts linking `/agreements/<cid>`), read with
`node agents/affordabot-outreach.mjs --list`; `affordabot-outcome.mjs` is its monitor check.
It starts with the daily priority city, then tries each other configured city once when source
loading fails or planning/binding yields no eligible candidates. Selected runs retain the city
attempts in their summary. An exhausted search with source errors fails rather than reporting
a clean no-picks result.

## Supporters and a society of agents that disagree

`discovery.js` reads the agreements of a persona's cities from the index (`GET /agreements?city=`,
newest first, at most 1000 per read; `["*"]` = one read over every city), derives each one's account
from its sponsor and CID, and reads every account's status from the chain in batches
(`readAgreementStatuses`; an account owned by another program, or holding another CID or sponsor,
fails the read). An agreement the index records on the old agreement program
(`OLD_AGREEMENT_PROGRAM_ID`, before the 2026-11-25 redeploy) is not read and stays unminted; one with no
recorded mint is still read. Only the chain's word counts: minted = the account exists; open = Active on
chain and before its deadline.

`support-run.mjs` (role `supporter`) chooses one open agreement by another actor with
`supporter-picker.js` (a stable daily `$0` hash) and performs one pledge, donation or YES stake on it;
`supporter-state.js` excludes resolved markets and agreements this wallet already supports and
re-checks the target on chain before funding or signing.

`society-run.mjs` runs any persona whose role has a pure policy at `policies/<role>.js` (`decide(input)`
→ one action or none, plus `NEEDS`). Each turn reads the agreements, their markets, the persona's
positions and pledges, and (for density policies) the designs of open agreements by others
(`POST /designs/batch`). The shared collect step (`policies/collect.js`) first claims what a settled
market owes the persona (an unresolved market on a terminal agreement is resolved first: Executed →
YES, Cancelled/Expired → NO). Otherwise the role decides:

| persona | role | rule |
|---|---|---|
| `preservationist-01` | `contrarian` | NO stake on the densest open agreement by another actor (proposed gross floor area of its building designs; a text heuristic ranks after measured ones; parks score 0) |
| `backer-01` | `backer` | YES stake on the most modest open agreement by another actor, the underdog (YES pool < NO pool) first |
| `speculator-01` | `speculator` | revoke an own pledge when the market's implied YES falls below `revokeBelowProbability` or the agreement is older than `maxAgeDays`; else pledge to the favourite strictly above `minPledgeProbability` (0.5: any market leaning YES; an untraded one sits at exactly 50%) and ≤ `pledgeWithinDays` old |

Caps bound one invocation: `AGENT_SOCIETY_ACTION_CAP` (default 4) and `AGENT_SOCIETY_USDC_CAP`
(default 0.05). `--turns N` plays N game days; `--slot` runs again on the same UTC day;
`--controller llm` lets a model pick one of the policy's options (`society-llm.js`), never anything
else. History (`policies/history.js`) is keyed by agreement CID.

## Developer rounds and homebuyers

A `developer` persona (`developer-01`) runs on `run.mjs` beside the proposers (`developer-round.js`).
Each run plans at most one new crowdfunding round ([developer-crowdfunding.md](../../docs/developer-crowdfunding.md))
while fewer than `maxOpenRounds` of its rounds are open, rotating through its `plans` (the Alatau
tower and courtyard plans). A round offers `apartmentsPerRound` whole apartments of one residential
building of the plan, never a unit an earlier round offered. Every `plainRoundEvery`th round is a
plain contribution round without apartments and without a lens. The building is laid out in node by
the planner behind X-ray's Suggested layouts (`apartment-units.js`). Each unit gets its X-ray address
(`design::<cid>::<building index>`, `<level>::<flat>`), a price of floor area ×
`priceUsdcPerM2`, a deposit of `depositShare` of the price and a one-page PDF drawing
(`apartment-drawing.js`). The target is `targetShare` of the offered deposits, so a round reaches it
only when most of its units are reserved. “View apartment in X-ray” selects that numbered flat on
that storey. The browser can redraw its walls using live parcel pieces, nearby streets,
neighbouring buildings and facade bays. The round's PDF preserves the reviewed drawing.

| stage | what happens | checkpoint |
|---|---|---|
| `chosen` | the round candidate: plan, building, units, amounts, lens | `candidates`, `picks` (with `signedActions`) |
| `proposed` | agreement/v1 (investors, binding, the developer as sponsor, `developer.lens` for an apartment round) built, checkpointed, indexed with its plan | `agreements[round-N]` |
| `minted` / `recorded` | minted without native escrow (the USDC target is frozen at mint), recorded in the index | `mints`, `onchain` |
| (listed) | the developer lists every unit (`apartment-actions.js` `listApartments`; the first listing opens the escrow) | `listings` |
| (market) | the sponsor opens the round's market under the run's seed allowance | `markets` |

Settlement is the proposers' phase. A plain round goes confirm-funding, execute, release-donations.
An apartment round needs its lens: a lens-member persona with `service.confirmsFundedRounds` whose key
file is on the host (`lifecycle-01`) confirms it from its own wallet once the target is reached
(`confirm-member`: `chain-actions.js` `confirmAsLensMember` confirms the target, records its decision,
executes and releases the deposits to the developer in one transaction). A round past its deadline
expires; its buyers take their deposits back. Then resolve and reclaim the market seed as for any agreement.

After settlement, a developer's run also does the property duties of its rounds' lens member, with that
member's own key (`property-lens-duties.js`, at most `AGENT_PROPERTY_LENS_MAX_PER_RUN` transactions):
for each of the newest executed apartment rounds it states each reserved unit's buyer as first holder of
the flat (`PropertyHolding-v1`, basis `developer`, evidence `agreement:<round CID>`, asset = the flat's
v2 identity), reading the statements first so a repeat signs nothing, and reporting a statement that
names someone else instead of replacing it. For each plot of its plot markets (`plot-market.json`) it
states the sole owner its devnet owner registry gives as first holder (basis `registry`, evidence
`devnet-registry:<parcel id>`), skipping a plot with no sole owner. Then it lists the committed offers waiting for the member
(`GET /property-offers/awaiting`) and confirms, as the buyer's lens, only those whose seller its own
statements name as holder (`property-offer-signer.js` `confirmSale`, the browser's check, at the
per-holding address); the confirmation that completes both lenses executes the payout in the same
transaction. A refused offer, and any request as a seller's lens, waits and expires. Problems go into
the run's verdict.

`homebuyer` personas (`homebuyer-01…03`) run on `society-run.mjs` with `policies/homebuyer.js`.
`homebuyer-chain.js` gathers the developer rounds of their `policy.cities` with their apartment
inventory, their own deposits in rounds that ended unexecuted, the flats of the `tradeRounds` newest
executed rounds with who holds each according to the round's lens member (`property-holders.js`
`viewOf`), and those flats' USDC `property-offer/v2` offers from the index, each read from its chain
account. The plots of their cities' plot markets join those flats (no round; held as the market's
lens member states). Each turn takes one action. Obligations first, in this order: take back deposits
(`refundMyDonations`); end its own offer, or one whose escrow it paid, past the deadline
(`expire-offer`, the escrow returns to the buyer); create on chain an offer it published but did not
mint (`mint-offer`); accept a bid on a flat it holds whose buyer's lens is the round's lens member
(`take-offer` as seller, at least `offerMinUsdc`); take a listing whose seller holds the flat and that
names no seller's lens (`take-offer` as buyer, naming the round's lens member with threshold 1, the
price into escrow, at most `offerMaxUsdc`). Otherwise it makes one seed-stable, weighted choice:
reserve an available apartment (`reserve-apartment`, one per round, at most `maxReservations` in open
rounds, deposits up to `maxDepositUsdc`), put a flat it holds up for sale (`make-offer` sell, payout
to itself, no seller's lens), bid for a flat another wallet holds (`make-offer` buy, the round's lens
member with threshold 1, the price into escrow) or contribute `donationUsdc` to a plain round
(`donate`). Offers are priced between `offerMinUsdc` and `offerMaxUsdc` on 0.01 USDC steps, run
`offerDays`, and at most `maxOpenOffers` are open or taken at once; a flat with a committed offer or
an unsettled confirmed sale is left alone. A flat nobody holds according to the lens member is not
traded. USDC comes through `funding.js` `ensureBotUsdcFunding` within `AGENT_SOCIETY_USDC_CAP`.
The round's lens member qualifies a reserving bot through its operator token (the variable its
persona's `service.operatorTokenEnv` names), as the lens operator would for a person's qualification
request. The chain steps are the shared signers `apartment-actions.js`, `chain-actions.js` and
`property-offer-signer.js`; the lens member's statements and confirmations are the developer run's.

The bettors and the supporter read every city but act on `policy.focusCities` / `support.focusCities`
(`alatau`) first. A speculator pledges only behind a market at ≥ `minPledgeProbability` YES, so it
joins an Alatau round once others have moved its market.

## Persona config (`personas.json`)

| field | meaning |
|---|---|
| `name` | the persona's id; the author of its designs and agreements |
| `role` | `proposer`, `supporter`, `lens-member`, or a society role with a `policies/<role>.js` module |
| `wallet` | public key; a proposer's wallet is the sponsor of its agreements (their account is PDA(sponsor, CID)) |
| `keypairPath` | where the signing key lives — **outside the repo** |
| `weights` | `{ density, openSpace, valueUplift, heritage }`; the planner's score, put into the LLM prompt in words |
| `areas` | where the proposer looks: `{ city, bbox }` (Croatian cadastre and GUP rules in the database), `{ city, label, sourceId, bbox }` (a live parcel source), or `{ mode: 'contest', floorCap, withinDays }` |
| `dailyProposals` | how many picks a controller may make in one run |
| `agreement` | proposers: `{ deadlineDays, lamports }`: each binding agreement's deadline (days after it is built; unexecuted by then it expires) and the escrow it is funded with at mint and execution requires, paid back to the sponsor at execution (`"0"` for none) |
| `stakeUsdc` | proposers: the YES stake on each own agreement's market (`"0"` skips the stage) |
| `support` | supporters: cities, allowed action types and per-action USDC amount |
| `service` | lens members: `port`, `url`, `kind`, `priceUsdc`, `credentialName`, `identity`, optional `operatorTokenEnv`, optional `confirmsFundedRounds` (the runner may confirm a funded crowdfunding round with this member's key) |
| `policy` | society roles: `cities`, optional `focusCities` (acted on first), plus the policy module's parameters |
| `developer` | developers: `city`, `plans` (named plan CIDs), `projectPrefix`, `maxOpenRounds`, `deadlineDays`, `apartmentsPerRound` (1–8), `plainRoundEvery`, `plainTargetUsdc`, `priceUsdcPerM2`, `depositShare`, `targetShare`, `lens` (a lens-member persona) |

`heritage` is declared and weighted but contributes **0**: no heritage dataset is wired in.

### Lens-member personas

`notary-01` and `lifecycle-01` run the reference lens member in `../lens/` through
`lens-member-run.mjs` (`--print` shows the command, `--live` after the key exists and the credential and
schemas are registered with `scripts/register-lens-schemas.mjs`). The member attests ownership and,
with its operator token, agreement decisions (`AgreementDecision-v1`, `../lens/README.md`). The proposer
runner operates `lifecycle-01`: it asks for its approval facts as an owner and for its decision as its
operator, with the token the persona's `operatorTokenEnv` names.

## Optional LLM cost

The default algorithmic controller makes no model calls and costs `$0`. With `--controller llm` every
call goes through the shared LLM layer (`agents/lib/llm-cost/llm.mjs`, via `createAgentLlm()` in
`llm-picker.js`), in batch only, ledgered per item; `estimateBatchCostUsd()` is an upper bound, and
calls are refused when the day's `agent_cost` plus the estimate would exceed
`AGENT_LLM_DAILY_CAP_USD`. A batch still processing is checkpointed (`batchId`) and resumed, never
resubmitted. The model is the layer's default; the run header logs which one ran.

## Environment

| variable | used by | meaning |
|---|---|---|
| `DATABASE_URL` | all runners (`db/connection.cjs`) | the shared `geodata` database (ledger, candidate parcels, binding preflight) |
| `AGENT_API_BASE` | all runners (`--api` overrides) | the index the designs and agreements are published to and read from |
| `AGENT_APP_ORIGIN` | `run.mjs`, `society-run.mjs` | the Origin the index writes send (default `https://urbangametheory.xyz`); the API's write guard admits the app's origins |
| `AGENT_LENS` | `run.mjs` | the lens member to operate (a lens-member persona's name or key) when `--lens` is not given |
| `AGENT_LENS_SERVICE_URL` | `run.mjs` | overrides that persona's `service.url` |
| `AGENT_LIFECYCLE_LENS_OPERATOR_TOKEN` (the persona's `operatorTokenEnv`) | `run.mjs`, the lens member | the operator token of agreement decisions; a live proposer run refuses to start without it |
| `AGENT_DAILY_ACTION_CAP` / `AGENT_DAILY_USDC_CAP` | `run-policy.js` | signed actions (default 4) and stake USDC (default 0.35) per proposer run |
| `AGENT_SETTLE_MAX_PER_RUN` | `run-policy.js` | own agreements settled per run (default 3) |
| `AGENT_PROPERTY_LENS_MAX_PER_RUN` | `property-lens-duties.js` | transactions a round's lens member signs per developer run for first holders and sale confirmations (default 12) |
| `AGENT_SUPPORT_USDC_CAP` | `support-run.mjs` | the supporter's one action (default 0.25 USDC) |
| `AGENT_SOCIETY_ACTION_CAP` / `AGENT_SOCIETY_USDC_CAP` | `society-run.mjs` | per invocation, defaults 4 / 0.05 |
| `AGENT_SOL_FUNDING_ENABLED` / `AGENT_USDC_FUNDING_ENABLED` | `funding.js` | bot wallet top-ups |
| `SOLANA_RPC_URL`, `SOLANA_RPC_MAX_ACCOUNTS` | all runners | devnet RPC and its batch size |
| `ANTHROPIC_API_KEY`, `AGENT_LLM_DAILY_CAP_USD` | explicit `--controller llm` only | the optional Batches API |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` | all runners | failure alerts |

## Running

```bash
cd backend
node agents/run.mjs --dry-run                                   # plan + pick, settlement preview; writes and signs nothing
node scripts/seed-lens-owners.mjs --day 2026-10-22              # who the day's picks would register as owners (dry run)
node scripts/seed-lens-owners.mjs --day 2026-10-22 --apply
node agents/run.mjs --live --persona densifier-01 --seed-owners --api http://localhost:3999
node agents/run.mjs --live --persona densifier-01 --api http://localhost:3999
node agents/run.mjs --live --persona densifier-01 --until proposed --api http://localhost:3999   # publish, do not mint
node agents/run.mjs --live --controller llm                     # optional explicit Anthropic mode
node agents/support-run.mjs --dry-run --api https://api.urbangametheory.xyz
node agents/support-run.mjs --live --persona supporter-01 --api https://api.urbangametheory.xyz
node agents/society-run.mjs --persona preservationist-01 --turns 3 --api https://api.urbangametheory.xyz   # dry run (default)
node agents/society-run.mjs --persona backer-01 --slot auto --api https://api.urbangametheory.xyz
node agents/lens-member-run.mjs --persona notary-01 --print
```

## MCP: one surface for any controller

`npm run mcp` starts the local stdio server (49 tools). `npm run mcp:http` starts the hosted
Streamable HTTP service on loopback port 3097 (30 tools), with `/healthz` and the experimental
`/mcp/server-card` discovery document. Both use `ugt-agent-tools.js`; the hosted catalogue contains
no signing or paying tool. Its launcher forwards only public configuration and the HTTP entry
refuses credential-bearing environments. It never loads the backend `.env`.

Read and draft tools need no key. `ugt_publish_design` and `ugt_propose_agreement` are **public,
permanent, unsigned** writes: `confirm: true` is required, with no `UGT_MCP_LIVE` or key requirement.
Publishing recomputes the CID and reads the index back, checking both CID and content. Public prose
and canonical artifacts appear under `untrusted`; canonical objects are kept intact for reuse.
Failures return `{ code, message, next }`.

Publish ordinary designs individually, then publish a plan that lists their CIDs. Each agreement
references one exact plan CID. The separate `ugt_propose_agreement.designs` argument carries only
unpublished plan members, including parcel layouts that must be indexed with their agreement. Do not
resend already indexed designs.
The MCP transport and its nginx proxy accept the API's 15 MiB JSON request budget; each canonical
published object still has its own 10 MiB limit. A larger transport request returns HTTP 413 with
recovery guidance rather than changing the design/agreement contract.

`ugt_submit_feedback` sends a bug report or suggestion to the private maintainer inbox with
`confirm: true`. It needs no wallet or payment and returns a receipt ID; reuse `reportId` on retry.
The web form is `/feedback.html`, also linked from Settings → Information → Contact. The shared
API is `POST /feedback` with `{kind: "bug"|"feedback", message, pageUrl?, reportId?, source?}`;
headless API clients send the app Origin as for other writes. It stores bounded text, drops draft
fragments from links, rate limits submissions and exposes no public report listing. A receipt
means received, not triaged or fixed. Maintainers read it privately from the backend directory:

```sh
node --env-file=.env scripts/feedback-inbox.mjs --list --limit 20
node --env-file=.env scripts/feedback-inbox.mjs --id <receipt-UUID>
```

Deployment applies `routes/feedback-ddl.sql` as `geo_user` before reloading the API. Serving the
new form/tool requires frontend, API and MCP releases, plus the increased nginx request limit.

`ugt_find_place`, `ugt_parcel_context`, design/agreement reads, markets and `ugt_explain` discover
the place and its contract. The intent tools draft roads, buildings, spaces, parcel layouts and
Block, Row or Detached urban rules with the app's pure modules; an urban rule includes its generated
envelope and is a typed building design. `ugt_modify_design` makes a fork with `origin.cid` and typed
changes. Local stdio returns canonical `draftArtifact` data. Hosted HTTP stores each draft object
separately and returns a short `draftRef` plus an app `previewUrl` containing that reference only.
URLs never carry geometry, compressed content or serialized records; the former fragment format is
intentionally no longer read. `GET /mcp/previews/<token>` returns one JSON object, with no redirect.
Collection manifests hold design CIDs and private references, and the browser fetches and checks
each member separately before applying anything. The individual object budget is 10 MiB; the
combined geometry of a collection is not measured against a URL or per-object limit.

The temporary bearer cache retains up to 4096 entries/128 MiB for at most 24 hours. Expiration,
eviction or restart requires a fresh preview; these are service capacity limits, not publication
authorization. If cache capacity prevents a preview, canonical `draftArtifact` data is retained.
No preview failure requests or performs publication. The app imports fetched content as local
drafts without indexing. Pass `draftRef` to modify, compare or draft an agreement;
a bare CID resolves only indexed designs. Local stdio clients can pass canonical content directly.
Agreement drafts run the app's formation handlers in an isolated fabric over
complete cadastral source ground. Single-building ground follows the app’s footprint-parcel rule; stations remain content on their
corridor and form no new parcel. Unsurveyed/open-ground agreements still require the app. Exact
node/browser ground parity passes for the actual Borovje alternatives and Pionir archived sources.

`ugt_inspect_design` reads exact authored fields by JSON Pointer. `ugt_edit_design` atomically
patches any authored field, with metric transforms and polygon operations; it checks the expected
CID, required drawing and coupled geometry. `ugt_inspect_plan` selects designs, buildings and
derived pieces in an agreement composition. `ugt_edit_plan` adds, removes, replaces or edits
designs and terms, rederiving ground for a private revision. See [the editing guide](../../docs/mcp-editing.md),
also exposed as `ugt://editing`, and the `edit-my-plan` prompt. This is the granular authoring
surface for composing requests beyond the optional typed conveniences.

Approval links select Mint, Fund, accept, Execute, Cancel, Expire or a bet; loading one never signs.
The current app has no pledge/donation wallet form, so those approval requests explicitly refuse;
local `ugt_pledge` and `ugt_donate` remain available. `ugt_compare` reports authored floor area, unioned green/road area, bound parcel inputs, full
building removals and partial cuts using the app’s demolition thresholds, the removed floor area, the
money of each alternative (value of its new floor area, its all-in cost of construction, the
acquisition of each plot it buys (a parcel it takes, or its open ground) once, at the higher of its
land value and the value of the floor area it removes there, and the sale tax inside the value less
the tax reclaimed on a tax-inclusive construction cost, the profit, the annual rent and its yield on
the construction, development charge and acquisition, at the city’s rates or at the `prices` given, each with its
source, as in Plan stats), and the shared per-party land/cash ledger for agreements. `ugt_parcel_context`
returns the city’s economic rates with their basis, date and source. Unsupported, truncated or missing building stock remains unknown
with a recovery. Design-only alternatives have no agreement ledger. CID resolution preserves the
indexed parcel source in comparisons, forks and agreement drafts.

Local signed/paid tools still require an operator-controlled devnet `UGT_AGENT_KEYPAIR`,
`UGT_MCP_LIVE=1` and `confirm: true`. `UGT_MCP_MAX_USDC_PER_ACTION` (default 0.25) caps every USDC
action and x402 price. An agreement whose sponsor is an EVM address is signed instead with
`UGT_AGENT_EVM_PRIVATE_KEY` (a testnet key with gas on Base Sepolia) through the agreement panel's
EVM bridge (`evm-agent-bridge.js`); `UGT_MCP_MAX_WEI_PER_ACTION` (default 0.01 ETH) caps its escrow,
and `EVM_RPC_URL_<chainId>` overrides a chain's public RPC. Its one market is traded by the agreement's
CID through the same market tools (no `marketAddress`), and the USDC cap also bounds what opening it
takes. `ugt_chain_agreements`, `ugt_chain_agreement`, `ugt_bet_on_account` and the
account-based settlement tools use RPC directly, so that flow needs no UGT API.

To stage a local package (provisional name, no publication):

```sh
cd backend
node scripts/mcp-package.mjs --output /tmp/ugt-mcp-package
npm pack /tmp/ugt-mcp-package --pack-destination /tmp
npx --package /tmp/urban-game-theory-mcp-0.3.0.tgz ugt-mcp
```

The staging directory must be new. The package pins the dependency versions installed in the
backend and carries the browser modules its node host loads; no credentials or repository state
are included. Choose the public npm name separately before publication.

`node scripts/mcp-check-contracts.mjs --origin <origin> --fixtures <tools.json>` checks every hosted
tool, resource and prompt. Fixture JSON maps tool names to arguments. Writes are probed with
`confirm:false`; missing fixtures fail the check. No tool publishes, signs or pays. The live origin
cannot pass before the service and nginx configuration are deployed.

`node scripts/mcp-eval.mjs --help` describes the opt-in Anthropic batch evaluator. It defaults to one
task, takes explicit model/batch prices/budget, checkpoints each batch and cost outside the checkout,
and scores tool artifacts. `--seed <json>` generates 20 tasks (21 with an agreement account) from
`{city, parcelSourceId, parcelIds, streetPoints, agreementAccount?}`; `--tasks <json>` accepts custom
cases. A paid run and public registry/npm publication require the user's separate authorization.

Production configuration is in `backend/ecosystem.config.cjs` (`ugt-mcp`, public-only launcher)
and the exact `/mcp`, `/mcp/`, `/mcp/server-card` nginx locations. Starting it is a separate deploy;
the API deploy still selects only the API process.

## Schedule (opt-in)

`agents/ecosystem.config.cjs` defines the scheduled proposers (`consensus-builder-agents`,
`-builder`, `-gentle`, `-affordabot`), the supporter, the society personas and the lens members; all
one-shot, non-restarting processes started explicitly with
`pm2 start agents/ecosystem.config.cjs --only <name>`, never by an API deploy. The proposer outcome is
covered by the `UGT Agent Runner` check in `alerts-server-telegram/bot-list.json` (its
`consensus.agent_run` rows).

## Actor and run explorer

`frontend/actor-explorer.html` is a read-only explorer of the shared activity envelope: it loads
`GET /agent/activity` (`routes/agent-activity.js`) and opens `GET /agent/runs/:runId` when a run is
selected, with the recorded rationales and exact `consensus.agent_cost` rows.

`GET /agent/activity?actor=<id, wallet or name>` reads that actor's own records from every source
(designs and agreements by author text, runs by persona or wallet, transactions by wallet), up to
1000 per source, instead of the newest records of everyone: its page lists the actor's proposals
first, then the rest, each newest first, with `counts` for the whole history read and `truncated`
when a source held more. A design or agreement names its actor by its author text (`attribution`
`{ basis: 'author' }`; self-declared, not verified); a text equal to a persona's name in
`personas.json` resolves to that persona's actor and wallet. The other filters (`agreement`, `run`,
`city`, `action`, `source`) still scan the newest 1000 records per source and say so (`scanWindow`).

A complete public-source acceptance check can run against an ephemeral local hosted transport:

```sh
node scripts/mcp-local-acceptance.mjs --api https://api.urbangametheory.xyz \
  --origin https://urbangametheory.xyz --agreement <existing-minted-cid> --output /tmp/mcp-acceptance.json
```

It records every tool, resource and prompt; publication uses `confirm: false`. It never invokes a
model or wallet. The same current parcel fixture supplies a reproducible model-evaluation seed.

Ground drafting uses the exact browser Turf bundle. Agreement ground areas use a deterministic
spherical calculation at 1 mm² resolution; the radius stays Turf 6.5’s 6378137 m. Layout provenance
uses the existing 0.25 m² ancestry floor, retaining legitimate small parcel contributions. These
corrections can change experimental agreement CIDs; recreate affected records rather than retaining
a second geometry or area contract.

MCP parity: these changes affect scheduled persona selection and execution only. Design, plan
and agreement authoring/publication schemas and existing MCP editing primitives are unchanged.
