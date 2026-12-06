// Unit tests for frontend/js/buildings/building-fact-sources.js: the building source's own record and a
// height survey as fact sources, a city's list of them (declared, or the default), and withFacts, the
// one question callers ask: building records back stating the resolved height and storeys and nothing
// else, whichever source stated each, each source asked once a session and about all the buildings in
// one call.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Sources = require('../../frontend/js/buildings/building-fact-sources.js');

const SURVEY = { id: 'test-lidar-1m', name: 'Test LiDAR, 1 m', adapter: 'wcs-surface-terrain' };
Sources.registerSurveys([SURVEY]);
const square = (lng, lat) => ({ type: 'Polygon', coordinates: [[[lng, lat], [lng + 0.0001, lat], [lng + 0.0001, lat + 0.0001], [lng, lat + 0.0001], [lng, lat]]] });
// Map features as the building cells give them, and a flat entry as raised-existing-buildings.js makes one.
const feature = (id, properties = {}) => ({ type: 'Feature', properties: { id, source: 'osm', ...properties }, geometry: square(-0.39, 51.58) });
const MEASURED = { heightM: 8.49, eaveM: 5.9, confidence: 'high', survey: { id: SURVEY.id, name: SURVEY.name }, surveyedFrom: '2019-01-12', surveyedTo: '2022-03-04' };
// A measurer over a table key → result, recording each call's ids.
function measurer(table) {
    const calls = [];
    return { calls, measure: async buildings => { calls.push(buildings.map(b => b.id)); return new Map(buildings.map(b => [b.id, table[b.id] || { rejection: 'no-building-seen', survey: MEASURED.survey }])); } };
}
const session = (table, options = {}) => {
    const fake = measurer(table);
    return { fake, facts: Sources.createSession({ measure: fake.measure, cityConfig: () => options.city || null, ...options }) };
};

describe('a roof the survey reads', () => {
    it('states the eaves only where it read the roof\'s edge, and never the roof\'s shape, which stays its source\'s word', async () => {
        // The measurer marks eaves it read from the roof's edge (`eaveRead`); without the mark `eaveM` is the percentile's.
        const table = { 'osm:w1': { ...MEASURED, eaveM: 5.3, eaveRead: true, roof: 'pitched', slidM: [-4, 3] },
            'osm:w2': { ...MEASURED, eaveM: 8.3, eaveRead: true, roof: 'flat' }, 'osm:w3': { ...MEASURED, roof: null } };
        const { facts } = session(table);
        const answer = await facts.get(['w1', 'w2', 'w3'].map(id => ({ key: `osm:${id}`, geometry: square(-0.39, 51.58), record: feature(id) })), ['eave_m']);
        // A pitched roof's eaves from its slope, with what the survey read and how far it slid the outline as evidence.
        expect(answer.get('osm:w1').eave_m).toMatchObject({ state: 'known', value: 5.3, fact: { basis: 'measured', sourceId: SURVEY.id, detail: { survey: { roof: 'pitched', slidM: [-4, 3] } } } });
        // A flat roof's walls end at its edge, near its top. A roof it could not read has no eaves stated: the percentile's 5.9 m stays evidence.
        expect(answer.get('osm:w2').eave_m).toMatchObject({ state: 'known', value: 8.3 });
        expect(answer.get('osm:w3').eave_m.state).toBe('unknown');
        expect(Sources.adapters['wcs-surface-terrain'](SURVEY, { measure: async () => new Map() }).fields).toEqual(['height_m', 'eave_m']);
        const fields = ['height_m', 'storeys', 'eave_m'];
        const [read, unread] = await facts.withFacts([feature('w1', { roof_shape: 'gabled' }), feature('w3', { eave_m: 3 })], { fields, keyOf: record => `osm:${record.properties.id}` });
        expect(read.properties).toMatchObject({ height_m: 8.49, eave_m: 5.3, roof_shape: 'gabled', height_survey: { roof: 'pitched', slidM: [-4, 3] } });
        // Eaves no listed source states are cleared.
        expect(unread.properties).toMatchObject({ height_m: 8.49, eave_m: null });
        // Asked only for a height and storeys, a record is not given eaves.
        const [plain] = await facts.withFacts([feature('w1')], { keyOf: record => `osm:${record.properties.id}` });
        expect(plain.properties).not.toHaveProperty('eave_m');
    });
});

