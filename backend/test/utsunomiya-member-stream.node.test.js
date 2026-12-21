// Exercise selective ZIP reads, geometry identities, native projection and the registered relay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Zip, ZipDeflate, strToU8 } from 'fflate';
import { createShapefileRangeParcelSource } from '../parcels/shapefile-range-source.js';
import { nativeShapePartsHash } from '../parcels/shapefile-member-stream-source.js';
import { createShapefileRangeBrowserSource } from '../parcels/shapefile-range-source.js';
import { validateParcelProviderRelayRequest, fetchParcelProviderRelay } from '../parcels/provider-relay.js';
const wkt='PROJCS["JGD_2011_Japan_Zone_9",GEOGCS["GCS_JGD_2011",DATUM["D_JGD_2011",SPHEROID["GRS_1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",0],PARAMETER["False_Northing",0],PARAMETER["Central_Meridian",139.833333333333333],PARAMETER["Scale_Factor",0.9999],PARAMETER["Latitude_Of_Origin",36],UNIT["Meter",1]]';
function fixture() {
    const record=Buffer.alloc(128); record.writeUInt32LE(5); [4620,61180,4640,61200].forEach((n,i)=>record.writeDoubleLE(n,4+i*8));
    record.writeUInt32LE(1,36); record.writeUInt32LE(5,40); record.writeUInt32LE(0,44);
    [[4620,61180],[4620,61200],[4640,61200],[4640,61180],[4620,61180]].flat().forEach((n,i)=>record.writeDoubleLE(n,48+i*8));
    const shp=Buffer.alloc(236); shp.writeUInt32BE(9994); shp.writeUInt32BE(118,24); shp.writeUInt32LE(1000,28); shp.writeUInt32LE(5,32);
    shp.writeUInt32BE(1,100); shp.writeUInt32BE(64,104); record.copy(shp,108);
    const chunks=[], stem='01_地番図01/筆界線01', zip=new Zip((err,chunk)=>{assert.ifError(err);chunks.push(chunk);});
    for(const [name,data] of [[stem+'.dbf',strToU8('unused attributes')],[stem+'.prj',strToU8(wkt)],[stem+'.shp',shp],[stem+'.shx',new Uint8Array(40000)]]) {
        const file=new ZipDeflate(name); zip.add(file); file.push(data,true);
    }
    zip.end(); const bytes=Buffer.concat(chunks), id='test-utsunomiya';
    const d={id,adapter:'shapefile-range',archiveAccess:'streamed-zip-members-v1',endpoint:'https://example.org/01.zip',
        idPrefix:id+'/native-shp-parts-sha256-v1/',sourceCrs:'EPSG:6677',outFields:[],maxFeatures:10000,maxBboxKm2:25,
        snapshots:[{key:'01',endpoint:'https://example.org/01.zip',bytes:bytes.length,records:1,shp:stem+'.shp',prj:stem+'.prj',nativeBbox:[4620,61180,4640,61200]}]};
    let reads=0,cancelled=0;
    const fetchImpl=async()=>new Response(new ReadableStream({pull(c){const i=reads++*128;if(i>=bytes.length)c.close();else c.enqueue(bytes.subarray(i,i+128));},cancel(){cancelled++;}}),{headers:{'content-length':String(bytes.length)}});
    return {d,fetchImpl,bytes,record,id:d.idPrefix+'01/'+nativeShapePartsHash(record),stats:()=>({reads,cancelled})};
}
test('independent exact reads stream only geometry and cancel after the requested shape',async()=>{
    const a=fixture(), first=await createShapefileRangeParcelSource(a.d,{fetchImpl:a.fetchImpl}).queryIds([a.id]);
    const b=fixture(), second=await createShapefileRangeParcelSource(b.d,{fetchImpl:b.fetchImpl}).queryIds([b.id]);
    assert.deepEqual(first.features,second.features); assert.deepEqual(first.absentIds,[]);assert.equal(first.features.length,1);
    const p=first.features[0].geometry.coordinates[0];assert.equal(p.length,5);assert.ok(p[0][0]>139.88&&p[0][0]<139.89);
    assert.deepEqual(first.features[0].properties.sourceProperties,{});assert.equal(a.stats().cancelled,1);
    assert.ok(first.statistics.extractedBytes<1000);
});
test('spatial reads verify complete member counts and retain every vertex',async()=>{
    const f=fixture(),s=createShapefileRangeParcelSource(f.d,{fetchImpl:f.fetchImpl});
    const r=await s.queryBounds([139.884,36.550,139.886,36.553]);assert.equal(r.complete,true);assert.equal(r.features[0].id,f.id);
    assert.equal(r.statistics.resources[0].expectedMemberBytes,236);assert.equal(r.statistics.resources[0].recordsRead,1);
    const before=f.stats().reads;assert.equal((await s.queryIds([f.id])).features.length,1);assert.equal(f.stats().reads,before);
    const bad={...f.d,snapshots:f.d.snapshots.map(s=>({...s,records:2}))};
    await assert.rejects(createShapefileRangeParcelSource(bad,{fetchImpl:fixture().fetchImpl}).queryBounds([139.884,36.550,139.886,36.553]),/Incomplete/);
});
test('reject foreign identities and changed HTTP release length before returning polygons',async()=>{
    const f=fixture(),s=createShapefileRangeParcelSource(f.d,{fetchImpl:f.fetchImpl});
    await assert.rejects(s.queryIds(['foreign']));assert.equal(f.stats().reads,0);
    await assert.rejects(createShapefileRangeParcelSource(f.d,{fetchImpl:async()=>new Response(f.bytes,{headers:{'content-length':'1'}})}).queryIds([f.id]),/length changed/);
    assert.throws(()=>createShapefileRangeParcelSource({...f.d,outFields:['owner']}));
});
test('existing browser factory and fixed-source relay use the selective production adapter',async()=>{
    const f=fixture();
    const browser=createShapefileRangeBrowserSource(f.d,{fetchImpl:async(url,init)=>fetchParcelProviderRelay(
        validateParcelProviderRelayRequest(f.d.id,{url,method:init.method,headers:init.headers,body:init.body},{sources:[f.d]}),{providerFetch:f.fetchImpl})});
    assert.equal((await browser.queryIds([f.id])).features[0].id,f.id);
});

