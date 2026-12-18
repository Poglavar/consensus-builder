<!-- Open plan: reading designs, plans and agreements from the connected chain and minting them there, with the server as a courier and mirror rather than a requirement. -->
# Blockchain flows: read and mint without our server

The chain plus IPFS is an independent source of published records. Our server is a courier for IPFS
uploads and a searchable mirror of what is published; nothing a person can do with a connected wallet
may require it. This document is the plan for restoring that property after the plan/design/agreement
rework ([plan-design-agreement.md](plan-design-agreement.md)), which kept the principle in writing and
lost it in code: publishing a design, plan or agreement only indexes it and pins nothing, reading
comes only from the index, and the chain reader (`chain-proposal-loader.js`) was removed with the
proposal-era readers. An agreement minted on Solana therefore points at agreement, plan and design
CIDs that only our index held, until Flow 2's courier and gate (built for agreements) pinned them
before the mint.

Decisions taken 2026-10-29 are stated as rules; what is still open is listed at the end. Every
program and contract may be changed, rewritten or replaced to fit this plan (user, 2026-10-29):
existing devnet accounts and testnet deployments are not kept for compatibility, and records on them
are re-created where needed, as the experimental-records rule in `AGENTS.md` already says. Terms here
are proposed; [vocabulary.md](vocabulary.md) changes when a milestone lands, not before.

## The objects on chain

| Object | Identity | On chain | Needs first | Who mints | Chains |
|---|---|---|---|---|---|
| **Parcel anchor** | cadastral parcel id | an ownerless account per parcel: id, fixed metadata URI. Created once, never transferred, never closed. The parcel's public address and inbox. | nothing | anyone (pays rent only) | Solana (`parcel_nft` v2 today; moves into the one program, see Chain contracts); EVM (`ParcelAnchor`, one registry per chain, keyed `keccak256(parcel id)`) |
| **Design record** | design CID | the CID, the minter, the chain time | the content retrievable from IPFS | anyone | both, to build |
| **Plan record** | plan CID | the CID, the minter, the chain time | the plan and every member design retrievable from IPFS. Member designs need no record of their own: the plan's CID commits to their CIDs. | anyone | both, to build |
| **Agreement** | agreement CID + sponsor | the account the agreement program keeps: escrow, lens, deadline, decision, status, the sha256 of the plan CID it names ([program README](../blockchain/solana/programs/agreement/README.md)) | the content retrievable; **every input parcel anchored**; the plan it names retrievable | the sponsor's wallet | Solana (built, devnet); EVM (to build) |

Rules behind the table:

- **Identity is the CID.** A chain record says "this content exists, since this time, minted by this
  key". Holding a design or plan record confers nothing; it is not ownership of land or of the design.
  Readers verify content by hashing the bytes they fetch (`frontend/js/cid.js`), never by trusting the
  record, the gateway or our index.
- **Designs are geometry, not parcels.** A design references no cadastral parcel, so neither a design
  nor a plan record needs parcel anchors. Only an agreement names parcels, and it needs their anchors
  because the anchors are where its parties, decisions and execution history attach.
- **First-create-wins is harmless for designs and plans.** The record carries no rights, so a second
  minter of the same CID is refused and nothing is lost. The agreement keeps its `PDA(sponsor, cid)`
  address because the sponsor funds and may cancel it.
- **The index holds what reached our server.** The server's `consensus.design` / `.plan` / `.agreement`
  tables index what is published to it and the mints reported to it; the server never scans the chain
  for records nobody reported (user, 2026-11-27). The chain is a separate source the browser reads
  when the reader chooses it. The browser reports a mint it performed (`POST /agreements/:cid/onchain`)
  as a courtesy; a failure to report never fails the mint.

```mermaid
flowchart LR
    D[Design record] -. no dependency .-> A[Parcel anchors]
    P[Plan record] -->|commits to member CIDs| D
    G[Agreement account] -->|planCid| P
    G -->|input parcels| A
```

