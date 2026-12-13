// An over-cap /parcels/under used to cost the FULL query before refusing.
//
// The route built every parcel's GeoJSON, its ownership join and the coverage aggregate, and only
// then compared the row count with the cap — measured at 17.2 s to answer 413 for a 59,311-parcel
// box. A client that splits and retries on that refusal (the replay's batched ground load does)
// therefore paid 17 s per attempt down the whole halving cascade: a 6 s reload became 49 s.
//
// The count is the same index scan without any of that, so the refusal now costs ~0.3 s.

import { describe, it, expect } from 'vitest';
import { under } from '../parcels/oss-database-source.js';
import { createMockPool } from './helpers/mock-pool.js';

const body = { geometry: {
    type: 'Polygon',
    coordinates: [[[15.90, 43.73], [15.91, 43.73], [15.91, 43.74], [15.90, 43.73]]]
} };

describe('POST /parcels/under refuses cheaply', () => {
    it('reports the count and refuses without building geometry or querying ownership', async () => {
        const pool = createMockPool();
        pool.setResult({ rows: [{ parcels: '5001' }] });
        await expect(under(pool, { body })).rejects.toMatchObject({ status: 413, payload: { count: 5001 } });
        expect(pool.getCalls()).toHaveLength(1);
        const [{ sql }] = pool.getCalls();
        expect(sql).toMatch(/count\(\*\) AS parcels/i);
        expect(sql).not.toMatch(/ST_AsGeoJSON|ST_Area|parcel_info/i);
    });

    it('counts and fetches the same current parcel keys at the limit', async () => {
        const pool = createMockPool();
        pool.setResult({ rows: [{ parcels: '5000' }] });
        await under(pool, { body });
        expect(pool.getCalls()).toHaveLength(2);
        const [count, data] = pool.getCalls();
        expect(data.params).toEqual(count.params);
        for (const { sql } of [count, data]) {
            expect(sql).toContain('ST_Subdivide(');
            expect(sql).toContain('p.current = true');
            expect(sql).toContain('p.geom && parts.part');
            expect(sql).toContain('ST_Intersects(p.geom, parts.part)');
            expect(sql).toContain('GROUP BY p.cestica_id');
        }
        expect(data.sql).toContain('(p.cestica_id, p.version) IN');
    });
});
