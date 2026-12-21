// Exercise safe Melaka HTTP transport and unchanged native UPI geometry in both runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
import { validateParcelProviderRelayRequest, createProviderRelayFetch } from '../parcels/provider-relay.js';
import { MELAKA_SOURCE_ID, MELAKA_ENDPOINT, isMelakaSource, isMelakaQueryUrl } from '../parcels/melaka-transport.js';

const descriptor = {
    id: MELAKA_SOURCE_ID, endpoint: MELAKA_ENDPOINT, adapter: 'arcgis',
    idField: 'UPI', objectIdField: 'OBJECTID', idType: 'string', idPattern: '^[0-9]+$',
    idPrefix: 'MY-MELAKA-UPI-', outFields: ['OBJECTID', 'UPI'],
    queryFormat: 'geojson', boundsQueryMode: 'object-ids', idsQueryMode: 'object-ids',
    browserTransport: 'relay', pageSize: 1, idBatchSize: 3, maxBboxKm2: 4
};
const nativeId = '040103000110', id = descriptor.idPrefix + nativeId;
const geometry = { type: 'Polygon', coordinates: [[[102.24, 2.23], [102.241, 2.23],
    [102.241, 2.231], [102.24, 2.231], [102.24, 2.23]]] };
const validate = (url, overrides = {}) => validateParcelProviderRelayRequest(MELAKA_SOURCE_ID,
    { url: String(url) }, { sources: [{ ...descriptor, ...overrides }] });
const query = new URL(`${MELAKA_ENDPOINT}/query?${new URLSearchParams({
    where: `UPI IN ('${nativeId}')`, outFields: 'OBJECTID', returnGeometry: 'false',
    f: 'json', returnCountOnly: 'true'
})}`);

for (const [runtime, create] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${runtime}: Melaka repeats exact native UPI and bounded reads without changing geometry`, async () => {
        const calls = [];
        const source = await create(descriptor, { fetchImpl: async input => {
            const checked = validate(input), q = checked.target.searchParams;
            assert.equal(checked.method, 'GET');
            calls.push(q);
            const body = q.get('returnCountOnly') === 'true' ? { count: 1 }
                : q.get('returnIdsOnly') === 'true' ? { objectIdFieldName: 'OBJECTID', objectIds: [248] }
                : { type: 'FeatureCollection', features: [{ type: 'Feature',
                    properties: { OBJECTID: 248, UPI: nativeId }, geometry }] };
            return new Response(JSON.stringify(body));
        } });
        const first = await source.queryIds([id]), second = await source.queryIds([id]);
        assert.equal(first.complete, true);
        assert.deepEqual(first, second);
        assert.equal(first.features[0].id, id);
        assert.equal(first.features[0].properties.sourceParcelId, nativeId);
        assert.deepEqual(first.features[0].geometry, geometry);
        const bounds = await source.queryBounds([102.239, 2.229, 102.242, 2.232]);
        assert.equal(bounds.complete, true);
        assert.deepEqual(bounds.features[0].geometry, geometry);
        assert.equal(calls.filter(q => q.get('objectIds') === '248').length, 3);
        assert.equal(calls[0].get('where'), `UPI IN ('${nativeId}')`);
    });
}

test('Melaka exception permits only fixed source, safe attributes and bounded manifests', async () => {
    assert.equal(isMelakaSource(descriptor), true);
    assert.equal(isMelakaSource({ ...descriptor, idBatchSize: 1 }), true);
    assert.equal(isMelakaQueryUrl(query), true);
    for (const overrides of [{ id: 'other' }, { endpoint: 'http://example.test/layer' },
        { outFields: ['UPI', 'OWNER'] }, { browserTransport: 'direct' }]) {
        assert.equal(isMelakaSource({ ...descriptor, ...overrides }), false);
        assert.throws(() => createParcelSource({ ...descriptor, ...overrides }));
        assert.throws(() => validate(query, overrides));
    }
    for (const [key, value] of [['outFields', '*'], ['outFields', 'UPI,NAMAPEMILI'],
        ['where', '1=1'], ['where', "UPI IN ('1');DELETE FROM lots"], ['token', 'secret']]) {
        const changed = new URL(query); changed.searchParams.set(key, value);
        assert.equal(isMelakaQueryUrl(changed), false);
        assert.throws(() => validate(changed));
    }
    const repeated = new URL(query); repeated.searchParams.append('outFields', 'OWNER');
    assert.equal(isMelakaQueryUrl(repeated), false);
    assert.equal(isMelakaQueryUrl(new URL(MELAKA_ENDPOINT)), false);
    const privateDns = createProviderRelayFetch({ lookupImpl: async () => [{ address: '127.0.0.1', family: 4 }] });
    await assert.rejects(privateDns(query), error => error.status === 403);
});
