#!/usr/bin/env node
// UPU Borovje version 3: the plots as the plan draws them, every street exactly the ground its lanes cut, and
// the strip between the two its own street-land plot (README.md, "Version 3: plots as drawn").
//
// A street's land in the app is the footprint of its lanes (centre line + cross-section), cut by
// `corridorSurfaceFootprintForDefinition` in road-drawing.js; the plan's road band is wider in places. The
// building plots are the faces of sheet 4's plot outlines and the parks version 2's parks without their label
// bulbs (extract-plan.py --step plots). What lies between a plot and the lanes is street land the lanes do not
// pave: each such strip becomes a plot of its own in the layout beside it, marked as street land (`use:
// 'street'`), and the streets fill their sidewalks out across it (`edgeFill.limit: 'parcels'`). A strip with
// no plot beside it (between the collector and the gardens south of it) is not taken and stays with its
// cadastral parcel, which is city land.
//
// Every step starts from version 2, which borovje-designs.mjs builds from the committed data (no proposal rows
// are read); the members version 3 changes are written to data/streets-fit.json by design key and replayed by
// borovje-designs.mjs.
//
//   node fit-streets.mjs --capture --app <app url> [--api <api>]   # the app's own footprints → data/street-footprints.json (agent-browser)
//   node fit-streets.mjs --export-v2 <file>                        # version 2's extent and parks, for extract-plan.py --step plots
//   node fit-streets.mjs --compute                                 # version 2 + traced plots + footprints → data/streets-fit.json
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createRequire } from 'node:module';
import { canonicalRoadDefinition } from '../../backend/scripts/lib/restatement-publish.mjs';
import { borovjeState } from './borovje-designs.mjs';

const require = createRequire(new URL('../../backend/package.json', import.meta.url));
const turf = require('@turf/turf');
const log = message => console.log(`[${new Date().toISOString()}] ${message}`);
const FOOTPRINT_FILE = new URL('./data/street-footprints.json', import.meta.url);
const FIT_FILE = new URL('./data/streets-fit.json', import.meta.url);
const PLOTS_FILE = new URL('./data/plots.geojson', import.meta.url);
const PARKS_FILE = new URL('./data/parks.geojson', import.meta.url);
export const REPAIR = 'borovje-plots-as-drawn-v1';
// A strip becomes a plot only if it shares at least MIN_SHARED_EDGE_M of edge with a plot; pieces smaller than
// MIN_PIECE_M2 (the app's smallest plot, parcel-layout-validation.js) are rounding between two outlines and stay
// with their parcel. A piece that is not a strip lies between two traced outlines, not beside a street: it joins
// the park (else the plot) it shares most edge with.
// A strip runs along a street: at least MIN_LANE_SHARE of its outline lies on the lanes. A piece that meets
// the lanes only at a street's end (the R2 park's tail, where IS-1 and IS-2 stop) is not street land.
const RULE = Object.freeze({ MIN_SHARED_EDGE_M: 1, MIN_PIECE_M2: 1, MIN_LANE_SHARE: 0.25, MIN_WIDTH_M: 1.5 });
// The sidewalks fill out across the street-land plots (corridor-edge-fill.js).
const EDGE_FILL = Object.freeze({ limit: 'parcels' });
// Stretches that are not streets of their own. The IS-1 cell at the north-east corner lies on the collector's
// band where it bends north: its axis runs 8 m beside the collector's last stretch and ends on the same
// vertex, so as a street its lanes covered the collector's own (overlapping road surfaces at that junction).
// Its ground is the collector's.
export const DUPLICATE_STRETCHES = Object.freeze(['upu-kolno-pjesacka-sjeveroistok']);
// Stretches traced past their end, by the number of points they keep. The north pedestrian street (IS-2) ends
// at the north corner of the R2 park (sheet 2a); its trace ran on through the park's tail to IS-1, which
// sheet 1 draws as park (R2 hatch) and sheet 4 as a footpath in it.
export const TRIMMED_STRETCHES = Object.freeze({ 'upu-pjesacka-sjever': 2 });

