// proposals/plan-decision.js — the decision-sheet figures of Compare plans (plan-stats.js) that MCP
// ugt_compare (backend/agents/mcp-compare.js) reads by the same rules: built form (tallest building
// the designs draw, site coverage, floor-area ratio), road and green area, the totals of what a plan
// demolishes, the plots its money buys, its build-out periods in brief, its Permitted-limit verdict and
// the agreements backing it. Pure: features and records in, figures out; geometry operations (turf) come from the caller.
// A figure that cannot be measured is null with its reason, never 0. window.__planDecision.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.__planDecision = api;
})(typeof window !== 'undefined' ? window : null, function (root) {
    'use strict';

    const finite = value => typeof value === 'number' && Number.isFinite(value);
    const yieldApi = () => (root && root.__planYield) || require('./plan-yield.js');
    const densityApi = () => (root && root.BuildingDensityStats) || require('../building-density-stats.js');
    const corridorProfileApi = () => {
        if (root && typeof root.buildCorridorDecorations === 'function' && typeof root.corridorSegmentEntries === 'function') return root;
        if (typeof require === 'function') { try { return require('../corridor-profile.js'); } catch (_) { return null; } }
        return null;
    };
    const requireRoadView = definition => ((root && root.__corridorOsmForm) || require('../corridor-osm-form.js')).requireView(definition);
    const corridorFootprintApi = () => {
        if (root && root.__corridorFootprint) return root.__corridorFootprint;
        if (typeof require === 'function') { try { return require('../corridor-footprint.js'); } catch (_) { return null; } }
        return null;
    };

    const asFeature = geometry => (geometry && geometry.type === 'Feature' ? geometry : geometry ? { type: 'Feature', properties: {}, geometry } : null);
    function unionOf(turf, features) {
        return features.reduce((out, feature) => {
            if (!feature) return out;
            if (!out) return feature;
            try { return turf.union(out, feature) || out; } catch (_) { return out; }
        }, null);
    }
    function clippedArea(turf, feature, land) {
        if (!feature) return 0;
        if (!land) return turf.area(feature);
        try {
            const part = turf.intersect(feature, land);
            return part ? turf.area(part) : 0;
        } catch (_) { return 0; }
    }
    const latLngRingToFeature = ring => {
        if (!Array.isArray(ring) || ring.length < 3) return null;
        const coords = ring
            .filter(p => p && finite(p.lng) && finite(p.lat))
            .map(p => [p.lng, p.lat]);
        if (coords.length < 3) return null;
        const [first, last] = [coords[0], coords[coords.length - 1]];
        if (first[0] !== last[0] || first[1] !== last[1]) coords.push([first[0], first[1]]);
        return coords.length >= 4 ? { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [coords] } } : null;
    };
    function roadSealedFeature(definition, turf, profileApi, footprintApi) {
        const polygon = definition?.polygon ? asFeature(definition.polygon) : null;
        if (!polygon) return null;
        requireRoadView(definition);
        if (!profileApi?.corridorSegmentEntries || !profileApi?.buildCorridorStrips || !footprintApi?.frameForDefinition) return polygon;
        let entries;
        try { entries = profileApi.corridorSegmentEntries(definition).filter(e => Array.isArray(e.points) && e.points.length >= 2 && e.profile); }
        catch (_) { return polygon; }
        const greenTypes = profileApi.CORRIDOR_GREEN_TYPES || new Set(['verge', 'median']);
        if (!entries.some(e => (e.profile.strips || []).some(s => greenTypes.has(s?.type)))) return polygon;
        let frame;
        try { frame = footprintApi.frameForDefinition(definition); } catch (_) { return polygon; }
        let sealed = polygon;
        for (const entry of entries) {
            let strips;
            try { strips = profileApi.buildCorridorStrips([entry.points], entry.profile, frame); } catch (_) { continue; }
            for (const strip of strips) {
                if (!greenTypes.has(strip.type)) continue;
                for (const ring of strip.polygons || []) {
                    const greenFeat = latLngRingToFeature(ring);
                    if (!greenFeat || !sealed) continue;
                    try { sealed = turf.difference(sealed, greenFeat); } catch (_) { /* keep sealed */ }
                }
            }
        }
        return sealed;
    }

    /**
     * Pervious (unsealed) ground vs. sealed surface over `landFeature`.
     * Sealed surfaces are unioned once (no double counting across overlaps): standing building
     * footprints (designed + remaining existing), designed squares, designed paved surroundings,
     * designed paved road surfaces (subtracting green verges/medians when profile data exists),
     * plus any `sealedExisting` features on untouched land (such as road parcels and OSM squares).
     * Returns { landAreaM2, sealedAreaM2, perviousAreaM2, perviousPercent }, or nulls without land.
     */
    function perviousGround({ records = [], standing = [], landFeature = null, sealedExisting = [], turf, corridorProfile = null, corridorFootprint = null } = {}) {
        const landAreaM2 = landFeature && turf ? turf.area(landFeature) : null;
        if (!landFeature || !finite(landAreaM2) || landAreaM2 <= 0) {
            return { landAreaM2: null, sealedAreaM2: null, perviousAreaM2: null, perviousPercent: null };
        }
        const plan = yieldApi();
        const profileApi = corridorProfile || corridorProfileApi();
        const footprintApi = corridorFootprint || corridorFootprintApi();
        const sealed = [];
        for (const record of [...records, ...standing]) {
            for (const feature of plan.buildingFeaturesOf(record)) {
                const feat = asFeature(feature);
                if (feat) sealed.push(feat);
            }
        }
        for (const record of records || []) {
            const structure = record?.structureProposal;
            if (structure?.kind === 'square' && structure.geometry) {
                const feat = asFeature(structure.geometry);
                if (feat) sealed.push(feat);
            }
            const around = record?.geometry?.surroundings;
            if (around?.treatment === 'paved' && around.polygon) {
                const feat = asFeature(around.polygon);
                if (feat) sealed.push(feat);
            }
            const roadDef = record?.roadProposal?.definition;
            if (roadDef?.polygon) {
                const roadFeat = roadSealedFeature(roadDef, turf, profileApi, footprintApi);
                if (roadFeat) sealed.push(roadFeat);
            }
        }
        for (const feature of sealedExisting || []) {
            const feat = asFeature(feature);
            if (feat) sealed.push(feat);
        }
        const sealedAreaM2 = sealed.length ? Math.min(landAreaM2, Math.max(0, clippedArea(turf, unionOf(turf, sealed), landFeature))) : 0;
        const perviousAreaM2 = Math.max(0, landAreaM2 - sealedAreaM2);
        return { landAreaM2, sealedAreaM2, perviousAreaM2, perviousPercent: (perviousAreaM2 / landAreaM2) * 100 };
    }

    const treeCoordOf = entry => {
        if (Array.isArray(entry) && finite(entry[0]) && finite(entry[1])) return [entry[0], entry[1]];
        if (entry && Array.isArray(entry.coordinate) && finite(entry.coordinate[0]) && finite(entry.coordinate[1])) return [entry.coordinate[0], entry.coordinate[1]];
        if (entry && finite(entry.lng) && finite(entry.lat)) return [entry.lng, entry.lat];
        return null;
    };

    /**
     * Authored trees across a plan's designs: park trees, square trees, building surroundings
     * trees, and street trees planted along road verges/medians or parking bays. When `land` and
     * `turf` are provided, only trees inside `land` are counted.
     */
    function countTrees(designs, { turf = null, land = null, corridorProfile = null, corridorFootprint = null } = {}) {
        const profileApi = corridorProfile || corridorProfileApi();
        const footprintApi = corridorFootprint || corridorFootprintApi();
        const inside = coord => {
            if (!coord) return false;
            if (!land || !turf?.booleanPointInPolygon || !turf?.point) return true;
            try { return turf.booleanPointInPolygon(turf.point(coord), land); } catch (_) { return false; }
        };
        let park = 0, square = 0, surroundings = 0, street = 0;
        for (const design of designs || []) {
            const structure = design?.structureProposal;
            const kind = structure?.kind ? String(structure.kind).toLowerCase() : null;
            if ((kind === 'park' || kind === 'square') && Array.isArray(structure?.decorationDesign?.trees)) {
                for (const entry of structure.decorationDesign.trees) {
                    if (!inside(treeCoordOf(entry))) continue;
                    if (kind === 'park') park += 1; else square += 1;
                }
            }
            const aroundTrees = design?.geometry?.surroundings?.decorationDesign?.trees;
            if (Array.isArray(aroundTrees)) {
                for (const entry of aroundTrees) {
                    if (inside(treeCoordOf(entry))) surroundings += 1;
                }
            }
            const roadDef = design?.roadProposal?.definition;
            if (roadDef) requireRoadView(roadDef);
            if (roadDef && profileApi?.corridorSegmentEntries && profileApi?.buildCorridorDecorations && footprintApi?.frameForDefinition) {
                try {
                    const entries = profileApi.corridorSegmentEntries(roadDef).filter(e => Array.isArray(e.points) && e.points.length >= 2 && e.profile);
                    if (entries.length) {
                        const frame = footprintApi.frameForDefinition(roadDef);
                        for (const entry of entries) {
                            const decs = profileApi.buildCorridorDecorations([entry.points], entry.profile, frame);
                            for (const dec of decs) {
                                if (dec?.kind === 'tree' && inside([dec.lng, dec.lat])) street += 1;
                            }
                        }
                    }
                } catch (_) { /* ignore malformed road geometry */ }
            }
        }
        return { total: park + square + surroundings + street, park, square, surroundings, street };
    }

    /**
     * Road and green area of designs (records or design/v1 contents): the union of their road
     * corridors' polygons, and of their parks. On `land` (a Feature), the part on it. Square metres;
     * 0 when the plan has none (a known nothing), which is MCP's areas rule too.
     */
    function roadAndGreen(designs, { turf, land = null } = {}) {
        const green = [], roads = [];
        for (const design of designs || []) {
            const structure = design?.structureProposal;
            if (structure?.kind === 'park' && structure.geometry) green.push(asFeature(structure.geometry));
            const polygon = design?.roadProposal?.definition?.polygon;
            if (polygon) roads.push(asFeature(polygon));
        }
        return { roadAreaM2: roads.length ? clippedArea(turf, unionOf(turf, roads), land) : 0,
            greenAreaM2: green.length ? clippedArea(turf, unionOf(turf, green), land) : 0 };
    }

    /**
     * The built form of a plan: the tallest building its designs draw, new or extended (height and
     * storeys by plan-yield's rules), and over its land the site coverage of every building standing
     * after it (building-density-stats
     * summarizeDensity: the union of their footprints ÷ the land) and the floor-area ratio (the gross
     * floor area standing ÷ the land, the GFA row's own number). records: the plan's designs;
     * standing: the existing building records it leaves. Without land the ratios are null.
     */
    function builtForm({ records = [], standing = [], landFeature = null, grossFloorAreaM2 = null, turf } = {}) {
        const plan = yieldApi();
        let maxHeightM = null, maxStoreys = null, unmeasured = 0, buildings = 0;
        for (const record of records) {
            const bp = record?.buildingProposal || null;
            for (const feature of plan.buildingFeaturesOf(record)) {
                buildings += 1;
                const measured = plan.measureBuilding(feature, bp, {});
                if (!finite(measured.heightM)) { unmeasured += 1; continue; }
                // A mansard's roof holds a storey, so the building is as tall as its roof.
                const topM = finite(measured.topHeightM) ? measured.topHeightM : measured.heightM;
                if (maxHeightM === null || topM > maxHeightM) maxHeightM = topM;
                if (finite(measured.floors) && (maxStoreys === null || measured.floors > maxStoreys)) maxStoreys = measured.floors;
            }
        }
        const landAreaM2 = landFeature ? turf.area(landFeature) : null;
        let siteCoveragePercent = null;
        if (landFeature && landAreaM2 > 0) {
            const features = [...records, ...standing].flatMap(record => plan.buildingFeaturesOf(record));
            siteCoveragePercent = features.length
                ? densityApi().summarizeDensity({ parcelFeature: landFeature, buildings: features, turf }).siteCoveragePercent
                : 0;
        }
        return { buildings, unmeasuredBuildings: unmeasured, maxHeightM, maxStoreys, landAreaM2, siteCoveragePercent,
            floorAreaRatio: finite(landAreaM2) && landAreaM2 > 0 && finite(grossFloorAreaM2) ? grossFloorAreaM2 / landAreaM2 : null };
    }

    /**
     * What a plan demolishes, from one row per existing building it takes: { whole, footprintM2,
     * floorAreaM2 } (whole: gone, else cut; the footprint and floor area it loses; floorAreaM2 null when
     * the source states no height). The removed floor area is null while any is unknown (unmeasured
     * counts those). The rows are MCP's demolition records or Plan stats' cleared buildings.
     */
    function demolitionTotals(rows) {
        let buildingsRemoved = 0, buildingsCut = 0, removedFootprintM2 = 0, floorArea = 0, unmeasured = 0;
        for (const row of rows || []) {
            if (row.whole) buildingsRemoved += 1; else buildingsCut += 1;
            removedFootprintM2 += finite(row.footprintM2) ? row.footprintM2 : 0;
            if (finite(row.floorAreaM2)) floorArea += row.floorAreaM2; else unmeasured += 1;
        }
        return { buildingsRemoved, buildingsCut, removedFootprintM2, removedFloorAreaM2: unmeasured ? null : floorArea, unmeasured };
    }

    /**
     * Plan stats' cleared buildings ({ before, after } records, PresentState.clearanceSplit) as
     * demolition rows: the footprint and floor area each loses, by plan-yield's rules.
     */
    function clearedRows(cleared, assumptions = {}) {
        const plan = yieldApi();
        return (cleared || []).map(({ before, after }) => {
            const was = plan.planYield([before], assumptions).total;
            const left = after ? plan.planYield([after], assumptions).total : null;
            const footprintM2 = plan.buildingFeaturesOf(before).reduce((sum, feature) => sum + plan.geometryAreaM2(feature), 0)
                - (after ? plan.buildingFeaturesOf(after).reduce((sum, feature) => sum + plan.geometryAreaM2(feature), 0) : 0);
            return { whole: !after, footprintM2: Math.max(0, footprintM2),
                floorAreaM2: was.unmeasuredBuildings > 0 ? null : was.grossFloorAreaM2 - (left ? left.grossFloorAreaM2 : 0) };
        });
    }

    /**
     * The existing buildings whose height a source could have stated but did not answer for: the
     * building facts mark them (building-fact-sources.js `height_unanswered`), and present-state.js
     * carries the mark as `heightUnanswered`, the names of the sources that did not answer. ground:
     * PresentState.groundOf's { cleared, extended, remaining }. Returns { unanswered,
     * clearedUnanswered, standIn, sources }: `unanswered` have no floor area by plan-yield's rules
     * (neither a height nor storeys; `clearedUnanswered` of them the plan clears, so its profit is
     * unknown); `standIn` are counted by what their own source states; `sources` names who did not
     * answer. A building the plan cuts is counted once, as it stood. An outbuilding is never counted:
     * its height changes nothing. A plan's money rests only on the buildings it clears (an extended
     * building's existing height is the design's own): `clearedStandIn` and `clearedSources` are
     * theirs alone.
     */
    function heightGaps({ cleared = [], extended = [], remaining = [] } = {}) {
        const cut = new Set(cleared.map(entry => entry.after).filter(Boolean));
        const count = records => {
            let unanswered = 0, standIn = 0;
            const sources = new Set();
            for (const record of records) for (const feature of yieldApi().buildingFeaturesOf(record)) {
                const silent = feature.properties && feature.properties.heightUnanswered;
                // An outbuilding holds no floor area (plan-yield.js), so nothing rests on its height.
                if (!Array.isArray(silent) || !silent.length || feature.properties.outbuilding === true) continue;
                silent.forEach(name => sources.add(String(name)));
                if (yieldApi().measureBuilding(feature, record.buildingProposal).gfaM2 === null) unanswered += 1; else standIn += 1;
            }
            return { unanswered, standIn, sources };
        };
        const taken = count(cleared.map(entry => entry.before));
        const kept = count([...extended.map(entry => entry.before), ...remaining.filter(record => !cut.has(record))]);
        return { unanswered: taken.unanswered + kept.unanswered, clearedUnanswered: taken.unanswered, standIn: taken.standIn + kept.standIn,
            clearedStandIn: taken.standIn, sources: [...new Set([...taken.sources, ...kept.sources])], clearedSources: [...taken.sources] };
    }

    // The lng/lat box of a feature or geometry, [w, s, e, n], or null.
    function boxOf(value) {
        const box = [Infinity, Infinity, -Infinity, -Infinity];
        const walk = node => {
            if (!Array.isArray(node)) return;
            if (typeof node[0] === 'number') {
                box[0] = Math.min(box[0], node[0]); box[1] = Math.min(box[1], node[1]);
                box[2] = Math.max(box[2], node[0]); box[3] = Math.max(box[3], node[1]);
            } else node.forEach(walk);
        };
        walk((value && value.geometry ? value.geometry : value)?.coordinates);
        return box[0] <= box[2] ? box : null;
    }

    /**
     * The plots a plan buys (CityMoney.newBuildMoney plots): each input parcel's part of the land
     * the plan acquires, with the existing buildings it clears there, and the acquired land on no
     * parcel (open ground) with the buildings on none. A cleared building belongs whole to the parcel
     * that holds most of its footprint. A developer buys each plot once, so its money is the higher
     * of its land value and the value of what stands on it.
     *   parcels: [{ feature, landM2 }], landM2 the parcel's acquired land;
     *   landM2: all the acquired land (null: unknown, and so is the open-ground plot);
     *   rows: [{ footprint, ... }], footprint a Feature;
     *   ops: { intersect(a, b), areaOf(feature) }.
     * Returns [{ landM2, rows }]; the open-ground plot only when it has land or buildings, or is the
     * only plot (land an extension takes is bought for nothing, at a land price that must be known).
     */
    function acquisitionPlots({ parcels = [], landM2 = null, rows = [], ops }) {
        const plots = parcels.map(parcel => ({ landM2: parcel.landM2, rows: [], box: boxOf(parcel.feature) }));
        const rest = { landM2: null, rows: [] };
        for (const row of rows) {
            const box = boxOf(row.footprint);
            let best = null, bestM2 = 0;
            parcels.forEach((parcel, index) => {
                const other = plots[index].box;
                if (box && other && (box[2] < other[0] || other[2] < box[0] || box[3] < other[1] || other[3] < box[1])) return;
                const part = row.footprint ? ops.intersect(row.footprint, parcel.feature) : null;
                const m2 = part ? ops.areaOf(part) : 0;
                if (m2 > bestM2) { best = plots[index]; bestM2 = m2; }
            });
            (best || rest).rows.push(row);
        }
        const onParcels = plots.reduce((sum, plot) => sum + plot.landM2, 0);
        rest.landM2 = finite(landM2) ? Math.max(0, landM2 - onParcels) : null;
        const out = plots.map(({ landM2: m2, rows: on }) => ({ landM2: m2, rows: on }));
        return rest.landM2 === 0 && !rest.rows.length && out.length ? out : [...out, rest];
    }

    /**
     * A plan's build-out in brief, from plan-yield's periods: { first, last, periods, unscheduled }
     * (years; unscheduled designs), or null when no member is scheduled.
     */
    function periodSummary(result) {
        const years = (result?.byPeriod || []).map(bucket => bucket.year).filter(finite);
        if (!years.length) return null;
        return { first: Math.min(...years), last: Math.max(...years), periods: years.length,
            unscheduled: result.unassigned?.proposals || 0 };
    }

    /**
     * A plan's new buildings as the Permitted check takes them: { id, footprint, heightM, floors,
     * floorAreaM2 } by plan-yield's rules (floorAreaM2 null without a height). id: `<design>#<n>`.
     */
    function permittedBuildings(records) {
        const plan = yieldApi();
        return (records || []).flatMap((record, recordIndex) => plan.buildingFeaturesOf(record).map((feature, index) => {
            const measured = plan.measureBuilding(feature, record?.buildingProposal || null, {});
            return { id: `${record?.proposalId ?? `design-${recordIndex}`}#${index}`, footprint: feature,
                heightM: finite(measured.topHeightM) ? measured.topHeightM : finite(measured.heightM) ? measured.heightM : null, floors: finite(measured.floors) ? measured.floors : null,
                floorAreaM2: finite(measured.gfaM2) ? measured.gfaM2 : null };
        }));
    }

    /**
     * The buildings a plan's Permitted check (planning/permitted-check.js check) finds over the limits:
     * { state, buildings, breaking, breakingFloorAreaM2, conditional, unknown }. state 'none' (no
     * Permitted item under any building: no source here), 'unavailable' (the source could not be
     * read), 'breaks', 'unclear' (none fails, some conditional or unknown) or 'within'.
     * floorAreaOf(id) gives a building's gross floor area, null when unknown; the failing floor area
     * is null while any failing building's is unknown.
     */
    function permittedSummary(result, floorAreaOf = () => null) {
        const status = result?.status || 'none';
        if (status === 'unavailable') return { state: 'unavailable' };
        const byBuilding = result?.buildings || {};
        const ids = Object.keys(byBuilding);
        let breaking = 0, conditional = 0, unknown = 0, floorArea = 0, floorUnknown = false;
        for (const id of ids) {
            const value = byBuilding[id];
            if (value === 'fail') {
                breaking += 1;
                const area = floorAreaOf(id);
                if (finite(area)) floorArea += area; else floorUnknown = true;
            } else if (value === 'conditional') conditional += 1;
            else if (value === 'unknown') unknown += 1;
        }
        if (status === 'none' || ids.every(id => byBuilding[id] === 'none')) return { state: 'none', buildings: ids.length };
        return { state: breaking ? 'breaks' : conditional || unknown ? 'unclear' : 'within', buildings: ids.length,
            breaking, breakingFloorAreaM2: floorUnknown ? null : floorArea, conditional, unknown };
    }

    // An index row ({ cid, content, onchain, status }) or a stored agreement, as the Backing block reads it.
    function backingOf(row) {
        const content = row?.content && row.content.rule ? row.content : row || {};
        const rule = content.rule || {};
        const lenses = (Array.isArray(rule.lens) ? rule.lens : []).map(entry => (entry && typeof entry === 'object' ? entry.address : entry)).filter(Boolean);
        const crowdfunding = rule.electorate === 'investors';
        return {
            cid: row?.cid || row?.published?.cid || null,
            title: content.title || row?.title || null,
            electorate: rule.electorate || null,
            binding: rule.binding === true,
            stage: row?.onchain ? 'minted' : (row?.cid || row?.published) ? 'published' : 'draft',
            indexStatus: row?.onchain?.status || null,
            cluster: row?.onchain?.cluster || null,
            account: row?.onchain?.account || null,
            crowdfunding,
            lead: crowdfunding ? content.sponsor || null : null,
            lenses: crowdfunding ? lenses : [],
            lensThreshold: crowdfunding ? (lenses.length ? (rule.lensThreshold ?? 1) : 0) : null,
            targetUsdcAtomic: crowdfunding && content.funding?.targetUsdcAtomic ? String(content.funding.targetUsdcAtomic) : null,
            deadline: content.deadline || null
        };
    }

    // Comma-separated values for a table of text: quoted where a cell holds a comma, quote or line
    // break (RFC 4180), lines joined by CRLF.
    function csvOf(rows) {
        const cell = value => {
            const text = value === null || value === undefined ? '' : String(value);
            return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
        };
        return rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
    }

    return { roadAndGreen, perviousGround, countTrees, builtForm, demolitionTotals, clearedRows, heightGaps, acquisitionPlots, periodSummary, permittedBuildings, permittedSummary, backingOf, csvOf };
});
