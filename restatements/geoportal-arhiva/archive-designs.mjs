// The designs of the archived plans (README.md), built from the committed data only: data/<plan>.geojson
// (footprints and spaces in EPSG:3765, read-plans.py) and readings/<plan>.json (the sheet's register entry
// and notes). One freeform building design per drawn building, one park or square design per open space.
// No network, no database.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../backend/package.json', import.meta.url));
const turf = require('@turf/turf');
const proj4 = require('proj4');

proj4.defs('EPSG:3765', '+proj=tmerc +lat_0=0 +lon_0=16.5 +k=0.9999 +x_0=500000 +y_0=0 +ellps=GRS80 +units=m +no_defs');

export const CITY = 'zagreb';
export const PLAN_KEYS = ['dup-zaprude', 'pup-sredisce', 'upu-gradiscanska'];

const read = path => JSON.parse(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'));
const round = value => Math.round(value * 1e8) / 1e8;
const toWgs = geometry => ({ type: 'Polygon', coordinates: geometry.coordinates.map(ring => ring.map(point => proj4('EPSG:3765', 'EPSG:4326', point).map(round))) });
const m2 = geometry => Math.round(turf.area(turf.feature(geometry)));
const storeysText = parts => [...new Set(parts.map(part => part.storeys))].sort((a, b) => a - b);

function buildingDesign(parts, reading, common) {
    const { key, name, label } = parts[0];
    const tallest = parts.reduce((top, part) => (part.heightM > top.heightM ? part : top));
    const storeys = storeysText(parts);
    const blockName = `${reading.shortTitle} ${key}`;
    return {
        key,
        record: {
            goal: 'single',
            title: `${reading.shortTitle} – ${name}`,
            description: `${name}. ${label ? `Oznaka na listu: ${label}.` : 'Katnost nije označena na listu.'}`
                + ` Etaža: ${storeys.join(', ')}; visina do ${tallest.heightM} m; tlocrt ${parts.reduce((sum, part) => sum + m2(part.geometry), 0)} m². ${common.source}`,
            ...common.record,
            geometry: {
                buildings: parts.map(part => ({
                    type: 'Feature',
                    properties: { type: 'proposedBuildingSingle', height: part.heightM, levels: part.storeys, rotation: 0, block: blockName,
                        // Stepped parts say they are one building (design-record.js, design-single-building).
                        ...(parts.length > 1 ? { buildingId: blockName } : {}) },
                    geometry: part.geometry
                }))
            },
            buildingProposal: { typologyType: 'single', blockName, parameters: { typology: 'single', floors: tallest.storeys, height: tallest.heightM, rotation: 0 } }
        }
    };
}

function spaceDesign({ key, name, kind, geometry }, reading, common) {
    const title = `${reading.shortTitle} – ${name}`;
    return {
        key,
        record: {
            goal: kind,
            title,
            description: `${name}, ${m2(geometry)} m². ${common.source}`,
            ...common.record,
            geometry: structuredClone(geometry),
            structureProposal: { kind, geometry: structuredClone(geometry), blockName: title }
        }
    };
}

/** One archived plan, in the shape backend/scripts/lib/restatement-publish.mjs publishes. */
export function archivePlan(planKey) {
    const reading = read(`./readings/${planKey}.json`);
    const { register } = reading;
    const features = read(`./data/${planKey}.geojson`).features.map(feature => ({ ...feature.properties, geometry: toWgs(feature.geometry) }));
    const author = `${register.naziv}, ${register.year}`;
    const common = {
        source: `Izvedeno iz lista "${register.sheet}" (${register.year}), ${register.naziv}, SGGZ ${register.sggz} (geoportal.zagreb.hr, Prostorni planovi – arhiva).`,
        record: { author, city: CITY, createdAt: reading.planDate }
    };
    const buildings = new Map();
    for (const feature of features.filter(one => one.kind === 'building')) {
        if (!buildings.has(feature.key)) buildings.set(feature.key, []);
        buildings.get(feature.key).push(feature);
    }
    return {
        key: planKey,
        title: reading.title,
        author,
        city: CITY,
        // The imported Croatian cadastre in the app database, as the app binds a Zagreb design.
        parcelSourceId: 'oss-wfs',
        groundFile: fileURLToPath(new URL(`./ground/${planKey}.json`, import.meta.url)),
        register,
        designs: [
            ...[...buildings.values()].map(parts => buildingDesign(parts, reading, common)),
            ...features.filter(one => one.kind !== 'building').map(space => spaceDesign(space, reading, common))
        ]
    };
}
