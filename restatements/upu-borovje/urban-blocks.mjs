#!/usr/bin/env node
// "Borovje – urbani blokovi": the alternative to UPU Borovje – zona jug on the same ground (README.md,
// "Borovje – urbani blokovi"). The ground is everything the official plan's streets and layouts take, plus
// the nine parcels of the existing housing row on Bionde (1791/17…/25), which the plan leaves out. On it:
// the plan's collector as the plan draws it, a grid of 12 m streets parallel and square to Bionde, closed
// perimeter blocks cut into one lot per building, and parks of the plan's total area.
//
// Everything is laid out in one metric frame: u runs along Bionde from the site's south-west tip, v square
// to it into the site (FRAME, in EPSG:3765). Blocks and parks are drawn there as straight-edged outlines and
// cut only by the lanes of the streets, whose footprint the app itself gives (capture-footprints.mjs).
//
//   node urban-blocks.mjs --capture --app <app url> [--api <api>]   # the street network's footprint → data/urban-blocks-footprint.json
//   node urban-blocks.mjs --compute                                 # blocks, lots, buildings, parks → data/urban-blocks.json (local PostGIS)
//   node urban-blocks.mjs --compute --draw <file.geojson>           # also the pieces in EPSG:3765, for a picture
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { captureFootprints } from './capture-footprints.mjs';
import { borovjeState } from './borovje-designs.mjs';

const require = createRequire(new URL('../../backend/package.json', import.meta.url));
const proj4 = require('proj4');
const log = message => console.log(`[${new Date().toISOString()}] ${message}`);
const FOOTPRINT_FILE = new URL('./data/urban-blocks-footprint.json', import.meta.url);
const RESULT_FILE = new URL('./data/urban-blocks.json', import.meta.url);
const PARCELS_FILE = new URL('./data/parcels.geojson', import.meta.url);
export const ROAD_KEY = 'blokovi-ulice';

// ---- the frame ------------------------------------------------------------------------------------------

// HTRS96/TM, as PostGIS holds EPSG:3765 (the app's metric projection for Zagreb).
proj4.defs('EPSG:3765', '+proj=tmerc +lat_0=0 +lon_0=16.5 +k=0.9999 +x_0=500000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs');
// u along Ulica Bože i Nikole Bionde (53° north of east), v into the site, metres from the site's south-west tip.
const FRAME = Object.freeze({ origin: [461837, 5071890], angleDeg: 53 });
const ANGLE = FRAME.angleDeg * Math.PI / 180;
const U = [Math.cos(ANGLE), Math.sin(ANGLE)];
const V = [Math.sin(ANGLE), -Math.cos(ANGLE)];
const xy = ([u, v]) => [FRAME.origin[0] + u * U[0] + v * V[0], FRAME.origin[1] + u * U[1] + v * V[1]];
const uv = ([x, y]) => [(x - FRAME.origin[0]) * U[0] + (y - FRAME.origin[1]) * U[1], (x - FRAME.origin[0]) * V[0] + (y - FRAME.origin[1]) * V[1]];
const toLngLat = point => proj4('EPSG:3765', 'EPSG:4326', xy(point));
const fromLngLat = ({ lng, lat }) => uv(proj4('EPSG:4326', 'EPSG:3765', [lng, lat]));
const latLng = point => { const [lng, lat] = toLngLat(point); return { lat, lng }; };

// ---- the design, in the frame ---------------------------------------------------------------------------

// The existing housing row on Bionde and the parcel beside it: private land the official plan leaves out
// (its kazeta M1-12 keeps them as they are). Here they are lots of the block around them.
const HOUSE_ROW = Object.freeze(['1791/17', '1791/18', '1791/19', '1791/20', '1791/21', '1791/22', '1791/23', '1791/24']);
const HOUSE_ROW_NEIGHBOUR = '1791/25';
// The edge along Bionde (the house lots' own front line) and along Ulica I. gardijske brigade Tigrovi, where the plan's boundary
// is a trace with bulbs and nooks: a line of straight stretches just inside it, bending as the street curves.
const BIONDE_V = 0;
const TIGROVI = Object.freeze([[340, 0], [347.8, 76], [352, 102.5], [362.5, 139], [376.8, 168.5], [384.6, 186.6], [409.2, 225.3], [429.5, 253.5]]);
const tigroviAt = v => {
    const i = Math.max(1, TIGROVI.findIndex(p => p[1] >= v) === -1 ? TIGROVI.length - 1 : TIGROVI.findIndex(p => p[1] >= v));
    const [a, b] = [TIGROVI[i - 1], TIGROVI[i]];
    return a[0] + (b[0] - a[0]) * (v - a[1]) / (b[1] - a[1]);
};
const STREET_WIDTH = 12;
// A park or square keeps no part narrower than this (fit-streets.mjs RULE.SLIVER_M, the same measure).
const SLIVER_M = 3;
const HALF = STREET_WIDTH / 2;
const STREET_PROFILE = Object.freeze({ strips: [
    { type: 'sidewalk', width: 3 },
    { type: 'driving', width: 3, direction: 'forward' },
    { type: 'driving', width: 3, direction: 'backward' },
    { type: 'sidewalk', width: 3 }
] });
// The grid: cross streets at u (square to Bionde), long streets at v (parallel to it). The second cross
// street continues the official plan's own stub from Bionde (and Zdeslava Turića across it).
const GRID = Object.freeze({ crossWest: null, crossMid: 164, crossEast: 280, longNorth: 76, longSouth: 160 });
const COLLECTOR = /^upu-sabirna-ulica/;

// Where a line of the frame (u = c or v = c) crosses the collector's centre line.
function collectorCrossing(stretches, axis, value) {
    const k = axis === 'u' ? 0 : 1;
    for (const stretch of stretches) {
        for (let i = 1; i < stretch.points.length; i += 1) {
            const [a, b] = [stretch.points[i - 1], stretch.points[i]];
            if ((a[k] - value) * (b[k] - value) > 0 || a[k] === b[k]) continue;
            const t = (value - a[k]) / (b[k] - a[k]);
            return { stretch, after: i - 1, point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] };
        }
    }
    throw new Error(`the collector does not cross ${axis} = ${value}`);
}

