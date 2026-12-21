import test from 'node:test';
import assert from 'node:assert/strict';
import { runtimeParcelSource } from '../parcels/sources.js';
import { createBrowserParcelRuntime } from '../parcels/browser-source-runtime.js';

const descriptor = {
    id: 'pe-cofopri-serfor-ide-lotes', adapter: 'arcgis',
    endpoint: 'https://geo.serfor.gob.pe/geoservicios/rest/services/Integracion/Int_IDE_COFOPRI/MapServer/2',
    idField: 'OBJECTID_1', objectIdField: 'OBJECTID_1', idType: 'integer',
    idPrefix: 'PE-COFOPRI-IDE-LOTES-OBJECTID_1-', outFields: ['OBJECTID_1', 'ID_DIST'],
    attributeFilters: { ID_DIST: '140101' }, maxConcurrentQueries: 1,
    maxResponseBytes: 16777216, timeoutMs: 45000
};
// Synthetic geometry; the source's research polygons remain in qualification evidence only.
const geometry = { type: 'Polygon', coordinates: [[[-1, -1], [0, -1], [0, 0], [-1, -1]]] };

for (const runtime of ['backend', 'browser']) {
    test(`COFOPRI ${runtime} serializes viewport and exact reads without changing native identity or geometry`, async t => {
        let active = 0, peak = 0;
        const requests = [];
        const fetchImpl = async (input, init) => {
            const params = new URL(input).searchParams;
            assert.equal(params.get('outFields'), 'OBJECTID_1,ID_DIST');
            assert.match(params.get('where'), /ID_DIST = '140101'/);
            assert.equal(params.get('outSR'), '4326');
            active++;
            peak = Math.max(peak, active);
            let release;
            const gate = new Promise(resolve => { release = resolve; });
            requests.push({ params, release });
            await gate;
            active--;
            assert.equal(init.credentials, runtime === 'browser' ? 'omit' : undefined);
            return new Response(JSON.stringify({ type: 'FeatureCollection', exceededTransferLimit: false,
                features: [{ type: 'Feature', properties: { OBJECTID_1: 6017, ID_DIST: '140101' }, geometry }] }));
        };
        let bounds, exact;
        if (runtime === 'backend') {
            t.mock.method(globalThis, 'fetch', fetchImpl);
            const adapter = runtimeParcelSource(descriptor);
            bounds = () => adapter.queryBounds([-1, -1, -0.999, -0.999]);
            exact = () => adapter.queryIds([descriptor.idPrefix + '6017']);
        } else {
            const source = { ...descriptor, id: 'custom.cofopri-concurrency' };
            const adapter = createBrowserParcelRuntime({ fetchImpl });
            bounds = () => adapter.query(source.id, 'queryBounds', [[-1, -1, -0.999, -0.999]], source);
            exact = () => adapter.query(source.id, 'queryIds', [[source.idPrefix + '6017']], source);
        }
        const first = bounds(), second = exact();
        // Advance async factory/queue creation; no provider response has been released yet.
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(requests.length, 1);
        assert.equal(requests[0].params.get('geometryType'), 'esriGeometryEnvelope');
        requests[0].release();
        const viewport = await first;
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(requests.length, 2);
        assert.match(requests[1].params.get('where'), /OBJECTID_1 IN \(6017\)/);
        assert.equal(requests[1].params.has('geometry'), false);
        requests[1].release();
        const result = await second;
        assert.equal(peak, 1);
        assert.equal(viewport.complete, true);
        assert.equal(result.complete, true);
        assert.deepEqual(result.absentIds, []);
        assert.equal(result.features[0].id, descriptor.idPrefix + '6017');
        assert.deepEqual(viewport.features[0].geometry, geometry);
        assert.deepEqual(result.features[0].geometry, geometry);
    });
}
