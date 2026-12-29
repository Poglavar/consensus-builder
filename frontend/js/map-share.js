// A public share names published designs and their view; it does not convey consent.
// Share links and the live address use the same geographic camera representation.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.MapShare = api;
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';
    const fields = ['targetLat', 'targetLng', 'headingDeg', 'pitchRad', 'range'];
    function readCamera(value) {
        try {
            if (typeof value !== 'string' || value.split(',').some(part => !part.trim())) return null;
            const parts = value.split(',').map(Number);
            if (parts.length !== fields.length || !parts.every(Number.isFinite)) return null;
            const [lat, lng, , pitch, range] = parts;
            if (Math.abs(lat) > 85.0511 || Math.abs(lng) > 180 || pitch < -Math.PI / 2 || pitch > 0 || range < 1) return null;
            return Object.fromEntries(fields.map((key, index) => [key, parts[index]]));
        } catch (_) { return null; }
    }
    // Where the view is: the 2D map's centre, or in 3D the point the camera looks at, with the zoom.
    // The address (capture) and the Layers sheet's coordinates (ui/view-coordinates.js) read this.
    function position(win) {
        const center = win.map.getCenter();
        const mode = win.__mapModeState?.desired || '2d';
        const camera = mode === '2d' ? null : win.getThree3DGeoView?.();
        // In 3D the zoom is the one the camera stands for (load-view.js), which the 2D map takes on leaving 3D.
        const zoom = (camera ? win.LoadView?.current?.()?.zoom : null) ?? win.map.getZoom();
        return { mode, camera, lat: camera?.targetLat ?? center.lat, lng: camera?.targetLng ?? center.lng, zoom };
    }
    // Whether the 3D view shows facades, and in which style (three-mode.js): ?facades=<style>, or off.
    function readFacades(search) {
        const value = new URLSearchParams(search || '').get('facades');
        return value ? { enabled: value !== 'off', style: value === 'off' ? undefined : value } : null;
    }
    function withFacades(href, { enabled, style }) {
        const url = new URL(href);
        url.searchParams.set('facades', enabled ? style : 'off');
        return url.toString();
    }
    function capture(win) {
        const { mode, camera, lat, lng, zoom } = position(win);
        const settings = win.PlanningScene?.settings(win.PlanningViews?.getState());
        const source = new URLSearchParams(win.location?.search || '');
        if (settings) for (const key of ['planningSource', 'planningScenario']) {
            if (source.has(key)) settings[key] = source.get(key);
        }
        // X-ray is shown on the 2D map and in the model view.
        if (settings && (mode === 'model' || mode === '2d')) for (const key of ['xray', 'access']) {
            if (source.has(key)) settings[key] = source.get(key);
        }
        return { mode, at: [lat, lng, Math.round(zoom * 100) / 100].join(','),
            camera,
            rotate: mode !== '2d' && source.get('rotate') === '1',
            language: win.i18n?.getLanguage?.(),
            ...(source.has('backend') ? { backend: source.get('backend') } : {}),
            ...(source.has('facades') ? { facades: source.get('facades') } : {}),
            ...(settings ? { settings } : {}),
            city: win.CityConfigManager?.getCurrentCityId?.() };
    }
    function link(base, context) {
        const url = new URL(base);
        url.searchParams.delete('draft');
        if (context.city) url.searchParams.set('city', context.city);
        if (context.language) url.searchParams.set('lang', context.language);
        if (context.backend) url.searchParams.set('backend', context.backend);
        if (context.facades) url.searchParams.set('facades', context.facades);
        for (const [key, value] of Object.entries(context.settings || {})) url.searchParams.set(key, value);
        return address(url, context);
    }
    // Updating the address must retain private preview references and the current content route.
    function address(base, context) {
        const url = new URL(base);
        for (const key of ['3d', 'photo', 'model', 'mode3d', 'real', 'rl', 'rw', 'camera', 'rotate']) url.searchParams.delete(key);
        url.searchParams.set('at', context.at);
        if (context.mode === 'model') url.searchParams.set('3d', '');
        if (context.mode === 'photo') url.searchParams.set('photo', '');
        if (context.camera) url.searchParams.set('camera', fields.map(key => context.camera[key]).join(','));
        if (context.mode !== '2d') url.searchParams.set('rotate', context.rotate === true ? '1' : '0');
        return url.toString();
    }
    function createAddressSync(win) {
        let timer = null;
        function write() {
            if (!win.map?.getCenter || win.__mapModeState?.pending) return;
            if (win.BrowserWorkspace && win.BrowserWorkspace.status !== 'ready') return;
            // The first-visit globe covers a map still parked on the default city. Writing that
            // spot into the address would turn a reload into a location link and skip the globe.
            if (win.WorldEntry?.ownsBoot?.()) return;
            // Likewise a design, plan or preview link until its route has arrived (map-core.js).
            if (win.skipParcelFetchUntilProposalLoaded) return;
            const next = address(win.location.href, capture(win));
            if (next !== win.location.href) win.history.replaceState(win.history.state, '', next);
        }
        function schedule() {
            // Sample the latest pose at most four times a second, including the final settled pose.
            if (timer !== null) return;
            timer = win.setTimeout(() => { timer = null; write(); }, 250);
        }
        return { write, schedule };
    }
    // The applied designs by published CID (null: only in this browser), or null while they load.
    function appliedCids(win) {
        if (!win.proposalStorage || !win.DesignSync || !win.isApplied) return null;
        if (win.BrowserWorkspace?.status === 'loading') return null;
        return win.proposalStorage.getAllProposals().filter(win.isApplied).map(record => {
            try { return win.DesignSync.publishedCid(record) || null; } catch (_) { return null; }
        });
    }
    // The designs the address's record path (/designs, /plans, /agreements) applies: [] for no such
    // path, null while its plan is still being read.
    function referencedCids(win) {
        const path = new URL(win.location.href).pathname.replace(/\/$/, '');
        let referenced = win.DesignSync.parseDesignsPath(path);
        if (path.startsWith('/plans/')) {
            const plan = win.NamedPlans?.current;
            if (!plan || path !== `/plans/${plan.cid}`) return null;
            referenced = plan.content.designCids;
        } else if (path.startsWith('/agreements/')) {
            const agreement = win.AgreementSync?.localCopyOf(path.slice('/agreements/'.length));
            if (!agreement) return null;
            referenced = agreement.plan.content.designCids;
        }
        return referenced || [];
    }
    // Whether the plan the address names is still on the map whole, whatever else is there too. Not
    // yet known counts as yes: a plan link is never given up because it is still opening.
    function planOnMap(win) {
        const applied = appliedCids(win), referenced = referencedCids(win);
        return !applied || !referenced || referenced.every(cid => applied.includes(cid));
    }
    // Publication alone is insufficient: the address must name the exact applied revisions too.
    function compositionStatus(win) {
        const current = appliedCids(win);
        if (!current) return 'pending';
        if (current.some(cid => !cid)) return 'local';
        const referenced = referencedCids(win);
        if (!referenced) return 'pending';
        const signature = cids => JSON.stringify([...new Set(cids)].sort());
        return signature(current) === signature(referenced) ? 'shared' : 'local';
    }
    // A link that reproduces the view as it stands: the place, camera, display settings and selection
    // of the address, with the designs on the map. A plan or vote link stays while its whole plan is
    // what is published here; any other set of published designs is named one by one. `unpublished`
    // counts the applied designs no link can carry until they are shared.
    function viewLink(win) {
        const known = appliedCids(win), applied = known || [], referenced = known && referencedCids(win);
        const published = [...new Set(applied.filter(Boolean))];
        const url = new URL(win.location.href);
        const same = !referenced || (referenced.length === published.length && referenced.every(cid => published.includes(cid)));
        if (!same) {
            url.pathname = published.length ? `/designs/${published.join(',')}` : '/';
            // A design link opens its own designs; a selection beside it would be opened a second time.
            if (published.length) url.searchParams.delete('design');
        }
        const context = capture(win);
        // In 3D an address without a facade choice means none is shown: say so, or the reader's own applies.
        if (context.mode !== '2d' && !context.facades) context.facades = 'off';
        return { href: link(url.href, context), unpublished: applied.length - applied.filter(Boolean).length };
    }
    function arrivalOptions(search) {
        const params = new URLSearchParams(search);
        return { restoreView: readCamera(params.get('camera')), rotate: params.get('rotate') === '1' };
    }
    return Object.freeze({ readCamera, position, capture, link, address, createAddressSync, compositionStatus,
        planOnMap, viewLink, readFacades, withFacades, arrivalOptions });
});
