// Unit tests for the versioned, multi-city proposal draft lifecycle.
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
    PROPOSAL_DRAFT_SCHEMA_VERSION,
    PROPOSAL_DRAFT_STORAGE_KEY,
    createProposalDraftStore
} = require('../../frontend/js/proposal-drafts.js');

function memoryStorage(initial = {}) {
    const values = new Map(Object.entries(initial));
    return {
        getItem: key => values.get(String(key)) ?? null,
        setItem: (key, value) => values.set(String(key), String(value)),
        removeItem: key => values.delete(String(key)),
        keys: () => [...values.keys()]
    };
}

function harness(options = {}) {
    let clock = new Date('2026-07-11T10:00:00.000Z').getTime();
    let nextId = 1;
    const storage = options.storage || memoryStorage();
    const store = createProposalDraftStore({
        storage,
        now: () => new Date(clock),
        idFactory: () => `draft-${nextId++}`,
        coalesceMs: 500,
        adapterRegistry: options.adapterRegistry
    });
    return {
        store,
        storage,
        advance(ms) { clock += ms; }
    };
}

describe('ProposalDraftStore', () => {
    it('resolves city aliases without loading every city’s parcel preferences on edit or restore', () => {
        const getAvailableCities = vi.fn();
        vi.stubGlobal('CityConfigManager', { getAvailableCities,
            resolveCityId: value => ['st', 'split'].includes(value.toLowerCase()) ? 'split' : null });
        try {
            const { store, storage } = harness();
            const draft = store.createDraft({ cityId: ' ST ', goal: 'park' });
            store.updateDraft(draft.id, { fields: { name: 'Garden' } });
            const restored = harness({ storage }).store.listDrafts({ cityId: 'st' });
            expect(restored[0]).toMatchObject({ cityId: 'split', fields: { name: 'Garden' } });
            expect(store.createDraft({ cityId: 'unlisted', goal: 'park' }).cityId).toBe('unlisted');
            expect(getAvailableCities).not.toHaveBeenCalled();
        } finally { vi.unstubAllGlobals(); }
    });

    it('creates source-linked drafts without exposing mutable source snapshots', () => {
        const { store } = harness();
        const source = {
            proposalId: 'proposal-7',
            city: 'zagreb',
            goal: 'park',
            title: 'Pocket park',
            description: 'Original',
            cadastreParcelIds: ['a', 'b'],
            geometry: { type: 'Polygon', coordinates: [] }
        };

        const draft = store.createDraftFromProposal(source);
        draft.sourceSnapshot.title = 'Mutated outside';
        draft.fields.name = 'Also outside';

        expect(store.getDraft(draft.id)).toMatchObject({
            schemaVersion: PROPOSAL_DRAFT_SCHEMA_VERSION,
            cityId: 'zagreb',
            goal: 'park',
            sourceLocalProposalId: 'proposal-7',
            fields: { name: 'Pocket park', selectedParcelIds: ['a', 'b'] },
            sourceSnapshot: { title: 'Pocket park' }
        });
    });

    it('takes a source\'s local key as its identity, never a chain token (designs are not minted, M3)', () => {
        const { store } = harness();
        expect(() => store.createDraftFromProposal({
            city: 'zagreb', goal: 'park', title: 'Pocket park', cadastreParcelIds: ['a'],
            chainProposalId: 'solana-devnet-7', onchain: { chainId: 'solana-devnet', proposalId: 'Acc' }
        })).toThrow(/no stable ID/);
        // Nor a server row's authored id or a content hash (M2): nothing writes them on a record.
        expect(() => store.createDraftFromProposal({
            city: 'zagreb', goal: 'park', title: 'Pocket park', cadastreParcelIds: ['a'],
            proposal_id: 'authored-7', hash: 'content-hash'
        })).toThrow(/no stable ID/);
        expect(store.listDrafts()).toEqual([]);
    });

    it('rejects source records without an explicit canonical goal', () => {
        const { store } = harness();
        expect(() => store.createDraftFromProposal({
            proposalId: 'unclassified-source', city: 'zagreb', type: 'park', proposalType: 'park',
            structureProposal: { kind: 'park' }, cadastreParcelIds: ['a']
        })).toThrow(/explicit canonical goal/);
        expect(store.listDrafts()).toEqual([]);
    });

    it('requires exact canonical goals on new drafts and never derives them from type labels', () => {
        const { store } = harness();
        expect(() => store.createDraft({ type: 'park' })).toThrow(/explicit canonical goal/);
        expect(() => store.createDraft({ proposalType: 'Park' })).toThrow(/explicit canonical goal/);
        expect(() => store.createDraft({ goal: 'Park' })).toThrow(/explicit canonical goal/);
        expect(store.createDraft({ goal: 'park', type: 'road' })).toMatchObject({ goal: 'park', proposalType: 'park' });
    });

    it('carries no terms or decision kind from the source: those belong to an agreement (M2)', () => {
        const { store } = harness();
        const draft = store.createDraftFromProposal({ proposalId: 'p-vote', city: 'zagreb', goal: 'park', kind: 'owner-vote', voteExpiryDays: 30,
            offer: 900, offerCurrency: 'EUR', isConditional: true, expiresAt: '2027-01-01T00:00:00.000Z', depositEnabled: true,
            approvalConfig: { schema: 'proposal-approval/v1' }, lens: ['member-a'], cadastreParcelIds: ['a'] });
        for (const key of ['kind', 'voteExpiryDays', 'offer', 'offerCurrency', 'isConditional', 'expiresAt', 'decayEnabled', 'depositEnabled', 'approvalConfig', 'lens']) {
            expect(draft.fields).not.toHaveProperty(key);
        }
        expect(draft.fields.name).toBe('');
    });

    it('persists multiple drafts across reload and filters them by city', () => {
        const first = harness();
        first.store.createDraft({ cityId: 'zagreb', goal: 'park', fields: { name: 'Z1' } });
        first.store.createDraft({ cityId: 'split', goal: 'square', fields: { name: 'S1' } });

        const restored = createProposalDraftStore({ storage: first.storage });

        expect(restored.listDrafts()).toHaveLength(2);
        expect(restored.listDrafts({ cityId: 'zagreb' }).map(draft => draft.fields.name)).toEqual(['Z1']);
        expect(restored.listDrafts({ cityId: 'split' }).map(draft => draft.fields.name)).toEqual(['S1']);
        expect(restored.getActiveDraft().fields.name).toBe('S1');
    });

    it('resumes the existing draft for a source instead of duplicating it', () => {
        const { store } = harness();
        const source = { proposalId: 'p1', city: 'zagreb', goal: 'park', title: 'A', cadastreParcelIds: ['1'] };
        const first = store.createDraftFromProposal(source);
        store.updateDraft(first.id, { fields: { name: 'Edited' } });

        const resumed = store.createDraftFromProposal({ ...source, title: 'Server refresh' });

        expect(resumed.id).toBe(first.id);
        expect(resumed.fields.name).toBe('Edited');
        expect(store.listDrafts()).toHaveLength(1);
    });

    it('does not load a retired corridor draft record', () => {
        const retiredKey = 'consensus-builder.active-corridor-draft.v1';
        const storage = memoryStorage({
            [retiredKey]: JSON.stringify({
                kind: 'road',
                cityId: 'nyc',
                dirty: true,
                updatedAt: '2026-07-10T12:00:00.000Z',
                sourceProposalId: 'road-source',
                copySource: { proposalId: 'road-source', name: 'Broadway', prefill: { description: 'Extend it' } },
                seed: {
                    centerline: [[{ lat: 40.7, lng: -74 }, { lat: 40.71, lng: -73.99 }]],
                    segmentIds: ['segment-1'],
                    width: 14,
                    sidewalkWidth: 2
                }
            })
        });

        const { store } = harness({ storage });

        expect(store.listDrafts()).toEqual([]);
        expect(storage.getItem(retiredKey)).not.toBeNull();
    });

    it('does not read the retired v2 draft key', () => {
        const retiredKey = 'consensus-builder.proposal-drafts.v2';
        const storage = memoryStorage({
            [retiredKey]: JSON.stringify({ schemaVersion: 2, drafts: [{ id: 'draft-v2', goal: 'park' }] })
        });
        const { store } = harness({ storage });

        expect(store.listDrafts()).toEqual([]);
        expect(storage.getItem(retiredKey)).not.toBeNull();
        expect(storage.getItem(PROPOSAL_DRAFT_STORAGE_KEY)).toBeNull();
    });

    it('discards invalid storage and starts with an empty usable store', () => {
        const storage = memoryStorage({ [PROPOSAL_DRAFT_STORAGE_KEY]: '{not-json' });
        const { store } = harness({ storage });

        expect(store.listDrafts()).toEqual([]);
        expect(storage.getItem(PROPOSAL_DRAFT_STORAGE_KEY)).toBeNull();
        expect(storage.keys().some(key => key.startsWith(`${PROPOSAL_DRAFT_STORAGE_KEY}.corrupt.`))).toBe(false);
        expect(() => store.createDraft({ cityId: 'zagreb', goal: 'park', fields: { name: 'Recovered' } })).not.toThrow();
        expect(store.listDrafts()).toHaveLength(1);
    });

    it('does not load a draft envelope from another schema', () => {
        const storage = memoryStorage({
            [PROPOSAL_DRAFT_STORAGE_KEY]: JSON.stringify({
                schemaVersion: PROPOSAL_DRAFT_SCHEMA_VERSION - 1,
                drafts: [{ id: 'old-draft', fields: { parentParcelIds: ['HR-1'] } }]
            })
        });
        const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});

        const { store } = harness({ storage });

        expect(store.listDrafts()).toEqual([]);
        expect(storage.getItem(PROPOSAL_DRAFT_STORAGE_KEY)).toBeNull();
        warning.mockRestore();
    });

    it('discards current-schema records that do not carry an exact canonical goal', () => {
        const storage = memoryStorage({
            [PROPOSAL_DRAFT_STORAGE_KEY]: JSON.stringify({
                schemaVersion: PROPOSAL_DRAFT_SCHEMA_VERSION,
                drafts: [
                    { id: 'valid', goal: 'park' },
                    { id: 'type-only', type: 'park' },
                    { id: 'label-goal', goal: 'Park' }
                ],
                activeDraftId: 'type-only'
            })
        });
        const { store } = harness({ storage });

        expect(store.listDrafts().map(draft => draft.id)).toEqual(['valid']);
        expect(store.getActiveDraft()).toBeNull();
    });

    it('coalesces rapid editor changes into one undo step and supports redo', () => {
        const { store, advance } = harness();
        const draft = store.createDraft({ cityId: 'zagreb', goal: 'buildings', fields: { name: 'Block' }, editorPayload: { height: 3 } });

        store.updateDraft(draft.id, { editorPayload: { height: 4 } }, { coalesceKey: 'height-slider' });
        advance(100);
        store.updateDraft(draft.id, { editorPayload: { height: 5 } }, { coalesceKey: 'height-slider' });
        expect(store.getDraft(draft.id).history.past).toHaveLength(1);

        advance(1000);
        store.updateDraft(draft.id, { editorPayload: { height: 6 } }, { coalesceKey: 'height-slider' });
        expect(store.getDraft(draft.id).history.past).toHaveLength(2);

        expect(store.undoDraft(draft.id).editorPayload.height).toBe(5);
        expect(store.undoDraft(draft.id).editorPayload.height).toBe(3);
        expect(store.redoDraft(draft.id).editorPayload.height).toBe(5);
    });

    it('deletes one draft without leaking active state into another', () => {
        const { store } = harness();
        const first = store.createDraft({ cityId: 'zagreb', goal: 'park', fields: { name: 'One' } });
        const second = store.createDraft({ cityId: 'zagreb', goal: 'square', fields: { name: 'Two' } });

        expect(store.deleteDraft(second.id)).toBe(true);
        expect(store.getActiveDraft()).toBeNull();
        expect(store.getDraft(first.id).fields.name).toBe('One');
    });

    it('preserves the review checkpoint when a draft is closed and resumed', () => {
        const { store } = harness();
        const draft = store.createDraft({
            cityId: 'zagreb',
            goal: 'park',
            fields: { name: 'Reviewable park', selectedParcelIds: ['1'] }
        });

        store.setDraftState(draft.id, 'review');
        store.clearActiveDraft();

        expect(store.resumeDraft(draft.id).state).toBe('review');
        expect(store.getActiveDraft().state).toBe('review');
    });

    it('uses adapter validation and serialization while preserving replacement provenance', () => {
        const adapter = {
            key: 'park',
            canEdit: () => true,
            draftFromProposal: proposal => ({
                fields: { name: proposal.title },
                editorPayload: { geometry: proposal.geometry }
            }),
            validate: draft => ({
                valid: draft.fields.name.length > 2,
                errors: draft.fields.name.length > 2 ? [] : [{ code: 'short-name', message: 'Name is too short.' }]
            }),
            serializeProposal: draft => ({
                goal: draft.goal,
                title: draft.fields.name,
                geometry: draft.editorPayload.geometry,
                cadastreParcelIds: draft.fields.cadastreParcelIds
            })
        };
        const { store } = harness({ adapterRegistry: { get: key => key === 'park' ? adapter : null } });
        const draft = store.createDraftFromProposal({
            proposalId: 'source-park', city: 'zagreb', goal: 'park', title: 'Park', cadastreParcelIds: ['1'], geometry: { type: 'Polygon' }
        });

        const proposal = store.buildProposalFromDraft(draft.id);
        expect(proposal).toMatchObject({
            title: 'Park',
            proposalDraftId: draft.id
        });
        expect(proposal.proposalOrigin).toEqual({
            relation: 'revision',
            source: { kind: 'local', localProposalId: 'source-park' },
            title: 'Park'
        });
        expect(proposal.proposalId).toBeUndefined();
    });

    it('strips the source\'s publication mark — an edit is a new design with its own CID, linked to its source', () => {
        // No adapter → the fallback merge copies sourceSnapshot wholesale, which carries the source's
        // publication mark; without the explicit strip the "new" design would claim the source's CID
        // (plan-design-agreement.md, M2) and Share would treat it as published. Designs are not minted
        // (M3): the publication mark is the only published identity there is.
        const { store } = harness({ adapterRegistry: { get: () => null } });
        const SOURCE_CID = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq';
        const draft = store.createDraftFromProposal({
            localPurchaseSimulation: { buyerAgentId: 'buyer' },
            proposalId: 'source-x', city: 'zagreb', goal: 'park',
            published: { cid: SOURCE_CID, publishedAt: '2026-10-21T10:00:00.000Z', apiBase: 'https://api.example.test' },
            title: 'Park', cadastreParcelIds: ['1'], geometry: { type: 'Polygon' }
        });
        const proposal = store.buildProposalFromDraft(draft.id, { allowInvalid: true });
        expect(proposal).toBeTruthy();
        expect(proposal.title).toBe('Park');
        expect(proposal).not.toHaveProperty('published');
        expect(proposal.origin).toEqual({ cid: SOURCE_CID });
        expect(draft.sourceSnapshot).not.toHaveProperty('localPurchaseSimulation');
        expect(proposal).not.toHaveProperty('localPurchaseSimulation');
        expect(proposal.proposalId).toBeUndefined();
    });

    it('links a design built from a published one by that design\'s CID, and keeps a local source\'s link', () => {
        // Fork design records origin.cid (plan-design-agreement.md, M2): the design it came from,
        // never the one its source came from.
        const SOURCE_CID = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq';
        const GRANDPARENT_CID = 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku';
        const { store } = harness({ adapterRegistry: { get: () => null } });
        const base = { city: 'zagreb', goal: 'park', title: 'Park', cadastreParcelIds: ['1'], geometry: { type: 'Polygon' }, origin: { cid: GRANDPARENT_CID } };
        const fromPublished = store.createDraftFromProposal({ ...base, proposalId: 'source-published',
            published: { cid: SOURCE_CID, publishedAt: '2026-10-21T10:00:00.000Z', apiBase: 'https://api.example.test' } });
        const fork = store.buildProposalFromDraft(fromPublished.id, { allowInvalid: true });
        expect(fork.origin).toEqual({ cid: SOURCE_CID });
        expect(fork).not.toHaveProperty('published');
        const fromLocal = store.createDraftFromProposal({ ...base, proposalId: 'source-local' });
        expect(store.buildProposalFromDraft(fromLocal.id, { allowInvalid: true }).origin).toEqual({ cid: GRANDPARENT_CID });
    });

    it('wipeAll erases every draft and the unload flush cannot resurrect the storage key', () => {
        const { store, storage } = harness();
        store.createDraft({ cityId: 'zagreb', goal: 'road-track', fields: { name: 'Drawn road' } });
        store.createDraft({ cityId: 'split', goal: 'park', fields: { name: 'Park' } });
        expect(storage.getItem(PROPOSAL_DRAFT_STORAGE_KEY)).not.toBeNull();

        expect(store.wipeAll()).toBe(true);

        expect(store.listDrafts()).toEqual([]);
        expect(store.getActiveDraft()).toBeNull();
        expect(storage.getItem(PROPOSAL_DRAFT_STORAGE_KEY)).toBeNull();

        // The pagehide/beforeunload handlers call flush(); after a wipe that must be a no-op.
        store.flush();
        expect(storage.getItem(PROPOSAL_DRAFT_STORAGE_KEY)).toBeNull();

        // A store created after the wiped session sees nothing.
        expect(createProposalDraftStore({ storage }).listDrafts()).toEqual([]);
    });

    it('still records deleting the last draft even though the store becomes empty', () => {
        const { store, storage } = harness();
        const draft = store.createDraft({ cityId: 'zagreb', goal: 'park', fields: { name: 'Only one' } });

        store.deleteDraft(draft.id);
        store.flush();

        expect(createProposalDraftStore({ storage }).listDrafts()).toEqual([]);
    });

    it('keeps failed publishing recoverable and reuses the idempotency operation on retry', () => {
        const { store } = harness();
        const draft = store.createDraft({ cityId: 'zagreb', goal: 'park', fields: { name: 'Park', selectedParcelIds: ['1'] } });

        const publishing = store.markPublishing(draft.id);
        const failed = store.markPublishFailed(draft.id, Object.assign(new Error('Wallet rejected'), { code: 4001 }));
        const retrying = store.markPublishing(draft.id);

        expect(failed).toMatchObject({ state: 'error', publish: { error: { message: 'Wallet rejected', code: 4001 } } });
        expect(retrying.publish.operationId).toBe(publishing.publish.operationId);
        expect(store.getDraft(draft.id)).not.toBeNull();

        const receipt = store.consumeAfterPublish(draft.id, 'replacement-9');
        expect(store.getDraft(draft.id)).toBeNull();
        expect(store.consumeAfterPublish(draft.id, 'replacement-9')).toEqual(receipt);
    });

    // A live autosave carrying a very large/complex geometry can blow the localStorage quota. That
    // must degrade to "kept in memory only", never throw into the caller — a raw QuotaExceededError
    // once reached the status bar and aborted the block-building flow mid-edit.
    it('does not throw when the storage write fails (e.g. quota exceeded)', () => {
        const quotaStorage = memoryStorage();
        quotaStorage.setItem = () => {
            const err = new Error(`Setting the value of '${PROPOSAL_DRAFT_STORAGE_KEY}' exceeded the quota.`);
            err.name = 'QuotaExceededError';
            throw err;
        };
        const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { store } = harness({ storage: quotaStorage });

        let draft;
        expect(() => { draft = store.createDraft({ cityId: 'zagreb', goal: 'buildings', fields: { name: 'Huge block' } }); }).not.toThrow();
        // The draft still exists in memory — editing is unaffected, only persistence was lost.
        expect(store.getDraft(draft.id)).not.toBeNull();
        expect(() => store.updateDraft(draft.id, { editorPayload: { giant: 'x'.repeat(1000) } })).not.toThrow();
        expect(store.getDraft(draft.id).editorPayload.giant).toHaveLength(1000);
        store.validateDraft(draft.id);
        expect(warning).toHaveBeenCalledTimes(1);
        warning.mockRestore();
    });

    it('persists a large draft by trimming only its stored undo history', () => {
        const storage = memoryStorage();
        const write = storage.setItem;
        storage.setItem = (key, value) => {
            if (String(value).length > 5000) {
                const error = new Error('Draft storage quota exceeded.');
                error.name = 'QuotaExceededError';
                throw error;
            }
            write(key, value);
        };
        const { store, advance } = harness({ storage });
        const draft = store.createDraft({
            cityId: 'zagreb',
            goal: 'buildings',
            fields: { name: 'Large recoverable block', selectedParcelIds: ['parcel-1'] },
            editorPayload: { giantGeometry: 'x'.repeat(1800), step: 0 }
        });

        for (let step = 1; step <= 8; step += 1) {
            advance(1000);
            store.updateDraft(draft.id, { editorPayload: { step } });
        }

        expect(store.getDraft(draft.id).history.past).toHaveLength(8);
        const persisted = JSON.parse(storage.getItem(PROPOSAL_DRAFT_STORAGE_KEY));
        expect(persisted.drafts[0].history.past).toEqual([]);

        const restored = createProposalDraftStore({ storage });
        expect(restored.getDraft(draft.id).editorPayload).toMatchObject({ step: 8 });
        expect(restored.getDraft(draft.id).editorPayload.giantGeometry).toHaveLength(1800);
    });
});

