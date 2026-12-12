// Track labels and building editor seeds. Duplicate uses design-duplication.js.
// Forking a published design onto changed ground uses proposals/ground-rebase.js.

function roadDefinitionOf(source) {
    return source?.roadProposal?.definition || null;
}

function isTrackProposal(source) {
    const definition = roadDefinitionOf(source);
    if (corridorIsTrack(definition)) return true;
    return source && source.primaryType === 'Track';
}

// Reopen a building editor with its pending design only when the parcel selection matches.
function getPendingBuildingSeedFor(parcelIds) {
    const context = (typeof window !== 'undefined') ? window.pendingBuildingProposalContext : null;
    if (!context || !Array.isArray(context.parcelIds) || !context.parcelIds.length) return null;
    const key = (ids) => (ids || []).map(String).slice().sort().join('|');
    if (key(context.parcelIds) !== key(parcelIds)) return null;
    return context;
}

// Building features held by a pending context (single-building keeps position in the geometry).
function pendingBuildingSeedFeatures(context) {
    if (!context) return null;
    if (Array.isArray(context.buildings) && context.buildings.length) return context.buildings;
    if (context.buildingFeature) return [context.buildingFeature];
    return null;
}

// Outer ring of a building footprint, open (no closing duplicate) — the shape blockify's manual
// mode edits. Handles both Polygon and MultiPolygon.
function outerRingOfFeature(feature) {
    const geometry = feature && feature.geometry;
    if (!geometry) return null;
    let ring = null;
    if (geometry.type === 'Polygon') ring = geometry.coordinates && geometry.coordinates[0];
    else if (geometry.type === 'MultiPolygon') ring = geometry.coordinates && geometry.coordinates[0] && geometry.coordinates[0][0];
    if (!Array.isArray(ring) || ring.length < 4) return null;
    const open = ring.map(c => [c[0], c[1]]);
    const first = open[0], last = open[open.length - 1];
    if (first && last && first[0] === last[0] && first[1] === last[1]) open.pop();
    return open.length >= 3 ? open : null;
}

// The blockify seed: the saved parameters, plus a manual outline recovered from the geometry when
// needed. A hand-dragged outline is not slider-derived, so regenerating from width/setback/chamfer
// would silently reshape it. Proposals saved before the editor persisted `mode`/`manualOuterRing`
// can still be detected via the feature's own `properties.manual` flag.
function buildBlockifySeed(context) {
    if (!context || !context.parameters) return null;
    const seed = { ...context.parameters };
    // The authored block-wide outline; a block's buildings are its per-parcel pieces.
    const feature = context.ruleMassing || context.buildingFeature || (Array.isArray(context.buildings) ? context.buildings[0] : null);
    const looksManual = seed.mode === 'manual' || !!(feature && feature.properties && feature.properties.manual);
    if (looksManual) {
        const ring = (Array.isArray(seed.manualOuterRing) && seed.manualOuterRing.length >= 3)
            ? seed.manualOuterRing
            : outerRingOfFeature(feature);
        if (ring) {
            seed.mode = 'manual';
            seed.manualOuterRing = ring;
        }
    }
    return seed;
}

if (typeof window !== 'undefined') {
    window.getPendingBuildingSeedFor = getPendingBuildingSeedFor;
    window.pendingBuildingSeedFeatures = pendingBuildingSeedFeatures;
    window.buildBlockifySeed = buildBlockifySeed;
}
