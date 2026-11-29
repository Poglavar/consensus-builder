import { createKzGenplanProvider, genplanStoreyLimits } from './kz-genplan.js';

const edition = '2026-11-29';
const id = `almaty-genplan-2040-drawing-${edition}`;
export const almatyGenplanSource = Object.freeze({
    id, city: 'almaty', edition, default: true, language: 'ru', kind: 'reference', scope: 'city', coverage: 'zoning-areas',
    label: 'Генплан Алматы 2040 · по карте НИИ «Алматыгенплан»', url: 'https://map.almatygenplan.kz/',
    storage: 'bundled-snapshot', snapshotFilename: `${id}.geojson.gz`,
    service: 'https://map.almatygenplan.kz/t/genplan-raster.json', layer: 'genplan_raster',
    attribution: 'НИИ «Алматыгенплан» · контуры оцифрованы по опубликованному чертежу, 29.11.2026',
    capabilities: { volumes: false, areas: true, parcelEvidence: false, constraintEvaluation: false },
    parcelSourceId: 'kz-almaty-mapalmaty-gzk', parcelStudy: 'direct-dimensions.v1',
    zoningPageLimit: 1000, viewportZoning: true, zoningOverview: { detailZoom: 15 },
    scenarios: ['general'], scenario: 'general', cacheSeconds: 86400
});

const evidence = Object.freeze({
    snapshotDate: edition, geometryBasis: 'Digitized from the institute’s georeferenced drawing and legend.',
    legend: 'https://map.almatygenplan.kz/layers.json', revisionVerification: 'unverified',
    workingVolume1: 'https://www.gov.kz/api/v1/public/assets/2026/3/20/9de03d4673f41427826b1c206e70b065_original.3176675.pdf#page=29',
    workingVolume2: 'https://www.gov.kz/api/v1/public/assets/2026/3/20/76db36653448ef30b7a2373c48aef791_original.6418284.pdf#page=149',
    storeyHeightM: 3, storeyHeightNote: 'Study height at an assumed 3 m per storey, using the housing typology in vol. 2 §7.2.1.'
});

const uses = {
    'Ж-1': ['residential-estate', 'housing-low'], 'Ж-2': ['residential-low', 'housing-low'],
    'Ж-3': [null, 'housing-mid'], 'Ж-4': ['residential-high', 'housing-high'], 'Ж-5': ['residential-tall', 'housing-high'],
    'О-1': ['education', 'public'], 'О-2': ['health', 'public'], 'О-3': ['services', 'public'],
    'П-1': ['storage', 'industry'], 'П-2': ['industry', 'industry'], 'Т-1': [null, 'industry'],
    'Т-2': ['roads', 'transport'], 'Т-3': [null, 'transport'], 'Т-4': ['car-services', 'transport'],
    'Т-5': [null, 'transport'], 'Т-6': ['railways', 'transport'], 'Т-7': [null, 'transport'],
    'ОТ-1': ['protected', 'green'], 'АС-1': [null, 'agriculture'], 'АС-2': [null, 'agriculture'],
    'КХ-1': [null, 'agriculture'], 'Р-1': ['green', 'green'], 'Р-2': ['green', 'green'],
    'Р-3': ['parks', 'green'], 'Р-4': ['water', 'water'], 'С-1': ['cemeteries', 'restricted'],
    'С-3': [null, 'restricted'], 'НТ-1': [null, null]
};

export function interpretAlmatyDrawing({ code, label, phase, candidate_codes: candidates = [] }) {
    const [useKey, useGroup] = uses[code] || [null, null];
    const stage = phase === 'existing' ? 'existing' : ['first', 'horizon'].includes(phase) ? 'planned' : null;
    const use = code ? [code, label].filter(Boolean).join(' · ')
        : `Неразличимый знак${candidates.length ? ' · ' + candidates.join(' / ') : ''}`;
    const base = { use, useKey, useGroup, stage, status: null, reason: null, heightM: null, constraints: [] };
    // Match the legend by named housing type. The separate urban regulation numbers its zones differently.
    const band = { 'Ж-1': [1, 3], 'Ж-2': [2, 3], 'Ж-4': [6, 12] }[code];
    if (band) {
        const basis = `${use}. Том 2, §7.2.1: ${band[0]}–${band[1]} эт. по типу застройки.`;
        return { ...base, status: 'allowed', heightLabel: `${band[0]}–${band[1]} эт. по типу застройки`,
            ...genplanStoreyLimits(band[1], evidence, { basis, evidence: 'derived', sourceField: 'label' }) };
    }
    if (code === 'Ж-3') return { ...base, status: 'instrument_handoff',
        reason: 'Среднеэтажная застройка: 4–5 этажей в томе 2 и 4–6 на тематической схеме тома 1.' };
    if (code === 'Ж-5') return { ...base, status: 'instrument_handoff', reasonCode: 'above-12-floors',
        reason: 'Легенда показывает застройку выше 12 этажей. Верхняя граница не указана.' };
    return base;
}

export function createAlmatyGenplanProvider(descriptor, { snapshot } = {}) {
    return createKzGenplanProvider(descriptor, {
        snapshot, interpretZone: interpretAlmatyDrawing, rulesEvidence: evidence, effect: 'unknown'
    });
}
