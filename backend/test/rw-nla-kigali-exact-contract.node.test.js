// Verifies Kigali exact-key subset, absence and forced paging through the production factory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/rw-nla-kigali.json', import.meta.url)));
const descriptor = {
    id: 'rw-nla-rsdi-kigali-parcels', adapter: 'arcgis',
    endpoint: 'https://geodata.rw/server/rest/services/LAISData/Kigali_Parcels/FeatureServer/11',
    idField: 'upi', objectIdField: 'objectid', idType: 'string',
    idPrefix: 'RW-LAIS-KGL-', idPattern: '^[0-9]+(?:/[0-9]+){4}$',
    outFields: ['objectid', 'upi'], queryFormat: 'esri-json',
    boundsQueryMode: 'offset', idsQueryMode: 'offset', pageSize: 1,
    idBatchSize: 80, maxFeatures: 100, maxBboxKm2: 25
};
const key = row => descriptor.idPrefix + row.attributes.upi;
const response = payload => ({ ok: true, status: 200, json: async () => structuredClone(payload) });

function sourceWithPredicateReads() {
    const calls = [];
    const source = createParcelSource(descriptor, { fetchImpl: async (url, init) => {
        const params = new URL(url).searchParams;
        assert.equal(init.method, undefined);
        assert.equal(params.get('outFields'), 'objectid,upi');
        assert.equal(params.get('outSR'), '4326');
        assert.equal(params.get('f'), 'json');
        assert.equal(params.get('returnGeometry'), 'true');
        assert.equal(params.get('orderByFields'), 'objectid');
        assert.equal(params.has('geometryPrecision'), false);
        const where = params.get('where');
        assert.match(where, /^upi IN \('[0-9/]+(?:','[0-9/]+)*'\)$/);
        const requested = [...where.matchAll(/'([0-9/]+)'/g)].map(match => match[1]);
        const rows = fixture.features.filter(row => requested.includes(row.attributes.upi));
        const offset = Number(params.get('resultOffset'));
        const limit = Number(params.get('resultRecordCount'));
        calls.push({ where, offset, limit });
        return response({ ...fixture, features: rows.slice(offset, offset + limit),
            exceededTransferLimit: offset + limit < rows.length });
    } });
    return { source, calls };
}

test('Kigali exact subsets page independently, preserve UPI zeroes and report only actual absence', async () => {
    const { source, calls } = sourceWithPredicateReads();
    const selected = [fixture.features[0], fixture.features[2]];
    const missing = descriptor.idPrefix + '1/99/99/99/999999999';
    const requested = [key(selected[1]), missing, key(selected[0])];
    for (let pass = 0; pass < 2; pass++) {
        const result = await source.queryIds(requested);
        assert.equal(result.complete, true);
        assert.deepEqual(result.absentIds, [missing]);
        assert.deepEqual(result.features.map(feature => feature.id), selected.map(key));
        result.features.forEach((feature, index) => {
            assert.equal(feature.properties.sourceParcelId, selected[index].attributes.upi);
            assert.deepEqual(feature.geometry, { type: 'Polygon', coordinates: selected[index].geometry.rings });
            assert.deepEqual(Object.keys(feature.properties.sourceProperties).sort(), ['objectid', 'upi']);
        });
    }
    assert.deepEqual(calls.map(call => call.offset), [0, 1, 0, 1]);
    assert.ok(calls.every(call => call.limit === 1));
});

test('Kigali empty exact predicate yields complete explicit absence', async () => {
    const { source, calls } = sourceWithPredicateReads();
    const missing = descriptor.idPrefix + '1/99/99/99/999999999';
    const result = await source.queryIds([missing]);
    assert.equal(result.complete, true);
    assert.deepEqual(result.features, []);
    assert.deepEqual(result.absentIds, [missing]);
    assert.equal(calls.length, 1);
});

test('Kigali provider rows outside the exact UPI predicate fail closed', async () => {
    const source = createParcelSource(descriptor, { fetchImpl: async () => response({ ...fixture,
        features: [fixture.features[1]], exceededTransferLimit: false }) });
    await assert.rejects(source.queryIds([key(fixture.features[0])]), /unexpected parcels/);
});
