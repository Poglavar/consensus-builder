// X-ray on the 2D map (frontend/js/xray-2d.js): what the address asks for, which storey each building
// shows, the flats of a storey as the panel and addresses number them, the path styles, the per-style
// grouping and the flagged-slice hit test. Layouts come from the real shared planner, asked the way
// both views ask it (estimated-layout-inputs.js).
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import * as turf from '@turf/turf';

const require = createRequire(import.meta.url);
const floorPlans = require('../../frontend/js/building-floor-plans.js');
const { generator, context } = require('../../frontend/vendor/interior-viewer/interior-planner.js');
const inputs = require('../../frontend/js/estimated-layout-inputs.js');
const links = require('../../frontend/js/building-unit-links.js');
const proximity = require('../../frontend/js/floor-plan-proximity.js');
const buildingUse = require('../../frontend/js/building-use.js');
const xray = require('../../frontend/js/xray-2d.js');

const M_PER_DEG = Math.PI * 6378137 / 180, LAT = 45.8, LNG = 16.0, MX = M_PER_DEG * Math.cos(LAT * Math.PI / 180);
const lngLat = ([x, y]) => [LNG + x / MX, LAT + y / M_PER_DEG];
const rectangle = (cx, cy, w, h, properties = {}) => turf.polygon([[[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2], [cx - w / 2, cy - h / 2]].map(lngLat)], properties);

const tower = rectangle(0, 0, 24, 20, { proposalId: 'p1', buildingIndex: 0, height: 33, use: 'residential' });
const tiny = rectangle(60, 0, 6, 5, { proposalId: 'p2', buildingIndex: 0, height: 6.6, urbanRule: { typology: 'row' } });

// A building's slices as X-ray plans them: the shared request, then the planner (in node, not its worker).
function planned(feature) {
    const env = { buildingUse, proposedBuildings: [feature], region: null, accessOverride: 'auto', storeyFallbackM: 3.3,
        drawPlan: f => ({ buildOut: f, massing: null }), heightOf: f => f.properties.height, parcelsFor: () => [], roadsFor: () => [],
        neighboursOf: () => [], bayWidthOf: () => null };
    const request = inputs.planned(feature, env);
    return context.planBuilding(request.subject, { ...request.context, turf, generator }).slices
        .map(slice => ({ parcelId: slice.parcelId ?? null, footprint: slice.footprint, floorPlans: slice.result.floorPlans, warnings: slice.result.warnings }));
}
const towerSlices = planned(tower);
const towerEntry = { feature: tower, building: 'design::bafkreif2eutfiwtennx3cldujuivgdsdlxb73wqxfspd4k4cccts547xru::0', slices: towerSlices };

describe('the address', () => {
    it('reads the scope, Access, building, apartment and open storey X-ray shares with the model view', () => {
        const building = encodeURIComponent('design::bafkreif2eutfiwtennx3cldujuivgdsdlxb73wqxfspd4k4cccts547xru::0');
        expect(xray.readAddress(`?xray=proposed&access=corridor`, links)).toEqual({ scope: 'proposed', access: 'corridor', address: null, cut: null });
        expect(xray.readAddress(`?xrayBuilding=${building}&unit=12%3A%3A2&storey=12&access=bogus`, links)).toMatchObject({
            scope: 'proposed', access: 'auto', cut: 12, address: { building: decodeURIComponent(building), unit: '12::2', storey: 12 } });
        expect(xray.readAddress(`?xrayBuilding=${encodeURIComponent('astana::osm::77')}`, links)).toMatchObject({ scope: 'built', cut: null });
        expect(xray.readAddress('?xray=sideways', links).scope).toBeNull();
    });

    it('writes the same address back: scope, Access, and a shareable building with its apartment and open storey', () => {
        const url = links.writeXray(new URL('https://example.org/?city=alatau&unit=1%3A%3A1'), { scope: 'proposed', access: 'point',
            building: 'design::bafkreif2eutfiwtennx3cldujuivgdsdlxb73wqxfspd4k4cccts547xru::0', unit: '3::2', storey: 3 });
        expect(Object.fromEntries(url.searchParams)).toEqual({ city: 'alatau', xray: 'proposed', access: 'point',
            xrayBuilding: 'design::bafkreif2eutfiwtennx3cldujuivgdsdlxb73wqxfspd4k4cccts547xru::0', unit: '3::2', storey: '3' });
        // A building of an unpublished design has no address to share; X-ray off clears it all.
        expect(Object.fromEntries(links.writeXray(new URL('https://example.org/?storey=2'), { scope: 'proposed', access: 'auto', building: 'unpublished:p1:0', unit: '1::1', storey: 2 }).searchParams))
            .toEqual({ xray: 'proposed' });
        expect(links.writeXray(new URL('https://example.org/?xray=proposed&access=point'), { scope: null }).search).toBe('');
    });

    it('knows which view the address opens', () => {
        expect(xray.requestedView('?3d=&camera=1')).toBe('model');
        expect(xray.requestedView('?photo=')).toBe('photo');
        expect(xray.requestedView('?xray=proposed')).toBe('2d');
    });
});

