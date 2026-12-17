// Unit tests for frontend/js/agreement-sync.js: /agreements/<cid> paths and links, the local record
// rebuilt from a published agreement/v1 object, and Propose on a fake window with the real
// DesignSync and AgreementRecord over a fake index: what is indexed (nothing is pinned), the
// record marked published with its sponsor, and the refusals that stop it before anything leaves the
// device. On chain (M3): the mint mirrored into the index and kept on the record even when the index
// refuses it, the index's minted list, an agreement proposed again with a sponsor, and an opened
// link that keeps this device's mint.
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readSource } from './helpers/read-source.js';

const require = createRequire(import.meta.url);
const AgreementSync = require('../../frontend/js/agreement-sync.js');
const AgreementRecord = require('../../frontend/js/agreement-record.js');
const DesignSync = require('../../frontend/js/proposals/design-sync.js');
const DesignRecord = require('../../frontend/js/design-record.js');
const Cid = require('../../frontend/js/cid.js');
const PublishTerms = require('../../frontend/js/proposals/publish-terms.js');
const PlanRecord = require('../../frontend/js/plan-record.js');
let NodeCid;
beforeAll(async () => { NodeCid = await import('../cid.js'); });

const API = 'https://api.example.test';
const SPONSOR = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';
// The agreement account a mint creates (any base58 key: the index, not this module, derives it).
const ACCOUNT = 'HrcX5vC2ws2sKiLwpTyYG6Dnc3dmHT6zvuUp2xDs2pEx';
const clone = value => JSON.parse(JSON.stringify(value));
const thrown = async fn => { try { await fn(); } catch (error) { return error; } return null; };
function rect(x0, y0, x1, y1) {
    const at = (x, y) => [15.96 + x * 1e-3, 45.8 + y * 1e-3];
    return { type: 'Polygon', coordinates: [[at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1), at(x0, y0)]] };
}

// The two applied designs an agreement bundles: a layout of k9 and a road across k9 and k10.
const layout = () => ({
    proposalId: 'layout-1', goal: 'parcel-layout', title: 'Lay out k9', city: 'zagreb', site: rect(0, 0, 3, 2),
    createdAt: '2026-10-21T09:00:00.000Z', applied: true,
    parcelLayout: { algorithm: 'equal', pool: rect(0, 0, 3, 2), plots: [{ geometry: rect(0, 0, 1, 2), source: 'equal' }, { geometry: rect(1, 0, 3, 2), source: 'equal' }] }
});
const road = () => ({
    proposalId: 'road-1', goal: 'road', title: 'New lane', city: 'zagreb', site: rect(0, 2, 5, 2.2),
    createdAt: '2026-10-21T09:30:00.000Z', applied: true, roadProposal: { definition: { widthM: 9 } }
});
const holder = (ownerKey, share = 1) => ({ ownerKey, displayName: ownerKey, share });
const LOCAL_OWNERS = { k9: [holder('agent-ana')], k10: [holder('agent-ben')] };
function output(pieceId, geometry, areaM2, fromParcelIds, producedBy, role) {
    return { hash: AgreementRecord.outputHash(geometry), pieceId, areaM2, fromParcelIds, producedBy, role, geometry };
}
// The local agreement the dialog saved over those designs.
function agreement(extra = {}) {
    const inputs = { parcels: [{ parcelId: 'k9', areaM2: 500 }, { parcelId: 'k10', areaM2: 500 }], openGroundM2: 0 };
    const outputs = [
        output('k9-p1', rect(0, 0, 1, 2), 300, ['k9'], 'layout-1', 'plot'),
        output('k9-p2', rect(1, 0, 3, 2), 600, ['k9'], 'layout-1', 'plot'),
        output('road-1#1', rect(0, 2, 5, 2.2), 100, ['k9', 'k10'], 'road-1', 'corridor')
    ];
    const designs = [
        { proposalId: 'layout-1', title: 'Lay out k9', goal: 'parcel-layout', cid: DesignRecord.cidOf(layout()) },
        { proposalId: 'road-1', title: 'New lane', goal: 'road', cid: DesignRecord.cidOf(road()) }
    ];
    const planContent = PlanRecord.create('Block seven', designs.map(design => design.cid), { at: '45.8,15.96,16', mode: '2d' });
    const raw = {
        schema: 'agreement/v1', id: 'ag-1', title: 'Block seven', city: 'zagreb',
        createdAt: '2026-10-21T10:00:00.000Z', updatedAt: '2026-10-21T10:00:00.000Z',
        plan: { cid: Cid.cidOfObject(planContent), content: planContent }, designs,
        inputs, outputs,
        allocations: [
            { output: outputs[0].hash, to: { kind: 'party', ownerKey: 'parcel-owner:k9' } },
            { output: outputs[1].hash, to: { kind: 'party', ownerKey: 'parcel-owner:k10' } },
            { output: outputs[2].hash, to: { kind: 'public' } }
        ],
        money: { currency: 'EUR', lines: [] },
        rule: { electorate: 'owners', binding: true, lens: ['7Np41oeYqPefeNQEHSv1UDhYrehxin3NStELsSKCT4K2'],
            approvalConfig: { schema: 'proposal-approval/v1', rights: AgreementRecord.rightsFromInputs(inputs, id => LOCAL_OWNERS[id] || []), policy: { type: 'unanimous' } } },
        deadline: null, published: null, ...extra
    };
    return AgreementRecord.settle(raw);
}

describe('paths', () => {
    const cid = Cid.cidOfObject({ schema: 'agreement/v1' });
    it('reads the CID an /agreements path names, and nothing else', () => {
        expect(AgreementSync.parseAgreementPath(`/agreements/${cid}`)).toBe(cid);
        expect(AgreementSync.parseAgreementPath(`/agreements/${cid}/`)).toBe(cid);
        for (const path of ['/agreements/', '/agreements/ag-1', `/agreements/${cid},${cid}`, `/designs/${cid}`, `/agreements/${cid}/decisions`, undefined]) {
            expect(AgreementSync.parseAgreementPath(path), String(path)).toBeNull();
        }
        expect(AgreementSync.agreementPath(cid)).toBe(`/agreements/${cid}`);
    });

    it('shortens a CID to something recognisable', () => {
        expect(AgreementSync.shortCid(cid)).toBe(`${cid.slice(0, 12)}…${cid.slice(-6)}`);
        expect(AgreementSync.shortCid('short-id')).toBe('short-id');
        expect(AgreementSync.shortCid(null)).toBe('');
    });
});

