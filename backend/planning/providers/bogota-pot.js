// Bogotá POT (Decreto 555/2021) treatment and front-yard polygons, read live from a public ArcGIS
// Online copy of the official cartography's geodatabase (docs/bogota-pot-source.md). Records are treatment
// areas carrying metric constraints; a parcel's front yard is read under the lot (parcelRecords).
import * as turf from '@turf/turf';
import { clipToBounds } from '../display-clip.js';
import { createPublicSourceFetch } from '../../parcels/public-source-fetch.js';
import { validateGeometry } from '../../parcels/source-contract.js';
import { withSourceProposal, sourceRevision } from '../source-proposal.js';
import { interpretTreatment, antejardinConstraint, parcelReading, incentiveCandidacy, BOGOTA_RULES } from './bogota-pot-rules.js';

export const BOGOTA_POT_SERVICE = 'https://services5.arcgis.com/l23kE3b7uPnZIuaB/arcgis/rest/services/Decreto_555_2021_POT_2_2022_05036_gdb/FeatureServer';
// The copy's geodatabase also holds 356 working polygons the published map leaves out (protected land
// and the airport, some overlapping published treatments); this keeps the published 5,630.
const PUBLISHED_TREATMENTS = "TRATAMIENTO NOT IN ('SUELO PROTEGIDO','AEROPUERTO')";
export const BOGOTA_POT_LAYERS = Object.freeze({ treatment: 15, antejardin: 22, activity: 14, sidewalk: 35, carriageway: 36, median: 37, park: 189 });
// The plan's street surfaces: andén (sidewalk), calzada (carriageway) and separador (median).
const STREET_SURFACE_LAYERS = Object.freeze(['sidewalk', 'carriageway', 'median']);
// `general` is the treatment map as it stands; `sustainable` adds the Decreto 676/2025 storeys a
// project earns by adopting every ecourbanismo measure, decided per lot.
export const BOGOTA_POT_SCENARIOS = Object.freeze(['general', 'sustainable']);
export const bogotaPotSource = Object.freeze({
    id: 'bogota-pot-555', city: 'bogota', label: 'POT Bogotá · Decreto 555/2021', edition: '2021-12-29', default: true,
    kind: 'regulation', coverage: 'zoning-areas', scope: 'city',
    url: 'https://www.arcgis.com/home/item.html?id=88e7cfb1cbd24dabba9cf2df7587903b',
    storage: 'arcgis-online-feature-service', service: BOGOTA_POT_SERVICE, layers: BOGOTA_POT_LAYERS,
    issuer: 'Secretaría Distrital de Planeación de Bogotá',
    attribution: 'SDP Bogotá, POT Decreto 555/2021 · public ArcGIS Online copy of its geodatabase',
    capabilities: { volumes: false, areas: true, parcelEvidence: false, constraintEvaluation: false },
    parcelSourceId: 'co-bogota-uaecd-lote', parcelStudy: 'direct-dimensions.v1', parcelStanding: true,
    // Treatment polygons cover whole sectors: read the viewport in one zoning query instead of per-cell.
    zoningPageLimit: 1000, viewportZoning: true,
    scenarios: BOGOTA_POT_SCENARIOS, scenario: 'general',
    // Adopted decree: cacheable at the edge for a day (routes/planning.js).
    cacheSeconds: 86400
});

const publicFetch = createPublicSourceFetch({ maxBytes: 64 * 1024 * 1024, timeoutMs: 60000 });
const upstream = message => Object.assign(new Error(message), { status: 503, code: 'planning-source-unavailable' });
const TTL_MS = 15 * 60 * 1000, FEATURE_CAP = 8000, READ_CAP = 128, COVER_CAP = 64;
const contains = (outer, inner) => outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3];
const intersects = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
const featureBounds = new WeakMap();
const boundsOf = feature => { if (!featureBounds.has(feature)) featureBounds.set(feature, turf.bbox(feature)); return featureBounds.get(feature); };
const spatialReference = Object.freeze({ horizontal: 'OGC:CRS84', vertical: 'relative-ground', unit: 'm' });

