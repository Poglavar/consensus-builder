// Verify Kuantan's production UPI identity, safe queries and complete OID paging in both runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = JSON.parse(readFileSync(new URL('./fixtures/my-iplan-pahang-descriptor.json', import.meta.url)));
// Synthetic geometry exercises holes and disconnected parts; it is not source coverage evidence.
const ring = (x, y, size) => [[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]];
const rows = [
    { type: 'Feature', properties: { OBJECTID: 196155, UPI: '06044103115991' },
        geometry: { type: 'Polygon', coordinates: [ring(103.305, 3.812, 0.001), ring(103.3052, 3.8122, 0.0001).reverse()] } },
    { type: 'Feature', properties: { OBJECTID: 196156, UPI: '06044103115992' },
        geometry: { type: 'MultiPolygon', coordinates: [[ring(103.307, 3.812, 0.0001)], [ring(103.3073, 3.812, 0.0001)]] } }
];
const ids = rows.map(row => descriptor.idPrefix + row.properties.UPI);
const absentId = descriptor.idPrefix + '06044103199999';
const bounds = [103.305, 3.812, 103.308, 3.814];

function provider(create, { count = 2, manifest = [196155, 196156], features = rows, truncated = false } = {}) {
    const calls = [];
    const source = create({ ...descriptor, pageSize: 1 }, { fetchImpl: async input => {
        const url = new URL(input), params = url.searchParams;
        calls.push(params);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        assert.equal(params.has('resultOffset'), false);
        assert.equal(params.has('geometryPrecision'), false);
        let body;
        if (params.get('returnCountOnly') === 'true') body = { count };
        else if (params.get('returnIdsOnly') === 'true') body = { objectIdFieldName: 'OBJECTID', objectIds: manifest };
        else {
            assert.equal(params.get('outFields'), 'OBJECTID,UPI');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('returnGeometry'), 'true');
            const selected = params.get('objectIds').split(',').map(Number);
            body = { type: 'FeatureCollection', features: features.filter(row => selected.includes(row.properties.OBJECTID)),
                exceededTransferLimit: truncated };
        }
        return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
    } });
    return { source, calls };
}

for (const [runtime, create] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${runtime}: Pahang repeat exact UPI reads preserve leading zeros and all geometry`, async () => {
        const { source, calls } = provider(create);
        const first = await source.queryIds([...ids, absentId]);
        const second = await source.queryIds([...ids, absentId]);
        assert.equal(first.complete, true);
        assert.deepEqual(first.features.map(row => row.id), ids);
        assert.deepEqual(first.features.map(row => row.properties.sourceParcelId), rows.map(row => row.properties.UPI));
        assert.deepEqual(first.features.map(row => row.geometry), rows.map(row => row.geometry));
        assert.deepEqual(first.absentIds, [absentId]);
        assert.deepEqual(second, first);
        assert.equal(calls[0].get('where'), "UPI IN ('06044103115991','06044103115992','06044103199999')");
        assert.equal(calls.filter(params => params.has('objectIds')).length, 4);
    });

    test(`${runtime}: Pahang bounds use lon/lat and fetch every manifest page`, async () => {
        const { source, calls } = provider(create);
        const result = await source.queryBounds(bounds);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features.map(row => row.id), ids);
        assert.deepEqual(result.features.map(row => row.geometry), rows.map(row => row.geometry));
        for (const params of calls.slice(0, 2)) {
            assert.equal(params.get('geometry'), bounds.join(','));
            assert.equal(params.get('geometryType'), 'esriGeometryEnvelope');
            assert.equal(params.get('inSR'), '4326');
        }
        assert.deepEqual(calls.slice(2).map(params => params.get('objectIds')), ['196155', '196156']);
    });

    test(`${runtime}: Pahang count/manifest disagreement cannot prove completeness`, async () => {
        const { source, calls } = provider(create, { manifest: [196155] });
        await assert.rejects(source.queryIds(ids), /incomplete or invalid object-ID list/);
        assert.equal(calls.length, 2);
    });

    test(`${runtime}: Pahang truncated or missing geometry cannot prove absence`, async () => {
        for (const options of [{ truncated: true }, { features: rows.slice(1) }]) {
            await assert.rejects(provider(create, options).source.queryIds(ids), /incomplete object-ID paging/);
        }
    });

    test(`${runtime}: Pahang rejects unexpected native UPI from an exact read`, async () => {
        const features = structuredClone(rows);
        features[0].properties.UPI = '06044103188888';
        await assert.rejects(provider(create, { features }).source.queryIds(ids), /unexpected parcels/);
    });
}
