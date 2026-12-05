// X-ray on the 2D map: each building in view drawn from above at its open storey, with its flats to
// hover and choose. Proposed: each proposed building's estimated layout. Built: the existing buildings
// near the map's centre, each from its own floor model where it has one, else its estimated layout.
// Estimated layouts come from the page's one source (estimated-layouts.js), so a building has the same
// flats here as in the model view. It uses X-ray's one set of controls
// (xray-controls.js) and the same page address (xray, xrayBuilding, unit, storey, access) as the model
// view, so a building, flat and storey chosen here are the same there. Display only: nothing is written
// to any proposal. Pure helpers (address, storeys, flats, styles) are tested in node; the rest wires
// Leaflet and the page.
(function (global) {
    'use strict';

    const PANE = 'xrayPlanPane', FLAT_PANE = 'xrayFlatPane';
    // Just above the proposed-buildings canvas (645, building-blocks.js): beneath it the plan would sit
    // under a 45 % blue fill. Below the tooltips (650) and the corridor panes (655+). The plan takes no
    // pointer events, so the parcels below keep their clicks; only the flats, a pane above it, take them.
    const PANE_Z_INDEX = '646', FLAT_PANE_Z_INDEX = '647';
    const MIN_ZOOM = 17;          // the zoom the parcels and every building layer load from (map-core.js)
    const ZOOM_IN = 19;           // Zoom in: a flat is a few dozen pixels across
    const VIEW_PAD = 0.25;        // plan a quarter viewport past each edge, so a short pan shows them at once
    const ACCESS = ['auto', 'point', 'corridor'];

    // Path options per style, listed bottom to top. Colours are roles: css/map.css maps each role to a
    // token (--suggested-layout-<role>) and colours the class; the wiring reads the same properties back
    // for the inline colour Leaflet writes, so a renderer without classes draws the same thing.
    const STYLES = {
        slab: { stroke: 'line', fill: 'slab', options: { weight: 0.5, opacity: 1, fillOpacity: 0.85 } },
        landing: { fill: 'core', options: { stroke: false, fillOpacity: 0.5 } },
        wall: { stroke: 'wall', fill: 'wall', options: { weight: 1, opacity: 1, fillOpacity: 1 } },
        stair: { stroke: 'core', options: { weight: 3, opacity: 0.9, dashArray: '2 2', lineCap: 'butt', fill: false } },
        railing: { stroke: 'core', options: { weight: 1, opacity: 0.9, fill: false } },
        window: { stroke: 'window', options: { weight: 3, opacity: 1, lineCap: 'butt', fill: false } },
        door: { stroke: 'door', options: { weight: 3, opacity: 1, lineCap: 'butt', fill: false } },
        'glazed-door': { stroke: 'entrance', options: { weight: 4, opacity: 1, lineCap: 'butt', fill: false } },
        'sliding-door': { stroke: 'lift', options: { weight: 3, opacity: 1, lineCap: 'butt', fill: false } },
        flagged: { stroke: 'flagged', fill: 'flagged', options: { weight: 2, opacity: 1, dashArray: '6 4', fillOpacity: 0.15 } }
    };
    const DRAW_ORDER = Object.keys(STYLES);
    const OPENING_STYLES = { window: 'window', door: 'door', glazedDoor: 'glazed-door', slidingDoor: 'sliding-door' };
    const PALETTE_ROLES = ['slab', 'line', 'wall', 'core', 'window', 'door', 'entrance', 'lift', 'flagged'];

    // ---- pure helpers -------------------------------------------------------------------------

    function bboxOf(feature, turf) { try { return turf.bbox(feature); } catch (_) { return null; } }
    const overlaps = (a, b) => !!a && !!b && a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

    // The features whose bounding box reaches `bbox` ([w, s, e, n]).
    function withinBbox(features, bbox, turf) {
        return (Array.isArray(features) ? features : []).filter(feature => feature && feature.geometry && overlaps(bbox, bboxOf(feature, turf)));
    }

    // The view a page address asks for: the model or photo view, else the 2D map.
    function requestedView(search) {
        const params = new URLSearchParams(search || '');
        if (['photo', 'real', 'rl', 'rw'].some(key => params.has(key))) return 'photo';
        if (['3d', 'model', 'mode3d'].some(key => params.has(key))) return 'model';
        return '2d';
    }

    // X-ray as the page address names it: an apartment address brings its own scope (a design's is
    // Proposed), else `xray`; `access` is the view's Access; the address's `storey` is the open storey.
    function readAddress(search, links) {
        const params = new URLSearchParams(search || '');
        const address = links.read(search || '');
        const requested = params.get('xray');
        const scope = address ? (address.building.startsWith('design::') ? 'proposed' : 'built')
            : ['proposed', 'built'].includes(requested) ? requested : null;
        const access = ACCESS.includes(params.get('access')) ? params.get('access') : 'auto';
        return { scope, access, address, cut: address ? address.storey : null };
    }

    // A building's cut: the open storey while it is the chosen building, or while none is chosen; null
    // opens its top storey. The storey drawn is the highest at or below the cut (floor-plan-proximity.js).
    function openStoreyOf(levels, { cut, chosen, isChosen }, proximity) {
        return proximity.openLevel(levels, !chosen || isChosen ? cut : null);
    }

    // The storeys the storey control steps through, top first: the chosen building's, else every drawn one's.
    function storeyLevels(entries, chosenBuilding) {
        const shown = chosenBuilding ? entries.filter(entry => entry.building === chosenBuilding) : entries;
        return [...new Set(shown.flatMap(entry => entry.slices.flatMap(slice => slice.floorPlans ? slice.floorPlans.storeys.map(storey => storey.level) : [])))]
            .sort((a, b) => b - a);
    }

    // The flats of one storey of a model, as the apartment panel and addresses number them
    // (building-unit-links.js unitsForStorey; `starts`, the slice's storeyStarts in a building laid out
    // in several slices), each with its outline in WGS84.
    function flatsOf(plans, level, links, floorPlans, starts = null) {
        const storey = plans.storeys.find(item => item.level === level);
        if (!storey) return [];
        const layout = plans.layouts.find(item => item.id === storey.layoutId);
        const regions = new Map((layout.architecture.apartmentRegions || []).map(region => [region.id, region]));
        const toLngLat = floorPlans.registrationToLngLat(plans);
        return links.unitsForStorey(plans, storey, layout, starts?.get(level) ?? 1).filter(unit => unit.regionId && regions.has(unit.regionId)).map(unit => {
            const region = regions.get(unit.regionId);
            return { ...unit, level, flag: region.flag || null,
                polygons: region.polygons.map(polygon => polygon.map(ring => ring.map(p => toLngLat(p[0], p[1])).concat([toLngLat(ring[0][0], ring[0][1])]))) };
        });
    }

    // The centre ([lng, lat]) of a 3D block record's faces' bounding box, or null when it has none.
    function blockCentre(record) {
        let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
        for (const face of record?.faces || []) for (const ring of face?.coordinates || []) for (const point of ring || []) {
            if (!Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) continue;
            w = Math.min(w, point[0]); e = Math.max(e, point[0]);
            s = Math.min(s, point[1]); n = Math.max(n, point[1]);
        }
        return Number.isFinite(w) ? [(w + e) / 2, (s + n) / 2] : null;
    }

    // What this view draws of an existing building's own floor model ({ footprint, floorPlans }).
    function modelEntry(model, building) {
        const footprint = { type: 'Feature', properties: {}, geometry: model.footprint };
        return { feature: footprint, building, suggested: false, heightEstimated: null,
            slices: [{ parcelId: null, footprint, floorPlans: model.floorPlans, warnings: [], apartmentsPerFloor: 0 }] };
    }

    // Each slice of a building's entries with its storeys' first flat numbers, in slice order.
    function slicesOf(entries, links) {
        const slices = entries.flatMap(entry => entry.slices.map(slice => ({ entry, slice })));
        const starts = links.storeyStarts(slices.map(item => item.slice.floorPlans));
        return slices.map((item, index) => ({ ...item, starts: starts[index] }));
    }

    // Every flat of a building's entries, lowest storey first, for the apartments panel.
    function catalogOf(entries, links) {
        return slicesOf(entries, links).flatMap(({ entry, slice, starts }) => {
            const plans = slice.floorPlans;
            if (!plans) return [];
            const layouts = new Map(plans.layouts.map(layout => [layout.id, layout]));
            return plans.storeys.flatMap(storey => links.unitsForStorey(plans, storey, layouts.get(storey.layoutId), starts.get(storey.level))
                .map(unit => ({ ...unit, level: storey.level, elevationM: storey.elevationM, group: entry, heightEstimated: entry.heightEstimated || null })));
        }).sort((a, b) => a.level - b.level || a.ordinal - b.ordinal);
    }

    // The style of a floorPlanToGeoJSON feature (its kind, and the opening type for openings) or of a
    // flagged footprint ({ kind: 'flagged' }). An unknown kind draws as slab.
    function styleKeyOf(properties) {
        const p = properties || {};
        if (p.kind === 'opening') return OPENING_STYLES[p.opening] || 'door';
        return Object.prototype.hasOwnProperty.call(STYLES, p.kind) ? p.kind : 'slab';
    }

    // Leaflet path options for a feature: the classes css/map.css colours, line weights and dashes, and,
    // when a palette is given, the same colours inline.
    function styleFor(feature, palette) {
        const key = styleKeyOf(feature && feature.properties);
        const style = STYLES[key];
        const options = { className: `cb-suggested-layout cb-suggested-layout--${key}`, ...style.options };
        if (style.stroke && palette && palette[style.stroke]) options.color = palette[style.stroke];
        if (style.fill && palette && palette[style.fill]) options.fillColor = palette[style.fill];
        return options;
    }

    // The palette roles from a CSS custom-property reader (name → value).
    function paletteFrom(readProperty) {
        const palette = {};
        for (const role of PALETTE_ROLES) {
            const value = String(readProperty(`--suggested-layout-${role}`) || '').trim();
            if (value) palette[role] = value;
        }
        return palette;
    }

    const GROUPED = { Polygon: 'MultiPolygon', MultiPolygon: 'MultiPolygon', LineString: 'MultiLineString', MultiLineString: 'MultiLineString' };
    // One feature per style, so a storey draws as a handful of SVG paths rather than one per wall piece
    // and opening (a 60 m slice has ~45 wall pieces and ~50 openings), stacked slab → walls → openings.
    function groupByStyle(collection) {
        const groups = new Map();
        for (const feature of (collection && collection.features) || []) {
            const geometry = feature && feature.geometry;
            const type = geometry && GROUPED[geometry.type];
            if (!type) continue;
            const key = styleKeyOf(feature.properties);
            if (!groups.has(key)) {
                const p = feature.properties || {};
                groups.set(key, { type: 'Feature', properties: { kind: p.kind, ...(p.opening ? { opening: p.opening } : {}), level: p.level, suggested: p.suggested === true },
                    geometry: { type, coordinates: [] } });
            }
            const group = groups.get(key);
            if (group.geometry.type !== type) throw new Error(`xray-2d: style ${key} mixes ${group.geometry.type} and ${geometry.type}`);
            if (geometry.type === type) group.geometry.coordinates.push(...geometry.coordinates);
            else group.geometry.coordinates.push(geometry.coordinates);
        }
        const features = [...groups.entries()].sort((a, b) => DRAW_ORDER.indexOf(a[0]) - DRAW_ORDER.indexOf(b[0])).map(([, feature]) => feature);
        return { type: 'FeatureCollection', features };
    }

    // The flagged slice under a point ([lng, lat]), or null. Slices with a layout are not flagged.
    function flaggedAt(slices, lngLat, turf) {
        for (const slice of Array.isArray(slices) ? slices : []) {
            if (!slice || slice.floorPlans || !slice.footprint) continue;
            const box = slice.bbox || bboxOf(slice.footprint, turf);
            if (!box || lngLat[0] < box[0] || lngLat[0] > box[2] || lngLat[1] < box[1] || lngLat[1] > box[3]) continue;
            try { if (turf.booleanPointInPolygon(lngLat, slice.footprint)) return slice; } catch (_) { /* a degenerate footprint holds no point */ }
        }
        return null;
    }

    // What a flagged slice's tooltip says: the reasons it has no layout (errors), else every message.
    function tooltipLines(warnings) {
        const list = Array.isArray(warnings) ? warnings.filter(w => w && w.message) : [];
        const errors = list.filter(w => w.severity === 'error');
        return [...new Set((errors.length ? errors : list).map(w => String(w.message)))];
    }

    // ---- the page -------------------------------------------------------------------------------

    const stamp = () => `[${new Date().toISOString()}] [xray-2d]`;
    const links = () => global.BuildingUnitLinks;
    function t(key, fallback, params) {
        const i18n = global.i18n;
        let value = i18n && typeof i18n.t === 'function' ? i18n.t(key, params) : null;
        if (!value || value === key) {
            value = fallback;
            for (const [name, replacement] of Object.entries(params || {})) value = value.split(`{{${name}}}`).join(String(replacement));
        }
        return value;
    }

    const state = {
        installed: false, active: false, drawn: 0, scope: null, access: 'auto', address: null, cut: null, collapsed: false,
        hoverLevel: null, plans: new WeakMap(), asking: 0, idleWaiters: [], abort: new AbortController(), layoutsUnsubscribe: null,
        drawQueued: false, layers: null, renderer: null, flagged: [], skipped: [], tooltip: null, hovered: null, entries: [], modulesLoading: null,
        drawnEntries: new Map(), entryIds: new WeakMap(), nextEntryId: 0,
        flatLayers: [], summary: { buildings: 0, apartments: 0, flagged: 0, waiting: 0, unavailable: 0, models: 0, storeys: 0 },
        // Built: the 3D blocks around the centre (heights, floor-model marks), and per building
        // (`source:id`) an answer ({ entry, unavailable }) or a pending AbortController, for estimated
        // layouts and floor models apart.
        built: { blocksKey: null, blocksReady: false, blocksPending: false, blocks: new Map(), centres: new WeakMap(), generation: null, access: null, heightsMode: null,
            surveyAsked: new Set(), surveyPending: 0, estimates: new Map(), estimatesPending: new Map(), models: new Map(), modelsPending: new Map() }
    };

    function modules() {
        const context = global.__defaultFloorPlanContext, plans = global.__buildingFloorPlans, layouts = global.EstimatedLayouts;
        return context && plans && layouts && global.EstimatedLayoutInputs && global.__defaultFloorPlanWorker && global.ThreeApartmentPanel
            && global.__floorPlanProximity ? { context, plans, layouts } : null;
    }

    // The planner, the floor-plan contract, the layout inputs, the storey rules and the apartments
    // panel are not in the boot list: X-ray loads them the first time it is turned on here.
    function ensureModules() {
        if (modules()) return Promise.resolve(true);
        if (!state.modulesLoading) {
            const ensure = global.__ensureXrayModules;
            if (typeof ensure !== 'function') return Promise.reject(new Error('xray-2d: window.__ensureXrayModules is missing (map-mode-loader.js)'));
            state.modulesLoading = Promise.resolve(ensure()).then(() => {
                if (!modules()) throw new Error('xray-2d: the X-ray modules loaded without defining their globals');
                return true;
            }).finally(() => { state.modulesLoading = null; });
        }
        return state.modulesLoading;
    }

    function controls() { return global.XrayControls; }
    function bar() { return controls().bar(t); }

    // ---- layouts ----

    // The page's estimated layouts (estimated-layouts.js) are the one source of a building's flats, for
    // this view and the model view alike. This view asks with its Access and the Planned form shown.
    function layoutOptions() {
        const view = global.PlanningViews?.getState?.() || {};
        return { accessOverride: state.access, representation: view.proposedForm, salt: view.proposedVariation };
    }

    // The building's address in its published design, else a key for this page only, which is no
    // address (single colons): it is never written to the page address or offered as a link.
    function buildingKeyOf(feature) {
        return links().designBuildingOf(feature, global) || links().localDesignBuilding(feature);
    }

    // What this view draws of a layout: its slices, under its building's address (a stepped building's
    // first part's). One entry per layout, so a stepped building's parts draw it once.
    const entries = new WeakMap();
    const drawnLayouts = new WeakMap();
    function planForStorey(plans, level, api) {
        const layoutId = plans.storeys.find(storey => storey.level === level)?.layoutId;
        if (layoutId == null) return { type: 'FeatureCollection', features: [] };
        if (!drawnLayouts.has(plans)) drawnLayouts.set(plans, new Map());
        const cache = drawnLayouts.get(plans);
        const plan = cache.get(layoutId) || groupByStyle(api.floorPlanToGeoJSON(plans, level, { detailPerLayout: true }));
        cache.delete(layoutId);
        cache.set(layoutId, plan);
        if (cache.size > 3) cache.delete(cache.keys().next().value);
        return { type: 'FeatureCollection', features: plan.features.map(feature => ({ ...feature, properties: { ...feature.properties, level } })) };
    }
    const sliceOf = slice => ({ parcelId: slice.parcelId ?? null, footprint: slice.footprint, floorPlans: slice.result?.floorPlans || null,
        warnings: slice.result?.warnings || [], apartmentsPerFloor: slice.result?.summary?.apartmentsPerFloor || 0 });
    // `building`: an existing building's address; a proposed building's comes from its design.
    function entryOf(layout, building = null) {
        if (!entries.has(layout)) {
            const owner = layout.request.context.owner;
            entries.set(layout, { feature: owner, building: building ?? buildingKeyOf(owner), suggested: true,
                heightEstimated: layout.request.heightEstimated || null, slices: layout.planned.slices.map(sliceOf) });
        }
        return entries.get(layout);
    }
    function failedEntry(feature, error, building = null) {
        return { feature, building: building ?? buildingKeyOf(feature), suggested: true, slices: [sliceOf({ parcelId: feature.properties?.parcelId,
            footprint: { type: 'Feature', properties: {}, geometry: feature.geometry },
            result: { floorPlans: null, warnings: [{ code: 'layout-failed', severity: 'error', message: String(error?.message || error) }] } })] };
    }

    function settled() {
        state.asking--;
        if (!state.asking) state.idleWaiters.splice(0).forEach(resolve => resolve());
    }
    const idle = () => (state.asking ? new Promise(resolve => state.idleWaiters.push(resolve)) : Promise.resolve());

    // A building's layout as this view has it: asked once per Access, Planned form and generation of the
    // page's layouts; the layout before stays drawn until the new one is answered.
    function layoutFor(feature) {
        const service = global.EstimatedLayouts.page();
        const options = layoutOptions();
        const key = [service.generation, options.accessOverride, options.representation, options.salt].join('|');
        const known = state.plans.get(feature);
        if (known?.key === key) return known;
        if (feature.properties?.floorPlans) {
            const entry = modelEntry({ footprint: feature.geometry, floorPlans: feature.properties.floorPlans }, buildingKeyOf(feature));
            const record = { key, entry: { ...entry, feature }, waiting: false };
            state.plans.set(feature, record);
            return record;
        }
        const record = { key, entry: known?.entry ?? null, waiting: true, unavailable: false };
        state.plans.set(feature, record);
        state.asking++;
        service.planned(feature, { ...options, signal: state.abort.signal }).then(layout => {
            if (state.plans.get(feature) !== record) return;
            Object.assign(record, { waiting: false, entry: layout ? entryOf(layout) : null });
            scheduleDraw();
        }, error => {
            if (state.plans.get(feature) !== record) return;
            if (error.name === 'AbortError') { state.plans.delete(feature); return; }
            // Its streets or neighbours could not be loaded: no layout rather than one with other flats.
            if (error.code === 'inputs-unavailable') Object.assign(record, { waiting: false, entry: null, unavailable: true });
            else {
                console.error(`${stamp()} No layout for proposed building ${feature.properties?.name || ''} (proposal ${feature.properties?.proposalId ?? '?'})`, error);
                Object.assign(record, { waiting: false, entry: failedEntry(feature, error) });
            }
            scheduleDraw();
        }).finally(settled);
        return record;
    }

    // This view stops waiting for layouts (X-ray off, or another view on screen).
    function stopAsking() {
        state.abort.abort();
        state.abort = new AbortController();
        state.plans = new WeakMap();
        const built = state.built;
        [built.estimatesPending, built.modelsPending].forEach(pending => { pending.forEach(controller => controller.abort()); pending.clear(); });
        built.estimates.clear();
        built.models.clear();
    }

    // ---- built buildings ----

    // An existing building as the model view keys it (three-mode.js threeBuildingKey) and its address
    // (building-unit-links.js), else a key for this page only, which is no address.
    const blockKey = (source, id) => `${source}:${id}`;
    function existingAddress(source, id) {
        return links().nativeBuilding(global.CityConfigManager?.getCurrentCityId?.(), source, id) || `existing:${blockKey(source, id)}`;
    }

    // The 3D blocks of the cells around the map's centre, through the page's one cell loader (the model
    // view reads the same cells): their floor-model marks and heights. Asked again when the centre moves
    // to another ~100 m.
    function ensureBlocks(centre) {
        const built = state.built, turf = global.turf;
        const key = `${global.CityConfigManager?.getCurrentCityId?.() || ''}|${centre.lng.toFixed(3)},${centre.lat.toFixed(3)}`;
        if (built.blocksKey === key) return;
        built.blocksKey = key;
        built.blocksPending = true;
        built.surveyAsked.clear();
        state.asking++;
        const radiusKm = global.__floorPlanProximity.DEFAULTS.unloadRadiusM / 1000;
        const [w, s, e, n] = turf.bbox(turf.circle([centre.lng, centre.lat], radiusKm, { units: 'kilometers' }));
        Promise.resolve().then(() => Promise.all([
            global.BuildingSourceClient.loadBox({ kind: 'near', box: [w, s, e, n] }),
            global.ensureBuildingFootprintsForBounds?.([[s, w], [n, e]])
        ]))
            .then(([blocks]) => {
                if (built.blocksKey !== key) return;
                built.blocks = new Map(blocks.items.filter(item => item?.object_id != null).map(item => [blockKey(item.source, item.object_id), item]));
                built.blocksReady = true;
            }, error => {
                console.error(`${stamp()} The buildings around the map's centre could not be loaded`, error);
            }).finally(() => {
                if (built.blocksKey === key) {
                    built.blocksPending = false;
                    scheduleDraw();
                }
                settled();
            });
    }

    // The existing buildings within the drop radius of the centre, in metres from it: those that may get
    // an estimated layout (estimated-layout-inputs.js existingShape, the rule the page's layouts plan by)
    // and the 3D blocks marked as having a floor model.
    function builtCandidates(centre) {
        const built = state.built, turf = global.turf;
        const mx = 111320 * Math.cos(centre.lat * Math.PI / 180), my = 110540;
        const reach = global.__floorPlanProximity.DEFAULTS.unloadRadiusM;
        const env = { buildingUse: global.BuildingUse, buildingHeight: global.BuildingHeight };
        const estimates = new Map(), models = new Map();
        for (const feature of Array.isArray(global.buildingFeaturePool) ? global.buildingFeaturePool : []) {
            if (!feature?.geometry) continue;
            let at = built.centres.get(feature);
            if (at === undefined) {
                const box = bboxOf(feature, turf);
                at = box ? [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] : null;
                built.centres.set(feature, at);
            }
            if (!at) continue;
            const x = (at[0] - centre.lng) * mx, y = (at[1] - centre.lat) * my;
            if (Math.hypot(x, y) > reach) continue;
            const p = feature.properties || {};
            const id = p.object_id ?? p.id ?? feature.id;
            const key = blockKey(p.source, id);
            if (!global.EstimatedLayoutInputs.existingShape(feature, built.blocks.get(key) || null, {
                ...env, surveyedHeightOf: () => global.HeightSurveyClient?.peekHeight?.(key) ?? null
            })) continue;
            estimates.set(key, { key, x, y, feature, building: existingAddress(p.source, id) });
        }
        for (const [key, record] of built.blocks) {
            const at = record.floorPlansAvailable ? blockCentre(record) : null;
            if (!at) continue;
            const x = (at[0] - centre.lng) * mx, y = (at[1] - centre.lat) * my;
            if (Math.hypot(x, y) <= reach) models.set(key, { key, x, y, record, building: existingAddress(record.source, record.object_id) });
        }
        return { estimates, models };
    }

    function ensureBuiltSurveyHeights(centre) {
        const client = global.HeightSurveyClient;
        if (!client?.usesSurvey?.() || typeof client.measureAround !== 'function') return;
        const built = state.built, turf = global.turf;
        const mx = 111320 * Math.cos(centre.lat * Math.PI / 180), my = 110540;
        const reach = global.__floorPlanProximity.DEFAULTS.loadRadiusM;
        const asks = [];
        for (const feature of Array.isArray(global.buildingFeaturePool) ? global.buildingFeaturePool : []) {
            if (!feature?.geometry) continue;
            const p = feature.properties || {};
            const id = p.object_id ?? p.id ?? feature.id;
            const key = blockKey(p.source, id);
            if (built.surveyAsked.has(key) || client.peekHeight?.(key) != null) continue;
            const box = bboxOf(feature, turf);
            if (!box) continue;
            const x = ((box[0] + box[2]) / 2 - centre.lng) * mx, y = ((box[1] + box[3]) / 2 - centre.lat) * my;
            if (Math.hypot(x, y) > reach) continue;
            if (!client.surveyFor?.(feature)) continue;
            built.surveyAsked.add(key);
            asks.push({ id: key, geometry: feature.geometry });
        }
        if (!asks.length) return;
        built.surveyPending++;
        state.asking++;
        client.measureAround(asks, { around: [centre.lng, centre.lat] }).catch(error => {
            console.warn(`${stamp()} Building heights could not be measured`, error);
        }).finally(() => {
            built.surveyPending--;
            scheduleDraw();
            settled();
        });
    }

    // Asks for the nearest buildings' layouts and models a few at a time, and drops those well past the
    // radius (floor-plan-proximity.js, as the model view does around its camera).
    function syncBuilt(centre) {
        const built = state.built, proximity = global.__floorPlanProximity;
        const service = global.EstimatedLayouts.page();
        const heightsMode = global.PlanningViews?.getState?.()?.existingHeights || 'survey';
        if (built.generation !== service.generation || built.access !== state.access || built.heightsMode !== heightsMode) {
            built.estimatesPending.forEach(controller => controller.abort());
            built.estimatesPending.clear();
            built.estimates.clear();
            built.generation = service.generation;
            built.access = state.access;
            built.heightsMode = heightsMode;
        }
        ensureBlocks(centre);
        ensureBuiltSurveyHeights(centre);
        if (!built.blocksReady) return;
        const { estimates, models } = builtCandidates(centre);
        const requested = state.address?.building;
        const plan = (candidates, answers, pending, ask) => {
            const first = requested ? [...candidates.values()].find(item => item.building === requested)?.key : undefined;
            const decided = proximity.planFloorPlanLoads({ enabled: true, camera: [0, 0, 0], candidates: [...candidates.values()], loaded: answers, pending, first });
            decided.cancel.forEach(key => { pending.get(key)?.abort(); pending.delete(key); });
            decided.unload.forEach(key => answers.delete(key));
            decided.load.forEach(key => ask(candidates.get(key), answers, pending));
        };
        plan(estimates, built.estimates, built.estimatesPending, askEstimate);
        plan(models, built.models, built.modelsPending, askModel);
    }

    function answerer(key, answers, pending, controller) {
        return answer => {
            if (pending.get(key) !== controller) return;
            pending.delete(key);
            answers.set(key, answer);
            scheduleDraw();
        };
    }

    function askEstimate({ key, feature, building }, answers, pending) {
        const controller = new AbortController();
        pending.set(key, controller);
        const answer = answerer(key, answers, pending, controller);
        state.asking++;
        global.EstimatedLayouts.page().existing(feature, { accessOverride: state.access, signal: controller.signal })
            .then(layout => {
                // As in the model view, an existing building shows only the slices that have a layout: a
                // shed too small for a stair core is no flagged building to point out.
                const entry = layout ? entryOf(layout, building) : null;
                const hasPlans = !!entry?.slices.some(slice => slice.floorPlans);
                answer({ entry: hasPlans ? { ...entry, slices: entry.slices.filter(slice => slice.floorPlans) } : null, tooSmall: !!entry && !hasPlans });
            }, error => {
                if (error.name === 'AbortError') return;
                // Its streets, neighbours or 3D block could not be loaded: no layout rather than one with other flats.
                if (error.code === 'inputs-unavailable') { answer({ entry: null, unavailable: true }); return; }
                console.error(`${stamp()} No layout for existing building ${key}`, error);
                answer({ entry: failedEntry(feature, error, building) });
            }).finally(settled);
    }

    function askModel({ key, record, building }, answers, pending) {
        const controller = new AbortController();
        pending.set(key, controller);
        const answer = answerer(key, answers, pending, controller);
        state.asking++;
        global.XrayControls.floorModel(record.floorPlansAvailable, record.object_id, controller.signal).then(model => {
            const errors = model ? global.__buildingFloorPlans.validateFloorPlans(model.floorPlans) : [];
            if (errors.length) console.error(`${stamp()} Invalid floor plans for building ${key}`, errors);
            answer({ entry: model && !errors.length ? modelEntry(model, building) : null });
        }, error => {
            if (controller.signal.aborted) return;
            // No model (or a failure) is an answer too: not asked again until it leaves the radius and comes back.
            console.warn(`${stamp()} Floor model for ${key} not loaded`, error);
            answer({ entry: null });
        }).finally(settled);
    }

    // The Built entries to draw: answered, and within the Built scope's buildings (Planning views).
    function builtEntries() {
        const built = state.built, turf = global.turf;
        const scope = global.PlanningViews?.getState?.()?.existingScope || 'all';
        const proposed = Array.isArray(global.proposedBuildings) ? global.proposedBuildings : [];
        return [...built.models.values(), ...built.estimates.values()].map(answer => answer?.entry).filter(Boolean)
            .filter(entry => global.EstimatedLayoutInputs.existingInScope(entry.feature, scope, proposed, turf));
    }

    // ---- the address ----

    function writeAddress() {
        const url = links().writeXray(new URL(global.location.href), { scope: state.scope, access: state.access,
            building: state.address?.building, unit: state.address?.unit, storey: state.cut });
        if (url.href !== global.location.href) global.history.replaceState(global.history.state, '', url);
    }

    function readFromAddress() {
        const read = readAddress(global.location.search, links());
        Object.assign(state, read);
    }

    function chooseBuilding(building, unit = null, storey = null) {
        const moved = building !== (state.address?.building ?? null);
        state.address = building ? { building, unit, openFloor: false, storey } : null;
        if (moved || storey !== null) state.cut = storey;
        writeAddress();
        scheduleDraw();
    }

    // ---- drawing ----

    function readPalette() {
        const doc = global.document;
        if (!doc || typeof global.getComputedStyle !== 'function') return {};
        const computed = global.getComputedStyle(doc.documentElement);
        return paletteFrom(name => computed.getPropertyValue(name));
    }

    function ensureLayers(map) {
        if (state.layers) return state.layers;
        for (const [name, z] of [[PANE, PANE_Z_INDEX], [FLAT_PANE, FLAT_PANE_Z_INDEX]]) {
            const pane = map.getPane(name) || map.createPane(name);
            pane.style.zIndex = z;
            if (name === PANE) pane.style.pointerEvents = 'none';
        }
        state.renderer = { plan: global.L.svg({ pane: PANE }), flats: global.L.svg({ pane: FLAT_PANE }) };
        state.layers = { plan: global.L.layerGroup().addTo(map), flats: global.L.layerGroup().addTo(map), labels: global.L.layerGroup().addTo(map) };
        return state.layers;
    }

    function clearLayers() {
        state.drawn = 0;
        state.drawnEntries.clear();
        state.layers?.plan.clearLayers();
        state.layers?.flats.clearLayers();
        state.layers?.labels?.clearLayers();
        state.flagged = [];
        state.skipped = [];
        state.flatLayers = [];
        hideTooltip();
    }

    function removeDrawnEntry(drawn) {
        for (const layer of drawn.planLayers) state.layers?.plan.removeLayer(layer);
        for (const layer of drawn.flatLayers) state.layers?.flats.removeLayer(layer);
    }

    function entryRenderKey(entry) {
        if (entry.building) return `${entry.suggested ? 's' : 'm'}|${entry.building}`;
        let id = state.entryIds.get(entry);
        if (id === undefined) { id = ++state.nextEntryId; state.entryIds.set(entry, id); }
        return `anon|${id}`;
    }

    function hideTooltip() {
        state.hovered = null;
        const map = global.map;
        if (state.tooltip && map && map.hasLayer(state.tooltip)) map.removeLayer(state.tooltip);
    }

    // Flagged slices and skipped buildings are not interactive (the parcel beneath keeps its clicks),
    // so their reasons follow the pointer instead: the map reports every move, and what lies under it is looked up.
    function onPointerMove(event) {
        const map = global.map;
        const point = event && event.latlng ? [event.latlng.lng, event.latlng.lat] : null;
        const flaggedHit = point ? flaggedAt(state.flagged, point, global.turf) : null;
        const skipHit = !flaggedHit && point ? flaggedAt(state.skipped, point, global.turf) : null;
        const hit = flaggedHit || skipHit;
        const lines = flaggedHit ? tooltipLines(flaggedHit.warnings) : (skipHit ? [skipHit.label] : []);
        if (!lines.length) { if (state.hovered) hideTooltip(); return; }
        if (!state.tooltip) state.tooltip = global.L.tooltip({ className: 'cb-suggested-layout-tooltip', direction: 'top', offset: [0, -12], opacity: 1 });
        if (hit !== state.hovered) {
            const box = global.document.createElement('div');
            lines.forEach(line => {
                const row = global.document.createElement('div');
                row.textContent = line;
                box.appendChild(row);
            });
            state.tooltip.setContent(box);
            state.hovered = hit;
        }
        state.tooltip.setLatLng(event.latlng);
        if (!map.hasLayer(state.tooltip)) state.tooltip.addTo(map);
    }

    function drawSkipLabels(map, turf) {
        state.layers?.labels?.clearLayers();
        state.skipped = [];
        const inputs = global.EstimatedLayoutInputs;
        if (!inputs?.skipReasonLabel || !state.scope) return;
        const bounds = map.getBounds?.();
        if (!bounds) return;
        const bbox = [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()];
        const centre = map.getCenter?.();
        const items = [];
        const push = (feature, reason) => {
            if (!reason || !feature?.geometry) return;
            const label = inputs.skipReasonLabel(reason, t);
            if (!label) return;
            const box = bboxOf(feature, turf);
            if (!box) return;
            const lng = (box[0] + box[2]) / 2, lat = (box[1] + box[3]) / 2;
            const dist = centre ? Math.hypot(lng - centre.lng, lat - centre.lat) : 0;
            const entry = { footprint: feature, reason, label, lat, lng, dist, priority: reason === 'too-far' ? 1 : 0 };
            state.skipped.push(entry);
            items.push(entry);
        };

        if (state.scope === 'built') {
            const built = state.built;
            const scope = global.PlanningViews?.getState?.()?.existingScope || 'all';
            const proposed = Array.isArray(global.proposedBuildings) ? global.proposedBuildings : [];
            const env = { buildingUse: global.BuildingUse, buildingHeight: global.BuildingHeight };
            for (const feature of withinBbox(global.buildingFeaturePool, bbox, turf)) {
                if (!inputs.existingInScope(feature, scope, proposed, turf)) continue;
                const p = feature.properties || {};
                const id = p.object_id ?? p.id ?? feature.id;
                const key = blockKey(p.source, id);
                if (built.estimatesPending.has(key) || built.modelsPending.has(key)) continue;
                if (built.models.get(key)?.entry || built.estimates.get(key)?.entry) continue;
                const record = built.blocks.get(key) || null;
                let reason = inputs.existingSkipReason(feature, record, {
                    ...env, surveyedHeightOf: () => global.HeightSurveyClient?.peekHeight?.(key) ?? null
                });
                if (!reason) {
                    const ans = built.estimates.get(key);
                    if (ans?.unavailable) reason = 'unavailable';
                    else if (ans?.tooSmall) reason = 'too-small';
                    else if (built.blocksReady) reason = 'too-far';
                }
                if (reason) push(feature, reason);
            }
        } else {
            const proposed = Array.isArray(global.proposedBuildings) ? global.proposedBuildings : [];
            const env = { buildingUse: global.BuildingUse, proposedBuildings: proposed };
            for (const feature of withinBbox(proposed, bbox, turf)) {
                const reason = inputs.plannedSkipReason(feature, env);
                if (reason) push(feature, reason);
            }
            for (const item of state.flagged) push(item.footprint, 'too-small');
        }

        if (!items.length || typeof global.L?.divIcon !== 'function' || typeof global.L?.marker !== 'function'
            || typeof map.latLngToContainerPoint !== 'function') return;
        items.sort((a, b) => a.priority - b.priority || a.dist - b.dist);
        const placed = [];
        const maxLabels = 10, padX = 10, padY = 6, boxH = 22;
        const size = map.getSize?.();
        for (const item of items) {
            if (placed.length >= maxLabels) break;
            const pt = map.latLngToContainerPoint([item.lat, item.lng]);
            if (size && (pt.x < 68 || pt.x > size.x - 68 || pt.y < 64 || pt.y > size.y - 40)) continue;
            const halfW = Math.max(46, item.label.length * 3.6 + 10);
            const left = pt.x - halfW - padX, right = pt.x + halfW + padX;
            const top = pt.y - boxH / 2 - padY, bottom = pt.y + boxH / 2 + padY;
            if (placed.some(box => left < box.right && right > box.left && top < box.bottom && bottom > box.top)) continue;
            placed.push({ left, right, top, bottom });
            const el = global.document?.createElement?.('span');
            let html = '';
            if (el) {
                el.className = 'xray-skip-label';
                el.dataset.reason = item.reason;
                el.textContent = item.label;
                html = el.outerHTML;
            }
            if (!html) continue;
            global.L.marker([item.lat, item.lng], {
                pane: PANE, interactive: false, keyboard: false,
                icon: global.L.divIcon({ className: 'cb-xray-skip-icon', html, iconSize: null })
            }).addTo(state.layers.labels);
        }
    }

    const flatName = unit => {
        const figure = global.StoreyNumbering ? global.StoreyNumbering.storeyFigure(unit.level) : String(unit.level);
        const area = Number.isFinite(unit.areaM2) ? ` · ${Math.round(unit.areaM2)} m²` : '';
        return t('threeMode.controls.apartmentOption', `Floor ${figure} · Apartment ${unit.ordinal}`, { level: figure, number: unit.ordinal }) + area;
    };

    // The reservation states of the chosen building's apartments in crowdfunding rounds, when it has any.
    function roundData() {
        const building = state.address?.building;
        const rounds = building ? controls().roundsFor(building, scheduleDraw) : null;
        const states = rounds?.status === 'ready' ? global.ApartmentRound.model.buildingStates(rounds.rounds, building) : null;
        return rounds ? { entry: rounds, states } : null;
    }

    function drawFlats(entry, plans, level, flatsDeps, isChosen, states, starts) {
        const layers = [];
        for (const flat of flatsOf(plans, level, links(), flatsDeps, starts)) {
            const known = isChosen ? states?.get(flat.key) : null;
            const chosen = isChosen && state.address?.unit === flat.key;
            const classes = ['cb-xray-flat', known ? `cb-xray-flat--${known.state}` : '', flat.flag ? 'cb-xray-flat--flagged' : '', chosen ? 'cb-xray-flat--chosen' : '']
                .filter(Boolean).join(' ');
            const layer = global.L.geoJSON({ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: flat.polygons } }, {
                pane: FLAT_PANE, renderer: state.renderer.flats, bubblingMouseEvents: false,
                style: () => ({ className: classes, weight: chosen ? 3 : 1, fillOpacity: 0.12 })
            });
            const lines = [flatName(flat)];
            if (known) lines.push(global.ApartmentRound.stateLabel(known.unit, t));
            if (flat.flag === 'north-single-aspect') lines.push(t('threeMode.controls.northOrientationOnly', 'North orientation only'));
            layer.bindTooltip(lines.join(' · '), { sticky: true, direction: 'top', className: 'cb-xray-flat-tooltip' });
            layer.on('click', () => chooseBuilding(entry.building, flat.key, level));
            layer.addTo(state.layers.flats);
            layers.push(layer);
        }
        return layers;
    }

    function draw() {
        state.drawQueued = false;
        const map = global.map, L = global.L, turf = global.turf;
        const loaded = modules();
        if (!state.active || !map || !L) return;
        if (!state.scope || !loaded) { clearLayers(); syncControls([]); return; }
        ensureLayers(map);
        if (!(map.getZoom() >= MIN_ZOOM)) { clearLayers(); state.entries = []; state.summary.waiting = 0; syncControls([]); return; }
        const entries = [];
        let waiting = 0, unavailable = 0;
        if (state.scope === 'built') {
            syncBuilt(map.getCenter());
            const built = state.built;
            entries.push(...builtEntries());
            waiting = Number(built.blocksPending) + built.estimatesPending.size + built.modelsPending.size
                + (built.heightsMode === 'survey' ? built.surveyPending : 0);
            unavailable = [...built.estimates.values()].filter(answer => answer?.unavailable).length;
        } else {
            const view = map.getBounds().pad(VIEW_PAD);
            const bbox = [view.getWest(), view.getSouth(), view.getEast(), view.getNorth()];
            for (const feature of withinBbox(global.proposedBuildings, bbox, turf)) {
                const known = layoutFor(feature);
                if (known.waiting && !known.entry) waiting++;
                if (known.unavailable) unavailable++;
                const entry = known.entry;
                if (entry && !entries.includes(entry)) entries.push(entry);
            }
        }
        // Choosing the building of the selected design, as in the model view: when it has exactly one.
        if (!state.address && state.scope === 'proposed') {
            const design = global.ProposalSelection?.getKey?.();
            const buildings = new Set(entries.filter(entry => design != null && String(entry.feature.properties?.proposalId) === String(design)
                && entry.slices.some(slice => slice.floorPlans)).map(entry => entry.building));
            if (buildings.size === 1) { state.address = { building: [...buildings][0], unit: null, openFloor: false, storey: null }; writeAddress(); }
        }
        state.entries = entries;
        const chosen = state.address?.building ?? null;
        const palette = readPalette();
        const paletteKey = JSON.stringify(palette);
        const style = feature => styleFor(feature, palette);
        const rounds = chosen ? roundData() : null;
        const roundsKey = rounds?.states ? [...rounds.states.entries()].map(([k, v]) => `${k}:${v.state}`).sort().join(',') : '';
        const summary = { buildings: 0, apartments: 0, flagged: 0, waiting, unavailable, models: 0, storeys: 0 };
        state.drawn = 0;
        state.flagged = [];
        state.flatLayers = [];
        const seenKeys = new Set();
        // Reconcile per building so newly processed buildings simply add without clearing or redrawing unchanged ones.
        for (const entry of entries) {
            const key = entryRenderKey(entry);
            seenKeys.add(key);
            const isChosen = entry.building === chosen;
            const entrySlices = slicesOf([entry], links());
            const sliceLevels = entrySlices.map(({ slice }) => {
                if (!slice.floorPlans) return 'flagged';
                const levels = slice.floorPlans.storeys.map(storey => storey.level);
                return isChosen && state.hoverLevel !== null && levels.includes(state.hoverLevel) ? state.hoverLevel
                    : openStoreyOf(levels, { cut: state.cut, chosen, isChosen }, global.__floorPlanProximity);
            });
            const signature = JSON.stringify([paletteKey, isChosen, isChosen ? state.address?.unit ?? null : null, isChosen ? roundsKey : '', sliceLevels]);
            let drawn = state.drawnEntries.get(key);
            if (!drawn || drawn.entry !== entry || drawn.signature !== signature) {
                if (drawn) removeDrawnEntry(drawn);
                const planLayers = [], flatLayers = [], flagged = [];
                const entrySummary = { buildings: 0, apartments: 0, flagged: 0, models: 0, storeys: 0 };
                let drawnCount = 0;
                entrySlices.forEach(({ slice, starts }, index) => {
                    if (!slice.floorPlans) {
                        entrySummary.flagged++;
                        drawnCount++;
                        flagged.push({ ...slice, bbox: bboxOf(slice.footprint, turf) });
                        const layer = L.geoJSON({ type: 'Feature', properties: { kind: 'flagged' }, geometry: slice.footprint.geometry },
                            { pane: PANE, renderer: state.renderer.plan, interactive: false, style }).addTo(state.layers.plan);
                        planLayers.push(layer);
                        return;
                    }
                    if (entry.suggested) {
                        entrySummary.buildings++;
                        entrySummary.apartments += slice.apartmentsPerFloor;
                    } else {
                        entrySummary.models++;
                        entrySummary.storeys += slice.floorPlans.storeys.length;
                    }
                    drawnCount++;
                    const level = sliceLevels[index];
                    try {
                        const layer = L.geoJSON(planForStorey(slice.floorPlans, level, loaded.plans),
                            { pane: PANE, renderer: state.renderer.plan, interactive: false, style }).addTo(state.layers.plan);
                        planLayers.push(layer);
                        flatLayers.push(...drawFlats(entry, slice.floorPlans, level, loaded.plans, isChosen, rounds?.states, starts));
                    } catch (error) {
                        console.error(`${stamp()} Could not draw storey ${level} of ${entry.building}`, error);
                    }
                });
                drawn = { entry, signature, planLayers, flatLayers, flagged, drawnCount, summary: entrySummary };
                state.drawnEntries.set(key, drawn);
            }
            summary.buildings += drawn.summary.buildings;
            summary.apartments += drawn.summary.apartments;
            summary.flagged += drawn.summary.flagged;
            summary.models += drawn.summary.models;
            summary.storeys += drawn.summary.storeys;
            state.drawn += drawn.drawnCount;
            state.flagged.push(...drawn.flagged);
            state.flatLayers.push(...drawn.flatLayers);
        }
        for (const [key, drawn] of state.drawnEntries) {
            if (!seenKeys.has(key)) {
                removeDrawnEntry(drawn);
                state.drawnEntries.delete(key);
            }
        }
        drawSkipLabels(map, turf);
        if (state.hovered && !state.flagged.some(item => item.footprint === state.hovered.footprint)
            && !state.skipped.some(item => item.footprint === state.hovered.footprint)) hideTooltip();
        state.summary = summary;
        syncControls(entries, rounds);
    }

    function scheduleDraw() {
        if (!state.active || state.drawQueued) return;
        state.drawQueued = true;
        syncProgress();
        queueMicrotask(draw);
    }

    // ---- the controls ----

    function syncProgress() {
        if (!state.active || controls().current() !== view) return;
        const on = !!state.scope;
        if (!on && !state.progressParts) return;
        const parts = state.progressParts ??= bar(), built = state.built;
        parts.toolbar.hidden = !on;
        for (const [scope, button] of Object.entries(parts.scopeButtons)) button.setAttribute('aria-pressed', String(scope === state.scope));
        parts.setBusy(on && (Boolean(state.modulesLoading) || state.drawQueued || state.summary.waiting > 0
            || (state.scope === 'built' && (built.blocksPending || built.estimatesPending.size > 0 || built.modelsPending.size > 0
                || (built.heightsMode === 'survey' && built.surveyPending > 0)))));
    }

    // The bar, its notes, the apartments panel and the Floor plans row, as this view stands.
    function syncControls(entries, rounds = null) {
        const row = controls().row();
        const on = !!state.scope;
        if (row) {
            row.button.setAttribute('aria-pressed', String(on));
            row.accessControl.hidden = !on;
            row.accessSelect.value = state.access;
            const { buildings, apartments, flagged, waiting, unavailable } = state.summary;
            const lines = [];
            if (on && buildings && state.scope !== 'built') lines.push(t('threeMode.controls.suggestedCount', `Estimated: ${buildings} buildings · ${apartments} apartments per storey`, { buildings, apartments }));
            if (on && flagged) lines.push(t('threeMode.controls.suggestedFlagged', `${flagged} in red: too small for a minimum stair core.`, { count: flagged }));
            // Layouts wait for their street data and neighbours, and none is drawn without them.
            if (on && waiting) lines.push(t('threeMode.controls.suggestedWaitingInputs', 'Street data is loading; estimated layouts appear once it has arrived.'));
            if (on && unavailable) lines.push(t('threeMode.controls.suggestedInputsUnavailable',
                `${unavailable} buildings have no estimated layout: their street data or neighbouring buildings could not be loaded.`, { count: unavailable }));
            row.note.textContent = lines.join(' ');
            row.note.hidden = !lines.length;
        }
        syncProgress();
        if (!modules()) return;
        const parts = bar();
        parts.scopeButtons.built.hidden = false;
        const map = global.map;
        const tooFar = on && !(map.getZoom() >= MIN_ZOOM);
        const unapplied = on && state.scope === 'proposed' && links().unappliedDesign(state.address?.building, global);
        parts.zoomPart.hidden = unapplied;
        parts.unappliedPart.hidden = !unapplied;
        parts.unappliedPart.textContent = unapplied ? (parts.unappliedPart.dataset?.text || '') : '';
        parts.zoomNote.hidden = !(unapplied || tooFar);
        const chosen = state.address?.building ?? null;
        const levels = storeyLevels(entries, entries.some(entry => entry.building === chosen) ? chosen : null);
        const open = global.__floorPlanProximity.openLevel(levels, state.cut);
        parts.storeyControl.hidden = !on || !levels.length || !parts.zoomNote.hidden;
        const signature = levels.join(',');
        if (parts.storeySelect.dataset.levels !== signature) {
            parts.storeySelect.replaceChildren(...levels.map(level => new Option(global.StoreyNumbering.storeyLabel(level, t), String(level))));
            parts.storeySelect.dataset.levels = signature;
        }
        if (levels.length) parts.storeySelect.value = String(open ?? '');
        parts.upButton.disabled = global.__floorPlanProximity.stepLevel(levels, state.cut, 1) === undefined;
        parts.downButton.disabled = global.__floorPlanProximity.stepLevel(levels, state.cut, -1) === undefined;
        // The apartments panel: only once the chosen building's floor plans have loaded units.
        const chosenEntries = entries.filter(entry => entry.building === chosen);
        const units = on && chosenEntries.length ? catalogOf(chosenEntries, links()) : [];
        if (!on || !units.length) {
            parts.apartmentsButton.hidden = true;
            parts.panel.hide();
            return;
        }
        const matches = units.filter(unit => unit.key === state.address.unit);
        const unit = matches.length === 1 ? matches[0] : null;
        const suggested = chosenEntries.some(entry => entry.suggested);
        parts.panel.setCollapsed(state.collapsed);
        parts.panel.show(units, unit, suggested, units.length > 0 && state.address.unit !== null, rounds, open);
        // Named as the panel is titled.
        const name = suggested ? t('threeMode.controls.suggestedApartments', 'Estimated apartments') : t('threeMode.controls.apartments', 'Apartments');
        parts.apartmentsButton.title = name;
        parts.apartmentsButton.setAttribute('aria-label', name);
        parts.apartmentsButton.setAttribute('aria-expanded', String(!state.collapsed));
        parts.apartmentsButton.hidden = false;
    }

    function setCut(level) {
        state.cut = level;
        if (state.address) state.address = { ...state.address, storey: level };
        writeAddress();
        scheduleDraw();
    }

    function levelsNow() {
        const chosen = state.address?.building ?? null;
        return storeyLevels(state.entries, state.entries.some(entry => entry.building === chosen) ? chosen : null);
    }

    async function turnOn(scope = 'proposed') {
        state.scope = scope;
        global.XrayControls.use(view);
        const loading = ensureModules();
        syncProgress();
        try { await loading; }
        catch (error) {
            if (state.active && state.scope === scope) turnOff();
            throw error;
        }
        if (!state.active || state.scope !== scope) return;
        state.layoutsUnsubscribe ??= global.EstimatedLayouts.page().onChange(scheduleDraw);
        writeAddress();
        draw();
        // The button spins until the layouts in view are planned.
        await idle();
    }

    // Proposed ⇄ Built: the other scope's buildings, nothing chosen.
    function switchScope(scope) {
        if (!state.scope || !modules()) return turnOn(scope);
        if (scope === state.scope) return undefined;
        state.scope = scope;
        state.address = null;
        state.cut = null;
        state.hoverLevel = null;
        stopAsking();
        writeAddress();
        draw();
        return idle();
    }

    function turnOff() {
        state.scope = null;
        state.entries = [];
        state.address = null;
        state.cut = null;
        state.hoverLevel = null;
        stopAsking();
        writeAddress();
        draw();
    }

    // What X-ray's shared controls do on the 2D map.
    const view = {
        toggle() {
            const button = controls().row().button;
            if (state.scope) { turnOff(); return; }
            global.MapShell?.closeSheet?.({ restoreFocus: false });
            // Built while an existing building is the one selected, as in the model view.
            const scope = global.PlanningViews?.getSelected?.()?.role === 'existing' ? 'built' : 'proposed';
            global.BusyControl.track(button, () => turnOn(scope));
        },
        scope: scope => (['proposed', 'built'].includes(scope) ? switchScope(scope) : undefined),
        async open({ scope = 'built', building = null, center = null } = {}) {
            if (center && global.map && (scope === 'proposed' || global.map.getZoom() < MIN_ZOOM)) {
                global.map.setView([center[1], center[0]], Math.max(global.map.getZoom(), ZOOM_IN), { animate: false });
            }
            const work = !state.scope ? turnOn(scope) : scope !== state.scope ? switchScope(scope) : Promise.resolve();
            if (building) { state.address = { building, unit: null, openFloor: false, storey: null }; state.cut = null; state.collapsed = false; }
            await work;
            global.ClickStack?.close?.();
            if (state.scope === scope) {
                if (building) { state.address = { building, unit: null, openFloor: false, storey: null }; writeAddress(); }
                draw();
            }
            controls().bar(t).scopeButtons?.[scope]?.focus();
        },
        access(value) {
            state.access = ACCESS.includes(value) ? value : 'auto';
            writeAddress();
            scheduleDraw();
        },
        step(delta) {
            const next = global.__floorPlanProximity.stepLevel(levelsNow(), state.cut, delta);
            if (next !== undefined) setCut(next);
        },
        // The top storey open is the whole building: nothing is cut.
        storey: level => setCut(level === levelsNow()[0] ? null : level),
        apartments() { state.collapsed = !state.collapsed; scheduleDraw(); },
        close: () => turnOff(),
        zoomIn() {
            const map = global.map;
            const chosen = state.entries.find(entry => entry.building === state.address?.building);
            const center = chosen ? global.turf.centroid(chosen.feature).geometry.coordinates : null;
            map.setView(center ? [center[1], center[0]] : map.getCenter(), Math.max(map.getZoom(), ZOOM_IN));
        },
        choose(key) {
            const unit = catalogOf(state.entries.filter(entry => entry.building === state.address?.building), links()).find(item => item.key === key);
            if (!state.address) return;
            if (!key) { chooseBuilding(state.address.building, null, state.cut); return; }
            chooseBuilding(state.address.building, key, unit ? unit.level : state.cut);
        },
        closePanel() { state.collapsed = true; scheduleDraw(); },
        linkFor(unit) {
            const building = unit.group.building;
            if (!links().apartmentLocator(building)) return null;
            const center = global.turf.centroid(unit.group.feature).geometry.coordinates;
            return links().link(global.location.href, global.MapShare, global.MapShare.capture(global),
                { building, unit: unit.key, storeyM: unit.elevationM, suggested: unit.group.suggested, access: state.access, center });
        },
        floor: level => setCut(level),
        floorHover(level) {
            if (state.hoverLevel === level) return;
            state.hoverLevel = level;
            scheduleDraw();
        }
    };

    // Page Up and Page Down move the open storey, as in the model view.
    function onKeyDown(event) {
        if (!state.active || !state.scope || event.defaultPrevented || !['PageUp', 'PageDown'].includes(event.key)) return;
        const target = event.target;
        if (target && (target.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName))) return;
        const next = global.__floorPlanProximity?.stepLevel(levelsNow(), state.cut, event.key === 'PageUp' ? 1 : -1);
        if (next === undefined) return;
        event.preventDefault();
        setCut(next);
    }

    // The 2D map is on screen: X-ray here takes the controls and follows the address.
    function activate() {
        if (state.active) return;
        state.active = true;
        readFromAddress();
        const map = global.map;
        map.on('moveend', scheduleDraw);
        map.on('mousemove', onPointerMove);
        map.on('mouseout', hideTooltip);
        if (state.scope) {
            const scope = state.scope;
            const button = controls().row()?.button;
            const work = turnOn(scope).catch(error => console.error(`${stamp()} X-ray could not start on the 2D map`, error));
            if (button) global.BusyControl.track(button, () => work);
        } else {
            controls().use(view);
            syncControls([]);
        }
    }

    // Another view is on screen: its X-ray takes over from the address this one wrote.
    function deactivate() {
        if (!state.active) return;
        state.active = false;
        const map = global.map;
        map.off('moveend', scheduleDraw);
        map.off('mousemove', onPointerMove);
        map.off('mouseout', hideTooltip);
        clearLayers();
        stopAsking();
        controls().release(view);
    }

    function onModeChange(event) {
        const mode = event?.detail;
        if (!mode) return;
        if (mode.desired === '2d' && !mode.pending) activate();
        else deactivate();
    }

    function install() {
        if (state.installed || !global.XrayControls || !global.map) return;
        state.installed = true;
        controls().row();
        global.addEventListener('mapmodechange', onModeChange);
        // A design or the parcels changing makes the page's layouts plan again (estimated-layouts.js),
        // and another Planned form asks for other layouts: both are drawn again.
        global.addEventListener('proposedBuildingsUpdated', scheduleDraw);
        global.addEventListener('planningviewchange', scheduleDraw);
        global.addEventListener('heightSurveyUpdated', event => {
            if (!state.active || state.scope !== 'built' || !global.HeightSurveyClient.usesSurvey()) return;
            const built = state.built;
            for (const key of event.detail.keys) {
                built.estimatesPending.get(key)?.abort();
                built.estimatesPending.delete(key);
                built.estimates.delete(key);
            }
            scheduleDraw();
        });
        global.HeightSurveyClient?.ready?.then(() => {
            if (state.active && state.scope === 'built') scheduleDraw();
        });
        global.document.addEventListener('keydown', onKeyDown);
        const mode = global.__mapModeState;
        if (mode ? mode.desired === '2d' && !mode.pending : requestedView(global.location.search) === '2d') activate();
    }

    const api = {
        MIN_ZOOM, STYLES, withinBbox, requestedView, readAddress, openStoreyOf, storeyLevels, flatsOf, slicesOf, catalogOf, blockCentre, modelEntry,
        styleFor, paletteFrom, groupByStyle, flaggedAt, tooltipLines,
        isOn: () => state.active && !!state.scope, snapshot: () => ({ active: state.active, scope: state.scope, cut: state.cut,
            address: state.address, entries: state.entries.length, drawn: state.drawn, flats: state.flatLayers.length,
            built: { blocks: state.built.blocks.size, estimates: state.built.estimates.size, models: state.built.models.size } })
    };
    global.__xray2D = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    const doc = global.document;
    if (doc && typeof doc.addEventListener === 'function' && typeof global.addEventListener === 'function') {
        if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', install, { once: true });
        else install();
    }
})(typeof window !== 'undefined' ? window : globalThis);
