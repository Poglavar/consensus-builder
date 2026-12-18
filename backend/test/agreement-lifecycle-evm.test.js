// The agreement lifecycle oracle on an EVM chain (oracle/agreement-lifecycle.js over
// agreements/onchain-evm.js): finding a terminal log by block time with paging that narrows on a
// refused range, the land events of a terminal Agreement record and their refusals, the parcel history
// and land-event labels of an Agreement contract, and one pass against the real contract on a local
// anvil chain (skipped without anvil and the forge build, helpers/evm-anvil.js): an executed round
// gets its lifecycle event and one per input parcel, a cancelled and an expired agreement theirs, each
// at its block's time and hashed over its log; a second pass reads nothing and writes nothing.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMockPool } from './helpers/mock-pool.js';
import { anvilSkipReason, startAgreementChain } from './helpers/evm-anvil.js';
import { createEvmAgreementChain, evmAgreementContracts, evmAgreementKeyOf, onchainFromEvmRecord } from '../agreements/onchain-evm.js';
import {
    AGREEMENT_EXECUTED_EVENT_TYPE, AGREEMENT_LIFECYCLE_EVENT_TYPE, buildEvmAgreementEvents, findEvmTerminalLog, firstBlockAtOrAfter,
    landEventParams, syncAgreementLifecycle
} from '../oracle/agreement-lifecycle.js';
import { attestingAgreementProgram, landEventHistoryEvent, landEventParcelCondition } from '../oracle/parcel-history.js';

const require = createRequire(import.meta.url);
const { ethers } = require('ethers');
const Evm = require('../../frontend/js/chain/evm-agreement.js');

const address = byte => ethers.getAddress(`0x${byte.repeat(20)}`);
const SPONSOR = address('a1');
const CONTRACT = address('e5');
const CID = 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku';
const KEY = evmAgreementKeyOf(CID, SPONSOR);
const ZERO_HASH = `0x${'0'.repeat(64)}`;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// A decoded Record, cancelled unless the fields say otherwise.
const recordOf = (overrides = {}) => Evm.decodeRecord({
    sponsor: SPONSOR, payout: SPONSOR, deadline: 3000, createdAt: 1000, requiredWei: 0n, escrowWei: 0n, status: 2, decision: 0,
    openGround: false, lensThreshold: 1, lensConfirmed: 0, decisionAttestedAt: 0, decisionObservedAt: 0, decisionAttestation: ZERO_HASH,
    executedAt: 0, fundingToken: address('17'), requiredFunding: 0n, contributed: 0n, fundingMet: false, fundingMetAt: 0,
    planCidHash: ZERO_HASH, cid: CID, lenses: [address('c3')], ...overrides
}, KEY);

// A chain of blocks timed 1000 + 2·n whose `logs` are the terminal logs; ranges wider than `maxSpan` are refused.
function blockChain({ logs = [], maxSpan = Infinity } = {}) {
    const asked = [];
    return {
        asked,
        async blockTime(block) { return 1000 + 2 * block; },
        async terminalLogs({ key, outcome, fromBlock, toBlock }) {
            asked.push([fromBlock, toBlock]);
            if (toBlock - fromBlock + 1 > maxSpan) throw new Error('block range too large');
            return logs.filter(entry => entry.key === key && entry.outcome === outcome && entry.block >= fromBlock && entry.block <= toBlock);
        }
    };
}
const logAt = (block, overrides = {}) => ({ outcome: 'cancelled', key: KEY, cid: CID, at: 1000 + 2 * block, refundedWei: '0', transaction: `0x${String(block).padStart(64, '0')}`,
    block, logIndex: 0, address: CONTRACT, topics: [ZERO_HASH, KEY], data: '0x', removed: false, ...overrides });

