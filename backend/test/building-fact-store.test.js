// Unit tests for frontend/js/buildings/building-fact-store.js: a city's ordered fact sources resolve
// each field of each building to the first source that states it; a source is asked about a building
// once a session, only about the buildings no better source answered, in batches within its reader's
// limits; a source that fails is passed over and asked again later, never cached as "nothing".
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { FIELDS, listOf, createStore, factOf } = require('../../frontend/js/buildings/building-fact-store.js');

const building = id => ({ key: `osm:w${id}`, geometry: null, record: {} });
// A reader over a table { key: { field: [value, basis] } }, counting what it was asked.
function reader(id, table, extra = {}) {
    const asked = [];
    return { id, name: id.toUpperCase(), fields: extra.fields || ['height_m', 'storeys', 'built'], asked, ...extra,
        read(buildings) {
            asked.push(buildings.map(b => b.key));
            const rows = buildings.flatMap(b => Object.entries(table[b.key] || {}).map(([field, [value, basis, more = {}]]) =>
                ({ building: b.key, field, value, basis, ...more })));
            return extra.sync ? rows : Promise.resolve(rows);
        } };
}
const storeOf = (readers, options = {}) => createStore({ readerOf: id => readers.find(r => r.id === id) || null, ...options });
const fieldsOf = readers => id => readers.find(r => r.id === id)?.fields || null;

describe('a city\'s list of fact sources', () => {
    const readers = [reader('tags', {}), reader('survey', {}, { fields: ['height_m'] })];
    it('keeps the declared order and narrows a source to the fields the entry names', () => {
        const list = listOf(['survey', { id: 'tags', fields: ['height_m', 'storeys'] }], fieldsOf(readers));
        expect(list).toEqual([{ id: 'survey', fields: ['height_m'] }, { id: 'tags', fields: ['height_m', 'storeys'] }]);
        expect(listOf(['tags'], fieldsOf(readers))[0].fields).toEqual(['height_m', 'storeys', 'built']);
    });

    it('refuses what it cannot honour, never reading it as something else', () => {
        expect(() => listOf(['lidar-of-nowhere'], fieldsOf(readers))).toThrow(/Unknown building fact source: lidar-of-nowhere/);
        expect(() => listOf([{ id: 'tags', fields: ['height_m', 'colour'] }], fieldsOf(readers))).toThrow(/tags does not state: colour/);
        expect(() => listOf([{ id: 'survey', fields: ['storeys'] }], fieldsOf(readers))).toThrow(/survey does not state: storeys/);
        // A setting this does not know (a filter by basis, say) would silently change which source wins.
        expect(() => listOf([{ id: 'tags', basis: ['stated'] }], fieldsOf(readers))).toThrow(/Unknown setting of building fact source tags: basis/);
        expect(() => listOf([{ id: 'tags', fields: [] }], fieldsOf(readers))).toThrow(/list of field names/);
        expect(() => listOf([42], fieldsOf(readers))).toThrow(/its id or \{ id, fields \}/);
    });
});

