// proposals/layer-render.js — extracted from proposals.js (behavior-preserving relocation).

function ensureProposalHighlightPanes(targetMap) {
    if (!targetMap || typeof targetMap.getPane !== 'function' || typeof targetMap.createPane !== 'function') {
        return null;
    }

    // Keep these above markerPane (600) but below popupPane (700)
    const panes = {
        highlight: { name: 'proposalHighlightPane', zIndex: 650 },
        hover: { name: 'proposalHoverPane', zIndex: 660 },
        hoverLabels: { name: 'proposalHoverLabelPane', zIndex: 670 },
        draftSource: { name: 'proposalDraftSourcePane', zIndex: 674 },
        draft: { name: 'proposalDraftPane', zIndex: 676 }
    };

    Object.values(panes).forEach(({ name, zIndex }) => {
        try {
            if (!targetMap.getPane(name)) {
                targetMap.createPane(name);
            }
            const pane = targetMap.getPane(name);
            if (pane && pane.style) {
                pane.style.zIndex = String(zIndex);
            }
        } catch (error) {
            console.warn('ensureProposalHighlightPanes: unable to create pane', name, error);
        }
    });

    window.__proposalHighlightPanes = {
        highlight: panes.highlight.name,
        hover: panes.hover.name,
        hoverLabels: panes.hoverLabels.name,
        draftSource: panes.draftSource.name,
        draft: panes.draft.name
    };

    return window.__proposalHighlightPanes;
}

function ensureProposalOverlayGroups() {
    if (typeof map === 'undefined' || !map) {
        return {};
    }

    const panes = ensureProposalHighlightPanes(map);

    if (!window.proposalPreviewGroup) {
        window.proposalPreviewGroup = L.featureGroup().addTo(map);
    }
    if (!window.proposalBorderGroup) {
        window.proposalBorderGroup = L.featureGroup().addTo(map);
    }
    if (!window.proposalInspectionGroup) {
        window.proposalInspectionGroup = L.featureGroup().addTo(map);
    }
    if (!window.proposalHoverGroup) {
        window.proposalHoverGroup = L.featureGroup().addTo(map);
    }
    if (!window.proposalHoverLabelGroup) {
        window.proposalHoverLabelGroup = L.featureGroup().addTo(map);
    }
    if (!window.proposalBackgroundGroup) {
        window.proposalBackgroundGroup = L.featureGroup().addTo(map);
    }
    if (!window.proposalAcceptedGroup) {
        window.proposalAcceptedGroup = L.featureGroup().addTo(map);
    }
    if (!window.proposalBuildingPreviewGroup) {
        window.proposalBuildingPreviewGroup = L.featureGroup().addTo(map);
    }
    if (!window.proposalDraftSourceGroup) {
        window.proposalDraftSourceGroup = L.featureGroup().addTo(map);
    }
    if (!window.proposalDraftPreviewGroup) {
        window.proposalDraftPreviewGroup = L.featureGroup().addTo(map);
    }

    // Attach pane metadata so individual layers can render in a dedicated high-zIndex pane.
    // (FeatureGroup itself doesn't accept pane options.)
    if (panes) {
        window.proposalPreviewGroup.__paneName = panes.highlight;
        window.proposalBorderGroup.__paneName = panes.highlight;
        window.proposalInspectionGroup.__paneName = panes.highlight;
        window.proposalBackgroundGroup.__paneName = panes.highlight;
        window.proposalAcceptedGroup.__paneName = panes.highlight;
        window.proposalBuildingPreviewGroup.__paneName = panes.highlight;
        window.proposalHoverGroup.__paneName = panes.hover;
        window.proposalHoverLabelGroup.__paneName = panes.hoverLabels;
        window.proposalDraftSourceGroup.__paneName = panes.draftSource;
        window.proposalDraftPreviewGroup.__paneName = panes.draft;
    }

    return {
        preview: window.proposalPreviewGroup,
        border: window.proposalBorderGroup,
        inspection: window.proposalInspectionGroup,
        hover: window.proposalHoverGroup,
        hoverLabels: window.proposalHoverLabelGroup,
        background: window.proposalBackgroundGroup,
        accepted: window.proposalAcceptedGroup,
        buildingPreview: window.proposalBuildingPreviewGroup,
        draftSource: window.proposalDraftSourceGroup,
        draft: window.proposalDraftPreviewGroup
    };
}

function proposalDraftGeometryFeatures(descriptor, draft) {
    const features = [];
    const pushGeometry = (value, properties = {}) => {
        if (!value) return;
        if (value.type === 'Feature') {
            if (value.geometry) features.push(value);
            return;
        }
        if (value.type === 'FeatureCollection') {
            (value.features || []).forEach(feature => pushGeometry(feature));
            return;
        }
        if (value.type && Array.isArray(value.coordinates)) {
            features.push({ type: 'Feature', properties, geometry: value });
        }
    };

    if (descriptor?.kind === 'corridor') {
        const definition = descriptor.definition || {};
        pushGeometry(definition.polygon, { draftKind: 'corridor' });
        if (!features.length) {
            const raw = definition.points || definition.segments || [];
            const segments = Array.isArray(raw?.[0]) ? raw : (raw.length ? [raw] : []);
            segments.forEach((segment, index) => {
                const coordinates = (segment || []).map(point => {
                    const lat = Number(point?.lat !== undefined ? point.lat : point?.[1]);
                    const lng = Number(point?.lng !== undefined ? point.lng : point?.[0]);
                    return Number.isFinite(lat) && Number.isFinite(lng) ? [lng, lat] : null;
                }).filter(Boolean);
                if (coordinates.length >= 2) pushGeometry({ type: 'LineString', coordinates }, { draftKind: 'corridor', segmentIndex: index });
            });
        }
    } else if (descriptor?.kind === 'buildings') {
        (descriptor.features || []).forEach(feature => pushGeometry(feature));
    } else if (descriptor?.kind === 'parcel-layout') {
        (descriptor.plots || []).forEach(plot => pushGeometry(plot && plot.geometry));
    } else {
        pushGeometry(descriptor?.geometry || null);
    }

    if (!features.length) {
        (descriptor?.parcelIds || draft?.fields?.selectedParcelIds || []).forEach(parcelId => {
            const feature = getParcelFeatureForHighlight(parcelId, draft?.sourceSnapshot || null, { skipRecovery: true });
            if (feature) features.push(feature);
        });
    }
    return features;
}