describe('recordFromPublished', () => {
    const layoutCid = DesignRecord.cidOf(layout());
    const roadCid = DesignRecord.cidOf(road());
    const content = AgreementRecord.published({
        ...agreement({ author: 'Ana', sponsor: SPONSOR }),
        inputs: { ...agreement().inputs, parcels: agreement().inputs.parcels.map(parcel => ({ ...parcel, parcelSourceId: 'zagreb-dgu' })) }
    });
    const row = { cid: Cid.cidOfObject(content), content, plan: agreement().plan, createdAt: '2026-10-21T12:00:00.000Z' };
    const localIds = new Map([[layoutCid, 'design-layout'], [roadCid, 'design-road']]);
    const localIdOf = cid => localIds.get(cid) || null;

    it('roundtrips consultation metadata through publication and import', () => {
        const original = agreement({ allocations: [], money: { currency: 'EUR', lines: [] },
            rule: { electorate: 'community', binding: false, approvalConfig: null, lens: [] },
            consultation: { organiser: 'https://ngo.example', participationUrl: 'https://ngo.example/join' } });
        const content = AgreementRecord.published(original);
        const cid = AgreementRecord.publishedCid(original);
        const imported = AgreementSync.recordFromPublished({ cid, content, plan: original.plan }, { id: 'ag-imported', apiBase: API, localIdOf });
        expect(imported.consultation).toEqual({ organiser: 'did:web:ngo.example', participationUrl: 'https://ngo.example/join' });
        expect(AgreementRecord.publishedCid(imported)).toBe(cid);
    });

    it('keeps a vote\'s compensated neighbours, multiple and valuation method through publication and import, under the same CID', () => {
        const method = AgreementRecord.NEIGHBOUR_PRESETS[0].method;
        const original = AgreementRecord.settle(agreement({ allocations: [], money: { currency: 'EUR', lines: [] },
            rule: { electorate: 'community', binding: false, approvalConfig: null, lens: [], neighbourCompensation: { multipleBasisPoints: 15000, method, preset: { id: 'gb-strong-suburbs', version: '2026-11-27' } } },
            affected: [{ parcelId: 'k11', effect: 'compensation', rights: ['outlook'], readings: [{ kind: 'boundary', before: 19.3, after: 48.4, guide: 30, grade: 'fail' }], considerationCents: null }],
            consultation: { organiser: null, participationUrl: null } }));
        const content = AgreementRecord.published(original);
        const cid = AgreementRecord.publishedCid(original);
        const imported = AgreementSync.recordFromPublished({ cid, content, plan: original.plan }, { id: 'ag-imported', apiBase: API, localIdOf });
        expect(imported.affected).toEqual(content.affected);
        expect(imported.affected[0].considerationCents).toBeNull();
        expect(imported.rule.neighbourCompensation.method).toBe(method);
        expect(AgreementRecord.publishedCid(imported)).toBe(cid);
    });

    it('names the designs by their local copies and keeps the pieces derived here when they are the published ones', () => {
        const derived = { outputs: clone(agreement().outputs) };
        const record = AgreementSync.recordFromPublished(row, { id: 'ag-imported', apiBase: API, localIdOf, designOf: id => ({ title: id === 'design-layout' ? 'Lay out k9' : 'New lane', goal: id === 'design-layout' ? 'parcel-layout' : 'road' }), derived });
        expect(record).toMatchObject({ schema: 'agreement/v1', id: 'ag-imported', title: 'Block seven', city: 'zagreb', createdAt: content.createdAt,
            allocations: content.allocations, money: content.money, rule: content.rule, deadline: null,
            published: { cid: row.cid, publishedAt: row.createdAt, apiBase: API } });
        expect(record.designs).toEqual([
            { proposalId: 'design-layout', title: 'Lay out k9', goal: 'parcel-layout', cid: layoutCid },
            { proposalId: 'design-road', title: 'New lane', goal: 'road', cid: roadCid }
        ]);
        expect(record.inputs).toEqual(row.content.inputs);
        expect(record.outputs).toEqual(derived.outputs.map(output => ({
            ...output, producedBy: output.producedBy === 'road-1' ? 'design-road' : 'design-layout'
        })));
        expect(AgreementRecord.normalize(record).outputs.every(piece => piece.geometry)).toBe(true);
        expect(AgreementRecord.publishedCid(record)).toBe(row.cid);
    });

    it('keeps published output terms and the CID when local measurements have different precision', () => {
        const published = clone(content);
        published.outputs[0].areaM2 = 300.849715663882;
        const cid = Cid.cidOfObject(published);
        const derived = { outputs: clone(agreement().outputs) };
        derived.outputs.find(output => output.hash === published.outputs[0].hash).areaM2 = 300.849716;
        const imported = AgreementSync.recordFromPublished({ ...row, cid, content: published }, { id: 'ag-imported', apiBase: API, localIdOf, derived });
        expect(imported.outputs[0].areaM2).toBe(300.849715663882);
        expect(imported.outputs.every(output => output.geometry)).toBe(true);
        expect(AgreementRecord.publishedCid(imported)).toBe(cid);
    });

    it('keeps the published parcel parties and allocations whatever this browser derives or records about owners', () => {
        const raw = agreement();
        raw.outputs = raw.inputs.parcels.map((parcel, index) => output(parcel.parcelId, rect(index * 3, 0, index * 3 + 3, 2),
            parcel.areaM2, [parcel.parcelId], null, 'parcel'));
        raw.allocations = raw.outputs.map(piece => ({ output: piece.hash, to: { kind: 'party', ownerKey: AgreementRecord.partyKey(piece.fromParcelIds[0]) } }));
        raw.money = AgreementRecord.settle(raw).money;
        const content = AgreementRecord.published(raw);
        expect(content.inputs.parcels.some(parcel => Object.hasOwn(parcel, 'holders'))).toBe(false);
        const cid = Cid.cidOfObject(content);
        for (const derived of [null, { outputs: raw.outputs }]) {
            const imported = AgreementSync.recordFromPublished({ cid, content, plan: raw.plan }, { id: 'ag-imported', apiBase: API, localIdOf, derived });
            const parties = AgreementRecord.ledger(imported).parties;
            expect(parties.map(party => [party.ownerKey, party.contributedM2, party.assignedM2, party.changeM2]))
                .toEqual([['parcel-owner:k10', 500, 500, 0], ['parcel-owner:k9', 500, 500, 0]]);
            expect(AgreementRecord.publishedCid(imported)).toBe(cid);
        }
    });

    it('keeps the published pieces by hash alone when the ground here makes other pieces', () => {
        const moved = clone(agreement().outputs).slice(0, 2);
        for (const derived of [null, { outputs: moved }]) {
            const record = AgreementSync.recordFromPublished(row, { id: 'ag-imported', apiBase: API, localIdOf, derived });
            expect(record.outputs).toEqual(content.outputs.map(piece => ({
                hash: piece.hash, pieceId: piece.hash, areaM2: piece.areaM2, fromParcelIds: piece.fromParcelIds,
                producedBy: piece.producedBy === roadCid ? 'design-road' : 'design-layout', role: piece.role, geometry: null
            })));
            expect(() => AgreementRecord.normalize(record)).not.toThrow();
        }
    });

    it('keeps the sponsor it was proposed with, and the index\'s chain account once minted', () => {
        const onchain = { chain: 'solana', cluster: 'devnet', programId: 'ESJ1w3rpzXtUXcZFgRfzHYRBzcrT7HeCychLNXvdBeYH', account: ACCOUNT,
            sponsor: SPONSOR, status: 'active', decision: 'pending', observedAt: '2026-10-22T08:00:00.000Z' };
        const minted = AgreementSync.recordFromPublished({ ...row, onchain }, { id: 'ag-imported', apiBase: API, localIdOf });
        expect(minted.published).toEqual({ cid: row.cid, publishedAt: row.createdAt, apiBase: API, sponsor: SPONSOR, content: row.content });
        expect(minted.onchain).toEqual(onchain);
        expect(AgreementRecord.normalize(minted).onchain).toEqual(onchain);
        // Not minted: no chain account, whatever else the row carries there.
        for (const value of [undefined, null, 'HrcX5vC2', [onchain]]) {
            expect(AgreementSync.recordFromPublished({ ...row, onchain: value }, { id: 'ag-imported', apiBase: API, localIdOf }).onchain, String(value)).toBeNull();
        }
        // Proposed without a wallet: no sponsor, so it can only be proposed again before a mint.
        const unsponsored = AgreementRecord.published(agreement());
        const bare = { cid: Cid.cidOfObject(unsponsored), content: unsponsored, plan: agreement().plan, createdAt: row.createdAt };
        expect(AgreementSync.recordFromPublished(bare, { id: 'ag-bare', apiBase: API, localIdOf }).published.sponsor).toBeNull();
    });

    it('refuses an agreement whose designs are not held here, and anything that is not a row', () => {
        const error = (() => { try { AgreementSync.recordFromPublished(row, { id: 'x', apiBase: API, localIdOf: () => null }); } catch (e) { return e; } return null; })();
        expect(error).toMatchObject({ code: 'design-missing' });
        expect(() => AgreementSync.recordFromPublished({ cid: 'nope', content }, { id: 'x', apiBase: API, localIdOf })).toThrow(TypeError);
        expect(() => AgreementSync.recordFromPublished(row, { id: 'x', apiBase: API })).toThrow(/localIdOf/);
    });

    it('requires the fetched plan snapshot CID to match the agreement content', () => {
        const otherContent = PlanRecord.create('Other plan', row.plan.content.designCids, row.plan.content.view);
        const mismatched = { ...row, plan: { cid: Cid.cidOfObject(otherContent), content: otherContent } };
        expect(() => AgreementSync.recordFromPublished(mismatched, { id: 'x', apiBase: API, localIdOf })).toThrow(/exact plan/);
    });
});

// ---- the browser half ----------------------------------------------------------------------------

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

