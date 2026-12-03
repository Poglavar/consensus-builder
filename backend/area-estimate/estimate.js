// Area estimate: what a rule set (a building eligibility set such as Living Tradition mansards, or a street code such
// as Strong Suburbs) would add if it were taken up across an area, judged building by building with the same rule
// evaluator, the same building facts and the same floor-area arithmetic the app uses for one plan. Pure: the
// command-line script (scripts/area-estimate.mjs) reads the sources and calls these.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Eligibility = require('../../frontend/js/planning/eligibility.js');
const PlanYield = require('../../frontend/js/proposals/plan-yield.js');
const Streets = require('../../frontend/js/streets/street-segments.js');

const finite = value => typeof value === 'number' && Number.isFinite(value);

// The cells of a box, `size` degrees each, as [w, s, e, n], row by row (a stable order for checkpoints).
export function cellsOf([w, s, e, n], size) {
    const cells = [];
    for (let y = Math.floor(s / size); y * size < n; y++) for (let x = Math.floor(w / size); x * size < e; x++) {
        cells.push({ key: `${x}_${y}`, bbox: [x * size, y * size, (x + 1) * size, (y + 1) * size] });
    }
    return cells;
}

const ringsOf = geometry => geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
function inRing([x, y], ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}
export const inGeometry = (point, geometry) => ringsOf(geometry).some(polygon => inRing(point, polygon[0]) && !polygon.slice(1).some(hole => inRing(point, hole)));

// A footprint's centre: the mean of its outer ring's vertices (a house is small and near convex).
export function centreOf(geometry) {
    const ring = ringsOf(geometry)[0]?.[0];
    if (!ring?.length) return null;
    const pts = ring.slice(0, -1);
    return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
}

// The fact-contract id of an OSM building feature from the app's buildings read ('w123' → 'osm:way/123').
export function factIdOf(feature) {
    const match = /^w(\d+)$/.exec(String(feature?.properties?.osm_id ?? feature?.id ?? ''));
    return match ? `osm:way/${match[1]}` : null;
}

// The building redrawn as the app's Based on existing buildings does: its own footprint, `walls` storeys of
// `floorHeightM`, with the existing height it has (null when the facts give none) and a mansard roof if asked.
export function extendedFeature(feature, { walls, floorHeightM = 3.5, existingHeightM = null, roof = 'mansard' }) {
    return { type: 'Feature', geometry: feature.geometry,
        properties: { type: 'proposedBuilding', basedOnExisting: true, sourceBuildingId: `osm:${feature.properties?.osm_id ?? feature.id}`,
            existingHeight: existingHeightM, height: walls * floorHeightM, floors: walls, floorHeightM, roof } };
}

// A street code that caps height leaves each building's height to the proposal, up to the cap. Each building is
// taken at the tallest storey count, from the cap down, at which it fails no test, stepping down only while every
// test it fails depends on height (heightTests) and it is above minWalls[i] (its own storeys). One that fails at
// every height keeps its result at the cap. judge(walls) → one result ({ failing: [ids], … }) per building, with
// every building at walls[i]. Resolves [{ walls, result }] per building and the number of judge calls.
export async function tallestPassing({ cap, minWalls, judge, heightTests }) {
    const walls = minWalls.map(() => cap), final = minWalls.map(() => null), atCap = [];
    let calls = 0;
    for (let w = cap; ; w--) {
        const results = await judge(walls.slice());
        calls++;
        let pending = 0;
        results.forEach((result, i) => {
            if (final[i]) return;
            if (w === cap) atCap[i] = result;
            const failing = result.failing || [];
            if (!failing.length) final[i] = { walls: w, result };
            else if (failing.every(id => heightTests.includes(id)) && w > minWalls[i]) { walls[i] = w - 1; pending++; }
            else { final[i] = { walls: cap, result: atCap[i] }; walls[i] = cap; }
        });
        if (!pending) return { buildings: final, calls };
    }
}

