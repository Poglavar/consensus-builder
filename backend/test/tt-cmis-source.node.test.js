// Exercise CMIS UPIN identity, safe requests and unchanged polygons through both runtime factories.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = JSON.parse(readFileSync(new URL('./fixtures/tt-cmis-descriptor.json', import.meta.url)));
const id = descriptor.idPrefix + 'TD00228261';
// Synthetic geometry avoids retaining another copy of the live research sample.
const geometry = { type: 'Polygon', coordinates: [[
    [-61.442, 10.657], [-61.441, 10.657], [-61.441, 10.658], [-61.442, 10.657]
]] };

function provider(factory) {
    const rows = [{ type: 'Feature', properties: { objectid: 20, upin: 'TD00228261' }, geometry }];
    const requests = [];
    const fetchImpl = async (input, init = {}) => {
        const url = new URL(input), params = new URLSearchParams(init.body || url.search);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        requests.push(params);
        assert.equal(params.has('token'), false);
        const keys = [...params.get('where').matchAll(/'([^']+)'/g)].map(match => match[1]);
        const selected = keys.length ? rows.filter(row => keys.includes(row.properties.upin)) : rows;
        let payload;
        if (params.get('returnCountOnly') === 'true') payload = { count: selected.length };
        else if (params.get('returnIdsOnly') === 'true') payload = {
            objectIdFieldName: 'objectid', objectIds: selected.map(row => row.properties.objectid)
        };
        else {
            assert.equal(params.get('outFields'), 'objectid,upin');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            for (const name of ['maxAllowableOffset', 'geometryPrecision', 'quantizationParameters']) {
                assert.equal(params.has(name), false);
            }
            const objects = params.get('objectIds').split(',').map(Number);
            payload = { type: 'FeatureCollection', features: rows.filter(row => objects.includes(row.properties.objectid)) };
        }
        return new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    return { source: factory(descriptor, { fetchImpl }), requests, rows };
}

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${runtime}: UPIN identity survives server object-ID reassignment with unchanged polygons`, async () => {
        const { source, rows } = provider(factory);
        const first = await source.queryIds([id]);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.equal(first.features[0].id, id);
        assert.equal(first.features[0].properties.sourceParcelId, 'TD00228261');
        assert.deepEqual(first.features[0].geometry, geometry);
        rows[0].properties.objectid = 999;
        const second = await source.queryIds([id]);
        assert.equal(second.complete, true);
        assert.equal(second.features[0].id, id);
        assert.deepEqual(second.features[0].geometry, geometry);
    });

    test(`${runtime}: bounds use WGS84 intersection and count-checked complete ID manifests`, async () => {
        const { source, requests } = provider(factory);
        const bbox = [-61.442, 10.657, -61.441, 10.658];
        const result = await source.queryBounds(bbox);
        assert.equal(result.complete, true);
        assert.equal(result.features[0].id, id);
        assert.deepEqual(result.features[0].geometry, geometry);
        assert.equal(requests[0].get('inSR'), '4326');
        assert.equal(requests[0].get('geometry'), bbox.join(','));
        assert.equal(requests[0].get('spatialRel'), 'esriSpatialRelIntersects');
        assert.equal(requests.filter(request => request.get('returnCountOnly') === 'true').length, 1);
        assert.equal(requests.filter(request => request.get('returnIdsOnly') === 'true').length, 1);
    });

    test(`${runtime}: conflicting rows for a UPIN fail without choosing or repairing geometry`, async () => {
        const { source, rows } = provider(factory);
        const other = structuredClone(rows[0]);
        other.properties.objectid = 21;
        other.geometry.coordinates[0][1][0] += 0.00001;
        rows.push(other);
        await assert.rejects(source.queryIds([id]), /conflicting geometry/);
    });
}
