import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { registerMcpCompanion } from '../agents/mcp-companion.mjs';
import { createUrbanGameTheoryTools } from '../agents/ugt-agent-tools.js';
import { createTestPreviewLinks } from './helpers/mcp-preview-store.js';
import { cidOfObject } from '../cid.js';
import { defaultAllocations } from '../agents/agreement-objects.js';
const require = createRequire(import.meta.url);
const Approval = require('../../frontend/js/proposals/approval.js');
const ApprovalRegimes = require('../../frontend/js/proposals/approval-regimes.js');

const site = { type: 'Polygon', coordinates: [[[15.97, 45.8], [15.971, 45.8], [15.971, 45.801], [15.97, 45.801], [15.97, 45.8]]] };
async function runtime() {
    const store = createTestPreviewLinks({ origin: 'https://mcp.example', appOrigin: 'https://app.example' });
    const paths = [];
    const tools = createUrbanGameTheoryTools({ mode: 'hosted', env: { UGT_APP_ORIGIN: 'https://app.example' }, resolveDraftReference: store.resolve,
        fetchImpl: async url => {
            const path = new URL(url).pathname; paths.push(path);
            if (path === '/designs/binding') return Response.json({ parcelSourceId: 'test-source', binding: { coverage: 'complete', parcels: [{ parcelId: 'A' }], unsurveyedM2: 0, unknownM2: 0 } });
            if (path === '/parcel-sources/test-source') return Response.json({ complete: true, features: [{ type: 'Feature', id: 'A', properties: { parcelId: 'A' }, geometry: site }] });
            throw new Error(`Unexpected API request: ${path}`);
        } });
    const park = await tools.draftSpace({ city: 'zagreb', parcelSourceId: 'test-source', title: 'Test park', outline: site, spaceKind: 'park' });
    const namedPlan = await tools.draftPlan({ designs: [park.design], title: 'Existing named plan' });
    return { tools, paths, park, namedPlan };
}

