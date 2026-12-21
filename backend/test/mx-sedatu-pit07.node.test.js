// Exercise Chiapas CLAVE identity, safe requests and unchanged multipart geometry in both runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWfsParcelSource } from '../parcels/wfs-source.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'mx-sedatu-ran-pit07-chiapas-parcels-2020', adapter: 'wfs',
    endpoint: 'https://ide.sedatu.gob.mx/geoserver/ows', version: '1.0.0',
    featureType: 'geonode:a__07_PARCELAS_RAN_2020', geometryField: 'the_geom',
    idField: 'CLAVE', idType: 'string', idPrefix: 'MX-RAN-PIT07-',
    idPattern: '^[0-9]{8}-[0-9]{19}$', outFields: ['CLAVE'], requestProperties: true,
    pageSize: 1, idBatchSize: 3, maxResponseBytes: 16777216
};
const keys = ['07101002-0100000100000000001', '07101002-0100000100000000003'];
const ids = keys.map(key => descriptor.idPrefix + key);
// Synthetic geometry exercises holes and disconnected parts without copying source samples.
const geometry = { type: 'MultiPolygon', coordinates: [
    [[[-93.128, 16.718], [-93.127, 16.718], [-93.127, 16.719], [-93.128, 16.718]],
        [[-93.1278, 16.7181], [-93.1276, 16.7181], [-93.1276, 16.7182], [-93.1278, 16.7181]]],
    [[[-93.126, 16.718], [-93.125, 16.718], [-93.125, 16.719], [-93.126, 16.718]]]
] };

for (const [runtime, factory] of [['backend', createWfsParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: PIT7 bounds and independent exact reads preserve native keys and every ring`, async () => {
        const requests = [];
        const source = factory(descriptor, { fetchImpl: async url => {
            const parsed = new URL(url), params = parsed.searchParams;
            requests.push(params);
            assert.equal(parsed.origin + parsed.pathname, descriptor.endpoint);
            assert.equal(params.get('typeName'), descriptor.featureType);
            assert.equal(params.get('propertyName'), 'the_geom,CLAVE');
            assert.equal(params.get('srsName'), 'EPSG:4326');
            assert.equal(params.get('sortBy'), 'CLAVE');
            assert.equal(params.get('maxFeatures'), '1');
            assert.equal(params.get('count'), '1');
            if (params.has('cql_filter')) assert.equal(params.get('cql_filter'), `CLAVE IN ('${keys.join("','")}')`);
            else assert.equal(params.get('bbox'), '-93.129,16.717,-93.124,16.72,EPSG:4326');
            const offset = Number(params.get('startIndex'));
            return new Response(JSON.stringify({ type: 'FeatureCollection', totalFeatures: 2,
                crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::4326' } },
                features: [{ type: 'Feature', id: `a__07_PARCELAS_RAN_2020.${requests.length}`,
                    properties: { CLAVE: keys[offset] }, geometry }] }));
        } });
        const bounds = await source.queryBounds([-93.129, 16.717, -93.124, 16.72]);
        const first = await source.queryIds(ids), second = await source.queryIds(ids);
        assert.deepEqual(bounds.features.map(feature => feature.id), ids);
        assert.deepEqual(first, second);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(requests.map(params => params.get('startIndex')), ['0', '1', '0', '1', '0', '1']);
        for (const feature of first.features) {
            assert.deepEqual(feature.geometry, geometry);
            assert.equal(feature.properties.sourceParcelId, feature.id.slice(descriptor.idPrefix.length));
            assert.deepEqual(Object.keys(feature.properties.sourceProperties), ['CLAVE']);
        }
    });

    test(`${runtime}: PIT7 foreign or malformed IDs fail before requesting the provider`, async () => {
        const source = factory(descriptor, { fetchImpl: async () => assert.fail('invalid ID reached provider') });
        for (const id of ['MX-RAN-PIT15-' + keys[0], descriptor.idPrefix + keys[0].slice(1),
            descriptor.idPrefix + keys[0] + "' OR 1=1"]) await assert.rejects(source.queryIds([id]), { status: 400 });
    });
}