describe('finding an EVM agreement\'s terminal log', () => {
    it('finds the first block at or after a time by binary search', async () => {
        const timeOf = async block => 1000 + 2 * block;
        expect(await firstBlockAtOrAfter(timeOf, 1000, 0, 100)).toBe(0);
        expect(await firstBlockAtOrAfter(timeOf, 1041, 0, 100)).toBe(21);
        expect(await firstBlockAtOrAfter(timeOf, 9999, 0, 100)).toBe(101);
    });

    it('pages newest first from the read block back to the block of createdAt, and narrows a refused range', async () => {
        const chain = blockChain({ logs: [logAt(30), logAt(80, { removed: true })], maxSpan: 25 });
        const lines = [];
        const paging = { blocks: 100 };
        const found = await findEvmTerminalLog(chain, { account: recordOf({ createdAt: 1020 }), outcome: 'cancelled', toBlock: 90, paging, log: line => lines.push(line) });
        expect(found).toMatchObject({ block: 30, blockTime: 1060 });
        // createdAt 1020 is block 10: 10..90 refused, then 50 at a time, then 25.
        expect(chain.asked[0]).toEqual([10, 90]);
        expect(paging.blocks).toBe(20);
        expect(lines[0]).toMatch(/refused the logs of blocks 10-90/);
        expect(await findEvmTerminalLog(blockChain(), { account: recordOf(), outcome: 'cancelled', toBlock: 90 })).toBeNull();
    });

    it('searches an execution only in the blocks timed executed_at, and an expiry only after the deadline', async () => {
        const chain = blockChain({ logs: [logAt(40, { outcome: 'executed' }), logAt(70, { outcome: 'expired' })] });
        await findEvmTerminalLog(chain, { account: recordOf({ status: 1, executedAt: 1080 }), outcome: 'executed', toBlock: 90 });
        expect(chain.asked).toEqual([[40, 40]]);
        chain.asked.length = 0;
        expect(await findEvmTerminalLog(chain, { account: recordOf({ status: 3, deadline: 1120 }), outcome: 'expired', toBlock: 90 })).toMatchObject({ block: 70 });
        expect(chain.asked).toEqual([[60, 90]]);
    });
});

