// The parcel panel's Ownership tab: source owners and the plot's sheet (the reader's lens, the
// offers on it, and Put up for sale, Offer to buy, ask or state the holder), rendered by
// PropertyAssetDialog.mount when the tab is opened. While the plot has an offer on chain (for sale,
// wanted, or a sale in progress) the tab carries a spinning coin, so a plot's market state shows
// without opening the tab.
(function (global) {
    'use strict';
    const TAB_ID = 'ownership-tab';
    const state = { parcelId: null, city: null, asset: null, live: false, token: 0 };
    const doc = global.document;
    const tr = (key, fallback) => { const v = global.i18n?.t?.(key); return v && v !== key ? v : fallback; };

    function button() { return doc.getElementById('parcel-ownership-tab-button'); }
    function isOpen() { return button()?.getAttribute('aria-selected') === 'true'; }

    // The coin on the tab (and, through data-live-offers, on the panel's promoted tab).
    function setLive(live) {
        state.live = live;
        const tab = button();
        if (!tab) return;
        tab.dataset.liveOffers = String(live);
        // Added and removed rather than hidden: the promoted tab bar redraws on element changes.
        tab.querySelector('.parcel-ownership-coin')?.remove();
        const name = tr('panel.parcel.tabOwnership', 'Ownership');
        const live_ = tr('panel.parcel.ownershipLive', 'offers on chain');
        if (live) tab.append(global.PropertyAssetDialog.coin(live_));
        // The tab keeps its name (the promoted tab bar shows it); hover and screen readers add the state.
        tab.title = live ? `${name}: ${live_}` : name;
        if (live) tab.setAttribute('aria-description', live_); else tab.removeAttribute('aria-description');
    }

    function assetOf(parcelId) {
        try { return global.PropertyOfferDialog.plotAsset(parcelId, state.city); } catch (_) { return null; }
    }

    function render() {
        const host = doc.getElementById('parcel-ownership-offers');
        if (!host) return;
        host.replaceChildren();
        if (!state.asset) {
            const note = doc.createElement('p');
            note.className = 'sheet-note';
            note.textContent = tr('propertyOffer.errors.parcel', 'This plot is not loaded. Reload parcels and try again.');
            host.append(note);
            return;
        }
        global.PropertyAssetDialog.mount(host, { asset: state.asset, city: state.city });
    }

    // The panel shows a parcel (or none): read whether it has an offer on chain, and redraw the open tab.
    async function show(feature) {
        const token = ++state.token;
        const id = feature ? (global.getParcelId?.(feature) ?? feature.properties?.parcelId ?? feature.properties?.id) : null;
        state.parcelId = id == null ? null : String(id);
        const rawCity = global.CityConfigManager?.getCurrentCityId?.() || global.resolveCurrentCityCode?.() || null;
        state.city = rawCity ? (global.normalizeCityCodeForApi?.(rawCity) || rawCity) : null;
        state.asset = state.parcelId ? assetOf(state.parcelId) : null;
        const ownerHost = doc.getElementById('parcel-owner-list');
        if (ownerHost) {
            const list = doc.createElement('div');
            ownerHost.replaceChildren(list);
            if (state.parcelId) void global.ParcelsOwnershipUi.mountOwnerList(list, state.parcelId, feature);
        }
        setLive(false);
        if (isOpen()) render();
        if (!state.asset) return;
        try {
            const result = await global.PropertyOfferSync.list({ asset: global.PropertyOfferRecord.assetHash(state.asset), status: 'open,committed', limit: 1 });
            if (token === state.token) setLive(!!result.propertyOffers?.length);
        } catch (error) {
            console.warn(`[${new Date().toISOString()}] [ownership-tab] offers on ${state.parcelId} could not be read`, error);
        }
    }

    // switchParcelTab (js/parcels/proposals.js) calls this when the tab opens.
    function opened() { render(); }

    global.ParcelOwnershipTab = Object.freeze({ TAB_ID, show, opened, isLive: () => state.live });
})(typeof window !== 'undefined' ? window : globalThis);