describe('storeys', () => {
    const levels = [0, 1, 2, 3, 4, 5];
    it('opens the chosen building at the cut, the others at their top, and every building at the cut while none is chosen', () => {
        expect(xray.openStoreyOf(levels, { cut: 3, chosen: 'a', isChosen: true }, proximity)).toBe(3);
        expect(xray.openStoreyOf(levels, { cut: 3, chosen: 'a', isChosen: false }, proximity)).toBe(5);
        expect(xray.openStoreyOf(levels, { cut: 3, chosen: null, isChosen: false }, proximity)).toBe(3);
        // A cut above a lower building opens its top storey; no cut opens the top.
        expect(xray.openStoreyOf([0, 1], { cut: 3, chosen: null, isChosen: false }, proximity)).toBe(1);
        expect(xray.openStoreyOf(levels, { cut: null, chosen: null, isChosen: false }, proximity)).toBe(5);
    });

    it('steps through the chosen building\'s storeys, else every drawn building\'s, top first', () => {
        const plans = storeys => ({ floorPlans: { storeys: storeys.map(level => ({ level })) } });
        const a = { building: 'a', slices: [plans([0, 1, 2]), { floorPlans: null }] }, b = { building: 'b', slices: [plans([-1, 0, 1, 2, 3, 4])] };
        expect(xray.storeyLevels([a, b], null)).toEqual([4, 3, 2, 1, 0, -1]);
        expect(xray.storeyLevels([a, b], 'a')).toEqual([2, 1, 0]);
        expect(xray.storeyLevels([], null)).toEqual([]);
    });
});

describe('flats', () => {
    const plans = towerSlices[0].floorPlans;
    const homes = plans.storeys.filter(storey => (storey.units || []).some(unit => unit.kind === 'apartment'));

    it('draws a storey\'s flats numbered as the apartment panel and the addresses number them', () => {
        expect(homes.length).toBeGreaterThan(5);
        const level = homes[2].level;
        const flats = xray.flatsOf(plans, level, links, floorPlans);
        const layout = plans.layouts.find(item => item.id === homes[2].layoutId);
        expect(flats.map(flat => flat.key)).toEqual(links.unitsForStorey(plans, homes[2], layout).filter(unit => unit.regionId).map(unit => unit.key));
        expect(flats.length).toBeGreaterThan(1);
        const box = turf.bbox(tower);
        for (const flat of flats) {
            expect(flat.level).toBe(level);
            for (const polygon of flat.polygons) for (const ring of polygon) {
                expect(ring[0]).toEqual(ring.at(-1));
                // Each flat lies within the building (a few cm of registration slack).
                for (const [lng, lat] of ring) {
                    expect(lng).toBeGreaterThanOrEqual(box[0] - 1e-6); expect(lng).toBeLessThanOrEqual(box[2] + 1e-6);
                    expect(lat).toBeGreaterThanOrEqual(box[1] - 1e-6); expect(lat).toBeLessThanOrEqual(box[3] + 1e-6);
                }
            }
        }
        expect(xray.flatsOf(plans, 99, links, floorPlans)).toEqual([]);
    });

    it('lists every flat of the chosen building for the panel, lowest storey first, each pointing at its building', () => {
        const units = xray.catalogOf([towerEntry], links);
        expect(units.length).toBe(homes.reduce((sum, storey) => sum + storey.units.filter(unit => unit.kind === 'apartment').length, 0));
        expect(units[0].level).toBe(Math.min(...homes.map(storey => storey.level)));
        expect(units.every(unit => unit.group === towerEntry)).toBe(true);
        const keys = units.map(unit => unit.key);
        expect(new Set(keys).size).toBe(keys.length);
        expect(units.slice(1).every((unit, i) => unit.level > units[i].level || (unit.level === units[i].level && unit.ordinal > units[i].ordinal))).toBe(true);
    });
});

