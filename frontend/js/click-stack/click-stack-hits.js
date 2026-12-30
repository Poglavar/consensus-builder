// Everything under one map point, by geometry rather than by which layer is drawn on top
// (click-stack.md): designs and parcels from the drill stack, buildings from the drawn building
// layers, permitted massing from the planning views. With no design under the point, the parcel
// there adds its buildings and designs.
// Returns the hits object the pure click-stack model orders.
(function (global) {
    'use strict';

    // A formed piece's display number can still be its full id: proposal-parcel-identity.js
    // shortens either to what a person reads.
    function parcelLabel(id, feature) {
        const props = (feature && feature.properties) || {};
        // A cut inherits its source number. Its own outline-based id is the same one
        // the panel header shows, including when there is no synthetic index.
        if (props.rootParcelNumber && props.syntheticIndex != null) return `${props.rootParcelNumber} #${props.syntheticIndex}`;
        if (props.rootParcelId && String(props.rootParcelId) !== String(id)) return global._parcelIdLabel(id);
        if (props.rootParcelNumber) return String(props.rootParcelNumber);
        try {
            const number = feature && global.getParcelDisplayNumberFromFeature?.(feature, '');
            if (number) return global._parcelIdLabel(number);
        } catch (_) { }
        return global._parcelIdLabel(id);
    }

    // A building's name or address when the survey has one, else its footprint area.
    function buildingLabel(feature) {
        const props = feature.properties || {};
        const named = props.name || props.address || props.addr_street;
        if (named) return String(named);
        try { return global.CbFormat.formatArea(global.turf.area(feature), { maxFractionDigits: 0 }); } catch (_) { return ''; }
    }

    function designLabel(proposal, key) {
        return String(proposal.title || proposal.name || key);
    }

    function baseFeature(id) {
        try { return global.CadastralParcelRepository?.get?.(String(id)) || global.LiveParcelFabric?.get?.(String(id)) || null; }
        catch (_) { return null; }
    }

    // The cadastral parcels a formation or a design stands on, when there are several (a merged
    // park, a corridor): explicit provenance ids, the clicked one first.
    function parcelSetOf(entry) {
        const ids = entry.kind === 'proposal'
            ? entry.proposal?.cadastreParcelIds
            : entry.feature?.properties?.cadastreParcelIds;
        return Array.isArray(ids) ? Array.from(new Set(ids.map(String).filter(Boolean))) : [];
    }

    // A live piece cut from a cadastral parcel (what a road leaves either side of it) is formed
    // ground even when no design names it as its product: its own id is not one of the cadastral
    // parcels it lies on.
    function isFragment(entry) {
        const ids = entry.feature?.properties?.cadastreParcelIds;
        return Array.isArray(ids) && ids.length > 0 && !ids.map(String).includes(String(entry.id));
    }

    // What stands on the parcel under the point when no design is there (click-stack.md): its
    // buildings and its proposals, this browser's and the published ones it holds no copy of
    // (ParcelSetProposals). They are marked onParcel, so the point's own hits keep the first place.
    // onPublished runs once the published proposals arrive, when they were not known yet.
    function onParcel(parcel, onPublished) {
        const designs = [], built = [];
        try {
            const { entries } = global.ParcelSetProposals.lookup([parcel.id], { onPublished });
            entries.forEach(entry => {
                const key = entry.serverId || global.getProposalKey?.(entry.proposal) || entry.proposal.proposalId;
                designs.push({ id: String(key), label: designLabel(entry.proposal, key), createdAt: entry.proposal.createdAt,
                    proposal: entry.proposal, goal: entry.proposal.goal || '', serverId: entry.serverId || null, onParcel: true });
            });
        } catch (error) { console.error('[ClickStack] the parcel\'s proposals could not be listed', error); }
        try {
            (global.buildingsOn?.(parcel.feature) || []).forEach(hit => built.push({ id: hit.id, feature: hit.feature,
                demolition: hit.demolition, tunnelled: hit.tunnelled, label: buildingLabel(hit.feature), onParcel: true }));
        } catch (error) { console.error('[ClickStack] the parcel\'s buildings could not be listed', error); }
        return { designs, built };
    }

    function planningHits(items) {
        const hits = { permitted: [], permittedArea: [] };
        for (const item of items) {
            if (item?.role !== 'permitted') continue;
            hits[global.__clickStackModel.permittedKind(item)].push({ id: item.id, item,
                label: item.source?.parcel || global.PlanningViews?.itemTitle?.(item) || item.title || item.id });
        }
        return hits;
    }

    function hitsAt(latlng, { onPublished } = {}) {
        // The map has its own zoom gate. The Layers switch applies to every view.
        const includeParcels = global.ParcelPresenter?.isVisible?.(global.isThreeModeActive?.() ? 'model' : '2d') !== false;
        const stack = global.__drillUi?.stackAt(latlng, { includeParcels }) || [];
        const designs = [], formed = [], parcels = [];
        for (const entry of stack) {
            if (entry.kind === 'proposal') {
                // A design that only authors ground (a parcel layout) lies under the parcels it
                // formed: a click picks what stands on that ground first (click-stack-model.js).
                const ground = global.__drillStack.isGroundAuthoring(entry.proposal);
                designs.push({ id: entry.key, label: designLabel(entry.proposal, entry.key), createdAt: entry.proposal.createdAt,
                    proposal: entry.proposal, goal: entry.proposal.goal || '', entry, ...(ground ? { ground: true } : {}) });
            } else if (entry.depth > 0 || isFragment(entry)) {
                const producer = entry.producerId;
                const proposal = producer ? global.proposalStorage?.getProposal?.(producer) : null;
                formed.push({ id: entry.id, label: parcelLabel(entry.id, entry.feature), feature: entry.feature, entry,
                    designId: producer, designLabel: proposal ? designLabel(proposal, producer) : producer });
            } else {
                parcels.push({ id: entry.id, label: parcelLabel(entry.id, entry.feature), feature: entry.feature, live: true, entry });
            }
        }
        // Several cadastral parcels under one formation or design: list them all, the one under the
        // point (if any) first; consumed ones are read from the registry.
        const owner = formed[0]?.entry || designs[0]?.entry;
        const set = includeParcels && owner ? parcelSetOf(owner) : [];
        if (set.length > 1 || (!parcels.length && set.length)) {
            const first = parcels[0]?.id;
            const ordered = Array.from(new Set([first, ...set].filter(Boolean)));
            const live = new Map(parcels.map(parcel => [parcel.id, parcel]));
            parcels.length = 0;
            ordered.forEach(id => {
                const feature = live.get(id)?.feature || baseFeature(id);
                parcels.push(live.get(id) || { id, label: parcelLabel(id, feature), feature, live: false });
            });
        }
        let built = [];
        try { built = (global.buildingsAt?.(latlng) || []).map(hit => {
            const by = hit.demolition?.proposalKey || hit.demolition?.proposalId;
            const proposal = by ? global.proposalStorage?.getProposal?.(by) : null;
            return { id: hit.id, feature: hit.feature, demolition: hit.demolition,
                ...(proposal ? { affectedDesign: { id: String(by), label: designLabel(proposal, by), proposal } } : {}),
                tunnelled: hit.tunnelled, label: buildingLabel(hit.feature) };
        }); }
        catch (error) { console.error('[ClickStack] buildings could not be hit-tested', error); }
        let planning = { permitted: [], permittedArea: [] };
        try {
            if (global.PlanningViews?.isReady?.()) planning = planningHits(global.PlanningViews.itemsAt(latlng));
        } catch (error) { console.error('[ClickStack] massing could not be hit-tested', error); }
        const ground = designs.length ? null : [...formed, ...parcels].find(parcel => parcel.live !== false && parcel.feature);
        if (ground) {
            const extra = onParcel(ground, onPublished);
            const has = (list, id) => list.some(item => String(item.id) === String(id));
            designs.push(...extra.designs.filter(item => !has(designs, item.id)));
            built.push(...extra.built.filter(item => !has(built, item.id)));
        }
        const hits = { designs, built, ...planning, formed, parcels, ground: [] };
        // Nothing at all here: bare ground offers what can be drawn on it, when the place has no
        // register to wait for (ui/ground-menu-model.js decides).
        if (!designs.length && !built.length && !hits.permittedArea.length && !hits.permitted.length && !formed.length && !parcels.length) {
            const bare = includeParcels ? global.GroundMenu?.isBareGround?.(latlng)
                : global.GroundMenu?.factsAt?.(latlng)?.kind === 'no-cadastre';
            if (bare) hits.ground = [{ id: 'here', label: '' }];
        }
        return hits;
    }

    // Photo view adds the cadastral parcels its tiles show under the point (photoreal-parcels.js)
    // to the Parcel section. Formed pieces stay in the Formed section: listed among the cadastral
    // parcels too, a piece showed as a second parcel of the same name. The ground the click stands
    // on is the formed piece when there is one, else the cadastral parcel.
    function withSourceParcels(hits, sourceParcels) {
        const parcels = [...(sourceParcels || []), ...hits.parcels];
        return { hits: { ...hits, parcels }, groundParcelId: hits.formed[0]?.id || parcels[0]?.id || null };
    }

    // The app's lookups behind the neighbour rule (click-stack-neighbours.js): a selected object's
    // own references, read the same way in the map and the model view. `onPublished` runs once a
    // parcel's published proposals arrive after the lookup answered; `overrides` replace lookups
    // for a view that reads a kind from its own scene (the model view's buildings).
    function neighbourLookups({ onPublished, overrides } = {}) {
        const fabric = global.LiveParcelFabric;
        const permittedParcelId = item => String(item?.sourceEvidence?.parcelReference?.parcelId || item?.source?.parcel || '') || null;
        return {
            proposalOf: id => global.proposalStorage?.getProposal?.(String(id)) || null,
            parcelFeature: id => fabric?.get?.(String(id)) || baseFeature(id),
            isLive: id => !!fabric?.get?.(String(id)),
            formedByDesign: proposal => {
                const id = String(proposal.proposalId);
                return (fabric?.producedBy?.(id) || []).filter(feature => global.__formationDepth.isBodyParcel(proposal, feature))
                    .map(feature => ({ id: String(fabric.featureId(feature)), feature }));
            },
            piecesOfParcel: id => (fabric?.entriesForCadastre?.([String(id)], { includeCorridors: true }) || [])
                .map(feature => ({ id: String(fabric.featureId(feature)), feature, producerId: feature.properties?.producedByProposalId ?? null })),
            designsOnParcel: id => global.ParcelSetProposals.lookup([String(id)], { onPublished }).entries.map(entry => ({
                id: entry.serverId || global.getProposalKey?.(entry.proposal) || entry.proposal.proposalId, proposal: entry.proposal, serverId: entry.serverId || null })),
            builtOnParcel: feature => global.buildingsOn?.(feature) || [],
            permittedOnParcel: id => (global.PlanningViews?.isReady?.() ? global.PlanningViews.getItems() : [])
                .filter(item => item.role === 'permitted' && permittedParcelId(item) === String(id)
                    && global.PlanningViews.getAppearance?.(item) !== 'off')
                .map(item => ({ id: item.id, label: item.source?.parcel || global.PlanningViews.itemTitle?.(item) || item.title || item.id, item })),
            permittedParcel: instance => permittedParcelId(instance.item || global.PlanningViews?.getItems?.().find(item => item.id === instance.id)),
            zonesOnParcel: feature => {
                const found = global.PlanningViews?.isReady?.() ? global.PlanningViews.zonesOn?.(feature) : null;
                return found && { ...found, zones: found.zones.map(zone => ({ ...zone,
                    label: global.PlanningViews.itemTitle?.(zone.item) || zone.item.title || zone.item.id })) };
            },
            parcelLabel, designLabel, buildingLabel,
            ...(overrides || {})
        };
    }

    // { hits, added }: the hits with the selected object's neighbours merged in (the same object
    // when nothing is new) and the ids this call appended per kind.
    function withNeighbours(hits, kind, instance, options = {}) {
        return global.ClickStackNeighbours.withNeighbours(hits, kind, instance, neighbourLookups(options));
    }

    // The selected object's own geometry, shared by the 2D and model-view focus outlines.
    // A design's source parcels are provenance; its authored/result geometry is the selection.
    function featuresFor(kind, instance) {
        if (!instance) return [];
        // A plan's member that was read but never imported carries its record in memory.
        const designFeatures = key => {
            const record = global.proposalStorage?.getProposal?.(String(key)) || instance.proposal;
            const proposal = record?.content && typeof record.content === 'object'
                ? { ...record.content, proposalId: record.proposalId || record.id || key }
                : record;
            if (!proposal) return [];
            if (global.collectProposalFeatureSets) return global.collectProposalFeatureSets(proposal, { includeBuildingGeometry: true }).primaryFeatures;
            const footprint = global.__planOrder?.footprintOf?.(proposal);
            return footprint ? [footprint] : [];
        };
        let features = [];
        if (kind === 'plans' || kind === 'agreements') features = instance.features || instance.plan?.features || [];
        else if (kind === 'designs') features = designFeatures(instance.id);
        else if (kind === 'permittedArea') {
            const item = instance.item || global.PlanningViews?.getItems?.().find(item => item.id === instance.id);
            features = (item?.areas || []).map(({ geometry }) => ({ type: 'Feature', properties: {}, geometry }));
        } else if (kind === 'permitted') {
            const item = instance.item || global.PlanningViews?.getItems?.().find(item => item.id === instance.id);
            const shapes = item && global.PlanningViews?.permittedFeatures?.(item);
            features = shapes ? [...shapes.body, ...shapes.bound] : [];
            if (!features.length && !item?.volumes?.length && item?.site) features = [{ type: 'Feature', properties: {}, geometry: item.site }];
        } else if (kind === 'selection') features = [...(global.multiParcelSelection?.selectedParcels || [])].map(id => global.LiveParcelFabric?.get?.(String(id)));
        else if (kind === 'parcels' && instance.live === false) features = [global.CadastralParcelRepository?.get?.(String(instance.id)) || instance.feature];
        else features = [instance.feature || global.LiveParcelFabric?.get?.(String(instance.id)) || baseFeature(instance.id)];
        return features.filter(feature => feature?.geometry && ['Polygon', 'MultiPolygon', 'LineString', 'MultiLineString'].includes(feature.geometry.type));
    }

    global.ClickStackHits = Object.freeze({ hitsAt, planningHits, withSourceParcels, withNeighbours, neighbourLookups, parcelLabel, buildingLabel, featuresFor });
})(window);
