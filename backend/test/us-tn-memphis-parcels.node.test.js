// Protect Memphis native-CRS bounds and fixed-width parcel IDs in both runtime factories.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'us-tn-memphis-shelby-cert-tax-parcels', adapter: 'arcgis',
    endpoint: 'https://gis.memphistn.gov/server/rest/services/Parcel/CERT_TAX_PARCELS/FeatureServer/0',
    idField: 'PARCELID', objectIdField: 'OBJECTID', idType: 'string',
    idPrefix: 'US-TN-MEMPHIS-', idPattern: '^[A-Z0-9 ]{1,15}$',
    outFields: ['OBJECTID', 'PARCELID'], queryFormat: 'geojson',
    boundsSrid: 2274,
    boundsProjection: '+proj=lcc +lat_0=34.3333333333333 +lon_0=-86 +lat_1=36.4166666666667 +lat_2=35.25 +x_0=600000 +y_0=0 +datum=NAD83 +units=us-ft +no_defs +type=crs'
};
// Synthetic geometry exercises the wire contract without retaining another provider sample.
const row = { type: 'Feature', properties: { OBJECTID: 1, PARCELID: '059088  00056' },
    geometry: { type: 'Polygon', coordinates: [[[-89.9362, 35.1004], [-89.9359, 35.1004],
        [-89.9359, 35.1007], [-89.9362, 35.1004]]] } };
const id = descriptor.idPrefix + row.properties.PARCELID;

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${runtime}: Memphis bounds use survey feet and exact IDs preserve internal spaces`, async () => {
        const calls = [];
        const source = factory(descriptor, { fetchImpl: async (input, init = {}) => {
            const url = new URL(input), params = new URLSearchParams(init.body || url.search);
            assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
            assert.equal(params.get('outFields'), 'OBJECTID,PARCELID');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            for (const field of ['geometryPrecision', 'maxAllowableOffset', 'quantizationParameters']) {
                assert.equal(params.has(field), false);
            }
            calls.push(params);
            return { ok: true, status: 200, json: async () => ({
                type: 'FeatureCollection', features: [structuredClone(row)]
            }) };
        } });
        const bounds = await source.queryBounds([-89.9363, 35.1003, -89.9358, 35.1008]);
        assert.equal(bounds.complete, true);
        assert.deepEqual(bounds.features[0].geometry, row.geometry);
        assert.equal(calls[0].get('inSR'), '2274');
        const projected = calls[0].get('geometry').split(',').map(Number);
        assert.ok(projected[0] > 789000 && projected[2] < 794000, 'native easting in US survey feet');
        assert.ok(projected[1] > 300500 && projected[3] < 305500, 'native northing in US survey feet');
        const first = await source.queryIds([id]);
        row.properties.OBJECTID += 1;
        const second = await source.queryIds([id]);
        for (const result of [first, second]) {
            assert.equal(result.complete, true);
            assert.deepEqual(result.absentIds, []);
            assert.equal(result.features[0].id, id);
            assert.equal(result.features[0].properties.sourceParcelId, '059088  00056');
            assert.deepEqual(result.features[0].geometry, row.geometry);
        }
        assert.equal(calls[1].get('where'), "PARCELID IN ('059088  00056')");
        assert.equal(calls[2].get('where'), calls[1].get('where'));
    });
}
