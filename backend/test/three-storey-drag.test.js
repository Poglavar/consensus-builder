// X-ray's storey drag (frontend/js/three-storey-drag.js): storey bands, the storey at a height, which
// wall a hit is on, and the outline segments drawn for a storey and for the storeys above the cut.
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const drag = require('../../frontend/js/three-storey-drag.js');
const THREE = require('three');

const square = [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]];
const floors = [{ level: 1, base: 3, height: 2.8 }, { level: 0, base: 0, height: 2.8 }, { level: 2, base: 6, height: 2.8 }]
    .map(floor => ({ ...floor, outline: square }));
const bands = drag.storeyBands(floors);

describe('storey drag', () => {
    it('lays storeys out as bands from each floor to the next', () => {
        expect(bands).toEqual([{ level: 0, base: 0, top: 3, outline: square }, { level: 1, base: 3, top: 6, outline: square }, { level: 2, base: 6, top: 8.8, outline: square }]);
        expect(drag.levelAt(bands, 4.5)).toBe(1);
        expect(drag.levelAt(bands, 3)).toBe(1);
        // Below the building the lowest storey, above it the highest: a drag past either end stops there.
        expect(drag.levelAt(bands, -5)).toBe(0);
        expect(drag.levelAt(bands, 40)).toBe(2);
        expect(drag.levelAt([], 1)).toBeNull();
    });

    it('grabs the open storey by its outer wall, opens a lower one by its wall, and leaves the rooms to apartments', () => {
        const outside = [-0.2, 5], inside = [5, 5];
        expect(drag.storeyTarget({ bands, openLevel: 1, before: outside, hitZ: 4 })).toEqual({ kind: 'open', level: 1 });
        expect(drag.storeyTarget({ bands, openLevel: 1, before: outside, hitZ: 1 })).toEqual({ kind: 'below', level: 0 });
        // Seen from above, inside the footprint: a room or a slab, not a wall.
        expect(drag.storeyTarget({ bands, openLevel: 1, before: inside, hitZ: 4 })).toBeNull();
        // Storeys above the cut are hidden; without an outline or an open storey there is nothing to grab.
        expect(drag.storeyTarget({ bands, openLevel: 1, before: outside, hitZ: 7 })).toBeNull();
        expect(drag.storeyTarget({ bands: bands.map(band => ({ ...band, outline: [] })), openLevel: 1, before: outside, hitZ: 4 })).toBeNull();
        expect(drag.storeyTarget({ bands, openLevel: null, before: outside, hitZ: 4 })).toBeNull();
    });

    it('finds the outer wall of a storey set back from the ones below it', () => {
        const tower = [[[0, 0], [4, 0], [4, 10], [0, 10], [0, 0]]];
        const stepped = drag.storeyBands(floors.map(floor => (floor.level === 2 ? { ...floor, outline: tower } : floor)));
        // Over the lower storeys' roof: outside the tower's outline, inside theirs.
        const overRoof = [4.2, 5];
        expect(drag.storeyTarget({ bands: stepped, openLevel: 2, before: overRoof, hitZ: 7 })).toEqual({ kind: 'open', level: 2 });
        expect(drag.storeyTarget({ bands: stepped, openLevel: 2, before: overRoof, hitZ: 5.99 })).toBeNull();
    });

    it('starts at the grabbed point on a deep building and follows it between storeys', () => {
        const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
        camera.position.set(0, -30, 24);
        camera.up.set(0, 0, 1);
        camera.lookAt(0, 10, 4);
        camera.updateMatrixWorld(true);
        const grab = new THREE.Vector3(2, 0, 4);
        const plane = drag.planeThroughHit(THREE, camera, grab);
        const raycaster = new THREE.Raycaster();
        const cursor = grab.clone().project(camera);
        const rayAt = (x, y) => {
            raycaster.setFromCamera(new THREE.Vector2(x, y), camera);
            return raycaster.ray.intersectPlane(plane, new THREE.Vector3());
        };

        expect(rayAt(cursor.x, cursor.y).distanceTo(grab)).toBeLessThan(1e-8);
        expect(drag.levelAt(bands, rayAt(cursor.x, cursor.y - 0.002).z)).toBe(1);
        for (const [z, level] of [[1, 0], [7, 2]]) {
            const end = new THREE.Vector3(grab.x, grab.y, z).project(camera);
            expect(drag.levelAt(bands, rayAt(end.x, end.y).z)).toBe(level);
        }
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