## Flow 1: read from the connected chain

The chain is one of the places the app reads published records from, chosen explicitly beside our
server (or both together), never a fallback for it. Reading it needs the chain's RPC and IPFS
gateways, not our server.

1. **Enumerate.** Solana: `getProgramAccounts` on the record and agreement programs with a memcmp on
   the kind or status (the method-capable RPC routing in `solana/rpc-routing.js` already exists).
   EVM: the registry and agreement contracts keep enumerable ids (`count()` / `at(i)`); event-log
   scans are not used because public RPCs cap them.
2. **Fetch content** by CID from public IPFS gateways (two configured, tried in order; the
   `IPFS_READ_GATEWAY` of the server is one candidate, never the only one).
3. **Verify**: hash the bytes, compare with the CID; refuse a mismatch and show it.
4. **Import** as local records through the same importers the index path uses
   (`DesignSync.importDesign`, the plan workspace, `AgreementSync`), marked with their chain reference.
   An agreement imports its plan and designs the same way, transitively.
5. **Show** the chain state on the record: minted at, minter, explorer link; for an agreement the
   status, escrow and decision the account holds.

A plan's agreements are a chain filter: every agreement account stores the sha256 of the plan CID its
sponsor named at create at a fixed offset, so one `getProgramAccounts` with a memcmp on it lists them
(`AgreementClient.fetchAgreementsForPlan`, `AgreementBridge.agreementsForPlan` in the browser,
`createAgreementChain().agreementsForPlan` on the server). The hash is the sponsor's claim, which the
program does not check against the content: the reader confirms it against each agreement's own
`planCid` after fetching the agreement (step 3).

Agreements are also found by a design or a parcel: a design's agreements are the agreement accounts
whose plan commits to its CID, which the reader resolves from the plans it has fetched; a parcel's
agreements are the ones whose content names it. Both are reads over fetched content, not chain
filters.

**Built for Solana agreements** (`frontend/js/chain/`, R1 below):

- **Where published records are read from is one explicit choice** (`chain/read-source.js`,
  `window.ReadSource`): **Our server** (the default), **Chain** (Solana devnet and IPFS) or **Both**.
  It is made in **Settings → Read published records from** or in the **Read from** control above the
  Lists (the same choice), kept in this browser (`cb.readFrom` in localStorage), and a link's
  `?readFrom=server|chain|both` applies to the page it opens without changing the kept choice.
  There is no fallback: with Our server nothing reads the chain or IPFS, with Chain nothing reads
  the server's index for these objects, and an error from a chosen source is shown as that source's.
