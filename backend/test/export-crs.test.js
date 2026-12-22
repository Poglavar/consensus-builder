// Shared coordinate reference system registry (frontend/js/export-crs.js): national/regional
// projected grids and UTM zones are derived from a plan's location and optional city metadata,
// so Zagreb (EPSG:3765) and every other city use the same generalized resolution path.
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import proj4 from 'proj4';

const require = createRequire(import.meta.url);
const ExportCrs = require('../../frontend/js/export-crs.js');

describe('ExportCrs location-based options', () => {
    it('offers HTRS96 / Croatia TM (EPSG:3765) first for Zagreb and Split, plus ETRS89 UTM and WGS 84 UTM', () => {
        const zagreb = ExportCrs.optionsFor({ lng: 15.9788, lat: 45.8045, countryCode: 'HR', datasetCrs: 'EPSG:3765' });
        expect(zagreb.map(o => o.code)).toEqual([3765, 25833, 32633]);
        expect(zagreb[0].label).toBe('EPSG:3765 — HTRS96 / Croatia TM');

        // Without countryCode (e.g. Explore mode in Croatia), bbox still includes HTRS96/TM.
        const exploreCroatia = ExportCrs.optionsFor({ lng: 16.44, lat: 43.51 });
        expect(exploreCroatia.map(o => o.code)).toContain(3765);
        expect(exploreCroatia.map(o => o.code)).toContain(32633);
    });

    it('offers national grids for other cities worldwide without city-specific hardcoding', () => {
        expect(ExportCrs.optionsFor({ lng: 14.506, lat: 46.051, countryCode: 'SI', datasetCrs: 'EPSG:3794' }).map(o => o.code))
            .toEqual([3794, 25833, 32633]);
        expect(ExportCrs.optionsFor({ lng: -0.1276, lat: 51.5074, countryCode: 'GB' }).map(o => o.code))
            .toEqual([27700, 25830, 32630]);
        expect(ExportCrs.optionsFor({ lng: 4.9041, lat: 52.3676, countryCode: 'NL' }).map(o => o.code))
            .toEqual([28992, 25831, 32631]);
        expect(ExportCrs.optionsFor({ lng: 16.3738, lat: 48.2082, countryCode: 'AT' }).map(o => o.code))
            .toEqual([31256, 25833, 32633]);
        expect(ExportCrs.optionsFor({ lng: 2.3522, lat: 48.8566, countryCode: 'FR' }).map(o => o.code))
            .toEqual([2154, 25831, 32631]);
        expect(ExportCrs.optionsFor({ lng: 13.405, lat: 52.52, countryCode: 'DE' }).map(o => o.code))
            .toEqual([25833, 32633]);
        expect(ExportCrs.optionsFor({ lng: -74.006, lat: 40.7128, countryCode: 'US' }).map(o => o.code))
            .toEqual([2263, 32618]);
        expect(ExportCrs.optionsFor({ lng: 174.7633, lat: -36.8485, countryCode: 'NZ' }).map(o => o.code))
            .toEqual([2193, 32760]);
        expect(ExportCrs.optionsFor({ lng: 76.9286, lat: 43.2567, countryCode: 'KZ' }).map(o => o.code))
            .toEqual([32643]);
    });

    it('supports a custom city datasetCrs definition not in the built-in table', () => {
        const opts = ExportCrs.optionsFor({
            lng: 15.98, lat: 45.80, countryCode: 'ZZ',
            datasetCrs: 'EPSG:3035',
            datasetDefinition: '+proj=laea +lat_0=52 +lon_0=10 +x_0=4321000 +y_0=3210000 +ellps=GRS80 +units=m +no_defs'
        });
        expect(opts[0]).toMatchObject({ code: 3035, label: 'EPSG:3035' });
    });

    it('computes accurate round-trip coordinates across national grids', () => {
        const cases = [
            [3765, [15.978786, 45.804503], [459460, 5074070], 1000],
            [3794, [14.506, 46.051], [461800, 100950], 1000],
            [27700, [-0.1276, 51.5074], [530000, 180400], 1000],
            [2180, [21.0122, 52.2297], [637500, 486200], 2000],
            [2193, [174.7633, -36.8485], [1757200, 5920300], 2000]
        ];
        for (const [code, [lng, lat], [expX, expY], tol] of cases) {
            const def = ExportCrs.crsDefinition(code);
            const [x, y] = proj4('EPSG:4326', def.definition).forward([lng, lat]);
            expect(Math.abs(x - expX)).toBeLessThan(tol);
            expect(Math.abs(y - expY)).toBeLessThan(tol);
            const [backLng, backLat] = proj4(def.definition, 'EPSG:4326').forward([x, y]);
            expect(backLng).toBeCloseTo(lng, 6);
            expect(backLat).toBeCloseTo(lat, 6);
        }
    });

    it('extracts country code from countryCode or currency.locale and centroid from records or view', () => {
        expect(ExportCrs.countryCodeOf({ countryCode: 'hr' })).toBe('HR');
        expect(ExportCrs.countryCodeOf({ currency: { locale: 'en-GB' } })).toBe('GB');
        expect(ExportCrs.countryCodeOf({})).toBeNull();
        const [cLng, cLat] = ExportCrs.centroidOfRecords([{ site: { type: 'Polygon', coordinates: [[[16, 45], [16.2, 45], [16.2, 45.2], [16, 45.2], [16, 45]]] } }]);
        expect(cLng).toBeCloseTo(16.08, 6);
        expect(cLat).toBeCloseTo(45.08, 6);
        expect(ExportCrs.centroidOfRecords([], { at: '45.8,15.98,17' })).toEqual([15.98, 45.8]);
    });
});