describe('resolution by the city\'s order', () => {
    it('takes each field from the first source that states it, and asks a later source only about the buildings still unanswered', async () => {
        const tags = reader('tags', { 'osm:w1': { height_m: [9, 'stated'], storeys: [3, 'stated'] }, 'osm:w2': { storeys: [2, 'stated'] } });
        const survey = reader('survey', { 'osm:w1': { height_m: [8.4, 'measured'] }, 'osm:w2': { height_m: [6.1, 'measured'] } }, { fields: ['height_m'] });
        const store = storeOf([tags, survey]);
        const list = listOf(['tags', 'survey'], fieldsOf([tags, survey]));
        const answer = await store.get(list, [building(1), building(2), building(3)], ['height_m', 'storeys']);
        expect(answer.get('osm:w1').height_m).toMatchObject({ state: 'known', value: 9, fact: { sourceId: 'tags', basis: 'stated' } });
        expect(answer.get('osm:w2').height_m).toMatchObject({ state: 'known', value: 6.1, fact: { sourceId: 'survey', sourceName: 'SURVEY', basis: 'measured' } });
        expect(answer.get('osm:w2').storeys).toMatchObject({ state: 'known', value: 2 });
        expect(answer.get('osm:w3').height_m).toMatchObject({ state: 'unknown', value: null,
            misses: [{ sourceId: 'tags', code: 'no-value' }, { sourceId: 'survey', code: 'no-value' }] });
        // One batch per source; the survey never hears of the building the tags answered.
        expect(tags.asked).toEqual([['osm:w1', 'osm:w2', 'osm:w3']]);
        expect(survey.asked).toEqual([['osm:w2', 'osm:w3']]);
        // The other order is the other answer: the order is the city's, not the code's.
        const other = await storeOf([tags, survey]).get(listOf(['survey', 'tags'], fieldsOf([tags, survey])), [building(1)], ['height_m']);
        expect(other.get('osm:w1').height_m).toMatchObject({ value: 8.4, fact: { sourceId: 'survey' } });
    });

    it('never takes a value that is not one of the field\'s: an unlisted field, a wrong type, a zero height, an unknown basis', () => {
        const source = { id: 's', name: 'S' };
        expect(factOf({ building: 'b', field: 'colour', value: 'red', basis: 'stated' }, source)).toBeNull();
        expect(factOf({ building: 'b', field: 'height_m', value: 0, basis: 'measured' }, source)).toBeNull();
        expect(factOf({ building: 'b', field: 'height_m', value: '9', basis: 'stated' }, source)).toBeNull();
        expect(factOf({ building: 'b', field: 'storeys', value: 0, basis: 'stated' }, source)).toBeNull();
        // Some sources count a half storey; the number stands as the source counts it.
        expect(factOf({ building: 'b', field: 'storeys', value: 2.5, basis: 'stated' }, source)).toMatchObject({ value: 2.5 });
        expect(factOf({ building: 'b', field: 'height_m', value: 9, basis: 'guessed' }, source)).toBeNull();
        expect(factOf({ building: 'b', field: 'built', value: { from: null, to: 1913 }, basis: 'stated' }, source)).toMatchObject({ value: { from: null, to: 1913 } });
        expect(FIELDS.built.valid({ from: null, to: null })).toBe(false);
    });

    it('says why a source gave nothing when the source says', async () => {
        const survey = { id: 'survey', name: 'Survey', fields: ['height_m'],
            read: async buildings => buildings.map(b => ({ building: b.key, field: 'height_m', value: null, reason: { code: 'too-few-cells', message: 'Fewer than 9 cells inside the outline.' } })) };
        const answer = await storeOf([survey]).get(listOf(['survey'], fieldsOf([survey])), [building(1)], ['height_m']);
        expect(answer.get('osm:w1').height_m).toEqual({ state: 'unknown', value: null, fact: null,
            misses: [{ sourceId: 'survey', sourceName: 'Survey', code: 'too-few-cells', message: 'Fewer than 9 cells inside the outline.' }] });
    });
});

