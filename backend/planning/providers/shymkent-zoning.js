import { createKzGenplanProvider } from './kz-genplan.js';

const edition = '2026-11-30';
const id = `shymkent-municipal-zoning-${edition}`;
export const shymkentZoningSource = Object.freeze({
    id, city: 'shymkent', edition, default: true, language: 'ru', kind: 'reference',
    label: 'Генплан Шымкента · функциональные зоны',
    scope: 'city', coverage: 'zoning-areas',
    url: 'https://geo-shym.kz/map/',
    service: 'https://geo-shym.kz/geoserver/gis_shymkent/wms', layer: 'genplan_polygon_funczones',
    storage: 'bundled-snapshot', snapshotFilename: `${id}.geojson.gz`,
    attribution: 'Геопортал города Шымкент · функциональные зоны · срез от 30 ноября 2026 г.',
    capabilities: { volumes: false, areas: true, parcelEvidence: false, constraintEvaluation: false },
    zoningPageLimit: 1000, viewportZoning: true, zoningOverview: { detailZoom: 15 },
    scenarios: ['general'], scenario: 'general', cacheSeconds: 86400
});

const evidence = Object.freeze({
    snapshotDate: edition,
    geometryBasis: 'Polygon placemarks from the municipal WMS KMZ export.',
    revisionVerification: 'unverified',
    publishedPlan: 'https://primeminister.kz/ru/decisions/17102023-916'
});

const uses = {
    'Территории усадебной застройки': ['residential-estate', 'housing-low'],
    'Территории малоэтажной застройки': [null, 'housing-low'],
    'Территории многоэтажной застройки': [null, 'housing-high'],
    'Территории административной-общественной застройки': [null, 'public'],
    'Территории школьных и дошкольных учереждений': ['education', 'public'],
    'Территории среднеспециальных учереждений': ['education', 'public'],
    'Территории ВУЗ-ов': ['education', 'public'],
    'Территории ВУЗ-ов, колледжей': ['education', 'public'],
    'Территории здравоохранения': ['health', 'public'],
    'Территория объектов культуры': [null, 'public'],
    'Территории спортивных сооружений': [null, 'public'],
    'Территории промышленных-коммунальных,складских помещений': [null, 'industry'],
    'Территории карьеров': [null, 'industry'],
    'Территории рынков': [null, 'commercial'],
    'Автомобильные дороги': ['roads', 'transport'],
    'Территории транспортных объектов': [null, 'transport'],
    'Отводы железных дорог': ['railways', 'transport'],
    'Территории аэропорта': ['transport-terminals', 'transport'],
    'Взлетная полоса': [null, 'transport'],
    'Зеленые насаждения': ['green', 'green'],
    'Зеленые насаждения СЗЗ': ['green', 'green'],
    'Зеленые насаждения лесхоза': ['forest', 'green'],
    'Водные поверхности': [null, 'water'],
    'Территории агропромышленного пояса': [null, 'agriculture'],
    'Территории ферм, теплиц': [null, 'agriculture'],
    'Территории резерва общественно деловых зон': ['reserve', 'reserve'],
    'Территории кладбищ': ['cemeteries', 'restricted'],
    'Территории ограничения застройки': [null, 'restricted'],
    'Территории режимных объектов': [null, 'restricted']
};
const stages = { 'Существующие': 'existing', 'Проектируемые': 'planned' };

export function interpretShymkentZone({ description_ru: use, status }) {
    const [useKey, useGroup] = uses[use] || [null, use?.startsWith('Санитарно-защитн') ? 'restricted' : null];
    return { use, useKey, useGroup, stage: stages[status] ?? null,
        status: null, reason: null, heightM: null, constraints: [] };
}

export function createShymkentZoningProvider(descriptor = shymkentZoningSource, { snapshot } = {}) {
    return createKzGenplanProvider(descriptor, {
        snapshot, interpretZone: interpretShymkentZone, rulesEvidence: evidence, effect: 'unknown'
    });
}
