// This module keeps raw MCP payloads out of model context while preserving user-visible design facts.
import { selectionSummary } from './navigation.js';
const LIMIT = 4096;
// One guide section or one tool's input schema has to arrive whole: a cut schema is worse than none.
const HELP_LIMIT = 18_000;
const payloadOf = result => result?.structuredContent ?? result?.result ?? result ?? {};
const clip = (value, max = 240) => typeof value === 'string' ? value.slice(0, max) : value;
const array = (value, mapper = x => x, count = 20) => Array.isArray(value) ? value.slice(0, count).map(mapper) : [];
const prose = (row, key, max = 180) => clip(row?.untrusted?.[key] ?? row?.[key], max);
const byteLength = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const refFree = value => {
    if (Array.isArray(value)) return value.map(refFree);
    if (!value || typeof value !== 'object') return value;
    const out = {};
    for (const [key, item] of Object.entries(value)) {
        if (/previewUrl|draftRef|binding|content|^untrusted$/i.test(key)) continue;
        if (key === 'untrustedValue') { out.value = refFree(item); continue; }
        if (key === 'geometry' && typeof item === 'object') continue;
        if (['title','goal','message','text'].includes(key)) out[key] = clip(item, 220);
        else out[key] = refFree(item);
    }
    if (value.untrusted) for (const key of ['title','goal','message','text']) if (value.untrusted[key] != null && out[key] == null) out[key] = clip(value.untrusted[key], 220);
    return out;
};
function bounded(value, limit = LIMIT) {
    if (byteLength(value) <= limit) return JSON.stringify(value);
    const out = structuredClone(value);
    out.truncated = true;
    const arrays = item => {
        const found = [];
        const visit = (node, key = '') => {
            if (!node || typeof node !== 'object') return;
            if (Array.isArray(node)) { found.push({ value: node, key }); for (const child of node) visit(child); }
            else for (const [childKey, child] of Object.entries(node)) visit(child, childKey);
        };
        visit(item); return found;
    };
    const strings = item => {
        const found = [];
        const visit = node => {
            if (!node || typeof node !== 'object') return;
            if (Array.isArray(node)) { for (const child of node) visit(child); return; }
            for (const [key, child] of Object.entries(node)) {
                if (typeof child === 'string' && key !== 'code' && key !== 'status') found.push({ node, key, child });
                else visit(child);
            }
        };
        visit(item); return found;
    };
    const removeOptional = item => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
        const priority = ['consequences','metrics','issues','editableRoots','takes','candidates','items','values','designs','planning','urbanRules','restrictions','agreements','markets','openingAssessment','walkingAssessment','cyclingAssessment','affected','consultation','funding','investorReview','apartmentStats','schedule','codes','landEstimate','goal','title','message','next','ref','afterCid','beforeCid','overlapM2','areaM2','city','parcelSourceId','point','bbox'];
        for (const key of priority) if (Object.hasOwn(item, key)) { delete item[key]; return true; }
        for (const child of Object.values(item)) if (removeOptional(child)) return true;
        return false;
    };
    while (byteLength(out) > limit) {
        const list = arrays(out).filter(({ value, key }) => value.length > (['changes','conflicts'].includes(key) ? 1 : 0)).sort((a, b) => b.value.length - a.value.length);
        if (list.length) { list[0].value.pop(); continue; }
        const long = strings(out).sort((a, b) => Array.from(b.child).length - Array.from(a.child).length)[0];
        if (long && Array.from(long.child).length > 12) {
            const chars = Array.from(long.child); long.node[long.key] = chars.slice(0, Math.max(12, Math.floor(chars.length / 2))).join(''); continue;
        }
        if (removeOptional(out)) continue;
        break;
    }
    let text = JSON.stringify(out);
    if (Buffer.byteLength(text, 'utf8') <= limit) return text;
    // Keep the stable decision facts even for a pathological payload with very large required fields.
    const tiny = { truncated: true };
    if (value.ok === false) tiny.ok = false;
    if (value.code != null) tiny.code = clip(value.code, 80);
    if (value.cid != null) tiny.cid = clip(value.cid, 300);
    if (value.placement?.status != null) tiny.placement = { status: clip(value.placement.status, 80) };
    if (Number.isFinite(value.changeCount)) tiny.changeCount = value.changeCount;
    if (Number.isFinite(value.placement?.conflictCount)) tiny.placement.conflictCount = value.placement.conflictCount;
    text = JSON.stringify(tiny);
    return Buffer.byteLength(text, 'utf8') <= LIMIT ? text : '{"truncated":true}';
}
function inspectValue(value) {
    if (value === undefined) return null;
    if (byteLength(value) <= 700) return value;
    return { truncated: true, message: 'Inspect a child pointer using these exact keys; this is a shape summary, not editable content.',
        ...(Array.isArray(value) ? { type: 'array', length: value.length, itemKeys: value[0] && typeof value[0] === 'object' ? Object.keys(value[0]).slice(0, 30) : [] }
            : value && typeof value === 'object' ? { type: 'object', fields: Object.fromEntries(Object.entries(value).slice(0, 40).map(([key, item]) => [key,
                Array.isArray(item) ? { type: 'array', length: item.length } : item && typeof item === 'object' ? { type: 'object', keys: Object.keys(item).slice(0, 20) }
                    : typeof item === 'string' ? clip(item, 80) : item])) } : { type: typeof value }) };
}
function withoutPlanCids(value, insidePlan = true) {
    if (Array.isArray(value)) return value.map(item => withoutPlanCids(item, false));
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value)
        .filter(([key]) => !(key === 'cid' && insidePlan))
        .map(([key, item]) => [key, withoutPlanCids(item, key === 'plan')]));
}
function compactFunding(funding) {
    if (!funding || typeof funding !== 'object') return null;
    const out = {};
    if (funding.targetUsdcAtomic != null) out.targetUsdcAtomic = clip(String(funding.targetUsdcAtomic), 40);
    if (funding.contract && typeof funding.contract === 'object') {
        out.contract = {
            ...(funding.contract.name != null ? { name: clip(funding.contract.name, 120) } : {}),
            ...(funding.contract.mediaType != null ? { mediaType: clip(funding.contract.mediaType, 60) } : {})
        };
    }
    if (funding.apartments && typeof funding.apartments === 'object') {
        out.apartments = {
            ...(funding.apartments.projectId != null ? { projectId: clip(funding.apartments.projectId, 120) } : {}),
            ...(Array.isArray(funding.apartments.units) ? {
                unitCount: funding.apartments.units.length,
                units: array(funding.apartments.units, unit => ({
                    unitId: clip(unit.unitId, 120),
                    label: clip(unit.label, 120),
                    unit: clip(unit.unit, 40),
                    priceUsdcAtomic: clip(String(unit.priceUsdcAtomic ?? ''), 40),
                    depositUsdcAtomic: clip(String(unit.depositUsdcAtomic ?? ''), 40)
                }), 12)
            } : {})
        };
    }
    return out;
}

