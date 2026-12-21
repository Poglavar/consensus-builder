// Exercises Cusco's production ArcGIS factories without retaining additional research polygons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'pe-serfor-ocapas-midagri-predios-rurales-cusco', adapter: 'arcgis',
    endpoint: 'https://geo.serfor.gob.pe/geoservicios/rest/services/Visor/OCAPAS_MIDAGRI/MapServer/8',
    idField: 'OBJECTID', objectIdField: 'OBJECTID', idType: 'integer',
    idPrefix: 'serfor:ocapas_midagri:predios_rurales_cusco:OBJECTID:',
    outFields: ['OBJECTID'], queryFormat: 'geojson', pageSize: 500,
    maxFeatures: 10000, maxBboxKm2: 25, maxResponseBytes: 16777216,
    timeoutMs: 45000, maxConcurrentQueries: 1, countryCode: 'PE', metricSrid: 32719
};
const bounds = [-71.942, -13.512, -71.939, -13.508];
// Synthetic polygons test transport fidelity; live source proof stays in qualification evidence.
const rows = [480, 560, 610].map((OBJECTID, index) => {
    const x = -71.9418 + index * 0.0003;
    return { type: 'Feature', properties: { OBJECTID }, geometry: { type: 'Polygon',
        coordinates: [[[x, -13.511], [x + 0.0001, -13.511], [x + 0.0001, -13.5109],
            [x, -13.5109], [x, -13.511]]] } };
});
const ids = rows.map(row => descriptor.idPrefix + row.properties.OBJECTID);

function provider(factory, { repeatPage = false, failNextPage = false } = {}) {
    const calls = [];
    const source = factory(descriptor, { fetchImpl: async (input, init) => {
        const url = new URL(input), params = url.searchParams;
        calls.push(params);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        assert.equal(params.get('outFields'), 'OBJECTID');
        assert.equal(params.get('f'), 'geojson');
        assert.equal(params.get('returnGeometry'), 'true');
        assert.equal(params.get('outSR'), '4326');
        assert.equal(params.get('orderByFields'), 'OBJECTID');
        assert.equal(params.get('resultRecordCount'), '500');
        assert.equal(init.credentials, undefined);
        for (const key of ['geometryPrecision', 'maxAllowableOffset', 'quantizationParameters']) {
            assert.equal(params.has(key), false);
        }
        const exact = params.get('geometry') === null;
        if (exact) {
            assert.match(params.get('where'), /^OBJECTID IN \([0-9,]+\)$/);
        } else {
            assert.equal(params.get('where'), '1=1');
            assert.equal(params.get('geometry'), bounds.join(','));
            assert.equal(params.get('geometryType'), 'esriGeometryEnvelope');
            assert.equal(params.get('inSR'), '4326');
            assert.equal(params.get('spatialRel'), 'esriSpatialRelIntersects');
        }
        const offset = Number(params.get('resultOffset'));
        if (failNextPage && offset > 0) return new Response('Unavailable', { status: 503 });
        const nativeIds = exact ? params.get('where').match(/\d+/g).map(Number) : null;
        const selected = exact ? rows.filter(row => nativeIds.includes(row.properties.OBJECTID))
            : offset === 0 || repeatPage ? rows.slice(0, 1) : rows.slice(1);
        // SERFOR can mark even a short page truncated; row count must not override the flag.
        const exceededTransferLimit = !exact && offset === 0;
        return new Response(JSON.stringify({ type: 'FeatureCollection',
            features: selected, exceededTransferLimit }), { headers: { 'Content-Type': 'application/json' } });
    } });
    return { source, calls };
}

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`Cusco ${runtime} follows short truncated pages and preserves native IDs and full geometry`, async () => {
        const { source, calls } = provider(factory);
        const result = await source.queryBounds(bounds);
        assert.equal(result.complete, true);
        assert.equal(result.sourceId, descriptor.id);
        assert.deepEqual(result.features.map(feature => feature.id), ids);
        assert.deepEqual(result.features.map(feature => feature.geometry), rows.map(row => row.geometry));
        assert.deepEqual(calls.map(params => params.get('resultOffset')), ['0', '1']);
    });

    test(`Cusco ${runtime} repeats exact native-ID reads and reports verified absence`, async () => {
        const { source, calls } = provider(factory);
        const missing = descriptor.idPrefix + '999999';
        for (let read = 0; read < 2; read++) {
            const result = await source.queryIds([...ids, missing]);
            assert.equal(result.complete, true);
            assert.deepEqual(result.features.map(feature => feature.id), ids);
            assert.deepEqual(result.features.map(feature => feature.geometry), rows.map(row => row.geometry));
            assert.deepEqual(result.features.map(feature => feature.properties.sourceParcelId), ['480', '560', '610']);
            assert.deepEqual(result.absentIds, [missing]);
        }
        assert.equal(calls.length, 2, 'an exact read must reach the provider again');
        assert.equal(calls[0].get('where'), 'OBJECTID IN (480,560,610,999999)');
        for (const id of ['OTHER:480', descriptor.idPrefix + '0480', descriptor.idPrefix + '480 OR 1=1']) {
            await assert.rejects(source.queryIds([id]), /Invalid parcel ID|different source/);
        }
        assert.equal(calls.length, 2, 'invalid identities must fail before network I/O');
    });

    test(`Cusco ${runtime} rejects repeated pages and page failures without publishing partial parcels`, async () => {
        await assert.rejects(provider(factory, { repeatPage: true }).source.queryBounds(bounds), /repeated or omitted an object ID/);
        await assert.rejects(provider(factory, { failNextPage: true }).source.queryBounds(bounds), /503|unavailable/i);
    });
}
