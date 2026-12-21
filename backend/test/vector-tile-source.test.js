// Parcels rebuilt from a vector-tile snapshot: tile-cut rows are followed into neighbouring tiles,
// joined, given outline references, and village-seam overlaps resolved like any other source.
import assert from 'node:assert/strict';
import { mock } from 'node:test';
// Qualification uses node --test; the backend suite uses Vitest. Keep the same assertions in both.
const { describe, it } = await import(process.env.VITEST ? 'vitest' : 'node:test');
import { PbfReader, PbfWriter } from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';
import { area, bbox as geometryBbox, intersect } from '@turf/turf';
import { createParcelSource } from '../parcels/sources.js';
import { OVERLAP_GROUND_POLICY } from '../parcels/overlap-ground.js';

const Z = 14, E = 4096, S = 2 ** Z * E, X = 11643, Y = 7135;
const wgs = ([x, y]) => [x / S * 360 - 180, 180 / Math.PI * Math.atan(Math.sinh(Math.PI * (1 - 2 * y / S)))];
const descriptor = { adapter: 'vector-tiles', id: 'in-mp-test-tiles', endpoint: 'https://tiles.example.test/mp/{z}/{x}/{y}.pbf',
    zoom: Z, layer: 'parcels', groupFields: ['ulpin'], parcelNumberField: 'parcel_no', outFields: ['ulpin', 'parcel_no', 'village'],
    idPrefix: 'IN-MP-TEST-', identityKind: 'geometry-sha256-v1', lookupCellSize: 0.002, maxBboxKm2: 4 };
// Rings in absolute grid units [west, north, east, south]; tiles carry them with a 64-unit buffer.
const rect = (w, n, e, s) => [[w, n], [e, n], [e, s], [w, s], [w, n]];
const at = (dx, dy) => [X * E + dx, Y * E + dy];
const rows = {
    // Crosses from tile X into tile X+1.
    A: { props: { ulpin: 'A', parcel_no: '10', village: 'East' }, ring: rect(...at(3800, 100), ...at(4400, 600)) },
    B: { props: { ulpin: 'B', parcel_no: '11', village: 'West' }, ring: rect(...at(1000, 1000), ...at(1300, 1300)) },
    // A larger plot from the neighbouring village map reaching over B's east edge.
    C: { props: { ulpin: 'C', parcel_no: '7', village: 'East' }, ring: rect(...at(1200, 900), ...at(1700, 1400)) },
    // Crosses into tile X+1 by a 10-unit-tall sliver that a tile builder may drop there.
    D: { props: { ulpin: 'D', parcel_no: '12', village: 'East' }, ring: rect(...at(3900, 2000), ...at(4100, 2010)) },
    // One key published for two separate plots of the same tile.
    E1: { props: { ulpin: 'E', parcel_no: '30', village: 'West' }, ring: rect(...at(200, 3000), ...at(300, 3100)) },
    E2: { props: { ulpin: 'E', parcel_no: '30', village: 'West' }, ring: rect(...at(2000, 3000), ...at(2100, 3100)) },
    // Tile X+1 simplified this row's edge 40 units shorter (F) or 200 units shorter (G) than tile X did.
    F: { props: { ulpin: 'F', parcel_no: '40', village: 'East' }, ring: rect(...at(3900, 3200), ...at(4300, 3500)),
        ringByTile: { [X + 1]: rect(...at(3900, 3200), ...at(4300, 3460)) } },
    G: { props: { ulpin: 'G', parcel_no: '41', village: 'East' }, ring: rect(...at(3900, 3600), ...at(4300, 3900)),
        ringByTile: { [X + 1]: rect(...at(3900, 3600), ...at(4300, 3700)) } },
    // A shared slanted tile-grid edge with a midpoint present only on I's side.
    H: { props: { ulpin: 'H', parcel_no: '50', village: 'West' },
        ring: [[500, 2200], [1000, 2200], [1300, 2800], [500, 2800], [500, 2200]].map(([x, y]) => at(x, y)) },
    I: { props: { ulpin: 'I', parcel_no: '51', village: 'West' },
        ring: [[1000, 2200], [1400, 2200], [1400, 2800], [1300, 2800], [1150, 2500], [1000, 2200]].map(([x, y]) => at(x, y)) }
};

