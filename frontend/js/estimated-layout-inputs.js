// The inputs of a building's estimated layout (the shared planner, vendor/interior-viewer), gathered
// one way for everything that lays a building out: X-ray in the 3D model view and on the 2D map, Plan
// stats and the effects advisor plan a building from the same subject, parts, height, rules, roads,
// neighbours and parcels, so its flats, and with them the flat numbers an X-ray address names, are the
// same everywhere. The request builders are pure (each caller passes its state in as `env`); pageEnv()
// reads that state from the page, or from a plan that is not applied (its `scene`).
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.EstimatedLayoutInputs = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    // The parts of the feature's building: the proposed buildings of its design sharing its buildingId
    // (a stepped building), else the feature alone.
    function steppedParts(feature, proposedBuildings) {
        const props = feature?.properties || {};
        if (!props.buildingId || props.proposalId === undefined || props.proposalId === null) return [feature];
        const parts = (Array.isArray(proposedBuildings) ? proposedBuildings : []).filter(other => other?.geometry && other.properties
            && String(other.properties.proposalId) === String(props.proposalId) && other.properties.buildingId === props.buildingId
            && !other.properties.modelUrl && !other.properties.floorPlans);
        return parts.length > 1 && parts.includes(feature) ? parts : [feature];
    }

    /**
     * What a proposed building is laid out as, or null when it gets no estimated layout: it has an
     * interior or a model of its own, a stated use without one, or no drawable subject. Cheap: no
     * neighbours, parcels or roads (planned() adds them).
     * @param env { buildingUse, proposedBuildings, drawPlan(feature) → { buildOut, massing, massingStyle },
     *   heightOf(feature), bayWidthOf(feature, heightM) }
     * @returns { subject, parts, steppedKey, plan, heightM, rules }
     */
    function shape(feature, env) {
        if (!feature?.geometry || feature.properties?.modelUrl || feature.properties?.floorPlans) return null;
        // Housing and offices have suggested layouts: a building stated for another use gets none, and
        // a stated housing use sets its ground floor (building-use.js).
        const parts = steppedParts(feature, env.proposedBuildings);
        const uses = parts.map(part => env.buildingUse.statedUse(part.properties));
        if (uses.some(stated => stated && !env.buildingUse.hasSuggestedLayout(stated))) return null;
        // A stepped building is its first part's, whichever part was asked about.
        const lead = parts[0];
        let plan;
        try { plan = env.drawPlan(lead); } catch (_) { return null; }
        const subject = plan.buildOut || plan.massing;
        if (!subject?.geometry) return null;
        const heightM = env.heightOf(subject);
        const use = uses[0];
        // The facade design's bay width sets the room rhythm, so interior windows and the painted
        // exterior fall into the same bays when both are shown.
        const bayWidth = env.bayWidthOf(lead, heightM);
        const rules = bayWidth || use ? { ...(bayWidth ? { facadeBayWidthM: bayWidth } : {}), ...(use ? env.buildingUse.layoutRules(use) || {} : {}) } : undefined;
        return {
            subject, parts, plan, heightM, rules,
            // A stepped building is laid out once, as a whole, at its first part.
            steppedKey: parts.length > 1 ? `${feature.properties.proposalId}|${feature.properties.buildingId}` : null,
            partHeights: parts.length > 1 ? parts.map(part => env.heightOf(part)) : null
        };
    }

    /**
     * A proposed building's layout request: its shape() with the planner's context (what surrounds it
     * included), or null when it gets no estimated layout.
     * @param env shape()'s, and { parcelsFor(subject), roadsFor(subject), neighboursOf(feature), region,
     *   accessOverride, storeyFallbackM }
     * @returns { subject, parts, steppedKey, plan, heightM, context } — `context` is planBuilding's, less turf and generator.
     */
    function planned(feature, env, known = shape(feature, env)) {
        if (!known) return null;
        const { subject, parts, heightM, rules, partHeights } = known;
        return {
            ...known,
            context: {
                // A stepped building is its first part's, whichever part was asked about.
                owner: parts[0], parcels: env.parcelsFor(subject), region: env.region, roads: env.roadsFor(subject), heightM,
                storeyFallbackM: env.storeyFallbackM, neighbours: env.neighboursOf(feature), rules, accessOverride: env.accessOverride,
                ...(parts.length > 1 ? { parts: parts.map((part, index) => ({ feature: part, heightM: partHeights[index] })) } : {}),
                ...(env.emitRooms ? { emitRooms: true } : {})
            }
        };
    }

    /**
     * What an existing building is laid out as, or null when it gets no estimated layout: it has a floor
     * model of its own (its footprint or 3D block marks `floorPlansAvailable`), its source states a use
     * without a suggested layout (public, industrial), or no height layouts may use (building-height.js
     * flatsHeight, including an active LiDAR height survey).
     * @param feature its footprint (the page's footprint pool); `record` its 3D block ('near' cell item) or null
     * @param env { buildingUse, buildingHeight, surveyedHeightOf?(feature, record) }
     * @returns { subject, heightM, heightEstimated, statedUse? } — heightEstimated 'satellite' for the atlas's estimate
     */
    function existingShape(feature, record, env) {
        const props = feature?.properties || {};
        if (!feature?.geometry || props.floorPlansAvailable || record?.floorPlansAvailable) return null;
        const statedUse = env.buildingUse.normalize(props.use ?? record?.use);
        if (statedUse && !env.buildingUse.hasSuggestedLayout(statedUse)) return null;
        const surveyedHeightM = typeof env.surveyedHeightOf === 'function' ? env.surveyedHeightOf(feature, record) : null;
        const height = env.buildingHeight.flatsHeight(props, record, record ? env.buildingHeight.recordHeightM(record) : null, surveyedHeightM);
        return height ? { subject: feature, heightM: height.heightM, heightEstimated: height.estimated, ...(statedUse ? { statedUse } : {}) } : null;
    }

    // Why an existing building is not shown in Built X-ray, or null when it has a floor model or is
    // eligible for an estimated layout: stated non-layout use first, else missing height data.
    function existingSkipReason(feature, record, env) {
        const props = feature?.properties || {};
        if (!feature?.geometry || props.floorPlansAvailable || record?.floorPlansAvailable) return null;
        const statedUse = env.buildingUse.normalize(props.use ?? record?.use);
        if (statedUse && !env.buildingUse.hasSuggestedLayout(statedUse)) return statedUse;
        const surveyedHeightM = typeof env.surveyedHeightOf === 'function' ? env.surveyedHeightOf(feature, record) : null;
        const height = env.buildingHeight.flatsHeight(props, record, record ? env.buildingHeight.recordHeightM(record) : null, surveyedHeightM);
        return height ? null : 'no-height';
    }

    // Why a proposed building is not shown in Proposed X-ray, or null when it has floor plans or is
    // eligible for an estimated layout.
    function plannedSkipReason(feature, env) {
        if (!feature?.geometry || feature.properties?.floorPlans) return null;
        if (feature.properties?.modelUrl) return 'custom-model';
        const parts = steppedParts(feature, env.proposedBuildings);
        const unsupported = parts.map(part => env.buildingUse.statedUse(part.properties))
            .find(stated => stated && !env.buildingUse.hasSuggestedLayout(stated));
        return unsupported || null;
    }

    const SKIP_REASON_COPY = Object.freeze({
        public: ['threeMode.controls.xraySkip.public', 'Public building'],
        industrial: ['threeMode.controls.xraySkip.industrial', 'Industrial building'],
        office: ['threeMode.controls.xraySkip.office', 'Office building'],
        'no-height': ['threeMode.controls.xraySkip.noHeight', 'No height data'],
        'custom-model': ['threeMode.controls.xraySkip.customModel', '3D model'],
        'too-small': ['threeMode.controls.xraySkip.tooSmall', 'Too small for layout'],
        'too-far': ['threeMode.controls.xraySkip.tooFar', 'Move closer for X-ray'],
        unavailable: ['threeMode.controls.xraySkip.unavailable', 'Street data unavailable']
    });

    function skipReasonLabel(reason, translate) {
        const entry = SKIP_REASON_COPY[reason];
        if (!entry) return '';
        const t = typeof translate === 'function' ? translate : (_key, fallback) => fallback;
        return t(entry[0], entry[1]);
    }

    // Whether an existing building belongs to the Built scope's buildings (PlanningViews existingScope):
    // 'all', 'surviving' (no proposed building covers more than 1 m² of it) or 'removed' (one does).
    // `onClipError(error, a, b)` hears a failed intersection, which counts as no overlap.
    function existingInScope(feature, scope, proposed, turf, onClipError = () => {}) {
        if (scope === 'all') return true;
        let replaced = false;
        try {
            const bbox = turf.bbox(feature);
            replaced = (proposed || []).some(building => {
                if (!building?.geometry) return false;
                const other = turf.bbox(building);
                if (other[2] < bbox[0] || other[0] > bbox[2] || other[3] < bbox[1] || other[1] > bbox[3]) return false;
                let overlap = null;
                try { overlap = turf.intersect(feature, building); } catch (error) {
                    onClipError(error, feature, building);
                    return false;
                }
                return !!overlap && turf.area(overlap) > 1;
            });
        } catch (_) { replaced = false; }
        return !((scope === 'surviving' && replaced) || (scope === 'removed' && !replaced));
    }

    // An existing building's layout request: its existingShape() with no parcels. When a stated use
    // came from the 3D block record rather than the footprint, carry it on owner.properties so the
    // planner chooses the matching scheme (e.g. central-core open plan for offices).
    function existing(feature, { heightM, heightEstimated, statedUse = null }, env) {
        const owner = statedUse && !feature?.properties?.use
            ? { ...feature, properties: { ...(feature?.properties || {}), use: statedUse } }
            : feature;
        return { subject: feature, heightM, heightEstimated, ...(statedUse ? { statedUse } : {}), context: {
            owner, existing: true, parcels: [], region: env.region, roads: env.roadsFor(feature), heightM,
            storeyFallbackM: env.storeyFallbackM, neighbours: env.neighboursOf(feature), accessOverride: env.accessOverride,
            ...(env.emitRooms ? { emitRooms: true } : {})
        } };
    }

    // Everything that counts as a road for choosing an entrance side: the street centrelines of the
    // building's cell, the applied corridors' centrelines and the fabric's road parcels. Each is
    // optional; with none the entrance faces the longest facade.
    function roads({ streets = null, corridorLines = [], parcels = [], isRoadParcel = () => false }) {
        const out = Array.isArray(streets) ? [...streets] : [];
        out.push(...corridorLines);
        for (const parcel of parcels) {
            const props = parcel?.properties || {};
            const id = props.parcelId ?? props.parcel_id ?? props.id;
            const road = props.isCorridor === true || props.isRoad === true || props.isTrack === true || (id != null && isRoadParcel(String(id)));
            if (road && parcel.geometry) out.push(parcel);
        }
        return out;
    }

    // The applied corridors' centrelines as LineStrings, each segment its own (corridor-profile.js).
    function appliedCorridorLines(win) {
        const storage = win.proposalStorage;
        if (!storage || typeof win.isAppliedCorridorProposal !== 'function') return [];
        return corridorLines(win, storage.getAllProposals().filter(win.isAppliedCorridorProposal));
    }
    // The centrelines of the corridors among `proposals` (a plan's records, or the applied ones).
    function corridorLines(win, proposals) {
        if (typeof win.corridorProposalDefinition !== 'function') return [];
        const lines = [];
        for (const proposal of proposals || []) {
            const definition = win.corridorProposalDefinition(proposal);
            if (!definition) continue;
            if (!win.corridorProfileOf?.(definition)) continue;
            for (const points of win.corridorCenterlineOf?.(definition) || []) {
                const coordinates = (points || []).map(point => [Number(point.lng), Number(point.lat)]).filter(p => p.every(Number.isFinite));
                if (coordinates.length >= 2) lines.push({ type: 'Feature', geometry: { type: 'LineString', coordinates },
                    properties: { proposalId: proposal.proposalId ?? proposal.id ?? null, title: proposal.title || proposal.name || null, source: 'corridor' } });
            }
        }
        return lines;
    }

    // A street cell's centrelines from the API, for the planner's street loader (createStreetLoader).
    function streetReader(win, context) {
        return async (key, signal) => {
            const base = typeof win.getBackendBase === 'function' ? win.getBackendBase() : '';
            const bbox = context.streetCellBbox(key);
            const response = await win.fetch(`${base}/streets/near?bbox=${encodeURIComponent(bbox.join(','))}`, { signal });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json();
            return Array.isArray(data?.features) ? data.features : [];
        };
    }

    // The parcels of `parcels` whose box meets `bbox`.
    function parcelsIn(parcels, bbox, turf) {
        return (parcels || []).filter(parcel => {
            if (!parcel?.geometry) return false;
            const [w, s, e, n] = turf.bbox(parcel);
            return w <= bbox[2] && e >= bbox[0] && s <= bbox[3] && n >= bbox[1];
        });
    }

    /**
     * The env of planned()/existing() from the page. `streetsFor(subject)` gives the street loader's
     * features for the subject's cell (null while loading or when the view does not look streets up);
     * `representation` and `salt` are the Planned form and variation (PlanningViews state).
     * `scene` ({ buildings, parcels, corridorLines }) stands for the page's designs, parcels and
     * corridors when the building belongs to a plan that is not applied (Plan stats); the existing
     * buildings around are the page's either way. `emitRooms` asks the planner for each flat's rooms.
     */
    function pageEnv(win, { streetsFor = () => null, accessOverride = 'auto', representation, salt, scene = null, emitRooms = false }) {
        const turf = win.turf, context = win.__defaultFloorPlanContext, facades = win.__threeBuildingFacades;
        const city = win.CityConfigManager?.getCurrentCityId?.() || '';
        const storeyFallbackM = win.STOREY_HEIGHT_M || 3.3;
        let region = null;
        try { region = context?.regionOf?.(win.CityConfigManager?.getCurrentCityConfig?.()) || null; } catch (_) { region = null; }
        const pad = 0.0006; // about 50 m of road parcels around the subject
        const designs = scene ? scene.buildings : (win.proposedBuildings || []);
        const parcelsAt = bbox => scene ? parcelsIn(scene.parcels, bbox, turf) : (win.LiveParcelFabric?.queryBounds?.(bbox, { includeCorridors: true }) || []);
        return {
            buildingUse: win.BuildingUse, buildingHeight: win.BuildingHeight, proposedBuildings: designs, region, accessOverride, storeyFallbackM, emitRooms,
            surveyedHeightOf: (feature, record) => {
                const client = win.HeightSurveyClient;
                if (!client?.peekHeight) return null;
                const props = feature?.properties || {};
                const source = record?.source ?? props.source;
                const id = record?.object_id ?? props.object_id ?? props.id ?? feature?.id;
                if (!source || id == null) return null;
                return client.peekHeight(`${source}:${id}`);
            },
            drawPlan: feature => win.UrbanRuleVariation.plannedDrawPlan(feature, representation, { turf }, salt),
            heightOf: feature => win.estimateBuildingHeightMeters(feature),
            parcelsFor: subject => {
                try { return parcelsAt(turf.bbox(subject)); } catch (_) { return []; }
            },
            neighboursOf: feature => context.neighbourPool(feature, designs, win.buildingFeaturePool, turf),
            bayWidthOf: (feature, heightM) => {
                try { return facades.buildingDesign(facades.buildingKey(feature, city), heightM, storeyFallbackM).bayWidth; } catch (_) { return null; }
            },
            roadsFor: subject => {
                let parcels = [];
                try {
                    const bbox = turf.bbox(subject);
                    parcels = parcelsAt([bbox[0] - pad, bbox[1] - pad, bbox[2] + pad, bbox[3] + pad]);
                } catch (_) { parcels = []; }
                let lines = [];
                try { lines = scene ? scene.corridorLines || [] : appliedCorridorLines(win); } catch (_) { lines = []; }
                return roads({ streets: streetsFor(subject), corridorLines: lines, parcels,
                    isRoadParcel: id => typeof win.isRoadParcel === 'function' && win.isRoadParcel(id) });
            }
        };
    }

    return { steppedParts, shape, planned, existingShape, existingSkipReason, plannedSkipReason, skipReasonLabel, existingInScope, existing, roads, appliedCorridorLines, corridorLines, parcelsIn, streetReader, pageEnv };
});
