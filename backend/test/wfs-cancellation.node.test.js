// A superseded viewport must release its WFS connection without cooling down later parcel reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWfsParcelSource } from '../parcels/wfs-source.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
import { withSourceControls } from '../parcels/source-controls.js';

const descriptor = {
    id: 'ml-sprdf-ninacad-parcelle-wfs', adapter: 'wfs',
    endpoint: 'https://geodata.sprdf.ml/geoserver/sifMali/ows',
    version: '1.1.0', featureType: 'sifMali:parcelle',
    geometryField: 'geom', requestProperties: true, outFields: ['ninacad'],
    idField: 'ninacad', idType: 'string', idPattern: '^[0-9]{11}$',
    idPrefix: 'ML-NINACAD-', pageSize: 1, maxResponseBytes: 1048576
};
const bounds = [-6.251, 13.428, -6.25, 13.429];
// Synthetic geometry only; no additional research polygon is retained.
const geometry = { type: 'Polygon', coordinates: [[[-6.251, 13.428], [-6.25, 13.428],
    [-6.25, 13.429], [-6.251, 13.428]]] };
const empty = () => new Response(JSON.stringify({ type: 'FeatureCollection', totalFeatures: 0, features: [] }));
const inputs = { queryBounds: bounds, queryIds: ['ML-NINACAD-04101032433'], queryGeometry: geometry };

for (const [runtime, factory] of [['backend', createWfsParcelSource], ['browser', browserParcelFactories.wfs]]) {
    for (const [method, input] of Object.entries(inputs)) {
        test(`${runtime} ${method} aborts provider I/O and permits a fresh read`, async () => {
            let providerSignal, release, started, reads = 0;
            const providerStarted = new Promise(resolve => { started = resolve; });
            const source = withSourceControls(factory(descriptor, { fetchImpl: async (url, { signal }) => {
                assert.equal(new URL(url).searchParams.get('propertyName'), 'geom,ninacad');
                if (++reads > 1) return empty();
                providerSignal = signal;
                started();
                return new Promise((resolve, reject) => {
                    release = () => resolve(empty());
                    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
                });
            } }));
            const controller = new AbortController();
            const reason = new DOMException('Viewport superseded', 'AbortError');
            const pending = source[method](input, { signal: controller.signal });
            // Observe the result immediately so cancellation cannot become an unhandled rejection.
            const outcome = pending.then(value => ({ value }), error => ({ error }));
            await providerStarted;
            controller.abort(reason);
            try { assert.equal(providerSignal.aborted, true, 'the actual fetch must receive cancellation'); }
            finally { release(); }
            assert.equal((await outcome).error, reason, 'caller cancellation must retain its identity');
            const fresh = source.queryBounds(bounds);
            assert.equal((await fresh).complete, true, 'cancellation must not trigger provider cooldown');
        });
    }

    test(`${runtime} rejects an already cancelled query without provider I/O`, async () => {
        let calls = 0;
        const source = factory(descriptor, { fetchImpl: async () => { calls++; return empty(); } });
        const signal = AbortSignal.abort(new DOMException('Viewport superseded', 'AbortError'));
        await assert.rejects(source.queryBounds(bounds, { signal }), error => error === signal.reason);
        assert.equal(calls, 0);
    });
}
