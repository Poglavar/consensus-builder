import test from 'node:test';
import assert from 'node:assert/strict';
import { createWfsParcelSource } from '../parcels/wfs-source.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const badId = '020060C000000000000000000080';
const descriptor = {
    id: 'ar-chaco-sit-parcelario-urbano-2021', adapter: 'wfs',
    endpoint: 'https://sit.chaco.gob.ar/geoserver/BASE_DES_TERR/ows',
    version: '1.0.0', featureType: 'BASE_DES_TERR:parcelario_urbano_2021',
    geometryField: 'geom', idField: 'ID_NOMENCL', idType: 'string',
    idPrefix: 'AR-CHACO-SIT-ID_NOMENCL-', outFields: ['ID_NOMENCL'],
    requestProperties: true, responseSrid: 4326,
    attributeExclusions: { ID_NOMENCL: [badId] },
    pageSize: 1, maxFeatures: 10, maxBboxKm2: 1, maxResponseBytes: 1048576
};
// Synthetic fixture, never used as source or qualification evidence.
const geometry = { type: 'MultiPolygon', coordinates: [
    [[[-58.9871, -27.4605], [-58.987, -27.4605], [-58.987, -27.4604],
        [-58.9871, -27.4604], [-58.9871, -27.4605]]]
] };
const row = nativeId => ({ type: 'Feature', id: `parcelario_urbano_2021.${nativeId}`,
    properties: { ID_NOMENCL: nativeId }, geometry });
function fixture(factory, pages) {
    const requests = [];
    const source = factory(descriptor, { fetchImpl: async url => {
        requests.push(new URL(url));
        assert.ok(pages.length, 'Unexpected provider request');
        const { ids, total = ids.length } = pages.shift();
        return new Response(JSON.stringify({ type: 'FeatureCollection', totalFeatures: total,
            numberReturned: ids.length, features: ids.map(row),
            crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::4326' } } }));
    } });
    return { source, requests };
}

for (const [runtime, factory] of [['backend', createWfsParcelSource], ['browser', browserParcelFactories.wfs]]) {
    test(`${runtime}: Chaco exact reads preserve string identity and full geometry across pages`, async () => {
        const ids = ['020010C000000000000024600055', '200010C000000000000024500001'];
        const canonical = ids.map(id => descriptor.idPrefix + id);
        const { source, requests } = fixture(factory, ids.map(id => ({ ids: [id], total: 2 })));
        const result = await source.queryIds(canonical);
        assert.equal(result.complete, true);
        assert.deepEqual(result.absentIds, []);
        assert.deepEqual(result.features.map(f => f.id), canonical);
        assert.deepEqual(result.features.map(f => f.geometry), ids.map(() => geometry));
        assert.deepEqual(requests.map(url => url.searchParams.get('startIndex')), ['0', '1']);
        for (const url of requests) {
            const p = url.searchParams;
            assert.equal(p.get('propertyName'), 'geom,ID_NOMENCL');
            assert.equal(p.get('typeName'), descriptor.featureType);
            assert.equal(p.get('srsName'), 'EPSG:4326');
            assert.equal(p.get('version'), '1.0.0');
            assert.ok(p.get('cql_filter').includes(`ID_NOMENCL <> '${badId}'`));
            assert.ok(p.get('cql_filter').includes(`ID_NOMENCL IN ('${ids.join("','")}')`));
        }
    });

    test(`${runtime}: Chaco bbox queries enforce the malformed-row exclusion`, async () => {
        const { source, requests } = fixture(factory, [{ ids: [badId] }]);
        await assert.rejects(source.queryBounds([-58.988, -27.461, -58.986, -27.459]),
            /outside its configured attribute filter/);
        const filter = requests[0].searchParams.get('cql_filter');
        assert.ok(filter.includes(`ID_NOMENCL <> '${badId}'`));
        assert.ok(filter.includes("BBOX(geom,-58.988,-27.461,-58.986,-27.459,'CRS:84')"));
    });
}
