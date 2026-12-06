#!/usr/bin/env node
// Area estimate: what a rule set would add across an area if every building it allows were built, judged
// building by building — every building in the area, never a sample. Living Tradition (mansards): each house
// against the building eligibility set, from its building facts as the city's building fact sources resolve them
// (planning/restrictions.js buildingFactContracts: the shared API's OSM tags, heritage register and building registers
// such as the energy certificates). Strong Suburbs: each street's buildings, raised to the most the
// street code allows there, through the same StreetCode.check the agreement editor and ugt_draft_agreement run
// (density cap, historic limit, designations, facts). Floor area by Plan stats' arithmetic (plan-yield.js), money by
// the city's prices where each building stands (CityMoney through moneyOf, as ugt_compare).
//
// Checkpointed: each cell's buildings and verdicts, and each street's check, are written under --out as they finish;
// a rerun skips what is there and says so. Reads are serial and paced. Command line only.
//
// Usage: node scripts/area-estimate.mjs --city london (--bbox w,s,e,n | --small-areas <name> --search w,s,e,n)
//          [--rules living-tradition,strong-suburbs] [--out dir] [--max-cells N] [--assume-storeys N]

import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createOverpassCellSource, PRIORITY } from '../buildings/osm-reference.js';
import { moneyOf } from '../agents/mcp-compare.js';
import { buildingFactContracts } from '../planning/restrictions.js';
import proj4 from 'proj4';
import { cellsOf, centreOf, inGeometry, factIdOf, judgeEligibility, existingHeightOf, extendedFeature, streetsOf, streetUnits, streetSlug, checkStands, checkedRead, onceUntilFailure, withSurveyHeight, createPacedFetch, createRetryingFetch, summarize, plotReader, tallestPassing } from '../area-estimate/estimate.js';

const require = createRequire(import.meta.url);
const Eligibility = require('../../frontend/js/planning/eligibility.js');
const StreetCode = require('../../frontend/js/planning/street-code.js');
const Facts = require('../../frontend/js/buildings/building-facts.js');
const PlanYield = require('../../frontend/js/proposals/plan-yield.js');
const HeightSurvey = require('../../frontend/js/buildings/height-survey.js');
const HEIGHT_SURVEYS = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../frontend/data/height-surveys.json', import.meta.url)), 'utf8')).surveys;
const PLANNING_SOURCES = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../frontend/data/planning-sources.json', import.meta.url)), 'utf8'));

const ts = () => new Date().toISOString();
function writeJsonAtomic(file, value, space) {
    const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, space));
    fs.renameSync(tmp, file);
}
const log = msg => console.log(`[${ts()}] [area-estimate] ${msg}`);
const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const box = text => { const b = String(text || '').split(',').map(Number); return b.length === 4 && b.every(Number.isFinite) && b[0] < b[2] && b[1] < b[3] ? b : null; };
const USAGE = `Usage: node scripts/area-estimate.mjs --city <id> (--bbox w,s,e,n | --small-areas <name> --search w,s,e,n) [options]
  --city C            the app city whose prices and planning rule sets apply (e.g. london)
  --bbox w,s,e,n      the area as a WGS84 box, or
  --small-areas NAME  the statistical small areas whose names start with NAME (e.g. "Havering": its MSOAs), found in
  --search w,s,e,n    this box (the shared API's population small areas)
  --rules R,...       living-tradition, strong-suburbs (default both)
  --out DIR           where cells, streets and the summary go (default tmp/area-estimate/<slug> in the repo)
  --max-cells N       only the first N cells (a test run)
  --assume-storeys N  also report Strong Suburbs with buildings of unknown height taken as N storeys (stated in the output)
  --parcel-source ID  the plots for the street code's light planes (default: the city's default parcel source)
  --refresh-facts     read the building facts of cells already kept again (build dates from the city's building fact
                      sources); the streets whose houses' dates changed are then checked again
  Reads: Overpass (Tracestrack per backend/.env) for buildings and streets, the shared API for building facts and
  densities, the planning constraint source for designations, the app's parcel source for plots (one 0.01° cell a read).`;
