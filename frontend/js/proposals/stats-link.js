// Links that open Plan stats or Compare plans: `planStats=<plan CID>`, and `comparePlans=<item>,…`
// with each item a plan by its CID or a design as `design-<CID>`. Copy link in each dialog puts one
// into the page's address; a page opened with one opens that dialog once the app has booted and,
// when the address also opens a plan (?plan=, ?draft=, /plans/<cid>), once that plan is shown.
// An item is read where this page has it (a plan it shows, a stored plan or design), else from the
// server, so a plan only a draft link carries is linkable while the link keeps its ?draft=.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root && root.document) root.StatsLink = api;
})(typeof window !== 'undefined' ? window : globalThis, function (global) {
    'use strict';
    const CID = /^baf(?:krei[a-z2-7]{52}|ybei[a-z2-7]{52})$/;
    const DESIGN = 'design-';
    const PARAMS = Object.freeze({ planStats: 'planStats', compare: 'comparePlans' });

    // An item's name in a link ({ kind: 'plan' | 'design', cid }), or null for one without a CID.
    function tokenOf(item) {
        if (!item || !CID.test(item.cid || '')) return null;
        return item.kind === 'design' ? `${DESIGN}${item.cid}` : item.kind === 'plan' ? item.cid : null;
    }
    function itemOf(token) {
        const value = String(token || '').trim();
        if (CID.test(value)) return { kind: 'plan', cid: value };
        if (value.startsWith(DESIGN) && CID.test(value.slice(DESIGN.length))) return { kind: 'design', cid: value.slice(DESIGN.length) };
        return null;
    }

    // What an address asks to open: { planStats: cid } or { compare: [items] }, or null.
    function parse(search) {
        const params = new URLSearchParams(search || '');
        const single = itemOf(params.get(PARAMS.planStats));
        if (single?.kind === 'plan') return { planStats: single.cid };
        const raw = params.get(PARAMS.compare);
        const items = raw ? raw.split(',').map(itemOf) : [];
        return items.length && items.every(Boolean) ? { compare: items } : null;
    }

    // The address `href` opening that request (one of the two params, the other dropped), or null
    // when an item has no name another page could read.
    function linkFor(href, request) {
        const url = new URL(href);
        Object.values(PARAMS).forEach(param => url.searchParams.delete(param));
        if (request?.planStats) {
            if (!CID.test(request.planStats)) return null;
            url.searchParams.set(PARAMS.planStats, request.planStats);
        } else {
            const tokens = (request?.compare || []).map(tokenOf);
            if (!tokens.length || tokens.some(token => !token)) return null;
            url.searchParams.set(PARAMS.compare, tokens.join(','));
        }
        return url.toString().replace(/([?&](?:at|camera|comparePlans)=)([^&#]*)/g, (match, key, value) => key + value.replace(/%2C/gi, ','));
    }

    // Whether the address opens a plan, which the dialog then waits to see shown.
    function opensPlan(href) {
        const url = new URL(href);
        return /^\/plans\/./.test(url.pathname) || url.searchParams.has('plan') || url.searchParams.has('draft');
    }

    const pure = { PARAMS, tokenOf, itemOf, parse, linkFor, opensPlan };
    if (!global || !global.document) return Object.freeze(pure);

    const arrivalHref = global.location.href;
    const request = parse(new URL(arrivalHref).search);
    // Plans shown on this page (the click stack's plan section): CID → its read, as Plan stats uses it.
    const shown = new Map();
    let firstShown = null;
    const shownOnce = new Promise(resolve => { firstShown = resolve; });

    // The click stack's plan section is ready: its read, and whether the page's own link carries it.
    function planShown(cid, readPlan, instance) {
        if (!CID.test(cid || '')) return;
        shown.set(cid, { readPlan, instance });
        firstShown();
    }

    // Whether another page could open this item from a link: published, or a plan this page shows
    // from its own ?draft= link, which the copied address keeps.
    function linkable(item) {
        if (!item || !CID.test(item.cid || '')) return false;
        if (item.published) return true;
        return item.kind === 'plan' && shown.has(item.cid) && new URL(global.location.href).searchParams.has('draft');
    }

    async function readPlan(cid) {
        if (shown.has(cid)) return shown.get(cid).readPlan();
        const stored = global.NamedPlans.list().find(row => row.cid === cid);
        if (stored) return stored;
        try {
            return { ...await global.NamedPlans.fetchPlan(cid), published: true };
        } catch (error) {
            throw new Error(global.i18n.t('planningViews.compare.linkMissingPlan'), { cause: error });
        }
    }
    async function readDesign(cid) {
        // Stored here already, or read and stored as the map's Compare reads a linked design.
        const sync = global.DesignSync;
        const local = sync.localCopyOf(cid);
        if (local) return local;
        try {
            return await sync.importDesign(await sync.fetchDesign(cid));
        } catch (error) {
            throw new Error(global.i18n.t('planningViews.compare.linkMissingDesign'), { cause: error });
        }
    }
    const designPlan = record => global.PlanAnalysisControls.designPlan(global, record);

    async function open() {
        if (!request) return;
        await global.whenAppBooted();
        if (opensPlan(arrivalHref)) await shownOnce;
        const log = (...parts) => console.log(`[${new Date().toISOString()}] [StatsLink]`, ...parts);
        try {
            if (request.planStats) {
                const cid = request.planStats;
                const instance = shown.get(cid)?.instance || null;
                log(`opening Plan stats of ${cid}`);
                const plan = instance || await readPlan(cid);
                await global.showPlanStatsModal(plan, { readPlan: () => readPlan(cid) });
                return;
            }
            log(`opening Compare plans of ${request.compare.length} item(s)`);
            const plans = await Promise.all(request.compare.map(async item => (item.kind === 'plan'
                ? readPlan(item.cid) : designPlan(await readDesign(item.cid)))));
            const designs = request.compare.every(item => item.kind === 'design');
            // A design read by its CID is published; a plan is when it was read from the server.
            const links = request.compare.map((item, index) => ({ ...item, published: item.kind === 'design' || plans[index]?.published === true }));
            await global.comparePlanStats(plans, { ...(designs ? { subject: 'designs' } : {}), links });
        } catch (error) {
            console.warn(`[${new Date().toISOString()}] [StatsLink] could not open the linked ${request.planStats ? 'Plan stats' : 'comparison'}`, error);
            global.showStyledAlert?.(error.message);
        }
    }

    // Copies the link opening `request`; false when an item cannot be named in a link.
    async function copy(requestToCopy) {
        const href = linkFor(global.location.href, requestToCopy);
        if (!href) return false;
        if (!(await global.copyTextWithFeedback(href))) global.updateStatus?.(global.i18n.t('planningViews.compare.copyLinkFailed'));
        return true;
    }

    if (global.document.readyState !== 'loading') void open();
    else global.document.addEventListener('DOMContentLoaded', () => { void open(); }, { once: true });

    return Object.freeze({ ...pure, planShown, linkable, copy });
});
