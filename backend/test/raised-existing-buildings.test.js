// The Growth rule: the shared builder the editor and the MCP Growth constructor both let existing
// buildings grow with (frontend/js/raised-existing-buildings.js).
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { parse } from '@babel/parser';
import { describe, expect, it } from 'vitest';
const require = createRequire(import.meta.url);
const turf = require('@turf/turf');
const Raised = require('../../frontend/js/raised-existing-buildings.js');
const FactSources = require('../../frontend/js/buildings/building-fact-sources.js');
FactSources.registerSurveys([{ id: 'test-survey', name: 'Test survey' }]);
const planYield = require('../../frontend/js/proposals/plan-yield.js');

const square = (west, south, size, properties = {}) => turf.polygon([[[west, south], [west + size, south], [west + size, south + size],
    [west, south + size], [west, south]]], properties);
const site = square(16, 45, 0.001).geometry;
const settings = (overrides = {}) => ({ ...Raised.DEFAULTS, ...overrides });

describe('Growth rule: raised existing buildings', () => {
    it('keeps only the buildings at least half inside the site, keyed by source and id', () => {
        const inside = square(16.0001, 45.0001, 0.0002, { id: 7, source: 'osm', height_m: 9 });
        const straddling = square(16.00095, 45.0001, 0.0002, { id: 8, source: 'osm', height_m: 9 });
        const kept = Raised.footprintsOnSite([inside, straddling], site, turf);
        expect(kept.map(footprint => footprint.id)).toEqual(['osm:7']);
        expect(kept[0]).toMatchObject({ source: 'osm', height_m: 9, geometry: inside.geometry });
    });

    it('names each raised building that reaches beyond the site by the rule the apply check uses, with the part outside', () => {
        const ground = require('../../frontend/js/geometry-tolerances.js');
        // About 22 m square: one inside, one a third outside (kept by footprintsOnSite, refused on apply).
        const inside = square(16.0001, 45.0001, 0.0002, { id: 1, source: 'osm', height_m: 9 });
        const straddling = square(16.00087, 45.0001, 0.0002, { id: 2, source: 'osm', height_m: 9 });
        const footprints = Raised.footprintsOnSite([inside, straddling], site, turf);
        expect(footprints.map(footprint => footprint.id)).toEqual(['osm:1', 'osm:2']);
        const raised = Raised.raise(footprints, settings());
        const outside = Raised.outsideSite(raised, site, turf, ground, ground.designToleranceM(null));
        expect(outside.map(item => item.index)).toEqual([1]);
        // 0.00007° of its 0.0002° width lies east of the site's edge at 16.001.
        const expected = 0.35 * turf.area(straddling);
        expect(outside[0].areaM2).toBeCloseTo(expected, 0);
        expect(outside[0].areaM2).toBeGreaterThan(50);
        expect(turf.booleanWithin(turf.centroid(turf.feature(outside[0].geometry)), turf.feature(site))).toBe(false);
        expect(Raised.outsideSite(Raised.raise([footprints[0]], settings()), site, turf, ground, 0)).toEqual([]);
    });

    it('redraws each footprint at the stated storeys, with its storey height, roof and the building it extends', () => {
        const footprints = [{ id: 'osm:1', height_m: 9, geometry: square(16, 45, 0.0001).geometry },
            { id: 'osm:2', floors: 2, geometry: square(16.0002, 45, 0.0001).geometry }];
        const exact = Raised.raise(footprints, settings({ limit: 'total', totalUnit: 'storeys', totalStoreys: 4, floorHeightM: 3.5, roof: 'mansard' }), { blockName: 'Terrace' });
        expect(exact.map(feature => feature.properties)).toEqual([
            { type: 'proposedBuilding', block: 'Terrace', basedOnExisting: true, sourceBuildingId: 'osm:1', existingHeight: 9, height: 14, floorHeightM: 3.5, roof: 'mansard', buildingIndex: 0 },
            { type: 'proposedBuilding', block: 'Terrace', basedOnExisting: true, sourceBuildingId: 'osm:2', existingHeight: 7, height: 14, floorHeightM: 3.5, roof: 'mansard', buildingIndex: 1 }
        ]);
        expect(exact[0].geometry).toEqual(footprints[0].geometry);
        expect(exact[0].geometry).not.toBe(footprints[0].geometry);
        const preview = Raised.raise(footprints, settings({ totalStoreys: 8 }), { reuseGeometry: true });
        expect(preview[0].geometry).toBe(footprints[0].geometry);
        expect(preview[0].properties.height).toBeGreaterThan(exact[0].properties.height);
        // A flat roof is no roof property, as the editor has always saved it.
        expect(Raised.raise(footprints, settings({ roof: 'flat' }))[0].properties).not.toHaveProperty('roof');
    });

    it('adds storeys to each known height and leaves out a building whose height is unknown', () => {
        const footprints = [{ id: 'a', height_m: '9', geometry: site }, { id: 'b', geometry: site }];
        const added = settings({ limit: 'added', addedStoreys: 0, floorHeightM: 3, roof: 'mansard' });
        const raised = Raised.raise(footprints, added);
        expect(raised.map(feature => [feature.properties.sourceBuildingId, feature.properties.height])).toEqual([['a', 9]]);
        // The one left out says why: there is no height to add storeys to.
        expect(Raised.leftOut(footprints, added)).toEqual([{ id: 'b', reason: 'height-unknown' }]);
        expect(Raised.proposedHeightOf(footprints[1], added)).toEqual({ existingH: null, proposedH: null, leftOut: 'height-unknown' });
        // Two added storeys of 3 m on the known 9 m.
        expect(Raised.raise(footprints, { ...added, addedStoreys: 2 }).map(feature => feature.properties.height)).toEqual([15]);
        expect(Raised.heightsKnown(footprints)).toBe(true);
        expect(Raised.heightsKnown([{ id: 'b', height_m: null, floors: 0 }])).toBe(false);
    });

    it('gives the editor each existing building with the height the building facts give it: a survey\'s measurement in place of its source\'s', async () => {
        // The Block editor's own loader (building-blocks.js ensureExistingFootprints), run with its collaborators stubbed.
        const source = readFileSync(new URL('../../frontend/js/building-blocks.js', import.meta.url), 'utf8');
        const loader = parse(source, { sourceType: 'script' }).program.body.find(node => node.type === 'FunctionDeclaration' && node.id.name === 'ensureExistingFootprints');
        const asked = [];
        const context = vm.createContext({ turf, existingFootprintsPromise: null, existingFootprints: null, getBlockQueryGeometry: () => site,
            window: { RaisedExistingBuildings: Raised,
                DemolitionIndex: { stockUnder: async () => [square(16.0001, 45.0001, 0.0002, { id: 'way/1', source: 'osm', height_m: null, floors: null }),
                    square(16.0005, 45.0005, 0.0002, { id: 'way/2', source: 'osm', height_m: 12, floors: null })] },
                // The survey measures way/1, which states no height, and gives none for way/2. The real
                // fact sources (buildings/building-fact-sources.js) over a stubbed measurer.
                BuildingFactSources: FactSources.createSession({ measure: async buildings => {
                    asked.push(buildings.map(building => building.id));
                    return new Map(buildings.map(building => [building.id, building.id === 'osm:way/1'
                        ? { heightM: 8.4, survey: { id: 'test-survey', name: 'Test survey' } } : { rejection: 'no-building-seen' }]));
                } }) } });
        vm.runInContext(`${source.slice(loader.start, loader.end)}\nthis.__run = ensureExistingFootprints;`, context);
        const footprints = await context.__run();
        expect(asked).toEqual([['osm:way/1', 'osm:way/2']]);
        expect(footprints.map(footprint => [footprint.id, footprint.height_m])).toEqual([['osm:way/1', 8.4], ['osm:way/2', 12]]);
        // So a street the map states no heights for can be raised from what each house measures.
        expect(Raised.heightsKnown(footprints)).toBe(true);
        expect(Raised.raise(footprints, settings({ limit: 'added', addedStoreys: 0 })).map(feature => feature.properties.existingHeight)).toEqual([8.4, 12]);
    });

    it('grows a building with a pitched roof from its eaves, its roof replaced, and one with a flat roof from its top', () => {
        // The building facts state eaves only where a roof was read: below the top under a pitched
        // roof, at the top of a flat one, and none where nothing is known.
        const pitched = { id: 'p', height_m: 7.8, eave_m: 5.3, geometry: site };
        const flat = { id: 'f', height_m: 12, eave_m: 12, geometry: site };
        const unsaid = { id: 'u', height_m: 7.8, eave_m: null, geometry: site };
        const mansard = settings({ limit: 'added', addedStoreys: 0, floorHeightM: 2.7, roof: 'mansard-low' });
        expect(Raised.raise([pitched, flat, unsaid], mansard).map(({ properties: p }) => [p.sourceBuildingId, p.height, p.existingHeight, p.existingEave ?? null]))
            .toEqual([['p', 5.3, 7.8, 5.3], ['f', 12, 12, null], ['u', 7.8, 7.8, null]]);
        // A storey added under a flat roof starts at the eaves too.
        expect(Raised.raise([pitched], settings({ limit: 'added', addedStoreys: 1, floorHeightM: 3, roof: 'flat' }))[0].properties).toMatchObject({ height: 8.3, existingEave: 5.3 });
        // Nothing built on it: the building stays as it is, roof and all.
        const untouched = Raised.raise([pitched], settings({ limit: 'added', addedStoreys: 0, roof: 'flat' }))[0].properties;
        expect(untouched.height).toBe(7.8);
        expect(untouched).not.toHaveProperty('existingEave');
        // Eaves stated as text count; eaves at or above the top, or with no height known, do not.
        expect(Raised.existingEaveOf({ ...pitched, eave_m: '5.3' }, 3)).toBe(5.3);
        expect(Raised.existingEaveOf({ ...pitched, eave_m: 7.8 }, 3)).toBeNull();
        expect(Raised.existingEaveOf({ id: 'x', eave_m: 5.3 }, 3)).toBeNull();
        // A total height is a height, whatever the roof.
        const total = Raised.raise([pitched], settings({ limit: 'total', totalUnit: 'metres', totalM: 12 }))[0].properties;
        expect(total.height).toBe(12);
        expect(total).not.toHaveProperty('existingEave');
        expect(Raised.FACTS).toEqual(['height_m', 'storeys', 'eave_m']);
    });

    it('counts a house whose pitched roof becomes a mansard as the storeys in its walls plus the mansard\'s', () => {
        // Eaves at 5.3 m with 2.7 m storeys: two storeys before, and in the walls after; the roof storey is what is added.
        const [house] = Raised.raise([{ id: 'p', height_m: 7.8, eave_m: 5.3, geometry: square(16, 45, 0.0002).geometry }],
            settings({ limit: 'added', addedStoreys: 0, floorHeightM: 2.7, roof: 'mansard-low' }));
        const measured = planYield.measureBuilding(house, null, {});
        expect(measured).toMatchObject({ floors: 3, extended: true });
        expect(measured.keptGfaM2).toBeCloseTo(measured.footprintM2 * 2, 6);
        expect(measured.gfaM2 - measured.keptGfaM2).toBeCloseTo(measured.mansardFloorAreaM2, 6);
        // The mansard, 3 m in all, tops out near where the old ridge was, not 3 m above it.
        expect(measured.topHeightM).toBeCloseTo(5.3 + 3, 1);
    });

    it('measures the storeys before and after by the design\'s storey height', () => {
        // 3.5 m storeys: 9 m is 3 storeys before, 14 m is 4 after. Without the storey height on the
        // building, Plan stats read 14 m at its 3 m default as 5 storeys.
        const [house] = Raised.raise([{ id: 'a', height_m: 9, geometry: square(16, 45, 0.0001).geometry }],
            settings({ limit: 'total', totalUnit: 'storeys', totalStoreys: 4, floorHeightM: 3.5 }));
        const measured = planYield.measureBuilding(house, null, {});
        expect(measured.floors).toBe(4);
        expect(measured.keptGfaM2 / measured.gfaM2).toBeCloseTo(3 / 4, 6);
    });

    it('offers the low mansard beside the other roofs and puts it on each raised building', () => {
        expect(Raised.ROOFS).toEqual(['flat', 'pitched', 'mansard', 'mansard-low']);
        const house = { id: 'a', height_m: 7.4, geometry: site };
        const raised = Raised.raise([house], settings({ limit: 'total', totalUnit: 'storeys', totalStoreys: 3, roof: 'mansard-low' }));
        expect(raised[0].properties).toMatchObject({ roof: 'mansard-low', height: 10.5, existingHeight: 7.4, floorHeightM: 3.5 });
        // Two storeys (7 m) are below the house's 7.4 m: the rule only lets buildings grow, so it is left
        // out rather than redrawn lower.
        const lower = settings({ limit: 'total', totalUnit: 'storeys', totalStoreys: 2, roof: 'mansard-low' });
        expect(Raised.raise([house], lower)).toEqual([]);
        expect(Raised.leftOut([house], lower)).toEqual([{ id: 'a', reason: 'at-limit' }]);
        expect(Raised.parameters(settings({ roof: 'mansard-low' })).roof).toBe('mansard-low');
    });

    it('saves the parameters the editor reopens the design from', () => {
        expect(Raised.parameters(settings({ limit: 'added', addedStoreys: 0, roof: 'mansard' }))).toEqual({
            typology: 'growth', kind: 'max', limit: 'added', totalUnit: 'storeys', totalStoreys: 6, totalM: 21, addedStoreys: 0,
            floorHeightM: 3.5, roof: 'mansard' });
        expect(Raised.parameters(settings({ limit: 'total', totalUnit: 'metres', totalM: 12.5 }))).toEqual({
            typology: 'growth', kind: 'max', limit: 'total', totalUnit: 'metres', totalStoreys: 6, totalM: 12.5, addedStoreys: 1,
            floorHeightM: 3.5, roof: 'flat' });
    });

    it('states a total height in storeys or in metres', () => {
        expect(Raised.totalHeightM(settings({ totalUnit: 'storeys', totalStoreys: 4, floorHeightM: 3 }))).toBe(12);
        expect(Raised.totalHeightM(settings({ totalUnit: 'metres', totalStoreys: 4, totalM: 16.5, floorHeightM: 3 }))).toBe(16.5);
        const footprints = [{ id: 'low', height_m: 6, geometry: site }, { id: 'unknown', geometry: site }];
        const metres = Raised.raise(footprints, settings({ limit: 'total', totalUnit: 'metres', totalStoreys: 4, totalM: 16.5, floorHeightM: 3 }));
        // Every building drawn at the stated metres, not at the storeys times the storey height.
        expect(metres.map(feature => [feature.properties.sourceBuildingId, feature.properties.existingHeight, feature.properties.height]))
            .toEqual([['low', 6, 16.5], ['unknown', null, 16.5]]);
    });

    it('leaves out a building already at or above the total height, and draws one of unknown height at it', () => {
        const total = settings({ limit: 'total', totalUnit: 'storeys', totalStoreys: 4, floorHeightM: 3 });
        const footprints = [{ id: 'below', height_m: 11.9, geometry: site }, { id: 'at', height_m: 12, geometry: site },
            { id: 'above', floors: 5, geometry: site }, { id: 'unknown', height_m: null, geometry: site }];
        expect(Raised.raise(footprints, total).map(feature => [feature.properties.sourceBuildingId, feature.properties.height]))
            .toEqual([['below', 12], ['unknown', 12]]);
        expect(Raised.leftOut(footprints, total)).toEqual([{ id: 'at', reason: 'at-limit' }, { id: 'above', reason: 'at-limit' }]);
        expect(Raised.proposedHeightOf(footprints[1], total)).toEqual({ existingH: 12, proposedH: null, leftOut: 'at-limit' });
        expect(Raised.proposedHeightOf(footprints[3], total)).toEqual({ existingH: null, proposedH: 12, leftOut: null });
        // Stated in metres, the same comparison: 12 m against an 11.9 m building is growth, against 12 m is not.
        const metres = settings({ limit: 'total', totalUnit: 'metres', totalM: 12 });
        expect(Raised.leftOut(footprints.slice(0, 2), metres)).toEqual([{ id: 'at', reason: 'at-limit' }]);
    });

    it('recognises a Growth rule by its saved parameters or by its design\'s typology', () => {
        expect(Raised.TYPOLOGY).toBe('growth');
        expect(Raised.isGrowth(Raised.parameters(settings()))).toBe(true);
        expect(Raised.isGrowth({ buildingProposal: { typologyType: 'growth', parameters: {} } })).toBe(true);
        expect(Raised.isGrowth({ building_proposal: { typologyType: 'growth' } })).toBe(true);
        expect(Raised.isGrowth({ buildingProposal: { typologyType: 'other', parameters: { typology: 'growth' } } })).toBe(true);
        expect(Raised.isGrowth({ buildingProposal: { typologyType: 'block', parameters: { typology: 'block' } } })).toBe(false);
        expect(Raised.isGrowth({ typology: 'block' })).toBe(false);
        expect(Raised.isGrowth(null)).toBe(false);
        expect(Raised.isGrowth('growth')).toBe(false);
    });

    it('reads saved parameters back as settings, defaults standing in for values the rule does not allow', () => {
        const saved = { limit: 'added', totalUnit: 'metres', totalStoreys: 8, totalM: 30.5, addedStoreys: 2, floorHeightM: 3, roof: 'pitched' };
        expect(Raised.settingsOf({ ...saved, typology: 'growth', kind: 'max' })).toEqual(saved);
        expect(Raised.settingsOf({ limit: 'taller', totalUnit: 'feet', totalStoreys: 21, totalM: 2, addedStoreys: 1.5, floorHeightM: 6, roof: 'gabled' }))
            .toEqual({ ...Raised.DEFAULTS });
        expect(Raised.settingsOf({ totalStoreys: 4.5, totalM: '20', addedStoreys: -1, floorHeightM: NaN })).toEqual({ ...Raised.DEFAULTS });
        expect(Raised.settingsOf(undefined)).toEqual({ ...Raised.DEFAULTS });
        expect(Raised.DEFAULTS).toEqual({ limit: 'total', totalUnit: 'storeys', totalStoreys: 6, totalM: 21, addedStoreys: 1, floorHeightM: 3.5, roof: 'flat' });
        // The edges of each range are allowed.
        expect(Raised.settingsOf({ totalStoreys: 20, totalM: 100, addedStoreys: 0, floorHeightM: 2.5 }))
            .toMatchObject({ totalStoreys: 20, totalM: 100, addedStoreys: 0, floorHeightM: 2.5 });
    });

    it('keeps the chosen buildings, in the order the sources list them', () => {
        const footprints = [{ id: 'osm:1' }, { id: 'osm:2' }, { id: 'osm:3' }];
        expect(Raised.chosen(footprints, ['osm:3', 'osm:1'])).toEqual([{ id: 'osm:1' }, { id: 'osm:3' }]);
        expect(Raised.chosen(footprints, ['osm:9'])).toEqual([]);
        expect(Raised.chosen(footprints, null)).toEqual([]);
    });

    it('makes the site of chosen buildings their footprints together', () => {
        const one = square(16, 45, 0.0001).geometry, two = square(16.0002, 45, 0.0001).geometry;
        const calls = [];
        const union = features => { calls.push(features); return { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: [one.coordinates, two.coordinates] } }; };
        // One building: its own footprint, no union needed.
        expect(Raised.siteOf([{ id: 'a', geometry: one }], union)).toEqual(one);
        expect(calls).toEqual([]);
        // Several: the caller's union of their footprints, as geometry.
        expect(Raised.siteOf([{ id: 'a', geometry: one }, { id: 'b', geometry: two }], union))
            .toEqual({ type: 'MultiPolygon', coordinates: [one.coordinates, two.coordinates] });
        expect(calls).toEqual([[{ type: 'Feature', properties: {}, geometry: one }, { type: 'Feature', properties: {}, geometry: two }]]);
        expect(Raised.siteOf([], union)).toBe(null);
    });

    it('groups the buildings by the parcel holding most of each, the largest its main building', () => {
        const west = { id: 'P1', feature: square(16, 45, 0.001) }, east = { id: 'P2', feature: square(16.001, 45, 0.001) },
            empty = { id: 'P3', feature: square(16.002, 45, 0.001) };
        const footprints = [
            { id: 'osm:shed', geometry: square(16.0001, 45.0001, 0.0001).geometry },
            { id: 'osm:house', geometry: square(16.0003, 45.0003, 0.0003).geometry },
            // Mostly on P2, a little over the boundary into P1.
            { id: 'osm:straddle', geometry: square(16.0009, 45.0001, 0.0004).geometry }
        ];
        const groups = Raised.byParcel([west, east, empty], footprints, turf);
        expect(groups.map(group => [group.parcelId, group.buildings.map(building => [building.id, building.main])])).toEqual([
            ['P1', [['osm:house', true], ['osm:shed', false]]],
            ['P2', [['osm:straddle', true]]]
        ]);
        expect(groups[0].buildings[0].areaM2).toBeCloseTo(turf.area(footprints[1].geometry), 6);
        expect(Raised.mainIds(groups)).toEqual(['osm:house', 'osm:straddle']);
        expect(Raised.needsChoice(groups)).toBe(true);
        expect(Raised.needsChoice([groups[1]])).toBe(false);
        expect(Raised.needsChoice([])).toBe(false);
    });
});
