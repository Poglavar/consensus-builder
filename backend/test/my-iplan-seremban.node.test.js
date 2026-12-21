// Exercise Seremban's UPI identity and count-checked OID transport in both production runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'my-planmalaysia-iplan-lot-negeri-sembilan', adapter: 'arcgis',
    endpoint: 'https://scharms.planmalaysia.gov.my/arcgis/rest/services/iPLAN/LOT_05/MapServer/0',
    idField: 'UPI', objectIdField: 'OBJECTID', idType: 'string', idPattern: '^[0-9A-Za-z]+$',
    idPrefix: 'MY-IPLAN-NS-UPI-', outFields: ['OBJECTID', 'UPI'], queryFormat: 'geojson',
    boundsQueryMode: 'object-ids', idsQueryMode: 'object-ids', pageSize: 1,
    maxFeatures: 10000, maxBboxKm2: 25
};
// Synthetic shapes test preservation of holes and disconnected components, not source coverage.
const ring = (x, y, size) => [[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]];
const rows = [
    { type: 'Feature', properties: { OBJECTID: 245, UPI: '05054000020047' },
        geometry: { type: 'Polygon', coordinates: [ring(101.958, 2.706, 0.001), ring(101.9582, 2.7062, 0.0001).reverse()] } },
    { type: 'Feature', properties: { OBJECTID: 246, UPI: '0505400006316' },
        geometry: { type: 'MultiPolygon', coordinates: [[ring(101.959, 2.706, 0.0001)], [ring(101.9593, 2.706, 0.0001)]] } }
];
const ids = rows.map(row => descriptor.idPrefix + row.properties.UPI);
const absentId = descriptor.idPrefix + '0505400009999999';
const bounds = [101.958, 2.706, 101.960, 2.708];

function provider(create, { count = rows.length, manifest = [245, 246], features = rows, truncated = false } = {}) {
    const calls = [];
    const source = create(descriptor, { fetchImpl: async input => {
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
        return { ok: true, status: 200, json: async () => structuredClone(body) };
    } });
    return { source, calls };
}

for (const [runtime, create] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${runtime}: Seremban exact UPI reads preserve zeros, holes and all components on repeat`, async () => {
        const { source, calls } = provider(create);
        const first = await source.queryIds([...ids, absentId]);
        const second = await source.queryIds([...ids, absentId]);
        assert.equal(first.complete, true);
        assert.deepEqual(first.features.map(feature => feature.id), ids);
        assert.deepEqual(first.features.map(feature => feature.properties.sourceParcelId), rows.map(row => row.properties.UPI));
        assert.deepEqual(first.features.map(feature => feature.geometry), rows.map(row => row.geometry));
        assert.deepEqual(first.absentIds, [absentId]);
        assert.deepEqual(second, first);
        assert.equal(calls[0].get('where'), "UPI IN ('05054000020047','0505400006316','0505400009999999')");
        assert.equal(calls.filter(params => params.has('objectIds')).length, 4);
    });

    test(`${runtime}: Seremban bounds use longitude/latitude and count-checked manifest paging`, async () => {
        const { source, calls } = provider(create);
        const result = await source.queryBounds(bounds);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features.map(feature => feature.id), ids);
        assert.deepEqual(result.features.map(feature => feature.geometry), rows.map(row => row.geometry));
        for (const params of calls.slice(0, 2)) {
            assert.equal(params.get('geometry'), bounds.join(','));
            assert.equal(params.get('geometryType'), 'esriGeometryEnvelope');
            assert.equal(params.get('inSR'), '4326');
        }
        assert.deepEqual(calls.slice(2).map(params => params.get('objectIds')), ['245', '246']);
    });

    test(`${runtime}: Seremban rejects incomplete manifests before downloading shapes`, async () => {
        const { source, calls } = provider(create, { manifest: [245] });
        await assert.rejects(source.queryBounds(bounds), /incomplete or invalid object-ID list/);
        assert.equal(calls.length, 2);
    });

    test(`${runtime}: Seremban never reports truncated or missing OID geometry as complete`, async () => {
        for (const options of [{ truncated: true }, { features: rows.slice(1) }]) {
            await assert.rejects(provider(create, options).source.queryIds(ids), /incomplete object-ID paging/);
        }
    });

    test(`${runtime}: Seremban exact reads reject a different native UPI instead of proving absence`, async () => {
        const features = structuredClone(rows);
        features[0].properties.UPI = '05054000023888';
        await assert.rejects(provider(create, { features }).source.queryIds(ids), /unexpected parcels/);
    });
}
