// Unit tests for map-style 3D panning and the fixed data-query anchor used during a scene session.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

const require = createRequire(import.meta.url);
const turf = require('@turf/turf');
const {
    MAX_ORBIT_DISTANCE_M,
    maxOrbitDistance,
    MAX_APPLIED_WORK_SPAN_M,
    captureSceneLoadAnchor,
    resolveSceneLoadGeometry,
    resolveSceneryQuery,
    buildLoadRadiusPreview,
    configurePannableOrbitControls,
    resolveExitMapCenter,
    groundFootprint
} = require('../../frontend/js/three-snapshot-navigation.js');
const threeModeSource = readFileSync(new URL('../../frontend/js/three-mode.js', import.meta.url), 'utf8');

describe('3D ground and greenery queries', () => {
    const origin = { lat: 30.264, lng: -97.746 };
    const buildingBounds = [-97.748, 30.262, -97.744, 30.266];

    it('keeps the previous camera area when zooming in and expands it for arriving buildings', () => {
        const bounds = [-97.759, 30.2525, -97.733, 30.2755];
        const first = resolveSceneryQuery({ buildingBounds, camera: { origin, bounds } });
        expect(first.bounds).toEqual(bounds);
        expect(turf.bbox(first.queryGeometry)).toEqual(bounds);
        expect(first.buffer).toBe(0);
        const closer = { origin, bounds: [-97.747, 30.263, -97.745, 30.265] };
        expect(resolveSceneryQuery({ buildingBounds, previousBounds: first.bounds, camera: closer })).toEqual(first);
        const wider = resolveSceneryQuery({ buildingBounds: [-97.8, 30.26, -97.74, 30.28], previousBounds: first.bounds });
        expect(turf.bbox(wider.queryGeometry)).toEqual([-97.8, 30.2525, -97.733, 30.28]);
        expect(first.bounds).toEqual(bounds);
    });

    it('limits the camera contribution to 2.5 km on every side of the scene origin', () => {
        const camera = { origin, bounds: [-97.9, 30.1, -97.6, 30.4] };
        const [w, s, e, n] = resolveSceneryQuery({ buildingBounds, camera }).bounds;
        const metresPerDegree = 111320 * Math.cos(origin.lat * Math.PI / 180);
        expect((origin.lng - w) * metresPerDegree).toBeCloseTo(2500);
        expect((e - origin.lng) * metresPerDegree).toBeCloseTo(2500);
        expect((origin.lat - s) * 110570).toBeCloseTo(2500);
        expect((n - origin.lat) * 110570).toBeCloseTo(2500);
    });

    it('ignores a distant camera and falls back to the anchor and radius only without local bounds', () => {
        const camera = { origin, bounds: [-98.2, 30.1, -98.1, 30.2] };
        const anchorGeometry = { type: 'Point', coordinates: [origin.lng, origin.lat] };
        const fallback = { anchorGeometry, radiusMeters: 300 };
        expect(resolveSceneryQuery({ ...fallback, buildingBounds }).bounds).toEqual(buildingBounds);
        expect(resolveSceneryQuery({ ...fallback, previousBounds: buildingBounds, camera }).bounds).toEqual(buildingBounds);
        expect(resolveSceneryQuery({ ...fallback, camera })).toEqual({ bounds: null, queryGeometry: anchorGeometry, buffer: 300 });
    });
});

