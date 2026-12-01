// Affected parcels: neighbours who give a right (light, a garden limit) and no land, as parties of an
// owners' agreement, and compensated neighbours as terms of a community vote. Covers the record (shape, consideration, cash lines, validation, published
// object), the approval engine (a waiver needs its owners' approval whatever the tests count), the
// derived persons, the HTTP publication check and the lens member's check of a waiver's rights.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import { generateKeyPairSync, sign } from 'node:crypto';
import { Keypair } from '@solana/web3.js';
import { validateAgreementContent } from '../routes/agreements.js';
import { createApprovalAttester, fileRegistry } from '../lens/approval.js';

const require = createRequire(import.meta.url);
const record = require('../../frontend/js/agreement-record.js');
const approval = require('../../frontend/js/proposals/approval.js');
const persons = require('../../frontend/js/agreement-persons.js');
const Cid = require('../../frontend/js/cid.js');
const PlanRecord = require('../../frontend/js/plan-record.js');
const LensCore = require('../../frontend/js/lens-core.js');

const LAYOUT_CID = Cid.cidOfObject({ schema: 'design/v1', goal: 'building', title: 'Raise the terrace' });
const PLAN_CONTENT = PlanRecord.create('Terrace', [LAYOUT_CID], { at: '51.5,-0.12,18', mode: '2d' });
const PLAN = { cid: Cid.cidOfObject(PLAN_CONTENT), content: PLAN_CONTENT };
const MEMBER = '7Np41oeYqPefeNQEHSv1UDhYrehxin3NStELsSKCT4K2';
const PARCEL = { type: 'Polygon', coordinates: [[[-0.12, 51.5], [-0.1198, 51.5], [-0.1198, 51.5002], [-0.12, 51.5002], [-0.12, 51.5]]] };
const HOME = 'parcel-owner:t1', NEXT_DOOR = 'parcel-owner:t2', BEHIND = 'parcel-owner:t3';
const RIGHTS = {
    schema: 'parcel-rights/v1', source: { provider: 'upload' },
    parcels: [
        { parcelId: 't1', complete: true, areaM2: 200, owners: [{ ownerId: 'ana', share: '1/1' }] },
        { parcelId: 't2', complete: true, areaM2: null, owners: [{ ownerId: 'ben', share: '1/2' }, { ownerId: 'cleo', share: '1/2' }] },
        { parcelId: 't3', complete: true, areaM2: null, owners: [{ ownerId: 'dan', share: '1/1' }] }
    ]
};
const reading = { kind: 'sky', before: 31.2, after: 22.4, guide: 27, grade: 'fail' };

// One terrace house raised on its own plot (t1), its neighbour next door (t2) waiving daylight for
// £5,000, and the house behind (t3) compensated with a fixed £10,000 payment (binding owners' agreement).
function agreement({ affected, neighbourCompensation, binding = true, settlement = { method: 'none', rateCentsPerM2: 0, contributionBasisPoints: 0 } } = {}) {
    const output = { hash: record.outputHash(PARCEL), pieceId: 't1#1', areaM2: 200, fromParcelIds: ['t1'], producedBy: 'design-1', role: 'parcel', geometry: PARCEL };
    return record.settle({
        schema: 'agreement/v1', id: 'ag-terrace', title: 'Terrace mansard', city: 'london', createdAt: '2026-11-27T10:00:00.000Z', updatedAt: null,
        plan: { cid: PLAN.cid, content: JSON.parse(JSON.stringify(PLAN_CONTENT)) },
        designs: [{ proposalId: 'design-1', title: 'Raise the terrace', goal: 'building', cid: LAYOUT_CID }],
        inputs: { parcels: [{ parcelId: 't1', areaM2: 200 }], openGroundM2: 0 },
        outputs: [output],
        allocations: [{ output: output.hash, to: { kind: 'party', ownerKey: HOME } }],
        money: { currency: 'GBP', lines: [] },
        valuation: null,
        affected: affected ?? [
            { parcelId: 't2', effect: 'waiver', rights: ['daylight'], readings: [reading], considerationCents: 500000 },
            { parcelId: 't3', effect: 'compensation', rights: ['sunlight', 'garden'], considerationCents: 1000000 }
        ],
        rule: { electorate: 'owners', binding, lens: [MEMBER], settlement,
            ...(neighbourCompensation ? { neighbourCompensation } : {}),
            approvalConfig: { schema: 'proposal-approval/v1', rights: RIGHTS, policy: { type: 'unanimous' } } },
        deadline: null
    });
}
const STRONG_SUBURBS_METHOD = record.NEIGHBOUR_PRESETS[0].method;
const STRONG_SUBURBS = { multipleBasisPoints: 15000, method: STRONG_SUBURBS_METHOD, preset: { id: 'gb-strong-suburbs', version: '2026-11-27' } };
const codes = list => list.map(row => row.code);
// The same plan put to a community vote (a street vote): no allocations, no cash, a voter list; the
// house behind on another street (t3) compensated under Strong Suburbs' 150% + valuation method (no fixed amount).
const VOTING = { schema: 'community-voting/v2', id: '0b7f3a52-4c1e-4d8a-9f2b-6a1c3e5d7f90', codeHashes: ['a'.repeat(64), 'b'.repeat(64)] };
function vote({ affected, neighbourCompensation = STRONG_SUBURBS, voting = VOTING } = {}) {
    const owners = agreement();
    return record.settle({ ...owners, allocations: [], money: { currency: 'GBP', lines: [] },
        affected: affected ?? [{ parcelId: 't3', effect: 'compensation', rights: ['outlook'], readings: [{ kind: 'boundary', before: 19.3, after: 48.4, guide: 30, grade: 'fail' }] }],
        rule: { electorate: 'community', binding: false, approvalConfig: null, lens: [], ...(neighbourCompensation ? { neighbourCompensation } : {}) },
        consultation: { organiser: null, participationUrl: null, voting } });
}

