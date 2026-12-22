// Shared coordinate reference system registry for city-model import and GIS file exports
// (GeoJSON and CityJSON). Holds proj4 definitions for national/regional grids plus WGS 84 and
// ETRS89 UTM zones, and resolves the local projected systems offered for any location on Earth.
// Pure: no DOM, no network.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.ExportCrs = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    // Known horizontal CRS definitions; UTM zones (WGS 84 326zz/327zz, ETRS89 258zz) derive by code.
    // zToMetres converts heights stated in non-metre units (such as US survey feet).
    const CRS = {
        3765: { name: 'HTRS96 / Croatia TM', definition: '+proj=tmerc +lat_0=0 +lon_0=16.5 +k=0.9999 +x_0=500000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs' },
        3794: { name: 'Slovenia 1996 / Slovene National Grid', definition: '+proj=tmerc +lat_0=0 +lon_0=15 +k=0.9999 +x_0=500000 +y_0=-5000000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs' },
        31254: { name: 'MGI / Austria GK West', definition: '+proj=tmerc +lat_0=0 +lon_0=10.33333333333333 +k=1 +x_0=0 +y_0=-5000000 +ellps=bessel +towgs84=577.326,90.129,463.919,5.137,1.474,5.297,2.4232 +units=m +no_defs' },
        31255: { name: 'MGI / Austria GK Central', definition: '+proj=tmerc +lat_0=0 +lon_0=13.33333333333333 +k=1 +x_0=0 +y_0=-5000000 +ellps=bessel +towgs84=577.326,90.129,463.919,5.137,1.474,5.297,2.4232 +units=m +no_defs' },
        31256: { name: 'MGI / Austria GK East', definition: '+proj=tmerc +lat_0=0 +lon_0=16.33333333333333 +k=1 +x_0=0 +y_0=-5000000 +ellps=bessel +towgs84=577.326,90.129,463.919,5.137,1.474,5.297,2.4232 +units=m +no_defs' },
        28992: { name: 'Amersfoort / RD New', definition: '+proj=sterea +lat_0=52.15616055555555 +lon_0=5.38763888888889 +k=0.9999079 +x_0=155000 +y_0=463000 +ellps=bessel +towgs84=565.417,50.3319,465.552,-0.398957,0.343988,-1.8774,4.0725 +units=m +no_defs' },
        27700: { name: 'OSGB36 / British National Grid', definition: '+proj=tmerc +lat_0=49 +lon_0=-2 +k=0.9996012717 +x_0=400000 +y_0=-100000 +ellps=airy +towgs84=446.448,-125.157,542.06,0.15,0.247,0.842,-20.489 +units=m +no_defs' },
        3879: { name: 'ETRS89 / GK25FIN', definition: '+proj=tmerc +lat_0=0 +lon_0=25 +k=1 +x_0=25500000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs' },
        2056: { name: 'CH1903+ / LV95', definition: '+proj=somerc +lat_0=46.95240555555556 +lon_0=7.43958333333333 +k_0=1 +x_0=2600000 +y_0=1200000 +ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs' },
        2154: { name: 'RGF93 / Lambert-93', definition: '+proj=lcc +lat_0=46.5 +lon_0=3 +lat_1=49 +lat_2=44 +x_0=700000 +y_0=6600000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs' },
        31370: { name: 'BD72 / Belgian Lambert 72', definition: '+proj=lcc +lat_0=90 +lon_0=4.36748666666667 +lat_1=51.1666672333333 +lat_2=49.8333339 +x_0=150000.013 +y_0=5400088.438 +ellps=intl +towgs84=-106.8686,52.2978,-103.7239,0.3366,-0.457,1.8422,-1.2747 +units=m +no_defs' },
        2180: { name: 'ETRF2000-PL / CS92', definition: '+proj=tmerc +lat_0=0 +lon_0=19 +k=0.9993 +x_0=500000 +y_0=-5300000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs' },
        2193: { name: 'NZGD2000 / NZTM2000', definition: '+proj=tmerc +lat_0=0 +lon_0=173 +k=0.9996 +x_0=1600000 +y_0=10000000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs' },
        2263: { name: 'NAD83 / New York Long Island (ftUS)', definition: '+proj=lcc +lat_0=40.1666666666667 +lon_0=-74 +lat_1=41.0333333333333 +lat_2=40.6666666666667 +x_0=300000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=us-ft +no_defs', zToMetres: 0.3048006096012192 },
        4326: { name: 'WGS 84', definition: '+proj=longlat +datum=WGS84 +no_defs' }
    };

    // Compound systems name their horizontal part: 7415 is 28992 + NAP heights.
    const COMPOUND = { 7415: 28992 };

    // National/regional projected systems offered for locations inside their geographic extent.
    const REGIONAL = [
        { code: 3765, countries: ['HR'], bbox: [13.3, 42.3, 19.5, 46.6] },
        { code: 3794, countries: ['SI'], bbox: [13.35, 45.4, 16.65, 46.9] },
        { code: 31254, countries: ['AT'], bbox: [9.5, 46.3, 11.833333, 47.8] },
        { code: 31255, countries: ['AT'], bbox: [11.833333, 46.3, 14.833333, 49.05] },
        { code: 31256, countries: ['AT'], bbox: [14.833333, 46.5, 17.2, 49.05] },
        { code: 28992, countries: ['NL'], bbox: [3.2, 50.7, 7.3, 53.7] },
        { code: 27700, countries: ['GB'], bbox: [-7.6, 49.8, 1.8, 60.9] },
        { code: 2056, countries: ['CH'], bbox: [5.9, 45.8, 10.6, 47.9] },
        { code: 2154, countries: ['FR'], bbox: [-5.2, 41.3, 9.7, 51.2] },
        { code: 31370, countries: ['BE'], bbox: [2.5, 49.4, 6.5, 51.6] },
        { code: 3879, countries: ['FI'], bbox: [24.5, 59.9, 25.5, 60.5] },
        { code: 2180, countries: ['PL'], bbox: [14.1, 49.0, 24.2, 54.9] },
        { code: 2193, countries: ['NZ'], bbox: [166.0, -47.5, 179.0, -34.0] },
        { code: 2263, countries: ['US'], bbox: [-74.3, 40.45, -71.8, 41.35] }
    ];

    const EUROPE_BBOX = [-11, 34, 35, 72];

    const inBox = (lng, lat, [west, south, east, north]) => lng >= west && lng <= east && lat >= south && lat <= north;

    function utmZone(lng) {
        return Math.max(1, Math.min(60, Math.floor((lng + 180) / 6) + 1));
    }

    // The WGS 84 UTM zone (EPSG 326zz north, 327zz south) of a longitude/latitude.
    function utmCode(lng, lat) {
        return (lat >= 0 ? 32600 : 32700) + utmZone(lng);
    }

    // The ETRS89 UTM zone (EPSG 258zz) for a European longitude.
    function etrs89UtmCode(lng) {
        return 25800 + utmZone(lng);
    }

    function crsDefinition(code, customDefinition = null) {
        const numeric = Number(code);
        if (!Number.isInteger(numeric) || numeric <= 0) return null;
        const n = COMPOUND[numeric] || numeric;
        if (CRS[n]) return { code: n, name: CRS[n].name, definition: CRS[n].definition, zToMetres: CRS[n].zToMetres || 1 };
        const zone = n % 100;
        if (zone >= 1 && zone <= 60) {
            if (n - zone === 32600) return { code: n, name: `WGS 84 / UTM zone ${zone}N`, definition: `+proj=utm +zone=${zone} +datum=WGS84 +units=m +no_defs`, zToMetres: 1 };
            if (n - zone === 32700) return { code: n, name: `WGS 84 / UTM zone ${zone}S`, definition: `+proj=utm +zone=${zone} +south +datum=WGS84 +units=m +no_defs`, zToMetres: 1 };
            if (n - zone === 25800) return { code: n, name: `ETRS89 / UTM zone ${zone}N`, definition: `+proj=utm +zone=${zone} +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs`, zToMetres: 1 };
        }
        if (typeof customDefinition === 'string' && customDefinition.trim()) {
            const definition = customDefinition.trim();
            const zToMetres = /\+units=us-ft\b/.test(definition) ? 0.3048006096012192
                : /\+units=ft\b/.test(definition) ? 0.3048 : 1;
            return { code: n, name: `EPSG:${n}`, definition, zToMetres };
        }
        return null;
    }

    // The EPSG codes a CRS name lists ("EPSG:25832", "urn:ogc:def:crs,crs:EPSG::31256,crs:EPSG::5778",
    // "https://www.opengis.net/def/crs/EPSG/0/7415"), horizontal first as written.
    function epsgCodes(name) {
        return String(name || '').match(/EPSG(?::+|\/0\/|::?)(\d{4,5})/gi)?.map(part => Number(part.match(/(\d{4,5})$/)[1])) || [];
    }

    function crsOf(name) {
        const codes = epsgCodes(name);
        for (const code of codes) {
            const known = crsDefinition(code);
            if (known) return known;
        }
        throw Object.assign(new Error(codes.length
            ? `The file's coordinate system (EPSG:${codes.join(' + EPSG:')}) is not one we can read yet.`
            : 'The file does not say which coordinate system it uses.'), { code: 'unsupported-crs', codes });
    }

    // Resolve an explicit CRS input (integer code, "EPSG:3765", OGC URI, or { code, definition?, name?, zToMetres? }).
    function resolve(input) {
        if (input == null) return null;
        if (typeof input === 'number') {
            const known = crsDefinition(input);
            if (!known) throw Object.assign(new Error(`Unsupported coordinate system (EPSG:${input}).`), { code: 'unsupported-crs', codes: [input] });
            return known;
        }
        if (typeof input === 'string') {
            const numeric = /^\d{4,5}$/.test(input.trim()) ? Number(input.trim()) : null;
            return numeric ? resolve(numeric) : crsOf(input);
        }
        if (typeof input === 'object') {
            const code = typeof input.code === 'number' ? input.code : epsgCodes(input.code)[0];
            const known = crsDefinition(code, input.definition);
            if (!known) throw Object.assign(new Error(`Unsupported coordinate system (${input.code ?? 'unknown'}).`), { code: 'unsupported-crs', codes: code ? [code] : [] });
            return { ...known, ...(input.name ? { name: input.name } : {}), ...(Number.isFinite(input.zToMetres) ? { zToMetres: input.zToMetres } : {}) };
        }
        throw Object.assign(new Error('Unsupported coordinate system.'), { code: 'unsupported-crs', codes: [] });
    }

    // Extract a two-letter country code from a city configuration (`countryCode` or `currency.locale`).
    function countryCodeOf(cityConfig) {
        if (!cityConfig || typeof cityConfig !== 'object') return null;
        if (typeof cityConfig.countryCode === 'string' && /^[A-Za-z]{2}$/.test(cityConfig.countryCode.trim())) {
            return cityConfig.countryCode.trim().toUpperCase();
        }
        const region = String(cityConfig.currency?.locale || '').split(/[-_]/)[1] || '';
        return /^[A-Za-z]{2}$/.test(region) ? region.toUpperCase() : null;
    }

    // Average geographic [lng, lat] across authored geometries in design records, falling back to view.at.
    function centroidOfRecords(records, view = null) {
        let lngSum = 0, latSum = 0, count = 0;
        const visitCoords = node => {
            if (!Array.isArray(node)) return;
            if (typeof node[0] === 'number' && typeof node[1] === 'number') {
                if (Number.isFinite(node[0]) && Number.isFinite(node[1]) && Math.abs(node[0]) <= 180 && Math.abs(node[1]) <= 90) {
                    lngSum += node[0]; latSum += node[1]; count++;
                }
                return;
            }
            for (const child of node) visitCoords(child);
        };
        const visitGeometry = value => {
            if (!value || typeof value !== 'object') return;
            if (value.type === 'Feature') { visitGeometry(value.geometry); return; }
            if (value.type === 'FeatureCollection') { (value.features || []).forEach(visitGeometry); return; }
            if (value.type === 'GeometryCollection') { (value.geometries || []).forEach(visitGeometry); return; }
            if (Array.isArray(value.coordinates)) visitCoords(value.coordinates);
        };
        for (const record of Array.isArray(records) ? records : []) {
            if (!record || typeof record !== 'object') continue;
            visitGeometry(record.site);
            visitGeometry(record.geometry);
            (record.geometry?.buildings || []).forEach(visitGeometry);
            visitGeometry(record.geometry?.surroundings?.polygon);
            visitGeometry(record.roadProposal?.definition?.polygon);
            visitGeometry(record.structureProposal?.geometry);
            (record.parcelLayout?.plots || []).forEach(plot => visitGeometry(plot?.geometry));
        }
        if (count > 0) return [lngSum / count, latSum / count];
        const parts = String(view?.at || '').split(',').map(Number);
        if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1]) && Math.abs(parts[0]) <= 90 && Math.abs(parts[1]) <= 180) {
            return [parts[1], parts[0]];
        }
        return null;
    }

    // Projected export CRS options for a location on Earth, ordered local/national first, then
    // regional (ETRS89 UTM in Europe) and global (WGS 84 UTM). Pure and location-driven.
    function optionsFor({ lng, lat, countryCode = null, datasetCrs = null, datasetDefinition = null } = {}) {
        const seen = new Set();
        const out = [];
        const add = descriptor => {
            if (!descriptor || descriptor.code === 4326 || seen.has(descriptor.code)) return;
            seen.add(descriptor.code);
            out.push({ ...descriptor, label: descriptor.name === `EPSG:${descriptor.code}`
                ? `EPSG:${descriptor.code}` : `EPSG:${descriptor.code} — ${descriptor.name}` });
        };

        // 1. Explicit projected dataset CRS from the city configuration (e.g. EPSG:3765, EPSG:3794).
        if (datasetCrs) {
            const codes = epsgCodes(datasetCrs);
            const code = codes[0] || (Number.isInteger(Number(datasetCrs)) ? Number(datasetCrs) : null);
            if (code && code !== 4326) add(crsDefinition(code, datasetDefinition));
        }

        const hasPoint = Number.isFinite(lng) && Number.isFinite(lat);
        const country = typeof countryCode === 'string' && /^[A-Za-z]{2}$/.test(countryCode.trim())
            ? countryCode.trim().toUpperCase() : null;

        // 2. National/regional grids covering this location.
        if (hasPoint) {
            const matches = REGIONAL.filter(entry => inBox(lng, lat, entry.bbox) && (!country || entry.countries.includes(country)));
            matches.forEach(entry => add(crsDefinition(entry.code)));
            // 3. ETRS89 UTM for European locations (standard across INSPIRE and many national agencies).
            if (inBox(lng, lat, EUROPE_BBOX)) add(crsDefinition(etrs89UtmCode(lng)));
            // 4. WGS 84 UTM everywhere on Earth.
            add(crsDefinition(utmCode(lng, lat)));
        }

        return out;
    }

    function formatLabel(descriptor) {
        return descriptor.name === `EPSG:${descriptor.code}`
            ? `EPSG:${descriptor.code}` : `EPSG:${descriptor.code} — ${descriptor.name}`;
    }

    return Object.freeze({
        crsDefinition, epsgCodes, crsOf, resolve, utmCode, etrs89UtmCode,
        countryCodeOf, centroidOfRecords, optionsFor, formatLabel
    });
});
