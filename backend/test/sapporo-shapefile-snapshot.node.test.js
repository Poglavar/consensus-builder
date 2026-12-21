// Public native OGR controls lock the accepted Sapporo identity recipe and ring precision.
const { test } = await import(process.env.VITEST ? 'vitest' : 'node:test');
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { zipSync, strToU8 } from 'fflate';
import { createParcelSource } from '../parcels/sources.js';
import { browserParcelFactories } from '../parcels/browser-source-runtime.js';
import { nativePolygonWkb } from '../parcels/shapefile-zip-reader.js';
const records = JSON.parse(fs.readFileSync(new URL('./fixtures/sapporo-native-parcels.json', import.meta.url)));
const id = 'jp-sapporo-city-chibanzu-2026';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const wkt = 'PROJCS["JGD_2000_Japan_Zone_12",GEOGCS["GCS_JGD_2000",DATUM["D_JGD_2000",SPHEROID["GRS_1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",0],PARAMETER["False_Northing",0],PARAMETER["Central_Meridian",142.25],PARAMETER["Scale_Factor",0.9999],PARAMETER["Latitude_Of_Origin",44],UNIT["Meter",1]]';
function fixture(rows = records) {
    const shapes = rows.map(row => {
        const rings = row.nativeGeometry.type === 'Polygon' ? row.nativeGeometry.coordinates : row.nativeGeometry.coordinates.flat();
        const points = rings.flat(), b = Buffer.alloc(44 + rings.length * 4 + points.length * 16);
        b.writeUInt32LE(5); b.writeUInt32LE(rings.length, 36); b.writeUInt32LE(points.length, 40);
        const bounds = [Math.min(...points.map(p => p[0])), Math.min(...points.map(p => p[1])), Math.max(...points.map(p => p[0])), Math.max(...points.map(p => p[1]))];
        bounds.forEach((n, j) => b.writeDoubleLE(n, 4 + j * 8)); let start = 0;
        rings.forEach((ring, j) => { b.writeUInt32LE(start, 44 + j * 4); start += ring.length; });
        points.forEach((p, j) => p.forEach((n, k) => b.writeDoubleLE(n, 44 + rings.length * 4 + j * 16 + k * 8)));
        return b;
    });
    function header(size) { const b = Buffer.alloc(size); b.writeUInt32BE(9994); b.writeUInt32BE(size / 2, 24); b.writeUInt32LE(1000, 28); b.writeUInt32LE(5, 32); return b; }
    const shp = header(100 + shapes.reduce((n, b) => n + 8 + b.length, 0)), shx = header(100 + rows.length * 8); let offset = 100;
    shapes.forEach((b, i) => { shx.writeUInt32BE(offset / 2, 100 + i * 8); shx.writeUInt32BE(b.length / 2, 104 + i * 8); shp.writeUInt32BE(i + 1, offset); shp.writeUInt32BE(b.length / 2, offset + 4); b.copy(shp, offset + 8); offset += b.length + 8; });
    const dbf = Buffer.alloc(65 + rows.length * 41 + 1, 32); dbf.fill(0, 0, 65); dbf[0] = 3;
    dbf.writeUInt32LE(rows.length, 4); dbf.writeUInt16LE(65, 8); dbf.writeUInt16LE(41, 10); dbf.write('chiban', 32); dbf[43] = 67; dbf[48] = 40; dbf[64] = 13;
    rows.forEach((r, i) => dbf.write(r.chiban.replaceAll('¥', '\\'), 66 + i * 41, 'ascii')); dbf[dbf.length - 1] = 26;
    const files = { shp, shx, dbf, prj: strToU8(wkt), cpg: strToU8('Shift_JIS') };
    const bytes = zipSync(Object.fromEntries(Object.entries(files).map(([key, value]) => ['ipitu.' + key, value])));
    const descriptor = { id, adapter: 'geojson-snapshot', snapshotFormat: 'shapefile-zip', endpoint: 'https://publisher.example/ipitu.zip',
        idPrefix: id + ':geometry-sha256-v1:', idField: 'chiban', idFields: ['chiban'], outFields: ['chiban'], idType: 'string',
        nativeRecordIdentity: 'geometry-sha256-wkb-v1', sourceCrs: 'EPSG:2454', dbfEncoding: 'shift_jis', dbfCharacterSet: 'jis-x-0201-roman',
        shapefileMembers: Object.fromEntries(Object.keys(files).map(key => [key, 'ipitu.' + key])),
        expectedSnapshotSha256: sha(bytes), expectedSnapshotFeatures: rows.length };
    return { bytes, descriptor, fetchImpl: async () => new Response(bytes) };
}
function coordinates(value) { return typeof value[0] === 'number' ? [value] : value.flatMap(coordinates); }

