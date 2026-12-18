// The permanent per-parcel log (oracle/parcel-history.js, GET /parcels/:parcelUid/history): the published
// agreements that take the parcel, lens members' ownership attestations and the parcel's agreement_executed
// entries, merged by each source's own time (ties in causal order, untimed last, no time invented), the
// parcel's anchor observed on Solana devnet and in each listed EVM ParcelAnchor registry, and the
// ?parcelUid= filter of GET /oracle/events.
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PublicKey } from '@solana/web3.js';
import { createHash } from 'node:crypto';
import { ethers } from 'ethers';
import { createEvmAnchorReader, setupParcelHistoryRoute } from '../routes/parcel-history.js';
import { anvilSkipReason, startAgreementChain } from './helpers/evm-anvil.js';
import { setupLandEventsRoute } from '../routes/land-events.js';
import {
    AGREEMENT_PUBLISHED_EVENT_TYPE, OWNERSHIP_EVENT_TYPE, PARCEL_PROGRAM_ID,
    agreementEvent, deriveParcelAnchor, landEventHistoryEvent, loadParcelHistory, sortHistory
} from '../oracle/parcel-history.js';
import { AGREEMENT_PROGRAM_ID, OLD_AGREEMENT_PROGRAM_ID } from '../agreements/onchain.js';
import { cidOf } from './helpers/content-fixtures.js';
import { evmAgreementContracts } from '../agreements/onchain-evm.js';

// The Agreement contracts the shipped address book lists (Base Sepolia's), as the parcel filter inlines them.
const SHIPPED_EVM_AGREEMENTS = evmAgreementContracts().map(entry => `'${entry.contract}'`).join(', ');

const PARCEL = 'HR-335347-1208/3';
const CID = cidOf({ schema: 'agreement/v1', title: 'Densify the corner' });
const COUNTER_CID = cidOf({ schema: 'agreement/v1', title: 'Keep the corner' });
const ACCOUNT = 'Gsvt6nMhsvfrEDgvcqZDzPKZhhqACFEi3mueMxQNQ6UT';
const NOTARY = 'AMbsiP9F8YY2y8n9uFdqtw7yNZZHvTWFEWSQGHKtmkoQ';
const OWNER = '9S7jXSkWyDYF1W95E8JYDwjpqR9tfXZiMKc6L3NGgJ71';
const ATTESTATION = '12VxrWBkHfabA1jdV9HfniPNSj95Tp16uhXprpXzPgWk';
const DECISION = '9C6hybhQ6Aycep9jaUnP6uL9ZYvDjUp1aSkFWPUFJtpj';

const agreementRow = (overrides = {}) => ({ cid: CID, title: 'Densify the corner', created_at: new Date('2026-09-16T10:00:00Z'), ...overrides });
const attestationRow = {
    address: ATTESTATION, authority: NOTARY, owner: OWNER, owner_count: '2',
    account_hash: 'ab'.repeat(32), transaction_signature: 'attestSig', issued_at: new Date('2026-09-20T08:00:00Z'),
    payload: { evidenceRef: 'case-4711-secret' }
};
// The parcel's execution entry, at the same chain time as a counter-agreement published in that second.
const executedRow = {
    event_id: `solana:devnet:agreement_executed:${ACCOUNT}:${PARCEL}`, event_type: 'agreement_executed', subject_id: PARCEL,
    outcome: 'executed', source_url: `https://explorer.solana.com/address/${ACCOUNT}?cluster=devnet`, source_hash: `sha256:${'cd'.repeat(32)}`,
    source_observed_at: new Date('2026-09-21T09:00:00Z'), transaction_signature: 'execSig',
    evidence: {
        source: { chain: 'solana:devnet', transactionUrl: 'https://explorer.solana.com/tx/execSig?cluster=devnet' },
        agreementCid: CID, account: ACCOUNT, lens: NOTARY, decision: 'satisfied', attestation: DECISION, attestationHash: `sha256:${'ef'.repeat(32)}`
    }
};

// Answers each query by the table it reads; records every call.
function stubPool({ agreements = [], attestations = [], landEvents = [] } = {}) {
    const calls = [];
    return {
        calls,
        query: vi.fn(async (sql, params) => {
            calls.push({ sql, params });
            if (/FROM consensus\.agreement\b/.test(sql)) return { rows: agreements };
            if (/FROM consensus\.lens_attestation/.test(sql)) return { rows: attestations };
            if (/FROM consensus\.land_event/.test(sql)) return { rows: landEvents };
            throw new Error(`unexpected query: ${sql}`);
        })
    };
}

