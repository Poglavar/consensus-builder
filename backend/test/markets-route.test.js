// API contract for GET /markets (a city's contests of published agreements, each minted agreement with
// its pool) and GET /oracle/recipes/agreement-execution-v1: the city filter, the market subject (the
// PDA of the agreement's sponsor and CID), the shape, the per-city cache and BigInt-safe output. No test
// reaches a database or devnet: index rows and market accounts are injected.
import { createRequire } from 'node:module';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import * as web3 from '@solana/web3.js';
import { AGREEMENTS_BY_ACCOUNT_SQL, AGREEMENTS_SQL, DESIGN_LAND_SQL, DEVNET_USDC_MINT, agreementByAccount, hasAgreementMarketTerms, rowToAgreement, setupMarketsRoute } from '../routes/markets.js';
import { AGREEMENT_PROGRAM_ID, agreementAccountOf } from '../agreements/onchain.js';
import { buildAgreementExecutionRecipe } from '../oracle/market-recipe.js';
import { cidOfObject } from '../cid.js';

const require = createRequire(import.meta.url);
const marketClient = require('../../frontend/js/solana/market-client.js');
marketClient.configure({ web3 });

const SPONSOR = 'G4R6RCCcQHN9fLoExvTBBfhbw8BgvTEqhJezG3A1HvEg';
const STRANGER = 'AMbsiP9F8YY2y8n9uFdqtw7yNZZHvTWFEWSQGHKtmkoQ';
const CID = cidOfObject({ schema: 'agreement/v1', title: 'Plan-led infill' });
const RIVAL_CID = cidOfObject({ schema: 'agreement/v1', title: 'Rival' });
const ACCOUNT = agreementAccountOf(CID, SPONSOR);
const MARKET = marketClient.getMarketPda(ACCOUNT)[0].toBase58();
const onchain = (overrides = {}) => ({
    chain: 'solana', cluster: 'devnet', programId: AGREEMENT_PROGRAM_ID, account: ACCOUNT, sponsor: SPONSOR, status: 'active',
    decision: 'pending', observedAt: '2026-10-08T00:00:00.000Z', observedSlot: 100, ...overrides
});

// consensus.agreement rows as AGREEMENT_COLUMNS_SQL selects them.
function rows() {
    return [{
        cid: CID, city: 'zagreb', title: 'Plan-led infill', author: 'densifier-01', design_cids: ['design-tower'], input_parcel_ids: ['HR-335614-2311'],
        parcel_source_id: null, deadline: new Date('2026-12-31T00:00:00Z'), sponsor: SPONSOR, design_titles: ['Six storeys', ' '],
        onchain: onchain(), screenshot_url: null, screenshot_before_url: null, screenshot_pair_url: null,
        created_at: new Date('2026-10-01T10:00:00Z')
    }, {
        cid: RIVAL_CID, city: 'zagreb', title: null, author: 'someone', design_cids: ['design-park'], input_parcel_ids: ['HR-335614-2311'],
        parcel_source_id: 'hr-cadastre', deadline: null, sponsor: null, design_titles: ['A park'],
        onchain: null, screenshot_url: null, screenshot_before_url: null, screenshot_pair_url: null,
        created_at: new Date('2026-10-02T10:00:00Z')
    }];
}

// consensus.design sites as DESIGN_LAND_SQL reads them: the tower and the park overlap on the parcel.
const square = (west, south, size = 0.0003) => JSON.stringify({ type: 'MultiPolygon',
    coordinates: [[[[west, south], [west + size, south], [west + size, south + size], [west, south + size], [west, south]]]] });
const OVERLAPPING = { 'design-tower': square(15.97, 45.8), 'design-park': square(15.9701, 45.8001) };
const APART = { 'design-tower': square(15.97, 45.8), 'design-park': square(15.975, 45.8) };

