// Building facts for the building card: what the shared API's building-facts contract
// (GET /api/building-facts) knows about a building — storeys, when it was built, roof shape,
// parapet, heritage listing — each with its source, and where to add a missing one. The app knows only the contract;
// which source answers (OpenStreetMap today) is the shared API's business.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.BuildingFacts = api;
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';
    const API_ROOT = 'https://zagreb.lol/api';
    // The facts the card lists, in order (the contract also answers height_m, which the card's
    // height line already covers).
    const CARD_FIELDS = Object.freeze(['storeys', 'built', 'roof_shape', 'parapet', 'heritage']);
    // Facts that come from a register rather than the editable map: no key to add them under.
    const REGISTER_FIELDS = Object.freeze(['heritage']);
    const OSM_ID = /^(?:osm:)?([wr])([1-9][0-9]{0,15})$/;

    // The contract's id for a building the map drew: OSM buildings carry their element id
    // ('w123', 'r45'). Null for buildings of other sources, which the contract does not yet answer.
    function factIdOf(feature, key) {
        const p = feature?.properties || {};
        for (const candidate of [feature?.id, p.osm_id, p.object_id, p.id, key]) {
            const match = OSM_ID.exec(String(candidate ?? ''));
            if (match) return `osm:${match[1] === 'w' ? 'way' : 'relation'}/${match[2]}`;
        }
        return null;
    }

    // The shared API's address; on a local page `?sharedApi=` may point it at a local copy.
    function apiRoot(location = typeof window !== 'undefined' ? window.location : null) {
        if (!location || !['localhost', '127.0.0.1'].includes(location.hostname)) return API_ROOT;
        const local = new URLSearchParams(location.search).get('sharedApi');
        return local && /^http:\/\/(localhost|127\.0\.0\.1):\d+\/api$/.test(local) ? local : API_ROOT;
    }

    // Buildings this page saved to the source (osm/osm-fact-edits.js), as the saved tags state them:
    // Overpass and the API's cache show the new version a few minutes later, and until a read
    // reaches that version the saved one answers instead. Kept for this page's life.
    const saved = new Map();
    function remember(building) {
        saved.set(building.id, building);
    }
    const versionNumber = building => (Number.isInteger(building?.source_version?.version) ? building.source_version.version : -1);
    function newest(building) {
        const mine = saved.get(building.id);
        if (!mine) return building;
        if (versionNumber(building) >= versionNumber(mine)) { saved.delete(building.id); return building; }
        return mine;
    }

    // Several buildings' facts as a Map id → building; at most 200 per request, as the contract
    // allows. The API keeps a read 5 minutes; fresh asks the source again ("Check again" after an edit).
    async function readMany(ids, { fetchFn = fetch, base = apiRoot(), fresh = false } = {}) {
        const unique = [...new Set(ids)];
        const found = new Map();
        for (let i = 0; i < unique.length; i += 200) {
            const batch = unique.slice(i, i + 200);
            const response = await fetchFn(`${base}/building-facts?ids=${batch.map(encodeURIComponent).join(',')}${fresh ? '&fresh=1' : ''}`, { cache: 'no-store' });
            if (!response.ok) throw new Error(`Building facts HTTP ${response.status}`);
            const answer = await response.json();
            for (const id of batch) {
                const building = (answer.buildings || []).find(item => item.id === id);
                if (!building || typeof building.facts !== 'object') throw new Error('Invalid building facts response');
                found.set(id, newest({ ...building, sources: answer.sources || [] }));
            }
        }
        return found;
    }
    // One building's facts.
    async function read(id, options = {}) {
        return (await readMany([id], options)).get(id);
    }

    // "Check again" after an edit: OpenStreetMap publishes edits once a minute, so Overpass shows one
    // a minute or two after it is saved. Read fresh at once, then every intervalMs while no building's
    // source version differs from the one shown (shown: Map id → building), at most `attempts` reads
    // (7 reads ≈ 3 minutes). onWaiting(attempt) runs before each wait; stillWanted() false stops it
    // (the card or dialog closed). Resolves { answer: Map id → building, changed }.
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    async function readUntilChanged(ids, shown, read, { attempts = 7, intervalMs = 30_000, wait = sleep, onWaiting = () => {}, stillWanted = () => true } = {}) {
        const versionOf = building => (building?.found ? String(building.source_version?.version ?? '') : 'none');
        const before = new Map(ids.map(id => [id, versionOf(shown?.get(id))]));
        let answer = null;
        for (let attempt = 0; attempt < attempts; attempt++) {
            if (attempt) {
                onWaiting(attempt);
                await wait(intervalMs);
                if (!stillWanted()) break;
            }
            answer = await read(ids);
            if (ids.some(id => versionOf(answer.get(id)) !== before.get(id))) return { answer, changed: true };
        }
        return { answer, changed: false };
    }

    // { from, to } (whole years, either open) → the words for it.
    function builtWords(span, t) {
        const { from, to } = span || {};
        if (from != null && from === to) return String(from);
        if (from == null && to != null) return t('builtBefore', { year: to + 1 });
        if (from != null && to == null) return t('builtAfter', { year: from });
        if (from != null && to != null) return t('builtBetween', { from, to });
        return null;
    }

    // A heritage listing in words: listed with the grade the register states, or not listed.
    function heritageWords(value, t) {
        if (!value.listed) return t('heritageNotListed');
        return value.grade ? t('heritageListed', { grade: value.grade }) : t('heritageListedNoGrade');
    }
    // A roof shape is shown in the source's own word (OSM's roof:shape values).
    function valueWords(field, value, t) {
        if (field === 'built') return builtWords(value, t);
        if (field === 'parapet') return value ? t('parapetYes') : t('parapetNo');
        if (field === 'heritage') return heritageWords(value, t);
        return String(value);
    }
    const UNKNOWN_REASONS = Object.freeze(['no-register', 'no-region', 'no-outline', 'row-uncertain', 'number-ambiguous', 'outline-uncertain', 'register-incomplete', 'register-unavailable']);
    // Where a register fact was read: the register entry that lists the building, the register
    // itself for "not listed", or the entry that may cover it while it is unknown.
    function registerLink(field, building, t) {
        const fact = building.facts[field];
        if (fact?.value?.url) return { url: fact.value.url, text: fact.value.reference ? t('heritageEntry', { reference: fact.value.reference }) : t('heritageRegister') };
        const entry = building.unknown_reasons?.[field]?.entries?.[0];
        return entry?.url ? { url: entry.url, text: entry.reference ? t('heritageEntry', { reference: entry.reference }) : t('heritageRegister') } : null;
    }

    // One fact as the card and the street-vote check show it: its label, its value in words (null
    // when unknown), and the source's key (where it was read, or where to add it when missing) with
    // the raw text behind it. A register fact has no key to add it under; it carries a link to its
    // register entry instead, and when unknown, the reason the source gives (in words, by its code).
    function factRow(building, field, t) {
        const fact = building.facts[field];
        const row = { field, label: t(`field.${field}`), text: fact ? valueWords(field, fact.value, t) : null,
            key: fact?.key || (REGISTER_FIELDS.includes(field) ? null : building.edit?.keys?.[field] || null), raw: fact?.raw ?? null };
        // A fact a building register gives (a build date from Colouring Britain) links its record, which is also
        // the attribution its licence asks for; it has no OSM key (adding start_date in OSM would override it).
        if (!REGISTER_FIELDS.includes(field)) return fact?.url && fact?.label ? { ...row, key: null, link: { url: fact.url, text: fact.label } } : row;
        const code = building.unknown_reasons?.[field]?.code;
        return { ...row, link: registerLink(field, building, t), reason: !fact && UNKNOWN_REASONS.includes(code) ? t(`heritageUnknown.${code.replace(/-(\w)/g, (_, c) => c.toUpperCase())}`) : null };
    }
    // The card's rows, one per card field.
    function cardRows(building, t) {
        return CARD_FIELDS.map(field => factRow(building, field, t));
    }

    // --- The contract as a building fact source (building-fact-sources.js, adapter `shared-building-facts`).
    // The fields the contract states of a building, and the reasons it gives for a field it cannot read
    // because one of its upstreams did not answer (that field is asked again; the others stand).
    const CONTRACT_FIELDS = Object.freeze(['storeys', 'built', 'roof_shape', 'parapet', 'height_m', 'footprint_m2', 'row_size', 'heritage', 'dwellings']);
    const UPSTREAM_FAILURES = Object.freeze(['register-unavailable']);
    // The contract's id for a building fact key: only a key of the OpenStreetMap building source
    // ('osm:w123', 'osm:way/123'), never a guess from an id of another source that looks like one.
    const OSM_KEY = /^osm:(?:([wr])([1-9][0-9]{0,15})|(way|relation)\/([1-9][0-9]{0,15}))$/;
    function contractIdOf(key) {
        const match = OSM_KEY.exec(String(key ?? ''));
        if (!match) return null;
        return match[1] ? `osm:${match[1] === 'w' ? 'way' : 'relation'}/${match[2]}` : `osm:${match[3]}/${match[4]}`;
    }

    // One building of a contract answer as the fact store's rows (building-fact-store.js): a value per
    // stated field with its own source (OpenStreetMap, a register), and why a field is not stated. Each
    // row carries the building's edit page and source version (`detail.building`), and a value the
    // contract's own form of the fact (`detail.contract`), which `contractOf` gives back to its readers.
    function rowsOf(key, building) {
        const meta = { id: building?.id || null, found: !!building?.found, edit: building?.edit || null, version: building?.source_version || null };
        const titleOf = id => (building?.sources || []).find(source => source.id === id)?.title || null;
        if (!building?.found) return CONTRACT_FIELDS.map(field => ({ building: key, field, value: null,
            reason: { code: 'not-found', message: 'OpenStreetMap has no such building.', detail: { building: meta } } }));
        return CONTRACT_FIELDS.map(field => {
            const fact = building.facts?.[field];
            if (fact && fact.value !== null && fact.value !== undefined) {
                return { building: key, field, value: fact.value, basis: 'stated', sourceId: fact.source || undefined,
                    sourceName: fact.label || titleOf(fact.source) || undefined, sourceUrl: fact.url ?? null, key: fact.key ?? null, raw: fact.raw ?? null,
                    detail: { building: meta, contract: fact } };
            }
            const reason = building.unknown_reasons?.[field] || null;
            if (reason && UPSTREAM_FAILURES.includes(reason.code)) return { building: key, field, unavailable: reason.message || reason.code, code: reason.code };
            return { building: key, field, value: null, reason: { code: reason?.code || 'not-stated', message: reason?.message || '', detail: { building: meta, reason } } };
        });
    }

    // The fact store's answers for one building (Map key → { field: answer }, building-fact-store.js get)
    // in the contract's form, which the building card, the eligibility test and the street code read:
    // { id, found, facts: { field: { value, source, key, raw, url?, label? } | null }, unknown_reasons,
    // edit, source_version }. A field the city's sources left unknown is null with the reason the last
    // source gave; one no source could read says so (`unavailable`, or the source's own code).
    function contractOf(key, answer, fields = CONTRACT_FIELDS) {
        const facts = {}, unknown = {};
        let meta = null;
        for (const field of fields) {
            const one = answer?.[field];
            const misses = one?.misses || [];
            meta = meta || one?.fact?.detail?.building || misses.find(miss => miss.detail?.building)?.detail.building || null;
            if (one?.state === 'known') {
                const fact = one.fact;
                facts[field] = { ...(fact.detail?.contract || {}), value: one.value, source: fact.sourceId, key: fact.key, raw: fact.raw,
                    ...(fact.sourceUrl ? { url: fact.sourceUrl } : {}), ...(fact.detail?.contract ? {} : { label: fact.sourceName }) };
                continue;
            }
            facts[field] = null;
            const failed = misses.find(miss => miss.code === 'unavailable');
            const last = failed || misses[misses.length - 1];
            if (failed) unknown[field] = { code: failed.sourceCode || 'unavailable', message: failed.message || '' };
            else if (last?.detail?.reason) unknown[field] = last.detail.reason;
        }
        const found = meta ? meta.found : Object.values(facts).some(Boolean);
        return { id: meta?.id || key, found, facts, unknown_reasons: unknown, edit: meta?.edit || null, source_version: meta?.version || null };
    }

    return { API_ROOT, CARD_FIELDS, CONTRACT_FIELDS, factIdOf, contractIdOf, apiRoot, read, readMany, remember, readUntilChanged, rowsOf, contractOf,
        builtWords, heritageWords, factRow, cardRows };
});
