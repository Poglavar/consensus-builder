// Which city does a deep-linked parcel belong to? (frontend/js/parcels/route.js)
//
// Every Croatian city reads ONE countrywide cadastre, so an `HR-` id names the country and the
// cadastral municipality but not the city. It used to hardcode `HR-` → zagreb, which meant a shared
// link to any Split or Šibenik parcel opened Zagreb — the parcel still loaded (the backend serves
// all of Croatia) but the city selector, the currency and, more seriously, the city a proposal made
// from there gets filed under were all wrong.
//
// These tests drive the REAL city configs, not a restatement of them, so a new Croatian city is
// covered the moment it is added to data/city-configs.js.

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { cityConfigSource } from './helpers/city-config-source.js';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// city-config.js is a classic script that assigns window.CityConfigManager. Evaluate it in THIS
// realm behind a minimal window stub (it guards every other browser dependency with typeof checks),
// then route.js — required after, so its `global.CityConfigManager` lookup finds the real one.
let CityConfigManager;
let route;

function citiesForParcelPrefix(parcelId) {
    const id = String(parcelId || '').toUpperCase();
    const matches = CityConfigManager.getAvailableCities()
        .filter(city => city.parcels?.idPrefix && id.startsWith(city.parcels.idPrefix.toUpperCase()));
    const longest = Math.max(0, ...matches.map(city => city.parcels.idPrefix.length));
    return matches.filter(city => city.parcels.idPrefix.length === longest);
}

beforeAll(() => {
    globalThis.window = globalThis;
    (0, eval)(cityConfigSource());
    CityConfigManager = globalThis.window.CityConfigManager;
    route = require('../../frontend/js/parcels/route.js');
});

