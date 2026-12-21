// Denizli's older ArcGIS layer needs OID manifests and Esri JSON, with exact native GLOBALIDs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'tr-denizli-adres-parsel', adapter: 'arcgis',
    endpoint: 'https://adres.denizli.bel.tr/arcgis/rest/services/yayinlar/sorgu/MapServer/3',
    idField: 'GLOBALID', objectIdField: 'OBJECTID', idType: 'string',
    idPattern: '^\\{[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}\\}$',
    idPrefix: 'TR-DENIZLI-', outFields: ['GLOBALID', 'OBJECTID'],
    queryFormat: 'esri-json', boundsQueryMode: 'object-ids', idsQueryMode: 'object-ids',
    pageSize: 200, idBatchSize: 3, maxFeatures: 2000, maxBboxKm2: 25,
    maxResponseBytes: 2097152, browserTransport: 'relay', returnsWGS84: true
};
const nativeId = '{843FAEE5-AD14-443C-9D28-DBB038B65241}';
const parcelId = descriptor.idPrefix + nativeId;
const bounds = [29.08168, 37.77692, 29.0817, 37.77694];
// Synthetic clockwise protocol fixture, not retained source geometry or live qualification proof.
const rings = [[[29.0816, 37.7769], [29.0816, 37.7771], [29.0819, 37.7771],
    [29.0819, 37.7769], [29.0816, 37.7769]]];

function provider({ badManifest = false, truncated = false, wrongNativeId = false } = {}) {
    let objectId = 72589;
    const calls = [];
    return { calls, fetchImpl: async input => {
        const url = new URL(input), params = url.searchParams;
        calls.push(params);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        assert.equal(params.get('f'), 'json');
        for (const key of ['resultOffset', 'resultRecordCount', 'orderByFields',
            'geometryPrecision', 'maxAllowableOffset']) assert.equal(params.has(key), false, key);
        let payload;
        if (params.has('returnCountOnly') || params.has('returnIdsOnly')) {
            assert.equal(params.get('outFields'), 'OBJECTID');
            assert.equal(params.get('returnGeometry'), 'false');
            if (params.has('geometry')) {
                assert.equal(params.get('geometry'), bounds.join(','));
                assert.equal(params.get('geometryType'), 'esriGeometryEnvelope');
                assert.equal(params.get('inSR'), '4326');
                assert.equal(params.get('spatialRel'), 'esriSpatialRelIntersects');
                assert.equal(params.get('where'), '1=1');
            } else assert.equal(params.get('where'), `GLOBALID IN ('${nativeId}')`);
            if (params.get('returnCountOnly') === 'true') {
                objectId += 1; // Transport OIDs may change without changing durable parcel identity.
                payload = { count: 1 };
            } else payload = { objectIdFieldName: 'OBJECTID', objectIds: badManifest ? [] : [objectId] };
        } else {
            assert.equal(params.get('objectIds'), String(objectId));
            assert.equal(params.get('outFields'), 'GLOBALID,OBJECTID');
            assert.equal(params.get('returnGeometry'), 'true');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('returnTrueCurves'), 'true');
            payload = { geometryType: 'esriGeometryPolygon', spatialReference: { wkid: 4326 },
                exceededTransferLimit: truncated,
                features: [{ attributes: { GLOBALID: wrongNativeId
                    ? '{28734C5F-DF46-4593-B7C3-5A0A6E27765D}' : nativeId, OBJECTID: objectId },
                geometry: { rings } }] };
        }
        return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' } });
    } };
}

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${runtime}: Denizli preserves GLOBALID and complete rings through bounds and independent exact reads`, async () => {
        const transport = provider(), source = factory(descriptor, transport);
        const viewport = await source.queryBounds(bounds);
        const first = await source.queryIds([parcelId]), second = await source.queryIds([parcelId]);
        for (const result of [viewport, first, second]) {
            assert.equal(result.complete, true);
            assert.equal(result.sourceId, descriptor.id);
            assert.equal(result.features.length, 1);
            assert.equal(result.features[0].id, parcelId);
            assert.equal(result.features[0].properties.parcelId, parcelId);
            assert.deepEqual(result.features[0].geometry, { type: 'Polygon', coordinates: rings });
            assert.deepEqual(Object.keys(result.features[0].properties.sourceProperties).sort(), ['GLOBALID', 'OBJECTID']);
        }
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(second.absentIds, []);
        assert.notEqual(first.features[0].properties.sourceProperties.OBJECTID,
            second.features[0].properties.sourceProperties.OBJECTID);
        assert.equal(transport.calls.length, 9);
    });

    test(`${runtime}: Denizli rejects truncated manifests, truncated geometry and unrelated native IDs`, async () => {
        await assert.rejects(factory(descriptor, provider({ badManifest: true })).queryBounds(bounds),
            /incomplete or invalid object-ID list/);
        await assert.rejects(factory(descriptor, provider({ truncated: true })).queryIds([parcelId]),
            /incomplete object-ID paging/);
        await assert.rejects(factory(descriptor, provider({ wrongNativeId: true })).queryIds([parcelId]),
            /unexpected parcels/);
    });

    test(`${runtime}: Denizli rejects malformed and foreign references before any network request`, async () => {
        const transport = provider(), source = factory(descriptor, transport);
        for (const id of [descriptor.idPrefix + nativeId.slice(1, -1), 'OTHER-' + nativeId,
            descriptor.idPrefix + "{bad'} OR 1=1"]) {
            await assert.rejects(source.queryIds([id]), error => error.status === 400);
        }
        assert.equal(transport.calls.length, 0);
    });
}
