// Publishes and opens named plan snapshots. All ground changes still go through the shared-design route.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.NamedPlans = api.browser(root);
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';
    function parsePath(path) { return /^\/plans\/([^/]+)\/?$/.exec(path)?.[1] || null; }
    function restoreUrl(href, view, mapShare) {
        const source = new URL(href);
        const saved = new URL(mapShare.link(source.origin + source.pathname, view));
        // Explicit URL view settings win (the map updates its address as the visitor moves).
        const hasMode = ['3d', 'photo', 'model', 'mode3d', 'real', 'rl', 'rw'].some(key => source.searchParams.has(key));
        for (const [key, value] of saved.searchParams) {
            if ((key === '3d' || key === 'photo') && hasMode) continue;
            if (!source.searchParams.has(key)) source.searchParams.set(key, value);
        }
        // A sparse plan view starts with Solid even on a device that last used Transparent.
        if (!source.searchParams.has('proposed')) source.searchParams.set('proposed', 'solid');
        return source.href;
    }
    function browser(win) {
        const arrivalHref = win.location.href;
        const routeCid = parsePath(win.location.pathname);
        let current = null;
        // A compact-link arrival can be observed by both the route bootstrap and the
        // proposal router. Share the one verified read (and cache its result for this page).
        const planReads = new Map();
        const t = (key, fallback, params) => win.getProposalI18nHelper()(key, fallback, params);
        const observe = (operation, options, action) => {
            const observation = { ...options, context: { surface: 'named-plan' } };
            return win.AppDiagnostics
                ? win.AppDiagnostics.run(operation, observation, () => action(observation)) : action(observation);
        };
        const backend = () => (win.getBackendBase?.() || win.resolveBackendBaseUrl()).replace(/\/$/, '');
        const verify = (row, cid) => {
            const error = win.PlanRecord.validate(row?.content);
            if (error || row?.cid !== cid || win.Cid.cidOfObject(row.content) !== cid) throw new Error(error || 'The saved plan does not match its link.');
            return row;
        };
        // Local named snapshots exist independently of agreements, including unpublished layouts.
        function remember(read, memberIds = []) {
            // Where this page read it from (readFrom, its gateway, the other source's failure) is not kept.
            const { readFrom: _readFrom, gateway: _gateway, readErrors: _readErrors, ...plan } = read;
            verify(plan, plan.cid);
            const stored = win.PersistentStorage.getItem?.(`plan:${plan.cid}`);
            const previous = stored ? JSON.parse(stored) : {};
            const row = { ...previous, ...plan, cid: plan.cid, content: plan.content,
                memberIds: [...(memberIds.length ? memberIds : plan.memberIds || previous.memberIds || [])] };
            win.PersistentStorage.setItem(`plan:${row.cid}`, JSON.stringify(row));
            return row;
        }
        function list({ storedOnly = false } = {}) {
            const rows = new Map();
            win.PersistentStorage.forEach((raw, key) => {
                if (!String(key).startsWith('plan:')) return;
                try { const row = JSON.parse(raw); verify(row, row.cid); rows.set(row.cid, row); }
                catch (error) { win.console.warn('[NamedPlans] Invalid local plan', key, error.message); }
            });
            for (const agreement of storedOnly ? [] : win.AgreementStore?.list?.() || []) {
                if (agreement.plan && !rows.has(agreement.plan.cid)) rows.set(agreement.plan.cid, { ...agreement.plan, memberIds: agreement.designs.map(row => row.proposalId) });
            }
            if (current && !storedOnly) rows.set(current.cid, { ...rows.get(current.cid), ...current });
            return [...rows.values()].sort((a, b) => a.content.title.localeCompare(b.content.title));
        }
        async function request(method, path, body) {
            const response = await win.fetch(backend() + path, { method,
                ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
                signal: AbortSignal.timeout(method === 'POST' ? 120000 : 30000) });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
            return data;
        }
        // The plan `cid` names, from where the person chose to read (chain/read-source.js): the index,
        // IPFS (chain/chain-reader.js) or both. Every answer must hash to `cid`; it is marked readFrom.
        // `indexOnly` asks the index alone, as saving does to read back what it published there.
        async function fetchPlan(cid, { indexOnly = false } = {}) {
            if (!win.Cid.isCid(cid)) throw new Error('Invalid plan link.');
            const base = backend(), source = indexOnly ? 'server' : win.ReadSource.get(), key = `${source}:${base}/${cid}`;
            const arrival = win.compactPlanArrival;
            if (arrival?.record.cid === cid && arrival.base === base && arrival.source === source) return arrival.record;
            if (!planReads.has(key)) {
                const indexed = () => request('GET', `/plans/${cid}`);
                const read = indexOnly ? indexed().then(row => ({ ...row, readFrom: 'server' }))
                    : win.ReadSource.read({ server: indexed, chain: () => win.ChainReader.fetchPlan(cid) });
                planReads.set(key, read.then(row => verify(row, cid)).catch(error => {
                    planReads.delete(key);
                    throw error;
                }));
            }
            return planReads.get(key);
        }
        function link(cid) {
            const url = new URL(`/plans/${cid}`, win.resolveFrontendBaseUrl());
            const apiOverride = new URLSearchParams(win.location.search).get('backend');
            if (apiOverride) url.searchParams.set('backend', apiOverride);
            return url.href;
        }
        // A plan link opens its panel as See plan does, once its designs are on the map: on the Map
        // only, and never over a selection the inspector already shows.
        async function showArrivedPlan(record) {
            const stack = win.ClickStack;
            if (!stack || stack.isOpen() || win.document.body.classList.contains('three-mode-active')) return;
            try {
                const plan = await win.PlanWorkspace.resolve({ ...record, published: true });
                if (stack.isOpen()) return;
                await stack.showPlan(plan, { designs: win.PlanComposition.localRecords(plan, { apiBase: win.DesignSync.apiBase() }), draft: false, frame: false });
            } catch (error) {
                win.console.warn(`[${new Date().toISOString()}] [NamedPlans] the panel of plan ${record.cid} could not open`, error);
            }
        }
        // Only a direct map link selects the new representation. An agreement
        // and every explicit fetchPlan(cid) still read the exact revision.
        async function arrivalRecord() {
            const original = await fetchPlan(routeCid);
            if (!original.convertedCid) return original;
            const converted = await fetchPlan(original.convertedCid, { indexOnly: true });
            return { ...converted, originalCid: routeCid };
        }
        const arrive = () => routeCid ? arrivalRecord().then(record => ({ record })).catch(error => ({ error })) : null;
        return {
            link,
            fetchPlan,
            async resolveEntry() {
                const record = await arrivalRecord();
                win.history.replaceState(win.history.state, '', restoreUrl(arrivalHref, record.content.view, win.MapShare));
                return { record, base: backend(), source: win.ReadSource.get() };
            },
            remember,
            // An /agreements link arrives at its plan's saved view as a /plans link does: one reload when
            // the view adds anything the arrival address does not state (agreement-sync.js). True while
            // redirecting. Only while the page still stands at that arrival address (`path`): an
            // agreement opened from inside the app (Bets, a read-only panel's Apply) must not reload
            // the address the page arrived at, which would drop what the visitor asked for.
            restoreArrival(view, path) {
                if (new URL(arrivalHref).pathname !== path || win.location.pathname !== path) return false;
                const restored = restoreUrl(arrivalHref, view, win.MapShare);
                if (restored === new URL(arrivalHref).href) return false;
                win.location.replace(restored);
                return true;
            },
            list,
            remove(cid) {
                win.PersistentStorage.removeItem(`plan:${cid}`);
                win.PersistentStorage.removeItem(`ugt-imported-plan:${cid}`);
                if (current?.cid === cid) current = null;
                win.dispatchEvent(new win.CustomEvent('planschange'));
            },
            get current() { return current; },
            async save(content) {
                return observe('save', { entity: 'plan', code: 'plan-save-failed' }, async observation => {
                const error = win.PlanRecord.validate(content);
                if (error) throw new Error(error);
                // Use stable content identity for diagnostics, but only after validation and
                // hashing succeed inside the observed action. Object identity changes on clones.
                const cid = win.Cid.cidOfObject(content);
                observation.planKey = cid;
                verify(await request('POST', '/plans', { content }), cid);
                // Read back the durable record from our server, where it was saved, before presenting
                // its link as saved.
                current = await fetchPlan(cid, { indexOnly: true });
                remember(current);
                return { ...current, link: link(cid) };
                });
            },
            async open() {
                const result = await arrive();
                if (!result) return;
                if (result.error) {
                    const diagnostic = win.AppDiagnostics?.report(result.error, { code: 'plan-open-failed', context: { surface: 'named-plan' } });
                    win.showStyledAlert(diagnostic?.message || 'The named plan could not be opened. Check the link and retry.', { title: t('proposals.share.named.openFailed', 'The named plan could not be opened') });
                    return;
                }
                current = result.record;
                remember(current);
                win.document.title = `${current.content.title} · Consensus Builder`;
                // A selection named beside the link opens before a requested 3D view, which carries it along.
                const selected = !!win.SelectionAddress?.besidePlan;
                const loaded = await win.handleSharedDesignRoute(current.content.designCids, { frame: false, openDetails: false, ...(selected ? { enter3D: false } : {}) });
                // A scheduled plan opens its time control; ?when= opens it at that month, ?buildout= simulates it.
                win.BuildoutClock?.arrive(current);
                if (!loaded.blocked && !loaded.failed.length) {
                    const lineage = current.originalCid ? ' (' + current.originalCid.slice(-8) + ' → ' + current.cid.slice(-8) + ')' : '';
                    win.showEphemeralMessage(t('proposals.share.named.opened', 'Opened “{{title}}”.', { title: current.content.title }) + lineage, 6000, 'success');
                }
                if (!selected || loaded.blocked) return showArrivedPlan(current);
                await win.SelectionAddress.openBesidePlan();
                win.enterRequested3DFromUrl?.();
            }
        };
    }
    return { parsePath, restoreUrl, browser };
});
