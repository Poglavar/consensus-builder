// X-ray floor-model loading by proximity: nothing while X-ray is off or far away, nearest first, a
// bounded number in flight, and drops only well beyond the load radius (hysteresis); and which
// buildings' floor-plan groups to add or remove, building by building.
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const { planFloorPlanLoads, reconcileFloorPlanGroups, DEFAULTS } = createRequire(import.meta.url)('../../frontend/js/floor-plan-proximity.js');
const at = (key, x, y = 0) => ({ key, x, y });
const ground = [0, 0, 30];
const plan = (extra = {}) => planFloorPlanLoads({ enabled: true, camera: ground, candidates: [], loaded: new Map(), pending: new Map(), ...extra });

describe('which floor models X-ray loads', () => {
    it('loads nothing and drops everything while X-ray is off', () => {
        const result = plan({ enabled: false, candidates: [at('a', 10)], loaded: new Map([['b', {}]]), pending: new Map([['c', {}]]) });
        expect(result).toEqual({ load: [], cancel: ['c'], unload: ['b'] });
    });

    it('loads only buildings within the radius, nearest first, at most two in flight', () => {
        const candidates = [at('far', 450), at('mid', 120), at('near', 40), at('edge', 0, 195), at('next', 80)];
        expect(plan({ candidates }).load).toEqual(['near', 'next']);
        expect(plan({ candidates, pending: new Map([['near', {}]]) }).load).toEqual(['next']);
        expect(plan({ candidates, loaded: new Map([['near', null], ['next', {}]]) }).load).toEqual(['mid', 'edge']);
        expect(plan({ candidates, loaded: new Map([['near', null], ['next', {}], ['mid', {}], ['edge', {}]]) }).load).toEqual([]);
        expect(DEFAULTS).toEqual({ loadRadiusM: 200, unloadRadiusM: 300, maxConcurrent: 2, maxResident: 24 });
    });

    it('counts the camera height, so a high overview loads nothing', () => {
        expect(plan({ camera: [0, 0, 400], candidates: [at('below', 0)] }).load).toEqual([]);
    });

    it('keeps a building between the load and unload radii, and drops it or its request beyond', () => {
        const loaded = new Map([['kept', {}], ['gone', {}], ['vanished', {}]]);
        const pending = new Map([['waiting', {}], ['left', {}]]);
        const candidates = [at('kept', 250), at('gone', 320), at('waiting', 260), at('left', 0, 500)];
        const result = plan({ candidates, loaded, pending });
        expect(result.unload).toEqual(['gone', 'vanished']);
        expect(result.cancel).toEqual(['left']);
        // 'kept' is not re-requested; one slot is busy with 'waiting'.
        expect(result.load).toEqual([]);
    });
});

describe('which existing buildings get estimated layouts as the camera moves', () => {
    const row = [at('a', 20), at('b', 60), at('c', 150), at('d', 190)];
    it('plans nothing from afar, then the nearest as the camera comes in, and drops those left well behind', () => {
        expect(plan({ camera: [0, 0, 600], candidates: row, maxResident: 3 }).load).toEqual([]);
        expect(plan({ candidates: row, maxResident: 3 }).load).toEqual(['a', 'b']);
        // Planned: a, b, c (cap 3). The camera moves 400 m east: a and b are beyond 300 m, c is kept.
        const moved = plan({ camera: [400, 0, 30], candidates: [...row, at('e', 420)], maxResident: 3,
            loaded: new Map([['a', {}], ['b', {}], ['c', null]]) });
        expect(moved.unload).toEqual(['a', 'b']);
        expect(moved.load).toEqual(['e']);
    });
    it('plans the building being shown first, within the radius, also when the cap is reached', () => {
        expect(plan({ candidates: row, maxResident: 2, first: 'd' }).load).toEqual(['d', 'a']);
        expect(plan({ candidates: row, maxResident: 2, loaded: new Map([['a', {}], ['b', {}]]), first: 'd' }))
            .toEqual({ load: ['d'], cancel: [], unload: ['b'] });
        expect(plan({ candidates: [at('a', 20), at('far', 260)], first: 'far' }).load).toEqual(['a']);
    });
});

