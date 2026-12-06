// Heights measured on demand from a height survey (frontend/js/buildings/height-survey.js): the
// GeoTIFF reader on a real Environment Agency answer, the estimator against cadastre-data's Python
// raster tier on the same cells, the no-height cases, and the retry that notices a hung request.
// Fixtures: a 27 m × 27 m window of the EA 1 m surface and terrain maps around one house on
// Highbury Station Road, London (Open Government Licence, © Environment Agency).
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import * as turf from '@turf/turf';

const require = createRequire(import.meta.url);
const survey = require('../../frontend/js/buildings/height-survey.js');
const terms = require('../../frontend/js/planning/rule-terms.js');
const config = require('../../frontend/data/height-surveys.json');
const proj4 = require('proj4');
import { parcelRestrictions, surveyedHeights } from '../planning/restrictions.js';

const fixture = name => readFileSync(new URL(`./fixtures/height-survey/${name}.tif`, import.meta.url));
const SURFACE = fixture('surface'), TERRAIN = fixture('terrain');
const EA = config.surveys[0];
const toWgs = proj4(EA.proj4, 'EPSG:4326');
// The house as OpenStreetMap draws it (way 31026824). cadastre-data's 01_heights raster tier on the
// same cells: ridge 9.1646 m, eave 8.4620 m, high confidence.
const HOUSE = { id: 'house', geometry: { type: 'Polygon', coordinates: [[[-0.1072251, 51.545037], [-0.107099, 51.5450654], [-0.1070516, 51.5449841], [-0.1071777, 51.5449556], [-0.1072251, 51.545037]]] } };
// A footprint drawn on the garden in the window's top-left corner, where nothing stands.
const metricRect = (x0, y0, x1, y1) => ({ type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(c => toWgs.forward(c))] });
const GARDEN = { id: 'garden', geometry: metricRect(531341.5, 184606, 531348.5, 184612.5) };

// A fetch that serves the fixtures by coverage id and an empty date index.
const answer = (body, status = 200) => ({ ok: status < 400, status, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength), json: async () => body });
const fixtureFetch = (calls = []) => async url => {
    calls.push(url);
    if (url.includes(EA.surface.coverageId)) return answer(SURFACE);
    if (url.includes(EA.terrain.coverageId)) return answer(TERRAIN);
    return answer({ features: [{ type: 'Feature', properties: { sd_flown: '2017-12-07T00:00:00Z', ed_flown: '2018-01-24T00:00:00Z' },
        geometry: { type: 'Polygon', coordinates: [[[-0.2, 51.5], [0, 51.5], [0, 51.6], [-0.2, 51.6], [-0.2, 51.5]]] } }] });
};
const measurer = (fetchImpl, options = {}) => survey.createMeasurer({ surveys: config.surveys, proj4, fetchImpl, ...options });

// Roofs drawn cell by cell: a 1 m grid of heights above ground (north up, origin at its south-west
// corner) and outlines in the same metres, as the measurer hands them to the roof readings.
const gridOf = (width, height, heightAt) => {
    const values = new Float32Array(width * height);
    for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) values[row * width + col] = heightAt(col + 0.5, height - row - 0.5);
    return { values, width, height, pixel: 1, minx: 0, maxy: height };
};
const outline = (x0, y0, x1, y1) => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]];
const within = (x, y, [x0, y0, x1, y1]) => x >= x0 && x < x1 && y >= y0 && y < y1;
// A roof over a box: gabled (ridge along x, rising from its long sides; 'gabled-ns' with its ridge
// along y), hipped (rising from every side), flat, or a butterfly (falling from its long sides to a
// valley, as behind a London parapet).
const roof = (kind, box, { eaves = 5.3, slope = 0.7, top = 9 } = {}) => (x, y) => {
    if (!within(x, y, box)) return null;
    const [x0, y0, x1, y1] = box, across = Math.min(y - y0, y1 - y), along = Math.min(x - x0, x1 - x), any = Math.min(across, along);
    return kind === 'gabled' ? eaves + slope * across : kind === 'gabled-ns' ? eaves + slope * along : kind === 'hipped' ? eaves + slope * any : kind === 'butterfly' ? top - 0.25 * across : top;
};
// Roofs that run into each other, as a wing's into the main roof: the higher one stands.
const joined = (...roofs) => (x, y) => {
    const found = roofs.map(heightAt => heightAt(x, y)).filter(height => height !== null);
    return found.length ? Math.max(...found) : null;
};
// A roof falling northward from `top` at the wall it stands against (y = box[1]): a lean-to, or a
// roof of one slope between a high wall and a low one.
const falling = (box, { top = 5, slope = 0.3 } = {}) => (x, y) => within(x, y, box) ? top - slope * (y - box[1]) : null;
const scene = (width, height, ...roofs) => gridOf(width, height, (x, y) => roofs.reduce((found, heightAt) => found ?? heightAt(x, y), null) ?? 0);
// The same grid as a survey holds it: each cell the mean height over the cell, so a cell the roof's
// edge crosses reads between the roof and the ground.
const meanScene = (width, height, heightAt, parts = 8) => gridOf(width, height, (x, y) => {
    let sum = 0;
    for (let i = 0; i < parts; i++) for (let j = 0; j < parts; j++) sum += heightAt(x - 0.5 + (i + 0.5) / parts, y - 0.5 + (j + 0.5) / parts) ?? 0;
    return sum / (parts * parts);
});
// A gabled (ridge along its length) or hipped roof over a box of `length` by `depth` metres about a
// centre, turned `turn` degrees on the grid, its edge `edge` metres up; and the house's outline as a
// map draws it, the walls 0.3 m in from the roof's edge.
const turned = (kind, [cx, cy], [length, depth], turn, { edge = 5, slope = 0.7 } = {}) => {
    const angle = turn * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
    const heightAt = (x, y) => {
        const along = length / 2 - Math.abs((x - cx) * cos + (y - cy) * sin), across = depth / 2 - Math.abs((y - cy) * cos - (x - cx) * sin);
        return along < 0 || across < 0 ? null : edge + slope * (kind === 'hipped' ? Math.min(along, across) : across);
    };
    const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([u, v]) => [cx + u * (length / 2 - 0.3) * cos - v * (depth / 2 - 0.3) * sin, cy + u * (length / 2 - 0.3) * sin + v * (depth / 2 - 0.3) * cos]);
    return { heightAt, outline: [[ring]] };
};