// The existing height a building's facts give, in metres: its height, else its storeys at the storey height.
export function existingHeightOf(contract, floorHeightM = 3.5) {
    const facts = contract?.facts || {};
    if (finite(facts.height_m?.value) && facts.height_m.value > 0) return facts.height_m.value;
    if (finite(facts.storeys?.value) && facts.storeys.value > 0) return facts.storeys.value * floorHeightM;
    return null;
}

// A fetch for a run's reads that asks again when the server answers 502, 503 or 504 or the request itself fails:
// `attempts` times at most, waiting gapMs × the attempt's number in between. The last attempt's answer (or error)
// is handed back as it is. Only the host is logged, never the address. `wait(ms)` is passed in by tests.
export function createRetryingFetch({ fetchImpl, attempts = 3, gapMs = 20000, log = () => {},
    wait = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) { // backoff before the next request
    const hostOf = url => { try { return new URL(String(url)).host; } catch { return 'the server'; } };
    return async (url, init) => {
        for (let attempt = 1; ; attempt++) {
            try {
                const response = await fetchImpl(url, init);
                if (![502, 503, 504].includes(response.status) || attempt >= attempts) return response;
                log(`${hostOf(url)} answered HTTP ${response.status}; asking again (${attempt}/${attempts - 1})`);
            } catch (error) {
                if (attempt >= attempts) throw error;
                log(`${hostOf(url)}: ${error.message}; asking again (${attempt}/${attempts - 1})`);
            }
            await wait(gapMs * attempt);
        }
    };
}

// One street's reads of a source through `ask` (async, any arguments): each distinct question is asked once, and
// none at all once an ask has failed. A street's check with a failed read is not kept, so the questions left would
// only wait out the same dead source one after another. `reset()` starts the next street.
export function onceUntilFailure(ask) {
    let kept = new Map(), down = null;
    const read = async (...args) => {
        if (down) throw down;
        const key = JSON.stringify(args);
        if (!kept.has(key)) {
            try { kept.set(key, await ask(...args)); } catch (error) { down = error; throw error; }
        }
        return kept.get(key);
    };
    read.reset = () => { kept = new Map(); down = null; };
    return read;
}

// A fetch that asks one service no faster than it allows: each request starts at least `gapMs` after the one
// before, one at a time, and a refusal for asking too often (HTTP 429) waits `coolMs` and asks again, `refusals`
// times at most, before the refusal is handed back. `wait(ms)` and `now()` are passed in by tests.
export function createPacedFetch({ fetchImpl, gapMs, coolMs, refusals = 3, log = () => {},
    wait = ms => new Promise(resolve => setTimeout(resolve, ms)), now = () => Date.now() }) {
    let queue = Promise.resolve(), last = -Infinity;
    async function ask(url, init) {
        for (let refused = 0; ; refused++) {
            const since = now() - last;
            if (since < gapMs) await wait(gapMs - since);
            last = now();
            const response = await fetchImpl(url, init);
            if (response.status !== 429 || refused >= refusals) return response;
            log(`asked too often (HTTP 429); waiting ${Math.round(coolMs / 1000)} s before asking again (${refused + 1}/${refusals})`);
            await wait(coolMs);
        }
    }
    return (url, init) => {
        const answer = queue.then(() => ask(url, init));
        queue = answer.catch(() => {});
        return answer;
    };
}

// A cell row with what a height survey measured for its building (frontend/js/buildings/height-survey.js measure():
// surface less terrain inside the footprint). The survey's height takes the place of the one the facts give, as it
// does for one plan in the app, and `heightSurvey` keeps what the survey said: its id, the height and eave,
// confidence and flight dates, or the reason it measured none. A survey that did not answer leaves the row as it
// is, to be asked again.
export function withSurveyHeight(row, result) {
    if (!result || result.rejection === 'survey-unavailable') return row;
    const id = result.survey?.id ?? null, round = value => Math.round(value * 100) / 100;
    if (!finite(result.heightM)) return { ...row, heightSurvey: { id, rejection: result.rejection || 'unmeasured' } };
    return { ...row, existingHeightM: round(result.heightM), heightSurvey: { id, heightM: round(result.heightM), eaveM: finite(result.eaveM) ? round(result.eaveM) : null,
        confidence: result.confidence ?? null, surveyedFrom: result.surveyedFrom ?? null, surveyedTo: result.surveyedTo ?? null } };
}

// What one mansard adds on an existing building: the mansard storey's floor area (from the footprint and the
// party walls with `siblings`, as Plan stats measures it); null when the roof cannot be fitted.
export function mansardAddedM2(feature, siblings) {
    const redrawn = extendedFeature(feature, { walls: 1 });
    const others = siblings.filter(other => other !== feature).map(other => ({ type: 'Feature', geometry: other.geometry, properties: {} }));
    const measured = PlanYield.measureBuilding(redrawn, null, {}, [redrawn, ...others]);
    return finite(measured.mansardFloorAreaM2) ? measured.mansardFloorAreaM2 : null;
}

// Net homes in an added floor area at Plan stats' assumptions (efficiency and average flat), all housing.
export function homesIn(floorAreaM2, assumptions = {}) {
    const opts = { ...PlanYield.DEFAULTS, ...assumptions };
    return finite(floorAreaM2) ? Math.floor(floorAreaM2 * opts.efficiency / opts.avgApartmentM2) : null;
}

// One building judged by a building eligibility set (Living Tradition): its verdict, the tests that fail or are
// unknown, and the floor area its mansard adds when it is eligible or could be (no test fails).
export function judgeEligibility(set, contract, feature, siblings) {
    const result = Eligibility.evaluate(set, contract?.facts || {});
    const failing = result.tests.filter(t => t.status === 'fail').map(t => t.id);
    const unknown = result.tests.filter(t => t.status === 'unknown').map(t => t.id);
    const addedM2 = result.verdict === 'ineligible' ? 0 : mansardAddedM2(feature, siblings);
    return { verdict: result.verdict, failing, unknown, addedM2 };
}

// Point-to-segment distance in metres on a local plane.
function metresTo([lng0, lat0]) {
    const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
    return ([lng, lat]) => [(lng - lng0) * kx, (lat - lat0) * ky];
}
function pointSegment([px, py], [ax, ay], [bx, by]) {
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
    return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
const wayNumber = id => Number(String(id).replace(/^\D+/, ''));
// The streets a street code is checked on, from the named ways the cells read ([{ name, id, highway, line }], a way
// once however many cells returned it). A street is the app's Street (streets/street-segments.js streetWays): the
// connected road ways of one name, so a named footpath is no street and two streets of one name in the area are two
// (372 of the 4,671 names read for Havering were several). Each is keyed by its lowest way id, the same from run
// to run; its id is the name alone when the name has one street in the area, else the name with the key, e.g.
// "Station Road (w123)". → [{ id, name, key, lines, wayIds }]
export function streetUnits(cellStreets) {
    const ways = Streets.normaliseWays((cellStreets || []).filter(street => street && Array.isArray(street.line)).map(street => ({ type: 'Feature', id: street.id,
        properties: { name: street.name, highway_type: street.highway }, geometry: { type: 'LineString', coordinates: street.line } })))
        .sort((a, b) => wayNumber(a.id) - wayNumber(b.id));
    const byName = new Map();
    for (const way of ways) {
        // Only road ways make a street: a named path of the same name must not link two streets into one.
        const name = Streets.ROAD_CLASSES.has(way.highway) ? Streets.normaliseName(way.name) : '';
        if (!name) continue;
        if (!byName.has(name)) byName.set(name, []);
        byName.get(name).push(way);
    }
    const units = [];
    for (const named of byName.values()) {
        const taken = new Set(), streets = [];
        for (const seed of named) {
            if (taken.has(seed.id)) continue;
            const street = Streets.streetWays(named, { seedWayId: seed.id });
            for (const way of street) taken.add(way.id);
            streets.push(street);
        }
        for (const street of streets) {
            const key = `w${street[0].id}`;
            units.push({ id: streets.length > 1 ? `${street[0].name} (${key})` : street[0].name, name: street[0].name, key,
                lines: street.map(way => way.coords), wayIds: street.map(way => `w${way.id}`) });
        }
    }
    return units;
}
// The file a street's check is kept in, by its unit id.
export const streetSlug = id => String(id).toLowerCase().replace(/[^a-z0-9]+/g, '-');
// A kept check stands only for what it read: whether `result` (a street's kept check) covers exactly the
// `buildings` ([{ id, existingHeightM, built }]) that front the street now, each at the existing height and with
// the build date ({ from, to }) it has now (a street checked before its houses were measured or dated is checked
// again). A check in which a read failed (`errors`) does not stand either: its unknowns may be only the failure's.
// Nor does one made for another design than `design` ({ roof, floorHeightM }: what each house was redrawn with),
// when the caller says which design it tries now.
export function checkCovers(result, buildings, design = null) {
    if (!result || !Array.isArray(result.buildings) || result.buildings.length !== buildings.length) return false;
    if (design && (result.design?.roof !== design.roof || result.design?.floorHeightM !== design.floorHeightM)) return false;
    if (Array.isArray(result.errors) && result.errors.length) return false;
    const readOf = building => JSON.stringify([building.existingHeightM ?? null, building.built ? [building.built.from ?? null, building.built.to ?? null] : null]);
    const kept = new Map(result.buildings.map(building => [building.id, readOf(building)]));
    return kept.size === buildings.length && buildings.every(building => kept.get(building.id) === readOf(building));
}
// What a street's check reads of a building's cell row, and so what its kept check depends on (checkCovers).
export const checkedRead = row => ({ existingHeightM: row?.existingHeightM ?? null, built: row?.built ?? null });
// Whether a street's kept check stands for the buildings (features) that front the street now, each read from its
// cell row (`rowOf(id)`), under the design the caller tries (`design`, see checkCovers). The estimate and the league
// both ask here, so they cannot read a row differently.
export const checkStands = (result, features, rowOf, design = null) => checkCovers(result, features.map(feature => ({ id: feature.id, ...checkedRead(rowOf(feature.id)) })), design);

// The plots in a box ({ bbox } → [{ id, geometry }]), for the street code's light planes, read a cell at a time
// with readCell(cellBbox) and the last `keep` cells kept: a parcel source answers a cell in tens of seconds, and
// streets taken in cell order ask for the same few cells again and again.
export function plotReader(readCell, { size = 0.01, keep = 12 } = {}) {
    const cells = new Map();
    const boxOfGeometry = geometry => {
        const pts = ringsOf(geometry).flat(2);
        return [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
    };
    async function cell({ key, bbox }) {
        if (cells.has(key)) { const rows = cells.get(key); cells.delete(key); cells.set(key, rows); return rows; }
        const rows = (await readCell(bbox)).map(row => ({ ...row, box: boxOfGeometry(row.geometry) }));
        cells.set(key, rows);
        if (cells.size > keep) cells.delete(cells.keys().next().value);
        return rows;
    }
    return async query => {
        if (!query?.bbox) throw new Error('The area estimate reads plots by box only.');
        const [w, s, e, n] = query.bbox, found = new Map();
        for (const c of cellsOf(query.bbox, size)) {
            for (const row of await cell(c)) if (row.box[0] <= e && row.box[2] >= w && row.box[1] <= n && row.box[3] >= s) found.set(row.id, { id: row.id, geometry: row.geometry });
        }
        return [...found.values()];
    };
}

// The street each building fronts: the nearest street line within `maxM` of its footprint's centre.
// streets: [{ id?, name, lines: [[lng, lat]...] }] (streetUnits; a street without an id is keyed by its name).
// Returns Map street id → [feature]; buildings fronting none are under ''.
export function streetsOf(features, streets, maxM = 40) {
    // Every street segment is filed under the grid cells its reach touches (its box grown by `maxM`, with a margin),
    // so a building is measured only against the segments filed under its centre's cell, in the streets' order: the
    // same answer as measuring it against them all, which took minutes for a borough (45,000 buildings against
    // 150,000 street points).
    const segments = [];
    let maxLat = 0;
    for (const street of streets) for (const line of street.lines) for (let i = 0; i + 1 < line.length; i++) {
        segments.push({ key: street.id ?? street.name, a: line[i], b: line[i + 1] });
        maxLat = Math.max(maxLat, Math.abs(line[i][1]), Math.abs(line[i + 1][1]));
    }
    const dy = maxM * 1.05 / 110540, dx = maxM * 1.05 / (111320 * Math.max(0.01, Math.cos(maxLat * Math.PI / 180)));
    const grid = new Map();
    segments.forEach((segment, index) => {
        const x0 = Math.floor((Math.min(segment.a[0], segment.b[0]) - dx) / dx), x1 = Math.floor((Math.max(segment.a[0], segment.b[0]) + dx) / dx);
        const y0 = Math.floor((Math.min(segment.a[1], segment.b[1]) - dy) / dy), y1 = Math.floor((Math.max(segment.a[1], segment.b[1]) + dy) / dy);
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
            const key = `${x}_${y}`;
            if (!grid.has(key)) grid.set(key, []);
            grid.get(key).push(index);
        }
    });
    const out = new Map();
    for (const feature of features) {
        const centre = centreOf(feature.geometry);
        if (!centre) continue;
        const project = metresTo(centre);
        let best = { name: '', d: maxM };
        for (const index of grid.get(`${Math.floor(centre[0] / dx)}_${Math.floor(centre[1] / dy)}`) || []) {
            const segment = segments[index];
            const d = pointSegment([0, 0], project(segment.a), project(segment.b));
            if (d < best.d) best = { name: segment.key, d };
        }
        if (!out.has(best.name)) out.set(best.name, []);
        out.get(best.name).push(feature);
    }
    return out;
}

// Sums of judged buildings: counts by verdict and, for the eligible and for the eligible plus the possible
// (no failing test, some fact unknown), the floor area added, its homes and the money rows' totals.
export function summarize(rows) {
    // withWaivers: also the buildings that fail only tests the protected neighbours may waive (r.waivable).
    const tiers = { eligible: r => r.verdict === 'eligible', possible: r => r.verdict === 'eligible' || r.verdict === 'unknown' };
    tiers.withWaivers = r => tiers.possible(r) || r.waivable === true;
    const sum = (list, key) => list.reduce((s, r) => s + (finite(r[key]) ? r[key] : 0), 0);
    const out = { buildings: rows.length, byVerdict: {}, unmeasured: {}, tiers: {} };
    for (const r of rows) out.byVerdict[r.verdict] = (out.byVerdict[r.verdict] || 0) + 1;
    for (const [tier, keep] of Object.entries(tiers)) {
        const list = rows.filter(keep);
        out.unmeasured[tier] = list.filter(r => !finite(r.addedM2)).length;
        const priced = list.filter(r => r.money && finite(r.money.value));
        const viable = priced.filter(r => finite(r.money.profit) && r.money.profit > 0);
        out.tiers[tier] = { buildings: list.length, addedM2: sum(list, 'addedM2'), homes: homesIn(sum(list, 'addedM2')),
            value: priced.reduce((s, r) => s + r.money.value, 0), totalCost: priced.reduce((s, r) => s + (r.money.totalCost || 0), 0),
            profit: priced.reduce((s, r) => s + (r.money.profit || 0), 0),
            viable: { buildings: viable.length, addedM2: sum(viable, 'addedM2'), homes: homesIn(sum(viable, 'addedM2')),
                value: viable.reduce((s, r) => s + r.money.value, 0), profit: viable.reduce((s, r) => s + r.money.profit, 0) } };
    }
    const fails = {}, unknowns = {};
    for (const r of rows) { for (const id of r.failing || []) fails[id] = (fails[id] || 0) + 1; for (const id of r.unknown || []) unknowns[id] = (unknowns[id] || 0) + 1; }
    out.failingTests = fails; out.unknownTests = unknowns;
    return out;
}
