// The public activity feeds on agreements (routes/agent-activity.js): agreements proposed and designs
// published to the index, the agreement program's instructions (decoded by discriminator) and the
// market and pledge instructions whose subject is an agreement account, mapped to the agreement's CID
// through the account index, and the agent runs' recorded activities, merged into one envelope whose
// entity is { type: 'agreement' | 'design', id: <cid> }; plus the landing feed, the run index and its
// drill-down. The pool and the transaction decoder are fakes; no database or RPC is touched.
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { Keypair } from '@solana/web3.js';
import {
    ACTIVITY_SCAN_WINDOW, activityCounts, activityFilters, actorOrder, agreementAccountIndex, agreementEvents, authorActor, chainEvents,
    controllerOf, designEvents, matchesActivityFilters, personaNameIndex, recentWithBets, runDetail, runEvents, setupAgentActivityRoute
} from '../routes/agent-activity.js';
import { AGREEMENT_PROGRAM_ID, AgreementClient, agreementAccountOf } from '../agreements/onchain.js';
import { encodeBase58 } from '../solana/tx-decoder.js';
import { cidOfObject } from '../cid.js';

const require = createRequire(import.meta.url);
const web3 = require('@solana/web3.js');
const marketClient = require('../../frontend/js/solana/lmsr-client.js').configure({ web3 });
const MARKET_PROGRAM_ID = marketClient.constants.PROGRAM_ID;

const SPONSOR = Keypair.generate().publicKey.toBase58();
const OTHER_SPONSOR = Keypair.generate().publicKey.toBase58();
const HUMAN = Keypair.generate().publicKey.toBase58();
const AGREEMENT = cidOfObject({ schema: 'agreement/v1', title: 'Pocket park deal' });
const RECORDED = cidOfObject({ schema: 'agreement/v1', title: 'Recorded deal' });
const DESIGN = cidOfObject({ schema: 'design/v1', title: 'Pocket park' });
const ACCOUNT = agreementAccountOf(AGREEMENT, SPONSOR);
// A recorded account the index holds for RECORDED (e.g. minted under another program id); it wins over the derived one.
const RECORDED_ACCOUNT = Keypair.generate().publicKey.toBase58();
const MARKET = Keypair.generate().publicKey.toBase58();
const BOUNDS = { west: 15.9, south: 45.8, east: 15.92, north: 45.82 };

// consensus.agreement rows as AGREEMENT_ROWS selects them.
const agreementRow = (cid, extra = {}) => ({
    cid, city: 'zagreb', title: cid === AGREEMENT ? 'Pocket park deal' : 'Recorded deal', created_at: '2026-10-21T10:00:00Z',
    onchain: null, sponsor: SPONSOR, design_goal: 'park', design_bounds: BOUNDS, ...extra
});
const ROWS = [agreementRow(AGREEMENT), agreementRow(RECORDED, { onchain: { account: RECORDED_ACCOUNT }, design_bounds: null, created_at: '2026-10-21T11:00:00Z' })];

const agreementIx = (name, account, extra = {}) => {
    const data = name === 'fund' ? AgreementClient.encodeFundData(5000n)
        : name === 'create' ? AgreementClient.encodeCreateData({ cid: AGREEMENT, planCid: AGREEMENT, lenses: [HUMAN], payout: SPONSOR, requiredLamports: 5000n, deadline: 1795000000 })
            : AgreementClient[`encode${name[0].toUpperCase()}${name.slice(1)}Data`]();
    return { index: 0, inner: false, program: { address: AGREEMENT_PROGRAM_ID, name: null }, data: encodeBase58(Buffer.from(data)), accounts: [{ address: account }, { address: SPONSOR, signer: true }], ...extra };
};
const marketIx = (action, accounts, args = {}) => ({ index: 0, inner: false, program: { name: 'proposal_market', address: MARKET_PROGRAM_ID }, action, args, accounts });
const tx = (signature, instructions, extra = {}) => ({ signature, slot: 42, status: 'success', time: '2026-10-21T12:00:00Z', feePayer: { address: HUMAN, label: null }, instructions, ...extra });

// The account-index statement's filter: agreements with a recorded or derivable chain account.
const WITH_ACCOUNT_SQL = "a.onchain IS NOT NULL OR a.content->>'sponsor' IS NOT NULL";

// A pool answering the feeds' statements by what they select.
function poolFor({ proposed = ROWS, withAccount = ROWS, transactions = [], marketTransactions = [], runs = [], designs = [], costs = [] } = {}) {
    const calls = [];
    return {
        calls,
        async query(sql, params = []) {
            calls.push({ sql, params });
            if (sql.includes('consensus.agent_cost')) return { rows: costs };
            if (sql.includes('consensus.agent_run')) return { rows: runs };
            // An actor's own transactions (touched_addresses && wallets): the fake's rows carry no addresses.
            if (sql.includes('touched_addresses &&')) return { rows: transactions };
            if (sql.includes('touched_addresses')) return { rows: marketTransactions };
            if (sql.includes('consensus.solana_transaction')) return { rows: transactions };
            if (sql.includes('FROM consensus.design') && !sql.includes('consensus.agreement')) return { rows: designs };
            if (sql.includes(WITH_ACCOUNT_SQL)) return { rows: withAccount };
            if (sql.includes('FROM consensus.agreement a')) return { rows: proposed };
            if (sql.includes('GROUP BY city')) return { rows: [] };
            throw new Error(`unexpected statement ${sql}`);
        }
    };
}

function appFor(pool, decode = raw => raw) {
    const app = express();
    setupAgentActivityRoute(app, pool, { book: { entryFor: () => null, entries: [] }, idls: {}, decode });
    return app;
}

describe('agreementAccountIndex', () => {
    it('maps the recorded account, else the one sponsor and CID derive, and each one\'s market PDA, to the agreement', () => {
        const index = agreementAccountIndex([...ROWS, agreementRow(cidOfObject({ none: true }), { sponsor: null })]);
        expect(index.get(ACCOUNT)).toEqual({ cid: AGREEMENT, account: ACCOUNT });
        expect(index.has(MARKET)).toBe(false);
        expect(index.get(RECORDED_ACCOUNT)).toEqual({ cid: RECORDED, account: RECORDED_ACCOUNT });
        expect(index.has(agreementAccountOf(RECORDED, SPONSOR))).toBe(false);
        // An agreement with neither a recorded account nor a sponsor has none: two agreements, two accounts, two markets.
        expect(index.size).toBe(2);
    });
});