// Version 2 with the street changes of version 3: the duplicate stretch dropped, the overlong one trimmed and,
// with `centred`, every stretch but the collector's centred on its band (needs data/plots.geojson and
// data/parks.geojson, so not for --export-v2).
async function version2Streets({ centred = false } = {}) {
    const state = await borovjeState(2);
    for (const road of state.roads) {
        const d = road.definition;
        const keep = d.segmentIds.map(id => !DUPLICATE_STRETCHES.includes(id));
        const trim = (segment, i) => (TRIMMED_STRETCHES[d.segmentIds[i]] ? segment.slice(0, TRIMMED_STRETCHES[d.segmentIds[i]]) : segment);
        road.changed = !(keep.every(Boolean) && !d.segmentIds.some(id => TRIMMED_STRETCHES[id]));
        if (!road.changed) continue;
        road.definition = { ...d,
            segments: d.segments.map(trim).filter((_, i) => keep[i]), points: d.points.map(trim).filter((_, i) => keep[i]),
            segmentIds: d.segmentIds.filter((_, i) => keep[i]),
            segmentProfiles: Object.fromEntries(Object.entries(d.segmentProfiles).filter(([id]) => !DUPLICATE_STRETCHES.includes(id))) };
        road.droppedStretches = d.segmentIds.filter((_, i) => !keep[i]);
        road.trimmedStretches = Object.fromEntries(d.segmentIds.filter(id => TRIMMED_STRETCHES[id]).map(id => {
            const kept = road.definition.segments[road.definition.segmentIds.indexOf(id)];
            return [id, Math.round(turf.length(turf.lineString(kept.map(p => [p.lng, p.lat])), { units: 'kilometers' }) * 10000) / 10];
        }));
    }
    if (centred) await centreOnBands(state);
    return state;
}

