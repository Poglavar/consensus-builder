// Exercises Tripoli's historical Parcel-only GlobalID contract in both production factories.
import test from 'node:test';
import assert from 'node:assert/strict';
import descriptor from './fixtures/lb-tripoli-fair-descriptor.json' with { type: 'json' };
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const bounds = [35.819, 34.438, 35.821, 34.440];
const guids = ['{C528F9A7-043F-4AFB-97EE-166C13BF2D89}', '{ECDE2E69-50BD-45C6-BB9E-1DC56582859D}'];
const ids = guids.map(value => descriptor.idPrefix + value);
const absentId = descriptor.idPrefix + '{00000000-0000-0000-0000-000000000000}';

function provider({ incompleteManifest = false, truncated = false, wrongType = false } = {}) {
    // Synthetic overlapping versions and a hole exercise preservation without retaining more research polygons.
    const geometry = { type: 'Polygon', coordinates: [
        [[35.8191, 34.4381], [35.8209, 34.4381], [35.8209, 34.4399], [35.8191, 34.4399], [35.8191, 34.4381]],
        [[35.8193, 34.4383], [35.8193, 34.4385], [35.8195, 34.4385], [35.8195, 34.4383], [35.8193, 34.4383]]
    ] };
    const rows = guids.map((globalid, i) => ({ type: 'Feature',
        properties: { objectid: 2087 + i, globalid, type: wrongType ? 'Plan' : 'Parcel' },
        geometry: structuredClone(geometry) }));
    const calls = [];
    const fetchImpl = async (input, init = {}) => {
        const url = new URL(input);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        const params = new URLSearchParams(init.body || url.search);
        calls.push(params);
        const where = params.get('where');
        assert.match(where, /type = 'Parcel'/);
        // No invented historical validity predicate; GUID braces are part of the native value.
        assert.doesNotMatch(where, /firstyear|lastyear|firstdate|lastdate/);
        const requested = [...where.matchAll(/'(\{[0-9A-F-]{36}\})'/g)].map(match => match[1]);
        if (where.includes('globalid')) {
            assert.ok(requested.length > 0);
            assert.match(where, /globalid IN \(/);
        }
        const selected = requested.length ? rows.filter(row => requested.includes(row.properties.globalid)) : rows;
        let payload;
        if (params.get('returnCountOnly') === 'true' || params.get('returnIdsOnly') === 'true') {
            assert.equal(params.get('outFields'), 'objectid');
            assert.equal(params.get('returnGeometry'), 'false');
            payload = params.get('returnCountOnly') === 'true' ? { count: selected.length } : {
                objectIdFieldName: 'objectid', objectIds: selected.length
                    ? selected.slice(incompleteManifest ? 1 : 0).map(row => row.properties.objectid) : null
            };
        } else {
            assert.equal(params.get('outFields'), 'objectid,globalid,type');
            assert.equal(params.get('returnGeometry'), 'true');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            for (const key of ['geometryPrecision', 'maxAllowableOffset', 'quantizationParameters', 'resultOffset']) {
                assert.equal(params.has(key), false);
            }
            const objects = params.get('objectIds').split(',').map(Number);
            payload = { type: 'FeatureCollection', features: rows.filter(row => objects.includes(row.properties.objectid)),
                exceededTransferLimit: truncated };
        }
        return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' } });
    };
    return { rows, calls, fetchImpl };
}

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${runtime}: Tripoli exact GlobalIDs survive independent reads and reassigned transport OIDs`, async () => {
        const { rows, calls, fetchImpl } = provider();
        const first = await factory(descriptor, { fetchImpl }).queryIds(ids);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(first.features.map(row => row.id), ids);
        assert.deepEqual(first.features.map(row => row.geometry), rows.map(row => row.geometry));
        rows.forEach(row => { row.properties.objectid += 10000; });
        const second = await factory(descriptor, { fetchImpl }).queryIds(ids);
        assert.equal(second.complete, true);
        assert.deepEqual(second.absentIds, []);
        assert.deepEqual(second.features.map(row => [row.id, row.geometry]), first.features.map(row => [row.id, row.geometry]));
        assert.deepEqual(second.features.map(row => row.properties.sourceParcelId), guids);
        assert.ok(calls.some(params => params.get('objectIds') === '12087,12088'));
    });

    test(`${runtime}: Tripoli pages object manifests and keeps overlapping historical outlines and holes`, async () => {
        const { rows, calls, fetchImpl } = provider();
        // Force two pages through the production manifest path using a smaller provider limit.
        const result = await factory({ ...descriptor, pageSize: 1 }, { fetchImpl }).queryBounds(bounds);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features.map(row => row.id), ids);
        assert.deepEqual(result.features.map(row => row.geometry), rows.map(row => row.geometry));
        for (const params of calls.slice(0, 2)) {
            assert.equal(params.get('geometry'), bounds.join(','));
            assert.equal(params.get('inSR'), '4326');
            assert.equal(params.get('spatialRel'), 'esriSpatialRelIntersects');
        }
        assert.deepEqual(calls.filter(params => params.has('objectIds')).map(params => params.get('objectIds')), ['2087', '2088']);
    });

    test(`${runtime}: Tripoli rejects incomplete manifests, truncated geometry and non-Parcel rows`, async () => {
        for (const [options, message] of [
            [{ incompleteManifest: true }, /incomplete or invalid object-ID list/],
            [{ truncated: true }, /incomplete object-ID paging/],
            [{ wrongType: true }, /outside the configured ground status/]
        ]) {
            await assert.rejects(factory(descriptor, provider(options)).queryIds(ids), message);
        }
    });

    test(`${runtime}: Tripoli proves exact absence and rejects malformed IDs before fetching`, async () => {
        const { calls, fetchImpl } = provider();
        const source = factory(descriptor, { fetchImpl });
        const result = await source.queryIds([absentId]);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features, []);
        assert.deepEqual(result.absentIds, [absentId]);
        const before = calls.length;
        for (const badId of ['OTHER-' + guids[0], descriptor.idPrefix + guids[0].slice(1, -1), descriptor.idPrefix + "x') OR 1=1--"]) {
            await assert.rejects(source.queryIds([badId]), /Invalid parcel ID|different source/);
        }
        assert.equal(calls.length, before);
    });
}
