#!/usr/bin/env node
// Street league: ranks the streets of a finished area estimate (scripts/area-estimate.mjs) as street vote
// candidates — streets of houses where the street code would let the households add floor area, by what each
// house stands to gain at the city's prices. Reads the estimate's own files; asks no source anything.
//
// Usage: node scripts/street-league.mjs --estimate <dir> [--build-periods <csv>] [--min-houses N] [--top N]

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { moneyOf } from '../agents/mcp-compare.js';
import { streetUnits, streetsOf, streetSlug, checkStands } from '../area-estimate/estimate.js';
import { DEFAULTS, buildPeriods, candidateOf, rank, leagueCsv } from '../area-estimate/street-league.js';

const require = createRequire(import.meta.url);
const Eligibility = require('../../frontend/js/planning/eligibility.js');

const ts = () => new Date().toISOString();
const log = msg => console.log(`[${ts()}] [street-league] ${msg}`);
const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const USAGE = `Usage: node scripts/street-league.mjs --estimate <dir> [options]
  --estimate DIR   a finished area estimate's folder (its cells/, streets/ and summary.json), e.g. tmp/area-estimate/havering
  --build-periods CSV  the Valuation Office Agency's council tax stock by build period (CTSOP4_1_<date>.csv, from
                   https://www.gov.uk/government/statistics/council-tax-stock-of-properties-2025): adds, per street,
                   the share of homes built before 1919 in the small areas around it
  --min-houses N   the fewest houses a street needs to be listed (default ${DEFAULTS.minHouses})
  --top N          how many streets to print (default 25); the files hold them all
  Writes league.json and league.csv into the estimate's folder. A house is a mapped building of
  ${DEFAULTS.houseMinM2}–${DEFAULTS.houseMaxM2} m² whose homes, where energy certificates name them, are not mostly flats;
  a street is listed when at least ${Math.round(DEFAULTS.minHouseShare * 100)}% of its buildings are houses.`;
if (args.includes('--help') || args.includes('-h') || !opt('--estimate')) {
    console.log(USAGE);
    process.exit(args.includes('--help') || args.includes('-h') ? 0 : 1);
}

const dir = path.resolve(opt('--estimate'));
const summary = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
if (!summary.strongSuburbs) throw new Error('This estimate did not run the Strong Suburbs street code (--rules strong-suburbs).');
const set = Eligibility.get('gb-strong-suburbs-street-code', '2021');
const options = { ...(opt('--min-houses') ? { minHouses: Number(opt('--min-houses')) } : {}) };

// One CSV line → its cells (quoted cells may hold commas: "Bristol, City of 001").
const csvCells = line => [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].slice(0, -1).map(m => (m[1].startsWith('"') ? m[1].slice(1, -1).replace(/""/g, '"') : m[1]));
function readBuildPeriods(file) {
    const lines = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
    const header = csvCells(lines[0]);
    for (const name of ['geography', 'ecode', 'band', 'bp_pre_1900', 'bp_1900_1918', 'bp_unkw', 'all_properties']) if (!header.includes(name)) throw new Error(`${file}: no column "${name}"`);
    return buildPeriods(lines.slice(1).filter(line => line.startsWith('"MSOA"')).map(line => Object.fromEntries(csvCells(line).map((value, i) => [header[i], value]))));
}
const periods = opt('--build-periods') ? readBuildPeriods(path.resolve(opt('--build-periods'))) : null;

const cells = fs.readdirSync(path.join(dir, 'cells')).filter(name => name.endsWith('.json')).map(name => JSON.parse(fs.readFileSync(path.join(dir, 'cells', name), 'utf8')));
const rows = new Map(cells.flatMap(cell => cell.rows).map(row => [row.id, row]));
// The streets some building of the area fronts, as the estimate groups them (a named way with none is no candidate).
const named = streetUnits(cells.flatMap(cell => cell.streets));
const fronted = streetsOf([...rows.values()].map(row => ({ type: 'Feature', id: row.id, geometry: row.footprint })), named);
const units = named.filter(unit => fronted.has(unit.id));
const priceOf = (addedM2, at) => {
    const money = moneyOf({ city: summary.city, floorAreaM2: addedM2, keptFloorAreaM2: 0, plots: [], at });
    return { value: money.value, totalCost: money.totalCost, profit: money.profit };
};
// A street's kept check counts only while it covers the very buildings that front the street now, at the heights
// and with the build dates they have now, under the design the estimate last tried (else: unchecked, until the
// estimate is run again).
const candidates = units.map(unit => {
    const file = path.join(dir, 'streets', `${streetSlug(unit.id)}.json`);
    const kept = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    return candidateOf({ unit, result: checkStands(kept, fronted.get(unit.id), id => rows.get(id), summary.strongSuburbs.design ?? null) ? kept : null, rows, set, priceOf, periods, options });
});
const league = rank(candidates);
const assumption = summary.strongSuburbsAssumed?.assumption || null;
const out = { city: summary.city, estimateGeneratedAt: summary.generatedAt, generatedAt: ts(), code: { id: set.id, version: set.version },
    options: { ...DEFAULTS, ...options }, heightAssumption: assumption, buildPeriods: periods ? path.basename(opt('--build-periods')) : null, streetsRead: units.length, listed: league.streets.length, dropped: league.dropped,
    streets: league.streets };
fs.writeFileSync(path.join(dir, 'league.json'), JSON.stringify(out, null, 1));
fs.writeFileSync(path.join(dir, 'league.csv'), leagueCsv(league.streets));

const money = n => (typeof n === 'number' ? n.toLocaleString('en-GB') : '—');
log(`${summary.city}: ${units.length} streets with buildings, ${league.streets.length} listed; left out: ${Object.entries(league.dropped).map(([why, n]) => `${why} ${n}`).join(', ') || 'none'}`);
if (assumption) log(`houses of unknown height are counted as the estimate states: ${assumption}`);
console.log(['street', 'houses', 'cap', 'clear', 'possible', 'beside', 'waiver', 'excluded', 'heights', 'pre-1919 nearby', 'added m²', 'homes', 'profit', 'per house'].join(' | '));
for (const c of league.streets.slice(0, Number(opt('--top') || 25))) {
    console.log([c.id, c.houses, c.cap ?? `≤${c.capBound ?? '?'}`, c.standing.clear, c.standing.possible, c.standing.beside, c.standing.waiver, c.standing.excluded, `${c.facts.heightsKnown}/${c.houses}`,
        c.neighbourhood ? `${Math.round(c.neighbourhood.before1919Share * 100)}%` : '—', money(c.addedM2), c.homes, money(c.profit), money(c.profitPerHouse)].join(' | '));
}
log(`wrote ${path.join(dir, 'league.json')} and league.csv`);
