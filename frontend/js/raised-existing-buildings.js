// The Growth rule (`parameters.typology: "growth"`, docs/vocabulary.md): existing buildings that may
// grow, each on its own footprint, up to a limit: storeys added on top of its existing height
// ('added'), or one total height stated in storeys or metres ('total'), with the design's roof. A
// building grows from where its walls end: one whose eaves are known below its top (a pitched roof)
// from its eaves, its old roof replaced, and any other (a flat roof, or eaves not known) from its
// top. The
// buildings are those at least half inside the design's site, so a site made of chosen buildings'
// footprints is a choice of buildings. Pure: the editor, the Growth buttons and the MCP constructor
// all build their buildings, site and saved parameters here, so a design an agent drafts is the
// design a person saves.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.RaisedExistingBuildings = api;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : null), function () {
    'use strict';
    const TYPOLOGY = 'growth';
    // What the limit is measured as: one total height, or storeys added to each building.
    const LIMIT_KINDS = Object.freeze(['total', 'added']);
    // What a total height is stated in.
    const TOTAL_UNITS = Object.freeze(['storeys', 'metres']);
    const ROOFS = Object.freeze(['flat', 'pitched', 'mansard', 'mansard-low']);
    // The editor's controls: total storeys, total metres, added storeys and the storey height in metres.
    const LIMITS = Object.freeze({ totalStoreys: [1, 20], totalM: [3, 100], addedStoreys: [0, 20], floorHeightM: [2.5, 5] });
    const DEFAULTS = Object.freeze({ limit: 'total', totalUnit: 'storeys', totalStoreys: 6, totalM: 21, addedStoreys: 1, floorHeightM: 3.5, roof: 'flat' });
    const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;

    // The buildings a design on `site` redraws: those at least half inside it, so neighbours merely
    // touching its boundary are not swept in. `features` are the building sources' footprints
    // (properties.id and .source); each comes back as { ...properties, id: 'source:id', geometry }.
    function footprintsOnSite(features, site, turf) {
        const block = { type: 'Feature', properties: {}, geometry: site && site.type === 'Feature' ? site.geometry : site };
        const mostlyInside = feature => {
            try {
                const inside = turf.intersect(feature, block);
                return !!inside && turf.area(inside) >= 0.5 * turf.area(feature);
            } catch (_) { return false; }
        };
        return (features || []).filter(feature => feature && feature.geometry && mostlyInside(feature)).map(feature => ({
            ...feature.properties, id: `${feature.properties.source}:${feature.properties.id}`, geometry: feature.geometry
        }));
    }

    // The building's current height as far as its source knows it: the measured height, else its
    // storeys times the design's storey height, else null.
    // A source may state either as a numeric string; null, absent and zero all read as unknown.
    function existingHeightOf(footprint, floorHeightM) {
        const measured = Number(footprint && footprint.height_m);
        if (positive(measured)) return measured;
        const floors = Number(footprint && footprint.floors);
        if (positive(floors)) return floors * floorHeightM;
        return null;
    }

    // What the rule asks the building facts of an existing building (buildings/building-fact-sources.js withFacts).
    const FACTS = Object.freeze(['height_m', 'storeys', 'eave_m']);
    // Where the building's walls end below its top, as far as its sources know: its eaves (`eave_m`)
    // when they are stated below its height, which is a pitched roof; else null: the walls of a flat
    // roof reach its top, and where no eaves are known the same is taken.
    function existingEaveOf(footprint, floorHeightM) {
        const eave = Number(footprint && footprint.eave_m), top = existingHeightOf(footprint, floorHeightM);
        return positive(eave) && top !== null && eave < top ? eave : null;
    }
    // Whether the design builds on the building at all: storeys, or a roof that holds one or is not
    // the flat top it had. Only then is a pitched roof taken off.
    const buildsOn = settings => settings.addedStoreys > 0 || (settings.roof && settings.roof !== 'flat');

    // Whether 'added' means anything here: some building's current height or storeys is known.
    function heightsKnown(footprints) {
        return (footprints || []).some(footprint => footprint && (positive(Number(footprint.height_m)) || positive(Number(footprint.floors))));
    }

    // The one total height of a 'total' limit, in metres.
    function totalHeightM(settings) {
        return settings.totalUnit === 'metres' ? settings.totalM : settings.totalStoreys * settings.floorHeightM;
    }

    // Per-building height the rule permits (`proposedH`), or null with why the building is left out.
    // 'added': the added storeys on top of where its walls end: its eaves when they are known below
    // its top and the design builds on it (`existingEave`, the old roof replaced), else its current height.
    // A building whose height is unknown is left out ('height-unknown'), there is nothing to add to.
    // 'total': the stated total height, also for a building whose height is unknown; one already
    // that tall is left out ('at-limit'), since the rule only lets buildings grow.
    function proposedHeightOf(footprint, settings) {
        const existingH = existingHeightOf(footprint, settings.floorHeightM);
        if (settings.limit === 'added') {
            if (existingH === null) return { existingH, proposedH: null, leftOut: 'height-unknown' };
            const existingEave = buildsOn(settings) ? existingEaveOf(footprint, settings.floorHeightM) : null;
            return { existingH, ...(existingEave !== null ? { existingEave } : {}), proposedH: (existingEave ?? existingH) + settings.addedStoreys * settings.floorHeightM, leftOut: null };
        }
        const total = totalHeightM(settings);
        if (existingH !== null && existingH >= total) return { existingH, proposedH: null, leftOut: 'at-limit' };
        return { existingH, proposedH: total, leftOut: null };
    }

    // The buildings the rule leaves out, each with the reason: [{ id, reason }].
    function leftOut(footprints, settings) {
        return (footprints || []).map(footprint => ({ id: footprint && footprint.id != null ? footprint.id : null,
            reason: proposedHeightOf(footprint, settings).leftOut })).filter(item => item.reason);
    }

    // One proposed building per footprint the rule lets grow, on its own footprint at the height the
    // rule permits, carrying the building it extends (sourceBuildingId, existingHeight), the storey
    // height and the roof.
    function raise(footprints, settings, { blockName = null, reuseGeometry = false } = {}) {
        const features = [];
        (footprints || []).forEach(footprint => {
            const { existingH, existingEave, proposedH } = proposedHeightOf(footprint, settings);
            if (proposedH === null) return;
            // The editor treats the source coordinates as immutable until it copies
            // the design for saving. Other callers receive independent geometries.
            let geometry = footprint.geometry;
            if (!reuseGeometry) {
                try { geometry = JSON.parse(JSON.stringify(geometry)); } catch (_) { return; }
            }
            if (!geometry) return;
            features.push({
                type: 'Feature',
                properties: {
                    type: 'proposedBuilding',
                    block: blockName,
                    basedOnExisting: true,
                    sourceBuildingId: footprint.id != null ? footprint.id : null,
                    existingHeight: existingH,
                    // A pitched roof replaced: the eaves the walls now rise from.
                    ...(existingEave != null ? { existingEave: Math.round(existingEave * 100) / 100 } : {}),
                    height: Math.round(proposedH * 100) / 100,
                    // The design's storey height: Plan stats counts the storeys before and after by it,
                    // and a slanted roof sets its attic by it (rule-building-details.js detailRuleOf).
                    floorHeightM: settings.floorHeightM,
                    // The roof set on the raised building (rule-building-details.js reads it from here).
                    ...(settings.roof && settings.roof !== 'flat' ? { roof: settings.roof } : {}),
                    buildingIndex: features.length
                },
                geometry
            });
        });
        return features;
    }

    // The buildings that would stop the design going on the map: for each raised building, the part
    // of it outside `site` when that part is ground under the shared rule the apply check uses
    // (`ground` is geometry-tolerances.js). A building at least half inside is kept by
    // footprintsOnSite, so a straddling one is redrawn whole and must be shown before Done.
    function outsideSite(features, site, turf, ground, toleranceM = 0) {
        const cover = { type: 'Feature', properties: {}, geometry: site && site.type === 'Feature' ? site.geometry : site };
        const outside = [];
        (features || []).forEach((feature, index) => {
            const rest = ground.uncoveredBy(turf, feature, [cover], { site: 'raised-existing-buildings.outsideSite' });
            if (!rest || !ground.isGround(turf, rest, toleranceM)) return;
            outside.push({ index, areaM2: turf.area(rest), geometry: rest.geometry });
        });
        return outside;
    }

    // The design's saved parameters, from which the editor reopens it. `kind: 'max'` is the urban
    // rules' "up to" (urban-rule-variation.js RULE_KINDS): the buildings drawn are what the rule permits.
    function parameters(settings) {
        return {
            typology: TYPOLOGY,
            kind: 'max',
            limit: settings.limit,
            totalUnit: settings.totalUnit,
            totalStoreys: settings.totalStoreys,
            totalM: settings.totalM,
            addedStoreys: settings.addedStoreys,
            floorHeightM: settings.floorHeightM,
            roof: settings.roof
        };
    }

    // Whether saved parameters, or a design carrying them, are a Growth rule.
    function isGrowth(subject) {
        if (!subject || typeof subject !== 'object') return false;
        const sub = subject.buildingProposal || subject.building_proposal;
        if (sub) return sub.typologyType === TYPOLOGY || isGrowth(sub.parameters);
        return subject.typology === TYPOLOGY;
    }

    // Saved parameters back as settings, each value kept only when it is one the rule allows.
    function settingsOf(saved) {
        const source = saved && typeof saved === 'object' ? saved : {};
        const within = (key, integer) => {
            const value = source[key], [min, max] = LIMITS[key];
            return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isInteger(value))
                ? value : DEFAULTS[key];
        };
        return {
            limit: LIMIT_KINDS.includes(source.limit) ? source.limit : DEFAULTS.limit,
            totalUnit: TOTAL_UNITS.includes(source.totalUnit) ? source.totalUnit : DEFAULTS.totalUnit,
            totalStoreys: within('totalStoreys', true),
            totalM: within('totalM', false),
            addedStoreys: within('addedStoreys', true),
            floorHeightM: within('floorHeightM', false),
            roof: ROOFS.includes(source.roof) ? source.roof : DEFAULTS.roof
        };
    }

    // The buildings among `footprints` named by `ids` ('source:id'), in the order of `footprints`.
    function chosen(footprints, ids) {
        const wanted = new Set((ids || []).map(String));
        return (footprints || []).filter(footprint => footprint && wanted.has(String(footprint.id)));
    }

    // The site of a design led by its buildings: their footprints together, so the design covers
    // exactly the chosen buildings and nothing else on their parcels. `union(features)` merges
    // polygon features into one (the caller's own, as turf 6 unions two at a time); null without any.
    function siteOf(footprints, union) {
        const features = (footprints || []).filter(footprint => footprint && footprint.geometry)
            .map(footprint => ({ type: 'Feature', properties: {}, geometry: footprint.geometry }));
        if (!features.length) return null;
        const merged = features.length === 1 ? features[0] : union(features);
        return merged && merged.type === 'Feature' ? merged.geometry : merged || null;
    }

    // The buildings standing on selected parcels, parcel by parcel, for choosing which of them grow.
    // `parcels` are [{ id, feature }]; `footprints` are footprintsOnSite's, over the parcels together.
    // Each building belongs to the parcel holding most of it; the largest on a parcel is its main
    // building, the rest outbuildings. Parcels without a building are left out.
    // [{ parcelId, buildings: [{ id, areaM2, main }] }], buildings largest first.
    function byParcel(parcels, footprints, turf) {
        const groups = new Map();
        (footprints || []).forEach(footprint => {
            if (!footprint || !footprint.geometry) return;
            const feature = { type: 'Feature', properties: {}, geometry: footprint.geometry };
            let home = null, most = 0;
            (parcels || []).forEach(parcel => {
                let share = 0;
                try {
                    const inside = turf.intersect(feature, parcel.feature);
                    share = inside ? turf.area(inside) : 0;
                } catch (_) { share = 0; }
                if (share > most) { most = share; home = parcel; }
            });
            if (!home) return;
            const id = String(home.id);
            if (!groups.has(id)) groups.set(id, { parcelId: id, buildings: [] });
            groups.get(id).buildings.push({ id: footprint.id, areaM2: turf.area(feature), main: false });
        });
        return (parcels || []).map(parcel => groups.get(String(parcel.id))).filter(Boolean).map(group => {
            group.buildings.sort((a, b) => b.areaM2 - a.areaM2);
            group.buildings[0].main = true;
            return group;
        });
    }

    // The main building of every parcel: what grows unless a person chooses otherwise.
    const mainIds = groups => (groups || []).map(group => group.buildings.find(building => building.main).id);
    // Whether a person has anything to choose: some parcel carries more than one building.
    const needsChoice = groups => (groups || []).some(group => group.buildings.length > 1);

    return { TYPOLOGY, LIMIT_KINDS, TOTAL_UNITS, ROOFS, FACTS, LIMITS, DEFAULTS, footprintsOnSite, existingHeightOf, existingEaveOf, heightsKnown, totalHeightM,
        proposedHeightOf, leftOut, raise, outsideSite, parameters, isGrowth, settingsOf, chosen, siteOf, byParcel, mainIds, needsChoice };
});
