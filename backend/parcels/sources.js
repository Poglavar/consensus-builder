import { createMapGuideParcelSource } from './mapguide-selectfeatures-source.js';
import { createSanJuanDgcSource } from './sanjuan-dgc-source.js';
import { createBhuvanTgCadSource } from './bhuvan-tg-cad-source.js';
import { createSakaryaSbbSource } from './sakarya-sbb-source.js';
import { createGeopixelSource } from './geopixel-source.js';
import { createArcgisHubParcelSource } from './arcgis-hub-source.js';
import { createFlatgeobufRangeParcelSource } from './flatgeobuf-range-source.js';
import { createHuaibeiParcelSource } from './huaibei-source.js';
import { createGeogeoEmapSource } from './geogeo-emap-source.js';
import { createChanghuaParcelSource } from './changhua-source.js';
import { createTatarstanCadastreSource } from './tatarstan-cadastre-source.js';
import { createReestr54Source } from './reestr54-source.js';
import { createRuCadastralReportSource } from './ru-cadastral-report-source.js';
import { createNetgisParcelSource } from './netgis-runxml-source.js';
import { createMersinParcelSource } from './mersin-eimar-source.js';
import { createDiyarbakirParcelSource } from './diyarbakir-eimar-source.js';
import { createSisgranWmsSource } from './sisgran-wms-source.js';
import { createTijuanaImplanSource } from './tijuana-implan-source.js';
import { createToscanaCatastoSource } from './toscana-catasto-source.js';
import { createCorrientesWmsSource } from './corrientes-wms-source.js';
import { createKadastrParcelSource } from './ua-kadastr-source.js';
import { createShapefileRangeParcelSource } from './shapefile-range-source.js';
import { createKartverketParcelSource } from './kartverket-source.js';
import { createInterpiSigefParcelSource } from './interpi-sigef-source.js';
import { createGlisParcelSource } from './pk-glis-source.js';
import { createSantosLotesSource } from './santos-lotes-source.js';
import { createHuainanMapshineParcelSource } from './huainan-mapshine-source.js';
import { createGeojsonRangeParcelSource } from './geojson-range-source.js';
import { createDncSnigParcelSource } from './uy-dnc-snig-source.js';
import { createCadgisParcelSource } from './be-cadgis-source.js';
import { createGwangjuJijukParcelSource } from './gwangju-jijuk-source.js';
import { createCheongjuMapmoaParcelSource } from './cheongju-mapmoa-source.js';
import { createKmlKmzParcelSource } from './kml-kmz-source.js';
import { createAsigWmsKmlParcelSource } from './asig-wms-kml-source.js';
import { createMojMapXmlParcelSource } from './moj-mapxml-source.js';
// Resolves executable parcel descriptors and adapters for routes and authoritative proposal binding.
import { readFileSync } from 'node:fs';
import { createSupermapParcelSource } from './supermap-source.js';
import { createArcgisParcelSource } from './arcgis-source.js';
import { createDdaParcelSource } from './dda-source.js';
import { createWfsParcelSource } from './wfs-source.js';
import { createDguParcelSource } from './dgu-source.js';
import { createShenzhenLandCertainSource } from './shenzhen-source.js';
import { createSocrataParcelSource } from './socrata-source.js';
import { createOpendatasoftParcelSource } from './opendatasoft-source.js';
import { createOgcApiParcelSource } from './ogc-api-source.js';
import { createGeojsonSnapshotParcelSource } from './geojson-snapshot-source.js';
import { createArcgisWebmapParcelSource } from './arcgis-webmap-source.js';
import { officialArchiveFetch, createGmlSnapshotParcelSource } from './gml-snapshot-source.js';
import { createShapefileSnapshotParcelSource } from './shapefile-snapshot-source.js';
import { createCatastroWfsParcelSource } from './catastro-wfs-source.js';
import { createDlrsSheetParcelSource } from './dlrs-sheet-source.js';
import { createBhumiNakshaParcelSource } from './bd-bhumi-naksha-source.js';
import { createKeralaParcelSource } from './kerala-source.js';
import { createUgnlisParcelSource } from './ugnlis-source.js';
import { createNairobiOutlineSource } from './nairobi-outline-source.js';
import { createKazakhstanPkkSource } from './kazakhstan-pkk-source.js';
import { createRomaQgisWmsSource } from './roma-qgis-wms-source.js';
import { createGisarWmsParcelSource } from './kg-gisar-wms-source.js';
import { createMsdaPointSource } from './msda-point-source.js';
import { createKgeopPointSource } from './kgeop-point-source.js';
import { createOenyParcelSource } from './hu-oeny-source.js';
import { createTkgmPointSource } from './tkgm-point-source.js';
import { createUldkPointSource } from './pl-uldk-point-source.js';
import { createBevTileParcelSource } from './bev-tile-source.js';
import { createVectorTileParcelSource } from './vector-tile-source.js';
import { createHamburgAlkisParcelSource } from './hamburg-alkis-source.js';
import { createFrankfurtWfsParcelSource } from './frankfurt-wfs-source.js';
import { createGmlWfsParcelSource } from './gml-wfs-source.js';
import { createSofiaParcelSource } from './sofia-isofmap-source.js';
import { createSaltilloVisorSource } from './saltillo-visor-source.js';
import { createPulsePublicParcelSource } from './pulse-public-source.js';
import { createBfDgiParcelSource } from './bf-dgi-source.js';
import { createDivoEcommunesSource } from './divo-ecommunes-source.js';
import { createTaichungParcelSource } from './taichung-source.js';
import { createHttpsJsonFetch } from './https-json-fetch.js';
import { isGuangxiParcelSource, fetchGuangxiParcel } from './cn-gx-tianditu-fetch.js';
import { isMylandWfsSource, fetchMylandWfs } from './myland-wfs-fetch.js';
import { HttpError } from '../utils/helpers.js';
import { decodeCustomSource } from './custom-source-config.js';
import { createPublicSourceFetch } from './public-source-fetch.js';
import { withSourceCooldown, withSourceConcurrency, withSourceControls } from './source-controls.js';

