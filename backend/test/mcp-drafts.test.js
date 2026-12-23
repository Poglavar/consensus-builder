// Intent artifacts are validated by the real index validators, and previews round-trip without writes.
import { createRequire } from 'node:module';
import { describe, it, expect } from 'vitest';
import * as turf from '@turf/turf';
import { validateDesignContent } from '../routes/designs.js';
import { cidOf, cidOfObject } from '../cid.js';
import { createUrbanGameTheoryTools } from '../agents/ugt-agent-tools.js';
import { createMcpDraftTools } from '../agents/mcp-drafts.js';
import { createTestPreviewLinks as createPreviewLinks } from './helpers/mcp-preview-store.js';
import { registerMcpCompanion } from '../agents/mcp-companion.mjs';
import { MAX_SOURCE_BINDING_PARCELS } from '../parcels/source-binding.js';
const require = createRequire(import.meta.url);
const builder = require('../../frontend/js/intent-design.js');
const links = require('../../frontend/js/draft-link.js');
const approval = require('../../frontend/js/approval-link.js');
const site = { type: 'Polygon', coordinates: [[[-0.1, 51.5], [-0.099, 51.5], [-0.099, 51.501], [-0.1, 51.501], [-0.1, 51.5]]] };
const common = { site, city: 'london', title: 'A drawing', authoredAt: '2026-10-23T00:00:00.000Z' };
describe('intent design artifacts', () => {
    it('enforces Row parcel eligibility and allows a site-first Row through the MCP draft operation', async () => {
        const first = { type:'Feature', id:'A', properties:{parcelId:'A'}, geometry:site };
        const tools = createUrbanGameTheoryTools({ mode:'hosted', env:{}, fetchImpl:async url => {
            const path = new URL(url).pathname;
            if (path === '/parcel-sources/test-source') return Response.json({ complete:true, features:[first] });
            if (path === '/designs/binding') return Response.json({ parcelSourceId:'test-source', binding:{coverage:'complete', parcels:[{parcelId:'A'}]} });
            throw new Error(`Unexpected route ${path}`);
        } });
        await expect(tools.draftBuilding({ city:'london', parcelSourceId:'test-source', parcelIds:['A'], typology:'row' }))
            .rejects.toMatchObject({ code:'row-needs-two-parcels' });
        const result = await tools.draftBuilding({ city:'london', parcelSourceId:'test-source', outline:site, typology:'row' });
        expect(result.design.goal).toBe('row');
        expect(result.design.site).toEqual(site);
        expect(result.design.geometry.buildings.length).toBeGreaterThan(0);
    });
    it.each([
        ['block', 'buildings', { parcelIds: ['A'], parcelSourceId: 'test-source' }],
        ['row', 'row', { outline: site }],
        ['detached', 'parcelBased', { parcelIds: ['A'], parcelSourceId: 'test-source' }]
    ])('drafts an applyable %s urban rule with the shared building generator', async (typology, goal, location) => {
        const parcel = { type: 'Feature', id: 'A', properties: { parcelId: 'A' }, geometry: site };
        const drafts = createMcpDraftTools({ appOrigin: 'https://app.example', read: {
            siteOfDesign: design => design.site,
            parcels: async () => ({ parcelSourceId: 'test-source', features: [parcel] }),
            request: async path => {
                if (path === '/designs/binding') return { parcelSourceId: 'test-source', binding: { coverage: 'complete', parcels: [{ parcelId: 'A' }] } };
                throw new Error(`Unexpected route ${path}`);
            }
        } });
        const result = await drafts.draftUrbanRule({ city: 'london', ...location,
            rule: { typology, kind: 'max', floors: 3, floorHeightM: 3,
                ...(typology === 'block' ? { setbackM: 3, depthM: 10 } : typology === 'row' ? { depthM: 10 } : { setbackM: 3 }) } });
        expect(result.design.goal).toBe(goal);
        expect(result.design.buildingProposal.parameters).toBeTruthy();
        expect(result.design.geometry.buildings.length).toBeGreaterThan(0);
        expect(result.design.geometry.buildings[0].properties.urbanRule).toBeTruthy();
        expect(validateDesignContent(result.design)).toMatchObject({ ok: true });
    });
    it('refuses incomplete, unsupported or ungrounded urban rules with direct recovery guidance', async () => {
        const drafts = createMcpDraftTools({ appOrigin: 'https://app.example', read: { request: async () => { throw new Error('must not read'); } } });
        const capture = fn => { try { fn(); } catch (error) { return error; } throw new Error('Expected the urban rule to be refused.'); };
        expect(capture(() => drafts.draftUrbanRule({ rule: { floors: 3 } }))).toMatchObject({ code: 'unsupported-urban-rule-typology' });
        expect(capture(() => drafts.draftUrbanRule({ rule: { typology: 'block', floors: 3, mystery: true } }))).toMatchObject({ code: 'unsupported-urban-rule-parameter' });
        expect(capture(() => drafts.draftUrbanRule({ rule: { typology: 'detached', floors: 3, depthM: 10 } }))).toMatchObject({ code: 'unsupported-urban-rule-parameter' });
        expect(capture(() => drafts.draftUrbanRule({ rule: { typology: 'row' } }))).toMatchObject({ code: 'incomplete-urban-rule' });
        expect(capture(() => drafts.draftUrbanRule({ city: 'london', parcelIds: ['A'], rule: { typology: 'block', floors: 3 } })))
            .toMatchObject({ code: 'parcel-source-required' });
        expect(capture(() => drafts.draftUrbanRule({ city: 'london', parcelIds: ['A'], rule: { typology: 'row', floors: 3 } })))
            .toMatchObject({ code: 'parcel-source-required' });
    });
    it('drafts a Block on an outline as one superparcel, as the site tool does, through both draft tools', async () => {
        const reads = [];
        const read = { siteOfDesign: design => design.site,
            parcels: async () => { throw new Error('an outline reads no parcels'); },
            request: async path => {
                reads.push(path);
                if (path === '/designs/binding') return { parcelSourceId: 'test-source', binding: { coverage: 'complete', parcels: [{ parcelId: 'A' }] } };
                throw new Error(`Unexpected route ${path}`);
            } };
        const drafts = createMcpDraftTools({ appOrigin: 'https://app.example', read });
        const rule = await drafts.draftUrbanRule({ city: 'london', outline: site, rule: { typology: 'block', floors: 4, setbackM: 3, depthM: 12 } });
        expect(reads).toEqual(['/designs/binding']);
        expect(rule.design.goal).toBe('buildings');
        expect(rule.design.site).toEqual(site);
        expect(rule.design.geometry.buildings).toHaveLength(1);
        expect(turf.booleanWithin(rule.design.geometry.buildings[0], turf.feature(site))).toBe(true);
        expect(rule.design.geometry.ruleMassing.geometry.coordinates).toHaveLength(2);
        expect(rule.takes).toEqual(['A']);
        expect(validateDesignContent(rule.design)).toMatchObject({ ok: true });
        const building = await drafts.draftBuilding({ city: 'london', outline: site, typology: 'block', floors: 4, setbackM: 3, depthM: 12 });
        expect(building.design.geometry).toEqual(rule.design.geometry);
    });
    it('takes as many draft parcelIds as the server binds for one design', () => {
        const tools = new Map();
        registerMcpCompanion({ registerTool: (name, options) => tools.set(name, options.inputSchema), registerResource() {}, registerPrompt() {} },
            { actions: {}, handler: fn => fn, readOnly: {} });
        const ids = count => Array.from({ length: count }, (_, index) => `id-${index}`);
        for (const [name, args] of [['ugt_draft_building', { typology: 'block' }], ['ugt_draft_urban_rule', { rule: { typology: 'block', floors: 3 } }], ['ugt_draft_space', { spaceKind: 'park' }]]) {
            const accepts = parcelIds => tools.get(name).safeParse({ city: 'london', parcelSourceId: 'test-source', parcelIds, ...args }).success;
            expect(accepts(ids(101)), name).toBe(true);
            expect(accepts(ids(MAX_SOURCE_BINDING_PARCELS)), name).toBe(true);
            expect(accepts(ids(MAX_SOURCE_BINDING_PARCELS + 1)), name).toBe(false);
        }
    });
    it('drafts a Detached rule on an outline as the site tool does, accepts ground over 1 km², and names the server\'s parcel cap', async () => {
        const reads = [];
        const read = { siteOfDesign: design => design.site,
            parcels: async () => { throw new Error('an outline reads no parcels'); },
            request: async path => {
                reads.push(path);
                if (path === '/streets/near') return { features: [] };
                if (path === '/designs/binding') return { parcelSourceId: 'test-source', binding: { coverage: 'complete', parcels: [] } };
                throw new Error(`Unexpected route ${path}`);
            } };
        const drafts = createMcpDraftTools({ appOrigin: 'https://app.example', read });
        const result = await drafts.draftUrbanRule({ city: 'london', outline: site, rule: { typology: 'detached', floors: 2, setbackM: 3 } });
        // The streets decide the edge the plots are cut along, as StreetFrontage does for the site tool.
        expect(reads).toEqual(['/streets/near', '/designs/binding']);
        expect(result.design.goal).toBe('parcelBased');
        expect(result.design.site).toEqual(site);
        expect(result.design.geometry.buildings.length).toBeGreaterThan(1);
        for (const building of result.design.geometry.buildings) expect(turf.booleanWithin(building, turf.feature(site))).toBe(true);
        expect(validateDesignContent(result.design)).toMatchObject({ ok: true });
        // About 1.4 × 1.1 km: no limit of its own, as a site drawn on the map has none.
        const large = { type: 'Polygon', coordinates: [[[-0.12, 51.5], [-0.1, 51.5], [-0.1, 51.51], [-0.12, 51.51], [-0.12, 51.5]]] };
        expect(turf.area(turf.feature(large))).toBeGreaterThan(1_000_000);
        expect((await drafts.draftSpace({ city: 'london', outline: large, spaceKind: 'park' })).design.site).toEqual(large);
        // The server's binding cap answers under its own code, with the limit and a way out.
        const refusing = createMcpDraftTools({ appOrigin: 'https://app.example', read: { ...read, request: async path => {
            if (path === '/streets/near') return { features: [] };
            throw Object.assign(new Error('Source returned HTTP 413'), { code: 'http-413', status: 413, upstream: { error: 'The site meets more than 5000 parcels.', code: 'too-many-parcels' } });
        } } });
        await expect(refusing.draftSpace({ city: 'london', outline: large, spaceKind: 'park' })).rejects.toMatchObject({ code: 'too-many-parcels', field: 'site',
            status: 413, constraints: { maximumParcels: 5000 }, next: { action: expect.stringMatching(/smaller site/) } });
        const sourceless = createMcpDraftTools({ appOrigin: 'https://app.example', read: { ...read, request: async path => {
            if (path === '/streets/near') return { features: [] };
            throw Object.assign(new Error('Source returned HTTP 400'), { code: 'http-400', status: 400, upstream: { error: 'Choose an explicit parcel source.', code: 'invalid-parcel-source' } });
        } } });
        await expect(sourceless.draftSpace({ city: 'zagreb', outline: site, spaceKind: 'park' })).rejects.toMatchObject({ code: 'invalid-parcel-source', field: 'parcelSourceId',
            next: { tool: 'ugt_list_sources', action: expect.stringContaining('ugt_list_sources') } });
    });
    it('computes a site from a centre and a size, and a freeform building fills it', async () => {
        const drafts = createUrbanGameTheoryTools({ mode: 'hosted', env: {}, fetchImpl: async url => Response.json(new URL(url).pathname === '/streets/near' ? { features: [] }
            : { parcelSourceId: 'test-source', binding: { coverage: 'complete', parcels: [] } }) });
        const center = [-0.1, 51.5], sides = geometry => { const ring = geometry.coordinates[0]; return [0, 1].map(i => Math.round(turf.distance(ring[i], ring[i + 1], { units: 'meters' }) * 10) / 10); };
        const park = (await drafts.draftSpace({ city: 'london', spaceKind: 'park', rectangle: { center, widthM: 40, lengthM: 60 } })).design;
        expect(sides(park.site)).toEqual([40, 60]);
        expect(turf.distance(turf.centroid(turf.feature(park.site)), center, { units: 'meters' })).toBeLessThan(0.05);
        expect(park).not.toHaveProperty('rectangle');
        const turned = (await drafts.draftSpace({ city: 'london', spaceKind: 'park', rectangle: { center, widthM: 40, lengthM: 60, rotationDegrees: 30 } })).design.site;
        expect(sides(turned)).toEqual([40, 60]);
        expect(Math.round(turf.bearing(turned.coordinates[0][1], turned.coordinates[0][2]))).toBe(30);
        const building = (await drafts.draftBuilding({ city: 'london', floors: 5, rectangle: { center, widthM: 20, lengthM: 30 } })).design;
        expect(Math.round(turf.area(building.geometry.buildings[0]))).toBe(Math.round(turf.area(turf.feature(building.site))));
        await expect(drafts.draftSpace({ city: 'london', spaceKind: 'park', outline: site, rectangle: { center, widthM: 40, lengthM: 60 } })).rejects.toMatchObject({ code: 'site-ambiguous' });
    });
    it('regenerates an exact layout member in place and refuses stale or unrelated replacement conflicts', async () => {
        const neighbor = { type: 'Polygon', coordinates: [[[-0.099, 51.5], [-0.098, 51.5], [-0.098, 51.501], [-0.099, 51.501], [-0.099, 51.5]]] };
        const expanded = { type: 'Polygon', coordinates: [[[-0.1, 51.5], [-0.098, 51.5], [-0.098, 51.501], [-0.1, 51.501], [-0.1, 51.5]]] };
        const calls = [];
        const previews = createPreviewLinks({ origin: 'https://mcp.example', appOrigin: 'https://app.example' });
        const tools = createUrbanGameTheoryTools({ mode: 'hosted', env: {}, resolveDraftReference: previews.resolve,
            fetchImpl: async (url, init) => {
                const path = new URL(url).pathname; calls.push(path);
                if (path === '/designs/binding') return Response.json({ parcelSourceId: 'test-source', binding: { coverage: 'complete', parcels: [] } });
                throw new Error(`Unexpected route ${path}`);
            } });
        const four = await tools.draftParcelLayout({ city: 'london', outline: site, algorithm: 'equal', count: 4, title: 'Equal plots' });
        expect(four.placement.status).toBe('placed');
        expect(four.design.parcelLayout.plots).toHaveLength(4);
        const beforePlan = structuredClone(four.plan);
        const requestsBeforeStale = calls.length;
        await expect(tools.draftParcelLayout({ city: 'london', outline: site, algorithm: 'equal', count: 5,
            plan: four.plan, replaceDesignCid: 'bafkreibbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }))
            .rejects.toMatchObject({ code: 'replace-design-not-found' });
        expect(calls).toHaveLength(requestsBeforeStale);
        expect(four.plan).toEqual(beforePlan);

        const five = await tools.draftParcelLayout({ city: 'london', outline: site, algorithm: 'equal', count: 5,
            plan: four.plan, replaceDesignCid: four.cid });
        expect(five.placement.status).toBe('placed');
        expect(five.design.parcelLayout.plots).toHaveLength(5);
        expect(five.plan.plan.designCids).toEqual([five.cid]);
        expect(four.plan.plan.designCids).toEqual([four.cid]);
        expect(four.design.parcelLayout.plots).toHaveLength(4);

        const withNeighbor = await tools.draftSpace({ city: 'london', outline: neighbor, spaceKind: 'park', plan: five.plan });
        expect(withNeighbor.placement.status).toBe('placed');
        const conflict = await tools.draftParcelLayout({ city: 'london', outline: expanded, algorithm: 'equal', count: 5,
            plan: withNeighbor.plan, replaceDesignCid: five.cid });
        expect(conflict.placement.status).toBe('refused');
        expect(conflict.plan).toMatchObject({ cid: withNeighbor.plan.cid, status: 'unchanged' });
        expect(conflict.designs).toBeUndefined();
    });
    it('places and relocates a tram station on its named track without displacing that plan member', async () => {
        const previews = createPreviewLinks({ origin: 'https://mcp.example', appOrigin: 'https://app.example' });
        const tools = createUrbanGameTheoryTools({ mode: 'hosted', env: {}, resolveDraftReference: previews.resolve,
            fetchImpl: async url => {
                if (new URL(url).pathname === '/designs/binding') return Response.json({ parcelSourceId: 'test-source', binding: { coverage: 'complete', parcels: [] } });
                throw new Error(`Unexpected route ${new URL(url).pathname}`);
            } });
        const track = await tools.draftTrack({ city: 'london', points: [[-0.1,51.5],[-0.099,51.5]], gauge: 1435, speed: 80, title: 'Tram line' });
        expect(track.placement.status).toBe('placed');
        const station = await tools.draftStation({ city: 'london', stationType: 'tram', point: [-0.0995,51.5],
            corridors: [track.cid], plan: track.plan, title: 'First stop' });
        expect(station.placement.status).toBe('placed');
        expect(station.plan.plan.designCids).toHaveLength(2);
        expect(station.plan.plan.designCids).toEqual(expect.arrayContaining([track.cid, station.cid]));
        expect(station.design.structureProposal.attachment.sourceId).toBe(track.cid);

        const relocated = await tools.draftStation({ city: 'london', stationType: 'tram', point: [-0.0994,51.5],
            corridors: [track.cid], plan: station.plan, replaceDesignCid: station.cid, title: 'Moved stop' });
        expect(relocated.placement.status).toBe('placed');
        expect(relocated.plan.plan.designCids).toHaveLength(2);
        expect(relocated.plan.plan.designCids).toEqual(expect.arrayContaining([track.cid, relocated.cid]));
        expect(relocated.design.structureProposal.attachment.sourceId).toBe(track.cid);
    });
    it('modifies, compares and assembles private drafts by reference without copying geometry or publishing', async () => {
        const store = createPreviewLinks({ origin: 'https://mcp.example', appOrigin: 'https://urbangametheory.xyz' });
        const paths = [];
        const tools = createUrbanGameTheoryTools({ mode: 'hosted', env: {}, resolveDraftReference: store.resolve, fetchImpl: async (url, init) => {
            const path = new URL(url).pathname; paths.push(path);
            if (path === '/designs/binding') return Response.json({ parcelSourceId: 'private-test', binding: { coverage: 'complete', parcels: [{ parcelId: 'A' }] } });
            if (path === '/parcel-sources/private-test') return Response.json({ complete: true, features: [{ type: 'Feature', id: 'A', properties: { parcelId: 'A' }, geometry: site }] });
            if (path === '/buildings/under') return Response.json({ supported: true, regions: Object.fromEntries(JSON.parse(init.body).regions.map(region => [region.key, []])) });
            throw new Error(`Unexpected index/publication route ${path}`);
        } });
        const first = store.decorate(await tools.draftSpace({ city: 'london', outline: site, spaceKind: 'park' }));
        const fork = store.decorate(await tools.modifyDesign({ design: { draftRef: first.draftRef, cid: first.cid }, changes: [{ type: 'set_kind', value: 'square' }] }));
        expect(fork.design.origin.cid).toBe(first.cid);
        expect(fork.parcelSourceId).toBe('private-test');
        await expect(tools.modifyDesign({ design: { draftRef: first.draftRef, cid: fork.cid }, changes: [{ type: 'retitle', value: 'Wrong identity' }] })).rejects.toMatchObject({ code: 'cid-mismatch' });
        await expect(tools.modifyDesign({ design: { design: first.design, cid: fork.cid }, changes: [{ type: 'retitle', value: 'Wrong copied identity' }] })).rejects.toMatchObject({ code: 'cid-mismatch' });
        const plan = store.decorate(await tools.draftPlan({ designs: [first.draftRef], title: 'Park agreement plan' }));
        const ground = await tools.inspectGround({ designs: [first.draftRef] });
        const allocations = ground.outputs.map(output => ({ output: output.hash, to: { kind: 'public' } }));
        const agreement = store.decorate(await tools.draftAgreement({ currency: 'EUR', plan: plan.draftRef, allocations }));
        expect(agreement.agreement.planCid).toBe(plan.cid);
        expect(agreement.plan.content.designCids).toContain(first.cid);
        const compared = await tools.compare({ buildingSources:['osm'], targets: [fork.draftRef, agreement.draftRef] });
        expect(compared.alternatives.every(alternative => alternative.measurementErrors.length === 0)).toBe(true);
        expect(paths.some(path => /^\/designs\//.test(path) && path !== '/designs/binding')).toBe(false);
        await expect(store.resolve(first.draftRef.replace('mcp.example', 'other.example'))).rejects.toThrow(/this server/);
        store.clear(); await expect(tools.modifyDesign({ design: first.draftRef, changes: [{ type: 'retitle', value: 'Expired' }] })).rejects.toMatchObject({ code: 'draft-reference-expired' });
    });
    for (const intent of [
        { kind: 'road', points: [[-0.1, 51.5], [-0.099, 51.5]], preset: '1+1 with cycle lanes' },
        { kind: 'space', spaceKind: 'park' }, { kind: 'building', floors: 5, coverage: 0.4 },
        { kind: 'parcel-layout', algorithm: 'equal', count: 4 }, { kind: 'parcel-layout', algorithm: 'schelling' },
        { kind: 'urban-rule', rule: { floors: 6 } }
    ]) it(`${intent.kind} ${intent.algorithm || ''} yields an index-valid canonical design and object-reference preview`, async () => {
        const design = builder.build({ ...common, ...intent }, { turf });
        expect(validateDesignContent(design)).toMatchObject({ ok: true });
        const store = createPreviewLinks({ origin: 'https://mcp.example', appOrigin: 'https://app.example' });
        const { previewUrl, draftRef } = store.create({ design });
        expect(new URL(previewUrl).pathname).toBe('/designs');
        expect(new URL(previewUrl).hash).toBe('');
        expect(new URL(previewUrl).searchParams.get('draft')).toBe(draftRef);
        const decoded = await links.load(previewUrl, { fetchImpl: async url => Response.json(store.get(new URL(url).pathname.split('/').at(-1))), cidOf: cidOfObject });
        expect(decoded.design).toEqual(design);
        expect(cidOfObject(decoded.design)).toBe(cidOfObject(design));
    });
    it('uses the editor ramp rule for road and track intents and retains levels on widening', () => {
        const input = { ...common, kind: 'road', points: [[-0.1, 51.5], [-0.094, 51.5]], preset: '1+1', levels: [0, 1] };
        const road = builder.build(input, { turf });
        const wider = builder.modify(road, [{ type: 'widen', metres: 4, side: 'north' }], { turf });
        expect(wider.roadProposal.definition.engineering.alignments[0].relativeProfile.offsetsM).toEqual([0, 6]);
        const rail = builder.build({ ...input, kind: 'track', preset: undefined, levels: [-1, -1] }, { turf });
        expect(rail.roadProposal.definition.surfaceLandClaim).toBe('empty');
        expect(rail.roadProposal.definition.engineering.alignments[0].relativeProfile.offsetsM).toEqual([-10, -10]);
        expect(() => builder.build({ ...input, levels: [1] }, { turf })).toThrow(/per point/);
        expect(() => builder.build({ ...input, points: [[-0.1, 51.5], [-0.0999, 51.5]] }, { turf })).toThrow(/ramp/);
    });
    it('widens an eastbound road northward and preserves its south boundary', () => {
        const road = builder.build({ ...common, kind: 'road', points: [[-0.1, 51.5], [-0.099, 51.5]], preset: '1+1' }, { turf });
        const wider = builder.modify(road, [{ type: 'widen', metres: 4, side: 'north' }], { turf });
        const before = turf.bbox(turf.feature(road.site)), after = turf.bbox(turf.feature(wider.site));
        expect(after[1]).toBeCloseTo(before[1], 7);
        expect(after[3]).toBeGreaterThan(before[3]);
        expect(validateDesignContent(wider)).toMatchObject({ ok: true });
    });
    it('rejects malformed lanes, null floors and oversized ground', () => {
        expect(() => builder.build({ ...common, kind: 'building', floors: null }, { turf })).toThrow(/floors or height/);
        expect(() => builder.build({ ...common, kind: 'road', points: [[0, 0], [0.001, 0]], lanes: [{ type: 'made-up', width: 4 }] }, { turf })).toThrow(/known lane/);
    });
    it('drafts through read-only calls, derives takes and never pins', async () => {
        const calls = [];
        const fetchImpl = async (url, init) => {
            calls.push([new URL(url).pathname, init?.method || 'GET']);
            return new Response(JSON.stringify({ parcelSourceId: 'selected-source', binding: { parcels: [{ parcelId: 'parcel-A' }], coverage: 'complete' } }));
        };
        const tools = createUrbanGameTheoryTools({ mode: 'hosted', env: {}, fetchImpl });
        const result = await tools.draftSpace({ city: 'london', outline: site, spaceKind: 'park' });
        expect(result.cid).toBe(cidOfObject(result.design));
        expect(new Date(result.design.authoredAt).toISOString()).toBe(result.design.authoredAt);
        expect(result.takes).toEqual(['parcel-A']);
        expect(result.parcelSourceId).toBe('selected-source');
        expect(result.parcelSourceId).toBe('selected-source');
        // The parcel binding, then what the park covers; all three only read.
        expect(calls).toEqual([['/designs/binding', 'POST'], ['/osm-road', 'GET'], ['/buildings/under', 'POST']]);
    });
    it('preserves the indexed non-default parcel source when forking, comparing and drafting an agreement', async () => {
        const design = builder.build({ ...common, kind: 'space', spaceKind: 'park' }, { turf });
        const cid = cidOfObject(design), bindings = [];
        const tools = createUrbanGameTheoryTools({ mode: 'hosted', env: {}, fetchImpl: async (url, init) => {
            const path = new URL(url).pathname;
            if (path === `/designs/${cid}`) return Response.json({ cid, content: design, binding: { parcelSource: { sourceId: 'non-default' } } });
            if (path === '/designs/binding') {
                bindings.push(JSON.parse(init.body).parcelSourceId);
                return Response.json({ binding: { coverage: 'complete', parcels: [{ parcelId: 'A' }] } });
            }
            if (path === '/parcel-sources/non-default') return Response.json({ complete: true, features: [{ type: 'Feature', id: 'A', properties: { parcelId: 'A' }, geometry: site }] });
            if (path === '/buildings/under') return Response.json({ supported: true, regions: { [cid]: [] } });
            throw new Error(`Unexpected source route ${path}`);
        } });
        expect((await tools.modifyDesign({ design: cid, changes: [{ type: 'retitle', value: 'A fork' }] })).parcelSourceId).toBe('non-default');
        const plan = await tools.draftPlan({ designs: [cid], title: 'Indexed source plan' });
        const ground = await tools.inspectGround({ designs: [cid] });
        const allocations = ground.outputs.map(output => ({ output: output.hash, to: { kind: 'public' } }));
        expect((await tools.draftAgreement({ currency: 'EUR', plan: plan.draftArtifact, allocations })).parcelSourceId).toBe('non-default');
        const compared = await tools.compare({ buildingSources:['osm'], targets: [cid, cid] });
        expect(compared.alternatives.every(a => a.measurementErrors.length === 0)).toBe(true);
        expect(bindings).toEqual(['non-default', 'non-default', 'non-default', 'non-default', 'non-default']);
    });
});
describe('approval links', () => {
    it('round-trips a UnixFS agreement CID as an approval intent', () => {
        const bytes = new Uint8Array(256 * 1024 + 1);
        bytes.fill(0x61);
        const target = cidOf(bytes);
        expect(target).toMatch(/^bafybei[a-z2-7]{52}$/);
        const intent = { action: 'execute', target, params: { city: 'test-city' } };
        const url = new URL(approval.build({ origin: 'https://app.example', ...intent }));
        expect(url.pathname).toBe(`/agreements/${target}`);
        expect(approval.parse(url)).toEqual(intent);
    });

    it('round-trips a bet and refuses injected targets or amounts', () => {
        const intent = { action: 'bet', target: '11111111111111111111111111111111', params: { amount: '0.05', side: 'yes', city: 'london' } };
        expect(approval.parse(new URL(approval.build({ origin: 'https://app.example', ...intent })))).toEqual(intent);
        expect(() => approval.build({ action: 'mint', target: '../evil' })).toThrow();
        expect(() => approval.build({ ...intent, params: { amount: '-1' } })).toThrow();
        const button = { focus() {}, setAttribute() {} };
        expect(approval.preselect({ querySelector: () => button }, intent)).toBe(true);
        expect(button.click).toBeUndefined();
    });

    it('round-trips an investor donation intent and only focuses the existing support form', () => {
        const target = cidOfObject({ schema: 'agreement/v1', title: 'Investor terms' });
        const intent = { action: 'donate', target, params: { amount: '12.5', city: 'london' } };
        expect(approval.parse(new URL(approval.build({ origin: 'https://app.example', ...intent })))).toEqual(intent);
        const button = { focus() {}, setAttribute() {} };
        expect(approval.preselect({ querySelector: selector => selector === '[data-agreement-boost-action="boost"]' ? button : null }, intent)).toBe(true);
        expect(button.click).toBeUndefined();
    });
});

// The Growth rule through ugt_draft_building: the existing buildings come from the named building
// sources in order, as ugt_compare reads them, and the draft is the editor's design.
describe('MCP Growth rule draft', () => {
    const house = (west, properties) => ({ id: properties.id, height_m: properties.height_m ?? null, floors: null, geometry: { type: 'Polygon',
        coordinates: [[[west, 51.5002], [west + 0.0002, 51.5002], [west + 0.0002, 51.5004], [west, 51.5004], [west, 51.5002]]] } });
    // No height survey answers in these tests unless one says so: every building keeps its source's height.
    const sourceHeights = async records => ({ records, unmeasured: 0 });
    function drafts(answers, surveyHeights = sourceHeights) {
        const reads = [];
        const read = { siteOfDesign: design => design.site,
            parcels: async () => { throw new Error('an outline reads no parcels'); },
            request: async (path, _query, body) => {
                reads.push([path, body?.source ?? null]);
                if (path === '/designs/binding') return { parcelSourceId: 'test-source', binding: { coverage: 'complete', parcels: [{ parcelId: 'A' }] } };
                if (path === '/buildings/under') {
                    expect(body.regions).toEqual([{ key: 'site', geometry: site }]);
                    return answers[body.source];
                }
                throw new Error(`Unexpected route ${path}`);
            } };
        return { reads, tools: createMcpDraftTools({ appOrigin: 'https://app.example', read, surveyHeights }) };
    }

    it('reads the first building source that answers the site completely and redraws its buildings', async () => {
        const { reads, tools } = drafts({
            partial: { supported: true, truncated: true, regions: { site: [] } },
            osm: { supported: true, truncated: false, regions: { site: [house(-0.0998, { id: 'way/1', height_m: 9 }), house(-0.0994, { id: 'way/2' })] } }
        });
        const result = await tools.draftBuilding({ city: 'london', outline: site, typology: 'growth', floorHeightM: 3, roof: 'mansard',
            growth: { limit: 'added', addedStoreys: 0, buildingSources: ['partial', 'osm'] } });
        expect(reads.filter(([path]) => path === '/buildings/under').map(([, source]) => source)).toEqual(['partial', 'osm']);
        expect(result.design.buildingProposal.typologyType).toBe('growth');
        expect(result.design.buildingProposal.parameters).toMatchObject({ typology: 'growth', limit: 'added', addedStoreys: 0, roof: 'mansard', floorHeightM: 3 });
        // The house with no stated height has nothing to add to; the other keeps its 9 m under a mansard.
        expect(result.design.geometry.buildings.map(building => building.properties)).toEqual([expect.objectContaining({
            basedOnExisting: true, sourceBuildingId: 'osm:way/1', existingHeight: 9, height: 9, roof: 'mansard', floorHeightM: 3 })]);
        expect(validateDesignContent(result.design)).toMatchObject({ ok: true });
    });

    it('takes each building\'s existing height from the height survey where one measures it, and says how many it did not measure', async () => {
        const asked = [];
        // The survey measures way/2, which states no height, and way/1 in place of its tagged 9 m; it sees no building at way/3.
        const height = { 'way/1': 8.9, 'way/2': 8.4 };
        const surveyHeights = async records => {
            asked.push(records.map(record => `${record.properties.source}:${record.properties.id}`));
            return { unmeasured: records.filter(record => !height[record.properties.id]).length,
                records: records.map(record => (height[record.properties.id]
                    ? { ...record, properties: { ...record.properties, height_m: height[record.properties.id], height_source: 'measured', height_survey: { id: 'test-survey' } } } : record)) };
        };
        const answers = { osm: { supported: true, truncated: false,
            regions: { site: [house(-0.0998, { id: 'way/1', height_m: 9 }), house(-0.0994, { id: 'way/2' }), house(-0.0996, { id: 'way/3' })] } } };
        const added = await drafts(answers, surveyHeights).tools.draftBuilding({ city: 'london', outline: site, typology: 'growth', floorHeightM: 3, roof: 'mansard',
            growth: { limit: 'added', addedStoreys: 0, buildingSources: ['osm'] } });
        expect(asked).toEqual([['osm:way/1', 'osm:way/2', 'osm:way/3']]);
        // Both measured houses are redrawn from their measured heights; the one nothing measures or states has nothing to add to.
        expect(added.design.geometry.buildings.map(building => [building.properties.sourceBuildingId, building.properties.existingHeight]))
            .toEqual([['osm:way/1', 8.9], ['osm:way/2', 8.4]]);
        expect(added.warnings.filter(text => text.includes('height survey'))).toEqual([expect.stringContaining('gave no height for 1 of its 3 existing buildings')]);
        // Under the total limit the unmeasured house is drawn too, its existing height unknown.
        const exact = await drafts(answers, surveyHeights).tools.draftBuilding({ city: 'london', outline: site, typology: 'growth', floorHeightM: 3,
            growth: { limit: 'total', totalStoreys: 3, buildingSources: ['osm'] } });
        expect(exact.design.geometry.buildings.map(building => building.properties.existingHeight)).toEqual([8.9, 8.4, null]);
        // A site every building of which is measured carries no such warning.
        const all = await drafts({ osm: { supported: true, truncated: false, regions: { site: [house(-0.0998, { id: 'way/1' })] } } }, surveyHeights)
            .tools.draftBuilding({ city: 'london', outline: site, typology: 'growth', growth: { limit: 'total', totalStoreys: 3, buildingSources: ['osm'] } });
        expect(all.warnings.filter(text => text.includes('height survey'))).toEqual([]);
    });

    it('draws a mansard from the eaves of a house whose roof the survey reads as pitched, and warns when the outlines sit off the roofs', async () => {
        // The survey reads way/1 as pitched with eaves at 5.3 m, way/2 as flat, and had to slide the outlines 5 m onto their roofs.
        const read = { 'way/1': { height_m: 8, eave_m: 5.3 }, 'way/2': { height_m: 12, eave_m: 12 } };
        const surveyHeights = async records => ({ unmeasured: 0, records: records.map(record => ({ ...record,
            properties: { ...record.properties, ...read[record.properties.id], height_source: 'measured', height_survey: { id: 'test-survey', slidM: [-4, 3] } } })) });
        const answers = { osm: { supported: true, truncated: false, regions: { site: [house(-0.0998, { id: 'way/1' }), house(-0.0994, { id: 'way/2' })] } } };
        const drafted = await drafts(answers, surveyHeights).tools.draftBuilding({ city: 'london', outline: site, typology: 'growth', floorHeightM: 2.7, roof: 'mansard-low',
            growth: { limit: 'added', addedStoreys: 0, buildingSources: ['osm'] } });
        // The pitched roof is replaced: its walls end at the eaves. The flat roof gets its mansard on top.
        expect(drafted.design.geometry.buildings.map(({ properties: p }) => [p.sourceBuildingId, p.height, p.existingHeight, p.existingEave ?? null]))
            .toEqual([['osm:way/1', 5.3, 8, 5.3], ['osm:way/2', 12, 12, null]]);
        expect(drafted.warnings.filter(text => text.includes('outlines'))).toEqual([expect.stringContaining('sit about 5 m from the roofs the height survey sees')]);
        // Outlines measured where they are drawn carry no such warning.
        const still = async records => ({ unmeasured: 0, records: records.map(record => ({ ...record, properties: { ...record.properties, height_m: 8, height_survey: { id: 'test-survey' } } })) });
        const plain = await drafts(answers, still).tools.draftBuilding({ city: 'london', outline: site, typology: 'growth', growth: { limit: 'added', addedStoreys: 1, buildingSources: ['osm'] } });
        expect(plain.warnings.filter(text => text.includes('outlines'))).toEqual([]);
    });

    it('names the buildings around a few existing ones to the height survey, from the same source and under the keys it measures by', async () => {
        const reads = [];
        const next = house(-0.0994, { id: 'way/2' });
        const read = { siteOfDesign: design => design.site, parcels: async () => { throw new Error('an outline reads no parcels'); },
            request: async (path, _query, body) => {
                if (path === '/designs/binding') return { parcelSourceId: 'test-source', binding: { coverage: 'complete', parcels: [{ parcelId: 'A' }] } };
                if (path !== '/buildings/under') throw new Error(`Unexpected route ${path}`);
                reads.push({ source: body.source, keys: body.regions.map(region => region.key) });
                if (body.regions[0].key === 'site') return { supported: true, truncated: false, regions: { site: [house(-0.0998, { id: 'way/1' })] } };
                // What an incomplete answer holds still helps place the outlines; a source that cannot answer names nobody.
                return body.regions.length === 2 ? { supported: true, truncated: true, regions: { 'around-0': [house(-0.0998, { id: 'way/1' }), next], 'around-1': [next] } }
                    : { supported: false, regions: {} };
            } };
        const named = [];
        const surveyHeights = async (records, { neighboursOf }) => {
            named.push(await neighboursOf([site, site]), await neighboursOf([site]));
            return { records, unmeasured: 0 };
        };
        await createMcpDraftTools({ appOrigin: 'https://app.example', read, surveyHeights })
            .draftBuilding({ city: 'london', outline: site, typology: 'growth', growth: { limit: 'total', totalStoreys: 3, buildingSources: ['osm'] } });
        expect(reads).toEqual([{ source: 'osm', keys: ['site'] }, { source: 'osm', keys: ['around-0', 'around-1'] }, { source: 'osm', keys: ['around-0'] }]);
        expect(named[0]).toEqual([{ id: 'osm:way/1', geometry: house(-0.0998, { id: 'way/1' }).geometry }, { id: 'osm:way/2', geometry: next.geometry }, { id: 'osm:way/2', geometry: next.geometry }]);
        expect(named[1]).toEqual([]);
    });

    it('never reads an incomplete answer as a site without buildings, and refuses fields the mode has no control for', async () => {
        const incomplete = drafts({ osm: { supported: true, unavailable: true, regions: {} } });
        await expect(incomplete.tools.draftBuilding({ city: 'london', outline: site, typology: 'growth', growth: { limit: 'total', buildingSources: ['osm'] } }))
            .rejects.toMatchObject({ code: 'building-coverage-incomplete' });
        await expect(incomplete.tools.draftBuilding({ city: 'london', outline: site, typology: 'growth', growth: { limit: 'total', buildingSources: [] } }))
            .rejects.toMatchObject({ code: 'building-source-required' });
        await expect(incomplete.tools.draftBuilding({ city: 'london', outline: site, typology: 'growth', setbackM: 3, growth: { limit: 'total', buildingSources: ['osm'] } }))
            .rejects.toMatchObject({ code: 'unsupported-growth-parameter' });
        await expect(incomplete.tools.draftBuilding({ city: 'london', outline: site, typology: 'row', growth: { limit: 'total', buildingSources: ['osm'] } }))
            .rejects.toMatchObject({ code: 'growth-needs-typology' });
        expect(incomplete.reads.filter(([path]) => path === '/buildings/under')).toHaveLength(1);
    });

    it('is in the ugt_draft_building schema with the editor\'s ranges', () => {
        const tools = new Map();
        registerMcpCompanion({ registerTool: (name, options) => tools.set(name, options.inputSchema), registerResource() {}, registerPrompt() {} },
            { actions: {}, handler: fn => fn, readOnly: {} });
        const accepts = growth => tools.get('ugt_draft_building').safeParse({ city: 'london', outline: site, typology: 'growth', roof: 'mansard', growth }).success;
        expect(accepts({ limit: 'total', totalStoreys: 4, buildingSources: ['osm'] })).toBe(true);
        // Every roof the editor offers, the low mansard among them; no other.
        const roofs = roof => tools.get('ugt_draft_building').safeParse({ city: 'london', outline: site, typology: 'growth', roof, growth: { limit: 'total', totalStoreys: 2, buildingSources: ['osm'] } }).success;
        expect(['flat', 'pitched', 'mansard', 'mansard-low'].map(roofs)).toEqual([true, true, true, true]);
        expect(roofs('gambrel')).toBe(false);
        expect(accepts({ limit: 'added', addedStoreys: 0, buildingSources: ['osm'] })).toBe(true);
        expect(accepts({ limit: 'total', totalStoreys: 21, buildingSources: ['osm'] })).toBe(false);
        expect(accepts({ limit: 'total', buildingSources: [] })).toBe(false);
        expect(accepts({ limit: 'total', buildingSources: ['osm'], height: 9 })).toBe(false);
        // A total in metres within the editor's 3–100 m, and named buildings.
        expect(accepts({ limit: 'total', totalM: 12.5, buildingIds: ['osm:way/1'], buildingSources: ['osm'] })).toBe(true);
        expect(accepts({ limit: 'total', totalM: 101, buildingSources: ['osm'] })).toBe(false);
        expect(accepts({ limit: 'total', totalM: 2, buildingSources: ['osm'] })).toBe(false);
        expect(accepts({ limit: 'total', buildingIds: [], buildingSources: ['osm'] })).toBe(false);
        expect(accepts({ limit: 'taller', buildingSources: ['osm'] })).toBe(false);
        // The old Block-with-existing shape is no longer part of the tool.
        expect(tools.get('ugt_draft_building').safeParse({ city: 'london', outline: site, typology: 'block',
            existing: { rule: 'exact', floors: 4, buildingSources: ['osm'] } }).success).toBe(false);
    });

    it('lets only the named buildings grow, on a site of their footprints', async () => {
        const { tools } = drafts({ osm: { supported: true, truncated: false,
            regions: { site: [house(-0.0998, { id: 'way/1', height_m: 9 }), house(-0.0994, { id: 'way/2', height_m: 6 })] } } });
        const result = await tools.draftBuilding({ city: 'london', outline: site, typology: 'growth', floorHeightM: 3,
            growth: { limit: 'total', totalM: 12, buildingIds: ['osm:way/2'], buildingSources: ['osm'] } });
        expect(result.design.geometry.buildings.map(building => [building.properties.sourceBuildingId, building.properties.height])).toEqual([['osm:way/2', 12]]);
        expect(result.design.site).toEqual(house(-0.0994, { id: 'way/2' }).geometry);
        expect(result.design.buildingProposal.parameters).toMatchObject({ limit: 'total', totalUnit: 'metres', totalM: 12 });
        await expect(tools.draftBuilding({ city: 'london', outline: site, typology: 'growth',
            growth: { limit: 'total', buildingIds: ['osm:way/9'], buildingSources: ['osm'] } })).rejects.toMatchObject({ code: 'unknown-growth-building' });
    });
});

// ugt_modify_design on a Growth design keeps its buildings and saved parameters in step, as the
// editor rebuilds from the parameters on reopen.
describe('MCP modify of a Growth design', () => {
    const house = west => ({ id: 'way/1', height_m: 9, floors: null, geometry: { type: 'Polygon',
        coordinates: [[[west, 51.5002], [west + 0.0002, 51.5002], [west + 0.0002, 51.5004], [west, 51.5004], [west, 51.5002]]] } });
    const read = { siteOfDesign: design => design.site,
        parcels: async () => { throw new Error('an outline reads no parcels'); },
        request: async (path, _query, body) => {
            if (path === '/designs/binding') return { parcelSourceId: 'test-source', binding: { coverage: 'complete', parcels: [{ parcelId: 'A' }] } };
            if (path === '/buildings/under') return { supported: true, truncated: false, regions: { site: [house(-0.0998)] } };
            throw new Error(`Unexpected route ${path}`);
        } };
    const draft = async growth => createMcpDraftTools({ appOrigin: 'https://app.example', read, surveyHeights: async records => ({ records, unmeasured: 0 }) })
        .draftBuilding({ city: 'london', outline: site, typology: 'growth', floorHeightM: 3.5, roof: 'mansard', growth: { ...growth, buildingSources: ['osm'] } });

    it('redraws the storeys of a total-limit design and its saved parameters together', async () => {
        const tools = createMcpDraftTools({ appOrigin: 'https://app.example', read });
        const { design } = await draft({ limit: 'total', totalStoreys: 4 });
        const result = await tools.modifyDesign({ design, changes: [{ type: 'set_floors', value: 5 }] });
        expect(result.design.buildingProposal.typologyType).toBe('growth');
        expect(result.design.buildingProposal.parameters).toMatchObject({ typology: 'growth', limit: 'total', totalUnit: 'storeys', totalStoreys: 5, floorHeightM: 3.5, roof: 'mansard' });
        expect(result.design.geometry.buildings.map(building => building.properties)).toEqual([expect.objectContaining({
            basedOnExisting: true, sourceBuildingId: 'osm:way/1', existingHeight: 9, height: 17.5, floorHeightM: 3.5, roof: 'mansard' })]);
        expect(result.design.geometry.buildings[0].properties).not.toHaveProperty('floors');
        expect(result.design.geometry.buildings[0].geometry).toEqual(design.geometry.buildings[0].geometry);
        expect(result.design.origin).toEqual({ cid: cidOfObject(design) });
        expect(validateDesignContent(result.design)).toMatchObject({ ok: true });
    });

    it('redraws a total-limit design to a height in metres and saves it so', async () => {
        const tools = createMcpDraftTools({ appOrigin: 'https://app.example', read });
        const { design } = await draft({ limit: 'total', totalStoreys: 4 });
        const result = await tools.modifyDesign({ design, changes: [{ type: 'set_height', value: 20 }] });
        expect(result.design.buildingProposal.parameters).toMatchObject({ typology: 'growth', limit: 'total', totalUnit: 'metres', totalM: 20, totalStoreys: 4,
            floorHeightM: 3.5, roof: 'mansard' });
        expect(result.design.geometry.buildings.map(building => building.properties)).toEqual([expect.objectContaining({
            basedOnExisting: true, sourceBuildingId: 'osm:way/1', existingHeight: 9, height: 20, floorHeightM: 3.5, roof: 'mansard' })]);
        expect(result.design.geometry.buildings[0].geometry).toEqual(design.geometry.buildings[0].geometry);
        expect(validateDesignContent(result.design)).toMatchObject({ ok: true });
        // A height the existing 9 m house already reaches leaves nothing to draw: refused, not emptied.
        await expect(tools.modifyDesign({ design, changes: [{ type: 'set_height', value: 9 }] })).rejects.toMatchObject({ code: 'growth-redraft', field: 'value' });
    });

    it('refuses changes that would part the buildings from their parameters or footprints, naming the redraft', async () => {
        const tools = createMcpDraftTools({ appOrigin: 'https://app.example', read });
        const exact = (await draft({ limit: 'total', totalStoreys: 4 })).design;
        const additional = (await draft({ limit: 'added', addedStoreys: 0 })).design;
        for (const [design, change] of [[exact, { type: 'set_height', value: 20, buildingIndex: 0 }], [exact, { type: 'set_floors', value: 5, buildingIndex: 0 }],
            [exact, { type: 'move', eastM: 2, northM: 0 }], [exact, { type: 'set_floors', value: 21 }], [additional, { type: 'set_floors', value: 5 }],
            [additional, { type: 'set_height', value: 20 }]]) {
            await expect(tools.modifyDesign({ design, changes: [change] }), change.type).rejects.toMatchObject({
                code: change.value === 21 ? 'invalid-construction-parameter' : 'growth-redraft' });
        }
        await expect(tools.modifyDesign({ design: exact, changes: [{ type: 'set_floors', value: 21 }] })).rejects.toMatchObject({ field: 'value' });
        await expect(tools.modifyDesign({ design: exact, changes: [{ type: 'move', eastM: 2, northM: 0 }] })).rejects.toThrow(/replaceDesignCid/);
    });
});
