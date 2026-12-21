// Exercises counted Socrata reads, stable ground identities, publication changes and failed-query isolation.
import assert from 'node:assert/strict';
import { mock } from 'node:test';

// The city verifier uses node:test; the backend suite uses Vitest.
const { describe, it } = await import(process.env.NODE_TEST_CONTEXT ? 'node:test' : 'vitest');
import { createSocrataParcelSource } from '../parcels/socrata-source.js';
const descriptor = { id: 'sf-test', endpoint: 'https://provider.example/resource/acdm-wktn.json',
    idField: 'mapblklot', idType: 'string', idPattern: '^[0-9]{7}$', idPrefix: 'US-CA-SF-',
    objectIdField: 'blklot', geometryField: 'shape', versionField: 'data_loaded_at', outFields: ['mapblklot', 'blklot', 'active', 'pw_recorded_map', 'data_loaded_at'],
    attributeFilters: { active: true, pw_recorded_map: true }, pageSize: 2, maxFeatures: 6 };
const bounds = [-122.4075, 37.7905, -122.4055, 37.792];
const polygon = (x = -122.407, y = 37.791) => ({ type: 'Polygon', coordinates: [[[x, y], [x + .0001, y], [x + .0001, y + .0001], [x, y + .0001], [x, y]]] });
const row = (id = '0257001') => ({ mapblklot: id, blklot: id, active: true, pw_recorded_map: true, data_loaded_at: '2026-10-01T11:29:23.524', shape: polygon(), owner: 'excluded' });
const count = (matched = '3', revision = '2026-10-01T11:29:23.524') => [{ matched, revision }];
const responses = entries => mock.fn(async () => {
    const entry = entries.shift();
    if (entry?.status) return { ok: false, status: entry.status };
    return { ok: true, json: async () => entry };
});
describe('Socrata parcel adapter', () => {
    it('reads GeoJSON aggregates and unchanged parcel geometry at the fixed KCMO endpoint', async () => {
        const kcmo = { ...descriptor, id: 'us-mo-kcmo-socrata-parcels-6g4y-sh3m', endpoint: 'https://data.kcmo.org/resource/6g4y-sh3m.geojson',
            idField: 'kivapin', idPrefix: 'KCMO-KIVAPIN-', idPattern: '^[0-9]{1,10}$', geometryField: 'the_geom',
            objectIdField: ':id', versionField: ':updated_at', outFields: ['kivapin', ':id', ':updated_at'], attributeFilters: {} };
        const geometry = polygon();
        const aggregate = { type: 'Feature', geometry: null, properties: { matched: '1', revision: '2023-12-30T08:49:22.189Z' } };
        const parcel = { type: 'Feature', geometry, properties: { kivapin: '108642', ':id': 'row-native', ':updated_at': aggregate.properties.revision } };
        const entries = [aggregate, parcel, aggregate];
        const fetchImpl = mock.fn(async () => new Response(JSON.stringify({ type: 'FeatureCollection', features: [entries.shift()] })));
        const result = await createSocrataParcelSource(kcmo, { fetchImpl }).queryIds(['KCMO-KIVAPIN-108642']);
        assert.equal(result.complete, true);
        assert.deepEqual(result.absentIds, []);
        assert.deepEqual(result.features.map(f => ({ id: f.id, geometry: f.geometry })), [{ id: 'KCMO-KIVAPIN-108642', geometry }]);
        assert.equal(Object.hasOwn(result.features[0].properties.sourceProperties, 'the_geom'), false);
        for (const { arguments: [url] } of fetchImpl.mock.calls) assert.equal(new URL(url).origin + new URL(url).pathname, kcmo.endpoint);
    });
    it('rejects malformed GeoJSON envelopes and cancels streamed responses beyond 16 MiB', async () => {
        const geo = { ...descriptor, endpoint: 'https://provider.example/resource/acdm-wktn.geojson' };
        const malformed = mock.fn(async () => new Response(JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: [] }] })));
        await assert.rejects(createSocrataParcelSource(geo, { fetchImpl: malformed }).queryBounds(bounds), { status: 502 });
        const cancel = mock.fn();
        const stream = new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)); }, cancel });
        const fetchImpl = mock.fn(async () => new Response(stream));
        await assert.rejects(createSocrataParcelSource(geo, { fetchImpl }).queryBounds(bounds), /byte limit/);
        assert.equal(cancel.mock.callCount(), 1);
    });
    it('publishes only complete ordered geometry pages between matching count/revision checks', async () => {
        const fetchImpl = responses([count(), [row('0257001'), row('0257002')], [row('0257003')], count()]);
        const r = await createSocrataParcelSource(descriptor, { fetchImpl }).queryBounds(bounds);
        assert.equal(r.complete, true);
        assert.equal(r.sourceId, 'sf-test');
        assert.equal(r.returnsWGS84, true);
        assert.deepEqual(r.features.map(f => f.id), ['US-CA-SF-0257001', 'US-CA-SF-0257002', 'US-CA-SF-0257003']);
        assert.equal(Object.hasOwn(r.features[0].properties.sourceProperties, 'shape'), false);
        assert.equal(Object.hasOwn(r.features[0].properties.sourceProperties, 'owner'), false);
        const urls = fetchImpl.mock.calls.map(({ arguments: [u] }) => new URL(u));
        assert.equal(urls[2].searchParams.get('$offset'), '2');
        assert.equal(urls[1].searchParams.get('$order'), 'mapblklot,blklot');
        assert.equal(urls[1].searchParams.get('$select'), 'shape,mapblklot,blklot,active,pw_recorded_map,data_loaded_at');
        for (const u of urls) {
            assert.equal(u.origin + u.pathname, descriptor.endpoint);
            assert.ok(u.searchParams.get('$where').includes('(active = true AND pw_recorded_map = true)'));
            assert.ok(u.searchParams.get('$where').includes("intersects(shape,'POLYGON((-122.4075 37.7905,"));
        }
        assert.equal(fetchImpl.mock.calls[0].arguments[1].redirect, 'error');
    });
    it('allows only the fixed Socrata row ID and update timestamp system fields', async () => {
        const systemDescriptor = { ...descriptor, idField: 'pin10', idPattern: '^[0-9]{10}$', idPrefix: 'US-IL-COOK-PIN10-',
            objectIdField: ':id', versionField: ':updated_at', geometryField: 'the_geom',
            outFields: ['pin10', 'parceltype', ':id', ':updated_at'], attributeFilters: {}, pageSize: 2 };
        const timestamp = '2022-02-28T19:59:18.593Z';
        const row = { pin10: '1614403016', parceltype: '1', ':id': 'row-wefx_rbh9-hg4h', ':updated_at': timestamp,
            the_geom: polygon() };
        const fetchImpl = responses([[{ matched: '1', revision: timestamp }], [row], [{ matched: '1', revision: timestamp }]]);
        const r = await createSocrataParcelSource(systemDescriptor, { fetchImpl }).queryBounds(bounds);
        assert.deepEqual(r.features.map(f => f.id), ['US-IL-COOK-PIN10-1614403016']);
        const urls = fetchImpl.mock.calls.map(({ arguments: [url] }) => new URL(url));
        assert.equal(urls[0].searchParams.get('$select'), 'count(*) as matched,max(:updated_at) as revision');
        assert.equal(urls[1].searchParams.get('$select'), 'the_geom,pin10,parceltype,:id,:updated_at');
        assert.equal(urls[1].searchParams.get('$order'), 'pin10,:id');
        assert.throws(() => createSocrataParcelSource({ ...systemDescriptor, versionField: ':version', outFields: ['pin10', 'parceltype', ':id', ':version'] }, { fetchImpl }),
            /Invalid Socrata parcel source descriptor/);
        assert.throws(() => createSocrataParcelSource({ ...systemDescriptor, idField: ':id' }, { fetchImpl }),
            /Invalid Socrata parcel source descriptor/);
    });
    it('preserves leading-zero IDs and reports explicit absence after stable exact-query counts', async () => {
        const fetchImpl = responses([count('1'), [row('0257001')], count('1')]);
        const r = await createSocrataParcelSource(descriptor, { fetchImpl }).queryIds(['US-CA-SF-0257001', 'US-CA-SF-0257002']);
        assert.equal(r.features[0].properties.sourceParcelId, '0257001');
        assert.deepEqual(r.absentIds, ['US-CA-SF-0257002']);
        assert.ok(new URL(fetchImpl.mock.calls[0].arguments[0]).searchParams.get('$where').includes("mapblklot IN ('0257001','0257002')"));
    });
    it('requires two matching zero counts before returning an empty complete result', async () => {
        const fetchImpl = responses([[{ matched: '0' }], [{ matched: '0' }]]);
        const r = await createSocrataParcelSource(descriptor, { fetchImpl }).queryIds(['US-CA-SF-0257001']);
        assert.deepEqual(r.features, []);
        assert.equal(r.complete, true);
        assert.deepEqual(r.absentIds, ['US-CA-SF-0257001']);
        assert.equal(fetchImpl.mock.callCount(), 2);
    });
    for (const [name, entries] of [
        ['missing count', [[]]], ['numeric count', [count(1)]], ['unknown count', [count('unknown')]],
        ['missing revision', [[{ matched: '1' }]]], ['too many matches', [count('7')]],
        ['empty early page', [count(), []]], ['page overflow', [count('2'), [row('0257001'), row('0257002'), row('0257003')]]],
        ['repeated native ID', [count(), [row(), row()]]],
        ['retired parcel', [count('1'), [{ ...row(), active: false }]]],
        ['assessment-only parcel', [count('1'), [{ ...row(), pw_recorded_map: false }]]],
        ['missing mapped key', [count('1'), [{ ...row(), mapblklot: null }]]],
        ['invalid polygon', [count('1'), [{ ...row(), shape: { type: 'Point', coordinates: [-122.4, 37.7] } }]]],
        ['changed matches', [count('1'), [row()], count('2')]],
        ['changed publication', [count('1'), [row()], count('1', '2026-10-02T00:00:00.000')]],
        ['JSON error payload', [{ error: 'provider error' }]], ['HTTP throttle', [{ status: 429 }]]
    ]) it(`fails closed for ${name}`, async () => {
        await assert.rejects(createSocrataParcelSource(descriptor, { fetchImpl: responses(entries) }).queryBounds(bounds), { status: 502 });
    });
    it('collapses coincident assessment rows using the documented ground key, including a missing lowest APN', async () => {
        const fetchImpl = responses([count('2'), [{ ...row('2630064'), blklot: '2630065' }, { ...row('2630064'), blklot: '2630066' }], count('2')]);
        const r = await createSocrataParcelSource(descriptor, { fetchImpl }).queryIds(['US-CA-SF-2630064']);
        assert.equal(r.features.length, 1);
        assert.equal(r.features[0].id, 'US-CA-SF-2630064');
        assert.deepEqual(r.absentIds, []);
    });
    it('rejects distinct geometry under one mapped ground key', async () => {
        const second = { ...row(), blklot: '0257002', shape: polygon(-122.406, 37.791) };
        await assert.rejects(createSocrataParcelSource(descriptor, { fetchImpl: responses([count('2'), [row(), second]]) }).queryBounds(bounds), { status: 502 });
    });
    it('rejects malformed IDs, excessive IDs and invalid geometry before network requests', async () => {
        const fetchImpl = mock.fn(); const a = createSocrataParcelSource(descriptor, { fetchImpl });
        for (const ids of [[], ['XX-0257001'], ["US-CA-SF-1' OR true"], Array(81).fill('US-CA-SF-0257001')]) await assert.rejects(a.queryIds(ids), { status: 400 });
        assert.throws(() => a.queryBounds([0, 0, 10, 10]), /large/);
        await assert.rejects(a.queryGeometry({ type: 'MultiPolygon', coordinates: [null] }), { status: 400 });
        assert.equal(fetchImpl.mock.callCount(), 0);
    });
    it('refuses a provider that ignores the exact-ID predicate', async () => {
        await assert.rejects(createSocrataParcelSource(descriptor, { fetchImpl: responses([count('1'), [row('0257002')], count('1')]) })
            .queryIds(['US-CA-SF-0257001']), { status: 502 });
    });
    it('keeps only intersecting parcels from an envelope footprint query', async () => {
        const target = { type: 'Polygon', coordinates: [[[-122.407, 37.791], [-122.406, 37.791], [-122.407, 37.792], [-122.407, 37.791]]] };
        const inside = row(); inside.shape = polygon(-122.4069, 37.7911);
        const outside = row('0257002'); outside.shape = polygon(-122.4062, 37.7918);
        const r = await createSocrataParcelSource(descriptor, { fetchImpl: responses([count('2'), [inside, outside], count('2')]) }).queryGeometry(target);
        assert.deepEqual(r.features.map(f => f.id), ['US-CA-SF-0257001']);
    });
});
