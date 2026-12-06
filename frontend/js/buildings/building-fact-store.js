// The building fact store: what is known about an existing building beside its outline (its height,
// storeys, when it was built, ...), read from any number of sources behind one interface. A city lists
// its fact sources best first (`buildings.facts`); for each field of each building the first source in
// that order that states a value supplies it. A caller asks for fields of buildings and never names a
// source. This is the pure part (docs/building-facts.md): the field list, the fact row, the session store
// (a source is asked about a building once), batching within what a source's reader allows, and the
// resolution by the city's order. The sources' readers are in building-fact-sources.js; the shared API's
// own contract and the building card's wording of it stay in building-facts.js.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.BuildingFactStore = api;
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';

    const number = value => typeof value === 'number' && Number.isFinite(value);
    const year = value => value === null || (Number.isInteger(value) && value > 0 && value < 3000);
    // The fields a rule, a statistic or a drawing may read, each with its unit and what a valid value
    // is. A source states a value in exactly this form or not at all; a field outside this list is not a
    // building fact (a source's other attributes stay in its own display sections).
    const FIELDS = Object.freeze({
        // Ground to the top of the roof, metres.
        height_m: Object.freeze({ unit: 'm', valid: value => number(value) && value > 0 }),
        // Ground to the eaves (where the walls end), metres.
        eave_m: Object.freeze({ unit: 'm', valid: value => number(value) && value > 0 }),
        // Storeys above ground, as the source counts them (some count a half storey).
        storeys: Object.freeze({ unit: 'storeys', valid: value => number(value) && value > 0 }),
        // When it was built: a span of years { from, to }, either end open (null).
        built: Object.freeze({ unit: 'years', valid: value => !!value && typeof value === 'object' && year(value.from ?? null) && year(value.to ?? null)
            && (value.from != null || value.to != null) }),
        roof_shape: Object.freeze({ unit: null, valid: value => typeof value === 'string' && value.trim() !== '' }),
        parapet: Object.freeze({ unit: null, valid: value => typeof value === 'boolean' }),
        // A heritage register's listing of it, as the register states it.
        heritage: Object.freeze({ unit: null, valid: value => !!value && typeof value === 'object' }),
        // The homes a building register describes in it, by kind.
        dwellings: Object.freeze({ unit: null, valid: value => !!value && typeof value === 'object' }),
        footprint_m2: Object.freeze({ unit: 'm2', valid: value => number(value) && value > 0 }),
        // How many buildings are joined to it by shared walls, itself included.
        row_size: Object.freeze({ unit: 'buildings', valid: value => Number.isInteger(value) && value > 0 })
    });
    // How a source came by a value: measured on the building (a survey), stated by a record of it (a tag,
    // a register entry), or estimated (a model's prediction, a default).
    const BASES = Object.freeze(['measured', 'stated', 'estimated']);
    const DEFAULT_BATCH = Object.freeze({ max: 200, concurrency: 2, timeoutMs: 120000 });

    // A source's row as the store keeps it, or null for a row that states nothing usable (an unlisted
    // field, an invalid value, an unknown basis): never a coerced or defaulted value.
    function factOf(row, source) {
        if (!row || typeof row.building !== 'string' || !Object.hasOwn(FIELDS, row.field)) return null;
        if (!BASES.includes(row.basis) || !FIELDS[row.field].valid(row.value)) return null;
        // `sourceId` is who states the value (a reader over several sources names each row's own); `via` is
        // the listed source that delivered it.
        return Object.freeze({ building: row.building, field: row.field, value: row.value, basis: row.basis, via: source.id,
            sourceId: row.sourceId || source.id, sourceName: row.sourceName || source.name || source.id, sourceUrl: row.sourceUrl ?? null,
            key: row.key ?? null, raw: row.raw ?? null, asOf: row.asOf ?? null, detail: row.detail ?? null });
    }

    // The city's list as entries { id, fields }: `declared` is `buildings.facts`, ids or { id, fields };
    // `fieldsOf(id)` the fields that source's reader provides (null: no such source). An entry's own
    // `fields` narrow the reader's. A list that names an unknown source, a field its source does not
    // state or a setting this does not know is refused, never read as something else.
    function listOf(declared, fieldsOf) {
        const entries = [];
        for (const item of Array.isArray(declared) ? declared : []) {
            const entry = typeof item === 'string' ? { id: item } : item;
            if (!entry || typeof entry !== 'object' || Array.isArray(entry) || typeof entry.id !== 'string') throw new Error('A building fact source is listed as its id or { id, fields }.');
            const provided = fieldsOf(entry.id);
            if (!provided) throw new Error(`Unknown building fact source: ${entry.id}`);
            const foreign = Object.keys(entry).filter(setting => setting !== 'id' && setting !== 'fields');
            if (foreign.length) throw new Error(`Unknown setting of building fact source ${entry.id}: ${foreign.join(', ')}`);
            if (entry.fields !== undefined) {
                const unstated = Array.isArray(entry.fields) && entry.fields.length ? entry.fields.filter(field => !provided.includes(field)) : null;
                if (!unstated) throw new Error(`The fields of building fact source ${entry.id} are a list of field names.`);
                if (unstated.length) throw new Error(`Building fact source ${entry.id} does not state: ${unstated.join(', ')}`);
            }
            entries.push(Object.freeze({ id: entry.id, fields: Object.freeze([...(entry.fields || provided)]) }));
        }
        return Object.freeze(entries);
    }

    // The session's facts. `readerOf(sourceId)` gives a source's reader: { id, name, fields, sync?,
    // outlines?, partial?, batch?: { max, concurrency, timeoutMs, retryAfterMs },
    // read(buildings, { signal, fields }) → rows (a promise unless `sync`) }. A building is
    // { key: '<source>:<id>', geometry?, record? }. `fields` are the fields the question wants of it.
    // A read answers every field its source has for the buildings given, one row each (a `partial`
    // reader: at least the fields asked; a field it gave no row for is asked about later):
    //   { building, field, value, basis, ... }                        a value
    //   { building, field, value: null, reason: { code, message, detail? } }   the source states nothing, and why
    //   { building, unavailable: message }                            it could not answer for that building
    //   { building, field, unavailable: message, code? }              it could not answer that field of it
    //                                                                 (one upstream of several); asked again
    //                                                                 after the pause, the other fields stay
    // A read that throws leaves all its buildings unanswered. What a source answered is kept for the
    // session and never asked again; a building it could not answer for is asked about again after the
    // reader's `retryAfterMs` (else the store's). A source that failed a read, or a building, is left
    // alone for that long: every question meanwhile finds it unavailable at once, a read already queued
    // for it is not made, and none hammers it. A reader that joins by the outline (`outlines`) is asked
    // again about a building it was first asked about without one. A `sync` reader answers from the
    // record it is handed, so it is read afresh for every question and that question resolves with what
    // its own records state: neither an earlier, thinner record of the same building nor another
    // question's record under way at the same time can change it. `maxEntries` bounds what is kept per
    // source (a process that lives for weeks): past it, the buildings asked about longest ago are let go
    // and simply asked about again.
    function createStore({ readerOf, retryAfterMs = 30000, maxEntries = Infinity, now = () => Date.now(), timer = (fn, ms) => setTimeout(fn, ms), clear = id => clearTimeout(id) } = {}) {
        if (typeof readerOf !== 'function') throw new Error('BuildingFactStore.createStore: readerOf is required');
        const entries = new Map(), gates = new Map(), listeners = new Set(), paused = new Map(), stats = new Map();
        // Bumped for a building each time it is forgotten: a read begun before that must not answer after it.
        const epochs = new Map();
        let allEpoch = 0;
        const epochOf = key => `${allEpoch}:${epochs.get(key) || 0}`;
        const ofSource = sourceId => { if (!entries.has(sourceId)) entries.set(sourceId, new Map()); return entries.get(sourceId); };
        const statOf = sourceId => { if (!stats.has(sourceId)) stats.set(sourceId, { reads: 0, buildings: 0, failed: 0 }); return stats.get(sourceId); };
        const retryOf = sourceId => { const own = readerOf(sourceId)?.batch?.retryAfterMs; return Number.isFinite(own) && own >= 0 ? own : retryAfterMs; };
        const lapsed = (at, sourceId) => now() - at >= retryOf(sourceId);
        const entryOf = (sourceId, key) => entries.get(sourceId)?.get(key) || null;
        const notify = event => listeners.forEach(listener => { try { listener(event); } catch (error) {
            console.error(`[${new Date().toISOString()}] [building-facts] a listener failed`, error); } });

        // Whether a source is to be asked (again) about a building, for a field (any field without one):
        // never asked, it did not answer and its pause is over, or (a partial reader) it has not answered
        // that field yet, or it could not answer that field and that pause is over.
        const unasked = (entry, sourceId, field = null) => {
            if (!entry) return true;
            if (entry.state === 'failed') return lapsed(entry.at, sourceId);
            if (entry.state !== 'done' || field === null) return false;
            const failed = entry.failedFields.get(field);
            return failed ? lapsed(failed.at, sourceId) : !entry.fields.has(field);
        };
        const pausedNow = sourceId => { const pause = paused.get(sourceId); return pause && !lapsed(pause.at, sourceId) ? pause : null; };
        // A building's entry for a field: while a read of it is under way, what an earlier read said stands
        // for the fields that read is not asking again.
        const standing = (held, sourceId, field) => (held?.state === 'pending' && held.previous && !unasked(held.previous, sourceId, field) ? held.previous : held);

        function answered(reader, building, rows) {
            const own = rows.filter(row => row && row.building === building.key);
            const unanswered = own.find(row => row.unavailable && !row.field);
            if (unanswered) return { state: 'failed', error: unanswered.unavailable === true ? 'It did not answer.' : String(unanswered.unavailable), at: now() };
            const facts = new Map(), reasons = new Map(), failedFields = new Map();
            for (const row of own) {
                if (!Object.hasOwn(FIELDS, row.field)) continue;
                if (row.unavailable) {
                    failedFields.set(row.field, { error: row.unavailable === true ? 'It did not answer.' : String(row.unavailable), code: row.code ? String(row.code) : null, at: now() });
                    continue;
                }
                const fact = factOf(row, reader);
                if (fact) facts.set(fact.field, fact);
                else if (row.reason) reasons.set(row.field, { code: String(row.reason.code || 'no-value'), message: String(row.reason.message || ''), detail: row.reason.detail ?? null });
            }
            // The fields this read settled: every field of a reader that answers all of them, else those it gave a row for.
            const fields = new Set(reader.partial ? own.filter(row => Object.hasOwn(FIELDS, row.field)).map(row => row.field) : reader.fields || []);
            return { state: 'done', facts, reasons, failedFields, fields, outlined: !!building.geometry, at: now() };
        }
        // A read's entry over what an earlier read of the same building said: the fields it did not settle
        // keep the earlier answers, and a read that failed outright leaves the earlier answers standing
        // (the fields it was asking again stay unanswered, from now).
        function merged(previous, next, asked) {
            if (!previous || previous.state !== 'done') return next;
            if (next.state === 'failed') {
                const failedFields = new Map(previous.failedFields);
                for (const field of asked || []) if (!previous.fields.has(field) || previous.failedFields.has(field)) failedFields.set(field, { error: next.error, code: null, at: next.at });
                return { ...previous, failedFields };
            }
            const facts = new Map(previous.facts), reasons = new Map(previous.reasons), failedFields = new Map(previous.failedFields);
            for (const field of next.fields) { facts.delete(field); reasons.delete(field); failedFields.delete(field); }
            next.facts.forEach((fact, field) => facts.set(field, fact));
            next.reasons.forEach((reason, field) => reasons.set(field, reason));
            next.failedFields.forEach((failed, field) => failedFields.set(field, failed));
            return { ...next, facts, reasons, failedFields, fields: new Set([...previous.fields, ...next.fields]), outlined: previous.outlined || next.outlined };
        }
        // The answers of one read, kept unless the building was forgotten while it ran.
        function keep(reader, buildings, stamps, entryFor, asked = null) {
            const held = ofSource(reader.id), kept = [], said = new Map();
            buildings.forEach((building, index) => {
                if (epochOf(building.key) !== stamps[index]) return;
                const before = held.get(building.key);
                const previous = before?.state === 'pending' ? before.previous : before;
                const entry = entryFor(building);
                said.set(building.key, entry);
                // Set anew, so the order of the map is the order of asking and the oldest can be let go.
                held.delete(building.key);
                held.set(building.key, reader.sync ? entry : merged(previous, entry, asked));
                kept.push(building);
            });
            for (const key of held.keys()) {
                if (held.size <= maxEntries) break;
                if (held.get(key).state !== 'pending') held.delete(key);
            }
            if (reader.sync) return;
            // The source is paused when it did not answer for a building, whatever an earlier read left standing.
            const failed = kept.filter(building => said.get(building.key).state === 'failed');
            if (failed.length && !pausedNow(reader.id)) paused.set(reader.id, { at: now(), error: said.get(failed[0].key).error });
            notify({ sourceId: reader.id, buildings: kept.filter(building => said.get(building.key).state === 'done').map(building => building.key),
                failed: failed.map(building => building.key) });
        }

        // At most `concurrency` reads of one source in flight, whoever asked.
        function gated(sourceId, concurrency, run) {
            if (!gates.has(sourceId)) gates.set(sourceId, { active: 0, waiting: [] });
            const gate = gates.get(sourceId);
            return new Promise(resolve => {
                const start = () => {
                    gate.active += 1;
                    run().then(resolve, resolve).finally(() => { gate.active -= 1; const next = gate.waiting.shift(); if (next) next(); });
                };
                if (gate.active < concurrency) start(); else gate.waiting.push(start);
            });
        }

        function readChunk(reader, chunk, stamps, timeoutMs, fields) {
            // The source may have refused while this read waited for its turn: it is not made.
            const pause = pausedNow(reader.id);
            if (pause) { keep(reader, chunk, stamps, () => ({ state: 'failed', error: pause.error, at: pause.at }), fields); return Promise.resolve(); }
            const stat = statOf(reader.id);
            stat.reads += 1; stat.buildings += chunk.length;
            // A read that outlasts its time is told to stop, so it does not go on behind a freed slot.
            const stop = typeof AbortController === 'function' ? new AbortController() : null;
            return new Promise((resolve, reject) => {
                const guard = timer(() => {
                    reject(new Error(`${reader.name || reader.id} did not answer within ${Math.round(timeoutMs / 1000)} s`));
                    stop?.abort();
                }, timeoutMs);
                Promise.resolve().then(() => reader.read(chunk, { signal: stop ? stop.signal : null, fields })).then(rows => { clear(guard); resolve(rows); }, error => { clear(guard); reject(error); });
            }).then(rows => {
                const list = Array.isArray(rows) ? rows : [];
                keep(reader, chunk, stamps, building => answered(reader, building, list), fields);
            }, error => {
                stat.failed += 1;
                const message = error && error.message ? error.message : String(error);
                console.error(`[${new Date().toISOString()}] [building-facts] ${reader.id} did not answer for ${chunk.length} buildings: ${message}`);
                keep(reader, chunk, stamps, () => ({ state: 'failed', error: message, at: now() }), fields);
            });
        }

        // What a reader of the record in hand states of these buildings' records, now: Map key → entry.
        function statedNow(reader, buildings) {
            let rows = null, failure = null;
            try { rows = reader.read(buildings, { signal: null }) || []; } catch (error) { failure = error && error.message ? error.message : String(error); }
            return new Map(buildings.map(building => [building.key, failure === null ? answered(reader, building, rows) : { state: 'failed', error: failure, at: now() }]));
        }

        // Asks a source about the buildings it has not answered yet (for `fields`: those of its fields the
        // question wants; all of them when not given), in as few reads as its reader allows, and resolves
        // once every one of `buildings` is answered or failed. Reads are shared: a building already being
        // asked about is waited for, never asked twice. Never rejects.
        function read(sourceId, buildings, fields = null) {
            const reader = readerOf(sourceId);
            if (!reader) throw new Error(`Unknown building fact source: ${sourceId}`);
            const asked = (fields || reader.fields || []).filter(field => !reader.fields || reader.fields.includes(field));
            const held = ofSource(sourceId), waits = [], todo = [], seen = new Set();
            for (const building of buildings) {
                if (!building || typeof building.key !== 'string' || seen.has(building.key)) continue;
                seen.add(building.key);
                const entry = held.get(building.key);
                if (entry?.state === 'pending') waits.push(entry.promise);
                else if (reader.sync || unasked(entry, sourceId) || asked.some(field => unasked(entry, sourceId, field))
                    || (reader.outlines && entry.state === 'done' && !entry.outlined && building.geometry)) todo.push(building);
            }
            const settledAll = () => Promise.all(waits).then(() => undefined);
            if (!todo.length) return settledAll();
            const stamps = todo.map(building => epochOf(building.key));
            if (reader.sync) {
                // The reader answers from what it is given (the building's own record): no request, no wait.
                const stated = statedNow(reader, todo);
                keep(reader, todo, stamps, building => stated.get(building.key));
                return settledAll();
            }
            // While the source is paused its buildings count as unanswered since the failure, with no read.
            const pause = pausedNow(sourceId);
            if (pause) {
                todo.forEach(building => held.set(building.key, { state: 'failed', error: pause.error, at: pause.at }));
                return settledAll();
            }
            const batch = { ...DEFAULT_BATCH, ...(reader.batch || {}) };
            const size = Number.isFinite(batch.max) && batch.max > 0 ? Math.floor(batch.max) : todo.length;
            for (let start = 0; start < todo.length; start += size) {
                const chunk = todo.slice(start, start + size);
                const promise = gated(sourceId, Math.max(1, batch.concurrency || 1), () => readChunk(reader, chunk, stamps.slice(start, start + size), batch.timeoutMs, asked));
                chunk.forEach(building => {
                    const before = held.get(building.key);
                    held.set(building.key, { state: 'pending', promise, previous: before?.state === 'done' ? before : null });
                });
                waits.push(promise);
            }
            return settledAll();
        }

        // What is known now of one field of one building under a city's list, asking nothing. `state`:
        // 'known' (value and its fact); 'pending' (`next` names the source to ask before more can be said);
        // 'unknown' (every listed source answered and none states it); 'unavailable' (none states it and
        // one did not answer). `misses` says why each source passed over gave nothing ({ sourceId,
        // sourceName, code, message }; code 'unavailable': it did not answer). A known value found
        // after a better source failed is `degraded`: it stands for now, and a later question may answer
        // with the better source's. `own`: a question's answers from the readers of its own records (get),
        // which stand for that question whatever another question's records say meanwhile.
        function peek(list, key, field, own = null) {
            const misses = [];
            let failed = false;
            for (const entry of list) {
                if (!entry.fields.includes(field)) continue;
                const held = standing(own?.get(entry.id)?.get(key) || entryOf(entry.id, key), entry.id, field);
                if (!held || held.state === 'pending' || unasked(held, entry.id, field)) return { state: 'pending', value: null, fact: null, misses, next: entry.id };
                const sourceName = readerOf(entry.id)?.name || entry.id;
                if (held.state === 'failed') {
                    failed = true;
                    misses.push({ sourceId: entry.id, sourceName, code: 'unavailable', message: held.error });
                    continue;
                }
                const fieldFailure = held.failedFields.get(field);
                if (fieldFailure) {
                    failed = true;
                    misses.push({ sourceId: entry.id, sourceName, code: 'unavailable', message: fieldFailure.error, ...(fieldFailure.code ? { sourceCode: fieldFailure.code } : {}) });
                    continue;
                }
                const fact = held.facts.get(field);
                if (fact) return { state: 'known', value: fact.value, fact, misses, degraded: failed };
                const reason = held.reasons.get(field);
                misses.push({ sourceId: entry.id, sourceName, code: reason?.code || 'no-value', message: reason?.message || '', ...(reason?.detail ? { detail: reason.detail } : {}) });
            }
            return { state: failed ? 'unavailable' : 'unknown', value: null, fact: null, misses };
        }

        // The fields of the buildings under a city's list: Map key → { field: { state, value, fact,
        // misses, degraded? } }, each 'known', 'unknown' or 'unavailable'. Each field is settled on its
        // own, so a slow source of one never delays another's: a source is asked only about the buildings
        // no better source answered for that field, all of them in one read. `signal` stops the waiting,
        // never a read others may share.
        async function get(list, buildings, fields, { signal = null } = {}) {
            const wanted = [...new Set(fields)];
            const unlisted = wanted.filter(field => !Object.hasOwn(FIELDS, field));
            if (unlisted.length) throw new Error(`Not a building fact field: ${unlisted.join(', ')}`);
            const pool = new Map(buildings.filter(building => building && typeof building.key === 'string').map(building => [building.key, building]));
            const own = new Map();
            for (const entry of list) {
                const reader = readerOf(entry.id);
                // A reader of the record in hand is read afresh, and its answers are this question's own:
                // they are what its records state, whatever another question's records say meanwhile. (They
                // are also left in the session for `peek`, as the latest said of each building.)
                if (reader?.sync) {
                    if (!own.has(entry.id)) {
                        own.set(entry.id, statedNow(reader, [...pool.values()]));
                        own.get(entry.id).forEach((stated, key) => ofSource(entry.id).set(key, stated));
                    }
                    continue;
                }
                // An answer a reader gave without the building's outline does not stand once there is one.
                if (!reader?.outlines) continue;
                for (const [key, building] of pool) {
                    const held = entryOf(entry.id, key);
                    if (held?.state === 'done' && !held.outlined && building.geometry) ofSource(entry.id).delete(key);
                }
            }
            const result = new Map([...pool.keys()].map(key => [key, {}]));
            const settle = async field => {
                // One round per listed source, and as many again for sources asked afresh meanwhile.
                for (let round = 0; round <= list.length * 2 + 1; round++) {
                    signal?.throwIfAborted();
                    const needs = new Map();
                    for (const [key, building] of pool) {
                        const answer = peek(list, key, field, own);
                        result.get(key)[field] = answer;
                        if (answer.state !== 'pending') continue;
                        if (!needs.has(answer.next)) needs.set(answer.next, []);
                        needs.get(answer.next).push(building);
                    }
                    if (!needs.size) return;
                    // A source is asked for every field of this question it lists, so one read serves them all.
                    const fieldsOf = sourceId => wanted.filter(wantedField => list.find(entry => entry.id === sourceId)?.fields.includes(wantedField));
                    await Promise.all([...needs].map(([sourceId, asked]) => read(sourceId, asked, fieldsOf(sourceId))));
                }
                throw new Error(`Building facts did not settle for ${field}.`);
            };
            await Promise.all(wanted.map(settle));
            signal?.throwIfAborted();
            return result;
        }

        // Every listed source's own value of a field of a building, in the list's order, as far as asked.
        function stated(list, key, field) {
            return list.filter(entry => entry.fields.includes(field)).map(entry => entryOf(entry.id, key)?.facts?.get(field)).filter(Boolean);
        }

        return Object.freeze({ read, get, peek, stated,
            // Forgets what the sources said of these buildings (all of them without keys), so the next
            // question asks again: the building card's "Check again". A read still under way for them
            // answers nothing.
            forget(keys = null) {
                if (!keys) { allEpoch += 1; entries.forEach(held => held.clear()); return; }
                keys.forEach(key => { epochs.set(key, (epochs.get(key) || 0) + 1); entries.forEach(held => held.delete(key)); });
            },
            subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
            // Reads made per source this session: { reads, buildings, failed }.
            stats: () => Object.fromEntries([...stats].map(([id, stat]) => [id, { ...stat }])) });
    }

    return Object.freeze({ FIELDS, BASES, DEFAULT_BATCH, factOf, listOf, createStore });
});
