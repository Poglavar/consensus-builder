// Check immutable named-plan composition, explicit selection and verified dependency publication.
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createMcpNamedPlanTools } from '../agents/mcp-named-plans.js';
import { createMcpDraftTools } from '../agents/mcp-drafts.js';
import { appTurf as turf, intentDesign } from '../agents/mcp-geometry.js';
import { designObject, cidOfObject } from '../agents/agreement-objects.js';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { createUrbanGameTheoryMcpServer } from '../agents/mcp-server.mjs';
import proj4 from 'proj4';
const File = createRequire(import.meta.url)('../../frontend/js/plan-file.js');
const CityJson = createRequire(import.meta.url)('../../frontend/js/city-json-export.js');
const box = w => ({type:'Polygon',coordinates:[[[w,51.5],[w+.0005,51.5],[w+.0005,51.5005],[w,51.5005],[w,51.5]]]});
const view = {at:'51.501,-0.099,17',mode:'model',city:'london',language:'en',settings:{existing:'on'}};
function fixture() {
    const store=new Map(), plans=new Map(), refs=new Map(), calls=[];
    const build=(title,west,kind='building')=>{
        const local=intentDesign.build({kind,site:box(west),title,city:'london',floors:6,spaceKind:'park',algorithm:'equal',count:2,authoredAt:'2026-10-25T10:00:00.000Z'},{turf});
        return {...designObject({...local,createdAt:local.authoredAt}),parcelSourceId:`source-${title}`};
    };
    const tower=build('Tower',-.1), park=build('Park',-.099), other=build('Other',-.098), layout=build('Layout',-.097,'parcel-layout');
    const read={siteOfDesign:content=>content.site,
        getDesign:vi.fn(async({designCid})=>{
            if(!store.has(designCid))throw Object.assign(new Error('not found'),{code:'http-404'});
            return structuredClone(store.get(designCid));
        }),
        request:vi.fn(async(path,query,body)=>{
            calls.push(path);
            if(path==='/plans') {const cid=cidOfObject(body.content),row={cid,content:structuredClone(body.content)};plans.set(cid,row);return row;}
            if(path.startsWith('/plans/'))return structuredClone(plans.get(path.split('/').at(-1)));
            throw new Error(`Unexpected ground/agreement request: ${path}`);
        })};
    const resolveDraftReference=async ref=>structuredClone(refs.get(ref));
    // London's planning designations (planning.data.gov.uk), served here, never from the network.
    const designations={features:[]};
    const fetchImpl=vi.fn(async url=>{
        const {pathname}=new URL(url);
        const body=pathname==='/entity.json'?{entities:[]}:{type:'FeatureCollection',links:{},features:designations.features};
        return {ok:true,status:200,json:async()=>body};
    });
    const drafts=createMcpDraftTools({read,appOrigin:'https://app.example',resolveDraftReference,fetchImpl});
    const publishDesign=vi.fn(async({design,parcelSourceId,confirm})=>{expect(confirm).toBe(true);const cid=cidOfObject(design);store.set(cid,{cid,content:design,parcelSourceId});return {cid};});
    const tools=createMcpNamedPlanTools({read,drafts,appOrigin:'https://app.example',resolveDraftReference,publishDesign});
    return {tools,drafts,read,store,plans,refs,calls,publishDesign,tower,park,other,layout,designations,fetchImpl};
}
describe('first-class named plans',()=>{
    it('fits a building to its applied layout plot and fits the standalone design to its cadastral parcel', async () => {
        const { tools, drafts, read, layout } = fixture();
        const parcel = turf.feature(layout.content.site, { parcelId:'A' }, { id:'A' });
        const first = layout.content.parcelLayout.plots[0].geometry;
        const footprint = turf.transformScale(turf.feature(first), 0.3).geometry;
        const building = intentDesign.build({ kind:'building', site:footprint, footprint, city:'london', title:'Home', height:9,
            authoredAt:'2026-10-25T10:00:00.000Z' }, { turf });
        const home = { ...designObject({ ...building, createdAt:building.authoredAt }), parcelSourceId:layout.parcelSourceId };
        read.parcels = vi.fn(async () => ({ parcelSourceId: layout.parcelSourceId, features:[parcel] }));
        const reads = [];
        read.request.mockImplementation(async (path, query, body) => {
            if (path === '/designs/binding') return { parcelSourceId:layout.parcelSourceId, binding:{ coverage:'complete', parcels:[{parcelId:'A'}] } };
            if (path !== '/planning/envelopes') throw new Error(path);
            reads.push({ query, body });
            const plots = body?.plots || [{id:'A', geometry:parcel.geometry}];
            return { items:plots.map(p => ({
                id:'envelope:test:' + p.id, source:{ parcel:p.id }, site:p.geometry,
                metrics:{heightM: !body ? 12 : turf.booleanPointInPolygon(turf.centroid(footprint), p.geometry) ? 24 : 36},
                sourceEvidence:{ parcelReference:{ sourceId:body ? 'plan' : 'cadastre', parcelId:p.id } }
            })) };
        });
        const plan = await tools.draftPlan({ title:'Layout and home', designs:[layout,home], view });
        const changes = [{ type:'fit_to_permitted', planningSource:'test' }];
        const edited = await tools.editPlan({ plan, expectedCid:plan.cid, operations:[{ type:'modify', ref:`building:${home.cid}:0`, changes }] });
        const fitted = edited.designs.find(row => row.content.title === 'Home').content;
        expect(reads[0].body.bbox).toHaveLength(4);
        expect(reads[0].body.plots.filter(p => p.kind === 'plot')).toHaveLength(2);
        expect(fitted.geometry.buildings[0].properties.permittedEvidence.parcelReference).toMatchObject({sourceId:'plan',parcelId:expect.stringContaining('#')});
        expect(fitted.geometry.buildings[0].properties.height).toBe(24);
        const standalone = await drafts.modifyDesign({ design:home, changes });
        expect(reads.at(-1).body).toBeUndefined();
        expect(standalone.design.geometry.buildings[0].properties.height).toBe(12);
    });
    it('fits to the Permitted envelope with the prohibited designations cut out, as the map draws it', async () => {
        const { drafts, read, layout, designations } = fixture();
        const parcel = turf.feature(layout.content.site, { parcelId:'A' }, { id:'A' });
        const footprint = turf.transformScale(parcel, 0.3).geometry;
        const building = intentDesign.build({ kind:'building', site:footprint, footprint, city:'london', title:'Home', height:9, authoredAt:'2026-10-25T10:00:00.000Z' }, { turf });
        const home = { ...designObject({ ...building, createdAt:building.authoredAt }), parcelSourceId:layout.parcelSourceId };
        read.parcels = vi.fn(async () => ({ parcelSourceId: layout.parcelSourceId, features:[parcel] }));
        read.request.mockImplementation(async (path) => {
            if (path === '/designs/binding') return { parcelSourceId:layout.parcelSourceId, binding:{ coverage:'complete', parcels:[{parcelId:'A'}] } };
            if (path !== '/planning/envelopes') throw new Error(path);
            return { items:[{ id:'envelope:test:A', source:{ parcel:'A' }, site:parcel.geometry, metrics:{ heightM:12 }, sourceEvidence:{ parcelReference:{ sourceId:'cadastre', parcelId:'A' } } }] };
        });
        // A scheduled monument over the parcel's western quarter.
        const [w, s, e, n] = turf.bbox(parcel), quarter = turf.bboxPolygon([w - 0.0001, s - 0.0001, w + (e - w) / 4, n + 0.0001]);
        designations.features = [{ type:'Feature', geometry:quarter.geometry, properties:{ entity:13901973, dataset:'scheduled-monument', name:'Test monument', 'organisation-entity':16, 'end-date':'' } }];
        const fitted = (await drafts.modifyDesign({ design:home, changes:[{ type:'fit_to_permitted', planningSource:'test' }] })).design.geometry.buildings[0];
        expect(turf.area(fitted)).toBeCloseTo(turf.area(parcel) * 0.75, -1);
        expect(fitted.properties.permittedEvidence.restrictions).toEqual(['gb-eng-planning-data:13901973']);
        // A designation over all of it leaves nothing to build on (a new session: reads are kept per view).
        const covered = fixture();
        covered.read.parcels = read.parcels; covered.read.request.mockImplementation(read.request.getMockImplementation());
        covered.designations.features = [{ ...designations.features[0], geometry:turf.bboxPolygon([w - 0.001, s - 0.001, e + 0.001, n + 0.001]).geometry }];
        await expect(covered.drafts.modifyDesign({ design:home, changes:[{ type:'fit_to_permitted', planningSource:'test' }] })).rejects.toMatchObject({ code:'envelope-prohibited' });
    });
    it('returns walking and cycling coverage and individual routes through MCP', async () => {
        const { tools, calls } = fixture();
        const plan = JSON.parse(readFileSync(new URL('../../docs/demo/alatau-neighbourhoods/gardens.json', import.meta.url), 'utf8'));
        const home = plan.designs.find(row => row.content.title === 'South 1 · plot 01');
        const ref = `building:${home.cid}:0`;
        const server = createUrbanGameTheoryMcpServer({ mode: 'hosted', env: {}, tools: { inspectPlan: tools.inspectPlan } });
        const client = new Client({ name: 'walkability-test', version: '1' });
        const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
        try {
            await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
            const reply = await client.callTool({ name: 'ugt_inspect_plan', arguments: { plan, limit: 1, walkability: { route: { home: ref, category: 'green' } } } });
            expect(reply.isError, JSON.stringify(reply.content)).not.toBe(true);
            const result = reply.structuredContent;
            expect(result.walkingAssessment.categories.transit).toMatchObject({ destinations: 0, noRoute: null });
            const { selectedRoute, homes } = result.walkingAssessment;
            expect(selectedRoute.trip).toEqual(homes.find(row => row.id === ref).routes.green);
            expect(selectedRoute.coordinates.length).toBeGreaterThan(1);
            const destination = plan.designs.find(row => row.content.title === 'South · market square');
            const cycling = await client.callTool({ name: 'ugt_inspect_plan', arguments: { plan, limit: 1,
                cycling: { includeSegments: true, route: { home: ref, category: 'green', destination: destination.cid } } } });
            expect(cycling.isError, JSON.stringify(cycling.content).slice(0, 800)).not.toBe(true);
            const rides = cycling.structuredContent.cyclingAssessment;
            expect(rides).toMatchObject({ score: null, scoredM: 0, categories: { green: { destinations: 13, reachableDestinations: 3 } } });
            expect(rides.selectedRoute.trip.id).toBe(destination.cid);
            expect(rides.selectedRoute.coordinates.length).toBeGreaterThan(2);
            expect(rides.segments[0].tiers).toEqual(['unknown', 'unknown']);
        } finally { await client.close(); await server.close(); }
        expect(calls).toEqual([]);
    });

    it('assesses an external connection delay without revising or publishing the plan', async () => {
        const { tools, tower, calls } = fixture();
        const draft = await tools.draftPlan({ title: 'Opening scenario', designs: [tower], view,
            schedule: { [tower.cid]: { start: '2028-01', end: '2028-10' } } });
        const scenario = { month: '2028-10', delayConnection: true,
            assumptions: { [tower.cid]: { access: 'requires-connection', servicing: 'ready' } } };
        const server = createUrbanGameTheoryMcpServer({ mode: 'hosted', env: {}, tools: { inspectPlan: tools.inspectPlan } });
        const client = new Client({ name: 'opening-scenario-test', version: '1' });
        const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
        try {
            await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
            const reply = await client.callTool({ name: 'ugt_inspect_plan', arguments: { plan: draft.draftArtifact, openingScenario: scenario } });
            expect(reply.isError).not.toBe(true);
            const result = reply.structuredContent;
            expect(result.cid).toBe(draft.cid);
            expect(result.openingAssessment.members).toMatchObject([{ cid: tower.cid, status: 'blocked', reason: 'connection' }]);
            expect(result.openingAssessment.lostToDelay.floorM2).toBeGreaterThan(0);
        } finally { await client.close(); await server.close(); }
        expect(calls).toEqual([]);
    });
    it('opens, inspects and edits a portable plan with the browser validator and no publication', async () => {
        const { tools, tower, park, calls } = fixture();
        const draft = await tools.draftPlan({ title: 'Portable', designs: [tower, park], view });
        const ordered = [tower, park].sort((a,b) => a.cid.localeCompare(b.cid));
        const file = File.parse(JSON.stringify({ schema: File.SCHEMA, plan: draft.plan,
            designs: ordered.map(row => ({ cid: row.cid, content: row.content })),
            designSources: Object.fromEntries(ordered.map(row => [row.cid, { sourceId: row.parcelSourceId, snapshotId: null }])) }));
        const opened = await tools.getPlan({ plan: file });
        expect(opened.cid).toBe(draft.cid); expect(opened.publication).toBe('private');
        expect(opened.designs.map(row => row.parcelSourceId).sort()).toEqual(ordered.map(row => row.parcelSourceId).sort());
        const inventory = await tools.inspectPlan({ plan: file, filter: { kind: 'design' } });
        expect(inventory.items).toHaveLength(2);
        const revised = await tools.editPlan({ plan: file, expectedCid: draft.cid, title: 'Edited portable plan' });
        expect(revised.plan.title).toBe('Edited portable plan'); expect(file.plan.title).toBe('Portable'); expect(calls).toEqual([]);
        const bad = structuredClone(file); bad.designs[0].content.title = 'Tampered';
        await expect(tools.getPlan({ plan: bad })).rejects.toThrow(/CID/);
    });
    it('opens a CityJSON file the site downloaded as the plan it carries, and says when its city objects were edited', async () => {
        const { tools, tower, park } = fixture();
        const file = await File.create([tower, park].map(row => ({ ...row.content, createdAt: row.content.authoredAt })), { title: 'City model', view });
        const doc = CityJson.fromPlanFile(file, { proj4 });
        const opened = await tools.getPlan({ plan: doc });
        expect(opened).toMatchObject({ cid: (await tools.getPlan({ plan: file })).cid, publication: 'private' });
        expect(opened.warnings).toBeUndefined();
        const edited = structuredClone(doc); edited.vertices[0][2] += 1000;
        expect((await tools.getPlan({ plan: edited })).warnings).toEqual([expect.stringContaining('differ from the plan it carries')]);
        delete doc.CityObjects[CityJson.PLAN_GROUP];
        await expect(tools.getPlan({ plan: doc })).rejects.toMatchObject({ code: 'plan-file-required' });
    });
    it.each([
        ['hr-cadastre', 'oss-wfs'],
        ['gb-hmlr-city-of-london', 'gb-hmlr-city-of-london']
    ])('retains exported source %s through MCP editing and publishes through %s', async (sourceId, gatewayId) => {
        const { tools, tower, publishDesign, calls } = fixture();
        const file = await File.create([{
            ...tower.content, createdAt: tower.content.authoredAt,
            binding: { parcelSource: { sourceId, snapshotId: 'release-1' } }
        }], { title: 'Portable source', view });
        const original = structuredClone(file);
        const opened = await tools.getPlan({ plan: file });
        expect(opened.designs[0]).toMatchObject({ cid: tower.cid, content: tower.content, parcelSourceId: gatewayId });
        const revised = await tools.editPlan({ plan: opened, expectedCid: opened.cid, title: 'Revised portable source' });
        expect(revised.designs[0].parcelSourceId).toBe(gatewayId);
        expect(calls).toEqual([]);
        const published = await tools.publishPlan({ plan: revised, expectedCid: revised.cid, confirm: true });
        expect(publishDesign).toHaveBeenCalledExactlyOnceWith({
            design: tower.content, parcelSourceId: gatewayId, expectedCid: tower.cid, confirm: true
        });
        expect(published.publication).toBe('published');
        expect(file).toEqual(original);
    });
    it('drafts plan/v1 without ground or agreement terms and preserves source metadata',async()=>{
        const {tools,tower,park,calls}=fixture();
        const result=await tools.draftPlan({title:' Riverside ',designs:[tower,park],view});
        expect(result.plan).toMatchObject({schema:'plan/v1',title:'Riverside',designCids:[tower.cid,park.cid].sort(),view});
        expect(result.plan).not.toHaveProperty('rule');expect(result.publication).toBe('private');expect(calls).toEqual([]);
        expect(result.draftArtifact.designSources).toEqual({[tower.cid]:tower.parcelSourceId,[park.cid]:park.parcelSourceId});
        const defaults=await tools.draftPlan({title:'Auto',designs:[tower]});expect(defaults.plan.view.mode).toBe('2d');
        expect(defaults.plan.view.at.split(',').map(Number)[0]).toBeCloseTo(51.50025);
    });
    it('revises title, membership and view atomically without changing the original snapshot',async()=>{
        const {tools,tower,park,other,calls}=fixture();
        const plan=await tools.draftPlan({title:'Before',designs:[tower,park],view}), before=structuredClone(plan);
        const next=await tools.editPlan({plan,expectedCid:plan.cid,title:'After',view:{...view,mode:'photo'},operations:[
            {type:'remove',ref:`design:${park.cid}`},{type:'replace',ref:`design:${tower.cid}`,design:other},{type:'add',design:park}]});
        expect(next.plan.designCids).toEqual([other.cid,park.cid].sort());expect(next.plan.title).toBe('After');expect(next.plan.view.mode).toBe('photo');
        expect(next.previousCid).toBe(plan.cid);expect(next.cid).not.toBe(plan.cid);expect(plan).toEqual(before);expect(calls).toEqual([]);
    });
    it('replaces an exact same-site parcel layout, carries its schedule, and rejects stale or conflicting replacements', async () => {
        const { tools, other } = fixture();
        const makeLayout = (count, west = -.097) => {
            const local = intentDesign.build({ kind: 'parcel-layout', site: box(west), algorithm: 'equal', count,
                city: 'london', title: 'Equal plots', authoredAt: `2026-10-25T10:0${count}:00.000Z` }, { turf });
            return { ...designObject({ ...local, title: 'Equal plots', createdAt: local.authoredAt }), parcelSourceId: 'source-layout' };
        };
        const four = makeLayout(4), original = await tools.draftPlan({ title: 'Four plots', designs: [four],
            schedule: { [four.cid]: { start: '2027-01', end: '2027-12' } } });
        const originalSnapshot = structuredClone(original), five = makeLayout(5);
        const replaced = await tools.placeDesigns({ plan: original, replaceDesignCid: four.cid, designs: [five] });
        expect(replaced.placement.status).toBe('placed');
        expect(replaced.plan.plan.designCids).toEqual([five.cid]);
        expect(replaced.designs).toHaveLength(1);
        expect(replaced.designs[0].content.parcelLayout.plots).toHaveLength(5);
        expect(replaced.plan.plan.schedule).toEqual({ [five.cid]: { start: '2027-01', end: '2027-12' } });
        expect(original).toEqual(originalSnapshot);
        expect(original.designs[0].content.parcelLayout.plots).toHaveLength(4);

        await expect(tools.placeDesigns({ plan: replaced.plan, replaceDesignCid: four.cid, designs: [five] }))
            .rejects.toMatchObject({ code: 'replace-design-not-found' });

        const withOther = await tools.draftPlan({ title: 'Four plots and a building', designs: [four, other] });
        const expanded = makeLayout(5, -.0976);
        const refused = await tools.placeDesigns({ plan: withOther, replaceDesignCid: four.cid, designs: [expanded] });
        expect(refused.placement.status).toBe('refused');
        expect(refused.plan).toEqual({ cid: withOther.cid, status: 'unchanged' });
        expect(refused.designs).toEqual([]);
        expect(withOther.designs.map(row => row.cid).sort()).toEqual([four.cid, other.cid].sort());
    });
    it('inventories explicit refs, text and spatial filters, geometry and pagination',async()=>{
        const {tools,tower,park}=fixture();const plan=await tools.draftPlan({title:'Inspect',designs:[tower,park],view});
        const found=await tools.inspectPlan({plan,filter:{kind:'building',text:'tower'},includeGeometry:true});
        expect(found.items).toHaveLength(1);expect(found.items[0]).toMatchObject({ref:`building:${tower.cid}:0`,path:'/geometry/buildings/0',floors:6});
        expect(found.items[0].geometry.type).toBe('Polygon');
        const east=await tools.inspectPlan({plan,filter:{kind:'design',relativeTo:{ref:`design:${tower.cid}`,direction:'east'}}});
        expect(east.items.map(row=>row.designCid)).toEqual([park.cid]);
        const page=await tools.inspectPlan({plan,limit:1});expect(page.total).toBe(4);expect(page.truncated).toBe(true);expect(page.items[0]).not.toHaveProperty('geometry');
    });
    it('uses canonical JSON edits and typed modifications without cadastral reads',async()=>{
        const {tools,tower,park,calls}=fixture();const plan=await tools.draftPlan({title:'Edit',designs:[tower,park],view});
        const next=await tools.editPlan({plan,expectedCid:plan.cid,operations:[
            {type:'modify',ref:`building:${tower.cid}:0`,changes:[{type:'set_floors',value:3}]},
            {type:'edit',ref:`design:${park.cid}`,edits:[{op:'replace',path:'/title',value:'Garden'}]}]});
        const modified=next.designs.find(row=>row.content.title==='Tower');
        expect(modified.content.geometry.buildings[0].properties).toMatchObject({floors:3,height:9});
        expect(modified.parcelSourceId).toBe(tower.parcelSourceId);expect(modified.content.origin).toEqual({cid:tower.cid});
        expect(next.designs.find(row=>row.content.title==='Garden')).toBeDefined();expect(tower.content.geometry.buildings[0].properties.floors).toBe(6);expect(calls).toEqual([]);
    });
    it('refuses stale revisions, ambiguous references, duplicates and old child references',async()=>{
        const {tools,tower,park,other}=fixture();const plan=await tools.draftPlan({title:'Stable',designs:[tower,park],view});
        await expect(tools.editPlan({plan,expectedCid:tower.cid,title:'Wrong'})).rejects.toMatchObject({code:'plan-revision-mismatch',currentCid:plan.cid,expectedCid:tower.cid,next:{tool:'ugt_inspect_plan',arguments:{plan}}});
        await expect(tools.publishPlan({plan,expectedCid:tower.cid,confirm:true})).rejects.toMatchObject({code:'plan-revision-mismatch',currentCid:plan.cid,next:{tool:'ugt_inspect_plan',arguments:{plan}}});
        await expect(tools.editPlan({plan,expectedCid:plan.cid,operations:[{type:'remove',ref:'Tower'}]})).rejects.toMatchObject({code:'selection-not-found'});
        await expect(tools.editPlan({plan,expectedCid:plan.cid,operations:[{type:'add',design:tower}]})).rejects.toMatchObject({code:'duplicate-design'});
        await expect(tools.editPlan({plan,expectedCid:plan.cid,operations:[{type:'replace',ref:`design:${tower.cid}`,design:other},{type:'modify',ref:`building:${tower.cid}:0`,changes:[{type:'set_floors',value:2}]}]})).rejects.toMatchObject({code:'selection-changed'});
        expect((await tools.inspectPlan({plan,filter:{kind:'design'}})).items).toHaveLength(2);
    });
    it('retrieves published /plans links and private references with CID checks',async()=>{
        const {tools,tower,store,plans,refs}=fixture();const plan=await tools.draftPlan({title:'Stored',designs:[tower],view});
        const publishedAt='2026-11-17T09:10:11.000Z';store.set(tower.cid,tower);plans.set(plan.cid,{cid:plan.cid,content:plan.plan,publishedAt});
        expect(await tools.getPlan({plan:`https://app.example/plans/${plan.cid}`})).toMatchObject({cid:plan.cid,plan:plan.plan,publication:'published',publishedAt,url:`https://app.example/plans/${plan.cid}`});
        expect(await tools.getPlan({plan:{untrusted:{content:plan.plan}}})).toMatchObject({cid:plan.cid,plan:plan.plan,publication:'private'});
        refs.set('https://mcp.example/mcp/previews/private',plan.draftArtifact);
        expect((await tools.getPlan({plan:'https://mcp.example/mcp/previews/private'})).designs[0].parcelSourceId).toBe(tower.parcelSourceId);
        await expect(tools.getPlan({plan:{...plan,cid:tower.cid}})).rejects.toMatchObject({code:'cid-mismatch'});
        plans.set(plan.cid,{cid:plan.cid,content:{...plan.plan,title:'Tampered'}});
        await expect(tools.getPlan({plan:plan.cid})).rejects.toMatchObject({code:'cid-mismatch'});
    });
    it('publishes dependencies with exact source metadata, then confirms plan readback',async()=>{
        const {tools,tower,park,store,publishDesign,calls,read}=fixture();const plan=await tools.draftPlan({title:'Publish',designs:[tower,park],view});store.set(park.cid,park);
        const result=await tools.publishPlan({plan,expectedCid:plan.cid,confirm:true});
        expect(publishDesign).toHaveBeenCalledTimes(1);expect(publishDesign).toHaveBeenCalledWith({design:tower.content,parcelSourceId:tower.parcelSourceId,expectedCid:tower.cid,confirm:true});
        expect(result).toMatchObject({cid:plan.cid,publication:'published',publishedDesignCids:[tower.cid],url:`https://app.example/plans/${plan.cid}`});expect(calls).toEqual([`/plans/${plan.cid}`,'/plans',`/plans/${plan.cid}`]);
        read.request.mockImplementationOnce(async()=>{throw Object.assign(new Error('missing'),{code:'http-404'});}).mockImplementationOnce(async()=>({cid:plan.cid,content:plan.plan})).mockImplementationOnce(async()=>({cid:plan.cid,content:{...plan.plan,title:'Wrong'}}));
        await expect(tools.publishPlan({plan,expectedCid:plan.cid,confirm:true})).rejects.toMatchObject({code:'cid-mismatch'});
    });
    it('requires confirmation and exact revision, and publishes a parcel layout member like any design',async()=>{
        const {tools,tower,layout,publishDesign}=fixture();const plan=await tools.draftPlan({title:'Layout',designs:[tower,layout],view});
        await expect(tools.publishPlan({plan,expectedCid:plan.cid,confirm:false})).rejects.toMatchObject({code:'confirmation-required'});
        await expect(tools.publishPlan({plan,expectedCid:tower.cid,confirm:true})).rejects.toMatchObject({code:'plan-revision-mismatch'});
        expect(publishDesign).not.toHaveBeenCalled();
        await tools.publishPlan({plan,expectedCid:plan.cid,confirm:true}).catch(()=>null);
        expect(publishDesign).toHaveBeenCalledWith({design:layout.content,parcelSourceId:layout.parcelSourceId||null,expectedCid:layout.cid,confirm:true});
    });
    it('schedules construction windows that follow revised designs and open previews at a month',async()=>{
        const {tools,tower,park,other}=fixture();
        const plan=await tools.draftPlan({title:'Phased',designs:[tower,park],view,schedule:{[tower.cid]:{start:'2027-03',end:'2028-10'}},when:'2027-06'});
        expect(plan.plan.schedule).toEqual({[tower.cid]:{start:'2027-03',end:'2028-10'}});
        expect(plan.draftArtifact.when).toBe('2027-06');
        const simulated=await tools.getPlan({plan,buildout:'seed-1',when:'2027-02'});
        expect(simulated.draftArtifact).toMatchObject({when:'2027-02',buildout:'seed-1'});
        const unscheduled=await tools.draftPlan({title:'Phased',designs:[tower,park],view});
        expect(unscheduled.plan).not.toHaveProperty('schedule');expect(unscheduled.cid).not.toBe(plan.cid);
        const inventory=await tools.inspectPlan({plan,filter:{kind:'design'}});
        expect(inventory.schedule).toEqual(plan.plan.schedule);
        expect(inventory.items.find(item=>item.designCid===tower.cid).construction).toEqual({start:'2027-03',end:'2028-10'});
        expect(inventory.items.find(item=>item.designCid===park.cid).construction).toBeNull();
        // The tower's window follows its revision; the park gets one by ref; a removed member's window goes.
        const next=await tools.editPlan({plan,expectedCid:plan.cid,operations:[
            {type:'modify',ref:`building:${tower.cid}:0`,changes:[{type:'set_floors',value:3}]},{type:'add',design:other}],
            schedule:{[`design:${park.cid}`]:{start:'2029-01',end:'2029-06'},[other.cid]:{start:'2030-01',end:'2030-02'}}});
        const revised=next.designs.find(row=>row.content.title==='Tower').cid;
        expect(next.plan.schedule).toEqual({[revised]:{start:'2027-03',end:'2028-10'},[park.cid]:{start:'2029-01',end:'2029-06'},[other.cid]:{start:'2030-01',end:'2030-02'}});
        const cleared=await tools.editPlan({plan:next,expectedCid:next.cid,operations:[{type:'remove',ref:`design:${other.cid}`}],schedule:{[park.cid]:null}});
        expect(cleared.plan.schedule).toEqual({[revised]:{start:'2027-03',end:'2028-10'}});
        await expect(tools.editPlan({plan:cleared,expectedCid:cleared.cid,schedule:{[other.cid]:{start:'2030-01',end:'2030-02'}}})).rejects.toMatchObject({code:'schedule-member-not-found'});
        await expect(tools.editPlan({plan:cleared,expectedCid:cleared.cid,schedule:{[park.cid]:{start:'2030-05',end:'2030-01'}}})).rejects.toMatchObject({code:'invalid-plan'});
    });
    it('supports codes-only edits and exposes claimed street codes in inspectPlan',async()=>{
        const {tools,tower}=fixture();
        const plan=await tools.draftPlan({title:'Street plan',designs:[tower],view});
        const codes=[{id:'gb-strong-suburbs-street-code',version:'2021'}];
        const claimed=await tools.editPlan({plan,expectedCid:plan.cid,operations:[],codes});
        expect(claimed.plan.codes).toEqual(codes);
        const inspected=await tools.inspectPlan({plan:claimed});
        expect(inspected.codes).toEqual(codes);
        const cleared=await tools.editPlan({plan:claimed,expectedCid:claimed.cid,operations:[],codes:null});
        expect(cleared.plan.codes).toBeUndefined();
    });
});