if (args.includes('--help') || args.includes('-h') || !opt('--city') || !(box(opt('--bbox')) || (opt('--small-areas') && box(opt('--search'))))) {
    console.log(USAGE);
    process.exit(args.includes('--help') || args.includes('-h') ? 0 : 1);
}
const city = opt('--city');
const rules = (opt('--rules') || 'living-tradition,strong-suburbs').split(',');
const assumeStoreys = opt('--assume-storeys') ? Number(opt('--assume-storeys')) : null;
const refreshFacts = args.includes('--refresh-facts');
const SHARED_API = process.env.BUILDING_FACTS_API || Facts.API_ROOT;
const APP_API = process.env.AREA_ESTIMATE_APP_API || 'https://api.urbangametheory.xyz';
const CELL_DEG = 0.01;
const FLOOR_H = 3.5;
// Every read of the run (this script's, the building facts', the street code readers') gives up after READ_TIMEOUT_MS
// unless it sets its own signal, so a request the server never answers is retried instead of stalling the run (two
// such requests held one run for 22 and 12 minutes).
const READ_TIMEOUT_MS = 180000;
const READERS_TIMEOUT_MS = 30000;
// A source that fails this many streets in a row is taken as down: the run stops there and a rerun takes the rest.
// Streets are taken cell by cell, and the constraint source at times fails only its questions about buildings in a
// designated area, so a whole cell's streets can fail in a row while those beyond it still answer: the count is
// set well above one cell's streets.
const SOURCE_DOWN_STREETS = 40;
// Height survey reads: the gap between requests, the wait after a refusal for asking too often, and the widest
// window (a 0.01° cell is about 700 m by 1,100 m).
const HEIGHT_GAP_MS = 3000;
// --refresh-facts asks the shared API for every kept building again; it allows a client 600 requests an hour (cadastre-data
// buildings/routes.js factsLimiter), so a request of 200 buildings every FACTS_GAP_MS stays under it.
const FACTS_GAP_MS = 6500;
const HEIGHT_COOL_MS = 90000;
const HEIGHT_WINDOW_M = 1200;
const fetchOnce = globalThis.fetch;
globalThis.fetch = (url, init = {}) => fetchOnce(url, { ...init, signal: init.signal ?? AbortSignal.timeout(READ_TIMEOUT_MS) });
// The design every street is tried with: each house redrawn at the storeys tried, FLOOR_H each, under a low mansard
// (the setback storey Strong Suburbs allows: 3 m in all, rule-building-details.js). A kept check stands only for it.
const SS_DESIGN = Object.freeze({ roof: 'mansard-low', floorHeightM: FLOOR_H });
// Tests whose result depends on the height proposed: a building failing only these is tried a storey lower.
const HEIGHT_TESTS = ['ssStoreys', 'ssSetbackPlane', 'ssLightPlanes', 'ssDetached', 'ssHistoric'];
const LT = Eligibility.get('gb-living-tradition-mansards', '2026-11-27');
const SS = Eligibility.get('gb-strong-suburbs-street-code', '2021');
const cityConfig = require(`../../frontend/data/cities/${city}.js`) && globalThis.__cityConfigs?.[city];
const ruleSetIds = cityConfig?.planning?.ruleSetIds || [];

// Buildings and named streets of one Overpass cell, through the app's endpoint chain and throttle.
const fetchCell = createOverpassCellSource({
    label: 'area-estimate', priority: PRIORITY.other,
    buildQuery: ([w, s, e, n]) => `[out:json][timeout:25];(way["building"](${s},${w},${n},${e});way["highway"]["name"](${s},${w},${n},${e}););out geom;`,
    convert: (elements, cap) => {
        const features = [];
        for (const el of elements || []) {
            if (el.type !== 'way' || !Array.isArray(el.geometry)) continue;
            const pts = el.geometry.map(g => [g.lon, g.lat]);
            if (el.tags?.building !== undefined && pts.length >= 4 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) {
                features.push({ type: 'Feature', id: `w${el.id}`, geometry: { type: 'Polygon', coordinates: [pts] }, properties: { osm_id: `w${el.id}`, kind: 'building', building: el.tags.building } });
            } else if (el.tags?.highway && el.tags?.name) {
                features.push({ type: 'Feature', id: `w${el.id}`, geometry: { type: 'LineString', coordinates: pts }, properties: { osm_id: `w${el.id}`, kind: 'street', name: el.tags.name, highway: el.tags.highway } });
            }
        }
        return { features: features.slice(0, cap), truncated: features.length > cap };
    },
});

