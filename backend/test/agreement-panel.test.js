// Unit tests for frontend/js/agreement-panel.js and agreement-list.js: the pure helpers that word an
// agreement in its docked panel and in the Agreements list (status, land, allocations, ledger, rule,
// title, list rows, and once proposed its CID, link, index status and decision slot), over hand-made
// records, a stubbed ground check and the real AgreementRecord ledger; and its "On chain" section
// (M3): only a binding agreement has one (Mint, or the account's status, decision and escrow with the
// actions its state allows, from AgreementBridge.chainActions), a vote gets one line instead; and the
// rows of the Minted agreements dialog.
import { describe, it, expect, vi } from 'vitest';
import { load } from 'cheerio';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const panel = require('../../frontend/js/agreement-panel.js');
const list = require('../../frontend/js/agreement-list.js');
const record = require('../../frontend/js/agreement-record.js');
const format = require('../../frontend/js/format.js');
const bridge = require('../../frontend/js/solana/agreement-bridge.js');
const client = require('../../frontend/js/solana/agreement-client.js');
const PlanRecord = require('../../frontend/js/plan-record.js');
const Cid = require('../../frontend/js/cid.js');

describe('agreement panel tabs', () => {
    it('shows how many input parcels, output parcels and persons the agreement has', () => {
        const html = panel.tabbedHtml({ decision: '', inputs: '', outputs: '', persons: '' }, 'decision', (_key, fallback) => fallback, { inputs: 4, outputs: 9, persons: 3 });
        expect(html).toContain('data-agreement-properties-tab="inputs">Input parcels (4)</button>');
        expect(html).toContain('data-agreement-properties-tab="outputs">Output parcels (9)</button>');
        expect(html).toContain('data-agreement-properties-tab="persons">Persons (3)</button>');
        expect(html).toContain('data-agreement-properties-tab="decision">Decisions</button>');
    });

    it('shows the crowdfunding lens, payout and unrestricted contributor terms', () => {
        const verifier = '9xQeWvG816bUx9EPf9HmaT23yvVMZ4vQ1B9cY6p2gYt';
        const payout = 'So11111111111111111111111111111111111111112';
        const funding = {
            targetUsdcAtomic: '1000000',
            contract: { name: 'terms.txt', mediaType: 'text/plain', data: 'dGVybXM=' }
        };
        const html = panel.fundingTermsHtml({
            rule: { electorate: 'investors', lens: [verifier] },
            funding,
            published: { sponsor: payout }, deadline: '2099-01-01T00:00:00.000Z'
        }, (_key, fallback) => fallback);
        const disclosureLink = (markup, label) => {
            const $ = load(markup);
            const row = $('[data-agreement-funding-disclosure] > div').filter((_, element) => $(element).find('dt').text() === label);
            return { href: row.find('a').attr('href'), text: row.find('a').text() };
        };
        const $html = load(html);
        expect($html('[data-agreement-funding-disclosure] [data-agreement-lens-member]').map((_, el) => $html(el).attr('data-agreement-lens-member')).get()).toEqual([verifier]);
        expect($html('[data-agreement-funding-disclosure] [data-agreement-lens-rule]').text()).toBe('The lens member must confirm.');
        expect(disclosureLink(html, 'Developer payout wallet')).toEqual({
            href: `https://explorer.solana.com/address/${payout}?cluster=devnet`, text: payout
        });
        expect(html).toContain('The program checks the funding target. The lens checks investor eligibility and any other conditions.');
        expect(html).not.toContain('data-agreement-lens-developer');
        expect(html).toContain('Any wallet can contribute');
        expect(html).toContain('The protocol does not perform a KYC check.');

        // An unminted published agreement still discloses its configured wallets.
        const unminted = panel.fundingTermsHtml({
            rule: { electorate: 'investors', lens: [verifier] }, funding,
            sponsor: payout, published: { sponsor: null }, deadline: '2099-01-01T00:00:00.000Z'
        }, (_key, fallback) => fallback);
        expect(disclosureLink(unminted, 'Developer payout wallet')).toEqual({
            href: `https://explorer.solana.com/address/${payout}?cluster=devnet`, text: payout
        });

        const missing = panel.fundingTermsHtml({
            rule: { electorate: 'investors', lens: [] }, funding,
            published: {}, deadline: '2099-01-01T00:00:00.000Z'
        }, (_key, fallback) => fallback);
        const $missing = load(missing);
        expect($missing('[data-agreement-funding-disclosure] a')).toHaveLength(0);
        expect($missing('[data-agreement-lens-rule]').text()).toBe('No lens: the round settles on its funding target alone.');

        // The developer listing its own key as a verifier is allowed, and said plainly.
        const own = load(panel.fundingTermsHtml({
            rule: { electorate: 'investors', lens: [verifier, payout], lensThreshold: 2 }, funding,
            published: { sponsor: payout }, deadline: '2099-01-01T00:00:00.000Z'
        }));
        expect(own('[data-agreement-lens-rule]').text()).toBe('2 of 2 must confirm.');
        expect(own('[data-agreement-lens-developer]').text()).toBe('The developer is one of the verifiers.');
    });
});

describe('crowdfunding progress', () => {
    it('distinguishes unread escrow from zero and keeps exact totals beyond the target', () => {
        const amount = raised => panel.fundingAmountView('2500000000', raised);
        expect(amount(null)).toEqual({ target: '2500', value: null, text: 'Target of 2500 devnet USDC' });
        expect(amount(0n)).toMatchObject({ value: '0', text: '0 of 2500 devnet USDC' });
        expect(amount(1n).value).toBe('0.000001');
        expect(amount(1000000n)).toEqual({ target: '2500', value: '1', text: '1 of 2500 devnet USDC' });
        expect(amount(2500000000n).value).toBe('2500');
        expect(amount(18446744073709551615n)).toMatchObject({ value: '2500', text: '18446744073709.551615 of 2500 devnet USDC' });
    });

    it('shows the actual time left and drains only over the ten days through the deadline', () => {
        const deadline = '2030-12-31T23:59:59Z';
        const day = 86400;
        const countdown = (seconds, status = 'Active') => panel.fundingCountdown(deadline, status, Date.parse(deadline) - seconds * 1000);
        expect(countdown(365 * day)).toMatchObject({ value: 10 * day, text: '365 days' });
        expect(countdown(10 * day).value).toBe(10 * day);
        expect(countdown(5 * day)).toMatchObject({ value: 5 * day, text: '5 days' });
        expect(countdown(3600).text).toBe('1 hour');
        expect(countdown(60).text).toBe('1 minute');
        expect(countdown(1)).toEqual({ value: 1, text: '1 second', delay: 1000 });
        expect(countdown(0)).toEqual({ value: 0, text: '0 seconds', delay: 1000 });
        expect(countdown(-1)).toEqual({ value: 0, text: 'Deadline reached', delay: null });
        for (const status of ['Executed', 'Cancelled', 'Expired']) {
            expect(countdown(10 * day, status.toLowerCase())).toEqual({ value: 0, text: status, delay: null });
        }
        expect(panel.fundingCountdown(null, 'Active')).toBeNull();
    });
});

// A translator that shows which key was asked for, and with what count.
const keys = (key, _fallback, params = {}) => (params.count === undefined ? key : `${key}#${params.count}`);

function rect(x0, y0, x1, y1) {
    const at = (x, y) => [15.96 + x * 1e-3, 45.8 + y * 1e-3];
    return { type: 'Polygon', coordinates: [[at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1), at(x0, y0)]] };
}
// Each input parcel is one abstract party, its owner(s).
const K9 = 'parcel-owner:k9', K10 = 'parcel-owner:k10';
const K9_NAME = 'Owner(s) of parcel k9', K10_NAME = 'Owner(s) of parcel k10';

function output(pieceId, geometry, areaM2, fromParcelIds = ['k9']) {
    return { hash: record.outputHash(geometry), pieceId, areaM2, fromParcelIds, producedBy: 'layout-1', role: 'plot', geometry };
}