// The store's own validator (no adapter): a draft needs ground — a site, its own geometry or
// selected parcels — and a site draft builds a record with an empty declaration (PARCEL-OPTIONAL.md,
// phase 2). Since M2 no goal is an act on parcels, so a site places every goal.
describe('site-first drafts in the store', () => {
    const SITE = {
        type: 'MultiPolygon',
        coordinates: [[[[15.97, 45.8], [15.9705, 45.8], [15.9705, 45.8004], [15.97, 45.8004], [15.97, 45.8]]]]
    };

    it('reports missing-site for a draft without ground, and never asks a site draft for parcels', () => {
        const { store } = harness();
        const park = store.createDraft({ goal: 'park', fields: { name: 'Park', selectedParcelIds: [] } });
        expect(store.validateDraft(park.id).validation.errors.map(error => error.code)).toEqual(['missing-site']);
        const transfer = store.createDraft({ goal: 'ownership-transfer', fields: { name: 'Sell', selectedParcelIds: [], site: SITE } });
        expect(store.validateDraft(transfer.id).validation.errors.map(error => error.code)).toEqual([]);
        const parcels = store.createDraft({ goal: 'ownership-transfer', fields: { name: 'Sell', selectedParcelIds: ['k9'] } });
        expect(store.validateDraft(parcels.id).validation.errors.map(error => error.code)).toEqual([]);
    });

    it('builds a site draft into a record with its site and no declaration', () => {
        const { store } = harness();
        const draft = store.createDraft({
            goal: 'park',
            fields: { name: 'Park', selectedParcelIds: [], site: SITE },
            editorPayload: {}
        });
        expect(store.validateDraft(draft.id).validation.valid).toBe(true);
        const record = store.buildProposalFromDraft(draft.id);
        expect(record.site).toEqual(SITE);
        expect(record.cadastreParcelIds).toEqual([]);
    });

    it('builds a drawn road on bare ground as a view the land check reads (the seam Finish crosses)', () => {
        // The real road adapter serializes the draft, as the drawing tool's Finish does. It reads
        // corridor-profile's globals and turf, put on window by the page.
        Object.assign(globalThis, require('../../frontend/js/corridor-profile.js'));
        globalThis.turf = require('@turf/turf');
        const { registry } = require('../../frontend/js/proposal-editor-adapters.js');
        const { store } = harness({ adapterRegistry: registry });
        const segment = [{ lat: 45.8001, lng: 15.9820 }, { lat: 45.8004, lng: 15.9823 }];
        const draft = store.createDraft({
            cityId: 'zagreb', goal: 'road-track', proposalType: 'Road',
            fields: { name: '', parentParcelIds: [] },
            editorPayload: { kind: 'road', definition: {
                points: [segment], segments: [segment], segmentIds: [null], width: 10, tunnels: [],
                polygon: { type: 'Polygon', coordinates: [[[15.98195, 45.80005], [15.98235, 45.80035], [15.98240, 45.80030], [15.98200, 45.80000], [15.98195, 45.80005]]] },
                metadata: { isCorridor: true, isRoad: true }
            } }
        });
        const proposal = store.buildProposalFromDraft(draft.id, { allowInvalid: true });
        expect(proposal.cadastreParcelIds).toEqual([]);
        const definition = proposal.roadProposal.definition;
        expect(definition.points).toEqual([segment]);
        expect(definition.osm).toBeUndefined();
    });

    it('carries the site and tolerance of a source record into its draft', () => {
        const { store } = harness();
        const draft = store.createDraftFromProposal({ proposalId: 'p-site', goal: 'park', title: 'Park', site: SITE, toleranceM: 0.02, cadastreParcelIds: [] });
        expect(draft.fields.site).toEqual(SITE);
        expect(draft.fields.toleranceM).toBe(0.02);
    });
});
