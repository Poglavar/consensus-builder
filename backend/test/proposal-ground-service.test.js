import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';

const require = createRequire(import.meta.url);
const { createCadastralParcelRepository } = require('../../frontend/js/parcels/ground-service.js');

const polygon = offset => ({
    type: 'Feature',
    properties: {},
    geometry: {
        type: 'Polygon',
        coordinates: [[
            [16 + offset, 46],
            [16.001 + offset, 46],
            [16.001 + offset, 46.001],
            [16 + offset, 46.001],
            [16 + offset, 46]
        ]]
    }
});

const parcelFeature = (id, offset = 0) => ({
    ...polygon(offset),
    properties: { parcelId: String(id) }
});

const parcelResult = (ids, extra = {}) => ({
    status: 'ready',
    complete: true,
    ids: ids.map(String),
    features: ids.map((id, index) => parcelFeature(id, index * 0.01)),
    absentIds: [],
    ...extra
});

function fixture(options = {}) {
    const root = options.root || {};
    const fetchParcelsByIds = options.fetchParcelsByIds || vi.fn(async ids => {
        return parcelResult(ids);
    });
    const fetchParcelsUnderGeometry = options.fetchParcelsUnderGeometry || vi.fn(async () => ({
        status: 'ready', features: [], absentIds: [], count: 0, queryMs: 1
    }));
    const fetchRoadIds = options.fetchRoadIds || vi.fn(async () => ({ status: 'ready', ids: ['HR-ROAD'] }));
    const supportsRoadIds = options.supportsRoadIds || vi.fn(() => false);
    const acceptedFeatures = [];
    const onFeatures = options.onFeatures || vi.fn(async features => {
        acceptedFeatures.push(...features);
    });
    const service = createCadastralParcelRepository({
        root,
        onFeatures,
        convertFeatures: featureCollection => featureCollection,
        transport: {
            fetchByIds: fetchParcelsByIds,
            fetchUnderGeometry: fetchParcelsUnderGeometry,
            fetchRoadIds,
            supportsRoadIds
        },
        footprintOf: record => record.footprint || null,
        cadastreParcelIdsOf: record => record.cadastreParcelIds || [],
        coverageOf: options.coverageOf || (() => ({ ids: [], coverage: 0 }))
    });
    return {
        service,
        acceptedFeatures,
        onFeatures,
        fetchParcelsByIds,
        fetchParcelsUnderGeometry,
        fetchRoadIds,
        supportsRoadIds
    };
}

