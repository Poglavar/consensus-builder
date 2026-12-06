// Unit tests for the shared API's building facts as a building fact source (building-fact-sources.js,
// adapter shared-building-facts, with building-facts.js rowsOf/contractOf): which buildings it asks about,
// the rows it gives the store, a field one of its upstreams could not read, and `contracts`, the
// question the building card, the eligibility test and the street code ask.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Sources = require('../../frontend/js/buildings/building-fact-sources.js');
const Facts = require('../../frontend/js/buildings/building-facts.js');

const CERTIFICATE = { value: { from: 1900, to: 1929 }, source: 'energy-certificates', key: 'CONSTRUCTION_AGE_BAND', raw: '1900–1929',
    label: 'Energy certificates (England and Wales)', url: 'https://find-energy-certificate.service.gov.uk/energy-certificate/1', match: 'point-in-outline' };
const building = (id, facts = {}, extra = {}) => ({ id, found: true, sources: [{ id: 'osm', title: 'OpenStreetMap' }],
    facts: { storeys: null, built: null, roof_shape: null, parapet: null, height_m: null, footprint_m2: null, row_size: null, heritage: null, dwellings: null, ...facts },
    unknown_reasons: {}, edit: { url: `https://www.openstreetmap.org/edit?way=${id.split('/')[1]}`, source: 'OpenStreetMap', keys: { storeys: 'building:levels' } },
    source_version: { version: 3, changed: '2026-11-27T15:00:00Z' }, ...extra });
// A shared API over a table id → building, recording each read's ids and whether it asked afresh.
function sharedApi(table) {
    const calls = [];
    return { calls, read: async (ids, { fresh = false } = {}) => { calls.push({ ids: [...ids], fresh }); return new Map(ids.map(id => [id, table[id] || { id, found: false, facts: {} }])); } };
}
const session = (api, options = {}) => Sources.createSession({ measure: async () => new Map(), readShared: api.read, ...options });

describe('the shared API as a building fact source', () => {
    it('is in the default list after the building source, and answers OpenStreetMap buildings only', async () => {
        expect(Sources.defaultList().slice(-2)).toEqual([Sources.BUILDING_SOURCE, Sources.SHARED_API]);
        const api = sharedApi({ 'osm:way/7': building('osm:way/7', { built: CERTIFICATE }) });
        const answer = await session(api).get([{ key: 'osm:way/7' }, { key: 'osm:w8' }, { key: 'gdi-3d:123' }], ['built']);
        expect(api.calls).toEqual([{ ids: ['osm:way/7', 'osm:way/8'], fresh: false }]);
        expect(answer.get('osm:way/7').built).toMatchObject({ state: 'known', value: { from: 1900, to: 1929 },
            fact: { sourceId: 'energy-certificates', sourceName: 'Energy certificates (England and Wales)', key: 'CONSTRUCTION_AGE_BAND', via: Sources.SHARED_API } });
        expect(answer.get('osm:w8').built).toMatchObject({ state: 'unknown', misses: [{ code: 'not-found' }] });
        expect(answer.get('gdi-3d:123').built).toMatchObject({ state: 'unknown', misses: [{ code: 'not-openstreetmap' }] });
    });

    it('asks nothing for the height and storeys of a building whose OpenStreetMap entry is in hand, and asks for its other fields when wanted', async () => {
        const api = sharedApi({ 'osm:way/7': building('osm:way/7', { built: CERTIFICATE, storeys: { value: 2, source: 'osm', key: 'building:levels', raw: '2' } }) });
        const facts = session(api);
        const record = { type: 'Feature', properties: { id: 'w7', source: 'osm' }, geometry: null };
        const [out] = await facts.withFacts([record]);
        expect(out.properties.floors ?? null).toBe(null);
        expect(api.calls).toEqual([]);
        const answer = await facts.get([{ key: 'osm:w7', record }], ['built', 'storeys']);
        expect(api.calls).toEqual([{ ids: ['osm:way/7'], fresh: false }]);
        expect(answer.get('osm:w7').built.state).toBe('known');
        // Asked again, the session's answer stands: no second read.
        await facts.get([{ key: 'osm:w7', record }], ['built']);
        expect(api.calls).toHaveLength(1);
    });

    it('asks a field again when one upstream could not read it, the building\'s other fields standing meanwhile', async () => {
        let clock = 0;
        const failing = building('osm:way/7', { built: CERTIFICATE }, { unknown_reasons: { heritage: { code: 'register-unavailable', message: 'The register did not answer.' } } });
        const table = { 'osm:way/7': failing };
        const api = sharedApi(table);
        const facts = session(api, { storeOptions: { now: () => clock } });
        const first = await facts.contracts(['osm:way/7']);
        expect(first.get('osm:way/7').facts.built.value).toEqual({ from: 1900, to: 1929 });
        expect(first.get('osm:way/7').facts.heritage).toBe(null);
        expect(first.get('osm:way/7').unknown_reasons.heritage).toEqual({ code: 'register-unavailable', message: 'The register did not answer.' });
        // Within the pause the field is not asked again; after it, it is, and the built date stood all along.
        await facts.contracts(['osm:way/7']);
        expect(api.calls).toHaveLength(1);
        clock = 60000;
        table['osm:way/7'] = building('osm:way/7', { built: CERTIFICATE, heritage: { value: { listed: false }, source: 'gb-eng-nhle', key: 'listed-building', raw: 'none' } });
        const again = await facts.contracts(['osm:way/7']);
        expect(api.calls).toHaveLength(2);
        expect(again.get('osm:way/7').facts.heritage.value).toEqual({ listed: false });
        expect(again.get('osm:way/7').unknown_reasons).toEqual({});
    });
});

