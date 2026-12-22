// The effects of a design on its neighbouring plots (frontend/js/planning/neighbour-effects.js):
// the sky a wall sees, garden sunlight on 21 March and the nearest facing wall, before and after.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const effects = require('../../frontend/js/planning/neighbour-effects.js');
const sunCalc = require('../../frontend/vendor/suncalc-1.9.0/suncalc.js');

const LNG = -0.1, LAT = 51.5;
const { lngLat } = effects.projector(LNG, LAT);
// A rectangle given in metres east and north of the origin, as a lng/lat Polygon.
const rect = (x0, y0, x1, y1) => ({ type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(lngLat)] });
const SUN = effects.sunPath(sunCalc, '2026-03-21', LAT, LNG);

// A street block: the site is the whole row south of a shared back line (y 0–30), a neighbour north
// of it (y 30–60) has its house at the far end, and one plot lies far to the east.
const SITE = rect(-100, 0, 110, 30);
const NORTH = { id: 'north', geometry: rect(0, 30, 10, 60) };
const FAR = { id: 'far', geometry: rect(400, 0, 410, 30) };
const NORTH_HOUSE = { id: 'north-house', geometry: rect(1, 50, 9, 58), heightM: 7 };
const OLD_HOUSE = { id: 'old-house', geometry: rect(1, 2, 9, 10), heightM: 7 };

// England's guides as configured (frontend/data/planning-sources.json, rule set gb-eng-planning).
const config = JSON.parse(readFileSync(new URL('../../frontend/data/planning-sources.json', import.meta.url), 'utf8'));
const ENGLAND = config.ruleSets.find(ruleSet => ruleSet.id === 'gb-eng-planning').neighbourGuides;
const assess = (proposed, guides = ENGLAND) => effects.assess({ site: [SITE], lots: [NORTH, FAR], existing: [NORTH_HOUSE, OLD_HOUSE], proposed, sun: SUN, guides });

describe('vertical sky component', () => {
    it('is 39.6 % for a wall with nothing in front of it', () => {
        expect(effects.skyComponent([], 0, 0, 1.6, 0, 1)).toBeCloseTo(39.6, 0);
    });
    it('is about 27 % behind a long obstruction 25° above the window', () => {
        const project = effects.projector(LNG, LAT).point;
        const wall = { parts: [{ rings: [[[-500, 20], [500, 20], [500, 21], [-500, 21], [-500, 20]]], box: [-500, 20, 500, 21] }],
            box: [-500, 20, 500, 21], heightM: 1.6 + 20 * Math.tan(25 * Math.PI / 180) };
        expect(project).toBeTypeOf('function');
        expect(effects.skyComponent([wall], 0, 0, 1.6, 0, 1)).toBeGreaterThan(26);
        expect(effects.skyComponent([wall], 0, 0, 1.6, 0, 1)).toBeLessThan(28.5);
    });
});

