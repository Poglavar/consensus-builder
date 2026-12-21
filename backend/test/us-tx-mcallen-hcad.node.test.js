// Exercise McAllen's production factories with synthetic geometry and safe native geo_id fields.
// Live parcel proof belongs to the qualification attempt, never this offline fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'us-tx-mcallen-parcelediting-hcad', adapter: 'arcgis',
    endpoint: 'https://gismap.mcallen.net/publication/rest/services/ParcelEditing/MapServer/13',
    idField: 'geo_id', idType: 'string', idPattern: '^[A-Za-z0-9-]+$',
    objectIdField: 'OBJECTID', idPrefix: 'US-TX-MCALLEN-HCAD-',
    outFields: ['OBJECTID', 'geo_id'], boundsQueryMode: 'object-ids', idsQueryMode: 'object-ids',
    queryFormat: 'geojson', pageSize: 100, maxFeatures: 1000, maxBboxKm2: 25,
    maxResponseBytes: 16777216, timeoutMs: 45000, maxConcurrentQueries: 2
};
const nativeId = 'TEST-00-000-0015-00';
const parcelId = descriptor.idPrefix + nativeId;
const bounds = [-98.229, 26.219, -98.226, 26.222];
const geometry = { type: 'Polygon', coordinates: [[
    [-98.228, 26.220], [-98.227, 26.220], [-98.227, 26.221],
    [-98.228, 26.221], [-98.228, 26.220]
]] };

function provider(factory, fault) {
    const row = { type: 'Feature', properties: { OBJECTID: 1, geo_id: nativeId }, geometry };
    const calls = [];
    const fetchImpl = async (input, init = {}) => {
        const url = new URL(input), params = new URLSearchParams(init.body || url.search);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        calls.push(params);
        const where = params.get('where');
        assert.ok(where === '1=1' || /^geo_id IN \('[A-Za-z0-9-]+'\)$/.test(where));
        const intersects = !params.has('geometry') || params.get('geometry') === bounds.join(',');
        const selected = intersects && (where === '1=1' || where === `geo_id IN ('${row.properties.geo_id}')`) ? [row] : [];
        let payload;
        if (params.get('returnCountOnly') === 'true') {
            assert.equal(params.get('outFields'), 'OBJECTID');
            assert.equal(params.get('returnGeometry'), 'false');
            payload = { count: selected.length };
        } else if (params.get('returnIdsOnly') === 'true') {
            assert.equal(params.get('outFields'), 'OBJECTID');
            assert.equal(params.get('returnGeometry'), 'false');
            payload = { objectIdFieldName: 'OBJECTID', objectIds: fault === 'manifest' ? [] : selected.map(f => f.properties.OBJECTID) };
        } else {
            assert.equal(params.get('outFields'), 'OBJECTID,geo_id');
            assert.equal(params.get('returnGeometry'), 'true');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            for (const field of ['geometryPrecision', 'maxAllowableOffset', 'quantizationParameters', 'resultOffset']) {
                assert.equal(params.has(field), false);
            }
            const oids = params.get('objectIds').split(',').map(Number);
            payload = { type: 'FeatureCollection', features: fault === 'missing-row' ? []
                : selected.filter(f => oids.includes(f.properties.OBJECTID)),
            exceededTransferLimit: fault === 'transfer-limit' };
        }
        return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' } });
    };
    return { row, calls, source: factory(descriptor, { fetchImpl }) };
}

for (const [name, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`McAllen ${name}: native string identity and unchanged polygons survive OBJECTID reassignment`, async () => {
        const { source, row, calls } = provider(factory);
        const bounded = await source.queryBounds(bounds);
        assert.equal(calls[0].get('inSR'), '4326');
        assert.equal(calls[0].get('geometryType'), 'esriGeometryEnvelope');
        const first = await source.queryIds([parcelId]);
        row.properties.OBJECTID = 9001;
        const repeat = await source.queryIds([parcelId]);
        for (const result of [bounded, first, repeat]) {
            assert.equal(result.complete, true);
            assert.equal(result.sourceId, descriptor.id);
            assert.equal(result.returnsWGS84, true);
            assert.equal(result.features.length, 1);
            assert.equal(result.features[0].id, parcelId);
            assert.equal(result.features[0].properties.sourceParcelId, nativeId);
            assert.deepEqual(result.features[0].geometry, geometry);
            assert.deepEqual(Object.keys(result.features[0].properties.sourceProperties).sort(), ['OBJECTID', 'geo_id']);
        }
        assert.deepEqual(repeat.absentIds, []);
        assert.ok(calls.some(call => call.get('where') === `geo_id IN ('${nativeId}')`));
        assert.ok(calls.some(call => call.get('objectIds') === '9001'));
    });

    test(`McAllen ${name}: a local zero hit stays local and safe exact IDs distinguish absence`, async () => {
        const { source, calls } = provider(factory);
        const empty = await source.queryBounds([-98.252, 26.215, -98.24, 26.227]);
        assert.equal(empty.complete, true);
        assert.deepEqual(empty.features, []);
        assert.equal((await source.queryBounds(bounds)).features[0].id, parcelId);
        const absentId = descriptor.idPrefix + 'ABSENT-0000';
        const absent = await source.queryIds([absentId]);
        assert.equal(absent.complete, true);
        assert.deepEqual(absent.features, []);
        assert.deepEqual(absent.absentIds, [absentId]);
        const before = calls.length;
        await assert.rejects(source.queryIds([descriptor.idPrefix + "' OR 1=1"]), /Invalid parcel ID/);
        await assert.rejects(source.queryIds(['OTHER-TEST']), /different source/);
        await assert.rejects(source.queryBounds([-99, 26, -98, 27]));
        assert.equal(calls.length, before);
    });

    for (const [fault, message] of [
        ['manifest', /object-ID list/],
        ['missing-row', /incomplete object-ID paging/],
        ['transfer-limit', /incomplete object-ID paging/]
    ]) {
        test(`McAllen ${name}: ${fault} fails without declaring parcels absent`, async () => {
            await assert.rejects(provider(factory, fault).source.queryBounds(bounds), message);
            await assert.rejects(provider(factory, fault).source.queryIds([parcelId]), message);
        });
    }
}
