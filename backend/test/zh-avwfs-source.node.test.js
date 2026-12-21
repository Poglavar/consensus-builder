import test from 'node:test';
import assert from 'node:assert/strict';
import { createWfsParcelSource } from '../parcels/wfs-source.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
import { LV95_PROJECTION } from '../parcels/zh-avwfs-source.js';

const descriptor = { id: 'ch-zh-geoinformation-avwfs-liegenschaften', adapter: 'wfs',
    wfsProfile: 'zh-avwfs-lv95-v1', endpoint: 'https://maps.zh.ch/wfs/AVZHWFS',
    featureType: 'ms:liegenschaften_f', geometryField: 'geometry', idField: 'egris_egrid',
    idType: 'string', idPrefix: 'CH-ZH-AV-EGRID-', outFields: ['egris_egrid'],
    boundsSrid: 2056, responseSrid: 2056, projection: LV95_PROJECTION, pageSize: 1 };
const ids = ['CH958899779165', 'CH499977879173'];
// Synthetic LV95 fixture: multipart geometry, including an interior ring.
const geometry = { type: 'MultiPolygon', coordinates: [
    [[[2683200,1247200],[2683220,1247200],[2683220,1247220],[2683200,1247220],[2683200,1247200]],
        [[2683205,1247205],[2683205,1247210],[2683210,1247210],[2683210,1247205],[2683205,1247205]]],
    [[[2683240,1247200],[2683250,1247200],[2683250,1247210],[2683240,1247200]]]
] };
const raw = native => ({ type: 'Feature', properties: { egris_egrid: native, irrelevant: 'discard' }, geometry });
const hits = count => new Response(`<wfs:FeatureCollection numberMatched="${count}" numberReturned="0"/>`);
const page = (features, crs = 2056) => new Response(JSON.stringify({ type: 'FeatureCollection',
    crs: { type: 'name', properties: { name: `urn:ogc:def:crs:EPSG::${crs}` } }, features }));
function fixture(responses, changes = {}, factory = createWfsParcelSource) {
    const requests = [];
    const source = factory({ ...descriptor, ...changes }, { fetchImpl: async (url, options) => {
        requests.push({ url: new URL(url), options });
        assert.ok(responses.length, 'Unexpected provider request');
        return responses.shift();
    } });
    return { source, requests };
}

test('backend and browser WFS factories use exact EGRID filters and preserve every ring/part', async () => {
    for (const factory of [createWfsParcelSource, browserParcelFactories.wfs]) {
        const { source, requests } = fixture([hits(2), page([raw(ids[1])]), page([raw(ids[0])]), hits(2)], {}, factory);
        const before = JSON.stringify(geometry);
        const result = await source.queryIds(ids.map(id => descriptor.idPrefix + id));
        assert.equal(result.complete, true);
        assert.deepEqual(result.absentIds, []);
        assert.equal(result.features.length, 2);
        const output = result.features[0];
        assert.equal(output.geometry.coordinates.length, 2);
        assert.deepEqual(output.geometry.coordinates.map(p => p.map(r => r.length)), [[5,5],[4]]);
        const [lon, lat] = output.geometry.coordinates[0][0][0];
        assert.ok(lon > 8.53 && lon < 8.55 && lat > 47.36 && lat < 47.38);
        assert.equal(JSON.stringify(geometry), before);
        assert.deepEqual(output.properties.sourceProperties, { egris_egrid: ids[1] });
        assert.ok(requests.every(({ url, options }) => url.searchParams.get('filter').includes('<fes:Or>')
            && url.searchParams.get('propertyName') === 'egris_egrid,geometry'
            && url.searchParams.get('srsName') === 'EPSG:2056' && options.redirect === 'error' && options.cache === 'no-store'));
        assert.deepEqual(requests.filter(r => r.url.searchParams.has('startIndex')).map(r => r.url.searchParams.get('startIndex')), ['0','1']);
    }
});

test('bounds go to native east/north LV95 and empty answers require two matching counts', async () => {
    const { source, requests } = fixture([hits(0), hits(0)]);
    assert.equal((await source.queryBounds([8.53,47.37,8.531,47.371])).features.length, 0);
    const bounds = requests[0].url.searchParams.get('bbox').split(',');
    assert.ok(Number(bounds[0]) > 2600000 && Number(bounds[1]) > 1200000);
    assert.equal(bounds[4], 'urn:ogc:def:crs:EPSG::2056');
    assert.equal(requests.length, 2);
});

test('complete empty exact reads publish explicit absence', async () => {
    const { source } = fixture([hits(0), hits(0)]);
    const wanted = [descriptor.idPrefix + ids[0]];
    assert.deepEqual((await source.queryIds(wanted)).absentIds, wanted);
});

test('inconsistent counts, repeated pages, missing CRS and ignored ID filters fail closed', async () => {
    const cases = [
        [hits(1), page([raw(ids[0])]), hits(2)],
        [hits(2), page([raw(ids[0])]), page([raw(ids[0])])],
        [hits(1), page([raw(ids[0])], 4326)],
        [hits(1), page([raw('CH111111111111')]), hits(1)],
        [hits(2), page([])],
        [new Response('<ExceptionReport/>')]
    ];
    for (const responses of cases) {
        const { source } = fixture(responses);
        await assert.rejects(source.queryIds(ids.map(id => descriptor.idPrefix + id)), { status: 502 });
    }
});

test('oversized streamed responses and HTTP denials fail without publishing partial results', async () => {
    const { source } = fixture([new Response('x'.repeat(101))], { maxResponseBytes: 100 });
    await assert.rejects(source.queryIds([descriptor.idPrefix + ids[0]]), /byte limit/);
    const denied = fixture([new Response('', { status: 403 })]);
    await assert.rejects(denied.source.queryIds([descriptor.idPrefix + ids[0]]), { code: 'parcel-source-blocked' });
});

test('unsafe fields, alternate layers and malformed IDs are refused before any request', async () => {
    for (const change of [{ outFields: ['address'] }, { featureType: 'ms:liegenschaften_proj_f' },
        { projection: '+proj=longlat' }, { pageSize: 0 }]) assert.throws(() => fixture([], change));
    const { source, requests } = fixture([]);
    await assert.rejects(source.queryIds([descriptor.idPrefix + "CH123' OR true"]), { status: 400 });
    assert.equal(requests.length, 0);
});