describe('parcelIdToCityId — unambiguous and shared prefixes', () => {
    it('maps configured single-city prefixes and declines shared-provider guesses', () => {
        expect(route.parcelIdToCityId('CA-ON-TORONTO-5455132')).toBe('toronto');
        // Quebec cadastral identifiers are shared by multiple configured cities.
        expect(route.parcelIdToCityId('CA-QC-CADASTRE-11111111-2222-3333-4444-555555555555')).toBeNull();
        expect(route.parcelIdToCityId('AU-NSW-11111')).toBeNull();
        expect(route.parcelIdToCityId('BR-SP-GEOSAMPA-1958754')).toBe('sao_paulo');
        expect(route.parcelIdToCityId('GB-HMLR-23394370')).toBe('birmingham');
        expect(route.parcelIdToCityId('GB-HMLR-LONDON-23394370')).toBe('london');
        expect(route.parcelIdToCityId('GB-HMLR-MANCHESTER-23394370')).toBe('manchester');
        // The shared HMLR namespace spans many cities; feature geometry decides, not the prefix.
        expect(route.parcelIdToCityId('GB-HMLR-BROWSER-v1-23394370')).toBeNull();
        expect(route.parcelIdToCityId('BD-DLRS-201901-4105-010510026-001-0001')).toBe('savar');
        expect(route.parcelIdToCityId('ES-DGC-28079000000001')).toBeNull();
        expect(route.parcelIdToCityId('ZM-LUSAKA-GID-11111111-2222-3333-4444-555555555555')).toBe('lusaka');
        expect(route.parcelIdToCityId('JP-MOJ-2026-27128~sheet1~H000000001')).toBeNull();
        expect(route.parcelIdToCityId('AO-LUANDA-AGT-11111111-2222-3333-4444-555555555555')).toBe('luanda');
        // Mali's NINACAD prefix is shared by Bamako, Sikasso and Ségou since 2026-10-20, so it names none of them.
        expect(route.parcelIdToCityId('ML-NINACAD-00103010001')).toBeNull();
        // Benin's ANDF prefix is shared by Cotonou, Djougou, Kandi and Aplahoué, so it names none of them.
        expect(route.parcelIdToCityId('BJ-ANDF-101413974')).toBeNull();
        expect(route.parcelIdToCityId('CO-CALI-NPN-760010100010000100010000000000')).toBe(null);
        expect(route.parcelIdToCityId('PE-SEDAPAL-LOT-{11111111-2222-3333-4444-555555555555}')).toBe('lima');
        expect(route.parcelIdToCityId('CO-BOGOTA-006106001009')).toBe('bogota');
        expect(route.parcelIdToCityId('US-CA-LA-5149001915')).toBe('los_angeles');
        expect(route.parcelIdToCityId('US-FL-MIAMI-DADE-{C9D13CB3-3718-4F70-B8BB-CA6F9FE127F4}')).toBeNull();
        expect(route.parcelIdToCityId('US-DC-{1B157667-518C-4B56-9DFC-1DAEC1559EAB}')).toBe('washington_dc');
        expect(route.parcelIdToCityId('FR-PCI-75105000AD0011')).toBeNull();
        expect(route.parcelIdToCityId('AU-VIC-PARCEL-152244627')).toBeNull();
        expect(route.parcelIdToCityId('ZA-CCT-C0160007000951650000000000')).toBe('cape_town');
        // Flanders' GRB prefix is shared by every admitted Flemish city since 2026-10-12, so it names none of them.
        expect(route.parcelIdToCityId('BE-GRB-ADP-4455664')).toBeNull();
        expect(route.parcelIdToCityId('NL-BRK-11460432670000')).toBeNull();
        expect(route.parcelIdToCityId('DE-NRW-05344102100105______')).toBeNull();
        expect(route.parcelIdToCityId('US-CA-SF-0256005')).toBe('san_francisco');
        expect(route.parcelIdToCityId('DE-BE-11000181900016____')).toBe('berlin');
        expect(route.parcelIdToCityId('HK-LANDSD-LOT-1800293576')).toBe('hong_kong');
        expect(route.parcelIdToCityId('US-NY-1000010001')).toBe('new_york');
        expect(route.parcelIdToCityId('US-CO-12345')).toBe('colorado');
        expect(route.parcelIdToCityId('SI-1234-56')).toBe('ljubljana');
        expect(route.parcelIdToCityId('SR-123456')).toBe('belgrade');
        expect(route.parcelIdToCityId('001-005-027A')).toBe('buenos_aires');
    });

    it('refuses to guess a city for an HR id', () => {
        // The whole point: the prefix cannot answer this, so it must not pretend to.
        expect(route.parcelIdToCityId('HR-330264-4975/4')).toBeNull();
        expect(route.parcelIdToCityId('HR-335550-1')).toBeNull();
    });

    it('returns null for junk rather than throwing', () => {
        expect(route.parcelIdToCityId('')).toBeNull();
        expect(route.parcelIdToCityId(null)).toBeNull();
        expect(route.parcelIdToCityId('nonsense')).toBeNull();
    });
});

describe('configured US capital source parcel routing', () => {
    it.each([
        ['US-AL-MONTGOMERY-1004181031004000', 'montgomery', 'us-al-montgomery-city-parcels', 'EPSG:32616', 'Montgomery, United States'],
        ['US-AK-CBJ-1C060C250020', 'juneau', 'us-ak-cbj-parcels', 'EPSG:32608', 'Juneau, United States'],
        ['US-AZ-MARICOPA-11221002', 'phoenix', 'us-az-maricopa-assessor-parcels', 'EPSG:32612', 'Phoenix, United States'],
        ['US-AR-PULASKI-34L-032.00-016.00', 'little_rock', 'us-ar-ago-parcels-pulaski', 'EPSG:32615', 'Little Rock, United States'],
        ['US-CA-SACRAMENTO-00600360310000', 'sacramento', 'us-ca-sacramento-active-parcels', 'EPSG:32610', 'Sacramento, United States']
    ])('routes %s using its current provider configuration', async (parcelId, cityId, sourceId, metricCrs, label) => {
        const city = CityConfigManager.getCityConfig(cityId);
        expect(city.label).toBe(label);
        expect(city.parcels).toMatchObject({ source: 'parcel-source', sourceId });
        expect(parcelId.startsWith(city.parcels.idPrefix)).toBe(true);
        expect(city.projection.metricCrs).toBeUndefined();

        const candidates = citiesForParcelPrefix(parcelId);
        expect(candidates.map(candidate => candidate.id)).toContain(cityId);
        if (candidates.length === 1) {
            expect(route.parcelIdToCityId(parcelId)).toBe(cityId);
            return;
        }

        // The prefix now identifies a shared provider. Resolve the parcel from its coordinates
        // and allow any configured city from that provider as the lookup context.
        expect(route.parcelIdToCityId(parcelId)).toBeNull();
        const [lat, lng] = city.map.defaultCenter;
        const locateIds = vi.fn(async () => ({ status: 'ready', features: [
            { id: parcelId, geometry: { type: 'Polygon', coordinates: [[[lng, lat]]] } }
        ] }));
        const previousGround = globalThis.CadastralParcelRepository;
        globalThis.CadastralParcelRepository = { locateIds };
        try {
            await expect(route.resolveCityIdForParcel(parcelId)).resolves.toBe(cityId);
            expect(locateIds).toHaveBeenCalledTimes(1);
            expect(locateIds.mock.calls[0][0]).toEqual([parcelId]);
            expect(candidates.map(candidate => candidate.id)).toContain(locateIds.mock.calls[0][1].city);
        } finally {
            if (previousGround === undefined) delete globalThis.CadastralParcelRepository;
            else globalThis.CadastralParcelRepository = previousGround;
        }
    });
});

