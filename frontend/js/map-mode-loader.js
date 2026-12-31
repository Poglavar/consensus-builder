// Loads model, photo and AI capabilities separately, and gives every entry point one mode owner.
(function (root) {
    'use strict';
    // The floor-plan contract and the shared planner (vendor/interior-viewer, the same release the Iskaznica
    // uses: generator, rooms, central core, context and worker client), with what a building's layout
    // inputs read (estimated-layout-inputs.js: height, facade bay width): X-ray in the model view and on
    // the 2D map (xray-2d.js) read them; they are not in the boot list.
    const floorPlans = ['vendor/interior-viewer/interior-geometry.js', 'js/building-floor-plans.js', 'vendor/interior-viewer/interior-planner.js',
        'js/three-building-facades.js', 'js/estimated-layout-inputs.js', 'js/estimated-layouts.js'];
    // X-ray's storey rules and apartments panel, which its controls (xray-controls.js) show in either view.
    const xrayParts = ['js/floor-plan-proximity.js', 'js/three-apartment-panel.js?v=20261129-xray-2d'];
    const groups = {
        floorPlans,
        xray: [...floorPlans, ...xrayParts],
        // Photo always enters through the model view (map-mode-transition.js), so the terrain-following
        // road formation that photoreal-mode.js also reads loads here only.
        model: [
            ...floorPlans, ...xrayParts, 'js/corridor-terrain-formation.js',
            'js/three-mesh-sanitize.js',
            'js/three-screen-door.js', 'js/three-smooth-transparency.js', 'js/three-building-display.js?v=20261127-extended', 'vendor/interior-viewer/interior-meshes.js', 'vendor/interior-viewer/interior-hover.js', 'js/three-use-bands.js',
            'js/three-floor-plans.js?v=20261229-steps', 'js/three-apartment-hover.js?v=20261126-apartment-rounds', 'js/three-storey-drag.js?v=20261229-steps', 'js/model-section.js?v=20261229-section', 'js/three-rule-roofs.js?v=20261127-mansard', 'js/three-resources.js',
            'js/three-scene-work.js', 'js/three-scene-readiness.js', 'js/three-structure-refresh.js', 'js/three-square-paving.js', 'js/three-lake-basin.js',
            'js/camera-input.js?v=20261221-keys', 'js/three-snapshot-navigation.js?v=20261220-navigation', 'js/three-regional-water.js', 'js/three-keyboard-context.js?v=20261126-building-overview', 'js/three-scene-isolation.js',
            'js/three-tram-paving.js', 'js/elevated-rail-3d.js', 'js/three-focus-plan.js', 'js/three-click-plan.js', 'js/three-click-stack.js?v=20261230-parcel-zones',
            'js/life/life-graph.js', 'js/life/life-surface.js', 'js/life/life-agents.js', 'js/three-life.js',
            'js/life/ground-geometry.js', 'js/three-ground.js', 'js/tree-species.js', 'js/three-grass.js', 'js/three-ground-cover.js',
            'js/three-site-ground.js?v=20261028-trees-grass',
            'vendor/suncalc-1.9.0/suncalc.js', 'vendor/tz-lookup-11.7.0/tz.js', 'js/sun-shadows.js', 'js/three-sun.js',
            'js/sky-colors.js', 'js/three-atmosphere.js', 'js/three-sky.js', 'js/three-water-sheen.js', 'js/three-night-windows.js', 'js/three-birds.js', 'js/three-fountains.js', 'js/three-sound.js',
            'js/buildout-parts.js', 'js/three-buildout.js', 'js/buildings/height-growth.js', 'js/three-corridor-terrain.js', 'js/three-effect-drawings.js',
            'js/three-mode.js?v=20261229-view-link',
            // The on-map editors' drag handles; they read three-mode's internals.
            'js/model-edit-handles-math.js', 'js/model-edit-handles.js'
        ],
        photo: ['js/photoreal-frame.js', 'js/photoreal-ground.js', 'js/photoreal-seam.js', 'js/photoreal-vertical-index.js',
            'js/photoreal-protect.js', 'js/photoreal-attribution.js', 'js/photoreal-parcels.js', 'js/photoreal-mode.js'],
        ai: ['js/ai-scene-frustum.js', 'js/ai-scene.js']
    };
    const scripts = new Map();
    const loading = new Map();
    const preloaded = new Set();
    const groupPaths = name => (root.__MAP_MODE_GROUPS && Array.isArray(root.__MAP_MODE_GROUPS[name]))
        ? root.__MAP_MODE_GROUPS[name]
        : groups[name];
    function preloadGroup(name) {
        const paths = groupPaths(name);
        for (const path of paths) {
            if (scripts.has(path) || preloaded.has(path)) continue;
            preloaded.add(path);
            const preload = document.createElement('link');
            preload.rel = 'preload'; preload.as = 'script'; preload.href = root.appendBuildToken(path);
            document.head.appendChild(preload);
        }
    }
    function loadScript(path) {
        if (scripts.has(path)) return scripts.get(path);
        const promise = new Promise((resolve, reject) => {
            const tag = document.createElement('script');
            tag.src = root.appendBuildToken(path);
            tag.async = false;
            tag.onload = () => resolve(true);
            tag.onerror = () => { scripts.delete(path); tag.remove(); reject(new Error('Failed to load ' + path)); };
            document.head.appendChild(tag);
        });
        scripts.set(path, promise);
        return promise;
    }
    function loadGroup(name) {
        if (!loading.has(name)) {
            const paths = groupPaths(name);
            // Fetch concurrently, evaluate in dependency order, and stop at a failed dependency.
            preloadGroup(name);
            const promise = paths.reduce((p, path) => p.then(() => loadScript(path)), Promise.resolve(true))
                .catch(error => { loading.delete(name); throw error; });
            loading.set(name, promise);
        }
        return loading.get(name);
    }
    root.__ensure3DModeStack = async () => {
        // Start all independent network work together; classic scripts still evaluate in order below.
        preloadGroup('model');
        const [threeReady, lines, geometry, material] = await Promise.all([
            root.whenThreeReady(),
            import('three/addons/lines/LineSegments2.js'),
            import('three/addons/lines/LineSegmentsGeometry.js'),
            import('three/addons/lines/LineMaterial.js')
        ]);
        if (!threeReady) return false;
        Object.assign(root.THREE, { LineSegments2: lines.LineSegments2,
            LineSegmentsGeometry: geometry.LineSegmentsGeometry, LineMaterial: material.LineMaterial });
        await loadGroup('model');
        root.__threeModeStackReady = true;
        return true;
    };
    root.__ensurePhotorealMode = () => loadGroup('photo');
    root.__ensureFloorPlanModules = () => loadGroup('floorPlans');
    root.__ensureXrayModules = () => loadGroup('xray');
    // The 2D tile spins while cadastral parcels load (parcels/state.js), whichever view is shown.
    root.mapParcelsLoading = () => !!root.ParcelsState?.isFetchingParcels?.();
    function paint(state) {
        root.__mapModeState = state;
        root.dispatchEvent(new CustomEvent('mapmodechange', { detail: state }));
        root.__pending3DMode = state.pending ? state.desired : null;
        if (root.updateModeButtonStates) root.updateModeButtonStates();
        else {
            for (const [mode, id] of [['2d', 'mode-2d-toggle'], ['model', 'mode-3d-toggle'], ['photo', 'mode-realistic-toggle']]) {
                const button = document.getElementById(id);
                if (!button) continue;
                // The selected view is aria-pressed; the strip's tiles take their look from it.
                button.setAttribute('aria-pressed', String(mode === state.desired));
                button.classList.toggle('mode-btn-loading', (mode === state.desired && state.pending)
                    || (mode === '2d' && root.mapParcelsLoading()));
            }
        }
        paintModeLocks();
    }
    function canRequestMapMode(mode) {
        if (root.roadDrawingMode && mode !== '2d') return false;
        return !root.OnMapEditor || root.OnMapEditor.allowsMode(mode);
    }
    // While road drawing or an on-map editor holds the map, the views it cannot run in are refused
    // (canRequestMapMode). Their tiles say so: disabled, greyed by .map-mode-btn--locked, with a
    // tooltip naming the way out. This is the only writer of that lock, so nested editors (road
    // drawing with its cross-section editor) cannot restore each other's saved state out of order.
    // The AI render is a photo of the photo view, so it follows the photo tile.
    const LOCKABLE_TILES = [['2d', 'mode-2d-toggle'], ['model', 'mode-3d-toggle'], ['photo', 'mode-realistic-toggle'], ['photo', 'mode-ai-toggle']];
    function paintModeLocks() {
        const buttons = LOCKABLE_TILES.map(([mode, id]) => [mode, document.getElementById(id)]);
        for (const action of document.querySelectorAll('[data-open-mode]')) buttons.push([action.dataset.openMode, action]);
        for (const [mode, button] of buttons) {
            if (!button) continue;
            const locked = !canRequestMapMode(mode);
            const wasLocked = button.dataset.lockedDisabled !== undefined;
            if (locked) {
                if (!wasLocked) {
                    button.dataset.lockedDisabled = String(button.disabled);
                    button.dataset.lockedTitle = button.title || '';
                }
                // Reasserted on every paint: updateModeButtonStates rewrites the AI tile on a view change.
                button.classList.add('map-mode-btn--locked');
                button.disabled = true;
                const translated = root.i18n?.t?.('mapShell.modeLocked');
                button.title = translated && translated !== 'mapShell.modeLocked'
                    ? translated : 'Not available while you are editing — finish or cancel first';
            } else if (wasLocked) {
                button.classList.remove('map-mode-btn--locked');
                button.disabled = button.dataset.lockedDisabled === 'true';
                button.title = button.dataset.lockedTitle;
                delete button.dataset.lockedDisabled;
                delete button.dataset.lockedTitle;
            }
        }
    }
    root.syncMapModeLocks = paintModeLocks;
    for (const event of ['parcelFetchStarted', 'parcelFetchFinished']) {
        root.addEventListener(event, () => {
            if (root.updateModeButtonStates) root.updateModeButtonStates();
            else document.getElementById('mode-2d-toggle')?.classList.toggle('mode-btn-loading', root.mapParcelsLoading());
        });
    }
    // Editors announce themselves on <body> (map-edit-locked, on-map-editing); road drawing by event.
    document.addEventListener('corridor-drawing-mode-changed', paintModeLocks);
    if (typeof MutationObserver === 'function' && document.body) {
        new MutationObserver(paintModeLocks).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
    // Whether this browser can draw WebGL at all (hardware acceleration off, a blocked GPU, a cloud
    // browser): asked once, its test context released at once. Without it the model and photo views
    // cannot start, and the notice says why instead of only that the view failed.
    let webglAnswer = null;
    function webglAvailable() {
        if (webglAnswer !== null) return webglAnswer;
        try {
            const canvas = document.createElement('canvas');
            const context = canvas.getContext('webgl2') || canvas.getContext('webgl');
            webglAnswer = !!context;
            context?.getExtension?.('WEBGL_lose_context')?.loseContext();
        } catch (_) { webglAnswer = false; }
        return webglAnswer;
    }
    const webglFailure = error => error?.code === 'webgl-unavailable' || /WebGL context/i.test(String(error?.message || ''));
    const addressSync = root.MapShare.createAddressSync(root);
    root.addEventListener('threecamerachange', addressSync.schedule);
    const controller = root.__mapModeTransition.createController({
        loadModel: async mode => {
            if (!webglAvailable()) throw Object.assign(new Error('This browser cannot create a WebGL context.'), { code: 'webgl-unavailable' });
            if (mode === 'photo') preloadGroup('photo');
            // whenThreeReady answers false when three.js could not load: a failure to report, not a quiet 2D.
            if (!await root.__ensure3DModeStack()) throw new Error('The 3D library could not load.');
            return true;
        },
        loadPhoto: root.__ensurePhotorealMode,
        enterModel: options => root.__threeModeDriver.enter(options),
        leaveModel: () => root.__threeModeDriver?.exit(),
        enterPhoto: options => root.PhotorealMode.activate(options),
        leavePhoto: options => root.PhotorealMode?.deactivate(options),
        onChange: state => {
            paint(state);
            if (!state.pending) addressSync.write();
        },
        onError: (error, mode) => {
            console.error(`[${new Date().toISOString()}] [map-mode] Mode transition failed`, { mode, error });
            const [key, fallback] = webglFailure(error)
                ? ['mapShell.noWebGL', 'The 3D views need WebGL, which this browser cannot use (hardware acceleration may be off). You are back on the 2D map; plans, comparisons and downloads work here.']
                : ['mapShell.viewFailed', 'This view could not start. You are back on the 2D map.'];
            const translated = root.i18n?.t?.(key);
            const message = translated && translated !== key ? translated : fallback;
            root.showEphemeralMessage?.(message, 8000, 'warning');
        }
    });
    let requestVersion = 0;
    let pendingSelection = null;
    function captureSelection(inScene) {
        const stack = (inScene ? root.ThreeClickStack : root.ClickStack)?.current?.();
        const kind = stack?.selectedKind;
        const instanceOf = key => {
            const section = stack?.sections.find(section => section.kind === key);
            return section?.instances[section.selectedIndex];
        };
        const instance = instanceOf(kind);
        if (!instance) return null;
        const host = inScene ? '#three-click-stack' : '#click-stack';
        const page = document.querySelector(`${host} .is-expanded .click-stack__content-tabs [aria-selected="true"]`)?.dataset.page;
        const point = kind === 'ground' ? instance.point || (!inScene && root.ClickStack.point()) : null;
        return { kind, instance, plan: kind === 'agreements' ? instanceOf('plans') || instance.plan : null,
            expanded: !!stack.expanded, page, point };
    }
    // Resolves once no view switch is under way. The arriving 3D view closes what 2D has open, and a
    // switch carries over only what was selected when it was asked for: a selection a link makes on
    // its own (parcels/route.js) waits for the view first.
    let settled = Promise.resolve();
    root.whenMapModeSettled = async () => { let seen; do { seen = settled; await seen; } while (seen !== settled); };
    root.requestMapMode = (mode, options) => {
        if (!canRequestMapMode(mode)) return Promise.resolve(false);
        const version = ++requestVersion;
        const inScene = !!root.isThreeModeActive?.();
        const handoff = options?.preserveSelection !== false && !options?.focusProposalIds && !options?.restoreView;
        const crossing = inScene !== (mode !== '2d');
        const snapshot = handoff
            ? (crossing ? captureSelection(inScene) : null) || (controller.getState().pending ? pendingSelection : null)
            : null;
        pendingSelection = snapshot;
        const done = controller.request(mode, options).then(result => {
            if (version !== requestVersion) return false;
            pendingSelection = null;
            if (snapshot) {
                const destination = controller.getState().desired;
                try {
                    if (destination === '2d') root.ClickStack?.restoreHandoff?.(snapshot);
                    else if (result) root.restoreThreeModeSelection?.(snapshot);
                } catch (error) { console.warn('[map-mode] could not restore selection', error); }
            }
            return result;
        });
        settled = done.then(() => {}, () => {});
        return done;
    };
    root.enterThreeMode = options => root.requestMapMode('model', options);
    root.exitThreeMode = () => root.requestMapMode('2d');
    for (const [mode, id] of [['2d', 'mode-2d-toggle'], ['model', 'mode-3d-toggle'], ['photo', 'mode-realistic-toggle']]) {
        document.getElementById(id)?.addEventListener('click', () => root.requestMapMode(mode));
    }
    const aiButton = document.getElementById('mode-ai-toggle');
    aiButton?.addEventListener('click', function firstAiClick(event) {
        event.stopImmediatePropagation();
        if (root.BusyControl?.isBusy(aiButton)) return;
        const run = async () => {
            try {
                await loadGroup('ai');
                aiButton.removeEventListener('click', firstAiClick, true);
                if (controller.getState().desired === 'photo') aiButton.click();
            } catch (error) {
                console.error('[map-mode] AI tools failed to load', error);
                const translated = root.i18n?.t?.('mapShell.viewFailed');
                const message = translated && translated !== 'mapShell.viewFailed'
                    ? translated : 'This view could not start. You are back on the 2D map.';
                root.showEphemeralMessage?.(message, 8000, 'warning');
            }
        };
        if (root.BusyControl) root.BusyControl.track(aiButton, run);
        else run();
    }, true);
    if (new URLSearchParams(root.location.search).has('scene')) loadScript('js/ai-scene-follow.js');
    paint(controller.getState());
})(window);
