// Exercise exact unchanged geometry identities for non-unique cadastral attribute keys in both runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWfsParcelSource } from '../parcels/wfs-source.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
import { sha256Hex } from '../parcels/portable-hash.js';

const descriptor = {
    id: 'composite-test', adapter: 'wfs', endpoint: 'https://example.test/wfs',
    version: '2.0.0', featureType: 'ices:PredioTest', geometryField: 'geom',
    idField: 'Clave', idType: 'string', idPattern: '^[0-9]{18}$',
    idPrefix: 'TEST|Clave=', identityKind: 'attribute-geometry-sha256-v1',
    outFields: ['Clave'], requestProperties: true, pageSize: 2, maxResponseBytes: 4096
};
const key = '011000022365155001';
const geometries = [0, 0.0002].map(delta => ({ type: 'Polygon', coordinates: [[
    [-106 + delta, 23], [-105.9999 + delta, 23], [-105.9999 + delta, 23.0001], [-106 + delta, 23]
]] }));
const ids = geometries.map(g => `${descriptor.idPrefix}${key}|geom-sha256=${sha256Hex(JSON.stringify(g))}`);

for (const [runtime, factory] of [['backend', createWfsParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime} retains siblings, ignores changing FIDs and independently resolves exact composites`, async () => {
        const requests = [];
        let generation = 0;
        const adapter = factory(descriptor, { fetchImpl: async url => {
            const p = new URL(url).searchParams;
            requests.push(p);
            assert.equal(p.get('propertyName'), 'geom,Clave');
            assert.equal(p.get('srsName'), 'CRS:84');
            if (p.has('cql_filter')) assert.equal(p.get('cql_filter'), `Clave IN ('${key}')`);
            return new Response(JSON.stringify({ type: 'FeatureCollection', numberMatched: 3, numberReturned: p.get('startIndex') === '2' ? 1 : 2,
                features: (p.get('startIndex') === '2' ? [geometries[1]] : [geometries[0], geometries[0]]).map((geometry, i) => ({
                    type: 'Feature', id: `PredioTest.fid-${generation++}-${i}`, properties: { Clave: key }, geometry
                })) }));
        } });
        const bounds = await adapter.queryBounds([-106.001, 22.999, -105.999, 23.001]);
        assert.deepEqual(bounds.features.map(f => f.id), ids);
        assert.deepEqual(bounds.features.map(f => f.geometry), geometries);
        assert.equal(bounds.features[0].properties.sourceParcelId, key);
        // The duplicate first-page row is legitimately deduplicated without losing a sibling.
        const first = await adapter.queryIds([ids[0]]);
        assert.deepEqual((await adapter.queryIds([ids[0]])).features, first.features);
        assert.deepEqual(first.features.map(f => f.id), [ids[0]]);
        const absent = `${descriptor.idPrefix}${key}|geom-sha256=${'0'.repeat(64)}`;
        assert.deepEqual((await adapter.queryIds([absent])).absentIds, [absent]);
        assert.equal(requests.filter(p => p.has('cql_filter')).length, 6);
        await assert.rejects(adapter.queryIds([descriptor.idPrefix + key]), /Invalid composite/);
    });
    test(`${runtime} rejects a repeated whole page rather than claiming complete enumeration`, async () => {
        const adapter = factory({ ...descriptor, pageSize: 1 }, { fetchImpl: async () => new Response(JSON.stringify({
            type: 'FeatureCollection', numberMatched: 2, numberReturned: 1, features: [{
                type: 'Feature', id: 'changing-fid', properties: { Clave: key }, geometry: geometries[0]
            }]
        })) });
        await assert.rejects(adapter.queryIds([ids[0]]), /repeated a composite identity page/);
    });
}
