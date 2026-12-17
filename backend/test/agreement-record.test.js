// Unit tests for frontend/js/agreement-record.js: the agreement record's output hash, canonical
// form and validation codes, the per-party ledger, the default rights snapshot and the subject the
// approval engine counts, the published agreement/v1 object with its CID (M2), and what a proposed
// and minted record keeps on this device: its sponsor and its chain account (M3).
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';

const require = createRequire(import.meta.url);
const record = require('../../frontend/js/agreement-record.js');
const approval = require('../../frontend/js/proposals/approval.js');
const Cid = require('../../frontend/js/cid.js');
const PlanRecord = require('../../frontend/js/plan-record.js');

const sha256 = text => createHash('sha256').update(text).digest('hex');
// The designs' CIDs as a published agreement links them, and the lens member that verifies owners.
const LAYOUT_CID = Cid.cidOfObject({ schema: 'design/v1', goal: 'parcel-layout', title: 'Lay out block seven' });
const ROAD_CID = Cid.cidOfObject({ schema: 'design/v1', goal: 'road', title: 'Draw road' });
const MEMBER = '7Np41oeYqPefeNQEHSv1UDhYrehxin3NStELsSKCT4K2';
const MEMBER_2 = 'HN7cABqLq46Es1jh92dQQisAq662SmxELLLsHHe4YWrH';
const PLAN_CONTENT = PlanRecord.create('Block seven', [LAYOUT_CID, ROAD_CID], { at: '45.8,15.96,16', mode: '2d' });
const PLAN = { cid: Cid.cidOfObject(PLAN_CONTENT), content: PLAN_CONTENT };
// Rectangles in units of 1e-3 degree from the test origin.
function rect(x0, y0, x1, y1) {
    const LON = 15.96, LAT = 45.8;
    const at = (x, y) => [LON + x * 1e-3, LAT + y * 1e-3];
    return { type: 'Polygon', coordinates: [[at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1), at(x0, y0)]] };
}
// The local owner records behind the default rights: k9 of Ana; k10 of Boris 1/4 and Cyril 3/4.
const ana = (share = 1) => ({ ownerKey: 'agent-ana', displayName: 'Ana', share });
const boris = share => ({ ownerKey: 'agent-boris', displayName: 'Boris', share });
const cyril = share => ({ ownerKey: 'agent-cyril', displayName: 'Cyril', share });
const OWNERS = { k9: [ana()], k10: [boris(0.25), cyril(0.75)] };
const ownerOf = id => OWNERS[id] || [];
const K9 = 'parcel-owner:k9', K10 = 'parcel-owner:k10';
const output = (pieceId, geometry, areaM2, fromParcelIds, extra = {}) => ({
    hash: record.outputHash(geometry), pieceId, areaM2, fromParcelIds, producedBy: 'layout-1', role: 'plot', geometry, ...extra
});

// Two input parcels, each one abstract party (its owners), and three outputs: a plot k9's owners
// keep, a plot the agreement gives to k10's owners, and a road body that goes to the public.
function fixture() {
    const inputs = {
        parcels: [
            { parcelId: 'k9', areaM2: 1000 },
            { parcelId: 'k10', areaM2: 800 }
        ],
        openGroundM2: 0
    };
    const outputs = [
        output('k9-p1', rect(0, 0, 1, 2), 700, ['k9']),
        output('k9-p2', rect(1, 0, 3, 2), 700, ['k9', 'k10']),
        output('road-1#1', rect(0, 2, 5, 2.2), 400, ['k9', 'k10'], { producedBy: 'road-1', role: 'corridor' })
    ];
    const raw = {
        schema: 'agreement/v1', id: 'ag-test', title: 'Block seven', city: 'test-city',
        createdAt: '2026-10-21T10:00:00.000Z', updatedAt: '2026-10-21T10:00:00.000Z',
        plan: { cid: PLAN.cid, content: JSON.parse(JSON.stringify(PLAN_CONTENT)) },
        designs: [
            { proposalId: 'layout-1', title: 'Lay out block seven', goal: 'parcel-layout', cid: LAYOUT_CID },
            { proposalId: 'road-1', title: 'Draw road', goal: 'road', cid: ROAD_CID }
        ],
        inputs,
        outputs,
        allocations: [
            { output: outputs[0].hash, to: { kind: 'party', ownerKey: K9 } },
            { output: outputs[1].hash, to: { kind: 'party', ownerKey: K10 } },
            { output: outputs[2].hash, to: { kind: 'public' } }
        ],
        money: {
            currency: 'EUR',
            lines: [
                { ownerKey: K9, amountCents: 30000 },
                { ownerKey: K10, amountCents: 10000 }
            ]
        },
        rule: {
            electorate: 'owners', binding: true, lens: [MEMBER], settlement: { method: 'area', rateCentsPerM2: 100, contributionBasisPoints: 0 },
            approvalConfig: { schema: 'proposal-approval/v1', rights: record.rightsFromInputs(inputs, ownerOf), policy: { type: 'unanimous' } }
        },
        deadline: null
    };
    return record.settle(raw);
}
const codes = list => list.map(row => row.code);
const thrownCode = fn => { try { fn(); } catch (error) { return error.code; } return null; };

describe('outputHash', () => {
    it('is the SHA-256 of the type and the coordinates rounded to 7 decimals', () => {
        const geometry = { type: 'Polygon', coordinates: [[[15.96000004, 45.8], [15.961, 45.8], [15.961, 45.80100006], [15.96000004, 45.8]]] };
        const rounded = [[[15.96, 45.8], [15.961, 45.8], [15.961, 45.8010001], [15.96, 45.8]]];
        expect(record.outputHash(geometry)).toBe(`piece1-sha256:${sha256(`{"coordinates":${JSON.stringify(rounded)},"type":"Polygon"}`)}`);
    });

    it('gives a Feature and its geometry, or coordinates equal to 7 decimals, the same hash', () => {
        const plain = record.outputHash(rect(0, 0, 1, 1));
        expect(record.outputHash({ type: 'Feature', properties: { parcelId: 'x' }, geometry: rect(0, 0, 1, 1) })).toBe(plain);
        const jittered = rect(0, 0, 1, 1);
        jittered.coordinates[0][2] = [jittered.coordinates[0][2][0] + 3e-9, jittered.coordinates[0][2][1] - 3e-9];
        jittered.bbox = [0, 0, 1, 1];
        expect(record.outputHash(jittered)).toBe(plain);
    });

    it('changes when a vertex moves or the geometry type changes', () => {
        const plain = record.outputHash(rect(0, 0, 1, 1));
        const moved = rect(0, 0, 1, 1);
        moved.coordinates[0][2] = [moved.coordinates[0][2][0] + 2e-7, moved.coordinates[0][2][1]];
        expect(record.outputHash(moved)).not.toBe(plain);
        expect(record.outputHash({ type: 'MultiPolygon', coordinates: [rect(0, 0, 1, 1).coordinates] })).not.toBe(plain);
    });

    it('refuses geometry that is not a finite polygon', () => {
        expect(() => record.outputHash({ type: 'Point', coordinates: [15.96, 45.8] })).toThrow(/Polygon or MultiPolygon/);
        expect(() => record.outputHash(null)).toThrow(/Polygon or MultiPolygon/);
        const infinite = rect(0, 0, 1, 1);
        infinite.coordinates[0][1] = [Infinity, 45.8];
        expect(() => record.outputHash(infinite)).toThrow(/finite/);
    });
});

