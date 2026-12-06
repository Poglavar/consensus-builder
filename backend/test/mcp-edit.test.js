import { describe, expect, it } from 'vitest';
import { createTestPreviewLinks as createPreviewLinks } from './helpers/mcp-preview-store.js';
import { appTurf as turf, intentDesign } from '../agents/mcp-geometry.js';
import { editedDesign, patchDocument } from '../agents/mcp-edit.js';
import { cidOfObject } from '../cid.js';
import { validateDesignContent } from '../routes/designs.js';
const site = { type:'Polygon', coordinates:[[[-0.1,51.5],[-0.098,51.5],[-0.098,51.502],[-0.1,51.502],[-0.1,51.5]]] };
const common = { site, city:'london', title:'Test design', authoredAt:'2026-10-24T00:00:00.000Z' };
const make = (kind, extra={}) => intentDesign.build({ ...common, kind, ...extra }, { turf });
const edit = (design, edits) => editedDesign(design, cidOfObject(design), edits);

describe('granular authored editing', () => {
    it('changes one height, keeps floor count consistent, preserves the source and round-trips the exact private artifact', async () => {
        const design=make('building',{floors:12,coverage:.2}), before=structuredClone(design);
        design.geometry.buildings.push(structuredClone(design.geometry.buildings[0]));
        const next=edit(design,[{op:'replace',path:'/geometry/buildings/0/properties/height',value:18}]);
        expect(next.geometry.buildings[0].properties).toMatchObject({height:18,floors:6});
        expect(next.geometry.buildings[1]).toEqual(before.geometry.buildings[0]);
        expect(design.geometry.buildings[0].properties.height).toBe(36);
        expect(next.origin.cid).toBe(cidOfObject(design));
        const store=createPreviewLinks({origin:'https://mcp.example',appOrigin:'https://app.example'});
        const preview=store.create({design:next});
        expect((await store.resolve(preview.draftRef)).design).toEqual(next);
        expect(validateDesignContent(next).ok).toBe(true);
    });
    it('copies, transforms and removes individual buildings without copying the whole record through the client', () => {
        const design=make('building',{floors:4,coverage:.05});
        const next=edit(design,[{op:'copy',from:'/geometry/buildings/0',path:'/geometry/buildings/-'},
            {op:'transform',path:'/geometry/buildings/1/geometry',eastM:30,degrees:30},
            {op:'replace',path:'/geometry/buildings/1/properties/floors',value:3}]);
        expect(next.geometry.buildings).toHaveLength(2);
        expect(next.geometry.buildings[0]).toEqual(design.geometry.buildings[0]);
        expect(turf.centroid(next.geometry.buildings[1]).geometry.coordinates[0]).toBeGreaterThan(turf.centroid(design.geometry.buildings[0]).geometry.coordinates[0]);
        expect(next.geometry.buildings[1].properties).toMatchObject({floors:3,height:9});
        expect(turf.area(next.geometry.buildings[1])).toBeCloseTo(turf.area(design.geometry.buildings[0]),1);
        expect(edit(next,[{op:'remove',path:'/geometry/buildings/0'}]).geometry.buildings).toHaveLength(1);
    });
    it('moves only a freeform footprint while retaining ground and furniture, and edits land take independently', () => {
        const design=make('building',{floors:4,coverage:.05});
        const body=design.geometry.buildings[0];
        design.geometry.groundBoundary=turf.feature(structuredClone(site));
        design.geometry.surroundings={treatment:'green',polygon:turf.difference(turf.feature(site),body).geometry,
            decorationDesign:{trees:[{coordinate:[-.099,51.501],kind:'broadleaf',heightM:8}]}};
        design.geometry.landTake={geometry:structuredClone(body.geometry)};
        const before=structuredClone(design);
        const next=edit(design,[{op:'transform',path:'/geometry/buildings/0/geometry',eastM:5},
            {op:'replace',path:'/geometry/landTake/geometry',value:structuredClone(site)}]);
        expect(next.geometry.buildings[0].geometry).not.toEqual(body.geometry);
        expect(next.geometry.groundBoundary).toEqual(design.geometry.groundBoundary);
        expect(next.geometry.surroundings.decorationDesign).toEqual(design.geometry.surroundings.decorationDesign);
        expect(turf.bbox(next.geometry.surroundings.polygon)).toEqual(turf.bbox(site));
        expect(next.geometry.landTake.geometry).toEqual(site);
        expect(design).toEqual(before);
    });
    it('takes pavement trees on paved building surroundings and refuses them on green ones', () => {
        const design=make('building',{floors:4,coverage:.05});
        const body=design.geometry.buildings[0];
        design.geometry.groundBoundary=turf.feature(structuredClone(site));
        design.geometry.surroundings={treatment:'paved',polygon:turf.difference(turf.feature(site),body).geometry,
            decorationDesign:{trees:[{coordinate:[-.099,51.501],kind:'broadleaf',heightM:8}]}};
        const pitted=edit(design,[{op:'add',path:'/geometry/surroundings/decorationDesign/trees/0/pit',value:'grille'},
            {op:'replace',path:'/geometry/surroundings/decorationDesign/trees/0/heightM',value:9}]);
        expect(pitted.geometry.surroundings.decorationDesign.trees[0]).toEqual({coordinate:[-.099,51.501],kind:'broadleaf',heightM:9,pit:'grille'});
        expect(()=>edit(pitted,[{op:'replace',path:'/geometry/surroundings/treatment',value:'green'}])).toThrow(expect.objectContaining({code:'invalid-tree'}));
        const green=edit(pitted,[{op:'replace',path:'/geometry/surroundings/treatment',value:'green'},
            {op:'remove',path:'/geometry/surroundings/decorationDesign/trees/0/pit'}]);
        expect(green.geometry.surroundings.decorationDesign.trees[0]).not.toHaveProperty('pit');
    });
    it('a footprint-only land-take edit removes surrounding ground and furniture', () => {
        const design=make('building',{floors:4,coverage:.05});
        const body=design.geometry.buildings[0];
        design.geometry.landTake=turf.feature(structuredClone(site));
        design.geometry.groundBoundary=turf.feature(structuredClone(site));
        design.geometry.surroundings={treatment:'green',polygon:turf.difference(turf.feature(site),body).geometry,
            decorationDesign:{trees:[{coordinate:[-.099,51.501],kind:'broadleaf',heightM:8}]}};
        const before=structuredClone(design);
        const next=edit(design,[{op:'replace',path:'/geometry/landTake',value:body}]);
        expect(next.geometry.surroundings).toBeNull();
        expect(next.geometry.buildings).toEqual(design.geometry.buildings);
        expect(next.geometry.landTake).toEqual(body);
        expect(design).toEqual(before);
        expect(validateDesignContent(next).ok).toBe(true);
    });
    it('moves a building off its former whole parcel through the same reviewed land contract', () => {
        const design=make('building',{floors:4,coverage:.05});
        const body=design.geometry.buildings[0], before=structuredClone(design);
        design.geometry.landTake=turf.feature(structuredClone(site));
        design.geometry.groundBoundary=turf.feature(structuredClone(site));
        design.geometry.surroundings={treatment:'paved',polygon:turf.difference(turf.feature(site),body).geometry,
            decorationDesign:{trees:[{coordinate:[-.099,51.501],kind:'broadleaf',heightM:8}]}};
        const original=structuredClone(design);
        const moved=structuredClone(body);
        moved.geometry.coordinates=moved.geometry.coordinates.map(ring=>ring.map(([x,y])=>[x+.01,y]));
        const next=edit(design,[
            {op:'replace',path:'/geometry/buildings/0/geometry',value:moved.geometry},
            {op:'replace',path:'/geometry/landTake',value:moved},
            {op:'replace',path:'/site',value:moved.geometry}
        ]);
        expect(next.geometry.surroundings).toBeNull();
        expect(turf.intersect(turf.feature(next.site),turf.feature(before.site))).toBeNull();
        expect(validateDesignContent(next).ok).toBe(true);
        expect(design).toEqual(original);
    });
    it('reshapes a park or square, updates its land and removes furniture outside the new boundary', () => {
        for (const spaceKind of ['park','square']) {
            const design=make('space',{spaceKind,treeCount:0});
            design.structureProposal.decorationDesign={version:3,trees:[],benches:[
                {coordinate:[-.0998,51.5002],bearing:0},{coordinate:[-.0982,51.5018],bearing:90}]};
            const before=structuredClone(design);
            const geometry={type:'Polygon',coordinates:[[[-.1,51.5],[-.099,51.5],[-.099,51.501],[-.1,51.501],[-.1,51.5]]]};
            const next=edit(design,[{op:'replace',path:'/structureProposal/geometry',value:geometry}]);
            expect(next.site).toEqual(geometry);
            expect(next.structureProposal.decorationDesign.benches).toEqual([before.structureProposal.decorationDesign.benches[0]]);
            expect(design).toEqual(before);
            expect(validateDesignContent(next).ok).toBe(true);
        }
    });
    it('matches coordinate editing of space vertices and object properties through granular patches', () => {
        for (const spaceKind of ['park', 'square', 'lake']) {
            const design = make('space', { spaceKind, treeCount: 0 }), before = structuredClone(design);
            const next = edit(design, [{ op: 'replace', path: '/structureProposal/geometry/coordinates/0/1', value: [-.0982,51.5] }]);
            expect(next.structureProposal.geometry.coordinates[0][1]).toEqual([-.0982,51.5]);
            expect(next.site).toEqual(next.structureProposal.geometry);
            expect(() => edit(design, [{ op: 'replace', path: '/structureProposal/geometry/coordinates/0/1', value: [null,51.5] }])).toThrow();
            expect(design).toEqual(before);
        }
        const design = make('space', { spaceKind: 'park', treeCount: 1 }), before = structuredClone(design);
        const next = edit(design, [
            { op: 'replace', path: '/structureProposal/decorationDesign/trees/0/coordinate', value: [-.099,51.501] },
            { op: 'replace', path: '/structureProposal/decorationDesign/trees/0/kind', value: 'columnar' },
            { op: 'replace', path: '/structureProposal/decorationDesign/trees/0/heightM', value: 12 }
        ]);
        expect(next.structureProposal.decorationDesign.trees[0]).toEqual({ coordinate: [-.099,51.501], kind: 'columnar', heightM: 12 });
        expect(design).toEqual(before);
    });
    it('rejects stale revisions, failed tests, invalid pointers and prototype pollution atomically', () => {
        const design=make('building',{floors:4}), before=structuredClone(design);
        expect(()=>editedDesign(design,cidOfObject({wrong:true}),[{op:'replace',path:'/title',value:'Changed'}])).toThrow(/revision/);
        expect(()=>edit(design,[{op:'replace',path:'/title',value:'Changed'},{op:'test',path:'/title',value:'Other'}])).toThrow(/test/);
        for(const path of ['/__proto__/polluted','/geometry/constructor/prototype','/schema','/origin','/authoredAt']) expect(()=>edit(design,[{op:'add',path,value:'bad'}])).toThrow();
        expect(()=>edit(design,[{op:'remove',path:'/geometry/buildings/4'}])).toThrow(/index/i);
        expect(design).toEqual(before); expect({}.polluted).toBeUndefined();
        expect(patchDocument({ value:{ a:1,b:2 } },[{op:'test',path:'/value',value:{b:2,a:1}}])).toEqual({value:{a:1,b:2}});
    });
    it('edits arbitrary authored properties and names containing JSON Pointer escapes', () => {
        const design=make('building',{floors:4});
        const next=edit(design,[{op:'add',path:'/geometry/buildings/0/properties/facade~1finish',value:'brick'},
            {op:'add',path:'/geometry/buildings/0/properties/roof',value:{material:'tile',color:'#995544'}},
            {op:'replace',path:'/title',value:'Courtyard homes'}]);
        expect(next.geometry.buildings[0].properties['facade/finish']).toBe('brick');
        expect(next.geometry.buildings[0].properties.roof.material).toBe('tile'); expect(next.title).toBe('Courtyard homes');
    });
    it('updates canonical road nodes and rebuilds their footprint/site', () => {
        const design=make('road',{points:[[-.1,51.5],[-.099,51.5]],preset:'1+1'});
        const next=edit(design,[{op:'replace',path:'/roadProposal/definition/osm/elements/1/lat',value:51.5002}]);
        expect(next.site).not.toEqual(design.site);
        expect(next.site).toEqual(next.roadProposal.definition.polygon);
        expect(next.roadProposal.definition.osm.elements.find(e=>e.type==='node'&&e.id===-2).lat).toBe(51.5002);
        expect(()=>edit(design,[{op:'remove',path:'/roadProposal/definition/osm/elements/0'}])).toThrow(/nodes/);
        expect(()=>edit(design,[{op:'transform',path:'/roadProposal/definition/polygon',eastM:1}])).toThrow(/derived/);
    });
    it('prepares a new construction frame when canonical road nodes move to another city', () => {
        const design=make('road',{points:[[-.1,51.5],[-.099,51.5]],preset:'1+1'}), before=structuredClone(design);
        const next=edit(design,[
            {op:'replace',path:'/roadProposal/definition/osm/elements/0/lon',value:78.474},
            {op:'replace',path:'/roadProposal/definition/osm/elements/0/lat',value:17.36},
            {op:'replace',path:'/roadProposal/definition/osm/elements/1/lon',value:78.475},
            {op:'replace',path:'/roadProposal/definition/osm/elements/1/lat',value:17.361}
        ]);
        expect(next.roadProposal.definition.constructionFrame.anchor).toEqual([78.4745,17.3605]);
        expect(next.site).toEqual(next.roadProposal.definition.polygon);
        expect(validateDesignContent(next).ok).toBe(true);
        expect(next.origin.cid).toBe(cidOfObject(design));
        expect(design).toEqual(before);
    });
    it('patches park trees, paths and furniture while preserving other authored decorations', () => {
        const design=make('space',{spaceKind:'park',treeCount:5}), saved=structuredClone(design.structureProposal.decorationDesign);
        const next=edit(design,[{op:'copy',from:'/structureProposal/decorationDesign/trees/0',path:'/structureProposal/decorationDesign/trees/-'},
            {op:'transform',path:'/structureProposal/decorationDesign/trees/5/coordinate',eastM:5},
            {op:'add',path:'/structureProposal/decorationDesign/benches/-',value:{coordinate:[-.099,51.501],bearing:90}},
            {op:'add',path:'/structureProposal/decorationDesign/paths/-',value:[[-.0995,51.5005],[-.0985,51.5015]]}]);
        expect(next.structureProposal.decorationDesign.trees.slice(0,5)).toEqual(saved.trees);
        expect(next.structureProposal.decorationDesign.trees).toHaveLength(6);
        expect(next.structureProposal.decorationDesign.benches).toHaveLength(1);
        expect(next.structureProposal.decorationDesign.paths).toHaveLength(1);
        expect(()=>edit(design,[{op:'add',path:'/structureProposal/decorations',value:{trees:[]}}])).toThrow(/runtime|noncanonical/);
    });
    it('makes a tree taller and puts a square tree in a pit like the editor, refusing pits outside squares', () => {
        const square=make('space',{spaceKind:'square'});
        const tree={coordinate:[-.0995,51.5005],kind:'broadleaf',heightM:9,pit:'grille'};
        const next=edit(square,[{op:'add',path:'/structureProposal/decorationDesign',value:{version:2,trees:[tree]}}]);
        expect(next.structureProposal.decorationDesign.trees).toEqual([tree]);
        const taller=edit(next,[{op:'replace',path:'/structureProposal/decorationDesign/trees/0/heightM',value:10},
            {op:'replace',path:'/structureProposal/decorationDesign/trees/0/pit',value:'grass'}]);
        expect(taller.structureProposal.decorationDesign.trees[0]).toEqual({...tree,heightM:10,pit:'grass'});
        expect(validateDesignContent(taller).ok).toBe(true);
        expect(()=>edit(next,[{op:'replace',path:'/structureProposal/decorationDesign/trees/0/pit',value:'cobbles'}])).toThrow(expect.objectContaining({code:'invalid-tree'}));
        expect(()=>edit(next,[{op:'replace',path:'/structureProposal/decorationDesign/trees/0/heightM',value:15}])).toThrow(expect.objectContaining({code:'invalid-tree'}));
        const park=make('space',{spaceKind:'park',treeCount:0});
        expect(()=>edit(park,[{op:'add',path:'/structureProposal/decorationDesign/trees/-',value:tree}])).toThrow(expect.objectContaining({code:'invalid-tree'}));
    });
    it('normalizes square/park furniture models and lamps like the site and refuses kinds the structure lacks', () => {
        const square=make('space',{spaceKind:'square'}), url='https://api.example/uploads/models/statue.glb';
        const next=edit(square,[{op:'add',path:'/structureProposal/decorationDesign',value:{version:2,benches:[],
            lamps:[{coordinate:[-.0995,51.5005],bearing:370},{coordinate:[-.0985,51.5015]}],
            models:{statue:{url,name:`  ${'s'.repeat(130)}  `},fountain:{url}}}}]);
        expect(next.structureProposal.decorationDesign.lamps).toEqual([{coordinate:[-.0995,51.5005],bearing:10},{coordinate:[-.0985,51.5015],bearing:0}]);
        expect(next.structureProposal.decorationDesign.models).toEqual({statue:{url,name:'s'.repeat(120)},fountain:{url}});
        expect(validateDesignContent(next).ok).toBe(true);
        expect(edit(next,[{op:'replace',path:'/structureProposal/decorationDesign/models',value:{}}]).structureProposal.decorationDesign).not.toHaveProperty('models');
        const park=make('space',{spaceKind:'park',treeCount:0}), lake=make('space',{spaceKind:'lake'});
        expect(()=>edit(park,[{op:'add',path:'/structureProposal/decorationDesign/models',value:{statue:{url}}}])).toThrow(expect.objectContaining({code:'furniture-kind-not-allowed'}));
        // Market stalls are park furniture too: a stall model, coloured canopies, and bare coordinates.
        const stalls=edit(park,[{op:'add',path:'/structureProposal/decorationDesign/models',value:{stall:{url}}},
            {op:'add',path:'/structureProposal/decorationDesign/stalls',value:[{coordinate:[-.0995,51.5005],bearing:-45,color:' #D64545 '},
                {coordinate:[-.0994,51.5005],color:'red'},[-.0993,51.5005]]}]).structureProposal.decorationDesign;
        expect(stalls.models).toEqual({stall:{url}});
        expect(stalls.stalls).toEqual([{coordinate:[-.0995,51.5005],bearing:315,color:'#d64545'},{coordinate:[-.0994,51.5005],bearing:0},{coordinate:[-.0993,51.5005],bearing:0}]);
        expect(()=>edit(park,[{op:'add',path:'/structureProposal/decorationDesign/stalls',value:[{coordinate:[-.0995,951.5],bearing:0}]}])).toThrow(expect.objectContaining({code:'invalid-decoration'}));
        expect(()=>edit(park,[{op:'add',path:'/structureProposal/decorationDesign/stalls',value:[{bearing:0}]}])).toThrow(expect.objectContaining({code:'invalid-decoration'}));
        expect(()=>edit(lake,[{op:'add',path:'/structureProposal/decorationDesign',value:{stalls:[[-.0995,51.5005]]}}])).toThrow(expect.objectContaining({code:'furniture-kind-not-allowed'}));
        expect(()=>edit(lake,[{op:'add',path:'/structureProposal/decorationDesign',value:{lamps:[{coordinate:[-.0995,51.5005],bearing:0}]}}])).toThrow(expect.objectContaining({code:'furniture-kind-not-allowed'}));
        expect(()=>edit(park,[{op:'add',path:'/structureProposal/decorationDesign/models',value:{bench:{name:'No asset'}}}])).toThrow(expect.objectContaining({code:'invalid-decoration'}));
        expect(()=>edit(park,[{op:'add',path:'/structureProposal/decorationDesign/lamps',value:[{bearing:0}]}])).toThrow(expect.objectContaining({code:'invalid-decoration'}));
        expect(()=>edit(park,[{op:'add',path:'/structureProposal/decorationDesign/lamps',value:{coordinate:[-.0995,51.5005]}}])).toThrow(expect.objectContaining({code:'invalid-decoration'}));
    });
    it('fences a park and its play area, adds play equipment, and refuses fences without gates or outside the park', () => {
        const park=make('space',{spaceKind:'park',treeCount:0});
        const [w,s,e,n]=turf.bbox(park.structureProposal.geometry), x=t=>w+(e-w)*t, y=t=>s+(n-s)*t;
        const ring=[[x(.3),y(.3)],[x(.6),y(.3)],[x(.6),y(.6)],[x(.3),y(.6)],[x(.3),y(.3)]];
        const outline=park.structureProposal.geometry.coordinates[0];
        const parkGate=[(outline[0][0]+outline[1][0])/2,(outline[0][1]+outline[1][1])/2];
        const next=edit(park,[
            {op:'add',path:'/structureProposal/decorationDesign/enclosures',value:[{fence:'plinth',use:'none',gates:[parkGate]},{fence:'mesh',use:'play',gates:[[x(.45),y(.3)]],ring}]},
            {op:'add',path:'/structureProposal/decorationDesign/swings',value:[{coordinate:[x(.4),y(.4)],bearing:370}]},
            {op:'add',path:'/structureProposal/decorationDesign/slides',value:[[x(.5),y(.5)]]}]).structureProposal.decorationDesign;
        expect(next.enclosures).toEqual([{fence:'plinth',use:'none',gates:[parkGate]},{fence:'mesh',use:'play',gates:[[x(.45),y(.3)]],ring}]);
        expect(next.swings).toEqual([{coordinate:[x(.4),y(.4)],bearing:10}]);
        expect(next.slides).toEqual([{coordinate:[x(.5),y(.5)],bearing:0}]);
        const play=(change)=>[{op:'add',path:'/structureProposal/decorationDesign/enclosures',value:[{fence:'mesh',use:'play',gates:[[x(.45),y(.3)]],ring,...change}]}];
        expect(()=>edit(park,play({gates:[]}))).toThrow(expect.objectContaining({code:'enclosure-gate-missing'}));
        expect(()=>edit(park,play({gates:[[x(.45),y(.45)]]}))).toThrow(expect.objectContaining({code:'enclosure-gate-off-fence'}));
        expect(()=>edit(park,play({fence:'hedge'}))).toThrow(expect.objectContaining({code:'enclosure-fence'}));
        expect(()=>edit(park,play({use:'tennis'}))).toThrow(expect.objectContaining({code:'enclosure-use'}));
        const outside=[[x(.8),y(.8)],[x(1.2),y(.8)],[x(1.2),y(1.2)],[x(.8),y(1.2)],[x(.8),y(.8)]];
        expect(()=>edit(park,play({ring:outside,gates:[[x(1),y(.8)]]}))).toThrow(expect.objectContaining({code:'enclosure-outside'}));
        const square=make('space',{spaceKind:'square'});
        expect(()=>edit(square,[{op:'add',path:'/structureProposal/decorationDesign',value:{version:2,enclosures:[]}}])).toThrow(expect.objectContaining({code:'furniture-kind-not-allowed'}));
        expect(()=>edit(square,[{op:'add',path:'/structureProposal/decorationDesign',value:{version:2,swings:[[x(.5),y(.5)]]}}])).toThrow(expect.objectContaining({code:'furniture-kind-not-allowed'}));
    });
    it('moves a shared plot boundary with granular vertex edits and rejects gaps or overlap', () => {
        const design=make('parcel-layout',{algorithm:'equal',count:2});
        const shifted=structuredClone(design.parcelLayout.plots);
        // Move a shared interior longitude on both plots, leaving the outer site boundary intact.
        const all=shifted.flatMap(p=>p.geometry.coordinates.flat());
        const interior=all.find(p=>p[0]>-.1+1e-7&&p[0]<-.098-1e-7);
        expect(interior).toBeDefined();
        const x=interior[0];for(const p of all)if(Math.abs(p[0]-x)<1e-10)p[0]+=0.00005;
        const next=edit(design,[{op:'replace',path:'/parcelLayout/plots',value:shifted}]);
        expect(next.parcelLayout.plots).toEqual(shifted);
        expect(()=>edit(design,[{op:'remove',path:'/parcelLayout/plots/0'}])).toThrow(/uncovered|cover|pool/i);
    });
    it('marks a layout plot as street land and back, as the editor\'s Street land column does, and refuses any other use', () => {
        const design=make('parcel-layout',{algorithm:'equal',count:2});
        const street=edit(design,[{op:'add',path:'/parcelLayout/plots/1/use',value:'street'}]);
        expect(street.parcelLayout.plots.map(p=>p.use||null)).toEqual([null,'street']);
        const back=edit(street,[{op:'remove',path:'/parcelLayout/plots/1/use'}]);
        expect(back.parcelLayout.plots[1]).not.toHaveProperty('use');
        expect(()=>edit(design,[{op:'add',path:'/parcelLayout/plots/0/use',value:'park'}])).toThrow(/building plot or street land/);
    });
    it('refuses malformed polygons and silently stale coupled geometry', () => {
        const design=make('building',{floors:4});
        expect(()=>edit(design,[{op:'replace',path:'/geometry/buildings/0/geometry/coordinates/0/1',value:[NaN,51]}])).toThrow();
        expect(()=>edit(design,[{op:'add',path:'/geometry/buildings/0/properties/minFootprint',value:{type:'Polygon',coordinates:[]}}])).toThrow();
        expect(()=>edit(design,[{op:'add',path:'/buildingProposal/parameters/width',value:30}])).toThrow(/geometry/);
        design.geometry.ruleMassing={...structuredClone(design.geometry.buildings[0]),properties:{massing:true}};
        expect(()=>edit(design,[{op:'transform',path:'/geometry/buildings/0/geometry',degrees:10}])).toThrow(/ruleMassing/);
    });
    it('cuts and buffers polygons using existing geometry rather than invented coordinates', () => {
        const design=make('building',{floors:4,coverage:.1});
        const next=edit(design,[{op:'copy',from:'/site',path:'/geometry/landTake'},{op:'difference',path:'/geometry/landTake',from:'/geometry/buildings/0/geometry'}]);
        expect(turf.area(turf.feature(next.geometry.landTake))).toBeCloseTo(turf.area(turf.feature(site))-turf.area(design.geometry.buildings[0]),2);
        expect(edit(design,[{op:'buffer',path:'/geometry/buildings/0/geometry',metres:1}]).geometry.buildings[0].geometry).not.toEqual(design.geometry.buildings[0].geometry);
    });
    it('refuses missing drawings and mismatched goals instead of returning an invisible design', () => {
        const road=make('road',{points:[[-.1,51.5],[-.099,51.5]],preset:'1+1'});
        for (const path of ['/roadProposal/definition','/roadProposal/definition/osm']) expect(()=>edit(road,[{op:'remove',path}])).toThrow(/canonical/);
        const park=make('space',{spaceKind:'park'});
        expect(()=>edit(park,[{op:'remove',path:'/structureProposal/geometry'}])).toThrow(/geometry/);
        expect(()=>edit(park,[{op:'replace',path:'/goal',value:'single'}])).toThrow(/buildingProposal/);
        expect(()=>edit(park,[{op:'replace',path:'/goal',value:'unknown'}])).toThrow(/supported/);
    });
    it('keeps rule edits, rendered dimensions and provenance in agreement', () => {
        const row=make('urban-rule',{rule:{typology:'row',floors:3}});
        const next=edit(row,[{op:'replace',path:'/buildingProposal/parameters/rule/maxHeightM',value:15}]);
        const p=next.geometry.buildings[0].properties;
        expect(p).toMatchObject({height:15,floors:5,urbanRule:{maxHeightM:15,minHeightM:15}});
        expect(p.ruleProvenance.definition).toEqual(p.urbanRule);
        expect(next.buildingProposal.parameters.rule).toEqual(p.urbanRule);
        const shorter=edit(next,[{op:'replace',path:'/geometry/buildings/0/properties/urbanRule/maxHeightM',value:6}]);
        expect(shorter.geometry.buildings[0].properties).toMatchObject({height:6,floors:2});
        expect(shorter.buildingProposal.parameters.rule.maxHeightM).toBe(6);
        expect(()=>edit(row,[{op:'replace',path:'/buildingProposal/parameters/rule/minPlotAreaM2',value:500}])).toThrow(/geometry/);
    });
    it('edits geometry-free urban rules and as-is or ownership-transfer records without requiring a building drawing', () => {
        const rule = make('urban-rule', { rule: { typology: 'block', floors: 4, depthM: 10 } });
        expect(rule.geometry).toBeNull();
        const revisedRule = edit(rule, [
            { op: 'replace', path: '/buildingProposal/parameters/floors', value: 5 },
            { op: 'replace', path: '/buildingProposal/parameters/depthM', value: 12 }
        ]);
        expect(revisedRule.buildingProposal.parameters).toMatchObject({ floors: 5, depthM: 12 });
        expect(revisedRule.geometry).toBeNull();

        const shiftedSite = { type: 'Polygon', coordinates: [[[-0.09,51.5],[-0.088,51.5],[-0.088,51.502],[-0.09,51.502],[-0.09,51.5]]] };
        for (const goal of ['as-is', 'ownership-transfer']) {
            const design = { ...make('urban-rule', { rule: { typology: 'block', floors: 4 } }), goal };
            const updated = edit(design, [
                { op: 'replace', path: '/title', value: `${goal} update` },
                { op: 'replace', path: '/site', value: shiftedSite }
            ]);
            expect(updated).toMatchObject({ goal, title: `${goal} update`, site: shiftedSite });
            expect(updated.geometry).toBeNull();
        }
    });
    it('refuses tree looks the renderer would silently replace or clamp', () => {
        const park=make('space',{spaceKind:'park',treeCount:2});
        expect(()=>edit(park,[{op:'replace',path:'/structureProposal/decorationDesign/trees/0/kind',value:'unknown'}])).toThrow(/tree/);
        expect(()=>edit(park,[{op:'replace',path:'/structureProposal/decorationDesign/trees/0/heightM',value:500}])).toThrow(/heightM/);
        const next=edit(park,[{op:'replace',path:'/structureProposal/decorationDesign/trees/0/kind',value:'conifer'}, {op:'replace',path:'/structureProposal/decorationDesign/trees/0/heightM',value:12}]);
        expect(next.structureProposal.decorationDesign.trees[0]).toMatchObject({kind:'conifer',heightM:12});
    });
});

