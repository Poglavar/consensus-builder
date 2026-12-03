// Street league: the streets of an area estimate (scripts/area-estimate.mjs) ranked as street vote candidates.
// A candidate is a street of houses where the street code would let the households add floor area: each is told
// with what the check found (houses clear, possible, needing a neighbour's waiver, excluded), what is still
// unknown, the floor area and homes added and what that is worth per house. Pure: scripts/street-league.mjs reads
// the estimate's files and the city's prices and calls these.
import { DESIGN_DETAILS, homesIn } from './estimate.js';

const finite = value => typeof value === 'number' && Number.isFinite(value);

// What counts as a street of houses, and how small a street is still worth a vote. Stated in every league.
export const DEFAULTS = Object.freeze({ houseMinM2: 35, houseMaxM2: 300, minHouses: 10, minHouseShare: 0.8 });
// OpenStreetMap building values that are dwelling houses; 'yes' and a missing value are decided by the footprint.
const HOUSE_TAGS = new Set(['house', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'residential']);

// A mapped building that is a house (or a pair of semi-detached houses mapped as one): its footprint is a house's,
// its tag, where the cell kept one, is a house's or says nothing, and the homes a building register describes in
// it (`dwellings`: the building facts' { homes, kinds }, from the energy certificates) are not mostly flats or
// maisonettes. A building with no such homes on record is judged by its footprint and tag alone.
export function houseLike({ footprintM2, building = null, dwellings = null }, options = {}) {
    const opts = { ...DEFAULTS, ...options };
    if (!finite(footprintM2) || footprintM2 < opts.houseMinM2 || footprintM2 > opts.houseMaxM2) return false;
    if (!(building === null || building === undefined || building === 'yes' || HOUSE_TAGS.has(building))) return false;
    const flats = (dwellings?.kinds?.flat || 0) + (dwellings?.kinds?.maisonette || 0);
    return !(finite(dwellings?.homes) && dwellings.homes > 0 && flats * 2 > dwellings.homes);
}

// Whose plots a waivable test protects: 'other' when its light plane rises from the plots of other streets (their
// owners are outside the vote, and may waive it for consideration), else 'beside' (the plots beside the building,
// as a rule on the same street).
function protects(set, id) {
    const fact = set.tests.find(test => test.id === id)?.fact || '';
    return fact.startsWith('plane_') && set.planes?.[fact.slice('plane_'.length)]?.from === 'otherStreetPlots' ? 'other' : 'beside';
}
// One checked building's standing under the code: 'excluded' (a test fails that takes it out of what a street vote
// may change), 'breaks' (another fails that no one can waive), 'waiver' (it fails a test only owners on other
// streets may waive), 'beside' (it fails only tests the neighbour beside it may waive), 'possible' (nothing fails,
// a fact is unknown) or 'clear'. The designer's own choices (DESIGN_DETAILS) are taken as met.
export function standingOf(set, building) {
    const failing = building.failing || [];
    const effect = id => set.tests.find(test => test.id === id)?.effect || null;
    if (failing.some(id => effect(id) === 'excluded')) return 'excluded';
    if (failing.some(id => effect(id) !== 'waivable')) return 'breaks';
    if (failing.length) return failing.some(id => protects(set, id) === 'other') ? 'waiver' : 'beside';
    return (building.unknown || []).some(id => !DESIGN_DETAILS.includes(id)) ? 'possible' : 'clear';
}

// The plots a building's waivable failures name, by whose they are (protects). The estimate keeps each failing
// test as JSON text cut at 400 characters, its plots last: every plot id kept whole counts, and `cut` says the
// list may be longer.
const WHY_LIMIT = 400;
function protectedPlots(set, building) {
    const plots = { other: [], beside: [] };
    let cut = false;
    for (const text of building.why || []) {
        const start = text.indexOf('"parcels":['), id = /"id":"([^"]+)"/.exec(text)?.[1];
        if (start < 0 || !id) continue;
        if (text.length >= WHY_LIMIT) cut = true;
        for (const match of text.slice(start + '"parcels":['.length).matchAll(/"((?:[^"\\]|\\.)*)"/g)) plots[protects(set, id)].push(match[1]);
    }
    return { ...plots, cut };
}

