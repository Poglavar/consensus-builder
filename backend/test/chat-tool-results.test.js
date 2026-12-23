import { describe, expect, it } from 'vitest';
import { createMcpDiscoveryTools } from '../agents/mcp-discovery.js';
import { agreementFromResult, compactForModel, planFromResult, summarizeStep } from '../chat/tool-results.js';

describe('chat tool results', () => {
    it('says in a plan listing whether anything is selected and how many separate things there are', () => {
        const design = (cid, extra) => ({ kind: 'design', ref: `design:${cid}`, designCid: cid, ...extra }), building = (cid, n, extra) => ({ kind: 'building', ref: `building:${cid}:${n}`, designCid: cid, ...extra });
        const listed = (items, options) => JSON.parse(compactForModel('ugt_inspect_plan', { structuredContent: { items } }, options));
        expect(listed([design('a'), building('a', 0), design('b'), building('b', 0)], { selected: false })).toMatchObject({ selectedOnMap: false, separateObjects: 2 });
        // A design and its only building are one thing, a coupled block is one, a park without buildings counts.
        expect(listed([design('a'), building('a', 0)], { selected: true })).toMatchObject({ selectedOnMap: true, separateObjects: 1 });
        expect(listed([design('a'), building('a', 0, { coupledMassing: true }), building('a', 1, { coupledMassing: true }), design('park')], { selected: false }).separateObjects).toBe(2);
        expect(listed([design('row'), building('row', 0), building('row', 1)], { selected: false }).separateObjects).toBe(2);
        expect(listed([design('a')])).not.toHaveProperty('selectedOnMap');
    });
    it('keeps useful compact placement data without geometry or preview links', () => {
        const result = { structuredContent: { cid: 'cid-1', draftRef: 'https://secret.example/design-draft', takes: Array.from({ length: 40 }, (_, i) => `parcel-${i}`), previewUrl: 'https://secret.example', untrusted: { title: 'Park', goal: 'park', design: { schema: 'design/v1', title: 'Park', goal: 'park', geometry: { buildings: [{ geometry: { coordinates: 'x'.repeat(50000) } }] } } }, plan: { cid: 'plan-1', draftRef: 'https://secret.example/plan-draft', untrusted: { plan: { schema: 'plan/v1', designCids: ['cid-1'] } } }, placement: { status: 'placed' }, consequences: { removed: [{ cid: 'old', untrusted: { title: 'Old' } }] } } };
        const text = compactForModel('ugt_draft_space', result);
        expect(text.length).toBeLessThanOrEqual(4096);
        expect(text).toContain('parcel-0'); expect(text).toContain('cid-1'); expect(text).toContain('Park'); expect(text).not.toContain('50000'); expect(text).not.toContain('previewUrl'); expect(text).not.toContain('draftRef');
        expect(planFromResult('ugt_draft_space', result)).toEqual({ draftRef: 'https://secret.example/plan-draft', cid: 'plan-1', placement: { status: 'placed', code: undefined, conflictCount: 0, conflicts: [] }, consequences: { removed: [{ cid: 'old', title: 'Old' }], junctions: [], cuts: undefined } });
    });
    it('compacts errors and reports an intelligible step', () => {
        expect(JSON.parse(compactForModel('ugt_edit_plan', { isError: true, structuredContent: { code: 'conflict', message: 'Tool request failed.', untrusted: { message: 'occupied' } } }))).toMatchObject({ ok: false, code: 'conflict', message: 'occupied' });
        expect(summarizeStep('ugt_edit_plan', {}, { structuredContent: { title: 'Plan' } })).toContain('Plan');
    });
    it('retains exact ambiguity choices and array navigation without invented partial geometry', () => {
        const matches = [{ parcelId: 'P#cadastre-1', point: [1, 2], partIndex: 1 }, { parcelId: 'P#cadastre-2', point: [3, 4], partIndex: 2 }];
        expect(JSON.parse(compactForModel('ugt_select_parcels', { isError: true, structuredContent: { code: 'parcel-ambiguous', constraints: { matches } } })).matches).toEqual(matches);
        const value = Array.from({ length: 40 }, () => ({ type: 'node', lat: 51, lon: 0 }));
        expect(JSON.parse(compactForModel('ugt_inspect_design', { values: [{ path: '/roadProposal/definition/osm/elements', untrustedValue: value }] })).values[0].value)
            .toMatchObject({ truncated: true, type: 'array', length: 40, itemKeys: ['type', 'lat', 'lon'] });
    });
    it('extracts plan revisions and ignores refused or unrelated calls', () => {
        expect(planFromResult('ugt_edit_plan', { structuredContent: { plan: { draftRef: 'http://localhost/d', cid: 'p2' }, changes: ['move'] } })).toMatchObject({ cid: 'p2', changes: ['move'] });
        expect(planFromResult('ugt_edit_design', { structuredContent: { cid: 'design-2', draftRef: 'http://localhost/design', plan: { cid: 'p2', draftRef: 'http://localhost/plan' }, placement: { status: 'placed' } } })).toMatchObject({ cid: 'p2', draftRef: 'http://localhost/plan' });
        const refused = { structuredContent: { cid: 'design-3', draftRef: 'http://localhost/design', plan: { cid: 'p2', status: 'unchanged' }, placement: { status: 'refused', conflicts: [{ cid: 'holding', untrusted: { title: 'Existing design' } }] } } };
        expect(JSON.parse(compactForModel('ugt_draft_building', refused))).toMatchObject({ ok: false, placement: { status: 'refused', conflicts: [{ cid: 'holding', title: 'Existing design' }] } });
        expect(planFromResult('ugt_draft_building', refused)).toBeNull();
        expect(planFromResult('ugt_edit_plan', { isError: true, structuredContent: { plan: { draftRef: '/d', cid: 'x' } } })).toBeNull();
        expect(planFromResult('ugt_find_place', { structuredContent: { plan: { draftRef: '/d', cid: 'x' } } })).toBeNull();
    });
    it('keeps agreement terms concise while retaining the private review state outside model context', () => {
        const result = { structuredContent: { cid: 'agreement-cid', draftRef: 'https://secret.example/agreement',
            previewUrl: 'https://app.example/designs?draft=secret', previewStatus: 'private-link',
            untrusted: { agreement: { schema: 'agreement/v1', title: 'Land exchange', planCid: 'plan-cid',
                inputs: { parcels: [{ parcelId: 'P1' }] }, outputs: [{ hash: 'piece1-sha256:abc' }],
                allocations: [{ output: 'piece1-sha256:abc', to: { kind: 'proposer' } }], money: { currency: 'GBP' },
                rule: { electorate: 'owners', binding: true, settlement: { method: 'area', rateCentsPerM2: 1200 } } } } } };
        const modelText = compactForModel('ugt_draft_agreement', result);
        expect(JSON.parse(modelText)).toMatchObject({ title: 'Land exchange', electorate: 'owners', binding: true,
            inputParcelCount: 1, outputCount: 1, allocationCount: 1, currency: 'GBP', settlement: { method: 'area' } });
        expect(modelText).not.toContain('agreement-cid'); expect(modelText).not.toContain('secret'); expect(modelText).not.toContain('plan-cid');
        expect(agreementFromResult('ugt_draft_agreement', result)).toMatchObject({ draftRef: 'https://secret.example/agreement',
            cid: 'agreement-cid', planCid: 'plan-cid', previewUrl: 'https://app.example/designs?draft=secret' });
        expect(agreementFromResult('ugt_edit_agreement', { isError: true, structuredContent: result.structuredContent })).toBeNull();
    });
    it('keeps community agreement scope distinct from owner allocation and cash terms', () => {
        const compact = JSON.parse(compactForModel('ugt_inspect_agreement', { rule: { electorate: 'community', binding: false },
            communityPosition: { allocations: 'not-defined', cashTransfers: 'not-defined' }, parties: null, persons: null,
            publicM2: null, proposerM2: null, settlement: null, cashSchedule: null, items: [] }));
        expect(compact).toMatchObject({ rule: { electorate: 'community', binding: false },
            communityPosition: { allocations: 'not-defined', cashTransfers: 'not-defined' }, parties: null,
            publicM2: null, proposerM2: null, settlement: null, cashSchedule: null });
    });
    it('keeps exact bounded JSON-pointer values and essential CIDs when change arrays are large', () => {
        const inspect = JSON.parse(compactForModel('ugt_inspect_design', { structuredContent: { cid: 'design-cid', values: [{ path: '/geometry/buildings/0/properties/floors', untrustedValue: 6 }, { path: '/geometry/buildings/0/geometry/coordinates', untrustedValue: [[1, 2], [3, 4]] }] } }));
        expect(inspect.values).toEqual([{ path: '/geometry/buildings/0/properties/floors', value: 6 }, { path: '/geometry/buildings/0/geometry/coordinates', value: [[1, 2], [3, 4]] }]);
        const large = JSON.parse(compactForModel('ugt_edit_plan', { structuredContent: { cid: 'plan-cid', changes: Array.from({ length: 40 }, (_, i) => ({ type: 'modify', ref: `design:${i}`, afterCid: `cid-${i}`, extra: 'x'.repeat(300) })) } }));
        expect(large.cid).toBeUndefined(); expect(large.truncated).toBe(true); expect(large.changes.length).toBeGreaterThan(0); expect(JSON.stringify(large).length).toBeLessThanOrEqual(4096);
    });
    it('keeps all compacted responses within 4096 UTF-8 bytes for multibyte payloads', () => {
        const huge = '🌇東京街区建设 '.repeat(3000);
        const cases = [
            ['ugt_draft_building', { ok: false, cid: 'design-cid', title: huge, placement: { status: 'refused', conflicts: Array.from({ length: 30 }, (_, i) => ({ cid: `c-${i}`, untrusted: { title: huge }, overlapM2: 12 })) } }],
            ['ugt_edit_plan', { ok: false, code: 'conflict', cid: 'private-plan-cid', changes: Array.from({ length: 40 }, (_, i) => ({ type: 'modify', ref: `design:${i}`, beforeCid: `before-${i}`, afterCid: `after-${i}`, label: huge })) }],
            ['ugt_find_place', { candidates: Array.from({ length: 50 }, (_, i) => ({ kind: 'parcel', title: huge, untrusted: { title: huge }, city: huge, parcelIds: [`parcel-${i}`] })) }],
            ['ugt_parcel_context', { parcelSourceId: huge, designs: Array.from({ length: 40 }, () => ({ cid: 'design-cid', untrusted: { title: huge }, goal: huge })) }],
            ['ugt_explain', { text: huge }]
        ];
        for (const [name, payload] of cases) {
            const text = compactForModel(name, { structuredContent: payload });
            expect(Buffer.byteLength(text, 'utf8'), name).toBeLessThanOrEqual(4096);
            if (name === 'ugt_edit_plan') expect(JSON.parse(text)).toMatchObject({ ok: false, code: 'conflict', truncated: true, changeCount: 40 });
            if (name === 'ugt_draft_building') expect(JSON.parse(text).placement).toMatchObject({ status: 'refused', conflictCount: 30 });
        }
    });
    it('gives the model every help topic it can ask for, whole', () => {
        const { help } = createMcpDiscoveryTools({ read: {}, contracts: new Map([['ugt_draft_road', { name: 'ugt_draft_road', description: 'Draft a road.',
            inputSchema: { type: 'object', properties: { widthM: { type: 'number' } } }, outputSchema: { type: 'object', properties: { cid: { type: 'string' } } } }]]) });
        const seen = topic => JSON.parse(compactForModel('ugt_help', { structuredContent: help({ topic }) }));
        expect(seen('workflow').steps.join(' ')).toContain('ugt_find_place');
        expect(seen('ugt_draft_road')).toEqual({ topic: 'ugt_draft_road', description: 'Draft a road.', inputSchema: { type: 'object', properties: { widthM: { type: 'number' } } }, resultFields: ['cid'] });
        const editing = seen('editing');
        expect(editing.sections.length).toBeGreaterThan(5);
        for (const { topic } of [...editing.sections, { topic: 'app' }, { topic: 'app/parcel-layout' }]) {
            const section = seen(topic);
            expect(section.truncated, topic).toBeUndefined();
            expect(section.text, topic).toBe(help({ topic }).instructions);
        }
    });
    it('reports an oversized inspect value by pointer without dropping its contents silently', () => {
        const oversized = { geometry: { content: 'secret?', coordinates: '界'.repeat(1200) }, nested: { untrusted: true } };
        const text = compactForModel('ugt_inspect_design', { structuredContent: { values: [{ path: '/geometry/content', untrustedValue: oversized }] } });
        expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(4096);
        expect(JSON.parse(text).values[0]).toMatchObject({ path: '/geometry/content', value: { truncated: true, type: 'object', fields: { geometry: { keys: ['content', 'coordinates'] }, nested: { keys: ['untrusted'] } } } });
        const exact = { geometry: { content: 'included' }, nested: { untrusted: true } };
        expect(JSON.parse(compactForModel('ugt_inspect_design', { structuredContent: { values: [{ path: '/x', untrustedValue: exact }] } })).values[0].value).toEqual(exact);
    });
    it('does not expose plan CIDs while retaining member design CIDs', () => {
        for (const name of ['ugt_inspect_plan','ugt_edit_plan','ugt_get_plan','ugt_draft_plan']) {
            const payload = { cid: 'private-plan-cid', plan: { cid: 'private-plan-cid', designCids: ['member-design-cid'] }, designs: [{ cid: 'member-design-cid' }], items: [{ cid: 'member-design-cid' }], changes: [{ type: 'modify', afterCid: 'member-design-cid' }] };
            const compact = JSON.parse(compactForModel(name, { structuredContent: payload }));
            expect(JSON.stringify(compact)).not.toContain('private-plan-cid');
            expect(JSON.stringify(compact)).toContain('member-design-cid');
        }
    });
    it('reads place and parcel titles from untrusted fields', () => {
        expect(JSON.parse(compactForModel('ugt_find_place', { structuredContent: { candidates: [{ untrusted: { title: 'Quiet park' } }] } })).candidates[0].title).toBe('Quiet park');
        expect(JSON.parse(compactForModel('ugt_parcel_context', { structuredContent: { designs: [{ cid: 'd1', untrusted: { title: 'Housing' } }] } })).designs[0].title).toBe('Housing');
        // parcelContext answers the index's page; the model sees its rows and how many designs the parcel holds.
        const page = JSON.parse(compactForModel('ugt_parcel_context', { structuredContent: { designs: { designs: [{ cid: 'd2', title: 'Ring road' }], total: 312, hasMore: true } } }));
        expect(page.designs).toEqual([{ cid: 'd2', title: 'Ring road' }]);
        expect(page.designTotal).toBe(312);
    });

    it('keeps the city rates of a parcel context, with what each is and where it is from', () => {
        const sale = { metric: 'sale', unit: 'm2-floor', amount: 539000, currency: 'KZT', basis: 'market', asOf: '2026-10-31',
            sourceId: 'kz-bns-housing-prices-2026-10', sourceName: 'Bureau of National Statistics: housing prices, October 2026', sourceUrl: 'https://stat.gov.kz/x', scope: 'Astana new builds' };
        const compact = JSON.parse(compactForModel('ugt_parcel_context', { structuredContent: { designs: [], economics: { currency: 'KZT', rates: { sale } } } }));
        expect(compact.economics).toEqual({ currency: 'KZT', rates: { sale: { amount: 539000, unit: 'm2-floor', basis: 'market', asOf: '2026-10-31',
            source: 'Bureau of National Statistics: housing prices, October 2026', scope: 'Astana new builds' } } });
    });

    it('preserves plan assessments, agreement details without base64 blobs, and parcel restrictions/markets', () => {
        const inspectedPlan = JSON.parse(compactForModel('ugt_inspect_plan', { structuredContent: {
            cid: 'private-plan-cid', title: 'District', total: 1, truncated: false, items: [{ ref: 'design:d1' }],
            schedule: { d1: { start: '2027-01', end: '2027-06' } },
            codes: [{ id: 'gb-strong-suburbs-street-code', version: '2021' }],
            openingAssessment: { month: '2027-06', ready: 1 },
            walkingAssessment: { score: 82 },
            cyclingAssessment: { score: 74 }
        } }));
        expect(inspectedPlan).toMatchObject({
            schedule: { d1: { start: '2027-01', end: '2027-06' } },
            codes: [{ id: 'gb-strong-suburbs-street-code', version: '2021' }],
            openingAssessment: { month: '2027-06', ready: 1 },
            walkingAssessment: { score: 82 },
            cyclingAssessment: { score: 74 }
        });
        expect(JSON.stringify(inspectedPlan)).not.toContain('private-plan-cid');

        const inspectedAgreement = JSON.parse(compactForModel('ugt_inspect_agreement', { structuredContent: {
            title: 'Tower round', items: [], rule: { electorate: 'investors', binding: true },
            affected: [{ parcelId: 'P2', kind: 'compensation' }],
            neighbourCompensation: { multipleBasisPoints: 15000, method: 'assessed' },
            consultation: { voting: { rule: { id: 'strong-suburbs', version: '2021' } } },
            funding: {
                targetUsdcAtomic: '5000000',
                contract: { name: 'terms.pdf', mediaType: 'application/pdf', data: 'HUGE_BASE64_BLOB' },
                apartments: { projectId: 'proj-1', units: [{ unitId: 'u1', label: 'Flat 1', unit: '1::1', priceUsdcAtomic: '1000000', depositUsdcAtomic: '100000', drawing: { name: 'u1.pdf', data: 'UNIT_PDF_BLOB' } }] }
            },
            investorReview: { contract: 'terms.pdf', decisionMethod: 'program-checks-funding-target' },
            apartmentStats: { total: 1, reserved: 0, available: 1 }
        } }));
        expect(inspectedAgreement).toMatchObject({
            affected: [{ parcelId: 'P2', kind: 'compensation' }],
            neighbourCompensation: { multipleBasisPoints: 15000, method: 'assessed' },
            consultation: { voting: { rule: { id: 'strong-suburbs', version: '2021' } } },
            funding: { targetUsdcAtomic: '5000000', contract: { name: 'terms.pdf', mediaType: 'application/pdf' }, apartments: { projectId: 'proj-1', unitCount: 1 } },
            investorReview: { contract: 'terms.pdf' },
            apartmentStats: { total: 1, reserved: 0, available: 1 }
        });
        expect(JSON.stringify(inspectedAgreement)).not.toContain('HUGE_BASE64_BLOB');
        expect(JSON.stringify(inspectedAgreement)).not.toContain('UNIT_PDF_BLOB');

        const ctx = JSON.parse(compactForModel('ugt_parcel_context', { structuredContent: {
            designs: [],
            restrictions: { partial: false, designations: [{ id: 'heritage', effect: 'restrict' }] },
            landEstimate: { amount: 250000, currency: 'EUR' },
            agreements: { count: 2, agreements: [{ cid: 'ag-1', untrusted: { title: 'Block A' }, status: 'active' }] },
            markets: { markets: [{ address: 'mkt-1', agreement: 'ag-1', resolved: false }] }
        } }));
        expect(ctx).toMatchObject({
            restrictions: { partial: false, designations: [{ id: 'heritage', effect: 'restrict' }] },
            landEstimate: { amount: 250000, currency: 'EUR' },
            agreements: [{ cid: 'ag-1', title: 'Block A', status: 'active' }],
            agreementCount: 2,
            markets: [{ address: 'mkt-1', agreement: 'ag-1', resolved: false }]
        });
    });
});
