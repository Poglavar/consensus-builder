// Tests for restatements/upu-borovje/borovje-designs.mjs and the scripts built on it: the UPU Borovje
// plan at each version (1 as drawn, 2 replaying data/cadastral-snap.json, 3 replaying data/streets-fit.json),
// the invariants of the committed corrections, the official plan's and the urban-blocks alternative's
// designs, and the publish and correction scripts' command lines (dry runs and usage only).
import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as turf from '@turf/turf';
import {
    AUTHOR, BLOCKS_AUTHOR, BLOCKS_DATE, CURRENT_VERSION, LAYOUT_KEYS, PLAN_DATE, PLAN_KEYS, STREET_KEYS,
    borovjeState, officialPlan, urbanBlocksPlan
} from '../../restatements/upu-borovje/borovje-designs.mjs';
import { planAgreement, planObjects } from '../scripts/lib/restatement-publish.mjs';
import geometryTolerances from '../../frontend/js/geometry-tolerances.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DIR = path.join(ROOT, 'restatements', 'upu-borovje');
const data = name => JSON.parse(fs.readFileSync(path.join(DIR, 'data', name), 'utf8'));
const snap = data('cadastral-snap.json');
const fit = data('streets-fit.json');
const { footprints } = data('street-footprints.json');
const feature = geometry => turf.feature(geometry);
const { withoutHairlines } = geometryTolerances;
const area = geometry => turf.area(feature(geometry));
const plotsOf = state => state.layouts.flatMap(layout => layout.plots);
const BUILDING_KEYS = Array.from({ length: 11 }, (_, index) => `m1-${index + 1}`);
const PARK_KEYS = ['r2-1', 'z1-1', 'z1-2', 'z1-3', 'z1-4', 'z1-5'];
const STRIP_KEYS = ['ul-1-1', 'ul-1-2', 'ul-1-3', 'ul-1-4', 'ul-1-5', 'ul-2-1'];
const drawnAxis = data('collector-axis.geojson');
const blocks = data('urban-blocks.json');

const states = {};
const stateAt = async version => (states[version] ||= await borovjeState(version));