describe('effects on neighbouring plots', () => {
    it('lists nothing when the design is the house it replaces', () => {
        expect(assess([{ id: 'new', geometry: OLD_HOUSE.geometry, heightM: 7 }]).lots).toEqual([]);
    });

    it('finds the garden, sky and distance a tall slab south of a neighbour takes, and leaves a far plot out', () => {
        const result = assess([{ id: 'slab', geometry: rect(-100, 2, 110, 28), heightM: 30 }]);
        expect(result.lots.map(lot => lot.id)).toEqual(['north']);
        const [north] = result.lots;
        expect(north.status).toBe('fail');
        expect(north.direction).toBe('n');
        // The garden lay north of a two-storey house; a 30 m slab along the back line takes its sun.
        expect(north.garden.before).toBeGreaterThan(0.5);
        expect(north.garden.after).toBeLessThan(0.5);
        expect(north.garden.status).toBe('fail');
        // The house's back wall faces the slab 22 m away, 30 m tall: well under 27 %.
        expect(north.sky.after).toBeLessThan(27);
        expect(north.sky.after).toBeLessThan(0.8 * north.sky.before);
        expect(north.sky.status).toBe('fail');
        expect(north.distance.after).toBeCloseTo(22, 0);
        expect(north.distance.before).toBeCloseTo(40, 0);
        // 22 m is still beyond the 21 m guide, so a closer wall there is no effect.
        expect(north.distance.status).toBe('same');
    });

    it("leaves a narrow tower's side light alone but still counts the sky it takes", () => {
        const [north] = assess([{ id: 'tower', geometry: rect(1, 2, 9, 28), heightM: 30 }]).lots;
        // Morning and evening sun reach the garden past an 8 m wide tower.
        expect(north.garden.status).toBe('same');
        // It still meets the 27 % level: a minor loss.
        expect(north.sky.status).toBe('minor');
        expect(north.sky.after).toBeGreaterThan(27);
    });

    it('reads the steepest line from a plot boundary to the design under a street code\'s 30° guide (Strong Suburbs para. 54)', () => {
        const code = require('../../frontend/js/planning/eligibility.js').get('gb-strong-suburbs-street-code', '2021').neighbourGuides;
        // The north plot's boundary is 30 m north of the site's south edge; a house 20 m deep from y = 2 stands 8 m from it.
        const tall = { id: 'slab', geometry: rect(1, 2, 9, 22), heightM: 9 }, low = { id: 'low', geometry: rect(1, 2, 9, 10), heightM: 7 };
        const lot = id => effects.assess({ site: [SITE], lots: [NORTH], existing: [OLD_HOUSE], proposed: [id], guides: code }).lots.find(entry => entry.id === 'north');
        const beyond = lot(tall);
        // atan(9 / 8) ≈ 48.4° after, atan(7 / 20) ≈ 19.3° before.
        expect(beyond.boundary).toMatchObject({ degrees: 30, effect: 'compensation', status: 'fail' });
        expect(beyond.boundary.after).toBeCloseTo(48.37, 1);
        expect(beyond.boundary.before).toBeCloseTo(19.29, 1);
        expect(beyond.boundary.runM).toBeCloseTo(8, 1);
        expect(beyond.boundary.heightM).toBeCloseTo(9, 1);
        expect(beyond.boundary.excessM).toBeCloseTo(9 - 8 * Math.tan(30 * Math.PI / 180), 1);
        expect(beyond.boundary.marks.some(mark => mark.type === 'triangle' && mark.role === 'guide')).toBe(true);
        expect(beyond.boundary.marks.some(mark => mark.type === 'triangle' && mark.role === 'excess')).toBe(true);
        expect(beyond.boundary.marks.some(mark => mark.type === 'point' && mark.role === 'boundary')).toBe(true);
        expect(effects.snapshot(beyond, code)).toMatchObject({ rights: ['outlook'], readings: [{ kind: 'boundary', guide: 30, grade: 'fail' }] });
        // The house it replaces, rebuilt as it was: nothing changes, nothing is listed.
        expect(lot(low)).toBeUndefined();
        // England's own guides take no boundary reading.
        expect(assess([tall]).lots.find(entry => entry.id === 'north')?.boundary ?? null).toBeNull();
    });
    it('takes only the readings a place has guides for, with its thresholds', () => {
        const slab = [{ id: 'slab', geometry: rect(-100, 2, 110, 28), heightM: 30 }];
        // No guides: nothing is measured.
        expect(assess(slab, {}).lots).toEqual([]);
        // Only a sky guide: no garden or distance reading, and a laxer threshold turns fail into within.
        const [skyOnly] = assess(slab, { sky: { percent: 27, ratio: 0.8 } }).lots;
        expect(skyOnly.garden ?? null).toBe(null);
        expect(skyOnly.distance ?? null).toBe(null);
        expect(skyOnly.sky.status).toBe('fail');
        const [lax] = assess(slab, { sky: { percent: 5, ratio: 0.1 } }).lots;
        expect(lax.sky.status).toBe('minor');
        // A 30 m distance guide makes the 22 m wall a failure the 21 m one does not.
        const [far] = assess(slab, { distance: { metres: 30 } }).lots;
        expect(far.distance.status).toBe('fail');
    });

    it('calls a facing wall closer than 21 m beyond the guide', () => {
        const [north] = assess([{ id: 'block', geometry: rect(1, 2, 9, 35), heightM: 6 }]).lots;
        expect(north.distance.after).toBeCloseTo(15, 0);
        expect(north.distance.status).toBe('fail');
    });

    it('groups plots beyond a guide before those within, each by its largest loss, and filters by reading', () => {
        const worstOf = readings => ['fail', 'below', 'minor'].find(grade => readings.some(r => r?.status === grade));
        const lot = (id, garden, sky, distance) => ({ id, distanceM: 1, status: worstOf([garden, sky, distance]), garden, sky, distance });
        const small = lot('small', { before: 1, after: 0.9, status: 'minor' }, null, null);
        const big = lot('big', null, { before: 30, after: 25, status: 'below' }, null);
        const failing = lot('failing', { before: 0.6, after: 0.45, status: 'fail' }, { before: 30, after: 29, status: 'minor' }, null);
        const near = lot('near', null, null, { before: null, after: 10.5, guideM: 21, status: 'fail' });
        const [beyond, below, minor] = effects.arrange([small, big, failing, near]);
        // near: 10.5 m is half way inside 21 m (0.5); failing: a quarter of its garden sun (0.25).
        expect(beyond.map(l => l.id)).toEqual(['near', 'failing']);
        expect(below.map(l => l.id)).toEqual(['big']);
        expect(minor.map(l => l.id)).toEqual(['small']);
        // By sky alone: big is below the level, failing's sky a minor loss; the others drop out.
        const bySky = effects.arrange([small, big, failing, near], { kind: 'sky' });
        expect(bySky.map(group => group.map(l => l.id))).toEqual([[], ['big'], ['failing']]);
        expect(effects.changes(failing)).toEqual([{ kind: 'garden', status: 'fail' }, { kind: 'sky', status: 'minor' }]);
    });

    it('grades a loss red beyond the guide, orange under its level within the allowance, green above the level', () => {
        // The garden guide: half the garden, or 0.8 times before.
        const [lot] = assess([{ id: 'slab', geometry: rect(-100, 2, 110, 28), heightM: 30 }], { garden: ENGLAND.garden }).lots;
        expect(lot.garden.status).toBe('fail');
        const grade = (before, after) => assess([{ id: 'slab', geometry: rect(-100, 2, 110, 28), heightM: 30 }],
            { garden: { ...ENGLAND.garden, share: before, ratio: after } }).lots[0]?.garden.status;
        // A level of 0 is always met: any loss is minor.
        expect(grade(0, 0.8)).toBe('minor');
        // A level of 1 with no allowance left (ratio 0) is under the level but within the allowance.
        expect(grade(1, 0)).toBe('below');
    });

    it('takes the 25° test from windows facing the design, as a first check the sky reading then decides', () => {
        // The slab's face is 22 m from the house's back wall and 30 m tall: about 52° above a window.
        const slab = [{ id: 'slab', geometry: rect(-100, 2, 110, 28), heightM: 30 }];
        const [north] = assess(slab).lots;
        expect(north.angle.after).toBeCloseTo(Math.atan2(30 - 1.6, 22) * 180 / Math.PI, 0);
        expect(north.angle.degrees).toBe(25);
        // England names the sky reading as the detailed one: the crossed test grades nothing itself.
        expect(north.angle.status).toBe('screen');
        expect(north.status).toBe('fail');
        // Without a sky guide to follow it, crossing the line is the finding.
        expect(assess(slab, { angle: { degrees: 25 } }).lots[0].angle.status).toBe('fail');
        // A two-storey block 22 m away stays under 25°: no reading listed.
        expect(assess([{ id: 'low', geometry: rect(-100, 2, 110, 28), heightM: 8 }], { angle: { degrees: 25 } }).lots).toEqual([]);
        // Drawn: the window 1.6 m up the wall, the guide's plane rising from it, the line to the slab's top.
        const roles = north.angle.marks.map(mark => `${mark.type}:${mark.role}`);
        expect(roles).toEqual(['point:window', 'plane:guide', 'line:guide', 'line:measured']);
        const [window] = north.angle.marks[0].points;
        expect(window[2]).toBeCloseTo(1.6, 5);
        // On the back wall (y = 50), just off its face.
        expect(window[1]).toBeCloseTo(lngLat([0, 49.95])[1], 6);
        expect(north.angle.marks[3].points[1][2]).toBe(30);
    });

    it('takes the 45° test for an extension beside a window, in plan and elevation', () => {
        // Two plots side by side; the neighbour's back wall faces south at y = 15. The design is a
        // house next door with an extension 10 m deep along the shared side.
        const neighbour = { id: 'neighbour', geometry: rect(0, 0, 10, 30) };
        const site = rect(10, 0, 30, 30);
        const house = { id: 'house', geometry: rect(0.5, 15, 9.5, 25), heightM: 7 };
        const run = (heightM, guides) => effects.assess({ site: [site], lots: [neighbour], existing: [house],
            proposed: [{ id: 'main', geometry: rect(11, 15, 21, 25), heightM: 7 }, { id: 'extension', geometry: rect(11, 5, 15, 15), heightM }], sun: SUN, guides }).lots;
        // Two storeys: the nearest window (about 2.5 m from the extension) lies past both lines.
        const [lot] = run(6, { splay: { degrees: 45 } });
        expect(lot.splay.status).toBe('fail');
        expect(lot.splay.after).toBeGreaterThan(0);
        expect(lot.splay.marks.map(mark => `${mark.type}:${mark.role}`)).toEqual(['point:window', 'line:guide', 'line:guide', 'line:measured']);
        // England names the sky reading as the detailed one.
        expect(run(6, ENGLAND)[0].splay.status).toBe('screen');
        // One storey: the elevation line from its top passes under the window.
        expect(run(3, { splay: { degrees: 45 } })).toEqual([]);
    });

    it('keeps a crossed first check out of the harm and the grade groups', () => {
        const lot = { id: 'a', distanceM: 5, status: 'minor', sky: { before: 39, after: 30, status: 'minor' },
            angle: { before: 0, after: 40, degrees: 25, status: 'screen' } };
        expect(effects.harm(lot)).toBeCloseTo(9 / 39, 5);
        expect(effects.harm(lot, 'angle')).toBeCloseTo(15 / 65, 5);
        expect(effects.arrange([lot], { kind: 'angle' }).map(group => group.length)).toEqual([0, 0, 1]);
        expect(effects.changes(lot)).toEqual([{ kind: 'sky', status: 'minor' }, { kind: 'angle', status: 'screen' }]);
    });

    it('marks where a garden loses its hours of sun', () => {
        const [north] = assess([{ id: 'slab', geometry: rect(-100, 2, 110, 28), heightM: 30 }]).lots;
        const [lost] = north.garden.marks;
        expect(lost.role).toBe('lost');
        expect(lost.points.length).toBeGreaterThan(10);
        // On the plot (x 0–10, y 30–60), on the ground.
        const [w, s] = lngLat([0, 30]), [e, n] = lngLat([10, 60]);
        expect(lost.points.every(([lng, lat, z]) => lng >= w && lng <= e && lat >= s && lat <= n && z < 1)).toBe(true);
    });

    it('draws the 21 m guide from the window towards the design, and the nearer wall short of it', () => {
        const [north] = assess([{ id: 'block', geometry: rect(1, 2, 9, 35), heightM: 6 }]).lots;
        const guide = north.distance.marks.find(mark => mark.role === 'guide'), measured = north.distance.marks.find(mark => mark.role === 'measured');
        const length = mark => { const [a, b] = mark.points.map(([lng, lat]) => effects.projector(LNG, LAT).point([lng, lat])); return Math.hypot(b[0] - a[0], b[1] - a[1]); };
        expect(length(guide)).toBeCloseTo(21, 1);
        expect(length(measured)).toBeCloseTo(north.distance.after, 1);
        expect(guide.points[0]).toEqual(measured.points[0]);
    });
    it('draws the boundary guide rising at its angle under the line to the design\'s top', () => {
        const code = require('../../frontend/js/planning/eligibility.js').get('gb-strong-suburbs-street-code', '2021').neighbourGuides;
        const [north] = effects.assess({ site: [SITE], lots: [NORTH], existing: [OLD_HOUSE], proposed: [{ id: 'slab', geometry: rect(1, 2, 9, 22), heightM: 9 }], guides: code }).lots;
        const guide = north.boundary.marks.find(mark => mark.role === 'guide'), measured = north.boundary.marks.find(mark => mark.role === 'measured');
        // 8 m from the boundary: the 30° line is 0.1 + 8·tan30° ≈ 4.72 m high there, the building 9 m.
        expect(guide.points[1][2]).toBeCloseTo(0.1 + 8 * Math.tan(30 * Math.PI / 180), 1);
        expect(measured.points[1][2]).toBe(9);
        expect(guide.points[0]).toEqual(measured.points[0]);
    });
    it('plays a garden\'s 21 March: the same points and share of 2 hours as the garden reading, in sun before and in shade after', () => {
        const slab = { id: 'slab', geometry: rect(-100, 2, 110, 28), heightM: 30 };
        const [north] = assess([slab]).lots;
        const day = effects.sunDay(sunCalc, '2026-03-21', LAT, LNG);
        // In the order of the day, every 10 minutes while the sun is up: the garden reading's positions.
        expect(day.positions.map(p => p.altitude).sort((a, b) => b - a)).toEqual(SUN.positions.map(p => p.altitude));
        expect(day.positions.every((p, i) => !i || p.instant - day.positions[i - 1].instant === 600000)).toBe(true);
        const played = effects.gardenDay({ site: [SITE], existing: [NORTH_HOUSE, OLD_HOUSE], proposed: [slab], lot: NORTH, day, guide: ENGLAND.garden });
        expect(played.steps).toHaveLength(day.positions.length);
        expect(played.share.before).toBeCloseTo(north.garden.before, 9);
        expect(played.share.after).toBeCloseTo(north.garden.after, 9);
        // At noon most of the garden is in sun before the slab and little of it after.
        const noon = played.steps[Math.floor(played.steps.length / 2)];
        const lit = list => list.reduce((sum, on) => sum + on, 0);
        expect(lit(noon.before)).toBeGreaterThan(lit(noon.after));
        expect(lit(noon.before)).toBeGreaterThan(played.points.length / 2);
        // The points the reading marks as losing their hours lose them here too.
        const lost = played.points.filter((_, i) => played.hours.before[i] >= 2 && played.hours.after[i] < 2);
        expect(lost.length).toBe(north.garden.marks[0].points.length);
        // A plot all under a house that stays has no garden.
        expect(effects.gardenDay({ site: [SITE], existing: [NORTH_HOUSE], proposed: [slab], lot: { geometry: rect(2, 51, 8, 57) }, day, guide: ENGLAND.garden })).toBeNull();
    });
    it('counts sun on 21 March only while the sun is up', () => {
        expect(SUN.positions.length * SUN.stepMin).toBeGreaterThan(11.5 * 60);
        expect(SUN.positions.length * SUN.stepMin).toBeLessThan(12.7 * 60);
        expect(SUN.positions.every(position => position.altitude > 0)).toBe(true);
    });
});

