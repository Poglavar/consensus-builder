// Exercise Tepebaşı's municipal full-URL proxy in both runtimes, including relay confinement.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
import { validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';
import proj4 from 'proj4';

const descriptor = {
    id: 'tr-eskisehir-tepebasi-kentrehberi-parcels', adapter: 'wfs',
    endpoint: 'https://kent.tepebasi.bel.tr:8181/geoserver/wfs',
    wfsUrlProxy: 'https://kentrehberi.tepebasi.bel.tr:81/proxy.ashx',
    version: '1.1.0', featureType: 'smpns:MISMAP_NUM_KADASTRO_PARSEL',
    idField: 'ID', idType: 'integer', idPrefix: 'TR-TEPEBASI-', outFields: ['ID'],
    requestProperties: true, geometryField: 'GEOMETRY', pageSize: 1, maxResponseBytes: 1048576
};
const geometry = { type: 'Polygon', coordinates: [[[30.53, 39.77], [30.531, 39.77],
    [30.531, 39.771], [30.53, 39.77]]] };
const response = (nativeId, total) => new Response(JSON.stringify({ type: 'FeatureCollection',
    features: [{ type: 'Feature', id: `MISMAP_NUM_KADASTRO_PARSEL.${nativeId}`,
        properties: { ID: nativeId, ignored: 'not retained' }, geometry }],
    totalFeatures: total, numberMatched: total, numberReturned: 1 }));

for (const [name, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${name} wraps the entire safe WFS query, pages and repeats exact native reads`, async () => {
        const calls = [];
        const adapter = factory(descriptor, { fetchImpl: async input => {
            const outer = new URL(input);
            assert.equal(outer.origin + outer.pathname, descriptor.wfsUrlProxy);
            assert.deepEqual([...outer.searchParams.keys()], ['url']);
            validateParcelProviderRelayRequest(descriptor.id, { url: input }, { sources: [descriptor] });
            const target = new URL(outer.searchParams.get('url'));
            assert.equal(target.origin + target.pathname, descriptor.endpoint);
            const params = target.searchParams;
            calls.push(params);
            assert.equal(params.get('propertyName'), 'GEOMETRY,ID');
            assert.equal(params.get('typeName'), descriptor.featureType);
            assert.equal(params.get('sortBy'), 'ID');
            if (params.has('cql_filter')) {
                assert.equal(params.get('cql_filter'), '"ID" IN (412442569)');
                return response(412442569, 1);
            }
            return response(Number(params.get('startIndex')) ? 412438162 : 412442569, 2);
        } });
        const bounds = await adapter.queryBounds([30.529, 39.769, 30.532, 39.772]);
        assert.deepEqual(bounds.features.map(f => f.id), ['TR-TEPEBASI-412442569', 'TR-TEPEBASI-412438162']);
        assert.deepEqual(calls.slice(0, 2).map(p => p.get('startIndex')), ['0', '1']);
        const first = await adapter.queryIds(['TR-TEPEBASI-412442569']);
        const second = await adapter.queryIds(['TR-TEPEBASI-412442569']);
        assert.deepEqual(first, second);
        assert.deepEqual(first.features[0].geometry, geometry);
        assert.deepEqual(first.features[0].properties.sourceProperties, { ID: 412442569 });
        assert.deepEqual(first.absentIds, []);
    });
}

test('relay refuses other nested service hosts, paths and duplicate proxy arguments', () => {
    const allowed = new URL(descriptor.wfsUrlProxy);
    allowed.searchParams.set('url', descriptor.endpoint + '?service=WFS&request=GetFeature');
    assert.equal(validateParcelProviderRelayRequest(descriptor.id, { url: allowed.href },
        { sources: [descriptor] }).target.href, allowed.href);
    for (const endpoint of ['https://other.example/wfs', 'https://kent.tepebasi.bel.tr:8181/private',
        'http://kent.tepebasi.bel.tr:8181/geoserver/wfs', 'https://user:pass@kent.tepebasi.bel.tr:8181/geoserver/wfs']) {
        const bad = new URL(allowed); bad.searchParams.set('url', endpoint);
        assert.throws(() => validateParcelProviderRelayRequest(descriptor.id, { url: bad.href },
            { sources: [descriptor] }), /outside this source/);
    }
    allowed.searchParams.append('url', descriptor.endpoint);
    assert.throws(() => validateParcelProviderRelayRequest(descriptor.id, { url: allowed.href },
        { sources: [descriptor] }), /outside this source/);
});

test('invalid full-URL proxy configuration fails before a provider request', () => {
    for (const wfsUrlProxy of ['http://proxy.example/proxy', 'https://proxy.example/proxy?url=anything',
        'https://user:pass@proxy.example/proxy', 'https://proxy.example/proxy#fragment']) {
        assert.throws(() => createParcelSource({ ...descriptor, wfsUrlProxy }), /Invalid WFS full-URL proxy/);
    }
});

test('municipal unsorted first page avoids implicit offset sorting but still verifies pagination', async () => {
    const calls = [];
    const adapter = createParcelSource({ ...descriptor, omitSortBy: true }, { fetchImpl: async input => {
        const params = new URL(new URL(input).searchParams.get('url')).searchParams;
        calls.push(params);
        assert.equal(params.has('sortBy'), false);
        return response(calls.length === 1 ? 412442569 : 412438162, 2);
    } });
    const result = await adapter.queryBounds([30.529, 39.769, 30.532, 39.772]);
    assert.equal(calls[0].has('startIndex'), false);
    assert.equal(calls[1].get('startIndex'), '1');
    assert.equal(result.features.length, 2);
    const repeated = createParcelSource({ ...descriptor, omitSortBy: true }, {
        fetchImpl: async () => response(412442569, 2)
    });
    await assert.rejects(repeated.queryBounds([30.529, 39.769, 30.532, 39.772]), /repeated or omitted/);
});

for (const [name, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${name} sends the municipal viewer's projected bbox without editing returned geometry`, async () => {
        const bbox = [30.529, 39.769, 30.532, 39.772];
        const adapter = factory({ ...descriptor, boundsSrid: 3857 }, { fetchImpl: async input => {
            const target = new URL(new URL(input).searchParams.get('url'));
            const wire = target.searchParams.get('bbox').split(',');
            assert.equal(wire.pop(), 'EPSG:3857');
            assert.deepEqual(wire.map(Number), [...proj4('EPSG:4326', 'EPSG:3857', bbox.slice(0, 2)),
                ...proj4('EPSG:4326', 'EPSG:3857', bbox.slice(2))]);
            return response(412442569, 1);
        } });
        const read = await adapter.queryBounds(bbox);
        assert.deepEqual(read.features[0].geometry, geometry);
        assert.throws(() => factory({ ...descriptor, boundsSrid: 9999 }), /Invalid WFS bounds CRS/);
    });
}
