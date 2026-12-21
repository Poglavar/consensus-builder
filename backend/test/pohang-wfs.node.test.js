// Verify Pohang's PNU contract in backend and browser, preserving rings during projection.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import proj4 from 'proj4';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = JSON.parse(readFileSync(new URL('./fixtures/pohang-wfs-descriptor.json', import.meta.url)));
const pnu = ['4711110700100010001', '4711110700100010062'];
const project = p => proj4('EPSG:4326', descriptor.projection, p);
const ring = (w, s, e, n) => [[w,s],[e,s],[e,n],[w,n],[w,s]].map(project);
const geometries = [
    { type: 'MultiPolygon', coordinates: [[ring(129.38,36.02,129.381,36.021), ring(129.3801,36.0201,129.3802,36.0202)],
        [ring(129.382,36.022,129.383,36.023)]] },
    { type: 'MultiPolygon', coordinates: [[ring(129.39,36.03,129.391,36.031)]] }
];
function provider(calls) {
    return async url => {
        const q = new URL(url).searchParams;
        calls.push(q);
        assert.equal(q.get('propertyName'), 'GEOM,PNU');
        assert.equal(q.get('srsName'), 'EPSG:5187');
        assert.equal(q.get('typeName'), 'uis:LP_PA_CBND');
        assert.equal(q.get('sortBy'), 'PNU');
        const rows = pnu.map((PNU, i) => ({ type: 'Feature', id: `LP_PA_CBND.${calls.length * 100 + i}`,
            properties: { PNU }, geometry: geometries[i] }));
        const selected = q.has('bbox') ? rows : rows.filter(row => q.get('cql_filter').includes(row.properties.PNU));
        const start = Number(q.get('startIndex'));
        return new Response(JSON.stringify({ type: 'FeatureCollection', totalFeatures: selected.length - start,
            features: selected.slice(start, start + Number(q.get('maxFeatures'))),
            crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::5187' } } }));
    };
}
for (const [runtime, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: complete native bbox pages retain only real intersections and all source rings`, async () => {
        const calls = [];
        const source = factory({ ...descriptor, pageSize: 1 }, { fetchImpl: provider(calls) });
        const bbox = [129.3803,36.0203,129.3804,36.0204];
        const result = await source.queryBounds(bbox);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features.map(f => f.id), [descriptor.idPrefix + pnu[0]]);
        assert.deepEqual(calls.map(q => q.get('startIndex')), ['0','1']);
        const wire = calls[0].get('bbox').split(',');
        assert.equal(wire.pop(), 'EPSG:5187');
        const corners = [[bbox[0],bbox[1]],[bbox[2],bbox[1]],[bbox[2],bbox[3]],[bbox[0],bbox[3]]].map(project);
        assert.deepEqual(wire.map(Number), [Math.min(...corners.map(p=>p[0])), Math.min(...corners.map(p=>p[1])),
            Math.max(...corners.map(p=>p[0])), Math.max(...corners.map(p=>p[1]))]);
        const expected = geometries[0].coordinates.map(poly => poly.map(r => r.map(p => proj4(descriptor.projection,'EPSG:4326',p))));
        assert.deepEqual(result.features[0].geometry.coordinates, expected);
        assert.deepEqual(result.features[0].properties.sourceProperties, { PNU: pnu[0] });
    });
    test(`${runtime}: exact reads use PNU despite changing transport FIDs and report genuine absence`, async () => {
        const calls = [], fetchImpl = provider(calls), ids = pnu.map(p => descriptor.idPrefix + p);
        const first = await factory(descriptor, { fetchImpl }).queryIds(ids);
        const second = await factory(descriptor, { fetchImpl }).queryIds(ids);
        assert.deepEqual(first, second);
        assert.equal(calls[0].get('cql_filter'), `PNU IN ('${pnu[0]}','${pnu[1]}')`);
        assert.deepEqual(first.features.map(f=>f.id), ids);
        const absent = descriptor.idPrefix + '4711199999199999999';
        const result = await factory(descriptor, { fetchImpl }).queryIds([absent]);
        assert.deepEqual(result.absentIds, [absent]);
        assert.equal(result.complete, true);
        await assert.rejects(factory(descriptor, { fetchImpl }).queryIds(['KR-OTHER-PNU-' + pnu[0]]), /different source/);
        await assert.rejects(factory(descriptor, { fetchImpl }).queryIds([descriptor.idPrefix + '1']), /Invalid parcel ID/);
    });
    test(`${runtime}: connection retry is bounded and shares the original query deadline`, async () => {
        const calls = [], signals = [];
        const respond = provider(calls);
        const source = factory(descriptor, { fetchImpl: async (url, init) => {
            signals.push(init.signal);
            if (signals.length === 1) throw Object.assign(new TypeError('fetch failed'), {
                cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } });
            return respond(url);
        } });
        const result = await source.queryIds([descriptor.idPrefix + pnu[0]]);
        assert.equal(result.complete, true);
        assert.equal(signals.length, 2);
        assert.equal(signals[0], signals[1]);
        let failures = 0;
        await assert.rejects(factory(descriptor, { fetchImpl: async () => {
            failures++;
            throw Object.assign(new Error('temporary DNS'), { code: 'EAI_AGAIN' });
        } }).queryIds([descriptor.idPrefix + pnu[0]]), /unavailable/);
        assert.equal(failures, 2);
        let httpCalls = 0;
        await assert.rejects(factory(descriptor, { fetchImpl: async () => {
            httpCalls++;
            return new Response('', { status: 403 });
        } }).queryIds([descriptor.idPrefix + pnu[0]]), /blocked/);
        assert.equal(httpCalls, 1);
    });
}

test('connection retry configuration fails closed', () => {
    for (const connectRetries of [-1, 3, '1', 1.5]) {
        assert.throws(() => createParcelSource({ ...descriptor, connectRetries }), /Invalid WFS/);
    }
});

test('remaining-count paging rejects drifting totals and malformed source modes', async () => {
    for (const matchCountMode of [null, 'unknown', true]) {
        assert.throws(() => createParcelSource({ ...descriptor, matchCountMode }), /Invalid WFS/);
    }
    assert.throws(() => createParcelSource({ ...descriptor, version: '2.0.0' }), /Invalid WFS/);
    const valid = provider([]);
    const source = createParcelSource({ ...descriptor, pageSize: 1 }, { fetchImpl: async (url, init) => {
        const response = await valid(url, init);
        const data = await response.json();
        if (new URL(url).searchParams.get('startIndex') === '1') data.totalFeatures++;
        return new Response(JSON.stringify(data));
    } });
    await assert.rejects(source.queryBounds([129.38,36.02,129.381,36.021]), /changing match counts/);
});
