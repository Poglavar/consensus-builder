// The UPU Borovje restatement's designs (README.md), built from the committed data only: the plan
// geometry in data/*.geojson through plan-topology.mjs (two streets, three parcel layouts of 17 plots)
// and flat-plan.mjs (the buildings fitted to their plots) is version 1; the committed corrections are
// replayed onto it in order: data/cadastral-snap.json (version 2, the plan's boundary on the cadastre)
// and data/streets-fit.json (version 3, streets take exactly their lanes). No network, no database.
// build-and-upload.mjs publishes the official plan from the current version; snap-to-cadastre.mjs
// computes version 2 from version 1 and fit-streets.mjs version 3 from version 2.
// build-urban-blocks.mjs publishes the urban-blocks alternative, whose designs are built from
// data/urban-blocks.json (urban-blocks.mjs computes it on the official plan's ground).

import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildBorovjeTopology, roadDefinitionFor } from './plan-topology.mjs';
import { fitBuildingsToPlots } from './flat-plan.mjs';

const turf = createRequire(new URL('../../backend/package.json', import.meta.url))('@turf/turf');

export const CITY = 'zagreb';
export const AUTHOR = 'UPU Borovje – zona jug (Grad Zagreb, prijedlog plana 2026)';
// The plan's own date: the draft UPU went to public consultation on 23 June 2026.
export const PLAN_DATE = '2026-06-23T00:00:00.000Z';
export const BLOCKS_AUTHOR = 'Urban Game Theory – alternativni prijedlog';
// The urban-blocks alternative as redrawn on 6 December 2026 (its own streets and blocks on the plan's ground).
export const BLOCKS_DATE = '2026-12-06T00:00:00.000Z';
export const CURRENT_VERSION = 3;
export const LAYOUT_KEYS = Object.freeze(['parcelacija-1', 'parcelacija-2', 'parcelacija-3']);
export const STREET_KEYS = Object.freeze({ main: 'ulice', west: 'ulice-zapad' });
export const PLAN_KEYS = Object.freeze({ official: 'upu-borovje', urbanBlocks: 'borovje-urbani-blokovi' });
const CORRECTIONS = Object.freeze({ 2: 'cadastral-snap.json', 3: 'streets-fit.json' });
const FLOOR_HEIGHT_M = 3.5;
// A building may leave its plot by rounding only.
const MAX_OUTSIDE_PLOT_M2 = 0.01;
// Per-kazeta rules from the plan's textual provisions (odredbe za provedbu): etažnost and above-ground
// utilisation coefficient per provedbeno pravilo. PP-5 is the existing housing row M1-12, kept as it is.
const PP_RULES = Object.freeze({
    'PP-1': { etaznost: 'P+3', kisn: 1.5 },
    'PP-2': { etaznost: 'P+4', kisn: 1.7 },
    'PP-3': { etaznost: 'P+8', kisn: 1.6 },
    'PP-4': { etaznost: 'P+5', kisn: 2.1 },
    'PP-5': { etaznost: 'P+1+Pk', kisn: null }
});

const plotKey = name => String(name).toLowerCase();
const feature = geometry => ({ type: 'Feature', properties: {}, geometry });
const round1 = value => Math.round(value * 10) / 10;
const numberOf = key => Number(key.replace(/^[a-z0-9]+-/, ''));
const groundFile = name => fileURLToPath(new URL(`./ground/${name}.json`, import.meta.url));

async function data(name) {
    return JSON.parse(await readFile(new URL(`./data/${name}`, import.meta.url), 'utf8'));
}

// ---- the plan at a version ---------------------------------------------------------------------------

