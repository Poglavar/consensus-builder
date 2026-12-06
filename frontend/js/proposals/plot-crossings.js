// Which applied subdivision/parcel-layout plots a road or track edge would cut, and which standing
// proposal buildings it would run through (PARCEL-OPTIONAL.md phase 7b). A later corridor takes
// its ribbon out of the plots it crosses (apply/road.js _groundAfterLaterCorridors), so the road tool
// asks "Build through?" naming them. A corridor through ANY standing proposal building is refused at
// apply — a house on a plot (`building-over-road`) and a block on cadastral parcels alike (its replay
// no longer finds its ground: `formation-ground-unresolved`), at surface or in a tunnel, since a
// tunnel does not change the take — so every such building is said up front and only another route is
// offered. Pure: the browser glue (corridor-structures.js) passes live pieces, proposal buildings and
// records.
// UMD: `window.__plotCrossings`, `require` in backend tests.
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.__plotCrossings = api;
})(typeof window !== 'undefined' ? window : globalThis, function (global) {
    'use strict';

    // A crossing is ground the corridor takes, not debris along a shared edge: the shared rule
    // (geometry-tolerances.js reachesInto), the one the apply refuses with.
    function groundApi() {
        return (typeof window !== 'undefined' && window.GeometryTolerances)
            || (typeof require === 'function' ? require('../geometry-tolerances.js') : null);
    }

    function T(options) {
        if (options && options.turf) return options.turf;
        if (global && global.turf) return global.turf;
        return typeof require === 'function' ? require('@turf/turf') : null;
    }

    // Polygon-clip failures are typed and counted in one place (parcel-arrangement.js clipHealth).
    function clipFailureApi() {
        const api = (typeof window !== 'undefined' && window.__parcelArrangement)
            || (typeof require === 'function' ? require('./parcel-arrangement.js') : null);
        if (!api || typeof api.clipFailure !== 'function') throw new Error('parcel-arrangement.js (clip failures) is not loaded');
        return api;
    }

    const asFeature = value => {
        if (!value) return null;
        if (value.type === 'Feature') return value.geometry ? value : null;
        if (value.geometry && value.geometry.type) return { type: 'Feature', properties: {}, geometry: value.geometry };
        if (value.type === 'Polygon' || value.type === 'MultiPolygon') return { type: 'Feature', properties: {}, geometry: value };
        return null;
    };

    // The area by which `a` reaches into `b` (geometry-tolerances.js: their overlap on the shared clip
    // is ground), else 0. A clip that fails throws a typed ClipFailure: zero would leave a crossed
    // plot or building out of "Build through?" — the user would approve a road without being told
    // what it cuts.
    function reachM2(t, a, b) {
        const hit = clipFailureApi().clipWith(t, 'intersect', a, b, { site: 'plot-crossings.overlapM2' });
        return hit && groundApi().isGround(t, hit) ? (Number(t.area(hit)) || 0) : 0;
    }

    function isPlotRecord(record) {
        return !!(record && record.parcelLayout && typeof record.parcelLayout === 'object');
    }

    function plotKind(record) {
        return record && record.parcelLayout && record.parcelLayout.poolSource === 'site' ? 'subdivision' : 'parcel-layout';
    }

    function titleOf(record, fallback) {
        const value = record && (record.title || record.name || record.proposalName);
        return value ? String(value) : String(fallback || '');
    }

    function idOf(record) {
        const value = record && (record.proposalId ?? record.id);
        return value === undefined || value === null ? '' : String(value);
    }

    // The ground a plot record subdivides: its site, else its plots.
    function plotGroundParts(record) {
        const site = asFeature(record && record.site);
        if (site) return [site];
        const plots = record && record.parcelLayout && Array.isArray(record.parcelLayout.plots)
            ? record.parcelLayout.plots : [];
        return plots.map(asFeature).filter(Boolean);
    }

    /**
     * @param corridor GeoJSON Feature/geometry of the edge being added (surface ribbon).
     * @param {{ pieces: object[], buildings: object[], lookupProposal: (id) => object|null,
     *   plotRecords: object[], approvedIds?: Iterable<string>, turf?: object }} options
     *   pieces: live fabric pieces near the edge (properties.producedByProposalId);
     *   buildings: applied proposal building footprints (properties.proposalId);
     *   plotRecords: applied subdivision/parcel-layout records (for "is this house on a plot").
     * @returns {{ plots: {proposalId, title, kind, count, areaM2}[], blocked: {proposalId, title, plotProposalId, plotTitle, areaM2}[] }}
     *   blocked: every applied proposal building the edge runs through; plotProposalId/plotTitle
     *   name the plot it stands on, or are null for a building on cadastral parcels.
     */
    function detectPlotCrossings(corridor, options) {
        const opts = options || {};
        const t = T(opts);
        const edge = asFeature(corridor);
        const out = { plots: [], blocked: [] };
        if (!t || !edge) return out;
        const approved = new Set(Array.from(opts.approvedIds || [], String));
        const lookup = typeof opts.lookupProposal === 'function' ? opts.lookupProposal : () => null;

        const byPlotRecord = new Map();
        (Array.isArray(opts.pieces) ? opts.pieces : []).forEach(piece => {
            const producer = piece && piece.properties ? piece.properties.producedByProposalId : null;
            if (producer === undefined || producer === null || producer === '') return;
            // A street-land plot is road land already: a street across it crosses no one's plot.
            if (piece.properties.isRoad === true) return;
            const key = String(producer);
            if (approved.has(key)) return;
            const record = lookup(key);
            if (!isPlotRecord(record)) return;
            const feature = asFeature(piece);
            const area = feature ? reachM2(t, edge, feature) : 0;
            if (!(area > 0)) return;
            const entry = byPlotRecord.get(key) || { proposalId: key, title: titleOf(record, key), kind: plotKind(record), count: 0, areaM2: 0 };
            entry.count += 1;
            entry.areaM2 += area;
            byPlotRecord.set(key, entry);
        });
        out.plots = Array.from(byPlotRecord.values())
            .map(entry => ({ ...entry, areaM2: Math.round(entry.areaM2) }))
            .sort((a, b) => b.areaM2 - a.areaM2 || a.proposalId.localeCompare(b.proposalId));

        const plotGrounds = (Array.isArray(opts.plotRecords) ? opts.plotRecords : [])
            .filter(isPlotRecord)
            .map(record => ({ record, parts: plotGroundParts(record) }));
        const byHouse = new Map();
        (Array.isArray(opts.buildings) ? opts.buildings : []).forEach(building => {
            const feature = asFeature(building);
            const owner = feature && feature.properties ? feature.properties.proposalId : null;
            if (!feature || owner === undefined || owner === null || owner === '') return;
            const area = reachM2(t, edge, feature);
            if (!(area > 0)) return;
            // The plot only words the warning; the refusal is the same on or off a plot.
            const ground = plotGrounds.find(entry => entry.parts.some(part => reachM2(t, part, feature) > 0));
            const key = String(owner);
            const entry = byHouse.get(key) || {
                proposalId: key,
                title: titleOf(lookup(key), key),
                plotProposalId: ground ? idOf(ground.record) : null,
                plotTitle: ground ? titleOf(ground.record, idOf(ground.record)) : null,
                areaM2: 0
            };
            entry.areaM2 += area;
            byHouse.set(key, entry);
        });
        out.blocked = Array.from(byHouse.values())
            .map(entry => ({ ...entry, areaM2: Math.round(entry.areaM2) }))
            .sort((a, b) => a.proposalId.localeCompare(b.proposalId));
        return out;
    }

    function defaultT(key, fallback, params) {
        return String(fallback).replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name) => (params && name in params ? params[name] : match));
    }

    function defaultFormatArea(m2) {
        return `${Math.round(m2).toLocaleString('en-US')} m²`;
    }

    /**
     * The prompt for a detection result, or null when there is nothing to ask.
     * @param {{ t?: (key, fallback, params) => string, corridorKind?: 'road'|'track', formatArea?: (m2) => string }} options
     * @returns {null | { message, choices: {value, label, primary?}[], blocked: boolean }}
     *   choices: Build through + Choose another route; only the latter when a house is in the way.
     */
    function plotCrossingPrompt(result, options) {
        const opts = options || {};
        const t = typeof opts.t === 'function' ? opts.t : defaultT;
        const formatArea = typeof opts.formatArea === 'function' ? opts.formatArea : defaultFormatArea;
        const plots = result && Array.isArray(result.plots) ? result.plots : [];
        const blocked = result && Array.isArray(result.blocked) ? result.blocked : [];
        if (!plots.length && !blocked.length) return null;
        const kind = opts.corridorKind === 'track'
            ? t('modal.corridorTunnel.track', 'track', {})
            : t('modal.corridorTunnel.road', 'road', {});
        const parts = [];
        if (plots.length) {
            const lines = plots.map(entry => `• ${t('modal.corridorPlots.line', '“{{name}}”: {{plots}}, {{area}}', {
                name: entry.title,
                plots: entry.count === 1
                    ? t('modal.corridorPlots.plotOne', '1 plot', { count: 1 })
                    : t('modal.corridorPlots.plotMany', '{{count}} plots', { count: entry.count }),
                area: formatArea(entry.areaM2)
            })}`);
            parts.push(`${t('modal.corridorPlots.offer', 'This {{kind}} would cut through plots of:', { kind })}\n${lines.join('\n')}`);
            if (!blocked.length) {
                parts.push(t('modal.corridorPlots.note',
                    'The {{kind}} takes its ground out of the plots it crosses; the rest of each plot stays. Unapplying the {{kind}} gives them back. Build through?',
                    { kind }));
            }
        }
        if (blocked.length) {
            const onPlots = blocked.every(entry => entry.plotTitle);
            const lines = blocked.map(entry => `• ${entry.plotTitle
                ? t('modal.corridorPlots.blockedLine', '“{{name}}” on “{{plot}}”', { name: entry.title, plot: entry.plotTitle })
                : t('modal.corridorPlots.blockedBuildingLine', '“{{name}}”', { name: entry.title })}`);
            parts.push(`${onPlots
                ? t('modal.corridorPlots.blocked', 'It would run through a house standing on a plot:', { kind })
                : t('modal.corridorPlots.blockedBuilding', 'It would run through a proposed building:', { kind })}\n${lines.join('\n')}`);
            parts.push(onPlots
                ? t('modal.corridorPlots.blockedNote',
                    'A {{kind}} is never built through a standing building, so it would be refused. Choose another route, or unapply the house first.',
                    { kind })
                : t('modal.corridorPlots.blockedBuildingNote',
                    'A {{kind}} is never built through a standing building, at surface or in a tunnel, so it would be refused. Choose another route, or unapply that proposal first.',
                    { kind }));
        }
        const cancel = { value: 'cancel', label: t('modal.corridorTunnel.cancel', 'Choose another route', {}) };
        const choices = blocked.length
            ? [{ ...cancel, primary: true }]
            : [{ value: 'build', label: t('modal.corridorStructure.buildThrough', 'Build through', {}), primary: true }, cancel];
        return { message: parts.join('\n\n'), choices, blocked: blocked.length > 0 };
    }

    return {
        isPlotRecord,
        plotKind,
        detectPlotCrossings,
        plotCrossingPrompt
    };
});