describe('newId', () => {
    it('makes distinct local keys with the agreement prefix', () => {
        const ids = new Set(Array.from({ length: 50 }, () => record.newId()));
        expect(ids.size).toBe(50);
        ids.forEach(id => expect(id).toMatch(/^ag-[0-9a-f]{32}$/));
    });
});

describe('normalize', () => {
    it('keeps a valid record and is idempotent', () => {
        const once = record.normalize(fixture());
        expect(once.schema).toBe('agreement/v1');
        expect(once.designs.map(design => design.proposalId)).toEqual(['layout-1', 'road-1']);
        expect(once.plan).toEqual(PLAN);
        expect(once.allocations).toHaveLength(3);
        expect(record.normalize(once)).toEqual(once);
    });

    it('stores the canonical form: no zero-cash lines, trimmed text, ISO dates, rounded geometry', () => {
        const raw = fixture();
        raw.title = '  ';
        raw.deadline = '2026-12-31';
        raw.outputs[0].geometry.coordinates[0][1] = [raw.outputs[0].geometry.coordinates[0][1][0] + 4e-9, raw.outputs[0].geometry.coordinates[0][1][1]];
        raw.outputs[0].hash = record.outputHash(raw.outputs[0].geometry);
        raw.money.lines.push({ ownerKey: 'parcel-owner:k11', amountCents: 0 });
        raw.money.currency = 'eur';
        const result = record.normalize(raw);
        expect(result.title).toBeNull();
        expect(result.deadline).toBe('2026-12-31T00:00:00.000Z');
        expect(result.outputs[0].geometry).toEqual(rect(0, 0, 1, 2));
        expect(result.allocations.map(line => line.to.kind)).toEqual(['party', 'party', 'public']);
        expect(result.money).toEqual({ currency: 'EUR', lines: fixture().money.lines });
    });

    it('throws invalid-agreement for a record whose shape is unusable', () => {
        const broken = [
            raw => { raw.schema = 'agreement/v0'; },
            raw => { delete raw.id; },
            raw => { raw.designs.push({ proposalId: 'road-1' }); },
            raw => { raw.inputs.parcels[1].holders = [cyril(1)]; },
            raw => { raw.outputs[0].geometry.coordinates[0][1][0] += 1e-5; },
            raw => { raw.outputs[1].role = 'garden'; },
            raw => { raw.allocations.push({ output: raw.outputs[1].hash, to: { kind: 'public' } }); },
            raw => { raw.allocations[0].to = { kind: 'auction' }; },
            raw => { raw.money.lines.push({ ownerKey: K9, amountCents: 5 }); },
            raw => { delete raw.rule; },
            raw => { raw.plan.cid = LAYOUT_CID; },
            raw => { raw.plan.content.designCids = [LAYOUT_CID]; },
            raw => { raw.createdAt = 'yesterday'; }
        ];
        broken.forEach(breakIt => {
            const raw = fixture();
            breakIt(raw);
            expect(thrownCode(() => record.normalize(raw))).toBe('invalid-agreement');
        });
        const mismatched = fixture();
        mismatched.outputs[0].geometry.coordinates[0][1][0] += 1e-5;
        expect(() => record.normalize(mismatched)).toThrow(/does not match its geometry/);
    });

    it('refuses named input holders: every input parcel is one abstract party, even with one owner or an empty list', () => {
        for (const holders of [[ana()], [boris(0.25), cyril(0.75)], [], [{ ownerKey: K9, displayName: 'Owner(s) of parcel k9', share: 1 }]]) {
            const raw = fixture();
            raw.inputs.parcels[0].holders = holders;
            expect(thrownCode(() => record.normalize(raw))).toBe('invalid-agreement');
            expect(() => record.validate(raw)).toThrow(/Input parcel k9 names holders.*parcel-owner:k9.*ownership rights/);
            expect(() => record.published(raw)).toThrow(/names holders/);
        }
        expect(record.landParties(record.normalize(fixture()))).toEqual(new Set([K9, K10]));
        expect(record.partyKey('k9')).toBe(K9);
        expect(record.parcelOfParty(K10)).toBe('k10');
        expect(record.parcelOfParty('agent-ana')).toBeNull();
    });

    it('accepts a missing plan only on a draft and checks its CID and immutable content', () => {
        const draft = fixture();
        draft.plan = null;
        expect(record.normalize(draft).plan).toBeNull();
        for (const plan of [{ cid: 'c2-nope', content: PLAN_CONTENT },
            { cid: PLAN.cid, content: { ...PLAN_CONTENT, title: 'Changed' } }]) {
            expect(thrownCode(() => record.normalize({ ...fixture(), plan } ) )).toBe('invalid-agreement');
        }
    });
});

