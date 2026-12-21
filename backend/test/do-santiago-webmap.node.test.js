// Santiago's cadastral string identity must survive both factories and empty editor rows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webmapParcelCollection } from '../parcels/arcgis-webmap-source.js';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = { id: 'do-santiago-unit', adapter: 'arcgis-webmap',
    endpoint: 'https://www.arcgis.com/sharing/rest/content/items/test/data',
    idPrefix: 'DO-TEST-', objectIdField: 'FID', idField: 'ID_RefC', idFields: ['ID_RefC'],
    idType: 'string', idPattern: '^[0-9]{13}$', outFields: ['ID_RefC'],
    webmapLayerName: 'plots', skipBlankRecords: true, expectedSnapshotFeatures: 1 };
function payload() {
    const value = JSON.parse(readFileSync(new URL('./fixtures/thika-webmap-native-safe.json', import.meta.url)));
    const layer = value.operationalLayers[0].featureCollection.layers[0];
    layer.featureSet.features = [layer.featureSet.features[1], {
        attributes: { FID: 99, ID_RefC: ' ', Area: 0, D_C_: -1 }, geometry: null }];
    layer.featureSet.features[0].attributes = { FID: 1, ID_RefC: '0001350205806' };
    return value;
}
const rows = value => value.operationalLayers[0].featureCollection.layers[0].featureSet.features;

test('backend and browser preserve leading-zero references, exact reads, geometry and absence', async () => {
    for (const factory of [createParcelSource, browserParcelFactories['arcgis-webmap']]) {
        let calls = 0;
        const adapter = factory(descriptor, { fetchImpl: async () => {
            calls++;
            return new Response(JSON.stringify(payload()));
        } });
        const id = 'DO-TEST-0001350205806';
        const first = await adapter.queryIds([id]);
        assert.equal(first.complete, true);
        assert.equal(first.features.length, 1);
        assert.equal(first.features[0].id, id);
        assert.deepEqual(first.features[0].properties.sourceProperties, { ID_RefC: '0001350205806' });
        assert.deepEqual(await adapter.queryIds([id]), first);
        assert.deepEqual((await adapter.queryIds(['DO-TEST-9999999999999'])).absentIds, ['DO-TEST-9999999999999']);
        assert.equal((await adapter.queryBounds([37.0435, -1.0497, 37.0496, -1.0404])).features.length, 1);
        assert.equal(calls, 1);
    }
});

test('only explicitly allowed identity-less and geometry-less rows can be skipped', () => {
    assert.equal(webmapParcelCollection(payload(), descriptor).features.length, 1);
    assert.throws(() => webmapParcelCollection(payload(), { ...descriptor, skipBlankRecords: false }), /identity/);
    const identifiedMissing = payload();
    rows(identifiedMissing)[1].attributes.ID_RefC = '0001350205807';
    assert.throws(() => webmapParcelCollection(identifiedMissing, descriptor), /geometry/);
    const noIdField = payload();
    delete rows(noIdField)[1].attributes.ID_RefC;
    assert.throws(() => webmapParcelCollection(noIdField, descriptor), /identity/);
    const blankPolygon = payload();
    rows(blankPolygon)[0].attributes.ID_RefC = ' ';
    assert.throws(() => webmapParcelCollection(blankPolygon, descriptor), /identity/);
});

test('string references cannot be coerced, duplicated or replaced with integer object IDs', () => {
    const numeric = payload();
    rows(numeric)[0].attributes.ID_RefC = 1350205806;
    assert.throws(() => webmapParcelCollection(numeric, descriptor), /identity/);
    const duplicate = payload();
    rows(duplicate).push(structuredClone(rows(duplicate)[0]));
    assert.throws(() => webmapParcelCollection(duplicate, descriptor), /identity/);
});