/**
 * The street network: the official plan's collector (its three stretches, with a vertex where a street of
 * the grid meets it) and the grid's five streets. Its `polygon` is added by --compute.
 */
export async function urbanBlocksRoad() {
    const state = await borovjeState();
    const official = state.roads.find(road => road.definition.segmentIds.some(id => COLLECTOR.test(id))).definition;
    const stretches = official.segmentIds.map((id, index) => ({ id, points: official.segments[index].map(fromLngLat), source: official.segments[index] }))
        .filter(stretch => COLLECTOR.test(stretch.id));
    // The west cross street and the north long street meet the collector at one point: the west cross
    // street stands where the north long street reaches the collector's centre line.
    const junction = collectorCrossing(stretches, 'v', GRID.longNorth);
    const crossWest = junction.point[0];
    const mid = collectorCrossing(stretches, 'u', GRID.crossMid);
    const east = collectorCrossing(stretches, 'u', GRID.crossEast);
    const streets = [
        { id: 'blokovi-poprecna-1', points: [[crossWest, BIONDE_V], junction.point] },
        { id: 'blokovi-poprecna-2', points: [[GRID.crossMid, BIONDE_V], [GRID.crossMid, GRID.longNorth], mid.point] },
        { id: 'blokovi-poprecna-3', points: [[GRID.crossEast, GRID.longNorth], [GRID.crossEast, GRID.longSouth], east.point] },
        { id: 'blokovi-uzduzna-1', points: [junction.point, [GRID.crossMid, GRID.longNorth], [GRID.crossEast, GRID.longNorth], [tigroviAt(GRID.longNorth), GRID.longNorth]] },
        { id: 'blokovi-uzduzna-2', points: [[GRID.crossEast, GRID.longSouth], [tigroviAt(GRID.longSouth), GRID.longSouth]] }
    ];
    // The collector keeps its trace; each meeting point becomes a vertex on its line.
    const added = new Map(stretches.map(stretch => [stretch.id, []]));
    for (const crossing of [junction, mid, east]) added.get(crossing.stretch.id).push(crossing);
    const collector = stretches.map(stretch => {
        const points = stretch.source.map(point => ({ lat: point.lat, lng: point.lng }));
        for (const crossing of added.get(stretch.id).sort((a, b) => b.after - a.after)) points.splice(crossing.after + 1, 0, latLng(crossing.point));
        return { id: stretch.id, points, profile: official.segmentProfiles[stretch.id] };
    });
    const all = [...collector, ...streets.map(street => ({ id: street.id, points: street.points.map(latLng), profile: STREET_PROFILE }))];
    return {
        crossWest,
        streets: streets.map(street => ({ id: street.id, points: street.points })),
        definition: {
            kind: 'road',
            width: official.width,
            points: structuredClone(all.map(item => item.points)),
            segments: structuredClone(all.map(item => item.points)),
            segmentIds: all.map(item => item.id),
            segmentProfiles: Object.fromEntries(all.map(item => [item.id, structuredClone(item.profile)])),
            tunnels: [],
            demolishedBuildings: []
        }
    };
}

// ---- blocks, lots, buildings, parks ----------------------------------------------------------------------

// A block is a ring of buildings RING_DEPTH_M deep along its whole edge, around a closed courtyard, cut into
// one lot per building. A lot is the ground nearer to its own stretch of the block's edge (its frontage)
// than to any other, so it runs from the street to the middle of the block and the lots share the courtyard
// out between them. A corner lot fronts CORNER_FRONT_M of both streets; the rest of a side is cut into
// frontages of about LOT_FRONT_M, and a remainder under MIN_FRONT_M joins the lots beside it. A corner is
// where the edge turns by more than CORNER_TURN_DEG within CORNER_SPAN_M of its length (cornersOf).
const RULE = Object.freeze({
    RING_DEPTH_M: 13, CORNER_FRONT_M: 20, LOT_FRONT_M: 22, MIN_FRONT_M: 12,
    CORNER_TURN_DEG: 30, CORNER_SPAN_M: 10, CORNER_CHORD_M: 2, CORNER_CLUSTER_M: 25,
    // The blocks are laid out in whole metres, so a length often falls exactly on a cut-off (a side of 121 m is
    // 5.5 lots of 22 m). A length within TIE_M of one counts as reaching it, so millimetres never decide.
    TIE_M: 0.05, SAMPLE_M: 0.25, SAMPLE_END_M: 0.1,
    // Storeys by the street a lot fronts (a corner lot takes the taller): P+5 on Tigrovi and the collector,
    // P+4 on Bionde and inside, P+3 on the existing lots. With the ring's depth this gives the floor area
    // the official plan builds in its eleven slabs (82,103 m²).
    FLOORS: { tigrovi: 6, collector: 6, inner: 5, bionde: 5, existing: 4 },
    FLOOR_HEIGHT_M: 3.5,
    // Inside the streets by this much, so a block's street edges are the lanes' own edge.
    INTO_STREET_M: 0.5,
    // At the east corner the ground between Tigrovi and the collector narrows towards the plan's edge,
    // where the collector leaves the plan; the east block ends on a straight line short of it, and the
    // corner beyond is a square beside the collector.
    EAST_END: [[417.3, 236.6], [394, 280]]
});

const wktRing = points => `POLYGON((${[...points, points[0]].map(p => xy(p).map(n => n.toFixed(4)).join(' ')).join(',')}))`;
const wktLine = points => `LINESTRING(${points.map(p => xy(p).map(n => n.toFixed(4)).join(' ')).join(',')})`;

