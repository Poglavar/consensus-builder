// The outline hash canonicalizes coordinates for identity only, never for display/read geometry.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PbfWriter, PbfReader } from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
const z = 13, x = 5839, y = 3813;
function tile() {
    const pbf = new PbfWriter();
    pbf.writeMessage(3, (_, layer) => {
        layer.writeStringField(1, 'KGISMAPS_KN_Cadastrals');
        layer.writeVarintField(15, 2); layer.writeVarintField(5, 4096);
        for (const key of ['OBJECTID', 'Category']) layer.writeStringField(3, key);
        for (const value of ['5012079', 'Parcel']) layer.writeMessage(4, (v, w) => w.writeStringField(1, v), value);
        layer.writeMessage(2, (_, row) => {
            row.writePackedVarint(2, [0, 0, 1, 1]); row.writeVarintField(3, 3);
            row.writePackedVarint(4, [9, 202, 206, 26, 400, 0, 0, 400, 399, 0, 15]);
        });
    });
    return pbf.finish();
}
const descriptor = { id: 'in-ka-kgis-tiles', adapter: 'vector-tiles', idPrefix: 'IN-KA-KGIS-',
    endpoint: 'https://tiles.example.test/{z}/{x}/{y}.pbf', zoom: z, layer: 'KGISMAPS_KN_Cadastrals',
    identityKind: 'geometry-sha256-v1', groupFields: ['OBJECTID'], outFields: ['OBJECTID', 'Category'],
    lookupCellSize: 0.002, maxBboxKm2: 9 };
for (const [name, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories['vector-tiles']]]) {
    test(`${name} KGIS retains every unrounded interior vertex and original geometry type on independent reads`, async () => {
        const bytes = tile();
        const original = new VectorTile(new PbfReader(bytes)).layers[descriptor.layer].feature(0).toGeoJSON(x, y, z).geometry;
        const points = original.coordinates[0];
        const bounds = [Math.min(...points.map(p => p[0])), Math.min(...points.map(p => p[1])),
            Math.max(...points.map(p => p[0])), Math.max(...points.map(p => p[1]))];
        const fetchImpl = async url => String(url).endsWith(`/${z}/${x}/${y}.pbf`)
            ? new Response(bytes) : new Response(null, { status: 404 });
        const result = await factory(descriptor, { fetchImpl }).queryBounds(bounds);
        assert.equal(result.features.length, 1);
        assert.deepEqual(result.features[0].geometry, original);
        const exact = await factory(descriptor, { fetchImpl }).queryIds([result.features[0].id]);
        assert.deepEqual(exact.features[0].geometry, original);
        assert.equal(exact.features[0].id, result.features[0].id);
    });
}
