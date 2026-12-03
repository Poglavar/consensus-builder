// Street league (backend/area-estimate/street-league.js) and the estimate's street units (estimate.js): two streets
// of one name are checked apart, only houses count, each house's standing under the code, the sums and the ranking.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { streetUnits, streetsOf, streetSlug, checkCovers, checkStands, checkedRead, onceUntilFailure, withSurveyHeight, createPacedFetch, createRetryingFetch, homesIn } from '../area-estimate/estimate.js';
import { DEFAULTS, houseLike, standingOf, buildPeriods, candidateOf, rank, leagueCsv } from '../area-estimate/street-league.js';

const require = createRequire(import.meta.url);
const Eligibility = require('../../frontend/js/planning/eligibility.js');
const SS = Eligibility.get('gb-strong-suburbs-street-code', '2021');

const M_LON = 1 / (111320 * Math.cos(51.5 * Math.PI / 180)), M_LAT = 1 / 110540;
const at = (x, y) => [-0.1 + x * M_LON, 51.5 + y * M_LAT];
const way = (id, ...points) => ({ id, line: points.map(([x, y]) => at(x, y)) });
const house = (id, x, y) => ({ type: 'Feature', id, properties: { osm_id: id },
    geometry: { type: 'Polygon', coordinates: [[at(x, y), at(x + 6, y), at(x + 6, y + 9), at(x, y + 9), at(x, y)]] } });

