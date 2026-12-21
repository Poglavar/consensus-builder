// Exercises Tarrant's production backend/browser factories without retaining extra source polygons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'us-tx-tarrant-tad-parcels', adapter: 'arcgis',
    endpoint: 'https://mapit.tarrantcounty.com/arcgis/rest/services/Dynamic/TADParcels/FeatureServer/0',
    idField: 'OBJECTID', objectIdField: 'OBJECTID', idPrefix: 'US-TX-TARRANT-TAD-OBJECTID-',
    outFields: ['OBJECTID'], boundsQueryMode: 'object-ids', idsQueryMode: 'object-ids',
    queryFormat: 'geojson', pageSize: 500, idBatchSize: 80, maxFeatures: 5000,
    maxBboxKm2: 25, maxResponseBytes: 16777216, timeoutMs: 45000,
    cityIds: ['north_richland_hills'], metricSrid: 32614
};
const bounds = [-97.205, 32.855, -97.195, 32.865];
// All outlines below are synthetic, including deliberately identical parcels under different OIDs.
const shell = [[-97.2, 32.86], [-97.199, 32.86], [-97.199, 32.861], [-97.2, 32.861], [-97.2, 32.86]];
const hole = [[-97.1998, 32.8602], [-97.1998, 32.8604], [-97.1996, 32.8604], [-97.1996, 32.8602], [-97.1998, 32.8602]];
const geometries = [
    { type: 'Polygon', coordinates: [shell] },
    { type: 'Polygon', coordinates: [shell] },
    { type: 'MultiPolygon', coordinates: [[shell, hole], [shell.map(([x, y]) => [x + 0.002, y])]] }
];
const rows = [7239, 11895, 15191].map((OBJECTID, index) => ({
    type: 'Feature', properties: { OBJECTID }, geometry: geometries[index]
}));
const ids = rows.map(row => descriptor.idPrefix + row.properties.OBJECTID);

function provider(factory, fault = null) {
    const calls = [];
    const fetchImpl = async (input, init = {}) => {
        const url = new URL(input), params = new URLSearchParams(init.body || url.search);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        assert.equal(params.get('outFields'), 'OBJECTID');
        calls.push(params);
        let selected = rows;
        const where = params.get('where');
        if (where !== '1=1') {
            assert.match(where, /^OBJECTID IN \(\d+(,\d+)*\)$/);
            const wanted = where.slice(where.indexOf('(') + 1, -1).split(',').map(Number);
            selected = rows.filter(row => wanted.includes(row.properties.OBJECTID));
        }
        let payload;
        if (params.get('returnCountOnly') === 'true') payload = { count: selected.length };
        else if (params.get('returnIdsOnly') === 'true') payload = {
            objectIdFieldName: 'OBJECTID',
            objectIds: selected.slice(fault === 'manifest' ? 1 : 0).map(row => row.properties.OBJECTID)
        };
        else {
            assert.equal(params.get('returnGeometry'), 'true');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            for (const field of ['geometryPrecision', 'maxAllowableOffset', 'quantizationParameters', 'resultOffset']) {
                assert.equal(params.has(field), false);
            }
            const wanted = params.get('objectIds').split(',').map(Number);
            assert.ok(wanted.length <= 2);
            payload = { type: 'FeatureCollection',
                features: rows.filter(row => wanted.includes(row.properties.OBJECTID)).slice(fault === 'missing-row' ? 1 : 0),
                exceededTransferLimit: fault === 'transfer-limit' };
        }
        return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' } });
    };
    // Small pages force the same complete OID paging path used by the production descriptor.
    return { calls, source: factory({ ...descriptor, pageSize: 2 }, { fetchImpl }) };
}

for (const [name, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`Tarrant ${name} factory preserves native IDs, overlaps and full geometry across bounds/exact reads`, async () => {
        const { source, calls } = provider(factory);
        const bounded = await source.queryBounds(bounds);
        assert.equal(bounded.complete, true);
        assert.equal(bounded.returnsWGS84, true);
        assert.equal(calls.length, 4);
        assert.equal(calls[0].get('geometry'), bounds.join(','));
        assert.equal(calls[0].get('inSR'), '4326');
        assert.equal(calls[0].get('spatialRel'), 'esriSpatialRelIntersects');
        const first = await source.queryIds(ids);
        const repeat = await source.queryIds(ids);
        for (const result of [bounded, first, repeat]) {
            assert.equal(result.complete, true);
            assert.equal(result.sourceId, descriptor.id);
            assert.deepEqual(result.features.map(row => row.id), ids);
            for (let index = 0; index < rows.length; index++) {
                assert.deepEqual(result.features[index].geometry, rows[index].geometry);
                assert.deepEqual(result.features[index].properties.sourceProperties, rows[index].properties);
                assert.equal(result.features[index].properties.sourceParcelId, String(rows[index].properties.OBJECTID));
            }
        }
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(repeat, first);
        assert.equal(calls.length, 12);
        const absent = await source.queryIds([descriptor.idPrefix + '999999999']);
        assert.deepEqual(absent.features, []);
        assert.deepEqual(absent.absentIds, [descriptor.idPrefix + '999999999']);
    });
}

for (const [fault, message] of [
    ['manifest', /object-ID list/],
    ['missing-row', /incomplete object-ID paging/],
    ['transfer-limit', /incomplete object-ID paging/]
]) {
    test(`Tarrant ${fault} response cannot become a complete parcel result`, async () => {
        await assert.rejects(provider(createParcelSource, fault).source.queryBounds(bounds), message);
        await assert.rejects(provider(createParcelSource, fault).source.queryIds(ids), message);
    });
}

test('Tarrant rejects foreign IDs, unsafe predicates and oversized bounds before fetching', async () => {
    const { source, calls } = provider(createParcelSource);
    for (const id of ['OTHER-7239', descriptor.idPrefix + '1 OR 1=1', descriptor.idPrefix + '07239']) {
        await assert.rejects(source.queryIds([id]), /different source|Invalid parcel ID/);
    }
    await assert.rejects(source.queryBounds([-98, 32, -97, 33]));
    assert.equal(calls.length, 0);
});

test('Tarrant enforces actual streamed bytes rather than trusting Content-Length', async () => {
    const source = createParcelSource({ ...descriptor, maxResponseBytes: 32 }, {
        fetchImpl: async () => new Response(' '.repeat(33), { headers: { 'Content-Length': '1' } })
    });
    await assert.rejects(source.queryIds([ids[0]]), /response exceeds the byte limit/);
});
