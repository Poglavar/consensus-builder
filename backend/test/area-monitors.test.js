import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createAreaMonitorTestApp } from './helpers/create-area-monitor-app.js';
import { createMockPool } from './helpers/mock-pool.js';

let pool;
let app;

function buildPolygon() {
    return {
        type: 'Polygon',
        coordinates: [[[15.9, 45.79], [15.91, 45.79], [15.91, 45.78], [15.9, 45.79]]]
    };
}

function buildMonitorRow(overrides = {}) {
    return {
        id: 1,
        name: 'Zapadni Jarunski Most',
        city_id: 'zagreb',
        polygon: buildPolygon(),
        parcel_ids: ['HR-339318-7396', 'HR-339318-7398'],
        parcel_count: 2,
        eojn_url: null,
        skyscrapercity_url: null,
        created_at: '2026-03-27T00:10:40.993Z',
        updated_at: '2026-03-27T00:10:40.993Z',
        ...overrides
    };
}

beforeEach(() => {
    pool = createMockPool();
    app = createAreaMonitorTestApp(pool);
});

describe('POST /area-monitors', () => {
    it('rejects invalid request bodies and malformed names', async () => {
        const invalidBody = await request(app)
            .post('/area-monitors')
            .set('Content-Type', 'application/json')
            .send('"invalid"');

        expect(invalidBody.status).toBe(400);
        expect(invalidBody.body).toEqual({});

        const invalidName = await request(app)
            .post('/area-monitors')
            .send({
                name: 123,
                polygon: buildPolygon(),
                parcelIds: ['HR-339318-1']
            });

        expect(invalidName.status).toBe(400);
        expect(invalidName.body).toEqual({ error: 'name must be a string.' });
    });

    it('accepts 400 parcels and rejects 401', async () => {
        const polygon = buildPolygon();
        const parcelIds400 = Array.from({ length: 400 }, (_, index) => `HR-339318-${index + 1}`);
        const parcelIds401 = [...parcelIds400, 'HR-339318-401'];

        pool.setResults([
            { rows: [{ cnt: 0 }], rowCount: 1 },
            {
                rows: [buildMonitorRow({ polygon, parcel_ids: parcelIds400, parcel_count: 400 })],
                rowCount: 1
            }
        ]);

        const accepted = await request(app)
            .post('/area-monitors')
            .send({
                name: 'Zapadni Jarunski Most',
                polygon,
                parcelIds: parcelIds400
            });

        expect(accepted.status).toBe(201);
        expect(accepted.body).toEqual({
            id: 1,
            name: 'Zapadni Jarunski Most',
            cityId: 'global',
            createdAt: '2026-03-27T00:10:40.993Z'
        });

        const rejected = await request(app)
            .post('/area-monitors')
            .send({
                name: 'Zapadni Jarunski Most',
                polygon,
                parcelIds: parcelIds401
            });

        expect(rejected.status).toBe(400);
        expect(rejected.body).toEqual({ error: 'Maximum 400 parcels per area monitor.' });
    });

    it('creates a monitor, normalizes parcel ids, and persists optional metadata', async () => {
        const polygon = buildPolygon();
        pool.setResults([
            { rows: [{ cnt: 0 }], rowCount: 1 },
            {
                rows: [{
                    id: 7,
                    name: 'Jarun Corridor',
                    created_at: '2026-03-28T12:00:00.000Z'
                }],
                rowCount: 1
            }
        ]);

        const res = await request(app)
            .post('/area-monitors')
            .send({
                name: 'Jarun Corridor',
                polygon,
                parcelIds: ['339318-7396', 'HR-339318-7398'],
                eojnUrl: 'https://example.com/eojn/jarun',
                skyscraperCityUrl: 'https://example.com/forum/jarun',
                fingerprint: 'device_123'
            });

        expect(res.status).toBe(201);
        expect(res.body).toEqual({
            id: 7,
            name: 'Jarun Corridor',
            cityId: 'global',
            createdAt: '2026-03-28T12:00:00.000Z'
        });

        const calls = pool.getCalls();
        expect(calls).toHaveLength(2);
        expect(calls[0].sql).toContain('SELECT COUNT(*)::int AS cnt FROM area_monitor WHERE creator_ip = $1');
        expect(calls[1].sql).toContain('INSERT INTO area_monitor');
        expect(calls[1].params[0]).toBe('Jarun Corridor');
        expect(calls[1].params[1]).toBe(JSON.stringify(polygon));
        expect(calls[1].params[2]).toBe(JSON.stringify(['HR-339318-7396', 'HR-339318-7398']));
        expect(calls[1].params[3]).toBe(2);
        expect(calls[1].params[4]).toBe('https://example.com/eojn/jarun');
        expect(calls[1].params[5]).toBe('https://example.com/forum/jarun');
        expect(calls[1].params[6]).toBeTruthy();
        expect(calls[1].params[7]).toBe('device_123');
        expect(calls[1].params[8]).toBe('global');
    });

    it('creates a monitor without a polygon (paint-mode creation)', async () => {
        pool.setResults([
            { rows: [{ cnt: 0 }], rowCount: 1 },
            {
                rows: [{ id: 9, name: 'Paint Road', created_at: '2026-04-03T10:00:00.000Z' }],
                rowCount: 1
            }
        ]);

        const res = await request(app)
            .post('/area-monitors')
            .send({ name: 'Paint Road', parcelIds: ['HR-339318-1'] });

        expect(res.status).toBe(201);
        expect(res.body.id).toBe(9);

        const calls = pool.getCalls();
        expect(calls[1].params[1]).toBeNull();
    });

    it('rejects malformed parcel ids, duplicate parcel ids, invalid urls, and unsupported fields', async () => {
        const polygon = buildPolygon();

        const invalidParcelId = await request(app)
            .post('/area-monitors')
            .send({
                name: 'Zapadni Jarunski Most',
                polygon,
                parcelIds: ['not-a-parcel-id']
            });

        expect(invalidParcelId.status).toBe(400);
        expect(invalidParcelId.body).toEqual({ error: 'All parcelIds must use HR-<maticni_broj_ko>-<broj_cestice> format.' });

        const duplicateParcelIds = await request(app)
            .post('/area-monitors')
            .send({
                name: 'Zapadni Jarunski Most',
                polygon,
                parcelIds: ['HR-339318-1', '339318-1']
            });

        expect(duplicateParcelIds.status).toBe(400);
        expect(duplicateParcelIds.body).toEqual({ error: 'parcelIds must not contain duplicates.' });

        const invalidUrl = await request(app)
            .post('/area-monitors')
            .send({
                name: 'Zapadni Jarunski Most',
                polygon,
                parcelIds: ['HR-339318-1'],
                eojnUrl: 'javascript:alert(1)'
            });

        expect(invalidUrl.status).toBe(400);
        expect(invalidUrl.body).toEqual({ error: 'eojnUrl must use http or https.' });

        const unsupportedField = await request(app)
            .post('/area-monitors')
            .send({
                name: 'Zapadni Jarunski Most',
                polygon,
                parcelIds: ['HR-339318-1'],
                injected: 'value'
            });

        expect(unsupportedField.status).toBe(400);
        expect(unsupportedField.body).toEqual({ error: 'Request body contains unsupported fields.' });
    });

    it('retains the caller namespace independently of geometry, and rejects malformed labels', async () => {
        const created = { rows: [{ id: 8, name: 'Test Monitor', created_at: '2026-03-28T13:00:00.000Z' }], rowCount: 1 };
        pool.setResults([{ rows: [{ cnt: 0 }], rowCount: 1 }, created, { rows: [{ cnt: 0 }], rowCount: 1 }, created]);

        // drawn from Belgrade's view, but the polygon lies in Zagreb
        const fromBelgrade = await request(app)
            .post('/area-monitors')
            .send({ name: 'Test Monitor', cityId: 'belgrade', polygon: buildPolygon(), parcelIds: ['HR-339318-1'] });
        expect(fromBelgrade.status).toBe(201);
        expect(fromBelgrade.body.cityId).toBe('belgrade');
        expect(pool.getCalls()[1].params[8]).toBe('belgrade');

        // a polygon in Belgrade is Belgrade's, whatever the request says
        const belgrade = { type: 'Polygon', coordinates: [[[20.46, 44.81], [20.47, 44.81], [20.47, 44.82], [20.46, 44.81]]] };
        const inBelgrade = await request(app)
            .post('/area-monitors')
            .send({ name: 'Test Monitor', cityId: 'zagreb', polygon: belgrade, parcelIds: ['HR-339318-1'] });
        expect(inBelgrade.status).toBe(201);
        expect(inBelgrade.body.cityId).toBe('zagreb');

        const rejected = await request(app)
            .post('/area-monitors')
            .send({ name: 'Test Monitor', cityId: '../invalid', polygon: buildPolygon(), parcelIds: ['HR-339318-1'] });
        expect(rejected.status).toBe(400);
        expect(rejected.body).toEqual({ error: 'cityId must be a valid namespace label.' });
    });

    it('rejects invalid polygon coordinate payloads', async () => {
        const invalidPolygon = {
            type: 'Polygon',
            coordinates: [[[999, 45.79], [15.91, 45.79], [15.91, 45.78], [999, 45.79]]]
        };

        const res = await request(app)
            .post('/area-monitors')
            .send({
                name: 'Zapadni Jarunski Most',
                polygon: invalidPolygon,
                parcelIds: ['HR-339318-1']
            });

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'Invalid polygon. Expected a valid GeoJSON Polygon with a closed ring.' });
    });

    it('rejects requests when the ip monitor cap is reached', async () => {
        pool.setResult({ rows: [{ cnt: 20 }], rowCount: 1 });

        const res = await request(app)
            .post('/area-monitors')
            .send({
                name: 'Zapadni Jarunski Most',
                polygon: buildPolygon(),
                parcelIds: ['HR-339318-1']
            });

        expect(res.status).toBe(429);
        expect(res.body).toEqual({ error: 'Maximum 20 area monitors per IP address.' });
    });

    it('rejects invalid fingerprints and control characters in names', async () => {
        const invalidFingerprint = await request(app)
            .post('/area-monitors')
            .send({
                name: 'Zapadni Jarunski Most',
                polygon: buildPolygon(),
                parcelIds: ['HR-339318-1'],
                fingerprint: 'bad value!'
            });

        expect(invalidFingerprint.status).toBe(400);
        expect(invalidFingerprint.body).toEqual({ error: 'fingerprint contains invalid characters.' });

        const invalidName = await request(app)
            .post('/area-monitors')
            .send({
                name: 'Zapadni\u0000Jarunski Most',
                polygon: buildPolygon(),
                parcelIds: ['HR-339318-1']
            });

        expect(invalidName.status).toBe(400);
        expect(invalidName.body).toEqual({ error: 'Name contains invalid control characters.' });
    });

    it('returns 500 when monitor creation fails after validation', async () => {
        pool.query = async (sql, params) => {
            pool.getCalls().push({ sql, params });
            if (sql.includes('SELECT COUNT(*)::int AS cnt FROM area_monitor')) {
                return { rows: [{ cnt: 0 }], rowCount: 1 };
            }
            throw new Error('insert failed');
        };

        const res = await request(app)
            .post('/area-monitors')
            .send({
                name: 'Zapadni Jarunski Most',
                polygon: buildPolygon(),
                parcelIds: ['HR-339318-1']
            });

        expect(res.status).toBe(500);
        expect(res.body).toEqual({ error: 'Failed to create area monitor.' });
    });

    it('applies the create limiter after repeated successful requests from the same ip', async () => {
        app.set('trust proxy', true);
        // Limiter is `max: 10` per hour (routes/area-monitors.js); attempt 11 should trip it.
        const successResults = [];
        for (let i = 1; i <= 10; i += 1) {
            successResults.push({ rows: [{ cnt: 0 }], rowCount: 1 });
            successResults.push({ rows: [{ id: i, name: `Monitor ${i}`, created_at: `2026-03-28T12:00:${String(i - 1).padStart(2, '0')}.000Z` }], rowCount: 1 });
        }
        pool.setResults(successResults);

        for (let attempt = 0; attempt < 10; attempt += 1) {
            const res = await request(app)
                .post('/area-monitors')
                .set('X-Forwarded-For', '203.0.113.10')
                .send({
                    name: `Monitor ${attempt + 1}`,
                    polygon: buildPolygon(),
                    parcelIds: [`HR-339318-${attempt + 1}`]
                });

            expect(res.status).toBe(201);
        }

        const limited = await request(app)
            .post('/area-monitors')
            .set('X-Forwarded-For', '203.0.113.10')
            .send({
                name: 'Monitor 11',
                polygon: buildPolygon(),
                parcelIds: ['HR-339318-11']
            });

        expect(limited.status).toBe(429);
        expect(limited.body).toEqual({ error: 'Too many area monitors created. Try again later.' });
    });
});