describe('contracts', () => {
    it('gives each building in the contract\'s form, with its edit page and source version', async () => {
        const api = sharedApi({ 'osm:way/7': building('osm:way/7', { built: CERTIFICATE }) });
        const out = (await session(api).contracts(['osm:way/7'])).get('osm:way/7');
        expect(out).toMatchObject({ id: 'osm:way/7', found: true, source_version: { version: 3 }, edit: { keys: { storeys: 'building:levels' } } });
        expect(out.facts.built).toEqual(CERTIFICATE);
        expect(out.facts.storeys).toBe(null);
        // The eligibility test and the card read the same row they read from the API itself.
        const t = (key, params) => (key === 'builtBetween' ? `${params.from}–${params.to}` : key);
        expect(Facts.factRow(out, 'built', t)).toMatchObject({ text: '1900–1929', link: { url: CERTIFICATE.url, text: CERTIFICATE.label } });
    });

    it('reads afresh after Check again, and fails as a read did when no source could answer', async () => {
        const api = sharedApi({ 'osm:way/7': building('osm:way/7') });
        const facts = session(api);
        await facts.contracts(['osm:way/7']);
        await facts.contracts(['osm:way/7'], { fresh: true });
        expect(api.calls.map(call => call.fresh)).toEqual([false, true]);
        const down = Sources.createSession({ measure: async () => new Map(), readShared: async () => { throw new Error('Building facts HTTP 502'); } });
        await expect(down.contracts(['osm:way/9'])).rejects.toThrow('Building facts could not be read for 1 of 1 buildings (Building facts HTTP 502)');
    });
});

describe('contractIdOf', () => {
    it('names the contract\'s building for a key of the OpenStreetMap building source only', () => {
        expect(['osm:w12', 'osm:r5', 'osm:way/12', 'osm:relation/5', 'gdi-3d:w12', 'w12', 'osm:n4'].map(Facts.contractIdOf))
            .toEqual(['osm:way/12', 'osm:relation/5', 'osm:way/12', 'osm:relation/5', null, null, null]);
    });
});
