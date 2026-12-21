// Exercise Cuiabá's native integer IDs, safe sorted paging and unchanged polygons in both runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWfsParcelSource } from '../parcels/wfs-source.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'br-cuiaba-smartgis-geocloud-lotes', adapter: 'wfs',
    endpoint: 'https://cdn-wms.geocloud.com.br/geoserver/wfs',
    version: '2.0.0', featureType: 'cuiaba:lotes', geometryField: 'the_geom',
    idField: 'id', idType: 'integer', idPrefix: 'BR-CUIABA-LOTES-',
    outFields: ['id'], requestProperties: true, paginationIdentity: 'native-id',
    pageSize: 1, maxFeatures: 10, maxResponseBytes: 16777216
};
// Synthetic geometry, rather than an additional retained source sample.
const geometry = { type: 'Polygon', coordinates: [[
    [-56.088, -15.615], [-56.0879, -15.615], [-56.0879, -15.6149],
    [-56.088, -15.6149], [-56.088, -15.615]
]] };

for (const [runtime, factory] of [['backend', createWfsParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: Cuiabá keeps native IDs when generated WFS identities change`, async () => {
        const requests = [];
        const adapter = factory(descriptor, { fetchImpl: async url => {
            const params = new URL(url).searchParams;
            requests.push(params);
            assert.equal(params.get('typeNames'), 'cuiaba:lotes');
            assert.equal(params.get('propertyName'), 'the_geom,id');
            assert.equal(params.get('srsName'), 'CRS:84');
            assert.equal(params.get('sortBy'), 'id');
            const exact = params.has('cql_filter');
            if (exact) assert.equal(params.get('cql_filter'), '"id" IN (1764836)');
            else assert.equal(params.get('bbox'), '-56.0884,-15.6155,-56.0864,-15.6135,CRS:84');
            const id = exact || params.get('startIndex') === '0' ? 1764836 : 1764837;
            return new Response(JSON.stringify({ type: 'FeatureCollection',
                numberMatched: exact ? 1 : 2, numberReturned: 1,
                features: [{ type: 'Feature', id: exact ? `lotes.fid-${requests.length}` : 'lotes.fid-reused',
                    properties: { id }, geometry }] }));
        } });
        const bounded = await adapter.queryBounds([-56.0884, -15.6155, -56.0864, -15.6135]);
        assert.equal(bounded.complete, true);
        assert.deepEqual(bounded.features.map(feature => feature.id),
            ['BR-CUIABA-LOTES-1764836', 'BR-CUIABA-LOTES-1764837']);
        assert.deepEqual(requests.map(params => params.get('startIndex')), ['0', '1']);
        const first = await adapter.queryIds(['BR-CUIABA-LOTES-1764836']);
        const second = await adapter.queryIds(['BR-CUIABA-LOTES-1764836']);
        assert.deepEqual(first, second);
        assert.deepEqual(first.features[0].geometry, geometry);
        assert.deepEqual(first.features[0].properties.sourceProperties, { id: 1764836 });
        assert.equal(first.features[0].properties.sourceParcelId, '1764836');
        assert.deepEqual(first.absentIds, []);
        for (const tail of ['01764836', '1764836 OR 1=1', 'lotes.fid-generated']) {
            await assert.rejects(adapter.queryIds([descriptor.idPrefix + tail]), /Invalid parcel ID/);
        }
        assert.equal(requests.length, 4);
    });
}