function updateProposalDraftMapPreview(detail) {
    const groups = ensureProposalOverlayGroups();
    if (!groups.draftSource || !groups.draft) return;
    groups.draftSource.clearLayers();
    groups.draft.clearLayers();
    if (!detail) return;

    const draft = window.proposalDraftStore?.getDraft?.(detail.draftId) || null;
    const sourceStyle = {
        color: detail.sourceStyle?.color || '#64748b',
        fillColor: detail.sourceStyle?.color || '#64748b',
        weight: 3,
        opacity: 0.55,
        fillOpacity: 0.08,
        dashArray: '3 7',
        className: 'proposal-draft-source-geometry'
    };
    const draftStyle = {
        color: detail.draftStyle?.color || '#2563eb',
        fillColor: detail.draftStyle?.color || '#2563eb',
        weight: 4,
        opacity: 1,
        fillOpacity: 0.2,
        dashArray: detail.draftStyle?.dashArray || '8 5',
        className: 'proposal-draft-preview-geometry'
    };

    if (detail.sourceProposal) {
        let sourceFeatures = [];
        try {
            const sets = collectProposalFeatureSets(detail.sourceProposal, { includeBuildingGeometry: true });
            sourceFeatures = sets.primaryFeatures?.length ? sets.primaryFeatures : sets.parcelFeatures || [];
        } catch (_) { }
        sourceFeatures.forEach(feature => addFeatureToGroup(feature, groups.draftSource, sourceStyle));
    }
    if (detail.draftPreview) {
        proposalDraftGeometryFeatures(detail.draftPreview, draft)
            .forEach(feature => addFeatureToGroup(feature, groups.draft, draftStyle));
    }
    try { groups.draftSource.bringToFront?.(); } catch (_) { }
    try { groups.draft.bringToFront?.(); } catch (_) { }
}

if (typeof window !== 'undefined') window.updateProposalDraftMapPreview = updateProposalDraftMapPreview;

function clearProposalBackgroundLayers() {
    const groups = ensureProposalOverlayGroups();
    if (groups.background) groups.background.clearLayers();
}

function clearProposalAcceptedLayers() {
    const groups = ensureProposalOverlayGroups();
    if (groups.accepted) groups.accepted.clearLayers();
}

function clearProposalHoverLayers() {
    const groups = ensureProposalOverlayGroups();
    if (groups.hover) groups.hover.clearLayers();
    if (groups.hoverLabels) groups.hoverLabels.clearLayers();
}

// Inspection survives pointer hover and mouseout. Its owner clears it when selection closes.
function highlightFeaturesForInspection(features, style = {}) {
    const group = ensureProposalOverlayGroups().inspection;
    if (!group) return;
    group.clearLayers();
    for (const feature of features || []) {
        addFeatureToGroup(feature, group, window.MapHighlight.style(style), null);
    }
}

// A hover usually answers more than one question at once: a proposal's own BODY — the building
// footprint, the corridor surface, the park polygon — is not the same shape as the PARCELS it
// stands on. Painting both in a single colour left a hovered proposal unreadable (a bunch of
// identical borders, with no way to tell which building was meant), so a caller passes one group
// per meaning. Groups are drawn in order, later ones on top; the hover layer is cleared exactly
// once, before the first group, so nothing a caller draws wipes what it drew a moment earlier.
function highlightFeatureGroupsForHover(featureGroups) {
    const groups = ensureProposalOverlayGroups();
    if (!groups.hover || !groups.hoverLabels) return;

    const panes = window.__proposalHighlightPanes || null;

    groups.hover.clearLayers();
    groups.hoverLabels.clearLayers();

    if (!Array.isArray(featureGroups)) return;

    featureGroups.forEach(group => {
        if (!group || !Array.isArray(group.features)) return;
        const {
            features,
            color = window.MapHighlight.color,
            weight = 5,
            dashArray = '4 4',
            // Outlines are hollow unless a caller asks for a fill. A filled shape reads as "this
            // object" rather than "this boundary", which is what separates the hovered body from
            // the parcels around it.
            fillColor = null,
            fillOpacity = 0,
            showLabels = false,
            className = 'proposal-hover-outline proposal-hover-outline--animate'
        } = group;

        features.forEach(feature => {
            if (!feature || !feature.geometry) return;
            try {
                const outline = L.geoJSON(feature, {
                    pane: panes?.hover || undefined,
                    style: {
                        color,
                        weight,
                        fillColor: fillColor || color,
                        fillOpacity,
                        dashArray,
                        className
                    },
                    interactive: false
                });
                outline.addTo(groups.hover);

                if (showLabels) {
                    const broj = getParcelDisplayNumberFromFeature(feature);
                    const center = getFeatureCentroid(feature);
                    if (broj && center) {
                        const label = L.marker(center, {
                            pane: panes?.hoverLabels || undefined,
                            icon: L.divIcon({
                                className: 'proposal-hover-parcel-label',
                                html: `${broj}`,
                                iconSize: [46, 20],
                                iconAnchor: [23, 10]
                            }),
                            interactive: false
                        });
                        label.addTo(groups.hoverLabels);
                    }
                }
            } catch (error) {
                console.warn('Failed to highlight feature for hover', error);
            }
        });
    });

    if (groups.hover.bringToFront) groups.hover.bringToFront();
    if (groups.hoverLabels.bringToFront) groups.hoverLabels.bringToFront();
}

// Single-meaning hover: one set of features, one style. Kept as the common case on top of the
// grouped painter.
function highlightFeaturesForHover(features, options = {}) {
    highlightFeatureGroupsForHover([{ ...options, features }]);
}

function getParcelFeaturesForHighlight(parcelId, proposalContext = null, options = {}) {
    const { skipRecovery = false } = options;
    const proposal = proposalContext && proposalContext.proposal ? proposalContext.proposal : proposalContext;
    if (!parcelId) return [];

    try {
        // Proposal highlights are projections of the committed live fabric. A durable cadastral
        // anchor may expand to several live pieces, so that expansion is explicit and set-valued.
        if (typeof window !== 'undefined' && window.ParcelPresenter && window.LiveParcelFabric) {
            let bounds = null;
            try {
                bounds = window.map?.getBounds?.() || null;
                if (bounds && typeof bounds.pad === 'function') bounds = bounds.pad(0.1);
            } catch (_) { bounds = null; }
            const layers = window.ParcelPresenter.resolveLiveLayers([String(parcelId)], {
                bounds,
                includeCorridors: options.includeCorridors === true
            }) || [];
            return layers
                .map(layer => window.LiveParcelFabric.get(window.ParcelPresenter.getIdForLayer(layer)))
                .filter(feature => feature?.geometry);
        }
        void skipRecovery;
        void proposal;
    } catch (error) {
        console.warn('getParcelFeatureForHighlight: unable to locate parcel', parcelId, error);
    }
    return [];
}

function getParcelFeatureForHighlight(parcelId, proposalContext = null, options = {}) {
    return getParcelFeaturesForHighlight(parcelId, proposalContext, options)[0] || null;
}

function collectProposalHighlightFeatures(proposal, { includeParents = false, includeChildren = true } = {}) {
    const features = [];
    const seenParcelIds = new Set();
    if (!proposal) return features;

    const appendResolved = parcelId => {
        getParcelFeaturesForHighlight(parcelId, proposal).forEach(feature => {
            if (!feature || !feature.geometry) return;
            const props = feature.properties || {};
            const featureId = (typeof getParcelIdFromFeature === 'function')
                ? getParcelIdFromFeature(feature)
                : (props.parcelId ?? props.parcel_id ?? props.id ?? null);
            const key = featureId !== undefined && featureId !== null ? String(featureId) : null;
            if (key && seenParcelIds.has(key)) return;
            if (key) seenParcelIds.add(key);
            features.push(feature);
        });
    };

    const isRoadProposal = resolveProposalGoalKey(proposal, null) === 'road-track' && proposal.roadProposal;

    if (isRoadProposal && includeChildren !== false) {
        const proposalId = proposal.proposalId ?? proposal.id;
        const childIds = (proposalId !== undefined && proposalId !== null
            && typeof ProposalManager !== 'undefined'
            && typeof ProposalManager._getProposalChildParcels === 'function')
            ? ProposalManager._getProposalChildParcels(String(proposalId))
            : [];
        const uniqueChildIds = Array.from(new Set(childIds.map(id => id && id.toString ? id.toString() : String(id)).filter(Boolean)));
        uniqueChildIds.forEach(childId => {
            appendResolved(childId);
        });
    }

    const cadastreParcelIds = Array.isArray(proposal.cadastreParcelIds)
        ? proposal.cadastreParcelIds
        : [];
    if (includeParents && proposal.roadProposal) {
        cadastreParcelIds.forEach(appendResolved);
    }

    if ((!isRoadProposal || features.length === 0) && cadastreParcelIds.length) {
        cadastreParcelIds.forEach(appendResolved);
    }

    return features;
}

