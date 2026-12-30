// How a parcel's land divides over the zoning areas drawn on it: each area with its share of the
// parcel, largest first, and the share no area covers. Pure: geometry operations (turf 6) are
// passed in.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.ParcelZones = api;
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';
    // Under this share of the parcel an area, or a gap between areas, is drawing noise along a
    // boundary (vocabulary.md, "Outer bound": under 2 % of the lot is evidence, not a part).
    const MIN_SHARE = 0.02;
    const checkApi = () => typeof window !== 'undefined' && window.PermittedCheck ? window.PermittedCheck : require('./permitted-check.js');

    // `complete`: every area that could reach the parcel is among `items`. Without it the uncovered
    // share is unknown (null), never read as unzoned land.
    function zonesOn(items, parcel, ops, { complete = false } = {}) {
        const zones = checkApi().itemsUnder((items || []).filter(item => item?.assessment?.meaning === 'zoning-area'), parcel, ops)
            .filter(({ share }) => share >= MIN_SHARE).sort((a, b) => b.share - a.share)
            .map(({ item, share }) => ({ item, share }));
        return { zones, unzoned: complete ? unzonedShare(zones, parcel, ops) : null };
    }

    // Areas can overlap, so the rest is measured on the ground left over, not by adding shares.
    function unzonedShare(zones, parcel, ops) {
        try {
            const total = ops.area(parcel);
            let rest = parcel;
            for (const { item } of zones) {
                for (const { geometry } of item.areas?.length ? item.areas : [{ geometry: item.site }]) {
                    rest = ops.difference(rest, ops.feature(geometry));
                    if (!rest) return 0;
                }
            }
            const share = total > 0 ? ops.area(rest) / total : 0;
            return share >= MIN_SHARE ? share : 0;
        } catch (_) { return null; }
    }

    return Object.freeze({ zonesOn, MIN_SHARE });
});
