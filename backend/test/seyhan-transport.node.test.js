import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
import { createProviderRelayFetch, validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';
import { SEYHAN_SOURCE_ID, SEYHAN_ENDPOINT, isSeyhanSource } from '../parcels/seyhan-transport.js';

const descriptor = {
    id: SEYHAN_SOURCE_ID, endpoint: SEYHAN_ENDPOINT, adapter: 'arcgis',
    idField: 'GLOBALID', idType: 'string', objectIdField: 'OBJECTID',
    idPrefix: 'TR-SEYHAN-', outFields: ['GLOBALID', 'OBJECTID'],
    boundsQueryMode: 'offset', idsQueryMode: 'offset', queryFormat: 'geojson',
    browserTransport: 'relay', idBatchSize: 3, pageSize: 100, maxResponseBytes: 16777216
};
const nativeId = '{12345678-1234-1234-1234-123456789ABC}';
const canonicalId = descriptor.idPrefix + nativeId;
// Synthetic geometry, independent of retained source proof.
const geometry = { type: 'Polygon', coordinates: [[[35.27, 37.01], [35.28, 37.01],
    [35.28, 37.02], [35.27, 37.02], [35.27, 37.01]]] };
const query = new URL(`${SEYHAN_ENDPOINT}/query?${new URLSearchParams({
    where: `GLOBALID IN ('${nativeId}')`, outFields: 'GLOBALID,OBJECTID',
    returnGeometry: 'true', outSR: '4326', f: 'geojson', orderByFields: 'OBJECTID',
    resultRecordCount: '100', resultOffset: '0'
})}`);
const validate = (url = query, change = {}, input = {}) => validateParcelProviderRelayRequest(SEYHAN_SOURCE_ID,
    { url: String(url), ...input }, { sources: [{ ...descriptor, ...change }] });

test('Seyhan backend and browser preserve native GUID braces and complete geometry over bounded GET reads', async () => {
    for (const factory of [createParcelSource, browserParcelFactories.arcgis]) {
        const source = factory(descriptor, { fetchImpl: async (input, init) => {
            const checked = validate(input);
            assert.equal(checked.method, 'GET');
            assert.equal(init.method, undefined);
            assert.equal(checked.target.searchParams.get('where'), `GLOBALID IN ('${nativeId}')`);
            return new Response(JSON.stringify({ type: 'FeatureCollection', features: [{
                type: 'Feature', properties: { GLOBALID: nativeId, OBJECTID: 7 }, geometry
            }] }));
        } });
        const read = await source.queryIds([canonicalId]);
        assert.equal(read.complete, true);
        assert.deepEqual(read.absentIds, []);
        assert.equal(read.features[0].id, canonicalId);
        assert.equal(read.features[0].properties.sourceParcelId, nativeId);
        assert.deepEqual(read.features[0].geometry, geometry);
    }
});

test('Seyhan HTTP exception rejects altered sources, fields, operations and arbitrary destinations', () => {
    assert.equal(isSeyhanSource(descriptor), true);
    for (const change of [
        { endpoint: 'http://example.test/MapServer/4' }, { id: 'another-source' },
        { browserTransport: 'direct' }, { outFields: ['GLOBALID', 'OWNER'] },
        { idQueryBraces: true }, { idBatchSize: 80 }
    ]) {
        assert.equal(isSeyhanSource({ ...descriptor, ...change }), false);
        assert.throws(() => createParcelSource({ ...descriptor, ...change }), /Invalid ArcGIS/);
        assert.throws(() => validate(query, change));
    }
    for (const [key, value] of [['outFields', '*'], ['outFields', 'GLOBALID,OWNER'], ['f', 'html'],
        ['outSR', '5256'], ['where', '1=1; DELETE FROM PARSEL'], ['token', 'unexpected']]) {
        const url = new URL(query);
        url.searchParams.set(key, value);
        assert.throws(() => validate(url));
    }
    const duplicate = new URL(query);
    duplicate.searchParams.append('outFields', 'OWNER');
    assert.throws(() => validate(duplicate));
    assert.throws(() => validate(SEYHAN_ENDPOINT));
    assert.throws(() => validate(query, {}, { method: 'POST', body: 'where=1%3D1' }));
});

test('Seyhan relay transport uses HTTP for the validated query and retains public-DNS protection', async () => {
    let requests = 0;
    const transport = createProviderRelayFetch({
        lookupImpl: async () => [{ address: '8.8.8.8', family: 4 }],
        requestImpl: () => { throw new Error('Unexpected HTTPS transport'); },
        httpRequestImpl: (options, callback) => {
            requests++;
            assert.equal(options.hostname, 'gispya.seyhan.bel.tr');
            assert.equal(options.port, 80);
            assert.equal(options.method, 'GET');
            assert.equal(options.path, query.pathname + query.search);
            const request = new EventEmitter();
            request.destroy = () => {};
            request.end = () => {
                const incoming = new PassThrough();
                incoming.headers = { 'content-type': 'application/json' };
                incoming.statusCode = 200;
                callback(incoming);
                incoming.end('{"type":"FeatureCollection","features":[]}');
            };
            return request;
        }
    });
    assert.deepEqual(await (await transport(validate().target)).json(), { type: 'FeatureCollection', features: [] });
    assert.equal(requests, 1);
    const privateDns = createProviderRelayFetch({ lookupImpl: async () => [{ address: '127.0.0.1', family: 4 }] });
    await assert.rejects(privateDns(query), error => error.status === 403);
    await assert.rejects(transport(new URL(SEYHAN_ENDPOINT)), error => error.status === 400);
});