describe('validate', () => {
    it('accepts a complete agreement', () => {
        expect(record.validate(fixture())).toEqual({ valid: true, errors: [], warnings: [] });
    });

    it('needs designs, and with designOf/isApplied every one applied', () => {
        const empty = record.validate({ ...fixture(), designs: [] });
        expect(empty.valid).toBe(false);
        expect(codes(empty.errors)).toEqual(['no-designs', 'plan-membership']);

        const options = {
            designOf: id => id === 'road-1' ? null : { proposalId: id, applied: false },
            isApplied: design => design.applied
        };
        const result = record.validate(fixture(), options);
        expect(result.errors.map(error => [error.code, error.section, error.proposalId])).toEqual([
            ['design-not-applied', 'designs', 'layout-1'],
            ['design-not-applied', 'designs', 'road-1']
        ]);
        expect(record.validate(fixture(), { designOf: id => ({ proposalId: id }), isApplied: () => true }).valid).toBe(true);
    });

    it('needs land, and warns about open ground', () => {
        const bare = { ...fixture(), plan: null, inputs: { parcels: [], openGroundM2: 0 }, outputs: [], allocations: [], money: { currency: 'EUR', lines: [] } };
        const result = record.validate(bare);
        expect(codes(result.errors)).toEqual(['plan-required', 'no-inputs']);
        expect(result.warnings).toEqual([expect.objectContaining({ code: 'rule-not-ready', section: 'rule', reason: 'missing-parcels' })]);

        const open = record.validate({ ...bare, inputs: { parcels: [], openGroundM2: 250 } });
        expect(codes(open.errors)).toEqual(['plan-required', 'land-unbalanced']);
        expect(codes(open.warnings)).toEqual(['open-ground', 'rule-not-ready']);
        expect(open.warnings[0].section).toBe('land');
    });

    it('checks explicit allocations against outputs and input parties', () => {
        const raw = fixture();
        raw.allocations = raw.allocations.map((line, index) => index === 0
            ? { output: `piece1-sha256:${'0'.repeat(64)}`, to: { kind: 'public' } }
            : index === 1 ? { ...line, to: { kind: 'party', ownerKey: 'agent-ana' } } : line);
        const result = record.validate(record.settle(raw));
        expect(result.errors.map(error => [error.code, error.section, error.ownerKey])).toEqual([
            ['allocation-required', 'allocation', undefined],
            ['allocation-unknown-output', 'allocation', undefined],
            ['allocation-unknown-party', 'allocation', 'agent-ana'],
            ['money-party-unknown', 'money', 'agent-ana']
        ]);
    });

    it('checks the currency, the parties and the amounts of the cash lines', () => {
        const raw = fixture();
        // A chain token is no city's money; any ISO 4217 currency (the city's) is.
        raw.money = {
            currency: 'SOL',
            lines: [{ ownerKey: 'agent-zoran', amountCents: 500 }, { ownerKey: K9, amountCents: 12.5 }, { ownerKey: K10, amountCents: '100' }]
        };
        const result = record.validate(raw);
        expect(result.errors.map(error => [error.code, error.section, error.ownerKey])).toEqual([
            ['money-currency', 'money', undefined],
            ['money-party-unknown', 'money', 'agent-zoran'],
            ['money-amount-invalid', 'money', K9],
            ['money-amount-invalid', 'money', K10],
            ['money-unbalanced', 'money', undefined]
        ]);
    });

    it('checks the decision rule with the approval engine', () => {
        const badPolicy = fixture();
        badPolicy.rule.approvalConfig.policy = { type: 'bogus' };
        const invalid = record.validate(badPolicy);
        expect(invalid.errors).toEqual([expect.objectContaining({ code: 'rule-invalid', section: 'rule', message: 'Unknown approval policy.' })]);

        const nobody = fixture();
        nobody.rule.electorate = 'everyone';
        expect(codes(record.validate(nobody).errors)).toEqual(['rule-invalid']);

        const communityWithConfig = fixture();
        communityWithConfig.allocations = [];
        communityWithConfig.money.lines = [];
        communityWithConfig.rule = { ...communityWithConfig.rule, electorate: 'community', binding: false };
        expect(codes(record.validate(communityWithConfig).errors)).toEqual(['rule-invalid']);

        const bindingVote = fixture();
        bindingVote.allocations = [];
        bindingVote.money.lines = [];
        bindingVote.rule = { electorate: 'community', binding: true, approvalConfig: null, lens: [] };
        expect(record.validate(bindingVote).errors).toEqual([expect.objectContaining({ code: 'rule-community-binding', section: 'rule' })]);

        const vote = fixture();
        vote.allocations = [];
        vote.money.lines = [];
        vote.rule = { electorate: 'community', binding: false, approvalConfig: null, lens: [] };
        expect(record.validate(vote)).toEqual({ valid: true, errors: [], warnings: [] });
    });

    it('warns with the engine\'s reason when the owners cannot be counted yet', () => {
        const noRights = fixture();
        noRights.rule.approvalConfig = null;
        const missing = record.validate(noRights);
        expect(missing.valid).toBe(true);
        expect(missing.warnings).toEqual([expect.objectContaining({ code: 'rule-not-ready', section: 'rule', reason: 'missing-rights' })]);

        const partial = fixture();
        partial.rule.approvalConfig.rights.parcels[1] = { parcelId: 'k10', complete: false, areaM2: 800, owners: [] };
        expect(record.validate(partial).warnings.map(warning => warning.reason)).toEqual(['incomplete-rights']);
    });

    it('needs a readable deadline', () => {
        const raw = fixture();
        raw.deadline = 'next friday';
        expect(record.validate(raw).errors).toEqual([expect.objectContaining({ code: 'deadline-invalid', section: 'details' })]);
        expect(record.validate({ ...fixture(), deadline: '2026-12-31T12:00:00Z' }).valid).toBe(true);
    });

    it('throws like normalize for a malformed record', () => {
        expect(thrownCode(() => record.validate({ ...fixture(), outputs: null }))).toBe('invalid-agreement');
    });
});