// A layout over k9 and k10: four pieces with one explicit recipient each.
function agreement(overrides = {}) {
    const outputs = [
        output('k9-p1', rect(0, 0, 1, 2), 400),
        output('k9-p2', rect(1, 0, 3, 2), 300),
        output('k10-p1', rect(3, 0, 4, 2), 200, ['k10']),
        output('k10-p2', rect(4, 0, 5, 2), 100, ['k10'])
    ];
    const designCids = ['bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'];
    const planContent = PlanRecord.create('Courtyard plan', designCids, { at: '45.8,15.96,16', mode: '2d' });
    const raw = {
        schema: 'agreement/v1',
        id: 'ag-1',
        title: null,
        city: 'zagreb',
        createdAt: '2026-10-21T10:00:00.000Z',
        updatedAt: '2026-10-21T10:00:00.000Z',
        designs: [{ proposalId: 'layout-1', title: 'Courtyard layout', goal: 'parcel-layout', cid: 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku' }],
        plan: { cid: Cid.cidOfObject(planContent), content: planContent },
        inputs: {
            parcels: [{ parcelId: 'k9', areaM2: 700 }, { parcelId: 'k10', areaM2: 300 }],
            openGroundM2: 0
        },
        outputs,
        allocations: [
            { output: outputs[0].hash, to: { kind: 'public' } },
            { output: outputs[1].hash, to: { kind: 'party', ownerKey: K10 } },
            { output: outputs[2].hash, to: { kind: 'party', ownerKey: K9 } },
            { output: outputs[3].hash, to: { kind: 'party', ownerKey: K9 } }
        ],
        money: { currency: 'EUR', lines: [] },
        rule: { electorate: 'owners', binding: true, approvalConfig: null, lens: [] },
        deadline: null,
        ...overrides
    };
    return overrides.rule === null ? raw : record.settle(raw);
}

describe('statusOf', () => {
    it('inspects exact input, output and person geometry without changing ownership or records', () => {
        const value = agreement(), original = { type: 'Feature', properties: { parcelId: 'k9' }, geometry: rect(0, 0, 3, 2) };
        const context = { designOf: id => id === 'layout-1' ? { proposalId: id } : null,
            inputOf: id => id === 'k9' ? original : null, outlineOf: () => [original] };
        const before = JSON.stringify(value);
        expect(panel.inspectionFeatures(value, 'input', 'k9', context)).toEqual([original]);
        expect(panel.inspectionFeatures(value, 'design', 'layout-1', context)).toEqual([original]);
        expect(panel.inspectionFeatures(value, 'output', value.outputs[0].hash, context)[0].geometry).toEqual(value.outputs[0].geometry);
        const person = panel.inspectionFeatures(value, 'person', K9, context);
        expect(person[0]).toEqual(original);
        expect(person.slice(1).map(feature => feature.geometry)).toEqual(value.outputs.slice(2).map(output => output.geometry));
        expect(panel.inspectionFeatures(value, 'public', 'public', context).map(feature => feature.geometry)).toEqual([value.outputs[0].geometry]);
        expect(panel.inspectionFeatures(value, 'output', 'missing', context)).toEqual([]);
        expect(JSON.stringify(value)).toBe(before);
    });
    it('has nothing to say while the agreement matches the map', () => {
        expect(panel.statusOf({ current: true, reasons: [] })).toEqual({ current: true, reasons: [] });
        expect(panel.statusHtml({ status: panel.statusOf({ current: true, reasons: [] }) })).toBe('');
    });

    it('uses a generic reason if the map check supplies none', () => {
        expect(panel.statusOf({ current: false, reasons: [] }).reasons).toEqual([{ code: 'unknown', proposalId: null, text: 'the map changed' }]);
    });

    it('says why it no longer matches, each reason once, and leaves out codes it does not know', () => {
        const status = panel.statusOf({
            current: false,
            reasons: [
                { code: 'design-changed', proposalId: 'p-1' }, { code: 'design-changed', proposalId: 'p-1' },
                { code: 'design-changed', proposalId: 'p-2' }, { code: 'ground-changed' }, { code: 'something-new' }
            ]
        });
        expect(status).toMatchObject({ current: false });
        expect(status.reasons).toEqual([
            { code: 'design-changed', proposalId: 'p-1', text: 'a design changed' },
            { code: 'design-changed', proposalId: 'p-2', text: 'a design changed' },
            { code: 'ground-changed', proposalId: null, text: 'the ground changed' }
        ]);
        expect(panel.statusOf({ current: false, reasons: [{ code: 'design-missing', proposalId: 'p-3' }, { code: 'design-not-applied', proposalId: 'p-4' }] }, keys).reasons
            .map(reason => reason.text)).toEqual(['agreement.panel.status.reasons.designMissing', 'agreement.panel.status.reasons.designNotApplied']);
    });

    it('never calls an unchecked agreement current', () => {
        expect(panel.statusOf(null).current).toBe(false);
        expect(panel.statusOf({ reasons: [] }).current).toBe(false);
    });
});

describe('landSummary', () => {
    it('counts the input parcels, adds their area and counts the resulting pieces', () => {
        expect(panel.landSummary(agreement())).toEqual({ parcels: 2, areaM2: 1000, pieces: 4, openGroundM2: 0 });
    });

    it('leaves the area unknown, never 0, when one input area is unknown', () => {
        const unknown = agreement();
        unknown.inputs.parcels[1].areaM2 = null;
        expect(panel.landSummary(unknown).areaM2).toBeNull();
        expect(panel.landSummary(null)).toEqual({ parcels: 0, areaM2: 0, pieces: 0, openGroundM2: null });
    });
});

describe('ownerOutcomes, resulting land and people', () => {
    it('counts the pieces each input parcel\'s party receives, and names who gets none or several', () => {
        const value = agreement();
        expect(panel.ownerOutcomes(value)).toEqual({ owners: 2, none: [],
            several: [{ ownerKey: K9, name: K9_NAME, pieces: 2 }] });
        // k10's only piece goes public; a proposer piece counts for nobody.
        value.allocations[1] = { output: value.outputs[1].hash, to: { kind: 'public' } };
        expect(panel.ownerOutcomes(value).none).toEqual([{ ownerKey: K10, name: K10_NAME, pieces: 0 }]);
        value.allocations[3] = { output: value.outputs[3].hash, to: { kind: 'proposer' } };
        expect(panel.ownerOutcomes(value)).toMatchObject({ several: [], none: [{ ownerKey: K10 }] });
        value.allocations = [];
        expect(panel.ownerOutcomes(value)).toMatchObject({ owners: 2, several: [], none: [{ ownerKey: K9 }, { ownerKey: K10 }] });
        expect(panel.ownerOutcomes(null)).toEqual({ owners: 0, none: [], several: [] });
    });

    it('keeps resulting land in Output parcels and ownership outcomes with People', () => {
        globalThis.CbFormat = format;
        const value = agreement();
        value.allocations[1] = { output: value.outputs[1].hash, to: { kind: 'public' } };
        const pieces = panel.outputsHtml(panel.allocationLines(value), { ...panel.landSummary(value), openGroundM2: 59.6 });
        expect(pieces.match(/data-agreement-piece=/g)).toHaveLength(4);
        expect(pieces).toContain('Open ground');
        expect(pieces).not.toContain('data-agreement-owners');
        const outcomes = panel.outcomesHtml(panel.ownerOutcomes(value));
        expect(outcomes).toMatch(/data-agreement-owners="none">No piece: <button[^>]+data-agreement-object-id="parcel-owner:k10"[^>]*>Owner\(s\) of parcel k10<\/button>/);
        expect(outcomes).toMatch(/data-agreement-owners="several">Several pieces: <button[^>]+>Owner\(s\) of parcel k9 \(2\)<\/button>/);
        const land = panel.landHtml(panel.landSummary(value));
        expect(land).not.toContain('data-agreement-piece');
        expect(land).not.toContain('data-agreement-owners');
    });
});

describe('allocationLines', () => {
    it('words the explicit recipient of each piece', () => {
        const lines = panel.allocationLines(agreement());
        expect(lines.map(line => line.label)).toEqual(['New parcel 1', 'New parcel 2', 'New parcel 3', 'New parcel 4']);
        expect(lines.every(line => !line.unchanged)).toBe(true);
        expect(lines.map(line => line.kind)).toEqual(['public', 'party', 'party', 'party']);
        expect(lines.map(line => line.to)).toEqual(['Public', K10_NAME, K9_NAME, K9_NAME]);
        expect(lines[0].area).toBe(format.formatArea(400));
        expect(lines[0].hash).toBe(agreement().outputs[0].hash);
    });

    it('names no recipient for a piece no line allocates', () => {
        const lines = panel.allocationLines(agreement({ allocations: [] }), keys);
        expect(lines[0].kind).toBeNull();
        expect(lines[0].to).toBe('—');
        expect(lines[0].label).toBe('agreement.land.newParcel 1');
    });

    it('names an output that is an input parcel as it is by its id, marked No change on both sides', () => {
        globalThis.CbFormat = format;
        // k10 passes through whole: no design produced it, it stands on k10 alone with k10's area.
        const kept = { hash: record.outputHash(rect(3, 0, 5, 2)), pieceId: 'k10', areaM2: 300, fromParcelIds: ['k10'], producedBy: null, role: 'parcel', geometry: rect(3, 0, 5, 2) };
        const value = agreement({ outputs: [output('k9-p1', rect(0, 0, 1, 2), 400), output('k9-p2', rect(1, 0, 3, 2), 300), kept], allocations: [] });
        const lines = panel.allocationLines(value);
        expect(lines.map(line => [line.label, line.unchanged])).toEqual([['New parcel 1', false], ['New parcel 2', false], ['k10', true]]);
        const outputs = panel.outputsHtml(lines);
        expect(outputs.match(/data-agreement-no-change/g)).toHaveLength(1);
        expect(outputs).not.toContain('fa-arrow-right');
        const inputs = panel.inputsHtml(value);
        expect(inputs.match(/data-agreement-no-change/g)).toHaveLength(1);
        expect(inputs).toMatch(/data-agreement-object-id="k10"[^]*No change/);
        // A smaller remainder of the same parcel is a new parcel.
        expect(panel.allocationLines(agreement({ outputs: [{ ...kept, areaM2: 250 }], allocations: [] }))[0].label).toBe('New parcel 1');
    });
});

describe('parcel tables', () => {
    it('names owners once per row: Current owners on the input, the source parcel on a new piece, Public', () => {
        globalThis.CbFormat = format;
        const value = agreement();
        value.allocations[0] = { output: value.outputs[0].hash, to: { kind: 'public' } };
        const inputs = panel.inputsHtml(value);
        expect(inputs).toContain('data-agreement-inputs');
        expect(inputs).not.toContain('Owner(s) of parcel');
        expect(inputs.match(/<td>Current owners<\/td>/g)).toHaveLength(2);
        const lines = panel.allocationLines(value);
        expect(lines.map(line => line.owners)).toEqual(['Public', 'Owners of k10', 'Owners of k9', 'Owners of k9']);
        const outputs = panel.outputsHtml(lines);
        expect(outputs).toMatch(/<th scope="row"><button[^>]+data-agreement-inspect="output"[^>]*>New parcel 2<\/button><\/th><td>Owners of k10<\/td>/);
        // Three columns, each a sort button; four rows are read without a search field.
        expect(outputs.match(/data-agreement-sort="(parcel|owners|area)"/g)).toEqual(['data-agreement-sort="parcel"', 'data-agreement-sort="owners"', 'data-agreement-sort="area"']);
        expect(outputs).not.toContain('data-agreement-filter=');
    });

    it('names recorded owners and keeps an unchanged parcel with them', () => {
        globalThis.CbFormat = format;
        const kept = { hash: record.outputHash(rect(3, 0, 5, 2)), pieceId: 'k10', areaM2: 300, fromParcelIds: ['k10'], producedBy: null, role: 'parcel', geometry: rect(3, 0, 5, 2) };
        const value = agreement({ outputs: [kept], allocations: [] });
        expect(panel.allocationLines(value)[0].owners).toBe('Current owners');
        value.rule = { ...value.rule, approvalConfig: { rights: { parcels: [{ parcelId: 'k10', complete: true, owners: [{ ownerId: 'ana', share: '1/1' }] }] } } };
        expect(panel.allocationLines(value)[0].owners).toMatch(/^ana /);
        expect(panel.inputsHtml(value)).toMatch(/k10<\/button> <span[^>]+data-agreement-no-change[^]*?<td>ana /);
    });

    it('sorts ids naturally, areas by size with unknown last, and searches every word', () => {
        const rows = [{ parcel: '10', owners: 'Ben', area: 50 }, { parcel: '2', owners: 'ana', area: null }, { parcel: '1', owners: 'Cy', area: 300 }];
        expect(panel.sortParcelRows(rows, 'parcel').map(row => row.parcel)).toEqual(['1', '2', '10']);
        expect(panel.sortParcelRows(rows, 'parcel', 'descending').map(row => row.parcel)).toEqual(['10', '2', '1']);
        expect(panel.sortParcelRows(rows, 'owners').map(row => row.owners)).toEqual(['ana', 'Ben', 'Cy']);
        expect(panel.sortParcelRows(rows, 'area').map(row => row.area)).toEqual([50, 300, null]);
        expect(panel.sortParcelRows(rows, 'area', 'descending').map(row => row.area)).toEqual([300, 50, null]);
        expect(rows.filter(row => panel.parcelRowMatches(row, 'BEN 1')).map(row => row.parcel)).toEqual(['10']);
        expect(rows.filter(row => panel.parcelRowMatches(row, '  ')).length).toBe(3);
        const many = Array.from({ length: 6 }, (_, index) => ({ id: `p${index}`, label: `p${index}`, owners: 'x', areaM2: index }));
        expect(panel.parcelTableHtml(many, 'input')).toContain('data-agreement-filter="input"');
    });
});

describe('ledgerRows', () => {
    it('shows each party\'s contribution, receipt, signed net change and cash, the public last', () => {
        const rows = panel.ledgerRows({
            parties: [
                { ownerKey: 'agent-ana', displayName: 'Ana', contributedM2: 700, assignedM2: 100, changeM2: -600, cashCents: 100050 },
                { ownerKey: 'agent-boris', displayName: 'Boris', contributedM2: 300, assignedM2: 450, changeM2: 150, cashCents: -2500 },
                { ownerKey: 'agent-ceca', displayName: '', contributedM2: 0, assignedM2: 0, changeM2: 0, cashCents: 0, areaUnknown: true }
            ],
            publicM2: 400,
            // A London agreement: its cash is shown in its own money.
            currency: 'GBP'
        });
        expect(rows.map(row => row.name)).toEqual(['Ana', 'Boris', 'agent-ceca', 'Public']);
        expect(rows[0]).toMatchObject({ contributes: format.formatArea(700), receives: format.formatArea(100), change: `−${format.formatArea(600)}` });
        expect(rows[0].cash).toBe(`+${format.formatMoney(1000.5, 'GBP', { maxFractionDigits: 2, minFractionDigits: 2 })}`);
        expect(rows[1]).toMatchObject({ change: `+${format.formatArea(150)}`, cash: `−${format.formatMoney(25, 'GBP', { maxFractionDigits: 0, minFractionDigits: 0 })}` });
        // An unknown input area has no contribution or change to show; no cash is no line.
        expect(rows[2]).toMatchObject({ contributes: '—', change: '—', cash: '—' });
        expect(rows[3]).toMatchObject({ ownerKey: null, contributes: '—', receives: format.formatArea(400), cash: '—' });
        expect(panel.ledgerRows(null)).toEqual([]);
    });

    it('shows proposer acquisition land and its balancing cash in saved agreement rows', () => {
        const rows = panel.ledgerRows({ parties: [], proposerM2: 2000, publicM2: 0, currency: 'EUR', money: { sponsorCents: -20000000 } });
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ name: 'Proposer', contributes: format.formatArea(0), receives: format.formatArea(2000),
            cash: `−${format.formatMoney(200000, 'EUR', { maxFractionDigits: 0, minFractionDigits: 0 })}` });
        const raw = agreement(); raw.allocations[0].to = { kind: 'proposer' };
        expect(panel.allocationLines(raw)[0]).toMatchObject({ kind: 'proposer', to: 'Proposer' });
    });

    it('reads the ledger AgreementRecord computes', () => {
        const rows = panel.ledgerRows(record.ledger(agreement()));
        expect(rows.map(row => row.name)).toEqual([K10_NAME, K9_NAME, 'Public']);
        // k10's owners put in 300 m² and receive piece 2; k9's put in 700 m² and receive pieces 3
        // and 4; piece 1 goes to the public.
        expect(rows[1]).toMatchObject({ ownerKey: K9, contributes: format.formatArea(700), receives: format.formatArea(300), change: `−${format.formatArea(400)}` });
        expect(rows[0]).toMatchObject({ ownerKey: K10, contributes: format.formatArea(300), receives: format.formatArea(300), change: format.formatArea(0), cash: '—' });
        expect(rows[2].receives).toBe(format.formatArea(400));
    });

    it('writes the agreement record and the signing summary from the same terms, without inspect controls', () => {
        const ledger = { rows: panel.ledgerRows(record.ledger(agreement())), sponsor: '', error: null };
        const value = { ...agreement(), published: { cid: CID, sponsor: SPONSOR } };
        const rule = panel.ruleSummary(value.rule);
        const lens = [{ key: LENS, label: 'Alatau City Authority' }];
        const html = panel.recordHtml({ agreement: value, ledger, rule, deadline: '', lens, threshold: 1,
            chain: { status: 'Active', decision: 'Pending', lensConfirmed: [], lensThreshold: 1, address: ACCOUNT },
            decisions: [{ party: 'authority-1', signer: OTHER_WALLET, decision: 'accept', decidedAt: '2026-11-25T10:00:00.000Z' }] });
        const $ = load(html);
        expect($('[data-agreement-record]')).toHaveLength(1);
        expect($.text()).toContain(CID);
        expect($.text()).toContain(SPONSOR);
        expect($.text()).toContain(`Alatau City Authority (${LENS})`);
        expect($.text()).toContain(ACCOUNT);
        expect($('[data-agreement-record-ledger] tbody tr').map((_, row) => $(row).find('th').text()).get()).toEqual([K10_NAME, K9_NAME, 'Public']);
        expect($('[data-agreement-record-decisions] tbody tr').first().text()).toContain(OTHER_WALLET);
        expect($('button')).toHaveLength(0);
        // An owner's summary shows their parties' rows; an authority's shows every row.
        const own = load(panel.signingSummaryHtml({ agreement: value, ledger, rule, deadline: '', lens, threshold: 1, ownerKeys: [K9] }));
        expect(own('[data-agreement-record-ledger] tbody tr').map((_, row) => own(row).find('th').text()).get()).toEqual([K9_NAME]);
        const all = load(panel.signingSummaryHtml({ agreement: value, ledger, rule, deadline: '', lens, threshold: 1 }));
        expect(all('[data-agreement-record-ledger] tbody tr')).toHaveLength(3);
        expect(all.text()).toContain(CID);
    });

    it('derives person rows only from ownership rights that name people', () => {
        const value = agreement();
        expect(panel.personRows(value, 'EUR')).toBeNull();
        expect(panel.personsHtml(null)).toBe('');
        // Ana owns k9 alone; Ana and Ben own k10 half each. k9's party pays for the 400 m² it gives up.
        const rights = { schema: 'parcel-rights/v1', source: { provider: 'upload' }, parcels: [
            { parcelId: 'k9', complete: true, areaM2: null, owners: [{ ownerId: 'ana', share: '1/1' }] },
            { parcelId: 'k10', complete: true, areaM2: null, owners: [{ ownerId: 'ana', share: '1/2' }, { ownerId: 'ben', share: '1/2' }] }
        ] };
        const named = record.settle({ ...value, rule: { electorate: 'owners', binding: true, lens: [], settlement: { method: 'area', rateCentsPerM2: 101, contributionBasisPoints: 0 },
            approvalConfig: { schema: 'proposal-approval/v1', rights, policy: { type: 'unanimous' } } } });
        const derived = panel.personRows(named, 'EUR', new Map([['ana', 'Ana']]));
        expect(derived.unresolved).toBe(0);
        expect(derived.rows.map(row => [row.personId, row.name, row.receives])).toEqual([
            ['ana', 'Ana', format.formatArea(300 + 150)], ['ben', 'ben', format.formatArea(150)]]);
        // k9 receives 400 × 1.01 = 404 EUR; Ana holds all of it.
        expect(derived.rows[0].cash).toBe(`+${format.formatMoney(404, 'EUR', { maxFractionDigits: 0, minFractionDigits: 0 })}`);
        const html = panel.personsHtml(derived);
        expect(html).toContain('data-agreement-derived-persons');
        expect(html).toContain('<tr data-agreement-person="ben"><th scope="row">ben</th>');
        const byParty = panel.ledgerHtml({ rows: panel.ledgerRows(record.ledger(named)) }, undefined,
            { title: 'By parcel party', collapsible: true, open: true });
        const byPerson = panel.personsHtml(derived, undefined, { title: 'By person', collapsible: true });
        expect(byParty).toContain('<details class="agreement-panel-disclosure" open><summary>By parcel party</summary>');
        expect(byPerson).toContain('<details class="agreement-panel-disclosure"><summary>By person</summary>');
    });
});

