// Verify INGT preliminary-cadastre GLOBALIDs, full polygons and complete reads without pagination.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';

const { descriptor, collection } = JSON.parse(fs.readFileSync(new URL('./fixtures/cv-ingt-pre-cadastro-safe.json', import.meta.url)));
const ids = collection.features.map(row => descriptor.idPrefix + row.properties.GLOBALID);

function provider({ rows = collection.features, shortManifest = false, truncated = false } = {}) {
    const calls = [];
    const source = createParcelSource({ ...descriptor, pageSize: 1 }, { fetchImpl: async (input, init) => {
        const url = new URL(input);
        const params = init?.body ? new URLSearchParams(init.body) : url.searchParams;
        calls.push(params);
        assert.equal(url.pathname, new URL(descriptor.endpoint).pathname + '/query');
        for (const key of ['resultOffset', 'resultRecordCount', 'orderByFields', 'geometryPrecision', 'maxAllowableOffset']) {
            assert.equal(params.has(key), false, key);
        }
        let payload;
        if (params.get('returnCountOnly') === 'true') payload = { count: rows.length };
        else if (params.get('returnIdsOnly') === 'true') payload = {
            objectIdFieldName: 'OBJECTID', objectIds: rows.length
                ? rows.slice(shortManifest ? 1 : 0).map(row => row.properties.OBJECTID) : null
        };
        else {
            assert.equal(params.get('outFields'), 'OBJECTID,GLOBALID');
            assert.equal(params.get('returnGeometry'), 'true');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            const objects = params.get('objectIds').split(',').map(Number);
            payload = { ...collection, features: rows.filter(row => objects.includes(row.properties.OBJECTID)),
                exceededTransferLimit: truncated };
        }
        return { ok: true, status: 200, json: async () => structuredClone(payload) };
    } });
    return { source, calls };
}

test('INGT exact GLOBALID reads use complete OID manifests and retain the full unchanged polygons', async () => {
    const { source, calls } = provider();
    const result = await source.queryIds(ids);
    assert.equal(result.complete, true);
    assert.deepEqual(result.absentIds, []);
    assert.deepEqual(result.features.map(row => row.id), ids);
    assert.equal(calls[0].get('where'), `GLOBALID IN (${collection.features.map(row => `'${row.properties.GLOBALID}'`).join(',')})`);
    assert.equal(calls.length, 5);
    result.features.forEach((row, index) => {
        assert.deepEqual(row.geometry, collection.features[index].geometry);
        assert.equal(row.properties.sourceParcelId, collection.features[index].properties.GLOBALID);
        assert.deepEqual(Object.keys(row.properties.sourceProperties).sort(), ['GLOBALID', 'OBJECTID']);
    });
    const changedOids = structuredClone(collection.features).reverse();
    changedOids.forEach(row => { row.properties.OBJECTID += 1000000; });
    const repeated = await provider({ rows: changedOids }).source.queryIds(ids);
    const signatures = rows => rows.map(row => [row.id, row.geometry]).sort();
    assert.deepEqual(signatures(result.features), signatures(repeated.features));
});

test('INGT bounds use anonymous WGS84 count/manifest batching without pagination parameters', async () => {
    const { source, calls } = provider();
    const bounds = [-23.59523705022823, 15.062950376079634, -23.59477012516005, 15.063900204416182];
    const result = await source.queryBounds(bounds);
    assert.equal(result.complete, true);
    assert.equal(calls[0].get('geometry'), bounds.join(','));
    assert.equal(calls[0].get('inSR'), '4326');
    assert.deepEqual(result.features.map(row => row.geometry), collection.features.map(row => row.geometry));
});

test('INGT rejects incomplete manifests, truncated polygons and malformed or foreign keys', async () => {
    for (const options of [{ shortManifest: true }, { truncated: true }]) {
        await assert.rejects(provider(options).source.queryIds(ids), /incomplete|invalid object-ID/);
    }
    const { source, calls } = provider();
    for (const invalid of ['OTHER-' + collection.features[0].properties.GLOBALID, descriptor.idPrefix + "' OR 1=1", descriptor.idPrefix + '123']) {
        await assert.rejects(source.queryIds([invalid]), /different source|Invalid parcel ID/);
    }
    assert.equal(calls.length, 0);
    const absent = descriptor.idPrefix + '{00000000-0000-0000-0000-000000000000}';
    const empty = await provider({ rows: [] }).source.queryIds([absent]);
    assert.equal(empty.complete, true);
    assert.deepEqual(empty.features, []);
    assert.deepEqual(empty.absentIds, [absent]);
});
