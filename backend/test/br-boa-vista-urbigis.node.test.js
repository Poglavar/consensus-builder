// Verify Boa Vista's safe native attribute identity and fixed-proxy WFS paging in both runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'br-boa-vista-pmbv-urbigis-lotes-pmbv01', adapter: 'wfs',
    endpoint: 'https://urbigis.com/uproxy/capproxy/AQG7PfUU8nkiFH5rOhJHnHgaUXbDoSFliqO7NuEkuLZF-9uSSk6FH78aBJYi9lqfHJjDFZKDtE4AowmX_mK1kYxh3cz9PFrfCaGLR4BkkGb0N7IaSFs',
    featureType: 'nlaiwufy7H:2a561508-e7c3-470e-91b0-32b6238af828', version: '2.0.0',
    idField: 'iden', idType: 'decimal', idPrefix: 'BR-BOAVISTA-PMBV01-',
    outFields: ['iden'], geometryField: 'geom', requestProperties: true, paginationIdentity: 'native-id',
    pageSize: 100, maxFeatures: 5000, maxBboxKm2: 4, maxResponseBytes: 16777216
};
// Synthetic geometry, including a hole and a second polygon; no additional research sample.
const geometry = { type: 'MultiPolygon', coordinates: [
    [[[-60.718,2.818],[-60.717,2.818],[-60.717,2.819],[-60.718,2.818]],
        [[-60.7178,2.8182],[-60.7176,2.8182],[-60.7176,2.8183],[-60.7178,2.8182]]],
    [[[-60.716,2.818],[-60.715,2.818],[-60.715,2.819],[-60.716,2.818]]]
] };
const row = iden => ({ type: 'Feature', id: `2a561508-e7c3-470e-91b0-32b6238af828.${iden}`, properties: { iden }, geometry });
const response = (features, numberMatched = features.length) => new Response(JSON.stringify({
    type: 'FeatureCollection', features, numberMatched, numberReturned: features.length,
    crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:CRS::84' } },
    links: [{ rel: 'next', href: 'http://private-host.invalid/geoserver/wfs?startIndex=1' }]
}));

test('backend and browser repeat native iden reads, request only safe fields and retain full polygons', async () => {
    for (const factory of [createParcelSource, browserParcelFactories.wfs]) {
        const calls = [];
        const source = factory(descriptor, { fetchImpl: async url => { calls.push(new URL(url)); return response([row(32926)]); } });
        const id = descriptor.idPrefix + '32926';
        const first = await source.queryIds([id]);
        const second = await source.queryIds([id]);
        assert.deepEqual(first, second);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.equal(first.features[0].id, id);
        assert.deepEqual(first.features[0].geometry, geometry);
        assert.deepEqual(first.features[0].properties.sourceProperties, { iden: 32926 });
        assert.equal(calls.length, 2);
        for (const url of calls) {
            assert.equal(url.origin + url.pathname, descriptor.endpoint);
            assert.equal(url.searchParams.get('typeNames'), descriptor.featureType);
            assert.equal(url.searchParams.get('cql_filter'), 'iden IN (32926)');
            assert.equal(url.searchParams.get('propertyName'), 'geom,iden');
            assert.equal(url.searchParams.get('srsName'), 'CRS:84');
            assert.equal(url.searchParams.has('resourceId'), false);
            assert.equal(url.searchParams.has('featureID'), false);
        }
    }
});

test('pages at the public proxy using count/startIndex and ignores private-host links', async () => {
    for (const factory of [createParcelSource, browserParcelFactories.wfs]) {
        const calls = [];
        const source = factory({ ...descriptor, pageSize: 1 }, { fetchImpl: async value => {
            const url = new URL(value); calls.push(url);
            const offset = Number(url.searchParams.get('startIndex'));
            return response([row(32926 + offset)], 2);
        } });
        const result = await source.queryBounds([-60.718,2.818,-60.715,2.819]);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features.map(f => f.id), [32926,32927].map(id => descriptor.idPrefix + id));
        assert.deepEqual(calls.map(url => url.searchParams.get('startIndex')), ['0','1']);
        assert.ok(calls.every(url => url.origin + url.pathname === descriptor.endpoint
            && url.searchParams.get('count') === '1' && url.searchParams.get('bbox').endsWith(',CRS:84')));
    }
});

test('unexpected IDs, mismatched CRS and repeated page identities fail closed', async () => {
    const id = descriptor.idPrefix + '32926';
    const wrong = createParcelSource(descriptor, { fetchImpl: async () => response([row(32927)]) });
    await assert.rejects(wrong.queryIds([id]), /unexpected parcels/);
    const repeat = createParcelSource({ ...descriptor, pageSize: 1 }, { fetchImpl: async () => response([row(32926)], 2) });
    await assert.rejects(repeat.queryBounds([-60.718,2.818,-60.715,2.819]), /repeated a native parcel ID/);
    const crs = createParcelSource(descriptor, { fetchImpl: async () => new Response(JSON.stringify({
        type: 'FeatureCollection', features: [row(32926)], numberMatched: 1, numberReturned: 1,
        crs: { type: 'name', properties: { name: 'EPSG:3857' } }
    })) });
    await assert.rejects(crs.queryIds([id]), /mismatched response CRS/);
});