describe('each field on its own', () => {
    it('does not hold a height\'s next source back for a slow source of build dates', async () => {
        // The city lists the tags first; w2 has no tagged height, so the survey must be asked, while the
        // register of build dates has not answered yet.
        let releaseRegister = null;
        const tags = { id: 'tags', name: 'Tags', fields: ['height_m'], sync: true,
            read: buildings => buildings.filter(b => b.key === 'osm:w1').map(b => ({ building: b.key, field: 'height_m', value: 9, basis: 'stated' })) };
        const survey = reader('survey', { 'osm:w2': { height_m: [6.1, 'measured'] } }, { fields: ['height_m'] });
        const register = { id: 'register', name: 'Register', fields: ['built'], asked: 0,
            read(buildings) { this.asked += 1; return new Promise(resolve => { releaseRegister = () => resolve(buildings.map(b => ({ building: b.key, field: 'built', value: { from: 1930, to: 1949 }, basis: 'stated' }))); }); } };
        const readers = [tags, survey, register];
        const store = storeOf(readers);
        const list = listOf(['tags', 'survey', 'register'], fieldsOf(readers));
        const both = store.get(list, [building(1), building(2)], ['built', 'height_m']);
        await new Promise(resolve => setImmediate(resolve));
        // The survey has been asked about w2 alone and has answered, with the register still silent.
        expect(survey.asked).toEqual([['osm:w2']]);
        expect(store.peek(list, 'osm:w2', 'height_m')).toMatchObject({ state: 'known', value: 6.1 });
        expect(store.peek(list, 'osm:w2', 'built').state).toBe('pending');
        releaseRegister();
        const answer = await both;
        expect(answer.get('osm:w1')).toMatchObject({ height_m: { value: 9 }, built: { value: { from: 1930, to: 1949 } } });
        expect(register.asked).toBe(1);
    });

    it('refuses a field that is not a building fact', async () => {
        const survey = reader('survey', {}, { fields: ['height_m'] });
        await expect(storeOf([survey]).get(listOf(['survey'], fieldsOf([survey])), [building(1)], ['height'])).rejects.toThrow(/Not a building fact field: height/);
    });
});

