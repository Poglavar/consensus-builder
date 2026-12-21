// KGIS mixes parcel and non-parcel polygons; both production factories must enforce its category.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PbfWriter } from 'pbf';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
const z=13, x=5860, y=3797, extent=4096;
const wgs=([u,v])=>[(x+u/extent)/2**z*360-180,180/Math.PI*Math.atan(Math.sinh(Math.PI*(1-2*(y+v/extent)/2**z)))];
function tile(){
 const pbf=new PbfWriter();
 pbf.writeMessage(3,(_,layer)=>{
  layer.writeStringField(1,'KGISMAPS_KN_Cadastrals');layer.writeVarintField(15,2);layer.writeVarintField(5,extent);
  for(const key of ['OBJECTID','Category']) layer.writeStringField(3,key);
  for(const value of ['1','2','3','Parcel','Road']) layer.writeMessage(4,(v,w)=>w.writeStringField(1,v),value);
  for(let index=0;index<3;index++) layer.writeMessage(2,(_,writer)=>{
   writer.writePackedVarint(2,index===2?[0,index]:[0,index,1,index===0?3:4]);writer.writeVarintField(3,3);
   const left=100+index*400;writer.writePackedVarint(4,[9,left*2,200,26,400,0,0,400,399,0,15]);
  });
 });
 return pbf.finish();
}
const descriptor={id:'in-ka-kgis-tiles',adapter:'vector-tiles',idPrefix:'IN-KA-KGIS-',endpoint:'https://tiles.example.test/{z}/{x}/{y}.pbf',zoom:z,
 layer:'KGISMAPS_KN_Cadastrals',identityKind:'geometry-sha256-v1',groupFields:['OBJECTID'],outFields:['OBJECTID','Category'],maxBboxKm2:9,lookupCellSize:0.002};
const [west,north]=wgs([50,50]),[east,south]=wgs([1400,400]);
for(const [name,factory] of [['backend',createParcelSource],['browser',browserParcelFactories['vector-tiles']]]) test(`${name} KGIS accepts explicit Parcel only and rereads its geometry reference`,async()=>{
 const bytes=tile(),fetchImpl=async url=>String(url).endsWith(`/${z}/${x}/${y}.pbf`)?new Response(bytes):new Response(null,{status:404});
 const source=factory(descriptor,{fetchImpl});
 const result=await source.queryBounds([west,south,east,north]);
 assert.equal(result.complete,true);assert.equal(result.features.length,1);
 const parcel=result.features[0];assert.equal(parcel.properties.sourceProperties.OBJECTID,'1');assert.equal(parcel.properties.sourceProperties.Category,'Parcel');
 const exact=await factory(descriptor,{fetchImpl}).queryIds([parcel.id]);
 assert.deepEqual(exact.features.map(f=>f.id),[parcel.id]);assert.deepEqual(exact.features[0].geometry,parcel.geometry);
});