// Sunlight to windows over the year (BRE BR 209 3.2): the sun weighted by the place's sunshine
// records (frontend/data/sunshine-records.json), graded against England's sunlight guide.
const STATION = JSON.parse(readFileSync(new URL('../../frontend/data/sunshine-records.json', import.meta.url), 'utf8')).stations[0];
const YEAR = effects.sunYear(sunCalc, 2026, LAT, LNG, STATION.monthHours, ENGLAND.sunlight.winter);
const assessYear = (proposed, guides = ENGLAND) => effects.assess({ site: [SITE], lots: [NORTH, FAR], existing: [NORTH_HOUSE, OLD_HOUSE], proposed, sun: SUN, year: YEAR, guides });

describe('sunlight to windows over the year', () => {
    it("weights the year's sun by each month's recorded sunshine, so open ground gets the records' total", () => {
        const recorded = STATION.monthHours.reduce((sum, hours) => sum + hours, 0);
        expect(YEAR.total).toBeCloseTo(recorded, 0);
        expect(YEAR.equatorY).toBe(-1);
        // 21 September to 21 March is winter: some positions are, some are not.
        const winter = YEAR.positions.filter(position => position.winter).reduce((sum, position) => sum + position.weight, 0);
        expect(winter / YEAR.total).toBeGreaterThan(0.2);
        expect(winter / YEAR.total).toBeLessThan(0.4);
    });

    it('takes the sun a tall slab south of a window takes, beyond the guide', () => {
        const [north] = assessYear([{ id: 'slab', geometry: rect(-100, 2, 110, 28), heightM: 60 }]).lots;
        // The house's south wall saw the low two-storey house beyond the back line; a 60 m slab 22 m
        // away rises 69° from the window, above London's highest sun, and blocks most of the year's.
        // (At 30 m, 52°, the summer midday sun still clears it.)
        expect(north.sunlight.before).toBeGreaterThan(25);
        expect(north.sunlight.after).toBeLessThan(25);
        expect(north.sunlight.before - north.sunlight.after).toBeGreaterThan(4);
        expect(north.sunlight.winterAfter).toBeLessThan(north.sunlight.winterBefore);
        expect(north.sunlight.status).toBe('fail');
        expect(north.sunlight.marks.find(mark => mark.role === 'window')).toBeTruthy();
        expect(north.sunlight.marks.filter(mark => mark.role === 'measured').length).toBeGreaterThan(0);
    });

    it('takes no sunlight reading for a window facing north, nor without sunshine records or a guide', () => {
        // A slab north of the house, no wider than it: only its north wall sees it, and no sun
        // comes from there.
        const behind = [{ id: 'behind', geometry: rect(1, 64, 9, 90), heightM: 30 }];
        const north = assessYear(behind).lots.find(lot => lot.id === 'north');
        expect(north.sky).toBeTruthy();
        expect(north.sunlight).toBeNull();
        const slab = [{ id: 'slab', geometry: rect(-100, 2, 110, 28), heightM: 30 }];
        expect(assess(slab).lots[0].sunlight).toBeNull();
        const { sunlight, ...withoutSunlight } = ENGLAND;
        expect(sunlight).toBeTruthy();
        expect(assessYear(slab, withoutSunlight).lots[0].sunlight).toBeNull();
    });

    it("grades by BRE's tests: under 25 % or 5 % in winter, under 0.8 times before, and over 4 % lost in the year", () => {
        const grade = (before, after) => effects.sunlightGrade(before, after, ENGLAND.sunlight);
        expect(grade({ annual: 40, winter: 10 }, { annual: 20, winter: 4 })).toBe('fail');
        // Winter alone under its level and its ratio, with more than 4 % lost over the year.
        expect(grade({ annual: 40, winter: 10 }, { annual: 34, winter: 4 })).toBe('fail');
        // Under the levels and the ratio, but only 4 % lost over the year: within the guide.
        expect(grade({ annual: 18, winter: 3 }, { annual: 14, winter: 2 })).toBe('below');
        // Under 25 % but at 0.8 times before or more: within the guide.
        expect(grade({ annual: 28, winter: 8 }, { annual: 23, winter: 7 })).toBe('below');
        // Still over both levels.
        expect(grade({ annual: 50, winter: 15 }, { annual: 40, winter: 10 })).toBe('minor');
        expect(grade({ annual: 50, winter: 15 }, { annual: 49.5, winter: 14.8 })).toBe('same');
    });

    it('computes pure clear-sky astronomical sunlight hours anywhere on Earth without weather records, flipping winter south of the equator', () => {
        const zagrebYear = effects.sunYear(sunCalc, 2026, 45.815, 15.982, null, effects.winterForLatitude(effects.DEFAULT_GUIDES.sunlight.winter, 45.815));
        expect(zagrebYear.basis).toBe('clear-sky');
        expect(zagrebYear.equatorY).toBe(-1);
        // Roughly half the year's 8760 hours are daylight at any latitude.
        expect(zagrebYear.total).toBeGreaterThan(4200);
        expect(zagrebYear.total).toBeLessThan(4650);
        const winterShare = zagrebYear.positions.filter(p => p.winter).reduce((s, p) => s + p.weight, 0) / zagrebYear.total;
        expect(winterShare).toBeGreaterThan(0.35);
        expect(winterShare).toBeLessThan(0.5);

        // Southern hemisphere (Auckland): noon sun is north (equatorY = +1) and winter flips to 03-21 → 09-21.
        const southWinter = effects.winterForLatitude({ from: '09-21', to: '03-21' }, -36.85);
        expect(southWinter).toEqual({ from: '03-21', to: '09-21' });
        const aucklandYear = effects.sunYear(sunCalc, 2026, -36.85, 174.76, null, southWinter);
        expect(aucklandYear.basis).toBe('clear-sky');
        expect(aucklandYear.equatorY).toBe(1);
        const southWinterShare = aucklandYear.positions.filter(p => p.winter).reduce((s, p) => s + p.weight, 0) / aucklandYear.total;
        expect(southWinterShare).toBeGreaterThan(0.35);
        expect(southWinterShare).toBeLessThan(0.5);

        // Assess with clear-sky year and DEFAULT_GUIDES: a tall south slab fails sunlight without station records.
        const clearYear = effects.sunYear(sunCalc, 2026, LAT, LNG, null, effects.DEFAULT_GUIDES.sunlight.winter);
        const [north] = effects.assess({ site: [SITE], lots: [NORTH], existing: [NORTH_HOUSE, OLD_HOUSE],
            proposed: [{ id: 'slab', geometry: rect(-100, 2, 110, 28), heightM: 60 }], sun: SUN, year: clearYear, guides: effects.DEFAULT_GUIDES }).lots;
        expect(north.sunlight).toBeTruthy();
        expect(north.sunlight.status).toBe('fail');
    });
});

