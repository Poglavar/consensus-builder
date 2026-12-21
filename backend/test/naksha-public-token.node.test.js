// Verify NAKSHA's anonymous token, exact geometry and browser relay boundaries.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createArcgisParcelSource } from '../parcels/arcgis-source.js';
import { createNakshaPublicFetch, NAKSHA_PUBLIC_TOKEN_URL, NAKSHA_PARCEL_LAYER } from '../parcels/naksha-public-fetch.js';
import { validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';
const descriptor = { id: 'in-mz-naksha-aizawl-urban-parcels', adapter: 'arcgis', endpoint: NAKSHA_PARCEL_LAYER,
    publicTokenUrl: NAKSHA_PUBLIC_TOKEN_URL, idPrefix: 'IN-MZ-NAKSHA:', idField: 'globalid', objectIdField: 'objectid',
    idType: 'string', outFields: ['objectid', 'globalid'], pageSize: 1, maxFeatures: 10 };
const ids = ['{66CAC6E1-8465-4603-A57D-BDF8323283F7}', '{811C1819-300F-4409-B21D-779D0D502F7E}'];
const geometry = { type: 'Polygon', coordinates: [[[92.69,23.75],[92.691,23.75],[92.691,23.751],[92.69,23.75]]] };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const token = (value, expires = Date.now() + 120000) => json({ status: true, data: { token: value, expires, ssl: true } });

test('anonymous POST token is cached; exact and bounds pages preserve native IDs and geometry', async () => {
    let tokens = 0;
    const offsets = [];
    const source = createArcgisParcelSource(descriptor, { fetchImpl: async (input, init) => {
        if (input === NAKSHA_PUBLIC_TOKEN_URL) {
            tokens++;
            assert.equal(init.method, 'POST'); assert.equal(init.body, '{}'); assert.equal(init.credentials, 'omit');
            return token('public-test');
        }
        const url = new URL(input), p = url.searchParams;
        assert.equal(url.pathname.endsWith('/query/query'), false);
        assert.equal(p.get('outFields'), 'objectid,globalid');
        assert.equal(p.get('outSR'), '4326'); assert.equal(p.has('geometryPrecision'), false);
        assert.equal(p.get('token'), 'public-test');
        const offset = Number(p.get('resultOffset')); offsets.push(offset);
        return json({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry,
            properties: { globalid: ids[offset], objectid: offset + 1 } }], exceededTransferLimit: offset === 0 });
    } });
    const exact = await source.queryIds(ids.map(id => descriptor.idPrefix + id));
    const bounds = await source.queryBounds([92.689,23.749,92.692,23.752]);
    assert.equal(tokens, 1); assert.deepEqual(offsets, [0,1,0,1]);
    assert.equal(exact.complete, true); assert.deepEqual(exact.absentIds, []);
    assert.deepEqual(bounds.features, exact.features);
    assert.deepEqual(exact.features.map(f => f.properties.sourceParcelId), ids);
    assert.deepEqual(exact.features[0].geometry, geometry);
});

for (const status of [200,498,499,403]) test(`one token renewal for token rejection, none for denial (${status})`, async () => {
    let tokens = 0, reads = 0;
    const fetch = createNakshaPublicFetch(async input => {
        if (input === NAKSHA_PUBLIC_TOKEN_URL) return token(`public-${++tokens}`);
        reads++;
        return json({ error: { code: status === 200 ? 498 : status } }, status);
    }, descriptor);
    const response = await fetch(NAKSHA_PARCEL_LAYER);
    assert.equal(response.status, status);
    assert.equal(tokens, status === 403 ? 1 : 2); assert.equal(reads, tokens);
});

test('expiry refresh is shared by concurrent reads and form POST carries the token only in its body', async () => {
    let now = 1000000, tokens = 0;
    const fetch = createNakshaPublicFetch(async (input, init) => {
        if (input === NAKSHA_PUBLIC_TOKEN_URL) return token(`public-${++tokens}`, now + 120000);
        assert.equal(new URL(input).searchParams.has('token'), false);
        assert.equal(new URLSearchParams(init.body).get('token'), `public-${tokens}`);
        return json({ count: 0 });
    }, descriptor, { now: () => now });
    const read = () => fetch(NAKSHA_PARCEL_LAYER, { method: 'POST', body: 'f=json&where=1%3D1' });
    await Promise.all([read(), read()]); assert.equal(tokens, 1);
    now += 100000; await read(); assert.equal(tokens, 2);
});