describe('chainEvents', () => {
    const index = agreementAccountIndex(ROWS);

    it('decodes every agreement program instruction by its discriminator into the agreement\'s action', () => {
        const names = ['create', 'fund', 'attest', 'execute', 'cancel', 'expire'];
        const rows = names.map((name, at) => ({ raw: tx(`${name}-tx`, [agreementIx(name, ACCOUNT, { index: at })]) }));
        const events = chainEvents(rows, { agreementsByAccount: index, decode: raw => raw, book: { entryFor: () => null } });
        expect(events.map(event => event.action.type)).toEqual(['mint', 'fund', 'attest', 'execute', 'cancel', 'expire']);
        expect(events[1].action).toEqual({ type: 'fund', agreementCid: AGREEMENT, lamports: '5000' });
        expect(events[0]).toMatchObject({
            id: 'chain:create-tx:0:mint', source: 'live', entity: { type: 'agreement', id: AGREEMENT }, agreementAccount: ACCOUNT, ok: true,
            actor: { id: SPONSOR, kind: 'human', controller: 'human', wallet: SPONSOR }, transaction: 'create-tx',
            message: `${SPONSOR} submitted mint for agreement ${AGREEMENT}.`,
            provenance: { source: 'solana_transaction', slot: 42, program: AGREEMENT_PROGRAM_ID, instruction: 'create' }
        });
    });

    it('maps market and pledge instructions by their agreement account, or a market PDA, and keeps their side and amount', () => {
        const rows = [
            { raw: tx('stake-tx', [marketIx('buy', [{ role: 'market', address: MARKET }, { role: 'proposal', address: ACCOUNT }, { role: 'buyer', address: HUMAN, signer: true }], { side: 1, shares: '1500000', max_cost: '1200000' })]) },
            { raw: tx('claim-tx', [marketIx('claim_lmsr', [{ role: 'market', address: MARKET }, { role: 'owner', address: HUMAN, signer: true }])]) },
            { raw: tx('donate-tx', [{ index: 0, inner: false, program: { name: 'proposal_pledge', address: 'pledge-program' }, action: 'donate', args: { amount: '50000' },
                accounts: [{ role: 'escrow', address: 'escrow' }, { role: 'proposal', address: RECORDED_ACCOUNT }, { role: 'donor', address: HUMAN, signer: true }] }]) }
        ];
        const events = chainEvents(rows, { agreementsByAccount: index, decode: raw => raw, book: { entryFor: () => null } });
        expect(events.map(event => [event.action, event.entity.id])).toEqual([
            [{ type: 'stake', agreementCid: AGREEMENT, marketAddress: MARKET, side: 'yes', maxCost: '1.2', shares: '1500000' }, AGREEMENT],
            [{ type: 'claim', agreementCid: AGREEMENT, marketAddress: MARKET }, AGREEMENT],
            [{ type: 'donate', agreementCid: RECORDED, amount: '0.05' }, RECORDED]
        ]);
        expect(events[0].actor).toMatchObject({ id: HUMAN, kind: 'human' });
    });

    it('leaves out inner instructions, unknown discriminators, foreign accounts and other programs\' instructions', () => {
        const foreign = agreementAccountOf(AGREEMENT, OTHER_SPONSOR);
        const unknown = { ...agreementIx('create', ACCOUNT), data: encodeBase58(Buffer.alloc(8, 7)) };
        const rows = [{ raw: tx('mixed-tx', [
            { ...agreementIx('execute', ACCOUNT), inner: true },
            unknown,
            agreementIx('execute', foreign),
            agreementIx('execute', agreementAccountOf(RECORDED, SPONSOR)),
            marketIx('create_market', [{ role: 'market', address: 'not-indexed' }, { role: 'proposal', address: 'not-an-agreement' }]),
            { index: 5, inner: false, program: { name: 'proposal_nft', address: 'nft' }, action: 'accept_proposal', accounts: [{ role: 'proposal', address: ACCOUNT }] }
        ]) }, { raw: { status: 'success' } }];
        expect(chainEvents(rows, { agreementsByAccount: index, decode: raw => raw, book: { entryFor: () => null } })).toEqual([]);
    });

    it('names an agent by its persona from the address book and marks a failed transaction', () => {
        const book = { entryFor: address => (address === SPONSOR ? { persona: 'densifier-01' } : null) };
        const [event] = chainEvents([{ raw: tx('failed-tx', [agreementIx('execute', ACCOUNT)], { status: 'failed' }) }], { agreementsByAccount: index, decode: raw => raw, book });
        expect(event).toMatchObject({ ok: false, actor: { id: SPONSOR, name: 'densifier-01', kind: 'agent', controller: 'algorithm' } });
    });
});

describe('index events', () => {
    it('makes one propose event per agreement and one design event per design, when the index received them', () => {
        expect(agreementEvents([agreementRow(AGREEMENT)])).toEqual([{
            id: `agreement:${AGREEMENT}:proposed`, source: 'live', action: { type: 'propose', agreementCid: AGREEMENT },
            entity: { type: 'agreement', id: AGREEMENT }, ok: true, transaction: null,
            occurredAt: '2026-10-21T10:00:00Z', recordedAt: '2026-10-21T10:00:00Z', message: 'Agreement Pocket park deal was proposed.'
        }]);
        const created = new Date('2026-10-21T09:00:00Z');
        expect(designEvents([{ cid: DESIGN, title: null, author: 'TESTQA', created_at: created }])[0]).toMatchObject({
            id: `design:${DESIGN}:published`, action: { type: 'design', designCid: DESIGN }, entity: { type: 'design', id: DESIGN },
            actor: { id: 'TESTQA', name: 'TESTQA', kind: 'unknown', controller: 'unknown' },
            occurredAt: '2026-10-21T09:00:00.000Z', message: `Design ${DESIGN} was published.`
        });
        expect(designEvents([{ cid: DESIGN, title: null, created_at: created }])[0]).not.toHaveProperty('actor');
    });
});

