// Check the draft the editor actually opens, including indexed designs that store the
// typology only in the design/v1 building payload.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const DesignRecord = require('../../frontend/js/design-record.js');
const DesignSync = require('../../frontend/js/proposals/design-sync.js');
const Cid = require('../../frontend/js/cid.js');

const { registry } = require('../../frontend/js/proposal-editor-adapters.js');

function draftFor(source) {
    return registry.get(source).draftFromProposal(source);
}

const site = { type: 'Polygon', coordinates: [[[15.96, 45.8], [15.961, 45.8], [15.961, 45.801], [15.96, 45.801], [15.96, 45.8]]] };
const rowDesign = () => ({
    proposalId: 'row-1', goal: 'buildings', primaryType: 'Urban Rule', typologyType: 'row', title: 'Row houses', site,
    createdAt: '2026-10-21T10:00:00.000Z', buildingProposal: { typologyType: 'row', parameters: { typology: 'row' } }
});

describe('building design drafts', () => {
    it('opens a fork with the typology its source was drawn with', () => {
        expect(draftFor(rowDesign()).editorPayload.typology).toBe('row');
        expect(draftFor({ ...rowDesign(), typologyType: 'parcelBased' }).editorPayload.typology).toBe('parcelBased');
        expect(draftFor({ ...rowDesign(), typologyType: 'tower', buildingProposal: {} }).editorPayload.typology).toBe('block');
        expect(draftFor({ goal: 'buildings' }).editorPayload.typology).toBe('block');
        expect(draftFor({ goal: 'row' }).editorPayload.typology).toBe('row');
        expect(draftFor({ goal: 'park' }).editorPayload).not.toHaveProperty('typology');
    });

    it('keeps the typology of a design read back from the index', () => {
        const content = DesignRecord.published(rowDesign());
        expect(content).not.toHaveProperty('typologyType');
        const imported = DesignSync.localDesignFromRow({ cid: Cid.cidOfObject(content), content, createdAt: '2026-10-21T12:00:00.000Z' },
            { apiBase: 'https://api.example.test' });
        expect(imported.typologyType).toBeUndefined();
        expect(draftFor(imported)).toMatchObject({ adapterKey: 'row', editorPayload: { typology: 'row' } });
    });
});
