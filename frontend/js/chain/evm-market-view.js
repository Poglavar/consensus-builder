// The market dialog of an agreement on an EVM chain (evm-market-dialog.js) as pure functions: which
// actions a wallet has on the market the bridge read (EvmAgreementBridge.marketState), the chance
// frontend/js/bets/lmsr.js gives YES, the shares a stake buys, and USDC amounts typed and shown
// (six decimals). No DOM and no network.
(function (root, factory) {
    const api = factory(() => (root && root.Lmsr) || (typeof require === 'function' ? require('../bets/lmsr.js') : null));
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.EvmMarketView = api;
})(typeof window !== 'undefined' ? window : null, function (lmsr) {
    'use strict';

    const DECIMALS = 6;
    const UNIT = 10n ** BigInt(DECIMALS);
    // AgreementMarkets.LN2 and ONE: the contract's own fixed point for ln 2.
    const LN2 = 693147180559945309n;
    const ONE = 10n ** 18n;

    // What opening a market with liquidity `b` takes from the sponsor: ceil(b · ln 2), as
    // AgreementMarkets.fundingFor computes it.
    function fundingFor(b) {
        return (BigInt(b) * LN2 + ONE - 1n) / ONE;
    }

    // A typed USDC (or share) amount in base units: positive, at most six decimals; null otherwise.
    function parseUsdc(text) {
        const value = String(text ?? '').trim();
        const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(value);
        if (!match) return null;
        const units = BigInt(match[1]) * UNIT + BigInt((match[2] || '').padEnd(DECIMALS, '0') || '0');
        return units > 0n ? units : null;
    }

    // Base units as a decimal without trailing zeros: 3465736n → "3.465736", 5000000n → "5".
    function formatUsdc(units) {
        const value = BigInt(units);
        const sign = value < 0n ? '-' : '';
        const abs = value < 0n ? -value : value;
        const fraction = (abs % UNIT).toString().padStart(DECIMALS, '0').replace(/0+$/, '');
        return `${sign}${abs / UNIT}${fraction ? `.${fraction}` : ''}`;
    }

    const sameKey = (a, b) => Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();

    /**
     * What the dialog shows and offers for `state` (marketState) to `wallet` at `nowSeconds` (the
     * chain's time, state.now, where known): { open, active, ended, sponsor, chance (YES, percent, while it trades),
     * outcome, canTrade, canOpen, canSettle, canCollect, canReclaim }. Opening and trading need the
     * agreement Active before its deadline; settling, collecting and reclaiming come after.
     */
    function view(state, { wallet = null, nowSeconds = Math.floor(Date.now() / 1000) } = {}) {
        const open = Boolean(state && state.market);
        const active = Boolean(state) && state.status === 'Active' && (!state.closesAt || nowSeconds < state.closesAt);
        const ended = Boolean(state) && !active;
        const sponsor = sameKey(wallet, state && state.sponsor);
        const positions = (state && state.positions) || { yes: 0n, no: 0n };
        const outcome = (state && state.outcome) || null;
        const chance = open && !outcome && state.b > 0n ? lmsr().chance(state.b, state.qYes, state.qNo, 'yes') : null;
        return {
            open, active, ended, sponsor, chance, outcome,
            canTrade: Boolean(wallet) && open && Boolean(state.tradable),
            canOpen: sponsor && !open && active,
            canSettle: Boolean(wallet) && open && !outcome && ended,
            canCollect: Boolean(wallet) && Boolean(outcome) && (positions.yes > 0n || positions.no > 0n),
            canReclaim: sponsor && open && !state.reclaimed && ended
        };
    }

    // The most shares of `side` a stake of `stake` base units buys at the market's current prices (0n
    // when it buys none), as lmsr.js prices them; the maker's own quote then fixes the cost.
    function sharesForStake(state, side, stake) {
        return lmsr().sharesForBudget(state.b, state.qYes, state.qNo, side, stake);
    }

    return { DECIMALS, parseUsdc, formatUsdc, fundingFor, view, sharesForStake };
});
