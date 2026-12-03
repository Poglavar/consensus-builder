// One browser library for designs, immutable plans, and agreements.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.ListsPanel = api.browser(root);
})(typeof window === 'undefined' ? null : window, function () {
    'use strict';
    // A row's stage of saving one object: a draft is autosaved in this browser only, a published one
    // is saved on the server too, and an agreement put on chain is saved there as well.
    function stageOf(row) {
        return row.onChain ? 'onchain' : row.published ? 'published' : 'draft';
    }
    // One list per kind: the server's published rows and this browser's, one row per object. A
    // browser's copy of a published object (its cache) joins that object's row under the copy's own
    // key; drafts, and published copies the server page did not return, stay as they are.
    function mergeRows(local, remote) {
        const byCid = new Map(local.filter(row => row.cid).map(row => [row.cid, row]));
        const joined = new Set();
        const rows = remote.map(row => {
            const mine = byCid.get(row.key);
            if (!mine) return row;
            joined.add(mine);
            return { ...row, key: mine.key, local: row.local || mine.local, onChain: row.onChain || mine.onChain,
                publishedAt: row.publishedAt ?? mine.publishedAt, createdAt: row.createdAt ?? mine.createdAt };
        });
        return [...rows, ...local.filter(row => !joined.has(row))];
    }
    function timestampOf(row) {
        const published = Date.parse(row.publishedAt);
        return Number.isFinite(published) ? published : Date.parse(row.mintedAt ?? row.createdAt);
    }
    // A record's author text as the author filter compares it, here and in the index (GET /designs and
    // GET /agreements ?author=): trimmed, ignoring case.
    const authorKey = value => (typeof value === 'string' ? value.trim().toLocaleLowerCase() : '');
    // onMap keeps only the rows applied to this browser's map (row.applied, Designs only); author only
    // the rows whose author text equals it (Designs and Agreements: a plan has no author).
    function filterRows(rows, { search = '', publication = 'all', sort = 'newest', onMap = false, author = '' } = {}) {
        const query = search.trim().toLocaleLowerCase();
        const by = authorKey(author);
        const newest = row => { const at = timestampOf(row); return Number.isFinite(at) ? at : -Infinity; };
        return rows.filter(row => (!query || `${row.title} ${row.author || ''} ${row.cid || ''} ${row.key || ''}`.toLocaleLowerCase().includes(query))
            && (!by || authorKey(row.author) === by)
            && (publication === 'all' || stageOf(row) === publication)
            && (!onMap || row.applied === true))
            .sort((a, b) => (sort === 'newest' ? newest(b) - newest(a) : 0) || a.title.localeCompare(b.title));
    }
    // One page of the public index. Explore has no city: its designs are those whose site meets the
    // visible area (area = getProposalCountAreaContext()), as the index matches a bbox.
    function indexQuery(kind, { city, area = null, offset = 0, author = '' }) {
        const params = new URLSearchParams({ limit: '50' });
        if (kind === 'designs' && area?.explore && area.bbox) params.set('bbox', area.bbox.join(','));
        else params.set('city', city);
        if (offset || kind !== 'designs') params.set('offset', String(offset));
        if (kind !== 'plans' && author.trim()) params.set('author', author.trim());
        return params;
    }
    // The address of a list: ?lists=<designs|plans|agreements>, with &author=<text> while the Designs or
    // Agreements list is filtered by author (beside the ?city= the list is of). Opening it opens that list.
    const LIST_TABS = ['designs', 'plans', 'agreements'];
    function linkFromSearch(search) {
        let params;
        try { params = new URLSearchParams(search || ''); } catch (_) { return null; }
        const tab = params.get('lists');
        if (!LIST_TABS.includes(tab)) return null;
        const author = (params.get('author') || '').trim().slice(0, 255);
        return { tab, author: tab === 'plans' ? '' : author };
    }
    // `href` with the list's address written while an author filter is on, and without it otherwise. The
    // other parameters keep their spelling (?at= keeps its readable commas: world-entry-model.js).
    function hrefWithList(href, { tab, author = '', open = true } = {}) {
        const url = new URL(href);
        const by = typeof author === 'string' ? author.trim() : '';
        const kept = url.search.replace(/^\?/, '').split('&')
            .filter(part => part && !['lists', 'author'].includes(part.split('=')[0]));
        if (open && by && tab !== 'plans' && LIST_TABS.includes(tab)) kept.push(`lists=${encodeURIComponent(tab)}`, `author=${encodeURIComponent(by)}`);
        url.search = kept.length ? `?${kept.join('&')}` : '';
        return url.toString();
    }
    // The chain's plans and designs (ChainReader.catalog) that belong in this list, as the index
    // scopes its own: a plan by the city of its view (one with none everywhere, as stored plans are),
    // a design by its city, or in Explore by its site meeting the visible area (bbox).
    function chainRowsHere(rows, kind, { city, area = null, normalize = code => code }) {
        if (kind === 'plans') return rows.filter(row => !row.content.view?.city || normalize(row.content.view.city) === city);
        if (area?.explore && area.bbox) {
            const [west, south, east, north] = area.bbox;
            return rows.filter(row => {
                const box = boundsOf(row.content.site);
                return !!box && box[0] <= east && box[2] >= west && box[1] <= north && box[3] >= south;
            });
        }
        return rows.filter(row => !!row.content.city && normalize(row.content.city) === city);
    }
    // [west, south, east, north] of a GeoJSON geometry's positions, or null when it has none.
    function boundsOf(geometry) {
        const box = [Infinity, Infinity, -Infinity, -Infinity];
        const visit = value => {
            if (!Array.isArray(value)) return;
            if (typeof value[0] === 'number' && typeof value[1] === 'number') {
                box[0] = Math.min(box[0], value[0]); box[1] = Math.min(box[1], value[1]);
                box[2] = Math.max(box[2], value[0]); box[3] = Math.max(box[3], value[1]);
            } else value.forEach(visit);
        };
        visit(geometry?.type === 'GeometryCollection' ? geometry.geometries?.map(part => part.coordinates) : geometry?.coordinates);
        return Number.isFinite(box[0]) ? box : null;
    }
    // A row's trash: Delete draft for an unpublished object, which lives only in this browser;
    // Remove from this device for this browser's copy of a published one, which stays available
    // through its link. A design on the map comes off it (deleteProposal unapplies it first).
    // → { label, confirm } as i18n keys.
    function removal(row, kind) {
        if (!row.published) return { label: 'lists.remove', confirm: kind === 'designs' ? 'lists.removeDesignConfirm' : 'lists.removeConfirm' };
        return { label: 'lists.removeLocal',
            confirm: { designs: 'lists.removeLocalConfirm', plans: 'lists.removeLocalPlanConfirm', agreements: 'agreement.panel.removeLocalConfirm' }[kind] };
    }
    function browser(win) {
        const doc = win.document;
        const analysis = win.PlanAnalysisControls || require('./ui/plan-analysis-controls.js');
        // Where the rows are read from is the app-wide choice (chain/read-source.js), not a list filter.
        // author: the author text the Designs and Agreements lists keep (authorKey), '' for all.
        const state = { tab: 'designs', search: '', publication: 'all', sort: 'newest', onMap: false, author: '',
            // selecting: the tab whose rows show checkboxes; purpose: what they are for ('compare', or
            // 'plan': the designs of a plan, ticked here with all of them shown on the map); planBase:
            // the plan whose revision they make, if any.
            filtersOpen: false, selecting: null, purpose: null, planBase: null, selected: new Map(), active: null, previewing: null, remote: new Map(),
            // hovering: the card whose object is outlined under the pointer; records: each clicked card's designs,
            // read once; known: those already read, the only ones a hover shows
            hovering: null, records: new Map(), known: new Map(), openCritics: new Set() };
        let ready = false;
        const pageSize = 50;
        let shownLimit = pageSize, previewSequence = 0, loadingPreview = null, searchTimer;
        const localLists = new Map();
        const cardCaches = new WeakMap();
        const t = (key, params) => win.i18n.t(key, params || {});
        const node = (tag, cls, text) => {
            const el = doc.createElement(tag); if (cls) el.className = cls;
            if (text !== undefined) el.textContent = text; return el;
        };
        const icon = name => {
            const el = node('i', name.startsWith('cb-icon-') ? `fas ${name}` : `fas fa-${name}`); el.setAttribute('aria-hidden', 'true'); return el;
        };
        function button(label, action, cls = '', iconName = null) {
            const el = node('button', `btn btn-sm ${cls}`, label); el.type = 'button';
            if (iconName) el.prepend(icon(iconName));
            el.addEventListener('click', () => {
                if (win.BusyControl.isBusy(el)) return;
                win.BusyControl.track(el, action).catch(error => win.showStyledAlert(error.message));
            });
            return el;
        }
        const city = () => win.normalizeCityCodeForApi(win.resolveCurrentCityCode());
        const area = () => state.tab === 'designs' ? win.getProposalCountAreaContext() : null;
        // Our server lists every kind. The chain lists the agreement program's accounts, the plans
        // their agreements name and the designs of those plans (chain/chain-reader.js catalog):
        // designs and plans have no accounts of their own.
        const reads = which => win.ReadSource.reads(which);
        const areaKey = () => {
            const view = area();
            return [win.ReadSource.get(), reads('server') ? win.DesignSync.apiBase() : '', reads('chain') ? win.ChainReader.cluster() : '',
                view?.explore ? view.key : city(), state.tab].join(':');
        };
        // The author filter is the index's (GET /designs and /agreements ?author=); plans have none.
        const authorFilter = () => (state.tab === 'plans' ? '' : state.author.trim());
        const cacheKey = () => state.tab === 'designs' ? JSON.stringify([areaKey(), state.search.trim(), state.sort, authorFilter()])
            : authorFilter() ? JSON.stringify([areaKey(), authorFilter()]) : areaKey();
        // The address names the list while its author filter is on, so a copied address reopens it.
        function writeAddress(open = true) {
            if (!win.location?.href || !win.history?.replaceState) return;
            const next = hrefWithList(win.location.href, { tab: state.tab, author: state.author, open });
            if (next !== win.location.href) win.history.replaceState(win.history.state, '', next);
        }
        const host = () => doc.getElementById({ designs: 'proposal-list-host', plans: 'plan-list-host', agreements: 'agreement-list-host' }[state.tab]);
        const opened = () => win.MapShell?.isOpen('proposals-sheet');
        // Applied to this browser's map, as its "Applied" badge says (proposals/display-state.js).
        const appliedHere = record => !!record && win.__proposalDisplayState.of(record).applied;
        const labelOnMap = (el, count) => el.replaceChildren(icon('check'), t('lists.onMap', { count }));
        const labelUnapplyAll = (el, count) => { el.replaceChildren(icon('box-archive'), t('lists.unapplyAll', { count })); el.hidden = count === 0; };
        // Every design applied here comes off the map in one change, after one question. They stay
        // in the list, and the notice names what came off and offers Undo
        // (proposals/layer-render.js unapplyDesignsFromMap).
        async function unapplyApplied() {
            const ids = localRows('designs').filter(row => appliedHere(row.local)).map(row => String(row.local.proposalId));
            if (!ids.length) return;
            if (!await win.CbDialog.confirm(t('lists.unapplyAllConfirm', { count: ids.length }), {
                okText: t('panel.proposal.actions.remove'), cancelText: t('common.cancel') })) return;
            const cameOff = await win.unapplyDesignsFromMap(ids);
            // Nothing is left on the map: a pressed "On the map" would only show an empty list.
            if (cameOff && state.onMap) {
                state.onMap = false;
                doc.querySelector('[data-lists-on-map]')?.setAttribute('aria-pressed', 'false');
            }
            renderRows();
        }
        function localRows(kind, index = kind === 'designs' && win.DesignSync.localDesignIndex()) {
            if (kind === 'designs') return index.records.map(record => {
                const cid = index.published.get(record);
                return { key: record.proposalId, title: record.title || t('planDialog.untitledDesign'), author: record.author,
                    createdAt: record.createdAt, publishedAt: cid ? record.published?.publishedAt : null,
                    published: !!cid, cid, record, local: record };
            });
            const key = JSON.stringify([kind, city(), win.i18n.getLocale?.()]);
            if (localLists.has(key)) return localLists.get(key);
            if (kind === 'plans') {
                const plans = win.NamedPlans.list({ storedOnly: true })
                .filter(record => !record.content.view.city || win.normalizeCityCodeForApi(record.content.view.city) === city())
                .map(record => ({ key: record.cid, title: record.content.title, publishedAt: record.publishedAt, createdAt: record.createdAt, published: record.published === true || !Array.isArray(record.designs), cid: record.cid, record, local: record }));
                localLists.set(key, plans);
                return plans;
            }
            const agreements = [...win.AgreementStore.list().map(record => ({ key: record.id, title: record.title || t('agreement.panel.untitled'),
                author: record.author, createdAt: record.createdAt, publishedAt: record.published?.publishedAt,
                published: !!record.published, cid: record.published?.cid || null,
                onChain: !!record.onchain, record, local: record }))];
            localLists.set(key, agreements);
            return agreements;
        }
        function remoteRows(rows, kind, local, index) {
            const copies = kind === 'designs' ? index.byCid : new Map(local.map(row => [row.cid, row.local]));
            // A row listed from the chain carries no content until it is opened: this browser's copy
            // names it, else its CID does.
            const untitled = record => record.readFrom === 'chain'
                ? copies.get(record.cid)?.title || t('lists.chainAgreement', { cid: win.AgreementSync.shortCid(record.cid) })
                : t(kind === 'designs' ? 'planDialog.untitledDesign' : 'agreement.panel.untitled');
            return rows.map(record => ({ key: record.cid, cid: record.cid || null, title: record.title || record.content?.title || untitled(record),
                // The index's createdAt marks publication. A chain-only agreement's marks minting.
                author: record.author ?? record.content?.author,
                publishedAt: record.publishedAt ?? (kind === 'agreements' && record.readFrom === 'chain' ? null : record.createdAt),
                mintedAt: kind === 'agreements' && record.readFrom === 'chain' ? record.createdAt : null,
                createdAt: record.content?.createdAt ?? record.content?.authoredAt, published: true, onChain: !!record.onchain, record,
                local: copies.get(record.cid) }));
        }
        function load({ more = false, force = false } = {}) {
            const key = cacheKey(), kind = state.tab, previous = state.remote.get(key);
            if (previous?.pending) return previous.pending;
            if (previous && !more && !force) return Promise.resolve();
            const location = { city: city(), area: area(), search: state.search.trim(), sort: state.sort, author: authorFilter() };
            const base = win.DesignSync.apiBase(), scope = areaKey();
            // One feed per source read (chain/read-source.js): each row is marked with the source that listed it.
            const feeds = [
                ...(!reads('server') ? [] : [[kind, kind]])
                    .map(([path, field]) => [path, field, 'server']),
                ...(reads('chain') ? [['chain', kind, 'chain']] : [])
            ];
            const page = more && previous ? previous : { scope, union: new Map(),
                feeds: feeds.map(([path, field, readFrom]) => ({ path, field, readFrom, rows: [], next: 0 })) };
            state.remote.set(key, page);
            if (state.remote.size > 48) state.remote.delete(state.remote.keys().next().value);
            const redraw = () => { if (opened() && cacheKey() === key && state.remote.get(key) === page) renderRows(); };
            page.loading = true;
            page.pending = Promise.all(page.feeds.filter(feed => feed.next !== null).map(async feed => {
                feed.error = null; feed.skipped = null;
                try {
                    const offset = feed.next;
                    let result;
                    if (feed.readFrom === 'chain') {
                        // Every account in one read: the chain has no pages. Agreement rows carry no
                        // content; plans and designs are read from IPFS one at a time, their progress
                        // shown, and what could not be read is named (feed.skipped).
                        const onProgress = progress => { page.progress = progress; redraw(); };
                        try {
                            if (kind === 'agreements') result = { agreements: await win.ChainReader.listAgreements(), hasMore: false };
                            else {
                                const found = await win.ChainReader.catalog({ designs: kind === 'designs', force, onProgress });
                                feed.skipped = found.skipped;
                                result = { [kind]: chainRowsHere(found[kind], kind, { ...location, normalize: win.normalizeCityCodeForApi }), hasMore: false };
                            }
                        } catch (error) { throw new Error(t('lists.chainFailed', { reason: error.message || String(error) })); }
                    } else if (kind === 'designs') result = await win.DesignSync.listPage({ ...location, offset, force });
                    else {
                        const response = await win.fetch(`${base}/${feed.path}?${indexQuery(kind, { ...location, offset })}`, { cache: 'no-store', signal: AbortSignal.timeout(30000) });
                        result = await response.json();
                        if (!response.ok || !Array.isArray(result[feed.field])) throw new Error(result.error || `HTTP ${response.status}`);
                    }
                    feed.rows.push(...result[feed.field].map(record => ({ ...record, readFrom: feed.readFrom })));
                    feed.next = result.hasMore && Number.isInteger(result.nextOffset) && result.nextOffset > offset ? result.nextOffset : null;
                } catch (error) {
                    // Under both sources, a failed feed names its source: the other's rows are still listed.
                    feed.error = feed.readFrom === 'server' && reads('chain')
                        ? t('readSource.unavailable', { source: win.ReadSource.label('server'), reason: error.message }) : error.message;
                }
                redraw();
            })).finally(() => { page.loading = false; page.pending = null; page.progress = null; redraw(); });
            redraw();
            return page.pending;
        }
        function queryChanged() {
            clearTimeout(searchTimer);
            shownLimit = pageSize;
            renderRows();
            const key = cacheKey();
            searchTimer = setTimeout(async () => {
                if (!opened() || key !== cacheKey()) return;
                await load();
                // These smaller indexes offer paging without a text query. Finish a search or
                // title sort across all their pages, stopping if the reader leaves the query.
                while (opened() && key === cacheKey() && state.tab !== 'designs' && (state.search.trim() || state.sort === 'title')
                    && state.remote.get(key)?.feeds.some(feed => feed.next !== null && !feed.error)) await load({ more: true });
            }, 120);
        }
        async function designOf(row) {
            return row.local || win.importServerProposal(row.key);
        }
        // The design a row stands for, fetched when it is only published but never stored.
        async function designRecord(row) {
            return row.local || { ...win.DesignSync.localDesignFromRow(await win.DesignSync.fetchDesign(row.key), { apiBase: win.DesignSync.apiBase() }), proposalId: row.key };
        }
        // A design as Compare designs measures it: its one-member plan, placed at its site.
        const designPlan = record => analysis.designPlan(win, record);
        async function planOf(row) {
            const plan = row.record.content ? row.record : await win.NamedPlans.fetchPlan(row.key);
            return row.published ? { ...plan, published: true } : plan;
        }
        // An agreement's plan: its stored copy's, or the published one's fetched by CID. Null when a
        // stored agreement has no plan yet.
        async function agreementPlanOf(row) {
            if (row.local) return row.local.plan;
            // A row listed from the chain has only its CID: the agreement is read for its plan.
            return row.record.content ? win.NamedPlans.fetchPlan(row.record.content.planCid) : (await win.AgreementSync.fetchAgreement(row.key)).plan;
        }
        // An agreement as Compare agreements reads it: its terms (a published one not held here is
        // fetched, not stored), its plan measured under the agreement's title, and its side on the
        // map's Compare (a stored agreement only).
        async function agreementCompared(row) {
            const agreement = row.local || (await win.AgreementSync.resolveDetails(row.key)).agreement;
            if (!agreement.plan) throw new Error(t('lists.agreementNoPlan', { title: row.title }));
            return { agreement, plan: agreement.plan, title: row.title, side: row.local ? `agreement:${row.local.id}` : null };
        }
        // The designs a row stands for, as records that need not be stored: the design itself, or
        // the members of a plan (an agreement shows its plan's).
        async function designRecords(row, kind) {
            const apiBase = win.DesignSync.apiBase();
            if (kind === 'designs') return [await designRecord(row)];
            const plan = kind === 'plans' ? await planOf(row) : await agreementPlanOf(row);
            if (!plan) return [];
            return win.PlanComposition.localRecords(await win.PlanWorkspace.resolve(plan), { apiBase });
        }
        // A row shows its object on the map and keeps the list open: browsing commits to nothing.
        // Closing the list by hand, like Open, then selects it (previewing).
        // A clicked card's designs, read once until the lists change.
        function cachedRecords(row, kind) {
            const key = `${kind}:${row.key}`;
            if (!state.records.has(key)) {
                const pending = designRecords(row, kind).then(records => {
                    if (state.records.get(key) === pending) state.known.set(key, records);
                    return records;
                }).catch(error => { if (state.records.get(key) === pending) state.records.delete(key); throw error; });
                state.records.set(key, pending);
            }
            return state.records.get(key);
        }
        // What a hover may show: a stored design, or a card already clicked. A hover never fetches or
        // stores anything (a published plan's designs are read on a click, or kept with Download).
        function knownRecords(row, kind) {
            return state.known.get(`${kind}:${row.key}`) || (kind === 'designs' && row.local ? [row.local] : null);
        }
        // Hovering a card outlines its object where it is; leaving it puts back the card last clicked.
        function hover(row, kind) {
            const records = knownRecords(row, kind);
            if (!records) return;
            state.hovering = `${kind}:${row.key}`;
            win.previewRecordsOnMap(records, `list:${state.hovering}`, { reveal: false });
        }
        function unhover(row, kind) {
            if (state.hovering !== `${kind}:${row.key}`) return;
            state.hovering = null;
            const shown = state.previewing && knownRecords(state.previewing.row, state.previewing.kind);
            if (shown) win.previewRecordsOnMap(shown, `list:${state.active}`, { reveal: false });
            else win.clearProposalPreview();
        }
        async function focus(row, kind, item) {
            const sequence = ++previewSequence, key = `${kind}:${row.key}`, scope = areaKey();
            state.active = key; state.previewing = { row, kind };
            loadingPreview = { sequence, title: row.title };
            const status = doc.getElementById('lists-status');
            status.textContent = [t('lists.loading'), row.title].join(' · ');
            status.hidden = false;
            for (const card of host().querySelectorAll('[data-list-id]')) card.classList.toggle('is-selected', card === item);
            const current = () => sequence === previewSequence && opened() && scope === areaKey();
            try {
                const records = await win.BusyControl.track(item, () => cachedRecords(row, kind));
                if (current() && !win.previewRecordsOnMap(records, `list:${key}`)) win.showEphemeralMessage(t('lists.noPlace'), 4000, 'info');
            } catch (error) { if (current()) { state.previewing = null; throw error; } }
            finally {
                if (loadingPreview?.sequence === sequence) loadingPreview = null;
                if (current()) renderRows();
            }
        }
        // Open selects the row's object as a click on it would, closing the list.
        async function inspect(row, kind) {
            const sequence = ++previewSequence, scope = areaKey();
            const current = () => sequence === previewSequence && scope === areaKey();
            state.active = `${kind}:${row.key}`; state.previewing = null;
            win.clearProposalPreview();
            if (kind === 'designs') {
                const record = await designOf(row);
                if (!current()) return;
                return win.openListedProposal(record, record.proposalId, 'details');
            }
            if (kind === 'plans') {
                const plan = await win.PlanWorkspace.resolve(await planOf(row));
                if (!current()) return;
                win.MapShell.closeSheets();
                return win.ClickStack.showPlan(plan, { designs: win.PlanComposition.localRecords(plan, { apiBase: win.DesignSync.apiBase() }), draft: !row.published });
            }
            return row.local ? win.AgreementPanel.open(row.local.id) : win.AgreementSync.openDetails(row.key);
        }
        async function share(row, kind) {
            if (kind === 'designs') return win.shareSingleProposal(await designOf(row));
            if (kind === 'plans') return win.PlanDialog.share(await planOf(row));
            const cid = row.local?.published?.cid || row.record.cid;
            const link = win.AgreementSync.agreementLink(cid, { city: row.record.city });
            return win.ShareDialog.open({ kind: 'agreement', title: row.title, link });
        }
        async function remove(row, kind) {
            if (!row.local) return;
            const keys = removal(row, kind);
            if (!await win.CbDialog.confirm(t(keys.confirm, { title: row.title }), {
                okText: t(keys.label), cancelText: t('common.cancel'), destructive: true })) return;
            if (kind === 'designs') await win.deleteProposal(row.local.proposalId);
            else if (kind === 'plans') win.NamedPlans.remove(row.key);
            else win.AgreementStore.remove(row.local.id);
            state.selected.delete(row.key);
            if (state.active === `${kind}:${row.key}`) {
                win.ClickStack?.close(); win.ThreeClickStack?.close(); state.active = null; state.previewing = null;
                win.clearProposalPreview();
            }
            refresh();
        }
        // Ticking a plan's designs (Create plan on the Designs or Plans tab, or Change designs in the
        // plan dialog): `members` start ticked, `base` is the plan being revised.
        async function choosePlanDesigns({ members = [], base = null } = {}) {
            if (!opened()) win.MapShell.openSheet('proposals-sheet');
            await select('designs');
            state.selecting = 'designs'; state.purpose = 'plan'; state.planBase = base; state.selected.clear();
            for (const record of members) state.selected.set(String(record.proposalId), record);
            renderActions(); renderRows(); showPlanSelection();
        }
        // All the ticked designs on the map at once, as the plan they will make.
        // A plan's designs stand together. The design just ticked is applied, virtually, after the
        // ones already ticked (PlanWorkspace.trial), as an Apply click on the map would be: it takes
        // its ground, and the ticked designs it stands down are unticked, with a warning naming them.
        // One the apply refuses outright is not ticked, with the reason.
        async function admitsPlanDesign(record, key) {
            const id = String(record.proposalId);
            const ticked = [...state.selected.entries()];
            const { fallen, failures } = await win.PlanWorkspace.trial([...ticked.map(([, design]) => String(design.proposalId)), id], { last: id });
            const titleOf = design => `“${design?.title || t('planDialog.untitledDesign')}”`;
            if (fallen.includes(id)) {
                const reason = failures.find(failure => String(failure.proposalId) === id)?.reason;
                win.showEphemeralMessage([t('lists.cannotStand', { title: titleOf(record) }), reason].filter(Boolean).join(' '), 8000, 'warning');
                return false;
            }
            const displaced = ticked.filter(([, design]) => fallen.includes(String(design.proposalId)));
            state.selected.set(key, record);
            if (displaced.length) {
                displaced.forEach(([other]) => state.selected.delete(other));
                win.showEphemeralMessage(t('lists.takesGround', { title: titleOf(record), others: displaced.map(([, design]) => titleOf(design)).join(', ') }), 8000, 'warning');
                renderRows();
            }
            return true;
        }
        function showPlanSelection() {
            if (state.purpose !== 'plan') return;
            const records = [...state.selected.values()];
            if (records.length) win.previewRecordsOnMap(records, 'list:plan-selection'); else win.clearProposalPreview();
        }
        function stopSelecting() {
            if (state.purpose === 'plan') win.clearProposalPreview();
            state.selecting = null; state.purpose = null; state.planBase = null; state.selected.clear();
        }
        // Each tab offers the same four actions where they apply, two to a row: Create, Compare,
        // Import and Imported, with the file formats below. Create plan, on Designs and Plans alike,
        // ticks the plan's designs here; a design starts from its place on the map.
        function renderActions() {
            const actions = doc.getElementById('lists-actions'); actions.replaceChildren();
            const kind = state.tab;
            const cancel = () => button(t('common.cancel'), () => { stopSelecting(); renderActions(); renderRows(); }, '', 'xmark');
            const selection = (...buttons) => {
                const row = node('div', 'cb-actions lists-actions__selecting');
                row.append(node('span', 'lists-selection-count', t('planDialog.selected', { count: state.selected.size })), ...buttons, cancel());
                actions.append(row);
            };
            if (state.selecting === kind && state.purpose === 'plan') {
                const next = button(t('modal.track.curvature.continue'), async () => {
                    const members = [...state.selected.values()], base = state.planBase;
                    stopSelecting(); win.MapShell.closeSheets();
                    await win.PlanDialog.create({ members, base });
                }, 'btn-primary', 'arrow-right'); next.disabled = !state.selected.size;
                next.dataset.listsContinue = '';
                return selection(next);
            }
            if (state.selecting === kind) {
                // Measured without applying, so items that cannot stand on the map together compare.
                const run = {
                    designs: records => win.comparePlanStats(records.map(designPlan), { subject: 'designs',
                        // A stored design is also a side on the map's Compare; one fetched only for this is not.
                        sides: records.map(record => win.proposalStorage.getProposal(record.proposalId) ? `design:${record.proposalId}` : null),
                        // A published design is named by its CID in Copy link (stats-link.js).
                        links: records.map(record => { const cid = win.DesignSync.publishedCid(record); return cid ? { kind: 'design', cid, published: true } : null; }) }),
                    plans: plans => win.comparePlanStats(plans),
                    agreements: rows => win.comparePlanStats(rows.map(row => row.plan), { subject: 'agreements',
                        titles: rows.map(row => row.title), sides: rows.map(row => row.side), terms: rows.map(row => row.agreement) })
                }[kind];
                const compare = button(t('planCompare.compare'), async () => {
                    await run([...state.selected.values()]);
                    stopSelecting(); renderActions(); renderRows();
                }, 'btn-primary', 'table-columns'); compare.disabled = state.selected.size < 2;
                compare.dataset.listsCompare = '';
                return selection(compare);
            }
            const grid = node('div', 'lists-actions__grid');
            if (kind !== 'agreements') grid.append(button(t('planDialog.createPlan'), () => choosePlanDesigns(), 'btn-primary', 'cb-icon-plan'));
            if (kind === 'agreements') grid.append(button(t('agreement.list.create'), () => win.AgreementDialog.open(), 'btn-primary', 'cb-icon-agreement'));
            grid.append(button(t({ designs: 'planCompare.titleDesigns', plans: 'planCompare.title', agreements: 'planCompare.titleAgreements' }[kind]), () => {
                state.selecting = kind; state.purpose = 'compare'; state.selected.clear(); renderActions(); renderRows();
            }, '', 'table-columns'));
            // The picker's file is read on its change; a closed picker starts nothing, and clearing the
            // input lets the same file be chosen again.
            // Plans and designs also come as city models: CityJSON or CityGML (plan-file-ui.js importFile).
            const input = node('input'); input.type = 'file'; input.hidden = true;
            input.accept = kind === 'agreements' ? '.json,application/json' : '.json,.gml,.xml,application/json,application/city+json,application/gml+xml';
            input.dataset.listsImportInput = kind;
            const importLabel = t({ designs: 'planFile.importDesign', plans: 'planFile.import', agreements: 'planFile.importAgreement' }[kind]);
            input.setAttribute('aria-label', importLabel);
            const choose = node('button', 'btn btn-sm', importLabel); choose.type = 'button'; choose.prepend(icon('file-import'));
            choose.dataset.listsImport = kind;
            choose.addEventListener('click', () => { if (!win.BusyControl.isBusy(choose)) input.click(); });
            input.addEventListener('change', () => {
                const file = input.files?.[0]; input.value = '';
                if (file) win.BusyControl.track(choose, async () => {
                    return win.PlanFileUI.importFile(kind, file);
                }).then(refresh).catch(error => win.showStyledAlert(error.message));
            });
            grid.append(choose, input, button(t({ designs: 'planFile.importedDesigns', plans: 'planFile.importedPlans', agreements: 'planFile.importedAgreements' }[kind]),
                async () => win.PlanFileUI.imported(kind), '', 'folder-open'));
            const help = node('a', 'lists-actions__help', t('planFile.help')); help.href = 'plan-files.html'; help.target = '_blank'; help.rel = 'noopener';
            actions.append(grid, help);
        }
        function timeElement(timestamp) {
            const date = new Date(timestamp);
            const locale = win.i18n.getLocale?.();
            const stamp = node('time', 'lists-item__timestamp', date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'medium' }));
            stamp.dateTime = date.toISOString();
            stamp.title = date.toLocaleString(locale, { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' });
            return stamp;
        }
        function datedBadge(label, tone, value) {
            const badge = node('span', `cb-badge cb-badge--${tone}`);
            badge.append(node('span', '', label));
            const at = Date.parse(value);
            if (Number.isFinite(at)) {
                badge.classList.add('lists-item__dated-badge');
                badge.append(' ', timeElement(at));
            }
            return badge;
        }
        function agreementBadges(badges, row) {
            if (!row.published) {
                badges.append(datedBadge(t('common.lifecycle.draft'), 'draft', row.createdAt));
            } else if (row.record.readFrom === 'chain' && !Number.isFinite(Date.parse(row.publishedAt))) {
                badges.append(datedBadge(t('modal.roadWidth.proposalList.lifecycle.minted'), 'minted', row.mintedAt));
            } else {
                badges.append(datedBadge(t('common.lifecycle.published'), 'published', row.publishedAt));
            }
            const status = row.record.onchain?.status || row.record.status;
            if (status) {
                const tone = win.AgreementList.chainStatusTone(status);
                const executedAt = tone === 'executed' ? row.record.onchain?.executedAt : null;
                badges.append(datedBadge(win.AgreementList.chainStatusText(status), tone, executedAt));
            }
        }
        function renderRows() {
            if (!ready || !opened()) return;
            const kind = state.tab, page = state.remote.get(cacheKey());
            const index = kind === 'designs' && win.DesignSync.localDesignIndex();
            const local = localRows(kind, index);
            // Already-read cards can be filtered immediately while the full search is in flight.
            const fallback = kind === 'designs' && state.remote.get(JSON.stringify([areaKey(), '', 'newest', '']));
            const displayed = page && (!page.loading || page.feeds.some(feed => feed.rows.length)) ? page : fallback;
            // Each record once, with the sources that hold it (heldBy; ReadSource.unionRows).
            const union = displayed ? win.ReadSource.unionRows(displayed.feeds, displayed.union) : [];
            const heldBy = new Map(union.map(({ record, heldBy }) => [record.cid, heldBy]));
            const rows = mergeRows(local, remoteRows(union.map(entry => entry.record), kind, local, index))
                .map(row => ({ ...row, applied: kind === 'designs' && appliedHere(row.local), heldBy: row.cid ? heldBy.get(row.cid) || null : null }));
            // Rows are marked by the sources that hold them whenever the chain is read: with Chain, its
            // rows say so beside this browser's own.
            const marked = reads('chain');
            const visible = filterRows(rows, { ...state, author: authorFilter(), onMap: kind === 'designs' && state.onMap }), list = host();
            let cards = cardCaches.get(list);
            if (!cards) { cards = new Map(); cardCaches.set(list, cards); }
            const focused = list.contains(doc.activeElement) ? doc.activeElement : null;
            const focusedCard = focused?.closest('[data-list-id]');
            const selector = 'button, input, summary, select, a';
            const focusIndex = focusedCard ? Array.from(focusedCard.querySelectorAll(selector)).indexOf(focused) : -1;
            const desired = [];
            const onMap = doc.querySelector('[data-lists-on-map]');
            if (onMap) labelOnMap(onMap, rows.filter(row => row.applied).length);
            const unapplyAll = doc.querySelector('[data-lists-unapply-all]');
            if (unapplyAll) labelUnapplyAll(unapplyAll, rows.filter(row => row.applied).length);
            const status = doc.getElementById('lists-status');
            const errors = (page?.feeds || []).map(feed => feed.error).filter(Boolean).join(' · ');
            const previewTitle = loadingPreview?.sequence === previewSequence ? loadingPreview.title : '';
            // Only minted agreements' plans and designs are on IPFS: the rest are on our server alone.
            const chainNote = kind !== 'agreements' && reads('chain') ? t('readSource.chainListsMinted') : '';
            const skipped = (page?.feeds || []).flatMap(feed => feed.skipped || []);
            const left = skipped.length ? t('lists.chainSkipped', { items: skipped.map(entry => `${win.AgreementSync.shortCid(entry.cid)} (${
                entry.code === 'plan-hash-mismatch' ? t('lists.chainPlanMismatch') : entry.reason})`).join('; ') }) : '';
            const progress = page?.progress;
            const reading = progress?.stage === 'plans' ? t('lists.chainReadingPlans', { done: progress.done, total: progress.total })
                : progress?.stage === 'designs' ? t('lists.chainReadingDesigns', { done: progress.done, total: progress.total }) : '';
            status.textContent = [page?.loading || previewTitle ? reading || t(page?.loading && reads('chain') && !reads('server') ? 'lists.chainLoading' : 'lists.loading') : '', previewTitle, errors,
                left, chainNote, visible.length ? t('lists.count', { count: Math.min(visible.length, shownLimit) }) : ''].filter(Boolean).join(' · ');
            status.hidden = !status.textContent;
            list.setAttribute('aria-busy', String(!!page?.loading));
            const recordIds = visible.map(row => String(row.cid || row.key || '')).filter(Boolean);
            // The crowdfunding rounds among the visible cards, their progress read from the chain at once.
            const fundingLines = [];
            for (const row of visible.slice(0, shownLimit)) {
                const recordId = String(row.cid || row.key || '');
                const recordLabel = win.RecordLabel.label(row.title, recordId, recordIds);
                const signature = JSON.stringify([recordLabel, row.title, row.applied, row.published, row.onChain,
                    row.publishedAt, row.createdAt, row.mintedAt, marked && row.heldBy, state.selecting, state.purpose,
                    win.i18n.getLocale?.(), row.local && win.proposalStorage.revision,
                    kind === 'plans' && (win.__mapModeState?.desired || '2d') === '2d']);
                const cached = cards.get(row.key);
                if (cached && cached.signature === signature && cached.record === row.record && cached.local === row.local) {
                    cached.item.classList.toggle('is-selected', state.active === `${kind}:${row.key}`);
                    const check = cached.item.querySelector('input[type="checkbox"]');
                    if (check && !check.disabled) check.checked = state.selected.has(row.key);
                    const funding = cached.item.querySelector('[data-funding-progress]');
                    if (funding) fundingLines.push({ agreement: fundingRoundOf(row), line: funding });
                    desired.push(cached.item);
                    continue;
                }
                const item = node('article', `lists-item${state.active === `${kind}:${row.key}` ? ' is-selected' : ''}`);
                item.dataset.listId = row.key;
                const goal = row.local?.goal || row.record.goal || row.record.content?.goal;
                const appearance = kind === 'plans' ? ['cb-icon-plan', 'plan']
                    : kind === 'agreements' ? ['cb-icon-agreement', 'agreement']
                    : ({ park: ['tree', 'nature'], lake: ['water', 'water'], square: ['border-all', 'place'],
                        station: ['train', 'place'], single: ['building', 'building'], buildings: ['building', 'building'],
                        row: ['building', 'building'], parcelBased: ['house', 'building'], 'road-track': ['road', 'place'],
                        'parcel-layout': ['draw-polygon', 'plan'], 'urban-rule': ['ruler-combined', 'plan'],
                        'ownership-transfer': ['people-arrows', 'agreement'], 'as-is': ['location-dot', 'place'] }[goal] || ['cb-icon-design', 'place']);
                item.dataset.listTone = appearance[1];
                const heading = node('div', 'lists-item__heading');
                if (state.selecting === kind) {
                    const label = node('label', 'lists-item__selection');
                    const check = node('input'); check.type = 'checkbox'; check.checked = state.selected.has(row.key);
                    check.setAttribute('aria-label', t('lists.select', { title: recordLabel }));
                    check.addEventListener('change', async () => {
                        check.disabled = true; item.setAttribute('aria-busy', 'true');
                        try {
                            if (check.checked && state.purpose === 'plan') {
                                const record = await designOf(row);
                                if (!(await admitsPlanDesign(record, row.key))) check.checked = false;
                            } else if (check.checked) state.selected.set(row.key, kind === 'plans' ? await planOf(row)
                                : kind === 'agreements' ? await agreementCompared(row) : await designRecord(row));
                            else state.selected.delete(row.key);
                            showPlanSelection();
                        } catch (error) { check.checked = false; win.showStyledAlert(error.message); }
                        finally { check.disabled = false; item.removeAttribute('aria-busy'); renderActions(); }
                    }); label.append(check); heading.append(label);
                }
                const title = node('h3', 'lists-item__title', row.title);
                // The whole card shows its object on the map (also by keyboard); its controls keep their actions.
                item.tabIndex = 0; item.title = t('modal.roadWidth.polygonError.showOnMap');
                const show = () => focus(row, kind, item).catch(error => win.showStyledAlert(error.message));
                item.addEventListener('click', event => {
                    if (!event.target.closest('button, a, input, label, select, summary, .lists-critics')) show();
                });
                item.addEventListener('keydown', event => {
                    if (event.target === item && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); show(); }
                });
                item.addEventListener('mouseenter', () => hover(row, kind));
                item.addEventListener('mouseleave', () => unhover(row, kind));
                const mark = node('span', 'lists-item__icon'); mark.append(icon(appearance[0]));
                const identity = node('div', 'lists-item__identity');
                identity.append(title);
                if (recordId) identity.append(win.RecordLabel.badge(doc, recordId, recordIds));
                heading.append(mark, identity);
                item.append(heading);
                const badges = node('div', 'lists-item__badges');
                // No "Status unknown" here: a record without a lifecycle (every design of an imported
                // plan) would carry it on every row while saying nothing about the design.
                if (kind === 'agreements') agreementBadges(badges, row);
                else if (kind === 'designs' && row.local) badges.innerHTML = win.proposalLadderBadgesHtml(row.local, { unknownStatus: false });
                else badges.append(node('span', `cb-badge cb-badge--${row.published ? 'published' : 'draft'}`, t(row.published ? 'common.lifecycle.published' : 'common.lifecycle.draft')));
                // Read from the chain, alone or with our server, a row says which sources hold it.
                if (marked && row.heldBy) {
                    for (const source of row.heldBy) {
                        const held = node('span', 'cb-badge cb-badge--neutral lists-item__held-by', win.ReadSource.label(source));
                        held.dataset.heldBy = source; held.title = t('readSource.heldBy', { source: win.ReadSource.label(source) });
                        badges.append(held);
                    }
                }
                const timestamp = timestampOf(row);
                if (kind !== 'agreements' && Number.isFinite(timestamp)) badges.append(timeElement(timestamp));
                item.append(badges);
                if (kind === 'plans') item.append(node('p', 'sheet-note', t('agreement.list.designs', { count: row.record.content?.designCids.length ?? row.record.designCount })));
                if (kind === 'agreements' && row.local) item.append(node('p', 'sheet-note', win.AgreementList.ruleShort(row.local.rule)));
                if (kind === 'agreements' && fundingRoundOf(row)) {
                    const funding = node('p', 'sheet-note lists-item__funding', t('planCompare.backing.chainReading'));
                    funding.dataset.fundingProgress = '';
                    item.append(funding);
                    fundingLines.push({ agreement: fundingRoundOf(row), line: funding });
                }
                const actions = node('div', 'cb-actions lists-item__actions');
                const openLabel = t(kind === 'designs' ? 'common.openDesign' : kind === 'agreements' ? 'common.openAgreement' : 'lists.open');
                const open = button(openLabel, () => inspect(row, kind), 'btn-primary lists-item__open', 'arrow-pointer');
                open.setAttribute('aria-label', kind === 'plans' ? t('lists.openNamed', { title: recordLabel }) : `${openLabel}: ${recordLabel}`);
                actions.append(open);
                if (kind !== 'agreements' || row.published) {
                    const shareButton = button(t('panel.proposal.actions.share'), () => share(row, kind), '', 'share-nodes');
                    shareButton.querySelector('i').classList.add('lists-share-icon');
                    actions.append(shareButton);
                }
                if (kind === 'designs') actions.append(button(t('common.download'), async () => win.PlanFileUI.design(await designRecord(row)), '', 'download'));
                if (kind === 'plans') actions.append(button(t('common.download'), async () => win.PlanFileUI.plan(await planOf(row)), '', 'download'));
                if (kind === 'agreements') actions.append(button(t('common.download'), async () => {
                    const resolved = row.local ? { agreement: row.local, designs: [] } : await win.AgreementSync.resolveDetails(row.key);
                    return win.PlanFileUI.downloadAgreement(resolved.agreement, resolved.designs);
                }, '', 'download'));
                if (kind === 'plans') {
                    actions.append(analysis.stats(win, doc, () => planOf(row), row.record));
                    actions.append(button(t('planDialog.createAgreement'), async () => {
                        const plan = await win.PlanWorkspace.resolve(await planOf(row));
                        return win.AgreementDialog.open({ plan });
                    }, '', 'cb-icon-agreement'));
                    actions.append(button(t('agreement.funding.title'), async () => {
                        const plan = await win.PlanWorkspace.resolve(await planOf(row));
                        return win.AgreementDialog.open({ plan, electorate: 'investors' });
                    }, '', 'cb-icon-agreement'));
                    actions.append(button(t('planDialog.schedule'), async () => {
                        const plan = await planOf(row);
                        win.MapShell.closeSheets(); return win.PlanDialog.schedule(plan);
                    }, '', 'hourglass-half'));
                }
                // Only what this browser holds can be removed: a draft is deleted, the copy of a published
                // object is removed from this device (the server keeps it). A row only on the server has none.
                if (row.local) {
                    const label = t(removal(row, kind).label);
                    const trash = button('', () => remove(row, kind), 'btn-danger btn-icon lists-item__remove', 'trash-can');
                    trash.setAttribute('aria-label', label); trash.title = label; actions.append(trash);
                }
                item.append(actions);
                // Effects on neighbours: a plan's new buildings, or a design's as its one-member plan.
                if (kind === 'plans') item.append(analysis.effects(win, doc, () => planOf(row), { title: row.title || '' }));
                if (kind === 'designs') item.append(analysis.effects(win, doc, async () => designPlan(await designRecord(row)), { title: row.title || '' }));
                if (kind === 'plans') {
                    // A refresh can replace the card before the native details toggle event runs.
                    const open = cached?.item.querySelector('.lists-critics')?.open ?? state.openCritics.has(row.key);
                    const picker = analysis.critics(win, doc, () => planOf(row), { row: row.key, open });
                    picker.addEventListener('toggle', () => {
                        if (picker.isConnected) { if (picker.open) state.openCritics.add(row.key); else state.openCritics.delete(row.key); }
                    });
                    item.append(picker);
                }
                cards.set(row.key, { item, record: row.record, local: row.local, signature });
                desired.push(item);
            }
            if (!visible.length && !page?.loading && !errors) desired.push(node('p', 'sheet-note', t(rows.length ? 'lists.noMatch' : 'lists.empty')));
            if (visible.length > shownLimit || page?.feeds.some(feed => feed.next !== null) && !page.loading) {
                const more = button(t('lists.loadMore'), async () => {
                    shownLimit += pageSize;
                    if (page?.feeds.some(feed => feed.next !== null)) await load({ more: true });
                    else renderRows();
                });
                more.dataset.listsMore = ''; desired.push(more);
            }
            const keep = new Set(desired);
            for (const child of Array.from(list.children)) if (!keep.has(child)) child.remove();
            desired.forEach((el, position) => { if (list.children[position] !== el) list.insertBefore(el, list.children[position] || null); });
            for (const [key, card] of cards) if (!keep.has(card.item)) cards.delete(key);
            if (fundingLines.length) void showFunding(fundingLines);
            if (focused && doc.activeElement !== focused) {
                const card = cards.get(focusedCard?.dataset.listId)?.item;
                const next = card ? card.querySelectorAll(selector)[focusIndex] || card
                    : focused.dataset.listsMore !== undefined ? list.querySelector('[data-lists-more]') || desired.find(el => el.dataset.listId) : null;
                next?.focus({ preventScroll: true });
            }
        }
        // A card's agreement when it is a developer crowdfunding round (rule.electorate 'investors'):
        // the index's row, else this browser's copy.
        function fundingRoundOf(row) {
            const agreement = row.record?.content?.rule ? row.record : row.local || row.record;
            const rule = agreement?.content?.rule || agreement?.rule;
            return rule?.electorate === 'investors' ? agreement : null;
        }
        // Raised of target and contributors under each visible round, from one batched chain read
        // (js/solana/funding-progress.js); a minted one not read says why, an unminted one says so.
        async function showFunding(lines) {
            try {
                if (!win.FundingProgress) await win.ensureOptionalTool('fundingProgress');
                const progress = await win.FundingProgress.read(lines.map(entry => entry.agreement));
                lines.forEach(({ agreement, line }) => {
                    const cid = agreement.cid || agreement.published?.cid || null;
                    if (line.isConnected) line.textContent = win.FundingProgress.textOf(cid ? progress.get(cid) : { state: 'unminted' });
                });
            } catch (error) {
                win.console.error(`[${new Date().toISOString()}] [Lists] crowdfunding progress could not be read`, error);
                lines.forEach(({ line }) => { if (line.isConnected) line.textContent = t('planCompare.backing.chainFailed', { reason: error.message || String(error) }); });
            }
        }
        function controls() {
            const box = doc.getElementById('lists-controls'); box.replaceChildren();
            // Stages of saving: Draft, Published and, for agreements, On chain.
            const stages = [['all', 'modal.roadWidth.proposalList.filters.publicationAll'], ['draft', 'common.lifecycle.draft'], ['published', 'common.lifecycle.published'],
                ...(state.tab === 'agreements' ? [['onchain', 'agreement.chain.heading']] : [])];
            if (!stages.some(([value]) => value === state.publication)) state.publication = 'all';
            const fields = node('div', 'lists-filters');
            const searchRow = node('div', 'lists-search-row');
            const search = node('input'); search.type = 'search'; search.value = state.search;
            search.placeholder = t('lists.search'); search.setAttribute('aria-label', t('lists.search'));
            search.addEventListener('input', () => { state.search = search.value; queryChanged(); });
            const filters = node('div', 'lists-filter-panel'); filters.id = 'lists-filter-panel'; filters.hidden = !state.filtersOpen;
            const toggle = node('button', 'btn btn-sm lists-filter-toggle', t('modal.roadWidth.proposalList.filters.toggle')); toggle.type = 'button';
            toggle.prepend(icon('sliders')); toggle.setAttribute('aria-controls', filters.id); toggle.setAttribute('aria-expanded', String(state.filtersOpen));
            toggle.addEventListener('click', () => {
                state.filtersOpen = !state.filtersOpen; filters.hidden = !state.filtersOpen; toggle.setAttribute('aria-expanded', String(state.filtersOpen));
            });
            searchRow.append(search, toggle); box.append(searchRow);
            // Designs: a pressed toggle keeps only the designs applied to this browser's map, with
            // their count; the button beside it takes all of them off the map.
            if (state.tab === 'designs') {
                const applied = localRows('designs').filter(row => appliedHere(row.local)).length;
                const onMap = node('button', 'btn btn-sm lists-on-map'); onMap.type = 'button';
                onMap.dataset.listsOnMap = ''; onMap.setAttribute('aria-pressed', String(state.onMap));
                labelOnMap(onMap, applied);
                onMap.addEventListener('click', () => {
                    state.onMap = !state.onMap; onMap.setAttribute('aria-pressed', String(state.onMap)); renderRows();
                });
                const unapplyAll = button('', unapplyApplied, 'lists-unapply-all');
                unapplyAll.dataset.listsUnapplyAll = '';
                labelUnapplyAll(unapplyAll, applied);
                const mapRow = node('div', 'lists-map-row');
                mapRow.append(onMap, unapplyAll); box.append(mapRow);
            }
            for (const [key, label, options] of [
                ['publication', 'modal.roadWidth.proposalList.filters.publication', stages],
                ['sort', 'modal.roadWidth.proposalList.filters.sort', [['newest', 'lists.newest'], ['title', 'lists.byTitle']]]
            ]) {
                const wrap = node('label', '', t(label)), select = node('select');
                for (const [value, text] of options) { const option = node('option', '', t(text)); option.value = value; select.append(option); }
                select.dataset.listFilter = key;
                select.value = state[key]; select.addEventListener('change', () => { state[key] = select.value; queryChanged(); });
                wrap.append(select); fields.append(wrap);
            }
            // Designs and agreements carry the author text their publisher wrote; plans have none.
            if (state.tab !== 'plans') {
                const wrap = node('label', '', t('modal.roadWidth.proposalList.filters.author'));
                // A text field, not a second search box: the list's search stays the sheet's one searchbox.
                const author = node('input'); author.type = 'text'; author.value = state.author;
                author.dataset.listFilter = 'author'; author.autocomplete = 'off'; author.maxLength = 255;
                author.addEventListener('input', () => { state.author = author.value; writeAddress(); queryChanged(); });
                wrap.append(author); fields.append(wrap);
            }
            filters.append(fields);
            const actions = node('div', 'cb-actions');
            actions.append(button(t('modal.roadWidth.proposalList.filters.reset'), () => {
                state.search = ''; state.publication = 'all'; state.sort = 'newest'; state.onMap = false; state.author = ''; writeAddress(); controls(); queryChanged();
            }, 'btn-quiet'));
            filters.append(actions); box.append(filters);
            // Where every tab reads from: the app-wide choice of Settings (chain/read-source.js), shown
            // here because it decides what the rows are. Changing it here changes it everywhere.
            const sourceRow = node('div', 'lists-source-row');
            const readFrom = node('label', 'lists-read-from', t('readSource.short'));
            const source = node('select');
            for (const value of win.ReadSource.SOURCES) {
                const option = node('option', '', win.ReadSource.label(value)); option.value = value; source.append(option);
            }
            source.dataset.listsReadFrom = '';
            source.value = win.ReadSource.get();
            source.addEventListener('change', () => win.ReadSource.set(source.value));
            readFrom.append(source);
            const refreshLabel = t('agreement.minted.refresh');
            const refreshButton = button('', () => load({ force: true }), 'btn-icon lists-refresh', 'arrows-rotate');
            refreshButton.setAttribute('aria-label', refreshLabel);
            refreshButton.title = refreshLabel;
            sourceRow.append(readFrom, refreshButton);
            box.append(sourceRow);
        }
        function init() {
            if (ready) return;
            ready = true;
            const tabs = [...doc.querySelectorAll('[data-list-tab]')];
            tabs.forEach((tab, index) => {
                tab.prepend(icon({ designs: 'cb-icon-design', plans: 'cb-icon-plan', agreements: 'cb-icon-agreement' }[tab.dataset.listTab]));
                tab.addEventListener('click', () => win.BusyControl.track(tab, () => select(tab.dataset.listTab)));
                tab.addEventListener('keydown', event => {
                    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                    event.preventDefault();
                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
                    tabs[next].focus(); tabs[next].click();
                });
            });
            // Leaving the list by hand (×, Escape, the Lists button) selects the row being shown,
            // as Open does; a sheet closed for anything else (a dialog, another selection) does not.
            doc.addEventListener('mapshell:sheetclosed', event => {
                if (event.detail?.id !== 'proposals-sheet') return;
                writeAddress(false);
                ++previewSequence;
                const pending = state.previewing; state.previewing = null;
                if (state.hovering && !pending) win.clearProposalPreview();
                state.hovering = null;
                if (pending && event.detail.byHand) inspect(pending.row, pending.kind).catch(error => win.showStyledAlert(error.message));
            });
            win.AgreementStore.subscribe(refresh);
            win.addEventListener('planschange', refresh);
            win.addEventListener('mapmodechange', () => { if (state.tab === 'plans' && opened()) renderRows(); });
            // What is on the map changes outside the sheet too (a notice's Undo, a card's Unapply):
            // the Applied badges, the On the map count and Unapply all follow every map commit.
            win.LiveParcelFabric?.subscribe?.(() => { if (ready && opened()) renderRows(); });
            win.addEventListener('i18n:translationsLoaded', () => { if (opened()) { controls(); refresh(); } });
            // Another source lists other rows, and a card's object is read again from it.
            win.ReadSource.subscribe(() => { state.records.clear(); state.known.clear(); controls(); if (opened()) queryChanged(); });
            controls();
        }
        async function select(tab) {
            await win.i18n.translationsReady;
            init();
            if (tab !== state.tab) {
                localLists.clear();
                ++previewSequence; shownLimit = pageSize;
                if (state.previewing || state.hovering) win.clearProposalPreview();
                state.previewing = null; state.hovering = null;
            }
            state.tab = tab === 'browse' ? 'designs' : tab;
            if (!['designs', 'plans', 'agreements'].includes(state.tab)) state.tab = 'designs';
            if (state.selecting && state.selecting !== state.tab) stopSelecting();
            for (const el of doc.querySelectorAll('[data-list-tab]')) {
                const active = el.dataset.listTab === state.tab;
                el.setAttribute('aria-selected', String(active)); el.tabIndex = active ? 0 : -1;
                doc.getElementById(el.getAttribute('aria-controls')).hidden = !active;
            }
            controls(); renderActions(); renderRows(); writeAddress();
            return load();
        }
        // Opens a list from its address (linkFromSearch): that tab, filtered by the author it names,
        // with the filters shown so the author field says so.
        async function openLink(link) {
            if (!link) return null;
            state.author = link.author || '';
            if (state.author) state.filtersOpen = true;
            await win.i18n.translationsReady;
            if (win.MapShell.isOpen('proposals-sheet')) return select(link.tab);
            // Opening the sheet opens the list on state.tab (proposals/list-ui.js handleProposalSheetOpened).
            state.tab = link.tab;
            win.MapShell.openSheet('proposals-sheet');
            return null;
        }
        // An address that names a list (?lists=…) opens it once the app has booted (map-core.js, which
        // loads after this file: until it has, its appBooted event is awaited instead).
        const bootLink = linkFromSearch(win.location?.search);
        if (bootLink) {
            const booted = () => (typeof win.whenAppBooted === 'function' ? win.whenAppBooted()
                : new Promise(resolve => win.addEventListener('appBooted', resolve, { once: true })));
            const openOnBoot = () => booted().then(() => openLink(bootLink))
                .catch(error => win.console.error(`[${new Date().toISOString()}] [Lists] the list in the address could not be opened`, error));
            if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', openOnBoot, { once: true });
            else openOnBoot();
        }
        function refresh() { localLists.clear(); state.records.clear(); state.known.clear(); if (ready && opened()) { renderActions(); renderRows(); } }
        function drafts() {
            return ['designs', 'plans', 'agreements'].map(kind => ({ kind,
                rows: localRows(kind).filter(row => !row.published).map(row => ({ key: row.key, title: row.title, cid: row.cid })) }));
        }
        async function reviewDrafts(kind) {
            state.search = ''; state.publication = 'draft'; state.onMap = false; state.filtersOpen = true;
            await select(kind);
            if (!win.MapShell.isOpen('proposals-sheet')) win.MapShell.openSheet('proposals-sheet');
            doc.querySelector(`[data-list-tab="${state.tab}"]`)?.focus();
        }
        return { open: async () => { await win.i18n.translationsReady; init(); controls(); return select(state.tab); }, select, refresh, choosePlanDesigns, drafts, reviewDrafts, openLink };
    }
    return { stageOf, mergeRows, filterRows, indexQuery, linkFromSearch, hrefWithList, chainRowsHere, browser };
});
