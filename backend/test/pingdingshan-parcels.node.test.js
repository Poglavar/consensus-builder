import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories, createBrowserProviderFetch } from '../parcels/browser-source-runtime.js';
import { createProviderRelayFetch, validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';
import { PINGDINGSHAN_SOURCE_ID, PINGDINGSHAN_ENDPOINT } from '../parcels/pingdingshan-transport.js';

const descriptor = {
    id: PINGDINGSHAN_SOURCE_ID, adapter: 'arcgis', endpoint: PINGDINGSHAN_ENDPOINT,
    idPrefix: 'CN-PINGDINGSHAN-ZD-', idField: 'ZDTYBM', objectIdField: 'OBJECTID',
    idType: 'string', idPattern: '^[0-9A-Z]{19}$', outFields: ['OBJECTID', 'ZDTYBM'],
    boundsQueryMode: 'object-ids', idsQueryMode: 'single-equality', idBatchSize: 1, pageSize: 80,
    queryFormat: 'esri-json', browserTransport: 'relay', maxResponseBytes: 1048576
};
const key = '410403003001GB00019', id = descriptor.idPrefix + key;
// Synthetic clockwise geometry; no downloaded source proof is used by these tests.
const rings = [[[113.31,33.74],[113.31,33.741],[113.311,33.741],
    [113.311,33.74],[113.31,33.74]]];
const relay = url => validateParcelProviderRelayRequest(descriptor.id, { url: String(url) }, { sources: [descriptor] });
function provider({ badManifest = false } = {}) {
    const calls = [];
    return { calls, fetchImpl: async (input, init) => {
        const url = new URL(input), q = url.searchParams;
        calls.push(url);
        assert.equal(relay(url).method, 'GET');
        assert.equal(init.method, undefined);
        let data;
        if (q.get('returnCountOnly') === 'true') data = { count: 1 };
        else if (q.get('returnIdsOnly') === 'true') data = { objectIdFieldName: 'OBJECTID', objectIds: badManifest ? [] : [533] };
        else {
            assert.equal(q.get('objectIds'), '533');
            for (const field of ['geometryPrecision', 'maxAllowableOffset', 'quantizationParameters', 'resultOffset']) assert.equal(q.has(field), false);
            data = { geometryType: 'esriGeometryPolygon', spatialReference: { wkid: 4326 },
                features: [{ attributes: { OBJECTID: 533, ZDTYBM: key }, geometry: { rings } }] };
        }
        return new Response(JSON.stringify(data));
    } };
}

test('backend and browser share complete manifests, exact native IDs and unchanged rings', async () => {
    for (const factory of [createParcelSource, browserParcelFactories.arcgis]) {
        const p = provider();
        const source = factory(descriptor, { fetchImpl: p.fetchImpl });
        for (let i = 0; i < 2; i++) {
            const read = await source.queryIds([id]);
            assert.equal(read.complete, true);
            assert.deepEqual(read.absentIds, []);
            assert.equal(read.features[0].id, id);
            assert.equal(read.features[0].properties.sourceParcelId, key);
            assert.deepEqual(read.features[0].geometry, { type: 'Polygon', coordinates: rings });
        }
        const bounded = await source.queryBounds([113.31,33.74,113.311,33.741]);
        assert.equal(bounded.features[0].id, id);
        assert.equal(p.calls.length, 9);
    }
    await assert.rejects(createParcelSource(descriptor, provider({ badManifest: true })).queryIds([id]), /object-ID list/);
});

test('HTTP exception restricts source, safe fields, bounded predicates, methods and destination', async () => {
    const url = PINGDINGSHAN_ENDPOINT + '?' + new URLSearchParams({ where: `ZDTYBM='${key}'`,
        outFields: 'OBJECTID', returnGeometry: 'false', returnCountOnly: 'true', f: 'json' });
    assert.equal(relay(url).target.href, url);
    for (const changes of [{ id: 'other' }, { endpoint: PINGDINGSHAN_ENDPOINT + '/other' },
        { outFields: ['OBJECTID', 'ZDTYBM', 'OWNER'] }, { browserTransport: undefined },
        { pageSize: 1000 }, { idBatchSize: 80 }]) {
        assert.throws(() => createParcelSource({ ...descriptor, ...changes }), /Invalid ArcGIS/);
    }
    for (const changed of [url.replace('7889','7890'), url.replace('/query?','/query/other?'),
        url.replace('outFields=OBJECTID','outFields=OWNER'), url + '&outFields=OWNER',
        url.replace(/where=[^&]+/, 'where=1%3D1'), url + '&token=unexpected']) assert.throws(() => relay(changed));
    assert.throws(() => validateParcelProviderRelayRequest(descriptor.id,
        { url, method: 'POST', body: '' }, { sources: [descriptor] }));
    const fetchImpl = createBrowserProviderFetch(descriptor, { relayBase: 'https://backend.example', fetchImpl: async (target, init) => {
        assert.equal(target, `https://backend.example/parcel-provider-relay/${descriptor.id}`);
        assert.equal(relay(JSON.parse(init.body).url).target.href, url);
        return new Response('{"count":1}');
    } });
    assert.deepEqual(await (await fetchImpl(url)).json(), { count: 1 });
});

test('relay uses the fixed HTTP port and preserves public-DNS validation', async () => {
    let calls = 0;
    const fetchImpl = createProviderRelayFetch({ lookupImpl: async () => [{ address: '8.8.8.8', family: 4 }],
        requestImpl: () => { throw new Error('Expected HTTP'); }, httpRequestImpl: (options, callback) => {
            calls++;
            assert.equal(options.hostname, 'ycbs.pdsbdcdj.cn');
            assert.equal(options.port, '7889');
            const request = new EventEmitter(); request.destroy = () => {};
            request.end = () => {
                const incoming = new PassThrough(); incoming.statusCode = 200; incoming.headers = {};
                callback(incoming); incoming.end('{"count":1}');
            };
            return request;
        } });
    const url = new URL(PINGDINGSHAN_ENDPOINT + '?' + new URLSearchParams({ where: `ZDTYBM='${key}'`,
        outFields: 'OBJECTID', returnGeometry: 'false', returnCountOnly: 'true', f: 'json' }));
    assert.deepEqual(await (await fetchImpl(url)).json(), { count: 1 });
    assert.equal(calls, 1);
    const privateFetch = createProviderRelayFetch({ lookupImpl: async () => [{ address: '127.0.0.1', family: 4 }] });
    await assert.rejects(privateFetch(url), /not public/);
});