const poolFor = (agreementRows = rows(), sites = OVERLAPPING) => ({
    query: vi.fn(async (sql, params) => ({
        rows: sql === DESIGN_LAND_SQL
            ? Object.entries(sites).filter(([cid]) => params[0].includes(cid)).map(([cid, site]) => ({ cid, site, tolerance_m: 0 }))
            : agreementRows
    }))
});
// The agreement reads a pool saw (the design reads beside them are not what the cache saves).
const agreementReads = pool => pool.query.mock.calls.filter(([sql]) => sql !== DESIGN_LAND_SQL);
const openPool = () => new Map([[ACCOUNT, { sponsor: SPONSOR, lenses: [STRANGER], chainStatus: 'active', deadline: '2026-12-31T00:00:00.000Z', markets: [{ address: MARKET, market: {
    b: 100_000_000n, qYes: 250000n, qNo: 0n, seed: 69_314_720n, closesAt: Math.floor(Date.parse('2026-12-31T00:00:00Z') / 1000),
    graceSeconds: 0, maxPosition: 0n, paidOut: 0n, creator: SPONSOR, resolved: false, outcome: 0
} }] }]]);

function appFor({ pool, readMarkets, now } = {}) {
    const app = express();
    setupMarketsRoute(app, pool || poolFor(), {
        env: {}, readMarkets: readMarkets || (async () => openPool()),
        now: now || (() => new Date('2026-10-09T07:00:00Z'))
    });
    return app;
}

