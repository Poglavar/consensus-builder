// Building sources a city lists by a short name (`building.<name>`) instead of its whole descriptor
// (`building.<base64url>`, custom-source-config.js). Both are read the same way, in the browser by the
// adapter worker straight from the public service, so a link to one of their buildings stays short.
// Shared by the worker (building-cell-read.js) and the server (custom-source-config.js).
export const NAMED_BUILDING_SOURCES = Object.freeze({
    // Bogotá's cadastre buildings (IDECA/UAECD "Construcción", with storey counts), a public 2022 copy.
    'bogota-ideca': Object.freeze({
        adapter: 'arcgis',
        endpoint: 'https://services.arcgis.com/deQSb0Gn7gDPf3uV/arcgis/rest/services/Construcciones_Bogota_DC_vista/FeatureServer/0',
        cityIds: ['bogota'], metricSrid: 32618, idField: 'FID', objectIdField: 'FID', idType: 'integer',
        outFields: ['FID', 'CONNPISOS'], kind: 'building', levelsField: 'CONNPISOS', idPrefix: 'CO-BOGOTA-B-'
    })
});

// The descriptor of a `building.<name>` id, or null when the id names none.
export function namedBuildingSource(sourceId) {
    if (typeof sourceId !== 'string' || !sourceId.startsWith('building.')) return null;
    const name = sourceId.slice('building.'.length);
    return Object.hasOwn(NAMED_BUILDING_SOURCES, name) ? { ...NAMED_BUILDING_SOURCES[name], id: sourceId } : null;
}