// The index: /designs and /agreements file content under its CID, GET /agreements/:cid serves a row.
// POST /agreements/:cid/onchain answers onchain(body, cid) ({ status, body }); GET /agreements (the
// minted listing) answers minted(searchParams).
function fakeServer({ rows = new Map(), designs = new Map(), onchain = null, minted = null, pin = null } = {}) {
    const calls = [];
    async function fetch(url, init = {}) {
        const { pathname, searchParams } = new URL(url);
        const method = init.method || 'GET';
        const body = init.body ? JSON.parse(init.body) : undefined;
        calls.push({ method, pathname, body, search: Object.fromEntries(searchParams) });
        const pinPath = /^\/agreements\/([^/]+)\/pin$/.exec(pathname);
        if (method === 'POST' && pinPath && pin) {
            const answer = await pin(decodeURIComponent(pinPath[1]));
            return json(answer.status, answer.body);
        }
        const onchainPath = /^\/agreements\/([^/]+)\/onchain$/.exec(pathname);
        if (method === 'POST' && onchainPath && onchain) {
            const answer = await onchain(body, decodeURIComponent(onchainPath[1]));
            return json(answer.status, answer.body);
        }
        if (method === 'GET' && pathname === '/agreements' && minted) {
            const answer = minted(searchParams);
            return json(answer.status, answer.body);
        }
        if (method === 'POST' && pathname === '/designs/batch') {
            return json(200, { items: body.cids.flatMap(cid => designs.has(cid) ? [{ cid, design: designs.get(cid) }] : []) });
        }
        if (method === 'POST' && (pathname === '/designs' || pathname === '/agreements')) {
            return json(201, { cid: body.cid, content: body.content, createdAt: '2026-10-21T12:00:05.000Z' });
        }
        if (method === 'GET' && pathname.startsWith('/agreements/')) {
            const row = rows.get(decodeURIComponent(pathname.slice('/agreements/'.length)));
            return row ? json(200, row) : json(404, { code: 'agreement_not_found' });
        }
        return json(404, {});
    }
    return { fetch, calls };
}

function fakeWindow({ blocked = null, applied = true, records = [layout(), road()], saved = [agreement()], server = fakeServer(), wallet = SPONSOR, plans = null, source = 'server', chain = null } = {}) {
    const proposals = new Map(records.map(record => [record.proposalId, record]));
    const agreements = new Map(saved.map(row => [row.id, clone(row)]));
    const win = {
        fetch: server.fetch,
        ReadSource: readSource(source),
        ChainReader: chain,
        btoa: text => Buffer.from(text, 'binary').toString('base64'),
        resolveBackendBaseUrl: () => API,
        resolveFrontendBaseUrl: () => 'https://app.example.test',
        CityConfigManager: {
            getCityConfig: city => (city === 'zagreb' ? { parcels: { sourceId: 'zagreb-dgu' } } : null),
            resolveCityId: city => city, getCurrentCityId: () => 'zagreb', getCityCodeForCityId: id => (id === 'zagreb' ? 'zg' : null)
        },
        i18n: { getLanguage: () => 'hr' },
        ProposalPublishTerms: PublishTerms,
        DeviceModels: require('../../frontend/js/device-models.js'),
        AgreementRecord,
        DesignRecord,
        guestPolicyBlocks: action => (action === 'publish' ? blocked : null),
        stampCurrentAuthor: record => { record.author = record.author || 'Ana'; return record; },
        getCurrentUserAgent: () => ({ id: 'agent-ana', name: ' Ana ' }),
        solanaWalletManager: { getState: () => (wallet ? { status: 'connected', accounts: [wallet] } : { status: 'disconnected', accounts: [] }) },
        AgreementChains: require('../../frontend/js/chain/agreement-chains.js'),
        isApplied: record => applied && record.applied === true,
        isProposalCurrentlyApplied: record => record.applied === true,
        PlanRecord,
        MapShare: { capture: () => agreement().plan.content.view },
        NamedPlans: { fetchPlan: async cid => {
            const available = plans || new Map(saved.map(row => [row.plan?.cid, row.plan]).filter(([key]) => key));
            const plan = available.get(cid);
            if (!plan) throw Object.assign(new Error('plan-not-found'), { code: 'plan-not-found' });
            return clone(plan);
        } },
        proposalStorage: {
            getProposal: id => proposals.get(id) || null,
            getAllProposals: () => [...proposals.values()],
            _indexProposal: () => {},
            save: () => {}
        },
        AgreementStore: {
            get: id => (agreements.has(id) ? clone(agreements.get(id)) : null),
            list: () => [...agreements.values()].map(clone),
            save: record => { agreements.set(record.id, clone(record)); return clone(record); }
        }
    };
    // DesignSync's browser half also installs the link helpers (buildCityQueryParam, shareLangParam).
    win.DesignSync = Object.freeze({ ...DesignSync, ...DesignSync.browser(win).api });
    const sync = AgreementSync.browser(win);
    return { win, sync, server, proposals, agreements };
}

describe('agreementLink', () => {
    const cid = Cid.cidOfObject({ schema: 'agreement/v1' });
    it('opens the agreement in its city and the current language', () => {
        const { sync, win } = fakeWindow();
        expect(sync.agreementLink(cid, { city: 'zagreb' })).toBe(`https://app.example.test/agreements/${cid}?city=zg&lang=hr`);
        win.buildCityQueryParam = () => '';
        expect(sync.agreementLink(cid)).toBe(`https://app.example.test/agreements/${cid}?lang=hr`);
        win.shareLangParam = () => '';
        expect(sync.agreementLink(cid)).toBe(`https://app.example.test/agreements/${cid}`);
    });
});

