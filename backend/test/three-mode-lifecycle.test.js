import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { parse } from '@babel/parser';

const require = createRequire(import.meta.url);
const { createController } = require('../../frontend/js/map-mode-transition.js');
const threeModeSource = readFileSync(new URL('../../frontend/js/three-mode.js', import.meta.url), 'utf8');

function threeModeDeclarations(names) {
    const ast = parse(threeModeSource, { sourceType: 'script' });
    const body = ast.program.body.find(node => node.type === 'ExpressionStatement')
        .expression.callee.body.body;
    const declarations = body.filter(node => node.type === 'FunctionDeclaration'
        && names.includes(node.id.name));
    expect(declarations.map(node => node.id.name).sort()).toEqual([...names].sort());
    return declarations;
}

function loadInContext(declarations, values) {
    const context = vm.createContext(values);
    declarations.forEach(node => {
        vm.runInContext(`${threeModeSource.slice(node.start, node.end)}\nthis.${node.id.name} = ${node.id.name};`, context);
    });
    return context;
}

function threeModeListenerRegistration(eventName) {
    const ast = parse(threeModeSource, { sourceType: 'script' });
    const body = ast.program.body.find(node => node.type === 'ExpressionStatement')
        .expression.callee.body.body;
    const registration = body.find(node => {
        if (node.type !== 'ExpressionStatement') return false;
        const call = node.expression;
        return call.type === 'CallExpression'
            && call.callee.type === 'MemberExpression'
            && call.callee.object.type === 'Identifier' && call.callee.object.name === 'window'
            && call.callee.property.name === 'addEventListener'
            && call.arguments[0]?.value === eventName;
    });
    expect(registration, `missing ${eventName} registration`).toBeDefined();
    return threeModeSource.slice(registration.start, registration.end);
}

it('Escape ends the scene view and clears the shared design selection', () => {
    const calls = [];
    const context = loadInContext(threeModeDeclarations(['handleThreeModeKeyboardContext', 'deselectScene', 'endSelectionView']), {
        window: {
            ThreeClickStack: { isOpen: () => true, close: options => calls.push(['close', options.silent]) },
            ProposalSelection: { clear: () => calls.push('deselect') }
        },
        clearIsolation: () => calls.push('clear-isolation'),
        keyboardContext: { classifyThreeModeKeydown: () => 'clear-isolation' },
        pendingIntroAutoRotate: false, controls: null, manualAutoRotateActive: false, noteInput: () => {},
        isActive: true, walkPickActive: false, isolatedParcelId: null, isolatedProposalId: null, viewedParcelId: null,
        document: { body: { classList: { contains: () => false } } }
    });
    context.handleThreeModeKeyboardContext({
        key: 'Escape', preventDefault: () => calls.push('prevent-default'),
        stopImmediatePropagation: () => calls.push('stop-propagation')
    });
    expect(calls).toEqual([['close', true], 'clear-isolation', 'deselect', 'prevent-default', 'stop-propagation']);
    calls.length = 0;
    context.endSelectionView();
    expect(calls).toEqual([['close', true], 'clear-isolation']);
});

it('resolves an obsolete mode request as false after a pending scene entry is cancelled', async () => {
    const calls = [];
    let finishSceneEntry;
    const controller = createController({
        loadModel: async () => true,
        enterModel: () => {
            calls.push('enter-model');
            return new Promise(resolve => { finishSceneEntry = resolve; });
        },
        loadPhoto: async () => { calls.push('load-photo'); return true; },
        enterPhoto: async () => { calls.push('enter-photo'); return true; },
        leavePhoto: options => calls.push(`leave-photo:${options.destination}`),
        leaveModel: () => calls.push('leave-model'),
        onChange() {}, onError(error) { throw error; }
    });

    const entering = controller.request('photo');
    await Promise.resolve();
    expect(calls).toContain('enter-model');
    const leaving = controller.request('2d');
    finishSceneEntry(true);

    await expect(entering).resolves.toBe(false);
    await expect(leaving).resolves.toBe(true);
    expect(calls).not.toContain('load-photo');
    expect(calls).not.toContain('enter-photo');
    expect(controller.getState()).toEqual({ desired: '2d', pending: false });
});