describe('parametrized default guides and merging', () => {
    it('provides general clear-sky advisory guides and merges user/code overrides cleanly', () => {
        expect(effects.DEFAULT_GUIDES.binding).toBe(false);
        expect(effects.DEFAULT_GUIDES.sunlight.basis).toBe('clear-sky');
        const merged = effects.mergeGuides(null, { distance: { metres: 12 }, boundary: { degrees: 63 }, splay: null }, { markCustom: true });
        expect(merged.distance).toEqual({ metres: 12 });
        expect(merged.boundary).toEqual({ degrees: 63 });
        expect(merged.splay).toBeUndefined();
        expect(merged.garden).toEqual(effects.DEFAULT_GUIDES.garden);
        expect(merged.custom).toBe(true);
        // Original DEFAULT_GUIDES is never mutated.
        expect(effects.DEFAULT_GUIDES.distance.metres).toBe(21);
        expect(effects.DEFAULT_GUIDES.splay.degrees).toBe(45);
    });
});

describe('how far a plot is', () => {
    it("names a plot's distance from the design's nearest building, not from what it replaces or a bounding box", () => {
        const tri = { type: 'Polygon', coordinates: [[[12, 0], [40, 0], [40, 28], [12, 0]].map(lngLat)] };
        // A triangle whose bounding box comes within 2.8 m of the north plot's corner (10, 30); its
        // slope, the nearest side, runs 32/√2 m from it.
        const [north] = assess([{ id: 'triangle', geometry: tri, heightM: 60 }]).lots.filter(lot => lot.id === 'north');
        expect(north.distanceM).toBeCloseTo(32 / Math.SQRT2, 2);
        // A design 50 m east of the plot that replaces the old house 20 m south of it: from the plot's
        // corner (10, 30) to the design's (60, 28).
        const far = assess([{ id: 'far', geometry: rect(60, 2, 70, 28), heightM: 60 }]).lots.find(lot => lot.id === 'north');
        expect(far.distanceM).toBeCloseTo(Math.hypot(50, 2), 2);
    });
});