describe('GET /area-monitors/:id', () => {
    it('builds ownership summaries from parcel_info matched by logical parcel keys', async () => {
        pool.setResults([
            {
                rows: [buildMonitorRow()],
                rowCount: 1
            },
            {
                rows: [
                    { parcel_id: 'HR-339318-7396' },
                    { parcel_id: 'HR-339318-7398' }
                ],
                rowCount: 2
            },
            {
                rows: [{
                    maticni_broj_ko: 339318,
                    broj_cestice: '7396',
                    details: {
                        upisaneOsobe: [{
                            naziv: 'GRAD ZAGREB',
                            udio: '1/1'
                        }]
                    }
                }],
                rowCount: 1
            },
            {
                rows: [
                    { ko: 339318, broj: '7396', in_m2: 300, need_m2: 300, land_eur_m2: 800, land_year: 2026, buildings: [] },
                    { ko: 339318, broj: '7398', in_m2: 100, need_m2: 150, land_eur_m2: 800, land_year: 2026, buildings: [] }
                ],
                rowCount: 2
            }
        ]);

        const res = await request(app).get('/area-monitors/1');

        expect(res.status).toBe(200);
        expect(res.body.summary).toEqual({
            total: 2,
            cityOwned: 1,
            governmentOwned: 1,
            remaining: 1
        });
        expect(res.body.monitor.cityId).toBe('zagreb');
        expect(res.body.parcels).toEqual([
            { parcelId: 'HR-339318-7396', ownershipType: 'government', cityOwned: true },
            { parcelId: 'HR-339318-7398', ownershipType: null, cityOwned: false }
        ]);
        // The City's parcel is not bought; the one with no owner record is priced as private land.
        expect(res.body.acquisition.area).toEqual({ totalM2: 400, cityOwnedM2: 300 });
        expect(res.body.acquisition.cost).toMatchObject({ totalEur: 120_000, parcelsToBuy: 1, parcelsOwnershipUnknown: 1 });

        const calls = pool.getCalls();
        expect(calls).toHaveLength(4);
        expect(calls[1].sql).toContain('FROM parcel p');
        expect(calls[2].sql).toContain('FROM parcel_info pi');
        expect(calls[3].sql).toContain('ppv.land_value');
        expect(calls[3].params.slice(1)).toEqual([[339318, 339318], ['7396', '7398']]);
    });

    it('keeps the monitor readable when the acquisition estimate fails', async () => {
        pool.setResults([
            { rows: [buildMonitorRow()], rowCount: 1 },
            { rows: [{ parcel_id: 'HR-339318-7396' }, { parcel_id: 'HR-339318-7398' }], rowCount: 2 },
            { rows: [], rowCount: 0 }
        ]);
        pool.answer(/ppv\.land_value/, () => { throw new Error('relation "ppv.land_value" does not exist'); });

        const res = await request(app).get('/area-monitors/1');

        expect(res.status).toBe(200);
        expect(res.body.acquisition).toBeNull();
        expect(res.body.summary.total).toBe(2);
    });

    it('parses string ownership payloads and classifies non-government owners', async () => {
        pool.setResults([
            {
                rows: [buildMonitorRow({ parcel_ids: ['HR-339318-7396', 'HR-339318-7398'] })],
                rowCount: 1
            },
            {
                rows: [
                    { parcel_id: 'HR-339318-7396' },
                    { parcel_id: 'HR-339318-7398' }
                ],
                rowCount: 2
            },
            {
                rows: [
                    {
                        maticni_broj_ko: 339318,
                        broj_cestice: '7396',
                        details: JSON.stringify({
                            upisaneOsobe: [{ naziv: 'Crkva Sv. Marka', udio: '1/1' }]
                        })
                    },
                    {
                        maticni_broj_ko: 339318,
                        broj_cestice: '7398',
                        details: JSON.stringify({
                            upisaneOsobe: [{ naziv: 'ACME d.o.o.', udio: '1/1' }]
                        })
                    }
                ],
                rowCount: 2
            }
        ]);

        const res = await request(app).get('/area-monitors/1');

        expect(res.status).toBe(200);
        expect(res.body.parcels).toEqual([
            { parcelId: 'HR-339318-7396', ownershipType: 'institution', cityOwned: false },
            { parcelId: 'HR-339318-7398', ownershipType: 'company', cityOwned: false }
        ]);
        expect(res.body.summary).toEqual({
            total: 2,
            cityOwned: 0,
            governmentOwned: 0,
            remaining: 2
        });
    });

    it('treats Zagreb city ownership separately from generic government owners', async () => {
        pool.setResults([
            {
                rows: [buildMonitorRow({ parcel_ids: ['HR-339318-5943/6', 'HR-339318-7398'] })],
                rowCount: 1
            },
            {
                rows: [
                    { parcel_id: 'HR-339318-5943/6' },
                    { parcel_id: 'HR-339318-7398' }
                ],
                rowCount: 2
            },
            {
                rows: [
                    {
                        maticni_broj_ko: 339318,
                        broj_cestice: '5943/6',
                        details: JSON.stringify({
                            upisaneOsobe: [{
                                naziv: 'JAVNO DOBRO U OPĆOJ UPORABI U NEOTUĐIVOM VLASNIŠTVU GRADA ZAGREBA, OIB: 61817894937, TRG STJEPANA RADIĆA 1, ZAGREB',
                                udio: '1/1'
                            }]
                        })
                    },
                    {
                        maticni_broj_ko: 339318,
                        broj_cestice: '7398',
                        details: JSON.stringify({
                            upisaneOsobe: [{ naziv: 'REPUBLIKA HRVATSKA', udio: '1/1' }]
                        })
                    }
                ],
                rowCount: 2
            }
        ]);

        const res = await request(app).get('/area-monitors/1');

        expect(res.status).toBe(200);
        expect(res.body.parcels).toEqual([
            { parcelId: 'HR-339318-5943/6', ownershipType: 'government', cityOwned: true },
            { parcelId: 'HR-339318-7398', ownershipType: 'government', cityOwned: false }
        ]);
        expect(res.body.summary).toEqual({
            total: 2,
            cityOwned: 1,
            governmentOwned: 1,
            remaining: 1
        });
    });

    it('takes its parcels from the polygon, not the stored ids, before computing ownership', async () => {
        pool.setResults([
            {
                // HR-339318-1 was stored (found by touch at creation) but the outline holds none of it.
                rows: [buildMonitorRow({ parcel_ids: ['HR-339318-7398', 'HR-339318-1'], parcel_count: 2 })],
                rowCount: 1
            },
            {
                rows: [
                    { parcel_id: 'HR-339318-5943/6' },
                    { parcel_id: 'HR-339318-7398' }
                ],
                rowCount: 2
            },
            {
                rows: [
                    {
                        maticni_broj_ko: 339318,
                        broj_cestice: '5943/6',
                        details: JSON.stringify({
                            upisaneOsobe: [{ naziv: 'GRAD ZAGREB', udio: '1/1' }]
                        })
                    },
                    {
                        maticni_broj_ko: 339318,
                        broj_cestice: '7398',
                        details: JSON.stringify({
                            upisaneOsobe: [{ naziv: 'ACME d.o.o.', udio: '1/1' }]
                        })
                    }
                ],
                rowCount: 2
            }
        ]);

        const res = await request(app).get('/area-monitors/1');

        expect(res.status).toBe(200);
        expect(res.body.monitor.parcelIds).toEqual(['HR-339318-5943/6', 'HR-339318-7398']);
        expect(res.body.monitor.parcelCount).toBe(2);
        expect(res.body.parcels).toEqual([
            { parcelId: 'HR-339318-5943/6', ownershipType: 'government', cityOwned: true },
            { parcelId: 'HR-339318-7398', ownershipType: 'company', cityOwned: false }
        ]);
        expect(res.body.summary).toEqual({
            total: 2,
            cityOwned: 1,
            governmentOwned: 1,
            remaining: 1
        });
    });

    it('returns 400 for an invalid monitor id', async () => {
        const res = await request(app).get('/area-monitors/not-a-number');

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'Invalid area monitor ID.' });
    });

    it('returns 404 when the monitor is missing', async () => {
        pool.setResult({ rows: [], rowCount: 0 });

        const res = await request(app).get('/area-monitors/999');

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: 'Area monitor not found.' });
    });

    it('falls back to null ownership types when ownership lookup fails', async () => {
        pool.query = async (sql, params) => {
            pool.getCalls().push({ sql, params });
            if (sql.includes('SELECT * FROM area_monitor')) {
                return { rows: [buildMonitorRow()], rowCount: 1 };
            }
            if (sql.includes('FROM parcel p')) {
                return {
                    rows: [
                        { parcel_id: 'HR-339318-7396' },
                        { parcel_id: 'HR-339318-7398' }
                    ],
                    rowCount: 2
                };
            }
            throw new Error('ownership lookup failed');
        };

        const res = await request(app).get('/area-monitors/1');

        expect(res.status).toBe(200);
        expect(res.body.parcels).toEqual([
            { parcelId: 'HR-339318-7396', ownershipType: null, cityOwned: false },
            { parcelId: 'HR-339318-7398', ownershipType: null, cityOwned: false }
        ]);
        expect(res.body.summary).toEqual({ total: 2, cityOwned: 0, governmentOwned: 0, remaining: 2 });
    });

    it('returns null ownership types when parcel_info table is missing', async () => {
        pool.query = async (sql, params) => {
            pool.getCalls().push({ sql, params });
            if (sql.includes('SELECT * FROM area_monitor')) {
                return { rows: [buildMonitorRow()], rowCount: 1 };
            }
            if (sql.includes('FROM parcel p')) {
                return {
                    rows: [
                        { parcel_id: 'HR-339318-7396' },
                        { parcel_id: 'HR-339318-7398' }
                    ],
                    rowCount: 2
                };
            }
            const error = new Error('missing table');
            error.code = '42P01';
            throw error;
        };

        const res = await request(app).get('/area-monitors/1');

        expect(res.status).toBe(200);
        expect(res.body.parcels).toEqual([
            { parcelId: 'HR-339318-7396', ownershipType: null, cityOwned: false },
            { parcelId: 'HR-339318-7398', ownershipType: null, cityOwned: false }
        ]);
        expect(res.body.summary).toEqual({ total: 2, cityOwned: 0, governmentOwned: 0, remaining: 2 });
    });

    it('returns empty parcel summaries when the stored monitor has no parcel ids', async () => {
        pool.setResult({
            rows: [buildMonitorRow({ parcel_ids: null, parcel_count: 0 })],
            rowCount: 1
        });

        const res = await request(app).get('/area-monitors/1');

        expect(res.status).toBe(200);
        expect(res.body.parcels).toEqual([]);
        expect(res.body.summary).toEqual({ total: 0, cityOwned: 0, governmentOwned: 0, remaining: 0 });
    });

    it('does not infer an app city for records without a stored namespace', async () => {
        pool.setResult({
            rows: [buildMonitorRow({ city_id: null })],
            rowCount: 1
        });

        const res = await request(app).get('/area-monitors/1');

        expect(res.status).toBe(200);
        expect(res.body.monitor.cityId).toBe('global');
    });
});

