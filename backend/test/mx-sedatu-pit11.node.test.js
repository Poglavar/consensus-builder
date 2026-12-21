// Verify RAN CLAVE identity, safe WFS paging and unchanged geometry in both runtimes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'mx-sedatu-pit11-parcelas-ran-2020-wfs', adapter: 'wfs',
    endpoint: 'https://ide.sedatu.gob.mx/geoserver/ows',
    featureType: 'geonode:a__11_PARCELAS_RAN_2020', version: '2.0.0',
    idField: 'CLAVE', idType: 'string', idPrefix: 'MX-RAN-PIT11-',
    idPattern: '^[0-9]{8}-[0-9]{19}$', outFields: ['CLAVE'],
    geometryField: 'the_geom', requestProperties: true,
    paginationIdentity: 'native-id', pageSize: 1, maxResponseBytes: 16777216
};
// Synthetic geometry with a hole; this fixture contains no downloaded parcel geometry.
const geometry = { type: 'MultiPolygon', coordinates: [[
    [[-101.337, 20.655], [-101.335, 20.655], [-101.335, 20.657], [-101.337, 20.657], [-101.337, 20.655]],
    [[-101.3368, 20.6552], [-101.3368, 20.6554], [-101.3366, 20.6554], [-101.3366, 20.6552], [-101.3368, 20.6552]]
]] };
const keys = ['11017028-0100000100000000010', '11017028-0100000100000000011'];
const rows = keys.map(CLAVE => ({ type: 'Feature', id: 'transport.fid', properties: { CLAVE }, geometry }));
const ids = keys.map(key => descriptor.idPrefix + key);

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`PIT11 ${runtime} reads native CLAVE pages with safe fields and exact geometry`, async () => {
        const requests = [];
        const source = factory(descriptor, { fetchImpl: async input => {
            const url = new URL(input);
            requests.push(url);
            const offset = Number(url.searchParams.get('startIndex'));
            return new Response(JSON.stringify({ type: 'FeatureCollection', numberMatched: 2,
                numberReturned: 1, features: rows.slice(offset, offset + 1) }));
        } });
        const first = await source.queryIds(ids), second = await source.queryIds(ids);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(first, second);
        assert.deepEqual(first.features.map(feature => feature.id), ids);
        assert.deepEqual(first.features.map(feature => feature.geometry), [geometry, geometry]);
        assert.deepEqual(first.features.map(feature => feature.properties.sourceProperties), keys.map(CLAVE => ({ CLAVE })));
        assert.deepEqual((await source.queryBounds([-101.337, 20.655, -101.335, 20.657])).features, first.features);
        assert.deepEqual(requests.map(url => url.searchParams.get('startIndex')), ['0', '1', '0', '1', '0', '1']);
        for (const url of requests) {
            assert.equal(url.origin + url.pathname, descriptor.endpoint);
            assert.equal(url.searchParams.get('propertyName'), 'the_geom,CLAVE');
            assert.equal(url.searchParams.get('srsName'), 'CRS:84');
            assert.equal(url.searchParams.get('sortBy'), 'CLAVE');
        }
        assert.equal(requests[0].searchParams.get('cql_filter'), `CLAVE IN ('${keys[0]}','${keys[1]}')`);
        const count = requests.length;
        await assert.rejects(source.queryIds([`${descriptor.idPrefix}${keys[0]}' OR 1=1`]));
        await assert.rejects(source.queryIds(['FOREIGN-' + keys[0]]));
        assert.equal(requests.length, count);
    });

    test(`PIT11 ${runtime} rejects duplicate native CLAVE even with equal geometry`, async () => {
        const source = factory({ ...descriptor, pageSize: 2 }, { fetchImpl: async () =>
            new Response(JSON.stringify({ type: 'FeatureCollection', numberMatched: 2, numberReturned: 2,
                features: [rows[0], { ...rows[0], id: 'different.transport.fid' }] })) });
        await assert.rejects(source.queryIds([ids[0]]), /repeated a native parcel ID/);
    });
}