describe('affected parcels in the agreement record', () => {
    it('pays each affected party its fixed consideration from the sponsor without applying the multiplier', () => {
        const settled = agreement({ neighbourCompensation: STRONG_SUBURBS });
        expect(settled.affected.find(entry => entry.parcelId === 't3').considerationCents).toBe(1000000);
        expect(settled.money.lines).toEqual([{ ownerKey: NEXT_DOOR, amountCents: 500000 }, { ownerKey: BEHIND, amountCents: 1000000 }]);
        expect(record.validate(settled)).toMatchObject({ valid: true, errors: [] });
        const ledger = record.ledger(settled);
        expect(ledger.parties.filter(party => party.affected).map(party => [party.ownerKey, party.contributedM2, party.assignedM2, party.cashCents]))
            .toEqual([[NEXT_DOOR, 0, 0, 500000], [BEHIND, 0, 0, 1000000]]);
        expect(ledger.parties.find(party => party.ownerKey === NEXT_DOOR).displayName).toBe('Owner(s) of parcel t2');
        // The sponsor funds both payments.
        expect(ledger.money.sponsorCents).toBe(-1500000);
    });

    it('requires a fixed amount on a binding owners\' agreement, and allows method-based compensation on a nonbinding owners\' poll', () => {
        const bindingNull = agreement({ binding: true, neighbourCompensation: STRONG_SUBURBS,
            affected: [{ parcelId: 't3', effect: 'compensation', rights: ['garden'], considerationCents: null }] });
        expect(codes(record.validate(bindingNull).errors)).toContain('affected-amount-required');
        const pollNull = agreement({ binding: false, neighbourCompensation: STRONG_SUBURBS,
            affected: [{ parcelId: 't3', effect: 'compensation', rights: ['garden'], considerationCents: null }] });
        expect(record.validate(pollNull)).toMatchObject({ valid: true, errors: [] });
        expect(pollNull.money.lines).toEqual([]);
        // Without a method in Rules, method-based compensation is refused.
        const noMethod = agreement({ binding: false, neighbourCompensation: { multipleBasisPoints: 15000 },
            affected: [{ parcelId: 't3', effect: 'compensation', rights: ['garden'], considerationCents: null }] });
        expect(codes(record.validate(noMethod).errors)).toContain('neighbour-method-required');
    });

    it('refuses a preset whose multiple differs, an unknown preset, a bad method and a multiple that is not positive', () => {
        expect(codes(record.affectedIssues(agreement({ neighbourCompensation: { ...STRONG_SUBURBS, multipleBasisPoints: 20000 } })))).toEqual(['neighbour-multiple']);
        expect(codes(record.affectedIssues(agreement({ neighbourCompensation: { multipleBasisPoints: 15000, preset: { id: 'nowhere', version: '1' } } })))).toEqual(['neighbour-multiple']);
        expect(codes(record.affectedIssues(agreement({ neighbourCompensation: { multipleBasisPoints: 0 } })))).toEqual(['neighbour-multiple']);
        expect(codes(record.affectedIssues(agreement({ neighbourCompensation: { multipleBasisPoints: 15000, method: '   ' } })))).toEqual(['neighbour-method']);
        expect(codes(record.affectedIssues(agreement({ neighbourCompensation: { multipleBasisPoints: 15000, method: 'x'.repeat(501) } })))).toEqual(['neighbour-method']);
        // Checked against Strong Suburbs paras 54–57 on 2026-11-27 (150% of the loss of market value, para. 55).
        expect(record.NEIGHBOUR_PRESETS.find(preset => preset.id === 'gb-strong-suburbs')).toMatchObject({ multipleBasisPoints: 15000, verified: true, method: STRONG_SUBURBS_METHOD });
        expect(record.NEIGHBOUR_PRESETS.find(preset => preset.id === 'gb-strong-suburbs').source.name).toMatch(/paras 54–57/);
    });

    it('refuses an affected parcel that is an input, unknown rights or effects, other without a note, negative amounts and bad readings', () => {
        const issues = raw => codes(record.validate(agreement({ affected: [raw] })).errors);
        expect(issues({ parcelId: 't1', effect: 'waiver', rights: ['daylight'] })).toContain('affected-input');
        expect(issues({ parcelId: 't2', effect: 'gift', rights: ['daylight'] })).toContain('affected-effect');
        expect(issues({ parcelId: 't2', effect: 'waiver', rights: ['view'] })).toContain('affected-rights');
        expect(issues({ parcelId: 't2', effect: 'waiver', rights: [] })).toContain('affected-rights');
        expect(issues({ parcelId: 't2', effect: 'waiver', rights: ['other'] })).toContain('affected-note');
        expect(issues({ parcelId: 't2', effect: 'waiver', rights: ['other'], note: 'Right to light over the yard' })).toEqual([]);
        expect(issues({ parcelId: 't2', effect: 'waiver', rights: ['daylight'], considerationCents: -100 })).toContain('affected-amount');
        expect(issues({ parcelId: 't2', effect: 'waiver', rights: ['daylight'], considerationCents: 10.5 })).toContain('affected-amount');
        expect(issues({ parcelId: 't3', effect: 'compensation', rights: ['garden'], considerationCents: -1 })).toContain('affected-amount');
        expect(issues({ parcelId: 't2', effect: 'waiver', rights: ['daylight'], readings: [{ ...reading, kind: 'noise' }] })).toContain('affected-reading');
        expect(() => record.normalize({ ...agreement(), affected: [{ parcelId: 't2', effect: 'waiver', rights: ['daylight'] }, { parcelId: 't2', effect: 'waiver', rights: ['daylight'] }] }))
            .toThrow(/listed twice/);
    });

    it('refuses stored cash that differs from the settled fixed amounts', () => {
        const settled = agreement({ neighbourCompensation: STRONG_SUBURBS });
        const raised = JSON.parse(JSON.stringify(settled));
        raised.money.lines.find(line => line.ownerKey === NEXT_DOOR).amountCents = 600000;
        expect(codes(record.validate(raised).errors)).toContain('money-unbalanced');
    });

    it('is for owners\' agreements and community votes, never crowdfunding', () => {
        const funding = { ...agreement(), rule: { electorate: 'investors', binding: true, approvalConfig: null, lens: [] }, allocations: [], money: { currency: 'GBP', lines: [] }, consultation: null };
        expect(codes(record.affectedIssues(funding))).toContain('affected-electorate');
        expect(codes(record.affectedIssues(vote()))).toEqual([]);
    });

    it('publishes the affected parcels only when there are any, so other agreements keep their bytes', () => {
        const object = record.published(agreement({ neighbourCompensation: STRONG_SUBURBS }), null, { requireSponsor: false });
        expect(object.affected.map(entry => [entry.parcelId, entry.effect, entry.considerationCents])).toEqual([['t2', 'waiver', 500000], ['t3', 'compensation', 1000000]]);
        expect(object.affected[0].readings).toEqual([reading]);
        expect(object.rule.neighbourCompensation).toEqual(STRONG_SUBURBS);
        const plain = record.published(agreement({ affected: [] }), null, { requireSponsor: false });
        expect(plain).not.toHaveProperty('affected');
        expect(plain.rule).not.toHaveProperty('neighbourCompensation');
    });

    it('puts the affected parcels into the default rights snapshot with no area, and only waivers into the approval subject', () => {
        const settled = agreement();
        expect(record.approvalSubject(settled)).toMatchObject({ cadastreParcelIds: ['t1'], waiverParcelIds: ['t2'] });
        expect(record.approvalSubject(agreement({ affected: [] }))).not.toHaveProperty('waiverParcelIds');
        const rights = record.rightsFromInputs(settled.inputs, () => [], settled.affected);
        expect(rights.parcels.map(row => [row.parcelId, row.areaM2, row.complete])).toEqual([['t1', 200, false], ['t2', null, false], ['t3', null, false]]);
    });
});