describe('GET /area-monitors', () => {
    it('lists monitors ordered by update time', async () => {
        pool.setResult({
            rows: [
                buildMonitorRow(),
                buildMonitorRow({ id: 2, name: 'Vukovarska Corridor', parcel_count: 5 })
            ],
            rowCount: 2
        });

        const res = await request(app).get('/area-monitors');

        expect(res.status).toBe(200);
        expect(res.body.monitors).toEqual([
            {
                id: 1,
                name: 'Zapadni Jarunski Most',
                parcelCount: 2,
                createdAt: '2026-03-27T00:10:40.993Z',
                updatedAt: '2026-03-27T00:10:40.993Z'
            },
            {
                id: 2,
                name: 'Vukovarska Corridor',
                parcelCount: 5,
                createdAt: '2026-03-27T00:10:40.993Z',
                updatedAt: '2026-03-27T00:10:40.993Z'
            }
        ]);

        expect(pool.getCalls()).toHaveLength(1);
        expect(pool.getCalls()[0].sql).toContain('FROM area_monitor');
        expect(pool.getCalls()[0].sql).toContain('ORDER BY updated_at DESC');
    });

    it('returns 500 when listing monitors fails', async () => {
        pool.query = async () => {
            throw new Error('listing failed');
        };

        const res = await request(app).get('/area-monitors');

        expect(res.status).toBe(500);
        expect(res.body).toEqual({ error: 'Failed to list area monitors.' });
    });
});

