// Characterize mesh batching, hole forwarding, floor transforms and owned resource disposal.
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url), renderer=require('../../frontend/js/three-floor-plans.js');

class Object3D {
    constructor(){ this.children=[];this.position={z:0};this.scale={z:1};this.userData={};this.visible=true;this.isLight=false; }
    add(child){ this.children.push(child); }
    remove(child){ this.children=this.children.filter(c=>c!==child); }
    traverse(visit){ visit(this);this.children.forEach(c=>c.traverse(visit)); }
}
class Geometry {
    constructor(){ this.attributes={};this.disposeCount=0; }
    setAttribute(name,attribute){ this.attributes[name]=attribute; }
    dispose(){ this.disposeCount++; }
}
class Attribute {
    constructor(array){ this.array=new Float32Array(array);this.count=array.length/3; }
}
class Shape {
    constructor(points){ this.points=points;this.holes=[]; }
}
class Vector2 { constructor(x,y){ this.x=x;this.y=y; } }
class Extrusion extends Geometry {
    static sources=[];
    constructor(shape,options){
        super();this.shape=shape;Extrusion.sources.push(this);
        this.setAttribute('position',new Attribute(shape.points.flatMap(p=>[p.x,p.y,0,p.x,p.y,options.depth])));
        this.setAttribute('normal',new Attribute(shape.points.flatMap(()=>[0,0,-1,0,0,1])));
    }
    translate(x,y,z){
        const p=this.attributes.position.array;
        for(let i=0;i<p.length;i+=3){ p[i]+=x;p[i+1]+=y;p[i+2]+=z; }
    }
}
class Material {
    constructor(options){ Object.assign(this,options);this.disposeCount=0; }
    clone(){ return new Material(this); }
    dispose(){ this.disposeCount++; }
}
class Mesh extends Object3D { constructor(geometry,material){super();this.geometry=geometry;this.material=material;} }
const THREE={Group:Object3D,Shape,Path:Shape,Vector2,ExtrudeGeometry:Extrusion,BufferGeometry:Geometry,Float32BufferAttribute:Attribute,Mesh,MeshPhongMaterial:Material,DoubleSide:2};
const square=[[[0,0],[4,0],[4,4],[0,4]]],hole=[[1,1],[2,1],[2,2],[1,2]];
const feature={properties:{proposalId:'proposal',parcelId:'parcel',name:'House',floorPlans:{registration:{corners:[[0,0],[1,0],[1,1],[0,1]],accuracy:'approximate',maxEdgeResidualM:.1}}}};
const parts=[
    {kind:'wall',rings:square,baseM:0,heightM:2.8},
    {kind:'wall',rings:square,baseM:2.1,heightM:.7},
    {kind:'slab',rings:[...square,hole],baseM:-.2,heightM:.2},
    {kind:'glass',rings:square,baseM:.9,heightM:1.4}
];
const api={buildFloorPlanGeometry:()=>[
    {id:'a',level:0,elevationM:0,elevationBasis:'documented',layoutId:'x',sourceUrl:'a.pdf',apartmentCount:1,parts},
    {id:'b',level:1,elevationM:3,elevationBasis:'estimated',layoutId:'x',sourceUrl:'b.pdf',apartmentCount:2,parts}
]};
const floorApi=api;
const rendererApi=renderer;
const create=()=>renderer.createBuildingGroup(THREE,feature,()=>[0,0],api);
function indexApi(floors) {
    return { floorPlanIndex: () => ({
        floors: floors.map(({ parts, apartmentRegions, ...floor }) => ({ ...floor,
            heightM: Math.max(...parts.map(part => part.baseM + part.heightM)), triangleCount: parts.length * 12 })),
        geometryOf: id => floors.find(floor => floor.layoutId === id)
    }) };
}

