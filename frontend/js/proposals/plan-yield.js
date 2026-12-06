// proposals/plan-yield.js — what a plan actually yields: parcels, floor area, apartments, people,
// per construction period (the caller says which year each design is built by).
//
// The plan is drawn as geometry, but the question asked of it is arithmetic: how much floor area did
// those blocks add, how many homes is that, how many people live in them. This file is the one place
// that arithmetic lives, so the stats dialog, a report and a command-line run cannot quietly disagree
// about it.
//
// Pure: proposals in, numbers out. No DOM, no map, no turf — areas are computed here from the
// GeoJSON, which is what lets a node test (and backend/scripts/plan-yield.js) run the same code the
// browser runs. Accepts BOTH shapes a proposal comes in: the client's camelCase `buildingProposal`
// and the server row's snake_case `building_proposal`.
//
// A measurement that is missing stays missing. A building with no height is counted and reported as
// unmeasured rather than given an invented storey count, because a plausible-looking floor area is
// far more expensive than an obviously absent one.
(function (global) {
    'use strict';

    // Same radius and the same ring formula turf.area uses, so a figure here and a figure measured
    // with turf elsewhere in the app agree to the digit rather than "roughly".
    const EARTH_RADIUS_M = 6378137;

    const DEFAULTS = Object.freeze({
        // Only ever used when neither the building nor its urban rule states one.
        floorHeightM: 3.0,
        // Net internal area as a share of gross floor area: stairs, lifts, walls, plant.
        efficiency: 0.8,
        // Share of floor area that is housing; the rest is counted as workplace.
        housingShare: 0.75,
        // Net m² of an average apartment.
        avgApartmentM2: 65,
        // People per apartment. Croatian census households run ~2,4 persons.
        personsPerApartment: 2.4,
        // Net m² of workplace per job.
        m2PerJob: 30
    });

    const OPEN_SPACE_KINDS = Object.freeze(['park', 'square', 'lake']);
    // A building's stated use (building-use.js) gives its own housing share, by storey.
    const useApi = () => (typeof window !== 'undefined' && window.BuildingUse)
        || (typeof require === 'function' ? require('../building-use.js') : null);

    // Roof geometry (rule-building-details.js): a mansard holds a storey, measured from its shape.
    const roofApi = () => (typeof window !== 'undefined' && window.__ruleBuildingDetails)
        || (typeof require === 'function' ? require('../rule-building-details.js') : null);

    /** A number or null — never NaN, and never a 0 conjured out of null by Number(). */
    function num(value) {
        if (value === null || value === undefined || value === '') return null;
        const n = Number(value);
        return Number.isFinite(n) ? n : null;
    }

    function positive(value) {
        const n = num(value);
        return (n !== null && n > 0) ? n : null;
    }

    const rad = deg => (deg * Math.PI) / 180;

    // Geodesic area of one lon/lat ring, signed. Signed matters: a hole winds the other way, so
    // subtracting |hole| would be wrong for a ring whose winding the source did not normalise —
    // taking the absolute value only at the end of a polygon handles both conventions.
    function ringAreaM2(ring) {
        if (!Array.isArray(ring) || ring.length < 4) return 0;
        let total = 0;
        const n = ring.length;
        for (let i = 0; i < n; i += 1) {
            const p1 = ring[(i - 1 + n) % n];
            const p2 = ring[i];
            const p3 = ring[(i + 1) % n];
            if (!Array.isArray(p1) || !Array.isArray(p2) || !Array.isArray(p3)) continue;
            const lon1 = num(p1[0]);
            const lat2 = num(p2[1]);
            const lon3 = num(p3[0]);
            if (lon1 === null || lat2 === null || lon3 === null) continue;
            total += (rad(lon3) - rad(lon1)) * Math.sin(rad(lat2));
        }
        return (total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2;
    }

    function polygonRingsAreaM2(rings) {
        if (!Array.isArray(rings) || !rings.length) return 0;
        const outer = Math.abs(ringAreaM2(rings[0]));
        let holes = 0;
        for (let i = 1; i < rings.length; i += 1) holes += Math.abs(ringAreaM2(rings[i]));
        return Math.max(0, outer - holes);
    }

    /** Area in m² of a Polygon/MultiPolygon geometry (or a Feature wrapping one). 0 for anything else. */
    function geometryAreaM2(input) {
        if (!input || typeof input !== 'object') return 0;
        const geometry = input.type === 'Feature' ? input.geometry : input;
        if (!geometry || !Array.isArray(geometry.coordinates)) return 0;
        if (geometry.type === 'Polygon') return polygonRingsAreaM2(geometry.coordinates);
        if (geometry.type === 'MultiPolygon') {
            return geometry.coordinates.reduce((sum, rings) => sum + polygonRingsAreaM2(rings), 0);
        }
        return 0;
    }

    function buildingProposalOf(proposal) {
        if (!proposal || typeof proposal !== 'object') return null;
        const bp = proposal.buildingProposal || proposal.building_proposal;
        return (bp && typeof bp === 'object') ? bp : null;
    }

    function structureProposalOf(proposal) {
        if (!proposal || typeof proposal !== 'object') return null;
        const sp = proposal.structureProposal || proposal.structure_proposal;
        return (sp && typeof sp === 'object') ? sp : null;
    }

    /**
     * Every building feature a proposal carries. The generator writes plain features into
     * `buildings`; an older client shape wrapped each in `{ feature }`, and `geometry.buildings` is
     * the cache the map fills in — accept all three rather than making the caller guess.
     */
    function buildingFeaturesOf(proposal) {
        const bp = buildingProposalOf(proposal);
        const lists = [
            proposal && proposal.geometry && proposal.geometry.buildings,
            bp && bp.buildings
        ];
        for (const list of lists) {
            if (!Array.isArray(list) || !list.length) continue;
            const features = list
                .map(entry => (entry && entry.feature ? entry.feature : entry))
                .filter(feature => feature && feature.geometry);
            if (features.length) return features;
        }
        return [];
    }

    /** The urban rule behind a building, whether it is stamped on the feature or on the proposal. */
    function ruleOf(feature, bp) {
        const onFeature = feature && feature.properties && feature.properties.urbanRule;
        if (onFeature && typeof onFeature === 'object') return onFeature;
        const onProposal = bp && bp.parameters && bp.parameters.rule;
        return (onProposal && typeof onProposal === 'object') ? onProposal : null;
    }

    /**
     * How tall this building is, in metres, or null when nothing says.
     * A rule with a min and a max is a band the generator picked a height inside, so the band's
     * midpoint is the honest reading of it when the built feature itself did not record one.
     */
    function heightMetresOf(feature, rule) {
        const props = (feature && feature.properties) || {};
        const direct = positive(props.height) ?? positive(props.heightM) ?? positive(props.HEIGHT);
        if (direct !== null) return direct;

        const floorHeight = positive(props.floorHeightM) ?? positive(rule && rule.floorHeightM);
        const floors = positive(props.floors) ?? positive(props.storeys) ?? positive(props.katova);
        if (floors !== null && floorHeight !== null) return floors * floorHeight;

        const min = positive(rule && rule.minHeightM);
        const max = positive(rule && rule.maxHeightM);
        if (min !== null && max !== null) return (min + max) / 2;
        return max ?? min;
    }

    function outerRingsOf(feature) {
        const geometry = feature && (feature.type === 'Feature' ? feature.geometry : feature);
        if (!geometry || !Array.isArray(geometry.coordinates)) return [];
        if (geometry.type === 'Polygon') return [{ ring: geometry.coordinates[0], holes: geometry.coordinates.length > 1 }];
        if (geometry.type === 'MultiPolygon') return geometry.coordinates.map(rings => ({ ring: rings[0], holes: rings.length > 1 }));
        return [];
    }

    /**
     * The storey inside a building's mansard roof: { floorAreaM2, riseM }, or null without one.
     * `siblings` are the design's other buildings: walls shared with them are party walls, which
     * decide the side the roof slopes to. A footprint with a courtyard carries no roof.
     */
    function mansardStorey(feature, siblings, kind = 'mansard') {
        const details = roofApi();
        if (!details) throw new Error('plan-yield: rule-building-details.js is not loaded, so a mansard cannot be measured');
        const parts = outerRingsOf(feature).filter(part => Array.isArray(part.ring) && part.ring.length >= 4);
        if (!parts.length) return null;
        const lat0 = parts[0].ring[0][1];
        const kx = Math.cos(lat0 * Math.PI / 180) * EARTH_RADIUS_M * Math.PI / 180, ky = EARTH_RADIUS_M * Math.PI / 180;
        const metres = ring => ring.map(p => [p[0] * kx, p[1] * ky]);
        const rings = parts.map(part => ({ xy: details.ccw(metres(part.ring)), holes: part.holes }))
            .sort((a, b) => Math.abs(details.signedArea(b.xy)) - Math.abs(details.signedArea(a.xy)));
        const neighbours = (siblings || []).filter(other => other && other !== feature)
            .flatMap(other => outerRingsOf(other).map(part => metres(part.ring)));
        const party = details.partyEdges(rings[0].xy, neighbours, 1);
        const frame = details.roofFrame(rings[0].xy, { party, metresPerUnit: 1, kind });
        if (!frame) return null;
        const floorAreaM2 = rings.reduce((sum, part) => sum + (part.holes ? 0 : details.mansardFloorAreaM2(part.xy, frame)), 0);
        return floorAreaM2 > 0 ? { floorAreaM2, riseM: frame.riseM } : null;
    }

    /**
     * One building measured. `gfaM2` is null — not 0 — when the height is unknown, so a caller that
     * sums it has to decide what to do about that instead of silently averaging in a zero.
     * `heightM` is the height of the walls. A mansard roof adds its storey: one more in `floors`,
     * its floor area in `gfaM2`, and `topHeightM` (the walls plus the roof's rise, `roofRiseM`).
     * `siblings` (the design's buildings) default to the building proposal's own list.
     * A building redrawn from an existing one (`basedOnExisting`, the Block editor's Based on existing
     * buildings) is that building, extended: `extended` is true and `keptGfaM2` is the floor area it
     * already has, measured as the new one is (its existing height over the same storey height, never
     * more than the walls now hold), or null when its existing height is not stated.
     * An existing building its source calls an outbuilding (`outbuilding`: a garage, a shed, a
     * greenhouse; building-use.js osmOutbuilding) holds no floor area, whatever its height: `gfaM2`
     * is 0 and `floors` 0, also when its height is unknown. Nobody lives or works in it, so a plan
     * that clears it removes no floor area and buys its plot as land.
     */
    function measureBuilding(feature, bp, assumptions, siblings) {
        const opts = { ...DEFAULTS, ...(assumptions || {}) };
        const footprintM2 = geometryAreaM2(feature);
        const rule = ruleOf(feature, bp);
        const props = (feature && feature.properties) || {};
        // A building that states its storeys has that many, and its own storey height is its height
        // over them: dividing a stated 64 m by an assumed 3.0 m read a 20-storey tower as 21.
        const statedFloors = positive(props.floors) ?? positive(props.storeys) ?? positive(props.katova);
        let heightM = heightMetresOf(feature, rule);
        const floorHeightM = (statedFloors !== null && heightM !== null) ? heightM / statedFloors
            : positive(rule && rule.floorHeightM)
            ?? positive(props.floorHeightM)
            ?? positive(opts.floorHeightM)
            ?? DEFAULTS.floorHeightM;
        if (heightM === null && statedFloors !== null) heightM = statedFloors * floorHeightM;
        if (props.outbuilding === true) return { footprintM2, heightM, floorHeightM, floors: 0, gfaM2: 0, rule, outbuilding: true };

        const extended = props.basedOnExisting === true;
        if (heightM === null) {
            return { footprintM2, heightM: null, floorHeightM, floors: null, gfaM2: null, rule, ...(extended ? { extended, keptGfaM2: null } : {}) };
        }
        const floors = statedFloors !== null ? Math.max(1, Math.round(statedFloors)) : Math.max(1, Math.round(heightM / floorHeightM));
        const measured = { footprintM2, heightM, floorHeightM, floors, gfaM2: footprintM2 * floors, rule };
        if (extended) {
            const existingHeightM = positive(props.existingHeight);
            measured.extended = true;
            measured.keptGfaM2 = existingHeightM === null ? null
                : footprintM2 * Math.min(floors, Math.max(1, Math.round(existingHeightM / floorHeightM)));
        }
        // A mansard of either kind holds a storey (rule-building-details.js isMansard).
        const roofKind = (rule && rule.roof) || props.roof;
        if (roofKind === 'mansard' || roofKind === 'mansard-low') {
            const others = siblings || ((bp && Array.isArray(bp.buildings)) ? bp.buildings.map(entry => (entry && entry.feature) || entry) : []);
            const mansard = mansardStorey(feature, others, roofKind);
            if (mansard) {
                Object.assign(measured, { floors: floors + 1, gfaM2: measured.gfaM2 + mansard.floorAreaM2,
                    roofRiseM: mansard.riseM, topHeightM: heightM + mansard.riseM, mansardFloorAreaM2: mansard.floorAreaM2 });
            }
        }
        return measured;
    }

    function emptyBucket(year) {
        return {
            year: year === undefined ? null : year,
            proposals: 0,
            ruleProposals: 0,
            freeformProposals: 0,
            buildings: 0,
            unmeasuredBuildings: 0,
            // Existing buildings the designs extend (measureBuilding `extended`): how many, their floor
            // area after, the floor area they already had, and how many state no existing height.
            extendedBuildings: 0,
            extendedGrossM2: 0,
            keptFloorAreaM2: 0,
            extendedUnmeasured: 0,
            footprintM2: 0,
            grossFloorAreaM2: 0,
            housingFloorAreaM2: 0,
            housingNetM2: 0,
            apartments: 0,
            people: 0,
            workFloorAreaM2: 0,
            workNetM2: 0,
            jobs: 0,
            openSpaces: 0,
            openSpaceM2: 0,
            // Buildings whose apartments were counted from a generated floor layout (unitsOf):
            // their floor area, apartments and shop net area, kept apart from the per-m² rule.
            laidOutBuildings: 0,
            laidOutGrossM2: 0,
            laidOutApartments: 0,
            laidOutShopNetM2: 0,
            laidOutWorkNetM2: 0,
            // Buildings left to the rule whose use is stated: their floor area and its housing part.
            statedGrossM2: 0,
            statedHousingM2: 0
        };
    }

    function addInto(target, source) {
        Object.keys(target).forEach(key => {
            if (key === 'year') return;
            target[key] += source[key] || 0;
        });
        return target;
    }

    /** Derived figures — computed once from the summed floor area, never accumulated per building. */
    function deriveBucket(bucket, opts) {
        const housingShare = Math.min(1, Math.max(0, num(opts.housingShare) ?? DEFAULTS.housingShare));
        const efficiency = Math.min(1, Math.max(0, num(opts.efficiency) ?? DEFAULTS.efficiency));
        const avgApartmentM2 = positive(opts.avgApartmentM2) ?? DEFAULTS.avgApartmentM2;
        const personsPerApartment = positive(opts.personsPerApartment) ?? DEFAULTS.personsPerApartment;
        const m2PerJob = positive(opts.m2PerJob) ?? DEFAULTS.m2PerJob;

        // The rule (housing share × net of gross ÷ apartment size) covers only the floor area no
        // layout counted; laid-out buildings bring their own apartments, and their shops are work.
        // A building of stated use splits by its storeys; only the rest takes the housing share.
        const unstatedM2 = Math.max(0, bucket.grossFloorAreaM2 - bucket.laidOutGrossM2 - bucket.statedGrossM2);
        bucket.housingFloorAreaM2 = unstatedM2 * housingShare + bucket.statedHousingM2;
        bucket.workFloorAreaM2 = unstatedM2 * (1 - housingShare) + (bucket.statedGrossM2 - bucket.statedHousingM2);
        bucket.housingNetM2 = bucket.housingFloorAreaM2 * efficiency;
        bucket.workNetM2 = bucket.workFloorAreaM2 * efficiency + bucket.laidOutShopNetM2 + bucket.laidOutWorkNetM2;
        bucket.apartments = bucket.laidOutApartments + Math.floor(bucket.housingNetM2 / avgApartmentM2);
        bucket.people = Math.round(bucket.apartments * personsPerApartment);
        bucket.jobs = Math.floor(bucket.workNetM2 / m2PerJob);
        return bucket;
    }

    /** The period a proposal is built by, from the caller's periodOf(proposal), or null. */
    function periodYearOf(proposal, periodOf) {
        if (typeof periodOf !== 'function') return null;
        const n = num(periodOf(proposal));
        return (n !== null && Number.isInteger(n)) ? n : null;
    }

    /** True when a proposal is part of the built plan rather than a draft sitting beside it. */
    function isApplied(proposal) {
        if (!proposal || typeof proposal !== 'object') return false;
        return proposal.applied === true;
    }

    /** One proposal's contribution, before any per-period grouping. */
    function measureProposal(proposal, assumptions) {
        const opts = { ...DEFAULTS, ...(assumptions || {}) };
        const bucket = emptyBucket(null);
        bucket.proposals = 1;

        const bp = buildingProposalOf(proposal);
        const features = buildingFeaturesOf(proposal);
        let ruleDriven = false;

        features.forEach(feature => {
            const measured = measureBuilding(feature, bp, opts, features);
            bucket.buildings += 1;
            bucket.footprintM2 += measured.footprintM2;
            if (measured.extended) {
                bucket.extendedBuildings += 1;
                if (measured.keptGfaM2 === null || measured.gfaM2 === null) bucket.extendedUnmeasured += 1;
                else bucket.keptFloorAreaM2 += measured.keptGfaM2;
                // Its floor area is an extended building's whatever is known of the existing one: an
                // unknown existing height left it out, and Plan stats counted it under "new" (Calbourne
                // Avenue: 0 new buildings with 15,700 m²).
                if (measured.gfaM2 !== null) bucket.extendedGrossM2 += measured.gfaM2;
            }
            if (measured.gfaM2 === null) bucket.unmeasuredBuildings += 1;
            else {
                bucket.grossFloorAreaM2 += measured.gfaM2;
                // A generated layout's count, when the caller has one for this building.
                const laid = typeof opts.unitsOf === 'function' ? opts.unitsOf(feature, proposal) : null;
                const apartments = laid ? num(laid.apartments) : null;
                if (apartments !== null && apartments >= 0) {
                    bucket.laidOutBuildings += 1;
                    bucket.laidOutGrossM2 += measured.gfaM2;
                    bucket.laidOutApartments += apartments;
                    bucket.laidOutShopNetM2 += num(laid.shopNetM2) ?? 0;
                    bucket.laidOutWorkNetM2 += num(laid.workNetM2) ?? 0;
                } else {
                    // A use the building states; a rule building without one keeps the housing share.
                    const share = useApi().housingShare(useApi().statedUse(feature.properties), measured.floors);
                    if (share !== null) {
                        bucket.statedGrossM2 += measured.gfaM2;
                        bucket.statedHousingM2 += measured.gfaM2 * share;
                    }
                }
            }
            if (measured.rule) ruleDriven = true;
        });

        if (features.length) {
            if (ruleDriven) bucket.ruleProposals = 1;
            else bucket.freeformProposals = 1;
        }

        const sp = structureProposalOf(proposal);
        const kind = sp && sp.kind ? String(sp.kind).toLowerCase() : null;
        if (kind && OPEN_SPACE_KINDS.includes(kind)) {
            bucket.openSpaces = 1;
            // The applied body can be smaller than the authored one (a later road built through a
            // park takes its strip): a caller holding the applied map passes `openSpaceAreaOf`.
            const applied = typeof opts.openSpaceAreaOf === 'function' ? num(opts.openSpaceAreaOf(proposal)) : null;
            bucket.openSpaceM2 = applied !== null ? applied : geometryAreaM2(sp.geometry);
        }

        return bucket;
    }

    /**
     * The whole plan.
     *
     * `byPeriod` is what each period ADDS; `cumulative` is what stands once that period is finished,
     * which is the figure a timeline wants. A period is a year: the one `periodOf(proposal)` names,
     * for a plan the year its construction window ends. Proposals without one are unscheduled —
     * built at every date — so they belong to every cumulative year.
     *
     * @param {Array} proposals raw proposals, either client- or server-shaped
     * @param {Object} [assumptions] overrides of DEFAULTS, plus { appliedOnly:boolean,
     *        periodOf:(proposal) → integer year | null,
     *        unitsOf:(feature, proposal) → { apartments, shopNetM2, workNetM2 } | null, a generated
     *        layout's count for a building (plan-units.js); buildings without one follow the per-m²
     *        rule, with their own housing share when their use is stated (building-use.js) }
     */
    function planYield(proposals, assumptions) {
        const opts = { ...DEFAULTS, ...(assumptions || {}) };
        const list = (Array.isArray(proposals) ? proposals : [])
            .filter(p => p && typeof p === 'object')
            .filter(p => (opts.appliedOnly ? isApplied(p) : true));

        const total = emptyBucket(null);
        const byYear = new Map();
        const unassigned = emptyBucket(null);

        list.forEach(proposal => {
            const measured = measureProposal(proposal, opts);
            addInto(total, measured);
            const year = periodYearOf(proposal, opts.periodOf);
            if (year === null) {
                addInto(unassigned, measured);
                return;
            }
            if (!byYear.has(year)) byYear.set(year, emptyBucket(year));
            addInto(byYear.get(year), measured);
        });

        const years = [...byYear.keys()].sort((a, b) => a - b);
        const byPeriod = years.map(year => deriveBucket(byYear.get(year), opts));

        const cumulative = [];
        const running = emptyBucket(null);
        addInto(running, unassigned);
        years.forEach(year => {
            addInto(running, byYear.get(year));
            const snapshot = emptyBucket(year);
            cumulative.push(deriveBucket(addInto(snapshot, running), opts));
        });

        return {
            assumptions: {
                floorHeightM: opts.floorHeightM,
                efficiency: opts.efficiency,
                housingShare: opts.housingShare,
                avgApartmentM2: opts.avgApartmentM2,
                personsPerApartment: opts.personsPerApartment,
                m2PerJob: opts.m2PerJob
            },
            total: deriveBucket(total, opts),
            unassigned: deriveBucket(unassigned, opts),
            byPeriod,
            cumulative
        };
    }

    /**
     * The same result under different assumptions, without measuring anything again.
     *
     * Every figure the dialog's inputs move — apartments, people, jobs, the housing split — follows
     * from grossFloorAreaM2, which does not. So a changed apartment size re-runs the derivation and
     * nothing else. It goes through the SAME deriveBucket as planYield, so the two cannot drift:
     * rederive(planYield(list, A), B) is planYield(list, B).
     */
    function rederive(result, assumptions) {
        const opts = { ...DEFAULTS, ...(assumptions || {}) };
        const again = bucket => deriveBucket({ ...bucket }, opts);
        if (!result || typeof result !== 'object') return planYield([], opts);
        return {
            assumptions: {
                floorHeightM: opts.floorHeightM,
                efficiency: opts.efficiency,
                housingShare: opts.housingShare,
                avgApartmentM2: opts.avgApartmentM2,
                personsPerApartment: opts.personsPerApartment,
                m2PerJob: opts.m2PerJob
            },
            total: again(result.total),
            unassigned: again(result.unassigned),
            byPeriod: (result.byPeriod || []).map(again),
            cumulative: (result.cumulative || []).map(again)
        };
    }

    /**
     * One total over several totals (a plan's new buildings and the existing ones that remain):
     * the measured sums added, then apartments, people and jobs derived once from the summed floor
     * area, as planYield derives them. Missing totals are skipped.
     */
    function combinedTotal(totals, assumptions) {
        const opts = { ...DEFAULTS, ...(assumptions || {}) };
        const sum = emptyBucket(null);
        (Array.isArray(totals) ? totals : []).forEach(total => { if (total && typeof total === 'object') addInto(sum, total); });
        return deriveBucket(sum, opts);
    }

    // ── The parcels a plan leaves standing ──────────────────────────────────────────────────────
    //
    // A proposal is an authored instruction. It knows its immutable cadastral scope, but it does
    // not know which live parcel pieces a particular application produced. Those pieces belong to
    // LiveParcelFabric and may legitimately differ after the same proposal is rebased onto another
    // current plan. Callers that need the materialized answer therefore pass an explicit fabric
    // snapshot; this pure module never reads saved parent/child ids from proposal records.

    function pushIds(target, list) {
        if (!Array.isArray(list)) return;
        list.forEach(id => {
            if (id === undefined || id === null) return;
            const text = String(id).trim();
            if (text) target.add(text);
        });
    }

    /** The one durable land declaration carried by a canonical proposal. */
    function cadastreIdsOf(proposal) {
        const ids = new Set();
        if (!proposal || typeof proposal !== 'object') return [];
        pushIds(ids, proposal.cadastreParcelIds);
        return [...ids];
    }

    function featureParcelId(feature) {
        const props = feature && feature.properties || {};
        const value = props.parcelId ?? props.id;
        return value === undefined || value === null ? '' : String(value).trim();
    }

    function featureCadastreIds(feature) {
        const ids = new Set();
        pushIds(ids, feature && feature.properties && feature.properties.cadastreParcelIds);
        return [...ids];
    }

    /**
     * @returns {{resulting: string[], produced: string[], consumed: string[], builtOn: string[],
     *            cadastre: string[], materialized: boolean, bound: boolean}}
     *          `resulting` is the explicit live-fabric snapshot when supplied. With no snapshot,
     *          it is the proposal set's cadastral scope and `materialized` is false.
     *          `bound` is false when no proposal binds a cadastral parcel (all on open ground):
     *          then there are no parcels to count, and a caller shows "no parcels here", not 0.
     *          Pieces minted on open ground carry no cadastral anchor, so they are never counted.
     */
    function resultingParcels(proposals, options) {
        const opts = options || {};
        const list = (Array.isArray(proposals) ? proposals : [])
            .filter(p => p && typeof p === 'object')
            .filter(p => (opts.appliedOnly ? isApplied(p) : true));

        const cadastre = new Set();
        list.forEach(proposal => cadastreIdsOf(proposal).forEach(id => cadastre.add(id)));

        if (!Array.isArray(opts.materializedFeatures)) {
            return {
                resulting: [...cadastre],
                produced: [],
                consumed: [],
                builtOn: [...cadastre],
                cadastre: [...cadastre],
                materialized: false,
                bound: cadastre.size > 0
            };
        }

        const resulting = new Set();
        const produced = new Set();
        const coveredCadastre = new Set();
        opts.materializedFeatures.forEach(feature => {
            const id = featureParcelId(feature);
            const anchors = featureCadastreIds(feature).filter(anchor => cadastre.has(anchor));
            if (!id || !anchors.length) return;
            resulting.add(id);
            anchors.forEach(anchor => coveredCadastre.add(anchor));
            const props = feature.properties || {};
            const isOriginal = anchors.length === 1 && anchors[0] === id
                && !String(props.producedByProposalId || '').trim();
            if (!isOriginal) produced.add(id);
        });

        // An absent live entry is not evidence that land vanished. This can happen while a caller
        // is still hydrating cadastral ground. Keep that cadastral parcel in the result rather than
        // manufacturing a generated id.
        cadastre.forEach(id => {
            if (!coveredCadastre.has(id)) resulting.add(id);
        });

        const builtOn = new Set([...cadastre].filter(id => resulting.has(id)));
        const consumed = new Set([...cadastre].filter(id => !resulting.has(id)));

        return {
            resulting: [...resulting],
            produced: [...produced],
            consumed: [...consumed],
            builtOn: [...builtOn],
            cadastre: [...cadastre],
            materialized: true,
            bound: cadastre.size > 0
        };
    }

    const api = {
        DEFAULTS,
        OPEN_SPACE_KINDS,
        ringAreaM2,
        geometryAreaM2,
        buildingFeaturesOf,
        heightMetresOf,
        measureBuilding,
        measureProposal,
        planYield,
        rederive,
        combinedTotal,
        cadastreIdsOf,
        resultingParcels
    };

    // Namespaced only — a bare global here could shadow a top-level function in the classic scripts
    // loaded alongside this file.
    if (typeof window !== 'undefined') window.__planYield = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