// Version 1: the plan as the UPU draws it, the ground cut into connected streets and plots.
async function baseState() {
    const [parcelation, streets, buildings, zones] = await Promise.all([
        data('parcelation.geojson'), data('streets.geojson'), data('buildings.geojson'), data('zones.geojson')
    ]);
    const topology = buildBorovjeTopology(parcelation, streets, turf);
    if (topology.readjustments.length !== LAYOUT_KEYS.length) {
        throw new Error(`expected ${LAYOUT_KEYS.length} connected blocks, found ${topology.readjustments.length}`);
    }
    const layouts = topology.readjustments.map((block, index) => ({
        key: LAYOUT_KEYS[index],
        index,
        pool: block.geometry,
        plots: block.plots.map(plot => ({ key: plotKey(plot.properties.name), name: plot.properties.name, kind: plot.properties.kind, geometry: plot.geometry }))
    }));
    const plotGeometry = name => layouts.flatMap(layout => layout.plots).find(plot => plot.name === name)?.geometry || null;
    const roads = [
        { key: STREET_KEYS.main, title: 'UPU Borovje – ulična mreža', streets: topology.roads.main.streets },
        { key: STREET_KEYS.west, title: 'UPU Borovje – ulična mreža (2)', streets: topology.roads.west.streets }
    ].map(road => {
        const source = road.key === STREET_KEYS.main ? topology.roads.main : topology.roads.west;
        return { ...road, definition: roadDefinitionFor(source.streets, source.geometry) };
    });
    // M1-12 (PP-5) is the existing housing row the plan keeps: nothing is built there.
    const built = buildings.features.filter(item => item.properties.pp !== 'PP-5')
        .sort((a, b) => numberOf(plotKey(a.properties.name)) - numberOf(plotKey(b.properties.name)));
    const fitted = fitBuildingsToPlots(built.map(item => ({ name: item.properties.name, geometry: item.geometry })), plotGeometry, turf);
    const buildingsOut = fitted.map((entry, index) => ({
        key: plotKey(entry.name),
        name: entry.name,
        pp: built[index].properties.pp,
        floors: built[index].properties.floors,
        areaM2: built[index].properties.area_m2,
        geometry: entry.geometry,
        trimmedM2: entry.trimmedM2
    }));
    // A park stands on its plot exactly: the R2 zone (traced as R2-0) on plot R2-1, each Z1 on its own.
    const parks = zones.features.map(zone => {
        const plotName = zone.properties.kind === 'R2' ? 'R2-1' : zone.properties.name;
        const geometry = plotGeometry(plotName);
        if (!geometry) throw new Error(`park ${zone.properties.name}: no plot ${plotName}`);
        return { key: plotKey(plotName), name: zone.properties.name, kind: zone.properties.kind, areaM2: zone.properties.area_m2, geometry };
    });
    return { version: 1, layouts, roads, buildings: buildingsOut, parks };
}