describe('three-floor-plans volumetric adapter',()=>{
    it('indexes every storey, builds only the open layout, and reuses it on identical storeys',async()=>{
        const sceneWork=require('../../frontend/js/three-scene-work.js');
        const floors=[...api.buildFloorPlanGeometry(),{id:'c',level:2,elevationM:6,layoutId:'y',parts:parts.slice(0,1)}];
        let steps=0, pending;
        const work={forEach:(items,visit,options)=>{steps++;return sceneWork.forEach(items,visit,options);},
            onDetailWork: task=>{pending=task;}};
        const group=await renderer.createBuildingGroupCooperative(THREE,feature,()=>[0,0],indexApi(floors),{},work);
        expect(group.userData.availableLevels).toEqual([0,1,2]);
        expect(group.children.every(floor=>floor.children.length===0)).toBe(true);
        expect(steps).toBe(0);
        const open=level=>renderer.setVisibleStoreys(THREE,group,new Set([level]));
        open(1);
        expect(group.userData.visibleStoreys.size).toBe(0);
        await pending;
        open(1);
        const mesh=group.children[1].children[0];
        expect(mesh).toBeDefined();
        open(0);
        expect(group.children[0].children[0]).toBe(mesh);
        expect(group.children[1].children).toHaveLength(0);
        expect(steps).toBe(3);
        open(2);
        await pending;
        open(2);
        expect(group.children[2].children[0]).not.toBe(mesh);
        expect(steps).toBe(4);
        open(1);
        expect(group.children[1].children[0]).toBe(mesh);
        renderer.disposeGroup(group);
        expect(mesh.geometry.disposeCount).toBe(1);
    });
    it('batches by material, forwards holes, retains prism heights, and shares repeated layouts',()=>{
        Extrusion.sources=[];
        const group=create(),first=group.children[0],second=group.children[1];
        expect(group.userData).toMatchObject({floorCount:2,registrationAccuracy:'approximate',maxEdgeResidualM:.1});
        expect(first.children).toHaveLength(3);expect(second.children).toHaveLength(3);
        expect(Extrusion.sources).toHaveLength(4); // Four authored parts, constructed once.
        expect(Extrusion.sources.every(source=>source.disposeCount===1)).toBe(true);
        expect(Extrusion.sources[2].shape.holes[0].points).toEqual(hole.map(p=>new Vector2(...p)));
        const wall=first.children[0].geometry,slab=first.children[1].geometry;
        expect(wall.attributes.position.count).toBe(16); // Both wall parts merged.
        const z=Array.from(slab.attributes.position.array).filter((_,i)=>i%3===2);
        expect(Math.min(...z)).toBeCloseTo(-.2);expect(Math.max(...z)).toBeCloseTo(0);
        expect(first.children.every((mesh,i)=>mesh.geometry===second.children[i].geometry)).toBe(true);
        expect([first.position.z,second.position.z]).toEqual([0,3]);
        expect(second.userData.sourceUrl).toBe('b.pdf');
    });
    it('uses ordinary depth occlusion for solids and transparent, non-writing glass',()=>{
        const meshes=create().children[0].children;
        expect(meshes[0].material).toMatchObject({depthTest:true,depthWrite:true,transparent:false,opacity:1});
        expect(meshes[2].material).toMatchObject({depthTest:true,depthWrite:false,transparent:true,opacity:.4});
    });
    it('cutaway changes visible levels and summaries, then restores all floors',()=>{
        const group=create();renderer.setCutaway(group,0);
        expect(group.children.map(f=>f.visible)).toEqual([true,false]);
        expect(renderer.summarize(group)).toEqual({floors:1,buildings:1,estimatedFloors:0,apartments:1,suggestedBuildings:0});
        renderer.setCutaway(group,null);expect(renderer.summarize(group)).toEqual({floors:2,buildings:1,estimatedFloors:1,apartments:3,suggestedBuildings:0});
        group.visible=false;expect(renderer.summarize(group).floors).toBe(0);
    });
    it('renders a suggested model in the one X-ray palette and counts it as suggested',()=>{
        const suggested={properties:{...feature.properties,floorPlans:{...feature.properties.floorPlans,suggested:true}}};
        const group=renderer.createBuildingGroup(THREE,suggested,()=>[0,0],api);
        const evidence=create();
        expect(group.userData.suggested).toBe(true);
        expect(group.children[0].children[0].material.color).toBe(evidence.children[0].children[0].material.color);
        expect(renderer.summarize(group).suggestedBuildings).toBe(1);
        expect(renderer.summarize(evidence).suggestedBuildings).toBe(0);
    });
    it('disposes shared geometry and materials exactly once',()=>{
        const group=create(),geometries=new Set(),materials=new Set();
        group.traverse(object=>{ if(object.geometry)geometries.add(object.geometry);if(object.material)materials.add(object.material); });
        expect(geometries.size).toBe(3);expect(materials.size).toBe(3);
        renderer.disposeGroup(group);renderer.disposeGroup(group);
        expect(group.children).toHaveLength(0);
        expect([...geometries,...materials].every(resource=>resource.disposeCount===1)).toBe(true);
    });
    it('renders below-ground cutaway without changing prior visibility and restores after errors',()=>{
        const floorGroup=create(), visible=new Object3D(), alreadyHidden=new Object3D(), light=new Object3D();
        alreadyHidden.visible=false; light.isLight=true; const scene={children:[floorGroup,visible,alreadyHidden,light]};
        const calls=[]; const renderer={render:()=>calls.push([visible.visible,alreadyHidden.visible,light.visible])};
        renderer.render(scene,{}); expect(calls[0]).toEqual([true,false,true]);
        renderer.render=()=>{ throw new Error('render failed'); };
        expect(()=>rendererApi.renderCutaway(renderer,scene,{},floorGroup,true)).toThrow('render failed');
        expect(visible.visible).toBe(true); expect(alreadyHidden.visible).toBe(false); expect(light.visible).toBe(true);
        renderer.render=()=>calls.push([visible.visible,alreadyHidden.visible,light.visible]);
        rendererApi.renderCutaway(renderer,scene,{},floorGroup,false);
        expect(calls.at(-1)).toEqual([true,false,true]);
    });
    it('keeps nested objects through a below-ground cutaway, hiding everything beside them and their ancestors',()=>{
        const floorGroup=create(), buildings=new Object3D(), model=new Object3D(), otherBuilding=new Object3D(), ground=new Object3D(), light=new Object3D();
        light.isLight=true; buildings.add(model); buildings.add(otherBuilding); model.parent=buildings; otherBuilding.parent=buildings;
        const scene={children:[floorGroup,buildings,ground,light]}; buildings.parent=scene;
        const seen=[]; const renderer={render:()=>seen.push({floor:floorGroup.visible,buildings:buildings.visible,model:model.visible,other:otherBuilding.visible,ground:ground.visible,light:light.visible})};
        rendererApi.renderCutaway(renderer,scene,{},[floorGroup,model],true);
        expect(seen[0]).toEqual({floor:true,buildings:true,model:true,other:false,ground:false,light:true});
        expect([otherBuilding.visible,ground.visible]).toEqual([true,true]);
    });
    it('temporarily removes only the source shell replaced by the cutaway', () => {
        const selectedShell = new Object3D(), otherShell = new Object3D(), alreadyHidden = new Object3D();
        alreadyHidden.visible = false;
        const scene = { children: [selectedShell, otherShell, alreadyHidden] };
        const draw = () => {
            expect([selectedShell.visible, otherShell.visible, alreadyHidden.visible]).toEqual([false, true, false]);
            throw new Error('draw failed');
        };
        expect(() => rendererApi.renderCutaway({ render: draw }, scene, {}, null, false, new Set([selectedShell, alreadyHidden])))
            .toThrow('draw failed');
        expect([selectedShell.visible, otherShell.visible, alreadyHidden.visible]).toEqual([true, true, false]);
    });
    it('keeps source massing at a distance and draws bands for omitted detailed storeys', () => {
        const geometry = { type: 'Polygon', coordinates: [[[0,0],[1,0],[1,1],[0,0]]] };
        const group = renderer.createBuildingGroup(THREE, { geometry, properties: feature.properties }, (x,y) => [x,y], api,
            { proxyHeightM: 6, proxyMaterial: new Material({ color: 1 }), useSourceShellAtDistance: true });
        const shell = group.children.find(child => child.userData.cbFloorPlanDistantShell);
        const bands = () => group.children.filter(child => child.userData.cbFloorPlanCoarseBand && child.visible);
        renderer.setVisibleStoreys(THREE, group, new Set([1]));
        expect(bands()).toHaveLength(1);
        renderer.setDetailVisibility(group, false);
        expect(shell.visible).toBe(false);
        expect(bands()).toHaveLength(0);
        renderer.disposeGroup(group);
    });
    it('uses the cheap shell for distant details and preserves the storey cutaway when returning',()=>{
        const proxyMaterial=new Material({color:1});
        const f={geometry:{type:'Polygon',coordinates:[[[0,0],[1,0],[1,1],[0,0]]]},properties:feature.properties};
        const group=renderer.createBuildingGroup(THREE,f,(x,y)=>[x,y],api,{proxyHeightM:6,proxyMaterial});
        const shell=group.children.find(c=>c.userData.cbFloorPlanDistantShell);
        renderer.setCutaway(group,0);renderer.setDetailVisibility(group,false);
        expect(shell.visible).toBe(true);expect(group.children.filter(c=>c.userData.cbFloorPlanFloor).every(c=>!c.visible)).toBe(true);
        expect(shell.scale.z).toBeCloseTo(2.8/6);
        expect(renderer.summarize(group).floors).toBe(0);
        renderer.setDetailVisibility(group,true);expect(shell.visible).toBe(false);
        expect(group.children.filter(c=>c.userData.cbFloorPlanFloor).map(c=>c.visible)).toEqual([true,false]);
        renderer.disposeGroup(group);expect(shell.material.disposeCount).toBe(1);
    });
    it('draws selected storeys only and keeps other storeys in shared coarse bands',()=>{
        const f={geometry:{type:'Polygon',coordinates:[[[0,0],[1,0],[1,1],[0,0]]]},properties:feature.properties};
        const group=renderer.createBuildingGroup(THREE,f,(x,y)=>[x,y],api,{proxyHeightM:6,proxyMaterial:new Material({color:1})});
        renderer.setCutaway(group,null);renderer.setVisibleStoreys(THREE,group,new Set([1]));
        expect(group.children.filter(c=>c.userData.cbFloorPlanFloor).map(c=>c.visible)).toEqual([false,true]);
        const shell=group.children.find(c=>c.userData.cbFloorPlanDistantShell),band=group.children.find(c=>c.userData.cbFloorPlanCoarseBand);
        expect(band.position.z).toBe(0);expect(band.scale.z).toBeCloseTo(2.99/6);expect(band.geometry).toBe(shell.geometry);expect(band.material).toBe(shell.material);
        renderer.setCutaway(group,0);renderer.setVisibleStoreys(THREE,group,new Set([0]));
        expect(group.children.filter(c=>c.userData.cbFloorPlanCoarseBand)).toHaveLength(0);
        renderer.disposeGroup(group);expect(shell.geometry.disposeCount).toBe(1);expect(shell.material.disposeCount).toBe(1);
    });
    it('closes the storeys of a stepped building at each part\'s own height, not the whole footprint\'s',()=>{
        const ring=(a,b)=>[[[a,0],[b,0],[b,1],[a,0]]];
        const podium={type:'Polygon',coordinates:ring(0,1)},tower={type:'MultiPolygon',coordinates:[ring(1,2)]};
        const f={geometry:{type:'Polygon',coordinates:ring(0,2)},properties:feature.properties};
        const group=renderer.createBuildingGroup(THREE,f,(x,y)=>[x,y],api,{proxyHeightM:6,proxyMaterial:new Material({color:1}),
            volumes:[{geometry:podium,floors:1},{geometry:tower,floors:2}]});
        const shells=group.children.filter(c=>c.userData.cbFloorPlanDistantShell);
        expect(shells.map(shell=>shell.userData.heightM)).toEqual([3,6]);
        const outline=level=>group.children.find(c=>c.userData.cbFloorPlanFloor&&c.userData.level===level).userData.outlineRings;
        expect(outline(0)).toBe(group.userData.outlineRings);
        expect(outline(1)).toEqual(ring(1,2));
        const bands=()=>group.children.filter(c=>c.userData.cbFloorPlanCoarseBand);
        renderer.setVisibleStoreys(THREE,group,new Set([1]));
        expect(bands().map(band=>band.geometry)).toEqual(shells.map(shell=>shell.geometry));
        expect(bands().map(band=>band.scale.z)).toEqual([expect.closeTo(2.99/3),expect.closeTo(2.99/6)]);
        // With the ground storey open only the tower has a storey left to close.
        renderer.setVisibleStoreys(THREE,group,new Set([0]));
        expect(bands().map(band=>band.geometry)).toEqual([shells[1].geometry]);
        renderer.disposeGroup(group);
        expect(shells.map(shell=>shell.geometry.disposeCount)).toEqual([1,1]);expect(shells[0].material.disposeCount).toBe(1);
    });
    it('batches all flagged apartments into one overlay mesh per storey',()=>{
        const material=new Material({color:1});
        const overlay=renderer.createFloorOverlay(THREE,[square,square,square],material);
        expect(overlay.material).toBe(material);
        expect(overlay.geometry.attributes.position.count).toBe(24);
        const z=Array.from(overlay.geometry.attributes.position.array).filter((_,i)=>i%3===2);
        expect(Math.min(...z)).toBeCloseTo(.02);expect(Math.max(...z)).toBeCloseTo(.07);
    });
    it('clips non-apartment surfaces once per layout, preserving holes, apartment islands and tread heights',async()=>{
        const turf=require('../../frontend/vendor/turf-6.5.0-polygon-clipping-0.15.7/turf.min.js');
        const ring=(a,b)=>[[a,0],[b,0],[b,4],[a,4]];
        const sharedParts=[{kind:'slab',rings:[ring(0,10),ring(4,5)],baseM:-.2,heightM:.2},
            {kind:'stair',rings:[ring(4,5)],baseM:1,heightM:.2}];
        const apartmentRegions=[{id:'flat',polygons:[[ring(0,3),ring(1,2)]]}];
        const floors=[0,1].map(level=>({id:`f${level}`,layoutId:'same',level,elevationM:level*3,parts:sharedParts,apartmentRegions}));
        let clips=0;
        const t={difference:(...args)=>{clips++;return turf.difference(...args);}};
        let pending;
        const group=await renderer.createBuildingGroupCooperative(THREE,feature,()=>[0,0],indexApi(floors),{turf:t},
            {forEach:async(items,visit)=>{items.forEach(visit);return true;},onDetailWork:task=>{pending=task;}});
        renderer.setVisibleStoreys(THREE,group,new Set([0]));
        await pending;
        renderer.setVisibleStoreys(THREE,group,new Set([0]));
        const regions=group.children[0].userData.nonApartmentRegions;
        renderer.setVisibleStoreys(THREE,group,new Set([1]));
        expect(regions).toBe(group.children[1].userData.nonApartmentRegions);
        expect(clips).toBe(1); // The common tread never overlaps an apartment; the second storey shares everything.
        const contains=(region,x,y)=>region.polygons.some(rings=>turf.booleanPointInPolygon(turf.point([x,y]),turf.polygon(rings)));
        expect(contains(regions[0],.5,2)).toBe(false); // Apartment interior.
        expect(contains(regions[0],1.5,2)).toBe(true); // Non-apartment island inside its hole.
        expect(contains(regions[0],4.5,2)).toBe(false); // Slab's stairwell hole.
        expect(contains(regions[0],7,2)).toBe(true); // Corridor.
        expect(regions[1].elevationM).toBeCloseTo(1.2);expect(contains(regions[1],4.5,2)).toBe(true);
        renderer.disposeGroup(group);
    });
    it('releases partial geometry when the open floor leaves before work finishes',async()=>{
        const allocated=[];
        class Tracked extends Geometry {constructor(){super();allocated.push(this);}}
        let lists=0,pending,release;
        const three={...THREE,BufferGeometry:Tracked};
        const group=await renderer.createBuildingGroupCooperative(three,feature,()=>[0,0],indexApi(api.buildFloorPlanGeometry()),{},
            {onDetailWork:task=>{pending=task;},forEach:async(items,visit,{isCurrent})=>{
                if(++lists===2) await new Promise(resolve=>{release=resolve;});
                if(!isCurrent()) return false;
                items.forEach(visit);return true;
            }});
        renderer.setVisibleStoreys(three,group,new Set([0]));
        await new Promise(resolve=>setImmediate(resolve));
        renderer.setVisibleStoreys(three,group,new Set());
        release();
        await pending;
        expect(allocated.length).toBeGreaterThan(0);expect(allocated.every(g=>g.disposeCount===1)).toBe(true);
    });
    it('creates only uncovered proxy bands and owns its cloned material',()=>{
        const proxyMaterial=new Material({color:1});
        const feature={geometry:{type:'Polygon',coordinates:[[[0,0],[1,0],[1,1],[0,0]]]},properties:{floorPlans:{registration:{corners:[[0,0],[1,0],[1,1],[0,1]]}}}};
        const api={...floorApi, uncoveredFloorBands:()=>[{baseM:3,heightM:2}]};
        const group=rendererApi.createBuildingGroup(THREE,feature,()=>[0,0],api,{proxyHeightM:5,proxyMaterial});
        const proxies=group.children.filter(c=>c.userData.cbFloorPlanProxy);
        expect(proxies).toHaveLength(1); expect(proxies[0].position.z).toBe(3); expect(proxies[0].userData.heightM).toBe(2);
        expect(proxies[0].material).not.toBe(proxyMaterial);
        rendererApi.setCutaway(group,0); expect(proxies[0].visible).toBe(false); expect(proxies[0].scale.z).toBe(0);
        rendererApi.disposeGroup(group); expect(proxies[0].material.disposeCount).toBe(1);
    });
});