it('resolves a caller waiting on scene readiness as false when the pending scene is disposed', async () => {
    let resolveReady;
    const ready = new Promise(resolve => { resolveReady = resolve; });
    const context = loadInContext(threeModeDeclarations(['disposeScene', 'enter3D']), {
        isActive: true,
        sceneReady: false,
        sceneReadyPromise: ready,
        rendered3DStructureSignatures: new Map(),
        resolveSceneReady: resolveReady,
        warmSceneTimer: null,
        warmSceneKey: null,
        stopSceneWork() {},
        releaseRetiredGroups() {},
        resizeObserver: null,
        handleResize() {},
        cancelLoop() {},
        apartmentHover: null,
        storeyOverlay: null,
        storeyDrag: null,
        storeyHoverKey: '',
        storeyPointerListeners: {},
        apartmentPanel: null,
        xrayToolbar: null,
        setXrayToolbarBusy: null,
        xrayZoomNote: null,
        apartmentHoverNote: null,
        xraySkipLabelsEl: null,
        xraySkipLabelPool: [],
        // X-ray's controls are the page's (xray-controls.js), and its layouts the page's (estimated-layouts.js).
        XrayControls: { release() {} },
        xrayView: {},
        xrayButton: null,
        syncXrayFromAddress() {},
        stopLayoutWaits() {},
        existingFloorPlanShells: new Map(),
        disposeLife() {},
        disposeBirds() {},
        disposeGround() {},
        perfReadout: null,
        disposeFloorPlans() {},
        scene: null,
        threeResources: { disposeSharedSubtree() {} },
        window: null,
        stopIntroAutoRotate() {},
        corridorTerrainSampler: null,
        corridorTerrainReferenceGeneration: 0,
        disposeTerrainCorridorGroup() {},
        hideRenderingOverlay() {},
        isTransitioning3D: true,
        controls: null,
        renderer: null,
        parcelClickHandler: null,
        parcelPointerDownHandler: null,
        proposalSelectionUnsubscribe: null,
        clickDownXY: null,
        isolatedParcelId: null,
        isolatedProposalId: null,
        isolationResetEl: null,
        isolationBannerEl: null,
        parcelInfoPanelEl: null,
        displayStateSelects: {},
        representationSelect: null,
        facadeCheckbox: null,
        facadeStyleSelect: null,
        facadeNote: null,
        xrayButton: null,
        xrayNote: null,
        floorCutawayControl: null,
        floorCutawaySelect: null,
        sunLayer: null,
        rerollBtn: null,
        rerollBusy: false,
        sceneLoadGeometry: null,
        sceneLoadGeometrySource: 'camera',
        sceneTreeLoadGeometry: null,
        sceneTreeLoadGeometrySource: 'camera',
        waterGroup: null,
        treesGroup: null,
        greenGroup: null,
        lampGlowObjects: new Set(),
        existingTransitAlignmentGroup: null,
        sceneParcelSnapshot: [],
        nearbyWaterKey: null,
        flatGroup: null,
        roadGroundGroup: null,
        corridorGroup: null,
        terrainCorridorGroup: null,
        corridorTerrainProfiles: [],
        plannedFlatGroup: null,
        parkGroundGroup: null,
        squareGroundGroup: null,
        lakeGroundGroup: null,
        proposalGroundGroup: null,
        parcelLayoutGroup: null,
        buildingGroup: null,
        floorPlanGroup: null,
        parkGroup: null,
        squareGroup: null,
        lakeGroup: null,
        stationGroup: null,
        proposalInteractionGroup: null,
        proposalDraftGroup: null,
        threeContainer: null,
        modelControlGroups: [],
        buildingModeButtons: {},
        onShowProposedBuildingsChange: null,
        windowResizeRemoved: false,
        windowListeners: [],
        document: { getElementById: () => null },
        windowObject: null,
        console,
        clearTimeout
    });
    context.window = context;
    context.removeEventListener = () => {};

    const entering = context.enter3D();
    context.disposeScene();

    await expect(entering).resolves.toBe(false);
    expect(context.sceneReady).toBe(false);
    expect(context.sceneReadyPromise).toBeNull();
});

it('leaves photo and model synchronously on a photo-to-2D transition without re-entering the model', async () => {
    const calls = [];
    const controller = createController({
        loadModel: async () => true,
        enterModel: async () => { calls.push('enter-model'); return true; },
        loadPhoto: async () => true,
        enterPhoto: async () => { calls.push('enter-photo'); return true; },
        leavePhoto: options => calls.push(`leave-photo:${options.destination}`),
        leaveModel: () => calls.push('leave-model'),
        onChange() {}, onError(error) { throw error; }
    });

    await expect(controller.request('photo')).resolves.toBe(true);
    await expect(controller.request('2d')).resolves.toBe(true);

    expect(calls).toEqual([
        'enter-model', 'enter-photo', 'leave-photo:2d', 'leave-model'
    ]);
});

