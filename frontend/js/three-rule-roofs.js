// Meshes for the pitched and mansard roofs, attic walls, gable windows, dormers and balconies an
// urban rule (or a raised existing building's own roof) asks for.
// The plan geometry comes from rule-building-details.js; three-mode.js supplies the scene's
// coordinate transform and its mesh bookkeeping, and calls in when it draws a planned building.
(function (root) {
    'use strict';

    const details = root.__ruleBuildingDetails;
    const SHINGLE_TILE_M = 2; // one texture repeat covers 2 × 2 m of roof

    function create({ THREE, turf, coordsToXY, finishMesh, reportClipFailure }) {
        let shingleTexture = null;
        const roofMaterials = new Map(); // shade + opacity → material, shared for the page's lifetime
        const materials = {
            slab: new THREE.MeshLambertMaterial({ color: 0xcfcac1 }),
            railing: new THREE.MeshLambertMaterial({ color: 0x3e444a }),
            frame: new THREE.MeshLambertMaterial({ color: 0xf1ebe0 }),
            glass: new THREE.MeshPhongMaterial({ color: 0x35525e, specular: 0x99aabb, shininess: 90 })
        };

        // Shingles in staggered courses, drawn once in pale neutral tones; each roof's material
        // colour gives it its own shade of red or brown.
        function shingles() {
            if (shingleTexture) return shingleTexture;
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 256;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#5a5a5a';
            ctx.fillRect(0, 0, 256, 256);
            const rows = 8, cols = 8, w = 256 / cols, h = 256 / rows;
            let seed = 7;
            const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
            for (let r = 0; r < rows; r++) {
                const shift = (r % 2) * w / 2;
                for (let c = -1; c <= cols; c++) {
                    const x = c * w + shift, y = r * h;
                    ctx.fillStyle = `hsl(0, 0%, ${84 + rand() * 16}%)`;
                    ctx.beginPath();
                    ctx.moveTo(x + 1.5, y + 1);
                    ctx.lineTo(x + w - 1.5, y + 1);
                    ctx.lineTo(x + w - 1.5, y + h * 0.7);
                    ctx.quadraticCurveTo(x + w / 2, y + h + 2, x + 1.5, y + h * 0.7);
                    ctx.closePath();
                    ctx.fill();
                    ctx.fillStyle = 'rgba(0,0,0,0.18)';
                    ctx.fillRect(x + 1.5, y + 1, w - 3, 2);
                }
            }
            shingleTexture = new THREE.CanvasTexture(canvas);
            shingleTexture.wrapS = shingleTexture.wrapT = THREE.RepeatWrapping;
            if ('colorSpace' in shingleTexture && THREE.SRGBColorSpace) shingleTexture.colorSpace = THREE.SRGBColorSpace;
            shingleTexture.anisotropy = 4;
            return shingleTexture;
        }

        // Each building has its own roof shade, as it has its own facade. The roof follows the
        // building's own see-through setting, so a ghosted plan stays ghosted.
        function roofMaterial(buildingMaterial, feature) {
            const opacity = buildingMaterial && buildingMaterial.transparent ? buildingMaterial.opacity : 1;
            const p = feature.properties || {};
            const shade = details.roofShade(JSON.stringify([p.proposalId, p.parcelId, p.buildingIndex, p.buildingId ?? feature.id]));
            const key = shade.css + '|' + opacity;
            if (!roofMaterials.has(key)) {
                const material = new THREE.MeshLambertMaterial({ color: new THREE.Color(shade.css), map: shingles(), side: THREE.DoubleSide });
                if (opacity < 1) Object.assign(material, { transparent: true, opacity, depthWrite: false });
                roofMaterials.set(key, material);
            }
            return roofMaterials.get(key);
        }

        function outerRings(geometry) {
            if (!geometry) return [];
            if (geometry.type === 'Polygon') return [{ ring: geometry.coordinates[0], holes: geometry.coordinates.length > 1 }];
            if (geometry.type === 'MultiPolygon') return geometry.coordinates.map(p => ({ ring: p[0], holes: p.length > 1 }));
            return [];
        }

        function metresPerUnitOf(geometry) {
            const first = outerRings(geometry)[0]?.ring?.[0];
            return first ? Math.cos(first[1] * Math.PI / 180) : 1;
        }

        const toXY = ring => ring.map(p => coordsToXY(p));

        // What one building gets, decided once: the roof frame comes from the whole footprint, so
        // every parcel slice of it raises its attic walls to the same roof.
        function planFor(feature, eaveM, neighbourFeatures) {
            const rule = details && details.detailRuleOf(feature);
            if (!rule || !(eaveM > 0)) return null;
            const roofed = details.ROOF_KINDS.includes(rule.roof);
            if (!roofed && !(rule.balconyDepthM > 0)) return null;
            const parts = outerRings(feature.geometry);
            if (!parts.length) return null;
            const metresPerUnit = metresPerUnitOf(feature.geometry);
            const neighbours = (neighbourFeatures || []).flatMap(n => outerRings(n.geometry).map(part => toXY(part.ring)));
            // The largest part decides the ridge; other parts share it.
            const rings = parts.map(part => ({ xy: toXY(part.ring), holes: part.holes }));
            rings.sort((a, b) => Math.abs(details.signedArea(b.xy)) - Math.abs(details.signedArea(a.xy)));
            const plans = rings.map(part => details.plan(rule, part.xy, { metresPerUnit, neighbours, eaveM, hasHoles: part.holes }))
                .filter(Boolean);
            if (!plans.length) return null;
            return { eaveM, metresPerUnit, plans, frame: plans[0].frame, pitched: roofed, feature };
        }

        function meshFrom(positions, material, uvs = null) {
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
            if (uvs) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
            geometry.computeVertexNormals();
            const mesh = new THREE.Mesh(geometry, material);
            finishMesh(mesh, geometry);
            return mesh;
        }

        // The attic walls over one slice of the building (or the whole of it), in the slice's own
        // material so they read as the same wall carried up into the gable.
        function atticMeshes(plan, sliceFeature, material) {
            // No roof (a footprint with a courtyard), no attic walls under it.
            if (!plan || !plan.pitched || !plan.plans.some(part => part.roof)) return [];
            const positions = [];
            for (const part of outerRings(sliceFeature.geometry)) {
                for (const wall of details.atticWalls(toXY(part.ring), plan.frame)) {
                    for (const triangle of wall.triangles) {
                        const [a, b, c] = triangle.map(([x, y, z]) => [x, y, plan.eaveM + z]);
                        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
                        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
                        // Wall triangles that collapse onto the eave line are dropped.
                        if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) < 1e-6) continue;
                        positions.push(...a, ...b, ...c);
                    }
                }
            }
            return positions.length ? [meshFrom(positions, material)] : [];
        }

        const polygons = geometry => geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;

        // Split the already designed roof planes at the same boundaries as the walls. The full
        // frame still supplies every point's height and UV, so the ridge and shingles meet at a cut.
        function detailMeshes(plan, buildingMaterial, slices = []) {
            const batches = (slices.length ? slices : [{ parcelId: plan.feature.properties?.parcelId }])
                .map(({ parcelId, feature }) => ({ parcelId, footprint: slices.length > 1
                    ? turf.multiPolygon(polygons(feature.geometry).map(rings => rings.map(toXY))) : null,
                    roof: [], uv: [], slabs: [], railings: [], frames: [], glass: [], dormers: [] }));
            const mpu = plan.metresPerUnit, eave = plan.eaveM;
            // Windows and balconies keep their full shape, including anything projecting beyond a
            // wall. Assign them by a point just inside the wall they attach to.
            const atWall = (point, normal) => {
                if (batches.length === 1) return batches[0];
                const inside = turf.point([point[0] - normal[0] * 0.02 / mpu, point[1] - normal[1] * 0.02 / mpu]);
                return batches.find(batch => turf.booleanPointInPolygon(inside, batch.footprint)) || batches[0];
            };
            const frame = plan.frame;
            for (const part of plan.plans) {
                if (part.roof) {
                    for (const face of details.roofFaces(part.footprint, frame)) {
                        const surface = turf.polygon([[...face.ring, face.ring[0]]]);
                        for (const batch of batches) {
                            let clipped = surface;
                            if (batch.footprint) {
                                // The operands are scene coordinates from the same projected frame.
                                try { clipped = turf.intersect(surface, batch.footprint); }
                                catch (error) {
                                    reportClipFailure(error, [surface, batch.footprint]);
                                    continue;
                                }
                            }
                            if (!clipped) continue;
                            for (const rings of polygons(clipped.geometry)) {
                                const [contour, ...holes] = rings.map(ring => ring.slice(0, -1).map(([x, y]) => new THREE.Vector2(x, y)));
                                const triangles = THREE.ShapeUtils.triangulateShape(contour, holes);
                                const vertices = contour.concat(...holes);
                                for (const triangle of triangles) for (const index of triangle) {
                                    const { x, y } = vertices[index];
                                    batch.roof.push(x, y, eave + details.roofHeightAt(frame, x, y));
                                    const alongM = (x * face.along[0] + y * face.along[1]) * mpu;
                                    batch.uv.push(alongM / SHINGLE_TILE_M, details.roofSlopeLengthAt(frame, x, y) / SHINGLE_TILE_M);
                                }
                            }
                        }
                    }
                    for (const window of part.windows) {
                        const { frames, glass } = atWall(window.center, window.normal);
                        const prisms = details.windowPrisms(window, eave, mpu);
                        frames.push(...prisms.frame); glass.push(...prisms.glass);
                    }
                    for (const dormer of part.dormers) {
                        const { dormers, frames, glass } = atWall(dormer.center, dormer.normal);
                        const prisms = details.dormerPrisms(dormer, eave, mpu);
                        dormers.push(...prisms.body); frames.push(...prisms.frame); glass.push(...prisms.glass);
                    }
                }
                for (const balcony of part.balconies) {
                    const { slabs, railings } = atWall([(balcony.a[0] + balcony.b[0]) / 2,
                        (balcony.a[1] + balcony.b[1]) / 2], balcony.normal);
                    const prisms = details.balconyPrisms(balcony, mpu);
                    slabs.push(...prisms.slab); railings.push(...prisms.railing);
                }
            }
            return batches.flatMap(({ parcelId, roof, uv, dormers, slabs, railings, frames, glass }) => {
                const meshes = [];
                if (roof.length) meshes.push(meshFrom(roof, roofMaterial(buildingMaterial, plan.feature), uv));
                if (dormers.length) meshes.push(meshFrom(dormers, materials.slab));
                if (slabs.length) meshes.push(meshFrom(slabs, materials.slab));
                if (railings.length) meshes.push(meshFrom(railings, materials.railing));
                if (frames.length) meshes.push(meshFrom(frames, materials.frame));
                if (glass.length) meshes.push(meshFrom(glass, materials.glass));
                for (const mesh of meshes) {
                    mesh.castShadow = true; mesh.receiveShadow = true;
                    if (parcelId != null) mesh.userData.parcelId = String(parcelId);
                }
                return meshes;
            });
        }

        return { planFor, atticMeshes, detailMeshes };
    }

    root.__threeRuleRoofs = { create };
})(window);