describe('HEAD /area-monitors/:id', () => {
    it('returns last-modified header when found', async () => {
        pool.setResult({
            rows: [{ id: 1, updated_at: '2026-03-27T00:10:40.993Z' }],
            rowCount: 1
        });

        const res = await request(app).head('/area-monitors/1');

        expect(res.status).toBe(200);
        expect(res.headers['last-modified']).toBe(new Date('2026-03-27T00:10:40.993Z').toUTCString());
    });

    it('returns 400 for an invalid monitor id', async () => {
        const res = await request(app).head('/area-monitors/nope');

        expect(res.status).toBe(400);
    });

    it('returns 404 when the monitor is missing', async () => {
        pool.setResult({ rows: [], rowCount: 0 });

        const res = await request(app).head('/area-monitors/999');

        expect(res.status).toBe(404);
    });

    it('returns 500 when the existence lookup fails', async () => {
        pool.query = async () => {
            throw new Error('head failed');
        };

        const res = await request(app).head('/area-monitors/1');

        expect(res.status).toBe(500);
    });
});

describe('GET /area-monitors/:id/overlay', () => {
    it('returns a feature collection for overlay geometry', async () => {
        pool.setResults([
            {
                rows: [{ id: 1, polygon: buildPolygon() }],
                rowCount: 1
            },
            {
                rows: [
                    {
                        parcel_id: 'HR-339318-7396',
                        geometry: {
                            type: 'Polygon',
                            coordinates: [[[15.9, 45.79], [15.905, 45.79], [15.905, 45.785], [15.9, 45.79]]]
                        }
                    }
                ],
                rowCount: 1
            }
        ]);

        const res = await request(app).get('/area-monitors/1/overlay');

        expect(res.status).toBe(200);
        expect(res.body.type).toBe('FeatureCollection');
        expect(res.body.features).toEqual([
            {
                type: 'Feature',
                geometry: {
                    type: 'Polygon',
                    coordinates: [[[15.9, 45.79], [15.905, 45.79], [15.905, 45.785], [15.9, 45.79]]]
                },
                properties: {
                    parcelId: 'HR-339318-7396'
                }
            }
        ]);

        const calls = pool.getCalls();
        expect(calls).toHaveLength(2);
        expect(calls[1].sql).toContain('WITH monitor_geom AS');
    });

    it('returns 400 for an invalid monitor id', async () => {
        const res = await request(app).get('/area-monitors/nope/overlay');

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'Invalid area monitor ID.' });
    });

    it('returns 404 when the monitor is missing', async () => {
        pool.setResult({ rows: [], rowCount: 0 });

        const res = await request(app).get('/area-monitors/999/overlay');

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: 'Area monitor not found.' });
    });

    it('returns 500 when the stored polygon is invalid', async () => {
        pool.setResult({
            rows: [{ id: 1, polygon: { type: 'Polygon', coordinates: [] } }],
            rowCount: 1
        });

        const res = await request(app).get('/area-monitors/1/overlay');

        expect(res.status).toBe(500);
        expect(res.body).toEqual({ error: 'Stored monitor polygon is invalid.' });
    });

    it('filters out overlay rows without geometry', async () => {
        pool.setResults([
            {
                rows: [{ id: 1, polygon: buildPolygon() }],
                rowCount: 1
            },
            {
                rows: [
                    { parcel_id: 'HR-339318-7396', geometry: null },
                    {
                        parcel_id: 'HR-339318-7398',
                        geometry: {
                            type: 'Polygon',
                            coordinates: [[[15.9, 45.79], [15.905, 45.79], [15.905, 45.785], [15.9, 45.79]]]
                        }
                    }
                ],
                rowCount: 2
            }
        ]);

        const res = await request(app).get('/area-monitors/1/overlay');

        expect(res.status).toBe(200);
        expect(res.body.features).toEqual([
            {
                type: 'Feature',
                geometry: {
                    type: 'Polygon',
                    coordinates: [[[15.9, 45.79], [15.905, 45.79], [15.905, 45.785], [15.9, 45.79]]]
                },
                properties: { parcelId: 'HR-339318-7398' }
            }
        ]);
    });

    it('returns 500 when overlay geometry generation fails', async () => {
        pool.query = async (sql, params) => {
            pool.getCalls().push({ sql, params });
            if (sql.includes('SELECT id, polygon FROM area_monitor')) {
                return { rows: [{ id: 1, polygon: buildPolygon() }], rowCount: 1 };
            }
            throw new Error('overlay failed');
        };

        const res = await request(app).get('/area-monitors/1/overlay');

        expect(res.status).toBe(500);
        expect(res.body).toEqual({ error: 'Failed to fetch area monitor overlay.' });
    });

    it('bounds overlay spatial intersections with LIMIT 400 before clipping', async () => {
        pool.setResults([
            { rows: [{ id: 1, polygon: buildPolygon() }], rowCount: 1 },
            { rows: [], rowCount: 0 }
        ]);

        const res = await request(app).get('/area-monitors/1/overlay');
        expect(res.status).toBe(200);
        const overlaySql = pool.getCalls()[1].sql;
        expect(overlaySql).toContain('LIMIT 400');
    });
});