describe('borovjeState', () => {
    it('has versions 1 to 3 and no other', async () => {
        expect(CURRENT_VERSION).toBe(3);
        for (const version of [0, 4, 1.5, '2']) {
            await expect(borovjeState(version)).rejects.toThrow(`UPU Borovje has versions 1 to 3, not ${version}`);
        }
    });

    it('version 1 is the plan as drawn: three connected blocks of 17 plots, two streets, eleven buildings, six parks', async () => {
        const state = await stateAt(1);
        expect(state.version).toBe(1);
        expect(state.layouts.map(layout => [layout.key, layout.plots.length])).toEqual([['parcelacija-1', 12], ['parcelacija-2', 4], ['parcelacija-3', 1]]);
        expect(state.roads.map(road => road.key)).toEqual([STREET_KEYS.main, STREET_KEYS.west]);
        // M1-12 (PP-5) is the housing row the plan keeps: nothing is built there.
        expect(state.buildings.map(building => building.key)).toEqual(BUILDING_KEYS);
        expect(state.parks.map(park => park.key)).toEqual(PARK_KEYS);
        const plots = new Map(plotsOf(state).map(plot => [plot.key, plot]));
        state.parks.forEach(park => expect(park.geometry).toEqual(plots.get(park.key).geometry));
        state.buildings.forEach(building => {
            const outside = turf.difference(feature(building.geometry), feature(plots.get(building.key).geometry));
            expect(outside ? turf.area(outside) : 0, building.key).toBeLessThan(0.01);
        });
        // The trace overhangs two plots slightly; their edges were clipped, the rest fit as drawn.
        expect(state.buildings.filter(building => building.trimmedM2 > 1).map(building => building.key).sort()).toEqual(['m1-11', 'm1-9']);
    });

    it('version 2 replays the cadastral correction member by member and changes nothing else', async () => {
        const [v1, v2] = [await stateAt(1), await stateAt(2)];
        expect(v2.version).toBe(2);
        for (const layout of v2.layouts) {
            const change = snap.members[layout.key];
            expect(layout.pool).toEqual(change.pool);
            layout.plots.forEach(plot => expect(plot.geometry, `${layout.key}#${plot.key}`).toEqual(change.plots[plot.key].geometry));
        }
        const main = v2.roads.find(road => road.key === STREET_KEYS.main).definition;
        expect(main.polygon).toEqual(snap.members.ulice.polygon);
        expect(main.segments).toEqual(snap.members.ulice.segments);
        expect(main.points).toEqual(main.segments);
        expect(main.points).not.toBe(main.segments);
        expect(main.segmentIds).toEqual(snap.members.ulice.segmentIds);
        expect(main.segmentProfiles).toEqual(snap.members.ulice.segmentProfiles);
        const west = v2.roads.find(road => road.key === STREET_KEYS.west).definition;
        const westBefore = v1.roads.find(road => road.key === STREET_KEYS.west).definition;
        expect(west.polygon).toEqual(snap.members['ulice-zapad'].polygon);
        expect(west.segments).toEqual(westBefore.segments);
        expect(v2.parks.find(park => park.key === 'z1-1').geometry).toEqual(snap.members['z1-1'].geometry);
        // The buildings are not part of the correction.
        expect(v2.buildings.map(building => building.geometry)).toEqual(v1.buildings.map(building => building.geometry));
    });

    it('version 2 lays plots and street land edge to edge over the whole corrected extent', async () => {
        const state = await stateAt(2);
        const pieces = [...plotsOf(state).map(plot => plot.geometry), ...state.roads.map(road => road.definition.polygon)];
        pieces.forEach(piece => expect(piece.type).toBe('Polygon'));
        const sum = pieces.reduce((total, piece) => total + area(piece), 0);
        expect(Math.abs(sum - area(snap.extent.geometry))).toBeLessThan(1);
        for (const layout of state.layouts) {
            const plots = layout.plots.reduce((total, plot) => total + area(plot.geometry), 0);
            expect(Math.abs(area(layout.pool) - plots), layout.key).toBeLessThan(0.5);
        }
    });

    it('version 2 keeps the collector one line, every crossing attached to it at a vertex, and narrows it only by its verges', async () => {
        const street = (await stateAt(2)).roads.find(road => road.key === STREET_KEYS.main).definition;
        const collector = street.segmentIds.map((id, index) => (id.startsWith('upu-sabirna-ulica') ? index : -1)).filter(index => index >= 0);
        for (let k = 1; k < collector.length; k += 1) {
            const previous = street.segments[collector[k - 1]];
            expect(street.segments[collector[k]][0]).toEqual(previous[previous.length - 1]);
        }
        const vertices = new Set(collector.flatMap(index => street.segments[index]).map(point => `${point.lat},${point.lng}`));
        const attached = street.segments.filter((_, index) => !collector.includes(index))
            .flatMap(segment => [segment[0], segment[segment.length - 1]])
            .filter(point => vertices.has(`${point.lat},${point.lng}`));
        // pjesacka-sjever meets the east crossing, not the collector; the other three crossings end on it.
        expect(attached).toHaveLength(3);
        const narrow = street.segmentProfiles['upu-sabirna-ulica-suzenje'];
        const full = street.segmentProfiles['upu-sabirna-ulica'];
        expect(narrow.strips).toEqual(full.strips.filter(strip => strip.type !== 'verge'));
        expect(snap.collector.narrowed.widthM).toBe(13.5);
        // Street lanes stay on street land except where the collector meets the city streets, and the
        // collector's cross-section barely leaves the corrected extent.
        expect(snap.corridor.joins.map(join => join.parcel)).toEqual(['335550-1823/8']);
        expect(snap.corridor.before.cadastral.outsideM2).toBeGreaterThan(1000);
        expect(snap.corridor.after.outsideM2).toBeLessThan(100);
    });

    it('version 3: plots as drawn, streets on their bands taking the ground their lanes cut, the strips beside them plots of their own', async () => {
        const [v2, v3] = [await stateAt(2), await stateAt(3)];
        expect(v3.version).toBe(3);
        for (const road of v3.roads) {
            const member = fit.members[road.key];
            expect(road.definition.polygon, road.key).toEqual(footprints[road.key]);
            expect(road.definition.polygon, road.key).toEqual(member.polygon);
            // A street takes the ground of its lanes and no more.
            expect(road.definition.edgeFill, road.key).toBeUndefined();
            expect(road.definition.segments, road.key).toEqual(member.segments);
            const before = v2.roads.find(other => other.key === road.key).definition;
            // Version 3 lays stretches anew and shortens one; it drops none.
            expect(road.definition.segmentIds).toEqual(before.segmentIds);
        }
        // IS-2 north ends at the R2 corner: the R2 tail is park, not street.
        const mainRoad = v3.roads.find(road => road.key === 'ulice');
        const main = mainRoad.definition;
        const lineOf = id => turf.lineString(main.segments[main.segmentIds.indexOf(id)].map(point => [point.lng, point.lat]));
        const lengths = fit.members.ulice.stretchLengthsM;
        const namedLength = name => mainRoad.streets.find(street => street.properties.name === name).properties.length_m;
        expect(turf.length(lineOf('upu-pjesacka-sjever'), { units: 'meters' })).toBeCloseTo(lengths['upu-pjesacka-sjever'], 0);
        expect(namedLength('pjesacka-sjever')).toBe(lengths['upu-pjesacka-sjever']);

        // The collector's north-east end follows the axis sheet 2a draws, to the plan's edge: it does not
        // turn into the IS-1 cell at the corner, as version 2's trace does.
        const sharpestTurn = line => {
            const points = line.geometry.coordinates;
            let sharpest = 0;
            for (let i = 1; i < points.length - 1; i += 1) {
                const turn = Math.abs(((turf.bearing(points[i], points[i + 1]) - turf.bearing(points[i - 1], points[i]) + 540) % 360) - 180);
                sharpest = Math.max(sharpest, turn);
            }
            return sharpest;
        };
        const before = v2.roads.find(road => road.key === 'ulice').definition;
        const tracedEnd = turf.lineString(before.segments[before.segmentIds.indexOf('upu-sabirna-ulica-2')].map(point => [point.lng, point.lat]));
        const end = lineOf('upu-sabirna-ulica-2');
        expect(sharpestTurn(tracedEnd)).toBeGreaterThan(45);
        expect(sharpestTurn(end)).toBeLessThan(25);
        const axis = drawnAxis.features.find(item => item.properties.name === 'sabirna-ulica-os').geometry.coordinates;
        const lastDashes = axis.slice(-6);
        for (const dash of lastDashes) {
            expect(turf.pointToLineDistance(turf.point(dash), end, { units: 'meters' }), `dash ${dash}`).toBeLessThan(0.5);
        }
        const ground = [...plotsOf(v2).map(plot => feature(plot.geometry)), ...v2.roads.map(road => feature(road.definition.polygon))]
            .reduce((sum, item) => turf.union(sum, item));
        const lastPoint = turf.point(end.geometry.coordinates.at(-1));
        expect(turf.pointToLineDistance(lastPoint, turf.polygonToLine(ground), { units: 'meters' })).toBeLessThan(0.05);
        expect(namedLength('sabirna-ulica')).toBe(lengths['upu-sabirna-ulica']);
        // The IS-1 stretch there crosses its own cell and ends on a vertex of the collector.
        const stub = lineOf('upu-kolno-pjesacka-sjeveroistok');
        const cell = drawnAxis.features.find(item => item.properties.name === 'kolno-pjesacka-sjeveroistok-celija');
        expect(end.geometry.coordinates).toContainEqual(stub.geometry.coordinates.at(-1));
        expect(turf.booleanPointInPolygon(turf.along(stub, 5, { units: 'meters' }), cell)).toBe(true);
        expect(turf.lineIntersect(stub, turf.polygonToLine(cell)).features.length).toBeGreaterThanOrEqual(1);
        expect(namedLength('kolno-pjesacka-sjeveroistok')).toBe(lengths['upu-kolno-pjesacka-sjeveroistok']);

        const land = v3.roads.map(road => feature(road.definition.polygon));
        const streetPlots = [];
        for (const layout of v3.layouts) {
            expect(layout.pool.type, `${layout.key} pool`).toBe('Polygon');
            for (const plot of layout.plots) {
                expect(plot.geometry.type, `${layout.key}#${plot.key}`).toBe('Polygon');
                for (const street of land) {
                    const overlap = turf.intersect(feature(plot.geometry), street);
                    expect(overlap ? turf.area(overlap) : 0, `${plot.key} on a street`).toBeLessThan(0.5);
                }
                if (plot.kind === 'strip') streetPlots.push(plot);
            }
        }
        // Each strip between a plot and the lanes is a plot of its own: geometry only, its use is a design on it.
        expect(streetPlots.map(plot => plot.key).sort()).toEqual(fit.streetPlots.map(entry => entry.plot).sort());
        streetPlots.forEach(plot => {
            expect(plot.use).toBeUndefined();
            const touching = land.some(street => turf.booleanIntersects(feature(plot.geometry), street));
            expect(touching, `${plot.key} beside the lanes`).toBe(true);
        });
        v3.parks.forEach(park => expect(park.geometry, park.key).toEqual(fit.members[park.key].geometry));
    });

    it('version 3: no plot keeps a hairline or touches itself, and a ribbon that would stick out of a plot stays with its parcel', async () => {
        const v3 = await stateAt(3);
        const shapes = v3.layouts.flatMap(layout => [[`${layout.key} pool`, layout.pool], ...layout.plots.map(plot => [plot.key, plot.geometry])]);
        expect(shapes.length).toBeGreaterThan(20);
        for (const [name, geometry] of shapes) {
            // The app's own rule for a live parcel: the same object back means nothing was cut away.
            expect(withoutHairlines(geometry), `${name} keeps a hairline`).toBe(geometry);
            expect(geometry.coordinates, `${name} has a hole`).toHaveLength(1);
            expect(turf.kinks(feature(geometry)).features, `${name} crosses itself`).toHaveLength(0);
        }
        // The ribbon round the transformer cell at the collector's north-east end: park Z1-4 ends at the road.
        const ribbons = fit.leftWithItsParcel.filter(piece => piece.sliver && piece.m2 >= 10);
        expect(ribbons.map(piece => Math.round(piece.m2))).toEqual([61]);
        const inRibbon = turf.point(ribbons[0].at);
        for (const plot of plotsOf(v3)) expect(turf.booleanPointInPolygon(inRibbon, feature(plot.geometry)), `${plot.key} takes the ribbon`).toBe(false);
        const park = plotsOf(v3).find(plot => plot.key === 'z1-4');
        const eastEnd = turf.point(park.geometry.coordinates[0].reduce((east, point) => (point[0] > east[0] ? point : east)));
        const lanes = turf.polygonToLine(feature(v3.roads.find(road => road.key === 'ulice').definition.polygon));
        const toLanes = Math.min(...turf.flatten(lanes).features.map(line => turf.pointToLineDistance(eastEnd, line, { units: 'meters' })));
        expect(toLanes).toBeLessThan(0.05);
    });
});

