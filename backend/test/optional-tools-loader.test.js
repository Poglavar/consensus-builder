import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../../frontend/js/optional-tools-loader.js', import.meta.url), 'utf8');
const indexSource = readFileSync(new URL('../../frontend/index.html', import.meta.url), 'utf8');
const BusyControl = createRequire(import.meta.url)('../../frontend/js/ui/busy-control.js');
const INLINE_OPTIONAL_FUNCTIONS = [
    'toggleOSMRoadLines', 'toggleGUPRoadLines', 'toggleWFSPolygons',
    'detectExistingRoads', 'drawOSMRoads', 'detectRoadsFromOSM', 'drawGUPRoads',
    'detectRoadsFromGUP', 'drawWFSRoadParcels', 'detectRoadsFromWFS', 'clearDetectedRoads',
    'analyzeAllOSMRoadSegmentsInView', 'toggleRoadAnalysisVisibility', 'showRoadAnalysisPanel',
    'hideRoadAnalysisPanel', 'focusOnRoadAnalysis', 'clearRoadAnalysisVisualization',
    'hideOSMRoadSegmentListPopup'
];
const NO_LOAD_CLEANUPS = new Set([
    'hideRoadAnalysisPanel', 'clearRoadAnalysisVisualization', 'hideOSMRoadSegmentListPopup'
]);

