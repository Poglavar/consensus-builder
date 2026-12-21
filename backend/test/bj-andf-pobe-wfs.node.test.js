import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'bj-andf-efoncier-geoserver', adapter: 'wfs',
    endpoint: 'https://geoserver.andf.bj/geoserver/efb/wfs', version: '1.0.0',
    featureType: 'efb:efb_parcel', geometryField: 'boundary', requestProperties: true,
    idField: 'nup', idType: 'string', idPrefix: 'BJ-ANDF-', idPattern: '^[0-9]+$',
    outFields: ['nup'], sortField: 'nup', paginationIdentity: 'native-id',
    pageSize: 1, maxFeatures: 10000, maxBboxKm2: 25, maxResponseBytes: 16 * 1024 * 1024
};
// Synthetic geometry; no additional provider polygons are retained by this test.
const geometry = { type: 'Polygon', coordinates: [[[2.657, 6.976], [2.658, 6.976], [2.658, 6.977], [2.657, 6.976]]] };
const feature = nup => ({ type: 'Feature', id: 'efb_parcel.fid-changing-transport', properties: { nup }, geometry });
const payload = (rows, total = rows.length) => new Response(JSON.stringify({
    type: 'FeatureCollection', totalFeatures: total, numberMatched: total, numberReturned: rows.length,
    crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::4326' } }, features: rows
}));

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    for (const version of ['1.0.0', '2.0.0']) {
    const wireDescriptor = { ...descriptor, version };
    const crs = version === '1.0.0' ? 'EPSG:4326' : 'CRS:84';
    test(`${runtime} WFS ${version}: Pobè uses safe sorted lon/lat pages and native NUPs despite repeated transport FIDs`, async () => {
        const offsets = [];
        const source = factory(wireDescriptor, { fetchImpl: async input => {
            const params = new URL(input).searchParams;
            assert.equal(params.get(version === '1.0.0' ? 'typeName' : 'typeNames'), 'efb:efb_parcel');
            assert.equal(params.get('version'), version);
            assert.equal(params.get('srsName'), crs);
            assert.equal(params.get('propertyName'), 'boundary,nup');
            assert.equal(params.get('sortBy'), 'nup');
            assert.equal(params.get(version === '1.0.0' ? 'maxFeatures' : 'count'), '1');
            assert.equal(params.get('bbox'), `2.657,6.976,2.658,6.977,${crs}`);
            const offset = Number(params.get('startIndex'));
            offsets.push(offset);
            return payload([feature(['100417654', '100417655'][offset])], 2);
        } });
        const result = await source.queryBounds([2.657, 6.976, 2.658, 6.977]);
        assert.equal(result.complete, true);
        assert.deepEqual(offsets, [0, 1]);
        assert.deepEqual(result.features.map(f => f.id), ['BJ-ANDF-100417654', 'BJ-ANDF-100417655']);
        for (const f of result.features) assert.deepEqual(f.geometry, geometry);
    });

    test(`${runtime} WFS ${version}: Pobè exact reads are repeatable and conflicting NUP pages fail closed`, async () => {
        let reads = 0;
        const source = factory(wireDescriptor, { fetchImpl: async input => {
            const params = new URL(input).searchParams;
            assert.equal(params.get('cql_filter'), "nup IN ('100417654')");
            const row = feature('100417654');
            row.id = `efb_parcel.fid-${++reads}`;
            return payload([row]);
        } });
        const ids = ['BJ-ANDF-100417654'];
        assert.deepEqual(await source.queryIds(ids), await source.queryIds(ids));
        assert.equal(reads, 2);
        const conflicting = factory(wireDescriptor, { fetchImpl: async input => {
            const offset = Number(new URL(input).searchParams.get('startIndex'));
            const row = feature('100417654');
            if (offset) row.geometry = { ...geometry, coordinates: [[[2.657,6.976],[2.659,6.976],[2.659,6.977],[2.657,6.976]]] };
            return payload([row], 2);
        } });
        await assert.rejects(conflicting.queryBounds([2.657,6.976,2.658,6.977]), /repeated a native parcel ID/);
    });
}
}