describe('CadastralParcelRepository', () => {
    it('times out a wedged id transport and permits retry without recording absence', async () => {
        const fetchParcelsByIds = vi.fn()
            .mockImplementationOnce(() => new Promise(() => {}))
            .mockImplementation(async ids => parcelResult(ids));
        const { service } = fixture({ root: { PARCEL_LOAD_TIMEOUT_MS: 5 }, fetchParcelsByIds });
        await expect(service.ensureIds(['HR-A'])).rejects.toMatchObject({ name: 'TimeoutError', code: 'cadastral-ground-unavailable' });
        expect(service.get('HR-A')).toBeNull();
        expect((await service.ensureIds(['HR-A'])).missingIds).toEqual([]);
        expect(fetchParcelsByIds).toHaveBeenCalledTimes(2);
    });

    it('can read a design footprint for a report without integrating ground, even from the cache', async () => {
        const { service, onFeatures, fetchParcelsUnderGeometry } = fixture({
            fetchParcelsUnderGeometry: vi.fn(async () => parcelResult(['HR-A']))
        });
        for (let i = 0; i < 2; i++) {
            expect((await service.ensureFootprint(polygon(0), { retainOnly: true })).result.ids).toEqual(['HR-A']);
        }
        expect(onFeatures).not.toHaveBeenCalled();
        await service.ensureFootprint(polygon(0));
        expect(onFeatures).toHaveBeenCalledOnce();
        expect(fetchParcelsUnderGeometry).toHaveBeenCalledOnce();
    });

    it('times out a wedged footprint transport and retries the same footprint', async () => {
        const fetchParcelsUnderGeometry = vi.fn()
            .mockImplementationOnce(() => new Promise(() => {}))
            .mockImplementation(async () => parcelResult(['HR-A']));
        const { service } = fixture({ root: { PARCEL_LOAD_TIMEOUT_MS: 5 }, fetchParcelsUnderGeometry });
        await expect(service.ensureFootprint(polygon(0))).rejects.toMatchObject({ name: 'TimeoutError', code: 'cadastral-ground-unavailable' });
        expect((await service.ensureFootprint(polygon(0))).result.ids).toEqual(['HR-A']);
        expect(fetchParcelsUnderGeometry).toHaveBeenCalledTimes(2);
    });

    it('serves loaded and known-missing ids from its cache after one transport request', async () => {
        const fetchParcelsByIds = vi.fn(async ids => {
            const found = ids.filter(id => id === 'HR-A' || id === 'HR-B');
            return parcelResult(found, { absentIds: ['HR-MISSING'] });
        });
        const { service } = fixture({ fetchParcelsByIds });

        const first = await service.ensureIds(['HR-A', 'HR-B', 'HR-MISSING']);
        const second = await service.ensureIds(['HR-A', 'HR-B', 'HR-MISSING']);

        expect(fetchParcelsByIds).toHaveBeenCalledOnce();
        expect(fetchParcelsByIds.mock.calls[0][0]).toEqual(['HR-A', 'HR-B', 'HR-MISSING']);
        expect(first.missingIds).toEqual(['HR-MISSING']);
        expect(second.requestedIds).toEqual([]);
        expect(second.missingIds).toEqual(['HR-MISSING']);
    });

    it('does not let a consumer bypass the ground cache', async () => {
        const { service, fetchParcelsByIds } = fixture();

        await service.ensureIds(['HR-A']);
        await service.ensureIds(['HR-A'], { forceRefresh: true });

        expect(fetchParcelsByIds).toHaveBeenCalledOnce();
    });

    it('never treats a Leaflet layer as cadastral cache data', async () => {
        const root = { parcelLayerById: new Map([['HR-A', { feature: parcelFeature('HR-A') }]]) };
        const { service, fetchParcelsByIds } = fixture({ root });

        await service.ensureIds(['HR-A']);

        expect(fetchParcelsByIds).toHaveBeenCalledOnce();
    });

    it('serves retained facts without requesting them again and provisions every consumer', async () => {
        const { service, onFeatures, fetchParcelsByIds } = fixture();

        await service.ensureIds(['HR-A']);
        await service.ensureIds(['HR-A']);

        expect(fetchParcelsByIds).toHaveBeenCalledOnce();
        expect(fetchParcelsByIds).toHaveBeenCalledWith(['HR-A'], expect.any(Object));
        expect(onFeatures).toHaveBeenCalledTimes(2);
        expect(service.get('HR-A')).toMatchObject({ properties: { parcelId: 'HR-A' } });
    });

    it('deduplicates identical transport facts and rejects conflicting geometry atomically', async () => {
        const identical = parcelFeature('HR-A');
        const validFetch = vi.fn(async () => parcelResult(['HR-A'], {
            features: [identical, structuredClone(identical)]
        }));
        const { service, onFeatures } = fixture({ fetchParcelsByIds: validFetch });

        await service.ensureIds(['HR-A']);

        expect(onFeatures).toHaveBeenCalledOnce();
        expect(service.snapshot().featureCount).toBe(1);

        const conflictingFetch = vi.fn(async () => parcelResult(['HR-B'], {
            features: [parcelFeature('HR-B'), parcelFeature('HR-B', 1)]
        }));
        const { service: conflicting } = fixture({ fetchParcelsByIds: conflictingFetch });
        await expect(conflicting.ensureIds(['HR-B']))
            .rejects.toMatchObject({ code: 'cadastral-feature-conflict' });
        expect(conflicting.snapshot().featureCount).toBe(0);
    });

    it('keeps the same parcel served at 9 decimals and at full precision as one fact on the shared grid', async () => {
        // The server serves 9 decimals; the DGU fallback reprojects at full precision. Both are the
        // same parcel once on the grid (geometry-tolerances.js), so neither conflicts with the other.
        const server = { type: 'Feature', properties: { parcelId: 'HR-A' }, geometry: { type: 'Polygon',
            coordinates: [[[15.954258147, 45.760647177], [15.955, 45.760647177], [15.955, 45.761], [15.954258147, 45.760647177]]] } };
        const dgu = structuredClone(server);
        dgu.geometry.coordinates[0][0] = [15.95425814698254, 45.76064717685072];
        dgu.geometry.coordinates[0][3] = [15.95425814698254, 45.76064717685072];
        const fetchParcelsByIds = vi.fn(async () => parcelResult(['HR-A'], { features: [server, dgu] }));
        const { service } = fixture({ fetchParcelsByIds });
        await service.ensureIds(['HR-A']);
        expect(service.snapshot().featureCount).toBe(1);
        expect(service.get('HR-A').geometry.coordinates[0][0]).toEqual([15.954258147, 45.760647177]);
    });

    it('owns retained cadastral geometry independently of transport and returned clones', async () => {
        const first = parcelFeature('HR-A', 0);
        const fetchParcelsByIds = vi.fn(async () => parcelResult(['HR-A'], { features: [first] }));
        const { service, onFeatures } = fixture({ fetchParcelsByIds });

        const result = await service.ensureIds(['HR-A']);
        first.geometry.coordinates[0][0][0] = 88;
        result.features[0].geometry.coordinates[0][0][0] = 99;
        await service.ensureIds(['HR-A']);

        expect(service.get('HR-A').geometry.coordinates[0][0][0]).toBe(16);
        expect(onFeatures).toHaveBeenCalledTimes(2);
        expect(fetchParcelsByIds).toHaveBeenCalledOnce();
    });

    it('provisions one retained fact into each explicit fabric mutation without refetching', async () => {
        const { service, onFeatures, fetchParcelsByIds } = fixture();
        const firstTransaction = { id: 'fabric-one' };
        const secondTransaction = { id: 'fabric-two' };

        await service.ensureIds(['HR-A'], { mutation: firstTransaction });
        await service.ensureIds(['HR-A'], { mutation: secondTransaction });

        expect(fetchParcelsByIds).toHaveBeenCalledOnce();
        expect(onFeatures).toHaveBeenCalledTimes(2);
        expect(onFeatures.mock.calls.map(call => call[1].mutation)).toEqual([
            firstTransaction,
            secondTransaction
        ]);
    });

    it('provisions concurrent consumers independently while sharing one transport request', async () => {
        let release;
        const fetchParcelsByIds = vi.fn(ids => new Promise(resolve => {
            release = () => resolve(parcelResult(ids));
        }));
        const { service, onFeatures } = fixture({ fetchParcelsByIds });
        const firstTransaction = { id: 'fabric-one' };
        const secondTransaction = { id: 'fabric-two' };

        const first = service.ensureIds(['HR-A'], { mutation: firstTransaction });
        const second = service.ensureIds(['HR-A'], { mutation: secondTransaction });
        await Promise.resolve();
        release();
        await Promise.all([first, second]);

        expect(fetchParcelsByIds).toHaveBeenCalledOnce();
        expect(onFeatures).toHaveBeenCalledTimes(2);
        expect(new Set(onFeatures.mock.calls.map(call => call[1].mutation))).toEqual(
            new Set([firstTransaction, secondTransaction])
        );
    });

    it('retains immutable facts when provisioning fails and retries provisioning without refetching', async () => {
        const onFeatures = vi.fn()
            .mockRejectedValueOnce(new Error('fabric transaction rolled back'))
            .mockResolvedValueOnce(undefined);
        const { service, fetchParcelsByIds } = fixture({ onFeatures });

        await expect(service.ensureIds(['HR-A'], { mutation: { id: 'failed' } }))
            .rejects.toThrow('fabric transaction rolled back');
        await expect(service.ensureIds(['HR-A'], { mutation: { id: 'retry' } }))
            .resolves.toMatchObject({ foundIds: ['HR-A'], requestedIds: [] });

        expect(fetchParcelsByIds).toHaveBeenCalledOnce();
        expect(onFeatures).toHaveBeenCalledTimes(2);
        expect(service.get('HR-A')).toMatchObject({ properties: { parcelId: 'HR-A' } });
    });

    it('passes opaque ids verbatim to the cadastral authority instead of parsing their spelling', async () => {
        const { service, fetchParcelsByIds } = fixture();
        const opaqueIds = [
            'HR-330264-574#c2-jpa5wmngei2g-1',
            'HR-330264-576#p-2526rs9dqxs-1',
            'HR-330264-574#another-9'
        ];

        await expect(service.ensureIds(opaqueIds)).resolves.toMatchObject({ foundIds: opaqueIds });

        expect(fetchParcelsByIds).toHaveBeenCalledWith(opaqueIds, expect.any(Object));
    });

    it('joins overlapping in-flight id requests instead of fetching an id twice', async () => {
        const releases = [];
        const fetchParcelsByIds = vi.fn(ids => new Promise(resolve => {
            releases.push(() => {
                resolve(parcelResult(ids));
            });
        }));
        const { service } = fixture({ fetchParcelsByIds });

        const first = service.ensureIds(['HR-A', 'HR-B']);
        const second = service.ensureIds(['HR-B', 'HR-C']);
        await Promise.resolve();

        expect(fetchParcelsByIds).toHaveBeenCalledTimes(2);
        expect(fetchParcelsByIds.mock.calls.map(call => call[0])).toEqual([
            ['HR-A', 'HR-B'],
            ['HR-C']
        ]);
        releases.forEach(release => release());
        await Promise.all([first, second]);
    });

    it('does not cache a transport failure as missing ground', async () => {
        const fetchParcelsByIds = vi.fn()
            .mockRejectedValueOnce(new Error('network down'))
            .mockImplementationOnce(async ids => parcelResult(ids));
        const { service } = fixture({ fetchParcelsByIds });

        await expect(service.ensureIds(['HR-A'])).rejects.toThrow('network down');
        await expect(service.ensureIds(['HR-A'])).resolves.toMatchObject({ missingIds: [] });

        expect(fetchParcelsByIds).toHaveBeenCalledTimes(2);
    });

    it('scopes positive and negative caches to the current city', async () => {
        let city = 'city-a';
        const fetchParcelsByIds = vi.fn(async ids => parcelResult([], { absentIds: ids.map(String) }));
        const root = { CityConfigManager: { getCurrentCityId: () => city } };
        const { service } = fixture({ root, fetchParcelsByIds });

        await service.ensureIds(['same-local-id']);
        await service.ensureIds(['same-local-id']);
        city = 'city-b';
        await service.ensureIds(['same-local-id']);

        expect(fetchParcelsByIds).toHaveBeenCalledTimes(2);
    });

    it('owns road-classification transport, request sharing, and city-scoped caching', async () => {
        let city = 'city-a';
        const root = { CityConfigManager: { getCurrentCityId: () => city } };
        const supportsRoadIds = vi.fn(() => true);
        const fetchRoadIds = vi.fn(async (_bounds, options) => ({
            status: 'ready',
            ids: [`${options.city}-road`]
        }));
        const { service } = fixture({ root, supportsRoadIds, fetchRoadIds });
        const bounds = [15, 45, 16, 46];

        const [first, joined] = await Promise.all([
            service.ensureRoadIds(bounds),
            service.ensureRoadIds(bounds)
        ]);
        const cached = await service.ensureRoadIds(bounds);
        city = 'city-b';
        const otherCity = await service.ensureRoadIds(bounds);

        expect(first.ids).toEqual(['city-a-road']);
        expect(joined.ids).toEqual(['city-a-road']);
        expect(cached).toMatchObject({ ids: ['city-a-road'], cached: true, requestCount: 0 });
        expect(otherCity.ids).toEqual(['city-b-road']);
        expect(fetchRoadIds).toHaveBeenCalledTimes(2);
        expect(fetchRoadIds.mock.calls.map(call => call[1].city)).toEqual(['city-a', 'city-b']);
    });

    it('accepts a buried unbound centreline for display and publication without querying surface parcels', async () => {
        const parts = require('../../frontend/js/proposals/footprint-parts.js');
        const { service, fetchParcelsUnderGeometry } = fixture({ root: { __footprintParts: parts } });
        const points = [[{ lat: 45, lng: 15, level: -1 }, { lat: 45.01, lng: 15, level: -1 }]];
        const road = { goal: 'road-track', roadProposal: { definition: { points, surfaceLandClaim: 'empty' } } };
        for (const purpose of ['application', 'publish']) await service.ensureProposalGround([road], { purpose });
        expect(fetchParcelsUnderGeometry).not.toHaveBeenCalled();
        points[0][1].level = 0;
        await expect(service.ensureProposalGround([road], { purpose: 'application' })).rejects.toMatchObject({
            code: 'proposal-cadastral-ground-unspecified'
        });
    });

    it('uses a corridor\'s flat cadastral ids without a second footprint fetch', async () => {
        const { service, fetchParcelsByIds, fetchParcelsUnderGeometry } = fixture();
        const road = {
            proposalId: 'road-1',
            goal: 'road-track',
            cadastreParcelIds: ['HR-A', 'HR-B'],
            footprint: polygon(0),
            roadProposal: { definition: {} }
        };

        await service.ensureProposalGround([road], { purpose: 'application' });
        await service.ensureProposalGround([road], { purpose: 'application' });

        expect(fetchParcelsByIds).toHaveBeenCalledOnce();
        expect(fetchParcelsUnderGeometry).not.toHaveBeenCalled();
    });

    it('uses every applied proposal\'s flat cadastral ids without a second footprint fetch', async () => {
        const { service, fetchParcelsByIds, fetchParcelsUnderGeometry } = fixture();
        const park = {
            proposalId: 'park-1',
            goal: 'park',
            cadastreParcelIds: ['HR-A', 'HR-B'],
            footprint: polygon(0)
        };

        await service.ensureProposalGround([park], { purpose: 'application' });
        await service.ensureProposalGround([park], { purpose: 'application' });

        expect(fetchParcelsByIds).toHaveBeenCalledOnce();
        expect(fetchParcelsUnderGeometry).not.toHaveBeenCalled();
    });

    it('uses a footprint—not declared ids—when publishing the cadastral stamp', async () => {
        const { service, fetchParcelsByIds, fetchParcelsUnderGeometry } = fixture();
        const park = {
            proposalId: 'park-1',
            goal: 'park',
            cadastreParcelIds: ['HR-STALE'],
            footprint: polygon(0)
        };

        await service.ensureProposalGround([park], { purpose: 'publish' });

        expect(fetchParcelsByIds).not.toHaveBeenCalled();
        expect(fetchParcelsUnderGeometry).toHaveBeenCalledOnce();
    });

    it('fetches incomplete formation ground once and then serves that footprint from cache', async () => {
        const fetchParcelsUnderGeometry = vi.fn(async () => parcelResult(['HR-C'], { count: 1, queryMs: 2 }));
        const { service } = fixture({ fetchParcelsUnderGeometry });
        const building = {
            proposalId: 'building-1',
            goal: 'building',
            cadastreParcelIds: [],
            footprint: polygon(0)
        };

        await service.ensureProposalGround([building]);
        await service.ensureProposalGround([building]);

        expect(fetchParcelsUnderGeometry).toHaveBeenCalledOnce();
    });

    it('memoizes repository-backed footprint results and returns isolated clones', async () => {
        const transportFeature = parcelFeature('HR-C');
        const fetchParcelsUnderGeometry = vi.fn(async () => ({
            ids: ['HR-C'],
            features: [transportFeature],
            count: 1
        }));
        const { service } = fixture({ fetchParcelsUnderGeometry });

        const first = await service.ensureFootprint(polygon(0));
        first.result.features[0].geometry.coordinates[0][0][0] = 99;
        const second = await service.ensureFootprint(polygon(0));

        expect(first.result).toMatchObject({ ids: ['HR-C'], count: 1, queryMs: null });
        expect(second.result.features[0].geometry.coordinates[0][0][0]).toBe(16);
        expect(second.result).not.toBe(first.result);
        expect(fetchParcelsUnderGeometry).toHaveBeenCalledOnce();
    });

    it('joins concurrent requests for the same footprint', async () => {
        let release;
        const fetchParcelsUnderGeometry = vi.fn(() => new Promise(resolve => { release = resolve; }));
        const { service } = fixture({ fetchParcelsUnderGeometry });
        const building = { proposalId: 'building-1', goal: 'building', footprint: polygon(0) };

        const first = service.ensureProposalGround([building]);
        const second = service.ensureProposalGround([building]);
        await new Promise(resolve => setImmediate(resolve));

        expect(fetchParcelsUnderGeometry).toHaveBeenCalledOnce();
        release({ status: 'ready', features: [], absentIds: [], count: 0 });
        await Promise.all([first, second]);
    });

    it('coalesces identical footprints within one proposal batch', async () => {
        const fetchParcelsUnderGeometry = vi.fn(async () => parcelResult(['HR-A'], { count: 1 }));
        const { service } = fixture({ fetchParcelsUnderGeometry });

        const result = await service.ensureProposalGround([
            { proposalId: 'one', footprint: polygon(0) },
            { proposalId: 'two', footprint: polygon(0) }
        ]);

        expect(fetchParcelsUnderGeometry).toHaveBeenCalledOnce();
        expect(fetchParcelsUnderGeometry.mock.calls[0][0].coordinates).toHaveLength(1);
        expect(result.loadedMembers).toBe(2);
    });

    it('waits for an in-flight id load before deciding whether a footprint needs the server', async () => {
        let release;
        const fetchParcelsByIds = vi.fn(ids => new Promise(resolve => {
            release = () => {
                resolve(parcelResult(ids));
            };
        }));
        const fetchParcelsUnderGeometry = vi.fn(async () => parcelResult(['HR-A'], { count: 1 }));
        const { service } = fixture({
            fetchParcelsByIds,
            fetchParcelsUnderGeometry,
            coverageOf: (_footprint, stored) => stored.some(feature => feature.properties.parcelId === 'HR-A')
                ? { ids: ['HR-A'], coverage: 1, complete: true }
                : { ids: [], coverage: 0, complete: false }
        });

        const ids = service.ensureIds(['HR-A']);
        const footprint = service.ensureFootprint(polygon(0));
        await Promise.resolve();
        release();
        await Promise.all([ids, footprint]);

        expect(fetchParcelsByIds).toHaveBeenCalledOnce();
        expect(fetchParcelsUnderGeometry).not.toHaveBeenCalled();
    });

    it('also joins an in-flight id load for proposal-footprint fallback', async () => {
        let release;
        const fetchParcelsByIds = vi.fn(ids => new Promise(resolve => {
            release = () => {
                resolve(parcelResult(ids));
            };
        }));
        const fetchParcelsUnderGeometry = vi.fn(async () => parcelResult(['HR-A'], { count: 1 }));
        const { service } = fixture({
            fetchParcelsByIds,
            fetchParcelsUnderGeometry,
            coverageOf: (_footprint, stored) => stored.some(feature => feature.properties.parcelId === 'HR-A')
                ? { ids: ['HR-A'], coverage: 1, complete: true }
                : { ids: [], coverage: 0, complete: false }
        });

        const ids = service.ensureIds(['HR-A']);
        const proposal = service.ensureProposalGround([{
            proposalId: 'legacy-building',
            footprint: polygon(0)
        }]);
        await Promise.resolve();
        release();
        await Promise.all([ids, proposal]);

        expect(fetchParcelsByIds).toHaveBeenCalledOnce();
        expect(fetchParcelsUnderGeometry).not.toHaveBeenCalled();
    });

    it('waits for an in-flight footprint load before deciding whether ids need the server', async () => {
        let release;
        const fetchParcelsUnderGeometry = vi.fn(() => new Promise(resolve => {
            release = () => {
                resolve(parcelResult(['HR-A'], { count: 1 }));
            };
        }));
        const { service, fetchParcelsByIds } = fixture({ fetchParcelsUnderGeometry });

        const footprint = service.ensureFootprint(polygon(0));
        await Promise.resolve();
        const ids = service.ensureIds(['HR-A']);
        release();
        await Promise.all([footprint, ids]);

        expect(fetchParcelsUnderGeometry).toHaveBeenCalledOnce();
        expect(fetchParcelsByIds).not.toHaveBeenCalled();
    });

    it('reports the requested and cached counts used by the loading message', async () => {
        const { service } = fixture();
        await service.ensureIds(['HR-A']);
        const events = [];
        await service.ensureIds(['HR-A', 'HR-B', 'HR-C'], { onProgress: event => events.push(event) });
        expect(events.find(event => event.phase === 'ground-load-ids')).toEqual({
            phase: 'ground-load-ids', done: 0, total: 3, requested: 2, cached: 1
        });
    });

    it('emits factual cache, load, and ready phases without exposing transport decisions to callers', async () => {
        const { service } = fixture();
        const phases = [];
        await service.ensureProposalGround([{
            proposalId: 'road-1',
            goal: 'road-track',
            cadastreParcelIds: ['HR-A'],
            footprint: polygon(0),
            roadProposal: { definition: {} }
        }], { onProgress: event => phases.push(event.phase) });

        expect(phases).toEqual(expect.arrayContaining([
            'ground-check',
            'ground-check-ids',
            'ground-load-ids',
            'ground-ids-ready',
            'ground-ready'
        ]));
    });
});

