/**
 * Building blocks (blocks of buildings) functionality.
 * 
 * This file contains the functionality for building blocks (blocks of buildings).
 * NOTE: this is not the same things as parcel blocks (blocks of parcels).
 * 
 * It includes the logic for creating blocks of buildings on top of parcels,
 * updating the blockify button, and showing the blockify modal.
 * 
 */

// Building blocks functionality
window.selectedBlockName = null;
let selectedBlockName = window.selectedBlockName;

function blockifyParcelId(parcel) {
    if (parcel === undefined || parcel === null) return null;
    if (typeof parcel === 'string' || typeof parcel === 'number') return String(parcel);
    if (parcel.type === 'Feature') {
        const id = typeof ensureParcelId === 'function'
            ? ensureParcelId(parcel)
            : (parcel.properties?.parcelId ?? parcel.properties?.parcel_id ?? parcel.properties?.id);
        return id === undefined || id === null ? null : String(id);
    }
    const id = parcel.id ?? parcel.parcelId;
    return id === undefined || id === null ? null : String(id);
}

function blockifyFeatureForParcel(parcel) {
    if (parcel?.feature?.type === 'Feature' && parcel.feature.geometry) return parcel.feature;
    if (parcel?.type === 'Feature' && parcel.geometry) return parcel;
    const id = blockifyParcelId(parcel);
    if (!id) return null;
    // A site on bare ground designs on synthetic parcels (js/site-drawing.js).
    if (typeof window.resolveDesignParcelFeature === 'function') return window.resolveDesignParcelFeature(id) || null;
    return window.LiveParcelFabric?.get?.(id) || null;
}

function blockifyFeaturesForBlock(block) {
    const inputs = Array.isArray(block?.parcelIds) && block.parcelIds.length
        ? block.parcelIds
        : (Array.isArray(block?.parcels) ? block.parcels : []);
    const features = inputs.map(blockifyFeatureForParcel).filter(Boolean);
    return features.length === inputs.length ? features : [];
}
// Add blockify modal variables
let blockifyMap = null;
let blockifyModal = null;
let blockifyParcelLayer = null;
let blockifyBoundaryLayer = null;
let blockifyAuthoredSite = null;
let blockifyGenerationSite = null; // The generator frame: the authored site, else the parcels' union.
let blockifyBuildingLayer = null;
let blockifyPieceLayers = [];      // one per constituent parcel
let blockifyExcludedLayers = [];   // parcels the rule leaves out, drawn hatched
let generatedBuildingFeature = null;
let blockifyBlockNameOverride = null;
// Default parameter values
const DEFAULT_SETBACK = 2; // meters
const DEFAULT_BUILDING_WIDTH = 15; // meters
const DEFAULT_BUILDING_HEIGHT = 17.5; // meters (5 floors x 3.5 m)
const DEFAULT_CHAMFER_M = 0; // meters (corner cut distance along each adjacent edge)
const DEFAULT_SIMPLIFY_M = 0; // meters (0 = follow parcels exactly; higher smooths jagged outlines)
// Chamfer every convex corner up to this internal angle. High enough to catch obtuse corners on
// irregular blocks, low enough to skip near-straight arc segments (~174° from the negative buffer).
const CHAMFER_MAX_INTERNAL_ANGLE_DEG = 165;
// A block's massing is one ring, but the buildings under it belong to individual owners. The ring
// is cut into one building per constituent parcel, in distinct shades, so a block reads as a street
// — and so the gain lands on the parcel that earned it. See urban-rule-massing.md.
//
// The default is "exactly this height": the block editor has always drawn one specific form that
// everyone builds, and that is a real kind of rule (C). Choosing "at most" or "between" turns the
// same envelope into a ceiling and lets the buildings under it vary.
const DEFAULT_BLOCK_RULE_KIND = 'exact';
const DEFAULT_BLOCK_MIN_PLOT_AREA_M2 = 50;
let blockRuleKind = DEFAULT_BLOCK_RULE_KIND;
let blockMinHeightM = 0;
let blockMinDepthM = 0;          // obvezni građevni pravac: compelled depth from the street
let blockMinPlotAreaM2 = DEFAULT_BLOCK_MIN_PLOT_AREA_M2;
let blockRuleExtras = {};         // balconies and slanted roof (UrbanRuleVariation.normalizeRuleExtras)
let blockVariationSeed = (Math.floor(Math.random() * 0xffffffff) >>> 0);
let blockMassingPieces = [];      // per-parcel economic pieces; the proposal also saves the full authored massing
let blockBuildOut = [];           // one example built under it — presentation only
let blockExcludedParcels = [];

let currentSetback = DEFAULT_SETBACK;
let currentBuildingWidth = DEFAULT_BUILDING_WIDTH;
let currentBuildingHeight = DEFAULT_BUILDING_HEIGHT;
let currentChamferM = DEFAULT_CHAMFER_M;
let currentSimplifyM = DEFAULT_SIMPLIFY_M;
// Gap/wing placement: each is a fraction (0..1) along the outer ring. The count sliders manage how
// many there are (adding new ones in the largest free span, removing the last); dragging a handle on
// the modal map fine-tunes an individual position. This keeps the block fully parametric/shareable.
let gapPositions = [];
let wingPositions = [];
let currentGapWidth = 5;
let currentWingLength = 10;
let lastOuterRing = null;        // last generated outer ring ([lng,lat], closed) for handle projection
let lastSuperparcel = null;      // the exact parcel outline, to clip the building so nothing pokes out
let blockifyHandleLayer = null;  // Leaflet layer group holding the draggable gap/wing handles
let blockifyPolygonEditor = null; // shared manual-outline editor (also used by freeform buildings)
let blockifyPendingVertexActionIndex = null; // survives the synchronous rebuild after drag release
let blockifyHistory = null;
let blockifyUndoButton = null;
let blockifyHistoryKeydown = null;
let blockifyDragState = null;
let blockifyShapeHistoryRecorded = false;
// Manual (freeform) footprint mode: a one-way branch from the parametric sliders. In manual mode the
// outer ring's vertices are draggable, the shape-producing sliders are inert, and the courtyard is
// re-inset by no footprint controls in manual mode; only height stays live. "Back to sliders" regenerates
// parametrically and discards manual edits. See docs/urban-rule-massing.md, block-form flexibility.
let blockifyMode = 'parametric';  // 'parametric' | 'manual' | 'existing'
let manualOuterRing = [];         // editable outer-ring vertices ([lng,lat], open — no closing dup)
let manualBuildSucceeded = false; // has any manual build produced a shape? gates the trapped-state recovery
// Design to restore when the modal next opens, instead of starting from the defaults. Set by
// openUrbanRuleForParcels({ initialState }) — used by "Copy into new proposal" so a fork reopens
// the editor showing the original design, with every control live. Consumed once, then cleared.
let blockifySeedState = null;
let blockifySurroundings = null;
let blockifyInitialGroundTreatment = null;
let blockifyInitialDecorationDesign = null;
// "Based on existing buildings" mode, which authors a Growth rule (raised-existing-buildings.js): the
// design is the existing buildings on its site, each allowed to grow up to a limit, instead of a
// freeform slider shape. Two limits, picked by radio (moving a control also activates its limit):
// a total height, in storeys or metres, for every building below it; or storeys added on top of
// each building's current height (so it needs known heights). Footprints (+ per-building heights
// where the city's data knows them) come from the city's building sources; a city without one
// reports unsupported and the toggle reverts.
const DEFAULT_FLOOR_HEIGHT_M = 3.5;     // one storey, matches DEFAULT_BUILDING_HEIGHT (5 floors x 3.5 m)
const BLOCK_MAX_FLOORS = 22;            // the height control's ceiling, about 77 m
const DEFAULT_PROPOSED_HEIGHT_FLOORS = 6;
const DEFAULT_ADDITIONAL_FLOORS = 1;
const DEFAULT_TOTAL_HEIGHT_M = 21;      // the total height in metres a fresh design states (6 storeys)
let existingRule = 'total';             // the Growth limit: 'total' (one total height) | 'added' (added storeys)
let existingTotalUnit = 'storeys';      // what a total height is stated in: 'storeys' | 'metres'
let currentProposedHeightFloors = DEFAULT_PROPOSED_HEIGHT_FLOORS;   // total storeys
let currentTotalM = DEFAULT_TOTAL_HEIGHT_M;                         // total metres
let currentAdditionalFloors = DEFAULT_ADDITIONAL_FLOORS;            // added storeys
// Opened as a Growth design (its buttons, or a saved Growth design): the Block controls and the
// switch back to them stay hidden, since the site is the chosen buildings' own footprints.
let blockifyGrowthLed = false;
let currentFloorHeightM = DEFAULT_FLOOR_HEIGHT_M;
let existingRoof = 'flat';              // 'flat' | 'pitched' | 'mansard' | 'mansard-low' on the raised buildings
let existingFootprints = null;          // [{ id, geometry, height_m, floors }] for the current block
let existingFootprintsPromise = null;   // in-flight/settled fetch; one per modal open
let generatedBuildingFeatures = null;   // existing-mode result: one Feature per raised building
let existingPreview = null; // site and immutable footprint references used by the drawn layers
let blockifyFootprintLayer = null;      // Leaflet layer outlining the fetched footprints
let livePreviewEnabled = false;
let blockifyBlock = null;
let pendingBuildingProposalContext = null;

function formatBuildingText(template, params = {}) {
    if (!template) return '';
    return String(template).replace(/\{\{\s*(\w+)\s*\}\}/g, (match, key) => {
        if (!Object.prototype.hasOwnProperty.call(params, key)) return match;
        const value = params[key];
        // An i18n reference ({ key, count }) without i18n loaded: its count is the best fallback.
        return value && typeof value === 'object' && 'count' in value ? value.count : value;
    });
}

// "1 parcel left out" / "3 parcels left out" as an i18n reference for a summary line's params.
function blockParcelsLeftOutPhrase(count) {
    return { key: 'blockify.modal.messages.parcelsLeftOut', count };
}

function translateBuildingText(key, fallback, params = {}) {
    const api = (typeof window !== 'undefined' && window.i18n) ? window.i18n : null;
    if (api && typeof api.t === 'function') {
        { const translated = api.t(key, params); if (translated !== key) return translated; }
    }
    return formatBuildingText(fallback, params);
}

function refreshBlockifyDensityStats(buildings = null) {
    const api = (typeof window !== 'undefined') ? window.BuildingDensityStats : null;
    if (!api || typeof turf === 'undefined') return;
    const candidates = Array.isArray(buildings)
        ? buildings
        : (blockMassingPieces.length ? blockMassingPieces : (generatedBuildingFeature ? [generatedBuildingFeature] : []));
    const floorHeightM = blockifyMode === 'existing' ? currentFloorHeightM : DEFAULT_FLOOR_HEIGHT_M;
    api.refreshCard(document, 'blockify', { parcelFeature: blockifyDesignBoundary(), buildings: candidates, turf, floorHeightM }, {
        format: CbFormat,
        hint: translateBuildingText('densityStats.floorHeightHint', 'Calculated from the drawn footprints and height \u00f7 {{height}} m per storey.',
            { height: CbFormat.formatNumber(floorHeightM, { maxFractionDigits: 1, minFractionDigits: 1 }) })
    });
}

function showBuildingAlert(key, fallback, params = {}) {
    const message = key
        ? translateBuildingText(`alerts.messages.${key}`, fallback, params)
        : translateBuildingText('', fallback, params);
    window.CbDialog.alert(message);
    return message;
}

function setPendingBuildingProposalContext(ctx, options = {}) {
    pendingBuildingProposalContext = ctx || null;
    if (typeof window !== 'undefined') {
        window.pendingBuildingProposalContext = pendingBuildingProposalContext;
        if (pendingBuildingProposalContext && options.fromDraft !== true
            && typeof window.syncActiveProposalDraftFromEditor === 'function') {
            window.syncActiveProposalDraftFromEditor('building', pendingBuildingProposalContext, {
                coalesceKey: options.coalesceKey || 'building-design'
            });
        }
    }
}

if (typeof window !== 'undefined') {
    window.setPendingBuildingProposalContext = setPendingBuildingProposalContext;
}

if (typeof window !== 'undefined' && typeof window.pendingBuildingProposalContext !== 'undefined') {
    pendingBuildingProposalContext = window.pendingBuildingProposalContext;
}

function getBlockifyDisplayName() {
    if (blockifyBlockNameOverride) return blockifyBlockNameOverride;
    const hasSelected = typeof selectedBlockName !== 'undefined' && selectedBlockName;
    return hasSelected ? selectedBlockName : translateBuildingText('blockify.modal.messages.selectedParcels', 'Selected Parcels');
}

function getActiveBlockifyBlock() {
    if (blockifyBlock && Array.isArray(blockifyBlock.parcels) && blockifyBlock.parcels.length > 0) {
        return blockifyBlock;
    }
    if (typeof selectedBlockName !== 'undefined' && selectedBlockName && blockStorage.blocks.has(selectedBlockName)) {
        const stored = blockStorage.blocks.get(selectedBlockName);
        const parcelIds = Array.from(new Set((stored?.parcelIds || []).map(String).filter(Boolean)));
        const features = parcelIds.map(id => window.LiveParcelFabric?.get?.(id)).filter(Boolean);
        if (!parcelIds.length || features.length !== parcelIds.length) return null;
        return { ...stored, parcels: parcelIds, parcelIds, polygon: null };
    }
    return null;
}

function normalizeBlockifySite(site) {
    if (!site || typeof site !== 'object') return null;
    const feature = site.type === 'Feature'
        ? deepCloneBuildingFeature(site)
        : (['Polygon', 'MultiPolygon'].includes(site.type)
            ? { type: 'Feature', properties: {}, geometry: deepCloneBuildingFeature(site) }
            : null);
    return feature && ['Polygon', 'MultiPolygon'].includes(feature.geometry?.type) ? feature : null;
}

function blockifyDesignBoundary() {
    return blockifyGenerationSite?.geometry ? blockifyGenerationSite
        : (blockifyAuthoredSite?.geometry ? blockifyAuthoredSite : lastSuperparcel);
}

function blockifyClone(value) {
    try { return value == null ? value : JSON.parse(JSON.stringify(value)); } catch (_) { return null; }
}

function blockifyGeometrySnapshot() {
    return {
        mode: blockifyMode,
        feature: blockifyClone(generatedBuildingFeature),
        features: blockifyClone(generatedBuildingFeatures),
        outerRing: blockifyClone(lastOuterRing),
            manualOuterRing: blockifyMode === 'manual'
                ? (blockifyOuterRing(generatedBuildingFeature) || blockifyClone(manualOuterRing))
                : blockifyClone(manualOuterRing),
        params: {
            setback: currentSetback, width: currentBuildingWidth, height: currentBuildingHeight,
            chamfer: currentChamferM, simplify: currentSimplifyM,
            gaps: blockifyClone(gapPositions), wings: blockifyClone(wingPositions),
            gapWidth: currentGapWidth, wingLength: currentWingLength,
            ruleKind: blockRuleKind, minHeight: blockMinHeightM, minDepth: blockMinDepthM,
            minPlotArea: blockMinPlotAreaM2, extras: blockifyClone(blockRuleExtras), seed: blockVariationSeed
        }
    };
}

function restoreBlockifyGeometrySnapshot(snapshot) {
    if (!snapshot) return;
    blockifyMode = snapshot.mode || 'parametric';
    generatedBuildingFeature = blockifyClone(snapshot.feature);
    generatedBuildingFeatures = blockifyClone(snapshot.features);
    manualOuterRing = blockifyClone(snapshot.manualOuterRing) || [];
    lastOuterRing = blockifyClone(snapshot.outerRing);
    const params = snapshot.params || {};
    currentSetback = params.setback ?? currentSetback;
    currentBuildingWidth = params.width ?? currentBuildingWidth;
    currentBuildingHeight = params.height ?? currentBuildingHeight;
    currentChamferM = params.chamfer ?? currentChamferM;
    currentSimplifyM = params.simplify ?? currentSimplifyM;
    gapPositions = blockifyClone(params.gaps) || [];
    wingPositions = blockifyClone(params.wings) || [];
    currentGapWidth = params.gapWidth ?? currentGapWidth;
    currentWingLength = params.wingLength ?? currentWingLength;
    blockRuleKind = params.ruleKind || DEFAULT_BLOCK_RULE_KIND;
    blockMinHeightM = params.minHeight ?? 0;
    blockMinDepthM = params.minDepth ?? 0;
    blockMinPlotAreaM2 = params.minPlotArea ?? DEFAULT_BLOCK_MIN_PLOT_AREA_M2;
    blockRuleExtras = blockifyClone(params.extras) || {};
    blockVariationSeed = params.seed ?? blockVariationSeed;
    syncBlockifyControlsFromState();
    setFootprintSlidersEnabled(blockifyMode !== 'manual');
    updateManualToggleLabel();
    if (generatedBuildingFeature?.geometry) {
        displayBuildingInModal(generatedBuildingFeature);
        if (blockifyMode === 'parametric') {
            renderGapWingHandles();
        }
        if (blockifyMode === 'manual') renderManualPolygonEditor();
    } else if (Array.isArray(generatedBuildingFeatures)) displayBuildingsInModal(generatedBuildingFeatures);
}

function ensureBlockifyHistory() {
    if (blockifyHistory || !window.GeometryEditHistory?.create || !blockifyMap) return blockifyHistory;
    blockifyHistory = window.GeometryEditHistory.create({
        capture: blockifyGeometrySnapshot,
        restore: restoreBlockifyGeometrySnapshot
    });
    blockifyHistoryKeydown = blockifyHistory.bindKeyboard(document, { enabled: () => blockifyModal?.active === true });
    try {
        blockifyUndoButton = document.createElement('button');
        blockifyUndoButton.type = 'button';
        blockifyUndoButton.className = 'map-shell-button geom-undo-button';
        blockifyUndoButton.title = translateBuildingText('onMapEditor.undo', 'Undo (Cmd/Ctrl+Z)');
        blockifyUndoButton.setAttribute('aria-label', blockifyUndoButton.title);
        blockifyUndoButton.textContent = '↶';
        blockifyUndoButton.disabled = true;
        L.DomEvent?.disableClickPropagation?.(blockifyUndoButton);
        L.DomEvent?.disableScrollPropagation?.(blockifyUndoButton);
        blockifyMap.getContainer()?.appendChild(blockifyUndoButton);
        blockifyHistory.bindButton(blockifyUndoButton);
    } catch (_) { blockifyUndoButton = null; }
    return blockifyHistory;
}

function blockifyOuterRing(feature) {
    const geometry = feature?.geometry;
    if (!geometry) return null;
    const polygon = geometry.type === 'Polygon' ? geometry : geometry.type === 'MultiPolygon' ? geometry.coordinates?.[0] : null;
    const ring = Array.isArray(polygon) ? polygon : polygon?.coordinates;
    if (!Array.isArray(ring?.[0])) return null;
    const open = ring[0].map(coordinate => [coordinate[0], coordinate[1]]);
    if (open.length > 1 && open[0][0] === open.at(-1)[0] && open[0][1] === open.at(-1)[1]) open.pop();
    return open.length >= 3 ? open : null;
}

