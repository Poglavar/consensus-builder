// A plan's effects: people and jobs per new building, clearing, and months that never move between reads.
import { describe, it, expect, vi } from 'vitest';
import { planEffects, stockUnder } from '../planning/plan-effects.js';
import { landUnder, privateBuildingValues, privateLandUnder, residualPerFloorM2 } from '../planning/plan-land-value.js';

// A square of `m` metres at an offset in metres from a point in Zagreb.
const square = (x, y, m) => {
    const lon = 16 + x / 77800, lat = 45.8 + y / 111200, w = m / 77800, h = m / 111200;
    return { type: 'Polygon', coordinates: [[[lon, lat], [lon + w, lat], [lon + w, lat + h], [lon, lat + h], [lon, lat]]] };
};
const building = (geometry, properties = {}) => ({ type: 'Feature', geometry, properties: { type: 'proposedBuildingSingle', height: 18, floors: 6, ...properties } });
const block = (buildings, extra = {}) => ({ schema: 'design/v1', city: 'zagreb', goal: 'buildings', site: null,
    geometry: { buildings }, buildingProposal: { typologyType: 'single', parameters: { typology: 'single' } }, ...extra });
const park = geometry => ({ schema: 'design/v1', city: 'zagreb', goal: 'park', site: null, geometry, structureProposal: { kind: 'park', geometry } });
const effects = (designs, { schedule, stock = [], landOf, purchase } = {}) => planEffects({
    plan: { cid: 'plan', content: { title: 'Test', designCids: designs.map(d => d.cid), ...(schedule ? { schedule } : {}) } }, designs, stock, landOf, purchase });

