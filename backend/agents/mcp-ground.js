// Derive agreement ground on a fresh, isolated fabric using the app's arrangement and hash modules.
// Only complete cadastral ground is admitted; open or ambiguous ground must be reviewed in the app.
import { agreementObject, cidOfObject, communityRule, defaultAllocations, ownersRule, personPositions } from './agreement-objects.js';
import { previewArtifact } from './mcp-preview.js';
import { deriveWithApp } from './mcp-ground-runtime.js';
import { parcelSourceIdOf } from './mcp-read-tools.js';
import { describeRoadCuts, roadCutWarning } from './mcp-ground-effects.js';
import { cityMoney, cityPlanningRuleSetIds } from '../scripts/lib/frontend-city-money.mjs';
import { buildingFactContracts } from '../planning/restrictions.js';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const BallotRules = require('../../frontend/js/community/ballot-rules.js');
const AgreementRecord = require('../../frontend/js/agreement-record.js');
const Eligibility = require('../../frontend/js/planning/eligibility.js');
const BuildingFacts = require('../../frontend/js/buildings/building-facts.js');
const StreetCode = require('../../frontend/js/planning/street-code.js');
const PLANNING_SOURCES = require('../../frontend/data/planning-sources.json');
const EN = require('../../frontend/i18n/en.json');
// The building card's English words (planningViews.*), so a refusal gives an agent the reasons and
// links a person sees in the app.
const cardText = (key, params = {}) => {
    const value = key.split('.').reduce((node, part) => node?.[part], EN.planningViews);
    return typeof value === 'string' ? value.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name) => String(params[name] ?? '')) : key;
};
const fail = (code, message) => Object.assign(new Error(message), { code, next: { action: 'Review these designs and their ground in the app before proposing an agreement.' } });
export const deriveAgreementGround = deriveWithApp;

// A street vote whose ballot rule covers only eligible buildings (Living Tradition's mansards) is
// drafted only when every house the plan raises passes the rule set, judged from the shared API's
// building facts exactly as the app's agreement editor judges it; the check goes into the record.
export async function votingWithEligibility(consultation, designContents, { readFacts }) {
    const voting = consultation?.voting;
    const rule = voting?.rule ? BallotRules.get(voting.rule.id, voting.rule.version) : null;
    const required = rule?.requires?.eligibility;
    if (!required) return consultation;
    const set = Eligibility.get(required.id, required.version);
    const houses = Eligibility.coveredHouses(set, designContents);
    if (!houses.length) throw Object.assign(new Error('The plan raises no existing building with a mansard, so this street vote has nothing to cover.'), { code: 'eligibility-no-houses' });
    const judged = await Eligibility.check(set, houses, readFacts);
    const blocked = judged.filter(house => !house.id || house.result.verdict !== 'eligible');
    if (blocked.length) {
        // Each blocked house with every failing or unknown test, in the building card's words and
        // links (Eligibility.explain): the fact's value, a register's reason and entry link, or the
        // OpenStreetMap key to add on the building's edit page.
        const houses = blocked.map(house => ({ id: house.id, sourceBuildingId: house.id ? undefined : house.sourceBuildingId ?? null,
            verdict: house.id ? house.result.verdict : 'unknown', edit: house.building?.edit?.url || null,
            tests: house.id ? Eligibility.explain(set, house.result, house.building, cardText) : [] }));
        const testWords = test => `${test.cite} ${test.label}: ${test.statusText}` + (test.text ? ` (${test.text})` : '') + (test.reason ? ` — ${test.reason}` : '')
            + (test.link ? ` — ${test.link.text}: ${test.link.url}` : '') + (test.add ? ` — add ${test.add.key} in ${test.add.source}: ${test.add.url}` : '');
        const why = house => `${house.id || `building ${house.sourceBuildingId} (no facts source)`}: ${house.verdict}` + (house.tests.length ? ` [${house.tests.map(testWords).join('; ')}]` : '');
        throw Object.assign(new Error(`Not every covered house is eligible yet (${houses.map(why).join(' | ')}). Add the missing facts in OpenStreetMap and draft again; a heritage listing (17.9) comes from the country's heritage register, not OpenStreetMap.`),
            { code: 'eligibility-failed', constraints: { eligibility: houses },
                next: { action: 'For each house in constraints.eligibility, add the missing facts under the named OpenStreetMap keys on its edit page, or read the heritage register entry linked; adding addr:street and addr:housenumber can let a terrace entry match by house number. Then draft again.' } });
    }
    return { ...consultation, voting: { ...voting, eligibility: Eligibility.evidence(set, judged, new Date().toISOString()) } };
}

