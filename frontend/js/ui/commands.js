// ui/commands.js — the command registry: one named entry per capability the map UI offers (what the
// old sidebar held, and later the parcel menu, selection tray and command palette). Each command
// says where it appears (surfaces), when it is available (when) and what it does (run, which calls
// the existing globals or drives the rehoused control). UMD, and no DOM access at module level, so
// backend/test/frontend-ui-commands.test.js can load it headlessly.
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.UiCommands = api;
})(typeof window !== 'undefined' ? window : null, function () {
    'use strict';

    const SURFACES = Object.freeze([
        'layers', 'planning', 'measurement', 'proposals', 'activity', 'settings', 'parcel-menu', 'parcel-selection', 'palette', 'ground-menu'
    ]);

    // Every control id the old sidebar held that still exists (rehoused into a sheet). Existing code finds these by id, so the test fails if index.html loses one.
    const REHOUSED_CONTROL_IDS = Object.freeze([
        // Settings sheet
        'dev-badge', 'debug-badge', 'version-badge',
        'parcel-source-settings-button',
        'building-source-settings-button',
        'tile-source-select', 'wipeLocalDataButton',
        'showParcelCoverageButton', 'refreshParcelDataButton',
        'debugModeCheckbox',
        // Settings: Run simulation (the simulation's controls are on the simulation bar)
        'run-simulation-button',
        // Proposals sheet
        'showProposalsButton',
        'shareAppliedProposalsButton',
        // Layers sheet: parcels
        'parcelsCheckbox', 'showAdParcelsCheckbox', 'showParcelNumbers', 'showOwnerCounts',
        'showProposalCounts', 'markMintedCheckbox',
        'highlightOwnershipGovernment', 'highlightOwnershipInstitution', 'highlightOwnershipCompany',
        'highlightOwnershipPrivate',
        'showStateFreePlots', 'showLandApplications', 'state-land-status',
        'parcels-in-view',
        // Layers sheet: blocks, buildings, roads
        'road-track-layer-checkbox', 'road-track-layer-status', 'showUrbanBlocks', 'urban-blocks-refresh', 'urban-blocks-browse',
        'parcelBlocksCheckbox', 'showBlockNames', 'showParksCheckbox', 'showSquaresCheckbox',
        'layers-open-buildings', 'showProposedBuildings',
        'showGovernmentRoadPlan', 'showOSMRoadLines', 'showGUPRoadLines', 'showWFSPolygons',
        'showLegacyRoadCenterlines',
        // Tools sheet
        'measureButton', 'pinpointButton', 'clearMeasurementsButton',
        'showBlockListButton', 'blocks-list-container', 'blocks-content', 'parcels-counted',
        'station-placement-status',
        'detectExistingRoadsButton', 'applyGovernmentRoadPlanButton', 'progressContainer', 'progressFill',
        'progressText', 'analyzeAllRoadsButton', 'road-analysis-toggle', 'toggleRoadAnalysisResults',
        'road-legend-title', 'road-legend',
        'legend-min-0', 'legend-max-0', 'legend-min-1', 'legend-max-1', 'legend-min-2', 'legend-max-2',
        'legend-min-3', 'legend-max-3', 'legend-min-4', 'legend-max-4', 'legend-min-5',
        'governmentRoadPlanLabel', 'areaMonitorDrawButton', 'areaMonitorFromPlanButton',
        // Activity sheet + toast
        'status', 'status-log-expanded', 'floating-status', 'floating-status-text'
    ]);

    // ---- run/when helpers. They only touch the DOM through ctx, and only when called. ----

    // Call a page global by name. A missing global is a wiring bug, so it throws rather than no-ops.
    // `run.calls` names the global, so the coverage test can match commands to inline handlers.
    function callGlobal(name, ...args) {
        const run = ctx => {
            const fn = ctx && ctx.global ? ctx.global[name] : undefined;
            if (typeof fn !== 'function') throw new Error(`UiCommands: global ${name}() is not defined`);
            return fn(...args);
        };
        run.calls = name;
        return run;
    }

    // The parcel-data clear lives on window.Parcels.fetch when the parcels modules are loaded, and
    // as a bare global otherwise — the same lookup the button's inline handler does.
    function clearLocalParcelData(ctx) {
        const parcelsFetch = ctx.global.Parcels && ctx.global.Parcels.fetch;
        const fn = (parcelsFetch && parcelsFetch.clearLocalParcelData) || ctx.global.clearLocalParcelData;
        if (typeof fn !== 'function') throw new Error('UiCommands: clearLocalParcelData() is not defined');
        return fn();
    }
    clearLocalParcelData.calls = 'clearLocalParcelData';

    // Click the rehoused control, so the command does exactly what the control does (its inline
    // handler, its listeners, its own disabled state).
    const clickControl = id => ctx => ctx.clickControl(id);
    // Focus an input the palette cannot operate on its own behalf (a select, a slider, a text box):
    // opens the sheet holding it and puts the caret there.
    const revealControl = id => ctx => ctx.revealControl(id);
    const controlAvailable = id => ctx => !ctx || typeof ctx.isControlAvailable !== 'function' || ctx.isControlAvailable(id);

    const MAP_MODES = Object.freeze(['2d', 'model', 'photo']);
    function normalizeMode(mode) {
        const value = String(mode || '').trim().toLowerCase();
        if (value === '3d') return 'model';
        return MAP_MODES.includes(value) ? value : null;
    }

    function modeOf(ctx) {
        if (ctx && normalizeMode(ctx.mode)) return normalizeMode(ctx.mode);
        const win = ctx && ctx.global;
        if (!win) return null;
        const stateMode = normalizeMode(win.__mapModeState && win.__mapModeState.desired);
        if (stateMode) return stateMode;
        if (typeof win.isThreeModeActive === 'function' && win.isThreeModeActive()) {
            if (typeof win.isRealisticModeActive === 'function' && win.isRealisticModeActive()) return 'photo';
            return 'model';
        }
        return '2d';
    }

    function supportsMode(entryOrId, ctx) {
        const entry = typeof entryOrId === 'string' ? BY_ID.get(entryOrId) : entryOrId;
        if (!entry) return false;
        const mode = modeOf(ctx);
        if (mode && Array.isArray(entry.modes) && !entry.modes.includes(mode)
            && !(mode === 'model' && entry.modes.includes('3d'))) return false;
        if (entry.control && ctx && typeof ctx.isControlSupportedInMode === 'function') {
            try { if (!ctx.isControlSupportedInMode(entry.control)) return false; } catch (_) { return false; }
        }
        return true;
    }

    // Call a method of the map search box (js/ui/map-search.js, window.MapSearch).
    function callSearch(method, ...args) {
        const run = ctx => {
            const api = ctx && ctx.global ? ctx.global.MapSearch : undefined;
            if (!api || typeof api[method] !== 'function') throw new Error(`UiCommands: MapSearch.${method}() is not available`);
            return api[method](...args);
        };
        run.calls = `MapSearch.${method}`;
        return run;
    }

    function detectNearestCity(ctx) {
        const manager = ctx && ctx.global ? ctx.global.CityConfigManager : undefined;
        if (!manager || typeof manager.detectNearestCity !== 'function') {
            throw new Error('UiCommands: CityConfigManager.detectNearestCity() is not defined');
        }
        return manager.detectNearestCity();
    }
    detectNearestCity.calls = 'CityConfigManager.detectNearestCity';

    // A command backed by a rehoused control: available while the control is present, enabled and
    // not hidden by the city config; runs by clicking (toggles, buttons) or revealing (inputs).
    function control(id, spec) {
        return Object.assign({
            control: id,
            when: controlAvailable(id),
            run: spec.kind === 'input' ? revealControl(id) : clickControl(id)
        }, spec);
    }

    // Every command also appears in the palette; `surfaces` lists the other places.
    function command(spec) {
        const surfaces = Array.isArray(spec.surfaces) ? spec.surfaces.slice() : [];
        if (spec.palette !== false && !surfaces.includes('palette')) surfaces.push('palette');
        const modeBoundGroups = ['layers', 'measurement', 'blocks', 'roads', 'stations', 'areaMonitor', 'site'];
        const out = Object.assign({ when: () => true }, spec, {
            ...(spec.modes ? {} : (modeBoundGroups.includes(spec.group) ? { modes: ['2d'] } : {})),
            surfaces
        });
        delete out.palette;
        return Object.freeze(out);
    }

    // ---- Parcel menu and selection tray ----
    // Which parcel-menu actions apply is decided by ui/parcel-menu-model.js (a page global; a
    // require in node). ctx.parcel is that parcel's facts (ui/parcel-menu.js), absent when no
    // single parcel is in hand — then every parcel command is unavailable, in the palette too.
    function parcelMenuModel() {
        if (typeof globalThis !== 'undefined' && globalThis.ParcelMenuModel) return globalThis.ParcelMenuModel;
        if (typeof require === 'function') return require('./parcel-menu-model.js');
        throw new Error('UiCommands: ParcelMenuModel is not loaded');
    }

    function parcelCommand(action, spec) {
        const run = ctx => {
            const menu = ctx && ctx.global ? ctx.global.ParcelMenu : undefined;
            if (!menu || typeof menu.runAction !== 'function') throw new Error('UiCommands: ParcelMenu.runAction() is not available');
            return menu.runAction(action, ctx.parcel);
        };
        run.calls = `ParcelMenu.runAction:${action}`;
        return Object.assign({
            id: `parcel.${action}`, group: 'parcel', surfaces: ['parcel-menu'],
            when: ctx => !!(ctx && ctx.parcel) && parcelMenuModel().isActionAvailable(action, ctx.parcel),
            run
        }, spec);
    }

    // ---- Growth on the selected parcels (js/growth-entry.js, loaded on first use) ----
    // The existing buildings on the selection may grow by up to `storeys` storeys, or (no `storeys`)
    // by a limit chosen in the editor. The button that ran the command spins while the buildings are read.
    function growthCommand(id, storeys, spec) {
        const run = ctx => {
            const win = ctx.global;
            const control = win.document.querySelector(`[data-command="${id}"]`);
            if (control && win.BusyControl.isBusy(control)) return false;
            return win.BusyControl.track(control, () => win.ensureOptionalTool('growth')
                .then(() => win.GrowthEntry.run(null, () => win.GrowthEntry.fromSelection(storeys ? { addedStoreys: storeys } : null))));
        };
        run.calls = 'GrowthEntry.fromSelection';
        return Object.assign({ id, group: 'selection', surfaces: ['parcel-selection'], modes: ['2d'], when: selectionNonEmpty, run,
            icon: 'fas fa-arrow-up' }, spec);
    }

    // ---- Ground menu (ui/ground-menu.js) and the site tool (js/site-drawing.js) ----
    // ctx.ground is the ground menu's facts ({ kind, roadToolsEnabled, stationsEnabled }), absent
    // when it is closed — its commands are then unavailable, in the palette too.
    function groundMenuModel() {
        if (typeof globalThis !== 'undefined' && globalThis.GroundMenuModel) return globalThis.GroundMenuModel;
        if (typeof require === 'function') return require('./ground-menu-model.js');
        throw new Error('UiCommands: GroundMenuModel is not loaded');
    }

    function groundCommand(action, spec) {
        const run = ctx => {
            const menu = ctx && ctx.global ? ctx.global.GroundMenu : undefined;
            if (!menu || typeof menu.runAction !== 'function') throw new Error('UiCommands: GroundMenu.runAction() is not available');
            return menu.runAction(action, ctx.ground);
        };
        run.calls = `GroundMenu.runAction:${action}`;
        return Object.assign({
            id: `ground.${action}`, group: 'ground', surfaces: ['ground-menu'], palette: false,
            modes: ['2d'],
            when: ctx => !!(ctx && ctx.ground) && groundMenuModel().isActionAvailable(action, ctx.ground),
            run
        }, spec);
    }

    // ---- Selected road (proposals/road-actions.js) ----
    // ctx.road is the selected proposal's road facts, absent when nothing is selected — its
    // commands are then unavailable. Which apply is decided by proposals/road-actions-model.js;
    // the button itself is drawn on the proposal card a road click opens (details-panel.js).
    function roadActionsModel() {
        if (typeof globalThis !== 'undefined' && globalThis.RoadActionsModel) return globalThis.RoadActionsModel;
        if (typeof require === 'function') return require('../proposals/road-actions-model.js');
        throw new Error('UiCommands: RoadActionsModel is not loaded');
    }

    function roadCommand(action, spec) {
        const run = ctx => {
            const actions = ctx && ctx.global ? ctx.global.RoadActions : undefined;
            if (!actions || typeof actions.runAction !== 'function') throw new Error('UiCommands: RoadActions.runAction() is not available');
            return actions.runAction(action, ctx.road);
        };
        run.calls = `RoadActions.runAction:${action}`;
        return Object.assign({
            id: `road.${action}`, group: 'road', surfaces: [],
            when: ctx => !!(ctx && ctx.road) && roadActionsModel().isActionAvailable(action, ctx.road),
            run
        }, spec);
    }

    // The site tool is idle (not drawing or editing a site) and loaded.
    const siteToolIdle = ctx => {
        const tool = ctx && ctx.global ? ctx.global.SiteTool : undefined;
        return !!(tool && typeof tool.isActive === 'function' && !tool.isActive());
    };

    // ctx.selection = { active, count } of the multi-parcel selection.
    const selectionActive = ctx => !!(ctx && ctx.selection && ctx.selection.active);
    const selectionNonEmpty = ctx => ctx.selection.count > 0;

    function stationContextAvailable(type, ctx) {
        if (!ctx || !ctx.global) return false;
        const available = type === 'track'
            ? typeof ctx.global.chooseTrackStationType === 'function'
            : typeof ctx.global.startTransitStationPlacement === 'function';
        if (!available) return false;
        const parcel = ctx.parcel;
        if (parcel && parcel.parcelId !== undefined && parcel.parcelId !== null && parcel.parcelId !== ''
            && parcel.isGround !== true && parcel.isRoad !== true) return true;
        const ground = ctx.ground;
        const action = type === 'bus' ? 'roadStation' : 'trackStation';
        return !!(ground && action && groundMenuModel().isActionAvailable(action, ground));
    }

    const DEFINITIONS = [
        // ---- Layers sheet: parcels ----
        control('parcelsCheckbox', { id: 'layers.parcels', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'sidebar.parcels.showParcels', fallbackLabel: 'Show parcels', icon: 'fas fa-border-all' }),
        control('showAdParcelsCheckbox', { id: 'layers.adParcels', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'sidebar.parcels.showAdParcels', fallbackLabel: 'For sale online', icon: 'fas fa-bullhorn' }),
        control('showOnchainOffersCheckbox', { id: 'layers.onchainOffers', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'sidebar.parcels.showOnchainOffers', fallbackLabel: 'For sale on chain', icon: 'fas fa-circle-dollar-to-slot' }),
        control('showParcelNumbers', { id: 'layers.parcelIds', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'sidebar.parcels.showParcelNumbers', fallbackLabel: 'Show parcel ids', icon: 'fas fa-hashtag' }),
        control('showOwnerCounts', { id: 'layers.ownerCounts', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'sidebar.parcels.showOwnerCounts', fallbackLabel: 'Show number of owners (O)', icon: 'fas fa-users' }),
        control('showProposalCounts', { id: 'layers.proposalCounts', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'sidebar.parcels.showProposalCounts', fallbackLabel: 'Show designs count (P)', icon: 'fas fa-comment-dots' }),
        control('markMintedCheckbox', { id: 'layers.markMinted', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'sidebar.parcels.markMinted', fallbackLabel: 'Mark minted', icon: 'fas fa-certificate' }),
        control('highlightOwnershipGovernment', { id: 'layers.ownership.government', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'mapShell.commands.highlightGovernment', fallbackLabel: 'Highlight government parcels', icon: 'fas fa-landmark' }),
        control('highlightOwnershipInstitution', { id: 'layers.ownership.institution', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'mapShell.commands.highlightInstitution', fallbackLabel: 'Highlight institution parcels', icon: 'fas fa-building-columns' }),
        control('highlightOwnershipCompany', { id: 'layers.ownership.company', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'mapShell.commands.highlightCompany', fallbackLabel: 'Highlight company parcels', icon: 'fas fa-briefcase' }),
        control('highlightOwnershipPrivate', { id: 'layers.ownership.private', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'mapShell.commands.highlightPrivate', fallbackLabel: 'Highlight privately owned parcels', icon: 'fas fa-user' }),
        // State land: shown only for a city with a stateLand configuration (js/state-land-layer.js).
        control('showStateFreePlots', { id: 'layers.stateFreePlots', group: 'layers', kind: 'toggle', surfaces: ['layers'], modes: ['2d'],
            labelKey: 'sidebar.parcels.stateLand.freePlots', fallbackLabel: 'Free state plots', icon: 'fas fa-flag' }),
        control('showLandApplications', { id: 'layers.landApplications', group: 'layers', kind: 'toggle', surfaces: ['layers'], modes: ['2d'],
            labelKey: 'sidebar.parcels.stateLand.applications', fallbackLabel: 'Land applications', icon: 'fas fa-file-signature' }),
        // The search box finds parcels by id (it took over the old Locate input). Parcel-data upkeep
        // (coverage, refresh, clear) is in the Settings sheet's Data & maintenance section, like the
        // other local-storage clears below (blocks, roads, proposals); they keep their group so a
        // city that hides the section hides them.
        { id: 'parcels.locate', group: 'parcels', surfaces: [], run: callSearch('focus'),
            labelKey: 'mapShell.commands.locateParcel', fallbackLabel: 'Locate a parcel by id', icon: 'fas fa-magnifying-glass-location' },
        control('showParcelCoverageButton', { id: 'parcels.coverage', group: 'parcels', surfaces: ['settings'], modes: ['2d'],
            labelKey: 'sidebar.parcels.coverageButton', fallbackLabel: 'Show loaded parcels cover', icon: 'fas fa-table-cells' }),
        control('refreshParcelDataButton', { id: 'parcels.refresh', group: 'parcels', surfaces: ['layers'], modes: ['2d'],
            labelKey: 'sidebar.parcels.refreshButton', fallbackLabel: 'Refresh Parcel Data', icon: 'fas fa-rotate' }),
        { id: 'parcels.clearLocal', group: 'parcels', surfaces: ['settings'], debugOnly: true,
            labelKey: 'sidebar.parcels.clearButton', fallbackLabel: 'Clear Parcel Data From Local Storage', icon: 'fas fa-trash',
            run: clearLocalParcelData },

        // ---- Layers sheet: blocks, buildings, roads ----
        control('road-track-layer-checkbox', { id: 'layers.roadTracks', group: 'layers', kind: 'toggle', surfaces: ['layers'], modes: ['2d'],
            labelKey: 'roadTrackLayer.label', fallbackLabel: 'Road/track', icon: 'fas fa-road' }),
        control('showUrbanBlocks', { id: 'layers.urbanBlocks', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'urbanBlocks.toggle', fallbackLabel: 'Detect and analyse blocks', icon: 'fas fa-shapes' }),
        control('showSchellingPlan', { id: 'layers.schellingPlan', group: 'layers', kind: 'toggle', surfaces: ['layers'], modes: ['2d'],
            labelKey: 'schellingPlan.toggle', fallbackLabel: 'Show the Schelling plan', icon: 'fas fa-bullseye' }),
        control('urban-blocks-refresh', { id: 'urbanBlocks.refresh', group: 'blocks', section: 'urban-blocks', surfaces: ['layers'],
            labelKey: 'urbanBlocks.refresh', fallbackLabel: 'Refresh this area', icon: 'fas fa-rotate' }),
        control('urban-blocks-browse', { id: 'urbanBlocks.browse', group: 'blocks', section: 'urban-blocks', surfaces: ['layers'],
            labelKey: 'urbanBlocks.browse', fallbackLabel: 'Browse blocks', icon: 'fas fa-list' }),
        control('parcelBlocksCheckbox', { id: 'layers.blocks', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'sidebar.blocks.showBlocks', fallbackLabel: 'Show formed blocks', icon: 'fas fa-th-large' }),
        control('showBlockNames', { id: 'layers.blockNames', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'sidebar.blocks.showNames', fallbackLabel: 'Block names', icon: 'fas fa-tag' }),
        control('showParksCheckbox', { id: 'layers.parks', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'sidebar.blocks.showParks', fallbackLabel: 'Parks', icon: 'fas fa-tree' }),
        control('showSquaresCheckbox', { id: 'layers.squares', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'sidebar.blocks.showSquares', fallbackLabel: 'Squares', icon: 'fas fa-square' }),
        control('planning-existing-appearance', { id: 'layers.buildings', group: 'layers', kind: 'input', surfaces: ['planning'],
            labelKey: 'threeMode.controls.built', fallbackLabel: 'Built', icon: 'fas fa-building' }),
        control('planning-permitted-appearance', { id: 'layers.permittedBuildings', group: 'layers', kind: 'input', surfaces: ['planning'],
            labelKey: 'planningViews.permitted', fallbackLabel: 'Permitted', icon: 'fas fa-city' }),
        control('planning-proposed-appearance', { id: 'layers.proposedBuildings', group: 'layers', kind: 'input', surfaces: ['planning'],
            labelKey: 'threeMode.parcelPanel.proposed', fallbackLabel: 'Proposed', icon: 'fas fa-city' }),
        control('three-mode-xray', { id: 'layers.xray', group: 'layers', kind: 'toggle', surfaces: ['planning'], modes: ['2d', '3d', 'photo'],
            labelKey: 'threeMode.controls.xray', fallbackLabel: 'X-ray', icon: 'fas fa-x-ray' }),
        control('three-mode-suggested-access', { id: 'layers.xrayAccess', group: 'layers', kind: 'input', surfaces: ['planning'], modes: ['2d', '3d', 'photo'],
            labelKey: 'threeMode.controls.accessView', fallbackLabel: 'Access', icon: 'fas fa-door-open' }),
        control('showGovernmentRoadPlan', { id: 'layers.governmentRoadPlan', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'sidebar.roads.govPlanToggle', fallbackLabel: 'Government road plan', icon: 'fas fa-map' }),
        control('showOSMRoadLines', { id: 'layers.osmRoadLines', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'sidebar.roads.osmLinesToggle', fallbackLabel: 'OSM road lines', icon: 'fas fa-road' }),
        control('showGUPRoadLines', { id: 'layers.gupRoadLines', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'sidebar.roads.gupLinesToggle', fallbackLabel: 'GUP road lines', icon: 'fas fa-road' }),
        control('showWFSPolygons', { id: 'layers.dguUsagePolygons', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'sidebar.roads.dguPolygonsToggle', fallbackLabel: 'DGU usage polygons', icon: 'fas fa-draw-polygon' }),
        control('showLegacyRoadCenterlines', { id: 'layers.roadCentrelines', group: 'layers', kind: 'toggle', surfaces: ['layers'],
            labelKey: 'sidebar.roads.centerlinesToggle', fallbackLabel: 'Existing road centrelines', icon: 'fas fa-grip-lines' }),
        control('toggleRoadAnalysisResults', { id: 'layers.roadAnalysis', group: 'layers', kind: 'toggle', surfaces: ['layers'], modes: ['2d'],
            labelKey: 'sidebar.roads.analysisToggle', fallbackLabel: 'Show road analysis results', icon: 'fas fa-chart-line' }),

        // ---- Measurement sheet ----
        control('measureButton', { id: 'tools.measure', group: 'measurement', surfaces: ['measurement'], modes: ['2d'],
            labelKey: 'sidebar.measurement.measureButton', fallbackLabel: 'Measure', icon: 'fas fa-ruler' }),
        control('pinpointButton', { id: 'tools.pinpoint', group: 'measurement', surfaces: ['measurement'], modes: ['2d'],
            labelKey: 'sidebar.measurement.pinpointButton', fallbackLabel: 'Pinpoint', icon: 'fas fa-location-crosshairs' }),
        control('clearMeasurementsButton', { id: 'tools.clearMeasurements', group: 'measurement', surfaces: ['measurement'], modes: ['2d'],
            labelKey: 'sidebar.measurement.clearButton', fallbackLabel: 'Clear Measurements', icon: 'fas fa-eraser' }),
        // Blocks formed from cadastral parcels exist only where the city has them: the section's
        // cadastral half (and its checkbox) is hidden by the parcelBlocks feature flag otherwise.
        { id: 'blocks.reform', group: 'blocks', surfaces: ['layers'], modes: ['2d'], when: controlAvailable('parcelBlocksCheckbox'), run: callGlobal('countBlocks'),
            labelKey: 'sidebar.blocks.reformButton', fallbackLabel: '(Re)form Blocks', icon: 'fas fa-shapes' },
        { id: 'blocks.fromSelected', group: 'blocks', surfaces: ['layers'], modes: ['2d'],
            // An empty multi-selection has no parcel to grow a block from.
            when: ctx => controlAvailable('parcelBlocksCheckbox')(ctx) && !(ctx && ctx.selection && ctx.selection.active && ctx.selection.count === 0),
            run: callGlobal('animateFloodfillFromSelected'),
            labelKey: 'mapShell.commands.blockFromSelected', fallbackLabel: 'Detect block from the selected parcel', icon: 'fas fa-fill-drip' },
        control('showBlockListButton', { id: 'blocks.list', group: 'blocks', surfaces: ['layers'],
            labelKey: 'sidebar.blocks.showListButton', fallbackLabel: 'Show Block List', icon: 'fas fa-list' }),
        { id: 'blocks.clear', group: 'blocks', surfaces: ['settings'], modes: ['2d'], debugOnly: true, when: controlAvailable('parcelBlocksCheckbox'), run: callGlobal('clearBlocks'),
            labelKey: 'sidebar.blocks.clearButton', fallbackLabel: 'Clear Blocks From Local Storage', icon: 'fas fa-trash' },
        { id: 'stations.road', group: 'stations', surfaces: ['palette'], modes: ['2d'], when: ctx => stationContextAvailable('bus', ctx), run: callGlobal('startTransitStationPlacement', 'bus'),
            labelKey: 'panel.parcel.build.roadStation', fallbackLabel: 'Road station', icon: 'fas fa-bus' },
        { id: 'stations.track', group: 'stations', surfaces: ['palette'], modes: ['2d'], when: ctx => stationContextAvailable('track', ctx), run: callGlobal('chooseTrackStationType'),
            labelKey: 'panel.parcel.build.trackStation', fallbackLabel: 'Track station', icon: 'cb-icon-track' },
        { id: 'stations.cancel', group: 'stations', surfaces: ['palette'], modes: ['2d'], when: ctx => !!(ctx && ctx.global && typeof ctx.global.isTransitStationPlacementActive === 'function' && ctx.global.isTransitStationPlacementActive()), run: callGlobal('cancelTransitStationPlacement'),
            labelKey: 'sidebar.stations.cancel', fallbackLabel: 'Cancel placement', icon: 'fas fa-xmark' },
        control('detectExistingRoadsButton', { id: 'roads.detectExisting', group: 'roads', surfaces: ['layers'],
            labelKey: 'sidebar.roads.detectExisting', fallbackLabel: 'Detect roads using all sources', icon: 'fas fa-road',
            labelOverride: ctx => ctx?.global?.curatedRoadsAvailable?.()
                ? { labelKey: 'sidebar.roads.loadExisting', fallbackLabel: 'Load existing roads' } : null }),
        { id: 'roads.drawOsm', group: 'roads', surfaces: ['layers'], run: callGlobal('drawOSMRoads'),
            labelKey: 'sidebar.roads.drawOsm', fallbackLabel: 'Draw Roads from OSM', icon: 'fas fa-road' },
        { id: 'roads.detectOsm', group: 'roads', surfaces: ['layers'], run: callGlobal('detectRoadsFromOSM'),
            labelKey: 'sidebar.roads.detectOsm', fallbackLabel: 'Detect Roads from OSM', icon: 'fas fa-road' },
        { id: 'roads.drawGup', group: 'roads', surfaces: ['layers'], run: callGlobal('drawGUPRoads'),
            labelKey: 'sidebar.roads.drawGup', fallbackLabel: 'Draw Roads from GUP', icon: 'fas fa-road' },
        { id: 'roads.detectGup', group: 'roads', surfaces: ['layers'], run: callGlobal('detectRoadsFromGUP'),
            labelKey: 'sidebar.roads.detectGup', fallbackLabel: 'Detect Roads from GUP', icon: 'fas fa-road' },
        { id: 'roads.drawDgu', group: 'roads', surfaces: ['layers'], run: callGlobal('drawWFSRoadParcels'),
            labelKey: 'sidebar.roads.drawDgu', fallbackLabel: 'Draw roads from DGU', icon: 'fas fa-road' },
        { id: 'roads.detectDgu', group: 'roads', surfaces: ['layers'], run: callGlobal('detectRoadsFromWFS'),
            labelKey: 'sidebar.roads.detectDgu', fallbackLabel: 'Detect roads from DGU', icon: 'fas fa-road' },
        { id: 'roads.clear', group: 'roads', surfaces: ['settings'], debugOnly: true, run: callGlobal('clearDetectedRoads'),
            labelKey: 'sidebar.roads.clearButton', fallbackLabel: 'Clear Roads from Local Storage', icon: 'fas fa-trash' },
        control('applyGovernmentRoadPlanButton', { id: 'roads.applyGovernmentPlan', group: 'roads', surfaces: ['layers'],
            labelKey: 'sidebar.roads.applyGovPlan', fallbackLabel: 'Apply Government Road Plan', icon: 'fas fa-map-location-dot' }),
        control('analyzeAllRoadsButton', { id: 'roads.analyzeOsm', group: 'roads', surfaces: ['layers'],
            labelKey: 'sidebar.roads.analyzeOsm', fallbackLabel: 'Analyze Roads OSM', icon: 'fas fa-chart-line' }),
        control('areaMonitorDrawButton', { id: 'areaMonitor.draw', group: 'areaMonitor', surfaces: ['activity'],
            labelKey: 'mapShell.commands.areaMonitorDraw', fallbackLabel: 'Draw a monitored area', icon: 'fas fa-draw-polygon' }),
        control('areaMonitorFromPlanButton', { id: 'areaMonitor.fromPlan', group: 'areaMonitor', surfaces: ['activity'],
            labelKey: 'mapShell.commands.areaMonitorFromPlan', fallbackLabel: 'Draw a monitored area from the plan', icon: 'fas fa-draw-polygon' }),
        command({ id: 'areaMonitor.list', group: 'areaMonitor', surfaces: ['activity'], modes: ['2d', '3d', 'photo'],
            when: controlAvailable('activity-watched-areas-list'), run: revealControl('activity-watched-areas-list'),
            labelKey: 'sidebar.areaMonitor.listButton', fallbackLabel: 'List monitored areas', icon: 'fas fa-list' }),

        // ---- Proposals sheet ----
        { id: 'proposals.list', group: 'proposals', surfaces: ['proposals'], run: callGlobal('showAllProposalsModal'),
            labelKey: 'lists.title', fallbackLabel: 'Lists', icon: 'fas fa-list-ul' },
        control('shareAppliedProposalsButton', { id: 'proposals.plans', group: 'proposals', surfaces: ['proposals'],
            labelKey: 'lists.plans', fallbackLabel: 'Plans', icon: 'fas cb-icon-plan' }),
        control('designs-agreements-tab', { id: 'proposals.agreements', group: 'proposals', surfaces: ['proposals'],
            labelKey: 'sidebar.proposals.agreementsButton', fallbackLabel: 'Agreements', icon: 'fas cb-icon-agreement' }),

        // ---- Activity panel views; Settings > Advanced > Run simulation and the bar's New game ----
        { id: 'activity.events', group: 'activity', surfaces: ['activity'], run: callGlobal('openActivityPanel', { view: 'events' }),
            labelKey: 'gameDialogs.log.viewEvents', fallbackLabel: 'Events', icon: 'fas fa-wave-square' },
        { id: 'activity.actors', group: 'activity', surfaces: ['activity'], run: callGlobal('openActivityPanel', { view: 'actors' }),
            labelKey: 'gameDialogs.log.viewActors', fallbackLabel: 'Actors', icon: 'fas fa-robot' },
        { id: 'game.run', group: 'game', surfaces: ['settings'], run: callGlobal('runSimulation'),
            labelKey: 'mapShell.simulation.run', fallbackLabel: 'Run simulation', icon: 'fas fa-play' },
        { id: 'game.new', group: 'game', run: callGlobal('resetGameState', true),
            labelKey: 'sidebar.game.newGame', fallbackLabel: 'New game', icon: 'fas fa-rotate-left' },

        // ---- Settings > Diagnostics: the status log ----
        { id: 'settings.statusLog', group: 'settings', surfaces: ['settings'], run: callGlobal('openStatusLogDialog'),
            labelKey: 'hud.openStatusLog', fallbackLabel: 'Open status log', icon: 'fas fa-terminal' },

        // ---- Bets sheet (js/bets/bets-sheet.js): its rows are rendered on open, so the only registered
        // command is the way in, for the palette. ----
        { id: 'bets.open', group: 'bets', surfaces: ['palette'], run: callGlobal('openBetsSheet'),
            labelKey: 'mapShell.bets', fallbackLabel: 'Bets', icon: 'fas fa-coins' },

        // ---- Parcel actions (ui/parcel-menu.js), in menu order ----
        // The click stack's parcel section hosts the parcel panel, whose tabs (Measurements, Design,
        // Designs, Tools) and controls (Select multiple, Detect block, History) already
        // offer these; they stay in the palette only (surfaces: []).
        parcelCommand('propose', { surfaces: [], modes: ['2d'], labelKey: 'proposalDrafts.tabs.design', fallbackLabel: 'Design', icon: 'fas fa-pen-ruler' }),
        parcelCommand('selectMore', { surfaces: [], labelKey: 'parcelMenu.actions.selectMore', fallbackLabel: 'Select more', icon: 'fas fa-object-group' }),
        parcelCommand('details', { surfaces: [], labelKey: 'panel.parcel.tabMeasurements', fallbackLabel: 'Measurements', icon: 'fas fa-ruler-combined' }),
        parcelCommand('proposals', { surfaces: [], labelKey: 'panel.parcel.tabProposals', fallbackLabel: 'Designs', icon: 'fas cb-icon-design' }),
        parcelCommand('history', { surfaces: [], labelKey: 'parcelMenu.actions.history', fallbackLabel: 'History', icon: 'fas fa-clock-rotate-left' }),
        parcelCommand('tools', { surfaces: [], labelKey: 'parcelMenu.actions.tools', fallbackLabel: 'Tools', icon: 'fas fa-screwdriver-wrench' }),
        parcelCommand('detectBlock', { surfaces: [], modes: ['2d'], labelKey: 'parcelMenu.actions.detectBlock', fallbackLabel: 'Detect block', icon: 'fas fa-fill-drip' }),
        // What the panel does not offer: shown as the parcel section's buttons.
        parcelCommand('compare', { labelKey: 'parcelMenu.actions.compare', fallbackLabel: 'Compare designs', icon: 'fas fa-code-compare' }),
        parcelCommand('useAsSite', { surfaces: [], modes: ['2d'], labelKey: 'parcelMenu.actions.useAsSite', fallbackLabel: 'Custom site', icon: 'fas fa-draw-polygon' }),
        parcelCommand('street', { modes: ['2d'], labelKey: 'parcelMenu.actions.street', fallbackLabel: 'Street here', icon: 'fas fa-road' }),

        // ---- Ground menu (a click where there is no parcel), in menu order ----
        groundCommand('drawSite', { labelKey: 'groundMenu.actions.drawSite', fallbackLabel: 'Draw a parcel', icon: 'fas fa-draw-polygon' }),
        groundCommand('street', { labelKey: 'groundMenu.actions.street', fallbackLabel: 'Street here', icon: 'fas fa-road' }),
        groundCommand('road', { labelKey: 'panel.parcel.build.road', fallbackLabel: 'Road', icon: 'fas fa-road' }),
        groundCommand('track', { labelKey: 'panel.parcel.build.track', fallbackLabel: 'Track', icon: 'cb-icon-track' }),
        groundCommand('roadStation', { labelKey: 'panel.parcel.build.roadStation', fallbackLabel: 'Road station', icon: 'fas fa-bus' }),
        groundCommand('trackStation', { labelKey: 'panel.parcel.build.trackStation', fallbackLabel: 'Track station', icon: 'cb-icon-track' }),
        // ---- Selected road (the proposal card a road click opens; palette) ----
        roadCommand('crossSection', { labelKey: 'panel.road.crossSectionButton', fallbackLabel: 'Edit cross-section', icon: 'fas fa-road' }),
        // Draw an outline without first selecting a parcel.
        { id: 'site.draw', group: 'site', surfaces: [], modes: ['2d'], when: siteToolIdle,
            run: ctx => ctx.global.SiteTool.start(),
            labelKey: 'groundMenu.actions.drawSite', fallbackLabel: 'Draw a parcel', icon: 'fas fa-draw-polygon' },

        // ---- Selected parcels section in the click panel ----
        { id: 'selection.useAsSite', group: 'selection', surfaces: [], modes: ['2d'],
            when: ctx => selectionNonEmpty(ctx) && siteToolIdle(ctx),
            run: ctx => ctx.global.SiteTool.startFromSelection(),
            labelKey: 'parcelMenu.actions.useAsSite', fallbackLabel: 'Custom site', icon: 'fas fa-draw-polygon' },
        { id: 'selection.clear', group: 'selection', surfaces: ['parcel-selection'], when: selectionNonEmpty,
            run: ctx => ctx.global.multiParcelSelection.clearSelection(),
            labelKey: 'selectedParcels.actions.clear', fallbackLabel: 'Clear selection', icon: 'fas fa-eraser' },
        { id: 'selection.done', group: 'selection', surfaces: ['parcel-selection'], when: selectionActive,
            run: ctx => ctx.global.multiParcelSelection.finish(),
            labelKey: 'selectedParcels.actions.done', fallbackLabel: 'Done selecting', icon: 'fas fa-check' },
        growthCommand('selection.growth1', 1, { labelKey: 'growth.commands.add1', fallbackLabel: 'Growth +1 storey' }),
        growthCommand('selection.growth2', 2, { labelKey: 'growth.commands.add2', fallbackLabel: 'Growth +2 storeys' }),
        growthCommand('selection.growth3', 3, { labelKey: 'growth.commands.add3', fallbackLabel: 'Growth +3 storeys' }),
        growthCommand('selection.growthOther', null, { labelKey: 'growth.commands.other', fallbackLabel: 'Growth: other limit' }),

        // ---- Settings sheet ----
        control('economic-source-settings-button', { id: 'settings.economics', group: 'settings', surfaces: ['settings'], labelKey: 'economicSources.title', fallbackLabel: 'Valuation & costs', icon: 'fas fa-coins' }),
        control('settings-credits-button', { id: 'settings.credits', group: 'settings', surfaces: ['settings'], labelKey: 'mapCredits.title', fallbackLabel: 'Sources & software', icon: 'fas fa-book' }),
        control('settings-contact-button', { id: 'settings.contact', group: 'settings', surfaces: ['settings'], labelKey: 'sidebar.info.contactTitle', fallbackLabel: 'Contact', icon: 'fas fa-envelope' }),
        control('settings-about-button', { id: 'settings.about', group: 'settings', surfaces: ['settings'], labelKey: 'sidebar.info.aboutTitle', fallbackLabel: 'About', icon: 'fas fa-circle-info' }),
        control('app-update-check', { id: 'settings.checkUpdates', group: 'settings', surfaces: ['settings'],
            labelKey: 'appUpdates.check', fallbackLabel: 'Check for updates', icon: 'fas fa-arrows-rotate' }),
        control('parcel-source-notice-button', { id: 'settings.parcelSourceNotice', group: 'settings', surfaces: ['settings'],
            labelKey: 'parcelSourceNotice.title', fallbackLabel: 'Parcel source information', icon: 'fas fa-info-circle' }),
        control('parcel-source-settings-button', { id: 'settings.parcelSourceSettings', group: 'settings', surfaces: ['layers'], modes: ['2d'],
            labelKey: 'parcelSources.title', fallbackLabel: 'Choose a parcel source', icon: 'fas fa-database' }),
        control('building-source-settings-button', { id: 'settings.buildingSourceSettings', group: 'layers', surfaces: ['planning'], section: 'buildings',
            labelKey: 'buildingSources.listTitle', fallbackLabel: 'Building sources', icon: 'fas fa-building' }),
        // The city list and "Use my location" live in the search box (city chip, Cities group).
        { id: 'settings.city', group: 'settings', surfaces: [], run: callSearch('showCities'),
            labelKey: 'mapShell.commands.chooseCity', fallbackLabel: 'Choose a city', icon: 'fas fa-city' },
        { id: 'settings.detectCity', group: 'settings', surfaces: [], run: detectNearestCity,
            labelKey: 'sidebar.city.detectTooltip', fallbackLabel: 'Use my location to pick the closest city', icon: 'fas fa-crosshairs' },
        // The globe (js/ui/world-entry.js): choose a city, or explore a place without parcels.
        { id: 'world.open', group: 'settings', surfaces: [], run: ctx => ctx.clickSelector('.map-search__chip'),
            labelKey: 'mapShell.commands.worldView', fallbackLabel: 'World view', icon: 'fas fa-earth-europe' },
        control('tile-source-select', { id: 'settings.baseMap', group: 'settings', kind: 'input', surfaces: ['layers'], modes: ['2d'],
            labelKey: 'mapShell.commands.baseMap', fallbackLabel: 'Base map', icon: 'fas fa-map' }),
        control('wipeLocalDataButton', { id: 'settings.wipeLocalData', group: 'settings', surfaces: ['settings'],
            labelKey: 'settingsPanel.resetBrowserData', fallbackLabel: 'Reset browser data', icon: 'fas fa-skull-crossbones' }),
        control('debugModeCheckbox', { id: 'settings.debugMode', group: 'settings', kind: 'toggle', surfaces: ['settings'],
            labelKey: 'sidebar.info.debugToggle', fallbackLabel: 'Enable debug mode', icon: 'fas fa-bug' }),
        { id: 'settings.siteIntro', group: 'settings', surfaces: ['settings'],
            run: ctx => ctx.clickSelector('[data-site-intro-open]'),
            labelKey: 'modal.siteIntro.open', fallbackLabel: 'How Consensus Builder works', icon: 'fas fa-map' },
        // Appearance: the theme tokens (js/ui/theme.js), chosen in Settings or from the palette.
        control('theme-choice-system', { id: 'settings.theme.system', group: 'settings', surfaces: ['settings'],
            labelKey: 'mapShell.appearance.commandSystem', fallbackLabel: 'Theme follows the device', icon: 'fas fa-circle-half-stroke' }),
        control('theme-choice-light', { id: 'settings.theme.light', group: 'settings', surfaces: ['settings'],
            labelKey: 'mapShell.appearance.commandLight', fallbackLabel: 'Light theme', icon: 'fas fa-sun' }),
        control('theme-choice-dark', { id: 'settings.theme.dark', group: 'settings', surfaces: ['settings'],
            labelKey: 'mapShell.appearance.commandDark', fallbackLabel: 'Dark theme', icon: 'fas fa-moon' })
    ];

    const COMMANDS = Object.freeze(DEFINITIONS.map(command));
    const BY_ID = new Map(COMMANDS.map(entry => [entry.id, entry]));

    function listCommands() {
        return COMMANDS.slice();
    }

    function findCommand(id) {
        return BY_ID.get(id) || null;
    }

    // The sheet section each command group lives in. A city config that hides the section
    // (sidebar.disabledSections: Belgrade's blocks and roads, everything parcel-bound in the explore
    // city) takes its commands with it, including those that call a global rather than a control.
    const GROUP_SECTIONS = Object.freeze({
        parcels: 'parcels', blocks: 'blocks', stations: 'stations', roads: 'roads',
        proposals: 'proposals', game: 'game', areaMonitor: 'areaMonitor'
    });

    function sectionHiddenForCity(entry, ctx) {
        const section = entry.section || GROUP_SECTIONS[entry.group];
        if (!section || !ctx || typeof ctx.isSectionHidden !== 'function') return false;
        try {
            return !!ctx.isSectionHidden(section);
        } catch (_) {
            return false;
        }
    }

    // The per-dataset local-storage clears are `.btn-danger` in the Settings sheet, shown only in
    // debug mode (as in the sidebar). `debugOnly` keeps the palette and search in step with that:
    // without it they offered the clears that the sheet hides.
    function hiddenOutsideDebug(entry, ctx) {
        if (!entry.debugOnly) return false;
        if (!ctx || typeof ctx.isDebugMode !== 'function') return true;
        try {
            return !ctx.isDebugMode();
        } catch (_) {
            return true;
        }
    }

    // While a design is being edited the shell greys out Proposals, Bets, Activity, Settings, the
    // profile and the city search (js/ui/map-shell.js). The commands behind those controls are
    // unavailable too, so the palette is not a way around the lock. Layers and Measure stay.
    const EDIT_LOCKED_SURFACES = Object.freeze(['proposals', 'activity', 'settings']);
    const EDIT_LOCKED_GROUPS = Object.freeze(['proposals', 'activity', 'bets', 'game']);
    const EDIT_LOCKED_COMMANDS = Object.freeze(['parcels.locate', 'settings.city', 'settings.detectCity', 'world.open']);
    function lockedWhileEditing(entry, ctx) {
        if (!ctx || typeof ctx.isEditing !== 'function') return false;
        let editing = false;
        try { editing = !!ctx.isEditing(); } catch (_) { return false; }
        if (!editing) return false;
        return EDIT_LOCKED_COMMANDS.includes(entry.id)
            || EDIT_LOCKED_GROUPS.includes(entry.group)
            || entry.surfaces.some(surface => EDIT_LOCKED_SURFACES.includes(surface));
    }

    function isAvailable(entry, ctx) {
        if (typeof entry === 'string') entry = findCommand(entry);
        if (!entry) return false;
        if (!supportsMode(entry, ctx)) return false;
        if (lockedWhileEditing(entry, ctx)) return false;
        if (sectionHiddenForCity(entry, ctx)) return false;
        if (hiddenOutsideDebug(entry, ctx)) return false;
        try {
            return !!entry.when(ctx);
        } catch (error) {
            console.warn(`[UiCommands] when() failed for ${entry.id}`, error);
            return false;
        }
    }

    function commandsFor(surface, ctx) {
        return COMMANDS.filter(entry => entry.surfaces.includes(surface) && isAvailable(entry, ctx));
    }

    // The label a person sees: the translation when there is one, else the English fallback.
    // i18n.t returns the key itself when a translation is missing.
    function labelOf(entry, t, ctx) {
        const { labelKey, fallbackLabel } = entry.labelOverride?.(ctx) || entry;
        if (typeof t === 'function') {
            const translated = t(labelKey);
            if (typeof translated === 'string' && translated && translated !== labelKey) return translated;
        }
        return fallbackLabel;
    }

    const normalize = value => String(value || '')
        .toLocaleLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '');

    // Lower is better; null = no match. Label matches beat id matches, and earlier/whole-word
    // matches beat ones buried in the middle of a word.
    // Lower is better. A word of the command's group ("lay" → Layers) beats a mid-word hit in a
    // label ("Play"), so typing a sheet's name lists that sheet's commands first.
    function matchRank(label, id, query, group = '') {
        const startsAWord = text => text.split(/[^\p{L}\p{N}]+/u).some(word => word.startsWith(query));
        if (label === query) return 0;
        if (label.startsWith(query)) return 1;
        if (startsAWord(label)) return 2;
        if (group && startsAWord(group)) return 3;
        if (label.includes(query)) return 4;
        if (id.includes(query)) return 5;
        return null;
    }

    // Why an unavailable command is unavailable, as a reason key (commandPalette.reason.<key>), or
    // null when the registry cannot say. Only control-backed commands know: the ctx reports why
    // their control is off (3D lock, a busy section, hidden for this city, plain disabled).
    function unavailableReason(entry, ctx) {
        if (sectionHiddenForCity(entry, ctx)) return 'hiddenForCity';
        if (hiddenOutsideDebug(entry, ctx)) return 'debugOnly';
        if (!entry.control || !ctx || typeof ctx.controlUnavailableReason !== 'function') return null;
        try {
            return ctx.controlUnavailableReason(entry.control) || null;
        } catch (_) {
            return null;
        }
    }

    // Every palette command matching the query, best first, available or not:
    // [{ entry, label, rank, available, reason }]. The palette shows the unavailable ones greyed.
    function rankCommands(query, ctx, t) {
        const needle = normalize(query).trim();
        const scored = COMMANDS.filter(entry => entry.surfaces.includes('palette') && supportsMode(entry, ctx)).map(entry => {
            const label = labelOf(entry, t, ctx);
            const groupKey = `commandPalette.groups.${entry.group}`;
            const translated = typeof t === 'function' ? t(groupKey, entry.group) : null;
            const groupLabel = translated && translated !== groupKey ? translated : '';
            const rank = needle ? matchRank(normalize(label), normalize(entry.id), needle, normalize(`${entry.group} ${groupLabel}`)) : 0;
            if (rank === null) return null;
            const available = isAvailable(entry, ctx);
            return { entry, label, rank, available, reason: available ? null : unavailableReason(entry, ctx) };
        }).filter(Boolean);
        scored.sort((a, b) => (a.rank - b.rank) || a.label.localeCompare(b.label));
        return scored;
    }

    function searchCommands(query, ctx, t) {
        return rankCommands(query, ctx, t).filter(item => item.available).map(item => item.entry);
    }

    function actionLabel(label, on, t) {
        if (typeof on !== 'boolean') return label;
        const key = `commandPalette.actions.${on ? 'turnOff' : 'turnOn'}`;
        const translated = t?.(key);
        return `${translated && translated !== key ? translated : on ? 'Turn off' : 'Turn on'} · ${label}`;
    }

    // The ctx the browser passes to when()/run(). Everything DOM-shaped goes through here, so a
    // test can hand the registry a fake instead.
    // `extra.parcel` pins the parcel the commands act on (the parcel menu passes its own).
    function createBrowserContext(win, extra = {}) {
        const doc = win.document;
        const element = id => doc.getElementById(id);
        // Hidden by the city config (inline display:none on the control or a section around it) or
        // by the feature flags — not merely inside a closed sheet. A control that hides itself with
        // the hidden attribute (Clear measurements with nothing measured) is not shown either; an
        // ancestor's hidden (a tab panel not selected) does not count, like a closed sheet.
        const hiddenByConfig = el => {
            if (el && el.hidden === true) return true;
            for (let node = el; node && node !== doc.body; node = node.parentElement) {
                if (node.classList && node.classList.contains('map-sheet')) return false;
                if (node.style && node.style.display === 'none') return true;
                if (node.getAttribute && node.getAttribute('data-feature-hidden') === 'true') return true;
            }
            return false;
        };
        const shell = () => win.MapShell;
        const controlSupportsMode = el => {
            const mode = modeOf(ctx);
            if (!mode) return true;
            for (let node = el; node && node !== doc.body; node = node.parentElement) {
                const declared = node.getAttribute && node.getAttribute('data-map-modes');
                if (declared === null || declared === undefined) continue;
                const allowed = declared.trim().split(/\s+/).map(normalizeMode).filter(Boolean);
                if (!allowed.includes(mode) && !(mode === 'model' && allowed.includes('model'))) return false;
            }
            return true;
        };
        const ctx = {
            global: win,
            document: doc,
            get mode() {
                return Object.prototype.hasOwnProperty.call(extra, 'mode') ? normalizeMode(extra.mode) : modeOf({ global: win });
            },
            isDebugMode() {
                return !!(doc.body && doc.body.classList.contains('debug-mode'));
            },
            isControlAvailable(id) {
                const el = element(id);
                return !!el && !el.disabled && !hiddenByConfig(el) && controlSupportsMode(el);
            },
            isControlSupportedInMode(id) {
                const el = element(id);
                return !el || controlSupportsMode(el);
            },
            // Every wrapper of the section hidden by the city config (applySidebarConfiguration).
            isSectionHidden(section) {
                const wrappers = Array.from(doc.querySelectorAll(`[data-section="${section}"]`));
                return wrappers.length > 0 && wrappers.every(wrapper => wrapper.style.display === 'none');
            },
            controlUnavailableReason(id) {
                const el = element(id);
                if (!el) return 'missing';
                if (!controlSupportsMode(el)) return modeOf(ctx) === 'model' ? 'disabledIn3D' : 'disabled';
                if (hiddenByConfig(el)) {
                    // A section the city config hid (or a feature flag) vs a control that is
                    // simply not shown right now (e.g. Clear Measurements with nothing measured).
                    const byCity = el.closest('[data-feature-hidden="true"]')
                        || Array.from(doc.querySelectorAll('[data-section]'))
                            .some(section => section.style.display === 'none' && section.contains(el));
                    return byCity ? 'hiddenForCity' : 'disabled';
                }
                if (!el.disabled) return null;
                if (el.hasAttribute('data-three-disabled')) return 'disabledIn3D';
                if (el.hasAttribute('data-busy-prev-disabled')) return 'busy';
                return 'disabled';
            },
            isEditing: () => !!(shell() && typeof shell().isEditing === 'function' && shell().isEditing()),
            clickControl(id) {
                const el = element(id);
                if (!el) throw new Error(`UiCommands: control #${id} is missing`);
                el.click();
            },
            clickSelector(selector) {
                const el = doc.querySelector(selector);
                if (!el) throw new Error(`UiCommands: nothing matches ${selector}`);
                el.click();
            },
            revealControl(id) {
                if (!shell() || typeof shell().revealControl !== 'function') {
                    throw new Error('UiCommands: MapShell.revealControl is not available');
                }
                shell().revealControl(id);
            }
        };
        // Read when a when()/run() asks, so a context made once stays current.
        Object.defineProperty(ctx, 'parcel', {
            enumerable: true,
            get: () => ('parcel' in extra ? extra.parcel
                : (win.ParcelMenu && typeof win.ParcelMenu.contextFacts === 'function' ? win.ParcelMenu.contextFacts() : null))
        });
        Object.defineProperty(ctx, 'ground', {
            enumerable: true,
            get: () => ('ground' in extra ? extra.ground
                : (win.GroundMenu && typeof win.GroundMenu.contextFacts === 'function' ? win.GroundMenu.contextFacts() : null))
        });
        Object.defineProperty(ctx, 'road', {
            enumerable: true,
            get: () => ('road' in extra ? extra.road
                : (win.RoadActions && typeof win.RoadActions.contextFacts === 'function' ? win.RoadActions.contextFacts() : null))
        });
        Object.defineProperty(ctx, 'selection', {
            enumerable: true,
            get: () => {
                const multi = win.multiParcelSelection;
                if (!multi) return null;
                return { active: !!multi.isActive, count: multi.selectedParcels ? multi.selectedParcels.size : 0 };
            }
        });
        return ctx;
    }

    function runCommand(id, ctx) {
        const entry = findCommand(id);
        if (!entry) throw new Error(`UiCommands: unknown command ${id}`);
        if (!isAvailable(entry, ctx)) return false;
        return entry.run(ctx);
    }

    return {
        SURFACES,
        GROUP_SECTIONS,
        REHOUSED_CONTROL_IDS,
        listCommands,
        findCommand,
        supportsMode,
        isAvailable,
        commandsFor,
        searchCommands,
        actionLabel,
        rankCommands,
        labelOf,
        runCommand,
        createBrowserContext
    };
});
