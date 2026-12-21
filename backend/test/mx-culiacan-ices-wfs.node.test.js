// Verify ICES native cadastral keys, safe fields and complete browser/backend WFS paging.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories, createBrowserProviderFetch } from '../parcels/browser-source-runtime.js';
import { validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';
const descriptor = JSON.parse(readFileSync(new URL('./fixtures/mx-culiacan-ices-wfs-descriptor.json', import.meta.url)));
const native = '007000015021015001', canonical = descriptor.idPrefix + native;
// Synthetic multipart includes a hole; none of its coordinates may be clipped or rewritten.
const ring = (x,y,w) => [[x,y],[x+w,y],[x+w,y+w],[x,y+w],[x,y]];
const geometry = { type:'MultiPolygon', coordinates: [
    [ring(-107.3912,24.7934,0.0002), ring(-107.39116,24.79344,0.00003).reverse()],
    [ring(-107.3908,24.7934,0.0001)]
] };
const response = (features, matched=features.length) => new Response(JSON.stringify({
    type:'FeatureCollection', features, numberMatched:matched, numberReturned:features.length,
    crs:{type:'name',properties:{name:'urn:ogc:def:crs:CRS::84'}}
}));
for (const [runtime, factory] of [['backend',createParcelSource],['browser',browserParcelFactories.wfs]]) {
    test(`${runtime}: leading-zero Clave is stable across changing generated FIDs and full paging`,async () => {
        let serial=0; const calls=[];
        const adapter=factory({...descriptor,pageSize:1,minRequestIntervalMs:100},{fetchImpl:async input=>{
            const params=new URL(input).searchParams; calls.push(params);
            assert.equal(params.get('typeNames'),'ices:PredioCuliacan');
            assert.equal(params.get('propertyName'),'geom,Clave');
            assert.equal(params.get('srsName'),'CRS:84');
            assert.equal(params.get('sortBy'),'Clave');
            const exact=params.has('cql_filter');
            if(exact)assert.equal(params.get('cql_filter'),`Clave IN ('${native}')`);
            else assert.equal(params.get('bbox'),'-107.3913,24.7933,-107.3909,24.7937,CRS:84');
            const offset=Number(params.get('startIndex'));
            // An envelope-only false positive arrives on page two, beyond the query polygon.
            const outside=!exact&&offset===1;
            return response([{type:'Feature',id:`PredioCuliacan.fid--abcd_123_${++serial}`,
                properties:{Clave:outside?'007000015021016001':native},
                geometry:outside?{type:'Polygon',coordinates:[ring(-107.38,24.8,0.0001)]}:geometry}],exact?1:2);
        }});
        const bounds=await adapter.queryBounds([-107.3913,24.7933,-107.3909,24.7937]);
        assert.equal(bounds.complete,true);
        assert.deepEqual(bounds.features.map(f=>f.id),[canonical]);
        assert.deepEqual(calls.map(p=>p.get('startIndex')),['0','1']);
        const first=await adapter.queryIds([canonical]), second=await adapter.queryIds([canonical]);
        assert.deepEqual(first,second);
        assert.deepEqual(first.features[0].geometry,geometry);
        assert.deepEqual(first.features[0].properties.sourceProperties,{Clave:native});
        assert.equal(first.features[0].properties.sourceParcelId,native);
        await assert.rejects(adapter.queryIds([descriptor.idPrefix+"007000015021015001' OR 1=1"]),/Invalid parcel ID/);
        await assert.rejects(adapter.queryIds(['FOREIGN-'+native]),/different source/);
        assert.equal(calls.length,4);
    });
}
test('ICES browser relay binds the exact source URL and safe attribute allowlist',async()=>{
    const url=new URL(descriptor.endpoint);
    url.search=new URLSearchParams({service:'WFS',version:'2.0.0',request:'GetFeature',typeNames:descriptor.featureType,
        outputFormat:'application/json',srsName:'CRS:84',propertyName:'geom,Clave',sortBy:'Clave',startIndex:'0',count:'200',
        cql_filter:`Clave IN ('${native}')`});
    let count=0;
    const fetchImpl=createBrowserProviderFetch(descriptor,{relayBase:'https://app.example/api',fetchImpl:async(input,init)=>{
        count++;
        assert.equal(input,`https://app.example/api/parcel-provider-relay/${descriptor.id}`);
        const request=validateParcelProviderRelayRequest(descriptor.id,JSON.parse(init.body),{sources:[descriptor]});
        assert.equal(request.timeoutMs,45000);
        assert.equal(request.maxResponseBytes,16777216);
        return response([]);
    }});
    await fetchImpl(url,{headers:{Accept:'application/json'}});
    assert.equal(count,1);
});
