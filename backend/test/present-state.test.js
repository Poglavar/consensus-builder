// Public and private land of a plan, and the present state of its land as a plan of its own
// (frontend/js/proposals/present-state.js): OpenStreetMap parks and squares, road parcels and
// existing buildings, measured with real turf and plan-yield's areas.
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import * as turf from '@turf/turf';
const require = createRequire(import.meta.url);
const State = require('../../frontend/js/proposals/present-state.js');
const planYield = require('../../frontend/js/proposals/plan-yield.js');

const ops = { areaOf: feature => planYield.geometryAreaM2(feature), intersect: (a, b) => turf.intersect(a, b), difference: (a, b) => turf.difference(a, b) };
// A square of `size` degrees at (x, y), as a parcel or piece feature.
const box = (x, y, size, properties = {}) => ({ type: 'Feature', properties,
    geometry: { type: 'Polygon', coordinates: [[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]] } });
const node = (lon, lat) => ({ lon, lat });

describe('OpenStreetMap parks and squares', () => {
    it('asks for parks, squares and pedestrian areas in the box', () => {
        const query = State.publicSpaceQuery([15.9, 45.8, 15.91, 45.81]);
        expect(query).toContain('way["leisure"="park"](45.8,15.9,45.81,15.91)');
        expect(query).toContain('way["place"="square"]');
        expect(query).toContain('way["highway"="pedestrian"]["area"="yes"]');
        expect(query).toContain('out geom;');
    });

    it('reads closed ways and multipolygon relations with their holes, and skips what does not close', () => {
        const ring = [node(0, 0), node(1, 0), node(1, 1), node(0, 1), node(0, 0)];
        const hole = [node(0.2, 0.2), node(0.4, 0.2), node(0.4, 0.4), node(0.2, 0.2)];
        const { features, skipped } = State.publicSpacesFromOverpass([
            { type: 'way', id: 1, tags: { leisure: 'park' }, geometry: ring },
            { type: 'relation', id: 2, tags: { place: 'square', type: 'multipolygon' }, members: [
                { type: 'way', ref: 10, role: 'outer', geometry: ring.slice(0, 3) },
                { type: 'way', ref: 11, role: 'outer', geometry: ring.slice(2) },
                { type: 'way', ref: 12, role: 'inner', geometry: hole }] },
            { type: 'relation', id: 3, tags: { leisure: 'park', type: 'multipolygon' }, members: [
                { type: 'way', ref: 13, role: 'outer', geometry: ring.slice(0, 3) }] },
            { type: 'way', id: 4, tags: { highway: 'residential' }, geometry: ring }
        ]);
        expect(features.map(f => [f.id, f.properties.kind, f.geometry.type])).toEqual([['w1', 'park', 'Polygon'], ['r2', 'square', 'Polygon']]);
        expect(features[1].geometry.coordinates).toHaveLength(2);
        expect(skipped).toBe(1);
    });
});

