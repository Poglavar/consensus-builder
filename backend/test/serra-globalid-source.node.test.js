// GeoSerra emits braced GlobalIDs; both runtimes must preserve identity and whole geometry.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createArcgisParcelSource } from '../parcels/arcgis-source.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const guid = 'CA34BA83-1994-4F2D-9166-0B5A7E8AE8ED';
const descriptor = {
    id: 'br-serra-geoserra-ctm-parcelamento-solo', adapter: 'arcgis',
    endpoint: 'https://mapas.serra.es.gov.br/server/rest/services/GeoSerra_v02/Parcelamento_de_Solo/FeatureServer/66',
    idField: 'GlobalID', idType: 'string', idQueryBraces: true,
    objectIdField: 'OBJECTID', idPrefix: 'BR-SERRA-GEOSERRA-',
    outFields: ['OBJECTID', 'GlobalID'], pageSize: 2000
};
const geometry = { type: 'Polygon', coordinates: [
    [[-40.261, -20.204], [-40.260, -20.204], [-40.260, -20.202], [-40.261, -20.202], [-40.261, -20.204]],
    [[-40.2608, -20.2038], [-40.2608, -20.2036], [-40.2606, -20.2036], [-40.2606, -20.2038], [-40.2608, -20.2038]]
] };

for (const [runtime, factory] of [['backend', createArcgisParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${runtime}: braced native GUIDs round-trip through exact and bbox reads unchanged`, async () => {
        const calls = [];
        const fetchImpl = async url => {
            const search = new URL(url).searchParams;
            calls.push(search);
            assert.equal(search.get('outFields'), 'OBJECTID,GlobalID');
            assert.equal(search.get('outSR'), '4326');
            return new Response(JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature',
                properties: { OBJECTID: 125567, GlobalID: `{${guid}}` }, geometry }] }));
        };
        const source = factory(descriptor, { fetchImpl });
        const id = `${descriptor.idPrefix}${guid}`;
        const first = await source.queryIds([id]);
        const second = await source.queryIds([id]);
        const bounds = await source.queryBounds([-40.261, -20.204, -40.260, -20.202]);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(first.features.map(feature => feature.id), [id]);
        assert.equal(first.features[0].properties.sourceParcelId, guid);
        assert.deepEqual(first.features[0].geometry, geometry);
        assert.deepEqual(second.features, first.features);
        assert.deepEqual(bounds.features, first.features);
        assert.equal(calls[0].get('where'), `GlobalID IN ('{${guid}}')`);
        assert.equal(calls[2].get('geometryType'), 'esriGeometryEnvelope');
    });
}

for (const malformed of [`{{${guid}}}`, `{${guid}`, `${guid}}`, '{not-a-guid}']) {
    test(`rejects malformed native GUID wrapper: ${malformed}`, async () => {
        const fetchImpl = async () => new Response(JSON.stringify({ type: 'FeatureCollection', features: [
            { type: 'Feature', properties: { OBJECTID: 125567, GlobalID: malformed }, geometry }
        ] }));
        await assert.rejects(createArcgisParcelSource(descriptor, { fetchImpl })
            .queryIds([`${descriptor.idPrefix}${guid}`]), /invalid native parcel ID/);
    });
}
