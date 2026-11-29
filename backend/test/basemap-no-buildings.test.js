// "OpenStreetMap, no buildings": the vector style draws no buildings unless asked, takes every colour
// from the theme tokens (css/tokens.css), and the offer to switch to it is made only where a city's own buildings would
// sit on the map's, and taken back only for a map the offer itself chose.
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const Style = require('../../frontend/js/basemap-vector-style.js');
const { decide } = require('../../frontend/js/basemap-offer.js');

// Stand-ins for protomaps-leaflet's symbolizers: they keep their options for inspection.
const symbolizer = kind => class { constructor(options) { this.kind = kind; this.options = options; } };
const P = Object.fromEntries(['PolygonSymbolizer', 'LineSymbolizer', 'LineLabelSymbolizer', 'CenteredTextSymbolizer']
    .map(name => [name, symbolizer(name)]));
const css = readFileSync(new URL('../../frontend/css/tokens.css', import.meta.url), 'utf8');
const palette = Style.readPalette(name => (css.match(new RegExp(`${name}:\\s*([^;]+);`)) || [])[1]);
const feature = (props, geomType = 2) => ({ props, geomType });

describe('the no-buildings basemap style', () => {
    it('reads every colour from the theme tokens and refuses a missing one', () => {
        expect(Object.keys(palette)).toEqual(Object.keys(Style.PALETTE));
        expect(palette.ground).toBe('#f2efe9');
        expect(() => Style.readPalette(() => '')).toThrow(/--cb-basemap-ground/);
    });

    it('draws no buildings unless asked to', () => {
        expect(Style.paintRules(P, palette).some(rule => rule.dataLayer === 'building')).toBe(false);
        expect(Style.paintRules(P, palette, { buildings: true }).some(rule => rule.dataLayer === 'building')).toBe(true);
    });

    it('draws every road edge before any road fill, in its class colours', () => {
        const rules = Style.paintRules(P, palette);
        const roads = rules.filter(rule => rule.dataLayer === 'transportation' && rule.filter?.(17, feature({ class: 'primary' })));
        expect(roads.map(rule => rule.symbolizer.options.color)).toEqual([palette.primaryEdge, palette.primaryFill]);
        const lastEdge = rules.findLastIndex(rule => Object.keys(palette).some(role => role.endsWith('Edge') && rule.symbolizer.options.color === palette[role]
            && role !== 'pedestrianEdge' && role !== 'buildingEdge'));
        const firstFill = rules.findIndex(rule => rule.symbolizer.options.color === palette.serviceFill);
        expect(lastEdge).toBeLessThan(firstFill);
        // A road in a tunnel is not drawn.
        expect(roads[0].filter(17, feature({ class: 'primary', brunnel: 'tunnel' }))).toBe(false);
    });

    it('fills pedestrian squares and keeps historic districts out of the park colour', () => {
        const rules = Style.paintRules(P, palette);
        const square = rules.filter(rule => rule.filter?.(17, feature({ class: 'path', subclass: 'pedestrian' }, 3)));
        expect(square.map(rule => rule.symbolizer.kind)).toEqual(['PolygonSymbolizer']);
        const parks = rules.filter(rule => rule.dataLayer === 'park');
        expect(parks.some(rule => rule.filter(17, feature({ class: 'historic' }, 3)))).toBe(false);
        expect(parks.some(rule => rule.filter(17, feature({ class: 'park' }, 3)))).toBe(true);
    });

    it('names streets at most once per 350 px', () => {
        const street = Style.labelRules(P, palette).find(rule => rule.dataLayer === 'transportation_name');
        expect(street.symbolizer.options).toMatchObject({ labelProps: ['name'], repeatDistance: 350 });
    });
});

describe('the offer to switch to the no-buildings basemap', () => {
    const shown = { builtShown: true, twoD: true, primarySource: 'building.bogota-ideca', basemapKey: 'openstreetmap',
        drawsBuildings: true, declined: false, switchedFrom: null };

    it('is made where a city\'s own buildings sit on a map that draws its own', () => {
        expect(decide(shown)).toBe('offer');
        expect(decide({ ...shown, primarySource: 'gdi-3d' })).toBe('offer');
    });

    it('is not made for OpenStreetMap-drawn buildings, hidden ones, in 3D, on a map without buildings, or after Not now', () => {
        expect(decide({ ...shown, primarySource: 'osm' })).toBe(null);
        expect(decide({ ...shown, primarySource: 'overture-tiles' })).toBe(null);
        expect(decide({ ...shown, builtShown: false })).toBe(null);
        expect(decide({ ...shown, twoD: false })).toBe(null);
        expect(decide({ ...shown, basemapKey: 'openfreemap', drawsBuildings: false })).toBe(null);
        expect(decide({ ...shown, basemapKey: 'imagery', drawsBuildings: false })).toBe(null);
        expect(decide({ ...shown, declined: true })).toBe(null);
    });

    it('takes the map back only when it switched it and those buildings are no longer shown', () => {
        const switched = { ...shown, basemapKey: 'openfreemap', drawsBuildings: false, switchedFrom: 'maptiler' };
        expect(decide(switched)).toBe(null);
        expect(decide({ ...switched, builtShown: false })).toBe('revert');
        expect(decide({ ...switched, primarySource: 'osm' })).toBe('revert');
        // Entering 3D is not a reason to change the 2D map.
        expect(decide({ ...switched, twoD: false })).toBe(null);
        // A no-buildings map the person chose is theirs.
        expect(decide({ ...switched, builtShown: false, switchedFrom: null })).toBe(null);
    });
});
