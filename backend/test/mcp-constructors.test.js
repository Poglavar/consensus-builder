// Check typed MCP construction against the shared app geometry and retained constraints.
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { buildTypedDesign, existingOutsideSite, validateTrackDesign } from '../agents/mcp-constructors.js';
import { appTurf as turf, constructorRuntime, intentDesign, intentEditing, corridorRuntime } from '../agents/mcp-geometry.js';
import { cidOfObject } from '../cid.js';
const require = createRequire(import.meta.url);
const metricFrame = require('../../frontend/js/metric-frame.js');
const DesignRecord = require('../../frontend/js/design-record.js');
const { localDesignFromRow } = require('../../frontend/js/proposals/design-sync.js');
const site = { type: 'Polygon', coordinates: [[[15,45],[15.002,45],[15.002,45.002],[15,45.002],[15,45]]] };
const parcel = { type: 'Feature', id: 'A', properties: { parcelId: 'A' }, geometry: site };
const common = { kind: 'building', site, city: 'london', floors: 4, authoredAt: '2026-01-01T00:00:00.000Z' };
const options = { parcels: [parcel] };
const rowParcels = [
    { ...parcel, geometry: { type:'Polygon', coordinates:[[[15,45],[15.001,45],[15.001,45.002],[15,45.002],[15,45]]] } },
    { ...parcel, id:'B', properties:{parcelId:'B'}, geometry: { type:'Polygon', coordinates:[[[15.001,45],[15.002,45],[15.002,45.002],[15.001,45.002],[15.001,45]]] } }
];
const rowOptions = { parcels: rowParcels };
const track = () => buildTypedDesign({ kind: 'track', points: [[15,45],[15.002,45]], gauge: 1000, speed: 80, authoredAt: common.authoredAt });
describe('MCP shared construction generators', () => {
    it.each([['freeform','single'],['block','buildings'],['row','row'],['detached','parcelBased']])('creates %s as its actual canonical typology', (typology, goal) => {
        const selected = typology === 'row' ? rowOptions : options;
        const design = buildTypedDesign({ ...common, typology }, selected);
        expect(design.goal).toBe(goal);
        expect(design.schema).toBe('design/v1');
        expect(design.geometry.buildings.length).toBeGreaterThan(0);
        expect(buildTypedDesign({ ...common, typology }, selected)).toEqual(design);
        for (const building of design.geometry.buildings) expect(turf.booleanWithin(building, parcel)).toBe(true);
    });
    it.each([['block', options], ['row', rowOptions], ['detached', options]])('carries balconies and a slanted roof on every %s building', (typology, selected) => {
        const design = buildTypedDesign({ ...common, typology, balconyDepthM: 2, roof: 'pitched' }, selected);
        for (const building of design.geometry.buildings) expect(building.properties.urbanRule).toMatchObject({ balconyDepthM: 2, roof: 'pitched' });
        expect(() => buildTypedDesign({ ...common, typology, roof: 'gabled' }, selected)).toThrow(/flat, pitched, mansard or mansard-low/);
        const mansard = buildTypedDesign({ ...common, typology, roof: 'mansard' }, selected);
        for (const building of mansard.geometry.buildings) expect(building.properties.urbanRule.roof).toBe('mansard');
        expect(() => buildTypedDesign({ ...common, typology, balconyDepthM: 6 }, selected)).toThrow(/balconyDepthM/);
    });
    it('keeps a rule design\'s use on its rule: a Block automatic unless stated, Row and Detached housing', () => {
        const uses = (typology, selected, extra = {}) => buildTypedDesign({ ...common, typology, ...extra }, selected).geometry.buildings
            .map(building => [building.properties.urbanRule.use ?? null, building.properties.use ?? null]);
        expect(new Set(uses('block', options).map(String))).toEqual(new Set([String([null, null])]));
        expect(new Set(uses('row', rowOptions).map(String))).toEqual(new Set([String(['residential', null])]));
        expect(new Set(uses('detached', options, { use: 'Offices' }).map(String))).toEqual(new Set([String(['office', null])]));
        expect(() => buildTypedDesign({ ...common, typology: 'block', use: 'spaceport' }, options)).toThrow(/Choose a building use/);
        // set_use moves it on the rule, for all buildings; a Block may go back to automatic.
        const block = buildTypedDesign({ ...common, typology: 'block', use: 'mixed' }, options);
        const edited = structuredClone(block);
        intentEditing.buildings(edited, { type: 'set_use', value: 'public' }, turf);
        expect(edited.geometry.buildings.every(b => b.properties.urbanRule.use === 'public' && !('use' in b.properties))).toBe(true);
        expect(edited.buildingProposal.parameters.rule.use).toBe('public');
        expect(edited.geometry.ruleMassing.properties.urbanRule.use).toBe('public');
        intentEditing.buildings(edited, { type: 'set_use', value: 'automatic' }, turf);
        expect(edited.buildingProposal.parameters.rule.use).toBeUndefined();
        expect(() => intentEditing.buildings(structuredClone(block), { type: 'set_use', value: 'office', buildingIndex: 0 }, turf)).toThrow(/rule|massing/);
        const row = buildTypedDesign({ ...common, typology: 'row' }, rowOptions);
        expect(() => intentEditing.buildings(structuredClone(row), { type: 'set_use', value: 'automatic' }, turf)).toThrow(/Supply a building use/);
    });
    it('derives freeform floors from an explicit height when floors are omitted', () => {
        const design = buildTypedDesign({ kind: 'building', typology: 'freeform', site, height: 21 }, options);
        expect(design.geometry.buildings[0].properties).toMatchObject({ floors: 7, height: 21 });
    });
    it('rotates the coverage-derived body at construction instead of only recording rotation metadata', () => {
        const parcels = [];
        for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
            const west = 15 + x * 0.0002, south = 45 + y * 0.0002;
            parcels.push([[[west, south], [west + 0.0001, south], [west + 0.0001, south + 0.0001], [west, south + 0.0001], [west, south]]]);
        }
        const site16 = { type: 'MultiPolygon', coordinates: parcels };
        const baseline = buildTypedDesign({ kind: 'building', typology: 'freeform', site: site16, coverage: 0.4 }, options);
        const rotated = buildTypedDesign({ kind: 'building', typology: 'freeform', site: site16, coverage: 0.4, rotationDegrees: 35 }, options);
        const rotatedBaseline = constructorRuntime.singleBuilding.rotateGeometry(baseline.geometry.buildings[0].geometry, 35);
        expect(rotated.geometry.buildings[0].geometry).toEqual(turf.intersect({ type: 'Feature', properties: {}, geometry: site16 }, { type: 'Feature', properties: {}, geometry: rotatedBaseline }).geometry);
        expect(constructorRuntime.singleBuilding.footprintWithinBoundary(rotated.geometry.buildings[0], { type: 'Feature', properties: {}, geometry: site16 }, turf)).toBe(true);
        expect(rotated.geometry.buildings[0].properties.rotation).toBe(35);
        const body = rotated.geometry.buildings[0].geometry;
        expect(rotated.site).toEqual(body);
        expect(rotated.geometry.landTake).toEqual(body);
        expect(turf.area({ type: 'Feature', properties: {}, geometry: rotated.site })).toBeLessThan(turf.area({ type: 'Feature', properties: {}, geometry: site16 }));
    });
    it('uses the final explicit rotated and offset footprint as freeform site and land take', () => {
        const [lng, lat] = turf.pointOnFeature(parcel).geometry.coordinates;
        const footprint = { type: 'Polygon', coordinates: [constructorRuntime.singleBuilding.buildRectangleRing({ lng, lat }, { widthM: 8, lengthM: 18 })] };
        const design = buildTypedDesign({ kind: 'building', typology: 'freeform', site, footprint, rotationDegrees: 25, offsetEastM: 12, offsetNorthM: -4 }, options);
        const body = design.geometry.buildings[0].geometry;
        expect(design.site).toEqual(body);
        expect(design.geometry.landTake).toEqual(body);
        expect(turf.area({ type: 'Feature', properties: {}, geometry: design.site })).toBeLessThan(turf.area(parcel));
    });
    it('moves and rotates a footprint-only draft with its site, while a larger authored take stays anchored', () => {
        const draft = buildTypedDesign({ kind: 'building', typology: 'freeform', site, coverage: 0.2 }, options);
        const moved = intentDesign.modify(draft, [{ type: 'move', eastM: 30, northM: 10 }], { turf });
        expect(moved.site).toEqual(moved.geometry.buildings[0].geometry);
        expect(moved.geometry.landTake).toEqual(moved.geometry.buildings[0].geometry);
        expect(moved.site).not.toEqual(draft.site);
        const rotated = intentDesign.modify(moved, [{ type: 'rotate', degrees: 35 }], { turf });
        expect(rotated.site).toEqual(rotated.geometry.buildings[0].geometry);
        expect(rotated.geometry.landTake).toEqual(rotated.geometry.buildings[0].geometry);

        const authoredTake = structuredClone(draft);
        authoredTake.site = structuredClone(site);
        authoredTake.geometry.landTake = turf.feature(structuredClone(site));
        const before = structuredClone(authoredTake);
        const within = intentDesign.modify(authoredTake, [{ type: 'move', eastM: 10, northM: 0 }], { turf });
        expect(within.site).toEqual(site);
        expect(within.geometry.landTake).toEqual(turf.feature(site));
        expect(() => intentDesign.modify(authoredTake, [{ type: 'move', eastM: 100, northM: 0 }], { turf })).toThrow(/outside its site/);
        expect(authoredTake).toEqual(before);
    });
    it.each(['park', 'square', 'lake'])('moves a %s site, body and authored features together on repeated typed moves', kind => {
        const design = intentDesign.build({ kind: 'space', spaceKind: kind, site, authoredAt: common.authoredAt }, { turf });
        design.structureProposal.decorationDesign = {
            trees: [{ coordinate: [15.0005, 45.0005], kind: 'broadleaf', heightM: 8 }],
            paths: [[[15.0004, 45.0004], [15.0006, 45.0006]]],
            benches: [{ coordinate: [15.0007, 45.0007], bearing: 37 }],
            ...(kind === 'park' ? { enclosures: [{ fence: 'iron', use: 'play', ring: [[15.0008,45.0008],[15.0012,45.0008],[15.0012,45.0012],[15.0008,45.0012],[15.0008,45.0008]], gates: [[15.001,45.0008]] }] } : {})
        };
        design.structureProposal.center = [15.001, 45.001];
        design.structureProposal.pathPoints = [[15.0003, 45.0003], [15.0008, 45.0008]];
        const before = structuredClone(design);
        const moveCoordinates = constructorRuntime.singleBuilding.moveCoordinateCollection;
        const from = constructorRuntime.singleBuilding.geometryCenter(design.structureProposal.geometry);
        const targetFor = (origin, eastM, northM) => {
            const frame = metricFrame.frameFor([[origin.lng, origin.lat]]), xy = frame.toMetric([origin.lng, origin.lat]);
            const point = frame.toLngLat([xy[0] + eastM, xy[1] + northM]);
            return { lng: point[0], lat: point[1] };
        };
        const expectedFirst = moveCoordinates(design.site.coordinates[0][0], from, targetFor(from, 12, 6));
        const moved = intentDesign.modify(design, [{ type: 'move', eastM: 12, northM: 6 }], { turf });
        expect(moved.site).toEqual(moved.structureProposal.geometry);
        expect(moved.site.coordinates[0][0]).toEqual(expectedFirst);
        expect(moved.structureProposal.decorationDesign.trees[0].coordinate).toEqual(moveCoordinates(before.structureProposal.decorationDesign.trees[0].coordinate, from,
            targetFor(from, 12, 6)));
        expect(moved.structureProposal.decorationDesign.benches[0].bearing).toBe(37);
        if (kind === 'park') {
            expect(moved.structureProposal.decorationDesign.enclosures[0].ring).toEqual(moveCoordinates(before.structureProposal.decorationDesign.enclosures[0].ring, from, targetFor(from, 12, 6)));
            expect(moved.structureProposal.decorationDesign.enclosures[0].gates).toEqual(moveCoordinates(before.structureProposal.decorationDesign.enclosures[0].gates, from, targetFor(from, 12, 6)));
        }
        expect(moved.structureProposal.center).not.toEqual(before.structureProposal.center);
        expect(moved.structureProposal.pathPoints).not.toEqual(before.structureProposal.pathPoints);
        const twice = intentDesign.modify(moved, [{ type: 'move', eastM: -4, northM: 3 }], { turf });
        expect(twice.site).toEqual(twice.structureProposal.geometry);
        expect(twice.structureProposal.decorationDesign.paths[0][0]).toEqual(moveCoordinates(moved.structureProposal.decorationDesign.paths[0][0],
            constructorRuntime.singleBuilding.geometryCenter(moved.site), targetFor(constructorRuntime.singleBuilding.geometryCenter(moved.site), -4, 3)));
        expect(design).toEqual(before);
        expect(() => intentDesign.modify(design, [{ type: 'move', eastM: 101, northM: 0 }], { turf })).toThrow(/100 metres/);
    });
    it('keeps attached stations out of free-space movement', () => {
        expect(() => intentEditing.moveSpace({ goal: 'station', structureProposal: { kind: 'station', attachment: { corridorId: 'corridor-a' } } },
            { type: 'move', eastM: 5, northM: 0 }, turf)).toThrow(/stays on its corridor/);
    });
    it('uses app editor defaults for Block, Row and Freeform starting geometry', () => {
        const block = buildTypedDesign({ kind: 'building', typology: 'block', site }, options);
        expect(block.buildingProposal.parameters).toMatchObject({ height: 17.5, width: 15, setback: 2, rule: { kind: 'exact', minPlotAreaM2: 50 } });
        const row = buildTypedDesign({ kind: 'building', typology: 'row', site }, rowOptions);
        const dimensions = constructorRuntime.buildingRules.createRowPlacement().calculate({ site: parcel, parcels: rowParcels.map(feature => ({feature})) });
        expect(row.buildingProposal.parameters).toMatchObject({ length: dimensions.maxLength, width: dimensions.maxLength/2, height: 12, rule: { kind: 'exact', minPlotAreaM2: 50 } });
        const freeform = buildTypedDesign({ kind: 'building', typology: 'freeform', site }, options);
        const [lng, lat] = turf.pointOnFeature(parcel).geometry.coordinates;
        expect(freeform.geometry.buildings[0].geometry.coordinates[0]).toEqual(constructorRuntime.singleBuilding.buildRectangleRing({lng,lat},{widthM:20,lengthM:20}));
        expect(freeform.site).toEqual(freeform.geometry.buildings[0].geometry);
        expect(freeform.geometry.landTake).toEqual(freeform.geometry.buildings[0].geometry);
        expect(turf.area({ type: 'Feature', properties: {}, geometry: freeform.site })).toBeLessThan(turf.area(parcel));
        expect(freeform.geometry.buildings[0].properties.height).toBe(10);
    });
    it('uses the shared Block ring and Row chamfer generators without alternate massing', () => {
        const block = buildTypedDesign({ ...common, typology: 'block', setbackM: 4, depthM: 9 }, options);
        const ring = constructorRuntime.buildingRules.blockRingOutline(parcel, parcel, { setback: 4, width: 9, simplifyM: 0 });
        expect(block.geometry.ruleMassing.geometry.coordinates[0]).toEqual(ring.outer.geometry.coordinates[0]);
        expect(block.geometry.ruleMassing.geometry.coordinates).toHaveLength(2);
        const row = buildTypedDesign({ ...common, typology: 'row', lengthM: 45, depthM: 14, chamferM: 2, rotationDegrees: 12 }, rowOptions);
        const generated = constructorRuntime.buildingRules.rowFootprint({ site: parcel, parcels: rowParcels.map(feature => ({feature})) }, { lengthM:45,depthM:14,chamferM:2,rotationRadians:12*Math.PI/180,height:12 });
        expect(row.geometry.ruleMassing.geometry).toEqual(generated.feature.geometry);
        expect(row.geometry.ruleMassing.geometry.coordinates[0]).toHaveLength(9);
    });
    it('auto-fits Rows inside irregular and small sites using the editor search while preserving explicit dimensions', () => {
        const origin = [15,45], mx = 1/(111320*Math.cos(Math.PI/4)), my = 1/110540;
        const make = points => ({type:'Polygon',coordinates:[points.map(([x,y])=>[origin[0]+x*mx,origin[1]+y*my])]});
        for (const geometry of [make([[0,0],[60,0],[60,12],[12,12],[12,60],[0,60],[0,0]]), make([[0,0],[12,0],[12,12],[0,12],[0,0]])]) {
            const source = { ...parcel, geometry }, params = {kind:'building',typology:'row',site:geometry,minPlotAreaM2:0};
            const plots = constructorRuntime.sitePlots.cutPlots(geometry, {plotWidthM:7,turf});
            const generated = buildTypedDesign(params);
            expect(constructorRuntime.singleBuilding.footprintWithinBoundary(generated.geometry.ruleMassing || generated.geometry.buildings[0],source,turf)).toBe(true);
            expect(generated.buildingProposal.parameters.length).toBeGreaterThan(4);
            const runtime = constructorRuntime.buildingRules.createRowPlacement();
            const dimensions = runtime.calculate({site:source,parcels:plots.map(feature => ({feature}))});
            expect(generated.buildingProposal.parameters.length).toBeCloseTo(dimensions.maxLength);
            const exact = buildTypedDesign({...params,lengthM:8,depthM:4});
            expect(exact.buildingProposal.parameters).toMatchObject({length:8,width:4});
            expect(() => buildTypedDesign({...params,lengthM:400,depthM:100})).toThrow(/does not fit/);
        }
    });
    it('requires two distinct selected parcels for Row and allows an outline cut into plots', () => {
        const intent = { ...common, typology:'row' };
        expect(() => buildTypedDesign(intent, options)).toThrow(/at least two selected parcels/);
        expect(() => buildTypedDesign(intent, { parcels:[parcel, parcel] })).toThrow(/at least two selected parcels/);
        expect(buildTypedDesign(intent, rowOptions).goal).toBe('row');
        expect(buildTypedDesign(intent).goal).toBe('row');
    });
    it('applies typed Block gaps, wings and chamfer through the shared editor shaping path', () => {
        const args={kind:'building',typology:'block',site};
        const baseline=buildTypedDesign(args,options);
        const gap=buildTypedDesign({...args,gapPositions:[0.15],gapWidthM:7},options);
        const wing=buildTypedDesign({...args,wingPositions:[0.15],wingLengthM:20},options);
        const combined=buildTypedDesign({...args,gapPositions:[0.15],gapWidthM:7,wingPositions:[0.65],wingLengthM:20,chamferM:1},options);
        expect(turf.area(gap.geometry.ruleMassing)).toBeLessThan(turf.area(baseline.geometry.ruleMassing));
        expect(turf.area(wing.geometry.ruleMassing)).toBeGreaterThan(turf.area(baseline.geometry.ruleMassing));
        expect(combined.buildingProposal.parameters).toMatchObject({gaps:[0.15],gapWidth:7,wings:[0.65],wingLength:20,chamfer:1});
        const ring=constructorRuntime.buildingRules.blockRingOutline(parcel,parcel,{setback:2,width:15,simplifyM:0});
        const shared=constructorRuntime.buildingRules.blockMassingFromRing(ring,parcel,{width:ring.widthAchieved,setback:2,height:17.5,gapPositions:[0.15],gapWidthM:7,wingPositions:[0.65],wingLengthM:20,chamferM:1});
        expect(combined.geometry.ruleMassing.geometry).toEqual(shared.geometry);
        expect(() => buildTypedDesign({...args,gapPositions:[1.5]},options)).toThrow(/fractions/);
    });
    it('drafts a detached rule with the app editor\'s yards and caps, measured from the street', () => {
        // The site is ~156 × 222 m; a street runs along its south edge.
        const street = { type: 'Feature', properties: { name: 'South street' }, geometry: { type: 'LineString', coordinates: [[14.999, 44.99995], [15.003, 44.99995]] } };
        const plotM2 = turf.area(site);
        const design = buildTypedDesign({ ...common, typology: 'detached', setbackM: 4, frontSetbackM: 10, rearSetbackM: 6, coverage: 0.3,
            maxFloorAreaRatio: 0.9, maxHeightM: 10, minFrontageM: 20, streets: [street] }, options);
        const [building] = design.geometry.buildings;
        expect(building.properties.urbanRule).toMatchObject({ minDistance: 4, frontSetbackM: 10, rearSetbackM: 6, maxCoverage: 0.3,
            maxFloorAreaRatio: 0.9, maxHeightM: 10, minFrontageM: 20, maxFloors: 3 });
        expect(building.properties.frontage).toEqual({ edgeIndex: 0, basis: 'street' });
        expect(building.properties.floors).toBe(3);
        // Coverage 0.3 × plot, and 0.9 × plot spread over 3 floors (0.3 × plot): the same ground floor.
        expect(turf.area(building)).toBeLessThanOrEqual(0.3 * plotM2 + 0.01);
        expect(turf.area(building)).toBeGreaterThan(0.29 * plotM2);
        expect(() => buildTypedDesign({ ...common, typology: 'detached', coverage: 1.5 }, options)).toThrow(/coverage/);
        expect(() => buildTypedDesign({ ...common, typology: 'detached', minFrontageM: 1000, streets: [street] }, options)).toThrow(/No source parcel/);
    });
    it('builds a detached rule only inside the authored site, not on the rest of a large parcel', () => {
        // A 40 × 40 m site in the corner of the ~156 × 222 m parcel.
        const small = { type: 'Polygon', coordinates: [[[15, 45], [15.0005, 45], [15.0005, 45.00036], [15, 45.00036], [15, 45]]] };
        const design = buildTypedDesign({ ...common, site: small, typology: 'detached', setbackM: 3 }, options);
        expect(design.site).toEqual(small);
        expect(design.geometry.buildings).toHaveLength(1);
        const [building] = design.geometry.buildings;
        expect(turf.booleanWithin(building, turf.feature(small))).toBe(true);
        expect(turf.area(building)).toBeLessThan(turf.area(turf.feature(small)));
        // The parcel inside the site is the plot, exactly as the rule evaluates it on the map.
        const plot = { ...parcel, geometry: turf.intersect(parcel, turf.feature(small)).geometry };
        const rule = design.buildingProposal.parameters.rule;
        expect(turf.area(building)).toBeCloseTo(turf.area(constructorRuntime.rules.evaluateParcel(plot, rule,
            { turf, largestPolygon: constructorRuntime.footprints.toSingleLargestPolygon }).envelope), 1);
        // A site that is the parcels' union leaves each parcel whole, as a parcel selection does.
        const whole = buildTypedDesign({ ...common, typology: 'detached', setbackM: 3 }, options);
        expect(whole.geometry.buildings[0].geometry).toEqual(constructorRuntime.rules.evaluateParcel(parcel, rule,
            { turf, largestPolygon: constructorRuntime.footprints.toSingleLargestPolygon }).envelope.geometry);
        // A parcel the site does not reach is excluded and named.
        const away = { type: 'Feature', id: 'Far', properties: { parcelId: 'Far' }, geometry: { type: 'Polygon', coordinates: [[[15.01, 45], [15.011, 45], [15.011, 45.001], [15.01, 45.001], [15.01, 45]]] } };
        expect(buildTypedDesign({ ...common, site: small, typology: 'detached' }, { parcels: [parcel, away] }).geometry.buildings).toHaveLength(1);
        let refusal = null;
        try { buildTypedDesign({ ...common, site: small, typology: 'detached' }, { parcels: [away] }); } catch (error) { refusal = error; }
        expect(refusal).toMatchObject({ code: 'building-rule-no-room', constraints: { excluded: [{ parcelId: 'Far', status: 'outside-site' }] } });
    });
    it('cuts a site without parcels into detached plots along the street it faces, as the site tool does', () => {
        // The ~156 × 222 m site with a street along its south edge (not its longest edge).
        const street = { type: 'Feature', properties: { name: 'South street' }, geometry: { type: 'LineString', coordinates: [[14.999, 44.99995], [15.003, 44.99995]] } };
        const design = buildTypedDesign({ ...common, typology: 'detached', setbackM: 3, streets: [street] });
        const { sitePlots } = constructorRuntime;
        const frontage = sitePlots.frontageFromStreets(site, [street], { turf });
        expect(frontage.basis).toBe('street');
        const plots = sitePlots.cutPlots(site, { frontageEdgeIndex: frontage.frontageEdgeIndex, plotWidthM: sitePlots.DETACHED_PLOT_WIDTH_M, turf });
        expect(plots.length).toBeGreaterThan(1);
        expect(design.goal).toBe('parcelBased');
        expect(design.geometry.buildings).toHaveLength(plots.length);
        design.geometry.buildings.forEach((building, index) => {
            expect(turf.booleanWithin(building, plots[index])).toBe(true);
            expect(turf.booleanWithin(building, turf.feature(site))).toBe(true);
        });
        // Without streets the plots are cut along the longest edge, the site tool's default.
        const longest = buildTypedDesign({ ...common, typology: 'detached', setbackM: 3 });
        expect(longest.geometry.buildings).toHaveLength(sitePlots.cutPlots(site, { plotWidthM: sitePlots.DETACHED_PLOT_WIDTH_M, turf }).length);
    });
    it('builds a Block on a site without parcels on the whole site as one superparcel, as the site tool does', () => {
        const { sitePlots } = constructorRuntime;
        const superparcel = sitePlots.siteSuperparcel(site, { turf });
        const design = buildTypedDesign({ ...common, typology: 'block', setbackM: 4, depthM: 9, ruleKind: 'range', minHeightM: 6 });
        // The same Block the editor builds on the site tool's one design parcel, the site itself.
        expect(design).toEqual(buildTypedDesign({ ...common, typology: 'block', setbackM: 4, depthM: 9, ruleKind: 'range', minHeightM: 6 }, { parcels: [superparcel] }));
        expect(design.goal).toBe('buildings');
        expect(design.site).toEqual(site);
        const ring = constructorRuntime.buildingRules.blockRingOutline(superparcel, superparcel, { setback: 4, width: 9, simplifyM: 0 });
        expect(design.geometry.ruleMassing.geometry.coordinates[0]).toEqual(ring.outer.geometry.coordinates[0]);
        expect(design.geometry.buildings).toHaveLength(1);
        expect(turf.booleanWithin(design.geometry.buildings[0], turf.feature(site))).toBe(true);
        // With parcels it builds one piece per parcel, as before.
        expect(buildTypedDesign({ ...common, typology: 'block', setbackM: 4, depthM: 9 }, rowOptions).geometry.buildings).toHaveLength(2);
    });
    it('accepts a site over one square kilometre, as the map\'s site tool sets no size limit', () => {
        // About 1.6 × 1.3 km: 2.1 km². The server's binding (invalid-site, too-many-parcels) is the limit.
        const large = { type: 'Polygon', coordinates: [[[15, 45], [15.02, 45], [15.02, 45.012], [15, 45.012], [15, 45]]] };
        const largeParcel = { type: 'Feature', id: 'L', properties: { parcelId: 'L' }, geometry: large };
        expect(turf.area(turf.feature(large))).toBeGreaterThan(2_000_000);
        const freeform = buildTypedDesign({ ...common, site: large, typology: 'freeform' }, { parcels: [largeParcel] });
        expect(freeform.geometry.buildings).toHaveLength(1);
        const block = buildTypedDesign({ ...common, site: large, typology: 'block' }, { parcels: [largeParcel] });
        expect(block.site).toEqual(large);
        const park = intentDesign.build({ kind: 'space', spaceKind: 'park', site: large, city: 'london', authoredAt: common.authoredAt }, { turf });
        expect(park.site).toEqual(large);
        expect(() => intentDesign.build({ kind: 'space', spaceKind: 'park', site: { type: 'Polygon', coordinates: [[[15, 86], [15.01, 86], [15.01, 86.01], [15, 86]]] } }, { turf })).toThrow(/latitudes/);
    });
    it('refuses a detached rule edit that adds or changes a limit without new envelope geometry', () => {
        const design = buildTypedDesign({ ...common, typology: 'detached' }, options);
        const edit = rule => {
            const record = structuredClone(design);
            record.buildingProposal.parameters.rule = rule;
            return () => intentEditing.reconcile(record, design, [{ op: 'replace', path: '/buildingProposal/parameters/rule', value: rule }], turf);
        };
        const rule = design.geometry.buildings[0].properties.urbanRule;
        expect(edit({ ...rule, maxCoverage: 0.3 })).toThrow(/rule.maxCoverage requires edited envelope geometry/);
        expect(edit({ ...rule, frontSetbackM: 6 })).toThrow(/rule.frontSetbackM requires edited envelope geometry/);
        expect(edit({ ...rule, roof: 'pitched' })).not.toThrow();
        expect(edit({ ...rule, use: 'office' })).not.toThrow();
        expect(edit({ ...rule, use: 'spaceport' })).toThrow(/Rule field use/);
        // A raw rule patch may state the Access too, as the editor's Access select does.
        expect(edit({ ...rule, access: 'corridor' })).not.toThrow();
        expect(edit({ ...rule, access: 'gallery' })).toThrow(/Rule field access/);
    });
    it('drafts and edits a building\'s Access as the editors do: on a rule for all its buildings, else on the building', () => {
        const block = buildTypedDesign({ ...common, typology: 'block', access: 'corridor' }, options);
        expect(block.geometry.buildings.every(b => b.properties.urbanRule.access === 'corridor' && !('access' in b.properties))).toBe(true);
        expect(block.buildingProposal.parameters.rule.access).toBe('corridor');
        expect(() => buildTypedDesign({ ...common, typology: 'block', access: 'gallery' }, options)).toThrow(/Choose an access/);
        expect(buildTypedDesign({ ...common, typology: 'row' }, rowOptions).geometry.buildings.every(b => !('access' in b.properties.urbanRule))).toBe(true);
        // set_access moves it on the rule, the Block massing with it; a building index is refused.
        const edited = structuredClone(block);
        intentEditing.buildings(edited, { type: 'set_access', value: 'point' }, turf);
        expect(edited.geometry.buildings.every(b => b.properties.urbanRule.access === 'point')).toBe(true);
        expect(edited.buildingProposal.parameters.rule.access).toBe('point');
        expect(edited.geometry.ruleMassing.properties.urbanRule.access).toBe('point');
        intentEditing.buildings(edited, { type: 'set_access', value: 'auto' }, turf);
        expect(edited.buildingProposal.parameters.rule.access).toBeUndefined();
        expect(() => intentEditing.buildings(structuredClone(block), { type: 'set_access', value: 'point', buildingIndex: 0 }, turf)).toThrow(/rule|massing/);
        // A Freeform draft keeps it on its building, and the typed modify path reaches the same edit.
        const freeform = buildTypedDesign({ ...common, typology: 'freeform', access: 'point' }, options);
        expect(freeform.geometry.buildings[0].properties.access).toBe('point');
        expect(buildTypedDesign({ ...common, typology: 'freeform' }, options).geometry.buildings[0].properties.access).toBeUndefined();
        const modified = intentDesign.modify(freeform, [{ type: 'set_access', value: 'corridor' }], { turf });
        expect(modified.geometry.buildings[0].properties.access).toBe('corridor');
    });
    it('uses exact source identities and keeps detached exclusions visible in errors', () => {
        expect(() => buildTypedDesign({ ...common, typology: 'block', minPlotAreaM2: 100000 }, options)).toThrow(/No source parcel/);
        expect(() => buildTypedDesign({ ...common, typology: 'block', minPlotAreaM2: 100000 })).toThrow(/The site cannot satisfy/);
        expect(() => buildTypedDesign({ ...common, typology: 'detached', minPlotAreaM2: 100000 }, options)).toThrow(/No source parcel/);
        const design = buildTypedDesign({ ...common, typology:'detached', setbackM:5, ruleKind:'range', minFloors:2 },options);
        const rule = design.buildingProposal.parameters.rule;
        expect(design.geometry.buildings[0].geometry).toEqual(constructorRuntime.rules.evaluateParcel(parcel,rule,{turf,largestPolygon:constructorRuntime.footprints.toSingleLargestPolygon}).envelope.geometry);
        expect(design.geometry.buildings[0].properties).not.toHaveProperty('parcelId');
    });
    it('creates metre-gauge tracks and retains speed/radius/cross-section through modifications', () => {
        const original = track();
        const revised = intentDesign.modify(original, [{ type:'shift',metres:4,toward:'north' }],{turf});
        expect(revised.roadProposal.definition.metadata).toMatchObject({trackSpeed:80,trackMinRadius:500,isTrack:true});
        expect(corridorRuntime.osm.toView(revised.roadProposal.definition).profile.strips[0]).toMatchObject({type:'rail',gauge:1000,width:2.75});
        expect(() => validateTrackDesign(revised, original)).not.toThrow();
        const missing = structuredClone(revised); delete missing.roadProposal.definition.metadata;
        expect(() => validateTrackDesign(missing, original)).toThrow(/Retain/);
        expect(() => buildTypedDesign({kind:'track',points:[[15,45],[15.0001,45],[15.0001,45.0001]],speed:80})).toThrow(/bends violate/);
    });
    it.each(['bus','tram','underground','elevated'])('places %s only on compatible resolved alignments', stationType => {
        const corridor = stationType === 'bus' ? intentDesign.build({kind:'road',points:[[15,45],[15.002,45]],authoredAt:common.authoredAt},{turf}) : track();
        const design = buildTypedDesign({kind:'station',stationType,point:[15.001,45],platformHeightM:12,corridors:[{cid:cidOfObject(corridor),content:corridor}]});
        expect(design.goal).toBe('station');
        expect(design.structureProposal.stationType).toBe(stationType);
        expect(design.structureProposal.attachment.sourceId).toBe(cidOfObject(corridor));
        expect(design.structureProposal.geometry).toEqual(constructorRuntime.stations.createStationFootprint(design.structureProposal.center,design.structureProposal.bearing,stationType,turf));
        if(stationType==='elevated') expect(design.structureProposal.platformHeightM).toBe(12);
        expect(() => buildTypedDesign({kind:'station',stationType,point:[15.001,45.01],corridors:[{cid:cidOfObject(corridor),content:corridor}]})).toThrow(/compatible corridor/);
    });
    it('refuses incompatible station transport rather than silently authoring an unattached station', () => {
        expect(() => buildTypedDesign({kind:'station',stationType:'bus',point:[15.001,45],corridors:[{cid:'track',content:track()}]})).toThrow(/compatible corridor/);
    });
});

