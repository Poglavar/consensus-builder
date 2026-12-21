// Verify Salvador's native development/block/lot identity through both production factories.
import fs from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const sample = JSON.parse(fs.readFileSync(new URL('./fixtures/br-salvador-sefaz-native-lots.geojson', import.meta.url)));
const descriptor = {
    id: 'br-salvador-geosalvador-sefaz-parcelamentos-lotes', adapter: 'arcgis',
    endpoint: 'https://geo.salvador.ba.gov.br/arcgis/rest/services/SEFAZ/Parcelamentos__Acervo_SEFAZ/MapServer/18',
    idPrefix: 'BR-SALVADOR-SEFAZ-', objectIdField: 'OBJECTID_1',
    idFields: ['IDLOTEAMEN', 'CDQUADRA', 'NOLOTE'],
    idFieldTypes: { IDLOTEAMEN: 'integer', CDQUADRA: 'string', NOLOTE: 'string' },
    outFields: ['OBJECTID_1', 'IDLOTEAMEN', 'CDQUADRA', 'NOLOTE'],
    attributeNotNull: ['IDLOTEAMEN', 'CDQUADRA', 'NOLOTE'], queryFormat: 'geojson'
};
const ids = ['14A', '15', '16'].map(lot => `BR-SALVADOR-SEFAZ-159~C~${lot}`);

for (const [name, factory] of [
    ['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]
]) describe(`Salvador SEFAZ ${name} factory`, () => {
    it('reads safe native tuples and preserves polygons when transport OIDs change', async () => {
        const calls = [];
        const source = factory(descriptor, { fetchImpl: async url => {
            calls.push(new URL(url));
            const response = structuredClone(sample);
            // Simulate transport OID reassignment, without changing native identity or geometry.
            if (calls.length > 1) for (const row of response.features) {
                row.id += 1000;
                row.properties.OBJECTID_1 += 1000;
            }
            return new Response(JSON.stringify(response), { headers: { 'Content-Type': 'application/geo+json' } });
        } });
        const first = await source.queryIds(ids);
        const second = await source.queryIds(ids);
        assert.equal(first.complete, true);
        assert.equal(second.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(first.features.map(row => row.id), ids);
        assert.deepEqual(second.features.map(row => row.id), ids);
        assert.deepEqual(first.features.map(row => row.geometry), sample.features.map(row => row.geometry));
        assert.deepEqual(second.features.map(row => row.geometry), first.features.map(row => row.geometry));
        assert.deepEqual(first.features.map(row => row.properties.sourceParcelId), ['159~C~14A', '159~C~15', '159~C~16']);
        assert.equal(calls.length, 2);
        for (const url of calls) {
            assert.equal(url.pathname, '/arcgis/rest/services/SEFAZ/Parcelamentos__Acervo_SEFAZ/MapServer/18/query');
            assert.equal(url.searchParams.get('outFields'), descriptor.outFields.join(','));
            assert.equal(url.searchParams.get('outSR'), '4326');
            assert.ok(url.searchParams.get('where').includes("IDLOTEAMEN = 159 AND CDQUADRA = 'C' AND NOLOTE = '14A'"));
        }
    });

    it('rejects a fractional development key instead of fabricating an integer identity', async () => {
        const response = structuredClone(sample);
        response.features[0].properties.IDLOTEAMEN = 159.5;
        const source = factory(descriptor, { fetchImpl: async () => new Response(JSON.stringify(response)) });
        await assert.rejects(source.queryIds(ids), /invalid native parcel ID/i);
    });
});
