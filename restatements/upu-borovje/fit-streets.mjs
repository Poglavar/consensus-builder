#!/usr/bin/env node
// UPU Borovje version 3: the plots as the plan draws them, every street exactly the ground its lanes cut, and
// the strip between the two a plot of its own (README.md, "Version 3: plots as drawn").
//
// A street's land in the app is the footprint of its lanes (centre line + cross-section), cut by
// `corridorSurfaceFootprintForDefinition` in road-drawing.js; the plan's road band is wider in places. The
// building plots are the faces of sheet 4's plot outlines and the parks version 2's parks without their label
// bulbs (extract-plan.py --step plots). What lies between a plot and the lanes is street land the lanes do not
// pave: each such strip becomes a plot of its own in the layout beside it (`strip: true`; a layout's plots
// are geometry only), and borovje-designs.mjs lays a pavement on it, a paved open-space design of its own,
// as a park stands on its plot. A strip with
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
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createRequire } from 'node:module';
import { captureFootprints } from './capture-footprints.mjs';
import { borovjeState } from './borovje-designs.mjs';

const require = createRequire(new URL('../../backend/package.json', import.meta.url));
const turf = require('@turf/turf');
const { withoutHairlines } = require('../frontend/js/geometry-tolerances.js');
const log = message => console.log(`[${new Date().toISOString()}] ${message}`);
const FOOTPRINT_FILE = new URL('./data/street-footprints.json', import.meta.url);
const FIT_FILE = new URL('./data/streets-fit.json', import.meta.url);
const PLOTS_FILE = new URL('./data/plots.geojson', import.meta.url);
const PARKS_FILE = new URL('./data/parks.geojson', import.meta.url);
const AXIS_FILE = new URL('./data/collector-axis.geojson', import.meta.url);
export const REPAIR = 'borovje-plots-as-drawn-v1';
// A strip becomes a plot only if it shares at least MIN_SHARED_EDGE_M of edge with a plot; a piece smaller than
// MIN_PIECE_M2 (the app's smallest plot, parcel-layout-validation.js) is rounding between two outlines and joins
// the one it runs along. A piece that is not a strip lies between two traced outlines, not beside a street: it joins
// the park (else the plot) it shares most edge with, but only where the plot stays free of slivers: of the
// piece, the part no narrower than SLIVER_M once it lies against that plot. A ribbon along a plot's edge widens
// the plot; where it runs on past the plot's corner (round a cell the plan gives no plot, say) it would stick
// out of it, and is offered to the next plot beside it, or else left with its cadastral parcel.
// A strip runs along a street: at least MIN_LANE_SHARE of its outline lies on the lanes. A piece that meets
// the lanes only at a street's end (the R2 park's tail, where IS-1 and IS-2 stop) is not street land.
// No plot or park ends up with more than MAX_SLIVER_M2 narrower than SLIVER_M (the tips of its sharpest
// corners), and none with a slit in it: the fit refuses otherwise. A strip is narrow by nature.
const RULE = Object.freeze({ MIN_SHARED_EDGE_M: 1, MIN_PIECE_M2: 1, MIN_LANE_SHARE: 0.25, MIN_WIDTH_M: 1.5, SLIVER_M: 3, MAX_SLIVER_M2: 3 });
// The collector's north-east end and the IS-1 stretch at that corner, laid as sheet 2a draws them
// (data/collector-axis.geojson, extract-plan.py --step axis). The trace followed the middle of the SP band;
// where the band widens at the corner it turned north-west into the IS-1 cell and ended there, with the
// IS-1 stretch 8 m beside it on the same vertex. The plan's own axis, a dashed line, runs on north-east and
// leaves the plan through its north-east edge, towards Ulica I. gardijske brigade Tigrovi. So:
//  - the collector keeps its line up to the vertex before that turn (its first turn sharper than
//    HOOK_TURN_DEG) and from there follows the drawn axis to the plan's edge. The distance it had from the
//    axis there (version 2 centred it between the plots and the corrected edge) tapers to nothing over
//    RAMP_M, as version 2's own shifts do towards a street's end;
//  - the IS-1 stretch crosses its cell: from the middle of the cell's side away from the collector, through
//    the middle of the side towards it, to the collector's line, which gets a vertex there.
export const RELAID = Object.freeze({ COLLECTOR_END: 'upu-sabirna-ulica-2', STUB: 'upu-kolno-pjesacka-sjeveroistok',
    HOOK_TURN_DEG: 45, RAMP_M: 25, NORMAL_M: 6, SIMPLIFY_M: 0.4, END_REACH_M: 15, MIN_SIDE_M: 8, STUB_REACH_M: 40 });