describe('street units', () => {
    // A junction is a vertex of both ways, as OSM maps it: the spur leaves `west` at its middle vertex.
    const west = way('w30', [0, 0], [50, 0], [100, 0]), east = way('w10', [100, 0], [200, 0]), spur = way('w40', [50, 0], [50, 30]);
    const elsewhere = way('w20', [0, 500], [100, 500]), beside = way('w50', [0, 60], [100, 60]), nearEnd = way('w60', [215, 0], [300, 0]);
    const named = (name, w, highway = 'residential') => ({ name, id: w.id, highway, line: w.line });

    it('makes one street of the road ways of a name that meet, and keeps a separate street of that name apart', () => {
        const units = streetUnits([named('Station Road', west), named('Station Road', east), named('Station Road', spur), named('Station Road', nearEnd),
            named('Station Road', elsewhere), named('Station Road', beside), named('Station Road', west)]);
        expect(units.map(unit => unit.id)).toEqual(['Station Road (w10)', 'Station Road (w20)', 'Station Road (w50)']);
        // End to end, a spur from a shared vertex, and a way whose end lies within 20 m; keyed by the lowest way id.
        expect(units[0]).toMatchObject({ name: 'Station Road', key: 'w10', wayIds: ['w10', 'w30', 'w40', 'w60'] });
        expect(units[0].lines).toHaveLength(4);
        // A way 60 m to the side (30 m beyond the spur's end) touches nothing: another street.
        expect(units[2].wayIds).toEqual(['w50']);
        expect(streetUnits([])).toEqual([]);
    });
    it('names a street by its name alone only when the name has one street in the area, however the name is written', () => {
        const units = streetUnits([named('St. John\'s Road', west), named('St John’s road', east), named('Oak Close', way('w5', [300, 300], [360, 300])),
            { name: '', id: 'w6', highway: 'residential', line: way('w6', [0, 900], [9, 900]).line }]);
        // In the order of each street's lowest way id; the street bears the name its lowest way carries.
        expect(units.map(unit => unit.id)).toEqual(['Oak Close', 'St John’s road']);
        expect(units[1].wayIds).toEqual(['w10', 'w30']);
        expect(streetSlug('Oak Close')).toBe('oak-close');
        expect(streetSlug('Station Road (w20)')).toBe('station-road-w20-');
    });
    it('takes only road ways for streets: a named path is none, and does not join two streets', () => {
        const link = way('w1', [100, 0], [100, 500], [0, 500]);
        const units = streetUnits([named('Mill Lane', west), named('Mill Lane', elsewhere), named('Mill Lane', link, 'footway'),
            named('River Walk', beside, 'path'), named('Mill Lane', way('w70', [0, 900], [50, 900]), null)]);
        expect(units.map(unit => unit.id)).toEqual(['Mill Lane (w20)', 'Mill Lane (w30)']);
    });
    it('puts each building on the street it fronts, not on every street of that name', () => {
        const units = streetUnits([named('Station Road', west), named('Station Road', elsewhere)]);
        const grouped = streetsOf([house('w1', 10, 5), house('w2', 10, 505)], units, 40);
        expect(grouped.get('Station Road (w30)').map(f => f.id)).toEqual(['w1']);
        expect(grouped.get('Station Road (w20)').map(f => f.id)).toEqual(['w2']);
        expect(grouped.has('Station Road')).toBe(false);
    });
    it('lets a kept check stand only for the very buildings it read, at the heights they have now', () => {
        const kept = { buildings: [{ id: 'a', existingHeightM: 7.2 }, { id: 'b' }] };
        const now = (a, b) => [{ id: 'b', existingHeightM: b }, { id: 'a', existingHeightM: a }];
        expect(checkCovers(kept, now(7.2, null))).toBe(true);
        // A house measured since, or measured anew, sends the street back to be checked.
        expect(checkCovers(kept, now(7.2, 6.9))).toBe(false);
        expect(checkCovers(kept, now(7.4, null))).toBe(false);
        expect(checkCovers(kept, [{ id: 'a', existingHeightM: 7.2 }])).toBe(false);
        expect(checkCovers(kept, [...now(7.2, null), { id: 'c', existingHeightM: null }])).toBe(false);
        expect(checkCovers(kept, [{ id: 'a', existingHeightM: 7.2 }, { id: 'c', existingHeightM: null }])).toBe(false);
        expect(checkCovers(null, [])).toBe(false);
    });
    it('lets a kept check stand only for the design it tried, when the caller names one', () => {
        const buildings = [{ id: 'a', existingHeightM: 7.2 }];
        const low = { roof: 'mansard-low', floorHeightM: 3.5 };
        const kept = { design: low, buildings };
        expect(checkCovers(kept, buildings, low)).toBe(true);
        expect(checkCovers(kept, buildings, { roof: 'mansard', floorHeightM: 3.5 })).toBe(false);
        expect(checkCovers(kept, buildings, { roof: 'mansard-low', floorHeightM: 3 })).toBe(false);
        // A check kept before designs were recorded stands for none, so its street is checked again.
        expect(checkCovers({ buildings }, buildings, low)).toBe(false);
        // A caller that names no design takes the check as it is.
        expect(checkCovers({ buildings }, buildings)).toBe(true);
        expect(checkStands(kept, [{ id: 'a' }], () => ({ existingHeightM: 7.2, built: null }), low)).toBe(true);
        expect(checkStands(kept, [{ id: 'a' }], () => ({ existingHeightM: 7.2, built: null }), { roof: 'mansard', floorHeightM: 3.5 })).toBe(false);
    });
    it('does not keep a street check in which a read failed', () => {
        const buildings = [{ id: 'a', existingHeightM: 7.2 }];
        expect(checkCovers({ buildings, errors: [] }, buildings)).toBe(true);
        expect(checkCovers({ buildings, errors: [{ read: 'designations', message: 'Constraint source HTTP 504' }] }, buildings)).toBe(false);
    });
    it('asks a server again after a gateway error or a failed request, and hands back the last answer', async () => {
        const waits = [], said = [];
        const answers = queue => async () => { const next = queue.shift(); if (next instanceof Error) throw next; return { status: next }; };
        const fetchWith = queue => createRetryingFetch({ fetchImpl: answers(queue), attempts: 3, gapMs: 1000, wait: async ms => { waits.push(ms); }, log: line => said.push(line) });
        // Two gateway errors, then the answer: two waits, each longer than the one before.
        expect((await fetchWith([504, 502, 200])('https://example.org/secret-path?key=1')).status).toBe(200);
        expect(waits).toEqual([1000, 2000]);
        // Only the host is logged.
        expect(said.join(' ')).toContain('example.org answered HTTP 504');
        expect(said.join(' ')).not.toContain('secret-path');
        // An answer that is no gateway error is handed back at once, a refusal included.
        waits.length = 0;
        expect((await fetchWith([404])('https://example.org/x')).status).toBe(404);
        expect((await fetchWith([429])('https://example.org/x')).status).toBe(429);
        expect(waits).toEqual([]);
        // A server that keeps failing: the last answer stands after three attempts.
        expect((await fetchWith([503, 503, 503, 200])('https://example.org/x')).status).toBe(503);
        expect(waits).toEqual([1000, 2000]);
        // A request that fails is asked again; one that fails every time throws its last error.
        waits.length = 0;
        expect((await fetchWith([new Error('socket hang up'), 200])('https://example.org/x')).status).toBe(200);
        await expect(fetchWith([new Error('a'), new Error('b'), new Error('c')])('https://example.org/x')).rejects.toThrow('c');
    });
    it('asks a street\'s source once per question, and not again in that street once it has failed', async () => {
        const asked = [];
        let down = false;
        const read = onceUntilFailure(async (geometry, datasets) => { asked.push(geometry); if (down) throw new Error('Constraint source HTTP 504'); return [`${geometry}:${datasets.length}`]; });
        expect(await read('a', ['x'])).toEqual(['a:1']);
        expect(await read('a', ['x'])).toEqual(['a:1']);
        expect(asked).toEqual(['a']);
        // The source goes down on house b: houses c and d of the same street are not asked, and fail as b did.
        down = true;
        await expect(read('b', ['x'])).rejects.toThrow('HTTP 504');
        await expect(read('c', ['x'])).rejects.toThrow('HTTP 504');
        await expect(read('a', ['x'])).rejects.toThrow('HTTP 504');
        expect(asked).toEqual(['a', 'b']);
        // The next street asks again, and nothing of the street before is kept.
        down = false;
        read.reset();
        expect(await read('c', ['x'])).toEqual(['c:1']);
        expect(await read('a', ['x'])).toEqual(['a:1']);
        expect(asked).toEqual(['a', 'b', 'c', 'a']);
    });
    it('sends a street back to be checked when a house has been dated since, or dated otherwise', () => {
        const kept = { buildings: [{ id: 'a', existingHeightM: 7.2, built: { from: 1930, to: 1949 } }, { id: 'b', existingHeightM: 7 }] };
        const now = (a, b) => [{ id: 'a', existingHeightM: 7.2, built: a }, { id: 'b', existingHeightM: 7, built: b }];
        expect(checkCovers(kept, now({ from: 1930, to: 1949 }, null))).toBe(true);
        // The same date with its keys in another order is the same date.
        expect(checkCovers(kept, now({ to: 1949, from: 1930 }, undefined))).toBe(true);
        expect(checkCovers(kept, now({ from: 1930, to: 1949 }, { from: 1930, to: 1949 }))).toBe(false);
        expect(checkCovers(kept, now({ from: 1900, to: 1949 }, null))).toBe(false);
        expect(checkCovers(kept, now({ from: 1930, to: null }, null))).toBe(false);
        expect(checkCovers(kept, now(null, null))).toBe(false);
    });
    it('judges a kept check against the cell rows of the buildings that front the street now, dates and heights alike', () => {
        // What the estimate keeps of a row, and what the league reads back of it, is one reading.
        const rows = new Map([
            ['a', { id: 'a', existingHeightM: 7.2, built: { from: 1930, to: 1949 }, builtSource: 'energy-certificates', footprint: {} }],
            ['b', { id: 'b', existingHeightM: null, built: null }]]);
        const features = [{ id: 'a' }, { id: 'b' }];
        expect(checkedRead(rows.get('a'))).toEqual({ existingHeightM: 7.2, built: { from: 1930, to: 1949 } });
        expect(checkedRead(undefined)).toEqual({ existingHeightM: null, built: null });
        const kept = { buildings: features.map(feature => ({ id: feature.id, ...checkedRead(rows.get(feature.id)), verdict: 'clear' })), errors: [] };
        expect(checkStands(kept, features, id => rows.get(id))).toBe(true);
        // A dated house keeps its street's check standing only for a reader that reads the date too.
        expect(checkCovers(kept, features.map(feature => ({ id: feature.id, existingHeightM: rows.get(feature.id).existingHeightM })))).toBe(false);
        const dated = new Map(rows).set('b', { id: 'b', existingHeightM: null, built: { from: 1950, to: 1966 } });
        expect(checkStands(kept, features, id => dated.get(id))).toBe(false);
        expect(checkStands(kept, [...features, { id: 'c' }], id => rows.get(id))).toBe(false);
        expect(checkStands(null, features, id => rows.get(id))).toBe(false);
    });
    it('puts a height survey\'s measurement on a cell row in place of the facts\' height, and keeps why it measured none', () => {
        const row = { id: 'a', existingHeightM: 7, contract: {} };
        const survey = { id: 'gb-ea-lidar-composite-1m', name: 'EA' };
        expect(withSurveyHeight(row, { heightM: 7.2349, eaveM: 5.199, confidence: 'high', survey, surveyedFrom: '2018-04-18', surveyedTo: '2018-04-18' })).toEqual({ id: 'a', contract: {},
            existingHeightM: 7.23, heightSurvey: { id: survey.id, heightM: 7.23, eaveM: 5.2, confidence: 'high', surveyedFrom: '2018-04-18', surveyedTo: '2018-04-18' } });
        // No height from the survey: the facts' height stays, with the survey's reason.
        expect(withSurveyHeight(row, { rejection: 'no-building-seen', survey })).toEqual({ ...row, heightSurvey: { id: survey.id, rejection: 'no-building-seen' } });
        expect(withSurveyHeight({ ...row, existingHeightM: null }, { rejection: 'outside-surveys' })).toMatchObject({ existingHeightM: null, heightSurvey: { id: null, rejection: 'outside-surveys' } });
        // A survey that did not answer says nothing about the building: asked again next time.
        expect(withSurveyHeight(row, { rejection: 'survey-unavailable', survey })).toBe(row);
        expect(withSurveyHeight(row, undefined)).toBe(row);
    });
    it('asks a rate-limited service one request at a time, a gap apart, and waits out a refusal', async () => {
        let clock = 0;
        const waits = [], starts = [], statuses = [200, 429, 429, 200, 429, 429, 429, 429];
        const paced = createPacedFetch({ gapMs: 3000, coolMs: 90000, refusals: 3, now: () => clock, wait: async ms => { waits.push(ms); clock += ms; },
            fetchImpl: async url => { starts.push([url, clock]); clock += 400; return { status: statuses.shift() }; } });
        // Asked together: served in turn. The second is refused twice and asked again after each wait.
        const [first, second] = await Promise.all([paced('a'), paced('b')]);
        expect([first.status, second.status]).toEqual([200, 200]);
        expect(starts.map(([url]) => url)).toEqual(['a', 'b', 'b', 'b']);
        // Starts 3 s apart at least; after a refusal the wait already exceeds the gap.
        expect(starts[1][1] - starts[0][1]).toBe(3000);
        expect(waits).toEqual([2600, 90000, 90000]);
        // Refused four times running: the refusal is handed back after three waits.
        expect((await paced('c')).status).toBe(429);
        expect(waits.slice(3)).toEqual([2600, 90000, 90000, 90000]);
    });
    it('finds the same street for every building as measuring it against every street would', () => {
        // A seeded scatter of streets and houses over 3 km; the brute-force answer is worked out here.
        let seed = 7;
        const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
        const streets = Array.from({ length: 80 }, (_, i) => {
            const x = random() * 3000, y = random() * 3000;
            return { id: `S${i}`, name: `S${i}`, lines: [[at(x, y), at(x + random() * 300 - 150, y + random() * 300 - 150), at(x + random() * 400 - 200, y + random() * 400 - 200)]] };
        });
        const houses = Array.from({ length: 400 }, (_, i) => house(`w${i}`, random() * 3000, random() * 3000));
        const segmentDistance = ([px, py], [ax, ay], [bx, by]) => {
            const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
            const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
            return Math.hypot(px - ax - t * dx, py - ay - t * dy);
        };
        const brute = feature => {
            const ring = feature.geometry.coordinates[0].slice(0, -1);
            const centre = [ring.reduce((sum, p) => sum + p[0], 0) / ring.length, ring.reduce((sum, p) => sum + p[1], 0) / ring.length];
            const project = ([lng, lat]) => [(lng - centre[0]) * 111320 * Math.cos(centre[1] * Math.PI / 180), (lat - centre[1]) * 110540];
            let best = { id: '', d: 40 };
            for (const street of streets) for (const line of street.lines) for (let i = 0; i + 1 < line.length; i++) {
                const d = segmentDistance([0, 0], project(line[i]), project(line[i + 1]));
                if (d < best.d) best = { id: street.id, d };
            }
            return best.id;
        };
        const grouped = streetsOf(houses, streets, 40);
        const found = new Map([...grouped].flatMap(([id, list]) => list.map(feature => [feature.id, id])));
        const expected = houses.map(feature => [feature.id, brute(feature)]);
        expect(expected.filter(([, id]) => id).length).toBeGreaterThan(30);
        for (const [id, street] of expected) expect(found.get(id)).toBe(street);
    });
});