// The homes of each small area by when they were built, from the rows of the Valuation Office Agency's council
// tax stock by build period (CTSOP4.1: one row an area and tax band; the 'All' band of the MSOA rows is read).
// → Map area code → { before1919, dated }: homes built before 1919 and homes with a known period. A count the
// source withholds as under five ('-') is taken as nought, which moves a neighbourhood's share by a hair.
export function buildPeriods(rows) {
    const count = text => (/^\d+$/.test(String(text ?? '').trim()) ? Number(text) : 0);
    const out = new Map();
    for (const row of rows || []) {
        if (row.geography !== 'MSOA' || row.band !== 'All') continue;
        const before1919 = count(row.bp_pre_1900) + count(row.bp_1900_1918);
        out.set(row.ecode, { before1919, dated: Math.max(before1919, count(row.all_properties) - count(row.bp_unkw)) });
    }
    return out;
}
// The share of homes built before 1919 in the small areas a street's storey cap was read from (those within the
// code's reach of it): how old its neighbourhood is, where no source dates the houses themselves. Null when the
// periods are not given or none of the areas is in them.
function neighbourhoodAge(areas, periods) {
    if (!periods) return null;
    const found = (areas || []).map(area => periods.get(area.code)).filter(Boolean);
    const dated = found.reduce((sum, area) => sum + area.dated, 0);
    return dated > 0 ? { before1919Share: found.reduce((sum, area) => sum + area.before1919, 0) / dated, homes: dated } : null;
}

const metres = ([lng0, lat0]) => ([lng, lat]) => [(lng - lng0) * 111320 * Math.cos(lat0 * Math.PI / 180), (lat - lat0) * 110540];
function lengthOf(line) {
    if (!line?.length) return 0;
    const pts = line.map(metres(line[0]));
    let total = 0;
    for (let i = 0; i + 1 < pts.length; i++) total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    return total;
}

/**
 * One street as a candidate. `unit`: a street of the estimate (estimate.js streetUnits). `result`: its check as
 * the estimate keeps it ({ cap, walls, historic, buildings: [{ id, failing, unknown, why, addedM2, assumedAddedM2,
 * walls }] }), or null when the estimate has not checked this street. `rows`: Map building id → the estimate's cell
 * row ({ at, built, existingHeightM, building, contract }). `priceOf(addedM2, at)` → { value, totalCost, profit } at
 * the city's prices there, or null. Floor area counts only on houses the vote could change (clear, possible, or
 * needing a neighbour beside or a waiver); a house of unknown height counts at the estimate's stated assumption
 * (`assumedM2`). `otherStreetPlots`: the plots on other streets whose owners would have to waive a light plane;
 * `besidePlots`: the plots beside a house whose owners would have to agree to it (each at least that many when
 * `plotsAtLeast`).
 * `periods` (buildPeriods), when given, adds `neighbourhood`: the share of homes built before 1919 around it.
 * `dropped` says why a street is not a candidate, else null.
 */
