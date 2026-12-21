import test from 'node:test';
import assert from 'node:assert/strict';
import descriptor from './fixtures/br-macapa-sicar-descriptor.json' with { type: 'json' };
import { createWfsParcelSource } from '../parcels/wfs-source.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

// Synthetic geometry and identifier; no additional research polygons retained.
const nativeId = 'AP-1600303-00000000000000000000000000000001';
const parcelId = descriptor.idPrefix + nativeId;
const geometry = { type: 'MultiPolygon', coordinates: [[[
    [-51.077, 0.294], [-51.076, 0.294], [-51.076, 0.295],
    [-51.077, 0.295], [-51.077, 0.294]
]]] };
const row = (municipality = 1600303, fid = 'transport.1') => ({
    type: 'Feature', id: fid, geometry,
    properties: { cod_imovel: nativeId, cod_municipio_ibge: municipality, status_imovel: 'AT' }
});
const response = features => new Response(JSON.stringify({ type: 'FeatureCollection',
    numberMatched: features.length, numberReturned: features.length, features }));

for (const [runtime, factory] of [['backend', createWfsParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: Macapá SICAR uses municipal native IDs and unchanged safe geometry`, async () => {
        const requests = [];
        const source = factory(descriptor, { fetchImpl: async url => {
            const parsed = new URL(url), params = parsed.searchParams;
            requests.push(params);
            assert.equal(parsed.origin + parsed.pathname, descriptor.endpoint);
            assert.equal(params.get('typeNames'), 'sicar:sicar_imoveis_ap');
            assert.equal(params.get('propertyName'), 'geo_area_imovel,cod_imovel,cod_municipio_ibge');
            assert.equal(params.get('srsName'), 'CRS:84');
            assert.equal(params.get('sortBy'), 'cod_imovel');
            assert.equal(params.get('count'), '100');
            assert.equal(params.get('startIndex'), '0');
            assert.equal(params.get('cql_filter'), requests.length === 1
                ? "(cod_municipio_ibge = 1600303) AND (BBOX(geo_area_imovel,-51.077,0.294,-51.076,0.295,'CRS:84'))"
                : `(cod_municipio_ibge = 1600303) AND (cod_imovel IN ('${nativeId}'))`);
            return response([row(1600303, `transport.${requests.length}`)]);
        } });
        const bounded = await source.queryBounds([-51.077, 0.294, -51.076, 0.295]);
        const first = await source.queryIds([parcelId]);
        const second = await source.queryIds([parcelId]);
        assert.equal(bounded.complete, true);
        assert.equal(bounded.features[0].id, parcelId);
        assert.deepEqual(first, second);
        assert.deepEqual(first.features[0].geometry, geometry);
        assert.deepEqual(first.features[0].properties.sourceProperties,
            { cod_imovel: nativeId, cod_municipio_ibge: 1600303 });
        assert.equal(first.features[0].properties.sourceId, descriptor.id);
        assert.equal(first.features[0].properties.sourceParcelId, nativeId);
        assert.deepEqual(first.absentIds, []);
        await assert.rejects(source.queryIds([descriptor.idPrefix + nativeId.replace('1600303', '1600600')]), /Invalid parcel ID/);
        assert.equal(requests.length, 3);
    });

    test(`${runtime}: Macapá SICAR rejects foreign municipalities and repeated native keys`, async () => {
        const foreign = factory(descriptor, { fetchImpl: async () => response([row(1600600)]) });
        await assert.rejects(foreign.queryIds([parcelId]), /outside its configured attribute filter/);
        const duplicate = factory(descriptor, { fetchImpl: async () => response([row(), row(1600303, 'transport.2')]) });
        await assert.rejects(duplicate.queryIds([parcelId]), /repeated a native parcel ID/);
    });
}