export function createBogotaPotProvider(descriptor = bogotaPotSource, { fetchImpl = publicFetch, now = Date.now } = {}) {
    const service = descriptor.service || BOGOTA_POT_SERVICE, layers = descriptor.layers || BOGOTA_POT_LAYERS;
    const features = new Map(), reads = new Map(), covers = [];
    function remember(layer, feature) {
        if (features.size >= FEATURE_CAP) features.delete(features.keys().next().value);
        features.set(`${layer}:${feature.properties.OBJECTID}`, { feature, at: now() });
    }
    function recalled(layer, objectId) {
        const entry = features.get(`${layer}:${objectId}`);
        return entry && now() - entry.at < TTL_MS ? entry.feature : null;
    }
    // One guarded read of a layer query. Features without usable geometry stay counted, never drawn.
    async function fetchLayer(layer, params) {
        const url = new URL(`${service}/${layer}/query`);
        for (const [key, value] of Object.entries({ f: 'geojson', outSR: '4326', outFields: '*', ...params })) url.searchParams.set(key, String(value));
        let payload;
        try {
            const response = await fetchImpl(url.href);
            if (!response.ok) throw new Error('status');
            payload = await response.json();
        } catch (_) { throw upstream('Bogotá POT service could not be read.'); }
        if (!payload || payload.error || payload.type !== 'FeatureCollection' || !Array.isArray(payload.features) || payload.features.length > 2001) {
            throw upstream('Bogotá POT service returned an invalid collection.');
        }
        const kept = [];
        let omitted = 0;
        for (const feature of payload.features) {
            const id = feature?.properties?.OBJECTID;
            if (feature?.type !== 'Feature' || !Number.isSafeInteger(id) || id < 0) throw upstream('Bogotá POT feature has no identity.');
            if (!validateGeometry(feature.geometry)) { omitted++; continue; }
            remember(layer, feature);
            kept.push(feature);
        }
        return { features: kept, omitted, more: payload.properties?.exceededTransferLimit === true };
    }
    function readBounds(layer, bbox, { after = null, count = 200 } = {}) {
        const key = JSON.stringify([layer, bbox, after, count]);
        const cached = reads.get(key);
        if (cached && now() - cached.at < TTL_MS) return cached.promise;
        const promise = fetchLayer(layer, { geometry: bbox.join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326',
            spatialRel: 'esriSpatialRelIntersects', orderByFields: 'OBJECTID', resultRecordCount: count,
            where: [layer === layers.treatment ? PUBLISHED_TREATMENTS : null, after === null ? null : `OBJECTID > ${after}`]
                .filter(Boolean).map(clause => `(${clause})`).join(' AND ') || '1=1' }).catch(error => { reads.delete(key); throw error; });
        if (reads.size >= READ_CAP) reads.delete(reads.keys().next().value);
        reads.set(key, { at: now(), promise });
        return promise;
    }
    // Polygons of a per-lot layer (front yards, activity areas) covering an area, kept so every
    // parcel of one envelope load reads the same page. A page the service cut short covers nothing.
    // Snap tiny per-lot requests outward to at least one 0.0025° display cell so un-prefetched
    // parcel reads share one cover instead of firing one ArcGIS query per lot.
    const COVER_CELL_DEG = 0.0025;
    const snapCover = ([w, s, e, n]) => [
        Number((Math.floor(w / COVER_CELL_DEG) * COVER_CELL_DEG).toFixed(7)),
        Number((Math.floor(s / COVER_CELL_DEG) * COVER_CELL_DEG).toFixed(7)),
        Number((Math.ceil(e / COVER_CELL_DEG) * COVER_CELL_DEG).toFixed(7)),
        Number((Math.ceil(n / COVER_CELL_DEG) * COVER_CELL_DEG).toFixed(7))
    ];
    function layerUnder(layer, bbox) {
        const fresh = covers.find(cover => cover.layer === layer && now() - cover.at < TTL_MS && contains(cover.bbox, bbox));
        if (fresh) return fresh.promise;
        const requestBox = (bbox[2] - bbox[0] < COVER_CELL_DEG && bbox[3] - bbox[1] < COVER_CELL_DEG) ? snapCover(bbox) : bbox;
        const cover = { layer, bbox: requestBox, at: now(), promise: readBounds(layer, requestBox, { count: 2000 }).then(page => {
            if (page.more) { covers.splice(covers.indexOf(cover), 1); throw upstream(`Bogotá POT layer ${layer} returned an incomplete page.`); }
            return page.features;
        }).catch(error => { const index = covers.indexOf(cover); if (index >= 0) covers.splice(index, 1); throw error; }) };
        if (covers.length >= COVER_CAP) covers.shift();
        covers.push(cover);
        return cover.promise;
    }
    const antejardinUnder = bbox => layerUnder(layers.antejardin, bbox);
    const activityUnder = bbox => layerUnder(layers.activity, bbox);
    const streetSurfacesUnder = bbox => Promise.all(STREET_SURFACE_LAYERS.map(key => layerUnder(layers[key], bbox))).then(pages => pages.flat());
    const parksUnder = bbox => layerUnder(layers.park, bbox);
    // Square metres of a lot under a layer's polygons, with the polygons that cover any of it.
    function coverOf(lot, bounds, features) {
        let coveredM2 = 0;
        const covering = [];
        for (const feature of features) {
            if (!intersects(boundsOf(feature), bounds)) continue;
            const overlap = turf.intersect(lot, feature);
            const areaM2 = overlap ? turf.area(overlap) : 0;
            if (areaM2 > 0.01) { coveredM2 += areaM2; covering.push(feature); }
        }
        return { coveredM2, covering };
    }
    // The polygon of a layer with the largest overlap under a lot, with the share it covers.
    function largestUnder(features, parcel) {
        const bounds = turf.bbox(parcel), candidates = features.filter(feature => intersects(boundsOf(feature), bounds));
        let best = null;
        const failed = [];
        for (const feature of candidates) {
            let overlap;
            try { overlap = turf.intersect(turf.feature(parcel.geometry), feature); }
            catch (_) { failed.push(feature.properties.OBJECTID); continue; }
            const areaM2 = overlap ? turf.area(overlap) : 0;
            if (areaM2 > 0.01 && (!best || areaM2 > best.areaM2)) best = { feature, areaM2 };
        }
        return { best, candidates: candidates.length, failed, overlap: best ? { overlapM2: best.areaM2, overlapShare: best.areaM2 / turf.area(parcel),
            revision: sourceRevision(best.feature), ...(failed.length ? { unreadable: failed } : {}) } : null };
    }
    const rulesEvidence = Object.freeze({ decree: BOGOTA_RULES.decree, clearHeightM: BOGOTA_RULES.clearHeightM, slabM: BOGOTA_RULES.slabM,
        storeyHeightM: BOGOTA_RULES.storeyHeightM, dotacionalStoreyHeightM: BOGOTA_RULES.dotacionalStoreyHeightM,
        citations: [BOGOTA_RULES.storeyHeightCitation, BOGOTA_RULES.rearSetbackCitation, BOGOTA_RULES.sideSetbackCitation,
            BOGOTA_RULES.antejardinCitation, BOGOTA_RULES.streetWallCitation, BOGOTA_RULES.renovacionCitation,
            BOGOTA_RULES.sustainabilityCitation, BOGOTA_RULES.dotacionalStoreyCitation] });
    function record(feature, displayGeometry, city = descriptor.city, scenario = descriptor.scenario) {
        const p = feature.properties, reading = interpretTreatment(p), recordId = String(p.OBJECTID);
        const id = `${descriptor.id}:${recordId}`;
        const site = validateGeometry(displayGeometry) ? displayGeometry : null;
        // The sustainability scenario stands on the same polygon; whether its storeys apply is the
        // lot's decision (parcelRecords), so the polygon only says whether it can carry them at all.
        const candidacy = scenario === 'sustainable' ? incentiveCandidacy(reading) : null;
        const status = candidacy && !candidacy.candidate ? 'unsupported_calculation' : reading.status;
        const reason = candidacy && !candidacy.candidate ? candidacy.reason : reading.reason;
        return withSourceProposal({
            id, role: 'permitted', title: `${reading.treatmentLabel} · ${reading.heightLabel}${candidacy?.candidate ? ' · pisos sostenibles según lote' : ''}`,
            site, areas: site ? [{ id: `${id}:area`, geometry: site }] : [], volumes: [], spatialReference,
            source: { ...descriptor, city: city || descriptor.city, scenario, recordId,
                version: sourceRevision({ id: recordId, geometry: feature.geometry, properties: p }),
                publishedAt: Number.isFinite(p.FECHA_CAPTURA) ? new Date(p.FECHA_CAPTURA).toISOString().slice(0, 10) : null },
            authority: { effect: 'obligatory', basis: 'source-summary', applicability: 'unresolved' },
            assessment: { meaning: 'zoning-area', status, reason, geometry: 'source-area', constraints: 'not-evaluated', current: true },
            metrics: { floorAreaM2: null, heightM: null },
            constraints: status === 'allowed' ? reading.constraints.map(constraint => ({ ...constraint, scenario })) : [],
            sourceEvidence: { layer: 'treatment', serviceLayer: layers.treatment, properties: p, interpretation: reading,
                ...(reading.uplift ? { uplift: reading.uplift } : {}), ...(reading.equipamiento ? { equipamiento: reading.equipamiento } : {}),
                ...(candidacy ? { incentive: { ...candidacy, pending: candidacy.candidate ? 'parcel' : null } } : {}), rules: rulesEvidence }
        });
    }
    // The same treatment record read on one lot: its front yard, street width, area and activity
    // area give the lot's constraints. Identity and revision stay the treatment polygon's; the
    // per-lot polygons' revisions are evidence.
    async function refine(item, { antejardin, activity, lotM2, context }) {
        const { proposal, proposalId, ...base } = item;
        const reading = base.sourceEvidence.interpretation;
        const yard = antejardinConstraint(antejardin.best?.feature.properties ?? {}, antejardin.overlap ?? { candidates: antejardin.candidates,
            ...(antejardin.failed.length ? { unreadable: antejardin.failed } : {}) }, reading.treatment, BOGOTA_RULES, { equipamiento: Boolean(reading.equipamiento) });
        const activityCode = activity?.best ? activity.best.feature.properties.CODIGO_AREA_ACTIVIDAD : null;
        const standing = reading.resultante && reading.treatment === 'RENOVACION' ? await context.standing?.() : null;
        const lot = parcelReading(reading, { scenario: base.source.scenario, antejardinM: yard.constraint?.value ?? null, streetWidthM: context.streetWidthM ?? null,
            lotM2, activityCode, measure: context.measure || null, standing });
        const constraints = lot.status === 'allowed' ? [...lot.constraints, ...(yard.constraint ? [yard.constraint] : [])].map(constraint => ({ ...constraint, scenario: base.source.scenario })) : [];
        return withSourceProposal({ ...base, title: lot.title || `${reading.treatmentLabel} · ${lot.heightLabel}`,
            assessment: { ...base.assessment, status: lot.status, reason: lot.reason, ...(lot.condition ? { condition: lot.condition } : {}) },
            metrics: { ...base.metrics, heightM: lot.heightM }, constraints,
            sourceEvidence: { ...base.sourceEvidence, antejardin: yard.evidence, ...lot.evidence,
                ...(activity ? { activity: activity.best ? { objectId: activity.best.feature.properties.OBJECTID, code: activityCode,
                    name: activity.best.feature.properties.NOMBRE_AREA_ACTIVIDAD, overlapShare: activity.overlap.overlapShare } : { objectId: null, candidates: activity.candidates } } : {}) } });
    }
    return {
        descriptor,
        async query(_pool, { bbox, limit, after = null, scenario = descriptor.scenario, city, study = false }) {
            if (after !== null && !/^\d{1,10}$/.test(String(after))) throw Object.assign(new Error('Invalid source cursor'), { status: 400 });
            const page = await readBounds(layers.treatment, bbox, { after, count: limit + 1 });
            // Prefetch per-lot layers only when called by a parcel study / envelope load (study: true);
            // plain zoning viewport reads (/planning/representations) never need front-yard polygons.
            if (study) {
                antejardinUnder(bbox).catch(() => {});
                if (scenario === 'sustainable') activityUnder(bbox).catch(() => {});
                streetSurfacesUnder(bbox).catch(() => {});
                parksUnder(bbox).catch(() => {});
            }
            const visible = page.features.slice(0, limit);
            const items = visible.map(feature => record(feature, clipToBounds(feature, bbox), city, scenario));
            const statuses = {};
            for (const item of items) statuses[item.assessment.status] = (statuses[item.assessment.status] || 0) + 1;
            const more = page.more || page.features.length + page.omitted > limit;
            return { items, nextAfter: more && visible.length ? String(visible.at(-1).properties.OBJECTID) : null, omitted: page.omitted,
                summary: { sourceId: descriptor.id, cachedResults: visible.length + page.omitted, withGeometry: visible.length,
                    withoutGeometry: page.omitted, statuses } };
        },
        async record(_pool, { recordId, city, scenario }) {
            if (!/^\d{1,10}$/.test(String(recordId))) return [];
            const feature = recalled(layers.treatment, recordId)
                || (await fetchLayer(layers.treatment, { objectIds: recordId })).features.find(item => String(item.properties.OBJECTID) === String(recordId));
            return feature ? [record(feature, feature.geometry, city, scenario)] : [];
        },
        // How much of a lot is the plan's public space (parcel-envelopes.js): its street surfaces and
        // its parks. The UAECD lot layer also holds streets and parks as lots; their district flag and
        // lot numbers (095, 098, 099…) also mark schools, so the plan's own polygons decide.
        async publicSpace(parcel) {
            const bounds = turf.bbox(parcel), lot = turf.feature(parcel.geometry), lotM2 = turf.area(parcel);
            const [surfaces, parks] = await Promise.all([streetSurfacesUnder(bounds), parksUnder(bounds)]);
            const street = coverOf(lot, bounds, surfaces), park = coverOf(lot, bounds, parks);
            const kind = park.coveredM2 > street.coveredM2 ? 'park' : 'street';
            const names = [...new Set(park.covering.map(feature => feature.properties.NOMBRE).filter(name => typeof name === 'string' && name.trim()))];
            return { kind, share: Math.min(1, (street.coveredM2 + park.coveredM2) / lotM2),
                streetShare: Math.min(1, street.coveredM2 / lotM2), parkShare: Math.min(1, park.coveredM2 / lotM2),
                // The source's own name for the land: the park's name, else its street surface layers.
                label: kind === 'park' ? (names.length ? `Parque ${names.join(' · ')}` : 'Parque') : 'Calzada · Andén · Separador',
                streetRecords: street.covering.map(feature => feature.properties.OBJECTID), parkRecords: park.covering.map(feature => feature.properties.OBJECTID) };
        },
        // `context` comes from the envelope load: the lot's street width across its front edge and
        // a measure of the floor area a set of constraints leaves on it (Renovación's height).
        async parcelRecords(parcel, records, context = {}) {
            const bounds = turf.bbox(parcel), lotM2 = turf.area(parcel);
            const antejardin = largestUnder(await antejardinUnder(bounds), parcel);
            const activity = records.some(item => item.sourceEvidence?.incentive?.pending === 'parcel') ? largestUnder(await activityUnder(bounds), parcel) : null;
            return Promise.all(records.map(item => refine(item, { antejardin, activity, lotM2, context })));
        }
    };
}
