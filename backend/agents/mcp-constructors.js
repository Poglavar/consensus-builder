// Typed construction adapters over the exact browser generators. Source parcels and corridor
// references are resolved by the caller; these functions never discover or fabricate source data.
import { createRequire } from 'node:module';
import { appTurf as turf, intentDesign, intentEditing, constructorRuntime as runtime, corridorRuntime } from './mcp-geometry.js';
const require = createRequire(import.meta.url);
const FreeformLandTake = require('../../frontend/js/freeform-land-take.js');
const ProposalAuthoredRecord = require('../../frontend/js/proposals/authored-record.js');
const feature = geometry => ({ type: 'Feature', properties: {}, geometry });
const fail = (code, message, field, constraints) => { throw Object.assign(new Error(message), { code, field, constraints,
    next: { action: 'Correct the named construction parameters and retry.' } }); };
function number(value, fallback, field, min, max, integer = false) {
    const n = value ?? fallback;
    if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) fail('invalid-construction-parameter', `${field} is outside its supported range.`, field, { minimum: min, maximum: max, ...(integer ? { integer: true } : {}) });
    return n;
}
function ruleKind(intent, fallback) {
    const kind = intent.ruleKind ?? fallback;
    if (!['max', 'range', 'exact'].includes(kind)) fail('invalid-rule', 'Choose max, range or exact.', 'ruleKind', { enum: ['max', 'range', 'exact'] });
    return kind;
}
function sourceParcels(parcels) {
    return parcels.map(entry => {
        const f = entry.feature || entry, id = f.id ?? f.properties?.parcelId;
        if (id == null || !f.geometry) fail('parcel-identity-required', 'Each source parcel needs its exact identity and polygon.', 'parcelIds', { required: true });
        return { feature: f, parcelId: String(id) };
    });
}
// The construction site: the authored one, else the selected parcels' union. Its size has no limit
// here, as the map's site tool and building editors set none; the server's binding of every draft
// (mcp-drafts.js result: POST /designs/binding) refuses what it refuses for a design drawn on the
// map (proposals/binding.js: invalid-site, too-many-parcels).
function siteOf(intent, parcels) {
    const site = intent.site || parcels.reduce((out, p) => out ? turf.union(out, p.feature) : p.feature, null)?.geometry;
    if (!site || !['Polygon', 'MultiPolygon'].includes(site.type) || !turf.area(feature(site))) fail('invalid-site', 'Supply a polygonal construction site.', 'site', { type: ['Polygon', 'MultiPolygon'] });
    const bbox = turf.bbox(feature(site));
    if (bbox.some(n => !Number.isFinite(n)) || bbox[0] < -180 || bbox[2] > 180 || bbox[1] < -85 || bbox[3] > 85) fail('invalid-site', 'Construction site must use WGS84 coordinates.', 'site', { longitude: [-180, 180], latitude: [-85, 85] });
    return site;
}
// A source parcel's ground within the construction site: the parcel itself when the site covers it,
// else its part inside, by the shared clip; null when no ground of it is inside.
function parcelWithinSite(parcel, site) {
    const context = { site: 'mcp-constructors.parcelWithinSite' };
    if (!runtime.tolerances.isGround(turf, runtime.tolerances.uncoveredBy(turf, parcel, [feature(site)], context))) return parcel;
    const inside = runtime.arrangement.clipWith(turf, 'intersect', parcel, feature(site), context);
    return inside?.geometry && runtime.tolerances.isGround(turf, inside) ? { ...parcel, geometry: inside.geometry } : null;
}
function publish(intent, record) {
    const authored = ProposalAuthoredRecord.cleanFeatureContainers({ ...record, title: intent.title, description: intent.description, author: intent.author,
        city: intent.city, toleranceM: intent.toleranceM, origin: intent.origin, createdAt: intent.authoredAt });
    return runtime.record.published(authored);
}
function station(intent, parcels) {
    const type = intent.stationType;
    if (!['bus', 'tram', 'underground', 'elevated'].includes(type)) fail('invalid-station-type', 'Choose a supported station type.', 'stationType', { enum: ['bus', 'tram', 'underground', 'elevated'] });
    if (!Array.isArray(intent.point) || intent.point.length !== 2 || !intent.point.every(n => typeof n === 'number' && Number.isFinite(n)) || Math.abs(intent.point[0]) > 180 || Math.abs(intent.point[1]) > 85) fail('invalid-station-point', 'Supply a WGS84 point.', 'point', { longitude: [-180, 180], latitude: [-85, 85] });
    if (intent.platformHeightM != null) number(intent.platformHeightM, 10, 'platformHeightM', 3, 40);
    // The placement engine tests standing proposals. Resolved immutable design references are
    // candidate alignments for this private design, not assertions that those corridors are applied.
    const proposals = (intent.corridors || []).map(row => ({ proposalId: row.cid,
        roadProposal: { definition: corridorRuntime.osm.toView((row.content || row.design || row).roadProposal?.definition) }, applied: true }));
    const placed = runtime.stations.resolvePlacementPreview(type, intent.point, { turfApi: turf, proposals, referenceAlignments: [],
        currentPlatformHeightM: intent.platformHeightM ?? 10, parcelEntries: parcels.map(p => p.feature), maxDistanceM: 24 });
    if (!placed?.valid) fail('station-alignment-required', 'Choose a compatible corridor within 24 metres of the station point.', 'corridors', { required: true, maximumSnapDistanceM: 24 });
    const structureProposal = runtime.stations.buildEditedStationStructure({ kind: 'station', stationType: type,
        center: placed.center, bearing: placed.bearing, platformHeightM: placed.platformHeightM,
        attachment: placed.alignment, blockName: null }, {}, turf, parcels.map(p => p.feature));
    return publish(intent, { goal: 'station', site: structureProposal.geometry, geometry: null, structureProposal });
}
// The Growth rule (raised-existing-buildings.js, the builder the editor uses): the existing buildings
// at least half inside the site, or of them those named in `growth.buildingIds`, may each grow on
// their own footprint up to the limit: `growth.addedStoreys` on top of its existing height ('added'),
// or one total height, `growth.totalM` metres or else `growth.totalStoreys` ('total'), with the roof.
// `buildings` are the caller's building source footprints under the site (properties.id, .source,
// .height_m, .floors), their heights already a height survey's where one measures them. Named
// buildings make the design's site their footprints together. It takes no land.
function growth(intent, site, buildings) {
    const raised = runtime.raisedExisting, stated = intent.growth;
    if (!stated || typeof stated !== 'object' || Array.isArray(stated)) fail('invalid-growth', 'Describe how far the existing buildings may grow.', 'growth', { required: ['limit'] });
    const limit = stated.limit ?? raised.DEFAULTS.limit;
    if (!raised.LIMIT_KINDS.includes(limit)) fail('invalid-growth-limit', 'Choose added (storeys on top of each building) or total (one total height for every building).', 'growth.limit', { enum: raised.LIMIT_KINDS });
    if (stated.totalStoreys != null && stated.totalM != null) fail('growth-total-ambiguous', 'State the total height in storeys or in metres, not both.', 'growth.totalM', { oneOf: ['totalStoreys', 'totalM'] });
    const range = key => raised.LIMITS[key];
    const settings = {
        limit,
        totalUnit: stated.totalM != null ? 'metres' : 'storeys',
        totalStoreys: number(stated.totalStoreys, raised.DEFAULTS.totalStoreys, 'growth.totalStoreys', ...range('totalStoreys'), true),
        totalM: number(stated.totalM, raised.DEFAULTS.totalM, 'growth.totalM', ...range('totalM')),
        addedStoreys: number(stated.addedStoreys, raised.DEFAULTS.addedStoreys, 'growth.addedStoreys', ...range('addedStoreys'), true),
        floorHeightM: number(intent.floorHeightM, raised.DEFAULTS.floorHeightM, 'floorHeightM', ...range('floorHeightM')),
        roof: intent.roof ?? raised.DEFAULTS.roof
    };
    if (!raised.ROOFS.includes(settings.roof)) fail('invalid-roof', 'Choose a flat, pitched, mansard or mansard-low roof.', 'roof', { enum: raised.ROOFS });
    let footprints = raised.footprintsOnSite(buildings, site, turf);
    if (!footprints.length) fail('no-existing-buildings', 'The building sources show no existing building at least half inside this site.', 'growth.buildingSources', { minimumShareInsideSite: 0.5 });
    let designSite = site;
    if (stated.buildingIds != null) {
        const wanted = Array.isArray(stated.buildingIds) ? stated.buildingIds.map(String) : [];
        const named = raised.chosen(footprints, wanted);
        const missing = wanted.filter(id => !named.some(footprint => String(footprint.id) === id));
        if (!wanted.length || missing.length) fail('unknown-growth-building', `These are not existing buildings at least half inside the site: ${missing.join(', ') || 'none named'}.`,
            'growth.buildingIds', { available: footprints.map(footprint => footprint.id) });
        footprints = named;
        designSite = raised.siteOf(footprints, features => features.reduce((merged, next) => (merged ? turf.union(merged, next) : next), null));
    }
    if (limit === 'added' && !raised.heightsKnown(footprints)) fail('existing-heights-unknown', 'No height survey measures these buildings and their building sources state no height or storeys, so there is nothing to add storeys to; use the total limit.', 'growth.limit', { enum: ['total'] });
    const features = raised.raise(footprints, settings, { blockName: intent.title ?? null });
    if (!features.length) fail('nothing-to-grow', 'None of these buildings can grow under this limit: each is already as tall as the total height, or has no known height to add storeys to.',
        'growth', { leftOut: raised.leftOut(footprints, settings) });
    return publish(intent, { goal: 'buildings', site: designSite, buildingProposal: { typologyType: raised.TYPOLOGY, parameters: raised.parameters(settings) }, geometry: { buildings: features } });
}

