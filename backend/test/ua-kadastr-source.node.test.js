// Exercise tile-key discovery, unchanged exact geometry, safe fields and bounded transport.
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PbfWriter } from 'pbf';
import { createKadastrParcelSource, KADASTR_TILE_ENDPOINT } from '../parcels/ua-kadastr-source.js';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
import { validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';

const nativeId = '1210100000:01:002:0009', id = `UA-KADASTR-${nativeId}`;
const d = { id: 'ua-kadastr-com-ua-landuse', adapter: 'ua-kadastr-landuse',
    endpoint: `https://back.geoserver.click/api/landuse/${encodeURIComponent(nativeId)}`,
    tileEndpoint: KADASTR_TILE_ENDPOINT, idPrefix: 'UA-KADASTR-', idField: 'cadnum',
    parcelNumberField: 'cadnum', outFields: ['cadnum'], maxFeatures: 80 };
const geometry = { type: 'MultiPolygon', coordinates: [[[[35.0862, 48.4733], [35.0868, 48.4733],
    [35.0868, 48.4737], [35.0862, 48.4737], [35.0862, 48.4733]]]] };
const bounds = [35.0861, 48.4732, 35.0869, 48.4738];
function tileBytes() {
    const p = new PbfWriter();
    p.writeMessage(3, (_, layer) => {
        layer.writeStringField(1, 'land_polygons'); layer.writeVarintField(15, 2); layer.writeVarintField(5, 4096);
        layer.writeStringField(3, 'cadnum');
        layer.writeMessage(4, (v, w) => w.writeStringField(1, v), nativeId);
        layer.writeMessage(2, (_, w) => {
            w.writePackedVarint(2, [0, 0]); w.writeVarintField(3, 3);
            w.writePackedVarint(4, [9, 0, 0, 26, 8192, 0, 0, 8192, 8191, 0, 15]);
        });
    });
    return p.finish();
}
function json(row = { cadnum: nativeId, geometry, unrelated: 'discard-me' }) {
    return new Response(JSON.stringify(row), { headers: { 'Content-Type': 'application/json' } });
}
function provider() { return mock.fn(async url => String(url).includes('kadastrova-karta-proxy') ? new Response(tileBytes()) : json()); }

describe('Kadastr.com.ua full cadastral polygons', () => {
    it('backend and browser discover keys but display only unchanged full API geometry', async () => {
        for (const factory of [createParcelSource, browserParcelFactories['ua-kadastr-landuse']]) {
            const fetchImpl = provider(), source = factory(d, { fetchImpl });
            const read = await source.queryBounds(bounds);
            assert.equal(read.complete, true);
            assert.equal(read.citywideComplete, false);
            assert.equal(read.coverage, 'tile-indexed-parcels');
            assert.equal(read.features.length, 1);
            assert.equal(read.features[0].id, id);
            assert.deepEqual(read.features[0].geometry, geometry);
            assert.deepEqual(read.features[0].properties.sourceProperties, { cadnum: nativeId });
            assert.ok(!JSON.stringify(read).includes('discard-me'));
            assert.equal(fetchImpl.mock.callCount(), 2);
            const exact = await source.queryIds([id]);
            const repeated = await source.queryIds([id]);
            assert.deepEqual(exact, repeated);
            assert.equal(fetchImpl.mock.callCount(), 4, 'exact reads bypass the viewport geometry cache');
            assert.deepEqual((await source.queryGeometry(geometry)).features[0].geometry, geometry);
        }
    });
    it('does not convert unknown IDs, invalid geometry, or access errors into absence', async () => {
        for (const row of [{ cadnum: '1210100000:01:002:0010', geometry }, { cadnum: nativeId, geometry: null }]) {
            await assert.rejects(createKadastrParcelSource(d, { fetchImpl: async () => json(row) }).queryIds([id]), /unresolved/);
        }
        const fetchImpl = mock.fn(async () => new Response(null, { status: 429, headers: { 'Retry-After': '12' } }));
        const source = createKadastrParcelSource(d, { fetchImpl });
        await assert.rejects(source.queryIds([id]), error => error.code === 'parcel-source-rate-limited' && error.retryAfterSeconds === 12);
        await assert.rejects(source.queryIds(['foreign-id']), error => error.status === 400);
        assert.equal(fetchImpl.mock.callCount(), 1);
    });
    it('accepts empty HTTP 204 / relayed 200 tiles without suppressing exact-ID reads', async () => {
        for (const status of [200, 204]) {
            const fetchImpl = mock.fn(async url => String(url).includes('kadastrova-karta-proxy')
                ? new Response(status === 204 ? null : new Uint8Array(), { status }) : json());
            const source = createKadastrParcelSource(d, { fetchImpl });
            const empty = await source.queryBounds(bounds);
            assert.deepEqual(empty.features, []);
            assert.equal(empty.complete, true);
            assert.equal(empty.citywideComplete, false);
            assert.equal((await source.queryIds([id])).features[0].id, id);
            assert.equal(fetchImpl.mock.callCount(), 2);
        }
    });
    it('enforces streamed byte limits even without Content-Length', async () => {
        let sent = 0, cancelled = false;
        const fetchImpl = async () => new Response(new ReadableStream({
            pull(controller) { sent++; controller.enqueue(new Uint8Array(1024 * 1024)); },
            cancel() { cancelled = true; }
        }, { highWaterMark: 0 }));
        await assert.rejects(createKadastrParcelSource(d, { fetchImpl }).queryIds([id]), /byte limit/);
        assert.equal(sent, 17);
        assert.equal(cancelled, true);
    });
    it('retries failed tile reads and rejects large windows before networking', async () => {
        const fetchImpl = provider();
        fetchImpl.mock.mockImplementationOnce(async () => { throw new Error('offline'); });
        const source = createKadastrParcelSource(d, { fetchImpl });
        await assert.rejects(source.queryBounds(bounds));
        assert.equal((await source.queryBounds(bounds)).features.length, 1);
        const before = fetchImpl.mock.callCount();
        await assert.rejects(source.queryBounds([35, 48, 36, 49]), error => error.status === 400);
        assert.equal(fetchImpl.mock.callCount(), before);
    });
    it('restricts relays to exact cadnums and the fixed public tile route', () => {
        const check = url => validateParcelProviderRelayRequest(d.id, { url }, { sources: [d] });
        const tile = `${KADASTR_TILE_ENDPOINT}?z=16&x=39155&y=22651`;
        assert.equal(check(tile).target.href, tile);
        assert.equal(check(d.endpoint).target.href, d.endpoint);
        for (const url of [d.endpoint + '?fields=*', d.endpoint + '/other', d.endpoint.replace('back.geoserver.click', 'other.example'),
            tile.replace('z=16', 'z=17'), tile + '&x=1', tile.replace('x=39155', 'x=65536'), tile.replace('kadastrova-karta-proxy', 'other')]) {
            assert.throws(() => check(url));
        }
    });
});