// Stretches traced past their end, by the number of points they keep. The north pedestrian street (IS-2) ends
// at the north corner of the R2 park (sheet 2a); its trace ran on through the park's tail to IS-1, which
// sheet 1 draws as park (R2 hatch) and sheet 4 as a footpath in it.
export const TRIMMED_STRETCHES = Object.freeze({ 'upu-pjesacka-sjever': 2 });

// A local metric frame for the street geometry (Web Mercator scaled to ground metres at the site).
const FRAME_K = Math.cos(45.787 * Math.PI / 180);
const toXY = p => turf.toMercator(turf.point([p.lng, p.lat])).geometry.coordinates.map(v => v * FRAME_K);
const toLL = ([x, y]) => { const [lng, lat] = turf.toWgs84(turf.point([x / FRAME_K, y / FRAME_K])).geometry.coordinates; return { lat, lng }; };
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const span = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const lengthM = line => Math.round(line.slice(1).reduce((sum, p, i) => sum + span(toXY(line[i]), toXY(p)), 0) * 10) / 10;
// Where the segment a–b crosses c–d, with its place along a–b (0..1), or null.
function crossing(a, b, c, d) {
    const u = [b[0] - a[0], b[1] - a[1]];
    const w = [d[0] - c[0], d[1] - c[1]];
    const denom = cross(u, w);
    if (Math.abs(denom) < 1e-12) return null;
    const t = cross([c[0] - a[0], c[1] - a[1]], w) / denom;
    const v = cross([c[0] - a[0], c[1] - a[1]], u) / denom;
    return (t < 0 || t > 1 || v < 0 || v > 1) ? null : { t, v, point: [a[0] + u[0] * t, a[1] + u[1] * t] };
}
// Version 2's whole ground: its plots and its street land, one polygon.
function version2Extent(state) {
    const pieces = [...state.layouts.flatMap(layout => layout.plots.map(plot => geometryOf(plot.geometry))),
        ...state.roads.map(road => geometryOf(road.definition.polygon))];
    const extent = pieces.map(g => turf.feature(g)).reduce((sum, item) => turf.union(sum, item));
    if (extent.geometry.type !== 'Polygon') throw new Error(`version 2's extent is ${extent.geometry.type}, expected one Polygon`);
    return extent.geometry;
}

