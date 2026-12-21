// Exercise the Shinyanga qualified survey descriptor in both production runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const catalog = JSON.parse(fs.readFileSync(new URL('../parcels/source-catalog.json', import.meta.url)));
const descriptor = catalog.sources.find(row => row.id === 'tz-mlhhds-eardhi-taspro-qualified-spatial-units');
const uuids = ['57493aed-9ce1-4d5e-a120-6f5368f2bdde', '7589528c-5773-41e5-8a41-ce6a6597371a'];
// Synthetic geometry: no downloaded parcel fixture or personal attributes.
const geometry = { type: 'Polygon', coordinates: [[[33.4, -3.6], [33.401, -3.6], [33.401, -3.601], [33.4, -3.6]]] };

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: qualified Shinyanga UUIDs survive changing WFS transport FIDs and complete paging`, async () => {
        const requests = [];
        let serial = 0;
        const source = factory({ ...descriptor, pageSize: 1 }, { fetchImpl: async input => {
            const url = new URL(input), params = url.searchParams;
            requests.push(params);
            assert.equal(url.origin + url.pathname, descriptor.endpoint);
            assert.equal(params.get('version'), '2.0.0');
            assert.equal(params.get('typeNames'), 'taspro:qualified_spatial_units');
            assert.equal(params.get('srsName'), 'CRS:84');
            assert.equal(params.get('sortBy'), 'id');
            assert.equal(params.get('propertyName'), 'geom,uid');
            assert.equal(params.get('count'), '1');
            const offset = Number(params.get('startIndex'));
            const exact = params.has('cql_filter');
            if (exact) assert.equal(params.get('cql_filter'), `uid IN ('${uuids[0]}')`);
            return new Response(JSON.stringify({ type: 'FeatureCollection', numberMatched: exact ? 1 : 2,
                numberReturned: 1, crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } },
                features: [{ type: 'Feature', id: `qualified_spatial_units.fid-${++serial}`,
                    properties: { uid: uuids[exact ? 0 : offset] }, geometry }] }));
        } });
        const bounds = await source.queryBounds([33.399, -3.602, 33.402, -3.599]);
        assert.equal(bounds.complete, true);
        assert.deepEqual(bounds.features.map(feature => feature.id), uuids.map(uid => descriptor.idPrefix + uid));
        assert.deepEqual(requests.slice(0, 2).map(params => params.get('startIndex')), ['0', '1']);
        const first = await source.queryIds([descriptor.idPrefix + uuids[0]]);
        const second = await source.queryIds([descriptor.idPrefix + uuids[0]]);
        assert.deepEqual(first, second);
        assert.deepEqual(first.features[0].geometry, geometry);
        assert.deepEqual(first.features[0].properties.sourceProperties, { uid: uuids[0] });
        await assert.rejects(source.queryIds(['foreign-source/' + uuids[0]]), /different source/);
    });
}