async function json(url) {
    const res = await fetch(url, { headers: { 'User-Agent': 'ugt-area-estimate', Accept: 'application/json' } });
    if (!res.ok) throw new Error(`${url.split('?')[0]}: HTTP ${res.status}`);
    return res.json();
}

// The area: a box, or the small areas named NAME (their outlines, read from the shared API in 0.1° tiles).
async function readArea() {
    if (box(opt('--bbox'))) { const b = box(opt('--bbox')); return { bbox: b, geometries: [{ type: 'Polygon', coordinates: [[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]]] }], areas: [] }; }
    const name = opt('--small-areas'), search = box(opt('--search'));
    const found = new Map();
    for (const tile of cellsOf(search, 0.1)) {
        const answer = await json(`${SHARED_API}/population/small-areas?bbox=${tile.bbox.map(v => v.toFixed(4)).join(',')}`);
        for (const area of answer.areas || []) if (String(area.name).startsWith(`${name} `)) found.set(area.code, area);
    }
    if (!found.size) throw new Error(`No small area named "${name} …" in ${search.join(',')}`);
    const geometries = [...found.values()].map(a => a.geometry);
    const pts = geometries.flatMap(g => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).flatMap(p => p[0]));
    const bbox = [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
    return { bbox, geometries, areas: [...found.values()].map(a => ({ code: a.code, name: a.name, densityPerHa: a.densityPerHa })) };
}

// The buildings' facts as the city's building fact sources resolve them (planning/restrictions.js
// buildingFactContracts: the session keeps each answer, so a building is read once a run). A read no source
// answered is tried again, at most three times, after the source's pause.
async function readFacts(ids) {
    for (let attempt = 1; ; attempt++) {
        try {
            return await buildingFactContracts(ids, { city });
        } catch (err) {
            if (attempt >= 4) throw err;
            log(`facts read failed (${err.message}); retry ${attempt}/3 in ${20 * attempt} s`);
            await new Promise(resolve => setTimeout(resolve, 20000 * attempt)); // backoff past the source's pause
        }
    }
}
// A kept cell's facts read again (--refresh-facts): its buildings' facts and build dates as the facts answer now;
// heights measured by the survey stay, and so do the Living Tradition verdicts (its tests read no build date). A
// street whose houses' dates changed is then checked again (checkStands). Returns { buildings, changed }.
async function refreshCellFacts(file) {
    const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
    const ids = kept.rows.map(row => row.id).filter(Boolean);
    const contracts = ids.length ? await readFacts(ids) : new Map();
    let changed = 0;
    kept.rows = kept.rows.map(row => {
        if (!row.id) return row;
        const contract = contracts.get(row.id) ?? null;
        const built = contract?.facts?.built?.value ?? null;
        if (JSON.stringify(built) !== JSON.stringify(row.built ?? null)) changed++;
        return { ...row, built, builtSource: contract?.facts?.built?.source ?? null, contract };
    });
    writeJsonAtomic(file, kept);
    return { buildings: ids.length, changed };
}

const moneyAt = (addedM2, at) => {
    if (!(typeof addedM2 === 'number' && addedM2 > 0)) return null;
    const m = moneyOf({ city, floorAreaM2: addedM2, keptFloorAreaM2: 0, plots: [], at });
    return { value: m.value, constructionCost: m.constructionCost, devCharge: m.devCharge, saleTax: m.saleTax, totalCost: m.totalCost, profit: m.profit, profitShare: m.profitShare };
};

