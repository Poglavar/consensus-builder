// An area monitor's parcels against PostGIS: an outline traced along one parcel's boundary is that parcel, not the
// neighbours whose edge it shares (monitor 700 read as 10 parcels where it covers one). `parcel` and `area_monitor`
// are session TEMP tables, which shadow the real ones. Run with RUN_DB_TESTS=1 (DATABASE_URL at the local database).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { setupAreaMonitorsRoute } from '../routes/area-monitors.js';

const live = process.env.RUN_DB_TESTS === '1' ? describe : describe.skip;
const box = (x, w) => ({ type: 'Polygon', coordinates: [[[400000 + x, 5000000], [400000 + x + w, 5000000],
    [400000 + x + w, 5000010], [400000 + x, 5000010], [400000 + x, 5000000]]] });

live('area monitor parcels on PostGIS', () => {
    let client;
    let app;

    beforeAll(async () => {
        const { createClient } = await import('../db/connection.cjs');
        client = createClient();
        await client.connect();
        await client.query('CREATE TEMP TABLE parcel (LIKE public.parcel INCLUDING ALL)');
        await client.query('CREATE TEMP TABLE area_monitor (LIKE public.area_monitor INCLUDING ALL)');
        // Parcel 2 lies against parcel 1's east edge.
        for (const [broj, x] of [['1', 0], ['2', 10]]) {
            await client.query(`INSERT INTO parcel (cestica_id, maticni_broj_ko, broj_cestice, version, date_added, current, geom)
                VALUES ($1, 99, $2, 1, now(), true, ST_SetSRID(ST_GeomFromGeoJSON($3), 3765))`,
            [Number(broj), broj, JSON.stringify(box(x, 10))]);
        }
        // Parcel 1's outline through WGS84 and back, as a monitor drawn on the map: it meets parcel 2 by rounding noise.
        // Its stored ids are both, as the creator's browser found them by touch.
        const wgs = async geom => (await client.query(
            'SELECT ST_AsGeoJSON(ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON($1), 3765), 4326), 12)::jsonb AS j',
            [JSON.stringify(geom)])).rows[0].j;
        await client.query(`INSERT INTO area_monitor (id, name, city_id, polygon, parcel_ids, parcel_count)
            VALUES (1, 'traced', 'zagreb', $1, '["HR-99-1", "HR-99-2"]', 2), (2, 'across', 'zagreb', $2, '[]', 0)`,
        [await wgs(box(0, 10)), await wgs(box(9.5, 1))]);
        const { rows } = await client.query(`SELECT count(*)::int AS n FROM parcel p, area_monitor am WHERE am.id = 1
            AND ST_Intersects(p.geom, ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(am.polygon::text), 4326), 3765))`);
        expect(rows[0].n, 'the fixture reproduces the shared edge').toBe(2);
        app = express();
        setupAreaMonitorsRoute(app, { query: (...args) => client.query(...args) });
    });
    afterAll(async () => { if (client) await client.end(); });

    it('counts only the parcel the traced outline covers, whatever ids were stored', async () => {
        const res = await request(app).get('/area-monitors/1');
        expect(res.status).toBe(200);
        expect(res.body.monitor.parcelIds).toEqual(['HR-99-1']);
        expect(res.body.summary.total).toBe(1);
    });

    it('draws only that parcel in the overlay', async () => {
        const res = await request(app).get('/area-monitors/1/overlay');
        expect(res.status).toBe(200);
        expect(res.body.features.map(f => f.properties.parcelId)).toEqual(['HR-99-1']);
    });

    it('takes both parcels when the outline holds a real part (5 m²) of each', async () => {
        const res = await request(app).get('/area-monitors/2');
        expect(res.body.monitor.parcelIds).toEqual(['HR-99-1', 'HR-99-2']);
    });
});