// The pedestrian and shared streets were traced off sheet 2a a few metres off the middle of their band (IS-2
// south ran 4 m east of it where it meets the collector, so its lanes cut M1-4 and left a strip beside M1-3).
// Each such stretch is moved onto the middle of the band between the traced plots and parks beside it: at
// points along it, the free distance to the outlines left and right is measured, and the stretch becomes the
// line fitted through the midpoints. An end on the collector moves to where the new line crosses it (a new
// vertex of the collector, on its line); a free end is projected onto the new line. The collector
// keeps its trace: its south side is the plan's edge, not a plot.
const BAND = Object.freeze({ RAY_M: 15, MIN_SAMPLES: 5, COLLECTOR: /^upu-sabirna-ulica/ });
async function centreOnBands(state) {
    const [plots, parks] = await Promise.all([PLOTS_FILE, PARKS_FILE].map(async file => JSON.parse(await readFile(file, 'utf8'))));
    const outlines = [...plots.features, ...parks.features].map(f => turf.polygonToLine(f));
    const lat0 = 45.787;
    const k = Math.cos(lat0 * Math.PI / 180);
    const toXY = p => turf.toMercator(turf.point([p.lng, p.lat])).geometry.coordinates.map(v => v * k);
    const toLL = ([x, y]) => { const [lng, lat] = turf.toWgs84(turf.point([x / k, y / k])).geometry.coordinates; return { lat, lng }; };
    const free = (xy, dir) => {
        const ray = turf.lineString([toLL(xy), toLL([xy[0] + dir[0] * BAND.RAY_M, xy[1] + dir[1] * BAND.RAY_M])].map(p => [p.lng, p.lat]));
        let best = null;
        for (const outline of outlines) {
            for (const hit of turf.lineIntersect(ray, outline).features) {
                const h = toXY({ lng: hit.geometry.coordinates[0], lat: hit.geometry.coordinates[1] });
                const m = Math.hypot(h[0] - xy[0], h[1] - xy[1]);
                if (best === null || m < best) best = m;
            }
        }
        return best;
    };
    const sameLL = (a, b) => Math.abs(a.lat - b.lat) < 1e-9 && Math.abs(a.lng - b.lng) < 1e-9;
    const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
    for (const road of state.roads) {
        const d = road.definition;
        d.segmentIds.forEach((id, index) => {
            if (BAND.COLLECTOR.test(id)) return;
            const seg = d.segments[index];
            if (seg.length !== 2) throw new Error(`${id}: only a straight stretch can be centred, it has ${seg.length} points`);
            const [a, b] = seg.map(toXY);
            const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
            const dir = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
            const right = [dir[1], -dir[0]];
            const mids = [];
            for (let f = 0.05; f < 0.96; f += 0.05) {
                const p = [a[0] + dir[0] * len * f, a[1] + dir[1] * len * f];
                const l = free(p, [-right[0], -right[1]]);
                const r = free(p, right);
                if (l === null || r === null) continue;
                mids.push([p[0] + right[0] * (r - l) / 2, p[1] + right[1] * (r - l) / 2]);
            }
            if (mids.length < BAND.MIN_SAMPLES) throw new Error(`${id}: its band is bounded on both sides at only ${mids.length} points`);
            // The line through the midpoints (principal axis).
            const c = [mids.reduce((s, m) => s + m[0], 0) / mids.length, mids.reduce((s, m) => s + m[1], 0) / mids.length];
            let sxx = 0, sxy = 0, syy = 0;
            for (const m of mids) { const x = m[0] - c[0], y = m[1] - c[1]; sxx += x * x; sxy += x * y; syy += y * y; }
            const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
            let u = [Math.cos(angle), Math.sin(angle)];
            if (u[0] * dir[0] + u[1] * dir[1] < 0) u = [-u[0], -u[1]];
            const project = p => { const t = (p[0] - c[0]) * u[0] + (p[1] - c[1]) * u[1]; return [c[0] + u[0] * t, c[1] + u[1] * t]; };
            const shifts = [];
            const ends = [a, b].map((end, which) => {
                const ll = seg[which];
                // An end on the collector: where the new line crosses it, nearest the old junction. The point
                // becomes a vertex of that collector stretch (on its line, so the collector keeps its trace).
                const onCollector = d.segmentIds.some((cid, ci) => BAND.COLLECTOR.test(cid) && d.segments[ci].some(q => sameLL(q, ll)));
                let to = project(end);
                if (onCollector) {
                    let best = null;
                    d.segmentIds.forEach((cid, ci) => {
                        if (!BAND.COLLECTOR.test(cid)) return;
                        const line = d.segments[ci].map(toXY);
                        for (let j = 0; j < line.length - 1; j += 1) {
                            const e = line[j];
                            const w = [line[j + 1][0] - e[0], line[j + 1][1] - e[1]];
                            const denom = cross(u, w);
                            if (Math.abs(denom) < 1e-9) continue;
                            const along = cross([c[0] - e[0], c[1] - e[1]], u) / -denom;
                            if (along < 0 || along > 1) continue;
                            const hit = [e[0] + w[0] * along, e[1] + w[1] * along];
                            const m = Math.hypot(hit[0] - end[0], hit[1] - end[1]);
                            if (!best || m < best.m) best = { m, hit, ci, j, along };
                        }
                    });
                    if (!best) throw new Error(`${id}: its centred line does not cross the collector`);
                    to = best.hit;
                    const line = d.segments[best.ci];
                    const segLen = Math.hypot(...[0, 1].map(q => toXY(line[best.j + 1])[q] - toXY(line[best.j])[q]));
                    if (best.along * segLen < 0.05) to = toXY(line[best.j]);
                    else if ((1 - best.along) * segLen < 0.05) to = toXY(line[best.j + 1]);
                    else line.splice(best.j + 1, 0, toLL(to));
                }
                shifts.push(Math.hypot(to[0] - end[0], to[1] - end[1]));
                return toLL(to);
            });
            d.segments[index] = ends;
            road.centred = { ...(road.centred || {}), [id]: shifts.map(m => Math.round(m * 10) / 10) };
            road.changed = true;
        });
        d.points = structuredClone(d.segments);
    }
}
// How long the app may take to load its road builder.
const APP_READY_MS = 5 * 60 * 1000;
const WAIT_ERROR_MS = 5 * 1000;