describe('the rule, the title and the designs', () => {
    it('words who decides and whether it binds', () => {
        expect(panel.ruleSummary({ electorate: 'owners', binding: true }, keys, () => 'the approval rule')).toEqual({
            electorate: 'agreement.rule.electorate.owners', binding: 'agreement.rule.binding', detail: 'the approval rule'
        });
        expect(panel.ruleSummary({ electorate: 'community', binding: false }, keys, () => 'never asked')).toEqual({
            electorate: 'agreement.rule.electorate.community', binding: 'agreement.rule.nonBinding', detail: ''
        });
        expect(panel.ruleShort({ electorate: 'owners', binding: true })).toBe('Decided by the owners · Binding');
        expect(panel.ruleShort({ electorate: 'owners', binding: false })).toBe('Decided by the owners · Non-binding');
        expect(panel.ruleShort({ electorate: 'community', binding: false })).toBe('Decided by a community vote · Non-binding');
    });

    it('titles an untitled agreement by the day it was created', () => {
        expect(panel.titleOf(agreement({ title: '  Block 7  ' }))).toBe('Block 7');
        expect(panel.titleOf(agreement())).toBe(`Agreement of ${format.formatDate('2026-10-21T10:00:00.000Z')}`);
        expect(panel.titleOf(agreement({ createdAt: null }))).toBe('Agreement');
    });

    it('lists the designs as this browser holds them: a deleted one cannot be selected', () => {
        const held = { 'layout-1': { proposalId: 'layout-1', goal: 'parcel-layout', applied: true } };
        const rows = panel.designRows(agreement({ designs: [
            { proposalId: 'layout-1', title: 'Courtyard layout', goal: 'parcel-layout' },
            { proposalId: 'road-9', title: null, goal: 'road-track' }
        ] }), { designOf: id => held[id] || null, isApplied: r => r.applied === true, typeLabel: r => `type:${r.goal}` });
        expect(rows).toEqual([
            { proposalId: 'layout-1', labelId: 'layout-1', title: 'Courtyard layout · layout-1', type: 'type:parcel-layout', missing: false, applied: true },
            { proposalId: 'road-9', labelId: 'road-9', title: 'Untitled design · road-9', type: 'type:road-track', missing: true, applied: false }
        ]);
    });

    it('asks for the stored inputs and everything the designs held here take now', () => {
        const fabric = { producedBy: id => (id === 'road-1' ? [{ properties: { cadastreParcelIds: ['k12', 'k10'] } }] : []) };
        const ids = panel.groundIds(agreement(), [{ proposalId: 'layout-1', cadastreParcelIds: ['k9'] }, { proposalId: 'road-1', cadastreParcelIds: [] }], fabric);
        expect(ids).toEqual(['k9', 'k10', 'k12']);
    });
});