// The Solana devnet anchor line as the history returns it.
const solanaAnchor = (parcelUid, exists, source = 'chain') => {
    const address = deriveParcelAnchor(parcelUid);
    return { chain: 'solana-devnet', name: 'Solana devnet', address, link: `https://explorer.solana.com/address/${address}?cluster=devnet`, exists, source };
};
const REGISTRY = '0xaCaCAcacACACacacACacaCAcAcACACACACACACAc';
const baseSepolia = { chainId: '84532', chain: 'eip155:84532', name: 'Base Sepolia', registry: REGISTRY };

function appFor(pool, readAnchorAccount = async () => true, { readEvmAnchor = null, anchorRegistries = [] } = {}) {
    const app = express();
    setupParcelHistoryRoute(app, pool, { readAnchorAccount, readEvmAnchor, anchorRegistries });
    setupLandEventsRoute(app, pool);
    return app;
}

afterEach(() => vi.useRealTimers());

describe('GET /parcels/:parcelUid/history', () => {
    it('merges published agreements, attestations and executions in source-time order with per-type shapes', async () => {
        const pool = stubPool({
            agreements: [agreementRow(), agreementRow({ cid: COUNTER_CID, title: 'Keep the corner', created_at: new Date('2026-09-21T09:00:00Z') })],
            attestations: [attestationRow],
            landEvents: [executedRow]
        });
        const res = await request(appFor(pool)).get(`/parcels/${encodeURIComponent(PARCEL)}/history`);
        expect(res.status).toBe(200);
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.body.parcelUid).toBe(PARCEL);
        expect(res.body.anchors).toEqual([solanaAnchor(PARCEL, true)]);
        expect(res.body.events).toEqual([
            { type: 'agreement_published', at: '2026-09-16T10:00:00.000Z', agreementCid: CID, title: 'Densify the corner', link: `/agreements/${CID}` },
            {
                type: 'parcel_ownership', at: '2026-09-20T08:00:00.000Z', attestation: ATTESTATION, member: NOTARY, owner: OWNER, ownerCount: 2,
                hash: `sha256:${'ab'.repeat(32)}`, transaction: 'attestSig', link: `https://explorer.solana.com/address/${ATTESTATION}?cluster=devnet`
            },
            // Published in the same second as the execution: publication sorts first.
            { type: 'agreement_published', at: '2026-09-21T09:00:00.000Z', agreementCid: COUNTER_CID, title: 'Keep the corner', link: `/agreements/${COUNTER_CID}` },
            {
                type: 'agreement_executed', at: '2026-09-21T09:00:00.000Z', outcome: 'executed', agreementCid: CID, account: ACCOUNT, lens: NOTARY,
                attestation: DECISION, transaction: 'execSig', hash: `sha256:${'cd'.repeat(32)}`, link: 'https://explorer.solana.com/tx/execSig?cluster=devnet'
            }
        ]);
        expect(JSON.stringify(res.body)).not.toContain('case-4711-secret');
    });

    it('binds the parcel to every query, reads only ownerCount of a payload and only the agreement program\'s executions', async () => {
        const pool = stubPool();
        await request(appFor(pool)).get(`/parcels/${encodeURIComponent(PARCEL)}/history`);
        const agreementCall = pool.calls.find(call => /FROM consensus\.agreement\b/.test(call.sql));
        expect(agreementCall.sql).toMatch(/WHERE input_parcel_ids @> ARRAY\[\$1::text\]/);
        expect(agreementCall.params).toEqual([PARCEL]);
        const attestationSql = pool.calls.find(call => /lens_attestation/.test(call.sql)).sql;
        expect(attestationSql).toMatch(/payload->>'ownerCount'/);
        expect(attestationSql).not.toMatch(/SELECT[^;]*\bpayload\s*,/);
        expect(attestationSql).not.toMatch(/evidenceRef/);
        const landCall = pool.calls.find(call => /FROM consensus\.land_event/.test(call.sql));
        expect(landCall.params).toEqual([PARCEL, 'agreement_executed']);
        expect(landCall.sql).toMatch(/WHERE event_type = \$2 AND/);
        expect(landCall.sql).toContain(`attester IN ('${AGREEMENT_PROGRAM_ID}', 'ESJ1w3rpzXtUXcZFgRfzHYRBzcrT7HeCychLNXvdBeYH', 'GtdgeRH89f2qLj4j4v6NcecWSr6RDPP9y4TMfPCGA5jQ', ${SHIPPED_EVM_AGREEMENTS})`);
        expect(landCall.sql).toMatch(/subject_type = 'parcel' AND subject_id = \$1::text/);
        expect(pool.calls).toHaveLength(3);
    });

    it('keeps the executions a retired agreement program attested, labelled retired, beside the current program\'s', async () => {
        const retiredRow = { ...executedRow, event_id: 'retired-exec', attester: OLD_AGREEMENT_PROGRAM_ID, source_observed_at: new Date('2026-09-01T09:00:00Z'),
            transaction_signature: 'oldSig', evidence: { ...executedRow.evidence, source: {}, agreementCid: COUNTER_CID } };
        const pool = stubPool({ landEvents: [retiredRow, { ...executedRow, attester: AGREEMENT_PROGRAM_ID }] });
        const history = await loadParcelHistory(pool, PARCEL);
        expect(history.events.map(event => [event.agreementCid, event.agreementProgram])).toEqual([
            [COUNTER_CID, { programId: OLD_AGREEMENT_PROGRAM_ID, status: 'retired' }],
            [CID, { programId: AGREEMENT_PROGRAM_ID, status: 'current' }]
        ]);
        // The query asks for the attester, so the label comes from the row, never from a guess.
        expect(pool.calls.find(call => /FROM consensus\.land_event/.test(call.sql)).sql).toMatch(/source_observed_at, attester,/);
    });

    it('returns an empty history and a non-existent anchor for an unknown parcel', async () => {
        const reader = vi.fn(async () => false);
        const res = await request(appFor(stubPool(), reader)).get('/parcels/HR-000000-1/history');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            parcelUid: 'HR-000000-1',
            anchors: [solanaAnchor('HR-000000-1', false)],
            events: []
        });
        expect(reader).toHaveBeenCalledWith(deriveParcelAnchor('HR-000000-1'), 'HR-000000-1');
    });

    it("observes each listed EVM registry beside Solana, each chain's failure unknown on its own", async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const sepolia = { chainId: '11155111', chain: 'eip155:11155111', name: 'Sepolia', registry: REGISTRY };
        const readEvmAnchor = vi.fn(async entry => { if (entry.chainId === '11155111') throw new Error('rpc down'); return true; });
        const res = await request(appFor(stubPool(), async () => false, { readEvmAnchor, anchorRegistries: [baseSepolia, sepolia] })).get(`/parcels/${encodeURIComponent(PARCEL)}/history`);
        expect(res.body.anchors).toEqual([
            solanaAnchor(PARCEL, false),
            { chain: 'eip155:84532', name: 'Base Sepolia', address: REGISTRY, link: `https://sepolia.basescan.org/address/${REGISTRY}`, exists: true, source: 'chain' },
            { chain: 'eip155:11155111', name: 'Sepolia', address: REGISTRY, link: null, exists: null, source: 'unavailable' }
        ]);
        expect(readEvmAnchor).toHaveBeenCalledWith(baseSepolia, PARCEL);
        warn.mockRestore();
    });

    it('keeps anchor existence unknown when the chain read fails', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const history = await loadParcelHistory(stubPool(), 'HR-1-2', { readAnchorAccount: async () => { throw new Error('rpc down'); }, anchorRegistries: [] });
        expect(history.anchors).toEqual([solanaAnchor('HR-1-2', null, 'unavailable')]);
        warn.mockRestore();
    });

    it('preserves unknown when no account reader exists, and anchors ids longer than a raw seed', async () => {
        const pool = stubPool();
        expect((await loadParcelHistory(pool, PARCEL, { anchorRegistries: [] })).anchors).toEqual([solanaAnchor(PARCEL, null, 'unavailable')]);
        const reader = vi.fn();
        reader.mockResolvedValue(false);
        const long = 'x'.repeat(100);
        expect((await loadParcelHistory(pool, long, { readAnchorAccount: reader, anchorRegistries: [] })).anchors).toEqual([solanaAnchor(long, false)]);
        expect(reader).toHaveBeenCalledWith(deriveParcelAnchor(long), long);
    });

    it.each([null, undefined, 'true', 1])('does not coerce an invalid account observation into existence: %j', async value => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const history = await loadParcelHistory(stubPool(), PARCEL, { readAnchorAccount: async () => value });
        expect(history.anchors[0]).toMatchObject({ exists: null, source: 'unavailable' });
        warn.mockRestore();
    });

    it('invents no time: untimed sources keep at null and sort last', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
        const pool = stubPool({
            agreements: [agreementRow({ created_at: null })],
            attestations: [{ ...attestationRow, issued_at: null }],
            landEvents: [{ ...executedRow, source_observed_at: new Date('2026-09-21T09:00:00Z') }]
        });
        const history = await loadParcelHistory(pool, PARCEL);
        expect(history.events.map(event => [event.type, event.at])).toEqual([
            ['agreement_executed', '2026-09-21T09:00:00.000Z'],
            ['agreement_published', null],
            ['parcel_ownership', null]
        ]);
        expect(JSON.stringify(history)).not.toContain('2030');
    });

    it('shapes an execution without an attestation and an agreement without a title', () => {
        const event = landEventHistoryEvent({ ...executedRow, evidence: { ...executedRow.evidence, attestation: null, source: {} } });
        expect(event).not.toHaveProperty('attestation');
        expect(event.link).toBe(executedRow.source_url);
        expect(agreementEvent(agreementRow({ title: null }))).toEqual({ type: AGREEMENT_PUBLISHED_EVENT_TYPE, at: '2026-09-16T10:00:00.000Z', agreementCid: CID, link: `/agreements/${CID}` });
    });

    it('derives the anchor exactly like parcel_nft (seeded by the id\'s sha256), and none for ids that do not fit the account', () => {
        const seed = id => createHash('sha256').update(id).digest();
        const expected = PublicKey.findProgramAddressSync([Buffer.from('parcel'), seed(PARCEL)], new PublicKey(PARCEL_PROGRAM_ID))[0].toBase58();
        expect(deriveParcelAnchor(PARCEL)).toBe(expected);
        expect(deriveParcelAnchor('x'.repeat(40))).toBe(PublicKey.findProgramAddressSync([Buffer.from('parcel'), seed('x'.repeat(40))], new PublicKey(PARCEL_PROGRAM_ID))[0].toBase58());
        expect(deriveParcelAnchor('x'.repeat(257))).toBeNull();
    });

    it('orders by time, then publication before ownership before execution, then a stable key', () => {
        const at = '2026-01-01T00:00:00.000Z';
        const sorted = sortHistory([
            { type: 'agreement_executed', at, agreementCid: 'b' }, { type: 'x', at: null }, { type: OWNERSHIP_EVENT_TYPE, at },
            { type: 'agreement_executed', at, agreementCid: 'a' }, { type: AGREEMENT_PUBLISHED_EVENT_TYPE, at },
            { type: 'agreement_executed', at: '2025-12-31T00:00:00.000Z', agreementCid: 'c' }
        ]);
        expect(sorted.map(event => `${event.type}${event.agreementCid ? `:${event.agreementCid}` : ''}`)).toEqual([
            'agreement_executed:c', 'agreement_published', 'parcel_ownership', 'agreement_executed:a', 'agreement_executed:b', 'x'
        ]);
    });

    it('rejects an unprintable parcel id', async () => {
        const res = await request(appFor(stubPool())).get('/parcels/%01bad/history');
        expect(res.status).toBe(400);
    });
});