describe('the building source\'s own record', () => {
    it('states the height and storeys its entry gives, as numbers or text, under the source\'s own name', async () => {
        const { facts } = session({});
        const answer = await facts.get([
            { key: 'osm:w1', record: feature('w1', { height_m: 9, floors: '3' }) },
            { key: 'gdi-3d:77', record: { id: 'gdi-3d:77', source: 'gdi-3d', height_m: '14.2', floors: null } },
            { key: 'osm:w2', record: feature('w2', { height_m: null, floors: 0 }) }
        ], ['height_m', 'storeys'], { config: { buildings: { facts: ['building-source'] } } });
        expect(answer.get('osm:w1').height_m).toMatchObject({ state: 'known', value: 9, fact: { via: 'building-source', sourceId: 'osm', basis: 'stated', raw: 9 } });
        expect(answer.get('osm:w1').storeys).toMatchObject({ value: 3, fact: { key: 'floors', raw: '3' } });
        expect(answer.get('gdi-3d:77').height_m).toMatchObject({ value: 14.2, fact: { sourceId: 'gdi-3d' } });
        // Null, empty and zero are "not stated", never a height of 0.
        expect(answer.get('osm:w2').height_m).toMatchObject({ state: 'unknown', value: null });
        expect(answer.get('osm:w2').storeys.state).toBe('unknown');
    });

    it('reads a provider\'s own feature by what it states, never by a height worked out from its storeys', async () => {
        const { facts } = session({});
        // osm-reference.js: height_m is the tagged height, else storeys × 3 m; measured_height_m and levels are the facts.
        const levelsOnly = { type: 'Feature', id: 'w7', properties: { osm_id: 'w7', height_m: 6, measured_height_m: null, levels: 2 }, geometry: square(-0.39, 51.58) };
        const tagged = { type: 'Feature', id: 'w8', properties: { osm_id: 'w8', height_m: 7.5, measured_height_m: 7.5, levels: null }, geometry: square(-0.39, 51.58) };
        const answer = await facts.get([{ key: 'osm:w7', record: levelsOnly }, { key: 'osm:w8', record: tagged }], ['height_m', 'storeys'], { config: { buildings: { facts: ['building-source'] } } });
        expect(answer.get('osm:w7').height_m.state).toBe('unknown');
        expect(answer.get('osm:w7').storeys).toMatchObject({ value: 2, fact: { key: 'levels' } });
        expect(answer.get('osm:w8').height_m).toMatchObject({ value: 7.5, fact: { key: 'measured_height_m', basis: 'stated' } });
    });

    it('does not take a height another source\'s fact was written over it for its own', async () => {
        const { facts } = session({});
        const filled = feature('w1', { height_m: 8.49, height_source: 'measured', height_survey: { id: SURVEY.id } });
        const answer = await facts.get([{ key: 'osm:w1', record: filled }], ['height_m'], { config: { buildings: { facts: ['building-source'] } } });
        expect(answer.get('osm:w1').height_m.state).toBe('unknown');
    });
});

