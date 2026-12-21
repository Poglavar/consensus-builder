// Exercise Guangxi's composite parcel identity and complete Esri-JSON reads in both runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import catalog from '../parcels/source-catalog.json' with { type: 'json' };
import { createArcgisParcelSource } from '../parcels/arcgis-source.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = catalog.sources.find(source => source.id === 'cn-gx-tianditu-zongdi-natural-building');
// Synthetic clockwise rings near Wuzhou; these are test shapes, not retained source proof.
const ring = [[111.266, 23.488], [111.266, 23.491], [111.269, 23.491], [111.269, 23.488], [111.266, 23.488]];
const row = (oid, zdid = '45040001210093884') => ({ attributes: { OBJECTID: oid, ZDID: zdid },
    geometry: { rings: [structuredClone(ring)] } });
const parcelId = (oid, zdid = '45040001210093884') => `${descriptor.idPrefix}${zdid}~${oid}`;

function provider(factory, { incompleteManifest = false, missingGeometry = false, truncated = false } = {}) {
    const rows = [row(4265796), row(4265797)], calls = [];
    const fetchImpl = async (input, init = {}) => {
        const url = new URL(input), params = new URLSearchParams(init.body || url.search);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        calls.push(params);
        assert.equal(params.get('where'), '1=1');
        const objects = params.get('objectIds')?.split(',').map(Number);
        const selected = objects ? rows.filter(feature => objects.includes(feature.attributes.OBJECTID)) : rows;
        let payload;
        if (params.has('returnCountOnly') || params.has('returnIdsOnly')) {
            assert.equal(params.get('outFields'), 'OBJECTID');
            assert.equal(params.get('returnGeometry'), 'false');
            payload = params.has('returnCountOnly') ? { count: selected.length } : {
                objectIdFieldName: 'OBJECTID',
                objectIds: selected.slice(incompleteManifest ? 1 : 0).map(feature => feature.attributes.OBJECTID)
            };
        } else {
            assert.equal(params.get('outFields'), 'ZDID,OBJECTID');
            assert.equal(params.get('f'), 'json');
            assert.equal(params.get('returnGeometry'), 'true');
            assert.equal(params.get('outSR'), '4326');
            assert.ok(objects && objects.length <= 1, 'geometry reads must use bounded object-ID batches');
            for (const field of ['geometryPrecision', 'maxAllowableOffset', 'quantizationParameters', 'resultOffset']) {
                assert.equal(params.has(field), false, `${field} must not change or page the source geometry`);
            }
            payload = { geometryType: 'esriGeometryPolygon', spatialReference: { wkid: 4326 },
                exceededTransferLimit: truncated, features: missingGeometry ? [] : selected };
        }
        return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' } });
    };
    // One-row batches force the full manifest path. Disable pacing only for this in-memory provider.
    return { rows, calls, source: factory({ ...descriptor, pageSize: 1, minRequestIntervalMs: undefined }, { fetchImpl }) };
}

for (const [runtime, factory] of [['backend', createArcgisParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${runtime}: bounded enumeration preserves duplicate ZDID records and full rings`, async () => {
        const { source, calls } = provider(factory);
        const bbox = [111.267, 23.489, 111.268, 23.49];
        const result = await source.queryBounds(bbox);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features.map(feature => feature.id), [parcelId(4265796), parcelId(4265797)]);
        assert.equal(calls.length, 4);
        assert.equal(calls[0].get('geometry'), bbox.join(','));
        assert.equal(calls[0].get('spatialRel'), 'esriSpatialRelIntersects');
        for (const feature of result.features) {
            assert.deepEqual(feature.geometry, { type: 'Polygon', coordinates: [ring] });
            assert.equal(feature.properties.parcelNumber, '45040001210093884');
            assert.deepEqual(Object.keys(feature.properties.sourceProperties).sort(), ['OBJECTID', 'ZDID']);
        }
    });

    test(`${runtime}: cold exact reads repeat without viewport state and reject a recycled OID`, async () => {
        const { source, rows, calls } = provider(factory);
        const requested = [parcelId(4265796)];
        const first = await source.queryIds(requested);
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(first.features.map(feature => feature.id), requested);
        assert.deepEqual(first.features[0].geometry, { type: 'Polygon', coordinates: [ring] });
        assert.deepEqual((await source.queryIds(requested)).features, first.features);
        assert.equal(calls.length, 6, 'repeat reads must independently reach the provider');
        assert.ok(calls.every(params => params.get('objectIds') === '4265796' && !params.has('geometry')));
        rows[0].attributes.ZDID = '45040001210093885';
        const recycled = await source.queryIds(requested);
        assert.equal(recycled.complete, true);
        assert.deepEqual(recycled.features, []);
        assert.deepEqual(recycled.absentIds, requested);
    });

    test(`${runtime}: incomplete manifests and geometry batches fail rather than asserting absence`, async () => {
        const requested = [parcelId(4265796)];
        await assert.rejects(provider(factory, { incompleteManifest: true }).source.queryIds(requested), /object-ID list/);
        await assert.rejects(provider(factory, { missingGeometry: true }).source.queryIds(requested), /object-ID paging/);
        await assert.rejects(provider(factory, { truncated: true }).source.queryIds(requested), /object-ID paging/);
    });

    test(`${runtime}: malformed and foreign composite IDs fail before provider I/O`, async () => {
        const { source, calls } = provider(factory);
        for (const id of ['foreign:1', `${descriptor.idPrefix}45040001210093884~04265796`,
            `${descriptor.idPrefix}45040001210093884~4265796~extra`, `${descriptor.idPrefix}bad%~4265796`]) {
            await assert.rejects(source.queryIds([id]), /different source|Invalid parcel ID/);
        }
        assert.equal(calls.length, 0);
    });
}