describe('a building in wings', () => {
    // A courtyard block is laid out as four wings; each storey's flats are numbered across them.
    const ring = points => points.concat([points[0]]).map(lngLat);
    const block = turf.polygon([ring([[-30, -30], [30, -30], [30, 30], [-30, 30]]), ring([[-15, -15], [-15, 15], [15, 15], [15, -15]])],
        { proposalId: 'p9', buildingIndex: 0, height: 16.5 });
    const entry = { feature: block, building: 'design::bafkreif2eutfiwtennx3cldujuivgdsdlxb73wqxfspd4k4cccts547xru::9', slices: planned(block) };

    it('gives every flat of the building its own address, wing after wing', () => {
        expect(entry.slices.filter(slice => slice.floorPlans).length).toBeGreaterThan(1);
        const units = xray.catalogOf([entry], links);
        expect(units.length).toBeGreaterThan(40);
        expect(new Set(units.map(unit => unit.key)).size).toBe(units.length);
        // The drawn flats of a storey carry the same numbers as the panel lists for it.
        const level = units[0].level;
        const drawn = xray.slicesOf([entry], links).flatMap(({ slice, starts }) => slice.floorPlans ? xray.flatsOf(slice.floorPlans, level, links, floorPlans, starts) : []);
        expect(drawn.map(flat => flat.key).sort()).toEqual(units.filter(unit => unit.level === level && unit.regionId).map(unit => unit.key).sort());
    });
});

describe('built buildings', () => {
    it('draws an existing building\'s own floor model as one entry, its flats numbered as the model view numbers them', () => {
        const plans = towerSlices[0].floorPlans;
        const building = links.nativeBuilding('alatau', 'osm', 'w1');
        const entry = xray.modelEntry({ footprint: tower.geometry, floorPlans: plans }, building);
        expect(entry).toMatchObject({ building, suggested: false, heightEstimated: null, feature: { geometry: tower.geometry } });
        const units = xray.catalogOf([entry], links);
        expect(units.map(unit => unit.key)).toEqual(xray.catalogOf([towerEntry], links).map(unit => unit.key));
        // Each flat knows its storey's elevation (a copied link looks down on it) and whether its storeys are the atlas's estimate.
        expect(units.every(unit => unit.elevationM === plans.storeys.find(storey => storey.level === unit.level).elevationM)).toBe(true);
        expect(xray.catalogOf([{ ...towerEntry, heightEstimated: 'satellite' }], links)[0].heightEstimated).toBe('satellite');
    });

    it('finds a 3D block\'s centre from its faces', () => {
        const [lng, lat] = xray.blockCentre({ faces: [{ coordinates: [[[16, 45, 0], [16.002, 45, 0], [16.002, 45.001, 9]]] }] });
        expect([lng, lat].map(value => +value.toFixed(6))).toEqual([16.001, 45.0005]);
        expect(xray.blockCentre({ faces: [] })).toBeNull();
        expect(xray.blockCentre(null)).toBeNull();
    });
});

describe('withinBbox', () => {
    it('keeps the features that reach the box', () => {
        const box = turf.bbox(rectangle(0, 0, 40, 40));
        expect(xray.withinBbox([tower, tiny, { type: 'Feature', geometry: null }], box, turf)).toEqual([tower]);
        expect(xray.withinBbox(null, box, turf)).toEqual([]);
    });
});