// Lays the collector's north-east end and the IS-1 stretch there as the sheet draws them (RELAID).
async function relayNorthEast(state) {
    const { features } = JSON.parse(await readFile(AXIS_FILE, 'utf8'));
    const named = name => features.find(f => f.properties.name === name)?.geometry.coordinates;
    const axis = named('sabirna-ulica-os').map(([lng, lat]) => toXY({ lng, lat }));
    const cell = named('kolno-pjesacka-sjeveroistok-celija')[0].map(([lng, lat]) => toXY({ lng, lat }));
    const road = state.roads.find(item => item.definition.segmentIds.includes(RELAID.COLLECTOR_END));
    const d = road.definition;
    const [ci, si] = [RELAID.COLLECTOR_END, RELAID.STUB].map(id => d.segmentIds.indexOf(id));
    if (si < 0) throw new Error(`${road.key} has no stretch ${RELAID.STUB}`);
    const old = d.segments[ci];
    const pts = old.map(toXY);
    const bearing = (a, b) => Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI;
    const turnAt = i => Math.abs(((bearing(pts[i], pts[i + 1]) - bearing(pts[i - 1], pts[i]) + 540) % 360) - 180);
    const hook = pts.findIndex((_, i) => i > 0 && i < pts.length - 1 && turnAt(i) > RELAID.HOOK_TURN_DEG);
    if (hook < 2) throw new Error(`${RELAID.COLLECTOR_END} has no turn sharper than ${RELAID.HOOK_TURN_DEG}°: its end is already laid on the axis`);
    const kept = old.slice(0, hook);
    const sameLL = (a, b) => Math.abs(a.lat - b.lat) < 1e-9 && Math.abs(a.lng - b.lng) < 1e-9;
    const orphan = d.segmentIds.find((id, i) => i !== ci && i !== si && [d.segments[i][0], d.segments[i].at(-1)].some(end => old.slice(hook).some(p => sameLL(p, end))));
    if (orphan) throw new Error(`${orphan} ends on the stretch of ${RELAID.COLLECTOR_END} that is laid anew`);

    // The axis by station, and where the last kept vertex stands beside it (left of it is positive).
    const station = [0];
    for (let i = 1; i < axis.length; i += 1) station.push(station[i - 1] + span(axis[i - 1], axis[i]));
    const from = pts[hook - 1];
    let beside = null;
    for (let i = 0; i < axis.length - 1; i += 1) {
        const u = [axis[i + 1][0] - axis[i][0], axis[i + 1][1] - axis[i][1]];
        const len = Math.hypot(...u);
        const t = Math.max(0, Math.min(1, ((from[0] - axis[i][0]) * u[0] + (from[1] - axis[i][1]) * u[1]) / (len * len)));
        const foot = [axis[i][0] + u[0] * t, axis[i][1] + u[1] * t];
        const m = span(foot, from);
        if (!beside || m < beside.m) beside = { m, station: station[i] + len * t, left: Math.sign(cross(u, [from[0] - foot[0], from[1] - foot[1]])) * m };
    }
    // The axis from there on, each dash moved sideways by what is left of that distance. The normal is taken
    // across NORMAL_M of the axis: neighbouring dashes are 3 m apart and a pixel (0.2 m) uncertain.
    const shifted = [];
    axis.forEach((p, i) => {
        const along = station[i] - beside.station;
        if (along < RELAID.NORMAL_M / 2) return;
        const back = axis[Math.max(0, station.findLastIndex(s => s <= station[i] - RELAID.NORMAL_M / 2))];
        const next = station.findIndex(s => s >= station[i] + RELAID.NORMAL_M / 2);
        const ahead = axis[next === -1 ? axis.length - 1 : next];
        const len = span(back, ahead);
        const normal = [-(ahead[1] - back[1]) / len, (ahead[0] - back[0]) / len];
        const shift = beside.left * Math.max(0, 1 - along / RELAID.RAMP_M);
        shifted.push([p[0] + normal[0] * shift, p[1] + normal[1] * shift]);
    });
    if (shifted.length < 5) throw new Error('the drawn axis ends before the collector\'s kept line does');
    // Douglas–Peucker, so the line bends where the axis does and not at every dash.
    const simplify = line => {
        if (line.length < 3) return line;
        const [a, b] = [line[0], line.at(-1)];
        let worst = { m: 0, i: 0 };
        line.forEach((p, i) => { const m = Math.abs(cross([b[0] - a[0], b[1] - a[1]], [p[0] - a[0], p[1] - a[1]])) / span(a, b); if (m > worst.m) worst = { m, i }; });
        return worst.m > RELAID.SIMPLIFY_M ? [...simplify(line.slice(0, worst.i + 1)).slice(0, -1), ...simplify(line.slice(worst.i))] : [a, b];
    };
    let tail = simplify([from, ...shifted]).slice(1);
    // To the plan's edge: the last stretch runs on straight, and the line ends where it leaves version 2's ground.
    const [p, q] = [tail.at(-2) || from, tail.at(-1)];
    const reach = [q[0] + (q[0] - p[0]) / span(p, q) * RELAID.END_REACH_M, q[1] + (q[1] - p[1]) / span(p, q) * RELAID.END_REACH_M];
    const edge = version2Extent(state).coordinates.flatMap(ring => ring.slice(1).map((c, i) => [toXY({ lng: ring[i][0], lat: ring[i][1] }), toXY({ lng: c[0], lat: c[1] })]));
    const path = [from, ...tail, reach];
    let end = null;
    for (let i = 0; i < path.length - 1 && !end; i += 1) {
        const hits = edge.map(([a, b]) => crossing(path[i], path[i + 1], a, b)).filter(Boolean).sort((a, b) => a.t - b.t);
        if (hits.length) end = { after: i, point: hits[0].point };
    }
    if (!end) throw new Error(`the drawn axis does not leave the plan within ${RELAID.END_REACH_M} m of its last dash`);
    tail = [...path.slice(1, end.after + 1), end.point];

    // The IS-1 stretch across its cell.
    let line = [from, ...tail];
    const toLine = point => Math.min(...line.slice(1).map((b, i) => {
        const a = line[i];
        const u = [b[0] - a[0], b[1] - a[1]];
        const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * u[0] + (point[1] - a[1]) * u[1]) / (u[0] * u[0] + u[1] * u[1])));
        return span(point, [a[0] + u[0] * t, a[1] + u[1] * t]);
    }));
    const sides = cell.slice(1).map((b, i) => ({ m: span(cell[i], b), mid: [(cell[i][0] + b[0]) / 2, (cell[i][1] + b[1]) / 2] }))
        .filter(side => side.m >= RELAID.MIN_SIDE_M).map(side => ({ ...side, away: toLine(side.mid) })).sort((a, b) => a.away - b.away);
    if (sides.length < 3) throw new Error(`the IS-1 cell has ${sides.length} sides of ${RELAID.MIN_SIDE_M} m or more, expected its mouth, its far side and the two between`);
    const [mouth, far] = [sides[0], sides.at(-1)];
    const dir = [(mouth.mid[0] - far.mid[0]) / span(far.mid, mouth.mid), (mouth.mid[1] - far.mid[1]) / span(far.mid, mouth.mid)];
    const beyond = [mouth.mid[0] + dir[0] * RELAID.STUB_REACH_M, mouth.mid[1] + dir[1] * RELAID.STUB_REACH_M];
    const meets = line.slice(1).map((b, i) => ({ i, hit: crossing(mouth.mid, beyond, line[i], b) })).filter(item => item.hit).sort((a, b) => a.hit.t - b.hit.t)[0];
    if (!meets) throw new Error('the IS-1 stretch does not reach the collector\'s line');
    const near = [line[meets.i], line[meets.i + 1]].find(v => span(v, meets.hit.point) < 0.05);
    const junction = near || meets.hit.point;
    if (!near) line = [...line.slice(0, meets.i + 1), junction, ...line.slice(meets.i + 1)];

    const junctionLL = toLL(junction);
    const collector = [...kept, ...line.slice(1).map(v => (v === junction ? junctionLL : toLL(v)))];
    d.segments[ci] = collector;
    d.segments[si] = [toLL(far.mid), junctionLL];
    d.points = structuredClone(d.segments);
    road.changed = true;
    road.relaid = {
        [RELAID.COLLECTOR_END]: { keptVertices: kept.length, besideAxisM: Math.round(beside.left * 100) / 100, vertices: collector.length,
            endsAt: [Number(collector.at(-1).lng.toFixed(7)), Number(collector.at(-1).lat.toFixed(7))] },
        [RELAID.STUB]: { cellSidesM: sides.map(side => Math.round(side.m * 10) / 10), meetsCollectorAtDeg: Math.round(Math.abs(((bearing(far.mid, mouth.mid) - bearing(line[meets.i], line[meets.i + (near ? 1 : 2)]) + 540) % 360) - 180)) }
    };
}