describe('publishAgreement', () => {
    const funding = { targetUsdcAtomic: '1000001', contract: { name: 'terms.txt', mediaType: 'text/plain', data: Buffer.from('An annual report for each investor.').toString('base64') } };
    const round = () => ({ ...agreement(), sponsor: null, inputs: { parcels: [], openGroundM2: 0 }, outputs: [], allocations: [],
        valuation: null, money: { currency: 'EUR', lines: [] }, rule: { electorate: 'investors', binding: true, lens: [ACCOUNT], approvalConfig: null, settlement: null },
        deadline: '2030-10-22T12:00:00.000Z', funding });

    it('publishes the exact unapplied plan with its investor contract, then imports the same bytes under the same CID', async () => {
        const draft = round();
        const { sync, server, agreements, win } = fakeWindow({ saved: [draft], applied: false });
        const result = await sync.publishAgreement(draft.id);
        expect(server.calls.map(call => call.pathname)).toEqual(['/agreements']);
        const { content, plan, designs } = server.calls[0].body;
        expect(plan.cid).toBe(draft.plan.cid);
        expect(designs.map(row => row.cid)).toEqual(draft.designs.map(item => item.cid));
        expect(designs.every(row => row.parcelSourceId === win.CityConfigManager.getCityConfig(draft.city).parcels.sourceId)).toBe(true);
        expect(content).toMatchObject({ planCid: draft.plan.cid, sponsor: SPONSOR, funding });
        const imported = AgreementSync.recordFromPublished({ cid: result.cid, content, plan }, { id: 'ag-view', apiBase: API, localIdOf: value => value });
        expect(AgreementRecord.publishedCid(imported)).toBe(result.cid);
        expect(AgreementRecord.publishedCid(agreements.get(draft.id))).toBe(result.cid);
        expect(imported.funding).toEqual(funding);
        const altered = { ...imported, funding: { ...funding, contract: { ...funding.contract, data: Buffer.from('A different return.').toString('base64') } } };
        expect(AgreementRecord.publishedCid(altered)).not.toBe(result.cid);
        expect(AgreementRecord.publishedCid({ ...imported, funding: { ...funding, targetUsdcAtomic: '1000002' } })).not.toBe(result.cid);
    });

    it('publishes the exact archived members of a crowdfunding plan reopened on a fresh device', async () => {
        const draft = round();
        for (const member of draft.designs) member.proposalId = 'plan-member-' + member.cid;
        const { sync, win, server } = fakeWindow({ saved: [draft], records: [] });
        const designs = [layout(), road()].map(record => ({ cid: DesignRecord.cidOf(record), content: DesignRecord.published(record) }));
        win.PlanWorkspace = { resolve: async plan => {
            expect(plan.cid).toBe(draft.plan.cid);
            return { designs };
        } };
        await sync.publishAgreement(draft.id);
        expect(server.calls.map(call => call.pathname)).toEqual(['/agreements']);
        expect(server.calls[0].body.designs.map(({ cid, content }) => ({ cid, content }))).toEqual(designs);
    });

    it('refuses a missing developer wallet or a changed member before writing any part of the round', async () => {
        const draft = round();
        const disconnected = fakeWindow({ saved: [draft], wallet: null });
        await expect(disconnected.sync.publishAgreement(draft.id)).rejects.toMatchObject({ code: 'wallet-required' });
        expect(disconnected.server.calls).toEqual([]);
        const changed = fakeWindow({ saved: [draft], records: [{ ...layout(), title: 'Revised layout' }, road()] });
        await expect(changed.sync.publishAgreement(draft.id)).rejects.toMatchObject({ code: 'plan-changed' });
        expect(changed.server.calls).toEqual([]);
    });

    it('checks the attachment, precise positive target, committed developer and lens set, and excludes settlement terms', () => {
        const draft = round();
        expect(AgreementRecord.validate(draft).valid).toBe(true);
        expect(AgreementRecord.parseUsdc('18446744073709.551615')).toBe(18446744073709551615n);
        expect(AgreementRecord.parseUsdc('18446744073709.551616')).toBeNull();
        for (const change of [{ targetUsdcAtomic: '0' }, { targetUsdcAtomic: '00012' }, { targetUsdcAtomic: 1000001 }, { targetUsdcAtomic: '18446744073709551616' },
            { contract: { ...funding.contract, name: '../terms.txt' } }, { contract: { ...funding.contract, data: 'AA==' } },
            { contract: { ...funding.contract, data: '/w==' } }, { contract: { ...funding.contract, data: Buffer.alloc(262145, 65).toString('base64') } },
            { contract: { ...funding.contract, name: 'terms.pdf', mediaType: 'application/pdf' } }]) {
            expect(AgreementRecord.fundingError({ ...funding, ...change })).toBeTruthy();
        }
        expect(AgreementRecord.fundingError({ ...funding, contract: { name: 'Résumé.PDF', mediaType: 'application/pdf', data: Buffer.from('%PDF-1.7\n').toString('base64') } })).toBeNull();
        // Any lens of up to 8 members, the developer's own key included, or none: the program checks the target.
        for (const change of [{ rule: { ...draft.rule, lens: [] } }, { rule: { ...draft.rule, lens: [ACCOUNT, SPONSOR], lensThreshold: 2 } }]) {
            expect(AgreementRecord.validate({ ...draft, ...change }).valid, JSON.stringify(change.rule)).toBe(true);
        }
        // Apartment buyers are qualified by a lens member, so an apartment round names one.
        expect(AgreementRecord.crowdfundingError({ ...draft, rule: { ...draft.rule, lens: [] }, funding: { ...draft.funding, apartments: { projectId: 'p', units: [] } } }))
            .toMatch(/apartment round needs at least one lens member/);
        for (const change of [{ sponsor: 'nobody' }, { deadline: null }, { deadline: '2030-10-22T12:00:00.999Z' }, { rule: { ...draft.rule, lens: [ACCOUNT, ACCOUNT] } },
            { rule: { ...draft.rule, lens: [ACCOUNT, SPONSOR], lensThreshold: 3 } }, { rule: { ...draft.rule, binding: false } }, { inputs: agreement().inputs },
            { allocations: agreement().allocations }, { rule: agreement().rule }]) {
            expect(AgreementRecord.validate({ ...draft, ...change }).valid).toBe(false);
        }
        expect(() => AgreementRecord.published(draft)).toThrow(/developer/);
    });

    it('takes an EVM developer wallet with an EVM lens, never a mixed lens, and keeps apartment rounds on Solana', () => {
        const draft = round();
        const EVM_SPONSOR = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
        const EVM_LENS = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
        const evm = { ...draft, sponsor: EVM_SPONSOR, rule: { ...draft.rule, lens: [EVM_LENS] } };
        expect(AgreementRecord.crowdfundingError(evm, { requireSponsor: true })).toBeNull();
        expect(AgreementRecord.validate(evm).valid).toBe(true);
        expect(AgreementRecord.crowdfundingError({ ...evm, rule: { ...evm.rule, lens: [ACCOUNT] } })).toMatch(/same chain/);
        expect(AgreementRecord.crowdfundingError({ ...draft, sponsor: SPONSOR, rule: { ...draft.rule, lens: [EVM_LENS] } })).toMatch(/same chain/);
        expect(AgreementRecord.crowdfundingError({ ...evm, funding: { ...evm.funding, apartments: { projectId: 'p', units: [] } } }))
            .toMatch(/Apartment rounds run on Solana/);
    });

    it('publishes every design, the layout included, then indexes the agreement with its plan and marks it proposed', async () => {
        const { sync, server, proposals, agreements } = fakeWindow();
        const result = await sync.publishAgreement('ag-1');
        expect(server.calls.map(call => `${call.method} ${call.pathname}`)).toEqual([
            'POST /designs', // the layout, published on its own like any design
            'POST /designs', // the road
            'POST /agreements' // with the plan snapshot
        ]);
        // Authors are stamped before the CIDs are taken, so the agreement links the stamped designs.
        const layoutCid = DesignRecord.cidOf(proposals.get('layout-1'));
        const roadCid = DesignRecord.cidOf(proposals.get('road-1'));
        expect(proposals.get('layout-1').author).toBe('Ana');
        const body = server.calls[2].body;
        expect(body).not.toHaveProperty('designs');
        expect(body.cid).toBe(NodeCid.cidOfObject(body.content));
        expect(result.cid).toBe(body.cid);
        expect(body.content).toMatchObject({ schema: 'agreement/v1', author: 'Ana', sponsor: SPONSOR, city: 'zagreb', planCid: body.plan.cid });
        expect(body.content).not.toHaveProperty('designs');
        expect(body.plan.content.designCids).toEqual([layoutCid, roadCid].sort());
        expect(body.plan).toEqual(agreements.get('ag-1').plan);
        expect(body.content.inputs.parcels.map(parcel => parcel.parcelSourceId)).toEqual(['zagreb-dgu', 'zagreb-dgu']);
        expect(body.content.outputs.map(piece => piece.producedBy)).toEqual([layoutCid, layoutCid, roadCid]);

        const stored = agreements.get('ag-1');
        // The exact published object stays with the record, for pinning it with an own key before a mint.
        expect(stored.published).toEqual({ cid: result.cid, publishedAt: '2026-10-21T12:00:05.000Z', apiBase: API, sponsor: SPONSOR, content: body.content });
        expect(stored.designs.map(design => design.cid)).toEqual([layoutCid, roadCid]);
        expect(stored.plan.cid).toBe(body.content.planCid);
        expect(proposals.get('layout-1').published).toMatchObject({ cid: layoutCid, apiBase: API });
        expect(proposals.get('road-1').published.cid).toBe(roadCid);
        expect(result.link).toBe(`https://app.example.test/agreements/${result.cid}?city=zg&lang=hr`);

        // Proposed once: proposing again sends nothing and answers the same CID.
        expect(await sync.publishAgreement('ag-1')).toEqual({ cid: result.cid, row: null, link: result.link });
        expect(server.calls).toHaveLength(3);
    });

    it('asks about device-only models once for all its designs, not again as each design is published', async () => {
        const model = 'device-model:sha256-aa';
        const withModel = { ...layout(), parcelLayout: { ...layout().parcelLayout, modelUrl: model } };
        const { sync, server, win } = fakeWindow({ records: [withModel, road()] });
        win.DeviceModels = { ...win.DeviceModels, chooseForPublish: vi.fn(async () => new Map()) };
        await sync.publishAgreement('ag-1');
        expect(win.DeviceModels.chooseForPublish).toHaveBeenCalledOnce();
        expect(win.DeviceModels.chooseForPublish.mock.calls[0][0].map(record => record.proposalId)).toEqual(['layout-1', 'road-1']);
        expect(server.calls.map(call => `${call.method} ${call.pathname}`)).toEqual(['POST /designs', 'POST /designs', 'POST /agreements']);
    });

    it('proposes without a sponsor when no wallet is connected', async () => {
        const { sync, server, agreements } = fakeWindow({ wallet: null });
        await sync.publishAgreement('ag-1');
        expect(server.calls.at(-1).body.content.sponsor).toBeNull();
        expect(agreements.get('ag-1').published.sponsor).toBeNull();
    });

    it('proposes with the Ethereum wallet when it is the one connected, asks when both are, and refuses a lens of the other chain', async () => {
        const EVM_SPONSOR = '0x2F4cE2B5ed2a1C1aF7D0eb0B33e3Fc5EC5a1FbD0';
        const EVM_LENS = '0x52908400098527886E0F7030069857D2E4169EE7';
        const evmLens = agreement();
        evmLens.rule = { ...evmLens.rule, lens: [EVM_LENS] };
        const evmOnly = fakeWindow({ wallet: null, saved: [evmLens] });
        evmOnly.win.walletManager = { getState: () => ({ status: 'connected', accounts: [EVM_SPONSOR] }) };
        await evmOnly.sync.publishAgreement('ag-1');
        expect(evmOnly.agreements.get('ag-1').published.sponsor).toBe(EVM_SPONSOR);

        const mixed = fakeWindow({ wallet: null });
        mixed.win.walletManager = evmOnly.win.walletManager;
        expect(await thrown(() => mixed.sync.publishAgreement('ag-1'))).toMatchObject({ message: expect.stringMatching(/lens names Solana keys, but the sponsor is an Ethereum wallet/) });
        expect(mixed.server.calls).toEqual([]);

        const both = fakeWindow({ saved: [evmLens] });
        both.win.walletManager = evmOnly.win.walletManager;
        const asked = [];
        both.win.CbDialog = { choice: async (message, choices) => { asked.push(choices.map(choice => choice.value)); return 'evm'; } };
        await both.sync.publishAgreement('ag-1');
        expect(asked).toEqual([['solana', 'evm', 'cancel']]);
        expect(both.agreements.get('ag-1').published.sponsor).toBe(EVM_SPONSOR);
        both.win.CbDialog.choice = async () => null;
        const again = await thrown(() => both.sync.proposeAgain('ag-1'));
        expect(again).toMatchObject({ cancelled: true });
    });

    it('refuses an invalid agreement and a guest without a name before anything leaves the device', async () => {
        const unapplied = fakeWindow({ applied: false });
        expect(await thrown(() => unapplied.sync.publishAgreement('ag-1')))
            .toMatchObject({ code: 'invalid-agreement', message: 'Design Lay out k9 is not applied on the map.' });
        const empty = fakeWindow({ saved: [agreement({ designs: [] })] });
        expect(await thrown(() => empty.sync.publishAgreement('ag-1'))).toMatchObject({ code: 'invalid-agreement', message: 'Choose at least one design.' });
        const guest = fakeWindow({ blocked: 'Choose a name before proposing.' });
        expect(await thrown(() => guest.sync.publishAgreement('ag-1')))
            .toMatchObject({ code: 'name-needed', cancelled: true, message: 'Choose a name before proposing.' });
        expect(await thrown(() => guest.sync.publishAgreement('ag-gone'))).toMatchObject({ code: 'agreement-missing' });
        [unapplied, empty, guest].forEach(({ server, agreements }) => {
            expect(server.calls).toEqual([]);
            expect(agreements.get('ag-1').published).toBeNull();
        });
    });
});

