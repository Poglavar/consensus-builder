// Exercises Tucson's ADWR native parcel identity and bounded retrieval in both production runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'us-az-adwr-pima-parcels', adapter: 'arcgis',
    endpoint: 'https://services.arcgis.com/C34zQ7veRS0V1t04/arcgis/rest/services/Parcels/FeatureServer/10',
    idField: 'ID', idType: 'string', idPattern: '^PM[A-Za-z0-9]{1,18}$',
    objectIdField: 'OBJECTID', idPrefix: 'US-AZ-PIMA-', outFields: ['OBJECTID', 'ID'],
    boundsQueryMode: 'object-ids', idsQueryMode: 'object-ids', pageSize: 2000,
    maxFeatures: 10000, maxBboxKm2: 25, maxResponseBytes: 16777216,
    timeoutMs: 45000, maxConcurrentQueries: 2
};
const parcelId = descriptor.idPrefix + 'PM12604144A';
const bounds = [-110.8997, 32.2340, -110.8990, 32.2344];

function provider(factory, { incompleteManifest = false, truncated = false } = {}) {
    // Synthetic polygons cover holes and multipart outlines without copying research geometry.
    const shell = [[-110.8996, 32.2341], [-110.8992, 32.2341], [-110.8992, 32.2343],
        [-110.8996, 32.2343], [-110.8996, 32.2341]];
    const hole = [[-110.8995, 32.23415], [-110.8995, 32.2342], [-110.8994, 32.2342],
        [-110.8994, 32.23415], [-110.8995, 32.23415]];
    const other = shell.map(([x, y]) => [x + 0.001, y]);
    const rows = [
        { type: 'Feature', properties: { OBJECTID: 7, ID: 'PM12604144A' },
            geometry: { type: 'Polygon', coordinates: [shell, hole] } },
        { type: 'Feature', properties: { OBJECTID: 9, ID: 'PM00000001B' },
            geometry: { type: 'MultiPolygon', coordinates: [[other], [other.map(([x, y]) => [x + 0.001, y])]] } }
    ];
    const calls = [];
    const fetchImpl = async (input, init = {}) => {
        const url = new URL(input);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        const params = new URLSearchParams(init.body || url.search);
        calls.push(params);
        assert.ok(['OBJECTID', 'OBJECTID,ID'].includes(params.get('outFields')));
        const keys = [...params.get('where').matchAll(/'(PM[A-Za-z0-9]+)'/g)].map(match => match[1]);
        const selected = keys.length ? rows.filter(row => keys.includes(row.properties.ID)) : rows;
        let payload;
        if (params.get('returnCountOnly') === 'true') payload = { count: selected.length };
        else if (params.get('returnIdsOnly') === 'true') payload = {
            objectIdFieldName: 'OBJECTID',
            objectIds: selected.slice(incompleteManifest ? 1 : 0).map(row => row.properties.OBJECTID)
        };
        else {
            assert.equal(params.get('outFields'), 'OBJECTID,ID');
            assert.equal(params.get('returnGeometry'), 'true');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            for (const field of ['geometryPrecision', 'maxAllowableOffset', 'quantizationParameters', 'resultOffset']) {
                assert.equal(params.has(field), false);
            }
            const objects = params.get('objectIds').split(',').map(Number);
            payload = { type: 'FeatureCollection',
                features: rows.filter(row => objects.includes(row.properties.OBJECTID)),
                exceededTransferLimit: truncated };
        }
        return new Response(JSON.stringify(payload), { status: 200 });
    };
    // A one-row page forces the same manifest batching used at the provider's 2000-row limit.
    const fresh = () => factory({ ...descriptor, pageSize: 1 }, { fetchImpl });
    return { rows, calls, fresh };
}

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${runtime}: Pima exact native IDs and complete geometry survive independent reads and OID reassignment`, async () => {
        const { rows, calls, fresh } = provider(factory);
        const first = await fresh().queryIds([parcelId]);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(first.features.map(row => row.id), [parcelId]);
        assert.deepEqual(first.features[0].geometry, rows[0].geometry);
        assert.equal(first.features[0].properties.sourceParcelId, 'PM12604144A');
        assert.deepEqual(first.features[0].properties.sourceProperties, { OBJECTID: 7, ID: 'PM12604144A' });
        rows[0].properties.OBJECTID = 7007;
        const repeated = await fresh().queryIds([parcelId]);
        assert.deepEqual(repeated.features.map(row => [row.id, row.geometry]),
            first.features.map(row => [row.id, row.geometry]));
        assert.deepEqual(repeated.absentIds, []);
        assert.equal(calls[0].get('where'), "ID IN ('PM12604144A')");
        assert.ok(calls.some(params => params.get('objectIds') === '7007'));
    });

    test(`${runtime}: Pima bounded reads reconcile counts, page manifests and preserve multipart polygons`, async () => {
        const { rows, calls, fresh } = provider(factory);
        const result = await fresh().queryBounds(bounds);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features.map(row => row.id), rows.map(row => descriptor.idPrefix + row.properties.ID));
        assert.deepEqual(result.features.map(row => row.geometry), rows.map(row => row.geometry));
        assert.equal(calls[0].get('geometry'), bounds.join(','));
        assert.equal(calls[0].get('inSR'), '4326');
        assert.equal(calls[0].get('spatialRel'), 'esriSpatialRelIntersects');
        assert.deepEqual(calls.filter(params => params.has('objectIds')).map(params => params.get('objectIds')), ['7', '9']);
    });

    test(`${runtime}: Pima incomplete manifests and truncated geometry fail rather than certify absence`, async () => {
        await assert.rejects(provider(factory, { incompleteManifest: true }).fresh().queryIds([parcelId]), /object-ID list/);
        await assert.rejects(provider(factory, { truncated: true }).fresh().queryBounds(bounds), /incomplete object-ID paging/);
    });

    test(`${runtime}: Pima conflicting outlines under one native ID fail without choosing or repairing geometry`, async () => {
        const { rows, fresh } = provider(factory);
        rows[1].properties.ID = rows[0].properties.ID;
        await assert.rejects(fresh().queryIds([parcelId]), /conflicting geometry/);
    });

    test(`${runtime}: Pima explicit absence requires a successful empty manifest and invalid IDs never reach the provider`, async () => {
        const { calls, fresh } = provider(factory);
        const missingId = descriptor.idPrefix + 'PM00000000Z';
        const result = await fresh().queryIds([missingId]);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features, []);
        assert.deepEqual(result.absentIds, [missingId]);
        const before = calls.length;
        for (const id of ['OTHER-PM12604144A', descriptor.idPrefix + '12604144A', descriptor.idPrefix + "PM1' OR 1=1"]) {
            await assert.rejects(fresh().queryIds([id]), /different source|Invalid parcel ID/);
        }
        assert.equal(calls.length, before);
    });
}