describe('GET /activity/recent', () => {
    it('serves proposed agreements and confirmed outcomes, bets and support, newest first, placed on the map', async () => {
        const pool = poolFor({
            transactions: [
                { raw: tx('execute-tx', [agreementIx('execute', ACCOUNT)], { time: '2026-10-21T13:00:00Z' }), signature: 'execute-tx' },
                { raw: tx('fund-tx', [agreementIx('fund', ACCOUNT)], { time: '2026-10-21T13:30:00Z' }), signature: 'fund-tx' },
                { raw: tx('failed-tx', [agreementIx('cancel', ACCOUNT)], { status: 'failed', time: '2026-10-21T14:00:00Z' }), signature: 'failed-tx' }
            ],
            marketTransactions: [{ raw: tx('stake-tx', [marketIx('buy', [{ role: 'proposal', address: ACCOUNT }], { side: 0, shares: '20000', max_cost: '18000' })], { time: '2026-10-21T12:30:00Z' }), signature: 'stake-tx' }]
        });
        const response = await request(appFor(pool)).get('/activity/recent?limit=4');

        expect(response.status).toBe(200);
        // Identical for every visitor and memoized for 20 s, so a browser may reuse it briefly.
        expect(response.headers['cache-control']).toBe('public, max-age=15');
        // fund is detail for the explorer; a failed cancel is no outcome.
        expect(response.body.events.map(event => event.action.type)).toEqual(['execute', 'stake', 'propose', 'propose']);
        expect(response.body.events[0]).toMatchObject({
            action: { type: 'execute', agreementCid: AGREEMENT }, entity: { type: 'agreement', id: AGREEMENT },
            agreementName: 'Pocket park deal', designGoal: 'park', cityId: 'zagreb', location: { lat: 45.81, lon: 15.91 }, transaction: 'execute-tx'
        });
        expect(response.body.events[1].action).toEqual({ type: 'stake', agreementCid: AGREEMENT, side: 'no', maxCost: '0.018', shares: '20000' });
        expect(response.body.events.find(event => event.entity.id === RECORDED)).not.toHaveProperty('location');
        expect(pool.calls.find(call => call.sql.includes('ORDER BY a.created_at')).params).toEqual([4]);
        expect(pool.calls.find(call => call.sql.includes('consensus.solana_transaction') && !call.sql.includes('touched_addresses')).params).toEqual([16]);
        expect(pool.calls.find(call => call.sql.includes('touched_addresses')).params).toEqual([MARKET_PROGRAM_ID, 8]);
    });

    it('defaults to twelve, caps at thirty, and answers 500 when the database fails', async () => {
        const pool = poolFor();
        await request(appFor(pool)).get('/activity/recent');
        await request(appFor(pool)).get('/activity/recent?limit=999');
        const proposedCalls = pool.calls.filter(call => call.sql.includes('ORDER BY a.created_at') && !call.sql.includes(WITH_ACCOUNT_SQL));
        expect(proposedCalls.map(call => call.params)).toEqual([[12], [30]]);
        const failing = { query: async () => { throw new Error('connection refused'); } };
        const response = await request(appFor(failing)).get('/activity/recent');
        expect(response.status).toBe(500);
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.body).toEqual({ error: 'Failed to read recent activity', source: 'live' });
    });

    it('bounds the account index to the scan window, newest first', async () => {
        const pool = poolFor();
        await request(appFor(pool)).get('/activity/recent');
        const index = pool.calls.find(call => call.sql.includes(WITH_ACCOUNT_SQL));
        expect(index.sql).toMatch(new RegExp(`ORDER BY a\\.created_at DESC, a\\.cid LIMIT ${ACTIVITY_SCAN_WINDOW}\\s*$`));
    });

    it('reads once for concurrent and repeated requests with the same limit, again for another limit', async () => {
        const pool = poolFor();
        const app = appFor(pool);
        const answers = await Promise.all([request(app).get('/activity/recent?limit=4'), request(app).get('/activity/recent?limit=4&junk=1')]);
        await request(app).get('/activity/recent?limit=4');
        expect(answers.map(answer => answer.status)).toEqual([200, 200]);
        expect(answers[1].body).toEqual(answers[0].body);
        const proposedReads = () => pool.calls.filter(call => call.sql.includes('ORDER BY a.created_at') && !call.sql.includes(WITH_ACCOUNT_SQL));
        expect(proposedReads()).toHaveLength(1);
        await request(app).get('/activity/recent?limit=5');
        expect(proposedReads().map(call => call.params)).toEqual([[4], [5]]);
    });

    it('does not keep a failure: the next request reads again', async () => {
        let fail = true;
        const healthy = poolFor();
        const pool = { query: async (...args) => { if (fail) throw new Error('connection refused'); return healthy.query(...args); } };
        const app = appFor(pool);
        expect((await request(app).get('/activity/recent')).status).toBe(500);
        fail = false;
        expect((await request(app).get('/activity/recent')).status).toBe(200);
    });
});

describe('recentWithBets', () => {
    it('keeps up to half the landing feed for bets when a burst of new agreements is newer', () => {
        const at = minute => `2026-10-10T10:${String(minute).padStart(2, '0')}:00Z`;
        const proposed = Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, action: { type: 'propose' }, occurredAt: at(30 + i) }));
        const bets = Array.from({ length: 8 }, (_, i) => ({ id: `b${i}`, action: { type: i % 2 ? 'stake' : 'claim' }, occurredAt: at(i) }));
        const feed = recentWithBets([...bets, ...proposed], 12);
        expect(feed).toHaveLength(12);
        expect(feed.filter(event => event.id.startsWith('b')).map(event => event.id)).toEqual(['b7', 'b6', 'b5', 'b4', 'b3', 'b2']);
        expect(feed.slice(0, 6).map(event => event.id)).toEqual(['p19', 'p18', 'p17', 'p16', 'p15', 'p14']);
        expect(recentWithBets(bets, 12)).toHaveLength(8);
        expect(recentWithBets([...proposed, bets[0]], 12).filter(event => event.action.type === 'propose')).toHaveLength(11);
    });
});