describe('asked once a session', () => {
    it('answers a second question from what the sources already said, and shares a read that is still under way', async () => {
        const survey = reader('survey', { 'osm:w1': { height_m: [8.4, 'measured'] } }, { fields: ['height_m'] });
        const store = storeOf([survey]);
        const list = listOf(['survey'], fieldsOf([survey]));
        const [first, second] = await Promise.all([store.get(list, [building(1), building(2)], ['height_m']), store.get(list, [building(2), building(1)], ['height_m'])]);
        expect(first.get('osm:w1').height_m.value).toBe(8.4);
        expect(second.get('osm:w2').height_m.state).toBe('unknown');
        await store.get(list, [building(1), building(2)], ['height_m']);
        // "Nothing" is an answer too: the building the survey has no height for is not asked about again.
        expect(survey.asked).toEqual([['osm:w1', 'osm:w2']]);
        // A third building is the only one a later question asks about.
        await store.get(list, [building(1), building(3)], ['height_m']);
        expect(survey.asked).toEqual([['osm:w1', 'osm:w2'], ['osm:w3']]);
        expect(store.stats().survey).toEqual({ reads: 2, buildings: 3, failed: 0 });
        store.forget(['osm:w1']);
        await store.get(list, [building(1)], ['height_m']);
        expect(survey.asked.at(-1)).toEqual(['osm:w1']);
    });

    it('asks once when a source is read ahead of any question (a map cell\'s buildings as they land)', async () => {
        const survey = reader('survey', { 'osm:w1': { height_m: [8.4, 'measured'] } }, { fields: ['height_m'] });
        const store = storeOf([survey]);
        await Promise.all([store.read('survey', [building(1), building(2)]), store.read('survey', [building(2), building(1), building(3)])]);
        await store.read('survey', [building(1), building(2), building(3)]);
        expect(survey.asked).toEqual([['osm:w1', 'osm:w2'], ['osm:w3']]);
        expect(store.peek(listOf(['survey'], fieldsOf([survey])), 'osm:w1', 'height_m')).toMatchObject({ state: 'known', value: 8.4 });
    });

    it('asks a source that joins by the outline again once a building first asked about without one has it', async () => {
        const survey = { id: 'survey', name: 'Survey', fields: ['height_m'], outlines: true, asked: [],
            async read(buildings) {
                this.asked.push(buildings.map(b => [b.key, !!b.geometry]));
                return buildings.map(b => (b.geometry ? { building: b.key, field: 'height_m', value: 8.4, basis: 'measured' }
                    : { building: b.key, field: 'height_m', value: null, reason: { code: 'no-footprint', message: 'It has no outline.' } }));
            } };
        const store = storeOf([survey]);
        const list = listOf(['survey'], fieldsOf([survey]));
        expect((await store.get(list, [{ key: 'osm:w1', geometry: null }], ['height_m'])).get('osm:w1').height_m.misses[0].code).toBe('no-footprint');
        const outline = { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };
        expect((await store.get(list, [{ key: 'osm:w1', geometry: outline }], ['height_m'])).get('osm:w1').height_m.value).toBe(8.4);
        await store.get(list, [{ key: 'osm:w1', geometry: outline }], ['height_m']);
        expect(survey.asked).toEqual([[['osm:w1', false]], [['osm:w1', true]]]);
    });

    it('lets nothing a read began before "forget" answer after it', async () => {
        let release = null, calls = 0;
        const api = { id: 'api', name: 'API', fields: ['storeys'],
            read(buildings) {
                calls += 1;
                const value = calls === 1 ? 2 : 3;
                const rows = buildings.map(b => ({ building: b.key, field: 'storeys', value, basis: 'stated' }));
                return calls === 1 ? new Promise(resolve => { release = () => resolve(rows); }) : Promise.resolve(rows);
            } };
        const store = storeOf([api]);
        const list = listOf(['api'], fieldsOf([api]));
        const old = store.get(list, [building(1)], ['storeys']);
        await new Promise(resolve => setImmediate(resolve));
        // "Check again" after an edit at the source, while the first read is still out.
        store.forget(['osm:w1']);
        const fresh = await store.get(list, [building(1)], ['storeys']);
        expect(fresh.get('osm:w1').storeys.value).toBe(3);
        release();
        // The question that began before the edit ends on the fresh answer too, and the old one is not kept.
        expect((await old).get('osm:w1').storeys.value).toBe(3);
        expect(store.peek(list, 'osm:w1', 'storeys').value).toBe(3);
        expect(calls).toBe(2);
    });

    it('answers at once from a source that reads the building\'s own record, with no request', async () => {
        const record = { id: 'record', name: 'The building source', fields: ['height_m'], sync: true,
            read: buildings => buildings.filter(b => b.record.height_m).map(b => ({ building: b.key, field: 'height_m', value: b.record.height_m, basis: 'stated' })) };
        const store = storeOf([record]);
        const list = listOf(['record'], fieldsOf([record]));
        store.read('record', [{ key: 'osm:w1', record: { height_m: 7 } }]);
        expect(store.peek(list, 'osm:w1', 'height_m')).toMatchObject({ state: 'known', value: 7 });
        expect(store.peek(list, 'osm:w2', 'height_m')).toMatchObject({ state: 'pending', next: 'record' });
    });
});

describe('batches within what a source allows', () => {
    it('asks in reads of at most the reader\'s size, at most its number in flight at once', async () => {
        let inFlight = 0, most = 0;
        const sizes = [];
        const api = { id: 'api', name: 'API', fields: ['storeys'], batch: { max: 3, concurrency: 2 },
            async read(buildings) {
                sizes.push(buildings.length); inFlight += 1; most = Math.max(most, inFlight);
                await new Promise(resolve => setImmediate(resolve));
                inFlight -= 1;
                return buildings.map(b => ({ building: b.key, field: 'storeys', value: 2, basis: 'stated' }));
            } };
        const store = storeOf([api]);
        const answer = await store.get(listOf(['api'], fieldsOf([api])), Array.from({ length: 8 }, (_v, i) => building(i + 1)), ['storeys']);
        expect(sizes).toEqual([3, 3, 2]);
        expect(most).toBe(2);
        expect([...answer.values()].every(row => row.storeys.value === 2)).toBe(true);
    });

    it('gives an area reader every building at once when it sets no size', async () => {
        const survey = reader('survey', {}, { fields: ['height_m'], batch: { max: Infinity, concurrency: 1 } });
        await storeOf([survey]).get(listOf(['survey'], fieldsOf([survey])), Array.from({ length: 450 }, (_v, i) => building(i + 1)), ['height_m']);
        expect(survey.asked.map(batch => batch.length)).toEqual([450]);
    });
});

