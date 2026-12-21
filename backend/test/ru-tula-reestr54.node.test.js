// Tula uses the same anonymous reader in backend and browser, within an explicit native-ID scope.
import test from 'node:test';
import assert from 'node:assert/strict';
import proj4 from 'proj4';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
import { validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';

const nativeId = '71:30:050102:664';
const descriptor = { id: 'ru-tula-reestr54-cadastral', endpoint: 'https://kk.reestr54.ru/tula/',
    adapter: 'reestr54-bounded', idPrefix: 'RU-REESTR54-TULA-', idField: 'cad_num', outFields: ['cad_num'],
    nativeCrs: 'EPSG:3857', browserTransport: 'relay', capabilities: { areaEnumeration: false },
    coverage: { scope: 'explicit-native-id-subset', citywide: false, nativeIds: [nativeId] } };
const token = 'a'.repeat(32);
const square = (x, y, s) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]];
const geometry = { type: 'Polygon', coordinates: [square(4187600, 7207000, 100),
    square(4187610, 7207010, 10), square(4187630, 7207030, 10), square(4187650, 7207050, 10)] };
const row = { type: 'Feature', properties: { category: 36368,
    options: { cad_num: nativeId, discarded: 'synthetic unselected attribute' } }, geometry };
const canonicalId = descriptor.idPrefix + nativeId;

test('Tula backend/browser repeat live reads and preserve all four rings through projection', async () => {
    for (const factory of [createParcelSource, browserParcelFactories['reestr54-bounded']]) {
        let reads = 0;
        const fetchImpl = async (url, init) => {
            validateParcelProviderRelayRequest(descriptor.id, { url, method: init.method, headers: init.headers,
                redirect: init.redirect, ...(init.body ? { body: init.body } : {}) }, { sources: [descriptor] });
            if (init.method === 'GET') return new Response('Публичная кадастровая карта', {
                headers: { 'Set-Cookie': `csrftoken=${token}; Path=/` } });
            reads++;
            assert.deepEqual(JSON.parse(init.body), { new_kadnum: nativeId, zoom: 19 });
            return new Response(JSON.stringify(row), { headers: { 'Content-Type': 'application/json' } });
        };
        const source = factory(descriptor, { fetchImpl });
        const first = await source.queryIds([canonicalId]);
        assert.deepEqual(await source.queryIds([canonicalId]), first);
        assert.equal(reads, 2);
        assert.deepEqual(first.features[0].geometry.coordinates,
            geometry.coordinates.map(ring => ring.map(p => proj4('EPSG:3857', 'EPSG:4326', p))));
        assert.deepEqual(first.features[0].properties.sourceProperties, { cad_num: nativeId });
        assert.equal(first.features[0].properties.sourceParcelId, nativeId);
        assert.equal(first.areaComplete, false);
        assert.equal(first.authoritativeAbsence, false);
        const hole = proj4('EPSG:3857', 'EPSG:4326', [4187615, 7207015]);
        assert.equal((await source.queryPoint(hole)).features.length, 0);
        const interior = proj4('EPSG:3857', 'EPSG:4326', [4187680, 7207080]);
        assert.equal((await source.queryPoint(interior)).features[0].id, canonicalId);
        assert.equal((await source.queryBounds([37.60, 54.18, 37.64, 54.21])).features[0].id, canonicalId);
        const before = reads;
        await assert.rejects(source.queryIds([descriptor.idPrefix + '71:30:050102:999999']), { code: 'parcel-source-out-of-scope' });
        assert.equal(reads, before);
    }
});

test('Tula relay and descriptor reject another city, district, arbitrary point or undeclared native ID', () => {
    const request = { url: descriptor.endpoint, method: 'POST', redirect: 'error',
        headers: { 'Content-Type': 'application/json', Referer: descriptor.endpoint,
            Cookie: `csrftoken=${token}`, 'X-CSRFToken': token }, body: JSON.stringify({ new_kadnum: nativeId, zoom: 19 }) };
    const validate = input => validateParcelProviderRelayRequest(descriptor.id, input, { sources: [descriptor] });
    assert.equal(validate(request).target.href, descriptor.endpoint);
    for (const input of [{ ...request, url: 'https://kk.reestr54.ru/tomsk/' },
        ...['70:21:0100054:3307', '71:30:050102:999999', '4187708,7207255'].map(new_kadnum =>
            ({ ...request, body: JSON.stringify({ new_kadnum, zoom: 19 }) }))]) assert.throws(() => validate(input));
    assert.throws(() => createParcelSource({ ...descriptor, endpoint: 'https://kk.reestr54.ru/tomsk/' }));
    assert.throws(() => createParcelSource({ ...descriptor, coverage: { ...descriptor.coverage,
        nativeIds: ['70:21:0100054:3307'] } }));
});
