// Exercise Morelia's native feature-ID WFS profile, including records with no cadastral key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories, createBrowserProviderFetch } from '../parcels/browser-source-runtime.js';
import { validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';

const descriptor = JSON.parse(readFileSync(new URL('./fixtures/mx-morelia-wfs-descriptor.json', import.meta.url)));
const ids = ['PredioXY.5a0a329f-1e43-4c10-a64a-2ef913cebf85', 'PredioXY.7168d44b-5148-4f93-b5da-b904e7f72301'];
// Synthetic rings include a hole to detect accidental geometry rewriting.
const geometry = { type: 'Polygon', coordinates: [
    [[-101.200, 19.705], [-101.199, 19.705], [-101.199, 19.706], [-101.200, 19.706], [-101.200, 19.705]],
    [[-101.1998, 19.7052], [-101.1998, 19.7054], [-101.1996, 19.7054], [-101.1996, 19.7052], [-101.1998, 19.7052]]
] };
const feature = (id, shape = geometry) => ({ type: 'Feature', id, properties: {}, geometry: shape });
const response = (features, matched = features.length) => new Response(JSON.stringify({
    type: 'FeatureCollection', totalFeatures: matched, numberReturned: features.length,
    crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:CRS::84' } }, features
}));

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: geometry-only queries page and verify every native feature ID without a clave_catastro dependency`, async () => {
        const calls = [];
        const adapter = factory({ ...descriptor, pageSize: 1, idBatchSize: 1 }, { fetchImpl: async input => {
            const url = new URL(input), params = url.searchParams;
            calls.push(params);
            assert.equal(url.origin + url.pathname, descriptor.endpoint);
            assert.equal(params.get('typeName'), 'gcm:PredioXY');
            assert.equal(params.get('version'), '1.1.0');
            assert.equal(params.get('propertyName'), 'geom');
            assert.equal(params.get('sortBy'), null);
            assert.equal(params.get('cql_filter'), null);
            assert.equal(params.get('srsName'), 'CRS:84');
            assert.equal(params.get('maxFeatures'), '1');
            const exact = params.get('featureID');
            if (exact) {
                assert.ok(ids.includes(exact));
                return response([feature(exact)]);
            }
            assert.equal(params.get('bbox'), '-101.2001,19.7049,-101.1989,19.7061,CRS:84');
            return response([feature(ids[Number(params.get('startIndex'))])], 2);
        } });
        const bounds = await adapter.queryBounds([-101.2001, 19.7049, -101.1989, 19.7061]);
        assert.equal(bounds.complete, true);
        assert.deepEqual(bounds.features.map(item => item.id), ids.map(id => descriptor.idPrefix + id));
        assert.deepEqual(calls.filter(params => params.has('bbox')).map(params => params.get('startIndex')), [null, '1']);
        assert.deepEqual(calls.filter(params => params.has('featureID')).map(params => params.get('featureID')), ids);
        const first = await adapter.queryIds([descriptor.idPrefix + ids[0]]);
        const second = await adapter.queryIds([descriptor.idPrefix + ids[0]]);
        assert.deepEqual(first, second);
        assert.deepEqual(first.features[0].geometry, geometry);
        assert.equal(first.features[0].properties.sourceParcelId, ids[0]);
        assert.deepEqual(first.features[0].properties.sourceProperties, {});
        assert.deepEqual(first.absentIds, []);
        await assert.rejects(adapter.queryIds(['FOREIGN-' + ids[0]]), /different source/);
        await assert.rejects(adapter.queryIds([descriptor.idPrefix + "invalid' OR 1=1"]), /Invalid parcel ID/);
        assert.equal(calls.length, 6);
    });
}

test('Morelia rejects repeated native feature IDs instead of publishing an incomplete bounds result', async () => {
    const adapter = createParcelSource({ ...descriptor, pageSize: 1 }, { fetchImpl: async () => response([feature(ids[0])], 2) });
    await assert.rejects(adapter.queryBounds([-101.201, 19.704, -101.198, 19.707]), /repeated or omitted a feature ID/);
});

test('Morelia fails closed when a bounds feature ID vanishes or its exact-read geometry changes', async () => {
    const changed = structuredClone(geometry);
    changed.coordinates[0][1][0] -= 0.00001;
    for (const exact of [[], [feature(ids[0], changed)]]) {
        const adapter = createParcelSource(descriptor, { fetchImpl: async input =>
            response(new URL(input).searchParams.has('featureID') ? exact : [feature(ids[0])]) });
        await assert.rejects(adapter.queryBounds([-101.201, 19.704, -101.198, 19.707]),
            { code: 'parcel-source-unstable-identity' });
    }
});

test('Morelia browser profile uses the bounded existing relay without a direct CORS attempt', async () => {
    const url = new URL(descriptor.endpoint);
    url.search = new URLSearchParams({ service: 'WFS', version: '1.1.0', request: 'GetFeature',
        typeName: descriptor.featureType, srsName: 'CRS:84', outputFormat: 'application/json',
        propertyName: 'geom', maxFeatures: '1', featureID: ids[0] });
    const calls = [];
    const fetchImpl = createBrowserProviderFetch(descriptor, { relayBase: 'https://app.example/api', fetchImpl: async (input, init) => {
        calls.push(String(input));
        assert.equal(String(input), `https://app.example/api/parcel-provider-relay/${descriptor.id}`);
        assert.equal(init.method, 'POST');
        const request = validateParcelProviderRelayRequest(descriptor.id, JSON.parse(init.body), { sources: [descriptor] });
        assert.equal(request.timeoutMs, 45000);
        assert.equal(request.maxResponseBytes, 16777216);
        return response([]);
    } });
    assert.equal((await fetchImpl(url, { headers: { Accept: 'application/json' } })).status, 200);
    assert.equal(calls.length, 1);
});