describe('the ground service is the only parcel transport consumer', () => {
    const frontendJsRoot = fileURLToPath(new URL('../../frontend/js', import.meta.url));
    const frontendRoot = fileURLToPath(new URL('../../frontend', import.meta.url));
    const excluded = new Set(['parcels/fetch.js', 'parcels/ground-service.js']);
    const walk = directory => readdirSync(directory).flatMap(name => {
        const absolute = join(directory, name);
        return statSync(absolute).isDirectory() ? walk(absolute) : [absolute];
    });
    const consumerFiles = walk(frontendJsRoot)
        .filter(path => path.endsWith('.js'))
        .filter(path => !excluded.has(relative(frontendJsRoot, path)));
    const rawTransportReference = /\b(?:__cadastralGroundTransport|fetchSingleParcelById|fetchParcelsByIds|fetchParcelsUnderGeometry|fetchParcelsForIds|fetchParcelFeaturesByIds|fetchRoadIds|requestParcelBatchForCurrentCity|requestParcelBatchFrom[A-Za-z]+|ensureParentParcelsLoaded|ensureParentParcelsFetched)/;
    const directFootprintEndpoint = /fetch\s*\(\s*`[^`]*\/parcels\/under/;
    const directRoadEndpoint = /fetch\s*\(\s*`[^`]*\/road-parcels/;

    it.each(consumerFiles)('%s requests ground through CadastralParcelRepository', absolutePath => {
        const source = readFileSync(absolutePath, 'utf8');
        expect(source).not.toMatch(rawTransportReference);
        expect(source).not.toMatch(directFootprintEndpoint);
        expect(source).not.toMatch(directRoadEndpoint);
    });

    it('keeps the raw transport private and policy-free', () => {
        const source = readFileSync(join(frontendJsRoot, 'parcels/fetch.js'), 'utf8');
        const serviceSource = readFileSync(join(frontendJsRoot, 'parcels/ground-service.js'), 'utf8');
        const idTransport = source.slice(
            source.indexOf('async function fetchByIds'),
            source.indexOf('function datasetToLatLng')
        );
        const footprintTransport = source.slice(
            source.indexOf('async function fetchUnderGeometry'),
            source.indexOf('async function fetchParcelData')
        );
        expect(source).toContain('global.__cadastralGroundTransport = Object.freeze({');
        expect(serviceSource).toContain('delete global.__cadastralGroundTransport');
        expect(source).not.toMatch(/global\.(?:fetchParcelsByIds|fetchParcelsUnderGeometry|fetchParcelFeaturesByIds)\s*=/);
        expect(source).not.toContain('options.forceRefresh');
        expect(serviceSource).not.toContain('ParcelsState');
        expect(serviceSource).not.toContain('parcelCache');
        expect(serviceSource).not.toContain('layer.feature');
        expect(serviceSource).not.toContain('__cadastreAncestry');
        expect(idTransport).not.toContain('ingestParcelFeatures(');
        expect(idTransport).not.toContain('resolveParcelLayerById');
        expect(footprintTransport).not.toContain('ingestParcelFeatures(');
        expect(footprintTransport).not.toContain('resolveParcelLayerById');
        expect(idTransport).toContain('features: Array.from(byId.values())');
        expect(footprintTransport).toContain('features: payload.features');
        expect(source).not.toContain('.acceptFeatures(');
        expect(source).not.toContain('parcelCache');
    });

    it('captures the private transport before any feature consumer loads', () => {
        const html = readFileSync(join(frontendRoot, 'index.html'), 'utf8');
        const fetchIndex = html.search(/'js\/parcels\/fetch\.js(?:\?[^']*)?'/);
        const serviceIndex = html.search(/'js\/parcels\/ground-service\.js(?:\?[^']*)?'/);
        const managerIndex = html.search(/'js\/proposal-manager\.js(?:\?[^']*)?'/);
        expect(fetchIndex).toBeGreaterThanOrEqual(0);
        expect(serviceIndex).toBeGreaterThan(fetchIndex);
        expect(managerIndex).toBeGreaterThan(serviceIndex);
    });

    it('does not use viewport fetching as a proposal-ground loader', () => {
        ['proposals/sharing-routes.js', 'proposals/dialog-share.js'].forEach(relativePath => {
            const source = readFileSync(join(frontendJsRoot, relativePath), 'utf8');
            expect(source).not.toMatch(/\bfetchParcelData\s*\(/);
        });
    });
});