describe('firstLatLngOfFeature', () => {
    it('reaches the first coordinate through Polygon and MultiPolygon nesting', () => {
        const polygon = { geometry: { coordinates: [[[15.88, 43.73], [15.89, 43.74]]] } };
        const multi = { geometry: { coordinates: [[[[16.44, 43.50], [16.45, 43.51]]]] } };
        expect(route.firstLatLngOfFeature(polygon)).toEqual([43.73, 15.88]);
        expect(route.firstLatLngOfFeature(multi)).toEqual([43.50, 16.44]);
    });

    it('returns null when there is no usable coordinate', () => {
        expect(route.firstLatLngOfFeature(null)).toBeNull();
        expect(route.firstLatLngOfFeature({})).toBeNull();
        expect(route.firstLatLngOfFeature({ geometry: { coordinates: [] } })).toBeNull();
        expect(route.firstLatLngOfFeature({ geometry: { coordinates: [[['x', 'y']]] } })).toBeNull();
    });
});

describe('CityConfigManager.getCitiesByParcelSource', () => {
    it('collects exactly the cities reading the Croatian cadastre', () => {
        const ids = CityConfigManager.getCitiesByParcelSource('oss-wfs').map(c => c.id).sort();
        expect(ids).toEqual(['sibenik', 'split', 'zagreb']);
    });
});

describe('findNearestCity with a filter', () => {
    const croatian = config => config.parcels?.source === 'oss-wfs';

    it('places real coordinates in the right Croatian city', () => {
        // Šibenik cathedral, Split Riva, Zagreb main square.
        expect(CityConfigManager.findNearestCity(43.7359, 15.8890, { filter: croatian }).id).toBe('sibenik');
        expect(CityConfigManager.findNearestCity(43.5081, 16.4402, { filter: croatian }).id).toBe('split');
        expect(CityConfigManager.findNearestCity(45.8131, 15.9775, { filter: croatian }).id).toBe('zagreb');
    });

    it('keeps a Croatian parcel out of a foreign city that happens to be nearer', () => {
        // Vukovar is closer to Novi Sad than Zagreb, but a Croatian parcel must still
        // use a city served by the Croatian cadastral source.
        const unfiltered = CityConfigManager.findNearestCity(45.3511, 18.9946);
        expect(unfiltered.id).toBe('novi_sad');
        const filtered = CityConfigManager.findNearestCity(45.3511, 18.9946, { filter: croatian });
        expect(filtered.id).toBe('zagreb');
    });
});

