// Exercises the Zambia SZI WFS profile using safe live parcel IDs and unchanged geometry.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';

const sample = JSON.parse(readFileSync(new URL('./fixtures/zm-szi-kapiri-safe.geojson', import.meta.url)));
const descriptor = {
    id: 'zm-nsdi-zilmis-lots', adapter: 'wfs', endpoint: 'https://gis.szi.gov.zm/gn/ows',
    featureType: 'gn:Parcels', version: '2.0.0', geometryField: 'the_geom',
    idField: 'UPID', idType: 'string', idPrefix: 'ZM-SZI-UPID-',
    outFields: ['UPID'], parcelNumberField: 'UPID', requestProperties: true,
    pageSize: 100, maxFeatures: 3000, maxBboxKm2: 1
};
const ids = sample.features.map(f => `${descriptor.idPrefix}${f.properties.UPID}`);
function source(payloads, override = {}) {
    const requests = [];
    const adapter = createParcelSource({ ...descriptor, ...override }, { fetchImpl: async url => {
        requests.push(new URL(url));
        assert.ok(payloads.length, 'Unexpected additional source request');
        return new Response(JSON.stringify(payloads.shift()), { headers: { 'Content-Type': 'application/json' } });
    } });
    return { adapter, requests };
}

test('production factory reads safe native UPIDs without changing source polygons', async () => {
    const { adapter, requests } = source([sample]);
    const result = await adapter.queryIds(ids);
    assert.equal(result.complete, true);
    assert.deepEqual(result.absentIds, []);
    assert.equal(result.features.length, 3);
    for (const feature of result.features) {
        const original = sample.features.find(f => f.properties.UPID === feature.properties.sourceParcelId);
        assert.deepEqual(feature.geometry, original.geometry);
        assert.deepEqual(feature.properties.sourceProperties, original.properties);
        assert.equal(feature.properties.sourceId, descriptor.id);
    }
    const params = requests[0].searchParams;
    assert.equal(params.get('propertyName'), 'the_geom,UPID');
    assert.equal(params.get('srsName'), 'CRS:84');
    assert.equal(params.get('sortBy'), 'UPID');
    assert.equal(params.get('cql_filter'), "UPID IN ('KAPIR/3159','KAPIR/3165','KAPIR/3166')");
});

test('exact reads page by native label and retain full geometry on every page', async () => {
    const pages = sample.features.map(f => ({ ...sample, features: [f], numberReturned: 1 }));
    const { adapter, requests } = source(pages, { pageSize: 1 });
    const result = await adapter.queryIds(ids);
    assert.deepEqual(result.features.map(f => f.id), ids);
    assert.deepEqual(result.features.map(f => f.geometry), sample.features.map(f => f.geometry));
    assert.deepEqual(requests.map(url => url.searchParams.get('startIndex')), ['0', '1', '2']);
});

test('conflicting historical versions of one UPID fail rather than discard a polygon', async () => {
    const first = sample.features[0];
    const conflict = { ...sample.features[1], properties: first.properties };
    const payload = { ...sample, features: [first, conflict], numberMatched: 2, numberReturned: 2 };
    const { adapter } = source([payload]);
    await assert.rejects(adapter.queryIds([ids[0]]), /conflicting geometry/);
});

test('an unexpected projected response cannot be treated as CRS:84', async () => {
    const { adapter } = source([{ ...sample, crs: { type: 'name', properties: { name: 'EPSG:32735' } } }]);
    await assert.rejects(adapter.queryIds(ids), /mismatched response CRS/);
});
