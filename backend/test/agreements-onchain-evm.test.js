// The EVM side of the agreement index (agreements/onchain-evm.js): the Agreement key an agreement's
// sponsor and CID derive, the chain's contracts from addresses.json, the `onchain` record of a decoded
// Record; POST /agreements/:cid/onchain with an EVM pointer over a fake chain (201 first record, 200
// refresh, every refusal before anything is written, an investor round's immutable terms); and the
// real reader against the Agreement contract on a local anvil chain (skipped without anvil and the
// forge build, helpers/evm-anvil.js).
import { createRequire } from 'node:module';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { Keypair } from '@solana/web3.js';
import { createMockPool } from './helpers/mock-pool.js';
import { createContentApp } from './helpers/create-app.js';
import { agreementContent, agreementRow, cidOf, designContent } from './helpers/content-fixtures.js';
import { anvilSkipReason, startAgreementChain } from './helpers/evm-anvil.js';
import {
    EVM_MOVING_FIELDS, createEvmAgreementChain, evmAgreementConfig, evmAgreementKeyOf, evmOnchainMoved, evmParcelAnchorRegistries, isEvmTransactionHash,
    onchainFromEvmRecord, refreshEvmOnchain
} from '../agreements/onchain-evm.js';

const require = createRequire(import.meta.url);
const { ethers } = require('ethers');
const Evm = require('../../frontend/js/chain/evm-agreement.js');

const address = byte => ethers.getAddress(`0x${byte.repeat(20)}`);
const SPONSOR = address('a1');
const STRANGER = address('b2');
const LENS = address('c3');
const PAYOUT = address('d4');
const CONTRACT = address('e5');
const EAS = address('f6');
const USDC = address('17');
const SCHEMA = `0x${'28'.repeat(32)}`;
const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;
const ZERO_HASH = `0x${'0'.repeat(64)}`;
const TX = `0x${'12'.repeat(32)}`;
const TX_2 = `0x${'34'.repeat(32)}`;
const BOOK = { 84532: { Agreement: CONTRACT, EAS, AgreementDecisionSchema: SCHEMA, USDC } };
const NOW = Date.parse('2026-12-18T08:00:00.000Z');
const DEADLINE = Math.floor(Date.parse('2027-01-01T00:00:00.000Z') / 1000);
const EXECUTED_AT = Math.floor(Date.parse('2026-12-18T07:30:00.000Z') / 1000);

const park = designContent();
const content = agreementContent([park], { sponsor: SPONSOR, deadline: '2027-01-01T00:00:00.000Z' });
const CID = cidOf(content);
const KEY = evmAgreementKeyOf(CID, SPONSOR);

// A Record as Agreement.get returns it, decoded as the reader decodes it: active and pending unless
// the fields say otherwise.
const recordOf = (overrides = {}, key = KEY) => Evm.decodeRecord({
    sponsor: SPONSOR, payout: PAYOUT, deadline: DEADLINE, createdAt: DEADLINE - 86_400 * 10, requiredWei: 1000n, escrowWei: 1000n,
    status: 0, decision: 0, openGround: false, lensThreshold: 1, lensConfirmed: 0, decisionAttestedAt: 0, decisionObservedAt: 0,
    decisionAttestation: ZERO_HASH, executedAt: 0, fundingToken: ZERO_ADDRESS, requiredFunding: 0n, contributed: 0n, fundingMet: false,
    fundingMetAt: 0, planCidHash: ZERO_HASH, cid: CID, lenses: [LENS], ...overrides
}, key);
const executed = { status: 1, decision: 1, lensConfirmed: 1, escrowWei: 0n, executedAt: EXECUTED_AT, decisionAttestation: `0x${'99'.repeat(32)}` };

