// Exercise safe OGC exact reads and the bounded public reader in both production runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
import { validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';
import { PRAIA_GRANDE_ENDPOINT, isPraiaGrandeReaderRequest } from '../parcels/praia-grande-reader-fetch.js';

const descriptor = {
    id: 'br-praia-grande-geopg-lotes', adapter: 'wfs', endpoint: PRAIA_GRANDE_ENDPOINT,
    version: '1.1.0', featureType: 'PraiaGrandePlantaCadastral:lotes',
    idField: 'top_id', idType: 'string', idPrefix: 'BR-PRAIA-GRANDE-', idPattern: '^[0-9]+$',
    outFields: ['top_id'], geometryField: 'the_geom', requestProperties: true,
    responseSrid: 4326, idFilter: 'ogc', wfsPublicReader: 'jina-v1',
    pageSize: 2, maxFeatures: 10, maxBboxKm2: 2, maxResponseBytes: 32768
};
const geometry = { type: 'Polygon', coordinates: [[[-46.47,-24.012],[-46.4699,-24.012],
    [-46.4699,-24.0119],[-46.47,-24.012]]] };
const feature = id => ({ type: 'Feature', id: `lotes.${id}`, geometry, properties: { top_id: id } });
const wrapper = (source, payload) => new Response(`Title: \n\nURL Source: ${source}\n\nMarkdown Content:\n${JSON.stringify(payload)}\n`);
const payload = features => ({ type: 'FeatureCollection', features, totalFeatures: features.length, numberMatched: features.length,
    numberReturned: features.length, crs: { type: 'name', properties: { name: 'EPSG:4326' } } });

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: OGC XML exact IDs repeat with unchanged geometry and no personal fields`, async () => {
        const calls = [];
        const adapter = factory(descriptor, { fetchImpl: async (url, options) => {
            calls.push(url);
            assert.equal(options.headers['X-No-Cache'], 'true');
            assert.equal(options.cache, 'no-store');
            assert.equal(options.redirect, 'error');
            assert.equal(isPraiaGrandeReaderRequest(new URL(url), descriptor), true);
            const query = new URL(url.slice('https://r.jina.ai/'.length));
            assert.equal(query.searchParams.get('propertyName'), 'the_geom,top_id');
            assert.equal(query.searchParams.has('cql_filter'), false);
            assert.equal(query.searchParams.get('filter'), '<Filter xmlns="http://www.opengis.net/ogc"><Or>'
                + ['101','102'].map(id => `<PropertyIsEqualTo><PropertyName>top_id</PropertyName><Literal>${id}</Literal></PropertyIsEqualTo>`).join('')
                + '</Or></Filter>');
            return wrapper(query.href, payload([feature('102'), feature('101')]));
        } });
        const ids = ['BR-PRAIA-GRANDE-101','BR-PRAIA-GRANDE-102'];
        const first = await adapter.queryIds(ids);
        assert.deepEqual(await adapter.queryIds(ids), first);
        assert.equal(calls.length, 2);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(first.features[0].geometry, geometry);
        assert.deepEqual(first.features[0].properties.sourceProperties, { top_id: '102' });
    });
}

test('bounds paginate honestly and the relay admits only the pinned safe reader query', async () => {
    let calls = 0;
    const adapter = createParcelSource({ ...descriptor, pageSize: 1 }, { fetchImpl: async url => {
        const target = new URL(url);
        const validated = validateParcelProviderRelayRequest(descriptor.id, { url,
            headers: { accept: 'text/plain', 'X-No-Cache': 'true' } }, { sources: [descriptor] });
        assert.equal(validated.target.href, url);
        const source = new URL(url.slice('https://r.jina.ai/'.length));
        assert.equal(source.searchParams.get('bbox'), '-46.471,-24.013,-46.469,-24.011,CRS:84');
        const index = Number(source.searchParams.get('startIndex'));
        assert.equal(index, calls++);
        const page = payload([feature(String(101 + index))]);
        page.numberMatched = 2; page.totalFeatures = 2;
        for (const mutated of [url.replace('top_id', 'owner'), url.replace('geoserver.praiagrande.sp.gov.br', 'other.example'),
            url + '&cql_filter=1%3D1', url.replace('maxFeatures=1', 'maxFeatures=100000')]) {
            assert.equal(isPraiaGrandeReaderRequest(new URL(mutated), descriptor), false);
            assert.throws(() => validateParcelProviderRelayRequest(descriptor.id, { url: mutated }, { sources: [descriptor] }));
        }
        assert.equal(isPraiaGrandeReaderRequest(target, { ...descriptor, id: 'another-source' }), false);
        return wrapper(source.href, page);
    } });
    const result = await adapter.queryBounds([-46.471,-24.013,-46.469,-24.011]);
    assert.deepEqual(result.features.map(f => f.id), ['BR-PRAIA-GRANDE-101','BR-PRAIA-GRANDE-102']);
    assert.equal(calls, 2);
});

test('reader errors, wrong-source envelopes, HTTP denials, truncation and byte excess fail closed', async () => {
    for (const reply of [
        () => new Response('upstream denied'),
        source => new Response(`URL Source: ${source}\nWarning: Target URL returned error 403\nMarkdown Content:\n{}`),
        () => wrapper('https://other.example/wfs', payload([feature('101')])),
        () => new Response('', { status: 403 }),
        source => wrapper(source, { ...payload([feature('101')]), numberMatched: 2, totalFeatures: 2 }),
        source => wrapper(source, { ...payload([feature('102')]) }),
        source => wrapper(source, { type: 'FeatureCollection', filler: 'x'.repeat(40000) })
    ]) {
        const adapter = createParcelSource(descriptor, { fetchImpl: async url => reply(url.slice('https://r.jina.ai/'.length)) });
        await assert.rejects(adapter.queryIds(['BR-PRAIA-GRANDE-101']));
    }
});

test('unsafe identifiers and incompatible reader/filter descriptors fail before transport', async () => {
    const adapter = createParcelSource(descriptor, { fetchImpl: () => assert.fail('must not fetch') });
    await assert.rejects(adapter.queryIds(['BR-PRAIA-GRANDE-101<owner>']));
    for (const changes of [{ idFilter: 'cql' }, { idField: 'account' }, { outFields: ['top_id','owner'] },
        { endpoint: 'https://other.example/wfs' }, { maxResponseBytes: 17 * 1024 * 1024 }]) {
        assert.throws(() => createParcelSource({ ...descriptor, ...changes }));
    }
});
