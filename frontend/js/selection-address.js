// The address names what the click stack has selected (?parcel=, ?design=, ?plan= or ?agreement=,
// one at a time), so a reload or a copied address reopens it where the view (?at=, ?camera=) left
// it. It is written in place on every selection and dropped when nothing is selected. Reopening a
// selection never applies anything: share links (/designs/<cid>, /plans/<cid>, /agreements/<cid>)
// keep their own meaning. See docs/location-first.md.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root && root.document) root.SelectionAddress = api;
})(typeof window !== 'undefined' ? window : globalThis, function (global) {
    'use strict';
    const PARAMS = Object.freeze({ parcels: 'parcel', designs: 'design', plans: 'plan', agreements: 'agreement' });
    // Stable link names for the parcel pages. The promotion keys can differ by view.
    const PARCEL_TAB = 'parcelTab';
    const parcelPages = {
        actions: ['actions'],
        measurements: ['parcel-measurements-tab', 'measurements'],
        designs: ['parcel-proposals-tab', 'relation-designs'],
        ownership: ['parcel-ownership-tab'],
        tools: ['parcel-tools-tab']
    };
    const pagesForParcelTab = tab => Object.hasOwn(parcelPages, tab) ? parcelPages[tab] : [];
    const parcelTabForPage = key => Object.keys(parcelPages).find(tab => parcelPages[tab].includes(key)) || null;
    const parcelTabFromSearch = search => {
        const tab = new URLSearchParams(search).get(PARCEL_TAB);
        if (tab === 'info') return 'measurements';
        return pagesForParcelTab(tab).length ? tab : null;
    };

    // A published design is named by its CID (publishedCid: DesignSync.publishedCid), so the address
    // also opens on another device; an unpublished one by its local key. A plan by its CID. A
    // proposed agreement by its CID (restore finds this device's copy of it first); a draft by its
    // local id.
    function idOf(kind, instance, publishedCid = () => null) {
        if (!instance) return null;
        const record = instance.proposal;
        const id = kind === 'designs' ? (record ? publishedCid(record) || instance.id : instance.serverId || instance.cid || instance.id)
            : kind === 'plans' ? instance.cid || instance.id
            : kind === 'agreements' ? instance.cid || instance.localId || instance.id
            : instance.id;
        return id == null || id === '' ? null : String(id);
    }

    // The stack's selection as { kind, id }, or null. The expanded section is the one selected; a
    // formed piece or the ground names the parcel of its spot. A building or a permitted volume is
    // the planning inspector's own (?planningSelection=, planning/views.js): none of these.
    function selectionOf(stack, selectedInstance, publishedCid) {
        if (!stack) return null;
        const kind = stack.expanded || stack.selectedKind;
        if (kind === 'built' || kind === 'permitted' || kind === 'permittedArea') return null;
        const linkable = Object.hasOwn(PARAMS, kind) ? kind : 'parcels';
        const id = idOf(linkable, selectedInstance(stack, linkable), publishedCid);
        return id ? { kind: linkable, id } : null;
    }

    function read(search) {
        const params = new URLSearchParams(search || '');
        for (const [kind, param] of Object.entries(PARAMS)) {
            const id = params.get(param);
            if (id && id.trim()) return { kind, id: id.trim() };
        }
        return null;
    }

    // A link that opened a record (/designs/<cid>, /parcel/<id>) has done its work once the stack
    // shows a selection: kept, a reload would import and apply its designs again, so the address
    // becomes the selection.
    const RECORD_PATH = /^\/(designs|plans|agreements|parcel)\/./;
    // Plan and vote links are the exception: /plans/<cid> and /agreements/<cid> draw the plan (a
    // reload finds its designs already applied and uses them as they stand), where ?plan= and
    // ?agreement= only open the panel. So the link stays while the plan is on the map (`planOnMap`,
    // map-share.js), and the address goes on reproducing it; another selection is named beside it.
    // Once a design of the plan is taken off, another selection takes the address as above.
    const KEPT_PATH = /^\/(plans|agreements)\/([^/]+)\/?$/;
    // commas are valid in a query: keep the view readable (WorldEntryModel.addressWithView)
    const readable = url => url.toString().replace(/([?&]at=)([^&#]*)/, (match, key, value) => key + value.replace(/%2C/gi, ','));

    // The address with exactly this selection (null: none), or null when it already says so.
    function withSelection(href, selection, { planOnMap = false } = {}) {
        const url = new URL(href);
        const wanted = selection ? String(selection.id) : null;
        const current = read(url.search);
        const keptLink = url.pathname.match(KEPT_PATH);
        if (keptLink && (!selection || (selection.kind === keptLink[1] && wanted === decodeURIComponent(keptLink[2])))) {
            if (!current && !url.searchParams.has(PARCEL_TAB)) return null;
            Object.values(PARAMS).forEach(param => url.searchParams.delete(param));
            url.searchParams.delete(PARCEL_TAB);
            return readable(url);
        }
        const givesWay = RECORD_PATH.test(url.pathname) && !(keptLink && planOnMap);
        const keepTab = selection?.kind === 'parcels' && current?.kind === 'parcels' && current.id === wanted
            && parcelTabFromSearch(url.search);
        if (!givesWay && (current ? current.kind === selection?.kind && current.id === wanted
            && Object.values(PARAMS).filter(param => url.searchParams.has(param)).length === 1 : !selection)
            && (keepTab || !url.searchParams.has(PARCEL_TAB))) return null;
        if (givesWay) url.pathname = '/';
        Object.values(PARAMS).forEach(param => url.searchParams.delete(param));
        if (!keepTab) url.searchParams.delete(PARCEL_TAB);
        if (selection) url.searchParams.set(PARAMS[selection.kind], wanted);
        return readable(url);
    }

    // The address once the selected record was published under a new id (a draft's local key → its
    // CID), or null when it names something else.
    function renamed(href, kind, from, to) {
        const current = read(new URL(href).search);
        if (!current || current.kind !== kind || current.id !== String(from) || !to || String(to) === current.id) return null;
        return withSelection(href, { kind, id: String(to) }, { planOnMap: true });
    }

    const LINKABLE = Object.freeze(new Set(['parcels', 'formed', 'built', 'permitted', 'permittedArea', 'designs', 'plans', 'agreements']));

    // Builds a direct shareable link for a single click-stack object that opens it centered with its
    // panel expanded. Parcels, designs, plans and agreements omit ?at= so arrival frames them;
    // built and permitted items carry their centroid in ?at= and the layer flag that loads them.
    function objectLink(href, { kind, instance, city = null, publishedCid = () => null, center = null, zoom = null, planning = null, parcelTab = null } = {}) {
        if (!LINKABLE.has(kind) || !instance) return null;
        const source = new URL(href);
        const url = new URL('/', source.origin);
        const resolvedCity = city || source.searchParams.get('city');
        if (resolvedCity) url.searchParams.set('city', resolvedCity);
        for (const keep of ['lang', 'backend']) {
            const value = source.searchParams.get(keep);
            if (value) url.searchParams.set(keep, value);
        }
        if (kind === 'parcels' || kind === 'formed') {
            const id = idOf('parcels', instance);
            if (!id) return null;
            url.searchParams.set('parcel', id);
            if (pagesForParcelTab(parcelTab).length) url.searchParams.set(PARCEL_TAB, parcelTab);
        } else if (kind === 'designs' || kind === 'plans' || kind === 'agreements') {
            const id = idOf(kind, instance, publishedCid);
            if (!id) return null;
            url.searchParams.set(PARAMS[kind], id);
        } else if (kind === 'built') {
            const rawId = instance.id == null ? '' : String(instance.id);
            if (!rawId || !resolvedCity) return null;
            const selectionId = rawId.startsWith('built:') ? rawId : `built:${resolvedCity}:${rawId}`;
            url.searchParams.set('planningSelection', selectionId);
            url.searchParams.set('existing', planning?.existing && planning.existing !== 'off' ? planning.existing : 'solid');
            if (Array.isArray(center) && center.length >= 2 && Number.isFinite(center[0]) && Number.isFinite(center[1])) {
                url.searchParams.set('at', `${center[1].toFixed(6)},${center[0].toFixed(6)},${zoom || 19}`);
            }
        } else if (kind === 'permitted' || kind === 'permittedArea') {
            const rawId = instance.id == null ? '' : String(instance.id);
            if (!rawId) return null;
            url.searchParams.set('planningSelection', rawId);
            if (planning?.source) url.searchParams.set('planningSource', planning.source);
            if (planning?.scenario) url.searchParams.set('planningScenario', planning.scenario);
            if (kind === 'permittedArea') {
                url.searchParams.set('zoningAreas', planning?.zoningAreas && planning.zoningAreas !== 'off' ? planning.zoningAreas : 'ghost');
            } else {
                url.searchParams.set('permitted', planning?.permitted && planning.permitted !== 'off' ? planning.permitted : 'solid');
            }
            if (Array.isArray(center) && center.length >= 2 && Number.isFinite(center[0]) && Number.isFinite(center[1])) {
                url.searchParams.set('at', `${center[1].toFixed(6)},${center[0].toFixed(6)},${zoom || (kind === 'permittedArea' ? 16 : 18)}`);
            }
        }
        return url.toString().replace(/([?&]at=)([^&#]*)/, (match, key, value) => key + value.replace(/%2C/gi, ','));
    }

    const pure = { PARAMS, PARCEL_TAB, LINKABLE, idOf, selectionOf, read, withSelection, renamed, objectLink,
        pagesForParcelTab, parcelTabFromSearch, parcelTabForPage };
    if (!global || !global.document) return Object.freeze(pure);

    function write(selection) {
        try {
            const next = withSelection(global.location.href, selection, { planOnMap: global.MapShare?.planOnMap(global) });
            if (next) global.history.replaceState(global.history.state, '', next);
        } catch (error) {
            console.warn(`[${new Date().toISOString()}] [SelectionAddress] could not keep the selection in the address`, error);
        }
    }

    function writeParcelTab(id, key) {
        const url = new URL(global.location.href);
        const selection = read(url.search);
        if (selection?.kind !== 'parcels' || selection.id !== String(id)) return;
        const tab = parcelTabForPage(key);
        if (url.searchParams.get(PARCEL_TAB) === tab) return;
        if (tab) url.searchParams.set(PARCEL_TAB, tab);
        else url.searchParams.delete(PARCEL_TAB);
        const next = url.toString().replace(/([?&]at=)([^&#]*)/, (match, name, value) => name + value.replace(/%2C/gi, ','));
        global.history.replaceState(global.history.state, '', next);
    }

    function rename(kind, from, to) {
        try {
            const next = renamed(global.location.href, kind, from, to);
            if (next) global.history.replaceState(global.history.state, '', next);
        } catch (error) {
            console.warn(`[${new Date().toISOString()}] [SelectionAddress] could not rename ${kind} ${from} in the address`, error);
        }
    }

    // Whether this page load's address carried a view (?at=, which the model and photo views write
    // beside ?camera=): reopening its selection then keeps the camera there; without one the
    // selection is framed, as a link to it is. Read from the boot entry: the map writes ?at= into
    // the address on its first move, before this script runs.
    const keepsView = () => global.CityConfigManager?.getBootEntry?.()?.source === 'at';

    // A reload reopens a plan or an agreement (a parcel: parcels/route.js; a design:
    // world/proposal-entry.js). It reads the address the page was opened with: restore runs once the
    // app has booted, and by then write() may have put the reader's own pick into the live address,
    // which must not be reopened over what they are doing.
    const openedWith = global.location.search;
    // A selection named beside a plan or vote link waits for that link: its route applies the plan's
    // designs first and then opens the selection (openBesidePlan) instead of the plan's own panel.
    const besidePlan = KEPT_PATH.test(global.location.pathname || '') ? read(openedWith) : null;
    let waiting = besidePlan;
    // Whether it opened one, which it does once: the route then leaves its own panel closed.
    async function openBesidePlan() {
        const selection = waiting;
        waiting = null;
        if (!selection) return false;
        try {
            if (selection.kind === 'parcels') await global.handleParcelRouteFromUrl(selection.id, parcelTabFromSearch(openedWith));
            else if (selection.kind === 'designs') await global.WorldProposalEntry.openSelected(selection.id);
            else await reopen(selection);
            return true;
        } catch (error) {
            console.warn(`[${new Date().toISOString()}] [SelectionAddress] could not reopen ${selection.kind} ${selection.id} beside its plan`, error);
            return false;
        }
    }
    async function restore() {
        const selection = read(openedWith);
        if (besidePlan || !selection || (selection.kind !== 'plans' && selection.kind !== 'agreements')) return;
        await global.whenAppBooted();
        await reopen(selection);
    }
    async function reopen(selection) {
        try {
            if (keepsView()) global.ClickStack.keepNextView();
            if (selection.kind === 'plans') {
                const stored = global.NamedPlans.list({ storedOnly: true }).find(plan => plan.cid === selection.id);
                const draft = !!stored && stored.published !== true && Array.isArray(stored.designs);
                const plan = await global.PlanWorkspace.resolve(stored || { ...await global.NamedPlans.fetchPlan(selection.id), published: true });
                await global.ClickStack.showPlan(plan, { designs: global.PlanComposition.localRecords(plan, { apiBase: global.DesignSync.apiBase() }), draft });
            } else {
                const local = global.AgreementStore.get(selection.id);
                const resolved = local ? { agreement: local, readOnly: false, designs: [] } : await global.AgreementSync.resolveDetails(selection.id);
                await global.ClickStack.showAgreement(resolved.agreement, { readOnly: resolved.readOnly, designs: resolved.designs });
            }
        } catch (error) {
            console.warn(`[${new Date().toISOString()}] [SelectionAddress] could not reopen ${selection.kind} ${selection.id}`, error);
            write(null);
        } finally {
            global.ClickStack.keepNextView(false);
        }
    }
    // From DOMContentLoaded (map-core.js's whenAppBooted is defined by then), not window `load`,
    // which also waits for every basemap tile.
    if (global.document.readyState !== 'loading') restore();
    else global.document.addEventListener('DOMContentLoaded', restore, { once: true });

    function centerOf(kind, instance) {
        const features = global.ClickStackHits?.featuresFor?.(kind, instance) || [];
        const target = features.find(feature => feature?.geometry) || (instance?.feature?.geometry ? instance.feature : null);
        if (!target || !global.turf) return null;
        try {
            const point = (global.turf.centroid || global.turf.pointOnFeature)(target);
            return point?.geometry?.coordinates || null;
        } catch (error) {
            console.warn(`[${new Date().toISOString()}] [SelectionAddress] could not find centre for ${kind}`, error);
            return null;
        }
    }

    async function copyObjectLink(kind, instance, button = null) {
        const city = global.CityConfigManager?.getCurrentCityId?.() || null;
        const planningState = global.PlanningViews?.getState?.() || {};
        const params = new URLSearchParams(global.location.search);
        const source = global.document.querySelector('#planning-views .planning-source-select')?.value || params.get('planningSource') || null;
        const scenario = global.document.querySelector('#planning-views .planning-scenario-select')?.value || params.get('planningScenario') || null;
        const page = button?.closest('.click-stack__section')
            ?.querySelector('.click-stack__content-tabs [aria-selected="true"]')?.dataset.page;
        const href = objectLink(global.location.href, {
            kind, instance, city,
            parcelTab: parcelTabForPage(page),
            publishedCid: record => global.DesignSync?.publishedCid?.(record) || null,
            center: centerOf(kind, instance),
            planning: { ...planningState, source, scenario }
        });
        if (!href) return false;
        let copied = false;
        if (global.navigator?.clipboard?.writeText) {
            try { await global.navigator.clipboard.writeText(href); copied = true; } catch (_) { /* Fallback below. */ }
        }
        if (!copied && typeof global.copyTextWithFeedback === 'function') copied = await global.copyTextWithFeedback(href);
        if (!copied) return false;
        const copiedKey = 'sidebar.areaMonitor.copied';
        const translated = global.i18n?.t?.(copiedKey);
        const label = translated && translated !== copiedKey ? translated : 'Copied!';
        global.showEphemeralMessage?.(label, 1500);
        if (button) {
            button.dataset.copied = 'true';
            button.dataset.copiedLabel = label;
            const icon = button.querySelector('i');
            if (icon) icon.className = 'fas fa-check';
            clearTimeout(button._copyTimer);
            button._copyTimer = setTimeout(() => {
                delete button.dataset.copied;
                delete button.dataset.copiedLabel;
                if (icon) icon.className = 'fas fa-link';
            }, 1500);
        }
        return true;
    }

    return Object.freeze({ ...pure, write, writeParcelTab, rename, restore, keepsView, copyObjectLink, openBesidePlan, besidePlan,
        selectionOf: (stack, selectedInstance) => selectionOf(stack, selectedInstance, record => global.DesignSync?.publishedCid?.(record) || null) });
});
