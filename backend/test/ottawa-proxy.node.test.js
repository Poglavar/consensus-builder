// Exercise GeoOttawa's nested parcel URL, stable PIN reads and fixed-source browser relay.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createArcgisParcelSource } from '../parcels/arcgis-source.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
import { validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';
import { OTTAWA_SOURCE_ID, OTTAWA_ENDPOINT, OTTAWA_REFERER } from '../parcels/ottawa-proxy.js';

const descriptor = { id: OTTAWA_SOURCE_ID, adapter: 'arcgis', endpoint: OTTAWA_ENDPOINT,
    idField: 'PIN', idType: 'string', idPattern: '^[0-9]{9}$', objectIdField: 'OBJECTID',
    idPrefix: 'CA-ON-OTTAWA-', outFields: ['OBJECTID', 'PIN'], boundsQueryMode: 'object-ids',
    idsQueryMode: 'object-ids', browserTransport: 'relay', pageSize: 100, maxResponseBytes: 16777216 };
const id = descriptor.idPrefix + '040870094';
const geometry = { type: 'Polygon', coordinates: [[[-75.707, 45.394], [-75.706, 45.394],
    [-75.706, 45.395], [-75.707, 45.394]]] };
const catalog = { sources: [descriptor] };

test('backend and registered browser ArcGIS factory preserve nested query and exact PIN geometry', async () => {
    for (const factory of [createArcgisParcelSource, browserParcelFactories.arcgis]) {
        const requests = [];
        const source = factory(descriptor, { fetchImpl: async (url, init) => {
            assert.ok(url.startsWith(`${OTTAWA_ENDPOINT}/query?`));
            assert.equal(init.headers.Referer, OTTAWA_REFERER);
            assert.equal(init.method, undefined);
            const relay = validateParcelProviderRelayRequest(descriptor.id, {
                url, headers: init.headers
            }, catalog);
            assert.equal(relay.target.href, url);
            const p = new URLSearchParams(url.slice(`${OTTAWA_ENDPOINT}/query?`.length));
            assert.ok(['OBJECTID', 'OBJECTID,PIN'].includes(p.get('outFields')));
            assert.ok(['1=1', "PIN IN ('040870094')"].includes(p.get('where')));
            requests.push(p);
            const data = p.get('returnCountOnly') === 'true' ? { count: 1 }
                : p.get('returnIdsOnly') === 'true' ? { objectIdFieldName: 'OBJECTID', objectIds: [17] }
                : { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {
                    OBJECTID: 17, PIN: '040870094' }, geometry }] };
            return new Response(JSON.stringify(data));
        } });
        const first = await source.queryIds([id]), second = await source.queryIds([id]);
        assert.equal(first.complete, true);
        assert.deepEqual(first.features.map(f => f.id), [id]);
        assert.deepEqual(first.features[0].geometry, geometry);
        assert.deepEqual(first, second);
        assert.equal(requests.length, 6);
    }
});

test('Ottawa relay refuses other inner services, unsafe fields, credentials and alternate referrers', () => {
    const url = `${OTTAWA_ENDPOINT}/query?where=1%3D1&outFields=OBJECTID%2CPIN&returnGeometry=true&outSR=4326&f=geojson`;
    const headers = { Referer: OTTAWA_REFERER };
    assert.equal(validateParcelProviderRelayRequest(descriptor.id, { url, headers }, catalog).target.href, url);
    for (const bad of [url.replace('/MapServer/3', '/MapServer/4'),
        url.replace('https://maps.ottawa.ca/arcgis', 'https://example.com/arcgis'),
        url.replace('OBJECTID%2CPIN', '*'), `${url}&token=private`, `${url}&outFields=OWNER`,
        url.replace('/proxy/proxy.ashx?', '/proxy/proxy.ashx?url=')]) {
        assert.throws(() => validateParcelProviderRelayRequest(descriptor.id, { url: bad, headers }, catalog));
    }
    for (const request of [{ url }, { url, headers: { Referer: 'https://example.com/' } },
        { url, headers, method: 'POST', body: 'where=1=1' }, { url, headers, redirect: 'follow' }]) {
        assert.throws(() => validateParcelProviderRelayRequest(descriptor.id, request, catalog));
    }
});