describe('a source that does not answer', () => {
    it('is passed over for the next source, said so, and asked again only after its pause', async () => {
        let clock = 1000, down = true;
        const survey = { id: 'survey', name: 'Survey', fields: ['height_m'], calls: 0,
            async read(buildings) { this.calls += 1; if (down) throw new Error('HTTP 429'); return buildings.map(b => ({ building: b.key, field: 'height_m', value: 8.4, basis: 'measured' })); } };
        const tags = reader('tags', { 'osm:w1': { height_m: [9, 'stated'] } });
        const store = storeOf([survey, tags], { now: () => clock, retryAfterMs: 30000 });
        const list = listOf(['survey', 'tags'], fieldsOf([survey, tags]));
        const answer = await store.get(list, [building(1), building(2)], ['height_m']);
        // The stated height stands for now, marked as standing in for a better source that did not answer.
        expect(answer.get('osm:w1').height_m).toMatchObject({ state: 'known', value: 9, degraded: true, misses: [{ sourceId: 'survey', code: 'unavailable', message: 'HTTP 429' }] });
        // No source states it, and one did not answer: not the same as "nobody knows".
        expect(answer.get('osm:w2').height_m.state).toBe('unavailable');
        clock += 10000; down = false;
        await store.get(list, [building(1)], ['height_m']);
        expect(survey.calls).toBe(1);
        // The whole source is left alone meanwhile: a building it was never asked about finds it
        // unavailable at once, with no read (a refusal for asking too often must not be answered by asking more).
        const other = await store.get(list, [building(3)], ['height_m']);
        expect(other.get('osm:w3').height_m).toMatchObject({ state: 'unavailable', misses: [{ sourceId: 'survey', code: 'unavailable', message: 'HTTP 429' }, { sourceId: 'tags', code: 'no-value' }] });
        expect(survey.calls).toBe(1);
        clock += 30000;
        const later = await store.get(list, [building(1), building(3)], ['height_m']);
        expect(survey.calls).toBe(2);
        expect(later.get('osm:w1').height_m).toMatchObject({ value: 8.4, fact: { sourceId: 'survey' }, misses: [], degraded: false });
        expect(later.get('osm:w3').height_m.value).toBe(8.4);
        expect(store.stats().survey).toMatchObject({ reads: 2, failed: 1 });
    });

    it('leaves a source alone for as long as its own reader asks', async () => {
        let clock = 0, down = true;
        const survey = { id: 'survey', name: 'Survey', fields: ['height_m'], batch: { retryAfterMs: 120000 }, calls: 0,
            async read(buildings) { this.calls += 1; if (down) throw new Error('refused'); return buildings.map(b => ({ building: b.key, field: 'height_m', value: 8.4, basis: 'measured' })); } };
        const store = storeOf([survey], { now: () => clock, retryAfterMs: 30000 });
        const list = listOf(['survey'], fieldsOf([survey]));
        await store.get(list, [building(1)], ['height_m']);
        down = false; clock += 60000;
        expect((await store.get(list, [building(1), building(2)], ['height_m'])).get('osm:w2').height_m.state).toBe('unavailable');
        expect(survey.calls).toBe(1);
        clock += 61000;
        expect((await store.get(list, [building(1), building(2)], ['height_m'])).get('osm:w2').height_m.value).toBe(8.4);
        expect(survey.calls).toBe(2);
    });

    it('leaves one building unanswered when the source says it could not answer for it, and keeps the others', async () => {
        let clock = 0, down = true;
        const survey = { id: 'survey', name: 'Survey', fields: ['height_m'], asked: [],
            async read(buildings) {
                this.asked.push(buildings.map(b => b.key));
                return buildings.map(b => (down && b.key === 'osm:w2' ? { building: b.key, unavailable: 'Its window did not answer.' }
                    : { building: b.key, field: 'height_m', value: 8.4, basis: 'measured' }));
            } };
        const store = storeOf([survey], { now: () => clock });
        const list = listOf(['survey'], fieldsOf([survey]));
        const answer = await store.get(list, [building(1), building(2)], ['height_m']);
        expect(answer.get('osm:w1').height_m).toMatchObject({ state: 'known', value: 8.4, fact: { via: 'survey' } });
        expect(answer.get('osm:w2').height_m).toMatchObject({ state: 'unavailable', misses: [{ sourceId: 'survey', code: 'unavailable', message: 'Its window did not answer.' }] });
        // While the source is paused, what it did answer is still served, and it is not asked.
        clock += 10000;
        expect((await store.get(list, [building(1), building(2)], ['height_m'])).get('osm:w1').height_m).toMatchObject({ state: 'known', value: 8.4, degraded: false });
        expect(survey.asked.length).toBe(1);
        clock -= 10000;
        clock += 31000; down = false;
        expect((await store.get(list, [building(1), building(2)], ['height_m'])).get('osm:w2').height_m.value).toBe(8.4);
        // Only the building left unanswered is asked about again.
        expect(survey.asked).toEqual([['osm:w1', 'osm:w2'], ['osm:w2']]);
    });

    it('counts a read that outlasts the reader\'s time as not answered, and tells the read to stop', async () => {
        let fire = null, stopped = false;
        const slow = { id: 'slow', name: 'Slow register', fields: ['built'], batch: { timeoutMs: 5000 },
            read: (_buildings, { signal }) => new Promise(() => { signal.addEventListener('abort', () => { stopped = true; }); }) };
        const store = storeOf([slow], { timer: fn => { fire = fn; return 1; }, clear: () => {} });
        const pending = store.get(listOf(['slow'], fieldsOf([slow])), [building(1)], ['built']);
        await new Promise(resolve => setImmediate(resolve));
        fire();
        expect((await pending).get('osm:w1').built).toMatchObject({ state: 'unavailable', misses: [{ sourceId: 'slow', message: 'Slow register did not answer within 5 s' }] });
        expect(stopped).toBe(true);
    });
});

