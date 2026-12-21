// Choma has blank/duplicate UPIDs: route only the provider's Parcels.<numeric> IDs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';

const sample = JSON.parse(readFileSync(new URL('./fixtures/zm-szi-choma-native-safe.geojson', import.meta.url)));
const descriptor = {
    id: 'zm-nsdi-zilmis-lots', adapter: 'wfs', endpoint: 'https://gis.szi.gov.zm/gn/ows',
    featureType: 'gn:Parcels', version: '2.0.0', geometryField: 'the_geom',
    nativeIdMode: 'feature-id', featureIdParameter: 'resourceId', idField: null,
    idType: 'string', idPrefix: 'ZM-SZI-FID-', idPattern: '^Parcels\\.[0-9]+$',
    outFields: [], requestProperties: true, pageSize: 100, maxFeatures: 3000, maxBboxKm2: 1
};
const ids = sample.features.map(f => descriptor.idPrefix + f.id);
const payload = (features, matched = features.length) => ({ ...sample, features, numberMatched: matched, numberReturned: features.length });
function fixture(responses, overrides = {}) {
    const requests = [];
    const adapter = createParcelSource({ ...descriptor, ...overrides }, { fetchImpl: async (url, options) => {
        const params = new URL(url).searchParams;
        assert.equal(params.get('propertyName'), 'the_geom');
        assert.equal(params.get('srsName'), 'CRS:84');
        assert.equal(params.has('sortBy'), false);
        assert.equal(params.has('cql_filter'), false);
        assert.equal(options.cache, 'no-store');
        requests.push(params);
        assert.ok(responses.length, 'Unexpected provider request');
        return new Response(JSON.stringify(responses.shift()));
    } });
    return { adapter, requests };
}

test('production factory routes all retained Choma feature IDs and preserves every coordinate', async () => {
    const { adapter, requests } = fixture([sample]);
    const result = await adapter.queryIds(ids);
    assert.equal(result.complete, true);
    assert.deepEqual(result.absentIds, []);
    assert.deepEqual(result.features.map(f => f.id), ids);
    assert.deepEqual(result.features.map(f => f.geometry), sample.features.map(f => f.geometry));
    assert.deepEqual(result.features.map(f => f.properties.sourceParcelId), sample.features.map(f => f.id));
    assert.ok(result.features.every(f => Object.keys(f.properties.sourceProperties).length === 0));
    assert.equal(requests[0].get('resourceId'), sample.features.map(f => f.id).join(','));
});

test('bounded pages require independent exact-ID witnesses with identical full geometry', async () => {
    const first = payload(sample.features.slice(0, 2), 3), last = payload(sample.features.slice(2), 3);
    const { adapter, requests } = fixture([first, last, first, last], { pageSize: 2 });
    const result = await adapter.queryBounds([26.98, -16.81, 26.985, -16.805]);
    assert.equal(result.complete, true);
    assert.deepEqual(result.features.map(f => f.geometry), sample.features.map(f => f.geometry));
    assert.deepEqual(requests.map(p => p.get('startIndex')), [null, '2', null, '2']);
    assert.equal(requests[2].get('resourceId'), sample.features.map(f => f.id).join(','));
    const changed = structuredClone(sample);
    changed.features[0].geometry = sample.features[1].geometry;
    const bad = fixture([sample, changed]);
    await assert.rejects(bad.adapter.queryBounds([26.98, -16.81, 26.985, -16.805]), { code: 'parcel-source-unstable-identity' });
});

test('UPID, ArcGIS and injected references fail before issuing a provider request', async () => {
    for (const id of ['ZM-SZI-UPID-CHOMA/1', 'ZM-NSDI-LOT-49724', 'ZM-SZI-FID-Parcels.49724,Parcels.49725']) {
        const { adapter, requests } = fixture([]);
        await assert.rejects(adapter.queryIds([id]), { status: 400 });
        assert.equal(requests.length, 0);
    }
});
