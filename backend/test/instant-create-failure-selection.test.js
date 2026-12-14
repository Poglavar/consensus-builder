// A failed one-click Park/Square/Lake is kept as a parked proposal, but it must not steal the
// parcel selection that authored it. Focusing the parked record selects its first parent; retrying
// then builds on only that fragment even though the user had selected a whole block.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const shellPath = require.resolve('../../frontend/js/proposal-editor-shell.js');
const saved = new Map();

function install(name, value) {
    if (!saved.has(name)) {
        saved.set(name, {
            existed: Object.prototype.hasOwnProperty.call(globalThis, name),
            value: globalThis[name]
        });
    }
    globalThis[name] = value;
}

function loadInstantCreate({ lands, reason = 'The live fabric could not be validated.', throws = false, replacement = false, publishedSource = null, editOf = null, dependents = [] }) {
    const draft = {
        id: 'draft-park',
        goal: 'park',
        adapterKey: 'park',
        proposalType: 'Park',
        fields: {
            name: 'Park whole block',
            description: 'Park whole block',
            offer: 100,
            selectedParcelIds: ['HR-330264-574', 'HR-330264-576', 'HR-330264-575', 'HR-330264-5940']
        },
        validation: { valid: true, errors: [] }
    };
    // An edit opened from an existing record (editProposalGeometry) names it as the draft's source.
    if (editOf) draft.sourceLocalProposalId = editOf.proposalId;
    const proposal = {
        proposalId: 'local-park',
        goal: 'park',
        title: draft.fields.name,
        cadastreParcelIds: draft.fields.selectedParcelIds.slice(),
        applied: false
    };
    if (replacement) proposal.proposalOrigin = {
        relation: 'revision', source: { kind: 'local', localProposalId: 'source-lake' }, title: 'Source lake'
    };
    const selectAndHighlightProposal = vi.fn();
    const ClickStack = { showDesign: vi.fn() };
    const showStyledAlert = vi.fn();
    const showEphemeralMessage = vi.fn();

    install('proposalDraftStore', {
        getDraft: vi.fn(() => draft),
        validateDraft: vi.fn(() => draft),
        buildProposalFromDraft: vi.fn(() => proposal),
        consumeAfterPublish: vi.fn()
    });
    install('proposalStorage', {
        addProposal: vi.fn(() => proposal.proposalId),
        getProposal: vi.fn(id => (editOf && id === editOf.proposalId ? editOf
            : (id === 'source-lake' && publishedSource ? publishedSource : proposal))),
        save: vi.fn()
    });
    const ProposalManager = {
        findEditDependents: vi.fn(() => dependents),
        updateProposalInPlace: vi.fn(async () => {
            editOf.applied = lands;
            return lands ? { applied: true, proposalId: editOf.proposalId } : null;
        }),
        applyProposal: vi.fn(async () => {
            if (throws) throw new Error(reason || 'derive exploded');
            proposal.applied = lands;
            return lands ? { applied: true } : null;
        }),
        _refreshUIAfterProposalChange: vi.fn(),
        getLastApplyFailure: vi.fn(() => reason || null),
        getLastApplyFailureInfo: vi.fn(() => reason ? { message: reason, code: 'test-failure' } : null)
    };
    install('ProposalManager', ProposalManager);
    install('isProposalApplied', value => value.applied === true);
    const lineage = require('../../frontend/js/proposals/lineage.js');
    install('ProposalLineage', lineage);
    install('isPublishedProposalRecord', lineage.isPublished);
    install('selectAndHighlightProposal', selectAndHighlightProposal);
    install('ClickStack', ClickStack);
    install('showStyledAlert', showStyledAlert);
    install('showEphemeralMessage', showEphemeralMessage);
    install('updateShowProposalsButton', vi.fn());
    install('beginApplyIndicator', vi.fn());
    install('endApplyIndicator', vi.fn());
    install('activeProposalDraftComparison', null);

    delete require.cache[shellPath];
    require(shellPath);
    return { selectAndHighlightProposal, ClickStack, showStyledAlert, showEphemeralMessage, proposal, ProposalManager };
}

beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
    delete require.cache[shellPath];
    for (const [name, prior] of saved) {
        if (prior.existed) globalThis[name] = prior.value;
        else delete globalThis[name];
    }
    saved.clear();
    vi.restoreAllMocks();
});

describe('one-click structure creation focus', () => {
    it.each(['create', 'edit'])('keeps a %s preview until deferred application has rendered the result', async mode => {
        const editOf = mode === 'edit' ? { proposalId: 'own-park', goal: 'park', applied: true } : null;
        const { proposal, ProposalManager } = loadInstantCreate({ lands: true, editOf });
        const preview = { kind: 'structure', geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [0, 1], [0, 0]]] } };
        install('proposalEditorAdapterRegistry', { get: () => ({ renderPreview: () => preview }) });
        const paint = vi.fn();
        install('updateProposalDraftMapPreview', paint);
        let finish;
        const operation = mode === 'edit' ? ProposalManager.updateProposalInPlace : ProposalManager.applyProposal;
        operation.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
        const saving = globalThis.instantCreateProposalFromDraft('draft-park');
        const snapshot = globalThis.activeProposalDraftComparison;
        if (editOf) expect(globalThis.isProposalEditSaving(editOf.proposalId)).toBe(true);
        expect(snapshot).toMatchObject({ saving: true, sourceProposal: null, draftPreview: preview });
        expect(paint.mock.calls.map(([detail]) => detail)).toEqual([snapshot]);
        // Creation has consumed the draft already; its snapshot must remain independently visible.
        if (mode === 'create') expect(globalThis.proposalDraftStore.consumeAfterPublish).toHaveBeenCalledOnce();
        proposal.applied = true;
        if (editOf) editOf.applied = true;
        finish({ applied: true });
        await saving;
        if (editOf) expect(globalThis.isProposalEditSaving(editOf.proposalId)).toBe(false);
        expect(globalThis.activeProposalDraftComparison).toBeNull();
        expect(paint).toHaveBeenLastCalledWith(null);
        expect(paint.mock.invocationCallOrder.at(-1)).toBeGreaterThan(ProposalManager._refreshUIAfterProposalChange.mock.invocationCallOrder[0]);
    });

    it.each([false, true])('clears the saving outline after application failure (throws=%s)', async throws => {
        loadInstantCreate({ lands: false, throws });
        const paint = vi.fn();
        install('updateProposalDraftMapPreview', paint);
        await globalThis.instantCreateProposalFromDraft('draft-park');
        expect(paint.mock.calls[0][0]).toMatchObject({ saving: true });
        expect(paint).toHaveBeenLastCalledWith(null);
        expect(globalThis.activeProposalDraftComparison).toBeNull();
    });

    it('does not clear a newer preview when an older save finishes', async () => {
        const { ProposalManager } = loadInstantCreate({ lands: true });
        let finish;
        ProposalManager.applyProposal.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
        const paint = vi.fn();
        install('updateProposalDraftMapPreview', paint);
        const saving = globalThis.instantCreateProposalFromDraft('draft-park');
        const newerPreview = { draftId: 'another-draft', saving: true };
        globalThis.activeProposalDraftComparison = newerPreview;
        finish(false);
        await saving;
        expect(globalThis.activeProposalDraftComparison).toBe(newerPreview);
        expect(paint).not.toHaveBeenCalledWith(null);
    });

    it('waits for the lazy drawing editor before the site tool can reclaim the map', async () => {
        loadInstantCreate({ lands: true });
        vi.spyOn(console, 'error').mockImplementation(() => {});
        globalThis.proposalDraftStore.buildProposalFromDraft.mockReturnValue(null);
        const editor = Promise.withResolvers();
        const opened = vi.fn();
        install('openProposalDraftDesign', async () => {
            await editor.promise;
            opened();
            return true;
        });
        const restoreSite = vi.fn();
        const creation = globalThis.instantCreateProposalFromDraft('draft-park').then(restoreSite);
        await new Promise(resolve => setImmediate(resolve));
        expect(restoreSite).not.toHaveBeenCalled();
        editor.resolve();
        await creation;
        expect(opened).toHaveBeenCalledBefore(restoreSite);
        expect(restoreSite).toHaveBeenCalledWith(null);
    });

    it('shows the serializer rejection and reopens the retained drawing without creating a record', async () => {
        const { showEphemeralMessage } = loadInstantCreate({ lands: true });
        const openProposalDraftDesign = vi.fn(async () => true);
        install('openProposalDraftDesign', openProposalDraftDesign);
        vi.spyOn(console, 'error').mockImplementation(() => {});
        globalThis.proposalDraftStore.buildProposalFromDraft.mockImplementation(() => {
            throw new Error('The moved building geometry must fit entirely inside its new site.');
        });

        await expect(globalThis.instantCreateProposalFromDraft('draft-park')).resolves.toBeNull();
        await Promise.resolve();
        expect(showEphemeralMessage).toHaveBeenCalledWith(
            expect.stringContaining('The moved building geometry must fit entirely inside its new site.'), 7000, 'error'
        );
        expect(openProposalDraftDesign).toHaveBeenCalledExactlyOnceWith('draft-park');
        expect(globalThis.proposalStorage.addProposal).not.toHaveBeenCalled();
        expect(globalThis.proposalDraftStore.consumeAfterPublish).not.toHaveBeenCalled();
    });

    it('reports draft validation failures and attempts to reopen the retained draft', async () => {
        const draft = { id: 'draft-retained', dirty: true };
        const error = new Error('local storage is unavailable');
        const showEphemeralMessage = vi.fn();
        const updateStatus = vi.fn();
        const openProposalDraftDesign = vi.fn(async () => true);
        install('proposalDraftStore', {
            getDraft: vi.fn(() => draft),
            resumeDraft: vi.fn(),
            validateDraft: vi.fn(() => { throw error; }),
            flush: vi.fn()
        });
        install('showEphemeralMessage', showEphemeralMessage);
        install('updateStatus', updateStatus);
        install('openProposalDraftDesign', openProposalDraftDesign);

        delete require.cache[shellPath];
        require(shellPath);
        globalThis.beginProposalDraftDesignSession(draft.id);

        expect(globalThis.finishProposalDraftDesignSession(draft.id)).toBeNull();
        await Promise.resolve();
        await Promise.resolve();
        expect(globalThis.activeProposalDesignDraftId).toBe(draft.id);
        expect(openProposalDraftDesign).toHaveBeenCalledWith(draft.id);
        expect(showEphemeralMessage).toHaveBeenCalledWith(
            expect.stringContaining('Your changes could not be saved (local storage is unavailable)'),
            7000,
            'error'
        );
        expect(updateStatus).toHaveBeenCalledWith(expect.stringContaining('local storage is unavailable'));
    });

    it('surfaces an unexpected async instant-create rejection and reopens its retained draft', async () => {
        const draft = {
            id: 'draft-async-failure',
            goal: 'park',
            adapterKey: 'park',
            proposalType: 'Park',
            fields: { name: 'Park', description: 'Park', offer: 1 }
        };
        const error = new Error('draft validation storage failed');
        const showEphemeralMessage = vi.fn();
        const updateStatus = vi.fn();
        const openProposalDraftDesign = vi.fn(async () => true);
        install('proposalDraftStore', {
            getDraft: vi.fn(() => draft),
            validateDraft: vi.fn(() => { throw error; })
        });
        install('showEphemeralMessage', showEphemeralMessage);
        install('updateStatus', updateStatus);
        install('openProposalDraftDesign', openProposalDraftDesign);

        delete require.cache[shellPath];
        require(shellPath);
        await expect(globalThis.instantCreateProposalFromDraft(draft.id)).resolves.toBeNull();
        await Promise.resolve();
        await Promise.resolve();

        expect(showEphemeralMessage).toHaveBeenCalledWith(
            'Your changes could not be saved (draft validation storage failed). Try again.',
            7000,
            'error'
        );
        expect(updateStatus).toHaveBeenCalledWith(expect.stringContaining('draft validation storage failed'));
        expect(openProposalDraftDesign).toHaveBeenCalledWith(draft.id);
    });

    it.each(['unexpected error', 'invalid draft'])('rearms commit-on-finish after an async %s so retry creates the object', async failureMode => {
        let draft = {
            id: 'draft-retry',
            goal: 'buildings',
            adapterKey: 'buildings',
            proposalType: 'Building',
            dirty: true,
            fields: { name: 'Building', description: 'Building', offer: 1, selectedParcelIds: [] },
            editorPayload: { typology: 'buildings' },
            previewGeometry: [],
            validation: { valid: true, errors: [] }
        };
        let validationCalls = 0;
        const proposal = { goal: 'buildings', applied: true, buildingProposal: { buildings: [] } };
        const addProposal = vi.fn(() => 'new-building');
        const applyProposal = vi.fn(async () => true);
        const openProposalDraftDesign = vi.fn(async draftId => {
            globalThis.beginProposalDraftDesignSession(draftId);
            return true;
        });
        install('proposalDraftStore', {
            createDraft: vi.fn(() => draft),
            getDraft: vi.fn(() => draft),
            resumeDraft: vi.fn(),
            validateDraft: vi.fn(() => {
                validationCalls += 1;
                if (validationCalls === 2) {
                    if (failureMode === 'unexpected error') throw new Error('temporary validation failure');
                    return { ...draft, validation: { valid: false, errors: [{ message: 'temporary invalid draft' }] } };
                }
                return draft;
            }),
            flush: vi.fn(),
            buildProposalFromDraft: vi.fn(() => proposal),
            consumeAfterPublish: vi.fn(() => { draft = null; })
        });
        install('proposalStorage', {
            addProposal,
            getProposal: vi.fn(() => ({ ...proposal, proposalId: 'new-building', applied: true }))
        });
        install('ProposalManager', {
            applyProposal,
            _refreshUIAfterProposalChange: vi.fn()
        });
        install('isProposalApplied', value => value.applied === true);
        install('openProposalDraftDesign', openProposalDraftDesign);
        install('showEphemeralMessage', vi.fn());
        install('updateStatus', vi.fn());

        delete require.cache[shellPath];
        require(shellPath);
        await globalThis.startInstantSiteDesign('buildings', {
            site: { type: 'Polygon', coordinates: [[[1, 2], [2, 2], [1, 2]]] },
            toleranceM: 0,
            binding: null,
            selectionIds: []
        }, ['site:retry']);

        expect(globalThis.isProposalDesignCommitSession()).toBe(true);
        globalThis.finishProposalDraftDesignSession(draft.id);
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(draft).toBeTruthy();
        expect(openProposalDraftDesign).toHaveBeenCalledTimes(2);
        expect(globalThis.isProposalDesignCommitSession()).toBe(true);
        expect(addProposal).not.toHaveBeenCalled();

        globalThis.finishProposalDraftDesignSession(draft.id);
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(addProposal).toHaveBeenCalledOnce();
        expect(applyProposal).toHaveBeenCalledExactlyOnceWith('new-building');
        expect(draft).toBeNull();
        expect(globalThis.isProposalDesignCommitSession()).toBe(false);
    });

    it('authors the structure against the exact live ids returned by selection preparation', async () => {
        const createDraft = vi.fn(() => null);
        install('prepareProposalDraftParcelSelection', vi.fn(async () => ({
            ids: ['HR-330264-574#live-a', 'HR-330264-574#live-b'],
            layers: [{ feature: {} }, { feature: {} }],
            complete: true
        })));
        install('areParcelsContiguous', vi.fn(() => ({ contiguous: true })));
        install('buildGeometryFromParcels', vi.fn(() => ({
            type: 'Polygon',
            coordinates: [[[15.9, 43.7], [15.91, 43.7], [15.91, 43.71], [15.9, 43.7]]]
        })));
        install('proposalDraftStore', { createDraft });

        delete require.cache[shellPath];
        require(shellPath);
        await globalThis.instantCreateStructureFromSelection('park', [
            'HR-330264-574#live-a',
            'HR-330264-574#live-b'
        ]);

        expect(createDraft).toHaveBeenCalledOnce();
        const authored = createDraft.mock.calls[0][0];
        expect(authored.fields.selectedParcelIds).toEqual([
            'HR-330264-574#live-a',
            'HR-330264-574#live-b'
        ]);
        expect(authored.editorPayload.structureProposal).not.toHaveProperty('selectedParcelIds');
    });

    it('reports missing structure geometry and a null site draft factory result', async () => {
        const showEphemeralMessage = vi.fn();
        const updateStatus = vi.fn();
        install('i18n', {
            t: key => ({
                'proposalDrafts.errors.structureGeometryFailed': 'Geometry could not be built from the selected parcels.',
                'proposalDrafts.design.draftCreateFailed': 'Could not save a local draft for this site design.'
            }[key] || key)
        });
        install('showEphemeralMessage', showEphemeralMessage);
        install('updateStatus', updateStatus);
        install('prepareProposalDraftParcelSelection', vi.fn(async () => ({
            ids: ['parcel-1'], layers: [{ feature: {} }], complete: true
        })));
        install('areParcelsContiguous', vi.fn(() => ({ contiguous: true })));
        install('buildGeometryFromParcels', vi.fn(() => null));
        install('proposalDraftStore', { createDraft: vi.fn(() => null) });

        delete require.cache[shellPath];
        require(shellPath);
        expect(await globalThis.instantCreateStructureFromSelection('park', ['parcel-1'])).toBeNull();
        expect(await globalThis.instantCreateStructureFromSite('square', {
            site: { type: 'Polygon', coordinates: [[[1, 2], [2, 2], [1, 2]]] },
            toleranceM: 0,
            binding: null
        })).toBeNull();

        expect(showEphemeralMessage).toHaveBeenNthCalledWith(
            1,
            'Your changes could not be saved (Geometry could not be built from the selected parcels). Try again.',
            7000,
            'error'
        );
        expect(showEphemeralMessage).toHaveBeenNthCalledWith(
            2,
            'Your changes could not be saved (Could not save a local draft for this site design). Try again.',
            7000,
            'error'
        );
        expect(updateStatus).toHaveBeenCalledTimes(2);
    });

    it('refuses a disconnected live selection before building a proposal', async () => {
        const createDraft = vi.fn();
        const buildGeometryFromParcels = vi.fn();
        const showStyledAlert = vi.fn();
        install('prepareProposalDraftParcelSelection', vi.fn(async () => ({
            ids: ['west', 'east'],
            layers: [{ feature: { geometry: {} } }, { feature: { geometry: {} } }],
            complete: true
        })));
        install('areParcelsContiguous', vi.fn(() => ({ contiguous: false, components: 2 })));
        install('buildGeometryFromParcels', buildGeometryFromParcels);
        install('showStyledAlert', showStyledAlert);
        install('proposalDraftStore', { createDraft });

        delete require.cache[shellPath];
        require(shellPath);
        const result = await globalThis.instantCreateStructureFromSelection('square', ['west', 'east']);

        expect(result).toBeNull();
        expect(showStyledAlert).toHaveBeenCalledWith('The selected parcels must form one connected area.');
        expect(buildGeometryFromParcels).not.toHaveBeenCalled();
        expect(createDraft).not.toHaveBeenCalled();
    });

    it('refuses a union that still contains two polygon parts', async () => {
        const createDraft = vi.fn();
        const showStyledAlert = vi.fn();
        install('prepareProposalDraftParcelSelection', vi.fn(async () => ({
            ids: ['almost-touching-a', 'almost-touching-b'],
            layers: [{ feature: {} }, { feature: {} }],
            complete: true
        })));
        install('areParcelsContiguous', vi.fn(() => ({ contiguous: true, components: 2 })));
        install('buildGeometryFromParcels', vi.fn(() => ({
            type: 'MultiPolygon',
            coordinates: [
                [[[15.9, 43.7], [15.91, 43.7], [15.9, 43.7]]],
                [[[15.92, 43.7], [15.93, 43.7], [15.92, 43.7]]]
            ]
        })));
        install('showStyledAlert', showStyledAlert);
        install('proposalDraftStore', { createDraft });

        delete require.cache[shellPath];
        require(shellPath);
        const result = await globalThis.instantCreateStructureFromSelection('park', [
            'almost-touching-a',
            'almost-touching-b'
        ]);

        expect(result).toBeNull();
        expect(showStyledAlert).toHaveBeenCalledOnce();
        expect(createDraft).not.toHaveBeenCalled();
    });

    it('preserves the whole-block selection when placement is refused', async () => {
        const { selectAndHighlightProposal, ClickStack, showStyledAlert, showEphemeralMessage, ProposalManager } = loadInstantCreate({ lands: false, replacement: true });

        const releaseEditorSeededMultiSelection = vi.fn();
        install('releaseEditorSeededMultiSelection', releaseEditorSeededMultiSelection);

        await globalThis.instantCreateProposalFromDraft('draft-park');

        expect(showStyledAlert).toHaveBeenCalledOnce();
        expect(showStyledAlert.mock.calls[0][0]).toContain('The live fabric could not be validated.');
        expect(showEphemeralMessage).not.toHaveBeenCalledWith('Geometry updated.', expect.anything(), 'success');
        expect(ProposalManager.updateProposalInPlace).not.toHaveBeenCalled();
        expect(selectAndHighlightProposal).not.toHaveBeenCalled();
        expect(ClickStack.showDesign).not.toHaveBeenCalled();
        expect(releaseEditorSeededMultiSelection).not.toHaveBeenCalled();
    });

    it('opens a structure in the click stack after it really lands', async () => {
        const { ClickStack, selectAndHighlightProposal, showStyledAlert, proposal } = loadInstantCreate({ lands: true });

        await globalThis.instantCreateProposalFromDraft('draft-park');

        expect(showStyledAlert).not.toHaveBeenCalled();
        expect(ClickStack.showDesign).toHaveBeenCalledWith(proposal.proposalId);
        expect(selectAndHighlightProposal).not.toHaveBeenCalled();
    });

    it('shows a thrown placement reason and keeps replacement edits without a success toast', async () => {
        const { showStyledAlert, showEphemeralMessage, proposal, ProposalManager } = loadInstantCreate({
            lands: false, throws: true, replacement: true, reason: 'Lake geometry could not be derived.'
        });

        const result = await globalThis.instantCreateProposalFromDraft('draft-park');

        expect(result).toBe(proposal.proposalId);
        expect(showStyledAlert.mock.calls[0][0]).toContain('Lake geometry could not be derived.');
        expect(showEphemeralMessage).not.toHaveBeenCalledWith('Geometry updated.', expect.anything(), 'success');
        expect(ProposalManager.updateProposalInPlace).not.toHaveBeenCalled();
    });

    it('announces a geometry edit only after replacement geometry lands', async () => {
        const { showStyledAlert, showEphemeralMessage, ProposalManager } = loadInstantCreate({ lands: true, replacement: true });

        await globalThis.instantCreateProposalFromDraft('draft-park');

        expect(showStyledAlert).not.toHaveBeenCalled();
        expect(showEphemeralMessage).toHaveBeenCalledWith('Geometry updated.', 4000, 'success');
        expect(ProposalManager.updateProposalInPlace).not.toHaveBeenCalled();
    });

    it('derives a published-source geometry fork without releasing the applied source', async () => {
        const source = { proposalId: 'source-lake', goal: 'lake', lifecycleStatus: 'published', applied: true };
        const { proposal, ProposalManager } = loadInstantCreate({ lands: true, replacement: true, publishedSource: source });

        await globalThis.instantCreateProposalFromDraft('draft-park');

        // The fork is applied by the one apply every proposal gets (ProposalManager.applyProposal).
        expect(ProposalManager.applyProposal).toHaveBeenCalledExactlyOnceWith(proposal.proposalId);
        expect(source.applied).toBe(true);
        expect(ProposalManager.updateProposalInPlace).not.toHaveBeenCalled();
    });

    it('releases the editor-seeded multi-select once the structure lands', async () => {
        // One-click structures have no design session to disarm the selection they seeded; the
        // selection tray used to stay on with nothing selected after a park was created.
        const { ClickStack } = loadInstantCreate({ lands: true });
        const releaseEditorSeededMultiSelection = vi.fn();
        install('releaseEditorSeededMultiSelection', releaseEditorSeededMultiSelection);

        await globalThis.instantCreateProposalFromDraft('draft-park');

        expect(releaseEditorSeededMultiSelection).toHaveBeenCalledOnce();
        expect(releaseEditorSeededMultiSelection.mock.invocationCallOrder[0])
            .toBeLessThan(ClickStack.showDesign.mock.invocationCallOrder[0]);
    });
});