describe('ledger', () => {
    it('sums land in and out per party, the public share and a balanced money schedule', () => {
        const result = record.ledger(fixture());
        expect(result.parties.map(party => party.displayName)).toEqual(['Owner(s) of parcel k10', 'Owner(s) of parcel k9']);
        const [k10Row, k9Row] = result.parties;
        expect(k9Row).toMatchObject({ ownerKey: K9, parcelId: 'k9', contributedM2: 1000, assignedM2: 700, changeM2: -300, cashCents: 30000, areaUnknown: false });
        expect(k10Row).toMatchObject({ ownerKey: K10, parcelId: 'k10', contributedM2: 800, assignedM2: 700, changeM2: -100, cashCents: 10000 });
        expect(result.publicM2).toBe(400);
        expect(result.money).toEqual({
            currency: 'EUR',
            lines: [
                { party: 'owner', ownerKey: K10, amountCents: 10000 },
                { party: 'owner', ownerKey: K9, amountCents: 30000 },
                { party: 'sponsor', amountCents: -40000 }
            ],
            payOutCents: 40000, payInCents: 0, sponsorCents: -40000, sponsorFundingCents: 40000, balanced: true
        });
    });

    it('assigns each output to its one explicit recipient', () => {
        const byKey = Object.fromEntries(record.ledger(fixture()).parties.map(party => [party.ownerKey, party]));
        expect(byKey[K9].assignedM2).toBe(700);
        expect(byKey[K10].assignedM2).toBe(700);
        expect(record.ledger(fixture()).publicM2).toBe(400);
    });

    it('flags parties whose input area is unknown instead of counting it as zero land', () => {
        const raw = fixture();
        raw.inputs.parcels[1].areaM2 = null;
        const byKey = Object.fromEntries(record.ledger(raw).parties.map(party => [party.ownerKey, party]));
        expect(byKey[K9]).toMatchObject({ contributedM2: 1000, areaUnknown: false });
        expect(byKey[K10]).toMatchObject({ contributedM2: 0, areaUnknown: true });
    });

    it('lists every party it meets: one per input parcel, and any other key a line names, by that key', () => {
        const raw = fixture();
        raw.allocations[1] = { output: raw.outputs[1].hash, to: { kind: 'party', ownerKey: 'agent-emil' } };
        raw.money.lines.push({ ownerKey: 'agent-dora', amountCents: 500 });
        const parties = record.ledger(raw).parties;
        expect(parties.map(party => [party.ownerKey, party.displayName, party.parcelId])).toEqual([
            ['agent-dora', 'agent-dora', null], ['agent-emil', 'agent-emil', null], [K10, 'Owner(s) of parcel k10', 'k10'], [K9, 'Owner(s) of parcel k9', 'k9']
        ]);
        expect(parties[1]).toMatchObject({ contributedM2: 0, assignedM2: 700, changeM2: 700 });
        expect(parties[0]).toMatchObject({ cashCents: 500, assignedM2: 0 });
    });

    it('requires an explicit recipient for every output', () => {
        const raw = fixture();
        raw.allocations = raw.allocations.filter(line => line.output !== raw.outputs[0].hash);
        expect(codes(record.validate(raw).errors)).toContain('allocation-required');
    });

});

describe('rightsFromInputs', () => {
    it('writes the local owner records as parcel-rights/v1 in basis points that the engine accepts', () => {
        const rights = record.rightsFromInputs({
            parcels: [
                { parcelId: 'k9', areaM2: 1000 },
                { parcelId: 'k10', areaM2: null }
            ],
            openGroundM2: 0
        }, id => (id === 'k9' ? [boris(1 / 3), cyril(2 / 3)] : []));
        expect(rights).toEqual({
            schema: 'parcel-rights/v1',
            source: { provider: 'local-owners' },
            parcels: [
                { parcelId: 'k9', complete: true, areaM2: 1000, owners: [{ ownerId: 'agent-boris', share: '3333/10000' }, { ownerId: 'agent-cyril', share: '6667/10000' }] },
                // Nobody recorded: the parcel's abstract party stands for its owners, incomplete.
                { parcelId: 'k10', complete: false, areaM2: null, owners: [{ ownerId: K10, share: '10000/10000' }] }
            ]
        });
        expect(record.rightsFromInputs({ parcels: [{ parcelId: 'k9', areaM2: 5 }] }).parcels[0]).toMatchObject({ complete: false, owners: [{ ownerId: K9 }] });
        const normalized = approval.normalizeRights(rights);
        expect(normalized.parcels.find(parcel => parcel.parcelId === 'k9').owners)
            .toEqual([{ ownerId: 'agent-boris', share: '3333/10000' }, { ownerId: 'agent-cyril', share: '6667/10000' }]);
    });

    it('gives the last holder the remainder, so a complete list sums to exactly 1/1', () => {
        const rights = record.rightsFromInputs({ parcels: [{ parcelId: 'k9', areaM2: 30 }] }, () => [ana(1 / 3), boris(1 / 3), cyril(1 / 3)]);
        const owners = rights.parcels[0].owners;
        expect(owners.map(owner => owner.share)).toEqual(['3333/10000', '3333/10000', '3334/10000']);
        expect(owners.reduce((sum, owner) => sum + Number(owner.share.split('/')[0]), 0)).toBe(10000);
        expect(() => approval.normalizeRights(rights)).not.toThrow();
    });

    it('makes a snapshot the engine can count once every input has recorded owners', () => {
        const subject = record.approvalSubject(fixture());
        expect(subject.cadastreParcelIds).toEqual(['k9', 'k10']);
        expect(subject.lens).toEqual([MEMBER]);
        const state = approval.inspect(subject);
        expect(state.ready).toBe(true);
        expect(state.ownerIds).toEqual(['agent-ana', 'agent-boris', 'agent-cyril']);

        const unowned = fixture();
        unowned.rule.approvalConfig.rights = record.rightsFromInputs(unowned.inputs, id => (id === 'k10' ? [] : ownerOf(id)));
        expect(approval.inspect(record.approvalSubject(unowned))).toMatchObject({ ready: false, reason: 'incomplete-rights', missingParcelIds: ['k10'] });
    });
});

describe('stableStringify', () => {
    it('sorts keys at every depth and refuses numbers that are not finite', () => {
        expect(record.stableStringify({ b: [{ d: 1, c: 2 }], a: null, skip: undefined })).toBe('{"a":null,"b":[{"c":2,"d":1}]}');
        expect(() => record.stableStringify({ a: NaN })).toThrow(/finite/);
    });
});

