// Ipoh uses the existing ArcGIS factories with native UPI strings and a verified byte relay.
// Coordinates are synthetic; retained provider proof lives only in qualification evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories, createBrowserProviderFetch } from '../parcels/browser-source-runtime.js';
import { validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';

const descriptor = {
    id: 'my-perak-forestry-cadastral-lots', adapter: 'arcgis',
    endpoint: 'https://geoformatik.forestry.gov.my/arcgis/rest/services/PERAK_SDE/MapServer/79',
    idField: 'UPI', objectIdField: 'OBJECTID', idType: 'string', idPrefix: 'MY-PERAK-UPI-',
    idPattern: '^[0-9]{1,32}$', outFields: ['OBJECTID', 'UPI'],
    boundsQueryMode: 'object-ids', idsQueryMode: 'object-ids',
    pageSize: 200, maxFeatures: 3000, maxBboxKm2: 1, maxResponseBytes: 16 * 1024 * 1024,
    caCertificate: './certificates/globalsign-rsa-ov-ssl-ca-2018.pem', browserTransport: 'relay'
};
const geometry = { type: 'Polygon', coordinates: [[[101.1,4.6],[101.1001,4.6],
    [101.1001,4.6001],[101.1,4.6001],[101.1,4.6]]] };
const nativeId = '0803430006602', canonicalId = descriptor.idPrefix + nativeId;

for (const [runtime, create] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${runtime}: UPI leading zeros and complete geometry survive repeated exact reads`, async () => {
        const calls = [];
        const source = create(descriptor, { fetchImpl: async input => {
            const url = new URL(input), params = url.searchParams;
            assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
            calls.push(params);
            if (params.get('returnCountOnly') === 'true') return Response.json({ count: 1 });
            if (params.get('returnIdsOnly') === 'true') return Response.json({ objectIdFieldName: 'OBJECTID', objectIds: [12440] });
            assert.equal(params.get('outFields'), 'OBJECTID,UPI');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.has('geometryPrecision'), false);
            assert.equal(params.get('objectIds'), '12440');
            return Response.json({ type: 'FeatureCollection', features: [{ type: 'Feature',
                properties: { OBJECTID: 12440, UPI: nativeId }, geometry }] });
        } });
        const first = await source.queryIds([canonicalId]);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.equal(first.features[0].id, canonicalId);
        assert.equal(first.features[0].properties.sourceParcelId, nativeId);
        assert.deepEqual(first.features[0].geometry, geometry);
        assert.deepEqual(await source.queryIds([canonicalId]), first);
        assert.equal(calls.length, 6);
        assert.equal(calls[0].get('where'), "UPI IN ('0803430006602')");
    });

    test(`${runtime}: a truncated native object manifest fails instead of hiding parcels`, async () => {
        const source = create(descriptor, { fetchImpl: async input => Response.json(
            new URL(input).searchParams.get('returnCountOnly') === 'true' ? { count: 2 }
                : { objectIdFieldName: 'OBJECTID', objectIds: [12440] }) });
        await assert.rejects(source.queryIds([canonicalId]), /incomplete or invalid object-ID list/);
    });
}

test('Ipoh browser relay retains the bounded safe query and 16 MiB limit', async () => {
    const target = descriptor.endpoint + '/query?' + new URLSearchParams({ where: "UPI IN ('0803430006602')",
        returnGeometry: 'true', outFields: 'OBJECTID,UPI', outSR: '4326', f: 'geojson', resultRecordCount: '3' });
    const calls = [];
    const fetchProvider = createBrowserProviderFetch(descriptor, { relayBase: '/api',
        fetchImpl: async (url, init) => { calls.push({ url, init }); return Response.json({ count: 1 }); } });
    await fetchProvider(target);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, '/api/parcel-provider-relay/' + descriptor.id);
    assert.equal(calls[0].init.method, 'POST');
    const validated = validateParcelProviderRelayRequest(descriptor.id, JSON.parse(calls[0].init.body), { sources: [descriptor] });
    assert.equal(validated.maxResponseBytes, 16 * 1024 * 1024);
    assert.equal(validated.target.href, new URL(target).href);
});