// One request and one provision per grid cell: a viewport is several small fabric mutations that
// land as each cell does, not one mutation of everything once the last cell has arrived.
describe('CadastralParcelRepository.ensureBounds per-cell provisioning', () => {
    const boundsFor = keys => ({
        keys,
        getSouthWest: () => ({ lat: 46, lng: 16 }),
        getNorthEast: () => ({ lat: 46.01, lng: 16.01 })
    });

    function boundsFixture() {
        const pending = new Map();
        const inFlight = new Set();
        let maxInFlight = 0;
        const fetchBounds = vi.fn((bounds, opts) => new Promise((resolve, reject) => {
            const [key] = opts.keys;
            inFlight.add(key);
            maxInFlight = Math.max(maxInFlight, inFlight.size);
            pending.set(key, {
                resolve: ids => { inFlight.delete(key); resolve(parcelResult(ids)); },
                reject: error => { inFlight.delete(key); reject(error); }
            });
        }));
        const onFeatures = vi.fn(async () => {});
        const holdRuns = [];
        const held = vi.fn(async run => {
            const finished = run();
            holdRuns.push(finished);
            return finished;
        });
        const service = createCadastralParcelRepository({
            root: { withCorridorStripRefreshHeld: held },
            onFeatures,
            convertFeatures: featureCollection => featureCollection,
            boundsKeysOf: bounds => bounds.keys,
            transport: {
                fetchBounds,
                fetchByIds: vi.fn(),
                fetchUnderGeometry: vi.fn(),
                fetchRoadIds: vi.fn(),
                supportsRoadIds: () => false
            },
            footprintOf: () => null,
            cadastreParcelIdsOf: () => [],
            coverageOf: () => ({ ids: [], coverage: 0 })
        });
        const settle = async () => { for (let i = 0; i < 24; i += 1) await Promise.resolve(); };
        const providedIds = () => onFeatures.mock.calls.map(call => call[0].map(feature => feature.properties.parcelId));
        return {
            service, fetchBounds, onFeatures, held, holdRuns, settle, providedIds,
            keysInFlight: () => Array.from(inFlight),
            maxInFlight: () => maxInFlight,
            resolveCell: (key, ids) => pending.get(key).resolve(ids),
            rejectCell: (key, error) => pending.get(key).reject(error)
        };
    }

    it('provisions every cell as it lands, each in its own onFeatures call, in landing order', async () => {
        const f = boundsFixture();
        const call = f.service.ensureBounds(boundsFor(['0,0', '0,1', '1,0']));
        await f.settle();
        expect(f.fetchBounds.mock.calls.map(c => c[1].keys)).toEqual([['0,0'], ['0,1'], ['1,0']]);

        f.resolveCell('0,1', ['B1', 'B2']);
        await f.settle();
        expect(f.providedIds()).toEqual([['B1', 'B2']]);

        f.resolveCell('1,0', ['C1']);
        await f.settle();
        f.resolveCell('0,0', ['A1']);
        const result = await call;

        expect(f.providedIds()).toEqual([['B1', 'B2'], ['C1'], ['A1']]);
        expect(result.cached).toBe(false);
        expect(result.requestCount).toBe(3);
        expect(result.features.map(feature => feature.properties.parcelId).sort()).toEqual(['A1', 'B1', 'B2', 'C1']);
    });

    it('records loaded ids per cell and serves a repeat viewport from cache', async () => {
        const f = boundsFixture();
        const firstCall = f.service.ensureBounds(boundsFor(['0,0', '0,1']));
        await f.settle();
        f.resolveCell('0,0', ['A1']);
        f.resolveCell('0,1', ['B1']);
        const first = await firstCall;

        const again = await f.service.ensureBounds(boundsFor(['0,1']));
        expect(f.fetchBounds).toHaveBeenCalledTimes(2);
        expect(again.cached).toBe(true);
        expect(again.features.map(feature => feature.properties.parcelId)).toEqual(['B1']);
        expect(Object.isFrozen(again.features[0])).toBe(true);
        expect(again.features[0]).toBe(first.features.find(feature => feature.properties.parcelId === 'B1'));
        expect(f.onFeatures.mock.calls.at(-1)[0][0]).toBe(again.features[0]);
    });

    it('holds a view only once every one of its cells has loaded', async () => {
        const f = boundsFixture();
        expect(f.service.holdsBounds(boundsFor(['0,0']))).toBe(false);
        const call = f.service.ensureBounds(boundsFor(['0,0', '0,1']));
        await f.settle();
        f.resolveCell('0,0', ['A1']);
        await f.settle();
        expect(f.service.holdsBounds(boundsFor(['0,0']))).toBe(true);
        expect(f.service.holdsBounds(boundsFor(['0,0', '0,1']))).toBe(false);
        f.resolveCell('0,1', ['B1']);
        await call;
        expect(f.service.holdsBounds(boundsFor(['0,0', '0,1']))).toBe(true);
        expect(f.service.holdsBounds(boundsFor(['0,1', '1,1']))).toBe(false);
    });

    it('keeps at most six cells in flight', async () => {
        const f = boundsFixture();
        const keys = Array.from({ length: 10 }, (_, i) => `${i},0`);
        const call = f.service.ensureBounds(boundsFor(keys));
        await f.settle();
        expect(f.fetchBounds).toHaveBeenCalledTimes(6);

        f.resolveCell('0,0', ['P0']);
        await f.settle();
        expect(f.fetchBounds).toHaveBeenCalledTimes(7);

        // Cells beyond the sixth only start once a slot frees, so release them one at a time.
        for (const [i, key] of keys.slice(1).entries()) {
            await f.settle();
            f.resolveCell(key, [`P${i + 1}`]);
        }
        await call;
        expect(f.maxInFlight()).toBe(6);
        expect(f.fetchBounds).toHaveBeenCalledTimes(10);
    });

    it('joins a concurrent overlapping viewport instead of fetching a cell twice', async () => {
        const f = boundsFixture();
        const first = f.service.ensureBounds(boundsFor(['0,0', '0,1']));
        const second = f.service.ensureBounds(boundsFor(['0,1', '0,2']));
        await f.settle();
        expect(f.fetchBounds.mock.calls.map(c => c[1].keys[0])).toEqual(['0,0', '0,1', '0,2']);

        f.resolveCell('0,0', ['A1']);
        f.resolveCell('0,1', ['B1']);
        f.resolveCell('0,2', ['C1']);
        const [one, two] = await Promise.all([first, second]);
        expect(one.features.map(x => x.properties.parcelId).sort()).toEqual(['A1', 'B1']);
        expect(two.features.map(x => x.properties.parcelId).sort()).toEqual(['B1', 'C1']);
        // The second caller owned 0,2 and waited for 0,1; it still hands its consumer the waited cell.
        expect(f.providedIds()).toContainEqual(['B1']);
    });

    it('holds the corridor strip refresh across the whole fan-out and reports progress per cell', async () => {
        const f = boundsFixture();
        const progress = [];
        const call = f.service.ensureBounds(boundsFor(['0,0', '0,1']), { onProgress: detail => progress.push(detail) });
        await f.settle();
        expect(f.held).toHaveBeenCalledTimes(1);
        const sourceProgress = { phase: 'source-download', authority: 'Oxford', loadedBytes: 5e6, totalBytes: 20e6 };
        f.fetchBounds.mock.calls[0][1].onProgress(sourceProgress);
        // Transport cell counts must not masquerade as whole-viewport progress.
        f.fetchBounds.mock.calls[0][1].onProgress({ done: 1, total: 1 });
        expect(progress).toEqual([sourceProgress]);

        f.resolveCell('0,0', ['A1']);
        await f.settle();
        let holdReleased = false;
        f.holdRuns[0].then(() => { holdReleased = true; });
        await f.settle();
        expect(holdReleased).toBe(false);

        f.resolveCell('0,1', ['B1']);
        await call;
        expect(holdReleased).toBe(true);
        expect(progress).toEqual([sourceProgress, { done: 1, total: 2 }, { done: 2, total: 2 }]);
        expect(f.onFeatures).toHaveBeenCalledTimes(2);
    });

    it('rejects when a cell fails, after every other cell has settled, and refetches only that cell', async () => {
        const f = boundsFixture();
        const call = f.service.ensureBounds(boundsFor(['0,0', '0,1']));
        await f.settle();
        f.rejectCell('0,0', new Error('cell down'));
        await f.settle();
        f.resolveCell('0,1', ['B1']);
        await expect(call).rejects.toThrow('cell down');
        expect(f.providedIds()).toEqual([['B1']]);

        const retry = f.service.ensureBounds(boundsFor(['0,0', '0,1']));
        await f.settle();
        expect(f.fetchBounds.mock.calls.map(c => c[1].keys[0])).toEqual(['0,0', '0,1', '0,0']);
        f.resolveCell('0,0', ['A1']);
        const result = await retry;
        expect(result.features.map(x => x.properties.parcelId).sort()).toEqual(['A1', 'B1']);
    });
});