describe('a roof read from the survey', () => {
    it('leaves a garage in the same outline out of the roof, but not a chimney stack', () => {
        const house = Array.from({ length: 60 }, (_, index) => 5.5 + index * 0.05), garage = new Array(20).fill(2.6);
        expect(survey.mainRoof([...garage, ...house]).values).toHaveLength(60);
        expect(survey.mainRoof([...garage, ...house]).cut).toBeCloseTo((2.6 + 5.5) / 2, 6);
        // Three cells of chimney stand 2 m above the roof: nothing is cut for them.
        expect(survey.mainRoof([...house, 10.6, 10.7, 10.8])).toMatchObject({ cut: -Infinity });
        expect(survey.mainRoof(house).values).toHaveLength(60);
    });

    it('slides the outlines of a street onto the roofs they were drawn off, together and no further than needed', () => {
        const roofs = [[10, 10, 18, 18], [26, 10, 34, 18], [42, 10, 50, 18], [10, 30, 18, 38]];
        const grid = scene(60, 50, ...roofs.map(box => roof('flat', box)));
        const drawn = (east, north) => roofs.map(([x0, y0, x1, y1]) => outline(x0 + east, y0 + north, x1 + east, y1 + north));
        // Drawn 4 m east and 3 m south of the roofs: slid 4 m west and 3 m north.
        expect(survey.registration(drawn(4, -3), grid)).toMatchObject({ east: -4, north: 3, onRoofAfter: 1 });
        expect(survey.registration(drawn(4, -3), grid).onRoofBefore).toBeLessThan(0.5);
        // On their roofs already: left where they are.
        expect(survey.registration(drawn(0, 0), grid)).toMatchObject({ east: 0, north: 0, onRoofBefore: 1 });
        // Two outlines are too few to slide anything, and one drawn where nothing stands has no say.
        expect(survey.registration(drawn(4, -3).slice(0, 2), grid)).toMatchObject({ east: 0, north: 0 });
        const withStale = [...drawn(4, -3).slice(0, 3), outline(30, 40, 38, 48)];
        expect(survey.registration(withStale, grid)).toMatchObject({ east: -4, north: 3 });
        expect(survey.registration([outline(30, 40, 38, 48), outline(40, 40, 48, 48), outline(50, 40, 58, 48)], grid)).toMatchObject({ east: 0, north: 0 });
    });

    it('does not slide the houses of a terrace along their row', () => {
        // Seven houses in a row; the three in the middle are drawn 3 m north of their roofs.
        const grid = scene(70, 40, roof('flat', [5, 10, 61, 20]));
        const middle = [2, 3, 4].map(index => outline(5 + index * 8, 13, 13 + index * 8, 23));
        expect(survey.registration(middle, grid)).toMatchObject({ east: 0, north: -3, onRoofAfter: 1 });
    });

    it('reads where the walls end under a gabled, a hipped and a flat roof, and behind the parapet of a butterfly roof', () => {
        const boxes = { gabled: [10, 10, 20, 18], hipped: [30, 10, 40, 20], flat: [50, 10, 60, 20] };
        const grid = scene(70, 30, ...Object.entries(boxes).map(([kind, box]) => roof(kind, box)));
        const [gabled, hipped, flat] = survey.roofShapes(Object.values(boxes).map(box => outline(...box)), grid);
        // Eaves drawn at 5.3 m: read within half a metre on a 1 m grid, and the roof rises above them.
        expect(gabled.roof).toBe('pitched');
        expect(Math.abs(gabled.eaveM - 5.3)).toBeLessThan(0.5);
        expect(gabled.riseM).toBeGreaterThan(1.2);
        expect(hipped.roof).toBe('pitched');
        expect(Math.abs(hipped.eaveM - 5.3)).toBeLessThan(0.5);
        // A flat roof's walls end at its top.
        expect(flat.roof).toBe('flat');
        expect(flat.eaveM).toBeCloseTo(9, 6);
        // A terrace of four butterfly roofs between party walls: each falls inward from its parapets, at 12 m.
        const terrace = [0, 1, 2, 3].map(index => [10 + index * 6, 10, 16 + index * 6, 22]);
        const butterflies = survey.roofShapes(terrace.map(box => outline(...box)), scene(50, 32, roof('butterfly', [10, 10, 34, 22], { top: 12 })));
        expect(butterflies.map(shape => shape.roof)).toEqual(['flat', 'flat', 'flat', 'flat']);
        butterflies.forEach(shape => expect(Math.abs(shape.eaveM - 12)).toBeLessThan(0.5));
    });

    it('does not take the wall between two houses of a terrace for an edge, also when one house is measured alone', () => {
        // Four houses 5 m wide and 10 m deep under one roof, ridge along the row.
        const grid = scene(50, 30, roof('gabled', [10, 10, 30, 20]));
        const houses = [0, 1, 2, 3].map(index => outline(10 + index * 5, 10, 15 + index * 5, 20));
        const together = survey.roofShapes(houses, grid);
        expect(together.map(shape => shape.roof)).toEqual(['pitched', 'pitched', 'pitched', 'pitched']);
        together.forEach(shape => expect(Math.abs(shape.eaveM - 5.3)).toBeLessThan(0.5));
        // Alone: the next house's roof stands as high, so nothing falls away at the party wall.
        const [alone] = survey.roofShapes([houses[1]], grid);
        expect(alone.roof).toBe('pitched');
        expect(alone.eaveM).toBeCloseTo(together[1].eaveM, 6);
        // A part of a wide flat roof with three cells at its edge: too short an edge to say where walls end; four say it.
        const wide = scene(50, 40, roof('flat', [10, 10, 30, 30]));
        expect(survey.roofShapes([outline(12, 10, 15, 16), outline(12, 10, 16, 16)], wide)).toMatchObject([{ roof: null, eaveM: null }, { roof: 'flat', eaveM: 9 }]);
    });

    it('reads a house with its garage in the same outline by the house, and nothing where the outline is off its roof or the roof is too steep to follow', () => {
        // A gabled house with a flat garage, 2.6 m high, against its east wall, drawn as one outline.
        const grid = scene(40, 30, roof('gabled', [10, 10, 20, 18]), roof('flat', [20, 10, 24, 18], { top: 2.6 }));
        const [shape] = survey.roofShapes([outline(10, 10, 24, 18)], grid);
        expect(shape.roof).toBe('pitched');
        expect(Math.abs(shape.eaveM - 5.3)).toBeLessThan(0.5);
        // The same house drawn 4 m off: a third of the outline is garden, and nothing is said.
        expect(survey.roofShapes([outline(14, 14, 24, 22)], scene(40, 30, roof('gabled', [10, 10, 20, 18])))).toEqual([null]);
        // A roof rising 1.5 m a metre is not told from a wall on a 1 m grid: its eaves are not read.
        const [steep] = survey.roofShapes([outline(10, 10, 20, 18)], scene(40, 30, roof('gabled', [10, 10, 20, 18], { slope: 1.5 })));
        expect(steep).toMatchObject({ roof: null, eaveM: null });
    });

    it('reads a house with a lean-to behind it by the house\'s own eaves', () => {
        // Two semis under one hipped roof, eaves at 5.3 m. Behind the east one a lean-to starts 0.3 m
        // under the eaves and falls to 2.6 m: no wall that a 1 m surface shows, so it is followed with
        // the roof, and its edge is longer than the house's own (the party wall is no edge).
        const grid = scene(50, 40, roof('hipped', [10, 10, 26, 20]), falling([18, 20, 28, 26], { top: 5, slope: 0.4 }));
        const [house, neighbour] = survey.roofShapes([outline(18, 10, 28, 26), outline(10, 10, 18, 20)], grid);
        expect(house.roof).toBe('pitched');
        expect(Math.abs(house.eaveM - 5.3)).toBeLessThan(0.3);
        expect(Math.abs(house.eaveM - neighbour.eaveM)).toBeLessThan(0.3);
        // A chimney stack on the ridge, one cell standing 1.6 m above it, is no gable end: the house's eaves still.
        const stack = scene(50, 40, roof('flat', [20, 14, 21, 15], { top: 10.1 }), roof('hipped', [10, 10, 26, 20]), falling([18, 20, 28, 26], { top: 5, slope: 0.4 }));
        expect(Math.abs(survey.roofShapes([outline(18, 10, 28, 26)], stack)[0].eaveM - 5.3)).toBeLessThan(0.3);
        // A garage-high roof beside it as well, joined the same way: still the house's eaves.
        const both = scene(50, 40, roof('hipped', [10, 10, 20, 20]), falling([8, 20, 22, 28], { top: 5, slope: 0.3 }), roof('flat', [20, 10, 24, 20], { top: 3.2 }));
        const [detached] = survey.roofShapes([outline(8, 10, 24, 28)], both);
        expect(detached.roof).toBe('pitched');
        expect(Math.abs(detached.eaveM - 5.3)).toBeLessThan(0.3);
        // A house on a single-storey podium on three sides, the podium's flat roof followed with the
        // house's by two cells of slope: eaves over a lower roof read as the same eaves over the ground.
        const slope = (x, y) => (x >= 18 && x < 19 && y >= 12 && y < 14 ? (y >= 13 ? 4.9 : 4.2) : null);
        const [onPodium] = survey.roofShapes([outline(11, 11, 27, 24)], scene(40, 40, slope, roof('hipped', [14, 14, 24, 24]), roof('flat', [11, 11, 27, 24], { top: 3.6 })));
        const [onGround] = survey.roofShapes([outline(14, 14, 24, 24)], scene(40, 40, roof('hipped', [14, 14, 24, 24])));
        expect(onPodium.roof).toBe('pitched');
        expect(onPodium.eaveM).toBeCloseTo(onGround.eaveM, 1);
        // A house under a roof of 22° with a lean-to 6 m long behind it: the roof's rise is that of the
        // cells standing no wall's drop under its eaves, 1.4 m. (Over the lean-to's cells too it rose 1 m: no pitched roof.)
        const [low] = survey.roofShapes([outline(10, 10, 20, 26)], scene(50, 50, roof('hipped', [10, 10, 20, 20], { slope: 0.4 }), falling([10, 20, 20, 26], { top: 5, slope: 0.4 })));
        expect(low.roof).toBe('pitched');
        expect(low.riseM).toBeCloseTo(1.4, 1);
    });

    it('reads a pitched roof by its eaves: not by its gable ends, nor by a dormer\'s few cells, nor by too few of its own', () => {
        // A bungalow under three gables, eaves at 2.5 m: a roof 20 m long with two wings 8 m wide that
        // stand only 3 m out of it, so most of its edge is gable end, climbing to the ridges. (By the
        // middle of its whole edge its walls ended at 3.3 m.)
        const bungalow = [[[[10, 10], [30, 10], [30, 18], [29, 18], [29, 21], [21, 21], [21, 18], [19, 18], [19, 21], [11, 21], [11, 18], [10, 18], [10, 10]]]];
        const gables = scene(50, 40, joined(roof('gabled-ns', [11, 10, 19, 21], { eaves: 2.5 }), roof('gabled-ns', [21, 10, 29, 21], { eaves: 2.5 }), roof('gabled', [10, 10, 30, 18], { eaves: 2.5 })));
        const [low] = survey.roofShapes([bungalow], gables);
        expect(low.roof).toBe('pitched');
        expect(Math.abs(low.eaveM - 2.5)).toBeLessThan(0.3);
        // A gabled roof 4 m long and 8 m deep: the four cells where its ridge meets the gable ends stand
        // among its highest, beside eight of eaves, and are no wall at its top.
        const [short] = survey.roofShapes([outline(10, 10, 14, 18)], scene(40, 30, roof('gabled', [10, 10, 14, 18])));
        expect(short.roof).toBe('pitched');
        expect(Math.abs(short.eaveM - 5.3)).toBeLessThan(0.3);
        // A dormer on the south wall, five cells of eaves 1 m above the house's 27: not the house's eaves.
        const dormer = scene(40, 40, roof('hipped', [14, 10, 19, 13], { eaves: 6.3 }), roof('gabled', [10, 10, 26, 20]));
        expect(Math.abs(survey.roofShapes([outline(10, 10, 26, 20)], dormer)[0].eaveM - 5.3)).toBeLessThan(0.3);
        // The end of a gabled terrace cut to half its depth: three cells of eaves beside five of gable
        // end say nothing of where the walls end; four do.
        const terrace = scene(50, 30, roof('gabled', [10, 10, 30, 20]));
        const [three, four] = survey.roofShapes([outline(10, 10, 13, 15), outline(10, 10, 14, 15)], terrace);
        expect(three).toMatchObject({ roof: null, eaveM: null });
        expect(four.roof).toBe('pitched');
        expect(Math.abs(four.eaveM - 5.3)).toBeLessThan(0.3);
    });

    it('says nothing of a roof whose top stands at a wall, or that rises more than a roof does', () => {
        // A terrace under one slope, from a wall 8 m high down to one of 5.2 m. The roof rises from the
        // low wall's eaves, but its top is the high wall's: where the walls of a house in the row end
        // is not said.
        const terrace = scene(40, 40, falling([0, 10, 30, 18], { top: 8, slope: 0.35 }));
        expect(survey.roofShapes([outline(10, 10, 20, 18)], terrace)[0]).toMatchObject({ roof: null, eaveM: null });
        // A hall 20 m across under a ridge of 10 m: 4.7 m above its eaves, more than a roof is taken to
        // rise (eaves that far under a top are a lower roof's). Not read. (By the middle of its whole
        // edge, most of it gable end, its walls ended at 6.2 m.)
        const [hall] = survey.roofShapes([outline(10, 10, 18, 30)], scene(40, 50, roof('gabled', [10, 10, 18, 30], { slope: 0.5 })));
        expect(hall).toMatchObject({ roof: null, eaveM: null });
        expect(hall.riseM).toBeGreaterThan(1.2);
        // A house 12 m deep under a roof of 35°: its ridge 4.2 m above its eaves, most of its roof within 3.9 m. Read.
        const [deep] = survey.roofShapes([outline(10, 10, 26, 22)], scene(50, 40, roof('gabled', [10, 10, 26, 22])));
        expect(deep.roof).toBe('pitched');
        expect(deep.eaveM).toBeCloseTo(5.3, 1);
        expect(deep.riseM).toBeGreaterThan(3.5);
    });

    it('reads where a roof\'s edge stands in a survey whose cells are means: past the cells that read as the roof does', () => {
        // The cells of a roof's edge that read as the roof does lie wholly on it, a cell or so in from
        // its edge; the next cell out is part roof and part ground. Roofs drawn with their edge
        // anywhere in a cell and turned on the grid, each read within 0.15 m of where its edge stands.
        const read = (kind, size, roofOf, turns) => turns.flatMap(turn => [[0, 0], [0.3, 0.6], [0.5, 0.5]].map(([east, north]) => {
            const house = turned(kind, [20 + east, 20 + north], size, turn, roofOf);
            return survey.roofShapes([house.outline], meanScene(40, 40, house.heightAt))[0];
        }));
        // A two-storey house 9.4 m by 7.3 m, its roof's edge 5 m up. (Taken half a cell in from the
        // edge, its walls ended 0.1 to 0.45 m higher.)
        for (const shape of read('gabled', [9.4, 7.3], { edge: 5, slope: 0.7 }, [0, 12, 23, 33])) {
            expect(shape.roof).toBe('pitched');
            expect(Math.abs(shape.eaveM - 5)).toBeLessThan(0.15);
        }
        for (const shape of read('hipped', [9, 8], { edge: 5.2, slope: 0.6 }, [0, 23])) expect(Math.abs(shape.eaveM - 5.2)).toBeLessThan(0.15);
        // A roof 5.4 m deep and steep: the second cell in from its edge holds its ridge, so what it
        // falls a cell shows only between its edge's cells and the ones behind them. (By the plane
        // through its cells it rose 1 m, was no pitched roof, and its walls ended 0.7 m higher.)
        for (const shape of read('gabled', [9, 5.4], { edge: 5.2, slope: 0.75 }, [12, 23, 33])) {
            expect(shape.roof).toBe('pitched');
            expect(Math.abs(shape.eaveM - 5.2)).toBeLessThan(0.15);
        }
        // A bungalow: the cells its edge crosses read under 1 m lower than its roof and are followed
        // with it, but lie partly off it and say nothing of its edge.
        for (const shape of read('gabled', [12, 8], { edge: 2.5, slope: 0.5 }, [12, 23, 33])) expect(Math.abs(shape.eaveM - 2.5)).toBeLessThan(0.1);
    });

    it('reads a shallow roof over eaves by its eaves, not as a flat roof by its whole edge', () => {
        // A house 7 m deep under a roof of 18°, its ridge 1.15 m above its eaves at 5.2 m: too little
        // to be called pitched, but its eaves hold most of its edge that is no gable end's. (By the
        // middle of its whole edge, half of it gable end, it was a flat roof on walls of 5.5 m.)
        for (const turn of [0, 12, 23]) {
            const house = turned('gabled', [20.3, 20.6], [9.4, 7], turn, { edge: 5.2, slope: 0.33 });
            const [shape] = survey.roofShapes([house.outline], meanScene(40, 40, house.heightAt));
            expect(shape.roof).toBeNull();
            expect(Math.abs(shape.eaveM - 5.2)).toBeLessThan(0.1);
        }
        // Under a roof of 9°, its ridge 0.5 m above the same eaves, it has a flat roof: read by its
        // whole edge as a parapet's is, 0.1 m above its eaves here, not by the eaves alone.
        const nearlyFlat = turned('gabled', [20.3, 20.6], [9.4, 7], 12, { edge: 5.2, slope: 0.15 });
        const [flat] = survey.roofShapes([nearlyFlat.outline], meanScene(40, 40, nearlyFlat.heightAt));
        expect(flat.roof).toBe('flat');
        expect(flat.eaveM).toBeCloseTo(5.34, 1);
    });

    // Real roofs: heights above ground from the Environment Agency's 1 m LiDAR over six houses of
    // Cranbourne Drive, Harrow (hipped semis of the 1930s), its one bungalow, the sixteen houses of
    // Packington Street 25–40, Islington (terraces behind parapets), five bungalows in Woodthorpe,
    // York, and five terraced houses in Clapham, with their OpenStreetMap outlines in the survey's
    // metres; one more house of Cranbourne Drive under a steep roof; and nine houses in York and
    // Eastleigh beside what their planning drawings give (drawn-roofs.json).
    const realRoofs = name => {
        const saved = JSON.parse(readFileSync(new URL(`./fixtures/height-survey/${name}-roofs.json`, import.meta.url), 'utf8'));
        return { grid: { ...saved, values: Float32Array.from(saved.values.map(value => value ?? NaN)) }, outlines: saved.outlines.map(({ ring }) => [[ring]]) };
    };

    it('slides the outlines of Cranbourne Drive 2 m onto their roofs and reads the houses\' eaves there', () => {
        const { grid, outlines } = realRoofs('cranbourne');
        const slide = survey.registration(outlines, grid);
        expect(slide).toMatchObject({ east: -2, north: -1 });
        expect(slide.onRoofAfter - slide.onRoofBefore).toBeGreaterThan(0.05);
        const moved = outlines.map(polygons => polygons.map(rings => rings.map(ring => ring.map(([x, y]) => [x + slide.east, y + slide.north]))));
        const shapes = survey.roofShapes(moved, grid);
        expect(shapes.map(shape => shape.roof)).toEqual(new Array(6).fill('pitched'));
        // Two-storey houses of one type: the six read between 5.4 and 6.2 m (taken half a cell in from
        // their roofs' edges, 0.03 to 0.26 m higher). Two have a lean-to in
        // their outline, followed with the roof; by the middle of their whole edge, the lean-to's
        // in it, they read at 3.9 and 5.3 m.
        [6.09, 6.17, 6.22, 5.39, 5.63, 5.72].forEach((eaves, index) => expect(shapes[index].eaveM).toBeCloseTo(eaves, 1));
        // The second has the longer lean-to, with more cells of eaves than the house's own.
        expect(shapes[1].eaveM).toBeGreaterThan(5.9);
        // As drawn, 2 m off, three quarters to nine tenths of each outline stands on its roof: each is
        // read by that part, within 0.3 m of what it reads slid onto the roof.
        survey.roofShapes(outlines, grid).forEach((shape, index) => expect(Math.abs(shape.eaveM - shapes[index].eaveM)).toBeLessThan(0.3));
        // Drawn 7 m east of where they are, under three tenths of an outline's cells off any roof would
        // be too many: none of the six says anything of a roof.
        const far = outlines.map(polygons => polygons.map(rings => rings.map(ring => ring.map(([x, y]) => [x + 7, y]))));
        expect(survey.roofShapes(far, grid)).toEqual(new Array(6).fill(null));
    });

    it('leaves the outlines of Packington Street where they are and reads its walls up to their parapets', () => {
        const { grid, outlines } = realRoofs('packington');
        expect(survey.registration(outlines, grid)).toMatchObject({ east: 0, north: 0 });
        const shapes = survey.roofShapes(outlines, grid);
        const read = shapes.filter(shape => shape.eaveM !== null);
        expect(read).toHaveLength(16);
        // Four storeys to the parapet, 12 to 13.6 m; party walls and chimney stacks stand up to 1.8 m above it.
        for (const shape of read) {
            expect(shape.eaveM).toBeGreaterThan(11.9);
            expect(shape.eaveM).toBeLessThan(13.7);
            expect(shape.riseM).toBeLessThan(1.8);
        }
        expect(shapes.filter(shape => shape.roof === 'flat').length).toBeGreaterThanOrEqual(9);
        // Where a parapet steps, a few cells of its edge have the roof rising behind them. They do not
        // put an edge at one height, so they are no eaves to count the roof's rise from: no house here
        // has a pitched roof. (Counted from them, the first was one, on walls of 11.9 m.)
        expect(shapes.filter(shape => shape.roof === 'pitched')).toHaveLength(0);
        [12.73, 12.53, 13.03, 12.96, 13.05, 13.3, 13.22, 12.83, 12.67, 13.04, 13.09, 12, 12.56, 12.31, 12.97, 13.58].forEach((walls, index) => expect(shapes[index].eaveM).toBeCloseTo(walls, 1));
    });

    it('reads gabled bungalows by their eaves', () => {
        // Cranbourne Drive's one bungalow, under several gables: 16 cells of eaves at 2.1 to 3.5 m and
        // 11 of gable end at 4.6 to 5.6 m. (By the middle of its whole edge it was not read at all.)
        const bungalow = realRoofs('bungalow');
        const [low] = survey.roofShapes(bungalow.outlines, bungalow.grid);
        expect(low.roof).toBe('pitched');
        expect(low.eaveM).toBeGreaterThan(2.2);
        expect(low.eaveM).toBeLessThan(2.8);
        // Five semi-detached bungalows in Woodthorpe, York, each with a gable end: all read between
        // 2.4 and 3 m. (The first, half of whose edge is gable end, read as a flat roof 4.6 m high.)
        const york = realRoofs('york');
        const shapes = survey.roofShapes(york.outlines, york.grid);
        expect(shapes.map(shape => shape.roof)).toEqual(new Array(5).fill('pitched'));
        expect(shapes.filter(shape => shape.eaveM > 2.4 && shape.eaveM < 3)).toHaveLength(5);
        // Their outlines stand half on the next bungalow's roof, and under four cells of their eaves
        // lie wholly on their own: too few to pin the roof's edge down, so their eaves are taken half a
        // cell in from their cells' middle. (By two such cells the third read 2.4 m.)
        [2.75, 2.65, 2.57, 2.91, 2.76].forEach((eaves, index) => expect(shapes[index].eaveM).toBeCloseTo(eaves, 1));
    });

    it('takes a steep roof to fall no more to its edge than a roof can be followed over', () => {
        // One house of Cranbourne Drive under a roof of 40° and more: behind most cells of its eaves
        // the next cell stands 1.4 to 2.4 m higher, a dormer's or the hip's, more than a roof falls a
        // cell. With that taken for its fall its eaves' cells no longer put its edge at one height,
        // and its walls ended 0.5 m higher.
        const { grid, outlines } = realRoofs('steep');
        expect(survey.roofShapes(outlines, grid)[0]).toMatchObject({ roof: 'pitched', eaveM: expect.closeTo(5.68, 1) });
    });

    it('reads the houses of a London terrace alike, each by its own eaves and not by its back wing\'s walls', () => {
        // Five two-storey houses in Clapham with back wings: all read between 5.2 and 5.4 m (taken half
        // a cell in from their roofs' edges, between 5.5 and 5.75 m). A wing's
        // roof falls from the wall it shares with the next house, 1 to 2 m above the eaves: the roof
        // does not rise from that wall's cells, so they are no eaves (counted as eaves they make the
        // fourth house a flat roof 6.6 m high). (By the middle of its whole edge the third was not read.)
        const { grid, outlines } = realRoofs('clapham');
        const shapes = survey.roofShapes(outlines, grid);
        expect(shapes.map(shape => shape.roof)).toEqual(new Array(5).fill('pitched'));
        expect(shapes.filter(shape => shape.eaveM > 5.2 && shape.eaveM < 5.4)).toHaveLength(5);
    });

    it('reads houses\' eaves where the drawings of their planning applications put them', () => {
        // Nine houses in York and Eastleigh whose existing elevations, in their councils' planning
        // registers, give the height of the roof's lower edge above the ground: each is read within
        // 0.25 m of its drawing, and the nine 0.05 m apart from their drawings on average. (Taken half
        // a cell in from their roofs' edges, or by their whole edge, six read 0.3 to 0.8 m higher.)
        const { houses } = JSON.parse(readFileSync(new URL('./fixtures/height-survey/drawn-roofs.json', import.meta.url), 'utf8'));
        const shapes = houses.map(house => survey.roofShapes([[[house.ring]]], { ...house, values: Float32Array.from(house.values.map(value => value ?? NaN)) })[0]);
        const apart = shapes.map((shape, index) => shape.eaveM - houses[index].edgeM);
        apart.forEach(metres => expect(Math.abs(metres)).toBeLessThan(0.25));
        expect(Math.abs(apart.reduce((sum, metres) => sum + metres, 0) / apart.length)).toBeLessThan(0.05);
        // All have pitched roofs but the third, whose ridge is 1.2 m above its eaves: its form is not
        // said. The fourth has a hipped roof and the fifth a narrow steep one, and two in Eastleigh have
        // back wings: by the middle of their whole edge those read as flat roofs or of no form.
        expect(shapes.map(shape => shape.roof)).toEqual(['pitched', 'pitched', null, 'pitched', 'pitched', 'pitched', 'pitched', 'pitched', 'pitched']);
    });

    it('writes what was read of the roof into a building\'s measurement: where its walls end, and how far its outline was slid', () => {
        const measured = { heightM: 8.8, eaveM: 7.9, confidence: 'high' };
        expect(survey.withRoof(measured, { roof: 'pitched', eaveM: 5.3, riseM: 2.6 }, { east: -4, north: 3 })).toEqual({ ...measured, eaveM: 5.3, eaveRead: true, roof: 'pitched', slidM: [-4, 3] });
        // A roof whose form is not said still has its walls' end read; one not read keeps the percentile's eave, unmarked.
        expect(survey.withRoof(measured, { roof: null, eaveM: 8.1, riseM: 1 }, { east: 0, north: 0 })).toEqual({ ...measured, eaveM: 8.1, eaveRead: true, roof: null });
        expect(survey.withRoof(measured, { roof: null, eaveM: null, riseM: 3.6 }, { east: 0, north: 0 })).toEqual({ ...measured, roof: null });
        expect(survey.withRoof(measured, null, { east: 0, north: 0 })).toEqual({ ...measured, roof: null });
        // Eaves are never above the top, and a building not measured stays as it is.
        expect(survey.withRoof(measured, { roof: 'flat', eaveM: 9.1, riseM: 0.2 }, null)).toMatchObject({ eaveM: 8.8, eaveRead: true, roof: 'flat' });
        expect(survey.withRoof({ rejection: 'no-building-seen' }, { roof: 'flat', eaveM: 9 }, { east: 2, north: 0 })).toEqual({ rejection: 'no-building-seen' });
        // On a building record: the eaves as the building facts state them, only where the roof's edge
        // was read, and the reading as evidence. The roof's shape is never the survey's to state.
        const record = survey.withMeasuredHeight({ id: 'w1', height_m: null }, { ...measured, eaveM: 5.3, eaveRead: true, roof: 'pitched', slidM: [-4, 3], survey: { id: 's', name: 'S' } });
        expect(record).toMatchObject({ height_m: 8.8, eave_m: 5.3, height_survey: { roof: 'pitched', slidM: [-4, 3], eaveM: 5.3 } });
        expect(record).not.toHaveProperty('roof_shape');
        const unread = survey.withMeasuredHeight({ id: 'w2' }, { ...measured, roof: null, survey: { id: 's', name: 'S' } });
        expect(unread).not.toHaveProperty('eave_m');
        expect(unread.height_survey.eaveM).toBe(7.9);
    });
});

