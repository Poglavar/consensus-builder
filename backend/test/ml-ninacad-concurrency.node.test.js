// NINACAD shares two provider slots across viewport, exact-ID and footprint reads in both runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const { descriptor } = JSON.parse(fs.readFileSync(new URL('./fixtures/ml-ninacad-segou.json', import.meta.url)));
const bounds = [-6.251, 13.428, -6.25, 13.429];
const geometry = { type: 'Polygon', coordinates: [[[-6.251, 13.428], [-6.25, 13.428],
    [-6.25, 13.429], [-6.251, 13.428]]] };
const deferred = () => {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
};
for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime} NINACAD bounds and exact reads share a bounded provider budget`, async () => {
        const started = [deferred(), deferred(), deferred()];
        const replies = [deferred(), deferred(), deferred()];
        let calls = 0, active = 0, maximumActive = 0;
        const source = factory({ ...descriptor, version: '1.1.0' }, { fetchImpl: async (_url, options) => {
            const index = calls++;
            maximumActive = Math.max(maximumActive, ++active);
            assert.equal(options.signal.aborted, false);
            started[index].resolve();
            await replies[index].promise;
            active--;
            return new Response(JSON.stringify({ type: 'FeatureCollection', totalFeatures: 0, features: [] }));
        } });
        const first = source.queryBounds(bounds);
        const second = source.queryGeometry(geometry);
        const third = source.queryIds(['ML-NINACAD-04101032433']);
        await Promise.all([started[0].promise, started[1].promise]);
        assert.equal(calls, 2, 'a third provider request must wait before its timeout starts');
        replies[0].resolve();
        await started[2].promise;
        replies[1].resolve(); replies[2].resolve();
        const results = await Promise.all([first, second, third]);
        assert.equal(maximumActive, 2);
        assert.equal(results.every(result => result.complete), true);
        assert.deepEqual(results[2].absentIds, ['ML-NINACAD-04101032433']);
    });
}