it('does not reschedule an inactive render frame', () => {
    const scheduled = [];
    const context = loadInContext(threeModeDeclarations(['invalidateThreeView', 'queueThreeFrame', 'scheduleThreeFrame', 'renderFrame']), {
        isActive: false,
        loopRunning: true,
        document: { hidden: false },
        frameId: 17,
        renderInvalidated: false,
        sceneVisualRevision: 0,
        hooksParked: false,
        lastInputAt: 0,
        requestAnimationFrame(callback) { scheduled.push(callback); return scheduled.length; },
        cancelAnimationFrame() {}
    });

    context.renderFrame(16);
    context.invalidateThreeView();

    expect(context.frameId).toBeNull();
    expect(context.renderInvalidated).toBe(true);
    expect(scheduled).toHaveLength(0);
});

it('marks pending uploaded-model loads incomplete before the exit path clears their counter', () => {
    let aborted = false, noted = 0;
    const context = loadInContext(threeModeDeclarations(['stopSceneWork']), {
        buildingRefreshQueue: { pending: false, cancel() {} },
        sceneAbort: { abort() { aborted = true; } },
        noteSceneWork() { noted++; },
        buildingBuildPending: true,
        pendingModelLoads: 2,
        buildingWorkIncomplete: false,
        buildingsWorkGeneration: 3,
        buildingsRenderGeneration: 5,
        nearbyProposalBuildingsFetching: true,
        nearbyTreesFetching: true,
        nearbyWaterFetching: true
    });

    context.stopSceneWork();
    context.pendingModelLoads = 0;

    expect(aborted).toBe(true);
    expect(context.buildingWorkIncomplete).toBe(true);
    expect(context.buildingsWorkGeneration).toBe(4);
    expect(context.buildingsRenderGeneration).toBe(6);
    expect(context.nearbyProposalBuildingsFetching).toBe(false);
    expect(context.nearbyTreesFetching).toBe(false);
    expect(context.nearbyWaterFetching).toBe(false);
    // A cancelled build never clears its own flag, so a warm re-entry's model tile would spin on.
    expect(context.buildingBuildPending).toBe(false);
    expect(noted).toBe(1);
});

it('repaints existing life simulation from changed building footprints on active building events only', () => {
    const replaced = [];
    const eventHandlers = new Map();
    let surfaceInput = null;
    let graphOptions = null;
    const window = {
        proposedBuildings: [], parks: [], squares: [], lakes: [],
        addEventListener: (name, callback) => eventHandlers.set(name, callback),
        CityConfigManager: { getDrivingSide: () => 'left' },
        __lifeGraph: {
            createGraphBuilder(options) {
                graphOptions = options;
                const blocked = [];
                return {
                    addBlockedFeature(feature) { blocked.push(feature); },
                    build() { return { tracks: [], stats: { blocked: blocked.length }, surface: { blocked } }; }
                };
            }
        },
        __lifeSurface: {
            buildWalkableSurface(input) {
                surfaceInput = input;
                return { stats: { blocked: input.blocked.length }, blocked: input.blocked };
            }
        }
    };
    const context = loadInContext(threeModeDeclarations([
        'refreshLifeSurface', 'buildLifeGraph', 'addLifeBlockedFootprints', 'buildLifeSurfaceFrom',
        'lifeSurfaceBounds', 'lifeProjector', 'lifeMercatorK'
    ]), {
        window, isActive: true, scene: {}, origin3857: { x: 0, y: 0 },
        lifeAnchorBounds: [0, 0, 1, 1], lifeQueryBounds: null, lifeOsmFeatures: null,
        nearbyProposalBuildings: [], nearbyWater: [],
        lifeSim: { people: [], replaceSurface(surface) { replaced.push(surface); } },
        L: { CRS: { EPSG3857: { unproject: () => ({ lat: 0 }) } }, point: () => ({}) },
        latLngToXY: (lat, lng) => [lng, lat],
        performance: { now: () => 1 }, console,
        syncLifeVisibility() {}, invalidateThreeView() {}
    });
    context.refreshLifeSurface();
    expect(replaced).toHaveLength(1);
    expect(surfaceInput.blocked).toEqual([]);
    // Traffic keeps to the city's side of the road.
    expect(graphOptions).toEqual({ drivingSide: 'left' });

    context.rebuild3DBuildingsOnly = () => {};
    context.rebuildProposalInteraction3D = () => {};
    context.nearbyProposalBuildingsKey = 'cached';
    vm.runInContext(threeModeListenerRegistration('proposedBuildingsUpdated'), context);
    vm.runInContext(threeModeListenerRegistration('buildingsLayerUpdated'), context);

    const proposedFootprint = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [] }, properties: { id: 'proposal-bldg' } };
    window.proposedBuildings = [proposedFootprint];
    context.isActive = false;
    eventHandlers.get('proposedBuildingsUpdated')();
    eventHandlers.get('buildingsLayerUpdated')();
    expect(replaced).toHaveLength(1);

    context.isActive = true;
    eventHandlers.get('proposedBuildingsUpdated')();
    expect(surfaceInput.blocked).toEqual([proposedFootprint]);
    expect(replaced.at(-1).blocked).toEqual([proposedFootprint]);
    const existingFootprint = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [] }, properties: { id: 'existing-bldg' } };
    window.proposedBuildings = [existingFootprint];
    eventHandlers.get('buildingsLayerUpdated')();
    expect(surfaceInput.blocked).toEqual([existingFootprint]);
    expect(replaced.at(-1).blocked).toEqual([existingFootprint]);
    expect(replaced).toHaveLength(3);
});

