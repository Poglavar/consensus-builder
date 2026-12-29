// Characterization tests for the Xray wiring functions in three-mode.js.
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { parse } from '@babel/parser';

const require = createRequire(import.meta.url);
const sceneWork = require('../../frontend/js/three-scene-work.js');
const source = readFileSync(new URL('../../frontend/js/three-mode.js', import.meta.url), 'utf8');
const ast = parse(source, { sourceType: 'script', plugins: ['optionalChaining', 'nullishCoalescingOperator'] });
const declarations = new Map();
let buildingMaterialInitializer;
function collectFunctions(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'FunctionDeclaration' && node.id) declarations.set(node.id.name, source.slice(node.start, node.end));
    if (node.type === 'VariableDeclarator' && node.id.name === 'buildingMaterials') buildingMaterialInitializer = source.slice(node.init.start, node.init.end);
    Object.keys(node).forEach(key => { if (key !== 'loc' && key !== 'start' && key !== 'end') { const value = node[key]; if (Array.isArray(value)) value.forEach(collectFunctions); else collectFunctions(value); } });
}
collectFunctions(ast);

function extracted(name, variables = '', stubs = {}, helpers = []) {
    const calls = [];
    // Functions are extracted from a long-lived closure. Keep its inert runtime state
    // available to the VM, while each characterization supplies the dependencies it uses.
    const context = { console, AbortController, window: {}, apartmentHover: { clear() {}, invalidate() {}, select() {} }, refreshSettledSuggestedStreets() {},
        apartmentAddress: null, stackFocusGroup: null, writeXrayView() {},
        builtDisplay: 'solid', nativeApartmentBuilding: () => null, registerApartmentBuilding() {}, refreshApartmentSelection() {},
        buildingUnitLinks: require('../../frontend/js/building-unit-links.js'),
        realisticLayerActive: false, buildingsWorkGeneration: 0, xrayVisibilityDirty: false, xrayBuiltOutOfReach: false,
        xrayScope: null, xrayDetailsInRange: false, suggestedPlanner: null, floorCutawayLevel: null, existingFloorPlanShells: new Map(),
        syncXrayBusy() {}, trackXrayWork: promise => promise, xrayDetailChanged() {},
        threeBuildingKey: building => [building.source, building.object_id].join(':'),
        suggestedStreetLoader: null, suggestedStreetRefreshPending: false, ...stubs, calls };
    // Every building's cut goes through cutawayFor (the chosen building's floor, or every building's).
    const shared = ['cutawayFor', 'ofChosenBuilding'].filter(helper => helper !== name && !helpers.includes(helper));
    const code = `${variables}\n${Array.from(Object.entries(stubs)).map(([key]) => `const ${key}=this.${key};`).join('\n')}\n${[name, ...helpers, ...shared].map(helper => declarations.get(helper)).join('\n')}\nthis.fn=${name};`;
    vm.runInNewContext(code, context);
    return [context.fn, context];
}

// The page's estimated layouts (estimated-layouts.js) for a stubbed page: one cell of `streets`, the
// page's footprint loader, and `plan` standing in for the worker.
function layoutsService(page, streets, plan) {
    const inputs = require('../../frontend/js/estimated-layout-inputs.js');
    const service = require('../../frontend/js/estimated-layouts.js').create({
        inputs, turf: page.turf, context: { streetCellKey: () => 'cell', hashText: JSON.stringify },
        readStreets: async () => streets(), ensureFootprints: async () => undefined, plan: async (subject, context) => plan(subject, context),
        // The 3D blocks the page's cell loader has for existing buildings (page.blocks).
        readBlocks: async () => ({ items: page.blocks || [], failed: 0 }),
        env: (options, streetsFor) => inputs.pageEnv(page, { ...options, streetsFor })
    });
    return () => service;
}

describe('building hue', () => {
    it("gives a building's stepped parts one hue through their buildingId, and any other building its outline's", () => {
        const THREE = { Color: class { constructor(value) { this.value = value; } } };
        const [hue] = extracted('buildingHue', '', { THREE }, ['stringToColor']);
        const [colorOf] = extracted('stringToColor');
        const part = (coordinates, properties) => ({ geometry: { type: 'Polygon', coordinates: [coordinates] }, properties });
        const lower = part([[15, 45], [15.001, 45], [15.001, 45.001], [15, 45]], { proposalId: 'p1', buildingId: 'tower' });
        const upper = part([[15.0004, 45.0004], [15.0006, 45.0004], [15.0006, 45.0006], [15.0004, 45.0004]], { proposalId: 'p1', buildingId: 'tower' });
        expect(hue(lower).value).toBe(hue(upper).value);
        expect(hue(lower).value).not.toBe(hue({ ...upper, properties: { proposalId: 'p1', buildingId: 'hall' } }).value);
        const plain = part(upper.geometry.coordinates[0], { proposalId: 'p1' });
        expect(hue(plain).value).toBe(colorOf(JSON.stringify(plain.geometry.coordinates[0][0])));
        expect(hue(plain).value).not.toBe(hue(lower).value);
    });
});

describe('uploaded model facade', () => {
    it("moves a glTF model's meshes into the wrapper's upright frame, where night windows read their height", () => {
        const THREE = require('three');
        // glTF is y-up: the model's scene stands up inside the wrapper by a quarter turn about x.
        const wrapper = new THREE.Group();
        wrapper.position.set(100, 200, 0);
        wrapper.scale.set(1.4, 1.4, 1);
        const gltfScene = new THREE.Group();
        gltfScene.rotation.x = Math.PI / 2;
        wrapper.add(gltfScene);
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 6, 4).translate(0, 3, 0), new THREE.MeshPhongMaterial());
        gltfScene.add(mesh);
        wrapper.updateMatrixWorld(true);
        const worldBefore = new THREE.Box3().setFromObject(mesh);
        const buildingFacades = {
            buildingDesign: () => ({}), buildingKey: () => 'k', buildingIdentityKey: () => 'k',
            configureMaterial: surface => surface, wallCoordinates: positions => new Float32Array(positions.length)
        };
        const [prepare] = extracted('prepareModelFacade', '', {
            THREE, buildingFacades, facadeState: {}, window: {},
            estimateBuildingHeightMeters: () => 6, cloneBuildingMaterial: material => material.clone(),
            buildingHue: () => new THREE.Color(0x660099), markOwnedGeometry: (_, geometry) => geometry, markOwnedMaterial: () => {}
        });
        prepare(wrapper, [mesh], { properties: { floors: 2 } }, new THREE.MeshPhongMaterial());
        expect(mesh.parent).toBe(wrapper);
        mesh.geometry.computeBoundingBox();
        // The object's own z is the height above the ground: 0 to 6 m.
        expect(mesh.geometry.boundingBox.min.z).toBeCloseTo(0);
        expect(mesh.geometry.boundingBox.max.z).toBeCloseTo(6);
        const worldAfter = new THREE.Box3().setFromObject(mesh);
        expect(worldAfter.min.distanceTo(worldBefore.min)).toBeCloseTo(0);
        expect(worldAfter.max.distanceTo(worldBefore.max)).toBeCloseTo(0);
        expect(mesh.geometry.attributes.cbFacadeCoord.count).toBe(mesh.geometry.attributes.position.count);
    });
});