function clipToTile(ring, x, y) {
    const [w, n, e, s] = [x * E - 64, y * E - 64, (x + 1) * E + 64, (y + 1) * E + 64];
    if (ring.every(([px, py]) => px > w && px < e && py > n && py < s)) {
        return ring.map(([px, py]) => [px - x * E, py - y * E]);
    }
    const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
    const box = [Math.max(Math.min(...xs), w), Math.max(Math.min(...ys), n), Math.min(Math.max(...xs), e), Math.min(Math.max(...ys), s)];
    if (box[0] >= box[2] || box[1] >= box[3]) return null;
    return rect(...box).map(([px, py]) => [px - x * E, py - y * E]);
}

function encodeTile(x, y, skip = new Set(), layerName = 'parcels', numberField = 'parcel_no', featureTypes = {}) {
    const features = Object.entries(rows).filter(([key]) => !skip.has(`${key}@${x}`))
        .map(([, row]) => ({ props: row.props, ring: clipToTile(row.ringByTile?.[x] ?? row.ring, x, y) })).filter(row => row.ring);
    const pbf = new PbfWriter();
    if (!features.length) return pbf.finish();
    const keys = ['ulpin', numberField, 'village'], values = [];
    if (layerName === 'NCOG_Rajasthan_Cadastrals') keys.push('feat_type');
    const valueIndex = value => { if (!values.includes(value)) values.push(value); return values.indexOf(value); };
    const encoded = features.map(feature => ({ tags: keys.flatMap((key, index) => [index, valueIndex(key === 'feat_type'
        ? featureTypes[feature.props.ulpin] ?? 'PA' : feature.props[index === 1 ? 'parcel_no' : key])]), ring: feature.ring }));
    pbf.writeMessage(3, (_, layer) => {
        layer.writeStringField(1, layerName);
        layer.writeVarintField(15, 2);
        layer.writeVarintField(5, E);
        for (const key of keys) layer.writeStringField(3, key);
        for (const value of values) layer.writeMessage(4, (text, writer) => writer.writeStringField(1, text), value);
        for (const feature of encoded) layer.writeMessage(2, (_, writer) => {
            writer.writePackedVarint(2, feature.tags);
            writer.writeVarintField(3, 3);
            const zigzag = number => number < 0 ? -number * 2 - 1 : number * 2;
            // Exterior rings wind clockwise in tile coordinates (y down).
            const points = feature.ring.slice(0, -1);
            const commands = [9, zigzag(points[0][0]), zigzag(points[0][1]), ((points.length - 1) << 3) | 2];
            for (let i = 1; i < points.length; i++) commands.push(zigzag(points[i][0] - points[i - 1][0]), zigzag(points[i][1] - points[i - 1][1]));
            commands.push(15);
            writer.writePackedVarint(4, commands);
        });
    });
    return pbf.finish();
}

function provider({ skip } = {}) {
    const urls = [];
    const fetchImpl = mock.fn(async url => {
        urls.push(String(url));
        const [, x, y] = String(url).match(/\/14\/(\d+)\/(\d+)\.pbf$/).map(Number);
        return new Response(encodeTile(x, y, skip));
    });
    return { fetchImpl, urls };
}
const view = (w, n, e, s) => { const [west, north] = wgs(at(w, n)), [east, south] = wgs(at(e, s)); return [west, south, east, north]; };

