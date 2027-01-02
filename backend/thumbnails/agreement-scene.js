// Prepare the two states of the same published plan without applying it to a live map.
import * as turf from '@turf/turf';
import planYield from '../../frontend/js/proposals/plan-yield.js';
import applyRoute from '../../frontend/js/proposals/apply/route.js';
import demolition from '../../frontend/js/proposals/demolition-prefetch.js';
import demolitionDerive from '../../frontend/js/demolition-derive.js';
import buildingGround from '../../frontend/js/building-ground.js';
import buildingCells from '../../frontend/js/building-cells.js';
import roofDetails from '../../frontend/js/rule-building-details.js';
import { createBuildingProviders } from '../buildings/index.js';
import { tunnelsOfDesign } from '../buildings/design-demolitions.js';
import { parcelSourceCatalog, parcelSourceById } from '../parcels/sources.js';
import { cityBuildingSources } from '../scripts/lib/frontend-city-money.mjs';
import { fetchParcelPolygonsByIds, hasParcelContext } from './parcel-geometry.js';

function polygonOf(value) {
    const geometry = value?.type === 'Feature' ? value.geometry : value;
    return ['Polygon', 'MultiPolygon'].includes(geometry?.type) && geometry.coordinates?.length ? geometry : null;
}

function authoredSurfaces(design) {
    const surfaces = [];
    function add(value, kind) {
        const geometry = polygonOf(value);
        if (geometry) surfaces.push({ geometry, kind });
    }
    const surroundings = buildingGround.surfaceOf(design);
    if (surroundings) add(surroundings.polygon, surroundings.treatment);
    if (design.roadProposal) add(design.roadProposal.definition?.polygon, 'road');
    if (design.structureProposal) add(design.structureProposal.geometry, design.structureProposal.kind);
    for (const plot of design.parcelLayout?.plots || []) add(plot.geometry, 'parcel-layout');
    for (const slice of design.reparcellization?.polygons || []) add(slice.geometry, 'parcel-layout');
    return surfaces;
}

// The bound cadastral ground is context on both sides. An unavailable parcel service must
// not turn the building footprint into a purported parcel boundary or hide the proposal.
async function inputGround(pool, subject) {
    const { city, designs, inputParcelIds: ids = [] } = subject;
    if (!ids.length || ids.length > 200) return [];
    if (hasParcelContext(city)) {
        const rings = await fetchParcelPolygonsByIds(pool, city, ids);
        return rings.map(coordinates => ({ type: 'Polygon', coordinates }));
    }
    const sourceId = subject.parcelSourceId || designs.find(d => d.binding?.parcelSource?.sourceId)?.binding.parcelSource.sourceId;
    if (!parcelSourceCatalog.sources.some(s => s.id === sourceId)) return [];
    const { adapter } = parcelSourceById(sourceId);
    const ground = await adapter.queryIds(ids);
    return (ground.features || []).map(polygonOf).filter(Boolean);
}

const positive = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null;

function outerParts(geometry) {
    if (geometry?.type === 'Polygon') return [{ ring: geometry.coordinates[0], holes: geometry.coordinates.length > 1 }];
    if (geometry?.type === 'MultiPolygon') return geometry.coordinates.map(p => ({ ring: p[0], holes: p.length > 1 }));
    return [];
}

// The pitched or mansard roof the 3D view puts on a building (three-rule-roofs.js planFor), as
// [lon, lat, metres above ground] polygons: roof faces and the attic walls under them, from the
// eave (the top of the walls) up. Walls shared with the design's other buildings are party walls,
// so a terrace keeps one roof line. Null for a building without a pitched roof.
function roofOf(feature, eaveM, siblings) {
    const rule = roofDetails.detailRuleOf(feature);
    if (!rule || !roofDetails.ROOF_KINDS.includes(rule.roof) || !(eaveM > 0)) return null;
    const parts = outerParts(feature.geometry).filter(part => part.ring?.length >= 4);
    if (!parts.length) return null;
    const [lon0, lat0] = parts[0].ring[0];
    const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110574;
    const toXY = ring => ring.map(([lon, lat]) => [(lon - lon0) * kx, (lat - lat0) * ky]);
    const toLonLat = ([x, y, z]) => [lon0 + x / kx, lat0 + y / ky, eaveM + z];
    const neighbours = siblings.filter(other => other !== feature)
        .flatMap(other => outerParts(other.geometry).map(part => toXY(part.ring)));
    const rings = parts.map(part => ({ xy: toXY(part.ring), holes: part.holes }))
        .sort((a, b) => Math.abs(roofDetails.signedArea(b.xy)) - Math.abs(roofDetails.signedArea(a.xy)));
    const plans = rings.map(part => roofDetails.plan(rule, part.xy, { metresPerUnit: 1, neighbours, eaveM, hasHoles: part.holes }))
        .filter(Boolean);
    // The largest part decides the ridge; other parts share it. A courtyard footprint has no roof.
    if (!plans.some(part => part.roof)) return null;
    const frame = plans[0].frame;
    const faces = plans.filter(part => part.roof).flatMap(part => roofDetails.roofFaces(part.footprint, frame))
        .map(face => face.ring.map(([x, y]) => toLonLat([x, y, roofDetails.roofHeightAt(frame, x, y)])));
    const walls = rings.flatMap(part => roofDetails.atticWalls(part.xy, frame))
        .map(wall => wall.points.map(toLonLat));
    return { faces, walls, riseM: frame.riseM };
}

