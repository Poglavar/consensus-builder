// What published designs do to existing buildings, for a consumer with building meshes of its own (the
// walk): POST /buildings/carve and the rule behind it (buildings/design-demolitions.js).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import * as turf from '@turf/turf';
import { setupBuildingsRoute } from '../routes/buildings.js';
import { demolitionsOfDesigns } from '../buildings/design-demolitions.js';
import { createRouteApp } from './helpers/create-route-app.js';
import { createMockPool } from './helpers/mock-pool.js';
import { box, cidOf, designContent } from './helpers/content-fixtures.js';
import osmForm from '../../frontend/js/corridor-osm-form.js';

const { toRecord } = osmForm;

const PARK = box(15.9700, 45.8000, 15.9710, 45.8010);
const INSIDE = box(15.9702, 45.8002, 15.9704, 45.8004);
const ASTRIDE = box(15.9707, 45.8005, 15.9713, 45.8007);
const OUTSIDE = box(15.9720, 45.8002, 15.9722, 45.8004);
const FOOTPRINTS = [{ id: 1, geometry: INSIDE }, { id: 2, geometry: ASTRIDE }, { id: 3, geometry: OUTSIDE }];

function provider({ footprints = FOOTPRINTS, mesh = { object_id: 2, z_min: 116, z_max: 126 }, ...answer } = {}) {
    return {
        near: vi.fn(async () => ({ buildings: mesh ? [mesh] : [] })),
        footprintsUnder: vi.fn(async regions => ({ regions: new Map(regions.map(region => [region.key, footprints])), source: 'fixture', ...answer }))
    };
}
const row = (overrides = {}) => { const content = designContent(overrides); return { cid: cidOf(content), content }; };
const parkRow = () => row({ structureProposal: { kind: 'park', geometry: PARK }, site: PARK });

afterEach(() => vi.restoreAllMocks());

describe('demolitionsOfDesigns', () => {
    it('razes a building under a design, cuts one astride its edge and leaves out one beside it', async () => {
        const { carves, source } = await demolitionsOfDesigns([parkRow()], provider());
        expect(source).toBe('fixture');
        expect(carves.map(carve => [carve.object_id, carve.verdict])).toEqual([[1, 'razed'], [2, 'cut']]);
        expect(turf.area(carves[0].demolished)).toBeCloseTo(turf.area(INSIDE), 0);
        const cut = carves[1];
        expect(turf.area(cut.demolished) / turf.area(ASTRIDE)).toBeCloseTo(0.5, 1);
        expect(turf.area(cut.remainder) / turf.area(ASTRIDE)).toBeCloseTo(0.5, 1);
    });

    it("gives a cut building's remainder as a mesh at its surveyed heights", async () => {
        const [, cut] = (await demolitionsOfDesigns([parkRow()], provider())).carves;
        const heights = cut.faces.flatMap(face => face.coordinates.flat().map(point => point[2]));
        expect([Math.min(...heights), Math.max(...heights), cut.z_min, cut.z_max]).toEqual([116, 126, 116, 126]);
    });

    it('still names the cut building when the source has no mesh for it', async () => {
        const [, cut] = (await demolitionsOfDesigns([parkRow()], provider({ mesh: null }))).carves;
        expect(cut).toMatchObject({ verdict: 'cut', faces: [], z_min: null, z_max: null });
    });

    it('takes nothing for a road inside its building tunnel', async () => {
        const polygon = box(15.9700, 45.8000, 15.9710, 45.8010);
        const road = tunnels => row({ goal: 'road-track', structureProposal: null, site: polygon,
            roadProposal: { definition: toRecord({ polygon, tunnels, points: [{ lng: 15.9700, lat: 45.8003 }, { lng: 15.9710, lat: 45.8003 }],
                profile: { strips: [{ kind: 'lane', type: 'driving', width: 40, direction: 'forward' }, { kind: 'lane', type: 'driving', width: 40, direction: 'backward' }] } }) } });
        const under = await demolitionsOfDesigns([road([])], provider({ footprints: [FOOTPRINTS[0]] }));
        expect(under.carves).toHaveLength(1);
        const through = await demolitionsOfDesigns([road([{ id: 'building-tunnel:x', kind: 'building', buildingIds: ['1'],
            from: { lng: 15.9701, lat: 45.8003 }, to: { lng: 15.9706, lat: 45.8003 } }])],
            provider({ footprints: [FOOTPRINTS[0]] }));
        expect(through.carves).toEqual([]);
    });

    it('refuses to answer from an incomplete read: a missing building would look untouched', async () => {
        await expect(demolitionsOfDesigns([parkRow()], provider({ truncated: true }))).rejects.toMatchObject({ status: 503, code: 'buildings-incomplete' });
        await expect(demolitionsOfDesigns([parkRow()], provider({ unavailable: true }))).rejects.toMatchObject({ status: 503 });
    });

    it('reads no building when no design takes land', async () => {
        const source = provider();
        expect(await demolitionsOfDesigns([], source)).toEqual({ carves: [], source: null });
        expect(source.footprintsUnder).not.toHaveBeenCalled();
    });
});

describe('POST /buildings/carve', () => {
    let pool;
    let app;
    beforeEach(() => {
        pool = createMockPool();
        app = createRouteApp(setupBuildingsRoute, pool);
    });
    const post = body => request(app).post('/buildings/carve').send(body);

    it('asks for design CIDs, 200 at most, before reading anything', async () => {
        const cid = parkRow().cid;
        for (const designs of [undefined, [], 'p-1', ['474'], Array.from({ length: 201 }, (_, i) => cidOf({ i }))]) {
            const res = await post({ designs, source: 'gdi-3d' });
            expect([res.status, res.body.code]).toEqual([400, 'bad-request']);
        }
        expect((await post({ designs: [cid], source: 'no-such-source' })).status).toBe(400);
        expect(pool.getCalls()).toHaveLength(0);
    });

    it('answers no carve for designs that are not indexed, without scanning buildings', async () => {
        pool.answer(/FROM consensus\.design WHERE cid = ANY/, { rows: [] });
        const res = await post({ designs: [parkRow().cid], source: 'gdi-3d' });
        expect([res.status, res.body]).toEqual([200, { carves: [], count: 0, source: null }]);
        expect(pool.getCalls()).toHaveLength(1);
    });
});