function highlightParcelHover(parcelId, options = {}) {
    const proposal = options.proposal || null;
    const features = getParcelFeaturesForHighlight(parcelId, proposal, options);
    if (features.length) {
        highlightFeaturesForHover(features, {
            color: window.MapHighlight.color,
            weight: 3.5,
            dashArray: '10 8',
            // Labels are opt-in per surface: panel-driven hovers pass true (the label answers
            // "which shape lit up"); the map-surface hover deliberately does not.
            showLabels: false,
            ...options
        });
    }
}

// Status-bar line for a selected proposal, pluralised per language (hr/sr need one/few/other).
function selectedProposalStatusText(proposal) {
    const count = (proposal.cadastreParcelIds || []).length;
    const title = proposal.title || '';
    const tProposal = typeof getProposalI18nHelper === 'function' ? getProposalI18nHelper() : null;
    const fallback = `Selected design "{{title}}" (contains {{count}} ${count === 1 ? 'parcel' : 'parcels'})`;
    return tProposal
        ? tProposal('status.messages.selected_proposal_summary', fallback, { title, count })
        : fallback.replace('{{title}}', title).replace('{{count}}', String(count));
}

function highlightProposalHover(proposal, options = {}) {
    const features = collectProposalHighlightFeatures(proposal, options);
    if (features.length > 0) {
        highlightFeaturesForHover(features, options);
    }
}

function highlightProposalHoverById(proposalId, options = {}) {
    if (!proposalId || typeof proposalStorage === 'undefined') return;
    const proposal = proposalStorage.getProposal(proposalId);
    if (proposal) {
        highlightProposalHover(proposal, options);
    }
}

function applyBlinkToLayerGroup(layerGroup, className) {
    if (!layerGroup || !className) return;
    if (typeof layerGroup.eachLayer !== 'function') return;

    layerGroup.eachLayer(layer => {
        if (layer && typeof layer.getElement === 'function') {
            const el = layer.getElement();
            if (el) {
                el.classList.remove(className);
                // Force reflow to restart animation
                // eslint-disable-next-line no-unused-expressions
                el.offsetWidth;
                el.classList.add(className);
            }
        }
    });
}

function addFeatureToGroup(feature, group, styleOptions, blinkClass, { onClick = null } = {}) {
    if (!feature || !group) return null;
    try {
        const paneName = group.__paneName;
        const layer = L.geoJSON(feature, {
            pane: paneName || undefined,
            style: typeof styleOptions === 'function' ? styleOptions : () => ({ ...styleOptions }),
            interactive: !!onClick
        });
        if (onClick) layer.on('click', onClick);
        layer.addTo(group);
        if (blinkClass) {
            // Apply now (the SVG path exists synchronously after addTo) AND on the next frame so the
            // animation restarts reliably. requestAnimationFrame alone is throttled to a standstill
            // when the tab isn't actively rendering, which left the blink never applied.
            applyBlinkToLayerGroup(layer, blinkClass);
            try { requestAnimationFrame(() => applyBlinkToLayerGroup(layer, blinkClass)); } catch (_) { }
        }
        return layer;
    } catch (error) {
        console.warn('addFeatureToGroup: unable to render feature', error);
        return null;
    }
}

function highlightParcelLayerInPlace(parcelIdOrFeature, styleOptions) {
    const id = (parcelIdOrFeature && typeof parcelIdOrFeature === 'object' && parcelIdOrFeature.type === 'Feature')
        ? (typeof getParcelIdFromFeature === 'function' ? getParcelIdFromFeature(parcelIdOrFeature) : null)
        : parcelIdOrFeature;
    if (id == null) return false;
    const idStr = id && id.toString ? id.toString() : String(id);
    if (!idStr) return false;
    let layer = null;
    try {
        if (window.LiveParcelFabric?.get?.(idStr)) {
            layer = window.ParcelPresenter?.getLayer?.(idStr) || null;
        }
    } catch (_) { /* ignore */ }
    if (!layer) return false;
    return proposalHighlightStyleOverride.apply(layer, styleOptions);
}

