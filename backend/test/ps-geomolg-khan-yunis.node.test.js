// Exercises GeoMOLG's production factories, safe manifests and unchanged Z geometry without live downloads.
import test from 'node:test';
import assert from 'node:assert/strict';
import catalog from '../parcels/source-catalog.json' with { type: 'json' };
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = catalog.sources.find(source => source.id === 'ps-geomolg-parcelsregistered-11');
const bounds = [34.2957, 31.3235, 34.2959, 31.3237];
// Synthetic test geometry, deliberately extending outside the query envelope.
const geometry = { type: 'Polygon', coordinates: [[
    [34.2956, 31.3234, 0], [34.2960, 31.3234, 0],
    [34.2960, 31.3238, 0], [34.2956, 31.3238, 0], [34.2956, 31.3234, 0]
]] };
const parcelId = 'PS-GEOMOLG-PARCELSREGISTERED11-OBJECTID-472858';

function provider(factory, { incomplete = false, missingGeometry = false, limit = descriptor.maxResponseBytes } = {}) {
    const calls = [];
    const fetchImpl = async (input, init = {}) => {
        const url = new URL(input);
        assert.equal(url.origin + url.pathname,
            'https://orthophotos.geomolg.ps/adaptor/rest/services/ParcelsRegistered_11/MapServer/0/query');
        const params = new URLSearchParams(init.body || url.search);
        calls.push(params);
        assert.equal(params.get('outFields'), 'OBJECTID');
        assert.equal(params.has('geometryPrecision'), false);
        assert.equal(params.has('maxAllowableOffset'), false);
        assert.equal(params.has('quantizationParameters'), false);
        let payload;
        if (params.get('returnCountOnly') === 'true') payload = { count: 1 };
        else if (params.get('returnIdsOnly') === 'true') payload = {
            objectIdFieldName: 'OBJECTID', objectIds: incomplete ? [] : [472858]
        };
        else {
            assert.equal(params.get('objectIds'), '472858');
            assert.equal(params.get('returnGeometry'), 'true');
            assert.equal(params.get('outSR'), '4326');
            assert.equal(params.get('f'), 'geojson');
            assert.equal(params.has('resultOffset'), false);
            payload = { type: 'FeatureCollection', features: missingGeometry ? [] : [{
                type: 'Feature', properties: { OBJECTID: 472858 }, geometry
            }] };
        }
        // Real readable bodies exercise the production streamed-byte accounting path.
        return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' } });
    };
    return { calls, source: factory({ ...descriptor, maxResponseBytes: limit }, { fetchImpl }) };
}

for (const [runtime, factory] of [
    ['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]
]) {
    test(`GeoMOLG ${runtime} repeats exact OBJECTID reads with unchanged full Z geometry`, async () => {
        const { source, calls } = provider(factory);
        const first = await source.queryIds([parcelId]);
        const second = await source.queryIds([parcelId]);
        for (const result of [first, second]) {
            assert.equal(result.complete, true);
            assert.deepEqual(result.absentIds, []);
            assert.equal(result.features.length, 1);
            assert.equal(result.features[0].id, parcelId);
            assert.deepEqual(result.features[0].geometry, geometry);
            assert.deepEqual(result.features[0].properties.sourceProperties, { OBJECTID: 472858 });
        }
        assert.deepEqual(second, first);
        assert.equal(calls.length, 6);
        for (const call of calls.filter(params => !params.has('objectIds'))) {
            assert.equal(call.get('where'), 'OBJECTID IN (472858)');
            assert.equal(call.get('returnGeometry'), 'false');
        }
    });

    test(`GeoMOLG ${runtime} bounds queries retain complete intersecting polygons`, async () => {
        const { source, calls } = provider(factory);
        const result = await source.queryBounds(bounds);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features.map(feature => feature.geometry), [geometry]);
        assert.equal(calls.length, 3);
        for (const call of calls.slice(0, 2)) {
            assert.equal(call.get('geometry'), bounds.join(','));
            assert.equal(call.get('inSR'), '4326');
            assert.equal(call.get('spatialRel'), 'esriSpatialRelIntersects');
            assert.equal(call.get('returnGeometry'), 'false');
        }
    });

    test(`GeoMOLG ${runtime} rejects incomplete manifests and missing advertised polygons`, async () => {
        await assert.rejects(provider(factory, { incomplete: true }).source.queryIds([parcelId]), /object-ID list/);
        await assert.rejects(provider(factory, { missingGeometry: true }).source.queryIds([parcelId]), /omitted|incomplete/);
    });

    test(`GeoMOLG ${runtime} enforces actual response bytes and rejects foreign IDs before fetching`, async () => {
        await assert.rejects(provider(factory, { limit: 1 }).source.queryIds([parcelId]), /byte limit/);
        const { source, calls } = provider(factory);
        for (const value of ['OTHER-472858', descriptor.idPrefix + "472858 OR 1=1"]) {
            await assert.rejects(source.queryIds([value]), /different source|Invalid parcel ID/);
        }
        assert.equal(calls.length, 0);
    });
}