describe('a refusal met while reads are queued', () => {
    it('does not make the reads still waiting for their turn', async () => {
        // One read at a time, one building a read: the first is refused, and the two behind it must not
        // reach the source at all (the clock stands still, so no pause has run out).
        const api = { id: 'api', name: 'API', fields: ['storeys'], batch: { max: 1, concurrency: 1 }, asked: [],
            async read(buildings) { this.asked.push(buildings[0].key); throw new Error('HTTP 429'); } };
        const store = storeOf([api], { now: () => 1000 });
        const answer = await store.get(listOf(['api'], fieldsOf([api])), [building(1), building(2), building(3)], ['storeys']);
        expect(api.asked).toEqual(['osm:w1']);
        expect([...answer.values()].map(row => row.storeys.state)).toEqual(['unavailable', 'unavailable', 'unavailable']);
        expect(store.stats().api).toEqual({ reads: 1, buildings: 1, failed: 1 });
    });
});

describe('a reader of the record in hand', () => {
    it('is read afresh for every question: what a thinner record lacked is not held against a fuller one', async () => {
        const record = { id: 'record', name: 'The building source', fields: ['height_m', 'storeys'], sync: true,
            read: buildings => buildings.flatMap(b => [['height_m', b.record.height_m], ['storeys', b.record.floors]].filter(([, value]) => value)
                .map(([field, value]) => ({ building: b.key, field, value, basis: 'stated' }))) };
        const store = storeOf([record]);
        const list = listOf(['record'], fieldsOf([record]));
        const thin = await store.get(list, [{ key: 'osm:w1', record: { height_m: 9 } }], ['height_m', 'storeys']);
        expect(thin.get('osm:w1').storeys.state).toBe('unknown');
        const full = await store.get(list, [{ key: 'osm:w1', record: { height_m: 9, floors: 3 } }], ['height_m', 'storeys']);
        expect(full.get('osm:w1').storeys).toMatchObject({ state: 'known', value: 3 });
        // And it is never counted as a request, nor does it announce itself to listeners.
        expect(store.stats().record).toBeUndefined();
    });

    it.each([['the record stating 9 m first', true], ['the record stating nothing first', false]])(
        'gives each of two questions under way at once what its own record states (%s)', async (_order, statedFirst) => {
            // Both wait for one shared survey read, which then does not answer: each falls back on its own record.
            let fail = null;
            const record = { id: 'record', name: 'The building source', fields: ['height_m'], sync: true,
                read: buildings => buildings.filter(b => b.record.height_m).map(b => ({ building: b.key, field: 'height_m', value: b.record.height_m, basis: 'stated' })) };
            const survey = { id: 'survey', name: 'Survey', fields: ['height_m'], calls: 0,
                read() { this.calls += 1; return new Promise((_resolve, reject) => { fail = () => reject(new Error('HTTP 429')); }); } };
            const store = storeOf([record, survey]);
            const list = listOf(['survey', 'record'], fieldsOf([record, survey]));
            const withHeight = () => store.get(list, [{ key: 'osm:w1', record: { height_m: 9 } }], ['height_m']);
            const without = () => store.get(list, [{ key: 'osm:w1', record: {} }], ['height_m']);
            const [stated, bare] = statedFirst ? [withHeight(), without()] : (bare => [withHeight(), bare])(without());
            await new Promise(resolve => setImmediate(resolve));
            fail();
            expect((await stated).get('osm:w1').height_m).toMatchObject({ state: 'known', value: 9, degraded: true });
            expect((await bare).get('osm:w1').height_m).toMatchObject({ state: 'unavailable', value: null });
            expect(survey.calls).toBe(1);
        });
});

