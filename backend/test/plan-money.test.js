// Unit tests for frontend/js/proposals/plan-money.js: a plan's money split by the plots it builds on
// adds up to the whole plan's (CityMoney.newBuildMoney), an unknown height stays unknown, and the
// neighbours' compensation counts fixed payments and assumed losses.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { plotMoney, compensationCents } = require('../../frontend/js/proposals/plan-money.js');
const createPlanMeasurements = require('../../frontend/js/proposals/plan-measurements.js');
const { newBuildMoney } = require('../../frontend/js/city-money.js');

const prices = { sale: 7000, construction: 3000, land: 1500, saleTax: 0, rent: 25, devCharge: 100 };

it('uses local prices until an explicit choice, keeping blank, zero and tax percentages distinct', () => {
    const CityMoney = { currentAssumptions: ([lng]) => ({
        currency: 'EUR', salesPerSqm: lng * 100, landPerSqm: lng * 10, rentPerSqmMonth: 20, saleTaxShare: 0.125
    }) };
    const { pricesAt, rememberInput } = createPlanMeasurements({ CityMoney });
    expect(pricesAt([15, 45])).toMatchObject({ sale: 1500, land: 150, rent: 20, saleTax: 0.125 });
    rememberInput('price', '5432');
    rememberInput('rent', '');
    rememberInput('sale-tax', '0');
    expect(pricesAt([16, 45])).toMatchObject({ sale: 5432, land: 160, rent: null, saleTax: 0 });
    expect(createPlanMeasurements({ CityMoney }).pricesAt([16, 45]).sale).toBe(1600);
});

describe('plan money by plot', () => {
    // Two mansard houses (extended: 240 m² after, 160 m² kept) and a new building on a bought plot.
    const plots = [
        { parcelId: 'A', landAreaM2: 0, replacedFloorAreaM2: 0, buildings: [{ gfaM2: 240, keptGfaM2: 160, extended: true }] },
        { parcelId: 'B', landAreaM2: 0, replacedFloorAreaM2: 0, buildings: [{ gfaM2: 230, keptGfaM2: 150, extended: true }] },
        { parcelId: 'C', landAreaM2: 400, replacedFloorAreaM2: 90, buildings: [{ gfaM2: 600 }] },
        { parcelId: 'D', landAreaM2: 0.4, replacedFloorAreaM2: 0, buildings: [] }
    ];

    it('gives each plot that builds or buys its money, and they add up to the whole plan', () => {
        const { rows, total } = plotMoney({ plots, prices, newBuildMoney });
        // D is only grazed (under 1 m² of its land, nothing cleared, nothing built): no row, but its cost counts.
        expect(rows.map(row => row.parcelId)).toEqual(['A', 'B', 'C']);
        expect(rows[0]).toMatchObject({ addedFloorAreaM2: 80, value: 80 * 7000, totalCost: 80 * 3100, profit: 80 * 3900 });
        const whole = newBuildMoney({ floorAreaM2: 240 + 230 + 600, keptFloorAreaM2: 160 + 150,
            plots: plots.map(({ landAreaM2, replacedFloorAreaM2 }) => ({ landAreaM2, replacedFloorAreaM2 })),
            salePerM2: 7000, constructionPerM2: 3000, landPerM2: 1500, saleTaxShare: 0, rentPerM2Month: 25, devChargePerM2: 100 });
        expect(total).toMatchObject({ addedFloorAreaM2: whole.builtFloorAreaM2, value: whole.value, totalCost: whole.totalCost, profit: whole.profit, unknown: 0 });
        // C buys its plot at the higher of its land (400 × 1500) and the floor area it clears (90 × 7000).
        expect(rows[2].totalCost).toBe(600 * 3100 + 90 * 7000);
    });

    it('keeps a plot unknown while a building on it states no height, and the totals that depend on it unknown', () => {
        const { rows, total } = plotMoney({ plots: [plots[0], { parcelId: 'E', landAreaM2: 0, replacedFloorAreaM2: 0, buildings: [{ gfaM2: 200, keptGfaM2: null, extended: true }] }],
            prices, newBuildMoney });
        expect(rows[1]).toMatchObject({ parcelId: 'E', addedFloorAreaM2: null, value: null, profit: null });
        // Never the sum of the plots that could be priced: Plan stats reads the same plan as not known.
        expect(total).toEqual({ addedFloorAreaM2: null, value: null, totalCost: null, profit: null, unknown: 1 });
    });

    it('keeps the totals every plot can answer: the value is known where only a cleared building has no height', () => {
        const cleared = { parcelId: 'F', landAreaM2: 300, replacedFloorAreaM2: null, buildings: [{ gfaM2: 500 }] };
        const { rows, total } = plotMoney({ plots: [plots[0], cleared], prices, newBuildMoney });
        expect(rows[1]).toMatchObject({ addedFloorAreaM2: 500, value: 500 * 7000, totalCost: null, profit: null });
        expect(total).toEqual({ addedFloorAreaM2: 580, value: 580 * 7000, totalCost: null, profit: null, unknown: 1 });
    });

    it('leaves the money unknown without a price, never 0', () => {
        const { rows, total } = plotMoney({ plots: [plots[0]], prices: { ...prices, sale: null }, newBuildMoney });
        expect(rows[0].value).toBeNull();
        expect(rows[0].profit).toBeNull();
        expect(total).toMatchObject({ value: null, profit: null, unknown: 1 });
    });
});

describe('neighbours’ compensation', () => {
    const rows = [
        { parcelId: 'n1', byMethod: false, considerationCents: 250000 },
        { parcelId: 'n2', byMethod: true, considerationCents: null },
        { parcelId: 'n3', byMethod: false, considerationCents: null }
    ];

    it('adds fixed payments and the multiple of each assumed loss; a neighbour paid nothing is not counted', () => {
        const losses = { n2: 1000000 };
        expect(compensationCents(rows, { multipleBasisPoints: 15000, lossCentsOf: id => losses[id] ?? null })).toEqual({ cents: 250000 + 1500000, paid: 2, unknown: 0 });
    });

    it('counts a payment by valuation method with no assumed loss as unknown', () => {
        expect(compensationCents(rows, { multipleBasisPoints: 15000 })).toEqual({ cents: 250000, paid: 1, unknown: 1 });
    });
});
