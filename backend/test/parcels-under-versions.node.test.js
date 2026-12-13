// Exercise the real PostGIS joins without relying on a populated cadastre. The temporary
// views shadow the source tables only in this connection and disappear on rollback.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { openDatabaseParcelSource } from '../parcels/database-sources.js';
import { createMcpNavigation } from '../agents/mcp-navigation.js';
import { createMcpReadTools } from '../agents/mcp-read-tools.js';

const box = (west, east) => ({ type: 'Polygon', coordinates: [[
    [west, 45.8002], [east, 45.8002], [east, 45.8003], [west, 45.8003], [west, 45.8002]
]] });

describe('Croatian parcel versions under a footprint', { skip: !process.env.TEST_DATABASE_URL && 'requires PostGIS' }, () => {
    let client, source;
    before(async () => {
        client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
        await client.connect();
        await client.query('BEGIN');
        await client.query(`
            SET LOCAL search_path = pg_temp, public;
            CREATE TEMP VIEW parcel AS
            SELECT id AS cestica_id, version, current_flag AS current, number AS broj_cestice, 330337 AS maticni_broj_ko,
                   ST_Multi(ST_Transform(ST_MakeEnvelope(west, 45.8000, east, 45.8005, 4326), 3765)) AS geom
            FROM (VALUES
                (11, 1, false, '1', 15.9819, 15.9824),
                (11, 2, true,  '1', 15.9820, 15.9824),
                (11, 3, false, '1', 15.9821, 15.9824),
                (12, 1, false, '2', 15.9820, 15.9824),
                (12, 2, true,  '2', 15.9830, 15.9834),
                (13, 1, false, '3', 15.9820, 15.9824),
                -- Simulate a source missing the one-current-row constraint, newest first.
                (21, 4, true,  '4', 15.9840, 15.9845),
                (21, 3, true,  '4', 15.9839, 15.9845),
                (22, 1, true,  '4', 15.9845, 15.9850)
            ) AS records(id, version, current_flag, number, west, east);
            CREATE TEMP VIEW parcel_info AS
            SELECT NULL::integer AS maticni_broj_ko, NULL::text AS broj_cestice,
                   NULL::integer AS version, NULL::jsonb AS details WHERE false;
        `);
        source = openDatabaseParcelSource('oss-wfs', client);
    });
    after(async () => {
        if (!client) return;
        try { await client.query('ROLLBACK'); } finally { await client.end(); }
    });

    it('agrees with the map on current geometry and excludes parcels that moved away or retired', async () => {
        const map = await source.lookup({ query: { coordinates: '15.9822,45.80025' } });
        const batch = await source.parcelIds({ query: { ids: 'HR-330337-1,HR-330337-3' } });
        const result = await source.under({ body: { geometry: box(15.98215, 15.98225) } });
        assert.equal(result.count, 1);
        assert.equal(result.features[0].properties.CESTICA_ID, 11);
        assert.deepEqual(result.features[0].geometry, map.features[0].geometry);
        assert.deepEqual(result.features, batch.features);
    });

    it('lets an agent select a point even when older parcel outlines cover it too', async () => {
        const read = createMcpReadTools({
            apiBase: 'https://api.example.test',
            async fetchImpl(url, options) {
                assert.equal(new URL(url).pathname, '/parcels/under');
                return Response.json(await source.under({ body: JSON.parse(options.body) }));
            }
        });
        const navigation = createMcpNavigation({ read });
        const { selection } = await navigation.selectParcels({
            action: 'select', city: 'zagreb', parcelSourceId: 'oss-wfs', point: [15.9822, 45.80025]
        });
        assert.deepEqual(selection.parcelIds, ['HR-330337-1']);
    });

    it('keeps the newest current hit per source ID across pieces, even when two IDs share a number', async () => {
        const geometry = { type: 'MultiPolygon', coordinates: [
            box(15.9841, 15.9842).coordinates, box(15.9843, 15.9848).coordinates
        ] };
        const result = await source.under({ body: { geometry } });
        assert.deepEqual(result.features.map(f => f.properties.CESTICA_ID).sort(), [21, 22]);
        const latest = result.features.find(f => f.properties.CESTICA_ID === 21);
        const west = Math.min(...latest.geometry.coordinates[0][0].map(([lng]) => lng));
        assert.ok(Math.abs(west - 15.9840) < 1e-6, 'should use the western edge of version 4');
    });
});
