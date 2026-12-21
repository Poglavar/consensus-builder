import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';

// Safe first-party Erven response: native keys, transport OIDs and full provider rings only.
const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/za-csg-erven-five-polygons.json', import.meta.url)));
const descriptor = {
    id: 'za-csg-dffe-national-erven', adapter: 'arcgis',
    endpoint: 'https://dffeportal.environment.gov.za/hosting/rest/services/CSG_Cadaster/CSG_Cadastral_Data/MapServer/2',
    idPrefix: 'ZA-CSG-DFFE-ERVEN-', idField: 'PRCL_KEY', idType: 'string',
    idPattern: '^[A-Z0-9]{26}$', objectIdField: 'OBJECTID', outFields: ['OBJECTID', 'PRCL_KEY'],
    queryFormat: 'esri-json', boundsQueryMode: 'object-ids', idsQueryMode: 'object-ids',
    pageSize: 2, maxFeatures: 100, idBatchSize: 80
};
const ids = fixture.features.map(f => descriptor.idPrefix + f.attributes.PRCL_KEY);

function sourceWith(rows, { truncated = false, missingManifestId = false } = {}) {
    const calls = [];
    const source = createParcelSource(descriptor, { fetchImpl: async (url, init) => {
        const params = init?.method === 'POST' ? new URLSearchParams(init.body) : new URL(url).searchParams;
        calls.push(params);
        let payload;
        if (params.get('returnCountOnly') === 'true') payload = { count: rows.length };
        else if (params.get('returnIdsOnly') === 'true') payload = {
            objectIdFieldName: 'OBJECTID', objectIds: rows.length
                ? rows.slice(missingManifestId ? 1 : 0).map(f => f.attributes.OBJECTID) : null
        };
        else {
            assert.equal(params.get('outFields'), 'OBJECTID,PRCL_KEY');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('returnTrueCurves'), 'true');
            assert.equal(params.has('geometryPrecision'), false);
            const oids = params.get('objectIds').split(',').map(Number);
            payload = { ...fixture, features: rows.filter(f => oids.includes(f.attributes.OBJECTID)),
                exceededTransferLimit: truncated };
        }
        return { ok: true, status: 200, json: async () => structuredClone(payload) };
    } });
    return { source, calls };
}

test('CSG native string IDs reread independently through complete OID manifests without changing rings', async () => {
    const first = sourceWith(fixture.features), second = sourceWith(fixture.features);
    const read = await first.source.queryIds(ids);
    assert.equal(read.complete, true);
    assert.deepEqual(read.absentIds, []);
    assert.deepEqual(read.features.map(f => f.id), ids);
    read.features.forEach((f, i) => {
        assert.deepEqual(f.geometry, { type: 'Polygon', coordinates: fixture.features[i].geometry.rings });
        assert.equal(f.properties.sourceParcelId, fixture.features[i].attributes.PRCL_KEY);
        assert.deepEqual(Object.keys(f.properties.sourceProperties).sort(), ['OBJECTID', 'PRCL_KEY']);
    });
    assert.deepEqual((await second.source.queryIds(ids)).features, read.features);
    assert.equal(first.calls.length, 5); // count, manifest, three bounded OID pages
    assert.match(first.calls[0].get('where'), /^PRCL_KEY IN \('GEKUT/);
});

test('CSG truncated geometry pages and incomplete manifests fail closed', async () => {
    for (const options of [{ truncated: true }, { missingManifestId: true }]) {
        await assert.rejects(sourceWith(fixture.features, options).source.queryIds(ids), /incomplete|invalid object-ID/);
    }
});

test('CSG conflicting native-key geometry is rejected rather than merged or renumbered', async () => {
    const conflict = structuredClone(fixture.features[1]);
    conflict.attributes.PRCL_KEY = fixture.features[0].attributes.PRCL_KEY;
    await assert.rejects(sourceWith([fixture.features[0], conflict]).source.queryIds([ids[0]]), /conflicting geometry/);
});

test('CSG explicit empty native-ID manifest is complete absence', async () => {
    const result = await sourceWith([]).source.queryIds(['ZA-CSG-DFFE-ERVEN-GEKUT0IR000000000000000000']);
    assert.equal(result.complete, true);
    assert.deepEqual(result.features, []);
    assert.deepEqual(result.absentIds, ['ZA-CSG-DFFE-ERVEN-GEKUT0IR000000000000000000']);
});