describe('the land events of a terminal EVM agreement', () => {
    const agreement = { cid: CID, inputParcelIds: ['HR-1/1'], parcelSourceId: 'oss-wfs' };

    it('refuses a log that is not the record\'s end, or whose time is not its block\'s', () => {
        const source = { ...logAt(30), blockTime: 1060 };
        const build = (account, overrides = {}) => () => buildEvmAgreementEvents({ agreement, account, chainId: '84532', contract: CONTRACT, source: { ...source, ...overrides } });
        expect(build(recordOf())()).toHaveLength(1);
        expect(build(recordOf({ status: 0 }))).toThrow(/not terminal/);
        expect(build(recordOf(), { outcome: 'expired' })).toThrow(/does not record cancelled/);
        expect(build(recordOf(), { address: address('99') })).toThrow(/does not record cancelled/);
        expect(build(recordOf(), { cid: 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy' })).toThrow(/does not record cancelled/);
        expect(build(recordOf(), { blockTime: 1062 })).toThrow(/is timed 1062/);
        expect(build(recordOf({ status: 1, decision: 1, executedAt: 1058 }), { outcome: 'executed', payout: SPONSOR, paidWei: '0', contributionsReleased: '0', decisionAttestation: ZERO_HASH })).toThrow(/stores executed_at 1058/);
    });

    it('names the transaction on Basescan, and by its CAIP name on a chain without an explorer', () => {
        const source = { ...logAt(30), blockTime: 1060 };
        const [base] = buildEvmAgreementEvents({ agreement, account: recordOf(), chainId: '84532', contract: CONTRACT, source });
        expect(base).toMatchObject({ id: `eip155:84532:${CONTRACT}:${AGREEMENT_LIFECYCLE_EVENT_TYPE}:${KEY}:cancelled`, attester: { kind: 'evm_contract', address: CONTRACT },
            observedAt: new Date(1060 * 1000).toISOString(), source: { url: `https://sepolia.basescan.org/tx/${source.transaction}`, contractUrl: `https://sepolia.basescan.org/address/${CONTRACT}` } });
        const [local] = buildEvmAgreementEvents({ agreement, account: recordOf(), chainId: '31337', contract: CONTRACT, source });
        expect(landEventParams(local)[5]).toBe(`eip155:31337:tx:${source.transaction}`);
    });
});

describe('an Agreement contract in parcel history and land events', () => {
    const evmContracts = [{ chainId: '84532', chain: 'eip155:84532', contract: CONTRACT }];

    it('selects the contract\'s events beside the agreement programs\' and labels them', () => {
        expect(landEventParcelCondition(1, { evmContracts })).toContain(`'${CONTRACT}'`);
        expect(landEventParcelCondition(1, { evmContracts: [] })).not.toContain(CONTRACT);
        expect(() => landEventParcelCondition(1, { evmContracts: [{ contract: "x' OR '1'='1" }] })).toThrow(/not an address/);
        expect(attestingAgreementProgram(CONTRACT, { evmContracts })).toEqual({ chain: 'eip155:84532', contract: CONTRACT, status: 'current' });
        expect(attestingAgreementProgram(address('99'), { evmContracts })).toBeUndefined();
        expect(landEventHistoryEvent({ event_type: AGREEMENT_EXECUTED_EVENT_TYPE, source_observed_at: new Date(1060 * 1000), outcome: 'executed', attester: CONTRACT,
            transaction_signature: '0x12', source_hash: 'sha256:00', evidence: { agreementCid: CID, account: KEY, source: { transactionUrl: 'https://sepolia.basescan.org/tx/0x12' } } }, { evmContracts }))
            .toMatchObject({ agreementProgram: { contract: CONTRACT }, account: KEY, link: 'https://sepolia.basescan.org/tx/0x12' });
        // The shipped address book lists the Agreement deployed on Base Sepolia, checksummed.
        const shipped = require('../../frontend/contracts/addresses.json');
        expect(evmAgreementContracts()).toEqual([{ chainId: '84532', chain: 'eip155:84532', contract: ethers.getAddress(shipped[84532].Agreement) }]);
    });
});

// ---- one pass against the contract on anvil ------------------------------------------------------------

/** The index: EVM agreements ({ cid, sponsor, inputParcelIds, onchain }) and land_event rows inserted once. */
function indexFake(agreements) {
    const pool = createMockPool();
    const rows = new Map(agreements.map(agreement => [agreement.cid, structuredClone(agreement)]));
    const events = new Map();
    pool.answer(/FROM consensus\.agreement\s+WHERE onchain->>'chain' = 'evm' AND onchain->>'chainId' = \$1 AND onchain->>'contract' = \$2/, (sql, params) => ({
        rows: [...rows.values()].filter(row => row.onchain?.chainId === params[0] && row.onchain?.contract === params[1]).map(row => ({
            cid: row.cid, sponsor: row.sponsor, input_parcel_ids: row.inputParcelIds, parcel_source_id: null, onchain: structuredClone(row.onchain)
        }))
    }));
    pool.answer(/FROM consensus\.land_event\s+WHERE event_type = ANY/, (sql, params) => {
        const counts = new Map();
        for (const stored of events.values()) {
            const account = JSON.parse(stored[10]).account;
            if (!params[0].includes(stored[1]) || !params[1].includes(account)) continue;
            const id = `${account}|${stored[1]}`;
            const previous = counts.get(id);
            counts.set(id, { account, event_type: stored[1], events: (previous?.events || 0) + 1, ended_at: stored[7], outcome: stored[4] });
        }
        return { rows: [...counts.values()] };
    });
    pool.answer(/UPDATE consensus\.agreement/, (sql, params) => {
        const row = rows.get(params[0]);
        if (!row || !(row.onchain === null || (row.onchain.observedSlot ?? 0) <= Number(params[2]))) return { rows: [], rowCount: 0 };
        row.onchain = JSON.parse(params[1]);
        return { rows: [], rowCount: 1 };
    });
    pool.answer(/INSERT INTO consensus\.land_event/, (sql, params) => {
        if (events.has(params[0])) return { rows: [] };
        events.set(params[0], params);
        return { rows: [{ inserted: 1 }] };
    });
    pool.connect = async () => ({ query: (sql, params) => pool.query(sql, params), release() {} });
    return { pool, rows, events };
}

describe.skipIf(anvilSkipReason)('one lifecycle pass against the Agreement contract on anvil', () => {
    let chain;
    beforeAll(async () => { chain = await startAgreementChain({ portOffset: 13, fundedAccounts: all => all.slice(6, 7) }); }, 60_000);
    afterAll(() => { chain?.stop(); });

    it('writes each terminal agreement\'s events at its block\'s time, then reads and writes nothing more', async () => {
        const [, rawSponsor, rawMember] = chain.accounts;
        const [sponsor, member, investor] = [rawSponsor, rawMember, chain.accounts[6]].map(account => ethers.getAddress(account));
        const PLAN = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq';
        const [ROUND, CANCELLED, EXPIRED] = ['bafkreiaxnnnb7qz2focittuqq3ya25q7rcv3bqynnczfzako47346wosmu', 'bafkreidgvpkjawlxz6sffxzwgooowe5yt7i6wsyg236mfoks77nywkptdq', CID];
        const agreements = new ethers.Contract(chain.addresses.Agreement, Evm.AGREEMENT_ABI, await chain.provider.getSigner(sponsor));
        const now = Number((await chain.provider.getBlock('latest')).timestamp);
        const create = async (cid, { deadline = now + 86_400, lenses = [member], threshold = 1, token = ethers.ZeroAddress, target = 0n } = {}) => {
            await (await agreements.create(cid, PLAN, lenses, threshold, deadline, false, 0n, sponsor, token, target)).wait();
            return evmAgreementKeyOf(cid, sponsor);
        };
        // A round with no lens: the contribution that meets its target satisfies and executes it.
        const roundKey = await create(ROUND, { lenses: [], threshold: 0, token: chain.addresses.USDC, target: 500n });
        const cancelledKey = await create(CANCELLED);
        const expiredKey = await create(EXPIRED, { deadline: now + 600 });
        const reader = createEvmAgreementChain({ chainId: '31337', env: { EVM_RPC_URL_31337: chain.rpcUrl }, addressBook: { 31337: chain.addresses } });
        // As POST /agreements/:cid/onchain records them, while they are active.
        const minted = await reader.readAccounts([roundKey, cancelledKey, expiredKey]);
        const index = indexFake([[ROUND, ['HR-1/1', 'HR-1/2']], [CANCELLED, ['HR-2/1']], [EXPIRED, ['HR-3/1']]].map(([cid, inputParcelIds], position) => ({
            cid, sponsor, inputParcelIds,
            onchain: onchainFromEvmRecord(minted[position].account, { chainId: '31337', contract: chain.addresses.Agreement, observedAt: 'then', observedSlot: minted[position].slot })
        })));

        const usdc = new ethers.Contract(chain.addresses.USDC, ['function approve(address spender, uint256 amount) returns (bool)'], await chain.provider.getSigner(investor));
        await (await usdc.approve(chain.addresses.Agreement, 500n)).wait();
        const contributing = new ethers.Contract(chain.addresses.Agreement, Evm.AGREEMENT_ABI, await chain.provider.getSigner(investor));
        const executed = await (await contributing.contribute(roundKey, 500n)).wait();
        const cancelled = await (await agreements.cancel(cancelledKey)).wait();
        await chain.rpc('evm_increaseTime', [700]);
        await chain.rpc('evm_mine', []);
        const expired = await (await agreements.expire(expiredKey)).wait();
        const timeOf = async receipt => Number((await chain.provider.getBlock(receipt.blockNumber)).timestamp);

        const lines = [];
        const first = await syncAgreementLifecycle({ pool: index.pool, chain: reader, apply: true, now: () => Date.now(), log: line => lines.push(line) });
        expect(first).toMatchObject({ scanned: 3, moved: 3, terminal: 3, inserted: 5, invalidAccounts: [], missingEvidence: [], failed: [] });
        const byId = new Map(first.events.map(event => [event.id, event]));
        const prefix = `eip155:31337:${chain.addresses.Agreement}`;
        const roundEnd = byId.get(`${prefix}:${AGREEMENT_LIFECYCLE_EVENT_TYPE}:${roundKey}:executed`);
        expect(roundEnd).toMatchObject({
            subjectId: roundKey, observedAt: new Date(await timeOf(executed) * 1000).toISOString(),
            attester: { kind: 'evm_contract', address: chain.addresses.Agreement },
            source: { chain: 'eip155:31337', transaction: executed.hash, block: executed.blockNumber, url: `eip155:31337:tx:${executed.hash}` },
            evidence: { agreementCid: ROUND, account: roundKey, sponsor, decision: 'satisfied', attestation: null, payout: sponsor, paidWei: '0', contributionsReleased: '500', inputParcelIds: ['HR-1/1', 'HR-1/2'] }
        });
        // The source hash covers the stored log's topics and data.
        const { topics, data } = roundEnd.evidence.log;
        expect(roundEnd.source.hash).toBe(`sha256:${sha256(Buffer.concat([...topics, data].map(hex => Buffer.from(ethers.getBytes(hex)))))}`);
        for (const parcel of ['HR-1/1', 'HR-1/2']) expect(byId.get(`${prefix}:${AGREEMENT_EXECUTED_EVENT_TYPE}:${roundKey}:${parcel}`)).toMatchObject({ subjectType: 'parcel', subjectId: parcel });
        expect(byId.get(`${prefix}:${AGREEMENT_LIFECYCLE_EVENT_TYPE}:${cancelledKey}:cancelled`)).toMatchObject({
            observedAt: new Date(await timeOf(cancelled) * 1000).toISOString(), source: { transaction: cancelled.hash }, evidence: { refundedWei: '0', decision: 'pending' } });
        expect(byId.get(`${prefix}:${AGREEMENT_LIFECYCLE_EVENT_TYPE}:${expiredKey}:expired`)).toMatchObject({ source: { transaction: expired.hash } });
        expect(index.rows.get(ROUND).onchain).toMatchObject({ status: 'executed', decision: 'satisfied', contributed: '500', fundingMet: true,
            endedAt: new Date(await timeOf(executed) * 1000).toISOString() });
        expect(index.rows.get(CANCELLED).onchain).toMatchObject({ status: 'cancelled', endedAt: new Date(await timeOf(cancelled) * 1000).toISOString() });
        expect(index.rows.get(EXPIRED).onchain).toMatchObject({ status: 'expired', endedAt: new Date(await timeOf(expired) * 1000).toISOString() });

        const writes = index.pool.getCalls().length;
        const second = await syncAgreementLifecycle({ pool: index.pool, chain: reader, apply: true, log: () => {} });
        expect(second).toMatchObject({ scanned: 3, complete: 3, terminal: 3, inserted: 0, events: [] });
        expect(index.pool.getCalls().slice(writes).filter(call => /^\s*(UPDATE|INSERT)/.test(call.sql))).toEqual([]);
    }, 60_000);
});
