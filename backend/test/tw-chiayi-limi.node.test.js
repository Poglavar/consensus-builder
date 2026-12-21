// Exercise Chiayi's safe OID-only ArcGIS contract through both production factories.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'tw-chiayi-limi-cadastral-112', adapter: 'arcgis',
    endpoint: 'https://gis.limi.com.tw/server/rest/services/Hosted/%E5%98%89%E7%BE%A9%E5%B8%82%E5%9C%B0%E7%B1%8D112_from%E5%98%89%E5%B8%82%E5%BA%9C_97/FeatureServer/103',
    idField: 'objectid', objectIdField: 'objectid', idType: 'integer',
    idPrefix: 'TW-CHIAYI-LIMI-103-', outFields: ['objectid'], queryFormat: 'geojson',
    boundsQueryMode: 'object-ids', idsQueryMode: 'object-ids',
    pageSize: 200, idBatchSize: 80, maxFeatures: 10000, maxBboxKm2: 25,
    timeoutMs: 30000, maxResponseBytes: 16777216, metricSrid: 32651
};
const parcelId = descriptor.idPrefix + '105600';
const bounds = [120.4527, 23.4787, 120.4529, 23.4789];
// Synthetic geometry tests precision and a hole without retaining another source sample.
const geometry = { type: 'Polygon', coordinates: [
    [[120.45271, 23.47871], [120.45289, 23.47871], [120.45289, 23.47889],
        [120.45271, 23.47889], [120.45271, 23.47871]],
    [[120.45275, 23.47875], [120.45275, 23.47880], [120.45280, 23.47880],
        [120.45280, 23.47875], [120.45275, 23.47875]]
] };

function provider(options = {}) {
    const calls = [];
    const fetchImpl = async (input, init) => {
        const url = new URL(input);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        assert.equal(init.method ?? 'GET', 'GET');
        const params = url.searchParams;
        calls.push(params);
        assert.equal(params.get('outFields'), 'objectid');
        for (const key of ['resultOffset', 'resultRecordCount', 'orderByFields',
            'geometryPrecision', 'maxAllowableOffset', 'quantizationParameters']) {
            assert.equal(params.has(key), false, key);
        }
        let payload;
        if (params.get('returnCountOnly') === 'true') payload = { count: options.count ?? 1 };
        else if (params.get('returnIdsOnly') === 'true') payload = {
            objectIdFieldName: 'objectid', objectIds: options.objectIds ?? [105600]
        };
        else {
            assert.equal(params.get('objectIds'), '105600');
            assert.equal(params.get('returnGeometry'), 'true');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            payload = { type: 'FeatureCollection', features: [{ type: 'Feature',
                properties: { objectid: options.returnedId ?? 105600 }, geometry }],
                ...(options.exceededTransferLimit ? { exceededTransferLimit: true } : {}) };
        }
        if (!params.has('objectIds')) {
            assert.equal(params.get('returnGeometry'), 'false');
            assert.equal(params.get('f'), 'json');
        }
        return Response.json(payload);
    };
    return { calls, fetchImpl };
}

for (const [name, factory] of [['backend', createParcelSource], ['browser',
    (source, options) => browserParcelFactories[source.adapter](source, options)]]) {
    test(`Chiayi ${name} factory preserves full rings on independent exact reads`, async () => {
        for (let read = 0; read < 2; read++) {
            const { fetchImpl, calls } = provider();
            const result = await factory(descriptor, { fetchImpl }).queryIds([parcelId]);
            assert.equal(result.complete, true);
            assert.deepEqual(result.absentIds, []);
            assert.deepEqual(result.features.map(feature => feature.id), [parcelId]);
            assert.deepEqual(result.features[0].geometry, geometry);
            assert.deepEqual(result.features[0].properties.sourceProperties, { objectid: 105600 });
            assert.equal(calls.length, 3);
            assert.equal(calls[0].get('where'), 'objectid IN (105600)');
            assert.equal(calls[1].get('where'), calls[0].get('where'));
        }
    });

    test(`Chiayi ${name} bounds reads bind count and manifest to the same WGS84 envelope`, async () => {
        const { fetchImpl, calls } = provider();
        const result = await factory(descriptor, { fetchImpl }).queryBounds(bounds);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features[0].geometry, geometry);
        for (const params of calls.slice(0, 2)) {
            assert.equal(params.get('geometry'), bounds.join(','));
            assert.equal(params.get('geometryType'), 'esriGeometryEnvelope');
            assert.equal(params.get('inSR'), '4326');
            assert.equal(params.get('spatialRel'), 'esriSpatialRelIntersects');
        }
        assert.equal(calls[2].has('geometry'), false);
    });
}

test('Chiayi refuses incomplete manifests, truncated polygons and unexpected OIDs', async () => {
    for (const options of [{ count: 2 }, { objectIds: [105600, 105600], count: 2 },
        { returnedId: 105601 }, { exceededTransferLimit: true }]) {
        const { fetchImpl } = provider(options);
        await assert.rejects(createParcelSource(descriptor, { fetchImpl }).queryIds([parcelId]),
            error => error.code === 'parcel-source-unavailable');
    }
});

test('Chiayi measures streamed bytes and rejects oversized bodies even with a false Content-Length', async () => {
    const source = createParcelSource({ ...descriptor, maxResponseBytes: 8 }, {
        fetchImpl: async () => new Response('{"count":1}', { headers: { 'Content-Length': '1' } })
    });
    await assert.rejects(source.queryIds([parcelId]), /response exceeds the byte limit/);
});

test('Chiayi rejects foreign and SQL-shaped IDs before contacting the provider', async () => {
    let requests = 0;
    const source = createParcelSource(descriptor, { fetchImpl: async () => { requests++; } });
    for (const id of ['OTHER-105600', descriptor.idPrefix + '105600 OR 1=1']) {
        await assert.rejects(source.queryIds([id]), error => error.status === 400);
    }
    assert.equal(requests, 0);
});
