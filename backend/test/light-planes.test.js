// Light planes (frontend/js/planning/light-planes.js): a massing under or through a plane rising from a
// base, the angle by compass direction, intervening buildings that raise the line, and kept volume.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const P = require('../../frontend/js/planning/light-planes.js');

const rect = (x0, y0, x1, y1) => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
// A base line along y = 0 from x = -20 to 30, sampled every metre.
const line = Array.from({ length: 51 }, (_, i) => [i - 20, 0]);
const box = (polygons, height, exemptBelowM = 0) => ({ polygons, topAt: () => height, exemptBelowM });

describe('light planes', () => {
    it('passes a building under a 20° plane and fails one that pierces it, by the nearest edge', () => {
        const plane = { base: line, baseHeightM: 0, angle: 20, raisers: [] };
        // 10 m away the plane stands 10·tan20° = 3.64 m high.
        expect(P.check(plane, box([rect(0, 10, 6, 16)], 3.5)).status).toBe('clear');
        const through = P.check(plane, box([rect(0, 10, 6, 16)], 4));
        expect(through.status).toBe('pierced');
        expect(through.clearM).toBeCloseTo(3.64 - 4, 1);
        expect(through.at[1]).toBeCloseTo(10, 5);
    });
    it('lets an intervening building raise the line until it clears its top (Create Mews 26a)', () => {
        const front = P.raiser([rect(-20, 2, 30, 8)], 9);
        const plane = { base: line, baseHeightM: 0, angle: 20, raisers: [front] };
        // Raised to touch the front house's top at its near edge (2 m): 9 + (20 − 2)·tan20° ≈ 15.55 m at 20 m.
        expect(P.check(plane, box([rect(0, 20, 6, 26)], 15)).status).toBe('clear');
        expect(P.check(plane, box([rect(0, 20, 6, 26)], 16)).status).toBe('pierced');
        expect(P.check({ ...plane, raisers: [] }, box([rect(0, 20, 6, 26)], 8)).status).toBe('pierced');
    });
    it('reads the angle by compass direction (Strong Suburbs 35.1)', () => {
        const angle = { northOfEastWest: 45, fromSouth: { base: 35, perDegree: 1 / 9 } };
        expect(P.degreesFor(angle, 0, 1)).toBe(45);
        expect(P.degreesFor(angle, 0, -1)).toBeCloseTo(35, 6);
        expect(P.degreesFor(angle, 1, 0)).toBeCloseTo(45, 6);
        expect(P.degreesFor(angle, 1, -1)).toBeCloseTo(40, 6);
        // A building 10 m south of the boundary: lines run due south at 35°, 7.0 m high there.
        const south = Array.from({ length: 51 }, (_, i) => [i - 20, 0]);
        const plane = { base: south, baseHeightM: 0, angle, raisers: [] };
        expect(P.check(plane, box([rect(0, -16, 6, -10)], 6.9)).status).toBe('clear');
        expect(P.check(plane, box([rect(0, -16, 6, -10)], 7.2)).status).toBe('pierced');
        // The same building north of the boundary gets 45°: 10 m high there.
        expect(P.check(plane, box([rect(0, 10, 6, 16)], 9.5)).status).toBe('clear');
    });
    it('never counts an existing building\'s kept volume, and is unknown when that height is unknown', () => {
        const plane = { base: line, baseHeightM: 0, angle: 70, raisers: [] };
        // At the boundary a 70° plane is 0 m high: a 7 m house standing there keeps its volume.
        expect(P.check(plane, box([rect(0, 0, 6, 6)], 7, 7)).status).toBe('clear');
        expect(P.check(plane, box([rect(0, 0, 6, 6)], 10, 7)).status).toBe('pierced');
        expect(P.check(plane, box([rect(0, 0, 6, 6)], 10, null)).status).toBe('unknown');
        expect(P.check(plane, { polygons: [rect(0, 0, 6, 6)], topAt: () => null, exemptBelowM: 0 }).status).toBe('unknown');
    });
    it('finds a block\'s outer edge: boundaries its plots do not share', () => {
        const plots = [{ polygons: [rect(0, 0, 10, 20)] }, { polygons: [rect(10, 0, 20, 20)] }];
        const edge = P.outerEdge(plots);
        expect(edge.some(([x, y]) => x === 10 && y > 1 && y < 19)).toBe(false);
        expect(edge.some(([x]) => x === 0)).toBe(true);
        expect(P.standsOn(plots[0].polygons, [rect(2, 2, 8, 8)])).toBe(true);
        expect(P.standsOn(plots[1].polygons, [rect(2, 2, 8, 8)])).toBe(false);
        expect(P.apart([rect(2, 2, 8, 8)], [rect(10, 0, 20, 20)])).toBeCloseTo(2, 6);
    });
});

