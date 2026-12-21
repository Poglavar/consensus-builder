// Exercise Ibagué's native cadastral IDs and complete polygon reads through both runtime factories.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'co-ibague-alcaldia-mivuc-area-terrenos-2026',
    adapter: 'arcgis',
    endpoint: 'https://services7.arcgis.com/dky8sxmuaUSlXW9a/ArcGIS/rest/services/Observatorio_Catastral_MIVUC_WFL1/FeatureServer/0',
    idField: 'codigo', idType: 'string', idPattern: '^[0-9]{30}$',
    objectIdField: 'OBJECTID', idPrefix: 'CO-IBAGUE-MIVUC-', parcelNumberField: 'codigo',
    outFields: ['OBJECTID', 'codigo'], queryFormat: 'geojson',
    boundsQueryMode: 'object-ids', idsQueryMode: 'offset',
    pageSize: 200, idBatchSize: 40, maxFeatures: 4000, maxBboxKm2: 4,
    timeoutMs: 30000, maxResponseBytes: 16777216
};
const codes = ['730010109000000520009000000000', '730010107000002890011000000000'];
const ids = codes.map(code => descriptor.idPrefix + code);
const bounds = [-75.207, 4.440, -75.206, 4.441];
// Deliberately synthetic geometry tests hole preservation without retaining additional source polygons.
const geometry = {
    type: 'Polygon', coordinates: [
        [[-75.207, 4.440], [-75.206, 4.440], [-75.206, 4.441], [-75.207, 4.441], [-75.207, 4.440]],
        [[-75.2068, 4.4402], [-75.2068, 4.4404], [-75.2066, 4.4404], [-75.2066, 4.4402], [-75.2068, 4.4402]]
    ]
};
const feature = (index, objectId = index + 1) => ({
    type: 'Feature', id: objectId, properties: { OBJECTID: objectId, codigo: codes[index] },
    geometry: structuredClone(geometry)
});
const collection = (features, exceededTransferLimit = false) => ({
    type: 'FeatureCollection', features, exceededTransferLimit
});
const response = data => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });

function provider(handler) {
    return async input => {
        const url = new URL(input);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        const params = url.searchParams;
        const attributesOnly = params.get('returnGeometry') === 'false';
        assert.equal(params.get('outFields'), attributesOnly ? 'OBJECTID' : 'OBJECTID,codigo');
        assert.equal(params.get('f'), attributesOnly ? 'json' : 'geojson');
        if (!attributesOnly) {
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('returnGeometry'), 'true');
            for (const field of ['geometryPrecision', 'maxAllowableOffset', 'quantizationParameters']) {
                assert.equal(params.has(field), false);
            }
        }
        return response(handler(params));
    };
}

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${runtime}: MIVUC exact reads keep 30-digit codigo identity when transport OBJECTID changes`, async () => {
        let reads = 0;
        const source = factory(descriptor, { fetchImpl: provider(params => {
            assert.equal(params.get('where'), `codigo IN ('${codes[0]}','${codes[1]}')`);
            assert.equal(params.has('geometry'), false);
            assert.equal(params.get('orderByFields'), 'OBJECTID');
            assert.equal(params.get('resultRecordCount'), '200');
            assert.equal(params.get('resultOffset'), '0');
            reads++;
            return collection(codes.map((_, index) => feature(index, reads * 100 + index)));
        }) });
        const first = await source.queryIds(ids);
        const second = await source.queryIds(ids);
        assert.equal(reads, 2);
        for (const result of [first, second]) {
            assert.equal(result.complete, true);
            assert.deepEqual(result.absentIds, []);
            assert.deepEqual(result.features.map(row => row.id), ids);
            assert.deepEqual(result.features.map(row => row.properties.sourceParcelId), codes);
            assert.ok(result.features.every(row => row.properties.sourceId === descriptor.id));
            for (const row of result.features) {
                assert.deepEqual(row.geometry, geometry);
                assert.deepEqual(Object.keys(row.properties.sourceProperties).sort(), ['OBJECTID', 'codigo']);
            }
        }
        assert.notEqual(first.features[0].properties.sourceProperties.OBJECTID,
            second.features[0].properties.sourceProperties.OBJECTID);
        assert.deepEqual(first.features.map(row => row.geometry), second.features.map(row => row.geometry));
    });

    test(`${runtime}: MIVUC viewport reads verify a full OID manifest and batch full geometries`, async () => {
        const batches = [];
        const source = factory({ ...descriptor, pageSize: 1 }, { fetchImpl: provider(params => {
            if (params.get('returnCountOnly') === 'true' || params.get('returnIdsOnly') === 'true') {
                assert.equal(params.get('geometry'), bounds.join(','));
                assert.equal(params.get('inSR'), '4326');
                assert.equal(params.get('geometryType'), 'esriGeometryEnvelope');
                return params.get('returnCountOnly') === 'true' ? { count: 2 }
                    : { objectIdFieldName: 'OBJECTID', objectIds: [1, 2] };
            }
            batches.push(params.get('objectIds'));
            assert.equal(params.has('geometry'), false);
            return collection([feature(Number(params.get('objectIds')) - 1)]);
        }) });
        const result = await source.queryBounds(bounds);
        assert.equal(result.complete, true);
        assert.deepEqual(batches, ['1', '2']);
        assert.deepEqual(result.features.map(row => row.id), ids);
        assert.deepEqual(result.features.map(row => row.geometry), [geometry, geometry]);
    });

    test(`${runtime}: MIVUC refuses incomplete manifests and transfer-limited polygon responses`, async () => {
        for (const failure of ['manifest', 'geometry']) {
            const source = factory(descriptor, { fetchImpl: provider(params => {
                if (params.get('returnCountOnly') === 'true') return { count: 2 };
                if (params.get('returnIdsOnly') === 'true') return {
                    objectIdFieldName: 'OBJECTID', objectIds: failure === 'manifest' ? [1] : [1, 2]
                };
                return collection([feature(0)], true);
            }) });
            await assert.rejects(source.queryBounds(bounds), /incomplete.*object-ID/);
        }
    });

    test(`${runtime}: MIVUC rejects malformed or foreign IDs before any upstream request`, async () => {
        let requests = 0;
        const source = factory(descriptor, { fetchImpl: async () => { requests++; throw new Error('Unexpected fetch'); } });
        for (const id of ['OTHER-' + codes[0], descriptor.idPrefix + '73001',
            descriptor.idPrefix + codes[0] + "' OR 1=1", descriptor.idPrefix + '9'.repeat(31)]) {
            await assert.rejects(source.queryIds([id]), error => error.status === 400);
        }
        assert.equal(requests, 0);
    });

    test(`${runtime}: MIVUC rejects a native-code exact query returning a different parcel`, async () => {
        const source = factory(descriptor, { fetchImpl: provider(() => collection([feature(1)])) });
        await assert.rejects(source.queryIds([ids[0]]), /unexpected parcels/);
    });
}