describe('officialPlan', () => {
    it('is two streets, three parcel layouts, eleven buildings, six parks and the paving of six strips at the current version, dated by the plan', async () => {
        const plan = await officialPlan();
        const state = await stateAt(3);
        expect(plan).toMatchObject({ key: PLAN_KEYS.official, title: 'UPU Borovje – zona jug', author: AUTHOR, city: 'zagreb', parcelSourceId: 'oss-wfs' });
        expect(plan.groundFile).toBe(path.join(DIR, 'ground', 'upu-borovje.json'));
        expect(plan.designs.map(design => design.key)).toEqual([STREET_KEYS.main, STREET_KEYS.west, ...LAYOUT_KEYS, ...BUILDING_KEYS, ...PARK_KEYS, ...STRIP_KEYS]);
        plan.designs.forEach(design => {
            expect(design.record.createdAt).toBe(PLAN_DATE);
            expect(design.record.author).toBe(AUTHOR);
        });
        const byKey = new Map(plan.designs.map(design => [design.key, design.record]));
        // A street's own geometry is its land.
        expect(byKey.get('ulice').geometry).toEqual(state.roads[0].definition.polygon);
        expect(byKey.get('ulice').roadProposal.isCorridor).toBe(true);
        // A layout publishes its pool as its site and its plots, in plot order, as geometry only.
        const layout = byKey.get('parcelacija-2');
        expect(layout.site).toEqual(state.layouts[1].pool);
        expect(layout.parcelLayout.plots.map(plot => plot.geometry)).toEqual(state.layouts[1].plots.map(plot => plot.geometry));
        expect(layout.description).toContain(state.layouts[1].plots.map(plot => plot.name).join(', '));
        // A building is content on its plot: the whole traced envelope as sheet 4 draws it, its height
        // the floors at 3.5 m, the rest of its plot green ground. Its description gives its floor area
        // and the plan's cap (kisn × the plot), which the full envelope at full height exceeds.
        const building = byKey.get('m1-3');
        const traced = state.buildings.find(item => item.key === 'm1-3');
        expect(building.goal).toBe('buildings');
        const plots = new Map(plotsOf(state).map(plot => [plot.key, plot.geometry]));
        const kisn = { 'PP-1': 1.5, 'PP-2': 1.7, 'PP-3': 1.6, 'PP-4': 2.1 };
        let floorAreaM2 = 0;
        for (const item of state.buildings) {
            const record = byKey.get(item.key);
            expect(record.geometry.surroundings, item.key).toEqual({ treatment: 'green', polygon: plots.get(item.key) });
            expect(record.geometry.buildings[0].geometry, item.key).toEqual(item.geometry);
            const footprintM2 = Math.round(area(item.geometry));
            floorAreaM2 += footprintM2 * item.floors;
            expect(record.description, item.key).toContain(`(${footprintM2} m²), nadzemna bruto površina ${footprintM2 * item.floors} m²`);
            expect(record.description, item.key).toContain(`dopušta ${Math.round(kisn[item.pp] * area(plots.get(item.key)))} m²`);
        }
        expect(floorAreaM2).toBe(82103);
        expect(building.buildingProposal.parameters).toMatchObject({ floors: traced.floors, height: Math.round(traced.floors * 3.5 * 10) / 10, typology: 'single' });
        expect(building.title).toBe(`UPU Borovje – zgrada ${traced.name} [${traced.pp}]`);
        expect(byKey.get('r2-1').title).toContain('rekreacija');
        expect(byKey.get('z1-4').structureProposal.geometry).toEqual(state.parks.find(park => park.key === 'z1-4').geometry);

        // A strip's use is a design on its plot: paved open ground with nothing placed on it. The layout
        // itself says nothing about use.
        const strips = plotsOf(state).filter(plot => plot.kind === 'strip');
        for (const strip of strips) {
            const paving = byKey.get(strip.key);
            expect(paving.goal, strip.key).toBe('square');
            expect(paving.geometry, strip.key).toEqual(strip.geometry);
            expect(paving.structureProposal, strip.key).toMatchObject({ kind: 'square', geometry: strip.geometry,
                decorationDesign: { fountains: [], trees: [], benches: [], stalls: [], statues: [], lamps: [] } });
        }
        plan.designs.filter(design => design.record.goal === 'parcel-layout')
            .forEach(design => design.record.parcelLayout.plots.forEach(plot => expect(Object.keys(plot).sort()).toEqual(['area', 'geometry', 'source'])));
        plan.designs.filter(design => design.record.goal === 'road-track').forEach(design => expect(design.record.roadProposal.definition.edgeFill).toBeUndefined());

        const objects = planObjects(plan);
        expect(objects).toHaveLength(28);
        expect(objects.filter(object => object.content.goal === 'parcel-layout').map(object => object.key)).toEqual(LAYOUT_KEYS);
        objects.forEach(object => expect(object.content.authoredAt).toBe(PLAN_DATE));
    });
});