describe('a height survey as a source', () => {
    it('measures every building asked about in one call and says why it has none for a building', async () => {
        const { facts, fake } = session({ 'osm:w1': MEASURED, 'osm:w3': { rejection: 'outside-surveys' } });
        const buildings = ['w1', 'w2', 'w3'].map(id => ({ key: `osm:${id}`, geometry: square(-0.39, 51.58), record: feature(id) }));
        const answer = await facts.get([...buildings, { key: 'osm:w4', geometry: null, record: {} }], ['height_m', 'eave_m'], { config: { buildings: { facts: [SURVEY.id] } } });
        expect(fake.calls).toEqual([['osm:w1', 'osm:w2', 'osm:w3']]);
        expect(answer.get('osm:w1').height_m).toMatchObject({ state: 'known', value: 8.49,
            fact: { via: SURVEY.id, sourceId: SURVEY.id, sourceName: SURVEY.name, basis: 'measured', asOf: '2022-03-04',
                detail: { survey: { id: SURVEY.id, name: SURVEY.name, eaveM: 5.9, confidence: 'high', surveyedFrom: '2019-01-12', surveyedTo: '2022-03-04' } } } });
        // This roof was not read: the percentile's eave stays in the evidence above and is not stated as the eaves.
        expect(answer.get('osm:w1').eave_m).toMatchObject({ state: 'unknown', value: null });
        expect(answer.get('osm:w2').height_m.misses).toEqual([{ sourceId: SURVEY.id, sourceName: SURVEY.name, code: 'no-building-seen', message: 'The survey sees no building there.' }]);
        expect(answer.get('osm:w3').height_m.misses[0].code).toBe('outside-surveys');
        expect(answer.get('osm:w4').height_m.misses[0].code).toBe('no-footprint');
    });

    it('leaves a building the survey could not answer for unanswered, to be asked again, never "no height"', async () => {
        let clock = 0;
        const table = { 'osm:w1': { rejection: 'survey-unavailable' } };
        const { facts, fake } = session(table, { storeOptions: { now: () => clock } });
        const config = { buildings: { facts: [SURVEY.id, 'building-source'] } };
        const one = [{ key: 'osm:w1', geometry: square(-0.39, 51.58), record: feature('w1', { height_m: 7 }) }];
        const first = await facts.get(one, ['height_m'], { config });
        // The record's own height stands meanwhile, and the answer says the survey did not answer.
        expect(first.get('osm:w1').height_m).toMatchObject({ state: 'known', value: 7, degraded: true, misses: [{ sourceId: SURVEY.id, code: 'unavailable', message: 'Test LiDAR, 1 m did not answer.' }] });
        table['osm:w1'] = MEASURED; clock += 121000;
        expect((await facts.get(one, ['height_m'], { config })).get('osm:w1').height_m.value).toBe(8.49);
        expect(fake.calls.length).toBe(2);
    });
});

describe('the buildings around a few asked about', () => {
    it('are named to the measurer by the keys they would be asked about by, and only with an outline', async () => {
        const regions = [square(-0.39, 51.58)], asked = [];
        const flat = { id: 'osm:w2', geometry: square(-0.391, 51.58) };
        const neighbours = Sources.neighboursFrom(async given => {
            asked.push(given);
            return [feature('w1'), flat, { type: 'Feature', properties: { source: 'osm' }, geometry: square(-0.392, 51.58) }, { ...feature('w4'), geometry: null }];
        });
        expect(await neighbours(regions)).toEqual([{ id: 'osm:w1', geometry: feature('w1').geometry }, { id: 'osm:w2', geometry: flat.geometry }]);
        expect(asked).toEqual([regions]);
        // A building source with nothing to say names nobody.
        expect(await Sources.neighboursFrom(async () => null)(regions)).toEqual([]);
    });
});

describe('a city\'s list', () => {
    it('is the height surveys, the building source and then the shared API where the city declares none', () => {
        const { facts } = session({});
        expect(Sources.defaultList()).toEqual([SURVEY.id, 'building-source', 'shared-api']);
        expect(facts.listFor(null).map(entry => entry.id)).toEqual([SURVEY.id, 'building-source', 'shared-api']);
        expect(facts.listFor({ buildings: { sources: [{ id: 'osm' }] } }).map(entry => [entry.id, entry.fields])).toEqual(
            [[SURVEY.id, ['height_m', 'eave_m']], ['building-source', ['height_m', 'storeys']],
                ['shared-api', ['storeys', 'built', 'roof_shape', 'parapet', 'height_m', 'footprint_m2', 'row_size', 'heritage', 'dwellings']]]);
    });

    it('is the city\'s own order where it declares one: the building source first, the survey only for buildings it states no height for', async () => {
        const { facts, fake } = session({ 'osm:w1': MEASURED, 'osm:w2': MEASURED });
        const config = { buildings: { facts: ['building-source', { id: SURVEY.id, fields: ['height_m'] }] } };
        const records = [feature('w1', { height_m: 9 }), feature('w2', { height_m: null })];
        const out = await facts.withFacts(records, { config });
        // w1 keeps the height its source states (the very same record); the survey hears only of w2.
        expect(out[0]).toBe(records[0]);
        expect(out[1].properties).toMatchObject({ height_m: 8.49, height_source: 'measured', height_survey: { id: SURVEY.id, eaveM: 5.9 } });
        expect(fake.calls).toEqual([['osm:w2']]);
        expect(() => facts.listFor({ buildings: { facts: ['a-survey-of-nowhere'] } })).toThrow(/Unknown building fact source/);
    });
});

