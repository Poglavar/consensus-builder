// Drawings in the 3D model view that move with an editor's state rather than with the scene: a
// garden's day played from Effects on neighbours (its garden points in sun or shade at each step) and a
// street code's light planes for the building picked in the agreement editor's code check. Split out
// of three-mode.js, which attaches it with the scene's helpers (attach) and calls sync() when a scene
// is entered; each drawing also follows its own event (neighbourEffectsDayChanged, lightPlanesChanged).
(function (root) {
    'use strict';
    let ctx = null;

    // A garden's day played from Effects on neighbours (effects-advisor.js day()): the plot's garden
    // points in sun (the sun's colour), lost to the design's shadow (danger), gained (success) or in
    // shade (muted), on the ground. The sun itself moves through three-sun.js; a step only rewrites
    // the points' colours, so the drawing is built once per plot.
    let neighbourDayPoints = null;
    function syncNeighbourDay3D() {
        const THREE = ctx.three(), scene = ctx.scene(), isActive = ctx.isActive();
        const shown = window.NeighbourEffectsAdvisor?.day?.();
        const key = shown ? `${shown.lotId}|${shown.points.length}` : null;
        if (neighbourDayPoints && (!isActive || !scene || neighbourDayPoints.parent !== scene || neighbourDayPoints.userData.neighbourEffectDay.key !== key)) {
            neighbourDayPoints.removeFromParent();
            neighbourDayPoints.geometry.dispose();
            neighbourDayPoints.material.dispose();
            neighbourDayPoints = null;
            ctx.invalidate();
        }
        if (!shown || !isActive || !scene) return;
        const style = getComputedStyle(document.documentElement);
        const colours = { sun: style.getPropertyValue('--cb-sun-noon').trim(), lost: style.getPropertyValue('--cb-danger').trim(),
            gained: style.getPropertyValue('--cb-success').trim(), shade: style.getPropertyValue('--cb-text-muted').trim() };
        if (!neighbourDayPoints) {
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(shown.points.flatMap(([lng, lat]) => [...ctx.coordsToXY([lng, lat]), 0.2]), 3));
            geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(shown.points.length * 3), 3));
            neighbourDayPoints = new THREE.Points(geometry, new THREE.PointsMaterial({ vertexColors: true, size: 7, sizeAttenuation: false,
                depthWrite: false, toneMapped: false }));
            neighbourDayPoints.name = 'neighbour-effects-day';
            neighbourDayPoints.renderOrder = 9998;
            neighbourDayPoints.raycast = () => {};
            neighbourDayPoints.userData.neighbourEffectDay = { key };
            scene.add(neighbourDayPoints);
        }
        const colour = new THREE.Color(), attribute = neighbourDayPoints.geometry.getAttribute('color');
        const counts = { sun: 0, lost: 0, gained: 0, shade: 0 };
        shown.states.forEach((state, i) => { colour.set(colours[state]); attribute.setXYZ(i, colour.r, colour.g, colour.b); counts[state]++; });
        attribute.needsUpdate = true;
        Object.assign(neighbourDayPoints.userData.neighbourEffectDay, { instant: shown.instant, counts });
        ctx.invalidate();
    }

    // A street code's light planes for the building picked in the agreement editor's code check
    // (planning/light-plane-view.js): each plane a see-through surface rising from its base at its
    // angle, brightest at the base and fading upward like a pillar of light, its base a solid line, and
    // the part of the building through it in red boxes of the check's step (orange where its existing
    // volume, of unknown height, may reach that high), in the palette's info, danger and warning
    // colours. Framed when picked.
    let lightPlanesGroup = null;
    function syncLightPlanes3D(event) {
        const THREE = ctx.three(), scene = ctx.scene(), isActive = ctx.isActive();
        if (lightPlanesGroup) {
            ctx.clearGroupChildren(lightPlanesGroup);
            lightPlanesGroup.removeFromParent();
            lightPlanesGroup = null;
            ctx.invalidate();
        }
        const shown = window.LightPlaneView?.current?.();
        if (!isActive || !scene || !shown?.planes.length) return;
        const style = getComputedStyle(document.documentElement);
        const planeColour = new THREE.Color(style.getPropertyValue('--cb-info').trim());
        const breachColour = new THREE.Color(style.getPropertyValue('--cb-danger').trim());
        const uncertainColour = new THREE.Color(style.getPropertyValue('--cb-warning').trim());
        lightPlanesGroup = new THREE.Group();
        lightPlanesGroup.name = 'light-planes';
        const at = ([lng, lat], z) => { const [x, y] = ctx.coordsToXY([lng, lat]); return [x, y, z]; };
        const add = (object, kind) => {
            ctx.markOwnedGeometry(object, object.geometry);
            ctx.markOwnedMaterial(object, object.material);
            object.userData.lightPlane = kind;
            object.raycast = () => {};
            lightPlanesGroup.add(object);
        };
        const extent = [];
        for (const plane of shown.planes) {
            if (plane.surface) {
                const positions = [], colours = [];
                const source = plane.surface.positions;
                for (let i = 0; i < source.length; i += 3) {
                    positions.push(...at([source[i], source[i + 1]], source[i + 2]));
                    // The glow: brightest at the base, a sixth of it at the top, added to what lies behind.
                    const rise = plane.capM > 0 ? Math.min(1, Math.max(0, source[i + 2] / plane.capM)) : 0;
                    colours.push(planeColour.r, planeColour.g, planeColour.b, 0.6 - 0.5 * rise);
                }
                const geometry = new THREE.BufferGeometry();
                geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
                geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 4));
                geometry.setIndex(plane.surface.indices);
                const surface = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true,
                    blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
                surface.renderOrder = 9993;
                add(surface, { plane: plane.name, part: 'surface' });
                // Rungs every 2 m of height across the surface, so its slope reads in a still view.
                const rungs = [], index = plane.surface.indices;
                for (let t = 0; t < index.length; t += 3) {
                    const corners = [index[t], index[t + 1], index[t + 2]].map(k => positions.slice(k * 3, k * 3 + 3));
                    const zs = corners.map(corner => corner[2]);
                    for (let level = 2 * Math.ceil(Math.min(...zs) / 2); level < Math.max(...zs) && level < plane.capM; level += 2) {
                        const cut = [];
                        for (const [u, v] of [[0, 1], [1, 2], [2, 0]]) {
                            const [p, q] = [corners[u], corners[v]];
                            if ((p[2] - level) * (q[2] - level) < 0) { const f = (level - p[2]) / (q[2] - p[2]); cut.push(p[0] + f * (q[0] - p[0]), p[1] + f * (q[1] - p[1]), level); }
                        }
                        if (cut.length === 6) rungs.push(...cut);
                    }
                }
                if (rungs.length) {
                    const rungGeometry = new THREE.BufferGeometry();
                    rungGeometry.setAttribute('position', new THREE.Float32BufferAttribute(rungs, 3));
                    const rungLines = new THREE.LineSegments(rungGeometry, new THREE.LineBasicMaterial({ color: planeColour, transparent: true, opacity: 0.7,
                        depthWrite: false, toneMapped: false }));
                    rungLines.renderOrder = 9994;
                    add(rungLines, { plane: plane.name, part: 'rungs' });
                }
            }
            if (plane.lines.length) {
                const geometry = new THREE.LineSegmentsGeometry();
                geometry.setPositions(plane.lines.flatMap(([a, b]) => [...at(a, 0.15), ...at(b, 0.15)]));
                const base = new THREE.LineSegments2(geometry, new THREE.LineMaterial({ color: planeColour, linewidth: 4,
                    transparent: true, depthWrite: false, toneMapped: false }));
                base.renderOrder = 9994;
                add(base, { plane: plane.name, part: 'base' });
                for (const [a] of plane.lines) extent.push(a);
            }
            // One box per point through the plane, from the plane (or the kept volume) to just over the
            // top: red, or orange where the building's existing volume, of unknown height, may reach that high.
            for (const [rows, part, colour] of [[plane.breaches, 'breach', breachColour], [plane.uncertain, 'uncertain', uncertainColour]]) {
                if (!rows.length) continue;
                const half = plane.stepM / 2, positions = [], indices = [];
                const faces = [[0, 1, 2, 0, 2, 3], [4, 6, 5, 4, 7, 6], [0, 4, 5, 0, 5, 1], [1, 5, 6, 1, 6, 2], [2, 6, 7, 2, 7, 3], [3, 7, 4, 3, 4, 0]].flat();
                for (const { at: point, fromM, topM } of rows) {
                    const [x, y] = ctx.coordsToXY(point), first = positions.length / 3;
                    for (const z of [fromM, topM + 0.05]) positions.push(x - half, y - half, z, x + half, y - half, z, x + half, y + half, z, x - half, y + half, z);
                    for (const index of faces) indices.push(first + index);
                    extent.push(point);
                }
                const geometry = new THREE.BufferGeometry();
                geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
                geometry.setIndex(indices);
                const boxes = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.85,
                    side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: false }));
                boxes.renderOrder = 9995;
                add(boxes, { plane: plane.name, part, points: rows.length });
            }
        }
        scene.add(lightPlanesGroup);
        // Picked: the camera keeps its heading and tilt and comes in until the planes fill the view.
        if (event?.detail?.reveal && extent.length) ctx.frameIsolatedFeatures([{ type: 'Feature', properties: {}, geometry: { type: 'MultiPoint', coordinates: extent } }]);
        ctx.invalidate();
    }

    function focusNeighbourPlot3D(event) {
        if (!ctx?.isActive?.()) return;
        const geometry = event?.detail?.geometry;
        if (!geometry) return;
        ctx.frameIsolatedFeatures([{ type: 'Feature', properties: {}, geometry }]);
        ctx.invalidate();
    }

    // ctx: { three(), scene(), isActive(), coordsToXY, markOwnedGeometry, markOwnedMaterial,
    //        clearGroupChildren, invalidate, frameIsolatedFeatures }
    function attach(context) {
        ctx = context;
        root.addEventListener('neighbourEffectsDayChanged', syncNeighbourDay3D);
        root.addEventListener('lightPlanesChanged', syncLightPlanes3D);
        root.addEventListener('neighbourEffectsFocus', focusNeighbourPlot3D);
    }
    // A scene was entered: both drawings as they stand.
    function sync() {
        if (!ctx) return;
        syncNeighbourDay3D();
        syncLightPlanes3D();
    }
    root.__threeEffectDrawings = { attach, sync };
})(window);
