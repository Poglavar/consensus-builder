// Exercise Matamoros PIT28 native parcel reads through production backend and browser factories.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories, createBrowserProviderFetch } from '../parcels/browser-source-runtime.js';
import { validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';

const descriptor = {
    id: 'mx-sedatu-ran-pit28-parcelas-2020', adapter: 'wfs',
    endpoint: 'https://ide.sedatu.gob.mx/geoserver/ows',
    featureType: 'geonode:a__28_PARCELAS_RAN_2020', version: '1.0.0',
    geometryField: 'the_geom', idField: 'CLAVE', idType: 'string',
    idPrefix: 'MX-SEDATU-RAN-PIT28-CLAVE-', idPattern: '^[0-9]{8}-[0-9]{19}$',
    outFields: ['CLAVE', 'DES_TIPOPR'], requestProperties: true,
    attributeFilters: { DES_TIPOPR: 'PARCELA' }, browserTransport: 'relay',
    cityIds: ['reynosa', 'matamoros'], pageSize: 1, idBatchSize: 3,
    maxResponseBytes: 16777216
};
// Synthetic multipart geometry with a hole; no additional provider polygons are retained.
const geometry = { type: 'MultiPolygon', coordinates: [
    [
        [[-97.55, 25.889], [-97.549, 25.889], [-97.549, 25.89], [-97.55, 25.89], [-97.55, 25.889]],
        [[-97.5498, 25.8892], [-97.5498, 25.8894], [-97.5496, 25.8894], [-97.5496, 25.8892], [-97.5498, 25.8892]]
    ],
    [[[-97.548, 25.889], [-97.547, 25.889], [-97.547, 25.89], [-97.548, 25.89], [-97.548, 25.889]]]
] };
const keys = ['28022043-0100000100000000193', '28022043-0100000100000000183'];
const ids = keys.map(key => descriptor.idPrefix + key);
const rows = keys.map((CLAVE, index) => ({ type: 'Feature',
    id: `a__28_PARCELAS_RAN_2020.${index + 1}`, geometry,
    properties: { CLAVE, DES_TIPOPR: 'PARCELA' } }));
const response = (features, totalFeatures = features.length) => new Response(JSON.stringify({
    type: 'FeatureCollection', totalFeatures, numberMatched: totalFeatures,
    numberReturned: features.length, features,
    crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::4326' } }
}));

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`Matamoros ${runtime} pages bounded parcels and repeats exact CLAVE reads unchanged`, async () => {
        const requests = [];
        const source = factory(descriptor, { fetchImpl: async input => {
            const url = new URL(input), params = url.searchParams;
            requests.push(params);
            assert.equal(url.origin + url.pathname, descriptor.endpoint);
            assert.equal(params.get('typeName'), descriptor.featureType);
            assert.equal(params.get('propertyName'), 'the_geom,CLAVE,DES_TIPOPR');
            assert.equal(params.get('srsName'), 'EPSG:4326');
            assert.equal(params.get('sortBy'), 'CLAVE');
            assert.equal(params.get('maxFeatures'), '1');
            const filter = params.get('cql_filter');
            assert.ok(filter.startsWith("(DES_TIPOPR = 'PARCELA') AND ("));
            if (filter.includes('BBOX(')) {
                assert.equal(filter, "(DES_TIPOPR = 'PARCELA') AND (BBOX(the_geom,-97.551,25.888,-97.546,25.891,'CRS:84'))");
            } else {
                assert.equal(filter, `(DES_TIPOPR = 'PARCELA') AND (CLAVE IN ('${keys.join("','")}'))`);
                assert.equal(params.has('featureId'), false);
                assert.equal(params.has('featureID'), false);
            }
            const offset = Number(params.get('startIndex'));
            return response(rows.slice(offset, offset + 1), rows.length);
        } });
        const bounds = await source.queryBounds([-97.551, 25.888, -97.546, 25.891]);
        const first = await source.queryIds(ids);
        const second = await source.queryIds(ids);
        assert.deepEqual(bounds.features, first.features);
        assert.deepEqual(first, second);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(first.features.map(row => row.id), ids);
        assert.deepEqual(requests.map(params => params.get('startIndex')), ['0', '1', '0', '1', '0', '1']);
        for (const [index, feature] of first.features.entries()) {
            assert.deepEqual(feature.geometry, geometry);
            assert.deepEqual(feature.properties.sourceProperties, { CLAVE: keys[index], DES_TIPOPR: 'PARCELA' });
            assert.equal(feature.properties.sourceParcelId, keys[index]);
        }
    });

    test(`Matamoros ${runtime} rejects non-parcels on both bounded and exact routes`, async () => {
        const source = factory(descriptor, { fetchImpl: async () => response([
            { ...rows[0], properties: { CLAVE: keys[0], DES_TIPOPR: 'NO VALIDO' } }
        ]) });
        await assert.rejects(source.queryBounds([-97.551, 25.888, -97.546, 25.891]), /outside its configured attribute filter/);
        await assert.rejects(source.queryIds([ids[0]]), /outside its configured attribute filter/);
    });

    test(`Matamoros ${runtime} distinguishes absent native IDs from invalid caller IDs`, async () => {
        let calls = 0;
        const source = factory(descriptor, { fetchImpl: async () => { calls++; return response([]); } });
        const absent = await source.queryIds([ids[0]]);
        assert.equal(absent.complete, true);
        assert.deepEqual(absent.features, []);
        assert.deepEqual(absent.absentIds, [ids[0]]);
        await assert.rejects(source.queryIds([`${ids[0]}' OR 1=1`]), /Invalid parcel ID/);
        await assert.rejects(source.queryIds(['ANOTHER-SOURCE-' + keys[0]]), /different source/);
        assert.equal(calls, 1);
    });
}

test('Matamoros browser sends safe PIT28 fields through the endpoint-pinned relay', async () => {
    let calls = 0;
    const source = browserParcelFactories.wfs(descriptor, { fetchImpl: createBrowserProviderFetch(descriptor, {
        relayBase: 'https://backend.example', fetchImpl: async (input, options) => {
            calls++;
            assert.equal(input, `https://backend.example/parcel-provider-relay/${descriptor.id}`);
            const envelope = JSON.parse(options.body);
            const validate = value => validateParcelProviderRelayRequest(descriptor.id, value, { sources: [descriptor] });
            const checked = validate(envelope);
            assert.equal(checked.target.origin + checked.target.pathname, descriptor.endpoint);
            assert.equal(checked.target.searchParams.get('propertyName'), 'the_geom,CLAVE,DES_TIPOPR');
            for (const endpoint of ['https://another.example/geoserver/ows', 'https://ide.sedatu.gob.mx/another-service']) {
                const changed = new URL(envelope.url);
                const target = new URL(endpoint);
                target.search = changed.search;
                assert.throws(() => validate({ ...envelope, url: target.href }));
            }
            return response([rows[0]]);
        }
    }) });
    const result = await source.queryIds([ids[0]]);
    assert.equal(calls, 1);
    assert.equal(result.features[0].id, ids[0]);
    assert.deepEqual(result.features[0].geometry, geometry);
});