describe('the lens of an owners rule', () => {
    it('warns when owners decide and no lens member is named, since no decision could be verified', () => {
        const raw = fixture();
        raw.rule.lens = [];
        const result = record.validate(raw);
        expect(result.valid).toBe(true);
        expect(result.warnings).toEqual([expect.objectContaining({ code: 'rule-lens-missing', section: 'rule' })]);
        delete raw.rule.lens;
        expect(codes(record.validate(raw).warnings)).toEqual(['rule-lens-missing']);
        const vote = fixture();
        vote.allocations = [];
        vote.money.lines = [];
        vote.rule = { electorate: 'community', binding: false, approvalConfig: null, lens: [] };
        expect(record.validate(vote).warnings).toEqual([]);
    });

    it('takes 0-8 distinct members and a threshold of 1 to the number of members, any one by default', () => {
        const lensErrors = rule => record.validate({ ...fixture(), rule: { ...fixture().rule, ...rule } }).errors.filter(error => error.code === 'rule-lens-invalid');
        expect(lensErrors({ lens: [MEMBER, MEMBER_2] })).toEqual([]);
        expect(lensErrors({ lens: [MEMBER, MEMBER_2], lensThreshold: 2 })).toEqual([]);
        expect(record.lensThresholdOf({ lens: [MEMBER, MEMBER_2] })).toBe(1);
        expect(record.lensThresholdOf({ lens: [MEMBER, MEMBER_2], lensThreshold: 2 })).toBe(2);
        expect(record.lensThresholdOf({ lens: [] })).toBe(0);
        expect(record.normalize({ ...fixture(), rule: { ...fixture().rule, lensThreshold: 1 } }).rule.lensThreshold).toBe(1);
        expect(record.normalize(fixture()).rule).not.toHaveProperty('lensThreshold');
        // Members are any addresses the reader trusts. Only crowdfunding needs wallets, of one chain family.
        const EVM = '0xfCF94DD41B2B5d6C887a30273F995d01bacA1A45';
        expect(lensErrors({ lens: [EVM, MEMBER] })).toEqual([]);
        expect(record.lensRuleError({ electorate: 'investors', lens: [EVM] })).toBeNull();
        expect(record.lensRuleError({ electorate: 'investors', lens: ['0xdead'] })).toMatch(/Solana key or an EVM address/);
        expect(record.lensRuleError({ electorate: 'investors', lens: ['11111111111111111111111111111111'] })).toMatch(/Solana key or an EVM address/);
        expect(record.lensRuleError({ electorate: 'investors', lens: [EVM, MEMBER] })).toMatch(/same chain/);
        expect(record.lensRuleError({ electorate: 'investors', lens: [MEMBER] })).toBeNull();
        expect(record.lensRuleError({ lens: [EVM, EVM.toLowerCase()] })).toMatch(/listed once/);
        for (const [rule, message] of [
            [{ lens: [''] }, /must be an address/],
            [{ lens: [' lens-member-1'] }, /must be an address/],
            [{ lens: [MEMBER, MEMBER] }, /listed once/],
            [{ lens: Array.from({ length: 9 }, () => MEMBER) }, /up to 8/],
            [{ lens: [MEMBER, MEMBER_2], lensThreshold: 3 }, /from 1 to the number of members/],
            [{ lens: [MEMBER], lensThreshold: 0 }, /from 1 to the number of members/],
            [{ lens: [MEMBER], lensThreshold: 1.5 }, /from 1 to the number of members/],
            [{ lens: [], lensThreshold: 1 }, /no confirmation threshold/]
        ]) {
            expect(lensErrors(rule).map(error => error.message).join(), JSON.stringify(rule)).toMatch(message);
        }
    });
});

describe('normalize (published records)', () => {
    const PUBLISHED = { cid: Cid.cidOfObject({ schema: 'agreement/v1', title: 'Block seven' }), publishedAt: '2026-10-21T12:00:00Z', apiBase: 'https://api.example.test' };

    it('keeps each design by its CID and drops anything else the entry carries', () => {
        const raw = fixture();
        raw.designs[0].fingerprint = 'c2-layout';
        expect(record.normalize(raw).designs).toEqual([
            { proposalId: 'layout-1', title: 'Lay out block seven', goal: 'parcel-layout', cid: LAYOUT_CID },
            { proposalId: 'road-1', title: 'Draw road', goal: 'road', cid: ROAD_CID }
        ]);
        delete raw.designs[1].cid;
        expect(record.normalize(raw).designs[1].cid).toBeNull();
    });

    it('keeps where a proposed agreement went, and refuses a mark without a CID or an API', () => {
        expect(record.normalize(fixture()).published).toBeNull();
        expect(record.normalize({ ...fixture(), published: PUBLISHED }).published)
            .toEqual({ cid: PUBLISHED.cid, publishedAt: '2026-10-21T12:00:00.000Z', apiBase: 'https://api.example.test', sponsor: null });
        [{ ...PUBLISHED, cid: 'c2-abc' }, { ...PUBLISHED, apiBase: ' ' }, { ...PUBLISHED, publishedAt: 'noon' }, 'bafy']
            .forEach(published => expect(thrownCode(() => record.normalize({ ...fixture(), published }))).toBe('invalid-agreement'));
    });

    it('keeps the wallet that sponsors a proposed agreement (M3 mints at its address), trimmed, or null', () => {
        const SPONSOR = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';
        expect(record.normalize({ ...fixture(), published: { ...PUBLISHED, sponsor: ` ${SPONSOR} ` } }).published.sponsor).toBe(SPONSOR);
        for (const sponsor of [null, undefined, '', '   ', 42]) {
            expect(record.normalize({ ...fixture(), published: { ...PUBLISHED, sponsor } }).published.sponsor, String(sponsor)).toBeNull();
        }
    });

    it('keeps the chain account of a minted agreement as given, a copy, and refuses one that is not an object', () => {
        expect(record.normalize(fixture()).onchain).toBeNull();
        expect(record.normalize({ ...fixture(), onchain: null }).onchain).toBeNull();
        // The index's pointer carries more than the browser's own; both are kept whole.
        const onchain = { chain: 'solana', cluster: 'devnet', account: 'Acct1111111111111111111111111111111111111111', signature: 'sig-1',
            status: 'active', decision: 'pending', escrowLamports: '0' };
        const raw = { ...fixture(), published: PUBLISHED, onchain };
        const kept = record.normalize(raw).onchain;
        expect(kept).toEqual(onchain);
        expect(kept).not.toBe(onchain);
        kept.status = 'executed';
        expect(raw.onchain.status).toBe('active');
        for (const bad of ['Acct111', ['solana'], 7, true]) {
            expect(thrownCode(() => record.normalize({ ...fixture(), onchain: bad })), JSON.stringify(bad)).toBe('invalid-agreement');
        }
    });

    it('keeps an output known by its hash alone, as an agreement read from its published object has them', () => {
        const raw = fixture();
        const hash = raw.outputs[0].hash;
        raw.outputs[0] = { ...raw.outputs[0], geometry: null };
        const result = record.normalize(raw);
        expect(result.outputs[0]).toMatchObject({ hash, geometry: null, pieceId: 'k9-p1' });
        expect(record.validate(raw).valid).toBe(true);
        raw.outputs[0].hash = 'piece1-sha256:abc';
        expect(thrownCode(() => record.normalize(raw))).toBe('invalid-agreement');
        raw.outputs[0].hash = raw.outputs[1].hash;
        expect(() => record.normalize(raw)).toThrow(/geometry of another output/);
    });
});

