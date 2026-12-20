// One land account for the design inspector and its printed schedule. Measurements always
// compare the design's own site with immutable source polygons, never the displayed remainders.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.DesignMarket = api;
})(typeof window === 'undefined' ? null : window, function (win) {
    'use strict';
    const grid = win?.GeometryTolerances || require('../geometry-tolerances.js');
    const arrangement = win?.__parcelArrangement || require('./parcel-arrangement.js');
    const clip = (t, op, a, b) => arrangement.clipWith(t, op, a, b, { site: 'design-market' });
    const intersects = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

    // Weight prices by the actual ground in each zone. Never charge for the same ground twice.
    // A take with an unpriced part has no complete rate or cost and stays out of the subtotal.
    function valueOf(t, take, takeM2, zones) {
        const bounds = t.bbox(take);
        let rest = take, amount = 0, pricedM2 = 0;
        const rates = [];
        for (const zone of zones) {
            if (!intersects(bounds, zone.bounds)) continue;
            const part = clip(t, 'intersect', rest, zone.feature);
            const area = part && t.area(part);
            if (!(area > 0)) continue;
            const rate = zone.feature.properties;
            rates.push({ ...rate, areaM2: area });
            amount += area * rate.amount;
            pricedM2 += area;
            rest = clip(t, 'difference', rest, zone.feature);
            if (!rest) break;
        }
        if (!rates.length || grid.isGround(t, rest)) return { rate: null, cost: null, rates: [] };
        // The extra clip snaps vertices again. Normalize its weights so a single zone
        // keeps the published rate even for a very small take.
        const rate = rates.length === 1 ? rates[0].amount : amount / pricedM2;
        for (const part of rates) part.areaM2 *= takeM2 / pricedM2;
        return { rate, cost: Math.round(rate * takeM2 * 100) / 100, rates };
    }

    function measure({ site, parcels, layer, currency, toleranceM = 0 }, t) {
        const areaM2 = t.area(site);
        if (!(areaM2 > 0)) throw new Error('Empty site');
        const bounds = t.bbox(site);
        const zones = (layer?.features || []).filter(({ properties: p }) => p.currency === currency
            && p.metric === 'land' && p.unit === 'm2-land' && p.basis === 'market' && Number.isFinite(p.amount) && p.amount > 0)
            .map(feature => ({ feature, bounds: t.bbox(feature) })).filter(zone => intersects(bounds, zone.bounds));
        const rows = [], seen = new Set();
        for (const parcel of parcels) {
            const id = parcel.properties.parcelId;
            if (seen.has(id)) continue;
            seen.add(id);
            const take = clip(t, 'intersect', site, parcel);
            if (!grid.isGround(t, take, toleranceM)) continue;
            const takeM2 = t.area(take), parcelM2 = t.area(parcel);
            rows.push({ id, parcel, take, parcelM2, takeM2, parcelShare: takeM2 / parcelM2,
                designShare: takeM2 / areaM2, ...valueOf(t, take, takeM2, zones) });
        }
        rows.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
        rows.forEach((row, i) => { row.number = i + 1; });
        const priced = rows.filter(row => row.cost !== null);
        const subtotal = priced.length ? priced.reduce((sum, row) => sum + Math.round(row.cost * 100), 0) / 100 : null;
        const coveredM2 = rows.reduce((sum, row) => sum + row.takeM2, 0);
        const uncovered = grid.uncoveredBy(t, site, rows.map(row => row.parcel), { site: 'design-market' });
        const gapM2 = grid.isGround(t, uncovered) ? t.area(uncovered) : 0;
        // Allow sub-centimetre rounding on the clipping grid, never double-count overlapping titles.
        const conflict = coveredM2 + gapM2 - areaM2 > 0.01;
        const complete = !conflict && !gapM2 && priced.length === rows.length;
        return { site, areaM2, currency, rows, gapM2, conflict, unpriced: rows.length - priced.length,
            subtotal: conflict ? null : subtotal, total: complete ? subtotal : null };
    }

    async function read(record) {
        const t = win.turf, repo = win.CadastralParcelRepository;
        const city = record.city || win.CityConfigManager.getCurrentCityId();
        const config = win.CityConfigManager.getCityConfig(city);
        const currency = win.CityMoney.currencyOf(config);
        if (win.__footprintParts.footprintParts(record).surfaceLandClaim === 'empty') {
            return { site: null, areaM2: 0, currency, rows: [], gapM2: 0, unpriced: 0, subtotal: 0, total: 0 };
        }
        let site = win.__siteBinding.siteOf(record, { turf: t });
        let parcels;
        if (site) {
            const { result } = await repo.ensureFootprint(site, { city, retainOnly: true });
            parcels = result.features;
        } else {
            const ids = win.__siteStats.boundParcelIds(record);
            if (!ids.length) throw new Error('Missing design site');
            const answer = await repo.locateIds(ids, { city });
            if (answer.missingIds.length) throw new Error('Missing source parcels');
            parcels = answer.features;
            site = parcels.reduce((a, b) => clip(t, 'union', a, b)).geometry;
        }
        let layer = null, failed = false;
        try { layer = await win.LandValueSources.load(config); }
        catch (error) { failed = true; console.warn('[Design market] Land values unavailable', error); }
        const data = measure({ site: t.feature(site), parcels, layer, currency, toleranceM: grid.designToleranceM(record) }, t);
        return { ...data, failed, configured: !!config?.landValues?.source };
    }
    function ordered(rows, key, direction) {
        return rows.slice().sort((a, b) => {
            if (a[key] == null || b[key] == null) return Number(a[key] == null) - Number(b[key] == null);
            const delta = key === 'id' ? a.id.localeCompare(b.id, undefined, { numeric: true }) : a[key] - b[key];
            return direction * delta;
        });
    }
    return Object.freeze({ measure, read, ordered });
});
