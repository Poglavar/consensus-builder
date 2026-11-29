// X-ray's storey drag (frontend/js/three-storey-drag.js): storey bands, the storey at a height, which
// wall a hit is on, and the outline segments drawn for a storey and for the storeys above the cut.
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
const drag = createRequire(import.meta.url)('../../frontend/js/three-storey-drag.js');

const floors = [{ level: 1, base: 3, height: 2.8 }, { level: 0, base: 0, height: 2.8 }, { level: 2, base: 6, height: 2.8 }];
const bands = drag.storeyBands(floors);
const square = [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]];

describe('storey drag', () => {
    it('lays storeys out as bands from each floor to the next', () => {
        expect(bands).toEqual([{ level: 0, base: 0, top: 3 }, { level: 1, base: 3, top: 6 }, { level: 2, base: 6, top: 8.8 }]);
        expect(drag.levelAt(bands, 4.5)).toBe(1);
        expect(drag.levelAt(bands, 3)).toBe(1);
        // Below the building the lowest storey, above it the highest: a drag past either end stops there.
        expect(drag.levelAt(bands, -5)).toBe(0);
        expect(drag.levelAt(bands, 40)).toBe(2);
        expect(drag.levelAt([], 1)).toBeNull();
    });

    it('grabs the open storey by its outer wall, opens a lower one by its wall, and leaves the rooms to apartments', () => {
        const outside = [-0.2, 5], inside = [5, 5];
        expect(drag.storeyTarget({ bands, openLevel: 1, before: outside, hitZ: 4, outline: square })).toEqual({ kind: 'open', level: 1 });
        expect(drag.storeyTarget({ bands, openLevel: 1, before: outside, hitZ: 1, outline: square })).toEqual({ kind: 'below', level: 0 });
        // Seen from above, inside the footprint: a room or a slab, not a wall.
        expect(drag.storeyTarget({ bands, openLevel: 1, before: inside, hitZ: 4, outline: square })).toBeNull();
        // Storeys above the cut are hidden; without an outline or an open storey there is nothing to grab.
        expect(drag.storeyTarget({ bands, openLevel: 1, before: outside, hitZ: 7, outline: square })).toBeNull();
        expect(drag.storeyTarget({ bands, openLevel: 1, before: outside, hitZ: 4, outline: [] })).toBeNull();
        expect(drag.storeyTarget({ bands, openLevel: null, before: outside, hitZ: 4, outline: square })).toBeNull();
    });

    it('outlines a ring at each height and an edge up each corner', () => {
        const segments = drag.outlineSegments(square, [0, 3], 0, 3);
        // 4 ring edges at 2 heights and 4 corner edges, 6 numbers each.
        expect(segments).toHaveLength((4 * 2 + 4) * 6);
        expect(segments.slice(0, 6)).toEqual([0, 0, 0, 10, 0, 0]);
        expect(segments.slice(-6)).toEqual([0, 10, 0, 0, 10, 3]);
        expect(drag.outlineSegments(square, [5], 5, 5)).toHaveLength(4 * 6);
    });
});
