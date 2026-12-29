// Existing rail renderers for the 3D view: heavy rail becomes a concrete viaduct, while OSM
// tram alignments become a paved surface trackbed with twin rails. The viaduct was
// ported from zagreb-isochrone's tram sim
// (station-3d/world/elevated-rail.js) and remapped to this scene's frame: ground = XY (from
// latLngToXY / Web Mercator), height = +Z. Merge-free on purpose: every part is one
// InstancedMesh, so the global THREE bundle needs no BufferGeometryUtils addon.
(function attachElevatedRail3D(global) {
    'use strict';

    // Dimensions follow the tram sim's viaduct (deck ~7.5 m up, 30 m pillar bays).
    const DECK_TOP_Z = 7.5;
    const DECK_THICK = 1.0;
    const PILLAR_HEIGHT = 6.15;
    const CAP_HEIGHT = 0.35;
    const DECK_WIDTH = 3.4;
    const RAIL_GAUGE = 1.435;
    const RAIL_W = 0.10;
    const RAIL_H = 0.12;
    const PILLAR_SPACING = 30;
    // Surface tracks: the bed's top and the foot of its edge, and the head of a rail.
    const SURFACE_BED_Z = 0.35;
    const SURFACE_BED_FOOT_Z = 0.29;
    const SURFACE_RAIL_W = 0.07;
    const SLEEPER_PITCH = 0.62;
    const SLEEPER_WIDTH = 0.24;
    const SLEEPER_LENGTH = 2.6;

    const COLOR_CONCRETE = 0xb8b6ad;
    const COLOR_CONCRETE_CAP = 0xa6a49b;
    const COLOR_STEEL = 0x6b7280;
    const COLOR_RAIL = 0x9aa1ab;
    const COLOR_TRAM_PAVING = 0x8a8c8a;
    const COLOR_BALLAST = 0x9a9488;

    // Resample one projected polyline at uniform arc length. Returns ordered samples
    // [{x, y}] including both endpoints, so girders reach the ends of every way.
    function resampleXY(points, spacing) {
        const samples = [];
        if (!Array.isArray(points) || points.length < 2) return samples;
        samples.push({ x: points[0][0], y: points[0][1] });
        let carried = 0;
        for (let i = 0; i < points.length - 1; i++) {
            const x1 = points[i][0];
            const y1 = points[i][1];
            const x2 = points[i + 1][0];
            const y2 = points[i + 1][1];
            const len = Math.hypot(x2 - x1, y2 - y1);
            if (len < 1e-9) continue;
            let dist = spacing - carried;
            while (dist <= len) {
                samples.push({ x: x1 + ((x2 - x1) * dist) / len, y: y1 + ((y2 - y1) * dist) / len });
                dist += spacing;
            }
            carried = len - (dist - spacing);
        }
        const lastPoint = points[points.length - 1];
        const lastSample = samples[samples.length - 1];
        if (Math.hypot(lastPoint[0] - lastSample.x, lastPoint[1] - lastSample.y) > 1) {
            samples.push({ x: lastPoint[0], y: lastPoint[1] });
        }
        return samples;
    }

    function geometryLineParts(geometry) {
        if (!geometry) return [];
        if (geometry.type === 'LineString') return [geometry.coordinates || []];
        if (geometry.type === 'MultiLineString') return geometry.coordinates || [];
        return [];
    }

    function segmentDistanceToOrigin(ax, ay, bx, by) {
        const dx = bx - ax;
        const dy = by - ay;
        const lengthSq = dx * dx + dy * dy;
        const t = lengthSq > 1e-9 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSq)) : 0;
        return Math.hypot(ax + dx * t, ay + dy * t);
    }

    // Converts GeoJSON polylines to the immutable segment snapshot used by the surface renderer.
    // Culling happens here once; moving the 3D camera never fetches or adds more track geometry.
    function projectRailSegments(featureCollection, coordsToXY, maxRadius) {
        if (typeof coordsToXY !== 'function') return [];
        const radius = Number(maxRadius) > 0 ? Number(maxRadius) : Infinity;
        const features = Array.isArray(featureCollection?.features) ? featureCollection.features : [];
        const segments = [];
        for (const feature of features) {
            for (const part of geometryLineParts(feature?.geometry)) {
                const points = (part || []).map(coordsToXY).filter(point => (
                    Array.isArray(point) && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1]))
                ));
                for (let index = 0; index < points.length - 1; index++) {
                    const ax = Number(points[index][0]);
                    const ay = Number(points[index][1]);
                    const bx = Number(points[index + 1][0]);
                    const by = Number(points[index + 1][1]);
                    const length = Math.hypot(bx - ax, by - ay);
                    if (length < 0.2 || segmentDistanceToOrigin(ax, ay, bx, by) > radius) continue;
                    segments.push({
                        ax, ay, bx, by, length,
                        cx: (ax + bx) * 0.5,
                        cy: (ay + by) * 0.5,
                        angle: Math.atan2(by - ay, bx - ax)
                    });
                }
            }
        }
        return segments;
    }

    // Build the viaduct for a GeoJSON FeatureCollection of rail LineStrings.
    // coordsToXY: [lng, lat] -> [x, y] in scene units; maxRadius: scene-unit cull radius
    // around the scene origin (the 3D view is always centred on the origin).
    function buildElevatedRail3D(featureCollection, coordsToXY, options = {}) {
        const THREE = global.THREE;
        if (!THREE) {
            console.error('[elevated-rail] THREE unavailable — existing rail cannot render');
            return null;
        }
        if (typeof coordsToXY !== 'function') {
            console.error('[elevated-rail] coordsToXY projector missing');
            return null;
        }
        const maxRadius = Number(options.maxRadius) > 0 ? Number(options.maxRadius) : 7000;
        const features = (featureCollection && Array.isArray(featureCollection.features))
            ? featureCollection.features
            : [];

        const pillars = [];
        const girders = [];
        features.forEach(feature => {
            const geometry = feature && feature.geometry;
            if (!geometry || geometry.type !== 'LineString' || !Array.isArray(geometry.coordinates)) return;
            const projected = geometry.coordinates.map(coordsToXY);
            const samples = resampleXY(projected, PILLAR_SPACING);
            for (let i = 0; i < samples.length - 1; i++) {
                const a = samples[i];
                const b = samples[i + 1];
                const cx = (a.x + b.x) / 2;
                const cy = (a.y + b.y) / 2;
                if (Math.hypot(cx, cy) > maxRadius) continue;
                const chord = Math.hypot(b.x - a.x, b.y - a.y);
                if (chord < 1) continue;
                girders.push({ cx, cy, angle: Math.atan2(b.y - a.y, b.x - a.x), chord });
                pillars.push(a);
                if (i === samples.length - 2) pillars.push(b);
            }
        });
        if (!girders.length) return null;

        const group = new THREE.Group();
        const dummy = new THREE.Object3D();

        const concreteMat = new THREE.MeshLambertMaterial({ color: COLOR_CONCRETE });
        const capMat = new THREE.MeshLambertMaterial({ color: COLOR_CONCRETE_CAP });
        const girderMat = new THREE.MeshLambertMaterial({ color: COLOR_STEEL });
        const railMat = new THREE.MeshPhongMaterial({ color: COLOR_RAIL, specular: 0x555b66, shininess: 60 });

        // Pillars: shaft + cap, both standing on the ground plane.
        const shaftGeo = new THREE.BoxGeometry(0.9, 0.9, PILLAR_HEIGHT);
        shaftGeo.translate(0, 0, PILLAR_HEIGHT / 2);
        const capGeo = new THREE.BoxGeometry(1.8, 1.8, CAP_HEIGHT);
        capGeo.translate(0, 0, PILLAR_HEIGHT + CAP_HEIGHT / 2);
        const shaftMesh = new THREE.InstancedMesh(shaftGeo, concreteMat, pillars.length);
        const capMesh = new THREE.InstancedMesh(capGeo, capMat, pillars.length);
        pillars.forEach((p, index) => {
            dummy.position.set(p.x, p.y, 0);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            shaftMesh.setMatrixAt(index, dummy.matrix);
            capMesh.setMatrixAt(index, dummy.matrix);
        });
        group.add(shaftMesh);
        group.add(capMesh);

        // Girders: one 30 m box per bay, stretched to the actual chord and rotated to the
        // track tangent. Rails ride the same transform, offset half a gauge to each side.
        const girderGeo = new THREE.BoxGeometry(PILLAR_SPACING, DECK_WIDTH, DECK_THICK);
        girderGeo.translate(0, 0, DECK_TOP_Z - DECK_THICK / 2);
        const railGeo = new THREE.BoxGeometry(PILLAR_SPACING, RAIL_W, RAIL_H);
        railGeo.translate(0, 0, DECK_TOP_Z + RAIL_H / 2 + 0.02);
        const girderMesh = new THREE.InstancedMesh(girderGeo, girderMat, girders.length);
        const railMesh = new THREE.InstancedMesh(railGeo, railMat, girders.length * 2);
        girders.forEach((girder, index) => {
            const scaleX = girder.chord / PILLAR_SPACING;
            dummy.position.set(girder.cx, girder.cy, 0);
            dummy.rotation.set(0, 0, girder.angle);
            dummy.scale.set(scaleX, 1, 1);
            dummy.updateMatrix();
            girderMesh.setMatrixAt(index, dummy.matrix);

            const nx = -Math.sin(girder.angle);
            const ny = Math.cos(girder.angle);
            [-1, 1].forEach((side, railIndex) => {
                const offset = (RAIL_GAUGE / 2) * side;
                dummy.position.set(girder.cx + nx * offset, girder.cy + ny * offset, 0);
                dummy.rotation.set(0, 0, girder.angle);
                dummy.scale.set(scaleX, 1, 1);
                dummy.updateMatrix();
                railMesh.setMatrixAt(index * 2 + railIndex, dummy.matrix);
            });
        });
        group.add(girderMesh);
        group.add(railMesh);
        return group;
    }

    // The alignments as continuous runs of scene points within the radius, so a bed and its rails bend
    // round a corner without a gap. `stepUnits` adds points where the ground under a long chord varies.
    function projectRailRuns(featureCollection, coordsToXY, maxRadius, stepUnits = Infinity) {
        const runs = [];
        for (const segment of projectRailSegments(featureCollection, coordsToXY, maxRadius)) {
            let run = runs[runs.length - 1];
            const last = run?.[run.length - 1];
            if (!last || Math.hypot(last.x - segment.ax, last.y - segment.ay) > 0.2) {
                run = [{ x: segment.ax, y: segment.ay }];
                runs.push(run);
            }
            const steps = Math.max(1, Math.ceil(segment.length / stepUnits));
            for (let step = 1; step <= steps; step++) {
                run.push({ x: segment.ax + (segment.bx - segment.ax) * step / steps, y: segment.ay + (segment.by - segment.ay) * step / steps });
            }
        }
        return runs;
    }

    // Sweeps a cross-section along the runs. profile: [across, height] corners from right to left, in
    // scene units; zAt gives the ground under the track's middle, so the section stays level across.
    // `paving` holds metres along and across the track for each corner (three-tram-paving.js).
    function sweepProfile(runs, profile, zAt, metresPerUnit) {
        const positions = [], normals = [], paving = [], indices = [];
        for (const run of runs) {
            let along = 0;
            const stations = run.map((point, index) => {
                const before = run[index - 1], after = run[index + 1];
                if (before) along += Math.hypot(point.x - before.x, point.y - before.y);
                const side = (a, b) => { const d = Math.hypot(b.x - a.x, b.y - a.y) || 1; return [-(b.y - a.y) / d, (b.x - a.x) / d]; };
                const first = side(before || point, before ? point : after), second = side(after ? point : before, after || point);
                let nx = first[0] + second[0], ny = first[1] + second[1];
                const size = Math.hypot(nx, ny);
                if (size < 1e-6) [nx, ny] = first; else { nx /= size; ny /= size; }
                // A mitre keeps the bed's width through the bend; a hairpin is cut at twice that.
                const stretch = 1 / Math.max(0.5, nx * first[0] + ny * first[1]);
                return { ...point, nx, ny, stretch, along, z: zAt(point.x, point.y) };
            });
            for (let k = 0; k < profile.length - 1; k++) {
                const from = profile[k], to = profile[k + 1];
                const width = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
                const across = -(to[1] - from[1]) / width, up = (to[0] - from[0]) / width;
                const base = positions.length / 3;
                for (const at of stations) {
                    for (const [offset, height] of [from, to]) {
                        positions.push(at.x + at.nx * offset * at.stretch, at.y + at.ny * offset * at.stretch, at.z + height);
                        normals.push(at.nx * across, at.ny * across, up);
                        paving.push(at.along * metresPerUnit, offset * metresPerUnit);
                    }
                }
                for (let i = 0; i < stations.length - 1; i++) {
                    const a = base + i * 2;
                    indices.push(a, a + 2, a + 3, a, a + 3, a + 1);
                }
            }
        }
        return { positions, normals, paving, indices };
    }

    // Surface tracks: a metre-gauge tramway is paved as in Station3D (three-tram-paving.js), with the
    // rails nearly flush in the paving and no sleepers; a railway lies on ballast with a sleeper every
    // 62 cm. All sizes are metres; `unitsPerMetre` turns them into the scene's (Web Mercator) units.
    // The physical z separation keeps the bed over the existing-road surface without depth bias.
    function buildSurfaceRail3D(featureCollection, coordsToXY, options = {}) {
        const THREE = global.THREE;
        if (!THREE) {
            console.error('[surface-rail] THREE unavailable — existing tram tracks cannot render');
            return null;
        }
        const maxRadius = Number(options.maxRadius) > 0 ? Number(options.maxRadius) : 7000;
        const gauge = Number(options.gaugeM) > 0 ? Number(options.gaugeM) : 1.0;
        const units = Number(options.unitsPerMetre) > 0 ? Number(options.unitsPerMetre) : 1;
        const paved = gauge < 1.2;
        // Optional terrain hook: base ground z at a scene point, so a proposal track rides the corridor
        // terrain. Existing-tram callers pass none → flat surface z.
        const terrain = typeof options.zAt === 'function' ? options.zAt : null;
        const groundZ = (x, y) => { const z = terrain ? Number(terrain(x, y)) : 0; return Number.isFinite(z) ? z : 0; };
        const runs = projectRailRuns(featureCollection, coordsToXY, maxRadius, terrain ? 4 * units : Infinity);
        if (!runs.length) return null;

        const group = new THREE.Group();
        group.name = 'ExistingSurfaceRail';
        group.userData.isExistingTransitAlignment = true;
        group.userData.renderStyle = 'surface';
        const add = (name, profile, material) => {
            const swept = sweepProfile(runs, profile.map(([across, height]) => [across * units, height]), groundZ, 1 / units);
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(swept.positions, 3));
            geometry.setAttribute('normal', new THREE.Float32BufferAttribute(swept.normals, 3));
            geometry.setAttribute('paving', new THREE.Float32BufferAttribute(swept.paving, 2));
            geometry.setIndex(swept.indices);
            const mesh = new THREE.Mesh(geometry, material);
            mesh.name = name;
            group.add(mesh);
        };
        const half = gauge / 2 + (paved ? 0.55 : 0.75);
        const bed = [[-half, SURFACE_BED_FOOT_Z], [-half, SURFACE_BED_Z], [half, SURFACE_BED_Z], [half, SURFACE_BED_FOOT_Z]];
        const bedMaterial = new THREE.MeshLambertMaterial({ color: paved ? COLOR_TRAM_PAVING : COLOR_BALLAST });
        add('SurfaceRailBed', bed, paved ? global.TramPaving.apply(bedMaterial, { kerbM: half - 0.155, railM: gauge / 2 }) : bedMaterial);
        const railTop = SURFACE_BED_Z + (paved ? 0.04 : 0.14);
        const railMaterial = new THREE.MeshPhongMaterial({ color: COLOR_RAIL, specular: 0x555b66, shininess: 60 });
        for (const middle of [-gauge / 2, gauge / 2]) {
            const right = middle - SURFACE_RAIL_W / 2, left = middle + SURFACE_RAIL_W / 2;
            add('SurfaceRail', [[right, SURFACE_BED_Z], [right, railTop], [left, railTop], [left, SURFACE_BED_Z]], railMaterial);
        }
        if (!paved) group.add(sleeperMesh(THREE, runs, groundZ, units));
        return group;
    }

    function sleeperMesh(THREE, runs, groundZ, units) {
        const sleepers = runs.flatMap(run => {
            const samples = resampleXY(run.map(point => [point.x, point.y]), SLEEPER_PITCH * units);
            return samples.map((sample, index) => {
                const from = samples[index - 1] || sample, to = samples[index + 1] || sample;
                return { ...sample, angle: Math.atan2(to.y - from.y, to.x - from.x) };
            });
        });
        const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(SLEEPER_WIDTH * units, SLEEPER_LENGTH * units, 0.08),
            new THREE.MeshLambertMaterial({ color: 0x5f554a }), sleepers.length);
        mesh.name = 'SurfaceRailSleepers';
        const dummy = new THREE.Object3D();
        sleepers.forEach((sleeper, index) => {
            dummy.position.set(sleeper.x, sleeper.y, SURFACE_BED_Z + 0.02 + groundZ(sleeper.x, sleeper.y));
            dummy.rotation.set(0, 0, sleeper.angle);
            dummy.updateMatrix();
            mesh.setMatrixAt(index, dummy.matrix);
        });
        mesh.instanceMatrix.needsUpdate = true;
        return mesh;
    }

    global.buildElevatedRail3D = buildElevatedRail3D;
    global.buildSurfaceRail3D = buildSurfaceRail3D;

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { resampleXY, segmentDistanceToOrigin, projectRailSegments, projectRailRuns, sweepProfile, buildElevatedRail3D, buildSurfaceRail3D };
    }
})(typeof window !== 'undefined' ? window : globalThis);