// One committed correction, member by member: a layout's pool and every one of its plots, a street's
// land (and, for the collector, its stretches), a park's footprint. Anything it names that the plan does
// not have, or a layout it changes only in part, is refused.
function applyCorrection(state, correction, version) {
    const members = { ...correction.members };
    const take = key => {
        const change = members[key];
        delete members[key];
        return change || null;
    };
    for (const layout of state.layouts) {
        const change = take(layout.key);
        if (!change) continue;
        const named = new Set(Object.keys(change.plots || {}));
        layout.pool = change.pool;
        layout.plots = layout.plots.map(plot => {
            const corrected = change.plots[plot.key];
            if (!corrected) throw new Error(`version ${version}: layout ${layout.key} has no plot ${plot.key}`);
            named.delete(plot.key);
            return { ...plot, geometry: corrected.geometry };
        });
        // A correction adds only strip plots (the strip between a plot and the lanes, version 3).
        for (const key of named) {
            const added = change.plots[key];
            if (added.strip !== true || !added.name) {
                throw new Error(`version ${version}: layout ${layout.key} names plot ${key} it does not have, and not as a named strip`);
            }
            layout.plots.push({ key, name: added.name, kind: 'strip', geometry: added.geometry });
        }
    }
    for (const road of state.roads) {
        const change = take(road.key);
        if (!change) continue;
        const definition = { ...road.definition, polygon: change.polygon };
        if (change.segments) {
            // points and segments are the same polylines (road-drawing.js keeps them so); a stretch the
            // correction adds (the narrowed collector) comes with its id and cross-section.
            definition.segments = structuredClone(change.segments);
            definition.points = structuredClone(change.segments);
            if (change.segmentIds) definition.segmentIds = [...change.segmentIds];
            if (change.segmentProfiles) definition.segmentProfiles = structuredClone(change.segmentProfiles);
            if (definition.segmentIds.length !== definition.segments.length
                || definition.segmentIds.some(id => !definition.segmentProfiles[id])) {
                throw new Error(`version ${version}: every stretch of ${road.key} needs an id and a cross-section`);
            }
            // A stretch the correction drops (fit-streets.mjs DUPLICATE_STRETCHES) leaves the named streets too.
            if (change.droppedStretches) {
                road.streets = road.streets.filter(item => !change.droppedStretches.includes(`upu-${item.properties?.name}`));
            }
            // A stretch it shortens (fit-streets.mjs TRIMMED_STRETCHES) keeps its name at its new length.
            for (const [id, lengthM] of Object.entries(change.trimmedStretches || {})) {
                const item = road.streets.find(street => `upu-${street.properties?.name}` === id);
                if (!item) throw new Error(`version ${version}: ${road.key} has no stretch ${id} to shorten`);
                item.properties = { ...item.properties, length_m: lengthM };
            }
        }
        road.definition = definition;
    }
    for (const park of state.parks) {
        const change = take(park.key);
        if (change) park.geometry = change.geometry;
    }
    const unknown = Object.keys(members);
    if (unknown.length) throw new Error(`version ${version}: corrections for members the plan does not have: ${unknown.join(', ')}`);
    state.version = version;
}

// What every version keeps: a park is its plot, and a building stays on its plot.
function checkState(state) {
    const plots = new Map(state.layouts.flatMap(layout => layout.plots).map(plot => [plot.key, plot]));
    for (const park of state.parks) {
        const plot = plots.get(park.key);
        if (!plot || JSON.stringify(plot.geometry) !== JSON.stringify(park.geometry)) {
            throw new Error(`version ${state.version}: park ${park.name} is not exactly its plot ${park.key}`);
        }
    }
    for (const building of state.buildings) {
        const plot = plots.get(building.key);
        if (!plot) throw new Error(`version ${state.version}: building ${building.name} has no plot`);
        const outside = turf.difference(feature(building.geometry), feature(plot.geometry));
        const outsideM2 = outside ? turf.area(outside) : 0;
        if (outsideM2 > MAX_OUTSIDE_PLOT_M2) throw new Error(`version ${state.version}: building ${building.name} leaves its plot by ${outsideM2.toFixed(3)} m²`);
    }
}

/**
 * The plan at a version: 1 is the UPU as drawn, 2 adds the cadastral boundary, 3 (current) fits the
 * streets to their lanes.
 * @returns {Promise<{ version, layouts: [{ key, index, pool, plots: [{ key, name, kind, geometry }] }],
 *   roads: [{ key, title, streets, definition }], buildings: [{ key, name, pp, floors, areaM2, geometry,
 *   trimmedM2 }], parks: [{ key, name, kind, areaM2, geometry }] }>}
 */
export async function borovjeState(version = CURRENT_VERSION) {
    if (!Number.isInteger(version) || version < 1 || version > CURRENT_VERSION) {
        throw new Error(`UPU Borovje has versions 1 to ${CURRENT_VERSION}, not ${version}`);
    }
    const state = await baseState();
    for (let next = 2; next <= version; next += 1) applyCorrection(state, await data(CORRECTIONS[next]), next);
    checkState(state);
    return state;
}

// ---- design records ------------------------------------------------------------------------------------