describe('GET /markets', () => {
    it('requires a city', async () => {
        const res = await request(appFor()).get('/markets');
        expect(res.status).toBe(400);
    });

    it('serves the city\'s contests, reading pools only for accounts the sponsor and CID derive', async () => {
        const pool = poolFor();
        const readMarkets = vi.fn(async () => openPool());
        const res = await request(appFor({ pool, readMarkets })).get('/markets?city=zg');
        expect(res.status).toBe(200);
        expect(pool.query.mock.calls[0][0]).toMatch(/FROM consensus\.agreement a[\s\S]+WHERE a\.city = \$1/);
        expect(pool.query.mock.calls[0][1]).toEqual(['zg', 2000]);
        // The two agreements share a parcel, so their designs' sites are read to judge the ground.
        expect(pool.query).toHaveBeenCalledWith(DESIGN_LAND_SQL, [['design-park', 'design-tower']]);
        expect(readMarkets).toHaveBeenCalledWith([ACCOUNT], expect.arrayContaining([expect.objectContaining({ account: ACCOUNT, sponsor: SPONSOR })]));
        expect(res.body).toMatchObject({
            city: 'zg', cluster: 'devnet', agreementProgram: AGREEMENT_PROGRAM_ID,
            marketProgram: '79dH9KGrbffN37Hv1mbyUWdbHAVcCt6o2Z1VZ3c745Bn', stakeMint: DEVNET_USDC_MINT, stakeDecimals: 6,
            summary: { contests: 1, agreements: 2, markets: 1, openMarkets: 1, sharesAtomic: '250000' }
        });
        const [contest] = res.body.contests;
        expect(contest.agreements.map(entry => entry.cid)).toEqual([CID, RIVAL_CID]);
        expect(contest.agreements[0]).toMatchObject({
            cid: CID, account: ACCOUNT, title: 'Plan-led infill', designTitles: ['Six storeys'], status: 'active', chainStatus: 'active',
            deadline: '2026-12-31T00:00:00.000Z', bettable: true, canOpenMarket: true,
            markets: [{ address: MARKET, kind: 'agreement', model: 'lmsr', asset: 'devnet-usdc', creator: SPONSOR, creatorRole: 'sponsor', b: '100000000', qYes: '250000', qNo: '0', seed: '69314720', closesAt: Math.floor(Date.parse('2026-12-31T00:00:00Z') / 1000), graceSeconds: 0, maxPosition: '0', paidOut: '0', resolved: false, outcome: null, bettable: true, canSettle: false }]
        });
        // Proposed without a sponsor: never minted, so in the contest without a pool.
        expect(contest.agreements[1]).toMatchObject({ cid: RIVAL_CID, account: null, chainStatus: null, markets: [], bettable: false, canOpenMarket: false });
        expect(res.headers['cache-control']).toBe('public, max-age=10');
    });

    it('keeps agreements on one parcel apart when their designs\' sites do not overlap', async () => {
        const res = await request(appFor({ pool: poolFor(rows(), APART) })).get('/markets?city=zagreb');
        expect(res.status).toBe(200);
        // The rival is a contest of its own, and nobody minted it, so it is not listed.
        expect(res.body.summary).toMatchObject({ contests: 1, agreements: 1 });
        expect(res.body.contests[0].agreements.map(entry => entry.cid)).toEqual([CID]);
    });

    it('caches a city for a short while and keys the cache per city; fresh=1 skips it', async () => {
        const pool = poolFor();
        let clock = Date.parse('2026-10-09T07:00:00Z');
        const app = appFor({ pool, now: () => new Date(clock) });
        await request(app).get('/markets?city=zagreb');
        await request(app).get('/markets?city=zagreb');
        expect(agreementReads(pool)).toHaveLength(1);
        await request(app).get('/markets?city=sibenik');
        expect(agreementReads(pool)).toHaveLength(2);
        // Cached for 20 seconds.
        clock += 19_999;
        await request(app).get('/markets?city=zagreb');
        expect(agreementReads(pool)).toHaveLength(2);
        clock += 1;
        await request(app).get('/markets?city=zagreb');
        expect(agreementReads(pool)).toHaveLength(3);
        // Right after a confirmed transaction the sheet needs the chain's answer, not the cache's.
        await request(app).get('/markets?city=zagreb&fresh=1');
        expect(agreementReads(pool)).toHaveLength(4);
        // Each read judges the ground once, beside its agreements.
        expect(pool.query.mock.calls.filter(([sql]) => sql === DESIGN_LAND_SQL)).toHaveLength(4);
    });

    it('lets the account status the lifecycle oracle observed decide whether a bet is open', async () => {
        for (const [status, open] of [['active', true], ['executed', false], ['cancelled', false], ['expired', false]]) {
            const pool = poolFor(rows().map(row => (row.onchain ? { ...row, onchain: onchain({ status }) } : row)));
            const res = await request(appFor({ pool, readMarkets: async () => new Map([[ACCOUNT, { ...openPool().get(ACCOUNT), chainStatus: status }]]) })).get('/markets?city=zagreb');
            const entry = res.body.contests[0].agreements[0];
            // The market read is authoritative for chain status; a terminal state cannot trade.
            expect(entry, status).toMatchObject({ chainStatus: status, status, bettable: open });
        }
    });

    it('does not read a pool for an account the agreement\'s sponsor and CID do not derive', async () => {
        const readMarkets = vi.fn(async () => new Map());
        const squatted = agreementAccountOf(CID, STRANGER);
        for (const pointer of [onchain({ account: squatted }), onchain({ cluster: 'mainnet-beta' }), onchain({ chain: 'evm' })]) {
            const [row] = rows();
            const res = await request(appFor({ pool: poolFor([{ ...row, onchain: pointer }]), readMarkets })).get('/markets?city=test-city');
            expect(res.status).toBe(200);
            // No minted agreement left, so no contest.
            expect(res.body.contests).toEqual([]);
        }
        expect(readMarkets).not.toHaveBeenCalled();
    });

    it('scope=other lists every other city, each city\'s contests built apart and named by city', async () => {
        const otherCid = cidOfObject({ schema: 'agreement/v1', title: 'Harbour park' });
        const otherAccount = agreementAccountOf(otherCid, SPONSOR);
        const [minted] = rows();
        // The same parcel number in two cities: two contests, never one.
        const pool = poolFor([{ ...minted, city: 'split' }, { ...minted, cid: otherCid, city: 'rijeka', title: 'Harbour park',
            onchain: onchain({ account: otherAccount }), created_at: new Date('2026-10-03T10:00:00Z') }, { ...minted, city: 'zagreb' }]);
        const app = appFor({ pool, readMarkets: async () => openPool() });
        const res = await request(app).get('/markets?city=zagreb&scope=other');
        expect(res.status).toBe(200);
        expect(pool.query.mock.calls[0][0]).toMatch(/WHERE a\.city IS NOT NULL/);
        expect(pool.query.mock.calls[0][1]).toEqual([2000]);
        expect(res.body).toMatchObject({ city: 'zagreb', scope: 'other', summary: { contests: 2, agreements: 2 } });
        expect(res.body.contests.map(contest => contest.city).sort()).toEqual(['rijeka', 'split']);
        expect(res.body.contests.flatMap(contest => contest.agreements.map(entry => entry.cid)).sort()).toEqual([CID, otherCid].sort());
        // Its own cache entry: the city list is read separately.
        await request(app).get('/markets?city=zagreb');
        expect(agreementReads(pool)).toHaveLength(2);
        expect(agreementReads(pool)[1][0]).toMatch(/WHERE a\.city = \$1/);
        // Every city's World tab shares the one read, each leaving its own city out.
        const fromSplit = await request(app).get('/markets?city=split&scope=other');
        expect(agreementReads(pool)).toHaveLength(2);
        expect(fromSplit.body.contests.map(contest => contest.city).sort()).toEqual(['rijeka', 'zagreb']);
    });

    it('warmWorld reads the World list ahead of the first visitor, so the first World tab is answered from it', async () => {
        const pool = poolFor();
        const readMarkets = vi.fn(async () => openPool());
        const app = express();
        const markets = setupMarketsRoute(app, pool, { env: {}, readMarkets, now: () => new Date('2026-10-09T07:00:00Z') });
        expect(pool.query).not.toHaveBeenCalled();
        await markets.warmWorld();
        expect(readMarkets).toHaveBeenCalledTimes(1);
        const res = await request(app).get('/markets?city=sibenik&scope=other');
        expect(res.status).toBe(200);
        expect(res.body.summary.agreements).toBeGreaterThan(0);
        expect(agreementReads(pool)).toHaveLength(1);
    });

    it('paginates contests when limit or offset is given while keeping full summary totals', async () => {
        const secondCid = cidOfObject({ schema: 'agreement/v1', city: 'split', title: 'Riva', n: 1 });
        const secondAccount = agreementAccountOf(secondCid, SPONSOR);
        const thirdCid = cidOfObject({ schema: 'agreement/v1', city: 'rijeka', title: 'Korzo', n: 2 });
        const thirdAccount = agreementAccountOf(thirdCid, SPONSOR);
        const [minted] = rows();
        const allRows = [
            { ...minted, city: 'zagreb' },
            { ...minted, cid: secondCid, city: 'split', title: 'Riva', design_cids: ['d-split'], input_parcel_ids: ['HR-2'], onchain: onchain({ account: secondAccount }) },
            { ...minted, cid: thirdCid, city: 'rijeka', title: 'Korzo', design_cids: ['d-rijeka'], input_parcel_ids: ['HR-3'], onchain: onchain({ account: thirdAccount }) }
        ];
        const market = [...openPool().values()][0];
        const app = appFor({
            pool: poolFor(allRows, APART),
            readMarkets: async () => new Map([[ACCOUNT, market], [secondAccount, market], [thirdAccount, market]])
        });
        const first = await request(app).get('/markets?city=zagreb&scope=other&limit=1&offset=0');
        expect(first.status).toBe(200);
        expect(first.body.contests).toHaveLength(1);
        expect(first.body).toMatchObject({ totalContests: 2, limit: 1, offset: 0, hasMore: true, nextOffset: 1 });
        expect(first.body.summary.contests).toBe(2);

        const second = await request(app).get('/markets?city=zagreb&scope=other&limit=1&offset=1');
        expect(second.body.contests).toHaveLength(1);
        expect(second.body).toMatchObject({ totalContests: 2, limit: 1, offset: 1, hasMore: false, nextOffset: null });
        expect(second.body.contests[0].id).not.toBe(first.body.contests[0].id);

        const bad = await request(app).get('/markets?city=zagreb&limit=0');
        expect(bad.status).toBe(400);
    });

    it('answers 502 when the chain read fails instead of serving half a payload', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        const res = await request(appFor({ readMarkets: async () => { throw new Error('rpc down'); } })).get('/markets?city=zagreb');
        errorSpy.mockRestore();
        expect(res.status).toBe(502);
        expect(res.body.error).toMatch(/unavailable/);
    });

    it('after its TTL serves the last good payload at once and refreshes behind it; a failed refresh keeps it', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        let clock = Date.parse('2026-10-09T07:00:00Z');
        let fail = false;
        let release = null;
        const readMarkets = vi.fn(async () => {
            if (fail) throw new Error('rpc throttled');
            if (release) await release;
            return openPool();
        });
        const app = appFor({ readMarkets, now: () => new Date(clock) });
        const first = await request(app).get('/markets?city=zagreb');
        expect(first.status).toBe(200);

        // Expired: answered from the cache while a slow refresh is still reading the chain.
        clock += 20_000;
        let finish;
        release = new Promise(resolve => { finish = resolve; });
        const stale = await request(app).get('/markets?city=zagreb');
        expect(stale.status).toBe(200);
        expect(stale.body).toEqual(first.body);
        expect(readMarkets).toHaveBeenCalledTimes(2);
        // A second request during that refresh starts no other read.
        await request(app).get('/markets?city=zagreb');
        expect(readMarkets).toHaveBeenCalledTimes(2);
        finish();
        release = null;

        // fresh=1 while the chain read fails: the last good payload, marked stale, instead of 502.
        fail = true;
        const fallback = await request(app).get('/markets?city=zagreb&fresh=1');
        errorSpy.mockRestore();
        expect(fallback.status).toBe(200);
        expect(fallback.headers['x-markets-stale']).toBe('true');
        expect(fallback.body.contests).toEqual(first.body.contests);
    });
});