function renderAppliedProposalHighlight(proposal, { blink = false } = {}) {
    const groups = ensureProposalOverlayGroups();
    if (!groups.border) {
        return { activeIds: new Set(), primaryFeatures: [] };
    }

    // Restore any previous in-place parcel-layer style overrides before painting new ones.
    // Without this, a repaint (pan / zoom / parcelDataLoaded) would leave the old highlighted
    // layers styled even if they are no longer part of the active proposal's viewport set.
    proposalHighlightStyleOverride.restoreAll();

    const _tClear0 = performance.now();
    groups.border.clearLayers();
    const _tClear1 = performance.now();

    if (!proposal) {
        return { activeIds: new Set(), primaryFeatures: [] };
    }

    const _tCollect0 = performance.now();
    // Building geometry is part of the selection: without it, selecting a building proposal
    // highlighted only its parcels, and on ground shared by several buildings there was no way
    // to see WHICH building was selected.
    const { primaryFeatures } = collectProposalFeatureSets(proposal, { includeBuildingGeometry: true });
    const _tCollect1 = performance.now();

    // A corridor proposal (road or track — the same object) styles its geometry differently from a
    // parcel-shaped one. There is no track branch: rails come from the rail lanes of its cross-section,
    // drawn by the corridor renderer, not from the kind of proposal this is.
    const isRoadProposal = resolveProposalGoalKey(proposal, null) === 'road-track' || !!proposal?.roadProposal;

    // Applied proposals should always be visible at all zoom levels, even when parcels are not shown
    // This allows users to see applied proposals regardless of zoom level

    // Does the proposal currently STAND on the map? Only a road used to answer this question:
    // everything else kept its solid, filled, applied-looking highlight after being unapplied, so
    // "Remove from map" appeared to do nothing — the shape came back the instant the unapply
    // re-selected the record, and only went away on reload, when nothing is selected any more.
    // Off the map now reads the same for every type: dashed and unfilled, the language a parked
    // road already spoke.
    const standsOnMap = isApplied(proposal);

    // Only geometry-less parcel operations use a live parcel as their selection shape. Proposals
    // with a body are drawn from that body below; their cadastral source parcels are provenance,
    // not part of the visual selection.
    const parcelStyle = {
        color: window.MapHighlight.color,
        fillColor: window.MapHighlight.color,
        weight: 3,
        opacity: 0.9,
        dashArray: standsOnMap ? null : '10 5',
        fillOpacity: standsOnMap ? 0.2 : 0,
        className: 'proposal-parcel-outline'
    };
    const activeParcelIds = new Set();

    if (isRoadProposal && standsOnMap) {
        // A selected applied corridor gets ONE crisp selection outline around its footprint — the
        // same visual language as a selected parcel. The cross-section strips already show the
        // corridor itself (rails included, when it has rail lanes), and shading every parent parcel
        // blue only buried the selection. A track takes this path like any other corridor.
        const roadSelectedStyle = {
            color: window.MapHighlight.color,
            weight: 3,
            opacity: 1,
            dashArray: null,
            fillOpacity: 0,
            className: 'proposal-road-selected-outline'
        };
        primaryFeatures.forEach(feature => {
            addFeatureToGroup(feature, groups.border, roadSelectedStyle, blink ? 'proposal-blink-twice' : null);
        });
    } else {
        // Anything not standing on the map — a parked road, an unapplied building/park/square/lake,
        // a parcel layout taken off — is drawn as a proposal: dashed lines and no fill. Only a
        // proposal that IS on the map gets the solid, filled primary outline.
        const primaryStyle = (isRoadProposal || !standsOnMap) ? {
            color: window.MapHighlight.color,
            weight: 3,
            opacity: 1,
            dashArray: '10 5',
            fillOpacity: 0,
            className: isRoadProposal ? 'proposal-road-outline' : 'proposal-primary-outline'
        } : {
            color: window.MapHighlight.color,
            weight: 3,
            opacity: 1,
            dashArray: null,
            fillOpacity: 0.2,
            className: 'proposal-primary-outline'
        };

        const parcelIdSet = collectProposalSelectionParcelIds(proposal, primaryFeatures);
        forEachProposalParcelInViewport(parcelIdSet, (layer, liveParcelId) => {
            proposalHighlightStyleOverride.apply(layer, parcelStyle);
            if (liveParcelId) activeParcelIds.add(String(liveParcelId));
        });

        // Always show primary features for applied proposals at all zoom levels
        primaryFeatures.forEach(feature => {
            addFeatureToGroup(feature, groups.border, primaryStyle, blink ? 'proposal-blink-twice' : null, {
                onClick: standsOnMap ? null : event => {
                    // A selected preview is an interaction surface, not a change to the fabric.
                    // Editing tools retain the click through normal Leaflet map bubbling.
                    if (window.roadDrawingMode || window.MapPick?.active() || window.measureMode || window.__mapEditLock?.isHeld()
                        || window.isParcelDrawingModeActive?.() || window.pinpointToolIsActive?.()) return;
                    L.DomEvent.stopPropagation(event);
                    const panel = document.getElementById('proposal-details-panel');
                    if (panel?.classList.contains('visible')) return;
                    focusProposalDetails(getProposalKey(proposal), { centerOnProposal: false, showDetails: true, presentation: 'compact' });
                }
            });
        });
    }

    if (groups.border.bringToFront) {
        groups.border.bringToFront();
    }

    return {
        activeIds: activeParcelIds,
        primaryFeatures
    };
}

function updateProposalLayer() { /* intentionally empty */ }

function refreshProposalsLayer() {
    // No special layer to refresh anymore, keep count and indicator in sync
    try { if (typeof updateShowProposalsButton === 'function') updateShowProposalsButton(); } catch (_) { }
}

function applyProposalHighlights() {
    if (!window.currentlyHighlightedProposal) return;

    const proposal = window.currentlyHighlightedProposal;
    const shouldBlink = !!proposalHighlightState.pendingBlink;
    const { activeIds, primaryFeatures } = renderAppliedProposalHighlight(proposal, { blink: shouldBlink });

    proposalHighlightState.pendingBlink = false;
    proposalHighlightState.activeChildFeatures = primaryFeatures;
    // Don't cache parentFeatures - fetch by ID when needed
    proposalHighlightState.activeParentFeatures = [];
    proposalHighlightState.activeProposalId = getProposalKey(proposal);

    updateParcelNumberFilterForProposal(activeIds);
}

function clearProposalHighlights() {
    window.currentlyHighlightedProposal = null;
    // The id mirror must die with the selection: proposal-manager re-selects on apply/unapply when
    // this id matches, so a stale id resurrects the blue selection mid-drawing (absorb unapplies the
    // very road the user once clicked). It was set in selectAndHighlightProposal and never cleared.
    window.currentlyHighlightedProposalId = null;
    window.selectedParcelInProposal = null;

    // Restore any parcel-layer style overrides left behind by the previous highlight.
    proposalHighlightStyleOverride.restoreAll();

    clearProposalPreviewLayers();
    clearProposalHoverLayers();
    updateParcelNumberFilterForProposal(null);
    proposalHighlightState.activeChildFeatures = [];
    proposalHighlightState.activeParentFeatures = [];
    proposalHighlightState.activeProposalId = null;
    currentProposalPreviewId = null;

}

function reapplyProposalHighlights() {
    if (window.currentlyHighlightedProposal && !window.isApplyingProposalHighlights) {
        // Apply highlights immediately - no delay needed with proper event handling
        applyProposalHighlights();
    }
}

