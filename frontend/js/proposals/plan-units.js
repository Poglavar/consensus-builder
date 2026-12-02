// Apartments counted building by building for Plan stats and Compare plans: each building's estimated
// layout comes from the page's estimated layouts (estimated-layouts.js), the one source X-ray shows, and
// its apartments are counted; a building's own floor plans count as they are. A design building the
// page shows (an applied design's building, the same footprint and use) is counted from the very layout
// X-ray shows; a building of a plan that is not applied is laid out from the same inputs over the
// plan's own designs, parcels and corridors (its scene). Only a building stated as housing is laid out
// (building-use.js; a Block, Row or Detached rule building is housing): a building the planner cannot
// lay out, one of another or no stated use, an existing building, or an uploaded model without floor
// plans stays with the per-m² rule in plan-yield.js, and the reason is kept.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.PlanUnits = api;
})(typeof window !== 'undefined' ? window : null, function (root) {
    'use strict';
    const yieldApi = () => (root && root.__planYield) || (typeof require === 'function' ? require('./plan-yield.js') : null);
    const useApi = () => (root && root.BuildingUse) || (typeof require === 'function' ? require('../building-use.js') : null);

    // The building's or its rule's stated use, or 'residential' for a housing rule's building that states none.
    function useOf(feature) {
        const props = (feature && feature.properties) || {};
        const stated = useApi().statedUse(props);
        if (stated) return stated;
        const typology = props.urbanRule && props.urbanRule.typology;
        return useApi().HOUSING_TYPOLOGIES.includes(typology) ? 'residential' : null;
    }

    // { apartments, shopNetM2, workNetM2 } from a floor-plan model (building-floor-plans v3): the
    // apartments on every storey (multi-storey dwellings sharing a dwellingId count once), the
    // shops' net area, and the offices' net area, which includes the apartments of a storey the use
    // gives to offices (mixed: the first floor).
    function countModel(floorPlans, use = null) {
        const storeys = (Array.isArray(floorPlans && floorPlans.storeys) ? floorPlans.storeys : []).filter(storey => !(storey.level < 0));
        const uses = use ? useApi().storeyUses(use, storeys.length) : [];
        const area = (units, kind) => units.filter(unit => unit.kind === kind).reduce((sum, unit) => sum + (Number(unit.areaM2) || 0), 0);
        const seenDwellings = new Set();
        return storeys.reduce((sum, storey, index) => {
            const units = Array.isArray(storey.units) ? storey.units : [];
            const office = uses[Number.isInteger(storey.level) ? storey.level : index] === 'office';
            let storeyApts = 0;
            if (!office) {
                for (const unit of units) {
                    if (unit.kind !== 'apartment') continue;
                    if (unit.dwellingId) {
                        if (seenDwellings.has(unit.dwellingId)) continue;
                        seenDwellings.add(unit.dwellingId);
                    }
                    storeyApts += 1;
                }
            }
            return {
                apartments: sum.apartments + storeyApts,
                workNetM2: sum.workNetM2 + area(units, 'office') + (office ? area(units, 'apartment') : 0),
                shopNetM2: sum.shopNetM2 + area(units, 'shop')
            };
        }, { apartments: 0, shopNetM2: 0, workNetM2: 0 });
    }

    // The apartments of a layout ({ request, planned }, estimated-layouts.js) asked for `asked`: its
    // count, or { reason }. A stepped building is laid out once, as a whole, at its first part, and
    // counted there; its other parts bring nothing of their own (else the rule would count them again).
    function countLayout(layout, asked, use) {
        if (!layout) return { reason: 'no-layout' };
        const parts = layout.request.parts || [];
        if (parts.length > 1 && parts[0] !== asked) return { apartments: 0, shopNetM2: 0, workNetM2: 0 };
        const slices = layout.planned?.slices || [];
        const failed = slices.find(slice => !slice.result || !slice.result.floorPlans);
        if (!slices.length || failed) {
            const warning = failed && failed.result && (failed.result.warnings || []).find(item => item.severity === 'error');
            return { reason: warning ? warning.code : 'no-layout' };
        }
        return slices.reduce((sum, slice) => {
            const counted = countModel(slice.result.floorPlans, use);
            return { apartments: sum.apartments + counted.apartments, shopNetM2: sum.shopNetM2 + counted.shopNetM2, workNetM2: sum.workNetM2 + counted.workNetM2 };
        }, { apartments: 0, shopNetM2: 0, workNetM2: 0 });
    }

    /**
     * One building: { apartments, shopNetM2, workNetM2 } or { reason } when the rule has to count it.
     * deps: { layouts (estimated layouts), options (Access, Planned form), scene, shownOf(feature) → the
     *   page's building of the same footprint and use, or null; existing, signal }
     * `feature` is the scene's copy of the plan's building.
     */
    async function countBuilding(feature, deps) {
        const props = (feature && feature.properties) || {};
        const use = deps.existing ? null : useOf(feature);
        if (props.floorPlans) return countModel(props.floorPlans, use);
        if (props.modelUrl) return { reason: 'uploaded-model' };
        if (!use) return { reason: 'no-use' };
        if (!useApi().housesPeople(use)) return { reason: 'not-housing' };
        const shown = deps.shownOf ? deps.shownOf(feature) : null;
        const asked = shown || feature;
        let layout;
        try { layout = await deps.layouts.planned(asked, { ...deps.options, ...(shown ? {} : { scene: deps.scene }), signal: deps.signal }); }
        catch (error) {
            if (error.name === 'AbortError') throw error;
            // Its streets or neighbours could not be loaded: the rule counts it rather than other flats.
            if (error.code === 'inputs-unavailable') return { reason: 'inputs-unavailable' };
            console.error(`[${new Date().toISOString()}] [plan-units] a building could not be laid out`, error);
            return { reason: 'layout-failed' };
        }
        return countLayout(layout, asked, use);
    }

    // The scene of a plan that is not applied: its buildings, each as a copy that names its design
    // (a stepped building's parts are found by it, as on the page), its parcels and its corridors'
    // centrelines. `key` names the scene by what it holds, so the same plan measured again reuses
    // its layouts. Returns { scene, copyOf: Map(original → copy) }.
    function sceneOf(entries, { parcels = [], corridorLines = [], hashText }) {
        const copyOf = new Map();
        const buildings = entries.map(({ feature, proposalId }) => {
            const props = feature.properties || {};
            const copy = { ...feature, properties: { ...props, proposalId: props.proposalId ?? proposalId ?? null } };
            copyOf.set(feature, copy);
            return copy;
        });
        const key = hashText(JSON.stringify([buildings.map(b => [b.properties.proposalId, b.properties.buildingIndex ?? null, b.geometry]),
            parcels.map(p => [p.properties?.parcelId ?? p.id ?? null, p.geometry]), corridorLines.map(line => line.geometry)]));
        return { scene: { key, buildings, parcels, corridorLines }, copyOf };
    }

    // The page's building of the same footprint and use as `feature`, if the page shows one.
    function shownBy(pageBuildings) {
        const byGeometry = new Map();
        for (const building of pageBuildings || []) {
            if (!building?.geometry) continue;
            const key = JSON.stringify(building.geometry);
            if (!byGeometry.has(key)) byGeometry.set(key, building);
        }
        return feature => {
            const shown = byGeometry.get(JSON.stringify(feature.geometry)) || null;
            return shown && useOf(shown) === useOf(feature) ? shown : null;
        };
    }

    /**
     * Every building of `records` (plan-yield records: designs, or existing buildings when `existing`).
     * deps: countBuilding's (without scene and shownOf), plus parcels, corridorLines, pageBuildings
     * and hashText. Returns { unitsOf(feature) → counted | null, laidOut, estimated, reasons: { code: count } }.
     */
    async function count(records, deps) {
        const plan = yieldApi();
        const entries = [];
        (records || []).forEach(record => {
            const bp = record && (record.buildingProposal || record.building_proposal);
            plan.buildingFeaturesOf(record).forEach(feature => entries.push({ feature, bp, proposalId: record.proposalId }));
        });
        const { scene, copyOf } = sceneOf(entries, deps);
        const shownOf = shownBy(deps.pageBuildings);
        const counted = new Map();
        const reasons = {};
        // The layouts are asked for together; the worker plans them one at a time.
        const results = await Promise.all(entries.map(async ({ feature, bp }) => {
            deps.signal?.throwIfAborted();
            if (plan.measureBuilding(feature, bp, {}).gfaM2 === null) return null;
            return { feature, result: await countBuilding(copyOf.get(feature), { ...deps, scene, shownOf }) };
        }));
        let laidOut = 0;
        for (const entry of results) {
            if (!entry) continue;
            if (entry.result.reason) reasons[entry.result.reason] = (reasons[entry.result.reason] || 0) + 1;
            else { counted.set(entry.feature, entry.result); laidOut += 1; }
        }
        const estimated = Object.values(reasons).reduce((sum, n) => sum + n, 0);
        return { unitsOf: feature => counted.get(feature) || null, laidOut, estimated, reasons };
    }

    // The browser: the planner and the page's estimated layouts load on first use (map-mode-loader.js);
    // layouts take X-ray's automatic Access and the Planned form shown. `parcels` are the plan's own
    // live pieces and corridor pieces; `corridors` its records (their centrelines count as roads).
    async function forSnapshot(records, { parcels = [], corridors = records, existing = false, signal } = {}) {
        signal?.throwIfAborted();
        await root.__ensureFloorPlanModules();
        signal?.throwIfAborted();
        const view = root.PlanningViews?.getState?.() || {};
        const started = Date.now();
        const result = await count(records, { layouts: root.EstimatedLayouts.page(root), existing, signal, parcels,
            options: { accessOverride: 'auto', representation: view.proposedForm, salt: view.proposedVariation },
            corridorLines: existing ? [] : root.EstimatedLayoutInputs.corridorLines(root, corridors || []),
            pageBuildings: root.proposedBuildings || [], hashText: root.__defaultFloorPlanContext.hashText });
        console.log(`[${new Date().toISOString()}] [plan-units] ${result.laidOut} buildings laid out, ${result.estimated} by the rule (${JSON.stringify(result.reasons)}) in ${Date.now() - started} ms`);
        return result;
    }
    return { useOf, countModel, countLayout, countBuilding, sceneOf, shownBy, count, forSnapshot };
});
