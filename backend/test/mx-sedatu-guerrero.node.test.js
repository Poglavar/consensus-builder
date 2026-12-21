// Exercise Guerrero's safe parcel filter, native CLAVE identity and both runtime factories.
import test from 'node:test';
import assert from 'node:assert/strict';
import descriptor from './fixtures/mx-sedatu-guerrero-descriptor.json' with { type: 'json' };
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const keys = ['12001034-0100000200000000462', '12001034-0100000200000000499'];
const ids = keys.map(key => descriptor.idPrefix + key);
const bounds = [-99.82, 16.89, -99.819, 16.891];
// Synthetic multipart geometry with a hole avoids retaining additional live parcel proof.
const geometry = { type: 'MultiPolygon', coordinates: [
    [[[-99.82, 16.89], [-99.819, 16.89], [-99.819, 16.891], [-99.82, 16.89]],
        [[-99.8198, 16.8901], [-99.8196, 16.8901], [-99.8196, 16.8902], [-99.8198, 16.8901]]],
    [[[-99.819, 16.89], [-99.818, 16.89], [-99.818, 16.891], [-99.819, 16.89]]]
] };
function response(offset, transportId, changes = {}) {
    return new Response(JSON.stringify({ type: 'FeatureCollection', numberMatched: 2, numberReturned: 1,
        crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } },
        features: [{ type: 'Feature', id: `a__12_PARCELAS_RAN_2020.${transportId}`,
            properties: { CLAVE: keys[offset], DES_TIPOPR: 'PARCELA' }, geometry, ...changes }] }));
}

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: Guerrero pages parcel-only bounds and repeats exact CLAVE reads unchanged`, async () => {
        const requests = [];
        const source = factory({ ...descriptor, pageSize: 1, minRequestIntervalMs: undefined }, { fetchImpl: async url => {
            const parsed = new URL(url), params = parsed.searchParams;
            requests.push(params);
            assert.equal(parsed.origin + parsed.pathname, descriptor.endpoint);
            assert.equal(params.get('typeNames'), descriptor.featureType);
            assert.equal(params.get('propertyName'), 'the_geom,CLAVE,DES_TIPOPR');
            assert.equal(params.get('sortBy'), 'CLAVE');
            assert.equal(params.get('srsName'), 'CRS:84');
            assert.equal(params.get('count'), '1');
            assert.equal(params.has('bbox'), false);
            const predicate = "DES_TIPOPR = 'PARCELA' AND CLAVE IS NOT NULL";
            assert.equal(params.get('cql_filter'), requests.length <= 2
                ? `(${predicate}) AND (BBOX(the_geom,${bounds.join(',')},'CRS:84'))`
                : `(${predicate}) AND (CLAVE IN ('${keys.join("','")}'))`);
            return response(Number(params.get('startIndex')), requests.length);
        } });
        const area = await source.queryBounds(bounds);
        const first = await source.queryIds(ids), second = await source.queryIds(ids);
        assert.equal(area.complete, true);
        assert.deepEqual(area.features.map(feature => feature.id), ids);
        assert.deepEqual(first, second, 'transport FID changes must leave native identity stable');
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(requests.map(params => params.get('startIndex')), ['0', '1', '0', '1', '0', '1']);
        for (const feature of first.features) {
            assert.deepEqual(feature.geometry, geometry);
            assert.equal(feature.properties.sourceParcelId, feature.id.slice(descriptor.idPrefix.length));
            assert.deepEqual(Object.keys(feature.properties.sourceProperties), ['CLAVE', 'DES_TIPOPR']);
        }
    });

    test(`${runtime}: Guerrero rejects non-parcel rows and null keys even if the provider ignores filters`, async () => {
        for (const properties of [{ CLAVE: keys[0], DES_TIPOPR: 'SOLAR' }, { CLAVE: null, DES_TIPOPR: 'PARCELA' }]) {
            const source = factory({ ...descriptor, pageSize: 1 }, { fetchImpl: async () => response(0, 3650, { properties }) });
            await assert.rejects(source.queryIds([ids[0]]), /outside its configured attribute filter/);
        }
    });

    test(`${runtime}: Guerrero rejects repeated native keys and foreign IDs`, async () => {
        const source = factory({ ...descriptor, pageSize: 1, minRequestIntervalMs: undefined }, { fetchImpl: async () => response(0, 3650) });
        await assert.rejects(source.queryIds(ids), /repeated a native parcel ID/);
        const invalid = factory(descriptor, { fetchImpl: async () => assert.fail('invalid key reached upstream') });
        for (const id of ['FOREIGN-' + keys[0], descriptor.idPrefix + keys[0] + "' OR 1=1", descriptor.idPrefix + '3650']) {
            await assert.rejects(invalid.queryIds([id]), { status: 400 });
        }
    });
}
