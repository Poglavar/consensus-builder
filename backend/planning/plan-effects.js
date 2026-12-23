// What a published plan changes on the ground, for a consumer that runs it through time (the transit
// planner): each new building with its homes, people, jobs and months of work, the plots and public
// land the plan lays out, and the existing buildings it clears with the people and jobs in them.
// Counting is Plan stats' (plan-yield.js), clearing is the map's (demolition-derive.js) and the
// months are the simulated build-out's (buildout-simulation.js) wherever the plan states none.
import { createRequire } from 'node:module';
import { appTurf as turf } from '../agents/mcp-geometry.js';
import { footprintParts } from '../proposals/footprint.js';
import { ASSUMPTIONS as LAND_ASSUMPTIONS, landValues, publicWorksEur } from './plan-land-value.js';
const require = createRequire(import.meta.url);
const PlanYield = require('../../frontend/js/proposals/plan-yield.js');
const Demolition = require('../../frontend/js/proposals/demolition-prefetch.js');
const DemolitionDerive = require('../../frontend/js/demolition-derive.js');
const { normalizeGoalKey } = require('../../frontend/js/proposals/apply/route.js');
const Simulation = require('../../frontend/js/buildout-simulation.js');
const Schedule = require('../../frontend/js/buildout-schedule.js');

const SIMULATION_ORIGIN = '2026-01';
const CROATIAN_SOURCES = new Set(['hr-cadastre', 'oss-wfs']);

function siteOf(content) {
    if (content.site) return content.site;
    const parts = footprintParts(content);
    if (parts.invalid || parts.approximate || !parts.polygons.length) return null;
    return parts.polygons.reduce((out, shape) => (out ? turf.union(out, turf.feature(shape)) : turf.feature(shape)), null).geometry;
}

// The land each design takes from the existing buildings, as the map and ugt_compare read it.
export function takersOf(designs) {
    return designs.map(({ cid, content }) => {
        const region = content.roadProposal ? siteOf(content) : Demolition.demolitionRegionOf(content, { normalizeGoalKey });
        if (!region) return null;
        const definition = content.roadProposal?.definition;
        return { proposalId: cid, region, tunnels: definition ? DemolitionDerive.tunnelRegionsOf(definition) : [],
            ...(!content.roadProposal && Demolition.extendsExisting(content) ? { extending: true } : {}) };
    }).filter(Boolean);
}

// Months after the plan begins at which each site starts and finishes. The plan's own windows count
// from its first dated month; a site without one draws from the plan's own seed, so a plan always
// builds up the same way.
function timingOf(plan, sites) {
    const range = Schedule.range(plan.content.schedule);
    const origin = Schedule.monthIndex(range?.start || SIMULATION_ORIGIN);
    const drawn = Simulation.simulate(sites, { seed: plan.cid, start: Schedule.monthOf(origin) });
    return site => {
        const window = plan.content.schedule?.[site.cid] || drawn[site.key];
        return { startMonth: Schedule.monthIndex(window.start) - origin, endMonth: Schedule.monthIndex(window.end) - origin + 1 };
    };
}

function newBuildings(designs) {
    return designs.flatMap(({ cid, content }) => PlanYield.buildingFeaturesOf(content).map((feature, index, all) => {
        const measured = PlanYield.measureBuilding(feature, content.buildingProposal, {}, all);
        const one = { ...content, geometry: { ...content.geometry, buildings: [feature] } };
        // An extended building adds only what it did not already hold.
        const added = measured.gfaM2 === null || (measured.extended && measured.keptGfaM2 === null) ? null
            : measured.gfaM2 - (measured.keptGfaM2 || 0);
        const total = PlanYield.planYield([one]).total;
        const share = added === null || !(measured.gfaM2 > 0) ? 0 : added / measured.gfaM2;
        const whole = value => (added === null ? null : Math.round(value * share));
        return { key: `${cid}#${index}`, cid, geometry: feature.geometry, floors: measured.floors, floorAreaM2: added === null ? null : Math.round(added),
            housingFloorAreaM2: whole(total.housingFloorAreaM2), homes: whole(total.apartments), people: whole(total.people), jobs: whole(total.jobs) };
    }));
}

const overlapM2 = (a, b) => {
    const shared = turf.booleanIntersects(a, b) ? turf.intersect(turf.feature(a), turf.feature(b)) : null;
    return shared ? turf.area(shared) : 0;
};