// Version 2 with the street changes of version 3: the collector's north-east end and the IS-1 stretch there
// laid as the sheet draws them, the overlong stretch trimmed and, with `centred`, every other stretch but the
// collector's centred on its band (needs data/plots.geojson and data/parks.geojson, so not for --export-v2).
async function version2Streets({ centred = false } = {}) {
    const state = await borovjeState(2);
    for (const road of state.roads) {
        const d = road.definition;
        if (!d.segmentIds.some(id => TRIMMED_STRETCHES[id])) continue;
        const trim = (segment, i) => (TRIMMED_STRETCHES[d.segmentIds[i]] ? segment.slice(0, TRIMMED_STRETCHES[d.segmentIds[i]]) : segment);
        road.definition = { ...d, segments: d.segments.map(trim), points: d.points.map(trim) };
        road.changed = true;
    }
    await relayNorthEast(state);
    if (centred) await centreOnBands(state);
    // The named streets whose length these changes move: the trimmed and the re-laid stretches, the collector
    // as the sum of its stretches.
    for (const road of state.roads) {
        const d = road.definition;
        const of = id => lengthM(d.segments[d.segmentIds.indexOf(id)]);
        const lengths = Object.fromEntries(d.segmentIds.filter(id => TRIMMED_STRETCHES[id] || id === RELAID.STUB).map(id => [id, of(id)]));
        if (d.segmentIds.includes(RELAID.COLLECTOR_END)) {
            const base = d.segmentIds.find(id => BAND.COLLECTOR.test(id));
            lengths[base] = Math.round(d.segmentIds.filter(id => BAND.COLLECTOR.test(id)).reduce((sum, id) => sum + of(id), 0) * 10) / 10;
        }
        if (Object.keys(lengths).length) road.stretchLengthsM = lengths;
    }
    return state;
}

