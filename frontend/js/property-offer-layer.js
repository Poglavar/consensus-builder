// The "For sale on chain" map layer: a coin on every plot and flat with an offer on chain (for sale,
// wanted, or a sale in progress) in the map area, from the offer index the Market sheet reads. Offers
// are on Solana Devnet only, so on another network the layer is empty and says so. A link that names an
// offer (`offer=<cid>`, from the Market sheet, an offer sheet or the Activity sheet) turns the layer on
// and marks that offer's plot or flat, sold or not.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root?.document) root.PropertyOfferLayer = api;
})(typeof window !== 'undefined' ? window : null, function (root) {
    'use strict';
    const OFFER_NETWORK = 'solana-devnet';
    const CHECKBOX_ID = 'showOnchainOffersCheckbox';
    const LIMIT = 100;
    // When one asset has several offers, its coin shows the furthest along: a sale in progress, then a
    // listing, then a bid. A settled offer is shown only when a link names it.
    const RANK = { settled: 4, committed: 3, sell: 2, buy: 1 };

    const assetKey = asset => (asset?.kind === 'flat' ? `flat|${asset.xrayBuilding}|${asset.unit}` : `parcel|${asset?.sourceId}|${asset?.id}`);
    function latLngOf(at) {
        const [lat, lng] = String(at || '').split(',').map(Number);
        return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
    }
    const stateOf = offer => (offer.status === 'settled' || offer.status === 'committed' ? offer.status : offer.content.direction === 'buy' ? 'buy' : 'sell');

    /**
     * One coin per plot or flat. offers: rows of GET /property-offers; focusCid: the offer a link names.
     * @returns {{ key, asset, city, lat, lng, state, offers, focused }[]}
     */
    function offerMarkers(offers, { focusCid = null } = {}) {
        const byAsset = new Map();
        for (const offer of offers || []) {
            const asset = offer?.content?.asset;
            const at = latLngOf(asset?.at);
            if (!at || !['parcel', 'flat'].includes(asset.kind)) continue;
            const key = assetKey(asset);
            const entry = byAsset.get(key) || { key, asset, city: offer.content.city, ...at, state: null, offers: [], focused: false };
            if (entry.offers.some(o => o.cid === offer.cid)) continue;
            entry.offers.push(offer);
            const state = stateOf(offer);
            if (!entry.state || RANK[state] > RANK[entry.state]) entry.state = state;
            if (offer.cid === focusCid) entry.focused = true;
            byAsset.set(key, entry);
        }
        return [...byAsset.values()];
    }

    if (!root?.document) return Object.freeze({ OFFER_NETWORK, offerMarkers, latLngOf });

    const doc = root.document;
    const t = (key, fallback, params = {}) => {
        const fullKey = `propertyOffer.${key}`, value = root.i18n?.t?.(fullKey, params);
        return value && value !== fullKey ? value : String(fallback).replace(/\{\{\s*(\w+)\s*\}\}/g, (m, name) => params[name] ?? m);
    };
    const state = { visible: false, layer: null, rows: [], focusCid: null, focusRow: null, token: 0, note: '' };
    const STATE_LABEL = {
        sell: () => t('forSale', 'For sale'), buy: () => t('wanted', 'Wanted'),
        committed: () => t('status.committed', 'Sale in progress'), settled: () => t('market.sold', 'Sold')
    };

    function checkbox() { return doc.getElementById(CHECKBOX_ID); }
    function setNote(text) {
        state.note = text;
        const node = doc.getElementById('onchain-offers-note');
        if (node) { node.textContent = text; node.hidden = !text; }
    }

    function markerFor(entry) {
        const what = root.PropertyOfferDialog?.assetLabel?.(entry.asset) || entry.asset.id || '';
        const count = entry.offers.length;
        const title = `${what}: ${STATE_LABEL[entry.state]()}${count > 1 ? ` (${t('layer.offerCount', '{{count}} offers', { count })})` : ''}`;
        const icon = root.L.divIcon({
            className: `property-offer-marker property-offer-marker--${entry.state}${entry.focused ? ' property-offer-marker--focused' : ''}`,
            html: `<span class="property-offer-marker__coin" aria-hidden="true">$</span>${count > 1 ? `<span class="property-offer-marker__count" aria-hidden="true">${count}</span>` : ''}`,
            iconSize: [28, 28], iconAnchor: [14, 14]
        });
        const marker = root.L.marker([entry.lat, entry.lng], { icon, title, alt: title, keyboard: true, riseOnHover: true, zIndexOffset: entry.focused ? 1000 : 0 });
        marker.on('click', () => root.PropertyAssetDialog.open({ asset: entry.asset, city: entry.city }));
        return marker;
    }

    function render() {
        if (!state.layer) return;
        state.layer.clearLayers();
        const rows = state.focusRow && !state.rows.some(r => r.cid === state.focusRow.cid) ? [...state.rows, state.focusRow] : state.rows;
        offerMarkers(rows, { focusCid: state.focusCid }).forEach(entry => state.layer.addLayer(markerFor(entry)));
    }

    function bbox() {
        const b = root.map?.getBounds?.();
        return b ? [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map(v => v.toFixed(5)).join(',') : null;
    }

    async function load() {
        if (!state.visible) return;
        const token = ++state.token;
        const network = root.ReadingNetwork.get();
        if (network !== OFFER_NETWORK) {
            state.rows = []; state.focusRow = null; render();
            setNote(t('layer.otherNetwork', 'Plot and flat offers are on Solana Devnet. Choose it under Select network to see them.'));
            return;
        }
        try {
            const box = bbox();
            const [list, focusRow] = await Promise.all([
                root.PropertyOfferSync.list({ status: 'open,committed', limit: LIMIT, ...(box ? { bbox: box } : {}) }),
                state.focusCid && !state.focusRow ? root.PropertyOfferSync.fetchOffer(state.focusCid).catch(() => null) : Promise.resolve(state.focusRow)
            ]);
            if (token !== state.token) return;
            state.rows = list.propertyOffers || [];
            state.focusRow = focusRow;
            render();
            setNote(list.hasMore ? t('layer.newest', 'Showing the newest {{count}} offers in the map area.', { count: LIMIT }) : '');
        } catch (error) {
            if (token !== state.token) return;
            console.error(`[${new Date().toISOString()}] [property-offer-layer] offers could not be loaded`, error);
            setNote(t('layer.failed', 'Offers on chain could not be loaded: {{error}}', { error: error.message }));
        }
    }

    function setVisible(visible) {
        state.visible = !!visible;
        const box = checkbox();
        if (box && box.checked !== state.visible) box.checked = state.visible;
        if (!state.layer && root.L) state.layer = root.L.layerGroup();
        if (root.map && state.layer) {
            if (state.visible && !root.map.hasLayer(state.layer)) state.layer.addTo(root.map);
            if (!state.visible && root.map.hasLayer(state.layer)) root.map.removeLayer(state.layer);
        }
        doc.dispatchEvent(new CustomEvent('cb:onchainofferslayer', { detail: { visible: state.visible } }));
        if (state.visible) return load();
        setNote('');
        return Promise.resolve();
    }

    // The offer a link names: the layer shows it on arrival (it is a 2D map layer).
    function focus(cid) {
        state.focusCid = cid || null;
        state.focusRow = null;
        return setVisible(true);
    }

    function init() {
        const box = checkbox();
        box?.addEventListener('change', () => { void setVisible(box.checked); });
        root.map?.on?.('moveend', () => { if (state.visible) void load(); });
        doc.addEventListener('cb:readingnetwork', () => { if (state.visible) void load(); });
        const cid = new URLSearchParams(root.location.search).get('offer');
        if (cid) void focus(cid);
    }
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init); else init();

    return Object.freeze({ OFFER_NETWORK, offerMarkers, latLngOf, setVisible, focus, load, isVisible: () => state.visible, note: () => state.note });
});
