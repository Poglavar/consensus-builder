// The network whose records the map's on-chain layers read (minted parcels, offers for sale): the
// connected wallet's network, else the reader's own choice, Solana Devnet by default. Reading is
// public, so choosing a network needs no wallet. Elements marked [data-network-tag] show the network
// they read: the chosen one, or the fixed one named in the attribute's value.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.ReadingNetwork = api;
})(typeof window !== 'undefined' ? window : null, function (root) {
    'use strict';
    const STORAGE_KEY = 'cb_reading_network';
    const DEFAULT_NETWORK = 'solana-devnet';
    const NONE = 'none';
    const CHANGE_EVENT = 'cb:readingnetwork';
    const LABELS = Object.freeze({
        '0x1': { label: 'Ethereum Mainnet', shortLabel: 'Mainnet' },
        '0x5': { label: 'Ethereum Goerli', shortLabel: 'Goerli' },
        '0xaa36a7': { label: 'Ethereum Sepolia', shortLabel: 'Sepolia' },
        '0x539': { label: 'Localhost (Chain 1337)', shortLabel: 'Localhost' },
        '0x7a69': { label: 'Localhost (Chain 31337)', shortLabel: 'Localhost' },
        '0x2105': { label: 'Base', shortLabel: 'Base' },
        '0x14a34': { label: 'Base Sepolia', shortLabel: 'Base Sepolia' },
        'solana-devnet': { label: 'Solana Devnet', shortLabel: 'Solana Devnet' },
        'solana-mainnet-beta': { label: 'Solana Mainnet', shortLabel: 'Solana Mainnet' }
    });

    // One spelling per network: 'solana-<cluster>', a lower-case hex EVM chain id, or 'none'.
    function normalize(value) {
        if (typeof value === 'number' && Number.isInteger(value) && value > 0) return `0x${value.toString(16)}`;
        if (typeof value !== 'string') return null;
        const raw = value.trim().toLowerCase();
        if (!raw) return null;
        if (raw === NONE) return NONE;
        if (raw === 'solana' || raw === 'devnet') return 'solana-devnet';
        if (raw === 'mainnet-beta' || raw === 'solana-mainnet') return 'solana-mainnet-beta';
        if (/^solana-[a-z-]+$/.test(raw)) return raw;
        if (/^0x[0-9a-f]+$/.test(raw)) return `0x${BigInt(raw).toString(16)}`;
        if (/^[1-9]\d*$/.test(raw)) return `0x${BigInt(raw).toString(16)}`;
        return null;
    }

    function kind(network) {
        const id = normalize(network);
        if (!id || id === NONE) return NONE;
        return id.startsWith('solana-') ? 'solana' : 'evm';
    }
    const cluster = network => (kind(network) === 'solana' ? normalize(network).slice('solana-'.length) : null);
    const chainIdDecimal = network => (kind(network) === 'evm' ? BigInt(normalize(network)).toString() : null);

    function label(network, { noNetwork = 'No network' } = {}) {
        const id = normalize(network);
        if (!id || id === NONE) return noNetwork;
        return LABELS[id]?.shortLabel || (kind(id) === 'solana' ? `Solana ${cluster(id)}` : `Chain ${chainIdDecimal(id)}`);
    }

    // A connected wallet decides the network; without one, the stored choice; without that, the default.
    function effective({ solanaWallet = null, evmWallet = null, stored = null } = {}) {
        if (solanaWallet?.connected) return normalize(`solana-${solanaWallet.cluster || 'devnet'}`);
        if (evmWallet?.connected && normalize(evmWallet.chainId)) return normalize(evmWallet.chainId);
        return normalize(stored) || DEFAULT_NETWORK;
    }

    function storage() { try { return root?.localStorage || null; } catch (_) { return null; } }
    function walletStates() {
        const solana = root?.solanaWalletManager?.getState?.();
        const evm = root?.walletManager?.getState?.();
        return {
            solanaWallet: solana?.status === 'connected' && solana.accounts?.length
                ? { connected: true, cluster: root.solanaWalletManager.getCluster?.() || solana.cluster || 'devnet' } : null,
            evmWallet: evm?.status === 'connected' ? { connected: true, chainId: evm.chainId } : null
        };
    }
    function get() { return effective({ ...walletStates(), stored: storage()?.getItem(STORAGE_KEY) }); }

    function tagText(element) {
        const fixed = element.getAttribute('data-network-tag');
        const t = root?.i18n?.t?.('wallet.noNetwork');
        return label(fixed || get(), { noNetwork: t && t !== 'wallet.noNetwork' ? t : 'No network' });
    }
    function syncTags(scope = root?.document) {
        scope?.querySelectorAll?.('[data-network-tag]').forEach(element => { element.textContent = tagText(element); });
    }
    // A tag element for a reader-built surface; `fixed` names the network when the data is on one chain only.
    function tag(fixed = '') {
        const element = root.document.createElement('span');
        element.className = 'cb-badge cb-badge--network';
        element.setAttribute('data-network-tag', fixed);
        element.textContent = tagText(element);
        return element;
    }

    let last = null;
    // Announce a change of network once, whatever changed it (a choice, a wallet connecting or switching).
    function refresh() {
        const current = get();
        syncTags();
        if (current === last) return current;
        const previous = last;
        last = current;
        if (previous !== null) root?.document?.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { network: current, previous } }));
        return current;
    }
    function choose(network) {
        const id = normalize(network);
        if (!id) throw new Error(`Unknown network: ${network}`);
        storage()?.setItem(STORAGE_KEY, id);
        return refresh();
    }
    if (root?.document) {
        if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', () => refresh());
        else refresh();
        root.addEventListener('i18n:translationsLoaded', () => syncTags());
    }

    return Object.freeze({ STORAGE_KEY, DEFAULT_NETWORK, NONE, CHANGE_EVENT, LABELS, normalize, kind, cluster, chainIdDecimal, label, effective, get, choose, refresh, syncTags, tag });
});
