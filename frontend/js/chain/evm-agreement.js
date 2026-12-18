// evm-agreement.js — the browser wallet side of the EVM Agreement contract
// (blockchain/contracts/Agreement.sol; docs/blockchain-flows.md, "EVM port"), with the surface of
// solana/agreement-bridge.js so the agreement panel drives either chain the same way
// (AgreementChains.bridgeOf picks the bridge by the sponsor's address). An agreement proposed with an
// EVM wallet is created by that sponsor at keyOf(sponsor, cid) = keccak256(abi.encode(sponsor, cid)) on
// one chain; the sponsor funds its escrow (wei) and may cancel it until its decision is satisfied;
// anyone contributes USDC to a crowdfunding record (approve and contribute in one wallet approval where
// the wallet batches calls, EIP-5792) and takes it back after a cancel or expiry; a
// lens member confirms with its own EAS AgreementDecision-v1 attestation, which the contract (the
// schema's resolver) records and, when it completes the lens, executes in the same transaction; anyone
// executes a satisfied and funded agreement or expires one past its deadline. Before the create, every
// input parcel without an anchor on that chain is anchored in the ParcelAnchor registry
// (blockchain/contracts/ParcelAnchor.sol), in the same wallet approval where the wallet batches calls;
// anchor() anchors any parcels there (an agent's ugt_anchor_parcels); the minted-anchors layer reads
// the registry through mintedParcelIds. Every send is simulated
// first (staticCall) so a refusal names the contract's error, then reports the status states of the
// Solana bridge (preparing → awaiting_signature → submitted → confirmed). window.EvmAgreementBridge;
// the pure helpers are exported for node (backend/test/evm-agreement.test.js).
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root && typeof root.document !== 'undefined') {
        const { browser, ...pure } = api;
        root.EvmAgreementBridge = Object.freeze({ ...pure, ...browser(root) });
    }
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
    'use strict';

    const lensCore = () => root.LensCore || (typeof require === 'function' ? require('../lens-core.js') : null);
    const solanaBridge = () => root.AgreementBridge || (typeof require === 'function' ? require('../solana/agreement-bridge.js') : null);
    const idOf = value => (value === undefined || value === null ? '' : String(value).trim());
    const isEvmAddress = value => lensCore().isEvmAddress(value);
    const sameKey = (a, b) => lensCore().sameKey(a, b);

    // The chains the Agreement contract is deployed on (frontend/contracts/addresses.json): the RPC a
    // page reads with when rpc-config.js names none, and the explorer a transaction links to. Base
    // Sepolia only until the legal review clears Base mainnet (blockchain-flows.md, decision 1).
    const CHAINS = Object.freeze({
        '31337': Object.freeze({ name: 'Local chain', rpc: 'http://127.0.0.1:8545', explorer: null }),
        '84532': Object.freeze({ name: 'Base Sepolia', rpc: 'https://sepolia.base.org', explorer: 'https://sepolia.basescan.org' })
    });
    const DEFAULT_CHAIN_ID = '84532';
    const DEFAULT_DEADLINE_SECONDS = 90 * 24 * 3600;
    const MAX_LENS = 8;
    const STATUS_NAMES = Object.freeze(['Active', 'Executed', 'Cancelled', 'Expired']);
    const DECISION_NAMES = Object.freeze(['Pending', 'Satisfied']);
    const constants = Object.freeze({ STATUS_ACTIVE: 0, STATUS_EXECUTED: 1, STATUS_CANCELLED: 2, STATUS_EXPIRED: 3, DECISION_PENDING: 0, DECISION_SATISFIED: 1 });
    const native = Object.freeze({ symbol: 'ETH', decimals: 18 });
    const GWEI = 1000000000n;
    const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
    const ZERO_HASH = `0x${'0'.repeat(64)}`;
    const KEY = /^0x[0-9a-fA-F]{64}$/;

    // Agreement.sol's Record, field for field, and the calls and errors the browser uses.
    const RECORD_TUPLE = '(address sponsor, address payout, uint64 deadline, uint64 createdAt, uint256 requiredWei, uint256 escrowWei, '
        + 'uint8 status, uint8 decision, bool openGround, uint8 lensThreshold, uint8 lensConfirmed, uint64 decisionAttestedAt, '
        + 'uint64 decisionObservedAt, bytes32 decisionAttestation, uint64 executedAt, address fundingToken, uint256 requiredFunding, '
        + 'uint256 contributed, bool fundingMet, uint64 fundingMetAt, bytes32 planCidHash, string cid, address[] lenses)';
    const AGREEMENT_ABI = Object.freeze([
        'function create(string cid, string planCid, address[] lenses, uint8 lensThreshold, uint64 deadline, bool openGround, uint256 requiredWei, address payout, address fundingToken, uint256 requiredFunding) payable returns (bytes32)',
        'function fund(bytes32 key) payable',
        'function contribute(bytes32 key, uint256 amount)',
        'function execute(bytes32 key)',
        'function cancel(bytes32 key)',
        'function expire(bytes32 key)',
        'function refundContribution(bytes32 key)',
        'function exists(bytes32 key) view returns (bool)',
        `function get(bytes32 key) view returns (${RECORD_TUPLE})`,
        'function keyOf(address sponsor, string cid) pure returns (bytes32)',
        'function decisionSchema() view returns (bytes32)',
        'function contributionOf(bytes32 key, address contributor) view returns (uint256)',
        'function contributorCount(bytes32 key) view returns (uint256)',
        'error InvalidCid()', 'error InvalidLens()', 'error NoLens()', 'error InvalidFundingTarget()', 'error InvalidPayout()',
        'error InvalidDeadline()', 'error AgreementExists()', 'error NoSuchAgreement()', 'error NotSponsor()', 'error NotActive()',
        'error DeadlinePassed()', 'error DeadlineNotPassed()', 'error ZeroAmount()', 'error NoFundingTarget()', 'error DecisionRecorded()',
        'error DecisionPending()', 'error LensAlreadyConfirmed()', 'error MemberAlreadyConfirmed(address member)', 'error WrongLens(address attester)',
        'error WrongSchema(bytes32 schema)', 'error WrongSponsor(address sponsor)', 'error InvalidDecision(string decision)',
        'error ObservedInFuture(uint64 sourceObservedAt)', 'error EscrowShort(uint256 escrowWei, uint256 requiredWei)',
        'error NothingToRefund()', 'error PayoutFailed()', 'error IndexOutOfRange(uint256 index)'
    ]);
    // The EAS call a lens member confirms with, and the EAS errors a refused attestation names.
    const EAS_ABI = Object.freeze([
        'function attest((bytes32 schema, (address recipient, uint64 expirationTime, bool revocable, bytes32 refUID, bytes data, uint256 value) data) request) payable returns (bytes32)',
        'error AccessDenied()', 'error InvalidAttestation()', 'error InvalidExpirationTime()', 'error InvalidSchema()', 'error Irrevocable()',
        'error NotPayable()', 'error InsufficientValue()'
    ]);
    // AgreementDecision-v1 as Agreement.DECISION_SCHEMA declares it.
    const DECISION_TYPES = Object.freeze(['string', 'address', 'string', 'string', 'uint64']);

    const failure = (message, code, extra = {}) => Object.assign(new Error(message), { code }, extra);

    // The funding token's calls a contribution needs (Circle's USDC on Base Sepolia, TestUSDC locally).
    const ERC20_ABI = Object.freeze([
        'function allowance(address owner, address spender) view returns (uint256)',
        'function approve(address spender, uint256 amount) returns (bool)',
        'function balanceOf(address owner) view returns (uint256)'
    ]);
    // One refundContribution call returns a wallet's whole contribution.
    const MAX_REFUNDS_PER_TX = 1;

    // The ParcelAnchor registry's calls: ownerless anchors keyed keccak256(parcelId), created once by
    // anyone; anchorBatch skips what exists, so a resumed batch never fails on its own earlier work.
    const PARCEL_ANCHOR_ABI = Object.freeze([
        'function anchorBatch(string[] parcelIds, string[] metadataURIs) returns (uint256 created)',
        'function missing(string[] parcelIds) view returns (bool[] flags)',
        'function count() view returns (uint256)',
        'function anchors(uint256 offset, uint256 limit) view returns ((string parcelId, string metadataURI, uint64 anchoredAt, address anchoredBy)[])',
        'function countBy(address creator) view returns (uint256)',
        'function anchoredBy(address creator, uint256 offset, uint256 limit) view returns ((string parcelId, string metadataURI, uint64 anchoredAt, address anchoredBy)[])',
        'error ParcelAlreadyAnchored(string parcelId)', 'error EmptyParcelId()', 'error LengthMismatch()', 'error IndexOutOfRange(uint256 index)'
    ]);
    // Anchors per anchorBatch transaction (each costs roughly 100k gas), and ids per registry read.
    const ANCHORS_PER_TX = 25;
    const ANCHOR_READ_PAGE = 200;
    // How often a submitted call batch's status is asked of the wallet.
    const BATCH_POLL_MS = 1000;

    // Agreement markets (blockchain/contracts/README-agreement-markets.md): AgreementMarkets opens one
    // Gnosis LMSR maker per agreement key, funded and collateralised in the chain's USDC; outcome slot 0
    // is NO and slot 1 YES (index sets 1 and 2); AgreementOutcomeReporter reports Executed as YES,
    // Cancelled or Expired as NO.
    const MARKETS_ABI = Object.freeze([
        'function marketOf(bytes32 key) view returns (address)',
        'function liquidityOf(bytes32 key) view returns (uint256)',
        'function reclaimed(bytes32 key) view returns (bool)',
        'function conditionIdOf(bytes32 key) view returns (bytes32)',
        'function fundingFor(uint256 b) pure returns (uint256)',
        'function open(bytes32 key, uint256 b) returns (address market)',
        'function reclaim(bytes32 key) returns (uint256 amount)',
        'error NotSponsor()', 'error NotActive()', 'error DeadlinePassed()', 'error MarketExists()', 'error NoMarket()',
        'error AlreadyReclaimed()', 'error InvalidLiquidity()'
    ]);
    const CONDITIONAL_TOKENS_ABI = Object.freeze([
        'function getCollectionId(bytes32 parentCollectionId, bytes32 conditionId, uint256 indexSet) view returns (bytes32)',
        'function getPositionId(address collateralToken, bytes32 collectionId) pure returns (uint256)',
        'function balanceOf(address owner, uint256 id) view returns (uint256)',
        'function payoutDenominator(bytes32 conditionId) view returns (uint256)',
        'function payoutNumerators(bytes32 conditionId, uint256 index) view returns (uint256)',
        'function isApprovedForAll(address owner, address operator) view returns (bool)',
        'function setApprovalForAll(address operator, bool approved)',
        'function redeemPositions(address collateralToken, bytes32 parentCollectionId, bytes32 conditionId, uint256[] indexSets)'
    ]);
    const LMSR_MAKER_ABI = Object.freeze([
        'function calcNetCost(int256[] outcomeTokenAmounts) view returns (int256)',
        'function trade(int256[] outcomeTokenAmounts, int256 collateralLimit) returns (int256)'
    ]);
    const REPORTER_ABI = Object.freeze(['function report(bytes32 key)']);
    const MARKET_CONTRACTS = Object.freeze(['AgreementMarkets', 'ConditionalTokens', 'AgreementOutcomeReporter', 'USDC']);

    // The maker's trade vector [NO, YES] for `shares` (USDC base units of outcome tokens) of `side`
    // ('yes' | 'no'): positive buys, negative sells.
    function tradeAmounts(side, shares, action) {
        const amount = BigInt(shares);
        if (side !== 'yes' && side !== 'no') throw failure('Choose YES or NO.', 'invalid-side');
        if (action !== 'buy' && action !== 'sell') throw failure('Choose buy or sell.', 'invalid-action');
        if (amount <= 0n) throw failure('Trade a positive number of shares.', 'invalid-shares');
        const signed = action === 'buy' ? amount : -amount;
        return side === 'yes' ? [0n, signed] : [signed, 0n];
    }

    // frontend/js/bets/lmsr.js's (qYes, qNo) from the maker's NO and YES outcome-token balances. An LMSR
    // price or cost depends only on qYes − qNo, and a trade moves the maker's balances so that
    // makerNo − makerYes follows it: a buy of x YES for c splits c into c of each side and hands out x
    // YES, a sale of x YES takes x YES back and merges what it pays out.
    function marketQuantities(makerNo, makerYes) {
        const difference = BigInt(makerNo) - BigInt(makerYes);
        return difference >= 0n ? { qYes: difference, qNo: 0n } : { qYes: 0n, qNo: -difference };
    }

    /**
     * The anchor transactions an agreement's input parcels need: `targets` from ParcelAnchor.anchorTargets
     * ([{ anchorId, metadataUri }]), `missingFlags` the registry's missing() answer for them in order.
     * → { batches: [{ parcelIds, metadataUris }] of at most `perTx`, alreadyAnchored: [parcelId] }
     */
    function anchorBatches(targets, missingFlags, perTx = ANCHORS_PER_TX) {
        if (!Array.isArray(missingFlags) || missingFlags.length !== targets.length) throw new Error('anchorBatches: one missing flag per target');
        const missing = targets.filter((target, index) => missingFlags[index] === true);
        const alreadyAnchored = targets.filter((target, index) => missingFlags[index] !== true).map(target => target.anchorId);
        const batches = [];
        for (let start = 0; start < missing.length; start += perTx) {
            const chunk = missing.slice(start, start + perTx);
            batches.push({ parcelIds: chunk.map(target => target.anchorId), metadataUris: chunk.map(target => target.metadataUri) });
        }
        return { batches, alreadyAnchored };
    }

    // A wallet that cannot send an atomic batch (EIP-5792 wallet_sendCalls): unknown method (4200,
    // -32601), an unsupported capability or chain (5700, 5710), or no atomic execution (5760). Such a
    // contribution is sent as two transactions instead. A rejection (4001) is not one of these.
    const BATCH_UNSUPPORTED = new Set([4200, -32601, 5700, 5710, 5760]);
    function batchUnsupported(error) {
        const code = Number(error?.code ?? error?.error?.code);
        return BATCH_UNSUPPORTED.has(code) || /wallet_sendCalls.*(not supported|does not exist|not found)|method not (found|supported)/i.test(String(error?.message || ''));
    }

    // wallet_getCallsStatus across EIP-5792's versions: 'pending', 'confirmed' or 'failed', with the
    // receipts' transaction hashes.
    function callsStatus(answer) {
        const code = answer?.status;
        const hashes = (Array.isArray(answer?.receipts) ? answer.receipts : []).map(receipt => receipt?.transactionHash).filter(Boolean);
        if (code === 200 || code === 'CONFIRMED') {
            const reverted = (answer.receipts || []).some(receipt => receipt && (receipt.status === '0x0' || receipt.status === 0 || receipt.status === 'reverted'));
            return { state: reverted ? 'failed' : 'confirmed', hashes };
        }
        if ((typeof code === 'number' && code >= 400) || code === 'FAILED') return { state: 'failed', hashes };
        return { state: 'pending', hashes };
    }

    // ---- pure ------------------------------------------------------------------------------------

    /** A chain id as addresses.json spells it (decimal string), from hex, a number or a bigint; null otherwise. */
    function normalizeChainId(value) {
        if (value === null || value === undefined || value === '') return null;
        if (typeof value === 'bigint') return value.toString();
        if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? String(value) : null;
        const text = String(value).trim();
        if (/^0x[0-9a-f]+$/i.test(text)) return BigInt(text).toString();
        return /^[1-9]\d*$/.test(text) ? text : null;
    }

    const chainName = chainId => (CHAINS[normalizeChainId(chainId)] || {}).name || `EVM chain ${normalizeChainId(chainId)}`;

    // An ETH amount (a number as CbFormat.parseDecimal reads it) as wei, or null when it is not a
    // positive amount with at most 9 decimals within the safe integer range (as SOL on Solana).
    function fromNative(eth, { allowZero = false } = {}) {
        if (typeof eth !== 'number' || !Number.isFinite(eth) || eth < 0 || (!allowZero && eth === 0)) return null;
        const gwei = Math.round(eth * 1e9);
        if (!Number.isSafeInteger(gwei) || Math.abs(gwei - eth * 1e9) > 1e-3) return null;
        return BigInt(gwei) * GWEI;
    }

    // Wei as an ETH number, for display only (CbFormat formats it).
    const toNative = wei => Number(typeof wei === 'bigint' ? wei : BigInt(wei || 0)) / 1e18;

    // The escrow held and the escrow execution needs, in wei.
    const amountsOf = value => ({ escrow: value ? value.escrowWei : 0n, required: value ? value.requiredWei : 0n });

    // The chain record a minted agreement names ({ chain: 'evm', chainId, contract, account (the
    // Agreement key), signature }, the index's `onchain` or the mint's own pointer), as { chainId,
    // contract, account, tx }, or null.
    function onchainRef(agreement) {
        const onchain = agreement && agreement.onchain;
        if (!onchain || onchain.chain !== 'evm') return null;
        const chainId = normalizeChainId(onchain.chainId);
        const key = idOf(onchain.account);
        if (!chainId || !isEvmAddress(onchain.contract) || !KEY.test(key)) return null;
        return { chainId, contract: idOf(onchain.contract), account: key.toLowerCase(), tx: idOf(onchain.signature) || null };
    }

    // The explorer page of the minting transaction, else of the contract; null on a chain without one.
    function explorerUrl(ref) {
        const explorer = ref ? (CHAINS[normalizeChainId(ref.chainId)] || {}).explorer : null;
        if (!explorer) return null;
        return ref.tx ? `${explorer}/tx/${ref.tx}` : `${explorer}/address/${ref.contract}`;
    }

    const networkName = ref => chainName(ref && ref.chainId);

    // The chain record a mint (or a ref) is mirrored into the index as (AgreementSync.recordOnchain).
    const pointerOf = (ref, signature = null) => ({ chain: 'evm', chainId: normalizeChainId(ref.chainId), contract: ref.contract, account: ref.account, signature: signature || null });

    // The lens a mint names (AgreementBridge.mintLenses, with EVM addresses).
    const mintLenses = (agreement, configured = []) => solanaBridge().mintLenses(agreement, configured, isEvmAddress);

    // A decoded Record (ethers Result or plain object) as the panel's value, with the names and units
    // of the Solana bridge's where they mean the same: authority (the sponsor), times in unix seconds,
    // status and decision as names; amounts in wei (escrowWei, requiredWei) and token base units.
    function decodeRecord(record, key) {
        const field = (name, index) => (record[name] !== undefined ? record[name] : record[index]);
        const lenses = Array.from(field('lenses', 22) || []).map(String);
        const bits = Number(field('lensConfirmed', 10));
        const statusCode = Number(field('status', 6));
        const decisionCode = Number(field('decision', 7));
        const fundingToken = String(field('fundingToken', 15));
        const requiredFunding = BigInt(field('requiredFunding', 16));
        const attestation = String(field('decisionAttestation', 13));
        return {
            address: idOf(key).toLowerCase(),
            key: idOf(key).toLowerCase(),
            cid: String(field('cid', 21)),
            planCidHash: String(field('planCidHash', 20)).replace(/^0x/, '').toLowerCase(),
            authority: String(field('sponsor', 0)),
            sponsor: String(field('sponsor', 0)),
            lens: lenses[0] || null,
            lenses,
            lensThreshold: Number(field('lensThreshold', 9)),
            lensConfirmed: lenses.filter((_, index) => bits & (1 << index)),
            fundingToken: requiredFunding > 0n ? fundingToken : null,
            requiredFunding,
            contributed: BigInt(field('contributed', 17)),
            fundingMet: Boolean(field('fundingMet', 18)),
            fundingMetAt: Number(field('fundingMetAt', 19)),
            payout: String(field('payout', 1)),
            deadline: Number(field('deadline', 2)),
            createdAt: Number(field('createdAt', 3)),
            requiredWei: BigInt(field('requiredWei', 4)),
            escrowWei: BigInt(field('escrowWei', 5)),
            statusCode,
            status: STATUS_NAMES[statusCode] || `Unknown(${statusCode})`,
            openGround: Boolean(field('openGround', 8)),
            decisionCode,
            decision: DECISION_NAMES[decisionCode] || `Unknown(${decisionCode})`,
            decisionAttestedAt: Number(field('decisionAttestedAt', 11)),
            decisionObservedAt: Number(field('decisionObservedAt', 12)),
            decisionAttestation: decisionCode === constants.DECISION_PENDING || attestation === ZERO_HASH ? null : attestation,
            executedAt: Number(field('executedAt', 14))
        };
    }

    // The contract refuses every write at or after the deadline (Agreement._active: deadline <= now).
    const deadlinePassed = (value, nowSeconds) => !!value && nowSeconds >= value.deadline;

    // What the contract would accept now, for the record read back and the connected wallet (an EVM
    // address or null), with the keys of the Solana bridge's chainActions. A lens member's decision is
    // recorded by the attestation it makes (confirmAsMember), so there is no separate record step
    // (attest), and the contribution that reaches the target confirms it (no confirmFunding).
    function chainActions(value, { wallet = null, nowSeconds = Math.floor(Date.now() / 1000) } = {}) {
        const active = !!value && value.statusCode === constants.STATUS_ACTIVE;
        const pending = !!value && value.decisionCode === constants.DECISION_PENDING;
        const passed = deadlinePassed(value, nowSeconds);
        const authority = !!wallet && !!value && sameKey(value.authority, wallet);
        const funded = !!value && value.escrowWei >= value.requiredWei;
        const lensMet = !!value && value.lensConfirmed.length >= value.lensThreshold;
        const target = !!value && value.requiredFunding > 0n;
        const member = !!wallet && !!value && value.lenses.some(key => sameKey(key, wallet));
        const confirmed = member && value.lensConfirmed.some(key => sameKey(key, wallet));
        return {
            fund: active && authority && !passed,
            attest: false,
            confirmAsMember: active && member && !confirmed && pending && !lensMet && !passed,
            member,
            confirmFunding: false,
            execute: active && !!wallet && value.decisionCode === constants.DECISION_SATISFIED && funded && !passed,
            cancel: active && authority && value.decisionCode !== constants.DECISION_SATISFIED,
            expire: active && !!wallet && passed,
            authority,
            funded,
            lensMet,
            fundingMet: !!value && (!target || value.fundingMet),
            credited: target ? value.contributed : null,
            deadlinePassed: passed
        };
    }

    // The lens set the contract accepts (Agreement._checkLens): 0–8 distinct nonzero members, a
    // threshold of 1..count, none only with a funding target. A refusal names the reason.
    function lensProblem(lenses, threshold, requiredFunding) {
        if (!Array.isArray(lenses) || lenses.length > MAX_LENS) return `at most ${MAX_LENS} lens members`;
        if (lenses.some(key => !isEvmAddress(key) || /^0x0{40}$/i.test(key))) return 'every lens member must be an EVM address';
        if (new Set(lenses.map(key => key.toLowerCase())).size !== lenses.length) return 'a lens member is named twice';
        if (!lenses.length) return requiredFunding > 0n && threshold === 0 ? null : 'no lens member, and no funding target to decide instead';
        if (!Number.isInteger(threshold) || threshold < 1 || threshold > lenses.length) return `the threshold must be 1 to ${lenses.length}`;
        return null;
    }

    // The deadline a mint uses, in unix seconds: the agreement's own (ISO), else now + 90 days.
    function deadlineSeconds(deadline, nowSeconds) {
        if (!deadline) return nowSeconds + DEFAULT_DEADLINE_SECONDS;
        const ms = Date.parse(deadline);
        return Number.isFinite(ms) ? Math.floor(ms / 1000) : NaN;
    }

    // The ABI-encoded AgreementDecision-v1 payload of `fields` ({ agreementCid, sponsor, decision,
    // evidenceRef, sourceObservedAt }).
    function decisionData(ethers, fields) {
        return ethers.AbiCoder.defaultAbiCoder().encode(DECISION_TYPES,
            [fields.agreementCid, fields.sponsor, fields.decision, fields.evidenceRef, BigInt(fields.sourceObservedAt)]);
    }

    // The contract's or EAS's custom error a reverted call carries, as { name, args }, or null.
    function revertOf(ethers, error) {
        const data = [error?.data, error?.error?.data, error?.info?.error?.data, error?.revert?.data]
            .find(value => typeof value === 'string' && /^0x[0-9a-fA-F]{8}/.test(value));
        if (!data) return error?.revert?.name ? { name: error.revert.name, args: Array.from(error.revert.args || []) } : null;
        for (const abi of [AGREEMENT_ABI, EAS_ABI, PARCEL_ANCHOR_ABI]) {
            try {
                const parsed = new ethers.Interface(abi).parseError(data);
                if (parsed) return { name: parsed.name, args: Array.from(parsed.args) };
            } catch (_) { /* not this ABI's */ }
        }
        return null;
    }

    // ---- browser ---------------------------------------------------------------------------------

    function browser(win) {
        const log = (message, extra) => {
            const line = `[${new Date().toISOString()}] [EvmAgreementBridge] ${message}`;
            if (extra === undefined) console.info(line); else console.info(line, extra);
        };
        function t(key, fallback, params = {}) {
            if (typeof win.getProposalI18nHelper === 'function') return win.getProposalI18nHelper()(key, fallback, params);
            return String(fallback).replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name) => (name in params ? params[name] : match));
        }
        const short = key => lensCore().shortKey(key);
        const emitStatus = (options, state, extra = {}) => { if (options && typeof options.onStatus === 'function') options.onStatus({ state, ...extra }); };

        async function ethersLib() {
            await win.ensureWalletVendors?.('evm');
            if (!win.ethers?.BrowserProvider) throw failure(t('agreement.chain.errors.ethersUnavailable', 'The Ethereum library could not be loaded.'), 'ethers-unavailable');
            return win.ethers;
        }

        let addressBook = null;
        async function addressesOf(chainId) {
            if (!addressBook) {
                addressBook = win.fetch('/contracts/addresses.json', { cache: 'no-store' })
                    .then(response => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
                    .catch(error => { addressBook = null; throw error; });
            }
            return (await addressBook)[normalizeChainId(chainId)] || {};
        }
        async function contractsOf(chainId) {
            const entry = await addressesOf(chainId);
            if (!isEvmAddress(entry.Agreement) || !isEvmAddress(entry.EAS) || !KEY.test(idOf(entry.AgreementDecisionSchema))) {
                throw failure(t('agreement.chain.errors.noEvmContract', 'The agreement contract is not deployed on {{chain}}.', { chain: chainName(chainId) }), 'no-contract');
            }
            return entry;
        }

        const readers = new Map();
        function readProvider(ethers, chainId) {
            const id = normalizeChainId(chainId);
            if (!readers.has(id)) {
                const configured = win.EVM_RPC_URLS && typeof win.EVM_RPC_URLS[id] === 'string' ? win.EVM_RPC_URLS[id].trim() : '';
                const url = configured || (CHAINS[id] || {}).rpc;
                if (!url) throw failure(t('agreement.chain.errors.noRpc', 'No RPC is configured for {{chain}}.', { chain: chainName(id) }), 'no-rpc');
                // No request cache: a balance or record read right after a transaction must see it.
                readers.set(id, new ethers.JsonRpcProvider(url, Number(id), { staticNetwork: true, cacheTimeout: -1 }));
            }
            return readers.get(id);
        }

        // The connected EVM wallet's address, or null.
        function connectedWallet() {
            const state = win.walletManager?.getState?.();
            const account = state && state.status === 'connected' && Array.isArray(state.accounts) ? state.accounts[0] : null;
            if (!isEvmAddress(account)) return null;
            return typeof win.ethers?.getAddress === 'function' ? win.ethers.getAddress(account) : account;
        }

        // The chain a mint goes to: the wallet's when the contract is there, else Base Sepolia.
        async function mintChainId() {
            const current = normalizeChainId(win.walletManager?.getState?.()?.chainId);
            if (current) {
                try { await contractsOf(current); return current; } catch (_) { /* not deployed there */ }
            }
            return DEFAULT_CHAIN_ID;
        }

        // A signer for the connected wallet on `chainId`, switching the wallet to it first.
        async function signerOn(ethers, chainId) {
            const wallet = connectedWallet();
            const provider = win.walletManager?.getProvider?.();
            if (!wallet || !provider) throw failure(t('agreement.chain.errors.evmWalletRequired', 'Connect an Ethereum wallet first.'), 'wallet-required');
            if (normalizeChainId(win.walletManager.getState().chainId) !== normalizeChainId(chainId)) {
                log(`switching the wallet to ${chainName(chainId)}`);
                await win.walletManager.switchChain(Number(chainId));
                if (normalizeChainId(win.walletManager.getState().chainId) !== normalizeChainId(chainId)) {
                    throw failure(t('agreement.chain.errors.wrongChain', 'Switch the wallet to {{chain}}.', { chain: chainName(chainId) }), 'wrong-chain');
                }
            }
            return { wallet, signer: await new ethers.BrowserProvider(provider, Number(chainId)).getSigner(wallet) };
        }

        // A refusal of `method` names the contract's error before anything is signed.
        async function simulate(ethers, contract, method, args, overrides = {}) {
            try {
                await contract[method].staticCall(...args, overrides);
            } catch (error) {
                const revert = revertOf(ethers, error);
                const reason = revert ? `${revert.name}${revert.args.length ? `(${revert.args.map(String).join(', ')})` : ''}` : (error?.shortMessage || error?.message || String(error));
                log(`${method} would be refused: ${reason}`);
                throw failure(t('agreement.chain.errors.simulationFailed', 'The transaction would fail: {{reason}}', { reason }), 'simulation-failed', { cause: error, revert });
            }
        }

        // Simulate, sign, send, confirm. A simulation failure names the contract's error.
        async function send(ethers, contract, method, args, options = {}) {
            const overrides = options.value ? { value: options.value } : {};
            emitStatus(options, 'preparing');
            await simulate(ethers, contract, method, args, overrides);
            emitStatus(options, 'awaiting_signature');
            let tx;
            try {
                tx = await contract[method](...args, overrides);
            } catch (error) {
                if (error?.code === 'ACTION_REJECTED') throw failure(t('agreement.chain.errors.rejected', 'The wallet declined the transaction.'), 'rejected', { cancelled: true, cause: error });
                throw error;
            }
            emitStatus(options, 'submitted', { signature: tx.hash });
            const receipt = await tx.wait();
            if (!receipt || receipt.status !== 1) throw failure(t('agreement.chain.errors.reverted', 'The transaction failed on chain.'), 'reverted', { signature: tx.hash });
            emitStatus(options, 'confirmed', { signature: tx.hash });
            return { signature: tx.hash, receipt };
        }

        // The ParcelAnchor registry `chainId` lists in the address book, or null.
        async function anchorRegistryOf(chainId) {
            const registry = (await addressesOf(chainId)).ParcelAnchor;
            return isEvmAddress(registry) ? registry : null;
        }

        // Whether each of `parcelIds` has an anchor on `chainId` (the parcel panel's anchor status), or
        // null when the chain lists no registry.
        async function anchoredOn(chainId, parcelIds) {
            const registry = await anchorRegistryOf(chainId);
            if (!registry) return null;
            return (await missingFlags(await ethersLib(), chainId, registry, parcelIds)).map(flag => !flag);
        }

        /**
         * The parcel ids `creator` anchored on `chainId`, in creation order (an agent profile's linked
         * parcels: listed as anchored with the wallet, never as owned), or null when the chain lists no
         * registry.
         */
        async function parcelsAnchoredBy(chainId, creator) {
            const address = await anchorRegistryOf(chainId);
            if (!address) return null;
            const ethers = await ethersLib();
            const registry = new ethers.Contract(address, PARCEL_ANCHOR_ABI, readProvider(ethers, chainId));
            const total = Number(await registry.countBy(creator));
            const ids = [];
            for (let offset = 0; offset < total; offset += ANCHOR_READ_PAGE) {
                ids.push(...(await registry.anchoredBy(creator, offset, ANCHOR_READ_PAGE)).map(entry => entry.parcelId));
            }
            return ids;
        }

        // missing() for `parcelIds` on the registry at `address`, read in pages.
        async function missingFlags(ethers, chainId, address, parcelIds) {
            const registry = new ethers.Contract(address, PARCEL_ANCHOR_ABI, readProvider(ethers, chainId));
            const flags = [];
            for (let start = 0; start < parcelIds.length; start += ANCHOR_READ_PAGE) {
                flags.push(...Array.from(await registry.missing(parcelIds.slice(start, start + ANCHOR_READ_PAGE))));
            }
            return flags;
        }

        // The agreement's input parcels that have no anchor on `chainId` yet, as anchorBatch calls on
        // the chain's registry (docs/blockchain-flows.md Flow 3), the parcel's page as each URI. `report`
        // lists the parcels anchored now (filled as the calls confirm), before, and the ids that cannot
        // be anchored (reported, not fatal: the same ids as on Solana).
        async function inputAnchors(ethers, chainId, agreement) {
            const parcelIds = (agreement.inputs?.parcels || []).map(parcel => parcel.parcelId);
            const report = { anchored: [], alreadyAnchored: [], skipped: [] };
            if (!parcelIds.length) return { registry: null, batches: [], report };
            const { parcels: targets, skipped } = win.ParcelAnchor.anchorTargets(parcelIds);
            report.skipped = skipped;
            if (skipped.length) log(`input parcels that cannot be anchored: ${skipped.map(row => row.parcelId).join(', ')}`);
            if (!targets.length) return { registry: null, batches: [], report };
            const registry = await anchorRegistryOf(chainId);
            if (!registry) throw failure(t('agreement.chain.errors.noAnchorRegistry', 'There is no parcel anchor registry on {{chain}}, so parcel anchors cannot be minted there.', { chain: chainName(chainId) }), 'no-anchor-registry');
            const { batches, alreadyAnchored } = anchorBatches(targets, await missingFlags(ethers, chainId, registry, targets.map(target => target.anchorId)));
            report.alreadyAnchored = alreadyAnchored;
            return { registry, batches, report };
        }

        /**
         * The parcel ids anchored on `chainId`, in creation order, or null when the chain lists no
         * ParcelAnchor registry. onTotal(count) once the count is read, onProgress(done, total) per page.
         */
        async function mintedParcelIds(chainId, { onTotal = () => {}, onProgress = () => {} } = {}) {
            const address = await anchorRegistryOf(chainId);
            if (!address) return null;
            const ethers = await ethersLib();
            const registry = new ethers.Contract(address, PARCEL_ANCHOR_ABI, readProvider(ethers, chainId));
            const total = Number(await registry.count());
            onTotal(total);
            const ids = [];
            for (let offset = 0; offset < total; offset += ANCHOR_READ_PAGE) {
                ids.push(...(await registry.anchors(offset, ANCHOR_READ_PAGE)).map(anchor => anchor.parcelId));
                onProgress(ids.length, total);
            }
            return ids;
        }

        // The proposed agreement's CID, sponsor and plan CID, or a refusal in words.
        function publishedOf(agreement) {
            const published = agreement && agreement.published;
            const planCid = (published && published.content ? idOf(published.content.planCid) : '') || null;
            if (!published || !idOf(published.cid)) throw failure(t('agreement.chain.errors.notProposed', 'Propose the agreement before minting it.'), 'not-proposed');
            if (agreement.rule?.electorate === 'investors' && (win.AgreementRecord.publishedCid(agreement) !== published.cid || !sameKey(agreement.sponsor, published.sponsor))) {
                throw failure(t('agreement.funding.mismatch', 'The funding terms differ from the published agreement.'), 'funding-mismatch');
            }
            return { cid: published.cid, sponsor: idOf(published.sponsor) || null, planCid };
        }

        function mintedRef(agreement) {
            const ref = onchainRef(agreement);
            if (!ref) throw failure(t('agreement.chain.errors.notMinted', 'This agreement is not minted.'), 'not-minted');
            return ref;
        }

        // The record at `ref` checked to store this CID for this sponsor, or null when there is none.
        async function readAt(ethers, ref, { cid, sponsor }) {
            const contract = new ethers.Contract(ref.contract, AGREEMENT_ABI, readProvider(ethers, ref.chainId));
            if (!(await contract.exists(ref.account))) return null;
            const value = decodeRecord(await contract.get(ref.account), ref.account);
            if (value.cid !== cid || (sponsor && !sameKey(value.authority, sponsor))) {
                throw failure(t('agreement.chain.errors.recordMismatch', 'The chain record at {{key}} is another agreement’s.', { key: short(ref.account) }), 'record-mismatch');
            }
            return value;
        }

        /** The agreement as the chain holds it (decodeRecord), or null when the key has no record. */
        async function read(agreement) {
            const ethers = await ethersLib();
            return readAt(ethers, mintedRef(agreement), publishedOf(agreement));
        }

        // The record, refusing when it is gone; the shared start of every action after mint.
        async function current(ethers, agreement) {
            const ref = mintedRef(agreement);
            const value = await readAt(ethers, ref, publishedOf(agreement));
            if (!value) throw failure(t('agreement.chain.errors.evmRecordMissing', 'The agreement is not recorded on {{chain}}.', { chain: chainName(ref.chainId) }), 'account-missing');
            return { ref, value, contracts: await contractsOf(ref.chainId) };
        }

        // A lens member records its decision by attesting it (confirmAsMember): there is no decision
        // issued elsewhere for anyone to record, so there is never one to find.
        async function findAttestation() {
            return null;
        }

        const result = (sent, ref) => ({ signature: sent.signature, account: ref.account, chainId: ref.chainId, contract: ref.contract, explorerUrl: explorerUrl({ ...ref, tx: sent.signature }) });

        /**
         * Mints a proposed agreement: create(cid, planCid, lenses, lensThreshold, deadline, openGround,
         * requiredWei, payout, fundingToken, requiredFunding), signed by the sponsor's wallet on the
         * wallet's chain when the contract is there, else Base Sepolia. Defaults as the Solana bridge's
         * mint; a crowdfunding round mints its record's lens, deadline and USDC target, paying out to its
         * sponsor. A record already at the key is this agreement minted before (signature null). Every
         * input parcel without an anchor on the chain is anchored first (inputAnchors, anchorAndCreate).
         * @returns {Promise<{ signature, account, chainId, contract, explorerUrl, inputAnchors }>}
         */
        async function mint({ agreement, lenses, lensThreshold, deadline, required = 0n, payout, onStatus } = {}) {
            const ethers = await ethersLib();
            const { cid, sponsor, planCid } = publishedOf(agreement);
            if (onchainRef(agreement)) throw failure(t('agreement.chain.errors.alreadyMinted', 'This agreement is already minted.'), 'already-minted');
            if (!planCid) throw failure(t('agreement.chain.errors.notProposed', 'Propose the agreement before minting it.'), 'not-proposed');
            if (!isEvmAddress(sponsor)) throw failure(t('agreement.chain.errors.noSponsor', 'This agreement was proposed without a wallet, so it cannot be minted. Propose it again with this wallet connected.'), 'no-sponsor');
            const chainId = await mintChainId();
            const contracts = await contractsOf(chainId);
            const crowdfunding = agreement.rule?.electorate === 'investors';
            let fundingToken = ZERO_ADDRESS;
            let requiredFunding = 0n;
            if (crowdfunding) {
                if (!isEvmAddress(contracts.USDC)) throw failure(t('agreement.chain.errors.noUsdc', 'No USDC is configured on {{chain}}.', { chain: chainName(chainId) }), 'no-usdc');
                ({ lenses, lensThreshold } = mintLenses(agreement));
                payout = sponsor;
                deadline = agreement.deadline;
                required = 0n;
                fundingToken = contracts.USDC;
                requiredFunding = BigInt(agreement.funding.targetUsdcAtomic);
            } else if (!Array.isArray(lenses)) {
                ({ lenses, lensThreshold } = mintLenses(agreement));
            }
            const threshold = lensThreshold ?? (lenses.length ? 1 : 0);
            if (!lenses.length && !crowdfunding) throw failure(t('agreement.chain.errors.noLens', 'No lens member is named to attest this agreement’s decision.'), 'no-lens');
            const problem = lensProblem(lenses, threshold, requiredFunding);
            if (problem) throw failure(t('agreement.chain.errors.lensInvalid', 'The agreement’s lens cannot be minted: {{reason}}', { reason: problem }), 'lens-invalid');
            if (!isEvmAddress(idOf(payout))) throw failure(t('agreement.chain.errors.payoutInvalid', 'The payout must be an EVM address.'), 'payout-invalid');
            const now = Math.floor(Date.now() / 1000);
            const deadlineAt = deadlineSeconds(deadline ?? agreement.deadline, now);
            if (!(deadlineAt > now)) throw failure(t('agreement.chain.errors.deadlinePassed', 'The agreement’s deadline has passed.'), 'deadline-passed');
            const { wallet, signer } = await signerOn(ethers, chainId);
            if (!sameKey(wallet, sponsor)) throw failure(t('agreement.chain.errors.notSponsor', 'Only the sponsor’s wallet ({{sponsor}}) can mint this agreement.', { sponsor: short(sponsor) }), 'not-sponsor');
            const contract = new ethers.Contract(contracts.Agreement, AGREEMENT_ABI, signer);
            const key = String(await contract.keyOf(sponsor, cid)).toLowerCase();
            const ref = { chainId, contract: contracts.Agreement, account: key, tx: null };
            const existing = await readAt(ethers, ref, { cid, sponsor });
            if (existing) {
                log(`${cid} is already minted at ${key} on ${chainName(chainId)}`);
                return { signature: null, account: key, chainId, contract: contracts.Agreement, explorerUrl: explorerUrl(ref), inputAnchors: { anchored: [], alreadyAnchored: [], skipped: [] } };
            }
            const createArgs = [cid, planCid, lenses, threshold, deadlineAt, !!(agreement.inputs && agreement.inputs.openGroundM2 > 0), BigInt(required), idOf(payout), fundingToken, requiredFunding];
            const anchors = await inputAnchors(ethers, chainId, agreement);
            const signature = await anchorAndCreate(ethers, { chainId, wallet, signer, contract, createArgs, anchors, onStatus });
            // The record itself, not the wallet's word for it.
            if (!(await readAt(ethers, ref, { cid, sponsor }))) throw failure(t('agreement.chain.errors.reverted', 'The transaction failed on chain.'), 'reverted', { signature });
            log(`minted ${cid} at ${key} on ${chainName(chainId)}`, { signature, lenses, lensThreshold: threshold, requiredFunding: String(requiredFunding), deadline: deadlineAt, requiredWei: String(required),
                anchored: anchors.report.anchored.length, alreadyAnchored: anchors.report.alreadyAnchored.length });
            return { signature, account: key, chainId, contract: contracts.Agreement, explorerUrl: explorerUrl({ ...ref, tx: signature }), inputAnchors: anchors.report };
        }

        // The input anchors and the create in one wallet approval where the wallet batches calls
        // (EIP-5792), else each anchor batch and then the create as transactions of their own. The create
        // is simulated first, so its refusal is named before anything is anchored. → the create's hash
        // (the batch's last).
        async function anchorAndCreate(ethers, { chainId, wallet, signer, contract, createArgs, anchors, onStatus }) {
            if (!anchors.batches.length) return (await send(ethers, contract, 'create', createArgs, { onStatus })).signature;
            emitStatus({ onStatus }, 'preparing');
            await simulate(ethers, contract, 'create', createArgs);
            return sendAnchors(ethers, { chainId, wallet, signer, anchors, then: { contract, method: 'create', args: createArgs }, onStatus });
        }

        // The anchor batches, then `then` ({ contract, method, args }, a last call such as the create),
        // in one wallet approval where the wallet batches calls (EIP-5792), else each as a transaction of
        // its own, reporting the anchors' progress. Fills anchors.report.anchored. → the batch's hash, or
        // the last transaction's.
        async function sendAnchors(ethers, { chainId, wallet, signer, anchors, then = null, onStatus }) {
            const { registry, batches, report } = anchors;
            const anchorContract = new ethers.Contract(registry, PARCEL_ANCHOR_ABI, signer);
            const total = batches.reduce((sum, batch) => sum + batch.parcelIds.length, 0);
            const calls = batches.map(batch => ({ to: registry, data: anchorContract.interface.encodeFunctionData('anchorBatch', [batch.parcelIds, batch.metadataUris]), value: '0x0' }));
            if (then) calls.push({ to: then.contract.target, data: then.contract.interface.encodeFunctionData(then.method, then.args), value: '0x0' });
            const batched = await sendBatch(ethers, chainId, wallet, calls, { onStatus });
            if (batched !== null) {
                report.anchored.push(...batches.flatMap(batch => batch.parcelIds.map(parcelId => ({ parcelId, signature: batched }))));
                return batched;
            }
            let signature = null;
            for (const batch of batches) {
                ({ signature } = await send(ethers, anchorContract, 'anchorBatch', [batch.parcelIds, batch.metadataUris], { onStatus }));
                report.anchored.push(...batch.parcelIds.map(parcelId => ({ parcelId, signature })));
                emitStatus({ onStatus }, 'anchoring', { detail: { done: report.anchored.length, total } });
            }
            return then ? (await send(ethers, then.contract, then.method, then.args, { onStatus })).signature : signature;
        }

        // The chain an anchor goes to: the wallet's when it lists a registry, else Base Sepolia.
        async function anchorChainId() {
            const current = normalizeChainId(win.walletManager?.getState?.()?.chainId);
            if (current && await anchorRegistryOf(current)) return current;
            return DEFAULT_CHAIN_ID;
        }

        /**
         * Anchors `parcelIds` (anchor ids, ParcelAnchor.anchorIdOf) in the ParcelAnchor registry of
         * `chainId`, else of the wallet's chain (Base Sepolia when the wallet's chain lists none), as the
         * parcel panel's Mint anchor and an agent's ugt_anchor_parcels do: parcels already anchored and ids that cannot be anchored are reported,
         * the rest go 25 to a transaction, in one wallet approval where the wallet batches calls. The
         * registry is read back before it reports them anchored.
         * → { chainId, registry, anchored: [{ parcelId, signature }], alreadyAnchored, skipped, explorerUrl }
         */
        async function anchor({ parcelIds, chainId: asked = null, onStatus } = {}) {
            const ethers = await ethersLib();
            const chainId = normalizeChainId(asked) || await anchorChainId();
            const anchors = await inputAnchors(ethers, chainId, { inputs: { parcels: (parcelIds || []).map(parcelId => ({ parcelId })) } });
            let signature = null;
            if (anchors.batches.length) {
                const { wallet, signer } = await signerOn(ethers, chainId);
                signature = await sendAnchors(ethers, { chainId, wallet, signer, anchors, onStatus });
                const anchoredIds = anchors.report.anchored.map(row => row.parcelId);
                if ((await missingFlags(ethers, chainId, anchors.registry, anchoredIds)).some(Boolean)) {
                    throw failure(t('agreement.chain.errors.reverted', 'The transaction failed on chain.'), 'reverted', { signature });
                }
                log(`anchored ${anchoredIds.length} parcels on ${chainName(chainId)}`, { signature, alreadyAnchored: anchors.report.alreadyAnchored.length, skipped: anchors.report.skipped.length });
            }
            return { chainId, registry: anchors.registry, ...anchors.report, explorerUrl: signature ? explorerUrl({ chainId, tx: signature }) : null };
        }

        // The sponsor adds `amount` (wei) to the escrow.
        async function fund({ agreement, amount, onStatus } = {}) {
            if (agreement?.rule?.electorate === 'investors') throw failure(t('agreement.funding.usdcOnly', 'Use Contribute to fund this agreement with USDC.'), 'usdc-only');
            const ethers = await ethersLib();
            const { ref, value } = await current(ethers, agreement);
            const { wallet, signer } = await signerOn(ethers, ref.chainId);
            if (!sameKey(value.authority, wallet)) throw failure(t('agreement.chain.errors.notAuthority', 'Only the sponsor’s wallet ({{sponsor}}) can do this.', { sponsor: short(value.authority) }), 'not-authority');
            const sent = await send(ethers, new ethers.Contract(ref.contract, AGREEMENT_ABI, signer), 'fund', [ref.account], { value: BigInt(amount), onStatus });
            log(`funded ${ref.account} with ${String(amount)} wei`, { signature: sent.signature });
            return result(sent, ref);
        }

        /**
         * The connected wallet, one of the agreement's lens members, attests AgreementDecision-v1
         * `satisfied` through EAS: one transaction and one wallet approval, in which the contract records
         * the confirmation and, when it completes the lens (and any funding target is met) and the escrow
         * suffices, executes the agreement. The decision's fields follow the rule the Solana bridge and
         * the lens service apply (AgreementDecisionPlan). Resolves { signature, explorerUrl, executed }.
         */
        async function confirmAsMember({ agreement, onStatus } = {}) {
            const ethers = await ethersLib();
            const { ref, value, contracts } = await current(ethers, agreement);
            const { wallet, signer } = await signerOn(ethers, ref.chainId);
            const { cid, sponsor } = publishedOf(agreement);
            const actions = chainActions(value, { wallet });
            if (!actions.member) throw failure(t('agreement.chain.errors.notMember', 'This wallet is not one of the agreement’s lens members.'), 'not-lens-member');
            if (!actions.confirmAsMember) throw failure(t('agreement.chain.errors.memberCannotConfirm', 'This lens member cannot confirm now: it has confirmed already, the decision is recorded, or the deadline has passed.'), 'member-cannot-confirm');
            // The lens names the member in its own spelling; the decision names it so.
            const member = value.lenses.find(key => sameKey(key, wallet));
            const plan = win.AgreementDecisionPlan;
            const decided = {
                cid, status: value.status.toLowerCase(), deadline: agreement.deadline || null,
                content: { sponsor, rule: agreement.rule },
                onchain: { lenses: value.lenses, decision: value.decisionCode === constants.DECISION_PENDING ? 'pending' : 'satisfied' }
            };
            // The chain's clock: the contract refuses a decision observed after its own time.
            const block = await readProvider(ethers, ref.chainId).getBlock('latest');
            const chainNow = Number(block?.timestamp);
            if (!Number.isSafeInteger(chainNow)) throw failure(t('agreement.chain.errors.chainTime', 'The chain’s time could not be read; try again.'), 'chain-time');
            let fields;
            try {
                if (agreement.rule?.electorate === 'investors') {
                    fields = plan.ownDecision({ agreement: decided, lensKey: member, decidedAtSeconds: chainNow }).fields;
                } else {
                    const subject = { ...win.AgreementRecord.approvalSubject(agreement), agreementCid: cid, lifecycleStatus: value.status, onchain: agreement.onchain || null };
                    const receipts = await win.ProposalApprovalRelay.pull(subject);
                    if (!receipts) throw failure(t('agreement.chain.errors.decisionsUnavailable', 'The signed decisions could not be read; try again.'), 'decisions-unavailable');
                    fields = plan.countedDecision({ agreement: decided, count: plan.countDecisions(subject, receipts), lensKey: member, nowSeconds: chainNow, asAuthority: true }).fields;
                }
            } catch (error) {
                if (error && error.status && error.code) {
                    throw failure(t('agreement.chain.errors.memberRefused', 'You cannot confirm this agreement yet: {{reason}}', { reason: error.message }), 'member-refused', { reason: error.code });
                }
                throw error;
            }
            const request = {
                schema: contracts.AgreementDecisionSchema,
                data: { recipient: value.authority, expirationTime: 0n, revocable: false, refUID: ZERO_HASH, data: decisionData(ethers, { ...fields, sponsor: value.authority }), value: 0n }
            };
            const sent = await send(ethers, new ethers.Contract(contracts.EAS, EAS_ABI, signer), 'attest', [request], { onStatus });
            const after = await readAt(ethers, ref, { cid, sponsor });
            const executed = after?.status === 'Executed';
            log(`lens member ${member} confirmed ${ref.account}${executed ? ' and executed it' : ''}`, { signature: sent.signature });
            return { ...result(sent, ref), executed, released: executed && after.requiredFunding > 0n };
        }

        // Pays the escrow to the payout fixed at mint (and contributions to the sponsor). Permissionless.
        async function execute({ agreement, onStatus } = {}) {
            const ethers = await ethersLib();
            const { ref, value } = await current(ethers, agreement);
            const { signer } = await signerOn(ethers, ref.chainId);
            const sent = await send(ethers, new ethers.Contract(ref.contract, AGREEMENT_ABI, signer), 'execute', [ref.account], { onStatus });
            log(`executed ${ref.account}: ${String(value.escrowWei)} wei to ${value.payout}`, { signature: sent.signature });
            return result(sent, ref);
        }

        // The sponsor withdraws the agreement; the escrow returns to it.
        async function cancel({ agreement, onStatus } = {}) {
            const ethers = await ethersLib();
            const { ref, value } = await current(ethers, agreement);
            const { wallet, signer } = await signerOn(ethers, ref.chainId);
            if (!sameKey(value.authority, wallet)) throw failure(t('agreement.chain.errors.notAuthority', 'Only the sponsor’s wallet ({{sponsor}}) can do this.', { sponsor: short(value.authority) }), 'not-authority');
            const sent = await send(ethers, new ethers.Contract(ref.contract, AGREEMENT_ABI, signer), 'cancel', [ref.account], { onStatus });
            log(`cancelled ${ref.account}`, { signature: sent.signature });
            return result(sent, ref);
        }

        // Ends an agreement past its deadline; the escrow returns to its sponsor. Permissionless.
        async function expire({ agreement, onStatus } = {}) {
            const ethers = await ethersLib();
            const { ref } = await current(ethers, agreement);
            const { signer } = await signerOn(ethers, ref.chainId);
            const sent = await send(ethers, new ethers.Contract(ref.contract, AGREEMENT_ABI, signer), 'expire', [ref.account], { onStatus });
            log(`expired ${ref.account}`, { signature: sent.signature });
            return result(sent, ref);
        }

        // The contributions a crowdfunding record holds, in the shape of the Solana donation escrow the
        // contribution card reads: { escrow: { totalDonated, totalRefunded, donorCount, released } or
        // null without a target, mine: [{ amount, refunded }] }. After execution `totalDonated` is what
        // was released to the sponsor; refunds lower it, so nothing is counted as refunded twice.
        async function donations(agreement, { mine: listMine = false } = {}) {
            const ethers = await ethersLib();
            const ref = mintedRef(agreement);
            const value = await readAt(ethers, ref, publishedOf(agreement));
            if (!value || value.requiredFunding === 0n) return { escrow: null, mine: [] };
            const contract = new ethers.Contract(ref.contract, AGREEMENT_ABI, readProvider(ethers, ref.chainId));
            const wallet = connectedWallet();
            const [count, own] = await Promise.all([
                contract.contributorCount(ref.account),
                listMine && wallet ? contract.contributionOf(ref.account, wallet) : 0n
            ]);
            return {
                escrow: { totalDonated: value.contributed, totalRefunded: 0n, donorCount: Number(count), released: value.status === 'Executed' },
                mine: own > 0n ? [{ amount: own, refunded: false }] : []
            };
        }

        // Sends `calls` as one atomic batch the wallet approves once (EIP-5792), and waits for it on
        // each new block. Resolves the last transaction's hash, or null when the wallet cannot batch.
        async function sendBatch(ethers, chainId, wallet, calls, options) {
            const provider = win.walletManager.getProvider();
            emitStatus(options, 'awaiting_signature');
            let id;
            try {
                const answer = await provider.request({ method: 'wallet_sendCalls', params: [{ version: '2.0.0', chainId: ethers.toQuantity(BigInt(chainId)), from: wallet, atomicRequired: true, calls }] });
                id = typeof answer === 'string' ? answer : answer?.id;
            } catch (error) {
                if (batchUnsupported(error)) {
                    log(`the wallet cannot batch calls (${error?.code ?? 'no code'}: ${error?.message || error}); sending them one by one`);
                    return null;
                }
                if (error?.code === 4001 || error?.code === 'ACTION_REJECTED') throw failure(t('agreement.chain.errors.rejected', 'The wallet declined the transaction.'), 'rejected', { cancelled: true, cause: error });
                throw error;
            }
            if (!id) throw failure(t('agreement.chain.errors.reverted', 'The transaction failed on chain.'), 'reverted');
            emitStatus(options, 'submitted', { batch: id });
            // The wallet tells a batch's progress only when asked (EIP-5792 has no notification), so it is
            // asked now and then every BATCH_POLL_MS until the batch is final. New blocks are no signal:
            // one mined before a block listener starts is never announced, and a local chain that mines
            // only for transactions may mine no other.
            const settled = await new Promise((resolve, reject) => {
                const check = async () => {
                    try {
                        const status = callsStatus(await provider.request({ method: 'wallet_getCallsStatus', params: [id] }));
                        if (status.state === 'pending') setTimeout(check, BATCH_POLL_MS); else resolve(status);
                    } catch (error) {
                        reject(error);
                    }
                };
                check();
            });
            const signature = settled.hashes.at(-1) || null;
            if (settled.state !== 'confirmed') throw failure(t('agreement.chain.errors.reverted', 'The transaction failed on chain.'), 'reverted', { signature });
            emitStatus(options, 'confirmed', { signature });
            return signature;
        }

        /**
         * A contribution of `amountAtomic` USDC to a crowdfunding agreement from the connected wallet:
         * contribute(key, amount) after the token's approve, in one wallet approval where the wallet
         * batches calls (EIP-5792), else as two transactions; no approve when the allowance suffices.
         * Checked against the record afterwards: the wallet's contribution grew by the amount.
         */
        async function donate({ agreement, amountAtomic, onStatus } = {}) {
            if (agreement?.rule?.electorate !== 'investors') throw failure(t('agreement.boost.errors.crowdfundingOnly', 'On {{chain}} only a crowdfunding agreement takes contributions.', { chain: 'Base' }), 'not-crowdfunding');
            const amount = BigInt(amountAtomic);
            const ethers = await ethersLib();
            const { ref, value } = await current(ethers, agreement);
            if (value.status !== 'Active') throw failure(t('agreement.boost.errors.notActive', 'Only an active agreement can be boosted.'), 'not-active');
            if (Math.floor(Date.now() / 1000) >= value.deadline) throw failure(t('agreement.chain.errors.deadlinePassed', 'The agreement’s deadline has passed.'), 'deadline-passed');
            if (!isEvmAddress(value.fundingToken) || amount <= 0n) throw failure(t('agreement.funding.mismatch', 'The funding terms differ from the published agreement.'), 'funding-mismatch');
            const { wallet, signer } = await signerOn(ethers, ref.chainId);
            const reader = readProvider(ethers, ref.chainId);
            const token = new ethers.Contract(value.fundingToken, ERC20_ABI, signer);
            const contract = new ethers.Contract(ref.contract, AGREEMENT_ABI, signer);
            const [usdc, allowance, eth, before] = await Promise.all([
                token.balanceOf(wallet), token.allowance(wallet, ref.contract), reader.getBalance(wallet), contract.contributionOf(ref.account, wallet)
            ]);
            const missingUsdc = usdc < amount;
            const missingEth = eth === 0n;
            if (missingUsdc || missingEth) {
                const chain = chainName(ref.chainId);
                const messages = [];
                if (missingEth) messages.push(t('agreement.funding.needsEth', 'This wallet needs ETH on {{chain}} for transaction fees.', { chain }));
                if (missingUsdc) messages.push(t('agreement.funding.needsUsdc', 'This wallet needs USDC on {{chain}} for the contribution.', { chain }));
                throw failure(messages.join(' '), 'insufficient-balance', { missingEth, missingUsdc });
            }
            let signature = null;
            if (allowance >= amount) {
                signature = (await send(ethers, contract, 'contribute', [ref.account, amount], { onStatus })).signature;
            } else {
                const calls = [
                    { to: value.fundingToken, data: token.interface.encodeFunctionData('approve', [ref.contract, amount]), value: '0x0' },
                    { to: ref.contract, data: contract.interface.encodeFunctionData('contribute', [ref.account, amount]), value: '0x0' }
                ];
                signature = await sendBatch(ethers, ref.chainId, wallet, calls, { onStatus });
                if (signature === null) {
                    await send(ethers, token, 'approve', [ref.contract, amount], { onStatus });
                    signature = (await send(ethers, contract, 'contribute', [ref.account, amount], { onStatus })).signature;
                }
            }
            const after = await new ethers.Contract(ref.contract, AGREEMENT_ABI, reader).contributionOf(ref.account, wallet);
            if (after - before !== amount) {
                throw failure(t('agreement.chain.errors.reverted', 'The transaction failed on chain.'), 'contribution-missing', { signature, before, after });
            }
            log(`contributed ${String(amount)} USDC base units to ${ref.account}`, { signature });
            return { signature, account: ref.account, chainId: ref.chainId, contract: ref.contract, explorerUrl: explorerUrl({ ...ref, tx: signature }) };
        }

        // A contributor takes its whole contribution back after a cancel or expiry.
        async function refundDonations({ agreement, onStatus } = {}) {
            const ethers = await ethersLib();
            const { ref } = await current(ethers, agreement);
            const { wallet, signer } = await signerOn(ethers, ref.chainId);
            const contract = new ethers.Contract(ref.contract, AGREEMENT_ABI, signer);
            if ((await contract.contributionOf(ref.account, wallet)) === 0n) {
                throw failure(t('agreement.boost.errors.nothingToRefund', 'This wallet has no boost to take back.'), 'nothing-to-refund');
            }
            const sent = await send(ethers, contract, 'refundContribution', [ref.account], { onStatus });
            log(`refunded the contribution of ${wallet} to ${ref.account}`, { signature: sent.signature });
            return result(sent, ref);
        }

        // Execution itself releases the contributions to the sponsor, so there is never a release to send.
        async function releaseDonations() {
            throw failure(t('agreement.boost.errors.nothingToRelease', 'There are no boosts to release.'), 'nothing-to-release');
        }

        // ---- Agreement markets ----

        const marketError = {
            notOpen: () => failure(t('agreement.market.errors.notOpen', 'The sponsor has not opened this agreement’s market.'), 'market-not-open'),
            closed: () => failure(t('agreement.market.errors.closed', 'Trading has closed: the agreement is no longer active or its deadline has passed.'), 'market-closed'),
            notEnded: () => failure(t('agreement.market.errors.notEnded', 'The agreement is active and before its deadline, so its market cannot be settled yet.'), 'not-ended')
        };

        // The market contracts `chainId` lists in the address book, or null without them.
        async function marketContractsOf(chainId) {
            const book = await addressesOf(chainId);
            return MARKET_CONTRACTS.every(name => isEvmAddress(book[name])) ? book : null;
        }

        // The agreement's record and market on its chain, its contracts bound to `runner` (default the reader).
        async function marketContext(ethers, agreement, runner = null) {
            const { ref, value } = await current(ethers, agreement);
            const book = await marketContractsOf(ref.chainId);
            if (!book) throw failure(t('agreement.market.errors.noMarkets', 'There are no agreement markets on {{chain}}.', { chain: chainName(ref.chainId) }), 'no-markets');
            const reader = readProvider(ethers, ref.chainId);
            const on = runner || reader;
            const registry = new ethers.Contract(book.AgreementMarkets, MARKETS_ABI, on);
            const tokens = new ethers.Contract(book.ConditionalTokens, CONDITIONAL_TOKENS_ABI, on);
            const [maker, conditionId, b, reclaimed, block] = await Promise.all([
                registry.marketOf(ref.account), registry.conditionIdOf(ref.account), registry.liquidityOf(ref.account), registry.reclaimed(ref.account), reader.getBlock('latest')
            ]);
            const now = Number(block?.timestamp);
            if (!Number.isSafeInteger(now)) throw failure(t('agreement.chain.errors.chainTime', 'The chain’s time could not be read; try again.'), 'chain-time');
            const active = value.status === 'Active' && (!value.deadline || now < value.deadline);
            return { ref, value, book, reader, registry, tokens, conditionId, b, reclaimed, now, active, maker: maker === ZERO_ADDRESS ? null : maker };
        }

        // The NO and YES position ids (ConditionalTokens ERC-1155 ids) of the market's outcome tokens.
        async function positionIds(ctx) {
            const [no, yes] = await Promise.all([1, 2].map(async indexSet => ctx.tokens.getPositionId(ctx.book.USDC, await ctx.tokens.getCollectionId(ZERO_HASH, ctx.conditionId, indexSet))));
            return { no, yes };
        }

        async function marketOutcome(ctx) {
            if ((await ctx.tokens.payoutDenominator(ctx.conditionId)) === 0n) return null;
            return (await ctx.tokens.payoutNumerators(ctx.conditionId, 1)) > 0n ? 'yes' : 'no';
        }

        // `contract.method(args)`, after `first` ({ contract, method, args }) when one is needed: both in
        // one wallet approval where the wallet batches calls (EIP-5792), else one after the other.
        async function sendAfter(ethers, chainId, wallet, first, contract, method, args, onStatus) {
            if (!first) return (await send(ethers, contract, method, args, { onStatus })).signature;
            const call = (target, name, values) => ({ to: target.target, data: target.interface.encodeFunctionData(name, values), value: '0x0' });
            const signature = await sendBatch(ethers, chainId, wallet, [call(first.contract, first.method, first.args), call(contract, method, args)], { onStatus });
            if (signature !== null) return signature;
            await send(ethers, first.contract, first.method, first.args, { onStatus });
            return (await send(ethers, contract, method, args, { onStatus })).signature;
        }

        // Refuses before any wallet prompt when the wallet lacks ETH for fees or `usdc` base units of USDC.
        async function requireFunds(ctx, wallet, token, usdc = 0n) {
            const [eth, balance] = await Promise.all([ctx.reader.getBalance(wallet), usdc > 0n ? token.balanceOf(wallet) : 0n]);
            const missingEth = eth === 0n;
            const missingUsdc = usdc > 0n && balance < usdc;
            if (!missingEth && !missingUsdc) return;
            const chain = chainName(ctx.ref.chainId);
            const messages = [];
            if (missingEth) messages.push(t('agreement.funding.needsEth', 'This wallet needs ETH on {{chain}} for transaction fees.', { chain }));
            if (missingUsdc) messages.push(t('agreement.market.errors.needsUsdc', 'This wallet needs more USDC on {{chain}} for this.', { chain }));
            throw failure(messages.join(' '), 'insufficient-balance', { missingEth, missingUsdc });
        }

        // An agreement that is still Active after its deadline is expired in the same approval first.
        function expireFirst(ethers, ctx, signer) {
            if (ctx.value.status !== 'Active') return null;
            if (ctx.active) throw marketError.notEnded();
            return { contract: new ethers.Contract(ctx.ref.contract, AGREEMENT_ABI, signer), method: 'expire', args: [ctx.ref.account] };
        }

        const marketResult = (ctx, signature, extra = {}) => ({ signature, chainId: ctx.ref.chainId, account: ctx.ref.account, explorerUrl: signature ? explorerUrl({ ...ctx.ref, tx: signature }) : null, ...extra });

        /**
         * The agreement's market on its chain: { chainId, account (the agreement key), market (the maker's
         * address, null until the sponsor opens it), conditionId, collateral (USDC), b, qYes, qNo (as
         * frontend/js/bets/lmsr.js prices them), closesAt (the agreement's deadline), tradable, outcome
         * ('yes' | 'no' | null until reported), reclaimed, sponsor, status, now (the chain's time, seconds),
         * wallet, positions { yes, no } of `wallet` (default the connected one) }. Amounts are USDC base
         * units (bigint).
         */
        async function marketState({ agreement, wallet = connectedWallet() } = {}) {
            const ethers = await ethersLib();
            const ctx = await marketContext(ethers, agreement);
            const state = {
                chainId: ctx.ref.chainId, account: ctx.ref.account, market: ctx.maker, conditionId: ctx.conditionId, collateral: ctx.book.USDC,
                b: ctx.b, qYes: 0n, qNo: 0n, closesAt: ctx.value.deadline, tradable: false, outcome: null, reclaimed: ctx.reclaimed,
                sponsor: ctx.value.authority, status: ctx.value.status, now: ctx.now, wallet: wallet || null, positions: { yes: 0n, no: 0n }
            };
            if (!ctx.maker) return state;
            const ids = await positionIds(ctx);
            const [makerNo, makerYes, outcome] = await Promise.all([ctx.tokens.balanceOf(ctx.maker, ids.no), ctx.tokens.balanceOf(ctx.maker, ids.yes), marketOutcome(ctx)]);
            Object.assign(state, marketQuantities(makerNo, makerYes), { outcome, tradable: ctx.active && !outcome });
            if (wallet) {
                const [no, yes] = await Promise.all([ctx.tokens.balanceOf(wallet, ids.no), ctx.tokens.balanceOf(wallet, ids.yes)]);
                state.positions = { yes, no };
            }
            return state;
        }

        /**
         * What `shares` of `side` cost (buy) or return (sale) now, quoted on the maker (calcNetCost, the
         * figure tradeMarket holds a trade to): { side, shares, action, amount }. Needs no wallet.
         */
        async function quoteMarket({ agreement, side, shares, action = 'buy' } = {}) {
            const amounts = tradeAmounts(side, shares, action);
            const ethers = await ethersLib();
            const ctx = await marketContext(ethers, agreement);
            if (!ctx.maker) throw marketError.notOpen();
            if (!ctx.active) throw marketError.closed();
            const net = await new ethers.Contract(ctx.maker, LMSR_MAKER_ABI, ctx.reader).calcNetCost(amounts);
            return { side, shares: BigInt(shares), action, amount: action === 'buy' ? net : -net };
        }

        /**
         * The sponsor opens the agreement's market with liquidity `b` (USDC base units): AgreementMarkets
         * takes fundingFor(b) = ceil(b · ln 2) from the wallet, the token's approve in the same wallet
         * approval where the wallet batches calls. Resolves { signature, market, b, funding, ... }.
         */
        async function openMarket({ agreement, b, onStatus } = {}) {
            const liquidity = BigInt(b);
            const ethers = await ethersLib();
            const { wallet, signer } = await signerOn(ethers, mintedRef(agreement).chainId);
            const ctx = await marketContext(ethers, agreement, signer);
            if (!sameKey(ctx.value.authority, wallet)) throw failure(t('agreement.chain.errors.notAuthority', 'Only the sponsor’s wallet ({{sponsor}}) can do this.', { sponsor: short(ctx.value.authority) }), 'not-authority');
            if (ctx.maker) throw failure(t('agreement.market.errors.exists', 'This agreement’s market is open already.'), 'market-exists');
            if (!ctx.active) throw marketError.closed();
            const funding = await ctx.registry.fundingFor(liquidity);
            const token = new ethers.Contract(ctx.book.USDC, ERC20_ABI, signer);
            await requireFunds(ctx, wallet, token, funding);
            const first = (await token.allowance(wallet, ctx.book.AgreementMarkets)) < funding ? { contract: token, method: 'approve', args: [ctx.book.AgreementMarkets, funding] } : null;
            const signature = await sendAfter(ethers, ctx.ref.chainId, wallet, first, ctx.registry, 'open', [ctx.ref.account, liquidity], onStatus);
            const market = await ctx.registry.connect(ctx.reader).marketOf(ctx.ref.account);
            if (market === ZERO_ADDRESS) throw failure(t('agreement.chain.errors.reverted', 'The transaction failed on chain.'), 'market-missing', { signature });
            log(`opened the market of ${ctx.ref.account} at ${market} with b ${String(liquidity)}`, { signature });
            return marketResult(ctx, signature, { market, b: liquidity, funding });
        }

        /**
         * Buys or sells `shares` (USDC base units of outcome tokens) of `side` ('yes' | 'no'), bounded by
         * `limit`: the most a buy may cost, the least a sale must return. A buy first approves the maker
         * for `limit`, a sale first lets the maker move the wallet's outcome tokens (setApprovalForAll),
         * each in the trade's wallet approval where the wallet batches calls. Checked afterwards: the
         * wallet's position moved by `shares`. Resolves { signature, side, shares, cost | proceeds, position }.
         */
        async function tradeMarket({ agreement, side, shares, action = 'buy', limit, onStatus } = {}) {
            const amounts = tradeAmounts(side, shares, action);
            const bound = BigInt(limit);
            const ethers = await ethersLib();
            const { wallet, signer } = await signerOn(ethers, mintedRef(agreement).chainId);
            const ctx = await marketContext(ethers, agreement, signer);
            if (!ctx.maker) throw marketError.notOpen();
            if (!ctx.active) throw marketError.closed();
            const maker = new ethers.Contract(ctx.maker, LMSR_MAKER_ABI, signer);
            const net = await maker.calcNetCost(amounts);
            if (action === 'buy' ? net > bound : -net < bound) {
                throw failure(t('agreement.market.errors.slippage', 'The price moved past your limit; quote again.'), 'slippage', { quoted: action === 'buy' ? net : -net });
            }
            const id = (await positionIds(ctx))[side];
            const before = await ctx.tokens.balanceOf(wallet, id);
            const token = new ethers.Contract(ctx.book.USDC, ERC20_ABI, signer);
            let first = null;
            if (action === 'buy') {
                await requireFunds(ctx, wallet, token, net);
                if ((await token.allowance(wallet, ctx.maker)) < bound) first = { contract: token, method: 'approve', args: [ctx.maker, bound] };
            } else {
                if (before < BigInt(shares)) throw failure(t('agreement.market.errors.insufficientShares', 'This wallet holds fewer shares than that.'), 'insufficient-shares');
                await requireFunds(ctx, wallet, token);
                if (!(await ctx.tokens.isApprovedForAll(wallet, ctx.maker))) first = { contract: ctx.tokens, method: 'setApprovalForAll', args: [ctx.maker, true] };
            }
            const signature = await sendAfter(ethers, ctx.ref.chainId, wallet, first, maker, 'trade', [amounts, action === 'buy' ? bound : -bound], onStatus);
            const position = await ctx.tokens.connect(ctx.reader).balanceOf(wallet, id);
            if (position - before !== (action === 'buy' ? BigInt(shares) : -BigInt(shares))) {
                throw failure(t('agreement.chain.errors.reverted', 'The transaction failed on chain.'), 'trade-missing', { signature, before, position });
            }
            log(`${action === 'buy' ? 'bought' : 'sold'} ${String(shares)} ${side.toUpperCase()} on ${ctx.ref.account}`, { signature });
            return marketResult(ctx, signature, { side, shares: BigInt(shares), [action === 'buy' ? 'cost' : 'proceeds']: action === 'buy' ? net : -net, position });
        }

        /**
         * Reports the market's outcome once the agreement has left Active (YES if executed, NO if
         * cancelled or expired), expiring an agreement past its deadline first in the same approval.
         * Anyone may. Resolves { signature (null when reported already), outcome }.
         */
        async function settleMarket({ agreement, onStatus } = {}) {
            const ethers = await ethersLib();
            const { wallet, signer } = await signerOn(ethers, mintedRef(agreement).chainId);
            const ctx = await marketContext(ethers, agreement, signer);
            if (!ctx.maker) throw marketError.notOpen();
            const reported = await marketOutcome(ctx);
            if (reported) return marketResult(ctx, null, { outcome: reported });
            const first = expireFirst(ethers, ctx, signer);
            await requireFunds(ctx, wallet, null);
            const reporter = new ethers.Contract(ctx.book.AgreementOutcomeReporter, REPORTER_ABI, signer);
            const signature = await sendAfter(ethers, ctx.ref.chainId, wallet, first, reporter, 'report', [ctx.ref.account], onStatus);
            const outcome = await marketOutcome({ ...ctx, tokens: ctx.tokens.connect(ctx.reader) });
            if (!outcome) throw failure(t('agreement.chain.errors.reverted', 'The transaction failed on chain.'), 'outcome-missing', { signature });
            log(`settled the market of ${ctx.ref.account}: ${outcome.toUpperCase()}`, { signature });
            return marketResult(ctx, signature, { outcome });
        }

        // The connected wallet redeems its outcome tokens once the market is settled: each winning share
        // pays one USDC base unit. Resolves { signature, payout }.
        async function redeemMarket({ agreement, onStatus } = {}) {
            const ethers = await ethersLib();
            const { wallet, signer } = await signerOn(ethers, mintedRef(agreement).chainId);
            const ctx = await marketContext(ethers, agreement, signer);
            if (!ctx.maker) throw marketError.notOpen();
            if (!(await marketOutcome(ctx))) throw failure(t('agreement.market.errors.unsettled', 'Settle the market first.'), 'market-unsettled');
            const ids = await positionIds(ctx);
            const [no, yes] = await Promise.all([ctx.tokens.balanceOf(wallet, ids.no), ctx.tokens.balanceOf(wallet, ids.yes)]);
            if (no === 0n && yes === 0n) throw failure(t('agreement.market.errors.nothingToRedeem', 'This wallet holds no shares of this market.'), 'nothing-to-redeem');
            const token = new ethers.Contract(ctx.book.USDC, ERC20_ABI, ctx.reader);
            await requireFunds(ctx, wallet, token);
            const before = await token.balanceOf(wallet);
            const sent = await send(ethers, ctx.tokens, 'redeemPositions', [ctx.book.USDC, ZERO_HASH, ctx.conditionId, [1, 2]], { onStatus });
            const payout = (await token.balanceOf(wallet)) - before;
            log(`redeemed ${String(payout)} USDC base units from the market of ${ctx.ref.account}`, { signature: sent.signature });
            return marketResult(ctx, sent.signature, { payout });
        }

        /**
         * The sponsor takes back what the maker holds once the agreement has left Active: the leftover of
         * the funding plus what traders paid, less what the winners are owed (reporting the outcome first
         * when nobody has, and expiring an agreement past its deadline in the same approval). Once.
         * Resolves { signature, amount }.
         */
        async function reclaimMarket({ agreement, onStatus } = {}) {
            const ethers = await ethersLib();
            const { wallet, signer } = await signerOn(ethers, mintedRef(agreement).chainId);
            const ctx = await marketContext(ethers, agreement, signer);
            if (!sameKey(ctx.value.authority, wallet)) throw failure(t('agreement.chain.errors.notAuthority', 'Only the sponsor’s wallet ({{sponsor}}) can do this.', { sponsor: short(ctx.value.authority) }), 'not-authority');
            if (!ctx.maker) throw marketError.notOpen();
            if (ctx.reclaimed) throw failure(t('agreement.market.errors.reclaimed', 'The market’s funding was taken back already.'), 'reclaimed');
            const first = expireFirst(ethers, ctx, signer);
            const token = new ethers.Contract(ctx.book.USDC, ERC20_ABI, ctx.reader);
            await requireFunds(ctx, wallet, token);
            const before = await token.balanceOf(wallet);
            const signature = await sendAfter(ethers, ctx.ref.chainId, wallet, first, ctx.registry, 'reclaim', [ctx.ref.account], onStatus);
            const amount = (await token.balanceOf(wallet)) - before;
            log(`reclaimed ${String(amount)} USDC base units from the market of ${ctx.ref.account}`, { signature });
            return marketResult(ctx, signature, { amount });
        }

        return {
            mint, fund, confirmAsMember, execute, cancel, expire, read, findAttestation, connectedWallet, donations, donate, refundDonations, releaseDonations, mintedParcelIds, anchor, anchoredOn, anchorRegistryOf, parcelsAnchoredBy,
            marketContractsOf, marketState, quoteMarket, openMarket, tradeMarket, settleMarket, redeemMarket, reclaimMarket
        };
    }

    return {
        CHAINS, DEFAULT_CHAIN_ID, constants, native, AGREEMENT_ABI, EAS_ABI, ERC20_ABI, PARCEL_ANCHOR_ABI, ANCHORS_PER_TX, DECISION_TYPES, MAX_REFUNDS_PER_TX, batchUnsupported, callsStatus, anchorBatches,
        MARKETS_ABI, CONDITIONAL_TOKENS_ABI, LMSR_MAKER_ABI, REPORTER_ABI, tradeAmounts, marketQuantities,
        normalizeChainId, chainName, fromNative, toNative, amountsOf, onchainRef, explorerUrl, networkName, pointerOf, mintLenses,
        decodeRecord, chainActions, lensProblem, deadlineSeconds, decisionData, revertOf, browser
    };
});
