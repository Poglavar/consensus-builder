import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchGuangxiParcel, GUANGXI_ENDPOINT, GUANGXI_SOURCE_ID, isGuangxiParcelSource } from '../parcels/cn-gx-tianditu-fetch.js';

const ipv4 = { address: '113.12.120.5', family: 4 };
const ipv6 = { address: '2408:865c:281::a01:8bf', family: 6 };
const url = `${GUANGXI_ENDPOINT}/query?where=1%3D1&outFields=OBJECTID&returnCountOnly=true&f=json`;
test('Guangxi transport pins the public IPv6 answer and preserves observed fetch and caller cancellation', async () => {
    let chosen, destroyed = 0, observed = 0;
    const signal = new AbortController().signal;
    const dispatcher = { destroy: async () => { destroyed++; } };
    const response = await fetchGuangxiParcel(url, { signal }, {
        lookupImpl: async (host, options) => {
            assert.equal(host, 'guangxi.tianditu.gov.cn');
            assert.deepEqual(options, { all: true, verbatim: true });
            return [ipv4, ipv6];
        },
        dispatcherFactory: address => { chosen = address; return dispatcher; },
        fetchImpl: async (target, options) => {
            observed++;
            assert.equal(target, url);
            assert.equal(options.dispatcher, dispatcher);
            assert.equal(options.signal, signal);
            assert.equal(options.credentials, 'omit');
            assert.equal(options.redirect, 'error');
            return new Response('{"count":1}');
        }
    });
    assert.deepEqual(await response.json(), { count: 1 });
    assert.equal(observed, 1);
    assert.equal(chosen, ipv6);
    assert.equal(destroyed, 1);
});
test('only the frozen Guangxi source and endpoint opt in', () => {
    const descriptor = { id: GUANGXI_SOURCE_ID, adapter: 'arcgis', endpoint: GUANGXI_ENDPOINT };
    assert.equal(isGuangxiParcelSource(descriptor), true);
    assert.equal(isGuangxiParcelSource({ ...descriptor, id: 'other-source' }), false);
    assert.equal(isGuangxiParcelSource({ ...descriptor, endpoint: GUANGXI_ENDPOINT + '0' }), false);
});
test('private DNS, foreign URLs and network failures cannot produce source data or absence', async () => {
    const dependencies = { lookupImpl: async () => [{ address: '127.0.0.1', family: 4 }],
        fetchImpl: async () => { throw new Error('must not fetch'); } };
    await assert.rejects(fetchGuangxiParcel(url, {}, dependencies), /not public/);
    await assert.rejects(fetchGuangxiParcel('https://example.org/query', {}, dependencies), /Invalid Guangxi/);
    await assert.rejects(fetchGuangxiParcel(url, { method: 'POST', body: 'x'.repeat(16385) }, dependencies), /Invalid Guangxi/);
    let destroyed = false;
    await assert.rejects(fetchGuangxiParcel(url, {}, { lookupImpl: async () => [ipv6],
        dispatcherFactory: () => ({ destroy: async () => { destroyed = true; } }),
        fetchImpl: async () => { throw new Error('network failed'); } }), /network failed/);
    assert.equal(destroyed, true);
});
test('actual streamed response bytes are capped and the dispatcher is released on failure', async () => {
    let destroyed = false;
    const response = await fetchGuangxiParcel(url, {}, { lookupImpl: async () => [ipv6],
        dispatcherFactory: () => ({ destroy: async () => { destroyed = true; } }),
        fetchImpl: async () => new Response(new Uint8Array(16 * 1024 * 1024 + 1)) });
    await assert.rejects(response.arrayBuffer(), /byte limit/);
    assert.equal(destroyed, true);
});
