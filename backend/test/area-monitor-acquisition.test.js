// The area monitor's acquisition estimate: what its private parcels would cost a public body to buy at the City of
// Zagreb's approximate values (routes/area-monitor-acquisition.js), and the private share of a parcel it prices
// (privateOwnershipShare in parcels/oss-database-source.js).
import { describe, expect, it } from 'vitest';
import { ACQUISITION_SQL, estimateAcquisition } from '../routes/area-monitor-acquisition.js';
import { privateOwnershipShare } from '../parcels/oss-database-source.js';

const owners = entries => new Map(entries.map(([key, cityOwned, privateShare]) => [key, { cityOwned, privateShare }]));
const row = (broj, fields = {}) => ({ ko: 335550, broj, in_m2: 100, need_m2: 100, land_eur_m2: 500, land_year: 2026, buildings: [], ...fields });
const persons = (...entries) => ({ upisaneOsobe: entries.map(([naziv, udio]) => ({ naziv, udio })) });

describe('estimateAcquisition', () => {
    it('does not price land the city, the state or a public body holds, but counts its area', () => {
        const result = estimateAcquisition([row('1', { in_m2: 300 }), row('2', { in_m2: 100 })],
            owners([['335550-1', true, 0], ['335550-2', false, 1]]));
        expect(result.area).toEqual({ totalM2: 400, cityOwnedM2: 300 });
        expect(result.cost.parcelsToBuy).toBe(1);
        expect(result.cost.totalEur).toBe(50_000);
    });

    it('prices land as the PPV land price times the part the monitor needs, times the private share', () => {
        const result = estimateAcquisition([row('1', { need_m2: 40, land_eur_m2: '250' })], owners([['335550-1', false, 0.5]]));
        expect(result.cost).toMatchObject({ totalEur: 5_000, landEur: 5_000, buildingsEur: 0, landPriceYears: [2026, 2026] });
    });

    it('buys a crossed building whole at its value and does not add the land its flats are sold with', () => {
        const result = estimateAcquisition([row('1', {
            buildings: [{ zgradaId: 7, valueEur: 400_000, priceYear: 2025 }, { zgradaId: 8, valueEur: null, priceYear: null }]
        })], owners([['335550-1', false, 0.75]]));
        expect(result.cost).toMatchObject({
            totalEur: 300_000, buildingsEur: 300_000, landEur: 0, buildingsValued: 1, buildingsAtLandValue: 0,
            apartmentPriceYears: [2025, 2025], landPriceYears: null
        });
    });

    it('counts a building priced at the nearest priced block\'s flat price as valued, and says how many were', () => {
        const result = estimateAcquisition([row('1', {
            buildings: [{ zgradaId: 7, valueEur: 200_000, priceYear: 2026, borrowedFrom: 'Blok 12' }]
        })], owners([['335550-1', false, 1]]));
        expect(result.cost).toMatchObject({ totalEur: 200_000, buildingsValued: 1, buildingsBorrowedPrice: 1, landEur: 0 });
    });

    it('prices a residential building in a block with no PPV flat price from the nearest block that has one', () => {
        expect(ACQUISITION_SQL).toContain("s.value_eur IS NULL AND s.apartment_price_eur_m2 IS NULL AND s.residential_net_m2 > 0");
        expect(ACQUISITION_SQL).toContain('ORDER BY k.geom <-> ST_PointOnSurface(c.geom)');
        expect(ACQUISITION_SQL).toContain('NULLIF(a.price_eur_m2_55_75, 0), NULLIF(a.price_eur_m2_35_55, 0)');
    });

    it('counts a building with no flat price at the value of its land', () => {
        const result = estimateAcquisition([row('1', { need_m2: 120, buildings: [{ zgradaId: 9, valueEur: null }] })],
            owners([['335550-1', false, 1]]));
        expect(result.cost).toMatchObject({ totalEur: 60_000, landEur: 60_000, buildingsAtLandValue: 1, buildingsValued: 0 });
    });

    it('prices a parcel with no owner record as private and says so', () => {
        const result = estimateAcquisition([row('1')], owners([['335550-1', false, null]]));
        expect(result.cost).toMatchObject({ totalEur: 50_000, parcelsOwnershipUnknown: 1 });
    });

    it('leaves out a parcel with no PPV land price, and has no total when nothing it must buy is priced', () => {
        const some = estimateAcquisition([row('1', { land_eur_m2: null }), row('2')],
            owners([['335550-1', false, 1], ['335550-2', false, 1]]));
        expect(some.cost).toMatchObject({ totalEur: 50_000, parcelsWithoutPrice: 1, parcelsToBuy: 2 });
        const none = estimateAcquisition([row('1', { land_eur_m2: null })], owners([['335550-1', false, 1]]));
        expect(none.cost.totalEur).toBeNull();
    });

    it('skips a listed parcel the outline does not reach', () => {
        const result = estimateAcquisition([row('1', { in_m2: 0, need_m2: 0 })], owners([['335550-1', false, 1]]));
        expect(result.cost).toMatchObject({ totalEur: 0, parcelsToBuy: 0 });
    });

    it('takes a crossed building whole: the query counts any building whose outline it crosses, not one it only touches', () => {
        expect(ACQUISITION_SQL).toContain('ST_Intersects(b.geom, mg.geom) AND NOT ST_Touches(b.geom, mg.geom)');
        expect(ACQUISITION_SQL).toContain('buildings.building_summary');
        expect(ACQUISITION_SQL).toContain('ppv.land_value');
    });
});

describe('privateOwnershipShare', () => {
    it('is 1 for private owners only and 0 for public owners only', () => {
        expect(privateOwnershipShare(persons(['IVAN HORVAT', '1/2'], ['ACME d.o.o.', '1/2']), { city: 'zagreb' })).toBe(1);
        expect(privateOwnershipShare(persons(['GRAD ZAGREB', '1/2'], ['REPUBLIKA HRVATSKA', '1/2']), { city: 'zagreb' })).toBe(0);
    });

    it('takes the public owners\' stated shares of the whole parcel out', () => {
        expect(privateOwnershipShare(persons(['GRAD ZAGREB', '1/4'], ['IVAN HORVAT', null], ['ANA HORVAT', null]), { city: 'zagreb' })).toBe(0.75);
    });

    it('falls back to the public owners\' count when a public owner states no share', () => {
        expect(privateOwnershipShare(persons(['GRAD ZAGREB', null], ['IVAN HORVAT', '1/2'], ['ANA HORVAT', null], ['IVO KOS', null]), { city: 'zagreb' })).toBe(0.75);
    });

    it('treats the state property agency, the state development bank and the City housing company as public', () => {
        for (const naziv of ['AGENCIJA ZA PRAVNI PROMET I POSREDOVANJE NEKRETNINAMA', 'HRVATSKA BANKA ZA OBNOVU I RAZVITAK',
            'GRADSKO STAMBENO KOMUNALNO GOSPODARSTVO d.o.o.']) {
            expect(privateOwnershipShare(persons([naziv, '1/1']), { city: 'zagreb' })).toBe(0);
        }
    });

    it('is null when no owner is named', () => {
        expect(privateOwnershipShare({ upisaneOsobe: [] })).toBeNull();
        expect(privateOwnershipShare(null)).toBeNull();
    });
});