async function main() {
    const area = await readArea();
    const slug = (opt('--small-areas') || area.bbox.map(v => v.toFixed(3)).join('_')).toLowerCase().replace(/[^a-z0-9_.-]+/g, '-');
    const out = path.resolve(opt('--out') || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'tmp', 'area-estimate', slug));
    fs.mkdirSync(path.join(out, 'cells'), { recursive: true });
    fs.mkdirSync(path.join(out, 'streets'), { recursive: true });
    const inArea = point => area.geometries.some(g => inGeometry(point, g));
    let cells = cellsOf(area.bbox, CELL_DEG);
    if (opt('--max-cells')) cells = cells.slice(0, Number(opt('--max-cells')));
    log(`${city}: area ${area.bbox.map(v => v.toFixed(4)).join(',')}${area.areas.length ? ` (${area.areas.length} small areas)` : ''}, ${cells.length} cells, rules ${rules.join(', ')} → ${out}`);
    const started = Date.now();

    // 1. Cells: the buildings whose centre lies in the cell and the area, their facts and the Living Tradition verdicts.
    let skipped = 0;
    const refreshed = { cells: 0, buildings: 0, changed: 0, failed: 0 };
    for (const [index, cell] of cells.entries()) {
        const file = path.join(out, 'cells', `${cell.key}.json`);
        if (fs.existsSync(file)) {
            skipped++;
            if (!refreshFacts) continue;
            // --refresh-facts: a kept cell's facts are read again. A failed read leaves the cell as it was for a rerun.
            try {
                const { buildings, changed } = await refreshCellFacts(file);
                refreshed.cells++; refreshed.buildings += buildings; refreshed.changed += changed;
                // Paced under the shared API's hourly limit: one gap per request the cell took (200 buildings each).
                await new Promise(resolve => setTimeout(resolve, FACTS_GAP_MS * Math.ceil(buildings / 200)));
                if (refreshed.cells % 25 === 0) log(`facts refreshed: ${refreshed.cells} cells, ${refreshed.buildings} buildings, ${refreshed.changed} build dates changed · cell ${index + 1}/${cells.length}`);
            } catch (err) { refreshed.failed++; log(`cell ${cell.key}: its facts could not be read again (${err.message}); left as it was`); }
            continue;
        }
        const pad = 0.0006;
        // One cell's failed read never stops the run: the cell is left without a file, counted as missing, and a rerun reads it.
        let fc, buildings, mine, contracts;
        try {
            fc = await fetchCell([cell.bbox[0] - pad, cell.bbox[1] - pad, cell.bbox[2] + pad, cell.bbox[3] + pad]);
            if (fc.partial || fc.truncated) { log(`cell ${cell.key}: the read was ${fc.partial ? 'partial' : 'truncated'}; left for a rerun`); continue; }
            buildings = fc.features.filter(f => f.properties.kind === 'building');
            mine = buildings.filter(f => { const c = centreOf(f.geometry); return c && c[0] >= cell.bbox[0] && c[0] < cell.bbox[2] && c[1] >= cell.bbox[1] && c[1] < cell.bbox[3] && inArea(c); });
            contracts = await readFacts(mine.map(factIdOf).filter(Boolean));
        } catch (err) { log(`cell ${cell.key}: the read failed (${err.message}); left for a rerun`); continue; }
        const rows = mine.map(f => {
            const id = factIdOf(f), contract = contracts.get(id), at = centreOf(f.geometry);
            const row = { id, at, footprint: f.geometry, existingHeightM: existingHeightOf(contract, FLOOR_H), built: contract?.facts?.built?.value ?? null,
                builtSource: contract?.facts?.built?.source ?? null, building: f.properties.building ?? null, contract: contract ?? null };
            if (rules.includes('living-tradition')) {
                const lt = judgeEligibility(LT, contract, f, buildings);
                row.lt = { ...lt, money: moneyAt(lt.addedM2, at) };
            }
            return row;
        });
        const streets = fc.features.filter(f => f.properties.kind === 'street').map(f => ({ name: f.properties.name, id: f.id, highway: f.properties.highway, line: f.geometry.coordinates }));
        writeJsonAtomic(file, { cell, rows, streets });
        const done = index + 1 - skipped, rate = (Date.now() - started) / Math.max(1, done);
        log(`cell ${index + 1}/${cells.length} ${cell.key}: ${mine.length} buildings · ETA ${Math.round(rate * (cells.length - index - 1) / 1000)} s`);
    }
    if (skipped) log(`${skipped} cells were already done (resumed)`);
    if (refreshFacts) log(`facts refreshed: ${refreshed.cells} cells, ${refreshed.buildings} buildings, ${refreshed.changed} build dates changed, ${refreshed.failed} cells not read`);

    // 1b. Heights: each building's existing height as the app measures it for one plan, from the height survey that
    // covers it (surface less terrain inside its footprint), in place of a height the facts state. A cell at a time,
    // one window read at once, kept in the cell's file; a building the survey measures no height for keeps the
    // facts' height and the survey's reason. A cell whose survey did not answer is asked again by a rerun.
    // The survey's service refuses a burst (the Environment Agency's answered HTTP 429 after some 23 requests in
    // 30 s, 2 December 2026, and states no limit): a request every HEIGHT_GAP_MS, a cell in one window where it
    // fits (two requests), and a refusal waited out. A cell the survey still does not answer ends the heights and
    // the run, for a rerun to take up: streets are not checked on half-measured houses.
    const pacedFetch = createPacedFetch({ fetchImpl: (url, init = {}) => fetchOnce(url, { ...init, signal: AbortSignal.any([init.signal, AbortSignal.timeout(READ_TIMEOUT_MS)].filter(Boolean)) }),
        gapMs: HEIGHT_GAP_MS, coolMs: HEIGHT_COOL_MS, log: message => log(`height survey: ${message}`) });
    // The measurer's own patience (6 s an attempt) would give up on a request still waiting its turn.
    const said = new Set();
    const measurer = HeightSurvey.createMeasurer({ surveys: HEIGHT_SURVEYS, proj4, fetchImpl: pacedFetch, maxWindowM: HEIGHT_WINDOW_M, attemptMs: 15 * 60 * 1000, attempts: 2,
        // The measurer says the same thing once a building: each message once a cell is enough.
        log: message => { if (!said.has(message)) { said.add(message); log(`height survey: ${message}`); } } });
    let measuredCells = 0, unanswered = 0;
    const heightsStarted = Date.now();
    for (const [index, cell] of cells.entries()) {
        const file = path.join(out, 'cells', `${cell.key}.json`);
        if (!fs.existsSync(file)) continue;
        const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
        const lacking = kept.rows.filter(row => row.heightSurvey === undefined && row.footprint);
        if (!lacking.length) continue;
        said.clear();
        const results = await measurer.measure(lacking.map(row => ({ id: row.id, geometry: row.footprint })), { concurrency: 1 });
        kept.rows = kept.rows.map(row => (row.heightSurvey === undefined ? withSurveyHeight(row, results.get(row.id)) : row));
        writeJsonAtomic(file, kept);
        measuredCells++;
        unanswered = kept.rows.filter(row => row.heightSurvey === undefined && row.footprint).length;
        const got = kept.rows.filter(row => typeof row.heightSurvey?.heightM === 'number').length;
        log(`heights ${index + 1}/${cells.length} ${cell.key}: ${got}/${kept.rows.length} buildings measured · ETA ${Math.round((Date.now() - heightsStarted) / measuredCells * (cells.length - index - 1) / 1000)} s`);
        if (unanswered) break;
    }
    if (unanswered) throw new Error(`The height survey did not answer for ${unanswered} buildings of a cell; the cells measured are kept. Run again to go on.`);
    const cellFiles = cells.map(c => path.join(out, 'cells', `${c.key}.json`)).filter(f => fs.existsSync(f)).map(f => JSON.parse(fs.readFileSync(f, 'utf8')));
    const rows = cellFiles.flatMap(c => c.rows);
    const missingCells = cells.length - cellFiles.length;

    // 2. Streets: every named street's buildings, raised to the most the street code allows there, checked as a plan.
    const ssRows = [];
    let failedReadStreets = 0, streetsNotReached = 0;
    if (rules.includes('strong-suburbs')) {
        // Each separate street of a name is checked on its own (streetUnits): two streets of one name are two.
        const streets = streetUnits(cellFiles.flatMap(c => c.streets));
        const unitById = new Map(streets.map(unit => [unit.id, unit]));
        const features = rows.map(r => ({ type: 'Feature', id: r.id, geometry: r.footprint, properties: { osm_id: `w${r.id.split('/')[1]}` } }));
        const grouped = streetsOf(features, streets);
        const rowById = new Map(rows.map(r => [r.id, r]));
        // What a street's check reads of a building besides its outline: its measured height and its build date.
        const readOf = id => checkedRead(rowById.get(id));
        for (const r of rows) factsCache.set(r.id, r.contract);
        // The street code's reads (the constraint source's designations) answer within a second when they answer at
        // all, and at times hang until the source's own gateway gives up after two minutes (HTTP 504). So each is
        // given READERS_TIMEOUT_MS, asked a second time after a gateway error, and then left failed: the street's
        // check is not kept and a rerun takes it again.
        const readersFetch = createRetryingFetch({ attempts: 2, gapMs: 5000, log,
            fetchImpl: (url, init = {}) => fetch(url.startsWith('/') ? APP_API + url : url, { ...init, signal: init.signal ?? AbortSignal.timeout(READERS_TIMEOUT_MS) }) });
        const readers = StreetCode.readers({ fetch: readersFetch, backendBase: APP_API, sharedApi: SHARED_API,
            config: PLANNING_SOURCES, ruleSetIds, readFacts });
        const allBuildings = features;
        // The density areas around the whole area, read once in 0.1° tiles (the source's limit).
        const densityAreas = new Map();
        const [w0, s0, e0, n0] = area.bbox;
        for (const tile of cellsOf([w0 - 0.01, s0 - 0.01, e0 + 0.01, n0 + 0.01], 0.1)) {
            const answer = await readers.density(tile.bbox);
            for (const a of answer.areas) densityAreas.set(`${a.scheme}:${a.code}`, a);
        }
        // The plots around each street (the light planes, paras 35 and 52), from the city's parcel source a cell at a time.
        const sources = (await json(`${APP_API}/parcel-sources`)).sources || [];
        const parcelSourceId = opt('--parcel-source') || sources.find(s => (s.cityIds || []).includes(city) && s.defaultForCity)?.id;
        if (!parcelSourceId) throw new Error(`No parcel source for ${city}; pass --parcel-source.`);
        const plots = plotReader(async ([w, s, e, n]) => {
            for (let attempt = 1; ; attempt++) {
                try {
                    const answer = await json(`${APP_API}/parcel-sources/${encodeURIComponent(parcelSourceId)}?bbox=${w},${s},${e},${n}`);
                    if (answer.complete !== true || !Array.isArray(answer.features)) throw new Error('the plots read was incomplete');
                    return answer.features.filter(f => f.id != null && f.geometry).map(f => ({ id: String(f.id), geometry: f.geometry }));
                } catch (err) {
                    if (attempt >= 4) throw err;
                    log(`plots read failed (${err.message}); retry ${attempt}/3 in ${20 * attempt} s`);
                    await new Promise(resolve => setTimeout(resolve, 20000 * attempt)); // backoff before the next request
                }
            }
        });
        log(`plots from ${parcelSourceId}`);
        // A building's designations do not depend on the height tried: the two or three checks of one street ask the
        // source once, and not again in that street once it has failed a read (onceUntilFailure).
        const designations = readers.designations && onceUntilFailure(readers.designations);
        const read = { ...readers, ...(designations ? { designations } : {}), plots,
            density: async () => ({ areas: [...densityAreas.values()], sources: [] }),
            // The area's buildings are already read: the ones near a street come from them (outside the area, none).
            buildingsNear: async ([w, s, e, n]) => allBuildings.filter(f => { const c = centreOf(f.geometry); return c[0] >= w && c[0] <= e && c[1] >= s && c[1] <= n; }) };
        // Streets in the order of the cell their first building is in, so the plots read for a cell serve its streets.
        const cellOf = f => { const [x, y] = centreOf(f.geometry); return [Math.floor(y / CELL_DEG), Math.floor(x / CELL_DEG)]; };
        const ordered = [...grouped].sort(([, a], [, b]) => { const [ay, ax] = cellOf(a[0]), [by, bx] = cellOf(b[0]); return ay - by || ax - bx; });
        let n = 0, failedInARow = 0;
        for (const [name, list] of ordered) {
            if (failedInARow >= SOURCE_DOWN_STREETS) {
                streetsNotReached = grouped.size - n;
                log(`a source failed ${failedInARow} streets in a row: stopped with ${streetsNotReached} streets not reached (a rerun takes them)`);
                break;
            }
            n++;
            if (!name) continue;
            const file = path.join(out, 'streets', `${streetSlug(name)}.json`);
            // A kept check stands only for the very buildings it read, at the heights and build dates it read: a street
            // that has gained or lost one, or whose houses have since been measured or dated, is checked again, and
            // so is one whose check had a failed read.
            let result = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
            if (result && !checkStands(result, list, id => rowById.get(id), SS_DESIGN)) { log(`street ${name}: its kept check no longer stands; checked again`); result = null; }
            const checkedNow = !result;
            if (!result) {
                designations?.reset();
                const lines = unitById.get(name).lines;
                // The cap first (the density near the street), then each building at it with one setback storey (a low mansard).
                const cap = StreetCode.storeyCap(SS, { areas: [...densityAreas.values()], street: lines, buildings: list.map(f => ({ geometry: f.geometry })) });
                const walls = cap.value ?? cap.bound;
                if (!walls) { result = { name, design: SS_DESIGN, cap, buildings: list.map(f => ({ id: f.id, ...readOf(f.id), verdict: 'unknown', reason: 'no storey cap' })) }; }
                else {
                    // Every building at the given walls with one setback storey (a low mansard), checked and measured together.
                    let outcome = null;
                    const judge = async wallsOf => {
                        const design = { buildingProposal: { typologyType: 'block', parameters: { mode: 'existing', roof: SS_DESIGN.roof } },
                            geometry: { buildings: list.map((f, i) => extendedFeature(f, { walls: wallsOf[i], floorHeightM: SS_DESIGN.floorHeightM, existingHeightM: rowById.get(f.id)?.existingHeightM ?? null, roof: SS_DESIGN.roof })) } };
                        outcome = await StreetCode.check(SS, { designs: [design], street: lines, read });
                        const measured = design.geometry.buildings.map(b => PlanYield.measureBuilding(b, design.buildingProposal, {}, design.geometry.buildings));
                        return outcome.buildings.map((b, i) => {
                            const m = measured[i];
                            const kept = m.keptGfaM2, assumedKept = assumeStoreys ? m.footprintM2 * Math.min(m.floors, assumeStoreys) : null;
                            return { id: list[i].id, ...readOf(list[i].id), verdict: b.result.verdict, failing: b.result.tests.filter(t => t.status === 'fail').map(t => t.id),
                                unknown: b.result.tests.filter(t => t.status === 'unknown').map(t => t.id),
                                // Each failing test as the check gives it (a plane's clearance in metres, below zero when crossed, and its plots).
                                why: b.result.tests.filter(t => t.status === 'fail').map(t => JSON.stringify(t).slice(0, 400)),
                                addedM2: typeof kept === 'number' ? Math.max(0, m.gfaM2 - kept) : null,
                                assumedAddedM2: kept === null && assumedKept !== null ? Math.max(0, m.gfaM2 - assumedKept) : null };
                        });
                    };
                    // Each building at the tallest height up to the cap that fails nothing, down to its own storeys.
                    const minWalls = list.map(f => { const h = rowById.get(f.id)?.existingHeightM; return typeof h === 'number' && h > 0 ? Math.max(1, Math.round(h / FLOOR_H)) : 1; });
                    const stepped = await tallestPassing({ cap: walls, minWalls, judge, heightTests: HEIGHT_TESTS });
                    result = { name, design: SS_DESIGN, walls, checks: stepped.calls, cap: outcome.cap, historic: outcome.historic, errors: outcome.errors,
                        buildings: stepped.buildings.map(b => ({ ...b.result, walls: b.walls })) };
                }
                writeJsonAtomic(file, result);
                log(`street ${n}/${grouped.size} ${name}: ${list.length} buildings, cap ${walls ?? 'unknown'}${result.checks ? `, ${result.checks} checks` : ''}`);
            }
            // Streets passed over because their kept check stands say nothing of the source's state now.
            if (result.errors?.length) { failedReadStreets++; failedInARow++; } else if (checkedNow) failedInARow = 0;
            for (const b of result.buildings) {
                const at = rowById.get(b.id)?.at;
                // Fails only tests a protected neighbour may waive (light planes): possible with the neighbours' waivers.
                const waivable = (b.failing || []).length > 0 && b.failing.every(id => SS.tests.find(test => test.id === id)?.effect === 'waivable');
                ssRows.push({ ...b, waivable, street: name, money: moneyAt(b.addedM2, at), assumedMoney: moneyAt(b.assumedAddedM2, at) });
            }
        }
    }

    // 3. The summary.
    const summary = { city, area: { bbox: area.bbox, smallAreas: area.areas }, generatedAt: ts(), cells: cells.length, cellsMissing: missingCells,
        buildings: rows.length, builtKnown: rows.filter(r => r.built).length, builtBySource: rows.reduce((m, r) => { if (r.builtSource) m[r.builtSource] = (m[r.builtSource] || 0) + 1; return m; }, {}),
        heightKnown: rows.filter(r => r.existingHeightM !== null).length, heightBySurvey: rows.filter(r => typeof r.heightSurvey?.heightM === 'number').length,
        heightSurveyUnmeasured: rows.reduce((m, r) => { const why = r.heightSurvey?.rejection || (r.heightSurvey ? null : 'not-asked'); if (why) m[why] = (m[why] || 0) + 1; return m; }, {}) };
    if (rules.includes('living-tradition')) summary.livingTradition = summarize(rows.map(r => ({ ...r.lt })));
    if (rules.includes('strong-suburbs')) {
        summary.strongSuburbs = { design: SS_DESIGN, storeyHeightM: FLOOR_H, streetsWithFailedReads: failedReadStreets, streetsNotReached, ...summarize(ssRows) };
        if (assumeStoreys) summary.strongSuburbsAssumed = { assumption: `buildings of unknown height taken as ${assumeStoreys} storeys`,
            ...summarize(ssRows.map(r => ({ ...r, addedM2: r.addedM2 ?? r.assumedAddedM2, money: r.money ?? r.assumedMoney }))) };
    }
    summary.elapsedS = Math.round((Date.now() - started) / 1000);
    writeJsonAtomic(path.join(out, 'summary.json'), summary, 1);
    log(`done: ${rows.length} buildings in ${cellFiles.length}/${cells.length} cells${missingCells ? ` (${missingCells} to rerun)` : ''}${failedReadStreets ? ` · ${failedReadStreets} streets had a failed read (a rerun checks them again)` : ''} · ${summary.elapsedS} s · ${path.join(out, 'summary.json')}`);
    // A run with cells unread or street checks a read failed in is not a clean run: a rerun takes just those.
    if (missingCells || failedReadStreets || streetsNotReached) process.exitCode = 1;
}

main().catch(err => { console.error(`[${ts()}] [area-estimate] failed: ${err.stack || err.message}`); process.exit(1); });
