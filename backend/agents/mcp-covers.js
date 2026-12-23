// The existing streets, rail tracks and buildings a placed design covers, from OpenStreetMap (what the
// map's basemap shows), so an agent can say so. Information only: it never refuses or delays a draft
// for long, and what could not be read is named in `unknown`, never taken as clear ground.
import { createRequire } from 'node:module';
import { appTurf as turf } from './mcp-geometry.js';
const require = createRequire(import.meta.url);
const demolition = require('../../frontend/js/proposals/demolition-prefetch.js');
const DemolitionDerive = require('../../frontend/js/demolition-derive.js');
const route = require('../../frontend/js/proposals/apply/route.js');

const STREETS = /^(motorway|trunk|primary|secondary|tertiary)(_link)?$|^(unclassified|residential|living_street|pedestrian|busway)$/;
const TRACKS = /^(rail|light_rail|tram|narrow_gauge|subway|funicular|monorail)$/;
const MAX_SPAN_DEG = 0.05, MIN_LENGTH_M = 2, MAX_LISTED = 10, WAIT_MS = 8000;
const underground = tags => (tags.tunnel && !['no', 'building_passage'].includes(tags.tunnel)) || Number(tags.layer) < 0;

// Metres of a line inside a region, to about a metre.
export function lengthInside(line, region) {
    const [w, s, e, n] = turf.bbox(region), ring = line.coordinates;
    let inside = 0;
    for (let i = 1; i < ring.length; i++) {
        const [a, b] = [ring[i - 1], ring[i]];
        if (Math.max(a[0], b[0]) < w || Math.min(a[0], b[0]) > e || Math.max(a[1], b[1]) < s || Math.min(a[1], b[1]) > n) continue;
        const length = turf.distance(a, b, { units: 'meters' }), steps = Math.min(2000, Math.max(1, Math.ceil(length)));
        for (let k = 0; k < steps; k++) {
            const t = (k + 0.5) / steps;
            if (turf.booleanPointInPolygon([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], region)) inside += length / steps;
        }
    }
    return inside;
}

// Streets by name and tracks by kind, longest first. Each mapped way counts, so both carriageways of a street add up.
export function waysUnder(features, region) {
    const streets = new Map(), tracks = new Map();
    for (const { geometry, properties = {} } of features) {
        const tags = properties.tags || {}, highway = properties.highway_type, railway = properties.railway_type;
        const street = highway && (STREETS.test(highway) || (highway === 'service' && properties.name));
        const track = !street && railway && TRACKS.test(railway);
        if (geometry?.type !== 'LineString' || !(street || track) || underground(tags)) continue;
        const lengthM = lengthInside(geometry, region);
        if (!lengthM) continue;
        const rows = street ? streets : tracks, key = street ? properties.name || `unnamed ${highway}` : railway;
        const row = rows.get(key) || (street ? { ...(properties.name ? { untrusted: { title: properties.name } } : {}), type: highway, lengthM: 0 } : { type: railway, lengthM: 0 });
        row.lengthM += lengthM; rows.set(key, row);
    }
    const listed = rows => [...rows.values()].filter(row => row.lengthM >= MIN_LENGTH_M).sort((a, b) => b.lengthM - a.lengthM)
        .slice(0, MAX_LISTED).map(row => ({ ...row, lengthM: Math.round(row.lengthM) }));
    return { streets: listed(streets), tracks: listed(tracks) };
}

export function createCoverReader({ read, waitMs = WAIT_MS }) {
    const answer = request => {
        let timer;
        return Promise.race([request(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), waitMs); })])
            .catch(() => null).finally(() => clearTimeout(timer));
    };
    // rows: [{ cid, content, before? }], before being what an edit revises: one that keeps its land says nothing again.
    // → Map(cid → { streets, tracks, buildings, source, unknown? }); a design that takes no ground has no entry.
    return async function covers(rows) {
        const lands = [];
        const landOf = content => content.roadProposal ? read.siteOfDesign(content) : demolition.demolitionRegionOf(content, { normalizeGoalKey: route.normalizeGoalKey });
        for (const { cid, content, before } of rows) {
            try {
                const corridor = !!content.roadProposal, region = landOf(content);
                if (region && before && JSON.stringify(landOf(before)) === JSON.stringify(region)) continue;
                if (region) lands.push({ cid, region, extending: !corridor && demolition.extendsExisting(content),
                    // A corridor or its station is drawn to meet streets and tracks; only what stands on open ground reports them.
                    ways: !corridor && (!!content.buildingProposal || ['park', 'square', 'lake'].includes(content.structureProposal?.kind)),
                    tunnels: content.roadProposal?.definition ? DemolitionDerive.tunnelRegionsOf(content.roadProposal.definition) : [] });
            } catch { /* A design whose land cannot be read reports nothing. */ }
        }
        if (!lands.length) return new Map();
        const over = lands.filter(land => land.ways && !land.extending);
        const box = over.length ? turf.bbox(turf.featureCollection(over.map(land => turf.feature(land.region)))) : null;
        const small = box && box[2] - box[0] <= MAX_SPAN_DEG && box[3] - box[1] <= MAX_SPAN_DEG;
        const [network, stock] = await Promise.all([
            small ? answer(() => read.request('/osm-road', { bbox: box.join(','), crs: 'EPSG:4326', railways: 1 })) : null,
            answer(() => read.request('/buildings/under', {}, { source: 'osm', regions: lands.map(land => ({ key: land.cid, geometry: land.region })) }))
        ]);
        const waysKnown = Array.isArray(network?.features) && !network.overpass && !network.truncated && !network.partial && !network.clipped;
        const stockKnown = stock?.supported === true && !stock.truncated && !stock.unavailable;
        return new Map(lands.map(land => {
            const unknown = [], out = { source: 'osm', streets: [], tracks: [], buildings: { replaced: 0, cut: 0, takenM2: 0 } };
            if (over.includes(land)) {
                if (Array.isArray(network?.features)) Object.assign(out, waysUnder(network.features, land.region));
                if (!waysKnown) unknown.push('streets', 'tracks');
            }
            const standing = stock?.regions?.[land.cid];
            if (!stockKnown || !Array.isArray(standing)) { unknown.push('buildings'); out.buildings = null; }
            else {
                const { records, failures } = DemolitionDerive.derive({ takers: [{ proposalId: land.cid, region: land.region, tunnels: land.tunnels, extending: land.extending }],
                    buildings: standing.map(building => ({ key: building.id, geometry: building.geometry })) }, turf);
                for (const record of records.values()) if (!record.extended) {
                    out.buildings[record.remainder ? 'cut' : 'replaced']++;
                    out.buildings.takenM2 += turf.area(turf.feature(record.remainder ? record.demolishedPart : record.geometry));
                }
                out.buildings.takenM2 = Math.round(out.buildings.takenM2);
                if (failures.length) unknown.push('buildings');
            }
            return [land.cid, { ...out, ...(unknown.length ? { unknown } : {}) }];
        }));
    };
}