// The buildings of a Growth design that reach beyond its site, by the rule the apply check uses
// (RaisedExistingBuildings.outsideSite, the editor's red parts and banner): a building at least half
// inside is redrawn whole, so one straddling its plot boundary leaves ground outside the site, and
// such a design is not published or put on the map until its site covers them.
// [{ buildingId, areaM2 }], empty for any other design.
export function existingOutsideSite(design) {
    if (!runtime.raisedExisting.isGrowth(design) || !design.site) return [];
    const buildings = design.geometry?.buildings || [];
    return runtime.raisedExisting.outsideSite(buildings, design.site, turf, runtime.tolerances, Number(design.toleranceM) || 0)
        .map(item => ({ buildingId: buildings[item.index]?.properties?.sourceBuildingId ?? null, areaM2: Math.round(item.areaM2 * 100) / 100 }));
}

// A typed change to a Growth design, kept in step with its saved parameters (the editor rebuilds
// from them on reopen). The controls that map cleanly are those of a total height: set_floors
// states it in storeys and set_height in metres, for the whole design, and every building is
// redrawn through the shared builder from the building it extends. Anything else would part the
// buildings from their parameters or from the existing footprints they stand on, so it is refused
// with the way to redraft.
const EXISTING_BUILDING_CHANGES = ['set_floors', 'set_height', 'set_use', 'set_access', 'rotate', 'move', 'remove_building', 'fit_to_permitted'];
export function modifyRaisedExisting(design, change) {
    const raised = runtime.raisedExisting, parameters = design?.buildingProposal?.parameters;
    if (!raised.isGrowth(design) || !EXISTING_BUILDING_CHANGES.includes(change?.type)) return null;
    const redraft = (message, field) => { throw Object.assign(new Error(`${message} Draft it again with ugt_draft_building growth and replaceDesignCid.`), {
        code: 'growth-redraft', field, next: { tool: 'ugt_draft_building', action: 'Redraft with typology growth, growth { limit, addedStoreys | totalStoreys | totalM, buildingIds, buildingSources }, floorHeightM and roof, and replaceDesignCid set to this design.' } }); };
    if (!['set_floors', 'set_height'].includes(change.type)) redraft('A Growth design keeps existing buildings on their own footprints under its limit; only set_floors and set_height for the whole design (total limit) edit it in place.', 'changes');
    if (change.buildingIndex != null) redraft('A Growth design sets one limit for all its buildings, as the editor does.', 'buildingIndex');
    const saved = raised.settingsOf(parameters);
    if (saved.limit !== 'total') redraft('This design adds storeys to each building (added limit); a total height belongs to the total limit, which may draw buildings this one leaves out.', 'buildingProposal.parameters.limit');
    const floorHeightM = number(change.floorHeightM, saved.floorHeightM, 'floorHeightM', ...raised.LIMITS.floorHeightM);
    const settings = change.type === 'set_floors'
        ? { ...saved, floorHeightM, totalUnit: 'storeys', totalStoreys: number(change.value, null, 'value', ...raised.LIMITS.totalStoreys, true) }
        : { ...saved, floorHeightM, totalUnit: 'metres', totalM: number(change.value, null, 'value', ...raised.LIMITS.totalM) };
    const buildings = design.geometry?.buildings || [];
    const footprints = buildings.map(building => ({ id: building.properties?.sourceBuildingId ?? null, height_m: building.properties?.existingHeight ?? null, geometry: building.geometry }));
    const next = structuredClone(design);
    next.buildingProposal.parameters = { ...parameters, ...raised.parameters(settings) };
    next.geometry.buildings = raised.raise(footprints, settings, { blockName: buildings[0]?.properties?.block ?? null }).map(ProposalAuthoredRecord.cleanFeature);
    if (!next.geometry.buildings.length) redraft('Every building of this design is already as tall as that total height, so none would be left.', 'value');
    return next;
}

