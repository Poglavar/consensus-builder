// Regress INRA SINACAR's bounded WFS reads and native identity with synthetic polygons.
import test from 'node:test';
import assert from 'node:assert/strict';
import catalog from '../parcels/source-catalog.json' with { type: 'json' };
import { createWfsParcelSource } from '../parcels/wfs-source.js';
import { browserParcelFactories, createBrowserProviderFetch } from '../parcels/browser-source-runtime.js';

const descriptor = catalog.sources.find(source => source.id === 'bo-inra-geoserver-sinacar-tierras-clasificacion');
const bounds = [-67.03, -18.05, -67.02, -18.03];
// Deliberately include a hole and a separate polygon member to detect lost rings or clipping.
const geometry = { type: 'MultiPolygon', coordinates: [
    [[[-67.029123456, -18.045], [-67.028, -18.045], [-67.028, -18.044],
        [-67.029123456, -18.044], [-67.029123456, -18.045]],
    [[-67.0288, -18.0448], [-67.0288, -18.0446], [-67.0286, -18.0446],
        [-67.0286, -18.0448], [-67.0288, -18.0448]]],
    [[[-67.027, -18.043], [-67.026, -18.043], [-67.026, -18.042],
        [-67.027, -18.043]]]
] };
const parcelId = id => `${descriptor.idPrefix}${id}`;
const row = (id, fid = 'fid--abc_123_-def') => ({ type: 'Feature', id: fid,
    properties: { id, dep: 'ORURO', mun: 'Oruro' }, geometry });
const page = (features, totalFeatures = features.length) => new Response(JSON.stringify({
    type: 'FeatureCollection', totalFeatures, features,
    crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::4326' } }
}));
function fixture(responses, overrides = {}) {
    const requests = [];
    const source = createWfsParcelSource({ ...descriptor, ...overrides }, { fetchImpl: async (url, options) => {
        requests.push({ url: new URL(url), options });
        assert.ok(responses.length, 'Unexpected provider request');
        return responses.shift();
    } });
    return { source, requests };
}

test('SINACAR exact reads quote native id, restrict fields and preserve geometry across generated FID changes', async () => {
    const { source, requests } = fixture([page([row(1243219)]), page([row(1243219, 'fid--def_456_-abc')])]);
    const first = await source.queryIds([parcelId(1243219)]);
    const second = await source.queryIds([parcelId(1243219)]);
    assert.deepEqual(first, second);
    assert.equal(first.complete, true);
    assert.deepEqual(first.absentIds, []);
    assert.equal(first.features[0].id, parcelId(1243219));
    assert.equal(first.features[0].properties.sourceParcelId, '1243219');
    assert.deepEqual(first.features[0].properties.sourceProperties, { id: 1243219 });
    assert.equal(first.features[0].properties.cadMunicipalityName, null);
    assert.deepEqual(first.features[0].geometry, geometry);
    assert.equal(requests.length, 2);
    for (const { url, options } of requests) {
        assert.equal(`${url.origin}${url.pathname}`, descriptor.endpoint);
        assert.equal(url.searchParams.get('typeName'), 'sinacar:tierras_clasificacion');
        assert.equal(url.searchParams.get('version'), '1.0.0');
        assert.equal(url.searchParams.get('cql_filter'), '"id" IN (1243219)');
        assert.equal(url.searchParams.get('propertyName'), 'geom,id');
        assert.equal(url.searchParams.get('srsName'), 'EPSG:4326');
        assert.equal(url.searchParams.has('bbox'), false);
        assert.equal(options.redirect, 'error');
    }
});

test('SINACAR bounds paging uses native IDs when transport FIDs repeat', async () => {
    const { source, requests } = fixture([page([row(1243219)], 2), page([row(1243350)], 2)], { pageSize: 1 });
    const result = await source.queryBounds(bounds);
    assert.equal(result.complete, true);
    assert.deepEqual(result.features.map(feature => feature.id), [parcelId(1243219), parcelId(1243350)]);
    assert.ok(result.features.every(feature => JSON.stringify(feature.geometry) === JSON.stringify(geometry)));
    assert.deepEqual(requests.map(({ url }) => url.searchParams.get('startIndex')), ['0', '1']);
    for (const { url } of requests) {
        assert.equal(url.searchParams.get('bbox'), `${bounds.join(',')},EPSG:4326`);
        assert.equal(url.searchParams.has('cql_filter'), false);
        assert.equal(url.searchParams.get('maxFeatures'), '1');
        assert.equal(url.searchParams.get('sortBy'), 'id');
        assert.equal(url.searchParams.get('propertyName'), 'geom,id');
    }
});

test('SINACAR rejects repeated native IDs and truncated pages instead of claiming completeness', async () => {
    const repeated = fixture([page([row(1243219)], 2), page([row(1243219, 'new-fid')], 2)], { pageSize: 1 });
    await assert.rejects(repeated.source.queryBounds(bounds), /repeated a native parcel ID/);
    const truncated = fixture([page([row(1243219)], 2), page([], 2)], { pageSize: 1 });
    await assert.rejects(truncated.source.queryIds([parcelId(1243219), parcelId(1243350)]), /incomplete pagination/);
});

test('SINACAR rejects foreign and malformed exact IDs before any provider request', async () => {
    const { source, requests } = fixture([]);
    for (const id of ['foreign:1243219', parcelId('fid--abc_123_-def'), parcelId('01243219'),
        parcelId('1243219 OR 1=1'), parcelId('9007199254740992')]) {
        await assert.rejects(source.queryIds([id]), { status: 400 });
    }
    assert.equal(requests.length, 0);
});

test('SINACAR checks streamed bytes even when Content-Length understates the body', async () => {
    const oversized = new Response(' '.repeat(129), { headers: { 'Content-Length': '1' } });
    const { source } = fixture([oversized], { maxResponseBytes: 128 });
    await assert.rejects(source.queryIds([parcelId(1243219)]), /response byte limit/);
});

test('SINACAR browser registration uses the same WFS parser and its configured relay', async () => {
    assert.equal(browserParcelFactories.wfs, createWfsParcelSource);
    assert.equal(descriptor.browserTransport, 'relay');
    assert.ok(descriptor.cityIds.includes('cochabamba'));
    const calls = [];
    const fetchImpl = createBrowserProviderFetch(descriptor, {
        relayBase: 'https://app.invalid/api', fetchImpl: async (url, options) => {
            calls.push({ url, options });
            return page([row(1243219)]);
        }
    });
    const source = browserParcelFactories.wfs(descriptor, { fetchImpl });
    const result = await source.queryIds([parcelId(1243219)]);
    assert.deepEqual(result.features[0].geometry, geometry);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `https://app.invalid/api/parcel-provider-relay/${descriptor.id}`);
    assert.equal(calls[0].options.method, 'POST');
    assert.equal(calls[0].options.credentials, 'omit');
    const forwarded = JSON.parse(calls[0].options.body);
    const url = new URL(forwarded.url);
    assert.equal(`${url.origin}${url.pathname}`, descriptor.endpoint);
    assert.equal(url.searchParams.get('propertyName'), 'geom,id');
    assert.equal(url.searchParams.get('cql_filter'), '"id" IN (1243219)');
});