describe('published', () => {
    const SPONSOR = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';
    const local = () => ({
        ...fixture(),
        author: ' Ana ', sponsor: SPONSOR,
        published: { cid: Cid.cidOfObject({ any: 'earlier' }), publishedAt: '2026-10-21T12:00:00Z', apiBase: 'https://api.example.test' }
    });

    it('is the agreement/v1 object: one exact plan CID, inputs naming no people, outputs by hash without geometry', () => {
        const raw = local();
        raw.inputs.parcels[0].parcelSourceId = 'zagreb-dgu';
        const object = record.published(raw);
        expect(Object.keys(object).sort()).toEqual(['allocations', 'author', 'city', 'consultation', 'createdAt', 'deadline', 'inputs',
            'money', 'outputs', 'planCid', 'rule', 'schema', 'sponsor', 'title', 'valuation']);
        expect(object).toMatchObject({ schema: 'agreement/v1', title: 'Block seven', author: 'Ana', sponsor: SPONSOR, city: 'test-city',
            createdAt: '2026-10-21T10:00:00.000Z', deadline: null, valuation: null });
        expect(object.planCid).toBe(PLAN.cid);
        expect(object).not.toHaveProperty('designs');
        expect(object.inputs).toEqual({
            parcels: [
                { parcelId: 'k9', parcelSourceId: 'zagreb-dgu', areaM2: 1000, parcelAreaM2: null },
                { parcelId: 'k10', areaM2: 800, parcelAreaM2: null }
            ],
            openGroundM2: 0
        });
        expect(object.outputs).toEqual(raw.outputs.map(output => ({
            hash: output.hash, areaM2: output.areaM2, fromParcelIds: output.fromParcelIds, role: output.role,
            producedBy: output.producedBy === 'road-1' ? ROAD_CID : LAYOUT_CID
        })));
        expect(object.allocations).toEqual(fixture().allocations);
        expect(object.money).toEqual(fixture().money);
        expect(object.rule).toEqual(record.normalize(fixture()).rule);
        expect(JSON.stringify(object)).not.toMatch(/ag-test|updatedAt|pieceId|coordinates|apiBase|holders|displayName/);
    });

    it('names an output from a design outside the agreement by its hash alone (producedBy null)', () => {
        const raw = local();
        raw.outputs[0].producedBy = 'road-9';
        expect(record.published(raw).outputs[0].producedBy).toBeNull();
        expect(record.published(raw, id => ({ 'layout-1': LAYOUT_CID, 'road-1': ROAD_CID }[id] || null)).outputs[0].producedBy).toBeNull();
    });

    it('takes the designs\' CIDs from designCidOf when given, and refuses a design without one', () => {
        const fresh = { 'layout-1': Cid.cidOfObject({ edited: 'layout' }), 'road-1': ROAD_CID };
        const revised = local();
        revised.plan = { ...PLAN, content: PlanRecord.create('Block seven', Object.values(fresh), PLAN_CONTENT.view) };
        revised.plan.cid = Cid.cidOfObject(revised.plan.content);
        expect(record.published(revised, id => fresh[id]).planCid).toBe(revised.plan.cid);
        const unnamed = local();
        unnamed.designs[1].cid = null;
        expect(thrownCode(() => record.published(unnamed))).toBe('invalid-agreement');
        expect(() => record.published(unnamed)).toThrow(/road-1 has no CID/);
        expect(thrownCode(() => record.published(local(), () => 'c2-road'))).toBe('invalid-agreement');
    });

    it('has null author and sponsor when the object names none', () => {
        const object = record.published(fixture());
        expect(object.author).toBeNull();
        expect(object.sponsor).toBeNull();
    });

    it('requires the selected plan to contain exactly the published design CIDs', () => {
        for (const cids of [[LAYOUT_CID], [LAYOUT_CID, ROAD_CID, Cid.cidOfObject({ other: true })]]) {
            const raw = local();
            raw.plan = { content: PlanRecord.create('Block seven', cids, PLAN_CONTENT.view) };
            raw.plan.cid = Cid.cidOfObject(raw.plan.content);
            expect(() => record.published(raw)).toThrow(/differ from the referenced plan/);
        }
    });

    it('lets separate agreements reuse the same immutable plan revision', () => {
        const next = fixture();
        next.id = 'ag-another';
        next.title = 'A separate agreement';
        expect(record.published(next).planCid).toBe(record.published(fixture()).planCid);
        expect(record.publishedCid(next)).not.toBe(record.publishedCid(fixture()));
    });
});