describe('first checks', () => {
    it('leaves out a plot whose only change is a crossed first check its detailed reading answers', () => {
        // A 0.2 m pole, 30 m tall, 20 m in front of the window at x = 3 on the north house's south wall:
        // 51° above that window, but too thin to take any of the sky its wall sees (swept every 2°).
        const pole = [{ id: 'pole', geometry: rect(2.9, 29.9, 3.1, 30.1), heightM: 30 }];
        const guides = { angle: { degrees: 25, then: 'sky' }, sky: { percent: 27, ratio: 0.8 } };
        const run = chosen => effects.assess({ site: [SITE], lots: [NORTH], existing: [NORTH_HOUSE], proposed: pole, sun: SUN, guides: chosen }).lots;
        // Without a deciding reading the crossed test is beyond the guide, so the window does see it.
        expect(run({ angle: { degrees: 25 } })[0].angle.status).toBe('fail');
        // With the sky deciding and no sky lost, nothing is listed.
        expect(run(guides)).toEqual([]);
    });
});

// The no-sky line (BRE BR 209 2.2.10–11): rooms of a plot's buildings from their estimated layouts.
describe('the no-sky line', () => {
    // The north house's living room across its south side (y 50–54), a 4 m window in its south wall,
    // its head 2.3 m above the floor.
    const room = { buildingId: 'north-house', level: 0, floorM: 0, kind: 'living',
        ring: [[1, 50], [9, 50], [9, 54], [1, 54], [1, 50]].map(lngLat), windows: [{ a: lngLat([3, 50]), b: lngLat([7, 50]), headM: 2.3 }] };
    const run = (proposed, rooms = [room]) => effects.noSky({ site: [SITE], existing: [NORTH_HOUSE, OLD_HOUSE], proposed, rooms, guide: ENGLAND.noSky });

    it("finds the room's working plane that loses its sight of the sky, beyond the guide", () => {
        const reading = run([{ id: 'slab', geometry: rect(-100, 2, 110, 28), heightM: 30 }]);
        // Before, a two-storey house 40 m off: the whole room sees sky. After, a 30 m slab 22 m off:
        // only the metre or so nearest the window still does (1.45 / 1.27 m in section).
        expect(reading.before).toBe(1);
        expect(reading.after).toBeGreaterThan(0.15);
        expect(reading.after).toBeLessThan(0.45);
        expect(reading.status).toBe('fail');
        expect(reading.room).toBe('living');
        expect(reading.rooms).toBe(1);
        expect(reading.marks.find(mark => mark.role === 'lost').points.length).toBeGreaterThan(10);
        expect(reading.marks.filter(mark => mark.role === 'window').length).toBe(1);
    });

    it("leaves a room alone when the design is no taller than what it replaces, and measures only the guide's rooms", () => {
        expect(run([{ id: 'same', geometry: OLD_HOUSE.geometry, heightM: 7 }]).status).toBe('same');
        expect(run([{ id: 'slab', geometry: rect(-100, 2, 110, 28), heightM: 30 }], [{ ...room, kind: 'bathroom' }])).toBeNull();
        // A window on another room's wall (another flat's living room) does not light this one.
        const elsewhere = { ...room, windows: [{ a: lngLat([3, 58]), b: lngLat([7, 58]), headM: 2.3 }] };
        expect(run([{ id: 'slab', geometry: rect(-100, 2, 110, 28), heightM: 30 }], [elsewhere])).toBeNull();
        // A room on the site (a building reaching across it) is not a neighbour's, and a room whose
        // windows look away from the design keeps its sky without being measured.
        const onSite = { ...room, ring: [[1, 10], [9, 10], [9, 14], [1, 14], [1, 10]].map(lngLat), windows: [{ a: lngLat([3, 10]), b: lngLat([7, 10]), headM: 2.3 }] };
        expect(run([{ id: 'slab', geometry: rect(-100, 2, 110, 28), heightM: 30 }], [onSite])).toBeNull();
        const facingAway = { ...room, ring: [[1, 54], [9, 54], [9, 58], [1, 58], [1, 54]].map(lngLat), windows: [{ a: lngLat([3, 58]), b: lngLat([7, 58]), headM: 2.3 }] };
        expect(run([{ id: 'slab', geometry: rect(-100, 2, 110, 28), heightM: 30 }], [facingAway])).toBeNull();
        // A room's own building never obstructs it.
        expect(run([{ id: 'same', geometry: OLD_HOUSE.geometry, heightM: 7 }]).before).toBe(1);
    });
});

