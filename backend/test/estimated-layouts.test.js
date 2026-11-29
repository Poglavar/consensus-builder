// The page's estimated layouts (frontend/js/estimated-layouts.js): the one source of a building's flats
// for the model view and the 2D map. One plan per building, handed to every view; never planned before
// its street cell and its neighbours' footprints are loaded; no layout when they cannot be.
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import * as turf from '@turf/turf';

const require = createRequire(import.meta.url);
const layouts = require('../../frontend/js/estimated-layouts.js');
const inputs = require('../../frontend/js/estimated-layout-inputs.js');
const { context } = require('../../frontend/vendor/interior-viewer/interior-planner.js');
const buildingUse = require('../../frontend/js/building-use.js');

const building = (props = {}) => turf.polygon([[[16, 45.8], [16.0003, 45.8], [16.0003, 45.8002], [16, 45.8002], [16, 45.8]]], { proposalId: 'p1', buildingIndex: 0, height: 20, ...props });
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };

function harness({ readStreets = async () => [{ street: true }], ensureFootprints = async () => ({ failed: false }), neighbours = () => [] } = {}) {
    const plan = vi.fn(async (subject, request) => ({ slices: [{ subject, roads: request.roads }] }));
    const env = vi.fn((options, streetsFor) => ({
        buildingUse, proposedBuildings: [], region: null, storeyFallbackM: 3.3, accessOverride: options.accessOverride ?? 'auto',
        drawPlan: feature => ({ buildOut: feature, massing: null }), heightOf: feature => feature.properties.height, bayWidthOf: () => null,
        parcelsFor: () => [], neighboursOf: neighbours, roadsFor: subject => inputs.roads({ streets: streetsFor(subject) })
    }));
    const service = layouts.create({ inputs, context, turf, readStreets: vi.fn(readStreets), ensureFootprints: vi.fn(ensureFootprints), plan, env });
    return { service, plan };
}

