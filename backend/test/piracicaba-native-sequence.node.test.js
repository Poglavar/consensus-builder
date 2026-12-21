import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync } from 'fflate';
import { sha256Hex } from '../parcels/portable-hash.js';
import { createShapefileRangeParcelSource, createShapefileRangeBrowserSource } from '../parcels/shapefile-range-source.js';
import { validateParcelProviderRelayRequest, fetchParcelProviderRelay } from '../parcels/provider-relay.js';

function fixture() {
    const count = 1000, bytes = new Uint8Array(100 + count * 136), v = new DataView(bytes.buffer);
    v.setUint32(0, 9994); v.setUint32(24, bytes.length / 2); v.setUint32(28, 1000, true); v.setUint32(32, 5, true);
    for (let i = 0; i < count; i++) {
        const at = 100 + i * 136, x = -47.65 + Math.max(0, i - 1) / 100000, y = -22.72, w = 0.000005;
        v.setUint32(at, i + 1); v.setUint32(at + 4, 64); v.setUint32(at + 8, 5, true);
        [x, y, x + w, y + w].forEach((n, j) => v.setFloat64(at + 12 + j * 8, n, true));
        v.setUint32(at + 44, 1, true); v.setUint32(at + 48, 5, true); v.setUint32(at + 52, 0, true);
        [[x, y], [x, y + w], [x + w, y + w], [x + w, y], [x, y]].flat().forEach((n, j) => v.setFloat64(at + 56 + j * 8, n, true));
    }
    const prj = new TextEncoder().encode('GEOGCS["WGS 84"]'), dbf = new Uint8Array(33 + count * 12);
    dbf[0] = 3; const dv = new DataView(dbf.buffer); dv.setUint32(4, count, true); dv.setUint16(8, 33, true); dv.setUint16(10, 12, true); dbf[32] = 13;
    for (let i = 0; i < count; i++) dbf.set(new TextEncoder().encode(' ' + String(i + 1).padStart(11)), 33 + i * 12);
    const archive = zipSync({ 'lots.shp': bytes, 'lots.dbf': dbf, 'lots.prj': prj }), av = new DataView(archive.buffer), members = {};
    let offset = 0;
    while (av.getUint32(offset, true) === 0x04034b50) {
        const nl = av.getUint16(offset + 26, true), el = av.getUint16(offset + 28, true), name = new TextDecoder().decode(archive.subarray(offset + 30, offset + 30 + nl));
        const m = { name, localOffset: offset, dataStart: offset + 30 + nl + el, method: av.getUint16(offset + 8, true), crc32: av.getUint32(offset + 14, true), compressedBytes: av.getUint32(offset + 18, true), uncompressedBytes: av.getUint32(offset + 22, true) };
        members[name.split('.').at(-1)] = m; offset = m.dataStart + m.compressedBytes;
    }
    const d = { id: 'native-test', idPrefix: 'native-test/gid/', adapter: 'shapefile-range', archiveAccess: 'verified-native-sequence-v1',
        archiveRedirectOrigins: ['https://cdn.example.org'], endpoint: 'https://example.org/lots.zip', geometryEndpoint: 'https://example.org/lots.zip', geometryMemberProfile: 'wgs84-zip-member-v1',
        sourceCrs: 'EPSG:4326', sourceLayer: 'lots', idField: 'gid', outFields: ['gid'], nativeIdMapping: { field: 'gid', operation: 'one-based-shp-record', count, dbfSha256: sha256Hex(dbf) },
        zipMembers: members, projectionSha256: sha256Hex(prj), geometryEtag: '"pin"', geometryArchiveBytes: archive.length,
        geometryMember: { ...members.shp, records: count }, rangeBytes: 1024, maxFeatures: 10000, maxBboxKm2: 25, browserTransport: 'relay' };
    const calls = [], fetchImpl = async (url, init) => {
        assert.equal(String(url), d.endpoint); const h = new Headers(init.headers); assert.equal(h.get('if-match'), d.geometryEtag);
        const [start, end] = h.get('range').match(/bytes=(\d+)-(\d+)/).slice(1).map(Number); calls.push([start, end]);
        return new Response(archive.slice(start, end + 1), { status: 206, headers: { etag: d.geometryEtag, 'content-range': `bytes ${start}-${end}/${archive.length}` } });
    };
    return { d, fetchImpl, calls, archive };
}
const bounds = [-47.650001, -22.720001, -47.649994, -22.719994];
test('certified native gid reads preserve duplicate outlines under distinct IDs and source precision', async () => {
    const f = fixture(), s = createShapefileRangeParcelSource(f.d, { fetchImpl: f.fetchImpl });
    const exact = await s.queryIds(['native-test/gid/1', 'native-test/gid/2']);
    assert.deepEqual(exact.features.map(f => f.id), ['native-test/gid/1', 'native-test/gid/2']);
    assert.deepEqual(exact.features[0].geometry, exact.features[1].geometry);
    assert.equal(exact.statistics.recordsRead, 2);
    assert.ok(exact.statistics.extractedBytes < f.d.geometryMember.uncompressedBytes);
    assert.deepEqual(exact.features[0].geometry.coordinates[0][0], [-47.65, -22.72]);
    assert.deepEqual(exact.features[1].properties.sourceProperties, { gid: 2 });
    const fresh = await createShapefileRangeParcelSource(f.d, { fetchImpl: f.fetchImpl }).queryIds(['native-test/gid/1', 'native-test/gid/2']);
    assert.deepEqual(fresh.features, exact.features);
    const area = await s.queryBounds(bounds); assert.deepEqual(area.features, exact.features);
    assert.equal(area.statistics.recordsRead, 1000);
    assert.ok(area.statistics.downloadedBytes + area.statistics.extractedBytes < 64 * 1024 ** 2);
    const before = f.calls.length; assert.deepEqual((await s.queryIds(['native-test/gid/2'])).features, [exact.features[1]]); assert.equal(f.calls.length, before);
    assert.deepEqual((await s.queryIds(['native-test/gid/1001'])).absentIds, ['native-test/gid/1001']);
});
test('native mapping fails closed for changed DBF member metadata, PRJ and invalid identities', async () => {
    const f = fixture();
    for (const d of [ { ...f.d, projectionSha256: '0'.repeat(64) },
        { ...f.d, zipMembers: { ...f.d.zipMembers, dbf: { ...f.d.zipMembers.dbf, crc32: 0 } } } ]) {
        await assert.rejects(createShapefileRangeParcelSource(d, { fetchImpl: f.fetchImpl }).queryIds(['native-test/gid/1']));
    }
    for (const id of ['foreign', 'native-test/gid/01', 'native-test/gid/-1']) await assert.rejects(createShapefileRangeParcelSource(f.d, { fetchImpl: f.fetchImpl }).queryIds([id]));
    assert.throws(() => createShapefileRangeParcelSource({ ...f.d, nativeIdMapping: { ...f.d.nativeIdMapping, count: 1 } }));
});
test('registered browser relay executes native sequence bounds and exact operations', async () => {
    const f = fixture(), browser = createShapefileRangeBrowserSource(f.d, { fetchImpl: async (url, init) => fetchParcelProviderRelay(
        validateParcelProviderRelayRequest(f.d.id, { url, method: init.method, headers: init.headers, body: init.body }, { sources: [f.d] }), { providerFetch: f.fetchImpl }) });
    assert.deepEqual((await browser.queryBounds(bounds)).features.map(f => f.id), ['native-test/gid/1', 'native-test/gid/2']);
    assert.equal((await browser.queryIds(['native-test/gid/2'])).features[0].properties.sourceProperties.gid, 2);
});

test('archive range relay follows observed origins and rejects other destinations without fetching them', async () => {
    const f = fixture();
    for (const allowed of [true, false]) {
        const calls = [];
        const browser = createShapefileRangeBrowserSource(f.d, { fetchImpl: async (url, init) => fetchParcelProviderRelay(
            validateParcelProviderRelayRequest(f.d.id, { url, method: init.method, headers: init.headers, body: init.body }, { sources: [f.d] }),
            { providerFetch: async (target, init) => {
                calls.push(target.origin);
                if (target.origin === 'https://example.org') return new Response(null, { status: 302, headers: { location: allowed ? 'https://cdn.example.org/public-download' : 'https://private.example.org/other' } });
                return f.fetchImpl(f.d.endpoint, init);
            } }) });
        if (allowed) assert.equal((await browser.queryIds(['native-test/gid/1'])).features[0].id, 'native-test/gid/1');
        else { await assert.rejects(browser.queryIds(['native-test/gid/1']), /observed public origins/); assert.deepEqual(calls, ['https://example.org']); }
    }
});