// The drawing of a plane (light-planes.js drawing): the same points and heights the check reads, so
// what is drawn red is what the verdict says pierces it, and the surface is the plane's own height.
describe('light planes drawn', () => {
    it('marks exactly the points check() finds through the plane, from the plane up to the top', () => {
        const plane = { base: line, baseHeightM: 0, angle: 20, raisers: [] };
        // 4 m tall from 10 m out: through the 20° plane until it is 4 / tan20° ≈ 11 m from the base.
        const massing = box([rect(0, 10, 6, 16)], 4);
        const drawn = P.drawing(plane, massing);
        expect(P.check(plane, massing).status).toBe('pierced');
        expect(drawn.breaches.length).toBeGreaterThan(0);
        expect(drawn.breaches.every(({ at: [, y] }) => y * Math.tan(20 * Math.PI / 180) < 4)).toBe(true);
        expect(drawn.breaches.every(({ fromM, topM, at }) => topM === 4 && Math.abs(fromM - P.heightAt(plane, at).heightM) < 1e-9)).toBe(true);
        // A building under the plane has nothing red; nor does a kept volume (it is never judged).
        expect(P.drawing(plane, box([rect(0, 10, 6, 16)], 3.5)).breaches).toEqual([]);
        expect(P.drawing({ ...plane, angle: 70 }, box([rect(0, 0, 6, 6)], 7, 7)).breaches).toEqual([]);
        // Through it within an existing volume of unknown height: not red, but uncertain, as the verdict is unknown.
        const unknownKept = P.drawing({ ...plane, angle: 70 }, box([rect(0, 0, 6, 6)], 10, null));
        expect(P.check({ ...plane, angle: 70 }, box([rect(0, 0, 6, 6)], 10, null)).status).toBe('unknown');
        expect(unknownKept.breaches).toEqual([]);
        expect(unknownKept.uncertain.length).toBeGreaterThan(0);
        expect(P.drawing(plane, { polygons: [rect(0, 10, 6, 16)], topAt: () => null, exemptBelowM: 0 }).unknown).toBe(true);
    });
    it('agrees with the verdict on every case the check is tested on', () => {
        const angle = { northOfEastWest: 45, fromSouth: { base: 35, perDegree: 1 / 9 } };
        const cases = [[{ base: line, baseHeightM: 0, angle: 20, raisers: [P.raiser([rect(-20, 2, 30, 8)], 9)] }, box([rect(0, 20, 6, 26)], 16)],
            [{ base: line, baseHeightM: 0, angle, raisers: [] }, box([rect(0, -16, 6, -10)], 7.2)],
            [{ base: line, baseHeightM: 0, angle, raisers: [] }, box([rect(0, 10, 6, 16)], 9.5)],
            [{ base: line, baseHeightM: 0, angle: 70, raisers: [] }, box([rect(0, 0, 6, 6)], 10, 7)]];
        for (const [plane, massing] of cases) expect(P.drawing(plane, massing).breaches.length > 0).toBe(P.check(plane, massing).status === 'pierced');
    });
    it('draws the plane rising from its base at its angle, cut off over the building and out of the plots it protects', () => {
        // The plot protected lies south of the base line (y < 0): the plane rises north of it, at 45°.
        const plane = { base: line, baseHeightM: 0, angle: 45, raisers: [] };
        const drawn = P.drawing(plane, box([rect(0, 4, 6, 10)], 6), { outside: [[rect(-20, -30, 30, 0)]] });
        const { positions, indices } = drawn.surface;
        expect(indices.length % 3).toBe(0);
        const vertices = Array.from({ length: positions.length / 3 }, (_, i) => positions.slice(i * 3, i * 3 + 3));
        // Every vertex is the plane's height there (the nearest base point at 45°: the distance), capped 2 m over the top.
        expect(drawn.capM).toBe(8);
        for (const [x, y, z] of vertices) expect(z).toBeCloseTo(Math.min(P.heightAt(plane, [x, y]).heightM, 8), 9);
        // Nothing is drawn inside the protected plot: every triangle's middle lies north of its boundary.
        for (let i = 0; i < indices.length; i += 3) {
            const y = (vertices[indices[i]][1] + vertices[indices[i + 1]][1] + vertices[indices[i + 2]][1]) / 3;
            expect(y).toBeGreaterThan(-1);
        }
        // The base is drawn as lines near the building.
        expect(drawn.lines.length).toBeGreaterThan(10);
        expect(drawn.lines.every(([a, b]) => a[1] === 0 && b[1] === 0)).toBe(true);
        // A plane from a block's edge is drawn only over the block.
        const inside = P.drawing(plane, box([rect(0, 4, 6, 10)], 6), { within: [[rect(-5, 0, 12, 40)]] });
        const xs = Array.from({ length: inside.surface.positions.length / 3 }, (_, i) => inside.surface.positions[i * 3]);
        expect(Math.min(...xs)).toBeGreaterThanOrEqual(-5 - 2);
        expect(Math.max(...xs)).toBeLessThanOrEqual(12 + 2);
    });
});