describe('resolveCroatianCityId — placing an HR parcel from its coordinates', () => {
    let ensureIds;

    beforeEach(() => {
        ensureIds = vi.fn();
        globalThis.CadastralParcelRepository = { ensureIds };
    });

    afterEach(() => {
        delete globalThis.CadastralParcelRepository;
    });

    function stubParcelAt(lng, lat) {
        ensureIds.mockResolvedValue({
            status: 'ready',
            features: [{ geometry: { coordinates: [[[lng, lat]]] } }]
        });
    }

    it('resolves a Šibenik parcel to sibenik, not zagreb', async () => {
        stubParcelAt(15.889585, 43.735019); // real coords of HR-330264-4975/4
        await expect(route.resolveCroatianCityId('HR-330264-4975/4')).resolves.toBe('sibenik');
    });

    it('resolves a Split parcel to split', async () => {
        stubParcelAt(16.4402, 43.5081);
        await expect(route.resolveCroatianCityId('HR-346381-1')).resolves.toBe('split');
    });

    it('still resolves a Zagreb parcel to zagreb', async () => {
        stubParcelAt(16.053835, 45.800510); // real coords of HR-335550-1 (Žitnjak)
        await expect(route.resolveCroatianCityId('HR-335550-1')).resolves.toBe('zagreb');
    });

    it('asks the one cadastral repository for the exact id', async () => {
        stubParcelAt(15.889585, 43.735019);
        await route.resolveCroatianCityId('HR-330264-4975/4');
        expect(ensureIds).toHaveBeenCalledTimes(1);
        expect(ensureIds).toHaveBeenCalledWith(['HR-330264-4975/4']);
    });

    it('falls back to zagreb when the lookup fails, rather than leaving the user nowhere', async () => {
        ensureIds.mockRejectedValueOnce(new Error('HTTP 502'));
        await expect(route.resolveCroatianCityId('HR-330264-4975/4')).resolves.toBe('zagreb');

        ensureIds.mockRejectedValueOnce(new Error('offline'));
        await expect(route.resolveCroatianCityId('HR-330264-4975/4')).resolves.toBe('zagreb');
    });

    it('falls back when the parcel exists but carries no usable geometry', async () => {
        ensureIds.mockResolvedValue({ status: 'ready', features: [] });
        await expect(route.resolveCroatianCityId('HR-330264-4975/4')).resolves.toBe('zagreb');
    });

    it('bounds the repository wait so a wedged transport cannot stall deep-link boot', async () => {
        globalThis.__CB_CITY_LOOKUP_TIMEOUT_MS__ = 50; // real deadline is 30 s; don't idle for it here
        ensureIds.mockReturnValue(new Promise(() => {}));
        try {
            await expect(route.resolveCroatianCityId('HR-330264-4975/4')).resolves.toBe('zagreb');
            expect(ensureIds).toHaveBeenCalledTimes(1);
        } finally {
            delete globalThis.__CB_CITY_LOOKUP_TIMEOUT_MS__;
        }
    });
});