describe('small authoring conveniences use real stored geometry',()=>{
    it('keeps floors and height synchronized and rotates one footprint',()=>{
        const design=make('building',{floors:12,coverage:.1});
        const next=intentDesign.modify(design,[{type:'set_floors',value:3},{type:'rotate',degrees:20}],{turf});
        expect(next.geometry.buildings[0].properties).toMatchObject({floors:3,height:9});
        expect(next.geometry.buildings[0].geometry).not.toEqual(design.geometry.buildings[0].geometry);
    });
    it('adds exactly the requested trees while retaining existing planting',()=>{
        const design=make('space',{spaceKind:'park',treeCount:5});
        const next=intentDesign.modify(design,[{type:'add_trees',count:20}],{turf});
        expect(next.structureProposal.decorationDesign.trees).toHaveLength(25);
        expect(next.structureProposal.decorationDesign.trees.slice(0,5)).toEqual(design.structureProposal.decorationDesign.trees);
    });
    it('drafts visible three-storey row envelopes through the shared rule renderer',()=>{
        const design=make('urban-rule',{rule:{typology:'row',floors:3}});
        expect(design.goal).toBe('row'); expect(design.geometry.buildings).toHaveLength(1);
        expect(design.geometry.buildings[0].properties).toMatchObject({floors:3,height:9,urbanRule:{kind:'exact',typology:'row',maxHeightM:9}});
        expect(validateDesignContent(design).ok).toBe(true);
    });
});
