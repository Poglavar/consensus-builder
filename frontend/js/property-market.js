// The Market sheet: plots and flats for sale, wanted or sold, in the map area, this city or the
// world, from the offer index. Each row says what, where it stands and the price (a sale also who
// bought it from whom), links the plot or flat and opens the offer. The header reaches the reader's
// own lens (whom they trust), their offers and, for lens members, the requests that wait for them.
(function (root) {
    'use strict';
    const SHEET_ID = 'market-sheet';
    const PAGE_SIZE = 30;
    const doc = root.document;
    const t = (key, fallback, params = {}) => {
        const fullKey = `propertyOffer.${key}`, value = root.i18n?.t?.(fullKey, params);
        return value && value !== fullKey ? value : String(fallback).replace(/\{\{\s*(\w+)\s*\}\}/g, (m, name) => params[name] ?? m);
    };
    const tt = (key, fallback, params = {}) => { const value = root.i18n?.t?.(key, params); return value && value !== key ? value : String(fallback).replace(/\{\{\s*(\w+)\s*\}\}/g, (m, n) => params[n] ?? m); };
    const el = (tag, className, text) => { const e = doc.createElement(tag); if (className) e.className = className; if (text !== undefined) e.textContent = text; return e; };
    const canonicalCity = value => {
        const raw = String(value ?? '').trim();
        if (!raw) return '';
        return typeof root.normalizeCityCodeForApi === 'function' ? root.normalizeCityCodeForApi(raw) : raw.toLowerCase();
    };
    const city = () => canonicalCity(root.CityConfigManager?.getCurrentCityId?.() || root.resolveCurrentCityCode?.());
    const hasNamedCity = () => { const c = city(); return Boolean(c && c !== 'explore'); };
    const cityName = code => {
        const id = canonicalCity(code);
        if (!id) return '';
        const manager = root.CityConfigManager;
        return manager && typeof manager.getCityLabel === 'function' ? (manager.getCityLabel(id) || id) : id;
    };
    // side: '' (all), 'sell' or 'buy' among live offers; transactions: settled sales instead.
    // scope: 'area' (visible map bounds), 'city' (whole current city), or 'world' (all cities).
    const state = { side: '', transactions: false, kind: '', scope: 'area', mine: false, needsWallet: false, rows: [], hasMore: false, offset: 0, loading: false, loadingMore: false, error: null, token: 0 };

    function effectiveScope() {
        if (state.scope === 'city' && !hasNamedCity()) return 'area';
        return state.scope;
    }

    function filters() {
        const scope = effectiveScope();
        // Transactions: offers settled on chain, whichever side made them.
        const f = state.transactions ? { status: 'settled', limit: PAGE_SIZE, offset: state.offset }
            : { status: 'open,committed', limit: PAGE_SIZE, offset: state.offset, ...(state.side ? { direction: state.side } : {}) };
        if (scope === 'city') {
            const c = city();
            if (c) f.city = c;
        } else if (scope === 'area') {
            if (root.map?.getBounds) {
                const b = root.map.getBounds();
                f.bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map(v => v.toFixed(5)).join(',');
            } else if (hasNamedCity()) {
                f.city = city();
            }
        }
        if (state.kind) f.kind = state.kind;
        if (state.mine) { const wallet = root.PropertyOfferSolanaBridge?.connectedWallet?.(); if (wallet) f.maker = wallet; }
        return f;
    }

    async function load({ more = false } = {}) {
        const token = ++state.token;
        if (!more) { state.offset = 0; state.rows = []; }
        if (state.mine && !root.PropertyOfferSolanaBridge?.connectedWallet?.()) {
            state.needsWallet = true; state.loading = false; state.loadingMore = false; state.error = null; state.hasMore = false;
            render();
            return;
        }
        state.needsWallet = false;
        state.loading = !more;
        state.loadingMore = more;
        state.error = null;
        if (!more) render();
        try {
            const result = await root.PropertyOfferSync.list(filters());
            if (token !== state.token) return;
            const incoming = result.propertyOffers || [];
            if (more) {
                const seen = new Set(state.rows.map(item => item.cid));
                state.rows = [...state.rows, ...incoming.filter(item => !seen.has(item.cid))];
            } else {
                state.rows = incoming;
            }
            state.hasMore = !!result.hasMore;
            state.offset = Number.isInteger(result.nextOffset) ? result.nextOffset : state.rows.length;
        } catch (error) {
            if (token !== state.token) return;
            state.error = error.message;
        }
        if (token !== state.token) return;
        state.loading = false;
        state.loadingMore = false;
        render();
    }

    function segmented(groupId, name, options, value, onChange) {
        const group = el('div', 'cb-segmented'); group.setAttribute('role', 'group'); group.setAttribute('aria-label', name);
        for (const [key, label, disabled = false] of options) {
            const b = el('button', 'cb-segmented__option', label); b.type = 'button';
            b.dataset.marketControl = `${groupId}:${key}`;
            b.setAttribute('aria-pressed', String(key === value));
            b.disabled = Boolean(disabled);
            b.addEventListener('click', () => { if (!b.disabled && key !== value) onChange(key); });
            group.append(b);
        }
        return group;
    }

    function row(offer) {
        const c = offer.content, D = root.PropertyOfferDialog;
        const item = el('li', 'property-market__row');
        const what = el('span', 'property-market__what', D.assetLabel(c.asset));
        const price = el('strong', 'property-market__price', D.money(c.price, c.currency));
        const stateBadge = el('span', `cb-badge property-market__state property-market__state--${offer.status}`, offer.status === 'settled' ? t('market.sold', 'Sold')
            : offer.status === 'committed' ? t('status.committed', 'Sale in progress') : c.direction === 'sell' ? t('forSale', 'For sale') : t('wanted', 'Wanted'));
        const openLabel = tt('common.openOffer', 'Open offer');
        const open = el('button', 'btn btn-quiet', openLabel); open.type = 'button';
        open.setAttribute('aria-label', `${openLabel}: ${D.assetLabel(c.asset)}, ${D.money(c.price, c.currency)}`);
        open.addEventListener('click', () => root.BusyControl.track(open, async () => root.PropertyOfferPanel.open((await root.PropertyOfferSync.importOffer(offer.cid)).id)));
        item.append(what, price, stateBadge);
        const offerCity = canonicalCity(c.city);
        if (offerCity && (effectiveScope() === 'world' || offerCity !== city())) {
            item.append(el('span', 'sheet-note property-market__city', cityName(offerCity)));
        }
        if (c.title) item.append(el('span', 'sheet-note property-market__title', c.title));
        if (offer.status === 'settled' && offer.onchain) {
            const parties = el('span', 'sheet-note property-market__parties');
            const mine = root.PropertyOfferSolanaBridge?.connectedWallet?.() || null;
            const key = k => root.KeyLabel.element(k, { you: k === mine, t: tt });
            parties.append(el('span', '', `${t('fields.buyer', 'Buyer')}: `), key(offer.onchain.buyer), el('span', '', ` · ${t('fields.seller', 'Seller')}: `), key(offer.onchain.seller));
            item.append(parties);
        }
        const asset = el('a', 'cb-link property-market__asset', c.asset.kind === 'flat' ? t('viewFlat', 'View the flat in X-ray') : t('viewPlot', 'Show the plot on the map'));
        asset.href = D.assetHref(c.asset, offerCity || c.city, { offer: offer.cid });
        item.append(asset, open);
        return item;
    }

    function render() {
        const body = doc.getElementById('market-sheet-content');
        if (!body) return;
        const active = doc.activeElement;
        const focusKey = active && body.contains?.(active) ? active.dataset?.marketControl || null : null;
        body.replaceChildren();
        const tools = el('div', 'property-market__tools');
        const lens = el('button', 'btn btn-quiet', t('editLens', 'Edit lens')); lens.type = 'button';
        lens.dataset.marketControl = 'tool:lens';
        lens.addEventListener('click', () => root.LensPicker.show());
        const requests = el('button', 'btn btn-quiet', t('market.requests', 'Lens requests')); requests.type = 'button';
        requests.dataset.marketControl = 'tool:requests';
        requests.addEventListener('click', () => root.PropertyAssetDialog.openRequests());
        tools.append(lens, requests);
        body.append(tools);
        // Live offers by side; choosing one leaves Transactions. No side is pressed while Transactions is.
        body.append(segmented('side', t('market.side', 'Side'), [['', t('market.all', 'All')], ['sell', t('forSale', 'For sale')], ['buy', t('wanted', 'Wanted')]],
            state.transactions ? null : state.side, v => { state.side = v; state.transactions = false; void load(); }));
        body.append(segmented('kind', t('market.kind', 'What'), [['', t('market.all', 'All')], ['flat', t('market.flats', 'Flats')], ['parcel', t('market.plots', 'Plots')]], state.kind, v => { state.kind = v; void load(); }));
        const scope = effectiveScope();
        body.append(segmented('scope', t('market.scope', 'Where'), [
            ['area', t('market.scopeArea', 'Map area')],
            ['city', t('market.scopeCity', 'This city'), !hasNamedCity()],
            ['world', t('market.scopeWorld', 'World')]
        ], scope, v => { state.scope = v; void load(); }));
        const transactions = el('button', 'btn btn-quiet property-market__transactions', t('market.transactions', 'Transactions (buy/sell)')); transactions.type = 'button';
        transactions.dataset.marketControl = 'transactions';
        transactions.setAttribute('aria-pressed', String(state.transactions));
        transactions.addEventListener('click', () => { state.transactions = !state.transactions; void load(); });
        body.append(transactions);
        const toggles = el('div', 'property-market__toggles');
        const mineChoice = el('label', 'property-offer-form__choice'); const mineBox = el('input'); mineBox.type = 'checkbox'; mineBox.checked = state.mine;
        mineBox.dataset.marketControl = 'toggle:mine';
        mineBox.addEventListener('change', () => { state.mine = mineBox.checked; void load(); });
        mineChoice.append(mineBox, el('span', '', t('market.mine', 'Only mine'))); toggles.append(mineChoice);
        // The same switch as the Layers sheet's "For sale on chain": a coin on each offered plot and flat.
        const onMap = el('label', 'property-offer-form__choice'); const mapBox = el('input'); mapBox.type = 'checkbox';
        mapBox.dataset.marketControl = 'toggle:onMap';
        mapBox.checked = Boolean(root.PropertyOfferLayer?.isVisible?.());
        mapBox.addEventListener('change', () => { void root.PropertyOfferLayer?.setVisible?.(mapBox.checked); });
        onMap.append(mapBox, el('span', '', t('market.showOnMap', 'Show on the map')));
        toggles.append(onMap);
        body.append(toggles);
        const status = el('p', 'property-market__status'); status.setAttribute('role', 'status');
        status.textContent = state.loading ? (root.i18n?.t?.('common.busy.loading') || 'Loading…')
            : state.needsWallet ? t('errors.wallet', 'Connect a Solana wallet first.')
            : state.error || (state.rows.length ? t('market.count', '{{count}} shown', { count: state.rows.length }) : t('market.empty', 'Nothing here yet. Move the map, change the filters, or put something up for sale from a plot or a flat.'));
        body.append(status);
        if (scope === 'area' && !state.loading && !state.needsWallet && !state.error && !state.rows.length) {
            const named = hasNamedCity();
            const expand = el('button', 'btn', named ? t('market.showCity', 'Show whole city') : t('market.showWorld', 'Show world'));
            expand.type = 'button';
            expand.dataset.marketControl = 'expand-scope';
            expand.addEventListener('click', () => {
                state.scope = hasNamedCity() ? 'city' : 'world';
                const loading = load();
                // The shortcut disappears as loading starts. Show progress on the selected scope.
                const selected = body.querySelector(`[data-market-control="scope:${state.scope}"]`);
                void root.BusyControl.track(selected, loading);
            });
            body.append(expand);
        }
        if (state.needsWallet) {
            const connect = el('button', 'btn btn-primary', tt('bets.trade.connect', 'Connect wallet'));
            connect.type = 'button';
            connect.dataset.marketControl = 'connect';
            connect.addEventListener('click', () => root.handleWalletButtonClick?.());
            body.append(connect);
        } else {
            const list = el('ul', 'property-market__list');
            state.rows.forEach(offer => list.append(row(offer)));
            body.append(list);
            if (state.hasMore && !state.loading) {
                const more = el('button', 'btn', t('market.more', 'Show more'));
                more.type = 'button';
                more.dataset.marketControl = 'more';
                more.disabled = state.loadingMore;
                more.addEventListener('click', () => {
                    const work = () => load({ more: true });
                    if (root.BusyControl?.track) void root.BusyControl.track(more, work);
                    else void work();
                });
                body.append(more);
            }
        }
        if (focusKey) {
            const control = body.querySelector(`[data-market-control="${focusKey}"]`)
                || (focusKey === 'expand-scope' && body.querySelector(`[data-market-control="scope:${scope}"]`));
            control?.focus?.({ preventScroll: true });
        }
    }

    function init() {
        doc.addEventListener('mapshell:sheetopened', event => { if (event.detail?.id === SHEET_ID) void load(); });
        // Buyers and sellers are shown by name once the key names are known.
        root.KeyLabel?.loadNames?.().then(() => { if (root.MapShell?.isOpen?.(SHEET_ID)) render(); });
        root.map?.on?.('moveend', () => { if (effectiveScope() === 'area' && !state.loading && root.MapShell?.isOpen?.(SHEET_ID)) void load(); });
        root.addEventListener?.('cityChanged', () => { if (effectiveScope() === 'city' && root.MapShell?.isOpen?.(SHEET_ID)) void load(); });
        doc.addEventListener('cb:onchainofferslayer', () => { if (root.MapShell?.isOpen?.(SHEET_ID)) render(); });
        root.solanaWalletManager?.on?.('stateChanged', () => { if (state.mine && root.MapShell?.isOpen?.(SHEET_ID)) void load(); });
    }
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init); else init();
    root.PropertyMarket = Object.freeze({ SHEET_ID, load, render });
})(window);
