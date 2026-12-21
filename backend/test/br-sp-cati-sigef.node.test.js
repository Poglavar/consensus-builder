// CATI's parcela_co UUID is identity; fid is a replaceable transport token.
// All geometries and UUIDs below are synthetic, not extra research samples.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = JSON.parse(readFileSync(new URL('./fixtures/br-sp-cati-sigef-descriptor.json', import.meta.url)));
const keys = [1, 2, 3, 4].map(n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`);
const ids = keys.map(key => descriptor.idPrefix + key);
const geometry = { type: 'Polygon', coordinates: [
    [[-47.20, -22.73], [-47.19, -22.73], [-47.19, -22.72], [-47.20, -22.72], [-47.20, -22.73]],
    [[-47.198, -22.728], [-47.198, -22.727], [-47.197, -22.727], [-47.197, -22.728], [-47.198, -22.728]]
] };
const bounds = [-47.201, -22.731, -47.189, -22.719];

function provider({ invalidManifest = false, wrongMunicipality = false, truncated = false } = {}) {
    const rows = keys.map((key, index) => ({ type: 'Feature', geometry: structuredClone(geometry),
        properties: { fid: index + 1, parcela_co: key, municipio_: 3501608, uf_id: 35 } }));
    const calls = [];
    const fetchImpl = async (input, init = {}) => {
        const url = new URL(input), params = new URLSearchParams(init.body || url.search);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        calls.push(params);
        assert.match(params.get('where'), /municipio_ = 3501608/);
        assert.match(params.get('where'), /uf_id = 35/);
        const requested = [...params.get('where').matchAll(/'([^']+)'/g)].map(match => match[1]);
        let selected = requested.length ? rows.filter(row => requested.includes(row.properties.parcela_co)) : rows;
        let payload;
        if (params.get('returnCountOnly') === 'true' || params.get('returnIdsOnly') === 'true') {
            assert.equal(params.get('outFields'), 'fid');
            assert.equal(params.get('returnGeometry'), 'false');
            if (params.has('geometry')) {
                assert.equal(params.get('geometry'), bounds.join(','));
                assert.equal(params.get('inSR'), '4326');
                assert.equal(params.get('spatialRel'), 'esriSpatialRelIntersects');
            }
            payload = params.get('returnCountOnly') === 'true' ? { count: selected.length }
                : { objectIdFieldName: 'fid', objectIds: invalidManifest ? [] : selected.map(row => row.properties.fid) };
        } else {
            assert.equal(params.get('outFields'), 'fid,parcela_co,municipio_,uf_id');
            assert.equal(params.get('returnGeometry'), 'true');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            for (const key of ['resultOffset', 'geometryPrecision', 'maxAllowableOffset', 'quantizationParameters']) {
                assert.equal(params.has(key), false);
            }
            const objects = params.get('objectIds').split(',').map(Number);
            assert.ok(objects.length <= descriptor.pageSize);
            selected = selected.filter(row => objects.includes(row.properties.fid));
            payload = { type: 'FeatureCollection', features: structuredClone(selected), exceededTransferLimit: truncated };
            if (wrongMunicipality && payload.features.length) payload.features[0].properties.municipio_ = 3500000;
        }
        return Response.json(payload);
    };
    return { rows, calls, fetchImpl };
}

for (const [name, factory] of Object.entries({ backend: createParcelSource, browser: browserParcelFactories.arcgis })) {
    test(`${name}: CATI bounds page by fid, retain distinct overlapping UUIDs and full rings`, async () => {
        const mock = provider(), source = factory(descriptor, { fetchImpl: mock.fetchImpl });
        const result = await source.queryBounds(bounds);
        assert.equal(result.complete, true);
        assert.equal(result.sourceId, 'br-sp-cati-sigef-brasil-sp3');
        assert.deepEqual(result.features.map(row => row.id), ids);
        for (const row of result.features) assert.deepEqual(row.geometry, geometry);
        assert.equal(mock.calls.filter(params => params.get('returnGeometry') === 'true').length, 2);
    });

    test(`${name}: CATI exact UUID reads survive fid changes and prove explicit absence`, async () => {
        const mock = provider(), source = factory(descriptor, { fetchImpl: mock.fetchImpl });
        const first = await source.queryIds(ids);
        assert.equal(first.complete, true);
        assert.deepEqual(first.features.map(row => row.id), ids);
        assert.deepEqual(first.absentIds, []);
        for (const row of mock.rows) row.properties.fid += 100;
        const second = await source.queryIds(ids);
        assert.deepEqual(second.features.map(row => [row.id, row.geometry]), first.features.map(row => [row.id, row.geometry]));
        const absentId = descriptor.idPrefix + '00000000-0000-0000-0000-999999999999';
        const absent = await source.queryIds([absentId]);
        assert.equal(absent.complete, true);
        assert.deepEqual(absent.features, []);
        assert.deepEqual(absent.absentIds, [absentId]);
        const before = mock.calls.length;
        await assert.rejects(source.queryIds([descriptor.idPrefix + "x' OR 1=1"]), /Invalid parcel ID/);
        assert.equal(mock.calls.length, before);
    });

    test(`${name}: CATI refuses incomplete manifests, truncated polygons and foreign municipality rows`, async () => {
        for (const [options, message] of [
            [{ invalidManifest: true }, /incomplete or invalid object-ID/],
            [{ truncated: true }, /incomplete object-ID paging/],
            [{ wrongMunicipality: true }, /outside the configured/]
        ]) {
            const mock = provider(options), source = factory(descriptor, { fetchImpl: mock.fetchImpl });
            await assert.rejects(source.queryBounds(bounds), message);
            await assert.rejects(source.queryIds([ids[0]]), message);
        }
    });
}