describe('plan effects', () => {
    it('gives each new building its people and jobs, and sums them', async () => {
        const result = await effects([{ cid: 'a', content: block([building(square(0, 0, 21)), building(square(40, 0, 21))]) }]);
        // 441 m² × 6 storeys: 1984 m² housing → 24 flats of 65 m² net → 58 people; 661 m² work → 17 jobs.
        expect(result.buildings.map(({ homes, people, jobs }) => [homes, people, jobs])).toEqual([[24, 58, 17], [24, 58, 17]]);
        expect(result.totals).toMatchObject({ buildings: 2, homes: 48, people: 116, jobs: 34, unmeasuredBuildings: 0 });
    });

    it('counts only what an extended building gains', async () => {
        const raised = building(square(0, 0, 20), { basedOnExisting: true, existingHeight: 9 });
        const [row] = (await effects([{ cid: 'a', content: block([raised]) }])).buildings;
        expect(row.floorAreaM2).toBeGreaterThan(1190);
        expect(row.floorAreaM2).toBeLessThan(1210);
        expect(row.homes).toBe(11);
    });

    it('leaves a building without a height unknown and says so', async () => {
        const result = await effects([{ cid: 'a', content: block([building(square(0, 0, 20), { height: undefined, floors: undefined })]) }]);
        expect(result.buildings[0]).toMatchObject({ floorAreaM2: null, homes: null, people: null, jobs: null });
        expect(result.totals.unmeasuredBuildings).toBe(1);
    });

    it('clears the buildings under a park, takes the share of a cut one and leaves the rest', async () => {
        const stock = [{ id: 1, geometry: square(10, 10, 10), residents: 8, jobs: 2 },
            { id: 2, geometry: square(90, 10, 20), residents: 10, jobs: 0 }, { id: 3, geometry: square(200, 0, 10), residents: 9, jobs: 9 }];
        const result = await effects([{ cid: 'p', content: park(square(0, 0, 100)) }], { stock });
        expect(result.cleared.map(({ key, whole, people, jobs }) => [key, whole, people, jobs])).toEqual([['1', true, 8, 2], ['2', false, 5, 0]]);
        expect(result.totals).toMatchObject({ clearedBuildings: 1, cutBuildings: 1, clearedPeople: 13, clearedJobs: 2 });
        expect((await effects([{ cid: 'p', content: park(square(0, 0, 100)) }], { stock: null })).cleared).toBeNull();
    });

    it('follows the plan\'s own windows and otherwise always draws the same months', async () => {
        const designs = [{ cid: 'a', content: block([building(square(0, 0, 20))]) }, { cid: 'b', content: block([building(square(40, 0, 20))]) }];
        const dated = await effects(designs, { schedule: { a: { start: '2027-03', end: '2028-02' }, b: { start: '2029-01', end: '2029-06' } } });
        expect(dated.timing).toBe('plan');
        expect(dated.buildings.map(({ startMonth, endMonth }) => [startMonth, endMonth])).toEqual([[0, 12], [22, 28]]);
        const drawn = await effects(designs);
        expect(drawn.timing).toBe('simulated');
        expect(drawn.buildings.every(row => row.startMonth >= 0 && row.endMonth > row.startMonth)).toBe(true);
        expect(await effects(designs)).toEqual(drawn);
    });

    it('stands each building on its plot, or on the design\'s site where no plots are laid out', async () => {
        const laid = block([building(square(5, 5, 20)), building(square(65, 5, 20))], { parcelLayout: { plots: [{ geometry: square(0, 0, 50) }, { geometry: square(60, 0, 50) }] } });
        const result = await effects([{ cid: 'a', content: laid }, { cid: 'b', content: block([building(square(200, 0, 20))], { site: square(190, 0, 60) }) }],
            { stock: [{ id: 1, geometry: square(70, 30, 10), residents: 4, jobs: 0 }, { id: 2, geometry: square(210, 5, 5), residents: 1, jobs: 0 }] });
        expect(result.buildings.map(row => row.plotKey)).toEqual(['a#0', 'a#1', 'b#site']);
        expect(result.plots.map(({ key, land }) => [key, land])).toEqual([['a#0', null], ['a#1', null], ['b#site', null]]);
        expect(result.cleared.find(row => row.key === '2').plotKeys).toEqual(['b#site']);
    });

    it('values a plot today and with the plan, never below today', async () => {
        const plots = [square(0, 0, 50), square(60, 0, 50), square(120, 0, 50)].map(geometry => ({ geometry }));
        const content = block([building(square(5, 5, 20)), building(square(65, 5, 20))], { parcelLayout: { plots } });
        const row = { city_share: 0.996, land_eur_m2: 160, flat_ratio: 1.1 };
        const landOf = async () => ({ rows: [row, { ...row, city_share: 0.4, flat_ratio: 0.7 }, { ...row, city_share: 0.004, land_eur_m2: null }],
            prices: { newFlatEurM2: 2843, buildCostEurM2: 1649 } });
        const [paying, losing, empty] = (await effects([{ cid: 'a', content }], { landOf })).plots.map(plot => plot.land);
        expect(paying).toMatchObject({ cityShare: 1, todayEur: 160 * 2497, chargeEur: 2397 * 48 });
        expect(paying.planEur / 2397).toBeCloseTo(357.9, 0);
        expect(losing).toMatchObject({ cityShare: 0.4, planEur: losing.todayEur });
        expect(empty).toEqual({ cityShare: 0, todayEur: null, planEur: null, chargeEur: 0 });
    });

    it('prices streets, parks and squares by area where the city\'s prices are known', async () => {
        const place = (cid, kind) => ({ cid, content: { ...park(square(0, 0, 100)), structureProposal: { kind, geometry: square(0, 0, 100) } } });
        const designs = [place('p', 'park'), place('s', 'square'), place('x', 'stadium')];
        const priced = await effects(designs, { landOf: async () => ({ rows: [], prices: {} }) });
        const [green, paved, unknown] = priced.publicLand;
        expect(green.costEur).toBe(Math.round(green.areaM2 * 30 * 1.15));
        expect(paved.costEur).toBe(Math.round(paved.areaM2 * 200 * 1.15));
        expect(unknown.costEur).toBeNull();
        expect(priced.assumptions.land.publicWorksEurM2.road).toBe(150);
        expect((await effects(designs)).publicLand.map(row => row.costEur)).toEqual([null, null, null]);
    });

    it('buys the private land and buildings under each street or park, parcel by parcel', async () => {
        const designs = [{ cid: 'p', content: park(square(0, 0, 100)) }, { cid: 'q', content: park(square(200, 0, 100)) }];
        // A house inside the first park, one it cuts in half, one on public land and one beside both.
        const stock = [[1, square(10, 10, 10)], [2, square(90, 40, 20)], [3, square(210, 10, 10)], [4, square(150, 0, 10)]]
            .map(([id, geometry]) => ({ id, geometry, residents: 1, jobs: 0 }));
        const purchase = { land: vi.fn(async () => [{ n: 1, parcel_id: 7, area_m2: 120.4, land_eur: 19264.2 }]),
            buildings: vi.fn(async () => [{ id: 1, parcel_id: 7, value_eur: 50000 }, { id: 2, parcel_id: 8, value_eur: 80000 }]) };
        const [first, second] = (await effects(designs, { stock, purchase })).publicLand.map(piece => piece.purchases);
        expect(purchase.buildings).toHaveBeenCalledWith([1, 2, 3]);
        expect(first[0]).toEqual({ parcelId: 7, areaM2: 120, landEur: 19264, buildingsEur: 50000 });
        expect(first[1]).toMatchObject({ parcelId: 8, areaM2: 0, landEur: 0 });
        expect(first[1].buildingsEur / 40000).toBeCloseTo(1, 1);
        expect(second).toEqual([]);
        expect((await effects(designs, { stock })).publicLand.map(piece => piece.purchases)).toEqual([null, null]);
        await effects([{ cid: 'a', content: block([building(square(0, 0, 20))]) }], { stock, purchase });
        expect(purchase.land).toHaveBeenCalledTimes(1);
    });

    it('buys only land on record as private and never returns an owner', async () => {
        const pool = { query: vi.fn(async () => ({ rows: [] })) };
        await privateLandUnder(pool, [{ geometry: square(0, 0, 10) }]);
        await privateBuildingValues(pool, [1]);
        for (const [sql] of pool.query.mock.calls) {
            expect(sql).toContain('JOIN public.parcel_owner_summary o');
            expect(sql).toContain('AND NOT o.is_public');
            expect(sql).not.toContain('owner1_name');
        }
    });

    it('leaves less for the land the higher the building, and the more for it the dearer the flats', () => {
        const at = (salePriceEurM2, floors) => residualPerFloorM2({ salePriceEurM2, buildCostEurM2: 1649, floors });
        expect(at(2843, 20)).toBeLessThan(at(2843, 6));
        expect(at(3500, 6)).toBeGreaterThan(at(2843, 6));
    });

    it('counts only land the city owns alone and never returns an owner', async () => {
        const pool = { query: vi.fn(async sql => ({ rows: sql.includes('prices') ? [{ newFlatEurM2: 1, buildCostEurM2: 1 }] : [{ city_share: 1 }] })) };
        await landUnder(pool, [{ geometry: square(0, 0, 10) }]);
        const sql = pool.query.mock.calls[0][0];
        expect(sql).toContain('o.owners_count = 1');
        expect(sql).toContain("NOT ILIKE '%JAVNO DOBRO%'");
        expect(sql.split('SELECT least(1,')[1].split('FROM plot')[0]).not.toContain('owner1_name');
    });

    it('reads existing residents only where the Croatian cadastre binds the plan', async () => {
        const pool = { query: vi.fn(async () => ({ rows: [{ id: 1 }] })) };
        const design = source => [{ cid: 'p', content: park(square(0, 0, 50)), binding: { parcelSource: { sourceId: source } } }];
        expect(await stockUnder(pool, design('uk-hmlr'))).toBeNull();
        expect(pool.query).not.toHaveBeenCalled();
        expect(await stockUnder(pool, design('hr-cadastre'))).toEqual([{ id: 1 }]);
    });
});