// The pedestrian and shared streets were traced off sheet 2a a few metres off the middle of their band (IS-2
// south ran 4 m east of it where it meets the collector, so its lanes cut M1-4 and left a strip beside M1-3).
// Each such stretch is moved onto the middle of the band between the traced plots and parks beside it: at
// points along it, the free distance to the outlines left and right is measured, and the stretch becomes the
// line fitted through the midpoints. An end on the collector moves to where the new line crosses it (a new
// vertex of the collector, on its line); a free end is projected onto the new line. The collector
// keeps its trace: its south side is the plan's edge, not a plot. The IS-1 stretch at the north-east corner
// keeps the line relayNorthEast gave it, which is the middle of its own cell.
const BAND = Object.freeze({ RAY_M: 15, MIN_SAMPLES: 5, COLLECTOR: /^upu-sabirna-ulica/ });
async function centreOnBands(state) {
    const [plots, parks] = await Promise.all([PLOTS_FILE, PARKS_FILE].map(async file => JSON.parse(await readFile(file, 'utf8'))));
    const outlines = [...plots.features, ...parks.features].map(f => turf.polygonToLine(f));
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
    for (const road of state.roads) {
        const d = road.definition;
        d.segmentIds.forEach((id, index) => {
            if (BAND.COLLECTOR.test(id) || id === RELAID.STUB) return;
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

// ---------------------------------------------------------------------------------------------------------
// --capture: ask the app itself for each street's footprint (the ground its lanes cut).
// ---------------------------------------------------------------------------------------------------------
async function capture() {
    if (!values.app) throw new Error('--capture needs --app <app url>');
    const state = await version2Streets({ centred: true });
    const footprints = captureFootprints(Object.fromEntries(state.roads.map(road => [road.key, road.definition])),
        { app: values.app, api: values.api, session: `fit-streets-${process.pid}`, log });
    await writeFile(FOOTPRINT_FILE, `${JSON.stringify({
        comment: 'Generated by fit-streets.mjs --capture: each version-2 street\'s footprint as the app cuts it (corridorSurfaceFootprintForDefinition), by design key.',
        app: '<app>',
        footprints
    }, null, 1)}\n`);
    log(`captured ${state.roads.length} footprints → ${FOOTPRINT_FILE.pathname}`);
}

// ---------------------------------------------------------------------------------------------------------
// --export-v2: what extract-plan.py --step plots traces against.
// ---------------------------------------------------------------------------------------------------------
async function exportVersion2(file) {
    const state = await version2Streets();
    const parks = state.parks.map(park => ({ key: park.key, name: park.name, geometry: park.geometry }));
    await writeFile(file, `${JSON.stringify({ extent: version2Extent(state), parks })}\n`);
    log(`version 2: extent and ${parks.length} parks → ${file}`);
}

// ---------------------------------------------------------------------------------------------------------
// --compute: plots as drawn, streets as their lanes, the strips between them plots of their own.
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
        // A plot or park keeps no part narrower than SLIVER_M: such a sliver along a lane (where a
        // traced outline overshoots the street's end, or follows a rounded corner the lanes cut square)
        // is street land, and falls to the strips below.
        const narrowerThan = (g, widthM) => `ST_Transform(ST_Intersection(ST_Transform(${g}, 3765), ST_Buffer(ST_Buffer(ST_Transform(${g}, 3765),
                -${widthM / 2}, 'join=mitre'), ${widthM / 2}, 'join=mitre')), 4326)`;
        const trimmed = g => narrowerThan(g, RULE.SLIVER_M);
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
            SELECT ST_AsGeoJSON(g, 15) AS g, ST_Area(ST_Transform(g, 3765)) AS m2, ST_Area(ST_Transform(${narrowerThan('g', RULE.MIN_WIDTH_M)}, 3765)) AS wide_m2,
                   ARRAY[round(ST_X(ST_PointOnSurface(g))::numeric, 6), round(ST_Y(ST_PointOnSurface(g))::numeric, 6)]::float8[] AS at,
                   ${shared('r.g', lanes)} AS lane_m, ST_Perimeter(ST_Transform(r.g, 3765)) AS perimeter_m,
                   ARRAY(SELECT key FROM piece p WHERE ${shared('r.g', 'p.g')} >= $1::float8
                         ORDER BY (p.kind = 'park') DESC, ${shared('r.g', 'p.g')} DESC) AS gap_owners,
                   ARRAY(SELECT key FROM piece p WHERE ${shared('r.g', 'p.g')} >= $1::float8 ORDER BY ${shared('r.g', 'p.g')} DESC) AS besides,
                   (SELECT key FROM piece p ORDER BY ${shared('r.g', 'p.g')} DESC LIMIT 1) AS beside,
                   (SELECT max(${shared('r.g', 'p.g')}) FROM piece p) AS plot_m
            FROM r ORDER BY m2 DESC`, [RULE.MIN_SHARED_EDGE_M])).rows;
        // Snapped to its owner within a centimetre, and the owner to it: a piece measured as sharing an edge may
        // sit a hair off it, and joined so would leave a slit in the plot. The opening closes such hairs first.
        // Each owner in turn takes the gap less what would stick out of it: the parts of the gap that do not
        // survive an opening of owner and gap together by SLIVER_M. Such a part counts when it is at least
        // MIN_PIECE_M2, or SLIVER_M long and a centimetre wide on average (less is rounding). The opening's
        // outline lies a hair off the edges it runs along, so it is snapped to their corners before it cuts:
        // the cut then leaves no step where it meets an outline. What no owner takes comes back.
        const mitre = `'join=mitre'`;
        const join = async gap => {
            const taken = [];
            let left = gap.g;
            for (const owner of gap.owners) {
                if (!left) break;
                const parts = (await q(`
                    WITH o AS (SELECT g FROM piece WHERE key = $1),
                         gap AS (SELECT ST_Snap(ST_SetSRID(ST_GeomFromGeoJSON($2), 4326), o.g, 1e-7) AS g FROM o),
                         opened AS (SELECT ST_Buffer(ST_Buffer(ST_Buffer(ST_Transform(ST_UnaryUnion(ST_Collect(ST_Snap(o.g, gap.g, 1e-7), gap.g)), 3765),
                             0.01, ${mitre}), -${RULE.SLIVER_M / 2 + 0.01}, ${mitre}), ${RULE.SLIVER_M / 2}, ${mitre}) AS g FROM o, gap),
                         cut AS (SELECT ST_Snap(ST_Transform(opened.g, 4326), ST_UnaryUnion(ST_Collect(o.g, gap.g)), 1e-7) AS g FROM o, gap, opened),
                         stuck AS (SELECT d.geom AS g, ST_Transform(d.geom, 3765) AS m
                             FROM gap, cut, ST_Dump(ST_CollectionExtract(ST_Difference(gap.g, cut.g), 3)) d),
                         out AS (SELECT COALESCE(ST_Union(g), 'SRID=4326;POLYGON EMPTY'::geometry) AS g FROM stuck
                             WHERE ST_Area(m) >= $3::float8 OR (ST_MaxDistance(m, m) >= $4::float8 AND ST_Area(m) >= 0.01 * ST_MaxDistance(m, m))),
                         part AS (SELECT (ST_Dump(ST_CollectionExtract(ST_Difference(gap.g, out.g), 3))).geom AS g, true AS fits FROM gap, out
                                  UNION ALL SELECT (ST_Dump(ST_CollectionExtract(ST_Intersection(gap.g, out.g), 3))).geom, false FROM gap, out)
                    SELECT ST_AsGeoJSON(part.g, 15) AS g, ST_Area(ST_Transform(part.g, 3765)) AS m2,
                           part.fits AND ${shared('part.g', '(SELECT g FROM o)')} >= $5::float8 AS joins FROM part`,
                [owner, left, RULE.MIN_PIECE_M2, RULE.SLIVER_M, RULE.MIN_SHARED_EDGE_M])).rows;
                const joining = parts.filter(part => part.joins);
                for (const part of joining) {
                    await q(`UPDATE piece SET g = (SELECT ST_UnaryUnion(ST_Collect(ST_Snap(piece.g, p.g, 1e-7), p.g))
                        FROM (SELECT ST_Snap(ST_SetSRID(ST_GeomFromGeoJSON($2), 4326), piece.g, 1e-7) AS g) p) WHERE key = $1`, [owner, part.g]);
                    taken.push({ to: owner, m2: part.m2 });
                }
                const rest = parts.filter(part => !part.joins).map(part => part.g);
                left = rest.length ? (await q(`SELECT ST_AsGeoJSON(ST_Collect(ARRAY(SELECT ST_SetSRID(ST_GeomFromGeoJSON(x), 4326) FROM unnest($1::text[]) x)), 15) AS g`, [rest])).rows[0].g : null;
            }
            const leftParts = left ? (await q(`SELECT ST_Area(ST_Transform(d.geom, 3765)) AS m2,
                    ARRAY[round(ST_X(ST_PointOnSurface(d.geom))::numeric, 6), round(ST_Y(ST_PointOnSurface(d.geom))::numeric, 6)]::float8[] AS at
                FROM ST_Dump(ST_SetSRID(ST_GeomFromGeoJSON($1), 4326)) d`, [left])).rows : [];
            return { taken, left: leftParts };
        };
        const kept = [];
        const gaps = [];
        const strips = [];
        for (const piece of rest) {
            if (piece.plot_m < RULE.MIN_SHARED_EDGE_M) { kept.push(piece); continue; }
            // A sliver narrower than MIN_WIDTH_M throughout (a plot's edge drawn just short of the lanes), or a
            // piece too small for a plot, is no strip and no crack between a plot and a park: it joins the
            // outline it runs along.
            if (piece.m2 < RULE.MIN_PIECE_M2 || piece.wide_m2 < RULE.MIN_PIECE_M2) { gaps.push({ ...piece, owners: piece.besides }); continue; }
            if (piece.lane_m < RULE.MIN_LANE_SHARE * piece.perimeter_m) { gaps.push({ ...piece, owners: piece.gap_owners }); continue; }
            strips.push(piece);
        }
        const joined = [];
        for (const gap of gaps) {
            const { taken, left } = await join(gap);
            joined.push(...taken.map(part => ({ ...part, at: gap.at, lane_m: gap.lane_m, perimeter_m: gap.perimeter_m })));
            // What no plot could take without a sliver stays with its cadastral parcel.
            kept.push(...left.filter(part => part.m2 >= 0.05).map(part => ({ ...part, plot_m: gap.plot_m, sliver: true })));
        }
        // Strip plots, numbered by layout and size; each joins the layout of the plot it lies beside.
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

        // No plot keeps a hairline (a run out and back along one line, a slit of no area), which the joins
        // above leave where two outlines run a hair apart: the app's own rule for a live parcel
        // (geometry-tolerances.js withoutHairlines), applied to what the plan publishes.
        for (const row of (await q('SELECT key, ST_AsGeoJSON(g, 15) AS g FROM piece')).rows) {
            const geometry = JSON.parse(row.g);
            const clean = withoutHairlines(geometry);
            if (clean !== geometry) await q('UPDATE piece SET g = ST_SetSRID(ST_GeomFromGeoJSON($2), 4326) WHERE key = $1', [row.key, JSON.stringify(clean)]);
        }

        // Checks: plots are one polygon each, sound in metres as in degrees, free of slivers and slits, and
        // overlap neither a street nor each other; each layout is one connected pool without slits; every
        // official building stands on its plot.
        const unsound = (await q(`SELECT key, ST_IsValidReason(ST_Transform(g, 3765)) AS why FROM piece WHERE NOT ST_IsValid(g) OR NOT ST_IsValid(ST_Transform(g, 3765))`)).rows;
        if (unsound.length) throw new Error(`plots that touch or cross themselves: ${unsound.map(r => `${r.key} (${r.why})`).join(', ')}`);
        const split = (await q(`SELECT key, ST_NumGeometries(ST_Multi(g)) AS n FROM piece WHERE g IS NULL OR ST_NumGeometries(ST_Multi(g)) > 1`)).rows;
        if (split.length) {
            const parts = (await q(`SELECT key, ST_Area(ST_Transform((d).geom, 3765)) AS m2, ST_AsText(ST_PointOnSurface((d).geom)) AS at FROM (SELECT key, ST_Dump(g) AS d FROM piece WHERE key = ANY($1)) x`, [split.map(r => r.key)])).rows;
            throw new Error(`plots split or lost: ${split.map(r => `${r.key}(${r.n ?? 0})`).join(', ')}; parts: ${parts.map(p => `${p.key} ${Number(p.m2).toFixed(1)} m² at ${p.at}`).join('; ')}`);
        }
        const slivered = (await q(`SELECT key, sliver_m2, slit_m2 FROM (SELECT key,
                ST_Area(m) - ST_Area(ST_Buffer(ST_Buffer(m, -${RULE.SLIVER_M / 2}, 'join=mitre'), ${RULE.SLIVER_M / 2}, 'join=mitre')) AS sliver_m2,
                ST_Area(ST_Buffer(ST_Buffer(m, 0.01, 'join=mitre'), -0.01, 'join=mitre')) - ST_Area(m) AS slit_m2
            FROM (SELECT key, ST_Transform(g, 3765) AS m FROM piece WHERE kind <> 'street') p) x
            WHERE sliver_m2 > $1::float8 OR slit_m2 > 0.05`, [RULE.MAX_SLIVER_M2])).rows;
        if (slivered.length) throw new Error(`plots with slivers or slits: ${slivered.map(r => `${r.key} (${Number(r.sliver_m2).toFixed(1)} m² narrower than ${RULE.SLIVER_M} m, slits ${Number(r.slit_m2).toFixed(2)} m²)`).join(', ')}`);
        const { rows: [overlap] } = await q(`SELECT
              COALESCE((SELECT sum(ST_Area(ST_Transform(ST_Intersection(p.g, s.land), 3765))) FROM piece p, street s), 0) AS on_street,
              (SELECT sum(ST_Area(ST_Transform(g, 3765))) - ST_Area(ST_Transform(ST_Union(g), 3765)) FROM piece) AS between_plots`);
        if (overlap.on_street > 0.5 || overlap.between_plots > 0.5) throw new Error(`overlap: plots on streets ${overlap.on_street} m², between plots ${overlap.between_plots} m²`);
        const slitPools = (await q(`SELECT member, slit_m2 FROM (SELECT member, ST_Area(ST_Buffer(ST_Buffer(m, 0.01, 'join=mitre'), -0.01, 'join=mitre')) - ST_Area(m) AS slit_m2
            FROM (SELECT member, ST_Transform(ST_Union(g), 3765) AS m FROM piece GROUP BY member) p) x WHERE slit_m2 > 0.05`)).rows;
        if (slitPools.length) throw new Error(`layouts with slits between their plots: ${slitPools.map(r => `${r.member} (${Number(r.slit_m2).toFixed(2)} m²)`).join(', ')}`);
        const brokenPools = (await q(`SELECT member FROM piece GROUP BY member HAVING ST_NumGeometries(ST_Multi(ST_Union(g))) > 1`)).rows;
        if (brokenPools.length) {
            const parts = (await q(`WITH pool AS (SELECT member, (ST_Dump(ST_Union(g))).geom AS g FROM piece WHERE member = ANY($1) GROUP BY member)
                SELECT pool.member, round(ST_Area(ST_Transform(pool.g, 3765))::numeric) AS m2, string_agg(p.key, ' ' ORDER BY p.key) AS keys
                FROM pool JOIN piece p ON p.member = pool.member AND ST_Area(ST_Intersection(p.g, pool.g)) > 0 GROUP BY pool.member, pool.g`, [brokenPools.map(r => r.member)])).rows;
            throw new Error(`layouts no longer one connected pool: ${parts.map(p => `${p.member} ${p.m2} m² [${p.keys}]`).join('; ')}`);
        }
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
                pool: withoutHairlines(JSON.parse(u.g)),
                plots: Object.fromEntries(own.map(p => [p.key, {
                    geometry: JSON.parse(p.g), m2: Number(p.m2.toFixed(1)),
                    ...(p.kind === 'street' ? { strip: true, name: p.name } : {})
                }]))
            };
        }
        for (const road of state.roads) {
            const d = road.definition;
            members[road.key] = { polygon: footprints[road.key], ...(road.changed ? {
                segments: d.segments, segmentIds: d.segmentIds, segmentProfiles: d.segmentProfiles,
                ...(road.stretchLengthsM ? { stretchLengthsM: road.stretchLengthsM } : {}),
                ...(road.relaid ? { relaid: road.relaid } : {}),
                ...(road.centred ? { centred: road.centred } : {}) } : {}) };
        }
        for (const park of state.parks) members[park.key] = { geometry: JSON.parse(pieces.find(p => p.key === park.key).g) };

        const { rows: [areas] } = await q(`SELECT ST_Area(ST_Transform(ST_Difference((SELECT g FROM extent), (SELECT ST_Union(g) FROM piece WHERE kind <> 'street')), 3765)) AS band,
            (SELECT ST_Area(ST_Transform(ST_Union(land), 3765)) FROM street) AS lanes`);
        const result = {
            comment: 'Generated by fit-streets.mjs --compute: the UPU Borovje members of version 3 (plots as drawn, streets as their lanes, the strips between them plots of their own), by design key, geometry in EPSG:4326. borovje-designs.mjs replays them onto version 2.',
            repair: REPAIR,
            rule: RULE,
            streetLandM2: { lanes: Math.round(areas.lanes), streetPlots: Math.round(strips.reduce((s, p) => s + p.m2, 0)), leftWithParcel: Math.round(kept.reduce((s, k) => s + k.m2, 0)) },
            plots: pieces.filter(p => p.kind !== 'street').map(p => ({ plot: p.key, fromM2: Math.round(p.before_m2), toM2: Math.round(p.m2) })),
            streetPlots: pieces.filter(p => p.kind === 'street').map(p => ({ plot: p.key, layout: p.member, m2: Number(p.m2.toFixed(1)) })),
            gapsJoined: joined.map(g => ({ to: g.to, m2: Number(g.m2.toFixed(1)), at: g.at, laneM: Number(Number(g.lane_m).toFixed(1)), perimeterM: Number(Number(g.perimeter_m).toFixed(1)) })),
            leftWithItsParcel: kept.map(k => ({ m2: Number(k.m2.toFixed(1)), sharedWithPlotM: Number(Number(k.plot_m).toFixed(2)), at: k.at, ...(k.sliver ? { sliver: true } : {}) })),
            members
        };
        await writeFile(FIT_FILE, `${JSON.stringify(result, null, 1)}\n`);
        log(`lanes ${result.streetLandM2.lanes} m²; ${strips.length} strip plots ${result.streetLandM2.streetPlots} m²; ${gaps.length} gaps, ${joined.length} parts joined (${Math.round(joined.reduce((s, g) => s + g.m2, 0))} m²), ${kept.filter(k => k.sliver).length} slivers left with their parcel (${Math.round(kept.filter(k => k.sliver).reduce((s, k) => s + k.m2, 0))} m²)`);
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
