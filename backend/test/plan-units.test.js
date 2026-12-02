// Apartments counted from estimated layouts (plan-units.js) and how plan-yield.js takes them: a
// laid-out building brings its own apartments and shops, every other building keeps the per-m² rule.
// The layouts come from the page's estimated layouts (estimated-layouts.js), the source X-ray shows:
// a building the page shows is counted from X-ray's own layout, any other from the same inputs over
// its plan's scene.
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import * as turf from '@turf/turf';

const require = createRequire(import.meta.url);
const units = require('../../frontend/js/proposals/plan-units.js');
const planYield = require('../../frontend/js/proposals/plan-yield.js');
const layouts = require('../../frontend/js/estimated-layouts.js');
const inputs = require('../../frontend/js/estimated-layout-inputs.js');
const buildingUse = require('../../frontend/js/building-use.js');
const buildingHeight = require('../../frontend/js/building-height.js');
const { context, generator } = require('../../frontend/vendor/interior-viewer/interior-planner.js');
require('../../frontend/js/building-floor-plans.js');

const M_PER_DEG = Math.PI * 6378137 / 180, LAT = 45.8, LNG = 16.0, MX = M_PER_DEG * Math.cos(LAT * Math.PI / 180);
const lngLat = ([x, y]) => [LNG + x / MX, LAT + y / M_PER_DEG];
const rectangle = (cx, cy, w, h, properties = {}) => turf.polygon([[[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2], [cx - w / 2, cy - h / 2]].map(lngLat)], properties);
const design = (id, features) => ({ proposalId: id, applied: true, geometry: { buildings: features }, buildingProposal: {} });

// The page's estimated layouts over a page with `page` designs applied, the real planner planning in
// place of the worker; `plan` hears every request.
function service({ page = [], streets = async () => [], ensureFootprints = async () => undefined } = {}) {
    const win = { turf, __defaultFloorPlanContext: context, BuildingUse: buildingUse, BuildingHeight: buildingHeight, proposedBuildings: page,
        buildingFeaturePool: [], UrbanRuleVariation: { plannedDrawPlan: feature => ({ buildOut: feature, massing: null }) },
        estimateBuildingHeightMeters: feature => feature.properties.height };
    const plan = vi.fn(async (subject, request) => context.planBuilding(subject, { ...request, turf, generator }));
    const instance = layouts.create({ inputs, context, turf, readStreets: streets, ensureFootprints, readBlocks: async () => ({ items: [], failed: 0 }), plan,
        env: (options, streetsFor) => inputs.pageEnv(win, { ...options, streetsFor }) });
    return { layouts: instance, plan };
}
const deps = (extra = {}) => ({ ...service(), options: { accessOverride: 'auto' }, hashText: context.hashText, ...extra });
// One building of a plan of its own: its count, or the reason the rule counts it.
async function countOne(feature, extra = {}) {
    const result = await units.count([design('d', [feature])], deps(extra));
    return result.unitsOf(feature) || { reason: Object.keys(result.reasons)[0] };
}