describe('snapshot of an affected plot for an agreement', () => {
    const guides = { garden: { share: 0.5 }, sky: { percent: 27 }, angle: { degrees: 25, then: 'sky' }, distance: { metres: 21 } };
    it('keeps each changed reading with its guide and grade, and names the rights its graded readings are evidence of', () => {
        const lot = { id: 42, status: 'fail', distanceM: 12, direction: 'n',
            garden: { status: 'below', before: 0.71234567, after: 0.4 }, sky: { status: 'fail', before: 31.2, after: 22.4 },
            angle: { status: 'screen', before: 18, after: 31 }, distance: { status: 'same', before: 30, after: 30 } };
        expect(effects.snapshot(lot, guides)).toEqual({ parcelId: '42', rights: ['daylight', 'garden'], readings: [
            { kind: 'garden', before: 0.7123, after: 0.4, guide: 0.5, grade: 'below' },
            { kind: 'sky', before: 31.2, after: 22.4, guide: 27, grade: 'fail' },
            { kind: 'angle', before: 18, after: 31, guide: 25, grade: 'screen' }] });
        // A facing wall's distance is evidence of privacy; a new wall has no reading before.
        expect(effects.snapshot({ id: 'p', distance: { status: 'fail', before: null, after: 14.2 } }, guides))
            .toEqual({ parcelId: 'p', rights: ['privacy'], readings: [{ kind: 'distance', before: null, after: 14.2, guide: 21, grade: 'fail' }] });
    });
});