function selectAndHighlightProposal(proposalIdOrHash, parcelId, shouldCenter = false, showDetails = true, keepHighlightsWithoutUi = false, panelOptions = { presentation: 'compact' }) {
    // While a corridor tool is drawing, NOTHING may select a proposal — the session opened with a
    // clean selection and every click belongs to the drawing. Any call here mid-drawing is a bug
    // (this is what painted the blue outline + panel over an active drawing session); refuse it
    // loudly and name the caller so the culprit path is visible in the console.
    if (window.roadDrawingMode === true) {
        console.error('[selectAndHighlightProposal] BLOCKED during active drawing session', {
            proposalIdOrHash,
            stack: new Error('selection during drawing').stack
        });
        return;
    }
    // A surface picks designs on the map (js/map-pick.js): nothing may select a proposal or open its
    // details — the picking surface's own rows and the map pick are the only design interactions.
    if (window.MapPick?.active()) return;

    const resolvedId = resolveProposalIdKey(proposalIdOrHash);
    // 3D is a viewing mode: the 2D card cannot open there, and the scene is the visible UI of the
    // selection, so the card is not asked for and the no-visible-UI safety net below stands down.
    const in3D = typeof window.isThreeModeActive === 'function' && window.isThreeModeActive();
    const detailsWanted = showDetails && !in3D;
    // Selection in the model view never changes its camera; links navigate explicitly.
    if (in3D) shouldCenter = false;

    const proposal = getProposalByIdOrHash(resolvedId);
    if (!proposal) {
        console.error('[selectAndHighlightProposal] Proposal not found:', proposalIdOrHash);
        const t = typeof getProposalI18nHelper === 'function' ? getProposalI18nHelper() : null;
        updateStatus(t
            ? t('status.messages.error_proposal_not_found', 'Error: Design not found')
            : 'Error: Design not found');
        return;
    }

    const proposalKey = getProposalKey(proposal) || resolvedId;
    proposalListState.selectedId = proposalKey;

    // Skip heavy restyle work if the same proposal is already active and we are not recentering
    const alreadySelected = window.currentlyHighlightedProposalId === proposalKey;
    if (alreadySelected && !shouldCenter) {
        window.currentlyHighlightedProposal = proposal;
        window.selectedParcelInProposal = parcelId;
        if (detailsWanted) {
            showProposalInfo(proposal, parcelId, null, panelOptions);
        } else {
            hideProposalDetailsPanel();
        }
        if (in3D && showDetails) window.showThreeModeDesign(proposalKey, parcelId);
        updateStatus(selectedProposalStatusText(proposal));
        // If the same proposal remains selected (common when clicking Apply/Remove inside the panel),
        // we still need to (re)apply overlays when its applied/unapplied state changes.
        // In particular, after "Remove from map" the proposal becomes unapplied and should show blue fill + dashed road geometry.
        try {
            const appliedState = (typeof isProposalApplied === 'function') ? isProposalApplied(proposal) : false;
            if (!appliedState) {
                if (typeof applyProposalHighlights === 'function') {
                    applyProposalHighlights();
                }
            } else {
                // For applied proposals, ensure preview overlays are not shown.
                if (typeof clearProposalPreviewLayers === 'function') {
                    clearProposalPreviewLayers();
                }
            }
        } catch (_) { }
        return;
    }

    // Clear any existing proposal highlights
    clearProposalHighlights();

    // Set the new state for the proposal and the selected parcel
    window.currentlyHighlightedProposal = proposal;
    window.currentlyHighlightedProposalId = proposalKey;
    window.selectedParcelInProposal = parcelId;

    // Show proposal info immediately (no visual changes yet)
    if (detailsWanted) {
        showProposalInfo(proposal, parcelId, null, panelOptions);
    } else {
        hideProposalDetailsPanel();
    }
    if (in3D && showDetails) window.showThreeModeDesign(proposalKey, parcelId);

    // Update status
    updateStatus(selectedProposalStatusText(proposal));

    // If we will center the map, suppress overlay reapplication during movement
    if (shouldCenter && !isCameraMovementSuppressed()) {
        window.isApplyingProposalHighlights = true;
    }

    // Refresh base proposal styling across all parcels to reflect the newly selected proposal
    // This ensures the previous proposal regains hatched styling and the new one uses transparent stroke
    if (typeof updateProposalLayer === 'function') {
        updateProposalLayer();
    }

    if (shouldCenter) {
        // Center map first, then apply overlays when movement is complete
        const parcelIdsForCentering = (() => {
            // Use only this formation's current derived parcels; records have no proposal family.
            if (typeof ProposalManager !== 'undefined' && typeof ProposalManager._getProposalChildParcels === 'function') {
                const children = ProposalManager._getProposalChildParcels(proposalKey);
                if (Array.isArray(children) && children.length > 0) return children;
            }
            return Array.isArray(proposal.cadastreParcelIds) ? proposal.cadastreParcelIds : [];
        })();

        let bounds = resolveStandaloneProposalFocusBounds(proposal);
        if (!bounds) {
            const parcels = (window.ParcelPresenter?.resolveLiveLayers?.(parcelIdsForCentering, {
                includeCorridors: true
            }) || [])
                .filter(p => {
                    if (!p) return false;
                    if (typeof p.getBounds !== 'function') return false;
                    try {
                        const center = p.getBounds().getCenter();
                        if (!center || isNaN(center.lat) || isNaN(center.lng)) return false;
                        if (Math.abs(center.lat) > 90 || Math.abs(center.lng) > 180) return false;
                        return true;
                    } catch (e) {
                        return false;
                    }
                });
            if (parcels.length > 0) {
                const pb = L.latLngBounds();
                parcels.forEach(parcel => {
                    pb.extend(parcel.getBounds());
                });
                bounds = pb;
            }
        }

        if (bounds && bounds.isValid()) {
            // Frame the proposal in the VISIBLE map, clear of whichever proposal panel is covering it
            // (the details panel that opens on select, or the list panel when browsing). Asymmetric
            // padding shifts the fit into the visible area, instead of the old symmetric bounds.pad()
            // which centered on the FULL map and left the proposal partly behind the right panel.
            const { paddingTopLeft, paddingBottomRight } = (typeof getProposalPanelFitPadding === 'function')
                ? getProposalPanelFitPadding(50)
                : { paddingTopLeft: [50, 50], paddingBottomRight: [50, 50] };
            // animate:false — instant framing, and it avoids requestAnimationFrame (throttled to a
            // standstill when the tab isn't actively rendering, which silently no-ops an animated fit).
            try {
                window.suppressCameraMoves = true;
                map.fitBounds(bounds, { paddingTopLeft, paddingBottomRight, maxZoom: 19, animate: false });
            } finally {
                window.suppressCameraMoves = false;
                window.isApplyingProposalHighlights = false;
            }
            applyProposalHighlights();
        } else {
            // No bounds from road definition or parcel layers
            window.isApplyingProposalHighlights = false;
            // Fallback: share/import path uses focusMapOnSharedProposal for bbox / geo / stored geometry;
            // list open previously skipped that, so large server-only downloads often never moved the camera.
            try {
                if (typeof focusMapOnSharedProposal === 'function') {
                    focusMapOnSharedProposal(proposal, null);
                }
            } catch (e) {
                console.warn('selectAndHighlightProposal: focusMapOnSharedProposal fallback failed', e);
            }
            applyProposalHighlights();
        }
    } else {
        // Not centering; apply overlays immediately
        applyProposalHighlights();
    }

    // Safety: if proposal UI isn't actually visible, clear any proposal-specific visuals
    try {
        if (!keepHighlightsWithoutUi && !in3D && typeof isProposalUIActive === 'function' && !isProposalUIActive()) {
            clearProposalHighlights();
            clearProposalInfoHoverOverlay();
        }
    } catch (_) { }

    // Proposal browse mode: picking a proposal from any of the clickable map surfaces (a parcel that
    // carries one, a corridor hit target, a building, a station) ends the browse — its details are
    // now open, so the list has done its browsing job and closes. Highlights are kept so the
    // just-selected proposal stays visible on the map.
    //
    // Closing the list clears its temporary preview; it does not select that row, so this map
    // selection remains the active one.
    try {
        if (window.proposalListBrowseMode && showDetails && typeof closeProposalList === 'function') {
            closeProposalList({ clearHighlights: false });
        }
    } catch (_) { }
}

function reconcileProposalMapActionButton(proposalId, fallbackHtml = '') {
    const buttonId = `proposal-action-btn-${proposalId}`;
    const button = document.getElementById(buttonId);
    if (!button) return null;

    const proposal = (typeof getProposalByIdOrHash === 'function')
        ? getProposalByIdOrHash(proposalId)
        : ((typeof proposalStorage !== 'undefined' && typeof proposalStorage.getProposal === 'function')
            ? proposalStorage.getProposal(proposalId)
            : null);
    if (!proposal) {
        if (fallbackHtml) button.innerHTML = fallbackHtml;
        button.disabled = false;
        button.style.opacity = '';
        button.style.cursor = '';
        return button;
    }

    const t = typeof getProposalI18nHelper === 'function' ? getProposalI18nHelper() : null;
    const applied = (typeof isProposalApplied === 'function')
        ? isProposalApplied(proposal)
        : (typeof isApplied === 'function' ? isApplied(proposal) : proposal.applied === true);
    return ProposalMapAction.renderButton(button, proposalId, applied, t);
}