describe('agreement MCP editing surface', () => {
    const schemas = () => {
        const tools = new Map();
        registerMcpCompanion({ registerTool: (name, options) => tools.set(name, options.inputSchema), registerResource() {}, registerPrompt() {} },
            { actions: {}, handler: fn => fn, readOnly: {} });
        return tools;
    };

    it('edits proposer acquisition through MCP and inspects land and balanced compensation', async () => {
        const { tools, namedPlan } = await runtime();
        const first = await tools.draftAgreement({ plan: namedPlan.draftArtifact, rulePreset: 'community-vote' });
        const allocations = first.agreement.outputs.map(output => ({ output: output.hash, to: { kind: 'proposer' } }));
        const changed = await tools.editAgreement({ plan: first.draftArtifact, expectedCid: first.cid, terms: {
            rule: { electorate: 'owners', binding: false, approvalConfig: null, lens: [], settlement: { method: 'area', rateCentsPerM2: 10000, contributionBasisPoints: 0 } }, allocations
        } });
        expect(changed.agreement.allocations).toEqual(allocations);
        const inspected = await tools.inspectAgreement({ plan: changed.draftArtifact });
        expect(inspected.proposerM2).toBeGreaterThan(0);
        expect(inspected.cashSchedule.sponsorCents).toBeLessThan(0);
        const drafted = await tools.draftAgreement({ plan: namedPlan.draftArtifact, rulePreset: 'owner-vote', allocations });
        expect(drafted.agreement.allocations).toEqual(allocations);
    });
    it('reports community voting without hypothetical owner allocations or cash positions', async () => {
        const { tools, namedPlan } = await runtime();
        const agreement = await tools.draftAgreement({ plan: namedPlan.draftArtifact, rulePreset: 'community-vote' });
        const inspected = await tools.inspectAgreement({ plan: agreement.draftArtifact });
        expect(inspected.rule).toEqual({ electorate: 'community', binding: false });
        expect(inspected.communityPosition).toEqual({ allocations: 'not-defined', cashTransfers: 'not-defined' });
        expect(inspected).toMatchObject({ parties: null, persons: null, publicM2: null, proposerM2: null,
            settlement: null, valued: null, contributedValueCents: null, distributableValueCents: null,
            publicValueCents: null, proposerValueCents: null, scheme: null, cashSchedule: null });
        expect(inspected.items.filter(item => item.kind === 'piece').every(item => !Object.hasOwn(item, 'recipient'))).toBe(true);
        expect(JSON.stringify(inspected)).not.toContain('changeM2');
        expect(JSON.stringify(inspected)).not.toContain('cashCents');
    });

    it('requires an existing named plan to draft an agreement and has no design or cash-line inputs', () => {
        const draft = schemas().get('ugt_draft_agreement');
        const plan = { schema: 'plan/v1', title: 'Existing plan', designCids: [], view: { at: '51.5,-0.1,17', mode: '2d', city: 'london' } };
        expect(draft.parse({ plan }).plan).toEqual(plan);
        expect(draft.parse({ plan, allocations: [{ output: 'piece', to: { kind: 'proposer' } }] }).allocations[0].to.kind).toBe('proposer');
        const rule = { electorate: 'owners', binding: true, approvalConfig: { schema: 'proposal-approval/v1', rights: null,
            policy: { type: 'rules', tests: [], authorities: [{ authorityId: 'authority:district' }] }, regime: { id: 'de-umlegung-new', version: '1' } },
            lens: ['9xQeWvG816bUx9EPf9HmaT23yvVMZ4vQ1B9cY6p2gYt'], settlement: { method: 'area', rateCentsPerM2: 10000, contributionBasisPoints: 1000 } };
        expect(draft.parse({ plan, rulePreset: 'owner-deal', rule }).rule).toEqual(rule);
        expect(draft.safeParse({ designs: [] }).success).toBe(false);
        expect(draft.safeParse({ plan, money: { currency: 'EUR', lines: [] } }).success).toBe(false);
    });

    it('limits agreement edits to terms and permits selecting an existing plan', () => {
        const edit = schemas().get('ugt_edit_agreement');
        const plan = { schema: 'plan/v1', title: 'Replacement plan', designCids: [], view: { at: '51.5,-0.1,17', mode: '2d', city: 'london' } };
        const expectedCid = cidOfObject({ schema: 'agreement/v1', revision: 1 });
        expect(edit.parse({ plan, expectedCid, terms: { plan, settlement: { method: 'area', rateCentsPerM2: 12000, contributionBasisPoints: 0 } } }).terms.plan).toEqual(plan);
        expect(edit.parse({ plan, expectedCid, terms: { allocations: [{ output: 'piece', to: { kind: 'proposer' } }] } }).terms.allocations[0].to.kind).toBe('proposer');
        expect(edit.safeParse({ plan, expectedCid, operations: [{ type: 'remove', ref: 'design:x' }] }).success).toBe(false);
    });

    it('turns an owners’ draft into a street-vote community agreement on the same plan, clearing owner terms', async () => {
        const { tools, namedPlan } = await runtime();
        const owners = await tools.draftAgreement({ plan: namedPlan.draftArtifact, rulePreset: 'owner-vote' });
        expect(owners.agreement.allocations.length).toBeGreaterThan(0);
        const h = i => i.toString(16).padStart(64, '0');
        const voting = { schema: 'community-voting/v2', id: '0b6f6a52-2f43-4c3e-9a51-0c0d6b1e2f11', codeHashes: [h(3), h(1), h(2)],
            households: [[h(2), h(1)], [h(3)]], rule: { id: 'gb-street-vote-consultation-2023', version: '2026-11-25' } };
        expect(schemas().get('ugt_edit_agreement').safeParse({ plan: owners.cid, expectedCid: owners.cid,
            terms: { rulePreset: 'community-vote', consultation: { organiser: null, participationUrl: null, voting } } }).success).toBe(true);
        const street = await tools.editAgreement({ plan: owners.draftArtifact, expectedCid: owners.cid,
            terms: { rulePreset: 'community-vote', consultation: { organiser: null, participationUrl: null, voting } } });
        expect(street.agreement.planCid).toBe(namedPlan.cid);
        expect(street.agreement.rule).toMatchObject({ electorate: 'community', binding: false, approvalConfig: null });
        expect(street.agreement.allocations).toEqual([]);
        expect(street.agreement.money.lines).toEqual([]);
        expect(street.agreement.consultation.voting).toEqual({ ...voting, codeHashes: [h(1), h(2), h(3)], households: [[h(1), h(2)], [h(3)]] });
        // The owners' draft keeps its identity: owner sign-off stays a separate agreement on the plan.
        expect(street.previousCid).toBe(owners.cid);
    });

    it('revises recipient and EUR/m² settlement on the same existing plan, deriving new cash', async () => {
        const { tools, paths, namedPlan } = await runtime();
        const original = await tools.draftAgreement({ plan: namedPlan.draftArtifact, rulePreset: 'owner-deal',
            rule: { electorate: 'community', binding: false, approvalConfig: null, lens: [], settlement: null }, title: 'Initial terms' });
        expect(defaultAllocations({ parcels: original.agreement.inputs.parcels }, original.agreement.outputs)).toHaveLength(original.agreement.outputs.length);
        const recipients = original.agreement.outputs.map(output => ({ output: output.hash, to: { kind: 'public' } }));
        const edited = await tools.editAgreement({ plan: original.draftArtifact, expectedCid: original.cid,
            terms: { rulePreset: 'owner-vote', allocations: recipients, settlement: { method: 'area', rateCentsPerM2: 10000, contributionBasisPoints: 0 } } });
        const changed = await tools.editAgreement({ plan: edited.draftArtifact, expectedCid: edited.cid,
            terms: { settlement: { method: 'area', rateCentsPerM2: 20000, contributionBasisPoints: 0 } } });
        expect(edited.agreement.planCid).toBe(namedPlan.cid);
        expect(changed.agreement.planCid).toBe(namedPlan.cid);
        expect(edited.agreement.allocations).toEqual(recipients);
        expect(edited.agreement.money.lines.length).toBeGreaterThan(0);
        expect(changed.agreement.money.lines[0].amountCents).toBeGreaterThan(edited.agreement.money.lines[0].amountCents);
        expect(Math.abs(changed.agreement.money.lines[0].amountCents - edited.agreement.money.lines[0].amountCents * 2)).toBeLessThanOrEqual(1);
        expect(original.agreement.allocations).not.toEqual(recipients);
        expect(original.agreement.rule.settlement).toBeNull();
        expect(paths).not.toContain('/plans');
        expect(paths).not.toContain('/agreements');
    });

    it('rejects design composition operations at runtime and leaves the source plan intact', async () => {
        const { tools, namedPlan } = await runtime();
        const original = await tools.draftAgreement({ plan: namedPlan.draftArtifact, rulePreset: 'community-vote' });
        await expect(tools.editAgreement({ plan: original.draftArtifact, expectedCid: original.cid,
            operations: [{ type: 'remove', ref: `design:${original.designs[0].cid}` }] })).rejects.toMatchObject({ code: 'agreement-terms-only' });
        expect(original.agreement.planCid).toBe(namedPlan.cid);
        expect(namedPlan.plan.designCids).toEqual([original.designs[0].cid]);
    });

    it('supports German authority rules, custom authority policy, lens edits and rights-holder refresh', async () => {
        const { tools, namedPlan } = await runtime();
        const original = await tools.draftAgreement({ plan: namedPlan.draftArtifact, rulePreset: 'community-vote' });
        const rights = { schema: 'parcel-rights/v1', source: { provider: 'agent-test' }, parcels: [
            { parcelId: 'A', complete: true, areaM2: null, owners: [{ ownerId: 'party-de', share: '1/1' }] }
        ] };
        const germanRegime = ApprovalRegimes.get('de-umlegung-new', ApprovalRegimes.CHECKED);
        const germanConfig = Approval.normalizeConfig({ schema: 'proposal-approval/v1', rights,
            policy: ApprovalRegimes.policyOf(germanRegime, ['authority:district']),
            regime: { id: germanRegime.id, version: germanRegime.version } });
        const firstRule = { electorate: 'owners', binding: true, approvalConfig: germanConfig,
            lens: ['9xQeWvG816bUx9EPf9HmaT23yvVMZ4vQ1B9cY6p2gYt'], settlement: { method: 'area', rateCentsPerM2: 10000, contributionBasisPoints: 1000 } };
        // Giving all the land to public breaks the scheme's 30% cap: the edit is refused with the owner and the cap.
        await expect(tools.editAgreement({ plan: original.draftArtifact, expectedCid: original.cid,
            terms: { rule: firstRule, rights, allocations: original.agreement.outputs.map(output => ({ output: output.hash, to: { kind: 'public' } })) } }))
            .rejects.toThrow(/Owner\(s\) of parcel A gives up 100% of their land; Germany — Umlegung, land developed for the first time allows at most 30%/);
        const allocations = original.agreement.outputs.map(output => ({ output: output.hash, to: { kind: 'party', ownerKey: 'parcel-owner:A' } }));
        const german = await tools.editAgreement({ plan: original.draftArtifact, expectedCid: original.cid,
            terms: { rule: firstRule, rights, allocations } });
        expect(german.agreement.rule.approvalConfig.regime).toEqual({ id: germanRegime.id, version: germanRegime.version });
        // The parcel stays its owners' abstract party; the rights name the person, only in the rule.
        expect(german.agreement.inputs.parcels[0]).not.toHaveProperty('holders');
        expect(german.agreement.rule.approvalConfig.rights.parcels[0].owners).toEqual([{ ownerId: 'party-de', share: '1/1' }]);
        const inspected = await tools.inspectAgreement({ plan: german.draftArtifact });
        expect(inspected.persons).toMatchObject({ resolved: true, persons: [{ personId: 'party-de', parcels: [{ parcelId: 'A', share: '1/1' }] }], totals: { balanced: true } });
        expect(inspected.persons.persons[0].landM2).toBeCloseTo(inspected.parties[0].assignedM2, 9);
        expect(inspected.scheme).toMatchObject({ id: 'de-umlegung-new', version: germanRegime.version, ok: true });
        expect(inspected.scheme.rules.map(rule => rule.kind)).toEqual(['cap', 'proposer']);

        const customConfig = Approval.normalizeConfig({ schema: 'proposal-approval/v1', rights,
            policy: { type: 'rules', tests: [], authorities: [{ authorityId: 'planning-board' }] } });
        const custom = await tools.editAgreement({ plan: german.draftArtifact, expectedCid: german.cid, terms: { rule: {
            ...firstRule, approvalConfig: customConfig, lens: ['11111111111111111111111111111112'],
            settlement: { method: 'area', rateCentsPerM2: 10000, contributionBasisPoints: 0 }
        } } });
        expect(custom.agreement.rule.approvalConfig.policy).toMatchObject({ type: 'rules', authorities: [{ authorityId: 'planning-board' }] });
        expect(custom.agreement.rule.approvalConfig).not.toHaveProperty('regime');
        expect(custom.agreement.rule.lens).toEqual(['11111111111111111111111111111112']);
        expect(german.agreement.rule.lens).toEqual(firstRule.lens);
    });

    it('keeps unresolved Colombian ownership draftable, then counts holders rather than parcels through MCP', async () => {
        const { tools, namedPlan } = await runtime();
        const co = ApprovalRegimes.latest('co-readjustment');
        const rule = { electorate: 'owners', binding: false, lens: [],
            approvalConfig: { schema: 'proposal-approval/v1', rights: null,
                regime: { id: co.id, version: co.version }, policy: ApprovalRegimes.policyOf(co, ['authority']) },
            settlement: { method: 'area', rateCentsPerM2: 10000, contributionBasisPoints: 0 } };
        const original = await tools.draftAgreement({ plan: namedPlan.draftArtifact, rule });
        expect((await tools.inspectAgreement({ plan: original.draftArtifact })).scheme)
            .toMatchObject({ ok: null, rules: [{ kind: 'parties', actual: null, required: 2, ok: null }] });
        const rights = { schema: 'parcel-rights/v1', source: { provider: 'upload', reference: 'synthetic-test' },
            parcels: [{ parcelId: 'A', complete: true, areaM2: original.agreement.inputs.parcels[0].areaM2,
                owners: [{ ownerId: 'person-one', share: '1/2' }, { ownerId: 'person-two', share: '1/2' }] }] };
        const resolved = await tools.editAgreement({ plan: original.draftArtifact, expectedCid: original.cid, terms: { rights } });
        expect((await tools.inspectAgreement({ plan: resolved.draftArtifact })).scheme)
            .toMatchObject({ ok: true, rules: [{ kind: 'parties', actual: 2, required: 2 }] });
        for (const key of ['planCid', 'allocations', 'money']) expect(resolved.agreement[key]).toEqual(original.agreement[key]);
        expect(resolved.cid).not.toBe(original.cid);
        rights.parcels[0].owners = [{ ownerId: 'person-one', share: '1/1' }];
        await expect(tools.editAgreement({ plan: original.draftArtifact, expectedCid: original.cid, terms: { rights } }))
            .rejects.toThrow(/land has 1 distinct owners/);
    });

    it('settles by value through MCP, reports the valuation and the scheme check, and refuses an area deal under a value scheme', async () => {
        const { tools, namedPlan } = await runtime();
        const first = await tools.draftAgreement({ plan: namedPlan.draftArtifact, rulePreset: 'community-vote' });
        const outputs = first.agreement.outputs;
        const valuation = { inputs: [{ parcelId: 'A', unitValueCents: 10000 }], outputs: outputs.map(output => ({ output: output.hash, unitValueCents: 25000 })) };
        const settlement = { method: 'value', rateCentsPerM2: 0, contributionBasisPoints: 0 };
        const allocations = outputs.map(output => ({ output: output.hash, to: { kind: 'party', ownerKey: 'parcel-owner:A' } }));
        const drafted = await tools.draftAgreement({ plan: namedPlan.draftArtifact, rulePreset: 'owner-vote', settlement, valuation, allocations });
        expect(drafted.agreement.rule.settlement).toEqual(settlement);
        expect(drafted.agreement.valuation).toEqual(valuation);
        // One owner keeps all the land: entitled to all of its value, no cash moves.
        expect(drafted.agreement.money.lines).toEqual([]);
        const inspected = await tools.inspectAgreement({ plan: drafted.draftArtifact });
        expect(inspected.valuation).toEqual(valuation);
        expect(inspected).toMatchObject({ valued: true, scheme: null });
        expect(inspected.distributableValueCents).toBe(inspected.parties[0].entitlementValueCents);
        expect(inspected.parties[0].contributedValueCents).toBeLessThan(inspected.parties[0].assignedValueCents);
        // A value is required for every piece: a draft that leaves one out is refused.
        await expect(tools.draftAgreement({ plan: namedPlan.draftArtifact, rulePreset: 'owner-vote', settlement, allocations, valuation: { inputs: valuation.inputs, outputs: [] } }))
            .rejects.toThrow(/value per m²/);
        // Gujarat distributes by value and charges half of the increment: the same deal under it pays half of the gain.
        const gujarat = ApprovalRegimes.latest('in-gj-tps');
        const rights = { schema: 'parcel-rights/v1', source: { provider: 'agent-test' }, parcels: [{ parcelId: 'A', complete: true, areaM2: null, owners: [{ ownerId: 'party-in', share: '1/1' }] }] };
        const config = Approval.normalizeConfig({ schema: 'proposal-approval/v1', rights, policy: ApprovalRegimes.policyOf(gujarat, ['authority:state']), regime: { id: gujarat.id, version: gujarat.version } });
        const rule = { electorate: 'owners', binding: true, approvalConfig: config, lens: ['9xQeWvG816bUx9EPf9HmaT23yvVMZ4vQ1B9cY6p2gYt'], settlement };
        const edited = await tools.editAgreement({ plan: drafted.draftArtifact, expectedCid: drafted.cid, terms: { rule, rights,
            allocations } });
        const editedInspection = await tools.inspectAgreement({ plan: edited.draftArtifact });
        const owner = editedInspection.parties[0];
        const gainCents = -Math.round((owner.entitlementValueCents - owner.contributedValueCents) / 2);
        expect(edited.agreement.money.lines).toEqual([{ ownerKey: 'parcel-owner:A', amountCents: gainCents }]);
        // The one person behind the party pays all of it.
        expect(editedInspection.persons.persons).toMatchObject([{ personId: 'party-in', cashCents: gainCents }]);
        expect(drafted.persons).toBeNull();
        expect((await tools.inspectAgreement({ plan: edited.draftArtifact })).scheme).toMatchObject({ id: 'in-gj-tps', ok: true });
        await expect(tools.editAgreement({ plan: edited.draftArtifact, expectedCid: edited.cid, terms: { settlement: { method: 'area', rateCentsPerM2: 10000, contributionBasisPoints: 0 }, valuation: null } }))
            .rejects.toThrow(/distributes by land value; this agreement settles by surface area/);
        // The schema accepts the value method and the valuation (mcp-discovery.test.js reads the scheme catalogue).
        const draft = schemas().get('ugt_draft_agreement');
        expect(draft.parse({ plan: namedPlan.plan, settlement, valuation }).valuation).toEqual(valuation);
        expect(draft.safeParse({ plan: namedPlan.plan, settlement: { method: 'worth', rateCentsPerM2: 0, contributionBasisPoints: 0 } }).success).toBe(false);
    });

    it('adds, edits and removes affected neighbours through MCP, supporting method-based and fixed compensation', async () => {
        const { tools, namedPlan } = await runtime();
        const method = AgreementRecord.NEIGHBOUR_PRESETS[0].method;
        const strongSuburbs = { multipleBasisPoints: 15000, method, preset: { id: 'gb-strong-suburbs', version: '2026-11-27' } };
        const waiver = { parcelId: 'B', effect: 'waiver', rights: ['daylight'], readings: [{ kind: 'sky', before: 30, after: 21, guide: 27, grade: 'fail' }], considerationCents: 250000 };
        const fixedComp = { parcelId: 'C', effect: 'compensation', rights: ['garden'], considerationCents: 150000 };
        const methodComp = { parcelId: 'C', effect: 'compensation', rights: ['garden'], considerationCents: null };
        const drafted = await tools.draftAgreement({ plan: namedPlan.draftArtifact, rulePreset: 'owner-vote', affected: [waiver, fixedComp], neighbourCompensation: strongSuburbs,
            settlement: { method: 'none', rateCentsPerM2: 0, contributionBasisPoints: 0 } });
        expect(drafted.agreement.affected.map(entry => [entry.parcelId, entry.effect, entry.considerationCents])).toEqual([['B', 'waiver', 250000], ['C', 'compensation', 150000]]);
        expect(drafted.agreement.money.lines).toEqual([{ ownerKey: 'parcel-owner:B', amountCents: 250000 }, { ownerKey: 'parcel-owner:C', amountCents: 150000 }]);
        expect(drafted.agreement.rule.neighbourCompensation).toEqual(strongSuburbs);
        const inspected = await tools.inspectAgreement({ plan: drafted.draftArtifact });
        expect(inspected.affected.map(entry => entry.parcelId)).toEqual(['B', 'C']);
        expect(inspected.neighbourCompensation).toEqual(strongSuburbs);
        expect(inspected.parties.filter(party => party.affected).map(party => [party.ownerKey, party.cashCents])).toEqual([['parcel-owner:B', 250000], ['parcel-owner:C', 150000]]);
        expect(inspected.cashSchedule.sponsorCents).toBe(-400000);
        // Removing the waiver and the rule keeps the fixed compensation amount directly.
        const edited = await tools.editAgreement({ plan: drafted.draftArtifact, expectedCid: drafted.cid, terms: { affected: [fixedComp], neighbourCompensation: null } });
        expect(edited.agreement.affected.map(entry => [entry.parcelId, entry.considerationCents])).toEqual([['C', 150000]]);
        expect(edited.agreement.rule).not.toHaveProperty('neighbourCompensation');
        const cleared = await tools.editAgreement({ plan: edited.draftArtifact, expectedCid: edited.cid, terms: { affected: null } });
        expect(cleared.agreement).not.toHaveProperty('affected');
        expect(cleared.agreement.money.lines).toEqual([]);
        // An input parcel is no neighbour; method-based compensation without a method is refused.
        await expect(tools.editAgreement({ plan: edited.draftArtifact, expectedCid: edited.cid, terms: { affected: [{ ...waiver, parcelId: 'A' }] } }))
            .rejects.toThrow(/input parcel/);
        await expect(tools.editAgreement({ plan: edited.draftArtifact, expectedCid: edited.cid, terms: { affected: [methodComp], neighbourCompensation: { multipleBasisPoints: 15000 } } }))
            .rejects.toThrow(/method for establishing/);
        // A community vote compensates neighbours by rule (considerationCents null) with no waiver and no cash line.
        const voted = await tools.draftAgreement({ plan: namedPlan.draftArtifact, rulePreset: 'community-vote', affected: [methodComp], neighbourCompensation: strongSuburbs });
        expect(voted.agreement.rule).toMatchObject({ electorate: 'community', neighbourCompensation: strongSuburbs });
        expect(voted.agreement.affected.map(entry => [entry.parcelId, entry.effect, entry.considerationCents])).toEqual([['C', 'compensation', null]]);
        expect(voted.agreement.money.lines).toEqual([]);
        const votedInspection = await tools.inspectAgreement({ plan: voted.draftArtifact });
        expect(votedInspection.affected.map(entry => [entry.parcelId, entry.considerationCents])).toEqual([['C', null]]);
        expect(votedInspection.neighbourCompensation).toEqual(strongSuburbs);
        await expect(tools.editAgreement({ plan: voted.draftArtifact, expectedCid: voted.cid, terms: { affected: [waiver, methodComp] } }))
            .rejects.toThrow(/cannot take a waiver/);
        // Optional fixed amount on a community vote stays exact even when neighbourCompensation is cleared.
        const revote = await tools.editAgreement({ plan: voted.draftArtifact, expectedCid: voted.cid, terms: { affected: [fixedComp], neighbourCompensation: null } });
        expect(revote.agreement.affected.map(entry => [entry.parcelId, entry.considerationCents])).toEqual([['C', 150000]]);
        // A Strong Suburbs street vote starts at the Strong Suburbs preset (150% + method) when none is given; null keeps 1×.
        const consultation = { organiser: null, participationUrl: null, voting: { schema: 'community-voting/v2', id: '0b7f3a52-4c1e-4d8a-9f2b-6a1c3e5d7f90',
            codeHashes: ['a'.repeat(64)], rule: { id: 'gb-street-vote-strong-suburbs', version: '2026-11-25' } } };
        const strongVote = await tools.draftAgreement({ plan: namedPlan.draftArtifact, rulePreset: 'community-vote', consultation, affected: [methodComp] });
        expect(strongVote.agreement.rule.neighbourCompensation).toEqual(strongSuburbs);
        expect(strongVote.agreement.affected[0].considerationCents).toBeNull();
        const plainVote = await tools.draftAgreement({ plan: namedPlan.draftArtifact, rulePreset: 'community-vote', consultation, affected: [fixedComp], neighbourCompensation: null });
        expect(plainVote.agreement.rule).not.toHaveProperty('neighbourCompensation');
        // The voted street's plots are voters: one that is not a corner plot is refused as a neighbour.
        const street = { name: 'Hughes Road', osmWayIds: ['11'], part: 'street', side: 'both', parcelIds: ['C', 'D'], corners: [{ parcelId: 'D', streets: ['Cross Road'] }] };
        await expect(tools.draftAgreement({ plan: namedPlan.draftArtifact, rulePreset: 'community-vote', affected: [methodComp],
            consultation: { ...consultation, voting: { ...consultation.voting, street } } })).rejects.toThrow(/on the street that votes/);
        // Turning an owners' agreement into a vote keeps its compensated neighbours.
        const turned = await tools.editAgreement({ plan: edited.draftArtifact, expectedCid: edited.cid, terms: { rulePreset: 'community-vote' } });
        expect(turned.agreement.affected.map(entry => [entry.parcelId, entry.effect])).toEqual([['C', 'compensation']]);
        expect(turned.agreement.money.lines).toEqual([]);
        const edit = schemas().get('ugt_edit_agreement');
        expect(edit.safeParse({ plan: namedPlan.plan, expectedCid: drafted.cid, terms: { affected: [{ ...waiver, rights: ['view'] }] } }).success).toBe(false);
        expect(edit.safeParse({ plan: namedPlan.plan, expectedCid: drafted.cid, terms: { affected: [methodComp], neighbourCompensation: strongSuburbs } }).success).toBe(true);
    });

    it('preserves explicit currency when terms select another existing named plan', async () => {
        const { tools, park, namedPlan } = await runtime();
        const other = await tools.draftPlan({ designs: [park.design], title: 'Another existing plan' });
        const original = await tools.draftAgreement({ plan: namedPlan.draftArtifact, rulePreset: 'community-vote', currency: 'GBP' });
        const revised = await tools.editAgreement({ plan: original.draftArtifact, expectedCid: original.cid,
            terms: { plan: other.draftArtifact } });
        expect(revised.agreement.planCid).toBe(other.cid);
        expect(revised.agreement.money.currency).toBe('GBP');
    });
});
