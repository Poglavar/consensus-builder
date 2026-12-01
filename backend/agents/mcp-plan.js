// Inspect the exact named plan behind an agreement and revise its terms without changing membership.
import { appTurf as turf } from './mcp-geometry.js';
import { agreementObject, cidOfObject, communityRule, isCid, personPositions } from './agreement-objects.js';
import { previewArtifact } from './mcp-preview.js';
import { trustedMetadata } from './mcp-results.js';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
// A building's use, or its rule's (a Block, Row or Detached design's).
const { statedUse, statedAccess } = require('../../frontend/js/building-use.js');
const AgreementRecord = require('../../frontend/js/agreement-record.js');

const fail = (code, message, next = { action: 'Inspect the current plan, choose explicit object references and retry.' }) => {
    throw Object.assign(new Error(message), { code, next });
};
const shape = geometry => turf.feature(geometry);
const designRef = cid => `design:${cid}`;

export function createMcpPlanTools({ read, drafts, agreements, appOrigin, resolveDraftReference }) {
    async function resolvePlan(value, includeAvailability = false) {
        let artifact = value, claimedCid = value?.cid, apartmentAvailability;
        const reference = typeof value === 'string' ? value : value?.draftRef;
        if (reference) {
            let cid = isCid(reference) ? reference : null;
            if (!cid) {
                let url;
                try { url = new URL(reference); } catch { fail('plan-reference-invalid', 'Use an agreement CID, its published link, or a private draftRef.'); }
                if (url.origin === new URL(appOrigin).origin && /^\/agreements\/baf(?:krei|ybei)[a-z2-7]{52}\/?$/.test(url.pathname)) cid = url.pathname.split('/')[2];
            }
            if (cid) {
                artifact = await read.getAgreement({ agreementCid: cid, ...(includeAvailability ? { includeAvailability: true } : {}) });
                apartmentAvailability = artifact.apartmentAvailability;
            }
            else {
                if (!resolveDraftReference) fail('draft-reference-unavailable', 'This client needs canonical agreement content and its carried designs.');
                artifact = await resolveDraftReference(reference);
            }
        }
        const content = artifact?.untrusted?.agreement || artifact?.agreement || artifact?.content || artifact;
        if (content?.schema !== 'agreement/v1') fail('agreement-plan-required', 'Choose an agreement plan. For one design use ugt_modify_design; assemble a collection with ugt_draft_agreement.');
        let plan = artifact.plan;
        if (!plan && content.planCid) plan = await read.request(`/plans/${content.planCid}`);
        if (plan?.schema === 'plan/v1') plan = { cid: cidOfObject(plan), content: plan };
        if (plan?.content == null && plan?.plan) plan = { cid: plan.cid, content: plan.plan };
        if (!plan || plan.cid !== (content.planCid || plan.cid)) fail('plan-reference-invalid', 'The agreement needs its verified plan record.');
        const crowdfunding = content.rule?.electorate === 'investors';
        const memberCids = plan.content?.designCids;
        if (!Array.isArray(memberCids)) fail('plan-reference-invalid', 'The referenced plan has no design membership.');
        const checked = agreementObject({ ...content, plan,
            designs: memberCids.map(cid => ({ cid })), parcels: content.inputs?.parcels, openGroundM2: content.inputs?.openGroundM2,
            requireSponsor: !crowdfunding });
        const cid = cidOfObject(content);
        if (checked.cid !== cid || (claimedCid && claimedCid !== cid) || (artifact.cid && artifact.cid !== cid)) fail('cid-mismatch', 'The agreement content does not match its claimed canonical revision.');
        const sourceIds = [...new Set(content.inputs.parcels.map(p => p.parcelSourceId).filter(Boolean))];
        if (sourceIds.length > 1) fail('agreement-source-mismatch', 'Plan editing needs one parcel source.');
        const parcelSourceId = artifact.parcelSourceId || sourceIds[0];
        const carried = new Map((artifact.designs || []).map(row => {
            const design = row.untrusted?.content || row.content || row;
            const actualCid = cidOfObject(design);
            if (row.cid && row.cid !== actualCid) fail('cid-mismatch', 'A carried design differs from its CID.');
            return [actualCid, { content: design,
                parcelSourceId: row.parcelSourceId || artifact.designSources?.[actualCid] || artifact.parcelSourceId || null }];
        }));
        const designs = [];
        for (const memberCid of memberCids) {
            const carriedDesign = carried.get(memberCid);
            // Reading funding terms only needs the committed design bytes. New designs receive
            // their authoring checks at draft creation and before their first publication.
            const resolved = crowdfunding ? carriedDesign || await read.getDesign({ designCid: memberCid })
                : await drafts.resolveDesignSource(carriedDesign || memberCid);
            if (resolved.content?.schema !== 'design/v1' || cidOfObject(resolved.content) !== memberCid) fail('cid-mismatch', 'A linked design differs from the plan commitment.');
            if (parcelSourceId && resolved.parcelSourceId && parcelSourceId !== resolved.parcelSourceId) fail('agreement-source-mismatch', 'A design uses a different parcel source from this plan.');
            designs.push({ cid: memberCid, content: resolved.content,
                parcelSourceId: resolved.parcelSourceId || carriedDesign?.parcelSourceId || artifact.designSources?.[memberCid] || parcelSourceId || null });
        }
        const localAgreement = { ...content, id: `mcp-${cid}`, updatedAt: null, plan,
            outputs: content.outputs.map(output => ({ ...output, pieceId: output.hash, geometry: null })),
            designs: designs.map(row => ({ proposalId: row.cid, cid: row.cid, title: row.content.title, goal: row.content.goal })) };
        return { agreement: localAgreement, plan, cid, parcelSourceId, designs,
            ...(includeAvailability && content.funding?.apartments ? { apartmentAvailability: apartmentAvailability || { status: 'unverified' } } : {}) };
    }

    function inventory(plan) {
        const items = [];
        function add(item, geometry) {
            const f = shape(geometry);
            items.push({ ...item, bbox: turf.bbox(f), center: turf.centroid(f).geometry.coordinates, areaM2: turf.area(f), geometry });
        }
        for (const { cid, content } of plan.designs) {
            const ref = designRef(cid);
            add({ ref, kind: 'design', designCid: cid, path: '', goal: content.goal, title: content.title,
                buildingCount: content.geometry?.buildings?.length || 0,
                treeCount: content.structureProposal?.kind === 'park' ? content.structureProposal.decorationDesign?.trees?.length ?? null : null }, read.siteOfDesign(content));
            (content.geometry?.buildings || []).forEach((building, index) => add({
                ref: `building:${cid}:${index}`, kind: 'building', designCid: cid, designRef: ref, buildingIndex: index, path: `/geometry/buildings/${index}`,
                title: building.properties?.name || content.title, goal: content.goal,
                floors: building.properties?.floors ?? null, heightM: building.properties?.height ?? null,
                use: statedUse(building.properties), access: statedAccess(building.properties) || 'auto', coupledMassing: Boolean(content.geometry.ruleMassing)
            }, building.geometry));
        }
        for (const piece of plan.ground?.outputs || []) if (piece.geometry) add({ ref: `piece:${piece.hash}`, kind: 'piece', role: piece.role,
            producedBy: piece.producedBy, fromParcelIds: piece.fromParcelIds }, piece.geometry);
        return items;
    }

    async function inspectPlan({ plan: value, filter = {}, includeGeometry = false, includeAvailability = false, offset = 0, limit = 100 }) {
        const plan = await resolvePlan(value, includeAvailability);
        const crowdfunding = plan.agreement.rule.electorate === 'investors';
        if (!crowdfunding && (!['design','building'].includes(filter.kind) || filter.relativeTo?.ref.startsWith('piece:'))) {
            // Published outputs commit hashes, not another copy of geometry. Recover exact pieces
            // from the shared formation host and require that they still match the commitment.
            const ground = await agreements.inspectGround({ designs: plan.designs, parcelSourceId: plan.parcelSourceId });
            if (ground.outputs.length !== plan.agreement.outputs.length || ground.outputs.some(p => !plan.agreement.outputs.some(old => old.hash === p.hash))) fail('plan-ground-changed', 'Current source ground no longer matches this plan. Review a newly derived revision before selecting its land pieces.');
            plan.ground = ground;
        }
        const all = inventory(plan);
        let anchor;
        if (filter.relativeTo) {
            anchor = all.find(item => item.ref === filter.relativeTo.ref);
            if (!anchor) fail('selection-not-found', 'The spatial reference does not belong to this plan revision.');
        }
        const matched = all.filter(item => {
            if (filter.kind && item.kind !== filter.kind) return false;
            if (filter.goal && item.goal !== filter.goal) return false;
            if (filter.role && item.role !== filter.role) return false;
            if (filter.text && !String(item.title || '').toLowerCase().includes(filter.text.toLowerCase())) return false;
            if (filter.withinBbox) {
                const b = filter.withinBbox;
                if (item.bbox[0] < b[0] || item.bbox[1] < b[1] || item.bbox[2] > b[2] || item.bbox[3] > b[3]) return false;
            }
            if (anchor) {
                const a = anchor.bbox, b = item.bbox;
                return ({ north: b[1] > a[3], south: b[3] < a[1], east: b[0] > a[2], west: b[2] < a[0] })[filter.relativeTo.direction] === true;
            }
            return true;
        });
        const recipients = new Map(plan.agreement.allocations.map(row => [row.output, row.to]));
        const rule = { electorate: plan.agreement.rule.electorate, binding: plan.agreement.rule.binding };
        const community = rule.electorate === 'community';
        const ledger = community || crowdfunding ? null : AgreementRecord.ledger(plan.agreement);
        // Parties are abstract (one per input parcel); with a rights snapshot in the rule, what each
        // person holds of them is derived, never stored. A community poll defines no party allocation
        // or cash position, so do not expose the owner's hypothetical ledger for that electorate.
        const rights = plan.agreement.rule?.approvalConfig?.rights;
        return { cid: plan.cid, parcelSourceId: plan.parcelSourceId, title: plan.agreement.title, rule,
            ...(community ? { communityPosition: { allocations: 'not-defined', cashTransfers: 'not-defined' } } : {}),
            ...(crowdfunding ? { funding: plan.agreement.funding, investorReview: {
                contract: plan.agreement.funding?.contract?.name ?? null,
                payout: plan.agreement.sponsor ?? null,
                decisionVerifierWallets: Array.isArray(plan.agreement.rule?.lens) ? plan.agreement.rule.lens : [],
                lensThreshold: AgreementRecord.lensThresholdOf(plan.agreement.rule),
                developerIsVerifier: Array.isArray(plan.agreement.rule?.lens) && plan.agreement.rule.lens.includes(plan.agreement.sponsor),
                decisionMethod: 'program-checks-funding-target',
                fundingTargetUsdcAtomic: plan.agreement.funding?.targetUsdcAtomic ?? null,
                ...(plan.agreement.funding?.apartments
                    ? { contributorEligibility: 'lens-qualified-buyer', qualificationBefore: 'reservation-deposit' }
                    : { contributorEligibility: 'any-wallet', kycEnforcedOnChain: false }),
                ...(plan.apartmentAvailability ? { availability: plan.apartmentAvailability } : {}),
                action: plan.agreement.funding?.apartments
                    ? 'Review the unit, drawing and developer contract. Prepare a reserve approval link with the permanent unitId. The developer’s lens must qualify the buyer for that unit before the buyer signs the deposit.'
                    : 'Review the attached contract before using ugt_approval_link with action donate.'
            } } : {}),
            items: matched.slice(offset, offset + limit).map(({ geometry, ...item }) => {
                const value = item.kind === 'piece' && !community ? { ...item, recipient: recipients.get(item.ref.slice(6)) || null } : item;
                return includeGeometry ? { ...value, geometry } : value;
            }),
            parties: ledger?.parties ?? null, persons: ledger && rights ? personPositions(plan.agreement, rights) : null,
            publicM2: ledger?.publicM2 ?? null, proposerM2: ledger?.proposerM2 ?? null,
            settlement: community || crowdfunding ? null : plan.agreement.rule.settlement,
            valuation: plan.agreement.valuation ?? null, valued: ledger?.valued ?? null, contributedValueCents: ledger?.contributedValueCents ?? null,
            distributableValueCents: ledger?.distributableValueCents ?? null, publicValueCents: ledger?.publicValueCents ?? null, proposerValueCents: ledger?.proposerValueCents ?? null,
            scheme: community || crowdfunding ? null : schemeReport(plan.agreement),
            // Neighbours who give a right and no land: a waiver's owners must approve, compensation is
            // paid without consent under rule.neighbourCompensation (multiple + valuation method) or as
            // an optional fixed considerationCents (no multiplier). A vote compensates only, with no cash lines.
            affected: crowdfunding ? null : plan.agreement.affected ?? [],
            neighbourCompensation: crowdfunding ? null : { multipleBasisPoints: AgreementRecord.lossMultipleOf(plan.agreement.rule),
                method: AgreementRecord.compensationMethodOf(plan.agreement.rule),
                preset: plan.agreement.rule.neighbourCompensation?.preset ?? null },
            cashSchedule: ledger?.money ?? null,
            total: matched.length, offset, truncated: offset + limit < matched.length,
            selectionBasis: 'References belong to this immutable plan CID. Compass selection requires the whole object bbox beyond the reference bbox; crossing objects are excluded.',
            next: trustedMetadata(crowdfunding
                ? { tool: 'ugt_approval_link', action: plan.agreement.funding?.apartments
                    ? 'Review availability and the unit schedule, then prepare a reserve link for the agreement CID and unitId.'
                    : 'Review the attached investor contract, then create a donate approval link for the agreement CID.' }
                : { tool: 'ugt_edit_agreement', action: 'Use expectedCid and explicit terms; revise membership in the named plan first.' }) };
    }

    // The distribution rules of the scheme the agreement's rule names, checked against its land
    // (AgreementRecord.schemeCheck); null for custom and unanimous rules.
    function schemeReport(agreement) {
        const result = AgreementRecord.schemeCheck(agreement);
        if (!result) return null;
        return { id: result.template.id, version: result.template.version, name: result.template.text.name, ok: result.check.ok, rules: result.check.rules };
    }

    // The lens set and threshold a revision carries: terms.lenses replaces the list (and drops the old
    // threshold unless terms.lensThreshold is given); otherwise the previous rule's are kept.
    function lensTerms(terms, previous) {
        if (terms.lenses) return { lenses: terms.lenses, lensThreshold: terms.lensThreshold ?? null };
        return { lenses: previous.lens || [], lensThreshold: terms.lensThreshold ?? previous.lensThreshold ?? null };
    }
    const lensRule = ({ lenses, lensThreshold }) => ({ lens: lenses, ...(lensThreshold == null ? {} : { lensThreshold }) });
    // An owners or community rule with terms.lenses / terms.lensThreshold applied over its own.
    function withLens(rule, terms) {
        if (!terms.lenses && terms.lensThreshold == null) return rule;
        const { lensThreshold: _dropped, ...rest } = rule;
        return { ...rest, ...lensRule(lensTerms(terms, rule)) };
    }

    async function editAgreement({ plan: value, expectedCid, operations = [], terms = {} }) {
        if (operations.length) fail('agreement-terms-only', 'Agreement revisions edit terms only. Revise the named plan with ugt_edit_plan, then draft a new agreement.');
        const original = await resolvePlan(value);
        if (expectedCid !== original.cid) fail('plan-revision-mismatch', 'Inspect the exact agreement revision before editing its terms.');
        const previous = original.agreement;
        const crowdfunding = previous.rule.electorate === 'investors' || terms.rulePreset === 'crowdfunding';
        if (terms.plan) {
            if (crowdfunding) {
                const revised = await agreements.draftAgreement({ plan: terms.plan, rulePreset: 'crowdfunding', ...lensTerms(terms, previous.rule),
                    currency: previous.money.currency, targetUsdcAtomic: terms.targetUsdcAtomic ?? previous.funding?.targetUsdcAtomic,
                    contract: terms.contract ?? previous.funding?.contract, apartments: terms.apartments ?? previous.funding?.apartments, title: terms.title ?? previous.title, author: terms.author ?? previous.author,
                    sponsor: terms.sponsor ?? previous.sponsor, deadline: terms.deadline ?? previous.deadline, createdAt: new Date().toISOString() });
                return { ...revised, previousCid: original.cid, warnings: ['This private crowdfunding revision uses the explicitly selected plan. The original agreement and its investor terms retain their identity.'] };
            }
            const rule = withLens(terms.rule ? structuredClone(terms.rule) : structuredClone(previous.rule), terms);
            const rights = terms.rights ?? rule.approvalConfig?.rights ?? previous.rule.approvalConfig?.rights;
            if (terms.rights && rule.approvalConfig) rule.approvalConfig.rights = terms.rights;
            const revised = await agreements.draftAgreement({ plan: terms.plan, rulePreset: terms.rulePreset || 'owner-vote', rule,
                rights, currency: previous.money.currency,
                ...lensTerms(terms, previous.rule), allocations: terms.allocations,
                settlement: terms.settlement ?? previous.rule.settlement, valuation: terms.valuation ?? null,
                // Affected neighbours and the compensation multiple carry over unless restated (null removes).
                affected: Object.hasOwn(terms, 'affected') ? terms.affected : previous.affected ?? null,
                neighbourCompensation: Object.hasOwn(terms, 'neighbourCompensation') ? terms.neighbourCompensation : previous.rule.neighbourCompensation ?? null,
                title: terms.title ?? previous.title, author: terms.author ?? previous.author,
                sponsor: terms.sponsor ?? previous.sponsor, deadline: terms.deadline ?? previous.deadline,
                consultation: rule.electorate === 'community' ? terms.consultation ?? previous.consultation : null });
            return { ...revised, previousCid: original.cid, warnings: ['This private revision uses the explicitly selected existing named plan. The original agreement and its decisions retain their identity.'] };
        }
        if (crowdfunding) {
            const deadline = Object.hasOwn(terms, 'deadline') ? terms.deadline : previous.deadline;
            if (typeof deadline !== 'string' || !Number.isFinite(Date.parse(deadline)) || Date.parse(deadline) % 1000 !== 0) {
                fail('crowdfunding-deadline-invalid', 'Supply a funding deadline on a whole second.');
            }
            const checked = agreementObject({ ...previous, plan: original.plan, designs: original.designs.map(row => ({ cid: row.cid, title: row.content.title, goal: row.content.goal })),
                parcels: [], openGroundM2: 0, outputs: [], allocations: [], money: previous.money, valuation: null,
                rule: { electorate: 'investors', binding: true, approvalConfig: null, ...lensRule(lensTerms(terms, previous.rule)), settlement: null },
                funding: { targetUsdcAtomic: terms.targetUsdcAtomic ?? previous.funding?.targetUsdcAtomic, contract: terms.contract ?? previous.funding?.contract, ...(terms.apartments ?? previous.funding?.apartments ? { apartments: terms.apartments ?? previous.funding?.apartments } : {}) },
                title: Object.hasOwn(terms, 'title') ? terms.title : previous.title, author: Object.hasOwn(terms, 'author') ? terms.author : previous.author,
                sponsor: Object.hasOwn(terms, 'sponsor') ? terms.sponsor : previous.sponsor, deadline,
                consultation: null, createdAt: new Date().toISOString(), requireSponsor: false });
            return { agreement: checked.content, cid: checked.cid, previousCid: original.cid, plan: original.plan, designs: original.designs,
                warnings: ['This private crowdfunding revision keeps the same named plan. The original agreement and its investor terms retain their identity.'],
                ...await previewArtifact({ origin: appOrigin, agreement: checked.content, plan: original.plan, designs: original.designs.map(row => row.content), parcelSourceId: null }) };
        }
        const rule = withLens(terms.rule ? structuredClone(terms.rule) : structuredClone(previous.rule), terms);
        if (terms.settlement) rule.settlement = terms.settlement;
        // The multiple of an affected neighbour's stated loss; null removes it (1×).
        if (Object.hasOwn(terms, 'neighbourCompensation')) {
            if (terms.neighbourCompensation === null) delete rule.neighbourCompensation;
            else rule.neighbourCompensation = terms.neighbourCompensation;
        }
        // A community vote has no owner rule, land allocation or cash: the preset clears them, like a
        // new draft with that preset. Owners keep deciding in their own agreement on the same plan. Its
        // compensated neighbours and their multiple carry over (the record refuses waivers in a vote).
        if (terms.rulePreset === 'community-vote') Object.assign(rule, communityRule(rule.lens), { settlement: null });
        else if (terms.rulePreset) {
            rule.electorate = 'owners'; rule.binding = terms.rulePreset === 'owner-deal';
            if (terms.rights) rule.approvalConfig = { schema: 'proposal-approval/v1', rights: terms.rights, policy: { type: 'unanimous' } };
        }
        const community = rule.electorate === 'community';
        // Ownership rights live only in the rule: the parties stay one per input parcel.
        if (terms.rights && rule.electorate === 'owners') rule.approvalConfig = { ...(rule.approvalConfig || { schema: 'proposal-approval/v1', policy: { type: 'unanimous' } }), rights: terms.rights };
        const parcels = previous.inputs.parcels;
        const outputs = previous.outputs.map(output => ({ ...output, geometry: null }));
        const checked = agreementObject({ ...previous, plan: original.plan, designs: original.designs.map(row => ({ cid: row.cid, title: row.content.title, goal: row.content.goal })),
            parcels, openGroundM2: previous.inputs.openGroundM2, outputs,
            allocations: community ? [] : terms.allocations ?? previous.allocations,
            money: community ? { ...previous.money, lines: [] } : previous.money, rule,
            valuation: community ? null : Object.hasOwn(terms, 'valuation') ? terms.valuation : previous.valuation ?? null,
            // terms.affected replaces the whole list (add, change or remove entries); null removes them all.
            affected: Object.hasOwn(terms, 'affected') ? terms.affected : previous.affected ?? null,
            ...Object.fromEntries(['title', 'author', 'sponsor', 'deadline', 'consultation'].filter(key => Object.hasOwn(terms, key)).map(key => [key, terms[key]])),
            consultation: rule.electorate === 'community' ? terms.consultation ?? previous.consultation : null, createdAt: new Date().toISOString() });
        return { agreement: checked.content, cid: checked.cid, previousCid: original.cid, plan: original.plan,
            designs: original.designs, warnings: ['This private revision keeps the same named plan. The original agreement and its decisions retain their identity.'],
            ...await previewArtifact({ origin: appOrigin, agreement: checked.content, plan: original.plan, designs: original.designs.map(row => row.content), parcelSourceId: original.parcelSourceId }) };
    }
    return { inspectPlan, editAgreement };
}
