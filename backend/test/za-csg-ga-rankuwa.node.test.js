// Verify the shared CSG adapter's immutable parcel identity in backend and browser factories.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
import { nativeGeometryHash } from '../parcels/arcgis-source.js';

const catalog = JSON.parse(readFileSync(new URL('../parcels/source-catalog.json', import.meta.url)));
const descriptor = { ...catalog.sources.find(row => row.id === 'za-csg-csggis-property-viewer-erven'), pageSize: 1 };
const key = 'GTSHT0JR048800000986000000';
// Synthetic polygons exercise historic variants; no extra provider geometry is retained here.
const polygon = east => ({ type: 'Polygon', coordinates: [[[east, -25.6], [east + 0.001, -25.6],
    [east + 0.001, -25.599], [east, -25.599], [east, -25.6]]] });
const rows = [polygon(27.972), polygon(27.9721)].map((geometry, i) => ({
    type: 'Feature', properties: { OBJECTID: i + 1, PRCL_KEY: key }, geometry
}));
const ids = rows.map(row => descriptor.idPrefix + key + '-' + nativeGeometryHash(row.geometry));

function provider(factory, reassigned = false) {
    const calls = [];
    const sourceRows = rows.map(row => ({ ...row, properties: { ...row.properties,
        OBJECTID: row.properties.OBJECTID + (reassigned ? 100000 : 0) } }));
    const fetchImpl = async (input, init = {}) => {
        const url = new URL(input), params = new URLSearchParams(init.body || url.search);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        calls.push(params);
        if (!params.has('objectIds')) {
            const requested = [...params.get('where').matchAll(/'([^']+)'/g)].map(match => match[1]);
            assert.ok(requested.length > 0);
            assert.ok(requested.every(value => value === key));
        } else assert.equal(params.get('where'), '1=1');
        let result;
        if (params.get('returnCountOnly') === 'true') result = { count: sourceRows.length };
        else if (params.get('returnIdsOnly') === 'true') result = { objectIdFieldName: 'OBJECTID',
            objectIds: sourceRows.map(row => row.properties.OBJECTID).reverse() };
        else {
            assert.equal(params.get('outFields'), 'OBJECTID,PRCL_KEY');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            for (const name of ['geometryPrecision', 'maxAllowableOffset', 'resultOffset']) assert.equal(params.has(name), false);
            const objects = params.get('objectIds').split(',').map(Number);
            assert.equal(objects.length, 1);
            result = { type: 'FeatureCollection', features: sourceRows.filter(row => objects.includes(row.properties.OBJECTID)),
                exceededTransferLimit: false };
        }
        return new Response(JSON.stringify(result), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    return { source: factory(descriptor, { fetchImpl }), calls };
}

for (const [name, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`Ga-Rankuwa ${name} exact reads retain overlapping variants through single-object paging and OID reassignment`, async () => {
        const first = provider(factory), second = provider(factory, true);
        for (const { source, calls } of [first, second]) {
            const result = await source.queryIds(ids);
            assert.equal(result.complete, true);
            assert.deepEqual(result.absentIds, []);
            assert.deepEqual(result.features.map(row => row.id).sort(), [...ids].sort());
            for (const feature of result.features) {
                const raw = rows[ids.indexOf(feature.id)];
                assert.deepEqual(feature.geometry, raw.geometry);
                assert.equal(feature.properties.sourceNativeParcelId, key);
                assert.equal(feature.properties.sourceGeometryHash, nativeGeometryHash(raw.geometry));
                assert.deepEqual(Object.keys(feature.properties.sourceProperties).sort(), ['OBJECTID', 'PRCL_KEY']);
            }
            assert.equal(calls.filter(params => params.has('objectIds')).length, 2);
        }
    });
}