export { withSourceCooldown, withSourceConcurrency } from './source-controls.js';

export const parcelSourceCatalog = JSON.parse(readFileSync(new URL('./source-catalog.json', import.meta.url), 'utf8'));
const certificateFetches = new Map();
const customFetch = createPublicSourceFetch();
const runtimeSources = new Map();
export function clearParcelSourceRuntimeCache() { runtimeSources.clear(); }

function validateCityMetrics(descriptor) {
    const metrics = descriptor.metricSridByCity;
    if (metrics === undefined) return;
    if (!metrics || typeof metrics !== 'object' || Array.isArray(metrics)
        || !Array.isArray(descriptor.cityIds)
        || Object.keys(metrics).length !== descriptor.cityIds.length
        || descriptor.cityIds.some(city => !Object.hasOwn(metrics, city))
        || Object.values(metrics).some(srid => !Number.isSafeInteger(srid) || srid <= 0)) {
        throw new Error('Invalid parcel source city metric projections.');
    }
}

export function createParcelSource(descriptor, options = {}) {
    if (descriptor.id?.startsWith('custom.')) {
        descriptor = decodeCustomSource(descriptor.id);
        options = { ...options, fetchImpl: options.fetchImpl || customFetch };
    }
    validateCityMetrics(descriptor);
    if (isGuangxiParcelSource(descriptor)) {
        const fetchImpl = options.fetchImpl || globalThis.fetch;
        options = { ...options, fetchImpl: (url, init) => fetchGuangxiParcel(url, init, { fetchImpl }) };
    }
    if (isMylandWfsSource(descriptor)) {
        const fetchImpl = options.fetchImpl || globalThis.fetch;
        options = { ...options, fetchImpl: (url, init) => fetchMylandWfs(url, init, { fetchImpl }) };
    }
    if (descriptor.adapter === 'sakarya-sbb-bounded') return createSakaryaSbbSource(descriptor, options);
    if (descriptor.adapter === 'tatarstan-cadastre-bounded') return createTatarstanCadastreSource(descriptor, options);
    if (descriptor.adapter === 'reestr54-bounded') return createReestr54Source(descriptor, options);
    const factory = { 'sanjuan-dgc': createSanJuanDgcSource, 'huaibei-cadastre': createHuaibeiParcelSource, 'geogeo-emap': createGeogeoEmapSource, 'changhua-urbangis': createChanghuaParcelSource, 'ru-cadastral-report': createRuCadastralReportSource, 'pk-glis': createGlisParcelSource, 'huainan-mapshine': createHuainanMapshineParcelSource, 'uy-dnc-snig': createDncSnigParcelSource, 'kg-gisar-wms': createGisarWmsParcelSource, 'be-cadgis': createCadgisParcelSource, 'cheongju-mapmoa': createCheongjuMapmoaParcelSource, 'gwangju-jijuk': createGwangjuJijukParcelSource, 'supermap-map': createSupermapParcelSource, 'dda-public-plots': createDdaParcelSource, 'shenzhen-land-certain': (_descriptor, opts) => createShenzhenLandCertainSource(opts), 'dgu-wfs': createDguParcelSource, arcgis: createArcgisParcelSource, wfs: createWfsParcelSource, 'ogc-api': createOgcApiParcelSource,
        'flatgeobuf-range': createFlatgeobufRangeParcelSource,
        'netgis-runxml': createNetgisParcelSource,
        'mersin-eimar': createMersinParcelSource,
        'bhuvan-tg-cad': createBhuvanTgCadSource, 'sisgran-wms': createSisgranWmsSource,
        'tijuana-implan-wms': createTijuanaImplanSource,
        'toscana-catasto': createToscanaCatastoSource,
        'corrientes-wms': createCorrientesWmsSource,
        'ua-kadastr-landuse': createKadastrParcelSource,
        'kartverket-eiendom': createKartverketParcelSource,
        'arcgis-webmap': createArcgisWebmapParcelSource,
        'santos-lotes': createSantosLotesSource,
        'interpi-sigef': createInterpiSigefParcelSource,
    'geojson-range': createGeojsonRangeParcelSource,
    'shapefile-range': createShapefileRangeParcelSource,
        'kml-kmz': createKmlKmzParcelSource,
        'asig-wms-kml': createAsigWmsKmlParcelSource,
        'geojson-snapshot': (source, opts) => source.snapshotFormat === 'shapefile-zip'
            ? createShapefileSnapshotParcelSource(source, opts) : createGeojsonSnapshotParcelSource(source, opts),
        'shapefile-snapshot': createShapefileSnapshotParcelSource, 'shapefile-zip': createShapefileSnapshotParcelSource,
        'moj-mapxml': createMojMapXmlParcelSource, 'gml-snapshot': createGmlSnapshotParcelSource,
        'hmlr-browser': (source, opts) => {
            let adapter;
            const get = () => adapter ||= (async () => {
                const featureStore = opts.featureStore || (await import('./node-hmlr-feature-store.js'))
                    .getSharedNodeHmlrFeatureStore(source.manifestUrl, source.snapshotId);
                const module = await import('./hmlr-browser-source.js');
                return module.createHmlrBrowserParcelSource(source, { ...opts, featureStore,
                    fetchImpl: (url, options) => new URL(url).hostname === 'use-land-property-data.service.gov.uk'
                        ? officialArchiveFetch(url, options) : (opts.fetchImpl || globalThis.fetch)(url, options) });
            })();
            return Object.fromEntries(['queryBounds', 'queryIds', 'queryGeometry'].map(method => [method, async (...args) => (await get())[method](...args)]));
        },
        'arcgis-hub': createArcgisHubParcelSource,
        'catastro-wfs': createCatastroWfsParcelSource, 'dlrs-sheet': createDlrsSheetParcelSource,
        'bd-bhumi-naksha': createBhumiNakshaParcelSource,
        'kerala-entebhoomi': createKeralaParcelSource,
        'nairobi-outlines': createNairobiOutlineSource,
        'kazakhstan-pkk': createKazakhstanPkkSource,
        'roma-qgis-wms': createRomaQgisWmsSource, 'msda-point': createMsdaPointSource, 'geopixel': createGeopixelSource,
        'kgeop-point': createKgeopPointSource,
        'hu-oeny': createOenyParcelSource,
        'tkgm-point': createTkgmPointSource,
        'diyarbakir-eimar': createDiyarbakirParcelSource,
        'pl-uldk-point': createUldkPointSource,
        'bev-tiles': createBevTileParcelSource,
        'vector-tiles': createVectorTileParcelSource,
        'hamburg-alkis-wfs': createHamburgAlkisParcelSource,
        'frankfurt-wfs': createFrankfurtWfsParcelSource,
        'gml-wfs': createGmlWfsParcelSource,
        'mapguide-selectfeatures': createMapGuideParcelSource,
        'sofia-isofmap': createSofiaParcelSource,
        'saltillo-visor': createSaltilloVisorSource,
        'pulse-public': createPulsePublicParcelSource,
        'bf-dgi-geojson': createBfDgiParcelSource,
        'ecommunes-xml': createDivoEcommunesSource,
        'divo-ecommunes-xml': createDivoEcommunesSource, 'taichung-gismap': createTaichungParcelSource,
        'ugnlis-parcel-search': createUgnlisParcelSource,
        opendatasoft: createOpendatasoftParcelSource, socrata: createSocrataParcelSource }[descriptor.adapter];
    if (!factory) throw new Error(`Unsupported parcel adapter: ${descriptor.adapter}`);
    if (descriptor.caCertificate && !options.fetchImpl) {
        if (!certificateFetches.has(descriptor.caCertificate)) {
            const certificate = readFileSync(new URL(descriptor.caCertificate, import.meta.url), 'utf8');
            certificateFetches.set(descriptor.caCertificate, createHttpsJsonFetch(certificate));
        }
        options = { ...options, fetchImpl: certificateFetches.get(descriptor.caCertificate) };
    }
    return factory(descriptor, options);
}