describe('compensated neighbours in a community vote', () => {
    it('supports rule-based compensation (multiplier + method, no per-house amount) and optional fixed compensation (no multiplier)', () => {
        const byMethod = vote();
        expect(byMethod.affected[0].considerationCents).toBeNull();
        expect(byMethod.money.lines).toEqual([]);
        expect(record.validate(byMethod)).toMatchObject({ valid: true, errors: [] });
        // Without a valuation method, rule-based compensation is refused.
        expect(codes(record.validate(vote({ neighbourCompensation: null })).errors)).toContain('neighbour-method-required');
        // Optional fixed compensation amount per neighbour works directly without applying the multiplier.
        const fixed = vote({ affected: [{ parcelId: 't3', effect: 'compensation', rights: ['outlook'], considerationCents: 750000 }] });
        expect(fixed.affected[0].considerationCents).toBe(750000);
        expect(fixed.money.lines).toEqual([]);
        expect(record.validate(fixed)).toMatchObject({ valid: true, errors: [] });
        // Fixed compensation needs no valuation method in Rules.
        expect(record.validate(vote({ neighbourCompensation: null, affected: [{ parcelId: 't3', effect: 'compensation', rights: ['outlook'], considerationCents: 750000 }] })).valid).toBe(true);
    });

    it('adds no consent to the vote: no waiver, and no neighbour in the approval subject', () => {
        expect(record.approvalSubject(vote())).not.toHaveProperty('waiverParcelIds');
        const waiver = vote({ affected: [{ parcelId: 't2', effect: 'waiver', rights: ['daylight'], considerationCents: 500000 }] });
        expect(codes(record.validate(waiver).errors)).toEqual(['affected-vote-waiver']);
        expect(record.approvalSubject(waiver)).not.toHaveProperty('waiverParcelIds');
    });

    it('refuses a plot of the block that votes: its owners are voters', () => {
        const block = { ...VOTING, block: { parcelSourceId: 'gb-hmlr', parcelIds: ['t3', 't5'] } };
        expect(codes(record.validate(vote({ voting: block })).errors)).toEqual(['affected-voter']);
        expect(record.validate(vote({ voting: { ...VOTING, block: { parcelSourceId: 'gb-hmlr', parcelIds: ['t5'] } } })).valid).toBe(true);
    });

    it('refuses a plot on the voted street unless it is a corner plot also on another street (paras 51–52, 80.3)', () => {
        const street = { name: 'Calbourne Avenue', osmWayIds: ['101'], part: 'street', side: 'both', parcelIds: ['t3', 't4', 't5'], corners: [{ parcelId: 't5', streets: ['Ravenna Road'] }] };
        const onStreet = vote({ voting: { ...VOTING, street } });
        expect(codes(record.validate(onStreet).errors)).toEqual(['affected-voter']);
        expect(record.validate(onStreet).errors[0].message).toMatch(/on the street that votes/);
        const corner = vote({ voting: { ...VOTING, street }, affected: [{ parcelId: 't5', effect: 'compensation', rights: ['outlook'] }] });
        expect(record.validate(corner)).toMatchObject({ valid: true, errors: [] });
        const NOW_MS = Date.parse('2026-11-27T12:00:00.000Z');
        expect(validateAgreementContent(record.published(onStreet, null, { requireSponsor: false }), { now: NOW_MS }))
            .toMatchObject({ ok: false, section: 'neighbours', error: expect.stringMatching(/on the street that votes/) });
        expect(validateAgreementContent(record.published(corner, null, { requireSponsor: false }), { now: NOW_MS })).toMatchObject({ ok: true });
    });

    it('needs a named street to list the plots along it, when saved and when published', () => {
        const street = { name: 'Calbourne Avenue', osmWayIds: ['101'], part: 'street', side: 'both' };
        const unlisted = vote({ voting: { ...VOTING, street } });
        expect(codes(record.validate(unlisted).errors)).toEqual(['voting-street-plots-missing']);
        const NOW_MS = Date.parse('2026-11-27T12:00:00.000Z');
        expect(validateAgreementContent(record.published(unlisted, null, { requireSponsor: false }), { now: NOW_MS }))
            .toMatchObject({ ok: false, section: 'consultation', error: expect.stringMatching(/list the plots along it/) });
    });

    it('starts a Strong Suburbs or Create Mews vote at the Strong Suburbs multiple and method, by its ballot rule or its plan\'s code', () => {
        const preset = record.defaultNeighbourCompensation;
        expect(preset({ voting: { rule: { id: 'gb-street-vote-strong-suburbs', version: '2026-11-27' } } })).toEqual(STRONG_SUBURBS);
        // Create Mews para 34 (p. 60): neighbours not on the block are compensated as in Strong Suburbs.
        expect(preset({ voting: { rule: { id: 'gb-block-vote-create-mews', version: '2026-11-27' } } })).toEqual(STRONG_SUBURBS);
        expect(preset({ planContent: { codes: [{ id: 'gb-strong-suburbs-street-code', version: '2021' }] } })).toEqual(STRONG_SUBURBS);
        expect(preset({ planContent: { codes: [{ id: 'gb-create-mews-block-code', version: '2022' }] } })).toEqual(STRONG_SUBURBS);
        expect(preset({ voting: { rule: { id: 'gb-street-vote-consultation-2023', version: '2026-11-25' } } })).toBeNull();
        expect(preset()).toBeNull();
    });

    it('publishes the neighbours, multiple and valuation method with the vote, and the index accepts and refuses them as the record does', () => {
        const object = record.published(vote(), null, { requireSponsor: false });
        expect(object.affected).toEqual([{ parcelId: 't3', effect: 'compensation', rights: ['outlook'], note: null,
            readings: [{ kind: 'boundary', before: 19.3, after: 48.4, guide: 30, grade: 'fail' }], considerationCents: null }]);
        expect(object.rule.neighbourCompensation).toEqual(STRONG_SUBURBS);
        expect(object.money.lines).toEqual([]);
        const NOW_MS = Date.parse('2026-11-27T12:00:00.000Z');
        expect(validateAgreementContent(object, { now: NOW_MS })).toMatchObject({ ok: true });
        const waiver = JSON.parse(JSON.stringify(object));
        waiver.affected[0].effect = 'waiver';
        expect(validateAgreementContent(waiver, { now: NOW_MS })).toMatchObject({ ok: false, section: 'neighbours', error: expect.stringMatching(/cannot take a waiver/) });
        const noMethod = JSON.parse(JSON.stringify(object));
        delete noMethod.rule.neighbourCompensation.method;
        expect(validateAgreementContent(noMethod, { now: NOW_MS })).toMatchObject({ ok: false, section: 'neighbours', error: expect.stringMatching(/method for establishing/) });
        const empty = JSON.parse(JSON.stringify(object));
        empty.affected = [];
        expect(validateAgreementContent(empty, { now: NOW_MS })).toMatchObject({ ok: false, section: 'neighbours' });
        // A vote still moves no cash: a money line to the neighbour is refused.
        const paid = JSON.parse(JSON.stringify(object));
        paid.money.lines = [{ ownerKey: BEHIND, amountCents: 3000000 }];
        expect(validateAgreementContent(paid, { now: NOW_MS })).toMatchObject({ ok: false, section: 'money' });
    });

    it('lists each compensated plot with its readings, valuation method and multiple in the record, and estimates payouts locally', () => {
        const panel = require('../../frontend/js/agreement-panel.js');
        const presentation = require('../../frontend/js/agreement-presentation.js');
        expect(presentation.estimateCompensationCents(500000, 15000)).toBe(750000);
        expect(presentation.estimateCompensationCents(-1, 15000)).toBeNull();
        const value = vote();
        const html = panel.recordHtml({ agreement: value, ledger: { rows: [], sponsor: '', error: null }, rule: panel.ruleSummary(value.rule), deadline: '', lens: [], threshold: null });
        const row = html.slice(html.indexOf('data-agreement-affected-table'));
        expect(row).toContain('Angle from the plot boundary: 19° → 48° (guide 30°), beyond a guide');
        expect(row).toContain('By valuation method (1.5×)');
        expect(row).toMatch(/Compensation is 1\.5× the market-value loss\./);
        expect(row).toContain(STRONG_SUBURBS_METHOD);
        expect(row).toContain('Strong Suburbs: 150% of the loss in market value (paras 54–57)');
        expect(row).toContain('data-agreement-affected-vote');
        // Static record omits the interactive estimator; interactive panel renders it for rule-based rows.
        expect(row).not.toContain('data-agreement-compensation-estimator');
    });
});

