import test from 'node:test';
import assert from 'node:assert/strict';
import { createWfsParcelSource } from '../parcels/wfs-source.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = { id: 'mt-pa-lra-registered-land-parcels-wfs', adapter: 'wfs',
    wfsProfile: 'haleconnect-inspire-v1',
    endpoint: 'https://haleconnect.com/ows/services/org.1261.9e965259-f5a1-4e3e-8a64-41281f4d7ffe_wfs',
    featureType: 'cp:CadastralParcel', idPrefix: 'MT-LRA-', responseSrid: 4326,
    outFields: [], pageSize: 1000, maxResponseBytes: 1048576 };
const geometry = { type: 'Polygon', coordinates: [[[14.516,35.901],[14.516,35.901],
    [14.517,35.901],[14.517,35.902],[14.516,35.901]]] };
const row = (id = 'CP_1_2', overrides = {}) => ({ type: 'Feature', id, geometry,
    properties: { inspireId: { Identifier: { localId: id } }, label: 'discard' }, ...overrides });
const response = features => new Response(JSON.stringify({ type: 'FeatureCollection', features }));
function fixture(responses, overrides = {}, factory = createWfsParcelSource) {
    const requests = [];
    const source = factory({ ...descriptor, ...overrides }, { fetchImpl: async (url, options) => {
        requests.push({ url: new URL(url), options });
        assert.ok(responses.length, 'Unexpected request');
        return responses.shift();
    } });
    return { source, requests };
}

test('backend and browser factories use native exact reads without attributes or geometry changes', async () => {
    for (const factory of [createWfsParcelSource, browserParcelFactories.wfs]) {
        const { source, requests } = fixture([response([row()]), response([row()])], {}, factory);
        const first = await source.queryIds(['MT-LRA-CP_1_2']);
        const second = await source.queryIds(['MT-LRA-CP_1_2']);
        assert.deepEqual(first, second);
        assert.equal(first.complete, true);
        assert.deepEqual(first.features[0].geometry, geometry);
        assert.deepEqual(first.features[0].properties.sourceProperties, {});
        assert.equal(first.features[0].properties.sourceParcelId, 'CP_1_2');
        assert.ok(requests.every(({ url, options }) => url.searchParams.get('resourceId') === 'CP_1_2'
            && url.searchParams.get('propertyName') === 'geometry' && url.searchParams.get('count') === '2'
            && url.searchParams.get('srsName') === 'EPSG:4326'
            && url.searchParams.get('outputFormat') === 'application/geo+json'
            && options.cache === 'no-store' && options.redirect === 'error'));
    }
});

test('bounds are longitude,latitude; absent counts never permit a saturated response', async () => {
    const { source, requests } = fixture([response([row()]), response([row(), row('CP_2_3')])], { pageSize: 2 });
    assert.equal((await source.queryBounds([14.515,35.9,14.518,35.903])).features.length, 1);
    assert.equal(requests[0].url.searchParams.get('bbox'), '14.515,35.9,14.518,35.903,EPSG:4326');
    await assert.rejects(source.queryBounds([14.515,35.9,14.518,35.903]), /truncated/);
});

test('rejects duplicate, foreign, conflicting and invalid exact polygon responses', async () => {
    for (const rows of [[row(),row()], [row('CP_3_4')],
        [row('CP_1_2', { properties: { inspireId: { Identifier: { localId: 'CP_9_9' } } } })],
        [row('CP_1_2', { geometry: { type: 'Point', coordinates: [14.516,35.901] } })]]) {
        await assert.rejects(fixture([response(rows)]).source.queryIds(['MT-LRA-CP_1_2']));
    }
    const duplicate = fixture([response([row(),row()])]);
    await assert.rejects(duplicate.source.queryBounds([14.515,35.9,14.518,35.903]), /duplicate/);
});

test('explicit absence, full-batch validation, HTTP errors and streamed byte caps', async () => {
    const { source, requests } = fixture([response([])]);
    assert.deepEqual((await source.queryIds(['MT-LRA-CP_1_2'])).absentIds, ['MT-LRA-CP_1_2']);
    await assert.rejects(source.queryIds(['MT-LRA-CP_1_2','foreign']), /Invalid parcel ID/);
    assert.equal(requests.length, 1);
    await assert.rejects(fixture([new Response('', { status: 403 })]).source.queryIds(['MT-LRA-CP_1_2']),
        error => error.code === 'parcel-source-blocked');
    await assert.rejects(fixture([response([row()])], { maxResponseBytes: 20 }).source.queryIds(['MT-LRA-CP_1_2']), /byte limit/);
});