// The plots the plan lays out, and the site of a building design that lays out none: every building
// stands on the plot that holds most of it.
export function plotsOf(designs, buildings) {
    const plot = (key, cid, geometry) => ({ key, cid, geometry, areaM2: Math.round(turf.area(turf.feature(geometry))) });
    const plots = designs.flatMap(({ cid, content }) => (content.parcelLayout?.plots || []).map((one, index) => plot(`${cid}#${index}`, cid, one.geometry)));
    const place = building => plots.map(one => ({ key: one.key, area: overlapM2(building.geometry, one.geometry) }))
        .reduce((best, one) => (one.area > best.area ? one : best), { key: null, area: 0 }).key;
    const plotKeys = new Map(buildings.map(building => [building.key, place(building)]));
    for (const { cid, content } of designs) {
        const loose = buildings.filter(building => building.cid === cid && !plotKeys.get(building.key));
        const site = loose.length ? siteOf(content) : null;
        if (!site) continue;
        plots.push(plot(`${cid}#site`, cid, site));
        for (const building of loose) plotKeys.set(building.key, `${cid}#site`);
    }
    return { plots, plotKeys };
}

// What the city buys for each street, park and square: the private parcels under it, and the private
// buildings the plan clears there, each at the share of its footprint the piece takes.
async function purchasesUnder(pieces, cleared, stock, purchase) {
    if (!pieces.length) return [];
    const footprints = new Map(stock.map(building => [String(building.id), building.geometry]));
    const taken = pieces.flatMap((piece, index) => cleared.map(({ key, geometry }) => ({ index, key, areaM2: overlapM2(geometry, piece.geometry) }))
        .filter(({ areaM2 }) => areaM2 > 1));
    const ids = [...new Set(taken.map(({ key }) => Number(key)))];
    const [land, buildings] = await Promise.all([purchase.land(pieces), ids.length ? purchase.buildings(ids) : []]);
    const values = new Map(buildings.map(row => [String(row.id), row]));
    const parcels = pieces.map(() => new Map());
    const parcel = (index, id) => {
        if (!parcels[index].has(id)) parcels[index].set(id, { parcelId: id, areaM2: 0, landEur: 0, buildingsEur: 0 });
        return parcels[index].get(id);
    };
    for (const row of land) Object.assign(parcel(row.n - 1, row.parcel_id), { areaM2: Math.round(row.area_m2), landEur: Math.round(row.land_eur) });
    for (const { index, key, areaM2 } of taken) {
        const value = values.get(key);
        if (value) parcel(index, value.parcel_id).buildingsEur += Math.round(value.value_eur * Math.min(1, areaM2 / turf.area(turf.feature(footprints.get(key)))));
    }
    return parcels.map(rows => [...rows.values()]);
}

/**
 * plan: { cid, content }, designs: [{ cid, content }] in plan order, stock: the existing buildings
 * under the plan ([{ id, geometry, residents, jobs }]), or null where no residents and jobs per
 * building are known. landOf(plots) resolves to plan-land-value.js landUnder's rows and prices, and
 * purchase = { land(pieces), buildings(ids) } to its privateLandUnder's and privateBuildingValues' rows.
 */
