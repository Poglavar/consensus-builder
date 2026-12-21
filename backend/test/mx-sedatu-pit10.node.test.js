// Verify Durango's safe CLAVE filters, exact identity and unchanged geometry in both runtimes.
import test from 'node:test';
import assert from 'node:assert/strict';
import descriptor from './fixtures/mx-sedatu-pit10-descriptor.json' with { type: 'json' };
import { createWfsParcelSource } from '../parcels/wfs-source.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const keys = ['10005046-0700000100000000074', '10005018-0100000100000000032'];
const ids = keys.map(key => descriptor.idPrefix + key);
const bounds = [-104.652, 24.048, -104.647, 24.053];
// Synthetic geometry covers holes and disconnected parts without duplicating live parcel proof.
const geometry = { type: 'MultiPolygon', coordinates: [
    [[[-104.651, 24.049], [-104.650, 24.049], [-104.650, 24.050], [-104.651, 24.049]],
        [[-104.6508, 24.0491], [-104.6506, 24.0491], [-104.6506, 24.0492], [-104.6508, 24.0491]]],
    [[[-104.649, 24.049], [-104.648, 24.049], [-104.648, 24.050], [-104.649, 24.049]]]
] };
function page(offset, transportId, changes = {}) {
    return new Response(JSON.stringify({ type: 'FeatureCollection', numberMatched: 2, numberReturned: 1,
        crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } },
        features: [{ type: 'Feature', id: `a__10_PARCELAS_RAN_2020.${transportId}`,
            properties: { CLAVE: keys[offset] }, geometry, ...changes }] }));
}

for (const [runtime, factory] of [['backend', createWfsParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: Durango pages safe filtered bounds and repeats exact native-key reads`, async () => {
        const requests = [];
        const source = factory({ ...descriptor, pageSize: 1 }, { fetchImpl: async url => {
            const parsed = new URL(url), params = parsed.searchParams;
            requests.push(params);
            assert.equal(parsed.origin + parsed.pathname, descriptor.endpoint);
            assert.equal(params.get('typeNames'), descriptor.featureType);
            assert.equal(params.get('version'), '2.0.0');
            assert.equal(params.get('propertyName'), 'the_geom,CLAVE');
            assert.equal(params.get('sortBy'), 'CLAVE');
            assert.equal(params.get('count'), '1');
            assert.equal(params.get('srsName'), 'CRS:84');
            // GeoServer rejects separate bbox + cql_filter parameters. Combine them in CQL.
            assert.equal(params.has('bbox'), false);
            assert.equal(params.get('cql_filter'), requests.length <= 2
                ? "(CLAVE IS NOT NULL) AND (BBOX(the_geom,-104.652,24.048,-104.647,24.053,'CRS:84'))"
                : `(CLAVE IS NOT NULL) AND (CLAVE IN ('${keys.join("','")}'))`);
            return page(Number(params.get('startIndex')), requests.length);
        } });
        const area = await source.queryBounds(bounds);
        const first = await source.queryIds(ids);
        const second = await source.queryIds(ids);
        assert.deepEqual(area.features.map(feature => feature.id), ids);
        assert.deepEqual(first, second, 'transport FID changes must not change native identity');
        assert.equal(first.complete, true);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(requests.map(params => params.get('startIndex')), ['0', '1', '0', '1', '0', '1']);
        // Different native keys with equal outlines are distinct parcels, not geometry duplicates to remove.
        assert.equal(first.features.length, 2);
        for (const feature of first.features) {
            assert.deepEqual(feature.geometry, geometry);
            assert.equal(feature.properties.sourceParcelId, feature.id.slice(descriptor.idPrefix.length));
            assert.deepEqual(Object.keys(feature.properties.sourceProperties), ['CLAVE']);
        }
    });

    test(`${runtime}: Durango rejects foreign or malformed keys before network access`, async () => {
        const source = factory(descriptor, { fetchImpl: async () => assert.fail('invalid ID reached provider') });
        for (const id of ['FOREIGN-' + keys[0], descriptor.idPrefix + keys[0].slice(1),
            descriptor.idPrefix + keys[0] + "' OR 1=1"]) {
            await assert.rejects(source.queryIds([id]), { status: 400 });
        }
    });

    test(`${runtime}: null CLAVE cannot fall back to a transport identity`, async () => {
        const source = factory({ ...descriptor, pageSize: 1 }, { fetchImpl: async () =>
            page(0, 123, { properties: { CLAVE: null } }) });
        await assert.rejects(source.queryBounds(bounds), /outside its configured attribute filter/);
    });

    test(`${runtime}: conflicting geometry for one CLAVE fails instead of replacing a parcel`, async () => {
        const source = factory({ ...descriptor, pageSize: 1 }, { fetchImpl: async url => {
            const offset = Number(new URL(url).searchParams.get('startIndex'));
            const changed = structuredClone(geometry);
            if (offset) changed.coordinates[0][0][1][0] += 0.0001;
            return page(offset, offset, { properties: { CLAVE: keys[0] }, geometry: changed });
        } });
        await assert.rejects(source.queryIds(ids), /conflicting geometry/);
    });
}
