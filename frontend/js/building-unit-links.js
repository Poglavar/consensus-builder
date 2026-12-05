// A flat's one address, used by X-ray, links, offers, developer rounds and lens statements:
// building · storey level · flat number on that storey. The building is a source building
// (city::source::id) or an immutable published design building (design::cid::id).
(function (root, factory) {
    const api = factory(root.__consentSha256 || (typeof module === 'object' && require('../vendor/noble-hashes-1.8.0/sha256.js')));
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.BuildingUnitLinks = api;
})(typeof window !== 'undefined' ? window : globalThis, function (sha256) {
    'use strict';
    const pack = parts => parts.map(part => encodeURIComponent(part)).join('::');
    const nativeBuilding = (city, source, id) => city && source && id != null && id !== ''
        ? pack([city, source, id]) : null;
    const designBuilding = (cid, id) => cid && id != null && id !== '' ? pack(['design', cid, id]) : null;

    // BuildingUnitLinks.pack encodes each segment independently. Reject aliases for the same
    // selection so a camera change or an alternate spelling cannot list it twice in a round.
    function locatorParts(value) {
        if (typeof value !== 'string' || value.length > 1024) return [];
        try {
            const encoded = value.split('::');
            const parts = encoded.map(decodeURIComponent);
            return parts.every((part, i) => part && !/[\x00-\x1f\x7f]/.test(part) && encodeURIComponent(part) === encoded[i]) ? parts : [];
        } catch (_) { return []; }
    }

    function apartmentLocator(value) {
        const parts = locatorParts(value);
        if (parts.length !== 3 || (parts[0] === 'design' && !/^baf(?:krei|ybei)[a-z2-7]{52}$/.test(parts[1]))) return null;
        return parts;
    }

    // `level::flat`: the storey level (0 at street level, negative below) and the flat's number on it.
    function apartmentUnitLocator(value) {
        const parts = locatorParts(value);
        if (parts.length !== 2 || !/^(?:0|-?[1-9]\d*)$/.test(parts[0]) || !Number.isSafeInteger(Number(parts[0]))
            || !/^[1-9]\d{0,3}$/.test(parts[1])) return null;
        return parts;
    }

    // The identity every use hashes: offers, apartment anchors, round listings and lens statements.
    function flatKey(building, unit) {
        if (!apartmentLocator(building) || !apartmentUnitLocator(unit)) throw new Error('A flat needs a building and a storey::flat address.');
        const [level, flat] = locatorParts(unit);
        return JSON.stringify(['flat/v1', building, Number(level), Number(flat)]);
    }
    const flatHash = (building, unit) => sha256.sha256Hex(flatKey(building, unit));

    function apartmentLocation(at) {
        if (typeof at !== 'string' || !/^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?,\d+(?:\.\d+)?$/.test(at)) return false;
        const [lat, lng, zoom] = at.split(',').map(Number);
        return Math.abs(lat) <= 85.0511 && Math.abs(lng) <= 180 && zoom <= 24;
    }

    // A building laid out in several slices (the wings of a courtyard block, the parts of a stepped
    // building) numbers each storey's flats across them, slice after slice, so each of its flats has its
    // own `level::flat`. For each model in slice order: its storeys' first flat numbers (level → number).
    function storeyStarts(models) {
        const next = new Map();
        return models.map(model => {
            const starts = new Map();
            for (const storey of model?.storeys || []) {
                const first = next.get(storey.level) ?? 1;
                starts.set(storey.level, first);
                next.set(storey.level, first + (storey.units || []).filter(unit => unit.kind === 'apartment').length);
            }
            return starts;
        });
    }

    // A storey's flats, numbered from `first` (storeyStarts) in the order of the layout.
    function unitsForStorey(model, storey, layout, first = 1) {
        const suggested = model.suggested === true;
        const regions = layout.architecture.apartmentRegions || [];
        return (storey.units || []).filter(unit => unit.kind === 'apartment').map((unit, index) => {
            const candidates = regions.filter(region => suggested ? `${region.id}-${storey.level}` === unit.id
                : region.id === unit.id || region.targetId === unit.id);
            const region = candidates.length === 1 ? candidates[0] : null;
            // The flat keeps its number when an estimated layout is redrawn; the walls may move.
            return { key: pack([storey.level, index + first]), id: unit.id, ordinal: index + first, areaM2: unit.areaM2,
                rooms: unit.rooms ?? null, regionId: region?.id ?? null };
        });
    }

    // A proposed building's address in its published design (design::cid::id), from the page: the
    // design's published CID and the building's authored feature ID, else its index in the immutable
    // revision (generated rule features and older designs). Null for an unpublished design.
    function designBuildingOf(feature, win) {
        const props = feature?.properties || {};
        const proposal = props.proposalId != null && win.proposalStorage?.getProposal?.(props.proposalId);
        const cid = proposal && win.DesignSync?.publishedCid(proposal, win.getBackendBase?.());
        return designBuilding(cid, props.sourceFeatureId ?? feature?.id ?? props.id ?? props.buildingIndex);
    }

    function localDesignBuilding(feature) {
        const props = feature.properties || {};
        return `unpublished:${props.proposalId ?? ''}:${props.sourceFeatureId ?? feature.id ?? props.id ?? props.buildingIndex ?? ''}`;
    }

    // Whether `building` is a published design's (design::<cid>::…) that is not applied on this map:
    // X-ray draws floor plans for applied designs only, and an address never applies one
    // (docs/location-first.md), so an X-ray address copied from another browser shows the design
    // without them. Opening that address makes a local copy, so own and shared designs look alike here.
    function unappliedDesign(building, win) {
        const parts = apartmentLocator(building);
        if (!parts || parts[0] !== 'design') return false;
        const proposal = win.getProposalByIdOrHash?.(parts[1]) || win.DesignSync?.localCopyOf?.(parts[1]);
        return !win.isApplied?.(proposal);
    }

    // Writes X-ray's view into a page address (URL): the scope, a view-wide Access, and the chosen
    // building, apartment and open storey while the building has a shareable address.
    function writeXray(url, { scope, access, building, unit, storey }) {
        const params = url.searchParams;
        if (scope) params.set('xray', scope);
        else params.delete('xray');
        if (!scope || !access || access === 'auto') params.delete('access');
        else params.set('access', access);
        const shared = !!building && !!apartmentLocator(building);
        if (shared) params.set('xrayBuilding', building);
        else params.delete('xrayBuilding');
        if (shared && unit) params.set('unit', unit);
        else params.delete('unit');
        if (shared && storey !== null && storey !== undefined) params.set('storey', String(storey));
        else params.delete('storey');
        return url;
    }

    function read(search) {
        const params = new URLSearchParams(search);
        const building = params.get('xrayBuilding');
        if (!apartmentLocator(building)) return null;
        // `storey` is the open storey's level (0 = the storey at street level). Without it a unit opens its
        // own storey, which its address names (storey::flat), so the storey is open before its flats load.
        const named = /^-?\d+$/.test(params.get('storey') || '') ? Number(params.get('storey')) : null;
        const unit = params.get('unit') || null;
        const own = /^-?\d+::/.test(unit || '') ? Number(unit.split('::')[0]) : null;
        return { building, unit, openFloor: named === null, storey: named ?? own };
    }

    function link(base, mapShare, context, selection) {
        // `storeyM`: the flat's storey's elevation, so the model view's camera looks down on it from above.
        const { building, unit, suggested, access, center, storeyM = 0 } = selection;
        const [source, revision] = locatorParts(building);
        const designCid = source === 'design' ? revision : null;
        const url = new URL(designCid ? `/designs/${designCid}` : '/', base);
        url.searchParams.set('xray', designCid ? 'proposed' : 'built');
        url.searchParams.set('xrayBuilding', building);
        // Without a unit the link opens the building in X-ray, to choose any of its flats.
        if (unit) url.searchParams.set('unit', unit);
        if (designCid) url.searchParams.set('proposed', 'solid');
        else url.searchParams.set('existing', 'ghost');
        if (suggested && access && access !== 'auto') url.searchParams.set('access', access);
        const [lng, lat] = center;
        // It opens in the view it was copied from: the 2D map's X-ray, else the model view looking down.
        const mode = context.mode === '2d' ? '2d' : 'model';
        return mapShare.link(url, { ...context, settings: null, rotate: false, mode, at: `${lat},${lng},19`,
            camera: mode === '2d' ? null : { targetLat: lat, targetLng: lng, headingDeg: 0, pitchRad: -1.52,
                range: Math.round(95 + (Number.isFinite(storeyM) ? Math.max(0, storeyM) : 0)) } });
    }

    function offerLink(base, mapShare, context, offer) {
        const [lat, lng] = offer.at.split(',').map(Number);
        const [source] = offer.xrayBuilding.split('::');
        const city = source === 'design' ? context.city : decodeURIComponent(source);
        return link(base, mapShare, { ...context, city }, { building: offer.xrayBuilding, unit: offer.unit,
            suggested: !!offer.access, access: offer.access || 'auto', center: [lng, lat] });
    }

    return { nativeBuilding, designBuilding, designBuildingOf, localDesignBuilding, unappliedDesign, writeXray, storeyStarts, unitsForStorey, read, link, offerLink,
        apartmentLocator, apartmentUnitLocator, apartmentLocation, flatKey, flatHash };
});
