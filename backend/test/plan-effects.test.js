// A plan's effects: people and jobs per new building, clearing, and months that never move between reads.
import { describe, it, expect, vi } from 'vitest';
import { planEffects, stockUnder } from '../planning/plan-effects.js';
import osmForm from '../../frontend/js/corridor-osm-form.js';

// A square of `m` metres at an offset in metres from a point in Zagreb.
const square = (x, y, m) => {
    const lon = 16 + x / 77800, lat = 45.8 + y / 111200, w = m / 77800, h = m / 111200;
    return { type: 'Polygon', coordinates: [[[lon, lat], [lon + w, lat], [lon + w, lat + h], [lon, lat + h], [lon, lat]]] };
};
const building = (geometry, properties = {}) => ({ type: 'Feature', geometry, properties: { type: 'proposedBuildingSingle', height: 18, floors: 6, ...properties } });
const block = (buildings, extra = {}) => ({ schema: 'design/v1', city: 'zagreb', goal: 'buildings', site: null,
    geometry: { buildings }, buildingProposal: { typologyType: 'single', parameters: { typology: 'single' } }, ...extra });
const park = geometry => ({ schema: 'design/v1', city: 'zagreb', goal: 'park', site: null, geometry, structureProposal: { kind: 'park', geometry } });
const effects = (designs, { schedule, stock = [] } = {}) => planEffects({
    plan: { cid: 'plan', content: { title: 'Test', designCids: designs.map(d => d.cid), ...(schedule ? { schedule } : {}) } }, designs, stock });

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
        expect(result.cleared.map(({ share }) => Math.round(share * 100))).toEqual([100, 50]);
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
        expect(result.plots.map(({ key }) => key)).toEqual(['a#0', 'a#1', 'b#site']);
        expect(result.cleared.find(row => row.key === '2').plotKeys).toEqual(['b#site']);
    });

    it('leaves the building a published road passes under, and clears the one in its way', async () => {
        const at = (x, y) => ({ lng: 16 + x / 77800, lat: 45.8 + y / 111200 });
        const polygon = { type: 'Polygon', coordinates: [[[0, 0], [200, 0], [200, 10], [0, 10], [0, 0]].map(([x, y]) => [at(x, y).lng, at(x, y).lat])] };
        const definition = osmForm.toRecord({ polygon, points: [at(0, 5), at(200, 5)],
            profile: { strips: [{ type: 'driving', width: 5, direction: 'backward' }, { type: 'driving', width: 5, direction: 'forward' }] },
            tunnels: [{ id: 't', kind: 'building', from: at(40, 5), to: at(80, 5) }] });
        const road = { schema: 'design/v1', city: 'zagreb', goal: 'road-track', site: polygon, geometry: null, roadProposal: { definition } };
        const stock = [{ id: 1, geometry: square(55, 1, 8), residents: 3, jobs: 0 }, { id: 2, geometry: square(120, 1, 8), residents: 5, jobs: 0 }];
        expect((await effects([{ cid: 'r', content: road }], { stock })).cleared.map(({ key }) => key)).toEqual(['2']);
    });

    it('says nothing about money: prices are the consumer\'s own', async () => {
        const result = await effects([{ cid: 'a', content: block([building(square(0, 0, 20))]) }, { cid: 'p', content: park(square(60, 0, 50)) }]);
        expect(JSON.stringify(result)).not.toMatch(/eur|price|cost|value/i);
    });

    it('reads existing residents only where the Croatian cadastre binds the plan', async () => {
        const pool = { query: vi.fn(async () => ({ rows: [{ id: 1 }] })) };
        const design = source => [{ cid: 'p', content: park(square(0, 0, 50)), binding: { parcelSource: { sourceId: source } } }];
        expect(await stockUnder(pool, design('uk-hmlr'))).toBeNull();
        expect(pool.query).not.toHaveBeenCalled();
        expect(await stockUnder(pool, design('hr-cadastre'))).toEqual([{ id: 1 }]);
    });
});
