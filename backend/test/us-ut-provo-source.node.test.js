// Provo's county feed can publish distinct outlines under one native parcel number.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
import { nativeGeometryHash } from '../parcels/arcgis-source.js';

const descriptor = {
    id: 'us-ut-provo-county-parcels-provo-portal', adapter: 'arcgis',
    endpoint: 'https://gispublicweb.provo.gov/ArcGIS/rest/services/Parcel/FeatureServer/1',
    idField: 'PARCELID', idType: 'string', idPattern: '^[0-9]{1,12}$',
    objectIdField: 'OBJECTID', idPrefix: 'US-UT-PROVO-', outFields: ['OBJECTID', 'PARCELID'],
    identityKind: 'native-key-geometry-sha256-v1', queryFormat: 'geojson',
    boundsQueryMode: 'object-ids', idsQueryMode: 'object-ids', pageSize: 100,
    maxFeatures: 2000, maxBboxKm2: 4, maxResponseBytes: 16777216
};
const square = west => ({ type: 'Polygon', coordinates: [[
    [west, 40.294], [west + 0.0001, 40.294], [west + 0.0001, 40.2941],
    [west, 40.2941], [west, 40.294]
]] });
const nativeId = '000200250109';
const rows = [-111.6488, -111.6486].map((west, index) => ({ type: 'Feature',
    properties: { OBJECTID: index + 1, PARCELID: nativeId }, geometry: square(west) }));

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${runtime}: Provo keeps distinct unchanged outlines and rereads the exact hashed native reference`, async () => {
        const calls = [];
        const fetchImpl = async (url, init) => {
            const params = init?.body ? new URLSearchParams(init.body) : new URL(url).searchParams;
            calls.push(params);
            assert.ok(['OBJECTID', 'OBJECTID,PARCELID'].includes(params.get('outFields')));
            const payload = params.get('returnCountOnly') === 'true' ? { count: 2 }
                : params.get('returnIdsOnly') === 'true' ? { objectIdFieldName: 'OBJECTID', objectIds: [1, 2] }
                : { type: 'FeatureCollection', features: rows, exceededTransferLimit: false };
            return new Response(JSON.stringify(payload), { status: 200 });
        };
        const source = factory(descriptor, { fetchImpl });
        const bounds = await source.queryBounds([-111.649, 40.2939, -111.6484, 40.2942]);
        const expected = rows.map(row => `${descriptor.idPrefix}${nativeId}-${nativeGeometryHash(row.geometry)}`);
        assert.equal(bounds.complete, true);
        assert.deepEqual(bounds.features.map(feature => feature.id), expected);
        assert.deepEqual(bounds.features.map(feature => feature.geometry), rows.map(row => row.geometry));
        assert.ok(bounds.features.every(feature => feature.properties.sourceNativeParcelId === nativeId));
        for (let read = 0; read < 2; read++) {
            const exact = await factory(descriptor, { fetchImpl }).queryIds([expected[0]]);
            assert.equal(exact.complete, true);
            assert.deepEqual(exact.absentIds, []);
            assert.deepEqual(exact.features.map(feature => feature.id), [expected[0]]);
            assert.deepEqual(exact.features[0].geometry, rows[0].geometry);
        }
        assert.ok(calls.some(params => params.get('where')?.includes(`PARCELID IN ('${nativeId}')`)));
    });
}
