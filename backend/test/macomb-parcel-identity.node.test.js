import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

// Synthetic geometry: exercise the county's identity contract without storing another parcel.
const geometry = { type: 'Polygon', coordinates: [[[-83.04, 42.57], [-83.039, 42.57],
    [-83.039, 42.571], [-83.04, 42.571], [-83.04, 42.57]]] };
const descriptor = {
    id: 'us-mi-macomb-county-parcel-fabric', adapter: 'arcgis',
    endpoint: 'https://gis.macombgov.org/arcgis1/rest/services/PARCEL_FABRIC/Parcels_Web/FeatureServer/0',
    idField: 'TAX_ID', idType: 'string', idPattern: '^[0-9]{2}-[0-9]{2}-[0-9]{3}-[0-9]{3}$',
    objectIdField: 'OBJECTID', idPrefix: 'US-MI-MACOMB-', outFields: ['OBJECTID', 'TAX_ID'],
    pageSize: 1000, maxFeatures: 10000, maxResponseBytes: 16777216
};

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${runtime}: Macomb native TAX_ID survives changing transport OBJECTIDs`, async () => {
        let objectId = 10;
        const source = factory(descriptor, { fetchImpl: async input => {
            const params = new URL(input).searchParams;
            assert.equal(params.get('where'), "TAX_ID IN ('10-21-502-002')");
            assert.equal(params.get('outFields'), 'OBJECTID,TAX_ID');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.has('geometry'), false);
            return new Response(JSON.stringify({ type: 'FeatureCollection', features: [{
                type: 'Feature', id: ++objectId, geometry,
                properties: { OBJECTID: objectId, TAX_ID: '10-21-502-002' }
            }] }), { headers: { 'Content-Type': 'application/geo+json' } });
        } });
        const ids = ['US-MI-MACOMB-10-21-502-002'];
        const first = await source.queryIds(ids), second = await source.queryIds(ids);
        assert.equal(first.complete, true);
        assert.equal(second.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(second.features.map(feature => feature.id), ids);
        assert.deepEqual(first.features[0].geometry, geometry);
        assert.deepEqual(second.features[0].geometry, first.features[0].geometry);
        assert.equal(first.features[0].properties.sourceParcelId, '10-21-502-002');
        assert.notEqual(first.features[0].properties.sourceProperties.OBJECTID,
            second.features[0].properties.sourceProperties.OBJECTID);
        await assert.rejects(source.queryIds(['US-MI-MACOMB-1021502002']), /Invalid parcel ID/);
    });
}