function warmEnterFixture() {
    const center = { lat: 45.8, lng: 15.9 };
    const calls = { init: 0, startLoop: 0, retained: 0, rebuild: 0, syncModeAvailability: 0, syncPlanningView: 0 };
    const context = loadInContext(threeModeDeclarations(['currentSceneKey', 'enter3D']), {
        map: { getCenter: () => center, getZoom: () => 12 },
        xrayButton: null,
        syncXrayFromAddress() {},
        window: null,
        CityConfigManager: null,
        sceneRevision: 4,
        sceneReady: true,
        sceneReadyPromise: null,
        sceneAbort: null,
        scene: {},
        warmSceneKey: null,
        warmSceneTimer: null,
        isActive: false,
        controls: { enabled: false },
        camera: { id: 'retained-camera' },
        renderer: { id: 'retained-renderer' },
        walkBtn: { hidden: false },
        threeContainer: { classList: { add() {} }, removeAttribute() {} },
        document: { body: { classList: { add() {} } } },
        windowMapShell: null,
        MapShell: { closeSheets() {}, syncModeAvailability() { calls.syncModeAvailability += 1; } },
        scheduleViewAngleHint() {},
        stopIntroAutoRotate() {},
        updateModeButtonStates() {},
        getWalkUrlBase: () => null,
        showRenderingOverlay() {},
        // The view's parcels are loaded: entry does not wait for ground.
        viewGroundMissing: () => false,
        disableLeafletInteractions() {},
        closeAllPanelsAndModalsFor3D() {},
        handleResize() {},
        syncParcelGroundVisibility() {},
        restoreModelParcelGround() {},
        startLoop() { calls.startLoop += 1; },
        ensureNearbyProposalBuildings() {},
        ensureNearbyTrees() {},
        ensureNearbyFurniture() {},
        ensureNearbyWater() {},
        ensureRegionalWater() {},
        ensureNearbyGreen() {},
        ensureNearbyGround() {},
        initScene: async () => { calls.init += 1; return true; },
        buildingViewDirty: false,
        buildingWorkIncomplete: false,
        applyRetainedBuildingDisplay() { calls.retained += 1; return true; },
        rebuild3DBuildingsOnly: async () => { calls.rebuild += 1; },
        applyModeVisibility() { calls.syncPlanningView += 1; },
        rebuildPlanningSources3D() {},
        syncNeighbourEffects3D() {},
        activeProposalDraftComparison: null,
        console,
        clearTimeout() {},
        AbortController
    });
    context.window = context;
    context.CityConfigManager = {
        getCurrentCityId: () => 'test-city',
        getBuildingSourceId: () => 'dgu'
    };
        context.MapShell = { closeSheets() {}, syncModeAvailability() { calls.syncModeAvailability += 1; } };
    vm.runInContext('this.warmSceneKey = currentSceneKey();', context);
    return { context, center, calls };
}