function blockifyPointerEvent(event) {
    const nativeEvent = event?.originalEvent || event;
    const touch = nativeEvent?.changedTouches?.[0] || nativeEvent?.touches?.[0];
    if (!touch) return event;
    nativeEvent.preventDefault?.();
    return { clientX: touch.clientX, clientY: touch.clientY, target: nativeEvent.target, originalEvent: nativeEvent, preventDefault: () => nativeEvent.preventDefault?.() };
}

// A Block is built by its rule on its own parcels, so it does not move: dragging the massing
// previews it at the drop, and the drop asks what should happen there (proposal-editor-shell.js
// chooseRuleDrop): convert to one Freeform building kept here, run the same rule on the parcels
// here, or cancel, which puts it back.
// The map drag (startBlockifyMassMove) and the model view's (model-edit-handles.js) both start here,
// move through blockifyMassTo and end in finishBlockifyMassMove.
function beginBlockifyMassMove(latlng) {
    if (!latlng || !generatedBuildingFeature?.geometry || blockifyDragState || blockifyMode === 'existing') return false;
    blockifyDragState = {
        start: latlng,
        point: latlng,
        feature: blockifyClone(generatedBuildingFeature),
        last: blockifyClone(generatedBuildingFeature),
        wasMapDraggingEnabled: blockifyMap?.dragging?.enabled?.() !== false
    };
    clearGapWingHandles();
    if (blockifyPolygonEditor) {
        blockifyPolygonEditor.destroy();
        blockifyPolygonEditor = null;
    }
    return true;
}

// Whether a point is on the Block: its massing outline or one of its per-parcel pieces.
function blockifyMassHits(latlng) {
    if (!latlng || blockifyMode === 'existing') return false;
    const point = turf.point([latlng.lng, latlng.lat]);
    return [generatedBuildingFeature, ...(blockMassingPieces || [])]
        .some(feature => feature?.geometry && ['Polygon', 'MultiPolygon'].includes(feature.geometry.type) && turf.booleanPointInPolygon(point, feature));
}

function startBlockifyMassMove(event) {
    const originalTarget = event?.originalEvent?.target;
    if (!event?.latlng || (originalTarget?.closest?.('.polygon-geometry-editor__vertex, .polygon-geometry-editor__delete-marker, .map-shell-button, button, input, label'))) return;
    if (!generatedBuildingFeature?.geometry || blockifyDragState || blockifyMode === 'existing') return;
    L.DomEvent?.stopPropagation?.(event);
    if (event?.originalEvent && typeof event.originalEvent.preventDefault === 'function') event.originalEvent.preventDefault();
    beginBlockifyMassMove(event.latlng);
    blockifyMap.dragging.disable();
    document.addEventListener('mousemove', moveBlockifyMass);
    document.addEventListener('mouseup', finishBlockifyMassMove);
    document.addEventListener('touchmove', moveBlockifyMass, { passive: false });
    document.addEventListener('touchend', finishBlockifyMassMove);
    document.addEventListener('touchcancel', finishBlockifyMassMove);
}

function moveBlockifyMass(event) {
    if (!blockifyDragState || !blockifyMap) return;
    const pointer = blockifyPointerEvent(event);
    blockifyMassTo(blockifyMap.containerPointToLatLng(blockifyMap.mouseEventToContainerPoint(pointer)));
}

function blockifyMassTo(point) {
    if (!blockifyDragState || !point) return;
    const moved = window.SingleBuildingGeometry?.moveGeometry?.(blockifyDragState.feature.geometry, blockifyDragState.start, point);
    if (!moved) return;
    const candidate = blockifyClone(blockifyDragState.feature);
    candidate.geometry = moved;
    blockifyDragState.last = candidate;
    blockifyDragState.point = point;
    displayBuildingInModal(candidate);
}

function blockifyStopMassMoveListeners(drag) {
    if (drag.wasMapDraggingEnabled) blockifyMap?.dragging?.enable?.();
    document.removeEventListener('mousemove', moveBlockifyMass);
    document.removeEventListener('mouseup', finishBlockifyMassMove);
    document.removeEventListener('touchmove', moveBlockifyMass);
    document.removeEventListener('touchend', finishBlockifyMassMove);
    document.removeEventListener('touchcancel', finishBlockifyMassMove);
}

// The parcels a dropped Block stands on: those mostly inside its moved site outline
// (proposals/freeform-conversion.js parcelsMostlyInside), roads excluded.
function blockifyParcelsUnderOutline(outline) {
    const fabric = window.LiveParcelFabric;
    const conversion = window.__freeformConversion;
    const order = window.__planOrder;
    if (!outline?.geometry || !fabric?.queryBounds || !conversion || !order?.intersectionArea) return [];
    const candidates = fabric.queryBounds(turf.bbox(outline), { includeCorridors: false })
        .filter(feature => !(typeof window.isRoadParcel === 'function' && window.isRoadParcel(fabric.featureId(feature))))
        .map(feature => ({ id: fabric.featureId(feature), feature }));
    return conversion.parcelsMostlyInside(outline, candidates, {
        intersectionArea: order.intersectionArea,
        area: feature => turf.area(feature)
    });
}

// Run the Block rule, with every current parameter, on the parcels under the dropped outline. A
// rule that cannot build there is refused with the reason, and the editor stays where it was.
function blockifyRuleAtOutline(outline) {
    const ids = blockifyParcelsUnderOutline(outline);
    if (!ids.length) {
        return { ok: false, reason: translateBuildingText('proposalDrafts.freeform.noParcelsHere', 'No parcel lies mostly inside the dropped outline.') };
    }
    const resolve = typeof window.resolveDesignParcelFeature === 'function'
        ? window.resolveDesignParcelFeature
        : id => window.LiveParcelFabric?.get?.(id);
    const features = ids.map(id => resolve(id)).filter(Boolean);
    let superparcel = features.length === ids.length ? robustUnion(features) : null;
    superparcel = superparcel ? (toSingleLargestPolygon(sanitizePolygonFeature(superparcel) || superparcel) || superparcel) : null;
    const ring = superparcel?.geometry
        ? blockRingOutline(superparcel, superparcel, { setback: currentSetback, width: currentBuildingWidth, simplifyM: currentSimplifyM })
        : null;
    if (!ring) {
        return { ok: false, reason: translateBuildingText('proposalDrafts.freeform.ruleFailedHere', 'The {{rule}} rule cannot build a building on the parcels here.', { rule: window.ruleDropLabel?.('block') || 'Block' }) };
    }
    blockifyHistory?.record?.();
    blockifyBlock = { parcels: ids, parcelIds: ids, syntheticSite: false, site: null, valid: true, polygon: null };
    blockifyAuthoredSite = null;
    blockifyGenerationSite = robustUnion(features);
    blockifyBlockNameOverride = describeParcelSelection(ids);
    // The design's land moves with the rule (proposal-editor-shell.js moveActiveDesignToParcels).
    window.moveActiveDesignToParcels?.(ids);
    if (blockifyMode === 'manual') exitToParametricMode();
    displayBlockOnMap(blockifyBlock);
    generateBuildingInModal();
    return { ok: true };
}

// "Convert to Freeform building" in the Block editor: the block as the rule produces it now becomes
// one Freeform building where it stands, and the editor closes as Done does, which saves it.
async function convertBlockifyToFreeform() {
    flushExistingBuildingsPreview();
    if (!generatedBuildingFeature?.geometry && !generatedBuildingFeatures?.length) return;
    const features = blockifyMode === 'existing'
        ? blockifyClone(generatedBuildingFeatures || [])
        : [window.UrbanRuleVariation.massingWithRule(generatedBuildingFeature, currentBlockRule(), blockVariationSeed, { turf })];
    const boundary = blockifyDesignBoundary();
    const result = await window.convertActiveDesignToFreeform?.({
        features,
        typology: 'block',
        site: window.__siteDraft?.siteFromFeatures?.([boundary?.geometry ? boundary : features[0]])
    });
    if (result?.ok) {
        closeBlockifyModal({ preservePending: true });
        return;
    }
    if (result?.cancelled) return;
    setBlockifyInfo(null, result?.reason || translateBuildingText('proposalDrafts.freeform.noBuildings', 'This design has no buildings to keep.'));
}

async function finishBlockifyMassMove() {
    if (!blockifyDragState) return;
    const drag = blockifyDragState;
    blockifyDragState = null;
    blockifyStopMassMoveListeners(drag);
    const putBack = () => {
        generatedBuildingFeature = drag.feature;
        displayBuildingInModal(drag.feature);
        if (blockifyMode === 'manual') renderManualPolygonEditor();
        renderGapWingHandles();
    };
    if (!drag.last?.geometry || JSON.stringify(drag.last.geometry) === JSON.stringify(drag.feature.geometry)) {
        putBack();
        return;
    }
    const boundary = blockifyDesignBoundary();
    const movedOutline = boundary?.geometry
        ? { type: 'Feature', properties: {}, geometry: window.SingleBuildingGeometry.moveGeometry(boundary.geometry, drag.start, drag.point) }
        : null;
    const answer = typeof window.chooseRuleDrop === 'function'
        ? await window.chooseRuleDrop({
            typology: 'block',
            tryConvert: async () => {
                const result = await window.convertActiveDesignToFreeform({
                    features: [window.UrbanRuleVariation.massingWithRule(drag.last, currentBlockRule(), blockVariationSeed, { turf })],
                    site: window.__siteDraft?.siteFromFeatures?.([movedOutline || drag.last]),
                    typology: 'block',
                    confirm: false
                });
                if (result?.ok) closeBlockifyModal({ preservePending: true });
                return result;
            },
            tryRule: async () => blockifyRuleAtOutline(movedOutline)
        })
        : 'cancel';
    if (answer === 'cancel' && blockifyModal) putBack();
}

function describeParcelSelection(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return translateBuildingText('blockify.modal.messages.selectedParcels', 'Selected Parcels');
    if (ids.length === 1) return translateBuildingText('blockify.modal.messages.singleParcelLabel', 'Parcel {{id}}', { id: ids[0] });
    // The shared plural key: Croatian and Serbian need a different form for 2–4 parcels.
    return translateBuildingText('proposals.autoName.parcels', '{{count}} parcels', { count: ids.length });
}

const BLOCKIFY_ALGORITHMS = {
    'semi-open': {
        key: 'semi_open',
        nameFallback: '80s European, semi-open blocks',
        descriptionFallback: 'Perimeter blocks following the parcel shapes, opened by gaps between the buildings, courtyards in the middle, like European urban blocks of the 1980s.'
    },
    'fully-closed': {
        key: 'fully_closed', // do we need separate types for park inside vs garage inside?
        nameFallback: 'Central European fully closed',
        descriptionFallback: 'Fully enclosed blocks, closely following parcel shapes, no gaps, courtyards in the middle, like in Central European cities.'
    },
    'one-side-open': {
        key: 'one_side_open',
        nameFallback: 'One side open',
        descriptionFallback: 'Blocks enclosed from three sides, one side is open.'
    },
    'circular': {
        key: 'circular',
        nameFallback: 'Circular',
        descriptionFallback: 'Rounded blocks that do not follow parcel shapes closely.'
    },
    'buenos-aires-protruding': {
        key: 'buenos_aires_protruding',
        nameFallback: 'Buenos Aires protruding',
        descriptionFallback: 'Blocks that do not have uniform sides, but allow building towards the center of the courtyard with protruding shapes, when distances from other sides are enough. Inspired by Buenos Aires.'
    }
};

function getBlockifyAlgorithmTranslation(value, type) {
    const entry = BLOCKIFY_ALGORITHMS[value];
    if (!entry) return '';
    const translationKey = `blockify.modal.algorithms.${entry.key}.${type}`;
    const fallback = entry[`${type}Fallback`] || '';
    return translateBuildingText(translationKey, fallback);
}

function getBlockifyAlgorithmName(value) {
    const name = getBlockifyAlgorithmTranslation(value, 'name');
    return name || value;
}

function getBlockifyAlgorithmDescription(value) {
    return getBlockifyAlgorithmTranslation(value, 'description');
}

function setBlockifyInfo(key, fallback, params = {}) {
    const infoElement = document.getElementById('blockify-info');
    if (!infoElement) return;
    if (key) {
        infoElement.setAttribute('data-i18n-key', key);
        infoElement.setAttribute('data-i18n-attr', 'text');
    } else {
        infoElement.removeAttribute('data-i18n-key');
    }
    if (params && Object.keys(params).length > 0) {
        try {
            infoElement.setAttribute('data-i18n-params', JSON.stringify(params));
        } catch (_) {
            infoElement.removeAttribute('data-i18n-params');
        }
    } else {
        infoElement.removeAttribute('data-i18n-params');
    }
    infoElement.textContent = translateBuildingText(key, fallback, params);
}

function setBlockifyFitWarning(visible) {
    const warning = document.getElementById('blockify-fit-warning');
    if (warning) warning.hidden = !visible;
}

// Raised existing buildings that reach beyond the parcels (RaisedExistingBuildings.outsideSite):
// said in the preview, with the parts outside drawn in red, so the apply refusal after Done is no
// surprise. An empty list hides the banner.
function setBlockifyOutsideWarning(outside) {
    const warning = document.getElementById('blockify-outside-warning');
    if (!warning) return;
    const list = Array.isArray(outside) ? outside : [];
    warning.hidden = !list.length;
    if (!list.length) { warning.textContent = ''; return; }
    const area = list.reduce((sum, item) => sum + item.areaM2, 0);
    warning.textContent = translateBuildingText('blockify.modal.existing.outsideParcels',
        'Buildings reaching beyond the selected parcels: {{count}}, {{area}} m² outside (in red). Done keeps the design as a draft, but it can go on the map only once the parcels under them are added.',
        { count: list.length, area: CbFormat.formatNumber(area, { maxFractionDigits: 0 }) });
}

// --- Geometry utilities to improve robustness ---
// Robust footprint geometry (sanitizePolygonFeature, robustNegativeBuffer, robustUnion,
// toSingleLargestPolygon, the selective chamfer + incrementalInsetPolygon, and the GEOM_* consts)
// moved to frontend/js/footprint-geometry.js (loaded first) and is now unit-tested. Callers here
// and in row-house/single-building/parcel-based/proposals-geometry use the globals unchanged.

function updateBlockifyButton() {
    // Use the updateBlockButtonStates function in index.html to handle all button states
    if (typeof updateBlockButtonStates === 'function') {
        updateBlockButtonStates();
    } else {
        // Fallback if the function doesn't exist yet (to prevent errors during page load)
        const blockifyButton = document.getElementById('blockifyButton');
        if (!blockifyButton) return;
        const parcelBlocksCheckbox = document.getElementById('parcelBlocksCheckbox');
        const showBlocks = parcelBlocksCheckbox ? parcelBlocksCheckbox.checked : false;
        blockifyButton.style.display = showBlocks && selectedBlockName ? 'inline-block' : 'none';
    }
}

// A generation error over the open editor: the app's alert (js/ui/dialogs.js), whose confirm rung
// sits above the editor dialog, so it is seen while the editor is still open.
function showErrorPopup(message) {
    window.CbDialog.alert(message);
}

// Update the highlightBlock function to handle blockify button
const originalHighlightBlock = highlightBlock;
highlightBlock = function (blockName) {
    selectedBlockName = blockName;
    window.selectedBlockName = selectedBlockName;
    updateBlockifyButton();
    originalHighlightBlock(blockName);
};

// Update the toggleLayer function to handle blockify button
// Wait for toggleLayer to be available on window
(function () {
    // Wait for map-controls.js to load and define toggleLayer
    function wrapToggleLayer() {
        if (typeof window.toggleLayer === 'function') {
            const originalToggleLayer = window.toggleLayer;
            window.toggleLayer = function (layerType) {
                originalToggleLayer(layerType);
                if (layerType === 'blocks') {
                    // updateBlockifyButton(); // This is now called by updateBlockButtonStates, which is called by toggleAccordion
                }
            };
        } else {
            // If not available yet, try again after a short delay
            setTimeout(wrapToggleLayer, 10);
        }
    }
    wrapToggleLayer();
})();

// Add these variables at the top with other layer variables
let proposedBuildingLayer = null;
let proposedBuildings = [];
// Expose globally so other modules (e.g., 3D mode) can consume proposed buildings
if (typeof window !== 'undefined') {
    try { window.proposedBuildings = proposedBuildings; } catch (_) { }
}

function ensureProposedBuildingsState() {
    // Other proposal modules clear/rebuild this derived collection through the shared window
    // binding. Adopt that replacement instead of immediately publishing the stale lexical array
    // back onto window; doing the latter resurrected the just-cleared building during boot replay.
    if (typeof window !== 'undefined'
        && Array.isArray(window.proposedBuildings)
        && window.proposedBuildings !== proposedBuildings) {
        proposedBuildings = window.proposedBuildings;
    }
    if (!Array.isArray(proposedBuildings)) {
        proposedBuildings = [];
    }
    if (typeof window !== 'undefined') {
        try { window.proposedBuildings = proposedBuildings; } catch (_) { }
    }
    return proposedBuildings;
}

function getProposedBuildingIndexById(proposalId, buildingIndex = null) {
    if (!proposalId) return -1;
    const list = ensureProposedBuildingsState();
    const normalizedId = String(proposalId);
    const normalizedIndex = buildingIndex === null || buildingIndex === undefined ? null : Number(buildingIndex);

    for (let i = 0; i < list.length; i++) {
        const candidate = list[i];
        if (!candidate || !candidate.properties) continue;
        const sameId = String(candidate.properties.proposalId) === normalizedId;
        if (!sameId) continue;
        if (normalizedIndex === null) {
            return i;
        }
        const candidateIndex = candidate.properties.buildingIndex;
        if (candidateIndex !== undefined && candidateIndex !== null && Number(candidateIndex) === normalizedIndex) {
            return i;
        }
    }

    return -1;
}