// A proposer run: the design and agreement it published for its pick, the mint and the stake.
const run = {
    run_id: '2026-10-21-densifier-01', persona: 'densifier-01', mode: 'live', status: 'done', stage: 'staked',
    started_at: '2026-10-21T08:00:00Z', updated_at: '2026-10-21T08:05:00Z',
    summary: {
        controller: 'algorithm', lens: 'LensKey1111111111111111111111111111111111111',
        picks: [{ candidateId: 'c1', name: 'Courtyard homes', rationale: 'Six storeys on a parcel it owns.' }],
        designs: { c1: { cid: DESIGN } }, agreements: { c1: { cid: AGREEMENT } }, mints: { c1: { account: ACCOUNT } },
        activities: [
            { action: { type: 'design', designCid: DESIGN }, entity: { type: 'design', id: DESIGN }, actor: { id: 'densifier-01', name: 'densifier-01', controller: 'algorithm' }, recordedAt: '2026-10-21T08:01:00Z' },
            { action: { type: 'propose', agreementCid: AGREEMENT }, entity: { type: 'agreement', id: AGREEMENT }, actor: { id: 'densifier-01', name: 'densifier-01' }, recordedAt: '2026-10-21T08:02:00Z' },
            { action: { type: 'mint', agreementCid: AGREEMENT }, entity: { type: 'agreement', id: AGREEMENT }, transaction: 'create-tx', actor: { id: 'densifier-01', name: 'densifier-01' }, recordedAt: '2026-10-21T08:03:00Z' },
            { action: { type: 'stake', agreementCid: AGREEMENT, side: 'yes' }, entity: { type: 'agreement', id: AGREEMENT }, transaction: 'stake-tx', actor: { id: 'other-persona', name: 'other-persona' }, recordedAt: '2026-10-21T08:04:00Z' }
        ]
    }
};

describe('agent run events', () => {
    it('projects a run\'s recorded activities on designs and agreements with the rationale of the pick behind them', () => {
        const book = { entries: [{ kind: 'wallet', persona: 'densifier-01', address: SPONSOR }] };
        const events = runEvents(run, book);
        expect(events.map(event => [event.id, event.action.type, event.entity.type])).toEqual([
            [`activity:${run.run_id}:0`, 'design', 'design'], [`activity:${run.run_id}:1`, 'propose', 'agreement'],
            [`activity:${run.run_id}:2`, 'mint', 'agreement'], [`activity:${run.run_id}:3`, 'stake', 'agreement']
        ]);
        expect(events.every(event => event.rationale === 'Six storeys on a parcel it owns.' && event.runId === run.run_id)).toBe(true);
        expect(events[2].provenance).toEqual({ runId: run.run_id, stage: 'staked', mode: 'live', transaction: 'create-tx' });
        // The run's wallet fills its own persona's events, never another actor's.
        expect(events[0].actor.wallet).toBe(SPONSOR);
        expect(events[3].actor).not.toHaveProperty('wallet');
    });

    it('shows that a run ran when it recorded no activity, without inventing model provenance', () => {
        const [event] = runEvents({ ...run, status: 'done', stage: 'chosen', summary: { controller: 'algorithm', picks: [] } });
        expect(event).toMatchObject({ id: `run:${run.run_id}:chosen`, action: { type: 'run_status', stage: 'chosen' }, actor: { controller: 'algorithm' }, model: null });
        expect(event.message).toBe(`densifier-01 agent run done: chosen.`);
    });

    it('keeps each pick\'s design, agreement and account, the lens and exact costs in the drill-down', () => {
        const detail = runDetail(run, [{
            item: 'c1', provider: 'anthropic', model: 'claude-x', batch_id: 'msgbatch-1', input_tokens: 120, output_tokens: 45,
            cache_read_tokens: 0, cache_creation_tokens: 0, usd: '0.005400', created_at: '2026-10-21T08:03:00Z'
        }]);
        expect(detail).toMatchObject({
            id: run.run_id, role: 'proposer', controller: 'algorithm', modelCostUsd: 0.0054, lens: run.summary.lens,
            costs: [{ usd: 0.0054, inputTokens: 120, batchId: 'msgbatch-1' }]
        });
        expect(detail.picks).toEqual([{ candidateId: 'c1', name: 'Courtyard homes', rationale: 'Six storeys on a parcel it owns.', designCid: DESIGN, agreementCid: AGREEMENT, agreementAccount: ACCOUNT }]);
    });

    it('recognises legacy LLM runs from their batch and cost evidence', () => {
        expect(controllerOf({ batchId: 'msgbatch-legacy', pickCostUsd: 0.0054 })).toBe('llm');
        expect(controllerOf({ decisionResult: { controller: 'collect' } })).toBe('collect');
        expect(controllerOf({})).toBe('algorithm');
    });

    it('uses only a city recorded on the run and normalizes case and whitespace', () => {
        const recorded = runEvents({ ...run, summary: { city: ` ${ROWS[0].city.toUpperCase()} `, activities: [
            { action: { type: 'design' }, entity: { type: 'design', id: DESIGN } }
        ] } })[0];
        expect(recorded.cityId).toBe(ROWS[0].city);

        const unlocated = runEvents({ ...run, summary: { wallet: SPONSOR, mints: { c1: { account: ACCOUNT } }, activities: [
            { action: { type: 'propose', agreementCid: AGREEMENT }, entity: { type: 'agreement', id: AGREEMENT } }
        ] } })[0];
        expect(unlocated).not.toHaveProperty('cityId');
    });
});