it('reuses a warm renderer and camera only when the retained scene key still matches', async () => {
    const same = warmEnterFixture();
    const camera = same.context.camera;
    const renderer = same.context.renderer;
    await expect(same.context.enter3D()).resolves.toBe(true);
    expect(same.calls.init).toBe(0);
    expect(same.calls.startLoop).toBe(1);
    expect(same.calls.syncModeAvailability).toBeGreaterThan(0);
    expect(same.calls.syncPlanningView).toBeGreaterThan(0);
    expect(same.context.camera).toBe(camera);
    expect(same.context.renderer).toBe(renderer);

    const changed = warmEnterFixture();
    changed.center.lng += 0.01;
    await expect(changed.context.enter3D()).resolves.toBe(true);
    expect(changed.calls.init).toBe(1);
    expect(changed.calls.startLoop).toBe(0);
});

it('rebuilds cancelled building work on warm resume while retaining material-only display changes', async () => {
    const materialOnly = warmEnterFixture();
    materialOnly.context.buildingViewDirty = true;
    await expect(materialOnly.context.enter3D()).resolves.toBe(true);
    expect(materialOnly.calls.retained).toBe(1);
    expect(materialOnly.calls.rebuild).toBe(0);

    const incomplete = warmEnterFixture();
    incomplete.context.buildingViewDirty = true;
    incomplete.context.buildingWorkIncomplete = true;
    await expect(incomplete.context.enter3D()).resolves.toBe(true);
    expect(incomplete.calls.retained).toBe(0);
    expect(incomplete.calls.rebuild).toBe(1);
    expect(incomplete.context.buildingWorkIncomplete).toBe(false);
});

it('does not let a cancelled warm rebuild restart the render loop after re-entry', async () => {
    const fixture = warmEnterFixture();
    const { context, calls } = fixture;
    context.buildingWorkIncomplete = true;
    let finishRebuild;
    context.rebuild3DBuildingsOnly = () => {
        calls.rebuild += 1;
        return new Promise(resolve => { finishRebuild = resolve; });
    };

    const obsoleteEntry = context.enter3D();
    const obsoleteController = context.sceneAbort;
    expect(calls.startLoop).toBe(0);
    context.isActive = false;
    obsoleteController.abort();
    context.warmSceneKey = context.currentSceneKey();

    await expect(context.enter3D()).resolves.toBe(true);
    expect(calls.startLoop).toBe(1);
    finishRebuild();
    await expect(obsoleteEntry).resolves.toBe(false);
    expect(calls.startLoop).toBe(1);
    expect(calls.rebuild).toBe(1);
});

it('builds a retained scene’s parcel ground once when the layer returns', async () => {
    const group = { visible: true, userData: {} };
    let enabled = false, built = 0, queried = 0;
    const context = loadInContext(threeModeDeclarations(['syncParcelGroundVisibility', 'restoreModelParcelGround']), {
        flatGroup: group, sceneAbort: null, parcelGroundGeneration: 0, lifeQueryBounds: [0, 0, 1, 1], sceneParcelSnapshot: [],
        realisticLayerActive: false,
        window: { ParcelPresenter: { isEnabled: () => enabled }, LiveParcelFabric: { queryBounds() { queried++; return [{ id: 'cached' }]; } } },
        rebuildParcelGround3D() { built++; group.userData.parcelsBuilt = true; return Promise.resolve(); }
    });
    for (const [on, expectedBuilds] of [[false, 0], [true, 1], [false, 1], [true, 1]]) {
        enabled = on;
        context.syncParcelGroundVisibility();
        await context.restoreModelParcelGround();
        expect(group.visible).toBe(on);
        expect(built).toBe(expectedBuilds);
    }
    expect(queried).toBe(1);
});

for (const cancel of [false, true]) it(`loads empty model parcel ground and honours a subsequent toggle (cancel=${cancel})`, async () => {
    let complete;
    const pending = new Promise(resolve => { complete = resolve; });
    const signal = new AbortController().signal;
    const record = { id: 'parcel' };
    let records = [], builds = 0;
    const context = loadInContext(threeModeDeclarations(['restoreModelParcelGround']), {
        isActive: true, flatGroup: { userData: {} }, realisticLayerActive: false, sceneAbort: { signal },
        lifeQueryBounds: [2, 3, 4, 5], parcelGroundGeneration: 1, sceneParcelSnapshot: [],
        window: { LiveParcelFabric: { queryBounds: () => records }, CadastralParcelRepository: {
            ensureBounds(bounds, options) {
                expect(bounds).toEqual([[3, 2], [5, 4]]);
                expect(options.signal).toBe(signal);
                return pending;
            }
        } },
        L: { latLngBounds: (...corners) => corners },
        rebuildParcelGround3D() { builds++; }
    });
    const restoring = context.restoreModelParcelGround();
    if (cancel) context.parcelGroundGeneration++;
    records = [record];
    complete();
    await restoring;
    expect(builds).toBe(cancel ? 0 : 1);
    expect(context.sceneParcelSnapshot).toEqual(cancel ? [] : [record]);
});