// No `save`: the proposed-building list is DERIVED from the applied proposals and rebuilt by
// the replay, so there has never been anything here to persist. The option used to be passed
// through to saveExecutedBuildingsToStorage(), a function that does not exist in this codebase
// and never has — both call sites were typeof-guarded, so a `save: true` read as persistence
// happening and was a no-op.
function upsertProposedBuildingFeature(feature, { updateLayer = true } = {}) {
    if (!feature || typeof feature !== 'object' || !feature.properties || !feature.properties.proposalId) {
        return false;
    }
    if (!feature.properties.proposalState) {
        feature.properties.proposalState = 'applied';
    }
    const list = ensureProposedBuildingsState();
    const normalizedId = String(feature.properties.proposalId);

    // Prefer geometry-based matching when possible (avoids collisions when buildingIndex is duplicated or missing).
    let geomKey = null;
    try { geomKey = feature.geometry ? JSON.stringify(feature.geometry) : null; } catch (_) { geomKey = null; }
    if (geomKey) {
        for (let i = 0; i < list.length; i++) {
            const candidate = list[i];
            if (!candidate || !candidate.properties) continue;
            if (String(candidate.properties.proposalId) !== normalizedId) continue;
            try {
                const candidateKey = candidate.geometry ? JSON.stringify(candidate.geometry) : null;
                if (candidateKey && candidateKey === geomKey) {
                    // Preserve a stable index if present on the existing record.
                    const existingIdx = candidate.properties.buildingIndex;
                    if (existingIdx !== undefined && existingIdx !== null && isFinite(Number(existingIdx))) {
                        feature.properties.buildingIndex = Number(existingIdx);
                    }
                    list[i] = feature;
                    if (typeof window !== 'undefined') {
                        try { window.proposedBuildings = list; } catch (_) { }
                        try { window.dispatchEvent(new CustomEvent('proposedBuildingsUpdated')); } catch (_) { }
                    }
                    if (updateLayer && typeof updateProposedBuildingsLayer === 'function') {
                        updateProposedBuildingsLayer();
                    }
                    return true;
                }
            } catch (_) { /* ignore */ }
        }
    }

    // Legacy/compat: if buildingIndex is missing, assign a stable one so multiple
    // geometries for the same proposal don't overwrite each other and don't duplicate on reload.
    const rawBuildingIndex = feature.properties.buildingIndex;
    const hasValidIndex = rawBuildingIndex !== undefined
        && rawBuildingIndex !== null
        && isFinite(Number(rawBuildingIndex));
    if (!hasValidIndex) {
        let resolvedIndex = null;
        try {
            const matchKey = geomKey;
            if (matchKey) {
                const match = list.find(candidate => {
                    if (!candidate || !candidate.properties) return false;
                    if (String(candidate.properties.proposalId) !== normalizedId) return false;
                    const idx = candidate.properties.buildingIndex;
                    if (idx === undefined || idx === null || !isFinite(Number(idx))) return false;
                    try {
                        return candidate.geometry && JSON.stringify(candidate.geometry) === matchKey;
                    } catch (_) {
                        return false;
                    }
                });
                if (match && match.properties && isFinite(Number(match.properties.buildingIndex))) {
                    resolvedIndex = Number(match.properties.buildingIndex);
                }
            }
        } catch (_) { /* best-effort */ }

        if (resolvedIndex === null) {
            const used = new Set();
            list.forEach(candidate => {
                if (!candidate || !candidate.properties) return;
                if (String(candidate.properties.proposalId) !== normalizedId) return;
                const idx = candidate.properties.buildingIndex;
                if (idx !== undefined && idx !== null && isFinite(Number(idx))) {
                    used.add(Number(idx));
                }
            });
            let next = 0;
            while (used.has(next)) next += 1;
            resolvedIndex = next;
        }

        feature.properties.buildingIndex = resolvedIndex;
    } else if (typeof feature.properties.buildingIndex !== 'number') {
        feature.properties.buildingIndex = Number(feature.properties.buildingIndex);
    }

    let index = getProposedBuildingIndexById(normalizedId, feature.properties.buildingIndex);
    if (index > -1 && geomKey) {
        // Guard: if buildingIndex collides but geometry differs, assign a new index instead of overwriting.
        try {
            const existing = list[index];
            const existingKey = existing && existing.geometry ? JSON.stringify(existing.geometry) : null;
            if (existingKey && existingKey !== geomKey) {
                const used = new Set();
                list.forEach(candidate => {
                    if (!candidate || !candidate.properties) return;
                    if (String(candidate.properties.proposalId) !== normalizedId) return;
                    const idx = candidate.properties.buildingIndex;
                    if (idx !== undefined && idx !== null && isFinite(Number(idx))) {
                        used.add(Number(idx));
                    }
                });
                let next = 0;
                while (used.has(next)) next += 1;
                feature.properties.buildingIndex = next;
                index = -1;
            }
        } catch (_) { /* best-effort */ }
    }

    if (index > -1) {
        list[index] = feature;
    } else {
        list.push(feature);
    }

    if (typeof window !== 'undefined') {
        try { window.proposedBuildings = list; } catch (_) { }
        try { window.dispatchEvent(new CustomEvent('proposedBuildingsUpdated')); } catch (_) { }
    }

    if (updateLayer && typeof updateProposedBuildingsLayer === 'function') {
        updateProposedBuildingsLayer();
    }
    return true;
}

function removeProposedBuildingFeature(proposalId, { updateLayer = true } = {}) {
    if (!proposalId) return false;
    const normalizedId = String(proposalId);
    const list = ensureProposedBuildingsState();
    const initialLength = list.length;
    for (let i = list.length - 1; i >= 0; i--) {
        const candidate = list[i];
        if (candidate && candidate.properties && String(candidate.properties.proposalId) === normalizedId) {
            list.splice(i, 1);
        }
    }

    if (list.length !== initialLength) {
        if (typeof window !== 'undefined') {
            try { window.proposedBuildings = list; } catch (_) { }
            try { window.dispatchEvent(new CustomEvent('proposedBuildingsUpdated')); } catch (_) { }
        }
        if (updateLayer && typeof updateProposedBuildingsLayer === 'function') {
            updateProposedBuildingsLayer();
        }
        return true;
    }
    return false;
}

function getProposedBuildingFeature(proposalId) {
    const index = getProposedBuildingIndexById(proposalId);
    if (index > -1) {
        return ensureProposedBuildingsState()[index];
    }
    return null;
}

function markProposedBuildingState(proposalId, state, { updateLayer = true } = {}) {
    if (!proposalId) return false;
    const list = ensureProposedBuildingsState();
    const normalizedId = String(proposalId);
    let changed = false;
    for (let i = 0; i < list.length; i++) {
        const feature = list[i];
        if (!feature || !feature.properties) continue;
        if (String(feature.properties.proposalId) !== normalizedId) continue;
        feature.properties = {
            ...feature.properties,
            proposalState: state || feature.properties.proposalState || 'applied'
        };
        if (state === 'executed') {
            feature.properties.type = 'executed_proposal';
        } else if (state === 'unapplied') {
            if (feature.properties.type === 'executed_proposal') {
                delete feature.properties.type;
            }
        }
        changed = true;
    }

    if (!changed) return false;

    if (typeof window !== 'undefined') {
        try { window.proposedBuildings = list; } catch (_) { }
        try { window.dispatchEvent(new CustomEvent('proposedBuildingsUpdated')); } catch (_) { }
    }

    if (updateLayer && typeof updateProposedBuildingsLayer === 'function') {
        updateProposedBuildingsLayer();
    }
    return true;
}

if (typeof window !== 'undefined') {
    window.upsertProposedBuildingFeature = upsertProposedBuildingFeature;
    window.removeProposedBuildingFeature = removeProposedBuildingFeature;
    window.getProposedBuildingFeature = getProposedBuildingFeature;
    window.markProposedBuildingState = markProposedBuildingState;
}
let blockifyDebugLayer = null;

function deepCloneBuildingFeature(raw) {
    if (!raw || typeof raw !== 'object') return null;
    try {
        return JSON.parse(JSON.stringify(raw));
    } catch (_) {
        return null;
    }
}

function hydrateProposedBuildingsFromProposals() {
    if (typeof proposalStorage === 'undefined' || typeof proposalStorage.getAllProposals !== 'function') return { added: 0 };

    const proposals = proposalStorage.getAllProposals();
    let added = 0;

    // Active-city scope: applied proposals are stored globally, so without this a Zagreb
    // building proposal would hydrate (and poison the nearby-3D-buildings query) in an NYC session.
    const cityId = (typeof window !== 'undefined' && window.CityConfigManager
            && typeof window.CityConfigManager.getCurrentCityId === 'function')
        ? window.CityConfigManager.getCurrentCityId() : null;
    const isInCityFn = (typeof isInCity === 'function') ? isInCity
        : ((typeof window !== 'undefined' && typeof window.isInCity === 'function') ? window.isInCity : null);

    proposals.forEach(p => {
        if (!p || !p.buildingProposal) return;

        if (!isApplied(p, p.buildingProposal)) return;

        if (cityId && isInCityFn) {
            const cityIds = Array.isArray(p.cadastreParcelIds) ? p.cadastreParcelIds : [];
            if (cityIds.length && !cityIds.some(id => isInCityFn(id, cityId))) return;
        }

        const proposalId = p.proposalId || p.id;
        if (!proposalId) return;

        const bp = p.buildingProposal;
        const features = Array.isArray(p.geometry && p.geometry.buildings) ? p.geometry.buildings : [];

        if (!features.length) return;

        // Same lifecycle rule as the apply path (proposals/apply/buildings.js). This used to read a
        // bare `status`, which in a browser silently resolves to window.status (the legacy
        // status-bar string, '') — so an EXECUTED proposal's buildings came back stamped '' and were
        // relabelled 'applied' downstream, and outside a browser it was a hard ReferenceError.
        const status = (typeof getLifecycleStatus === 'function' && getLifecycleStatus(p) === 'Executed')
            ? 'executed'
            : 'applied';

        // Base props should act as defaults only. Per-building properties (parcelId, buildingIndex, etc.)
        // must NOT be overridden by proposal-level buildingProperties; otherwise we can collapse multiple
        // buildings into one on reload (e.g. 5 buildings -> 4).
        const baseProps = {
            cadastreParcelIds: Array.isArray(p.cadastreParcelIds) ? p.cadastreParcelIds.slice() : [],
            title: p.title || null,
            author: p.author || null
        };
        // Remove known per-building identifiers from proposal-level defaults.
        delete baseProps.buildingIndex;
        delete baseProps.parcelId;
        delete baseProps.parcel_id;

        features.forEach((raw, idx) => {
            const clone = deepCloneBuildingFeature(raw);
            if (!clone || !clone.geometry) return;
            // Merge base first, then per-building properties override.
            const props = { ...baseProps, ...(clone.properties || {}) };

            // Always stamp proposal identity/state on the hydrated feature (don't trust stored props).
            props.proposalId = proposalId;
            props.proposalState = status;

            // Ensure buildingIndex is a valid number; fallback to loop index.
            if (props.buildingIndex === undefined || props.buildingIndex === null || !isFinite(Number(props.buildingIndex))) {
                props.buildingIndex = idx;
            } else if (typeof props.buildingIndex !== 'number') {
                props.buildingIndex = Number(props.buildingIndex);
            }
            const hydrated = {
                type: 'Feature',
                geometry: clone.geometry,
                properties: props
            };
            if (upsertProposedBuildingFeature(hydrated, { updateLayer: false })) {
                added += 1;
            }
        });
    });

    return { added };
}

// Hydrate executed/apply-time buildings from proposal storage
function loadExecutedBuildingsFromStorage() {
    try {
        const list = ensureProposedBuildingsState();

        // Ensure applied/executed proposals rehydrate their buildings (guards against cache misses)
        const { added } = hydrateProposedBuildingsFromProposals();
        if (added > 0) {
            console.log(`Hydrated ${added} building feature(s) from applied proposals`);
        }

        // Prune stale/duplicate legacy entries:
        // - Keep only buildings for proposals that are currently applied/executed
        // - If we know how many buildings a proposal has, drop out-of-range indices
        // - Drop exact geometry duplicates per proposal (prevents "darker" overlap on reload)
        try {
            if (typeof proposalStorage !== 'undefined' && typeof proposalStorage.getAllProposals === 'function') {
                const proposals = proposalStorage.getAllProposals();
                const activeBuildingCounts = new Map(); // proposalId -> count (0 means unknown)
                proposals.forEach(p => {
                    if (!p || !p.buildingProposal) return;
                    if (!isApplied(p, p.buildingProposal)) return;
                    const pid = p.proposalId || p.id;
                    if (!pid) return;
                    const count = Array.isArray(p.geometry && p.geometry.buildings) ? p.geometry.buildings.length : 0;
                    activeBuildingCounts.set(String(pid), count);
                });

                if (activeBuildingCounts.size > 0 && Array.isArray(list) && list.length > 0) {
                    const seenGeom = new Map(); // proposalId -> Set(geomKey)
                    const filtered = [];
                    list.forEach(feature => {
                        if (!feature || !feature.properties || !feature.properties.proposalId) return;
                        const pid = String(feature.properties.proposalId);
                        if (!activeBuildingCounts.has(pid)) return;

                        // NOTE: Do NOT drop buildings based on buildingIndex ranges.
                        // Some generators use 1-based indexes, and older stored features can carry
                        // gaps/out-of-range indexes. Dropping here causes "missing 1 building after reload".
                        // We only drop exact geometry duplicates (see below) and buildings for inactive proposals.

                        let geomKey = null;
                        try { geomKey = feature.geometry ? JSON.stringify(feature.geometry) : null; } catch (_) { geomKey = null; }
                        if (geomKey) {
                            const set = seenGeom.get(pid) || new Set();
                            if (set.has(geomKey)) return;
                            set.add(geomKey);
                            seenGeom.set(pid, set);
                        }

                        filtered.push(feature);
                    });

                    if (filtered.length !== list.length) {
                        list.length = 0;
                        filtered.forEach(f => list.push(f));
                        if (typeof window !== 'undefined') {
                            try { window.proposedBuildings = list; } catch (_) { }
                            try { window.dispatchEvent(new CustomEvent('proposedBuildingsUpdated')); } catch (_) { }
                        }
                    }
                }
            }
        } catch (_) { /* best-effort prune only */ }

        if (typeof window !== 'undefined') { window.proposedBuildings = list; }

        // The paved/green surround of a freeform proposal belongs to the proposal, not to the
        // buildings layer, so it is painted on load regardless of the buildings checkbox below.
        if (typeof window !== 'undefined') {
            try { window.updateBuildingGroundLayer?.(); } catch (error) { console.error('[buildings] ground surface hydration failed', error); }
        }

        // Applied buildings are part of the map, so a reload must show them — exactly as applying
        // one does (every creation path ticks this box). #showProposedBuildings is a session toggle
        // with no persisted OFF state: it starts unchecked on every load, so gating the first render
        // on it meant an applied building proposal silently vanished on refresh while roads, which
        // have no such gate, came back. The proposal itself was in storage all along.
        if (list.length > 0) {
            const showProposedBuildingsCheckbox = document.getElementById('showProposedBuildings');
            if (showProposedBuildingsCheckbox) showProposedBuildingsCheckbox.checked = true;
            // Use setTimeout to ensure map is ready
            setTimeout(() => {
                updateProposedBuildingsLayer();
            }, 100);
        }

    } catch (error) {
        console.error('Error hydrating executed buildings:', error);
    }
}

function removeExecutedBuildingByProposalId(proposalId) {
    const removed = removeProposedBuildingFeature(proposalId, { updateLayer: true });
    if (removed) {
        console.log(`Removed stored building for proposal ${proposalId}`);
    }
    return removed;
}

// Hydrate executed buildings on page load
if (typeof PersistentStorage !== 'undefined' && typeof PersistentStorage.ensureReady === 'function') {
    try {
        PersistentStorage.ensureReady(loadExecutedBuildingsFromStorage);
    } catch (_) {
        loadExecutedBuildingsFromStorage();
    }
} else {
    loadExecutedBuildingsFromStorage();
}

// Add this function to update the proposed buildings layer
// The explicitly recorded parts of an APPLIED urban rule that it left out, as plain features.
// One collector is read by both the 2D layer and the 3D view, so they cannot disagree. Ground
// identity remains flat: the proposal records the excluded plot's authored geometry, so this
// presentation adapter never has to retain or resolve the disposable live parcel that happened to
// be present while the rule was authored.
function appliedIneligibleBlockParts(onlyProposalId) {
    const store = (typeof window !== 'undefined') ? window.proposalStorage : null;
    if (!store || typeof store.getAllProposals !== 'function') return [];
    const collector = (typeof window !== 'undefined' && window.IneligibleBlockParts)
        ? window.IneligibleBlockParts.collectAppliedIneligibleBlockParts
        : null;
    if (typeof collector !== 'function') return [];
    const standing = record => (typeof window.isProposalApplied === 'function')
        ? window.isProposalApplied(record)
        : !!(record && record.applied === true);
    return collector({
        records: store.getAllProposals(),
        isApplied: standing,
        onlyProposalId
    });
}
if (typeof window !== 'undefined') window.appliedIneligibleBlockParts = appliedIneligibleBlockParts;
// NOT `window.withProposedBuildingsRefreshHeld = run => withProposedBuildingsRefreshHeld(run)`.
// This is a classic script, so the top-level `function withProposedBuildingsRefreshHeld` IS
// window.withProposedBuildingsRefreshHeld already. Assigning a wrapper that calls the bare name
// makes the name resolve to the wrapper — the function becomes a call to itself, and the first
// replay dies with "Maximum call stack size exceeded" before it applies anything. Nothing to
// publish here: the declaration published it.

// Rebuilding the proposed-buildings layer means throwing the whole layer away and drawing every
// building of every applied proposal again. That happens once per apply, which over a replay is
// quadratic: applying the 180th proposal redraws the 179 before it, and the burst is synchronous
// Leaflet/SVG work, so the map cannot paint or answer the mouse until it finishes.
//
// Held for the length of a batch and run ONCE at the end. Same shape as the corridor-strip hold in
// corridor-render.js, including the missed flag — a refresh skipped while held must still happen,
// or the map quietly ends up showing fewer buildings than are applied.
let proposedBuildingsRefreshHeld = 0;
let proposedBuildingsRefreshMissed = false;

async function withProposedBuildingsRefreshHeld(run) {
    proposedBuildingsRefreshHeld += 1;
    // A held batch (the boot replay, a block batch) is the Proposed arc around Buildings and massing.
    if (typeof window !== 'undefined') window.PlanningLoading?.set('proposed', 'replay', true);
    try {
        return await run();
    } finally {
        proposedBuildingsRefreshHeld -= 1;
        if (!proposedBuildingsRefreshHeld && typeof window !== 'undefined') window.PlanningLoading?.set('proposed', 'replay', false);
        if (!proposedBuildingsRefreshHeld && proposedBuildingsRefreshMissed) {
            proposedBuildingsRefreshMissed = false;
            updateProposedBuildingsLayer();
        }
    }
}

// One proposal's buildings, in their own sub-layer.
//
// This is the answer to "why does a proposal not just draw itself?" — it now does. The layer used
// to be a single flat group rebuilt from the whole applied set, so applying one proposal redrew
// every building already on the map: quadratic in the plan's own size, and all of it synchronous
// Leaflet work. A sub-layer per proposal means an apply costs its own buildings and nothing else,
// and unapplying one drops exactly its group.
const proposedBuildingSublayers = new Map();

const PROPOSED_BUILDING_STYLE = {
    // Deep blue, matching the 3D proposed-building material (0x1e3a8a body / 0x1d4ed8 roof) — it
    // used to be the EXACT #ff3300 of selectedParcelStyle, so every placed building read as a
    // permanently selected parcel.
    fillColor: '#1d4ed8',
    fillOpacity: 0.45,
    color: '#1e3a8a',
    weight: 2
};
// The PLOT is hatched so it never reads as empty ground, and the building it would carry is drawn
// over it dashed — the 2D half of the statement the 3D view makes with a see-through volume: this
// is what belongs here, and nothing is built.
const INELIGIBLE_PLOT_STYLE = { fillColor: '#b0453a', fillOpacity: 0.14, color: '#b0453a', weight: 1.5, dashArray: '2, 5' };
const INELIGIBLE_MASS_STYLE = { fillColor: '#8a8f98', fillOpacity: 0.25, color: '#4b5563', weight: 2, dashArray: '6, 4' };

