// Verify the assessor's no-sort, safe-field WFS route in both production runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import descriptor from './fixtures/us-co-elpaso-spatialest-descriptor.json' with { type: 'json' };
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

// Synthetic geometry tests transport behavior without retaining extra research polygons.
const geometry = { type: 'MultiPolygon', coordinates: [[[
    [-104.823, 38.84], [-104.8228, 38.84], [-104.8228, 38.8401], [-104.823, 38.84]
]]] };
const nativeId = '6407318008';
const id = descriptor.idPrefix + nativeId;
for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: bounds and repeated exact reads preserve PARCEL and geometry without sorting`, async () => {
        const requests = [];
        const source = factory(descriptor, { fetchImpl: async input => {
            const url = new URL(input), params = url.searchParams;
            requests.push(params);
            assert.equal(url.origin + url.pathname, descriptor.endpoint);
            assert.equal(params.get('typeNames'), 'el-paso-co:parcels1foot');
            assert.equal(params.get('srsName'), 'CRS:84');
            assert.deepEqual(params.get('propertyName').split(',').sort(), ['PARCEL', 'the_geom']);
            assert.equal(params.has('sortBy'), false);
            assert.equal(params.has('startIndex'), false);
            if (params.has('cql_filter')) assert.equal(params.get('cql_filter'), `PARCEL IN ('${nativeId}')`);
            return Response.json({ type: 'FeatureCollection', numberMatched: 1, numberReturned: 1,
                crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::4326' } },
                features: [{ type: 'Feature', id: `parcels1foot.fid-${requests.length}`,
                    properties: { PARCEL: nativeId }, geometry }] });
        } });
        const bounds = await source.queryBounds([-104.8231, 38.8399, -104.8227, 38.8402]);
        assert.match(requests[0].get('bbox'), /,CRS:84$/);
        const first = await source.queryIds([id]);
        const second = await source.queryIds([id]);
        assert.equal(bounds.complete, true);
        assert.equal(bounds.features[0].id, id);
        assert.deepEqual(first, second);
        assert.deepEqual(first.features[0].geometry, geometry);
        assert.deepEqual(first.features[0].properties.sourceProperties, { PARCEL: nativeId });
        assert.deepEqual(first.absentIds, []);
        await assert.rejects(source.queryIds(['US-CO-EPC-PARCEL:bad-id']), /Invalid parcel ID/);
        assert.equal(requests.length, 3);
    });

    test(`${runtime}: incomplete or repeated unsorted pages fail closed`, async () => {
        let requests = 0;
        const source = factory({ ...descriptor, pageSize: 1 }, { fetchImpl: async () => {
            requests++;
            return Response.json({ type: 'FeatureCollection', numberMatched: 2, numberReturned: 1,
                features: [{ type: 'Feature', id: 'repeated-transport-id', properties: { PARCEL: nativeId }, geometry }] });
        } });
        await assert.rejects(source.queryBounds([-104.8231, 38.8399, -104.8227, 38.8402]), /repeated/);
        assert.equal(requests, 2);
    });
}