describe('GET /agent/activity', () => {
    it('keeps separate instructions and ambiguous unsigned activities on the same agreement', async () => {
        const instruction = marketIx('buy', [{ role: 'proposal', address: ACCOUNT }, { role: 'buyer', signer: true, address: HUMAN }]);
        const app = appFor(poolFor({
            proposed: [], transactions: [{ raw: tx('two-bets', [instruction, { ...instruction, index: 1 }]) }],
            runs: [{ ...run, summary: { wallet: HUMAN, activities: [{ id: 'unsigned', action: { type: 'stake', agreementCid: AGREEMENT },
                entity: { type: 'agreement', id: AGREEMENT }, recordedAt: '2026-10-21T12:00:01Z' }] } }]
        }));
        const response = await request(app).get('/agent/activity?action=stake');
        expect(response.body.events.map(event => event.id)).toEqual(['chain:two-bets:0:stake', 'chain:two-bets:1:stake', 'unsigned']);
        expect(response.body.events[2].transaction).toBeUndefined();
    });

    it.each(['open-tx', null])('reconciles a market opening before filtering and paging (run signature %s)', async signature => {
        const opened = { id: 'opened', action: { type: 'openMarket', agreementCid: AGREEMENT },
            entity: { type: 'agreement', id: AGREEMENT }, transaction: signature,
            recordedAt: signature ? '2026-10-21T12:30:00Z' : '2026-10-21T12:00:04Z',
            message: 'Opened the market for Pocket park deal.' };
        const market = (id, wallet, account, time, status = 'success') => ({ raw: tx(id, [marketIx('create_lmsr_market', [
            { role: 'proposal', address: account }, { role: 'creator', signer: true, address: wallet }
        ])], { time, status }) });
        const now = '2026-10-21T12:00:00Z';
        const app = appFor(poolFor({
            runs: [{ ...run, summary: { wallet: HUMAN, activities: [opened] } }],
            proposed: [], transactions: [
                market('other-actor', SPONSOR, ACCOUNT, now), market('other-agreement', HUMAN, RECORDED_ACCOUNT, now),
                market('older', HUMAN, ACCOUNT, '2026-10-21T11:59:00Z'), market('failed', HUMAN, ACCOUNT, now, 'failed'),
                market('open-tx', HUMAN, ACCOUNT, now)
            ]
        }));
        const all = await request(app).get('/agent/activity?action=createMarket');
        expect(all.body.events.map(event => event.transaction).sort()).toEqual(['failed', 'older', 'open-tx', 'other-actor', 'other-agreement']);
        expect(all.body.events.find(event => event.transaction === 'open-tx')).toMatchObject({
            id: 'opened', runId: run.run_id, message: opened.message, action: { type: 'createMarket' }
        });
        const page = await request(app).get('/agent/activity?action=createMarket&limit=1');
        expect(page.body.events.map(event => event.id)).toEqual(['opened']);
    });

    const stakeRow = { raw: tx('human-stake-tx', [marketIx('buy', [{ role: 'proposal', address: ACCOUNT }, { role: 'buyer', address: HUMAN, signer: true }], { side: 1, shares: '10000', max_cost: '9000' })], { time: '2026-10-21T09:00:00Z' }) };
    const mintRow = { raw: tx('create-tx', [agreementIx('create', ACCOUNT)], { time: '2026-10-21T08:03:30Z' }) };
    const pool = () => poolFor({
        runs: [run], transactions: [mintRow, stakeRow], proposed: [agreementRow(AGREEMENT)],
        designs: [{ cid: DESIGN, city: agreementRow(AGREEMENT).city, goal: 'park', title: 'Pocket park', author: 'TESTQA', bounds: BOUNDS, created_at: '2026-10-21T07:59:00Z' }]
    });

    it('merges index, chain and run events: a run\'s record replaces the index\'s and the decoded chain\'s copy', async () => {
        const response = await request(appFor(pool())).get('/agent/activity');
        expect(response.status).toBe(200);
        const keyed = response.body.events.map(event => `${event.action.type}:${event.runId ?? '-'}`);
        // One design, one propose and one mint (the run's), the run's stake and the human's decoded stake.
        expect(keyed.sort()).toEqual(['design:2026-10-21-densifier-01', 'mint:2026-10-21-densifier-01', 'propose:2026-10-21-densifier-01', 'stake:-', 'stake:2026-10-21-densifier-01']);
        const design = response.body.events.find(event => event.action.type === 'design');
        expect(design).toMatchObject({ designName: 'Pocket park', designGoal: 'park', cityId: agreementRow(AGREEMENT).city, location: { lat: 45.81, lon: 15.91 }, actor: { name: 'densifier-01', controller: 'algorithm' } });
        const chainStake = response.body.events.find(event => event.action.type === 'stake' && !event.runId);
        expect(chainStake).toMatchObject({ actor: { id: HUMAN }, agreementName: 'Pocket park deal', action: { side: 'yes', maxCost: '0.009', shares: '10000' } });
        expect(response.body).toMatchObject({ count: 5, source: 'live' });
        expect(response.body).not.toHaveProperty('scanWindow');
    });

    it('filters by agreement, action, actor, run and source over a wider bounded window', async () => {
        const filtered = pool();
        const byAgreement = await request(appFor(filtered)).get(`/agent/activity?agreement=${AGREEMENT}`);
        expect(byAgreement.body.events.map(event => event.action.type).sort()).toEqual(['mint', 'propose', 'stake', 'stake']);
        expect(byAgreement.body).toMatchObject({ filters: { agreement: AGREEMENT }, scanWindow: ACTIVITY_SCAN_WINDOW });
        expect(filtered.calls.find(call => call.sql.includes('consensus.agent_run')).params).toEqual([ACTIVITY_SCAN_WINDOW]);
        const stakes = await request(appFor(pool())).get(`/agent/activity?action=stake&run=${run.run_id}`);
        expect(stakes.body.events).toHaveLength(1);
        expect(stakes.body.events[0]).toMatchObject({ action: { type: 'stake' }, runId: run.run_id });
        expect((await request(appFor(pool())).get(`/agent/activity?actor=${HUMAN}`)).body.events.map(event => event.action.type)).toEqual(['stake']);
        expect((await request(appFor(pool())).get(`/agent/activity?agreement=${RECORDED}`)).body.count).toBe(0);
        expect((await request(appFor(pool())).get('/agent/activity?source=simulation')).body.count).toBe(0);
    });

    it('filters recorded city aliases before the final limit and leaves unscoped activity intact', async () => {
        const localCity = ROWS[0].city;
        const localOlder = agreementRow(cidOfObject({ cityCase: 'local-older' }), {
            city: localCity, title: 'Local older', created_at: '2026-10-21T08:00:00Z'
        });
        const localNewer = agreementRow(cidOfObject({ cityCase: 'local-newer' }), {
            city: localCity, title: 'Local newer', created_at: '2026-10-21T09:00:00Z'
        });
        const split = agreementRow(cidOfObject({ cityCase: 'split' }), {
            city: 'split', title: 'Split', created_at: '2026-10-21T11:00:00Z'
        });
        const unlocated = agreementRow(cidOfObject({ cityCase: 'unlocated' }), {
            city: null, title: 'Unlocated', created_at: '2026-10-21T12:00:00Z'
        });
        const activityPool = () => poolFor({ proposed: [localOlder, localNewer, split, unlocated], withAccount: [] });

        const limited = await request(appFor(activityPool())).get('/agent/activity').query({ city: localCity.toUpperCase(), limit: 1 });
        expect(limited.status).toBe(200);
        expect(limited.body.events.map(event => event.agreementName)).toEqual(['Local newer']);
        expect(limited.body.events[0].cityId).toBe(localCity);
        expect(limited.body).toMatchObject({ filters: { city: localCity }, scanWindow: ACTIVITY_SCAN_WINDOW });

        const normalized = await request(appFor(activityPool())).get('/agent/activity').query({ city: ` ${localCity.toUpperCase()} `, limit: 10 });
        expect(normalized.body.events.map(event => event.agreementName)).toEqual(['Local older', 'Local newer']);
        expect(normalized.body.events.every(event => event.cityId === localCity)).toBe(true);

        const unknown = await request(appFor(activityPool())).get('/agent/activity?city=not-a-city');
        expect(unknown.body).toMatchObject({ count: 0, filters: { city: 'not-a-city' } });

        const unscoped = await request(appFor(activityPool())).get('/agent/activity?limit=10');
        expect(unscoped.body.events.map(event => event.agreementName)).toEqual(['Local older', 'Local newer', 'Split', 'Unlocated']);
        expect(unscoped.body.count).toBe(4);
        expect(unscoped.body.events.find(event => event.agreementName === 'Unlocated').cityId).toBeNull();
    });

    it('filters agent-run events by recorded city and does not infer a city from an account', async () => {
        const cityRun = { ...run, run_id: 'recorded-city-run', updated_at: '2026-10-21T10:00:00Z', summary: {
            city: ` ${ROWS[0].city.toUpperCase()} `, activities: [{ action: { type: 'propose', agreementCid: RECORDED }, entity: { type: 'agreement', id: RECORDED } }]
        } };
        const unlocatedRun = { ...run, run_id: 'unlocated-account-run', updated_at: '2026-10-21T11:00:00Z', summary: {
            wallet: SPONSOR, mints: { c1: { account: ACCOUNT } },
            activities: [{ action: { type: 'stake', agreementCid: AGREEMENT }, entity: { type: 'agreement', id: AGREEMENT } }]
        } };
        const runPool = () => poolFor({ proposed: [], withAccount: [agreementRow(RECORDED, { city: null })], runs: [cityRun, unlocatedRun] });

        const scoped = await request(appFor(runPool())).get('/agent/activity').query({ city: ROWS[0].city });
        expect(scoped.body.events.map(event => event.runId)).toEqual(['recorded-city-run']);
        expect(scoped.body.events[0].cityId).toBe(ROWS[0].city);
        const all = await request(appFor(runPool())).get('/agent/activity');
        expect(all.body.events).toHaveLength(2);
        expect(all.body.events.find(event => event.runId === 'unlocated-account-run')).not.toHaveProperty('cityId');
    });

    it('shares one read per limit and filters, and reads again for another filter', async () => {
        const memoPool = poolFor();
        const app = appFor(memoPool);
        await Promise.all([request(app).get('/agent/activity?limit=10'), request(app).get('/agent/activity?limit=10')]);
        await request(app).get('/agent/activity?limit=10');
        const runReads = () => memoPool.calls.filter(call => call.sql.includes('consensus.agent_run'));
        expect(runReads()).toHaveLength(1);
        await request(app).get('/agent/activity?limit=10&source=live');
        expect(runReads().map(call => call.params)).toEqual([[10], [ACTIVITY_SCAN_WINDOW]]);
    });

    it('bounds the window to 250 without filters', async () => {
        const bounded = pool();
        const response = await request(appFor(bounded)).get('/agent/activity?limit=999');
        expect(response.status).toBe(200);
        expect(bounded.calls.find(call => call.sql.includes('consensus.agent_run')).params).toEqual([250]);
        expect(bounded.calls.find(call => call.sql.includes('consensus.solana_transaction')).params).toEqual([250]);
    });

    it('paginates activity pages with offset, hasMore and nextOffset', async () => {
        const items = [1, 2, 3, 4, 5].map(n => agreementRow(cidOfObject({ pageItem: n }), {
            city: 'zagreb', title: `Deal ${n}`, created_at: `2026-10-21T0${n}:00:00Z`
        }));
        const app = appFor(poolFor({ proposed: items, withAccount: [] }));
        const first = await request(app).get('/agent/activity?limit=2&offset=0');
        expect(first.status).toBe(200);
        expect(first.body.events.map(e => e.agreementName)).toEqual(['Deal 4', 'Deal 5']);
        expect(first.body).toMatchObject({ count: 2, limit: 2, offset: 0, hasMore: true, nextOffset: 2 });

        const second = await request(app).get('/agent/activity?limit=2&offset=2');
        expect(second.body.events.map(e => e.agreementName)).toEqual(['Deal 2', 'Deal 3']);
        expect(second.body).toMatchObject({ count: 2, limit: 2, offset: 2, hasMore: true, nextOffset: 4 });

        const last = await request(app).get('/agent/activity?limit=2&offset=4');
        expect(last.body.events.map(e => e.agreementName)).toEqual(['Deal 1']);
        expect(last.body).toMatchObject({ count: 1, limit: 2, offset: 4, hasMore: false, nextOffset: null });
    });

    it('matches actors by id, wallet or name, agreements by entity or action, and ignores empty filters', () => {
        const event = { source: 'live', actor: { id: 'a1', wallet: 'w1', name: 'Mira' }, action: { type: 'claim', agreementCid: AGREEMENT }, entity: { type: 'agreement', id: AGREEMENT }, runId: 'r1' };
        for (const actor of ['a1', 'w1', 'Mira']) expect(matchesActivityFilters(event, { actor })).toBe(true);
        expect(matchesActivityFilters(event, { actor: 'x' })).toBe(false);
        expect(matchesActivityFilters(event, { agreement: AGREEMENT })).toBe(true);
        expect(matchesActivityFilters({ ...event, entity: { type: 'design', id: DESIGN } }, { agreement: AGREEMENT })).toBe(true);
        expect(matchesActivityFilters({ ...event, entity: { type: 'design', id: DESIGN }, action: { type: 'design' } }, { agreement: AGREEMENT })).toBe(false);
        expect(activityFilters({ actor: '  ', action: ' stake ', agreement: AGREEMENT, city: ` ${ROWS[0].city.toUpperCase()} `, proposal: 'p1', unknown: 'x' }))
            .toEqual({ action: 'stake', agreement: AGREEMENT, city: ROWS[0].city });
        expect(matchesActivityFilters({ ...event, cityId: ` ${ROWS[0].city.toUpperCase()} ` }, { city: ROWS[0].city })).toBe(true);
        expect(matchesActivityFilters({ ...event, cityId: null }, { city: ROWS[0].city })).toBe(false);
    });
});

