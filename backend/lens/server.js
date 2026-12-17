// HTTP face of the reference lens member: status, challenge, x402-priced ownership attestation,
// operator-only agreement decisions (on Solana through SAS, on an EVM chain through EAS) and market evidence, the list of issued attestations and, with a
// rights registry, the signed rights/authority facts for abstract agreement approval. Every refusal the
// member can make (unknown parcel, wrong signature, missing source time, a rule not met) happens before
// anything is paid for or issued.

import { timingSafeEqual, createHash } from 'node:crypto';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { PublicKey } from '@solana/web3.js';
import { createRequire } from 'node:module';
import { ethers } from 'ethers';
import { createEvmAgreementChain, onchainFromEvmRecord } from '../agreements/onchain-evm.js';
import { isCid } from '../cid.js';
import { LENS_SCHEMA_KINDS } from '../oracle/lens-schemas.js';
import { countAgreementDecisions, planAgreementDecision, refuseCrowdfunding } from './agreement-decision.js';
import { LensError, lensLog } from './errors.js';
import { systemClock } from './member.js';
import { planApartmentReservationQualification } from './apartment-reservation-qualification.js';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { LENS_OWNERSHIP_PATH, describePricing } from './pricing.js';

const LensCore = createRequire(import.meta.url)('../../frontend/js/lens-core.js');

export const OPERATOR_TOKEN_HEADER = 'x-lens-operator-token';
export const APPROVAL_PATH_PREFIX = '/lens/approval/';

function isPubkey(value) {
    try {
        return typeof value === 'string' && new PublicKey(value).toBase58() === value;
    } catch {
        return false;
    }
}

function requireString(body, name) {
    const value = body?.[name];
    if (typeof value !== 'string' || !value.trim()) throw new LensError(400, 'bad_request', `${name} is required`);
    return value.trim();
}

// Unix seconds only. An ISO date without a zone would be read as UTC midnight, the very shift the
// evidence adapters avoid by reading source dates in the source's own time zone.
function unixSecondsOf(body, name) {
    const value = body?.[name];
    if (!Number.isSafeInteger(value)) throw new LensError(400, 'bad_request', `${name} must be Unix seconds (an integer)`);
    return value;
}

// Hash-committed text is passed on byte for byte, never trimmed; the member refuses padded text.
function exactString(body, name) {
    const value = body?.[name];
    if (typeof value !== 'string' || !value.trim()) throw new LensError(400, 'bad_request', `${name} is required`);
    return value;
}

function tokensEqual(a, b) {
    const digest = value => createHash('sha256').update(String(value)).digest();
    return timingSafeEqual(digest(a), digest(b));
}

function requireOperator(req, operatorToken, refusal) {
    if (!operatorToken) throw new LensError(503, 'operator_not_configured', 'LENS_OPERATOR_TOKEN is not set on this lens member');
    const supplied = req.get(OPERATOR_TOKEN_HEADER);
    if (!supplied || !tokensEqual(supplied, operatorToken)) throw new LensError(401, 'operator_only', refusal);
}

function publicRecord(record) {
    const { reused, ...rest } = record;
    return rest;
}

const wrap = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

// One Agreement-contract reader per EVM chain, made when a chain's agreement is first decided.
function cachedEvmAgreementChain() {
    const chains = new Map();
    return chainId => {
        if (!chains.has(chainId)) chains.set(chainId, createEvmAgreementChain({ chainId }));
        return chains.get(chainId);
    };
}

/**
 * @param {{ member: ReturnType<import('./member.js').createLensMember>, pricing: object, operatorToken?: string|null,
 *   approvalAttester?: ReturnType<import('./approval.js').createApprovalAttester>|null,
 *   agreements?: { load(cid: string): Promise<object|null>, decisions(cid: string): Promise<object[]> }|null,
 *   evmAgreementChain?: (chainId: string) => ReturnType<import('../agreements/onchain-evm.js').createEvmAgreementChain>,
 *   clock?: { nowSeconds(): number } }} options
 *   agreements reads the agreement index: an agreement as GET /agreements/:cid serves it, and the owner
 *   decisions its relay admitted (lens/run.mjs builds it over DATABASE_URL); without it agreement
 *   decisions answer 503. evmAgreementChain reads an EVM chain's Agreement contract (one reader per chain
 *   over EVM_RPC_URL_<chainId> by default).
 */