describe('rowToAgreement and agreementByAccount', () => {
    it('maps an index row to the contest input, with the account only when it derives', () => {
        const [row, rival] = rows();
        expect(rowToAgreement(row)).toEqual({
            cid: CID, city: 'zagreb', title: 'Plan-led infill', author: 'densifier-01', designCids: ['design-tower'], designTitles: ['Six storeys'],
            inputParcelIds: ['HR-335614-2311'], parcelSourceId: null, planPlots: [], deadline: '2026-12-31T00:00:00.000Z',
            createdAt: '2026-10-01T10:00:00.000Z', screenshotUrl: null, screenshotBeforeUrl: null, screenshotPairUrl: null, sponsor: SPONSOR,
            account: ACCOUNT, chainStatus: 'active'
        });
        expect(rowToAgreement(rival)).toMatchObject({ title: null, account: null, chainStatus: null, deadline: null, parcelSourceId: 'hr-cadastre' });
        // An unknown status word is no status.
        expect(rowToAgreement({ ...row, onchain: onchain({ status: 'Executed' }) }).chainStatus).toBeNull();
    });

    it('carries the before and pair pictures beside the thumbnail', () => {
        const [row] = rows();
        expect(rowToAgreement({ ...row, screenshot_url: '/uploads/images/t.png', screenshot_before_url: '/uploads/images/b.png', screenshot_pair_url: '/uploads/images/p.png' }))
            .toMatchObject({ screenshotUrl: '/uploads/images/t.png', screenshotBeforeUrl: '/uploads/images/b.png', screenshotPairUrl: '/uploads/images/p.png' });
    });

    it('finds the minted agreement of an account, never a row that only claims it', async () => {
        const [row] = rows();
        const claimed = { ...row, cid: RIVAL_CID };
        const pool = { query: vi.fn(async () => ({ rows: [claimed, row] })) };
        expect(await agreementByAccount(pool, ACCOUNT)).toMatchObject({ cid: CID, account: ACCOUNT });
        expect(pool.query.mock.calls[0][0]).toMatch(/WHERE a\.onchain->>'account' = \$1/);
        expect(pool.query.mock.calls[0][1]).toEqual([ACCOUNT]);
        expect(await agreementByAccount({ query: async () => ({ rows: [claimed] }) }, ACCOUNT)).toBeNull();
    });

    it('uses the same plan and membership admission for city catalog and account lookups', () => {
        const admission = sql => sql.slice(sql.indexOf("AND p.content->>'schema'"), sql.indexOf('ELSE false END'));
        expect(admission(AGREEMENTS_SQL)).toBe(admission(AGREEMENTS_BY_ACCOUNT_SQL));
        expect(AGREEMENTS_SQL).toContain("a.content->>'planCid' IS NOT NULL");
        expect(AGREEMENTS_SQL).toContain("p.content->>'schema' = 'plan/v1'");
        expect(AGREEMENTS_SQL).toContain("NOT (a.content ? 'designs')");
        expect(AGREEMENTS_SQL).toContain("NOT (a.content ? 'designCids')");
        expect(AGREEMENTS_SQL).toContain('CASE WHEN jsonb_typeof(p.content->\'designCids\') = \'array\' THEN');
    });
});