export function buildTypedDesign(intent, { parcels = [], existingBuildings = null } = {}) {
    const entries = sourceParcels(parcels);
    if (intent.kind === 'station') return station(intent, entries);
    if (intent.kind === 'track') return publish(intent, intentDesign.build(intent, { turf }));
    const typology = intent.typology || 'freeform';
    if (!['freeform', 'block', 'row', 'detached', 'growth'].includes(typology)) fail('invalid-typology', 'Choose a supported building typology.', 'typology', { enum: ['freeform', 'block', 'row', 'detached', 'growth'] });
    const site = siteOf(intent, entries);
    if (typology === 'growth' || intent.growth != null) {
        if (typology !== 'growth') fail('growth-needs-typology', 'growth belongs to a Growth design.', 'typology', { enum: ['growth'] });
        if (!Array.isArray(existingBuildings)) fail('building-source-required', 'A Growth design needs the buildings a building source shows under the site.', 'growth.buildingSources', { required: true });
        return growth(intent, site, existingBuildings);
    }
    // Without an explicit seed each site gets its own stable variation, as the editor rolls a fresh one;
    // a constant default would give every agent-drafted rule the same example heights.
    const seed = number(intent.seed, runtime.rules.hashSeed(JSON.stringify(site)), 'seed', 0, 0xffffffff, true);
    const floorHeightM = number(intent.floorHeightM, typology === 'block' ? 3.5 : 3, 'floorHeightM', 0.5, 20);
    const defaultHeight = typology === 'block' ? 17.5 : typology === 'row' ? 12 : typology === 'detached' ? 15 : 10;
    const height = number(intent.height, intent.floors != null ? intent.floors * floorHeightM : defaultHeight, 'height', 0.5, 800);
    const floors = number(intent.floors, Math.max(1, Math.floor(height / floorHeightM)), 'floors', 1, 200, true);
    if (typology === 'freeform') {
        let footprint = intent.footprint;
        const explicitFootprint = Boolean(footprint);
        const rotation = number(intent.rotationDegrees, 0, 'rotationDegrees', -360, 360);
        if (!footprint && intent.coverage == null) {
            const [lng, lat] = turf.pointOnFeature(feature(site)).geometry.coordinates;
            const ring = runtime.singleBuilding.buildRectangleRing({ lng, lat }, {
                widthM: number(intent.depthM, 20, 'depthM', 1, 1000), lengthM: number(intent.lengthM, 20, 'lengthM', 1, 1000), rotationDeg: rotation
            });
            footprint = { type: 'Polygon', coordinates: [ring] };
        }
        if (explicitFootprint && rotation) footprint = runtime.singleBuilding.rotateGeometry(footprint, rotation);
        const design = intentDesign.build({ ...intent, kind: 'building', site, footprint, floors, height }, { turf });
        if (!explicitFootprint && intent.coverage != null && rotation) {
            const building = design.geometry.buildings[0];
            const rotated = runtime.singleBuilding.rotateGeometry(building.geometry, rotation);
            const clipped = turf.intersect(feature(site), feature(rotated));
            if (!clipped?.geometry || turf.area(clipped) < 1) fail('invalid-footprint', 'The rotated building has no measurable footprint inside its site.', 'rotationDegrees', { withinSite: true });
            building.geometry = clipped.geometry;
        }
        if (intent.offsetEastM != null || intent.offsetNorthM != null) design.geometry.buildings[0] = intentEditing.transform(design.geometry.buildings[0], {
            eastM: number(intent.offsetEastM, 0, 'offsetEastM', -1000, 1000), northM: number(intent.offsetNorthM, 0, 'offsetNorthM', -1000, 1000) });
        const landPlan = FreeformLandTake.plan({ buildings: design.geometry.buildings, parcels: entries.map(entry => entry.feature), whole: new Set(), turf });
        design.site = structuredClone(landPlan.footprint.geometry);
        design.geometry.landTake = structuredClone(landPlan.take.geometry);
        design.geometry.buildings[0].properties.rotation = rotation;
        design.geometry.buildings[0].properties.footprintMode = 'polygon';
        design.buildingProposal.parameters.rotation = rotation;
        return publish(intent, { ...design, goal: 'single' });
    }
    if (typology === 'row' && entries.length && new Set(entries.map(entry => entry.parcelId)).size < 2) fail('row-needs-two-parcels', 'Row houses need at least two selected parcels.', 'parcelIds', { minItems: 2, unique: true });
    // A Block on a site without parcels builds on the whole site as one superparcel, the design
    // parcel the site tool hands the Block editor for a drawn site (site-plots.js siteSuperparcel).
    const blockParcels = typology === 'block' && !entries.length
        ? [runtime.sitePlots.siteSuperparcel(site, { turf })].map(superparcel => ({ feature: superparcel, parcelId: superparcel.properties.parcelId }))
        : entries;
    const minPlotAreaM2 = number(intent.minPlotAreaM2, 50, 'minPlotAreaM2', 0, 1_000_000);
    // Balconies may stand out of the envelope by balconyDepthM; a pitched roof adds an attic on top,
    // a mansard a storey inside the roof.
    if (intent.roof != null && !runtime.rules.ROOF_KINDS.includes(intent.roof)) fail('invalid-roof', 'Choose a flat, pitched, mansard or mansard-low roof.', 'roof', { enum: runtime.rules.ROOF_KINDS });
    // The design's use is its rule's (building-use.js): a Block may leave it automatic (shops on the
    // ground floor from five storeys), a Row or Detached rule starts as housing.
    const ruleUse = intent.use == null ? null : runtime.use.normalize(String(intent.use));
    if (intent.use != null && !ruleUse) fail('invalid-use', `Choose a building use: ${runtime.use.USES.join(', ')}.`, 'use', { enum: runtime.use.USES });
    // Point cores or a corridor for the suggested layout, on the rule like the use; automatic is unstored.
    const ruleAccess = intent.access == null ? null : runtime.use.normalizeAccess(String(intent.access));
    if (intent.access != null && !ruleAccess) fail('invalid-access', `Choose an access: ${runtime.use.ACCESS.join(', ')}.`, 'access', { enum: runtime.use.ACCESS });
    const extras = { balconyDepthM: number(intent.balconyDepthM, 0, 'balconyDepthM', 0, 5), roof: intent.roof,
        use: ruleUse || (typology === 'block' ? null : 'residential'), access: ruleAccess };
    if (typology === 'detached') {
        // The optional limits, each within the range the app's rule keeps (PARCEL_LIMITS); coverage is
        // the same (0, 1] fraction as a freeform design's.
        const limits = {};
        const limitFields = { frontSetbackM: 'frontSetbackM', rearSetbackM: 'rearSetbackM', setbackHeightRatio: 'setbackHeightRatio', maxHeightM: 'maxHeightM',
            minFrontageM: 'minFrontageM', coverage: 'maxCoverage', minNaturalGround: 'minNaturalGround', maxFloorAreaRatio: 'maxFloorAreaRatio', maxFootprintAreaM2: 'maxFootprintAreaM2' };
        for (const [field, key] of Object.entries(limitFields)) {
            if (intent[field] == null) continue;
            const [min, max] = runtime.rules.PARCEL_LIMITS[key];
            limits[key] = number(intent[field], null, field, min, max);
        }
        const rule = runtime.rules.normalizeParcelRule({ typology: 'parcelBased', kind: ruleKind(intent, 'max'), maxFloors: floors,
            floorHeightM, minDistance: number(intent.setbackM, 3, 'setbackM', 0, 50), minFloors: number(intent.minFloors, 0, 'minFloors', 0, floors, true),
            minFootprintAreaM2: number(intent.minFootprintAreaM2, 0, 'minFootprintAreaM2', 0, 1_000_000), minPlotAreaM2, ...limits, ...extras });
        // Front and rear yards are measured from the edge facing a street (the caller reads the
        // streets around the site); without them each plot's longest edge is its front, as in the app.
        // The street also picks the edge a site without parcels is cut into plots along.
        const streets = Array.isArray(intent.streets) ? intent.streets : [];
        const buildings = [], excluded = [];
        // The plots the rule builds on, as in the app: the selected parcels, each within the site
        // (whole when the site is their union, as on a parcel selection), or on a site without
        // parcels the plots the site tool cuts along the street it faces (site-drawing.js enterPlots).
        const plots = [];
        if (entries.length) {
            for (const entry of entries) {
                const ground = parcelWithinSite(entry.feature, site);
                if (ground) plots.push({ ...entry, feature: ground });
                else excluded.push({ parcelId: entry.parcelId, status: 'outside-site' });
            }
        } else {
            const { frontageEdgeIndex } = runtime.sitePlots.frontageFromStreets(site, streets, { turf });
            for (const plot of runtime.sitePlots.cutPlots(site, { frontageEdgeIndex, plotWidthM: runtime.sitePlots.DETACHED_PLOT_WIDTH_M, turf })) {
                plots.push({ feature: plot, parcelId: plot.properties.parcelId });
            }
        }
        for (const [index, entry] of plots.entries()) {
            const outcome = runtime.rules.evaluateParcel(entry.feature, rule, { turf, largestPolygon: runtime.footprints.toSingleLargestPolygon, streets });
            if (!outcome.envelope) { excluded.push({ parcelId: entry.parcelId, status: outcome.status }); continue; }
            outcome.envelope.properties = { ...outcome.envelope.properties, type: 'proposedParcelBasedBuilding', parcelId: entry.parcelId,
                urbanRule: rule, variationSeed: runtime.rules.hashSeed(seed, entry.parcelId), buildingIndex: index };
            buildings.push(outcome.envelope);
        }
        if (!buildings.length) fail('building-rule-no-room', entries.length ? 'No source parcel can satisfy this detached rule.'
            : 'No plot cut from the site can satisfy this detached rule.', 'setbackM', { excluded });
        return publish(intent, { goal: 'parcelBased', site, buildingProposal: { typologyType: 'parcelBased', parameters: { ...rule, rule, seed } }, geometry: { buildings } });
    }
    const rule = runtime.rules.normalizeBlockRule({ typology: typology === 'row' ? 'row' : 'block', kind: ruleKind(intent, 'exact'),
        maxHeightM: height, minHeightM: number(intent.minHeightM, 0, 'minHeightM', 0, height),
        minDepthM: number(intent.minDepthM, 0, 'minDepthM', 0, 50), floorHeightM, minPlotAreaM2, ...extras });
    let depth = number(intent.depthM, typology === 'row' ? 10 : 15, 'depthM', 1, 1000);
    let massing, parameters;
    if (typology === 'row') {
        const rowParcels = entries.length ? entries.map(p => p.feature) : runtime.sitePlots.cutPlots(site, {
            plotWidthM: runtime.sitePlots.ROW_PLOT_WIDTH_M, turf
        });
        if (rowParcels.length < 2) fail('row-needs-two-plots', 'The site needs at least two row plots.', 'outline', { minItems: 2 });
        const block = { site: feature(site), parcels: rowParcels.map(p => ({ feature: p })) };
        const initial = { lengthM: 40, depthM: 10, height };
        const sizing = runtime.buildingRules.createRowPlacement(initial);
        const dimensions = intent.lengthM == null || intent.depthM == null ? sizing.calculate(block) : null;
        depth = number(intent.depthM, dimensions?.maxLength / 2, 'depthM', 1, 1000);
        const settings = { lengthM: number(intent.lengthM, dimensions?.maxLength, 'lengthM', 1, 1000), depthM: depth,
            chamferM: number(intent.chamferM, 0, 'chamferM', 0, 50), offsetEastM: number(intent.offsetEastM, 0, 'offsetEastM', -1000, 1000),
            offsetNorthM: number(intent.offsetNorthM, 0, 'offsetNorthM', -1000, 1000), rotationRadians: number(intent.rotationDegrees, 0, 'rotationDegrees', -360, 360) * Math.PI / 180, height };
        let placed;
        if (intent.offsetEastM != null || intent.offsetNorthM != null || intent.rotationDegrees != null) {
            const generated = runtime.buildingRules.rowFootprint(block, settings, { turf });
            placed = generated && { feature: generated.feature, offsetX: settings.offsetEastM, offsetY: settings.offsetNorthM, rotation: settings.rotationRadians };
        } else placed = runtime.buildingRules.createRowPlacement(settings).place(block, { rotation: settings.rotationRadians });
        massing = placed?.feature;
        if (!massing || !runtime.singleBuilding.footprintWithinBoundary(massing, feature(site), turf)) fail('row-no-room', 'The requested row does not fit the site; revise dimensions or offsets.', 'lengthM', { withinSite: true });
        settings.offsetEastM = placed.offsetX; settings.offsetNorthM = placed.offsetY; settings.rotationRadians = placed.rotation;
        parameters = { typology: 'row', length: settings.lengthM, width: depth, height, chamfer: settings.chamferM,
            offsetX: settings.offsetEastM, offsetY: settings.offsetNorthM, rotation: settings.rotationRadians, rule, seed, manualMode: false };
    } else {
        const setback = number(intent.setbackM, 2, 'setbackM', 0, 50), simplifyM = number(intent.simplifyM, 0, 'simplifyM', 0, 50);
        const shape = runtime.footprints.toSingleLargestPolygon(feature(site));
        if (!shape || site.type !== 'Polygon') fail('block-site-disconnected', 'Use one connected Polygon for each Block.', 'site', { type: 'Polygon' });
        const ring = runtime.buildingRules.blockRingOutline(shape, shape, { setback, width: depth, simplifyM });
        if (!ring?.outer) fail('block-no-room', 'No Block fits the requested setback.', 'setbackM', { withinSite: true });
        const positions = field => {
            const values = intent[field] || [];
            if (!Array.isArray(values) || values.length > 10 || values.some(n => typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1)) fail('invalid-block-controls', 'Use up to ten fractions from 0 to 1 along the outer ring.', field, { maximumItems: 10, minimum: 0, maximum: 1 });
            return [...values];
        };
        const gapPositions = positions('gapPositions'), wingPositions = positions('wingPositions');
        const gapWidthM = number(intent.gapWidthM, 5, 'gapWidthM', 1, 20), wingLengthM = number(intent.wingLengthM, 10, 'wingLengthM', 10, 200);
        const chamferM = number(intent.chamferM, 0, 'chamferM', 0, 50);
        if (!ring.inner && (gapPositions.length || wingPositions.length)) fail('block-courtyard-required', 'The courtyard collapsed; reduce the Block depth before adding gaps or wings.', 'depthM', { courtyardRequired: true });
        massing = runtime.buildingRules.blockMassingFromRing(ring, shape, { width: ring.widthAchieved, setback, simplifyM, height, chamferM, gapPositions, gapWidthM, wingPositions, wingLengthM });
        parameters = { typology: 'block', height, width: ring.widthAchieved, setback, simplifyM, chamfer: chamferM,
            gaps: gapPositions, gapWidth: massing.properties.gapWidth ?? gapWidthM, wings: wingPositions, wingLength: wingLengthM, rule, seed };
    }
    massing = runtime.rules.massingWithRule(massing, rule, seed, { turf });
    // The site-first Row editor saves the continuous massing, using synthetic plots for sizing;
    // splitting it into tiny synthetic pieces would wrongly exclude valid small buildings.
    const split = typology === 'row' && !entries.length ? { pieces: [massing] }
        : runtime.rules.splitMassingByParcels(massing, blockParcels, rule, seed, { turf, largestPolygon: runtime.footprints.toSingleLargestPolygon });
    if (!split.pieces.length) fail('building-rule-no-room', entries.length ? 'No source parcel can satisfy this building rule.'
        : 'The site cannot satisfy this building rule.', entries.length ? 'parcelIds' : 'outline', { excluded: split.excluded });
    return publish(intent, { goal: typology === 'row' ? 'row' : 'buildings', site, buildingProposal: { typologyType: typology === 'row' ? 'row' : 'block', parameters },
        geometry: { buildings: split.pieces, ruleMassing: massing } });
}