describe('panel HTML', () => {
    it('warns with the reasons and the design they name, or says that it is still reading', () => {
        const stale = panel.statusHtml({
            status: panel.statusOf({ current: false, reasons: [{ code: 'design-changed', proposalId: 'layout-1' }, { code: 'ground-changed' }] }),
            designTitles: new Map([['layout-1', 'Courtyard <layout>']])
        });
        expect(stale).toContain('data-agreement-status="stale"');
        expect(stale).toContain('agreement-panel-note--warning');
        expect(stale).toContain('Does not match the map: a design changed (Courtyard &lt;layout&gt;); the ground changed. Propose requires a matching map.');
        expect(stale).not.toContain('data-agreement-action="apply-designs"');
        const proposed = panel.statusHtml({ published: true, status: panel.statusOf({ current: false, reasons: [{ code: 'design-not-applied', proposalId: 'layout-1' }] }) });
        expect(proposed).toContain('Does not match the map: a design is not applied.');
        expect(proposed).not.toContain('data-agreement-action="apply-designs"');
        expect(panel.statusHtml({ checking: true })).toContain('Reading the land under the designs…');
        expect(panel.statusHtml({ error: 'offline' })).toContain('The agreement could not be checked against the map: offline');
    });

    it('opens with See plan and the standard Plan icon in every agreement state', () => {
        for (const options of [{ canPropose: true }, { published: true, readOnly: true }]) {
            const html = panel.actionsHtml({ ...options, plan: { cid: 'plan-1', title: 'Courtyard plan' } });
            expect(html).toMatch(/^<div class="agreement-panel-actions"><button[^>]+data-agreement-action="plan"[^>]+title="Courtyard plan[^"]*"[^>]*><i class="fas cb-icon-plan" aria-hidden="true"><\/i> See plan<\/button>/);
            expect(html).not.toMatch(/data-agreement-action="(?:compare|apply-agreement|apply-designs)"/);
        }
    });

    it('offers Effects on neighbours directly on agreements with a plan when guides apply', () => {
        const plan = { cid: 'plan-1', title: 'Calbourne Avenue plan' };
        const ready = panel.actionsHtml({ published: true, readOnly: true, plan, canEffects: 'ready' });
        expect(ready).toContain('data-agreement-action="effects"');
        expect(ready).not.toMatch(/data-agreement-action="effects"[^>]*\bhidden\b/);
        const code = panel.actionsHtml({ published: true, readOnly: true, plan, canEffects: 'code' });
        expect(code).toContain('data-neighbour-effects-control="plan-code"');
        expect(code).not.toMatch(/data-agreement-action="effects"[^>]*\bhidden\b/);
        const pending = panel.actionsHtml({ published: true, readOnly: true, plan, canEffects: 'pending' });
        expect(pending).toMatch(/data-agreement-action="effects"[^>]*\bhidden\b/);
        expect(panel.actionsHtml({ published: true, readOnly: true, canEffects: 'ready' })).not.toContain('data-agreement-action="effects"');
    });

    it('offers Propose only for a current agreement not yet proposed, and no Edit once proposed', () => {
        const draft = panel.actionsHtml({ canPropose: true });
        expect(draft).toMatch(/class="btn btn-primary" data-agreement-action="propose"/);
        expect(draft).toContain('data-agreement-action="edit"');
        expect(panel.actionsHtml()).not.toContain('data-agreement-action="propose"');
        // A proposed agreement is immutable: a change is a new agreement.
        const proposed = panel.actionsHtml({ published: true });
        expect(proposed).not.toContain('data-agreement-action="propose"');
        expect(proposed).not.toContain('data-agreement-action="edit"');
        expect(proposed).not.toContain('data-agreement-action="delete"');
    });

    it('offers agreement terms a vote on them in place of a counter-agreement', () => {
        const terms = panel.actionsHtml({ published: true, readOnly: true, canCounter: true, terms: true });
        expect(terms).toContain('Start a vote on these terms');
        expect(terms).toContain('data-agreement-action="counter"');
        expect(terms).not.toContain('Counter-agreement');
        expect(panel.actionsHtml({ published: true, readOnly: true, canCounter: true })).toContain('Counter-agreement');
    });

    it('keeps published inspection read-only while allowing spatial previews', () => {
        const actions = panel.actionsHtml({ published: true, readOnly: true, canBet: true });
        expect(actions).not.toContain('data-agreement-action="compare"');
        expect(actions).not.toContain('data-agreement-action="edit"');
        expect(panel.actionsHtml({ readOnly: true })).not.toContain('data-agreement-action="edit"');
        expect(actions).not.toContain('data-agreement-action="delete"');
        expect(actions).not.toContain('data-agreement-action="bet"');
        expect(panel.statusHtml({ readOnly: true })).toBe('');
        // Owners decide on the published agreement, so a read-only view keeps their card.
        expect(panel.publishedHtml({ published: PUBLISHED, readOnly: true })).toContain('data-approval-card-slot');
        expect(panel.publishedHtml({ published: PUBLISHED, readOnly: true, electorate: 'community' })).not.toContain('data-approval-card-slot');
        expect(panel.designsHtml([{ proposalId: 'd1', title: 'Layout', type: 'Layout', missing: false }]))
            .toContain('data-agreement-inspect="design"');
        expect(panel.chainHtml({ published: true, readOnly: true, ref: null, actions: { canMint: true } }))
            .not.toContain('data-agreement-action="mint"');
    });

    it('keeps the scheme guide in Rules and puts counter-agreement in Actions', () => {
        const summary = { electorate: 'Decided by the owners', binding: 'Non-binding', detail: '' };
        const owners = panel.ruleHtml(summary, '', undefined, { owners: true, scheme: true });
        expect(owners).toContain('data-agreement-action="scheme-guide"');
        expect(owners).toContain('How this scheme works…');
        expect(owners).not.toContain('data-agreement-action="counter"');
        expect(panel.ruleHtml(summary, '', undefined, { owners: true, scheme: false })).toContain('Compare with a scheme…');
        const community = panel.ruleHtml(summary, '', undefined, { owners: false });
        expect(community).not.toContain('data-agreement-action="scheme-guide"');
        expect(community).not.toContain('data-agreement-action="counter"');
        expect(panel.actionsHtml({ canCounter: true })).toContain('data-agreement-action="counter"');
        expect(panel.ruleHtml(summary, '')).not.toContain('agreement-panel-actions');
    });

    it('opens an in-memory published record without reading or writing the local agreement store', async () => {
        const panelBody = { innerHTML: '' };
        const title = { textContent: '' };
        const closeButton = { setAttribute: vi.fn(), title: '' };
        const panelNode = {
            classList: { values: new Set(), add(value) { this.values.add(value); }, remove(value) { this.values.delete(value); }, contains(value) { return this.values.has(value); } },
            addEventListener: vi.fn(), setAttribute: vi.fn(), querySelectorAll: () => [],
            querySelector: selector => selector === '#agreement-panel-title' ? title
                : selector === '.agreement-panel-kind' ? { textContent: '' }
                : selector === '[data-agreement-action="close"]' ? closeButton
                    : selector === '[data-agreement-region="body"]' ? panelBody : null
        };
        const doc = {
            body: { appendChild: vi.fn(), classList: { add: vi.fn(), remove: vi.fn() } },
            addEventListener: vi.fn(), getElementById: () => null, createElement: () => panelNode
        };
        const store = { get: vi.fn(() => { throw new Error('read-only view must not read local storage'); }), save: vi.fn(), subscribe: vi.fn() };
        const approval = { setStatus: vi.fn(), sync: vi.fn(), render: vi.fn() };
        const win = {
            document: doc,
            AgreementStore: store,
            AgreementRecord: record,
            AgreementDialog: { sponsorLine: () => null },
            NamedPlans: { link: cid => `/plans/${cid}` },
            AgreementGround: {
                inputParcelIds: () => [], originalsById: () => new Map(),
                check: async () => ({ current: false, reasons: [] }), localHolders: () => () => null, areaOf: () => null
            },
            AgreementSync: { fetchAgreement: async () => ({ status: 'active' }) },
            ReadSource: { get: () => 'server', label: () => 'Our server' },
            ProposalApprovalPanel: approval,
            CbFormat: format,
            proposalStorage: { getProposal: () => null },
            CadastralParcelRepository: { ensureIds: async () => ({ features: [] }) },
            LiveParcelFabric: {},
            isApplied: () => false,
            PersistentStorage: {}, agentStorage: {}
        };
        const viewRecord = record.normalize(agreement({ title: 'Read-only view', published: PUBLISHED,
            rule: { electorate: 'owners', binding: false, approvalConfig: null, lens: [] } }));
        const browser = panel.browserPanel(win);

        await browser.mount({ replaceChildren: vi.fn(), isConnected: true }, { agreement: viewRecord, readOnly: true });
        await Promise.resolve();
        await Promise.resolve();

        expect(browser.current()).toBe(viewRecord.id);
        expect(store.get).not.toHaveBeenCalled();
        expect(store.save).not.toHaveBeenCalled();
        expect(title.textContent).toBe('Read-only view');
        expect(panelBody.innerHTML).not.toContain('Read-only');
        expect(panelBody.innerHTML).toContain('data-agreement-action="plan"');
        expect(panelBody.innerHTML).not.toContain('data-agreement-design=');
        expect(panelBody.innerHTML).toContain('See plan');
        expect(panelBody.innerHTML).not.toContain('Reading the land under the designs');
        expect(panelBody.innerHTML).not.toContain('data-agreement-action="edit"');
        expect(panelBody.innerHTML).not.toContain('data-agreement-action="delete"');
        // Owners decide on the published agreement: the read-only view hands its card the record itself.
        expect(panelBody.innerHTML).toContain('data-approval-card-slot');
        expect(approval.setStatus).toHaveBeenCalledWith(expect.anything(), expect.anything(), viewRecord);
        expect(approval.sync).toHaveBeenCalled();
    });

    it('words what the index says of a proposed agreement', () => {
        expect(panel.remoteStatusOf(null)).toEqual({ tone: 'neutral', label: 'Checking the server…' });
        expect(panel.remoteStatusOf({ loading: true, status: 'active' })).toMatchObject({ tone: 'neutral' });
        expect(panel.remoteStatusOf({ error: 'offline' })).toEqual({ tone: 'warning', label: 'Server status unavailable: offline' });
        expect(panel.remoteStatusOf({ status: 'expired' })).toEqual({ tone: 'danger', label: 'Expired' });
        expect(panel.remoteStatusOf({ status: 'active' })).toEqual({ tone: 'success', label: 'Active' });
    });

    it('names the chosen source when it is not our server alone, and which source served the agreement', () => {
        expect(panel.remoteStatusOf({ loading: true, sourceLabel: 'Chain' })).toEqual({ tone: 'neutral', label: 'Reading from Chain…' });
        expect(panel.remoteStatusOf({ error: 'no gateway', sourceLabel: 'Chain' })).toEqual({ tone: 'warning', label: 'Chain could not be read: no gateway' });
        // Our server alone: the panel reads as it always has.
        expect(panel.readFromHtml({ status: 'active', readFrom: 'server', readFromLabel: 'Our server' })).toBe('');
        const both = panel.readFromHtml({ status: 'active', sourceLabel: 'Both', readFrom: 'chain', readFromLabel: 'Chain',
            gateway: 'ipfs.filebase.io', serverError: 'This agreement is not on the server.', serverLabel: 'Our server' });
        expect(both).toContain('data-agreement-read-from="chain"');
        expect(both).toContain('Read from: Chain (IPFS gateway ipfs.filebase.io) · Our server could not be read: This agreement is not on the server.');
    });

    it('shows a proposed agreement\'s status only when it is news, and where its parties decide', () => {
        const cid = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq';
        const published = { cid, publishedAt: '2026-10-21T12:00:00.000Z', apiBase: 'https://api.example.test' };
        expect(panel.publishedHtml({ published: null })).toBe('');
        const owners = panel.publishedHtml({ published, remote: { cid, status: 'active' }, electorate: 'owners' });
        // The panel header's Copy link shares it: no CID, Share or Active badge of its own.
        expect(owners).not.toContain(cid.slice(0, 12));
        expect(owners).not.toContain('data-agreement-action="share"');
        expect(owners).not.toContain('data-agreement-remote-status');
        expect(owners).toContain('data-approval-card-slot');
        expect(panel.publishedHtml({ published, remote: { cid, loading: true }, electorate: 'owners' })).not.toContain('data-agreement-remote-status');
        expect(panel.publishedHtml({ published, remote: { cid, error: 'offline' }, electorate: 'owners' })).toContain('cb-badge--warning');
        expect(panel.publishedHtml({ published, remote: { cid, status: 'executed' }, electorate: 'owners' })).toContain('data-agreement-remote-status="executed"');
        expect(owners).not.toContain('data-agreement-community-note');
        const community = panel.publishedHtml({ published, remote: { cid, status: 'expired' }, electorate: 'community' });
        expect(community).toContain('data-agreement-community-note');
        expect(community).toContain('Community votes are counted without a blockchain transaction.');
        expect(community).not.toContain('M3');
        expect(community).not.toContain('data-approval-card-slot');
        expect(community).toContain('cb-badge--danger');
    });

    it('makes designs and output pieces inspectable rows, disabling missing geometry', () => {
        const designs = panel.designsHtml([{ proposalId: 'layout-1', labelId: 'bafkreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa12345678', title: 'Layout · …12345678', type: 'Parcel layout', missing: false, applied: true },
            { proposalId: 'gone', title: 'Gone', type: '', missing: true, applied: false }]);
        expect(designs).toMatch(/<button[^>]+data-agreement-design="layout-1"[^>]+data-agreement-inspect="design"[^>]*>/);
        expect(designs).toContain('class="agreement-panel-design__title" title="bafkreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa12345678">Layout · …12345678</span>');
        expect(designs).toMatch(/data-agreement-design="gone"[^>]+ disabled/);
        expect(designs.match(/cb-badge--applied/g)).toHaveLength(1);
        const pieces = panel.outputsHtml(panel.allocationLines(agreement()));
        expect(pieces.match(/data-agreement-piece=/g)).toHaveLength(4);
        expect(panel.outputsHtml([])).toBe('');
    });

    // The reader's summary under the picture (record-about.js), from the agreement and its designs.
    it('sums up a vote for a reader: its designs\' descriptions, street, voters, code, recorded check and rule', () => {
        const designs = new Map([['d-1', { description: 'A mansard storey on each house of Calbourne Avenue.' }], ['d-2', { description: 'A mansard storey on each house of Calbourne Avenue.' }]]);
        const vote = {
            title: 'Calbourne Avenue street vote', deadline: '2027-01-31T12:00:00.000Z', designs: [{ proposalId: 'd-1' }, { proposalId: 'd-2' }, { proposalId: 'gone' }],
            plan: { cid: 'plan-1', content: { title: 'Calbourne Avenue', designCids: ['c-1', 'c-2'], codes: [{ id: 'gb-strong-suburbs-street-code', version: '2021' }] } },
            rule: { electorate: 'community', binding: false },
            consultation: { voting: { rule: { id: 'gb-street-vote-strong-suburbs', version: '2026-11-27' }, codeHashes: ['a', 'b', 'c'], households: [['a', 'b'], ['c']],
                street: { name: 'Calbourne Avenue', part: 'street', side: 'both' },
                streetCode: { set: { id: 'gb-strong-suburbs-street-code', version: '2021' }, street: null, planCid: 'plan-1', checkedAt: '2026-11-28T16:43:26.580Z',
                    buildings: [{ kind: 'existing', index: 0, design: 0, factId: 'osm:way/1', failing: [], excluded: [], unknown: ['ssPre1918'], verdict: 'unknown' }] } } }
        };
        const $ = load(panel.aboutHtml(vote, id => designs.get(id) || null));
        expect($('[data-record-about-description]').map((_, p) => $(p).text()).get()).toEqual(['A mansard storey on each house of Calbourne Avenue.']);
        expect($('[data-record-about-place]').text()).toBe('Street: Calbourne Avenue · Both sides');
        expect($('[data-record-about-voters]').text()).toBe('3 residents in 2 households hold a voting code.');
        expect($('[data-record-about-code]').text()).toContain('Rules: Strong Suburbs street code');
        expect($('[data-record-about-check]').text()).toBe('Checked against Strong Suburbs street code on 28 Nov 2026 (buildings: 1):');
        expect($('[data-record-about-verdicts] li').map((_, li) => $(li).text()).get()).toEqual(['Not known yet: 1']);
        expect($('[data-record-about-buildings] .record-about__buildings > li > span').text()).toBe('Building way/1');
        expect($('[data-record-about-rule]').text()).toBe('Ballot rule: Street vote — Strong Suburbs');
        expect($('[data-record-about-deadline]').text()).toBe('Deadline: 31 Jan 2027');
        // An owners' agreement on the same plan says what is proposed and under whose code, not a vote's lines.
        const owners = load(panel.aboutHtml({ ...vote, rule: { electorate: 'owners', binding: true } }, id => designs.get(id) || null));
        expect(owners('[data-record-about-description]')).toHaveLength(1);
        expect(owners('[data-record-about-code]')).toHaveLength(1);
        for (const hook of ['place', 'voters', 'check', 'rule', 'deadline']) expect(owners(`[data-record-about-${hook}]`)).toHaveLength(0);
        // Nothing to say: no description, no code, not a vote.
        expect(panel.aboutHtml({ ...vote, rule: { electorate: 'owners', binding: true }, plan: { cid: 'plan-1', content: { title: 'Plan', designCids: ['c-1'] } } }, () => null)).toBe('');
    });
});