describe('GET /oracle/recipes/agreement-execution-v1', () => {
    const recipeApp = (agreementRows = [rows()[0]]) => {
        const pool = { query: vi.fn(async (sql, params) => ({ rows: params[0] === ACCOUNT ? agreementRows : [] })) };
        return { app: appFor({ pool }), pool };
    };

    it('serves the recipe of a minted agreement, with its CID from the index and its market when given', async () => {
        const { app } = recipeApp();
        const plain = await request(app).get(`/oracle/recipes/agreement-execution-v1?agreement=${ACCOUNT}`);
        expect(plain.status).toBe(200);
        expect(plain.body.recipe).toEqual(buildAgreementExecutionRecipe({ agreementAccount: ACCOUNT, agreementCid: CID }));
        const withMarket = await request(app).get(`/oracle/recipes/agreement-execution-v1?agreement=${ACCOUNT}&market=${MARKET}`);
        expect(withMarket.body.recipe.subject).toEqual({ chain: 'solana:devnet', agreementAccount: ACCOUNT, agreementCid: CID, marketAccount: MARKET });
        expect(withMarket.body.recipe.hash).not.toBe(plain.body.recipe.hash);
    });

    it('answers 400 for an account that is not canonical base58, or a market that is not the agreement\'s pool', async () => {
        const { app, pool } = recipeApp();
        for (const query of ['', '?agreement=not-an-account', `?agreement=${ACCOUNT}0`]) {
            const res = await request(app).get(`/oracle/recipes/agreement-execution-v1${query}`);
            expect(res.status, query).toBe(400);
            expect(res.body.error).toBe('agreement must be a Solana address');
        }
        const wrongMarket = await request(app).get(`/oracle/recipes/agreement-execution-v1?agreement=${ACCOUNT}&market=${STRANGER}`);
        expect(wrongMarket.status).toBe(400);
        expect(wrongMarket.body).toEqual({ error: "market must be the agreement's market account", expected: MARKET });
        expect(pool.query).not.toHaveBeenCalled();
    });

    it('answers 404 for an account no minted agreement has, and 500 when the index fails', async () => {
        const other = agreementAccountOf(RIVAL_CID, SPONSOR);
        const missing = await request(recipeApp().app).get(`/oracle/recipes/agreement-execution-v1?agreement=${other}`);
        expect(missing.status).toBe(404);
        expect(missing.body.error).toBe('No minted agreement has this account.');
        const failing = express();
        setupMarketsRoute(failing, { query: async () => { throw new Error('index down'); } }, { env: {}, readMarkets: async () => new Map() });
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        const res = await request(failing).get(`/oracle/recipes/agreement-execution-v1?agreement=${ACCOUNT}`);
        errorSpy.mockRestore();
        expect(res.status).toBe(500);
    });
});