describe('area monitor DoS bounds and pagination', () => {
    it('rejects polygons exceeding the 100 km² bbox limit and vertex cap', async () => {
        const hugePolygon = {
            type: 'Polygon',
            coordinates: [[[15.0, 45.0], [17.0, 45.0], [17.0, 47.0], [15.0, 47.0], [15.0, 45.0]]]
        };
        const hugeRes = await request(app)
            .post('/area-monitors')
            .send({ name: 'Huge Monitor', polygon: hugePolygon, parcelIds: ['HR-339318-1'] });
        expect(hugeRes.status).toBe(400);
        expect(hugeRes.body.error).toContain('100 km²');

        const ring = Array.from({ length: 2001 }, (_, idx) => [
            15.9 + (idx % 100) * 0.00001,
            45.79 + Math.floor(idx / 100) * 0.00001
        ]);
        ring.push(ring[0]);
        const denseRes = await request(app)
            .post('/area-monitors')
            .send({
                name: 'Dense Monitor',
                polygon: { type: 'Polygon', coordinates: [ring] },
                parcelIds: ['HR-339318-1']
            });
        expect(denseRes.status).toBe(400);
        expect(denseRes.body.error).toContain('too many vertices');
        expect(pool.getCalls()).toHaveLength(0);
    });

    it('buckets IPv6 /56 allocations for both the create limiter and per-IP creator count', async () => {
        app.set('trust proxy', true);
        const successResults = [];
        for (let i = 1; i <= 10; i += 1) {
            successResults.push({ rows: [{ cnt: 0 }], rowCount: 1 });
            successResults.push({ rows: [{ id: i, name: `IPv6 ${i}`, created_at: '2026-03-28T12:00:00.000Z' }], rowCount: 1 });
        }
        pool.setResults(successResults);

        for (let i = 1; i <= 10; i += 1) {
            const res = await request(app)
                .post('/area-monitors')
                .set('X-Forwarded-For', `2001:db8:abcd:0012::${i}`)
                .send({ name: `IPv6 Monitor ${i}`, polygon: buildPolygon(), parcelIds: [`HR-339318-${i}`] });
            expect(res.status).toBe(201);
        }

        // Same /56 allocation with a rotated host suffix must hit the shared limiter and bucketed IP.
        const limited = await request(app)
            .post('/area-monitors')
            .set('X-Forwarded-For', '2001:db8:abcd:0012:ffff::99')
            .send({ name: 'IPv6 Monitor 11', polygon: buildPolygon(), parcelIds: ['HR-339318-11'] });
        expect(limited.status).toBe(429);
        const firstCreatorIp = pool.getCalls()[0].params[0];
        const secondCreatorIp = pool.getCalls()[2].params[0];
        expect(firstCreatorIp).toBe(secondCreatorIp);
        expect(firstCreatorIp).toContain('/56');
    });

    it('caps parcel expansion query and paginates GET /area-monitors', async () => {
        pool.setResults([
            { rows: [buildMonitorRow()], rowCount: 1 },
            { rows: [{ parcel_id: 'HR-339318-7396' }], rowCount: 1 },
            { rows: [], rowCount: 0 }
        ]);
        const detail = await request(app).get('/area-monitors/1');
        expect(detail.status).toBe(200);
        expect(pool.getCalls()[1].sql).toContain('LIMIT 400');

        pool.setResult({ rows: [], rowCount: 0 });
        const list = await request(app).get('/area-monitors?limit=9999&offset=10');
        expect(list.status).toBe(200);
        const listCall = pool.getCalls().at(-1);
        expect(listCall.sql).toContain('LIMIT $1 OFFSET $2');
        expect(listCall.params).toEqual([200, 10]);
    });
});