// A national/regional provider is reused without changing its cadastral identity namespace.
describe('shared parcel sources resolve city from geometry', () => {
    let locateIds;
    beforeEach(() => {
        locateIds = vi.fn();
        globalThis.CadastralParcelRepository = { locateIds };
    });
    afterEach(() => {
        delete globalThis.CadastralParcelRepository;
        delete globalThis.__CB_CITY_LOOKUP_TIMEOUT_MS__;
    });
    it.each([
        ['JP-MOJ-2026-27128~sheet1~H000000001', 135.532507321, 34.677750586, 'osaka'],
        ['JP-MOJ-2026-13101~sheet1~H000000001', 139.766899192, 35.696623934, 'tokyo'],
        ['JP-MOJ-2026-23101~sheet1~H000000001', 136.984010139, 35.163716454, 'nagoya'],
        ['FR-PCI-69385000AA0001', 4.8357, 45.764, 'lyon'],
        ['FR-PCI-75105000AD0011', 2.3556, 48.8491, 'paris'],
        ['NL-BRK-11460432670000', 4.4792, 51.9225, 'rotterdam'],
        ['NL-BRK-11460432670000', 4.9, 52.3725, 'amsterdam'],
        ['DE-NRW-05344102100105______', 6.9603, 50.9375, 'cologne'],
        ['DE-NRW-05344102100105______', 7.0123, 51.4556, 'essen'],
        ['DE-NRW-05913000000012345678', 7.466, 51.51494, 'dortmund'],
        ['US-NC-WAKE-1706681938', -78.6416325645578, 35.8609596134079, 'new_hope'],
        ['US-NC-WAKE-1703678831', -78.6382, 35.7796, 'raleigh']
    ])('places %s from exact geometry in %s', async (id, lng, lat, target) => {
        locateIds.mockResolvedValue({ status: 'ready', features: [
            { id, geometry: { type: 'Polygon', coordinates: [[[lng, lat]]] } }
        ] });
        expect(route.parcelIdToCityId(id)).toBeNull();
        await expect(route.resolveCityIdForParcel(id)).resolves.toBe(target);
        expect(locateIds).toHaveBeenCalledTimes(1);
        expect(locateIds.mock.calls[0][0]).toEqual([id]);
        expect(citiesForParcelPrefix(id).map(city => city.id)).toContain(locateIds.mock.calls[0][1].city);
    });
    it.each([
        ['GB-HMLR-BROWSER-v1-123456', -0.127, 51.508, 'london'],
        ['GB-HMLR-BROWSER-v1-654321', -2.243, 53.480, 'manchester']
    ])('routes shared HMLR prefix %s from its parcel coordinates to %s', async (id, lng, lat, target) => {
        const previous = globalThis.CityConfigManager;
        const configured = [
            { id: 'london', center: [51.5074, -0.1278] },
            { id: 'manchester', center: [53.4808, -2.2426] }
        ].map(city => ({ ...city, parcels: { sourceId: 'gb-hmlr-browser-v1', idPrefix: 'GB-HMLR-BROWSER-v1-' } }));
        globalThis.CityConfigManager = {
            getAvailableCities: () => configured,
            findNearestCity: (latitude, longitude, options = {}) => configured
                .filter(city => !options.filter || options.filter(city))
                .sort((a, b) => (a.center[0] - latitude) ** 2 + (a.center[1] - longitude) ** 2
                    - ((b.center[0] - latitude) ** 2 + (b.center[1] - longitude) ** 2))[0] || null
        };
        locateIds.mockResolvedValue({ status: 'ready', features: [
            { id, geometry: { type: 'Polygon', coordinates: [[[lng, lat], [lng + 0.0001, lat],
                [lng + 0.0001, lat + 0.0001], [lng, lat + 0.0001], [lng, lat]]] } }
        ] });
        try {
            expect(route.parcelIdToCityId(id)).toBeNull();
            await expect(route.resolveCityIdForParcel(id)).resolves.toBe(target);
            expect(locateIds).toHaveBeenCalledTimes(1);
            expect(locateIds.mock.calls[0][0]).toEqual([id]);
            expect(configured.map(city => city.id)).toContain(locateIds.mock.calls[0][1].city);
        } finally {
            if (previous === undefined) delete globalThis.CityConfigManager;
            else globalThis.CityConfigManager = previous;
        }
    });
    it('waits through startup viewport queuing for the shared New Hope parcel lookup', async () => {
        vi.useFakeTimers();
        const id = 'US-NC-WAKE-1706681938';
        locateIds.mockImplementation(() => new Promise(resolve => {
            // Nine startup viewport requests use the same provider slots; model the exact lookup
            // finishing after that queue and the source's bounded upstream request timeout.
            setTimeout(() => resolve({ status: 'ready', features: [
                { id, geometry: { type: 'Polygon', coordinates: [[[-78.6416325645578, 35.8609596134079]]] } }
            ] }), 7000);
        }));
        let settled = false;
        try {
            const lookup = route.resolveCityIdForParcel(id).then(city => {
                settled = true;
                return city;
            });
            await vi.advanceTimersByTimeAsync(6100);
            expect(settled).toBe(false);
            await vi.advanceTimersByTimeAsync(900);
            await expect(lookup).resolves.toBe('new_hope');
            expect(locateIds).toHaveBeenCalledTimes(1);
            expect(locateIds.mock.calls[0][0]).toEqual([id]);
            expect(citiesForParcelPrefix(id).map(city => city.id)).toContain(locateIds.mock.calls[0][1].city);
        } finally {
            vi.useRealTimers();
        }
    });
    it.each([
        { status: 'partial', features: [] },
        { status: 'ready', features: [] },
        { status: 'ready', features: [{ id: 'FR-PCI-wrong', geometry: { coordinates: [[[4.8357, 45.764]]] } }] }
    ])('does not guess from incomplete, absent or mismatched evidence', async payload => {
        locateIds.mockResolvedValue(payload);
        await expect(route.resolveCityIdForParcel('FR-PCI-69385000AA0001')).resolves.toBeNull();
    });
    it('keeps an unambiguous provider lookup synchronous and network-free', async () => {
        await expect(route.resolveCityIdForParcel('DE-BE-11000181900016____')).resolves.toBe('berlin');
        expect(locateIds).not.toHaveBeenCalled();
    });
    it('bounds a wedged transport and does not pick the first city on failure', async () => {
        globalThis.__CB_CITY_LOOKUP_TIMEOUT_MS__ = 20;
        locateIds.mockReturnValue(new Promise(() => {}));
        await expect(route.resolveCityIdForParcel('FR-PCI-69385000AA0001')).resolves.toBeNull();
        locateIds.mockRejectedValueOnce(new Error('offline'));
        await expect(route.resolveCityIdForParcel('FR-PCI-69385000AA0001')).resolves.toBeNull();
    });
});