// One canvas for every proposed building, in a pane of its own.
//
// These 725+ polygons were the LAST bulk of the map-level SVG: each drawn with the default
// renderer, so every drag re-composited them and mapLoad kept fingering overlayPane. They are
// interactive:false decoration — the exact opposite of the corridor hit targets, which need SVG for
// its per-path pointer events. A pane above the parcels (400) and below the corridor strips (655)
// keeps today's paint order; pointer-events none keeps the canvas from ever swallowing a click,
// which is the invariant that put the hit targets back on SVG.
let _proposedBuildingCanvas = null;
function proposedBuildingCanvas() {
    if (_proposedBuildingCanvas) return _proposedBuildingCanvas;
    if (typeof map === 'undefined' || !map || typeof L === 'undefined' || typeof L.canvas !== 'function') return undefined;
    try {
        let pane = map.getPane('proposedBuildingsPane');
        if (!pane && typeof map.createPane === 'function') pane = map.createPane('proposedBuildingsPane');
        if (pane && pane.style) {
            pane.style.zIndex = '645';
            pane.style.pointerEvents = 'none';
        }
        _proposedBuildingCanvas = L.canvas({ pane: 'proposedBuildingsPane', padding: 0.5 });
    } catch (_) { return undefined; }
    return _proposedBuildingCanvas;
}

function ensureProposedBuildingLayer() {
    if (!proposedBuildingLayer) {
        proposedBuildingLayer = L.featureGroup().addTo(map);
    }
    return proposedBuildingLayer;
}

// 3D and the photoreal carve read the WHOLE set rather than a diff, so they still want one
// announcement per change — which is what the hold coalesces during a batch.
function announceProposedBuildings() {
    if (typeof window === 'undefined') return;
    try { window.dispatchEvent(new CustomEvent('proposedBuildingsUpdated')); } catch (_) { }
    // The paved/green surround of a freeform proposal follows its buildings on and off the map.
    try { window.updateBuildingGroundLayer?.(); } catch (error) { console.error('[buildings] ground surface refresh failed', error); }
}

function proposedBuildingKey(value) {
    return value === undefined || value === null ? '' : String(value);
}

function drawProposedBuildingsForProposal(proposalId, { announce = true } = {}) {
    if (typeof map === 'undefined' || !map) return false;
    const id = proposedBuildingKey(proposalId);
    ensureProposedBuildingLayer();

    const previous = proposedBuildingSublayers.get(id);
    if (previous) {
        try { proposedBuildingLayer.removeLayer(previous); } catch (_) { }
        proposedBuildingSublayers.delete(id);
    }

    const group = L.featureGroup();
    // Drawn even when the rule permitted no buildings at all: a block that left every plot out is
    // still a block, and an empty map would be the least explicable outcome of the three.
    appliedIneligibleBlockParts(id).forEach(part => {
        try {
            const isPlot = part.properties && part.properties.kind === 'plot';
            L.geoJSON(part, {
                style: isPlot ? INELIGIBLE_PLOT_STYLE : INELIGIBLE_MASS_STYLE,
                interactive: false,
                pane: 'proposedBuildingsPane',
                renderer: proposedBuildingCanvas()
            }).addTo(group);
        } catch (error) {
            console.warn('[buildings] could not draw a non-buildable plot', part?.properties?.parcelId, error);
        }
    });

    const list = ensureProposedBuildingsState();
    for (let index = list.length - 1; index >= 0; index -= 1) {
        const building = list[index];
        if (!building || !building.properties) continue;
        if (proposedBuildingKey(building.properties.proposalId) !== id) continue;
        try {
            // The same rule realization and salt drive the map and model; source records stay intact.
            const state = window.PlanningViews.getState();
            const plan = window.UrbanRuleVariation.plannedDrawPlan(building, state.proposedForm, { turf }, state.proposedVariation);
            // Highlight by use (building-use-highlight.js) colours the building by its storeys' uses.
            const highlight = window.BuildingUseHighlight;
            const storeys = highlight?.isActive() ? highlight.storeysOf(building.properties, { heightM: building.properties.height }) : null;
            for (const [feature, envelope] of [[plan.massing, plan.massingStyle === 'envelope'], [plan.buildOut, false]]) {
                if (!feature) continue;
                const style = { ...PROPOSED_BUILDING_STYLE, color: window.PlanningViews.color('proposed'),
                    fillColor: window.PlanningViews.color('proposed'),
                    fillOpacity: envelope ? 0.12 : 1 };
                const visual = L.geoJSON(feature, {
                    style: storeys ? highlight.style2d(style, storeys) : style,
                    interactive: false, pane: 'proposedBuildingsPane', renderer: proposedBuildingCanvas()
                });
                visual.sharedPlanBuildingIndex = Number(building.properties.buildingIndex);
                visual.addTo(group);
            }
        } catch (error) {
            console.error(`Error rendering proposed building at index ${index}:`, error, building);
            // A display failure cannot delete a proposal's source geometry.
            showErrorPopup(translateBuildingText(
                'blockify.modal.messages.renderingFailed',
                'Building block creation failed -- Error rendering the generated building shape. The parcel might be too complex.'
            ));
        }
    }

    group.addTo(proposedBuildingLayer);
    proposedBuildingSublayers.set(id, group);

    if (!announce) return true;
    if (proposedBuildingsRefreshHeld) proposedBuildingsRefreshMissed = true;
    else announceProposedBuildings();
    return true;
}

// Ticking a use in Layers → Building use restyles every design's buildings.
window.BuildingUseHighlight?.onChange(() => updateProposedBuildingsLayer({ announce: false }));

// Every proposal redrawn. Still needed — a removal, a state change or a boot has no single proposal
// to redraw — but it is now expressed as "draw each one", so the incremental path and the full one
// cannot drift apart.
function updateProposedBuildingsLayer({ announce = true } = {}) {
    if (proposedBuildingsRefreshHeld) {
        proposedBuildingsRefreshMissed = true;
        return;
    }
    const retained = window.SharedPlanMotionBuildings?.retainedIds;
    if (retained && proposedBuildingLayer) {
        const ids = new Set();
        appliedIneligibleBlockParts().forEach(part => ids.add(proposedBuildingKey(part?.properties?.proposalId)));
        ensureProposedBuildingsState().forEach(feature => ids.add(proposedBuildingKey(feature?.properties?.proposalId)));
        for (const [id, group] of proposedBuildingSublayers) {
            if (retained.has(id) && ids.has(id)) continue;
            proposedBuildingLayer.removeLayer(group); proposedBuildingSublayers.delete(id);
        }
        ids.forEach(id => { if (!proposedBuildingSublayers.has(id)) drawProposedBuildingsForProposal(id, { announce: false }); });
        if (announce) announceProposedBuildings();
        return;
    }
    if (proposedBuildingLayer) {
        map.removeLayer(proposedBuildingLayer);
        proposedBuildingLayer = null;
    }
    proposedBuildingSublayers.clear();

    const list = ensureProposedBuildingsState();
    // Announce every refresh, including one that empties the layer: unapplying the last proposed
    // building has to reach 3D and the photoreal carve too, or their meshes go stale.
    if (announce) announceProposedBuildings();

    const ids = [];
    const seen = new Set();
    const remember = value => {
        const key = proposedBuildingKey(value);
        if (seen.has(key)) return;
        seen.add(key);
        ids.push(key);
    };
    appliedIneligibleBlockParts().forEach(part => remember(part && part.properties && part.properties.proposalId));
    list.forEach(building => remember(building && building.properties && building.properties.proposalId));
    if (!ids.length) return;

    ensureProposedBuildingLayer();
    ids.forEach(id => drawProposedBuildingsForProposal(id, { announce: false }));
}

if (typeof window !== 'undefined') {
    window.drawProposedBuildingsForProposal = drawProposedBuildingsForProposal;
    window.SharedPlanMotionBuildings = {
        retainedIds: null,
        begin(ids) {
            const retained = new Set(ids);
            this.retainedIds = retained;
            return () => { if (this.retainedIds === retained) this.retainedIds = null; };
        },
        hide(ids, changes, idByCid, row) {
            const saved = [];
            for (const id of ids) {
                const member = row?.designs?.find(value => idByCid.get(value.cid) === String(id));
                if (!member) continue;
                const indices = new Set(changes.filter(item => item.type === 'building' && item.after?.cid === member.cid).map(item => item.after.index));
                if (!indices.size) continue;
                const visit = layer => {
                    if (layer.eachLayer) layer.eachLayer(visit);
                    else if (layer.setStyle && layer.options) {
                        saved.push([layer, layer.options.opacity, layer.options.fillOpacity]);
                        layer.setStyle({ opacity: 0, fillOpacity: 0 });
                    }
                };
                const group = proposedBuildingSublayers.get(String(id));
                if (group) group.eachLayer(layer => { if (indices.has(layer.sharedPlanBuildingIndex)) visit(layer); });
            }
            return () => saved.forEach(([layer, opacity, fillOpacity]) => layer.setStyle({ opacity, fillOpacity }));
        }
    };
}

// THE block outline: a setback ring around the block, simplified, clipped back inside it, then
// inset to leave a courtyard. Both the urban-rule modal and the batch that puts a rule on every
// empty block call this, so a generated block and a hand-made one are the same object rather than
// two implementations that happen to agree today.
//
// Pure geometry in, geometry out: no sliders, no map, no modal state. The one thing a caller can
// hook is `onNarrowEdge`, which the modal uses to draw its debug line for the edge that stopped the
// inset — reporting, not deciding.
//
// Returns { outer, inner, widthAchieved, minSideLength } with `inner` null when the courtyard
// collapsed; the caller decides what a solid block means (the modal falls back to one).
// `minSideLength` is the narrow edge that stopped an inset, null when none did: it is copied into
// the building's properties, and a stored record cannot hold Infinity (JSON writes it as null).
function blockRingOutline(...args) { return window.BuildingRuleGeometry.blockRingOutline(...args); }
// Function to show the blockify modal
async function showBlockifyModal() {
    await window.ensureOptionalTool('buildingBlockEditor');
    return showBlockifyModalEditor();
}
// Push a saved blockify design back into the editor's module state. Anything the seed omits keeps
// the default that showBlockifyModal() just reset it to, so older proposals (which only stored
// width/height/setback/chamfer/algorithm) still restore cleanly.
function applyBlockifySeedState(seed) {
    if (!seed || typeof seed !== 'object') return;
    const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);

    const setback = num(seed.setback);
    if (setback !== null) currentSetback = setback;
    const width = num(seed.width);
    if (width !== null) currentBuildingWidth = width;
    const height = num(seed.height);
    if (height !== null) currentBuildingHeight = height;
    const chamfer = num(seed.chamfer);
    if (chamfer !== null) currentChamferM = chamfer;
    const simplify = num(seed.simplify);
    if (simplify !== null) currentSimplifyM = simplify;

    if (Array.isArray(seed.gaps)) gapPositions = JSON.parse(JSON.stringify(seed.gaps));
    if (Array.isArray(seed.wings)) wingPositions = JSON.parse(JSON.stringify(seed.wings));
    currentGapWidth = num(seed.gapWidth) ?? currentGapWidth;
    currentWingLength = num(seed.wingLength) ?? currentWingLength;

    // What the rule compels, and the variation it was saved with. Restoring the seed is what makes
    // a reopened design redraw the SAME street rather than a fresh one under the same name.
    const savedRule = (seed.rule && typeof seed.rule === 'object') ? seed.rule : null;
    if (savedRule) {
        if (window.UrbanRuleVariation.RULE_KINDS.includes(savedRule.kind)) blockRuleKind = savedRule.kind;
        const minHeight = num(savedRule.minHeightM);
        if (minHeight !== null) blockMinHeightM = minHeight;
        const minDepth = num(savedRule.minDepthM);
        if (minDepth !== null) blockMinDepthM = minDepth;
        const minPlot = num(savedRule.minPlotAreaM2);
        if (minPlot !== null) blockMinPlotAreaM2 = minPlot;
        blockRuleExtras = window.UrbanRuleVariation.normalizeRuleExtras(savedRule);
    }
    const savedSeed = num(seed.seed);
    if (savedSeed !== null) blockVariationSeed = savedSeed >>> 0;

    if (seed.mode === 'manual' && Array.isArray(seed.manualOuterRing) && seed.manualOuterRing.length >= 3) {
        blockifyMode = 'manual';
        manualOuterRing = seed.manualOuterRing.map(c => [c[0], c[1]]);
    } else if (window.RaisedExistingBuildings.isGrowth(seed)) {
        const saved = window.RaisedExistingBuildings.settingsOf(seed);
        blockifyMode = 'existing';
        blockifyGrowthLed = true;
        existingRule = saved.limit;
        existingTotalUnit = saved.totalUnit;
        currentProposedHeightFloors = saved.totalStoreys;
        currentTotalM = saved.totalM;
        currentAdditionalFloors = saved.addedStoreys;
        currentFloorHeightM = saved.floorHeightM;
        existingRoof = saved.roof;
    }

    if (seed.algorithm) {
        const algorithmSelect = document.getElementById('algorithm-select');
        if (algorithmSelect) algorithmSelect.value = seed.algorithm;
    }
}

// Mirror the module state onto every modal control. Replaces the old partial sync (which only
// touched setback/chamfer/width) so a seeded design shows the values it was actually built with.
function syncBlockifyControlsFromState() {
    const setSlider = (sliderId, valueId, value, digits = 1) => {
        const slider = document.getElementById(sliderId);
        if (slider) slider.value = value;
        const label = document.getElementById(valueId);
        if (label) label.textContent = digits === 0 ? String(value) : CbFormat.formatNumber(Number(value), { maxFractionDigits: digits, minFractionDigits: digits });
    };

    setSlider('setback-slider', 'setback-value', currentSetback);
    setSlider('chamfer-slider', 'chamfer-value', currentChamferM);
    setSlider('simplify-slider', 'simplify-value', currentSimplifyM);
    setSlider('width-slider', 'width-value', currentBuildingWidth);
    const heightSlider = document.getElementById('height-slider');
    if (heightSlider) heightSlider.value = blockFloors(currentBuildingHeight);
    const heightValue = document.getElementById('height-value');
    if (heightValue) heightValue.textContent = blockFloorsLabel(currentBuildingHeight);
    setSlider('gaps-slider', 'gaps-value', Array.isArray(gapPositions) ? gapPositions.length : 0, 0);
    setSlider('wings-slider', 'wings-value', Array.isArray(wingPositions) ? wingPositions.length : 0, 0);
    setSlider('gap-width-slider', 'gap-width-value', currentGapWidth, 0);
    setSlider('wing-length-slider', 'wing-length-value', currentWingLength, 0);

    const exactRadio = document.getElementById('blockify-rule-exact');
    const additionalRadio = document.getElementById('blockify-rule-additional');
    if (exactRadio) exactRadio.checked = existingRule === 'total';
    if (additionalRadio) additionalRadio.checked = existingRule === 'added';
    setSlider('proposed-height-slider', 'proposed-height-value', currentProposedHeightFloors, 0);
    const totalUnitSelect = document.getElementById('blockify-total-unit');
    if (totalUnitSelect) totalUnitSelect.value = existingTotalUnit;
    const totalMetresInput = document.getElementById('total-height-m');
    if (totalMetresInput) totalMetresInput.value = String(currentTotalM);
    setSlider('additional-floors-slider', 'additional-floors-value', currentAdditionalFloors, 0);
    setSlider('floor-height-slider', 'floor-height-value', currentFloorHeightM);
    const existingRoofSelect = document.getElementById('blockify-existing-roof');
    if (existingRoofSelect) existingRoofSelect.value = existingRoof;
    if (typeof updateExistingValueLabels === 'function') updateExistingValueLabels();

    const ruleTypeSelect = document.getElementById('blockify-ruletype-select');
    if (ruleTypeSelect) ruleTypeSelect.value = blockRuleKind;
    setSlider('blockify-minplot-slider', 'blockify-minplot-value', blockMinPlotAreaM2, 0);
    window.UrbanRuleVariation.syncExtrasControls(document, 'blockify', blockRuleExtras);
    syncBlockMinHeightSlider();
}

// Did the user change the design since the dialog opened? The auto-generated first design is not
// a change, so closing an untouched editor does not ask to "discard" it.
let blockifyDesignChangeTracker = null;
function blockifyDesignChanges() {
    if (!blockifyDesignChangeTracker) {
        blockifyDesignChangeTracker = window.DesignChangeTracker.createDesignChangeTracker({
            signature: () => JSON.stringify([blockifySurroundings?.signature, window.DesignChangeTracker.featuresSignature(
                [generatedBuildingFeature].concat(Array.isArray(generatedBuildingFeatures) ? generatedBuildingFeatures : []))])
        });
    }
    return blockifyDesignChangeTracker;
}

// Is there a generated design in the editor right now?
function blockifyHasGeneratedDesign() {
    return !!generatedBuildingFeature
        || (Array.isArray(generatedBuildingFeatures) && generatedBuildingFeatures.length > 0);
}

// The X / Esc path. Closing NEVER saves — only "Done" (saveBlockifyDesignForProposal) does. When
// the editor is running a commit-on-confirm session (a geometry edit, or a Build-palette creation)
// the design would be lost, so ask first; declining keeps the editor open.
async function requestCloseBlockifyModal() {
    flushExistingBuildingsPreview();
    if (typeof window !== 'undefined' && typeof window.confirmDiscardProposalDesignSession === 'function') {
        const proceed = await window.confirmDiscardProposalDesignSession({
            hasDesign: blockifyHasGeneratedDesign() && blockifyDesignChanges().changed()
        });
        if (!proceed) return;
    }
    closeBlockifyModal();
}