function roadDesign(road) {
    const lengthM = Math.round(road.streets.reduce((sum, item) => sum + Number(item.properties?.length_m || 0), 0));
    return {
        key: road.key,
        record: {
            goal: 'road-track',
            title: road.title,
            description: `Planirana ulična mreža (${lengthM} m osi). Osi su izvedene iz kartografskog`
                + ' prikaza 2a. Prometni i komunikacijski sustav, UPU Borovje – zona jug'
                + ' (prijedlog plana za javnu raspravu, 2026).',
            author: AUTHOR,
            city: CITY,
            createdAt: PLAN_DATE,
            // A design has a site or a geometry of its own: a street's is its land.
            geometry: structuredClone(road.definition.polygon),
            roadProposal: { definition: structuredClone(road.definition), isCorridor: true }
        }
    };
}

// A layout of the plan's plots, drawn from its GeoJSON; the plots' names travel in the description
// only, in plot order (a parcel layout's plots are geometry).
function layoutDesign(layout) {
    return {
        key: layout.key,
        record: {
            goal: 'parcel-layout',
            title: `UPU Borovje – nova parcelacija – blok ${layout.index + 1}/${LAYOUT_KEYS.length}`,
            description: `Nova parcelacija povezanog bloka ${layout.index + 1} od ${LAYOUT_KEYS.length}; čestice redom: `
                + `${layout.plots.map(plot => plot.name).join(', ')}. Ulična mreža odvaja blok od ostalih dijelova obuhvata,`
                + ' pa je svaki od tri nepovezana bloka zaseban raspored čestica.',
            author: AUTHOR,
            city: CITY,
            createdAt: PLAN_DATE,
            site: structuredClone(layout.pool),
            parcelLayout: {
                algorithm: 'manual',
                generatedAt: PLAN_DATE,
                pool: structuredClone(layout.pool),
                totalArea: round1(turf.area(feature(layout.pool))),
                plots: layout.plots.map(plot => ({ geometry: structuredClone(plot.geometry), area: round1(turf.area(feature(plot.geometry))), source: 'geojson' }))
            }
        }
    };
}

// A building is content on its plot (goal 'buildings'): a freeform 'single' would take ground of its
// own and cut the plot a second time. The typology stays single for the geometry editor.
// The slab is drawn as sheet 4 draws it: the whole traced envelope (površina za smještaj zgrade) at the
// plan's etažnost, inside its plot. At full height that is more floor area than kisn × the plot allows
// on every plot; the description states both. The rest of the plot is green ground: the plan's plots
// are landscaped around the slabs, and the old ground and trees on them do not stay.
function buildingDesign(building, plot) {
    const rule = PP_RULES[building.pp] || {};
    const height = Math.round(building.floors * FLOOR_HEIGHT_M * 10) / 10;
    if (building.geometry.type !== 'Polygon') throw new Error(`${building.name}: the fitted footprint is not one polygon`);
    const footprintM2 = Math.round(turf.area(feature(building.geometry)));
    const limitM2 = rule.kisn ? Math.round(rule.kisn * turf.area(feature(plot.geometry))) : null;
    return {
        key: building.key,
        record: {
            goal: 'buildings',
            title: `UPU Borovje – zgrada ${building.name} [${building.pp}]`,
            description: `Kazeta ${building.name}, pravilo provedbe [${building.pp}]: ${rule.etaznost}`
                + ` (${building.floors} nadzemnih etaža${rule.kisn ? `, kisn ${rule.kisn}` : ''}),`
                + ` Tlocrt je cijela površina za smještaj zgrade (${footprintM2} m²),`
                + ` nadzemna bruto površina ${footprintM2 * building.floors} m²`
                + (limitM2 ? ` (kisn × površina čestice dopušta ${limitM2} m²).` : '.')
                + ' Ostatak građevne čestice je zelena površina.'
                + ' Izvedeno iz kartografskog prikaza 4. Način i uvjeti gradnje,'
                + ' UPU Borovje – zona jug (prijedlog plana za javnu raspravu, 2026).',
            author: AUTHOR,
            city: CITY,
            createdAt: PLAN_DATE,
            geometry: {
                buildings: [{
                    type: 'Feature',
                    properties: { type: 'proposedBuildingSingle', height, rotation: 0, block: `UPU Borovje ${building.name}` },
                    geometry: structuredClone(building.geometry)
                }],
                surroundings: { treatment: 'green', polygon: structuredClone(plot.geometry) }
            },
            buildingProposal: { typologyType: 'single', parameters: { height, floors: building.floors, typology: 'single', rotation: 0 } }
        }
    };
}