describe('counting a building', () => {
    it('lays a residential block out and counts the apartments on every floor', async () => {
        const counted = await countOne(rectangle(0, 0, 24, 12, { height: 15, use: 'residential' }));
        expect(counted.reason).toBeUndefined();
        // Five storeys of the same plate: the count is a multiple of five.
        expect(counted.apartments).toBeGreaterThan(0);
        expect(counted.apartments % 5).toBe(0);
    });
    it('counts the access the building states: a deep slab with point cores yields its own count, not the corridor\'s', async () => {
        const slab = properties => rectangle(0, 0, 60, 18.7, { height: 15, use: 'residential', ...properties });
        const count = async properties => (await countOne(slab(properties))).apartments;
        const corridor = await count({}), point = await count({ access: 'point' });
        expect(await count({ access: 'corridor' })).toBe(corridor);
        expect(point).not.toBe(corridor);
        expect(corridor).toBeGreaterThan(point);
    });
    it('counts a building’s own floor plans, and leaves an uploaded model without them to the rule', async () => {
        const apartment = { kind: 'apartment' };
        const floorPlans = { storeys: [{ units: [apartment, apartment, { kind: 'shop', areaM2: 80 }] }, { units: [apartment, apartment, apartment, { kind: 'office', areaM2: 120 }] }] };
        expect(await units.countBuilding({ type: 'Feature', properties: { floorPlans }, geometry: null }, deps())).toEqual({ apartments: 5, shopNetM2: 80, workNetM2: 120 });
        expect(await countOne(rectangle(0, 0, 24, 12, { height: 30, modelUrl: 'tower.glb' }))).toEqual({ reason: 'uploaded-model' });
    });
    it('says why a footprint gets no layout', async () => {
        const kiosk = await countOne(rectangle(0, 0, 3, 3, { height: 6, use: 'residential' }));
        expect(kiosk.apartments).toBeUndefined();
        expect(typeof kiosk.reason).toBe('string');
    });
    it('counts a multi-storey English single-family house as one dwelling', async () => {
        const win = { turf, __defaultFloorPlanContext: context, BuildingUse: buildingUse, BuildingHeight: buildingHeight, proposedBuildings: [],
            buildingFeaturePool: [], UrbanRuleVariation: { plannedDrawPlan: feature => ({ buildOut: feature, massing: null }) },
            CityConfigManager: { getCurrentCityConfig: () => ({ currency: { locale: 'en-GB' } }) },
            estimateBuildingHeightMeters: feature => feature.properties.height };
        const plan = vi.fn(async (subject, request) => context.planBuilding(subject, { ...request, turf, generator }));
        const gbLayouts = layouts.create({ inputs, context, turf, readStreets: async () => [], ensureFootprints: async () => undefined,
            readBlocks: async () => ({ items: [], failed: 0 }), plan, env: (options, streetsFor) => inputs.pageEnv(win, { ...options, streetsFor }) });
        const semi = rectangle(0, 0, 7, 11, { height: 6.2, use: 'residential' });
        const counted = await countOne(semi, { layouts: gbLayouts });
        expect(counted).toEqual({ apartments: 1, shopNetM2: 0, workNetM2: 0 });
    });
    it('leaves a building to the rule when the streets or neighbours its layout needs cannot be loaded', async () => {
        const block = rectangle(0, 0, 24, 12, { height: 15, use: 'residential' });
        const down = service({ streets: async () => { throw new Error('HTTP 503'); } });
        expect(await countOne(block, { layouts: down.layouts })).toEqual({ reason: 'inputs-unavailable' });
        expect(down.plan).not.toHaveBeenCalled();
    });
});

describe('the layout X-ray shows', () => {
    const block = (x, properties = {}) => rectangle(x, 0, 24, 12, { height: 15, use: 'residential', ...properties });
    it('counts a building the page shows from the very layout X-ray shows, and lays out no other', async () => {
        const shown = block(0, { proposalId: 'local-7', buildingIndex: 0 });
        const page = service({ page: [shown] });
        const fromXray = await page.layouts.planned(shown, { accessOverride: 'auto' });
        expect(page.plan).toHaveBeenCalledOnce();
        // The plan's copy of the same design: the same footprint and use, under the design's CID.
        const mine = block(0);
        const result = await units.count([design('bafy-design', [mine])], deps({ layouts: page.layouts, pageBuildings: [shown] }));
        expect(page.plan).toHaveBeenCalledOnce();
        expect(result.unitsOf(mine)).toEqual(units.countLayout(fromXray, shown, 'residential'));
    });
    it('lays a plan that is not applied out over its own designs and parcels, not the page\'s', async () => {
        const page = service({ page: [block(30, { proposalId: 'elsewhere' })] });
        const a = block(0), b = block(24);
        const parcel = rectangle(0, 0, 30, 20, { parcelId: 'p-1' }), far = rectangle(400, 0, 10, 10, { parcelId: 'p-far' });
        await units.count([design('bafy-plan', [a, b])], deps({ layouts: page.layouts, parcels: [parcel, far] }));
        expect(page.plan).toHaveBeenCalledTimes(2);
        const [, request] = page.plan.mock.calls.find(([subject]) => subject.geometry === a.geometry);
        // Its neighbour is the plan's other building, its parcels the plan's own near it.
        expect(request.neighbours.map(feature => feature.geometry)).toEqual([b.geometry]);
        expect(request.parcels.map(feature => feature.properties.parcelId)).toEqual(['p-1']);
    });
    it('counts a stepped building once, at its first part, as X-ray lays it out', async () => {
        const podium = rectangle(0, -13, 27, 12, { buildingId: 'tower', buildingIndex: 0, height: 7, use: 'residential' });
        const shaft = rectangle(0, 0, 27, 14, { buildingId: 'tower', buildingIndex: 1, height: 21, use: 'residential' });
        const { layouts: instance, plan } = service();
        const result = await units.count([design('bafy-stepped', [podium, shaft])], deps({ layouts: instance }));
        expect(plan).toHaveBeenCalledOnce();
        expect(result.unitsOf(podium).apartments).toBeGreaterThan(0);
        expect(result.unitsOf(shaft)).toEqual({ apartments: 0, shopNetM2: 0, workNetM2: 0 });
    });
});