const { values } = parseArgs({ options: {
    capture: { type: 'boolean' }, compute: { type: 'boolean' }, 'export-v2': { type: 'string' },
    app: { type: 'string' }, api: { type: 'string' }, help: { type: 'boolean' }
} });
if (values.help || (!values.capture && !values.compute && !values['export-v2'])) {
    console.log(`Usage:
  node fit-streets.mjs --capture --app <app url> [--api <api>]   # needs agent-browser and a running app
  node fit-streets.mjs --export-v2 <file>
  python3 extract-plan.py --step plots --v2 <file>
  node fit-streets.mjs --compute
--capture asks the running app (opened in Zagreb, on --api when given) for the footprint each version-2 street's
lanes cut and writes data/street-footprints.json. --export-v2 writes version 2's extent (its plots and street
land) and parks, which extract-plan.py --step plots traces into data/plots.geojson and data/parks.geojson.
--compute assembles them in PostGIS through backend/.env (DATABASE_URL; geometry only, no table is read),
validates the result and writes data/streets-fit.json. Version 2 is built from the committed data
(borovje-designs.mjs); no step reads or writes a record anywhere.`);
    process.exit(0);
}
const geometryOf = value => (value?.type === 'Feature' ? value.geometry : value);
const firstLine = error => String((error && error.message) || error).split('\n')[0];

// ---------------------------------------------------------------------------------------------------------
// --capture: ask the app itself for each street's footprint (the ground its lanes cut).
// ---------------------------------------------------------------------------------------------------------
async function capture() {
    if (!values.app) throw new Error('--capture needs --app <app url>');
    const state = await version2Streets({ centred: true });
    const definitions = {};
    for (const road of state.roads) {
        // The street as the app holds it; the footprint comes from the lanes alone.
        const definition = canonicalRoadDefinition(road.definition);
        delete definition.polygon;
        definitions[road.key] = definition;
    }
    const app = values.app.replace(/\/+$/, '');
    const session = `fit-streets-${process.pid}`;
    const browser = (args, options = {}) => execFileSync('agent-browser', ['--session', session, ...args],
        { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['pipe', 'pipe', 'pipe'], ...options });
    try {
        // The builder measures metres in the active city's projection (HTRS96 for Zagreb), so the app must
        // be opened in Zagreb: without a city every width came out scaled by ~0.72.
        const backend = values.api ? `&backend=${encodeURIComponent(values.api.replace(/\/+$/, ''))}` : '';
        browser(['open', `${app}/?city=zagreb&reduceMotion=1${backend}`], { timeout: 180_000 });
        const deadline = Date.now() + APP_READY_MS;
        for (;;) {
            const since = Date.now();
            try {
                browser(['wait', '--fn', "typeof window.corridorSurfaceFootprintForDefinition === 'function'"], { timeout: 180_000 });
                break;
            } catch (error) {
                if (Date.now() - since < WAIT_ERROR_MS) throw new Error(`agent-browser wait failed: ${firstLine(error)}`);
                if (Date.now() > deadline) throw new Error(`the app did not load its road builder within ${APP_READY_MS / 60000} minutes`);
                log('waiting for the app to load its road builder');
            }
        }
        const script = `(() => {
            const definitions = ${JSON.stringify(definitions)};
            return Object.fromEntries(Object.entries(definitions).map(([key, d]) => [key, window.corridorSurfaceFootprintForDefinition(d)]));
        })()`;
        const footprints = JSON.parse(browser(['eval', '--stdin'], { input: script, timeout: 120_000 }));
        for (const road of state.roads) {
            if (!/Polygon/.test(footprints[road.key]?.type || '')) throw new Error(`the app gave no footprint for ${road.key}`);
        }
        await writeFile(FOOTPRINT_FILE, `${JSON.stringify({
            comment: 'Generated by fit-streets.mjs --capture: each version-2 street\'s footprint as the app cuts it (corridorSurfaceFootprintForDefinition), by design key.',
            app: '<app>',
            footprints
        }, null, 1)}\n`);
        log(`captured ${state.roads.length} footprints → ${FOOTPRINT_FILE.pathname}`);
    } finally {
        try { browser(['close'], { timeout: 120_000 }); } catch (error) { log(`closing session ${session} failed: ${firstLine(error)}`); }
    }
}