describe('a waiver in the approval engine', () => {
    const subject = () => record.approvalSubject(agreement());

    it('makes the waiving neighbour\'s owners parties that no test counts', () => {
        const state = approval.inspect(subject());
        expect(state).toMatchObject({ ready: true, ownerIds: ['ana'], waiverIds: ['ben', 'cleo'] });
        expect(state.partyIds).toEqual(['ana', 'ben', 'cleo']);
        expect(approval.partyLabel('ben', state)).toBe('Neighbour A');
        // The compensated neighbour is no party to the decision.
        expect(state.partyIds).not.toContain('dan');
    });

    it('passes only once every owner of the waiver parcel approved, whatever the area tally', () => {
        expect(approval.tally(subject(), ['ana'])).toMatchObject({ supportMet: true, waiverMet: false, passed: false, waivers: [{ parcelId: 't2', approved: false }] });
        expect(approval.tally(subject(), ['ana', 'ben'])).toMatchObject({ waiverMet: false, passed: false });
        expect(approval.tally(subject(), ['ana', 'ben', 'cleo'])).toMatchObject({ waiverMet: true, passed: true });
        // The neighbours' approval never counts towards the owners' tests.
        expect(approval.tally(subject(), ['ben', 'cleo'])).toMatchObject({ supportMet: false, passed: false });
    });

    it('is not ready while the waiver parcel\'s owners are unknown, and changes the context hash', () => {
        const unknown = JSON.parse(JSON.stringify(subject()));
        unknown.approvalConfig.rights.parcels[1] = { parcelId: 't2', complete: false, areaM2: null, owners: [] };
        expect(approval.inspect(unknown)).toMatchObject({ ready: false, reason: 'incomplete-rights', missingParcelIds: ['t2'] });
        const { waiverParcelIds, ...without } = subject();
        expect(waiverParcelIds).toEqual(['t2']);
        expect(approval.contextHash(subject())).not.toBe(approval.contextHash(without));
        expect(approval.contextContent(without)).not.toHaveProperty('waiverParcelIds');
        expect(() => approval.contextContent({ ...without, waiverParcelIds: ['t1'] })).toThrow(/input parcel/);
    });
});