describe('styleFor', () => {
    const style = (properties, palette) => xray.styleFor({ type: 'Feature', properties, geometry: null }, palette);

    it('names a class per kind and opening type, which the stylesheet colours from tokens', () => {
        const cases = [
            [{ kind: 'slab' }, 'slab'], [{ kind: 'wall' }, 'wall'], [{ kind: 'landing' }, 'landing'], [{ kind: 'stair' }, 'stair'],
            [{ kind: 'railing' }, 'railing'], [{ kind: 'opening', opening: 'window' }, 'window'], [{ kind: 'opening', opening: 'door' }, 'door'],
            [{ kind: 'opening', opening: 'glazedDoor' }, 'glazed-door'], [{ kind: 'opening', opening: 'slidingDoor' }, 'sliding-door'],
            [{ kind: 'flagged' }, 'flagged'], [{ kind: 'something-new' }, 'slab'], [{ kind: 'opening', opening: 'hatch' }, 'door']
        ];
        for (const [properties, key] of cases) {
            expect(style(properties).className, JSON.stringify(properties)).toBe(`cb-suggested-layout cb-suggested-layout--${key}`);
        }
    });

    it('fills walls solid and slabs light, keeps landings unstroked, and draws stairs and openings as lines', () => {
        expect(style({ kind: 'wall' })).toMatchObject({ fillOpacity: 1, weight: 1 });
        expect(style({ kind: 'slab' })).toMatchObject({ fillOpacity: 0.85, weight: 0.5 });
        expect(style({ kind: 'landing' })).toMatchObject({ stroke: false });
        for (const properties of [{ kind: 'stair' }, { kind: 'railing' }, { kind: 'opening', opening: 'window' }, { kind: 'opening', opening: 'glazedDoor' }]) {
            expect(style(properties).fill, JSON.stringify(properties)).toBe(false);
        }
        expect(style({ kind: 'flagged' })).toMatchObject({ dashArray: '6 4', weight: 2, fillOpacity: 0.15 });
    });

    it('repeats the palette roles inline when given, read from the stylesheet\'s custom properties', () => {
        const read = name => ({ '--suggested-layout-wall': '  role-wall ', '--suggested-layout-line': 'role-line', '--suggested-layout-slab': 'role-slab' })[name] || '';
        const palette = xray.paletteFrom(read);
        expect(palette).toEqual({ wall: 'role-wall', line: 'role-line', slab: 'role-slab' });
        expect(style({ kind: 'wall' }, palette)).toMatchObject({ color: 'role-wall', fillColor: 'role-wall' });
        expect(style({ kind: 'slab' }, palette)).toMatchObject({ color: 'role-line', fillColor: 'role-slab' });
        expect(style({ kind: 'wall' })).not.toHaveProperty('color');
    });
});

describe('groupByStyle', () => {
    it('draws a storey as one feature per style, slab first and openings last, keeping every part', () => {
        const raw = floorPlans.floorPlanToGeoJSON(towerSlices[0].floorPlans, 0);
        const grouped = xray.groupByStyle(raw);
        const keyOf = feature => xray.styleFor(feature).className.split('--')[1];
        const keys = grouped.features.map(keyOf);
        expect(new Set(keys).size).toBe(keys.length);
        expect(keys[0]).toBe('slab');
        expect(keys.indexOf('wall')).toBeLessThan(keys.indexOf('window'));
        for (const feature of grouped.features) {
            const parts = raw.features.filter(part => keyOf(part) === keyOf(feature));
            expect(feature.geometry.coordinates).toEqual(parts.map(part => part.geometry.coordinates));
        }
    });

    it('refuses a style that mixes polygons and lines', () => {
        const square = rectangle(0, 0, 2, 2).geometry;
        const mixed = { type: 'FeatureCollection', features: [
            { type: 'Feature', properties: { kind: 'wall' }, geometry: square },
            { type: 'Feature', properties: { kind: 'wall' }, geometry: { type: 'LineString', coordinates: square.coordinates[0].slice(0, 2) } }
        ] };
        expect(() => xray.groupByStyle(mixed)).toThrow(/mixes MultiPolygon and LineString/);
    });
});

describe('flaggedAt and tooltipLines', () => {
    it('finds the flagged slice under a point, ignoring slices that have a layout', () => {
        const slices = [...towerSlices, ...planned(tiny)];
        const flagged = slices.find(slice => !slice.floorPlans);
        expect(flagged).toBeTruthy();
        expect(xray.flaggedAt(slices, lngLat([60, 0]), turf)).toBe(flagged);
        expect(xray.flaggedAt(slices, lngLat([0, 0]), turf)).toBeNull(); // inside the planned tower
        expect(xray.flaggedAt(slices, lngLat([60, 40]), turf)).toBeNull();
    });

    it('says why there is no layout: the errors, else every message, once each', () => {
        expect(xray.tooltipLines([
            { severity: 'notice', message: 'No street data.' }, { severity: 'error', message: 'Too small.' }, { severity: 'error', message: 'Too small.' }
        ])).toEqual(['Too small.']);
        expect(xray.tooltipLines(null)).toEqual([]);
    });
});
