// Exercise ITERPA's query-bound endpoint and safe native GlobalID contract in both runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/br-iterpa-belem-safe.json', import.meta.url)));
const { descriptor } = fixture;
const row = fixture.response.features[0];
const id = descriptor.idPrefix + row.properties.globalid;
const absentId = descriptor.idPrefix + '{00000000-0000-0000-0000-000000000000}';

function provider({ incomplete = false } = {}) {
    const rows = structuredClone(fixture.response.features), calls = [];
    const fetchImpl = async (input, init = {}) => {
        const url = new URL(input), params = new URLSearchParams(init.body || url.search);
        assert.equal(url.origin + url.pathname, descriptor.endpoint);
        calls.push(params);
        const keys = [...params.get('where').matchAll(/'([^']+)'/g)].map(match => match[1]);
        const selected = keys.length ? rows.filter(feature => keys.includes(feature.properties.globalid)) : rows;
        let payload;
        if (params.get('returnCountOnly') === 'true') payload = { count: selected.length };
        else if (params.get('returnIdsOnly') === 'true') payload = {
            objectIdFieldName: 'objectid_1', objectIds: incomplete ? [] : selected.map(feature => feature.properties.objectid_1)
        };
        else {
            assert.equal(params.get('outFields'), 'objectid_1,globalid');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            for (const key of ['geometryPrecision', 'maxAllowableOffset', 'quantizationParameters']) assert.equal(params.has(key), false);
            const objects = params.get('objectIds').split(',').map(Number);
            payload = { type: 'FeatureCollection', features: rows.filter(feature => objects.includes(feature.properties.objectid_1)) };
        }
        return { ok: true, status: 200, json: async () => structuredClone(payload) };
    };
    return { rows, calls, fetchImpl };
}

for (const [name, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${name}: ITERPA full geometry and GlobalID survive OID reassignment`, async () => {
        const mock = provider(), source = factory(descriptor, { fetchImpl: mock.fetchImpl });
        const first = await source.queryIds([id]);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.equal(first.features[0].id, id);
        assert.deepEqual(first.features[0].geometry, row.geometry);
        assert.deepEqual(Object.keys(first.features[0].properties.sourceProperties).sort(), ['globalid', 'objectid_1']);
        assert.equal(mock.calls[0].get('where'), `globalid IN ('${row.properties.globalid}')`);
        mock.rows[0].properties.objectid_1 += 100000;
        const second = await source.queryIds([id]);
        assert.deepEqual(second.features.map(feature => [feature.id, feature.geometry]), first.features.map(feature => [feature.id, feature.geometry]));
        const absent = await source.queryIds([absentId]);
        assert.equal(absent.complete, true);
        assert.deepEqual(absent.features, []);
        assert.deepEqual(absent.absentIds, [absentId]);
        const count = mock.calls.length;
        await assert.rejects(source.queryIds([descriptor.idPrefix + "x' OR 1=1"]), /Invalid parcel ID/);
        assert.equal(mock.calls.length, count);
    });

    test(`${name}: ITERPA bounds preserve complete polygons and reject incomplete OID manifests`, async () => {
        const source = factory(descriptor, { fetchImpl: provider().fetchImpl });
        const result = await source.queryBounds([-48.446, -1.376, -48.444, -1.374]);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features.map(feature => feature.geometry), [row.geometry]);
        await assert.rejects(factory(descriptor, { fetchImpl: provider({ incomplete: true }).fetchImpl })
            .queryIds([id]), /incomplete or invalid object-ID/);
    });

    test(`${name}: ITERPA conflicting duplicate GlobalIDs never become accepted parcels`, async () => {
        const mock = provider(), duplicate = structuredClone(mock.rows[0]);
        duplicate.properties.objectid_1 += 1;
        duplicate.geometry.coordinates[0][1][0] += 0.000001;
        mock.rows.push(duplicate);
        await assert.rejects(factory(descriptor, { fetchImpl: mock.fetchImpl }).queryIds([id]), /conflict|duplicate/i);
    });
}
