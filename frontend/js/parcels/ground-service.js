// Immutable cadastral parcel repository.
//
// All consumers ask this repository for ground. It alone decides whether the answer comes from
// retained memory, an in-flight request, or the transport. A missing parcel is cached only when
// the transport explicitly says it is absent; unavailable/partial responses are errors and are
// always retryable. The repository never reads or writes Leaflet.
(function attachCadastralRepository(global, factory) {
    const exported = factory(global);
    if (typeof module === 'object' && module.exports) module.exports = exported;
    if (global) {
        const fabric = global.LiveParcelFabric;
        const service = exported.createCadastralParcelRepository({
            root: global,
            transport: global.__cadastralGroundTransport,
            convertFeatures: global.convertGeoJSON,
            footprintOf: record => global.__planOrder && typeof global.__planOrder.footprintOf === 'function'
                ? global.__planOrder.footprintOf(record)
                : null,
            cadastreParcelIdsOf: record => global.__claims && typeof global.__claims.cadastreParcelIdsOf === 'function'
                ? global.__claims.cadastreParcelIdsOf(record)
                : (record && record.cadastreParcelIds) || [],
            boundsKeysOf: bounds => typeof global.getRequiredGridCells === 'function'
                ? Array.from(global.getRequiredGridCells(bounds, 0))
                : [],
            // A grid cell's WGS84 [west, south, east, north] extent, from its four projected corners.
            // The grid size is the one getRequiredGridCells reads (parcels/state.js publishes it).
            cellBoundsOf: key => {
                const size = Number(global.PARCELS_GRID_SIZE ?? global.CityConfigManager?.getParcelGridSize?.());
                const toLatLng = global.CityConfigManager?.datasetToLatLng;
                const [gridE, gridN] = String(key).split(',').map(Number);
                if (!(size > 0) || typeof toLatLng !== 'function' || ![gridE, gridN].every(Number.isFinite)) return null;
                const corners = [[gridE, gridN], [gridE + 1, gridN], [gridE, gridN + 1], [gridE + 1, gridN + 1]]
                    .map(([e, n]) => toLatLng(e * size, n * size));
                if (!corners.every(corner => Array.isArray(corner) && corner.length >= 2 && corner.every(Number.isFinite))) return null;
                return [Math.min(...corners.map(c => c[1])), Math.min(...corners.map(c => c[0])),
                    Math.max(...corners.map(c => c[1])), Math.max(...corners.map(c => c[0]))];
            },
            onFeatures: async (features, context = {}) => {
                if (!fabric || !features.length) return;
                // A repository consumer may write only to the fabric draft it was
                // explicitly given. An unrelated viewport request must never leak into whichever
                // proposal happens to be applying at the time.
                if (context.mutation) {
                    // The boot replay's slicer seeds an arriving cell's parcels a few at a time.
                    if (context.slicer) await global.__workSlicer.runSliced(context.mutation.seedCadastreSteps(features), context.slicer);
                    else context.mutation.seedCadastre(features);
                    return;
                }

                // Outside a domain transaction, do not open an empty revision for facts whose
                // cadastral ground is already represented by the committed partition. This check
                // is an integration concern at the repository/fabric adapter — never a cache or
                // renderer fallback.
                const ids = features.map(feature => fabric.featureId(feature));
                const absent = fabric.absentCadastreIds(ids, { includeCorridors: true });
                if (!absent.length) return;
                const absentIds = new Set(absent);
                const unpublished = features.filter(feature => absentIds.has(fabric.featureId(feature)));
                if (!unpublished.length) return;
                if (global.ProposalManager && typeof global.ProposalManager.integrateCadastralGround === 'function') {
                    const integrated = await global.ProposalManager.integrateCadastralGround(unpublished);
                    if (!integrated || integrated.ok !== true) {
                        throw new Error('Cadastral ground could not be integrated into the live parcel fabric.');
                    }
                } else throw new Error('ParcelMutation is unavailable for cadastral integration.');
            }
        });
        try { delete global.__cadastralGroundTransport; } catch (_) { global.__cadastralGroundTransport = undefined; }
        global.CadastralParcelRepository = service;
        exported.CadastralParcelRepository = service;
    }
})(typeof window !== 'undefined' ? window : globalThis, function cadastralRepositoryFactory(defaultRoot) {
    'use strict';

    const FOOTPRINT_BATCH_SIZE = 20;
    const FOOTPRINT_CONCURRENCY = 6;
    const BOUNDS_CONCURRENCY = 6;

    function clone(value) {
        if (value === undefined || value === null) return value;
        if (typeof structuredClone === 'function') {
            try { return structuredClone(value); } catch (_) { /* JSON fallback */ }
        }
        return JSON.parse(JSON.stringify(value));
    }

    // Retained facts are immutable for the session; freezing them makes that a runtime guarantee
    // and lets peekMany hand out the stored objects without cloning.
    function deepFreeze(value, seen = new WeakSet()) {
        if (!value || typeof value !== 'object' || seen.has(value) || Object.isFrozen(value)) return value;
        seen.add(value);
        Object.getOwnPropertyNames(value).forEach(key => deepFreeze(value[key], seen));
        return Object.freeze(value);
    }

    function now() {
        return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    }

    function normalizeId(value) {
        return value === undefined || value === null ? '' : String(value).trim();
    }

    function assertCadastralIds(values) {
        // This API is the cadastral boundary. IDs are opaque; their role comes from this contract
        // and the provenance stamped on accepted features, never from punctuation in the value.
        return Array.from(new Set(Array.from(values || []).map(normalizeId).filter(Boolean)));
    }

    function featureId(feature) {
        const props = feature && feature.properties || {};
        return normalizeId(props.parcelId ?? props.parcel_id ?? props.PARCEL_ID ?? props.id);
    }

    function geometryFingerprint(geometry) {
        const geom = geometry && geometry.type === 'Feature' ? geometry.geometry : geometry;
        return geom && geom.type ? JSON.stringify(geom) : '';
    }

    function multiPolygonOfFootprints(footprints) {
        const polygons = [];
        (footprints || []).forEach(value => {
            const geom = value && value.type === 'Feature' ? value.geometry : value;
            if (!geom) return;
            if (geom.type === 'Polygon') polygons.push(clone(geom.coordinates));
            else if (geom.type === 'MultiPolygon') clone(geom.coordinates).forEach(coords => polygons.push(coords));
        });
        if (!polygons.length) return null;
        return polygons.length === 1
            ? { type: 'Polygon', coordinates: polygons[0] }
            : { type: 'MultiPolygon', coordinates: polygons };
    }

    // Stops one caller waiting when its signal aborts, without cancelling the shared work itself.
    function untilCancelled(promise, signal) {
        if (!signal) return promise;
        if (signal.aborted) return Promise.reject(signal.reason);
        return new Promise((resolve, reject) => {
            const cancel = () => reject(signal.reason);
            signal.addEventListener('abort', cancel, { once: true });
            promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
        });
    }

    function createCadastralParcelRepository(dependencies = {}) {
        const root = dependencies.root || defaultRoot || {};
        const source = dependencies.transport || null;
        const health = root.ParcelSourceHealth || (typeof require === 'function' ? require('./source-health.js') : null);
        const gridApi = () => root.GeometryTolerances || (typeof require === 'function' ? require('../geometry-tolerances.js') : null);
        const timedTransport = operation => {
            const configured = root.PARCEL_LOAD_TIMEOUT_MS;
            const timeoutMs = typeof configured === 'number' && Number.isFinite(configured) && configured > 0
                ? configured : 30000;
            return health.withDeadline(operation, { timeoutMs, code: 'cadastral-ground-unavailable' });
        };
        const featureStores = new Map();
        const absentStores = new Map();
        const idInFlight = new Map();
        const footprintInFlight = new Map();
        const footprintResults = new Map();
        const boundsInFlight = new Map();
        const loadedBounds = new Map();
        const roadIdsInFlight = new Map();
        const roadIdsByBounds = new Map();

        const cityKey = () => {
            try {
                const manager = root.CityConfigManager;
                const value = manager && typeof manager.getCurrentCityId === 'function'
                    ? manager.getCurrentCityId()
                    : (typeof root.getCurrentCityId === 'function' ? root.getCurrentCityId() : root.CURRENT_CITY_ID);
                return normalizeId(value) || 'default';
            } catch (_) {
                return 'default';
            }
        };
        const scoped = (city, key) => `${city}\u0000${key}`;
        const storeFor = (collection, city) => {
            if (!collection.has(city)) collection.set(city, new Map());
            return collection.get(city);
        };
        const featureStore = city => storeFor(featureStores, city);
        const absentStore = city => {
            if (!absentStores.has(city)) absentStores.set(city, new Set());
            return absentStores.get(city);
        };
        const transport = () => dependencies.transport || source;
        const emit = (handler, detail) => {
            if (typeof handler === 'function') {
                try { handler(detail); } catch (_) { /* progress cannot alter the result */ }
            }
        };
        const pendingForCity = (registry, city) => {
            const prefix = `${city}\u0000`;
            return Array.from(new Set(Array.from(registry.entries())
                .filter(([key]) => key.startsWith(prefix))
                .map(([, task]) => task)));
        };

        function normalizeFeatures(input, options = {}) {
            const raw = Array.isArray(input) ? input : [];
            let features = raw;
            if (options.skipConversion !== true) {
                const convert = dependencies.convertFeatures;
                if (typeof convert !== 'function') throw new Error('Cadastral coordinate conversion is unavailable.');
                const converted = convert({ type: 'FeatureCollection', features: raw }, {
                    sourceSrid: options.sourceSrid,
                    city: options.city
                });
                if (!converted || !Array.isArray(converted.features)) {
                    throw new Error('Cadastral coordinate conversion returned no FeatureCollection.');
                }
                features = converted.features;
            }
            return features.map(rawFeature => {
                const feature = clone(rawFeature);
                const id = featureId(feature);
                if (!id) {
                    const error = new Error('Cadastral transport returned a feature without parcelId.');
                    error.code = 'cadastral-feature-id-missing';
                    throw error;
                }
                assertCadastralIds([id]);
                if (!feature.geometry || !/Polygon$/.test(String(feature.geometry.type || ''))) {
                    const error = new Error(`Cadastral parcel ${id} has no polygon geometry.`);
                    error.code = 'cadastral-feature-geometry-invalid';
                    throw error;
                }
                const props = feature.properties || (feature.properties = {});
                props.parcelId = id;
                props.id = id;
                props.cadastreParcelIds = [id];
                return feature;
            });
        }

        // Retained facts are deep-frozen, and every consumer (the fabric's seedCadastre included)
        // clones what it keeps, so the stored objects go out as they are. Cloning here cost a
        // second copy of every arriving parcel on each pan.
        async function provideFeatures(features, options = {}) {
            const list = (Array.isArray(features) ? features : []).filter(Boolean);
            if (!list.length || typeof dependencies.onFeatures !== 'function') return;
            await dependencies.onFeatures(list, {
                city: normalizeId(options.city) || cityKey(),
                mutation: options.mutation || null, slicer: options.slicer || null
            });
        }

        function retainTransportFeatures(features, city) {
            const store = featureStore(city);
            const absent = absentStore(city);
            const staged = new Map();
            // Every transport (the server, the DGU fallback) delivers the same parcel on the one grid,
            // so the same parcel compares equal whoever served it (geometry-tolerances.js).
            for (const feature of features.map(raw => gridApi().snapFeature(raw))) {
                const id = featureId(feature);
                const current = staged.get(id) || store.get(id);
                if (current) {
                    // Cadastral facts are immutable for a session. Conflicting geometry is an
                    // upstream data error, not permission to replace the ground under proposals.
                    if (JSON.stringify(current.geometry) !== JSON.stringify(feature.geometry)) {
                        const error = new Error(`Conflicting cadastral geometry received for ${id}.`);
                        error.code = 'cadastral-feature-conflict';
                        error.parcelId = id;
                        throw error;
                    }
                    continue;
                }
                staged.set(id, feature);
            }
            staged.forEach((feature, id) => store.set(id, deepFreeze(feature)));
            staged.forEach((_feature, id) => absent.delete(id));
            return Array.from(new Set(features.map(featureId)));
        }

        function explicitTransportResult(result, requestedIds) {
            if (!result || result.status === 'unavailable') {
                const error = new Error(result && result.message || 'Cadastral transport is unavailable.');
                error.code = 'cadastral-transport-unavailable';
                throw error;
            }
            if (result.status === 'partial') {
                const error = new Error(result.message || 'Cadastral transport returned a partial response.');
                error.code = 'cadastral-transport-partial';
                throw error;
            }
            const absentIds = assertCadastralIds(result.absentIds || []);
            if (requestedIds && !Array.isArray(result.absentIds) && result.complete !== true) {
                const error = new Error('Cadastral id transport did not declare whether its result is complete.');
                error.code = 'cadastral-transport-ambiguous';
                throw error;
            }
            return {
                ...result,
                status: result.status || 'ready',
                features: Array.isArray(result.features) ? result.features : [],
                absentIds
            };
        }

        async function acceptTransportResult(rawResult, options = {}) {
            const result = explicitTransportResult(rawResult, options.requestedIds);
            // Normalize and validate the complete response before either repository or fabric sees
            // it. A transport that claims completeness but omits an id must not partially publish
            // the facts it happened to return.
            const normalized = normalizeFeatures(result.features, {
                skipConversion: options.skipConversion === true,
                sourceSrid: result.sourceSrid,
                city: options.city
            });
            const responseIds = normalized.map(featureId);
            if (options.requestedIds && result.complete === true) {
                const found = new Set(responseIds);
                const explicitAbsent = new Set(result.absentIds);
                const undeclared = options.requestedIds.filter(id => !found.has(id) && !explicitAbsent.has(id));
                if (undeclared.length) {
                    const error = new Error(`Cadastral transport omitted ${undeclared.length} id(s) from a complete response.`);
                    error.code = 'cadastral-transport-inconsistent';
                    error.parcelIds = undeclared;
                    throw error;
                }
            }
            const city = normalizeId(options.city) || cityKey();
            const ids = retainTransportFeatures(normalized, city);
            const absent = absentStore(city);
            result.absentIds.forEach(id => absent.add(id));
            return { ...result, ids };
        }

        // An identify response supplies exact parcel facts, never completeness for a viewport cell.
        // No-hit points are deliberately not cached: they say nothing about nearby ground.
        async function ensurePoint(point, options = {}) {
            if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)
                || Math.abs(point[0]) > 180 || Math.abs(point[1]) > 90) throw new Error('Invalid cadastral point.');
            const city = normalizeId(options.city) || cityKey();
            const fetchPoint = transport()?.fetchPoint;
            if (typeof fetchPoint !== 'function') throw new Error('Cadastral point transport is unavailable.');
            const raw = await fetchPoint(point, { city });
            if (raw?.complete !== true || raw?.queryType !== 'point') throw new Error('Cadastral point response is incomplete.');
            const result = await acceptTransportResult(raw, { city, skipConversion: raw.returnsWGS84 === true });
            const features = result.ids.map(id => clone(featureStore(city).get(id)));
            if (options.retainOnly !== true) await provideFeatures(features, { city });
            return { status: 'ready', queryType: 'point', ids: result.ids, features };
        }

        async function ensureIds(parcelIds, options = {}) {
            const started = now();
            const city = normalizeId(options.city) || cityKey();
            const ids = assertCadastralIds(parcelIds);
            const store = featureStore(city);
            const absent = absentStore(city);
            emit(options.onProgress, { phase: 'ground-check-ids', total: ids.length });

            // A footprint request can return the same immutable cadastral facts. Join requests that
            // were already running before this call, then decide what is actually missing. The
            // reverse path in ensureFootprint follows the same rule; whichever request starts first
            // owns the transport and the other observes its repository commit.
            const footprintWaits = pendingForCity(footprintInFlight, city);
            if (footprintWaits.length) await Promise.all(footprintWaits);

            const cachedIds = ids.filter(id => store.has(id));
            const knownAbsent = ids.filter(id => absent.has(id));
            const waitingIds = [];
            const requestedIds = [];
            const waits = new Set();

            ids.forEach(id => {
                if (store.has(id) || absent.has(id)) return;
                const pending = idInFlight.get(scoped(city, id));
                if (pending) {
                    waitingIds.push(id);
                    waits.add(pending);
                } else requestedIds.push(id);
            });

            let ownRequest = null;
            if (requestedIds.length) {
                const requestTransport = transport();
                const fetchByIds = requestTransport && requestTransport.fetchByIds;
                if (typeof fetchByIds !== 'function') throw new Error('Cadastral id transport is unavailable.');
                emit(options.onProgress, {
                    phase: 'ground-load-ids', done: 0, total: ids.length,
                    requested: requestedIds.length, cached: cachedIds.length
                });
                ownRequest = Promise.resolve()
                    .then(() => timedTransport((signal, activity) => fetchByIds(requestedIds, {
                        city,
                        signal,
                        onProgress: progress => {
                            // A source still reporting work (a council download or import) is alive.
                            activity?.touch?.();
                            emit(options.onProgress, progress && progress.phase ? progress : {
                                phase: 'ground-load-ids-progress',
                                done: typeof progress === 'number' ? progress : progress && progress.done,
                                total: requestedIds.length
                            });
                        }
                    })))
                    .then(result => acceptTransportResult(result, {
                        city,
                        requestedIds,
                        skipConversion: result && result.returnsWGS84 === true,
                        mutation: options.mutation || null, slicer: options.slicer || null
                    }))
                    .finally(() => {
                        requestedIds.forEach(id => {
                            const key = scoped(city, id);
                            if (idInFlight.get(key) === ownRequest) idInFlight.delete(key);
                        });
                    });
                requestedIds.forEach(id => idInFlight.set(scoped(city, id), ownRequest));
                waits.add(ownRequest);
            }
            if (waits.size) await Promise.all(waits);

            const foundIds = ids.filter(id => store.has(id));
            const absentIds = ids.filter(id => absent.has(id));
            const unavailableIds = ids.filter(id => !store.has(id) && !absent.has(id));
            if (unavailableIds.length) {
                const error = new Error(`Cadastral ground remains unavailable for: ${unavailableIds.join(', ')}`);
                error.code = 'cadastral-ground-unavailable';
                error.parcelIds = unavailableIds;
                throw error;
            }
            emit(options.onProgress, {
                phase: 'ground-ids-ready',
                cached: cachedIds.length,
                loaded: foundIds.filter(id => !cachedIds.includes(id)).length,
                absent: absentIds.length,
                total: ids.length
            });
            const features = foundIds.map(id => clone(store.get(id)));
            if (options.retainOnly !== true) {
                await provideFeatures(features, { city, mutation: options.mutation || null, slicer: options.slicer || null });
            }
            return {
                status: absentIds.length ? 'partial' : 'ready',
                ids,
                features,
                foundIds,
                cachedIds,
                requestedIds,
                waitingIds,
                knownAbsent,
                absentIds,
                missingIds: absentIds.slice(),
                unavailableIds: [],
                requestCount: ownRequest ? 1 : 0,
                elapsed: now() - started
            };
        }

        function footprintOf(record) {
            if (typeof dependencies.footprintOf === 'function') {
                try { return dependencies.footprintOf(record); } catch (_) { return null; }
            }
            const geometry = record && record.geometry;
            if (!geometry) return null;
            if (geometry.type === 'Feature') return geometry;
            return geometry.type ? { type: 'Feature', properties: {}, geometry } : null;
        }

        function cadastreIdsOf(record) {
            const raw = typeof dependencies.cadastreParcelIdsOf === 'function'
                ? dependencies.cadastreParcelIdsOf(record)
                : (record && record.cadastreParcelIds);
            return assertCadastralIds(raw || []);
        }

        // What the retained parcels say about a footprint: the parcels it reaches into (ids), the
        // share of it they cover (coverage, a measurement for display and logs), and, when
        // `options.complete` asks, whether it stands wholly on them (complete). The transport answers
        // candidates only (/parcels/under), so this is the one place a footprint's ground is judged.
        function retainedCoverageOf(geometry, city, options = {}) {
            const askComplete = options.complete === true;
            const none = askComplete ? { ids: [], coverage: 0, complete: false } : { ids: [], coverage: 0 };
            const geom = geometry && geometry.type === 'Feature' ? geometry.geometry : geometry;
            const footprint = geom && geom.type
                ? { type: 'Feature', properties: {}, geometry: clone(geom) }
                : null;
            if (!footprint) return none;
            const requestedIds = assertCadastralIds(options.ids || []);
            const stored = requestedIds.length
                ? requestedIds.map(id => featureStore(city).get(id)).filter(Boolean).map(clone)
                : Array.from(featureStore(city).values(), clone);
            const supplied = dependencies.coverageOf;
            if (typeof supplied === 'function') {
                const answer = supplied(footprint, stored, { city }) || {};
                return {
                    ids: assertCadastralIds(answer.ids || []),
                    coverage: Math.max(0, Math.min(1, Number(answer.coverage) || 0)),
                    ...(askComplete ? { complete: answer.complete === true } : {})
                };
            }
            const order = root.__planOrder;
            const turf = root.turf;
            if (!order || typeof order.measureCoverage !== 'function'
                || !turf || typeof turf.area !== 'function') {
                return none;
            }
            try {
                const footprintArea = Number(turf.area(footprint)) || 0;
                if (!(footprintArea > 0)) return none;
                // Ancestors and covered area are measured apart (plan-order.js measureCoverage): an
                // edge sliver that is no ancestor still counts toward the area the footprint stands inside.
                const { hits, coveredArea } = order.measureCoverage(footprint, stored.map(feature => ({
                    id: featureId(feature),
                    feature
                })));
                const answer = {
                    ids: assertCadastralIds(hits.map(hit => hit.id)),
                    coverage: Math.max(0, Math.min(1, coveredArea / footprintArea))
                };
                if (!askComplete) return answer;
                // Standing wholly on the retained parcels is the shared rule, not a share of area:
                // no part of the footprint off them is ground (geometry-tolerances.js uncoveredBy +
                // isGround), as the flat-ground apply gate asks it.
                const grid = gridApi();
                const uncovered = grid.uncoveredBy(turf, footprint, stored, { site: 'ground-service.retainedCoverage' });
                return { ...answer, complete: !grid.isGround(turf, uncovered) };
            } catch (_) {
                return none;
            }
        }

        // A footprint's answer. Without a transport result it is the local check (`complete`
        // decides whether the transport is asked at all); with one, the ids fall back to the
        // transport's candidates when no retained parcel is reached.
        function footprintSummary(geometry, city, transportResult = null) {
            const retained = retainedCoverageOf(geometry, city, { complete: !transportResult });
            const resultIds = assertCadastralIds(transportResult && transportResult.ids || []);
            const ids = retained.ids.length ? retained.ids : resultIds;
            return {
                status: 'ready',
                ids,
                features: ids.map(id => clone(featureStore(city).get(id))).filter(Boolean),
                coverage: retained.coverage,
                ...(transportResult ? {} : { complete: retained.complete }),
                count: ids.length,
                queryMs: Number(transportResult && transportResult.queryMs) || null
            };
        }

        async function ensureFootprint(geometry, options = {}) {
            const started = now();
            const city = normalizeId(options.city) || cityKey();
            const geom = geometry && geometry.type === 'Feature' ? geometry.geometry : geometry;
            const fingerprint = geometryFingerprint(geom);
            if (!fingerprint) throw new Error('Cannot request cadastral ground without a polygon footprint.');
            const key = scoped(city, fingerprint);
            if (footprintResults.has(key)) {
                const result = clone(footprintResults.get(key));
                await provideFeatures(result.features, { city, mutation: options.mutation || null, slicer: options.slicer || null });
                return { members: 1, coveredMembers: 1, requests: 0, result, elapsed: now() - started };
            }
            const pending = footprintInFlight.get(key);
            if (pending) {
                const shared = clone(await pending);
                await provideFeatures(shared.result?.features, { city, mutation: options.mutation || null, slicer: options.slicer || null });
                return shared;
            }
            const requestTransport = transport();
            const fetchUnderGeometry = requestTransport && requestTransport.fetchUnderGeometry;
            const task = Promise.resolve()
                .then(async () => {
                    const idWaits = pendingForCity(idInFlight, city);
                    if (idWaits.length) await Promise.all(idWaits);
                    // A footprint already standing wholly on retained parcels needs no request.
                    const cached = footprintSummary(geom, city);
                    if (cached.complete) {
                        footprintResults.set(key, clone(cached));
                        return { cached };
                    }
                    if (typeof fetchUnderGeometry !== 'function') {
                        throw new Error('Cadastral footprint transport is unavailable.');
                    }
                    return timedTransport((signal, activity) => fetchUnderGeometry(geom, {
                        city,
                        signal,
                        onProgress: detail => { activity?.touch?.(); emit(options.onProgress, detail); }
                    }));
                })
                .then(async outcome => {
                    if (outcome && outcome.cached) {
                        return {
                            members: 1,
                            coveredMembers: 1,
                            fetchedMembers: 0,
                            requests: 0,
                            result: clone(outcome.cached),
                            elapsed: now() - started
                        };
                    }
                    const result = await acceptTransportResult(outcome, {
                        city,
                        skipConversion: outcome && outcome.returnsWGS84 === true
                    });
                    const summary = footprintSummary(geom, city, result);
                    footprintResults.set(key, clone(summary));
                    return { members: 1, coveredMembers: 0, fetchedMembers: 1, requests: 1, result: summary, elapsed: now() - started };
                })
                .finally(() => { if (footprintInFlight.get(key) === task) footprintInFlight.delete(key); });
            footprintInFlight.set(key, task);
            const result = clone(await task);
            await provideFeatures(result.result?.features, { city, mutation: options.mutation || null, slicer: options.slicer || null });
            return result;
        }

        async function ensureProposalGround(records, options = {}) {
            const started = now();
            const city = normalizeId(options.city) || cityKey();
            const members = (Array.isArray(records) ? records : []).filter(Boolean);
            const purpose = String(options.purpose || 'application');
            const declared = new Map(members.map(record => [record, cadastreIdsOf(record)]));
            const byIds = purpose === 'publish' ? [] : members.filter(record => declared.get(record).length);
            const allIds = assertCadastralIds(byIds.flatMap(record => declared.get(record)));
            emit(options.onProgress, { phase: 'ground-check', members: members.length, parcelIds: allIds.length, purpose });

            const idResult = allIds.length ? await ensureIds(allIds, {
                city,
                onProgress: options.onProgress,
                mutation: options.mutation || null, slicer: options.slicer || null
            }) : {
                cachedIds: [], requestedIds: [], waitingIds: [], missingIds: [], requestCount: 0, features: []
            };
            const profile = {
                members: members.length,
                cachedMembers: 0,
                loadedMembers: 0,
                coveredMembers: 0,
                fetchedMembers: 0,
                waitingMembers: 0,
                unavailableMembers: 0,
                requests: idResult.requestCount,
                idRequests: idResult.requestCount,
                footprintRequests: 0,
                parcels: idResult.features.length,
                serverMs: 0,
                slowestMs: 0,
                slowest: null,
                refused: [],
                failed: 0,
                missingIds: idResult.missingIds.slice()
            };
            const resolvedIds = new Set(idResult.foundIds || []);
            const cached = new Set(idResult.cachedIds);
            const requested = new Set(idResult.requestedIds);
            const waiting = new Set(idResult.waitingIds);
            byIds.forEach(record => {
                const ids = declared.get(record);
                if (ids.some(id => requested.has(id))) profile.loadedMembers += 1;
                else if (ids.some(id => waiting.has(id))) profile.waitingMembers += 1;
                else if (ids.every(id => cached.has(id))) profile.cachedMembers += 1;
            });

            const footprintGroups = new Map();
            const cachedFootprintFeatures = [];
            members.forEach(record => {
                if (purpose !== 'publish' && declared.get(record).length) return;
                const footprint = footprintOf(record);
                const fingerprint = geometryFingerprint(footprint);
                if (!footprint || !fingerprint) {
                    if (!record.site && !declared.get(record).length && !record.roadProposal?.definition?.bound
                        && record.roadProposal?.definition?.surfaceLandClaim === 'empty') {
                        const parts = root.__footprintParts?.footprintParts(record);
                        if (!parts?.invalid && parts?.surfaceLandClaim === 'empty' && !parts.polygons.length) {
                            profile.coveredMembers += 1;
                            return;
                        }
                    }
                    const error = new Error(`Proposal ${record.proposalId || record.title || ''} has neither cadastral ids nor a usable footprint.`);
                    error.code = 'proposal-cadastral-ground-unspecified';
                    throw error;
                }
                const key = scoped(city, fingerprint);
                if (footprintResults.has(key)) {
                    profile.cachedMembers += 1;
                    const cachedResult = footprintResults.get(key);
                    (cachedResult?.ids || []).forEach(id => resolvedIds.add(String(id)));
                    cachedFootprintFeatures.push(...(cachedResult?.features || []));
                } else if (footprintGroups.has(key)) {
                    footprintGroups.get(key).records.push(record);
                } else {
                    footprintGroups.set(key, { records: [record], footprint, key });
                }
            });
            // A cached answer is still an answer to this transaction. Repository retention and
            // live-fabric membership are deliberately independent, so each consumer gets the
            // immutable facts provisioned into its own explicit draft even when transport is not
            // involved.
            if (cachedFootprintFeatures.length) {
                await provideFeatures(cachedFootprintFeatures, {
                    city,
                    mutation: options.mutation || null, slicer: options.slicer || null
                });
            }

            const footprintEntries = Array.from(footprintGroups.values());

            const chunks = [];
            for (let i = 0; i < footprintEntries.length; i += FOOTPRINT_BATCH_SIZE) {
                chunks.push(footprintEntries.slice(i, i + FOOTPRINT_BATCH_SIZE));
            }
            if (chunks.length) emit(options.onProgress, {
                phase: 'ground-load-footprints',
                members: footprintEntries.reduce((sum, entry) => sum + entry.records.length, 0),
                batches: chunks.length,
                cachedMembers: profile.cachedMembers
            });
            let cursor = 0;
            const worker = async () => {
                while (cursor < chunks.length) {
                    const chunk = chunks[cursor++];
                    const geometry = multiPolygonOfFootprints(chunk.map(entry => entry.footprint));
                    const requestStarted = now();
                    const result = await ensureFootprint(geometry, {
                        city,
                        mutation: options.mutation || null, slicer: options.slicer || null
                    });
                    const elapsed = now() - requestStarted;
                    profile.footprintRequests += result.requests || 0;
                    profile.requests += result.requests || 0;
                    profile.parcels += Number(result.result && result.result.count) || 0;
                    profile.serverMs += Number(result.result && result.result.queryMs) || 0;
                    profile.slowestMs = Math.max(profile.slowestMs, elapsed);
                    let chunkMembers = 0;
                    chunk.forEach(entry => {
                        const summary = footprintSummary(entry.footprint, city, result.result);
                        footprintResults.set(entry.key, clone(summary));
                        summary.ids.forEach(id => resolvedIds.add(String(id)));
                        chunkMembers += entry.records.length;
                    });
                    if ((result.requests || 0) > 0) {
                        profile.loadedMembers += chunkMembers;
                        profile.fetchedMembers += chunkMembers;
                    } else {
                        profile.cachedMembers += chunkMembers;
                    }
                    emit(options.onProgress, {
                        phase: 'ground-load-footprints-progress',
                        done: cursor,
                        total: chunks.length,
                        members: footprintEntries.reduce((sum, entry) => sum + entry.records.length, 0),
                        parcels: profile.parcels
                    });
                }
            };
            await Promise.all(Array.from({ length: Math.min(FOOTPRINT_CONCURRENCY, chunks.length) }, worker));
            profile.coveredMembers = members.length;
            const elapsed = now() - started;
            emit(options.onProgress, {
                phase: 'ground-ready', members: members.length, cachedMembers: profile.cachedMembers,
                loadedMembers: profile.loadedMembers, waitingMembers: profile.waitingMembers,
                unavailableMembers: 0, idRequests: profile.idRequests,
                footprintRequests: profile.footprintRequests, missingIds: profile.missingIds.length, elapsed
            });
            profile.featureIds = Array.from(resolvedIds);
            profile.features = profile.featureIds.map(id => featureStore(city).get(id)).filter(Boolean).map(clone);
            return { ...profile, elapsed };
        }

        // Every caller that needs a grid cell shares one request for it, and joins any in-flight
        // request synchronously, before the first await. A caller that passes `signal` (a viewport
        // the next one supersedes) stops waiting when it aborts; the cell request itself, and the
        // archive work behind it, is cancelled only once no caller still wants that cell.
        function boundsKeys(bounds) {
            const rawKeys = typeof dependencies.boundsKeysOf === 'function'
                ? dependencies.boundsKeysOf(bounds)
                : [];
            const fallbackKey = (() => {
                if (!bounds || typeof bounds.getSouthWest !== 'function') return geometryFingerprint(bounds);
                const sw = bounds.getSouthWest();
                const ne = bounds.getNorthEast();
                return [sw.lng, sw.lat, ne.lng, ne.lat].map(value => Number(value).toFixed(6)).join(',');
            })();
            return Array.from(new Set((rawKeys && rawKeys.length ? rawKeys : [fallbackKey]).map(normalizeId).filter(Boolean)));
        }

        // True when ensureBounds would answer from cells already loaded, without a request, so a
        // caller can stay silent about a view whose ground is already on the map.
        function holdsBounds(bounds, options = {}) {
            const loaded = loadedBounds.get(normalizeId(options.city) || cityKey());
            return !!loaded && boundsKeys(bounds).every(key => loaded.has(key));
        }

        async function ensureBounds(bounds, options = {}) {
            const signal = options.signal || null;
            if (signal && signal.aborted) throw signal.reason;
            const city = normalizeId(options.city) || cityKey();
            const keys = boundsKeys(bounds);
            const loaded = loadedBounds.get(city) || new Map();
            loadedBounds.set(city, loaded);
            const pendingKeys = keys.filter(key => !loaded.has(key));
            if (!pendingKeys.length) {
                const cachedIds = new Set(keys.flatMap(key => Array.from(loaded.get(key) || [])));
                const result = {
                    status: 'ready', cached: true, keys,
                    // These are the same deep-frozen repository facts returned by the uncached
                    // path below. Cloning the full viewport here made every cached zoom copy
                    // thousands of polygons before the fabric could reject them as already shown.
                    features: Array.from(cachedIds, id => featureStore(city).get(id)).filter(Boolean),
                    requestCount: 0
                };
                await provideFeatures(result.features, { city, mutation: options.mutation || null, slicer: options.slicer || null });
                return result;
            }

            const waits = new Set();
            const ownKeys = [];
            const join = cell => {
                waits.add(untilCancelled(cell.promise, signal));
                if (typeof options.onProgress === 'function') cell.progress.add(options.onProgress);
                if (!signal) { cell.pinned = true; return; }
                cell.interest += 1;
                signal.addEventListener('abort', () => {
                    cell.progress.delete(options.onProgress);
                    cell.interest -= 1;
                    if (cell.settled || cell.pinned || cell.interest > 0) return;
                    if (boundsInFlight.get(cell.cacheKey) === cell) boundsInFlight.delete(cell.cacheKey);
                    // A request serving several cells stops only when none of them is wanted.
                    if (cell.request.cells.every(other => !other.pinned && other.interest === 0)) cell.request.controller.abort(signal.reason);
                }, { once: true });
            };
            pendingKeys.forEach(key => {
                const pending = boundsInFlight.get(scoped(city, key));
                if (pending) join(pending);
                else ownKeys.push(key);
            });
            const provision = { city, mutation: options.mutation || null, slicer: options.slicer || null };
            let requestCount = 0;
            if (ownKeys.length) {
                const requestTransport = transport();
                const fetchBounds = requestTransport && requestTransport.fetchBounds;
                if (typeof fetchBounds !== 'function') throw new Error('Cadastral bounds transport is unavailable.');
                // Sources whose queries share costly overlap context fetch aligned blocks of cells in
                // one request; each cell is still accepted, recorded and provided on its own.
                const blockSide = typeof requestTransport.fetchCellBlock === 'function' && typeof requestTransport.cellBlockSide === 'function'
                    ? Number(requestTransport.cellBlockSide({ city })) || 1 : 1;
                // One request and one provision per cell, at most BOUNDS_CONCURRENCY in flight. A
                // cell's parcels reach the fabric as soon as that cell lands, as their own mutation,
                // so a viewport of nine cells is nine small commits that paint progressively instead
                // of one commit of everything — a 500-800 ms task on every pan into new ground. Each
                // key also records the ids its own cell returned rather than the merged viewport.
                // Per-cell requests bypass the transport's cross-cell mixed-CRS check; every result
                // carries its own returnsWGS84 and is accepted on its own terms.
                let active = 0;
                const queue = [];
                const acquire = () => new Promise(resolve => {
                    if (active < BOUNDS_CONCURRENCY) { active += 1; resolve(); } else queue.push(resolve);
                });
                const release = () => {
                    const next = queue.shift();
                    if (next) next(); else active -= 1;
                };
                const blocks = new Map();
                ownKeys.forEach(key => {
                    const [gridE, gridN] = String(key).split(',').map(Number);
                    const blockKey = blockSide > 1 && Number.isFinite(gridE) && Number.isFinite(gridN)
                        ? `${Math.floor(gridE / blockSide)},${Math.floor(gridN / blockSide)}` : `cell:${key}`;
                    if (!blocks.has(blockKey)) blocks.set(blockKey, []);
                    blocks.get(blockKey).push(key);
                });
                let done = 0;
                blocks.forEach(keys => {
                    const request = { controller: new AbortController(), cells: [], progress: new Set() };
                    const requestSignal = request.controller.signal;
                    const onProgress = detail => { if (detail?.phase) request.progress.forEach(listener => emit(listener, detail)); };
                    const answers = acquire()
                        .then(() => {
                            // A request none of whose cells is wanted any more is never sent.
                            if (requestSignal.aborted) throw requestSignal.reason;
                            return keys.length > 1
                                ? requestTransport.fetchCellBlock(bounds, { city, keys, signal: requestSignal, onProgress })
                                : fetchBounds(bounds, { city, keys, signal: requestSignal, onProgress })
                                    .then(result => ({ cells: [{ key: keys[0], result }] }));
                        })
                        .then(async block => {
                            requestCount += 1;
                            const accepted = new Map();
                            for (const { key, result } of block.cells) {
                                const answer = await acceptTransportResult(result, { city, skipConversion: result && result.returnsWGS84 === true });
                                const ids = new Set((answer.ids || []).map(String));
                                loaded.set(key, ids);
                                done += 1;
                                emit(options.onProgress, { done, total: ownKeys.length });
                                await provideFeatures(Array.from(ids, id => featureStore(city).get(id)).filter(Boolean), provision);
                                accepted.set(key, answer);
                            }
                            return accepted;
                        })
                        .finally(() => {
                            release();
                            request.cells.forEach(cell => {
                                cell.settled = true;
                                if (boundsInFlight.get(cell.cacheKey) === cell) boundsInFlight.delete(cell.cacheKey);
                            });
                        });
                    keys.forEach(key => {
                        const cacheKey = scoped(city, key);
                        const cell = { cacheKey, request, interest: 0, pinned: false, settled: false, progress: request.progress };
                        cell.promise = answers.then(accepted => accepted.get(key));
                        request.cells.push(cell);
                        boundsInFlight.set(cacheKey, cell);
                        join(cell);
                    });
                });
            }
            // Every cell arrival schedules a corridor strip refresh after its commit; hold them so a
            // pan pays for one redraw, not one per cell. Settle every cell before reporting the
            // first failure, so no cell is left to reject unobserved.
            const held = typeof root.withCorridorStripRefreshHeld === 'function'
                ? root.withCorridorStripRefreshHeld
                : run => run();
            const settled = await held(() => Promise.allSettled(waits));
            if (signal && signal.aborted) throw signal.reason;
            const failure = settled.find(entry => entry.status === 'rejected');
            if (failure) throw failure.reason;
            const resolvedIds = new Set(keys.flatMap(key => Array.from(loaded.get(key) || [])));
            const result = {
                status: 'ready', cached: false, keys,
                // Frozen facts, handed out as peekMany does; the viewport caller only counts them.
                features: Array.from(resolvedIds, id => featureStore(city).get(id)).filter(Boolean),
                requestCount
            };
            // Own cells were provisioned as they landed; cached and waited-for cells still owe this
            // caller's consumer (and its mutation draft, when given) their parcels.
            const ownSet = new Set(ownKeys);
            const restIds = new Set(keys.filter(key => !ownSet.has(key)).flatMap(key => Array.from(loaded.get(key) || [])));
            await provideFeatures(Array.from(restIds, id => featureStore(city).get(id)).filter(Boolean), provision);
            return result;
        }

        function get(id, options = {}) {
            const city = normalizeId(options.city) || cityKey();
            const value = featureStore(city).get(normalizeId(id));
            return value ? clone(value) : null;
        }

        function getMany(ids, options = {}) {
            const city = normalizeId(options.city) || cityKey();
            return assertCadastralIds(ids).map(id => featureStore(city).get(id)).filter(Boolean).map(clone);
        }

        // Read-only access to the retained facts themselves. They are deep-frozen when accepted, so
        // handing them out cannot corrupt the repository, and it skips the per-feature clone that
        // `getMany`/`list` pay; geometry-only consumers (coverage, ownership flow) use this.
        function peekMany(ids, options = {}) {
            const city = normalizeId(options.city) || cityKey();
            return assertCadastralIds(ids).map(id => featureStore(city).get(id)).filter(Boolean);
        }

        function list(options = {}) {
            const city = normalizeId(options.city) || cityKey();
            return Array.from(featureStore(city).values(), clone);
        }

        // The ids of every retained fact, without copying one.
        function listIds(options = {}) {
            const city = normalizeId(options.city) || cityKey();
            return Array.from(featureStore(city).keys());
        }

        // Pure repository query used after `ensure*` has made ground available.  Consumers never
        // scan a second cache or a renderer: the same service that owns retrieval owns the answer.
        function coverageOf(geometry, options = {}) {
            const city = normalizeId(options.city) || cityKey();
            return clone(retainedCoverageOf(geometry, city, { ids: options.ids, complete: true }));
        }

        function boundsArray(bounds) {
            if (Array.isArray(bounds) && bounds.length >= 4) return bounds.slice(0, 4).map(Number);
            if (!bounds || typeof bounds.getWest !== 'function') return null;
            return [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()].map(Number);
        }

        function roadClassificationAvailable(options = {}) {
            const city = normalizeId(options.city) || cityKey();
            const requestTransport = transport();
            return Boolean(requestTransport && typeof requestTransport.supportsRoadIds === 'function'
                && requestTransport.supportsRoadIds({ city }));
        }

        async function ensureRoadIds(bounds, options = {}) {
            const city = normalizeId(options.city) || cityKey();
            const box = boundsArray(bounds);
            if (!box || box.some(value => !Number.isFinite(value))) {
                throw new TypeError('Road classification bounds are invalid.');
            }
            const requestTransport = transport();
            if (!requestTransport || typeof requestTransport.supportsRoadIds !== 'function'
                || !requestTransport.supportsRoadIds({ city })) {
                return { status: 'unsupported', city, ids: [], cached: false, requestCount: 0 };
            }
            if (typeof requestTransport.fetchRoadIds !== 'function') {
                throw new Error('Road classification transport is unavailable.');
            }
            // Keyed by the repository's grid cells, as ensureBounds is, so ground already classified
            // asks for nothing however the view moved. Only the cells not yet known (or in flight)
            // are asked for, as one request covering them. Without a grid (or a cell's extent) the
            // exact box is the key.
            // The grid is the current city's, so another city's request keys by its exact box.
            const cells = city === cityKey() ? roadCellsOf(box) : null;
            const units = cells || [{ key: `bbox:${box.map(value => Number(value).toFixed(7)).join(',')}`, box }];
            const keyOf = unit => scoped(city, unit.key);
            const missing = units.filter(unit => !roadIdsByBounds.has(keyOf(unit)) && !roadIdsInFlight.has(keyOf(unit)));
            const joined = new Set(units.map(unit => roadIdsInFlight.get(keyOf(unit))).filter(Boolean));
            const requested = missing.length > 0;
            if (requested) {
                const requestBox = missing.length === 1 ? missing[0].box : [
                    Math.min(...missing.map(unit => unit.box[0])), Math.min(...missing.map(unit => unit.box[1])),
                    Math.max(...missing.map(unit => unit.box[2])), Math.max(...missing.map(unit => unit.box[3]))];
                const missingKeys = missing.map(keyOf);
                const task = Promise.resolve()
                    .then(() => requestTransport.fetchRoadIds(requestBox, {
                        city,
                        onProgress: progress => emit(options.onProgress, progress)
                    }))
                    .then(result => {
                        if (!result || result.status !== 'ready' || !Array.isArray(result.ids)) {
                            throw new Error('Road classification transport returned an invalid result.');
                        }
                        const ids = Array.from(new Set(result.ids.map(normalizeId).filter(Boolean)));
                        missingKeys.forEach(key => roadIdsByBounds.set(key, ids));
                        return ids;
                    })
                    .finally(() => {
                        missingKeys.forEach(key => { if (roadIdsInFlight.get(key) === task) roadIdsInFlight.delete(key); });
                    });
                missingKeys.forEach(key => roadIdsInFlight.set(key, task));
                joined.add(task);
            }
            await Promise.all(joined);
            const ids = Array.from(new Set(units.flatMap(unit => roadIdsByBounds.get(keyOf(unit)) || [])));
            return { status: 'ready', city, ids, cached: !requested, requestCount: requested ? 1 : 0 };
        }

        // The repository grid cells under a WGS84 box, each with its own WGS84 extent; null when the
        // grid or a cell's extent is unavailable.
        function roadCellsOf(box) {
            if (typeof dependencies.boundsKeysOf !== 'function' || typeof dependencies.cellBoundsOf !== 'function') return null;
            const bounds = {
                getSouthWest: () => ({ lat: box[1], lng: box[0] }),
                getNorthEast: () => ({ lat: box[3], lng: box[2] })
            };
            const keys = Array.from(new Set((dependencies.boundsKeysOf(bounds) || []).map(normalizeId).filter(Boolean)));
            if (!keys.length) return null;
            const cells = keys.map(key => ({ key: `cell:${key}`, box: dependencies.cellBoundsOf(key) }));
            return cells.every(cell => Array.isArray(cell.box) && cell.box.length === 4 && cell.box.every(Number.isFinite)) ? cells : null;
        }

        function reset() {
            featureStores.clear();
            absentStores.clear();
            idInFlight.clear();
            footprintInFlight.clear();
            footprintResults.clear();
            boundsInFlight.clear();
            loadedBounds.clear();
            roadIdsInFlight.clear();
            roadIdsByBounds.clear();
        }

        // Whether the cadastre at a point has been LOADED (its grid cell answered), so that "no
        // parcel here" is a fact about the cadastre and not about what has not arrived yet
        // (unsurveyed-ground.md). A cell still in flight, failed, or never requested is not loaded.
        function isPointLoaded(lng, lat, options = {}) {
            if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
            const city = normalizeId(options.city) || cityKey();
            const loaded = loadedBounds.get(city);
            if (!loaded || !loaded.size || typeof dependencies.boundsKeysOf !== 'function') return false;
            const point = { lat, lng };
            const keys = (dependencies.boundsKeysOf({
                getSouthWest: () => point,
                getNorthEast: () => point,
                getCenter: () => point
            }) || []).map(normalizeId).filter(Boolean);
            return keys.length > 0 && keys.every(key => loaded.has(key) && !boundsInFlight.has(scoped(city, key)));
        }

        function snapshot() {
            const city = cityKey();
            return {
                city,
                featureCount: featureStore(city).size,
                loadedIds: new Set(featureStore(city).keys()),
                absentIds: new Set(absentStore(city)),
                footprintCount: Array.from(footprintResults.keys()).filter(key => key.startsWith(`${city}\u0000`)).length,
                boundsCount: (loadedBounds.get(city) || new Map()).size,
                boundsKeys: Array.from((loadedBounds.get(city) || new Map()).keys()),
                roadBoundsCount: Array.from(roadIdsByBounds.keys()).filter(key => key.startsWith(`${city}\u0000`)).length
            };
        }

        return Object.freeze({
            ensureIds,
            ensurePoint,
            // Routing may inspect another city's immutable source facts without seeding live ground.
            locateIds: (ids, options = {}) => ensureIds(ids, { ...options, mutation: null, retainOnly: true }),
            ensureProposalGround,
            ensureFootprint,
            ensureBounds,
            holdsBounds,
            get,
            getMany,
            peekMany,
            list,
            listIds,
            coverageOf,
            isPointLoaded,
            roadClassificationAvailable,
            ensureRoadIds,
            reset,
            snapshot
        });
    }

    const service = defaultRoot && defaultRoot.CadastralParcelRepository || null;
    return {
        createCadastralParcelRepository,
        CadastralParcelRepository: service
    };
});
