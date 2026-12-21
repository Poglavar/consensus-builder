// Checks Walloon CAPAKEY transport, unchanged geometry and paging through both production factories.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const { descriptor } = JSON.parse(readFileSync(new URL('./fixtures/be-wallonie-cadmap.json', import.meta.url)));
const keys = ['62810C1315/00E000', '62810C0735/00_000'];
// Synthetic geometry exercises holes and multipart preservation without retaining more source polygons.
const square = (x, y, d) => [[x,y],[x+d,y],[x+d,y+d],[x,y+d],[x,y]];
const geometry = { type: 'MultiPolygon', coordinates: [
    [square(5.578,50.646,0.0002), square(5.57805,50.64605,0.00005).reverse()],
    [square(5.579,50.647,0.0001)]
] };
function provider(factory = createParcelSource) {
    const rows = keys.map((CAPAKEY, index) => ({ type:'Feature', properties:{ OBJECTID:index + 1, CAPAKEY }, geometry }));
    const calls = [];
    const fetchImpl = async (input, init = {}) => {
        const url = new URL(input), params = new URLSearchParams(init.body || url.search);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        assert.equal(params.get('outFields'), 'OBJECTID,CAPAKEY');
        assert.equal(params.get('outSR'), '4326');
        assert.equal(params.get('f'), 'geojson');
        for (const name of ['geometryPrecision','maxAllowableOffset','quantizationParameters']) assert.equal(params.has(name), false);
        calls.push(params);
        const requested = [...params.get('where').matchAll(/'([^']+)'/g)].map(match => match[1]);
        const selected = requested.length ? rows.filter(row => requested.includes(row.properties.CAPAKEY)) : rows;
        const offset = Number(params.get('resultOffset')), count = Number(params.get('resultRecordCount'));
        return new Response(JSON.stringify({ type:'FeatureCollection', features:selected.slice(offset, offset + count) }), {
            status:200, headers:{ 'Content-Type':'application/geo+json' }
        });
    };
    return { rows, calls, source:factory({ ...descriptor, pageSize:1 }, { fetchImpl }) };
}
for (const [label, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${label}: exact CAPAKEY reads preserve slashes, underscore references, holes and multipart geometry after OID reassignment`, async () => {
        const { source, rows, calls } = provider(factory), ids = keys.map(key => descriptor.idPrefix + key);
        const first = await source.queryIds(ids);
        rows.forEach(row => { row.properties.OBJECTID += 100; });
        const second = await source.queryIds(ids);
        for (const result of [first, second]) {
            assert.equal(result.complete, true);
            assert.deepEqual(result.absentIds, []);
            assert.deepEqual(result.features.map(row => row.id), ids);
            for (const row of result.features) {
                assert.deepEqual(row.geometry, geometry);
                assert.equal(row.properties.sourceParcelId, row.id.slice(descriptor.idPrefix.length));
                assert.deepEqual(Object.keys(row.properties.sourceProperties).sort(), ['CAPAKEY','OBJECTID']);
            }
        }
        assert.equal(calls[0].get('where'), "CAPAKEY IN ('62810C1315/00E000','62810C0735/00_000')");
        assert.deepEqual(calls.map(call => Number(call.get('resultOffset'))), [0,1,2,0,1,2]);
    });
}
test('Walloon bounds queries send WGS84 longitude/latitude and preserve full intersecting outlines', async () => {
    const { source, calls } = provider();
    const bounds = [5.578,50.646,5.579,50.647];
    const result = await source.queryBounds(bounds);
    assert.equal(result.complete, true);
    assert.equal(result.features.length, 2);
    assert.deepEqual(result.features[0].geometry, geometry);
    assert.equal(calls[0].get('geometry'), bounds.join(','));
    assert.equal(calls[0].get('inSR'), '4326');
    assert.equal(calls[0].get('geometryType'), 'esriGeometryEnvelope');
});
test('foreign, malformed, lowercase and SQL-injection references fail before I/O', async () => {
    const { source, calls } = provider();
    for (const key of ['OTHER-1', descriptor.idPrefix + keys[0].toLowerCase(), descriptor.idPrefix + '../x', descriptor.idPrefix + "' OR 1=1"]) {
        await assert.rejects(source.queryIds([key]), /different source|Invalid parcel ID/);
    }
    assert.equal(calls.length, 0);
});
test('conflicting CAPAKEY outlines are rejected and valid missing IDs produce explicit absence', async () => {
    const { source, rows } = provider();
    const absentId = descriptor.idPrefix + '62810C9999/00Z999';
    const absent = await source.queryIds([absentId]);
    assert.equal(absent.complete, true);
    assert.deepEqual(absent.features, []);
    assert.deepEqual(absent.absentIds, [absentId]);
    rows.push({ ...rows[0], properties:{ ...rows[0].properties, OBJECTID:99 },
        geometry:{ type:'Polygon', coordinates:[square(5.578,50.646,0.0003)] } });
    await assert.rejects(source.queryIds([descriptor.idPrefix + keys[0]]), /conflicting geometry/);
});