it('does not publish or select shared-source ground when its city cannot be resolved', async () => {
    const previousLocation = globalThis.location;
    const previousGround = globalThis.CadastralParcelRepository;
    const previousStatus = globalThis.updateStatus;
    const previousSelect = globalThis.selectParcel;
    const ensureIds = vi.fn();
    const select = vi.fn();
    const status = vi.fn();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    globalThis.location = { pathname: '', search: '?parcel=FR-PCI-69385000AA0001' };
    globalThis.CadastralParcelRepository = { locateIds: vi.fn(async () => ({ status: 'partial', features: [] })), ensureIds };
    globalThis.selectParcel = select;
    globalThis.updateStatus = status;
    try {
        await route.handleParcelRouteFromUrl();
        expect(status).toHaveBeenCalledWith(expect.stringContaining('could not determine the city'));
        expect(ensureIds).not.toHaveBeenCalled();
        expect(select).not.toHaveBeenCalled();
    } finally {
        globalThis.location = previousLocation;
        globalThis.CadastralParcelRepository = previousGround;
        globalThis.updateStatus = previousStatus;
        globalThis.selectParcel = previousSelect;
        error.mockRestore();
    }
});

// A parcel some design made (`<cadastral id>#design-<cid>-<n>`) is in no register. Its link asked the
// register for that id, got "Parcel not found" and offered other ground for the whole city.
describe('a link to a parcel a design made', () => {
    const CADASTRAL = 'HR-335550-1791/69';
    const FORMED = `${CADASTRAL}#design-bafkreiexample-3`;
    const NAMES = ['location', 'CadastralParcelRepository', 'LiveParcelFabric', 'ParcelPresenter', 'selectParcel', 'updateStatus', 'ParcelGroundFallback'];

    async function open({ live, address = FORMED, origin }) {
        const previous = Object.fromEntries(NAMES.map(name => [name, globalThis[name]]));
        const ensureIds = vi.fn(async () => ({ status: 'ready', features: [{ geometry: { coordinates: [[[16.0113, 45.7862]]] } }] }));
        const seen = { ensureIds, select: vi.fn(), status: vi.fn(), fallback: vi.fn() };
        const layer = {};
        const city = vi.spyOn(CityConfigManager, 'getCurrentCityId').mockReturnValue('zagreb');
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        Object.assign(globalThis, {
            location: { pathname: '', search: '' },
            CadastralParcelRepository: { ensureIds },
            LiveParcelFabric: { get: () => null, cadastreIdsForParcelIds: () => origin ? [origin] : [] },
            ParcelPresenter: { getLayer: id => (live && id === address ? layer : null), resolveLiveLayers: () => [], getIdForLayer: () => address },
            selectParcel: seen.select, updateStatus: seen.status,
            ParcelGroundFallback: { onGroundUnavailable: seen.fallback }
        });
        try {
            await route.handleParcelRouteFromUrl(address, 'actions');
        } finally {
            NAMES.forEach(name => { if (previous[name] === undefined) delete globalThis[name]; else globalThis[name] = previous[name]; });
            [city, error, log].forEach(spy => spy.mockRestore());
        }
        return seen;
    }

    it('asks the register for the cadastral parcel and opens the live parcel the design made', async () => {
        const seen = await open({ live: true });
        expect(seen.ensureIds.mock.calls.length).toBeGreaterThan(0);
        seen.ensureIds.mock.calls.forEach(call => expect(call[0]).toEqual([CADASTRAL]));
        expect(seen.select).toHaveBeenCalledWith(FORMED);
        expect(seen.fallback).not.toHaveBeenCalled();
        expect(seen.status).not.toHaveBeenCalled();
    });

    it.each([
        [`${FORMED}#design-next-1`, undefined, CADASTRAL],
        [`${CADASTRAL}#source`, undefined, `${CADASTRAL}#source`],
        [FORMED, 'HR-335550-1908/1', 'HR-335550-1908/1']
    ])('keeps the selection for %s while looking up its explicit source or cold address', async (address, origin, expected) => {
        const seen = await open({ live: true, address, origin });
        expect(seen.ensureIds.mock.calls.map(call => call[0])).toContainEqual([expected]);
        expect(seen.select).toHaveBeenCalledWith(address);
    });

    it('asks for the view its link names, and selects only once that view has arrived', async () => {
        let finish;
        const order = [];
        globalThis.enterRequested3DFromUrl = () => { order.push('enter'); };
        globalThis.whenMapModeSettled = () => { order.push('wait'); return new Promise(resolve => { finish = resolve; }); };
        try {
            const opening = open({ live: true });
            await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
            const seen = await Promise.race([opening, new Promise(resolve => setTimeout(resolve, 20))]);
            expect(seen).toBeUndefined();
            finish();
            expect((await opening).select).toHaveBeenCalledWith(FORMED);
            expect(order).toEqual(['enter', 'wait']);
        } finally { delete globalThis.whenMapModeSettled; delete globalThis.enterRequested3DFromUrl; }
    });

    it('says the design is not applied, and offers no other ground, when the parcel is not live', async () => {
        const seen = await open({ live: false });
        expect(seen.select).not.toHaveBeenCalled();
        expect(seen.fallback).not.toHaveBeenCalled();
        expect(seen.status).toHaveBeenCalledWith(expect.stringContaining('not applied here'));
    });
});