// User decision 2026-10-17: "local should work in place … no need to change ids on every edit."
// Published and minted proposals are immutable; editing one forks a counterproposal.
describe('saving an edit of an existing record', () => {
    const localLake = () => ({ proposalId: 'own-lake', goal: 'lake', applied: true, createdAt: '2026-10-01T10:00:00.000Z' });

    it('saves an edit of a local record in place: the same id and no new record', async () => {
        const source = localLake();
        const { proposal, ProposalManager } = loadInstantCreate({ lands: true, editOf: source });

        const result = await globalThis.instantCreateProposalFromDraft('draft-park');

        expect(result).toBe('own-lake');
        expect(globalThis.proposalStorage.addProposal).not.toHaveBeenCalled();
        expect(ProposalManager.applyProposal).not.toHaveBeenCalled();
        expect(ProposalManager.updateProposalInPlace).toHaveBeenCalledExactlyOnceWith('own-lake', proposal, { unapplyIds: [], reorder: false });
        expect(globalThis.proposalDraftStore.consumeAfterPublish).toHaveBeenCalledWith('draft-park', 'own-lake');
    });

    it('still forks a counterproposal of a published source, which stays standing', async () => {
        const source = { ...localLake(), published: { cid: require('../../frontend/js/cid.js').cidOfObject({ schema: 'design/v1', title: 'Lake' }),
            publishedAt: '2026-10-21T12:00:00.000Z', apiBase: 'https://api.example.test' } };
        const { proposal, ProposalManager } = loadInstantCreate({ lands: true, editOf: source });

        const result = await globalThis.instantCreateProposalFromDraft('draft-park');

        expect(result).toBe(proposal.proposalId);
        expect(globalThis.proposalStorage.addProposal).toHaveBeenCalledExactlyOnceWith(proposal);
        expect(ProposalManager.updateProposalInPlace).not.toHaveBeenCalled();
        expect(source.applied).toBe(true);
    });

    it('names the proposals built on the changed ground and saves nothing when the user keeps editing', async () => {
        const source = localLake();
        const { ProposalManager } = loadInstantCreate({
            lands: true, editOf: source, dependents: [{ proposalId: 'block-1', title: 'Block on plot 2' }]
        });
        const confirm = vi.fn(async () => false);
        install('CbDialog', { confirm });
        install('openProposalDraftDesign', vi.fn(async () => true));

        await expect(globalThis.instantCreateProposalFromDraft('draft-park')).resolves.toBeNull();

        expect(confirm).toHaveBeenCalledOnce();
        expect(confirm.mock.calls[0][0]).toContain('Block on plot 2');
        expect(ProposalManager.updateProposalInPlace).not.toHaveBeenCalled();
        expect(globalThis.proposalStorage.addProposal).not.toHaveBeenCalled();
    });

    it('takes the confirmed dependents off the map with the save', async () => {
        const source = localLake();
        const { ProposalManager } = loadInstantCreate({
            lands: true, editOf: source, dependents: [{ proposalId: 'block-1', title: 'Block on plot 2' }]
        });
        install('CbDialog', { confirm: vi.fn(async () => true) });

        await expect(globalThis.instantCreateProposalFromDraft('draft-park')).resolves.toBe('own-lake');

        expect(ProposalManager.updateProposalInPlace).toHaveBeenCalledWith('own-lake', expect.anything(), { unapplyIds: ['block-1'], reorder: false });
    });
});
