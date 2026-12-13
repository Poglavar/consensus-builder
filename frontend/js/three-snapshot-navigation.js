// Defines map-like 3D camera controls and keeps the scene's data-load anchor fixed while panning.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.__threeSnapshotNavigation = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    function cloneGeometry(geometry) {
        if (!geometry || typeof geometry !== 'object' || !geometry.type) return null;
        try { return JSON.parse(JSON.stringify(geometry)); } catch (_) { return null; }
    }

    function captureSceneLoadAnchor(focusGeometry) {
        return cloneGeometry(focusGeometry);
    }

    // The widest applied-work box a plain 3D entry loads in one request (its diagonal). Past it the
    // buildings of a whole city's worth of scattered proposals would come down at once.
    const MAX_APPLIED_WORK_SPAN_M = 1500;

    // [minLng, minLat, maxLng, maxLat] of a geometry's coordinates, or null.
    function geometryBox(geometry) {
        let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
        const walk = node => {
            if (!Array.isArray(node)) return;
            if (typeof node[0] === 'number') {
                if (Number.isFinite(node[0]) && Number.isFinite(node[1])) {
                    minLng = Math.min(minLng, node[0]); maxLng = Math.max(maxLng, node[0]);
                    minLat = Math.min(minLat, node[1]); maxLat = Math.max(maxLat, node[1]);
                }
                return;
            }
            node.forEach(walk);
        };
        walk(geometry && geometry.coordinates);
        return Number.isFinite(minLng) ? [minLng, minLat, maxLng, maxLat] : null;
    }

    function boxGeometry([w, s, e, n]) {
        return { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] };
    }

    // Metres between two [lng, lat] points (equirectangular; ample for a city-scale box).
    function metresBetween(a, b) {
        const k = Math.PI / 180;
        const x = (b[0] - a[0]) * k * Math.cos(((a[1] + b[1]) / 2) * k);
        const y = (b[1] - a[1]) * k;
        return Math.hypot(x, y) * 6371008.8;
    }

    // Applied work frames the scene only where the user is looking at it: the entry point lies in
    // its box (or within the load radius of it) and the box is small enough to load. Otherwise the
    // scene loads where the 2D map was, as the camera and the trees do: a plan applied across town,
    // or proposals kilometres apart, used to send the buildings there and leave the view empty.
    function appliedWorkFramesEntry(appliedWorkGeometry, entryAnchorGeometry, radiusMeters, maxSpanMeters) {
        const box = geometryBox(appliedWorkGeometry);
        if (!box) return false;
        const [w, s, e, n] = box;
        if (metresBetween([w, s], [e, n]) > maxSpanMeters) return false;
        const anchor = entryAnchorGeometry && entryAnchorGeometry.type === 'Point' ? entryAnchorGeometry.coordinates : null;
        if (!anchor || !Number.isFinite(anchor[0]) || !Number.isFinite(anchor[1])) return true;
        const nearest = [Math.min(Math.max(anchor[0], w), e), Math.min(Math.max(anchor[1], s), n)];
        return metresBetween(anchor, nearest) <= (Number.isFinite(radiusMeters) ? radiusMeters : 0);
    }

    // A focused design takes the rest of the applied work with it when that work lies within the
    // load radius of the design and the two together still fit the span: a plan's other designs
    // around the one in the link get their surroundings too. Work elsewhere leaves the design alone.
    function proposalWithAppliedWork(proposalGeometry, appliedWorkGeometry, radiusMeters, maxSpanMeters) {
        const p = geometryBox(proposalGeometry);
        const a = geometryBox(appliedWorkGeometry);
        if (!p || !a) return proposalGeometry;
        const gapLng = Math.max(0, a[0] - p[2], p[0] - a[2]);
        const gapLat = Math.max(0, a[1] - p[3], p[1] - a[3]);
        const midLat = (Math.max(p[1], a[1]) + Math.min(p[3], a[3])) / 2;
        if (metresBetween([0, midLat], [gapLng, midLat + gapLat]) > (Number.isFinite(radiusMeters) ? radiusMeters : 0)) return proposalGeometry;
        const [w, s, e, n] = [Math.min(p[0], a[0]), Math.min(p[1], a[1]), Math.max(p[2], a[2]), Math.max(p[3], a[3])];
        if (metresBetween([w, s], [e, n]) > maxSpanMeters) return proposalGeometry;
        if (w === p[0] && s === p[1] && e === p[2] && n === p[3]) return proposalGeometry;
        return boxGeometry([w, s, e, n]);
    }

    function resolveSceneLoadGeometry(options = {}) {
        const maxSpan = Number.isFinite(options.maxAppliedWorkSpanMeters) ? options.maxAppliedWorkSpanMeters : MAX_APPLIED_WORK_SPAN_M;
        if (options.proposalGeometry) {
            return proposalWithAppliedWork(options.proposalGeometry, options.appliedWorkGeometry, options.radiusMeters, maxSpan);
        }
        if (options.appliedWorkGeometry
            && appliedWorkFramesEntry(options.appliedWorkGeometry, options.entryAnchorGeometry, options.radiusMeters, maxSpan)) {
            return options.appliedWorkGeometry;
        }
        return options.entryAnchorGeometry || null;
    }

    // Detailed ground and greenery keep the area already read in this scene. Only the
    // camera contribution is clipped, so a distant pan cannot extend the read across a region.
    const MAX_SCENERY_HALF_SIDE_M = 2500;
    function resolveSceneryQuery({ buildingBounds, previousBounds, camera, anchorGeometry, radiusMeters }) {
        const boxes = [buildingBounds, previousBounds].filter(Boolean);
        if (camera) {
            const { lat, lng } = camera.origin;
            const dLat = MAX_SCENERY_HALF_SIDE_M / 110570;
            const dLng = MAX_SCENERY_HALF_SIDE_M / (111320 * Math.cos(lat * Math.PI / 180));
            const [w, s, e, n] = camera.bounds;
            const local = [Math.max(w, lng - dLng), Math.max(s, lat - dLat), Math.min(e, lng + dLng), Math.min(n, lat + dLat)];
            if (local[0] < local[2] && local[1] < local[3]) boxes.push(local);
        }
        if (!boxes.length) return { bounds: null, queryGeometry: anchorGeometry, buffer: radiusMeters };
        const bounds = [
            Math.min(...boxes.map(box => box[0])), Math.min(...boxes.map(box => box[1])),
            Math.max(...boxes.map(box => box[2])), Math.max(...boxes.map(box => box[3]))
        ];
        return { bounds, queryGeometry: boxGeometry(bounds), buffer: 0 };
    }

    // Use the frozen data anchor, not the movable camera target. The outline lies the radius away
    // from the anchor's bounds — a circle around a point, a rounded box around a design — in
    // geographic metres, so it keeps its size at latitudes where Mercator stretches the scene.
    // Outer and inner rings have the same vertex count, so the border band pairs them index by index.
    const PREVIEW_STEPS_PER_CORNER = 24;
    function buildLoadRadiusPreview(geometry, radiusMeters, geo) {
        if (!geometry || !Number.isFinite(radiusMeters) || radiusMeters <= 0) return null;
        const box = geometryBox(geometry);
        if (!box) return null;
        const [w, s, e, n] = box;
        // Clockwise from the north-east corner; each corner sweeps a quarter turn of bearings.
        const corners = [[e, n], [e, s], [w, s], [w, n]];
        const outline = radius => {
            const ring = [];
            corners.forEach((corner, c) => {
                for (let k = 0; k < PREVIEW_STEPS_PER_CORNER; k++) {
                    const bearing = c * 90 + (90 * k) / PREVIEW_STEPS_PER_CORNER;
                    ring.push(geo.destination(corner, radius, bearing > 180 ? bearing - 360 : bearing, { units: 'meters' }).geometry.coordinates);
                }
            });
            ring.push(ring[0].slice());
            return ring;
        };
        return {
            center: { lng: (w + e) / 2, lat: (s + n) / 2 },
            radiusMeters,
            ring: outline(radiusMeters),
            innerRing: outline(Math.max(radiusMeters * 0.5, radiusMeters - Math.max(1.5, radiusMeters * 0.0075)))
        };
    }

    function configurePannableOrbitControls(controls, three) {
        if (!controls) return null;
        controls.enablePan = true;
        controls.enableRotate = true;
        controls.enableZoom = true;
        // Damping applies only a fraction of each pointer delta immediately, which makes a map pan
        // feel slow on press and continue drifting after release. 3D navigation should track the
        // pointer one-for-one and stop the instant the gesture ends.
        controls.enableDamping = false;
        controls.dampingFactor = 0;
        controls.screenSpacePanning = false;
        controls.panSpeed = 1.25;
        if (controls.mouseButtons && three?.MOUSE) {
            controls.mouseButtons.LEFT = three.MOUSE.PAN;
            controls.mouseButtons.MIDDLE = three.MOUSE.DOLLY;
            controls.mouseButtons.RIGHT = three.MOUSE.ROTATE;
            // Ctrl/Cmd held = left-drag rotates/tilts. Made explicit instead of relying on
            // OrbitControls' internal modifier flip: macOS turns ctrl+left-click into a
            // right-click at the browser level, and how that emulation meets the pointer-event
            // handling has shifted across three versions.
            const setRotateModifier = (on) => {
                controls.mouseButtons.LEFT = on ? three.MOUSE.ROTATE : three.MOUSE.PAN;
            };
            if (typeof window !== 'undefined') {
                window.addEventListener('keydown', (e) => {
                    if (e.ctrlKey || e.metaKey) setRotateModifier(true);
                });
                window.addEventListener('keyup', (e) => {
                    if (!e.ctrlKey && !e.metaKey) setRotateModifier(false);
                });
                window.addEventListener('blur', () => setRotateModifier(false));
            }
        }
        if (controls.touches && three?.TOUCH) {
            controls.touches.ONE = three.TOUCH.PAN;
            controls.touches.TWO = three.TOUCH.DOLLY_ROTATE;
        }
        return controls;
    }

    function resolveExitMapCenter(target, xyToLatLng) {
        if (!target || !Number.isFinite(target.x) || !Number.isFinite(target.y)) return null;
        if (typeof xyToLatLng !== 'function') return null;
        const center = xyToLatLng(target.x, target.y);
        if (!center || !Number.isFinite(center.lat) || !Number.isFinite(center.lng)) return null;
        return { lat: center.lat, lng: center.lng };
    }

    // The real ground extent of a perspective camera. LoadView.ofCamera deliberately uses a
    // compact, target-centred map rectangle, which is appropriate for parcel and plan reads but
    // clips geography near a tilted horizon. This intersects z = 0 with the finite camera frustum
    // itself, including the far-plane edge. `xyToLatLng` converts the scene's Mercator XY to the
    // application's WGS84 coordinates.
    function groundFootprint(camera, three, xyToLatLng) {
        if (!camera || !three?.Vector3 || typeof xyToLatLng !== 'function') return null;
        try { camera.updateMatrixWorld?.(); camera.updateProjectionMatrix?.(); } catch (_) { return null; }
        let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
        const corners = [-1, 1].flatMap(z => [-1, 1].flatMap(y => [-1, 1].map(x => new three.Vector3(x, y, z).unproject(camera))));
        // z, y, x nesting makes each depth plane a four-corner ring. The four connecting edges
        // complete the finite frustum. A plane cutting a convex frustum meets at least two edges.
        const edges = [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4],
            [0, 4], [1, 5], [2, 6], [3, 7]];
        const add = point => {
            const latLng = xyToLatLng(point.x, point.y);
            const lng = latLng?.lng, lat = latLng?.lat;
            if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
            west = Math.min(west, lng); south = Math.min(south, lat);
            east = Math.max(east, lng); north = Math.max(north, lat);
        };
        for (const [from, to] of edges) {
            const a = corners[from], b = corners[to];
            const dz = b.z - a.z;
            if (Math.abs(dz) < 1e-9) continue;
            const t = -a.z / dz;
            if (t < 0 || t > 1) continue;
            add(a.clone().lerp(b, t));
        }
        return Number.isFinite(west) && east > west && north > south ? [west, south, east, north] : null;
    }

    // How far the 3D camera may zoom out, in true metres from its target, per view. Model-view
    // regional water follows the visible ground, so the view can include an entire large lake (and
    // OrbitControls' default of Infinity zoomed into a black void with no obvious way back). Google's
    // photo tiles stream at any distance, so the photo view reaches the whole region. Fixed per view,
    // not derived from the 2D view at entry, which capped a city opened at zoom 18 at 1.5 km.
    const MAX_ORBIT_DISTANCE_M = Object.freeze({ model: 250000, photo: 25000 });

    // The same ceiling in scene units: scene XY is EPSG:3857, inflated by 1/cos(latitude).
    function maxOrbitDistance(view, originLat) {
        const metres = MAX_ORBIT_DISTANCE_M[view];
        if (!metres) throw new Error(`Unknown 3D view "${view}".`);
        if (typeof originLat !== 'number' || !Number.isFinite(originLat)) throw new Error('maxOrbitDistance needs the scene origin latitude.');
        return metres / Math.max(0.1, Math.cos(originLat * Math.PI / 180));
    }

    return {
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
    };
});