describe('fetchAgreement and refusals', () => {
    it('reads an agreement only when its content is the CID it is filed under', async () => {
        const content = AgreementRecord.published(agreement());
        const cid = Cid.cidOfObject(content);
        const tamperedCid = Cid.cidOfObject({ another: 'agreement' });
        const plan = agreement().plan;
        const rows = new Map([[cid, { cid, content, plan, createdAt: '2026-10-21T12:00:00.000Z' }], [tamperedCid, { cid: tamperedCid, content, plan }]]);
        const { sync } = fakeWindow({ server: fakeServer({ rows }), plans: new Map([[plan.cid, plan]]) });
        expect((await sync.fetchAgreement(cid)).content).toEqual(content);
        expect((await sync.fetchAgreement(cid)).plan).toEqual(plan);
        expect(await thrown(() => sync.fetchAgreement(tamperedCid))).toMatchObject({ code: 'cid-mismatch' });
        expect(await thrown(() => sync.fetchAgreement(Cid.cidOfObject({ missing: true })))).toMatchObject({ code: 'agreement-not-found' });
        expect(await thrown(() => sync.fetchAgreement('ag-1'))).toMatchObject({ code: 'invalid-cid' });
    });

    it('reads only from the chosen source: never the chain for our server, never the index for the chain', async () => {
        const content = AgreementRecord.published(agreement());
        const cid = Cid.cidOfObject(content);
        const plan = agreement().plan;
        const absent = Cid.cidOfObject({ absent: true });
        const fromChain = { cid, content, plan, status: 'active', gateway: 'https://gw.example/ipfs/' };
        const chain = { fetchAgreement: vi.fn(async wanted => {
            if (wanted !== cid) throw Object.assign(new Error(`${wanted} could not be read from IPFS`), { code: 'ipfs-unavailable' });
            return clone(fromChain);
        }) };
        const indexed = () => fakeServer({ rows: new Map([[cid, { cid, content, plan, createdAt: '2026-10-21T12:00:00.000Z' }]]) });
        const plans = new Map([[plan.cid, plan]]);

        // Our server: the index's answer, and the index's own refusal when it does not hold the agreement.
        const server = fakeWindow({ server: indexed(), plans, chain });
        expect(await server.sync.fetchAgreement(cid)).toMatchObject({ readFrom: 'server', content });
        expect(await thrown(() => server.sync.fetchAgreement(absent))).toMatchObject({ code: 'agreement-not-found' });
        expect(chain.fetchAgreement).not.toHaveBeenCalled();

        // Chain: IPFS and the account, the index never asked, its error its own.
        const chained = fakeWindow({ server: indexed(), plans, chain, source: 'chain' });
        expect(await chained.sync.fetchAgreement(cid)).toMatchObject({ readFrom: 'chain', content, gateway: fromChain.gateway });
        expect(await thrown(() => chained.sync.fetchAgreement(absent))).toMatchObject({ code: 'ipfs-unavailable' });
        expect(chained.server.calls).toEqual([]);

        // Both: our server's answer when it has one, else the chain's with the server's reason kept;
        // when neither has it, one error naming both.
        chain.fetchAgreement.mockClear();
        const both = fakeWindow({ server: indexed(), plans, chain, source: 'both' });
        expect(await both.sync.fetchAgreement(cid)).toMatchObject({ readFrom: 'server', content });
        const onlyOnChain = fakeWindow({ server: fakeServer({ rows: new Map() }), plans, chain, source: 'both' });
        expect(await onlyOnChain.sync.fetchAgreement(cid)).toMatchObject({ readFrom: 'chain',
            readErrors: { server: 'This agreement is not on the server.' } });
        const nowhere = await thrown(() => onlyOnChain.sync.fetchAgreement(absent));
        expect(nowhere).toMatchObject({ code: 'read-failed' });
        expect(nowhere.message).toBe(`Our server: This agreement is not on the server. · Chain: ${absent} could not be read from IPFS`);
    });

    it('refuses a row without the exact plan snapshot', async () => {
        const plan = PlanRecord.create('Unavailable plan', agreement().plan.content.designCids, agreement().plan.content.view);
        const content = { ...AgreementRecord.published(agreement()), planCid: Cid.cidOfObject(plan) };
        const cid = Cid.cidOfObject(content);
        const rows = new Map([[cid, { cid, content }]]);
        const { sync } = fakeWindow({ server: fakeServer({ rows }), plans: new Map() });
        expect(await thrown(() => sync.fetchAgreement(cid))).toMatchObject({ code: 'plan-not-found' });
    });

    it('words the index\'s refusals of an agreement', () => {
        const { sync } = fakeWindow();
        expect(sync.refusalMessage(409, { code: 'design-not-indexed', missing: ['a', 'b'] })).toBe('The server does not hold 2 of the agreement’s designs, so it was not proposed.');
        expect(sync.refusalMessage(409, { code: 'inputs-differ-from-binding', missing: ['k9'], extra: ['k11'] })).toMatch(/\(k9, k11\)/);
        expect(sync.refusalMessage(422, { code: 'deadline-past' })).toMatch(/deadline has passed/);
        expect(sync.refusalMessage(409, { code: 'cid-mismatch' })).toMatch(/different identity for this agreement/);
        expect(sync.refusalMessage(500, null)).toBe('The server refused this agreement: HTTP 500');
    });
});

// ---- on chain (M3) -------------------------------------------------------------------------------