describe('persons behind affected parties', () => {
    it('splits a neighbour party\'s consideration over its owners, who put in no land', () => {
        const derived = persons.personPositions(agreement(), RIGHTS);
        const byId = new Map(derived.persons.map(person => [person.personId, person]));
        expect(byId.get('ben')).toMatchObject({ contributedM2: 0, landM2: 0, cashCents: 250000 });
        expect(byId.get('cleo')).toMatchObject({ cashCents: 250000 });
        expect(byId.get('dan')).toMatchObject({ cashCents: 1000000 });
        expect(derived.totals.balanced).toBe(true);
    });
});

describe('HTTP publication check', () => {
    const NOW_MS = Date.parse('2026-11-27T12:00:00.000Z');
    const content = raw => record.published(raw, null, { requireSponsor: false });

    it('accepts an owners\' agreement with affected parcels and refuses the cases the record refuses', () => {
        expect(validateAgreementContent(content(agreement({ neighbourCompensation: STRONG_SUBURBS })), { now: NOW_MS })).toMatchObject({ ok: true });
        const missingFixed = content(agreement({ binding: true, neighbourCompensation: STRONG_SUBURBS, affected: [{ parcelId: 't3', effect: 'compensation', rights: ['garden'], considerationCents: null }] }));
        expect(validateAgreementContent(missingFixed, { now: NOW_MS })).toMatchObject({ ok: false, section: 'neighbours', error: expect.stringMatching(/fixed compensation amount/) });
        const input = content(agreement());
        input.affected[0].parcelId = 't1';
        input.money.lines[0].ownerKey = HOME;
        expect(validateAgreementContent(input, { now: NOW_MS })).toMatchObject({ ok: false, section: 'neighbours' });
        const stranger = content(agreement());
        stranger.money.lines.push({ ownerKey: 'parcel-owner:t9', amountCents: 1 });
        expect(validateAgreementContent(stranger, { now: NOW_MS })).toMatchObject({ ok: false, section: 'money' });
        const twice = content(agreement());
        twice.affected.push({ ...twice.affected[0] });
        expect(validateAgreementContent(twice, { now: NOW_MS })).toMatchObject({ ok: false, section: 'neighbours', error: expect.stringMatching(/listed twice/) });
    });
});