// The outlines, before the streets cut them. Street edges reach INTO_STREET_M into the street.
function outlines(crossWest, houseLine) {
    const d = HALF - RULE.INTO_STREET_M;
    const g = GRID;
    const t = tigroviAt;
    const far = 320;
    const [e1, e2] = RULE.EAST_END;
    const eastFar = [e2[0] + (e2[0] - e1[0]) * (far - e2[1]) / (e2[1] - e1[1]), far];
    const between = (lo, hi) => TIGROVI.filter(p => p[1] > lo && p[1] < hi);
    return {
        blocks: [
            { key: 'blok-1', name: 'Blok 1 (zapad)', seed: [118, 35],
                ring: [[crossWest + d, BIONDE_V], [g.crossMid - d, BIONDE_V], [g.crossMid - d, g.longNorth - d], [crossWest + d, g.longNorth - d]] },
            // Along the existing lots the edge is their own front line: the notch is filled by the lots.
            { key: 'blok-2', name: 'Blok 2 (sjeverozapad, s postojećim nizom kuća)', seed: [190, 50], fixed: true,
                ring: [[g.crossMid + d, houseLine(g.crossMid + d)], [houseLine.from + 0.5, houseLine(houseLine.from + 0.5)], [houseLine.from + 0.5, 5], [houseLine.to - 0.5, 5],
                    [houseLine.to - 0.5, houseLine(houseLine.to - 0.5)], [331, houseLine(331)], [t(10), 10], [t(g.longNorth - d), g.longNorth - d], [g.crossMid + d, g.longNorth - d]] },
            { key: 'blok-3', name: 'Blok 3 (sjever)', seed: [320, 120],
                ring: [[g.crossEast + d, g.longNorth + d], [t(g.longNorth + d), g.longNorth + d], ...between(g.longNorth + d, g.longSouth - d), [t(g.longSouth - d), g.longSouth - d], [g.crossEast + d, g.longSouth - d]] },
            { key: 'blok-4', name: 'Blok 4 (istok)', seed: [330, 210],
                ring: [[g.crossEast + d, g.longSouth + d], [t(g.longSouth + d), g.longSouth + d], ...between(g.longSouth + d, e1[1]), e1, eastFar, [g.crossEast + d, far]] }
        ],
        parks: [
            { key: 'park-1', name: 'Park na zapadnom uglu', seed: [40, 15], ring: [[-60, -20], [crossWest - d, -20], [crossWest - d, far], [-60, far]] },
            { key: 'park-2', name: 'Park uz sabirnu ulicu', seed: [150, 110], ring: [[40, g.longNorth + d], [g.crossMid - d, g.longNorth + d], [g.crossMid - d, far], [40, far]] },
            { key: 'park-3', name: 'Središnji park', seed: [220, 130], ring: [[g.crossMid + d, g.longNorth + d], [g.crossEast - d, g.longNorth + d], [g.crossEast - d, far], [g.crossMid + d, far]] }
        ],
        // Past a street's end its band still parts the blocks beside it, so no block keeps a tooth there.
        mouths: [
            ...[crossWest, g.crossMid].map(u => [[u - HALF, -10], [u + HALF, -10], [u + HALF, BIONDE_V], [u - HALF, BIONDE_V]]),
            ...[g.longNorth, g.longSouth].map(v => [[t(v), v - HALF], [t(v) + 15, v - HALF], [t(v) + 15, v + HALF], [t(v), v + HALF]])
        ],
        squares: [
            { key: 'trg-1', name: 'Trg na istočnom uglu', seed: [418, 252], ring: [e1, [e1[0] + 60, e1[1] - 40], [eastFar[0] + 80, far], eastFar] }
        ]
    };
}

// The corners of a block's edge: arc lengths along `ring` (metres, counter-clockwise, not closed). The edge's
// turn at a point is the angle between its direction CORNER_CHORD_M before the window of CORNER_SPAN_M around
// the point and CORNER_CHORD_M after it, each read as a chord, so millimetre pieces of edge add no noise. A
// corner is a stretch where that turn exceeds CORNER_TURN_DEG, placed at the stretch's middle: a rounded
// street corner is one corner however many steps the app draws it in, a gentle bend is none, and the answer
// does not depend on where the ring starts or on millimetres of movement.
export function cornersOf(ring) {
    const n = ring.length;
    const cum = [0];
    ring.forEach((p, i) => { const q = ring[(i + 1) % n]; cum.push(cum[i] + Math.hypot(q[0] - p[0], q[1] - p[1])); });
    const length = cum[n];
    const pointAt = s => {
        const t = ((s % length) + length) % length;
        let lo = 0, hi = n - 1;
        while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (cum[mid] <= t) lo = mid; else hi = mid - 1; }
        const [a, b] = [ring[lo], ring[(lo + 1) % n]];
        const f = cum[lo + 1] > cum[lo] ? (t - cum[lo]) / (cum[lo + 1] - cum[lo]) : 0;
        return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    };
    const heading = (from, to) => { const [a, b] = [pointAt(from), pointAt(to)]; return Math.atan2(b[1] - a[1], b[0] - a[0]); };
    const half = RULE.CORNER_SPAN_M / 2;
    const chord = RULE.CORNER_CHORD_M;
    const turnAt = s => {
        const turn = (heading(s + half, s + half + chord) - heading(s - half - chord, s - half)) * 180 / Math.PI;
        return ((turn % 360) + 540) % 360 - 180;
    };
    const inCorner = s => Math.abs(turnAt(s)) > RULE.CORNER_TURN_DEG;
    // Walk the edge in steps, then find each stretch's ends by halving the step.
    const steps = Math.ceil(length / 0.25);
    const at = Array.from({ length: steps }, (_, k) => inCorner(length * k / steps));
    const first = at.indexOf(false);
    if (first < 0) return [];
    const edge = (outside, inside) => {
        let [a, b] = [outside, inside];
        while (Math.abs(b - a) > 1e-4) { const mid = (a + b) / 2; if (inCorner(mid)) b = mid; else a = mid; }
        return b;
    };
    const corners = [];
    let from = null;
    for (let j = 1; j <= steps; j += 1) {
        const k = (first + j) % steps;
        const [s, previous] = [length * (first + j) / steps, length * (first + j - 1) / steps];
        if (at[k] && from === null) from = edge(previous, s);
        else if (!at[k] && from !== null) {
            const to = edge(s, previous);
            corners.push((((from + to) / 2) % length + length) % length);
            from = null;
        }
    }
    return corners;
}