// The browser's Block editor saves the same shape as the constructor: per-parcel pieces beside the
// complete authored massing. MCP parity for its height slider is a height intent on all pieces, which
// re-stamps the massing; a single piece cannot be parted from the ring, nor can its footprint move.
describe('Block pieces and their coupled massing', () => {
    const twoParcels = [
        { ...parcel, geometry: { type: 'Polygon', coordinates: [[[15,45],[15.001,45],[15.001,45.002],[15,45.002],[15,45]]] } },
        { ...parcel, id: 'B', properties: { parcelId: 'B' }, geometry: { type: 'Polygon', coordinates: [[[15.001,45],[15.002,45],[15.002,45.002],[15.001,45.002],[15.001,45]]] } }
    ];
    const block = () => buildTypedDesign({ ...common, typology: 'block', ruleKind: 'max' }, { parcels: twoParcels });

    it('builds one building per parcel, each with its own seed, inside one massing', () => {
        const design = block();
        expect(design.geometry.buildings).toHaveLength(twoParcels.length);
        for (const [index, building] of design.geometry.buildings.entries()) {
            expect(turf.booleanWithin(building, twoParcels[index])).toBe(true);
            expect(building.properties).not.toHaveProperty('parcelId');
            expect(building.properties).not.toHaveProperty('buildingIndex');
        }
        expect(new Set(design.geometry.buildings.map(b => b.properties.variationSeed)).size).toBe(2);
        expect(design.geometry.ruleMassing.properties).toMatchObject({ massing: true, height: design.geometry.buildings[0].properties.height });
    });

    it('a height set on all buildings re-stamps the massing to the same rule maximum', () => {
        const design = block();
        const next = intentDesign.modify(design, [{ type: 'set_height', value: 10.5 }], { turf });
        for (const building of next.geometry.buildings) {
            expect(building.properties).toMatchObject({ height: 10.5, floors: 3 });
            expect(building.properties.urbanRule.maxHeightM).toBe(10.5);
        }
        expect(next.geometry.ruleMassing.properties).toMatchObject({ height: 10.5, floors: 3, massing: true });
        expect(next.geometry.ruleMassing.properties.urbanRule).toEqual(next.geometry.buildings[0].properties.urbanRule);
        expect(next.geometry.ruleMassing.geometry).toEqual(design.geometry.ruleMassing.geometry);
        expect(next.buildingProposal.parameters.rule).toEqual(next.geometry.buildings[0].properties.urbanRule);
    });

    it('moves the whole Block massing and all pieces from one pivot without changing its site or authored rule', () => {
        const original = block();
        const prepared = intentDesign.modify(original, [
            { type: 'set_floors', value: 4 },
            { type: 'set_use', value: 'public' }
        ], { turf });
        const before = structuredClone(prepared), shape = constructorRuntime.singleBuilding;
        const from = shape.geometryCenter(before.geometry.ruleMassing.geometry);
        const targetFor = (origin, eastM, northM) => {
            const frame = metricFrame.frameFor([[origin.lng, origin.lat]]), xy = frame.toMetric([origin.lng, origin.lat]);
            const point = frame.toLngLat([xy[0] + eastM, xy[1] + northM]);
            return { lng: point[0], lat: point[1] };
        };
        const to = targetFor(from, 1, 0);
        const moved = intentDesign.modify(prepared, [{ type: 'move', eastM: 1, northM: 0 }], { turf });
        expect(moved.site).toEqual(before.site);
        expect(moved.geometry.ruleMassing.geometry).toEqual(shape.moveGeometry(before.geometry.ruleMassing.geometry, from, to));
        for (const [index, building] of moved.geometry.buildings.entries()) {
            expect(building.geometry).toEqual(shape.moveGeometry(before.geometry.buildings[index].geometry, from, to));
            expect(shape.footprintWithinBoundary(building, { type: 'Feature', properties: {}, geometry: before.site }, turf)).toBe(true);
            expect(building.properties).toMatchObject({
                floors: before.geometry.buildings[index].properties.floors,
                height: before.geometry.buildings[index].properties.height,
                urbanRule: before.geometry.buildings[index].properties.urbanRule
            });
        }
        expect(moved.geometry.ruleMassing.properties.urbanRule.use).toBe('public');
        expect(moved.buildingProposal.parameters.rule.use).toBe('public');

        const movedTwice = intentDesign.modify(moved, [{ type: 'move', eastM: 1, northM: 0 }], { turf });
        const secondFrom = shape.geometryCenter(moved.geometry.ruleMassing.geometry), secondTo = targetFor(secondFrom, 1, 0);
        expect(movedTwice.site).toEqual(before.site);
        expect(movedTwice.geometry.ruleMassing.geometry).toEqual(shape.moveGeometry(moved.geometry.ruleMassing.geometry, secondFrom, secondTo));
        for (const [index, building] of movedTwice.geometry.buildings.entries()) {
            expect(building.geometry).toEqual(shape.moveGeometry(moved.geometry.buildings[index].geometry, secondFrom, secondTo));
        }
        expect(DesignRecord.validate(movedTwice).valid).toBe(true);
        expect(cidOfObject(JSON.parse(JSON.stringify(movedTwice)))).toBe(cidOfObject(movedTwice));
        expect(prepared).toEqual(before);
        expect(() => intentDesign.modify(prepared, [{ type: 'move', eastM: 100, northM: 0 }], { turf })).toThrow(/outside its site/);
        expect(prepared).toEqual(before);
    });

    it('refuses a single-piece or footprint edit that would part a piece from its massing', () => {
        const design = block();
        expect(() => intentDesign.modify(design, [{ type: 'set_height', value: 10.5, buildingIndex: 0 }], { turf })).toThrow(/massing/);
        expect(() => intentDesign.modify(design, [{ type: 'move', eastM: 5, northM: 0, buildingIndex: 0 }], { turf })).toThrow(/move the complete Block/);
        expect(() => intentDesign.modify(design, [{ type: 'rotate', degrees: 10 }], { turf })).toThrow(/move the complete Block/);
        expect(() => intentDesign.modify(design, [{ type: 'remove_building', buildingIndex: 0 }], { turf })).toThrow(/massing/);
        expect(intentEditing).toBeTruthy();
    });
});
describe('Agent-drafted rule seeds', () => {
    const shifted = { type: 'Polygon', coordinates: [[[15.01,45],[15.012,45],[15.012,45.002],[15.01,45.002],[15.01,45]]] };
    it('gives each site its own stable variation unless the agent names a seed', () => {
        const here = buildTypedDesign({ ...common, typology: 'block', ruleKind: 'max' }, options);
        const there = buildTypedDesign({ ...common, typology: 'block', ruleKind: 'max', site: shifted }, { parcels: [{ ...parcel, geometry: shifted }] });
        expect(here.buildingProposal.parameters.seed).toBe(constructorRuntime.rules.hashSeed(JSON.stringify(site)));
        expect(there.buildingProposal.parameters.seed).not.toBe(here.buildingProposal.parameters.seed);
        expect(here.geometry.ruleMassing.properties.variationSeed).toBe(here.buildingProposal.parameters.seed);
        expect(buildTypedDesign({ ...common, typology: 'block', ruleKind: 'max', seed: 7 }, options).buildingProposal.parameters.seed).toBe(7);
    });
    it('seeds an urban-rule Row draft from its site and records the seed', () => {
        const design = intentDesign.build({ kind: 'urban-rule', site, rule: { typology: 'row', kind: 'max', floors: 3, depthM: 10 } }, { turf });
        const seed = constructorRuntime.rules.hashSeed(JSON.stringify(site));
        expect(design.geometry.buildings[0].properties.variationSeed).toBe(seed);
        expect(design.buildingProposal.parameters.seed).toBe(seed);
        const named = intentDesign.build({ kind: 'urban-rule', site, rule: { typology: 'row', kind: 'max', floors: 3, depthM: 10, seed: 42 } }, { turf });
        expect(named.geometry.buildings[0].properties.variationSeed).toBe(42);
    });
});

