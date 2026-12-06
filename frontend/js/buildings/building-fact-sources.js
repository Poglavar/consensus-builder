// Building fact sources: the readers behind the building fact store (building-fact-store.js), their
// registry (js/source-runtime.js, abstraction `building-facts`), a city's ordered list of them
// (`buildings.facts`, docs/building-facts.md) and the one question the app asks of existing buildings:
// `withFacts(records)` gives building records back stating the resolved facts and nothing else,
// whichever source stated each. Code that needs an existing building's height calls this and never a
// source.
// UMD: window.BuildingFactSources in the browser (one session per page), required by Node and by
// backend/test/building-fact-sources.test.js.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.BuildingFactSources = api;
})(typeof window !== 'undefined' ? window : null, function (root) {
    'use strict';
    const need = (name, path) => (root && root[name]) || (typeof require === 'function' ? require(path) : null);
    const runtime = need('SourceRuntime', '../source-runtime.js');
    const core = need('BuildingFactStore', './building-fact-store.js');

    // The source every city has: what a building source's own entry states of its buildings.
    const BUILDING_SOURCE = 'building-source';
    const SURVEY_ADAPTER = 'wcs-surface-terrain';

    // A number a source states as a number or as text; null for absent, empty, zero and negative.
    const stated = value => {
        const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
        return Number.isFinite(number) && number > 0 ? number : null;
    };
    const sourceOfKey = key => (key.indexOf(':') > 0 ? key.slice(0, key.indexOf(':')) : null);
    const miss = (building, field, code, message) => ({ building, field, value: null, reason: { code, message } });

    // Why a height survey gives no height for a building (height-survey.js estimate), in words.
    const REJECTIONS = Object.freeze({
        'outside-surveys': 'The survey does not cover it.',
        'no-footprint': 'It has no outline to measure under.',
        'smaller-than-a-cell': 'Its outline is smaller than one cell of the survey.',
        'no-survey-data': 'The survey has no data there.',
        'too-few-cells': 'Too few cells of the survey lie inside its outline.',
        'no-building-seen': 'The survey sees no building there.',
        'implausibly-tall': 'The survey reads an implausible height there.',
        'low-confidence': 'The survey\'s reading there is not reliable.'
    });

    const adapters = {
        // The building source's own entry: the height and storeys it states, named by that source. No
        // request: the entry is in hand. A map cell's entry states them as `height_m` and `floors`
        // (footprint-provider.js footprintEntry); a provider's own feature as `measured_height_m` and
        // `levels`, beside a `height_m` it may have worked out from the storeys, which is not a stated
        // height and is never read as one.
        record: (_config, context) => ({ fields: ['height_m', 'storeys'], sync: true,
            read: buildings => buildings.flatMap(({ key, record }) => {
                const props = (record && record.properties) || record || {};
                const sourceId = props.source || sourceOfKey(key) || undefined;
                const sourceName = (sourceId && context.nameOf?.(sourceId)) || undefined;
                const rows = [];
                const heightKey = 'measured_height_m' in props ? 'measured_height_m' : 'height_m';
                // A height another source's fact was written over (it carries that evidence) is not this source's own.
                const height = props.height_survey ? null : stated(props[heightKey]);
                if (height !== null) rows.push({ building: key, field: 'height_m', value: height, basis: 'stated', sourceId, sourceName, key: heightKey, raw: props[heightKey] });
                const storeysKey = 'floors' in props ? 'floors' : 'levels';
                const storeys = stated(props[storeysKey]);
                if (storeys !== null) rows.push({ building: key, field: 'storeys', value: storeys, basis: 'stated', sourceId, sourceName, key: storeysKey, raw: props[storeysKey] });
                return rows;
            }) }),
        // A height survey (height-survey.js, data/height-surveys.json): the height it measures under each
        // outline and, where it can read the roof, the eaves: where the building's walls end. An area source: `context.measure` reads one window of the survey per 600 m
        // around the buildings asked about, two windows at a time, so every building goes in one call.
        [SURVEY_ADAPTER]: (survey, context) => {
            if (typeof context.measure !== 'function') throw new Error('A height survey reader needs the session\'s measurer.');
            const rowsOf = ({ key, geometry }, result) => {
                if (!geometry) return [miss(key, 'height_m', 'no-footprint', REJECTIONS['no-footprint'])];
                if (!result || result.rejection === 'survey-unavailable') return [{ building: key, unavailable: `${survey.name || survey.id} did not answer.` }];
                // The measurer answers from the first survey that covers a building; another survey's reading is not this one's.
                const code = result.rejection || (result.survey && result.survey.id !== survey.id ? 'outside-surveys' : null);
                if (code) return [miss(key, 'height_m', code, REJECTIONS[code] || code)];
                // `roof`: what the survey reads the roof as ('pitched' or 'flat'), its own word, kept as evidence
                // and never stated as the roof's shape. `slidM`: how far ([east, north]) the outline was moved
                // onto the roof it was measured on.
                const roof = result.roof === 'pitched' || result.roof === 'flat' ? result.roof : null;
                const evidence = { id: survey.id, name: survey.name || survey.id, eaveM: stated(result.eaveM), confidence: result.confidence ?? null,
                    surveyedFrom: result.surveyedFrom || null, surveyedTo: result.surveyedTo || null, ...(roof ? { roof } : {}),
                    ...(Array.isArray(result.slidM) ? { slidM: result.slidM } : {}) };
                const row = field => ({ building: key, field, basis: 'measured', asOf: evidence.surveyedTo, detail: { survey: evidence } });
                // The eaves are stated only where the roof was read: a pitched roof's from its slope, a flat
                // roof's at its top. The percentile's eave of a roof not read stays evidence.
                const eaves = roof === 'pitched' ? evidence.eaveM : roof === 'flat' ? result.heightM : null;
                return [{ ...row('height_m'), value: result.heightM }, ...(eaves !== null ? [{ ...row('eave_m'), value: eaves }] : [])];
            };
            // A survey service that refused for being asked too often clears in about two minutes.
            return { fields: ['height_m', 'eave_m'], outlines: true, batch: { max: Infinity, concurrency: 1, timeoutMs: 15 * 60000, retryAfterMs: 120000 },
                async read(buildings, { signal = null } = {}) {
                    const outlined = buildings.filter(building => building.geometry);
                    const results = outlined.length ? await context.measure(outlined.map(building => ({ id: building.key, geometry: building.geometry })), { signal }) : new Map();
                    return buildings.flatMap(building => rowsOf(building, results.get(building.key)));
                } };
        }
    };
    const registry = runtime.createRegistry({ abstraction: 'building-facts', runtime: 'shared', required: ['read'],
        adapters: { record: { custom: false, create: adapters.record }, [SURVEY_ADAPTER]: { custom: false, create: adapters[SURVEY_ADAPTER] } },
        sources: [runtime.source('building-facts', 'record', { id: BUILDING_SOURCE, name: 'The building source\'s own record' })] });

    // The height surveys of data/height-surveys.json become sources of their own ids.
    function registerSurveys(surveys) {
        for (const survey of Array.isArray(surveys) ? surveys : []) {
            if (survey && typeof survey.id === 'string') registry.register(runtime.source('building-facts', SURVEY_ADAPTER, survey), { replace: true });
        }
    }
    // The list of a city that declares none: every height survey (each answers only inside its
    // coverage, at no cost outside it), then the building source's own record. A measured height over a
    // stated one, as rule results have read existing heights so far; a city that wants another order
    // declares `buildings.facts`.
    const defaultList = () => [...registry.sources().filter(source => source.adapter === SURVEY_ADAPTER).map(source => source.id), BUILDING_SOURCE];

    // A building record's key, `<source>:<id>`: a map feature's source and id, or a flat entry's id
    // (already `<source>:<id>` where raised-existing-buildings.js and present-state.js make them).
    function keyOfRecord(record) {
        const props = (record && record.properties) || record || {};
        const id = props.id ?? (record && record.id);
        if (id === undefined || id === null || String(id) === '') return null;
        return props.source && !String(id).startsWith(`${props.source}:`) ? `${props.source}:${id}` : String(id);
    }

    // What an answer makes of a building record, in the properties every reader of existing buildings
    // reads: `height_m` and `floors` (a provider's own feature also carries them as `measured_height_m`
    // and `levels`, kept in step). The record comes back stating the resolved value, as a number, and
    // nothing else: a value from another source than the record's own takes its place (a height as one a
    // source states, `height_source: 'measured'`, the name building-extrusion.js gives it, with the
    // survey's evidence where a survey measured it), and a value no listed source supplies is cleared,
    // so a calculation never reads a height the city's list left out. A height a better source could have
    // stated but did not answer for says so: `height_unanswered` lists the names of the sources that did
    // not answer, whether the record then has no height at all or the next source's in its place. null:
    // the record already says all of it.
    // A value written as the record's own property of the field's name, cleared where no listed source states it.
    const plain = key => (answer, props) => (answer.state === 'known'
        ? (props[key] !== answer.value ? { set: { [key]: answer.value }, drop: [] } : null)
        : (props[key] != null ? { set: { [key]: null }, drop: [] } : null));
    const WRITERS = Object.freeze({
        // Where a building's walls end, for the Growth rule (raised-existing-buildings.js).
        eave_m: plain('eave_m'),
        height_m(answer, props) {
            const alias = 'measured_height_m' in props;
            const silent = answer.state === 'unavailable' || answer.degraded
                ? [...new Set(answer.misses.filter(miss => miss.code === 'unavailable').map(miss => miss.sourceName))] : null;
            const set = {}, drop = [];
            if (silent && JSON.stringify(props.height_unanswered) !== JSON.stringify(silent)) set.height_unanswered = silent;
            if (!silent && props.height_unanswered != null) drop.push('height_unanswered');
            if (answer.state !== 'known') {
                if (props.height_m != null || props.measured_height_m != null) Object.assign(set, { height_m: null }, alias ? { measured_height_m: null } : {});
                for (const key of ['height_source', 'height_survey']) if (props[key] != null) drop.push(key);
                return Object.keys(set).length || drop.length ? { set, drop } : null;
            }
            const value = answer.value;
            if (props.height_m !== value) set.height_m = value;
            if (alias && props.measured_height_m !== value) set.measured_height_m = value;
            // Another source's height: one a source states, with the survey's evidence where a survey measured
            // it. The record's own: only its form is settled; how its source came by it stays as stated.
            if (answer.fact.via !== BUILDING_SOURCE) {
                const survey = answer.fact.detail?.survey || null;
                if (props.height_source !== 'measured') set.height_source = 'measured';
                if (survey && props.height_survey?.id !== survey.id) set.height_survey = survey;
                if (!survey && props.height_survey != null) drop.push('height_survey');
            }
            return Object.keys(set).length || drop.length ? { set, drop } : null;
        },
        storeys(answer, props) {
            const alias = 'levels' in props;
            if (answer.state !== 'known') return props.floors != null || props.levels != null ? { set: { floors: null, ...(alias ? { levels: null } : {}) }, drop: [] } : null;
            const set = {};
            if (props.floors !== answer.value) set.floors = answer.value;
            if (alias && props.levels !== answer.value) set.levels = answer.value;
            return Object.keys(set).length ? { set, drop: [] } : null;
        }
    });
    function patched(record, changes) {
        const feature = !!record && record.type === 'Feature';
        const props = { ...(feature ? record.properties : record) };
        for (const change of changes) {
            Object.assign(props, change.set);
            change.drop.forEach(key => { delete props[key]; });
        }
        return feature ? { ...record, properties: props } : props;
    }

    // One session's facts. `measure(buildings)`: the session's height survey measurer ([{ id, geometry }]
    // → Map id → result); `cityConfig()`: the city whose list applies; `ready`: resolves once the sources
    // are registered; `nameOf(sourceId)`: a building source's name.
    function createSession({ measure = null, cityConfig = () => null, ready = null, nameOf = null, storeOptions = {} } = {}) {
        const context = { measure, nameOf };
        const readers = new Map();
        const readerOf = id => {
            if (readers.has(id)) return readers.get(id);
            const source = registry.sources().find(entry => entry.id === id);
            if (!source) return null;
            const reader = { id, name: source.label, ...registry.open(id, context) };
            readers.set(id, reader);
            return reader;
        };
        const store = core.createStore({ readerOf, ...storeOptions });
        const listFor = config => core.listOf(Array.isArray(config?.buildings?.facts) ? config.buildings.facts : defaultList(), id => readerOf(id)?.fields || null);

        // The asked fields of buildings ([{ key, geometry, record }]) under the city's list:
        // Map key → { field: { state, value, fact, misses } } (building-fact-store.js get).
        async function get(buildings, fields, { signal = null, config = cityConfig() } = {}) {
            await ready;
            return store.get(listFor(config), buildings, fields, { signal });
        }

        // `records` (map features or flat entries with a geometry) in the same order, each stating its
        // height and storeys as resolved under the city's list and nothing else; a record the answers
        // leave as it was is returned as it is. `keyOf(record)` names a record (`<source>:<id>`); one
        // without a key is left alone. Every source is asked once for all of them.
        async function withFacts(records, { fields = ['height_m', 'storeys'], keyOf = keyOfRecord, signal = null, config = cityConfig() } = {}) {
            const unwritable = fields.filter(field => !Object.hasOwn(WRITERS, field));
            if (unwritable.length) throw new Error(`No building record property is written for: ${unwritable.join(', ')}`);
            const items = (records || []).map(record => ({ record, key: record ? keyOf(record) : null }));
            const answers = await get(items.filter(item => item.key).map(item => ({ key: String(item.key), geometry: item.record.geometry || null, record: item.record })), fields, { signal, config });
            return items.map(({ record, key }) => {
                const answer = key ? answers.get(String(key)) : null;
                if (!answer) return record;
                const props = record.type === 'Feature' ? record.properties || {} : record;
                const changes = fields.map(field => WRITERS[field](answer[field], props)).filter(Boolean);
                return changes.length ? patched(record, changes) : record;
            });
        }

        return Object.freeze({ get, withFacts, listFor,
            peek: (key, field, config = cityConfig()) => store.peek(listFor(config), key, field),
            forget: store.forget, subscribe: store.subscribe, stats: store.stats });
    }

    // The page's session: the height survey client's measurer (one per page, so the map's own readings
    // and these share what was measured) and the current city's list. The surveys register as soon as
    // their configuration has loaded.
    const surveysReady = root && root.HeightSurveyClient ? root.HeightSurveyClient.ready.then(registerSurveys) : null;
    let page = null;
    function pageSession() {
        if (page) return page;
        if (!root || !root.HeightSurveyClient) throw new Error('Building fact sources need the height survey client.');
        page = createSession({
            measure: (buildings, options) => root.HeightSurveyClient.measure(buildings, options),
            cityConfig: () => root.CityConfigManager?.getCurrentCityConfig?.() || null,
            ready: surveysReady,
            nameOf: id => root.SourceList?.KNOWN_NAMES?.[id] || null
        });
        return page;
    }

    return Object.freeze({ BUILDING_SOURCE, adapters, registry, registerSurveys, defaultList, keyOfRecord, createSession,
        withFacts: (...args) => pageSession().withFacts(...args),
        get: (...args) => pageSession().get(...args),
        peek: (...args) => pageSession().peek(...args),
        stats: () => pageSession().stats() });
});
