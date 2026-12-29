// Batch architectural prisms into shared Three.js meshes with floor cutaway and owned disposal.
(function (global) {
    'use strict';
    const shared = global.InteriorMeshes || (typeof require === 'function' && require('../vendor/interior-viewer/interior-meshes.js'));
    const { createLocalUnitGroup, createFloorOverlay } = shared;
    // X-ray's one palette: built, proposed and estimated interiors and cut models all read the same; what
    // is estimated is said in words (the apartments panel and the X-ray note).
    const COLORS = { wall: 0xf2eee5, slab: 0xbfc4c7, door: 0x8b654b, frame: 0x30363b, glass: 0x8cb8c9, stair: 0xb0aaa0, railing: 0x525b61 };

    const openFloors = new WeakMap();
    const MAX_CACHED_LAYOUTS = 3;
    let detailQueue = Promise.resolve();

    function materialFor(THREE, kind) {
        return new THREE.MeshPhongMaterial({
            color: COLORS[kind], side: THREE.DoubleSide, depthTest: true,
            depthWrite: kind !== 'glass', transparent: kind === 'glass',
            opacity: kind === 'glass' ? .4 : 1, shininess: kind === 'glass' ? 50 : 8
        });
    }

    // An uploaded model's material while X-ray cuts it (model-section.js), by what the part is (partOf):
    // the palette above, as an architectural section. The inside of a cut wall or column is seen through
    // the cut as its back faces: they are drawn flat and dark, the wall's cut face. A part whose name says
    // nothing takes the wall or slab colour by whether each face is upright. What lies below the open
    // storey, seen down an atrium or beside a higher wing, sinks into shade. `floorZ` is that storey's height.
    // The sun gives only part of the light, so the plan reads the same at any hour.
    const SECTION_SOLIDS = ['wall', 'column'];
    function sectionMaterialFor(THREE, part, floorZ) {
        const material = materialFor(THREE, part === 'column' || !part ? 'wall' : part);
        const solid = SECTION_SOLIDS.includes(part);
        material.onBeforeCompile = shader => {
            Object.assign(shader.uniforms, { cbFloorZ: floorZ, cbCut: { value: new THREE.Color(COLORS.frame) },
                cbSlab: { value: new THREE.Color(COLORS.slab) }, cbShade: { value: new THREE.Color(0x4a5560) } });
            shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
varying float vCbZ; varying float vCbUp;`).replace('#include <project_vertex>', `#include <project_vertex>
vCbZ = (modelMatrix * vec4(transformed, 1.0)).z; vCbUp = abs(normalize(mat3(modelMatrix) * objectNormal).z);`);
            shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
varying float vCbZ; varying float vCbUp; uniform float cbFloorZ; uniform vec3 cbCut; uniform vec3 cbSlab; uniform vec3 cbShade;`)
                .replace('#include <color_fragment>', `#include <color_fragment>
${part ? '' : 'diffuseColor.rgb = mix(diffuseColor.rgb, cbSlab, step(0.7, vCbUp));'}`)
                .replace('#include <opaque_fragment>', `outgoingLight = mix(outgoingLight, diffuseColor.rgb, 0.6);
${solid ? 'if (!gl_FrontFacing) outgoingLight = cbCut;' : ''}
outgoingLight = mix(outgoingLight, cbShade, 0.35 * step(0.6, cbFloorZ - vCbZ) + 0.4 * smoothstep(0.6, 12.0, cbFloorZ - vCbZ));
#include <opaque_fragment>`);
        };
        material.customProgramCacheKey = () => `cb-model-section:${part ? (solid ? 'solid' : 'part') : 'plain'}`;
        return material;
    }

    function extrudeInto(THREE, part, positions, normals) {
        const shape = new THREE.Shape(part.rings[0].map(p => new THREE.Vector2(p[0], p[1])));
        for (const ring of part.rings.slice(1)) {
            shape.holes.push(new THREE.Path(ring.map(p => new THREE.Vector2(p[0], p[1]))));
        }
        // ExtrudeGeometry emits nonindexed triangles, so merging attributes preserves
        // its hole triangulation and normals without one draw call per wall or stair.
        const source = new THREE.ExtrudeGeometry(shape, { depth: part.heightM, bevelEnabled: false, steps: 1 });
        source.translate(0, 0, part.baseM);
        for (const value of source.attributes.position.array) positions.push(value);
        for (const value of source.attributes.normal.array) normals.push(value);
        source.dispose();
    }
    function mergedGeometry(THREE, positions, normals) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
        return geometry;
    }
    function geometryFor(THREE, parts) {
        const positions = [], normals = [];
        for (const part of parts) extrudeInto(THREE, part, positions, normals);
        return mergedGeometry(THREE, positions, normals);
    }
    // Parts of each layout and kind, the unit a building group shares between storeys.
    function layoutParts(floors) {
        const byLayout = new Map();
        for (const floor of floors) {
            if (byLayout.has(floor.layoutId)) continue;
            const byKind = new Map();
            for (const part of floor.parts) {
                if (!byKind.has(part.kind)) byKind.set(part.kind, []);
                byKind.get(part.kind).push(part);
            }
            byLayout.set(floor.layoutId, byKind);
        }
        return byLayout;
    }

    // Subtract apartment boundaries once per layout, before pointer picking. Keep each slab,
    // landing and tread at its real height, including holes and disconnected common areas.
    function nonApartmentRegionBuilder(floor, turf) {
        const feature = polygons => ({ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon',
            coordinates: polygons.map(polygon => polygon.map(ring => {
                const first = ring[0], last = ring[ring.length - 1];
                return first[0] === last[0] && first[1] === last[1] ? ring : [...ring, first];
            })) } });
        const bounds = polygon => polygon[0].reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]),
            Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);
        const apartments = (floor.apartmentRegions || []).flatMap(region => region.polygons)
            .map(polygon => ({ polygon, bounds: bounds(polygon) }));
        return (part, index) => {
            const box = bounds(part.rings);
            // Most treads are wholly in the common core: avoid clipping them against distant
            // apartment boundaries, and never repeat this work for another storey of the layout.
            const candidates = apartments.filter(({ bounds: b }) => b[0] < box[2] && b[2] > box[0] && b[1] < box[3] && b[3] > box[1]);
            const surface = feature([part.rings]);
            const remaining = candidates.length ? turf.difference(surface, feature(candidates.map(item => item.polygon))) : surface;
            if (!remaining) return null;
            return { id: `non-apartment-${index}`, kind: 'non-apartment', elevationM: part.baseM + part.heightM,
                polygons: remaining.geometry.type === 'Polygon' ? [remaining.geometry.coordinates] : remaining.geometry.coordinates };
        };
    }
    const hoverSurfaces = floor => floor.parts.filter(part => part.kind === 'slab' || part.kind === 'stair');

    // `prepared` ({ floors, geometries: Map(layoutId → Map(kind → geometry)) }) comes from
    // createBuildingGroupCooperative, which builds the same geometry a few milliseconds at a time.
    function createBuildingGroup(THREE, feature, project, geometryApi, options = {}, prepared = null) {
        const api = geometryApi || global.__buildingFloorPlans;
        const floors = prepared?.floors || api.buildFloorPlanGeometry(feature, project);
        if (!floors.length) return null;
        const props = feature.properties, registration = props.floorPlans.registration, corners = registration.corners;
        const suggested = props.floorPlans.suggested === true;
        const wrapper = new THREE.Group(), layouts = new Map(), materials = new Map(), tops = new Map();
        const nonApartmentRegions = new Map();
        for (const floor of floors) if (!tops.has(floor.layoutId)) {
            tops.set(floor.layoutId, prepared ? floor.heightM : floor.parts.reduce((top, part) => Math.max(top, part.baseM + part.heightM), 0));
        }
        wrapper.userData = {
            cbFloorPlan: true, suggested, proposalId: props.proposalId ?? props.proposal_id ?? null,
            parcelId: props.parcelId ?? props.parcel_id ?? null, isNearbyBuilding3D: true,
            footprintLatLng: [corners.reduce((s,p) => s+p[0],0)/4, corners.reduce((s,p) => s+p[1],0)/4],
            floorCount: floors.length, estimatedFloorCount: floors.filter(f => f.elevationBasis === 'estimated').length,
            apartmentCount: floors.reduce((s,f) => s+f.apartmentCount,0),
            buildingName: props.buildingName || props.name || null,
            availableLevels: floors.map(f => f.level), registrationAccuracy: registration.accuracy,
            maxEdgeResidualM: registration.maxEdgeResidualM
        };
        for (const floor of floors) {
            let layout = layouts.get(floor.layoutId);
            if (!prepared && !layout) {
                const byKind = layoutParts([floor]).get(floor.layoutId);
                layout = new Map([...byKind].map(([kind, parts]) => [kind, geometryFor(THREE, parts)]));
                for (const kind of layout.keys()) if (!materials.has(kind)) materials.set(kind, materialFor(THREE, kind));
                layouts.set(floor.layoutId, layout);
                if (!prepared && options.turf) nonApartmentRegions.set(floor.layoutId,
                    hoverSurfaces(floor).map(nonApartmentRegionBuilder(floor, options.turf)).filter(Boolean));
            }
            const triangleCount = layout ? [...layout.values()].reduce((sum, geometry) => sum + geometry.attributes.position.count / 3, 0) : floor.triangleCount;
            const floorGroup = new THREE.Group();
            floorGroup.name = `FloorPlan:${floor.id}`;
            floorGroup.position.z = floor.elevationM;
            floorGroup.userData = {
                cbFloorPlanFloor: true, id: floor.id, level: floor.level, heightM: tops.get(floor.layoutId), triangleCount,
                elevationM: floor.elevationM, elevationBasis: floor.elevationBasis,
                layoutId: floor.layoutId, sourceUrl: floor.sourceUrl, apartmentCount: floor.apartmentCount,
                apartmentRegions: floor.apartmentRegions || [],
                nonApartmentRegions: nonApartmentRegions.get(floor.layoutId) || []
            };
            for (const [kind, geometry] of layout || []) floorGroup.add(floorMesh(THREE, kind, geometry, materials.get(kind)));
            floorGroup.visible = !prepared;
            wrapper.add(floorGroup);
        }
        // Keep source massing only in intervals with no reconstructed floor. This also
        // preserves an above-ground building whose only evidence is its basement.
        const bands = api.uncoveredFloorBands ? api.uncoveredFloorBands(feature, options.proxyHeightM) : [];
        const polygons = feature.geometry?.type === 'Polygon' ? [feature.geometry.coordinates]
            : feature.geometry?.type === 'MultiPolygon' ? feature.geometry.coordinates : [];
        // The volumes that close the storeys not drawn: the whole footprint to the building's height, or a
        // stepped building's parts (options.volumes: { geometry, floors }), each to its own top storey's.
        const ringsOf = polygons => polygons.map(rings => rings.map(ring => ring.map(p => project(p[0], p[1]))));
        const volumes = options.volumes?.length ? options.volumes.map(({ geometry, floors: storeys }) => ({
            polygons: ringsOf(geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates),
            topM: floors.find(floor => floor.level === storeys)?.elevationM ?? options.proxyHeightM
        })) : [{ polygons: ringsOf(polygons), topM: options.proxyHeightM }];
        // Each storey's outer rings: X-ray's storey drag tells an outer wall from the rooms by them.
        wrapper.userData.outlineRings = ringsOf(polygons).map(rings => rings[0]);
        for (const floor of wrapper.children) {
            const reaching = volumes.filter(volume => volume.topM > floor.userData.elevationM + .01);
            floor.userData.outlineRings = reaching.length < volumes.length
                ? reaching.flatMap(volume => volume.polygons.map(rings => rings[0])) : wrapper.userData.outlineRings;
        }
        if (bands.length && polygons.length && options.proxyMaterial) {
            const material = options.proxyMaterial.clone();
            const declaredLevels = props.floors ?? props.storeys;
            wrapper.userData.proxyStoreyHeightM = Number.isFinite(declaredLevels) && declaredLevels > 0
                ? options.proxyHeightM / declaredLevels : 3;
            for (const band of bands) {
                const parts = volumes.filter(volume => !(volume.topM <= band.baseM + .01)).flatMap(volume => volume.polygons.map(rings => ({
                    rings, baseM: 0, heightM: Math.min(band.heightM, volume.topM - band.baseM) })));
                if (!parts.length) continue;
                const mesh = new THREE.Mesh(geometryFor(THREE, parts), material);
                mesh.name = 'UnmodeledFloorVolume';
                mesh.position.z = band.baseM;
                mesh.userData = { cbFloorPlanProxy: true, ...band };
                wrapper.add(mesh);
            }
        }
        if (polygons.length && options.proxyMaterial && Number.isFinite(options.proxyHeightM) && options.proxyHeightM > 0) {
            const material = options.proxyMaterial.clone();
            for (const { polygons: outlines, topM } of volumes) {
                const shell = new THREE.Mesh(geometryFor(THREE, outlines.map(rings => ({ rings, baseM: 0, heightM: topM }))), material);
                shell.name = 'DistantFloorPlanShell';
                shell.userData.cbFloorPlanDistantShell = true;
                shell.userData.heightM = topM;
                shell.userData.useSourceShellAtDistance = options.useSourceShellAtDistance === true;
                shell.visible = false;
                wrapper.add(shell);
            }
        }
        const xy = corners.map(p => project(p[0], p[1]));
        wrapper.userData.detailBounds = {
            min: [Math.min(...xy.map(p => p[0])), Math.min(...xy.map(p => p[1])), Math.min(0, ...floors.map(f => f.elevationM))],
            max: [Math.max(...xy.map(p => p[0])), Math.max(...xy.map(p => p[1])), Math.max(options.proxyHeightM || 0,
                ...floors.map(f => f.elevationM + tops.get(f.layoutId)))]
        };
        return wrapper;
    }

    function setFloorOverlay(floor, create) {
        floor.userData.createOverlay = create;
    }

    function setDetailVisibility(group, visible) {
        if (!group?.userData?.cbFloorPlan || group.userData.detailVisible === visible) return false;
        group.userData.detailVisible = visible;
        setCutaway(group, group.userData.cutawayLevel ?? null);
        return true;
    }

    function setVisibleStoreys(THREE, group, levels) {
        const state = openFloors.get(group);
        if (state) {
            const floor = group.children.find(child => child.userData.cbFloorPlanFloor && levels.has(child.userData.level));
            const ready = requestOpenFloor(THREE, group, state, floor);
            levels = ready ? levels : new Set();
        }
        const previous = group.userData.visibleStoreys;
        if (group.userData.storeyBandCutaway === group.userData.cutawayLevel && previous && previous.size === levels.size && [...levels].every(level => previous.has(level))) return false;
        group.userData.storeyBandCutaway = group.userData.cutawayLevel;
        group.userData.visibleStoreys = levels;
        setCutaway(group, group.userData.cutawayLevel ?? null);
        // Other storeys retain coarse massing. Merge adjoining intervals and reuse the
        // distant shells' geometry/material, rather than drawing their interior meshes.
        const shells = group.children.filter(child => child.userData.cbFloorPlanDistantShell);
        group.children.filter(child => child.userData.cbFloorPlanCoarseBand).forEach(child => group.remove(child));
        if (!shells.length || !levels.size) return true;
        const maxLevel = group.userData.cutawayLevel;
        const floors = group.children.filter(child => child.userData.cbFloorPlanFloor).sort((a,b) => a.position.z - b.position.z);
        const intervals = [];
        floors.forEach((floor, index) => {
            if (levels.has(floor.userData.level) || (maxLevel !== null && floor.userData.level > maxLevel)) return;
            const base = floor.position.z;
            const next = floors[index + 1];
            const top = next ? next.position.z : base + floor.userData.heightM;
            const last = intervals[intervals.length - 1];
            if (last && Math.abs(last[1] - base) < .01) last[1] = top;
            else intervals.push([base, top]);
        });
        for (const [base, intervalTop] of intervals) for (const shell of shells) {
            const top = Math.min(intervalTop, shell.userData.heightM);
            if (top <= base + .01) continue;
            const band = new THREE.Mesh(shell.geometry, shell.material);
            band.userData.cbFloorPlanCoarseBand = true;
            band.position.z = base; band.scale.z = Math.max(.001, top - base - .01) / shell.userData.heightM;
            group.add(band);
        }
        return true;
    }

    function setCutaway(group, maxLevel) {
        if (!group?.userData?.cbFloorPlan) return;
        group.userData.cutawayLevel = maxLevel;
        const details = group.userData.detailVisible !== false;
        group.children.forEach(floor => {
            if (floor.userData.cbFloorPlanDistantShell) {
                const height = floor.userData.heightM;
                const top = maxLevel === null ? height : Math.max(0, ...group.children
                    .filter(child => child.userData.cbFloorPlanFloor && child.userData.level <= maxLevel)
                    .map(child => child.position.z + child.userData.heightM));
                floor.scale.z = Math.min(height, top) / height;
                floor.visible = !details && !floor.userData.useSourceShellAtDistance && top > 0;
            } else if (floor.userData.cbFloorPlanCoarseBand) {
                floor.visible = details;
            } else if (floor.userData.cbFloorPlanProxy) {
                const { baseM, heightM } = floor.userData;
                const top = maxLevel === null ? Infinity : maxLevel < 0 ? 0
                    : (maxLevel + 1) * group.userData.proxyStoreyHeightM;
                const visibleHeight = Math.max(0, Math.min(heightM, top - baseM));
                floor.visible = details && visibleHeight > 0;
                floor.scale.z = visibleHeight / heightM;
            } else floor.visible = details && (maxLevel === null || floor.userData.level <= maxLevel)
                && (!group.userData.visibleStoreys || group.userData.visibleStoreys.has(floor.userData.level));
        });
    }

    function disposeGroup(group) {
        if (!group?.userData?.cbFloorPlan) return;
        const geometries = new Set(), materials = new Set();
        const state = openFloors.get(group);
        if (state) {
            openFloors.delete(group);
            state.pending = null;
            state.cache.forEach(entry => entry.meshes.forEach(mesh => geometries.add(mesh.geometry)));
            state.materials.forEach(material => materials.add(material));
        }
        group.traverse(object => {
            if (object.geometry) geometries.add(object.geometry);
            if (object.material) materials.add(object.material);
        });
        geometries.forEach(geometry => geometry.dispose());
        materials.forEach(material => material.dispose());
        while (group.children.length) group.remove(group.children[group.children.length-1]);
    }

    // Floor plans a rebuild found in view (three-mode.js build3DBuildingFamilies): they stay drawn
    // while it runs, it takes back each drawing it makes again (same key, family and proxy material),
    // and its commit drops the rest. Without this every rebuild while data arrived emptied X-ray and
    // drew the floors again. A group already taken out of the scene is never returned or disposed twice.
    function createRetainedPlans() {
        const groups = new Map();
        return {
            keep(group) { groups.set(group.userData.floorPlanKey, group); },
            take(key, parent, family, proxy) {
                const group = groups.get(key);
                if (!group || group.parent !== parent || group.userData.floorPlanFamily !== family || group.userData.floorPlanProxy !== proxy) return null;
                groups.delete(key);
                return group;
            },
            // Returns how many groups left the scene.
            drop() {
                let dropped = 0;
                for (const group of groups.values()) {
                    if (!group.parent) continue;
                    disposeGroup(group);
                    group.parent.remove(group);
                    dropped++;
                }
                groups.clear();
                return dropped;
            }
        };
    }

    function summarize(group) {
        if (!group?.userData?.cbFloorPlan || group.visible === false) return { floors: 0, buildings: 0, estimatedFloors: 0, apartments: 0, suggestedBuildings: 0 };
        const visible = group.children.filter(floor => floor.userData.cbFloorPlanFloor && floor.visible !== false);
        return {
            floors: visible.length, buildings: visible.length ? 1 : 0,
            estimatedFloors: visible.filter(floor => floor.userData.elevationBasis === 'estimated').length,
            apartments: visible.reduce((sum,floor) => sum+(floor.userData.apartmentCount || 0),0),
            suggestedBuildings: visible.length && group.userData.suggested ? 1 : 0
        };
    }
    // A below-ground cut removes the context for this draw only. Restoring visibility
    // immediately preserves every layer toggle, isolation and asynchronously arriving group.
    // `kept` is the floor-plan group, or a list of objects anywhere in the scene (an X-ray-cut
    // building model inside the buildings group): they stay, and everything beside them and their
    // ancestors is hidden.
    function renderCutaway(renderer, scene, camera, kept, belowGround, shells = []) {
        // When detailed estimated storeys are shown, the source shell yields to the cutaway.
        const hidden = [...shells].filter(shell => shell.visible);
        if (!belowGround && !hidden.length) { renderer.render(scene, camera); return; }
        if (belowGround) {
            const keep = new Set((Array.isArray(kept) ? kept : [kept]).filter(Boolean));
            const ancestors = new Set();
            keep.forEach(object => { for (let node = object.parent; node && node !== scene; node = node.parent) ancestors.add(node); });
            const hideBeside = node => node.children.forEach(child => {
                if (keep.has(child)) return;
                if (ancestors.has(child)) { hideBeside(child); return; }
                if (!child.isLight && child.visible) hidden.push(child);
            });
            hideBeside(scene);
        }
        try {
            hidden.forEach(child => { child.visible = false; });
            renderer.render(scene, camera);
        } finally { hidden.forEach(child => { child.visible = true; }); }
    }
    function floorMesh(THREE, kind, geometry, material) {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = `FloorPart:${kind}`;
        mesh.userData.floorPartKind = kind;
        return mesh;
    }

    // Register storeys immediately for the picker, drag bands and apartment addresses. Detailed
    // geometry is requested when a storey is selected by the view's visibility budget.
    async function createBuildingGroupCooperative(THREE, feature, project, geometryApi, options, work) {
        const api = geometryApi || global.__buildingFloorPlans;
        if (work.isCurrent && !work.isCurrent()) return null;
        const index = api.floorPlanIndex(feature, project);
        if (!index?.floors.length) return null;
        const group = createBuildingGroup(THREE, feature, project, api, options, index);
        group.userData.visibleStoreys = new Set();
        openFloors.set(group, { index, options, work, cache: new Map(), materials: new Map(), failed: new Set(),
            pending: null, attached: null });
        return group;
    }

    function requestOpenFloor(THREE, group, state, floor) {
        const layoutId = floor?.userData.layoutId;
        if (state.attached?.floor !== floor && state.attached) {
            const { floor: old, entry, overlay } = state.attached;
            entry.meshes.forEach(mesh => old.remove(mesh));
            old.userData.apartmentRegions = [];
            old.userData.nonApartmentRegions = [];
            if (overlay) {
                old.remove(overlay);
                overlay.geometry.dispose();
                overlay.material.dispose();
            }
            state.attached = null;
        }
        if (state.pending?.layoutId !== layoutId) state.pending = null;
        if (layoutId == null) return false;
        const cached = state.cache.get(layoutId);
        if (cached) {
            if (!state.attached) {
                cached.meshes.forEach(mesh => floor.add(mesh));
                const overlay = floor.userData.createOverlay?.();
                if (overlay) floor.add(overlay);
                Object.assign(floor.userData, { apartmentRegions: cached.apartmentRegions, nonApartmentRegions: cached.nonApartmentRegions,
                    triangleCount: cached.triangles + (overlay ? overlay.geometry.attributes.position.count / 3 : 0) });
                state.attached = { floor, entry: cached, overlay };
                state.cache.delete(layoutId);
                state.cache.set(layoutId, cached);
            }
            return true;
        }
        if (!state.pending && !state.failed.has(layoutId)) {
            const job = state.pending = { layoutId };
            detailQueue = detailQueue.then(() => buildOpenLayout(THREE, group, state, job))
                .catch(error => {
                    if (state.pending !== job) return;
                    state.failed.add(layoutId);
                    console.error('[3D] Could not draw X-ray storey', floor.userData.level, error);
                });
            const task = detailQueue.finally(() => {
                if (state.pending !== job) return;
                state.pending = null;
                return state.work.onDetailChange?.();
            });
            state.work.onDetailWork?.(task);
        }
        return false;
    }

    async function buildOpenLayout(THREE, group, state, job) {
        const current = () => openFloors.get(group) === state && state.pending === job;
        if (!current()) return;
        const { layoutId } = job, floor = state.index.geometryOf(layoutId);
        const built = new Map(), regions = [];
        let cached = false;
        try {
            for (const [kind, parts] of layoutParts([{ ...floor, layoutId }]).get(layoutId)) {
                const positions = [], normals = [];
                if (!await state.work.forEach(parts, part => extrudeInto(THREE, part, positions, normals), { isCurrent: current })) return;
                built.set(kind, mergedGeometry(THREE, positions, normals));
            }
            if (state.options.turf) {
                const regionFor = nonApartmentRegionBuilder(floor, state.options.turf);
                if (!await state.work.forEach(hoverSurfaces(floor), (part, index) => {
                    const region = regionFor(part, index);
                    if (region) regions.push(region);
                }, { isCurrent: current })) return;
            }
            if (!current()) return;
            const meshes = [...built].map(([kind, geometry]) => {
                if (!state.materials.has(kind)) state.materials.set(kind, materialFor(THREE, kind));
                return floorMesh(THREE, kind, geometry, state.materials.get(kind));
            });
            const triangles = meshes.reduce((sum, mesh) => sum + mesh.geometry.attributes.position.count / 3, 0);
            for (const child of group.children) if (child.userData.layoutId === layoutId) {
                child.userData.triangleCount = triangles;
            }
            state.cache.set(layoutId, { meshes, triangles, apartmentRegions: floor.apartmentRegions, nonApartmentRegions: regions });
            cached = true;
            if (state.cache.size > MAX_CACHED_LAYOUTS) {
                const oldest = state.cache.keys().next().value;
                state.cache.get(oldest).meshes.forEach(mesh => mesh.geometry.dispose());
                state.cache.delete(oldest);
            }
        } finally {
            if (!cached) built.forEach(geometry => geometry.dispose());
        }
    }
    const api = { sectionMaterialFor, createLocalUnitGroup, createBuildingGroup, createBuildingGroupCooperative, setCutaway, setDetailVisibility, setVisibleStoreys,
        createFloorOverlay, setFloorOverlay, disposeGroup, createRetainedPlans, summarize, renderCutaway };
    global.__threeFloorPlans = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
