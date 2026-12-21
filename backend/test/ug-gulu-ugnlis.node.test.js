// Gulu's selector is distinct from Arua, and its provider reads must be serial.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import fixture from './fixtures/ug-gulu-ugnlis-safe.json' with { type: 'json' };
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
import { UGN_NATIVE_PROJECTION, UGN_FILTER_ENDPOINT } from '../parcels/ugnlis-source.js';
import { createProviderRelayFetch, fetchParcelProviderRelay, validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';

const descriptor = {
    id: fixture.sourceId, endpoint: fixture.endpoint, filterEndpoint: UGN_FILTER_ENDPOINT,
    adapter: 'ugnlis-parcel-search', selector: { caddistrict: 'cadreg4', county: 'cad_co_aswa', city: 'cad_mcp_gulu' },
    municipalityLabel: fixture.municipality, idField: 'id', outFields: ['id'], idPrefix: 'UG-UGNLIS-GULU-',
    sourceCrs: 'EPSG:21096', projection: UGN_NATIVE_PROJECTION, cityIds: ['gulu'],
    enumerationConcurrency: 1, maxFeatures: 500, maxBboxKm2: 25, browserTransport: 'relay'
};

test('Gulu backend and browser preserve whole polygons through serial selector and fresh UUID reads', async () => {
    for (const browser of [false, true]) {
        let active = 0, peak = 0, parcelReads = 0;
        const providerFetch = async (url, options) => {
            active++; peak = Math.max(peak, active);
            // Yield once so concurrent provider requests would overlap and fail the peak assertion.
            await Promise.resolve();
            try {
                const body = JSON.parse(options.body);
                assert.equal(body.caddistrict, 'cadreg4');
                assert.equal(body.county, 'cad_co_aswa');
                assert.equal(body.city, 'cad_mcp_gulu');
                let payload;
                if (String(url) === UGN_FILTER_ENDPOINT) payload = body.isFilterPlot
                    ? (body.block === '2' ? [{ lot_number: '18' }, { lot_number: '88' }] : [])
                    : [{ block_number: '2' }, { block_number: '3' }];
                else {
                    parcelReads++;
                    const nullBoundary = body.plot === '88';
                    const id = nullBoundary ? '10000000454999' : fixture.nativeId;
                    payload = { id, cad_muni_tc_city: fixture.municipality,
                        geometry: nullBoundary ? null : JSON.stringify({ type: 'Feature', id, geometry: fixture.geometry, properties: {} }) };
                }
                return new Response(JSON.stringify(payload), { status: 201 });
            } finally { active--; }
        };
        const source = browser ? browserParcelFactories[descriptor.adapter](descriptor, {
            fetchImpl: (url, init) => fetchParcelProviderRelay(validateParcelProviderRelayRequest(descriptor.id,
                { url, method: init.method, headers: init.headers, body: init.body }, { sources: [descriptor] }),
            { providerFetch: (target, options) => providerFetch(target.href, options) })
        }) : createParcelSource(descriptor, { fetchImpl: providerFetch });
        const id = `${descriptor.idPrefix}${fixture.nativeId}`;
        const read = await source.queryBounds([32.326, 2.7695, 32.3275, 2.771]);
        const first = await source.queryIds([id]), second = await source.queryIds([id]);
        assert.equal(peak, 1);
        assert.ok(parcelReads >= 4); // Enumeration plus independent exact reads, including browser relay.
        assert.equal(read.features.length, 1);
        assert.equal(read.coverage.nullGeometryCount, 1);
        assert.equal(read.coverage.citywideCompleteness, false);
        assert.deepEqual(first.features, second.features);
        assert.deepEqual(first.features[0].geometry, read.features[0].geometry);
        assert.equal(first.features[0].geometry.coordinates[0][0].length, fixture.geometry.coordinates[0][0].length);
        assert.equal(first.features[0].properties.sourceParcelId, fixture.nativeId);
        assert.deepEqual(first.features[0].properties.sourceProperties, { id: fixture.nativeId });
        const [longitude, latitude] = first.features[0].geometry.coordinates[0][0][0];
        assert.ok(longitude > 32.326 && longitude < 32.328 && latitude > 2.769 && latitude < 2.772);
        assert.deepEqual(fixture.geometry.coordinates[0][0][0], [425075.00287226, 306594.6932328]);
    }
});

test('UgNLIS relay pooling retains verified TLS and rejects private DNS before socket reuse', async () => {
    const requests = [];
    let publicDns = true, dnsReads = 0;
    const transport = createProviderRelayFetch({ keepAlive: true,
        lookupImpl: async () => { dnsReads++; return [{ address: publicDns ? '93.184.216.34' : '127.0.0.1', family: 4 }]; },
        requestImpl: (options, respond) => {
            requests.push(options);
            const stream = new PassThrough();
            stream.statusCode = 201; stream.headers = { 'content-type': 'application/json' };
            return Object.assign(new EventEmitter(), {
                destroy: () => stream.destroy(),
                end: () => queueMicrotask(() => { respond(stream); stream.end('{}'); })
            });
        }
    });
    try {
        for (let index = 0; index < 2; index++) {
            const response = await transport(new URL(fixture.endpoint));
            assert.deepEqual(await response.json(), {});
        }
        assert.equal(requests[0].agent, requests[1].agent);
        assert.equal(requests[0].agent.options.keepAlive, true);
        assert.equal(requests[0].rejectUnauthorized, true);
        assert.equal(requests[0].servername, 'api.mlhud.go.ug');
        const pinned = await new Promise((resolve, reject) => requests[0].lookup('api.mlhud.go.ug', {},
            (error, address) => error ? reject(error) : resolve(address)));
        assert.equal(pinned, '93.184.216.34');
        publicDns = false;
        await assert.rejects(transport(new URL(fixture.endpoint)), error => error.status === 403);
        assert.equal(dnsReads, 3);
        assert.equal(requests.length, 2);
    } finally { requests[0]?.agent.destroy(); }
});
