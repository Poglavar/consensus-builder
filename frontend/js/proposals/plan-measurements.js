// Plan stats, Compare and an agreement's Money tab share ground measurements and price assumptions.
// This file has no dialog dependency. Opening Money first must give the same figures.
(function (root, create) {
    if (typeof module === 'object' && module.exports) module.exports = create;
    if (root) root.PlanMeasurements = create(root);
})(typeof window !== 'undefined' ? window : null, function createPlanMeasurements(sources) {
    'use strict';
    const { __planYield: api, __planDecision: decision, __siteStats: siteStats, __parcelArrangement: arrangement,
        turf, PlanAnalysis, PresentState, EconomicSources, CityMoney, requestAnimationFrame } = sources;

    // A resulting parcel smaller than this on the plan's land is a sliver along its edge, not a parcel.
    const MIN_RESULTING_PARCEL_M2 = 1;

    // The area of a feature on the plan's land (the shared clip, parcel-arrangement.js clipWith).
    function landAreaOf(feature, land) {
        if (!land) return 0;
        const piece = arrangement.clipWith(turf, 'intersect', feature, land, { site: 'plan-stats' });
        return piece ? api.geometryAreaM2(piece) : 0;
    }

    // These measurements depend only on the replayed ground and the chosen scope. Keep them
    // through the land and apartment updates and through changes to financial assumptions.
    const geometryByRecords = new WeakMap();
    async function measureGeometry(snapshot, signal) {
        signal.throwIfAborted();
        const { records, materializedFeatures, cadastralFeatures, landFeature, extendedLandFeature = null } = snapshot;
        const previous = geometryByRecords.get(records);
        if (previous && previous.materializedFeatures === materializedFeatures
            && previous.cadastralFeatures === cadastralFeatures && previous.landFeature === landFeature
            && previous.extendedLandFeature === extendedLandFeature) {
            return { ...snapshot, ...previous.measurements };
        }
        const areas = new Map();
        for (const feature of materializedFeatures) {
            const { producedByProposalId: id, structureType: kind } = feature.properties || {};
            if (!id || !kind) continue;
            if (!areas.has(id)) areas.set(id, new Map());
            const kinds = areas.get(id);
            kinds.set(kind, (kinds.get(kind) || 0) + api.geometryAreaM2(feature));
        }
        const parcels = api.resultingParcels(records, { materializedFeatures });
        const byId = new Map([...cadastralFeatures, ...materializedFeatures].map(f => [String(f.properties?.parcelId ?? f.id), f]));
        // The resulting parcels on the plan's land, each measured by its part there: the rest of a
        // large parcel a design cut is the owner's land the plan does not touch, and is not one of
        // them. A resulting parcel this browser holds no shape for counts, unmeasured.
        let measuredArea = 0, measuredCount = 0, resultingCount = 0;
        let slice = Date.now();
        for (const id of parcels.resulting) {
            signal.throwIfAborted();
            if (requestAnimationFrame && Date.now() - slice >= 8) {
                await new Promise(resolve => setTimeout(resolve, 0));
                signal.throwIfAborted();
                slice = Date.now();
            }
            const feature = byId.get(id);
            if (!feature) { resultingCount += 1; continue; }
            const area = landAreaOf(feature, landFeature);
            if (area < MIN_RESULTING_PARCEL_M2) continue;
            resultingCount += 1;
            measuredArea += area;
            measuredCount += 1;
        }
        const noParcels = parcels.bound === false;
        // Site/binding figures (proposals/site-stats.js). Optional: without it the dialog still counts
        // parcels, it just cannot say how much of the plan stands on open ground.
        const ground = siteStats?.planGround(records);
        // The land the plan covers: the ground its designs take (PlanAnalysis.prepare landFeature),
        // open ground included, never the untouched rest of the parcels they stand on.
        const landM2 = landFeature ? api.geometryAreaM2(landFeature) : null;
        const planAreaM2 = Number.isFinite(landM2) ? landM2 : null;
        // The land the new floor area pays for: the plan's land less the land of the designs that
        // extend existing buildings (PlanAnalysis.prepare extendedLandFeature), which nobody buys.
        const acquiredLandM2 = planAreaM2 === null ? null
            : Math.max(0, planAreaM2 - (extendedLandFeature ? api.geometryAreaM2(extendedLandFeature) : 0));
        const parcelFigures = {
            parcelCount: noParcels ? null : resultingCount,
            parcelProduced: noParcels ? null : parcels.produced.length,
            parcelConsumed: noParcels ? null : parcels.consumed.length,
            parcelMeasuredCount: noParcels ? null : measuredCount,
            parcelMeasuredArea: noParcels ? null : measuredArea,
            openGroundM2: ground && Number.isFinite(ground.openGroundM2) ? ground.openGroundM2 : null, planAreaM2, acquiredLandM2
        };
        const measurements = { parcelFigures, openSpaceAreaOf: proposal =>
            areas.get(proposal.proposalId)?.get(proposal.structureProposal?.kind) ?? null };
        geometryByRecords.set(records, { materializedFeatures, cadastralFeatures, landFeature, extendedLandFeature, measurements });
        return { ...snapshot, ...measurements };
    }

    // The plan's ground read with its roads, parks, squares and existing buildings:
    // { land, remaining } or { groundError }.
    async function withGround(snapshot, assumptions, signal) {
        try { return { ...snapshot, ...(await PresentState.groundOf(snapshot, { ...assumptions, signal })) }; }
        catch (error) {
            if (signal?.aborted) throw error;
            console.error(`[${new Date().toISOString()}] [PlanStats] the land of ${snapshot.plan?.content?.title || 'a plan'} could not be split`, error);
            return { ...snapshot, groundError: error && error.message ? error.message : String(error) };
        }
    }

    // The floor area of the existing buildings a plan clears, by the same plan-yield rules as the
    // floor area it adds: each cleared building's floor area as it stands, less what is left of it
    // (PresentState.groundOf cleared). { floorAreaM2, unmeasured, totals }: floorAreaM2 is null until
    // the ground is read, and when a cleared building states no height (unmeasured counts those);
    // totals are what Compare plans lists as demolished (plan-decision.js demolitionTotals).
    function clearedFloorArea(cleared, assumptions) {
        if (!Array.isArray(cleared)) return { floorAreaM2: null, unmeasured: 0, totals: null };
        const totals = decision.demolitionTotals(decision.clearedRows(cleared, assumptions));
        return { floorAreaM2: totals.removedFloorAreaM2, unmeasured: totals.unmeasured, totals };
    }

    // The plots the plan's money buys (plan-decision.js acquisitionPlots), as CityMoney.newBuildMoney
    // takes them: each parcel the plan stands on, with its part of the plan's land less the land of the
    // designs that only extend (acquiredLandM2), and the plan's land on no parcel; each with the floor
    // area the plan clears there (null while a cleared building states no height).
    function acquiredPlots(ground, assumptions, designed = []) {
        const ops = PresentState.ops;
        const onLand = (feature, land) => {
            if (!land) return 0;
            const piece = ops.intersect(feature, land);
            return piece ? ops.areaOf(piece) : 0;
        };
        const parcels = [];
        (ground.cadastralFeatures || []).forEach(feature => {
            const m2 = onLand(feature, ground.landFeature);
            if (m2 > 0) parcels.push({ feature, parcelId: String(feature.properties?.parcelId ?? feature.id), landM2: Math.max(0, m2 - onLand(feature, ground.extendedLandFeature)) });
        });
        const cleared = (ground.cleared || []).map(entry => ({ footprint: entry.before.buildingProposal.buildings[0], entry }));
        const plots = decision.acquisitionPlots({ parcels, landM2: ground.parcelFigures?.acquiredLandM2 ?? null, rows: [...designed, ...cleared], ops });
        return plots.map((plot, index) => ({
            parcelId: index < parcels.length ? parcels[index].parcelId : null,
            landAreaM2: plot.landM2,
            replacedFloorAreaM2: clearedFloorArea(plot.rows.filter(row => !row.designed).map(row => row.entry), assumptions).floorAreaM2,
            buildings: plot.rows.filter(row => row.designed).map(row => row.measured)
        }));
    }

    // A plan measured as Plan stats measures it, by plot: each parcel the plan stands on (and its land on
    // no parcel), with its part of the land the plan buys, the existing floor area it clears there and
    // the designed buildings standing on it, each measured by plan-yield measureBuilding. Buildings and
    // cleared floor area go to the plot they overlap most (plan-decision.js acquisitionPlots).
    // { at, plots: [{ parcelId (null: on no parcel), landAreaM2, replacedFloorAreaM2, buildings }], heights }
    // for PlanMoney.plotMoney; `heights`: the existing buildings a source of heights did not answer for
    // (plan-decision.js heightGaps). Throws when the ground (the existing buildings) cannot be read.
    async function planPlots(plan, { signal = new AbortController().signal } = {}) {
        const snapshot = await measureGeometry(await PlanAnalysis.prepare(plan, { signal }), signal);
        const assumptions = { ...api.DEFAULTS, appliedOnly: true };
        const ground = await withGround(snapshot, assumptions, signal);
        signal.throwIfAborted();
        if (ground.groundError) throw new Error(ground.groundError);
        // The designs' buildings, of the applied records as Plan stats counts them (appliedOnly).
        const designed = (ground.records || []).filter(record => record && record.applied === true).flatMap(record => {
            const features = api.buildingFeaturesOf(record);
            const bp = record.buildingProposal || record.building_proposal || null;
            return features.map(feature => ({ footprint: feature, designed: true, measured: api.measureBuilding(feature, bp, assumptions, features) }));
        });
        return { at: EconomicSources.locationOf(ground.landFeature), heights: decision.heightGaps(ground),
            plots: acquiredPlots(ground, assumptions, designed) };
    }

    // What the reader typed into either dialog's assumptions, by input key (price, housing-share, ...):
    // Plan stats and Compare plans start from it and write to it, so one change holds in both.
    // Only explicit price choices are remembered. A place's defaults must follow the plan.
    const typedAssumptions = new Map();
    const rememberedInput = key => typedAssumptions.get(key);
    function rememberInput(key, value) { typedAssumptions.set(key, value); }
    function priceInputs(price) {
        return {
            price: price.salesPerSqm, construction: price.constructionPerSqm, land: price.landPerSqm,
            'dev-charge': price.devChargePerSqm, rent: price.rentPerSqmMonth,
            'sale-tax': Number.isFinite(price.saleTaxShare) ? Math.round(price.saleTaxShare * 1000) / 10 : null
        };
    }

    // The sale, construction and monthly rent prices per m² typed into a dialog, { sale, construction,
    // rent }, never below zero; an empty input is no price (null), so what depends on it reads "—"
    // rather than 0.
    function readPrices(value) {
        const read = key => {
            const text = String(value(key) ?? '').trim();
            return text === '' ? null : Math.max(0, Number(text) || 0);
        };
        const tax = read('sale-tax');
        return { sale: read('price'), construction: read('construction'), land: read('land'),
            saleTax: tax === null ? null : tax / 100, rent: read('rent'), devCharge: read('dev-charge') };
    }

    // ── Plan money by parcel (an agreement's Money tab, agreement-panel.js) ──────────────────────
    // The prices Plan stats and Compare plans count with now, at the place `at` ([lng, lat]): those the
    // reader set, else the place's own. { currency, constructionTaxIncluded, sale, construction, land,
    // saleTax (a share), rent, devCharge }, as priceIn reads a dialog; an unknown price is null.
    function pricesAt(at) {
        const price = CityMoney.currentAssumptions(at);
        const defaults = priceInputs(price);
        return { currency: price.currency, constructionTaxIncluded: price.constructionTaxIncluded === true,
            ...readPrices(key => rememberedInput(key) ?? defaults[key]) };
    }

    return Object.freeze({
        measureGeometry, withGround, clearedFloorArea, acquiredPlots, planPlots,
        rememberInput, rememberedInput, priceInputs, readPrices, pricesAt
    });
});
