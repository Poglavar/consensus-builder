// Exercises Cunene's native GGPEN identity, unchanged live sample rings, and complete OID reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createArcgisParcelSource } from '../parcels/arcgis-source.js';

const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/ao-cunene-agt-safe-sample.geojson', import.meta.url)));
const catalog = JSON.parse(fs.readFileSync(new URL('../parcels/source-catalog.json', import.meta.url)));
const descriptor = catalog.sources.find(source => source.id === 'ao-agt-cunene-agt-layer-0');
const ids = fixture.features.map(feature => descriptor.idPrefix + feature.properties.ID_GGPEN);

function sourceWith(rows, { incompleteManifest = false, truncatedGeometry = false } = {}) {
    const calls = [];
    const source = createArcgisParcelSource({ ...descriptor, pageSize: 1 }, { fetchImpl: async (url, init) => {
        const params = init?.method === 'POST' ? new URLSearchParams(init.body) : new URL(url).searchParams;
        calls.push(params);
        let payload;
        if (params.get('returnCountOnly') === 'true') payload = { count: rows.length };
        else if (params.get('returnIdsOnly') === 'true') payload = {
            objectIdFieldName: 'OBJECTID', objectIds: rows.length
                ? rows.slice(incompleteManifest ? 1 : 0).map(feature => feature.properties.OBJECTID) : null
        };
        else {
            assert.equal(params.get('outFields'), 'OBJECTID,ID_GGPEN');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            assert.equal(params.get('returnGeometry'), 'true');
            assert.equal(params.has('geometryPrecision'), false);
            assert.equal(params.has('maxAllowableOffset'), false);
            const oids = params.get('objectIds').split(',').map(Number);
            payload = { ...fixture, features: rows.filter(feature => oids.includes(feature.properties.OBJECTID)),
                exceededTransferLimit: truncatedGeometry };
        }
        return { ok: true, status: 200, json: async () => structuredClone(payload) };
    } });
    return { source, calls };
}

test('Cunene exact reads preserve GGPEN IDs and every returned coordinate across transport OID changes', async () => {
    const first = sourceWith(fixture.features);
    const read = await first.source.queryIds(ids);
    assert.equal(read.complete, true);
    assert.deepEqual(read.absentIds, []);
    assert.deepEqual(read.features.map(feature => feature.id), ids);
    read.features.forEach((feature, index) => {
        assert.deepEqual(feature.geometry, fixture.features[index].geometry);
        assert.equal(feature.properties.sourceParcelId, fixture.features[index].properties.ID_GGPEN);
        assert.deepEqual(Object.keys(feature.properties.sourceProperties).sort(), ['ID_GGPEN', 'OBJECTID']);
    });
    assert.equal(first.calls.length, 5); // count, complete manifest, three singleton geometry pages
    assert.equal(first.calls[0].get('where'), `ID_GGPEN IN (${fixture.features.map(feature => `'${feature.properties.ID_GGPEN}'`).join(',')})`);
    const changedTransport = structuredClone(fixture.features).reverse();
    changedTransport.forEach(feature => { feature.properties.OBJECTID += 1000000; });
    const reread = await sourceWith(changedTransport).source.queryIds(ids);
    assert.deepEqual(reread.features.map(feature => [feature.id, feature.geometry]).sort(),
        read.features.map(feature => [feature.id, feature.geometry]).sort());
});

test('Cunene incomplete manifests and truncated geometry fail without publishing partial parcels', async () => {
    for (const options of [{ incompleteManifest: true }, { truncatedGeometry: true }]) {
        await assert.rejects(sourceWith(fixture.features, options).source.queryIds(ids), /incomplete|invalid object-ID/);
    }
});

test('Cunene conflicting geometry under one GGPEN ID is rejected without repair or renumbering', async () => {
    const conflict = structuredClone(fixture.features[1]);
    conflict.properties.ID_GGPEN = fixture.features[0].properties.ID_GGPEN;
    await assert.rejects(sourceWith([fixture.features[0], conflict]).source.queryIds([ids[0]]), /conflicting geometry/);
});

test('Cunene malformed source keys fail before network access; empty native-ID manifests prove absence', async () => {
    const { source, calls } = sourceWith([]);
    await assert.rejects(source.queryIds(['AO-CUNENE-AGT-123']), /Invalid parcel ID/);
    assert.equal(calls.length, 0);
    const absent = `${descriptor.idPrefix}${'0'.repeat(36)}`;
    const read = await source.queryIds([absent]);
    assert.equal(read.complete, true);
    assert.deepEqual(read.features, []);
    assert.deepEqual(read.absentIds, [absent]);
});