describe('the agreement editor\'s Neighbours tab (pure parts)', () => {
    const Dialog = require('../../frontend/js/agreement-dialog.js');
    const lot = (id, status) => ({ id, status, sky: { status, before: 31.2, after: 22.4 } });

    it('builds the record with fixed payments on owners\' agreements and method-based compensation on votes', () => {
        const settled = agreement({ neighbourCompensation: STRONG_SUBURBS });
        const state = { id: 'ag-terrace', plan: settled.plan, designs: [{ proposalId: 'design-1', title: 'Raise the terrace', goal: 'building' }],
            fingerprints: new Map([['design-1', LAYOUT_CID]]), land: { inputs: settled.inputs, outputs: settled.outputs },
            approvalConfig: settled.rule.approvalConfig, lens: [MEMBER], currency: 'GBP', city: 'london' };
        const values = { electorate: 'owners', binding: true, allocations: { [settled.outputs[0].hash]: `party:${HOME}` }, settlement: settled.rule.settlement,
            affected: [{ parcelId: 't3', effect: 'compensation', rights: ['garden'], note: null, readings: [], considerationCents: 300000 }],
            neighbourCompensation: STRONG_SUBURBS };
        const built = Dialog.recordFromForm(state, values);
        expect(built.affected[0].considerationCents).toBe(300000);
        expect(built.money.lines).toEqual([{ ownerKey: BEHIND, amountCents: 300000 }]);
        expect(built.rule.neighbourCompensation).toEqual(STRONG_SUBURBS);
        expect(record.validate(built).valid).toBe(true);
        // A community vote carries rule-based compensation (considerationCents null) with no cash line.
        const asVote = Dialog.recordFromForm(state, { ...values, electorate: 'community',
            affected: [{ parcelId: 't3', effect: 'compensation', rights: ['garden'], note: null, readings: [], considerationCents: null }] });
        expect(asVote.affected[0].considerationCents).toBeNull();
        expect(asVote.money.lines).toEqual([]);
        expect(asVote.rule).toEqual({ electorate: 'community', binding: false, approvalConfig: null, lens: [], settlement: null, neighbourCompensation: STRONG_SUBURBS });
        expect(record.validate(asVote).valid).toBe(true);
    });

    it('adds every plot to a vote as compensation with null amount, and keeps the voted street\'s and block\'s plots out as voters', () => {
        expect(Dialog.affectedEntry({ parcelId: 't2', rights: ['daylight'], readings: [reading] }, { vote: true })).toMatchObject({ effect: 'compensation', considerationCents: null });
        const html = Dialog.candidatesHtml({ lots: [lot('t2', 'fail'), lot('t6', 'fail')] }, { ticked: new Set(['t2', 't6']), voterIds: new Set(['t6']), vote: true });
        expect(html).toMatch(/data-agreement-neighbour-candidate="t6" disabled/);
        expect(html).toMatch(/on the voted street or block: a voter/);
        expect(html).toMatch(/Add ticked plots \(1\)/);
        expect(html).toMatch(/added as compensation/);
        // In a vote, Case offers compensation only; a waiver it still holds stays visible so its error can be fixed.
        const row = entry => Dialog.affectedRowHtml({ parcelId: 't3', rights: ['garden'], readings: [], considerationCents: null, ...entry }, { vote: true });
        expect(row({ effect: 'compensation' })).not.toMatch(/value="waiver"/);
        expect(row({ effect: 'waiver' })).toMatch(/value="waiver" selected/);
        expect(Dialog.neighboursHtml({ electorate: 'community' })).toMatch(/data-agreement-neighbours-vote/);
        expect(Dialog.neighboursHtml({ electorate: 'owners' })).not.toMatch(/data-agreement-neighbours-vote/);
    });

    it('ticks the plots beyond a guide, disables those already added or among the inputs, and adds snapshots as waivers', () => {
        const html = Dialog.candidatesHtml({ lots: [lot('t2', 'fail'), lot('t4', 'below'), lot('t1', 'fail')] },
            { ticked: new Set(['t2', 't1']), addedIds: new Set(), inputIds: new Set(['t1']) });
        expect(html).toMatch(/data-agreement-neighbour-candidate="t2" checked/);
        expect(html).not.toMatch(/data-agreement-neighbour-candidate="t4" checked/);
        expect(html).toMatch(/data-agreement-neighbour-candidate="t1" disabled/);
        expect(html).toMatch(/Add ticked plots \(1\)/);
        expect(Dialog.affectedEntry({ parcelId: 't2', rights: ['daylight'], readings: [reading] }))
            .toEqual({ parcelId: 't2', effect: 'waiver', rights: ['daylight'], note: null, readings: [reading], considerationCents: 0 });
        // Built over beyond a street code's 30° boundary guide: owed compensation, unless on the plan's own street.
        const over = { kind: 'boundary', before: 19.3, after: 48.4, guide: 30, grade: 'fail' };
        expect(Dialog.affectedEntry({ parcelId: 't5', rights: ['outlook'], readings: [over] }, { compensated: true })).toMatchObject({ effect: 'compensation', considerationCents: null });
        expect(Dialog.affectedEntry({ parcelId: 't5', rights: ['outlook'], readings: [over] }, { compensated: true, onStreet: true }).effect).toBe('waiver');
        // A corner plot of the street is compensated like a house not on it (Strong Suburbs para 80.3).
        expect(Dialog.affectedEntry({ parcelId: 't5', rights: ['outlook'], readings: [over] }, { compensated: true, onStreet: true, corner: true }).effect).toBe('compensation');
        expect(Dialog.affectedEntry({ parcelId: 't5', rights: ['outlook'], readings: [over] }).effect).toBe('waiver');
        expect(Dialog.readingText(over)).toBe('Angle from the plot boundary: 19° → 48° (guide 30°), beyond a guide');
    });

    it('renders optional fixed payment for compensation, valuation method input in Rules, and readings in words', () => {
        const byMethod = Dialog.affectedRowHtml({ parcelId: 't3', effect: 'compensation', rights: ['garden'], readings: [reading], considerationCents: null },
            { currency: 'GBP', multiple: 15000 });
        expect(byMethod).toMatch(/data-affected-field="consideration" value="" placeholder="By valuation method"/);
        expect(byMethod).toMatch(/determined by the valuation method in Rules \(1\.5×\)/);
        expect(byMethod).toMatch(/data-affected-right="garden" checked/);
        const fixed = Dialog.affectedRowHtml({ parcelId: 't3', effect: 'compensation', rights: ['garden'], readings: [reading], considerationCents: 750000 },
            { currency: 'GBP', multiple: 15000 });
        expect(fixed).toMatch(/data-affected-field="consideration" value="7500"/);
        expect(fixed).toMatch(/Fixed compensation amount/);
        expect(Dialog.readingText(reading)).toBe('Sky: 31.2% → 22.4% (guide 27%), beyond a guide');
        const waiver = Dialog.affectedRowHtml({ parcelId: 't2', effect: 'waiver', rights: [], readings: [], considerationCents: 500000 }, { currency: 'GBP' });
        expect(waiver).not.toMatch(/data-affected-payment-hint/);
        expect(Dialog.neighbourCompensationHtml(STRONG_SUBURBS)).toMatch(/value="gb-strong-suburbs@2026-11-27" selected/);
        expect(Dialog.neighbourCompensationHtml(STRONG_SUBURBS)).toContain('data-agreement-neighbour-method');
        expect(Dialog.neighbourCompensationHtml(null)).toMatch(/<option value="" selected>/);
    });
});