function parkDesign(park) {
    const isRecreation = park.kind === 'R2';
    const title = isRecreation ? `UPU Borovje – rekreacija ${park.name} (otvorena igrališta)` : `UPU Borovje – javni park ${park.name}`;
    return {
        key: park.key,
        record: {
            goal: 'park',
            title,
            description: (isRecreation
                ? `Zona sportsko-rekreacijske namjene R2 (${park.areaM2} m²): otvoreni sportski tereni i igrališta.`
                : `Javna zelena površina – park Z1 (${park.areaM2} m²), uključuje dječja igrališta prema odredbama.`)
                + ' Izvedeno iz kartografskog prikaza 1. Korištenje i namjena površina,'
                + ' UPU Borovje – zona jug (prijedlog plana za javnu raspravu, 2026).',
            author: AUTHOR,
            city: CITY,
            createdAt: PLAN_DATE,
            geometry: structuredClone(park.geometry),
            structureProposal: { kind: 'park', geometry: structuredClone(park.geometry), blockName: `UPU Borovje ${park.name}` }
        }
    };
}

// The strip between a plot's drawn edge and a street's lanes is a plot of its own (version 3); what it
// is used for is this design on it, as a park is on its plot: paved open space with no furniture, the
// pavement beside the street.
function pavementDesign(strip) {
    const areaM2 = Math.round(turf.area(feature(strip.geometry)));
    return {
        key: strip.key,
        record: {
            goal: 'square',
            title: `UPU Borovje – pločnik, ${strip.name.toLowerCase()}`,
            description: `${strip.name} (${areaM2} m²): pojas između građevne čestice i kolnika, popločen kao pločnik uz ulicu.`
                + ' Plan ga crta kao dio ulične površine; ovdje je zasebna čestica nove parcelacije.',
            author: AUTHOR,
            city: CITY,
            createdAt: PLAN_DATE,
            geometry: structuredClone(strip.geometry),
            structureProposal: {
                kind: 'square', geometry: structuredClone(strip.geometry), blockName: `UPU Borovje ${strip.name}`,
                decorationDesign: { fountains: [], trees: [], benches: [], stalls: [], statues: [], lamps: [], version: 2 }
            }
        }
    };
}

// ---- "Borovje – urbani blokovi" ---------------------------------------------------------------------------
// The alternative on the same ground (urban-blocks.mjs computes it into data/urban-blocks.json): the
// plan's collector with a grid of streets, four closed perimeter blocks cut into one lot per building,
// three parks and a corner square.

const blocksRecord = fields => ({ author: BLOCKS_AUTHOR, city: CITY, createdAt: BLOCKS_DATE, ...fields });
const SOURCE_NOTE = ' Alternativa planu UPU Borovje – zona jug na istom zemljištu.';

function blocksRoadDesign(road) {
    return {
        key: road.key,
        record: blocksRecord({
            goal: 'road-track',
            title: 'Borovje – urbani blokovi: ulice',
            description: 'Sabirna ulica kako je crta službeni plan i mreža od pet ulica širine 12 m, usporednih i okomitih na Ulicu Bože i Nikole Bionde,'
                + ' koje zemljište dijele na četiri bloka i tri parka. Druga poprečna ulica nastavlja Ulicu Zdeslava Turića, kojom i plan ulazi u obuhvat.' + SOURCE_NOTE,
            // A design has a site or a geometry of its own: a street's is its land.
            geometry: structuredClone(road.definition.polygon),
            roadProposal: { definition: structuredClone(road.definition), isCorridor: true }
        })
    };
}

