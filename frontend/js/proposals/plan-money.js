// What a plan's new floor area is worth, costs and earns, parcel by parcel: the money Plan stats
// counts for the whole plan (CityMoney.newBuildMoney), split by the plots the plan builds on, so an
// agreement's Money tab can say who gains what. Estimates at the prices given; never stored. Pure,
// UMD: window.PlanMoney in the browser, required by backend/test/plan-money.test.js.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.PlanMoney = api;
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';
    const finite = value => typeof value === 'number' && Number.isFinite(value);

    // One plot's floor area: the designed buildings' floor area and what the extended ones already
    // had. Unknown (null) while any building states no height, or an extended one no existing height.
    function floorAreaOf(buildings) {
        let gross = 0, kept = 0;
        for (const building of buildings) {
            if (!finite(building.gfaM2)) return { gross: null, kept: null };
            gross += building.gfaM2;
            if (building.extended) {
                if (!finite(building.keptGfaM2)) return { gross, kept: null };
                kept += building.keptGfaM2;
            }
        }
        return { gross, kept };
    }

    // plots: [{ parcelId (null: the plan's land on no parcel), landAreaM2, replacedFloorAreaM2,
    // buildings: [{ gfaM2, keptGfaM2, extended }] }] (the plan's designed buildings on each plot, as
    // plan-yield measureBuilding measures them). prices: { sale, construction, land, saleTax, rent,
    // devCharge } per m² (saleTax a share). newBuildMoney: CityMoney.newBuildMoney.
    // Returns { rows, total }: a row per plot that builds or buys something, { parcelId, buildings,
    // addedFloorAreaM2, value, totalCost, profit } (null where unknown, never 0), and the total of every
    // plot. A total is known only when every plot's part of it is: one plot of unknown cost leaves the
    // plan's cost and profit unknown (null), as Plan stats reads the same plan, never a sum of the rest;
    // `unknown` counts the plots with an unknown amount. The money is linear in floor area and per plot,
    // so the total is what newBuildMoney gives the whole plan; a plot the plan only grazes counts in it
    // without a row of its own.
    function plotMoney({ plots = [], prices = {}, newBuildMoney, constructionTaxIncluded = false } = {}) {
        if (typeof newBuildMoney !== 'function') throw new Error('PlanMoney.plotMoney: newBuildMoney is required');
        const rows = [], counted = [];
        for (const plot of plots) {
            const buildings = Array.isArray(plot.buildings) ? plot.buildings : [];
            const { gross, kept } = floorAreaOf(buildings);
            // A plot the plan only grazes (under 1 m² of its land) and clears nothing on is no row.
            const grazed = !buildings.length && !((finite(plot.landAreaM2) && plot.landAreaM2 >= 1) || (finite(plot.replacedFloorAreaM2) && plot.replacedFloorAreaM2 > 0));
            const money = newBuildMoney({ floorAreaM2: gross, keptFloorAreaM2: kept, plots: [{ landAreaM2: plot.landAreaM2, replacedFloorAreaM2: plot.replacedFloorAreaM2 }],
                salePerM2: prices.sale, constructionPerM2: prices.construction, landPerM2: prices.land, saleTaxShare: prices.saleTax,
                constructionTaxIncluded, rentPerM2Month: prices.rent, devChargePerM2: prices.devCharge });
            const row = { parcelId: plot.parcelId ?? null, buildings: buildings.length, addedFloorAreaM2: money.builtFloorAreaM2,
                value: money.value, totalCost: money.totalCost, profit: money.profit };
            counted.push(row);
            if (!grazed) rows.push(row);
        }
        const AMOUNTS = ['addedFloorAreaM2', 'value', 'totalCost', 'profit'];
        const sum = key => (counted.every(row => finite(row[key])) ? counted.reduce((total, row) => total + row[key], 0) : null);
        return { rows, total: { ...Object.fromEntries(AMOUNTS.map(key => [key, sum(key)])),
            unknown: counted.filter(row => AMOUNTS.some(key => !finite(row[key]))).length } };
    }

    // The compensation an agreement's neighbours receive, in cents: a fixed payment as stated, a payment
    // by valuation method as the multiple of the loss assumed for that plot (`lossCentsOf(parcelId)`,
    // null when none is assumed). rows: AgreementPresentation.affectedRows. { cents, paid, unknown }.
    function compensationCents(rows = [], { multipleBasisPoints = 10000, lossCentsOf = () => null } = {}) {
        let cents = 0, paid = 0, unknown = 0;
        for (const row of rows) {
            if (!row.byMethod && !finite(row.considerationCents)) continue;
            const loss = row.byMethod ? lossCentsOf(row.parcelId) : null;
            const amount = finite(row.considerationCents) ? row.considerationCents
                : finite(loss) && loss >= 0 ? Math.round(loss * multipleBasisPoints / 10000) : null;
            if (amount === null) { unknown += 1; continue; }
            cents += amount; paid += 1;
        }
        return { cents, paid, unknown };
    }

    return { plotMoney, compensationCents };
});