describe('urbanBlocksPlan', () => {
    const lots = blocks.blocks.flatMap(block => block.lots);
    const built = lots.filter(lot => !lot.parcel);
    const within = (inner, outer, slackM2 = 0.5) => area(inner) - area(turf.intersect(feature(inner), feature(outer)).geometry) < slackM2;

    it('is its own streets, a layout and buildings per block, three parks and a square on the official plan\'s ground', async () => {
        const [official, plan] = [await officialPlan(), await urbanBlocksPlan()];
        expect(plan).toMatchObject({ key: PLAN_KEYS.urbanBlocks, title: 'Borovje – urbani blokovi', author: BLOCKS_AUTHOR, city: 'zagreb', parcelSourceId: 'oss-wfs' });
        const blockKeys = blocks.blocks.map(block => block.key);
        expect(blockKeys).toEqual(['blok-1', 'blok-2', 'blok-3', 'blok-4']);
        expect(plan.designs.map(design => design.key)).toEqual(['blokovi-ulice', ...blockKeys.map(key => `${key}-parcelacija`),
            'blok-1-zgrade', 'blok-2-zgrade', 'blok-2-postojece-cestice', 'blok-3-zgrade', 'blok-4-zgrade', 'park-1', 'park-2', 'park-3', 'trg-1']);
        plan.designs.forEach(design => {
            expect(design.record.createdAt, design.key).toBe(BLOCKS_DATE);
            expect(design.record.author, design.key).toBe(BLOCKS_AUTHOR);
        });
        // Nothing of the official plan is reused: the streets are its collector with a grid of this plan's own.
        const officialCids = new Set(planObjects(official).map(object => object.cid));
        planObjects(plan).forEach(object => expect(officialCids.has(object.cid), object.key).toBe(false));
        const byKey = new Map(plan.designs.map(design => [design.key, design.record]));
        const road = byKey.get('blokovi-ulice');
        expect(road.geometry).toEqual(blocks.road.definition.polygon);
        expect(road.roadProposal).toEqual({ definition: blocks.road.definition, isCorridor: true });
        const collector = (await stateAt(3)).roads[0].definition;
        const names = road.roadProposal.definition.segmentIds;
        expect(names.filter(id => id.startsWith('upu-sabirna-ulica'))).toEqual(collector.segmentIds.filter(id => id.startsWith('upu-sabirna-ulica')));
        expect(names.filter(id => id.startsWith('blokovi-'))).toHaveLength(5);

        for (const block of blocks.blocks) {
            // A layout is its block cut into lots, geometry only, in lot order.
            const layout = byKey.get(`${block.key}-parcelacija`);
            expect(layout.site, block.key).toEqual(block.pool);
            expect(layout.parcelLayout.pool, block.key).toEqual(block.pool);
            expect(layout.parcelLayout.plots.map(plot => plot.geometry), block.key).toEqual(block.lots.map(lot => lot.geometry));
            layout.parcelLayout.plots.forEach(plot => expect(Object.keys(plot).sort()).toEqual(['area', 'geometry', 'source']));
            // One building per lot, at its lot's storeys.
            const own = block.lots.filter(lot => !lot.parcel);
            const buildings = byKey.get(`${block.key}-zgrade`).geometry.buildings;
            expect(buildings.map(building => building.geometry), block.key).toEqual(own.map(lot => lot.building));
            expect(buildings.map(building => building.properties.levels), block.key).toEqual(own.map(lot => lot.floors));
            buildings.forEach(building => expect(building.properties.height).toBe(building.properties.levels * 3.5));
        }
        for (const space of [...blocks.parks, ...blocks.squares]) expect(byKey.get(space.key).structureProposal.geometry, space.key).toEqual(space.geometry);
        expect(byKey.get('park-3').goal).toBe('park');
        expect(byKey.get('trg-1').goal).toBe('square');
    });

    it('builds the official plan\'s floor area and park area, in closed blocks of one lot per building', async () => {
        const official = await stateAt(3);
        const officialFloorM2 = official.buildings.reduce((sum, item) => sum + Math.round(area(item.geometry)) * item.floors, 0);
        expect(blocks.floorAreaM2.officialPlan).toBe(officialFloorM2);
        const floorM2 = built.reduce((sum, lot) => sum + area(lot.building) * lot.floors, 0);
        expect(Math.abs(floorM2 - blocks.floorAreaM2.newBuildings)).toBeLessThan(100);
        // The same developed floor area as the city's plan, within two per cent, and the same park (a per cent under at most).
        expect(Math.abs(floorM2 / officialFloorM2 - 1)).toBeLessThan(0.02);
        const parkM2 = blocks.parks.reduce((sum, park) => sum + area(park.geometry), 0);
        const officialParkM2 = official.parks.reduce((sum, park) => sum + area(park.geometry), 0);
        expect(parkM2).toBeGreaterThan(officialParkM2 * 0.99);
        expect(parkM2).toBeLessThan(officialParkM2 * 1.03);
        expect(Math.max(...lots.map(lot => lot.floors))).toBe(6);

        const streets = feature(blocks.road.definition.polygon);
        for (const block of blocks.blocks) {
            expect(block.pool.type, block.key).toBe('Polygon');
            // A closed yard: the block's outline has no hole, and its lots fill it edge to edge.
            expect(block.pool.coordinates, block.key).toHaveLength(1);
            const lotsM2 = block.lots.reduce((sum, lot) => sum + area(lot.geometry), 0);
            expect(Math.abs(lotsM2 - area(block.pool)), block.key).toBeLessThan(1);
            const overlap = turf.intersect(feature(block.pool), streets);
            expect(overlap ? turf.area(overlap) : 0, `${block.key} on a street`).toBeLessThan(0.5);
            for (const lot of block.lots) {
                expect(lot.geometry.type, lot.key).toBe('Polygon');
                expect(lot.building.type, lot.key).toBe('Polygon');
                expect(within(lot.building, lot.geometry), `${lot.key} building on its lot`).toBe(true);
            }
        }
    });

    it('draws each block with straight edges and rounded street corners, without teeth or notches', () => {
        // A vertex turns the outline by some angle. Rounded corners turn a little at each of many close
        // vertices; a tooth or a notch needs two sharp turns a short step apart.
        const metres = ring => { const to = turf.toMercator(turf.lineString(ring)).geometry.coordinates; const k = Math.cos(45.787 * Math.PI / 180); return to.map(([x, y]) => [x * k, y * k]); };
        for (const block of blocks.blocks) {
            const ring = metres(block.pool.coordinates[0]).slice(0, -1);
            const turns = ring.map((point, i) => {
                const [a, b] = [ring[(i - 1 + ring.length) % ring.length], ring[(i + 1) % ring.length]];
                const turn = Math.atan2(b[1] - point[1], b[0] - point[0]) - Math.atan2(point[1] - a[1], point[0] - a[0]);
                return { deg: Math.abs(((turn * 180 / Math.PI + 540) % 360) - 180), stepM: Math.hypot(b[0] - point[0], b[1] - point[1]) };
            });
            turns.forEach((turn, i) => {
                const next = turns[(i + 1) % turns.length];
                expect(turn.deg > 45 && next.deg > 45 && turn.stepM < 5, `${block.key} vertex ${i}: two sharp turns ${turn.stepM.toFixed(2)} m apart`).toBe(false);
            });
        }
    });

    it('takes the private row of houses into a block, each on its own parcel, with room to build up', async () => {
        const row = lots.filter(lot => lot.parcel);
        expect(row.map(lot => lot.parcel)).toEqual(['1791/17', '1791/18', '1791/19', '1791/20', '1791/21', '1791/22', '1791/23', '1791/24', '1791/25']);
        expect(new Set(row.map(lot => lot.key.split('-').slice(0, 2).join('-')))).toEqual(new Set(['blok-2']));
        row.forEach(lot => {
            expect(lot.front, lot.parcel).toBe('existing');
            expect(lot.floors, lot.parcel).toBe(4);
            expect(area(lot.building), lot.parcel).toBeGreaterThan(30);
        });
        const design = (await urbanBlocksPlan()).designs.find(item => item.key === 'blok-2-postojece-cestice').record;
        expect(design.geometry.buildings.map(building => building.geometry)).toEqual(row.map(lot => lot.building));
        expect(design.description).toContain('1791/17, 1791/18');
        expect(design.description).toContain('smiju se nadograditi');
    });
});

