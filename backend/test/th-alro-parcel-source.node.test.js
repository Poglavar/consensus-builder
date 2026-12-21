// ALRO uses the shared ArcGIS factories, retaining its published third ordinate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'th-alro-parcel-wgs-mapserver', adapter: 'arcgis',
    endpoint: 'https://gisportal.alro.go.th/arcgis/rest/services/Internal/ALRO_Parcel_WGS/MapServer/0',
    idField: 'OBJECTID', objectIdField: 'OBJECTID', idPrefix: 'TH-ALRO-OBJECTID=',
    outFields: ['OBJECTID'], boundsQueryMode: 'object-ids', idsQueryMode: 'object-ids',
    pageSize: 2000, maxFeatures: 2000, maxResponseBytes: 16777216
};
// Synthetic geometry: no retained source parcel or dependency on research scratch.
const geometry = { type: 'Polygon', coordinates: [[[100.6, 14.82, -100000],
    [100.6001, 14.82, -100000], [100.6001, 14.8201, -100000], [100.6, 14.82, -100000]]] };
const id = 'TH-ALRO-OBJECTID=123';

function provider({ missingGeometry = false } = {}) {
    const calls = [];
    return { calls, fetchImpl: async input => {
        const url = new URL(input), p = url.searchParams;
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        assert.equal(p.get('outFields'), 'OBJECTID');
        assert.equal(p.has('geometryPrecision'), false);
        calls.push(p);
        const body = p.has('returnCountOnly') ? { count: 1 }
            : p.has('returnIdsOnly') ? { objectIdFieldName: 'OBJECTID', objectIds: [123] }
            : { type: 'FeatureCollection', features: missingGeometry ? [] : [{ type: 'Feature',
                properties: { OBJECTID: 123, ignoredDiagnostic: 'not retained' }, geometry: structuredClone(geometry) }] };
        return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
    } };
}

for (const [name, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${name} ALRO bounds and fresh exact IDs retain full 3D geometry and safe native identity`, async () => {
        const mock = provider();
        const bounds = await factory(descriptor, mock).queryBounds([100.5999, 14.8199, 100.6002, 14.8202]);
        const exact = await factory(descriptor, mock).queryIds([id]);
        const repeat = await factory(descriptor, mock).queryIds([id]);
        assert.equal(bounds.complete, true);
        assert.equal(exact.complete, true);
        assert.deepEqual(exact.absentIds, []);
        assert.deepEqual(bounds.features, exact.features);
        assert.deepEqual(exact.features, repeat.features);
        assert.deepEqual(exact.features[0].geometry, geometry);
        assert.equal(exact.features[0].id, id);
        assert.equal(exact.features[0].properties.sourceParcelId, '123');
        assert.deepEqual(exact.features[0].properties.sourceProperties, { OBJECTID: 123 });
        assert.equal(mock.calls[0].get('inSR'), '4326');
        assert.equal(mock.calls[2].get('outSR'), '4326');
        assert.ok(mock.calls.slice(3).every(p => !p.has('geometry')));
    });
}

test('ALRO count/ID manifest cannot hide a missing complete geometry', async () => {
    await assert.rejects(createParcelSource(descriptor, provider({ missingGeometry: true })).queryIds([id]),
        /omitted|incomplete/);
});

test('ALRO exact IDs reject foreign or unsafe native identifiers before fetching', async () => {
    const mock = provider(), source = createParcelSource(descriptor, mock);
    for (const value of ['OTHER-123', 'TH-ALRO-OBJECTID=1 OR 1=1', 'TH-ALRO-OBJECTID=001']) {
        await assert.rejects(source.queryIds([value]));
    }
    assert.equal(mock.calls.length, 0);
});
