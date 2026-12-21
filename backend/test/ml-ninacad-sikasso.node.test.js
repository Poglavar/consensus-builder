// Protect safe NINACAD native-key reads, explicit WGS84 axes and complete paging in both runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/ml-ninacad-sikasso.json', import.meta.url)));
const descriptor = { ...fixture.descriptor, version: '1.1.0', maxResponseBytes: 16 * 1024 * 1024 };
const bounds = [-5.67, 11.31, -5.66, 11.32];
// Synthetic geometry keeps these contract tests independent of saved research samples.
const geometry = { type: 'Polygon', coordinates: [[[-5.669, 11.313], [-5.668, 11.313],
    [-5.668, 11.314], [-5.669, 11.314], [-5.669, 11.313]]] };
const natives = ['03101084844', '03101085600', '03101085665'];
const ids = natives.map(value => `ML-NINACAD-${value}`);
const feature = (ninacad, fid) => ({ type: 'Feature', id: `parcelle.${fid}`, geometry,
    properties: { ninacad, surface: 123 } });
const response = (features, total = features.length) => new Response(JSON.stringify({
    type: 'FeatureCollection', features, totalFeatures: total, numberMatched: total, numberReturned: features.length,
    crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::4326' } }
}));
function assertWire(url) {
    assert.equal(url.origin + url.pathname, descriptor.endpoint);
    assert.equal(url.searchParams.get('version'), '1.1.0');
    assert.equal(url.searchParams.get('typeName'), 'sifMali:parcelle');
    assert.equal(url.searchParams.get('srsName'), 'CRS:84');
    assert.equal(url.searchParams.get('propertyName'), 'geom,ninacad');
    assert.equal(url.searchParams.get('sortBy'), 'ninacad');
}
for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: exact NINACAD reads use the native key and retain unchanged polygons`, async () => {
        let reads = 0;
        const source = factory(descriptor, { fetchImpl: async input => {
            const url = new URL(input); assertWire(url);
            assert.equal(url.searchParams.get('cql_filter'), "ninacad IN ('03101084844','03101085600','03101085665')");
            assert.equal(url.searchParams.has('bbox'), false);
            return response(natives.map((value, index) => feature(value, ++reads * 100 + index)));
        } });
        const first = await source.queryIds(ids), second = await source.queryIds(ids);
        assert.deepEqual(first, second);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(first.features.map(value => value.id), ids);
        for (const row of first.features) {
            assert.deepEqual(row.geometry, geometry);
            assert.deepEqual(row.properties.sourceProperties, { ninacad: row.properties.sourceParcelId });
        }
        const before = reads;
        await assert.rejects(source.queryIds(['OTHER-03101084844']), /different source/);
        await assert.rejects(source.queryIds(['ML-NINACAD-invalid']), /Invalid parcel ID/);
        assert.equal(reads, before);
    });
    test(`${runtime}: bbox uses longitude/latitude and pages safely without combining CQL`, async () => {
        const offsets = [];
        const source = factory({ ...descriptor, pageSize: 2 }, { fetchImpl: async input => {
            const url = new URL(input); assertWire(url);
            assert.equal(url.searchParams.get('bbox'), bounds.join(',') + ',CRS:84');
            assert.equal(url.searchParams.has('cql_filter'), false);
            assert.equal(url.searchParams.get('maxFeatures'), '2');
            const offset = Number(url.searchParams.get('startIndex')); offsets.push(offset);
            return response(natives.slice(offset, offset + 2).map((value, index) => feature(value, offset + index)), 3);
        } });
        const result = await source.queryBounds(bounds);
        assert.equal(result.complete, true);
        assert.deepEqual(offsets, [0, 2]);
        assert.deepEqual(result.features.map(value => value.id), ids);
        assert.ok(result.features.every(value => JSON.stringify(value.geometry) === JSON.stringify(geometry)));
    });
}