// The frontages of a block's edge. `ring` is the outline (closed, metres), `blocked` the stretch of it that
// existing lots front (arc lengths, or null). Returns [{ from, to, corner }] in arc length from the ring's start,
// which is rotated to the end of the blocked stretch, or to the middle of the longest side.
export function frontagesOf(ring, corners, length, blocked) {
    const R = RULE;
    const mod = s => ((s % length) + length) % length;
    // Corners closer than CORNER_CLUSTER_M are one corner (a chamfer, a fillet).
    const sorted = [...corners].sort((a, b) => a - b);
    let start;
    if (blocked) start = blocked.to;
    else {
        let best = -1;
        sorted.forEach((s, i) => {
            const next = i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + length;
            if (next - s > best) { best = next - s; start = mod(s + (next - s) / 2); }
        });
    }
    const chain = blocked ? mod(blocked.from - start) || length : length;
    const at = sorted.map(s => mod(s - start)).filter(s => s <= chain).sort((a, b) => a - b);
    const clusters = [];
    for (const s of at) {
        const last = clusters[clusters.length - 1];
        if (last && s - last.to < R.CORNER_CLUSTER_M - R.TIE_M) last.to = s;
        else clusters.push({ from: s, to: s });
    }
    const lots = clusters.map(c => ({ from: Math.max(0, c.from - R.CORNER_FRONT_M), to: Math.min(chain, c.to + R.CORNER_FRONT_M), corner: true }));
    // Two corners nearer than their fronts: they meet halfway.
    for (let i = 1; i < lots.length; i += 1) {
        if (lots[i].from < lots[i - 1].to) { const mid = (clusters[i - 1].to + clusters[i].from) / 2; lots[i - 1].to = mid; lots[i].from = mid; }
    }
    const out = [];
    const fill = (from, to, before, after) => {
        const gap = to - from;
        if (gap <= 1e-6) return;
        if (gap < R.MIN_FRONT_M - R.TIE_M) {
            // Too short for a lot: the lots beside it share it (an end of the chain gives it all to its one neighbour).
            if (before && after) { before.to = from + gap / 2; after.from = from + gap / 2; } else if (before) before.to = to; else if (after) after.from = from;
            return;
        }
        const n = Math.max(1, Math.floor((gap + R.TIE_M) / R.LOT_FRONT_M + 0.5));
        for (let i = 0; i < n; i += 1) out.push({ from: from + gap * i / n, to: from + gap * (i + 1) / n, corner: false });
    };
    if (!lots.length) fill(0, chain, null, null);
    else {
        fill(0, lots[0].from, null, lots[0]);
        for (let i = 1; i < lots.length; i += 1) fill(lots[i - 1].to, lots[i].from, lots[i - 1], lots[i]);
        fill(lots[lots.length - 1].to, chain, lots[lots.length - 1], null);
    }
    return { start, chain, frontages: [...lots, ...out].sort((a, b) => a.from - b.from) };
}

