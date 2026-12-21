// Preserve native alphanumeric UPI and unchanged geometry across backend and browser adapters.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/my-planmalaysia-kuala-lumpur.json', import.meta.url)));
const { descriptor, response } = fixture;
const ids = response.features.map(row => descriptor.idPrefix + row.properties.UPI);

for (const [runtime, create] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${runtime}: exact UPI reads preserve alphanumeric identity and full source rings`, async () => {
        const calls = [];
        const fetchImpl = async input => {
            const url = new URL(input);
            assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
            const params = url.searchParams;
            calls.push(params);
            let body;
            if (params.get('returnCountOnly') === 'true') body = { count: 3 };
            else if (params.get('returnIdsOnly') === 'true') body = { objectIdFieldName: 'OBJECTID', objectIds: [101, 102, 103] };
            else {
                assert.equal(params.get('outFields'), 'OBJECTID,UPI');
                assert.equal(params.get('outSR'), '4326');
                assert.equal(params.get('objectIds'), '101,102,103');
                assert.equal(params.has('geometryPrecision'), false);
                body = { ...response, exceededTransferLimit: false };
            }
            return { ok: true, status: 200, json: async () => structuredClone(body) };
        };
        const source = await create(descriptor, { fetchImpl });
        const first = await source.queryIds(ids);
        const second = await source.queryIds(ids);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(first.features.map(row => row.id), ids);
        assert.deepEqual(first.features.map(row => row.geometry), response.features.map(row => row.geometry));
        assert.deepEqual(second, first);
        assert.equal(calls.length, 6);
        assert.match(calls[0].get('where'), /UPI IN \('14004486A10','14004486A11','14004486A6'\)/);
    });

    test(`${runtime}: incomplete OID manifests fail instead of reporting missing parcels`, async () => {
        const source = await create(descriptor, { fetchImpl: async input => ({
            ok: true, status: 200, json: async () => new URL(input).searchParams.get('returnCountOnly') === 'true'
                ? { count: 3 } : { objectIdFieldName: 'OBJECTID', objectIds: [101, 102] }
        }) });
        await assert.rejects(source.queryIds(ids), /incomplete or invalid object-ID list/);
    });
}