describe('estimated layouts', () => {
    it('plans a building once and hands both views the same layout, whatever each has loaded around it', async () => {
        let pool = ['what the 2D map loaded'];
        const { service, plan } = harness({ neighbours: () => pool });
        const feature = building();
        const fromModel = service.planned(feature, { accessOverride: 'auto' });
        pool = ['what the model view loaded'];
        const fromMap = service.planned(feature, { accessOverride: 'auto' });
        const [a, b] = await Promise.all([fromModel, fromMap]);
        expect(a).toBe(b);
        expect(plan).toHaveBeenCalledOnce();
        // Asked again later, by either view: the same layout, not a second plan.
        expect(await service.planned(feature, { accessOverride: 'auto' })).toBe(a);
        expect(plan).toHaveBeenCalledOnce();
        // Another Access or another Planned form is another layout.
        await service.planned(feature, { accessOverride: 'corridor' });
        await service.planned(feature, { accessOverride: 'auto', representation: 'buildout', salt: 's2' });
        expect(plan).toHaveBeenCalledTimes(3);
    });

    it('lays a stepped building out once, as its first part, whichever part each view asks about', async () => {
        const podium = building({ buildingId: 'tower', buildingIndex: 0, height: 9 });
        const shaft = turf.polygon([[[16.0001, 45.8], [16.0002, 45.8], [16.0002, 45.8001], [16.0001, 45.8001], [16.0001, 45.8]]],
            { proposalId: 'p1', buildingId: 'tower', buildingIndex: 1, height: 60 });
        const { plan } = harness();
        const proposed = [podium, shaft];
        const asked = layouts.create({ inputs, context, turf, readStreets: async () => [], ensureFootprints: async () => undefined, plan,
            env: options => ({ buildingUse, proposedBuildings: proposed, region: null, storeyFallbackM: 3.3, accessOverride: 'auto',
                drawPlan: feature => ({ buildOut: feature, massing: null }), heightOf: feature => feature.properties.height, bayWidthOf: () => null,
                parcelsFor: () => [], neighboursOf: () => [], roadsFor: () => [] }) });
        const fromShaft = await asked.planned(shaft);
        const fromPodium = await asked.planned(podium);
        expect(fromPodium).toBe(fromShaft);
        expect(plan).toHaveBeenCalledOnce();
        expect(fromShaft.request.subject).toBe(podium);
        expect(fromShaft.request.context.owner).toBe(podium);
    });

    it('never plans a building before its street cell has loaded, and plans it with those streets', async () => {
        const streets = deferred();
        const { service, plan } = harness({ readStreets: () => streets.promise });
        const pending = service.planned(building());
        await flush();
        expect(plan).not.toHaveBeenCalled();
        expect(service.pending).toBe(1);
        streets.resolve([{ id: 'avenue' }]);
        const { request } = await pending;
        expect(plan).toHaveBeenCalledOnce();
        expect(request.context.roads).toEqual([{ id: 'avenue' }]);
    });

    it('gives no layout when the streets or the neighbours cannot be loaded, and asks again next time', async () => {
        let fail = true;
        const { service, plan } = harness({ readStreets: async () => { if (fail) throw new Error('HTTP 503'); return []; } });
        await expect(service.planned(building())).rejects.toMatchObject({ code: 'inputs-unavailable', what: 'street data' });
        expect(plan).not.toHaveBeenCalled();
        fail = false;
        await expect(service.planned(building())).resolves.toMatchObject({ planned: { slices: [expect.anything()] } });
        const footprintsDown = harness({ ensureFootprints: async () => ({ failed: true }) });
        await expect(footprintsDown.service.planned(building())).rejects.toMatchObject({ code: 'inputs-unavailable', what: 'existing buildings' });
        expect(footprintsDown.plan).not.toHaveBeenCalled();
    });

    it('skips a layout everyone stopped waiting for, but not one another view still waits for', async () => {
        const streets = deferred();
        const { service, plan } = harness({ readStreets: () => streets.promise });
        const leaving = new AbortController();
        const dropped = service.planned(building({ buildingIndex: 1 }), { signal: leaving.signal });
        const shared = new AbortController();
        const kept = service.planned(building({ buildingIndex: 2 }), { signal: shared.signal });
        const stays = service.planned(building({ buildingIndex: 2 }));
        leaving.abort();
        shared.abort();
        streets.resolve([]);
        await expect(dropped).rejects.toMatchObject({ name: 'AbortError' });
        await expect(kept).rejects.toMatchObject({ name: 'AbortError' });
        await expect(stays).resolves.toBeTruthy();
        expect(plan).toHaveBeenCalledOnce();
    });

    it('plans again when the designs or parcels change, and says so', async () => {
        const { service, plan } = harness();
        const heard = vi.fn();
        service.onChange(heard);
        const first = await service.planned(building());
        expect(service.generation).toBe(0);
        service.invalidate();
        expect(service.generation).toBe(1);
        expect(await service.planned(building())).not.toBe(first);
        expect(plan).toHaveBeenCalledTimes(2);
        expect(heard).toHaveBeenCalled();
        // A building with no layout of its own to estimate gets none, and nothing is planned for it.
        expect(await service.planned(building({ floorPlans: {} }))).toBeNull();
        expect(await service.planned(building({ use: 'industrial' }))).toBeNull();
        expect(plan).toHaveBeenCalledTimes(2);
    });

    it('plans an existing building at its source height, with no parcels', async () => {
        const { service, plan } = harness();
        const feature = building({ proposalId: undefined, id: 'osm-1' });
        const { request } = await service.existing(feature, 12);
        expect(request.context).toMatchObject({ existing: true, parcels: [], heightM: 12, roads: [{ street: true }] });
        expect(await service.existing(feature, 12)).toEqual(expect.objectContaining({ request }));
        expect(plan).toHaveBeenCalledOnce();
    });
});
