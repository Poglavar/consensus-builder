import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const t = require('@turf/turf');
const { measure, ordered } = require('../../frontend/js/proposals/design-market.js');
const sources = require('../../frontend/js/land-value-sources.js');
const box = (west, east, properties = {}) => t.bboxPolygon([16 + west / 1000, 46, 16 + east / 1000, 46.001], { properties });
const parcel = (west, east, parcelId) => box(west, east, { parcelId });
const zone = (west, east, amount, currency = 'EUR') => box(west, east, {
    amount, currency, metric: 'land', unit: 'm2-land', basis: 'market'
});
const site = box(1, 5);
const left = parcel(0, 3, '10'), right = parcel(3, 7, '20');
const price = (zones, parcels = [left, right], shape = site) => measure({
    site: shape, parcels, layer: t.featureCollection(zones), currency: 'EUR'
}, t);

describe('market cost of the ground in a design', () => {
    it('uses the entire source parcel and design for their respective shares, ignoring boundary touches and duplicate ids', () => {
        const data = price([zone(0, 2.5, 400), zone(2.5, 8, 800)], [right, left, right, parcel(5, 8, '30')]);
        expect(data.rows.map(row => row.id)).toEqual(['10', '20']);
        const [a, b] = data.rows;
        expect(a.takeM2).toBeCloseTo(t.area(site) / 2);
        expect(a.designShare).toBeCloseTo(0.5);
        expect(a.parcelShare).toBeCloseTo(2 / 3);
        expect(b.parcelShare).toBeCloseTo(0.5);
        expect(a.rate).toBeCloseTo(500);
        expect(a.rates[0].areaM2).toBeCloseTo(0.75 * a.takeM2);
        expect(a.rates[1].areaM2).toBeCloseTo(0.25 * a.takeM2);
        expect(b.rate).toBeCloseTo(800);
        expect(a.cost).toBe(Math.round(a.takeM2 * 50000) / 100);
        expect(data.total).toBeCloseTo(a.cost + b.cost, 5);
    });

    it('combines disconnected takes in a single row and prices only the parts taken', () => {
        const shape = t.multiPolygon([box(1, 1.5).geometry.coordinates, box(2, 2.25).geometry.coordinates]);
        const data = price([zone(0, 1.5, 200), zone(2, 3, 500)], [left], shape);
        expect(data.rows).toHaveLength(1);
        expect(data.rows[0].rate).toBeCloseTo(300);
        expect(data.total).toBeCloseTo(300 * t.area(shape), 1);
    });

    it('keeps partially covered and wrong-currency takes out of a clearly separate subtotal', () => {
        const data = price([zone(0, 4, 570), zone(4, 8, 90, 'USD')]);
        expect(data.unpriced).toBe(1);
        expect(data.total).toBeNull();
        expect(data.subtotal).toBe(data.rows[0].cost);
        expect(data.rows[1]).toMatchObject({ rate: null, cost: null });
        expect(price([])).toMatchObject({ total: null, subtotal: null, unpriced: 2 });
    });

    it('identifies gaps and overlapping titles even if their areas cancel', () => {
        const gap = price([zone(0, 6, 100)], [left]);
        expect(gap.gapM2).toBeCloseTo(t.area(site) / 2);
        expect(gap.total).toBeNull();
        const overlap = price([zone(0, 6, 100)], [left, parcel(2, 4, '12')]);
        expect(overlap).toMatchObject({ conflict: true, total: null, subtotal: null });
    });

    it('sorts numerically in both directions without changing map numbers and keeps unknown prices last', () => {
        const rows = [{ id: '10', cost: null }, { id: '2', cost: 5 }, { id: '3', cost: 100 }];
        expect(ordered(rows, 'id', 1).map(row => row.id)).toEqual(['2', '3', '10']);
        expect(ordered(rows, 'cost', -1).map(row => row.id)).toEqual(['3', '2', '10']);
        expect(ordered(rows, 'cost', 1).map(row => row.id)).toEqual(['2', '3', '10']);
        expect(rows[0].id).toBe('10');
    });
});

describe('configured Zagreb price polygons', () => {
    const config = { landValues: { source: 'zagreb-ppv' } };
    const input = { type: 'FeatureCollection', metric: 'land', slot: 1, features: [
        box(0, 2, { value: 570, block_name: 'West', effective_date: '2026-01-01' }), box(2, 4, { value: null })
    ] };
    it('omits missing observations, retries a failure and shares one city request independent of design geometry', async () => {
        const fetchImpl = vi.fn().mockResolvedValueOnce({ ok: false, status: 503 })
            .mockResolvedValue({ ok: true, json: async () => input });
        expect(await sources.load({}, fetchImpl)).toBeNull();
        expect(fetchImpl).not.toHaveBeenCalled();
        await expect(sources.load(config, fetchImpl)).rejects.toThrow('503');
        const [a, b] = await Promise.all([sources.load(config, fetchImpl), sources.load(config, fetchImpl)]);
        expect(fetchImpl).toHaveBeenCalledTimes(2);
        expect(fetchImpl).toHaveBeenLastCalledWith('https://zagreb.lol/api/ppv/blocks?metric=land&slot=1',
            expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer' }));
        expect(a).toBe(b);
        expect(a.features).toHaveLength(1);
        expect(a.features[0].properties).toMatchObject({ amount: 570, unit: 'm2-land', currency: 'EUR', basis: 'market',
            sourceId: 'zagreb-ppv', asOf: '2026-01-01', scope: 'West' });
    });
    it.each([{ partial: true }, { slot: 2 }, { metric: 'sale' }])('refuses mismatched layers %s', async patch => {
        const adapter = sources.registry.open(config.landValues.source, {
            fetchImpl: async () => ({ ok: true, json: async () => ({ ...input, ...patch }) })
        });
        await expect(adapter.zones()).rejects.toThrow('Invalid land layer');
    });
});