describe('the Agreement key and contracts of an EVM chain', () => {
    it('is keyOf(sponsor, cid) = keccak256(abi.encode(sponsor, cid)), whatever the address case', () => {
        expect(KEY).toBe(ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['address', 'string'], [SPONSOR, CID])));
        expect(evmAgreementKeyOf(CID, SPONSOR.toLowerCase())).toBe(KEY);
        expect(evmAgreementKeyOf(CID, STRANGER)).not.toBe(KEY);
        for (const sponsor of [null, '', Keypair.generate().publicKey.toBase58(), '0x12']) expect(evmAgreementKeyOf(CID, sponsor), String(sponsor)).toBeNull();
    });

    it('takes the contracts from addresses.json and the RPC from EVM_RPC_URL_<chainId>, refusing a chain without an Agreement', () => {
        expect(evmAgreementConfig('0x14a34', { env: {}, addressBook: BOOK })).toEqual({
            chainId: '84532', name: 'Base Sepolia', rpcUrl: 'https://sepolia.base.org', contract: CONTRACT, eas: EAS, decisionSchema: SCHEMA, usdc: USDC
        });
        expect(evmAgreementConfig(84532, { env: { EVM_RPC_URL_84532: 'https://rpc.example' }, addressBook: BOOK }).rpcUrl).toBe('https://rpc.example');
        for (const chainId of ['1', 'base', '', '11155111']) {
            expect(() => evmAgreementConfig(chainId, { env: {}, addressBook: BOOK }), chainId).toThrow(expect.objectContaining({ code: 'unsupported-chain' }));
        }
        expect(() => evmAgreementConfig('999', { env: {}, addressBook: { 999: BOOK[84532] } })).toThrow(expect.objectContaining({ code: 'no-rpc' }));
        // The shipped address book lists Base Sepolia's Agreement and no Ethereum Sepolia one.
        const shipped = require('../../frontend/contracts/addresses.json');
        expect(evmAgreementConfig('84532', { env: {} })).toMatchObject({ chainId: '84532', contract: shipped[84532].Agreement, usdc: shipped[84532].USDC });
        expect(() => evmAgreementConfig('11155111', { env: {} })).toThrow(expect.objectContaining({ code: 'unsupported-chain' }));
    });

    it('lists the ParcelAnchor registries addresses.json names, checksummed, by chain id', () => {
        const registry = '0xacacacacacacacacacacacacacacacacacacacac';
        expect(evmParcelAnchorRegistries({ addressBook: { 84532: { ParcelAnchor: registry }, 31337: { ParcelAnchor: registry }, 11155111: { Agreement: CONTRACT }, solana: { ParcelAnchor: registry } } })).toEqual([
            { chainId: '31337', chain: 'eip155:31337', name: 'Local chain', registry: ethers.getAddress(registry) },
            { chainId: '84532', chain: 'eip155:84532', name: 'Base Sepolia', registry: ethers.getAddress(registry) }
        ]);
        // The shipped address book lists the registry deployed on Base Sepolia.
        const shipped = require('../../frontend/contracts/addresses.json');
        expect(evmParcelAnchorRegistries()).toEqual([{ chainId: '84532', chain: 'eip155:84532', name: 'Base Sepolia', registry: ethers.getAddress(shipped[84532].ParcelAnchor) }]);
    });

    it('takes a transaction hash only as 0x and 64 hex digits', () => {
        expect(isEvmTransactionHash(TX)).toBe(true);
        for (const value of [null, KEY.slice(0, 40), `${TX}00`, '5'.repeat(88)]) expect(isEvmTransactionHash(value), String(value)).toBe(false);
    });
});