function compactObject(name, raw) {
    if (raw?.isError || raw?.ok === false) {
        const error = raw.error || payloadOf(raw);
        return { ok: false, code: clip(error.code || 'tool-error', 80), message: clip(error.untrusted?.message || error.message || 'The tool could not complete the request.', 300), next: clip(error.next?.action || error.next, 240),
            ...(Array.isArray(error.constraints?.matches) ? { matches: array(error.constraints.matches, row => ({ parcelId: clip(row.parcelId, 250), label: clip(row.label, 250), point: row.point, partIndex: row.partIndex }), 8) } : {}) };
    }
    const r = payloadOf(raw);
    if (name === 'ugt_submit_feedback') return { ok: r.report?.status === 'received', report: r.report ? { id: r.report.id, status: r.report.status } : null };
    if (name === 'ugt_help' && r.topic === 'schemes') return { topic: 'schemes', schemes: array(r.schemes, scheme => ({ id: scheme.id, version: scheme.version, country: scheme.country, family: scheme.family, name: clip(scheme.name, 100) }), 40), text: clip(r.instructions, 600) };
    if (name === 'ugt_help') {
        if (r.contract) return { topic: r.topic, description: r.contract.description, inputSchema: r.contract.inputSchema, resultFields: Object.keys(r.contract.outputSchema?.properties || {}) };
        if (r.steps) return { topic: r.topic, steps: r.steps, features: array(r.features, row => row.feature, 60) };
        if (r.sections) return { topic: r.topic, text: r.intro, sections: r.sections, next: 'Read one section with ugt_help and its topic.' };
        return { topic: r.topic, text: r.instructions || r.text || '' };
    }
    if (name === 'ugt_draft_agreement' || name === 'ugt_edit_agreement') {
        const agreement = r.untrusted?.agreement || r.agreement || r.untrusted?.content || {};
        const settlement = agreement.rule?.settlement;
        return { ok: r.ok !== false, title: prose(agreement, 'title') || prose(r, 'title') || null,
            electorate: agreement.rule?.electorate || null, binding: agreement.rule?.binding === true,
            inputParcelCount: agreement.inputs?.parcels?.length ?? null, outputCount: agreement.outputs?.length ?? null,
            allocationCount: agreement.allocations?.length ?? null, currency: agreement.money?.currency || null,
            settlement: settlement ? { method: settlement.method || null,
                ...(Number.isFinite(settlement.rateCentsPerM2) ? { rateCentsPerM2: settlement.rateCentsPerM2 } : {}),
                ...(Number.isFinite(settlement.contributionBasisPoints) ? { contributionBasisPoints: settlement.contributionBasisPoints } : {}) } : null,
            deadline: agreement.deadline || null, scheme: r.scheme ? refFree(r.scheme) : null,
            ...(Array.isArray(agreement.affected) && agreement.affected.length ? { affected: array(agreement.affected, refFree, 20) } : {}),
            ...(agreement.rule?.neighbourCompensation ? { neighbourCompensation: refFree(agreement.rule.neighbourCompensation) } : {}),
            ...(agreement.consultation ? { consultation: refFree(agreement.consultation) } : {}),
            ...(agreement.funding ? { funding: compactFunding(agreement.funding) } : {}),
            ...(r.streetCode ? { streetCode: refFree(r.streetCode) } : {}),
            warnings: array(r.warnings, x => typeof x === 'string' ? clip(x, 200) : refFree(x), 8) };
    }
    if (name === 'ugt_inspect_agreement') return {
        ok: r.ok !== false, title: prose(r, 'title') || null, total: r.total, offset: r.offset, truncated: r.truncated,
        items: array(r.items, item => ({ ref: clip(item.ref, 300), kind: item.kind, ...(item.role ? { role: item.role } : {}),
            ...(item.goal ? { goal: clip(item.goal, 100) } : {}), ...(item.title ? { title: clip(item.title, 180) } : {}),
            ...(Number.isFinite(item.areaM2) ? { areaM2: item.areaM2 } : {}), ...(item.recipient ? { recipient: refFree(item.recipient) } : {}) }), 50),
        rule: r.rule ? { electorate: r.rule.electorate, binding: r.rule.binding === true } : null,
        communityPosition: r.communityPosition ? refFree(r.communityPosition) : null,
        parties: r.parties === null ? null : array(r.parties, row => refFree(row), 50), persons: r.persons ? refFree(r.persons) : null,
        publicM2: r.publicM2, proposerM2: r.proposerM2, settlement: r.settlement ? refFree(r.settlement) : null,
        cashSchedule: r.cashSchedule ? refFree(r.cashSchedule) : null, scheme: r.scheme ? refFree(r.scheme) : null,
        ...(r.affected !== undefined ? { affected: r.affected === null ? null : array(r.affected, refFree, 20) } : {}),
        ...(r.neighbourCompensation !== undefined ? { neighbourCompensation: r.neighbourCompensation ? refFree(r.neighbourCompensation) : null } : {}),
        ...(r.consultation ? { consultation: refFree(r.consultation) } : {}),
        ...(r.funding ? { funding: compactFunding(r.funding) } : {}),
        ...(r.investorReview ? { investorReview: refFree(r.investorReview) } : {}),
        ...(r.apartmentStats ? { apartmentStats: refFree(r.apartmentStats) } : {})
    };
    if (name === 'ugt_draft_plan') return {
        ok: r.ok !== false, title: prose(r, 'title') || prose(r.plan?.untrusted, 'title'),
        designCount: r.plan?.designCids?.length ?? r.designCids?.length,
        designCids: array(r.plan?.designCids || r.designCids, cid => clip(cid, 300), 30)
    };
    if (name.startsWith('ugt_draft_') || ['ugt_modify_design','ugt_edit_design'].includes(name)) {
        const design = r.untrusted?.design || r.design;
        const placement = r.placement && { status: r.placement.status, code: r.placement.code, conflictCount: r.placement.conflicts?.length || 0, conflicts: array(r.placement.conflicts, x => ({ cid: x.cid, title: prose(x, 'title', 100), goal: prose(x, 'goal', 120), overlapM2: x.overlapM2 }), 20) };
        return {
        ok: r.ok !== false && r.placement?.status !== 'refused', ...(name === 'ugt_draft_plan' ? {} : { cid: r.cid }), title: prose(r, 'title') || prose(design, 'title'), goal: prose(r, 'goal', 120) || prose(design, 'goal', 120), buildingCount: design?.geometry?.buildings?.length ?? r.buildingCount,
        takes: array(r.takes, x => typeof x === 'string' ? x : { parcelId: x.parcelId, areaM2: x.areaM2 }, 20), takeCount: r.takes?.length,
        placement,
        consequences: r.consequences && { removed: array(r.consequences.removed, x => ({ cid: x.cid, title: prose(x, 'title', 100) }), 20), junctions: array(r.consequences.junctions, x => ({ title: prose(x, 'title', 100) }), 20), cuts: r.consequences.cuts },
        ...(r.covers ? { covers: refFree(r.covers) } : {})
    };
    }
    if (name === 'ugt_edit_plan') return { ok: r.ok !== false, code: r.code, title: prose(r, 'title') || prose(r.untrusted, 'title'), designCount: r.untrusted?.plan?.designCids?.length ?? r.plan?.designCids?.length, changeCount: r.changes?.length, changes: array(r.changes, refFree, 30), consequences: refFree(r.consequences) };
    if (name === 'ugt_inspect_plan') return { ok: r.ok !== false, title: prose(r, 'title'), total: r.total, truncated: r.truncated, items: array(r.items, refFree, 50),
        ...(r.schedule ? { schedule: refFree(r.schedule) } : {}),
        ...(r.codes ? { codes: refFree(r.codes) } : {}),
        ...(r.openingAssessment ? { openingAssessment: refFree(r.openingAssessment) } : {}),
        ...(r.walkingAssessment ? { walkingAssessment: refFree(r.walkingAssessment) } : {}),
        ...(r.cyclingAssessment ? { cyclingAssessment: refFree(r.cyclingAssessment) } : {}) };
    if (name === 'ugt_inspect_design') return { ok: r.ok !== false, values: array(r.values, row => ({ path: row.path, value: inspectValue(row.untrustedValue) }), 50), editableRoots: array(r.editableRoots, x => x, 50) };
    if (name === 'ugt_validate_plan') return { ok: r.ok !== false, valid: r.valid, issues: array(r.issues, refFree, 50), metrics: refFree(r.metrics) };
    if (name === 'ugt_get_plan') {
        const compact = withoutPlanCids(refFree(r));
        if (r.designs) compact.designs = array(r.designs, x => ({ cid: x.cid, title: prose(x, 'title'), goal: prose(x, 'goal') }), 30);
        return compact;
    }
    if (name === 'ugt_find_place') return { ok: r.ok !== false, partial: r.partial === true, truncated: r.truncated === true, noMatch: r.noMatch, warnings: array(r.warnings, x => clip(x, 200), 5), candidates: array(r.candidates, x => ({ kind: x.kind, osmId: clip(x.osmId, 100), category: prose(x, 'category', 60), title: prose(x, 'title', 140), city: prose(x, 'city', 100), parcelIds: array(x.parcelIds, p => clip(p, 100), 30), parcelSourceId: prose(x, 'parcelSourceId', 200), point: x.point, bbox: x.bbox }), 30) };
    // Its designs are the index's page ({ designs, total, hasMore }): the rows and how many there are in all.
    if (name === 'ugt_parcel_context') return { ok: r.ok !== false, parcelSourceId: r.parcelSourceId, areaM2: r.areaM2,
        designs: array(Array.isArray(r.designs) ? r.designs : r.designs?.designs, x => ({ cid: x.cid, title: prose(x, 'title', 120), goal: prose(x, 'goal', 120) }), 30),
        designTotal: Number.isFinite(r.designs?.total) ? r.designs.total : undefined, buildings: r.buildings && { count: r.buildings.count }, planning: array(r.planning?.sources, refFree, 20), urbanRules: clip(JSON.stringify(r.urbanRules || ''), 1000),
        ...(r.restrictions ? { restrictions: refFree(r.restrictions) } : {}),
        ...(r.landEstimate ? { landEstimate: refFree(r.landEstimate) } : {}),
        ...(r.agreements ? { agreements: array(Array.isArray(r.agreements) ? r.agreements : r.agreements.agreements, x => ({ cid: x.cid, title: prose(x, 'title', 120), status: x.status }), 20),
            ...(Number.isFinite(r.agreements.count) ? { agreementCount: r.agreements.count } : {}) } : {}),
        ...(r.markets ? { markets: array(Array.isArray(r.markets) ? r.markets : r.markets.markets, x => ({ address: x.address, agreement: x.agreement, resolved: x.resolved }), 20) } : {}),
        // The city's rates per m², each with what it is and where it is from (mcp-read-tools.js cityEconomics).
        economics: r.economics && { currency: r.economics.currency, unavailable: r.economics.unavailable, rates: Object.fromEntries(Object.entries(r.economics.rates || {})
            .map(([metric, rate]) => [metric, { amount: rate.amount, unit: rate.unit, basis: rate.basis, asOf: rate.asOf, source: clip(rate.sourceName || rate.sourceId || '', 120), scope: clip(rate.scope || '', 160) }])) } };
    // A selection of thousands of parcels: its first page, its count and where read_selection reads on.
    if (name === 'ugt_select_parcels' && Array.isArray(r.selection?.parcelIds)) {
        const { parcelIds, ...selection } = r.selection;
        return refFree({ ...r, selection: { ...selection, ...selectionSummary(parcelIds) } });
    }
    if (name === 'ugt_explain') return { text: clip((r.untrusted?.text || r.text || r.entries?.join?.('') || r.markdown || ''), LIMIT - 100) };
    return refFree(r);
}
// What a plan listing means for "that building": whether something is selected on the map, and how many
// separate things the listing holds. A design and its only building, or a coupled block, are one thing.
function listingOf(result, selected) {
    const items = result?.structuredContent?.items || result?.items || [];
    const things = new Set(items.filter(row => row.kind === 'building').map(row => row.coupledMassing ? row.designCid : row.ref));
    const built = new Set(items.filter(row => row.kind === 'building').map(row => row.designCid));
    for (const row of items) if (row.kind === 'design' && !built.has(row.designCid)) things.add(row.designCid);
    return { selectedOnMap: selected, separateObjects: things.size };
}
export function compactForModel(name, result, { selected = null } = {}) {
    const compact = compactObject(name, result);
    return bounded(name === 'ugt_inspect_plan' && selected != null && compact.ok ? { ok: compact.ok, ...listingOf(result, selected), ...compact } : compact, name === 'ugt_help' ? HELP_LIMIT : LIMIT); }