describe('publishedCid', () => {
    it('is the CID of the published object, unmoved by what stays on this device', () => {
        const cid = record.publishedCid(fixture());
        expect(cid).toBe(Cid.cidOfObject(record.published(fixture())));
        expect(Cid.isCid(cid)).toBe(true);
        const relabelled = fixture();
        // Where it went and where it is minted stay on this device: neither is part of the object.
        Object.assign(relabelled, { id: 'ag-other', updatedAt: '2026-10-22T08:00:00.000Z',
            published: { cid, publishedAt: '2026-10-22T08:00:00.000Z', apiBase: 'https://api.example.test', sponsor: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin' },
            onchain: { chain: 'solana', cluster: 'devnet', account: 'Acct1111111111111111111111111111111111111111' } });
        relabelled.outputs[0].pieceId = 'k9-renamed';
        expect(record.publishedCid(relabelled)).toBe(cid);
    });

    it('moves with the designs, land, allocations, money, rule, deadline and sponsor', () => {
        const cid = record.publishedCid(fixture());
        const edits = [
            raw => { raw.plan = { content: PlanRecord.create('A revised plan', [LAYOUT_CID, ROAD_CID], PLAN_CONTENT.view) }; raw.plan.cid = Cid.cidOfObject(raw.plan.content); },
            raw => { raw.designs[0].cid = Cid.cidOfObject({ another: 'layout' }); raw.plan = { content: PlanRecord.create('A revised plan', [raw.designs[0].cid, ROAD_CID], PLAN_CONTENT.view) }; raw.plan.cid = Cid.cidOfObject(raw.plan.content); },
            raw => { raw.inputs.parcels[0].areaM2 = 1001; raw.outputs[0].areaM2 = 701; },
            raw => { raw.allocations.pop(); },
            raw => { raw.money.lines[0].amountCents += 1; },
            raw => { raw.rule.binding = false; },
            raw => { raw.rule.lens = [MEMBER_2]; },
            raw => { raw.rule.lens = [MEMBER, MEMBER_2]; raw.rule.lensThreshold = 2; },
            raw => { raw.deadline = '2026-12-31T00:00:00.000Z'; },
            raw => { raw.sponsor = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin'; },
            raw => { raw.title = 'Block eight'; }
        ];
        edits.forEach(edit => {
            const raw = fixture();
            edit(raw);
            expect(record.publishedCid(raw), edit.toString()).not.toBe(cid);
        });
    });
});


describe('consultation metadata', () => {
    function community(consultation = null) {
        return { ...fixture(), allocations: [], money: { currency: 'EUR', lines: [] },
            rule: { electorate: 'community', binding: false, approvalConfig: null, lens: [] }, consultation };
    }

    it('canonicalizes website organisers and participation URLs in the local and published record', () => {
        const raw = community({ organiser: ' https://NGO.example/branch ', participationUrl: ' https://NGO.example/join ' });
        const expected = { organiser: 'did:web:ngo.example:branch', participationUrl: 'https://ngo.example/join' };
        expect(record.normalize(raw).consultation).toEqual(expected);
        expect(record.published(raw).consultation).toEqual(expected);
        expect(record.validate(raw).valid).toBe(true);
        expect(record.normalize(community()).consultation).toEqual({ organiser: null, participationUrl: null });
    });

    it('commits organiser and participation information to the agreement CID', () => {
        const raw = community({ organiser: 'did:web:ngo.example', participationUrl: 'https://ngo.example/join' });
        const original = record.publishedCid(raw);
        expect(record.publishedCid({ ...raw, consultation: { ...raw.consultation, organiser: 'did:web:other.example' } })).not.toBe(original);
        expect(record.publishedCid({ ...raw, consultation: { ...raw.consultation, participationUrl: 'https://ngo.example/other' } })).not.toBe(original);
    });

    it('refuses consultation metadata on owners while normalizing absent metadata to null', () => {
        expect(record.normalize(fixture()).consultation).toBeNull();
        expect(record.normalize({ ...fixture(), consultation: null }).consultation).toBeNull();
        expect(() => record.normalize({ ...fixture(), consultation: { organiser: 'did:web:ngo.example' } })).toThrow(/Only a community/);
    });

    it('rejects crafted community allocations and cash, even zero or carried-holder lines', () => {
        const base = community();
        const samples = [
            { ...base, allocations: fixture().allocations },
            { ...base, allocations: fixture().allocations },
            { ...base, money: fixture().money },
            { ...base, money: { currency: 'EUR', lines: [{ ownerKey: K9, amountCents: 0 }] } }
        ];
        for (const raw of samples) {
            const code = raw.allocations.length ? 'community-allocations' : 'community-money';
            expect(record.validate(raw).errors).toContainEqual(expect.objectContaining({ code, section: code === 'community-allocations' ? 'allocation' : 'money' }));
            expect(() => record.published(raw)).toThrow(/cannot allocate land or include cash/);
        }
    });

    it('rejects unknown consultation metadata rather than silently dropping it', () => {
        const raw = community({ organiser: 'did:web:ngo.example', participationUrl: null, secretTerm: 'hidden' });
        expect(() => record.normalize(raw)).toThrow(/unknown fields/);
        expect(() => record.validate(raw)).toThrow(/unknown fields/);
        expect(() => record.published(raw)).toThrow(/unknown fields/);
        for (const consultation of [{ organiser: 42 }, { participationUrl: 42 }]) {
            expect(() => record.normalize(community(consultation))).toThrow(/text or null/);
        }
    });

    it('reports invalid organiser and participation fields by section', () => {
        for (const organiser of ['not a did', 'http://ngo.example', 'https://user:password@ngo.example', 'did:web:ngo.example:' + 'x'.repeat(2048)]) {
            expect(record.validate(community({ organiser })).errors).toContainEqual(expect.objectContaining({ code: 'consultation-organiser', section: 'consultation' }));
        }
        for (const participationUrl of ['http://ngo.example', 'javascript:alert(1)', '/join', 'https://user:password@ngo.example/join', 'https://ngo.example/' + 'x'.repeat(2048)]) {
            expect(record.validate(community({ participationUrl })).errors).toContainEqual(expect.objectContaining({ code: 'consultation-participation-url', section: 'consultation' }));
        }
    });

    it('validates apartment inventory and commits stable unit terms', () => {
        const pdf = { name: 'unit.pdf', mediaType: 'application/pdf', data: Buffer.from('%PDF-1.7').toString('base64') };
        const unit = { unitId: 'unit-a', label: 'A', xrayBuilding: 'zagreb::gdi-3d::building-1', unit: '3::1', at: '45.8,15.96,18', priceUsdcAtomic: '1000000', depositUsdcAtomic: '1000000', drawing: pdf };
        const funding = { targetUsdcAtomic: '1000000', contract: pdf, apartments: { projectId: 'project-a', units: [unit] } };
        expect(record.fundingError(funding)).toBeNull();
        expect(record.apartmentUnitKey('project-a', 'unit-a')).toMatch(/^[a-f0-9]{64}$/);
        expect(record.apartmentTermsHash(funding, unit)).toMatch(/^[a-f0-9]{64}$/);
        expect(record.fundingError({ ...funding, apartments: { projectId: 'project-a', units: [{ ...unit, at: '46,16,18' }, { ...unit, unitId: 'unit-b' }] } })).toMatch(/unique physical/);
    });
});

// A street vote under Living Tradition's rule covers only eligible houses: the record keeps the check
// (planning/eligibility.js) and validation holds the agreement until every covered house passes it.
describe('street vote eligibility', () => {
    const E = require('../../frontend/js/planning/eligibility.js');
    const set = E.latest('gb-living-tradition-mansards');
    const codes = [1, 2, 3].map(n => n.toString(16).padStart(64, '0'));
    const raised = id => ({ type: 'Feature', geometry: null, properties: { basedOnExisting: true, sourceBuildingId: id, roof: 'mansard' } });
    const designOf = id => (id === 'layout-1' ? { geometry: { buildings: [raised('w36'), raised('w37')] } } : { geometry: { buildings: [] } });
    const house = (id, verdict, unknown = []) => ({ id, verdict, failing: [], unknown });
    const check = houses => ({ set: { id: set.id, version: set.version }, checkedAt: '2026-11-27T15:00:00.000Z', houses });
    const vote = eligibility => ({ ...fixture(), allocations: [], money: { currency: 'EUR', lines: [] },
        rule: { electorate: 'community', binding: false, approvalConfig: null, lens: [] },
        consultation: { organiser: null, participationUrl: null, voting: { schema: 'community-voting/v2', id: '6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7', codeHashes: codes,
            rule: { id: 'gb-street-vote-living-tradition', version: '2026-11-27' }, ...(eligibility ? { eligibility } : {}) } } });
    const issues = raw => record.validate(raw, { designOf }).errors.filter(error => error.code.startsWith('voting-eligibility')).map(error => error.code);

    it('needs a recorded check that covers exactly the raised houses and finds each eligible', () => {
        expect(issues(vote(null))).toEqual(['voting-eligibility-missing']);
        expect(issues(vote(check([house('osm:way/36', 'eligible'), house('osm:way/37', 'unknown', ['17.4'])])))).toEqual(['voting-eligibility-failed']);
        expect(issues(vote(check([house('osm:way/36', 'eligible')])))).toEqual(['voting-eligibility-stale']);
        expect(issues(vote(check([house('osm:way/36', 'eligible'), house('osm:way/37', 'eligible')])))).toEqual([]);
    });
    it('keeps the check in the published record, and refuses it on a rule that does not cover eligibility', () => {
        const passed = check([house('osm:way/36', 'eligible'), house('osm:way/37', 'eligible')]);
        expect(record.published(vote(passed)).consultation.voting.eligibility).toEqual(passed);
        const other = vote(passed);
        other.consultation.voting.rule = { id: 'gb-street-vote-strong-suburbs', version: '2026-11-25' };
        expect(() => record.normalize(other)).toThrow('Only a ballot rule that covers eligible buildings');
    });
});

// Strong Suburbs para 2: a street vote under the 2026-11-27 rule is held only on a plan that claims
// the Strong Suburbs street code, with a recorded check of this plan and street in which no building
// breaks the code or is excluded by it. Buildings not known yet do not hold it back.
describe('street vote on a plan that complies with its street code', () => {
    const CODE = { id: 'gb-strong-suburbs-street-code', version: '2021' };
    const claimed = PlanRecord.create('Block seven', [LAYOUT_CID, ROAD_CID], { at: '45.8,15.96,16', mode: '2d' }, null, [CODE]);
    const CLAIMED = { cid: Cid.cidOfObject(claimed), content: claimed };
    const codes = [1, 2].map(n => n.toString(16).padStart(64, '0'));
    const building = (verdict, lists = {}) => ({ design: 0, index: 0, factId: 'osm:way/36', kind: 'existing', verdict, failing: [], excluded: [], unknown: [], ...lists });
    const check = (buildings, planCid = CLAIMED.cid) => ({ set: CODE, checkedAt: '2026-11-27T15:00:00.000Z', planCid, street: null, buildings });
    const vote = (streetCode, { plan = CLAIMED, version = '2026-11-27' } = {}) => ({ ...fixture(), plan, allocations: [], money: { currency: 'EUR', lines: [] },
        rule: { electorate: 'community', binding: false, approvalConfig: null, lens: [] },
        consultation: { organiser: null, participationUrl: null, voting: { schema: 'community-voting/v2', id: '6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7', codeHashes: codes,
            rule: { id: 'gb-street-vote-strong-suburbs', version }, ...(streetCode ? { streetCode } : {}) } } });
    const issues = raw => record.validate(raw).errors.filter(error => error.code.startsWith('voting-street-code')).map(error => error.code);

    it('holds the vote on a building that breaks the code or that it excludes, and on a missing or stale check', () => {
        expect(issues(vote(null))).toEqual(['voting-street-code-missing']);
        expect(issues(vote(check([building('breaks', { failing: ['ssStoreys'] })])))).toEqual(['voting-street-code-failed']);
        expect(issues(vote(check([building('excluded', { excluded: ['ssListed'], unknown: ['ssStoreys'] })])))).toEqual(['voting-street-code-failed']);
        expect(issues(vote(check([building('meets')], PLAN.cid)))).toEqual(['voting-street-code-stale']);
        const failed = record.validate(vote(check([building('breaks', { failing: ['ssStoreys'] })]))).errors.find(error => error.code === 'voting-street-code-failed');
        expect(failed).toMatchObject({ set: CODE, buildings: [{ factId: 'osm:way/36', verdict: 'breaks', failing: ['ssStoreys'] }] });
        expect(failed.message).toContain('osm:way/36 (breaks: 30 ssStoreys)');
    });
    it('lets a vote go ahead with buildings not known yet, and keeps the check in the published record', () => {
        const unknown = check([building('unknown', { unknown: ['ssStoreys', 'ssCeilingMin'] }), { ...building('meets'), index: 1, factId: null, kind: 'new' }]);
        expect(issues(vote(unknown))).toEqual([]);
        expect(record.validate(vote(unknown)).valid).toBe(true);
        expect(record.published(vote(unknown)).consultation.voting.streetCode).toEqual(unknown);
    });
    // Agreement terms: the same rule and check with no voting codes (community/voting.js isTerms).
    it('publishes agreement terms with the rule and the recorded check, held back by the check as a vote is', () => {
        const terms = streetCode => { const raw = vote(streetCode); raw.consultation.voting.codeHashes = []; return raw; };
        const unknown = check([building('unknown', { unknown: ['ssStoreys'] })]);
        expect(record.validate(terms(unknown)).valid).toBe(true);
        expect(record.published(terms(unknown)).consultation.voting).toMatchObject({ codeHashes: [], rule: { id: 'gb-street-vote-strong-suburbs' }, streetCode: unknown });
        expect(issues(terms(check([building('breaks', { failing: ['ssStoreys'] })])))).toEqual(['voting-street-code-failed']);
        expect(issues(terms(null))).toEqual(['voting-street-code-missing']);
    });
    it('refuses a plan that does not claim the code, and leaves the advisory 2026-11-25 rule alone', () => {
        expect(issues(vote(check([building('meets')], PLAN.cid), { plan: PLAN }))).toEqual(['voting-street-code-unclaimed']);
        expect(issues(vote(null, { plan: PLAN, version: '2026-11-25' }))).toEqual([]);
        expect(() => record.normalize(vote(check([building('meets')]), { version: '2026-11-25' }))).toThrow('requires a street code');
    });
});
