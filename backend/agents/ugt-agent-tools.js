// Shared action surface for external agents (plan-design-agreement.md, M3). The stdio MCP server
// (mcp-server.mjs) is one caller; tests or another controller can call the same functions. Designs and
// agreements are pinned and indexed through publication-client.js, agreements minted and funded through
// agreement-minter.js, and markets, pledges and donations take the agreement's chain account as their
// subject (bettor.js, pledger.js, donor.js, lifecycle-actions.js): the adapters the deterministic
// runners use, never a second execution path.
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { createRequire } from 'node:module';
import { isPublicSourceAddress, validatePublicSourceUrl } from '../parcels/public-source-fetch.js';
import { createMcpDiscoveryTools } from './mcp-discovery.js';
import { trustedMetadata } from './mcp-results.js';
import { createMcpAgreementTools } from './mcp-ground.js';
import { createMcpDraftTools } from './mcp-drafts.js';
import { createMcpPlanTools } from './mcp-plan.js';
import { createMcpNamedPlanTools } from './mcp-named-plans.js';
import { createMcpReadTools } from './mcp-read-tools.js';
import { createMcpNavigation } from './mcp-navigation.js';
import { createMcpAssetTools } from './mcp-assets.js';
import { createMcpComparison } from './mcp-compare.js';
import { createCoverReader } from './mcp-covers.js';
import { existingWithFacts } from '../planning/restrictions.js';
import { createMcpValidationTools } from './mcp-validation.js';
import { createMcpVotingTools } from './mcp-voting.js';
import os from 'node:os';
import path from 'node:path';
import { Keypair, PublicKey } from '@solana/web3.js';
import { ensureDonationEscrowAndDonate } from './donor.js';
import { buyAgreementShares, openAgreementMarket, sellAgreementShares, usdcToAtomic } from './bettor.js';
import { buyOracleFact, createOracleFactClient, fetchOracleFactChallenge } from './oracle-fact-client.js';
import { ensurePledgeBookAndSet } from './pledger.js';
import { createRpcConnection } from '../solana/rpc.js';
import { sendAndConfirmPolling } from './solana-send.js';
import { createPaidClient } from './x402-client.js';
import { fetchLensMembers } from './lens-directory-client.js';
import { requestOwnershipAttestation } from './lens-ownership-client.js';
import { createIndexClient } from './publication-client.js';
import { canonicalBytes } from '../cid.js';
import { AGREEMENT_SCHEMA, DESIGN_SCHEMA, agreementObject, cidOfObject, designObject, isCid } from './agreement-objects.js';
import {
    AGREEMENT_PROGRAM_ID, AGREEMENT_STATUS, agreementAccountOf, executeAgreement, expireAgreement, fundAgreement, mintAgreement, mintTermsOf,
    readAgreementAccount, recordAgreementDecision
} from './agreement-minter.js';
import { anchorParcels, apartmentQualification, cancelAgreement, confirmAsLensMember, refundContributions } from './chain-actions.js';
import { listApartments, readRoundInventory, reserveApartment, roundAccepting, roundStats } from './apartment-actions.js';
import { agentEvmWallet, createEvmAgentBridge, evmAgreementModel } from './evm-agent-bridge.js';
import {
    cancelOffer, commitOffer, confirmOffer, createOfferOnChain, createOnchainRecorder, executeOffer, expireOffer, stateHolding
} from './property-offer-signer.js';
import {
    claimAgreementMarket, claimExternalMarket, confirmFunding, fulfillPledge, reclaimAgreementMarketSeed, refundDonation, releaseDonations, resolveAgreementMarket,
    resolveExternalMarket, revokePledge, voidPledge
} from './lifecycle-actions.js';

const require = createRequire(import.meta.url);
const agreementClient = require('../../frontend/js/solana/agreement-client.js');
const agreementRecord = require('../../frontend/js/agreement-record.js');
const parcelAnchor = require('../../frontend/js/parcels/parcel-anchor.js');
const evmAgreement = require('../../frontend/js/chain/evm-agreement.js');
const evmMarketView = require('../../frontend/js/chain/evm-market-view.js');
const lensCore = require('../../frontend/js/lens-core.js');
agreementClient.configure({ web3: require('@solana/web3.js') });

const DEFAULT_API_BASE = 'https://api.urbangametheory.xyz';
// The API's write guard admits only the app's origins; index writes are sent as the app's.
const DEFAULT_APP_ORIGIN = 'https://urbangametheory.xyz';
const DEFAULT_RPC_URL = 'https://api.devnet.solana.com';
const USDC_DEVNET = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
// The cluster the index records a mint on (routes/agreements.js POST /agreements/:cid/onchain).
const AGREEMENT_CLUSTER = 'devnet';
const SIDE = Object.freeze({ no: 0, yes: 1 });
// How many places a refused object lists where it differs from its published form.
const MAX_DIFFERENCES = 5;

// stdout carries the MCP transport, so everything this surface logs goes to stderr.
const log = message => console.error(`[${new Date().toISOString()}] [ugt-tools] ${message}`);
const isPlainObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

function enabled(value) {
    return /^(1|true|yes)$/i.test(String(value || '').trim());
}

function expandHome(filePath) {
    return filePath?.startsWith('~/') ? path.join(os.homedir(), filePath.slice(2)) : filePath;
}

function loadSecretKey(filePath) {
    if (!filePath) throw new Error('UGT_AGENT_KEYPAIR is required for paid or signed tools');
    const value = JSON.parse(fs.readFileSync(expandHome(filePath), 'utf8'));
    const secretKey = Uint8Array.from(value);
    if (secretKey.length !== 64) throw new Error(`UGT_AGENT_KEYPAIR must contain a 64-byte Solana keypair, got ${secretKey.length}`);
    return secretKey;
}

function cleanBase(value, fallback = DEFAULT_API_BASE) {
    return String(value || fallback).replace(/\/+$/, '');
}

function withQuery(base, pathname, query = {}) {
    const url = new URL(pathname, `${cleanBase(base)}/`);
    for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
    }
    return url.toString();
}