describe('a lens member and a waiver', () => {
    beforeEach(() => { vi.spyOn(console, 'log').mockImplementation(() => {}); });
    afterEach(() => { vi.restoreAllMocks(); });
    const NOW = 1790000000;
    const memberKeypair = Keypair.generate();
    const wallet = () => {
        const { publicKey, privateKey } = generateKeyPairSync('ed25519');
        const address = LensCore.base58Encode(new Uint8Array(Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url')));
        return { address, signText: text => LensCore.base58Encode(new Uint8Array(sign(null, Buffer.from(text, 'utf8'), privateKey))) };
    };
    const owner = wallet(), neighbour = wallet();
    const parcel = (parcelId, who) => ({ parcelId, complete: true, areaM2: null, owners: [{ ownerId: who.address, share: '1/1' }] });
    const context = (registryNeighbour = neighbour) => ({
        subject: { cadastreParcelIds: ['t1'], waiverParcelIds: ['t2'], lens: [memberKeypair.publicKey.toBase58()],
            approvalConfig: { schema: 'proposal-approval/v1', policy: { type: 'unanimous' },
                rights: { schema: 'parcel-rights/v1', source: { provider: 'lens-devnet-owners' }, parcels: [parcel('t1', owner), parcel('t2', neighbour)] } } },
        registry: fileRegistry({ schema: 'lens-rights-registry/v1', parcels: [parcel('t1', owner), parcel('t2', registryNeighbour)].map(({ complete, ...row }) => row),
            signers: [{ ownerId: owner.address, wallet: owner.address }, { ownerId: registryNeighbour.address, wallet: registryNeighbour.address }] })
    });

    it('attests the waiving neighbour\'s authority, and refuses a snapshot whose neighbour owners differ from its registry', async () => {
        const { subject, registry } = context();
        const attester = createApprovalAttester({ keypair: memberKeypair, registry, clock: { nowSeconds: () => NOW } });
        const challenged = attester.issueChallenge({ wallet: neighbour.address, contextHash: approval.contextHash(subject) });
        const facts = await attester.attestAuthority({ wallet: neighbour.address, challenge: challenged.challenge, signature: neighbour.signText(challenged.message), ...subject });
        expect(facts.authority.map(fact => fact.ownerId)).toEqual([neighbour.address]);
        const other = context(wallet());
        const strict = createApprovalAttester({ keypair: memberKeypair, registry: other.registry, clock: { nowSeconds: () => NOW } });
        await expect(strict.attestRights(subject)).rejects.toMatchObject({ code: 'rights_mismatch' });
    });
});