describe('the scripts\' command lines (dry runs and usage only)', () => {
    const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'borovje-scripts-'));
    afterAll(() => fs.rmSync(HOME, { recursive: true, force: true }));
    const childEnv = { ...process.env };
    // The parent test runner sets both colour controls; only script diagnostics belong on stderr.
    delete childEnv.NO_COLOR;
    const run = (script, args) => spawnSync(process.execPath, [path.join(DIR, script), ...args], {
        cwd: ROOT, encoding: 'utf8', timeout: 120_000,
        // A non-local database: a step that reached for the cadastre would be refused, never connected.
        env: { ...childEnv, HOME, DATABASE_URL: 'postgres://reader@db.invalid:5432/none' }
    });

    it('build-and-upload.mjs --dry-run prints the official plan\'s 28 designs and the agreement over its captured ground', async () => {
        const result = run('build-and-upload.mjs', ['--dry-run']);
        expect(result.stderr).toBe('');
        expect(result.status).toBe(0);
        expect(result.stdout).toContain('plan 1/1 upu-borovje "UPU Borovje – zona jug": 28 designs\n');
        const plan = await officialPlan();
        const objects = planObjects(plan);
        for (const object of objects) expect(result.stdout).toContain(` ${object.content.goal} ${object.cid} `);
        // The committed ground file was captured over exactly these designs.
        const ground = JSON.parse(fs.readFileSync(path.join(DIR, 'ground', 'upu-borovje.json'), 'utf8'));
        expect(ground.designCids).toEqual(objects.map(object => object.cid));
        const agreement = planAgreement(plan, objects, ground);
        expect(result.stdout).toContain(`upu-borovje: agreement ${agreement.cid} "UPU Borovje – zona jug" over 28 designs, 33 input parcels, 47 outputs`);
        expect(fs.existsSync(path.join(HOME, '.config'))).toBe(false);
    }, 120_000);

    it('build-urban-blocks.mjs --dry-run reports its blocks, its designs and the agreement over its captured ground', async () => {
        const result = run('build-urban-blocks.mjs', ['--dry-run']);
        expect(result.stderr).toBe('');
        expect(result.status).toBe(0);
        expect(result.stdout).toMatch(/urban blocks: 55 buildings, footprint \d+ m², floor area \d+ m² \(new \d+ m², official plan 82103 m²\), parks \d+ m²/);
        expect(result.stdout).toContain('plan 1/1 borovje-urbani-blokovi "Borovje – urbani blokovi": 14 designs\n');
        const plan = await urbanBlocksPlan();
        const objects = planObjects(plan);
        // The committed ground file was captured over exactly these designs: the plan's 33 parcels and the
        // eight house lots on Bionde outside it, and no crumb of a neighbour (a square that kept a ribbon
        // beside the transformer cell took 0.02 m² of parcel 1813/6).
        const ground = JSON.parse(fs.readFileSync(path.join(DIR, 'ground', 'borovje-urbani-blokovi.json'), 'utf8'));
        expect(ground.designCids).toEqual(objects.map(object => object.cid));
        expect(ground.inputs).toHaveLength(41);
        expect(ground.inputs.map(input => input.parcelId)).not.toContain('HR-335550-1813/6');
        expect(ground.openGroundM2).toBe(0);
        const agreement = planAgreement(plan, objects, ground);
        expect(result.stdout).toContain(`borovje-urbani-blokovi: agreement ${agreement.cid} "Borovje – urbani blokovi" over 14 designs, 41 input parcels, ${ground.outputs.length} outputs`);
    }, 120_000);

    it('snap-to-cadastre.mjs, fit-streets.mjs and urban-blocks.mjs print their usage and touch nothing without a step', () => {
        const snapUsage = run('snap-to-cadastre.mjs', []);
        expect(snapUsage.status).toBe(0);
        expect(snapUsage.stdout).toContain('node snap-to-cadastre.mjs --compute');
        const fitUsage = run('fit-streets.mjs', ['--help']);
        expect(fitUsage.status).toBe(0);
        expect(fitUsage.stdout).toContain('node fit-streets.mjs --capture --app <app url> [--api <api>]');
        expect(fitUsage.stdout).toContain('node fit-streets.mjs --compute');
        const blocksUsage = run('urban-blocks.mjs', []);
        expect(blocksUsage.status).toBe(0);
        expect(blocksUsage.stdout).toContain('usage: node urban-blocks.mjs --capture --app <app url> [--api <api>] | --compute');
    }, 120_000);
});