// Shared-source deep links inspect source facts before choosing a live city/fabric.
describe('CadastralParcelRepository.locateIds', () => {
    it('retains cross-city facts without publishing them, then publishes on ordinary ensure', async () => {
        const { service, onFeatures, fetchParcelsByIds } = fixture();
        const located = await service.locateIds(['FR-PCI-A'], { city: 'paris' });
        expect(located.status).toBe('ready');
        expect(located.features[0].properties.parcelId).toBe('FR-PCI-A');
        expect(fetchParcelsByIds.mock.calls[0][1].city).toBe('paris');
        expect(onFeatures).not.toHaveBeenCalled();
        await service.locateIds(['FR-PCI-A'], { city: 'paris' });
        expect(fetchParcelsByIds).toHaveBeenCalledOnce();
        expect(onFeatures).not.toHaveBeenCalled();
        await service.ensureIds(['FR-PCI-A'], { city: 'paris' });
        expect(fetchParcelsByIds).toHaveBeenCalledOnce();
        expect(onFeatures).toHaveBeenCalledOnce();
    });
    it('propagates unavailable reads without caching absence or seeding a mutation', async () => {
        const mutation = { seedCadastre: vi.fn() };
        const fetchParcelsByIds = vi.fn().mockRejectedValueOnce(new Error('offline'))
            .mockImplementation(async ids => parcelResult(ids));
        const { service, onFeatures } = fixture({ fetchParcelsByIds });
        await expect(service.locateIds(['NL-BRK-A'], { city: 'amsterdam', mutation })).rejects.toThrow('offline');
        await service.locateIds(['NL-BRK-A'], { city: 'amsterdam', mutation });
        expect(fetchParcelsByIds).toHaveBeenCalledTimes(2);
        expect(onFeatures).not.toHaveBeenCalled();
        expect(mutation.seedCadastre).not.toHaveBeenCalled();
    });
});

