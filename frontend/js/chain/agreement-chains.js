// agreement-chains.js — the chain an agreement lives on and the bridge that drives it there: an
// agreement is minted on its sponsor's chain, read from the family of the sponsor's address (a Solana
// key: solana/agreement-bridge.js; an EVM address: chain/evm-agreement.js), or from its chain record
// once minted. Both bridges have the same surface, so the agreement panel and its boost card call
// AgreementChains.bridgeOf(agreement) and never a bridge by name. window.AgreementChains.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root && typeof root.document !== 'undefined') root.AgreementChains = Object.freeze(api);
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
    'use strict';

    const lensCore = () => root.LensCore || (typeof require === 'function' ? require('../lens-core.js') : null);

    // 'evm' | 'solana' | null: the chain record's family once minted, else the sponsor's address family.
    function familyOf(agreement) {
        const chain = agreement && agreement.onchain && agreement.onchain.chain;
        if (chain === 'evm' || chain === 'solana') return chain;
        const sponsor = agreement && ((agreement.published && agreement.published.sponsor) || agreement.sponsor);
        return lensCore().keyFamily(sponsor);
    }

    // The bridge of the agreement's chain; Solana for an agreement with no sponsor yet (it can only be
    // proposed again, with the connected wallet as its sponsor).
    function bridgeOf(agreement) {
        return familyOf(agreement) === 'evm' ? root.EvmAgreementBridge : root.AgreementBridge;
    }

    // The connected wallets that can sponsor a proposal: { solana, evm }, each an address or null.
    function sponsorCandidates(win = root) {
        const accountOf = manager => {
            const state = manager && typeof manager.getState === 'function' ? manager.getState() : null;
            return state && state.status === 'connected' && Array.isArray(state.accounts) && state.accounts.length ? String(state.accounts[0]) : null;
        };
        const solana = accountOf(win.solanaWalletManager);
        const evm = accountOf(win.walletManager);
        return { solana: lensCore().isBase58Pubkey(solana) ? solana : null, evm: lensCore().isEvmAddress(evm) ? evm : null };
    }

    /**
     * The wallet that sponsors a proposal, which puts the agreement on that wallet's chain (user
     * decision, 2026-12-17): the one connected wallet, or, when a Solana and an Ethereum wallet are
     * both connected, the one the person picks (`ask(message, choices)`, CbDialog.choice by default).
     * null when none is connected; a dismissed question throws { cancelled: true }.
     */
    async function chooseSponsor({ win = root, ask = null, t = (key, fallback, params = {}) => String(fallback).replace(/\{\{\s*(\w+)\s*\}\}/g, (m, name) => (name in params ? params[name] : m)) } = {}) {
        const { solana, evm } = sponsorCandidates(win);
        if (!solana || !evm) return solana || evm || null;
        const short = key => lensCore().shortKey(key);
        const choose = ask || ((message, choices) => win.CbDialog.choice(message, choices, { title: t('agreement.chain.sponsorChoice.title', 'Which chain?') }));
        const picked = await choose(t('agreement.chain.sponsorChoice.message', 'A Solana and an Ethereum wallet are both connected. The wallet that sponsors this agreement puts it on its chain.'), [
            { value: 'solana', label: t('agreement.chain.sponsorChoice.solana', 'Solana ({{key}})', { key: short(solana) }), primary: true },
            { value: 'evm', label: t('agreement.chain.sponsorChoice.evm', 'Base ({{key}})', { key: short(evm) }) },
            { value: 'cancel', label: t('common.cancel', 'Cancel') }
        ]);
        if (picked === 'solana') return solana;
        if (picked === 'evm') return evm;
        throw Object.assign(new Error('No sponsor wallet was chosen.'), { cancelled: true });
    }

    return { familyOf, bridgeOf, sponsorCandidates, chooseSponsor };
});
