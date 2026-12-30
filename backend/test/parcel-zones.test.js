// A parcel's division over zoning areas (frontend/js/planning/parcel-zones.js).
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const turf = require('@turf/turf');
const { zonesOn } = require('../../frontend/js/planning/parcel-zones.js');

const D = 0.001;
const box = (x0, x1, y0 = 0, y1 = 1) => turf.polygon([[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(([x, y]) => [16 + x * D, 45.8 + y * D])]);
const zone = (id, shape, meaning = 'zoning-area') => ({ id, role: 'permitted', assessment: { meaning }, areas: [{ geometry: shape.geometry }] });
const PARCEL = box(0, 1);
const read = (items, options = { complete: true }) => {
    const { zones, unzoned } = zonesOn(items, PARCEL, turf, options);
    return { zones: zones.map(({ item, share }) => [item.id, Number(share.toFixed(2))]), unzoned: unzoned === null ? null : Number(unzoned.toFixed(2)) };
};

describe('zoning areas over a parcel', () => {
    it('lists each area with its share, largest first, and the share without a zone', () => {
        expect(read([zone('small', box(0, 0.2)), zone('large', box(0.2, 0.77)), zone('away', box(3, 4))]))
            .toEqual({ zones: [['large', 0.57], ['small', 0.2]], unzoned: 0.23 });
        expect(read([zone('all', box(-1, 2, -1, 2))])).toEqual({ zones: [['all', 1]], unzoned: 0 });
        expect(read([])).toEqual({ zones: [], unzoned: 1 });
    });
    it('measures the rest on the ground, so overlapping areas do not hide it', () => {
        expect(read([zone('a', box(0, 0.6)), zone('b', box(0.3, 0.6))])).toEqual({ zones: [['a', 0.6], ['b', 0.3]], unzoned: 0.4 });
    });
    it('leaves out boundary slivers and records that are not zoning areas', () => {
        expect(read([zone('main', box(0, 0.99)), zone('sliver', box(0.99, 2)), zone('massing', box(0, 1), 'one-calculated-option')]))
            .toEqual({ zones: [['main', 0.99]], unzoned: 0 });
    });
    it('does not call land unzoned while some areas may be unread', () => {
        expect(read([zone('a', box(0, 0.6))], { complete: false })).toEqual({ zones: [['a', 0.6]], unzoned: null });
    });
});
