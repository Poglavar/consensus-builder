// The Effects section of the building editor: the neighbouring plots a design takes sunlight, sky or
// distance from (planning/neighbour-effects.js), listed under the Permitted check and coloured on the
// map. Which readings a place uses and their thresholds are its guides, a rule set's
// `neighbourGuides` (data/planning-sources.json); a place without them gets no section. Neighbours come from the map's parcels and buildings, their heights from the height survey
// where one covers them (the best measure, as the Permitted check uses), else their source's, else an
// estimate that the section counts. One assessment at a time, the newest design last.
(function (root) {
    'use strict';
    const log = (...args) => console.log(`[${new Date().toISOString()}] [neighbour-effects]`, ...args);
    const SUN_SCRIPT = 'vendor/suncalc-1.9.0/suncalc.js';
    // Red beyond a guide, orange under a guide's level within its allowance, green for a minor loss;
    // a crossed first check (its detailed reading decides) in the info colour.
    const STATUS_CLASS = { fail: 'neighbour-effect--fail', below: 'neighbour-effect--below', minor: 'neighbour-effect--minor', screen: 'neighbour-effect--screen' };

    // The assessment runs in a worker; answers are matched to requests by id.
    const WORKER_SCRIPT = 'js/planning/neighbour-effects-worker.js';
    let worker = null, nextId = 0;
    const pending = new Map();
    function inWorker(input, task = 'assess') {
        if (!worker) {
            worker = new Worker(root.appendBuildToken ? root.appendBuildToken(WORKER_SCRIPT) : WORKER_SCRIPT);
            worker.onmessage = ({ data }) => {
                const request = pending.get(data.id);
                pending.delete(data.id);
                if (data.error) request?.reject(new Error(data.error)); else request?.resolve(data.result);
            };
            worker.onerror = event => {
                const error = new Error(event.message || 'The neighbour effects worker failed');
                for (const request of pending.values()) request.reject(error);
                pending.clear();
                worker = null;
            };
        }
        const id = ++nextId;
        return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); worker.postMessage({ id, task, input }); });
    }

    let sunLoading = null;
    function sunCalc() {
        if (root.SunCalc) return Promise.resolve(root.SunCalc);
        sunLoading ??= new Promise((resolve, reject) => {
            const tag = document.createElement('script');
            tag.src = root.appendBuildToken ? root.appendBuildToken(SUN_SCRIPT) : SUN_SCRIPT;
            tag.onload = () => resolve(root.SunCalc);
            tag.onerror = () => { sunLoading = null; tag.remove(); reject(new Error(`Failed to load ${SUN_SCRIPT}`)); };
            document.head.appendChild(tag);
        });
        return sunLoading;
    }

    // The sunshine records (data/sunshine-records.json), read once; the station whose coverage holds
    // a point, or null. A failed read is logged, and then no sunlight-to-windows reading is taken.
    const SUNSHINE_DATA = 'data/sunshine-records.json';
    let stationsLoading = null;
    function sunshineStation(lng, lat) {
        stationsLoading ??= fetch(SUNSHINE_DATA, { cache: 'no-cache' })
            .then(response => { if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.json(); })
            .then(data => Array.isArray(data?.stations) ? data.stations : [])
            .catch(error => { console.error(`[${new Date().toISOString()}] [neighbour-effects] ${SUNSHINE_DATA} could not be read; sunlight to windows is not measured`, error); return []; });
        return stationsLoading.then(stations => stations.find(({ coverage: { bbox: [w, s, e, n] = [] } = {} }) =>
            lng >= w && lng <= e && lat >= s && lat <= n) || null);
    }
    // The year's sun, kept per station/mode and place (to 0.01°).
    // A guide with basis 'clear-sky' uses pure astronomical sun positions (works everywhere on Earth,
    // no weather station required). Otherwise uses the covering station's recorded sunshine hours
    // for probable sunlight hours (BRE BR 209), returning null when no station covers the place.
    const years = new Map();
    async function sunlightYear(guide, lng, lat) {
        const winter = root.NeighbourEffects.winterForLatitude
            ? root.NeighbourEffects.winterForLatitude(guide.winter, lat)
            : guide.winter;
        const winterKey = winter ? `${winter.from}-${winter.to}` : '';
        if (guide.basis === 'clear-sky') {
            const key = `clear-sky|${lng.toFixed(2)},${lat.toFixed(2)}|${winterKey}`;
            if (!years.has(key)) years.set(key, root.NeighbourEffects.sunYear(await sunCalc(), new Date().getUTCFullYear(), lat, lng, null, winter));
            return { station: null, basis: 'clear-sky', year: years.get(key) };
        }
        const station = await sunshineStation(lng, lat);
        if (!station) return { station: null, basis: null, year: null };
        const key = `${station.id}|${lng.toFixed(2)},${lat.toFixed(2)}|${winterKey}`;
        if (!years.has(key)) years.set(key, root.NeighbourEffects.sunYear(await sunCalc(), new Date().getUTCFullYear(), lat, lng, station.monthHours, winter));
        return { station, basis: 'probable', year: years.get(key) };
    }

    const metresBox = (bbox, reachM) => {
        const [w, s, e, n] = bbox, dLat = reachM / 110540, dLng = reachM / (111320 * Math.cos((s + n) / 2 * Math.PI / 180));
        return [w - dLng, s - dLat, e + dLng, n + dLat];
    };
    const crosses = (box, reach) => box[0] <= reach[2] && box[2] >= reach[0] && box[1] <= reach[3] && box[3] >= reach[1];
    // A map building with its height: a known one (a survey's or its source's), else the 3D view's
    // estimate, marked as such.
    // `id` is the building pool's key: map buildings carry no top-level id of their own.
    function standing(record, id) {
        const props = record.properties || {};
        const known = root.PlanningRuleTerms.buildingHeight(record);
        if (known.known) return { id, geometry: record.geometry, heightM: known.heightM, survey: known.survey?.name || null };
        const estimate = root.BuildingExtrusion.resolveBuildingHeight({ id: String(record.id ?? props.id ?? ''), heightM: props.height_m,
            levels: props.floors, building: props.building, areaM2: root.BuildingExtrusion.footprintAreaM2(record.geometry) });
        return { id, geometry: record.geometry, heightM: estimate.heightM, estimated: true };
    }

    // User-parametrized guide overrides (kept across runs until reset, like Plan stats assumptions).
    let customOverrides = null;
    function setCustomGuides(overrides) {
        customOverrides = overrides && typeof overrides === 'object' && Object.keys(overrides).length ? overrides : null;
    }
    const getCustomGuides = () => (customOverrides ? { ...customOverrides } : null);
    function resetCustomGuides() { customOverrides = null; }
    const customGuidesKey = () => (customOverrides ? JSON.stringify(customOverrides) : '');

    // The neighbour guides of a city: the first of its rule sets that states them, else the
    // universal clear-sky advisory guides (NeighbourEffects.DEFAULT_GUIDES). Known ones are kept,
    // so applies() answers at once and every city works out of the box.
    const known = new Map();
    const fallbackGuides = () => root.NeighbourEffects?.DEFAULT_GUIDES || null;
    function guidesFor(city = root.CityConfigManager?.getCurrentCityId?.()) {
        if (!known.has(city)) {
            const reading = (root.PlanningRestrictionFeed?.ruleSets?.(city) || Promise.resolve([]))
                .then(ruleSets => ruleSets.find(ruleSet => ruleSet.neighbourGuides)?.neighbourGuides || fallbackGuides())
                .catch(error => {
                    console.warn(`[${new Date().toISOString()}] [neighbour-effects] Rule-set guides for ${city} could not be read; using general guides`, error);
                    return fallbackGuides();
                });
            known.set(city, reading);
            reading.then(guides => {
                if (known.get(city) !== reading) return;
                known.set(city, { guides });
                // Controls drawn before the guides were known (a design card) show or stay hidden.
                if (city === root.CityConfigManager?.getCurrentCityId?.()) {
                    for (const control of root.document?.querySelectorAll?.('[data-neighbour-effects-control]') || []) {
                        if (!guides && control.getAttribute('data-neighbour-effects-control') === 'plan-code') continue;
                        control.hidden = !guides;
                    }
                }
            }, () => {});
        }
        const entry = known.get(city);
        return entry instanceof Promise ? entry : Promise.resolve(entry.guides);
    }
    // Every place can run neighbour effects (its rule-set guides when configured, else general
    // clear-sky advisory guides). Warm-loads rule-set guides on first call.
    function applies(city = root.CityConfigManager?.getCurrentCityId?.()) {
        if (!known.has(city)) guidesFor(city);
        const entry = known.get(city);
        if (entry && !(entry instanceof Promise)) return !!entry.guides;
        return !!fallbackGuides();
    }

    function resolveEffectiveGuides(own, extra = null) {
        const effects = root.NeighbourEffects;
        const base = own || extra ? (effects?.mergeGuides ? effects.mergeGuides(own || fallbackGuides(), extra) : { ...(own || {}), ...(extra || {}) }) : null;
        if (!base) return null;
        return customOverrides && effects?.mergeGuides
            ? effects.mergeGuides(base, customOverrides, { markCustom: true })
            : base;
    }

    // Runs the worker assessment over already-collected geometry inputs and a guide set.
    async function runWorkerAssessment({ site, lots, existing, proposed, footprints, place, surveys, baseGuides }, guides) {
        const effects = root.NeighbourEffects;
        const sun = guides.garden ? effects.sunPath(await sunCalc(), `${new Date().getUTCFullYear()}-${guides.garden.date}`, place.lat, place.lng) : null;
        const sunlight = guides.sunlight ? await sunlightYear(guides.sunlight, place.lng, place.lat) : { station: null, basis: null, year: null };
        const started = performance.now();
        const result = await inWorker({ site, lots, existing, proposed, sun, year: sunlight.year, guides });
        log(`${result.lots.length} of ${lots.length} plots affected, ${existing.length} buildings, ${Math.round(performance.now() - started)} ms`);
        const geometries = new Map(lots.map(lot => [lot.id, lot.geometry]));
        const answer = { status: result.lots.length ? 'affected' : 'clear', ...result, guides, geometries,
            surveys, sunshine: sunlight.station, sunlightBasis: sunlight.basis };
        inputs.set(answer, { site, lots, existing, proposed, footprints, place, surveys, baseGuides });
        return answer;
    }

    // Re-runs an assessment in memory with adjusted guide parameters (no parcel/building refetch).
    async function reassess(result, overrides) {
        const input = inputs.get(result);
        setCustomGuides(overrides);
        if (!input) return null;
        const nextGuides = customOverrides && root.NeighbourEffects?.mergeGuides
            ? root.NeighbourEffects.mergeGuides(input.baseGuides, customOverrides, { markCustom: true })
            : (root.NeighbourEffects?.mergeGuides ? root.NeighbourEffects.mergeGuides(input.baseGuides) : input.baseGuides);
        return runWorkerAssessment(input, nextGuides);
    }

    // `design`: { buildings: [{ id, footprint: Feature, heightM }] }. Answers the assessment with the
    // lot geometries it names and the guides it used, { status: 'notApplicable' } when explicitly
    // disabled, or { status: 'unavailable', reason }.
    // `design.guides` adds readings a plan's street code states (planning/eligibility.js
    // `neighbourGuides`, Strong Suburbs' 30° boundary) to the place's own guides.
    async function assessDesign(design) {
        const turf = root.turf, fabric = root.LiveParcelFabric, effects = root.NeighbourEffects;
        const own = await guidesFor();
        const baseGuides = own || design.guides
            ? (effects?.mergeGuides ? effects.mergeGuides(own || fallbackGuides(), design.guides) : { ...(own || {}), ...(design.guides || {}) })
            : null;
        const guides = resolveEffectiveGuides(own, design.guides);
        if (!guides) return { status: 'notApplicable', lots: [] };
        const proposed = (design.buildings || []).filter(building => building.footprint?.geometry && building.heightM > 0)
            .map(building => ({ id: building.id, geometry: building.footprint.geometry, heightM: building.heightM }));
        if (!proposed.length || !fabric?.peekBounds) return { status: 'none', lots: [] };
        const bbox = turf.bbox(turf.featureCollection(proposed.map(record => turf.feature(record.geometry))));
        const tallest = Math.max(...proposed.map(record => record.heightM));
        const reachM = Math.max(effects.MEASURE.minReachM, Math.min(effects.MEASURE.maxReachM, effects.MEASURE.reachFactor * tallest));
        const around = metresBox(bbox, reachM + effects.MEASURE.maxReachM / 2);
        if (typeof root.CadastralParcelRepository?.ensureBounds === 'function' && root.L?.latLngBounds) {
            await root.CadastralParcelRepository.ensureBounds(root.L.latLngBounds([around[1], around[0]], [around[3], around[2]]))
                .catch(error => console.warn('[neighbour-effects] Using only parcels already loaded', error));
        }
        const pieces = fabric.peekBounds(around, { includeCorridors: false }).filter(piece => ['Polygon', 'MultiPolygon'].includes(piece?.geometry?.type));
        const lots = pieces.map(piece => ({ id: String(piece.properties.parcelId), geometry: piece.geometry }));
        const footprints = proposed.map(record => turf.feature(record.geometry));
        const site = lots.filter(lot => footprints.some(footprint => { try { return turf.booleanIntersects(lot.geometry, footprint); } catch (_) { return false; } }))
            .map(lot => lot.geometry);
        // The map's buildings there, loaded whether or not the Built layer is shown.
        await root.ensureBuildingFootprintsForBounds?.([[around[1], around[0]], [around[3], around[2]]]);
        const pool = (root.buildingFeaturePool || []).filter(feature => feature?.geometry && crosses(turf.bbox(feature), around));
        const idOf = record => root.buildingPoolFeatureKey?.(record) || record.id;
        let measured = pool;
        // Their heights as the city's building facts give them (buildings/building-fact-sources.js).
        try { measured = await root.BuildingFactSources.withFacts(pool, { keyOf: idOf }); }
        catch (error) { console.error(`[${new Date().toISOString()}] [neighbour-effects] Building heights could not be read; source heights stand`, error); }
        // Every building needs an id of its own: readings name the wall's building, and the no-sky line
        // leaves a room's own building out of what obstructs it.
        const existing = measured.map((record, i) => standing(record, String(idOf(record) ?? `building-${i}`)));
        const surveys = [...new Set(existing.map(record => record.survey).filter(Boolean))];
        const place = { lat: (bbox[1] + bbox[3]) / 2, lng: (bbox[0] + bbox[2]) / 2 };
        return runWorkerAssessment({ site, lots, existing, proposed,
            footprints: new Map(pool.map((feature, i) => [String(idOf(feature) ?? `building-${i}`), feature])),
            place, surveys, baseGuides }, guides);
    }

    // ---- The no-sky line, on demand ----
    // The inputs of each assessment (by its worker result), for readings taken later.
    const inputs = new WeakMap();
    // The rooms of a plot's buildings from their estimated layouts: the layout Built X-ray shows
    // (estimated-layouts.js, the same inputs), with its rooms. A building X-ray gives no estimated
    // layout (a floor model of its own, another use, no height) has no rooms here either:
    // [{ buildingId, level, floorM, kind, ring, windows: [{ a, b, headM }] }] in lng/lat.
    async function roomsOf(records, footprints) {
        await root.__ensureFloorPlanModules?.();
        const plans = root.__buildingFloorPlans, layouts = root.EstimatedLayouts?.page(root);
        if (!plans || !layouts) throw new Error('The floor-plan planner did not load');
        const rooms = [];
        for (const record of records) {
            const footprint = footprints.get(record.id);
            if (!footprint) continue;
            let layout;
            try { layout = await layouts.existing(footprint, { emitRooms: true }); }
            catch (error) {
                if (error.code !== 'inputs-unavailable') throw error;
                log(`building ${record.id}: the ${error.what} its layout needs could not be loaded; its rooms are not measured`);
                continue;
            }
            for (const slice of layout?.planned.slices || []) {
                const floorPlans = slice.result?.floorPlans;
                if (!floorPlans) continue;
                const toLngLat = plans.registrationToLngLat(floorPlans);
                const layouts = new Map(floorPlans.layouts.map(layout => [layout.id, layout.architecture]));
                for (const storey of floorPlans.storeys) {
                    const architecture = layouts.get(storey.layoutId);
                    if (!architecture) continue;
                    const windows = architecture.openings.filter(opening => opening.kind === 'window' || opening.kind === 'glazedDoor');
                    for (const unit of architecture.apartmentRegions || []) for (const room of unit.rooms || []) {
                        const outline = room.polygons?.[0]?.[0];
                        if (!outline?.length) continue;
                        rooms.push({ buildingId: record.id, level: storey.level, floorM: storey.elevationM, kind: room.kind,
                            ring: [...outline, outline[0]].map(([u, v]) => toLngLat(u, v)),
                            windows: windows.filter(opening => opening.room === room.kind)
                                .map(opening => ({ a: toLngLat(...opening.a), b: toLngLat(...opening.b), headM: opening.sillM + opening.heightM })) });
                    }
                }
            }
        }
        return rooms;
    }
    // Measures the no-sky line on one listed plot of `result` and puts it on the plot: its reading, or
    // { status: 'same', rooms: 0 } when no room of the guide's kinds could be measured. The plot's
    // status and the order of the list follow.
    async function calculateNoSky(result, lot) {
        const input = inputs.get(result);
        if (!input || !result.guides?.noSky) return;
        const records = input.existing.filter(record => lot.buildingIds?.includes(record.id));
        const started = performance.now();
        const rooms = await roomsOf(records, input.footprints);
        const reading = await inWorker({ ...input, rooms, guide: result.guides.noSky }, 'noSky');
        lot.noSky = reading || { status: 'same', rooms: 0 };
        log(`no-sky line on plot ${lot.id}: ${rooms.length} rooms, ${lot.noSky.rooms} measured, ${lot.noSky.status}, ${Math.round(performance.now() - started)} ms`);
        const effects = root.NeighbourEffects;
        lot.status = effects.statusOf(lot);
        result.lots = effects.arrange(result.lots).flat();
    }

    // The newest design waits for the running assessment and replaces any design queued behind it;
    // a design that a newer one replaced is answered null.
    let running = null, queued = null;
    function assess(design, onResult) {
        queued?.onResult(null);
        queued = { design, onResult };
        if (running) return running;
        running = (async () => {
            while (queued) {
                const { design: next, onResult: answer } = queued;
                queued = null;
                let result;
                try { result = await assessDesign(next); }
                catch (error) {
                    console.error(`[${new Date().toISOString()}] [neighbour-effects] Effects could not be measured`, error);
                    result = { status: 'unavailable', lots: [], reason: error?.message || String(error) };
                }
                answer(queued ? null : result);
            }
        })().finally(() => { running = null; });
        return running;
    }

    // ---- Render ----
    const t = (key, params) => root.i18n.t(key, params);
    const format = () => root.CbFormat;
    const share = value => format().formatPercent(value, { maxFractionDigits: 0 });
    // One decimal: 26.6 % is under the 27 % guide, and must not read as 27 %.
    const sky = value => format().formatPercent(value, { ofHundred: true, maxFractionDigits: 1 });
    const metres = value => format().formatLength(value, { maxFractionDigits: 0 });
    // Readings to a tenth: 13.4 m → 12.8 m is a change, and must not read as 13 m → 13 m.
    const reading = value => format().formatLength(value, { maxFractionDigits: 1 });
    // Literal keys so the locale coverage test sees each one.
    const DIRECTION_KEYS = { n: 'neighbourEffects.direction.n', ne: 'neighbourEffects.direction.ne', e: 'neighbourEffects.direction.e', se: 'neighbourEffects.direction.se',
        s: 'neighbourEffects.direction.s', sw: 'neighbourEffects.direction.sw', w: 'neighbourEffects.direction.w', nw: 'neighbourEffects.direction.nw' };
    function element(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }
    // One icon per kind of reading, so a list can be read at a glance. Literal keys for the locale test.
    const KIND_ICONS = { garden: 'fa-sun', sunlight: 'fa-cloud-sun', sky: 'fa-cloud', noSky: 'fa-house-chimney-window', angle: 'fa-angle-up', splay: 'fa-ruler-combined', distance: 'fa-left-right', boundary: 'fa-mountain' };
    const KIND_KEYS = { garden: 'neighbourEffects.kind.garden', sunlight: 'neighbourEffects.kind.sunlight', sky: 'neighbourEffects.kind.sky', noSky: 'neighbourEffects.kind.noSky', angle: 'neighbourEffects.kind.angle',
        splay: 'neighbourEffects.kind.splay', distance: 'neighbourEffects.kind.distance', boundary: 'neighbourEffects.kind.boundary' };
    // The rooms the no-sky line is measured in, as the planner names them. Literal keys for the locale test.
    const ROOM_KEYS = { living: 'neighbourEffects.room.living', kitchen: 'neighbourEffects.room.kitchen', bedroom: 'neighbourEffects.room.bedroom' };
    function icon(kind, status) {
        const node = element('i', `fas ${KIND_ICONS[kind]} neighbour-effects__icon${status ? ` neighbour-effects__icon--${status}` : ''}`);
        node.setAttribute('aria-hidden', 'true');
        return node;
    }
    // A guide's day (MM-DD) in the reader's language: "21 March".
    const dayOf = monthDay => new Intl.DateTimeFormat(format().currentLocale(), { day: 'numeric', month: 'long', timeZone: 'UTC' })
        .format(new Date(`2000-${monthDay}T12:00:00Z`));
    const ratio = value => format().formatNumber(value, { maxFractionDigits: 2 });
    const degrees = value => `${format().formatNumber(value, { maxFractionDigits: 0 })}°`;
    // A reading in words, with the place's guide for it; a crossed first check says which reading decides.
    function readingText(lot, kind, guides) {
        const text = kindText(lot, kind, guides);
        return lot[kind].status === 'screen' ? `${text}. ${t('neighbourEffects.screen', { reading: t(KIND_KEYS[guides[kind].then]) })}` : text;
    }
    function kindText(lot, kind, guides) {
        const value = lot[kind];
        if (kind === 'angle') return t('neighbourEffects.angle', { after: degrees(value.after), before: degrees(value.before), degrees: degrees(guides.angle.degrees) });
        if (kind === 'splay') return t('neighbourEffects.splay', { depth: reading(value.after), degrees: degrees(guides.splay.degrees) });
        if (kind === 'boundary') return t('neighbourEffects.boundary', { after: degrees(value.after), before: degrees(value.before), degrees: degrees(guides.boundary.degrees) });
        if (kind === 'garden') return t('neighbourEffects.garden', { hours: format().formatNumber(guides.garden.hours), date: dayOf(guides.garden.date),
            before: share(value.before), after: share(value.after), share: share(guides.garden.share), ratio: ratio(guides.garden.ratio) });
        if (kind === 'noSky') return t('neighbourEffects.noSky', { room: ROOM_KEYS[value.room] ? t(ROOM_KEYS[value.room]) : value.room,
            // The storey in the reader's numbering (storey-numbering.js: Russian and Kazakh call street level floor 1).
            floor: root.StoreyNumbering.storeyLabel(value.level, (key, _fallback, params) => t(key, params)),
            before: share(value.before), after: share(value.after), ratio: ratio(value.ratio) });
        if (kind === 'sunlight') {
            const key = guides.sunlight?.basis === 'clear-sky' ? 'neighbourEffects.sunlightClearSky' : 'neighbourEffects.sunlight';
            return t(key, { after: sky(value.after), winterAfter: sky(value.winterAfter),
                before: sky(value.before), winterBefore: sky(value.winterBefore), percent: sky(guides.sunlight.percent), winterPercent: sky(guides.sunlight.winterPercent) });
        }
        if (kind === 'sky') return t('neighbourEffects.sky', { before: sky(value.before), after: sky(value.after),
            percent: sky(guides.sky.percent), ratio: ratio(guides.sky.ratio) });
        return value.before === null ? t('neighbourEffects.distanceNew', { after: reading(value.after), metres: metres(guides.distance.metres) })
            : t('neighbourEffects.distance', { before: reading(value.before), after: reading(value.after), metres: metres(guides.distance.metres) });
    }
    const expandedPlots = new WeakMap();
    const expandedSet = container => {
        let set = expandedPlots.get(container);
        if (!set) { set = new Set(); expandedPlots.set(container, set); }
        return set;
    };
    function setPlotExpanded(container, id, open) {
        if (!container) return;
        const set = expandedSet(container);
        if (open) set.add(id); else set.delete(id);
        const escaped = root.CSS?.escape ? root.CSS.escape(id) : id;
        const name = container.querySelector?.(`.neighbour-effects__name[data-plot-id="${escaped}"]`);
        const item = name?.closest?.('.neighbour-effects__plot');
        const readings = item?.querySelector?.('.neighbour-effects__readings');
        if (name) name.setAttribute('aria-expanded', String(!!open));
        if (readings) readings.hidden = !open;
    }
    function plotItem(lot, container, result) {
        const effects = root.NeighbourEffects, guides = result.guides;
        const item = element('li', `neighbour-effects__plot neighbour-effects__plot--${lot.status}`);
        const isExpanded = expandedSet(container).has(lot.id) || pinned === lot.id;
        // The plot's name points at it on the map: hover or focus highlights it, a click expands
        // its readings, pins it on the map, and brings it into view.
        const name = element('button', 'cb-link neighbour-effects__name');
        name.type = 'button';
        name.dataset.plotId = lot.id;
        name.setAttribute('aria-pressed', String(pinned === lot.id && !pinnedKind));
        name.setAttribute('aria-expanded', String(isExpanded));
        const chevron = element('i', 'fas fa-chevron-right neighbour-effects__chevron');
        chevron.setAttribute('aria-hidden', 'true');
        name.append(chevron, t('neighbourEffects.plot', { direction: t(DIRECTION_KEYS[lot.direction]), distance: metres(lot.distanceM) }));
        name.addEventListener('mouseenter', () => highlight(lot.id, true));
        name.addEventListener('focus', () => highlight(lot.id, true));
        name.addEventListener('mouseleave', () => highlight(lot.id, false));
        name.addEventListener('blur', () => highlight(lot.id, false));
        name.addEventListener('click', () => {
            const willOpen = lines.hidden;
            const set = expandedSet(container);
            if (willOpen) set.add(lot.id); else set.delete(lot.id);
            name.setAttribute('aria-expanded', String(willOpen));
            lines.hidden = !willOpen;
            if (willOpen) {
                if (pinned !== lot.id || pinnedKind) pin(lot.id, container);
                else focusCamera(lot.id);
            } else if (pinned === lot.id) {
                pin(lot.id, container, pinnedKind);
            }
        });
        // Status icons beside the plot label and items inside the expanded list share the exact
        // same KINDS order and status colours (including 21 March garden and on-demand Room daylight).
        const badges = element('span', 'neighbour-effects__badges');
        const lines = element('ul', 'neighbour-effects__readings');
        lines.hidden = !isExpanded;
        const changedByKind = new Map(effects.changes(lot).map(entry => [entry.kind, entry.status]));
        for (const kind of effects.KINDS) {
            const changedStatus = changedByKind.get(kind) || null;
            let status = changedStatus;
            let title = t(KIND_KEYS[kind]);
            if (!status && kind === 'garden' && guides.garden && lot.garden) {
                status = 'minor';
                title = `${t(KIND_KEYS.garden)} (${dayOf(guides.garden.date)})`;
            } else if (!status && kind === 'noSky' && guides.noSky && lot.buildingIds?.length) {
                status = lot.noSky ? 'minor' : 'pending';
            }
            if (!status) continue;
            const badge = icon(kind, status);
            badge.title = title;
            badges.append(badge);
            if (changedStatus) {
                const line = element('li', `neighbour-effects__reading neighbour-effects__reading--${status}`);
                const control = element('button', 'cb-link neighbour-effects__reading-btn');
                control.type = 'button';
                control.dataset.plotId = lot.id;
                control.dataset.readingKind = kind;
                control.setAttribute('aria-pressed', String(pinned === lot.id && pinnedKind === kind));
                control.append(icon(kind, status), ' ', readingText(lot, kind, guides));
                const onEnter = () => highlight(lot.id, true, kind);
                const onLeave = () => highlight(lot.id, false, kind);
                if (kind === 'boundary' || kind === 'angle') {
                    line.addEventListener('mouseenter', onEnter);
                    line.addEventListener('mouseleave', onLeave);
                } else {
                    control.addEventListener('mouseenter', onEnter);
                    control.addEventListener('mouseleave', onLeave);
                }
                control.addEventListener('focus', onEnter);
                control.addEventListener('blur', onLeave);
                control.addEventListener('click', () => pin(lot.id, container, kind));
                line.append(control);
                if (kind === 'boundary' || kind === 'angle') {
                    const explainer = angleExplainerBox(lot, kind, guides);
                    const visible = (lit === lot.id && litKind === kind) || (pinned === lot.id && pinnedKind === kind);
                    explainer.hidden = !visible;
                    explainerList(container).push(explainer);
                    line.append(explainer);
                }
                lines.append(line);
                if (kind === 'garden' && guides.garden && lot.garden) lines.append(dayControls(lot, container, result, status));
            } else if (kind === 'garden') {
                // Garden sunlight meets guide unchanged: 21 March animation still appears in garden's slot.
                lines.append(dayControls(lot, container, result, status));
            } else if (kind === 'noSky') {
                // The no-sky line is measured on demand: it lays out the rooms of the plot's buildings first.
                const line = element('li', `neighbour-effects__reading neighbour-effects__reading--${status}`);
                line.append(icon('noSky', status), ' ');
                if (lot.noSky) line.append(lot.noSky.rooms ? t('neighbourEffects.noSkySame', { count: lot.noSky.rooms }) : t('neighbourEffects.noSkyNone'));
                else {
                    const button = element('button', 'btn btn-sm neighbour-effects__calculate', t('neighbourEffects.calculate'));
                    button.type = 'button';
                    button.addEventListener('click', () => {
                        const work = calculateNoSky(result, lot);
                        root.BusyControl?.track?.(button, work);
                        work.then(() => {
                            const map = shownOn;
                            render(container, result);
                            if (map) show(map, result);
                        }, error => {
                            console.error(`[${new Date().toISOString()}] [neighbour-effects] The no-sky line could not be measured on plot ${lot.id}`, error);
                            line.replaceChildren(icon('noSky', 'pending'), ' ', t('neighbourEffects.noSkyFailed', { reason: error?.message || String(error) }));
                        });
                    });
                    line.append(t('neighbourEffects.noSkyPrompt'), ' ', button);
                }
                lines.append(line);
            }
        }
        // Compensation estimator: when a street code compensates plots over its boundary angle, let
        // the reader enter an assumed market-value loss for this plot and see the estimated payout.
        if (guides.boundary?.effect === 'compensation' && lot.boundary?.status === 'fail') lines.append(estimateControls(lot, guides.boundary));
        item.append(name, ' ', badges, lines);
        return item;
    }
    // Local-only payout estimator for a plot eligible for boundary compensation (e.g. Strong Suburbs
    // para 54, 150% of market-value loss). Never writes to any agreement.
    function estimateControls(lot, boundaryGuide) {
        const multiple = Number.isFinite(boundaryGuide?.multipleBasisPoints) && boundaryGuide.multipleBasisPoints > 0 ? boundaryGuide.multipleBasisPoints : 15000;
        const multipleText = `${format().formatNumber(multiple / 10000, { maxFractionDigits: 2 })}×`;
        const currency = root.CityMoney?.currencyOf?.(root.CityConfigManager?.getCurrentCity?.()) || 'GBP';
        const formatMoney = units => {
            if (!Number.isFinite(units) || units < 0) return '—';
            const cents = Math.round(units * 100);
            const est = root.AgreementPresentation?.estimateCompensationCents
                ? root.AgreementPresentation.estimateCompensationCents(cents, multiple)
                : Math.round(cents * multiple / 10000);
            if (root.AgreementPresentation?.moneyText) return root.AgreementPresentation.moneyText(est, currency);
            return `${format().formatNumber(est / 100, { maxFractionDigits: 2 })} ${currency}`;
        };
        const formatRaw = units => (root.AgreementPresentation?.moneyText
            ? root.AgreementPresentation.moneyText(Math.round(units * 100), currency)
            : `${format().formatNumber(units, { maxFractionDigits: 0 })} ${currency}`);
        const defaultLoss = 5000;
        const li = element('li', 'neighbour-effects__estimate-item');
        const details = element('details', 'neighbour-effects__estimate');
        details.dataset.neighbourEstimate = String(lot.id);
        details.append(element('summary', '', t('neighbourEffects.estimateTitle')));
        const panel = element('div', 'neighbour-effects__estimate-panel');
        const label = element('label', 'neighbour-effects__estimate-label');
        label.append(element('span', '', t('neighbourEffects.estimateLoss', { currency })));
        const slider = element('input', 'neighbour-effects__estimate-slider');
        slider.type = 'range';
        slider.min = '0';
        slider.max = '50000';
        slider.step = '500';
        slider.value = String(defaultLoss);
        slider.setAttribute('aria-valuetext', formatRaw(defaultLoss));
        const input = element('input', 'neighbour-effects__estimate-input');
        input.type = 'number';
        input.min = '0';
        input.step = '100';
        input.value = String(defaultLoss);
        input.setAttribute('aria-label', t('neighbourEffects.estimateLoss', { currency }));
        label.append(slider, input);
        const output = element('output', 'neighbour-effects__estimate-output');
        output.setAttribute('role', 'status');
        const note = element('p', 'neighbour-effects__estimate-note', t('neighbourEffects.estimateNote'));
        const update = units => {
            output.textContent = t('neighbourEffects.estimateOutput', { multiple: multipleText, amount: formatMoney(units) });
            if (Number.isFinite(Number(slider.value))) slider.setAttribute('aria-valuetext', formatRaw(Number(slider.value)));
        };
        slider.addEventListener('input', () => { input.value = slider.value; update(Number(slider.value)); });
        input.addEventListener('input', () => {
            const raw = input.value.trim();
            const units = raw === '' ? NaN : Number(raw);
            if (Number.isFinite(units) && units >= 0) {
                if (units > Number(slider.max)) slider.max = String(Math.ceil(units / 1000) * 1000);
                slider.value = String(units);
            }
            update(units);
        });
        update(defaultLoss);
        panel.append(label, output, note);
        details.append(panel);
        li.append(details);
        return li;
    }
    // Component list: all plots, or only those where one checked component changed (hover previews
    // just that component on the map; click filters both the list and the map).
    function filters(container, result, kind) {
        const group = element('div', 'neighbour-effects__filters');
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', t('neighbourEffects.filterLabel'));
        const option = (value, label, count) => {
            const control = element('button', 'btn btn-sm neighbour-effects__filter');
            control.type = 'button';
            control.dataset.effectFilter = value || 'all';
            control.setAttribute('aria-pressed', String(kind === value));
            if (value) control.append(icon(value), ' ');
            control.append(`${label} (${count})`);
            control.disabled = !count;
            control.addEventListener('mouseenter', () => { if (count) previewKind(value); });
            control.addEventListener('focus', () => { if (count) previewKind(value); });
            control.addEventListener('mouseleave', () => previewKind(undefined));
            control.addEventListener('blur', () => previewKind(undefined));
            control.addEventListener('click', () => {
                previewFilterKind = null;
                activeFilterKind = value;
                render(container, result, { kind: value });
                syncFocus();
                changed();
            });
            return control;
        };
        group.append(option(null, t('neighbourEffects.filterAll'), result.lots.length));
        // Only the readings this place's guides use.
        for (const each of root.NeighbourEffects.KINDS.filter(kind => result.guides[kind])) {
            group.append(option(each, t(KIND_KEYS[each]), result.lots.filter(lot => lot[each] && lot[each].status !== 'same').length));
        }
        return group;
    }
    // What "beyond a guide" means here, a click away: the place's guides, and whether they bind.
    function guidesNote(guides) {
        const details = element('details', 'neighbour-effects__guides');
        details.append(element('summary', '', t('neighbourEffects.guidesTitle')),
            element('p', '', t('neighbourEffects.guidesText', { source: guides.label || '' })),
            // What the standard itself says the grades mean, as configured with it.
            ...(guides.note ? [element('p', 'neighbour-effects__note', guides.note)] : []),
            element('p', '', t(guides.binding ? 'neighbourEffects.guidesBinding' : 'neighbourEffects.guidesAdvice')));
        return details;
    }
    // Parametrized thresholds: lets any reader in any city adjust the active guide values (equinox
    // or solstice date, garden sun hours, clear-sky vs. probable window sunlight, sky VSC %, facing
    // distance, window/boundary elevation angles) and re-run immediately in memory.
    function paramsControl(container, result) {
        const guides = result?.guides;
        if (!guides) return null;
        const details = element('details', 'neighbour-effects__params');
        details.dataset.neighbourParams = '';
        details.append(element('summary', '', t('neighbourEffects.paramsTitle')));
        const grid = element('div', 'neighbour-effects__params-grid');
        const field = (labelText, control) => {
            const wrap = element('label', 'neighbour-effects__param');
            wrap.append(element('span', 'neighbour-effects__param-label', labelText), control);
            return wrap;
        };
        const numInput = (name, value, { min = 0, max = 100, step = 1 } = {}) => {
            const input = element('input', 'neighbour-effects__param-input');
            input.type = 'number';
            input.dataset.neighbourParam = name;
            input.min = String(min);
            input.max = String(max);
            input.step = String(step);
            input.value = value === null || value === undefined ? '0' : String(value);
            return input;
        };
        const dateSelect = element('select', 'neighbour-effects__param-select');
        dateSelect.dataset.neighbourParam = 'gardenDate';
        const currentDate = guides.garden?.date || '03-21';
        const dateChoices = [
            ['03-21', t('neighbourEffects.paramDateEquinox')],
            ['06-21', t('neighbourEffects.paramDateSummer')],
            ['12-21', t('neighbourEffects.paramDateWinter')]
        ];
        if (!dateChoices.some(([val]) => val === currentDate)) dateChoices.unshift([currentDate, dayOf(currentDate)]);
        for (const [value, label] of dateChoices) {
            const opt = element('option', '', label);
            opt.value = value;
            if (value === currentDate) opt.selected = true;
            dateSelect.append(opt);
        }
        const hoursInput = numInput('gardenHours', guides.garden?.hours ?? 0, { min: 0, max: 12, step: 0.5 });
        const skyInput = numInput('skyPercent', guides.sky?.percent ?? 0, { min: 0, max: 39, step: 1 });
        const basisSelect = element('select', 'neighbour-effects__param-select');
        basisSelect.dataset.neighbourParam = 'sunlightBasis';
        const currentBasis = !guides.sunlight ? 'off' : guides.sunlight.basis === 'clear-sky' ? 'clear-sky' : 'probable';
        for (const [value, label] of [
            ['clear-sky', t('neighbourEffects.paramSunlightClearSky')],
            ['probable', t('neighbourEffects.paramSunlightProbable')],
            ['off', t('neighbourEffects.paramOff')]
        ]) {
            const opt = element('option', '', label);
            opt.value = value;
            if (value === currentBasis) opt.selected = true;
            basisSelect.append(opt);
        }
        const distanceInput = numInput('distanceMetres', guides.distance?.metres ?? 0, { min: 0, max: 100, step: 1 });
        const angleInput = numInput('angleDegrees', guides.angle?.degrees ?? 0, { min: 0, max: 85, step: 1 });
        const boundaryInput = numInput('boundaryDegrees', guides.boundary?.degrees ?? 0, { min: 0, max: 85, step: 1 });
        grid.append(
            field(t('neighbourEffects.paramGardenDate'), dateSelect),
            field(t('neighbourEffects.paramGardenHours'), hoursInput),
            field(t('neighbourEffects.paramSkyPercent'), skyInput),
            field(t('neighbourEffects.paramSunlightMode'), basisSelect),
            field(t('neighbourEffects.paramDistanceMetres'), distanceInput),
            field(t('neighbourEffects.paramAngleDegrees'), angleInput),
            field(t('neighbourEffects.paramBoundaryDegrees'), boundaryInput)
        );
        const actions = element('div', 'neighbour-effects__params-actions');
        const applyBtn = element('button', 'btn btn-sm', t('neighbourEffects.paramsApply'));
        applyBtn.type = 'button';
        applyBtn.dataset.neighbourParamAction = 'apply';
        const resetBtn = element('button', 'btn btn-sm', t('neighbourEffects.paramsReset'));
        resetBtn.type = 'button';
        resetBtn.dataset.neighbourParamAction = 'reset';
        resetBtn.disabled = !customOverrides && !guides.custom;
        const readPositive = input => {
            const v = Number(input.value);
            return Number.isFinite(v) && v > 0 ? v : 0;
        };
        const runUpdate = async overrides => {
            const map = shownOn;
            busy(container, true);
            try {
                const next = await reassess(result, overrides);
                if (next) {
                    render(container, next);
                    if (map) show(map, next);
                }
            } catch (error) {
                console.error(`[${new Date().toISOString()}] [neighbour-effects] Reassessment failed`, error);
                root.showStyledAlert?.(error?.message || String(error));
            } finally {
                busy(container, false);
            }
        };
        applyBtn.addEventListener('click', () => {
            const defaults = fallbackGuides() || {};
            const hours = readPositive(hoursInput);
            const skyPct = readPositive(skyInput);
            const distM = readPositive(distanceInput);
            const angleDeg = readPositive(angleInput);
            const boundaryDeg = readPositive(boundaryInput);
            const basisMode = basisSelect.value;
            const overrides = {
                garden: hours > 0 ? { ...(defaults.garden || { share: 0.5, ratio: 0.8 }), ...(guides.garden || {}), date: dateSelect.value, hours } : null,
                sky: skyPct > 0 ? { ...(defaults.sky || { ratio: 0.8 }), ...(guides.sky || {}), percent: skyPct } : null,
                sunlight: basisMode === 'off' ? null : { ...(defaults.sunlight || { percent: 25, winterPercent: 5, winter: { from: '09-21', to: '03-21' }, ratio: 0.8, lossPercent: 4, facingDeg: 90 }), ...(guides.sunlight || {}), basis: basisMode },
                distance: distM > 0 ? { metres: distM } : null,
                angle: angleDeg > 0 ? { ...(guides.angle || (skyPct > 0 ? { then: 'sky' } : {})), degrees: angleDeg } : null,
                boundary: boundaryDeg > 0 ? { ...(guides.boundary || {}), degrees: boundaryDeg } : null
            };
            const work = runUpdate(overrides);
            root.BusyControl?.track?.(applyBtn, work);
        });
        resetBtn.addEventListener('click', () => {
            const work = runUpdate(null);
            root.BusyControl?.track?.(resetBtn, work);
        });
        actions.append(applyBtn, resetBtn);
        details.append(grid, actions);
        return details;
    }
    // The heading's icon turns into a spinner while the section measures (BusyControl's .cb-busy);
    // the last result stays readable meanwhile.
    function busy(container, on) {
        if (!container) return;
        container.querySelector?.('.neighbour-effects__title')?.classList.toggle('cb-busy', on);
        if (on) container.setAttribute('aria-busy', 'true'); else container.removeAttribute('aria-busy');
    }
    // Fills `container`: a heading, the plots beyond a guide and those within the guides (largest
    // loss first, optionally only one kind of reading), what the guides are, and the basis.
    // `result` null while measuring.
    const shownKind = new WeakMap();
    function render(container, result, { kind } = {}) {
        if (!container) return;
        if (kind === undefined) kind = shownKind.get(container) ?? null;
        shownKind.set(container, kind);
        // A day being played belongs to the list it was started from.
        if (played?.container === container) stopDay();
        const status = result?.status || 'measuring';
        // A place without neighbour guides has no section.
        container.hidden = status === 'notApplicable';
        if (status === 'notApplicable') { container.replaceChildren(); return; }
        container.dataset.status = status === 'affected' && result.lots.some(lot => lot.status === 'fail') ? 'fail' : status;
        // While measuring, the heading's icon is a spinner (BusyControl's .cb-busy).
        const title = element('h3', `cb-kicker neighbour-effects__title${status === 'measuring' ? ' cb-busy' : ''}`);
        const titleIcon = element('i', 'fas fa-house-circle-exclamation');
        titleIcon.setAttribute('aria-hidden', 'true');
        title.append(titleIcon, ' ', t('neighbourEffects.title'));
        container.replaceChildren(title);
        if (status === 'measuring') container.setAttribute('aria-busy', 'true'); else container.removeAttribute('aria-busy');
        if (status === 'none') { container.append(element('p', 'neighbour-effects__headline', t('neighbourEffects.noBuildings'))); return; }
        if (status === 'measuring') { container.append(element('p', 'neighbour-effects__headline', t('neighbourEffects.measuring'))); return; }
        if (status === 'unavailable') { container.append(element('p', 'neighbour-effects__headline', t('neighbourEffects.unavailable', { reason: result.reason || '' }))); return; }
        if (status === 'clear') container.append(element('p', 'neighbour-effects__headline', t('neighbourEffects.clear')));
        else {
            const fails = result.lots.filter(lot => lot.status === 'fail').length;
            container.append(element('p', 'neighbour-effects__headline', t('neighbourEffects.summary', { count: result.lots.length, fail: fails })),
                filters(container, result, kind));
            const [beyond, below, minor] = root.NeighbourEffects.arrange(result.lots, { kind });
            const beyondKey = result.guides.binding ? 'neighbourEffects.groupBeyondBinding' : 'neighbourEffects.groupBeyond';
            // The list the map points into: a plot clicked on the map is selected here.
            listed = container;
            readingExplainers.set(container, []);
            for (const [lots, key, group] of [[beyond, beyondKey, 'beyond'], [below, 'neighbourEffects.groupBelow', 'below'], [minor, 'neighbourEffects.groupMinor', 'minor']]) {
                if (!lots.length) continue;
                container.append(element('h4', `neighbour-effects__group neighbour-effects__group--${group}`, t(key, { count: lots.length })));
                const list = element('ul', 'neighbour-effects__plots');
                for (const lot of lots) list.append(plotItem(lot, container, result));
                container.append(list);
            }
            container.append(guidesNote(result.guides));
        }
        const params = paramsControl(container, result);
        if (params) container.append(params);
        const heights = result.surveys.length ? t('neighbourEffects.heightsSurvey', { source: result.surveys.join(', ') }) : t('neighbourEffects.heightsSource');
        container.append(element('p', 'neighbour-effects__basis', t('neighbourEffects.basis', { heights })));
        if (result.estimated) container.append(element('p', 'neighbour-effects__basis', t('neighbourEffects.estimated', { count: result.estimated })));
        // Where the annual sunlight hours come from: clear-sky sun geometry, weather-station
        // probable hours, or that no weather records cover the place for a probable-sunlight guide.
        if (result.guides?.sunlight) {
            const clearSky = result.sunlightBasis === 'clear-sky' || (result.guides.sunlight.basis === 'clear-sky' && !result.sunshine);
            container.append(element('p', 'neighbour-effects__basis', clearSky
                ? t('neighbourEffects.sunshineClearSky')
                : result.sunshine
                    ? t('neighbourEffects.sunshine', { station: result.sunshine.name, period: result.sunshine.period, source: result.sunshine.source?.name || '' })
                    : t('neighbourEffects.noSunshine')));
        }
    }

    // ---- A garden's day, played ----
    // The garden guide's day (21 March in England) for one listed plot: Play runs the sun through it in
    // the 3D model view (three-sun.js showInstant; the scene's own shadows move, nothing is rebuilt)
    // and the plot's garden points turn sun, shade or lost (in sun before the design, in shade after)
    // on both maps, with the share of the garden in sun before and after at that time. The points'
    // sun and shade come from the worker once per plot (NeighbourEffects.gardenDay), so a step only
    // recolours them. Under reduced motion Play steps an hour; the slider moves 10 minutes a step.
    const DAY_STEP_MS = 300;        // one 10-minute step of the day every 0.3 s while playing: 12 h in about 22 s
    const REDUCED_STEPS = 6;        // under reduced motion, Play moves an hour a press
    const TZ_SCRIPT = 'vendor/tz-lookup-11.7.0/tz.js';
    let played = null, tzLoading = null;
    const reducedMotion = () => !!(root.__reducedMotion || root.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    function timeZoneAt(lat, lng) {
        if (!root.tzlookup) {
            tzLoading ??= new Promise((resolve, reject) => {
                const tag = document.createElement('script');
                tag.src = root.appendBuildToken ? root.appendBuildToken(TZ_SCRIPT) : TZ_SCRIPT;
                tag.onload = resolve;
                tag.onerror = () => { tzLoading = null; tag.remove(); reject(new Error(`Failed to load ${TZ_SCRIPT}`)); };
                document.head.appendChild(tag);
            });
            return tzLoading.then(() => root.tzlookup(lat, lng));
        }
        return Promise.resolve(root.tzlookup(lat, lng));
    }
    // One plot's garden through the guide's day, measured in the worker from the assessment's inputs,
    // with the place's time zone for the clock: gardenDay's answer plus { timeZone, date } (MM-DD), or null.
    async function gardenDayOf(result, lot) {
        const input = inputs.get(result), guide = result.guides?.garden, geometry = result.geometries?.get(lot.id);
        if (!input || !guide || !geometry) return null;
        const started = performance.now();
        const sun = root.NeighbourEffects.sunDay(await sunCalc(), `${new Date().getUTCFullYear()}-${guide.date}`, input.place.lat, input.place.lng);
        const [answer, timeZone] = await Promise.all([inWorker({ site: input.site, existing: input.existing, proposed: input.proposed, lot: { geometry }, day: sun, guide }, 'gardenDay'),
            timeZoneAt(input.place.lat, input.place.lng)]);
        log(`garden day on plot ${lot.id}: ${answer?.points.length ?? 0} points, ${answer?.steps.length ?? 0} steps, ${Math.round(performance.now() - started)} ms`);
        return answer ? { ...answer, timeZone, date: guide.date } : null;
    }
    // Each point's state at a step: sun (in sun after), lost (in sun before, not after), gained (the
    // other way) or shade (in neither).
    const stateAt = (data, index) => data.steps[index].after.map((after, i) => (after ? (data.steps[index].before[i] ? 'sun' : 'gained') : data.steps[index].before[i] ? 'lost' : 'shade'));
    // The day shown, for the 3D model view (three-mode.js): { lotId, points: [[lng, lat]], states, instant } or null.
    function day() {
        if (!played?.data) return null;
        return { lotId: played.lot.id, points: played.data.points, states: stateAt(played.data, played.index), instant: played.data.steps[played.index].instant };
    }
    const dayChanged = () => { drawDay(); root.dispatchEvent?.(new CustomEvent('neighbourEffectsDayChanged')); };
    function dayControls(lot, container, result, iconStatus = 'minor') {
        const line = element('li', 'neighbour-effects__day');
        const date = dayOf(result.guides.garden.date);
        const play = element('button', 'btn btn-sm neighbour-effects__day-play');
        play.type = 'button';
        const stop = element('button', 'btn btn-sm neighbour-effects__day-stop', t('neighbourEffects.dayStop'));
        stop.type = 'button';
        const slider = element('input', 'neighbour-effects__day-time');
        slider.type = 'range';
        slider.min = '0';
        slider.step = '1';
        const label = element('label', 'neighbour-effects__day-label');
        label.append(element('span', '', t('neighbourEffects.dayTime', { date })), slider);
        // The clock and the counts, read out politely: on every step taken by hand, and on the hour while playing.
        const clock = element('p', 'neighbour-effects__day-clock');
        const status = element('p', 'neighbour-effects__day-status');
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        const totals = element('p', 'neighbour-effects__day-totals');
        // Colour key for the animated garden points: yellow = in sun, red = lost to proposal, grey = already shaded, green = gained.
        const legend = element('ul', 'neighbour-effects__day-legend');
        const swatch = (kind, key) => {
            const item = element('li', 'neighbour-effects__day-legend-item');
            const dot = element('span', `neighbour-effects__day-swatch neighbour-effects__day-swatch--${kind}`);
            dot.setAttribute('aria-hidden', 'true');
            item.append(dot, ' ', t(key));
            return item;
        };
        const gainedItem = swatch('gained', 'neighbourEffects.dayLegendGained');
        gainedItem.hidden = true;
        legend.append(swatch('sun', 'neighbourEffects.dayLegendSun'), swatch('lost', 'neighbourEffects.dayLegendLost'),
            swatch('shade', 'neighbourEffects.dayLegendShade'), gainedItem);
        const panel = element('div', 'neighbour-effects__day-panel');
        panel.append(label, clock, totals, legend);
        // The clock changes every step while playing: inside a list that is itself a live region (a
        // plan's Effects section), it stays silent; the status below speaks for it.
        panel.setAttribute('aria-live', 'off');
        const controls = element('div', 'neighbour-effects__day-controls');
        controls.append(play, stop);
        line.append(icon('garden', iconStatus), ' ', controls, panel, status);
        const view = { line, play, stop, slider, clock, status, totals, panel, gainedItem, date };
        const sync = () => {
            const mine = played?.lot.id === lot.id && played.container === container;
            const playing = mine && !!played.timer;
            play.textContent = playing ? t('neighbourEffects.dayPause', { date }) : reducedMotion() && mine && played.data ? t('neighbourEffects.dayStep', { date }) : t('neighbourEffects.dayPlay', { date });
            play.setAttribute('aria-pressed', String(playing));
            stop.hidden = !mine;
            panel.hidden = !(mine && played.data);
        };
        view.sync = sync;
        play.addEventListener('click', () => {
            if (played?.lot.id === lot.id && played.container === container && played.data) {
                if (played.timer) { pauseDay(true); return; }
                if (reducedMotion()) { stepDay(REDUCED_STEPS, true); return; }
                startTimer();
                return;
            }
            stopDay();
            // The plot played is the plot pointed at, while unrelated window/sky rays stay hidden during 21 March playback.
            setPlotExpanded(container, lot.id, true);
            if (pinned !== lot.id) pin(lot.id, container);
            played = { lot, container, view, data: null, index: 0, timer: null };
            changed();
            sync();
            // Through the advisor, so a page test can answer it as it answers assess.
            const work = root.NeighbourEffectsAdvisor.gardenDayOf(result, lot).then(data => {
                if (played?.view !== view) return;
                if (!data) { status.textContent = t('neighbourEffects.dayNone'); stopDay(); return; }
                played.data = data;
                slider.max = String(data.steps.length - 1);
                // The garden's average hours of sun over the day, before and after.
                const mean = state => { const open = data.hours[state].filter((_, i) => data.open[state][i]); return open.length ? open.reduce((a, b) => a + b, 0) / open.length : 0; };
                totals.textContent = t('neighbourEffects.dayHours', { date, before: format().formatNumber(mean('before'), { maxFractionDigits: 1 }), after: format().formatNumber(mean('after'), { maxFractionDigits: 1 }) });
                view.gainedItem.hidden = !data.steps.some(step => step.after.some((after, i) => after && !step.before[i]));
                showStep(0, true);
                if (!reducedMotion()) startTimer();
                sync();
            }, error => {
                console.error(`[${new Date().toISOString()}] [neighbour-effects] The garden's day could not be measured on plot ${lot.id}`, error);
                status.textContent = t('neighbourEffects.dayFailed', { reason: error?.message || String(error) });
                stopDay();
            });
            root.BusyControl?.track?.(play, work);
        });
        stop.addEventListener('click', () => { stopDay(); play.focus(); });
        slider.addEventListener('input', () => { pauseDay(false); showStep(Number(slider.value), true); });
        sync();
        return line;
    }
    // Shows step `index` of the day played: the sun there, the points' states, the clock and counts.
    function showStep(index, announce) {
        const { data, view } = played;
        played.index = Math.max(0, Math.min(data.steps.length - 1, index));
        const step = data.steps[played.index];
        root.__threeSun?.showInstant?.(step.instant);
        const time = new Intl.DateTimeFormat(format().currentLocale(), { hour: '2-digit', minute: '2-digit', timeZone: data.timeZone }).format(new Date(step.instant));
        const lit = state => { const open = data.open[state].filter(Boolean).length; return open ? step[state].reduce((a, b) => a + b, 0) / open : 0; };
        const counts = t('neighbourEffects.daySun', { before: share(lit('before')), after: share(lit('after')) });
        view.slider.value = String(played.index);
        view.slider.setAttribute('aria-valuetext', time);
        view.clock.textContent = `${view.date}, ${time}: ${counts}`;
        view.clock.dataset.time = time;
        view.clock.dataset.minutes = String(Math.round((step.instant - data.steps[0].instant) / 60000));
        if (announce) view.status.textContent = `${view.date}, ${time}: ${counts}`;
        dayChanged();
    }
    function stepDay(by, announce) {
        if (!played?.data) return;
        const last = played.data.steps.length - 1;
        if (played.index >= last) { pauseDay(true); return; }
        // On the hour while playing (every sixth 10-minute step) the time is read out.
        const next = Math.min(last, played.index + by);
        showStep(next, announce || next === last || next % 6 === 0);
        if (next >= last) pauseDay(false);
    }
    function startTimer() {
        if (!played?.data || played.timer) return;
        if (played.index >= played.data.steps.length - 1) showStep(0, false);
        played.timer = setInterval(() => stepDay(1, false), DAY_STEP_MS);
        played.view.sync();
    }
    function pauseDay(announce) {
        if (!played) return;
        if (played.timer) { clearInterval(played.timer); played.timer = null; }
        if (announce && played.data) played.view.status.textContent = played.view.clock.textContent;
        played.view.sync();
    }
    // Stops the day played: the drawing goes and the 3D sun is back as the person left it.
    function stopDay() {
        if (!played) return;
        const view = played.view;
        if (played.timer) clearInterval(played.timer);
        played = null;
        root.__threeSun?.release?.();
        view.sync();
        dayChanged();
        changed();
    }
    // The day's points on the 2D map, in their state's class; a step changes only their classes.
    let dayLayer = null, dayMarkers = [];
    function drawDay() {
        const shown = day();
        if (!shown || !shownOn || !root.L) {
            dayLayer?.remove();
            dayLayer = null;
            dayMarkers = [];
            return;
        }
        if (!dayLayer || dayMarkers.length !== shown.points.length || dayLayer.lotId !== shown.lotId) {
            dayLayer?.remove();
            dayMarkers = shown.points.map(([lng, lat]) => root.L.circleMarker([lat, lng], { radius: 3, className: 'neighbour-effect-day', interactive: false }));
            dayLayer = root.L.layerGroup(dayMarkers).addTo(shownOn);
            dayLayer.lotId = shown.lotId;
        }
        shown.states.forEach((state, i) => {
            const path = dayMarkers[i].getElement?.();
            if (path) path.setAttribute('class', `neighbour-effect-day neighbour-effect-day--${state}`);
        });
    }

    // The affected plots drawn on `map`, coloured by how badly each is affected; replaces the last.
    // Each plot's path is kept by its id, for the list to point at.
    let layer = null, shownOn = null, pinned = null, pinnedKind = null, marksLayer = null;
    let lit = null, litKind = null, pointed = null, shownResult = null;
    let activeFilterKind = null, previewFilterKind = null, mapMouseOutHandler = null;
    const plotLayers = new Map(), shownLots = new Map();
    const effectiveFilterKind = () => (previewFilterKind !== null ? previewFilterKind : activeFilterKind);
    const plotMatchesKind = (lot, kind) => !kind || (!!lot && !!lot[kind] && lot[kind].status !== 'same');
    function pointListItem(id) {
        if (pointed && pointed !== id) listItem(pointed)?.classList.remove('is-pointed');
        pointed = id || null;
        if (pointed) listItem(pointed)?.classList.add('is-pointed');
    }
    function syncFocus() {
        const filterKind = effectiveFilterKind();
        for (const [id, path] of plotLayers) {
            const lot = shownLots.get(id);
            const matches = plotMatchesKind(lot, filterKind);
            const focused = matches && (id === lit || id === pinned);
            const el = path.getElement?.();
            if (el) {
                el.classList.toggle('neighbour-effect--focus', focused);
                el.classList.toggle('neighbour-effect--dimmed', !matches);
            }
        }
    }
    function previewKind(kind) {
        const next = kind === undefined ? null : kind;
        if (previewFilterKind === next) return;
        previewFilterKind = next;
        syncFocus();
        changed();
    }
    function show(map, result) {
        // A new result replaces the plots but keeps the list it was rendered into.
        const list = listed;
        const keptFilter = list ? (shownKind.get(list) ?? null) : null;
        clear();
        listed = list;
        activeFilterKind = keptFilter;
        shownResult = result || null;
        if (!map || !result?.lots?.length) return;
        shownOn = map;
        for (const lot of result.lots) shownLots.set(lot.id, lot);
        layer = root.L.geoJSON({ type: 'FeatureCollection', features: result.lots.map(lot => ({ type: 'Feature',
            properties: { id: lot.id, status: lot.status }, geometry: result.geometries.get(lot.id) })).filter(feature => feature.geometry) }, {
            // A plot on the map points into the list as the list points at the map: hover lights
            // both, a click selects it in both. The click stops here, so the map does not also
            // open what lies under it.
            interactive: true,
            bubblingMouseEvents: false,
            style: feature => ({ className: `neighbour-effect ${STATUS_CLASS[feature.properties.status] || ''}` })
        }).addTo(map);
        layer.bringToFront?.();
        layer.eachLayer(path => {
            const id = path.feature.properties.id;
            plotLayers.set(id, path);
            path.on('mouseover', () => { highlight(id, true); pointListItem(id); });
            path.on('mouseout', () => { highlight(id, false); if (pointed === id) pointListItem(null); });
            path.on('click', () => {
                if (!listed) return;
                setPlotExpanded(listed, id, true);
                pin(id, listed);
                const name = listItem(id)?.querySelector('.neighbour-effects__name');
                name?.scrollIntoView?.({ block: 'nearest' });
                name?.focus?.({ preventScroll: true });
            });
        });
        mapMouseOutHandler = () => {
            if (lit !== null) highlight(lit, false);
            if (pointed !== null) pointListItem(null);
        };
        shownOn.on?.('mouseout', mapMouseOutHandler);
        syncFocus();
        changed();
    }
    // The list item of a plot in the list the map points into.
    let listed = null;
    const listItem = id => listed?.querySelector?.(`.neighbour-effects__name[data-plot-id="${root.CSS?.escape ? root.CSS.escape(id) : id}"]`)?.closest('.neighbour-effects__plot') || null;
    function clear() {
        stopDay();
        if (shownOn && mapMouseOutHandler) shownOn.off?.('mouseout', mapMouseOutHandler);
        mapMouseOutHandler = null;
        if (pointed) pointListItem(null);
        if (layer) { layer.remove(); layer = null; }
        plotLayers.clear();
        shownLots.clear();
        shownResult = null;
        listed = null;
        shownOn = null;
        pinned = null;
        pinnedKind = null;
        lit = null;
        litKind = null;
        activeFilterKind = null;
        previewFilterKind = null;
        changed();
    }
    // The 3D model view draws the same plots (three-mode.js syncNeighbourEffects3D): it reads them
    // here and is told when they or the highlighted one change.
    function focusedKindFor(id) {
        const filterKind = effectiveFilterKind();
        if (lit === id) return litKind || filterKind || null;
        if (pinned === id) return pinnedKind || filterKind || null;
        return filterKind || null;
    }
    // Each plot, and for the one pointed at, its readings drawn (`marks`: the windows, each guide's
    // lines and planes, and what the design does to them; points [lng, lat, metres up]).
    function plots() {
        const filterKind = effectiveFilterKind();
        const focusedId = lit ?? pinned;
        return [...plotLayers.entries()]
            .filter(([id]) => plotMatchesKind(shownLots.get(id), filterKind))
            .map(([id, path]) => {
                const focus = id === focusedId;
                const playingHere = played?.lot.id === id;
                return { id, geometry: path.feature.geometry, status: path.feature.properties.status, focus: focus || id === pinned,
                    marks: focus && !playingHere ? marksOf(shownLots.get(id), focusedKindFor(id)) : [] };
            });
    }
    const marksOf = (lot, onlyKind = null) => !lot ? [] : root.NeighbourEffects.changes(lot)
        .filter(({ kind }) => !onlyKind || kind === onlyKind)
        .flatMap(({ kind, status }) => (lot[kind].marks || []).map(mark => ({ ...mark, kind, status })));
    // Short 2D map tooltip explaining an angle/boundary sightline in plain numbers.
    function angleSummaryText(lot, kind) {
        const value = lot?.[kind];
        if (!value || !Number.isFinite(value.after)) return '';
        const parts = [`${degrees(value.after)} vs ${degrees(value.degrees)} guide`];
        if (Number.isFinite(value.runM)) parts.push(`${reading(value.runM)} away`);
        if (Number.isFinite(value.excessM) && value.excessM > 0.05) parts.push(`+${reading(value.excessM)} over`);
        return parts.join(' · ');
    }
    // Side-view SVG cross-section of a boundary or window elevation angle, showing the horizontal
    // distance, the dashed guide slope triangle, the building height, and any excess above the guide.
    function angleDiagramSvg(lot, kind) {
        if (typeof document?.createElementNS !== 'function') return null;
        const value = lot?.[kind];
        if (!value || !Number.isFinite(value.runM) || !Number.isFinite(value.heightM)) return null;
        const NS = 'http://www.w3.org/2000/svg';
        const svgEl = (tag, attrs = {}, text) => {
            const node = document.createElementNS(NS, tag);
            for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
            if (text !== undefined) node.textContent = text;
            return node;
        };
        const baseM = Number.isFinite(value.baseHeightM) ? value.baseHeightM : 0;
        const guideM = Number.isFinite(value.guideHeightM) ? value.guideHeightM : baseM + value.runM * Math.tan(value.degrees * Math.PI / 180);
        const heightM = value.heightM;
        const maxH = Math.max(heightM, guideM, baseM + 1, 4);
        const x0 = 36, x1 = 212, groundY = 90, topPad = 14, drawH = groundY - topPad;
        const yOf = m => Math.round((groundY - (Math.max(0, m) / maxH) * drawH) * 10) / 10;
        const yBase = yOf(baseM), yGuide = yOf(guideM), yTop = yOf(heightM);
        const over = heightM > guideM + 0.05;
        const svg = svgEl('svg', { viewBox: '0 0 264 110', class: `neighbour-diagram neighbour-diagram--${value.status || 'minor'}`, 'aria-hidden': 'true' });
        // Ground line
        svg.append(svgEl('line', { x1: 14, y1: groundY, x2: 250, y2: groundY, class: 'neighbour-diagram__ground' }));
        // Proposed building silhouette on the right
        svg.append(svgEl('rect', { x: x1, y: yTop, width: 34, height: Math.max(2, groundY - yTop), class: 'neighbour-diagram__building' }));
        // Guide right-angled triangle (dashed slope)
        svg.append(svgEl('polygon', { points: `${x0},${yBase} ${x1},${yBase} ${x1},${yGuide}`, class: 'neighbour-diagram__guide-fill' }));
        // Excess wedge above the guide line
        if (over) {
            svg.append(svgEl('polygon', { points: `${x0},${yBase} ${x1},${yGuide} ${x1},${yTop}`, class: 'neighbour-diagram__excess-fill' }));
            svg.append(svgEl('line', { x1: x1, y1: yGuide, x2: x1, y2: yTop, class: 'neighbour-diagram__excess-bar' }));
        }
        // Dashed guide sightline and solid measured sightline
        svg.append(svgEl('line', { x1: x0, y1: yBase, x2: x1, y2: yGuide, class: 'neighbour-diagram__guide-line' }));
        svg.append(svgEl('line', { x1: x0, y1: yBase, x2: x1, y2: yTop, class: 'neighbour-diagram__measured-line' }));
        // Origin point (plot boundary or facing window)
        svg.append(svgEl('circle', { cx: x0, cy: yBase, r: 4, class: 'neighbour-diagram__origin' }));
        // Labels
        svg.append(svgEl('text', { x: x0, y: groundY + 14, 'text-anchor': 'middle', class: 'neighbour-diagram__label' }, kind === 'boundary' ? 'Boundary' : 'Window'));
        svg.append(svgEl('text', { x: (x0 + x1) / 2, y: groundY + 14, 'text-anchor': 'middle', class: 'neighbour-diagram__label' }, reading(value.runM)));
        svg.append(svgEl('text', { x: x1 + 17, y: Math.max(11, yTop - 3), 'text-anchor': 'middle', class: 'neighbour-diagram__label neighbour-diagram__label--strong' }, reading(heightM)));
        svg.append(svgEl('text', { x: x1 - 4, y: Math.min(groundY - 3, yGuide + 14), 'text-anchor': 'end', class: 'neighbour-diagram__label' }, `${degrees(value.degrees)} (${reading(guideM)})`));
        if (over) {
            svg.append(svgEl('text', { x: x1 - 4, y: Math.max(12, (yTop + yGuide) / 2 + 3), 'text-anchor': 'end', class: 'neighbour-diagram__label neighbour-diagram__label--excess' }, `+${reading(heightM - guideM)}`));
        }
        return svg;
    }
    // Indented side-view diagram + plain-English explanation placed directly below an angle/boundary reading line.
    function angleExplainerBox(lot, kind, guides) {
        const value = lot[kind] || {};
        const box = element('div', `neighbour-effects__explainer neighbour-effects__explainer--${value.status || 'minor'}`);
        box.dataset.readingExplainer = `${lot.id}:${kind}`;
        const svg = angleDiagramSvg(lot, kind);
        if (svg) box.append(svg);
        const fromLabel = kind === 'boundary' ? 'this plot’s closest boundary' : 'the facing window';
        let caption;
        if (Number.isFinite(value.runM) && Number.isFinite(value.heightM)) {
            const guideH = Number.isFinite(value.guideHeightM) ? value.guideHeightM : value.runM * Math.tan(value.degrees * Math.PI / 180);
            const over = Number.isFinite(value.excessM) && value.excessM > 0.05;
            caption = over
                ? `Side view from ${fromLabel} (${reading(value.runM)} away): the ${reading(value.heightM)} building rises at ${degrees(value.after)} — ${reading(value.excessM)} above the ${degrees(value.degrees)} guide line (${reading(guideH)}). The line on the 2D map shows this ground path.`
                : `Side view from ${fromLabel} (${reading(value.runM)} away): the ${reading(value.heightM)} building rises at ${degrees(value.after)}, within the ${degrees(value.degrees)} guide height (${reading(guideH)}).`;
        } else {
            caption = readingText(lot, kind, guides || {});
        }
        box.append(element('p', 'neighbour-effects__explainer-text', caption));
        return box;
    }
    const readingExplainers = new WeakMap();
    const explainerList = container => {
        let list = readingExplainers.get(container);
        if (!list) { list = []; readingExplainers.set(container, list); }
        return list;
    };
    // Shows an inline angle/boundary explanation box ONLY while hovering or pinning that exact reading line.
    function updateExplainer() {
        const boxes = listed ? readingExplainers.get(listed) : null;
        if (!boxes || !boxes.length) return;
        for (const box of boxes) {
            const key = box.dataset?.readingExplainer || '';
            if (!key) continue;
            const showHover = lit !== null && litKind !== null && key === `${lit}:${litKind}`;
            const showPinned = pinned !== null && pinnedKind !== null && key === `${pinned}:${pinnedKind}`;
            const activeId = showHover ? lit : showPinned ? pinned : null;
            box.hidden = !activeId || played?.lot.id === activeId;
        }
    }
    // The pointed-at plot's readings drawn on the 2D map: each line and plane as its ground trace,
    // windows and boundary origins as dots, the garden's lost sun as small dots, in their reading's colour.
    function drawMarks() {
        marksLayer?.remove();
        marksLayer = null;
        const focused = lit ?? pinned;
        if (!shownOn || !focused || !root.L || played?.lot.id === focused) return;
        const lot = shownLots.get(focused);
        if (!plotMatchesKind(lot, effectiveFilterKind())) return;
        const latLngs = mark => mark.points.map(([lng, lat]) => [lat, lng]);
        const style = mark => ({ className: `neighbour-effect-mark neighbour-effect-mark--${mark.role} neighbour-effect-mark--${mark.type} ${STATUS_CLASS[mark.status] || ''}`, interactive: false });
        marksLayer = root.L.layerGroup(marksOf(lot, focusedKindFor(focused)).flatMap(mark => {
            if (mark.type === 'triangle') return [];
            if (mark.type === 'line' && mark.role === 'excess') return [];
            if (mark.type === 'line') {
                const line = root.L.polyline(latLngs(mark), style(mark));
                if (mark.role === 'measured' && (mark.kind === 'boundary' || mark.kind === 'angle') && typeof line.bindTooltip === 'function') {
                    const label = angleSummaryText(lot, mark.kind);
                    if (label) line.bindTooltip(label, { permanent: true, direction: 'top', className: 'neighbour-effect-tooltip', offset: [0, -6] });
                }
                return [line];
            }
            if (mark.type === 'plane') return [root.L.polygon(latLngs(mark), style(mark))];
            return latLngs(mark).map(point => root.L.circleMarker(point, { ...style(mark), radius: (mark.role === 'window' || mark.role === 'boundary') ? 5 : 2.5 }));
        })).addTo(shownOn);
    }
    const changed = () => { drawMarks(); updateExplainer(); root.dispatchEvent?.(new CustomEvent('neighbourEffectsChanged')); };
    // Whether the Effects tab is the one shown in the building editor: the 3D model view then makes
    // the design's shadow stand out (three-sun.js emphasise).
    let open = false;
    function setOpen(on) {
        if (open === !!on) return;
        open = !!on;
        changed();
    }
    const isOpen = () => open;
    // A plot stands out on the map while the list or map points at it; the pinned one stays out.
    // Never moves DOM nodes (no bringToFront on hover), so mouseout always fires and clears focus.
    function highlight(id, on, kind = null) {
        if (!plotLayers.has(id)) return;
        if (on) {
            lit = id;
            litKind = kind || null;
        } else if (lit === id && (!kind || litKind === kind)) {
            lit = null;
            litKind = null;
        }
        syncFocus();
        changed();
    }
    function syncPressed(container) {
        if (!container?.querySelectorAll) return;
        for (const btn of container.querySelectorAll('.neighbour-effects__name')) {
            if (btn.dataset?.readingKind) continue;
            btn.setAttribute('aria-pressed', String(btn.dataset.plotId === pinned && !pinnedKind));
        }
        for (const btn of container.querySelectorAll('.neighbour-effects__reading-btn')) {
            if (!btn.dataset?.readingKind) continue;
            btn.setAttribute('aria-pressed', String(btn.dataset.plotId === pinned && btn.dataset.readingKind === pinnedKind));
        }
    }
    // Moves the 2D or 3D camera to frame the clicked plot cleanly (hover never moves the camera).
    function focusCamera(id) {
        const path = plotLayers.get(id);
        const geometry = path?.feature?.geometry || shownResult?.geometries?.get?.(id) || null;
        if (root.document?.body?.classList?.contains('three-mode-active')) {
            if (geometry) root.dispatchEvent?.(new CustomEvent('neighbourEffectsFocus', { detail: { id, geometry } }));
            return;
        }
        if (!path || !shownOn) return;
        const bounds = path.getBounds?.();
        if (!bounds) return;
        if (typeof shownOn.fitBounds === 'function') {
            const panel = root.document?.querySelector?.('#neighbour-effects-panel, #click-stack.visible');
            const mobile = root.matchMedia?.('(max-width: 767.98px)')?.matches;
            const mapBox = shownOn.getContainer?.()?.getBoundingClientRect?.();
            const panelBox = panel?.getBoundingClientRect?.();
            const rightPad = (!mobile && mapBox && panelBox && panelBox.width > 0)
                ? Math.max(40, Math.round(mapBox.right - panelBox.left + 24)) : 40;
            const bottomPad = (mobile && mapBox && panelBox && panelBox.height > 0)
                ? Math.max(70, Math.round(mapBox.bottom - panelBox.top + 20)) : 70;
            shownOn.fitBounds(bounds, { paddingTopLeft: [40, 80], paddingBottomRight: [rightPad, bottomPad], maxZoom: 19, animate: true });
        } else if (typeof shownOn.panTo === 'function') {
            if (!shownOn.getBounds || !shownOn.getBounds().contains(bounds)) shownOn.panTo(bounds.getCenter());
        }
    }
    // A click on a plot's name or on one of its readings: pins it (another click lets go) and
    // frames that parcel with the camera.
    function pin(id, container, kind = null) {
        const same = pinned === id && (pinnedKind ?? null) === (kind ?? null);
        pinned = same ? null : id;
        pinnedKind = same ? null : (kind ?? null);
        lit = null;
        litKind = null;
        syncFocus();
        syncPressed(container);
        changed();
        if (pinned === id) focusCamera(id);
    }

    root.NeighbourEffectsAdvisor = { assess, assessDesign, reassess, guidesFor, applies, setCustomGuides, getCustomGuides, resetCustomGuides, customGuidesKey, render, busy, show, clear, highlight, pin, plots, setOpen, isOpen, roomsOf, gardenDayOf, day, stopDay };
})(window);
