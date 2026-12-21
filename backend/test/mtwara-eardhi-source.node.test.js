// Exercise the shared backend/browser WFS contract used for Mtwara's qualified survey parcels.
import test from 'node:test';
import assert from 'node:assert/strict';
import catalog from '../parcels/source-catalog.json' with { type: 'json' };
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = catalog.sources.find(row => row.id === 'tz-mlhhds-eardhi-taspro-qualified-spatial-units');
const uids = ['77174021-0ae3-427e-a84e-016b78153443', 'b9ca0682-084f-4606-a83e-1f711d6e0fe6'];
// Synthetic polygons: no provider datasets or personal attributes are fixtures.
const geometry = x => ({ type: 'Polygon', coordinates: [[[x, -10.313], [x + 0.0001, -10.313],
    [x + 0.0001, -10.3129], [x, -10.3129], [x, -10.313]]] });
const geometries = [geometry(40.163), geometry(40.164)];
for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: Mtwara UUIDs survive changing GeoServer FIDs, paging and independent reads`, async () => {
        const requests = [];
        const source = factory({ ...descriptor, pageSize: 1, idBatchSize: 1, maxResponseBytes: 16384 }, {
            fetchImpl: async input => {
                const url = new URL(input), p = url.searchParams;
                requests.push(p);
                assert.equal(url.origin + url.pathname, descriptor.endpoint);
                assert.equal(p.get('typeNames'), 'taspro:qualified_spatial_units');
                assert.equal(p.get('srsName'), 'CRS:84');
                assert.equal(p.get('propertyName'), 'geom,uid');
                assert.equal(p.get('sortBy'), 'id');
                const exact = p.has('cql_filter');
                const index = exact ? uids.findIndex(uid => p.get('cql_filter').includes(uid)) : Number(p.get('startIndex'));
                assert.ok(index >= 0 && index < 2);
                return new Response(JSON.stringify({ type: 'FeatureCollection', numberMatched: exact ? 1 : 2,
                    numberReturned: 1, crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } },
                    features: [{ type: 'Feature', id: `qualified_spatial_units.fid-changing-${requests.length}`,
                        properties: { uid: uids[index] }, geometry: geometries[index] }] }));
            }
        });
        const bounds = await source.queryBounds([40.162, -10.314, 40.165, -10.312]);
        assert.equal(bounds.complete, true);
        assert.deepEqual(bounds.features.map(row => row.id), uids.map(uid => descriptor.idPrefix + uid));
        assert.deepEqual(requests.map(p => p.get('startIndex')), ['0', '1']);
        const ids = bounds.features.map(row => row.id);
        const first = await source.queryIds(ids), second = await source.queryIds(ids);
        assert.equal(requests.length, 6, 'each exact read makes fresh provider queries');
        assert.deepEqual(first, second);
        assert.deepEqual(first.features.map(row => row.geometry), geometries);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(first.features.map(row => row.properties.sourceProperties), uids.map(uid => ({ uid })));
        await assert.rejects(source.queryIds(['foreign/uid/' + uids[0]]), /different source/);
        assert.equal(requests.length, 6, 'foreign IDs never reach the provider');
    });
}