function proposalUnapplyPhaseLabel(event, t) {
    const phase = String(event?.phase || '');
    if (phase === 'unapply-start') {
        return t ? t('panel.proposal.actions.unapplying', 'Unapplying…') : 'Unapplying…';
    }
    if (phase.startsWith('ground-')) {
        return t
            ? t('panel.proposal.actions.restoringGround', 'Restoring parcels…')
            : 'Restoring parcels…';
    }
    if (phase === 'unapply-remove-output') {
        return t ? t('panel.proposal.actions.unapplying', 'Unapplying…') : 'Unapplying…';
    }
    if (phase === 'unapply-restore-ground' || phase.startsWith('fabric-')) {
        return t
            ? t('panel.proposal.actions.restoringGround', 'Restoring parcels…')
            : 'Restoring parcels…';
    }
    if (phase === 'save') {
        return t ? t('panel.proposal.actions.saving', 'Saving…') : 'Saving…';
    }
    return null;
}

// Designs standing on the one being unapplied (ProposalManager.findUnapplyDependents) are named, and
// the user chooses: unapply them too, or leave them, each then cutting its ground again on its own.
// `proposalId` may be a list (a plan's members): the question is then about whoever stands on any
// of them. Resolves to the ids to unapply alongside ([] to leave them), or null when the user cancels.
async function chooseUnapplyDependents(proposalId, proposalLabel, t) {
    const several = Array.isArray(proposalId) && proposalId.length > 1;
    const dependents = ProposalManager.findUnapplyDependents?.(Array.isArray(proposalId) && !several ? proposalId[0] : proposalId) || [];
    if (!dependents.length || !window.CbDialog?.choice) return [];
    const say = (key, fallback, params) => (t ? t(key, fallback, params) : fallback);
    const names = dependents.map(record => `“${record.title || record.name || record.proposalId}”`).join(', ');
    const answer = await window.CbDialog.choice(
        several
            ? say('panel.proposal.actions.dependents.messageMany',
                'These designs stand on the ones being unapplied: {{names}}. Unapply them too, or leave them on the map? Left in place, each takes its ground again on its own.',
                { names })
            : say('panel.proposal.actions.dependents.message',
                'These designs stand on “{{name}}”: {{names}}. Unapply them too, or leave them on the map? Left in place, each takes its ground again on its own.',
                { name: proposalLabel, names }),
        [
            { value: 'all', label: say('panel.proposal.actions.dependents.all', 'Unapply all'), role: 'danger' },
            { value: 'leave', label: say('panel.proposal.actions.dependents.leave', 'Leave them on the map'), primary: true },
            { value: 'cancel', label: say('common.cancel', 'Cancel') }
        ],
        { title: several
            ? say('panel.proposal.actions.dependents.titleMany', 'Designs built on these')
            : say('panel.proposal.actions.dependents.title', 'Designs built on this one') });
    if (answer === 'all') return dependents.map(record => String(record.proposalId));
    return answer === 'leave' ? [] : null;
}

// A string of the unapply flow: the page's i18n helper when there is one, else the fallback filled in.
function unapplyFlowText(t, key, fallback, params = {}) {
    if (t) return t(key, fallback, params);
    return fallback.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name) => (name in params ? String(params[name]) : match));
}

// Says what a change took off the map and offers the way back. `cameOff` is the change's own
// outcome ([{ proposalId, title }], ProposalManager onMutationEffects); `requestedIds` are the
// designs the person asked to unapply, the dependents they chose included. A design that came off
// beside those is named, so nothing leaves the map unannounced. Undo applies them all again.
function announceUnappliedDesigns(cameOff, requestedIds, t) {
    const rows = (Array.isArray(cameOff) ? cameOff : []).filter(row => row && row.proposalId);
    if (!rows.length) return;
    const say = (key, fallback, params) => unapplyFlowText(t, key, fallback, params);
    const asked = new Set((requestedIds || []).map(String));
    const requested = rows.filter(row => asked.has(String(row.proposalId)));
    const others = rows.filter(row => !asked.has(String(row.proposalId)));
    const parts = [];
    if (requested.length === 1) {
        parts.push(say('panel.proposal.actions.unappliedStatus', 'The design “{{name}}” was unapplied and remains in Lists.', { name: requested[0].title }));
    } else if (requested.length > 1) {
        parts.push(say('panel.proposal.actions.unappliedManyStatus', '{{count}} designs were unapplied and remain in Lists.', { count: requested.length }));
    }
    if (others.length) {
        parts.push(say('panel.proposal.actions.alsoUnapplied', 'Also taken off the map: {{names}}.',
            { names: others.map(row => `“${row.title}”`).join(', ') }));
    }
    const ids = rows.map(row => String(row.proposalId));
    const undo = { label: say('proposalDrafts.actions.undo', 'Undo'), run: () => reapplyDesignsToMap(rows, t) };
    try {
        if (typeof showEphemeralMessage === 'function') showEphemeralMessage(parts.join(' '), 10000, others.length ? 'warning' : 'info', undo);
        else if (typeof updateStatus === 'function') updateStatus(parts.join(' '), ids.length === 1 ? { proposalId: ids[0] } : {});
    } catch (error) {
        // The designs are off the map either way; only the notice is missing.
        console.error(`[${new Date().toISOString()}] [unapply] the notice could not be shown`, error);
    }
}

// The way back from an unapply (the notice's Undo): the designs that came off stand again, in one change.
async function reapplyDesignsToMap(rows, t) {
    const say = (key, fallback, params) => unapplyFlowText(t, key, fallback, params);
    const ids = (Array.isArray(rows) ? rows : []).map(row => String(row.proposalId));
    if (!ids.length) return false;
    let reason = '';
    try {
        const result = await ProposalManager.applyProposalPlan(ids);
        if (result && result.ok === true) {
            // The designs stand again either way; a panel that failed to redraw is reported, not hidden.
            const report = error => console.error(`[${new Date().toISOString()}] [reapply] a panel did not refresh`, error);
            try { ProposalManager._refreshUIAfterProposalChange?.(null); } catch (error) { report(error); }
            ids.forEach(id => { try { reconcileProposalMapActionButton(id); } catch (error) { report(error); } });
            const message = ids.length === 1
                ? say('panel.proposal.actions.reappliedStatus', 'The design “{{name}}” is applied again.', { name: rows[0].title })
                : say('panel.proposal.actions.reappliedManyStatus', '{{count}} designs are applied again.', { count: ids.length });
            if (typeof showEphemeralMessage === 'function') showEphemeralMessage(message, 5000, 'success');
            return true;
        }
        reason = (ProposalManager._lastFailedPlanApplySummary?.failed || [])
            .map(failure => failure.reason || failure.message).filter(Boolean).join('; ');
    } catch (error) {
        reason = String(error?.message || error || '');
    }
    const failed = say('panel.proposal.actions.reapplyFailed', 'The designs could not be applied again: {{reason}}', { reason: reason || '?' });
    if (typeof showEphemeralMessage === 'function') showEphemeralMessage(failed, 8000, 'error');
    return false;
}

