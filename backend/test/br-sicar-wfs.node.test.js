// Exercise SICAR's safe native CAR identities and unchanged multipart geometry in both runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'br-sfb-consulta-car-public-wfs', adapter: 'wfs',
    endpoint: 'https://consulta.car.gov.br/geoserver/wfs', version: '2.0.0',
    featureType: 'consulta_publica:iru', geometryField: 'geom',
    idField: 'cod_imovel', idType: 'string', idPrefix: 'BR-CAR-',
    idPattern: '^[A-Z]{2}-[0-9]{7}-[A-F0-9]{32}$',
    outFields: ['cod_imovel'], requestProperties: true, paginationIdentity: 'native-id',
    pageSize: 1, maxFeatures: 10, maxResponseBytes: 16777216
};
const native = ['A', 'B'].map(letter => `PB-2504009-${letter.repeat(32)}`);
const ids = native.map(value => descriptor.idPrefix + value);
// Synthetic multipart geometry with a hole: no additional publisher polygons are retained.
const geometry = { type: 'MultiPolygon', coordinates: [
    [[[-35.905, -7.24], [-35.901, -7.24], [-35.901, -7.236], [-35.905, -7.236], [-35.905, -7.24]],
        [[-35.904, -7.239], [-35.904, -7.238], [-35.903, -7.238], [-35.903, -7.239], [-35.904, -7.239]]],
    [[[-35.9, -7.24], [-35.899, -7.24], [-35.899, -7.239], [-35.9, -7.239], [-35.9, -7.24]]]
] };

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: SICAR bounds paging and repeatable exact reads use only cod_imovel and geom`, async () => {
        const requests = [];
        const adapter = factory(descriptor, { fetchImpl: async url => {
            const query = new URL(url).searchParams;
            requests.push(query);
            assert.equal(query.get('propertyName'), 'geom,cod_imovel');
            assert.equal(query.get('typeNames'), 'consulta_publica:iru');
            assert.equal(query.get('srsName'), 'CRS:84');
            assert.equal(query.get('sortBy'), 'cod_imovel');
            const exact = query.get('cql_filter');
            if (exact) assert.equal(exact, `cod_imovel IN ('${native[0]}')`);
            else assert.equal(query.get('bbox'), '-35.906,-7.241,-35.898,-7.235,CRS:84');
            const index = exact ? 0 : Number(query.get('startIndex'));
            return new Response(JSON.stringify({ type: 'FeatureCollection',
                crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:CRS::84' } },
                numberMatched: exact ? 1 : 2, numberReturned: 1,
                features: [{ type: 'Feature', id: `iru.transport-${exact ? requests.length : 'reused'}`,
                    properties: { cod_imovel: native[index] }, geometry }] }));
        } });
        const bounded = await adapter.queryBounds([-35.906, -7.241, -35.898, -7.235]);
        assert.equal(bounded.complete, true);
        assert.deepEqual(bounded.features.map(feature => feature.id), ids);
        assert.deepEqual(requests.map(query => query.get('startIndex')), ['0', '1']);
        const first = await adapter.queryIds([ids[0]]);
        const second = await adapter.queryIds([ids[0]]);
        assert.deepEqual(first, second);
        assert.deepEqual(first.features[0].geometry, geometry);
        assert.deepEqual(first.features[0].properties.sourceProperties, { cod_imovel: native[0] });
        assert.equal(first.features[0].properties.sourceParcelId, native[0]);
        assert.deepEqual(first.absentIds, []);
        for (const tail of ['iru.transport-1', `${native[0]}' OR 1=1`, native[0].toLowerCase()]) {
            await assert.rejects(adapter.queryIds([descriptor.idPrefix + tail]), /Invalid parcel ID/);
        }
        assert.equal(requests.length, 4);
    });

    test(`${runtime}: SICAR duplicate native IDs fail instead of dropping overlapping declarations`, async () => {
        const adapter = factory(descriptor, { fetchImpl: async () => new Response(JSON.stringify({
            type: 'FeatureCollection', numberMatched: 2, numberReturned: 1,
            features: [{ type: 'Feature', id: 'iru.transport', properties: { cod_imovel: native[0] }, geometry }]
        })) });
        await assert.rejects(adapter.queryBounds([-35.906, -7.241, -35.898, -7.235]), /repeated a native parcel ID/);
    });
}