// A street vote whose ballot rule carries a street code the plan claims (plan-record.js `codes`;
// Strong Suburbs): every building of the plan is checked against the code as the app's agreement
// editor checks it (planning/street-code.js), and the outcome is returned beside the draft. Under a
// rule that only advises (no `requires.streetCode`) the outcome is not kept in the record. Under one
// held only on a complying plan (Strong Suburbs para 2) the draft is refused when the plan does not
// claim the code or a building breaks it or is excluded by it; otherwise the check goes into the
// voting record (`recorded`). Unknown and not-checked rules never refuse it. `read` gives the place's
// readers (StreetCode.readers); `planCid` is the plan's CID the check is recorded against.
export async function streetCodeCheck(consultation, plan, designContents, { readers, planCid = null }) {
    const voting = consultation?.voting;
    const rule = voting?.rule ? BallotRules.get(voting.rule.id, voting.rule.version) : null;
    const required = rule?.requires?.streetCode ? Eligibility.get(rule.requires.streetCode.id, rule.requires.streetCode.version) : null;
    const carried = Eligibility.codesForBallot(rule);
    const set = StreetCode.claimedCodes(plan).find(code => carried.includes(code) && (!required || code === required));
    if (!set) {
        if (!required) return null;
        throw Object.assign(new Error(`This ballot rule (${rule.id}@${rule.version}) holds the vote only on a plan that claims the street code ${required.id}@${required.version}; the plan claims ${(plan?.codes || []).map(code => `${code.id}@${code.version}`).join(', ') || 'no code'}.`),
            { code: 'street-code-unclaimed', next: { action: `Add { id: '${required.id}', version: '${required.version}' } to the plan's codes with ugt_edit_plan, then draft again.` } });
    }
    const outcome = await StreetCode.checkPlan(set, { designs: designContents, reference: voting.street || null, block: voting.block || null, read: readers(plan) });
    const words = (key, params) => cardText(key, params);
    const count = verdict => outcome.buildings.filter(building => Eligibility.codeVerdict(set, building.result) === verdict).length;
    const report = { code: { id: set.id, version: set.version, source: set.source }, claimed: true, required: Boolean(required),
        summary: { buildings: outcome.buildings.length, meet: count('meets'), break: count('breaks'), excluded: count('excluded'), unknown: count('unknown'), waivable: count('waivable') },
        ...(outcome.cap ? { storeyCap: { value: outcome.cap.value, bound: outcome.cap.bound, reason: outcome.cap.reason, areas: outcome.cap.areas, streetApproximate: outcome.streetApproximate } } : {}),
        ...(outcome.historic ? { historic: outcome.historic } : {}),
        // A waivable building names, per light plane it pierces, the plots whose owners may waive it:
        // add them as waivers (affected parcels) in the owners' agreement on the same plan.
        buildings: StreetCode.describe(set, outcome, words).map((row, index) => {
            const verdict = Eligibility.codeVerdict(set, outcome.buildings[index].result);
            return { ...row, verdict, ...(verdict === 'waivable' ? { waivers: Eligibility.waiverPlots(set, outcome.buildings[index].result) } : {}) };
        }),
        notChecked: StreetCode.unchecked(set).map(test => ({ cite: test.cite, rule: words(`eligibility.test.${test.id}`), why: words(`eligibility.notChecked.${test.reason}`) })),
        unread: outcome.errors };
    if (!required) return report;
    const blocked = report.buildings.filter(row => Eligibility.CODE_BLOCKING.includes(row.verdict));
    if (blocked.length) {
        // Each blocking building with the tests it breaks or is excluded by, in the building card's words.
        const why = row => `${row.building}: ${row.verdict === 'excluded' ? 'excluded by the code' : 'breaks the code'} [${row.tests.filter(test => test.status === 'fail').map(test => `${test.cite} ${test.label}` + (test.text ? ` (${test.text})` : '')).join('; ')}]`;
        throw Object.assign(new Error(`The vote is held only on a plan that complies with ${set.id}@${set.version}, and ${blocked.length} of the plan's ${report.buildings.length} buildings do not (${blocked.map(why).join(' | ')}). Rules the app cannot judge yet do not hold the vote back.`),
            { code: 'street-code-failed', constraints: { streetCode: report },
                next: { action: 'Revise the buildings in constraints.streetCode that break the code (storeys, setback storeys, storey heights) with ugt_edit_design or ugt_edit_plan, or leave out the ones the code excludes, then draft again.' } });
    }
    return { ...report, recorded: Eligibility.codeEvidence(set, outcome, { planCid, street: voting.street || null, block: voting.block || null }, new Date().toISOString()) };
}