describe('Agreements list rows', () => {
    it('words a row: the title, the designs counted by the plural key, and the rule', () => {
        expect(list.rowLabel(agreement({ title: 'Block 7' }))).toEqual({ title: 'Block 7 · ag-1', id: 'ag-1', meta: '1 design · Decided by the owners · Binding' });
        const three = agreement({ designs: ['a', 'b', 'c'].map(id => ({ proposalId: id })), rule: { electorate: 'community', binding: false } });
        expect(list.rowLabel(three).meta).toBe('3 designs · Decided by a community vote · Non-binding');
        expect(list.rowLabel(three, keys)).toEqual({
            title: 'agreement.panel.untitled · ag-1',
            id: 'ag-1',
            meta: 'agreement.list.designs#3 · agreement.rule.electorate.community · agreement.rule.nonBinding'
        });
    });

    it('starts a new agreement from every applied design held here', () => {
        const records = [{ proposalId: 1, applied: true }, { proposalId: 'p-2', applied: false }, { proposalId: 'p-3', applied: true }, null, { applied: true }];
        expect(list.appliedDesignIds(records, r => r.applied === true)).toEqual(['1', 'p-3']);
        expect(() => list.appliedDesignIds(records)).toThrow(TypeError);
    });

    it('renders one button per agreement, or says there is none yet', () => {
        const html = list.rowsHtml([agreement({ id: 'ag-"1"', title: 'A & B' })]);
        expect(html).toContain('class="btn btn-quiet agreement-item" data-agreement-id="ag-&quot;1&quot;"');
        expect(html).toContain('title="ag-&quot;1&quot;"');
        expect(html).toContain('A &amp; B');
        expect(list.rowsHtml([])).toContain('No agreements yet. Apply designs, then create one.');
        expect(list.bodyHtml('')).toContain('<button type="button" class="btn btn-primary" data-agreement-action="create">');
        expect(list.bodyHtml('', keys)).toContain('<button type="button" class="btn btn-secondary" data-agreement-action="minted">agreement.minted.title</button>');
    });
});

// ---- On chain (M3) -------------------------------------------------------------------------------

