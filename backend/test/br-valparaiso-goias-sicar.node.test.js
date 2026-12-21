// Verify SICAR municipality-scoped native IDs and safe, unchanged geometry in both runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import descriptor from './fixtures/br-valparaiso-goias-sicar-descriptor.json' with { type: 'json' };
import { createWfsParcelSource } from '../parcels/wfs-source.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

// Synthetic polygon: no additional real parcel sample is retained by this test.
const geometry = { type: 'MultiPolygon', coordinates: [[[
    [-47.954, -16.063], [-47.953, -16.063], [-47.953, -16.062],
    [-47.954, -16.062], [-47.954, -16.063]
]]] };
const nativeId = 'GO-5221858-0846EEFC8BAA4A76B812476C4905ED74';
const parcelId = descriptor.idPrefix + nativeId;

for (const [runtime, factory] of [['backend', createWfsParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: SICAR scopes bounds and exact reads to Valparaíso de Goiás`, async () => {
        const requests = [];
        const source = factory(descriptor, { fetchImpl: async url => {
            const params = new URL(url).searchParams;
            requests.push(params);
            assert.equal(params.get('typeNames'), 'sicar:sicar_imoveis_go');
            assert.equal(params.get('srsName'), 'CRS:84');
            assert.equal(params.get('propertyName'), 'geo_area_imovel,cod_imovel,cod_municipio_ibge');
            assert.equal(params.get('sortBy'), 'cod_imovel');
            assert.equal(params.get('count'), '100');
            assert.equal(params.get('startIndex'), '0');
            const predicate = params.get('cql_filter');
            if (predicate.includes('BBOX')) {
                assert.equal(predicate, "(cod_municipio_ibge = 5221858) AND (BBOX(geo_area_imovel,-47.954,-16.063,-47.953,-16.062,'CRS:84'))");
            } else {
                assert.equal(predicate, `(cod_municipio_ibge = 5221858) AND (cod_imovel IN ('${nativeId}'))`);
            }
            return new Response(JSON.stringify({ type: 'FeatureCollection', numberMatched: 1, numberReturned: 1,
                crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::4326' } },
                features: [{ type: 'Feature', id: `sicar_imoveis_go.fid-changing-${requests.length}`,
                    properties: { cod_imovel: nativeId, cod_municipio_ibge: 5221858, status_imovel: 'AT',
                        municipio: 'VALPARAÍSO DE GOIÁS', area: 1 }, geometry }] }));
        } });
        const bounds = await source.queryBounds([-47.954, -16.063, -47.953, -16.062]);
        const first = await source.queryIds([parcelId]);
        const second = await source.queryIds([parcelId]);
        assert.equal(bounds.complete, true);
        assert.equal(bounds.features[0].id, parcelId);
        assert.deepEqual(first, second);
        assert.deepEqual(first.features[0].geometry, geometry);
        assert.equal(first.features[0].properties.sourceParcelId, nativeId);
        assert.deepEqual(first.features[0].properties.sourceProperties,
            { cod_imovel: nativeId, cod_municipio_ibge: 5221858 });
        assert.deepEqual(first.absentIds, []);
        for (const id of ['GO-5208707-0846EEFC8BAA4A76B812476C4905ED74', nativeId + "' OR 1=1"])
            await assert.rejects(source.queryIds([descriptor.idPrefix + id]), /Invalid parcel ID/);
        assert.equal(requests.length, 3);
    });

    test(`${runtime}: SICAR rejects a provider response outside the municipality`, async () => {
        const source = factory(descriptor, { fetchImpl: async () => new Response(JSON.stringify({
            type: 'FeatureCollection', numberMatched: 1, numberReturned: 1,
            features: [{ type: 'Feature', id: 'source.1', properties: {
                cod_imovel: nativeId, cod_municipio_ibge: 5208707 }, geometry }]
        })) });
        await assert.rejects(source.queryIds([parcelId]), /outside its configured attribute filter/);
    });
}
