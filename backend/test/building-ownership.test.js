// The Ownership page of a building or a design (frontend/js/building-ownership.js): the building's flat
// address, which flats are in scope, and the flats the offer, round and holding-request indexes name.
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Ownership = require('../../frontend/js/building-ownership.js');
const links = require('../../frontend/js/building-unit-links.js');

const BUILDING = 'alatau::kz-pkk::7203256';
const DESIGN = 'bafkreieyimgcelmg7a3tlylacmtjngd3zefgml3plwxgesgjaj6ijaoqry';
const flat = (unit, building = BUILDING) => ({ kind: 'flat', xrayBuilding: building, unit, at: '43.6,77.0,19' });
const offer = (unit, status, direction = 'sell', building = BUILDING) => ({ cid: `cid-${building}-${unit}-${status}`, status,
    content: { direction, price: '1000000', currency: 'USDC', asset: flat(unit, building) } });

describe('building ownership', () => {
    it('names a standing building by city, source and id, and nothing without an id', () => {
        expect(Ownership.buildingAddress(links, 'alatau', { source: 'kz-pkk', object_id: 7203256 })).toBe(BUILDING);
        expect(Ownership.buildingAddress(links, 'alatau', { source: 'kz-pkk', id: '7203256' })).toBe(BUILDING);
        expect(Ownership.buildingAddress(links, 'alatau', { source: 'kz-pkk' })).toBeNull();
    });

    it('scopes to one building, or to every building of a design and nothing else', () => {
        expect(Ownership.inScope({ building: BUILDING }, BUILDING)).toBe(true);
        expect(Ownership.inScope({ building: BUILDING }, `${BUILDING}0`)).toBe(false);
        expect(Ownership.inScope({ design: DESIGN }, `design::${DESIGN}::3`)).toBe(true);
        expect(Ownership.inScope({ design: DESIGN }, `design::${DESIGN}x::3`)).toBe(false);
        expect(Ownership.inScope({ design: DESIGN }, undefined)).toBe(false);
    });

    it('lists each flat of a building once from offers, developer rounds and holding requests, live offers first, then by storey and number', () => {
        const [group, ...rest] = Ownership.flatGroups({ scope: { building: BUILDING }, at: '43.6,77.0,19',
            offers: [offer('3::2', 'settled'), offer('3::2', 'open', 'buy'), offer('1::1', 'settled'), offer('9::9', 'open', 'sell', 'alatau::kz-pkk::1')],
            // An older index row names no building: it is the scope's.
            rounds: [{ unit: '2::4' }, { unit: '1::1', xrayBuilding: BUILDING }, { unit: null }],
            requests: [{ request: { asset: flat('0::1') } }, { request: { asset: { kind: 'parcel', id: 'x' } } }] });
        expect(rest).toEqual([]);
        expect(group.building).toBe(BUILDING);
        const flats = group.flats;
        expect(flats.map(f => f.unit)).toEqual(['3::2', '0::1', '1::1', '2::4']);
        expect(flats[0].market).toMatchObject({ status: 'open', direction: 'buy', live: true });
        expect(flats[2]).toMatchObject({ round: true, market: { status: 'settled', live: false } });
        expect(flats[1]).toMatchObject({ requested: true, market: null });
        // A flat named only by a round is placed at the building.
        expect(flats[3].asset).toEqual({ kind: 'flat', xrayBuilding: BUILDING, unit: '2::4', at: '43.6,77.0,19' });
    });

    it('groups a design’s flats by building, in building order', () => {
        const b = id => `design::${DESIGN}::${id}`;
        const groups = Ownership.flatGroups({ scope: { design: DESIGN }, at: '1,2,19',
            offers: [offer('4::2', 'settled', 'sell', b(10)), offer('5::4', 'open', 'sell', b(2)), offer('1::1', 'open', 'sell', 'alatau::kz-pkk::1')],
            rounds: [{ unit: '1::1', xrayBuilding: b(2) }, { unit: '1::1' }] });
        expect(groups.map(g => g.building)).toEqual([b(2), b(10)]);
        expect(groups[0].flats.map(f => f.unit)).toEqual(['5::4', '1::1']);
    });

    it('opens the building in X-ray without a flat when no unit is given', () => {
        const share = { link: (url, context) => { url.searchParams.set('at', context.at); return url.href; } };
        const href = new URL(links.link('https://example.test/', share, { city: 'alatau' }, { building: BUILDING, unit: null, center: [77, 43.6] }));
        expect(href.searchParams.get('xrayBuilding')).toBe(BUILDING);
        expect(href.searchParams.has('unit')).toBe(false);
        const design = new URL(links.link('https://example.test/', share, { city: 'alatau' }, { building: `design::${DESIGN}::0`, unit: null, center: [77, 43.6] }));
        expect(design.pathname).toBe(`/designs/${DESIGN}`);
        expect(design.searchParams.get('xray')).toBe('proposed');
    });
});
