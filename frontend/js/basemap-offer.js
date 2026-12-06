// Offers "OpenStreetMap, no buildings" when the 2D map shows a city's own buildings (Zagreb's GIS
// survey, Bogotá's cadastre, a source the person added) over a map that draws OpenStreetMap's own, so
// the two sets do not sit on each other. Never switches on its own: the person says Switch or Not now
// (remembered per city). A map the offer switched goes back when those buildings are no longer shown;
// a map the person chose is never changed. `decide` is pure; the rest is the banner and its triggers.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.BasemapOffer = api;
})(typeof window !== 'undefined' ? window : null, function (root) {
    'use strict';

    const NO_BUILDINGS = 'openfreemap';
    // Building sources drawn from OpenStreetMap's own outlines, which line up with the map's buildings.
    const OSM_DERIVED = Object.freeze(['osm', 'overture-tiles']);
    // The cities where Not now was said (a JSON list), and the map the offer replaced.
    const DECLINED_KEY = 'cb_basemap_offer_declined';
    const SWITCHED_KEY = 'cb_basemap_switched_from';
    const BANNER_ID = 'basemap-offer';

    /**
     * What to do about the map: 'offer', 'revert' (go back to `switchedFrom`) or null.
     * builtShown: the built buildings are shown; twoD: the 2D map is in view; primarySource: the first
     * building source in use there; drawsBuildings: the current map draws buildings of its own;
     * declined: Not now was said in this city; switchedFrom: the map the offer replaced, if it did.
     */
    function decide({ builtShown, twoD, primarySource, basemapKey, drawsBuildings, declined, switchedFrom }) {
        const ownBuildings = !!builtShown && typeof primarySource === 'string' && !OSM_DERIVED.includes(primarySource);
        if (switchedFrom && basemapKey === NO_BUILDINGS && !ownBuildings) return 'revert';
        if (ownBuildings && twoD && drawsBuildings && !declined) return 'offer';
        return null;
    }

    if (!root || !root.document) return Object.freeze({ decide, NO_BUILDINGS, OSM_DERIVED });

    const read = key => { try { return root.localStorage.getItem(key); } catch (_) { return null; } };
    const write = (key, value) => {
        try { if (value === null) root.localStorage.removeItem(key); else root.localStorage.setItem(key, value); } catch (_) { /* not kept */ }
    };
    const declinedCities = () => { try { const list = JSON.parse(read(DECLINED_KEY) || '[]'); return Array.isArray(list) ? list : []; } catch (_) { return []; } };
    const t = (key, fallback, params = {}) => {
        const full = 'basemap.' + key, value = root.i18n?.t?.(full, params);
        return (value && value !== full ? value : fallback).replace(/\{\{(\w+)\}\}/g, (_, name) => params[name] ?? '');
    };
    const cityId = () => root.CityConfigManager?.getCurrentCityId?.() || '';
    // The 2D map, as basemap.js announces it (it exists before window.map is set).
    let mapRef = null;
    const currentMap = () => mapRef || root.map || null;

    // The first building source in use at the map's centre, with its name.
    function primarySourceEntry() {
        const map = currentMap(), manager = root.CityConfigManager;
        if (!map || typeof map.getCenter !== 'function' || typeof manager?.getBuildingSources !== 'function') return null;
        const centre = map.getCenter();
        const list = manager.getBuildingSources(centre.lat, centre.lng) || [];
        return list.find(entry => entry.use) || null;
    }

    function hideBanner() { root.document.getElementById(BANNER_ID)?.remove(); }

    function showBanner(sourceName) {
        const doc = root.document;
        let banner = doc.getElementById(BANNER_ID);
        if (!banner) {
            banner = doc.createElement('aside');
            banner.id = BANNER_ID;
            banner.className = 'cb-banner';
            banner.setAttribute('role', 'status');
            const title = doc.createElement('h3'); title.className = 'cb-banner__title';
            const icon = doc.createElement('i'); icon.className = 'fas fa-map'; icon.setAttribute('aria-hidden', 'true');
            const label = doc.createElement('span'); label.dataset.part = 'title';
            title.append(icon, label);
            const text = doc.createElement('p');
            const button = (part, action) => {
                const node = doc.createElement('button'); node.type = 'button'; node.className = 'btn';
                node.dataset.part = part; node.addEventListener('click', action); return node;
            };
            banner.append(title, text, button('switch', accept), button('not-now', decline));
            if (!root.__BannerStack?.mount?.(banner)) doc.body.append(banner);
        }
        // Worded on every showing: the translations may arrive after the banner first appears.
        const notNow = root.i18n?.t?.('groundFallback.options.later');
        banner.querySelector('[data-part="title"]').textContent = t('offerTitle', 'Map without buildings');
        banner.querySelector('[data-part="switch"]').textContent = t('offerSwitch', 'Switch map');
        banner.querySelector('[data-part="not-now"]').textContent = notNow && notNow !== 'groundFallback.options.later' ? notNow : 'Not now';
        banner.querySelector('p').textContent = t('offerMessage',
            'The Buildings layer is on and draws buildings from {{source}}. The map underneath already has OpenStreetMap’s buildings drawn on it, so you see both. Switch to a map without OpenStreetMap’s buildings?',
            { source: sourceName });
    }

    function accept() {
        const manager = root.BasemapManager;
        hideBanner();
        if (!manager || !currentMap()) return;
        write(SWITCHED_KEY, manager.getCurrentBasemapKey() || 'openstreetmap');
        manager.applyBasemap(currentMap(), NO_BUILDINGS);
    }

    function decline() {
        write(DECLINED_KEY, JSON.stringify([...new Set([...declinedCities(), cityId()])]));
        hideBanner();
    }

    function evaluate() {
        const manager = root.BasemapManager, map = currentMap();
        if (!manager || !map) return;
        const entry = primarySourceEntry();
        const basemapKey = manager.getCurrentBasemapKey();
        const switchedFrom = read(SWITCHED_KEY);
        const action = decide({
            builtShown: !!root.PlanningViews?.isBuiltVisible?.(),
            twoD: typeof root.isTwoDimensionalViewportActive === 'function' ? root.isTwoDimensionalViewportActive() : true,
            primarySource: entry?.id || null, basemapKey, drawsBuildings: manager.drawsBuildings(basemapKey),
            declined: declinedCities().includes(cityId()), switchedFrom });
        if (action === 'offer') showBanner(entry.name || entry.id);
        else hideBanner();
        if (action === 'revert') {
            write(SWITCHED_KEY, null);
            manager.applyBasemap(map, switchedFrom);
        }
    }

    // Evaluated once per burst of events, after the one that changed things has been handled.
    let queued = false;
    function schedule() {
        if (queued) return;
        queued = true;
        root.queueMicrotask(() => { queued = false; evaluate(); });
    }

    // The person's own choice of map: the offer no longer owns it, and choosing a map that draws
    // buildings while the offer stands answers it as Not now.
    root.document.addEventListener('change', event => {
        if (event.target?.id !== 'tile-source-select') return;
        write(SWITCHED_KEY, null);
        if (root.document.getElementById(BANNER_ID) && root.BasemapManager?.drawsBuildings(event.target.value)) decline();
        schedule();
    });
    // The building source in use can change as the map moves.
    let watchedMap = null;
    function watchMap() {
        const map = currentMap();
        if (!map || watchedMap === map || typeof map.on !== 'function') return;
        watchedMap = map;
        watchedMap.on('moveend', schedule);
    }
    root.addEventListener('basemapchange', event => {
        if (event.detail?.map) mapRef = event.detail.map;
        watchMap();
        schedule();
    });
    for (const name of ['planningviewchange', 'cityChanged', 'sourceListChanged', 'mapmodechange', 'i18n:translationsLoaded']) {
        root.addEventListener(name, () => { watchMap(); schedule(); });
    }
    if (root.document.readyState === 'complete') { watchMap(); schedule(); }
    else root.addEventListener('load', () => { watchMap(); schedule(); });

    return Object.freeze({ decide, evaluate, NO_BUILDINGS, OSM_DERIVED });
});
