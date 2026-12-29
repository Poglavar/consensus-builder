// Ownership for a standing building and Flats for a published building design in 2D and 3D.
// Ownership lists the plots it stands on. Both list the flats the indexes name (a sale offer,
// a developer round or a holding request), each with who holds it according to the reader's lens and
// links to its sheet and to the plot or the flat. A building is not an asset of its own: a building with
// one owner is held through its plot. While a plot or a flat has an offer on chain the page's tab
// carries the turning coin (click-stack-navigation.js).
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root?.document) root.BuildingOwnership = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
    'use strict';
    const LIVE = new Set(['open', 'committed']);
    const PAGE_KEY = 'building-ownership';
    const MAX_PLOTS = 12;

    /** A standing building's flat-address building (city::source::id), or null when the source names no id. */
    function buildingAddress(links, city, properties = {}) {
        return links.nativeBuilding(city, properties.source, properties.object_id ?? properties.id);
    }

    /** Whether a flat's building is in the scope: one building, or every building of a design. */
    function inScope(scope, building) {
        if (typeof building !== 'string') return false;
        return scope.design ? building.startsWith(`design::${scope.design}::`) : building === scope.building;
    }

    /** An asset's market state: its newest live offer, else its latest sale. */
    function marketState(offers) {
        const live = offers.filter(o => LIVE.has(o.status));
        const pick = live[0] || offers.find(o => o.status === 'settled') || null;
        return pick ? { status: pick.status, direction: pick.content.direction, price: pick.content.price, currency: pick.content.currency, cid: pick.cid, live: live.length > 0 } : null;
    }

    const storeyOf = unit => unit.split('::').map(Number);
    const naturally = (a, b) => a.localeCompare(b, undefined, { numeric: true });

    /**
     * The scope's flats as the indexes name them, one entry per flat address, grouped by building:
     * offers (any status), developer-round rows and holding requests. Within a building, flats with a
     * live offer come first, then by storey and number. `at` places a flat a round names alone.
     */
    function flatGroups({ scope, at, offers = [], rounds = [], requests = [] }) {
        const flats = new Map();
        const entry = (building, unit, asset) => {
            const key = `${building}|${unit}`;
            if (!flats.has(key)) flats.set(key, { building, unit, asset: asset || { kind: 'flat', xrayBuilding: building, unit, at }, offers: [], round: false, requested: false });
            return flats.get(key);
        };
        for (const offer of offers) {
            const asset = offer.content?.asset;
            if (asset?.kind === 'flat' && inScope(scope, asset.xrayBuilding)) entry(asset.xrayBuilding, asset.unit, asset).offers.push(offer);
        }
        for (const row of rounds) {
            const building = row.xrayBuilding || scope.building;
            if (row.unit && inScope(scope, building)) entry(building, row.unit).round = true;
        }
        for (const row of requests) {
            const asset = row.request?.asset;
            if (asset?.kind === 'flat' && inScope(scope, asset.xrayBuilding)) entry(asset.xrayBuilding, asset.unit, asset).requested = true;
        }
        const groups = new Map();
        for (const flat of flats.values()) {
            if (!groups.has(flat.building)) groups.set(flat.building, []);
            groups.get(flat.building).push({ ...flat, market: marketState(flat.offers) });
        }
        return [...groups.entries()].sort(([a], [b]) => naturally(a, b)).map(([building, list]) => ({ building, flats: list.sort((a, b) => {
            const live = Number(!!b.market?.live) - Number(!!a.market?.live);
            if (live) return live;
            const [la, fa] = storeyOf(a.unit), [lb, fb] = storeyOf(b.unit);
            return la - lb || fa - fb;
        }) }));
    }

    const pure = { buildingAddress, inScope, marketState, flatGroups, PAGE_KEY };
    if (!root?.document) return pure;

    // ---- The page (browser) ----
    const doc = root.document;
    const t = (key, fallback, params = {}) => {
        const fullKey = `propertyOffer.${key}`, value = root.i18n?.t?.(fullKey, params);
        return value && value !== fullKey ? value : String(fallback).replace(/\{\{\s*(\w+)\s*\}\}/g, (m, name) => params[name] ?? m);
    };
    const tt = (key, fallback, params = {}) => { const value = root.i18n?.t?.(key, params); return value && value !== key ? value : String(fallback).replace(/\{\{\s*(\w+)\s*\}\}/g, (m, n) => params[n] ?? m); };
    const el = (tag, className, text) => { const e = doc.createElement(tag); if (className) e.className = className; if (text !== undefined) e.textContent = text; return e; };
    const D = () => root.PropertyOfferDialog;
    const base = () => root.resolveBackendBaseUrl().replace(/\/$/, '');
    const stamp = () => new Date().toISOString();
    const lensMembers = () => (root.LensPicker?.getEntries?.() || []).map(entry => entry.address).filter(Boolean);
    async function getJson(path) {
        const response = await root.fetch(`${base()}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(30000), headers: { Accept: 'application/json' } });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
        return result;
    }
    // One state per building or design, so the page redraws from it whenever its section rebuilds.
    const states = new Map();
    const polygons = geometries => geometries.filter(g => g && ['Polygon', 'MultiPolygon'].includes(g.type));

    // The cadastral plots under the buildings among the loaded parcels: a parcel a design forms stands for
    // the plots it comes from.
    function findPlots(state) {
        const touched = [...new Set(polygons(state.geometries).flatMap(geometry => root.collectParcelsIntersectingFootprint?.(geometry) || []))];
        let ids = touched;
        try { ids = root.LiveParcelFabric?.cadastreIdsForParcelIds?.(touched) || touched; } catch (error) { console.warn(`[${stamp()}] [building-ownership] the plots under ${state.id} could not be traced to the cadastre`, error); }
        ids = [...new Set(ids.map(String))].slice(0, MAX_PLOTS);
        return ids.flatMap(id => { try { return [{ asset: D().plotAsset(id, state.city), offers: [] }]; } catch (_) { return []; } });
    }
    const plotOfferReads = plots => plots.map(plot => root.PropertyOfferSync.list({ asset: root.PropertyOfferRecord.assetHash(plot.asset), status: 'open,committed,settled', limit: 5 })
        .then(result => { plot.offers = result.propertyOffers || []; }));

    // A building opened before the parcels under it loaded looks for its plots
    // again when it is redrawn or first shown, and then reads their offers and holders.
    async function refindPlots(state) {
        if (state.scope.design || state.status !== 'ready' || state.plots.length || state.refinding) return;
        const plots = findPlots(state);
        if (!plots.length) return;
        state.refinding = true;
        const failed = (await Promise.allSettled(plotOfferReads(plots))).filter(item => item.status === 'rejected');
        failed.forEach(item => console.error(`[${stamp()}] [building-ownership] an offer read for a plot under ${state.id} failed`, item.reason));
        state.plots = plots; state.failed += failed.length; state.refinding = false;
        // Holders read without these plots are read again, now or when that read ends.
        if (state.holders?.status === 'reading') state.rereadHolders = true;
        else state.holders = null;
        draw(state);
        if (state.visible) void readHolders(state);
    }

    async function load(state) {
        const { city, scope } = state;
        if (!scope.design) state.plots = findPlots(state);
        const filter = scope.design ? { design: scope.design } : { xrayBuilding: scope.building };
        let offers = [], rounds = [], requests = [];
        const reads = plotOfferReads(state.plots);
        if (scope.design || scope.building) reads.push(
            root.PropertyOfferSync.list({ kind: 'flat', ...filter, status: 'open,committed,settled', limit: 100 }).then(result => { offers = result.propertyOffers || []; }),
            getJson(`/agreements/apartment-offers?${new URLSearchParams({ city, ...filter })}`).then(result => { rounds = result.offers || []; }),
            getJson(`/holding-requests?${new URLSearchParams({ ...filter, limit: '100' })}`).then(result => { requests = result.holdingRequests || []; }));
        const settled = await Promise.allSettled(reads);
        const failed = settled.filter(item => item.status === 'rejected');
        failed.forEach(item => console.error(`[${stamp()}] [building-ownership] a read for ${scope.design || scope.building || state.id} failed`, item.reason));
        state.failed = failed.length;
        const { lat, lng } = state.centre;
        state.groups = flatGroups({ scope, at: `${lat.toFixed(6)},${lng.toFixed(6)},19`, offers, rounds, requests });
        state.status = 'ready';
        draw(state);
        // The parcels may have loaded while the indexes were read.
        void refindPlots(state);
        if (state.visible) void readHolders(state);
    }

    // Holders are read from Solana once the page is shown, for every plot and flat in one batch.
    async function readHolders(state) {
        if (state.status !== 'ready' || state.holders) return;
        const members = lensMembers(), lens = members.join(',');
        const assets = [...state.plots.map(plot => plot.asset), ...state.groups.flatMap(group => group.flats.map(flat => flat.asset))];
        if (!members.length || !assets.length) { state.holders = { lens, status: members.length ? 'read' : 'no-lens', byHash: new Map() }; draw(state); return; }
        state.holders = { lens, status: 'reading', byHash: new Map() }; draw(state);
        try {
            const views = await root.PropertyOfferSolanaBridge.lensViews(members, assets);
            state.holders = { lens, status: 'read', byHash: new Map(assets.map((asset, i) => [root.PropertyOfferRecord.assetHash(asset), views[i]])) };
        } catch (error) {
            console.error(`[${stamp()}] [building-ownership] holders for ${state.scope.design || state.scope.building || state.id} could not be read`, error);
            state.holders = { lens, status: 'failed', error: error.message, byHash: new Map() };
        }
        if (state.rereadHolders) { state.rereadHolders = false; state.holders = null; return readHolders(state); }
        draw(state);
    }

    function holderLine(state, asset) {
        const holders = state.holders;
        if (holders && !['reading', 'read'].includes(holders.status)) return null;
        const line = el('span', 'sheet-note building-ownership__holder');
        if (!holders || holders.status === 'reading') { line.textContent = t('reading', 'Reading Solana…'); return line; }
        const view = holders.byHash.get(root.PropertyOfferRecord.assetHash(asset));
        const mine = root.PropertyOfferSolanaBridge?.connectedWallet?.() || null;
        const key = k => root.KeyLabel.element(k, { you: k === mine, t: tt });
        if (view?.holder) line.append(el('span', '', t('holderIs', 'Held by ')), key(view.holder));
        else if (view?.conflict) { line.append(el('span', '', t('holderConflict', 'Your lens members disagree: '))); view.conflict.forEach(k => line.append(key(k))); }
        else line.textContent = t('building.noStatement', 'No lens member you trust states who holds it.');
        return line;
    }

    function marketBadge(market) {
        if (!market) return null;
        const label = market.status === 'settled' ? t('market.sold', 'Sold') : market.status === 'committed' ? t('status.committed', 'Sale in progress')
            : market.direction === 'sell' ? t('forSale', 'For sale') : t('wanted', 'Wanted');
        return el('span', `cb-badge property-market__state property-market__state--${market.status}`, `${label} · ${D().money(market.price, market.currency)}`);
    }

    function row(state, { asset, market, linkText, notes = [] }) {
        const item = el('li', 'property-market__row building-ownership__row');
        // One column: the name, its badges on one line, who holds it, then the link and the button on one line.
        item.append(el('span', 'property-market__what', D().assetLabel(asset)));
        const badges = el('span', 'building-ownership__badges');
        const badge = marketBadge(market); if (badge) badges.append(badge);
        notes.forEach(text => badges.append(el('span', 'cb-badge', text)));
        if (badges.childElementCount) item.append(badges);
        const holder = holderLine(state, asset); if (holder) item.append(holder);
        const link = el('a', 'cb-link property-market__asset', linkText); link.href = D().assetHref(asset, state.city, market ? { offer: market.cid } : {});
        const open = el('button', 'btn btn-quiet', tt('panel.parcel.tabOwnership', 'Ownership')); open.type = 'button';
        open.setAttribute('aria-label', `${open.textContent}: ${D().assetLabel(asset)}`);
        open.addEventListener('click', () => root.PropertyAssetDialog.open({ asset, city: state.city }));
        const actions = el('span', 'building-ownership__actions');
        actions.append(open, link);
        item.append(actions);
        return item;
    }

    function xrayLink(state, building, at) {
        const [lat, lng] = at ? at.split(',').map(Number) : [state.centre.lat, state.centre.lng];
        const backend = new URL(root.location.href).searchParams.get('backend');
        const link = el('a', 'cb-link building-ownership__xray', t('building.openXray', 'Open the building in X-ray'));
        link.href = root.BuildingUnitLinks.link(root.location.href, root.MapShare, { city: state.city, language: root.i18n?.getLanguage?.(), ...(backend ? { backend } : {}) },
            { building, unit: null, center: [lng, lat] });
        return link;
    }

    function draw(state) {
        const tab = state.page;
        if (!tab?.isConnected) return;
        const page = state.list || tab;
        const live = state.plots.some(plot => plot.offers.some(o => LIVE.has(o.status))) || state.groups.some(group => group.flats.some(flat => flat.market?.live));
        tab.dataset.liveOffers = String(live);
        tab.classList.add('property-offer-panel', 'building-ownership');
        page.replaceChildren();
        if (state.status !== 'ready') { const p = el('p', 'sheet-note', t('building.loading', 'Reading the offers and requests for this building…')); p.setAttribute('role', 'status'); page.append(p); return; }
        if (state.scope.design) {
            const count = state.groups.reduce((total, group) => total + group.flats.length, 0);
            const label = `${t('building.flats', 'Flats')} (${count})`;
            if (tab.dataset.stackPageLabel !== label) tab.dataset.stackPageLabel = label;
        }
        if (state.holders?.status === 'no-lens') page.append(el('p', 'sheet-note', t('noLens', 'You have not chosen whom you trust yet. Choose lens members to see who holds this.')));
        if (state.holders?.status === 'failed') page.append(el('p', 'sheet-note', state.holders.error));
        if (state.failed) page.append(el('p', 'sheet-note', t('building.partlyFailed', 'Some offers or requests for this building could not be read.')));

        const { scope } = state;
        if (!scope.design) {
            const land = el('section', 'property-offer-panel__section');
            land.append(el('h4', '', t('building.land', 'The land it stands on')));
            const plots = el('ul', 'property-market__list');
            if (!state.plots.length) plots.append(el('li', 'sheet-note', t('building.noPlots', 'No loaded plot lies under this building. Zoom in to load the plots.')));
            state.plots.forEach(plot => plots.append(row(state, { asset: plot.asset, market: marketState(plot.offers), linkText: t('viewPlot', 'Show the plot on the map') })));
            land.append(plots);
            page.append(land);
        }

        const flats = el('section', 'property-offer-panel__section');
        if (!scope.design) flats.append(el('h4', '', t('building.flats', 'Flats')));
        if (!scope.design && !scope.building) flats.append(el('p', 'sheet-note', t('building.noAddress', 'This building’s source gives it no id, so its flats have no address.')));
        else if (!state.groups.length && !scope.design) flats.append(el('p', 'sheet-note', t('building.noFlats', 'No flat in this building has had an offer, a developer round or a holding request.')));
        state.groups.forEach((group, index) => {
            if (scope.design) flats.append(el('h5', '', t('building.numbered', 'Building {{number}}', { number: index + 1 })));
            const list = el('ul', 'property-market__list');
            group.flats.forEach(flat => list.append(row(state, { asset: flat.asset, market: flat.market, linkText: t('viewFlat', 'View the flat in X-ray'),
                notes: [...(flat.round ? [t('building.inRound', 'Developer round')] : []), ...(flat.requested ? [t('building.requested', 'Holder asked')] : [])] })));
            flats.append(list, xrayLink(state, group.building, group.flats.find(flat => flat.asset.at)?.asset.at));
        });
        if (scope.design || scope.building) {
            flats.append(el('p', 'sheet-note', t('building.flatsNote', 'Listed: flats with an offer, a developer round or a holding request. X-ray shows every flat, with who holds it and its offers.')));
            if (scope.building && !state.groups.length) flats.append(xrayLink(state, scope.building, null));
        }
        page.append(flats);
    }

    function mountScope(page, { id, city, scope, geometries, list }) {
        let state = states.get(id);
        if (!state) {
            const shapes = polygons(geometries);
            const [lng, lat] = shapes.length ? root.turf.centroid(root.turf.featureCollection(shapes.map(geometry => root.turf.feature(geometry)))).geometry.coordinates : [0, 0];
            state = { id, city, scope, geometries: shapes, centre: { lat, lng }, status: 'loading', plots: [], groups: [], failed: 0, holders: null, visible: false };
            states.set(id, state);
            if (states.size > 50) states.delete(states.keys().next().value);
            void load(state);
        }
        state.page = page;
        state.list = list;
        // A changed lens reads the holders again when the page is next shown.
        if (state.holders && state.holders.status !== 'reading' && state.holders.lens !== lensMembers().join(',')) { state.holders = null; state.visible = false; }
        draw(state);
        void refindPlots(state);
        // Holders are read when the page is first shown (its tab opened), not on every click.
        state.observer?.disconnect();
        state.observer = new root.IntersectionObserver(entries => {
            if (!entries.some(entry => entry.isIntersecting)) return;
            state.visible = true; state.observer.disconnect();
            void refindPlots(state);
            void readHolders(state);
        });
        state.observer.observe(page);
        return state;
    }

    const canonicalCity = value => {
        const raw = String(value ?? '').trim();
        if (!raw) return '';
        return typeof root.normalizeCityCodeForApi === 'function' ? root.normalizeCityCodeForApi(raw) : raw.toLowerCase();
    };

    /** A standing building's page, for its built record (PlanningRepresentations.built) in the building inspector. */
    function mount(page, item) {
        if (!page || !item?.site) return null;
        const city = canonicalCity(item.source?.city || root.CityConfigManager?.getCurrentCityId?.() || root.resolveCurrentCityCode?.());
        return mountScope(page, { id: item.id, city, geometries: [item.site], scope: { building: buildingAddress(root.BuildingUnitLinks, city, item.sourceEvidence || {}) } });
    }

    const designActions = new WeakMap();
    const designPage = '.building-ownership__page';

    // Ask only while Flats is open, and stop at the first drawable building of a multi-building rule.
    async function checkLayout(action, signal) {
        const buildings = (root.proposedBuildings || []).filter(f => String(f.properties?.proposalId) === String(action.proposalId));
        if (!buildings.length) {
            const applied = root.isApplied(root.proposalStorage.getProposal(action.proposalId));
            return { reason: applied ? tt('threeMode.controls.xrayEmpty', 'No floor plans available for the visible buildings.')
                : t('building.applyForXray', 'Apply this design to view its floor plans.') };
        }
        await root.__ensureFloorPlanModules();
        const view = root.PlanningViews.getState();
        const options = { accessOverride: doc.getElementById('three-mode-suggested-access')?.value || 'auto',
            representation: view.proposedForm, salt: view.proposedVariation, signal };
        let reason = '';
        for (const feature of buildings) {
            signal.throwIfAborted();
            if (feature.properties?.floorPlans?.storeys?.length) return { feature };
            const skip = root.EstimatedLayoutInputs.plannedSkipReason(feature, { buildingUse: root.BuildingUse, proposedBuildings: buildings });
            // An uploaded model has no layout; X-ray cuts the model itself open at a storey (model-section.js).
            if (skip === 'custom-model') return { feature, model: true };
            if (skip) { reason ||= root.EstimatedLayoutInputs.skipReasonLabel(skip, tt); continue; }
            try {
                const layout = await root.EstimatedLayouts.page().planned(feature, options);
                if (layout?.planned.slices.some(slice => slice.result?.floorPlans?.storeys?.length)) return { feature: layout.request.context.owner };
                reason ||= layout ? root.EstimatedLayoutInputs.skipReasonLabel('too-small', tt)
                    : tt('threeMode.controls.xrayEmpty', 'No floor plans available for the visible buildings.');
            } catch (error) {
                if (error.code !== 'inputs-unavailable') throw error;
                reason = root.EstimatedLayoutInputs.skipReasonLabel('unavailable', tt);
            }
        }
        return { reason };
    }

    function syncDesignXray(body, refresh = false) {
        const page = body?.querySelector(designPage);
        const action = designActions.get(page);
        if (!action) return;
        const hidden = page.closest('[hidden], [data-stack-hidden]');
        if (hidden || refresh) {
            action.controller?.abort();
            action.controller = null;
        }
        if (hidden || action.controller) return;
        const controller = action.controller = new AbortController();
        action.button.disabled = true;
        action.note.textContent = tt('common.busy.loading', 'Loading…');
        root.BusyControl.track(action.button, () => checkLayout(action, controller.signal)).then(result => {
            if (controller.signal.aborted || !page.isConnected) return;
            action.feature = result.feature;
            action.model = !!result.model;
            action.button.disabled = !result.feature;
            action.note.textContent = result.reason || '';
        }).catch(error => {
            if (controller.signal.aborted) return;
            console.error('[Design X-ray] Could not check the floor plans', error);
            action.note.textContent = tt('panel.parcel.measurements.unavailable', 'Unavailable');
        });
    }

    for (const event of ['proposedBuildingsUpdated', 'parcelFabricCommitted', 'planninggeometrychange']) {
        root.addEventListener(event, () => queueMicrotask(() => {
            doc.querySelectorAll(designPage).forEach(page => syncDesignXray(page.parentElement, true));
        }));
    }

    function mountDesign(body, instance) {
        const proposal = root.proposalStorage?.getProposal?.(instance?.id) || instance?.proposal;
        const previous = body?.querySelector(designPage);
        designActions.get(previous)?.controller?.abort();
        previous?.remove();
        if (!body || !(proposal?.buildingProposal || proposal?.geometry?.buildings?.length || ['buildings', 'urban-rule'].includes(proposal?.goal))) return null;
        const cid = [instance?.serverId, root.DesignSync?.publishedCid?.(proposal, root.getBackendBase?.())].find(value => /^baf[a-z2-7]{56}$/.test(String(value || '')));
        const page = el('div', 'building-ownership__page');
        page.dataset.stackPageKey = PAGE_KEY;
        page.dataset.stackPageLabel = t('building.flats', 'Flats');
        const button = el('button', 'btn', tt('threeMode.controls.xray', 'X-ray'));
        button.type = 'button';
        button.disabled = true;
        const note = el('span', 'sheet-note');
        note.id = `${body.id || 'design'}-xray-note`;
        note.setAttribute('role', 'status');
        button.setAttribute('aria-describedby', note.id);
        const action = { proposalId: proposal.proposalId ?? instance.id, button, note };
        designActions.set(page, action);
        button.addEventListener('click', () => {
            if (!action.feature || root.BusyControl.isBusy(button)) return;
            const links = root.BuildingUnitLinks;
            // A model has no flats to choose, and is cut at the open storey only while no building is chosen.
            const building = action.model ? null : links.designBuildingOf(action.feature, root) || links.localDesignBuilding(action.feature);
            const center = root.turf.centroid(action.feature).geometry.coordinates;
            const open = async () => {
                // The 2D map draws no models.
                if (action.model && (root.__mapModeState?.desired || '2d') === '2d' && !await root.requestMapMode('model')) return;
                await root.XrayControls.open({ scope: 'proposed', building, center, storey: action.model ? 0 : null });
            };
            root.BusyControl.track(button, open).catch(error => {
                console.error('[Design X-ray] Could not open the building', error);
                note.textContent = tt('panel.parcel.measurements.unavailable', 'Unavailable');
            });
        });
        const controls = el('div', 'building-ownership__actions');
        controls.append(button, note);
        page.append(controls);
        body.append(page);
        if (!cid) return;
        const list = el('div');
        page.append(list);
        const features = root.ClickStackHits?.featuresFor?.('designs', instance) || [];
        return mountScope(page, { id: `design:${cid}`, city: canonicalCity(root.CityConfigManager?.getCurrentCityId?.() || root.resolveCurrentCityCode?.()), geometries: features.map(feature => feature.geometry), scope: { design: cid }, list });
    }

    return Object.freeze({ ...pure, mount, mountDesign, syncDesignXray });
});
