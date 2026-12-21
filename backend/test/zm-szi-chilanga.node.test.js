// Locks the Chilanga UPID profile to safe exact reads and unchanged native polygons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';

const sample = JSON.parse(readFileSync(new URL('./fixtures/zm-szi-chilanga-safe.geojson', import.meta.url)));
const descriptor = {
    id: 'zm-nsdi-zilmis-lots', adapter: 'wfs', endpoint: 'https://gis.szi.gov.zm/gn/ows',
    featureType: 'gn:Parcels', version: '2.0.0', geometryField: 'the_geom',
    idField: 'UPID', idType: 'string', idPrefix: 'ZM-SZI-UPID-',
    outFields: ['UPID'], parcelNumberField: 'UPID', requestProperties: true,
    pageSize: 100, maxFeatures: 3000, maxBboxKm2: 1
};
const ids = sample.features.map(feature => descriptor.idPrefix + feature.properties.UPID);
// Discovery retained three of 21 spatial matches; exact-read fixtures model only the selected IDs.
const payload = (features, matched = features.length) => ({ ...sample, features,
    numberMatched: matched, totalFeatures: matched, numberReturned: features.length });

function fixture(responses, overrides = {}) {
    const requests = [];
    const adapter = createParcelSource({ ...descriptor, ...overrides }, { fetchImpl: async url => {
        const params = new URL(url).searchParams;
        assert.equal(params.get('propertyName'), 'the_geom,UPID');
        assert.equal(params.get('srsName'), 'CRS:84');
        assert.equal(params.get('sortBy'), 'UPID');
        requests.push(params);
        assert.ok(responses.length, 'Unexpected provider request');
        return new Response(JSON.stringify(responses.shift()));
    } });
    return { adapter, requests };
}

test('Chilanga native labels repeat exactly with full safe source geometry', async () => {
    const { adapter, requests } = fixture([payload(sample.features), payload(sample.features)]);
    for (let pass = 0; pass < 2; pass++) {
        const result = await adapter.queryIds(ids);
        assert.equal(result.complete, true);
        assert.deepEqual(result.absentIds, []);
        assert.deepEqual(result.features.map(feature => feature.id), ids);
        assert.deepEqual(result.features.map(feature => feature.geometry), sample.features.map(feature => feature.geometry));
        assert.deepEqual(result.features.map(feature => feature.properties.sourceProperties), sample.features.map(feature => feature.properties));
        assert.ok(result.features.every(feature => feature.properties.sourceId === descriptor.id));
    }
    assert.equal(requests.length, 2);
    assert.ok(requests.every(params => params.get('cql_filter') === "UPID IN ('F/1870/L/3','F/1870/L/4','F/1870/L/5')"));
});

test('Chilanga exact reads preserve all polygons across one-feature pages', async () => {
    const { adapter, requests } = fixture(sample.features.map(feature => payload([feature], 3)), { pageSize: 1 });
    const result = await adapter.queryIds(ids);
    assert.deepEqual(result.features.map(feature => feature.geometry), sample.features.map(feature => feature.geometry));
    assert.deepEqual(requests.map(params => params.get('startIndex')), ['0', '1', '2']);
});

test('distinct UPIDs retain coincident polygons while conflicting versions fail', async () => {
    const [first, second] = sample.features;
    const coincident = { ...second, geometry: first.geometry };
    const good = fixture([payload([first, coincident])]);
    const result = await good.adapter.queryIds(ids.slice(0, 2));
    assert.deepEqual(result.features.map(feature => feature.id), ids.slice(0, 2));
    assert.deepEqual(result.features[0].geometry, result.features[1].geometry);
    const conflicting = { ...second, properties: first.properties };
    const bad = fixture([payload([first, conflicting])]);
    await assert.rejects(bad.adapter.queryIds([ids[0]]), /conflicting geometry/);
});

test('other transport identity profiles cannot be silently crosswalked to UPID', async () => {
    for (const id of ['ZM-NSDI-LOT-86385', 'ZM-SZI-FID-Parcels.86385']) {
        const { adapter, requests } = fixture([]);
        await assert.rejects(adapter.queryIds([id]), { status: 400 });
        assert.equal(requests.length, 0);
    }
});