export function summarizeStep(name, args, result) {
    const r = payloadOf(result), title = prose(r, 'title') || prose(r.untrusted?.design, 'title') || prose(r.plan?.untrusted, 'title') || args?.title;
    const status = result?.isError || r.ok === false || r.placement?.status === 'refused' ? `failed (${r.code || r.placement?.code || result?.error?.code || 'placement-refused'})` : 'completed';
    return clip(`${name.replace(/^ugt_/, '').replaceAll('_', ' ')} ${status}${title ? `: ${title}` : ''}`, 240);
}
export function planFromResult(name, result) {
    if (!['ugt_draft_road','ugt_draft_building','ugt_draft_track','ugt_draft_station','ugt_draft_space','ugt_draft_parcel_layout','ugt_draft_urban_rule','ugt_modify_design','ugt_edit_design','ugt_edit_plan','ugt_draft_plan','ugt_get_plan'].includes(name)) return null;
    const r = payloadOf(result);
    if (result?.isError || r.ok === false || r.placement?.status === 'refused') return null;
    const placed = ['ugt_draft_road','ugt_draft_building','ugt_draft_track','ugt_draft_station','ugt_draft_space','ugt_draft_parcel_layout','ugt_draft_urban_rule','ugt_modify_design','ugt_edit_design'].includes(name);
    const plan = placed ? r.plan : (r.plan || r);
    const draftRef = plan?.draftRef || (!placed ? r.draftRef : null);
    if (!draftRef) return null;
    const clean = compactObject(name, result);
    return { draftRef, cid: plan.cid || r.cid, ...(clean.changes ? { changes: clean.changes } : {}), ...(clean.consequences ? { consequences: clean.consequences } : {}), ...(clean.placement ? { placement: clean.placement } : {}) };
}

export function agreementFromResult(name, result) {
    if (!['ugt_draft_agreement', 'ugt_edit_agreement'].includes(name)) return null;
    if (result?.isError) return null;
    const r = payloadOf(result);
    if (r.ok === false) return null;
    const content = r.untrusted?.agreement || r.agreement || r.untrusted?.content;
    const cid = r.cid;
    const planCid = content?.planCid || r.plan?.cid;
    if (typeof cid !== 'string' || typeof planCid !== 'string') return null;
    return { draftRef: typeof r.draftRef === 'string' ? r.draftRef : null, cid, planCid,
        previewUrl: typeof r.previewUrl === 'string' ? r.previewUrl : null,
        previewStatus: r.previewStatus || null, summary: compactObject(name, result), previousCid: r.previousCid || null };
}