// The route runs once the app has booted, after window `load`. By then the selection address may
// have written the reader's own pick into the live address; only the address the page was opened
// with names a link arrival.
describe('the parcel route reads the address the page was opened with', () => {
    const source = require('node:fs').readFileSync(require.resolve('../../frontend/js/parcels/route.js'), 'utf8');
    async function boot(openedSearch, laterSearch) {
        let booted;
        const window = {
            location: { pathname: '/', search: openedSearch },
            whenAppBooted: () => new Promise(resolve => { booted = resolve; }),
            updateStatus: vi.fn(), console: { ...console, error: () => {}, warn: () => {}, log: () => {} }
        };
        require('node:vm').runInNewContext(source, { window, console: window.console, URLSearchParams, decodeURIComponent });
        window.location.search = laterSearch;   // the reader picks a parcel before the page has loaded
        booted();
        await new Promise(resolve => setImmediate(resolve));
        return window.updateStatus;
    }
    it('does not reopen a parcel the reader picked after opening the page', async () => {
        expect(await boot('?city=zagreb', '?city=zagreb&parcel=HR-1-PICKED')).not.toHaveBeenCalled();
    });
    it('opens the parcel the link named, whatever is picked meanwhile', async () => {
        const status = await boot('?parcel=HR-1-LINKED', '?parcel=HR-1-PICKED');
        // No city configuration in this bare page: the route reports which parcel it tried to open.
        expect(status).toHaveBeenCalledOnce();
        expect(status.mock.calls[0][0]).toContain('HR-1-LINKED');
    });
});