describe('three-mode Xray wiring', () => {
    it('outlines the floor-plan shell once even when many interior walls are visible', () => {
        const THREE = require('three'), scene = new THREE.Scene();
        const group = new THREE.Group();
        group.userData = { cbFloorPlan: true, proposalId: 'tower' };
        const shell = new THREE.Mesh(new THREE.BoxGeometry(20, 10, 30));
        shell.userData.cbFloorPlanDistantShell = true;
        const floor = new THREE.Group();
        floor.add(new THREE.Mesh(new THREE.BoxGeometry(5, 1, 3)));
        group.add(shell, floor);
        scene.add(group);
        const [segments] = extracted('stackVolumeSegments', '', { THREE, scene });
        for (const visible of [false, true]) {
            shell.visible = visible;
            const coordinates = segments('designs', { id: 'tower' });
            expect(coordinates).toHaveLength(12 * 2 * 3);
            expect(coordinates.filter((_, i) => i % 3 === 0).every(value => Math.abs(value) === 10)).toBe(true);
        }
    });
    it('leaves the edges at and below ground out of the outline of a model with basements', () => {
        const [aboveGround] = extracted('aboveGroundSegments');
        const wall = [0, 0, -3, 0, 0, 4], basement = [0, 0, -3, 5, 0, -3], paving = [0, 0, 0, 5, 0, 0], roof = [0, 0, 4, 5, 0, 4];
        expect([...aboveGround([...wall, ...basement, ...paving, ...roof])]).toEqual([...wall, ...roof]);
    });
    it('keeps translucent envelopes behind coincident building surfaces in color and depth passes', () => {
        class Material {
            constructor(parameters) { this.userData = {}; Object.assign(this, parameters); }
            clone() { return new Material({ ...this, userData: { ...this.userData } }); }
        }
        const smoothTransparency = require('../../frontend/js/three-smooth-transparency.js');
        const context = { THREE: { MeshPhongMaterial: Material, LessDepth: 2, EqualDepth: 4 }, smoothTransparency,
            nightWindows: require('../../frontend/js/three-night-windows.js'), nightWindowState: {} };
        vm.runInNewContext(`
            const BUILDING_GHOST_STYLE = 'smooth', BUILDING_OPACITY_KEY = 'cbBuildingOpacity';
            ${['buildingOpacityOf', 'configureBuildingMaterial', 'makeBuildingMaterial', 'cloneBuildingMaterial'].map(name => declarations.get(name)).join('\n')}
            this.materials = ${buildingMaterialInitializer};
            this.clone = cloneBuildingMaterial;
        `, context);
        const { massing, flagged, solid, ghost, builtSolid, builtGhost, demolishedSolid, demolishedGhost } = context.materials;
        for (const actual of [flagged, solid]) {
            expect(massing.polygonOffsetFactor).toBeGreaterThan(actual.polygonOffsetFactor);
            expect(massing.polygonOffsetUnits).toBeGreaterThan(actual.polygonOffsetUnits);
        }
        // An existing building a design redraws on its own footprint (Corbyn Street mansards) shares
        // its walls with the redraw: the existing materials sit behind, so the design's surface wins.
        for (const existing of [builtSolid, builtGhost, demolishedSolid, demolishedGhost]) {
            for (const design of [solid, ghost]) {
                expect(existing.polygonOffsetFactor).toBeGreaterThan(design.polygonOffsetFactor);
                expect(existing.polygonOffsetUnits).toBeGreaterThan(design.polygonOffsetUnits);
            }
        }
        expect(builtGhost.opacity).toBe(ghost.opacity);
        expect(builtSolid.color).toBe(solid.color);
        // Parcel slicing clones the material before the invisible depth pass is attached.
        for (const original of [massing, flagged]) {
            const color = context.clone(original);
            const depth = smoothTransparency.createDepthMaterial(color, { lessDepth: 2 });
            expect(color.polygonOffset).toBe(true);
            expect(depth.colorWrite).toBe(false);
            expect(depth.polygonOffsetFactor).toBe(original.polygonOffsetFactor);
            expect(depth.polygonOffsetUnits).toBe(original.polygonOffsetUnits);
            expect(color.opacity).toBe(original.opacity);
        }
    });

    function rebuildHarness(scope, built = 'ghost', planned = 'solid', isolated = null) {
        const existingBuildingsGroup = { children: [], userData: {} };
        const proposedBuildingsGroup = { children: [{ id: 'proposal-survives' }], userData: {} };
        const ineligibleBuildingsGroup = { children: [{ id: 'ineligible-survives' }] };
        const clear = vi.fn();
        const stubs = {
            window: {},
            scope, built, planned, isolated, existingGroup: existingBuildingsGroup, proposedGroup: proposedBuildingsGroup, ineligibleGroup: ineligibleBuildingsGroup,
            clearGroupChildren: clear, retireGroupAfterFrame: group => clear(group), disposeFloorPlans: vi.fn(), retainedFloorPlans: { drop: vi.fn(() => 0) },
            buildingDisplayPolicy: { resolveBuiltDisplayPolicy: mode => ({ visible: mode !== 'off', material: mode, showSurviving: true, showDemolished: false }) },
            // Existing buildings draw in their own pair, pushed back in depth so a redraw on the same footprint wins.
            buildingMaterials: { xray: 'xray-material', solid: 'solid-material', ghost: 'ghost-material', builtSolid: 'built-solid-material', builtGhost: 'built-ghost-material' },
            buildNearbyProposalBuildings3D: vi.fn(async () => {}), buildProposedBuildings3D: vi.fn(async () => {}),
            suggestedExisting: { material: null }, updateSuggestedExistingLayouts: vi.fn(),
            applyUseHighlight3D: vi.fn(), reconcileExistingFloorPlans: vi.fn(),
            buildIneligibleParcels3D: vi.fn(), ensureNearbyProposalBuildings: vi.fn(),
            ensureNearbyTrees: vi.fn(), rebuildTreesOnly: vi.fn(), ensureNearbyWater: vi.fn(), rebuildWaterOnly: vi.fn(),
            applyParcelIsolation: vi.fn(), isolateProposal: vi.fn(), updateXrayControls: vi.fn(), refreshClickStackFigures: vi.fn(),
            syncExistingFootprints: vi.fn(),
            invalidateThreeView: vi.fn(), ensureNearbyGreen: vi.fn(), ensureNearbyGround: vi.fn(), ensureNearbyFurniture: vi.fn(), noteSceneWork: vi.fn(),
            // Replacements are built off-scene and swapped into the scene group (7ed6200e9).
            THREE: { Group: class { constructor() { this.children = []; this.userData = {}; } } },
            sceneWork
        };
        const [rebuild, context] = extracted('rebuild3DBuildingsOnly', `
            let isActive=true, buildingGroup={ add() {}, remove() {} }, sunLayer=null;
            let sharedPlanRetainedIds=null;
            const buildingRefreshQueue = this.sceneWork.createRefreshQueue(family => build3DBuildingFamilies(family));
            let buildingBuildPending=false, buildingDisplaySnapshot=null, buildingsWorkGeneration=0, pendingModelLoads=0;
            let nearbyBuildingsRevision=0;
            let buildingsRenderGeneration=0, sceneAbort=null;
            let existingBuildingsGroup=this.existingGroup, proposedBuildingsGroup=this.proposedGroup;
            let ineligibleBuildingsGroup=this.ineligibleGroup;
            let xrayScope=this.scope, builtDisplay=this.built, plannedDisplay=this.planned;
            let realisticLayerActive=false, existingTransitAlignmentGroup={ visible: true }, showIneligibleParcels=false;
            let isolatedParcelId=this.isolated, isolatedProposalId=null;
            let existingFloorPlanShells=new Map();
        `, stubs, ['build3DBuildingFamilies', 'sharedPlanReconcile', 'xrayBuildingDisplay']);
        return [rebuild, context];
    }

    it.each([null, 'built', 'proposed'])('draws the building family selected by X-ray scope %s', async scope => {
        const [rebuild, c] = rebuildHarness(scope);
        await rebuild();
        // The designs' floor plans stay in view until the rebuild commits, which removes those it did not draw again.
        expect(c.disposeFloorPlans).toHaveBeenCalledExactlyOnceWith({ planned: true, keepPlanned: true });
        expect(c.retainedFloorPlans.drop).toHaveBeenCalledOnce();
        expect(c.buildNearbyProposalBuildings3D.mock.calls.map(call => call[1])).toEqual(scope === 'proposed' ? [] : ['built-ghost-material']);
        expect(c.buildProposedBuildings3D.mock.calls.map(call => call[1])).toEqual(scope === 'built' ? [] : ['solid-material']);
        expect(c.updateXrayControls).toHaveBeenCalledOnce();
        expect(c.applyUseHighlight3D).toHaveBeenCalledOnce();
    });
    it('respects display-off families and reapplies isolation after a rebuild', async () => {
        const [rebuild, c] = rebuildHarness(null, 'off', 'off', 'parcel-42');
        await rebuild();
        expect(c.disposeFloorPlans).toHaveBeenCalledOnce();
        expect(c.buildNearbyProposalBuildings3D).not.toHaveBeenCalled();
        expect(c.buildProposedBuildings3D).not.toHaveBeenCalled();
        expect(c.applyParcelIsolation).toHaveBeenCalledOnce();
    });
    it('an existing-context refresh preserves proposed families and does not rebuild scene scenery', async () => {
        const [rebuild, c] = rebuildHarness(null);
        await rebuild({ family: 'existing' });

        expect(c.clearGroupChildren.mock.calls).toEqual([[c.existingGroup]]);
        expect(c.proposedGroup.children).toEqual([{ id: 'proposal-survives' }]);
        expect(c.ineligibleGroup.children).toEqual([{ id: 'ineligible-survives' }]);
        expect(c.buildNearbyProposalBuildings3D).toHaveBeenCalledOnce();
        expect(c.buildProposedBuildings3D).not.toHaveBeenCalled();
        expect(c.rebuildTreesOnly).not.toHaveBeenCalled();
        expect(c.rebuildWaterOnly).not.toHaveBeenCalled();
    });
    it('rebuilds only the asked family with X-ray on, keeps the designs\' floor plans, and reconciles interiors after the commit', async () => {
        const [rebuild, c] = rebuildHarness('built');
        await rebuild({ family: 'existing' });
        expect(c.buildNearbyProposalBuildings3D).toHaveBeenCalledOnce();
        expect(c.buildProposedBuildings3D).not.toHaveBeenCalled();
        expect(c.proposedGroup.children).toEqual([{ id: 'proposal-survives' }]);
        expect(c.disposeFloorPlans).toHaveBeenCalledExactlyOnceWith({ planned: false, keepPlanned: true });
        expect(c.retainedFloorPlans.drop).not.toHaveBeenCalled();
        expect(c.reconcileExistingFloorPlans).toHaveBeenCalledOnce();
        // Estimated layouts of existing buildings are asked for once the build has committed, in its material.
        expect(c.updateSuggestedExistingLayouts).toHaveBeenCalledExactlyOnceWith(true);
        expect(c.suggestedExisting.material).toBe('built-ghost-material');
    });

    it('switches the active family and restores the exterior view on close', () => {
        const rebuild = vi.fn();
        const [set, context] = extracted('setXrayScope', '', {
            rebuild3DBuildingsOnly: rebuild, updateFloorModelLoads: vi.fn(), reconcileExistingFloorPlans: vi.fn(),
            applyModelSections: vi.fn(), updateXrayControls: vi.fn(), invalidateThreeView: vi.fn(), stopLayoutWaits: vi.fn(),
            disposeFloorPlans: vi.fn()
        });
        for (const scope of ['proposed', 'built', null]) {
            set(scope);
            expect(context.xrayScope).toBe(scope);
        }
        set(null);
        expect(rebuild).toHaveBeenCalledTimes(3);
        expect(context.disposeFloorPlans).toHaveBeenCalledTimes(2);
        expect(context.disposeFloorPlans).toHaveBeenCalledWith({ planned: false, existingSuggested: true });
        // The layouts the old scope was waiting for are no longer waited for.
        expect(context.stopLayoutWaits).toHaveBeenCalledTimes(3);
    });
    it("an arriving floor model adds only its building's group, rebuilds nothing, and its drop restores only that shell", async () => {
        const proximity = require('../../frontend/js/floor-plan-proximity.js');
        const meshA = { id: 'a', visible: true }, meshB = { id: 'b', visible: true };
        const existing = { visible: true, children: [meshA, meshB] };
        const added = [], removed = [], disposed = [];
        const modelB = { floorPlans: { storeys: [] }, footprint: null };
        const variables = `let xrayScope = 'built', isActive = true, buildingBuildPending = false, floorCutawayLevel = null, floorPlanErrors = 0;
            let existingBuildingsGroup = this.existing;
            let floorPlanGroup = { add: group => this.added.push(group), remove: group => this.removed.push(group) };
            const renderedFloorPlanKeys = new Set();
            const floorModelLoads = { models: new Map([['s:a', null]]), pending: new Map(), camera: null, revision: -1 };
            let existingFloorPlanShells = new Map([['s:a', { meshes: [this.existing.children[0]], building: { properties: {} }, material: 'ghost' }],
                ['s:b', { meshes: [this.existing.children[1]], building: { properties: {} }, material: 'ghost' }]]);
            const existingFloorPlanGroups = new Map(); let existingFloorPlanQueue = Promise.resolve();
            this.loads = floorModelLoads; this.groups = existingFloorPlanGroups;
            this.reconcile = () => reconcileExistingFloorPlans();`;
        const [request, c] = extracted('requestFloorModel', variables, { turf: {},
            existing, added, removed, floorPlanProximity: proximity, URLSearchParams, AbortController,
            window: { XrayControls: { floorModel: vi.fn(async () => modelB) } },
            rebuild3DBuildingsOnly: vi.fn(), updateFloorModelLoads: vi.fn(), updateXrayControls: vi.fn(), invalidateThreeView: vi.fn(),
            building3DHeightMeters: () => 29.5, THREE: {}, floorPlanGeometry: {}, latLngToXY: () => [0, 0], sceneWork, nextDrawnFrame: async () => {},
            floorPlanRenderer: { disposeGroup: group => disposed.push(group), setCutaway: vi.fn(),
                createBuildingGroupCooperative: vi.fn(async () => ({ isObject3D: true, userData: {} })) }
        }, ['reconcileExistingFloorPlans', 'removeExistingFloorPlanGroup', 'queueExistingFloorPlanGroup', 'addExistingFloorPlanGroup']);
        request('s:b', { object_id: 'b', floorPlansAvailable: { city: 'c', source: 's' } });
        await vi.waitFor(() => expect(added).toHaveLength(1));
        expect(c.window.XrayControls.floorModel.mock.calls[0].slice(0, 2)).toEqual([{ city: 'c', source: 's' }, 'b']);
        expect(c.rebuild3DBuildingsOnly).not.toHaveBeenCalled();
        expect(c.floorPlanRenderer.createBuildingGroupCooperative).toHaveBeenCalledOnce();
        expect(c.floorPlanRenderer.createBuildingGroupCooperative.mock.calls[0][1].properties.floorPlans).toBe(modelB.floorPlans);
        expect(c.groups.get('s:b')).toBe(added[0]);
        expect(added[0].userData).toMatchObject({ floorPlanFamily: 'existing-model', floorModelKey: 's:b', proxySource: 'ghost' });
        expect(existing.children[0]).toBe(meshA); expect(existing.children[1]).toBe(meshB);
        expect([meshA.visible, meshB.visible]).toEqual([true, false]);
        // The drop: only B's group goes, and B's own shell comes back.
        c.loads.models.delete('s:b');
        c.reconcile();
        expect(disposed).toEqual([added[0]]);
        expect(c.groups.size).toBe(0);
        expect([meshA.visible, meshB.visible]).toEqual([true, true]);
        expect(c.rebuild3DBuildingsOnly).not.toHaveBeenCalled();
    });
    it('requests floor models of marked buildings near the camera only while X-ray is on, and abandons them when it goes off', () => {
        const proximity = require('../../frontend/js/floor-plan-proximity.js');
        const face = lng => ({ coordinates: [[[lng, 0, 0], [lng + 1e-4, 1e-4, 10]]] });
        const buildings = [{ source: 's', object_id: 1, floorPlansAvailable: { city: 'c', source: 's' }, faces: [face(0)] },
            { source: 's', object_id: 2, floorPlansAvailable: { city: 'c', source: 's' }, faces: [face(1)] },
            { source: 's', object_id: 3, faces: [face(0)] }];
        const requested = [], abort = vi.fn();
        const variables = `let xrayScope = 'built'; let isActive = true; let nearbyBuildingsRevision = 1; let origin3857 = {}; let realisticLayerActive = false;
            let existingBuildingsGroup = { visible: true };
            const floorModelLoads = { models: new Map(), pending: new Map(), camera: null, revision: -1 };
            const floorModelCentres = new WeakMap(); const FLOOR_MODEL_RECHECK_M = 20;
            this.setScope = value => { xrayScope = value; }; this.loads = floorModelLoads;`;
        const [update, context] = extracted('updateFloorModelLoads', variables, { floorPlanProximity: proximity, nearbyProposalBuildings: buildings,
            camera: { position: { x: 0, y: 0, z: 30 } }, lifeMercatorK: () => 1, latLngToXY: (lat, lng) => [lng * 111320, lat * 111320],
            threeBuildingKey: b => `${b.source}:${b.object_id}`, rebuild3DBuildingsOnly: vi.fn(),
            requestFloorModel: key => { requested.push(key); context.loads.pending.set(key, { abort }); } }, ['floorModelCentre']);
        update(true);
        // Building 2 is ~111 km away, building 3 has no marker.
        expect(requested).toEqual(['s:1']);
        context.setScope(null);
        update(true);
        expect(abort).toHaveBeenCalledTimes(1);
        expect(context.loads.pending.size).toBe(0);
        update(true);
        expect(requested).toEqual(['s:1']);
        expect(context.rebuild3DBuildingsOnly).not.toHaveBeenCalled();
    });
    it('builds arriving interiors one at a time, the next after the previous one has been drawn', async () => {
        const proximity = require('../../frontend/js/floor-plan-proximity.js');
        const order = [], frames = [];
        const shell = { meshes: [{ visible: true }], building: { properties: {} }, material: 'ghost' };
        const variables = `let xrayScope = 'built', isActive = true, buildingBuildPending = false, floorCutawayLevel = null, floorPlanErrors = 0;
            let existingBuildingsGroup = { visible: true };
            let floorPlanGroup = { add() {}, remove() {} };
            const floorModelLoads = { models: new Map([['a', { floorPlans: {} }], ['b', { floorPlans: {} }]]), pending: new Map() };
            let existingFloorPlanShells = new Map([['a', this.shell], ['b', { ...this.shell, meshes: [{ visible: true }] }]]);
            const existingFloorPlanGroups = new Map(); let existingFloorPlanQueue = Promise.resolve();`;
        const [reconcile] = extracted('reconcileExistingFloorPlans', variables, { shell, floorPlanProximity: proximity, THREE: {}, floorPlanGeometry: {}, turf: {},
            latLngToXY: () => [0, 0], sceneWork, building3DHeightMeters: () => 10, updateXrayControls: vi.fn(), invalidateThreeView: vi.fn(),
            nextDrawnFrame: () => new Promise(resolve => frames.push(resolve)),
            floorPlanRenderer: { disposeGroup: vi.fn(), setCutaway: vi.fn(), createBuildingGroupCooperative: async (_three, feature) => {
                order.push(feature); return { isObject3D: true, userData: {} }; } }
        }, ['removeExistingFloorPlanGroup', 'queueExistingFloorPlanGroup', 'addExistingFloorPlanGroup']);
        reconcile();
        await vi.waitFor(() => expect(frames).toHaveLength(1));
        expect(order).toHaveLength(1);
        frames[0]();
        await vi.waitFor(() => expect(order).toHaveLength(2));
    });
    it('appendBuildingFloorPlans does no work while disabled and deduplicates registered geometry', async () => {
        const add = vi.fn(), create = vi.fn(() => ({ userData: { cbFloorPlan: true } }));
        const feature = { properties: { floorPlans: { registration: { corners: [[1, 2]] }, storeys: [{ id: 'f1' }] } } };
        const renderer = { createBuildingGroupCooperative: vi.fn(async () => create()), setCutaway: vi.fn() };
        const [append] = extracted('appendBuildingFloorPlans', 'let xrayScope=null; let floorPlanGroup={add:this.add}; let renderedFloorPlanKeys=new Set(); const retainedFloorPlans={take:()=>null}; let floorPlanErrors=0; let buildingsWorkGeneration=0;', { add, THREE: {}, turf: {}, sceneWork, floorPlanRenderer: renderer, floorPlanGeometry: {}, latLngToXY: () => [0, 0], isActive: true });
        await expect(append(feature)).resolves.toBe(false);
        expect(create).not.toHaveBeenCalled();
        expect(add).not.toHaveBeenCalled();
        const [enabledAppend] = extracted('appendBuildingFloorPlans', 'let xrayScope="proposed"; let floorCutawayLevel=1; let floorPlanGroup={add:this.add}; let renderedFloorPlanKeys=new Set(); const retainedFloorPlans={take:()=>null}; let floorPlanErrors=0; let buildingsWorkGeneration=0;', { add, THREE: {}, turf: {}, sceneWork, isActive: true, floorPlanRenderer: renderer, floorPlanGeometry: {}, latLngToXY: () => [0, 0] });
        await expect(enabledAppend(feature)).resolves.toMatchObject({ userData: { cbFloorPlan: true, floorPlanFamily: 'planned' } });
        await expect(enabledAppend(feature)).resolves.toBe(true); expect(create).toHaveBeenCalledTimes(1); expect(add).toHaveBeenCalledTimes(1);
    });
    it('a rebuild keeps the designs\' floor plans in view, takes back the same drawing and drops the rest at its commit', async () => {
        const plansApi = require('../../frontend/js/three-floor-plans.js');
        const group = (key, proxy = 'solid') => ({ userData: { cbFloorPlan: true, floorPlanFamily: 'planned', floorPlanKey: key, floorPlanProxy: proxy }, children: [], traverse() {} });
        const feature = { properties: { floorPlans: { registration: { corners: [[1, 2]] }, storeys: [{ id: 'f1' }] } } };
        const key = JSON.stringify([undefined, undefined, feature.properties.floorPlans.registration, ['f1']]);
        const same = group(key), gone = group('other'), stale = group('stale', 'ghost'), children = [same, gone, stale], create = vi.fn();
        const plans = { children, add: item => { if (!children.includes(item)) children.push(item); item.parent = plans; }, remove: item => { children.splice(children.indexOf(item), 1); item.parent = null; } };
        children.forEach(item => { item.parent = plans; });
        const retained = plansApi.createRetainedPlans();
        const [disposePlans, c] = extracted('disposeFloorPlans', 'let floorPlanGroup=this.plans; let renderedFloorPlanKeys=new Set(); let floorPlanErrors=0; const existingFloorPlanGroups=new Map(); const suggestedPlanTotals={}; const suggestedPlanByParcel=new Map(); const suggestedPlanByProposal=new Map(); const suggestedSteppedDone=new Map(); let xrayScope="proposed"; let floorCutawayLevel=null; let buildingsWorkGeneration=0; const suggestedExisting={generation:0};',
            { plans, retainedFloorPlans: retained, isActive: true, THREE: {}, turf: {}, sceneWork, floorPlanGeometry: {}, latLngToXY: () => [0, 0], resetSuggestedExisting: vi.fn(),
                floorPlanRenderer: { disposeGroup: vi.fn(), setCutaway: vi.fn(), createBuildingGroupCooperative: create } },
            ['appendBuildingFloorPlans']);
        disposePlans({ planned: true, keepPlanned: true });
        expect(children).toEqual([same, gone, stale]); expect(c.floorPlanRenderer.disposeGroup).not.toHaveBeenCalled();
        // The rebuild draws the same plan in the same material: the shown group is reused, nothing is built.
        await expect(c.appendBuildingFloorPlans(feature, 'solid', 9)).resolves.toBe(same);
        expect(create).not.toHaveBeenCalled();
        // A drawing in another material is not reused.
        expect(retained.take('stale', plans, 'planned', 'solid')).toBeNull();
        expect(retained.drop()).toBe(2);
        expect(children).toEqual([same]);
    });
    it('appendBuildingFloorPlans reports renderer failures without throwing', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
        const error = new Error('bad plan');
        try {
            const [append] = extracted('appendBuildingFloorPlans', `
                let xrayScope='proposed', floorPlanGroup={add() {}}, floorPlanErrors=0;
                const renderedFloorPlanKeys=new Set(), retainedFloorPlans={take:()=>null};`, {
                THREE: {}, turf: {}, sceneWork, floorPlanGeometry: {}, latLngToXY: () => [0, 0],
                floorPlanRenderer: { createBuildingGroupCooperative: vi.fn().mockRejectedValue(error) }
            });
            await expect(append({ properties: { name: 'bad', floorPlans: { registration: {}, storeys: [] } } })).resolves.toBe(false);
            expect(logged).toHaveBeenCalledExactlyOnceWith('[3D] Invalid floor plans for building', 'bad', error);
        } finally {
            logged.mockRestore();
        }
    });
    it('cutaway changes visibility without rebuilding mesh geometry', () => {
        const groups = [{ id: 'a', userData: {} }, { id: 'b', userData: {} }], setCutaway = vi.fn(), update = vi.fn(), sections = vi.fn(), write = vi.fn();
        const [cut] = extracted('setFloorCutaway', 'let floorCutawayLevel=null; let floorPlanGroup={children:this.groups};',
            { groups, floorPlanRenderer: { setCutaway }, applyModelSections: sections, updateXrayControls: update, invalidateThreeView: vi.fn(), writeXrayView: write },
            ['applyFloorCutaway']);
        cut(2);
        expect(setCutaway.mock.calls).toEqual([[groups[0],2],[groups[1],2]]);
        cut(null);
        expect(setCutaway.mock.calls.slice(2)).toEqual([[groups[0],null],[groups[1],null]]);
        cut(NaN); expect(setCutaway).toHaveBeenCalledTimes(4); expect(update).toHaveBeenCalledTimes(2); expect(sections).toHaveBeenCalledTimes(2);
        // The open storey is written to the address with the chosen building.
        expect(write).toHaveBeenCalledTimes(2);
    });
    it('cuts only the chosen building; choosing another building, or none, opens every building at its top storey', () => {
        const groups = [{ userData: { apartmentBuilding: 'a' } }, { userData: { floorPlanKey: 'b' } }], setCutaway = vi.fn();
        const [choose, c] = extracted('setApartmentAddress', 'let floorPlanGroup={children:this.groups};',
            { groups, floorPlanRenderer: { setCutaway }, applyModelSections: vi.fn(), updateXrayControls: vi.fn(), invalidateThreeView: vi.fn() },
            ['applyFloorCutaway', 'setFloorCutaway']);
        const cutOf = () => groups.map(group => setCutaway.mock.calls.filter(call => call[0] === group).at(-1)?.[1]);
        choose({ building: 'b', unit: null, storey: null });
        vm.runInContext('setFloorCutaway(3)', c);
        expect(cutOf()).toEqual([null, 3]);
        // The same building with an apartment keeps its cut; another building opens at its top floor.
        vm.runInContext("setApartmentAddress({ building: 'b', unit: '3::1', storey: null })", c);
        expect(cutOf()).toEqual([null, 3]);
        vm.runInContext("setApartmentAddress({ building: 'a', unit: null, storey: null })", c);
        expect(cutOf()).toEqual([null, null]);
        // A link's storey opens its building there.
        vm.runInContext("setApartmentAddress({ building: 'b', unit: null, storey: -1 })", c);
        expect(cutOf()).toEqual([null, -1]);
        vm.runInContext('setApartmentAddress(null)', c);
        expect(cutOf()).toEqual([null, null]);
    });
    it('a rendered architectural model replaces its opaque proxy and leaves other buildings intact', async () => {
        const model={properties:{name:'model'},geometry:{}}, ordinary={properties:{name:'ordinary'},geometry:{}};
        const draw=vi.fn(), group={};
        const [build] = extracted('buildProposedBuildings3D', 'let plannedRepresentation="both",buildOutDisplaySalt=0;let buildingMaterials={};', {
            window:{ proposedBuildings:[model,ordinary], UrbanRuleVariation:{plannedDrawPlan:feature=>({buildOut:feature})} },
            turf:{}, appendBuildingFloorPlans:feature=>feature===model, appendSuggestedFloorPlans:()=>false,
            createBuildingSlices:draw, estimateBuildingHeightMeters:()=>9, sceneWork,
            displayedFeatures:features=>features, buildoutSiteOf:()=>null
        });
        await build(group,'solid');
        expect(draw).toHaveBeenCalledExactlyOnceWith(ordinary,9,'solid',group,ordinary,null);
    });
    it('disposeFloorPlans keeps existing buildings\' interiors across builds until explicitly disposed', () => {
        const group = (family, key) => ({ userData: { floorPlanFamily: family, floorPlanKey: key } });
        const planned = group('planned', 'p'), suggested = group('existing-suggested', 's'), model = group('existing-model', 'm');
        const children = [planned, suggested, model], dispose = vi.fn(), keys = new Set(['p', 's', 'm']);
        const remove = item => children.splice(children.indexOf(item), 1);
        const [disposePlans, c] = extracted('disposeFloorPlans', 'let floorPlanGroup={children:this.children,remove:this.remove}; let renderedFloorPlanKeys=this.keys; const retainedFloorPlans={keep() {}}; let floorPlanErrors=3; const existingFloorPlanGroups=new Map([["m",1]]); const suggestedPlanTotals={buildings:2,slices:3,flagged:1,apartments:4,cores:2,pendingStreets:true}; const suggestedPlanByParcel=new Map([["a",1]]); const suggestedPlanByProposal=new Map([["p",1]]); const suggestedSteppedDone=new Map([["p|t",true]]);', { children, remove, keys, floorPlanRenderer: { disposeGroup: dispose }, resetSuggestedExisting: vi.fn() });
        // A build of existing shells leaves planned, existing-suggested and existing-model floor plans in place (no flicker).
        disposePlans({ planned: false });
        expect(children).toEqual([planned, suggested, model]); expect([...keys]).toEqual(['p', 's', 'm']);
        expect(c.resetSuggestedExisting).not.toHaveBeenCalled();
        // A build of planned buildings disposes only planned, keeping existing interiors untouched.
        disposePlans();
        expect(children).toEqual([suggested, model]); expect([...keys]).toEqual(['s', 'm']);
        expect(c.resetSuggestedExisting).not.toHaveBeenCalled();
        // Explicit existingSuggested disposal (scope off, access change, teardown) clears existing-suggested.
        disposePlans({ planned: false, existingSuggested: true });
        expect(children).toEqual([model]); expect([...keys]).toEqual(['m']);
        expect(c.resetSuggestedExisting).toHaveBeenCalledOnce();
        disposePlans({ planned: true, models: true, existingSuggested: true });
        expect(children).toEqual([]); expect(keys.size).toBe(0); expect(dispose).toHaveBeenCalledTimes(3);
    });
    it('applyIsolationVisibility filters floor-plan wrappers by parcel identity', () => {
        const [apply, context] = extracted('applyIsolationVisibility', `let flatGroup=null; let roadGroundGroup=null; let buildingGroup=null; let existingBuildingsGroup={children:[]}; let proposedBuildingsGroup={children:[]}; let ineligibleBuildingsGroup={children:[]}; let floorPlanGroup=this.fpGroup; let plannedFlatGroup=null; let parkGroup=null; let squareGroup=null; let lakeGroup=null; let stationGroup=null; let existingTransitAlignmentGroup=null; let treesGroup=null; let lifeGroup=null; let planningSourcesGroup=null; let isolationHidden=[];`, { fpGroup: { children: [{ userData: { parcelId: 'keep' }, visible: true }, { userData: { parcelId: 'hide' }, visible: true }] }, turf: { point: () => ({}), booleanPointInPolygon: () => false }, updateXrayControls: vi.fn(), syncExistingFootprints: vi.fn(), invalidateThreeView: vi.fn(), window: { __threeSceneIsolation: require('../../frontend/js/three-scene-isolation.js') } });
        apply(new Set(['keep']), []);
        expect(context.fpGroup.children.map(child => child.visible)).toEqual([true, false]);
    });

    // Suggested default layouts: generated per parcel slice, flagged red when the core does not fit.
    function suggestedHarness(overrides = {}) {
        const okPlans = { suggested: true, registration: { corners: [[0, 0], [1, 0], [1, 1], [0, 1]] }, storeys: [{ id: 'f0' }] };
        const slices = overrides.slices || [
            { parcelId: 'A', footprint: { type: 'Feature', geometry: { type: 'Polygon', coordinates: [] } },
                result: { floorPlans: okPlans, warnings: [], summary: { cores: 1, apartmentsPerFloor: 2, heightM: 12 } } },
            { parcelId: 'B', footprint: { type: 'Feature', geometry: { type: 'Polygon', coordinates: [] } },
                result: { floorPlans: null, warnings: [{ code: 'core-does-not-fit' }], summary: { cores: 0, apartmentsPerFloor: 0 } } }
        ];
        const stubs = {
            suggestedFloorPlans: {}, suggestedPlanContext: { planBuilding: vi.fn(() => ({ slices, floors: 4 })), neighbourPool: vi.fn(() => []) },
            window: { UrbanRuleVariation: { plannedDrawPlan: feature => ({ buildOut: feature, massing: null }) }, LiveParcelFabric: { queryBounds: () => ['parcel'] },
                proposedBuildings: [], buildingFeaturePool: [], STOREY_HEIGHT_M: 3.3, BuildingUse: require('../../frontend/js/building-use.js') },
            turf: { bbox: () => [0, 0, 1, 1] }, estimateBuildingHeightMeters: () => 12, suggestedStreetsFor: vi.fn(() => ['road']),
            recordSuggestedSlice: vi.fn(), buildingFacades: { buildingKey: () => 'k', buildingDesign: () => ({ bayWidth: 3.2 }) },
            appendBuildingFloorPlans: vi.fn(() => true), polygonFeatureToMeshes: vi.fn(() => [{ userData: {} }]), createBuildingSlices: vi.fn(), appendFlaggedFlats: vi.fn(),
            ...(overrides.stubs || {})
        };
        // The page's layouts (estimated-layouts.js), the one source of flats the 2D map uses too: the real
        // service, reading the page as both views do (estimated-layout-inputs.js) from the same stubs.
        stubs.window = { ...stubs.window, turf: stubs.turf, estimateBuildingHeightMeters: stubs.estimateBuildingHeightMeters,
            __threeBuildingFacades: stubs.buildingFacades, __defaultFloorPlanContext: { regionOf: () => 'HR', ...stubs.suggestedPlanContext } };
        stubs.layoutsPage = layoutsService(stubs.window, () => stubs.suggestedStreetsFor(), (subject, context) => stubs.suggestedPlanContext.planBuilding(subject, context));
        const [append, c] = extracted('appendSuggestedFloorPlans', `
            let xrayScope=${JSON.stringify(overrides.scope === undefined ? 'proposed' : overrides.scope)}, floorPlanGroup={}, floorPlanErrors=0, buildingsWorkGeneration=0, isActive=true;
            let plannedRepresentation='both', buildOutDisplaySalt=0, suggestedAccess='${overrides.access || 'auto'}', layoutAbort=new AbortController();
            const suggestedPlanCache=new Map(), suggestedSteppedDone=new Map();
            const suggestedPlanTotals={buildings:0,slices:0,flagged:0,apartments:0,cores:0,northFlats:0,pendingStreets:false};
            const buildingMaterials={flagged:'flagged-material',massing:'massing-material'};
            this.totals=suggestedPlanTotals;
        `, stubs, ['layoutOptions']);
        return { append, c, slices };
    }
    it('appendSuggestedFloorPlans stays out of the way outside Proposed X-ray, and never second-guesses evidence', async () => {
        const feature = { geometry: {}, properties: { name: 'house' } };
        const off = suggestedHarness({ scope: 'built' });
        await expect(off.append(feature, 'm', { add: vi.fn() }, {})).resolves.toBe(false);
        expect(off.c.suggestedPlanContext.planBuilding).not.toHaveBeenCalled();
        await expect(suggestedHarness({ scope: null }).append(feature, 'm', { add: vi.fn() }, {})).resolves.toBe(false);
        const on = suggestedHarness();
        await expect(on.append({ geometry: {}, properties: { floorPlans: {} } }, 'm', { add: vi.fn() }, {})).resolves.toBe(false);
        await expect(on.append({ geometry: {}, properties: { modelUrl: 'x.glb' } }, 'm', { add: vi.fn() }, {})).resolves.toBe(false);
        expect(on.c.suggestedPlanContext.planBuilding).not.toHaveBeenCalled();
    });
    it('appendSuggestedFloorPlans draws a generated interior per fitting slice and a red volume per flagged one, leaving the proposal untouched', async () => {
        const { append, c, slices } = suggestedHarness();
        const feature = { geometry: {}, properties: { name: 'block piece', proposalId: 'p1', buildingIndex: 2 } };
        const group = { add: vi.fn() };
        await expect(append(feature, 'planned-material', group, {})).resolves.toBe(true);
        expect(c.suggestedPlanContext.planBuilding).toHaveBeenCalledOnce();
        const [subject, context] = c.suggestedPlanContext.planBuilding.mock.calls[0];
        expect(subject).toBe(feature);
        expect(context).toMatchObject({ owner: feature, parcels: ['parcel'], heightM: 12, storeyFallbackM: 3.3, roads: ['road'], region: 'HR', rules: { facadeBayWidthM: 3.2 }, accessOverride: 'auto' });
        expect(c.recordSuggestedSlice).toHaveBeenCalledTimes(2);
        const [modelled, material, proxyHeight] = c.appendBuildingFloorPlans.mock.calls[0];
        expect(modelled.properties).toMatchObject({ name: 'block piece', parcelId: 'A', floorPlans: slices[0].result.floorPlans });
        expect(modelled.geometry).toBe(slices[0].footprint.geometry);
        expect(material).toBe('planned-material');
        expect(proxyHeight).toBe(12);
        expect(feature.properties.floorPlans).toBeUndefined();
        expect(c.polygonFeatureToMeshes).toHaveBeenCalledExactlyOnceWith(slices[1].footprint, 'flagged-material', 0, 12);
        expect(group.add).toHaveBeenCalledOnce();
        // The red volume carries its design so Compare shows it on that design's side (905311f13).
        expect(group.add.mock.calls[0][0].userData).toEqual({ parcelId: 'B', cbSuggestedLayoutWarnings: slices[1].result.warnings, designIds: ['p1'] });
        expect(c.totals).toMatchObject({ buildings: 1, slices: 2, flagged: 1, apartments: 2, cores: 1 });
        // The drawn slice's north-only flats are painted on its group; the view's Access reaches the planner.
        expect(c.appendFlaggedFlats).toHaveBeenCalledExactlyOnceWith(true, slices[0].result);
        const corridor = suggestedHarness({ access: 'corridor' });
        await corridor.append(feature, 'm', { add: vi.fn() }, {});
        expect(corridor.c.suggestedPlanContext.planBuilding.mock.calls[0][1].accessOverride).toBe('corridor');
    });
    it('appendSuggestedFloorPlans lays out the stepped parts of one building once, as a whole, and paints each part red at its own height when nothing fits', async () => {
        const podium = { geometry: {}, properties: { proposalId: 'p1', buildingId: 'tower', buildingIndex: 0, floors: 4, use: 'office' } };
        const shaft = { geometry: {}, properties: { proposalId: 'p1', buildingId: 'tower', buildingIndex: 1, floors: 17, use: 'residential' } };
        const other = { geometry: {}, properties: { proposalId: 'p1', buildingId: 'hall', buildingIndex: 2 } };
        const heights = new Map([[podium, 17.5], [shaft, 65.5], [other, 9]]);
        const flagged = [{ parcelId: null, footprint: { type: 'Feature', geometry: {} }, result: { floorPlans: null, warnings: [{ code: 'core-does-not-fit', severity: 'error' }], summary: {} } }];
        const window = { UrbanRuleVariation: { plannedDrawPlan: feature => ({ buildOut: feature, massing: null }) }, LiveParcelFabric: { queryBounds: () => [] },
            proposedBuildings: [podium, shaft, other], buildingFeaturePool: [], STOREY_HEIGHT_M: 3.3, BuildingUse: require('../../frontend/js/building-use.js') };
        const { append, c } = suggestedHarness({ stubs: { window, estimateBuildingHeightMeters: feature => heights.get(feature) ?? 12,
            suggestedPlanContext: { planBuilding: vi.fn(() => ({ slices: flagged, floors: 17 })), neighbourPool: vi.fn(() => []) } } });
        const group = { add: vi.fn() };
        await expect(append(podium, 'm', group, {})).resolves.toBe(true);
        expect(c.suggestedPlanContext.planBuilding).toHaveBeenCalledOnce();
        expect(c.suggestedPlanContext.planBuilding.mock.calls[0][1].parts).toEqual([{ feature: podium, heightM: 17.5 }, { feature: shaft, heightM: 65.5 }]);
        expect(c.polygonFeatureToMeshes.mock.calls.map(call => [call[0], call[3]])).toEqual([[podium, 17.5], [shaft, 65.5]]);
        // With a layout, its closed storeys take each part's own outline and storey count.
        const okPlans = { storeys: [{ id: 'f0', units: [] }], generator: { parameters: { plates: [4, 17] } } };
        const fits = suggestedHarness({ slices: [{ ...flagged[0], result: { floorPlans: okPlans, warnings: [], summary: { heightM: 65.5 } } }],
            stubs: { window, estimateBuildingHeightMeters: feature => heights.get(feature) ?? 12 } });
        await fits.append(podium, 'm', group, {});
        expect(fits.c.appendBuildingFloorPlans.mock.calls[0].at(-1)).toEqual([{ geometry: podium.geometry, floors: 4 }, { geometry: shaft.geometry, floors: 17 }]);
        // The other part draws nothing of its own; another building of the design is its own.
        await expect(append(shaft, 'm', group, {})).resolves.toBe(true);
        expect(c.suggestedPlanContext.planBuilding).toHaveBeenCalledOnce();
        await append(other, 'm', group, {});
        expect(c.suggestedPlanContext.planBuilding).toHaveBeenCalledTimes(2);
        expect(c.suggestedPlanContext.planBuilding.mock.calls[1][1].parts).toBeUndefined();
        // Offices have a layout; a building of another use has none.
        await expect(append({ geometry: {}, properties: { use: 'industrial' } }, 'm', group, {})).resolves.toBe(false);
    });
    it('appendSuggestedFloorPlans keeps the translucent envelope when the plan draws an example inside it', async () => {
        const massing = { geometry: {}, properties: {} };
        const { append, c } = suggestedHarness({ stubs: { window: {
            UrbanRuleVariation: { plannedDrawPlan: feature => ({ buildOut: feature, massing, massingStyle: 'envelope' }) },
            LiveParcelFabric: null, proposedBuildings: [], buildingFeaturePool: [], STOREY_HEIGHT_M: 3.3, BuildingUse: require('../../frontend/js/building-use.js')
        } } });
        await expect(append({ geometry: {}, properties: {} }, 'm', { add: vi.fn() }, {})).resolves.toBe(true);
        expect(c.createBuildingSlices).toHaveBeenCalledExactlyOnceWith(massing, 12, 'massing-material', expect.anything(), null);
    });
    it('records slices per parcel and per proposal, and the panels read them back', () => {
        const variables = `
            let xrayScope='proposed';
            const suggestedPlanByParcel=new Map(); const suggestedPlanByProposal=new Map();
            this.byParcel=suggestedPlanByParcel; this.byProposal=suggestedPlanByProposal;`;
        const stubs = { threeI18n: (key, fallback) => fallback };
        const [record, c] = extracted('recordSuggestedSlice', variables, stubs);
        const owner = { properties: { proposalId: 'p1' } };
        const ok = { floorPlans: { storeys: [{ units: [{ kind: 'apartment' }, { kind: 'apartment' }] }, { units: [{ kind: 'apartment' }, { kind: 'apartment' }] }] }, warnings: [], summary: { cores: 1, apartmentsPerFloor: 2, rooms: 9 } };
        const bad = { floorPlans: null, warnings: [{ severity: 'error', message: 'Too small to fit a minimum stair core of 4.6 × 5.87 m behind the front facade.' }], summary: { cores: 0, apartmentsPerFloor: 0 } };
        record(owner, { parcelId: 'A', wing: null, result: ok }, 2);
        record(owner, { parcelId: 'B', wing: null, result: bad }, 2);
        expect(c.byProposal.get('p1')).toEqual({ buildings: 1, flagged: 1, apartmentsPerFloor: 2, apartments: 4, cores: 1 });
        const panelVariables = `let xrayScope='proposed'; const suggestedPlanByParcel=this.byParcel; const suggestedPlanByProposal=this.byProposal;`;
        const [parcelText] = extracted('suggestedParcelPanelText', panelVariables, { ...stubs, byParcel: c.byParcel, byProposal: c.byProposal });
        expect(parcelText('A')).toBe('1 core(s) · 2 apartments per storey · 9 rooms');
        expect(parcelText('B')).toMatch(/^No default layout fits: Too small/);
        expect(parcelText('Z')).toBe('');
        const [proposalText] = extracted('suggestedProposalPanelText', panelVariables, { ...stubs, byParcel: c.byParcel, byProposal: c.byProposal });
        expect(proposalText({ proposalId: 'p1' })).toBe('Estimated layouts: 1 buildings · 2 apartments per storey · 4 in total 1 in red: too small for a minimum stair core.');
        const [offText] = extracted('suggestedProposalPanelText', `let xrayScope=null; const suggestedPlanByParcel=new Map(); const suggestedPlanByProposal=this.byProposal;`, { ...stubs, byProposal: c.byProposal });
        expect(offText({ proposalId: 'p1' })).toBe('');
    });
    it('setSuggestedAccess rebuilds once per change of the view\'s Access and reads anything else as automatic', () => {
        const [set, context] = extracted('setSuggestedAccess', `let suggestedAccess='auto'; this.read=()=>suggestedAccess;`,
            { rebuild3DBuildingsOnly: () => context.calls.push('rebuild'), updateXrayControls: () => context.calls.push('update') });
        set('corridor');
        expect(context.read()).toBe('corridor');
        set('corridor');
        expect(context.calls).toEqual(['rebuild', 'update']);
        set('spiral');
        expect(context.read()).toBe('auto');
        expect(context.calls).toEqual(['rebuild', 'update', 'rebuild', 'update']);
    });
    it('appendFlaggedFlats paints each north-only flat red on the storeys it occupies, inside that storey', () => {
        const meshes = [];
        const floor = (id, level) => ({ userData: { cbFloorPlanFloor: true, id, level }, children: [], add(mesh) { this.children.push(mesh); } });
        const floors = [floor('s-1', -1), floor('s0', 0), floor('s1', 1), floor('s2', 2)];
        const group = { isObject3D: true, userData: {}, children: [{ userData: {} }, ...floors] };
        const ring = [[16, 45], [16.0001, 45], [16.0001, 45.0001], [16, 45]];
        const result = {
            summary: { flats: [{ id: 'flat-1', flag: 'north-single-aspect', rings: [ring] }, { id: 'flat-2', flag: null, rings: [ring] }] },
            floorPlans: { storeys: [
                { id: 's-1', units: [{ id: 'garage--1', kind: 'garage' }] },
                { id: 's0', units: [{ id: 'flat-1-0', kind: 'shop' }, { id: 'flat-2-0', kind: 'shop' }] },
                { id: 's1', units: [{ id: 'flat-1-1', kind: 'apartment', flag: 'north-single-aspect' }, { id: 'flat-2-1', kind: 'apartment' }] },
                { id: 's2', units: [{ id: 'flat-1-2', kind: 'apartment', flag: 'north-single-aspect' }, { id: 'flat-2-2', kind: 'apartment' }] }] }
        };
        const [paint] = extracted('appendFlaggedFlats', `const buildingMaterials={flagged:{clone:()=>({ dispose() {} })}};`, { THREE: {}, latLngToXY: (lat, lng) => [lng, lat], configureBuildingMaterial: () => 'red-copy', floorPlanRenderer: {
            setFloorOverlay: (level, create) => { level.overlay = create; }, createFloorOverlay: (_three, polygons, material) => {
            const mesh = { userData: {}, geometry: { attributes: { position: { count: 3 } } }, material, polygons }; meshes.push(mesh); return mesh; } } });
        expect(paint(group, result)).toBe(2);
        expect(floors.map(f => Boolean(f.overlay))).toEqual([false, false, true, true]);
        expect(meshes).toHaveLength(0);
        floors[2].overlay();
        expect(meshes).toHaveLength(1);
        expect(meshes.every(mesh => mesh.material === 'red-copy' && mesh.userData.cbSuggestedFlag === 'north-single-aspect')).toBe(true);
        expect(meshes[0].polygons).toEqual([[[[16, 45], [16.0001, 45], [16.0001, 45.0001], [16, 45]]]]);
        expect(paint(group, { summary: { flats: [] }, floorPlans: result.floorPlans })).toBe(0);
        expect(paint(true, result)).toBe(0); // an already drawn model is not repainted
    });
    it('keeps one scope pressed and exposes access options while X-ray is active', () => {
        const access = {}, select = {}, toolbar = {}, note = { hidden: true, querySelector: () => ({}) }, buttons = Object.fromEntries(['proposed', 'built']
            .map(scope => [scope, { setAttribute: vi.fn() }]));
        const [update, c] = extracted('updateXrayControls', `
            let xrayButton=null, xrayToolbar=this.toolbar, xrayScopeButtons=this.buttons;
            let suggestedAccessControl=this.access, suggestedAccessSelect=this.select, suggestedAccess='point';
            let floorCutawayControl=null, floorCutawaySelect=null, storeyUpButton=null, storeyDownButton=null, floorCutawayLevels=[], xrayNote=null;
            const sectionedModels=new Set();
            let xrayZoomNote=this.note, xrayDetailShown=false, isActive=true;
            const floorPlanGroup={ children: [{ visible: true, userData: { detailBounds: {} } }] };`, { toolbar, buttons, access, select, note }, ['syncXrayZoomNote', 'chosenDesignUnapplied', 'openedModels', 'storeyMovesModels', 'isChosenModel', 'modelBuildingOf', 'pickedStoreyLevel']);
        for (const scope of ['built', 'proposed', null]) {
            c.xrayScope = scope;
            update();
            expect(toolbar.hidden).toBe(scope === null);
            expect(access.hidden).toBe(scope === null);
            // A floor-planned building but none up close: the zoom note shows while X-ray is on.
            expect(note.hidden).toBe(scope === null);
            for (const role of ['proposed', 'built']) {
                expect(buttons[role].setAttribute).toHaveBeenLastCalledWith('aria-pressed', String(role === scope));
            }
        }
        expect(select.value).toBe('point');
    });
    it('replaces only the source shell of a visible building with detailed estimated storeys', () => {
        const group = (id, detailVisible, visible = true) => ({ visible, userData: { floorPlanFamily: 'existing-suggested',
            detailVisible, planningBuiltFeature: { properties: { source: 'buildings', id } } } });
        const shells = new Map([1, 2, 3, 4].map(id => [`buildings:${id}`, { meshes: [{ id }] }]));
        const groups = [group(1, true), group(2, false), group(3, true, false)];
        const [replaced] = extracted('replacedXrayShells', 'let xrayScope = "built";', {
            floorPlanGroup: { visible: true, children: groups }, existingFloorPlanShells: shells
        }, ['threeBuildingKey']);
        expect([...replaced()]).toEqual(shells.get('buildings:1').meshes);
        groups[0].userData.detailVisible = false;
        expect([...replaced()]).toEqual([]);
    });
    it('estimated layouts of existing buildings follow the camera: none from afar, the nearest as it comes in, dropped as it leaves', async () => {
        const flush = async () => { for (let i = 0; i < 30; i++) await new Promise(resolve => setImmediate(resolve)); };
        const ensure = vi.fn(() => Promise.resolve());
        // Buildings along x (metres). b10 is an office its source states; guess30's only height is the
        // seeded default guess; atlas20's only height is the atlas's satellite estimate.
        const building = (id, x, props = {}) => ({ x, geometry: {}, properties: { source: 'osm', id, height_m: null, floors: null, ...props } });
        const pool = [building('b5', 5, { floors: 3 }), building('b10', 10, { floors: 3, use: 'office' }), building('atlas20', 20),
            building('guess30', 30), building('b40', 40, { floors: 4 }), building('b150', 150, { floors: 2 }), building('b400', 400, { floors: 2 })];
        const records = [{ source: 'osm', object_id: 'atlas20', height_source: 'estimated', height_estimate_source: 'global-building-atlas', z_min: 0, z_max: 15 },
            { source: 'osm', object_id: 'guess30', height_source: 'estimated', z_min: 0, z_max: 9 }];
        // The layout worker refuses a second calculation while one runs: plans must wait their turn.
        let running = 0;
        const planBuilding = vi.fn(async feature => {
            if (running) throw new Error('A layout calculation is already in progress.');
            running++;
            await new Promise(resolve => setImmediate(resolve));
            running--;
            return { slices: [{ footprint: feature, result: { floorPlans: {}, summary: { heightM: 9 } } }] };
        });
        const disposed = [];
        const parent = { remove: vi.fn() };
        const camera = { position: { x: 0, y: 0, z: 600 } };
        const surveyed = new Map();
        const page = { buildingFeaturePool: pool, proposedBuildings: [], STOREY_HEIGHT_M: 3, ensureBuildingFootprintsForBounds: ensure, blocks: records,
            BuildingUse: require('../../frontend/js/building-use.js'), BuildingHeight: require('../../frontend/js/building-height.js'),
            HeightSurveyClient: { peekHeight: key => surveyed.get(key) },
            EstimatedLayoutInputs: require('../../frontend/js/estimated-layout-inputs.js'),
            turf: { bbox: feature => feature === 'circle' ? [-1, -1, 1, 1] : [feature.x, 0, feature.x, 0] }, __defaultFloorPlanContext: { neighbourPool: () => [] } };
        // The page's layouts plan one at a time, as the worker requires.
        const layouts = layoutsService(page, () => [], (subject, context) => planBuilding(subject, context))();
        const [update, c] = extracted('updateSuggestedExistingLayouts', `
            let xrayScope='built', isActive=true, realisticLayerActive=false, floorPlanGroup={}, buildingsWorkGeneration=0, buildingBuildPending=false;
            let nearbyBuildingsRevision=0, nearbyProposalBuildingsKey='near', floorPlanErrors=0, suggestedAccess='corridor';
            let plannedRepresentation='both', buildOutDisplaySalt='', layoutAbort=new AbortController();
            let existingBuildingsGroup={ visible: true }, origin3857={ x: 0, y: 0 }, apartmentAddress=null, nearbyProposalBuildings=this.records;
            const SUGGESTED_EXISTING_CAP=3, FLOOR_MODEL_RECHECK_M=20, suggestedFloorPlans={}, renderedFloorPlanKeys=new Set();
            const suggestedPlanTotals={ existing: 0, existingCapped: false }; this.totals=suggestedPlanTotals;
            const suggestedExisting = { answers: new Map(), pending: new Map(), camera: null, revision: null, enabled: null,
                material: 'ghost-material', poolKey: null, poolRevision: 0, records: null, recordsRevision: null,
                candidates: new Map(), candidatesSignature: null, candidatesPool: null, queue: Promise.resolve(), generation: 0, contextKey: null };
            this.state=suggestedExisting;
            this.refreshSurveyedExistingLayouts=refreshSurveyedExistingLayouts;
            const suggestedExistingCentres = new WeakMap();`, {
            records, camera, floorPlanProximity: require('../../frontend/js/floor-plan-proximity.js'),
            window: page, layoutsPage: () => layouts,

            L: { latLng: (lat, lng) => ({ lat, lng }), CRS: { EPSG3857: { project: ({ lat, lng }) => ({ x: lng, y: lat }) } } },
            turf: { bbox: feature => feature === 'circle' ? [-1, -1, 1, 1] : [feature.x, 0, feature.x, 0], circle: () => 'circle', point: c => c },
            lifeMercatorK: () => 1, xyToLatLng: (x, y) => ({ lng: x, lat: y }), building3DHeightMeters: bld => bld.z_max - bld.z_min,
            suggestedPlanContext: { neighbourPool: () => [] },
            reportThreeClip: vi.fn(), updateXrayControls: vi.fn(), invalidateThreeView: vi.fn(), syncXrayZoomNote: vi.fn(),
            floorPlanRenderer: { disposeGroup: group => disposed.push(group.userData.id) },
            appendBuildingFloorPlans: vi.fn(async feature => ({ isObject3D: true, parent, userData: { id: feature.properties.id, floorPlanKey: feature.properties.id } }))
        }, ['ensureSuggestedExistingPool', 'suggestedExistingCandidates', 'suggestedExistingRecords', 'planSuggestedExisting',
            'surveyedHeightFor', 'refreshSurveyedExistingLayouts',
            'suggestedExistingInScope', 'removeSuggestedExistingGroups', 'syncSuggestedExistingTotals', 'resetSuggestedExisting', 'layoutOptions']);
        // X-ray Built switched on from a high overview: nothing is planned, no footprints are asked for.
        update(true);
        await flush();
        expect(planBuilding).not.toHaveBeenCalled();
        expect(ensure).not.toHaveBeenCalled();
        // …and the zoom note says so, with Zoom in.
        expect(c.xrayBuiltOutOfReach).toBe(true);
        expect(c.syncXrayZoomNote).toHaveBeenCalledOnce();
        // Zoomed in: the nearest eligible buildings, two at a time, up to the cap of three; no rebuild.
        camera.position.z = 30;
        update();
        await flush();
        expect(c.xrayBuiltOutOfReach).toBe(false);
        expect(ensure).toHaveBeenCalledOnce();
        expect(planBuilding.mock.calls.map(([feature]) => feature.properties.id)).toEqual(['b5', 'b10', 'atlas20']);
        expect(planBuilding.mock.calls[1][1]).toMatchObject({ heightM: 9, owner: { properties: { use: 'office' } } });
        const atlas = planBuilding.mock.calls.find(([feature]) => feature.properties.id === 'atlas20')[1];
        expect(atlas).toMatchObject({ heightM: 15, storeyFallbackM: 3, accessOverride: 'corridor', existing: true });
        expect(c.state.answers.get('osm:atlas20').groups[0].userData.heightEstimated).toBe('satellite');
        expect(c.state.answers.get('osm:b5').heightEstimated).toBeNull();
        expect(c.totals).toEqual({ existing: 3, existingCapped: true });
        // A building-shell rebuild (bumps buildingsWorkGeneration) keeps already-planned buildings without redrawing them.
        c.buildingsWorkGeneration = 99;
        update(true);
        await flush();
        expect(planBuilding).toHaveBeenCalledTimes(3);
        expect(disposed).toEqual([]);
        // A survey replaces one derived layout at its measured height and keeps the other interiors.
        surveyed.set('osm:b10', 24);
        c.refreshSurveyedExistingLayouts(new Set(['osm:b10']));
        await flush();
        expect(planBuilding).toHaveBeenCalledTimes(4);
        expect(planBuilding.mock.calls[3][1]).toMatchObject({ heightM: 24, owner: { properties: { use: 'office' } } });
        expect(disposed).toEqual(['b10']);
        disposed.length = 0;
        // A small move asks nothing; leaving them more than 300 m behind drops their groups, and only theirs.
        camera.position.x = 10;
        update();
        expect(planBuilding).toHaveBeenCalledTimes(4);
        camera.position.x = 460;
        update();
        await flush();
        expect(disposed.sort()).toEqual(['atlas20', 'b10', 'b5']);
        expect(planBuilding.mock.calls.at(-1)[0].properties.id).toBe('b400');
        expect([...c.state.answers.keys()]).toEqual(['osm:b400']);
        // X-ray off: everything goes.
        c.state.material = null;
        update(true);
        expect(c.state.answers.size).toBe(0);
        expect(disposed).toContain('b400');
    });
});

