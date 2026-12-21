// Verify compact native-key reads, preserved rings, and Xuchang's fixed HTTP relay boundary.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories, createBrowserProviderFetch } from '../parcels/browser-source-runtime.js';
import { createProviderRelayFetch, validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';
import { XUCHANG_SOURCE_ID, XUCHANG_ENDPOINT } from '../parcels/xuchang-transport.js';
import { createSourceRequestQueue } from '../parcels/source-request-pacing.js';

const descriptor = {
    id: XUCHANG_SOURCE_ID, adapter: 'arcgis', endpoint: XUCHANG_ENDPOINT,
    idPrefix: 'CN-XUCHANG-ZD-', idField: 'ZDTYBM', objectIdField: 'OBJECTID',
    idType: 'string', idPattern: '^[0-9]{12}GB[0-9]{5}$', outFields: ['OBJECTID', 'ZDTYBM'],
    boundsQueryMode: 'object-ids', idsQueryMode: 'single-equality', idBatchSize: 1,
    queryFormat: 'esri-json', browserTransport: 'relay', maxResponseBytes: 1048576
};
const key = '411002005013GB00200', id = descriptor.idPrefix + key;
// Synthetic test geometry, not provider evidence.
const rings = [[[113.803,34.023],[113.803,34.024],[113.804,34.024],
    [113.804,34.023],[113.803,34.023]]];
function provider({ badManifest = false } = {}) {
    const calls = [];
    return { calls, fetchImpl: async input => {
        const url = new URL(input), q = url.searchParams;
        calls.push(url);
        assert.equal(url.origin + url.pathname, XUCHANG_ENDPOINT);
        assert.equal(q.get('f'), 'json');
        assert.ok(['OBJECTID', 'OBJECTID,ZDTYBM'].includes(q.get('outFields')));
        let data;
        if (q.get('returnCountOnly') === 'true') data = { count: 1 };
        else if (q.get('returnIdsOnly') === 'true') data = {
            objectIdFieldName: 'OBJECTID', objectIds: badManifest ? [] : [29626]
        };
        else {
            assert.equal(q.get('objectIds'), '29626');
            assert.equal(q.get('outSR'), '4326');
            assert.equal(q.get('returnTrueCurves'), 'true');
            for (const field of ['geometryPrecision', 'maxAllowableOffset', 'quantizationParameters', 'resultOffset']) {
                assert.equal(q.has(field), false);
            }
            data = { geometryType: 'esriGeometryPolygon', spatialReference: { wkid: 4326 },
                features: [{ attributes: { OBJECTID: 29626, ZDTYBM: key }, geometry: { rings } }] };
        }
        return new Response(JSON.stringify(data));
    } };
}

test('backend and browser preserve native codes and every ring across independent exact reads', async () => {
    for (const factory of [createParcelSource, browserParcelFactories.arcgis]) {
        const p = provider();
        for (let i = 0; i < 2; i++) {
            const read = await factory(descriptor, { fetchImpl: p.fetchImpl }).queryIds([id]);
            assert.equal(read.complete, true);
            assert.deepEqual(read.absentIds, []);
            assert.equal(read.features[0].id, id);
            assert.equal(read.features[0].properties.sourceParcelId, key);
            assert.deepEqual(read.features[0].geometry, { type: 'Polygon', coordinates: rings });
        }
        assert.equal(p.calls.length, 6);
        for (const url of p.calls.filter(url => !url.searchParams.has('objectIds'))) {
            assert.equal(url.searchParams.get('where'), `ZDTYBM='${key}'`);
        }
    }
});

test('incomplete manifests fail without claiming absence', async () => {
    await assert.rejects(createParcelSource(descriptor, provider({ badManifest: true })).queryIds([id]), /object-ID list/);
});

test('HTTP exception rejects other sources, unsafe fields, ports, paths and POST', async () => {
    for (const changes of [{ id: 'other-source' }, { endpoint: XUCHANG_ENDPOINT + '/other' },
        { outFields: ['OBJECTID', 'ZDTYBM', 'OWNER'] }, { browserTransport: undefined }]) {
        assert.throws(() => createParcelSource({ ...descriptor, ...changes }), /Invalid ArcGIS/);
    }
    const url = XUCHANG_ENDPOINT + '?f=json&where=1%3D1&outFields=OBJECTID&returnCountOnly=true';
    const options = { sources: [descriptor] };
    assert.equal(validateParcelProviderRelayRequest(descriptor.id, { url }, options).target.href, url);
    for (const changed of [url.replace('7878', '7879'), url.replace('/query?', '/query/other?'),
        url.replace('outFields=OBJECTID', 'outFields=OWNER'), url + '&outFields=OWNER', url + '&OUTFIELDS=OWNER']) {
        assert.throws(() => validateParcelProviderRelayRequest(descriptor.id, { url: changed }, options));
    }
    assert.throws(() => validateParcelProviderRelayRequest(descriptor.id, { url, method: 'POST', body: '' }, options));
    const fetchImpl = createBrowserProviderFetch(descriptor, { relayBase: 'https://backend.example',
        fetchImpl: async (target, init) => {
            assert.equal(target, `https://backend.example/parcel-provider-relay/${descriptor.id}`);
            const envelope = JSON.parse(init.body);
            assert.equal(validateParcelProviderRelayRequest(descriptor.id, envelope, options).target.href, url);
            return new Response('{"count":1}');
        } });
    assert.deepEqual(await (await fetchImpl(url)).json(), { count: 1 });
});

test('relay uses HTTP on the fixed port after public DNS validation', async () => {
    let calls = 0;
    const fetchImpl = createProviderRelayFetch({
        requestImpl: () => { throw new Error('Expected HTTP'); },
        httpRequestImpl: (options, callback) => {
            calls++;
            assert.equal(options.hostname, 'www.xcbdc.org.cn');
            assert.equal(options.port, '7878');
            const request = new EventEmitter(); request.destroy = () => {};
            request.end = () => {
                const incoming = new PassThrough(); incoming.statusCode = 200; incoming.headers = {};
                callback(incoming); incoming.end('{"count":1}');
            };
            return request;
        }
    });
    const url = new URL(XUCHANG_ENDPOINT + '?f=json&outFields=OBJECTID&returnCountOnly=true');
    assert.deepEqual(await (await fetchImpl(url)).json(), { count: 1 });
    assert.equal(calls, 1);
    const privateFetch = createProviderRelayFetch({ lookupImpl: async () => [{ address: '127.0.0.1', family: 4 }] });
    await assert.rejects(privateFetch(url), /not public/);
});

test('shared request budget paces concurrent reads and remains usable after failure', async () => {
    let clock = 0;
    const starts = [];
    const queue = createSourceRequestQueue({ now: () => clock, wait: async ms => { clock += ms; } });
    const request = fail => () => { starts.push(clock); if (fail) throw new Error('Provider failed'); return 'live'; };
    const results = await Promise.allSettled([
        queue(XUCHANG_ENDPOINT, 1100, request(true)),
        queue(XUCHANG_ENDPOINT, 1100, request(false)),
        queue(XUCHANG_ENDPOINT, 1100, request(false))
    ]);
    assert.deepEqual(starts, [0, 1100, 2200]);
    assert.deepEqual(results.map(result => result.status), ['rejected', 'fulfilled', 'fulfilled']);
    assert.equal(results[2].value, 'live');
    assert.throws(() => createParcelSource({ ...descriptor, minRequestIntervalMs: 0 }), /Invalid ArcGIS/);
});
