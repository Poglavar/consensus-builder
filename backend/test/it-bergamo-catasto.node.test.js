import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';

const descriptor = JSON.parse(readFileSync(new URL('./fixtures/it-bergamo-catasto.json', import.meta.url)));
const keys = ['A794||47|14', 'A794||47|3802', 'A794||47|5020'];
const ids = keys.map(key => descriptor.idPrefix + key);
const bounds = [9.651, 45.695, 9.656, 45.699];

function provider(factory) {
    // Synthetic polygons, including a hole; these are not retained provider evidence.
    const rows = keys.map((key, index) => {
        const x = 9.652 + index * 0.001, y = 45.696;
        return { type: 'Feature', properties: {
            OBJECTID: index + 1, CHIAVE: key, COMUNE: 'A794', LIVELLO: 'PARTICELLE', NUMERO: key.split('|').at(-1)
        }, geometry: { type: 'Polygon', coordinates: [
            [[x,y],[x+0.0008,y],[x+0.0008,y+0.0008],[x,y+0.0008],[x,y]],
            [[x+0.0002,y+0.0002],[x+0.0002,y+0.0004],[x+0.0004,y+0.0004],[x+0.0004,y+0.0002],[x+0.0002,y+0.0002]]
        ] } };
    });
    const calls = [];
    let repeatPage = false;
    const fetchImpl = async (input, init = {}) => {
        const url = new URL(input), params = new URLSearchParams(init.body || url.search);
        assert.equal(url.origin + url.pathname, descriptor.endpoint + '/query');
        assert.equal(params.get('outFields'), 'OBJECTID,CHIAVE,COMUNE,LIVELLO,NUMERO');
        assert.equal(params.get('returnGeometry'), 'true');
        assert.equal(params.get('outSR'), '4326');
        assert.equal(params.get('f'), 'geojson');
        assert.equal(params.get('orderByFields'), 'OBJECTID');
        for (const name of ['geometryPrecision', 'maxAllowableOffset', 'quantizationParameters']) {
            assert.equal(params.has(name), false);
        }
        const where = params.get('where');
        for (const clause of ["COMUNE = 'A794'", "LIVELLO = 'PARTICELLE'", 'CHIAVE IS NOT NULL', "CHIAVE <> ''"]) {
            assert.ok(where.includes(clause), `missing required scope: ${clause}`);
        }
        calls.push(params);
        const requested = [...where.matchAll(/'(A794\|[^']*)'/g)].map(match => match[1]);
        const selected = requested.length ? rows.filter(row => requested.includes(row.properties.CHIAVE)) : rows;
        const offset = Number(params.get('resultOffset')), size = Number(params.get('resultRecordCount'));
        const features = selected.slice(repeatPage ? 0 : offset, (repeatPage ? 0 : offset) + size);
        return new Response(JSON.stringify({ type: 'FeatureCollection', features,
            exceededTransferLimit: offset + size < selected.length }), { headers: { 'Content-Type': 'application/geo+json' } });
    };
    return { rows, calls, repeatPage: () => { repeatPage = true; },
        source: factory({ ...descriptor, pageSize: 2, minRequestIntervalMs: undefined }, { fetchImpl }) };
}

for (const [name, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories.arcgis]]) {
    test(`${name}: Bergamo exact reads preserve CHIAVE, polygons and holes after OBJECTID reassignment`, async () => {
        const { source, rows, calls } = provider(factory);
        const first = await source.queryIds(ids);
        assert.equal(first.complete, true);
        assert.equal(first.sourceId, descriptor.id);
        assert.deepEqual(first.absentIds, []);
        assert.deepEqual(first.features.map(row => row.id), ids);
        for (let index = 0; index < rows.length; index++) {
            assert.equal(first.features[index].properties.sourceParcelId, keys[index]);
            assert.equal(first.features[index].properties.parcelNumber, rows[index].properties.NUMERO);
            assert.deepEqual(first.features[index].geometry, rows[index].geometry);
            assert.deepEqual(Object.keys(first.features[index].properties.sourceProperties).sort(), [...descriptor.outFields].sort());
            rows[index].properties.OBJECTID += 10000;
        }
        assert.ok(calls[0].get('where').includes(`CHIAVE IN (${keys.map(key => `'${key}'`).join(',')})`));
        const second = await source.queryIds(ids);
        assert.deepEqual(second.features.map(row => [row.id, row.geometry]), first.features.map(row => [row.id, row.geometry]));
        assert.deepEqual(calls.map(call => call.get('resultOffset')), ['0', '2', '0', '2']);
    });

    test(`${name}: Bergamo bbox paging keeps full polygons and rejects repeated pages`, async () => {
        const { source, rows, calls, repeatPage } = provider(factory);
        const result = await source.queryBounds(bounds);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features.map(row => row.geometry), rows.map(row => row.geometry));
        assert.deepEqual(calls.map(call => call.get('resultOffset')), ['0', '2']);
        for (const call of calls) {
            assert.equal(call.get('geometry'), bounds.join(','));
            assert.equal(call.get('geometryType'), 'esriGeometryEnvelope');
            assert.equal(call.get('spatialRel'), 'esriSpatialRelIntersects');
            assert.equal(call.get('inSR'), '4326');
        }
        repeatPage();
        await assert.rejects(source.queryBounds(bounds), /repeated or omitted an object ID/);
    });

    test(`${name}: Bergamo rejects wrong municipality, road rows and blank keys`, async () => {
        for (const props of [{ COMUNE: 'OTHER' }, { LIVELLO: 'STRADE' }, { CHIAVE: '' }, { CHIAVE: null }]) {
            const { source, rows } = provider(factory);
            Object.assign(rows[0].properties, props);
            await assert.rejects(source.queryBounds(bounds), /outside the configured ground status/);
        }
    });

    test(`${name}: Bergamo malformed and foreign keys fail before fetching`, async () => {
        const { source, calls } = provider(factory);
        for (const key of ['OTHER-1', 'IT-BERGAMO-A794||47|', 'IT-BERGAMO-B123||47|14', "IT-BERGAMO-A794||47|14' OR 1=1"]) {
            await assert.rejects(source.queryIds([key]), /different source|Invalid parcel ID/);
        }
        assert.equal(calls.length, 0);
        const missing = 'IT-BERGAMO-A794||47|999999999';
        const result = await source.queryIds([missing]);
        assert.equal(result.complete, true);
        assert.deepEqual(result.features, []);
        assert.deepEqual(result.absentIds, [missing]);
    });
}