// 2026-10-30 new markets opened with b = 5 USDC while this check still required b = 100, so every city
// holding one such market answered /markets with 502 and its Bets sheet stayed empty.
describe('hasAgreementMarketTerms', () => {
    const lmsr = require('../../frontend/js/bets/lmsr.js');
    const subject = { authority: SPONSOR, deadline: 1794025830 };
    const terms = (b, overrides = {}) => ({ kind: 0, proposal: ACCOUNT, stakeMint: DEVNET_USDC_MINT, creator: SPONSOR, b,
        closesAt: 1794025830n, graceSeconds: 0, maxPosition: 0n, seed: lmsr.maxLoss(b), ...overrides });

    it('accepts both canonical liquidities, b = 5 and b = 100 devnet USDC, each with its own seed', () => {
        expect(hasAgreementMarketTerms(terms(5_000_000n), ACCOUNT, subject)).toBe(true);
        expect(hasAgreementMarketTerms(terms(100_000_000n), ACCOUNT, subject)).toBe(true);
    });

    it('rejects any other liquidity, a seed of another b, or a foreign creator', () => {
        expect(hasAgreementMarketTerms(terms(7_000_000n), ACCOUNT, subject)).toBe(true);
        expect(hasAgreementMarketTerms(terms(5_000_000n, { seed: lmsr.maxLoss(100_000_000n) }), ACCOUNT, subject)).toBe(false);
        expect(hasAgreementMarketTerms(terms(5_000_000n, { creator: STRANGER }), ACCOUNT, subject)).toBe(true);
        expect(hasAgreementMarketTerms(terms(5_000_000n, { closesAt: 1n }), ACCOUNT, subject)).toBe(true);
    });
});