// Before depicts what the configured dataset maps here. A missing or capped response
// cannot supply that view. An empty response describes only the mapped stock.
async function readStock(pool, city, bounds, options) {
    const [west, south, east, north] = bounds;
    const lonMetres = Math.max(1, Math.cos((south + north) * Math.PI / 360) * 111320);
    const pad = Math.max(25, Math.min(120, Math.max((east - west) * lonMetres, (north - south) * 110574) * .5));
    const padX = pad / lonMetres, padY = pad / 110574;
    // Avoid asking a city provider for a metropolitan-scale or antimeridian-spanning image.
    if ((east - west) * lonMetres + 2 * pad > 1200 || (north - south) * 110574 + 2 * pad > 1200) return null;
    const view = turf.bboxPolygon([west - padX, south - padY, east + padX, north + padY]).geometry;
    const providers = options.buildingProvider ? null : createBuildingProviders(pool);
    const { sources, combine, heightEstimates } = options.buildingProvider
        ? { sources: ['fixture'], combine: 'first', heightEstimates: null } : cityBuildingSources(city);
    // One source's footprints under the view, or null when it cannot vouch for the whole view.
    async function read(source) {
        try {
            const provider = options.buildingProvider || providers.resolveSource(source);
            const result = await provider.footprintsUnder([{ key: 'view', geometry: view }]);
            const rows = result?.regions?.get('view');
            if (result?.unavailable || result?.truncated || result?.partial || !Array.isArray(rows)) return null;
            return rows.map(row => {
                const geometry = polygonOf(row.geometry);
                if (!geometry || row.id == null) throw new Error('Incomplete building footprint');
                return { key: String(row.id), source, geometry, height: positive(row.height_m), floors: positive(row.floors) };
            });
        } catch { return null; /* Try the next configured dataset; a failed read never establishes an empty site. */ }
    }
    let rows = null;
    if (combine === 'union') {
        // Merged sources: every one that answers, layered in list order (building-cells.js).
        const answered = (await Promise.all(sources.map(read))).filter(Boolean);
        if (answered.length) {
            const all = answered.flat();
            const out = buildingCells.layeredOut(all, sources, turf);
            rows = all.filter(row => !out.has(row.key));
        }
    } else {
        for (const source of sources) if ((rows = await read(source))) break;
    }
    if (!rows) return null;
    let estimate = null;
    if (heightEstimates && providers && rows.some(row => !row.height && !row.floors)) {
        try {
            estimate = await providers.heightEstimator(heightEstimates)(null, turf.bbox(view));
        } catch (error) {
            console.warn(`[${new Date().toISOString()}] [agreement-scene] no ${heightEstimates} heights: ${error.message}`);
        }
    }
    const buildings = new Map();
    for (const row of rows) {
        const height = row.height ?? (row.floors ? row.floors * 3 : null)
            ?? estimate?.({ geometry: row.geometry, properties: { osm_id: row.key } })?.heightM ?? null;
        buildings.set(row.key, { key: row.key, geometry: row.geometry, height, floors: row.floors });
    }
    return [...buildings.values()];
}

export async function buildAgreementScene(pool, subject, options = {}) {
    const designs = subject.designs.map(row => row.content);
    // `height` is the walls' (the eave); a roof rises above it. `floors` counts the storeys in the
    // walls, so the mansard's storey (measureBuilding counts it) draws no floor line.
    const proposed = designs.flatMap(design => {
        const features = planYield.buildingFeaturesOf(design);
        return features.map(feature => {
            const measured = planYield.measureBuilding(feature, design.buildingProposal, undefined, features);
            const floors = measured.roofRiseM ? measured.floors - 1 : measured.floors;
            const roof = roofOf(feature, measured.heightM, features);
            return { geometry: polygonOf(feature), height: measured.heightM, floors, ...(roof ? { roof } : {}) };
        }).filter(b => b.geometry);
    });
    const surfaces = designs.flatMap(authoredSurfaces);
    if (!proposed.length && !surfaces.length) return null;

    let ground = [];
    try {
        ground = options.parcelResolver ? await options.parcelResolver(subject.inputParcelIds || []) : await inputGround(pool, subject);
    } catch { /* Authored geometry still frames the view when cadastral context is unavailable. */ }
    const sites = [...ground, ...designs.map(design => design.site)].map(polygonOf).filter(Boolean);
    const shapes = [...proposed, ...surfaces].map(item => item.geometry).concat(sites);
    const bounds = turf.bbox(turf.featureCollection(shapes.map(g => turf.feature(g))));
    const scene = { sites, surfaces, proposed, bounds, before: [], retained: [], baselineComplete: false };
    const before = await readStock(pool, subject.city, bounds, options);
    if (!before) return scene;

    const takers = designs.flatMap((design, index) => {
        const road = design.roadProposal?.definition;
        const region = road ? polygonOf(road.polygon) : demolition.demolitionRegionOf(design, applyRoute);
        return region ? [{ proposalId: String(index), region, tunnels: tunnelsOfDesign(design) }] : [];
    });
    const { records, failures } = demolitionDerive.derive({ buildings: before, takers }, turf);
    if (failures.length) return scene;
    // A building the designs neither remove nor cut is `context`: drawn as its footprint on both
    // sides, since many mapped buildings have no height and a mix of volumes and footprints
    // would suggest a difference between them that the designs do not make.
    const marked = before.map(block => (records.has(block.key) ? block : { ...block, context: true }));
    const retained = marked.flatMap(block => {
        const cut = records.get(block.key);
        if (!cut) return [block];
        return cut.remainder ? [{ ...block, geometry: cut.remainder }] : [];
    });
    return { ...scene, before: marked, retained, baselineComplete: true };
}

export default buildAgreementScene;