export function createLensMemberApp({ member, pricing, operatorToken = null, corsOrigin = '*', approvalAttester = null, agreements = null, fundingChain = null,
    evmAgreementChain = cachedEvmAgreementChain(), clock = systemClock }) {
    if (!member) throw new Error('createLensMemberApp: member is required');
    if (!pricing) throw new Error('createLensMemberApp: pricing is required');
    // One member, one key per chain: approval facts must be signed by the keys agreements list in their lens.
    if (approvalAttester && (approvalAttester.addresses.solana !== (member.authority ?? null) || approvalAttester.addresses.evm !== (member.evmAddress ?? null))) {
        throw new Error(`createLensMemberApp: approval attester signs as ${JSON.stringify(approvalAttester.addresses)} but the member's keys are ${JSON.stringify({ solana: member.authority ?? null, evm: member.evmAddress ?? null })}`);
    }
    const identity = member.identity;
    const app = express();
    app.set('trust proxy', 1);
    app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
    const keyByIp = req => ipKeyGenerator(req.ip || req.socket?.remoteAddress || '127.0.0.1');
    const challengeLimiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: keyByIp });
    // A lens member is a public service: owners call it from any site's browser and agents from
    // anywhere, so CORS is open by default (no credentials). Response headers are exposed so an
    // x402 402 challenge and the attestation headers reach browser clients.
    app.use(cors({ origin: corsOrigin, methods: ['GET', 'POST', 'OPTIONS'], credentials: false, exposedHeaders: '*' }));
    // An approval context carries the agreement's whole rights snapshot (the browser caps uploads at 1 MiB).
    const smallJson = express.json({ limit: '32kb' });
    const approvalJson = express.json({ limit: '2mb' });
    app.use((req, res, next) => (req.path.startsWith(APPROVAL_PATH_PREFIX) ? approvalJson : smallJson)(req, res, next));
    app.use((req, res, next) => {
        const started = Date.now();
        res.on('finish', () => lensLog(`${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - started} ms)`));
        next();
    });

    app.get('/lens/status', wrap(async (_req, res) => {
        res.json({
            ...(await member.status()),
            pricing: { ownership: describePricing(pricing) },
            approval: approvalAttester ? await approvalAttester.status() : null,
            decisions: { operatorToken: Boolean(operatorToken), agreementIndex: Boolean(agreements) }
        });
    }));

    app.post('/lens/challenge', challengeLimiter, wrap(async (req, res) => {
        const parcelUid = requireString(req.body, 'parcelUid');
        const owner = requireString(req.body, 'owner');
        if (!isPubkey(owner)) throw new LensError(400, 'bad_request', 'owner must be a base58 public key');
        res.status(201).json(await identity.issueChallenge({ parcelUid, owner }));
    }));

    // Free prechecks: body, wallet signature over the challenge, the member's own plan (unknown
    // parcel, missing source time, inconsistent registry). An owner already attested gets the stored
    // record back without paying twice.
    const ownershipPrecheck = wrap(async (req, res, next) => {
        const parcelUid = requireString(req.body, 'parcelUid');
        const owner = requireString(req.body, 'owner');
        const signature = requireString(req.body, 'signature');
        const challenge = requireString(req.body, 'challenge');
        if (!isPubkey(owner)) throw new LensError(400, 'bad_request', 'owner must be a base58 public key');
        await identity.verifyOwner({ parcelUid, owner, signature, challenge });
        const plan = await member.planOwnership({ parcelUid, owner });
        if (plan.existing) {
            identity.consume(challenge);
            return res.status(200).json({ ...publicRecord(plan.existing), reused: true, pricing: describePricing(pricing) });
        }
        req.lensOwnership = { parcelUid, owner, challenge };
        next();
    });

    const ownershipPricing = pricing.enabled
        ? pricing.gate
        : pricing.mode === 'dry-run'
            ? (_req, _res, next) => next()
            : (_req, res) => res.status(503).json({ error: 'Paid ownership attestations are not configured on this lens member.', missing: pricing.missing ?? [] });

    app.post(LENS_OWNERSHIP_PATH, ownershipPrecheck, ownershipPricing, wrap(async (req, res) => {
        if (pricing.enabled && !req.lensPayment?.transaction) {
            // Fail closed: the gate did not stamp a settlement.
            return res.status(402).json({ error: 'Payment was not settled for this request.' });
        }
        const { parcelUid, owner, challenge } = req.lensOwnership;
        const record = await member.attestOwnership({ parcelUid, owner, payment: req.lensPayment ?? null });
        identity.consume(challenge);
        res.status(record.reused ? 200 : 201).json({ ...publicRecord(record), reused: record.reused, pricing: describePricing(pricing) });
    }));

    // AgreementDecision-v1 `satisfied` for an indexed agreement (programs/agreement/README.md).
    // Operator-only, and the operator supplies nothing but the CID: whether the rule is met comes from
    // the published rule and its owner receipts. A decision already issued for the agreement is final
    // here as on chain: asked again it is answered as stored. A crowdfunding agreement is refused
    // (409 funding_checked_on_chain): the program confirms its target itself. An agreement sponsored by
    // an EVM wallet is decided on its chain (decideOnEvm).
    // → 201 issued, 200 already issued (`reused`), each with the tally.
    app.post('/lens/agreements/:cid/decision', wrap(async (req, res) => {
        requireOperator(req, operatorToken, 'agreement decisions require the operator token');
        if (!agreements) throw new LensError(503, 'agreements_not_configured', 'this lens member has no agreement index (it reads it through DATABASE_URL)');
        const cid = String(req.params.cid || '');
        if (!isCid(cid)) throw new LensError(400, 'bad_request', 'cid must be an agreement CID (bafkrei…)');
        const agreement = await agreements.load(cid);
        if (!agreement) throw new LensError(404, 'agreement_not_found', `agreement ${cid} is not in the index`);
        if (LensCore.keyFamily(agreement.content?.sponsor) === 'evm') return decideOnEvm(agreement, res);
        if (!member.authority) throw new LensError(503, 'solana_not_configured', 'this lens member has no Solana key, so it cannot decide agreements on Solana');
        const count = agreement.content?.rule?.electorate === 'investors' ? null
            : countAgreementDecisions(agreement, await agreements.decisions(cid));
        const sponsor = agreement.content?.sponsor;
        const existing = count && typeof sponsor === 'string' ? await member.findDecision({ agreementCid: cid, sponsor }) : null;
        if (existing) return res.status(200).json({ ...publicRecord(existing), reused: true, tally: count.tally, counted: count.counted.length });
        const plan = planAgreementDecision({ agreement, count, lensKey: member.authority, nowSeconds: clock.nowSeconds() });
        const record = await member.attestDecision(plan.fields);
        res.status(record.reused ? 200 : 201).json({ ...publicRecord(record), reused: record.reused, tally: plan.tally, counted: plan.counted });
    }));

    // An EVM agreement is decided on its chain: the member's EAS attestation is its confirmation on the
    // Agreement contract, so the agreement must be minted, and the rule is judged against the record read
    // from the chain now (not the index's copy) at the chain's own time, which the contract checks too.
    async function decideOnEvm(agreement, res) {
        const { cid } = agreement;
        if (!member.evmAddress) throw new LensError(503, 'evm_not_configured', 'this lens member has no EVM key (LENS_EVM_PRIVATE_KEY), so it cannot decide agreements on an EVM chain');
        const onchain = agreement.onchain;
        if (onchain?.chain !== 'evm') throw new LensError(409, 'agreement_not_minted', 'an agreement sponsored by an EVM wallet is decided on its chain: the member confirms it on the Agreement contract once it is minted');
        refuseCrowdfunding(agreement.content);
        const sponsor = ethers.getAddress(agreement.content.sponsor);
        const count = countAgreementDecisions(agreement, await agreements.decisions(cid));
        const existing = await member.findDecision({ agreementCid: cid, sponsor });
        if (existing) return res.status(200).json({ ...publicRecord(existing), reused: true, tally: count.tally, counted: count.counted.length });
        let chain;
        try {
            chain = evmAgreementChain(onchain.chainId);
        } catch (error) {
            if (error?.code === 'unsupported-chain' || error?.code === 'no-rpc') throw new LensError(409, 'unsupported_chain', error.message);
            throw error;
        }
        if (chain.contract !== onchain.contract) throw new LensError(409, 'agreement_contract_retired', `the agreement is recorded at ${onchain.contract}; ${chain.name}'s Agreement contract is ${chain.contract}`);
        const read = await chain.readAccount(onchain.account);
        const account = read.account;
        if (!account || account.cid !== cid || !LensCore.sameKey(account.authority, sponsor)) {
            throw new LensError(422, 'invalid_agreement_account', `${chain.name} holds no agreement ${onchain.account} of ${cid} sponsored by ${sponsor}`);
        }
        if (account.lensConfirmed.some(key => LensCore.sameKey(key, member.evmAddress))) {
            throw new LensError(409, 'member_confirmed', `this member's address ${member.evmAddress} has already confirmed the agreement on ${chain.name}`);
        }
        const chainNow = await chain.blockTime(read.slot);
        if (!Number.isSafeInteger(chainNow)) throw new LensError(503, 'chain_time_unavailable', `${chain.name} did not report the time of block ${read.slot}`);
        const fresh = onchainFromEvmRecord(account, { chainId: chain.chainId, contract: chain.contract, observedAt: null, observedSlot: read.slot });
        const plan = planAgreementDecision({ agreement: { ...agreement, status: fresh.status, onchain: fresh }, count, lensKey: member.evmAddress, nowSeconds: chainNow });
        const record = await member.attestEvmDecision({ chainId: chain.chainId, fields: { ...plan.fields, sponsor } });
        res.status(201).json({ ...publicRecord(record), reused: false, tally: plan.tally, counted: plan.counted });
    }

    async function apartmentQualification(cid, unitId, buyer) {
        if (!agreements || !fundingChain) throw new LensError(503, 'agreements_not_configured', 'This lens has no agreement funding reader.');
        if (!member.authority) throw new LensError(503, 'solana_not_configured', 'apartment rounds are Solana-only and this lens member has no Solana key');
        if (!isCid(cid) || typeof unitId !== 'string' || !unitId || !isPubkey(buyer)) throw new LensError(400, 'bad_request', 'cid, unitId and buyer are required.');
        const agreement = await agreements.load(cid);
        if (!agreement) throw new LensError(404, 'agreement_not_found', `agreement ${cid} is not in the index`);
        return planApartmentReservationQualification({ agreement, unitId, buyer, lensKey: member.authority, nowSeconds: clock.nowSeconds(), chain: fundingChain });
    }

    app.post('/lens/agreements/:cid/apartments/:unitId/qualify', rateLimit({ windowMs: 60000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: keyByIp }), wrap(async (req, res) => {
        requireOperator(req, operatorToken, 'Only this lens operator can qualify an apartment counterparty.');
        if (!req.body || Object.keys(req.body).length !== 1 || !isPubkey(req.body.buyer)) throw new LensError(400, 'bad_request', 'Supply exactly one buyer wallet.');
        const fields = await apartmentQualification(req.params.cid, req.params.unitId, req.body.buyer);
        const existing = await member.findPropertyOfferQualification(fields);
        const record = existing || await member.attestPropertyOfferDecision({ ...fields, counterpartyQualified: 1, sourceObservedAt: clock.nowSeconds() });
        res.status(existing || record.reused ? 200 : 201).json({ ...publicRecord(record), reused: Boolean(existing || record.reused) });
    }));

    app.get('/lens/agreements/:cid/apartments/:unitId/qualification', rateLimit({ windowMs: 60000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: keyByIp }), wrap(async (req, res) => {
        const fields = await apartmentQualification(req.params.cid, req.params.unitId, req.query.buyer);
        const record = await member.findPropertyOfferQualification(fields);
        if (!record) throw new LensError(409, 'qualification_pending', 'The selected lens has yet to qualify this counterparty for these terms.');
        res.json({ ...publicRecord(record), reused: true });
    }));

    // Operator-only, like agreement decisions: the operator runs a source adapter
    // (scripts/check-permit-evidence.mjs for the DBI permits dataset) and posts the fact it found for the recipe.
    app.post('/lens/market-evidence', wrap(async (req, res) => {
        requireOperator(req, operatorToken, 'market evidence requires the operator token');
        const recipe = { recipeHash: exactString(req.body, 'recipeHash'), subject: exactString(req.body, 'subject') };
        const fact = {
            value: exactString(req.body, 'value'),
            eventTime: unixSecondsOf(req.body, 'eventTime'),
            sourceObservedAt: unixSecondsOf(req.body, 'sourceObservedAt'),
            sourceRef: exactString(req.body, 'sourceRef')
        };
        const record = await member.issueMarketEvidence({ recipe, fact });
        res.status(record.reused ? 200 : 201).json({ ...publicRecord(record), reused: record.reused });
    }));

    // Abstract agreement approval (backend/lens/approval.js): free, signed off-chain facts, checked
    // against the member's registry as it reads at the request (approval.js registry sources).
    const attester = () => {
        if (!approvalAttester) throw new LensError(503, 'approval_not_configured', 'this lens member has no registry for agreement approval');
        return approvalAttester;
    };
    app.post(`${APPROVAL_PATH_PREFIX}rights`, wrap(async (req, res) => {
        res.status(201).json({ rights: await attester().attestRights(req.body) });
    }));
    app.post(`${APPROVAL_PATH_PREFIX}challenge`, challengeLimiter, wrap(async (req, res) => {
        res.status(201).json(await attester().issueChallenge({ wallet: req.body?.wallet, contextHash: req.body?.contextHash, member: req.body?.member ?? null }));
    }));
    app.post(`${APPROVAL_PATH_PREFIX}authority`, wrap(async (req, res) => {
        res.status(201).json(await attester().attestAuthority(req.body || {}));
    }));

    app.get('/lens/attestations', wrap(async (req, res) => {
        const text = name => (typeof req.query[name] === 'string' && req.query[name].trim() ? req.query[name].trim() : null);
        const kind = text('kind');
        const address = text('address');
        if (kind && !LENS_SCHEMA_KINDS.includes(kind)) throw new LensError(400, 'bad_request', `kind must be one of ${LENS_SCHEMA_KINDS.join(', ')}`);
        const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 200, 1), 500);
        const attestations = await member.listAttestations({
            address, parcelUid: text('parcelUid'), agreementCid: text('agreementCid'), owner: text('owner'), recipeHash: text('recipeHash'), kind, limit
        });
        res.json({ attestations: attestations.map(publicRecord) });
    }));

    // eslint-disable-next-line no-unused-vars
    app.use((error, req, res, _next) => {
        if (error instanceof LensError) {
            lensLog(`${req.method} ${req.originalUrl} refused: ${error.code} ${error.message}`);
            return res.status(error.status).json({ ...(error.details || {}), error: error.code, message: error.message });
        }
        if (error?.type === 'entity.parse.failed') return res.status(400).json({ error: 'bad_request', message: 'body is not valid JSON' });
        if (error?.type === 'entity.too.large') return res.status(413).json({ error: 'payload_too_large', message: 'request body is too large' });
        console.error(`[${new Date().toISOString()}] [lens-member] ${req.method} ${req.originalUrl} failed:`, error);
        return res.status(500).json({ error: 'internal_error', message: error.message });
    });
    return app;
}
