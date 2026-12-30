// Tests for restatements/geoportal-arhiva: the footprints read off the archived sheets (straight walls and
// right angles, one size per drawn type, storeys as labelled) and the designs archive-designs.mjs builds
// from the committed data (each authorable on its own, none on another's ground).
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import * as turf from '@turf/turf';
import { PLAN_KEYS, archivePlan } from '../../restatements/geoportal-arhiva/archive-designs.mjs';
import { planObjects } from '../scripts/lib/restatement-publish.mjs';

const DesignRecord = createRequire(import.meta.url)('../../frontend/js/design-record.js');
const read = path => JSON.parse(fs.readFileSync(new URL(`../../restatements/geoportal-arhiva/${path}`, import.meta.url), 'utf8'));
const plans = Object.fromEntries(PLAN_KEYS.map(key => [key, { reading: read(`readings/${key}.json`), features: read(`data/${key}.geojson`).features, plan: archivePlan(key) }]));

const turnAt = (a, b, c) => {
    const turn = (Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0])) * 180 / Math.PI;
    return Math.abs(((turn + 540) % 360) - 180);
};
// A ring's real corners: a point on a straight wall only marks where a neighbour's corner touches it.
const cornersOf = ring => ring.slice(0, -1).filter((point, i, points) => turnAt(points.at(i - 1), point, points[(i + 1) % points.length]) > 1);
const turns = corners => corners.map((point, i) => turnAt(corners.at(i - 1), point, corners[(i + 1) % corners.length]));
const sides = corners => corners.map((point, i) => Math.hypot(point[0] - corners.at(i - 1)[0], point[1] - corners.at(i - 1)[1]));

describe.each(PLAN_KEYS)('%s', key => {
    const { reading, features, plan } = plans[key];
    const asRead = new Set(reading.buildings.filter(building => building.asRead).map(building => building.key));
    const buildings = features.filter(feature => feature.properties.kind === 'building');

    it('has only right-angled footprints, with no wall shorter than 2 m', () => {
        for (const { properties, geometry } of buildings.filter(feature => !asRead.has(feature.properties.key))) {
            for (const ring of geometry.coordinates.map(cornersOf)) {
                turns(ring).forEach(turn => expect(Math.abs(turn - 90), properties.key).toBeLessThan(0.5));
                expect(Math.min(...sides(ring)), properties.key).toBeGreaterThan(2);
            }
        }
    });

    it('gives every labelled building the storeys its sheet states', () => {
        for (const building of reading.buildings.filter(one => one.label)) {
            const stated = [...building.label.matchAll(/P\+(\d+)(?:–(\d+))?/g)].flatMap(match => match.slice(1).filter(Boolean).map(Number));
            const storeys = buildings.filter(feature => feature.properties.key === building.key).map(feature => feature.properties.storeys);
            expect(Math.max(...storeys), building.key).toBe(Math.max(...stated) + 1);
        }
    });

    it('builds one authorable design per building and space, dated by the plan', () => {
        expect(plan.designs.map(design => design.key)).toEqual([...reading.buildings, ...reading.spaces].map(one => one.key));
        for (const { key: designKey, content } of planObjects(plan)) {
            expect(DesignRecord.authoringIssues(content), designKey).toEqual([]);
            expect(content).toMatchObject({ city: 'zagreb', author: plan.author, authoredAt: reading.planDate });
        }
    });

    it('never stands two designs on one patch of ground', () => {
        const parts = plan.designs.flatMap(({ key: designKey, record }) =>
            (record.geometry.buildings?.map(building => building.geometry) ?? [record.geometry]).map(geometry => [designKey, turf.feature(geometry), turf.bbox(geometry)]));
        parts.forEach(([one, a, boxA], i) => parts.slice(i + 1).forEach(([two, b, boxB]) => {
            if (one === two || boxA[0] > boxB[2] || boxB[0] > boxA[2] || boxA[1] > boxB[3] || boxB[1] > boxA[3]) return;
            const shared = turf.intersect(a, b);
            expect(shared ? turf.area(shared) : 0, `${one} and ${two}`).toBeLessThan(0.01);
        }));
    });
});

describe('what the sheets draw', () => {
    it('Zapruđe: 20 slabs and 8 towers, each type one size', () => {
        const { reading, features } = plans['dup-zaprude'];
        const types = Map.groupBy(reading.buildings.filter(building => building.type), building => building.type);
        expect(Object.fromEntries([...types].map(([type, list]) => [type, list.length]))).toEqual({ slab8s: 4, slab8l: 10, slab4: 6, tower: 8 });
        for (const [type, list] of types) {
            const sizes = list.map(({ key }) => sides(features.find(feature => feature.properties.key === key).geometry.coordinates[0].slice(0, -1)).sort((a, b) => a - b));
            sizes.forEach(size => size.forEach((side, i) => expect(Math.abs(side - sizes[0][i]), type).toBeLessThan(0.03)));
        }
    });

    it('Gradišćanska: the corner heights of the blocks and the 90 m tower', () => {
        const heights = key => plans['upu-gradiscanska'].features.filter(feature => feature.properties.key === key).map(feature => feature.properties.heightM).sort((a, b) => a - b);
        expect(heights('A1')).toEqual([16.5, 22.5, 22.5, 28.5]);
        expect(heights('B1')).toEqual([16.5, 19.5, 19.5, 22.5]);
        expect(heights('B2')).toEqual([19.5, 22.5, 22.5]);
        expect(heights('A2')).toEqual([90]);
    });
});