export async function planEffects({ plan, designs, stock, landOf = null, purchase = null }) {
    const measured = newBuildings(designs);
    const { plots, plotKeys } = plotsOf(designs, measured);
    const buildings = measured.map(building => ({ ...building, plotKey: plotKeys.get(building.key) }));
    const land = landOf && plots.length ? landValues({ plots, buildings, ...await landOf(plots) }) : null;
    const sites = designs.flatMap(({ cid }) => {
        const own = buildings.filter(building => building.cid === cid);
        return own.length ? own.map(({ key, floorAreaM2 }) => ({ key, cid, floorAreaM2 })) : [{ key: cid, cid, floorAreaM2: 0 }];
    });
    const timing = timingOf(plan, sites);
    const times = new Map(sites.map(site => [site.key, timing(site)]));
    const startOf = cid => Math.min(...sites.filter(site => site.cid === cid).map(site => times.get(site.key).startMonth));

    const laidOut = designs.flatMap(({ cid, content }) => {
        const kind = content.roadProposal ? 'road' : content.structureProposal?.kind;
        const geometry = kind ? (content.structureProposal?.geometry || siteOf(content)) : null;
        if (!geometry) return [];
        const areaM2 = Math.round(turf.area(turf.feature(geometry)));
        return [{ key: cid, cid, kind, geometry, areaM2, costEur: landOf ? publicWorksEur({ kind, areaM2 }) : null, ...times.get(cid) }];
    });

    let cleared = null;
    if (stock) {
        const byKey = new Map(stock.map(building => [String(building.id), building]));
        const { records, failures } = DemolitionDerive.derive({ takers: takersOf(designs),
            buildings: stock.map(building => ({ key: String(building.id), geometry: building.geometry })) }, turf);
        if (failures.length) throw failures[0].error;
        cleared = [...records].filter(([, record]) => !record.extended).map(([key, record]) => {
            const building = byKey.get(key);
            const share = record.demolishedPart ? turf.area(turf.feature(record.demolishedPart)) / turf.area(turf.feature(record.geometry)) : 1;
            return { key, geometry: record.demolishedPart || record.geometry, whole: !record.demolishedPart,
                people: Math.round(building.residents * share), jobs: Math.round(building.jobs * share),
                plotKeys: plots.filter(plot => overlapM2(plot.geometry, record.demolishedPart || record.geometry) > 1).map(plot => plot.key),
                startMonth: Math.min(...record.proposalIds.map(startOf)) };
        });
    }
    const purchases = purchase && await purchasesUnder(laidOut, cleared || [], stock || [], purchase);
    const publicLand = laidOut.map((piece, index) => ({ ...piece, purchases: purchases && purchases[index] }));
    const sum = (rows, field) => rows.reduce((total, row) => total + (row[field] || 0), 0);
    return {
        planCid: plan.cid, title: plan.content.title,
        timing: plan.content.schedule ? 'plan' : 'simulated',
        assumptions: { ...PlanYield.DEFAULTS, ...(landOf ? { land: LAND_ASSUMPTIONS } : {}) },
        buildings: buildings.map(building => ({ ...building, ...times.get(building.key) })),
        plots: plots.map(plot => ({ ...plot, land: land?.get(plot.key) || null })), publicLand, cleared,
        totals: { buildings: buildings.length, unmeasuredBuildings: buildings.filter(building => building.floorAreaM2 === null).length,
            floorAreaM2: sum(buildings, 'floorAreaM2'), homes: sum(buildings, 'homes'), people: sum(buildings, 'people'), jobs: sum(buildings, 'jobs'),
            clearedBuildings: cleared && cleared.filter(row => row.whole).length, cutBuildings: cleared && cleared.filter(row => !row.whole).length,
             clearedPeople: cleared && sum(cleared, 'people'), clearedJobs: cleared && sum(cleared, 'jobs'),
            months: Math.max(0, ...[...times.values()].map(time => time.endMonth)) }
    };
}

// The current cadastral buildings touching the plan's land with their stored residents and jobs
// (cadastre-data owns buildings.building_estimate). Null outside the Croatian cadastre.
const inCroatia = designs => designs.every(design => CROATIAN_SOURCES.has(design.binding?.parcelSource?.sourceId));

// Land values and city ownership are known for Zagreb alone.
export const landKnown = designs => inCroatia(designs) && designs.every(design => design.content.city === 'zagreb');

export async function stockUnder(pool, designs) {
    if (!inCroatia(designs)) return null;
    const regions = takersOf(designs).map(taker => taker.region);
    if (!regions.length) return [];
    const { rows } = await pool.query(`/* plan effects: stock */
        WITH land AS (
            SELECT ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(entry.value::text), 4326), 3765) AS geom
              FROM jsonb_array_elements($1::jsonb) AS entry(value)
        )
        SELECT DISTINCT ON (b.zgrada_id) b.zgrada_id AS id, ST_AsGeoJSON(ST_Transform(b.geom, 4326))::json AS geometry,
               coalesce(e.residents, 0)::float8 AS residents, coalesce(e.jobs, 0)::float8 AS jobs
          FROM public.dgu_building b
          JOIN land ON b.geom && land.geom AND ST_Intersects(b.geom, land.geom)
          LEFT JOIN buildings.building_estimate e ON e.zgrada_id = b.zgrada_id
         WHERE b.current = true`, [JSON.stringify(regions)]);
    return rows;
}
