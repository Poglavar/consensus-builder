# Hackathon build and verification

These instructions reproduce the reviewable hackathon code. Live actions use Solana devnet and may
also require PostgreSQL data and operator-held credentials; the default verification path does not
spend funds or call an LLM.

## 1. Checkout

Requirements for the core review are Git, a Node.js version supported by the dependency lockfile, and npm. See [local development](development.md) for the map and API setup.

```sh
git clone --branch colosseum-worlds-fair https://github.com/Poglavar/consensus-builder.git
cd consensus-builder
git diff --stat 3ee1855...HEAD
```

`3ee1855` is the disclosed pre-hackathon baseline. [`HACKATHON.md`](HACKATHON.md) lists the
features and public proof links added after it.

## 2. Install and run the fast tests

```sh
cd backend
pnpm install --frozen-lockfile
pnpm test
```

The backend suite uses Vitest. Network, signing, database, and live-ledger behavior is mocked unless
a test explicitly documents an opt-in environment flag.

Run the affected headless unit tests first. See [test scope](development.md#verify-a-change) for the
test layers and their limits. To run the browser suite visibly:

```sh
cd e2e
pnpm run test:headed
```

The browser fixtures exercise real UI actions against deterministic local API responses. Wallet
providers and RPC calls are mocked, so browser results do not establish live API parity, wallet
signing, RPC availability, or a real devnet transaction lifecycle. The separate opt-in transaction
flows later in this guide cover those operations when explicitly enabled.

For only the hackathon protocol and documentation contracts:

```sh
cd backend
pnpm exec vitest run \
  test/hackathon-repository.test.js \
  test/hackathon-demo.test.js \
  test/hackathon-deck.test.js \
  test/agent-proposals.test.js \
  test/agent-discovery-route.test.js \
  test/agent-x402-demo.test.js \
  test/agent-run-policy.test.js \
  test/land-events-route.test.js \
  test/proposal-lifecycle-oracle.test.js \
  test/proposal-market-layout.test.js \
  test/proposal-pledge-layout.test.js
```

## 3. View the frontend

The frontend is static HTML, CSS, and JavaScript; there is no compile step.

```sh
pnpm dlx http-server frontend -p 8080 -c-1
```

Then open:

- <http://localhost:8080/deck.html> for the pitch;
- <http://localhost:8080/hackathon-demo.html> for the judge path; or
- <http://localhost:8080/> for the parcel map.

The locally served Demo Center targets `http://localhost:3000`. Use the public demo if you only want
to inspect the deployed evidence without configuring the database-backed API.

## 4. Run the API locally (optional)

The API expects PostgreSQL/PostGIS and the existing Urban Game Theory datasets. Create an ignored
`backend/.env` containing at least:

```dotenv
DATABASE_URL=postgres://app_role:replace-me@localhost:5432/geodata
API_PORT=3000
ENABLE_DEV_CORS=true
```

Never commit that file. With the required database schemas and data loaded:

```sh
cd backend
pnpm start
```

Useful read-only checks:

```sh
curl http://localhost:3000/health
curl http://localhost:3000/docs/agents.json
curl 'http://localhost:3000/oracle/events?limit=5'
```

x402 settlement additionally requires the `X402_*` and hosted CDP facilitator variables described
by `/docs/agents`; `X402_PRICE_ORACLE_FACT` independently prices verified-fact reads (`$0.01` on the
hackathon deployment). Agent signing requires a dedicated low-value devnet keypair. Neither is required
for unit tests or dry-run planning. The repository never contains production or persona keys.

## 5. Inspect or dry-run an agent

Agent planning can be deterministic and does not require an Anthropic key:

```sh
cd backend
node agents/run.mjs --dry-run
node agents/support-run.mjs --dry-run --api https://api.urbangametheory.xyz
pnpm run demo:x402 --dry-run --url https://api.urbangametheory.xyz
```

The first command needs the local geodata database to generate candidates. The x402 dry run reads
discovery and the payment challenge but does not sign, pay, or write. Explicit `--controller llm`
is optional and is the only path that reads Anthropic credentials.

An MCP-capable host can use the same action adapters without an Anthropic key:

```sh
cd backend
pnpm run mcp
```

That default is read-only and exposes twenty-five tools. Paid proposal/fact tools and every signed
proposal, support, forecast and settlement tool remain disabled unless the MCP process has
`UGT_MCP_LIVE=1`, an external `UGT_AGENT_KEYPAIR`, and the individual call supplies `confirm: true`. The per-action cap
defaults to `0.25` devnet USDC and can be lowered with `UGT_MCP_MAX_USDC_PER_ACTION`.

## 6. Build the Solana programs (optional)

The programs use Anchor crates `0.30.1`; the checked-in workspace is known to build with Anchor CLI
`0.32.1` and stable Rust.

```sh
cd blockchain/solana
pnpm install --frozen-lockfile
rustup default stable
avm install 0.32.1
avm use 0.32.1
anchor build
```

Do **not** run `anchor keys sync`. The original deployment keypairs are intentionally absent, so a
fresh build creates throwaway keys and syncing them would rewrite the checked-in devnet program IDs.
The committed IDLs are under `blockchain/solana/idl/`.

Local validator tests are deliberately not part of the fast default. If you choose to run them,
start from the warning and instructions in [`blockchain/solana/README.md`](../blockchain/solana/README.md).

## 7. Live demonstration

The safest judge path is the deployed [Demo Center](https://urbangametheory.xyz/hackathon-demo.html).

The two headline cards read current agreement records at `/hackathon/cases/:cid`. Their CIDs are
pinned in [`backend/hackathon/proof-cases.json`](../backend/hackathon/proof-cases.json), with explicit
deployment overrides through `HACKATHON_CASE_ID` and `HACKATHON_EXECUTED_CASE_ID`. Missing, invalid or
duplicate pointers fail the public audit.

| Case | Agreement | Outcome |
| --- | --- | --- |
| 5-storey design on parcel 53749337, London | [Current agreement](https://urbangametheory.xyz/agreements/bafkreihmfw3l5jy35nv2gdeqyc6mqoph4chttgafmfx62sb5fzwucth5iu?city=london) | Cancelled; market resolved NO; winning claim confirmed |
| 5-storey design on parcel 0044402VK4704C, Madrid | [Current agreement](https://urbangametheory.xyz/agreements/bafkreibxaobb24k43t2zpea6ikolna5o5qm2xkbansnxysqyurns2dxs5y?city=madrid) | Executed; market resolved YES; winning claim confirmed |

Both agreements come from the scheduled agent workflow on the current agreement and LMSR market
programs. In each, the proposing agent minted the agreement and opened its
market; two other agents bet NO and one bet YES. The London agreement was then cancelled
by its sponsor (a one-off operator transaction for this demonstration), an agent resolved the market
NO and claimed its winning NO shares. The Madrid agreement was decided by its sole owner, confirmed
by its lens member and executed; the market resolved YES and the YES bettor claimed. These examples
demonstrate protocol integration. They establish no legal registration, physical construction or
independent market demand.

The card's visible transaction path links the decision, resolution and winning claim directly.
Additional mint, support and stake transactions remain available in its transaction fold. Outcome
verification requires successful confirmed actions on the same agreement/account and a matching
source-hashed lifecycle event. Donations, pledges and participation on both forecast sides retain
separate progress: a winning market claim does not prove those branches complete. Case activity is
queried by agreement and market account before limiting, so unrelated new transactions cannot push
an older headline case out of the proof window.

The manifest now observes the active Agreement, ProposalMarket, ProposalPledge and ParcelNFT
programs through devnet RPC. It records their ProgramData addresses, deployment slots and deployed
binary SHA-256 hashes. `verifiedAt` is the successful observation time, cached for 15 minutes; a failed
refresh returns unavailable evidence and no new verification timestamp. This identifies deployed
bytes without claiming a reproducible source build or an on-chain IDL match. The read-only audit
rejects missing program identities and observations older than one hour.

The old proposal-id demonstration commands and archived proposal cases do not supply these cards.

For a bounded, read-only command-line walkthrough of the same public evidence:

```bash
cd backend
pnpm run demo:judge
```

The machine-readable scope is `/hackathon/proof.json`; scheduled outcome/freshness evidence is
`/hackathon/operations.json`; and the privacy-preserving prospective resolver state is
`/oracle/markets/prospective/status`. None exposes the private parcel recipe, wallets, credentials
or RPC configuration.
It links the Bazaar discovery record, paid agent proof, proposal and support transactions, market
state, unified activity, hashed recipe, and court-oracle aggregate. Missing dependencies remain
visibly pending.

The same public evidence can be checked without trusting the Demo Center UI:

```sh
cd backend
pnpm run audit:hackathon --url https://api.urbangametheory.xyz
```

The audit reads eleven unauthenticated endpoints, including the manifest-selected canonical case,
requires exact Bazaar resource matches, and exits
non-zero when any required proof is absent. A pending prospective market passes honestly; once its
state becomes `settled`, missing payout evidence or an ordering other than `market + both stakes <
close <= source publication <= attestation first seen <= resolution < claim` fails the audit. Add
`--json` for a machine-readable report. It signs no transactions and reads neither local keys nor
private database state.

For a single proposal, open read-only **Details** on the map. The **From possible future to public
fact** timeline merges the public activity feed and proposal-lifecycle oracle into proposed, backed,
forecast and resolved stages. A missing stage remains pending; transaction-backed stages link to
Solana Explorer.

All tokens and programs used by the hackathon flow are on devnet. Do not reuse the deployment or
operator configuration for assets with real value.

To validate the external court-market path without writing to chain, provide the configured devnet
RPC in the environment and run:

```bash
node blockchain/solana/scripts/external-market-lifecycle.mjs
```

The redacted dry run checks the SAS account owner, credential, schema, issuer, expiry and payload
shape, then derives the exact market commitments. `--live` additionally creates a fresh two-sided
0.02 devnet-USDC integration market, waits for its close, resolves it and claims the winning pool.
Because that runner starts from an existing attestation, it is not a prospective forecast. It
intentionally does not print the parcel, decision, operation, legal-record link or
credential-bearing RPC URL.

For a temporally honest market, use the separate two-phase runner. The open phase does not accept or
read an attestation:

```bash
PROSPECTIVE_PARCEL_UID='…' \
PROSPECTIVE_YES_OPERATION='…' \
PROSPECTIVE_NO_OPERATION='…' \
PROSPECTIVE_CLOSES_AT='2026-09-30T18:00:00Z' \
PROSPECTIVE_BETTOR_KEYPAIR='…' \
node blockchain/solana/scripts/prospective-external-market.mjs --open
```

Add `--live` only after reviewing the redacted plan. It creates the market and two stakes, then
writes a gitignored mode-0600 state file. After close, provide a newly issued attestation:

```bash
PROSPECTIVE_ATTESTATION='…' \
PROSPECTIVE_BETTOR_KEYPAIR='…' \
node blockchain/solana/scripts/prospective-external-market.mjs --settle
```

The runner requires the five-field `CourtParcelOperationV2` schema and refuses settlement unless
both its committed `sourceObservedAt` and the attestation's first Solana transaction are at or after
market close. The deployed devnet program independently enforces
`market.closesAt <= sourceObservedAt <= resolution time` on-chain. The registered V2 schema is
`G747jAqNr6ZwBiNAdeW1Bc4PWQH7arfvq5cjDXDcSoMG`, and the runner uses it by default. The scraper now
stores the official source timestamp and the dedicated attester can publish it as an `int64` Unix
second. The first live V2 market is `Atps3gg4ZCvDMtbosTK5Evrb1PAwY2shUBvkzjihkaNQ`; both outcomes
were staked before its 2026-09-22 21:00 UTC close. The remaining step is necessarily temporal: wait
for a matching court record officially published after it closes. The opt-in production schedules
then run deterministic court interpretation and V2 attestation at 22:15 UTC and the idempotent
resolver daily at 23:45 UTC; each writes an atomic outcome record for the central monitor. The existing
settled market remains an honest retrospective V1 integration proof until that later record exists.
On successful prospective settlement, the resolver's mode-0600 run-stat file stores only the
redacted public proof: outcome, evidence address/hash, first-attestation transaction, resolution,
claim, and ordered timestamps. `/oracle/markets/prospective/status` projects those fields into the
public Demo Center; the parcel, operation values, decision identifier/link, wallets, and RPC remain
private.
