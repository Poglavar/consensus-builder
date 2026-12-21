// ANDF transport FIDs change; nup is the durable parcel reference in both runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const catalog = JSON.parse(fs.readFileSync(new URL('../parcels/source-catalog.json', import.meta.url)));
const descriptor = catalog.sources.find(source => source.id === 'bj-andf-efoncier-geoserver');
// Synthetic geometry, independent of the three retained qualification polygons.
const geometry = { type: 'Polygon', coordinates: [[[2.93, 11.12], [2.931, 11.12], [2.931, 11.121], [2.93, 11.12]]] };

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: ANDF nup reads preserve geometry despite changing generated FIDs`, async () => {
        let reads = 0;
        const source = factory(descriptor, { fetchImpl: async input => {
            const url = new URL(input), params = url.searchParams;
            assert.equal(url.origin + url.pathname, descriptor.endpoint);
            assert.equal(params.get('propertyName'), 'boundary,nup');
            assert.equal(params.get('cql_filter'), "nup IN ('101401620')");
            assert.equal(params.get('srsName'), 'CRS:84');
            return new Response(JSON.stringify({ type: 'FeatureCollection', numberMatched: 1,
                numberReturned: 1, features: [{ type: 'Feature', id: `efb_parcel.fid-${++reads}`,
                    properties: { nup: '101401620' }, geometry }] }));
        } });
        const ids = ['BJ-ANDF-101401620'];
        const first = await source.queryIds(ids), second = await source.queryIds(ids);
        assert.equal(reads, 2);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(first.features, second.features);
        assert.equal(first.features[0].id, ids[0]);
        assert.equal(first.features[0].properties.sourceParcelId, '101401620');
        assert.deepEqual(first.features[0].properties.sourceProperties, { nup: '101401620' });
        assert.deepEqual(first.features[0].geometry, geometry);
        await assert.rejects(source.queryIds(['OTHER-101401620']), /different source/);
    });
}