// The place's readers on the agents' server: the app's own routes through the MCP read client, the
// shared API's density and building facts, and the publisher's designations, as the browser reads them.
export function serverReaders(read, readFacts, parcelSourceId = null) {
    const appFetch = async (url, init) => {
        if (!url.startsWith('/')) return fetch(url, init);
        const parsed = new URL(url, 'http://app.invalid');
        const data = await read.request(parsed.pathname, Object.fromEntries(parsed.searchParams));
        return { ok: true, status: 200, json: async () => data };
    };
    // Plots from the plan's parcel source (the designs'): by id (a vote's block) or every plot in a box.
    const readPlots = plan => async query => {
        const city = plan?.view?.city;
        const answer = query.parcelIds ? await read.parcels({ city, parcelSourceId: query.parcelSourceId, parcelIds: query.parcelIds })
            : await read.parcels({ city, parcelSourceId, geometry: { type: 'Polygon', coordinates: [[[query.bbox[0], query.bbox[1]], [query.bbox[2], query.bbox[1]], [query.bbox[2], query.bbox[3]], [query.bbox[0], query.bbox[3]], [query.bbox[0], query.bbox[1]]]] } });
        if (answer.truncated || !Array.isArray(answer.features) || (query.bbox && answer.complete !== true)) throw new Error('The plots could not all be read.');
        const idOf = feature => feature?.id ?? feature?.properties?.parcelId ?? feature?.properties?.parcel_id ?? feature?.properties?.id;
        return answer.features.filter(feature => idOf(feature) != null).map(feature => ({ id: String(idOf(feature)), geometry: feature.geometry }));
    };
    return plan => StreetCode.readers({ fetch: appFetch, backendBase: '', sharedApi: process.env.BUILDING_FACTS_API || BuildingFacts.API_ROOT,
        config: PLANNING_SOURCES, ruleSetIds: cityPlanningRuleSetIds(plan?.view?.city), readFacts: ids => readFacts(ids, { city: plan?.view?.city || null }), readPlots: readPlots(plan) });
}

