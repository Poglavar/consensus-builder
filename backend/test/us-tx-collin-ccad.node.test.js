// CCAD publishes native GlobalIDs; OIDs are transport keys and can change on refresh.
// Geometry here is synthetic; retained live-source polygons stay in qualification evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'us-tx-collin-ccad-parcels', adapter: 'arcgis',
    endpoint: 'https://services2.arcgis.com/uXyoacYrZTPTKD3R/arcgis/rest/services/CCAD_Parcel_Feature_Set/FeatureServer/4',
    idField: 'GlobalID', objectIdField: 'OBJECTID', idType: 'string',
    idPattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
    idPrefix: 'US-TX-CCAD-GLOBALID:', outFields: ['OBJECTID', 'GlobalID'],
    queryFormat: 'geojson', boundsQueryMode: 'object-ids', idsQueryMode: 'object-ids',
    pageSize: 1, maxFeatures: 10000, maxBboxKm2: 25, maxResponseBytes: 16777216
};
const guids = ['11111111-1111-4111-a111-111111111111', '22222222-2222-4222-a222-222222222222'];
const ids = guids.map(value => descriptor.idPrefix + value);
const geometry = { type: 'Polygon', coordinates: [[[-96.747,33.065],[-96.746,33.065],[-96.746,33.066],[-96.747,33.065]]] };

function provider(factory, { incomplete = false } = {}) {
    const rows = guids.map((value, index) => ({ type: 'Feature', properties: { OBJECTID: index + 1, GlobalID: value },
        geometry: structuredClone(geometry) }));
    const calls = [];
    const fetchImpl = async (input, init = {}) => {
        const url = new URL(input), params = new URLSearchParams(init.body || url.search);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        calls.push(params);
        const keys = [...(params.get('where') || '').matchAll(/'([^']+)'/g)].map(match => match[1]);
        const selected = keys.length ? rows.filter(row => keys.includes(row.properties.GlobalID)) : rows;
        let payload;
        if (params.get('returnCountOnly') === 'true') payload = { count: selected.length };
        else if (params.get('returnIdsOnly') === 'true') payload = {
            objectIdFieldName: 'OBJECTID', objectIds: selected.slice(incomplete ? 1 : 0).map(row => row.properties.OBJECTID)
        };
        else {
            assert.equal(params.get('outFields'), 'OBJECTID,GlobalID');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            for (const field of ['geometryPrecision','maxAllowableOffset','quantizationParameters']) assert.equal(params.has(field), false);
            const oids = params.get('objectIds').split(',').map(Number);
            payload = { type: 'FeatureCollection', features: rows.filter(row => oids.includes(row.properties.OBJECTID)) };
        }
        assert.ok(['OBJECTID', 'OBJECTID,GlobalID'].includes(params.get('outFields')));
        return new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    return { rows, calls, source: factory(descriptor, { fetchImpl }) };
}

for (const [name, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${name}: CCAD bounds and repeated native-ID reads preserve polygons after OID reassignment`, async () => {
        const { source, rows, calls } = provider(factory);
        const bounds = await source.queryBounds([-96.747,33.065,-96.746,33.066]);
        assert.equal(bounds.complete, true);
        assert.deepEqual(bounds.features.map(row => row.id), ids);
        assert.equal(calls[0].get('geometryType'), 'esriGeometryEnvelope');
        assert.equal(calls[0].get('inSR'), '4326');
        const first = await source.queryIds(ids);
        rows.forEach(row => { row.properties.OBJECTID += 100000; });
        const second = await source.queryIds(ids);
        for (const result of [first, second]) {
            assert.equal(result.complete, true);
            assert.deepEqual(result.absentIds, []);
            assert.deepEqual(result.features.map(row => row.id), ids);
            assert.deepEqual(result.features.map(row => row.geometry), [geometry, geometry]);
            assert.deepEqual(result.features.map(row => row.properties.sourceParcelId), guids);
        }
        assert.ok(calls.some(call => call.get('where') === `GlobalID IN ('${guids[0]}','${guids[1]}')`));
    });

    test(`${name}: replaced GlobalIDs become explicit absence, and invalid IDs make no request`, async () => {
        const { source, rows, calls } = provider(factory);
        rows[0].properties.GlobalID = '33333333-3333-4333-a333-333333333333';
        const missing = await source.queryIds([ids[0]]);
        assert.equal(missing.complete, true);
        assert.deepEqual(missing.features, []);
        assert.deepEqual(missing.absentIds, [ids[0]]);
        const before = calls.length;
        await assert.rejects(source.queryIds([descriptor.idPrefix + "' OR 1=1"]), /Invalid parcel ID/);
        await assert.rejects(source.queryIds(['OTHER:1111']), /different source/);
        assert.equal(calls.length, before);
    });

    test(`${name}: incomplete manifest rejects the read without declaring missing parcels`, async () => {
        const { source } = provider(factory, { incomplete: true });
        await assert.rejects(source.queryIds(ids), /object-ID list/);
    });
}