// One layout per block: its lots, geometry only. The existing lots on Ulica Bože i Nikole Bionde are their parcels as registered.
function blockLayoutDesign(block) {
    const kept = block.lots.filter(lot => lot.parcel);
    return {
        key: `${block.key}-parcelacija`,
        record: blocksRecord({
            goal: 'parcel-layout',
            title: `Borovje – urbani blokovi: ${block.name}, čestice`,
            description: `${block.name}: ${block.lots.length} čestica, jedna po zgradi. Svaka čestica ide od ulice do sredine bloka,`
                + ' pa je dvorište podijeljeno među česticama.'
                + (kept.length ? ` Postojeće čestice uz Ulicu Bože i Nikole Bionde (${kept.map(lot => lot.parcel).join(', ')}) ostaju u svojim međama i dio su bloka.` : '')
                + SOURCE_NOTE,
            site: structuredClone(block.pool),
            parcelLayout: {
                algorithm: 'manual',
                generatedAt: BLOCKS_DATE,
                pool: structuredClone(block.pool),
                totalArea: round1(turf.area(feature(block.pool))),
                plots: block.lots.map(lot => ({ geometry: structuredClone(lot.geometry), area: round1(turf.area(feature(lot.geometry))), source: 'geojson' }))
            }
        })
    };
}

// The buildings of a block's lots, one per lot: its part of the ring along the block's edge. Content on
// the lots (goal 'buildings'), as the official plan's slabs are; the rest of each lot is its yard.
function blockBuildingsDesign(block, lots, { key, title, lead }) {
    if (!lots.length) return null;
    const floorsOf = [...new Set(lots.map(lot => lot.floors))].sort((a, b) => a - b);
    const footprintM2 = Math.round(lots.reduce((sum, lot) => sum + lot.buildingM2, 0));
    const floorAreaM2 = Math.round(lots.reduce((sum, lot) => sum + lot.buildingM2 * lot.floors, 0));
    const tallest = Math.max(...floorsOf);
    const yard = lots.map(lot => feature(lot.geometry)).reduce((union, next) => (union ? turf.union(union, next) : next), null).geometry;
    return {
        key,
        record: blocksRecord({
            goal: 'buildings',
            title,
            description: `${lead} ${lots.length} zgrada, svaka na svojoj čestici, u nizu dubine 13 m uz rub bloka oko zatvorenog dvorišta. `
                + `${floorsOf.map(floors => `P+${floors - 1}`).join(' i ')}, tlocrt ${footprintM2} m², oko ${floorAreaM2} m² GBP. Ostatak čestica je dvorište.` + SOURCE_NOTE,
            geometry: {
                buildings: lots.map(lot => ({
                    type: 'Feature',
                    geometry: structuredClone(lot.building),
                    properties: { type: 'proposedBuildingSingle', block: `Borovje ${block.name}`, height: lot.floors * FLOOR_HEIGHT_M, levels: lot.floors, rotation: 0 }
                })),
                ...(yard.type === 'Polygon' ? { surroundings: { treatment: 'green', polygon: yard } } : {})
            },
            buildingProposal: { typologyType: 'single', blockName: `Borovje ${block.name}`,
                parameters: { floors: tallest, height: tallest * FLOOR_HEIGHT_M, rotation: 0, typology: 'single' } }
        })
    };
}