// `readFacts(ids, { city })`: the buildings' facts in the contract's form, as the city's building fact
// sources resolve them (planning/restrictions.js buildingFactContracts), read afresh for each check.
export function createMcpAgreementTools({ read, drafts, appOrigin, readFacts = (ids, { city = null } = {}) => buildingFactContracts(ids, { city, fresh: true }) }) {
    let resolvePlan;
    const setPlanResolver = resolver => { resolvePlan = resolver; };
    async function resolveDesigns(values, parcelSourceId) {
        const designs = [];
        let city;
        for (const value of values) {
            const resolved = await drafts.resolveDesignSource(value), content = resolved.content, cid = cidOfObject(content);
            if (parcelSourceId && resolved.parcelSourceId && parcelSourceId !== resolved.parcelSourceId) throw fail('agreement-source-mismatch', 'The linked designs must use the same parcel source.');
            parcelSourceId ||= resolved.parcelSourceId;
            if (designs.some(d => d.cid === cid)) throw fail('duplicate-design', 'An agreement links each design once.');
            city ??= content.city;
            if (!city || content.city !== city) throw fail('agreement-city-mismatch', 'Every design must be in the same configured city.');
            designs.push({ cid, content });
        }
        return { designs, city, parcelSourceId };
    }
    async function groundFor(resolved) {
        const { designs, city } = resolved;
        let { parcelSourceId } = resolved;
        const ids = new Set();
        const bound = [];
        for (const { cid, content } of designs) {
            const answer = await read.request('/designs/binding', {}, { site: read.siteOfDesign(content), city, toleranceM: content.toleranceM, parcelSourceId });
            parcelSourceId = parcelSourceIdOf(answer) || parcelSourceId;
            if (answer.binding?.coverage !== 'complete' || answer.binding.unsurveyedM2 > 0 || answer.binding.unknownM2 > 0) throw fail('ground-incomplete', 'Headless agreement drafting requires complete cadastral coverage.');
            const parcelIds = answer.binding.parcels.map(p => p.parcelId);
            parcelIds.forEach(id => ids.add(id)); bound.push({ cid, content, parcelIds });
        }
        if (!ids.size || ids.size > 200) throw fail('agreement-scope', 'An agreement draft needs 1–200 cadastral input parcels.');
        const source = await read.parcels({ city, parcelSourceId, parcelIds: [...ids] });
        const land = await deriveAgreementGround({ designs: bound, parcels: source.features });
        return { land, source, ids };
    }
    const tools = {
        // Inspection replays the exact committed designs. It must not invoke an authoring step.
        async inspectGround({ designs, parcelSourceId }) {
            const result = await groundFor(await resolveDesigns(designs, parcelSourceId));
            return result.land;
        },
        async draftAgreement({ plan: value, rulePreset = 'owner-vote', rule: ruleOverride, rights, lenses = [], lensThreshold = null, allocations, settlement, valuation = null, affected = null, neighbourCompensation, currency = null, deadline = null, sponsor = null, title = null, author = null, createdAt = null, consultation = null, includeGround = false, targetUsdcAtomic = null, contract = null, apartments = null }) {
            if (!resolvePlan) throw fail('plan-resolver-unavailable', 'Named plan resolution is unavailable.');
            // Funding refers to the published member CIDs. Only newly carried designs need authoring checks.
            const selected = await resolvePlan(value, { referenceMembers: rulePreset === 'crowdfunding' });
            if (rulePreset === 'crowdfunding') {
                if (ruleOverride || rights || allocations || settlement || valuation != null || consultation != null || affected != null || neighbourCompensation != null) {
                    throw fail('crowdfunding-terms-invalid', 'Crowdfunding has one fixed investor rule and no land, allocation, settlement, valuation, affected neighbour or consultation terms.');
                }
                if (typeof deadline !== 'string' || !Number.isFinite(Date.parse(deadline)) || Date.parse(deadline) % 1000 !== 0) {
                    throw fail('crowdfunding-deadline-invalid', 'Supply a funding deadline on a whole second.');
                }
                const designs = selected.designs || [];
                const city = selected.plan.view?.city || designs[0]?.content?.city || null;
                if (!city) throw fail('agreement-city-missing', 'The selected plan needs a city in its saved view or member designs.');
                // The program checks the funding target itself; lens members (0-8) attest investor eligibility
                // and any other condition, `lensThreshold` of them (absent: any one).
                const rule = { electorate: 'investors', binding: true, lens: lenses, ...(lensThreshold == null ? {} : { lensThreshold }), approvalConfig: null, settlement: null };
                const published = agreementObject({ title, author, sponsor, city, createdAt: createdAt || new Date().toISOString(), plan: { cid: selected.cid, content: selected.plan },
                    designs: designs.map(d => ({ cid: d.cid, goal: d.content?.goal, title: d.content?.title })), parcels: [], openGroundM2: 0, outputs: [], allocations: [],
                    money: { currency: currency || cityMoney(city).currentCurrency(), lines: [] }, valuation: null, rule, deadline, funding: { targetUsdcAtomic, contract, ...(apartments ? { apartments } : {}) }, requireSponsor: false });
                const plan = { cid: selected.cid, content: selected.plan };
                return { agreement: published.content, cid: published.cid, parcelSourceId: null, takes: [], groundEffects: [], persons: null,
                    warnings: ['This crowdfunding agreement references the existing named plan and has no land effects.'], plan, designs,
                    ...await previewArtifact({ origin: appOrigin, agreement: published.content, plan, designs: designs.map(row => row.content), parcelSourceId: null }) };
            }
            const resolved = await resolveDesigns(selected.designs, selected.designs[0]?.parcelSourceId);
            createdAt ||= new Date().toISOString();
            const { designs } = resolved;
            const groundEffects = describeRoadCuts(designs);
            const { city } = resolved;
            currency ??= cityMoney(city).currentCurrency();
            const effectiveRights = rights ?? ruleOverride?.approvalConfig?.rights;
            const presetRule = ruleOverride ? null : rulePreset === 'community-vote' ? communityRule()
                : rulePreset === 'owner-vote' ? { ...communityRule(), electorate: 'owners', approvalConfig: effectiveRights ? { schema: 'proposal-approval/v1', rights: effectiveRights, policy: { type: 'unanimous' } } : null, lens: [] }
                    : ownersRule({ lenses, lensThreshold, rights: effectiveRights });
            const rule = ruleOverride ? structuredClone(ruleOverride) : presetRule;
            // Ownership rights live only in the rule: the parties stay one per input parcel.
            if (rights && rule.electorate === 'owners') rule.approvalConfig = { ...(rule.approvalConfig || { schema: 'proposal-approval/v1', policy: { type: 'unanimous' } }), rights };
            if (rule.electorate !== 'community' && !rule.settlement) rule.settlement = { method: 'area', rateCentsPerM2: 10000, contributionBasisPoints: 0 };
            if (settlement) rule.settlement = settlement;
            // The multiple of a neighbour's stated loss: given here, or in the rule; null removes it (1×).
            if (neighbourCompensation === null) delete rule.neighbourCompensation;
            else if (neighbourCompensation) rule.neighbourCompensation = neighbourCompensation;
            if (rule.electorate === 'community') rule.settlement = null;
            // A vote whose source states its neighbours' compensation (a Strong Suburbs street vote, a
            // Create Mews block vote, or a plan claiming either code) takes that multiple when none is
            // given; neighbourCompensation: null keeps 1×.
            if (rule.electorate === 'community' && neighbourCompensation === undefined && rule.neighbourCompensation == null) {
                const terms = AgreementRecord.defaultNeighbourCompensation({ voting: consultation?.voting, planContent: selected.plan });
                if (terms) rule.neighbourCompensation = terms;
            }
            if (rule.electorate === 'community') consultation = await votingWithEligibility(consultation, designs.map(d => d.content),
                { readFacts: ids => readFacts(ids, { city: selected.plan?.view?.city || designs[0]?.content?.view?.city || null }) });
            const { recorded: streetCodeRecord, ...streetCode } = rule.electorate === 'community'
                ? await streetCodeCheck(consultation, selected.plan, designs.map(d => d.content), { readers: serverReaders(read, readFacts, resolved.parcelSourceId), planCid: selected.cid }) || {} : {};
            if (streetCodeRecord) consultation = { ...consultation, voting: { ...consultation.voting, streetCode: streetCodeRecord } };
            const { land, source, ids } = await groundFor({ ...resolved, designs });
            const plan = { cid: selected.cid, content: selected.plan };
            // Each input parcel is its owners' abstract party; the rights snapshot stays in the rule.
            const parcels = land.inputs.parcels.map(parcel => ({ ...parcel, parcelSourceId: source.parcelSourceId }));
            const finalAllocations = allocations ?? (rule.electorate === 'owners' ? defaultAllocations({ ...land.inputs, parcels }, land.outputs) : []);
            const published = agreementObject({ title, author, sponsor, city, createdAt, plan,
                designs: designs.map(d => ({ cid: d.cid, goal: d.content.goal, title: d.content.title })),
                parcels, openGroundM2: land.inputs.openGroundM2, outputs: land.outputs, allocations: finalAllocations,
                money: { currency, lines: [] }, valuation: rule.electorate === 'community' ? null : valuation, affected, rule, deadline, consultation });
            const ruleRights = published.content.rule.approvalConfig?.rights;
            return { agreement: published.content, cid: published.cid, parcelSourceId: source.parcelSourceId, takes: [...ids], groundEffects,
                persons: ruleRights ? personPositions(published.content, ruleRights) : null, ...(includeGround ? { ground: land } : {}), warnings: ['This agreement references the existing named plan. Review its derived ground and terms before publishing.',
                ...(roadCutWarning(groundEffects) ? [roadCutWarning(groundEffects)] : []),
                ...(!effectiveRights && rule.electorate !== 'community' ? ['No rights snapshot was supplied, so no owner decision can be counted and no person positions can be derived from the parcel parties.'] : []),
                ...(streetCode.summary && (streetCode.summary.break || streetCode.summary.excluded || streetCode.summary.unknown) ? [`The plan claims ${streetCode.code.id}@${streetCode.code.version}, but ${streetCode.summary.break} of its ${streetCode.summary.buildings} buildings break it, ${streetCode.summary.excluded} are excluded by it and ${streetCode.summary.unknown} are not known yet: see streetCode.`] : [])],
                ...(streetCode.summary ? { streetCode } : {}),
                ...await previewArtifact({ origin: appOrigin, agreement: published.content, plan, designs: designs.map(d => d.content), parcelSourceId: source.parcelSourceId }),
                plan, designs: designs.map(d => ({ cid: d.cid, content: d.content })) };
        }
    };
    tools.setPlanResolver = setPlanResolver;
    return tools;
}
