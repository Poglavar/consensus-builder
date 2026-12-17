// Tests for restatements/gredelj-3lhd: the designs gredelj-designs.mjs builds from the committed data
// (one design per building read off the study's renders; parks and squares), checked for overlaps between
// designs, for the retained buildings left standing, and for valid design objects.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as turf from '@turf/turf';
import proj4 from 'proj4';
import { AUTHOR, PLAN_DATE, gredeljPlan, planBuildings } from '../../restatements/gredelj-3lhd/gredelj-designs.mjs';
import { planObjects } from '../scripts/lib/restatement-publish.mjs';

proj4.defs('EPSG:3765', '+proj=tmerc +lat_0=0 +lon_0=16.5 +k=0.9999 +x_0=500000 +y_0=0 +ellps=GRS80 +units=m +no_defs');
const DIR = fileURLToPath(new URL('../../restatements/gredelj-3lhd/data/', import.meta.url));
const data = name => JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8'));
const plan = gredeljPlan();
const buildingDesigns = plan.designs.filter(design => design.record.goal === 'single');
const spaceDesigns = plan.designs.filter(design => design.record.goal !== 'single');
const unionOf = features => features.reduce((merged, feature) => (merged ? turf.union(merged, feature) : feature), null);
const overlapM2 = (a, b) => {
    const overlap = turf.intersect(a, b);
    return overlap ? turf.area(overlap) : 0;
};

describe('gredeljPlan', () => {
    it('draws nearly every mass read off the renders as one design of one connected building, dated and authored by the study', () => {
        const read = data('buildings.geojson').features.length;
        expect(buildingDesigns.length).toBe(planBuildings().length);
        expect(buildingDesigns.length).toBeGreaterThan(read * 0.9);
        buildingDesigns.forEach(design => {
            expect(design.record.geometry.buildings).toHaveLength(1);
            expect(design.record.geometry.buildings[0].geometry.type).toBe('Polygon');
        });
        plan.designs.forEach(design => expect(design.record).toMatchObject({ author: AUTHOR, createdAt: PLAN_DATE, city: 'zagreb' }));
    });

    it('keeps the study\'s towers: about ten buildings of 60 m and more, none above 100 m', () => {
        const heights = planBuildings().map(building => building.meta.heightM);
        expect(heights.filter(height => height >= 60).length).toBeGreaterThanOrEqual(8);
        expect(Math.max(...heights)).toBeLessThanOrEqual(100);
        expect(Math.min(...heights)).toBeGreaterThanOrEqual(6);
    });

    it('never lets two designs cover one patch of ground', () => {
        const grounds = [
            ...buildingDesigns.map(design => unionOf(design.record.geometry.buildings)),
            ...spaceDesigns.map(design => turf.feature(design.record.geometry))
        ];
        for (let a = 0; a < grounds.length; a++) {
            for (let b = a + 1; b < grounds.length; b++) expect(overlapM2(grounds[a], grounds[b])).toBeLessThan(0.5);
        }
    });

    it('leaves the retained buildings (the Gredelj halls, Paromlin, the Strojarska towers) standing', () => {
        const retained = data('retained.json').buildings
            .map(building => turf.polygon([building.footprint.map(point => proj4('EPSG:3765', 'EPSG:4326', point))]));   // GDI rings arrive closed
        expect(retained.length).toBeGreaterThan(20);
        const grounds = [
            ...spaceDesigns.map(design => turf.feature(design.record.geometry)),
            ...buildingDesigns.map(design => turf.feature(design.record.geometry.buildings[0].geometry))
        ];
        retained.forEach(building => grounds.forEach(ground => expect(overlapM2(building, ground)).toBeLessThan(1)));
    });

    it('publishes valid design/v1 objects', () => {
        const objects = planObjects(plan);
        expect(objects).toHaveLength(plan.designs.length);
        objects.forEach(object => expect(object.cid).toMatch(/^bafkrei/));
    });
});