describe('height survey', () => {
    it('reads the georeference and no-data of a WCS GeoTIFF', () => {
        const raster = survey.readGeoTiff(SURFACE);
        expect(raster).toMatchObject({ width: 27, height: 27, pixel: 1, minx: 531341, maxy: 184613 });
        expect(raster.values.every(Number.isFinite)).toBe(true);
        expect(survey.sample(raster, 531000, 184600)).toBeNaN();
    });

    it('measures a house as the Python raster tier does, with its survey and flight dates', async () => {
        // The raster tier's own numbers on the same cells: the top and the 25th percentile.
        const metric = { type: 'Polygon', coordinates: [HOUSE.geometry.coordinates[0].map(point => proj4('EPSG:4326', EA.proj4).forward(point))] };
        const tier = survey.estimate(metric, survey.readGeoTiff(SURFACE), survey.readGeoTiff(TERRAIN));
        expect(tier.heightM).toBeCloseTo(9.1646, 2);
        expect(tier.eaveM).toBeCloseTo(8.4620, 2);
        const results = await measurer(fixtureFetch()).measure([HOUSE]);
        const house = results.get('house');
        expect(house.heightM).toBeCloseTo(9.1646, 2);
        expect(house).toMatchObject({ confidence: 'high', survey: { id: EA.id }, surveyedFrom: '2017-12-07', surveyedTo: '2018-01-24' });
        // The measurer also reads the roof's eaves, below the percentile's. Its top stands 1.2 m above
        // its eaves, a hair under what is called a pitched roof: its form is not said. (Its roof falls
        // little to its edge's cells: taken half a cell in by the plane through them, its eaves were 7.83 m.)
        expect(house.roof).toBeNull();
        expect(house.eaveRead).toBe(true);
        expect(house.eaveM).toBeCloseTo(7.95, 1);
        // One outline alone is never slid.
        expect(house).not.toHaveProperty('slidM');
    });

    it('takes outlines to the survey\'s grid by the caller\'s own conversion where it has a better one', async () => {
        // A conversion that puts everything 5 m further east: the house is then measured over other cells.
        const own = proj4('EPSG:4326', EA.proj4), asked = [];
        const projectorFor = async surveyAsked => { asked.push(surveyAsked.id); return { forward: point => { const [x, y] = own.forward(point); return [x + 5, y]; } }; };
        const moved = (await measurer(fixtureFetch(), { projectorFor }).measure([HOUSE])).get('house');
        const plain = (await measurer(fixtureFetch()).measure([HOUSE])).get('house');
        expect(asked).toEqual([EA.id]);
        expect(moved.cells).toBe(plain.cells);
        expect(Math.abs(moved.heightM - plain.heightM)).toBeGreaterThan(0.01);
        // No conversion of its own for a survey: the survey's definition, as before.
        expect((await measurer(fixtureFetch(), { projectorFor: () => null }).measure([HOUSE])).get('house').heightM).toBe(plain.heightM);
    });

    it('gives no height where the survey sees no building, and none outside every survey', async () => {
        const zagreb = { id: 'zagreb', geometry: { type: 'Polygon', coordinates: [[[15.97, 45.81], [15.9701, 45.81], [15.9701, 45.8101], [15.97, 45.81]]] } };
        const results = await measurer(fixtureFetch()).measure([GARDEN, zagreb]);
        expect(results.get('garden')).toMatchObject({ rejection: 'no-building-seen' });
        expect(results.get('garden').heightM).toBeUndefined();
        expect(results.get('zagreb')).toEqual({ rejection: 'outside-surveys' });
    });

    it('notices a hung request and asks again', async () => {
        let hung = 0;
        const serve = fixtureFetch();
        const fetchImpl = (url, { signal }) => {
            // The first surface request never answers; only its timeout ends it.
            if (url.includes(EA.surface.coverageId) && hung++ === 0) return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
            return serve(url);
        };
        const started = Date.now();
        const results = await measurer(fetchImpl, { attemptMs: 100 }).measure([HOUSE]);
        expect(hung).toBe(2);
        expect(results.get('house').heightM).toBeCloseTo(9.1646, 2);
        expect(Date.now() - started).toBeLessThan(2000);
    });

    it('stops after the last attempt and reports the survey unavailable, without caching the failure', async () => {
        let calls = 0;
        const down = async url => { calls++; return url.includes('ogc/features') ? answer({ features: [] }) : answer(Buffer.from(''), 503); };
        const heights = measurer(down, { attempts: 3, backoffMs: 20 });
        const started = Date.now();
        expect((await heights.measure([HOUSE])).get('house')).toMatchObject({ rejection: 'survey-unavailable' });
        // A failure, unlike a hang, is asked again after a doubling pause: 20 ms, then 40 ms.
        expect(Date.now() - started).toBeGreaterThanOrEqual(60);
        // The surface's 3 attempts and the date index; the terrain stops when the surface gives up.
        expect(calls).toBeGreaterThanOrEqual(3 + 1);
        expect(calls).toBeLessThanOrEqual(3 + 3 + 1);
        const first = calls;
        await heights.measure([HOUSE]);
        expect(calls).toBeGreaterThan(first);
    });

    it('does not retry a request the service refuses', async () => {
        let calls = 0;
        const refusing = async () => { calls++; return answer(Buffer.from(''), 400); };
        await expect(survey.fetchPatiently('https://example.test/wcs', { fetchImpl: refusing, attempts: 5 })).rejects.toMatchObject({ code: 'refused' });
        expect(calls).toBe(1);
    });

    // The 3D view's progressive read: a core window around the view's centre first, then the strips
    // around it, each reported as it lands, the flight dates read once for the whole call.
    it('reads the core window around the centre first, one slot at a time, and reports each as it lands', async () => {
        const calls = [], reports = [];
        const centre = HOUSE.geometry.coordinates[0][0];
        await measurer(fixtureFetch(calls)).measure([GARDEN, HOUSE], { around: centre, coreM: 10, concurrency: 1, onWindow: results => reports.push([...results.keys()]) });
        expect(reports).toEqual([[], ['house'], ['garden']]);
        const surfaces = calls.filter(url => url.includes(EA.surface.coverageId)).map(url => new URL(url).searchParams.getAll('subset')[0]);
        // The house's window (its corners project to x 531348–531361, less the 10 m padding that leaves
        // room to slide outlines onto roofs), then the garden's, in the strip west of the core.
        expect(surfaces).toEqual(['E(531338,531371)', 'E(531331,531359)']);
        expect(calls.filter(url => url.includes('ogc/features'))).toHaveLength(1);
    });

    it('reads a district in fewer, larger windows when asked to', async () => {
        // Houses 900 m apart: two windows at the usual 600 m, one at 1,200 m (two requests each, and the dates once).
        const far = { id: 'far', geometry: metricRect(531341.5 + 900, 184606, 531348.5 + 900, 184612.5) };
        const usual = [], wide = [];
        await measurer(fixtureFetch(usual)).measure([GARDEN, far]);
        await measurer(fixtureFetch(wide), { maxWindowM: 1200 }).measure([GARDEN, far]);
        const coverages = calls => calls.filter(url => url.includes('GetCoverage')).length;
        expect(coverages(usual)).toBe(4);
        expect(coverages(wide)).toBe(2);
        expect(survey.windowsFor([{ metric: { type: 'Polygon', coordinates: [[[0, 0], [5, 0], [5, 5], [0, 0]]] } }, { metric: { type: 'Polygon', coordinates: [[[900, 0], [905, 0], [905, 5], [900, 0]]] } }], 1200)).toHaveLength(1);
    });
    it('cuts a view into a core and at most four strips, not a grid of small windows', () => {
        const project = proj4('EPSG:4326', EA.proj4);
        const entries = [];
        for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) {
            const x = 531350 + i * 45, y = 184600 + j * 45;
            entries.push({ id: `${i}:${j}`, metric: { type: 'Polygon', coordinates: [[[x, y], [x + 8, y], [x + 8, y + 8], [x, y + 8], [x, y]]] } });
        }
        const windows = survey.windowsAround(entries, [531350, 184600], 250);
        expect(windows).toHaveLength(5);
        expect(windows[0].members.every(entry => entry.metric.coordinates[0][0].every((v, k) => Math.abs(v - [531350, 184600][k]) <= 125))).toBe(true);
        expect(project).toBeTruthy();
    });

    it('measures each building once per session', async () => {
        const calls = [];
        const heights = measurer(fixtureFetch(calls));
        await heights.measure([HOUSE]);
        const first = calls.length;
        await heights.measure([HOUSE]);
        expect(calls.length).toBe(first);
    });

    it('makes a measured height known to relative rule terms', async () => {
        const result = (await measurer(fixtureFetch()).measure([HOUSE])).get('house');
        const entry = { id: 'house', geometry: HOUSE.geometry, height_m: null, floors: null };
        expect(terms.buildingHeight(entry).known).toBe(false);
        const measured = terms.buildingHeight(survey.withMeasuredHeight(entry, result));
        expect(measured).toMatchObject({ known: true, source: 'measured' });
        expect(measured.heightM).toBeCloseTo(9.16, 2);
        const parcel = turf.buffer(turf.feature(HOUSE.geometry), 3, { units: 'meters' });
        const context = terms.existingContext({ parcel, buildings: [survey.withMeasuredHeight(entry, result)], geometryOps: turf });
        expect(terms.evaluate({ of: 'existingHeight', add: 1, addUnit: 'storeys' }, context, { storeyHeightM: 3 }).value).toBeCloseTo(12.16, 2);
    });

    // The best measure available: the survey's height replaces a tagged height and storeys × 3 m (the
    // house is 2 storeys in this entry, 6 m), keeps the storey count, and the source's height stands
    // where the survey sees no building.
    it('puts the survey\'s height in place of a tagged or storey height, and keeps the source\'s where it has none', async () => {
        const storeys = { id: 'house', geometry: HOUSE.geometry, height_m: null, floors: 2 };
        const tagged = { id: 'tagged', geometry: HOUSE.geometry, height_m: 12, floors: null };
        const garden = { id: 'garden', geometry: GARDEN.geometry, height_m: null, floors: 2 };
        expect(terms.buildingHeight(storeys)).toMatchObject({ known: true, source: 'levels', heightM: 6 });
        const [house, tag, empty] = await survey.withSurveyedHeights(measurer(fixtureFetch()), [storeys, tagged, garden]);
        expect(terms.buildingHeight(house)).toMatchObject({ known: true, source: 'measured', survey: { id: EA.id } });
        expect(terms.buildingHeight(house).heightM).toBeCloseTo(9.16, 2);
        expect(house.floors).toBe(2);
        expect(terms.buildingHeight(tag).heightM).toBeCloseTo(9.16, 2);
        expect(empty).toBe(garden);
        expect(terms.buildingHeight(empty)).toMatchObject({ source: 'levels', heightM: 6 });
    });

    // MCP parity: an agent's parcel context (backend/planning/restrictions.js) measures the same way.
    it('gives an agent the measured height in an English parcel\'s existing context', async () => {
        const serve = fixtureFetch();
        const fetchImpl = async url => {
            const parsed = new URL(url);
            if (parsed.host !== 'www.planning.data.gov.uk') return serve(url);
            if (parsed.pathname === '/entity.geojson') return answer({ type: 'FeatureCollection', features: [] });
            return answer({ entities: [], links: {} });
        };
        const parcel = turf.buffer(turf.feature(HOUSE.geometry), 3, { units: 'meters' });
        const result = await parcelRestrictions({ city: 'london', parcel, buildings: [{ id: 'way/31026824', geometry: HOUSE.geometry, height_m: null, floors: 2 }], fetchImpl });
        // The server takes the outline to the survey's grid by the official OSTN15 grid, 1.8 m west of
        // where the survey's own definition puts it here: a slightly different set of cells, 9.15 m.
        expect(result.existing.heightM).toBeCloseTo(9.149, 2);
        expect(result.existing.buildings[0]).toMatchObject({ known: true, source: 'measured', survey: { id: EA.id, surveyedFrom: '2017-12-07' } });
    });
    it('gives a draft its existing buildings with measured heights, and counts those a survey covers but does not measure', async () => {
        const feature = (record, properties) => ({ type: 'Feature', properties: { id: record.id, source: 'osm', floors: null, ...properties }, geometry: record.geometry });
        const { records, unmeasured } = await surveyedHeights([feature(HOUSE, { height_m: 12 }), feature(GARDEN, { height_m: null })],
            { fetchImpl: fixtureFetch(), idOf: record => `${record.properties.source}:${record.properties.id}` });
        // The house's tagged 12 m gives way to the measurement; the garden, where the survey sees no building, keeps its own (none).
        expect(records[0].properties).toMatchObject({ height_source: 'measured', height_survey: { id: EA.id } });
        expect(records[0].properties.height_m).toBeCloseTo(9.149, 2);
        expect(records[1].properties.height_m).toBeNull();
        expect(unmeasured).toBe(1);
    });
});

