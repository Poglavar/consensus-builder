// Exercise Albuquerque's production descriptor through both registered factory paths.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const { descriptor } = JSON.parse(readFileSync(new URL('./fixtures/us-nm-bernalillo-2025.json', import.meta.url)));
const nativeId = '35001-1-019-059-129253-3-14-19';
const parcelId = descriptor.idPrefix + nativeId;
// Synthetic outline deliberately extends beyond the tiny viewport. No source geometry is copied.
const geometry = { type: 'Polygon', coordinates: [[
    [-106.565, 35.1085], [-106.564, 35.1085], [-106.564, 35.109],
    [-106.565, 35.109], [-106.565, 35.1085]
]] };
const bounds = [-106.56482, 35.10870, -106.56480, 35.10873];

function provider(factory, overrides = {}) {
    const rows = [{ type: 'Feature', properties: { OBJECTID: 158660, StateParcelId: nativeId },
        geometry: structuredClone(geometry) }];
    const calls = [];
    const fetchImpl = async (input, init = {}) => {
        const url = new URL(input), params = new URLSearchParams(init.body || url.search);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        assert.equal(params.get('outFields'), 'OBJECTID,StateParcelId');
        assert.equal(params.get('returnGeometry'), 'true');
        assert.equal(params.get('outSR'), '4326');
        assert.equal(params.get('f'), 'geojson');
        assert.equal(params.get('orderByFields'), 'OBJECTID');
        for (const field of ['geometryPrecision', 'maxAllowableOffset', 'quantizationParameters']) {
            assert.equal(params.has(field), false);
        }
        calls.push(params);
        const requested = [...params.get('where').matchAll(/'([^']+)'/g)].map(match => match[1]);
        const selected = requested.length ? rows.filter(row => requested.includes(row.properties.StateParcelId)) : rows;
        const start = Number(params.get('resultOffset'));
        const size = Number(params.get('resultRecordCount'));
        return new Response(JSON.stringify({ type: 'FeatureCollection', features: selected.slice(start, start + size) }));
    };
    return { rows, calls, source: factory({ ...descriptor, ...overrides }, { fetchImpl }) };
}

for (const [name, factory] of [
    ['backend', createParcelSource],
    ['browser', (config, options) => browserParcelFactories[config.adapter](config, options)]
]) {
    test(`${name}: bounded and repeated exact reads retain full geometry and native identity across OID reassignment`, async () => {
        const { source, rows, calls } = provider(factory);
        const bounded = await source.queryBounds(bounds);
        assert.equal(bounded.complete, true);
        assert.equal(bounded.features.length, 1);
        assert.equal(bounded.features[0].id, parcelId);
        assert.deepEqual(bounded.features[0].geometry, geometry);
        assert.equal(calls[0].get('geometry'), bounds.join(','));
        assert.equal(calls[0].get('inSR'), '4326');
        assert.equal(calls[0].get('spatialRel'), 'esriSpatialRelIntersects');
        const first = await source.queryIds([parcelId]);
        rows[0].properties.OBJECTID += 100000;
        const second = await source.queryIds([parcelId]);
        for (const result of [first, second]) {
            assert.equal(result.complete, true);
            assert.deepEqual(result.absentIds, []);
            assert.equal(result.features[0].id, parcelId);
            assert.equal(result.features[0].properties.sourceParcelId, nativeId);
            assert.deepEqual(result.features[0].geometry, geometry);
            assert.deepEqual(Object.keys(result.features[0].properties.sourceProperties).sort(), ['OBJECTID', 'StateParcelId']);
        }
        assert.equal(calls.length, 3);
        assert.equal(calls[1].get('where'), `StateParcelId IN ('${nativeId}')`);
        assert.equal(calls[2].get('where'), calls[1].get('where'));
    });

    test(`${name}: a full page without a transfer flag requires another offset read`, async () => {
        const { source, rows, calls } = provider(factory, { pageSize: 1 });
        rows.push({ ...structuredClone(rows[0]), properties: { OBJECTID: 158661, StateParcelId: '35001-000001' } });
        const result = await source.queryBounds(bounds);
        assert.deepEqual(result.features.map(row => row.id), [parcelId, descriptor.idPrefix + '35001-000001']);
        assert.deepEqual(calls.map(call => call.get('resultOffset')), ['0', '1', '2']);
        assert.deepEqual(result.features.map(row => row.geometry), [geometry, geometry]);
    });

    test(`${name}: conflicting same-key rows fail without selecting or repairing one`, async () => {
        const { source, rows } = provider(factory);
        const duplicate = structuredClone(rows[0]);
        duplicate.properties.OBJECTID++;
        duplicate.geometry.coordinates[0][1][0] += 0.000001;
        rows.push(duplicate);
        await assert.rejects(source.queryIds([parcelId]), /conflicting geometry/);
    });

    test(`${name}: empty exact results declare absence and malformed keys make no requests`, async () => {
        const { source, calls } = provider(factory);
        const absentId = descriptor.idPrefix + '35001-000000';
        const result = await source.queryIds([absentId]);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features, []);
        assert.deepEqual(result.absentIds, [absentId]);
        const count = calls.length;
        for (const value of ['another-source:1', descriptor.idPrefix + "35001-' OR 1=1", descriptor.idPrefix + '35002-1']) {
            await assert.rejects(source.queryIds([value]), /different source|Invalid parcel ID/);
        }
        assert.equal(calls.length, count);
    });

    test(`${name}: actual streamed bytes enforce the configured limit and cancel the response`, async () => {
        let canceled = false;
        const source = factory(descriptor, { fetchImpl: async () => new Response(new ReadableStream({
            pull(controller) { controller.enqueue(new Uint8Array(descriptor.maxResponseBytes + 1)); },
            cancel() { canceled = true; }
        }), { headers: { 'Content-Length': '1' } }) });
        await assert.rejects(source.queryIds([parcelId]), /response exceeds the byte limit/);
        assert.equal(canceled, true);
    });
}