// Granular edits must retain authored track targets and re-check the actual edited stretches.
export function validateTrackDesign(design, original) {
    if (!design?.roadProposal) return;
    const definition = design.roadProposal.definition;
    const view = corridorRuntime.osm.toView(definition);
    const previous = original?.roadProposal?.definition?.metadata;
    const metadata = view.metadata || {};
    const tracks = (view.profile?.strips || []).some(strip => strip.type === 'rail')
        || Object.values(view.segmentProfiles || {}).some(profile => profile.strips?.some(strip => strip.type === 'rail'));
    if (previous?.trackMinRadius != null && (!tracks || metadata.trackMinRadius == null || metadata.trackSpeed == null)) {
        fail('track-constraints-required', 'Retain the authored track speed and radius targets when editing a track.', 'roadProposal.definition.metadata', { required: ['trackSpeed', 'trackMinRadius'] });
    }
    if (!tracks) return;
    const speed = metadata.trackSpeed;
    if (![50, 80, 120, 160, 200, 250].includes(speed)) fail('invalid-track-speed', 'Choose a supported track design speed.', 'roadProposal.definition.metadata.trackSpeed', { enum: [50, 80, 120, 160, 200, 250] });
    const minimum = metadata.trackMinRadius;
    const target = corridorRuntime.geometry.getMinCurvatureRadius(speed);
    if (typeof minimum !== 'number' || !Number.isFinite(minimum) || minimum < target || minimum > 100000) fail('invalid-track-radius', 'The minimum track radius must meet its speed target.', 'roadProposal.definition.metadata.trackMinRadius', { minimum: target, maximum: 100000 });
    const segments = view.segments || view.points || [];
    const violations = corridorRuntime.geometry.measureCorridorCurvature(segments, minimum);
    if (violations.length) fail('track-curvature-constraint', 'Edited track bends violate the authored minimum radius.', 'roadProposal.definition.osm', { minimumRadiusM: minimum, violations });
}