describe('canonical typed building constructor output', () => {
    it.each([['block', 'buildings'], ['row', 'row'], ['detached', 'parcelBased']])(
        'round-trips %s construction through browser persistence without changing its CID', (typology, goal) => {
            const sourceParcels = structuredClone(rowParcels);
            const originalParcels = structuredClone(sourceParcels);
            const design = buildTypedDesign({ ...common, typology }, { parcels: sourceParcels });
            const sourceIds = sourceParcels.map(item => item.id);
            expect(sourceIds).toEqual(['A', 'B']);
            expect(design.goal).toBe(goal);
            expect(design.geometry.buildings).toHaveLength(sourceIds.length);

            // The index in the generated array corresponds to the exact source parcel at that index.
            for (const [index, building] of design.geometry.buildings.entries()) {
                expect(turf.booleanWithin(building, sourceParcels[index])).toBe(true);
                expect(building.properties).not.toHaveProperty('parcelId');
                expect(building.properties).not.toHaveProperty('buildingIndex');
            }
            const expectedCid = cidOfObject(design);

            const imported = localDesignFromRow({
                cid: expectedCid,
                content: design,
                binding: { parcels: sourceIds.map(parcelId => ({ parcelId })) },
                createdAt: design.authoredAt
            }, { apiBase: 'https://api.example.test/' });
            expect(DesignRecord.cidOf(imported)).toBe(expectedCid);
            expect(imported.cadastreParcelIds).toEqual(sourceIds);
            expect(sourceParcels).toEqual(originalParcels);
        }
    );
});

