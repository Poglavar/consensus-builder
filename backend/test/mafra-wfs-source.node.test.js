// Check MAFRA's projected query windows and unchanged geographic cadastral responses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWfsParcelSource } from '../parcels/wfs-source.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'kr-mafra-farmland-portal-cadastral', adapter: 'wfs',
    endpoint: 'https://njy.mafra.go.kr/map/proxy/wfs.do',
    featureType: 'geo:lsmd_cont_ldreg_lx_s_2026_05', version: '1.1.0',
    idField: 'pnu', idType: 'string', idPrefix: 'KR-MAFRA-PNU-', idPattern: '^[0-9]{19}$',
    geometryField: 'geometry', outFields: ['pnu'], requestProperties: true,
    responseSrid: 4326, boundsSrid: 5186, boundsFilter: 'cql',
    boundsProjection: '+proj=tmerc +lat_0=38 +lon_0=127 +k=1 +x_0=200000 +y_0=600000 +ellps=GRS80 +units=m +no_defs',
    pageSize: 1, maxFeatures: 10, maxBboxKm2: 2, maxResponseBytes: 16384
};
// Synthetic, public-ID-shaped test records; no source polygon is retained in this fixture.
const pnu = '4413111300101080009';
const geometry = { type: 'Polygon', coordinates: [[[127.138,36.811],[127.139,36.811],
    [127.139,36.812],[127.138,36.811]]] };
const raw = key => ({ type: 'Feature', id: `lsmd_cont_ldreg_lx_s_2026_05.transport-${key}`,
    properties: { pnu: key }, geometry });
const page = (features, matched = features.length, crs = 4326) => new Response(JSON.stringify({
    type: 'FeatureCollection', features, totalFeatures: matched, numberMatched: matched,
    numberReturned: features.length, crs: { type: 'name', properties: { name: `EPSG:${crs}` } }
}));
function fixture(pages, factory = createWfsParcelSource, overrides = {}) {
    const requests = [];
    const source = factory({ ...descriptor, ...overrides }, { fetchImpl: async url => {
        requests.push(new URL(url));
        assert.ok(pages.length, 'Unexpected provider read');
        return pages.shift();
    } });
    return { source, requests };
}

test('bounds use a projected EPSG:5186 CQL envelope and page at the pinned layer', async () => {
    const next = '4413111300101080010';
    const { source, requests } = fixture([page([raw(pnu)], 2), page([raw(next)], 2)]);
    const result = await source.queryBounds([127.13,36.81,127.142,36.82]);
    assert.equal(result.complete, true);
    assert.equal(result.features.length, 2);
    assert.deepEqual(result.features[0].geometry, geometry);
    const first = requests[0].searchParams;
    assert.equal(first.get('srsName'), 'EPSG:4326');
    assert.equal(first.get('propertyName'), 'geometry,pnu');
    assert.equal(first.has('bbox'), false);
    assert.equal(first.get('typeName'), descriptor.featureType);
    const match = /^BBOX\(geometry,([^,]+),([^,]+),([^,]+),([^,]+),'EPSG:5186'\)$/.exec(first.get('cql_filter'));
    assert.ok(match);
    const [west, south, east, north] = match.slice(1).map(Number);
    // Independent EPSG:5186 reference ranges, including both off-diagonal corners.
    assert.ok(west > 211598 && west < 211601);
    assert.ok(south > 467935 && south < 467936);
    assert.ok(east > 212669 && east < 212672);
    assert.ok(north > 469046 && north < 469048);
    assert.equal(requests[1].searchParams.get('startIndex'), '1');
    assert.equal(requests[1].origin + requests[1].pathname, descriptor.endpoint);
});

test('backend and browser factories repeat exact native-PNU reads without transforming polygons', async () => {
    for (const factory of [createWfsParcelSource, browserParcelFactories.wfs]) {
        const { source, requests } = fixture([page([raw(pnu)]), page([raw(pnu)])], factory);
        for (let read = 0; read < 2; read++) {
            const result = await source.queryIds([descriptor.idPrefix + pnu]);
            assert.deepEqual(result.absentIds, []);
            assert.equal(result.features[0].properties.sourceParcelId, pnu);
            assert.equal(result.features[0].id, descriptor.idPrefix + pnu);
            assert.deepEqual(result.features[0].geometry, geometry);
        }
        assert.ok(requests.every(url => url.searchParams.get('cql_filter') === `pnu IN ('${pnu}')`
            && url.searchParams.get('srsName') === 'EPSG:4326'
            && url.searchParams.get('propertyName') === 'geometry,pnu'));
    }
});

test('rejects missing bounds projection, unsafe CQL field, and mismatched response CRS', async () => {
    assert.throws(() => createWfsParcelSource({ ...descriptor, boundsProjection: undefined }), /bounds CRS/);
    assert.throws(() => createWfsParcelSource({ ...descriptor, geometryField: 'geometry);INCLUDE' }), /descriptor/);
    const { source } = fixture([page([raw(pnu)], 1, 5186)]);
    await assert.rejects(source.queryIds([descriptor.idPrefix + pnu]), /mismatched response CRS/);
});