- **Lists.** Our server lists every tab from the index. The chain lists agreements only: every
  account of the agreement program (`AgreementClient.listAgreements`: `getProgramAccounts` filtered
  by the account size, each account decoded by the shared codec and kept only when it sits at the
  PDA its own sponsor and CID derive), newest first by the account's `created_at`, with the
  account's status on the row. Its rows carry no content, so a row is named by this browser's copy,
  else by its CID, until it is opened. Designs and plans have no chain accounts (by decision, none
  will be added): with Chain, Plans lists the plans behind the minted agreements and Designs the
  designs those plans name (`ChainReader.catalog`): every agreement account is listed, its agreement
  object read from IPFS, its `planCid` checked against the account's `plan_cid_hash` (an account
  that disagrees is left out, and the list status names it with the reason), the plan read, and for
  Designs each design the plans name. Reads go one object at a time with the gateway timeouts, only
  when a Plans or Designs tab (or a design's plans in the click stack) is shown, with progress in the
  list status ("Reading the plans behind minted agreements… 4/12"); every object is kept in memory
  by CID for the page, and the catalog until Refresh lists the accounts again. Plans are scoped by
  their view's city and designs by theirs (in Explore by the visible area), as the index scopes
  them; an object that cannot be read is named in the status and the rest still listed. Unminted
  plans and designs are on our server only, and the tabs say so. Whenever the chain is read, each
  row is badged with the sources that hold it. With Both, each tab is the union of
  the two (`ReadSource.unionRows`): one row per CID, badged with the source or sources that hold it,
  the server's record with the chain's account state over the index's observation; a source that
  fails is named in the list status while the other's rows stay. The chain reads go through the
  genesis-checked devnet connection and the program-accounts RPC routing. The click stack's
  membership lists (`design-memberships.js`) ask the index when our server is read; with Chain a
  design's plans are this browser's and the catalog's plans that name its exact CID, and a plan's
  agreements are this browser's and the chain's (`ChainReader.agreementsOfPlan`:
  `fetchAgreementsForPlan`'s memcmp, each kept only when its object on IPFS names the plan).
  Compare plans' agreements ask the index only when our server is read; with Chain they list this
  browser's own. The read source does not cover the map's published-design layer, Bets and markets,
  or community vote tallies, which read our server.
- **Objects.** The agreement, plan and design loaders (`AgreementSync.fetchAgreement`,
  `NamedPlans.fetchPlan`, `DesignSync.fetchDesign` / `fetchDesigns`) read from the chosen source,
  and mark what they return with `readFrom`. The chain reads come from the gateways in `IpfsRead`
  (`chain/ipfs-read.js`: Filebase, Pinata's public gateway, dweb.link, ipfs.io, one at a time, 10 s
  each; `IPFS_READ_GATEWAYS` overrides the list), accepting only bytes whose CID (`js/cid.js`) is
  the one requested; a gateway that answers with other bytes is passed over. An agreement read this
  way gets its `onchain` from its account. With Both, a single object is asked of both at once and
  taken from our server when it holds it (equal CIDs are equal bytes; the server's row carries the
  index binding), else from the chain with the server's failure kept (`readErrors`); a batch of
  designs asks the index for all and IPFS for those the index lacks. When both fail, one error names
  each source's reason. The agreement panel names the source that served it (and its gateway), and
  a design link's summary says where its designs were read from, whenever the choice is not Our
  server alone. Shareable links (`/agreements/<cid>`, `/plans/<cid>`, `/designs/<cid>`) are read
  with the opener's choice unless they carry `readFrom`; the app does not add it to links it makes.
- Publishing always goes to our server and reads its result back from there: `fetchDesigns(...,
  { indexOnly: true })` finds every design the index lacks, and a saved plan is read back with
  `fetchPlan(cid, { indexOnly: true })`, whatever the read choice.
- A design read from IPFS has no binding. Where it is applied (`handleSharedDesignRoute`),
  `ChainReader.withDerivedBindings` derives one with the binder private plans use
  (`PlanAnalysis.bindPrivateRows`, whose parcel worker runs the server's own
  `computeSourceBindings` over `site-binding.js` `bindingFromParcels`); with the map continuing
  without parcels, or no cadastre at the place, the site is open ground. A parcel source only our
  API holds (the Croatian cadastre, the imported cities) still needs the API, so with the API down
  such a design opens read-only but cannot be applied. An imported design is marked published at
  the gateway that served it, so Share still offers to publish it to the index.
- Only minted agreements and the plans and designs they name are pinned (Flow 2's gate), so only
  those are expected on IPFS. A CID held nowhere costs up to one gateway timeout per gateway before
  it is reported missing.

## Flow 2: get the content onto IPFS

Content must be retrievable before anything references it on chain. The courier order, each step
used only when the one before is unavailable:

1. **Our server**: `POST /pins` (Filebase, [ipfs-storage.md](ipfs-storage.md)), which is kept for
   this and which no publication path calls.
2. **The person's own provider key**, kept in their browser only: a pin-scoped Pinata JWT
   (Pinata's API accepts browser requests; Filebase needs S3 request signing and is unsuitable here).
   The dialog that asks for it says that the key stays in this browser and should be scoped to
   pinning.
3. **Self-pinned**: the dialog offers the canonical bytes as a file download and names the CID; the
   person pins it wherever they like and continues when it is retrievable.

Whatever the courier, the **pinning gate** is the same: the pinning provider confirms that it holds
each object under exactly the CID its bytes hash to (user decision, 2026-11-25). No public gateway is
polled: the provider's own gateway serves a pin within seconds, while other gateways took over three
minutes in a measurement ([ipfs-storage.md](ipfs-storage.md)). There is no "mint anyway", because a
chain record pointing at content nobody pinned cannot be undone. For a self-pinned object (courier 3)
there is no provider answer, so that step alone needs a gateway check.

Built for agreements (2026-11-25): couriers 1 and 2 with this gate. Courier 3 is not built.

The wallet-facing token metadata (name, description, image URL) is a separate small object and goes
through the same courier. It is cosmetic: nothing verifies it, and readers never take content from it.

## Flow 3: mint on the connected chain

One **mint checklist** dialog for every object, built on one adapter interface each chain implements
(`listRecords(kind)`, `recordOf(cid)`, `anchorsMissing(parcelIds)`, `mintAnchors(parcelIds)`,
`mintRecord(kind, cid, tokenUri)`, `mintAgreement(...)`, plus the agreement actions the panel has).
The checklist shows each step with its state, a spinner while it runs, and an explorer link when it
is done:

| Step | Design | Plan | Agreement |
|---|---|---|---|
| Content retrievable (Flow 2) | the design | the plan and each member | the agreement, its plan, each member |
| Parcels anchored | — | — | every input parcel; "12 of 40 not anchored → Anchor them (4 transactions)" |
| Record minted | design record | plan record | agreement account |
| Funded | — | — | the sponsor's escrow, as today |

The parcel step is the browser's guard, not the program's: a Solana transaction cannot carry a
hundred anchor accounts for the program to check, so the agreement commits to its parcel list through
its CID and a reader shows any input parcel that has no anchor. EVM could check anchors in a loop; it
keeps the same rule so both chains read alike.

Anchoring is batched. Built on Solana (2026-11-27): as many `parcel_nft` `mint_parcel` instructions
per transaction as fit its 1232 bytes (about eight), parcels already anchored skipped, so a resumed
batch costs nothing for the done ones (`SolanaParcelClient.packMintParcelInstructions`, used by the
parcel panel's "Mint anchor" in `solana/parcel-mint.js`, the agreement mint in
`agreement-bridge.js` and the agents' `chain-actions.js`). The agreement mint anchors its input
parcels before the create, on the agreement's own chain; a wallet that signs several transactions at
once (`signAllTransactions`) approves the anchors and the create together, others approve each. On an
EVM chain the anchors are `anchorBatch` calls on the chain's `ParcelAnchor` (25 a transaction, parcels
already anchored skipped) sent with the create as one EIP-5792 batch where the wallet batches calls,
else as transactions of their own before it (`chain/evm-agreement.js` `inputAnchors`); a chain whose
`addresses.json` entry lists no `ParcelAnchor` refuses the mint (`no-anchor-registry`). An agent
anchors there with `ugt_anchor_parcels` and a `chainId`, and the parcel panel's "Mint anchor" on an
EVM reading network with the connected Ethereum wallet (both through the bridge's `anchor`). The
anchor PDA is seeded by the
id's sha256, so ids longer than one 32-byte seed (Kazakh and other source ids) are anchored too. An anchor's URI is the parcel's page
(`https://urbangametheory.xyz/parcel/<anchor id>`), so anchoring pins nothing. To build: the
checklist's `k/N` display.

After a successful mint the browser reports the chain reference to the index when the server answers;
otherwise the index does not know of the mint, and the agreement is found by reading the chain.

## Flow 4: a connected wallet makes the chain the primary path

Share (the design panel, the plan dialog, the agreement panel) publishes through the server and copies
the link today. With a wallet connected to a chain this app has programs on:

- the Share dialog's publish step offers **Publish on &lt;chain&gt;** as the primary action, which runs
  the mint checklist (Flow 2, then Flow 3), and **Publish through the server** as the alternative;
- with no wallet connected, publishing goes to the server without a choice, as today;
- the share link is the same `/designs/<cid>`, `/plans/<cid>`, `/agreements/<cid>` link either way,
  because the link names content, not where it was published. A reader that arrives at the link
  reads the content from the source they chose (or the link's `readFrom`); with Chain chosen that is
  Flow 1, which needs no server.

## Chain contracts

**Solana** (`blockchain/solana/programs/`):

Since the programs may be rewritten, the anchors, records and agreements become **one program**
(working name `ugt`): one deploy and one rent instead of three, one IDL and one client for the
adapter, and the agreement can check anchors and records it owns without cross-program reads.

- **`ParcelAnchor`** at `PDA(["parcel", sha256(parcelId)])`: `parcel_nft` v2's account, moved here unchanged
  in meaning (ownerless, fixed metadata URI, never closed). `anchor_parcels(ids[])` creates several per
  transaction and skips ones that exist, so a resumed batch never fails on its own earlier work.
- **`Record`** at `PDA([kind, sha256(cid)])` for `kind` design or plan: `kind u8`, `cid string`,
  `minter Pubkey`, `created_at i64`, `bump u8`, fixed fields first so memcmp on `kind` works.
  `create_record(kind, cid)` is refused when the account exists.
- **`Agreement`**: the current program's account and lifecycle, with `plan_cid_hash` (sha256 of the
  plan CID passed to `create`, the sponsor's claim) at byte 512, so memcmp finds the agreements of a
  plan without fetching every agreement. Built in the `agreement` program (612-byte account; it and `proposal_market` and
  `proposal_pledge` are at new devnet addresses since 2026-11-27). Anchoring
  stays the browser's guard, as in Flow 3; the account records `input_count` from the content for
  readers.
- `proposal_nft`, the separate `parcel_nft` and the separate `agreement` program are retired.
  `proposal_market` and `proposal_pledge` are repointed at the new agreement account layout; they
  may be merged into the same program later if their deploy cost argues for it.

**EVM** (`blockchain/contracts/`, Foundry):

User decisions of 2026-12-17 for EVM (the port of the archived `archive/blockchains-update` work onto
the current agreement model):

1. **Chains:** Base Sepolia (84532) only, plus a local anvil chain (31337) for tests. Base is the EVM
   mainnet, after the legal review. Sepolia is dropped.
2. **Contributions** are held inside the `Agreement` contract (`contribute`, refunds pulled after a
   cancel or expiry); no separate pledge contract and no soft pledges on EVM.
3. **A lens member confirms from its own wallet in one transaction:** an EAS attestation whose schema
   resolver is the `Agreement` contract records the confirmation and executes when it can.
4. **The plan's CID hash** is stored on each agreement, as on Solana.
5. **Markets:** only "executed by the deadline" markets on EVM.
6. **Apartment rounds, property offers, homebuyer and society agents** stay Solana-only.
7. **EAS** stays the attestation service on EVM.
8. **No design or plan records** on EVM, as on Solana.

- **`Agreement`** (`blockchain/contracts/Agreement.sol`, Forge tests in `forge-test/Agreement.t.sol`
  against the real EAS): the Solana program's lifecycle in Solidity, keyed by
  `keccak256(abi.encode(sponsor, cid))`. `create(cid, planCid, lenses, lensThreshold, deadline,
  openGround, requiredWei, payout, fundingToken, requiredFunding)` with the same validation as Solana
  (0-8 distinct lens members, threshold 1..members or no lens only with a target, mandatory future
  deadline); `fund` by the sponsor (native token); `contribute` by anyone (the ERC-20 named at
  create), the target confirmed by the contribution that reaches it; `execute` (permissionless: escrow
  to `payout`, contributions to the sponsor, as `release_donations` does on Solana); `cancel` (the
  sponsor, no decision recorded); `expire` (anyone, after the deadline); `refundContribution`.
  `contributorCount(key)` counts the wallets that contributed, and once executed `contributed` stays
  as the amount released to the sponsor, so the contribution card reads both from the chain.
  `agreementsForPlan(sha256(planCid))` lists a plan's agreements without a server.
- **AgreementDecision-v1 on EAS**: `string agreementCid, address sponsor, string decision, string
  evidenceRef, uint64 sourceObservedAt`, registered not revocable with the `Agreement` contract as
  resolver, so its uid is `keccak256(abi.encodePacked(schema, agreement, false))` and a redeployed
  contract needs a new registration. Each lens member's attestation counts once; the one that completes
  the threshold (with any target met) is the decision's evidence and executes the agreement when the
  escrow suffices. There is no try/catch around that execution (a wallet's gas estimate would let it
  fail silently), so a payout that cannot receive refuses the final confirmation and the agreement
  stays pending until it is cancelled or expires.
- There is no EVM parcel or proposal NFT: `ParcelNFT.sol` and `ProposalNFT.sol` are retired with
  their Sepolia and Base Sepolia addresses. Parcel anchors on EVM are the ownerless `ParcelAnchor`
  registry (`blockchain/contracts/ParcelAnchor.sol`, deployed with the Agreement contract and reused
  across its redeploys): an EVM agreement's mint anchors its input parcels there, and the
  minted-anchors layer reads it, and an agent anchors there with `ugt_anchor_parcels` and a
  `chainId`. The parcel panel reads and mints the anchor on the reading network (the connected
  wallet's network, else the reader's choice, Solana Devnet by default), as the minted-anchors layer
  reads it. A parcel's History says whether it has an anchor on Solana devnet and in each EVM
  registry `addresses.json` lists (read by the server, `GET /parcels/:parcelUid/history` `anchors`),
  and an EVM wallet's agent profile lists the parcels it anchored (the registry's `anchoredBy`).

Programs and contracts that reach a mainnet are immutable and open source (decision of 2026-10-09),
so every account layout above is final at that deploy; devnet and testnet carry the iteration.

## Browser and server pieces

- `frontend/js/chain/` (new): the adapter interface, `solana-adapter.js` over `AgreementClient`,
  `AgreementBridge` and `SolanaParcelClient` (rewritten as one codec for the one program); `evm-adapter.js` over
  `evm-agreement.js`'s read provider and `contracts/addresses.json`. UMD, so the agents use the same code in
  node (the pattern of `agreement-client.js`).
- The mint checklist dialog on the shared dialog chrome (`js/ui/dialogs.js`), with busy controls on
  every step that signs or waits.
- The Share dialog (its own plan) hosts Flow 4.
- Lists and Settings: the Chain read source, with the chain and cluster named where it is described.
- MCP parity: agents mint through the same adapters with the agent keypair. `ugt_mint_agreement`
  exists; `ugt_mint_design`, `ugt_mint_plan`, `ugt_anchor_parcels` and `ugt_chain_records` are added
  in the same milestone as the browser flow they mirror, and the discovery catalogue
  (`backend/agents/mcp-catalog.js`) lists them.

## Milestones

Each milestone is code first, then its tests in one pass (unit tests for the pure adapter and codec
parts in `backend/test/`, Anchor or Forge tests for programs, Playwright for the dialogs against the
mock API and a local validator), then docs and the vocabulary entries it changes.

1. **R1, Solana reader.** The Chain read source for agreements, their plans and designs, on devnet,
   with the verify step and chain state on the records. No server involved. Done when a devnet
   agreement opens from a browser whose `backend` is unreachable. Built (Flow 1, "Built for Solana
   agreements"); design and plan records have no chain accounts to list until R2.
2. **R2, Solana records and the checklist.** The one program on devnet, replacing `parcel_nft` and
   `agreement` (R1's reader moves to its layout; devnet agreements are re-created); Flow 2's courier
   order and gate; the mint checklist for designs, plans and agreements including parcel anchoring;
   Flow 4 in the Share dialog; the MCP tools. Done when a design drawn in
   a browser with no `backend` is minted and later listed by the index.
3. **EVM port** (branch `evm-port`; the archived branch's code is reused where it still fits), one
   commit per step:
   1. `Agreement` contract with lens sets, contributions and the EAS resolver
      (`blockchain/scripts/deploy-agreement.sh`). Built; deployed and settled on a local anvil chain.
   2. Addresses stay bare (a Solana key or an EVM address, the family read from the format; the EVM
      chain is the agreement's on-chain record): an EVM sponsor and a lens of one family in the
      agreement and lens validators; apartment rounds stay on Solana. Built.
   3. Lens members on EVM: one identity with an address per chain, the EVM address proven by an
      EIP-191 signature (`LENS_EVM_PRIVATE_KEY`), unique in the directory; members with only an EVM
      address; approval facts signed EIP-191 for EVM lenses and verified in the browser. Built. The
      member's EAS decision attestations move to step 5, which brings the EVM agreement reader.
   4. The agreement panel on EVM, in three commits:
      1. Propose, mint, fund, confirm as lens member, execute, cancel and expire on Base from the
         same panel (`frontend/js/chain/evm-agreement.js` beside the Solana bridge, picked by
         `chain/agreement-chains.js` from the sponsor's chain; the sponsor is the one connected
         wallet, or the one chosen when both are). Built; settled end to end on a local anvil
         chain (`backend/test/evm-agreement-anvil.test.js`).
      2. Contributions in USDC to a crowdfunding agreement on Base: approve and contribute in one
         wallet approval where the wallet batches calls (EIP-5792 `wallet_sendCalls`), else two;
         refunds after a cancel or expiry; execution releases them. Base has no boosts. Built;
         settled on anvil with a batching and a non-batching wallet. Agents contribute in step 7.
      3. `ParcelNFT`/`ProposalNFT` retired: contracts, Forge and Hardhat tests, deploy and mint
         scripts, addresses and the browser's EVM parcel reader (`chain-data-loader.js`). Built.
   5. The server for EVM agreements, in three commits:
      1. The index records an EVM mint: `POST /agreements/:cid/onchain` takes { chain: 'evm', chainId,
         contract, account (the Agreement key), signature? } on a chain whose Agreement contract
         `contracts/addresses.json` lists, reads the record over `EVM_RPC_URL_<chainId>`
         (`backend/agreements/onchain-evm.js`) and checks it as on Solana, an investor round's USDC
         terms included. Built; read from the contract on anvil (`backend/test/agreements-onchain-evm.test.js`).
         A chain whose Agreement contract is not listed is refused (`unsupported-chain`): the panel keeps
         the mint on the device and says the server did not record it.
      2. The lifecycle job and land events for EVM agreements, and their parcel history: each pass of
         `oracle/agreement-lifecycle-job.mjs` reads the Solana cluster, then every EVM chain whose
         Agreement contract `contracts/addresses.json` lists, one chain's failure not stopping the next.
         An EVM agreement's terminal event is the contract's AgreementExecuted, AgreementCancelled or
         AgreementExpired log of its key, found by block time and dated by its block; the attester is the
         contract. Built; one pass settled against the contract on anvil (`backend/test/agreement-lifecycle-evm.test.js`).
      3. The server's lens member issues its EAS decision attestations on EVM: the operator's
         `POST /lens/agreements/:cid/decision` for an EVM-sponsored agreement counts the owner decisions
         as on Solana, judges them on the record read from the chain at the chain's time, and attests
         with the member's EVM key, which confirms (and executes) the agreement in that transaction.
         Built; confirmed and executed against EAS and the contract on anvil
         (`backend/test/lens-agreement-decision-evm.test.js`).
   6. Parcel anchors on EVM (`ParcelAnchor`), so every input parcel is anchored before a mint.
      1. The registry, its deploy beside the Agreement contract, the agreement mint's anchors and the
         minted-anchors layer. Built; anchored and minted against the registry on anvil, batched and
         one transaction at a time (`backend/test/evm-agreement-anvil.test.js`).
      2. The parcel panel's anchor status and "Mint anchor" on the reading network, an EVM chain's
         registry through the bridge (`parcels/blockchain.js` `resolveParcelClaimContext`,
         `parcels/ui/claim.js`). Built; `e2e/tests/parcel-nft-status.spec.ts`.
      3. The parcel history's anchor and the agent profile's anchored parcels on EVM (the registry's
         `anchoredBy`). Built.
   7. Agent and MCP tools (`ugt_mint_agreement` with a chain id). Built: an agreement whose sponsor is
      an EVM address is proposed, minted (`wei`, `chainId`), read, funded (`targetWei`), executed,
      expired, cancelled, confirmed as a lens member and refunded through the same tools, which run
      the panel's bridge in node with the agent's `UGT_AGENT_EVM_PRIVATE_KEY`
      (`agents/evm-agent-bridge.js`); `ugt_anchor_parcels` takes a `chainId`. Agents cannot yet
      contribute USDC to an EVM round: `ugt_donate` is keyed by a Solana account and an `operationId`
      that the Agreement contract has no counterpart for.
   8. Market contracts on Gnosis Conditional Tokens and its LMSR market maker, "executed by the
      deadline" only (`AgreementMarkets`, `AgreementOutcomeReporter`,
      [README](../blockchain/contracts/README-agreement-markets.md)). Built; tested on the local chain.
   9. Markets for people and agents.
      1. The bridge reads, quotes, opens, trades, settles, redeems and reclaims an agreement's market
         on its chain ([README](../blockchain/contracts/README-agreement-markets.md#browser-bridge)).
         Built.
      2. People: the agreement panel's Bet opens the agreement's market dialog
         (`chain/evm-market-dialog.js`, its logic in `chain/evm-market-view.js`) on a chain with
         agreement markets, also once the agreement has ended. The Bets sheet and points stay
         Solana-only. Built; `e2e/tests/evm-agreement-market.spec.ts`.
      3. Agents: the market tools take an agreement's market by its CID, on its own chain
         (`ugt_open_agreement_market`, `ugt_bet_on_agreement`, `ugt_sell_agreement_shares`,
         `ugt_resolve_market`, `ugt_claim_market`, `ugt_reclaim_market_seed`), through the panel's
         bridge with the agent's EVM key; `ugt_get_agreement` answers the market. Built;
         `backend/test/ugt-agent-tools-evm.test.js` (fake bridge and an anvil cycle).
   10. Base Sepolia deploy and one live cycle. The Agreement, its parcel anchor registry and the market
       contracts are deployed there and listed in `frontend/contracts/addresses.json`. A live cycle ran
       through the EVM bridge and the agents' market tools: a USDC round minted, confirmed by its lens
       member and executed by a contribution; and an owners' agreement whose market was opened, traded
       both ways, settled NO after a cancel, collected and reclaimed. The server's EVM reader read each
       record back. Built; production still needs the lens member's EVM key (`LENS_EVM_PRIVATE_KEY`).

## Open questions

1. **Anchors checked by the program?** Freedom to rewrite makes it possible: the agreement commits a
   Merkle root of its input parcel ids, `bind_parcels` takes a batch of anchor accounts with proofs,
   and `fund` / `execute` refuse until every input is bound. It makes "every party has an inbox" a
   chain fact instead of a browser check, at the cost of more transactions per agreement and a
   Merkle codec in both clients. The plan above keeps the browser guard until this is decided.
2. **Anchors for input parcels of a non-binding agreement.** A community vote names parcels but
   moves nothing and is never minted today; it stays off chain unless a reason to mint it appears.

## Vocabulary entries this changes when implemented

Publication (retrievability
rather than our pin), Mint (a design or plan record as well as an agreement account), Parcel anchor
(new entry; the EVM form stops being a transferable token), Read source (Chain reads EVM too), Share (the
chain-first publish step with a wallet connected).