test('spatial routing reads only intersecting resource envelopes and exact IDs reuse the live index', async () => {
    const f = fixture(), calls = [];
    f.d.snapshots.push({ ...f.d.snapshots[0], key: '02', endpoint: 'https://example.org/02.zip',
        shp: '02_地番図02/筆界線02.shp', prj: '02_地番図02/筆界線02.prj',
        nativeBbox: [13000, 58000, 14000, 59000] });
    const source = createShapefileRangeParcelSource(f.d, { fetchImpl: async (url, init) => {
        calls.push(String(url));
        assert.equal(String(url), f.d.endpoint, 'a disjoint shard must not be downloaded');
        return f.fetchImpl(url, init);
    } });
    const read = await source.queryBounds([139.884, 36.550, 139.886, 36.553]);
    assert.equal(read.complete, true);
    assert.deepEqual(read.features.map(feature => feature.id), [f.id]);
    const exact = await source.queryIds([f.id]);
    assert.deepEqual(exact.features, read.features);
    assert.deepEqual(calls, [f.d.endpoint]);
    assert.equal(exact.statistics.downloadedBytes, 0);
});

test('browser relay forwards cancellation before an obsolete viewport downloads an archive', async () => {
    const f = fixture(), controller = new AbortController();
    let received;
    const browser = createShapefileRangeBrowserSource(f.d, { fetchImpl: async (_url, options) => {
        received = options.signal;
        return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }));
    } });
    const read = browser.queryBounds([139.884, 36.550, 139.886, 36.553], { signal: controller.signal });
    controller.abort();
    await assert.rejects(read, { name: 'AbortError' });
    assert.equal(received, controller.signal);
});

test('shared shard scans survive one cancelled reader and abort after the last reader leaves', async () => {
    const f = fixture(), first = new AbortController(), second = new AbortController();
    const signals = [];
    const source = createShapefileRangeParcelSource(f.d, { fetchImpl: async (_url, { signal }) => {
        signals.push(signal);
        return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    } });
    const bounds = [139.884, 36.550, 139.886, 36.553];
    const a = source.queryBounds(bounds, { signal: first.signal });
    const b = source.queryBounds(bounds, { signal: second.signal });
    first.abort();
    await assert.rejects(a, { name: 'AbortError' });
    assert.equal(signals.length, 1);
    assert.equal(signals[0].aborted, false);
    second.abort();
    await assert.rejects(b, { name: 'AbortError' });
    assert.equal(signals[0].aborted, true);
    const third = new AbortController();
    const c = source.queryBounds(bounds, { signal: third.signal });
    assert.equal(signals.length, 2, 'cancelled scans must leave a retryable resource');
    third.abort();
    await assert.rejects(c, { name: 'AbortError' });
});