// Tear the blockify modal down. This is pure teardown: the design is committed (or not) by the
// caller — "Done" saves first, X/Esc discards the design session first.
function closeBlockifyModal(options = {}) {
    const { preservePending = false, continueDesignSession = false } = options;
    const hadModal = !!blockifyModal;
    cancelExistingBuildingsPreview();
    existingPreview = null;
    blockifySurroundings?.destroy();
    blockifySurroundings = null;
    blockifyInitialGroundTreatment = null;
    blockifyInitialDecorationDesign = null;
    if (blockifyDesignChangeTracker) blockifyDesignChangeTracker.stop();
    blockifyHistoryKeydown?.();
    blockifyHistoryKeydown = null;
    blockifyHistory?.destroy?.();
    blockifyHistory = null;
    if (blockifyUndoButton?.parentNode) blockifyUndoButton.parentNode.removeChild(blockifyUndoButton);
    blockifyUndoButton = null;
    blockifyDragState = null;
    blockifyShapeHistoryRecorded = false;
    blockifyPendingVertexActionIndex = null;
    clearGapWingHandles();
    if (blockifyMap) {
        [blockifyParcelLayer, blockifyBoundaryLayer, blockifyBuildingLayer, blockifyFootprintLayer, blockifyDebugLayer,
            ...blockifyPieceLayers, ...blockifyExcludedLayers].forEach(layer => {
            if (layer && blockifyMap.hasLayer(layer)) blockifyMap.removeLayer(layer);
        });
    }
    blockifyParcelLayer = null;
    blockifyBoundaryLayer = null;
    blockifyBuildingLayer = null;
    blockifyFootprintLayer = null;
    blockifyDebugLayer = null;
    blockifyPieceLayers = [];
    blockifyExcludedLayers = [];
    blockifyModal?.close();
    blockifyModal = null;
    blockifyMap = null;

    // Clear the generated building
    generatedBuildingFeature = null;
    generatedBuildingFeatures = null;
    existingFootprints = null;
    existingFootprintsPromise = null;
    blockifyBlock = null;
    blockifyBlockNameOverride = null;
    blockifyAuthoredSite = null;
    blockifyGenerationSite = null;

    if (hadModal) {
        document.dispatchEvent(new CustomEvent('blockifyModalClosed'));
        document.dispatchEvent(new CustomEvent('urbanRuleModalClosed'));
    }

    // Reset parameters to defaults
    currentSetback = DEFAULT_SETBACK;
    currentBuildingWidth = DEFAULT_BUILDING_WIDTH;

    if (!preservePending) {
        setPendingBuildingProposalContext(null);
        if (typeof window !== 'undefined') {
            window.pendingBuildingFromBlockify = null;
        }
    }
    if (typeof window !== 'undefined') {
        // Only "Done" commits — it tears down with preservePending after saving. Every other
        // close abandons the design session, leaving the edited object exactly as it was.
        if (!preservePending) window.discardProposalDraftDesignSession?.();
        if (!continueDesignSession) window.finishProposalDraftDesignSession?.();
    }
}

// Display the selected block on the shared application map.
function displayBlockOnMap(block) {
    console.log('[Blockify] displayBlockOnMap called with block:', block);
    // Clear existing layers (the block can change under an open editor: the rule re-run on the
    // parcels under a drop, blockifyRuleAtOutline).
    if (blockifyParcelLayer) {
        blockifyMap.removeLayer(blockifyParcelLayer);
        blockifyParcelLayer = null;
    }
    if (blockifyBoundaryLayer) {
        blockifyMap.removeLayer(blockifyBoundaryLayer);
        blockifyBoundaryLayer = null;
    }

    // Create a feature collection for all parcels in the block.
    //
    // One parcel with impossible coordinates used to take the whole editor to a map of the world:
    // its bounds stretch from wherever the bad vertex lands to the real block, and Leaflet dutifully
    // frames both. Drawing and framing the rest is strictly better — the editor stays usable and the
    // offender is named instead of being a mystery.
    const fitApi = (typeof window !== 'undefined') ? window.__blockifyMapFit : null;
    const rawFeatures = blockifyFeaturesForBlock(block);
    const split = fitApi ? fitApi.usableBlockFeatures(rawFeatures) : { usable: rawFeatures, rejected: [] };
    if (split.rejected.length) {
        console.error('[Blockify] leaving parcels out of the map — their geometry is not usable', split.rejected);
    }
    const featureCollection = {
        type: 'FeatureCollection',
        features: split.usable
    };

    // Add the parcels to the map
    blockifyParcelLayer = L.geoJSON(featureCollection, {
        pane: blockifyModal?.pane,
        style: {
            fillColor: 'red',
            fillOpacity: 0.2,
            color: 'red',
            weight: 2
        }
    }).addTo(blockifyMap);

    if (blockifyAuthoredSite?.geometry) {
        blockifyBoundaryLayer = L.geoJSON(blockifyAuthoredSite, {
            pane: blockifyModal?.pane,
            interactive: false,
            style: { color: '#6d28d9', weight: 3, opacity: 0.9, fillOpacity: 0, dashArray: '8 5' }
        }).addTo(blockifyMap);
    }
    const initialBoundary = blockifyAuthoredSite?.geometry ? blockifyAuthoredSite : featureCollection;
    if (blockifyAuthoredSite?.geometry || split.usable.length) blockifyModal?.fitFeature(initialBoundary, { maxZoom: 19 });
}

// Function to generate building in the modal only
// Reduce an outline's vertex count (turf.simplify / Douglas–Peucker, tolerance in metres) and clip it
// inside `parcel` so no edge ends up outside the parcel. Clipping an outline that is already inside
// returns it unchanged, so a fully-inside simplified outline keeps its low vertex count. Used by both
// the parametric builder and the manual (freeform) builder.
// A polygon clip that cannot be done, typed and counted (parcel-arrangement.js ClipFailure).
function buildingBlocksClipFailure(operation, error, site, operands) {
    const api = (typeof window !== 'undefined' && window.__parcelArrangement)
        || (typeof require === 'function' ? require('./proposals/parcel-arrangement.js') : null);
    return api ? api.clipFailure(operation, error, { site }, operands) : error;
}

// One gap cut out of a block building. A gap the clipper could not cut is a building other than
// the one asked for, so it refuses; an empty difference keeps the building as it was (as before).
function cutBuildingGap(...args) { return window.BuildingRuleGeometry.cutBuildingGap(...args); }

function simplifyAndClipOutline(...args) { return window.BuildingRuleGeometry.simplifyAndClipOutline(...args); }

// The most vertices a manually-editable outline may carry. Manual mode drops a draggable handle on
// every vertex, so the raw parametric outline (a negative buffer rounds every corner into
// GEOM_BUFFER_STEPS segments — a big block's ring runs to tens of thousands of points) is unusable:
// the browser would try to create that many Leaflet markers and freeze. This is the editable budget.
const MANUAL_MAX_VERTICES = 60;

// Reduce a [lng,lat] ring to at most `target` vertices by raising the Douglas–Peucker tolerance until
// it fits (binary search on tolerance in metres). Rings already within budget are returned untouched
// so a small parcel keeps its exact corners. Returns a ring (open — no closing dup); on any failure
// returns the input unchanged so manual mode still gets *something* to edit.
function simplifyRingToVertexTarget(ring, target = MANUAL_MAX_VERTICES) {
    if (!Array.isArray(ring) || ring.length <= target) return ring;
    try {
        const closed = ring.slice();
        const f = closed[0], l = closed[closed.length - 1];
        if (!l || f[0] !== l[0] || f[1] !== l[1]) closed.push([f[0], f[1]]);
        const feature = { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [closed] } };

        let best = null;
        let lo = 0.25, hi = 50; // metres
        for (let i = 0; i < 18; i++) {
            const mid = (lo + hi) / 2;
            let simplified;
            try {
                simplified = turf.simplify(feature, { tolerance: mid / 111320, highQuality: false, mutate: false });
            } catch (_) { break; }
            const coords = simplified && simplified.geometry && simplified.geometry.coordinates[0];
            const n = Array.isArray(coords) ? coords.length : Infinity;
            if (n > target) {
                lo = mid; // still too many → simplify harder
            } else {
                best = coords;
                hi = mid; // fits → try to keep more detail
            }
        }
        if (Array.isArray(best) && best.length >= 4) {
            const out = best.map(c => [c[0], c[1]]);
            const of = out[0], ol = out[out.length - 1];
            if (ol && of[0] === ol[0] && of[1] === ol[1]) out.pop(); // drop closing dup
            return out;
        }
    } catch (err) {
        console.warn('Ring simplification to vertex target failed', err);
    }
    return ring;
}

// Resize a positions array (fractions 0..1 along the ring) to `count`, preserving existing entries:
// remove from the end when shrinking, and when growing insert each new one at the middle of the
// currently-largest free span so additions spread out. Used to keep gap/wing placement in sync with
// the count sliders while never discarding positions the user has dragged.
function syncPositions(...args) { return window.BuildingRuleGeometry.syncPositions(...args); }

// Union N rectangular wings (protrusions) onto the building, each extending inward toward the
// courtyard. Wing bases sit at `positions` (fractions 0..1 along the outer ring, draggable), point
// toward the block centroid, and are capped so they never cross the opposite parcel border. Wings may
// overlap the building and each other; the result is unioned into a single footprint.
function addWingsToBuilding(...args) { return window.BuildingRuleGeometry.addWingsToBuilding(...args); }

function generateBuildingInModal() {
    setBlockifyFitWarning(false);
    setBlockifyOutsideWarning([]);
    // Existing-buildings mode derives geometry from fetched footprints, not the sliders.
    if (blockifyMode === 'existing') { generateExistingBuildingsInModal(); return; }
    // In manual mode the outline is user-edited, not slider-derived — route to the manual builder.
    if (blockifyMode === 'manual') { generateManualBuilding(); return; }
    const block = getActiveBlockifyBlock();
    if (!block || !Array.isArray(block.parcels) || block.parcels.length === 0) {
        return;
    }

    // Update info text to show generating status
    setBlockifyInfo('blockify.modal.generating', 'Generating building...');

    try {
        // Clear previous debug overlays
        if (blockifyDebugLayer && blockifyMap) {
            blockifyMap.removeLayer(blockifyDebugLayer);
            blockifyDebugLayer = null;
        }
        // Create a superparcel by merging all parcels in the block (robust)
        console.log(`Creating superparcel from ${block.parcels.length} parcels`);
        const parcelFeatures = blockifyFeaturesForBlock(block);
        // The authored site remains the design boundary after it has been cut into child plots.
        // Keep those plots as the owner/constraint inputs below, but don't silently shrink a
        // copied site's building rule to the union of its produced children.
        let superparcel = blockifyGenerationSite || blockifyAuthoredSite || robustUnion(parcelFeatures);

        if (!superparcel) {
            throw new Error('Failed to create superparcel');
        }

        // Sanitize the superparcel
        superparcel = sanitizePolygonFeature(superparcel) || superparcel;
        superparcel = toSingleLargestPolygon(superparcel) || superparcel;
        if (!superparcel || !superparcel.geometry) {
            throw new Error('Failed to process superparcel');
        }
        // Keep the exact parcel outline to clip the building against — no edge should ever end up
        // outside the parcel (whether from simplification chords or, in manual mode, dragging a vertex
        // out). Remembered on the module so the manual builder can reuse it.
        const originalSuperparcel = superparcel;
        lastSuperparcel = originalSuperparcel;

        // Calculate the maximum possible setback
        const area = turf.area(superparcel);
        let perimeter = turf.length(superparcel);
        const maxSetback = Math.sqrt(area / Math.PI) * 0.5; // Use 50% of the radius as max setback

        // Validate and adjust setback if needed
        let SETBACK = currentSetback;
        if (SETBACK > maxSetback) {
            setBlockifyFitWarning(true);
            SETBACK = maxSetback;
            // Update the slider and display value
            const setbackSlider = document.getElementById('setback-slider');
            if (setbackSlider) {
                setbackSlider.value = SETBACK;
                document.getElementById('setback-value').textContent = CbFormat.formatNumber(SETBACK, { maxFractionDigits: 1, minFractionDigits: 1 });
                currentSetback = SETBACK;
            }
        }

        // The outline itself — setback ring, simplified, clipped, inset to a courtyard — is
        // blockRingOutline(), so the batch that puts an urban rule on every empty block runs the
        // same generator this modal does instead of a second implementation of it.
        const ring = blockRingOutline(superparcel, originalSuperparcel, {
            setback: SETBACK,
            width: currentBuildingWidth,
            simplifyM: currentSimplifyM
        }, {
            onNarrowEdge: (inc) => {
                const debugMode = document.getElementById('debugModeCheckbox');
                if (!debugMode || !debugMode.checked || !inc.minEdgePair) return;
                try {
                    const a = [inc.minEdgePair[0][1], inc.minEdgePair[0][0]];
                    const b = [inc.minEdgePair[1][1], inc.minEdgePair[1][0]];
                    blockifyDebugLayer = L.featureGroup().addTo(blockifyMap);
                    L.polyline([a, b], { pane: blockifyModal?.pane, color: '#ff0000', weight: 5, opacity: 0.8 }).addTo(blockifyDebugLayer)
                        .bindTooltip(`Narrow edge: ${(inc.minEdgeValue || 0).toFixed(2)} m`, { permanent: false });
                } catch (_) { }
            }
        });
        if (!ring) {
            const error = new Error('Failed to create outer building polygon');
            error.code = 'block-site-too-small';
            throw error;
        }
        const outerBuilding = ring.outer;
        const innerBuilding = ring.inner;
        const currentWidth = ring.widthAchieved;
        const minSideLength = ring.minSideLength;
        if (!innerBuilding || currentWidth < currentBuildingWidth - 0.01) setBlockifyFitWarning(true);

        if (!innerBuilding) {
            // Fallback: produce a solid building (no courtyard) rather than failing
            console.warn('Inner courtyard collapsed; producing solid building polygon');
            const solidFeature = toSingleLargestPolygon(outerBuilding) || outerBuilding;
            const outerCoordsOnly = solidFeature.geometry.coordinates[0];
            const buildingFeature = {
                type: 'Feature',
                properties: {
                    type: 'proposedBuilding',
                    width: 0,
                    setback: SETBACK,
                    chamfer: Number(currentChamferM) || 0,
                    simplify: currentSimplifyM,
                    block: getBlockifyDisplayName(),
                    minSideLength: 0,
                    height: (Number(currentBuildingHeight) || DEFAULT_BUILDING_HEIGHT),
                    numGaps: 0,
                    gapWidth: 0,
                    note: 'Inner courtyard omitted due to narrow geometry'
                },
                geometry: {
                    type: 'Polygon',
                    coordinates: [outerCoordsOnly]
                }
            };
            const chamfered = applySelectiveChamferToFeature(buildingFeature, Number(currentChamferM) || 0, CHAMFER_MAX_INTERNAL_ANGLE_DEG);
            generatedBuildingFeature = chamfered;
            displayBuildingInModal(chamfered);
            clearGapWingHandles(); // solid fallback: no courtyard, so no gap/wing handles
            setBlockifyInfo(
                'blockify.modal.messages.generatedSolidNoCourtyard',
                'Building generated (solid; setback: {{setback}}m). Courtyard omitted because inner offset split or produced edges < 2.0 m. Try decreasing width.',
                { setback: CbFormat.formatNumber(SETBACK, { maxFractionDigits: 1, minFractionDigits: 1 }) }
            );
            const doneButton = document.getElementById('btn-blockify-done');
            if (doneButton) doneButton.disabled = false;
            return;
        }

        // If we had to reduce the width significantly, show a warning
        if (currentWidth < currentBuildingWidth * 0.5) {
            console.warn(`Building width was reduced from ${currentBuildingWidth}m to ${currentWidth}m to maintain minimum side length of 2m`);
        }

        // Get gap parameters
        const gapsSlider = document.getElementById('gaps-slider');
        const gapWidthSlider = document.getElementById('gap-width-slider');
        const numGaps = gapsSlider ? parseInt(gapsSlider.value) : 0;
        const gapWidth = currentGapWidth; // in meters
        // Keep rings explicitly closed for distance math
        const ensureClosedRing = (coords = []) => {
            if (!Array.isArray(coords) || coords.length === 0) return [];
            const first = coords[0];
            const last = coords[coords.length - 1];
            if (!last || first[0] !== last[0] || first[1] !== last[1]) {
                return coords.concat([first]);
            }
            return coords.slice();
        };

        const outerCoords = ensureClosedRing(outerBuilding.geometry.coordinates[0]);
        const innerCoords = ensureClosedRing(innerBuilding.geometry.coordinates[0]).reverse();
        lastOuterRing = outerCoords; // remembered so the draggable gap/wing handles project onto it
        let buildingFeature;

        // Start with the closed ring polygon (outer with inner hole)
        const closedRingFeature = {
            type: 'Feature',
            properties: {},
            geometry: {
                type: 'Polygon',
                coordinates: [outerCoords, innerCoords]
            }
        };

        const wingsSlider = document.getElementById('wings-slider');
        const wingLengthSlider = document.getElementById('wing-length-slider');
        const numWings = wingsSlider ? parseInt(wingsSlider.value) : 0;
        const wingLength = currentWingLength;
        gapPositions = syncPositions(gapPositions, numGaps); wingPositions = syncPositions(wingPositions, numWings);
        buildingFeature = window.BuildingRuleGeometry.blockMassingFromRing(ring, superparcel, {
            width: currentWidth, setback: SETBACK, chamferM: Number(currentChamferM) || 0, simplifyM: currentSimplifyM,
            height: Number(currentBuildingHeight) || DEFAULT_BUILDING_HEIGHT, blockName: getBlockifyDisplayName(),
            gapPositions, gapWidthM: gapWidth, wingPositions, wingLengthM: wingLength
        });
        generatedBuildingFeature = buildingFeature;
        const actualOuterRing = blockifyOuterRing(buildingFeature);
        if (actualOuterRing?.length) lastOuterRing = [...actualOuterRing, actualOuterRing[0].slice()];
        displayBuildingInModal(buildingFeature);
        renderGapWingHandles();

        // Update the sliders to reflect the actual values used
        const setbackSlider = document.getElementById('setback-slider');
        const widthSlider = document.getElementById('width-slider');

        if (setbackSlider) {
            // Only update if the value is different to avoid triggering another regeneration
            if (Math.abs(parseFloat(setbackSlider.value) - SETBACK) > 0.01) {
                // Temporarily remove the event listener
                const oldSetbackListener = setbackSlider.onchange;
                setbackSlider.onchange = null;

                setbackSlider.value = SETBACK;
                document.getElementById('setback-value').textContent = CbFormat.formatNumber(SETBACK, { maxFractionDigits: 1, minFractionDigits: 1 });
                currentSetback = SETBACK;

                // Restore the event listener
                setTimeout(() => {
                    setbackSlider.onchange = oldSetbackListener;
                }, 10);
            }
        }

        if (widthSlider) {
            // Only update if the value is different to avoid triggering another regeneration
            if (Math.abs(parseFloat(widthSlider.value) - currentWidth) > 0.01) {
                // Temporarily remove the event listener
                const oldWidthListener = widthSlider.onchange;
                widthSlider.onchange = null;

                widthSlider.value = currentWidth;
                document.getElementById('width-value').textContent = CbFormat.formatNumber(currentWidth, { maxFractionDigits: 1, minFractionDigits: 1 });
                currentBuildingWidth = currentWidth;

                // Restore the event listener
                setTimeout(() => {
                    widthSlider.onchange = oldWidthListener;
                }, 10);
            }
        }

        // Update the info text — but never over the left-out notice.
        //
        // displayBuildingInModal has just run reportBlockLeftOut, which says how many parcels the
        // block leaves out. Echoing the slider values on top of that
        // threw the left-out count away every time, which is a large part of why a block could apply
        // to four of its seven parcels with nothing on screen saying so.
        if (!blockMassingPieces.length) {
            setBlockifyInfo(
                'blockify.modal.messages.generatedSummary',
                'Building generated (width: {{width}}m, height: {{height}}m, setback: {{setback}}m)',
                {
                    width: CbFormat.formatNumber(currentWidth, { maxFractionDigits: 1, minFractionDigits: 1 }),
                    height: CbFormat.formatNumber(Number(currentBuildingHeight) || DEFAULT_BUILDING_HEIGHT, { maxFractionDigits: 1, minFractionDigits: 1 }),
                    setback: CbFormat.formatNumber(SETBACK, { maxFractionDigits: 1, minFractionDigits: 1 })
                }
            );
        }

        // Enable the Done button
        const doneButton = document.getElementById('btn-blockify-done');
        if (doneButton) {
            doneButton.disabled = blockMassingPieces.length === 0;
        }

    } catch (error) {
        reportBlockifyGenerationError(error);
    }
}