function blocksSpaceDesign(space, kind) {
    return {
        key: space.key,
        record: blocksRecord({
            goal: kind,
            title: `Borovje – urbani blokovi: ${space.name[0].toLowerCase()}${space.name.slice(1)}`,
            description: (kind === 'park' ? `${space.name} (${Math.round(space.m2)} m²), javna zelena površina.` : `${space.name} (${Math.round(space.m2)} m²), popločeni trg gdje sabirna ulica izlazi na Ulicu I. gardijske brigade Tigrovi.`) + SOURCE_NOTE,
            geometry: structuredClone(space.geometry),
            structureProposal: { kind, geometry: structuredClone(space.geometry), blockName: `Borovje ${space.name}` }
        })
    };
}

function urbanBlockDesigns(layout) {
    const designs = [blocksRoadDesign(layout.road), ...layout.blocks.map(blockLayoutDesign)];
    for (const block of layout.blocks) {
        const built = block.lots.filter(lot => !lot.parcel);
        const kept = block.lots.filter(lot => lot.parcel);
        designs.push(blockBuildingsDesign(block, built, { key: `${block.key}-zgrade`, title: `Borovje – urbani blokovi: ${block.name}, zgrade`, lead: `${block.name}:` }));
        // The existing lots are private: what may be built on them is a design of its own.
        designs.push(blockBuildingsDesign(block, kept, { key: `${block.key}-postojece-cestice`, title: `Borovje – urbani blokovi: ${block.name}, postojeće čestice`,
            lead: `Postojeće čestice uz Ulicu Bože i Nikole Bionde (${kept.map(lot => lot.parcel).join(', ')}) dio su bloka i smiju se nadograditi:` }));
    }
    designs.push(...layout.parks.map(park => blocksSpaceDesign(park, 'park')), ...layout.squares.map(square => blocksSpaceDesign(square, 'square')));
    const lots = layout.blocks.flatMap(block => block.lots);
    return {
        designs: designs.filter(Boolean),
        total: {
            buildings: lots.length,
            footprintM2: Math.round(lots.reduce((sum, lot) => sum + lot.buildingM2, 0)),
            floorAreaM2: layout.floorAreaM2.newBuildings + layout.floorAreaM2.existingLots,
            newFloorAreaM2: layout.floorAreaM2.newBuildings,
            officialFloorAreaM2: layout.floorAreaM2.officialPlan,
            parkM2: layout.groundM2.parks
        }
    };
}

// ---- plans ----------------------------------------------------------------------------------------------

/** The official plan at the current version: two streets, three parcel layouts, eleven buildings, six parks. */
export async function officialPlan() {
    const state = await borovjeState();
    return {
        key: PLAN_KEYS.official,
        title: 'UPU Borovje – zona jug',
        author: AUTHOR,
        city: CITY,
        // The imported Croatian cadastre in the app database, as the app binds a Zagreb design.
        parcelSourceId: 'oss-wfs',
        groundFile: groundFile(PLAN_KEYS.official),
        designs: [
            ...state.roads.map(roadDesign),
            ...state.layouts.map(layoutDesign),
            ...state.buildings.map(building => buildingDesign(building, plotOf(state, building.key))),
            ...state.parks.map(parkDesign),
            ...state.layouts.flatMap(layout => layout.plots).filter(plot => plot.kind === 'strip').map(pavementDesign)
        ]
    };
}

function plotOf(state, key) {
    const plot = state.layouts.flatMap(layout => layout.plots).find(item => item.key === key);
    if (!plot) throw new Error(`building ${key} has no plot`);
    return plot;
}

/** The urban-blocks alternative: its own streets, blocks, lots, buildings, parks and square on the same ground. */
export async function urbanBlocksPlan() {
    const blocks = urbanBlockDesigns(await data('urban-blocks.json'));
    return {
        key: PLAN_KEYS.urbanBlocks,
        title: 'Borovje – urbani blokovi',
        author: BLOCKS_AUTHOR,
        city: CITY,
        // The imported Croatian cadastre in the app database, as the app binds a Zagreb design.
        parcelSourceId: 'oss-wfs',
        groundFile: groundFile(PLAN_KEYS.urbanBlocks),
        blocks: blocks.total,
        designs: blocks.designs
    };
}