// The agreement as proposed with a sponsor, and the pointer the index answers for its account.
const PROPOSED_CID = AgreementRecord.publishedCid({ ...agreement(), sponsor: SPONSOR });
const proposed = (extra = {}) => agreement({ published: { cid: PROPOSED_CID, publishedAt: '2026-10-21T12:00:05.000Z', apiBase: API, sponsor: SPONSOR }, ...extra });
const indexed = ({ cluster, account }) => ({
    chain: 'solana', cluster, programId: 'ESJ1w3rpzXtUXcZFgRfzHYRBzcrT7HeCychLNXvdBeYH', account, sponsor: SPONSOR,
    lenses: [SPONSOR], lensThreshold: 1, lensConfirmed: [], fundingMint: null, requiredFunding: '0', fundingMet: false,
    status: 'active', decision: 'pending', deadline: null, requiredLamports: '0', escrowLamports: '0',
    executedAt: null, observedAt: '2026-10-22T08:00:00.000Z', observedSlot: 4321
});
const MINT = { chain: 'solana', cluster: 'devnet', account: ACCOUNT, signature: 'sig-1' };

describe('content before the mint', () => {
    const objects = [{ kind: 'agreement', cid: PROPOSED_CID }, { kind: 'plan', cid: 'bafkreiplan' }];
    const proposedContent = () => AgreementRecord.published({ ...agreement(), sponsor: SPONSOR });
    const onDevice = () => proposed({ published: { cid: PROPOSED_CID, publishedAt: '2026-10-21T12:00:05.000Z', apiBase: API, sponsor: SPONSOR, content: proposedContent() } });
    const members = () => [layout(), road()].map(record => ({ cid: DesignRecord.cidOf(record), content: DesignRecord.published(record) }));

    it('has our server pin the agreement, its plan and designs', async () => {
        const server = fakeServer({ pin: () => ({ status: 200, body: { objects, pinned: 2, alreadyPinned: 0 } }) });
        const { sync } = fakeWindow({ saved: [proposed()], server });
        expect(await sync.prepareMintContent('ag-1')).toEqual({ objects, courier: 'server' });
        expect(server.calls.map(call => [call.method, call.pathname])).toEqual([['POST', `/agreements/${PROPOSED_CID}/pin`]]);
    });

    it('offers the own key when our server refuses or cannot be reached, and not before an agreement is proposed', async () => {
        const refused = fakeWindow({ saved: [proposed()], server: fakeServer({ pin: () => ({ status: 502, body: { code: 'pin-failed', error: 'quota' } }) }) });
        expect(await thrown(() => refused.sync.prepareMintContent('ag-1'))).toMatchObject({ code: 'pin-failed', ownKey: true, message: 'Our server could not put the agreement’s content on IPFS: quota' });
        const down = fakeWindow({ saved: [proposed()] });
        down.win.fetch = async () => { throw new Error('Failed to fetch'); };
        expect(await thrown(() => down.sync.prepareMintContent('ag-1'))).toMatchObject({ code: 'server-unreachable', ownKey: true });
        const unproposed = fakeWindow({ saved: [agreement()] });
        expect(await thrown(() => unproposed.sync.prepareMintContent('ag-1'))).toMatchObject({ code: 'not-proposed' });
        expect((await thrown(() => unproposed.sync.prepareMintContent('ag-1'))).ownKey).toBeUndefined();
    });

    it('pins with the own key from this device: the agreement as proposed, its plan and designs, each checked against its CID', async () => {
        expect(Cid.cidOfObject(proposedContent())).toBe(PROPOSED_CID);
        const { sync, win, server } = fakeWindow({ saved: [onDevice()] });
        win.PlanWorkspace = { resolve: async plan => ({ designs: plan.cid === agreement().plan.cid ? members() : [] }) };
        const pinWithPinata = vi.fn(async ({ objects: pinned }) => ({ pinned }));
        win.IpfsOwnKey = { pinWithPinata };
        const result = await sync.pinWithOwnKey('ag-1', 'own-jwt');
        const [{ objects: sent, jwt }] = pinWithPinata.mock.calls[0];
        expect(jwt).toBe('own-jwt');
        expect(sent.map(({ kind, cid }) => [kind, cid])).toEqual([['agreement', PROPOSED_CID], ['plan', agreement().plan.cid], ...members().map(member => ['design', member.cid])]);
        expect(sent.every(object => Cid.cidOf(object.bytes) === object.cid)).toBe(true);
        expect(result.courier).toBe('own-key');
        expect(server.calls).toEqual([]);
    });

    it('refuses to pin with the own key what this device does not hold as proposed, and words Pinata\'s refusal', async () => {
        const bare = fakeWindow({ saved: [proposed()] });
        bare.win.IpfsOwnKey = { pinWithPinata: vi.fn() };
        expect(await thrown(() => bare.sync.pinWithOwnKey('ag-1', 'jwt'))).toMatchObject({ code: 'content-not-on-device' });
        const partial = fakeWindow({ saved: [onDevice()] });
        partial.win.PlanWorkspace = { resolve: async () => ({ designs: members().slice(0, 1) }) };
        partial.win.IpfsOwnKey = { pinWithPinata: vi.fn() };
        expect(await thrown(() => partial.sync.pinWithOwnKey('ag-1', 'jwt'))).toMatchObject({ code: 'content-not-on-device' });
        expect(partial.win.IpfsOwnKey.pinWithPinata).not.toHaveBeenCalled();
        const refused = fakeWindow({ saved: [onDevice()] });
        refused.win.PlanWorkspace = { resolve: async () => ({ designs: members() }) };
        refused.win.IpfsOwnKey = { pinWithPinata: async () => { throw Object.assign(new Error('Pinata refused the key (HTTP 401).'), { code: 'own-key-refused' }); } };
        expect(await thrown(() => refused.sync.pinWithOwnKey('ag-1', 'jwt'))).toMatchObject({ code: 'own-key-refused',
            message: 'Pinata did not pin the content, so the agreement was not minted: Pinata refused the key (HTTP 401).' });
    });
});

