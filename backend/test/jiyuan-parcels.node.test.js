// Checks Jiyuan's bounded HTTP exception and exact native-key/OID parcel reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createArcgisParcelSource } from '../parcels/arcgis-source.js';
import { validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';
import { JIYUAN_SOURCE_ID, JIYUAN_ENDPOINT, isJiyuanSource } from '../parcels/jiyuan-transport.js';

const descriptor = {
    id: JIYUAN_SOURCE_ID, adapter: 'arcgis', endpoint: JIYUAN_ENDPOINT, layerId: 0,
    browserTransport: 'relay', idField: 'ZDTYBM', objectIdField: 'FID', idType: 'string',
    idPrefix: 'CN-JIYUAN-YTCF-ZDTYBM-', outFields: ['FID', 'ZDTYBM'], queryFormat: 'esri-json',
    boundsQueryMode: 'object-ids', idsQueryMode: 'single-equality', idBatchSize: 1, pageSize: 80,
    maxBboxKm2: 1, maxFeatures: 10000, maxResponseBytes: 16777216
};
const key = '419001002002GB00080';
const rings = [[[112.576,35.08],[112.576,35.081],[112.577,35.081],[112.577,35.08],[112.576,35.08]]];
const validate = url => validateParcelProviderRelayRequest(descriptor.id, {url}, {sources:[descriptor]});

test('exact reads use whitespace-free native equality and bounded OID geometry through the relay', async () => {
    const calls=[];
    const source=createArcgisParcelSource(descriptor,{fetchImpl:async (url, init) => {
        assert.equal(init.method, undefined);
        validate(String(url));
        const q=new URL(url).searchParams;calls.push(q);
        assert.ok(['FID','FID,ZDTYBM'].includes(q.get('outFields')));
        const payload=q.has('returnCountOnly') ? {count:1} : q.has('returnIdsOnly') ? {objectIdFieldName:'FID',objectIds:[680]} :
            {geometryType:'esriGeometryPolygon',spatialReference:{wkid:4326},features:[{attributes:{FID:680,ZDTYBM:key},geometry:{rings}}]};
        return new Response(JSON.stringify(payload));
    }});
    const result=await source.queryIds([descriptor.idPrefix+key]);
    assert.equal(result.complete,true);
    assert.deepEqual(result.absentIds,[]);
    assert.equal(result.features[0].properties.sourceParcelId,key);
    assert.deepEqual(result.features[0].geometry.coordinates,rings);
    assert.equal(calls.length,3);
    assert.equal(calls[0].get('where'),`ZDTYBM='${key}'`);
    assert.equal(calls[2].get('objectIds'),'680');
});

test('relay accepts bounded envelopes and rejects broader HTTP endpoints and unsafe queries', () => {
    const q=new URLSearchParams({where:'1=1',outFields:'FID',returnGeometry:'false',returnCountOnly:'true',f:'json',
        geometry:'112.576,35.08,112.577,35.081',geometryType:'esriGeometryEnvelope',inSR:'4326',spatialRel:'esriSpatialRelIntersects'});
    const url=`${JIYUAN_ENDPOINT}/0/query?${q}`;
    assert.ok(validate(url));
    for(const [field,value] of [['outFields','*'],['geometry','110,30,120,40'],['geometry',''],['where','1=1 OR 1=1']]){
        const changed=new URL(url);changed.searchParams.set(field,value);
        assert.throws(()=>validate(changed.href));
    }
    assert.throws(()=>validate(url.replace('/0/query','/1/query')));
    assert.throws(()=>validate(url.replace('221.13.152.245','127.0.0.1')));
    assert.equal(isJiyuanSource({...descriptor,endpoint:'http://example.test/MapServer'}),false);
    assert.throws(()=>createArcgisParcelSource({...descriptor,id:'other-source'}));
});