it('does not apply parcel visibility after an async ground rebuild is cancelled', async () => {
    const calls = [];
    let completeBuild;
    const group = { children: [], userData: {} };
    const context = loadInContext(threeModeDeclarations(['rebuildParcelGround3D']), {
        isActive: true,
        flatGroup: group,
        sceneAbort: new AbortController(),
        parcelGroundGeneration: 0,
        buildParcels3D() { return new Promise(resolve => { completeBuild = resolve; }); },
        threeResources: { disposeOwnedSubtree() {} },
        derivedParcelVisibilityMode: () => 'built',
        applyParcelVisibilityForMode() { calls.push('visibility'); }
    });

    const rebuilding = context.rebuildParcelGround3D();
    context.isActive = false;
    context.sceneAbort.abort();
    completeBuild();
    await rebuilding;

    expect(calls).toEqual([]);
});

it('requests a frame when the facade toggle or style changes, because the view renders on demand', () => {
    const states = [];
    let frames = 0;
    const context = loadInContext(threeModeDeclarations(['setFacadeAppearance']), {
        facadesEnabled: false,
        facadeStyle: 'mixed',
        facadeState: {},
        facadeFloorLineMaterial: { visible: true },
        facadeCheckbox: null,
        facadeStyleSelect: null,
        facadeNote: null,
        FACADE_PREF_KEY: 'facades',
        FACADE_STYLE_KEY: 'facadeStyle',
        PersistentStorage: { setItem() {} },
        buildingFacades: {
            STYLES: [{ id: 'mixed' }, { id: 'brick' }],
            setState(_state, enabled, style) { states.push([enabled, style]); }
        },
        invalidateThreeView() { frames++; }
    });

    context.setFacadeAppearance(true);
    context.setFacadeAppearance(true, 'brick');
    context.setFacadeAppearance(false);

    expect(states).toEqual([[true, 'mixed'], [true, 'brick'], [false, 'brick']]);
    expect(frames).toBe(3);
    expect(context.facadeFloorLineMaterial.visible).toBe(true);
});

it('rechecks the local water mask and green area if their scope changed during a read', async () => {
    for (const [ensure, prefix] of [['ensureNearbyWater', 'nearbyWater'], ['ensureNearbyGreen', 'nearbyGreen']]) {
        const reads = [];
        const box = { coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };
        const context = loadInContext(threeModeDeclarations([ensure]), {
            isActive: true,
            waterEnabled: true,
            lifeShouldRun: () => true,
            sceneryQueryArea: () => ({ geometry: box, key: JSON.stringify(box.coordinates), buffer: 0 }),
            greenEnabled: true,
            [`${prefix}Fetching`]: false,
            [`${prefix}Key`]: null,
            [prefix]: [],
            nearbyDataScope: 'city',
            sceneTreeLoadGeometrySource: 'camera',
            sceneAbort: { signal: { aborted: false } },
            noteSceneWork() {},
            sceneryQuery: () => ({ queryGeometry: { type: 'Polygon', coordinates: box.coordinates }, buffer: 0 }),
            sceneryUrl: (path, geometry) => `${path}?${JSON.stringify(geometry.coordinates)}`,
            fetch(url) {
                return new Promise(resolve => reads.push({ url, land: () => resolve({ ok: true, json: () => ({ areas: [{ kind: 'river' }] }) }) }));
            },
            rebuildWaterOnly() {},
            rebuildGreenOnly() {},
            refreshLifeSurface() {},
            console: { log() {}, warn() {} }
        });
        const settle = () => new Promise(resolve => setImmediate(resolve));

        context[ensure]();
        expect(reads).toHaveLength(1);
        // The buildings arrive and widen the area while the first read is out: that call is skipped.
        box.coordinates = [[[0, 0], [2, 0], [2, 2], [0, 0]]];
        context[ensure]();
        expect(reads).toHaveLength(1);

        reads[0].land();
        await settle();
        expect(reads, `${ensure} must read the widened area once the first read lands`).toHaveLength(2);
        expect(reads[1].url).toContain('[2,2]');

        reads[1].land();
        await settle();
        expect(reads).toHaveLength(2);
        expect(context[`${prefix}Fetching`]).toBe(false);
        expect(context[`${prefix}Key`]).toContain('[2,2]');
    }
});

