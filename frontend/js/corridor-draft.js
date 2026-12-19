// Purpose: derive an editable road-drawing seed from an immutable corridor proposal definition.
(function attachCorridorDraft(global) {
    const ACTIVE_DRAFT_KEY = global.PROPOSAL_DRAFT_STORAGE_KEY || 'consensus-builder.proposal-drafts.v3';
    const injectedStores = typeof WeakMap !== 'undefined' ? new WeakMap() : null;

    let createStore = global.createProposalDraftStore || null;
    if (!createStore && typeof module !== 'undefined' && module.exports && typeof require === 'function') {
        try { createStore = require('./proposal-drafts.js').createProposalDraftStore; } catch (_) { }
    }

    function cloneDraftValue(value) {
        if (value === undefined || value === null) return value;
        return JSON.parse(JSON.stringify(value));
    }

    function buildCorridorDrawingSeed(definition, profileOverride) {
        if (!definition || typeof definition !== 'object') return null;
        const centerline = Array.isArray(definition.points) && definition.points.length
            ? definition.points
            : definition.segments;
        if (!Array.isArray(centerline) || !centerline.length) return null;

        return {
            centerline: cloneDraftValue(centerline),
            width: definition.width,
            sidewalkWidth: definition.sidewalkWidth,
            segmentIds: Array.isArray(definition.segmentIds) ? definition.segmentIds.slice() : [],
            profile: cloneDraftValue(profileOverride || definition.profile) || null,
            tunnels: cloneDraftValue(definition.tunnels) || [],
            gradeSeparations: cloneDraftValue(definition.gradeSeparations) || [],
            // These are authored engineering inputs, not renderer caches. Keep them attached to
            // the drawing seed so opening an imported track and saving it as a new draft cannot
            // silently discard its baseline/profile constraints.
            engineering: cloneDraftValue(definition.engineering),
            corridorBaseline: cloneDraftValue(definition.corridorBaseline),
            surfaceLandClaim: definition.surfaceLandClaim
        };
    }

    // fallbackOrder states the fallback polygon's coordinate order ('lnglat' | 'latlng'): the
    // thumbnail capture never guesses it.
    function resolveCorridorScreenshotGeometry(proposal, fallbackPolygon, fallbackOrder) {
        const corridor = proposal?.roadProposal?.definition?.polygon || null;
        if (corridor && Array.isArray(corridor.coordinates) && corridor.coordinates.length) {
            return { polygon: corridor.coordinates, polygonOrder: 'lnglat', fitToPolygonOnly: true };
        }
        if (fallbackOrder !== 'lnglat' && fallbackOrder !== 'latlng') {
            throw new Error(`resolveCorridorScreenshotGeometry: fallbackOrder must be 'lnglat' or 'latlng', got ${fallbackOrder}`);
        }
        return { polygon: fallbackPolygon, polygonOrder: fallbackOrder, fitToPolygonOnly: false };
    }

    function resolveDraftStore(storage) {
        if (!storage && global.proposalDraftStore) return global.proposalDraftStore;
        const target = storage || global.BrowserWorkspace?.storage || global.localStorage || null;
        if (!target || typeof createStore !== 'function') return null;
        if (injectedStores && injectedStores.has(target)) return injectedStores.get(target);
        const store = createStore({ storage: target });
        if (injectedStores) injectedStores.set(target, store);
        return store;
    }

    function corridorDefinitionFromSeed(seed, kind, previousDefinition) {
        const centerline = cloneDraftValue(seed?.centerline || []);
        return {
            ...(cloneDraftValue(previousDefinition || {})),
            points: centerline,
            segments: centerline,
            segmentIds: cloneDraftValue(seed?.segmentIds || []),
            profile: cloneDraftValue(seed?.profile || null),
            width: seed?.width,
            sidewalkWidth: seed?.sidewalkWidth,
            tunnels: cloneDraftValue(seed?.tunnels || []),
            gradeSeparations: cloneDraftValue(seed?.gradeSeparations || previousDefinition?.gradeSeparations || []),
            engineering: cloneDraftValue(seed?.engineering !== undefined ? seed.engineering : previousDefinition?.engineering),
            corridorBaseline: cloneDraftValue(seed?.corridorBaseline !== undefined ? seed.corridorBaseline : previousDefinition?.corridorBaseline),
            surfaceLandClaim: seed?.surfaceLandClaim !== undefined ? seed.surfaceLandClaim : previousDefinition?.surfaceLandClaim,
            segmentProfiles: cloneDraftValue(seed?.segmentProfiles || previousDefinition?.segmentProfiles || {}),
            polygon: cloneDraftValue(seed?.polygon !== undefined ? seed.polygon : previousDefinition?.polygon || null),
            latLngPairs: cloneDraftValue(seed?.latLngPairs !== undefined ? seed.latLngPairs : previousDefinition?.latLngPairs || null),
            metadata: {
                ...(cloneDraftValue(previousDefinition?.metadata || {})),
                isCorridor: true,
                isTrack: kind === 'track',
                isRoad: kind !== 'track',
                trackSpeed: seed?.trackSpeed,
                trackMinRadius: seed?.trackMinRadius
            }
        };
    }

    function corridorDrawingDraft(draft) {
        if (!draft || draft.goal !== 'road-track') return null;
        const definition = draft.editorPayload?.definition || {};
        const kind = draft.editorPayload?.kind || (global.corridorIsTrack(definition) ? 'track' : 'road');
        return {
            draftId: draft.id,
            kind,
            cityId: draft.cityId,
            sourceLocalProposalId: draft.sourceLocalProposalId,
            copySource: draft.sourceLocalProposalId ? {
                proposalId: draft.sourceLocalProposalId,
                name: draft.sourceSnapshot?.title || draft.sourceSnapshot?.name || draft.fields?.name || null,
                draftId: draft.id,
                prefill: cloneDraftValue(draft.fields || {})
            } : null,
            seed: {
                centerline: cloneDraftValue(definition.points || definition.segments || []),
                segmentIds: cloneDraftValue(definition.segmentIds || []),
                profile: cloneDraftValue(definition.profile || null),
                width: definition.width,
                sidewalkWidth: definition.sidewalkWidth,
                tunnels: cloneDraftValue(definition.tunnels || []),
                gradeSeparations: cloneDraftValue(definition.gradeSeparations || []),
                engineering: cloneDraftValue(definition.engineering),
                corridorBaseline: cloneDraftValue(definition.corridorBaseline),
                surfaceLandClaim: definition.surfaceLandClaim,
                segmentProfiles: cloneDraftValue(definition.segmentProfiles || {}),
                trackSpeed: definition.metadata?.trackSpeed,
                trackMinRadius: definition.metadata?.trackMinRadius
            },
            dirty: draft.dirty !== false,
            updatedAt: draft.updatedAt
        };
    }

    function saveActiveCorridorDraft(draft, storage) {
        if (!draft || !draft.kind || !draft.seed) return null;
        const store = resolveDraftStore(storage);
        if (!store) return null;
        // Only the draft this drawing names is continued. The active draft is one per browser, shared
        // by every city: falling back to it let a new drawing — a road copied in Split — take over an
        // abandoned "Edit shape" of another road in Zagreb, keep that road as its source and replace
        // it on publish (projections.md §10 M8).
        const explicitId = draft.draftId || draft.copySource?.draftId || null;
        let existing = explicitId ? store.getDraft(explicitId) : null;
        if (existing && existing.goal !== 'road-track') existing = null;
        const sourceLocalProposalId = draft.sourceLocalProposalId || draft.copySource?.proposalId || existing?.sourceLocalProposalId || null;
        const definition = corridorDefinitionFromSeed(draft.seed, draft.kind, existing?.editorPayload?.definition);
        let saved = null;
        if (existing) {
            saved = store.updateDraft(existing.id, {
                cityId: draft.cityId || existing.cityId,
                fields: {
                    ...(cloneDraftValue(draft.copySource?.prefill || {})),
                    selectedParcelIds: cloneDraftValue(draft.parcelIds || existing.fields?.selectedParcelIds || [])
                },
                editorPayload: { kind: draft.kind, definition },
                previewGeometry: cloneDraftValue(definition.polygon || null)
            }, { coalesceKey: 'corridor-drawing' });
            store.resumeDraft(existing.id);
        } else {
            saved = store.createDraft({
                cityId: draft.cityId || null,
                goal: 'road-track',
                proposalType: draft.kind === 'track' ? 'Track' : 'Road',
                adapterKey: 'road-track',
                sourceLocalProposalId,
                fields: {
                    name: draft.copySource?.prefill?.name || draft.copySource?.name || '',
                    description: draft.copySource?.prefill?.description || '',
                    selectedParcelIds: cloneDraftValue(draft.parcelIds || [])
                },
                editorPayload: { kind: draft.kind, definition },
                previewGeometry: cloneDraftValue(definition.polygon || null),
                dirty: true
            });
        }
        return corridorDrawingDraft(saved);
    }

    function getActiveCorridorDraft(storage) {
        const store = resolveDraftStore(storage);
        return corridorDrawingDraft(store?.getActiveDraft());
    }

    function clearActiveCorridorDraft(storage) {
        const store = resolveDraftStore(storage);
        const active = store?.getActiveDraft();
        if (active?.goal === 'road-track') store.deleteDraft(active.id);
    }

    global.buildCorridorDrawingSeed = buildCorridorDrawingSeed;
    global.resolveCorridorScreenshotGeometry = resolveCorridorScreenshotGeometry;
    global.saveActiveCorridorDraft = saveActiveCorridorDraft;
    global.getActiveCorridorDraft = getActiveCorridorDraft;
    global.clearActiveCorridorDraft = clearActiveCorridorDraft;

    // No unload flush here: proposal-drafts.js flushes the shared store, and only in the tab that
    // owns the saved workspace. A flush from here made a tab showing "Already open in another tab"
    // build a store of its own on close, and its refused write flashed a draft-storage error.

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = {
            ACTIVE_DRAFT_KEY,
            buildCorridorDrawingSeed,
            resolveCorridorScreenshotGeometry,
            saveActiveCorridorDraft,
            getActiveCorridorDraft,
            clearActiveCorridorDraft
        };
    }
})(typeof window !== 'undefined' ? window : globalThis);