async function flushMicrotasks() {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

function harness() {
    const scripts = [];
    const preloads = [];
    const statuses = [];
    const errors = [];
    const sandbox = {
        BusyControl,
        Promise,
        Set,
        Map,
        Error,
        WeakSet,
        appendBuildToken: path => `${path}?build=test-token`,
        console: { error: (...args) => errors.push(args) },
        i18n: { t: key => key === 'optionalTools.loadFailed' ? 'Localized load failure' : key },
        updateStatus: message => statuses.push(message),
        document: {
            head: { appendChild: asset => (asset.rel === 'preload' ? preloads : scripts).push(asset) },
            createElement: () => ({})
        }
    };
    sandbox.window = sandbox;
    vm.runInNewContext(source, sandbox, { filename: 'optional-tools-loader.js' });
    return {
        window: sandbox,
        scripts,
        preloads,
        statuses,
        errors,
        succeed(script, install = () => {}) {
            install(sandbox);
            script.onload();
        },
        fail(script) { script.onerror(); }
    };
}

describe('optional tools loader', () => {
    it('shares measurements between Money, Stats and Compare, even when the dialog needs a retry', async () => {
        const h = harness();
        for (const asset of ['plan-measurements', 'plan-stats', 'plan-money']) {
            expect(indexSource).not.toContain(`js/proposals/${asset}.js`);
        }
        const money = h.window.ensureOptionalTool('agreementMoney');
        const stats = h.window.showPlanStatsModal({ title: 'Garden' });
        const compare = h.window.comparePlanStats(['A', 'B']);
        expect(h.preloads).toEqual([
            { rel: 'preload', as: 'script', href: 'js/proposals/plan-money.js?build=test-token' },
            { rel: 'preload', as: 'script', href: 'js/proposals/plan-stats.js?build=test-token' }
        ]);
        expect(h.scripts.map(s => s.src)).toEqual(['js/proposals/plan-measurements.js?build=test-token']);
        h.succeed(h.scripts[0]);
        await flushMicrotasks();
        expect(h.scripts.slice(1).map(s => s.src)).toEqual([
            'js/proposals/plan-money.js?build=test-token', 'js/proposals/plan-stats.js?build=test-token'
        ]);
        h.succeed(h.scripts[1]); h.fail(h.scripts[2]);
        await money;
        await expect(stats).rejects.toThrow('plan-stats.js');
        await expect(compare).rejects.toThrow('plan-stats.js');
        expect(h.statuses).toEqual(['Localized load failure']);
        const retry = h.window.comparePlanStats(['A', 'B'], { subject: 'designs' });
        await flushMicrotasks();
        expect(h.scripts[3].src).toBe('js/proposals/plan-stats.js?build=test-token');
        expect(h.preloads).toHaveLength(2);
        h.succeed(h.scripts[3], win => { win.comparePlanStats = (items, opts) => [items, opts.subject]; });
        await expect(retry).resolves.toEqual([['A', 'B'], 'designs']);
        expect(h.scripts).toHaveLength(4);
    });

    it('keeps map editors off startup and waits for playground styles before installing the UI', async () => {
        for (const asset of ['js/urban-blocks-propose.js', 'js/urban-blocks-playground.js',
            'css/urban-blocks-playground.css', 'js/corridor-editor.js']) expect(indexSource).not.toContain(asset);
        const h = harness();
        const trigger = { classList: { toggle() {} }, setAttribute() {}, removeAttribute() {} };
        const opened = [];
        const show = id => h.window.openOptionalMapTool('urbanBlocksPlayground', trigger, () => opened.push(id));
        const first = show('first');
        const last = show('last');
        expect(BusyControl.isBusy(trigger)).toBe(true);
        expect(h.scripts.map(s => s.src || s.href)).toEqual([
            'js/urban-blocks-propose.js?build=test-token', 'css/urban-blocks-playground.css?build=test-token'
        ]);
        h.succeed(h.scripts[0]);
        await flushMicrotasks();
        expect(h.scripts).toHaveLength(2);
        h.succeed(h.scripts[1]);
        await flushMicrotasks();
        expect(h.scripts[2].src).toBe('js/urban-blocks-playground.js?build=test-token');
        h.succeed(h.scripts[2]);
        await Promise.all([first, last]);
        expect(opened).toEqual(['last']);
        expect(BusyControl.isBusy(trigger)).toBe(false);
    });

    it('retries a failed corridor download and ignores a late open after a city or mode change', async () => {
        const h = harness();
        let city = 'first';
        h.window.CityConfigManager = { getCurrentCityId: () => city };
        const show = () => h.window.openOptionalMapTool('corridorEditor', null, () => true);
        const failed = show();
        expect(h.scripts[0].src).toBe('js/corridor-editor.js?build=test-token');
        h.fail(h.scripts[0]);
        await expect(failed).rejects.toThrow('js/corridor-editor.js');
        expect(h.statuses).toEqual(['Localized load failure']);
        const retry = show();
        city = 'second';
        h.succeed(h.scripts[1]);
        await expect(retry).resolves.toBe(false);
        const next = show();
        h.window.__mapModeState = { desired: '3d' };
        await expect(next).resolves.toBe(false);
        await expect(show()).resolves.toBe(true);
        expect(h.scripts).toHaveLength(2);
    });

    it('loads apartment funding and cleans up the map without fetching either agreement UI', async () => {
        const h = harness();
        const panel = h.window.AgreementPanel;
        expect(panel.isOpen()).toBe(false);
        expect(panel.current()).toBeNull();
        panel.release({});
        panel.close();
        expect(h.scripts).toHaveLength(0);
        const funding = panel.loadFundingScripts();
        const progress = h.window.ensureOptionalTool('fundingProgress');
        expect(h.scripts.map(s => s.src)).toEqual(['js/solana/pledge-client.js?build=test-token']);
        h.succeed(h.scripts[0]);
        await flushMicrotasks();
        expect(h.scripts.slice(1).map(s => s.src)).toEqual([
            'js/apartment-round.js?build=test-token', 'js/solana/funding-progress.js?build=test-token'
        ]);
        h.succeed(h.scripts[1]); h.succeed(h.scripts[2]);
        await flushMicrotasks();
        expect(h.scripts[3].src).toBe('js/agreement-boost.js?build=test-token');
        h.succeed(h.scripts[3]);
        await Promise.all([funding, progress]);
        expect(h.scripts).toHaveLength(4);
    });

    it('retries a failed editor stylesheet before installing the editor and shares the request with other opens', async () => {
        const h = harness();
        h.window.__CSS_ASSETS = { 'css/agreement-dialog.css': 'css/agreement-dialog.hash.css' };
        const failed = h.window.AgreementDialog.open();
        expect(h.scripts[0].src).toBe('js/agreement-presentation.js?build=test-token');
        expect(h.scripts[1].href).toBe('css/agreement-dialog.hash.css');
        h.succeed(h.scripts[0]); h.fail(h.scripts[1]);
        await expect(failed).rejects.toThrow('css/agreement-dialog.css');
        expect(h.scripts).toHaveLength(2);
        const first = h.window.AgreementDialog.open({ plan: 'A' });
        const second = h.window.AgreementDialog.open({ plan: 'B' });
        expect(h.scripts[2].href).toBe('css/agreement-dialog.hash.css');
        h.succeed(h.scripts[2]);
        await flushMicrotasks();
        expect(h.scripts[3].src).toBe('js/agreement-dialog.js?build=test-token');
        h.succeed(h.scripts[3], win => { win.AgreementDialog = { open: options => options.plan }; });
        await expect(Promise.all([first, second])).resolves.toEqual(['A', 'B']);
        expect(h.scripts).toHaveLength(4);
    });

    it('keeps a dismissed agreement closed while its script finishes loading', async () => {
        const h = harness();
        const open = h.window.AgreementPanel.open('draft-id');
        h.window.AgreementPanel.close();
        h.succeed(h.scripts[0]);
        await flushMicrotasks();
        expect(h.scripts[1].src).toBe('js/agreement-panel.js?build=test-token');
        h.succeed(h.scripts[1], win => { win.AgreementPanel = { open: () => { throw new Error('late open'); } }; });
        await expect(open).resolves.toBeNull();
    });

    it('forwards every active inline road tool after cold startup, keeping cleanup calls lazy', async () => {
        const inlineNames = [...indexSource.matchAll(/\bon(?:click|change)="\s*([A-Za-z_$][\w$]*)\s*\(/g)]
            .map(([, name]) => name);
        for (const name of INLINE_OPTIONAL_FUNCTIONS) expect(inlineNames, `${name} inline handler`).toContain(name);

        const h = harness();
        const initial = new Map(INLINE_OPTIONAL_FUNCTIONS.map(name => [name, h.window[name]() ]));
        for (const name of NO_LOAD_CLEANUPS) expect(initial.get(name), `${name} before module load`).toBeUndefined();
        for (const name of INLINE_OPTIONAL_FUNCTIONS.filter(name => !NO_LOAD_CLEANUPS.has(name))) {
            expect(initial.get(name), `${name} must defer its implementation until load`).toBeInstanceOf(Promise);
        }

        // Road detection reads OSM roads through its source module, which loads first, then the coverage rule.
        expect(h.scripts.map(script => script.src)).toEqual([
            'js/osm-roads-source.js?build=test-token',
            'js/road-analysis.js?build=test-token'
        ]);
        const calls = [];
        const installGroup = names => win => names.forEach(name => {
            win[name] = (...args) => { calls.push([name, args]); return name; };
        });
        h.succeed(h.scripts[0], () => {});
        await flushMicrotasks();
        expect(h.scripts[2].src).toBe('js/osm-road-coverage.js?build=test-token');
        h.succeed(h.scripts[2], () => {});
        await flushMicrotasks();
        expect(h.scripts[3].src).toBe('js/road-detection.js?build=test-token');
        h.succeed(h.scripts[3], installGroup(INLINE_OPTIONAL_FUNCTIONS.filter(name =>
            !NO_LOAD_CLEANUPS.has(name) && !['analyzeAllOSMRoadSegmentsInView', 'toggleRoadAnalysisVisibility',
                'showRoadAnalysisPanel', 'focusOnRoadAnalysis'].includes(name))));
        h.succeed(h.scripts[1], installGroup(['analyzeAllOSMRoadSegmentsInView', 'toggleRoadAnalysisVisibility',
            'showRoadAnalysisPanel', 'hideRoadAnalysisPanel', 'focusOnRoadAnalysis',
            'clearRoadAnalysisVisualization', 'hideOSMRoadSegmentListPopup']));

        const activeNames = INLINE_OPTIONAL_FUNCTIONS.filter(name => !NO_LOAD_CLEANUPS.has(name));
        await expect(Promise.all(activeNames.map(name => initial.get(name))))
            .resolves.toEqual(activeNames);
        expect(calls.map(([name]) => name).sort()).toEqual(activeNames.slice().sort());
        for (const name of NO_LOAD_CLEANUPS) expect(h.window[name]()).toBe(name);
    });

    it('coalesces first calls and forwards their receiver and arguments to the editor', async () => {
        const h = harness(); const receiver = { id: 'caller' };
        const first = h.window.openSingleBuildingForParcels.call(receiver, { parcelIds: ['a'] });
        const second = h.window.createSingleBuildingFromUpload.call(receiver, { parcelIds: ['b'] });
        expect(h.scripts.map(script => script.src)).toEqual(['js/single-building.js?build=test-token']);
        const calls = [];
        h.succeed(h.scripts[0], win => {
            win.openSingleBuildingForParcels = function (value) { calls.push([this, 'open', value]); return 'opened'; };
            win.createSingleBuildingFromUpload = function (value) { calls.push([this, 'create', value]); return 'created'; };
        });
        await expect(first).resolves.toBe('opened'); await expect(second).resolves.toBe('created');
        expect(calls).toEqual([[receiver, 'open', { parcelIds: ['a'] }], [receiver, 'create', { parcelIds: ['b'] }]]);
    });

    it('loads the common placement geometry eagerly and loads each editor only once', async () => {
        expect(indexSource.indexOf("'js/single-building-geometry.js'")).toBeLessThan(indexSource.indexOf("'js/on-map-placement.js'"));
        const h = harness();
        const single = h.window.openSingleBuildingForParcels({ parcelIds: ['s'] });
        const row = h.window.openRowHouseForParcels({ parcelIds: ['r'] });
        expect(h.scripts.map(script => script.src)).toEqual(['js/single-building.js?build=test-token', 'js/row-house.js?build=test-token']);
        h.succeed(h.scripts[0], win => { win.openSingleBuildingForParcels = () => 'single'; });
        h.succeed(h.scripts[1], win => { win.openRowHouseForParcels = () => 'row'; });
        await expect(single).resolves.toBe('single'); await expect(row).resolves.toBe('row');
        expect(h.scripts).toHaveLength(2);
    });

    it('loads the synchronous building creation pipeline before opening BuildingUpload', async () => {
        const h = harness(); const created = { id: 'created' };
        const open = h.window.BuildingUpload.open({ file: 'upload.geojson' });
        expect(h.scripts[0].src).toBe('js/single-building.js?build=test-token');
        expect(h.window.BuildingUpload.close()).toBeUndefined();
        h.succeed(h.scripts[0], win => { win.createSingleBuildingFromUpload = () => created; });
        await flushMicrotasks();
        expect(h.scripts[1].src).toBe('js/building-model-geometry.js?build=test-token');
        h.succeed(h.scripts[1]);
        await flushMicrotasks();
        expect(h.scripts[2].src).toBe('js/building-upload.js?build=test-token');
        h.succeed(h.scripts[2], win => { win.BuildingUpload = {
            open: () => win.createSingleBuildingFromUpload(), close: () => 'closed'
        }; });
        await expect(open).resolves.toBe(created);
        expect(h.window.BuildingUpload.close()).toBe('closed');
    });

    it.each([
        ['openSingleBuildingForParcels', 'js/single-building.js'],
        ['openFreeformGeoJSONBuildings', 'js/single-building.js'],
        ['openRowHouseForParcels', 'js/row-house.js'],
        ['openParcelBasedForParcels', 'js/parcel-based.js']
    ])('does not open %s after the map mode changes during loading', async (name, editorScript) => {
        const h = harness(); const calls = [];
        h.window.__mapModeState = { mode: '2d' };
        const pending = h.window[name](); h.window.__mapModeState = { mode: '3d' };
        expect(h.scripts[0].src).toBe(`${editorScript}?build=test-token`);
        h.succeed(h.scripts[0], win => { win[name] = () => { calls.push(name); return 'opened'; }; });
        await expect(pending).resolves.toBe(false); expect(calls).toEqual([]);
        expect(h.window[name]()).toBe('opened'); expect(calls).toEqual([name]);
    });

    it('does not load row-house or parcel-based tools just to close their modals', () => {
        const h = harness();
        expect(h.window.closeRowHouseModal()).toBeUndefined();
        expect(h.window.closeParcelBasedModal()).toBeUndefined();
        expect(h.scripts).toHaveLength(0);
    });

    it('retries a failed script without caching a rejected promise', async () => {
        const h = harness();
        const failed = h.window.analyzeAllOSMRoadSegmentsInView();
        expect(h.scripts).toHaveLength(1);
        h.fail(h.scripts[0]);
        await expect(failed).rejects.toThrow('Could not load optional tool: js/road-analysis.js');

        const retried = h.window.analyzeAllOSMRoadSegmentsInView();
        expect(h.scripts).toHaveLength(2);
        const result = { ok: true };
        h.succeed(h.scripts[1], win => {
            win.analyzeAllOSMRoadSegmentsInView = () => result;
        });
        await expect(retried).resolves.toBe(result);
    });

    it('reports ignored facade failures while preserving rejection and retry behavior', async () => {
        const h = harness();
        const first = h.window.analyzeAllOSMRoadSegmentsInView();
        h.window.analyzeAllOSMRoadSegmentsInView(); // emulate an inline handler that ignores its return value
        h.fail(h.scripts[0]);
        await flushMicrotasks();

        expect(h.errors).toHaveLength(1);
        expect(h.statuses).toEqual(['Localized load failure']);
        await expect(first).rejects.toThrow('Could not load optional tool: js/road-analysis.js');

        const retried = h.window.analyzeAllOSMRoadSegmentsInView();
        expect(h.scripts).toHaveLength(2);
        h.succeed(h.scripts[1], win => {
            win.analyzeAllOSMRoadSegmentsInView = () => 'ready';
        });
        await expect(retried).resolves.toBe('ready');
    });

    it('reports BuildingUpload open failures without hiding their rejection', async () => {
        const h = harness();
        const open = h.window.BuildingUpload.open({ file: 'x' });
        h.succeed(h.scripts[0], win => { win.createSingleBuildingFromUpload = () => ({ id: 'created' }); });
        await flushMicrotasks();
        h.succeed(h.scripts[1]);
        await flushMicrotasks();
        h.fail(h.scripts[2]);
        await flushMicrotasks();
        expect(h.errors).toHaveLength(1);
        expect(h.statuses).toEqual(['Localized load failure']);
        await expect(open).rejects.toThrow('Could not load optional tool: js/building-upload.js');
    });

    it('does not open BuildingUpload after the map mode changes during loading', async () => {
        const h = harness();
        const calls = [];
        h.window.__mapModeState = { mode: '2d' };
        const pending = h.window.BuildingUpload.open({ file: 'upload.glb' });
        h.window.__mapModeState = { mode: '3d' };

        h.succeed(h.scripts[0], win => { win.createSingleBuildingFromUpload = () => ({ id: 'created' }); });
        await flushMicrotasks();
        h.succeed(h.scripts[1]);
        await flushMicrotasks();
        h.succeed(h.scripts[2], win => {
            win.BuildingUpload = {
                open: () => { calls.push('open'); return 'opened'; },
                close: () => 'closed'
            };
        });

        await expect(pending).resolves.toBe(false);
        expect(calls).toEqual([]);
        expect(h.window.BuildingUpload.open()).toBe('opened');
        expect(calls).toEqual(['open']);
    });

    it('does not load road analysis just to close a panel that was never opened', () => {
        const h = harness();
        expect(h.window.hideRoadAnalysisPanel()).toBeUndefined();
        expect(h.window.clearRoadAnalysisVisualization()).toBeUndefined();
        expect(h.scripts).toHaveLength(0);
    });
});