describe('recordOnchain', () => {
    it('indexes a sponsor mint from a shared view without storing or applying its plan on the device', async () => {
        const record = proposed();
        const server = fakeServer({ onchain: body => ({ status: 200, body: { cid: PROPOSED_CID, onchain: indexed(body) } }) });
        const { sync, agreements } = fakeWindow({ saved: [], server });
        const { onchain } = await sync.recordOnchain(record, MINT);
        expect(record.onchain).toEqual(onchain);
        expect(agreements.size).toBe(0);
        expect(server.calls[0].pathname).toBe(`/agreements/${PROPOSED_CID}/onchain`);
    });
    it('mirrors the mint into the index and keeps the index\'s record of the account', async () => {
        const server = fakeServer({ onchain: (body, cid) => ({ status: 200, body: { cid, onchain: indexed(body) } }) });
        const { sync, agreements } = fakeWindow({ saved: [proposed()], server });
        const result = await sync.recordOnchain('ag-1', MINT);
        expect(server.calls).toEqual([{ method: 'POST', pathname: `/agreements/${PROPOSED_CID}/onchain`, body: MINT, search: {} }]);
        expect(result.onchain).toEqual(indexed(MINT));
        expect(result.row.cid).toBe(PROPOSED_CID);
        const stored = agreements.get('ag-1');
        expect(stored.onchain).toEqual(indexed(MINT));
        // Nothing else of the record moves.
        expect({ ...stored, onchain: null }).toEqual(proposed({ onchain: null }));
    });

    it('sends no signature when there is none, and records the account alone when the index does not see the signature yet', async () => {
        const bodies = [];
        const server = fakeServer({
            onchain: body => {
                bodies.push(body);
                return body.signature ? { status: 409, body: { code: 'onchain-signature-not-found' } } : { status: 200, body: { cid: PROPOSED_CID, onchain: indexed(body) } };
            }
        });
        const { sync, agreements } = fakeWindow({ saved: [proposed()], server });
        await sync.recordOnchain('ag-1', MINT);
        const { signature, ...accountOnly } = MINT;
        expect(signature).toBe('sig-1');
        expect(bodies).toEqual([MINT, accountOnly]);
        expect(agreements.get('ag-1').onchain).toEqual(indexed(MINT));
        bodies.length = 0;
        await sync.recordOnchain('ag-1', accountOnly);
        expect(bodies).toEqual([accountOnly]);
    });

    it('keeps the mint on this device when the index refuses it or cannot be reached, and says why', async () => {
        const refusals = [
            [409, { code: 'onchain-account-mismatch' }, 'onchain-account-mismatch', /derives a different chain account/],
            [409, { code: 'onchain-cid-mismatch' }, 'onchain-cid-mismatch', /holds a different agreement/],
            [404, { code: 'onchain-account-missing' }, 'onchain-account-missing', /does not see the agreement’s account/],
            [400, { code: 'unsupported-cluster' }, 'unsupported-cluster', /Solana devnet only/],
            [422, { code: 'not-binding', error: 'only a binding agreement is minted' }, 'not-binding', /did not record the mint: only a binding agreement is minted/],
            [500, null, 'http-500', /did not record the mint: HTTP 500/]
        ];
        for (const [status, body, code, words] of refusals) {
            const { sync, agreements } = fakeWindow({ saved: [proposed()], server: fakeServer({ onchain: () => ({ status, body }) }) });
            const error = await thrown(() => sync.recordOnchain('ag-1', MINT));
            expect(error, code).toMatchObject({ code, kept: true, status });
            expect(error.message, code).toMatch(words);
            expect(agreements.get('ag-1').onchain, code).toEqual(MINT);
        }
        const offline = { calls: [], fetch: async () => { throw new TypeError('Failed to fetch'); } };
        const { sync, agreements } = fakeWindow({ saved: [proposed()], server: offline });
        expect(await thrown(() => sync.recordOnchain('ag-1', MINT))).toMatchObject({ code: 'network-failed', kept: true });
        expect(agreements.get('ag-1').onchain).toEqual(MINT);
    });

    it('mirrors an EVM mint as its chain id, contract and Agreement key (its account)', async () => {
        const evmMint = { chain: 'evm', chainId: '84532', contract: '0x52908400098527886E0F7030069857D2E4169EE7', account: `0x${'ab'.repeat(32)}`, signature: `0x${'12'.repeat(32)}` };
        const server = fakeServer({ onchain: (body, cid) => ({ status: 200, body: { cid, onchain: body } }) });
        const { sync, agreements } = fakeWindow({ saved: [proposed()], server });
        await sync.recordOnchain('ag-1', evmMint);
        expect(server.calls.map(call => call.body)).toEqual([evmMint]);
        expect(agreements.get('ag-1').onchain).toEqual(evmMint);
        const minted = fakeWindow({ saved: [proposed()], server: fakeServer({ onchain: () => ({ status: 200, body: {} }) }) });
        for (const bad of [{ ...evmMint, account: '' }, { chain: 'evm', chainId: '84532', contract: evmMint.contract }, { ...evmMint, chain: 'solana' }]) {
            expect(await thrown(() => minted.sync.recordOnchain('ag-1', bad)), JSON.stringify(bad)).toBeInstanceOf(TypeError);
        }
        expect(minted.server.calls).toEqual([]);
    });

    it('refuses an agreement not proposed or not here, and a pointer that names no Solana account, sending nothing', async () => {
        const draft = fakeWindow({ server: fakeServer({ onchain: () => ({ status: 200, body: {} }) }) });
        expect(await thrown(() => draft.sync.recordOnchain('ag-1', MINT))).toMatchObject({ code: 'not-proposed' });
        expect(await thrown(() => draft.sync.recordOnchain('ag-gone', MINT))).toMatchObject({ code: 'agreement-missing' });
        const minted = fakeWindow({ saved: [proposed()], server: fakeServer({ onchain: () => ({ status: 200, body: {} }) }) });
        for (const bad of [{ ...MINT, chain: 'evm' }, { ...MINT, cluster: ' ' }, { chain: 'solana', cluster: 'devnet' }, undefined]) {
            expect(await thrown(() => minted.sync.recordOnchain('ag-1', bad)), JSON.stringify(bad)).toBeInstanceOf(TypeError);
        }
        expect(draft.server.calls).toEqual([]);
        expect(minted.server.calls).toEqual([]);
        expect(draft.agreements.get('ag-1').onchain).toBeNull();
        expect(minted.agreements.get('ag-1').onchain).toBeNull();
    });
});

describe('adoptOnchain', () => {
    it('keeps a chain account on the record as given, and refuses anything else', async () => {
        const { sync, agreements } = fakeWindow({ saved: [proposed()] });
        const pointer = { chain: 'solana', cluster: 'devnet', account: ACCOUNT };
        expect(sync.adoptOnchain('ag-1', pointer).onchain).toEqual(pointer);
        expect(agreements.get('ag-1').onchain).toEqual(pointer);
        expect(() => sync.adoptOnchain('ag-1', ACCOUNT)).toThrow(TypeError);
        expect(() => sync.adoptOnchain('ag-1', null)).toThrow(TypeError);
        expect(await thrown(() => sync.adoptOnchain('ag-gone', pointer))).toMatchObject({ code: 'agreement-missing' });
        expect(agreements.get('ag-1').onchain).toEqual(pointer);
    });
});

describe('fetchMinted', () => {
    it('lists the city\'s minted agreements from the index, only rows with a CID and a chain account', async () => {
        const minted = { cid: PROPOSED_CID, title: 'Block seven', onchain: indexed(MINT) };
        const other = Cid.cidOfObject({ schema: 'agreement/v1', title: 'other' });
        const listing = [minted, { cid: other, onchain: null }, { cid: other }, { cid: 'ag-1', onchain: indexed(MINT) }, null];
        const server = fakeServer({ minted: () => ({ status: 200, body: { agreements: listing } }) });
        const { sync } = fakeWindow({ server });
        expect(await sync.fetchMinted({ city: 'zagreb' })).toEqual([minted]);
        expect(server.calls[0]).toMatchObject({ method: 'GET', pathname: '/agreements', search: { minted: '1', limit: '100', city: 'zagreb' } });
        await sync.fetchMinted({ limit: 5 });
        expect(server.calls[1].search).toEqual({ minted: '1', limit: '5' });
    });

    it('fails with the index\'s code when the listing is refused or not a listing', async () => {
        const refused = fakeWindow({ server: fakeServer({ minted: () => ({ status: 503, body: { code: 'index-unavailable', error: 'The index is down.' } }) }) });
        expect(await thrown(() => refused.sync.fetchMinted({ city: 'zagreb' }))).toMatchObject({ code: 'index-unavailable', message: 'The index is down.' });
        const malformed = fakeWindow({ server: fakeServer({ minted: () => ({ status: 200, body: { rows: [] } }) }) });
        expect(await thrown(() => malformed.sync.fetchMinted({ city: 'zagreb' }))).toMatchObject({ code: 'http-200' });
    });
});

describe('proposeAgain', () => {
    it('proposes a copy sponsored by the connected wallet as a new agreement, leaving the old one as it was', async () => {
        const { sync, win, server, agreements } = fakeWindow({ wallet: null });
        const first = await sync.publishAgreement('ag-1');
        expect(agreements.get('ag-1').published.sponsor).toBeNull();
        win.solanaWalletManager.getState = () => ({ status: 'connected', accounts: [SPONSOR] });
        const before = agreements.get('ag-1');
        const again = await sync.proposeAgain('ag-1');
        expect(again.id).not.toBe('ag-1');
        expect(again.id).toMatch(/^ag-/);
        expect(again.cid).not.toBe(first.cid);
        expect(agreements.get('ag-1')).toEqual(before);
        const copy = agreements.get(again.id);
        expect(copy.published).toEqual({ cid: again.cid, publishedAt: '2026-10-21T12:00:05.000Z', apiBase: API, sponsor: SPONSOR, content: expect.any(Object) });
        expect(Cid.cidOfObject(copy.published.content)).toBe(again.cid);
        expect(copy.onchain).toBeNull();
        expect(copy.designs).toEqual(before.designs);
        expect(copy.plan).toEqual(before.plan);
        expect(Date.parse(copy.createdAt)).toBeGreaterThan(Date.parse(before.createdAt));
        const indexedBody = server.calls.at(-1);
        expect(indexedBody).toMatchObject({ method: 'POST', pathname: '/agreements' });
        expect(indexedBody.body.cid).toBe(again.cid);
        expect(indexedBody.body.content.sponsor).toBe(SPONSOR);
        expect(again.link).toBe(`https://app.example.test/agreements/${again.cid}?city=zg&lang=hr`);
    });

    it('needs a connected wallet and the agreement on this device', async () => {
        const { sync, server, agreements } = fakeWindow({ wallet: null });
        expect(await thrown(() => sync.proposeAgain('ag-1'))).toMatchObject({ code: 'wallet-required' });
        const connected = fakeWindow();
        expect(await thrown(() => connected.sync.proposeAgain('ag-gone'))).toMatchObject({ code: 'agreement-missing' });
        expect(server.calls).toEqual([]);
        expect(connected.server.calls).toEqual([]);
        expect([...agreements.keys()]).toEqual(['ag-1']);
    });
});

