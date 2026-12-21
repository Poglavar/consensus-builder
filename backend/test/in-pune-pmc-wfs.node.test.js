// Checks PMC native survey IDs and unchanged XYZ polygons through both production factories.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const { descriptor, response } = JSON.parse(fs.readFileSync(new URL('./fixtures/in-pune-pmc/geometry-only.json', import.meta.url)));
const ids = response.features.map(feature => `${descriptor.idPrefix}${feature.id}`);

for (const [name, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`PMC ${name} repeats exact native IDs and preserves full source XYZ geometry`, async () => {
        const requests = [];
        const source = factory(descriptor, { fetchImpl: async input => {
            const url = new URL(input);
            requests.push(url);
            const nativeIds = url.searchParams.get('resourceId')?.split(',');
            const features = nativeIds ? response.features.filter(feature => nativeIds.includes(feature.id)) : response.features;
            return new Response(JSON.stringify({ ...response, features, totalFeatures: features.length,
                numberMatched: features.length, numberReturned: features.length }));
        } });
        const first = await source.queryIds(ids);
        const second = await source.queryIds(ids);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(first, second);
        assert.deepEqual(first.features.map(feature => feature.id), ids);
        assert.deepEqual(first.features.map(feature => feature.geometry), response.features.map(feature => feature.geometry));
        assert.equal(first.features[0].geometry.coordinates[0][0][0].length, 3);
        assert.deepEqual(first.features[0].properties.sourceProperties, {});
        const bounded = await source.queryBounds([73.859, 18.529, 73.869, 18.539]);
        assert.deepEqual(bounded.features, first.features);
        assert.equal(requests.length, 4, 'bounds must independently verify native IDs');
        for (const url of requests) {
            assert.equal(url.origin + url.pathname, descriptor.endpoint);
            assert.equal(url.searchParams.get('propertyName'), 'geom');
            assert.equal(url.searchParams.get('srsName'), 'CRS:84');
            assert.equal(url.searchParams.has('sortBy'), false);
        }
        const absent = await source.queryIds([`${descriptor.idPrefix}Revenue_1.999999999`]);
        assert.deepEqual(absent.absentIds, [`${descriptor.idPrefix}Revenue_1.999999999`]);
        const count = requests.length;
        await assert.rejects(source.queryIds([`${descriptor.idPrefix}Revenue_1.6128 OR 1=1`]));
        assert.equal(requests.length, count, 'invalid IDs fail before transport');
    });
}
