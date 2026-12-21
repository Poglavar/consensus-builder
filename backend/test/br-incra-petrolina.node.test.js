// Exercise Petrolina's SIGEF backend and browser relay with safe UUID reads and unchanged polygons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories, createBrowserProviderFetch } from '../parcels/browser-source-runtime.js';

const uuid = 'b431dc15-2219-48a2-ab5f-d67478ce0434';
const missing = '00000000-0000-4000-8000-000000000000';
const descriptor = {
    id: 'br-incra-geonode-parcels', adapter: 'wfs',
    endpoint: 'https://geonodeincra.serpro.gov.br/geoserver/ows',
    featureType: 'geonode:sigef_geo', version: '1.0.0',
    idField: 'parcela_codigo', idType: 'string', idPrefix: 'BR-INCRA-SIGEF-',
    idPattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
    outFields: ['parcela_codigo'], geometryField: 'geometry', requestProperties: true,
    pageSize: 100, idBatchSize: 3, maxFeatures: 1000, maxBboxKm2: 25,
    maxResponseBytes: 16777216, browserTransport: 'relay',
    metricSrid: 32723, cityIds: ['sao_luis', 'petrolina'],
    metricSridByCity: { sao_luis: 32723, petrolina: 32724 }
};
const bounds = [-40.53, -9.42, -40.49, -9.38];
// Synthetic shell, hole and disconnected member test preservation without copying research proof.
const shell = [[-40.525,-9.405],[-40.523,-9.405],[-40.523,-9.402],[-40.525,-9.402],[-40.525,-9.405]];
const hole = [[-40.5248,-9.4048],[-40.5248,-9.4046],[-40.5246,-9.4046],[-40.5246,-9.4048],[-40.5248,-9.4048]];
const geometry = { type: 'MultiPolygon', coordinates: [[shell, hole], [shell.map(([x,y]) => [x + 0.003,y])]] };

function setup(transport, { status = 200, foreign = false, inconsistent = false } = {}) {
    const calls = [], relayCalls = [];
    const upstream = async input => {
        const url = new URL(input), q = url.searchParams;
        calls.push(url);
        assert.equal(url.origin + url.pathname, descriptor.endpoint);
        assert.equal(q.get('service'), 'WFS');
        assert.equal(q.get('request'), 'GetFeature');
        assert.equal(q.get('version'), '1.0.0');
        assert.equal(q.get('typeName'), 'geonode:sigef_geo');
        assert.equal(q.get('srsName'), 'EPSG:4326');
        assert.equal(q.get('propertyName'), 'geometry,parcela_codigo');
        assert.equal(q.get('maxFeatures'), '100');
        assert.equal(q.get('startIndex'), '0');
        assert.equal(q.has('featureID'), false);
        if (status !== 200) return new Response('Unavailable', { status });
        const filter = q.get('cql_filter');
        if (filter) assert.match(filter, /^parcela_codigo IN \('[0-9a-f-]+'\)$/);
        else assert.equal(q.get('bbox'), bounds.join(',') + ',EPSG:4326');
        const features = filter?.includes(missing) ? [] : [{ type: 'Feature',
            id: `sigef_geo.${calls.length}`, properties: { parcela_codigo: foreign ? missing : uuid }, geometry }];
        return Response.json({ type: 'FeatureCollection', totalFeatures: inconsistent ? 2 : features.length,
            features, crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::4326' } } });
    };
    let fetchImpl = upstream;
    if (transport === 'browser') fetchImpl = createBrowserProviderFetch(descriptor, {
        relayBase: 'https://app.example/api', fetchImpl: async (url, init) => {
            relayCalls.push({ url, init });
            assert.equal(url, 'https://app.example/api/parcel-provider-relay/br-incra-geonode-parcels');
            assert.equal(init.method, 'POST');
            assert.equal(init.credentials, 'omit');
            const request = JSON.parse(init.body);
            assert.equal(request.method, 'GET');
            assert.equal(request.redirect, 'error');
            return upstream(request.url);
        }
    });
    const factory = transport === 'backend' ? createParcelSource : browserParcelFactories.wfs;
    return { source: factory(structuredClone(descriptor), { fetchImpl }), calls, relayCalls };
}

for (const transport of ['backend', 'browser']) {
    test(`Petrolina ${transport}: bounded and independent UUID reads preserve every polygon member`, async () => {
        const { source, calls, relayCalls } = setup(transport);
        const id = descriptor.idPrefix + uuid;
        const bounded = await source.queryBounds(bounds);
        const first = await source.queryIds([id]);
        const second = await source.queryIds([id]);
        for (const result of [bounded, first, second]) {
            assert.equal(result.complete, true);
            assert.equal(result.features.length, 1);
            assert.equal(result.features[0].id, id);
            assert.equal(result.features[0].properties.sourceParcelId, uuid);
            assert.deepEqual(Object.keys(result.features[0].properties.sourceProperties), ['parcela_codigo']);
            assert.deepEqual(result.features[0].geometry, geometry);
        }
        assert.deepEqual(first, second);
        assert.deepEqual(first.absentIds, []);
        assert.equal(calls.length, 3);
        assert.equal(relayCalls.length, transport === 'browser' ? 3 : 0);
        assert.equal(calls[1].searchParams.get('cql_filter'), `parcela_codigo IN ('${uuid}')`);
    });

    test(`Petrolina ${transport}: explicit absence requires a complete successful response`, async () => {
        const { source } = setup(transport);
        const id = descriptor.idPrefix + missing;
        const result = await source.queryIds([id]);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features, []);
        assert.deepEqual(result.absentIds, [id]);
        await assert.rejects(setup(transport, { status: 403 }).source.queryIds([id]));
        await assert.rejects(setup(transport, { inconsistent: true }).source.queryIds([id]), /incomplete pagination/);
        await assert.rejects(setup(transport, { foreign: true }).source.queryIds([descriptor.idPrefix + uuid]), /unexpected parcels/);
    });

    test(`Petrolina ${transport}: invalid or foreign identities fail before any provider request`, async () => {
        const { source, calls, relayCalls } = setup(transport);
        for (const id of ['OTHER-' + uuid, descriptor.idPrefix + "' OR 1=1", descriptor.idPrefix + 'invalid']) {
            await assert.rejects(source.queryIds([id]), /different source|Invalid parcel ID/);
        }
        assert.equal(calls.length, 0);
        assert.equal(relayCalls.length, 0);
    });
}

test('Petrolina metric mapping retains the existing São Luís frame and rejects incomplete city mappings', () => {
    const before = structuredClone(descriptor);
    createParcelSource(descriptor, { fetchImpl: async () => { throw new Error('Unexpected network request'); } });
    assert.deepEqual(descriptor, before);
    assert.equal(descriptor.metricSrid, 32723);
    assert.equal(descriptor.metricSridByCity.petrolina, 32724);
    assert.throws(() => createParcelSource({ ...descriptor, metricSridByCity: { petrolina: 32724 } }), /city metric projections/);
});
