// Exercises the municipal plusvalia contract with synthetic geometry through both runtime factories.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'co-manizales-alcaldia-predios-plusvalia', adapter: 'arcgis',
    endpoint: 'https://services6.arcgis.com/PtpS85InlUyG2Gqs/arcgis/rest/services/Predios_con_Efecto_de_Plusval%C3%ADa/FeatureServer/0',
    idField: 'FICHA_NUEV', idType: 'string', idPattern: '^[0-9]{1,254}$', objectIdField: 'FID',
    idPrefix: 'CO-MANIZALES-PLUSVALIA-', outFields: ['FID', 'FICHA_NUEV'],
    pageSize: 100, maxFeatures: 2000, maxBboxKm2: 25, maxResponseBytes: 16777216
};
const keys = ['1000000140386000000000', '1000000140380000000000'];
const ids = keys.map(key => descriptor.idPrefix + key);
const shell = [[-75.473, 5.053], [-75.472, 5.053], [-75.472, 5.054], [-75.473, 5.054], [-75.473, 5.053]];
const hole = [[-75.4728, 5.0532], [-75.4728, 5.0534], [-75.4726, 5.0534], [-75.4726, 5.0532], [-75.4728, 5.0532]];
const geometries = [
    { type: 'Polygon', coordinates: [shell, hole] },
    { type: 'MultiPolygon', coordinates: [[shell.map(([x, y]) => [x + 0.002, y])]] }
];
const rows = keys.map((key, index) => ({ type: 'Feature', id: index + 1,
    properties: { FID: index + 1, FICHA_NUEV: key }, geometry: geometries[index] }));

function provider() {
    const calls = [];
    return { calls, fetchImpl: async (input, options = {}) => {
        const url = new URL(input), query = new URLSearchParams(options.body || url.search);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        assert.equal(query.get('outFields'), 'FID,FICHA_NUEV');
        assert.equal(query.get('returnGeometry'), 'true');
        assert.equal(query.get('outSR'), '4326');
        assert.equal(query.get('f'), 'geojson');
        for (const field of ['geometryPrecision', 'maxAllowableOffset', 'quantizationParameters', 'token']) {
            assert.equal(query.has(field), false);
        }
        calls.push(query);
        const where = query.get('where');
        const selected = where === '1=1' ? rows : rows.filter(row => where.includes("'" + row.properties.FICHA_NUEV + "'"));
        const offset = Number(query.get('resultOffset')), size = Number(query.get('resultRecordCount'));
        return Response.json({ type: 'FeatureCollection', features: selected.slice(offset, offset + size),
            exceededTransferLimit: offset + size < selected.length });
    } };
}

for (const [name, factory] of Object.entries({ backend: createParcelSource, browser: browserParcelFactories.arcgis })) {
    test(`${name}: Manizales exact reads retain long native string IDs and full geometry`, async () => {
        const upstream = provider(), source = factory(descriptor, upstream);
        const first = await source.queryIds(ids), second = await source.queryIds(ids);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(first.features.map(feature => feature.id), ids);
        assert.deepEqual(second, first);
        first.features.forEach((feature, index) => {
            assert.equal(feature.properties.sourceParcelId, keys[index]);
            assert.equal(feature.properties.sourceId, descriptor.id);
            assert.deepEqual(feature.geometry, geometries[index]);
            assert.deepEqual(feature.properties.sourceProperties, rows[index].properties);
        });
        assert.equal(upstream.calls.length, 2);
        assert.ok(upstream.calls.every(query => query.get('where') === `FICHA_NUEV IN ('${keys[0]}','${keys[1]}')`));
    });

    test(`${name}: Manizales bbox paging preserves holes and disconnected polygons`, async () => {
        const upstream = provider(), source = factory({ ...descriptor, pageSize: 1 }, upstream);
        const result = await source.queryBounds([-75.474, 5.052, -75.469, 5.055]);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features.map(feature => feature.geometry), geometries);
        assert.deepEqual(upstream.calls.map(query => query.get('resultOffset')), ['0', '1']);
        assert.ok(upstream.calls.every(query => query.get('inSR') === '4326'));
    });

    test(`${name}: Manizales rejects foreign or malformed IDs before a provider request`, async () => {
        const upstream = provider(), source = factory(descriptor, upstream);
        for (const id of ['OTHER-123', descriptor.idPrefix + "1' OR 1=1", descriptor.idPrefix]) {
            await assert.rejects(source.queryIds([id]), error => error.status === 400);
        }
        assert.equal(upstream.calls.length, 0);
    });
}
