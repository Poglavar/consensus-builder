// Guards Maringá's variable-width native lot keys and municipality scope in both factories.
// Geometry is synthetic test data, not retained source evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'br-pr-paranacidade-lote-cadastral', adapter: 'arcgis',
    endpoint: 'https://paranainterativo.pr.gov.br/interativo2/rest/services/BaseDadosParanaInterativo/FeatureServer/13',
    idField: 'CdLote_A', idType: 'string', idPattern: '^[0-9]{1,16}$',
    objectIdField: 'OBJECTID', idPrefix: 'BR-PR-PARANACIDADE-',
    outFields: ['OBJECTID', 'CdLote_A', 'CdMunicipioIBGE'],
    attributeFilters: { CdMunicipioIBGE: '4115200' }, pageSize: 1,
    maxResponseBytes: 16 * 1024 * 1024
};
const keys = ['411520046752', '4115200104462', '4115200123456789'];
const geometry = { type: 'Polygon', coordinates: [[[-51.92, -23.42], [-51.919, -23.42],
    [-51.919, -23.419], [-51.92, -23.419], [-51.92, -23.42]]] };

for (const [name, factory] of Object.entries({ backend: createParcelSource, browser: browserParcelFactories.arcgis })) {
    test(`${name}: variable-width native string keys survive paging and repeat exact reads`, async () => {
        let calls = 0;
        const source = factory(descriptor, { fetchImpl: async input => {
            calls++;
            const params = new URL(input).searchParams;
            assert.equal(params.get('outFields'), descriptor.outFields.join(','));
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            assert.match(params.get('where'), /CdMunicipioIBGE = '4115200'/);
            const where = params.get('where');
            const selected = keys.filter(key => !where.includes(' IN ') || where.includes(`'${key}'`));
            const offset = Number(params.get('resultOffset'));
            const batch = selected.slice(offset, offset + 1);
            return Response.json({ type: 'FeatureCollection', features: batch.map(key => ({
                type: 'Feature', properties: { OBJECTID: keys.indexOf(key) + 1,
                    CdLote_A: key, CdMunicipioIBGE: '4115200' }, geometry
            })), exceededTransferLimit: offset + batch.length < selected.length });
        } });
        const read = await source.queryBounds([-51.921, -23.421, -51.918, -23.418]);
        assert.equal(read.complete, true);
        const ids = keys.map(key => descriptor.idPrefix + key);
        assert.deepEqual(read.features.map(feature => feature.id), ids);
        for (const feature of read.features) assert.deepEqual(feature.geometry, geometry);
        const first = await source.queryIds(ids), second = await source.queryIds(ids);
        assert.deepEqual(first, second);
        assert.deepEqual(first.features.map(feature => feature.properties.sourceParcelId), keys);
        assert.deepEqual(first.absentIds, []);
        const before = calls;
        await assert.rejects(source.queryIds([descriptor.idPrefix + '1'.repeat(17)]));
        assert.equal(calls, before);
    });

    test(`${name}: a provider ignoring the municipality predicate fails closed`, async () => {
        const source = factory(descriptor, { fetchImpl: async () => Response.json({
            type: 'FeatureCollection', features: [{ type: 'Feature', geometry,
                properties: { OBJECTID: 1, CdLote_A: keys[0], CdMunicipioIBGE: '4100000' } }]
        }) });
        await assert.rejects(source.queryIds([descriptor.idPrefix + keys[0]]), /outside the configured/);
    });
}