describe('street league', () => {
    it('counts a mapped building as a house by its footprint and, where known, its tag', () => {
        expect(houseLike({ footprintM2: 60 })).toBe(true);
        expect(houseLike({ footprintM2: 60, building: 'yes' })).toBe(true);
        expect(houseLike({ footprintM2: 140, building: 'semidetached_house' })).toBe(true);
        expect(houseLike({ footprintM2: 60, building: 'garage' })).toBe(false);
        expect(houseLike({ footprintM2: 60, building: 'apartments' })).toBe(false);
        expect(houseLike({ footprintM2: 20 })).toBe(false);
        expect(houseLike({ footprintM2: 900 })).toBe(false);
        expect(houseLike({ footprintM2: null })).toBe(false);
        expect(houseLike({ footprintM2: 900 }, { houseMaxM2: 1000 })).toBe(true);
    });
    it('does not count a block whose homes the certificates call flats as a house', () => {
        // Wesley Close, Harrow: ten outlines of 222 m², each of seven to nine flats.
        expect(houseLike({ footprintM2: 222, building: 'yes', dwellings: { homes: 8, kinds: { flat: 7, maisonette: 1 } } })).toBe(false);
        expect(houseLike({ footprintM2: 120, dwellings: { homes: 2, kinds: { flat: 2 } } })).toBe(false);
        // A terrace mapped as one outline, a house with one flat in it, and a house no certificate names stay houses.
        expect(houseLike({ footprintM2: 222, building: 'yes', dwellings: { homes: 4, kinds: { house: 4 } } })).toBe(true);
        expect(houseLike({ footprintM2: 140, dwellings: { homes: 2, kinds: { house: 1, flat: 1 } } })).toBe(true);
        expect(houseLike({ footprintM2: 90, dwellings: { homes: 1, kinds: { bungalow: 1 } } })).toBe(true);
        expect(houseLike({ footprintM2: 90, dwellings: null })).toBe(true);
        // The league reads it from the building's facts: a street of such blocks has no houses to list.
        const flats = id => [id, { id, footprint: null, building: 'yes', contract: { facts: { footprint_m2: { value: 222 }, dwellings: { value: { homes: 8, kinds: { flat: 8 } } } } } }];
        const houses = id => [id, { id, footprint: null, building: 'yes', contract: { facts: { footprint_m2: { value: 110 }, dwellings: { value: { homes: 1, kinds: { house: 1 } } } } } }];
        const street = (rows, ids) => candidateOf({ unit: { id: 'Test Close', name: 'Test Close', wayIds: ['w1'], lines: [[[0, 0], [0.001, 0]]] },
            result: { buildings: ids.map(id => ({ id, verdict: 'unknown', failing: [], unknown: [] })) }, rows: new Map(rows), set: SS, priceOf: () => ({ value: 0, totalCost: 0, profit: 0 }) });
        const ids = Array.from({ length: 10 }, (_, i) => `b${i}`);
        expect(street(ids.map(flats), ids).houses).toBe(0);
        expect(street(ids.map(houses), ids).houses).toBe(10);
    });
    it('reads a house\'s standing from the code\'s own effects', () => {
        expect(standingOf(SS, { failing: ['ssListed'] })).toBe('excluded');
        expect(standingOf(SS, { failing: ['ssLightPlanes', 'ssPre1918'] })).toBe('excluded');
        expect(standingOf(SS, { failing: ['ssStoreys'] })).toBe('breaks');
        // A plane from other streets' plots needs their owners' waiver; the 70° plane only the neighbour beside.
        expect(standingOf(SS, { failing: ['ssLightPlanes', 'ssDetached'] })).toBe('waiver');
        expect(standingOf(SS, { failing: ['ssDetached'] })).toBe('beside');
        expect(standingOf(SS, { failing: [], unknown: ['ssPre1918'] })).toBe('possible');
        // Any test left unknown keeps a house from clear: the ceilings are measured now, so none is taken as met.
        expect(standingOf(SS, { failing: [], unknown: ['ssCeilingMax'] })).toBe('possible');
        expect(standingOf(SS, { failing: [], unknown: [] })).toBe('clear');
    });

    const unit = { id: 'Oak Close', name: 'Oak Close', key: 'w5', lines: [[at(0, 0), at(60, 0), at(120, 0)]], wayIds: ['w5'] };
    const fact = footprint => ({ facts: { footprint_m2: { value: footprint } } });
    const why = (id, parcels) => JSON.stringify({ id, cite: '35', status: 'fail', value: -2, parcels });
    function street() {
        const rows = new Map(), buildings = [];
        const add = (id, footprint, building, row = {}) => { rows.set(id, { at: at(10, 5), built: null, existingHeightM: null, contract: fact(footprint), ...row }); buildings.push({ id, failing: [], unknown: ['ssPre1918'], ...building }); };
        for (let i = 0; i < 8; i++) add(`p${i}`, 70, { addedM2: null, assumedAddedM2: 100, walls: 3 });
        add('clear', 70, { unknown: [], addedM2: 80, walls: 3 }, { built: { from: 1934, to: 1934 }, existingHeightM: 7 });
        add('waiver1', 70, { failing: ['ssLightPlanes'], why: [why('ssLightPlanes', ['P1', 'P2'])], addedM2: 50, walls: 2 }, { existingHeightM: 6 });
        add('beside', 70, { failing: ['ssDetached'], why: [why('ssDetached', ['P2', 'S1'])], addedM2: 50, walls: 2 });
        add('old', 70, { failing: ['ssPre1918'], unknown: [], addedM2: 70, walls: 3 }, { built: { from: 1890, to: 1890 } });
        add('garage', 20, { addedM2: null, assumedAddedM2: 999, walls: 3 });
        return { rows, result: { name: 'Oak Close', walls: 3, cap: { value: 3, bound: 3, lowest: { name: 'Area 1' } },
            historic: { value: null, reason: 'datesUnknown', before1918: 1, unknownDates: 11 }, buildings } };
    }
    const priceOf = m2 => ({ value: m2 * 10, totalCost: m2 * 6, profit: m2 * 4 });

    it('sums what the changeable houses could add, measured and assumed apart, and what it is worth per house', () => {
        const { rows, result } = street();
        const c = candidateOf({ unit, result, rows, set: SS, priceOf });
        expect(c).toMatchObject({ id: 'Oak Close', checked: true, dropped: null, buildings: 13, houses: 12, changeable: 11, cap: 3, capArea: 'Area 1', storeys: 3,
            standing: { clear: 1, possible: 8, beside: 1, waiver: 1, excluded: 1, breaks: 0 }, otherStreetPlots: 2, besidePlots: 2, plotsAtLeast: false,
            facts: { datesKnown: 2, heightsKnown: 2 }, addedM2: 980, assumedM2: 800, homes: homesIn(980), value: 9800, totalCost: 5880, profit: 3920,
            profitPerHouse: Math.round(3920 / 11) });
        // The excluded house and the garage add nothing.
        expect(c.failing).toEqual({ ssLightPlanes: 1, ssDetached: 1, ssPre1918: 1 });
        expect(c.unknown).toEqual({ ssPre1918: 10 });
        expect(c.lengthM).toBe(120);
        expect(c.at[0]).toBeCloseTo(at(60, 0)[0], 9);
        expect(c.historic).toMatchObject({ value: null, reason: 'datesUnknown', before1918: 1 });
    });
    it('tells how old the street\'s neighbourhood is from the build periods of the small areas its cap was read from', () => {
        const periods = buildPeriods([
            { geography: 'MSOA', ecode: 'E1', band: 'All', bp_pre_1900: '40', bp_1900_1918: '60', bp_unkw: '100', all_properties: '1100' },
            { geography: 'MSOA', ecode: 'E1', band: 'A', bp_pre_1900: '999', bp_1900_1918: '0', bp_unkw: '0', all_properties: '999' },
            { geography: 'MSOA', ecode: 'E2', band: 'All', bp_pre_1900: '-', bp_1900_1918: '0', bp_unkw: '0', all_properties: '1000' },
            { geography: 'LSOA', ecode: 'E3', band: 'All', bp_pre_1900: '500', bp_1900_1918: '0', bp_unkw: '0', all_properties: '500' }]);
        // Only the 'All' band of the MSOA rows; a withheld count is nought; homes of unknown period are left out.
        expect([...periods]).toEqual([['E1', { before1919: 100, dated: 1000 }], ['E2', { before1919: 0, dated: 1000 }]]);
        const { rows, result } = street();
        const near = { ...result, cap: { ...result.cap, areas: [{ code: 'E1' }, { code: 'E2' }, { code: 'E9' }] } };
        expect(candidateOf({ unit, result: near, rows, set: SS, priceOf, periods }).neighbourhood).toEqual({ before1919Share: 0.05, homes: 2000 });
        expect(candidateOf({ unit, result: near, rows, set: SS, priceOf }).neighbourhood).toBeNull();
        expect(candidateOf({ unit, result, rows, set: SS, priceOf, periods }).neighbourhood).toBeNull();
    });
    it('says why a street is not a candidate', () => {
        const { rows, result } = street();
        const drop = (overrides = {}) => candidateOf({ unit, result, rows, set: SS, priceOf, ...overrides }).dropped;
        expect(candidateOf({ unit, result: null, rows, set: SS, priceOf })).toMatchObject({ checked: false, dropped: 'unchecked' });
        expect(drop({ options: { minHouses: 13 } })).toBe('too-few-houses');
        expect(drop({ options: { houseMaxM2: 60 } })).toBe('too-few-houses');
        expect(drop({ options: { minHouses: 1, minHouseShare: 0.95 } })).toBe('mostly-not-houses');
        expect(drop({ priceOf: () => null })).toBe('no-prices');
        const none = { ...result, buildings: result.buildings.map(b => ({ ...b, failing: ['ssListed'] })) };
        expect(drop({ result: none })).toBe('nothing-changeable');
        const flat = { ...result, buildings: result.buildings.map(b => ({ ...b, addedM2: 0, assumedAddedM2: null })) };
        expect(drop({ result: flat })).toBe('nothing-to-add');
        expect(DEFAULTS.minHouses).toBe(10);
    });
    it('counts the plots a cut-off failing test still names whole, and says the list may be longer', () => {
        const { rows, result } = street();
        const long = why('ssLightPlanes', Array.from({ length: 40 }, (_, i) => `GB-PLOT-${1000 + i}`)).slice(0, 400);
        const cut = { ...result, buildings: result.buildings.map(b => (b.id === 'waiver1' ? { ...b, why: [long] } : b)) };
        const c = candidateOf({ unit, result: cut, rows, set: SS, priceOf });
        expect(c.plotsAtLeast).toBe(true);
        expect(c.otherStreetPlots).toBeGreaterThan(20);
        expect(c.otherStreetPlots).toBeLessThan(40);
    });
    it('ranks by what each changeable house stands to gain and counts the streets left out by reason', () => {
        const row = (id, profitPerHouse, homes, dropped = null) => ({ id, at: [0, 51], houses: 12, changeable: 12, cap: 3, storeys: 3, standing: { clear: 0, possible: 12, beside: 0, waiver: 0, excluded: 0, breaks: 0 },
            otherStreetPlots: 0, besidePlots: 0, neighbourhood: id === 'High Road' ? { before1919Share: 0.0412, homes: 900 } : null, facts: { datesKnown: 0, heightsKnown: 0 }, addedM2: 1, assumedM2: 1, homes, value: 1, totalCost: 1, profit: 1, profitPerHouse, dropped });
        const league = rank([row('Low Road', 500, 9), row('High Road', 900, 2), row('Tie, More Homes', 500, 20), row('Shed Lane', null, 0, 'mostly-not-houses'), row('Short Way', null, 0, 'too-few-houses'), row('Tiny Mews', null, 0, 'too-few-houses')]);
        expect(league.streets.map(c => c.id)).toEqual(['High Road', 'Tie, More Homes', 'Low Road']);
        expect(league.dropped).toEqual({ 'mostly-not-houses': 1, 'too-few-houses': 2 });
        const lines = leagueCsv(league.streets).trim().split('\n');
        expect(lines).toHaveLength(4);
        expect(lines[0].startsWith('street,lat,lng,houses,changeable,storey_cap')).toBe(true);
        expect(lines[0].includes('possible,need_neighbour_beside,need_other_street_waiver,excluded,breaks_code,other_street_plots,')).toBe(true);
        expect(lines[1]).toBe('High Road,51.000000,0.000000,12,12,3,3,0,12,0,0,0,0,0,0,0,0.041,1,1,2,1,1,1,900');
        expect(lines[2]).toBe('"Tie, More Homes",51.000000,0.000000,12,12,3,3,0,12,0,0,0,0,0,0,0,,1,1,20,1,1,1,500');
    });
});