// Several designs off the map in one change (a plan's members, everything applied): asks about
// the designs standing on them, shows progress on the status line, then says what came off and
// offers Undo. `label` names the set in progress lines. Resolves to the designs that came off,
// or null when the person cancelled or the change was refused (which is reported here).
async function unapplyDesignsFromMap(proposalIds, options = {}) {
    const t = typeof getProposalI18nHelper === 'function' ? getProposalI18nHelper() : null;
    const say = (key, fallback, params) => unapplyFlowText(t, key, fallback, params);
    const ids = Array.from(new Set((Array.isArray(proposalIds) ? proposalIds : []).map(String).filter(Boolean)))
        .filter(id => { const record = proposalStorage.getProposal(id); return !!record && isProposalApplied(record); });
    if (!ids.length) return [];
    const label = options.label || say('panel.proposal.actions.unapplyingMany', 'Unapplying designs ({{count}})', { count: ids.length });
    const alsoUnapplyIds = await chooseUnapplyDependents(ids, label, t);
    if (alsoUnapplyIds === null) return null;
    let appliedSetChange = null;
    let reason = '';
    try {
        const unapplied = await ProposalManager.unapplyProposals(ids, {
            alsoUnapplyIds,
            onMutationEffects: change => { appliedSetChange = change; },
            onProgress: event => {
                const phaseLabel = proposalUnapplyPhaseLabel(event, t);
                if (!phaseLabel) return;
                if (typeof updateStatus === 'function') updateStatus(`${label} — ${phaseLabel}`, { transient: true });
            }
        });
        if (unapplied !== false) {
            const cameOff = appliedSetChange ? appliedSetChange.unapplied
                : ids.map(id => ({ proposalId: id, title: proposalStorage.getProposal(id)?.title || id }));
            announceUnappliedDesigns(cameOff, [...ids, ...alsoUnapplyIds], t);
            return cameOff;
        }
    } catch (error) {
        reason = String(error?.message || error || '');
    }
    const failed = say('panel.proposal.actions.unapplyManyFailed', 'The designs could not be unapplied. {{reason}}', { reason }).trim();
    if (typeof showEphemeralMessage === 'function') showEphemeralMessage(failed, 8000, 'error');
    return null;
}

async function removeProposalFromMap(proposalId, options = {}) {
    if (!proposalId || typeof ProposalManager === 'undefined' || typeof ProposalManager.unapplyProposal !== 'function') {
        if (typeof reportProposalMapActionFailure === 'function') {
            reportProposalMapActionFailure(proposalId, '', 'unapplyUnavailable', 'unapply');
        }
        return false;
    }

    console.log(`[removeProposalFromMap] Attempting to unapply proposal ${proposalId}...`);
    const proposalSnapshot = (typeof proposalStorage !== 'undefined' && typeof proposalStorage.getProposal === 'function')
        ? proposalStorage.getProposal(proposalId)
        : null;
    if (proposalSnapshot) {
        console.log('[removeProposalFromMap] Current proposal status', {
            lifecycleStatus: getLifecycleStatus(proposalSnapshot),
            applied: isApplied(proposalSnapshot),
            materializedParcelIds: (typeof ProposalManager._getProposalChildParcels === 'function')
                ? ProposalManager._getProposalChildParcels(proposalId)
                : [],
            cadastreParcelIds: Array.isArray(proposalSnapshot.cadastreParcelIds)
                ? proposalSnapshot.cadastreParcelIds.slice()
                : []
        });
    }

    const buttonId = `proposal-action-btn-${proposalId}`;
    const button = document.getElementById(buttonId);
    const original = button ? button.innerHTML : null;
    const t = typeof getProposalI18nHelper === 'function' ? getProposalI18nHelper() : null;
    const proposalLabel = proposalSnapshot?.title || proposalSnapshot?.name || String(proposalId);
    let succeeded = false;
    // What the change itself took off the map (the manager's own account of it).
    let appliedSetChange = null;
    const alsoUnapplyIds = await chooseUnapplyDependents(proposalId, proposalLabel, t);
    if (alsoUnapplyIds === null) return false;

    if (button) {
        button.disabled = true;
        button.style.opacity = '0.6';
        button.style.cursor = 'wait';
        const initialLabel = options.removingLabel
            || (t ? t('panel.proposal.actions.unapplying', 'Unapplying…') : 'Unapplying…');
        button.innerHTML = `<i class="fas fa-spinner fa-spin"></i> ${initialLabel}`;
        // …and let the browser DRAW it. The spinner has been set here all along and was never seen:
        // unapply awaits a chain whose promises are usually already settled, so everything below runs
        // in microtasks, which complete before any frame is painted. Without a macrotask boundary the
        // button goes from "Stash" to "Stash" with a frozen second in between.
        if (typeof window !== 'undefined' && typeof window.yieldToBrowser === 'function') {
            await window.yieldToBrowser();
        }
    }

    try {
        // Unapply commits authored state first; the local fabric system then restores this record's
        // flat cadastral scope without making map geometry a precondition for the state change.
        const unapplied = await ProposalManager.unapplyProposal(proposalId, {
            alsoUnapplyIds,
            onMutationEffects: change => { appliedSetChange = change; },
            onProgress: event => {
                const phaseLabel = proposalUnapplyPhaseLabel(event, t);
                if (!phaseLabel) return;
                const liveButton = document.getElementById(buttonId);
                if (liveButton) {
                    liveButton.disabled = true;
                    liveButton.style.opacity = '0.6';
                    liveButton.style.cursor = 'wait';
                    liveButton.innerHTML = `<i class="fas fa-spinner fa-spin"></i> ${phaseLabel}`;
                }
                try { if (typeof updateStatus === 'function') updateStatus(`${proposalLabel} — ${phaseLabel}`); } catch (_) { }
            }
        });
        if (unapplied === false) {
            if (typeof reportProposalMapActionFailure === 'function') {
                reportProposalMapActionFailure(proposalId, '', 'unapplyFailedUnknown', 'unapply');
            }
            return false;
        }
        succeeded = true;
        try { if (typeof clearProposalMapActionFailure === 'function') clearProposalMapActionFailure(proposalId); } catch (_) { }
        return true;
    } catch (error) {
        if (typeof reportProposalMapActionFailure === 'function') {
            reportProposalMapActionFailure(proposalId, String(error?.message || error || ''), 'unapplyFailedUnknown', 'unapply');
        } else if (typeof showEphemeralMessage === 'function') {
            showEphemeralMessage(String(error?.message || error || 'Could not remove this design from the map.'), 8000, 'error');
        }
        return false;
    } finally {
        // The manager may have re-rendered the details panel while the await was in flight, so the
        // `button` captured above may now be detached. Resolve it again and render from the record's
        // authoritative applied state. Restoring the old "Unapply" HTML after success made the next
        // action look like a second unapply even though the proposal was already parked.
        reconcileProposalMapActionButton(proposalId, original || '');
        if (succeeded) {
            const cameOff = appliedSetChange ? appliedSetChange.unapplied : [{ proposalId: String(proposalId), title: proposalLabel }];
            announceUnappliedDesigns(cameOff, [String(proposalId), ...alsoUnapplyIds], t);
        }
    }
}