describe('agent runs', () => {
    it('serves a run with its events and immutable cost rows, and 404 for an unknown one', async () => {
        const pool = poolFor({ runs: [run], costs: [{ item: 'c1', provider: 'anthropic', model: 'claude-x', batch_id: 'b1', input_tokens: 1, output_tokens: 2, cache_read_tokens: 0, cache_creation_tokens: 0, usd: '0.01', created_at: '2026-10-21T08:03:00Z' }] });
        const response = await request(appFor(pool)).get(`/agent/runs/${run.run_id}`);
        expect(response.status).toBe(200);
        expect(response.body.run).toMatchObject({ id: run.run_id, costs: [{ usd: 0.01 }], picks: [{ agreementCid: AGREEMENT }] });
        expect(response.body.events).toHaveLength(4);
        expect((await request(appFor(poolFor({ runs: [] }))).get('/agent/runs/nothing')).status).toBe(404);
    });

    it('lists recent runs filtered by controller and refuses an unknown controller', async () => {
        const supporter = { ...run, run_id: '2026-10-21-supporter-01', persona: 'supporter-01',
            summary: { role: 'supporter', controller: 'algorithm', wallet: 'wallet-2', outcome: 'completed', support: { type: 'pledge', agreementCid: AGREEMENT } } };
        const llmRun = { ...run, run_id: '2026-10-21-llm', summary: { batchId: 'msgbatch-1', pickCostUsd: 0.01 } };
        const pool = poolFor({ runs: [supporter, llmRun] });
        const response = await request(appFor(pool)).get('/agent/runs?controller=algorithm&limit=10');
        expect(response.status).toBe(200);
        expect(response.body.count).toBe(1);
        expect(response.body.runs[0]).toMatchObject({ id: '2026-10-21-supporter-01', role: 'supporter', wallet: 'wallet-2', support: { type: 'pledge', agreementCid: AGREEMENT } });
        expect((await request(appFor(pool)).get('/agent/runs?controller=magic')).status).toBe(400);
    });
});

