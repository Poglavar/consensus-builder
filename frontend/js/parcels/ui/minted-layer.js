(function (global) {
    'use strict';

    const state = {
        layer: null,
        markers: new Map(),
        mintedIds: new Set(),
        pending: new Set(),
        visible: false,
        paneName: 'minted-parcels-pane',
        icon: null,
        totalMinted: null
    };

    function normalizeParcelId(parcelId) {
        if (parcelId === undefined || parcelId === null) return null;
        const str = parcelId.toString().trim();
        return str ? str : null;
    }

    function ensurePane() {
        const map = global.map;
        if (!map || typeof map.getPane !== 'function') return null;
        let pane = map.getPane(state.paneName);
        if (!pane && typeof map.createPane === 'function') {
            pane = map.createPane(state.paneName);
            if (pane && pane.style) {
                pane.style.zIndex = '650';
                pane.style.pointerEvents = 'none';
            }
        }
        return state.paneName;
    }

    function buildIcon() {
        if (state.icon || typeof L === 'undefined') return state.icon;
        state.icon = L.divIcon({
            className: 'minted-parcel-icon',
            html: '<i class="fas fa-sun"></i>',
            iconSize: [22, 22],
            iconAnchor: [11, 11]
        });
        return state.icon;
    }

    function ensureLayer() {
        if (state.layer || typeof L === 'undefined') return state.layer;
        state.layer = L.layerGroup();
        return state.layer;
    }

    function getParcelFeature(parcelId) {
        const id = String(parcelId || '');
        return global.LiveParcelFabric?.get?.(id)
            || global.CadastralParcelRepository?.get?.(id)
            || null;
    }

    function resolveParcelLayer(parcelId) {
        return global.ParcelPresenter?.getLayer?.(parcelId) || null;
    }

    function computeLatLng(feature, layer) {
        if (layer && typeof layer.getBounds === 'function') {
            try {
                const bounds = layer.getBounds();
                if (bounds && typeof bounds.getCenter === 'function') {
                    return bounds.getCenter();
                }
            } catch (_) { /* ignore */ }
        }

        if (feature && feature.geometry) {
            if (global.turf && typeof global.turf.centerOfMass === 'function') {
                try {
                    const center = global.turf.centerOfMass(feature);
                    const coords = center?.geometry?.coordinates;
                    if (Array.isArray(coords) && coords.length >= 2) {
                        const [lng, lat] = coords;
                        if (Number.isFinite(lat) && Number.isFinite(lng)) {
                            return L.latLng(lat, lng);
                        }
                    }
                } catch (_) { /* ignore */ }
            }

            try {
                const tempLayer = L.geoJSON(feature);
                const bounds = tempLayer && typeof tempLayer.getBounds === 'function'
                    ? tempLayer.getBounds()
                    : null;
                if (bounds && typeof bounds.getCenter === 'function') {
                    return bounds.getCenter();
                }
            } catch (_) { /* ignore */ }
        }

        return null;
    }

    function ensureLayerOnMap() {
        const layer = ensureLayer();
        const map = global.map;
        if (!map || !layer) return;
        if (state.visible && global.ParcelPresenter?.isVisible?.() !== false) {
            if (!map.hasLayer(layer)) {
                layer.addTo(map);
            }
        } else if (map.hasLayer(layer)) {
            map.removeLayer(layer);
        }
    }

    function upsertMarker(parcelId, options = {}) {
        const normalizedId = normalizeParcelId(parcelId);
        if (!normalizedId || typeof L === 'undefined') return;

        state.mintedIds.add(normalizedId);

        const layer = options.layer || resolveParcelLayer(normalizedId);
        const featureHint = options.feature || getParcelFeature(normalizedId);
        const latLng = computeLatLng(featureHint, layer);

        if (!latLng) {
            state.pending.add(normalizedId);
            return;
        }

        state.pending.delete(normalizedId);

        let marker = state.markers.get(normalizedId);
        if (marker) {
            marker.setLatLng(latLng);
        } else {
            const icon = buildIcon();
            if (!icon) return;
            marker = L.marker(latLng, {
                icon,
                interactive: false,
                pane: ensurePane()
            });
            ensureLayer()?.addLayer(marker);
            state.markers.set(normalizedId, marker);
        }

        if (state.visible) {
            ensureLayerOnMap();
        }
    }

    function removeMintedParcel(parcelId) {
        const normalizedId = normalizeParcelId(parcelId);
        if (!normalizedId) return;

        state.mintedIds.delete(normalizedId);
        state.pending.delete(normalizedId);

        const marker = state.markers.get(normalizedId);
        if (marker && state.layer) {
            state.layer.removeLayer(marker);
        }
        state.markers.delete(normalizedId);
    }

    function refreshMarkers() {
        if (!state.mintedIds.size) return;
        state.mintedIds.forEach(id => upsertMarker(id));
    }

    function setVisibility(visible) {
        state.visible = !!visible;
        if (state.visible) {
            refreshMarkers();
        }
        ensureLayerOnMap();
        syncCheckbox();
    }

    function syncCheckbox() {
        const checkbox = global.document ? global.document.getElementById('markMintedCheckbox') : null;
        if (!checkbox) return;

        if (checkbox.checked !== state.visible) {
            checkbox.checked = state.visible;
        }

        // Update label with count if available
        const label = checkbox.parentElement?.querySelector('[data-i18n-key="sidebar.parcels.markMinted"]');
        if (label) {
            const baseText = label.getAttribute('data-base-text') || label.textContent.replace(/\s*\(\d+\)$/, '');
            label.setAttribute('data-base-text', baseText);

            if (state.totalMinted !== null && state.totalMinted > 0) {
                label.textContent = `${baseText} (${state.totalMinted})`;
            } else {
                label.textContent = baseText;
            }
        }
    }

    // One reader per kind of chain, each reading only its own network's parcel registry, so a chain
    // that cannot be read reports for itself and never stops another chain's reading.
    const MINTED_READERS = {
        async solana(network, { onTotal }) {
            await global.ensureWalletVendors?.('solana');
            const loader = global.SolanaChainDataLoader;
            const programId = await loader.resolveProgramAddress(network, 'ParcelNFT');
            if (!programId) return null;
            const ids = await loader.getAllMintedParcelIds(global.ReadingNetwork.cluster(network), programId);
            onTotal(ids.length);
            return ids;
        },
        async evm(network, { onTotal, onProgress }) {
            await global.ensureWalletVendors?.('evm');
            const loader = global.ChainDataLoader;
            const chainId = global.ReadingNetwork.chainIdDecimal(network);
            const address = await loader.resolveContractAddress(chainId, 'ParcelNFT');
            if (!address) return null;
            onTotal(await loader.getTotalMintedParcels(chainId, address));
            return loader.getAllMintedParcelIds(chainId, address, { batchSize: 20, onProgress });
        }
    };

    /**
     * The parcel ids minted on one network, through that network's reader.
     * @returns {Promise<{ status: 'read', ids: string[] } | { status: 'no-network' | 'no-registry' }>}
     */
    async function readMintedParcelIds(network, { readers = MINTED_READERS, kindOf = n => global.ReadingNetwork.kind(n), onTotal = () => {}, onProgress = () => {} } = {}) {
        const reader = readers[kindOf(network)];
        if (!reader) return { status: 'no-network' };
        const ids = await reader(network, { onTotal, onProgress });
        return ids ? { status: 'read', ids: ids.filter(Boolean).map(String) } : { status: 'no-registry' };
    }

    function notice(key, fallback, params, kind) {
        const translated = typeof global.i18n?.t === 'function' ? global.i18n.t(key, params) : null;
        const text = translated && translated !== key ? translated : fallback.replace(/\{\{(\w+)\}\}/g, (m, name) => params[name] ?? m);
        global.showEphemeralMessage?.(text, 6000, kind);
    }

    // Parcels marked from a chain belong to that chain: another network's reading starts from none.
    function clearChainMarkers() {
        state.markers.forEach(marker => state.layer?.removeLayer(marker));
        state.markers.clear();
        state.mintedIds.clear();
        state.pending.clear();
        state.totalMinted = null;
    }

    async function fetchAndMarkMintedParcels() {
        const network = global.ReadingNetwork.get();
        if (state.network !== undefined && state.network !== network) clearChainMarkers();
        state.network = network;
        const token = (state.readToken = (state.readToken || 0) + 1);
        const current = () => token === state.readToken;
        syncCheckbox();
        const networkLabel = global.ReadingNetwork.label(network);
        try {
            const result = await readMintedParcelIds(network, {
                onTotal: total => { if (current()) { state.totalMinted = total; syncCheckbox(); } },
                onProgress: (done, total) => { if (done === total || done % 500 < 20) console.log(`[${new Date().toISOString()}] [minted-layer] ${networkLabel}: ${done}/${total} minted parcels read`); }
            });
            if (!current()) return;
            if (result.status === 'no-network') {
                notice('ephemeral.messages.minted_parcels_no_network', 'Choose a network to see the anchors minted on it.', {}, 'info');
            } else if (result.status === 'no-registry') {
                notice('ephemeral.messages.minted_parcels_no_registry', 'No anchors are minted on {{network}}: it has no parcel registry.', { network: networkLabel }, 'info');
            } else {
                result.ids.forEach(parcelId => upsertMarker(parcelId));
                console.log(`[${new Date().toISOString()}] [minted-layer] ${networkLabel}: ${result.ids.length} minted parcels`);
            }
        } catch (error) {
            if (!current()) return;
            console.error(`[${new Date().toISOString()}] [minted-layer] ${networkLabel}: minted parcels could not be read`, error);
            notice('ephemeral.messages.minted_parcels_failed', 'Minted anchors on {{network}} could not be loaded: {{error}}', { network: networkLabel, error: error?.message || String(error) }, 'error');
        }
    }

    function handleCheckboxBinding() {
        if (!global.document) return;
        const checkbox = global.document.getElementById('markMintedCheckbox');
        if (!checkbox || checkbox.dataset.mintedBound === '1') return;
        checkbox.dataset.mintedBound = '1';
        checkbox.addEventListener('change', async () => {
            const isChecked = checkbox.checked;
            setVisibility(isChecked);

            // When checkbox is turned on, fetch all minted parcels from blockchain
            if (isChecked) {
                await fetchAndMarkMintedParcels();
            }
        });
    }

    function handleParcelDataLoaded(event) {
        if (!state.mintedIds.size) return;
        const eventIds = event && event.detail && Array.isArray(event.detail.parcelIds)
            ? event.detail.parcelIds.map(id => id && id.toString()).filter(Boolean)
            : null;
        const toRefresh = eventIds && eventIds.length
            ? eventIds.filter(id => state.mintedIds.has(id) || state.pending.has(id))
            : Array.from(state.pending);
        if (!toRefresh.length) return;
        toRefresh.forEach(id => upsertMarker(id));
        if (state.visible) {
            ensureLayerOnMap();
        }
    }

    function addMintedParcels(ids, options = {}) {
        if (!ids) return;
        const arr = Array.isArray(ids) ? ids : [ids];
        arr.forEach(id => upsertMarker(id, options));
        if (state.visible) {
            ensureLayerOnMap();
        }
    }

    if (global && typeof global.addEventListener === 'function') {
        global.addEventListener('parcelDataLoaded', handleParcelDataLoaded);
    }
    // Another network chosen (or a wallet switching): the layer, if shown, reads that network instead.
    global.document?.addEventListener?.('cb:readingnetwork', () => {
        if (state.visible) void fetchAndMarkMintedParcels();
    });

    if (global && global.document && typeof global.document.addEventListener === 'function') {
        global.document.addEventListener('DOMContentLoaded', () => {
            handleCheckboxBinding();
            const checkbox = global.document.getElementById('markMintedCheckbox');
            if (checkbox && checkbox.checked) {
                setVisibility(true);
            }
        });
    }

    global.ParcelsMintedLayer = {
        addMintedParcels,
        markMinted: addMintedParcels,
        removeMintedParcel,
        markUnminted: removeMintedParcel,
        refreshMarkers,
        setVisibility,
        syncMapVisibility: ensureLayerOnMap,
        toggleVisibility: setVisibility,
        syncCheckbox: syncCheckbox,
        fetchAndMarkMintedParcels: fetchAndMarkMintedParcels,
        getTotalMinted: () => state.totalMinted,
        getMintedCount: () => state.mintedIds.size,
        readMintedParcelIds
    };
    if (typeof module === 'object' && module.exports) module.exports = { readMintedParcelIds };
})(typeof window !== 'undefined' ? window : globalThis);
