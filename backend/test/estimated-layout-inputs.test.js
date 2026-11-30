// A building's estimated-layout request (frontend/js/estimated-layout-inputs.js), which X-ray in the 3D
// view and on the 2D map both build, so a building's flats and flat numbers are the same in each.
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const inputs = require('../../frontend/js/estimated-layout-inputs.js');
const buildingUse = require('../../frontend/js/building-use.js');

const square = (props = {}) => ({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] } });

function env(overrides = {}) {
    return {
        buildingUse, proposedBuildings: [], region: 'HR', accessOverride: 'auto', storeyFallbackM: 3.3,
        drawPlan: feature => ({ buildOut: feature, massing: null, massingStyle: 'primary' }),
        heightOf: () => 12, parcelsFor: () => ['parcel'], roadsFor: () => ['road'], neighboursOf: () => ['neighbour'],
        bayWidthOf: () => 3.2, ...overrides
    };
}

describe('estimated layout inputs', () => {
    it('asks the planner for a proposed building with its subject, height, parcels, roads, neighbours, bay width and Access', () => {
        const feature = square({ name: 'slab' });
        const request = inputs.planned(feature, env({ accessOverride: 'corridor' }));
        expect(request.subject).toBe(feature);
        expect(request.steppedKey).toBeNull();
        expect(request.context).toEqual({ owner: feature, parcels: ['parcel'], region: 'HR', roads: ['road'], heightM: 12, storeyFallbackM: 3.3,
            neighbours: ['neighbour'], rules: { facadeBayWidthM: 3.2 }, accessOverride: 'corridor' });
        // A stated housing use adds its layout rules to the bay width; without either there are no rules.
        expect(inputs.planned(square({ use: 'residential-shops' }), env()).context.rules)
            .toEqual({ facadeBayWidthM: 3.2, ...buildingUse.layoutRules('residential-shops') });
        expect(inputs.planned(feature, env({ bayWidthOf: () => null })).context.rules).toBeUndefined();
    });

    it('plans the build-out the Planned form draws, and keeps the plan for its envelope', () => {
        const envelope = square({ envelope: true }), built = square({ built: true });
        const request = inputs.planned(square(), env({ drawPlan: () => ({ buildOut: built, massing: envelope, massingStyle: 'envelope' }) }));
        expect(request.subject).toBe(built);
        expect(request.plan.massingStyle).toBe('envelope');
        expect(request.context.owner).not.toBe(built);
    });

    it('gives no request for a building with its own interior or model, another use, or no drawable subject', () => {
        expect(inputs.planned(square({ floorPlans: {} }), env())).toBeNull();
        expect(inputs.planned(square({ modelUrl: 'x.glb' }), env())).toBeNull();
        expect(inputs.planned(square({ use: 'industrial' }), env())).toBeNull();
        expect(inputs.planned({ properties: {} }, env())).toBeNull();
        expect(inputs.planned(square(), env({ drawPlan: () => { throw new Error('rule'); } }))).toBeNull();
        expect(inputs.planned(square(), env({ drawPlan: () => ({ buildOut: null, massing: null }) }))).toBeNull();
    });

    it('lays a stepped building out as a whole, each part at its own height', () => {
        const podium = square({ proposalId: 'p1', buildingId: 'tower', buildingIndex: 0 });
        const shaft = square({ proposalId: 'p1', buildingId: 'tower', buildingIndex: 1 });
        const hall = square({ proposalId: 'p1', buildingId: 'hall', buildingIndex: 2 });
        const heights = new Map([[podium, 9], [shaft, 60]]);
        const request = inputs.planned(shaft, env({ proposedBuildings: [podium, shaft, hall], heightOf: feature => heights.get(feature) ?? 12 }));
        expect(request.steppedKey).toBe('p1|tower');
        expect(request.parts).toEqual([podium, shaft]);
        expect(request.context.parts).toEqual([{ feature: podium, heightM: 9 }, { feature: shaft, heightM: 60 }]);
        expect(inputs.planned(hall, env({ proposedBuildings: [podium, shaft, hall] })).context.parts).toBeUndefined();
        // A part with an interior of its own is not laid out with the others.
        expect(inputs.steppedParts(shaft, [podium, { ...shaft, properties: { ...shaft.properties } }, square({ ...podium.properties, floorPlans: {} })])).toEqual([shaft]);
    });

    it('asks for an existing building with no parcels, at the height its source gives', () => {
        const feature = square({ id: 'b1' });
        const request = inputs.existing(feature, { heightM: 15, heightEstimated: 'satellite' }, env());
        expect(request).toMatchObject({ subject: feature, heightM: 15, heightEstimated: 'satellite' });
        expect(request.context).toEqual({ owner: feature, existing: true, parcels: [], region: 'HR', roads: ['road'],
            heightM: 15, storeyFallbackM: 3.3, neighbours: ['neighbour'], accessOverride: 'auto' });
    });

    it('lays an existing building out at its surveyed height, footprint height, or 3D block height; includes offices, skips public/industrial or no height', () => {
        const page = { buildingUse, buildingHeight: require('../../frontend/js/building-height.js') };
        const atlas = { height_source: 'estimated', height_estimate_source: 'global-building-atlas', z_min: 0, z_max: 18 };
        expect(inputs.existingShape(square({ floors: 4 }), atlas, page)).toMatchObject({ heightM: 12, heightEstimated: null });
        expect(inputs.existingShape(square({}), atlas, page)).toMatchObject({ heightM: 18, heightEstimated: 'satellite' });
        expect(inputs.existingShape(square({}), { z_min: 0, z_max: 9 }, page)).toMatchObject({ heightM: 9 });
        // An active height survey (e.g. EA 1 m LiDAR) supplies height even when OSM has only a seeded default.
        expect(inputs.existingShape(square({}), { height_source: 'estimated', z_min: 0, z_max: 9 }, { ...page, surveyedHeightOf: () => 22.5 }))
            .toMatchObject({ heightM: 22.5, heightEstimated: null });
        // Its own floor model is its flats, marked on the footprint or the block.
        expect(inputs.existingShape(square({ floors: 4 }), { ...atlas, floorPlansAvailable: { city: 'c', source: 's' } }, page)).toBeNull();
        expect(inputs.existingShape(square({ floors: 4, floorPlansAvailable: {} }), null, page)).toBeNull();
        // Existing office buildings use the central-core office layout; public and industrial stay skipped.
        expect(inputs.existingShape(square({ floors: 4, use: 'office' }), null, page)).toMatchObject({ heightM: 12, statedUse: 'office' });
        const officeReq = inputs.existing(square({ id: 'o1' }), { heightM: 24, heightEstimated: null, statedUse: 'office' }, env());
        expect(officeReq.context.owner.properties.use).toBe('office');
        expect(inputs.existingShape(square({}), { z_min: 0, z_max: 9, use: 'industrial' }, page)).toBeNull();
        expect(inputs.existingShape(square({}), { z_min: 0, z_max: 9, use: 'public' }, page)).toBeNull();
        // The seeded default guess, or a block with no extent, is no height.
        expect(inputs.existingShape(square({}), { height_source: 'estimated', z_min: 0, z_max: 9 }, page)).toBeNull();
        expect(inputs.existingShape(square({}), {}, page)).toBeNull();
        expect(inputs.existingShape(square({}), null, page)).toBeNull();
    });

    it('reports short skip reasons for buildings without X-ray in both Built and Proposed scopes', () => {
        const page = { buildingUse, buildingHeight: require('../../frontend/js/building-height.js') };
        expect(inputs.existingSkipReason(square({ floors: 4, use: 'public' }), null, page)).toBe('public');
        expect(inputs.existingSkipReason(square({ use: 'public' }), null, page)).toBe('public');
        expect(inputs.existingSkipReason(square({ floors: 4, use: 'office' }), null, page)).toBeNull();
        expect(inputs.existingSkipReason(square({ use: 'office' }), { height_source: 'estimated', z_min: 0, z_max: 12 }, page)).toBe('no-height');
        expect(inputs.existingSkipReason(square({ use: 'office' }), { height_source: 'estimated', z_min: 0, z_max: 12 }, { ...page, surveyedHeightOf: () => 28 })).toBeNull();
        expect(inputs.existingSkipReason(square({ floors: 4, use: 'industrial' }), null, page)).toBe('industrial');
        expect(inputs.existingSkipReason(square({}), { height_source: 'estimated', z_min: 0, z_max: 9 }, page)).toBe('no-height');
        expect(inputs.existingSkipReason(square({ floors: 4 }), null, page)).toBeNull();
        expect(inputs.existingSkipReason(square({ floors: 4, floorPlansAvailable: {} }), null, page)).toBeNull();

        expect(inputs.plannedSkipReason(square({ modelUrl: 'x.glb' }), env())).toBe('custom-model');
        expect(inputs.plannedSkipReason(square({ use: 'public' }), env())).toBe('public');
        expect(inputs.plannedSkipReason(square({ use: 'industrial' }), env())).toBe('industrial');
        expect(inputs.plannedSkipReason(square({ use: 'office' }), env())).toBeNull();
        expect(inputs.plannedSkipReason(square({ floorPlans: {} }), env())).toBeNull();

        expect(inputs.skipReasonLabel('public')).toBe('Public building');
        expect(inputs.skipReasonLabel('office')).toBe('Office building');
        expect(inputs.skipReasonLabel('no-height')).toBe('No height data');
        expect(inputs.skipReasonLabel('too-small')).toBe('Too small for layout');
        expect(inputs.skipReasonLabel('too-far')).toBe('Move closer for X-ray');
        expect(inputs.skipReasonLabel('unknown')).toBe('');
    });

    it('keeps an existing building in the Built scope by whether a proposed building covers it', () => {
        const turf = require('@turf/turf');
        const old = turf.polygon([[[16, 45], [16.0002, 45], [16.0002, 45.0002], [16, 45.0002], [16, 45]]]);
        const over = turf.polygon([[[16.0001, 45], [16.0003, 45], [16.0003, 45.0002], [16.0001, 45.0002], [16.0001, 45]]]);
        const away = turf.polygon([[[16.01, 45], [16.0102, 45], [16.0102, 45.0002], [16.01, 45]]]);
        expect(['all', 'surviving', 'removed'].map(scope => inputs.existingInScope(old, scope, [over], turf))).toEqual([true, false, true]);
        expect(['all', 'surviving', 'removed'].map(scope => inputs.existingInScope(old, scope, [away], turf))).toEqual([true, true, false]);
        // An intersection that throws is heard, and counts as no overlap.
        const heard = vi.fn();
        const broken = { ...turf, intersect: () => { throw new Error('clip'); } };
        expect(inputs.existingInScope(old, 'surviving', [over], broken, heard)).toBe(true);
        expect(heard).toHaveBeenCalledOnce();
    });

    it('takes streets, then applied corridors, then road parcels as roads', () => {
        const street = { id: 'street' }, line = { id: 'corridor' };
        const road = { properties: { isRoad: true }, geometry: {} }, track = { properties: { isTrack: true }, geometry: {} };
        const cadastral = { properties: { parcelId: 42 }, geometry: {} }, plot = { properties: { parcelId: 7 }, geometry: {} };
        expect(inputs.roads({ streets: [street], corridorLines: [line], parcels: [plot, road, cadastral, track], isRoadParcel: id => id === '42' }))
            .toEqual([street, line, road, cadastral, track]);
        // Streets still loading: the others count, and the entrance faces the longest facade without any.
        expect(inputs.roads({ streets: null, corridorLines: [], parcels: [plot] })).toEqual([]);
    });

    it('reads the applied corridors as one line per segment', () => {
        const proposals = [{ proposalId: 'c1', title: 'Avenue', applied: true, def: { profile: true, segments: [[{ lat: 1, lng: 2 }, { lat: 1, lng: 3 }], [{ lat: 5, lng: 5 }]] } },
            { proposalId: 'c2', applied: true, def: { profile: false, segments: [[{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }]] } },
            { proposalId: 'c3', applied: false, def: { profile: true, segments: [[{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }]] } }];
        const win = { proposalStorage: { getAllProposals: () => proposals }, isAppliedCorridorProposal: proposal => proposal.applied,
            corridorProposalDefinition: proposal => proposal.def, corridorProfileOf: def => def.profile, corridorCenterlineOf: def => def.segments };
        expect(inputs.appliedCorridorLines(win)).toEqual([{ type: 'Feature', geometry: { type: 'LineString', coordinates: [[2, 1], [3, 1]] },
            properties: { proposalId: 'c1', title: 'Avenue', source: 'corridor' } }]);
        expect(inputs.appliedCorridorLines({})).toEqual([]);
    });

    it('reads the page the same way in every view: height, bay width, region, parcels, neighbours and roads', () => {
        const feature = square({ name: 'slab' });
        const queryBounds = vi.fn(() => [{ properties: { isRoad: true }, geometry: {} }]);
        const buildingDesign = vi.fn(() => ({ bayWidth: 3.1 }));
        const neighbourPool = vi.fn(() => ['near']);
        const win = {
            turf: { bbox: () => [10, 20, 11, 21] }, BuildingUse: buildingUse, proposedBuildings: [feature], buildingFeaturePool: ['pool'], STOREY_HEIGHT_M: 3,
            estimateBuildingHeightMeters: () => 18, LiveParcelFabric: { queryBounds },
            UrbanRuleVariation: { plannedDrawPlan: vi.fn(f => ({ buildOut: f, massing: null })) },
            CityConfigManager: { getCurrentCityId: () => 'alatau', getCurrentCityConfig: () => ({ locale: 'kk' }) },
            __defaultFloorPlanContext: { regionOf: config => (config.locale === 'kk' ? 'KZ' : null), neighbourPool },
            __threeBuildingFacades: { buildingKey: (f, city) => `${city}:${f.properties.name}`, buildingDesign }
        };
        const request = inputs.planned(feature, inputs.pageEnv(win, { streetsFor: () => ['street'], accessOverride: 'point', representation: 'buildout', salt: 's1' }));
        expect(win.UrbanRuleVariation.plannedDrawPlan).toHaveBeenCalledWith(feature, 'buildout', { turf: win.turf }, 's1');
        expect(buildingDesign).toHaveBeenCalledWith('alatau:slab', 18, 3);
        expect(neighbourPool).toHaveBeenCalledWith(feature, [feature], ['pool'], win.turf);
        expect(queryBounds.mock.calls[0][0]).toEqual([10, 20, 11, 21]);
        // Road parcels come from about 50 m around the building.
        expect(queryBounds.mock.calls[1][0].map(value => Math.round(value * 1e4) / 1e4)).toEqual([9.9994, 19.9994, 11.0006, 21.0006]);
        expect(request.context).toMatchObject({ heightM: 18, region: 'KZ', storeyFallbackM: 3, accessOverride: 'point', neighbours: ['near'],
            rules: { facadeBayWidthM: 3.1 }, roads: ['street', { properties: { isRoad: true }, geometry: {} }] });
        expect(inputs.pageEnv({ ...win, STOREY_HEIGHT_M: undefined }, {}).storeyFallbackM).toBe(3.3);
    });

    it('reads a street cell from the API', async () => {
        const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ features: ['street'] }) }));
        const read = inputs.streetReader({ getBackendBase: () => 'http://api', fetch }, { streetCellBbox: () => [1, 2, 3, 4] });
        await expect(read('cell', 'signal')).resolves.toEqual(['street']);
        expect(fetch).toHaveBeenCalledWith('http://api/streets/near?bbox=1%2C2%2C3%2C4', { signal: 'signal' });
        const failing = inputs.streetReader({ fetch: async () => ({ ok: false, status: 503 }) }, { streetCellBbox: () => [0, 0, 1, 1] });
        await expect(failing('cell')).rejects.toThrow('HTTP 503');
    });
});
