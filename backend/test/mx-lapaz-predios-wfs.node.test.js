// La Paz's counted WFS joins repeat identical native parcel rows. Preserve rings,
// distinct overlapping records and strict pagination while allowing that explicit profile.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'mx-lapaz-bcs-visorurbano-predios2', adapter: 'wfs',
    endpoint: 'https://geoserverb.lapaz.gob.mx/geoserver/cartografia/wms',
    featureType: 'cartografia:predios2', version: '1.0.0', idField: 'id', idType: 'integer',
    idPrefix: 'MX-LAPAZ-PREDIOS2-', outFields: ['id'], geometryField: 'geom', requestProperties: true,
    responseSrid: 4326, paginationIdentity: 'native-id', duplicateNativeRows: 'same-page-identical-geometry',
    pageSize: 100, maxFeatures: 1500, maxResponseBytes: 16777216
};
const geometry = { type: 'Polygon', coordinates: [
    [[-110.311,24.121],[-110.309,24.121],[-110.309,24.123],[-110.311,24.123],[-110.311,24.121]],
    [[-110.3108,24.1212],[-110.3107,24.1212],[-110.3107,24.1213],[-110.3108,24.1212]]
] };
const row = (id, geom = geometry) => ({ type: 'Feature', id: `predios2.fid-changing-${Math.random()}`,
    properties: { id }, geometry: geom });
const response = (features, total = features.length) => new Response(JSON.stringify({ type: 'FeatureCollection',
    totalFeatures: total, numberMatched: total, numberReturned: features.length,
    crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::4326' } }, features }));
const canonicalId = n => descriptor.idPrefix + n;

test('backend and browser use safe property filters and quoted native IDs on every independent read', async () => {
    const calls = [];
    const fetchImpl = async url => { calls.push(new URL(url)); return response([row(274557)]); };
    const backend = createParcelSource(descriptor, { fetchImpl });
    const browser = browserParcelFactories.wfs(descriptor, { fetchImpl });
    const first = await backend.queryIds([canonicalId(274557)]);
    const second = await backend.queryIds([canonicalId(274557)]);
    const third = await browser.queryIds([canonicalId(274557)]);
    assert.deepEqual(first, second); assert.deepEqual(second, third);
    assert.equal(calls.length, 3);
    assert.deepEqual(first.features[0].geometry, geometry);
    assert.deepEqual(first.features[0].properties.sourceProperties, { id: 274557 });
    for (const url of calls) {
        assert.equal(url.origin + url.pathname, descriptor.endpoint);
        assert.equal(url.searchParams.get('version'), '1.0.0');
        assert.equal(url.searchParams.get('propertyName'), 'geom,id');
        assert.equal(url.searchParams.get('cql_filter'), '"id" IN (274557)');
    }
});

test('explicit policy counts identical raw rows and preserves distinct native IDs with overlapping geometry', async () => {
    const source = createParcelSource(descriptor, { fetchImpl: async () => response([row(27701), row(27701), row(274557)]) });
    const read = await source.queryBounds([-110.311,24.121,-110.309,24.123]);
    assert.equal(read.complete, true); assert.equal(read.duplicateRows, 1);
    assert.deepEqual(read.features.map(x => x.id), [canonicalId(27701),canonicalId(274557)]);
    assert.deepEqual(read.features.map(x => x.geometry), [geometry, geometry]);
});

test('duplicates never conceal a conflicting polygon, an unconfigured duplicate or a repeated page', async () => {
    const changed = structuredClone(geometry); changed.coordinates[0][1][0] += 0.00001;
    await assert.rejects(createParcelSource(descriptor, { fetchImpl: async () => response([row(27701),row(27701,changed)]) })
        .queryIds([canonicalId(27701)]), /repeated a native parcel ID/);
    const strict = { ...descriptor }; delete strict.duplicateNativeRows;
    await assert.rejects(createParcelSource(strict, { fetchImpl: async () => response([row(27701),row(27701)]) })
        .queryIds([canonicalId(27701)]), /repeated a native parcel ID/);
    await assert.rejects(createParcelSource({ ...descriptor, pageSize: 1 }, {
        fetchImpl: async () => response([row(27701)], 2)
    }).queryIds([canonicalId(27701)]), /repeated a native parcel ID/);
});

test('raw-row offsets survive duplicate collapse and empty exact reads prove absence', async () => {
    const offsets = [];
    const source = createParcelSource({ ...descriptor, pageSize: 2 }, { fetchImpl: async url => {
        const at = Number(new URL(url).searchParams.get('startIndex')); offsets.push(at);
        return response(at === 0 ? [row(27701),row(27701)] : [row(274557)], 3);
    } });
    const result = await source.queryBounds([-110.311,24.121,-110.309,24.123]);
    assert.deepEqual(offsets, [0,2]); assert.equal(result.features.length, 2); assert.equal(result.duplicateRows, 1);
    const empty = createParcelSource(descriptor, { fetchImpl: async () => response([]) });
    assert.deepEqual((await empty.queryIds([canonicalId(999999999)])).absentIds, [canonicalId(999999999)]);
    assert.throws(() => createParcelSource({ ...descriptor, duplicateNativeRows: 'any' }), /Invalid WFS/);
    assert.throws(() => createParcelSource({ ...descriptor, paginationIdentity: undefined }), /Invalid WFS/);
});