describe('3D snapshot navigation', () => {
    it('caps zooming out per view: 250 km in model view, 25 km in photo view, in scene units', () => {
        expect(MAX_ORBIT_DISTANCE_M).toEqual({ model: 250000, photo: 25000 });
        expect(maxOrbitDistance('model', 0)).toBeCloseTo(250000, 6);
        // Scene XY is Mercator-inflated: at 60 degrees one true metre is two scene units.
        expect(maxOrbitDistance('photo', 60)).toBeCloseTo(50000, 6);
        expect(maxOrbitDistance('model', 43.6)).toBeGreaterThan(maxOrbitDistance('photo', 43.6));
        expect(() => maxOrbitDistance('globe', 45)).toThrow(/Unknown 3D view/);
        expect(() => maxOrbitDistance('model', null)).toThrow(/origin latitude/);
    });

    it('traces perspective screen edges to their actual ground footprint', () => {
        const camera = new THREE.PerspectiveCamera(60, 1, 1, 500);
        camera.position.set(0, 0, 100);
        camera.lookAt(0, 0, 0);
        const box = groundFootprint(camera, THREE, (x, y) => ({ lng: x, lat: y }));
        expect(box).not.toBeNull();
        expect(box[0]).toBeCloseTo(-57.735, 2);
        expect(box[1]).toBeCloseTo(-57.735, 2);
        expect(box[2]).toBeCloseTo(57.735, 2);
        expect(box[3]).toBeCloseTo(57.735, 2);
    });

    it('uses the true far-plane edge when an oblique camera sees ground below the horizon', () => {
        const camera = new THREE.PerspectiveCamera(60, 16 / 9, 1, 300);
        camera.position.set(0, -20, 20);
        camera.lookAt(0, 400, 0);
        const box = groundFootprint(camera, THREE, (x, y) => ({ lng: x, lat: y }));
        expect(box).not.toBeNull();
        // The finite far-plane crossing preserves distant geography below a sky-facing upper edge.
        expect(box[3]).toBeGreaterThan(150);
        expect(box[2] - box[0]).toBeGreaterThan(100);
        expect(groundFootprint(camera, THREE, () => null)).toBeNull();
    });

    it('returns no footprint when the finite frustum contains sky only', () => {
        const camera = new THREE.PerspectiveCamera(40, 16 / 9, 1, 300);
        camera.position.set(0, 0, 20);
        camera.lookAt(0, 100, 500);
        expect(groundFootprint(camera, THREE, (x, y) => ({ lng: x, lat: y }))).toBeNull();
    });

    it('three-mode applies the per-view ceiling on entry and on every model/photo switch', () => {
        const switchBody = threeModeSource.slice(threeModeSource.indexOf('window.setRealisticLayerActive = function'));
        expect(switchBody.slice(0, 200)).toContain('applyOrbitDistanceLimit();');
        expect(threeModeSource).toMatch(/maxOrbitDistance\(realisticLayerActive \? 'photo' : 'model'/);
        expect(threeModeSource).not.toMatch(/maxDistance = Math\.max\(1500/);
    });

    it('maps the primary pointer gesture to pan while retaining rotate and zoom', () => {
        const three = {
            MOUSE: { PAN: 10, DOLLY: 11, ROTATE: 12 },
            TOUCH: { PAN: 20, DOLLY_ROTATE: 21 }
        };
        const controls = { mouseButtons: {}, touches: {} };

        expect(configurePannableOrbitControls(controls, three)).toBe(controls);
        expect(controls).toMatchObject({
            enablePan: true,
            enableRotate: true,
            enableZoom: true,
            enableDamping: false,
            dampingFactor: 0,
            screenSpacePanning: false,
            panSpeed: 1.25,
            mouseButtons: { LEFT: 10, MIDDLE: 11, RIGHT: 12 },
            touches: { ONE: 20, TWO: 21 }
        });
    });

    it('hands map gestures to one controller while storeys, editing and walking retain their selections', () => {
        const loader = readFileSync(new URL('../../frontend/js/map-mode-loader.js', import.meta.url), 'utf8');
        expect(loader).toMatch(/camera-input\.js[\s\S]*three-mode\.js/);
        expect(threeModeSource).toContain('window.ZagrebNavigation.attachOrbitNavigation(');
        expect(threeModeSource).toContain('enabled: () => isActive && !storeyDrag');
        expect(threeModeSource).toContain('if (walkPickActive) walkPickClickHandler?.(click)');
        expect(threeModeSource).toContain('evt.target === renderer?.domElement');
        expect(threeModeSource).toContain('controls.navigation?.destroy()');
    });

    it('keeps a cloned entry anchor instead of following later camera movement', () => {
        const focus = { type: 'Point', coordinates: [15.97, 45.81] };
        const anchor = captureSceneLoadAnchor(focus);
        focus.coordinates[0] = 16.5;

        expect(anchor).toEqual({ type: 'Point', coordinates: [15.97, 45.81] });
        expect(resolveSceneLoadGeometry({ entryAnchorGeometry: anchor })).toBe(anchor);
    });

    // A box around [lng, lat] about `halfM` metres to each side (Zagreb's latitude).
    const boxAround = ([lng, lat], halfM) => {
        const dLat = halfM / 111195, dLng = halfM / (111195 * Math.cos(lat * Math.PI / 180));
        return { type: 'Polygon', coordinates: [[[lng - dLng, lat - dLat], [lng + dLng, lat - dLat], [lng + dLng, lat + dLat], [lng - dLng, lat + dLat], [lng - dLng, lat - dLat]]] };
    };

    it('prefers a focused proposal, then applied work the view is on, before the entry anchor', () => {
        const proposal = { type: 'Polygon', coordinates: [] };
        const anchor = { type: 'Point', coordinates: [15.977, 45.805] };
        const applied = boxAround([15.978, 45.805], 300);

        expect(resolveSceneLoadGeometry({ proposalGeometry: proposal, appliedWorkGeometry: applied, entryAnchorGeometry: anchor, radiusMeters: 300 })).toBe(proposal);
        expect(resolveSceneLoadGeometry({ appliedWorkGeometry: applied, entryAnchorGeometry: anchor, radiusMeters: 300 })).toBe(applied);
        expect(resolveSceneLoadGeometry({ entryAnchorGeometry: anchor })).toBe(anchor);
    });

    it('widens a focused design to the applied work around it, but not to work elsewhere or too wide', () => {
        // Blok 2 of the Borovje plan, focused, with the rest of the plan applied around it.
        const blok = boxAround([16.008, 45.787], 85);
        const plan = boxAround([16.009, 45.788], 400);
        const loaded = resolveSceneLoadGeometry({ proposalGeometry: blok, appliedWorkGeometry: plan, radiusMeters: 300 });
        const box = g => { const xs = g.coordinates[0].map(c => c[0]), ys = g.coordinates[0].map(c => c[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
        expect(box(loaded)).toEqual([box(plan)[0], box(plan)[1], box(plan)[2], box(plan)[3]]);
        // Applied work only partly beside the design: the box spans both.
        const east = boxAround([16.008 + 450 / (111195 * Math.cos(45.787 * Math.PI / 180)), 45.787], 100);
        const both = resolveSceneLoadGeometry({ proposalGeometry: blok, appliedWorkGeometry: east, radiusMeters: 300 });
        expect(box(both)[0]).toBeCloseTo(box(blok)[0], 9);
        expect(box(both)[2]).toBeCloseTo(box(east)[2], 9);
        // The design alone when the applied work is only the design itself.
        expect(resolveSceneLoadGeometry({ proposalGeometry: blok, appliedWorkGeometry: blok, radiusMeters: 300 })).toBe(blok);
        // Work across town (the city centre, ~2.4 km west) or a box past the span leaves the design alone.
        expect(resolveSceneLoadGeometry({ proposalGeometry: blok, appliedWorkGeometry: boxAround([15.977, 45.805], 200), radiusMeters: 300 })).toBe(blok);
        expect(resolveSceneLoadGeometry({ proposalGeometry: blok, appliedWorkGeometry: boxAround([16.008, 45.787], 700), radiusMeters: 300 })).toBe(blok);
    });

    it('loads where the view is when the applied work lies elsewhere or spans too far to load', () => {
        // The view in the city centre; a plan applied in Borovje, about 3.5 km east.
        const centre = { type: 'Point', coordinates: [15.977, 45.805] };
        const borovje = boxAround([16.022, 45.802], 250);
        expect(resolveSceneLoadGeometry({ appliedWorkGeometry: borovje, entryAnchorGeometry: centre, radiusMeters: 300 })).toBe(centre);
        // Just outside the box but within the load radius still frames the plan.
        const besideBorovje = { type: 'Point', coordinates: [16.022 + 400 / (111195 * Math.cos(45.802 * Math.PI / 180)), 45.802] };
        expect(resolveSceneLoadGeometry({ appliedWorkGeometry: borovje, entryAnchorGeometry: besideBorovje, radiusMeters: 300 })).toBe(borovje);
        // Proposals kilometres apart: their box contains the view, but it is too large to load at once.
        const scattered = { type: 'MultiPolygon', coordinates: [boxAround([15.95, 45.79], 50).coordinates, boxAround([16.05, 45.83], 50).coordinates] };
        expect(resolveSceneLoadGeometry({ appliedWorkGeometry: scattered, entryAnchorGeometry: { type: 'Point', coordinates: [16.0, 45.81] }, radiusMeters: 300 })).toEqual({ type: 'Point', coordinates: [16.0, 45.81] });
        expect(MAX_APPLIED_WORK_SPAN_M).toBe(1500);
    });

    it.each([0, 45, 70])('draws the selected metre radius around a frozen anchor at latitude %s', lat => {
        const anchor = { type: 'Point', coordinates: [12, lat] };
        const original = structuredClone(anchor);
        for (const radius of [100, 300, 500]) {
            const preview = buildLoadRadiusPreview(anchor, radius, turf);
            expect(preview.center).toEqual({ lng: 12, lat });
            expect(preview.ring).toHaveLength(97);
            expect(preview.ring[0]).toEqual(preview.ring.at(-1));
            for (const point of preview.ring) {
                expect(turf.distance(anchor.coordinates, point, { units: 'meters' })).toBeCloseTo(radius, 5);
            }
            for (const point of preview.innerRing) {
                expect(turf.distance(anchor.coordinates, point, { units: 'meters' })).toBeLessThan(radius);
            }
        }
        expect(anchor).toEqual(original);
    });

    it('draws a focused design\'s radius from its edges, not its centre, and rejects absent or invalid radii', () => {
        // About 790 × 2,220 m: a circle of 300 m around its centre would not even hold the design.
        const geometry = turf.bboxPolygon([12, 45, 12.01, 45.02]).geometry;
        const preview = buildLoadRadiusPreview(geometry, 300, turf);
        expect(preview.center.lng).toBeCloseTo(12.005, 10);
        expect(preview.center.lat).toBeCloseTo(45.01, 10);
        expect(preview.ring).toHaveLength(97);
        expect(preview.ring[0]).toEqual(preview.ring.at(-1));
        expect(preview.innerRing).toHaveLength(preview.ring.length);
        const corners = [[12, 45], [12.01, 45], [12.01, 45.02], [12, 45.02]];
        const outline = turf.polygon([preview.ring]);
        for (const corner of corners) expect(turf.booleanPointInPolygon(corner, outline)).toBe(true);
        // Every outline vertex lies on a corner arc, exactly the radius from the nearest corner.
        for (const point of preview.ring) {
            const nearest = Math.min(...corners.map(corner => turf.distance(corner, point, { units: 'meters' })));
            expect(nearest).toBeCloseTo(300, 5);
        }
        // The edges run the radius outside the design: due east of its east edge, due south of its south edge.
        const east = Math.max(...preview.ring.map(p => p[0]));
        const south = Math.min(...preview.ring.map(p => p[1]));
        expect(turf.distance([12.01, 45.01], [east, 45.01], { units: 'meters' })).toBeCloseTo(300, 0);
        expect(turf.distance([12.005, 45], [12.005, south], { units: 'meters' })).toBeCloseTo(300, 0);
        for (const radius of [0, -1, NaN, Infinity]) expect(buildLoadRadiusPreview(geometry, radius, turf)).toBeNull();
        expect(buildLoadRadiusPreview(null, 300, turf)).toBeNull();
    });

    it('returns the geographic center represented by the current 3D target', () => {
        const seen = [];
        const center = resolveExitMapCenter({ x: 125, y: -80, z: 40 }, (x, y) => {
            seen.push([x, y]);
            return { lat: 45.81, lng: 15.97 };
        });

        expect(seen).toEqual([[125, -80]]);
        expect(center).toEqual({ lat: 45.81, lng: 15.97 });
    });

    it('does not move the 2D map for an invalid 3D target', () => {
        expect(resolveExitMapCenter(null, () => ({ lat: 1, lng: 2 }))).toBeNull();
        expect(resolveExitMapCenter({ x: NaN, y: 0 }, () => ({ lat: 1, lng: 2 }))).toBeNull();
        expect(resolveExitMapCenter({ x: 0, y: 0 }, () => null)).toBeNull();
    });

    it('keeps parcel data events out of an active scene and hands the 3D target to Leaflet on exit', () => {
        expect(threeModeSource).not.toContain("addEventListener('parcelDataLoaded'");
        expect(threeModeSource).toContain('snapshotNavigation.resolveExitMapCenter(');
        expect(threeModeSource).toContain('map.setView([exitMapCenter.lat, exitMapCenter.lng], zoom, { animate: false });');
    });

    it('starts the nearby-building query from the frozen entry anchor before parcel rendering', () => {
        const initScene = threeModeSource.slice(
            threeModeSource.indexOf('    async function initScene()'),
            threeModeSource.indexOf('    function startLoop()')
        );
        expect(initScene).toMatch(
            /captureSceneLoadGeometry\(\);[\s\S]*?ensureNearbyProposalBuildings\(\);[\s\S]*?const parcelGeneration = \+\+parcelGroundGeneration;[\s\S]*?await buildParcels3D\(flatGroup,\s*parcelGeneration,\s*isCurrent\);/
        );
    });
});