test('native WKB and literal namespace hashes equal independent OGR discovery controls', () => {
    for (const r of records) {
        const wkb = nativePolygonWkb(r.nativeGeometry);
        assert.equal(Buffer.from(wkb).toString('hex'), r.nativeWkbHex);
        assert.equal(id + ':geometry-sha256-v1:' + sha(Buffer.concat([Buffer.from(id + '\0' + r.chiban + '\0'), wkb])), r.id);
    }
});
for (const [name, factory] of [['backend', createParcelSource], ['browser', browserParcelFactories['geojson-snapshot']]]) {
    test(`${name} exact and bounds reads preserve accepted IDs and every ring ordinate`, async () => {
        const f = fixture(), adapter = factory(f.descriptor, { fetchImpl: f.fetchImpl });
        const first = await adapter.queryIds(records.map(r => r.id));
        const again = await adapter.queryIds(records.map(r => r.id));
        assert.equal(first.features.length, records.length);
        assert.deepEqual(first.features, again.features); assert.equal(first.complete, true);
        first.features.forEach((feature, index) => {
            assert.equal(feature.id, records[index].id);
            const actual = coordinates(feature.geometry.coordinates), expected = coordinates(records[index].geometry.coordinates);
            assert.equal(actual.length, expected.length);
            actual.forEach((p, i) => p.forEach((n, axis) => assert.ok(Math.abs(n - expected[i][axis]) < 1e-10)));
        });
        const bounds = await adapter.queryBounds(records[0].bbox);
        assert.equal(bounds.features[0].id, records[0].id);
        assert.deepEqual(bounds.features[0].geometry, first.features[0].geometry);
        const absent = f.descriptor.idPrefix + '0'.repeat(64);
        assert.deepEqual((await adapter.queryIds([absent])).absentIds, [absent]);
        for (const bad of ['foreign', f.descriptor.idPrefix + 'A'.repeat(64), f.descriptor.idPrefix + '0001']) {
            await assert.rejects(adapter.queryIds([bad]), error => error.status === 400);
        }
    });
}
test('identity is independent of record order; only exact label plus geometry duplicates collapse', async () => {
    const altered = { ...records[0], chiban: records[0].chiban + '1' };
    const f = fixture([records[2], records[0], records[0], altered]);
    const adapter = createParcelSource(f.descriptor, { fetchImpl: f.fetchImpl });
    const result = await adapter.queryBounds(records[0].bbox);
    assert.equal(result.features.length, 2); assert.equal(result.snapshotStatistics.identicalReferenceAndShapeRows, 1);
    assert.ok(result.features.some(r => r.id === records[0].id));
    assert.deepEqual(result.features[0].geometry, result.features[1].geometry);
});
test('native WKB serializes holes and multipart polygons without reversing or rounding rings', () => {
    const shell = [[0,0],[0,4],[4,4],[4,0],[0,0]], hole = [[1,1],[2,1],[2,2],[1,2],[1,1]];
    const geometry = { type: 'MultiPolygon', coordinates: [[shell, hole], [shell.map(p => [p[0] + 10, p[1]])]] };
    const bytes = Buffer.from(nativePolygonWkb(geometry));
    assert.equal(bytes.readUInt32LE(1), 6); assert.equal(bytes.readUInt32LE(5), 2);
    assert.equal(bytes.readUInt32LE(14), 2); // first polygon's two rings
    assert.equal(bytes.readDoubleLE(22 + 16), 0); // shell second easting
    assert.equal(bytes.readDoubleLE(30 + 16), 4); // shell second northing
});