describe('public and private land', () => {
    const parcelA = box(15.9, 45.8, 0.001, { parcelId: 'A' });
    const parcelB = box(15.901, 45.8, 0.001, { parcelId: 'B' });
    const road = box(15.902, 45.8, 0.001, { parcelId: 'R' });
    const area = feature => ops.areaOf(feature);

    it('splits untouched land as it is today: road parcels and park cover are public', () => {
        const park = box(15.9, 45.8, 0.0005);
        const split = State.splitLand({ cadastral: [parcelA, parcelB, road], isRoad: id => id === 'R', spaces: [park], ops });
        expect(split.publicLandM2).toBeCloseTo(area(road) + area(park), 0);
        expect(split.privateLandM2).toBeCloseTo(area(parcelA) - area(park) + area(parcelB), 0);
        // The park on untouched land is open space kept; a road parcel is not open space.
        expect(split.keptOpenSpaceM2).toBeCloseTo(area(park), 0);
    });

    it('counts a design’s corridor and park pieces as public and its plots as private', () => {
        const park = box(15.901, 45.8, 0.0005, { parcelId: 'B#p-1', cadastreParcelIds: ['B'], producedByProposalId: 'park', structureType: 'park' });
        const plot = box(15.9015, 45.8, 0.0005, { parcelId: 'B#p-2', cadastreParcelIds: ['B'], producedByProposalId: 'layout' });
        const corridor = box(15.9, 45.8, 0.001, { parcelId: 'A#c-1', cadastreParcelIds: ['A'], producedByProposalId: 'road' });
        // The untouched road parcel's own identity entry is not a design piece.
        const identity = { ...road, properties: { parcelId: 'R', cadastreParcelIds: ['R'] } };
        const split = State.splitLand({ pieces: [park, plot, identity], corridors: [corridor], cadastral: [parcelA, parcelB, road],
            isRoad: id => id === 'R', spaces: [box(15.9, 45.8, 0.01)], ops });
        expect(split.publicLandM2).toBeCloseTo(area(corridor) + area(park) + area(road), 0);
        expect(split.privateLandM2).toBeCloseTo(area(plot), 0);
        // Every parcel is touched by a design or a road: no mapped park is kept as it is.
        expect(split.keptOpenSpaceM2).toBe(0);
    });

    it('never counts more park cover than the parcel has', () => {
        const spaces = [box(15.9, 45.8, 0.01), box(15.9, 45.8, 0.01)];
        expect(State.coveredM2(parcelA, spaces, ops)).toBeCloseTo(area(parcelA), 3);
    });
});

// A plan is measured over its land: a park in a corner of a large parcel splits the park's ground,
// not the parcel's, and the untouched rest of the parcel counts nowhere.
describe('a plan\'s land on a large parcel', () => {
    const parcel = box(15.9, 45.8, 0.02, { parcelId: 'BIG' });
    const land = box(15.901, 45.801, 0.001);
    const parkPiece = box(15.901, 45.801, 0.001, { parcelId: 'BIG#park-1', cadastreParcelIds: ['BIG'], producedByProposalId: 'park', structureType: 'park' });
    // What the park leaves of the parcel: the parcel less the park.
    const rest = { ...turf.difference(parcel, land), properties: { parcelId: 'BIG#park-2', cadastreParcelIds: ['BIG'], producedByProposalId: 'park' } };

    it('clips parcels and pieces to the land, keeping their properties and dropping what lies outside', () => {
        const [clipped] = State.clipToLand([parcel], land, ops);
        expect(clipped.properties).toEqual({ parcelId: 'BIG' });
        expect(Math.round(ops.areaOf(clipped))).toBe(Math.round(ops.areaOf(land)));
        expect(State.clipToLand([box(16.5, 46.5, 0.001)], land, ops)).toEqual([]);
    });

    it('splits only the land: the park is public and the rest of the parcel is not counted as private', () => {
        const split = State.splitLand({ pieces: State.clipToLand([parkPiece, rest], land, ops), cadastral: State.clipToLand([parcel], land, ops), ops });
        expect(Math.round(split.publicLandM2)).toBe(Math.round(ops.areaOf(land)));
        expect(Math.round(split.privateLandM2)).toBe(0);
        // Measured over the whole parcel, the rest of it would have counted as the plan's private land.
        const whole = State.splitLand({ pieces: [parkPiece, rest], cadastral: [parcel], ops });
        expect(whole.privateLandM2).toBeGreaterThan(ops.areaOf(land) * 100);
    });
});