async function compute() {
    require('dotenv').config({ path: new URL('../../backend/.env', import.meta.url).pathname, quiet: true });
    const { Pool } = require('pg');
    if (!process.env.DATABASE_URL) throw new Error('--compute needs DATABASE_URL (backend/.env): the cuts are made in the local PostGIS');
    const state = await borovjeState();
    const road = await urbanBlocksRoad();
    const captured = JSON.parse(await readFile(FOOTPRINT_FILE, 'utf8'));
    if (JSON.stringify(captured.definition) !== JSON.stringify(road.definition)) {
        throw new Error('data/urban-blocks-footprint.json was captured for other streets: run --capture again');
    }
    const parcels = JSON.parse(await readFile(PARCELS_FILE, 'utf8')).features;
    const parcelOf = number => {
        const found = parcels.filter(item => item.properties.parcelId === `HR-335550-${number}`);
        if (found.length !== 1) throw new Error(`parcel ${number}: ${found.length} in data/parcels.geojson`);
        return found[0];
    };
    const existing = [...HOUSE_ROW, HOUSE_ROW_NEIGHBOUR].map(number => ({ number, geometry: parcelOf(number).geometry }));
    // The existing lots' front line on Bionde, through the two outer front corners of the row.
    const fronts = existing.flatMap(lot => lot.geometry.coordinates[0].map(([lng, lat]) => fromLngLat({ lng, lat }))).filter(p => p[1] < 1);
    const first = fronts.reduce((a, b) => (b[0] < a[0] ? b : a));
    const last = fronts.reduce((a, b) => (b[0] > a[0] ? b : a));
    const houseLine = Object.assign(u => first[1] + (last[1] - first[1]) * (u - first[0]) / (last[0] - first[0]), { from: first[0], to: last[0] });
    const plan = outlines(road.crossWest, houseLine);

    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const db = await pool.connect();
    const q = (sql, args) => db.query(sql, args);
    try {
        await q('CREATE TEMP TABLE geo (k text PRIMARY KEY, kind text, g geometry)');
        const official = [...state.roads.map(item => item.definition.polygon), ...state.layouts.map(layout => layout.pool)].map(g => JSON.stringify(g));
        await q(`INSERT INTO geo SELECT 'existing', 'given', ST_Union(ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(j), 4326), 3765)) FROM unnest($1::text[]) j`, [existing.map(lot => JSON.stringify(lot.geometry))]);
        for (const lot of existing) await q(`INSERT INTO geo SELECT $1, 'existing', ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON($2), 4326), 3765)`, [`p:${lot.number}`, JSON.stringify(lot.geometry)]);
        // The ground: what the official plan takes (its outline, without the hairline slits between its
        // members) and the existing lots. A rounded street corner the app gives as a part of its own may
        // touch the rest only by a hair: every part's outline counts, and the closing joins them.
        await q(`INSERT INTO geo SELECT 'site', 'given', ST_Buffer(ST_Buffer(ST_Union((SELECT ST_Union(ST_MakePolygon(ST_ExteriorRing(d.geom))) FROM ST_Dump(o.g) d), (SELECT g FROM geo WHERE k = 'existing')), 1.5, 'join=mitre'), -1.5, 'join=mitre')
            FROM (SELECT ST_Transform(ST_UnaryUnion(ST_Collect(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(j), 4326)))), 3765) AS g FROM unnest($1::text[]) j) o`, [official]);
        // The app gives a rounded street corner as a part of its own, edge to edge with the rest: one shape here.
        const { rows: [lanes] } = await q(`INSERT INTO geo SELECT 'lanes', 'given', ST_Buffer(ST_Buffer(ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON($1), 4326), 3765), 0.02, 'join=mitre'), -0.02, 'join=mitre')
            RETURNING ST_NumGeometries(g) AS parts`, [JSON.stringify(captured.footprint)]);
        if (lanes.parts !== 1) throw new Error(`the streets' footprint is ${lanes.parts} separate parts, expected one connected network`);

        await q(`INSERT INTO geo SELECT 'cut', 'given', ST_Union((SELECT g FROM geo WHERE k = 'lanes'), (SELECT ST_Union(ST_GeomFromText(w, 3765)) FROM unnest($1::text[]) w))`, [plan.mouths.map(wktRing)]);
        // Each outline, cut by the lanes and the street mouths; a park or square also stops at the plan's own edge.
        const piece = async (item, kind) => {
            const clip = kind === 'block' ? 'o.g' : `ST_Intersection(o.g, (SELECT g FROM geo WHERE k = 'site'))`;
            // Opened by 5 cm: a hairline left where two cuts meet is not part of the piece. A block with
            // existing lots then takes them in whole, in their registered lines. A park or square follows
            // the plan's edge, which has notches: it keeps nothing narrower than SLIVER_M beside one.
            const r = kind === 'block' ? 0.05 : SLIVER_M / 2;
            const opened = `ST_Buffer(ST_Buffer(ST_Difference(${clip}, (SELECT g FROM geo WHERE k = 'cut')), -${r}, 'join=mitre mitre_limit=10'), ${r}, 'join=mitre mitre_limit=10')`;
            const whole = item.fixed ? `ST_Union(ST_Snap(${opened}, (SELECT g FROM geo WHERE k = 'existing'), 0.05), (SELECT g FROM geo WHERE k = 'existing'))` : opened;
            const { rows } = await q(`WITH o AS (SELECT ST_GeomFromText($2, 3765) AS g),
                parts AS (SELECT ST_RemoveRepeatedPoints((ST_Dump(${whole})).geom, 0.005) AS g FROM o)
                INSERT INTO geo SELECT $1, $3, g FROM parts WHERE ST_Contains(g, ST_GeomFromText($4, 3765)) RETURNING ST_Area(g) AS m2, ST_NPoints(g) AS n`,
                [item.key, wktRing(item.ring), kind, `POINT(${xy(item.seed).join(' ')})`]);
            if (rows.length !== 1) throw new Error(`${item.key}: ${rows.length} pieces hold its seed point`);
            return rows[0];
        };
        for (const item of plan.blocks) Object.assign(item, await piece(item, 'block'));
        for (const item of plan.parks) Object.assign(item, await piece(item, 'park'));
        for (const item of plan.squares) Object.assign(item, await piece(item, 'square'));

        const { rows: [check] } = await q(`SELECT
            (SELECT sum(ST_Area(ST_Intersection(a.g, b.g))) FROM geo a JOIN geo b ON a.k < b.k WHERE a.kind IN ('block','park','square') AND b.kind IN ('block','park','square')) AS overlap,
            (SELECT sum(ST_Area(ST_Difference(g, (SELECT g FROM geo WHERE k = 'site')))) FROM geo WHERE kind IN ('block','park','square')) AS outside,
            (SELECT ST_Area(ST_Difference(ST_Difference((SELECT g FROM geo WHERE k = 'site'), (SELECT g FROM geo WHERE k = 'lanes')), (SELECT ST_Union(g) FROM geo WHERE kind IN ('block','park','square')))) ) AS untouched,
            (SELECT ST_Area(ST_Intersection(g, (SELECT g FROM geo WHERE k = 'site'))) FROM geo WHERE k = 'lanes') AS lanes,
            (SELECT ST_Area(g) FROM geo WHERE k = 'site') AS site`);
        if (check.overlap > 0.01) throw new Error(`pieces overlap by ${check.overlap} m²`);
        log(`ground ${Math.round(check.site)} m²: lanes ${Math.round(check.lanes)}, blocks ${Math.round(plan.blocks.reduce((s, b) => s + b.m2, 0))}, parks ${Math.round(plan.parks.reduce((s, b) => s + b.m2, 0))}, squares ${Math.round(plan.squares.reduce((s, b) => s + b.m2, 0))}, not taken ${Math.round(check.untouched)}; outside the plan's edge ${Number(check.outside).toFixed(1)} m²`);
        for (const item of [...plan.blocks, ...plan.parks, ...plan.squares]) log(`  ${item.key} ${Math.round(item.m2)} m², ${item.n} points`);

        // ---- lots -----------------------------------------------------------------------------------
        await q('CREATE TEMP TABLE sample (block text, lot int, g geometry)');
        await q('CREATE TEMP TABLE lot (block text, lot int, parcel text, corner boolean, front text, g geometry, building geometry)');
        const collectorLine = wktLine(road.definition.segmentIds.flatMap((id, i) => (COLLECTOR.test(id) ? road.definition.segments[i].map(fromLngLat) : [])));
        for (const block of plan.blocks) {
            const { rows: [shape] } = await q(`SELECT ST_AsGeoJSON(ST_ExteriorRing(ST_ForcePolygonCCW(g)), 4) AS ring, ST_NumInteriorRings(g) AS holes
                FROM geo WHERE k = $1`, [block.key]);
            if (shape.holes) {
                const { rows } = await q(`SELECT ST_Area(ST_MakePolygon(ST_InteriorRingN(g, n))) AS m2, ST_AsText(ST_Centroid(ST_InteriorRingN(g, n)), 1) AS at FROM geo, generate_series(1, ST_NumInteriorRings(g)) n WHERE k = $1`, [block.key]);
                throw new Error(`${block.key} has holes: ${rows.map(r => `${Number(r.m2).toFixed(3)} m² at ${r.at}`).join('; ')}`);
            }
            const ring = JSON.parse(shape.ring).coordinates.slice(0, -1);
            // Arc lengths along the ring.
            const cum = [0];
            ring.forEach((p, i) => { const n = ring[(i + 1) % ring.length]; cum.push(cum[i] + Math.hypot(n[0] - p[0], n[1] - p[1])); });
            const length = cum[ring.length];
            const pointAt = s => {
                const t = ((s % length) + length) % length;
                let i = cum.findIndex(c => c > t) - 1;
                if (i < 0) i = ring.length - 1;
                const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
                const f = (t - cum[i]) / (cum[i + 1] - cum[i]);
                return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
            };
            const locate = p => {
                let best = { d: Infinity, s: 0 };
                ring.forEach((a, i) => {
                    const b = ring[(i + 1) % ring.length];
                    const len2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
                    const f = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / len2)) : 0;
                    const d = Math.hypot(p[0] - a[0] - (b[0] - a[0]) * f, p[1] - a[1] - (b[1] - a[1]) * f);
                    if (d < best.d) best = { d, s: cum[i] + Math.sqrt(len2) * f };
                });
                return best.s;
            };
            const corners = cornersOf(ring);
            let blocked = null;
            if (block.fixed) {
                const { rows: [b] } = await q(`SELECT ST_AsGeoJSON(ST_LineMerge(ST_Intersection(ST_ExteriorRing(ST_ForcePolygonCCW(b.g)), ST_Buffer(e.g, 0.02))), 4) AS line
                    FROM geo b, geo e WHERE b.k = $1 AND e.k = 'existing'`, [block.key]);
                const line = JSON.parse(b.line);
                if (line.type !== 'LineString') throw new Error(`${block.key}: the existing lots front its edge in ${line.type}, expected one stretch`);
                // The ring runs counter-clockwise; the stretch runs with it or against it.
                const [a, z] = [locate(line.coordinates[0]), locate(line.coordinates[line.coordinates.length - 1])];
                const lineLength = line.coordinates.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - line.coordinates[i][0], p[1] - line.coordinates[i][1]), 0);
                const forward = Math.abs((((z - a) % length) + length) % length - lineLength) < 1;
                blocked = forward ? { from: a, to: z } : { from: z, to: a };
            }
            const { start, frontages } = frontagesOf(ring, corners, length, blocked);
            block.lots = frontages.map((f, i) => ({ index: i + 1, corner: f.corner, frontM: f.to - f.from }));
            const points = [];
            frontages.forEach((f, i) => {
                const span = f.to - f.from - 2 * RULE.SAMPLE_END_M;
                const n = Math.max(1, Math.ceil(span / RULE.SAMPLE_M));
                for (let k = 0; k <= n; k += 1) points.push([i + 1, pointAt(start + f.from + RULE.SAMPLE_END_M + span * k / n)]);
            });
            await q(`INSERT INTO sample SELECT $1, lot, ST_SetSRID(ST_MakePoint(x, y), 3765) FROM unnest($2::int[], $3::float8[], $4::float8[]) AS t(lot, x, y)`,
                [block.key, points.map(p => p[0]), points.map(p => p[1][0]), points.map(p => p[1][1])]);
            // Each lot: the ground of the block (without the existing lots) nearest its frontage.
            const domain = block.fixed ? `ST_Difference(b.g, (SELECT g FROM geo WHERE k = 'existing'))` : 'b.g';
            await q(`WITH b AS (SELECT g FROM geo WHERE k = $1),
                cells AS (SELECT ST_SetSRID((ST_Dump(ST_VoronoiPolygons((SELECT ST_Collect(g) FROM sample WHERE block = $1), 0, (SELECT ST_Expand(g, 100) FROM b)))).geom, 3765) AS g),
                own AS (SELECT s.lot, ST_Union(c.g) AS g FROM cells c JOIN sample s ON s.block = $1 AND ST_Contains(c.g, s.g) GROUP BY s.lot)
                INSERT INTO lot SELECT $1, own.lot, NULL, NULL, NULL, ST_Intersection(own.g, ${domain}), NULL FROM own, b`, [block.key]);
            // A lot is one piece of ground. Where a bisector runs within centimetres of an existing lot's rear
            // line it leaves a splinter on the far side; the lot it lies against takes it.
            const { rows: strays } = await q(`WITH parts AS (SELECT lot, (ST_Dump(g)).geom AS g FROM lot WHERE block = $1),
                ranked AS (SELECT lot, g, row_number() OVER (PARTITION BY lot ORDER BY ST_Area(g) DESC) AS n FROM parts)
                SELECT lot, ST_Area(g) AS m2, 2 * ST_Area(g) / ST_Perimeter(g) AS thick, ST_AsEWKT(g) AS g FROM ranked WHERE n > 1`, [block.key]);
            await q(`UPDATE lot SET g = (SELECT d.geom FROM ST_Dump(lot.g) d ORDER BY ST_Area(d.geom) DESC LIMIT 1) WHERE block = $1`, [block.key]);
            for (const stray of strays) {
                if (stray.m2 > 1) throw new Error(`${block.key}: lot ${stray.lot} is in two pieces, the smaller ${Number(stray.m2).toFixed(1)} m²`);
                // Thinner than a centimetre: a hairline along the existing lots' line, not ground.
                if (stray.thick < 0.01) continue;
                const { rowCount } = await q(`UPDATE lot SET g = ST_Union(lot.g, ST_GeomFromEWKT($2)) WHERE block = $1 AND lot = (
                    SELECT lot FROM lot WHERE block = $1 AND lot <> $3 ORDER BY ST_Length(ST_Intersection(ST_Boundary(g), ST_Buffer(ST_GeomFromEWKT($2), 0.01))) DESC LIMIT 1)`, [block.key, stray.g, stray.lot]);
                if (rowCount !== 1) throw new Error(`${block.key}: a splinter of lot ${stray.lot} has no lot beside it`);
            }
            // The lines between lots are bisectors: straight, but read off the samples with a vertex every
            // SAMPLE_M. Their outer edge (the block's, the existing lots') stays as it is.
            await q(`UPDATE lot SET g = s.g FROM (SELECT lot, ST_SetSRID(ST_CoverageSimplify(g, 0.1, false) OVER (), 3765) AS g FROM lot WHERE block = $1) s WHERE lot.block = $1 AND lot.lot = s.lot`, [block.key]);
            if (block.fixed) {
                let n = frontages.length;
                for (const lotIn of existing) {
                    n += 1;
                    block.lots.push({ index: n, corner: false, parcel: lotIn.number });
                    await q(`INSERT INTO lot SELECT $1, $2, $3, false, NULL, g, NULL FROM geo WHERE k = $4`, [block.key, n, lotIn.number, `p:${lotIn.number}`]);
                }
            }
            // The ring of buildings, and each lot's part of it.
            await q(`UPDATE lot SET building = (SELECT d.geom FROM ST_Dump(ST_Intersection(lot.g, ST_Difference(b.g, ST_Buffer(b.g, -$2::float8, 'join=mitre mitre_limit=5')))) d ORDER BY ST_Area(d.geom) DESC LIMIT 1)
                FROM geo b WHERE b.k = $1 AND lot.block = $1`, [block.key, RULE.RING_DEPTH_M]);
            // What a lot fronts: the line along Tigrovi, the collector, the square, Bionde, else a street of the grid.
            await q(`UPDATE lot SET front = CASE
                    WHEN lot.parcel IS NOT NULL THEN 'existing'
                    WHEN ST_Length(ST_Intersection(ST_Intersection(ST_ExteriorRing(b.g), ST_Buffer(lot.g, 0.01)), ST_Buffer(ST_GeomFromText($2, 3765), 0.5))) > 3 THEN 'tigrovi'
                    WHEN ST_Length(ST_Intersection(ST_Intersection(ST_ExteriorRing(b.g), ST_Buffer(lot.g, 0.01)), ST_Buffer(ST_GeomFromText($3, 3765), 11))) > 3 THEN 'collector'
                    WHEN ST_Length(ST_Intersection(ST_Intersection(ST_ExteriorRing(b.g), ST_Buffer(lot.g, 0.01)), ST_Buffer(ST_GeomFromText($4, 3765), 1.5))) > 3 THEN 'bionde'
                    ELSE 'inner' END
                FROM geo b WHERE b.k = $1 AND lot.block = $1`,
                [block.key, wktLine(TIGROVI), collectorLine, wktLine([[0, BIONDE_V], [345, BIONDE_V]])]);
        }
        const bad = (await q(`SELECT block, lot, GeometryType(g) AS t, ST_Area(g) AS m2, ST_Area(building) AS b FROM lot WHERE GeometryType(g) <> 'POLYGON' OR building IS NULL OR ST_Area(building) < 30`)).rows;
        const problems = [];
        if (bad.length) problems.push(`lots not one polygon or without a building: ${bad.map(r => `${r.block}/${r.lot} ${r.t} ${Math.round(r.m2)} m² (building ${Math.round(r.b || 0)})`).join(', ')}`);
        const { rows: [cover] } = await q(`SELECT max(abs(ST_Area(b.g) - l.m2)) AS gap FROM geo b JOIN (SELECT block, sum(ST_Area(g)) AS m2 FROM lot GROUP BY block) l ON l.block = b.k`);
        if (cover.gap > 0.5) problems.push(`a block's lots miss or exceed it by ${cover.gap} m²`);

        const lots = (await q(`SELECT block, lot, parcel, front, ST_Area(g) AS m2, ST_Area(building) AS building_m2,
            ST_AsGeoJSON(ST_Transform(g, 4326), 15) AS g, ST_AsGeoJSON(ST_Transform(building, 4326), 15) AS building,
            ST_AsGeoJSON(g, 3) AS g_m, ST_AsGeoJSON(building, 3) AS building_m FROM lot ORDER BY block, lot`)).rows;
        const totals = { newFootprintM2: 0, newFloorAreaM2: 0, existingFootprintM2: 0, existingFloorAreaM2: 0 };
        for (const row of lots) {
            row.floors = RULE.FLOORS[row.front];
            const where = row.parcel ? 'existing' : 'new';
            totals[`${where}FootprintM2`] += row.building_m2;
            totals[`${where}FloorAreaM2`] += row.building_m2 * row.floors;
        }
        log(`${lots.length} lots; new buildings: footprint ${Math.round(totals.newFootprintM2)} m², floor area ${Math.round(totals.newFloorAreaM2)} m²; on the existing lots: ${Math.round(totals.existingFootprintM2)} m², ${Math.round(totals.existingFloorAreaM2)} m²`);
        log(`by front: ${Object.keys(RULE.FLOORS).map(f => `${f} ${Math.round(lots.filter(r => r.front === f && !r.parcel).reduce((s, r) => s + r.building_m2, 0))} m² × ${RULE.FLOORS[f]}`).join(', ')}`);

        if (values.draw) {
            const F = (g, properties) => ({ type: 'Feature', properties, geometry: JSON.parse(g) });
            const base = (await q(`SELECT k, kind, ST_AsGeoJSON(g, 3) AS g, ST_X(ST_PointOnSurface(g)) AS x, ST_Y(ST_PointOnSurface(g)) AS y, ST_Area(g) AS m2 FROM geo WHERE kind <> 'existing'`)).rows;
            await writeFile(values.draw, JSON.stringify({ type: 'FeatureCollection', features: [
                ...base.map(r => F(r.g, { layer: r.kind === 'given' ? r.k : r.kind, label: r.kind === 'given' ? '' : `${r.k} ${Math.round(r.m2)}`, lx: r.x, ly: r.y })),
                ...lots.map(r => F(r.g_m, { layer: r.parcel ? 'lot-existing' : 'lot', id: r.lot })),
                ...lots.map(r => F(r.building_m, { layer: `building-${r.floors}` }))
            ] }));
        }
        if (problems.length) throw new Error(problems.join('; '));

        // ---- the result, in EPSG:4326 -----------------------------------------------------------------
        // The existing lots are their parcels as registered; what lies against them or against the lanes
        // is snapped onto their vertices (the round trip through the metric frame moves a vertex by less
        // than a tenth of a millimetre).
        const { rows: [officialFloorArea] } = await q(`SELECT sum(round(ST_Area(ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(j), 4326), 3765))) * f) AS m2 FROM unnest($1::text[], $2::int[]) AS t(j, f)`,
            [state.buildings.map(b => JSON.stringify(b.geometry)), state.buildings.map(b => b.floors)]);
        const anchors = JSON.stringify({ type: 'GeometryCollection', geometries: [captured.footprint, ...existing.map(lot => lot.geometry)] });
        const out = async (sql, args = []) => (await q(`SELECT ST_AsGeoJSON(ST_Snap(ST_Transform(x.g, 4326), ST_SetSRID(ST_GeomFromGeoJSON($1), 4326), 1e-8), 15) AS j, x.* FROM (${sql}) x`, [anchors, ...args])).rows;
        const result = {
            comment: 'Generated by urban-blocks.mjs --compute: the "Borovje – urbani blokovi" alternative (streets, blocks with one lot per building, parks, a square), geometry in EPSG:4326. borovje-designs.mjs builds its designs from this file.',
            frame: { ...FRAME, srid: 3765 },
            rule: RULE,
            groundM2: { site: Math.round(check.site), lanes: Math.round(check.lanes), blocks: Math.round(plan.blocks.reduce((s, b) => s + b.m2, 0)),
                parks: Math.round(plan.parks.reduce((s, b) => s + b.m2, 0)), squares: Math.round(plan.squares.reduce((s, b) => s + b.m2, 0)), notTaken: Math.round(check.untouched) },
            floorAreaM2: { newBuildings: Math.round(totals.newFloorAreaM2), existingLots: Math.round(totals.existingFloorAreaM2),
                officialPlan: Math.round(officialFloorArea.m2) },
            road: { key: ROAD_KEY, definition: { ...road.definition, polygon: captured.footprint } },
            blocks: [],
            parks: [],
            squares: []
        };
        for (const block of plan.blocks) {
            const rows = await out(`SELECT lot, parcel, front, ST_Area(g) AS m2, ST_Area(building) AS building_m2, g FROM lot WHERE block = $2 ORDER BY lot`, [block.key]);
            const built = await out(`SELECT lot, building AS g FROM lot WHERE block = $2 ORDER BY lot`, [block.key]);
            const lotsOut = rows.map((row, i) => ({
                key: `${block.key}-${String(row.lot).padStart(2, '0')}`,
                ...(row.parcel ? { parcel: row.parcel } : {}),
                front: row.front,
                floors: RULE.FLOORS[row.front],
                m2: Number(row.m2.toFixed(1)),
                buildingM2: Number(row.building_m2.toFixed(1)),
                geometry: row.parcel ? existing.find(lot => lot.number === row.parcel).geometry : JSON.parse(row.j),
                building: JSON.parse(built[i].j)
            }));
            // Where one lot's corner lies on its neighbour's edge, the union keeps it twice, a rounding apart
            // (1e-15°): vertices within 1e-12° (a ten-thousandth of a millimetre) are one.
            const { rows: [poolOut] } = await q(`SELECT ST_AsGeoJSON(ST_RemoveRepeatedPoints(ST_Union(ST_SetSRID(ST_GeomFromGeoJSON(j), 4326)), 1e-12), 15) AS g FROM unnest($1::text[]) j`, [lotsOut.map(lot => JSON.stringify(lot.geometry))]);
            const poolGeometry = JSON.parse(poolOut.g);
            if (poolGeometry.type !== 'Polygon') throw new Error(`${block.key}: its lots make ${poolGeometry.type}, expected one ground`);
            if (poolGeometry.coordinates.length > 1) {
                // Where three lots meet, the registered vertices leave a pinhole; anything larger is a real gap.
                const { rows: [holes] } = await q(`SELECT sum(ST_Area(ST_Transform(ST_MakePolygon(ST_InteriorRingN(g, n)), 3765))) AS m2
                    FROM (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS g) p, generate_series(1, ST_NumInteriorRings(g)) n`, [poolOut.g]);
                if (holes.m2 > 1e-4) throw new Error(`${block.key}: its lots leave ${holes.m2} m² of holes`);
                poolGeometry.coordinates = [poolGeometry.coordinates[0]];
            }
            result.blocks.push({ key: block.key, name: block.name, m2: Number(block.m2.toFixed(1)), pool: poolGeometry, lots: lotsOut });
        }
        for (const [list, kind] of [[plan.parks, 'parks'], [plan.squares, 'squares']]) {
            for (const item of list) {
                const [row] = await out(`SELECT g FROM geo WHERE k = $2`, [item.key]);
                const geometry = JSON.parse(row.j);
                if (geometry.type !== 'Polygon') throw new Error(`${item.key} is ${geometry.type}, expected one polygon`);
                result[kind].push({ key: item.key, name: item.name, m2: Number(item.m2.toFixed(1)), geometry });
            }
        }
        await writeFile(RESULT_FILE, `${JSON.stringify(result, null, 1)}\n`);
        log(`floor area: new buildings ${result.floorAreaM2.newBuildings} m² (official plan ${result.floorAreaM2.officialPlan} m²), on the existing lots ${result.floorAreaM2.existingLots} m²`);
        log(`→ ${RESULT_FILE.pathname}`);
    } finally {
        db.release();
        await pool.end();
    }
}

