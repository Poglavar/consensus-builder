// The restrictions stage on the server, for MCP: the same constraint reads, rule-set effects and
// existing context the browser computes (frontend/js/planning/constraint-sources.js, restrictions.js,
// rule-terms.js), for one parcel. The server reads the publisher for its own answer to an agent;
// browsers never go through it.
import { createRequire } from 'node:module';
import * as turf from '@turf/turf';
import config from '../../frontend/data/planning-sources.json' with { type: 'json' };
import heightSurveys from '../../frontend/data/height-surveys.json' with { type: 'json' };
import proj4 from 'proj4';
import { cityPlanningRuleSetIds, frontendCityConfig } from '../scripts/lib/frontend-city-money.mjs';
import { ensureOstn15 } from '../parcels/osgb36-grid-loader.js';
import { fromWgs84 } from '../parcels/osgb36-projection.js';
const require = createRequire(import.meta.url);
const HeightSurvey = require('../../frontend/js/buildings/height-survey.js');
const FactSources = require('../../frontend/js/buildings/building-fact-sources.js');
const ConstraintSources = require('../../frontend/js/planning/constraint-sources.js');
const Restrictions = require('../../frontend/js/planning/restrictions.js');
const RuleTerms = require('../../frontend/js/planning/rule-terms.js');
const scene = require('../../frontend/js/planning/scene.js');

// One loader (its per-view cache) per fetch implementation.
const loaders = new WeakMap();
const loaderFor = fetchImpl => {
    if (!loaders.has(fetchImpl)) loaders.set(fetchImpl, ConstraintSources.createLoader({ config, scene, fetch: fetchImpl }));
    return loaders.get(fetchImpl);
};
const asFeatures = records => (records || []).map(record => ({ type: 'Feature', id: record.id, properties: { source: 'building-source' }, geometry: record.geometry }));
// A survey on the British National Grid takes building outlines there by the official OSTN15 grid,
// as the parcels are taken (parcels/osgb36-projection.js): its own 7-parameter definition puts them
// 1.5 to 2 m east of their roofs across London.
const projectorFor = survey => (survey.crs === 'EPSG:27700' ? ensureOstn15().then(() => ({ forward: fromWgs84 })) : null);
// One height measurer (its per-building cache) per fetch implementation.
const measurers = new WeakMap();
const measurerFor = fetchImpl => {
    if (!measurers.has(fetchImpl)) measurers.set(fetchImpl, HeightSurvey.createMeasurer({ surveys: heightSurveys.surveys, proj4, fetchImpl, projectorFor,
        log: message => console.warn(`[${new Date().toISOString()}] [height-survey] ${message}`) }));
    return measurers.get(fetchImpl);
};
// The height surveys are building fact sources here as in the browser (docs/building-facts.md).
FactSources.registerSurveys(heightSurveys.surveys);
// One building fact session per fetch implementation, over that implementation's measurer: what the
// sources said, and a source's pause after it did not answer, hold across calls, so a survey that refuses
// is not asked again by every tool call. Bounded, since this process lives for weeks.
const factSessions = new WeakMap();
const factsFor = fetchImpl => {
    if (!factSessions.has(fetchImpl)) factSessions.set(fetchImpl, FactSources.createSession({
        measure: (buildings, options) => measurerFor(fetchImpl).measure(buildings, options), storeOptions: { maxEntries: 20000 },
        // BUILDING_FACTS_API points the shared API source at another copy of the API (a local one).
        sharedApi: process.env.BUILDING_FACTS_API || null }));
    return factSessions.get(fetchImpl);
};
// Existing building records ({ id: '<source>:<id>', source, geometry, height_m, floors }) stating their
// height and storeys as the city's building facts resolve them (its `buildings.facts` list, or the
// default: a height survey's measurement, then the building source's own), as the browser's Plan stats
// reads them. A record a source of heights did not answer for says so (`height_unanswered`).
export async function existingWithFacts(records, { city = null, fetchImpl = fetch } = {}) {
    return factsFor(fetchImpl).withFacts(records, { config: city ? frontendCityConfig(city) : null });
}
// Buildings (fact keys, or { key, geometry, record }) → Map key → the building in the contract's form
// (frontend/js/buildings/building-facts.js contractOf), every field as the city's building facts resolve
// it: what the eligibility test and the street code read, as the browser's agreement editor reads them.
export async function buildingFactContracts(items, { city = null, fresh = false, fetchImpl = fetch } = {}) {
    return factsFor(fetchImpl).contracts(items, { fresh, config: city ? frontendCityConfig(city) : null });
}
const statesTerms = pairs => pairs.some(({ ruleSet }) => (ruleSet.policies || []).some(policy => (policy.constraints || []).some(constraint => constraint.term || constraint.when)));
// The parcel's buildings and its neighbours with the heights a height survey measures in place of their
// source's (frontend/js/buildings/height-survey.js), as the browser's Permitted check fills them.
// Where a survey gives none, each keeps its source's height (unknown when that was an estimate).
async function measuredHeights(buildings, neighbours, fetchImpl) {
    const own = buildings?.length ?? 0, all = [...(buildings || []), ...(neighbours || [])];
    const filled = await HeightSurvey.withSurveyedHeights(measurerFor(fetchImpl), all);
    return [buildings ? filled.slice(0, own) : buildings, neighbours ? filled.slice(own) : neighbours];
}
// Building records with the heights a height survey measures in place of their source's, for the existing
// buildings a draft redraws (agents/mcp-drafts.js, Based on existing buildings), and how many a survey covers
// yet gave no height for (not answering, no building seen): { records, unmeasured }. `idOf(record)` names a record.
// `neighboursOf(regions)` → [{ id, geometry }] names the buildings around a few of them, measured with them
// so that one house is placed on its roof as a street is (height-survey.js measure).
export async function surveyedHeights(records, { fetchImpl = fetch, idOf, neighboursOf = null } = {}) {
    const filled = await HeightSurvey.withSurveyedHeights(measurerFor(fetchImpl), records, { idOf, neighboursOf });
    const firstPoint = geometry => (geometry?.type === 'Polygon' ? geometry.coordinates[0]?.[0] : geometry?.type === 'MultiPolygon' ? geometry.coordinates[0]?.[0]?.[0] : null);
    const covered = record => { const point = firstPoint(record?.geometry); return Boolean(point && HeightSurvey.surveyAt(heightSurveys.surveys, point)); };
    return { records: filled, unmeasured: filled.filter(record => covered(record) && !(record.properties || record).height_survey).length };
}

