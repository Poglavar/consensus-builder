// The Gredelj study restatement's designs (README.md), built from the committed data only:
// data/buildings.geojson (the masses extract/ reads off two renders of the study's 3D model, EPSG:3765) and
// data/open-space.geojson (its parks and paved squares). Every building is its own freeform design whose
// footprint is its land (one design, one building); every park and square is a structure design.
// No network, no database.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../backend/package.json', import.meta.url));
const turf = require('@turf/turf');
const proj4 = require('proj4');

proj4.defs('EPSG:3765', '+proj=tmerc +lat_0=0 +lon_0=16.5 +k=0.9999 +x_0=500000 +y_0=0 +ellps=GRS80 +units=m +no_defs');

export const CITY = 'zagreb';
export const PLAN_KEY = 'gredelj-3lhd';
export const AUTHOR = 'Studija urbane revitalizacije zone Gredelj (Studio 3LHD, de Architekten Cie. i suradnici, 2018.–2020.)';
// The renders' own date: Archello published the study's 3D-model views on 29 April 2021 (image names
// ...archello.1619700104.0445.jpg, Unix time 1619700104); the study gives only years.
export const PLAN_DATE = '2021-04-29T00:00:00.000Z';
const SOURCE = 'Volumeni očitani s dva prikaza 3D modela studije (archello.com, 29. 4. 2021):'
    + ' tlocrt s krova, visina iz razlike položaja krova između dvaju pogleda.';
// A building that loses more than this share of its footprint to taller ones is a roof read twice: it is left out.
const MAX_HIDDEN_SHARE = 0.5;

const data = name => JSON.parse(readFileSync(fileURLToPath(new URL(`./data/${name}`, import.meta.url)), 'utf8'));
const round = value => Math.round(value * 1e8) / 1e8;
const toWgs = ([x, y]) => proj4('EPSG:3765', 'EPSG:4326', [x, y]).map(round);
const polygonToWgs = rings => rings.map(ring => ring.map(toWgs));
const area = geometry => turf.area(turf.feature(geometry));
const plural = (n, one, few, many) => (n % 10 === 1 && n % 100 !== 11 ? one : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many));

function difference(geometry, cut) {
    if (!cut) return geometry;
    const rest = turf.difference(turf.feature(geometry), turf.feature(cut));
    return rest ? rest.geometry : null;
}

function union(geometries) {
    if (!geometries.length) return null;
    return geometries.slice(1).reduce((merged, geometry) => turf.union(merged, turf.feature(geometry)), turf.feature(geometries[0])).geometry;
}

// Whether two geometries' bounding boxes meet: a cheap test before an exact subtraction.
function boxesMeet(a, b) {
    const [ax0, ay0, ax1, ay1] = turf.bbox(a);
    const [bx0, by0, bx1, by1] = turf.bbox(b);
    return ax0 < bx1 && bx0 < ax1 && ay0 < by1 && by0 < ay1;
}

// Polygon parts of a (Multi)Polygon, dropping slivers a subtraction leaves.
function partsOf(geometry, minM2 = 5) {
    if (!geometry) return [];
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    return polygons.map(coordinates => ({ type: 'Polygon', coordinates })).filter(polygon => area(polygon) >= minM2);
}

/**
 * The study's buildings in WGS84, each cut to the ground no taller one stands on: a podium read beside its
 * tower keeps only its own part, and one that would lose more than half is left out. A mass the cut splits
 * becomes one building per piece (`<key>`, `<key>-2`, …), as a design is one building on connected ground.
 * No building takes ground under an existing building the renders keep (data/retained.json): the study keeps
 * those standing, and a new footprint over one would raze or cut it.
 */
export function planBuildings() {
    const retained = data('retained.json').buildings.map(building => ({ type: 'Polygon', coordinates: polygonToWgs([building.footprint]) }));
    const features = data('buildings.geojson').features
        .map(feature => ({ key: feature.properties.key, meta: { ...feature.properties }, geometry: { type: 'Polygon', coordinates: polygonToWgs(feature.geometry.coordinates) } }))
        .sort((a, b) => b.meta.heightM - a.meta.heightM || a.key.localeCompare(b.key));
    const kept = [];
    let taken = null;
    for (const building of features) {
        const before = area(building.geometry);
        let rest = building.geometry;
        for (const standing of retained) if (rest && boxesMeet(rest, standing)) rest = difference(rest, standing);
        const parts = partsOf(rest && difference(rest, taken), 20);
        const left = parts.reduce((sum, part) => sum + area(part), 0);
        if (left < before * (1 - MAX_HIDDEN_SHARE)) continue;
        parts.sort((a, b) => area(b) - area(a))
            .forEach((geometry, index) => kept.push({ key: index ? `${building.key}-${index + 1}` : building.key, meta: building.meta, geometry }));
        taken = union([...(taken ? [taken] : []), ...parts]);
    }
    return kept.sort((a, b) => a.key.localeCompare(b.key));
}