describe('existing buildings as freeform buildings', () => {
    it('clips each building to the parcels it stands on and measures it as plan-yield measures a design', () => {
        const parcels = new Map([['A', box(15.9, 45.8, 0.001, { parcelId: 'A' })], ['B', box(15.901, 45.8, 0.001, { parcelId: 'B' })]]);
        // One building straddling A and B and beyond, 4 floors; one with no height at all.
        const wide = { id: 'w7', geometry: box(15.9005, 45.8, 0.002, {}).geometry, height_m: null, floors: 4 };
        const unknown = { id: 'w8', geometry: box(15.9001, 45.8001, 0.0002, {}).geometry, height_m: null, floors: null };
        const surveyed = State.builtRecords({ regions: new Map([['A', [{ id: 's1', geometry: box(15.9001, 45.8001, 0.0002).geometry, height_m: 18.39, floors: null }]]]), parcelsById: parcels, ops });
        expect(surveyed[0].buildingProposal.buildings[0].properties).toMatchObject({ height: 18.39 });
        expect(surveyed[0].buildingProposal.buildings[0].properties).not.toHaveProperty('floors');
        expect(surveyed[0].buildingProposal.buildings[0].properties).not.toHaveProperty('heightUnanswered');
        // A building a source of heights did not answer for keeps that said (building-fact-sources.js height_unanswered).
        const silent = State.builtRecords({ regions: new Map([['A', [{ id: 's2', geometry: box(15.9001, 45.8001, 0.0002).geometry, height_m: null, floors: null, height_unanswered: ['Test LiDAR, 1 m'] }]]]), parcelsById: parcels, ops });
        expect(silent[0].buildingProposal.buildings[0].properties).toMatchObject({ heightUnanswered: ['Test LiDAR, 1 m'] });
        expect(silent[0].buildingProposal.buildings[0].properties).not.toHaveProperty('height');
        // A use the source states (a city model's function code) is the building's use in Plan stats.
        const office = State.builtRecords({ regions: new Map([['A', [{ id: 'o1', geometry: box(15.9001, 45.8001, 0.0002).geometry, height_m: 12, floors: 4, use: 'office' }]]]), parcelsById: parcels, ops });
        expect(office[0].buildingProposal.buildings[0].properties).toMatchObject({ use: 'office', floors: 4 });
        const officeYield = planYield.planYield(office, { floorHeightM: 3 });
        expect(officeYield.total.housingFloorAreaM2).toBe(0);
        expect(officeYield.total.workFloorAreaM2).toBeCloseTo(officeYield.total.grossFloorAreaM2, 6);
        // A garage, as its source calls it, with no height at all: an outbuilding, which holds no floor area.
        const garage = State.builtRecords({ regions: new Map([['A', [{ id: 'g1', geometry: box(15.9001, 45.8001, 0.0002).geometry, height_m: null, floors: null, outbuilding: true }]]]), parcelsById: parcels, ops });
        expect(garage[0].buildingProposal.buildings[0].properties).toMatchObject({ outbuilding: true });
        expect(planYield.planYield(garage, { floorHeightM: 3 }).total).toMatchObject({ buildings: 1, unmeasuredBuildings: 0, grossFloorAreaM2: 0 });
        const records = State.builtRecords({ regions: new Map([['A', [wide, unknown]], ['B', [wide]]]), parcelsById: parcels, ops, floorHeightM: 3 });
        expect(records.map(r => r.proposalId)).toEqual(['built:w7', 'built:w8']);
        expect(records[0].buildingProposal.buildings[0].geometry.type).toBe('MultiPolygon');
        const result = planYield.planYield(records, { floorHeightM: 3 });
        const inside = [...parcels.values()].reduce((sum, parcel) => sum + ops.areaOf(turf.intersect(box(15.9005, 45.8, 0.002), parcel)), 0);
        expect(result.total.buildings).toBe(2);
        expect(result.total.unmeasuredBuildings).toBe(1);
        expect(result.total.grossFloorAreaM2).toBeCloseTo(inside * 4, 0);
    });

    it('leaves out a neighbour that only grazes the parcels, so a sliver is not counted as a whole building', () => {
        const parcels = new Map([['A', box(15.9, 45.8, 0.001, { parcelId: 'A' })]]);
        // Starts 0.0000005° (about 4 cm) inside A's east edge: a sliver of under 1 m² of a 22 m building.
        const neighbour = { id: 'n1', geometry: box(15.9009995, 45.8004, 0.0002).geometry, height_m: 18, floors: null };
        const own = { id: 'o1', geometry: box(15.9001, 45.8001, 0.0002).geometry, height_m: 9, floors: null };
        const sliver = ops.areaOf(turf.intersect(turf.feature(neighbour.geometry), parcels.get('A')));
        expect(sliver).toBeGreaterThan(0);
        expect(sliver).toBeLessThan(2);
        const records = State.builtRecords({ regions: new Map([['A', [neighbour, own]]]), parcelsById: parcels, ops });
        expect(records.map(r => r.proposalId)).toEqual(['built:o1']);
    });
});