describe('a store with a bound (a process that lives for weeks)', () => {
    it('lets go of the buildings asked about longest ago, and simply asks about them again', async () => {
        const survey = reader('survey', { 'osm:w1': { height_m: [8.4, 'measured'] } }, { fields: ['height_m'] });
        const store = storeOf([survey], { maxEntries: 2 });
        const list = listOf(['survey'], fieldsOf([survey]));
        for (const id of [1, 2, 3]) await store.get(list, [building(id)], ['height_m']);
        // w2 and w3 are kept; w1 was let go and is asked about again, which in turn lets w2 go.
        await store.get(list, [building(3)], ['height_m']);
        expect(survey.asked.length).toBe(3);
        expect((await store.get(list, [building(1)], ['height_m'])).get('osm:w1').height_m.value).toBe(8.4);
        expect(survey.asked.map(batch => batch[0])).toEqual(['osm:w1', 'osm:w2', 'osm:w3', 'osm:w1']);
    });
});

describe('listeners', () => {
    it('hear which buildings a source has answered, and a stopped wait leaves the shared read running', async () => {
        const survey = reader('survey', { 'osm:w1': { height_m: [8.4, 'measured'] } }, { fields: ['height_m'] });
        const store = storeOf([survey]);
        const list = listOf(['survey'], fieldsOf([survey]));
        const heard = [];
        const stop = store.subscribe(event => heard.push(event));
        const aborted = new AbortController();
        aborted.abort();
        await expect(store.get(list, [building(1)], ['height_m'], { signal: aborted.signal })).rejects.toThrow();
        expect(survey.asked).toEqual([]);
        await store.get(list, [building(1)], ['height_m']);
        expect(heard).toEqual([{ sourceId: 'survey', buildings: ['osm:w1'], failed: [] }]);
        expect(store.stated(list, 'osm:w1', 'height_m').map(fact => fact.value)).toEqual([8.4]);
        stop();
    });
});
