// Guard Hebron's boundary-crossing parcels, safe native IDs and both production factories.
import test from 'node:test';
import assert from 'node:assert/strict';
import catalog from '../parcels/source-catalog.json' with { type: 'json' };
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = catalog.sources.find(source => source.id === 'ps-geomolg-parcelsregistered-11');
const bounds = [35.05715, 31.51995, 35.05725, 31.52005];
const nativeIds = [100111, 100112];
const ids = nativeIds.map(id => `PS-GEOMOLG-PARCELSREGISTERED11-OBJECTID-${id}`);
// Synthetic geometry crosses the interior query box; these are not saved provider parcels.
const geometry = { type: 'MultiPolygon', coordinates: [[[
    [35.056, 31.519, 0], [35.058, 31.519, 0], [35.058, 31.521, 0],
    [35.056, 31.521, 0], [35.056, 31.519, 0]
], [
    [35.0562, 31.5192, 0], [35.0562, 31.5194, 0], [35.0564, 31.5194, 0],
    [35.0564, 31.5192, 0], [35.0562, 31.5192, 0]
]]] };

function provider(factory, { omitPolygon = false } = {}) {
    const calls = [];
    const fetchImpl = async (input, init = {}) => {
        const url = new URL(input);
        assert.equal(url.origin + url.pathname,
            'https://orthophotos.geomolg.ps/adaptor/rest/services/ParcelsRegistered_11/MapServer/0/query');
        const params = new URLSearchParams(init.body || url.search);
        calls.push(params);
        assert.equal(params.get('outFields'), 'OBJECTID');
        for (const key of ['geometryPrecision', 'maxAllowableOffset', 'quantizationParameters']) {
            assert.equal(params.has(key), false);
        }
        let payload;
        if (params.get('returnCountOnly') === 'true') payload = { count: 2 };
        else if (params.get('returnIdsOnly') === 'true') {
            payload = { objectIdFieldName: 'OBJECTID', objectIds: nativeIds };
        } else {
            assert.equal(params.get('objectIds'), nativeIds.join(','));
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            assert.equal(params.get('returnGeometry'), 'true');
            payload = { type: 'FeatureCollection', features: (omitPolygon ? nativeIds.slice(0, 1) : nativeIds)
                .map(OBJECTID => ({ type: 'Feature', properties: { OBJECTID }, geometry })) };
        }
        return new Response(JSON.stringify(payload));
    };
    return { calls, source: factory(descriptor, { fetchImpl }) };
}

for (const [runtime, factory] of [
    ['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]
]) {
    test(`Hebron ${runtime} keeps full intersecting XYZ geometry and distinct overlapping native IDs`, async () => {
        const { source, calls } = provider(factory);
        const bounded = await source.queryBounds(bounds);
        const first = await source.queryIds(ids);
        const repeated = await source.queryIds(ids);
        assert.deepEqual(repeated, first);
        for (const result of [bounded, first, repeated]) {
            assert.equal(result.complete, true);
            assert.deepEqual(result.features.map(feature => feature.id), ids);
            assert.deepEqual(result.features.map(feature => feature.geometry), [geometry, geometry]);
            assert.deepEqual(result.features.map(feature => feature.properties.sourceProperties),
                nativeIds.map(OBJECTID => ({ OBJECTID })));
        }
        assert.deepEqual(first.absentIds, []);
        assert.equal(calls.length, 9);
        for (const call of calls.slice(0, 2)) {
            assert.equal(call.get('geometry'), bounds.join(','));
            assert.equal(call.get('inSR'), '4326');
            assert.equal(call.get('spatialRel'), 'esriSpatialRelIntersects');
        }
        assert.equal(calls[3].get('where'), 'OBJECTID IN (100111,100112)');
    });

    test(`Hebron ${runtime} refuses missing advertised geometry and unsafe IDs`, async () => {
        await assert.rejects(provider(factory, { omitPolygon: true }).source.queryIds(ids), /omitted|incomplete/);
        const { source, calls } = provider(factory);
        await assert.rejects(source.queryIds(['FOREIGN-100111']), /different source/);
        await assert.rejects(source.queryIds([descriptor.idPrefix + '100111 OR 1=1']), /Invalid parcel ID/);
        assert.equal(calls.length, 0);
    });
}
