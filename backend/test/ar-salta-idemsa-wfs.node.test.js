// Exercise Salta's published numeric layer name and native attribute identity in both runtimes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'ar-salta-muni-idemsa-wfs', adapter: 'wfs',
    endpoint: 'https://geocloud.municipalidadsalta.gob.ar/geoserver/wfs',
    featureType: 'public:10_catastros_Jun2026', version: '2.0.0',
    idField: 'id', idType: 'string', idPattern: '^fc_parcelas_v20\\.[0-9]+$',
    idPrefix: 'AR-SALTA-IDEMSA-', outFields: ['id'], geometryField: 'geom',
    requestProperties: true, pageSize: 1
};
// Synthetic coordinates avoid retaining additional provider parcels in test fixtures.
const geometry = { type: 'MultiPolygon', coordinates: [[[
    [-65.419, -24.792], [-65.418, -24.792], [-65.418, -24.791],
    [-65.419, -24.791], [-65.419, -24.792]
]]] };
const rows = [15837, 15838].map((id, index) => ({
    type: 'Feature', id: `10_catastros_Jun2026.${index + 1}`,
    properties: { id: `fc_parcelas_v20.${id}` }, geometry
}));
const ids = rows.map(row => descriptor.idPrefix + row.properties.id);

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`Salta ${runtime} reads numeric layer names, pages native IDs and preserves source geometry`, async () => {
        const requests = [];
        const source = factory(descriptor, { fetchImpl: async input => {
            const url = new URL(input);
            requests.push(url);
            assert.equal(url.searchParams.get('typeNames'), descriptor.featureType);
            assert.equal(url.searchParams.get('propertyName'), 'geom,id');
            assert.equal(url.searchParams.get('srsName'), 'CRS:84');
            assert.equal(url.searchParams.get('sortBy'), 'id');
            const filter = url.searchParams.get('cql_filter');
            if (filter) assert.equal(filter, '"id" IN (\'fc_parcelas_v20.15837\',\'fc_parcelas_v20.15838\')');
            else assert.equal(url.searchParams.get('bbox'), '-65.42,-24.8,-65.41,-24.79,CRS:84');
            const offset = Number(url.searchParams.get('startIndex'));
            return new Response(JSON.stringify({ type: 'FeatureCollection',
                numberMatched: 2, numberReturned: 1, features: rows.slice(offset, offset + 1),
                crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } }
            }));
        } });
        const first = await source.queryIds(ids);
        const second = await source.queryIds(ids);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(first, second);
        assert.deepEqual(first.features.map(row => row.id), ids);
        assert.deepEqual(first.features.map(row => row.geometry), [geometry, geometry]);
        assert.deepEqual(first.features.map(row => row.properties.sourceParcelId), rows.map(row => row.properties.id));
        assert.deepEqual(first.features[0].properties.sourceProperties, rows[0].properties);
        assert.deepEqual(requests.slice(0, 2).map(url => url.searchParams.get('startIndex')), ['0', '1']);
        const bounded = await source.queryBounds([-65.42, -24.8, -65.41, -24.79]);
        assert.deepEqual(bounded.features, first.features);
        const count = requests.length;
        await assert.rejects(source.queryIds([descriptor.idPrefix + 'fc_parcelas_v20.1 OR 1=1']));
        await assert.rejects(source.queryIds(['FOREIGN-fc_parcelas_v20.15837']));
        assert.equal(requests.length, count);
    });
    test(`Salta ${runtime} rejects malformed layer names`, () => {
        for (const featureType of ['public:10_catastros&request=Other', 'public:10 catastro', 'public:10:catastros', ':10_catastros']) {
            assert.throws(() => factory({ ...descriptor, featureType }), /Invalid WFS parcel source descriptor/);
        }
    });
}