describe('GET /oracle/events?parcelUid=', () => {
    it('filters execution entries to the parcel', async () => {
        const pool = stubPool({ landEvents: [{ ...executedRow, subject_type: 'parcel', attester: AGREEMENT_PROGRAM_ID, created_at: '2026-09-21T09:01:00Z' }] });
        const res = await request(appFor(pool)).get(`/oracle/events?type=agreement_executed&parcelUid=${encodeURIComponent(PARCEL)}`);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ count: 1, eventType: 'agreement_executed', parcelUid: PARCEL });
        expect(res.body.events[0]).toMatchObject({ subject: { type: 'parcel', id: PARCEL }, evidence: { agreementCid: CID } });
        expect(pool.calls[0].params).toEqual(['agreement_executed', PARCEL, 25]);
    });

    it('rejects an empty parcelUid and leaves unfiltered reads unfiltered', async () => {
        const pool = stubPool();
        expect((await request(appFor(pool)).get('/oracle/events?parcelUid=')).status).toBe(400);
        const res = await request(appFor(pool)).get('/oracle/events');
        expect(res.status).toBe(200);
        expect(res.body.parcelUid).toBeUndefined();
        expect(pool.calls.at(-1).sql).not.toMatch(/inputParcelIds/);
    });
});

// The server's EVM reader against a real ParcelAnchor registry: an anchored parcel, one without, and a
// registry that does not answer.
describe.skipIf(anvilSkipReason)('createEvmAnchorReader on anvil', () => {
    it('answers from the registry and throws when it cannot read', async () => {
        const chain = await startAgreementChain({ portOffset: 19 });
        try {
            const registry = new ethers.Contract(chain.addresses.ParcelAnchor, ['function anchor(string parcelId, string metadataURI) returns (bytes32)'], await chain.provider.getSigner(chain.accounts[1]));
            await (await registry.anchor(PARCEL, `https://urbangametheory.xyz/parcel/${PARCEL}`)).wait();
            const read = createEvmAnchorReader({ env: { EVM_RPC_URL_31337: chain.rpcUrl } });
            const entry = { chainId: '31337', registry: chain.addresses.ParcelAnchor };
            expect(await read(entry, PARCEL)).toBe(true);
            expect(await read(entry, 'HR-1-2')).toBe(false);
            await expect(read({ chainId: '31337', registry: chain.accounts[2] }, PARCEL)).rejects.toThrow();
            await expect(createEvmAnchorReader({ env: {} })({ chainId: '999999', registry: REGISTRY }, PARCEL)).rejects.toThrow('No RPC is configured for EVM chain 999999.');
        } finally {
            chain.stop();
        }
    }, 60_000);
});
