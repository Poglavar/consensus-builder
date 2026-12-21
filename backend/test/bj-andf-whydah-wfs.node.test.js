// Lock Ouidah's safe sorted WFS requests and unchanged native-NUP geometry in both runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const catalog = JSON.parse(fs.readFileSync(new URL('../parcels/source-catalog.json', import.meta.url)));
const descriptor = catalog.sources.find(source => source.id === 'bj-andf-efoncier-geoserver');
// Synthetic Ouidah-area polygon with a deliberate repeated vertex; never a research sample.
const geometry = { type: 'Polygon', coordinates: [[
    [2.073, 6.359], [2.073, 6.359], [2.0731, 6.359],
    [2.0731, 6.3591], [2.073, 6.3591], [2.073, 6.359]
]] };
const nativeIds = ['101236307', '101356959', '101407321'];
const ids = nativeIds.map(id => descriptor.idPrefix + id);

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: Whydah NUP sorting, safe fields, paging and repeated exact geometry`, async () => {
        const calls = [];
        let serial = 0;
        const source = factory({ ...descriptor, pageSize: 1 }, { fetchImpl: async input => {
            const url = new URL(input), p = url.searchParams;
            assert.equal(url.origin + url.pathname, descriptor.endpoint);
            assert.equal(p.get('typeNames'), 'efb:efb_parcel');
            assert.equal(p.get('propertyName'), 'boundary,nup');
            assert.equal(p.get('sortBy'), 'nup');
            assert.equal(p.get('srsName'), 'CRS:84');
            assert.equal(p.get('count'), '1');
            const offset = Number(p.get('startIndex'));
            const exact = p.has('cql_filter');
            if (exact) assert.equal(p.get('cql_filter'), "nup IN ('101236307','101356959','101407321')");
            else assert.equal(p.get('bbox'), '2.072,6.358,2.074,6.361,CRS:84');
            calls.push({ exact, offset });
            return new Response(JSON.stringify({ type: 'FeatureCollection', numberMatched: 3, numberReturned: 1,
                features: [{ type: 'Feature', id: `efb_parcel.fid-${++serial}`,
                    properties: { nup: nativeIds[offset], unused: 'discard-me' }, geometry }] }));
        } });
        const bounds = await source.queryBounds([2.072, 6.358, 2.074, 6.361]);
        const first = await source.queryIds(ids), second = await source.queryIds(ids);
        assert.equal(bounds.complete, true);
        assert.deepEqual(bounds.features.map(feature => feature.id), ids);
        assert.deepEqual(first, second);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        for (const feature of first.features) {
            assert.deepEqual(feature.geometry, geometry);
            assert.deepEqual(feature.properties.sourceProperties, { nup: feature.properties.sourceParcelId });
        }
        assert.deepEqual(calls, [false, true, true].flatMap(exact => [0, 1, 2].map(offset => ({ exact, offset }))));
        await assert.rejects(source.queryIds(['BJ-ANDF-101236307\u0027 OR 1=1']), /Invalid parcel ID/);
        assert.equal(calls.length, 9);
    });
}
