// The page's estimated layouts: the one source of every building's estimated flats, and so of their
// numbers (storey::flat), for every view. X-ray in the model view and on the 2D map both ask here, and
// so do Plan stats (plan-units.js: the apartments it counts) and the effects advisor (the rooms of the
// buildings around a design). A
// building is planned once per page, under its identity, and both views get that same layout. Its
// inputs are never a view's: before planning, its street cell and the footprints around it are loaded,
// wherever the camera or the map is, and a building whose inputs cannot be loaded gets no layout
// rather than a different one. An existing building's height, and whether it has a floor model of its
// own, come from its 3D block, which is looked up here too. The inputs are gathered by
// estimated-layout-inputs.js; the planner runs in one worker, one calculation at a time. create() is testable in node with its collaborators
// injected; page() builds the page's instance.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.EstimatedLayouts = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
    'use strict';

    const FOOTPRINT_PAD_DEG = 0.0003; // about 30 m of footprints around a building: its neighbours
    const abortError = () => Object.assign(new Error('Layout no longer wanted.'), { name: 'AbortError' });
    const unavailable = (what, cause) => Object.assign(new Error(`The ${what} a layout needs could not be loaded.`),
        { code: 'inputs-unavailable', what, cause });

    /**
     * @param deps { inputs (estimated-layout-inputs.js), context (the planner's context: streetCellKey, hashText),
     *   turf, readStreets(cellKey) → Promise<features>, ensureFootprints(bbox) → Promise<{ failed }|undefined>,
     *   readBlocks(bbox) → Promise<{ items, failed }> (the 3D blocks of the cells over bbox),
     *   plan(subject, context) → Promise<planned> (the worker), env(options, streetsFor) → an inputs env }
     */
    function create({ inputs, context, turf, readStreets, ensureFootprints, readBlocks, plan, env }) {
        const streets = new Map();   // cell key → { features } | { promise }
        const layouts = new Map();   // identity → { promise, waiting (askers still waiting for it) }
        let queue = Promise.resolve(), generation = 0, active = 0;
        const listeners = new Set();
        const changed = () => listeners.forEach(listener => { try { listener(); } catch (error) { console.error(error); } });

        // A street cell's centrelines, read once per page; a failed read is asked again next time.
        function streetsOf(key) {
            const known = streets.get(key);
            if (known?.features) return Promise.resolve(known.features);
            if (known?.promise) return known.promise;
            const promise = Promise.resolve().then(() => readStreets(key)).then(features => {
                streets.set(key, { features: Array.isArray(features) ? features : [] });
                return streets.get(key).features;
            }, error => {
                streets.delete(key);
                throw unavailable('street data', error);
            });
            streets.set(key, { promise });
            return promise;
        }
        const streetsNow = subject => {
            const key = context.streetCellKey(subject, turf);
            return key ? streets.get(key)?.features ?? null : [];
        };

        // Everything a layout reads that a view may have loaded only in part: the building's street
        // cell and the footprints around it (its neighbours).
        async function loadInputs(subject) {
            const key = context.streetCellKey(subject, turf);
            const [w, s, e, n] = turf.bbox(subject);
            const [, footprints] = await Promise.all([key ? streetsOf(key) : null,
                Promise.resolve(ensureFootprints([w - FOOTPRINT_PAD_DEG, s - FOOTPRINT_PAD_DEG, e + FOOTPRINT_PAD_DEG, n + FOOTPRINT_PAD_DEG]))]);
            if (footprints?.failed) throw unavailable('existing buildings');
        }

        // A building's identity: which building (its design and index, or its own id), its form, height
        // and rules, and the Access its flats are reached by. What surrounds it is not part of it: the
        // first layout of the page stands until the designs or the parcels change (invalidate). A plan
        // that is not applied is its own scene (its `key`), and a layout with rooms its own layout.
        function identityOf(kind, feature, known, options) {
            const p = feature.properties || {};
            return context.hashText(JSON.stringify([kind, known.steppedKey || [p.proposalId ?? null, p.buildingIndex ?? null, p.sourceFeatureId ?? feature.id ?? p.id ?? p.object_id ?? null],
                known.subject.geometry, known.heightM, known.statedUse ?? null, (known.parts || []).map((part, index) => [part.geometry, known.partHeights?.[index] ?? null]),
                known.rules ?? null, options.accessOverride ?? 'auto', options.representation ?? null, options.salt ?? null,
                options.scene?.key ?? null, options.emitRooms === true]));
        }

        // An existing building's 3D block ({ source, object_id }, as its footprint names itself), or null
        // when its cells have none. The first answer stands for the page, so a source answering
        // differently later (a stand-in while it backs off) cannot give the building a second height.
        const blocks = new Map();     // `source:id` → Promise<record|null>
        function blockOf(feature) {
            const p = feature.properties || {};
            const id = p.object_id ?? p.id ?? feature.id;
            const key = `${p.source}:${id}`;
            if (!blocks.has(key)) {
                const promise = Promise.resolve().then(() => readBlocks(turf.bbox(feature))).then(({ items = [], failed = 0 } = {}) => {
                    if (failed) throw unavailable('3D buildings');
                    return items.find(item => item?.source === p.source && item.object_id != null && String(item.object_id) === String(id)) || null;
                }, error => { throw error.code === 'inputs-unavailable' ? error : unavailable('3D buildings', error); });
                blocks.set(key, promise);
                promise.catch(() => { if (blocks.get(key) === promise) blocks.delete(key); });
            }
            return blocks.get(key);
        }

        // The worker takes one calculation at a time; a layout every asker has stopped waiting for is skipped.
        function queued(entry, task) {
            const run = queue.then(() => {
                if (entry.waiting === 0) throw abortError();
                active++;
                return task().finally(() => { active--; });
            });
            queue = run.catch(() => { /* The caller gets this failure through `run`; the queue moves on. */ });
            return run;
        }

        // Waits for a shared layout as one asker; `signal` stops this asker's wait, not the others'.
        function wait(entry, signal) {
            if (!signal) { entry.waiting = Infinity; return entry.promise; }
            if (signal.aborted) return Promise.reject(abortError());
            entry.waiting++;
            return new Promise((resolve, reject) => {
                const stop = () => { entry.waiting--; reject(abortError()); };
                signal.addEventListener('abort', stop, { once: true });
                entry.promise.then(value => { signal.removeEventListener('abort', stop); entry.waiting--; resolve(value); },
                    error => { signal.removeEventListener('abort', stop); entry.waiting--; reject(error); });
            });
        }

        // `shapeOf(env)` is the building's cheap shape (or null: no layout); `build(env, shape)` its request.
        function layoutOf(kind, feature, shapeOf, build, options, signal) {
            const known = shapeOf(env(options, () => null));
            if (!known) return Promise.resolve(null);
            const id = identityOf(kind, feature, known, options);
            let entry = layouts.get(id);
            if (!entry) {
                entry = { waiting: 0 };
                entry.promise = (async () => {
                    await loadInputs(known.subject);
                    const request = build(env(options, streetsNow), known);
                    const planned = await queued(entry, () => plan(request.subject, request.context));
                    return { request, planned };
                })();
                layouts.set(id, entry);
                entry.promise.then(changed, () => { if (layouts.get(id) === entry) layouts.delete(id); changed(); });
            }
            return wait(entry, signal);
        }

        return {
            /**
             * A proposed building's layout ({ request, planned }), or null when it gets none. Options: the
             * Access (accessOverride), the Planned form (representation, salt), `scene` for a building of
             * a plan that is not applied ({ key, buildings, parcels, corridorLines }), `emitRooms`.
             */
            planned: (feature, { signal, ...options } = {}) => layoutOf('planned', feature, e => inputs.shape(feature, e),
                (e, known) => inputs.planned(feature, e, known), options, signal),
            /**
             * An existing building's layout from its footprint (the page's footprint pool), or null when it
             * gets none: its 3D block gives a floor model of its own, another use, or no height. The block is
             * looked up here, never handed in by a view, so every view lays it out at the same height.
             */
            // Only Access (and rooms) apply to it: the Planned form and its variation are proposed buildings'.
            existing: async (feature, { signal, accessOverride = 'auto', emitRooms = false } = {}) => {
                if (signal?.aborted) throw abortError();
                const record = await blockOf(feature);
                return layoutOf('existing', feature, e => inputs.existingShape(feature, record, e),
                    (e, known) => inputs.existing(feature, known, e), { accessOverride, ...(emitRooms ? { emitRooms } : {}) }, signal);
            },
            // The designs or the parcels changed: every building is planned again when next asked (a
            // layout being worked on still answers its askers).
            invalidate() { generation++; layouts.clear(); changed(); },
            // Bumped by invalidate(): a view holding layouts asks again.
            get generation() { return generation; },
            // Street cells or plans still being worked on, for the views' notes.
            get pending() { return [...streets.values()].filter(item => item.promise).length + active; },
            onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); }
        };
    }

    // The page's instance, from the page's planner, inputs, street API and footprint loader.
    let instance = null;
    function page(win = root) {
        if (instance) return instance;
        const context = win.__defaultFloorPlanContext, inputs = win.EstimatedLayoutInputs;
        let client = null;
        instance = create({
            inputs, context, turf: win.turf,
            readStreets: inputs.streetReader(win, context),
            ensureFootprints: bbox => (typeof win.ensureBuildingFootprintsForBounds === 'function'
                ? win.ensureBuildingFootprintsForBounds([[bbox[1], bbox[0]], [bbox[3], bbox[2]]]) : undefined),
            readBlocks: bbox => win.BuildingSourceClient.loadBox({ kind: 'near', box: bbox }),
            plan: (subject, request) => (client ??= win.__defaultFloorPlanWorker.create({
                spawn: () => new Worker(win.appendBuildToken('js/default-floor-plan-worker.js'))
            })).plan(subject, request),
            env: (options, streetsFor) => inputs.pageEnv(win, { ...options, streetsFor })
        });
        win.addEventListener('proposedBuildingsUpdated', () => instance.invalidate());
        win.addEventListener('parcelFabricCommitted', () => instance.invalidate());
        return instance;
    }

    return { create, page };
});