// The Growth rule, drafted by an agent: the same buildings and saved parameters the editor builds
// (raised-existing-buildings.js), counted by Compare as Plan stats does.
describe('MCP Growth rule', () => {
    const Raised = require('../../frontend/js/raised-existing-buildings.js');
    const planYield = require('../../frontend/js/proposals/plan-yield.js');
    const demolition = require('../../frontend/js/proposals/demolition-prefetch.js');
    const box = (west, south, size, properties) => ({ type: 'Feature', properties,
        geometry: { type: 'Polygon', coordinates: [[[west, south], [west + size, south], [west + size, south + size], [west, south + size], [west, south]]] } });
    // Two houses on the site, one with no stated height, and a neighbour mostly outside it.
    const stock = [box(15.0002, 45.0002, 0.0002, { id: 1, source: 'osm', height_m: 9 }), box(15.0006, 45.0002, 0.0002, { id: 2, source: 'osm', height_m: null, floors: null }),
        box(15.00195, 45.0002, 0.0002, { id: 3, source: 'osm', height_m: 9 })];
    const intent = { kind: 'building', typology: 'growth', site, city: 'london', title: 'Mansards', authoredAt: common.authoredAt };

    it('redraws the existing buildings on the site with the editor\'s builder and parameters', () => {
        const design = buildTypedDesign({ ...intent, growth: { limit: 'total', totalStoreys: 4 }, floorHeightM: 3.5, roof: 'mansard' }, { ...options, existingBuildings: stock });
        const settings = { limit: 'total', totalUnit: 'storeys', totalStoreys: 4, totalM: 21, addedStoreys: 1, floorHeightM: 3.5, roof: 'mansard' };
        expect(design).toMatchObject({ schema: 'design/v1', goal: 'buildings', site,
            buildingProposal: { typologyType: 'growth', parameters: Raised.parameters(settings) } });
        expect(design.buildingProposal.parameters).toEqual({ typology: 'growth', kind: 'max', limit: 'total', totalUnit: 'storeys', totalStoreys: 4, totalM: 21,
            addedStoreys: 1, floorHeightM: 3.5, roof: 'mansard' });
        // As published: the record drops the editor's runtime buildingIndex, as it does for a saved design.
        const { cleanFeature } = require('../../frontend/js/proposals/authored-record.js');
        expect(design.geometry).toEqual({ buildings: Raised.raise(Raised.footprintsOnSite(stock, site, turf), settings, { blockName: 'Mansards' }).map(cleanFeature) });
        expect(design.geometry.buildings.map(building => building.properties.sourceBuildingId)).toEqual(['osm:1', 'osm:2']);
        expect(DesignRecord.validate(design).valid).toBe(true);
        expect(demolition.extendsExisting(design)).toBe(true);
    });

    it('adds storeys only where a height is known, and allows none under a mansard', () => {
        const design = buildTypedDesign({ ...intent, growth: { limit: 'added', addedStoreys: 0 }, floorHeightM: 3, roof: 'mansard' }, { ...options, existingBuildings: stock });
        expect(design.geometry.buildings.map(building => [building.properties.sourceBuildingId, building.properties.height, building.properties.roof]))
            .toEqual([['osm:1', 9, 'mansard']]);
        expect(design.buildingProposal.parameters).toMatchObject({ limit: 'added', addedStoreys: 0, roof: 'mansard' });
    });

    it('lets only the named buildings grow, the design\'s site their footprints rather than the parcels', () => {
        const neighbour = box(15.001, 45.001, 0.0002, { id: 5, source: 'osm', height_m: 6 });
        const buildings = [...stock, neighbour];
        const design = buildTypedDesign({ ...intent, growth: { limit: 'total', totalStoreys: 4, buildingIds: ['osm:1'] }, floorHeightM: 3.5 }, { ...options, existingBuildings: buildings });
        expect(design.geometry.buildings.map(building => building.properties.sourceBuildingId)).toEqual(['osm:1']);
        expect(design.site).toEqual(stock[0].geometry);
        expect(design.site).not.toEqual(site);
        // Two named buildings: the site is their footprints together, covering both and nothing between them.
        const two = buildTypedDesign({ ...intent, growth: { limit: 'total', totalStoreys: 4, buildingIds: ['osm:5', 'osm:1'] }, floorHeightM: 3.5 }, { ...options, existingBuildings: buildings });
        expect(two.geometry.buildings.map(building => building.properties.sourceBuildingId)).toEqual(['osm:1', 'osm:5']);
        expect(two.site.type).toBe('MultiPolygon');
        expect(turf.area(two.site)).toBeCloseTo(turf.area(stock[0]) + turf.area(neighbour), 0);
        for (const building of two.geometry.buildings) expect(turf.booleanWithin(turf.centroid(building), turf.feature(two.site))).toBe(true);
        expect(turf.booleanWithin(turf.centroid(stock[1]), turf.feature(two.site))).toBe(false);
        expect(existingOutsideSite(two)).toEqual([]);
        expect(DesignRecord.validate(two).valid).toBe(true);
        // A building not at least half inside the site, or not there at all, is refused by name.
        for (const ids of [['osm:3'], ['osm:1', 'osm:99']]) {
            expect(() => buildTypedDesign({ ...intent, growth: { limit: 'total', buildingIds: ids } }, { ...options, existingBuildings: buildings }))
                .toThrow(expect.objectContaining({ code: 'unknown-growth-building', field: 'growth.buildingIds' }));
        }
    });

    it('states the total height in metres and saves it so', () => {
        const design = buildTypedDesign({ ...intent, growth: { limit: 'total', totalM: 12.5 }, floorHeightM: 3 }, { ...options, existingBuildings: stock });
        expect(design.geometry.buildings.map(building => [building.properties.sourceBuildingId, building.properties.existingHeight, building.properties.height]))
            .toEqual([['osm:1', 9, 12.5], ['osm:2', null, 12.5]]);
        expect(design.buildingProposal.parameters).toMatchObject({ typology: 'growth', limit: 'total', totalUnit: 'metres', totalM: 12.5, floorHeightM: 3 });
        expect(() => buildTypedDesign({ ...intent, growth: { limit: 'total', totalStoreys: 4, totalM: 12.5 } }, { ...options, existingBuildings: stock }))
            .toThrow(expect.objectContaining({ code: 'growth-total-ambiguous' }));
    });

    it('leaves out a building already as tall as the total height, and refuses a design where none can grow', () => {
        // 9 m is three 3 m storeys: a total of 3 storeys leaves osm:1 out and draws the house of unknown height.
        const design = buildTypedDesign({ ...intent, growth: { limit: 'total', totalStoreys: 3 }, floorHeightM: 3 }, { ...options, existingBuildings: stock });
        expect(design.geometry.buildings.map(building => [building.properties.sourceBuildingId, building.properties.height])).toEqual([['osm:2', 9]]);
        let refused;
        try { buildTypedDesign({ ...intent, growth: { limit: 'total', totalStoreys: 3 }, floorHeightM: 3 }, { ...options, existingBuildings: [stock[0]] }); }
        catch (error) { refused = error; }
        expect(refused).toMatchObject({ code: 'nothing-to-grow', field: 'growth', constraints: { leftOut: [{ id: 'osm:1', reason: 'at-limit' }] } });
    });

    it('counts the floor area it keeps and adds the same way in Compare and in Plan stats', async () => {
        const { authoredAreas } = await import('../agents/mcp-compare.js');
        const design = buildTypedDesign({ ...intent, growth: { limit: 'total', totalStoreys: 5 }, floorHeightM: 3 }, { ...options, existingBuildings: [stock[0]] });
        const areas = authoredAreas([design]);
        const stats = planYield.planYield([{ ...design, applied: true, proposalId: 'p' }], { appliedOnly: true }).total;
        expect(areas).toMatchObject({ buildingsExtended: 1, floorAreaM2: stats.grossFloorAreaM2, keptFloorAreaM2: stats.keptFloorAreaM2 });
        // 9 m at 3 m storeys was 3 storeys; it now has 5, so it keeps three fifths and adds two.
        expect(areas.keptFloorAreaM2 / areas.floorAreaM2).toBeCloseTo(3 / 5, 6);
    });

    it('names the redrawn buildings that reach beyond the site, as the editor shows them before Done', () => {
        // Three quarters inside, so redrawn whole: its east quarter stands outside the site.
        const straddling = box(15.00185, 45.0002, 0.0002, { id: 4, source: 'osm', height_m: 9 });
        const design = buildTypedDesign({ ...intent, growth: { limit: 'total', totalStoreys: 3 }, roof: 'mansard' }, { ...options, existingBuildings: [stock[0], straddling] });
        const outside = existingOutsideSite(design);
        expect(outside.map(item => item.buildingId)).toEqual(['osm:4']);
        const quarter = turf.area(box(15.002, 45.0002, 0.00005, {})) * 4;
        expect(outside[0].areaM2).toBeGreaterThan(0.9 * quarter);
        expect(outside[0].areaM2).toBeLessThan(1.1 * quarter);
        expect(existingOutsideSite(buildTypedDesign({ ...intent, growth: { limit: 'total', totalStoreys: 3 } }, { ...options, existingBuildings: stock }))).toEqual([]);
    });

    it('refuses what the editor cannot make', () => {
        const draft = (overrides, existingBuildings = stock) => () => buildTypedDesign({ ...intent, growth: { limit: 'total' }, ...overrides }, { ...options, existingBuildings });
        expect(draft({ typology: 'row' })).toThrow(expect.objectContaining({ code: 'growth-needs-typology' }));
        expect(draft({ growth: undefined })).toThrow(expect.objectContaining({ code: 'invalid-growth', field: 'growth' }));
        expect(draft({}, null)).toThrow(expect.objectContaining({ code: 'building-source-required' }));
        expect(draft({}, [stock[2]])).toThrow(expect.objectContaining({ code: 'no-existing-buildings' }));
        expect(draft({ growth: { limit: 'added' } }, [stock[1]])).toThrow(expect.objectContaining({ code: 'existing-heights-unknown', field: 'growth.limit' }));
        expect(draft({ growth: { limit: 'taller' } })).toThrow(expect.objectContaining({ code: 'invalid-growth-limit' }));
        expect(draft({ growth: { limit: 'total', totalStoreys: 21 } })).toThrow(expect.objectContaining({ field: 'growth.totalStoreys' }));
        expect(draft({ growth: { limit: 'total', totalM: 101 } })).toThrow(expect.objectContaining({ field: 'growth.totalM' }));
        expect(draft({ floorHeightM: 6 })).toThrow(expect.objectContaining({ field: 'floorHeightM' }));
        expect(draft({ roof: 'gabled' })).toThrow(expect.objectContaining({ code: 'invalid-roof' }));
    });
});