// The outline a parcel had before a formation replaced it in the map model: the row's own copy, or
// the immutable cadastral repository. Null when neither has it, so there is nothing to show.
function removedParcelSourceFeature(parcelId, parcelItem) {
    if (!parcelId) return null;
    try {
        const geometry = JSON.parse(parcelItem?.getAttribute?.('data-parcel-geometry') || 'null');
        if (geometry?.type && Array.isArray(geometry.coordinates)) {
            return { type: 'Feature', properties: { parcelId: String(parcelId) }, geometry };
        }
    } catch (_) { }
    // Generated identities have no durable geometry and must carry it in the row if they need it.
    const stored = window.CadastralParcelRepository?.get?.(parcelId) || null;
    return stored?.geometry ? stored : null;
}

function focusOnRemovedParcelLocation(parcelId, parcelItem) {
    if (!parcelId || typeof map === 'undefined' || !map) return;

    const feature = removedParcelSourceFeature(parcelId, parcelItem);

    // Create bounds from geometry and focus map
    if (feature && feature.geometry && typeof L !== 'undefined') {
        try {
            const layer = L.geoJSON(feature);
            if (layer && typeof layer.getBounds === 'function') {
                const bounds = layer.getBounds();
                if (bounds && bounds.isValid()) {
                    map.fitBounds(bounds, { padding: [50, 50] });
                    return;
                }
            }
        } catch (error) {
            console.warn('focusOnRemovedParcelLocation: failed to focus on removed parcel', parcelId, error);
        }
    }
}

function centerOnProposal(proposalIdOrHash) {
    const proposal = getProposalByIdOrHash(proposalIdOrHash);
    if (!proposal) return;

    // Use the first parcel as the selected parcel for highlighting
    const firstParcelId = Array.isArray(proposal.cadastreParcelIds) ? proposal.cadastreParcelIds[0] : null;
    if (!firstParcelId) return;

    selectAndHighlightProposal(getProposalKey(proposal) || proposalIdOrHash, firstParcelId, true);
}

function rerenderProposalListIfOpen() {
    try {
        const modal = document.querySelector('.proposal-list-modal');
        if (modal && modal.style.display === 'block' && typeof renderProposalListModal === 'function') {
            renderProposalListModal();
        }
    } catch (_) { }
}

function findParcelLayerById(parcelId) {
    const normalized = parcelId && parcelId.toString ? parcelId.toString() : parcelId;
    if (!normalized) return null;
    if (!window.LiveParcelFabric?.get?.(normalized)) return null;
    return window.ParcelPresenter?.getLayer?.(normalized) || null;
}

async function waitForParcelLayersReady(parcelIds, options = {}) {
    const ids = ensureArrayOfStrings(parcelIds);
    if (!ids.length) return;
    const cityId = options.cityId
        || (typeof CityConfigManager !== 'undefined' && CityConfigManager.getCurrentCityId ? CityConfigManager.getCurrentCityId() : null);
    const scopedIds = ids.filter(id => isInCity(id, cityId));
    if (!scopedIds.length) {
        console.debug('[waitForParcelLayersReady] All parcel IDs filtered out for city', cityId);
        return;
    }
    if (scopedIds.length !== ids.length) {
        console.debug('[waitForParcelLayersReady] Filtering parcels to current city', {
            cityId,
            total: ids.length,
            filtered: scopedIds.length
        });
    }
    const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 8000;
    const pollIntervalMs = Number.isFinite(options.pollIntervalMs) ? options.pollIntervalMs : 120;

    // Ensure parcelLayer exists and is attached before we start polling; shared route loads can run
    // before map-core wires the layer to the map.
    if (typeof ensureParcelLayerInitialized === 'function') {
        ensureParcelLayerInitialized();
    }
    if (typeof addParcelLayerToMapIfAppropriate === 'function') {
        addParcelLayerToMapIfAppropriate();
    }

    const pending = new Set(scopedIds);
    const start = Date.now();
    while (pending.size && (Date.now() - start) < timeoutMs) {
        for (const id of Array.from(pending)) {
            if (isParcelLayerReady(id)) {
                pending.delete(id);
                continue;
            }
        }
        if (!pending.size) {
            break;
        }
        await new Promise(resolve => setTimeout(resolve, pollIntervalMs));
    }
    if (pending.size) {
        console.warn('waitForParcelLayersReady timed out for parcels', Array.from(pending));
    }
}

function isParcelLayerReady(parcelId) {
    const normalized = parcelId && parcelId.toString ? parcelId.toString() : '';
    if (!normalized) {
        return false;
    }
    return !!window.ParcelPresenter?.getLayer?.(normalized);
}

async function focusMapForSharedPayload(_payload) { return; }

function waitForMapIdle() {
    return new Promise(resolve => {
        if (typeof map === 'undefined' || !map || typeof map.once !== 'function') {
            resolve();
            return;
        }
        let settled = false;
        const timeout = setTimeout(() => {
            if (!settled) {
                settled = true;
                resolve();
            }
        }, 800);
        map.once('moveend', () => {
            if (!settled) {
                settled = true;
                clearTimeout(timeout);
                resolve();
            }
        });
    });
}

function renderProposalLoadProgress() {
    if (!proposalLoadProgressBarEl || !proposalLoadProgressFillEl) return;
    const total = Number(proposalLoadProgressTotal) || 0;
    const done = Number(proposalLoadProgressDone) || 0;
    if (total <= 0) {
        proposalLoadProgressBarEl.style.visibility = 'hidden';
        proposalLoadProgressFillEl.style.width = '0%';
        if (proposalLoadProgressTextEl) proposalLoadProgressTextEl.textContent = '';
        return;
    }
    const ratio = Math.max(0, Math.min(1, done / total));
    proposalLoadProgressBarEl.style.visibility = 'visible';
    proposalLoadProgressFillEl.style.width = `${(ratio * 100).toFixed(1)}%`;
    if (proposalLoadProgressTextEl) {
        proposalLoadProgressTextEl.textContent = `${done} / ${total}`;
    }
}

function scheduleHighlightRefresh(reason) {
    if (typeof window === 'undefined' || !window.currentlyHighlightedProposal) return;
    if (_proposalHighlightRefreshHandle != null) return;
    _proposalHighlightRefreshHandle = setTimeout(() => {
        _proposalHighlightRefreshHandle = null;
        try {
            if (!window.currentlyHighlightedProposal) return;
            if (window.isApplyingProposalHighlights) return;
            if (typeof reapplyProposalHighlights === 'function') {
                reapplyProposalHighlights();
            }
        } catch (e) {
            console.warn('[scheduleHighlightRefresh] repaint failed', { reason, error: e });
        }
    }, PROPOSAL_HIGHLIGHT_REFRESH_DEBOUNCE_MS);
}

function setupMultiParcelHighlightListeners() {
    if (typeof map !== 'undefined' && map && typeof map.on === 'function') {
        map.on('moveend zoomend', function () {
            scheduleHighlightRefresh('map-move');
        });
        return true;
    }
    return false;
}