describe('Zoom in', () => {
    it("frames the chosen building's open storey from above, at the screen's centre and within the zoom range, whatever the pitch was", () => {
        const turf = require('@turf/turf');
        const floor = level => ({ userData: { cbFloorPlanFloor: true, level }, getWorldPosition: v => Object.assign(v, { z: level * 3.3 }) });
        const tower = { visible: true, children: [floor(0), floor(24), floor(25)],
            userData: { footprintLatLng: [16, 45], apartmentBuilding: 'b', cutawayLevel: 24 } };
        const other = { visible: true, children: [floor(0)], userData: { footprintLatLng: [16.0001, 45], apartmentBuilding: 'c' } };
        const applyGeoCameraView = vi.fn();
        let view = { targetLng: 16.0001, targetLat: 45, headingDeg: 90, pitchRad: -0.1, range: 400 };
        const [zoom] = extracted('zoomToApartments', 'const XRAY_ZOOM_RANGE_M = 120;', {
            getGeoCameraView: () => view, floorPlanGroup: { children: [other, tower] }, controls: {}, apartmentAddress: { building: 'b' },
            floorPlanProximity: require('../../frontend/js/floor-plan-proximity.js'), turf, lifeMercatorK: () => 1,
            THREE: { Vector3: class { constructor() { this.x = 0; this.y = 0; this.z = 0; } } },
            stopIntroAutoRotate() {}, applyGeoCameraView, invalidateThreeView() {}
        });
        // Looking along the street from low down: tilted to 45°, the ground target moved on along the
        // heading so the ray through it passes the open storey (24, 79.2 m up) 120 m from the camera.
        zoom();
        const placed = applyGeoCameraView.mock.calls[0][0];
        const storeyM = 24 * 3.3, e = Math.PI / 4;
        expect(placed.pitchRad).toBeCloseTo(-e, 9);
        expect(placed.range).toBeCloseTo(120 + storeyM / Math.sin(e), 6);
        expect(turf.distance([16, 45], [placed.targetLng, placed.targetLat], { units: 'meters' })).toBeCloseTo(storeyM / Math.tan(e), 1);
        expect(turf.bearing([16, 45], [placed.targetLng, placed.targetLat])).toBeCloseTo(90, 0);
        // Already looking down steeply and close: that pitch and distance are kept.
        view = { ...view, pitchRad: -1.3, range: 60 };
        zoom();
        const steep = applyGeoCameraView.mock.calls[1][0];
        expect(steep.pitchRad).toBe(-1.3);
        expect(steep.range).toBeCloseTo(60 + storeyM / Math.sin(1.3), 6);
        // Nothing loaded (Built from high up): down to the zoom range over the same point, for the buildings there to load.
        tower.visible = false; other.visible = false;
        view = { ...view, range: 500 };
        zoom();
        expect(applyGeoCameraView.mock.calls[2][0]).toEqual({ ...view, range: 120 });
    });
});

