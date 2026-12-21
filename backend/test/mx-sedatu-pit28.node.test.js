import test from 'node:test';
import assert from 'node:assert/strict';
import { createWfsParcelSource } from '../parcels/wfs-source.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'mx-sedatu-ran-pit28-parcelas-2020', adapter: 'wfs',
    endpoint: 'https://ide.sedatu.gob.mx/geoserver/ows', version: '1.0.0',
    featureType: 'geonode:a__28_PARCELAS_RAN_2020', geometryField: 'the_geom',
    idField: 'CLAVE', idType: 'string', idPrefix: 'MX-SEDATU-RAN-PIT28-CLAVE-',
    idPattern: '^[0-9]{8}-[0-9]{19}$', outFields: ['CLAVE', 'DES_TIPOPR'],
    requestProperties: true, attributeFilters: { DES_TIPOPR: 'PARCELA' },
    pageSize: 1, idBatchSize: 3, maxResponseBytes: 16777216
};
const nativeIds = ['28032006-0400000100000000032', '28032006-0400000100000000028'];
const ids = nativeIds.map(id => descriptor.idPrefix + id);
// Synthetic geometry; retained first-party parcel proof stays in qualification evidence.
const geometry = { type: 'MultiPolygon', coordinates: [
    [[[-98.315, 25.999], [-98.314, 25.999], [-98.314, 26], [-98.315, 26], [-98.315, 25.999]]]
] };
function page(offset, kind = 'PARCELA') {
    return new Response(JSON.stringify({ type: 'FeatureCollection', totalFeatures: 2,
        crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::4326' } },
        features: [{ type: 'Feature', id: `a__28_PARCELAS_RAN_2020.${offset}`,
            properties: { CLAVE: nativeIds[offset], DES_TIPOPR: kind }, geometry }] }));
}

for (const [runtime, factory] of [['backend', createWfsParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: PIT28 filters both spatial and exact reads to agrarian parcels`, async () => {
        const requests = [];
        const source = factory(descriptor, { fetchImpl: async url => {
            const parsed = new URL(url), params = parsed.searchParams;
            requests.push(params);
            assert.equal(parsed.origin + parsed.pathname, descriptor.endpoint);
            assert.equal(params.get('typeName'), descriptor.featureType);
            assert.equal(params.get('propertyName'), 'the_geom,CLAVE,DES_TIPOPR');
            assert.equal(params.get('srsName'), 'EPSG:4326');
            assert.equal(params.get('sortBy'), 'CLAVE');
            const filter = params.get('cql_filter');
            assert.ok(filter.startsWith("(DES_TIPOPR = 'PARCELA') AND ("));
            assert.ok(filter.includes('BBOX(the_geom,') || filter.includes(`CLAVE IN ('${nativeIds.join("','")}')`));
            return page(Number(params.get('startIndex')));
        } });
        const bounds = await source.queryBounds([-98.316, 25.998, -98.313, 26.001]);
        const first = await source.queryIds(ids), second = await source.queryIds(ids);
        assert.deepEqual(bounds.features.map(feature => feature.id), ids);
        assert.deepEqual(first, second);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(requests.map(params => params.get('startIndex')), ['0', '1', '0', '1', '0', '1']);
        for (const feature of first.features) {
            assert.deepEqual(feature.geometry, geometry);
            assert.equal(feature.properties.sourceParcelId, feature.id.slice(descriptor.idPrefix.length));
        }
    });

    test(`${runtime}: PIT28 rejects NO VALIDO when the provider ignores its filter`, async () => {
        const source = factory(descriptor, { fetchImpl: async () => page(0, 'NO VALIDO') });
        await assert.rejects(source.queryIds(ids), /outside its configured attribute filter/);
    });
}