describe('existing buildings a plan leaves standing', () => {
    const record = (id, feature) => ({ proposalId: `built:${id}`, applied: true,
        buildingProposal: { buildings: [{ ...feature, properties: { type: 'proposedBuilding', height: 9, floorHeightM: 3 } }] } });
    // A 0.0002° square building: about 15 × 22 m.
    const whole = record('a', box(15.9, 45.8, 0.0002));
    const halved = record('b', box(15.901, 45.8, 0.0002));
    const grazed = record('c', box(15.902, 45.8, 0.0002));

    it('removes what a design clears, keeps the rest of a cut building, and ignores a graze', () => {
        const regions = [
            box(15.8999, 45.7999, 0.0004),                      // covers building a
            box(15.9011, 45.7999, 0.0004),                      // covers half of building b
            box(15.90219999, 45.7999, 0.0004)                   // touches building c by a hair
        ];
        const left = State.remainingBuildings({ built: [whole, halved, grazed], regions, ops });
        expect(left.map(r => r.proposalId)).toEqual(['built:b', 'built:c']);
        const halfArea = ops.areaOf(left[0].buildingProposal.buildings[0]);
        expect(halfArea / ops.areaOf(halved.buildingProposal.buildings[0])).toBeCloseTo(0.5, 1);
        expect(left[1]).toBe(grazed);
    });

    it('lists what it clears beside what remains: a gone building whole, a cut one with its rest', () => {
        const regions = [box(15.8999, 45.7999, 0.0004), box(15.9011, 45.7999, 0.0004), box(15.90219999, 45.7999, 0.0004)];
        const { remaining, cleared } = State.clearanceSplit({ built: [whole, halved, grazed], regions, ops });
        expect(remaining).toEqual(State.remainingBuildings({ built: [whole, halved, grazed], regions, ops }));
        expect(cleared.map(entry => entry.before)).toEqual([whole, halved]);
        expect(cleared[0].after).toBeNull();
        expect(cleared[1].after).toEqual(remaining[0]);
        // The floor area cleared: all of a, half of b, none of c (plan-yield measures each the same way).
        const gfa = records => planYield.planYield(records, { floorHeightM: 3 }).total.grossFloorAreaM2;
        const clearedM2 = cleared.reduce((sum, { before, after }) => sum + gfa([before]) - (after ? gfa([after]) : 0), 0);
        expect(clearedM2 / gfa([whole])).toBeCloseTo(1.5, 1);
    });

    it('tells one footprint kept, cut or gone by the same thresholds', () => {
        const regions = [box(15.8999, 45.7999, 0.0004), box(15.9011, 45.7999, 0.0004), box(15.90219999, 45.7999, 0.0004)];
        const footprint = record => record.buildingProposal.buildings[0];
        expect(State.clearance(footprint(whole), regions, ops)).toEqual({ outcome: 'gone', feature: null });
        const cut = State.clearance(footprint(halved), regions, ops);
        expect(cut.outcome).toBe('cut');
        expect(ops.areaOf(cut.feature) / ops.areaOf(footprint(halved))).toBeCloseTo(0.5, 1);
        expect(State.clearance(footprint(grazed), regions, ops)).toEqual({ outcome: 'kept', feature: footprint(grazed) });
        expect(State.clearance(footprint(whole), [], ops).outcome).toBe('kept');
    });

    it('adds remaining and new floor area before deriving apartments once', () => {
        const designs = planYield.planYield([whole], {});
        const remaining = planYield.planYield([halved], {});
        const total = planYield.combinedTotal([designs.total, remaining.total], designs.assumptions);
        expect(total.buildings).toBe(2);
        expect(total.grossFloorAreaM2).toBeCloseTo(designs.total.grossFloorAreaM2 + remaining.total.grossFloorAreaM2, 6);
        expect(total.apartments).toBe(planYield.planYield([whole, halved], {}).total.apartments);
    });
});

