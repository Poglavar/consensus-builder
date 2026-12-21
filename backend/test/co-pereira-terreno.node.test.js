// Pereira's nullable UUID must not hide a terrain record with a usable native terrain ID.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/co-pereira-terreno-identity.json', import.meta.url)));
const descriptor = { ...fixture.descriptor, pageSize: 1 };
const expectedIds = fixture.sampleRows.map(row => descriptor.idPrefix + row.idterreno);
function provider(factory = createParcelSource) {
    const rows = fixture.sampleRows.map((properties, index) => ({ type: 'Feature', properties: { ...properties },
        geometry: { type: 'Polygon', coordinates: [[[-75.7 + index * .001, 4.81], [-75.6998 + index * .001, 4.81],
            [-75.6998 + index * .001, 4.8102], [-75.7 + index * .001, 4.8102], [-75.7 + index * .001, 4.81]]] } }));
    const calls = [];
    const fetchImpl = async (url, options = {}) => {
        const params = new URLSearchParams(options.body || new URL(url).search);
        calls.push(params);
        assert.equal(new URL(url).origin + new URL(url).pathname, descriptor.endpoint + '/query');
        const nativeIds = /idterreno IN \(([^)]+)\)/.exec(params.get('where'))?.[1].split(',').map(Number);
        const selected = nativeIds ? rows.filter(row => nativeIds.includes(row.properties.idterreno)) : rows;
        let body;
        if (params.get('returnCountOnly') === 'true') body = { count: selected.length };
        else if (params.get('returnIdsOnly') === 'true') body = {
            objectIdFieldName: 'OBJECTID', objectIds: selected.map(row => row.properties.OBJECTID)
        };
        else {
            assert.equal(params.get('outFields'), 'OBJECTID,idterreno');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            for (const field of ['geometryPrecision', 'maxAllowableOffset', 'quantizationParameters']) assert.equal(params.has(field), false);
            const objects = params.get('objectIds').split(',').map(Number);
            body = { type: 'FeatureCollection', features: selected.filter(row => objects.includes(row.properties.OBJECTID)) };
        }
        return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    return { rows, calls, source: factory(descriptor, { fetchImpl }) };
}

for (const [name, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${name} retains null-globalid terrain through bounds and repeat native-ID reads`, async () => {
        const { source, rows, calls } = provider(factory);
        const bounded = await source.queryBounds([-75.701, 4.809, -75.698, 4.812]);
        const first = await source.queryIds(expectedIds);
        rows.forEach(row => { row.properties.OBJECTID += 400000; });
        const second = await source.queryIds(expectedIds);
        for (const result of [bounded, first, second]) {
            assert.equal(result.complete, true);
            assert.deepEqual(result.features.map(row => row.id), expectedIds);
            assert.deepEqual(result.features.map(row => row.geometry), rows.map(row => row.geometry));
            assert.deepEqual(result.features.map(row => row.properties.sourceParcelId), ['100102', '349598']);
        }
        assert.deepEqual(second.absentIds, []);
        assert.equal(calls.some(params => params.get('where') === 'idterreno IN (100102,349598)'), true);
    });
}

test('missing terrain identity fails instead of silently using OBJECTID or dropping the row', async () => {
    const { source, rows } = provider();
    rows[1].properties.idterreno = null;
    await assert.rejects(source.queryBounds([-75.701, 4.809, -75.698, 4.812]), /missing or invalid native parcel ID/);
});

test('conflicting geometry under a terrain ID fails without selecting or repairing an outline', async () => {
    const { source, rows } = provider();
    const duplicate = structuredClone(rows[1]);
    duplicate.properties.OBJECTID += 400000;
    duplicate.geometry.coordinates[0][1][0] += .00001;
    rows.push(duplicate);
    await assert.rejects(source.queryIds([expectedIds[1]]), /conflicting geometry/);
});