// Initial site construction and later regeneration share the same visible, recoverable failure.
function reportBlockifyGenerationError(error) {
    console.error(`[${new Date().toISOString()}] Error creating building block:`, error);
    if (error.code === 'block-site-too-small') setBlockifyFitWarning(true);
    setBlockifyInfo(
        error.code === 'block-site-too-small' ? null : 'blockify.modal.messages.errorWithMessage',
        error.code === 'block-site-too-small' ? '' : 'Error: {{message}}',
        { message: error && error.message ? error.message : '' }
    );

    // Only show error popup for algorithmic failures, not for slider validation
    if (!error.message.includes('Failed to create outer building polygon')) {
        showErrorPopup(translateBuildingText(
            'blockify.modal.messages.creationFailed',
            'Building block creation failed -- perhaps the parcel is too complex. Consider breaking it up with roads or try a different blockification algorithm.'
        ));
    }

    // Disable create proposal button if there was an error
    const doneButton = document.getElementById('btn-blockify-done');
    if (doneButton) {
        doneButton.disabled = true;
    }
}

function autosaveBlockifyDraft(featuresOverride = null, surroundings = undefined) {
    const activeDraft = typeof window !== 'undefined' ? window.getActiveProposalDesignDraft?.() : null;
    const block = getActiveBlockifyBlock();
    // Same shape as Done (saveBlockifyDesignForProposal): the block cut into one building per
    // parcel, with the authored block-wide massing alongside.
    const features = blockifyMode === 'existing'
        ? (Array.isArray(featuresOverride) ? featuresOverride.filter(Boolean)
            : (featuresOverride ? [featuresOverride] : (generatedBuildingFeatures?.length ? generatedBuildingFeatures : [])))
        : (Array.isArray(featuresOverride) ? featuresOverride.filter(Boolean) : blockMassingPieces);
    const { buildings, ruleMassing } = blockifyMode !== 'existing' && generatedBuildingFeature?.geometry
        ? window.UrbanRuleVariation.ruleDesignGeometry(generatedBuildingFeature, features, currentBlockRule(), blockVariationSeed, { turf })
        : { buildings: JSON.parse(JSON.stringify(features)), ruleMassing: null };
    if (!activeDraft || !['buildings', 'row', 'parcelBased', 'single'].includes(activeDraft.adapterKey || activeDraft.goal)
        || !features.length || !block?.parcels?.length
        || typeof window.syncActiveProposalDraftFromEditor !== 'function') return;
    const parcelIds = [];
    const parentDetails = [];
    if (!block.syntheticSite) block.parcels.forEach(parcel => {
        const feature = blockifyFeatureForParcel(parcel);
        const props = feature?.properties;
        const parcelId = blockifyParcelId(parcel);
        if (!parcelId) return;
        const id = String(parcelId);
        parcelIds.push(id);
        parentDetails.push({ id, number: String(props?.BROJ_CESTICE || id) });
    });
    const algorithmSelect = document.getElementById('algorithm-select');
    const parameters = blockifyMode === 'existing'
        ? window.RaisedExistingBuildings.parameters(currentExistingSettings())
        : {
            mode: blockifyMode,
            typology: 'block',
            simplify: Number(currentSimplifyM),
            gaps: JSON.parse(JSON.stringify(gapPositions || [])),
            gapWidth: currentGapWidth, wingLength: currentWingLength,
            wings: JSON.parse(JSON.stringify(wingPositions || [])),
            manualOuterRing: blockifyMode === 'manual' && Array.isArray(manualOuterRing)
                ? manualOuterRing.map(coordinate => [coordinate[0], coordinate[1]])
                : null,
            width: Number(currentBuildingWidth),
            height: Number(currentBuildingHeight),
            setback: Number(currentSetback),
            chamfer: Number(currentChamferM),
            algorithm: algorithmSelect?.value || null
        };
    window.syncActiveProposalDraftFromEditor('building', {
        parcelIds,
        parentDetails,
        blockName: getBlockifyDisplayName(),
        parameters,
        buildingFeature: buildings[0] || null,
        buildings,
        ...(ruleMassing ? { ruleMassing } : {}),
        surroundings: surroundings === undefined ? blockifySurroundings?.surface() || null : surroundings,
        // A Block stays on its parcels (proposals/freeform-conversion.js): never a free placement.
        placement: { free: false, site: blockifyClone(blockifyDesignBoundary()) }
    }, { coalesceKey: 'blockify-live' });
}

// Function to display the building in the modal map
// The rule the block sliders currently describe. Heights are metres — the block editor's own
// parameter — and the build-out varies in whole storeys within them.
function currentBlockRule() {
    const params = {
        typology: 'block',
        kind: blockRuleKind,
        maxHeightM: Number(currentBuildingHeight) || DEFAULT_BUILDING_HEIGHT,
        minHeightM: blockMinHeightM,
        minDepthM: blockMinDepthM,
        floorHeightM: DEFAULT_FLOOR_HEIGHT_M,
        minPlotAreaM2: blockMinPlotAreaM2,
        ...blockRuleExtras
    };
    return window.UrbanRuleVariation.normalizeBlockRule(params);
}

function blockParcelsForSplit() {
    const block = getActiveBlockifyBlock();
    if (!block || !Array.isArray(block.parcels)) return [];
    return block.parcels.map((parcel, index) => {
        const feature = blockifyFeatureForParcel(parcel);
        const parcelId = blockifyParcelId(parcel) || `parcel-${index}`;
        return { feature, parcelId };
    }).filter(entry => entry.feature && entry.feature.geometry);
}

// Cut the finished massing into per-parcel buildings and derive the example built under it. Every
// mode funnels through here, so gaps, wings, chamfer, manual outlines and imported shapes are all
// split the same way without the generator upstream knowing anything about it.
function rebuildBlockPieces(massingFeature) {
    const parcels = blockParcelsForSplit();
    if (!massingFeature || !parcels.length) {
        blockMassingPieces = [];
        blockBuildOut = [];
        blockExcludedParcels = [];
        return;
    }
    const deps = { turf, largestPolygon: toSingleLargestPolygon };
    const split = window.UrbanRuleVariation.splitMassingByParcels(
        massingFeature, parcels, currentBlockRule(), blockVariationSeed, deps);
    blockMassingPieces = split.pieces;
    blockExcludedParcels = split.excluded;
    blockBuildOut = blockMassingPieces.map(piece => window.UrbanRuleVariation.realizeFeature(piece, deps));
}

// Height-only edits move a slider, not the footprint, so re-cutting every parcel would be wasted
// geometry on every input event. Restamp the height and re-derive instead.
function refreshBlockPieceHeights() {
    const rule = currentBlockRule();
    const deps = { turf };
    blockMassingPieces.forEach(piece => {
        piece.properties.height = rule.maxHeightM;
        piece.properties.urbanRule = rule;
    });
    blockBuildOut = blockMassingPieces.map(piece => window.UrbanRuleVariation.realizeFeature(piece, deps));
    refreshBlockifyDensityStats(blockMassingPieces);
}

function publishBlockifyPreview({ exampleBuildings = [], envelopes = [], excluded = [], keepSurroundings = false } = {}) {
    if (!blockifyModal) return;
    blockifyModal.setPreview({
        surroundings: keepSurroundings ? blockifyModal.preview.surroundings : blockifySurroundings?.refresh() || null,
        draftPreview: {
            kind: 'buildings',
            features: (Array.isArray(exampleBuildings) ? exampleBuildings : []).filter(feature => feature?.geometry)
        },
        boundary: blockifyDesignBoundary()?.geometry ? blockifyDesignBoundary() : null,
        envelopes: blockRuleKind === 'exact' ? [] : (Array.isArray(envelopes) ? envelopes : []).filter(feature => feature?.geometry),
        excluded: (Array.isArray(excluded) ? excluded : []).filter(feature => feature?.geometry)
    });
}

function displayBuildingInModal(buildingFeature) {
    existingPreview = null;
    [blockifyBuildingLayer, blockifyPieceLayers, blockifyExcludedLayers].forEach(entry => {
        (Array.isArray(entry) ? entry : [entry]).forEach(layer => {
            if (layer && blockifyMap) { try { blockifyMap.removeLayer(layer); } catch (_) { } }
        });
    });
    blockifyBuildingLayer = null;
    blockifyPieceLayers = [];
    blockifyExcludedLayers = [];

    if (!buildingFeature) {
        refreshBlockifyDensityStats([]);
        publishBlockifyPreview({ exampleBuildings: [], envelopes: [], excluded: [] });
        return;
    }
    if (buildingFeature.geometry.type === 'MultiLineString' || buildingFeature.geometry.type === 'MultiPolygon' || buildingFeature.geometry.type === 'Polygon') {
        rebuildBlockPieces(buildingFeature);

        // The massing outline stays as the block's overall shape; the per-parcel buildings are
        // drawn inside it so the ownership fabric is visible while the outline is being edited.
        blockifyBuildingLayer = L.geoJSON(buildingFeature, {
            pane: blockifyModal?.pane,
            style: { color: '#007bff', weight: 4, opacity: 1, fillOpacity: blockMassingPieces.length ? 0 : 0.2 },
            onEachFeature: (_feature, layer) => { layer.on('mousedown', startBlockifyMassMove); layer.on('touchstart', startBlockifyMassMove); }
        }).addTo(blockifyMap);

        blockMassingPieces.forEach(piece => {
            const color = piece.properties?.color || '#8899aa';
            const compelled = piece.properties?.minFootprint;
            // What the rule COMPELS is drawn solid; what it merely permits is drawn lighter. Two
            // tones, so the mandatory building line is visible as a line and not just a number.
            const layer = L.geoJSON(piece, {
                pane: blockifyModal?.pane,
                style: { fillColor: color, fillOpacity: compelled ? 0.35 : 0.75, color: '#33465c', weight: 1 },
                onEachFeature: (_feature, item) => { item.on('mousedown', startBlockifyMassMove); item.on('touchstart', startBlockifyMassMove); }
            }).addTo(blockifyMap);
            const height = piece.properties?.height || 0;
            layer.bindTooltip(`${piece.properties?.parcelId}: ${CbFormat.formatLength(height)}`, { direction: 'center' });
            blockifyPieceLayers.push(layer);

            if (compelled) {
                blockifyPieceLayers.push(L.geoJSON({ type: 'Feature', properties: {}, geometry: compelled }, {
                    pane: blockifyModal?.pane,
                    style: { fillColor: color, fillOpacity: 0.85, color: '#1b2a3a', weight: 1.5 }
                }).addTo(blockifyMap));
            }
        });

        // EVERY parcel the rule leaves out is drawn, 'no-massing-here' included. Hiding that one is
        // what made an applied block look like it had skipped parcels at random: a plot the ring
        // never reaches gets no building, and the editor showed nothing to say so.
        //
        // The block's own outline continues across it, dashed. A left-out plot is not a hole in the
        // block and not an error — it is a plot that cannot carry a building AS IT STANDS, and the
        // dashed shape is what it would carry once it is merged with a neighbour or bought. Drawing
        // only the hatched plot said "something went wrong here"; drawing the shape says "here is
        // what this is worth, and why you cannot have it yet".
        blockExcludedParcels.forEach(entry => {
            if (!entry || !entry.feature) return;
            const layer = L.geoJSON(entry.feature, {
                pane: blockifyModal?.pane,
                style: { fillColor: '#b0453a', fillOpacity: 0.16, color: '#b0453a', weight: 1.5, dashArray: '2, 5' }
            }).addTo(blockifyMap);
            layer.bindTooltip(blockExclusionReason(entry.status), { direction: 'center' });
            blockifyExcludedLayers.push(layer);

            if (!entry.wouldBe) return;
            const ghost = L.geoJSON({ type: 'Feature', properties: {}, geometry: entry.wouldBe }, {
                pane: blockifyModal?.pane,
                style: { fillColor: '#8a8f98', fillOpacity: 0.28, color: '#4b5563', weight: 2, dashArray: '6, 4' }
            }).addTo(blockifyMap);
            ghost.bindTooltip(blockExclusionReason(entry.status), { direction: 'center' });
            blockifyExcludedLayers.push(ghost);
        });

        publishBlockifyPreview({
            exampleBuildings: blockBuildOut,
            envelopes: blockMassingPieces,
            excluded: blockExcludedParcels.map(entry => entry?.feature).filter(feature => feature?.geometry)
        });
        reportBlockLeftOut();
        refreshBlockifyDensityStats(blockMassingPieces.length ? blockMassingPieces : [buildingFeature]);
        autosaveBlockifyDraft();
    }

// The footer says only what needs attention: the plots the rule leaves out (hatched on the map),
// never a running total of buildings and floor area. Empty when every plot builds. A block applied
// to four of its seven parcels must still say which three got nothing.
function reportBlockLeftOut() {
    const excluded = blockExcludedParcels.length;
    if (!blockMassingPieces.length && excluded) {
        setBlockifyFitWarning(true);
        setBlockifyInfo('blockify.modal.messages.rangeNoneExcluded', 'No buildings · {{excluded}}', { excluded: blockParcelsLeftOutPhrase(excluded) });
    } else if (excluded) {
        setBlockifyInfo('blockify.modal.messages.parcelsLeftOut', '{{count}} parcels left out', { count: excluded });
    } else {
        setBlockifyInfo(null, '');
    }
}
}

// A minimum only exists for the between-a-minimum-and-this rule, and it can never outrun the
// ceiling it sits under.
function syncBlockMinHeightSlider() {
    const group = document.getElementById('blockify-minheight-group');
    if (group) group.style.display = blockRuleKind === 'range' ? '' : 'none';
    // Under "exactly this height" every building is the full envelope, so there is no variation to
    // roll — hide the button rather than leave a control that provably does nothing.
    const regenerate = document.getElementById('btn-blockify-regenerate');
    if (regenerate) regenerate.hidden = blockRuleKind === 'exact';
    const depthGroup = document.getElementById('blockify-mindepth-group');
    if (depthGroup) depthGroup.style.display = blockRuleKind === 'range' ? '' : 'none';
    const depthSlider = document.getElementById('blockify-mindepth-slider');
    if (depthSlider) {
        // Compelling more depth than the block is deep would just compel the whole block, so the
        // slider stops at the building's own depth.
        const deepest = Number(currentBuildingWidth) || DEFAULT_BUILDING_WIDTH;
        depthSlider.max = String(deepest);
        if (blockMinDepthM > deepest) blockMinDepthM = deepest;
        depthSlider.value = String(blockMinDepthM);
        const depthLabel = document.getElementById('blockify-mindepth-value');
        if (depthLabel) depthLabel.textContent = CbFormat.formatNumber(blockMinDepthM, { maxFractionDigits: 1, minFractionDigits: 1 });
    }
    const slider = document.getElementById('blockify-minheight-slider');
    if (!slider) return;
    const ceiling = Number(currentBuildingHeight) || DEFAULT_BUILDING_HEIGHT;
    slider.max = String(blockFloors(ceiling));
    if (blockMinHeightM > ceiling) blockMinHeightM = ceiling;
    slider.value = String(blockFloors(blockMinHeightM));
    const label = document.getElementById('blockify-minheight-value');
    if (label) label.textContent = blockFloorsLabel(blockMinHeightM);
}

// The rule is stored in metres (UrbanRuleVariation.normalizeBlockRule); the controls count whole
// storeys of DEFAULT_FLOOR_HEIGHT_M, as plans state heights, and show the metres beside them.
function blockFloors(heightM) {
    return Math.max(0, Math.round((Number(heightM) || 0) / DEFAULT_FLOOR_HEIGHT_M));
}

function blockFloorsLabel(heightM) {
    const metres = Number(heightM) || 0;
    return metres > 0 ? `${blockFloors(metres)} (${CbFormat.formatLength(metres)})` : '0';
}

function blockExclusionReason(status) {
    if (status === 'below-min-plot') {
        return translateBuildingText('blockify.modal.messages.excludedBelowMinPlot',
            'Smaller than the minimum plot size — it has to be merged with a neighbour before anything can be built here.');
    }
    if (status === 'no-massing-here') {
        return translateBuildingText('blockify.modal.messages.excludedNoMassing',
            'The building does not reach this plot — the setback, or the shape of the block, leaves it outside. Nothing is built here.');
    }
    return translateBuildingText('blockify.modal.messages.excludedSliver',
        'Only a splinter of the block falls on this plot — too small to be a building.');
}

// Draw a draggable handle on the modal map at each gap/wing position. Dragging one snaps it back onto
// the outer ring, updates its fraction (0..1 along the ring), and regenerates the block.
function clearGapWingHandles() {
    if (blockifyPolygonEditor) {
        try { blockifyPolygonEditor.destroy(); } catch (_) { }
        blockifyPolygonEditor = null;
    }
    if (blockifyHandleLayer && blockifyMap) {
        try { blockifyMap.removeLayer(blockifyHandleLayer); } catch (_) { }
    }
    blockifyHandleLayer = null;
}

function renderGapWingHandles() {
    clearGapWingHandles();
    if (!blockifyMap || typeof turf === 'undefined') return;
    if (!Array.isArray(lastOuterRing) || lastOuterRing.length < 2) return;
    if (!gapPositions.length && !wingPositions.length) return;

    let ringLine, ringLenM;
    try {
        ringLine = turf.lineString(lastOuterRing);
        ringLenM = turf.length(ringLine, { units: 'meters' });
    } catch (_) { return; }
    if (!(ringLenM > 0)) return;

    blockifyHandleLayer = L.layerGroup().addTo(blockifyMap);

    const addHandle = (posArray, idx, kind) => {
        const frac = (((posArray[idx] % 1) + 1) % 1);
        let coord;
        try { coord = turf.along(ringLine, frac * ringLenM, { units: 'meters' }).geometry.coordinates; }
        catch (_) { return; }
        const marker = L.marker([coord[1], coord[0]], {
            pane: blockifyModal?.handlePane,
            draggable: true,
            title: kind === 'gap'
                ? translateBuildingText('blockify.modal.handles.gap', 'Drag to move gap')
                : translateBuildingText('blockify.modal.handles.wing', 'Drag to move wing'),
            icon: L.divIcon({
                className: `blockify-handle blockify-handle--${kind}`,
                html: '<span></span>',
                iconSize: [18, 18],
                iconAnchor: [9, 9]
            })
        });
        let beforeDrag = null;
        marker.on('dragstart', () => { beforeDrag = posArray[idx]; blockifyHistory?.record?.(); });
        marker.on('dragend', () => {
            try {
                const ll = marker.getLatLng();
                const snapped = turf.nearestPointOnLine(ringLine, turf.point([ll.lng, ll.lat]), { units: 'meters' });
                const loc = snapped && snapped.properties ? snapped.properties.location : null;
                if (Number.isFinite(loc) && ringLenM > 0) {
                    posArray[idx] = (((loc / ringLenM) % 1) + 1) % 1;
                }
            } catch (_) { }
            if (beforeDrag === posArray[idx]) blockifyHistory?.discardLast?.();
            beforeDrag = null;
            generateBuildingInModal();
        });
        marker.addTo(blockifyHandleLayer);
    };

    for (let i = 0; i < gapPositions.length; i++) addHandle(gapPositions, i, 'gap');
    for (let i = 0; i < wingPositions.length; i++) addHandle(wingPositions, i, 'wing');
}