describe('withFacts', () => {
    it('gives records back in order with a measured height in place of the source\'s, map features and flat entries alike', async () => {
        const { facts, fake } = session({ 'osm:w1': MEASURED, 'osm:w3': MEASURED });
        const flat = { id: 'osm:w3', source: 'osm', height_m: 12, floors: 4, geometry: square(-0.39, 51.58) };
        const records = [feature('w1', { height_m: null, floors: 2 }), feature('w2', { height_m: 6 }), flat, { geometry: square(0, 0) }];
        const out = await facts.withFacts(records);
        expect(out[0].properties).toMatchObject({ height_m: 8.49, height_source: 'measured', floors: 2, height_survey: { name: SURVEY.name, surveyedTo: '2022-03-04' } });
        // The survey sees no building under w2: its own stated height stands, the record untouched.
        expect(out[1]).toBe(records[1]);
        expect(out[2]).toMatchObject({ id: 'osm:w3', height_m: 8.49, height_source: 'measured', floors: 4 });
        // A record nothing names is left alone, and never measured under a made-up id.
        expect(out[3]).toBe(records[3]);
        expect(fake.calls).toEqual([['osm:w1', 'osm:w2', 'osm:w3']]);
        expect(records[0].properties.height_m).toBeNull();
    });

    it('states only what the city\'s list resolves: a height or storey count from a source the list leaves out is cleared', async () => {
        // The city lists the survey alone. w1 is measured; the survey sees no building under w2, whose
        // own record states 9 m and 3 storeys: no listed source states them, so a calculation must not read them.
        const { facts } = session({ 'osm:w1': MEASURED });
        const config = { buildings: { facts: [SURVEY.id] } };
        const records = [feature('w1', { height_m: 20, floors: 6 }), feature('w2', { height_m: 9, floors: 3 }), feature('w3', { height_m: null, floors: null })];
        const out = await facts.withFacts(records, { config });
        expect(out[0].properties).toMatchObject({ height_m: 8.49, height_source: 'measured', floors: null });
        expect(out[1].properties).toMatchObject({ height_m: null, floors: null });
        expect('height_source' in out[1].properties).toBe(false);
        // Nothing to clear: the very same record.
        expect(out[2]).toBe(records[2]);
        expect((await facts.get([{ key: 'osm:w2', geometry: records[1].geometry, record: records[1] }], ['height_m'], { config })).get('osm:w2').height_m.state).toBe('unknown');
        // A provider's feature loses the height it worked out from storeys the list leaves out, too.
        const derived = { type: 'Feature', properties: { id: 'w9', source: 'osm', height_m: 6, measured_height_m: null, levels: 2 }, geometry: square(-0.39, 51.58) };
        expect((await facts.withFacts([derived], { config }))[0].properties).toMatchObject({ height_m: null, measured_height_m: null, floors: null, levels: null });
    });

    it('writes the resolved value in the properties calculations read, whichever property the source stated it in', async () => {
        const { facts } = session({ 'osm:w8': MEASURED });
        // A provider's own feature: storeys as `levels`, no stated height (its height_m is storeys × 3 m).
        const levelsOnly = { type: 'Feature', properties: { id: 'w7', source: 'osm', height_m: 6, measured_height_m: null, levels: 2 }, geometry: square(-0.39, 51.58) };
        const [house] = await facts.withFacts([levelsOnly]);
        // The rule checker reads `floors`: the two storeys must be there, and the worked-out height must not.
        expect(house.properties).toMatchObject({ floors: 2, levels: 2, height_m: null, measured_height_m: null });
        // Text becomes the number it states.
        const [texted] = await facts.withFacts([{ id: 'gdi-3d:5', source: 'gdi-3d', height_m: '14.2', floors: '4', geometry: square(15.97, 45.81) }], { config: { buildings: { facts: ['building-source'] } } });
        expect(texted).toMatchObject({ height_m: 14.2, floors: 4 });
        // A measured height takes the place of the source's in both properties a reader may look in.
        const tagged = { type: 'Feature', properties: { id: 'w8', source: 'osm', height_m: 7.5, measured_height_m: 7.5, levels: null }, geometry: square(-0.39, 51.58) };
        expect((await facts.withFacts([tagged]))[0].properties).toMatchObject({ height_m: 8.49, measured_height_m: 8.49, height_source: 'measured', height_survey: { id: SURVEY.id } });
    });

    it('hands the survey the signal that stops a read which outlasts its time', async () => {
        // Every read's guard is kept (the shared API's is set too, for the storeys), and the survey's is fired.
        let seen = null;
        const fires = [];
        const facts = Sources.createSession({ measure: (_buildings, options) => { seen = options; return new Promise(() => {}); },
            storeOptions: { timer: fn => { fires.push(fn); return fires.length; }, clear: () => {} } });
        const pending = facts.withFacts([feature('w1')]);
        await new Promise(resolve => setImmediate(resolve));
        expect(seen.signal.aborted).toBe(false);
        fires.forEach(fire => fire());
        expect((await pending)[0]).toMatchObject({ properties: { id: 'w1' } });
        expect(seen.signal.aborted).toBe(true);
    });

    it('says on the record which source did not answer for its height, with no height or with the next source\'s in its place', async () => {
        let clock = 0;
        const table = { 'osm:w1': { rejection: 'survey-unavailable' }, 'osm:w2': { rejection: 'survey-unavailable' }, 'osm:w3': MEASURED };
        const { facts } = session(table, { storeOptions: { now: () => clock } });
        const records = [feature('w1', { height_m: null, floors: 2 }), feature('w2', { height_m: 7 }), feature('w3', { height_m: 7 })];
        const out = await facts.withFacts(records);
        // No height at all: the survey did not answer, and its own source states none.
        expect(out[0].properties).toMatchObject({ height_m: null, floors: 2, height_unanswered: ['Test LiDAR, 1 m'] });
        // Its own source's height stands in for the survey's.
        expect(out[1].properties).toMatchObject({ height_m: 7, height_unanswered: ['Test LiDAR, 1 m'] });
        expect('height_source' in out[1].properties).toBe(false);
        // Measured: nothing to say.
        expect('height_unanswered' in out[2].properties).toBe(false);
        // Once the survey answers, a record marked before loses the mark.
        table['osm:w1'] = MEASURED; clock += 121000;
        const later = await facts.withFacts([out[0]]);
        expect(later[0].properties).toMatchObject({ height_m: 8.49, height_source: 'measured' });
        expect('height_unanswered' in later[0].properties).toBe(false);
    });

    it('asks nothing the second time: what a source said of a building holds for the session', async () => {
        const { facts, fake } = session({ 'osm:w1': MEASURED });
        const records = [feature('w1'), feature('w2')];
        await facts.withFacts(records);
        const again = await facts.withFacts([...records, feature('w5')]);
        expect(again[0].properties.height_m).toBe(8.49);
        expect(fake.calls).toEqual([['osm:w1', 'osm:w2'], ['osm:w5']]);
        expect(facts.stats()[SURVEY.id]).toEqual({ reads: 2, buildings: 3, failed: 0 });
        // A filled record asked about again keeps its measured height and is not asked about again.
        await facts.withFacts([again[0]]);
        expect(fake.calls.length).toBe(2);
    });

    it('names records by the caller\'s rule, and refuses a field it writes no property for', async () => {
        const { facts, fake } = session({ 'pool:9': MEASURED });
        const out = await facts.withFacts([{ type: 'Feature', properties: { object_id: 9 }, geometry: square(0, 0) }], { keyOf: record => `pool:${record.properties.object_id}` });
        expect(out[0].properties.height_m).toBe(8.49);
        expect(fake.calls).toEqual([['pool:9']]);
        await expect(facts.withFacts([feature('w1')], { fields: ['built'] })).rejects.toThrow(/No building record property is written for: built/);
    });
});

describe('the building-facts abstraction in the source contracts', () => {
    const Contracts = require('../../frontend/js/source-contracts.js');
    const { FIELDS, BASES } = require('../../frontend/js/buildings/building-fact-store.js');
    it('publishes the same fields and bases the store accepts, and a contract for every registered adapter', () => {
        const read = Contracts.abstraction('building-facts').operations.read;
        expect(read.output.items.properties.field.enum).toEqual(Object.keys(FIELDS));
        expect(read.output.items.properties.basis.enum).toEqual([...BASES]);
        for (const adapter of Sources.registry.adapters()) {
            expect(Contracts.adapter('building-facts', adapter.id), adapter.id).toMatchObject({ custom: false, required: ['read'] });
        }
    });
});
