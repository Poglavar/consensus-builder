// Tests for the lot cutting of restatements/upu-borovje/urban-blocks.mjs: a block's corners (cornersOf) and
// frontages (frontagesOf) depend on the shape of its edge only, not on where its ring starts, how finely a
// rounded corner is drawn, or a few millimetres of movement.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import proj4 from 'proj4';
import { fileURLToPath } from 'node:url';
import { cornersOf, frontagesOf } from '../../restatements/upu-borovje/urban-blocks.mjs';

const RESULT = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../restatements/upu-borovje/data/urban-blocks.json', import.meta.url)), 'utf8'));
proj4.defs('EPSG:3765', '+proj=tmerc +lat_0=0 +lon_0=16.5 +k=0.9999 +x_0=500000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs');

const lengthOf = ring => ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + Math.hypot(q[0] - p[0], q[1] - p[1]); }, 0);
const signedArea = ring => ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
// A block's ring in metres, counter-clockwise and not closed, as compute() reads it.
const ringOf = pool => {
    const ring = pool.coordinates[0].slice(0, -1).map(p => proj4('EPSG:4326', 'EPSG:3765', p));
    return signedArea(ring) < 0 ? ring.reverse() : ring;
};
const rotate = (ring, k) => [...ring.slice(k), ...ring.slice(0, k)];
// The same corner flags in order and lengths within a centimetre.
const expectSameFrontages = (actual, expected, message) => {
    expect(actual.map(([corner]) => corner), message).toEqual(expected.map(([corner]) => corner));
    actual.forEach(([, m], i) => expect(Math.abs(m - expected[i][1]), message).toBeLessThan(0.01));
};
// The frontages as (corner, length) in order from the chain's start, to the millimetre.
const frontages = ring => frontagesOf(ring, cornersOf(ring), lengthOf(ring), null).frontages.map(f => [f.corner, Math.round((f.to - f.from) * 1000) / 1000]);

// A rectangle w × h with its corners rounded to radius r, each arc drawn in `steps` straight pieces.
const roundedRectangle = (w, h, r, steps) => {
    const ring = [];
    [[w - r, r, -90], [w - r, h - r, 0], [r, h - r, 90], [r, r, 180]].forEach(([cx, cy, from]) => {
        for (let k = 0; k <= steps; k += 1) {
            const a = (from + 90 * k / steps) * Math.PI / 180;
            ring.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
        }
    });
    return ring;
};

describe('urban blocks: corners and frontages', () => {
    it('reads a rounded corner as one corner however many steps it is drawn in', () => {
        for (const steps of [1, 3, 4, 12]) {
            const lots = frontages(roundedRectangle(120, 80, 4, steps));
            expect(lots.filter(([corner]) => corner), `${steps} steps`).toHaveLength(4);
            // A coarser arc is a slightly shorter edge, so only the cut is compared, not the lengths.
            expect(lots.map(([corner]) => corner), `${steps} steps`).toEqual(frontages(roundedRectangle(120, 80, 4, 12)).map(([corner]) => corner));
        }
    });

    it('reads a gentle bend as no corner', () => {
        const ring = [[0, 0], [60, 0], [120, 10.6], [120, 60], [0, 60]]; // 10° at (60, 0)
        expect(cornersOf(ring)).toHaveLength(4);
    });

    it('cuts a side that is exactly halfway between two lot counts the same way, give or take millimetres', () => {
        // Corners at 0 and 161 m of a 400 m chain: 121 m between their fronts is 5.5 lots of 22 m.
        const counts = [-0.004, -0.001, 0, 0.001, 0.004].map(e => {
            const ring = [[0, 0], [161 + e, 0], [161 + e, 39 - e], [0, 39 - e]];
            return frontagesOf(ring, [0, 161 + e], 400, null).frontages.filter(f => !f.corner && f.from > 1 && f.to < 180).length;
        });
        expect(new Set(counts).size).toBe(1);
    });

    for (const block of RESULT.blocks) {
        const ring = ringOf(block.pool);
        it(`${block.key}: the same frontages wherever its ring starts`, () => {
            const expected = frontages(ring);
            expect(expected.filter(([corner]) => corner).length).toBeGreaterThan(0);
            for (let k = 1; k < ring.length; k += Math.max(1, Math.floor(ring.length / 12))) expectSameFrontages(frontages(rotate(ring, k)), expected, `start at vertex ${k}`);
        });
        it(`${block.key}: the same frontages after moving every vertex by up to 3 mm`, () => {
            let seed = 7;
            const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 0.006; };
            const moved = ring.map(([x, y]) => [x + noise(), y + noise()]);
            expectSameFrontages(frontages(moved), frontages(ring));
        });
    }
});