const SOURCE_OF_HEIGHT = {
    'two-view': 'visina iz oba pogleda',
    neighbours: 'krov vidljiv samo na jednom pogledu, visina kao kod triju najbližih zgrada'
};

function buildingDesign(building) {
    const { meta } = building;
    const footprintM2 = Math.round(area(building.geometry));
    return {
        key: building.key,
        record: {
            goal: 'single',
            title: `Gredelj (3LHD) – zgrada ${building.key}, ${meta.zone}`,
            description: `Zgrada visine ${meta.heightM} m (${meta.storeys} ${plural(meta.storeys, 'etaža', 'etaže', 'etaža')} po 3,3 m), tlocrt ${footprintM2} m²,`
                + ` oko ${footprintM2 * meta.storeys} m² nadzemne bruto površine; ${SOURCE_OF_HEIGHT[meta.heightSource]}. ${SOURCE}`,
            author: AUTHOR,
            city: CITY,
            createdAt: PLAN_DATE,
            geometry: {
                buildings: [{
                    type: 'Feature',
                    properties: { type: 'proposedBuildingSingle', height: meta.heightM, levels: meta.storeys, rotation: 0, block: `Gredelj ${building.key}` },
                    geometry: building.geometry
                }]
            },
            buildingProposal: {
                typologyType: 'single',
                blockName: `Gredelj ${building.key}`,
                parameters: { typology: 'single', floors: meta.storeys, height: meta.heightM, rotation: 0 }
            }
        }
    };
}

/**
 * The study's parks and paved squares in WGS84, parks first and largest first within each kind. Each takes only
 * ground no building and no earlier space took (their traced edges meet within a metre); a space split by
 * that cut keeps its parts as `<key>`, `<key>-2`, ….
 */
export function planOpenSpace() {
    // Subtracted one by one: a union of everything taken trips polygon-clipping on the nearly shared edges.
    const taken = planBuildings().map(building => building.geometry);
    return data('open-space.geojson').features.flatMap(feature => {
        let rest = { type: 'Polygon', coordinates: polygonToWgs(feature.geometry.coordinates) };
        for (const other of taken) if (rest && boxesMeet(rest, other)) rest = difference(rest, other);
        const parts = partsOf(rest, 20);
        taken.push(...parts);
        return parts.map((geometry, index) => ({ key: index ? `${feature.properties.key}-${index + 1}` : feature.properties.key, kind: feature.properties.kind, geometry }));
    });
}

function openSpaceDesign(space) {
    const areaM2 = Math.round(area(space.geometry));
    const isPark = space.kind === 'park';
    const name = isPark ? `park ${space.key.slice(4)}` : `trg ${space.key.slice(3)}`;
    return {
        key: space.key,
        record: {
            goal: space.kind,
            title: `Gredelj (3LHD) – ${name}`,
            description: (isPark
                ? `Zelena površina (${areaM2} m²): travnjaci i drveće zelenog poteza i parkova studije.`
                : `Popločena javna površina (${areaM2} m²): trgovi, pješačke i kolno-pješačke površine između zgrada.`)
                + ' Očitano s istih prikaza: površina koju oba pogleda prikazuju jednako, unutar katastarskih čestica zone.',
            author: AUTHOR,
            city: CITY,
            createdAt: PLAN_DATE,
            geometry: space.geometry,
            structureProposal: {
                kind: space.kind,
                geometry: structuredClone(space.geometry),
                blockName: `Gredelj ${name}`,
                ...(isPark ? {} : { decorationDesign: { fountains: [], trees: [], benches: [], stalls: [], statues: [], lamps: [], version: 2 } })
            }
        }
    };
}

/** The plan: one freeform design per building, then its parks and squares. */
export function gredeljPlan() {
    return {
        key: PLAN_KEY,
        title: 'Gredelj – studija urbane revitalizacije (3LHD, 2020.)',
        author: AUTHOR,
        city: CITY,
        // The imported Croatian cadastre in the app database, as the app binds a Zagreb design.
        parcelSourceId: 'oss-wfs',
        groundFile: fileURLToPath(new URL(`./ground/${PLAN_KEY}.json`, import.meta.url)),
        designs: [
            ...planBuildings().map(buildingDesign),
            ...planOpenSpace().map(openSpaceDesign)
        ]
    };
}