// The transport answers candidates only, so whether a footprint already stands wholly on retained
// parcels is decided here, by the shared rule (geometry-tolerances.js uncoveredBy + isGround). Was: a
// coverage ratio of at least 0.999, which called a footprint with a 2 mm strip off its parcels held.
describe('CadastralParcelRepository.ensureFootprint local completeness', () => {
    const turf = require('@turf/turf');
    const planOrder = require('../../frontend/js/proposals/plan-order.js');
    // plan-order.js measures with the page's global turf.
    const priorTurf = globalThis.turf;
    beforeAll(() => { globalThis.turf = turf; });
    afterAll(() => { globalThis.turf = priorTurf; });
    // polygon(0) is 0.001° square; the parcel under it stops `gap` degrees short of its north edge.
    const shortParcel = gap => ({ type: 'Feature', properties: { parcelId: 'HR-P' },
        geometry: { type: 'Polygon', coordinates: [[[16, 46], [16.001, 46], [16.001, 46.001 - gap], [16, 46.001 - gap], [16, 46]]] } });
    const loaded = async gap => {
        const fetchParcelsUnderGeometry = vi.fn(async () => ({ status: 'ready', features: [], absentIds: [], count: 0 }));
        const service = createCadastralParcelRepository({
            root: { __planOrder: planOrder, turf },
            onFeatures: async () => {},
            convertFeatures: collection => collection,
            transport: {
                fetchByIds: async ids => ({ status: 'ready', complete: true, ids, absentIds: [], features: [shortParcel(gap)] }),
                fetchUnderGeometry: fetchParcelsUnderGeometry
            }
        });
        await service.ensureIds(['HR-P']);
        return { service, fetchParcelsUnderGeometry };
    };

    it('needs no request when the part off the retained parcels is cutting debris', async () => {
        const { service, fetchParcelsUnderGeometry } = await loaded(3e-9); // ~0.3 mm
        const answer = await service.ensureFootprint(polygon(0));
        expect(fetchParcelsUnderGeometry).not.toHaveBeenCalled();
        expect(answer.result).toMatchObject({ ids: ['HR-P'], complete: true });
        expect(service.coverageOf(polygon(0))).toMatchObject({ ids: ['HR-P'], complete: true });
    });

    it('asks the transport when a strip wider than the noise is off them, though 99.99% is covered', async () => {
        const { service, fetchParcelsUnderGeometry } = await loaded(2e-8); // ~2.2 mm
        expect(service.coverageOf(polygon(0)).coverage).toBeGreaterThan(0.9999);
        expect(service.coverageOf(polygon(0)).complete).toBe(false);
        await service.ensureFootprint(polygon(0));
        expect(fetchParcelsUnderGeometry).toHaveBeenCalledOnce();
    });
});