describe('X-ray note', () => {
    it("says why a chosen design building shows no floor plans while its design is not applied here, else keeps the zoom note", () => {
        const zoom = { hidden: false }, unapplied = { hidden: true };
        const note = { hidden: true, querySelector: selector => (selector.endsWith('__zoom') ? zoom : unapplied) };
        const proposals = new Map(), copies = new Map();
        const window = { getProposalByIdOrHash: id => proposals.get(id) || null, isApplied: proposal => proposal?.applied === true,
            DesignSync: { localCopyOf: cid => copies.get(cid) || null } };
        const [sync, c] = extracted('syncXrayZoomNote', '', { xrayZoomNote: note, window, floorCutawayControl: { hidden: false }, sectionedModels: new Set() }, ['chosenDesignUnapplied', 'openedModels', 'storeyMovesModels', 'isChosenModel', 'modelBuildingOf', 'pickedStoreyLevel']);
        Object.assign(c, { isActive: true, xrayScope: 'proposed', floorPlanGroup: { children: [] }, xrayDetailShown: false, floorCutawayLevels: [] });
        const shown = () => (note.hidden ? 'none' : zoom.hidden ? 'unapplied' : 'zoom');
        const cid = 'bafkrei' + 'a'.repeat(52);
        c.apartmentAddress = { building: `design::${cid}::0`, unit: null };
        // Not in this browser yet, then the local copy opening the address makes: not applied either way.
        sync();
        expect(shown()).toBe('unapplied');
        copies.set(cid, { applied: false });
        sync();
        expect(shown()).toBe('unapplied');
        // Applied (as the X-ray link does): nothing to explain.
        copies.set(cid, { applied: true });
        sync();
        expect(shown()).toBe('none');
        // Only a design building in Proposed X-ray: a source building, or Built, says nothing of designs.
        copies.set(cid, { applied: false });
        c.xrayScope = 'built';
        sync();
        expect(shown()).toBe('none');
        c.xrayScope = 'proposed';
        c.apartmentAddress = { building: 'almaty::osm::w1', unit: null };
        sync();
        expect(shown()).toBe('none');
        // Built from too high for any existing building's plans to load: the zoom note, though nothing is loaded.
        c.apartmentAddress = null;
        c.xrayScope = 'built';
        c.xrayBuiltOutOfReach = true;
        sync();
        expect(shown()).toBe('zoom');
        c.xrayBuiltOutOfReach = false;
        c.xrayScope = 'proposed';
        sync();
        expect(shown()).toBe('none');
        // Buildings with floor plans, none up close: the zoom note with Zoom in, as before.
        c.floorPlanGroup = { children: [{ visible: true, userData: { detailBounds: {} } }] };
        sync();
        expect(shown()).toBe('zoom');
        // An uploaded model cut open: its storeys can be picked at any zoom, unless another building is chosen.
        c.sectionedModels.add({ parent: {}, visible: true, userData: { cbModelFeature: { properties: {} } } });
        c.floorCutawayLevels = [1, 0];
        sync();
        expect(shown()).toBe('none');
        expect(c.floorCutawayControl.hidden).toBe(false);
        c.apartmentAddress = { building: 'almaty::osm::w1', unit: null };
        sync();
        expect(shown()).toBe('zoom');
    });
});

describe('storey drag release', () => {
    it("lets the release through to the apartment hover, which missed the drag's moves and picks again where the pointer is", () => {
        const endStoreyDrag = vi.fn(), releasePointerCapture = vi.fn();
        const [up, c] = extracted('storeyPointerUp', 'let suppressClickAfterStoreyDrag = false;',
            { storeyDrag: { pointerId: 7 }, renderer: { domElement: { releasePointerCapture } }, endStoreyDrag });
        const release = { type: 'pointerup', pointerId: 7, stopImmediatePropagation: vi.fn() };
        up(release);
        expect(endStoreyDrag).toHaveBeenCalledOnce();
        expect(releasePointerCapture).toHaveBeenCalledWith(7);
        expect(release.stopImmediatePropagation).not.toHaveBeenCalled();
        // Another pointer's release is not the drag's.
        up({ type: 'pointerup', pointerId: 8, stopImmediatePropagation: vi.fn() });
        expect(endStoreyDrag).toHaveBeenCalledOnce();
    });
});