// ---- cli -------------------------------------------------------------------------------------------------

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
const { values } = isMain ? parseArgs({ options: {
    capture: { type: 'boolean' }, compute: { type: 'boolean' }, draw: { type: 'string' },
    app: { type: 'string' }, api: { type: 'string' }, help: { type: 'boolean' }
} }) : { values: {} };

async function capture() {
    if (!values.app) throw new Error('--capture needs --app <app url>');
    const road = await urbanBlocksRoad();
    const footprints = captureFootprints({ [ROAD_KEY]: road.definition }, { app: values.app, api: values.api, session: `urban-blocks-${process.pid}`, log });
    await writeFile(FOOTPRINT_FILE, `${JSON.stringify({
        comment: 'Generated by urban-blocks.mjs --capture: the footprint of the alternative\'s street network as the app cuts it (corridorSurfaceFootprintForDefinition), with the definition it was cut for.',
        definition: road.definition,
        footprint: footprints[ROAD_KEY]
    }, null, 1)}\n`);
    log(`captured the street footprint → ${FOOTPRINT_FILE.pathname}`);
}

if (isMain) {
    if (values.help || (!values.capture && !values.compute)) {
        console.log('usage: node urban-blocks.mjs --capture --app <app url> [--api <api>] | --compute [--draw <file.geojson>]');
    } else if (values.capture) await capture();
    else await compute();
}