const SPONSOR = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';
const OTHER_WALLET = 'HrcX5vC2ws2sKiLwpTyYG6Dnc3dmHT6zvuUp2xDs2pEx';
const LENS = '9S7jXSkWyDYF1W95E8JYDwjpqR9tfXZiMKc6L3NGgJ71';
const ACCOUNT = 'Cp886ML2Ja4FF3SMmyUeW16rRGsLrBcRW8kfWS1VfN7W';
const CID = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq';
const PUBLISHED = { cid: CID, publishedAt: '2026-10-21T12:00:00.000Z', apiBase: 'https://api.example.test', sponsor: SPONSOR };
const NOW = 1_790_000_000;
const SOL = 1_000_000_000n;
// An agreement account as AgreementClient.readAgreement decodes it.
const account = (overrides = {}) => ({
    address: ACCOUNT, cid: CID, authority: SPONSOR, lens: LENS, lenses: [LENS], lensThreshold: 1, lensConfirmed: [],
    fundingMint: null, requiredFunding: 0n, fundingMet: false, fundingObserved: 0n, fundingMetAt: 0, payout: SPONSOR, deadline: 0, createdAt: NOW - 100,
    requiredLamports: SOL, escrowLamports: 0n, statusCode: 0, status: 'Active', openGround: false, decisionCode: 0, decision: 'Pending',
    decisionAttestedAt: 0, decisionObservedAt: 0, decisionAttestation: null, decisionHash: null, executedAt: 0, bump: 254, ...overrides
});
// The section's view as the panel builds it (chainView), unminted unless a ref is given.
const view = (overrides = {}) => ({
    published: PUBLISHED, sponsor: SPONSOR, ref: null, wallet: SPONSOR, lenses: [LENS], electorate: 'owners', deadlinePassed: false,
    chain: null, actions: null, attestation: null, busy: null, ...overrides
});
const minted = (value, { wallet = SPONSOR, attestation = null, escrow = null, ...overrides } = {}) => view({
    ref: { cluster: 'devnet', account: ACCOUNT }, wallet, attestation,
    chain: { loading: false, value, error: null },
    actions: value ? bridge.chainActions(value, { wallet, attestation, escrow, nowSeconds: NOW }) : null,
    ...overrides
});
// The data-agreement-action of every button, with whether it is disabled.
const buttons = html => [...html.matchAll(/<button type="button" class="[^"]*" data-agreement-action="([a-z-]+)"( disabled)?>/g)]
    .map(match => `${match[1]}${match[2] ? ':disabled' : ''}`);

describe('On chain: who has a chain section', () => {
    it('is only a binding agreement', () => {
        expect(panel.isBinding(agreement())).toBe(true);
        expect(panel.isBinding(agreement({ rule: { electorate: 'owners', binding: false, approvalConfig: null, lens: [] } }))).toBe(false);
        expect(panel.isBinding(agreement({ rule: { electorate: 'community', binding: false, approvalConfig: null, lens: [] } }))).toBe(false);
        expect(panel.isBinding(agreement({ rule: { electorate: 'owners', binding: 'true' } }))).toBe(false);
        expect(panel.isBinding(agreement({ rule: null }))).toBe(false);
        expect(panel.isBinding(null)).toBe(false);
    });

    it('a proposed vote says in one line that it is counted off-chain, and a draft says nothing', () => {
        const line = panel.nonBindingChainHtml(PUBLISHED);
        expect(line).toContain('data-agreement-chain="non-binding"');
        expect(line).toContain('A vote is not minted; its decisions are counted off-chain.');
        expect(line).not.toContain('data-agreement-action');
        expect(panel.nonBindingChainHtml(null)).toBe('');
        expect(panel.chainHtml(view({ published: null }))).toBe('');
        expect(panel.chainHtml(null)).toBe('');
    });
});

describe('On chain: minting', () => {
    it('is ready only for the sponsor\'s wallet, a lens (or a crowdfunding target) and a deadline still ahead', () => {
        expect(panel.mintReadiness({ sponsor: SPONSOR, wallet: SPONSOR, lenses: [LENS] })).toEqual({ canMint: true, repropose: false, canRepropose: false, hints: [] });
        expect(panel.mintReadiness({ sponsor: SPONSOR, wallet: SPONSOR, lenses: [], electorate: 'investors' }).canMint).toBe(true);
        const hints = options => panel.mintReadiness({ sponsor: SPONSOR, wallet: SPONSOR, lenses: [LENS], ...options }, keys).hints;
        expect(hints({ wallet: null })).toEqual(['agreement.chain.hints.connectSponsor']);
        expect(hints({ wallet: OTHER_WALLET })).toEqual(['agreement.chain.hints.notSponsor']);
        expect(hints({ lenses: [] })).toEqual(['agreement.chain.hints.noRuleLens']);
        expect(hints({ lenses: [], electorate: 'community' })).toEqual(['agreement.chain.hints.noConfiguredLens']);
        expect(hints({ deadlinePassed: true })).toEqual(['agreement.chain.hints.deadlinePassed']);
        expect(hints({ wallet: OTHER_WALLET, lenses: [], deadlinePassed: true }))
            .toEqual(['agreement.chain.hints.notSponsor', 'agreement.chain.hints.noRuleLens', 'agreement.chain.hints.deadlinePassed']);
        expect(panel.mintReadiness({ sponsor: SPONSOR, wallet: OTHER_WALLET, lenses: [LENS] }).hints[0])
            .toBe(`Only the sponsor’s wallet (${panel.shortKey(SPONSOR)}) can mint it; the connected wallet is ${panel.shortKey(OTHER_WALLET)}.`);
    });

    it('an agreement proposed without a sponsor can only be proposed again, which needs a wallet', () => {
        expect(panel.mintReadiness({ sponsor: null, wallet: SPONSOR, lenses: [LENS] }, keys))
            .toEqual({ canMint: false, repropose: true, canRepropose: true, hints: ['agreement.chain.hints.noSponsor'] });
        expect(panel.mintReadiness({ sponsor: null, wallet: null, lenses: [LENS] }).canRepropose).toBe(false);
    });

    it('offers Mint while unminted, disabled until it is ready, or Propose again without a sponsor', () => {
        const ready = panel.chainHtml(view());
        expect(ready).toContain('data-agreement-chain="unminted"');
        expect(buttons(ready)).toEqual(['mint']);
        expect(buttons(panel.chainHtml(view({ wallet: OTHER_WALLET })))).toEqual(['mint:disabled']);
        expect(panel.chainHtml(view({ wallet: OTHER_WALLET }))).toContain('Only the sponsor’s wallet');
        const unsponsored = view({ published: { ...PUBLISHED, sponsor: null }, sponsor: null });
        expect(buttons(panel.chainHtml(unsponsored))).toEqual(['repropose']);
        expect(buttons(panel.chainHtml({ ...unsponsored, wallet: null }))).toEqual(['repropose:disabled']);
    });

    it('locks the actions while one runs and says what it is waiting for', () => {
        const busy = panel.chainHtml(view({ busy: { action: 'mint', phase: 'awaiting_signature' } }));
        expect(buttons(busy)).toEqual(['mint:disabled']);
        expect(busy).toContain('data-agreement-chain-busy="mint"');
        expect(busy).toContain('Waiting for the wallet’s signature…');
        expect(panel.chainHtml(view({ busy: { action: 'mint', phase: 'something-else' } }))).toContain('Preparing the transaction…');
    });
});

describe('On chain: a minted agreement', () => {
    it('links the account on its cluster\'s explorer while reading it, and says when it cannot', () => {
        const loading = panel.chainHtml(view({ ref: { cluster: 'devnet', account: ACCOUNT }, chain: { loading: true } }));
        expect(loading).toContain('data-agreement-chain="loading"');
        expect(loading).toContain(`href="https://explorer.solana.com/address/${ACCOUNT}?cluster=devnet"`);
        expect(loading).toContain(`title="${ACCOUNT}">${panel.shortKey(ACCOUNT)}</a>`);
        expect(buttons(loading)).toEqual([]);
        const failed = panel.chainHtml(view({ ref: { cluster: 'devnet', account: ACCOUNT }, chain: { loading: false, error: 'rpc down' } }));
        expect(failed).toContain('data-agreement-chain="error"');
        expect(failed).toContain('The chain account could not be read: rpc down');
        const missing = panel.chainHtml(minted(null));
        expect(missing).toContain('data-agreement-chain="missing"');
        expect(missing).toContain('The agreement is not recorded on Solana devnet.');
    });

    it('names Base, ETH and the EVM explorer for an agreement whose sponsor is an Ethereum wallet', () => {
        const Evm = require('../../frontend/js/chain/evm-agreement.js');
        const EVM_SPONSOR = '0x2F4cE2B5ed2a1C1aF7D0eb0B33e3Fc5EC5a1FbD0';
        const EVM_LENS = '0x52908400098527886E0F7030069857D2E4169EE7';
        const KEY = `0x${'ab'.repeat(32)}`;
        const ETH = 10n ** 18n;
        const value = Evm.decodeRecord({
            sponsor: EVM_SPONSOR, payout: EVM_SPONSOR, deadline: BigInt(NOW + 1000), createdAt: BigInt(NOW - 100), requiredWei: ETH, escrowWei: ETH / 2n,
            status: 0n, decision: 0n, openGround: false, lensThreshold: 1n, lensConfirmed: 0n, decisionAttestedAt: 0n, decisionObservedAt: 0n,
            decisionAttestation: `0x${'0'.repeat(64)}`, executedAt: 0n, fundingToken: `0x${'0'.repeat(40)}`, requiredFunding: 0n, contributed: 0n,
            fundingMet: false, fundingMetAt: 0n, planCidHash: `0x${'cd'.repeat(32)}`, cid: CID, lenses: [EVM_LENS]
        }, KEY);
        const ref = { chainId: '84532', contract: EVM_LENS, account: KEY, tx: null };
        const evmView = extra => view({ family: 'evm', published: { ...PUBLISHED, sponsor: EVM_SPONSOR }, sponsor: EVM_SPONSOR, wallet: EVM_SPONSOR, lenses: [EVM_LENS], ...extra });
        const html = panel.chainHtml(evmView({ ref, chain: { loading: false, value, error: null }, actions: Evm.chainActions(value, { wallet: EVM_SPONSOR, nowSeconds: NOW }) }));
        expect(html).toContain('Base Sepolia');
        expect(html).toContain(`href="https://sepolia.basescan.org/address/${EVM_LENS}"`);
        expect(html).toMatch(/0[.,]5\s*ETH of 1\s*ETH/);
        expect(html).not.toMatch(/Solana|SOL\b/);
        expect(panel.chainHtml(evmView({ ref: { ...ref, chainId: '31337' }, chain: { loading: true } }))).toContain(`<code class="agreement-chain-account" title="${KEY}">`);
        expect(panel.chainHtml(evmView({ ref: null }))).toContain('Minting commits this agreement to Base at its sponsor’s address');
        expect(panel.mintReadiness({ sponsor: EVM_SPONSOR, wallet: null, lenses: [EVM_LENS], family: 'evm' }).hints[0]).toMatch(/^Connect the sponsor’s Ethereum wallet/);
        // An EVM address in another letter case is the same wallet.
        expect(panel.mintReadiness({ sponsor: EVM_SPONSOR, wallet: EVM_SPONSOR.toLowerCase(), lenses: [EVM_LENS], family: 'evm' }).canMint).toBe(true);
    });

    it('shows the status, decision, escrow, lens and payout the account holds', () => {
        const html = panel.chainHtml(minted(account({ escrowLamports: SOL / 2n })));
        expect(html).toContain('data-agreement-chain="minted"');
        expect(html).toContain('data-agreement-chain-status="Active"');
        expect(html).toContain('cb-badge--minted');
        expect(html).toContain('data-agreement-chain-decision="Pending"');
        const sol = value => format.formatMoney(value, 'SOL', { maxFractionDigits: 9, minFractionDigits: 0 });
        expect(html).toContain(`${sol(0.5)} of ${sol(1)}`);
        expect(html).toContain(`<code dir="ltr" title="${LENS}">${panel.shortKey(LENS)}</code>`);
        expect(html).toContain('The lens member must confirm.');
        expect(html).toContain('<dt>Deadline</dt><dd>None</dd>');
        expect(panel.chainHtml(minted(account({ requiredLamports: 0n })))).toContain(`${sol(0)} (none required)`);
        const executed = panel.chainHtml(minted(account({ statusCode: 1, status: 'Executed', decisionCode: 1, decision: 'Satisfied', escrowLamports: SOL, executedAt: NOW })));
        expect(executed).toContain('data-agreement-chain-status="Executed"');
        expect(executed).toContain('cb-badge--executed');
        expect(executed).toContain(`<dt>Executed</dt><dd>${format.formatDateTime(NOW)}</dd>`);
        // A closed agreement has nothing left to do.
        expect(buttons(executed)).toEqual([]);
        expect(buttons(panel.chainHtml(minted(account({ statusCode: 2, status: 'Cancelled' }))))).toEqual([]);
    });

    it('gives the sponsor Fund and Cancel and anyone Execute while the decision is pending', () => {
        expect(buttons(panel.chainHtml(minted(account())))).toEqual(['execute:disabled', 'fund', 'cancel']);
        const stranger = panel.chainHtml(minted(account(), { wallet: OTHER_WALLET }));
        expect(buttons(stranger)).toEqual(['execute:disabled']);
        expect(stranger).toContain('Waiting for its lens to attest the decision.');
        const disconnected = panel.chainHtml(minted(account(), { wallet: null }));
        expect(buttons(disconnected)).toEqual(['execute:disabled']);
        expect(disconnected).toContain('Connect a Solana wallet to act on it.');
    });

    it('offers Record decision once the lens has attested, and Execute once it is recorded and funded', () => {
        const attested = panel.chainHtml(minted(account(), { attestation: LENS }));
        expect(buttons(attested)).toEqual(['attest', 'execute:disabled', 'fund', 'cancel']);
        expect(attested).toContain('A lens member has attested the decision: record it on chain.');
        expect(attested).toContain('0 of 1 lens confirmations recorded.');
        const satisfied = account({ decisionCode: 1, decision: 'Satisfied' });
        // Recorded but unfunded: Execute waits for the escrow; the sponsor can no longer cancel.
        const unfunded = panel.chainHtml(minted(satisfied));
        expect(buttons(unfunded)).toEqual(['execute:disabled', 'fund', 'cancel:disabled']);
        expect(unfunded).toContain(`Execution waits until the escrow holds ${format.formatMoney(1, 'SOL', { maxFractionDigits: 9, minFractionDigits: 0 })}.`);
        const funded = panel.chainHtml(minted({ ...satisfied, escrowLamports: SOL }, { wallet: OTHER_WALLET }));
        expect(buttons(funded)).toEqual(['execute']);
        expect(funded).toMatch(/class="btn btn-primary" data-agreement-action="execute"/);
    });

    it('offers Expire to anyone once the deadline has passed, and nothing that would fail', () => {
        const passed = account({ deadline: NOW - 60, decisionCode: 1, decision: 'Satisfied', escrowLamports: SOL });
        const html = panel.chainHtml(minted(passed, { wallet: OTHER_WALLET }));
        expect(buttons(html)).toEqual(['execute:disabled', 'expire']);
        expect(html).toContain('Its deadline has passed: anyone can expire it');
        expect(buttons(panel.chainHtml(minted(passed)))).toEqual(['execute:disabled', 'fund:disabled', 'cancel:disabled', 'expire']);
    });

    it('counts lens confirmations against the threshold, marks confirmed members and flags the sponsor', () => {
        const members = [LENS, OTHER_WALLET, SPONSOR];
        const value = account({ lens: LENS, lenses: members, lensThreshold: 2, lensConfirmed: [OTHER_WALLET] });
        const $ = load(panel.chainHtml(minted(value, { attestation: LENS })));
        expect($('[data-agreement-lens-rule]').text()).toBe('2 of 3 must confirm.');
        expect($('[data-agreement-lens-member]').map((_, el) => $(el).attr('data-agreement-lens-member')).get()).toEqual(members);
        expect($(`[data-agreement-lens-member="${OTHER_WALLET}"] [data-agreement-lens-confirmed]`)).toHaveLength(1);
        expect($(`[data-agreement-lens-member="${LENS}"] [data-agreement-lens-confirmed]`)).toHaveLength(0);
        expect($('[data-agreement-lens-developer]').text()).toBe('The sponsor is one of the verifiers.');
        expect($.html()).toContain('1 of 2 lens confirmations recorded.');
        // Once the threshold is met, no lens step is left to take.
        const met = panel.chainHtml(minted({ ...value, lensConfirmed: [OTHER_WALLET, LENS] }, { attestation: SPONSOR }));
        expect(buttons(met)).not.toContain('attest');
        expect(met).not.toContain('lens confirmations recorded');
    });

    it('offers Confirm funding while a contribution target is unconfirmed, enabled once contributions reach it', () => {
        const target = account({ lens: '11111111111111111111111111111111', lenses: [], lensThreshold: 0, requiredLamports: 0n,
            fundingMint: client.constants.USDC_DEVNET_MINT, requiredFunding: 5_000_000n });
        const short = panel.chainHtml(minted(target, { wallet: OTHER_WALLET, electorate: 'investors', escrow: { totalDonated: 4_000_000n, totalRefunded: 0n } }));
        expect(buttons(short)).toEqual(['confirm-funding:disabled', 'execute:disabled']);
        expect(short).toContain('Contributions have not reached the funding target yet.');
        expect(short).toContain('5 USDC, not yet confirmed');
        expect(short).toContain('No lens: the round settles on its funding target alone.');
        const reached = panel.chainHtml(minted(target, { wallet: OTHER_WALLET, electorate: 'investors', escrow: { totalDonated: 6_000_000n, totalRefunded: 1_000_000n } }));
        expect(buttons(reached)).toEqual(['confirm-funding', 'execute:disabled']);
        const confirmed = panel.chainHtml(minted({ ...target, fundingMet: true, decisionCode: 1, decision: 'Satisfied' }, { wallet: OTHER_WALLET, electorate: 'investors' }));
        expect(buttons(confirmed)).toEqual(['execute']);
        expect(confirmed).toContain('5 USDC, confirmed on chain');
    });

    it('offers Confirm as lens member to the lens member\'s own wallet, also in a shared read-only view', () => {
        const value = account({ lens: LENS, lenses: [LENS, OTHER_WALLET], lensThreshold: 2 });
        const own = panel.chainHtml(minted(value, { wallet: LENS, readOnly: true }));
        expect(buttons(own)).toContain('confirm-member');
        expect(own).toContain('Your wallet is one of this agreement’s lens members.');
        const confirmed = panel.chainHtml(minted({ ...value, lensConfirmed: [LENS] }, { wallet: LENS }));
        expect(buttons(confirmed)).not.toContain('confirm-member');
        expect(buttons(panel.chainHtml(minted(value, { wallet: SPONSOR })))).not.toContain('confirm-member');
    });

    it('words a chain status however it is spelled', () => {
        // The index spells it 'active', the account decoder 'Active'.
        expect(['active', 'Active', 'EXECUTED', 'cancelled', 'Expired'].map(status => panel.chainStatusText(status)))
            .toEqual(['Active', 'Active', 'Executed', 'Cancelled', 'Expired']);
        expect(panel.chainStatusText('active', keys)).toBe('agreement.chain.status.active');
        expect(panel.chainStatusText('Unknown(9)')).toBe('Unknown(9)');
        expect(panel.chainStatusText(null)).toBe('');
        expect(client.STATUS_NAMES.map(status => panel.chainStatusText(status))).toEqual(['Active', 'Executed', 'Cancelled', 'Expired']);
    });

    it('shortens a key to its ends and leaves a short one whole', () => {
        expect(panel.shortKey(SPONSOR)).toBe('9xQe…VFin');
        expect(panel.shortKey('short-key')).toBe('short-key');
        expect(panel.shortKey(null)).toBe('');
    });
});

describe('the actions row of a binding agreement', () => {
    it('offers Bet only when the markets offer one, never Edit once proposed', () => {
        expect(panel.actionsHtml({ published: true, canBet: true })).toMatch(/class="btn" data-agreement-action="bet"/);
        expect(panel.actionsHtml({ published: true })).not.toContain('data-agreement-action="bet"');
    });
});

describe('Minted agreements rows', () => {
    // A row of GET /agreements?minted=1: the index's agreement with its chain account.
    const minted = (extra = {}) => ({
        cid: CID, title: 'Block 7', createdAt: '2026-10-21T12:00:00.000Z',
        content: { title: 'Block 7', createdAt: '2026-10-21T10:00:00.000Z', planCid: CID }, designCids: [CID, 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'],
        onchain: { chain: 'solana', cluster: 'devnet', account: ACCOUNT, status: 'active' },
        ...extra
    });

    it('words a minted agreement: its title, its designs, its status on chain and its account', () => {
        expect(list.mintedRowLabel(minted())).toEqual({ title: `Block 7 · ${CID.slice(0, 12)}…${CID.slice(-6)}`, id: CID, meta: `2 designs · Active · ${panel.shortKey(ACCOUNT)}` });
        const untitled = minted({ title: null, content: { title: null, createdAt: '2026-10-21T10:00:00.000Z', planCid: CID }, designCids: [CID],
            onchain: { ...minted().onchain, status: 'executed' } });
        expect(list.mintedRowLabel(untitled)).toEqual({
            title: `Agreement of ${format.formatDate('2026-10-21T10:00:00.000Z')} · ${CID.slice(0, 12)}…${CID.slice(-6)}`, id: CID, meta: `1 design · Executed · ${panel.shortKey(ACCOUNT)}`
        });
        expect(list.mintedRowLabel(minted(), keys).meta).toBe(`agreement.list.designs#2 · agreement.chain.status.active · ${panel.shortKey(ACCOUNT)}`);
    });

    it('renders one button per minted agreement by its CID, or says none is minted yet', () => {
        const html = list.mintedRowsHtml([minted({ cid: 'bafk"<x>' }), minted()]);
        expect(html.match(/data-agreement-cid=/g)).toHaveLength(2);
        expect(html).toContain('<button type="button" class="btn btn-quiet agreement-item" data-agreement-cid="bafk&quot;&lt;x&gt;">');
        expect(html).toContain(`data-agreement-cid="${CID}"`);
        expect(html).toContain(`title="${CID}"`);
        expect(html).not.toContain('data-agreement-id=');
        expect(list.mintedRowsHtml([])).toContain('No agreement of this city is minted yet.');
    });
});

describe('compareTerms', () => {
    const fallback = (_key, text, params = {}) => Object.keys(params).reduce((out, name) => out.replace(`{{${name}}}`, params[name]), text);
    const rows = list => Object.fromEntries(panel.compareTerms(list, fallback).map(row => [row.key, row]));

    it('finds no difference between an agreement and itself', () => {
        const same = rows([agreement(), agreement()]);
        expect(Object.values(same).filter(row => row.differs)).toEqual([]);
        const area = m2 => format.formatArea(m2);
        expect(same.toPublic.values).toEqual([area(400), area(400)]);
        expect(same.toOwners.values).toEqual([area(600), area(600)]);
        expect(same.inputs.values[0]).toBe(`2 · ${area(1000)}`);
        expect(same.settlement.values[0]).toBe('Balance land differences in money');
    });

    it('marks the terms two agreements over the same land differ in, and leaves a community vote\'s money and land allocation —', () => {
        const owners = agreement();
        const contribution = agreement({ id: 'ag-2', deadline: '2027-03-01T00:00:00.000Z',
            rule: { electorate: 'owners', binding: false, approvalConfig: null, lens: [], settlement: { method: 'area', rateCentsPerM2: 10000, contributionBasisPoints: 1500 } } });
        const vote = agreement({ id: 'ag-3', money: { currency: 'EUR', lines: [] }, rule: { electorate: 'community', binding: false, approvalConfig: null, lens: [] } });
        const compared = rows([owners, contribution, vote]);
        const differing = Object.values(compared).filter(row => row.differs).map(row => row.key);
        expect(differing).toEqual(expect.arrayContaining(['rule', 'settlement', 'contribution', 'deadline', 'ownersWithout', 'paid', 'received', 'sponsor']));
        expect(differing).not.toContain('inputs');
        // A community vote allocates no land: its allocation reads —, never 0 m² (nor the fixture's own).
        expect([compared.toOwners.values[2], compared.toPublic.values[2], compared.toProposer.values[2]]).toEqual(['—', '—', '—']);
        expect(compared.toPublic.values[0]).toBe(compared.toPublic.values[1]);
        expect(compared.rule.values).toEqual(['Decided by the owners · Binding', 'Decided by the owners · Non-binding', 'Decided by a community vote · Non-binding']);
        expect(compared.contribution.values).toEqual(['0%', '15%', '—']);
        expect(compared.deadline.values[0]).toBe('None');
        expect(compared.settlement.values[2]).toBe('—');
        expect([compared.paid.values[2], compared.received.values[2], compared.sponsor.values[2]]).toEqual(['—', '—', '—']);
        expect(compared.paid.values[0]).not.toBe('—');
    });

    it('tells two plans under one title apart by their CIDs', () => {
        const other = PlanRecord.create('Courtyard plan', ['bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'], { at: '45.8,15.97,16', mode: '2d' });
        const compared = rows([agreement(), agreement({ id: 'ag-2', plan: { cid: Cid.cidOfObject(other), content: other } })]);
        expect(compared.plan.values).toEqual(['Courtyard plan', 'Courtyard plan']);
        expect(compared.plan.differs).toBe(true);
    });
});

// The agreement editor's lens: up to 8 members and how many must confirm (agreement-dialog.js).
describe('agreement editor lens', () => {
    const dialog = require('../../frontend/js/agreement-dialog.js');
    it('stores lensThreshold only when more than one member must confirm', () => {
        expect(dialog.lensRule({ lens: [LENS] })).toEqual({ lens: [LENS] });
        expect(dialog.lensRule({ lens: [LENS, SPONSOR], lensThreshold: 1 })).toEqual({ lens: [LENS, SPONSOR] });
        expect(dialog.lensRule({ lens: [LENS, SPONSOR], lensThreshold: 2 })).toEqual({ lens: [LENS, SPONSOR], lensThreshold: 2 });
        expect(dialog.lensRule({ lens: [LENS], lensThreshold: 2 })).toEqual({ lens: [LENS] });
        expect(dialog.lensRule({})).toEqual({ lens: [] });
        // A crowdfunding round keeps every member and the threshold.
        const raw = dialog.recordFromForm({ id: 'cf', lens: [LENS, SPONSOR, OTHER_WALLET], lensThreshold: 2, currency: 'EUR' }, { electorate: 'investors', funding: {} });
        expect(raw.rule).toMatchObject({ electorate: 'investors', lens: [LENS, SPONSOR, OTHER_WALLET], lensThreshold: 2 });
    });

    it('offers "Any 1 of N" first, then each larger count', () => {
        const $ = load(`<select>${dialog.lensThresholdOptionsHtml(3, 2)}</select>`);
        expect($('option').map((_, el) => $(el).text()).get()).toEqual(['Any 1 of 3', '2 of 3', '3 of 3']);
        expect($('option[selected]').attr('value')).toBe('2');
    });

    it('words the lens in one line', () => {
        const rule = options => load(dialog.lensSummaryHtml(options))('[data-agreement-lens-rule]').text();
        expect(rule({ members: [LENS, SPONSOR, OTHER_WALLET], threshold: 1 })).toBe('Any 1 of 3 must confirm.');
        expect(rule({ members: [LENS, SPONSOR, OTHER_WALLET], threshold: 2 })).toBe('2 of 3 must confirm.');
        expect(rule({ members: [LENS] })).toBe('The lens member must confirm.');
        expect(rule({ members: [] })).toBe('No lens member is named.');
        expect(rule({ members: [], crowdfunding: true })).toBe('No lens: the round settles on its funding target alone.');
    });
});

// The Money tab (moneyHtml): a vote's plan in money, parcel by parcel, at Plan stats' prices, with the
// neighbours' compensation at the assumed loss; estimates, never terms.
describe('agreement Money tab', () => {
    const { newBuildMoney } = require('../../frontend/js/city-money.js');
    const prices = { currency: 'GBP', constructionTaxIncluded: false, sale: 7000, construction: 3000, land: 1500, saleTax: 0, rent: 25, devCharge: 0 };
    const result = { at: [-0.39, 51.59], plots: [
        { parcelId: 'P1', landAreaM2: 0, replacedFloorAreaM2: 0, buildings: [{ gfaM2: 240, keptGfaM2: 160, extended: true }] },
        { parcelId: 'P2', landAreaM2: 0, replacedFloorAreaM2: 0, buildings: [{ gfaM2: 300, keptGfaM2: 160, extended: true }] }] };
    const vote = overrides => agreement({ money: { currency: 'GBP', lines: [] },
        rule: { electorate: 'community', binding: false, approvalConfig: null, lens: [], neighbourCompensation: { multipleBasisPoints: 15000 } }, ...overrides });
    const tr = (_key, fallback, params = {}) => String(fallback).replace(/\{\{(\w+)\}\}/g, (_m, k) => params[k]);
    const money = value => format.formatMoney(value, 'GBP', { maxFractionDigits: 0 });

    it('says it is measuring, or why the plan could not be measured', () => {
        expect(load(panel.moneyHtml({ agreement: vote(), money: { status: 'measuring' } }, tr))('[data-agreement-money-status="measuring"]').length).toBe(1);
        const failed = load(panel.moneyHtml({ agreement: vote(), money: { status: 'error', error: 'no ground' } }, tr));
        expect(failed('[data-agreement-money-status="error"]').text()).toBe('Not measured: no ground');
        expect(failed('[data-agreement-action="money-remeasure"]').text().trim()).toBe('Measure again');
    });

    it('lists each parcel by what building there would make, most first, with the whole plan and its prices', () => {
        const $ = load(panel.moneyHtml({ agreement: vote(), money: { status: 'ready', result }, prices, newBuildMoney }, tr));
        expect($('[data-agreement-money-note]').text()).toContain('not terms of the agreement');
        expect($('[data-agreement-action="money-assumptions"]').text().trim()).toBe('Change assumptions');
        const rows = $('[data-agreement-money-table] tbody tr').map((_i, row) => $(row).find('th, td').map((_j, cell) => $(cell).text()).get()).get();
        expect($('[data-agreement-money-table] tbody tr').length).toBe(2);
        expect($('[data-agreement-money-table] tbody tr').first().find('th').text()).toBe('P2');
        expect(rows).toContain(money(140 * 4000));
        const facts = Object.fromEntries($('.agreement-panel-facts > div').map((_i, div) => [[$(div).find('dt').text(), $(div).find('dd').text()]]).get());
        expect(facts['Profit']).toBe(money(220 * 4000));
        expect(facts['Sale price']).toBe(`${money(7000)} per m²`);
        // No neighbour is compensated: no compensation line.
        expect(facts['Neighbours’ compensation']).toBeUndefined();
    });

    it('reads the cost and profit of the whole plan as not known while one parcel cannot be priced, never the sum of the rest', () => {
        const partial = { at: result.at, plots: [...result.plots, { parcelId: 'P3', landAreaM2: 300, replacedFloorAreaM2: null, buildings: [{ gfaM2: 500 }] }] };
        const $ = load(panel.moneyHtml({ agreement: vote(), money: { status: 'ready', result: partial }, prices, newBuildMoney }, tr));
        const facts = Object.fromEntries($('.agreement-panel-facts > div').map((_i, div) => [[$(div).find('dt').text(), $(div).find('dd').text()]]).get());
        expect(facts['Sales value']).toBe(money(720 * 7000));
        expect(facts['All-in cost']).toBe('—');
        expect(facts['Profit']).toBe('—');
        expect($('[data-agreement-money-unknown]').text()).toContain('1 parcels cannot be priced');
    });

    it('says when a source of heights did not answer for buildings the plan clears, and offers to measure again', () => {
        // Five more buildings went unanswered that the plan extends or leaves standing: its money does not rest on them.
        const silent = { at: result.at, heights: { unanswered: 6, clearedUnanswered: 3, standIn: 4, clearedStandIn: 2, sources: ['Test LiDAR, 1 m', 'Another survey'], clearedSources: ['Test LiDAR, 1 m'] },
            plots: [...result.plots, { parcelId: 'P3', landAreaM2: 300, replacedFloorAreaM2: null, buildings: [{ gfaM2: 500 }] }] };
        const $ = load(panel.moneyHtml({ agreement: vote(), money: { status: 'ready', result: silent }, prices, newBuildMoney }, tr));
        expect($('[data-agreement-money-heights="unanswered"]').text()).toBe('Test LiDAR, 1 m did not answer for 3 existing buildings, so their height is not known here.');
        expect($('[data-agreement-money-heights="stand-in"]').text()).toBe('Test LiDAR, 1 m did not answer for 2 existing buildings; they are counted at what their own source states.');
        expect($('[data-agreement-action="money-remeasure"]').text().trim()).toBe('Measure again');
        // Every source answered, or went silent only for buildings the plan extends or leaves standing
        // (a Growth design carries its buildings' existing heights itself): nothing is said or offered.
        for (const heights of [{ unanswered: 0, clearedUnanswered: 0, standIn: 0, clearedStandIn: 0, sources: [], clearedSources: [] },
            { unanswered: 29, clearedUnanswered: 0, standIn: 16, clearedStandIn: 0, sources: ['Test LiDAR, 1 m'], clearedSources: [] }]) {
            const quiet = load(panel.moneyHtml({ agreement: vote(), money: { status: 'ready', result: { ...result, heights } }, prices, newBuildMoney }, tr));
            expect(quiet('[data-agreement-money-heights]').length).toBe(0);
            expect(quiet('[data-agreement-action="money-remeasure"]').length).toBe(0);
        }
    });

    it('takes the neighbours’ compensation, at the loss assumed for each plot, off the profit', () => {
        const affected = [{ parcelId: 'N1', effect: 'compensation', considerationCents: null, rights: [], readings: [] }];
        const html = panel.moneyHtml({ agreement: vote({ affected }), money: { status: 'ready', result }, prices, newBuildMoney, lossCentsOf: id => (id === 'N1' ? 1000000 : null) }, tr);
        const $ = load(html);
        const facts = Object.fromEntries($('.agreement-panel-facts > div').map((_i, div) => [[$(div).find('dt').text(), $(div).find('dd').text()]]).get());
        expect(facts['Neighbours’ compensation']).toBe(format.formatMoney(15000, 'GBP', { maxFractionDigits: 0, minFractionDigits: 0 }));
        expect(facts['Profit after compensation']).toBe(money(220 * 4000 - 15000));
    });
});
