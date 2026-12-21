// Exercise Villavicencio's string cadastral identities through both production factories.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'co-villavicencio-municipal-u-terreno-arcgis', adapter: 'arcgis',
    endpoint: 'https://services7.arcgis.com/c0V1cyhKZwmv8Gtf/ArcGIS/rest/services/U_TERRENO/FeatureServer/1',
    idField: 'CODIGO', idType: 'string', idPattern: '^[0-9]{30}$',
    objectIdField: 'OBJECTID', idPrefix: 'CO-VILLAVICENCIO-',
    parcelNumberField: 'CODIGO', outFields: ['OBJECTID', 'CODIGO'],
    pageSize: 1, maxFeatures: 10, maxBboxKm2: 25, maxResponseBytes: 16777216
};
const codes = ['500010104000002680001000000000', '500010104000008430001000000000'];
// Synthetic test geometry, never used as source proof or runtime data.
const rows = codes.map((CODIGO, index) => ({
    type: 'Feature', properties: { OBJECTID: index + 1, CODIGO },
    geometry: { type: 'Polygon', coordinates: [[[-73.626 + index / 1000, 4.135],
        [-73.6259 + index / 1000, 4.135], [-73.6259 + index / 1000, 4.1351],
        [-73.626 + index / 1000, 4.135]]] }
}));

for (const [name, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${name}: paginated bounds and exact reads preserve 30-digit CODIGO and geometry`, async () => {
        const calls = [];
        const source = factory(descriptor, { fetchImpl: async input => {
            const url = new URL(input), params = url.searchParams;
            calls.push(params);
            assert.equal(url.pathname, '/c0V1cyhKZwmv8Gtf/ArcGIS/rest/services/U_TERRENO/FeatureServer/1/query');
            assert.equal(params.get('outFields'), 'OBJECTID,CODIGO');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('returnGeometry'), 'true');
            const where = params.get('where');
            const selected = where === '1=1' ? rows : rows.filter(row => where.includes(`'${row.properties.CODIGO}'`));
            const offset = Number(params.get('resultOffset'));
            return new Response(JSON.stringify({ type: 'FeatureCollection', features: selected.slice(offset, offset + 1),
                exceededTransferLimit: offset + 1 < selected.length }), { status: 200 });
        } });
        const bounds = await source.queryBounds([-73.627, 4.134, -73.623, 4.137]);
        assert.equal(bounds.complete, true);
        assert.deepEqual(bounds.features.map(feature => feature.id), codes.map(code => descriptor.idPrefix + code));
        assert.deepEqual(bounds.features.map(feature => feature.geometry), rows.map(row => row.geometry));
        assert.deepEqual(calls.slice(0, 2).map(params => params.get('resultOffset')), ['0', '1']);
        assert.equal(calls[0].get('inSR'), '4326');
        const ids = codes.map(code => descriptor.idPrefix + code);
        const first = await source.queryIds(ids), second = await source.queryIds(ids);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(first.features, second.features);
        assert.deepEqual(first.features.map(feature => feature.properties.sourceParcelId), codes);
        assert.deepEqual(first.features.map(feature => feature.geometry), rows.map(row => row.geometry));
        const count = calls.length;
        await assert.rejects(source.queryIds([descriptor.idPrefix + "50001' OR 1=1"]));
        await assert.rejects(source.queryIds([descriptor.idPrefix + '50001010400000268000100000000']));
        assert.equal(calls.length, count, 'invalid native IDs must fail before any network request');
    });
}