describe('which floor-plan groups the scene adds or removes', () => {
    const shells = new Map([['a', {}], ['b', {}], ['c', {}]]);
    it("adds only the building whose model arrived, and removes only the one that left", () => {
        const shown = new Map([['a', 'group-a']]);
        expect(reconcileFloorPlanGroups({ enabled: true, shells, shown, models: new Map([['a', {}], ['b', {}], ['c', null]]) }))
            .toEqual({ add: ['b'], remove: [] });
        expect(reconcileFloorPlanGroups({ enabled: true, shells, shown: new Map([['a', 1], ['b', 1]]), models: new Map([['a', {}]]) }))
            .toEqual({ add: [], remove: ['b'] });
    });
    it('needs the building\'s untouched shell in the scene', () => {
        expect(reconcileFloorPlanGroups({ enabled: true, shells: new Map(), shown: new Map([['a', 1]]), models: new Map([['a', {}], ['b', {}]]) }))
            .toEqual({ add: [], remove: ['a'] });
    });
    it('removes every shown group and adds none while X-ray is off; turning it on adds only buildings with models', () => {
        const models = new Map([['a', {}], ['b', {}]]);
        expect(reconcileFloorPlanGroups({ enabled: false, shells, models, shown: new Map([['a', 1], ['b', 1]]) })).toEqual({ add: [], remove: ['a', 'b'] });
        expect(reconcileFloorPlanGroups({ enabled: true, shells, models, shown: new Map() })).toEqual({ add: ['a', 'b'], remove: [] });
    });
});


describe('x-ray detail and residency budgets', () => {
    it('draws at most 24 nearest visible interiors within 200 m, including the threshold', () => {
        const { visibleFloorDetails } = createRequire(import.meta.url)('../../frontend/js/floor-plan-proximity.js');
        const candidates = Array.from({ length: 400 }, (_, key) => ({ key, visible: true, distanceM: key + 1 }));
        candidates[0].visible = false;
        expect([...visibleFloorDetails(candidates)]).toEqual(Array.from({length:24}, (_, i) => i+1));
        expect([...visibleFloorDetails([{key:'edge',visible:true,distanceM:200},{key:'far',visible:true,distanceM:200.01},
            {key:'behind',visible:false,distanceM:1},{key:'unknown',visible:true,distanceM:NaN}])]).toEqual(['edge']);
    });
    it('bounds resident answers and pending requests while moving through dense marked buildings', () => {
        const candidates = Array.from({length:100},(_,i)=>at(String(i),i+1));
        const loaded = new Map(candidates.slice(0,24).map(c=>[c.key,{}]));
        expect(plan({candidates,loaded})).toEqual({load:[],cancel:[],unload:[]});
        const moved = plan({camera:[40,0,10],candidates,loaded});
        expect(moved.load.length).toBeLessThanOrEqual(2);
        const kept = [...loaded.keys()].filter(key=>!moved.unload.includes(key));
        expect(kept.length+moved.load.length).toBeLessThanOrEqual(24);
        expect(moved.unload.length).toBeGreaterThan(0);
    });
});

it('bounds visible storeys and triangle submission across tall buildings', () => {
    const { visibleStoreyDetails } = createRequire(import.meta.url)('../../frontend/js/floor-plan-proximity.js');
    const candidates=Array.from({length:24},(_,key)=>Array.from({length:60},(_,level)=>({key,level,visible:true,distanceM:key+level/100,triangles:100}))).flat();
    const shown=visibleStoreyDetails(candidates);
    // One storey per building: its open floor.
    expect([...shown.values()].reduce((n,levels)=>n+levels.size,0)).toBe(24);
    expect([...shown.values()].every(levels=>levels.size===1)).toBe(true);
    const heavy=visibleStoreyDetails(candidates.map(c=>({...c,triangles:300000})));
    expect([...heavy.values()].reduce((n,levels)=>n+levels.size,0)).toBe(3);
    expect(visibleStoreyDetails(candidates.map(c=>({...c,visible:false}))).size).toBe(0);
});

it('opens a building at the highest floor under its cut and steps the open floor up and down', () => {
    const { openLevel, stepLevel } = createRequire(import.meta.url)('../../frontend/js/floor-plan-proximity.js');
    const levels = [-1, 0, 1, 2, 5];
    expect(openLevel(levels, null)).toBe(5);
    expect(openLevel(levels, 3)).toBe(2);
    expect(openLevel(levels, -1)).toBe(-1);
    expect(openLevel(levels, -2)).toBeNull();
    expect(openLevel([], null)).toBeNull();
    // From the top (nothing cut) down, and back up to the top, which cuts nothing.
    expect(stepLevel(levels, null, -1)).toBe(2);
    expect(stepLevel(levels, 2, -1)).toBe(1);
    expect(stepLevel(levels, 2, 1)).toBeNull();
    expect(stepLevel(levels, 3, 1)).toBeNull();
    expect(stepLevel(levels, null, 1)).toBeUndefined();
    expect(stepLevel(levels, -1, -1)).toBeUndefined();
    expect(stepLevel([], null, -1)).toBeUndefined();
});