test('rejects foreign targets, malformed token payloads and oversized streamed responses', async () => {
    let calls = 0;
    const fetch = createNakshaPublicFetch(async () => { calls++; return token('x'); }, descriptor);
    await assert.rejects(fetch('https://example.com/query'), /cannot be sent/); assert.equal(calls, 0);
    assert.throws(() => createNakshaPublicFetch(() => {}, { ...descriptor, endpoint: 'https://example.com' }));
    for (const payload of [{status:true,data:{token:'x',ssl:true,expires:0}}, {status:false}, {padding:'x'.repeat(17000)}]) {
        const bad = createNakshaPublicFetch(async () => json(payload), descriptor);
        await assert.rejects(bad(NAKSHA_PARCEL_LAYER));
    }
});

test('browser relay permits only empty anonymous token POST and the configured parcel URL', () => {
    const request = { url: NAKSHA_PUBLIC_TOKEN_URL, method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' };
    const validate = input => validateParcelProviderRelayRequest(descriptor.id, input, { sources: [descriptor] });
    assert.equal(validate(request).target.href, NAKSHA_PUBLIC_TOKEN_URL);
    for (const bad of [{...request,body:'{"user":"x"}'},{...request,method:'GET',body:undefined},
        {...request,url:NAKSHA_PUBLIC_TOKEN_URL+'/other'}]) assert.throws(() => validate(bad));
    assert.equal(validate({ url: `${NAKSHA_PARCEL_LAYER}?f=geojson` }).target.pathname.endsWith('/query'), true);
});

test('oversized parcel clone rejects promptly without waiting for its sibling stream', { timeout: 2000 }, async () => {
    const fetch = createNakshaPublicFetch(async input => input === NAKSHA_PUBLIC_TOKEN_URL
        ? token('x') : json({ padding: 'x'.repeat(2000) }), { ...descriptor, maxResponseBytes: 100 });
    await assert.rejects(fetch(NAKSHA_PARCEL_LAYER), /invalid parcel response/);
});

test('NAKSHA Fetch relay pins only public DNS, retains TLS checks and caps actual streamed bytes', async () => {
    const { fetchNakshaRelay } = await import('../parcels/naksha-relay-fetch.js');
    const address = { address: '103.195.218.32', family: 4 };
    let destroyed = 0;
    const dispatcher = { destroy: async () => { destroyed++; } };
    const deps = { lookupImpl: async () => [address], dispatcherFactory: pinned => {
        assert.deepEqual(pinned, address); return dispatcher;
    }, fetchImpl: async (input, init) => {
        assert.equal(input, NAKSHA_PUBLIC_TOKEN_URL); assert.equal(init.dispatcher, dispatcher);
        assert.equal(init.redirect, 'error'); assert.equal(init.credentials, 'omit');
        const response = json({ status: true });
        response.headers.set('content-encoding', 'gzip');
        response.headers.set('content-length', '123');
        return response;
    } };
    const init = { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } };
    const r = await fetchNakshaRelay(NAKSHA_PUBLIC_TOKEN_URL, init, deps);
    assert.equal(r.headers.has('content-encoding'), false);
    assert.equal(r.headers.has('content-length'), false);
    assert.deepEqual(await r.json(), { status: true }); assert.equal(destroyed, 1);
    await assert.rejects(fetchNakshaRelay(NAKSHA_PUBLIC_TOKEN_URL, init, {
        ...deps, lookupImpl: async () => [{ address: '127.0.0.1', family: 4 }]
    }), /not public/);
    await assert.rejects(fetchNakshaRelay('https://example.com', init, deps), /Invalid NAKSHA/);
    await assert.rejects(fetchNakshaRelay(NAKSHA_PUBLIC_TOKEN_URL, { ...init, body: '{"user":"x"}' }, deps), /Invalid NAKSHA/);
    const huge = await fetchNakshaRelay(NAKSHA_PUBLIC_TOKEN_URL, init, { ...deps,
        fetchImpl: async () => json({ padding: 'x'.repeat(17000) }) });
    await assert.rejects(huge.text(), /byte limit/);
});