// One actor's history (readActorActivity): its records are asked of each source by its author text,
// persona and wallet, so its old proposals are found behind everyone's newer events; author texts that
// name a persona resolve to that persona's actor.
describe('actor-scoped activity', () => {
    const BOT = 'affordabot';
    const BOT_WALLET = Keypair.generate().publicKey.toBase58();
    const personas = [{ name: BOT, wallet: BOT_WALLET }];
    const book = { entries: [{ kind: 'wallet', persona: BOT, address: BOT_WALLET }],
        entryFor: address => (address === BOT_WALLET ? { kind: 'wallet', persona: BOT, address } : null) };
    const at = minutes => new Date(Date.UTC(2026, 9, 1) + minutes * 60000).toISOString();
    const designRow = (n, author, minutes) => ({ cid: cidOfObject({ actorDesign: n }), city: 'london', goal: 'buildings', title: `Design ${n}`, author, bounds: null, created_at: at(minutes) });
    const lower = value => String(value ?? '').trim().toLowerCase();
    const newest = (rows, field) => rows.slice().sort((a, b) => Date.parse(b[field]) - Date.parse(a[field]));

    // A pool that answers as the database would: actor clauses filter by their parameters, every
    // statement keeps its LIMIT (newest first).
    function actorPool({ designs = [], agreements = [], runs = [] } = {}) {
        const calls = [];
        return {
            calls,
            async query(sql, params = []) {
                calls.push({ sql, params });
                const limit = rows => rows.slice(0, params[0]);
                if (sql.includes('consensus.agent_run')) {
                    const scoped = sql.includes('persona = ANY') ? runs.filter(row => params[1].includes(row.persona) || params[2].includes(row.summary?.wallet)) : runs;
                    return { rows: limit(newest(scoped, 'updated_at')) };
                }
                if (sql.includes('consensus.solana_transaction')) return { rows: [] };
                if (sql.includes('FROM consensus.design') && !sql.includes('consensus.agreement')) {
                    const scoped = sql.includes('lower(btrim(author)) = ANY') ? designs.filter(row => params[1].includes(lower(row.author))) : designs;
                    return { rows: limit(newest(scoped, 'created_at')) };
                }
                if (sql.includes(WITH_ACCOUNT_SQL)) return { rows: [] };
                if (sql.includes('FROM consensus.agreement a')) {
                    const scoped = sql.includes('lower(btrim(a.author)) = ANY')
                        ? agreements.filter(row => params[1].includes(lower(row.author)) || params[2].includes(row.sponsor)) : agreements;
                    return { rows: limit(newest(scoped, 'created_at')) };
                }
                throw new Error(`unexpected statement ${sql}`);
            }
        };
    }
    const appWith = pool => {
        const app = express();
        setupAgentActivityRoute(app, pool, { personas, book, idls: {}, decode: raw => raw });
        return app;
    };

    it('attributes an agreement by its author text, and a persona\'s name to that persona\'s actor', () => {
        const context = { personaNames: personaNameIndex(personas), book };
        const [byText] = agreementEvents([agreementRow(AGREEMENT, { author: 'Ana Publisher' })], context);
        expect(byText).toMatchObject({ actor: { id: 'Ana Publisher', name: 'Ana Publisher', kind: 'unknown', controller: 'unknown' }, attribution: { basis: 'author', author: 'Ana Publisher' } });
        expect(byText.actor).not.toHaveProperty('wallet');
        const [byPersona] = designEvents([designRow(1, ' Affordabot ', 0)], context);
        expect(byPersona.actor).toEqual({ id: BOT, name: BOT, kind: 'agent', controller: 'algorithm', wallet: BOT_WALLET });
        expect(byPersona.attribution).toEqual({ basis: 'author', author: ' Affordabot ' });
        expect(authorActor('', context)).toBeNull();
        expect(authorActor('affordabot-fan', context)).toMatchObject({ id: 'affordabot-fan', kind: 'unknown' });
    });

    it('returns an actor\'s records older than the newest scan window, its proposals first, as one actor', async () => {
        // 1100 newer designs by others push the bot's three designs and its agreement out of every window.
        const designs = [...Array.from({ length: 1100 }, (_, n) => designRow(n + 10, 'Someone else', 1000 + n)),
            designRow(1, BOT, 1), designRow(2, 'AffordaBot', 2), designRow(3, BOT, 3)];
        const agreements = [agreementRow(AGREEMENT, { author: BOT, sponsor: BOT_WALLET, created_at: at(4), status: 'executed' })];
        const runs = [{ ...run, run_id: 'bot-run', persona: BOT, status: 'failed', stage: 'started', summary: {}, updated_at: at(5000), started_at: at(5000) }];
        const pool = actorPool({ designs, agreements, runs });
        const wide = await request(appWith(pool)).get('/agent/activity?source=live&limit=250');
        expect(wide.body.events.some(event => event.action.type === 'design' && event.actor?.id === BOT)).toBe(false);

        const response = await request(appWith(pool)).get(`/agent/activity?actor=${BOT}&limit=250`);
        expect(response.status).toBe(200);
        expect(response.body.events.map(event => event.action.type)).toEqual(['propose', 'design', 'design', 'design', 'run_status']);
        expect(response.body.events[0]).toMatchObject({ agreementStatus: 'executed', attribution: { basis: 'author', author: BOT } });
        expect(new Set(response.body.events.map(event => event.actor.wallet))).toEqual(new Set([BOT_WALLET]));
        expect(response.body).toMatchObject({ order: 'proposals-first', counts: { activity: 5, proposals: 4, agreements: 1, transactions: 0 }, truncated: false, hasMore: false });
        expect(response.body).not.toHaveProperty('scanWindow');
        // The design statement asked for the bot's author text, not the newest rows of everyone.
        expect(pool.calls.find(call => call.sql.includes('FROM consensus.design') && call.params.length === 2).params[1]).toEqual([BOT]);

        // The persona's wallet finds the same history, and the Actors view shows one profile for it.
        const byWallet = await request(appWith(pool)).get(`/agent/activity?actor=${BOT_WALLET}&limit=250`);
        expect(byWallet.body.events.map(event => event.id)).toEqual(response.body.events.map(event => event.id));
        const ActorExplorer = require('../../frontend/js/actor-explorer.js');
        expect(ActorExplorer.buildActorProfiles(response.body.events)).toHaveLength(1);
    });

    it('pages an actor\'s history by offset, proposals first, with hasMore and its whole counts', async () => {
        const designs = [1, 2, 3].map(n => designRow(n, BOT, n));
        const runs = [1, 2].map(n => ({ ...run, run_id: `bot-run-${n}`, persona: BOT, status: 'done', stage: 'chosen', summary: {}, updated_at: at(100 + n), started_at: at(100 + n) }));
        const app = appWith(actorPool({ designs, runs }));
        const first = await request(app).get(`/agent/activity?actor=${BOT}&limit=2`);
        expect(first.body.events.map(event => event.designName)).toEqual(['Design 3', 'Design 2']);
        expect(first.body).toMatchObject({ count: 2, offset: 0, hasMore: true, nextOffset: 2, counts: { activity: 5, proposals: 3 } });
        const second = await request(app).get(`/agent/activity?actor=${BOT}&limit=2&offset=2`);
        expect(second.body.events.map(event => event.designName || event.runId)).toEqual(['Design 1', 'bot-run-2']);
        expect(second.body).toMatchObject({ hasMore: true, nextOffset: 4 });
        const last = await request(app).get(`/agent/activity?actor=${BOT}&limit=2&offset=4`);
        expect(last.body.events.map(event => event.runId)).toEqual(['bot-run-1']);
        expect(last.body).toMatchObject({ hasMore: false, nextOffset: null });
    });

    it('orders proposals before other events and counts an actor\'s history', () => {
        const events = [
            { id: 'a', action: { type: 'run_status' }, recordedAt: at(9) },
            { id: 'b', action: { type: 'design' }, entity: { type: 'design', id: DESIGN }, recordedAt: at(1) },
            { id: 'c', action: { type: 'mint' }, entity: { type: 'agreement', id: AGREEMENT }, transaction: 'tx', recordedAt: at(8) },
            { id: 'd', action: { type: 'propose' }, entity: { type: 'agreement', id: AGREEMENT }, recordedAt: at(2) }
        ];
        expect(actorOrder(events).map(event => event.id)).toEqual(['d', 'b', 'a', 'c']);
        expect(activityCounts(events)).toEqual({ activity: 4, proposals: 2, agreements: 1, transactions: 1 });
    });
});
