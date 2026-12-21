// Exercises Cubango native GGPEN identity, safe requests and unchanged full parcel geometry.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createArcgisParcelSource } from '../parcels/arcgis-source.js';

const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/ao-cubango-agt-safe-sample.geojson', import.meta.url)));
const descriptor = {
    id: 'ao-ggpen-cubango-agt-layer-0', adapter: 'arcgis',
    endpoint: 'https://services-eu1.arcgis.com/7r9gTPdSG9MPi1LZ/arcgis/rest/services/Cubango_AGT_gdb/FeatureServer/0',
    idField: 'ID_GGPEN', objectIdField: 'OBJECTID', idPrefix: 'AO-CUBANGO-AGT-',
    idType: 'string', idPattern: '^[0-9a-f]{36}$', outFields: ['OBJECTID', 'ID_GGPEN'],
    boundsQueryMode: 'object-ids', idsQueryMode: 'object-ids', queryFormat: 'geojson',
    pageSize: 1, idBatchSize: 80, maxFeatures: 10000
};
const ids = fixture.features.map(row => descriptor.idPrefix + row.properties.ID_GGPEN);

function sourceWith(rows, { incompleteManifest = false, truncatedGeometry = false } = {}) {
    const calls = [];
    const source = createArcgisParcelSource(descriptor, { fetchImpl: async input => {
        const url = new URL(input), params = url.searchParams;
        assert.equal(url.pathname, new URL(descriptor.endpoint).pathname + '/query');
        calls.push(params);
        let payload;
        if (params.get('returnCountOnly') === 'true') payload = { count: rows.length };
        else if (params.get('returnIdsOnly') === 'true') payload = {
            objectIdFieldName: 'OBJECTID', objectIds: rows.length
                ? rows.slice(incompleteManifest ? 1 : 0).map(row => row.properties.OBJECTID) : null
        };
        else {
            assert.equal(params.get('outFields'), 'OBJECTID,ID_GGPEN');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            assert.equal(params.get('returnGeometry'), 'true');
            for (const key of ['geometryPrecision', 'maxAllowableOffset', 'quantizationParameters']) {
                assert.equal(params.has(key), false);
            }
            const objects = params.get('objectIds').split(',').map(Number);
            payload = { ...fixture, features: rows.filter(row => objects.includes(row.properties.OBJECTID)),
                exceededTransferLimit: truncatedGeometry };
        }
        return { ok: true, status: 200, json: async () => structuredClone(payload) };
    } });
    return { source, calls };
}

test('Cubango exact reads retain full source geometry and GGPEN identity across OID replacement', async () => {
    const before = JSON.stringify(fixture);
    const first = sourceWith(fixture.features);
    const result = await first.source.queryIds(ids);
    assert.equal(result.complete, true);
    assert.deepEqual(result.absentIds, []);
    assert.deepEqual(result.features.map(row => row.id), ids);
    result.features.forEach((row, index) => {
        assert.deepEqual(row.geometry, fixture.features[index].geometry);
        assert.equal(row.properties.sourceParcelId, fixture.features[index].properties.ID_GGPEN);
        assert.deepEqual(Object.keys(row.properties.sourceProperties).sort(), ['ID_GGPEN', 'OBJECTID']);
    });
    assert.equal(first.calls.length, 5);
    assert.equal(first.calls[0].get('where'), `ID_GGPEN IN (${fixture.features.map(row => `'${row.properties.ID_GGPEN}'`).join(',')})`);
    const replaced = structuredClone(fixture.features).reverse();
    replaced.forEach(row => { row.properties.OBJECTID += 1000000; });
    const repeated = await sourceWith(replaced).source.queryIds(ids);
    const signatures = rows => rows.map(row => [row.id, row.geometry]).sort();
    assert.deepEqual(signatures(repeated.features), signatures(result.features));
    assert.equal(JSON.stringify(fixture), before);
});

test('Cubango rejects incomplete manifests, truncated geometry and conflicting native keys', async () => {
    for (const options of [{ incompleteManifest: true }, { truncatedGeometry: true }]) {
        await assert.rejects(sourceWith(fixture.features, options).source.queryIds(ids), /incomplete|invalid object-ID/);
    }
    const conflict = structuredClone(fixture.features[1]);
    conflict.properties.ID_GGPEN = fixture.features[0].properties.ID_GGPEN;
    await assert.rejects(sourceWith([fixture.features[0], conflict]).source.queryIds([ids[0]]), /conflicting geometry/);
});

test('Cubango validates exact IDs before fetching and distinguishes complete absence', async () => {
    const { source, calls } = sourceWith([]);
    for (const invalid of ['AO-CUBANGO-AGT-123', `AO-CUBANGO-AGT-${"' OR 1=1"}`, 'FOREIGN-2001961347f6bbf2af28f919e751daca3f43']) {
        await assert.rejects(source.queryIds([invalid]), /Invalid parcel ID|different source/);
    }
    assert.equal(calls.length, 0);
    const absent = descriptor.idPrefix + '0'.repeat(36);
    const result = await source.queryIds([absent]);
    assert.equal(result.complete, true);
    assert.deepEqual(result.features, []);
    assert.deepEqual(result.absentIds, [absent]);
});
