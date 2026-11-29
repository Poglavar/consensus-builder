// The "OpenStreetMap, no buildings" basemap's look: OpenFreeMap's vector tiles (OpenMapTiles layout)
// drawn by protomaps-leaflet after OpenStreetMap's default style, less its buildings, shop icons and
// house numbers, so the buildings a city's own source draws are the only ones on the map. Pure: the
// renderer's symbolizer classes and the palette (theme tokens, css/tokens.css) come in.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.BasemapVectorStyle = api;
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';

    // Palette roles and the CSS custom property each is read from.
    const PALETTE = Object.freeze({
        ground: '--cb-basemap-ground', residential: '--cb-basemap-residential', commercial: '--cb-basemap-commercial',
        retail: '--cb-basemap-retail', industrial: '--cb-basemap-industrial', institution: '--cb-basemap-institution',
        park: '--cb-basemap-park', grass: '--cb-basemap-grass', wood: '--cb-basemap-wood', farmland: '--cb-basemap-farmland',
        cemetery: '--cb-basemap-cemetery', pitch: '--cb-basemap-pitch', sand: '--cb-basemap-sand', water: '--cb-basemap-water',
        waterText: '--cb-basemap-water-text', pedestrian: '--cb-basemap-pedestrian', pedestrianEdge: '--cb-basemap-pedestrian-edge',
        footway: '--cb-basemap-footway', cycleway: '--cb-basemap-cycleway', track: '--cb-basemap-track',
        rail: '--cb-basemap-rail', railDash: '--cb-basemap-rail-dash', tram: '--cb-basemap-tram',
        text: '--cb-basemap-text', placeText: '--cb-basemap-place-text', halo: '--cb-basemap-halo',
        building: '--cb-basemap-building', buildingEdge: '--cb-basemap-building-edge',
        serviceFill: '--cb-basemap-service', serviceEdge: '--cb-basemap-service-edge',
        minorFill: '--cb-basemap-minor', minorEdge: '--cb-basemap-minor-edge',
        tertiaryFill: '--cb-basemap-tertiary', tertiaryEdge: '--cb-basemap-tertiary-edge',
        secondaryFill: '--cb-basemap-secondary', secondaryEdge: '--cb-basemap-secondary-edge',
        primaryFill: '--cb-basemap-primary', primaryEdge: '--cb-basemap-primary-edge',
        trunkFill: '--cb-basemap-trunk', trunkEdge: '--cb-basemap-trunk-edge',
        motorwayFill: '--cb-basemap-motorway', motorwayEdge: '--cb-basemap-motorway-edge'
    });
    // Road classes, drawn bottom to top, with their width in px at zoom 17 (OpenStreetMap's proportions).
    const ROADS = Object.freeze([
        { classes: ['service'], role: 'service', w17: 5 },
        { classes: ['minor'], role: 'minor', w17: 9 },
        { classes: ['tertiary'], role: 'tertiary', w17: 11 },
        { classes: ['secondary'], role: 'secondary', w17: 12 },
        { classes: ['primary'], role: 'primary', w17: 13 },
        { classes: ['trunk'], role: 'trunk', w17: 14 },
        { classes: ['motorway'], role: 'motorway', w17: 14 }
    ]);
    // On OpenStreetMap buildings cover most of a land-use area; with none drawn its colour is shown faint.
    const LANDUSE_OPACITY = 0.45;
    const POLYGON = 3;

    // The palette from a reader of CSS custom properties (name → value); a role left unset is an error,
    // so a missing stylesheet fails loudly instead of drawing black.
    function readPalette(read) {
        const palette = {};
        for (const [role, property] of Object.entries(PALETTE)) {
            const value = String(read(property) || '').trim();
            if (!value) throw new Error(`Basemap palette: ${property} is not set (css/tokens.css).`);
            palette[role] = value;
        }
        return palette;
    }

    const cls = (...names) => (z, f) => names.includes(f.props.class);
    const sub = (...names) => (z, f) => names.includes(f.props.subclass);
    const notTunnel = test => (z, f) => f.props.brunnel !== 'tunnel' && test(z, f);
    const isLine = (z, f) => f.geomType !== POLYGON;
    // A width given at z17, scaled by 2^0.8 per zoom level, never under 0.5 px.
    const scaled = w17 => z => Math.max(0.5, w17 * Math.pow(2, (z - 17) * 0.8));

    // The paint rules, bottom to top. `P` is protomaps-leaflet (its symbolizers); `buildings` draws
    // OpenFreeMap's own buildings, for comparison only.
    function paintRules(P, c, { buildings = false } = {}) {
        const fill = (dataLayer, colour, filter, opacity = 1) => ({ dataLayer, filter,
            symbolizer: new P.PolygonSymbolizer({ fill: colour, opacity }) });
        const line = (filter, options, extra = {}) => ({ dataLayer: 'transportation', filter, ...extra,
            symbolizer: new P.LineSymbolizer(options) });
        const rules = [
            fill('landuse', c.residential, cls('residential', 'neighbourhood'), LANDUSE_OPACITY),
            fill('landuse', c.commercial, cls('commercial'), LANDUSE_OPACITY),
            fill('landuse', c.retail, cls('retail'), LANDUSE_OPACITY),
            fill('landuse', c.industrial, cls('industrial', 'railway', 'garages'), LANDUSE_OPACITY),
            fill('landuse', c.institution, cls('school', 'university', 'college', 'kindergarten', 'hospital'), 0.7),
            fill('landuse', c.cemetery, cls('cemetery')),
            fill('landuse', c.pitch, cls('pitch', 'stadium', 'playground')),
            fill('landcover', c.farmland, cls('farmland')),
            fill('landcover', c.grass, cls('grass')),
            fill('landcover', c.wood, cls('wood')),
            fill('landcover', c.sand, cls('sand')),
            // The park layer also holds historic districts and protected areas, which cover whole quarters.
            fill('park', c.park, cls('park', 'garden')),
            fill('landuse', c.park, cls('park', 'garden')),
            fill('water', c.water),
            { dataLayer: 'waterway', symbolizer: new P.LineSymbolizer({ color: c.water, width: scaled(3) }) }
        ];
        if (buildings) rules.push({ dataLayer: 'building',
            symbolizer: new P.PolygonSymbolizer({ fill: c.building, stroke: c.buildingEdge, width: 0.5 }) });
        // Pedestrian squares and streets: a grey-lilac area with a thin grey edge.
        const pedestrianArea = (z, f) => f.geomType === POLYGON && f.props.subclass === 'pedestrian';
        const pedestrianLine = (z, f) => isLine(z, f) && sub('pedestrian', 'living_street')(z, f);
        rules.push(
            { dataLayer: 'transportation', filter: pedestrianArea,
                symbolizer: new P.PolygonSymbolizer({ fill: c.pedestrian, stroke: c.pedestrianEdge, width: 0.7 }) },
            line(pedestrianLine, { color: c.pedestrianEdge, width: z => scaled(8)(z) + 1.5, lineCap: 'round' }),
            line(pedestrianLine, { color: c.pedestrian, width: scaled(8), lineCap: 'round' }));
        // Every road's edge first, then the fills, so junctions join cleanly.
        for (const road of ROADS) rules.push(line(notTunnel(cls(...road.classes)),
            { color: c[`${road.role}Edge`], width: z => scaled(road.w17)(z) + (z >= 15 ? 2 : 1), lineCap: 'round' }));
        for (const road of ROADS) rules.push(line(notTunnel(cls(...road.classes)),
            { color: c[`${road.role}Fill`], width: scaled(road.w17), lineCap: 'round' }));
        const path = (subclasses, color, dash, width = 1.5) => line(
            (z, f) => isLine(z, f) && f.props.class === 'path' && subclasses.includes(f.props.subclass),
            { color, width, dash, dashColor: color }, { minzoom: 16 });
        const railway = notTunnel((z, f) => f.props.class === 'rail' && f.props.subclass !== 'tram');
        rules.push(
            path(['footway', 'steps', 'path', 'platform'], c.footway, [1, 3], 1.2),
            path(['cycleway'], c.cycleway, [1, 3]),
            path(['bridleway'], c.track, [4, 2]),
            line(cls('track'), { color: c.track, width: 1.5, dash: [5, 3] }, { minzoom: 14 }),
            // Railways grey with light dashes; trams a thin dark line along the street.
            line(railway, { color: c.rail, width: 3 }),
            line(railway, { color: c.railDash, width: 1.2, dash: [8, 8] }),
            line(notTunnel((z, f) => f.props.subclass === 'tram' || f.props.class === 'transit'), { color: c.tram, width: 1.2 }));
        return rules;
    }

    // Street names follow their street, at most one per 350 px; water and place names centred.
    function labelRules(P, c) {
        const font = 'system-ui, sans-serif';
        return [
            { dataLayer: 'transportation_name', minzoom: 15, symbolizer: new P.LineLabelSymbolizer({
                labelProps: ['name'], fill: c.text, stroke: c.halo, width: 3, repeatDistance: 350, font: `13px ${font}` }) },
            { dataLayer: 'water_name', symbolizer: new P.CenteredTextSymbolizer({
                labelProps: ['name'], fill: c.waterText, stroke: c.halo, width: 2, font: `italic 13px ${font}` }) },
            { dataLayer: 'place', symbolizer: new P.CenteredTextSymbolizer({
                labelProps: ['name'], fill: c.placeText, stroke: c.halo, width: 3, font: `600 14px ${font}` }) }
        ];
    }

    return Object.freeze({ PALETTE, ROADS, readPalette, paintRules, labelRules });
});