describe('PlanAnalysisControls.runEffects street-code guides', () => {
    const PlanAnalysisControls = require('../../frontend/js/ui/plan-analysis-controls.js');

    it('merges claimed street-code neighbourGuides automatically and honors an agreement multiple override', async () => {
        const calls = [];
        const win = {
            map: {},
            PlanAnalysis: { prepare: async plan => ({ records: [{ plan }] }) },
            __planDecision: { permittedBuildings: () => [{ id: 'b1' }] },
            StreetCode: { claimedCodes: plan => (plan?.codes || []).map(() => ({ neighbourGuides: { boundary: { degrees: 30, effect: 'compensation', multipleBasisPoints: 15000 } } })) },
            NeighbourEffectsAdvisor: {
                render: () => {},
                show: () => {},
                assess: (input, done) => { calls.push(input); done({ status: 'ok', lots: [], guides: input.guides }); }
            }
        };
        const plan = { cid: 'plan-1', content: { codes: [{ id: 'gb-strong-suburbs', version: '2025-11' }] } };
        await PlanAnalysisControls.runEffects(win, async () => plan, {});
        expect(calls[0].guides.boundary).toEqual({ degrees: 30, effect: 'compensation', multipleBasisPoints: 15000 });
        await PlanAnalysisControls.runEffects(win, async () => plan, {}, { multipleBasisPoints: 20000 });
        expect(calls[1].guides.boundary).toEqual({ degrees: 30, effect: 'compensation', multipleBasisPoints: 20000 });
    });
});