export function candidateOf({ unit, result, rows, set, priceOf, periods = null, options = {} }) {
    const opts = { ...DEFAULTS, ...options };
    const longest = unit.lines.slice().sort((a, b) => lengthOf(b) - lengthOf(a))[0] || [];
    const base = { id: unit.id, name: unit.name, wayIds: unit.wayIds, at: longest[Math.floor(longest.length / 2)] || null,
        lengthM: Math.round(unit.lines.reduce((sum, line) => sum + lengthOf(line), 0)) };
    if (!result) return { ...base, checked: false, dropped: 'unchecked' };
    const buildings = result.buildings || [];
    const houses = buildings.filter(building => {
        const row = rows.get(building.id);
        return houseLike({ footprintM2: row?.contract?.facts?.footprint_m2?.value ?? null, building: row?.building, dwellings: row?.contract?.facts?.dwellings?.value ?? null }, opts);
    });
    const standing = { clear: 0, possible: 0, beside: 0, waiver: 0, excluded: 0, breaks: 0 };
    const failing = {}, unknown = {}, otherPlots = new Set(), besidePlots = new Set();
    let plotsCut = false;
    let addedM2 = 0, assumedM2 = 0, value = 0, totalCost = 0, profit = 0, priced = 0, changeable = 0, datesKnown = 0, heightsKnown = 0, storeys = 0;
    for (const house of houses) {
        const row = rows.get(house.id);
        if (row?.built) datesKnown++;
        if (finite(row?.existingHeightM)) heightsKnown++;
        const stands = standingOf(set, house);
        standing[stands]++;
        for (const id of house.failing || []) failing[id] = (failing[id] || 0) + 1;
        for (const id of house.unknown || []) if (!DESIGN_DETAILS.includes(id)) unknown[id] = (unknown[id] || 0) + 1;
        if (stands === 'excluded' || stands === 'breaks') continue;
        changeable++;
        if (stands === 'waiver' || stands === 'beside') {
            const named = protectedPlots(set, house);
            for (const plot of named.other) otherPlots.add(plot);
            for (const plot of named.beside) besidePlots.add(plot);
            plotsCut = plotsCut || named.cut;
        }
        if (finite(house.walls)) storeys = Math.max(storeys, house.walls);
        const measured = finite(house.addedM2) ? house.addedM2 : null;
        const added = measured ?? (finite(house.assumedAddedM2) ? house.assumedAddedM2 : 0);
        addedM2 += added;
        if (measured === null) assumedM2 += added;
        const money = added > 0 && row?.at ? priceOf(added, row.at) : null;
        if (money && finite(money.profit)) { value += money.value; totalCost += money.totalCost; profit += money.profit; priced++; }
    }
    const cap = result.cap?.value ?? null;
    const candidate = { ...base, checked: true, buildings: buildings.length, houses: houses.length, changeable,
        cap, capBound: result.cap?.bound ?? null, capArea: result.cap?.lowest?.name ?? null, storeys: storeys || null,
        historic: result.historic ? { value: result.historic.value, reason: result.historic.reason ?? null,
            before1918: result.historic.before1918 ?? null, unknownDates: result.historic.unknownDates ?? null } : null,
        neighbourhood: neighbourhoodAge(result.cap?.areas, periods),
        standing, failing, unknown, otherStreetPlots: otherPlots.size, besidePlots: besidePlots.size, plotsAtLeast: plotsCut, facts: { datesKnown, heightsKnown },
        addedM2: Math.round(addedM2), assumedM2: Math.round(assumedM2), homes: homesIn(addedM2),
        value: Math.round(value), totalCost: Math.round(totalCost), profit: Math.round(profit),
        profitPerHouse: changeable && priced ? Math.round(profit / changeable) : null };
    const dropped = houses.length < opts.minHouses ? 'too-few-houses'
        : houses.length / buildings.length < opts.minHouseShare ? 'mostly-not-houses'
            : !changeable ? 'nothing-changeable'
                : !(addedM2 > 0) ? 'nothing-to-add'
                    : !priced ? 'no-prices' : null;
    return { ...candidate, dropped };
}

// The league: the candidates by what each changeable house stands to gain, most first (then by homes added), and
// the streets left out counted by reason.
export function rank(candidates) {
    const kept = candidates.filter(candidate => !candidate.dropped)
        .sort((a, b) => b.profitPerHouse - a.profitPerHouse || b.homes - a.homes || a.id.localeCompare(b.id));
    const dropped = {};
    for (const candidate of candidates) if (candidate.dropped) dropped[candidate.dropped] = (dropped[candidate.dropped] || 0) + 1;
    return { streets: kept, dropped };
}

const CSV_COLUMNS = [['street', c => c.id], ['lat', c => c.at?.[1]?.toFixed(6) ?? ''], ['lng', c => c.at?.[0]?.toFixed(6) ?? ''],
    ['houses', c => c.houses], ['changeable', c => c.changeable], ['storey_cap', c => c.cap ?? ''], ['storeys_checked', c => c.storeys ?? ''],
    ['clear', c => c.standing.clear], ['possible', c => c.standing.possible], ['need_neighbour_beside', c => c.standing.beside],
    ['need_other_street_waiver', c => c.standing.waiver], ['excluded', c => c.standing.excluded], ['breaks_code', c => c.standing.breaks],
    ['other_street_plots', c => c.otherStreetPlots],
    ['dates_known', c => c.facts.datesKnown], ['heights_known', c => c.facts.heightsKnown],
    ['neighbourhood_pre1919_share', c => (c.neighbourhood ? c.neighbourhood.before1919Share.toFixed(3) : '')],
    ['added_m2', c => c.addedM2], ['of_which_assumed_m2', c => c.assumedM2], ['homes', c => c.homes],
    ['value', c => c.value], ['cost', c => c.totalCost], ['profit', c => c.profit], ['profit_per_house', c => c.profitPerHouse]];
const cell = value => (/[",\n]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value));
// The league as CSV, one street a row.
export function leagueCsv(streets) {
    return [CSV_COLUMNS.map(([name]) => name).join(','), ...streets.map(c => CSV_COLUMNS.map(([, read]) => cell(read(c))).join(','))].join('\n') + '\n';
}
