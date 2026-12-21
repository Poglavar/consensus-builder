import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createBrowserProviderFetch } from '../parcels/browser-source-runtime.js';

const descriptor = { id: 'in-tn-tngis-tiles', adapter: 'vector-tiles',
    endpoint: 'https://indianopenmaps.com/not-so-open/cadastrals/tamil-nadu/tngis/{z}/{x}/{y}.pbf' };
const tile = descriptor.endpoint.replace('{z}', '14').replace('{x}', '11715').replace('{y}', '7794');
const relayBase = 'https://backend.example/api';

for (const status of [502, 503, 504]) it(`relays the identical TNGIS tile after HTTP ${status} and reuses the working transport briefly`, async () => {
    const calls = [], bytes = Uint8Array.of(1, 2, 3);
    let cancelled = 0, time = 0;
    const signal = new AbortController().signal;
    const fetchImpl = async (url, options) => {
        calls.push({ url, options });
        if (url === tile) return new Response(new ReadableStream({ cancel() { cancelled++; } }), { status });
        return new Response(bytes);
    };
    const read = createBrowserProviderFetch(descriptor, { fetchImpl, relayBase, now: () => time });
    const result = await read(tile, { signal, headers: { Accept: 'application/vnd.mapbox-vector-tile' } });
    assert.deepEqual(new Uint8Array(await result.arrayBuffer()), bytes);
    assert.equal(result.url, tile);
    assert.equal(cancelled, 1);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].url, relayBase + '/parcel-provider-relay/' + descriptor.id);
    assert.equal(calls[1].options.signal, signal);
    assert.equal(calls[1].options.credentials, 'omit');
    assert.deepEqual(JSON.parse(calls[1].options.body), { url: tile, method: 'GET', headers: { accept: 'application/vnd.mapbox-vector-tile' } });
    await read(tile);
    assert.equal(calls.length, 3);
    assert.equal(calls[2].url, calls[1].url);
    time = 5 * 60 * 1000 + 1;
    await read(tile);
    assert.equal(calls[3].url, tile);
});

for (const status of [401, 403, 404, 429]) it(`leaves TNGIS HTTP ${status} terminal without relaying`, async () => {
    let calls = 0;
    const read = createBrowserProviderFetch(descriptor, { relayBase,
        fetchImpl: async () => { calls++; return new Response(null, { status }); } });
    assert.equal((await read(tile)).status, status);
    assert.equal(calls, 1);
});

it('preserves the gateway failure when no relay is configured', async () => {
    let calls = 0;
    const read = createBrowserProviderFetch(descriptor, {
        fetchImpl: async () => { calls++; return new Response(null, { status: 504 }); } });
    assert.equal((await read(tile)).status, 504);
    assert.equal(calls, 1);
});

it('does not expand gateway relaying to another source or endpoint', async () => {
    for (const changed of [{ id: 'other' }, { endpoint: 'https://other.example/{z}/{x}/{y}.pbf' }]) {
        let calls = 0;
        const read = createBrowserProviderFetch({ ...descriptor, ...changed }, { relayBase,
            fetchImpl: async () => { calls++; return new Response(null, { status: 504 }); } });
        assert.equal((await read(tile)).status, 504);
        assert.equal(calls, 1);
    }
});

it('preserves a relay failure without retrying a relay denial through the direct route', async () => {
    const calls = [];
    const read = createBrowserProviderFetch(descriptor, { relayBase, fetchImpl: async url => {
        calls.push(url);
        return new Response(null, { status: url === tile ? 504 : 403 });
    } });
    assert.equal((await read(tile)).status, 403);
    assert.equal(calls.length, 2);
});