// Permitted items (envelopes) with the city's prohibited designations cut out, as the map draws
// them, and the same cut applied to `geometry` (an envelope's site a draft builds on). Items pass
// unchanged in a city without a rule set. Returns { items, cut(geometry) → geometry | null, restrictions }.
export async function restrictedEnvelopes({ city, items, bbox, buildings = null, fetchImpl = fetch, ruleSetIds = cityPlanningRuleSetIds(city) }) {
    if (!ruleSetIds.length) return { items, cut: geometry => geometry, restrictions: [] };
    const reads = await loaderFor(fetchImpl).load(ruleSetIds, bbox, { effects: ['prohibit'] });
    const { restrictions } = Restrictions.restrictionsFor(reads, { buildings: asFeatures(buildings), geometryOps: turf });
    return { items: Restrictions.applyToItems(items, restrictions, { geometryOps: turf }), restrictions,
        cut: geometry => Restrictions.cutGeometry(geometry, restrictions, { geometryOps: turf }) };
}
// `buildings`: the existing building records on the parcel ({ id, geometry, height_m, floors },
// as /buildings/under answers), or null when no building source was read. Returns null for a city
// without a rule set; else the designations over the parcel with their effects, whether the read
// was partial, the parcel's existing context and each rule-set policy's limits resolved against it.
// `setting`: the street it faces and the buildings along it (street-width.js streetSetting), or null.
export async function parcelRestrictions({ city, parcel, buildings = null, setting = null, fetchImpl = fetch, ruleSetIds = cityPlanningRuleSetIds(city) }) {
    if (!ruleSetIds.length) return null;
    const pairs = ConstraintSources.ruleSetsFor(config, ruleSetIds);
    const [measured, neighbours] = statesTerms(pairs) ? await measuredHeights(buildings, setting?.neighbours ?? null, fetchImpl) : [buildings, setting?.neighbours ?? null];
    const existing = RuleTerms.existingContext({ parcel, buildings: measured, street: setting?.street ?? null, neighbours, geometryOps: turf });
    const ruleSets = pairs.map(({ ruleSet, source }) => ({ id: ruleSet.id, label: ruleSet.label, baseRule: ruleSet.baseRule ?? null, evidence: ruleSet.evidence,
        source: { id: source.id, label: source.label, coverage: source.coverage, licence: source.licence, attribution: source.attribution },
        policies: (ruleSet.policies || []).map(policy => ({ ...policy, constraints: RuleTerms.resolve(policy.constraints, existing) })) }));
    // Designations that cut the envelope are read with geometry; the others only as which ones the
    // parcel lies in (the publisher tests it, inset 0.25 m so a shared edge does not count).
    let reads, named;
    try {
        const inset = turf.buffer(parcel, -0.25, { units: 'meters' });
        const probe = ['Polygon', 'MultiPolygon'].includes(inset?.geometry?.type) ? inset.geometry : parcel.geometry;
        [reads, named] = await Promise.all([loaderFor(fetchImpl).load(ruleSetIds, turf.bbox(parcel), { effects: ['prohibit'] }),
            loaderFor(fetchImpl).membership(ruleSetIds, probe, { effects: ['restrict', 'note'] })]);
    } catch (error) {
        console.error(`[${new Date().toISOString()}] [planning-restrictions] Designations could not be read for ${city}`, error);
        return { ruleSets, unavailable: true, reason: error.message, designations: [], partial: false, existing };
    }
    const located = Restrictions.restrictionsFor(reads, { buildings: asFeatures(buildings), geometryOps: turf });
    const member = Restrictions.membershipRestrictions([{ buildingId: 'parcel', reads: named }], { geometryOps: turf });
    const designations = [...Restrictions.restrictionsUnder(located.restrictions, parcel, turf).map(({ restriction, share }) => ({ ...restriction, shareOfParcel: share })),
        ...member.restrictions.map(({ buildingIds, ...restriction }) => ({ ...restriction, shareOfParcel: null }))];
    return { ruleSets, unavailable: false, partial: located.partial || member.partial, designations, existing };
}
