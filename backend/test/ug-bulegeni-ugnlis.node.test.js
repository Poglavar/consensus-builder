// Verify Bulegeni's mixed UUID/numeric identities and whole native parcel rings in both runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fixture from './fixtures/ug-bulegeni-ugnlis-safe.json' with { type: 'json' };
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
import { UGN_SOURCE_ENDPOINT, UGN_FILTER_ENDPOINT, UGN_NATIVE_PROJECTION } from '../parcels/ugnlis-source.js';
import { fetchParcelProviderRelay, validateParcelProviderRelayRequest } from '../parcels/provider-relay.js';

const descriptor = {
    id: fixture.sourceId, adapter: 'ugnlis-parcel-search', endpoint: UGN_SOURCE_ENDPOINT,
    filterEndpoint: UGN_FILTER_ENDPOINT, idPrefix: 'UG-UGNLIS-BULEGENI-', idField: 'id', outFields: ['id'],
    selector: { caddistrict: 'cadreg12', county: 'cad_co_bulambuli', city: 'cad_twc_bulegeni' },
    municipalityLabel: fixture.municipality, sourceCrs: 'EPSG:21096', projection: UGN_NATIVE_PROJECTION,
    maxFeatures: 500, maxBboxKm2: 25, enumerationConcurrency: 1, browserTransport: 'relay'
};
const locators = [['4', '391'], ['5', '164'], ['5', '209']];

test('Bulegeni backend and browser bind selectors and freshly read all three complete boundaries', async () => {
    for (const browser of [false, true]) {
        let reads = 0;
        const nativeBefore = JSON.stringify(fixture.features);
        const providerFetch = async (url, init) => {
            const body = JSON.parse(init.body);
            for (const [key, value] of Object.entries(descriptor.selector)) assert.equal(body[key], value);
            assert.equal(body.road, '');
            let payload;
            if (String(url) === UGN_FILTER_ENDPOINT) {
                payload = body.isFilterPlot
                    ? locators.filter(([block]) => block === body.block).map(([, plot]) => ({ lot_number: plot }))
                    : [{ block_number: '4' }, { block_number: '5' }, { block_number: '' }];
            } else {
                reads++;
                const index = locators.findIndex(([block, plot]) => block === body.block && plot === body.plot);
                assert.ok(index >= 0);
                const feature = fixture.features[index];
                payload = { id: feature.id, cad_muni_tc_city: fixture.municipality,
                    geometry: JSON.stringify({ type: 'Feature', id: feature.id, geometry: feature.geometry, properties: {} }) };
            }
            return new Response(JSON.stringify(payload), { status: 201 });
        };
        const source = browser ? browserParcelFactories[descriptor.adapter](descriptor, {
            fetchImpl: (url, init) => fetchParcelProviderRelay(validateParcelProviderRelayRequest(descriptor.id,
                { url, method: init.method, headers: init.headers, body: init.body }, { sources: [descriptor] }),
            { providerFetch: (target, options) => providerFetch(target.href, options) })
        }) : createParcelSource(descriptor, { fetchImpl: providerFetch });
        const ids = fixture.features.map(feature => descriptor.idPrefix + feature.id);
        const bounds = await source.queryBounds([34.324, 1.289, 34.332, 1.297]);
        assert.equal(bounds.features.length, 3);
        assert.equal(bounds.coverage.citywideCompleteness, false);
        const first = await source.queryIds(ids), second = await source.queryIds(ids);
        assert.deepEqual(first.features, second.features);
        assert.ok(reads >= 9); // Directory plus two independent exact reads; also enforced through the browser relay.
        for (let index = 0; index < ids.length; index++) {
            const feature = first.features.find(row => row.id === ids[index]);
            assert.deepEqual(feature.properties.sourceProperties, { id: fixture.features[index].id });
            assert.equal(feature.geometry.coordinates[0][0].length, fixture.features[index].geometry.coordinates[0][0].length);
            const ring = feature.geometry.coordinates[0][0];
            assert.deepEqual(ring[0], ring.at(-1));
            assert.ok(ring.every(([lon, lat]) => lon > 34.32 && lon < 34.34 && lat > 1.28 && lat < 1.30));
        }
        assert.equal(JSON.stringify(fixture.features), nativeBefore);
        assert.equal((await source.queryBounds([34.334, 1.280, 34.336, 1.282])).features.length, 0);
    }
});
