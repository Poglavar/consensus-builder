// The pure side of an EVM agreement's market dialog (frontend/js/chain/evm-market-view.js): USDC
// amounts typed and shown, which actions a wallet has before, during and after trading, the chance
// lmsr.js gives YES, and the shares a stake buys.
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const View = require('../../frontend/js/chain/evm-market-view.js');
const Lmsr = require('../../frontend/js/bets/lmsr.js');

const SPONSOR = '0x1111111111111111111111111111111111111111';
const TRADER = '0x2222222222222222222222222222222222222222';
const NOW = 1_800_000_000;
const state = (overrides = {}) => ({
    market: '0x3333333333333333333333333333333333333333', status: 'Active', closesAt: NOW + 3600, sponsor: SPONSOR,
    b: 5_000_000n, qYes: 1_000_000n, qNo: 0n, tradable: true, outcome: null, reclaimed: false, positions: { yes: 0n, no: 0n }, ...overrides
});

describe('EVM market view', () => {
    it('reads and shows USDC in base units with six decimals', () => {
        expect(View.parseUsdc('5')).toBe(5_000_000n);
        expect(View.parseUsdc(' 0.000001 ')).toBe(1n);
        expect(View.parseUsdc('1.5')).toBe(1_500_000n);
        for (const text of ['', '0', '0.0', '-1', '1.0000001', 'abc', '1,5', null]) expect(View.parseUsdc(text), String(text)).toBeNull();
        expect(View.formatUsdc(3_465_736n)).toBe('3.465736');
        expect(View.formatUsdc(5_000_000n)).toBe('5');
        expect(View.formatUsdc(0n)).toBe('0');
        expect(View.formatUsdc(-1_500_000n)).toBe('-1.5');
    });

    it('offers trading while the market trades, the chance from lmsr.js, and opening only to the sponsor before one exists', () => {
        const trading = View.view(state(), { wallet: TRADER, nowSeconds: NOW });
        expect(trading).toMatchObject({ open: true, active: true, ended: false, sponsor: false, canTrade: true, canOpen: false, canSettle: false, canCollect: false, canReclaim: false });
        expect(trading.chance).toBe(Lmsr.chance(5_000_000n, 1_000_000n, 0n, 'yes'));
        expect(View.view(state(), { nowSeconds: NOW }).canTrade).toBe(false);
        const none = state({ market: null, b: 0n, qYes: 0n, tradable: false });
        expect(View.view(none, { wallet: SPONSOR.toUpperCase().replace('0X', '0x'), nowSeconds: NOW })).toMatchObject({ open: false, sponsor: true, canOpen: true, chance: null });
        expect(View.view(none, { wallet: TRADER, nowSeconds: NOW }).canOpen).toBe(false);
        expect(View.view(none, { wallet: SPONSOR, nowSeconds: NOW + 3600 }).canOpen).toBe(false);
    });

    it('offers settling once the agreement has ended, then collecting to holders and reclaiming to the sponsor once', () => {
        const lapsed = View.view(state({ tradable: false }), { wallet: TRADER, nowSeconds: NOW + 3600 });
        expect(lapsed).toMatchObject({ active: false, ended: true, canTrade: false, canSettle: true, canCollect: false });
        const executed = state({ status: 'Executed', tradable: false, outcome: 'yes', positions: { yes: 600_000n, no: 0n } });
        expect(View.view(executed, { wallet: TRADER, nowSeconds: NOW })).toMatchObject({ outcome: 'yes', chance: null, canSettle: false, canCollect: true, canReclaim: false });
        expect(View.view({ ...executed, positions: { yes: 0n, no: 0n } }, { wallet: TRADER, nowSeconds: NOW }).canCollect).toBe(false);
        expect(View.view(executed, { wallet: SPONSOR, nowSeconds: NOW }).canReclaim).toBe(true);
        expect(View.view({ ...executed, reclaimed: true }, { wallet: SPONSOR, nowSeconds: NOW }).canReclaim).toBe(false);
    });

    it('takes what AgreementMarkets.fundingFor takes to open a market: ceil(b · ln 2)', () => {
        expect(View.fundingFor(5_000_000n)).toBe(3_465_736n);
        expect(View.fundingFor(300_000n)).toBe(207_945n);
        expect(View.fundingFor(1n)).toBe(1n);
        expect(View.fundingFor(0n)).toBe(0n);
    });

    it("buys as many shares as a stake pays for at lmsr.js's prices", () => {
        const s = state();
        const shares = View.sharesForStake(s, 'no', 1_000_000n);
        expect(Lmsr.buyCost(s.b, s.qYes, s.qNo, 'no', shares)).toBeLessThanOrEqual(1_000_000n);
        expect(Lmsr.buyCost(s.b, s.qYes, s.qNo, 'no', shares + 1n)).toBeGreaterThan(1_000_000n);
    });
});