// --- Manual (freeform) footprint mode ---

const FOOTPRINT_SLIDER_IDS = ['setback-slider', 'chamfer-slider', 'simplify-slider', 'width-slider', 'gaps-slider', 'gap-width-slider', 'wings-slider', 'wing-length-slider'];

function setFootprintSlidersEnabled(enabled) {
    FOOTPRINT_SLIDER_IDS.forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.disabled = !enabled;
    });
}

function updateManualToggleLabel() {
    const btn = document.getElementById('blockify-manual-toggle');
    if (!btn) return;
    // Manual mode is a toggle that is on: the pressed look comes from aria-pressed (primitives.css).
    const manual = blockifyMode === 'manual';
    const key = manual ? 'blockify.modal.manual.back' : 'blockify.modal.manual.edit';
    btn.setAttribute('data-i18n-key', key);
    btn.textContent = manual
        ? translateBuildingText(key, 'Discard manual shape and return to generated geometry')
        : translateBuildingText(key, 'Edit shape manually');
    btn.setAttribute('aria-pressed', manual ? 'true' : 'false');
}

function enterManualMode() {
    const currentRing = blockifyOuterRing(generatedBuildingFeature);
    if (!Array.isArray(currentRing) || currentRing.length < 3) {
        showBuildingAlert('blockify.modal.manual.needShape', 'Generate a shape with the sliders first, then edit it manually.');
        return;
    }
    blockifyHistory?.record?.();
    blockifyMode = 'manual';
    blockifyPendingVertexActionIndex = null;
    // Seed the editable ring from the last clean outer ring (drop the closing duplicate vertex).
    const ring = currentRing.slice();
    if (ring.length >= 2) {
        const f = ring[0], l = ring[ring.length - 1];
        if (l && f[0] === l[0] && f[1] === l[1]) ring.pop();
    }
    // Cap the handle count: a large block's outline carries tens of thousands of vertices, which would
    // make manual mode drop that many draggable markers (a tab-freezing amount) and leaves nothing a
    // person could actually drag. Simplify to an editable budget first.
    const rawVertices = ring.length;
    manualOuterRing = simplifyRingToVertexTarget(ring.map(c => [c[0], c[1]]));
    manualBuildSucceeded = false;
    setFootprintSlidersEnabled(false);
    updateManualToggleLabel();
    if (rawVertices > manualOuterRing.length) {
        setBlockifyInfo('blockify.modal.manual.hintSimplified',
            'Manual mode: outline simplified to {{count}} draggable points. Drag a point to reshape, click an edge to add one, or select a point and use the trash button or Delete/Backspace to remove it. Height stays adjustable.',
            { count: manualOuterRing.length });
    } else {
        setBlockifyInfo('blockify.modal.manual.hint', 'Manual mode: drag a vertex to reshape, click an edge to add one, or select a vertex and use the trash button or Delete/Backspace to remove it. Height stays adjustable.');
    }
    generateManualBuilding();
}

async function exitToParametricMode() {
    const question = translateBuildingText('blockify.modal.manual.confirmReset', 'Discard manual edits and go back to the sliders?');
    // The app's own confirm (js/ui/dialogs.js); throwing the edits away is the destructive answer.
    const proceed = await window.CbDialog.confirm(question, {
        destructive: true,
        okText: translateBuildingText('proposalDrafts.discardDesign.confirm', 'Discard')
    });
    if (!proceed) return;
    blockifyHistory?.record?.();
    blockifyMode = 'parametric';
    blockifyPendingVertexActionIndex = null;
    manualOuterRing = [];
    setFootprintSlidersEnabled(true);
    updateManualToggleLabel();
    generateBuildingInModal();
}

// --- "Based on existing buildings" mode ---
// The proposal is derived from the existing footprints on the selected parcels under one of two
// exclusive rules (see proposedHeightForFootprint): 'exact' extrudes every footprint to the
// proposed height, 'additional' adds floors on top of each building's current height. Each
// building becomes its own Feature with its own properties.height, so a proposal is naturally
// multiple 3D objects.

// Union of ALL block parcels as the footprint query area. Deliberately not lastSuperparcel —
// that one is reduced to the single largest polygon for ring generation, which would drop
// buildings on disjoint parcels.
function getBlockQueryGeometry() {
    if (blockifyAuthoredSite?.geometry) return blockifyAuthoredSite.geometry;
    const block = getActiveBlockifyBlock();
    if (!block || !Array.isArray(block.parcels) || !block.parcels.length) return null;
    try {
        const union = robustUnion(blockifyFeaturesForBlock(block));
        return union && union.geometry ? union.geometry : null;
    } catch (_) { return null; }
}

// Fetch the block's existing footprints once per modal open: the buildings the city's sources show
// (the map's own cells, demolition-index.js stockUnder) at least half inside the block, so neighbours
// merely touching its boundary are not swept into "raise all existing buildings". Resolves to the
// (possibly empty) footprint array, each entry { id, geometry, height_m, floors }. A building's height
// is the one the city's building facts give it (buildings/building-fact-sources.js: the first of the
// city's sources that states one), as every rule result reads existing heights (docs/building-facts.md).
function ensureExistingFootprints() {
    if (existingFootprintsPromise) return existingFootprintsPromise;
    const geometry = getBlockQueryGeometry();
    if (!geometry) return Promise.resolve(null);
    existingFootprintsPromise = window.DemolitionIndex.stockUnder([geometry]).then(async features => {
        const footprints = window.RaisedExistingBuildings.footprintsOnSite(features, geometry, turf);
        existingFootprints = await window.BuildingFactSources.withFacts(footprints, { fields: window.RaisedExistingBuildings.FACTS });
        return existingFootprints;
    }).catch(err => {
        existingFootprintsPromise = null; // let the next toggle retry
        throw err;
    });
    return existingFootprintsPromise;
}

function setExistingToggleChecked(checked) {
    const cb = document.getElementById('blockify-existing-toggle');
    if (cb) cb.checked = !!checked;
}

// Swap the sidebar between the freeform sliders and the existing-buildings sliders.
function updateBlockifyModeUI() {
    const existing = blockifyMode === 'existing';
    document.querySelectorAll('#blockify-sidebar .blockify-freeform-only').forEach(el => {
        el.style.display = existing ? 'none' : '';
    });
    document.querySelectorAll('#blockify-sidebar .blockify-existing-only').forEach(el => {
        el.style.display = existing ? '' : 'none';
    });
    // A Growth design has no Block form to switch back to.
    document.querySelectorAll('#blockify-sidebar .blockify-existing-switch').forEach(el => { el.hidden = blockifyGrowthLed; });
    updateAdditionalFloorsAvailability();
    if (existing) {
        // Raised existing buildings are keyed to buildings, not parcels, so there is nothing to
        // cut. Clearing the pieces stops a parametric design's leftovers being saved under them.
        blockMassingPieces = [];
        blockBuildOut = [];
        blockExcludedParcels = [];
    } else {
        // The blanket un-hide above would also reveal the minimum, which belongs to one rule type.
        syncBlockMinHeightSlider();
    }
}

// "Additional floors" only means something when the source data knows current heights (or floor
// counts) — otherwise there is nothing to add to and the slider + its radio stay greyed out.
function updateAdditionalFloorsAvailability() {
    const slider = document.getElementById('additional-floors-slider');
    const radio = document.getElementById('blockify-rule-additional');
    if (!slider) return;
    const known = window.RaisedExistingBuildings.heightsKnown(existingFootprints);
    const available = blockifyMode === 'existing' && known;
    slider.disabled = !available;
    if (radio) radio.disabled = !available;
    // Only buildings that have been read can show that no height is known: while they load, the
    // limit a design was opened with stands.
    if (Array.isArray(existingFootprints) && !available && existingRule === 'added') setExistingRule('total');
}

function setExistingRule(rule) {
    existingRule = rule === 'added' ? 'added' : 'total';
    const radio = document.getElementById(existingRule === 'added' ? 'blockify-rule-additional' : 'blockify-rule-exact');
    if (radio) radio.checked = true;
}

function updateExistingValueLabels() {
    const metres = existingTotalUnit === 'metres';
    const proposedValue = document.getElementById('proposed-height-value');
    if (proposedValue) {
        proposedValue.textContent = metres ? CbFormat.formatLength(currentTotalM)
            : `${currentProposedHeightFloors} (${CbFormat.formatLength(currentProposedHeightFloors * currentFloorHeightM)})`;
    }
    // A total height is set by the storeys slider or, in metres, by the number field.
    const storeysSlider = document.getElementById('proposed-height-slider');
    if (storeysSlider) storeysSlider.hidden = metres;
    const metresField = document.getElementById('total-height-m-field');
    if (metresField) metresField.hidden = !metres;
    const additionalValue = document.getElementById('additional-floors-value');
    if (additionalValue) additionalValue.textContent = String(currentAdditionalFloors);
    const floorHeightValue = document.getElementById('floor-height-value');
    if (floorHeightValue) floorHeightValue.textContent = CbFormat.formatNumber(currentFloorHeightM, { maxFractionDigits: 1, minFractionDigits: 1 });
}

async function enterExistingMode() {
    blockifyMode = 'existing';
    generatedBuildingFeatures = null;
    clearGapWingHandles();
    updateBlockifyModeUI();
    setBlockifyInfo('blockify.modal.existing.loading', 'Loading existing buildings...');

    let footprints = null;
    try {
        footprints = await ensureExistingFootprints();
    } catch (err) {
        console.warn('[Blockify] existing footprints fetch failed:', err);
        exitExistingMode({ infoKey: 'blockify.modal.existing.loadFailed', infoFallback: 'Could not load existing buildings. Try again.' });
        return;
    }
    if (blockifyMode !== 'existing') return; // user toggled away while loading

    if (footprints === null) {
        exitExistingMode({ infoKey: 'blockify.modal.existing.notAvailable', infoFallback: 'Existing building data is not available for this city yet.' });
        return;
    }
    if (!footprints.length) {
        exitExistingMode({ infoKey: 'blockify.modal.existing.noneFound', infoFallback: 'No existing buildings found on the selected parcels.' });
        return;
    }

    renderExistingFootprintsLayer();
    updateAdditionalFloorsAvailability();
    generateExistingBuildingsInModal();
}

// Back to the freeform sliders. `revertInfo` carries the reason when the mode is being reverted
// automatically (unsupported city, no footprints, fetch failure) so the user sees why.
function exitExistingMode(revertInfo = null) {
    cancelExistingBuildingsPreview();
    // A Growth design has no Block to fall back to: it stays open, says why nothing can grow here,
    // and Done waits.
    if (blockifyGrowthLed) {
        generatedBuildingFeatures = null;
        displayBuildingsInModal([]);
        if (revertInfo && revertInfo.infoKey) setBlockifyInfo(revertInfo.infoKey, revertInfo.infoFallback);
        const doneButton = document.getElementById('btn-blockify-done');
        if (doneButton) doneButton.disabled = true;
        return;
    }
    blockifyMode = 'parametric';
    generatedBuildingFeatures = null;
    setExistingToggleChecked(false);
    // Entering existing mode from manual mode leaves manual state behind — always land back on a
    // clean parametric state (sliders live, manual toggle label reset).
    manualOuterRing = [];
    setFootprintSlidersEnabled(true);
    updateManualToggleLabel();
    if (blockifyFootprintLayer && blockifyMap) {
        try { blockifyMap.removeLayer(blockifyFootprintLayer); } catch (_) { }
    }
    blockifyFootprintLayer = null;
    updateBlockifyModeUI();
    generateBuildingInModal();
    if (revertInfo && revertInfo.infoKey) setBlockifyInfo(revertInfo.infoKey, revertInfo.infoFallback);
}

// Grey dashed outlines of all fetched footprints, under the blue proposal shapes — shows what the
// proposal is based on, including buildings left unchanged.
function renderExistingFootprintsLayer() {
    if (!blockifyMap) return;
    if (blockifyFootprintLayer) {
        try { blockifyMap.removeLayer(blockifyFootprintLayer); } catch (_) { }
        blockifyFootprintLayer = null;
    }
    const list = Array.isArray(existingFootprints) ? existingFootprints : [];
    if (!list.length) return;
    blockifyFootprintLayer = L.geoJSON({
        type: 'FeatureCollection',
        features: list.map(f => ({ type: 'Feature', properties: {}, geometry: f.geometry }))
    }, {
        pane: blockifyModal?.pane,
        style: { color: '#555555', weight: 1.5, dashArray: '4 3', fillOpacity: 0.08 },
        interactive: false
    }).addTo(blockifyMap);
}

// The controls of Based on existing buildings, as the shared Growth builder
// (raised-existing-buildings.js) reads them: the limit, the total height in storeys or metres, the
// added storeys, the storey height and the roof.
function currentExistingSettings() {
    return {
        limit: existingRule,
        totalUnit: existingTotalUnit,
        totalStoreys: currentProposedHeightFloors,
        totalM: currentTotalM,
        addedStoreys: currentAdditionalFloors,
        floorHeightM: currentFloorHeightM,
        roof: existingRoof
    };
}

function generateExistingBuildingsInModal() {
    cancelExistingBuildingsPreview();
    if (blockifyMode !== 'existing') return;
    const list = Array.isArray(existingFootprints) ? existingFootprints : [];
    // Each footprint redrawn by the shared builder the MCP Block constructor uses too.
    const features = window.RaisedExistingBuildings.raise(list, currentExistingSettings(), {
        blockName: getBlockifyDisplayName(), reuseGeometry: true
    });

    generatedBuildingFeatures = features;
    generatedBuildingFeature = null;
    // A warning from the parametric sliders says nothing about these buildings.
    setBlockifyFitWarning(false);
    displayBuildingsInModal(features);
    if (!features.length && list.length) {
        // Done waits with nothing drawn: say why, since the buildings are there on the map.
        setBlockifyInfo('blockify.modal.existing.nothingGrows', 'No building here can grow under this limit: each is already this tall, or its height is not known.');
    } else if (existingRule === 'added') {
        setBlockifyInfo('blockify.modal.existing.summary', 'Existing buildings: {{total}} · raising: {{count}}', {
            count: features.length,
            total: list.length,
            existingBuildings: { key: 'blockify.modal.existing.buildingCount', count: list.length }
        });
    } else {
        setBlockifyInfo('blockify.modal.existing.summaryExact', 'Proposed buildings: {{count}} · height: {{height}} m', {
            count: features.length,
            height: CbFormat.formatNumber(window.RaisedExistingBuildings.totalHeightM(currentExistingSettings()), { maxFractionDigits: 1, minFractionDigits: 1 })
        });
    }
    const doneButton = document.getElementById('btn-blockify-done');
    if (doneButton) doneButton.disabled = features.length === 0;
}


// The parts of raised buildings outside the design's land, by the rule the apply check uses, in red
// over the preview and counted in the banner above the summary.
function showExistingBuildingsOutsideSite(features) {
    blockifyExcludedLayers.forEach(layer => { if (layer && blockifyMap) { try { blockifyMap.removeLayer(layer); } catch (_) { } } });
    blockifyExcludedLayers = [];
    const site = blockifyDesignBoundary();
    const ground = window.GeometryTolerances;
    const outside = site?.geometry && ground && typeof turf !== 'undefined'
        ? window.RaisedExistingBuildings.outsideSite(features, site, turf, ground, ground.designToleranceM(null))
        : [];
    if (outside.length && blockifyMap) {
        blockifyExcludedLayers = [L.geoJSON({ type: 'FeatureCollection', features: outside.map(item => ({ type: 'Feature', properties: {}, geometry: item.geometry })) }, {
            pane: blockifyModal?.pane,
            style: { color: '#c62828', weight: 2, fillColor: '#c62828', fillOpacity: 0.45 },
            interactive: false
        }).addTo(blockifyMap)];
    }
    setBlockifyOutsideWarning(outside);
    return outside;
}

// Array flavour of displayBuildingInModal: draw all proposed buildings at once (existing mode).
function displayBuildingsInModal(features) {
    // A height limit can also change WHICH buildings grow. Reuse the drawing and
    // site intersections only for the same site and ordered set of footprints.
    const site = blockifyDesignBoundary()?.geometry;
    const same = existingPreview && existingPreview.site === site && blockifyModal?.preview
        && features.length === existingPreview.geometries.length
        && features.every((feature, i) => feature.geometry === existingPreview.geometries[i]);
    if (same) {
        const layers = blockifyBuildingLayer?.getLayers() || [];
        layers.forEach((layer, i) => { layer.feature = features[i]; });
        setBlockifyOutsideWarning(existingPreview.outside);
    } else {
        if (blockifyBuildingLayer) blockifyMap.removeLayer(blockifyBuildingLayer);
        blockifyBuildingLayer = features.length ? L.geoJSON({ type: 'FeatureCollection', features }, {
            pane: blockifyModal?.pane,
            style: { color: '#007bff', weight: 4, opacity: 1, fillOpacity: 0.2 }
        }).addTo(blockifyMap) : null;
        existingPreview = { site, geometries: features.map(feature => feature.geometry),
            outside: showExistingBuildingsOutsideSite(features) };
    }
    publishBlockifyPreview({ exampleBuildings: features, keepSurroundings: same });
    refreshBlockifyDensityStats(features);
    if (features.length) autosaveBlockifyDraft(features, blockifyModal?.preview?.surroundings);
}

