// What published designs do to the EXISTING buildings under them, by the rule the map derives its
// own demolitions with (frontend/js/demolition-derive.js): nothing is stored on a design, so the
// answer comes from the land each design takes and the buildings of the source the caller names.
// The walk (Station3D) has its own building meshes and asks only what changed about them.
import { createRequire } from 'node:module';
import * as turf from '@turf/turf';
import { extrudeFootprint } from './extrude.js';

const require = createRequire(import.meta.url);
const DemolitionDerive = require('../../frontend/js/demolition-derive.js');
const demolition = require('../../frontend/js/proposals/demolition-prefetch.js');
const { normalizeGoalKey } = require('../../frontend/js/proposals/apply/route.js');
const { decodeRoadView } = require('../../frontend/js/proposals/formation-depth.js');

// The ground under a published design's building tunnels. Its content holds the road as stored.
export function tunnelsOfDesign(content) {
    const definition = decodeRoadView(content).roadProposal?.definition;
    return definition ? DemolitionDerive.tunnelRegionsOf(definition) : [];
}

// [{ proposalId, region, tunnels, extending? }]: the land each design takes, its road tunnels taking
// nothing. rows: [{ cid, content }]; siteOf(content) is a road's land.
export function takersOfDesigns(rows, siteOf = design => design.site || design.roadProposal?.definition?.polygon || null) {
    return rows.map(({ cid, content: design }) => {
        const region = design.roadProposal ? siteOf(design) : demolition.demolitionRegionOf(design, { normalizeGoalKey });
        const tunnels = tunnelsOfDesign(design);
        // A design that redraws existing buildings extends them and replaces none.
        const extending = !design.roadProposal && demolition.extendsExisting(design);
        return region ? { proposalId: cid, region, tunnels, ...(extending ? { extending: true } : {}) } : null;
    }).filter(Boolean);
}

const finite = value => value !== null && Number.isFinite(Number(value));

// The surviving part of a cut building as a mesh of its own, at the building's surveyed heights.
async function remainderMesh(provider, id, record) {
    const { buildings = [] } = await provider.near(record.geometry, 0);
    const mesh = buildings.find(building => String(building.object_id) === String(id));
    const zMin = finite(mesh?.z_min) ? Number(mesh.z_min) : null;
    const height = zMin !== null && finite(mesh.z_max) ? Number(mesh.z_max) - zMin : 0;
    return height > 0 ? extrudeFootprint(id, record.remainder, height, zMin) : null;
}

/**
 * → { carves, source }, one entry per AFFECTED building; any other is untouched:
 *   { object_id, verdict: 'razed', demolished }                                  — gone
 *   { object_id, verdict: 'cut', demolished, remainder, faces, z_min, z_max }    — `remainder` stands;
 *     faces is [] where the source has no usable mesh for it.
 */
export async function demolitionsOfDesigns(rows, provider) {
    const takers = takersOfDesigns(rows);
    if (!takers.length) return { carves: [], source: null };
    const answer = await provider.footprintsUnder(takers.map(taker => ({ key: taker.proposalId, geometry: taker.region })));
    if (answer.truncated || answer.unavailable) {
        throw Object.assign(new Error('The buildings under these designs could not be read completely.'), { status: 503, code: 'buildings-incomplete' });
    }
    const byId = new Map([...answer.regions.values()].flat().map(building => [String(building.id), building]));
    const { records, failures } = DemolitionDerive.derive({ takers,
        buildings: [...byId].map(([key, building]) => ({ key, geometry: building.geometry })) }, turf);
    failures.forEach(({ key, error }) => console.error(`[${new Date().toISOString()}] [buildings/carve] building ${key} could not be measured; it stays`, error));
    const carves = await Promise.all([...records].filter(([, record]) => !record.extended).map(async ([key, record]) => {
        const id = byId.get(key).id;
        if (!record.remainder) return { object_id: id, verdict: 'razed', demolished: record.geometry };
        const mesh = await remainderMesh(provider, id, record);
        return { object_id: id, verdict: 'cut', demolished: record.demolishedPart, remainder: record.remainder,
            faces: mesh?.faces || [], z_min: mesh?.z_min ?? null, z_max: mesh?.z_max ?? null };
    }));
    return { carves, source: answer.source };
}
