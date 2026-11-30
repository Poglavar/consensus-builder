// The Market sheet: browse offers and completed sales from the offer index, or manage lens tasks.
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
    // side: '' (all), 'sell' or 'buy' among live offers. Completed sales can be made from either side.
    // scope: 'area' (visible map bounds), 'city' (whole current city), or 'world' (all cities).
    const state = { tab: 'offers', side: '', kind: '', scope: 'area', mine: false, needsWallet: false, rows: [], hasMore: false, offset: 0, loading: false, loadingMore: false, error: null, token: 0 };
    const panels = new Map();

    function effectiveScope() {
        if (state.scope === 'city' && !hasNamedCity()) return 'area';
        return state.scope;
    }

    function filters() {
        const scope = effectiveScope();
        // Transactions: offers settled on chain, whichever side made them.
        const f = state.tab === 'sales' ? { status: 'settled', limit: PAGE_SIZE, offset: state.offset }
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

    async function load({ more = false, control = null } = {}) {
        if (state.tab === 'lens') return;
        const token = ++state.token;
        if (!more) { state.offset = 0; state.rows = []; state.hasMore = false; }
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
            const work = () => root.PropertyOfferSync.list(filters());
            const trigger = control && panels.get(state.tab)?.panel.querySelector(`[data-market-control="${control}"]`);
            const result = await root.BusyControl.track(trigger, work);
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
        const field = el('div', 'property-market__filter');
        field.append(el('span', 'property-market__filter-label', name));
        const group = el('div', 'cb-segmented'); group.setAttribute('role', 'group'); group.setAttribute('aria-label', name);
        for (const [key, label, disabled = false] of options) {
            const b = el('button', 'cb-segmented__option', label); b.type = 'button';
            b.dataset.marketControl = `${groupId}:${key}`;
            b.setAttribute('aria-pressed', String(key === value));
            b.disabled = Boolean(disabled);
            b.addEventListener('click', () => {
                if (b.disabled || key === value) return;
                onChange(key);
                void load({ control: b.dataset.marketControl });
            });
            group.append(b);
        }
        field.append(group);
        return field;
    }

    function row(offer) {
        const c = offer.content, D = root.PropertyOfferDialog;
        const item = el('li', 'property-market__row property-market__listing');
        const assetName = D.assetLabel(c.asset);
        const what = el('span', 'property-market__what', c.title || assetName);
        const price = el('strong', 'property-market__price', D.money(c.price, c.currency));
        const stateBadge = el('span', `cb-badge property-market__state property-market__state--${offer.status}`, offer.status === 'settled' ? t('market.sold', 'Sold')
            : offer.status === 'committed' ? t('status.committed', 'Sale in progress') : c.direction === 'sell' ? t('forSale', 'For sale') : t('wanted', 'Wanted'));
        const openLabel = offer.status === 'settled' ? t('market.saleDetails', 'Sale details') : tt('common.openOffer', 'Open offer');
        const open = el('button', 'btn btn-quiet', openLabel); open.type = 'button';
        open.dataset.marketControl = `offer:${offer.cid}`;
        open.setAttribute('aria-label', `${openLabel}: ${what.textContent}, ${price.textContent}`);
        const error = el('p', 'property-market__status'); error.setAttribute('role', 'status');
        open.addEventListener('click', async () => {
            if (root.BusyControl.isBusy(open)) return;
            error.textContent = '';
            try {
                await root.BusyControl.track(open, async () => root.PropertyOfferPanel.open((await root.PropertyOfferSync.importOffer(offer.cid)).id));
            } catch (err) {
                error.textContent = err.message;
            }
        });
        item.append(what, stateBadge, price);
        const offerCity = canonicalCity(c.city);
        if (offerCity && (effectiveScope() === 'world' || offerCity !== city())) {
            item.append(el('span', 'sheet-note property-market__city', cityName(offerCity)));
        }
        if (c.title && c.title !== assetName) item.append(el('span', 'sheet-note property-market__detail', assetName));
        if (offer.status === 'settled' && offer.onchain) {
            const parties = el('span', 'sheet-note property-market__parties');
            const mine = root.PropertyOfferSolanaBridge?.connectedWallet?.() || null;
            const key = k => root.KeyLabel.element(k, { you: k === mine, t: tt });
            parties.append(el('span', '', `${t('fields.buyer', 'Buyer')}: `), key(offer.onchain.buyer), el('span', '', ` · ${t('fields.seller', 'Seller')}: `), key(offer.onchain.seller));
            item.append(parties);
        }
        const asset = el('a', 'cb-link property-market__asset', c.asset.kind === 'flat' ? t('viewFlat', 'View the flat in X-ray') : t('viewPlot', 'Show the plot on the map'));
        asset.href = D.assetHref(c.asset, offerCity || c.city, { offer: offer.cid });
        asset.dataset.marketControl = `asset:${offer.cid}`;
        const actions = el('div', 'property-market__row-actions');
        actions.append(asset, open);
        item.append(actions, error);
        return item;
    }

    function mountTabs(body) {
        const tabs = el('div', 'cb-tabs cb-tabs--fill property-market__tabs');
        tabs.setAttribute('role', 'tablist');
        tabs.setAttribute('aria-labelledby', 'market-sheet-title');
        body.append(tabs);
        for (const [id, label] of [
            ['offers', t('market.offers', 'Offers')],
            ['sales', t('market.completedSales', 'Completed sales')],
            ['lens', t('market.lens', 'Lens')]
        ]) {
            const tab = el('button', 'cb-tab', label); tab.type = 'button';
            tab.id = `market-tab-${id}`;
            tab.dataset.i18nKey = `propertyOffer.market.${id === 'sales' ? 'completedSales' : id}`;
            tab.setAttribute('role', 'tab');
            tab.setAttribute('aria-selected', String(id === state.tab));
            const panel = el('div', 'property-market__panel');
            panel.id = `market-panel-${id}`;
            panel.setAttribute('role', 'tabpanel');
            panel.setAttribute('aria-labelledby', tab.id);
            panel.hidden = id !== state.tab;
            const controls = el('div', 'property-market__content');
            const status = el('p', 'property-market__status'); status.setAttribute('role', 'status');
            const results = el('div', 'property-market__content');
            panel.append(controls, status, results);
            tab.setAttribute('aria-controls', panel.id);
            tab.addEventListener('click', () => {
                if (id === state.tab) return;
                state.tab = id;
                for (const [key, page] of panels) {
                    page.panel.hidden = key !== id;
                    doc.getElementById(`market-tab-${key}`).setAttribute('aria-selected', String(key === id));
                }
                root.CbTabs?.sync(tabs);
                if (id === 'lens') {
                    ++state.token;
                    state.loading = state.loadingMore = false;
                    render();
                } else {
                    void root.BusyControl.track(tab, () => load());
                }
            });
            tabs.append(tab);
            body.append(panel);
            panels.set(id, { panel, controls, status, results });
        }
        root.CbTabs?.bind(tabs);
    }

    function renderLens(body) {
        for (const [id, label, hint, open] of [
            ['edit', t('editLens', 'Edit lens'), t('market.editLensHint', 'Choose whose statements you trust about who holds a plot or flat.'), () => root.LensPicker.show()],
            ['requests', t('market.requests', 'Lens requests'), t('market.requestsHint', 'If you are a lens member, review sales and requests to confirm who holds a property.'), () => root.PropertyAssetDialog.openRequests()]
        ]) {
            const item = el('section', 'property-market__lens-action');
            const button = el('button', 'btn', label); button.type = 'button';
            button.addEventListener('click', open);
            const description = el('p', 'sheet-note', hint);
            description.id = `market-lens-${id}-hint`;
            button.setAttribute('aria-describedby', description.id);
            item.append(button, description);
            body.append(item);
        }
    }

    function renderFilters(body, scope, offers) {
        const filters = el('div', 'property-market__filters');
        if (offers) {
            filters.append(segmented('side', t('market.side', 'Offer type'), [['', t('market.all', 'All')], ['sell', t('forSale', 'For sale')], ['buy', t('wanted', 'Wanted')]],
                state.side, value => { state.side = value; }));
        }
        filters.append(segmented('kind', t('market.kind', 'Property'), [['', t('market.all', 'All')], ['flat', t('building.flats', 'Flats')], ['parcel', t('market.plots', 'Plots')]], state.kind, value => { state.kind = value; }));
        filters.append(segmented('scope', t('market.scope', 'Location'), [
            ['area', t('market.scopeArea', 'Map area')],
            ['city', t('market.scopeCity', 'This city'), !hasNamedCity()],
            ['world', t('market.scopeWorld', 'World')]
        ], scope, value => { state.scope = value; }));
        const mineChoice = el('label', 'property-offer-form__choice'); const mineBox = el('input'); mineBox.type = 'checkbox'; mineBox.checked = state.mine;
        mineBox.dataset.marketControl = 'toggle:mine';
        mineBox.addEventListener('change', () => { state.mine = mineBox.checked; void load(); });
        mineChoice.append(mineBox, el('span', '', t('market.mine', 'Only offers I made')));
        filters.append(mineChoice);
        body.append(filters);
        if (offers) {
            // Shares the Layers switch. The map layer has its own query for the visible area.
            const onMap = el('label', 'property-offer-form__choice property-market__map');
            const mapBox = el('input'); mapBox.type = 'checkbox';
            mapBox.dataset.marketControl = 'toggle:onMap';
            mapBox.checked = Boolean(root.PropertyOfferLayer?.isVisible?.());
            mapBox.addEventListener('change', () => { void root.PropertyOfferLayer?.setVisible?.(mapBox.checked); });
            onMap.append(mapBox, el('span', '', t('market.showOnMap', 'Show live offers on the map')));
            body.append(onMap);
        }
    }

    function render() {
        const host = doc.getElementById('market-sheet-content');
        if (!host) return;
        if (!panels.size) mountTabs(host);
        const { panel, controls, status, results } = panels.get(state.tab);
        if (state.tab === 'lens') {
            controls.replaceChildren();
            renderLens(controls);
            return;
        }
        const active = doc.activeElement;
        const focusKey = panel.contains?.(active) ? active?.dataset?.marketControl : null;
        controls.replaceChildren();
        results.replaceChildren();
        const offers = state.tab === 'offers';
        const scope = effectiveScope();
        if (offers) controls.append(el('p', 'sheet-note property-market__hint', t('market.offerHint', 'To make an offer, open a plot’s Ownership tab or select a flat in X-ray.')));
        renderFilters(controls, scope, offers);
        status.textContent = state.loading ? tt('common.busy.loading', 'Loading…')
            : state.needsWallet ? t('errors.wallet', 'Connect a Solana wallet first.')
            : state.error || (state.rows.length ? t('market.count', '{{count}} shown', { count: state.rows.length })
                : offers ? t('market.empty', 'No offers match these filters.') : t('market.noSales', 'No completed sales match these filters.'));
        if (scope === 'area' && !state.loading && !state.needsWallet && !state.error && !state.rows.length) {
            const named = hasNamedCity();
            const expand = el('button', 'btn', named ? t('market.showCity', 'Show whole city') : t('market.showWorld', 'Show world'));
            expand.type = 'button';
            expand.dataset.marketControl = 'expand-scope';
            expand.addEventListener('click', () => {
                state.scope = hasNamedCity() ? 'city' : 'world';
                // The shortcut disappears as loading starts. Show progress on the selected scope.
                void load({ control: `scope:${state.scope}` });
            });
            results.append(expand);
        }
        if (state.needsWallet) {
            const connect = el('button', 'btn btn-primary', tt('bets.trade.connect', 'Connect wallet'));
            connect.type = 'button';
            connect.dataset.marketControl = 'connect';
            connect.addEventListener('click', () => root.handleWalletButtonClick?.());
            results.append(connect);
        } else {
            const list = el('ul', 'property-market__list');
            state.rows.forEach(offer => list.append(row(offer)));
            if (state.rows.length) results.append(list);
            if (state.hasMore && !state.loading) {
                const more = el('button', 'btn', t('market.more', 'Show more'));
                more.type = 'button';
                more.dataset.marketControl = 'more';
                more.disabled = state.loadingMore;
                more.addEventListener('click', () => {
                    if (!state.loadingMore) void load({ more: true, control: 'more' });
                });
                results.append(more);
            }
        }
        if (focusKey) {
            const control = panel.querySelector(`[data-market-control="${focusKey}"]`)
                || (focusKey === 'expand-scope' && panel.querySelector(`[data-market-control="scope:${scope}"]`));
            control?.focus?.({ preventScroll: true });
        }
    }

    function init() {
        doc.addEventListener('mapshell:sheetopened', event => {
            if (event.detail?.id !== SHEET_ID) return;
            if (state.tab === 'lens') render();
            else void load();
        });
        // Buyers and sellers are shown by name once the key names are known.
        root.KeyLabel?.loadNames?.().then(() => { if (state.tab === 'sales' && !state.loading && !state.loadingMore && root.MapShell?.isOpen?.(SHEET_ID)) render(); });
        root.map?.on?.('moveend', () => { if (effectiveScope() === 'area' && !state.loading && root.MapShell?.isOpen?.(SHEET_ID)) void load(); });
        root.addEventListener?.('cityChanged', () => { if (effectiveScope() === 'city' && root.MapShell?.isOpen?.(SHEET_ID)) void load(); });
        doc.addEventListener('cb:onchainofferslayer', () => {
            const box = panels.get('offers')?.panel.querySelector('[data-market-control="toggle:onMap"]');
            if (box) box.checked = Boolean(root.PropertyOfferLayer?.isVisible?.());
        });
        root.solanaWalletManager?.on?.('stateChanged', () => { if (state.mine && root.MapShell?.isOpen?.(SHEET_ID)) void load(); });
    }
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init); else init();
    root.PropertyMarket = Object.freeze({ SHEET_ID, load, render });
})(window);
