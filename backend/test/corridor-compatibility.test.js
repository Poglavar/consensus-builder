import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { cidOfObject } from '../cid.js';
import { convertInventory } from '../scripts/migrate-corridors.mjs';
import { convertFile } from '../scripts/convert-corridor-file.mjs';
import { prepareDesign } from '../routes/designs.js';
import { designContent } from './helpers/content-fixtures.js';
const require = createRequire(import.meta.url);
const format = require('../../frontend/js/corridor-format.js');
const form = require('../../frontend/js/corridor-osm-form.js');
const imports = require('../../frontend/js/corridor-import.js');
const files = require('../../frontend/js/design-file-exports.js');
const row = content => ({ content, cid: cidOfObject(content) });
const track = { latlngs: [[45.81, 15.97], [45.82, 15.97]], gauge: 'g1435', levels: [-1, -1], trackCount: 2,
    verticalProfile: { inputRevision: 'example', stepM: 10, elevAslM: [112, 113, 113.5], terrainAslM: [121, 122, 123] } };
const data = { version: 15, tracks: [track], lines: [{ trackIndex: 0, trainCount: 3 }], stations: [], transferLinks: [] };
function importedTrack() {
    const json = JSON.stringify(format.encodeProject(data));
    const parsed = imports.formatFor('transit-project.json', 'osm', json).parse(json);
    return imports.recordsFromImport(parsed)[0];
}
describe('road and rail interoperability', () => {
    it('keeps a monorail through both the drawing view and the OSM JSON download', () => {
        const doc = { id: 22, project_data: format.encodeProject({ ...data, tracks: [{ ...track, gauge: 'monorail', trackCount: 1 }] }) };
        const json = JSON.stringify(doc);
        const [record] = imports.recordsFromImport(imports.formatFor('transit-project.json', 'osm', json).parse(json));
        const stored = form.toRecord(record.roadProposal.definition);
        expect(form.toRecord(form.toView(stored)).osm.elements.at(-1).tags.railway).toBe('monorail');
        const reopened = format.importProject(JSON.parse(files.downloadsFor(record)[0].text));
        expect(reopened.tracks[0].gauge).toBe('monorail');
        expect(reopened.corridorSource.projectId).toBe(22);
    });
    it('takes an exported Prijevoz project through UGT and back with its solved profile and services', () => {
        const record = importedTrack();
        const view = record.roadProposal.definition;
        expect(view.points[0].map(p => p.level)).toEqual([-1, -1]);
        expect(view.profile.strips.map(s => s.gauge)).toEqual([1435, 1435]);
        const original = structuredClone(view.engineering);
        const [file] = files.downloadsFor(record);
        const reopened = format.importProject(JSON.parse(file.text));
        expect(reopened.tracks[0]).toMatchObject(track);
        expect(reopened.lines).toEqual(data.lines);
        expect(view.engineering).toEqual(original);
        view.points[0][0].lat += 0.1;
        expect(() => form.toRecord(view)).toThrow(/invalidate/);
    });
    it('binds a truly underground stored design to no parcels and refuses a forged claim', async () => {
        const view = importedTrack().roadProposal.definition;
        view.surfaceLandClaim = 'empty';
        const content = designContent({ goal: 'road-track', site: null, roadProposal: { definition: form.toRecord(view) } });
        delete content.structureProposal;
        const db = { query: async () => ({ rows: [] }) };
        const prepared = await prepareDesign(db, row(content));
        expect(prepared.refusal).toBeUndefined();
        expect(prepared.prepared.binding.parcels).toEqual([]);
        expect(prepared.prepared.site).toBeNull();
        content.roadProposal.definition.osm.elements[0].tags['cb:level'] = '0';
        expect((await prepareDesign(db, row(content))).refusal.status).toBe(400);
    });
    it('converts an expanded design once, preserves the building and rekeys the plan schedule', () => {
        const design = row({ roadProposal: { definition: { points: [[{lat: 45, lng: 15}, {lat: 46, lng: 15}]], width: 7 } } });
        const building = row({ buildingProposal: {} });
        const plan = row({ schema: 'plan/v1', title: 'Mixed', view: { at: '45,15,12', mode: '2d' },
            designCids: [design.cid, building.cid].sort(), schedule: { [design.cid]: { start: '2027-01', end: '2027-06' } } });
        const { changes, blockers } = convertInventory([design, building], [plan]);
        expect(blockers).toEqual([]);
        expect(changes).toHaveLength(2);
        expect(changes[1].content.designCids).toEqual([changes[0].cid, building.cid].sort());
        expect(changes[1].content.schedule[changes[0].cid]).toEqual(plan.content.schedule[design.cid]);
        expect(convertInventory([changes[0], building], [changes[1]])).toEqual({ changes: [], blockers: [] });
        expect(convertInventory([design], [plan]).blockers).toHaveLength(1);
        const source = { sourceId: 'osm', snapshotId: null };
        const file = { schema: 'ugt-plan-file/v1', plan: plan.content, designSources: { [design.cid]: source },
            designs: plan.content.designCids.map(id => id === building.cid ? building : design) };
        const converted = convertFile(file);
        expect(converted.designSources[changes[0].cid]).toEqual(source);
        expect(converted.designs.map(d => d.cid)).toEqual(converted.plan.designCids);
        expect(convertFile(converted)).toEqual(converted);
        expect(convertFile(data)).toEqual(format.encodeProject(data));
    });
});
