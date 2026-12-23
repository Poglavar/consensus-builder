import { describe, expect, it } from 'vitest';
import { createCoverReader, lengthInside, waysUnder } from '../agents/mcp-covers.js';
import { createUrbanGameTheoryTools } from '../agents/ugt-agent-tools.js';

const M = 1 / 111320, at = [-0.1, 51.5], K = Math.cos(51.5 * Math.PI / 180);
const p = (x, y) => [at[0] + x * M / K, at[1] + y * M];
const box = (w, s, e, n) => ({ type: 'Polygon', coordinates: [[p(w, s), p(e, s), p(e, n), p(w, n), p(w, s)]] });
const way = (points, properties) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: points.map(([x, y]) => p(x, y)) }, properties });
const ways = [
    way([[-100, 5], [100, 5]], { highway_type: 'secondary', name: 'High Street' }), way([[-100, 9], [100, 9]], { highway_type: 'secondary', name: 'High Street' }),
    way([[-100, 0], [100, 0]], { railway_type: 'tram' }), way([[-100, -5], [100, -5]], { highway_type: 'footway', name: 'Path' }),
    way([[-100, -8], [100, -8]], { railway_type: 'subway', tags: { tunnel: 'yes' } }), way([[-100, 60], [100, 60]], { highway_type: 'primary', name: 'Elsewhere' })
];
const rectangle = { center: at, widthM: 40, lengthM: 40 };
const tools = (answers = {}) => createUrbanGameTheoryTools({ mode: 'hosted', env: {}, fetchImpl: async url => {
    const path = new URL(url).pathname;
    if (path === '/osm-road') return Response.json(answers.roads || { features: ways });
    if (path === '/buildings/under') { if (answers.noBuildings) return new Response('{}', { status: 500 });
        return Response.json({ supported: true, regions: new Proxy({}, { ownKeys: () => [] }), ...answers.stock }); }
    return Response.json({ parcelSourceId: 'test-source', binding: { coverage: 'complete', parcels: [] } });
} });

describe('existing ground covered by a design', () => {
    it('measures only the part of a line inside the land', () => {
        expect(lengthInside(ways[0].geometry, box(-20, -20, 20, 20))).toBeCloseTo(40, 0);
        expect(lengthInside(ways[5].geometry, box(-20, -20, 20, 20))).toBe(0);
    });
    it('lists streets by name and tracks by kind, without paths or tunnels', () => {
        expect(waysUnder(ways, box(-20, -20, 20, 20))).toEqual({
            streets: [{ untrusted: { title: 'High Street' }, type: 'secondary', lengthM: 80 }], tracks: [{ type: 'tram', lengthM: 40 }] });
    });
    it('counts buildings by the thresholds the map uses and reports nothing for a design without land', async () => {
        const read = { siteOfDesign: () => null, request: async path => path === '/osm-road' ? { features: [] }
            : { supported: true, regions: { d: [{ id: 'in', geometry: box(-5, -5, 5, 5) }, { id: 'half', geometry: box(10, -5, 30, 5) }, { id: 'edge', geometry: box(19.99, 8, 40, 18) }] } } };
        const content = { structureProposal: { kind: 'park', geometry: box(-20, -20, 20, 20) } };
        const covers = await createCoverReader({ read })([{ cid: 'd', content }, { cid: 'plots', content: {} }]);
        expect(covers.get('d')).toMatchObject({ streets: [], tracks: [], buildings: { replaced: 1, cut: 1 } });
        expect(covers.get('d').buildings.takenM2).toBeGreaterThan(195);
        expect(covers.get('d')).not.toHaveProperty('unknown');
        expect(covers.has('plots')).toBe(false);
    });
    it('names what it could not read and never waits for it for long', async () => {
        const read = { siteOfDesign: () => null, request: path => path === '/osm-road' ? Promise.resolve({ features: [], overpass: 'unavailable' }) : new Promise(() => {}) };
        const covers = await createCoverReader({ read, waitMs: 20 })([{ cid: 'd', content: { structureProposal: { kind: 'lake', geometry: box(-20, -20, 20, 20) } } }]);
        expect(covers.get('d')).toEqual({ source: 'osm', streets: [], tracks: [], buildings: null, unknown: ['streets', 'tracks', 'buildings'] });
    });
    it('comes with a drafted park, a drafted building and a building moved in its plan', async () => {
        const drafted = await tools({ noBuildings: true }).draftSpace({ city: 'london', spaceKind: 'park', rectangle });
        expect(drafted.placement.status).toBe('placed');
        expect(drafted.covers.streets[0]).toMatchObject({ untrusted: { title: 'High Street' }, lengthM: 80 });
        expect(drafted.covers.unknown).toEqual(['buildings']);
        const api = tools({ noBuildings: true });
        const building = await api.draftBuilding({ city: 'london', floors: 3, rectangle: { center: p(0, -40), widthM: 20, lengthM: 20 } });
        expect(building.covers.streets).toEqual([]);
        const inspected = await api.inspectPlan({ plan: building.plan.draftArtifact || building.plan });
        const moved = await api.editPlan({ plan: building.plan.draftArtifact || building.plan, expectedCid: building.plan.cid,
            operations: [{ type: 'modify', ref: inspected.items.find(item => item.kind === 'design').ref, changes: [{ type: 'move', eastM: 0, northM: 45 }] }] });
        expect(moved.changes[0].covers.streets[0]).toMatchObject({ untrusted: { title: 'High Street' } });
        const inspectedAgain = await api.inspectPlan({ plan: moved.draftArtifact });
        const taller = await api.editPlan({ plan: moved.draftArtifact, expectedCid: moved.cid,
            operations: [{ type: 'modify', ref: inspectedAgain.items.find(item => item.kind === 'design').ref, changes: [{ type: 'set_floors', value: 5 }] }] });
        expect(taller.changes[0].afterCid).not.toBe(taller.changes[0].beforeCid);
        expect(taller.changes[0]).not.toHaveProperty('covers');
    });
});
