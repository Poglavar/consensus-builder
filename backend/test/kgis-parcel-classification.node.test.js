// KGIS mixes cadastral parcels with ancillary polygons; both production factories must filter
// categories and preserve the unchanged interior polygon across independent reference reads.
import assert from 'node:assert/strict';
const { describe, it } = await import(process.env.VITEST ? 'vitest' : 'node:test');
import { PbfReader, PbfWriter } from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
import { geometryParcelFeature } from '../parcels/geometry-identity.js';

const Z = 13, X = 5856, Y = 3722, E = 4096;
const descriptor = {
    id: 'in-ka-kgis-tiles', adapter: 'vector-tiles', layer: 'KGISMAPS_KN_Cadastrals',
    endpoint: 'https://tiles.example.test/kgismaps/{z}/{x}/{y}.pbf', zoom: Z,
    idPrefix: 'IN-KA-KGIS-', identityKind: 'geometry-sha256-v1',
    groupFields: ['OBJECTID'], parcelNumberField: 'Label',
    outFields: ['OBJECTID', 'KGISCadastralID', 'Label', 'KGISVillageCode', 'Category'],
    maxBboxKm2: 9, maxFeatures: 10000, lookupCellSize: 0.002
};
const categories = ['Parcel', 'Fort', 'Road', 'Rail', 'Tank', 'Settlement', undefined, 'parcel'];

function mixedTile() {
    const writer = new PbfWriter();
    const keys = descriptor.outFields, values = [], rows = categories.map((Category, index) => {
        const props = { OBJECTID: index + 1, KGISCadastralID: index + 100, Label: String(index + 10), KGISVillageCode: 'synthetic', Category };
        const tags = keys.flatMap((key, fieldIndex) => {
            if (props[key] === undefined) return [];
            values.push(props[key]);
            return [fieldIndex, values.length - 1];
        });
        return { tags, x: 1000 + index * 100, y: 1000 };
    });
    writer.writeMessage(3, (_, layer) => {
        layer.writeStringField(1, descriptor.layer);
        layer.writeVarintField(15, 2);
        layer.writeVarintField(5, E);
        keys.forEach(key => layer.writeStringField(3, key));
        values.forEach(value => layer.writeMessage(4, (_, field) => {
            if (typeof value === 'number') field.writeVarintField(4, value);
            else field.writeStringField(1, value);
        }));
        rows.forEach(({ tags, x, y }) => layer.writeMessage(2, (_, feature) => {
            feature.writePackedVarint(2, tags);
            feature.writeVarintField(3, 3);
            feature.writePackedVarint(4, [9, x * 2, y * 2, 26, 100, 0, 0, 100, 99, 0, 15]);
        }));
    });
    return writer.finish();
}

describe('KGIS production parcel classification', () => {
    for (const [name, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories['vector-tiles']]]) {
        it(`${name} excludes ancillary/unknown categories and independently rereads the unchanged parcel`, async () => {
            const bytes = mixedTile(), layer = new VectorTile(new PbfReader(bytes)).layers[descriptor.layer];
            const native = layer.feature(0).toGeoJSON(X, Y, Z);
            let requests = 0;
            const make = () => factory(descriptor, { fetchImpl: async url => {
                requests++;
                return new Response(String(url).endsWith(`/${Z}/${X}/${Y}.pbf`) ? bytes : new Uint8Array());
            } });
            const wgs = (x, y) => [(X + x / E) / 2 ** Z * 360 - 180,
                180 / Math.PI * Math.atan(Math.sinh(Math.PI * (1 - 2 * (Y + y / E) / 2 ** Z)))];
            const [west, north] = wgs(990, 990), [east, south] = wgs(1770, 1070);
            const bounded = await make().queryBounds([west, south, east, north]);
            assert.equal(bounded.complete, true);
            assert.equal(bounded.features.length, 1);
            const parcel = bounded.features[0];
            assert.equal(parcel.properties.sourceProperties.Category, 'Parcel');
            assert.equal(parcel.properties.sourceProperties.KGISCadastralID, 100);
            assert.deepEqual(parcel.geometry, native.geometry);
            const before = requests;
            const exact = await make().queryIds([parcel.id]);
            assert.ok(requests > before, 'Independent factory must fetch its own source tile');
            assert.equal(exact.complete, true);
            assert.deepEqual(exact.absentIds, []);
            assert.deepEqual(exact.features.map(row => row.id), [parcel.id]);
            assert.deepEqual(exact.features[0].geometry, native.geometry);
            const fort = geometryParcelFeature(descriptor, layer.feature(1).toGeoJSON(X, Y, Z));
            const rejected = await make().queryIds([fort.id]);
            assert.deepEqual(rejected.features, []);
            assert.deepEqual(rejected.absentIds, [fort.id]);
        });
    }
});