describe('a few buildings measured with the buildings around them', () => {
    // Six houses of Cranbourne Drive, Harrow (fixtures/height-survey/cranbourne-roofs.json) as a survey
    // service answers for them: their heights above ground as the surface over level ground, and their
    // OpenStreetMap outlines back in WGS84. A grid of heights as the one-band float GeoTIFF a WCS sends.
    const saved = JSON.parse(readFileSync(new URL('./fixtures/height-survey/cranbourne-roofs.json', import.meta.url), 'utf8'));
    const tiffOf = ({ values, width, height, pixel, minx, maxy }) => {
        const entries = [[256, 4, [width]], [257, 4, [height]], [258, 3, [32]], [259, 3, [1]], [273, 4, [0]], [277, 3, [1]], [278, 4, [height]],
            [279, 4, [width * height * 4]], [339, 3, [3]], [33550, 12, [pixel, pixel, 0]], [33922, 12, [0, 0, 0, minx, maxy, 0]]];
        const ifdAt = 8, scaleAt = ifdAt + 2 + entries.length * 12 + 4, tieAt = scaleAt + 24, stripAt = tieAt + 48;
        const view = new DataView(new ArrayBuffer(stripAt + width * height * 4));
        view.setUint16(0, 0x4949, true); view.setUint16(2, 42, true); view.setUint32(4, ifdAt, true); view.setUint16(ifdAt, entries.length, true);
        entries.forEach(([tag, type, list], index) => {
            const at = ifdAt + 2 + index * 12;
            view.setUint16(at, tag, true); view.setUint16(at + 2, type, true); view.setUint32(at + 4, list.length, true);
            if (type === 12) { const where = tag === 33550 ? scaleAt : tieAt; view.setUint32(at + 8, where, true); list.forEach((value, k) => view.setFloat64(where + k * 8, value, true)); }
            else if (type === 3) view.setUint16(at + 8, list[0], true);
            else view.setUint32(at + 8, tag === 273 ? stripAt : list[0], true);
        });
        values.forEach((value, index) => view.setFloat32(stripAt + index * 4, value ?? NaN, true));
        return new Uint8Array(view.buffer);
    };
    const ROOFS = tiffOf(saved), GROUND = tiffOf({ ...saved, values: saved.values.map(() => 0) });
    const streetFetch = (calls = []) => async url => {
        calls.push(url);
        return url.includes(EA.surface.coverageId) ? answer(ROOFS) : url.includes(EA.terrain.coverageId) ? answer(GROUND) : answer({ features: [] });
    };
    const houses = saved.outlines.map(({ id, ring }) => ({ id, geometry: { type: 'Polygon', coordinates: [ring.map(c => toWgs.forward(c))] } }));
    // The third is drawn 2 m off its roof, as its neighbours are.
    const first = houses[2], others = houses.filter(house => house !== first);
    // The building source's answer for some regions: the six houses, recording what was asked.
    const around = (asked = []) => async regions => { asked.push(regions); return houses; };

    it('reads the roof of one house with its outline slid onto the roofs with its neighbours\', and alone only where it is drawn', async () => {
        // Alone the outline stays as drawn, 2 m off: the roof is read by the part of it under the
        // outline, 0.3 m lower than with the outline on it.
        const alone = (await measurer(streetFetch()).measure([first])).get(first.id);
        expect(alone.heightM).toBeCloseTo(8.64, 1);
        expect(alone.eaveRead).toBe(true);
        expect(alone.eaveM).toBeCloseTo(5.95, 1);
        expect(alone.slidM).toBeUndefined();
        const asked = [], requests = [];
        const results = await measurer(streetFetch(requests)).measure([first], { neighboursOf: around(asked) });
        // Only the house asked about is answered, read as when the six are measured together.
        expect([...results.keys()]).toEqual([first.id]);
        expect(results.get(first.id)).toMatchObject({ eaveRead: true, roof: 'pitched', slidM: [-2, -1] });
        expect(results.get(first.id).eaveM).toBeCloseTo(6.22, 1);
        expect(results.get(first.id)).toEqual((await measurer(streetFetch()).measure(houses)).get(first.id));
        // The building source was asked once, for one region reaching 50 m around the house.
        expect(asked).toHaveLength(1);
        expect(asked[0]).toHaveLength(1);
        const toGrid = proj4('EPSG:4326', EA.proj4);
        const extent = ring => { const points = ring.map(c => toGrid.forward(c)); return [0, 1].flatMap(axis => [Math.min(...points.map(p => p[axis])), Math.max(...points.map(p => p[axis]))]); };
        const [west, east, south, north] = extent(asked[0][0].coordinates[0]), [w, e, s, n] = extent(first.geometry.coordinates[0]);
        for (const reach of [w - west, east - e, s - south, north - n]) { expect(reach).toBeGreaterThan(49); expect(reach).toBeLessThan(53); }
        // One window held them all: its two coverages and the flight dates.
        expect(requests).toHaveLength(3);
    });

    it('takes from a wider answer only the buildings near the one asked about, and keeps their readings for the session', async () => {
        const requests = [], asked = [];
        const heights = measurer(streetFetch(requests));
        // A map's cells answer with every building they hold: here also a house 30 km away and one 200 m
        // along the street, which would share the window and widen it.
        const far = { ...HOUSE, id: 'far' }, [x, y] = saved.outlines[0].ring[0];
        const beyond = { id: 'beyond', geometry: metricRect(x + 200, y, x + 208, y + 8) };
        await heights.measure([first], { neighboursOf: async regions => { asked.push(regions); return [...houses, far, beyond]; } });
        expect(requests).toHaveLength(3);
        const [, west, east] = /subset=E\(([\d.]+),([\d.]+)\)/.exec(decodeURIComponent(requests.find(url => url.includes(EA.surface.coverageId))));
        expect(east - west).toBeLessThan(150);
        // The house next door was read with the first: asking about it reads nothing and asks for no neighbours.
        const next = await heights.measure([others[0]], { neighboursOf: around(asked) });
        expect(next.get(others[0].id)).toMatchObject({ eaveRead: true, slidM: [-2, -1] });
        expect(requests).toHaveLength(3);
        expect(asked).toHaveLength(1);
        // The far house was not: it is read when asked about.
        await heights.measure([far]);
        expect(requests.length).toBeGreaterThan(3);
    });

    it('places a house among neighbours measured before, whose readings stay as they were', async () => {
        const heights = measurer(streetFetch());
        const earlier = await heights.measure(others);
        const one = (await heights.measure([first], { neighboursOf: around() })).get(first.id);
        expect(one).toMatchObject({ eaveRead: true, slidM: [-2, -1] });
        const again = await heights.measure(others);
        for (const house of others) expect(again.get(house.id)).toBe(earlier.get(house.id));
    });

    it('reads no window that holds only neighbours', async () => {
        // Two houses asked about 1.2 km apart are two windows of the 600 m grid; a neighbour of the far
        // one falls in the cell between them, where nothing was asked.
        const x0 = Math.min(...saved.outlines.map(({ ring }) => ring[0][0])), y = saved.outlines[0].ring[0][1];
        const east = { id: 'east', geometry: metricRect(x0 + 1210, y, x0 + 1218, y + 8) };
        const between = { id: 'between', geometry: metricRect(x0 + 1185, y, x0 + 1193, y + 8) };
        const requests = [];
        const results = await measurer(streetFetch(requests)).measure([first, east], { neighboursOf: async () => [...others, between] });
        expect([...results.keys()]).toEqual([first.id, 'east']);
        // Two windows of two coverages each, and the flight dates.
        expect(requests).toHaveLength(5);
    });

    it('leaves nothing unhandled when a question is withdrawn while its buildings and their neighbours are read', async () => {
        const stop = new AbortController(), unhandled = [], note = reason => unhandled.push(reason);
        const started = [];
        const hanging = (url, { signal }) => new Promise((_, reject) => { started.push(url); signal.addEventListener('abort', () => reject(signal.reason)); });
        process.on('unhandledRejection', note);
        try {
            const reading = measurer(hanging).measure([first, others[0]], { signal: stop.signal, neighboursOf: around() });
            const failed = expect(reading).rejects.toThrow('withdrawn');
            // The window's requests are under way before the question is withdrawn.
            await vi.waitFor(() => expect(started.length).toBeGreaterThanOrEqual(2));
            stop.abort(new Error('withdrawn'));
            await failed;
            await new Promise(resolve => setImmediate(resolve));
            expect(unhandled).toEqual([]);
        } finally { process.off('unhandledRejection', note); }
    });

    it('asks for no neighbours of a dozen buildings, nor of buildings it has measured', async () => {
        const asked = [], heights = measurer(streetFetch());
        const dozen = houses.flatMap(house => [house, { ...house, id: `${house.id}-again` }]);
        await heights.measure(dozen, { neighboursOf: around(asked) });
        await heights.measure([first], { neighboursOf: around(asked) });
        expect(asked).toHaveLength(0);
        // Eleven are few: one region each.
        await measurer(streetFetch()).measure(dozen.slice(0, 11), { neighboursOf: around(asked) });
        expect(asked.map(regions => regions.length)).toEqual([11]);
    });

    it('measures a house alone when the buildings around it cannot be read, and says so', async () => {
        const said = [];
        const neighboursOf = async () => { throw new Error('The building data for this land is incomplete.'); };
        const result = (await measurer(streetFetch(), { log: text => said.push(text) }).measure([first], { neighboursOf })).get(first.id);
        expect(result.heightM).toBeCloseTo(8.64, 1);
        expect(result.slidM).toBeUndefined();
        expect(said).toEqual([expect.stringMatching(/buildings around 1 to measure could not be read \(The building data for this land is incomplete\.\)/)]);
    });

    it('gives a draft one existing house measured with the houses around it, which a later draft finds measured', async () => {
        const requests = [], asked = [], fetchImpl = streetFetch(requests);
        const record = house => ({ type: 'Feature', properties: { id: house.id.slice('osm:'.length), source: 'osm', floors: 2 }, geometry: house.geometry });
        const idOf = feature => `${feature.properties.source}:${feature.properties.id}`;
        const one = await surveyedHeights([record(first)], { fetchImpl, idOf, neighboursOf: around(asked) });
        expect(one.records[0].properties.height_m).toBeCloseTo(8.65, 1);
        expect(asked.map(regions => regions.length)).toEqual([1]);
        expect(requests).toHaveLength(3);
        // The house next door was measured in that window under the key a draft asks by.
        const next = await surveyedHeights([record(others[0])], { fetchImpl, idOf, neighboursOf: around(asked) });
        expect(next.records[0].properties.height_survey.id).toBe(EA.id);
        expect(requests).toHaveLength(3);
        expect(asked).toHaveLength(1);
    });
});