describe('opening an /agreements link', () => {
    it('opens an agreement normally when a secondary-tab marker is present', async () => {
        const content = AgreementRecord.published(agreement());
        const cid = Cid.cidOfObject(content);
        const row = { cid, content, createdAt: '2026-10-21T12:00:05.000Z', city: content.city, status: 'active', onchain: null };
        const layoutContent = DesignRecord.published(layout());
        const roadContent = DesignRecord.published(road());
        const layoutCid = Cid.cidOfObject(layoutContent);
        const roadCid = Cid.cidOfObject(roadContent);
        const designRows = new Map([
            [layoutCid, { cid: layoutCid, content: layoutContent, createdAt: row.createdAt, city: layoutContent.city }],
            [roadCid, { cid: roadCid, content: roadContent, createdAt: row.createdAt, city: roadContent.city }]
        ]);
        const server = fakeServer({ rows: new Map([[cid, row]]), designs: designRows });
        const { win, sync, agreements } = fakeWindow({ server });
        win.__cbSecondaryTab = true;
        win.CityConfigManager.foreignGroundContextFor = () => null;
        const handleSharedDesignRoute = vi.fn(async cids => ({ blocked: false, failed: [],
            localIds: new Map(cids.map((designCid, index) => [designCid, ['layout-1', 'road-1'][index]])) }));
        const opened = vi.fn(async () => {});
        win.AgreementPanel = { open: opened };
        win.handleSharedDesignRoute = handleSharedDesignRoute;
        const save = vi.spyOn(win.AgreementStore, 'save');

        await sync.handleAgreementRoute(cid);

        expect(server.calls.map(call => `${call.method} ${call.pathname}`)).toEqual([`GET /agreements/${cid}`]);
        expect(handleSharedDesignRoute).toHaveBeenCalledOnce();
        expect(save).toHaveBeenCalledOnce();
        expect(agreements.size).toBe(2);
        expect(opened).toHaveBeenCalledOnce();
        expect(agreements.get(save.mock.results[0].value.id)).toMatchObject({ published: { cid }, title: content.title });
        expect(agreements.get(save.mock.results[0].value.id).plan).toEqual(agreement().plan);
        expect(agreements.get(save.mock.results[0].value.id).designs.map(design => design.cid).sort()).toEqual(agreement().plan.content.designCids);
    });

    // Entering 3D first left the panel to open in a 2D view that the switch then closed.
    it('opens its panel, then enters the 3D view its link asks for, so the switch carries the vote along', async () => {
        const content = AgreementRecord.published(agreement());
        const cid = Cid.cidOfObject(content);
        const row = { cid, content, createdAt: '2026-10-21T12:00:05.000Z', city: content.city, status: 'active', onchain: null };
        const { win, sync } = fakeWindow({ server: fakeServer({ rows: new Map([[cid, row]]) }) });
        win.CityConfigManager.foreignGroundContextFor = () => null;
        win.handleSharedDesignRoute = vi.fn(async cids => ({ blocked: false, failed: [],
            localIds: new Map(cids.map((designCid, index) => [designCid, ['layout-1', 'road-1'][index]])) }));
        win.AgreementPanel = { open: vi.fn(async () => {}) };
        win.enterRequested3DFromUrl = vi.fn(() => true);

        await sync.handleAgreementRoute(cid);

        expect(win.handleSharedDesignRoute).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ enter3D: false }));
        expect(win.enterRequested3DFromUrl).toHaveBeenCalledOnce();
        expect(win.AgreementPanel.open.mock.invocationCallOrder[0]).toBeLessThan(win.enterRequested3DFromUrl.mock.invocationCallOrder[0]);
    });

    it('reloads at its plan\'s saved view before applying anything when the view adds to the address', async () => {
        const content = AgreementRecord.published(agreement());
        const cid = Cid.cidOfObject(content);
        const row = { cid, content, createdAt: '2026-10-21T12:00:05.000Z', city: content.city, status: 'active', onchain: null };
        const { win, sync } = fakeWindow({ server: fakeServer({ rows: new Map([[cid, row]]) }) });
        win.NamedPlans = { ...win.NamedPlans, restoreArrival: vi.fn(() => true) };
        win.handleSharedDesignRoute = vi.fn();
        await sync.handleAgreementRoute(cid);
        expect(win.NamedPlans.restoreArrival).toHaveBeenCalledWith(agreement().plan.content.view, `/agreements/${cid}`);
        expect(win.handleSharedDesignRoute).not.toHaveBeenCalled();
    });

    it('keeps a mint this device made that the index has not recorded, and takes the index\'s once it has', async () => {
        const content = AgreementRecord.published({ ...agreement(), sponsor: SPONSOR });
        const cid = Cid.cidOfObject(content);
        const row = { cid, content, createdAt: '2026-10-21T12:00:05.000Z', city: 'zagreb', status: 'active', onchain: null };
        const rows = new Map([[cid, row]]);
        const local = { chain: 'solana', cluster: 'devnet', account: ACCOUNT, signature: 'sig-1' };
        const saved = [agreement({ published: { cid, publishedAt: row.createdAt, apiBase: API, sponsor: SPONSOR }, onchain: local })];
        // Designs held but not applied here, so the pieces are kept by hash (no land is derived).
        const { win, sync, agreements } = fakeWindow({ applied: false, saved, server: fakeServer({ rows }) });
        const opened = [];
        const messages = [];
        Object.assign(win, {
            CityConfigManager: { ...win.CityConfigManager, foreignGroundContextFor: () => null },
            handleSharedDesignRoute: async cids => ({ blocked: false, failed: [], localIds: new Map(cids.map((designCid, index) => [designCid, ['layout-1', 'road-1'][index]])) }),
            AgreementPanel: { open: async id => { opened.push(id); } },
            showEphemeralMessage: message => { messages.push(message); }
        });
        await sync.handleAgreementRoute(cid);
        expect(messages).toEqual([]);
        expect(opened).toEqual(['ag-1']);
        expect(agreements.get('ag-1').onchain).toEqual(local);
        expect(agreements.get('ag-1').published).toMatchObject({ cid, publishedAt: row.createdAt, apiBase: API, sponsor: SPONSOR });

        row.onchain = indexed(local);
        await sync.handleAgreementRoute(cid);
        expect(opened).toEqual(['ag-1', 'ag-1']);
        expect(agreements.get('ag-1').onchain).toEqual(indexed(local));
    });
});

describe('reads with a deadline', () => {
    it('gives up a read of the index at the parcel-load deadline, never a write, and reads a late answer as unreachable', async () => {
        const content = AgreementRecord.published(agreement());
        const cid = Cid.cidOfObject(content);
        const server = fakeServer({
            rows: new Map([[cid, { cid, content, createdAt: '2026-10-21T12:00:00.000Z' }]]),
            minted: () => ({ status: 200, body: { agreements: [] } }),
            onchain: (body, at) => ({ status: 200, body: { cid: at, onchain: indexed(body) } })
        });
        const { win, sync } = fakeWindow({ saved: [proposed()], server });
        const deadlines = [];
        const signals = [];
        const fetch = win.fetch;
        win.fetch = (url, init = {}) => { signals.push(init.signal || null); return fetch(url, init); };
        win.ParcelSourceHealth = { withDeadline: async (load, options) => { deadlines.push(options); return load('deadline-signal'); } };
        win.PARCEL_LOAD_TIMEOUT_MS = 1234;
        await sync.fetchAgreement(cid);
        await sync.fetchMinted({ city: 'zagreb' });
        await sync.recordOnchain('ag-1', MINT);
        expect(deadlines).toEqual([{ timeoutMs: 1234, code: 'agreement-load-timeout' }, { timeoutMs: 1234, code: 'agreement-load-timeout' }]);
        expect(signals).toEqual(['deadline-signal', 'deadline-signal', null]);
        // Without a configured deadline, 30 s.
        delete win.PARCEL_LOAD_TIMEOUT_MS;
        await sync.fetchMinted({ city: 'zagreb' });
        expect(deadlines.at(-1)).toEqual({ timeoutMs: 30000, code: 'agreement-load-timeout' });
        win.ParcelSourceHealth = { withDeadline: async () => { throw Object.assign(new Error('timed out'), { code: 'agreement-load-timeout' }); } };
        expect(await thrown(() => sync.fetchMinted({ city: 'zagreb' }))).toMatchObject({ code: 'network-failed' });
        expect(await thrown(() => sync.fetchAgreement(cid))).toMatchObject({ code: 'network-failed' });
    });
});
