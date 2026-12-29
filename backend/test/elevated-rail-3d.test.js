// Unit tests for the elevated-rail resampler (the viaduct geometry itself needs THREE).
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { resampleXY, projectRailSegments, projectRailRuns, sweepProfile } = require('../../frontend/js/elevated-rail-3d.js');

describe('resampleXY', () => {
    it('samples a straight line every spacing and keeps both endpoints', () => {
        const samples = resampleXY([[0, 0], [100, 0]], 30);
        expect(samples[0]).toEqual({ x: 0, y: 0 });
        expect(samples[samples.length - 1]).toEqual({ x: 100, y: 0 });
        expect(samples.map(s => Math.round(s.x))).toEqual([0, 30, 60, 90, 100]);
    });

    it('carries arc length across vertices of a bent polyline', () => {
        const samples = resampleXY([[0, 0], [20, 0], [20, 40]], 30);
        // 60 m total: samples at 0, 30 (10 m up the second leg) and the endpoint.
        expect(samples).toHaveLength(3);
        expect(samples[1].x).toBeCloseTo(20, 6);
        expect(samples[1].y).toBeCloseTo(10, 6);
        expect(samples[2]).toEqual({ x: 20, y: 40 });
    });

    it('returns nothing for degenerate input', () => {
        expect(resampleXY([[5, 5]], 30)).toEqual([]);
        expect(resampleXY([], 30)).toEqual([]);
    });
});

describe('surface rail snapshot culling', () => {
    it('keeps a segment that crosses the initial scene radius and rejects a remote segment', () => {
        const segments = projectRailSegments({
            type: 'FeatureCollection',
            features: [{
                type: 'Feature', properties: {},
                geometry: { type: 'MultiLineString', coordinates: [
                    [[-20, 0], [20, 0]],
                    [[50, 50], [60, 50]]
                ] }
            }]
        }, point => point, 5);

        expect(segments).toHaveLength(1);
        expect(segments[0]).toMatchObject({ ax: -20, ay: 0, bx: 20, by: 0, length: 40 });
    });
});

describe('a surface track swept along its line', () => {
    const lines = (...parts) => ({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: parts } }] });
    const flat = () => 0;

    it('joins the segments of a line into one run and starts another for another line', () => {
        const runs = projectRailRuns(lines([[0, 0], [10, 0], [10, 10]], [[50, 0], [60, 0]]), point => point, 1000);
        expect(runs.map(run => run.length)).toEqual([3, 2]);
        expect(projectRailRuns(lines([[0, 0], [10, 0]]), point => point, 1000, 4)[0]).toHaveLength(4);
    });

    it('keeps the bed\'s width through a bend, without a gap, facing up', () => {
        const [run] = projectRailRuns(lines([[0, 0], [10, 0], [10, 10]]), point => point, 1000);
        const { positions, normals, indices } = sweepProfile([run], [[-1, 0.35], [1, 0.35]], flat, 1);
        const at = i => positions.slice(i * 3, i * 3 + 3);
        // A left turn: the mitred corner lies on both legs' edges, 1 m from each.
        expect(at(2)).toEqual([expect.closeTo(11, 6), expect.closeTo(-1, 6), 0.35]);
        expect(at(3)).toEqual([expect.closeTo(9, 6), expect.closeTo(1, 6), 0.35]);
        for (let i = 0; i < normals.length; i += 3) expect(normals.slice(i, i + 3).map(Math.abs)).toEqual([0, 0, 1]);
        for (let i = 0; i < indices.length; i += 3) {
            const [a, b, c] = indices.slice(i, i + 3).map(at);
            expect((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).toBeGreaterThan(0);
        }
    });

    it('measures the paving in metres where a scene unit is not one', () => {
        const [run] = projectRailRuns(lines([[0, 0], [14, 0]]), point => point, 1000);
        const { paving } = sweepProfile([run], [[-1.4, 0], [1.4, 0]], flat, 1 / 1.4);
        expect(paving.map(value => Math.round(value * 1000) / 1000)).toEqual([0, -1, 0, 1, 10, -1, 10, 1]);
    });
});
