// Synthetic polygons test PIT20 routing without retaining additional source parcels.
import test from 'node:test';
import assert from 'node:assert/strict';
import descriptor from './fixtures/mx-sedatu-pit20-descriptor.json' with { type: 'json' };
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const nativeIds = [3373564, 3373561.0000000005];
const ids = nativeIds.map(id => descriptor.idPrefix + id);
const geometry = { type: 'MultiPolygon', coordinates: [
    [[[-96.728, 17.110], [-96.727, 17.110], [-96.727, 17.111], [-96.728, 17.110]],
        [[-96.7278, 17.1101], [-96.7276, 17.1101], [-96.7276, 17.1102], [-96.7278, 17.1101]]],
    [[[-96.726, 17.110], [-96.725, 17.110], [-96.725, 17.111], [-96.726, 17.110]]]
] };
function response(nativeId, offset, matched = 2) {
    return new Response(JSON.stringify({ type: 'FeatureCollection', numberMatched: matched, numberReturned: 1,
        crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::4326' } },
        features: [{ type: 'Feature', id: `a__20_PARCELAS_RAN_20200.${offset}`,
            properties: { PAR_ID: nativeId }, geometry }] }));
}

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: PIT20 pages safe fields and repeats exact native reads with unchanged geometry`, async () => {
        const requests = [];
        const source = factory({ ...descriptor, pageSize: 1, minRequestIntervalMs: undefined }, { fetchImpl: async url => {
            const parsed = new URL(url), params = parsed.searchParams;
            requests.push(params);
            assert.equal(parsed.origin + parsed.pathname, descriptor.endpoint);
            assert.equal(params.get('typeNames'), 'geonode:a__20_PARCELAS_RAN_20200');
            assert.equal(params.get('propertyName'), 'the_geom,PAR_ID');
            assert.equal(params.get('sortBy'), 'PAR_ID');
            assert.equal(params.get('srsName'), 'CRS:84');
            assert.equal(params.get('count'), '1');
            if (params.has('cql_filter')) {
                assert.equal(params.get('cql_filter'), 'PAR_ID IN (3373564,3373561.0000000005)');
                assert.equal(params.has('bbox'), false);
            } else assert.equal(params.get('bbox'), '-96.74,17.09,-96.72,17.11,CRS:84');
            const offset = Number(params.get('startIndex'));
            return response(nativeIds[offset], offset);
        } });
        const bounds = await source.queryBounds([-96.74, 17.09, -96.72, 17.11]);
        const first = await source.queryIds(ids), second = await source.queryIds(ids);
        assert.deepEqual(bounds.features.map(feature => feature.id), ids);
        assert.deepEqual(first, second);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(requests.map(params => params.get('startIndex')), ['0', '1', '0', '1', '0', '1']);
        for (const feature of first.features) {
            assert.deepEqual(feature.geometry, geometry);
            assert.equal(feature.properties.sourceParcelId, feature.id.slice(descriptor.idPrefix.length));
            assert.deepEqual(Object.keys(feature.properties.sourceProperties), ['PAR_ID']);
        }
    });

    test(`${runtime}: PIT20 rejects invalid IDs before network access`, async () => {
        const source = factory(descriptor, { fetchImpl: async () => assert.fail('invalid ID reached provider') });
        for (const id of ['MEX-RAN-PIT24-3373564', descriptor.idPrefix + '03373564', descriptor.idPrefix + '3373564 OR 1=1', descriptor.idPrefix + '3373561.00000000050', descriptor.idPrefix + '3e6', descriptor.idPrefix + '-0', descriptor.idPrefix + 'NaN', descriptor.idPrefix + 'Infinity']) {
            await assert.rejects(source.queryIds([id]), { status: 400 });
        }
    });

    test(`${runtime}: PIT20 rejects missing native keys and never substitutes transport IDs`, async () => {
        const source = factory(descriptor, { fetchImpl: async () => response(undefined, 0, 1) });
        await assert.rejects(source.queryIds([ids[0]]), /missing or invalid native parcel ID/);
    });
}