// Build the block from the user-edited outer ring: re-inset by the current building width so it
// stays a ring-with-hole (or a solid building if the courtyard collapses).
function generateManualBuilding() {
    if (blockifyMode !== 'manual') return;
    if (!Array.isArray(manualOuterRing) || manualOuterRing.length < 3) return;
    try {
        const ensureClosed = (coords) => {
            const a = coords.slice();
            const f = a[0], l = a[a.length - 1];
            if (!l || f[0] !== l[0] || f[1] !== l[1]) a.push([f[0], f[1]]);
            return a;
        };
        let outerBuilding = { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ensureClosed(manualOuterRing)] } };
        outerBuilding = sanitizePolygonFeature(outerBuilding) || outerBuilding;
        outerBuilding = toSingleLargestPolygon(outerBuilding) || outerBuilding;
        if (!outerBuilding || !outerBuilding.geometry) throw new Error('Invalid manual outline');
        // Guarantee the outline stays inside the parcel (an edge between two inside-vertices can still
        // cross outside a concave parcel). No auto-simplify here — the user controls the vertices.
        outerBuilding = simplifyAndClipOutline(outerBuilding, 0, blockifyDesignBoundary());

        const cleanOuter = ensureClosed(outerBuilding.geometry.coordinates[0]);
        const width = Number(currentBuildingWidth) || DEFAULT_BUILDING_WIDTH;
        const baseProps = {
            type: 'proposedBuilding',
            block: getBlockifyDisplayName(),
            height: (Number(currentBuildingHeight) || DEFAULT_BUILDING_HEIGHT),
            manual: true
        };

        let buildingFeature;
        const inc = incrementalInsetPolygon(outerBuilding, width, 0);
        if (inc && inc.feature && inc.feature.geometry) {
            const innerCoords = ensureClosed(inc.feature.geometry.coordinates[0]).reverse();
            buildingFeature = { type: 'Feature', properties: Object.assign({ width }, baseProps), geometry: { type: 'Polygon', coordinates: [cleanOuter, innerCoords] } };
        } else {
            // courtyard collapsed → solid footprint
            buildingFeature = { type: 'Feature', properties: Object.assign({ width: 0 }, baseProps), geometry: { type: 'Polygon', coordinates: [cleanOuter] } };
        }

        generatedBuildingFeature = buildingFeature;
        manualBuildSucceeded = true;
        displayBuildingInModal(buildingFeature);
        renderManualPolygonEditor();

        const doneButton = document.getElementById('btn-blockify-done');
        if (doneButton) doneButton.disabled = false;
    } catch (err) {
        console.error('Manual building generation failed:', err);
        // If the outline was never buildable in the first place (the failure happened on entry, before
        // any successful manual build), don't strand the user in a manual mode with dead sliders and an
        // unactionable "move the vertex back" — there's no good vertex to move back to. Drop straight
        // back to the parametric sliders, which produced a working shape, and say why.
        if (!manualBuildSucceeded) {
            blockifyMode = 'parametric';
            manualOuterRing = [];
            setFootprintSlidersEnabled(true);
            updateManualToggleLabel();
            clearGapWingHandles();
            setBlockifyInfo('blockify.modal.manual.entryFailed',
                'This outline is too complex to edit by hand — back to the sliders. Tip: raise "Simplify (m)" to smooth it, then try editing again.');
            try { generateBuildingInModal(); } catch (_) { }
            return;
        }
        // Mid-edit failure (a bad drag off a previously-good shape): the vertex-back hint is right, and
        // the last good shape is still on screen.
        setBlockifyInfo('blockify.modal.manual.error', 'Could not build from the manual outline. Try moving the vertex back.');
    }
}

// The block editor and freeform-building editor intentionally share this controller. It preserves
// manual mode's proven drag cadence (cheap live outline, full rebuild on release) and adds the same
// edge-click insertion and selected-vertex deletion behavior to both tools.
function renderManualPolygonEditor() {
    const initialSelectedVertexIndex = blockifyPendingVertexActionIndex;
    blockifyPendingVertexActionIndex = null;
    clearGapWingHandles();
    if (!blockifyMap || !Array.isArray(manualOuterRing) || manualOuterRing.length < 3) return;
    if (!window.PolygonGeometryEditor || typeof window.PolygonGeometryEditor.create !== 'function') {
        console.error('Shared polygon geometry editor is unavailable.');
        return;
    }
    blockifyPolygonEditor = window.PolygonGeometryEditor.create({
        map: blockifyMap,
        leaflet: L,
        turf,
        pane: blockifyModal?.pane,
        handlePane: blockifyModal?.handlePane,
        ring: manualOuterRing,
        boundary: () => blockifyDesignBoundary(),
        undo: false,
        initialSelectedVertexIndex,
        showInitialDeleteAction: Number.isInteger(initialSelectedVertexIndex),
        vertexTitle: translateBuildingText('blockify.modal.manual.vertex', 'Drag to reshape'),
        deleteTitle: translateBuildingText('blockify.modal.manual.deleteVertex', 'Delete selected vertex'),
        onLiveChange: ({ ring }) => {
            manualOuterRing = ring;
        },
        onDragStart: () => blockifyHistory?.record?.(),
        onCommit: ({ ring, reason, vertexIndex }) => {
            if (reason !== 'move') blockifyHistory?.record?.();
            blockifyPendingVertexActionIndex = reason === 'move' ? vertexIndex : null;
            manualOuterRing = ring;
            generateManualBuilding();
            // Successful regeneration consumes this while recreating the controller; a failed
            // regeneration leaves the current controller alive to show its own release action.
            blockifyPendingVertexActionIndex = null;
        }
    });
}

// Fixed GeoJSON footprints are Freeform buildings, not a set of parcel rules. Continue the same
// design session in that editor so all polygons and holes remain editable before Done commits.
function loadGeojsonFootprint(file) {
    const reader = new FileReader();
    reader.onload = async () => {
        try {
            await window.ensureOptionalTool('cityModel');
            await window.openFreeformGeoJSONBuildings(window.CityModelReader.geoJsonFromFileText(reader.result, { proj4: window.proj4, turf }), {
                blockName: getBlockifyDisplayName(),
                closeSource: () => closeBlockifyModal({ preservePending: true, continueDesignSession: true })
            });
        } catch (error) {
            console.error('GeoJSON building import failed', error);
            const crsMessage = window.CityModelReader?.crsErrorMessage(error, window.i18n);
            if (crsMessage) window.CbDialog.alert(crsMessage);
            else showBuildingAlert('blockify.modal.manual.uploadNoPolygon', 'Could not import the file. Use valid Polygon or MultiPolygon building footprints.');
        }
    };
    reader.onerror = () => showBuildingAlert('blockify.modal.manual.uploadError', 'Could not read that file.');
    reader.readAsText(file);
}

// Function to apply the building to the main map
function applyBuildingToMap() {
    if (generatedBuildingFeature) {
        // Add the building to the proposed buildings array
        proposedBuildings.push(generatedBuildingFeature);

        // Update the proposed buildings layer
        updateProposedBuildingsLayer();

        // Show proposed buildings layer
        document.getElementById('showProposedBuildings').checked = true;

        updateStatus(translateBuildingText('status.messages.blockify_created_proposed_building_block', 'Created proposed building block for {{block}} (width: {{width}}m, setback: {{setback}}m)', { block: getBlockifyDisplayName(), width: CbFormat.formatNumber(generatedBuildingFeature.properties.width, { maxFractionDigits: 1, minFractionDigits: 1 }), setback: CbFormat.formatNumber(generatedBuildingFeature.properties.setback, { maxFractionDigits: 1, minFractionDigits: 1 }) }))
        // Close the modal
        closeBlockifyModal();
    } else {
        // Show error message if no building has been generated
        setBlockifyInfo('blockify.modal.messages.noBuilding', 'No building generated yet. Please try regenerating.');
    }
}

// Replace the existing generateBuilding function
function generateBuilding() {
    // This function is deprecated, using generateBuildingInModal instead
    generateBuildingInModal();
}

// `initialState` (optional) restores a previously-saved design instead of the defaults — see
// applyBlockifySeedState. Used by "Copy into new proposal" to reopen a fork's original building.
function openUrbanRuleForParcels({ blockName, parcelIds, initialState = null, site = null, initialGroundTreatment = null, initialDecorationDesign = null }) {
    const ids = Array.from(new Set((Array.isArray(parcelIds) ? parcelIds : []).map(String).filter(Boolean)));
    const normalizedSite = normalizeBlockifySite(site);
    if (!ids.length && !normalizedSite?.geometry) {
        updateStatus(translateBuildingText('status.messages.select_parcels_before_launching_the_buildings_tool', 'Select parcels before launching the buildings tool.'));
        return false;
    }
    blockifySeedState = initialState || null;
    blockifyInitialGroundTreatment = initialGroundTreatment;
    blockifyInitialDecorationDesign = initialDecorationDesign;
    blockifyAuthoredSite = normalizedSite;
    const resolve = typeof window.resolveDesignParcelFeature === 'function'
        ? window.resolveDesignParcelFeature
        : id => window.LiveParcelFabric?.get?.(id);
    const features = ids.map(id => resolve(id)).filter(Boolean);
    if (!ids.length && normalizedSite?.geometry) features.push(normalizedSite);
    if (ids.length && features.length !== ids.length) {
        updateStatus(translateBuildingText('status.messages.could_not_resolve_parcel_data_for_the_selected_parcels', 'Could not resolve parcel data for the selected parcels.'));
        return false;
    }

    blockifyBlock = {
        parcels: ids.length ? ids : [{ id: '__placement-site__', feature: normalizedSite }],
        parcelIds: ids,
        syntheticSite: ids.length === 0,
        site: normalizedSite,
        valid: true,
        polygon: null
    };
    // The modal constructs the parcel union where it can present a recoverable geometry error.
    blockifyGenerationSite = normalizedSite;
    blockifyBlockNameOverride = blockName || describeParcelSelection(ids);
    return showBlockifyModal();
}

window.openUrbanRuleForParcels = openUrbanRuleForParcels;

// Function to capture current blockify configuration for later proposal creation
// Measure the block footprint and, if it's larger than the recommended size, ask the user to confirm.
// Returns true to proceed (not oversized, user accepted, or the measurement/confirm was unavailable),
// false only when the user actively backs out. Never throws — a warning must not block a valid save.
async function confirmBlockSizeIfOversized(block) {
    try {
        if (typeof ProposalWarnings === 'undefined' || typeof turf === 'undefined') return true;
        let outline = blockifyDesignBoundary()?.geometry ? blockifyDesignBoundary() : null;
        if (!outline && block && Array.isArray(block.parcels)) {
            outline = robustUnion(blockifyFeaturesForBlock(block));
        }
        if (!outline || !outline.geometry) return true;
        const perimeterM = turf.length(outline, { units: 'kilometers' }) * 1000;
        const assessment = ProposalWarnings.assessBlockSize(perimeterM);
        if (!assessment.oversized) return true;
        const confirmFn = (typeof window !== 'undefined') ? window.showStyledConfirm : null;
        if (typeof confirmFn !== 'function') return true; // no styled confirm → don't stand in the way
        const message = translateBuildingText(
            'blockify.modal.warnings.oversizedBlock',
            'This block is large — walking around it would take about {{minutes}} minutes. Recommended blocks are between 50×50 m and 200×200 m, so they can be walked around in about 2½ to 10 minutes. Do you want to proceed?',
            { minutes: assessment.roundedMinutes }
        );
        return await confirmFn(message, {
            okText: translateBuildingText('blockify.modal.warnings.proceed', 'Proceed anyway'),
            cancelText: translateBuildingText('blockify.modal.warnings.cancel', 'Go back')
        });
    } catch (err) {
        console.warn('[blockify] oversized-block check failed', err);
        return true;
    }
}

async function saveBlockifyDesignForProposal() {
    // Existing-buildings mode saves one feature per raised building; every other mode saves the
    // block's massing cut into one building per parcel, exactly what the editor drew: each piece
    // carries the rule and its own variation seed, so every view realizes the same street of varied
    // heights (urban-rule-massing.md; the MCP Block constructor saves the same shape). Saving the
    // whole ring as one building gave the 3D view one seed, hence one height for the whole block.
    // The cut pieces remain the economic and ownership units, while `ruleMassing` below preserves
    // the authored block-wide shape (including courtyard holes) as design geometry. Conflating those
    // two shapes is what made both selected edge plots and the common courtyard disappear after
    // apply/reload.
    flushExistingBuildingsPreview();
    const existingModeFeatures = blockifyMode === 'existing'
        ? ((Array.isArray(generatedBuildingFeatures) && generatedBuildingFeatures.length) ? generatedBuildingFeatures : null)
        : null;
    if (!generatedBuildingFeature && !existingModeFeatures) {
        const info = document.getElementById('blockify-info');
        if (info) setBlockifyInfo('blockify.modal.messages.generateBeforeFinishing', 'Generate a building before finishing.');
        return;
    }

    const block = getActiveBlockifyBlock();
    if (!block || !Array.isArray(block.parcels) || block.parcels.length === 0) {
        const info = document.getElementById('blockify-info');
        if (info) setBlockifyInfo('blockify.modal.messages.blockHasNoParcels', 'Block has no parcels.');
        return;
    }

    // Gentle nudge before committing an oversized block: quote how long it would take to walk around
    // and let the user proceed anyway. Best-effort — a measurement hiccup must never block the save.
    if (!(await confirmBlockSizeIfOversized(block))) return;

    const parentDetails = [];
    const normalizedParcelIds = [];

    if (typeof multiParcelSelection !== 'undefined' && multiParcelSelection) {
        if (typeof multiParcelSelection.clearSelection === 'function') {
            multiParcelSelection.clearSelection();
        }
    }

    if (!block.syntheticSite) block.parcels.forEach(parcel => {
        const feature = blockifyFeatureForParcel(parcel);
        const props = feature?.properties;
        const parcelId = blockifyParcelId(parcel);
        if (!parcelId) return;
        const idStr = parcelId.toString();
        let number = idStr;
        try {
            if (props?.BROJ_CESTICE) {
                number = String(props.BROJ_CESTICE);
            }
        } catch (_) { }
        normalizedParcelIds.push(idStr);
        parentDetails.push({ id: idStr, number });
        if (typeof multiParcelSelection !== 'undefined' && multiParcelSelection?.selectedParcels) {
            multiParcelSelection.selectedParcels.add(idStr);
        }
    });

    if (typeof multiParcelSelection !== 'undefined' && typeof multiParcelSelection.updateUI === 'function') {
        multiParcelSelection.updateUI();
    }

    if (!normalizedParcelIds.length && !block.syntheticSite) {
        const info = document.getElementById('blockify-info');
        if (info) setBlockifyInfo('blockify.modal.messages.unableToMapParcels', 'Unable to map parcels for this block.');
        return;
    }

    const algorithmSelect = document.getElementById('algorithm-select');
    // A block whose rule leaves no parcel buildable has nothing to save; Done is disabled then, so
    // this is the same guard for a stale click.
    if (!existingModeFeatures && !blockMassingPieces.length) {
        setBlockifyInfo('blockify.modal.messages.generateBeforeFinishing', 'Generate a building before finishing.');
        return;
    }
    // createProposal() consumes `buildings` (array) with `buildingFeature` as the single/primary
    // fallback.
    const { buildings: clonedBuildings, ruleMassing } = existingModeFeatures
        ? { buildings: JSON.parse(JSON.stringify(existingModeFeatures)), ruleMassing: null }
        : window.UrbanRuleVariation.ruleDesignGeometry(generatedBuildingFeature, blockMassingPieces, currentBlockRule(), blockVariationSeed, { turf });
    const clonedFeature = clonedBuildings[0];

    // Save enough to rebuild this exact design later (see applyBlockifySeedState). Width/height/
    // setback/chamfer/algorithm alone are lossy: a manual outline isn't slider-derived at all, and
    // gaps/wings/simplify silently disappear on regeneration. Copies would otherwise change shape.
    // Keyed on the MODE, not on whether buildings came out as an array: every mode saves an array
    // now, and writing mode:'existing' for a parametric design would lose its whole shape on re-edit.
    const parameters = blockifyMode === 'existing'
        ? window.RaisedExistingBuildings.parameters(currentExistingSettings())
        : {
            mode: blockifyMode,
            typology: 'block',
            simplify: Number.isFinite(Number(currentSimplifyM)) ? Number(currentSimplifyM) : null,
            gaps: Array.isArray(gapPositions) ? JSON.parse(JSON.stringify(gapPositions)) : [],
            gapWidth: currentGapWidth, wingLength: currentWingLength,
            wings: Array.isArray(wingPositions) ? JSON.parse(JSON.stringify(wingPositions)) : [],
            manualOuterRing: (blockifyMode === 'manual' && Array.isArray(manualOuterRing))
                ? manualOuterRing.map(c => [c[0], c[1]])
                : null,
            width: Number.isFinite(Number(currentBuildingWidth)) ? Number(currentBuildingWidth) : null,
            height: Number.isFinite(Number(currentBuildingHeight)) ? Number(currentBuildingHeight) : null,
            setback: Number.isFinite(Number(currentSetback)) ? Number(currentSetback) : null,
            chamfer: Number.isFinite(Number(currentChamferM)) ? Number(currentChamferM) : null,
            algorithm: algorithmSelect ? algorithmSelect.value : null,
            // What the rule compels and which example build-out it was saved with, so reopening
            // reproduces the same street rather than a different one under the same name.
            rule: currentBlockRule(),
            seed: blockVariationSeed
        };

    // The plots this rule leaves out, and the building each would carry. Saved with the proposal so
    // the 3D view can show them as see-through volumes long after the editor is closed: a left-out
    // plot is part of the block that cannot take a building AS IT STANDS, and without this the
    // applied result is a gap with no explanation anywhere.
    const ineligibleParcels = blockExcludedParcels.map(entry => ({
        status: entry.status,
        height: (currentBlockRule() || {}).maxHeightM || Number(currentBuildingHeight) || DEFAULT_BUILDING_HEIGHT,
        geometry: entry.feature?.geometry ? JSON.parse(JSON.stringify(entry.feature.geometry)) : null,
        wouldBe: entry.wouldBe ? JSON.parse(JSON.stringify(entry.wouldBe)) : null
    }));

    const context = {
        parcelIds: normalizedParcelIds.slice(),
        parentDetails: parentDetails.slice(),
        blockName: getBlockifyDisplayName(),
        parameters,
        surroundings: blockifySurroundings?.surface() || null,
        ineligibleParcels,
        buildingFeature: clonedFeature,
        ...(ruleMassing ? { ruleMassing } : {}),
        placement: { free: false, site: blockifyClone(blockifyDesignBoundary()) }
    };
    context.buildings = clonedBuildings;

    window.pendingBuildingFromBlockify = clonedFeature;
    setPendingBuildingProposalContext(context);

    closeBlockifyModal({ preservePending: true });

    if (typeof updateStatus === 'function') {
        updateStatus(translateBuildingText('status.messages.building_design_saved_add_proposal_details_to_submit', 'Building design saved. Add design details to submit.'));
    }

    const description = document.getElementById('proposalDescription');
    if (description) {
        if (!description.value.trim()) {
            const selectedLabel = translateBuildingText('blockify.modal.messages.selectedParcels', 'selected parcels');
            description.value = translateBuildingText(
                'blockify.modal.messages.defaultProposalDescription',
                'Building design for {{blockName}}',
                { blockName: context.blockName || selectedLabel }
            );
        }
        description.focus();
    }
}

// DEPRECATED: createProposalWithBuilding
// Building proposals are now handled by the unified createProposal() in proposals.js.
// The building geometry should be prepared via pendingBuildingProposalContext before calling createProposal().
// This function is kept for backward compatibility but simply delegates to the unified flow.
function createProposalWithBuilding() {
    // Just call the unified createProposal - it will pick up pendingBuildingProposalContext
    if (typeof createProposal === 'function') {
        createProposal();
    } else if (typeof window.createProposal === 'function') {
        window.createProposal();
    } else {
        console.error('createProposal function not available');
        if (typeof showBuildingAlert === 'function') {
            showBuildingAlert('proposal_workflow_unavailable', 'Design workflow is unavailable.');
        }
    }
}

window.createProposalWithBuilding = createProposalWithBuilding;