describe('the use decides what is laid out', () => {
    const block = properties => rectangle(0, 0, 24, 12, { height: 15, ...properties });
    it('lays out housing uses and a housing rule’s building, and leaves other or no stated uses to the rule', async () => {
        expect((await countOne(block({ use: 'office' }))).reason).toBe('not-housing');
        expect((await countOne(block({ use: 'industrial' }))).reason).toBe('not-housing');
        expect((await countOne(block({}))).reason).toBe('no-use');
        expect((await countOne(block({ urbanRule: { typology: 'row' } }))).apartments).toBeGreaterThan(0);
        // A rule's own use decides too: an office Block is not laid out as housing.
        expect((await countOne(block({ urbanRule: { typology: 'block', use: 'office' } }))).reason).toBe('not-housing');
        // The Detached rule's typology is 'parcelBased'.
        expect(units.useOf(block({ urbanRule: { typology: 'parcelBased' } }))).toBe('residential');
        expect((await countOne(block({ use: 'residential' }), { existing: true })).reason).toBe('no-use');
    });
    it('puts shops on the ground floor for a use that has them, and counts mixed use’s first floor as offices', async () => {
        const homes = await countOne(block({ use: 'residential' }));
        const shops = await countOne(block({ use: 'residential-shops' }));
        const mixed = await countOne(block({ use: 'mixed' }));
        expect(homes.shopNetM2).toBe(0);
        expect(shops.shopNetM2).toBeGreaterThan(0);
        // Five storeys of the same plate: shops take the ground floor's apartments, offices the first's.
        const perFloor = homes.apartments / 5;
        expect(shops.apartments).toBe(perFloor * 4);
        expect(mixed.apartments).toBe(perFloor * 3);
        expect(mixed.workNetM2).toBeGreaterThan(0);
    });
    it('splits a building left to the rule by its stated use’s storeys', () => {
        const office = planYield.planYield([design('o', [block({ use: 'office' })])], { m2PerJob: 30 }).total;
        expect(office.apartments).toBe(0);
        expect(office.jobs).toBe(Math.floor(office.grossFloorAreaM2 * 0.8 / 30));
        const unstated = planYield.planYield([design('u', [block({})])], {}).total;
        const housing = planYield.planYield([design('h', [block({ use: 'residential' })])], {}).total;
        expect(housing.apartments).toBeGreaterThan(unstated.apartments);
        expect(housing.jobs).toBe(0);
    });
});

describe('a plan’s apartments', () => {
    it('takes each laid-out building’s count and applies the rule only to the floor area left', async () => {
        const block = rectangle(0, 0, 24, 12, { height: 15, use: 'residential' });
        const kiosk = rectangle(40, 0, 3, 3, { height: 6 });
        const records = [design('d', [block, kiosk])];
        const result = await units.count(records, deps());
        expect(result.laidOut).toBe(1);
        expect(result.estimated).toBe(1);
        const laid = result.unitsOf(block).apartments;
        const counted = planYield.planYield(records, { unitsOf: result.unitsOf }).total;
        const ruleOnly = planYield.planYield([design('k', [kiosk])], {}).total;
        expect(counted.laidOutBuildings).toBe(1);
        expect(counted.apartments).toBe(laid + ruleOnly.apartments);
        // Re-derived at another apartment size, only the rule's share moves.
        const bigger = planYield.rederive(planYield.planYield(records, { unitsOf: result.unitsOf }), { avgApartmentM2: 1000 }).total;
        expect(bigger.apartments).toBe(laid);
    });
    it('counts a laid-out building’s shops as work, and nothing of it as rule housing', () => {
        const block = rectangle(0, 0, 24, 12, { height: 15, use: 'residential' });
        const total = planYield.planYield([design('d', [block])], { unitsOf: () => ({ apartments: 20, shopNetM2: 300 }), m2PerJob: 30 }).total;
        expect(total).toMatchObject({ apartments: 20, housingNetM2: 0, jobs: 10 });
    });
});