// ---------------------------------------------------------------------------------------------------------
// --export-v2: what extract-plan.py --step plots traces against.
// ---------------------------------------------------------------------------------------------------------
async function exportVersion2(file) {
    const state = await version2Streets();
    const pieces = [...state.layouts.flatMap(layout => layout.plots.map(plot => geometryOf(plot.geometry))),
        ...state.roads.map(road => geometryOf(road.definition.polygon))];
    const extent = pieces.map(g => turf.feature(g)).reduce((sum, item) => turf.union(sum, item));
    if (extent.geometry.type !== 'Polygon') throw new Error(`version 2's extent is ${extent.geometry.type}, expected one Polygon`);
    const parks = state.parks.map(park => ({ key: park.key, name: park.name, geometry: park.geometry }));
    await writeFile(file, `${JSON.stringify({ extent: extent.geometry, parks })}\n`);
    log(`version 2: extent and ${parks.length} parks → ${file}`);
}

// ---------------------------------------------------------------------------------------------------------
// --compute: plots as drawn, streets as their lanes, the strips between them street-land plots.
// ---------------------------------------------------------------------------------------------------------
async function compute() {
    const [{ footprints }, traced, tracedParks] = await Promise.all([FOOTPRINT_FILE, PLOTS_FILE, PARKS_FILE]
        .map(async file => JSON.parse(await readFile(file, 'utf8'))));
    const state = await version2Streets({ centred: true });
    log(`version 2: ${state.layouts.length} parcel layouts, ${state.roads.length} streets, ${state.buildings.length} buildings, ${state.parks.length} parks`);
    require('dotenv').config({ path: new URL('../../backend/.env', import.meta.url).pathname, quiet: true });
    const { createPool } = require('./db/connection.cjs');
    const pool = createPool({ max: 1 });
    const db = await pool.connect();
    const q = (sql, params) => db.query(sql, params);
    const gj = value => JSON.stringify(geometryOf(value));
    try {
        // piece: every plot of version 3 (kind 'building' | 'park' | 'street') with the layout it belongs to.
        await q(`CREATE TEMP TABLE piece (key text PRIMARY KEY, member text, kind text, name text, g geometry, old geometry)`);
        await q(`CREATE TEMP TABLE street (member text PRIMARY KEY, land geometry)`);
        await q(`CREATE TEMP TABLE extent AS SELECT NULL::geometry AS g`);
        const layoutOf = new Map(state.layouts.flatMap(layout => layout.plots.map(plot => [plot.key, layout])));
        const oldPlot = key => layoutOf.get(key)?.plots.find(plot => plot.key === key);
        await q(`UPDATE extent SET g = ST_UnaryUnion(ST_Collect(ARRAY(SELECT ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(x), 4326)) FROM unnest($1::text[]) x)))`,
            [[...state.layouts.flatMap(layout => layout.plots.map(plot => gj(plot.geometry))), ...state.roads.map(road => gj(road.definition.polygon))]]);
        for (const road of state.roads) {
            if (!footprints[road.key]) throw new Error(`${FOOTPRINT_FILE.pathname} has no footprint for ${road.key}: recapture`);
            await q(`INSERT INTO street VALUES ($1, ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($2), 4326)))`, [road.key, JSON.stringify(footprints[road.key])]);
        }
        const lanes = `(SELECT ST_Union(land) FROM street)`;
        const largest = g => `(SELECT d.geom FROM ST_Dump(ST_CollectionExtract(${g}, 3)) d ORDER BY ST_Area(d.geom) DESC LIMIT 1)`;
        // A plot or park keeps no part narrower than MIN_WIDTH_M: such a sliver along a lane (where a
        // traced outline overshoots the street's end) is street land, and falls to the strips below.
        const trimmed = g => `ST_Transform(ST_Intersection(ST_Transform(${g}, 3765), ST_Buffer(ST_Buffer(ST_Transform(${g}, 3765),
                -${RULE.MIN_WIDTH_M / 2}, 'join=mitre'), ${RULE.MIN_WIDTH_M / 2}, 'join=mitre')), 4326)`;
        // Building plots: the traced faces, inside the extent, off the lanes.
        for (const f of traced.features) {
            const key = f.properties.name.toLowerCase();
            const old = oldPlot(key);
            if (!old) throw new Error(`traced plot ${f.properties.name} is not a plot of version 2`);
            await q(`INSERT INTO piece SELECT $1, $2, 'building', $3, ${largest(trimmed(`ST_Difference(ST_Intersection(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($4), 4326)), (SELECT g FROM extent)), ${lanes})`))},
                ST_SetSRID(ST_GeomFromGeoJSON($5), 4326)`, [key, layoutOf.get(key).key, old.name, gj(f.geometry), gj(old.geometry)]);
        }
        // Parks: the traced parks, off the lanes and the building plots.
        for (const f of tracedParks.features) {
            const key = f.properties.key;
            const old = oldPlot(key);
            if (!old) throw new Error(`traced park ${f.properties.name} is not a plot of version 2`);
            await q(`INSERT INTO piece SELECT $1, $2, 'park', $3, ${largest(trimmed(`ST_Difference(ST_Intersection(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($4), 4326)), (SELECT g FROM extent)),
                    ST_Union(${lanes}, (SELECT ST_Union(g) FROM piece WHERE kind = 'building')))`))}, ST_SetSRID(ST_GeomFromGeoJSON($5), 4326)`,
                [key, layoutOf.get(key).key, old.name, gj(f.geometry), gj(old.geometry)]);
        }
        const { rows: have } = await q('SELECT key FROM piece');
        const absent = [...layoutOf.keys()].filter(key => !have.some(r => r.key === key));
        if (absent.length) throw new Error(`version-2 plots without a traced outline: ${absent.join(', ')}`);

        // What is left: strips beside the lanes, and gaps between two traced outlines.
        const shared = (a, b) => `ST_Length(ST_Transform(ST_Intersection(ST_Boundary(${a}), ST_Buffer(${b}, 1e-7)), 3765))`;
        const rest = (await q(`WITH r AS (SELECT (ST_Dump(ST_CollectionExtract(ST_Difference((SELECT g FROM extent),
                    ST_Union(${lanes}, (SELECT ST_Union(g) FROM piece))), 3))).geom AS g)
            SELECT ST_AsGeoJSON(g, 15) AS g, ST_Area(ST_Transform(g, 3765)) AS m2, ST_Area(ST_Transform(${trimmed('g')}, 3765)) AS wide_m2,
                   ARRAY[round(ST_X(ST_PointOnSurface(g))::numeric, 6), round(ST_Y(ST_PointOnSurface(g))::numeric, 6)]::float8[] AS at,
                   ${shared('r.g', lanes)} AS lane_m, ST_Perimeter(ST_Transform(r.g, 3765)) AS perimeter_m,
                   (SELECT key FROM piece p ORDER BY (p.kind = 'park' AND ${shared('r.g', 'p.g')} >= $1::float8) DESC, ${shared('r.g', 'p.g')} DESC LIMIT 1) AS gap_owner,
                   (SELECT key FROM piece p ORDER BY ${shared('r.g', 'p.g')} DESC LIMIT 1) AS beside,
                   (SELECT max(${shared('r.g', 'p.g')}) FROM piece p) AS plot_m
            FROM r ORDER BY m2 DESC`, [RULE.MIN_SHARED_EDGE_M])).rows;
        // Snapped to its owner within a centimetre: a piece measured as sharing an edge may sit a hair off it.
        const join = gap => q(`UPDATE piece SET g = ST_UnaryUnion(ST_Collect(g, ST_Snap(ST_SetSRID(ST_GeomFromGeoJSON($2), 4326), g, 1e-7))) WHERE key = $1`, [gap.gap_owner, gap.g]);
        const kept = [];
        const gaps = [];
        const strips = [];
        for (const piece of rest) {
            if (piece.m2 < RULE.MIN_PIECE_M2 || piece.plot_m < RULE.MIN_SHARED_EDGE_M) { kept.push(piece); continue; }
            // A sliver narrower than MIN_WIDTH_M throughout (a plot's edge drawn just short of the lanes) is no
            // strip and no crack between a plot and a park: it joins the outline it runs along.
            if (piece.wide_m2 < RULE.MIN_PIECE_M2) { gaps.push({ ...piece, gap_owner: piece.beside }); continue; }
            if (piece.lane_m < RULE.MIN_LANE_SHARE * piece.perimeter_m) { gaps.push(piece); continue; }
            strips.push(piece);
        }
        for (const gap of gaps) await join(gap);
        // Street-land plots, numbered by layout and size; each joins the layout of the plot it lies beside.
        const memberOf = new Map((await q('SELECT key, member FROM piece')).rows.map(r => [r.key, r.member]));
        const counters = {};
        for (const strip of strips) {
            const member = memberOf.get(strip.beside);
            counters[member] = (counters[member] || 0) + 1;
            const n = `${state.layouts.find(layout => layout.key === member).index + 1}.${counters[member]}`;
            strip.key = `ul-${n.replace('.', '-')}`;
            await q(`INSERT INTO piece VALUES ($1, $2, 'street', $3, ST_SetSRID(ST_GeomFromGeoJSON($4), 4326), NULL)`,
                [strip.key, member, `Ulični pojas ${n}`, strip.g]);
        }

        // Checks: plots are one polygon each and overlap neither a street nor each other; each layout is one
        // connected pool; every official building stands on its plot.
        const split = (await q(`SELECT key, ST_NumGeometries(ST_Multi(g)) AS n FROM piece WHERE g IS NULL OR ST_NumGeometries(ST_Multi(g)) > 1`)).rows;
        if (split.length) {
            const parts = (await q(`SELECT key, ST_Area(ST_Transform((d).geom, 3765)) AS m2, ST_AsText(ST_PointOnSurface((d).geom)) AS at FROM (SELECT key, ST_Dump(g) AS d FROM piece WHERE key = ANY($1)) x`, [split.map(r => r.key)])).rows;
            throw new Error(`plots split or lost: ${split.map(r => `${r.key}(${r.n ?? 0})`).join(', ')}; parts: ${parts.map(p => `${p.key} ${Number(p.m2).toFixed(1)} m² at ${p.at}`).join('; ')}`);
        }
        const { rows: [overlap] } = await q(`SELECT
              COALESCE((SELECT sum(ST_Area(ST_Transform(ST_Intersection(p.g, s.land), 3765))) FROM piece p, street s), 0) AS on_street,
              (SELECT sum(ST_Area(ST_Transform(g, 3765))) - ST_Area(ST_Transform(ST_Union(g), 3765)) FROM piece) AS between_plots`);
        if (overlap.on_street > 0.5 || overlap.between_plots > 0.5) throw new Error(`overlap: plots on streets ${overlap.on_street} m², between plots ${overlap.between_plots} m²`);
        const brokenPools = (await q(`SELECT member FROM piece GROUP BY member HAVING ST_NumGeometries(ST_Multi(ST_Union(g))) > 1`)).rows;
        if (brokenPools.length) throw new Error(`layouts no longer one connected pool: ${brokenPools.map(r => r.member).join(', ')}`);
        for (const building of state.buildings) {
            const { rows: [r] } = await q(`SELECT ST_Area(ST_Transform(ST_Difference(ST_SetSRID(ST_GeomFromGeoJSON($1), 4326), g), 3765)) AS m2 FROM piece WHERE key = $2`,
                [JSON.stringify(building.geometry), building.key]);
            if (!r || r.m2 > 0.01) throw new Error(`building ${building.name} leaves its plot by ${r?.m2} m²`);
        }

        const pieces = (await q(`SELECT key, member, kind, name, ST_AsGeoJSON(g, 15) AS g, ST_Area(ST_Transform(g, 3765)) AS m2,
            ST_Area(ST_Transform(old, 3765)) AS before_m2 FROM piece ORDER BY member, kind <> 'street', key`)).rows;
        const members = {};
        for (const layout of state.layouts) {
            const own = pieces.filter(p => p.member === layout.key);
            const { rows: [u] } = await q('SELECT ST_AsGeoJSON(ST_Union(g), 15) AS g FROM piece WHERE member = $1', [layout.key]);
            members[layout.key] = {
                pool: JSON.parse(u.g),
                plots: Object.fromEntries(own.map(p => [p.key, {
                    geometry: JSON.parse(p.g), m2: Number(p.m2.toFixed(1)),
                    ...(p.kind === 'street' ? { use: 'street', name: p.name } : {})
                }]))
            };
        }
        for (const road of state.roads) {
            const d = road.definition;
            members[road.key] = { polygon: footprints[road.key], edgeFill: { ...EDGE_FILL }, ...(road.changed ? {
                segments: d.segments, segmentIds: d.segmentIds, segmentProfiles: d.segmentProfiles,
                ...(road.droppedStretches ? { droppedStretches: road.droppedStretches, trimmedStretches: road.trimmedStretches } : {}),
                ...(road.centred ? { centred: road.centred } : {}) } : {}) };
        }
        for (const park of state.parks) members[park.key] = { geometry: JSON.parse(pieces.find(p => p.key === park.key).g) };

        const { rows: [areas] } = await q(`SELECT ST_Area(ST_Transform(ST_Difference((SELECT g FROM extent), (SELECT ST_Union(g) FROM piece WHERE kind <> 'street')), 3765)) AS band,
            (SELECT ST_Area(ST_Transform(ST_Union(land), 3765)) FROM street) AS lanes`);
        const result = {
            comment: 'Generated by fit-streets.mjs --compute: the UPU Borovje members of version 3 (plots as drawn, streets as their lanes, the strips between them street-land plots), by design key, geometry in EPSG:4326. borovje-designs.mjs replays them onto version 2.',
            repair: REPAIR,
            rule: RULE,
            streetLandM2: { lanes: Math.round(areas.lanes), streetPlots: Math.round(strips.reduce((s, p) => s + p.m2, 0)), leftWithParcel: Math.round(kept.reduce((s, k) => s + k.m2, 0)) },
            plots: pieces.filter(p => p.kind !== 'street').map(p => ({ plot: p.key, fromM2: Math.round(p.before_m2), toM2: Math.round(p.m2) })),
            streetPlots: pieces.filter(p => p.kind === 'street').map(p => ({ plot: p.key, layout: p.member, m2: Number(p.m2.toFixed(1)) })),
            gapsJoined: gaps.map(g => ({ to: g.gap_owner, m2: Number(g.m2.toFixed(1)), at: g.at, laneM: Number(Number(g.lane_m).toFixed(1)), perimeterM: Number(Number(g.perimeter_m).toFixed(1)) })),
            leftWithItsParcel: kept.map(k => ({ m2: Number(k.m2.toFixed(1)), sharedWithPlotM: Number(Number(k.plot_m).toFixed(2)), at: k.at })),
            members
        };
        await writeFile(FIT_FILE, `${JSON.stringify(result, null, 1)}\n`);
        log(`lanes ${result.streetLandM2.lanes} m²; ${strips.length} street-land plots ${result.streetLandM2.streetPlots} m²; ${gaps.length} gaps joined (${Math.round(gaps.reduce((s, g) => s + g.m2, 0))} m²)`);
        log(`plots: ${result.plots.map(p => `${p.plot} ${p.fromM2}→${p.toM2}`).join(', ')}`);
        log(`left with its cadastral parcel: ${kept.length} pieces, ${result.streetLandM2.leftWithParcel} m²`);
        log(`members → ${FIT_FILE.pathname}`);
    } finally {
        db.release();
        await pool.end();
    }
}

if (values.capture) await capture();
else if (values['export-v2']) await exportVersion2(values['export-v2']);
else await compute();