describe('where parks and squares are read', () => {
    const park = { type: 'way', id: 1, tags: { leisure: 'park' }, geometry: [node(0, 0), node(1, 0), node(1, 1), node(0, 0)] };
    const windowWith = fetch => ({ fetch, getBackendBase: () => 'https://api.example' });
    const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

    it('asks our server first and public Overpass not at all when it answers', async () => {
        const fetch = vi.fn(async () => json(200, { features: [{ id: 'w1' }] }));
        const spaces = await State.browser(windowWith(fetch)).publicSpaces([15.9, 45.8, 15.91, 45.81]);
        expect(spaces).toEqual([{ id: 'w1' }]);
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(fetch.mock.calls[0][0]).toBe('https://api.example/osm-public-spaces?bbox=15.9%2C45.8%2C15.91%2C45.81&crs=EPSG%3A4326');
    });

    it('falls back to public Overpass when our server cannot answer', async () => {
        const fetch = vi.fn(async url => (url.startsWith('https://api.example') ? json(503, { error: 'busy' }) : json(200, { elements: [park] })));
        const spaces = await State.browser(windowWith(fetch)).publicSpaces([15.9, 45.8, 15.91, 45.811]);
        expect(spaces.map(f => f.id)).toEqual(['w1']);
        expect(fetch.mock.calls[1][0]).toMatch(/^https:\/\/overpass-api\.de\/api\/interpreter\?data=/);
    });
});

describe('existing buildings a design extends', () => {
    const record = (id, feature) => ({ proposalId: `built:${id}`, applied: true,
        buildingProposal: { buildings: [{ ...feature, properties: { type: 'proposedBuilding', height: 9, floorHeightM: 3 } }] } });
    const house = record('house', box(15.9, 45.8, 0.0002));
    const neighbour = record('neighbour', box(15.9002, 45.8, 0.0002));
    const footprint = item => item.buildingProposal.buildings[0];
    const extending = box(15.9, 45.8, 0.0002, { extending: true });

    it('is neither one that remains beside the designs nor one they clear', () => {
        const { remaining, cleared, extended } = State.clearanceSplit({ built: [house, neighbour], regions: [extending], ops });
        expect(remaining).toEqual([neighbour]);
        expect(cleared).toEqual([]);
        expect(extended).toEqual([{ before: house }]);
        expect(State.clearance(footprint(house), [extending], ops)).toEqual({ outcome: 'extended', feature: null });
    });

    it('needs at least half the building under the redrawn footprint, and yields to a design that takes it', () => {
        const third = box(15.90014, 45.8, 0.0002, { extending: true });
        expect(State.clearance(footprint(house), [third], ops).outcome).toBe('kept');
        expect(State.clearance(footprint(house), [extending, box(15.8999, 45.7999, 0.0004)], ops).outcome).toBe('gone');
        const halfTaken = State.clearance(footprint(house), [extending, box(15.9001, 45.7999, 0.0004)], ops);
        expect(halfTaken.outcome).toBe('cut');
        // The same ground without the mark clears it.
        expect(State.clearance(footprint(house), [box(15.9, 45.8, 0.0002)], ops).outcome).toBe('gone');
    });
});
