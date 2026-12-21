// Exercises Temuco's native UUID contract and complete polygon reads in both registered runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'cl-temuco-municipality-predios', adapter: 'arcgis',
    endpoint: 'https://services5.arcgis.com/eRZzgPfrzSdIBqJq/arcgis/rest/services/Predios/FeatureServer/2',
    idField: 'globalid', idType: 'string', idQueryBraces: true,
    idPattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
    objectIdField: 'OBJECTID', idPrefix: 'CL-TEMUCO-MUNICIPAL-PREDIOS-',
    outFields: ['OBJECTID', 'globalid'], queryFormat: 'geojson',
    boundsQueryMode: 'object-ids', idsQueryMode: 'object-ids',
    pageSize: 1, idBatchSize: 20, maxFeatures: 10000, maxBboxKm2: 25,
    maxResponseBytes: 16777216, metricSrid: 32718
};
const uuids = ['939e3b9e-826a-4bd3-8ed3-9e526eac71cb', '0666548a-70a3-4bae-b358-83bb0f29fada'];
const ids = uuids.map(uuid => descriptor.idPrefix + uuid);
const absentId = descriptor.idPrefix + '00000000-0000-0000-0000-000000000000';
const bounds = [-72.607, -38.739, -72.603, -38.735];

function provider(factory, { incomplete = false, missingGeometry = false, foreignKey = false } = {}) {
    // Synthetic polygons test hole/multipart preservation without retaining extra research samples.
    const shell = [[-72.6069, -38.7389], [-72.6061, -38.7389], [-72.6061, -38.7381],
        [-72.6069, -38.7381], [-72.6069, -38.7389]];
    const hole = [[-72.6067, -38.7387], [-72.6067, -38.7385], [-72.6065, -38.7385],
        [-72.6065, -38.7387], [-72.6067, -38.7387]];
    const other = shell.map(([x, y]) => [x + 0.002, y + 0.002]);
    const rows = uuids.map((uuid, index) => ({ type: 'Feature',
        properties: { OBJECTID: index + 100, globalid: `{${uuid}}` },
        geometry: index === 0 ? { type: 'Polygon', coordinates: [shell, hole] }
            : { type: 'MultiPolygon', coordinates: [[shell], [other]] }
    }));
    const calls = [];
    const fetchImpl = async (input, init = {}) => {
        const url = new URL(input), params = new URLSearchParams(init.body || url.search);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        calls.push(params);
        assert.equal(params.get('outFields'), params.get('returnGeometry') === 'true'
            ? 'OBJECTID,globalid' : 'OBJECTID');
        for (const name of ['geometryPrecision', 'maxAllowableOffset', 'quantizationParameters']) {
            assert.equal(params.has(name), false);
        }
        const keys = [...(params.get('where') || '').matchAll(/'\{([^}]+)\}'/g)].map(match => match[1]);
        const selected = keys.length ? rows.filter(row => keys.includes(row.properties.globalid.slice(1, -1))) : rows;
        let payload;
        if (params.get('returnCountOnly') === 'true') payload = { count: selected.length };
        else if (params.get('returnIdsOnly') === 'true') payload = {
            objectIdFieldName: 'OBJECTID', objectIds: selected.slice(incomplete ? 1 : 0).map(row => row.properties.OBJECTID)
        };
        else {
            assert.equal(params.get('f'), 'geojson');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('returnGeometry'), 'true');
            const objects = params.get('objectIds').split(',').map(Number);
            const features = structuredClone(rows.filter(row => objects.includes(row.properties.OBJECTID)));
            if (missingGeometry) features.length = 0;
            if (foreignKey && features.length) features[0].properties.globalid = '{00000000-0000-0000-0000-000000000001}';
            payload = { type: 'FeatureCollection', features };
        }
        return new Response(JSON.stringify(payload));
    };
    return { rows, calls, source: factory(descriptor, { fetchImpl }) };
}

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${runtime}: Temuco exact UUID reads survive transport OBJECTID reassignment`, async () => {
        const { rows, calls, source } = provider(factory);
        const first = await source.queryIds(ids);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(first.features.map(feature => feature.id), ids);
        for (let index = 0; index < rows.length; index++) {
            assert.deepEqual(first.features[index].geometry, rows[index].geometry);
            assert.equal(first.features[index].properties.sourceParcelId, uuids[index]);
            assert.deepEqual(Object.keys(first.features[index].properties.sourceProperties).sort(), ['OBJECTID', 'globalid']);
            rows[index].properties.OBJECTID += 1000;
        }
        const second = await source.queryIds(ids);
        assert.deepEqual(second.features.map(feature => [feature.id, feature.geometry]),
            first.features.map(feature => [feature.id, feature.geometry]));
        assert.equal(calls[0].get('where'), `globalid IN (${uuids.map(uuid => `'{${uuid}}'`).join(',')})`);
        assert.equal(calls.filter(params => params.has('objectIds')).length, 4);
    });

    test(`${runtime}: Temuco viewport reads fetch complete batches without clipping geometry`, async () => {
        const { rows, calls, source } = provider(factory);
        const result = await source.queryBounds(bounds);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features.map(feature => feature.geometry), rows.map(row => row.geometry));
        assert.deepEqual(result.features.map(feature => feature.id), ids);
        assert.equal(calls[0].get('geometry'), bounds.join(','));
        assert.equal(calls[0].get('geometryType'), 'esriGeometryEnvelope');
        assert.equal(calls[0].get('inSR'), '4326');
        assert.equal(calls[0].get('spatialRel'), 'esriSpatialRelIntersects');
        assert.equal(calls.filter(params => params.has('objectIds')).length, 2);
    });

    test(`${runtime}: incomplete Temuco manifests or geometry cannot become successful absence`, async () => {
        await assert.rejects(provider(factory, { incomplete: true }).source.queryIds(ids), /object-ID list/);
        await assert.rejects(provider(factory, { missingGeometry: true }).source.queryIds(ids), /incomplete object-ID paging/);
        await assert.rejects(provider(factory, { foreignKey: true }).source.queryIds([ids[0]]), /unexpected parcels/);
        const empty = await provider(factory).source.queryIds([absentId]);
        assert.equal(empty.complete, true);
        assert.deepEqual(empty.features, []);
        assert.deepEqual(empty.absentIds, [absentId]);
    });

    test(`${runtime}: malformed or foreign Temuco IDs fail before any provider request`, async () => {
        const { calls, source } = provider(factory);
        for (const id of ['OTHER-1', descriptor.idPrefix + "' OR 1=1", descriptor.idPrefix + `{${uuids[0]}}`]) {
            await assert.rejects(source.queryIds([id]), /different source|Invalid parcel ID/);
        }
        assert.equal(calls.length, 0);
    });
}
