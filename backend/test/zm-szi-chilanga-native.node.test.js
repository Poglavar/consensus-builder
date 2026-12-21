// Verify Chilanga's native feature-ID contract in both production parcel factories.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const retained = JSON.parse(readFileSync(new URL('./fixtures/zm-szi-chilanga-safe.geojson', import.meta.url)));
const features = retained.features.map(({ type, id, geometry }) => ({ type, id, geometry, properties: {} }));
const descriptor = {
    id: 'zm-szi-zilmis-parcels-wfs', adapter: 'wfs', endpoint: 'https://gis.szi.gov.zm/gn/ows',
    featureType: 'gn:Parcels', version: '2.0.0', geometryField: 'the_geom',
    nativeIdMode: 'feature-id', featureIdParameter: 'resourceId', idField: null,
    idType: 'string', idPrefix: 'ZM-SZI-FID-', idPattern: '^Parcels\\.[0-9]+$',
    outFields: [], requestProperties: true, pageSize: 100, idBatchSize: 80,
    maxFeatures: 3000, maxBboxKm2: 1, maxResponseBytes: 8388608
};
const ids = features.map(feature => descriptor.idPrefix + feature.id);
const page = (rows, matched = rows.length, crs = 'urn:ogc:def:crs:CRS::84') => ({
    type: 'FeatureCollection', features: rows, numberMatched: matched, numberReturned: rows.length,
    crs: { type: 'name', properties: { name: crs } }
});

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    function fixture(pages, overrides = {}) {
        const requests = [];
        const source = factory({ ...descriptor, ...overrides }, { fetchImpl: async (url, init) => {
            const params = new URL(url).searchParams;
            assert.equal(params.get('propertyName'), 'the_geom');
            assert.equal(params.get('srsName'), 'CRS:84');
            assert.equal(params.has('sortBy'), false);
            assert.equal(params.has('cql_filter'), false);
            assert.equal(init.cache, 'no-store');
            requests.push(params);
            assert.ok(pages.length, 'Unexpected provider request');
            return new Response(JSON.stringify(pages.shift()));
        } });
        return { source, requests };
    }

    test(`${runtime}: Chilanga exact native reads preserve geometry and omit cadastral attributes`, async () => {
        const { source, requests } = fixture([page(features), page(features)]);
        for (let pass = 0; pass < 2; pass++) {
            const result = await source.queryIds(ids);
            assert.equal(result.complete, true);
            assert.deepEqual(result.absentIds, []);
            assert.deepEqual(result.features.map(feature => feature.id), ids);
            assert.deepEqual(result.features.map(feature => feature.geometry), features.map(feature => feature.geometry));
            assert.ok(result.features.every(feature => feature.properties.sourceId === descriptor.id));
            assert.ok(result.features.every(feature => Object.keys(feature.properties.sourceProperties).length === 0));
        }
        assert.ok(requests.every(params => params.get('resourceId') === features.map(feature => feature.id).join(',')));
    });

    test(`${runtime}: bounded Chilanga pages require unchanged independent native-ID witnesses`, async () => {
        const pages = [page(features.slice(0, 2), 3), page(features.slice(2), 3)];
        const { source, requests } = fixture([...pages, ...pages], { pageSize: 2 });
        const result = await source.queryBounds([28.255, -15.543, 28.259, -15.539]);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features.map(feature => feature.geometry), features.map(feature => feature.geometry));
        assert.equal(requests[0].get('bbox'), '28.255,-15.543,28.259,-15.539,CRS:84');
        assert.equal(requests[1].get('startIndex'), '2');
        assert.equal(requests[2].get('resourceId'), features.map(feature => feature.id).join(','));

        const changed = features.map((feature, index) => index ? feature : { ...feature, geometry: features[1].geometry });
        const bad = fixture([page(features), page(changed)]);
        await assert.rejects(bad.source.queryBounds([28.255, -15.543, 28.259, -15.539]), { code: 'parcel-source-unstable-identity' });
    });

    test(`${runtime}: foreign IDs and projected responses fail before publishing Chilanga parcels`, async () => {
        const { source, requests } = fixture([]);
        for (const id of ['ZM-SZI-UPID-F/1870/L/3', 'ZM-SZI-FID-Parcels.86385,Parcels.86386']) {
            await assert.rejects(source.queryIds([id]), { status: 400 });
        }
        assert.equal(requests.length, 0);
        const projected = fixture([page(features, 3, 'EPSG:32735')]);
        await assert.rejects(projected.source.queryIds(ids), /mismatched response CRS/);
    });
}
