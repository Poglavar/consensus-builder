// The network whose records the map's on-chain layers read (minted parcels, offers for sale): the
// connected wallet's network, else the reader's own choice, Solana Devnet by default. Reading is
// public, so choosing a network needs no wallet. Chain data carries its network's mark, the chain's
// own logo named in full on hover and to assistive technology: elements marked [data-network-tag]
// show the network they read (the chosen one, or the fixed one named in the attribute's value), and
// every block-explorer link on the page gets the mark of the network in its address.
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

    // The chain's own logo (images/chains/*.svg); a network without one shows a link glyph.
    const LOGOS = Object.freeze({ solana: 'images/chains/solana.svg', ethereum: 'images/chains/ethereum.svg', base: 'images/chains/base.svg' });
    const ETHEREUM = new Set(['0x1', '0x5', '0xaa36a7']);
    const BASE = new Set(['0x2105', '0x14a34']);
    function logo(network) {
        const id = normalize(network);
        if (kind(id) === 'solana') return LOGOS.solana;
        if (ETHEREUM.has(id)) return LOGOS.ethereum;
        if (BASE.has(id)) return LOGOS.base;
        return null;
    }

    // The network a block-explorer link points into, from its address alone.
    function networkOfExplorerUrl(href) {
        let url;
        try { url = new URL(href, 'https://invalid.example'); } catch (_) { return null; }
        const host = url.hostname.toLowerCase();
        if (host === 'explorer.solana.com' || host === 'solscan.io') {
            const cluster = url.searchParams.get('cluster');
            return normalize(`solana-${cluster && cluster !== 'mainnet' ? cluster : 'mainnet-beta'}`);
        }
        const evm = { 'etherscan.io': '0x1', 'sepolia.etherscan.io': '0xaa36a7', 'goerli.etherscan.io': '0x5', 'basescan.org': '0x2105', 'sepolia.basescan.org': '0x14a34' }[host];
        return evm || null;
    }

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

    function noNetworkText() { const t = root?.i18n?.t?.('wallet.noNetwork'); return t && t !== 'wallet.noNetwork' ? t : 'No network'; }
    // Fill a mark element for its network: the logo, with the full name as its accessible name and hover text.
    function paintMark(element, network) {
        const name = label(network, { noNetwork: noNetworkText() });
        const src = logo(network);
        element.classList.add('cb-chain-mark');
        element.setAttribute('role', 'img');
        element.setAttribute('aria-label', name);
        element.title = name;
        element.dataset.network = normalize(network) || NONE;
        element.replaceChildren();
        if (src) {
            const img = root.document.createElement('img');
            img.className = 'cb-chain-mark__logo'; img.src = src; img.alt = ''; img.width = 14; img.height = 14;
            element.append(img);
        } else {
            const glyph = root.document.createElement('i');
            glyph.className = `fas ${normalize(network) === NONE ? 'fa-link-slash' : 'fa-link'} cb-chain-mark__glyph`;
            glyph.setAttribute('aria-hidden', 'true');
            element.append(glyph);
        }
        return element;
    }
    function syncTags(scope = root?.document) {
        scope?.querySelectorAll?.('[data-network-tag]').forEach(element => paintMark(element, element.getAttribute('data-network-tag') || get()));
    }
    // A mark for a reader-built surface; `fixed` names the network when the data is on one chain only,
    // and without it the mark follows the reading network.
    function tag(fixed = '') {
        const element = root.document.createElement('span');
        element.setAttribute('data-network-tag', fixed);
        return paintMark(element, fixed || get());
    }

    // Every block-explorer link carries the mark of the network it points into, wherever it is drawn.
    const EXPLORER_LINKS = 'a[href*="explorer.solana.com"], a[href*="solscan.io"], a[href*="etherscan.io"], a[href*="basescan.org"]';
    function markExplorerLinks(scope) {
        const links = scope.matches?.(EXPLORER_LINKS) ? [scope] : [...(scope.querySelectorAll?.(EXPLORER_LINKS) || [])];
        for (const link of links) {
            const network = networkOfExplorerUrl(link.getAttribute('href'));
            if (!network || link.querySelector(':scope > .cb-chain-mark')) continue;
            link.prepend(paintMark(root.document.createElement('span'), network));
        }
    }
    function watchExplorerLinks() {
        const body = root.document.body;
        if (!body || typeof root.MutationObserver !== 'function') return;
        markExplorerLinks(body);
        new root.MutationObserver(records => {
            for (const record of records) {
                // A link given its href later, or whose text was replaced (taking the mark with it).
                if (record.type === 'attributes' || record.target.matches?.(EXPLORER_LINKS)) markExplorerLinks(record.target);
                if (record.type === 'childList') record.addedNodes.forEach(node => { if (node.nodeType === 1) markExplorerLinks(node); });
            }
        }).observe(body, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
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
        const start = () => { refresh(); watchExplorerLinks(); };
        if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', start);
        else start();
        root.addEventListener('i18n:translationsLoaded', () => syncTags());
    }

    return Object.freeze({ STORAGE_KEY, DEFAULT_NETWORK, NONE, CHANGE_EVENT, LABELS, normalize, kind, cluster, chainIdDecimal, label, logo, networkOfExplorerUrl, effective, get, choose, refresh, syncTags, tag, markExplorerLinks });
});
