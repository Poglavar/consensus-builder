// Characterize IGAC's FES-only transport, safe identities and bounded completion rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWfsParcelSource } from '../parcels/wfs-source.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const prefix = 'CO-IGAC-CATASTRO_PUBLICO_31082026-';
const code = '761090102000005820011000000000';
const id = `${prefix}U_TERRENO-${code}`;
const descriptor = {
    id: 'co-igac-public-cadastre-08-2026-wfs', adapter: 'wfs', wfsProfile: 'igac-public-fes-v1',
    endpoint: 'https://dservices2.arcgis.com/RVvWzU3lgJISqdke/arcgis/services/CATASTRO_PUBLICO_31082026/WFSServer',
    municipalityCode: '76109', idPrefix: prefix, idField: 'Codigo', geometryField: 'Shape', outFields: ['Codigo'], pageSize: 1000
};
const geometry = { type: 'MultiPolygon', coordinates: [[
    [[-77, 3.86], [-76.999, 3.86], [-76.999, 3.861], [-77, 3.861], [-77, 3.86]],
    [[-76.9998, 3.8602], [-76.9998, 3.8604], [-76.9996, 3.8604], [-76.9996, 3.8602], [-76.9998, 3.8602]]
]] };
const parcel = (native = code) => ({ type: 'Feature', geometry, properties: { Codigo: native, OBJECTID: 2, GLOBALID: 'transport' } });
const response = (features, crs = 'EPSG:4326') => new Response(JSON.stringify({ type: 'FeatureCollection',
    crs: { type: 'name', properties: { name: crs } }, features }));

test('backend and browser exact reads use FES, preserve every ring and drop transport attributes', async () => {
    for (const factory of [createWfsParcelSource, browserParcelFactories.wfs]) {
        const requests = [];
        const adapter = factory(descriptor, { fetchImpl: async url => {
            const search = new URL(url).searchParams;
            requests.push(search);
            return response([parcel()]);
        } });
        const a = await adapter.queryIds([id]), b = await adapter.queryIds([id]);
        assert.equal(a.complete, true);
        assert.deepEqual(a.absentIds, []);
        assert.deepEqual(a, b);
        assert.deepEqual(a.features[0].geometry, geometry);
        assert.equal(a.features[0].properties.sourceParcelId, `U_TERRENO-${code}`);
        assert.deepEqual(a.features[0].properties.sourceProperties, {});
        assert.equal(a.features[0].id, id);
        assert.equal(requests.length, 2);
        for (const search of requests) {
            assert.equal(search.get('propertyName'), 'Codigo,Shape');
            assert.equal(search.get('srsName'), 'EPSG:4326');
            assert.equal(search.get('count'), '2');
            assert.match(search.get('filter'), /xmlns:gml=/);
            assert.match(search.get('filter'), /<fes:ValueReference>codigo_municipio<\/fes:ValueReference><fes:Literal>76109/);
            assert.match(search.get('filter'), new RegExp(`<fes:Literal>${code}</fes:Literal>`));
            assert.equal(search.has('sortBy'), false);
            assert.equal(search.has('startIndex'), false);
            assert.equal(search.has('cql_filter'), false);
        }
    }
});

test('bounds query uses native projected envelopes and asks both urban and rural layers', async () => {
    const layers = [];
    const adapter = createWfsParcelSource(descriptor, { fetchImpl: async url => {
        const p = new URL(url).searchParams;
        layers.push(p.get('typeNames'));
        assert.match(p.get('filter'), /srsName="urn:ogc:def:crs:EPSG::3857"/);
        assert.match(p.get('filter'), /<gml:lowerCorner>-857/);
        return response(p.get('typeNames').endsWith(':U_TERRENO') ? [parcel()] : []);
    } });
    const result = await adapter.queryBounds([-77.0001, 3.8599, -76.9989, 3.8611]);
    assert.equal(result.features.length, 1);
    assert.deepEqual(result.features[0].geometry, geometry);
    assert.deepEqual(layers, ['CATASTRO_PUBLICO_31082026:U_TERRENO', 'CATASTRO_PUBLICO_31082026:R_TERRENO']);
});

test('a saturated spatial page is subdivided and overlapping native records are preserved once', async () => {
    let urbanRequests = 0;
    const second = parcel('761090102000005820001000000000');
    const adapter = createWfsParcelSource({ ...descriptor, pageSize: 2 }, { fetchImpl: async url => {
        if (new URL(url).searchParams.get('typeNames').endsWith(':R_TERRENO')) return response([]);
        urbanRequests++;
        return response(urbanRequests === 1 ? [parcel(), second] : urbanRequests === 2 ? [parcel()] : [second]);
    } });
    const result = await adapter.queryBounds([-77.0001, 3.8599, -76.9989, 3.8611]);
    assert.equal(result.complete, true);
    assert.equal(result.features.length, 2);
    assert.equal(urbanRequests, 3);
});

test('saturation that cannot be resolved never claims completeness', async () => {
    const adapter = createWfsParcelSource({ ...descriptor, pageSize: 1 }, { fetchImpl: async () => response([parcel()]) });
    await assert.rejects(adapter.queryBounds([-77.0001, 3.8599, -76.9989, 3.8611]), /cannot be completely enumerated/);
});

test('foreign IDs, duplicate native keys, unexpected exact rows and wrong CRS fail closed', async () => {
    let calls = 0;
    const adapter = createWfsParcelSource(descriptor, { fetchImpl: async () => { calls++; return response([]); } });
    await assert.rejects(adapter.queryIds([id, `${prefix}U_TERRENO-110010102000005820011000000000`]), /Invalid IGAC/);
    assert.equal(calls, 0);
    for (const [features, crs] of [[[parcel(), parcel()], 'EPSG:4326'],
        [[parcel('761090102000005820001000000000')], 'EPSG:4326'], [[parcel()], 'EPSG:3857']]) {
        const source = createWfsParcelSource(descriptor, { fetchImpl: async () => response(features, crs) });
        await assert.rejects(source.queryIds([id]));
    }
    const absent = await adapter.queryIds([id]);
    assert.deepEqual(absent.absentIds, [id]);
    assert.equal(absent.complete, true);
});

test('actual streamed bytes are capped even without Content-Length', async () => {
    const adapter = createWfsParcelSource({ ...descriptor, maxResponseBytes: 10 }, { fetchImpl: async () => response([parcel()]) });
    await assert.rejects(adapter.queryIds([id]), /byte budget/);
});

test('intermittent ArcGIS 400 is retried within a fixed budget; access denials stay denials', async () => {
    let calls = 0;
    const adapter = createWfsParcelSource(descriptor, { fetchImpl: async () => {
        calls++;
        return calls < 3 ? new Response('', { status: 400 }) : response([parcel()]);
    } });
    assert.equal((await adapter.queryIds([id])).features.length, 1);
    assert.equal(calls, 3);
    for (const status of [400, 403]) {
        let failures = 0;
        const unavailable = createWfsParcelSource(descriptor, { fetchImpl: async () => {
            failures++;
            return new Response('', { status });
        } });
        await assert.rejects(unavailable.queryIds([id]), error => error.upstreamStatus === status);
        assert.equal(failures, status === 400 ? 3 : 1);
    }
});
