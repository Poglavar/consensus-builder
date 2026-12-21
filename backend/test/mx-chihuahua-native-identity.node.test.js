// Chihuahua repeats standard and Sin clave keys; each unchanged outline needs its own reference.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
import { nativeGeometryHash } from '../parcels/arcgis-source.js';

const descriptor = {
    id: 'mx-chihuahua-implan-geo-predio-urbano', adapter: 'arcgis',
    endpoint: 'https://geodbcuu.mpiochih.gob.mx/serviciosweb/rest/services/Hosted/GEOIMPLAN/FeatureServer/2',
    idPrefix: 'MX-CHIHUAHUA-IMPLAN-PREDIO-URBANO-',
    idField: 'cve_std', objectIdField: 'objectid', idType: 'string',
    outFields: ['objectid', 'cve_std'], queryFormat: 'geojson',
    boundsQueryMode: 'object-ids', idsQueryMode: 'object-ids',
    identityKind: 'native-key-geometry-sha256-v1', pageSize: 1,
    maxResponseBytes: 16 * 1024 * 1024
};
const keys = ['08-001-019-00-0001-Sin-cla-00ave-00-0000',
    '08-001-019-00-0001-170-010-00038-00-0000'];
const rows = Array.from({ length: 4 }, (_, index) => {
    const x = -106.09 + index * 0.0002, y = 28.66;
    return { type: 'Feature', properties: { objectid: index + 1, cve_std: keys[Math.floor(index / 2)] },
        geometry: { type: 'Polygon', coordinates: [[[x, y], [x + 0.0001, y],
            [x + 0.0001, y + 0.0001], [x, y + 0.0001], [x, y]]] } };
});
const reference = row => descriptor.idPrefix + row.properties.cve_std + '-' + nativeGeometryHash(row.geometry);
const ids = rows.map(reference);

function provider(factory, { wrongCount = false } = {}) {
    const current = structuredClone(rows);
    const source = factory(descriptor, { fetchImpl: async input => {
        const url = new URL(input), params = url.searchParams;
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        const requestedKeys = [...params.get('where').matchAll(/'([^']+)'/g)].map(match => match[1]);
        const selected = requestedKeys.length ? current.filter(row => requestedKeys.includes(row.properties.cve_std)) : current;
        let payload;
        if (params.get('returnCountOnly') === 'true') payload = { count: selected.length + Number(wrongCount) };
        else if (params.get('returnIdsOnly') === 'true') payload = {
            objectIdFieldName: 'objectid', objectIds: selected.map(row => row.properties.objectid)
        };
        else {
            assert.equal(params.get('outFields'), 'objectid,cve_std');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            assert.equal(params.has('geometryPrecision'), false);
            assert.equal(params.has('maxAllowableOffset'), false);
            const objectIds = params.get('objectIds').split(',').map(Number);
            assert.equal(objectIds.length, 1);
            payload = { type: 'FeatureCollection', exceededTransferLimit: false,
                features: selected.filter(row => objectIds.includes(row.properties.objectid)) };
        }
        return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' } });
    } });
    return { source, current };
}

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${runtime}: Chihuahua keeps repeated cadastral keys and placeholder outlines distinct`, async () => {
        const { source, current } = provider(factory);
        const bounds = await source.queryBounds([-106.091, 28.659, -106.089, 28.661]);
        assert.deepEqual(bounds.features.map(row => row.id), ids);
        assert.equal(new Set(ids).size, 4);
        for (let pass = 0; pass < 2; pass++) {
            for (const row of current) row.properties.objectid += 100;
            const exact = await source.queryIds([ids[0], ids[3]]);
            assert.equal(exact.complete, true);
            assert.deepEqual(exact.absentIds, []);
            assert.deepEqual(exact.features.map(row => row.id), [ids[0], ids[3]]);
            assert.deepEqual(exact.features.map(row => row.geometry), [rows[0].geometry, rows[3].geometry]);
        }
    });

    test(`${runtime}: changed Chihuahua outlines become absent and incomplete manifests fail`, async () => {
        const { source, current } = provider(factory);
        current[0].geometry.coordinates[0][1][0] += 0.000001;
        const result = await source.queryIds([ids[0]]);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features, []);
        assert.deepEqual(result.absentIds, [ids[0]]);
        await assert.rejects(provider(factory, { wrongCount: true }).source.queryIds([ids[0]]), /object-ID list/);
    });
}