it('keeps detailed ground and greenery within the local scenery budget', () => {
    // A small buildings box (Austin's downtown cells) beside Lady Bird Lake, viewed from a phone.
    const buildings = [-97.748, 30.262, -97.744, 30.266];
    const view = { mode: '3d', centre: [30.264, -97.746], bbox: [-97.759, 30.2525, -97.733, 30.2755] };
    const context = loadInContext(threeModeDeclarations(['sceneryQuery']), {
        Math, MAX_SCENERY_HALF_SIDE_M: 2500, sceneryReach: null, sceneTreeLoadGeometry: null, buildingLoadRadiusM: 300,
        loadedBuildingsExtent: () => buildings, xyToLatLng: () => ({ lat: 30.264, lng: -97.746 }), window: { LoadView: { current: () => view } }
    });
    const boxOf = query => { const ring = query.queryGeometry.coordinates[0]; return [ring[0][0], ring[0][1], ring[2][0], ring[2][1]]; };
    // Before, the lake stopped at the buildings' box; now the read covers the camera's view.
    expect(boxOf(context.sceneryQuery())).toEqual(view.bbox);
    // Zooming in keeps what was read, so zooming out again neither cuts the lake nor reads it again.
    view.bbox = [-97.747, 30.263, -97.745, 30.265];
    expect(boxOf(context.sceneryQuery())).toEqual([-97.759, 30.2525, -97.733, 30.2755]);
    // A camera far out reads at most 2.5 km from the scene's centre.
    context.sceneryReach = null;
    view.bbox = [-97.9, 30.1, -97.6, 30.4];
    const far = boxOf(context.sceneryQuery());
    expect((far[3] - far[1]) * 110570).toBeCloseTo(5000, 0);
    // Without a 3D view (or buildings) it is the buildings' box, and with neither the radius around the anchor.
    context.sceneryReach = null; view.mode = '2d';
    expect(boxOf(context.sceneryQuery())).toEqual(buildings);
});

it('widens water and green areas when the camera settles at another zoom', () => {
    expect(threeModeListenerRegistration('loadviewchange')).toMatch(/ensureRegionalWater\(\);\s*ensureNearbyGreen\(\)/);
});

it('reads the trees at a radius changed while an earlier read was out', async () => {
    const reads = [];
    const context = loadInContext(threeModeDeclarations(['ensureNearbyTrees', 'sceneryQueryArea']), {
        isActive: true,
        treesEnabled: true,
        nearbyTreesFetching: false,
        nearbyTreesKey: null,
        nearbyTrees: [],
        nearbyDataScope: 'city',
        sceneTreeLoadGeometry: { type: 'Point', coordinates: [4.36, 52.0085] },
        sceneTreeLoadGeometrySource: 'camera',
        buildingLoadRadiusM: 300,
        NEARBY_BUILDINGS_KEY_PRECISION: 0.0001,
        sceneAbort: { signal: { aborted: false } },
        noteSceneWork() {},
        sceneryUrl: (path, geometry, buffer) => `${path}?r=${buffer}`,
        fetch(url) {
            return new Promise(resolve => reads.push({ url, land: () => resolve({ ok: true, json: () => ({ trees: [] }) }) }));
        },
        rebuildTreesOnly() {},
        console: { log() {}, warn() {} }
    });
    const settle = () => new Promise(resolve => setImmediate(resolve));

    context.ensureNearbyTrees();
    context.buildingLoadRadiusM = 600;
    context.ensureNearbyTrees();
    expect(reads.map(read => read.url)).toEqual(['/decor/near?r=300']);

    reads[0].land();
    await settle();
    expect(reads.map(read => read.url)).toEqual(['/decor/near?r=300', '/decor/near?r=600']);
    reads[1].land();
    await settle();
    expect(reads).toHaveLength(2);
    expect(context.nearbyTreesKey).toContain('|r600');
});
