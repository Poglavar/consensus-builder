import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PbfWriter, PbfReader } from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
import { validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';

const d = { id: 'by-nca-test', adapter: 'vector-tiles', identityKind: 'native', geometryMode: 'interior-only',
    endpoint: 'https://tiles.example.test/tiles/parcels/{z}/{x}/{y}.pbf', layer: 'parcels', zoom: 14, extent: 4096,
    idField: 'cad_num', idType: 'string', idPrefix: 'BY-TEST-', parcelNumberField: 'cad_num', outFields: ['cad_num'],
    idLookupBounds: [27.57568359375, 53.891391285752874, 27.59765625, 53.90433815627469] };
function encode(rows = [{ id: '500000000009000082', x: 1000 }, { id: '500000000003000085', x: 0 }]) {
    const p = new PbfWriter();
    p.writeMessage(3, (_, l) => {
        l.writeStringField(1, 'parcels'); l.writeVarintField(15, 2); l.writeVarintField(5, 4096);
        l.writeStringField(3, 'cad_num'); l.writeStringField(3, 'ignored');
        for (const r of rows) l.writeMessage(4, (v, w) => w.writeStringField(1, v), r.id);
        l.writeMessage(4, (v, w) => w.writeStringField(1, v), 'discard-me');
        rows.forEach((r, i) => l.writeMessage(2, (_, w) => {
            w.writePackedVarint(2, [0, i, 1, rows.length]); w.writeVarintField(3, 3);
            // Clockwise square, closing with MVT ClosePath.
            w.writePackedVarint(4, [9, r.x * 2, 2000, 26, 200, 0, 0, 200, 199, 0, 15]);
        }));
    });
    return p.finish();
}
function provider(bytes = encode()) { return mock.fn(async () => new Response(bytes)); }
const view = [27.58, 53.895, 27.59, 53.902];
describe('native interior vector tiles', () => {
    it('backend and browser retain exact native IDs and unmodified decoded source coordinates', async () => {
        const bytes = encode(), fetchImpl = provider(bytes);
        const a = createParcelSource(d, { fetchImpl });
        const b = browserParcelFactories['vector-tiles'](d, { fetchImpl });
        const first = await a.queryIds(['BY-TEST-500000000009000082']);
        assert.deepEqual(await b.queryIds(['BY-TEST-500000000009000082']), first);
        assert.equal(fetchImpl.mock.callCount(), 2);
        assert.ok(fetchImpl.mock.calls.every(({ arguments: [url] }) => url.endsWith('/14/9447/5268.pbf')));
        const native = new VectorTile(new PbfReader(bytes)).layers.parcels.feature(0).toGeoJSON(9447, 5268, 14);
        assert.deepEqual(first.features[0].geometry, native.geometry);
        assert.equal(first.features[0].properties.sourceParcelId, '500000000009000082');
        assert.deepEqual(first.features[0].properties.sourceProperties, { cad_num: '500000000009000082' });
        assert.equal(first.complete, true);
    });
    it('reports bounded subset coverage and never asserts absence for tile-edge or unknown IDs', async () => {
        const a = createParcelSource(d, { fetchImpl: provider() });
        const result = await a.queryBounds(view);
        assert.equal(result.features.length, 1);
        assert.equal(result.complete, true);
        assert.equal(result.citywideComplete, false);
        assert.equal(result.excludedTileFragments, 1);
        assert.equal((await a.queryBounds([27.575, 53.895, 27.58, 53.902])).complete, false);
        for (const id of ['500000000003000085', '999']) await assert.rejects(a.queryIds(['BY-TEST-' + id]), /unresolved/);
        await assert.rejects(a.queryIds(['foreign-1']));
    });
    it('fails conflicting native geometry and retries failed downloads', async () => {
        const a = createParcelSource(d, { fetchImpl: provider(encode([{ id: '1', x: 100 }, { id: '1', x: 500 }])) });
        await assert.rejects(a.queryIds(['BY-TEST-1']), /conflicting/);
        const fetchImpl = provider(); fetchImpl.mock.mockImplementationOnce(async () => { throw new Error('offline'); });
        const b = createParcelSource(d, { fetchImpl });
        await assert.rejects(b.queryIds(['BY-TEST-500000000009000082']));
        assert.equal((await b.queryIds(['BY-TEST-500000000009000082'])).features.length, 1);
        assert.equal(fetchImpl.mock.callCount(), 2);
    });
    it('allows only the catalogued template, fixed zoom and valid XYZ coordinates through the relay', () => {
        const check = url => validateParcelProviderRelayRequest(d.id, { url }, { sources: [d] });
        const url = 'https://tiles.example.test/tiles/parcels/14/9447/5268.pbf';
        assert.equal(check(url).target.href, url);
        for (const bad of [url.replace('/14/', '/15/'), url.replace('9447', '16384'), url.replace('9447', '09447'),
            url.replace('/parcels/', '/other/'), url.replace('example.test', 'elsewhere.test'), url + '?x=1', url + '#x']) {
            assert.throws(() => check(bad));
        }
    });
});
