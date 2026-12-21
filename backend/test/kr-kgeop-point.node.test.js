import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { createKgeopPointSource } from '../parcels/kgeop-point-source.js';
import { parseUldkPolygonWkt } from '../parcels/pl-uldk-point-source.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/kr-kgeop-safe.json', import.meta.url)));
const descriptor = { id: 'kr-kgeop-geopass-parcel-geometry', adapter: 'kgeop-point',
    endpoint: 'https://www.kgeop.go.kr/geopass/api/getJusoList.do', idPrefix: 'KR-KGEOP-',
    idField: 'addrPnu', outFields: ['addrPnu'], capabilities: { areaEnumeration: false } };
const nativeId = fixture.response.jusoResult.jusoList[0].addrPnu;
const id = `KR-KGEOP-${nativeId}`;
const response = payload => new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' } });

test('production factory performs fresh exact-PNU reads and preserves every coordinate', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => { calls.push({ url: new URL(url), init }); return response(fixture.response); };
    const first = await createParcelSource(descriptor, { fetchImpl }).queryIds([id]);
    const second = await createParcelSource(descriptor, { fetchImpl }).queryIds([id]);
    assert.equal(calls.length, 2);
    for (const { url, init } of calls) {
        assert.equal(url.origin + url.pathname, descriptor.endpoint);
        assert.deepEqual(Object.fromEntries(url.searchParams), { type: '4', keyword: nativeId });
        assert.equal(init.redirect, 'error');
        assert.equal(init.credentials, 'omit');
    }
    assert.deepEqual(first, second);
    assert.equal(first.complete, true);
    assert.deepEqual(first.absentIds, []);
    assert.equal(first.features[0].id, id);
    assert.equal(first.features[0].properties.sourceParcelId, nativeId);
    assert.deepEqual(first.features[0].geometry, parseUldkPolygonWkt(fixture.response.jusoResult.jusoList[0].geom));
    assert.deepEqual(first.features[0].properties.sourceProperties, { addrPnu: nativeId });
});

test('point lookup uses longitude,latitude and rejects a displaced polygon', async () => {
    const calls = [];
    const source = createKgeopPointSource(descriptor, { fetchImpl: async url => {
        calls.push(new URL(url)); return response(fixture.response);
    } });
    assert.equal((await source.queryPoint(fixture.point)).features[0].id, id);
    assert.equal(calls[0].searchParams.get('type'), '5');
    assert.equal(calls[0].searchParams.get('keyword'), fixture.point.join(','));
    await assert.rejects(source.queryPoint([129.4, 35.6]), { status: 502 });
});

test('exact reads reject a different PNU and never turn service errors into absence', async () => {
    const source = payload => createKgeopPointSource(descriptor, { fetchImpl: async () => response(payload) });
    const mismatch = structuredClone(fixture.response);
    mismatch.jusoResult.jusoList[0].addrPnu = '3114010400101450004';
    await assert.rejects(source(mismatch).queryIds([id]), { status: 502 });
    for (const payload of [{}, { code: 500, jusoResult: { jusoList: [] } }, { code: 200, jusoResult: {} }]) {
        await assert.rejects(source(payload).queryIds([id]), { status: 502 });
    }
    const empty = await source({ code: 200, jusoResult: { jusoList: [] } }).queryIds([id]);
    assert.deepEqual(empty.absentIds, [id]);
    assert.deepEqual(empty.features, []);
});

test('rejects malformed geometry and retains only PNU from fixed response fields', async () => {
    for (const geom of ['LINESTRING(129 35,130 36)', 'POLYGON Z ((129 35 1,130 35 1,130 36 1,129 35 1))',
        'POLYGON((129 35,130 35,130 36,129 36))', 'MULTIPOLYGON EMPTY']) {
        const payload = structuredClone(fixture.response);
        payload.jusoResult.jusoList[0].geom = geom;
        await assert.rejects(createKgeopPointSource(descriptor, { fetchImpl: async () => response(payload) }).queryIds([id]), { status: 502 });
    }
    const payload = structuredClone(fixture.response);
    payload.jusoResult.jusoList[0].unusedProviderAttribute = 'discarded';
    const result = await createKgeopPointSource(descriptor, { fetchImpl: async () => response(payload) }).queryIds([id]);
    assert.ok(!JSON.stringify(result).includes('discarded'));
});

test('validates IDs, points and scope before I/O and bounds response bytes', async () => {
    let calls = 0;
    const source = createKgeopPointSource(descriptor, { fetchImpl: async () => {
        calls++; return response(fixture.response);
    } });
    for (const ids of [['3114010400101450003'], ['KR-KGEOP-1'], [123], Array(81).fill(id)]) {
        await assert.rejects(source.queryIds(ids), { status: 400 });
    }
    for (const point of [[35, 129], [null, 35], [129, NaN], [129,35,1]]) {
        await assert.rejects(source.queryPoint(point), { status: 400 });
    }
    await assert.rejects(source.queryBounds([129,35,130,36]), { code: 'parcel-source-area-unsupported' });
    await assert.rejects(source.queryGeometry({}), { code: 'parcel-source-area-unsupported' });
    assert.equal(calls, 0);
    const tooBig = createKgeopPointSource(descriptor, { maxResponseBytes: 1024,
        fetchImpl: async () => new Response(' '.repeat(1025)) });
    await assert.rejects(tooBig.queryIds([id]), { status: 502 });
    const limited = createKgeopPointSource(descriptor, { fetchImpl: async () => new Response('', { status: 429,
        headers: { 'Retry-After': '10' } }) });
    await assert.rejects(limited.queryIds([id]), { code: 'parcel-source-rate-limited', upstreamStatus: 429, retryAfterSeconds: 10 });
});
