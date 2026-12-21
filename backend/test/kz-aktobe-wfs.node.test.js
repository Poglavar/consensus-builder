// Aktobe uses native Web Mercator because its geographic output loses parcel precision.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'kz-aktobe-eaqtobe-gzk-features', adapter: 'wfs',
    endpoint: 'https://eaqtobe.kz/geoserver/wfs', version: '1.0.0',
    featureType: 'gis_aqtobe:gzk_features', geometryField: 'geom',
    idField: 'cad_number', idType: 'string', idPrefix: 'kz-aktobe-eaqtobe-gzk-features:',
    outFields: ['cad_number'], requestProperties: true, responseSrid: 3857, boundsSrid: 3857,
    paginationIdentity: 'native-id', filterBoundsGeometry: true,
    pageSize: 2, maxResponseBytes: 1048576
};
// Synthetic parcel: no downloaded source geometry is stored as a test fixture.
const geometry = { type: 'MultiPolygon', coordinates: [[[
    [6366100, 6497350], [6366110, 6497350], [6366110, 6497360],
    [6366100, 6497360], [6366100, 6497350]
]]] };
const nativeId = '00001234567';
const id = descriptor.idPrefix + nativeId;
const crs = { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::3857' } };

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`Aktobe ${runtime}: native coordinates and safe fields preserve exact cadastral identity`, async () => {
        let calls = 0;
        const unchanged = structuredClone(geometry);
        const source = factory(descriptor, { fetchImpl: async input => {
            const p = new URL(input).searchParams;
            assert.equal(p.get('srsName'), 'EPSG:3857');
            assert.equal(p.get('propertyName'), 'geom,cad_number');
            assert.equal(p.get('typeName'), descriptor.featureType);
            assert.equal(p.get('cql_filter'), `cad_number IN ('${nativeId}')`);
            return new Response(JSON.stringify({ type: 'FeatureCollection', totalFeatures: 1,
                numberMatched: 1, numberReturned: 1, crs,
                features: [{ type: 'Feature', id: `gzk_features.${++calls}`,
                    properties: { cad_number: nativeId }, geometry }] }));
        } });
        const first = await source.queryIds([id]);
        const second = await source.queryIds([id]);
        assert.equal(calls, 2);
        assert.deepEqual(first, second);
        assert.deepEqual(first.absentIds, []);
        assert.equal(first.complete, true);
        const feature = first.features[0];
        assert.equal(feature.id, id);
        assert.equal(feature.properties.sourceParcelId, nativeId);
        assert.deepEqual(feature.properties.sourceProperties, { cad_number: nativeId });
        const ring = feature.geometry.coordinates[0][0];
        assert.equal(ring.length, geometry.coordinates[0][0].length);
        assert.ok(ring.every(([lon, lat]) => lon > 57.18 && lon < 57.20 && lat > 50.29 && lat < 50.30));
        assert.deepEqual(ring[0], ring.at(-1));
        assert.deepEqual(geometry, unchanged);
    });

    test(`Aktobe ${runtime}: wrong response CRS fails before polygon admission`, async () => {
        const source = factory(descriptor, { fetchImpl: async () => new Response(JSON.stringify({
            type: 'FeatureCollection', totalFeatures: 1,
            crs: { type: 'name', properties: { name: 'EPSG:4326' } },
            features: [{ type: 'Feature', id: 'gzk_features.1', properties: { cad_number: nativeId }, geometry }]
        })) });
        await assert.rejects(source.queryIds([id]), /changed its projected response CRS/);
    });
}
