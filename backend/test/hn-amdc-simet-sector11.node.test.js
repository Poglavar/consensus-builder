// Exercise the AMDC sector-11 profile through both production factories and the browser relay.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories, createBrowserProviderFetch } from '../parcels/browser-source-runtime.js';
import { validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';

const descriptor = JSON.parse(readFileSync(new URL('./fixtures/hn-amdc-simet-sector11-descriptor.json', import.meta.url)));
const ids = ['11-0045-011', '11-0045-012'];
// Synthetic geometry includes a hole and a second polygon; neither may be discarded or rounded.
const geometry = { type: 'MultiPolygon', coordinates: [
    [
        [[-87.203, 14.081], [-87.202, 14.081], [-87.202, 14.082], [-87.203, 14.082], [-87.203, 14.081]],
        [[-87.2028, 14.0812], [-87.2028, 14.0814], [-87.2026, 14.0814], [-87.2026, 14.0812], [-87.2028, 14.0812]]
    ],
    [[[-87.204, 14.081], [-87.2039, 14.081], [-87.2039, 14.0811], [-87.204, 14.0811], [-87.204, 14.081]]]
] };
const feature = id => ({ type: 'Feature', id: `lindero_de_predio_11_2025.${ids.indexOf(id) + 1}`,
    properties: { clave_cat: id, ogc_fid: ids.indexOf(id) + 1 }, geometry });
const response = (features, matched = features.length) => new Response(JSON.stringify({
    type: 'FeatureCollection', numberMatched: matched, numberReturned: features.length,
    crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:CRS::84' } }, features
}));

for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: AMDC uses exact cadastral keys, bounded paging and unchanged geometry`, async () => {
        const calls = [];
        const adapter = factory({ ...descriptor, pageSize: 1 }, { fetchImpl: async input => {
            const url = new URL(input), params = url.searchParams;
            calls.push(params);
            assert.equal(url.origin + url.pathname, descriptor.endpoint);
            assert.equal(params.get('typeNames'), descriptor.featureType);
            assert.equal(params.get('propertyName'), 'geometry,clave_cat');
            assert.equal(params.get('srsName'), 'CRS:84');
            assert.equal(params.get('sortBy'), 'clave_cat');
            assert.equal(params.get('count'), '1');
            const filter = params.get('cql_filter');
            assert.equal(params.get('bbox'), null);
            if (filter.includes(' IN ')) {
                assert.equal(filter, "(clave_cat <> 'S/N') AND (clave_cat IN ('11-0045-011'))");
                return response([feature(ids[0])]);
            }
            assert.equal(filter, "(clave_cat <> 'S/N') AND (BBOX(geometry,-87.2041,14.0809,-87.2019,14.0821,'CRS:84'))");
            return response([feature(ids[Number(params.get('startIndex'))])], 2);
        } });
        const bounds = await adapter.queryBounds([-87.2041, 14.0809, -87.2019, 14.0821]);
        assert.equal(bounds.complete, true);
        assert.deepEqual(bounds.features.map(f => f.id), ids.map(id => descriptor.idPrefix + id));
        const first = await adapter.queryIds([descriptor.idPrefix + ids[0]]);
        const second = await adapter.queryIds([descriptor.idPrefix + ids[0]]);
        assert.deepEqual(first, second);
        assert.deepEqual(first.features[0].geometry, geometry);
        assert.deepEqual(first.features[0].properties.sourceProperties, { clave_cat: ids[0] });
        assert.equal(first.features[0].properties.sourceParcelId, ids[0]);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(calls.filter(p => p.get('cql_filter').includes('BBOX')).map(p => p.get('startIndex')), ['0', '1']);
        const before = calls.length;
        await assert.rejects(adapter.queryIds(['OTHER-11-0045-011']), /different source/);
        await assert.rejects(adapter.queryIds([descriptor.idPrefix + "11-0045-011' OR 1=1"]), /Invalid parcel ID/);
        await assert.rejects(adapter.queryIds([descriptor.idPrefix + '17-0180-013']), /Invalid parcel ID/);
        await assert.rejects(adapter.queryIds([descriptor.idPrefix + 'S/N']), /Invalid parcel ID/);
        assert.equal(calls.length, before);
    });
}

test('AMDC rejects a repeated page instead of claiming complete bounds', async () => {
    const adapter = createParcelSource({ ...descriptor, pageSize: 1 }, {
        fetchImpl: async () => response([feature(ids[0])], 2)
    });
    await assert.rejects(adapter.queryBounds([-87.2041, 14.0809, -87.2019, 14.0821]), /repeated or omitted a feature ID/);
});

test('AMDC rejects an unnumbered placeholder if the provider ignores the numbered-parcel filter', async () => {
    const unnumbered = feature(ids[0]);
    unnumbered.properties.clave_cat = 'S/N';
    const adapter = createParcelSource(descriptor, { fetchImpl: async () => response([unnumbered]) });
    await assert.rejects(adapter.queryBounds([-87.2041, 14.0809, -87.2019, 14.0821]), /outside its configured attribute filter/);
});

test('AMDC browser relay preserves the bounded safe request and response limits', async () => {
    const url = new URL(descriptor.endpoint);
    url.search = new URLSearchParams({ service: 'WFS', request: 'GetFeature', version: '2.0.0',
        typeNames: descriptor.featureType, propertyName: 'geometry,clave_cat', srsName: 'CRS:84',
        outputFormat: 'application/json', count: '200', cql_filter: "(clave_cat <> 'S/N') AND (clave_cat IN ('11-0045-011'))" });
    let count = 0;
    const fetchImpl = createBrowserProviderFetch(descriptor, { relayBase: 'https://app.example/api', fetchImpl: async (input, init) => {
        count++;
        assert.equal(String(input), `https://app.example/api/parcel-provider-relay/${descriptor.id}`);
        const request = validateParcelProviderRelayRequest(descriptor.id, JSON.parse(init.body), { sources: [descriptor] });
        assert.equal(request.maxResponseBytes, 1048576);
        assert.equal(request.timeoutMs, 45000);
        return response([feature(ids[0])]);
    } });
    assert.equal((await fetchImpl(url)).status, 200);
    assert.equal(count, 1);
});
