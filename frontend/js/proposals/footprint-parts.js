// Which geometry a proposal's footprint is made of — the one definition shared by the browser
// (plan-order.footprintOf, the publish gate), the API (undeclared-parcel check) and the
// legacy-declaration migration. Pure and dependency-free: it only SELECTS and validates the authored
// GeoJSON parts; the browser and the server union them with the same function (plan-order.js
// footprintOf), so the rule for "what counts as this proposal's ground" cannot drift between them.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.__footprintParts = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    // A footprint this large is not a proposal but an attack on the parcel query (or a bug).
    const MAX_FOOTPRINT_VERTICES = 100000;

    const isPosition = value => Array.isArray(value) && value.length >= 2
        && Number.isFinite(value[0]) && Number.isFinite(value[1]);

    // Returns the vertex count of a valid Polygon/MultiPolygon, or -1 when the coordinates are not
    // well-formed GeoJSON (rings of >= 4 finite positions).
    function polygonVertexCount(geometry) {
        const ringsOf = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
        if (!Array.isArray(ringsOf)) return -1;
        let count = 0;
        for (const rings of ringsOf) {
            if (!Array.isArray(rings) || !rings.length) return -1;
            for (const ring of rings) {
                if (!Array.isArray(ring) || ring.length < 4 || !ring.every(isPosition)) return -1;
                count += ring.length;
            }
        }
        return count;
    }

    function asPolygonGeometry(value) {
        const geometry = value && value.type === 'Feature' ? value.geometry : value;
        return geometry && (geometry.type === 'Polygon' || geometry.type === 'MultiPolygon') ? geometry : null;
    }

    // A stored centreline: `points` (one segment) or `segments`, of {lat,lng} or [lng,lat].
    function centerlineSegments(definition) {
        const raw = (Array.isArray(definition.points) && definition.points.length && definition.points)
            || (Array.isArray(definition.segments) && definition.segments) || [];
        if (!raw.length) return [];
        const toPosition = point => {
            if (!point) return null;
            const lng = Number(point.lng !== undefined ? point.lng : (Array.isArray(point) ? point[0] : NaN));
            const lat = Number(point.lat !== undefined ? point.lat : (Array.isArray(point) ? point[1] : NaN));
            return Number.isFinite(lng) && Number.isFinite(lat) ? [lng, lat] : null;
        };
        const segments = Array.isArray(raw[0]) && !isPosition(raw[0]) ? raw : [raw];
        return segments
            .map(segment => (Array.isArray(segment) ? segment.map(toPosition).filter(Boolean) : []))
            .filter(segment => segment.length >= 2);
    }

    function isFullyUnderground(definition) {
        const raw = (Array.isArray(definition?.points) && definition.points.length && definition.points)
            || (Array.isArray(definition?.segments) && definition.segments) || [];
        let segments = Array.isArray(raw[0]) ? raw : [raw];
        // Stored corridor records carry only the OSM form. Decode just the level-bearing geometry
        // here so design validation can apply the empty-land rule before the normal view conversion.
        if ((!segments.length || !segments.some(segment => segment.length >= 2)) && definition?.osm?.elements) {
            const nodes = new Map(definition.osm.elements.filter(item => item?.type === 'node').map(item => [item.id, item]));
            segments = definition.osm.elements.filter(item => item?.type === 'way' && Array.isArray(item.nodes))
                .map(way => way.nodes.map(id => nodes.get(id)).filter(Boolean).map(node => ({ level: Number(node.tags?.['cb:level']) })))
                .filter(segment => segment.length >= 2);
        }
        return segments.length > 0 && segments.every(segment => Array.isArray(segment) && segment.length >= 2
            && segment.every(point => Number(point?.level) <= -1));
    }

    /**
     * The authored parts of a proposal's footprint.
     * @returns {{ polygons: object[], centerline: null|{ definition: object, segments: number[][][],
     *   halfWidthM: number }, sources: string[], approximate: boolean, vertexCount: number,
     *   invalid: string|null }}
     * `centerline` is set only for a road stored without its corridor polygon and flagged
     * `constructionFrame.kind: 'legacy-centreline'` by the legacy migration: only the browser's corridor
     * builder can rebuild its land (the server refuses to bind it), which is why such a footprint is
     * `approximate`. An unflagged centre
     * line without its polygon is `invalid` with `corridorUnprepared: true`: a road whose land the
     * browser has not built yet (road-drawing.js builds it as the road is drawn; only the browser
     * builds corridor land).
     */
    function footprintParts(proposal) {
        const out = { polygons: [], centerline: null, sources: [], approximate: false, vertexCount: 0, invalid: null };
        if (!proposal || typeof proposal !== 'object') return out;
        const add = (source, value) => {
            if (out.invalid || value === undefined || value === null) return;
            const geometry = asPolygonGeometry(value);
            if (!geometry) return;
            const vertices = polygonVertexCount(geometry);
            if (vertices < 0) {
                out.invalid = `${source} is not a valid Polygon/MultiPolygon`;
                return;
            }
            out.vertexCount += vertices;
            out.polygons.push(geometry);
            if (out.sources.indexOf(source) === -1) out.sources.push(source);
        };

        const layout = proposal.parcelLayout;
        if (layout && Array.isArray(layout.plots)) {
            layout.plots.forEach(plot => add('parcelLayout.plots', plot && plot.geometry));
        }
        const definition = proposal.roadProposal && proposal.roadProposal.definition;
        if (definition && definition.surfaceLandClaim === 'empty' && isFullyUnderground(definition)) {
            // Fully underground corridors intentionally publish without a surface polygon.
            out.surfaceLandClaim = 'empty';
            const segments = centerlineSegments(definition);
            if (segments.length) out.centerline = { definition, segments, halfWidthM: 0 };
        } else if (definition && definition.polygon) {
            add('roadProposal.definition.polygon', definition.polygon);
        } else if (definition && typeof definition === 'object') {
            const segments = centerlineSegments(definition);
            const width = Number(definition.width);
            // Only a record the legacy migration flagged is read from its centre line: a corridor
            // drawn today carries its land, built in the browser as the road is drawn
            // (road-drawing.js), so a centre line without land is an unbuilt draft — never a
            // footprint (projections.md §3).
            const legacy = !!definition.constructionFrame && definition.constructionFrame.kind === 'legacy-centreline';
            if (segments.length && !legacy) {
                out.invalid = 'roadProposal.definition has a centre line but no corridor land: its corridor polygon has not been built (road-drawing.js builds it as the road is drawn)';
                out.corridorUnprepared = true;
            } else if (segments.length && Number.isFinite(width) && width > 0) {
                out.centerline = { definition, segments, halfWidthM: width / 2 };
                out.vertexCount += segments.reduce((sum, segment) => sum + segment.length, 0);
                out.approximate = true;
                out.sources.push('roadProposal.definition centreline (width/2 buffer, legacy record)');
            }
        }
        if (proposal.structureProposal) add('structureProposal.geometry', proposal.structureProposal.geometry);
        // A parcel layout's plots are its complete footprint; `proposal.geometry` on a layout would
        // be an apply-time union of whatever live pool it consumed.
        if (!layout) add('geometry', proposal.geometry);
        add('geometry.landTake', proposal.geometry?.landTake);
        add('buildingGeometry', proposal.buildingGeometry);
        if (proposal.geometry && Array.isArray(proposal.geometry.buildings)) {
            proposal.geometry.buildings.forEach(building => add('geometry.buildings', building));
        }
        if (!out.invalid && out.vertexCount > MAX_FOOTPRINT_VERTICES) {
            out.invalid = `footprint has ${out.vertexCount} vertices (limit ${MAX_FOOTPRINT_VERTICES})`;
        }
        return out;
    }

    function hasFootprint(parts) {
        return !!parts && !parts.invalid && (parts.polygons.length > 0 || !!parts.centerline || parts.surfaceLandClaim === 'empty');
    }

    return { MAX_FOOTPRINT_VERTICES, footprintParts, hasFootprint, polygonVertexCount, isFullyUnderground };
});