describe('the onchain record of a decoded Record', () => {
    it('spells the contract\'s codes, keeps wei and USDC exact as text and times as the chain\'s own', () => {
        const record = recordOf({ ...executed, requiredWei: 2n ** 255n });
        expect(onchainFromEvmRecord(record, { chainId: '84532', contract: CONTRACT, observedAt: '2026-12-18T08:00:00.000Z', observedSlot: 700, signature: TX })).toEqual({
            chain: 'evm', chainId: '84532', contract: CONTRACT, account: KEY, sponsor: SPONSOR, lenses: [LENS], lensThreshold: 1, lensConfirmed: [LENS],
            fundingToken: null, requiredFunding: '0', contributed: '0', fundingMet: false, status: 'executed', decision: 'satisfied',
            deadline: '2027-01-01T00:00:00.000Z', requiredWei: String(2n ** 255n), escrowWei: '0', executedAt: '2026-12-18T07:30:00.000Z',
            observedAt: '2026-12-18T08:00:00.000Z', observedSlot: 700, signature: TX
        });
        expect(onchainFromEvmRecord(recordOf(), { chainId: '84532', contract: CONTRACT, observedAt: 'x', observedSlot: 1 })).not.toHaveProperty('signature');
        expect(() => onchainFromEvmRecord(recordOf({ status: 7 }), { chainId: '84532', contract: CONTRACT })).toThrow(/unknown code/);
    });

    it('takes only what the contract moves from a later observation', () => {
        const stored = { ...onchainFromEvmRecord(recordOf(), { chainId: '84532', contract: CONTRACT, observedAt: 'a', observedSlot: 1 }), signature: TX, endedAt: null };
        const fresh = onchainFromEvmRecord(recordOf({ ...executed, lenses: [STRANGER], payout: STRANGER }), { chainId: '84532', contract: CONTRACT, observedAt: 'b', observedSlot: 2 });
        const next = refreshEvmOnchain(stored, fresh);
        for (const field of EVM_MOVING_FIELDS) expect(next[field], field).toEqual(fresh[field]);
        expect(next).toMatchObject({ lenses: [LENS], signature: TX, endedAt: null });
        expect(evmOnchainMoved(stored, fresh)).toBe(true);
        expect(evmOnchainMoved(stored, { ...stored, observedSlot: 9 })).toBe(false);
        expect(evmOnchainMoved(stored, { ...stored, contributed: '5' })).toBe(true);
    });
});

// ---- the route ---------------------------------------------------------------------------------------

const ONE = /FROM consensus\.agreement WHERE cid = \$1/;
const UPDATE = /UPDATE consensus\.agreement/;

// The index holding `rows`; its UPDATE keeps the observedSlot guard of writeOnchain.
function indexPool(rows) {
    const pool = createMockPool();
    const byCid = new Map(rows.map(row => [row.cid, structuredClone(row)]));
    pool.answer(ONE, (sql, params) => ({ rows: byCid.has(params[0]) ? [structuredClone(byCid.get(params[0]))] : [] }));
    pool.answer(UPDATE, (sql, params) => {
        const row = byCid.get(params[0]);
        if (!row || !(row.onchain === null || (row.onchain.observedSlot ?? 0) <= Number(params[2]))) return { rows: [], rowCount: 0 };
        row.onchain = JSON.parse(params[1]);
        return { rows: [], rowCount: 1 };
    });
    return { pool, byCid };
}

// The chain object the route reads through: `records` maps a key to its decoded Record (absent = none),
// `receipts` a transaction hash to what transactionTouches answers (absent = not found).
function fakeChain({ records = new Map(), receipts = new Map(), block = 700, readError = null } = {}) {
    const calls = { reads: [], receipts: [] };
    return {
        calls, records, receipts, block, family: 'evm', chainId: '84532', name: 'Base Sepolia', contract: CONTRACT, usdc: USDC,
        async readAccount(key) {
            calls.reads.push(key);
            if (readError) throw readError;
            const account = this.records.get(key) ?? null;
            return { address: key, slot: this.block, account, problem: account ? null : 'missing' };
        },
        async transactionTouches(hash, key) {
            calls.receipts.push([hash, key]);
            return this.receipts.get(hash) ?? 'not-found';
        }
    };
}

function appFor(rows, chain, { evmAgreementChain } = {}) {
    const { pool, byCid } = indexPool(rows);
    const app = createContentApp(pool, {
        thumbnailQueue: { enqueue: vi.fn() }, baseUrl: 'https://api.example', now: () => NOW,
        agreementChain: () => { throw new Error('the Solana reader is not read for an EVM agreement'); },
        // The real config refuses chains the book does not list; the fake answers for Base Sepolia.
        evmAgreementChain: evmAgreementChain || (chainId => { evmAgreementConfig(chainId, { env: {}, addressBook: BOOK }); return chain; })
    });
    return { app, pool, byCid };
}
const postOnchain = (app, body, cid = CID) => request(app).post(`/agreements/${cid}/onchain`).send(body);
const pointer = (extra = {}) => ({ chain: 'evm', chainId: '84532', contract: CONTRACT, account: KEY, ...extra });
const updates = pool => pool.getCalls().filter(call => UPDATE.test(call.sql));

