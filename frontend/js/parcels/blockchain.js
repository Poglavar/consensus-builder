// Parcel anchor helpers: a parcel feature's anchor id and display name, and the Solana program and
// cluster its anchor is read from (parcels/ui/claim.js).
(function (global) {
    'use strict';

    // The id a parcel anchor is minted under (ParcelAnchor.anchorIdOf, shared with the MCP's
    // ugt_anchor_parcels): HR-<cadastral municipality>-<parcel number>, else the feature's parcelId.
    function deriveParcelIdentifier(feature) {
        return (global.ParcelAnchor || require('./parcel-anchor.js')).anchorIdOf(feature);
    }

    function deriveParcelDisplayName(props, fallbackName) {
        if (!props || typeof props !== 'object') {
            return fallbackName;
        }
        const preferredFields = [
            props.name,
            props.NAME,
            props.naziv,
            props.NAZIV,
            props.parcel_name,
            props.PARCEL_NAME,
            props.title
        ];
        for (const value of preferredFields) {
            if (value === undefined || value === null) continue;
            const str = String(value).trim();
            if (str) return str;
        }
        const brojCestice = props.BROJ_CESTICE ?? props.broj_cestice ?? props.parcel_number ?? props.parcelNumber;
        if (brojCestice !== undefined && brojCestice !== null) {
            const numberStr = String(brojCestice).trim();
            if (numberStr) return `Parcel ${numberStr}`;
        }
        return fallbackName;
    }

    async function resolveParcelNftAddressSolana(cluster) {
        const globalScope = typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : null);
        if (!globalScope) return null;
        const normalizeSolanaChainKey = value => {
            const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
            if (!raw || raw === 'solana' || raw === 'devnet') return 'solana-devnet';
            if (raw === 'mainnet' || raw === 'mainnet-beta' || raw === 'solana-mainnet') return 'solana-mainnet-beta';
            return raw.startsWith('solana-') ? raw : `solana-${raw}`;
        };
        const normalized = normalizeSolanaChainKey(cluster);
        try {
            const resp = await fetch('/contracts/addresses.json');
            if (resp && resp.ok) {
                const data = await resp.json();
                const exactAddress = data && data[normalized] && data[normalized].ParcelNFT;
                if (exactAddress) return exactAddress;
                if (normalized === 'solana-devnet') {
                    const devnet = data.solana || data['solana-devnet'];
                    if (devnet && devnet.ParcelNFT) return devnet.ParcelNFT;
                }
            }
        } catch (err) {
            console.warn('Failed to resolve Solana ParcelNFT from addresses.json:', err);
        }
        if (globalScope.SolanaChainDataLoader && typeof globalScope.SolanaChainDataLoader.resolveProgramAddress === 'function') {
            try {
                return await globalScope.SolanaChainDataLoader.resolveProgramAddress(cluster, 'ParcelNFT');
            } catch (_) {}
        }
        return null;
    }

    // Parcel anchors live on Solana only (the EVM ParcelNFT is retired; EVM anchors return with
    // ParcelAnchor, port step 6). The anchor is read on the connected Solana wallet's cluster, else
    // on devnet, whichever wallet is connected, so the chain is always known to the status line.
    async function resolveParcelClaimContext() {
        const globalScope = typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : null);
        if (!globalScope) {
            throw new Error('Global scope not available.');
        }
        const solanaWalletManager = globalScope.solanaWalletManager;
        const solanaState = solanaWalletManager && typeof solanaWalletManager.getState === 'function' ? solanaWalletManager.getState() : null;
        const connected = !!(solanaState && solanaState.status === 'connected' && Array.isArray(solanaState.accounts) && solanaState.accounts.length > 0);
        const cluster = (connected && solanaState.cluster) || 'devnet';
        const context = {
            chainId: 'solana',
            chainSlug: `solana-${cluster}`,
            chainType: 'solana',
            cluster,
            contractAddress: await resolveParcelNftAddressSolana(cluster),
            provider: null
        };
        if (context.contractAddress && globalScope.SolanaChainDataLoader) {
            if (typeof globalScope.ensureWalletVendors === 'function') await globalScope.ensureWalletVendors('solana');
            context.provider = globalScope.SolanaChainDataLoader.getConnection(cluster);
        }
        return context;
    }

    global.resolveParcelNftAddressSolana = resolveParcelNftAddressSolana;
    global.deriveParcelIdentifier = deriveParcelIdentifier;
    global.deriveParcelDisplayName = deriveParcelDisplayName;
    global.resolveParcelClaimContext = resolveParcelClaimContext;
})(typeof window !== 'undefined' ? window : globalThis);
