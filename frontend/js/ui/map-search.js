// ui/map-search.js — the map search box (omnibox) top-left, with the city chip: one input whose
// grouped, keyboard-navigable results cover cities (configured + the world coverage registry, "Use
// my location"), parcel ids (locateParcelById), plans and designs (GET /search?q=), addresses
// (Photon geocoder) and commands (UiCommands). The decisions live in js/ui/search-model.js; this
// file only renders and wires them. window.MapSearch: initialize, focus, showCities, refreshChip, close.
(function (win) {
    'use strict';
    if (!win || !win.document) return;

    const doc = win.document;
    const Model = win.SearchModel;
    const RECENT_KEY = 'cb_map_search_recent';
    const PLACE_DEBOUNCE_MS = 350;
    const CATALOG_DEBOUNCE_MS = 120;

    const state = {
        initialized: false,
        root: null,
        input: null,
        list: null,
        chip: null,
        chipIcon: null,
        chipLabel: null,
        chipShortLabel: null,
        chipAction: null,
        query: '',
        mode: 'search',          // 'search' | 'cities' (the chip's city list)
        open: false,
        groups: [],
        selectable: [],
        activeIndex: -1,
        notes: new Map(),        // item key -> { kind: 'pending' | 'error' | 'info', text }
        catalog: { query: '', status: 'idle', results: null, timer: null, abort: null, cache: Model.createQueryCache() },
        places: { query: '', status: 'idle', results: null, timer: null, abort: null, cache: Model.createQueryCache() },
        coverage: null,
        coverageRequested: false,
        cityCatalog: null,
        cityActivity: null,
        marker: null,
        enterPendingFor: null    // the query a bare Enter was pressed on while results were loading
    };

    const t = (key, fallback, params) => {
        const i18n = win.i18n;
        if (i18n && typeof i18n.t === 'function') {
            const value = i18n.t(key, params || {});
            if (value && value !== key) return value;
        }
        if (!params) return fallback;
        return String(fallback).replace(/\{\{\s*(\w+)\s*\}\}/g, (m, name) => (name in params ? params[name] : m));
    };

    const log = (...args) => console.info(`[${new Date().toISOString()}] [map-search]`, ...args);

    // ---- city data ----
    const manager = () => win.CityConfigManager || null;
    const currentCityId = () => (manager() ? manager().getCurrentCityId() : null);
    const parcelQueryOptions = () => ({ parcelIdPrefix: manager()?.getCurrentCityConfig?.()?.parcels?.idPrefix });
    const shortCityLabel = label => String(label || '').split(',')[0].trim();
    const cityLabel = (id, fallback) => (id ? t(`city.labels.${id}`, fallback) : fallback);

    function configuredCities() {
        const m = manager();
        if (!m || typeof m.getAvailableCities !== 'function') return [];
        const language = win.i18n?.getLanguage();
        const backend = win.getBackendBase();
        if (state.cityCatalog?.manager === m && state.cityCatalog.language === language
            && state.cityCatalog.backend === backend) return state.cityCatalog.cities;
        // The label in the UI language (city.labels.<id>); the configured English label stays an
        // alias, so "Belgrade" still finds Beograd in a Serbian UI.
        const cities = m.getAvailableCities().map(config => ({
            id: config.id,
            label: cityLabel(config.id, config.label || config.id),
            aliases: config.label && cityLabel(config.id, config.label) !== config.label ? [config.label] : [],
            center: typeof m.getCityCenter === 'function' ? m.getCityCenter(config) : null,
            // the location data the city reads (cadastre and buildings): an in-place move stays
            // only within the same parcel and building sources.
            // Only the current and nearest cities need their source settings compared. Resolving
            // every city's settings here made each keystroke perform thousands of storage reads.
            get parcelSource() { return m.getPlaceDataKey(config.id); }
        }));
        state.cityCatalog = { manager: m, language, backend, cities, codes: null };
        return cities;
    }

    function cityCodeMap() {
        const m = manager();
        const out = {};
        if (!m || typeof m.getCityCodeForCityId !== 'function') return out;
        const cities = configuredCities();
        if (state.cityCatalog.codes) return state.cityCatalog.codes;
        cities.forEach(city => {
            const code = m.getCityCodeForCityId(city.id);
            if (code) out[code] = city.id;
        });
        state.cityCatalog.codes = out;
        return out;
    }

    // ---- recent searches (per browser; a convenience, so storage failures are ignored) ----
    function readRecent() {
        try {
            const parsed = JSON.parse(win.localStorage.getItem(RECENT_KEY) || '[]');
            return Model.pushRecent(parsed, '');
        } catch (_) {
            return [];
        }
    }

    function rememberQuery(query) {
        try {
            win.localStorage.setItem(RECENT_KEY, JSON.stringify(Model.pushRecent(readRecent(), query)));
        } catch (_) { /* private mode / blocked storage */ }
    }

    // ---- the temporary place marker ----
    function clearMarker() {
        if (state.marker && win.map && typeof win.map.removeLayer === 'function') win.map.removeLayer(state.marker);
        state.marker = null;
    }

    function dropMarker(lat, lon) {
        clearMarker();
        if (!win.L || !win.map) return;
        state.marker = win.L.circleMarker([lat, lon], {
            radius: 10, color: '#2563eb', weight: 3, fillColor: '#2563eb', fillOpacity: 0.2, interactive: false
        }).addTo(win.map);
    }

    const searchPosition = () => win.map ? win.MapShare.position(win) : null;

    function panTo(lat, lon, zoom, { mark = true } = {}) {
        if (win.isThreeModeActive?.()) {
            const camera = win.getThree3DGeoView();
            const target = { ...camera, targetLat: lat, targetLng: lon };
            const view = win.LoadView.ofCamera(target, win.getThree3DViewport());
            if (!view) throw new Error('MapSearch: the 3D camera is not ready');
            target.range *= 2 ** (view.zoom - zoom);
            if (!win.applyThree3DGeoView(target)) throw new Error('MapSearch: the 3D camera could not move');
            return;
        }
        if (!win.map || typeof win.map.setView !== 'function') throw new Error('MapSearch: the map is not ready');
        win.map.setView([lat, lon], zoom);
        if (mark) dropMarker(lat, lon);
    }

    // ---- world coverage (lazy: only the search box and the globe need it) ----
    function ensureCoverage() {
        if (state.coverageRequested || !win.WorldCoverage || typeof win.WorldCoverage.load !== 'function') return;
        state.coverageRequested = true;
        win.WorldCoverage.load()
            .then(coverage => {
                state.coverage = coverage;
                if (state.open) render();
            })
            .catch(error => console.warn('[map-search] world coverage did not load; world places are left out', error));
    }

    // Opens the globe and returns true, or false when there is no world view. The chip spins until
    // the globe's first frame is up: loading it can take a moment.
    function openWorldView(opts) {
        const shell = win.MapShell;
        if (shell && typeof shell.openWorldView === 'function') {
            close({ blur: true });
            const opening = win.BusyControl.track(state.chip, () => shell.openWorldView(opts));
            opening.catch(error => win.WorldEntry.reportOpenFailure(error));
            return true;
        }
        return false;
    }

    // ---- result groups ----
    function item(spec) {
        const note = state.notes.get(spec.key);
        return Object.assign({ rank: 2, icon: 'fas fa-circle', sublabel: '' }, spec, note ? { note } : {});
    }

    // /activity/cities gives the globe its painted dots and is HTTP-cached for one minute.
    async function refreshCityActivity() {
        const backend = win.getBackendBase();
        const activity = { backend, counts: state.cityActivity?.backend === backend ? state.cityActivity.counts : null };
        state.cityActivity = activity;
        try {
            const response = await win.fetch(`${backend.replace(/\/+$/, '')}/activity/cities`, { signal: win.AbortSignal.timeout(8000) });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const { cities } = await response.json();
            activity.counts = new Map(cities.map(city => [city.id, city.agreements]));
            if (state.cityActivity === activity && state.open && (state.mode === 'cities' || !state.query.trim())) render();
        } catch (error) {
            console.warn('[map-search] City agreement counts could not load', error);
        }
    }

    function citiesGroup(query, withLocation) {
        const current = currentCityId();
        const cities = Model.rankCities(query, configuredCities(), current, state.cityActivity?.counts);
        const items = cities.slice(0, Model.GROUP_LIMITS.cities).map(city => item({
            key: `city:${city.id}`,
            kind: 'city',
            rank: city.rank,
            icon: city.current ? 'fas fa-location-dot' : 'fas fa-city',
            label: city.label,
            sublabel: city.current ? t('mapSearch.currentCity', 'Current city') : '',
            current: city.current,
            run: () => runCity(city.id)
        }));
        if (query && state.coverage) {
            state.coverage.searchPlaces(query, { limit: 4 })
                .filter(place => place.kind !== 'live-city')
                .forEach(place => items.push(item({
                    key: `world:${place.placeKey}`,
                    kind: 'world',
                    rank: (Model.matchRank(place.name, query) ?? 3) + 0.5,
                    icon: 'fas fa-city',
                    label: place.name,
                    sublabel: [place.country, t(win.WorldCoverage.statusKey(place) + '.short', place.tier)]
                        .filter(Boolean).join(' · '),
                    run: () => runWorldPlace(place)
                })));
        }
        if (withLocation) {
            items.unshift(item({
                key: 'city:locate-me',
                kind: 'locate-me',
                rank: 0,
                icon: 'fas fa-crosshairs',
                label: t('mapSearch.useMyLocation', 'Use my location'),
                sublabel: t('mapSearch.useMyLocationHint', 'Opens the city closest to you'),
                run: () => { close({ blur: true }); return manager().detectNearestCity(); }
            }));
        }
        return { id: 'cities', label: t('mapSearch.groups.cities', 'Cities'), items };
    }

    function parcelsGroup(query) {
        const m = manager();
        const config = m && typeof m.getCurrentCityConfig === 'function' ? m.getCurrentCityConfig() : {};
        let loadedIds = [];
        try {
            const snapshot = win.ParcelPresenter && typeof win.ParcelPresenter.snapshot === 'function' ? win.ParcelPresenter.snapshot() : null;
            loadedIds = snapshot && Array.isArray(snapshot.parcelIds) ? snapshot.parcelIds : [];
        } catch (error) {
            console.warn('[map-search] could not read the loaded parcel ids', error);
        }
        const candidates = Model.parcelIdCandidates(query, {
            cityId: currentCityId(),
            parcelSource: config && config.parcels ? config.parcels.source : null,
            parcelIdPrefix: config?.parcels?.idPrefix,
            loadedIds
        });
        const items = candidates.ids.map(id => item({
            key: `parcel:${id}`,
            kind: 'parcel',
            rank: 0,
            icon: 'fas fa-vector-square',
            label: id,
            sublabel: t('mapSearch.parcelHint', 'Find this parcel on the map'),
            run: () => runParcel(id)
        }));
        if (candidates.needsMunicipality) {
            items.push(item({
                key: 'parcel:needs-ko',
                kind: 'info',
                rank: 0,
                disabled: true,
                icon: 'fas fa-circle-info',
                label: t('mapSearch.parcelNeedsMunicipality', 'Add the cadastral municipality: HR-<number>-{{id}}', { id: query }),
                sublabel: t('mapSearch.parcelNeedsMunicipalityHint', 'Or move the map to where the parcel is, so its ids are loaded')
            }));
        }
        return { id: 'parcels', label: t('mapSearch.groups.parcels', 'Parcels'), items };
    }

    function statusOf(source, query, loadingText, errorText) {
        if (source.query !== query) return { kind: 'pending', text: loadingText };
        if (source.status === 'loading') return { kind: 'pending', text: loadingText };
        if (source.status === 'error') return { kind: 'error', text: errorText };
        return null;
    }

    function plansGroup(query) {
        const source = state.catalog;
        const fresh = source.query === query ? source.results?.plans || [] : [];
        const saved = [win.NamedPlans?.current, ...(win.AgreementStore?.list?.() || []).map(agreement => agreement.plan)]
            .filter(record => record?.cid && record.content)
            .map(record => ({ cid: record.cid, title: record.content.title, city: record.content.view.city,
                designCount: record.content.designCids.length }));
        const items = Model.rankPlans([...saved, ...fresh], query).map(plan => item({
            key: `plan:${plan.cid}`, kind: 'plan', rank: plan.rank, icon: 'fas cb-icon-plan', label: plan.title,
            sublabel: t('mapSearch.planDesignCount', '{{count}} designs', { count: plan.designCount }),
            run: () => { close({ blur: true }); win.location.assign(win.NamedPlans.link(plan.cid)); }
        }));
        const status = statusOf(source, query, t('mapSearch.plansLoading', 'Searching plans…'),
            t('mapSearch.plansError', 'Could not search plans'));
        return { id: 'plans', label: t('mapSearch.groups.plans', 'Plans'), items, status: items.length ? null : status };
    }

    function proposalsGroup(query) {
        const source = state.catalog;
        const current = currentCityId();
        const cityIds = configuredCities().map(city => city.id);
        // Explore is deliberately absent from the city picker, but server results can be authored
        // there. Treat it as a real route target so a parcel-less proposal reloads into its own
        // storage scope and the downloaded site's coordinates frame the correct location.
        const exploreId = manager()?.EXPLORE_CITY_ID || 'explore';
        if (!cityIds.includes(exploreId)) cityIds.push(exploreId);
        const codes = cityCodeMap();
        const fresh = source.query === query ? source.results?.designs || [] : [];
        const local = localProposals(query);
        const withCity = fresh
            .map(raw => Object.assign({}, raw, { cityId: Model.resolveProposalCityId(raw.city, cityIds, codes) }));
        const results = Model.mergeProposalSearchResults(local, withCity, current);
        const items = results.map(raw => {
            const otherCity = raw.cityId && raw.cityId !== current;
            const id = String(raw.localOnly ? raw.proposalId : raw.cid);
            return item({
                key: `proposal:${id}`,
                kind: 'proposal',
                rank: Number.isFinite(raw.searchRank) ? raw.searchRank : 2,
                icon: 'fas cb-icon-design',
                label: raw.title || raw.name || t('mapSearch.untitledProposal', 'Design {{id}}', { id }),
                sublabel: [raw.author, raw.localOnly ? t('mapSearch.localProposal', 'On this device') : '',
                    otherCity ? t('mapSearch.inCity', 'In {{city}}', { city: shortCityLabel(manager().getCityLabel(raw.cityId)) }) : '']
                    .filter(Boolean).join(' · '),
                run: () => runProposal(raw)
            });
        });
        const status = statusOf(source, query,
            t('mapSearch.proposalsLoading', 'Searching designs…'),
            t('mapSearch.proposalsError', 'Could not search designs'));
        return { id: 'proposals', label: t('mapSearch.groups.proposals', 'Designs'), items, status: items.length ? null : status };
    }

    function localProposals(query) {
        try {
            const store = win.proposalStorage;
            if (!store) return [];
            const records = typeof store.peekAllProposals === 'function'
                ? store.peekAllProposals()
                : (typeof store.getAllProposals === 'function' ? store.getAllProposals() : []);
            // A published local copy carries its CID, so the index row of the same design is dropped.
            const byId = new Map(records.map(record => [record && record.proposalId, record]));
            return Model.rankLocalProposals(records, query)
                .map(item => Object.assign(item, { cid: win.DesignSync.publishedCid(byId.get(item.proposalId) || item) }));
        } catch (error) {
            console.warn('[map-search] could not search local proposals', error);
            return [];
        }
    }

    function placesGroup(query) {
        const source = state.places;
        const cities = configuredCities();
        const current = currentCityId();
        const fresh = source.query === query ? source.results || [] : [];
        const items = fresh.map(place => {
            const coverageTier = state.coverage ? state.coverage.tierAt(place.lat, place.lon) : null;
            const where = Model.classifyPlaceLocation(place, cities, current, { liveCityId: coverageTier && coverageTier.cityId });
            let sublabel = place.context;
            if (where.kind === 'other-city') {
                sublabel = [t('mapSearch.openIn', 'Open in {{city}}', { city: shortCityLabel(where.city.label) }), place.context].filter(Boolean).join(' · ');
            } else if (where.kind === 'world') {
                sublabel = [place.context, t('mapSearch.outsideCities', 'Outside the app\'s cities'),
                    coverageTier ? t(win.WorldCoverage.statusKey(coverageTier) + '.short', coverageTier.coverage || coverageTier.tier) : ''].filter(Boolean).join(' · ');
            }
            return item({
                key: `place:${place.key}`,
                kind: 'place',
                icon: where.kind === 'here' ? 'fas fa-location-dot' : (where.kind === 'other-city' ? 'fas fa-city' : 'fas fa-earth-europe'),
                label: place.name,
                sublabel,
                run: () => runPlace(place, where)
            });
        });
        const status = statusOf(source, query,
            t('mapSearch.placesLoading', 'Searching places…'),
            t('mapSearch.placesError', 'Could not reach the address search'));
        return {
            id: 'places',
            label: t('mapSearch.groups.places', 'Places'),
            items,
            status: items.length ? null : status,
            footer: t('mapSearch.attribution', '© OpenStreetMap contributors · Photon')
        };
    }

    function commandsGroup(query) {
        const commands = win.UiCommands;
        if (!commands) return { id: 'commands', items: [] };
        const ctx = commands.createBrowserContext(win);
        const tFn = key => (win.i18n && typeof win.i18n.t === 'function' ? win.i18n.t(key) : key);
        const ranked = commands.rankCommands(query, ctx, tFn).filter(entry => entry.available).slice(0, Model.GROUP_LIMITS.commands);
        const items = ranked.map(entry => item({
            key: `command:${entry.entry.id}`,
            kind: 'command',
            rank: entry.rank,
            icon: entry.entry.icon,
            label: commands.actionLabel(entry.label, entry.entry.kind === 'toggle'
                ? doc.getElementById(entry.entry.control)?.checked : null, tFn),
            sublabel: '',
            run: () => runCommand(entry.entry.id)
        }));
        return { id: 'commands', label: t('mapSearch.groups.commands', 'Commands'), items };
    }

    function recentGroup() {
        const items = readRecent().map(text => item({
            key: `recent:${text}`,
            kind: 'recent',
            rank: 0,
            icon: 'fas fa-clock-rotate-left',
            label: text,
            run: () => setQuery(text)
        }));
        return { id: 'recent', label: t('mapSearch.groups.recent', 'Recent searches'), items };
    }

    function buildGroups() {
        const cls = Model.classifyQuery(state.query, parcelQueryOptions());
        let groups;
        if (state.mode === 'cities') {
            groups = [citiesGroup('', true)];
        } else if (cls.empty) {
            groups = Model.orderGroups([recentGroup(), citiesGroup('', true)]);
        } else if (cls.commandsOnly) {
            groups = Model.orderGroups([commandsGroup(cls.text)]);
        } else {
            const all = [];
            if (cls.coordinates) all.push(coordinatesGroup(cls.coordinates));
            if (cls.kinds.includes('city')) all.push(citiesGroup(cls.text, false));
            if (cls.kinds.includes('parcel')) all.push(parcelsGroup(cls.text));
            if (cls.kinds.includes('plan')) all.push(plansGroup(cls.text));
            if (cls.kinds.includes('proposal')) all.push(proposalsGroup(cls.text));
            if (cls.kinds.includes('address')) all.push(placesGroup(cls.text));
            if (cls.kinds.includes('command')) all.push(commandsGroup(cls.text));
            groups = Model.orderGroups(all);
        }
        return groups;
    }

    // ---- fetching (debounced, aborted when superseded) ----
    function scheduleFetches() {
        const cls = Model.classifyQuery(state.query, parcelQueryOptions());
        const wantsCatalog = state.mode === 'search' && cls.kinds.includes('proposal');
        const wantsPlaces = state.mode === 'search' && cls.kinds.includes('address');
        schedule(state.catalog, wantsCatalog ? cls.text : '', CATALOG_DEBOUNCE_MS, fetchCatalog);
        schedule(state.places, wantsPlaces ? cls.text : '', PLACE_DEBOUNCE_MS, fetchPlaces);
    }

    function schedule(source, query, delay, fetcher) {
        const centre = source === state.places ? searchPosition() : null;
        const key = [win.getBackendBase(), win.i18n?.getLanguage(), centre?.lat.toFixed(5), centre?.lng.toFixed(5), query.toLowerCase()].join('|');
        if (source.key === key && source.query === query && ['loading', 'done'].includes(source.status)) return;
        if (source.timer) win.clearTimeout(source.timer);
        source.timer = null;
        if (source.abort) source.abort.abort();
        source.abort = null;
        source.key = key;
        source.query = query;
        source.results = null;
        if (!query) {
            source.query = '';
            source.status = 'idle';
            source.results = null;
            return;
        }
        const cached = source.cache.get(key);
        if (cached !== undefined) { source.results = cached; source.status = 'done'; return; }
        source.status = 'loading';
        // Debounce: wait for typing to pause before asking a remote service.
        source.timer = win.setTimeout(() => {
            source.timer = null;
            const controller = new win.AbortController();
            source.abort = controller;
            source.query = query;
            source.status = 'loading';
            source.results = null;
            render();
            fetcher(query, win.AbortSignal.any([controller.signal, win.AbortSignal.timeout(8000)]))
                .then(items => {
                    if (controller.signal.aborted) return;
                    source.results = items;
                    source.cache.set(key, items);
                    source.status = 'done';
                })
                .catch(error => {
                    if (controller.signal.aborted || (error && error.name === 'AbortError')) return;
                    console.warn(`[map-search] ${fetcher.name} failed for "${query}"`, error);
                    source.status = 'error';
                })
                .finally(() => {
                    if (source.abort === controller) source.abort = null;
                    if (!controller.signal.aborted) {
                        render();
                        runPendingEnter();
                    }
                });
        }, delay);
    }

    async function fetchCatalog(query, signal) {
        const base = String(win.getBackendBase()).replace(/\/+$/, '');
        const url = `${base}/search?q=${encodeURIComponent(query)}&limit=${Math.max(Model.GROUP_LIMITS.plans, Model.GROUP_LIMITS.proposals)}`;
        const response = await win.fetch(url, { signal, headers: { Accept: 'application/json' } });
        if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
        const payload = await response.json();
        if (!Array.isArray(payload?.plans) || !Array.isArray(payload?.designs)) throw new Error('Invalid plan/design search response');
        return payload;
    }

    async function fetchPlaces(query, signal) {
        const params = new win.URLSearchParams({ q: query, limit: '5' });
        const centre = searchPosition();
        if (centre) {
            params.set('lat', centre.lat.toFixed(5));
            params.set('lon', centre.lng.toFixed(5));
        }
        const lang = win.i18n && typeof win.i18n.getLanguage === 'function' ? win.i18n.getLanguage() : '';
        // Photon translates names only into a few languages; others get the local names.
        if (['en', 'de', 'fr'].includes(lang)) params.set('lang', lang);
        const reader = win.BrowserSources.geocoder(win);
        return Model.parsePhoton(await reader.search(Object.fromEntries(params), { fetchImpl: win.fetch.bind(win), signal }));
    }

    // ---- Enter before the remote results arrive ----
    const isPending = source => !!source.timer || source.status === 'loading';
    const searchesPending = () => {
        if (state.mode !== 'search') return false;
        const first = state.selectable[Model.defaultEnterIndex(state.selectable)];
        if (first?.kind === 'plan') return false;
        if (isPending(state.catalog)) return true;
        return first?.kind === 'proposal' ? false : isPending(state.places);
    };
    const enterOptions = () => ({ pending: searchesPending(), defaultIndex: Model.defaultEnterIndex(state.selectable) });

    // A bare Enter pressed while the searches were still running: run the default result now that
    // they have settled, unless the query changed or the list was closed in the meantime.
    function runPendingEnter() {
        if (state.enterPendingFor === null || searchesPending()) return;
        const wanted = state.enterPendingFor;
        state.enterPendingFor = null;
        if (!state.open || wanted !== state.query || state.activeIndex >= 0) return;
        const action = Model.keyAction('Enter', -1, state.selectable.length, enterOptions());
        if (action && action.type === 'run') runItem(state.selectable[action.index]);
    }

    // ---- running results ----
    function setNote(key, note) {
        if (note) state.notes.set(key, note);
        else state.notes.delete(key);
        render();
    }

    function runCity(cityId) {
        const m = manager();
        if (cityId === currentCityId()) {
            const config = m.getCurrentCityConfig();
            const centre = m.getCityCenter(config);
            close({ blur: true });
            if (centre && win.map) panTo(centre[0], centre[1], config.map?.defaultZoom ?? searchPosition().zoom, { mark: false });
            return;
        }
        // Each city keeps its own local store, so switching only costs a reload (no confirmation —
        // the same as the old city select).
        close({ blur: true });
        return m.switchCity(cityId, { requireConfirmation: false, clearRoute: true });
    }

    function runWorldPlace(place) {
        if (openWorldView({ focus: place })) return;
        setNote(`world:${place.placeKey}`, { kind: 'info', text: t(win.WorldCoverage.statusKey(place) + '.text', '') });
    }

    async function runParcel(id) {
        const key = `parcel:${id}`;
        if (typeof win.locateParcelById !== 'function') throw new Error('MapSearch: locateParcelById() is not defined');
        setNote(key, { kind: 'pending', text: t('sidebar.parcels.locateSearching', 'Searching…') });
        const result = await win.locateParcelById(id);
        if (result.ok) {
            state.notes.delete(key);
            log('located parcel', result.parcelId);
            close({ blur: true });
            return;
        }
        setNote(key, { kind: 'error', text: result.message || t('sidebar.parcels.locateNotFound', 'Parcel not found') });
    }

    // Open a published design the way the browse list does: the local copy if this browser holds
    // one, else download (after the same confirmation) and open it. A design of another city opens
    // through its link: /designs/<cid> in the URL and the city-mismatch prompt, which reloads into
    // that city keeping the path (or drops the path when the person stays).
    async function runProposal(raw) {
        if (raw.localOnly) {
            const proposalId = win.getProposalKey(raw) || raw.proposalId;
            if (!proposalId || !win.openProposalFromList(proposalId, { proposal: raw, closeSheets: true })) return;
            clearQuery();
            close({ blur: true });
            return;
        }
        const cid = String(raw.cid);
        const key = `proposal:${cid}`;
        // the design's link, opened in its city; this page keeps its history entry
        const openInItsCity = cityId => {
            const url = new win.URL(win.location.href);
            url.pathname = win.DesignSync.designsPath([cid]);
            return win.promptCityMismatchForProposal(cityId, { url: url.href });
        };
        if (raw.cityId && raw.cityId !== currentCityId()) {
            close({ blur: true });
            await openInItsCity(raw.cityId);
            return;
        }
        let proposal = win.DesignSync.localCopyOf(cid);
        if (!proposal) {
            // The confirm takes over: close the box first, so focus leaves the input (a second
            // Enter would stack a second confirm) and the outcome is not written into a list that
            // the click on the confirm has already closed. Progress and failure go to the status.
            close({ blur: true });
            const confirmed = await win.showProposalDownloadConfirm();
            if (!confirmed) return;
            const status = text => { if (typeof win.updateStatus === 'function') win.updateStatus(text); };
            status(t('mapSearch.proposalDownloading', 'Downloading…'));
            try {
                // Suggestions contain metadata; only the chosen design downloads its full record.
                proposal = await win.DesignSync.importDesign(await win.DesignSync.fetchDesign(cid));
            } catch (error) {
                if (error?.code === 'proposal-in-other-city') {
                    await openInItsCity(error.cityId);
                    return;
                }
                console.error('[map-search] could not download design', cid, error);
                status(t('modal.roadWidth.proposalList.downloadError', 'Failed to download design'));
                return;
            }
        }
        if (!win.openProposalFromList(win.getProposalKey(proposal) || proposal.proposalId, {
            proposal, closeSheets: true, presentation: 'compact'
        })) return;
        state.notes.delete(key);
        clearQuery();
        close({ blur: true });
    }

    // `zoom` defaults to the place's own (a street closer than a town); coordinates keep the current one.
    function runPlace(place, where, zoom = Model.placeZoom(place.type)) {
        if (where.kind === 'other-city') {
            close({ blur: true });
            // ?at= carries the place into the other city (js/map-core.js opens there).
            return manager().switchCity(where.city.id, {
                requireConfirmation: false, clearRoute: true, at: { lat: place.lat, lon: place.lon, zoom }
            });
        }
        // The explore city covers anywhere: a far place just pans, no globe needed.
        const exploring = manager() && typeof manager().isExplore === 'function' && manager().isExplore();
        if (where.kind === 'world' && !exploring && openWorldView({ focus: { lat: place.lat, lon: place.lon, name: place.name, zoom } })) return;
        close({ blur: true, keepMarker: true });
        panTo(place.lat, place.lon, zoom);
    }

    // Coordinates go to that point at the zoom the map is at, into another city or the globe as a
    // geocoded place would.
    function runCoordinates(point) {
        const coverageTier = state.coverage ? state.coverage.tierAt(point.lat, point.lon) : null;
        const where = Model.classifyPlaceLocation(point, configuredCities(), currentCityId(), { liveCityId: coverageTier && coverageTier.cityId });
        return runPlace({ ...point, name: Model.formatCoordinates(point) }, where, win.MapShare.position(win).zoom);
    }

    function coordinatesGroup(point) {
        const label = Model.formatCoordinates(point);
        return { id: 'coordinates', label: t('mapSearch.groups.coordinates', 'Coordinates'), items: [item({
            key: `coordinates:${label}`, kind: 'coordinates', rank: 0, icon: 'fas fa-location-crosshairs', label,
            sublabel: t('mapSearch.coordinatesHint', 'Go here at the current zoom'),
            run: () => runCoordinates(point)
        })] };
    }

    function runCommand(id) {
        close({ blur: true });
        const commands = win.UiCommands;
        commands.runCommand(id, commands.createBrowserContext(win));
    }

    function runItem(entry) {
        if (!entry || entry.disabled || typeof entry.run !== 'function') return;
        const typed = state.mode === 'search' ? state.query.trim() : '';
        if (typed && !['recent', 'hint'].includes(entry.kind)) rememberQuery(typed);
        if (entry.kind !== 'recent') clearMarker();
        Promise.resolve()
            .then(() => entry.run())
            .catch(error => {
                console.error(`[map-search] ${entry.kind} result failed`, entry.key, error);
                setNote(entry.key, { kind: 'error', text: (error && error.message) || String(error) });
                openList();
            });
    }

    // ---- DOM ----
    function el(tag, className, attrs) {
        const node = doc.createElement(tag);
        if (className) node.className = className;
        if (attrs) Object.keys(attrs).forEach(name => node.setAttribute(name, attrs[name]));
        return node;
    }

    function icon(className) {
        return el('i', className, { 'aria-hidden': 'true' });
    }

    function render() {
        if (!state.list) return;
        const activeKey = state.selectable[state.activeIndex]?.key;
        state.groups = state.open ? buildGroups() : [];
        state.selectable = Model.selectableItems(state.groups);
        if (activeKey) state.activeIndex = state.selectable.findIndex(entry => entry.key === activeKey);
        const list = state.list;
        list.textContent = '';
        let optionIndex = 0;
        state.groups.forEach((group, groupIndex) => {
            const section = el('div', `map-search__group map-search__group--${group.id}`, { role: 'group' });
            if (group.label) {
                const headingId = `map-search-group-${groupIndex}`;
                const heading = el('div', 'map-search__group-title', { id: headingId });
                heading.textContent = group.label;
                section.setAttribute('aria-labelledby', headingId);
                section.appendChild(heading);
            }
            group.items.forEach(entry => {
                const selectableIndex = entry.disabled ? -1 : state.selectable.indexOf(entry);
                const option = el('div', `map-search__item map-search__item--${entry.kind}`, {
                    id: `map-search-option-${optionIndex++}`,
                    role: 'option',
                    'aria-selected': selectableIndex >= 0 && selectableIndex === state.activeIndex ? 'true' : 'false'
                });
                if (entry.disabled) option.setAttribute('aria-disabled', 'true');
                if (entry.current) option.classList.add('is-current');
                option.appendChild(icon(`map-search__item-icon ${entry.icon}`));
                const text = el('div', 'map-search__item-text');
                const label = el('div', 'map-search__item-label');
                label.textContent = entry.label;
                text.appendChild(label);
                if (entry.sublabel) {
                    const sub = el('div', 'map-search__item-sub');
                    sub.textContent = entry.sublabel;
                    text.appendChild(sub);
                }
                if (entry.note && entry.note.text) {
                    const note = el('div', `map-search__item-note map-search__item-note--${entry.note.kind}`, { role: entry.note.kind === 'error' ? 'alert' : 'status' });
                    note.textContent = entry.note.text;
                    text.appendChild(note);
                }
                option.appendChild(text);
                if (entry.shortcut) {
                    const kbd = el('kbd', 'map-search__shortcut');
                    kbd.textContent = entry.shortcut;
                    option.appendChild(kbd);
                }
                if (selectableIndex >= 0) {
                    option.addEventListener('mousedown', event => event.preventDefault());
                    option.addEventListener('mousemove', () => {
                        if (state.activeIndex !== selectableIndex) setActive(selectableIndex);
                    });
                    option.addEventListener('click', () => runItem(entry));
                }
                section.appendChild(option);
            });
            if (group.status) {
                const status = el('div', `map-search__status map-search__status--${group.status.kind}`, { role: 'status' });
                status.textContent = group.status.text;
                section.appendChild(status);
            }
            if (group.footer && (group.items.length || group.status)) {
                const footer = el('div', 'map-search__footer');
                footer.textContent = group.footer;
                section.appendChild(footer);
            }
            list.appendChild(section);
        });
        list.hidden = !state.open;
        state.input.setAttribute('aria-expanded', state.open ? 'true' : 'false');
        syncActiveDescendant();
    }

    function syncActiveDescendant() {
        const options = Array.from(state.list.querySelectorAll('[role="option"]:not([aria-disabled="true"])'));
        options.forEach((option, index) => option.setAttribute('aria-selected', index === state.activeIndex ? 'true' : 'false'));
        const active = options[state.activeIndex];
        if (active) {
            state.input.setAttribute('aria-activedescendant', active.id);
            try { active.scrollIntoView({ block: 'nearest' }); } catch (_) { }
        } else {
            state.input.removeAttribute('aria-activedescendant');
        }
    }

    function setActive(index) {
        state.activeIndex = index;
        syncActiveDescendant();
    }

    function openList() {
        // Source choices may have changed since the previous search. Reuse this snapshot across
        // keystrokes and remote responses, then refresh it when the search is reopened.
        if (!state.open) {
            state.cityCatalog = null;
            refreshCityActivity();
        }
        state.open = true;
        state.root.classList.add('is-open');
        ensureCoverage();
        render();
    }

    function expand() {
        state.root.classList.add('is-expanded');
        doc.body.classList.add('map-search-expanded');
    }

    function close(options = {}) {
        state.open = false;
        state.mode = 'search';
        state.activeIndex = -1;
        if (!options.keepMarker && options.clearMarker) clearMarker();
        if (state.root) {
            state.root.classList.remove('is-open');
            if (options.blur) {
                state.root.classList.remove('is-expanded');
                doc.body.classList.remove('map-search-expanded');
                if (doc.activeElement === state.input) state.input.blur();
            }
        }
        render();
    }

    function clearQuery() {
        state.query = '';
        state.input.value = '';
        state.clear.hidden = true;
        state.notes.clear();
        scheduleFetches();
    }

    function setQuery(text) {
        state.input.value = text;
        onInput();
        state.input.focus();
    }

    function onInput() {
        // Pasted coordinates go there at once; typed ones wait for Enter or a click on the result.
        const pasted = state.pastePending;
        state.pastePending = false;
        const next = state.input.value;
        if (next !== state.query) {
            state.query = next;
            state.mode = 'search';
            state.notes.clear();
            clearMarker();
        }
        state.activeIndex = -1;
        state.clear.hidden = !state.query;
        const point = pasted && state.mode === 'search' ? Model.parseCoordinates(state.query) : null;
        if (point) return runItem(coordinatesGroup(point).items[0]);
        scheduleFetches();
        openList();
    }

    function onKeyDown(event) {
        if (event.isComposing) return;
        if (!state.open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            openList();
            event.preventDefault();
            return;
        }
        const action = Model.keyAction(event.key, state.activeIndex, state.selectable.length, enterOptions());
        if (!action) return;
        if (action.type === 'wait') {
            // Enter beat the geocoder: run the first result once the searches settle.
            event.preventDefault();
            state.enterPendingFor = state.query;
        } else if (action.type === 'move') {
            event.preventDefault();
            setActive(action.index);
        } else if (action.type === 'run') {
            event.preventDefault();
            runItem(state.selectable[action.index]);
        } else if (action.type === 'close') {
            event.preventDefault();
            event.stopPropagation();
            if (state.open) close({ clearMarker: true });
            else if (state.query) setQuery('');
            else close({ blur: true, clearMarker: true });
        }
    }

    function isTypingTarget(target) {
        if (!target) return false;
        if (target.isContentEditable) return true;
        const tag = (target.tagName || '').toLowerCase();
        if (tag === 'textarea' || tag === 'select') return true;
        if (tag !== 'input') return false;
        const type = (target.getAttribute('type') || 'text').toLowerCase();
        return !['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'file', 'reset'].includes(type);
    }

    function onDocumentKeyDown(event) {
        if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
        if (isTypingTarget(event.target)) return;
        // Not under a modal, a confirm, the globe or the palette, and not while a surface picks on
        // the map (js/map-pick.js).
        if (win.MapPick?.active()) return;
        if (win.MapShell && typeof win.MapShell.isBlockingDialogOpen === 'function' && win.MapShell.isBlockingDialogOpen()) return;
        event.preventDefault();
        focus();
    }

    // A press anywhere else folds the box back to the chip and magnifier, at every width.
    function onDocumentPointerDown(event) {
        if (!state.root || state.root.contains(event.target)) return;
        if (state.open || state.root.classList.contains('is-expanded')) close({ blur: true });
    }

    function syncChip() {
        if (!state.chip) return;
        const m = manager();
        let label = m ? shortCityLabel(cityLabel(currentCityId(), m.getCityLabel(currentCityId()))) : '';
        let shortLabel = label;
        // Explore: "Explore · <place>" once the world view's coverage names the place (js/ui/world-entry.js).
        // Phones show only the compass and the place (css/map-search.css), so the name stays readable.
        const exploring = !!(m && typeof m.isExplore === 'function' && m.isExplore());
        if (exploring) {
            const place = win.WorldEntry && typeof win.WorldEntry.explorePlaceName === 'function' ? win.WorldEntry.explorePlaceName() : '';
            label = place ? t('world.explore.chip', 'Explore · {{place}}', { place }) : t('city.labels.explore', 'Explore');
            shortLabel = place || label;
        }
        state.chip.classList.toggle('is-explore', exploring);
        // The globe icon says where the chip goes (the world view), as on the World view button.
        state.chipIcon.className = `map-search__planet ${exploring ? 'fas fa-compass' : 'fas fa-earth-europe'}`;
        state.chipLabel.textContent = label;
        state.chipShortLabel.textContent = shortLabel;
        const actionLabel = t('mapShell.commands.worldView', 'World view');
        state.chipAction.textContent = actionLabel;
        const shareState = win.MapShare.compositionStatus(win);
        state.chip.dataset.shareState = shareState;
        const shareHint = shareState === 'local'
            ? t('mapSearch.sharing.local', 'Local changes — use Share to include them in a link.')
            : shareState === 'shared' ? t('mapSearch.sharing.shared', 'This view is ready to share.') : '';
        const title = [t('mapSearch.cityChip', 'Current city: {{city}}. Open the globe to choose another place', { city: label }), shareHint].filter(Boolean).join(' ');
        state.chip.title = title;
        state.chip.setAttribute('aria-label', `${actionLabel}. ${title}`);
    }

    function syncTexts() {
        state.cityCatalog = null;
        if (!state.input) return;
        state.input.placeholder = t('mapSearch.label', 'Search the map');
        state.input.setAttribute('aria-label', state.input.placeholder);
        state.searchButton.setAttribute('aria-label', t('mapSearch.open', 'Search'));
        state.searchButton.title = t('mapSearch.open', 'Search');
        state.clear.setAttribute('aria-label', t('mapSearch.clear', 'Clear'));
        state.clear.title = t('mapSearch.clear', 'Clear');
        state.back.setAttribute('aria-label', t('mapSearch.close', 'Close search'));
        state.back.title = t('mapSearch.close', 'Close search');
        syncChip();
        if (state.open) render();
    }

    function build(slot) {
        const root = el('div', 'map-search', { role: 'search' });
        const back = el('button', 'map-search__back', { type: 'button' });
        back.appendChild(icon('fas fa-arrow-left'));
        const chip = el('button', 'map-search__chip', { type: 'button' });
        const chipIcon = icon('fas fa-earth-europe');
        chip.appendChild(chipIcon);
        const chipLabel = el('span', 'map-search__chip-label');
        const chipShortLabel = el('span', 'map-search__chip-label map-search__chip-label--short', { 'aria-hidden': 'true' });
        const chipAction = el('span', 'map-search__chip-action');
        chip.append(chipLabel, chipShortLabel, chipAction);
        const field = el('div', 'map-search__field');
        const searchButton = el('button', 'map-search__icon-button', { type: 'button' });
        searchButton.appendChild(icon('fas fa-magnifying-glass'));
        const input = el('input', 'map-search__input', {
            id: 'map-search-input',
            type: 'text',
            role: 'combobox',
            autocomplete: 'off',
            spellcheck: 'false',
            'aria-autocomplete': 'list',
            'aria-expanded': 'false',
            'aria-controls': 'map-search-results'
        });
        const clear = el('button', 'map-search__clear', { type: 'button' });
        clear.appendChild(icon('fas fa-xmark'));
        clear.hidden = true;
        field.appendChild(searchButton);
        field.appendChild(input);
        field.appendChild(clear);
        const list = el('div', 'map-search__results', { id: 'map-search-results', role: 'listbox' });
        list.hidden = true;
        root.appendChild(back);
        root.appendChild(chip);
        root.appendChild(field);
        root.appendChild(list);
        slot.prepend(root);
        // Let the result list scroll, without zooming or dragging the map underneath it.
        root.addEventListener('wheel', event => event.stopPropagation(), { passive: true });
        root.addEventListener('pointerdown', event => event.stopPropagation());
        Object.assign(state, { root, input, list, chip, chipIcon, chipLabel, chipShortLabel, chipAction, clear, back, searchButton });

        input.addEventListener('focus', () => { expand(); openList(); });
        input.addEventListener('paste', () => { state.pastePending = true; });
        input.addEventListener('input', onInput);
        input.addEventListener('keydown', onKeyDown);
        searchButton.addEventListener('click', () => focus());
        clear.addEventListener('mousedown', event => event.preventDefault());
        clear.addEventListener('click', () => setQuery(''));
        back.addEventListener('click', () => close({ blur: true, clearMarker: true }));
        chip.addEventListener('click', () => {
            if (openWorldView({})) return;
            showCities();
        });
    }

    // ---- public API ----
    function focus() {
        if (!state.input || state.input.disabled) return;
        expand();
        state.input.focus();
        try { state.input.select(); } catch (_) { }
        openList();
    }

    // The city list, as the chip shows it when there is no world view to open.
    function showCities() {
        if (!state.input) return;
        expand();
        state.mode = 'cities';
        state.activeIndex = -1;
        state.input.focus();
        openList();
    }

    function initialize() {
        if (state.initialized) return;
        if (!Model) throw new Error('MapSearch: js/ui/search-model.js must load first');
        const slot = doc.getElementById('map-search-slot');
        if (!slot) throw new Error('MapSearch: #map-search-slot is missing');
        state.initialized = true;
        build(slot);
        syncTexts();
        doc.addEventListener('keydown', onDocumentKeyDown);
        doc.addEventListener('pointerdown', onDocumentPointerDown, true);
        // Texts follow the translations arriving after boot AND a live language switch (i18n.onChange;
        // translationsLoaded alone fires only once, when the locale files load).
        win.addEventListener('i18n:translationsLoaded', syncTexts);
        if (win.i18n && typeof win.i18n.onChange === 'function') win.i18n.onChange(syncTexts);
        win.addEventListener('cityChanged', syncChip);
        doc.addEventListener('proposalStorageChanged', syncChip);
        win.addEventListener('mapmodechange', () => { close({ blur: true }); syncChip(); });
    }

    win.MapSearch = { initialize, focus, showCities, refreshChip: () => syncChip(), close: () => close({ blur: true, clearMarker: true }) };
})(typeof window !== 'undefined' ? window : null);