export function resolveParcelSourceDescriptor(sourceId) {
    return typeof sourceId === 'string' && sourceId.startsWith('custom.')
        ? decodeCustomSource(sourceId) : parcelSourceCatalog.sources.find(source => source.id === sourceId) || null;
}

export function runtimeParcelSource(descriptor) {
    if (!runtimeSources.has(descriptor.id)) {
        if (runtimeSources.size >= 160) runtimeSources.delete(runtimeSources.keys().next().value);
        const adapter = createParcelSource(descriptor, descriptor.id.startsWith('custom.') || descriptor.caCertificate || descriptor.adapter === 'gml-snapshot'
            ? {} : { fetchImpl: (...args) => globalThis.fetch(...args) });
        runtimeSources.set(descriptor.id, withSourceControls(adapter, { maxConcurrentQueries: descriptor.maxConcurrentQueries }));
    }
    return runtimeSources.get(descriptor.id);
}

export function parcelSourceForCity(city, sourceId = null) {
    const descriptor = sourceId === null || sourceId === undefined
        ? parcelSourceCatalog.sources.find(source => source.defaultForCity !== false && source.cityIds.includes(city))
        : resolveParcelSourceDescriptor(sourceId);
    if (sourceId !== null && sourceId !== undefined && (!descriptor || !descriptor.cityIds.includes(city))) {
        throw Object.assign(new HttpError(400, 'Parcel source is not configured for this city.'), { code: 'invalid-parcel-source' });
    }
    if (!descriptor) return null;
    const adapter = runtimeParcelSource(descriptor);
    // Keep adapter/cache identity tied to the original shared provider; only binding's projection varies.
    return { descriptor: descriptor.metricSridByCity ? { ...descriptor, metricSrid: descriptor.metricSridByCity[city] } : descriptor, adapter };
}

export function parcelSourceForIds(ids) {
    // Retired city defaults can still resolve immutable proposal references in their
    // original namespace; opt-in/unqualified sources need an explicit historical grant.
    // Resolve the most specific namespace before checking eligibility. An unavailable
    // GB-HMLR-BROWSER-v1 ID must not be interpreted through the older GB-HMLR prefix.
    const descriptor = parcelSourceCatalog.sources.filter(source => ids.some(id => String(id).startsWith(source.idPrefix)))
        .sort((a, b) => b.idPrefix.length - a.idPrefix.length)[0];
    return descriptor && (descriptor.defaultForCity !== false || descriptor.historicalForIds === true)
        ? { descriptor, adapter: runtimeParcelSource(descriptor) } : null;
}