describe('POST /agreements/:cid/onchain with an EVM pointer', () => {
    beforeEach(() => {
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    it('records the key the sponsor and CID derive (201), then refreshes what the contract moves (200)', async () => {
        const chain = fakeChain({ records: new Map([[KEY, recordOf()]]), receipts: new Map([[TX, 'ok']]) });
        const { app, byCid, pool } = appFor([agreementRow(content)], chain);
        const first = await postOnchain(app, pointer({ account: KEY.toUpperCase().replace('0X', '0x'), contract: CONTRACT.toLowerCase(), signature: TX }));
        expect(first.status).toBe(201);
        const recorded = {
            chain: 'evm', chainId: '84532', contract: CONTRACT, account: KEY, sponsor: SPONSOR, lenses: [LENS], lensThreshold: 1, lensConfirmed: [],
            fundingToken: null, requiredFunding: '0', contributed: '0', fundingMet: false, status: 'active', decision: 'pending',
            deadline: '2027-01-01T00:00:00.000Z', requiredWei: '1000', escrowWei: '1000', executedAt: null,
            observedAt: '2026-12-18T08:00:00.000Z', observedSlot: 700, signature: TX
        };
        expect(first.body).toMatchObject({ cid: CID, onchain: recorded });
        expect(byCid.get(CID).onchain).toEqual(recorded);
        expect(chain.calls.receipts).toEqual([[TX, KEY]]);

        // Executed: a later read refreshes it; the stored hash is kept, not checked again.
        chain.records.set(KEY, recordOf(executed));
        chain.block = 800;
        const second = await postOnchain(app, pointer({ signature: TX_2 }));
        expect(second.status).toBe(200);
        expect(second.body.onchain).toEqual({ ...recorded, status: 'executed', decision: 'satisfied', lensConfirmed: [LENS], escrowWei: '0',
            executedAt: '2026-12-18T07:30:00.000Z', observedSlot: 800 });
        expect(chain.calls.receipts).toHaveLength(1);
        expect(updates(pool).map(call => call.params[2])).toEqual([700, 800]);
    });

    it('refuses a malformed request, another chain or contract and a sponsor of the other chain before reading the chain', async () => {
        const solanaSponsor = Keypair.generate().publicKey.toBase58();
        const solanaContent = agreementContent([park], { sponsor: solanaSponsor, title: 'On Solana' });
        const elsewhere = agreementRow(content, { onchain: { chain: 'solana', cluster: 'devnet', account: solanaSponsor, observedSlot: 1 } });
        const chain = fakeChain({ records: new Map([[KEY, recordOf()]]) });
        const { app, pool } = appFor([agreementRow(content), agreementRow(solanaContent)], chain);
        const cases = [
            [{ ...pointer(), cluster: 'devnet' }, CID, 400, 'bad-request'],
            [{ chain: 'evm', chainId: '84532', contract: CONTRACT }, CID, 400, 'bad-request'],
            [{ ...pointer(), chain: 'tron' }, CID, 400, 'bad-request'],
            [{ chain: 'tron', cluster: 'devnet', account: KEY }, CID, 400, 'unsupported-chain'],
            [pointer({ chainId: '1' }), CID, 400, 'unsupported-chain'],
            [pointer({ chainId: undefined }), CID, 400, 'unsupported-chain'],
            [pointer({ contract: STRANGER }), CID, 400, 'onchain-contract-mismatch'],
            [pointer({ signature: '5'.repeat(88) }), CID, 400, 'bad-request'],
            [pointer({ account: evmAgreementKeyOf(CID, STRANGER) }), CID, 400, 'onchain-account-mismatch'],
            [pointer({ account: evmAgreementKeyOf(cidOf(solanaContent), SPONSOR) }), cidOf(solanaContent), 409, 'onchain-chain-mismatch'],
            [{ chain: 'solana', cluster: 'devnet', account: solanaSponsor }, CID, 409, 'onchain-chain-mismatch']
        ];
        for (const [body, cid, status, code] of cases) {
            const res = await postOnchain(app, body, cid);
            expect([res.status, res.body.code], JSON.stringify(body)).toEqual([status, code]);
        }
        const mismatch = await postOnchain(app, pointer({ account: evmAgreementKeyOf(CID, STRANGER) }));
        expect(mismatch.body.expected).toBe(KEY);
        const recorded = await postOnchain(appFor([elsewhere], chain).app, pointer());
        expect([recorded.status, recorded.body.code]).toEqual([409, 'onchain-recorded-elsewhere']);
        expect(chain.calls.reads).toEqual([]);
        expect(updates(pool)).toEqual([]);
    });

    it('answers what the chain says: missing, another CID or sponsor, another chain behind the RPC, a transaction it cannot use', async () => {
        const answer = async ({ record = recordOf(), signature = null, receipt = null, readError = null } = {}) => {
            const chain = fakeChain({ readError, records: new Map(record ? [[KEY, record]] : []), receipts: new Map(receipt ? [[TX, receipt]] : []) });
            const { app, pool } = appFor([agreementRow(content)], chain);
            const res = await postOnchain(app, pointer(signature ? { signature } : {}));
            expect(updates(pool)).toEqual([]);
            return [res.status, res.body.code];
        };
        expect(await answer({ readError: Object.assign(new Error('chain 31337'), { code: 'rpc-wrong-chain' }) })).toEqual([503, 'chain-unavailable']);
        expect(await answer({ readError: new Error('429 Too Many Requests') })).toEqual([502, 'chain-unavailable']);
        expect(await answer({ record: null })).toEqual([404, 'onchain-account-missing']);
        expect(await answer({ record: recordOf({ cid: cidOf(park) }) })).toEqual([409, 'onchain-cid-mismatch']);
        expect(await answer({ record: recordOf({ sponsor: STRANGER }) })).toEqual([409, 'onchain-sponsor-mismatch']);
        expect(await answer({ signature: TX })).toEqual([409, 'onchain-signature-not-found']);
        expect(await answer({ signature: TX, receipt: 'failed' })).toEqual([400, 'onchain-signature-mismatch']);
        expect(await answer({ signature: TX, receipt: 'unrelated' })).toEqual([400, 'onchain-signature-mismatch']);
    });

    it('requires an investor round to carry its immutable USDC terms on the chain\'s USDC, without imposing them on owners', async () => {
        const investor = {
            ...content,
            inputs: { parcels: [], openGroundM2: 0 }, outputs: [], allocations: [], valuation: null,
            rule: { electorate: 'investors', binding: true, approvalConfig: null, lens: [LENS], settlement: null },
            funding: { targetUsdcAtomic: '1000000', contract: { name: 'terms.txt', mediaType: 'text/plain', data: 'dGVybXM=' } }
        };
        const investorCid = cidOf(investor);
        const investorKey = evmAgreementKeyOf(investorCid, SPONSOR);
        const terms = overrides => recordOf({ cid: investorCid, payout: SPONSOR, requiredWei: 0n, escrowWei: 0n, fundingToken: USDC.toLowerCase(),
            requiredFunding: 1_000_000n, ...overrides }, investorKey);
        const cases = [
            [terms({ payout: PAYOUT }), 'onchain-payout-mismatch'],
            [terms({ lenses: [STRANGER] }), 'onchain-lens-mismatch'],
            [terms({ lenses: [LENS, STRANGER] }), 'onchain-lens-mismatch'],
            [terms({ lensThreshold: 0 }), 'onchain-lens-mismatch'],
            [terms({ requiredFunding: 999_999n }), 'onchain-funding-target-mismatch'],
            [terms({ fundingToken: STRANGER }), 'onchain-funding-target-mismatch'],
            [terms({ deadline: DEADLINE + 1 }), 'onchain-deadline-mismatch'],
            [terms({ requiredWei: 1n }), 'onchain-native-escrow-mismatch'],
            [terms({ openGround: true }), 'onchain-open-ground-mismatch']
        ];
        for (const [record, code] of cases) {
            const { app, pool } = appFor([agreementRow(investor)], fakeChain({ records: new Map([[investorKey, record]]) }));
            const response = await postOnchain(app, pointer({ account: investorKey }), investorCid);
            expect([response.status, response.body.code], code).toEqual([409, code]);
            expect(updates(pool)).toEqual([]);
        }
        const round = await postOnchain(appFor([agreementRow(investor)], fakeChain({ records: new Map([[investorKey, terms()]]) })).app, pointer({ account: investorKey }), investorCid);
        expect([round.status, round.body.onchain.fundingToken, round.body.onchain.requiredFunding]).toEqual([201, USDC.toLowerCase(), '1000000']);

        // Owners keep their configurable payout, lens and native execution escrow.
        const owners = fakeChain({ records: new Map([[KEY, recordOf({ lenses: [STRANGER], payout: PAYOUT, deadline: DEADLINE + 1, requiredWei: 1n, openGround: true })]]) });
        expect((await postOnchain(appFor([agreementRow(content)], owners).app, pointer())).status).toBe(201);
    });
});

// ---- the real reader on anvil -------------------------------------------------------------------------

describe.skipIf(anvilSkipReason)('the EVM agreement reader against the Agreement contract on anvil', () => {
    let chain;
    beforeAll(async () => { chain = await startAgreementChain({ portOffset: 7 }); }, 60_000);
    afterAll(() => { chain?.stop(); });

    it('records a mint the index reads from the contract, checks its transaction, and follows a cancel', async () => {
        const [, rawSponsor, rawMember, rawOther] = chain.accounts;
        const [sponsor, member, other] = [rawSponsor, rawMember, rawOther].map(account => ethers.getAddress(account));
        const deadline = new Date((Math.floor(Date.now() / 1000) + 86_400) * 1000).toISOString();
        const minted = agreementContent([park], { sponsor, deadline, title: 'Minted on anvil' });
        const cid = cidOf(minted);
        const create = async (from, agreementCid) => {
            const contract = new ethers.Contract(chain.addresses.Agreement, Evm.AGREEMENT_ABI, await chain.provider.getSigner(from));
            const tx = await contract.create(agreementCid, minted.planCid, [member], 1, Math.floor(Date.parse(deadline) / 1000), false, 0n, sponsor, ZERO_ADDRESS, 0n);
            return { contract, receipt: await tx.wait() };
        };
        const { contract, receipt } = await create(sponsor, cid);
        const { receipt: unrelated } = await create(other, cid);
        const key = evmAgreementKeyOf(cid, sponsor);
        expect(String(await contract.keyOf(sponsor, cid)).toLowerCase()).toBe(key);

        const book = { 31337: chain.addresses };
        const reader = createEvmAgreementChain({ chainId: '31337', env: { EVM_RPC_URL_31337: chain.rpcUrl }, addressBook: book });
        const { app, byCid } = appFor([agreementRow(minted)], null, { evmAgreementChain: () => reader });
        const body = signature => ({ chain: 'evm', chainId: '31337', contract: chain.addresses.Agreement, account: key, signature });

        // The other wallet's create of the same CID logged another key: not this agreement's transaction.
        expect((await postOnchain(app, body(unrelated.hash), cid)).body.code).toBe('onchain-signature-mismatch');
        const first = await postOnchain(app, body(receipt.hash), cid);
        expect(first.status).toBe(201);
        expect(first.body.onchain).toMatchObject({ chain: 'evm', chainId: '31337', contract: chain.addresses.Agreement, account: key, sponsor,
            lenses: [member], lensThreshold: 1, lensConfirmed: [], status: 'active', decision: 'pending', deadline, signature: receipt.hash,
            observedSlot: receipt.blockNumber + 1 });

        await (await contract.cancel(key)).wait();
        const second = await postOnchain(app, body(null), cid);
        expect([second.status, second.body.onchain.status, second.body.onchain.signature]).toEqual([200, 'cancelled', receipt.hash]);
        expect(byCid.get(cid).onchain.observedSlot).toBeGreaterThan(first.body.onchain.observedSlot);

        // An RPC that answers another chain than the one the book names is refused before anything is read.
        const wrong = createEvmAgreementChain({ chainId: '84532', env: { EVM_RPC_URL_84532: chain.rpcUrl }, addressBook: { 84532: chain.addresses } });
        const refused = await postOnchain(appFor([agreementRow(minted)], null, { evmAgreementChain: () => wrong }).app, { ...body(null), chainId: '84532' }, cid);
        expect([refused.status, refused.body.code]).toEqual([503, 'chain-unavailable']);
    }, 60_000);
});