async function readJson(fetchImpl, url) {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(30_000), headers: { accept: 'application/json' } });
    const text = await response.text();
    let body = text;
    if (text) {
        try { body = JSON.parse(text); } catch { /* retain proxy text */ }
    }
    if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}: ${typeof body === 'string' ? body : JSON.stringify(body)}`);
    return body;
}

function selectedMarket(address) {
    if (!address || new PublicKey(address).toBase58() !== address) throw new Error('Select a marketAddress from ugt_markets.');
    return address;
}

function positiveAmount(amountUsdc, maximum) {
    const atomic = usdcToAtomic(amountUsdc);
    if (atomic <= 0n) throw new Error('amountUsdc must be positive');
    const maximumAtomic = usdcToAtomic(maximum);
    if (atomic > maximumAtomic) throw new Error(`amountUsdc exceeds UGT_MCP_MAX_USDC_PER_ACTION (${maximum} USDC)`);
    return atomic;
}

function assertChallengeUnderCap(challenge, maximum, label) {
    const capAtomic = usdcToAtomic(maximum);
    const accepts = Array.isArray(challenge?.accepts) ? challenge.accepts : [];
    if (!accepts.length) throw new Error(`${label} x402 challenge has no accepted payment`);
    for (const payment of accepts) {
        let amount;
        try { amount = BigInt(payment.amount); } catch { throw new Error(`${label} x402 challenge has an invalid amount`); }
        if (amount <= 0n) throw new Error(`${label} x402 challenge amount must be positive`);
        if (amount > capAtomic) {
            throw new Error(`${label} x402 price exceeds UGT_MCP_MAX_USDC_PER_ACTION (${maximum} USDC)`);
        }
    }
}

// The account carries the plan hash, lens set, threshold and contribution target the published agreement mints with.
const sameMintTerms = (account, terms) => account.planCidHash === agreementClient.planCidHash(terms.planCid)
    && account.lenses.join() === terms.lenses.join() && account.lensThreshold === terms.lensThreshold
    && account.fundingMint === terms.fundingMint && account.requiredFunding === terms.requiredFunding;

// A whole number of lamports as a decimal string (agreement-minter.js reads it as u64).
function wholeLamports(value, label) {
    const text = typeof value === 'bigint' ? String(value) : typeof value === 'string' ? value.trim() : '';
    if (!/^\d+$/.test(text)) throw new Error(`${label} must be a whole number of lamports as a decimal string, for example "0"`);
    return text;
}

function cappedLamports(value, label, maximum) {
    const text = wholeLamports(value, label);
    if (BigInt(text) > BigInt(maximum)) {
        throw new Error(`${label} (${text} lamports) exceeds UGT_MCP_MAX_LAMPORTS_PER_ACTION (${maximum} lamports)`);
    }
    return text;
}

// A whole number of wei as a decimal string, at most `maximum` (UGT_MCP_MAX_WEI_PER_ACTION).
function cappedWei(value, label, maximum) {
    const text = typeof value === 'bigint' ? String(value) : typeof value === 'string' ? value.trim() : '';
    if (!/^\d+$/.test(text)) throw new Error(`${label} must be a whole number of wei as a decimal string, for example "0"`);
    if (BigInt(text) > BigInt(maximum)) throw new Error(`${label} (${text} wei) exceeds UGT_MCP_MAX_WEI_PER_ACTION (${maximum} wei)`);
    return text;
}

function assertOfferPriceUnderCap({ currency, price, maxUsdcPerAction, maxLamportsPerAction }) {
    const atomic = wholeLamports(String(price ?? ''), 'property offer price');
    if (currency === 'USDC') {
        if (BigInt(atomic) > usdcToAtomic(maxUsdcPerAction)) {
            throw new Error(`property offer price (${atomic} atomic USDC) exceeds UGT_MCP_MAX_USDC_PER_ACTION (${maxUsdcPerAction} USDC)`);
        }
        return;
    }
    if (currency === 'SOL') {
        if (BigInt(atomic) > BigInt(maxLamportsPerAction)) {
            throw new Error(`property offer price (${atomic} lamports) exceeds UGT_MCP_MAX_LAMPORTS_PER_ACTION (${maxLamportsPerAction} lamports)`);
        }
        return;
    }
    throw new Error(`unsupported property offer currency ${JSON.stringify(currency)}`);
}

const LOCAL_HOST_RE = /^(?:localhost|127\.0\.0\.1|::1)$/i;
const PRIVATE_HOST_SUFFIX_RE = /\.(?:localhost|local|internal)$/i;

async function assertOwnershipServiceUrl(serviceUrl, { allowLocal = false, checkDns = false } = {}) {
    let url;
    try { url = new URL(String(serviceUrl)); } catch { throw new Error(`serviceUrl "${serviceUrl}" is not a valid URL`); }
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (allowLocal && LOCAL_HOST_RE.test(host) && /^https?:$/.test(url.protocol) && !url.username && !url.password && !url.hash) {
        return url;
    }
    validatePublicSourceUrl(url.toString());
    if (LOCAL_HOST_RE.test(host) || PRIVATE_HOST_SUFFIX_RE.test(host)) {
        throw Object.assign(new Error('Invalid public source URL.'), { code: 'invalid-source-url' });
    }
    if (checkDns && !isIP(host)) {
        let answers;
        try { answers = await lookup(host, { all: true, verbatim: true }); } catch { throw new Error('Lens service DNS lookup failed.'); }
        if (!Array.isArray(answers) || !answers.length || answers.some(a => !isPublicSourceAddress(a.address))) {
            throw Object.assign(new Error('Lens service DNS resolved to a non-public address.'), { code: 'invalid-source-url' });
        }
    }
    return url;
}

// A base58 wallet in its one canonical spelling, or null.
function walletOf(value) {
    if (typeof value !== 'string' || !value) return null;
    try {
        return new PublicKey(value).toBase58() === value ? value : null;
    } catch {
        return null;
    }
}

// Where an object differs from its published form: a few paths, each with the published value, so
// the caller can correct it in one go.
function differences(given, expected, at = '', found = []) {
    if (found.length >= MAX_DIFFERENCES) return found;
    if (isPlainObject(given) && isPlainObject(expected)) {
        for (const key of [...new Set([...Object.keys(given), ...Object.keys(expected)])].sort()) {
            differences(given[key], expected[key], at ? `${at}.${key}` : key, found);
        }
    } else if (Array.isArray(given) && Array.isArray(expected) && given.length === expected.length) {
        given.forEach((item, index) => differences(item, expected[index], `${at}[${index}]`, found));
    } else if (JSON.stringify(given) !== JSON.stringify(expected)) {
        const shown = expected === undefined ? 'absent' : JSON.stringify(expected);
        found.push(`${at || 'the object'} (published: ${shown.length > 80 ? `${shown.slice(0, 77)}...` : shown})`);
    }
    return found;
}

/**
 * A design/v1 object exactly as the app publishes it, and its CID. It is published again from its
 * local-design view (designObject: DesignRecord.published, then validate; authoredAt is a local record's
 * createdAt), and refused unless that gives the same CID, so what is pinned is what the app would pin.
 */
function publishedDesign(content, label = 'design') {
    if (!isPlainObject(content) || content.schema !== DESIGN_SCHEMA) throw new Error(`${label} must be a ${DESIGN_SCHEMA} object`);
    const rebuilt = designObject({ ...content, createdAt: content.authoredAt });
    const cid = cidOfObject(content);
    if (rebuilt.cid !== cid) {
        throw new Error(`${label} is not in its published ${DESIGN_SCHEMA} form; it differs at ${differences(content, rebuilt.content).join('; ')}`);
    }
    return { content, cid };
}

/**
 * An agreement/v1 object exactly as the app publishes it, and its CID: rebuilt from its parts through
 * agreementObject (AgreementRecord.validate, then published), which refuses what the agreement dialog
 * would refuse, and refused unless the rebuilt object has the same CID.
 */
function publishedAgreement(content, plan) {
    if (!isPlainObject(content) || content.schema !== AGREEMENT_SCHEMA) throw new Error(`agreement must be an ${AGREEMENT_SCHEMA} object`);
    if (content.sponsor != null && !walletOf(content.sponsor) && !lensCore.isEvmAddress(content.sponsor)) {
        throw new Error('agreement.sponsor must be the wallet that will mint it (a base58 Solana key, or an EVM address for an agreement on an EVM chain), or null');
    }
    const inputs = isPlainObject(content.inputs) ? content.inputs : {};
    const rebuilt = agreementObject({
        title: content.title ?? null,
        author: content.author ?? null,
        sponsor: content.sponsor ?? null,
        city: content.city ?? null,
        createdAt: content.createdAt ?? null,
        plan,
        designs: (plan?.content?.designCids || []).map(cid => ({ cid })),
        parcels: inputs.parcels,
        openGroundM2: inputs.openGroundM2,
        outputs: content.outputs,
        allocations: content.allocations,
        money: content.money,
        rule: content.rule,
        deadline: content.deadline ?? null,
        consultation: content.consultation ?? null,
        funding: content.funding ?? null
    });
    const cid = cidOfObject(content);
    if (rebuilt.cid !== cid) {
        throw new Error(`agreement is not in its published ${AGREEMENT_SCHEMA} form; it differs at ${differences(content, rebuilt.content).join('; ')}`);
    }
    return { content, cid };
}

/**
 * Build the common tool implementation. The returned functions are deliberately transport-free:
 * the stdio MCP server is one caller, and tests or another controller can call the same surface.
 */
export function createUrbanGameTheoryTools({
    mode = 'local',
    env = process.env,
    fetchImpl = globalThis.fetch,
    resolveDraftReference,
    createConnection = (rpcUrl) => createRpcConnection(rpcUrl, 'confirmed'),
    dependencies = {}
} = {}) {
    if (typeof fetchImpl !== 'function') throw new Error('a fetch implementation is required');
    const apiBase = cleanBase(env.UGT_API_BASE || env.AGENT_API_BASE);
    const appOrigin = cleanBase(env.UGT_APP_ORIGIN, DEFAULT_APP_ORIGIN);
    const rpcUrl = env.SOLANA_RPC_URL || DEFAULT_RPC_URL;
    const live = enabled(env.UGT_MCP_LIVE);
    const maxUsdcPerAction = String(env.UGT_MCP_MAX_USDC_PER_ACTION || '0.25');
    const maxLamportsPerAction = wholeLamports(env.UGT_MCP_MAX_LAMPORTS_PER_ACTION ?? '10000000', 'UGT_MCP_MAX_LAMPORTS_PER_ACTION');
    // 0.01 ETH, as the lamports cap is 0.01 SOL.
    const maxWeiPerAction = String(env.UGT_MCP_MAX_WEI_PER_ACTION ?? '10000000000000000').trim();
    if (!/^\d+$/.test(maxWeiPerAction)) throw new Error('UGT_MCP_MAX_WEI_PER_ACTION must be a whole number of wei as a decimal string');
    const impl = {
        createPaidClient,
        createOracleFactClient,
        buyOracleFact,
        fetchOracleFactChallenge,
        ensurePledgeBookAndSet,
        ensureDonationEscrowAndDonate,
        buyAgreementShares,
        sellAgreementShares,
        openAgreementMarket,
        refundDonation,
        revokePledge,
        voidPledge,
        releaseDonations,
        confirmFunding,
        fulfillPledge,
        resolveAgreementMarket,
        claimAgreementMarket,
        reclaimAgreementMarketSeed,
        resolveExternalMarket,
        claimExternalMarket,
        sendAndConfirmPolling,
        fetchLensMembers,
        requestOwnershipAttestation,
        createIndexClient,
        mintAgreement,
        fundAgreement,
        readAgreementAccount,
        executeAgreement,
        expireAgreement,
        recordAgreementDecision,
        cancelAgreement,
        confirmAsLensMember,
        refundContributions,
        anchorParcels,
        listApartments,
        readRoundInventory,
        apartmentQualification,
        reserveApartment,
        createOfferOnChain,
        commitOffer,
        confirmOffer,
        executeOffer,
        cancelOffer,
        expireOffer,
        stateHolding,
        createEvmAgentBridge,
        agentEvmWallet,
        pinWithPinata: options => require('../../frontend/js/ipfs-own-key.js').pinWithPinata(options),
        // Existing buildings with their height and storeys as the city's building facts resolve them (ugt_compare).
        existingFacts: (records, options) => existingWithFacts(records, { ...options, fetchImpl }),
        ...dependencies
    };
    let connection = null;
    let signing = null;
    let indexClient = null;

    function requireLive(confirm) {
        if (mode !== 'local') throw new Error('Hosted MCP cannot sign or pay');
        if (!live) throw new Error('live actions are disabled; set UGT_MCP_LIVE=1 to enable index writes and devnet transactions');
        if (confirm !== true) throw new Error('confirm must be true for a write, a paid or a signed action');
    }

    // Chain reads need no key; signing loads UGT_AGENT_KEYPAIR on first use.
    function chain() {
        connection ??= createConnection(rpcUrl);
        return connection;
    }

    function signer() {
        if (mode !== 'local') throw new Error('Hosted MCP cannot sign or pay');
        if (!signing) {
            const secretKey = loadSecretKey(env.UGT_AGENT_KEYPAIR);
            signing = { secretKey, keypair: Keypair.fromSecretKey(secretKey), connection: chain() };
        }
        return signing;
    }

    // The agent's EVM wallet (UGT_AGENT_EVM_PRIVATE_KEY) driving the agreement panel's EVM bridge on
    // `chainId`, with the relayed owner decisions read from the index as the panel's relay reads them.
    function evmSigner(chainId) {
        if (mode !== 'local') throw new Error('Hosted MCP cannot sign or pay');
        return impl.createEvmAgentBridge({
            wallet: impl.agentEvmWallet(env), chainId, env, log,
            decisions: async cid => (await companion.request(`/agreements/${cid}/decisions`)).decisions
        });
    }

    function index() {
        indexClient ??= impl.createIndexClient({ apiBase, origin: appOrigin, fetchImpl, log });
        return indexClient;
    }

    // Anchors for `anchorIds` signed by this agent: the parcel's page on the configured app origin as
    // the URI, several per transaction, existing anchors skipped (cost nothing). Ids that cannot seed an
    // anchor come back in `skipped` instead of failing the batch.
    async function anchorTargetsSigned(anchorIds) {
        const { parcels, skipped } = parcelAnchor.anchorTargets(anchorIds, { base: appOrigin });
        const { keypair, connection } = signer();
        const anchors = parcels.length
            ? await impl.anchorParcels({ connection, payerKeypair: keypair, parcels, sendAndConfirm: impl.sendAndConfirmPolling })
            : { parcels: [], transactions: 0 };
        return { ...anchors, skipped, explorer: anchors.parcels.map(row => `https://explorer.solana.com/address/${row.anchor}?cluster=devnet`) };
    }

    // The exact canonical bytes a mint references: the agreement, its plan and the plan's designs, each
    // checked against its CID (for pinning with the agent's own key).
    // Content before the mint (docs/blockchain-flows.md Flow 2): our server pins it, or, when it cannot
    // and UGT_PINATA_JWT is set, this agent pins it with that own key. A provider confirms each CID, or
    // nothing is signed.
    async function pinMintContent(agreementCid, content) {
        try {
            await index().pinForMint(agreementCid);
        } catch (error) {
            if (!env.UGT_PINATA_JWT) throw error;
            const objects = await mintContentObjects(agreementCid, content);
            await impl.pinWithPinata({ objects, jwt: env.UGT_PINATA_JWT, fetchImpl });
        }
    }

    // An EVM sponsor's mint: the agreement panel's EVM mint (chain/evm-agreement.js) with the agent's
    // EVM key on `chainId` (Base Sepolia by default), which must list the Agreement contract. `wei` is
    // the escrow execution requires; every input parcel is anchored in the chain's ParcelAnchor
    // registry before the create. The index records the record the chain holds.
    // `wei` comes capped (cappedWei).
    async function mintOnEvm({ agreementCid, content, wei, chainId, lamports }) {
        if (lamports !== undefined) throw new Error(`agreement ${agreementCid} has an EVM sponsor: give its escrow in wei, not lamports`);
        const required = wei ?? '0';
        if (content.rule?.electorate === 'investors' && required !== '0') {
            throw new Error('A crowdfunding agreement has no native execution escrow: mint it with wei "0". Its contributions are USDC the Agreement contract holds.');
        }
        const bridge = evmSigner(chainId ?? evmAgreement.DEFAULT_CHAIN_ID);
        if (!lensCore.isEvmAddress(bridge.contracts().Agreement)) throw new Error(`there is no Agreement contract on ${evmAgreement.chainName(bridge.chainId())} (chain ${bridge.chainId()})`);
        if (!lensCore.sameKey(content.sponsor, bridge.address)) {
            throw new Error(`agreement ${agreementCid} names sponsor ${content.sponsor}, not this agent's EVM wallet ${bridge.address}: only its sponsor can create its record`);
        }
        const lensIssue = agreementRecord.lensRuleError(content.rule);
        if (lensIssue) throw new Error(`agreement ${agreementCid}: ${lensIssue}`);
        await pinMintContent(agreementCid, content);
        const minted = await bridge.mint({
            agreement: evmAgreementModel({ cid: agreementCid, content }), required: BigInt(required), payout: bridge.address,
            onStatus: status => { if (status.state === 'anchoring') log(`${agreementCid}: anchored ${status.detail.done}/${status.detail.total} input parcels`); }
        });
        const recorded = await index().recordOnchain(agreementCid, evmAgreement.pointerOf(minted, minted.signature));
        return { agreementCid, ...minted, onchain: recorded.onchain ?? null };
    }

    async function mintContentObjects(agreementCid, content) {
        const plan = await companion.request(`/plans/${content.planCid}`);
        if (plan?.cid !== content.planCid || cidOfObject(plan.content) !== content.planCid) throw new Error(`plan ${content.planCid} of agreement ${agreementCid} could not be read as published`);
        const designs = await index().getDesigns(plan.content.designCids);
        const objects = [{ kind: 'agreement', cid: agreementCid, content }, { kind: 'plan', cid: plan.cid, content: plan.content },
            ...plan.content.designCids.map(cid => ({ kind: 'design', cid, content: designs.get(cid)?.content }))];
        return objects.map(object => {
            if (!object.content || cidOfObject(object.content) !== object.cid) throw new Error(`${object.kind} ${object.cid} of agreement ${agreementCid} could not be read as published`);
            return { kind: object.kind, cid: object.cid, bytes: canonicalBytes(object.content) };
        });
    }

    async function indexedAgreement(agreementCid) {
        const agreement = await index().getAgreement(agreementCid);
        if (!agreement) throw new Error(`agreement ${agreementCid} is not in the index; propose it first (ugt_propose_agreement)`);
        return agreement;
    }

    // A published property offer's chain step, as the offer panel takes it with a wallet: the offer as the
    // index serves it (the signer checks its CID and the chain account against its terms) and the index
    // write the panel makes after each confirmed transaction.
    async function offerStep(operation, cid, extra = {}) {
        const row = await companion.request(`/property-offers/${encodeURIComponent(cid)}`);
        const escrows = (operation === 'createOfferOnChain' && row?.content?.direction === 'buy')
            || (operation === 'commitOffer' && row?.content?.direction === 'sell');
        if (escrows) {
            assertOfferPriceUnderCap({
                currency: row.content.currency,
                price: row.content.price,
                maxUsdcPerAction,
                maxLamportsPerAction
            });
        }
        const { keypair, connection } = signer();
        const caps = escrows ? { maxUsdcAtomic: usdcToAtomic(maxUsdcPerAction), maxLamports: BigInt(maxLamportsPerAction) } : {};
        return impl[operation]({ connection, keypair, row: { cid: row.cid, content: row.content, onchain: row.onchain ?? null },
            recordOnchain: createOnchainRecorder({ apiBase, appOrigin, fetchImpl }), sendAndConfirm: impl.sendAndConfirmPolling, ...caps, ...extra });
    }

    // An indexed binding agreement, checked against its CID, with the chain account its sponsor and CID derive.
    // An agreement's chain side. An EVM sponsor's comes back as `evm`: the panel's model of it and the
    // agent's EVM bridge on the chain its index record names (minted first, ugt_mint_agreement).
    async function chainAgreement(agreementCid) {
        const agreement = verifiedRow(await indexedAgreement(agreementCid), agreementCid, 'agreement');
        if (lensCore.isEvmAddress(agreement.content?.sponsor)) {
            if (agreement.onchain?.chain !== 'evm') throw Object.assign(new Error(`agreement ${agreementCid} is not minted on an EVM chain yet (ugt_mint_agreement)`), { code: 'not-minted' });
            return { agreement, evm: { model: evmAgreementModel(agreement), bridge: evmSigner(agreement.onchain.chainId) } };
        }
        const sponsor = walletOf(agreement.content?.sponsor);
        if (!sponsor) throw new Error(`agreement ${agreementCid} names no sponsor wallet, so it has no chain account`);
        return { agreement, sponsor, account: agreementAccountOf(agreementCid, sponsor) };
    }

    // Which market a market tool means: an agreement's own by `agreementCid` (on its EVM chain, or the
    // Solana account its sponsor and CID derive), else a Solana `agreementAccount`'s. An EVM agreement
    // has one market (the agreement panel's market dialog), so it takes no marketAddress; it comes back
    // with the agent's EVM bridge and the market read now.
    async function marketTarget({ agreementAccount, agreementCid, marketAddress }) {
        if (Boolean(agreementAccount) === Boolean(agreementCid)) throw new Error('Give agreementCid, or a Solana agreementAccount, not both');
        if (agreementAccount) return { agreementAccount };
        const { account, evm } = await chainAgreement(agreementCid);
        if (!evm) return { agreementAccount: account };
        if (marketAddress) throw new Error(`agreement ${agreementCid} is on an EVM chain, where it has one market: omit marketAddress`);
        return { agreementCid, ...evm, state: await evm.bridge.marketState({ agreement: evm.model }) };
    }

    // An EVM agreement's market as the agreement panel's market dialog reads it, with the chance of YES
    // (percent, while it trades) and the positions of the agent's own EVM wallet where it has one; null
    // on a chain without agreement markets.
    async function evmMarketRead(reader, model) {
        const holder = mode === 'local' && String(env.UGT_AGENT_EVM_PRIVATE_KEY || '').trim() ? impl.agentEvmWallet(env).address : null;
        try {
            const state = await reader.marketState({ agreement: model, wallet: holder });
            return { ...state, chanceYes: evmMarketView.view(state, { nowSeconds: state.now }).chance };
        } catch (error) {
            if (error.code === 'no-markets') return null;
            throw error;
        }
    }

    // An EVM market action's answer: the agreement, its chain and key, the market and the bridge's result.
    const evmMarketAnswer = (target, result) => ({
        agreementCid: target.agreementCid, chain: 'evm', chainId: target.state.chainId, agreementAccount: target.state.account, market: target.state.market, ...result
    });

    // Buys `side` shares of an EVM agreement's market for at most `budget` USDC base units: as many as
    // the budget buys at lmsr.js prices, which never quote under the maker, with the budget as the bound.
    async function evmBuy(target, side, budget) {
        const { model, bridge, state } = target;
        // The bridge's own refusal (not opened yet, or trading has closed) for a market that does not trade.
        if (!state.tradable) await bridge.quoteMarket({ agreement: model, side, shares: 1n });
        const shares = evmMarketView.sharesForStake(state, side, budget);
        if (shares <= 0n) throw new Error(`amountUsdc buys no ${side} share at the current price`);
        return evmMarketAnswer(target, await bridge.tradeMarket({ agreement: model, side, shares, action: 'buy', limit: budget }));
    }

    // A minted apartment round (agreement panel, funding section): its index row, the account its sponsor
    // and CID derive, the Agreement account read from the chain, and whether it still takes listings and
    // reservations (Active and before its deadline).
    async function apartmentRound(agreementCid) {
        const { agreement, sponsor, account, evm } = await chainAgreement(agreementCid);
        if (evm) throw Object.assign(new Error(`agreement ${agreementCid} is on an EVM chain, where there are no apartment rounds`), { code: 'not-apartment-round' });
        if (!agreement.content.funding?.apartments) throw Object.assign(new Error(`agreement ${agreementCid} offers no apartments`), { code: 'not-apartment-round' });
        const { keypair, connection } = signer();
        const value = await impl.readAgreementAccount(connection, { cid: agreementCid, sponsor });
        if (!value) throw Object.assign(new Error(`agreement ${agreementCid} is not minted on the current agreement program`), { code: 'not-minted' });
        return { agreement, sponsor, account, value, keypair, connection, accepting: roundAccepting(value) };
    }
    const roundClosed = agreementCid => Object.assign(new Error(`The apartment round ${agreementCid} is closed: it is not Active on chain or its deadline has passed.`), { code: 'round-closed' });

    const companion = createMcpReadTools({ apiBase, appOrigin, fetchImpl });
    const drafts = createMcpDraftTools({ read: companion, appOrigin, resolveDraftReference, resolvePlan: value => namedPlanTools.resolvePlan(value) });
    const agreements = createMcpAgreementTools({ read: companion, drafts, appOrigin });
    function requirePublish(confirm) {
        if (confirm !== true) throw Object.assign(new Error('confirm must be true: publishing is public and permanent'), { code: 'confirmation-required' });
    }

    const agreementPlans = createMcpPlanTools({ read: companion, drafts, agreements, appOrigin, resolveDraftReference });
    const referenceInput = value => typeof value === 'string' || Boolean(value?.draftRef);
    const checkRevision = (cid, expectedCid, required) => {
        if (required && !expectedCid) throw Object.assign(new Error('Reference publication requires expectedCid from inspection.'), { code: 'expected-cid-required' });
        if (expectedCid && expectedCid !== cid) throw Object.assign(new Error('The supplied expectedCid does not match the resolved immutable revision.'), { code: 'revision-mismatch', field: 'expectedCid', currentCid: cid, expectedCid });
    };
    const verifiedRow = (row, cid, kind) => {
        if (!row || row.cid !== cid || !row.content || cidOfObject(row.content) !== cid) throw Object.assign(new Error(`Published ${kind} could not be read back with matching content`), { code: 'cid-mismatch' });
        return row;
    };
    function publicationError(error, state, tool, args) {
        const inspect = state.kind === 'design' ? { tool: 'ugt_inspect_design', arguments: { design: args.design } }
            : { tool: 'ugt_inspect_agreement', arguments: { plan: args.agreement } };
        const next = state.stage === 'resolve'
            ? { ...inspect, action: 'Inspect this reference and correct the reported fields. Confirm the exact returned CID before publication.' }
            : { tool, arguments: args, action: 'Retry this same confirmed immutable revision. The index will be checked before any publication write.' };
        return Object.assign(error, { code: error.code || 'publication-failed', cid: state.cid,
            stage: error.stage || state.stage, publishedCids: [...new Set([...state.publishedCids, ...(error.publishedCids || [])])],
            indexed: error.indexed ?? state.indexed, url: state.cid ? `${appOrigin}/${state.kind}s/${state.cid}` : null,
            next });
    }
    async function agreementSource(value, expectedCid) {
        if (!referenceInput(value)) {
            const artifact = value?.draftArtifact || value;
            const content = artifact.agreement || artifact.content || artifact;
            let plan = artifact.plan || (content.planCid ? await companion.request(`/plans/${content.planCid}`) : null);
            if (plan?.schema === 'plan/v1') plan = { cid: cidOfObject(plan), content: plan };
            if (plan?.content == null && plan?.plan) plan = { cid: plan.cid, content: plan.plan };
            return { ...publishedAgreement(content, plan), designs: artifact.designs || [], plan,
                designSources: artifact.designSources || {}, parcelSourceId: artifact.parcelSourceId };
        }
        if (!expectedCid) checkRevision(null, expectedCid, true);
        const reference = typeof value === 'string' ? value : value.draftRef;
        let cid = isCid(reference) ? reference : null;
        if (!cid) {
            try {
                const url = new URL(reference);
                if (url.origin === new URL(appOrigin).origin && /^\/agreements\/baf(?:krei|ybei)[a-z2-7]{52}\/?$/.test(url.pathname)) cid = url.pathname.split('/')[2];
            } catch { /* Private reference validation belongs to its server-side resolver. */ }
        }
        let artifact;
        if (cid) artifact = await companion.getAgreement({ agreementCid: cid });
        else {
            if (!resolveDraftReference) throw Object.assign(new Error('Private agreement references require their hosting server.'), { code: 'draft-reference-unavailable' });
            artifact = await resolveDraftReference(reference);
        }
        const content = artifact.agreement || artifact.content;
        let plan = artifact.plan || (content?.planCid ? await companion.request(`/plans/${content.planCid}`) : null);
        if (plan?.schema === 'plan/v1') plan = { cid: cidOfObject(plan), content: plan };
        if (plan?.content == null && plan?.plan) plan = { cid: plan.cid, content: plan.plan };
        const checked = publishedAgreement(content, plan);
        checkRevision(checked.cid, expectedCid, true);
        if ((cid && cid !== checked.cid) || (value?.cid && value.cid !== checked.cid) || (artifact.cid && artifact.cid !== checked.cid)) throw Object.assign(new Error('The agreement reference content differs from its CID.'), { code: 'cid-mismatch' });
        return { ...checked, plan, designs: artifact.designs || [], designSources: artifact.designSources || {}, parcelSourceId: artifact.parcelSourceId };
    }

    const actions = {
        async exportDraft({ draftRef }) {
            if (!resolveDraftReference) throw Object.assign(new Error('Use the exact draftArtifact returned by the local client.'), { code: 'draft-reference-unavailable' });
            const artifact = await resolveDraftReference(draftRef);
            return { cid: cidOfObject(artifact.design || artifact.plan || artifact.agreement), artifact, publication: 'private',
                next: trustedMetadata({ action: 'Save this exact artifact. Supply it as canonical input to restore the draft after its reference expires.' }) };
        },
        ...companion,
        ...createMcpNavigation({ read: companion }),
        ...createMcpVotingTools({ read: companion }),
        ...drafts,
        ...agreements,
        // With includeAvailability, an apartment round's states and counts by the browser's model
        // (ApartmentRound), over the API's chain inventory and the round's own chain status and deadline.
        async inspectAgreement(args = {}) {
            const result = await agreementPlans.inspectPlan(args);
            const availability = result.investorReview?.availability;
            if (availability?.status !== 'confirmed') return result;
            const chainAccount = await impl.readAgreementAccount(chain(), { cid: result.cid, sponsor: result.investorReview.payout });
            return { ...result, apartmentStats: roundStats({ funding: result.funding, units: availability.units, chainAccount }) };
        },
        editAgreement: agreementPlans.editAgreement,
        config: {
            apiBase,
            appOrigin,
            rpcUrl,
            cluster: 'solana-devnet',
            agreementProgram: AGREEMENT_PROGRAM_ID,
            liveActionsEnabled: live,
            keypairConfigured: Boolean(env.UGT_AGENT_KEYPAIR),
            evmKeyConfigured: Boolean(env.UGT_AGENT_EVM_PRIVATE_KEY),
            maxUsdcPerAction,
            maxLamportsPerAction,
            maxWeiPerAction,
            usdcMint: USDC_DEVNET
        },

        capabilities: createMcpDiscoveryTools({ read: companion, mode, appOrigin }).capabilities,

        getActivity: ({ limit = 100, actor, source, action } = {}) => readJson(
            fetchImpl,
            withQuery(apiBase, '/agent/activity', { limit, actor, source, action })
        ),

        listAgreements: async ({ city, design, parcel, author, limit = 20 } = {}) => {
            const result = await index().listAgreements({ city, design, parcel, author, limit });
            return { ...result, agreements: result.agreements.map(row => ({ ...row, previewUrl: `${appOrigin}/agreements/${row.cid}` })) };
        },
        async listChainAgreements({ limit = 20 } = {}) {
            const accounts = await chain().getProgramAccounts(new PublicKey(AGREEMENT_PROGRAM_ID), { commitment: 'confirmed', filters: [{ memcmp: { offset: 0, bytes: Buffer.from(agreementClient.ACCOUNT_DISCRIMINATORS.Agreement).toString('base64'), encoding: 'base64' } }] });
            return { agreements: accounts.slice(0, limit).map(row => {
                const value = agreementClient.readAgreement(row.account.data, row.pubkey.toBase58());
                if (!value || agreementAccountOf(value.cid, value.authority) !== value.address) throw new Error('Invalid agreement program account');
                return { ...value, previewUrl: `${appOrigin}/agreements/${value.cid}` };
            }), count: accounts.length, truncated: accounts.length > limit };
        },
        getChainAgreement: ({ agreementAccount }) => impl.readAgreementAccount(chain(), { account: agreementAccount }),
        // By `agreementCid` on the agreement's own chain, or on a Solana `agreementAccount`. An EVM
        // agreement's market closes at its deadline and only its sponsor opens it; what opening takes
        // (AgreementMarkets.fundingFor) stays within the per-action USDC cap.
        async openMarket({ agreementAccount, agreementCid, liquidityUsdc, closesAt, external, trustedAttester, confirm }) {
            requireLive(confirm);
            const target = await marketTarget({ agreementAccount, agreementCid });
            if (target.state) {
                if (closesAt !== undefined || external || trustedAttester) throw new Error(`agreement ${agreementCid} is on an EVM chain, where its one market closes at its deadline: closesAt, external and trustedAttester do not apply`);
                const b = usdcToAtomic(liquidityUsdc);
                if (b <= 0n) throw new Error('liquidityUsdc must be positive');
                const funding = evmMarketView.fundingFor(b);
                if (funding > usdcToAtomic(maxUsdcPerAction)) throw new Error(`opening with liquidity ${liquidityUsdc} USDC takes ${evmMarketView.formatUsdc(funding)} USDC, over UGT_MCP_MAX_USDC_PER_ACTION (${maxUsdcPerAction} USDC)`);
                return evmMarketAnswer(target, await target.bridge.openMarket({ agreement: target.model, b }));
            }
            agreementAccount = target.agreementAccount;
            if (!Number.isInteger(closesAt) || closesAt <= 0) throw new Error('closesAt (a Unix second) is required for a Solana market');
            const { keypair, connection } = signer();
            const publishRecipe = async (data, expectedCid) => {
                const response = await fetchImpl(apiBase + '/markets/recipes', { method: 'POST', signal: AbortSignal.timeout(30000),
                    headers: { 'Content-Type': 'application/json', Origin: appOrigin }, body: JSON.stringify(data) });
                if (!response.ok || (await response.json()).cid !== expectedCid) throw new Error('Could not publish the exact market recipe.');
            };
            return impl.openAgreementMarket({ connection, creatorKeypair: keypair, subject: agreementAccount, b: usdcToAtomic(liquidityUsdc),
                closesAt, external, trustedAttester, publishRecipe, maxSeedAtomic: usdcToAtomic(maxUsdcPerAction), sendAndConfirm: impl.sendAndConfirmPolling });
        },
        async betOnAccount({ agreementAccount, marketAddress, side, amountUsdc, confirm }) {
            requireLive(confirm);
            if (!['yes', 'no'].includes(side)) throw new Error('side must be yes or no');
            const amountAtomic = positiveAmount(amountUsdc, maxUsdcPerAction);
            const { keypair, connection } = signer();
            return impl.buyAgreementShares({ connection, ownerKeypair: keypair, subject: agreementAccount, marketAddress: selectedMarket(marketAddress), stakeMint: USDC_DEVNET, side: SIDE[side], amountAtomic, sendAndConfirm: impl.sendAndConfirmPolling });
        },

        // The index row, the chain account its sponsor and CID derive, and that account as the chain
        // holds it now (null until the sponsor mints it).
        // An EVM sponsor's agreement is read on the chain its index record names (null until minted).
        async getAgreement({ agreementCid } = {}) {
            const agreement = await indexedAgreement(agreementCid);
            if (lensCore.isEvmAddress(agreement.content?.sponsor) && agreement.content?.rule?.binding !== false) {
                const onchain = agreement.onchain?.chain === 'evm' ? agreement.onchain : null;
                const reader = onchain ? impl.createEvmAgentBridge({ wallet: null, chainId: onchain.chainId, env, log }) : null;
                const model = onchain ? evmAgreementModel(verifiedRow(agreement, agreementCid, 'agreement')) : null;
                const accountState = reader ? await reader.read(model) : null;
                const market = accountState ? await evmMarketRead(reader, model) : null;
                return { agreement, sponsor: agreement.content.sponsor, chain: 'evm', chainId: onchain?.chainId ?? null, account: onchain?.account ?? null, minted: Boolean(accountState), accountState, market, previewUrl: `${appOrigin}/agreements/${agreementCid}` };
            }
            const sponsor = walletOf(agreement.content?.sponsor);
            if (!sponsor || agreement.content?.rule?.binding === false) return { agreement, sponsor, account: null, minted: false, accountState: null, previewUrl: `${appOrigin}/agreements/${agreementCid}` };
            const accountState = await impl.readAgreementAccount(chain(), { cid: agreementCid, sponsor });
            return { agreement, sponsor, account: agreementAccountOf(agreementCid, sponsor), minted: Boolean(accountState), accountState, previewUrl: `${appOrigin}/agreements/${agreementCid}` };
        },

        getSupport: ({ agreementAccount } = {}) => readJson(
            fetchImpl,
            `${apiBase}/agent/pledges/${encodeURIComponent(agreementAccount)}`
        ),

        getOracleEvents: ({ agreementAccount, limit = 20 } = {}) => readJson(
            fetchImpl,
            withQuery(apiBase, '/oracle/events', { subject: agreementAccount, limit })
        ),

        async listAttesters({ kind } = {}) {
            const members = await impl.fetchLensMembers({ apiBase, fetchImpl });
            return { members: kind ? members.filter(member => member.kind === kind) : members };
        },

        // Challenge → sign with UGT_AGENT_KEYPAIR → POST /lens/ownership on the member's own service.
        // Signing a challenge moves nothing; only the x402 payment of a priced member needs the live gate.
        async requestOwnership({ serviceUrl, parcelUid, confirm } = {}) {
            await assertOwnershipServiceUrl(serviceUrl, {
                allowLocal: enabled(env.UGT_MCP_ALLOW_LOCAL_LENS),
                checkDns: fetchImpl === globalThis.fetch
            });
            const { secretKey } = signer();
            return impl.requestOwnershipAttestation({
                serviceUrl, parcelUid, secretKey, fetchImpl,
                pay: async ({ challenge, paymentId, url, init }) => {
                    requireLive(confirm);
                    assertChallengeUnderCap(challenge, maxUsdcPerAction, 'ownership attestation');
                    const { paidFetch } = await impl.createPaidClient({ secretKey, paymentId, rpcUrl, fetchImpl });
                    return paidFetch(url, init);
                }
            });
        },

        // Store private feedback through the same API as the human form.
        async submitFeedback({ kind = 'bug', message, pageUrl, reportId, confirm } = {}) {
            if (confirm !== true) throw Object.assign(new Error('confirm must be true to send feedback.'), { code: 'confirmation-required' });
            reportId ||= randomUUID();
            try { return await companion.request('/feedback', {}, { kind, message, pageUrl, reportId, source: 'mcp' }); }
            catch (error) {
                error.next = { action: 'Retry this report with the same reportId to avoid a duplicate.', tool: 'ugt_submit_feedback',
                    arguments: { kind, message, pageUrl, reportId, confirm: true } };
                throw error;
            }
        },

        // Index one design/v1 object. The index derives its binding (the parcels its site takes)
        // and answers the row.
        async publishDesign({ design, parcelSourceId = null, expectedCid, confirm } = {}) {
            requirePublish(confirm);
            const args = { design, parcelSourceId, ...(expectedCid ? { expectedCid } : {}), confirm };
            const state = { kind: 'design', cid: expectedCid || null, stage: 'resolve', publishedCids: [], indexed: false };
            try {
                const reference = referenceInput(design);
                if (reference && !expectedCid) checkRevision(null, expectedCid, true);
                const resolved = reference ? await drafts.resolveDesignSource(design) : null;
                const { content, cid } = publishedDesign(resolved ? resolved.content : design);
                state.cid = cid; checkRevision(cid, expectedCid, reference);
                parcelSourceId ||= resolved?.parcelSourceId || null;
                state.stage = 'lookup';
                const existing = await index().getDesign(cid);
                if (existing) {
                    verifiedRow(existing, cid, 'design'); state.indexed = true;
                    return { cid, created: false, row: existing, publication: 'published', url: `${appOrigin}/designs/${cid}`, previewUrl: `${appOrigin}/designs/${cid}` };
                }
                state.stage = 'index-design';
                const published = await index().publishDesign(content, { parcelSourceId });
                if (published.cid !== cid) throw Object.assign(new Error(`the index filed design ${published.cid}, not ${cid}`), { code: 'cid-mismatch' });
                state.publishedCids.push(cid); state.indexed = true; state.stage = 'readback';
                const row = verifiedRow(await index().getDesign(cid), cid, 'design');
                return { cid, created: published.created, row, publication: 'published', url: `${appOrigin}/designs/${cid}`, previewUrl: `${appOrigin}/designs/${cid}` };
            } catch (error) { throw publicationError(error, state, 'ugt_publish_design', args); }
        },

        async proposeAgreement({ agreement, designs = [], expectedCid, confirm } = {}) {
            requirePublish(confirm);
            const args = { agreement, designs, ...(expectedCid ? { expectedCid } : {}), confirm };
            const state = { kind: 'agreement', cid: expectedCid || null, stage: 'resolve', publishedCids: [], indexed: false };
            try {
                const source = await agreementSource(agreement, expectedCid), { content, cid } = source;
                state.cid = cid; checkRevision(cid, expectedCid, referenceInput(agreement));
                const plan = source.plan;
                if (!plan || cidOfObject(plan.content) !== plan.cid || plan.cid !== content.planCid) throw Object.assign(new Error('The agreement plan does not match its plan CID.'), { code: 'plan-cid-mismatch' });
                const linked = new Set(plan.content.designCids);
                const carried = [];
                const crowdfunding = content.rule?.electorate === 'investors';
                const client = index();
                for (const input of [...source.designs, ...designs]) {
                    const bytes = input?.untrusted?.design || input?.untrusted?.content || input?.design || input?.content || input;
                    const memberCid = isCid(input) ? input : bytes?.schema === DESIGN_SCHEMA ? cidOfObject(bytes) : null;
                    if (input?.cid && memberCid && input.cid !== memberCid) throw new Error('The supplied design differs from its claimed CID.');
                    const indexed = crowdfunding && memberCid ? await client.getDesign(memberCid) : null;
                    const resolved = indexed ? verifiedRow(indexed, memberCid, 'design') : await drafts.resolveDesignSource(input);
                    const row = indexed ? { cid: memberCid, content: resolved.content } : publishedDesign(resolved.content, 'carried design');
                    if (!linked.has(row.cid)) throw new Error(`design ${row.cid} is carried, but the agreement does not link it`);
                    if (carried.some(entry => entry.cid === row.cid)) throw new Error('a design is carried twice');
                    const parcelSourceId = resolved.parcelSourceId || input?.parcelSourceId || source.designSources?.[row.cid] || null;
                    if (crowdfunding && !indexed && !parcelSourceId) {
                        throw Object.assign(new Error(`Design ${row.cid} needs an explicit parcelSourceId before this investor agreement can index it.`), {
                            code: 'parcel-source-required', field: 'parcelSourceId',
                            next: { tool: 'ugt_list_sources', arguments: { city: resolved.content.city, abstraction: 'parcels' }, action: 'Choose the source used for this design, then retry with that parcelSourceId.' }
                        });
                    }
                    carried.push(crowdfunding && parcelSourceId ? { ...row, parcelSourceId } : row);
                }
                state.stage = 'lookup';
                const existing = await client.getAgreement(cid);
                let row, created;
                if (existing) { row = verifiedRow(existing, cid, 'agreement'); created = false; state.indexed = true; }
                else {
                    // Carried designs are indexed with the agreement, in one transaction.
                    state.stage = 'index-agreement';
                    const published = await client.publishAgreement(content, { plan, designs: carried });
                    if (published.cid !== cid) throw Object.assign(new Error(`the index filed agreement ${published.cid}, not ${cid}`), { code: 'cid-mismatch' });
                    state.publishedCids.push(cid); state.indexed = true; state.stage = 'readback';
                    row = verifiedRow(await client.getAgreement(cid), cid, 'agreement'); created = published.created;
                }
                const sponsor = content.sponsor ?? null;
                return { cid, created, carried: carried.map(entry => entry.cid), sponsor,
                    account: sponsor ? agreementAccountOf(cid, sponsor) : null, row, publication: 'published',
                    url: `${appOrigin}/agreements/${cid}`, previewUrl: `${appOrigin}/agreements/${cid}`,
                    approvalUrl: content.rule.binding && sponsor ? `${appOrigin}/agreements/${cid}?act=mint` : null,
                    investorReview: content.rule.electorate === 'investors' ? {
                        contract: content.funding?.contract?.name ?? null,
                        targetUsdcAtomic: content.funding?.targetUsdcAtomic ?? null,
                        action: content.funding?.apartments
                            ? 'Review the unit drawing and contract. The developer’s lens must qualify the buyer before they deposit USDC to reserve that apartment.'
                            : 'Review the attached immutable contract before any investor donation.'
                    } : null };
            } catch (error) { throw publicationError(error, state, 'ugt_propose_agreement', args); }
        },

        // Create the agreement's account as its sponsor and fund the escrow to `lamports` (also the escrow
        // execution requires), then record the account in the index. Repeating it creates nothing twice.
        // Binding owners and investor crowdfunding agreements use the same agreement account. Polls do not.
        // An agreement whose sponsor is an EVM address is minted on an EVM chain (mintOnEvm, `wei` and
        // `chainId`); a Solana sponsor's on devnet with `lamports`.
        async mintAgreement({ agreementCid, lamports, wei, chainId, confirm } = {}) {
            requireLive(confirm);
            // The caps refuse before anything is read.
            const requiredLamports = lamports === undefined ? undefined : cappedLamports(lamports, 'lamports', maxLamportsPerAction);
            const requiredWei = wei === undefined ? undefined : cappedWei(wei, 'wei', maxWeiPerAction);
            const { content } = await indexedAgreement(agreementCid);
            if (cidOfObject(content) !== agreementCid) throw new Error(`indexed agreement ${agreementCid} does not match its content hash; refusing to mint`);
            if (!['owners', 'investors'].includes(content.rule?.electorate) || content.rule?.binding !== true) {
                throw new Error(`agreement ${agreementCid} is a non-binding ${content.rule?.electorate ?? 'unknown'} vote: it is a poll in the index and is never minted`);
            }
            if (lensCore.isEvmAddress(content.sponsor)) return mintOnEvm({ agreementCid, content, wei: requiredWei, chainId, lamports });
            if (wei !== undefined || chainId !== undefined) throw new Error(`agreement ${agreementCid} has a Solana sponsor: give its escrow in lamports; wei and chainId are for an EVM sponsor`);
            const required = requiredLamports ?? cappedLamports(lamports, 'lamports', maxLamportsPerAction);
            if (content.rule?.electorate === 'investors' && required !== '0') {
                throw new Error('A crowdfunding agreement has no native execution escrow: mint it with lamports "0". Investor USDC stays in the donation escrow.');
            }
            const { keypair, connection } = signer();
            const self = keypair.publicKey.toBase58();
            if (content.sponsor !== self) {
                throw new Error(`agreement ${agreementCid} names sponsor ${content.sponsor ?? 'none'}, not this agent's wallet ${self}: only its sponsor can create its account`);
            }
            // The lens set and threshold are frozen at mint; any key may be a member, this agent's own included
            // (the people who enter the agreement judge its lens). Crowdfunding also commits its devnet USDC
            // target, which the program confirms itself (confirm_funding).
            const lensIssue = agreementRecord.lensRuleError(content.rule);
            if (lensIssue) throw new Error(`agreement ${agreementCid}: ${lensIssue}`);
            await pinMintContent(agreementCid, content);
            // Every input parcel anchored before the account exists (docs/blockchain-flows.md Flow 3), as the
            // agreement panel's Mint does; anchored ones cost nothing, an id that cannot seed one is reported.
            const anchors = await anchorTargetsSigned((content.inputs?.parcels || []).map(parcel => parcel.parcelId));
            const minted = await impl.mintAgreement({
                connection, sponsorKeypair: keypair, cid: agreementCid, ...mintTermsOf(content), deadline: content.deadline ?? null,
                lamports: required, openGround: Number(content.inputs?.openGroundM2) > 0,
                sendAndConfirm: impl.sendAndConfirmPolling
            });
            const recorded = await index().recordOnchain(agreementCid, {
                chain: 'solana', cluster: AGREEMENT_CLUSTER, account: minted.account, signature: minted.createSignature
            });
            return { ...minted, onchain: recorded.onchain ?? null, inputAnchors: { parcels: anchors.parcels, skipped: anchors.skipped } };
        },

        // Top the escrow up to `targetLamports` as the sponsor; a target already held signs nothing.
        // On an EVM chain the target is `targetWei`, and only the shortfall is sent.
        async fundAgreement({ agreementCid, targetLamports, targetWei, confirm } = {}) {
            requireLive(confirm);
            if (targetWei !== undefined) {
                const target = BigInt(cappedWei(targetWei, 'targetWei', maxWeiPerAction));
                const { evm } = await chainAgreement(agreementCid);
                if (!evm) throw new Error(`agreement ${agreementCid} has a Solana sponsor: give targetLamports`);
                const held = (await evm.bridge.read(evm.model))?.escrowWei ?? 0n;
                if (held >= target) return { agreementCid, signature: null, escrowWei: String(held), fundedWei: '0' };
                const funded = await evm.bridge.fund({ agreement: evm.model, amount: target - held });
                const escrowWei = (await evm.bridge.read(evm.model))?.escrowWei ?? 0n;
                return { agreementCid, ...funded, escrowWei: String(escrowWei), fundedWei: String(escrowWei - held) };
            }
            const target = cappedLamports(targetLamports, 'targetLamports', maxLamportsPerAction);
            const { keypair, connection } = signer();
            return impl.fundAgreement({
                connection, sponsorKeypair: keypair, cid: agreementCid, targetLamports: target,
                sendAndConfirm: impl.sendAndConfirmPolling
            });
        },

        // Stake devnet USDC on whether the agreement executes: its market's subject is the agreement's
        // account (PDA of its sponsor and CID), which must be minted, Active and before its deadline.
        async betOnAgreement({ agreementCid, marketAddress, side, amountUsdc, confirm } = {}) {
            requireLive(confirm);
            const normalizedSide = String(side || '').toLowerCase();
            if (!(normalizedSide in SIDE)) throw new Error('side must be yes or no');
            const amountAtomic = positiveAmount(amountUsdc, maxUsdcPerAction);
            const { content } = await indexedAgreement(agreementCid);
            const sponsor = walletOf(content?.sponsor);
            if (lensCore.isEvmAddress(content?.sponsor)) return { side: normalizedSide, amountUsdc, ...await evmBuy(await marketTarget({ agreementCid, marketAddress }), normalizedSide, amountAtomic) };
            if (!sponsor) throw new Error(`agreement ${agreementCid} names no sponsor wallet, so it has no chain account to bet on`);
            const { keypair, connection } = signer();
            const state = await impl.readAgreementAccount(connection, { cid: agreementCid, sponsor });
            if (!state) throw new Error(`agreement ${agreementCid} is not minted yet; its sponsor mints it first (ugt_mint_agreement)`);
            const result = await impl.buyAgreementShares({
                connection, ownerKeypair: keypair, subject: state.address, marketAddress: selectedMarket(marketAddress),
                stakeMint: USDC_DEVNET, side: SIDE[normalizedSide], amountAtomic,
                sendAndConfirm: impl.sendAndConfirmPolling
            });
            return { agreementCid, agreementAccount: state.address, side: normalizedSide, amountUsdc, ...result };
        },
        buyAgreementSharesOnAgreement(args = {}) { return this.betOnAgreement(args); },

        async sellAgreementSharesOnAgreement({ agreementCid, marketAddress, side, shares, confirm } = {}) {
            requireLive(confirm);
            const normalizedSide = String(side || '').toLowerCase();
            if (!(normalizedSide in SIDE)) throw new Error('side must be yes or no');
            const sharesAtomic = usdcToAtomic(shares);
            if (sharesAtomic <= 0n) throw new Error('shares must be positive');
            const { content } = await indexedAgreement(agreementCid);
            const sponsor = walletOf(content?.sponsor);
            if (lensCore.isEvmAddress(content?.sponsor)) {
                // The maker's quote now is the least the sale must return.
                const target = await marketTarget({ agreementCid, marketAddress });
                const quote = await target.bridge.quoteMarket({ agreement: target.model, side: normalizedSide, shares: sharesAtomic, action: 'sell' });
                return { side: normalizedSide, ...evmMarketAnswer(target, await target.bridge.tradeMarket({ agreement: target.model, side: normalizedSide, shares: sharesAtomic, action: 'sell', limit: quote.amount })) };
            }
            if (!sponsor) throw new Error(`agreement ${agreementCid} names no sponsor wallet, so it has no chain account to trade`);
            const { keypair, connection } = signer();
            const state = await impl.readAgreementAccount(connection, { cid: agreementCid, sponsor });
            if (!state) throw new Error('The agreement must be minted to sell shares.');
            const result = await impl.sellAgreementShares({ connection, ownerKeypair: keypair, subject: state.address, marketAddress: selectedMarket(marketAddress),
                stakeMint: USDC_DEVNET, side: SIDE[normalizedSide], sharesAtomic, sendAndConfirm: impl.sendAndConfirmPolling });
            return { agreementCid, agreementAccount: state.address, side: normalizedSide, shares, ...result };
        },

        inspectVerifiedFact: ({ agreementAccount, marketAccount } = {}) => impl.fetchOracleFactChallenge({
            baseUrl: apiBase, subject: agreementAccount, marketAccount, fetchImpl
        }),

        async buyVerifiedFact({ agreementAccount, marketAccount, confirm } = {}) {
            requireLive(confirm);
            const challenge = await impl.fetchOracleFactChallenge({
                baseUrl: apiBase, subject: agreementAccount, marketAccount, fetchImpl
            });
            assertChallengeUnderCap(challenge, maxUsdcPerAction, 'verified fact');
            const { secretKey } = signer();
            const { payerAddress, paidFetch } = await impl.createOracleFactClient({ secretKey, rpcUrl, fetchImpl });
            const result = await impl.buyOracleFact({ baseUrl: apiBase, subject: agreementAccount, marketAccount, paidFetch });
            return { payerAddress, ...result };
        },

        async pledge({ agreementAccount, amountUsdc, confirm } = {}) {
            requireLive(confirm);
            const amountAtomic = positiveAmount(amountUsdc, maxUsdcPerAction);
            const { keypair, connection } = signer();
            return impl.ensurePledgeBookAndSet({
                connection, pledgerKeypair: keypair, subject: agreementAccount, amountAtomic,
                sendAndConfirm: impl.sendAndConfirmPolling
            });
        },

        async donate({ agreementAccount, amountUsdc, operationId, confirm } = {}) {
            requireLive(confirm);
            const amountAtomic = positiveAmount(amountUsdc, maxUsdcPerAction);
            const { keypair, connection } = signer();
            // Ordinary agreement donations remain chain-only. When the subject decodes as a
            // published crowdfunding agreement, however, bind the spend to its immutable terms
            // before creating the USDC escrow position.
            const account = await impl.readAgreementAccount(connection, { account: agreementAccount });
            if (!account) throw new Error('The agreement must be minted before it can receive a contribution.');
            const indexed = await index().getAgreement(account.cid);
            if (indexed) {
                const { content } = verifiedRow(indexed, account.cid, 'agreement');
                if (content.rule?.electorate === 'investors') {
                    const expectedDeadline = Math.floor(Date.parse(content.deadline) / 1000);
                    if (account.status !== AGREEMENT_STATUS.active || account.deadline < Math.floor(Date.now() / 1000)) {
                        throw new Error(`Crowdfunding agreement ${account.cid} is closed or past its deadline.`);
                    }
                    if (agreementAccount !== agreementAccountOf(account.cid, content.sponsor) || account.authority !== content.sponsor
                        || account.payout !== content.sponsor || account.deadline !== expectedDeadline
                        || !sameMintTerms(account, mintTermsOf(content))
                        || account.openGround !== false || account.requiredLamports !== 0n) {
                        throw new Error(`Crowdfunding agreement ${account.cid} account terms differ from its published terms.`);
                    }
                }
            }
            return impl.ensureDonationEscrowAndDonate({
                connection, donorKeypair: keypair, subject: agreementAccount, amountAtomic,
                operationId, sendAndConfirm: impl.sendAndConfirmPolling
            });
        },

        async refundDonation({ agreementAccount, operationId, confirm } = {}) {
            requireLive(confirm);
            const { keypair, connection } = signer();
            return impl.refundDonation({
                connection, donorKeypair: keypair, subject: agreementAccount, operationId,
                sendAndConfirm: impl.sendAndConfirmPolling
            });
        },

        async voidPledge({ agreementAccount, pledger, confirm } = {}) {
            requireLive(confirm);
            const { keypair, connection } = signer();
            return impl.voidPledge({
                connection, feePayerKeypair: keypair, subject: agreementAccount, pledger,
                sendAndConfirm: impl.sendAndConfirmPolling
            });
        },

        async revokePledge({ agreementAccount, confirm } = {}) {
            requireLive(confirm);
            const { keypair, connection } = signer();
            return impl.revokePledge({
                connection, pledgerKeypair: keypair, subject: agreementAccount,
                sendAndConfirm: impl.sendAndConfirmPolling
            });
        },

        // Record that a crowdfunding target is met (confirm_funding). Permissionless: this wallet pays the fee.
        async confirmFunding({ agreementAccount, confirm } = {}) {
            requireLive(confirm);
            const { keypair, connection } = signer();
            return impl.confirmFunding({
                connection, payerKeypair: keypair, subject: agreementAccount,
                sendAndConfirm: impl.sendAndConfirmPolling
            });
        },

        async releaseDonations({ agreementAccount, confirm } = {}) {
            requireLive(confirm);
            const { keypair, connection } = signer();
            return impl.releaseDonations({
                connection, releaserKeypair: keypair, subject: agreementAccount,
                sendAndConfirm: impl.sendAndConfirmPolling
            });
        },

        async fulfillPledge({ agreementAccount, confirm } = {}) {
            requireLive(confirm);
            const { keypair, connection } = signer();
            return impl.fulfillPledge({
                connection, pledgerKeypair: keypair, subject: agreementAccount,
                sendAndConfirm: impl.sendAndConfirmPolling
            });
        },

        // An EVM agreement's market settles from the agreement's chain status (expiring it first past its
        // deadline), with no evidence.
        async resolve({ agreementAccount, agreementCid, marketAddress, evidence = [], confirm } = {}) {
            requireLive(confirm);
            const target = await marketTarget({ agreementAccount, agreementCid, marketAddress });
            if (target.state) {
                if (evidence.length) throw new Error(`agreement ${agreementCid} is on an EVM chain, whose market settles from the agreement's status: evidence does not apply`);
                return evmMarketAnswer(target, await target.bridge.settleMarket({ agreement: target.model }));
            }
            const { keypair, connection } = signer();
            return impl.resolveAgreementMarket({
                connection, resolverKeypair: keypair, subject: target.agreementAccount, marketAddress: selectedMarket(marketAddress), evidence,
                sendAndConfirm: impl.sendAndConfirmPolling
            });
        },

        // An EVM market pays both of the wallet's sides at once, so it takes no side.
        async claim({ agreementAccount, agreementCid, marketAddress, side, confirm } = {}) {
            requireLive(confirm);
            const target = await marketTarget({ agreementAccount, agreementCid, marketAddress });
            if (target.state) return evmMarketAnswer(target, await target.bridge.redeemMarket({ agreement: target.model }));
            const { keypair, connection } = signer();
            return impl.claimAgreementMarket({
                connection, claimerKeypair: keypair, subject: target.agreementAccount, marketAddress: selectedMarket(marketAddress), side,
                sendAndConfirm: impl.sendAndConfirmPolling
            });
        },

        // ---- an agreement's chain steps a person takes in the agreement panel ----------------------
        // Execute (permissionless): the satisfied, funded agreement pays its escrow to its payout.
        async executeAgreement({ agreementCid, confirm } = {}) {
            requireLive(confirm);
            const { account, evm } = await chainAgreement(agreementCid);
            if (evm) return { agreementCid, ...await evm.bridge.execute({ agreement: evm.model }) };
            const { keypair, connection } = signer();
            return { agreementCid, account, ...await impl.executeAgreement({ connection, payerKeypair: keypair, account, sendAndConfirm: impl.sendAndConfirmPolling }) };
        },

        // Expire (permissionless) after the deadline: the escrow returns to the sponsor.
        async expireAgreement({ agreementCid, confirm } = {}) {
            requireLive(confirm);
            const { account, evm } = await chainAgreement(agreementCid);
            if (evm) return { agreementCid, ...await evm.bridge.expire({ agreement: evm.model }) };
            const { keypair, connection } = signer();
            return { agreementCid, account, ...await impl.expireAgreement({ connection, signerKeypair: keypair, account, sendAndConfirm: impl.sendAndConfirmPolling }) };
        },

        // Cancel, as the sponsor, before the lens's decision is recorded.
        async cancelAgreement({ agreementCid, confirm } = {}) {
            requireLive(confirm);
            const { sponsor, evm } = await chainAgreement(agreementCid);
            if (evm) return { agreementCid, ...await evm.bridge.cancel({ agreement: evm.model }) };
            const { keypair, connection } = signer();
            if (keypair.publicKey.toBase58() !== sponsor) throw new Error(`only agreement ${agreementCid}'s sponsor ${sponsor} can cancel it, not this agent's wallet ${keypair.publicKey.toBase58()}`);
            return { agreementCid, ...await impl.cancelAgreement({ connection, sponsorKeypair: keypair, cid: agreementCid, sendAndConfirm: impl.sendAndConfirmPolling }) };
        },

        // The agent's key is one of the agreement's lens members: state its decision, as "Confirm as lens
        // member" does in the agreement panel. Owner agreements count the relayed signed decisions first.
        async confirmAsLensMember({ agreementCid, confirm } = {}) {
            requireLive(confirm);
            const { agreement, evm } = await chainAgreement(agreementCid);
            // On an EVM chain: one EAS attestation, which the contract records (and executes on).
            if (evm) return { agreementCid, ...await evm.bridge.confirmAsMember({ agreement: evm.model }) };
            const receipts = agreement.content.rule?.electorate === 'investors' ? null
                : (await companion.request(`/agreements/${agreementCid}/decisions`)).decisions;
            const { keypair, connection } = signer();
            return { agreementCid, ...await impl.confirmAsLensMember({ connection, memberKeypair: keypair, agreement, receipts, sendAndConfirm: impl.sendAndConfirmPolling }) };
        },

        // Record (permissionless) a lens member's AgreementDecision-v1 attestation already on Solana.
        async recordLensDecision({ agreementCid, attestation, confirm } = {}) {
            requireLive(confirm);
            const { account, evm } = await chainAgreement(agreementCid);
            if (evm) throw new Error(`agreement ${agreementCid} is on an EVM chain, where the Agreement contract records each EAS decision as it is attested: there is nothing to record`);
            const { keypair, connection } = signer();
            return { agreementCid, account, ...await impl.recordAgreementDecision({ connection, payerKeypair: keypair, account, attestation, sendAndConfirm: impl.sendAndConfirmPolling }) };
        },

        // Take back this wallet's contributions to a cancelled or expired agreement (apartment deposits included).
        async refundContributions({ agreementCid, confirm } = {}) {
            requireLive(confirm);
            const { agreement, evm } = await chainAgreement(agreementCid);
            if (evm) return { agreementCid, ...await evm.bridge.refundDonations({ agreement: evm.model }) };
            const { keypair, connection } = signer();
            return { agreementCid, ...await impl.refundContributions({ connection, donorKeypair: keypair, agreement, sendAndConfirm: impl.sendAndConfirmPolling }) };
        },

        // ---- an apartment round's listing and reservation (the funding section's) -------------------------
        // As the round's developer (its sponsor): list every unit not yet listed; the first listing opens
        // the round's USDC escrow. Everything listed already is a replay.
        async listApartments({ agreementCid, confirm } = {}) {
            requireLive(confirm);
            const { agreement, sponsor, account, keypair, connection, accepting } = await apartmentRound(agreementCid);
            const developer = keypair.publicKey.toBase58();
            if (developer !== sponsor) throw Object.assign(new Error(`only the round's developer ${sponsor} lists its apartments, not this agent's wallet ${developer}`), { code: 'developer-required' });
            if (!accepting) {
                const rows = await impl.readRoundInventory(connection, { account, content: agreement.content });
                if (rows.some(row => row.status === 'unlisted')) throw roundClosed(agreementCid);
            }
            return { agreementCid, account, ...await impl.listApartments({ connection, developerKeypair: keypair, account, content: agreement.content, sendAndConfirm: impl.sendAndConfirmPolling }) };
        },

        // As a buyer: read this wallet's qualification for the unit from the round's lens members, then
        // pay the unit's deposit and reserve it in one transaction. A unit this wallet holds is a replay.
        async reserveApartment({ agreementCid, unitId, confirm } = {}) {
            requireLive(confirm);
            const { agreement, sponsor, account, value, keypair, connection, accepting } = await apartmentRound(agreementCid);
            const { content } = agreement;
            const buyer = keypair.publicKey.toBase58();
            const offer = (await impl.readRoundInventory(connection, { account, content })).find(row => row.unitId === unitId);
            if (!offer) throw Object.assign(new Error(`unit ${unitId} is not offered by agreement ${agreementCid}`), { code: 'unknown-unit' });
            const reserve = qualification => impl.reserveApartment({ connection, buyerKeypair: keypair, account, content, unitId, qualification, sendAndConfirm: impl.sendAndConfirmPolling });
            if (offer.status === 'reserved' && offer.buyer === buyer) return { agreementCid, account, unitId, ...await reserve(null) };
            if (!accepting) throw roundClosed(agreementCid);
            if (offer.status !== 'available') throw Object.assign(new Error(`unit ${unitId} is ${offer.status}, not available`), { code: 'unit-unavailable' });
            if (BigInt(offer.deposit) > usdcToAtomic(maxUsdcPerAction)) {
                throw new Error(`unit ${unitId}'s deposit (${agreementRecord.formatUsdc(BigInt(offer.deposit))} USDC) exceeds UGT_MCP_MAX_USDC_PER_ACTION (${maxUsdcPerAction} USDC)`);
            }
            const members = await impl.fetchLensMembers({ apiBase, fetchImpl });
            const qualification = await impl.apartmentQualification({ cid: agreementCid, sponsor, lenses: value.lenses, members, offer, buyer, fetchImpl });
            return { agreementCid, account, unitId, qualification: qualification.address, ...await reserve(qualification) };
        },

        // Anchor parcels on parcel_nft as the parcel panel's "Mint anchor" does: the same anchor id
        // (ParcelAnchor.anchorIdOf), the parcel's page on UGT_APP_ORIGIN as its URI, several anchors per
        // transaction, existing ones skipped. An id that cannot seed an anchor is reported in `skipped`.
        // On an EVM chain (`chainId`) the anchors go into that chain's ParcelAnchor registry.
        async anchorParcels({ city, parcelSourceId, parcelIds, chainId, confirm } = {}) {
            requireLive(confirm);
            const { features } = await companion.parcels({ city, parcelSourceId, parcelIds });
            const anchorIds = features.map(feature => {
                const anchorId = parcelAnchor.anchorIdOf(feature);
                if (!anchorId) throw new Error(`parcel ${feature.id ?? '(no id)'} has no anchor id`);
                return anchorId;
            });
            if (chainId !== undefined) {
                const bridge = evmSigner(chainId);
                if (!lensCore.isEvmAddress(bridge.contracts().ParcelAnchor)) throw new Error(`there is no parcel anchor registry on ${evmAgreement.chainName(chainId)} (chain ${bridge.chainId()})`);
                return bridge.anchor({ parcelIds: anchorIds });
            }
            return anchorTargetsSigned(anchorIds);
        },

        // ---- a published property offer's chain steps (the offer panel's) -------------------------------
        async mintPropertyOffer({ cid, confirm } = {}) { requireLive(confirm); return offerStep('createOfferOnChain', cid); },
        async takePropertyOffer({ cid, lens, payouts, confirm } = {}) { requireLive(confirm); return offerStep('commitOffer', cid, { lens, payouts }); },
        async confirmPropertyOffer({ cid, role, holding, confirm } = {}) { requireLive(confirm); return offerStep('confirmOffer', cid, { role, holding }); },
        async executePropertyOffer({ cid, confirm } = {}) { requireLive(confirm); return offerStep('executeOffer', cid); },
        async cancelPropertyOffer({ cid, confirm } = {}) { requireLive(confirm); return offerStep('cancelOffer', cid); },
        async expirePropertyOffer({ cid, confirm } = {}) { requireLive(confirm); return offerStep('expireOffer', cid); },
        // As a lens member: state who first holds a plot or a flat (PropertyHolding-v1).
        async stateHolding({ asset, city, holder, basis, evidence, confirm } = {}) {
            requireLive(confirm);
            const { keypair, connection } = signer();
            return impl.stateHolding({ connection, keypair, asset, city, holder, basis, evidence, sendAndConfirm: impl.sendAndConfirmPolling });
        },

        // The market's opener takes back what its resolved market's payouts leave of the LMSR seed
        // (reclaim_seed), as the bet dialog's "Take back my stake" does for a wallet.
        // On an EVM chain the sponsor takes back what the maker holds beyond the winners' payouts, once.
        async reclaimSeed({ agreementAccount, agreementCid, marketAddress, confirm } = {}) {
            requireLive(confirm);
            const target = await marketTarget({ agreementAccount, agreementCid, marketAddress });
            if (target.state) return evmMarketAnswer(target, await target.bridge.reclaimMarket({ agreement: target.model }));
            const { keypair, connection } = signer();
            return impl.reclaimAgreementMarketSeed({
                connection, creatorKeypair: keypair, subject: target.agreementAccount, marketAddress: selectedMarket(marketAddress),
                sendAndConfirm: impl.sendAndConfirmPolling
            });
        },

        async resolveExternal({ recipeHash, attestation, confirm } = {}) {
            requireLive(confirm);
            const { keypair, connection } = signer();
            return impl.resolveExternalMarket({
                connection, resolverKeypair: keypair, recipeHash, attestation,
                sendAndConfirm: impl.sendAndConfirmPolling
            });
        },

        async claimExternal({ recipeHash, side, confirm } = {}) {
            requireLive(confirm);
            const { keypair, connection } = signer();
            return impl.claimExternalMarket({
                connection, claimerKeypair: keypair, recipeHash, side,
                sendAndConfirm: impl.sendAndConfirmPolling
            });
        }
    };
    const namedPlanTools = createMcpNamedPlanTools({ read: companion, drafts, appOrigin, resolveDraftReference,
        publishDesign: args => actions.publishDesign(args) });
    agreements.setPlanResolver(namedPlanTools.resolvePlan);
    Object.assign(actions, namedPlanTools);
    Object.assign(actions, createMcpAssetTools({ read: companion, drafts, plans: actions, appOrigin, apiBase, fetchImpl, resolveDraftReference }));
    // Every authored design is placed in the agent's working plan, its applied map (docs/agent-working-plan.md).
    // The result keeps the design's own fields and adds the plan revision, the placement and its consequences.
    // What each placed design covers of the streets, tracks and buildings already there (mcp-covers.js).
    const coversOf = createCoverReader({ read: companion });
    const placing = (method, beforeOf = () => null) => {
        const author = actions[method];
        return async ({ plan, displace = false, replaceDesignCid = null, ...args }) => {
            if (replaceDesignCid != null) {
                if (!plan) throw Object.assign(new Error('Replacing a design needs its current working plan.'), {
                    code: 'replace-plan-required', next: { tool: 'ugt_inspect_plan', action: 'Inspect the current plan and use its draftRef.' }
                });
                const current = await namedPlanTools.resolvePlan(plan);
                if (!current.designs.some(row => row.cid === replaceDesignCid)) throw Object.assign(new Error('The replacement target is not a member of this working-plan revision.'), {
                    code: 'replace-design-not-found', next: { tool: 'ugt_inspect_plan', action: 'Inspect the current plan and retry with an exact current design CID.' }
                });
            }
            const drafted = await author({ ...args, plan });
            const rows = drafted.designs || [drafted];
            const placed = await namedPlanTools.placeDesigns({ plan, displace, replaceDesignCid,
                designs: rows.map(row => ({ cid: row.cid, content: row.design, parcelSourceId: row.parcelSourceId,
                    before: replaceDesignCid || beforeOf(row, args) })) });
            // Joining the plan's roads can revise the placed design itself; its preview follows the placed revision.
            const final = placed.placement.status === 'placed'
                ? await Promise.all(rows.map((row, index) => placed.designs[index].cid === row.cid ? row
                    : drafts.designResult(placed.designs[index].content, row.parcelSourceId)))
                : rows;
            // Junctions are the plan's now: neighbours revised by this placement are in consequences.junctions.
            const own = ({ changes, revisedCorridors, ...row }) => row;
            const { designs, ...rest } = own(drafted);
            const covers = placed.placement.status === 'placed' ? await coversOf(final.map((row, index) => ({ cid: row.cid, content: row.design, before: placed.revised[index] }))) : new Map();
            const covering = row => ({ ...own(row), ...(covers.has(row.cid) ? { covers: covers.get(row.cid) } : {}) });
            return { ...(designs ? { ...rest, designs: final.map(covering) } : covering(final[0])),
                plan: placed.plan, placement: placed.placement, consequences: placed.consequences };
        };
    };
    for (const method of ['draftRoad', 'draftTrack', 'draftStation', 'draftBuilding', 'draftSpace', 'draftParcelLayout', 'draftUrbanRule', 'importDesign']) actions[method] = placing(method);
    actions.editDesign = placing('editDesign', (_row, args) => args.expectedCid);
    actions.modifyDesign = placing('modifyDesign', row => row.design.origin?.cid || null);
    actions.editPlan = async args => {
        const result = await namedPlanTools.editPlan(args);
        const changed = new Map(result.changes.filter(change => change.afterCid).map(change => [change.afterCid, change.beforeCid]));
        const members = changed.size ? (await namedPlanTools.resolvePlan(args.plan)).designs : [];
        const covers = await coversOf(result.designs.filter(row => changed.has(row.cid))
            .map(row => ({ cid: row.cid, content: row.content, before: members.find(member => member.cid === changed.get(row.cid))?.content })));
        return { ...result, changes: result.changes.map(change => covers.has(change.afterCid) ? { ...change, covers: covers.get(change.afterCid) } : change) };
    };
    Object.assign(actions, createMcpValidationTools({ read: companion, drafts, plans: actions }));
    // Crowdfunding progress under ugt_compare's backing, read from the chain (funding-progress.js).
    const readFunding = agreements => require('../../frontend/js/solana/funding-progress.js').readProgress(agreements, {
        connectionFor: async () => chain(), web3: require('@solana/web3.js'), agreementClient, record: agreementRecord,
        pledgeClient: require('../../frontend/js/solana/pledge-client.js').configure({ web3: require('@solana/web3.js') }) });
    actions.compare = createMcpComparison({ read: companion, resolveDesign: drafts.resolveDesign, plans: actions, appOrigin, resolveDraftReference, readFunding,
        existingFacts: impl.existingFacts });
    return actions;
}