describe('vector-tile snapshot parcels', () => {
    for (const excludedType of ['AB', 'RO', '', 'UNKNOWN']) it(`excludes Rajasthan ${excludedType || 'unclassified'} outlines before overlap resolution`, async () => {
        const production = { ...descriptor, id: 'in-rj-ncog-tiles', layer: 'NCOG_Rajasthan_Cadastrals',
            overlapResolution: OVERLAP_GROUND_POLICY };
        const fetchImpl = async url => {
            const [, x, y] = String(url).match(/\/14\/(\d+)\/(\d+)\.pbf$/).map(Number);
            return new Response(encodeTile(x, y, new Set(), production.layer, 'parcel_no', { C: excludedType }));
        };
        const nativeLayer = new VectorTile(new PbfReader(encodeTile(X, Y))).layers.parcels;
        const native = Array.from({ length: nativeLayer.length }, (_, i) => nativeLayer.feature(i))
            .find(row => row.properties.ulpin === 'B').toGeoJSON(X, Y, Z).geometry;
        const read = await createParcelSource(production, { fetchImpl }).queryBounds(view(990, 890, 1710, 1410));
        assert.equal(read.complete, true);
        assert.deepEqual(read.features.map(row => row.properties.sourceProperties.ulpin), ['B']);
        assert.deepEqual(read.features[0].geometry, native);
        assert.equal(read.features[0].properties.geometryKind, undefined);
        const exact = await createParcelSource(production, { fetchImpl }).queryIds([read.features[0].id]);
        assert.deepEqual(exact.features.map(row => row.id), [read.features[0].id]);
        assert.deepEqual(exact.features[0].geometry, native);
    });
    for (const [id, layer] of [['in-mp-bhulekh-survey-tiles', 'MPBhulekh_MP_Survey_Cadastrals'],
        ['in-up-ncog-tiles', 'NCOG_UttarPradesh_Cadastrals'],
        ['in-br-ncog-tiles', 'NCOG_Bihar_Cadastrals'],
        ['in-ap-apsac-tiles', 'APSAC_AP_Cadastrals'],
        ['in-tn-tngis-tiles', 'TNGIS_TN_Cadastrals'],
        ['in-mh-mrsac-tiles', 'MRSAC_Cadastrals'],
        ['in-gj-ncog-tiles', 'NCOG_Gujarat_Cadastrals'],
        ['in-rj-ncog-tiles', 'NCOG_Rajasthan_Cadastrals'],
        ['in-od-odisha4kgeo-tiles', 'Odisha4kgeo_OD_Cadastrals'],
        ['in-jh-jsac-tiles', 'JSAC_JH_Cadastrals'],
        ['in-wb-amrut-tiles', 'WB_AMRUT_Cadastrals']]) it(`preserves ${id} decoded geometry while independently repeating the canonical reference`, async () => {
        const production = { ...descriptor, id, layer };
        // A bounded synthetic tile exercises the production source rule without retaining provider data.
        const sourceLayer = new VectorTile(new PbfReader(encodeTile(X, Y))).layers.parcels;
        const native = Array.from({ length: sourceLayer.length }, (_, index) => sourceLayer.feature(index))
            .find(row => row.properties.ulpin === 'B').toGeoJSON(X, Y, Z).geometry;
        const fetchImpl = async url => {
            const [, x, y] = String(url).match(/\/14\/(\d+)\/(\d+)\.pbf$/).map(Number);
            return new Response(encodeTile(x, y, new Set(), production.layer));
        };
        const first = await createParcelSource(production, { fetchImpl }).queryBounds(view(990, 990, 1310, 1310));
        const parcel = first.features.find(row => row.properties.sourceProperties.ulpin === 'B');
        assert.deepEqual(parcel.geometry, native);
        assert.ok(native.coordinates.flat(2).some(value => value !== Math.round(value * 1e7) / 1e7));
        const repeated = await createParcelSource(production, { fetchImpl }).queryIds([parcel.id]);
        assert.deepEqual(repeated.features.map(row => row.id), [parcel.id]);
        assert.deepEqual(repeated.features[0].geometry, native);
    });

    for (const [id, layer] of [['in-mp-bhulekh-survey-tiles', 'MPBhulekh_MP_Survey_Cadastrals'],
        ['in-up-ncog-tiles', 'NCOG_UttarPradesh_Cadastrals'],
        ['in-br-ncog-tiles', 'NCOG_Bihar_Cadastrals'],
        ['in-ap-apsac-tiles', 'APSAC_AP_Cadastrals'],
        ['in-tn-tngis-tiles', 'TNGIS_TN_Cadastrals'],
        ['in-mh-mrsac-tiles', 'MRSAC_Cadastrals'],
        ['in-gj-ncog-tiles', 'NCOG_Gujarat_Cadastrals'],
        ['in-rj-ncog-tiles', 'NCOG_Rajasthan_Cadastrals'],
        ['in-od-odisha4kgeo-tiles', 'Odisha4kgeo_OD_Cadastrals'],
        ['in-jh-jsac-tiles', 'JSAC_JH_Cadastrals'],
        ['in-wb-amrut-tiles', 'WB_AMRUT_Cadastrals']]) it(`resolves ${id} overlaps in the original tile grid and preserves midpoint-sharing source edges`, async () => {
        const production = { ...descriptor, id, layer,
            overlapResolution: OVERLAP_GROUND_POLICY };
        const fetchImpl = async url => {
            const [, x, y] = String(url).match(/\/14\/(\d+)\/(\d+)\.pbf$/).map(Number);
            return new Response(encodeTile(x, y, new Set(), production.layer));
        };
        const nativeLayer = new VectorTile(new PbfReader(encodeTile(X, Y))).layers.parcels;
        const native = Array.from({ length: nativeLayer.length }, (_, i) => nativeLayer.feature(i))
            .map(row => row.toGeoJSON(X, Y, Z));
        const result = await createParcelSource(production, { fetchImpl }).queryBounds(view(490, 2190, 1410, 2810));
        assert.deepEqual(result.features.map(row => row.properties.sourceProperties.ulpin).sort(), ['H', 'I']);
        for (const feature of result.features) {
            assert.equal(feature.properties.geometryKind, undefined);
            assert.deepEqual(feature.geometry, native.find(row => row.properties.ulpin === feature.properties.sourceProperties.ulpin).geometry);
        }
        // The projection-aware path must still subtract genuine overlaps rather than bypassing the policy.
        const overlapping = await createParcelSource(production, { fetchImpl }).queryBounds(view(900, 900, 1400, 1400));
        const small = overlapping.features.find(row => row.properties.sourceProperties.ulpin === 'B');
        assert.equal(small.properties.geometryKind, 'derived-ground');
        assert.ok(area(small) < area(native.find(row => row.properties.ulpin === 'B')));
        const exact = await createParcelSource(production, { fetchImpl }).queryIds([small.id]);
        assert.deepEqual(exact.features[0].geometry, small.geometry);
    });

    it('retains the configured number and uses a safe fallback when it is missing', async () => {
        const { fetchImpl } = provider();
        const fallback = { ...descriptor, parcelNumberField: 'kid', parcelNumberFallbackFields: ['parcel_no'],
            outFields: [...descriptor.outFields, 'kid'] };
        const result = await createParcelSource(fallback, { fetchImpl }).queryBounds(view(990, 990, 1310, 1310));
        assert.equal(result.features.find(row => row.properties.sourceProperties.ulpin === 'B').properties.parcelNumber, '11');
        const primary = { ...descriptor, parcelNumberFallbackFields: ['village'] };
        const preferred = await createParcelSource(primary, { fetchImpl }).queryBounds(view(990, 990, 1310, 1310));
        assert.equal(preferred.features.find(row => row.properties.sourceProperties.ulpin === 'B').properties.parcelNumber, '11');
        assert.throws(() => createParcelSource({ ...fallback, parcelNumberFallbackFields: ['owner'] }), /Invalid/);
    });

    for (const [id, layer] of [['in-gj-ncog-tiles', 'NCOG_Gujarat_Cadastrals'],
        ['in-br-ncog-tiles', 'NCOG_Bihar_Cadastrals'],
        ['in-rj-ncog-tiles', 'NCOG_Rajasthan_Cadastrals']]) it(`shows ${id} sno labels through an unchanged existing number descriptor`, async () => {
        const originalNumberField = id === 'in-rj-ncog-tiles' ? 'khasra_no' : 'kid';
        const production = { ...descriptor, id, layer,
            parcelNumberField: originalNumberField, outFields: ['ulpin', originalNumberField, 'village'] };
        const fetchImpl = async url => {
            const [, x, y] = String(url).match(/\/14\/(\d+)\/(\d+)\.pbf$/).map(Number);
            return new Response(encodeTile(x, y, new Set(), production.layer, 'sno'));
        };
        const result = await createParcelSource(production, { fetchImpl }).queryBounds(view(990, 990, 1310, 1310));
        const parcel = result.features.find(row => row.properties.sourceProperties.ulpin === 'B');
        assert.equal(parcel.properties.sourceProperties[originalNumberField], null);
        assert.equal(parcel.properties.sourceProperties.sno, '11');
        assert.equal(parcel.properties.parcelNumber, '11');
        const exact = await createParcelSource(production, { fetchImpl }).queryIds([parcel.id]);
        assert.deepEqual(exact.features[0], parcel);
    });

    it('follows a row cut at a tile edge into the next tile and rereads the joined outline by reference', async () => {
        const { fetchImpl, urls } = provider();
        const source = createParcelSource(descriptor, { fetchImpl });
        const result = await source.queryBounds(view(3700, 50, 3900, 700));
        assert.ok(urls.some(url => url.endsWith(`/14/${X + 1}/${Y}.pbf`)));
        const a = result.features.find(feature => feature.properties.sourceProperties.ulpin === 'A');
        assert.match(a.id, /^IN-MP-TEST-g1~/);
        assert.equal(a.properties.parcelNumber, '10');
        const [west, , east] = geometryBbox(a);
        assert.ok(Math.abs(west - wgs(at(3800, 0))[0]) < 0.5e-7);
        assert.ok(Math.abs(east - wgs(at(4400, 0))[0]) < 0.5e-7);
        const exact = await source.queryIds([a.id]);
        assert.deepEqual(exact.features.map(feature => feature.id), [a.id]);
        assert.deepEqual(exact.features[0].geometry, a.geometry);
        assert.equal((await source.queryIds([a.id.replace(/~[0-9a-f]{64}$/, `~${'0'.repeat(64)}`)])).absentIds.length, 1);
    });

    it('retries one transient tile gateway failure without changing the decoded outline', async () => {
        const calls = [], cancelled = [];
        const fetchImpl = async (url, options) => {
            calls.push({ url, options });
            if (calls.length === 1) return new Response(new ReadableStream({
                cancel() { cancelled.push(true); }
            }), { status: 504 });
            return new Response(encodeTile(X, Y));
        };
        const result = await createParcelSource(descriptor, { fetchImpl }).queryBounds(view(990, 990, 1310, 1310));
        const expected = await createParcelSource(descriptor, provider()).queryBounds(view(990, 990, 1310, 1310));
        assert.deepEqual(result.features, expected.features);
        assert.equal(calls.length, 2);
        assert.equal(calls[0].url, calls[1].url);
        assert.match(calls[0].options.headers.Accept, /mapbox-vector-tile/);
        assert.equal(calls[0].options.cache, undefined);
        assert.equal(calls[1].options.cache, undefined);
        assert.equal(cancelled.length, 1);
    });

    it('recovers after two gateway failures with delayed reads of the same tile', async () => {
        const calls = [], cancelled = [];
        const fetchImpl = async (url, options) => {
            calls.push({ url, options, at: Date.now() });
            if (calls.length < 3) return new Response(new ReadableStream({
                cancel() { cancelled.push(true); }
            }), { status: calls.length === 1 ? 504 : 502 });
            return new Response(encodeTile(X, Y));
        };
        const result = await createParcelSource(descriptor, { fetchImpl }).queryBounds(view(990, 990, 1310, 1310));
        const expected = await createParcelSource(descriptor, provider()).queryBounds(view(990, 990, 1310, 1310));
        assert.deepEqual(result.features, expected.features);
        assert.equal(calls.length, 3);
        assert.equal(new Set(calls.map(call => call.url)).size, 1);
        assert.ok(calls.every(call => call.options.cache === undefined));
        assert.ok(calls[1].at - calls[0].at >= 450);
        assert.ok(calls[2].at - calls[1].at >= 950);
        assert.equal(cancelled.length, 2);
    });

    for (const status of [401, 403, 429, 502, 503, 504]) it(`bounds retries and preserves tile HTTP ${status} failures`, async () => {
        let calls = 0;
        let cancelled = 0;
        const fetchImpl = async () => { calls++; return new Response(new ReadableStream({ cancel() { cancelled++; } }), { status }); };
        await assert.rejects(createParcelSource(descriptor, { fetchImpl }).queryBounds(view(990, 990, 1310, 1310)),
            error => error.code === ({ 401: 'parcel-source-blocked', 403: 'parcel-source-blocked', 429: 'parcel-source-rate-limited',
                502: 'parcel-source-unavailable', 503: 'parcel-source-unavailable', 504: 'parcel-source-unavailable' })[status] && error.upstreamStatus === status);
        assert.equal(calls, [502, 503, 504].includes(status) ? 3 : 1);
        assert.equal(cancelled, calls);
    });

    it('reuses decoded tiles for a repeated view', async () => {
        const { fetchImpl } = provider();
        const source = createParcelSource(descriptor, { fetchImpl });
        await source.queryBounds(view(900, 900, 1400, 1400));
        const calls = fetchImpl.mock.callCount();
        await source.queryBounds(view(900, 900, 1400, 1400));
        assert.equal(fetchImpl.mock.callCount(), calls);
    });

    it('cancels an oversized stream before reading its tail, regardless of Content-Length', async () => {
        let reads = 0;
        const cancel = mock.fn();
        const fetchImpl = async () => new Response(new ReadableStream({
            pull(controller) {
                reads++;
                controller.enqueue(new Uint8Array(1024 * 1024));
                if (reads === 20) controller.close();
            },
            cancel
        }, { highWaterMark: 0 }), { headers: { 'Content-Length': '1' } });
        await assert.rejects(createParcelSource(descriptor, { fetchImpl }).queryBounds(view(900, 900, 1400, 1400)),
            /Parcel tile exceeds the byte limit\./);
        assert.equal(reads, 17);
        assert.equal(cancel.mock.callCount(), 1);
    });

    it('refuses a row whose cut has no matching fragment in the neighbouring tile', async () => {
        const { fetchImpl } = provider({ skip: new Set([`A@${X + 1}`]) });
        const source = createParcelSource(descriptor, { fetchImpl });
        await assert.rejects(source.queryBounds(view(3700, 50, 3900, 700)), /do not close/);
    });

    it('accepts a sliver the neighbouring tile dropped, but only up to about ten metres of cut', async () => {
        const { fetchImpl } = provider({ skip: new Set([`D@${X + 1}`]) });
        const result = await createParcelSource(descriptor, { fetchImpl }).queryBounds(view(3950, 1990, 4050, 2020));
        assert.deepEqual(result.features.map(feature => feature.properties.sourceProperties.ulpin), ['D']);
        assert.equal(result.droppedSliverCuts, 1);
    });

    it('accepts a cut the neighbour matches up to a simplification gap, and refuses a longer one', async () => {
        const source = createParcelSource(descriptor, { fetchImpl: provider().fetchImpl });
        const f = await source.queryBounds(view(3950, 3250, 4050, 3300));
        assert.deepEqual(f.features.map(feature => feature.properties.sourceProperties.ulpin), ['F']);
        assert.ok(f.droppedSliverCuts > 0);
        await assert.rejects(source.queryBounds(view(3950, 3650, 4050, 3700)), /do not close/);
    });

    it('keeps two separate plots that share a key apart, with the same outline in every view', async () => {
        const source = createParcelSource(descriptor, { fetchImpl: provider().fetchImpl });
        const alone = await source.queryBounds(view(150, 2950, 350, 3150));
        const both = await source.queryBounds(view(150, 2950, 2150, 3150));
        assert.equal(alone.features.length, 1);
        assert.equal(both.features.length, 2);
        assert.deepEqual(both.features.find(feature => feature.id === alone.features[0].id).geometry, alone.features[0].geometry);
    });

    it('cuts a village-seam overlap to the larger plot when overlap resolution is on', async () => {
        const { fetchImpl } = provider();
        const plain = await createParcelSource(descriptor, { fetchImpl }).queryBounds(view(900, 900, 1400, 1400));
        const raw = Object.fromEntries(plain.features.map(feature => [feature.properties.sourceProperties.ulpin, feature]));
        assert.ok(area(intersect(raw.B, raw.C)) > 100);
        const resolved = await createParcelSource({ ...descriptor, id: 'in-mp-test-tiles-ground', overlapResolution: OVERLAP_GROUND_POLICY },
            { fetchImpl: provider().fetchImpl }).queryBounds(view(900, 900, 1400, 1400));
        const byUlpin = Object.fromEntries(resolved.features.map(feature => [feature.properties.sourceProperties.ulpin, feature]));
        assert.equal(byUlpin.B.properties.geometryKind, 'derived-ground');
        assert.equal(byUlpin.C.properties.geometryKind, undefined);
        const shared = intersect(byUlpin.B, byUlpin.C);
        assert.ok((shared ? area(shared) : 0) < 0.01);
    });

    it('rejects a descriptor without a grouping key or outline identity', () => {
        const fetchImpl = async () => new Response(new Uint8Array());
        assert.throws(() => createParcelSource({ ...descriptor, groupFields: [] }, { fetchImpl }), /Invalid vector-tile/);
        assert.throws(() => createParcelSource({ ...descriptor, identityKind: undefined }, { fetchImpl }), /Invalid vector-tile/);
        assert.throws(() => createParcelSource({ ...descriptor, endpoint: 'http://tiles.example.test/{z}/{x}/{y}.pbf' }, { fetchImpl }), /Invalid vector-tile/);
    });
});
