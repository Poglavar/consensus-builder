// Panning must not re-ask for data already known: the viewport grid and answer cache shared by the
// planning and designs feeds (planning/scene.js), the per-record bounds memo of the sidebar count
// (proposals/counts.js), curated road ids keyed by repository grid cells (parcels/ground-service.js),
// the batched road registry write (road-parcels.js) and the building fetch that skips covered views
// (map-core.js, parcels/controller.js).
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { parse } from '@babel/parser';

const require = createRequire(import.meta.url);
const scene = require('../../frontend/js/planning/scene.js');
const failedCellGrid = require('../../frontend/js/planning/failed-cells.js');
const counts = require('../../frontend/js/proposals/counts.js');
const Cid = require('../../frontend/js/cid.js');
const { createCadastralParcelRepository } = require('../../frontend/js/parcels/ground-service.js');
const read = rel => readFileSync(new URL(rel, import.meta.url), 'utf8');

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

describe('viewport cells', () => {
    it('snaps a view outward to whole cells sized to the view', () => {
        const view = [15.97500, 45.80300, 15.98260, 45.80600];
        const size = scene.viewportCellSize(view);
        expect(size).toBe(0.001);
        const snapped = scene.snapBbox(view, size);
        expect(snapped).toEqual([15.975, 45.803, 15.983, 45.806]);
        expect(scene.bboxContains(snapped, view)).toBe(true);
        // A box on the grid snaps to itself; snapping is idempotent.
        expect(scene.snapBbox(snapped, size)).toEqual(snapped);
        // A wide view gets cells a power of two of the base unit, about eight across it.
        expect(scene.viewportCellSize([15.9, 45.7, 16.1, 45.9])).toBe(0.032);
        expect(scene.snapBbox([15.9, 45.7, 16.1, 45.9])).toEqual([15.872, 45.696, 16.128, 45.92]);
        expect(scene.snapBbox([16, 45, 16, 45], 0.001)).toEqual([16, 45, 16.001, 45.001]);
        expect(() => scene.snapBbox([16, 45, null, 46])).toThrow(TypeError);
    });

    it('a small pan stays inside the snapped area of the view it left', () => {
        const view = [15.97611, 45.80381, 15.98147, 45.80519];
        const snapped = scene.snapBbox(view);
        const shift = 0.0006;
        const panned = [view[0] + shift, view[1], view[2] + shift, view[3]];
        expect(scene.bboxContains(snapped, view)).toBe(true);
        expect(scene.bboxContains(scene.snapBbox(panned), panned)).toBe(true);
    });

    it('measures area as the API does', () => {
        // 0.01 x 0.01 degrees at the equator: 1.1132 km x 1.1057 km
        expect(scene.bboxAreaKm2([0, -0.005, 0.01, 0.005])).toBeCloseTo(1.1132 * 1.1057, 4);
        expect(Number.isNaN(scene.bboxAreaKm2(null))).toBe(true);
    });
});

describe('viewport answer cache', () => {
    it('answers any view inside a stored area, and only fresh ones', async () => {
        let time = 0;
        const cache = scene.createViewportCache({ limit: 4, maxAgeMs: 1000, now: () => time });
        await cache.load('s', [0, 0, 1, 1], async () => 'whole');
        expect(cache.find('s', [0.2, 0.2, 0.8, 0.8]).value).toBe('whole');
        expect(cache.find('s', [0.5, 0.5, 1.5, 1])).toBeNull();
        expect(cache.find('other', [0.2, 0.2, 0.8, 0.8])).toBeNull();
        time = 1000;
        expect(cache.find('s', [0.2, 0.2, 0.8, 0.8])).toBeNull();
        expect(cache.size).toBe(0);
    });

    it('evicts the least recently used area beyond its limit', async () => {
        const cache = scene.createViewportCache({ limit: 2 });
        await cache.load('s', [0, 0, 1, 1], async () => 'a');
        await cache.load('s', [1, 0, 2, 1], async () => 'b');
        cache.find('s', [0, 0, 1, 1]); // a is now the most recent
        await cache.load('s', [2, 0, 3, 1], async () => 'c');
        expect(cache.find('s', [1, 0, 2, 1])).toBeNull();
        expect(cache.find('s', [0, 0, 1, 1]).value).toBe('a');
        expect(cache.find('s', [2, 0, 3, 1]).value).toBe('c');
    });

    it('shares one request per area, stores nothing on failure and cancels only unwanted requests', async () => {
        const cache = scene.createViewportCache();
        const reply = deferred();
        const loader = vi.fn(() => reply.promise);
        const first = cache.load('s', [0, 0, 1, 1], loader);
        const joined = cache.load('s', [0, 0, 1, 1], loader);
        expect(loader).toHaveBeenCalledTimes(1);
        reply.resolve('x');
        expect((await first).value).toBe('x');
        expect(await joined).toBe(await first);
        expect(cache.load('s', [0, 0, 1, 1], loader)).resolves.toMatchObject({ value: 'x' });
        expect(loader).toHaveBeenCalledTimes(1);

        await expect(cache.load('s', [5, 5, 6, 6], async () => { throw new Error('down'); })).rejects.toThrow('down');
        expect(cache.find('s', [5, 5, 6, 6])).toBeNull();

        const signals = {};
        const hold = key => signal => { signals[key] = signal; return new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))); };
        const kept = cache.load('s', [7, 7, 8, 8], hold('kept'));
        const dropped = cache.load('s', [9, 9, 10, 10], hold('dropped'));
        cache.abortExcept([cache.keyOf('s', [7, 7, 8, 8])]);
        await expect(dropped).rejects.toMatchObject({ name: 'AbortError' });
        expect(signals.kept.aborted).toBe(false);
        cache.clear();
        await expect(kept).rejects.toMatchObject({ name: 'AbortError' });
        expect(cache.size).toBe(0);
    });
});

describe('planning cells', () => {
    it('covers a view with whole grid cells, nearest its centre first', () => {
        const view = [15.97611, 45.80381, 15.98147, 45.80519];
        const cells = scene.viewCells(view, [45.8045, 15.9788]);
        const size = scene.PLANNING_CELL_DEGREES;
        expect(cells.length).toBe(3 * 2);
        for (const cell of cells) {
            expect(cell.bbox[2] - cell.bbox[0]).toBeCloseTo(size, 9);
            expect(scene.bboxIntersects(cell.bbox, view)).toBe(true);
        }
        expect(cells[0].distanceM).toBe(0);
        expect(cells.map(cell => cell.distanceM)).toEqual([...cells.map(cell => cell.distanceM)].sort((a, b) => a - b));
        // Every cell stays well inside the API's 0.5 km² envelope limit, at the equator too.
        expect(scene.bboxAreaKm2(scene.viewCells([-74.09, 4.61, -74.088, 4.612])[0].bbox)).toBeLessThan(0.1);
    });

    it('merges cell answers: an item over a cell line once, source counts summed', () => {
        const merged = scene.mergeAnswers([
            { envelopes: true, sources: ['s'], items: [{ id: 'a' }, { id: 'b' }], unavailable: [{ parcelId: 'p1' }], summaries: [{ sourceId: 's', withGeometry: 2, label: 'S' }], omitted: 1 },
            { envelopes: true, sources: ['s'], items: [{ id: 'b' }, { id: 'c' }], unavailable: [{ parcelId: 'p1' }, { parcelId: 'p2' }], summaries: [{ sourceId: 's', withGeometry: 3, label: 'S' }], omitted: 0 }
        ]);
        expect(merged.items.map(item => item.id)).toEqual(['a', 'b', 'c']);
        expect(merged.unavailable.map(entry => entry.parcelId)).toEqual(['p1', 'p2']);
        expect(merged.summaries).toEqual([{ sourceId: 's', withGeometry: 5, label: 'S' }]);
        expect(merged.omitted).toBe(1);
        expect(merged.envelopes).toBe(true);
        expect(scene.mergeAnswers([])).toBe(null);
    });
});

describe('load view', () => {
    const LoadView = require('../../frontend/js/load-view.js');
    // Entering 3D frames the 2D view (three-mode.js initScene): a 45° vertical field of view, the
    // camera at the top-down distance of the 2D bounds' height, tilted 35° from vertical.
    const entryCamera = (lat, lng, zoom, heightPx) => {
        const mpp = 156543.03392804097 * Math.cos(lat * Math.PI / 180) / 2 ** zoom;
        const topDown = (heightPx * mpp / 2) / Math.tan(22.5 * Math.PI / 180);
        return { targetLat: lat, targetLng: lng, pitchRad: -55 * Math.PI / 180, range: topDown / Math.cos(35 * Math.PI / 180) };
    };
    const viewport = { widthPx: 1280, heightPx: 900, fovDeg: 45 };
    it('reads the camera entering 3D from a 2D view as that view: same zoom, same bounds', () => {
        for (const zoom of [15, 16, 17, 18.4]) {
            const view = LoadView.ofCamera(entryCamera(43.4126, 76.9702, zoom, 900), viewport);
            expect(view.mode).toBe('3d');
            expect(view.zoom).toBe(zoom);
            const mpp = 156543.03392804097 * Math.cos(43.4126 * Math.PI / 180) / 2 ** zoom;
            expect((view.bbox[3] - view.bbox[1]) * 110570).toBeCloseTo(Math.max(900 * mpp, 150), 3);
            expect(view.centre).toEqual([43.4126, 76.9702]);
        }
    });
    it('keeps a reported 3D view at the zoom of the 2D view it came from', () => {
        // The reported Alatau link: 1,153 m from the target at the entry tilt. The former reading
        // (range as half the width) put it at 15.95, under permitted massing's line of 16.
        const view = LoadView.ofCamera({ targetLat: 43.4126, targetLng: 76.9702, pitchRad: -0.9599310885968813, range: 1153.19 }, viewport);
        expect(view.zoom).toBeGreaterThan(16.99);
        expect(view.zoom).toBeLessThan(17.01);
    });
    it('returns to 2D at the camera zoom, kept inside the parcel range when parcels were showing', () => {
        const parcelRange = { min: 17, max: Infinity };
        // Zoomed out in 3D: 2D would switch parcels and buildings off at 16.3, so it lands at 17.
        expect(LoadView.returnZoom(16.322, { parcelRange, parcelsShown: true })).toBe(17);
        expect(LoadView.returnZoom(18.25, { parcelRange, parcelsShown: true })).toBe(18.25);
        // Entered from a view without parcels: nothing to keep, the camera's zoom stands.
        expect(LoadView.returnZoom(15.4, { parcelRange, parcelsShown: false })).toBe(15.4);
        // A city whose register answers only from 19 to 20 (Hong Kong's minimum is 19).
        expect(LoadView.returnZoom(21, { parcelRange: { min: 19, max: 20 }, parcelsShown: true })).toBe(20);
        expect(LoadView.returnZoom(NaN, { parcelRange, parcelsShown: true })).toBe(null);
    });
    it('raises the zoom as the camera moves closer or tilts lower, and floors the area at a street', () => {
        const base = entryCamera(45.8, 16, 17, 900);
        expect(LoadView.ofCamera({ ...base, range: base.range / 2 }, viewport).zoom).toBeCloseTo(18, 3);
        expect(LoadView.ofCamera({ ...base, pitchRad: -20 * Math.PI / 180 }, viewport).zoom).toBeGreaterThan(17);
        const close = LoadView.ofCamera({ ...base, range: 5 }, viewport);
        expect((close.bbox[3] - close.bbox[1]) * 110570).toBeCloseTo(150, 0);
        expect(LoadView.ofCamera(null, viewport)).toBe(null);
        expect(LoadView.ofCamera(base, null)).toBe(null);
        expect(LoadView.ofCamera(base, { widthPx: 0, heightPx: 900, fovDeg: 45 })).toBe(null);
    });
});

describe('planning view refresh', () => {
    // planning/views.js refresh() with its collaborators stubbed and the real viewport cache.
    function planningHarness({ view, zoom = 19, descriptor = { id: 'src', parcelStudy: true, capabilities: { areas: false } }, fail = () => null, zoningAreas = 'off' }) {
        const source = read('../../frontend/js/planning/views.js');
        const body = parse(source).program.body.find(node => node.type === 'ExpressionStatement').expression.callee.body.body;
        const functions = ['refresh', 'refreshOverview', 'resetOverview', 'detachOverviewLayer', 'readViewportCell', 'freeze', 'invalidate', 'joinAreas', 'markFailed', 'loadRestrictions', 'withRestrictions'].map(name => {
            const node = body.find(entry => entry.type === 'FunctionDeclaration' && entry.id.name === name);
            return source.slice(node.start, node.end);
        });
        const state = { selectedId: null, zoningAreas };
        const loadViewport = vi.fn(async url => {
            const bbox = new URL(url).searchParams.get('bbox');
            const error = fail(url);
            if (error) throw error;
            return { items: [{ id: `${new URL(url).pathname}:${bbox}`, role: 'permitted' }], sources: [descriptor], summaries: [], unavailable: [], omitted: 0 };
        });
        const box = { current: view, zoom };
        const context = vm.createContext({
            URL, Date, console: { ...console, error: vi.fn() }, Promise, Math, Array, ready: true, catalogReady: true, core: scene, request: 0, items: [], payload: null, status: 'loading', progress: null, telemetry: { track() {} },
            viewCache: scene.createViewportCache({ limit: 2048 }), CELL_CONCURRENCY: 2, assembled: '', failedCells: 0, drawn: new Map(),
            zoningViewportCache: scene.createViewportCache({ limit: 12 }), overviewSourceId: '', overview: null,
            overviewOnly: false, overviewActive: false, overviewRead: null, overviewLayer: null, overviewRenderer: null, overviewDisplay: '',
            overviewSource: source => Boolean(source?.zoningOverview),
            policy: () => ({ permitted: 'ghost' }), store: { get: () => state, select: vi.fn() }, selected: () => null,
            ensureSources: async () => true, readPermittedJson: response => response.json(), sourceOptions: [descriptor], sourceId: descriptor.id, scenarioId: '', scenarioParam: () => '',
            drawMap: vi.fn(), render() {}, notifyGeometry() {}, restoreSelection() {},
            // The hatch as the grid it is painted from: the image and its map layer need a browser.
            failedGrid: failedCellGrid, hatch: null, hatchSignature: '', frozen: false,
            ZONING_ZOOM: 15, MASSING_ZOOM: 16, massingWaits: false,
            // The restrictions stage (planning designations): no feed for the city, so answers pass through.
            restrictionView: null, restrictionRequest: 0, reassemble: null, restrictionMemo: null, cutItems: new WeakMap(),
            hatchImage: grid => grid, drawHatch() {}, CustomEvent: class { constructor(type) { this.type = type; } },
            root: {
                PlanningLoading: { track: (_kind, promise) => promise },
                dispatchEvent: vi.fn(),
                map: { hasLayer: () => false, removeLayer: vi.fn() },
                ZoningOverview: { load: vi.fn(async source => ({ sourceId: source.id, entries: [], items: [] })) },
                LoadView: { current: () => ({ mode: box.mode || '2d', bbox: box.current, zoom: box.zoom,
                    centre: [(box.current[1] + box.current[3]) / 2, (box.current[0] + box.current[2]) / 2] }) },
                CityConfigManager: { getCurrentCityId: () => 'zagreb' }, getBackendBase: () => 'http://api', PlanningFeed: { loadViewport }
            }
        });
        vm.runInContext(functions.join('\n'), context);
        const asked = () => loadViewport.mock.calls.map(([url]) => `${new URL(url).pathname} ${new URL(url).searchParams.get('bbox')}`);
        return { context, loadViewport, box, asked };
    }
    const cellsOf = view => scene.viewCells(view, [(view[1] + view[3]) / 2, (view[0] + view[2]) / 2]);

    it('draws the regional overview once and switches to one exact zoning viewport without parcel cells', async () => {
        const view = [77.04, 43.748, 77.089, 43.774];
        const descriptor = { id: 'alatau-genplan-727', viewportZoning: true, zoningOverview: { detailZoom: 15 }, parcelStudy: true, capabilities: { areas: true } };
        const { context, box, loadViewport } = planningHarness({ view, descriptor, zoom: 12, zoningAreas: 'ghost' });
        await context.refresh();
        await context.refresh();
        expect(context.root.ZoningOverview.load).toHaveBeenCalledTimes(1);
        expect(context.status).toBe('ready');
        expect(loadViewport).not.toHaveBeenCalled();
        box.zoom = 15.18;
        await context.refresh();
        // Past the detail zoom the overview is hidden but kept, so zooming back out does not reload it.
        expect(context.overviewSourceId).toBe(descriptor.id);
        expect(context.overviewActive).toBe(false);
        expect(loadViewport).toHaveBeenCalledTimes(1);
        const url = new URL(loadViewport.mock.lastCall[0]);
        expect(url.pathname).toBe('/planning/representations');
        expect(url.searchParams.get('bbox')).toBe(view.join(','));
        expect(url.searchParams.get('limit')).toBe('1000');
    });

    it('keeps a map-only GUP overview present when the viewer zooms in to the envelope feed', async () => {
        const view = [15.97611, 45.80381, 15.98147, 45.80519];
        const descriptor = { id: 'zagreb-gup-2025', zoningOverview: {}, capabilities: { areas: false, volumes: true } };
        const { context, box, loadViewport } = planningHarness({ view, descriptor, zoom: 12, zoningAreas: 'ghost' });
        await context.refresh();
        expect(loadViewport).not.toHaveBeenCalled();
        expect(context.overview.sourceId).toBe(descriptor.id);
        box.zoom = 17;
        await context.refresh();
        expect(context.overview.sourceId).toBe(descriptor.id);
        expect(context.root.ZoningOverview.load).toHaveBeenCalledTimes(1);
        expect(loadViewport).toHaveBeenCalledTimes(cellsOf(view).length);
    });

    it('keeps drawn what is in range of the view and drops it only when the view leaves that range', async () => {
        const view = [15.97611, 45.80381, 15.98147, 45.80519];
        const { context, box } = planningHarness({ view });
        await context.refresh();
        const ids = () => context.items.map(item => item.id).sort();
        const whole = ids();
        // A tilt in 3D: the view's box shrinks around its centre; nothing drawn goes.
        const [w, s, e, n] = view, dx = (e - w) * 0.2, dy = (n - s) * 0.2;
        box.current = [w + dx, s + dy, e - dx, n - dy];
        box.mode = '3d';
        await context.refresh();
        expect(ids()).toEqual(whole);
        // Tilted toward straight down the camera reads below zoom 16: no new loads, nothing removed.
        box.zoom = 15.6;
        await context.refresh();
        expect(ids()).toEqual(whole);
        // Far away, the old cells are out of range and go.
        box.zoom = 19;
        box.current = view.map((value, index) => value + (index % 2 ? 0.05 : 0.05));
        await context.refresh();
        expect(context.items.some(item => whole.includes(item.id))).toBe(false);
        // The 2D map below the gate draws nothing.
        box.mode = '2d'; box.zoom = 15;
        await context.refresh();
        expect(context.items).toEqual([]);
    });

    it('asks for each cell of the view once, nearest its centre first; a pan asks only for new cells, a pan back for nothing', async () => {
        const view = [15.97611, 45.80381, 15.98147, 45.80519];
        const { context, box, asked } = planningHarness({ view });
        await context.refresh();
        const cells = cellsOf(view);
        // Two answers per cell: the envelopes and the source's own results.
        expect(asked().sort()).toEqual(cells.flatMap(cell => ['/planning/envelopes', '/planning/representations'].map(path => `${path} ${cell.bbox.join(',')}`)).sort());
        expect(asked()[0]).toBe(`/planning/envelopes ${cells[0].bbox.join(',')}`);
        expect(context.status).toBe('ready');
        expect(context.items).toHaveLength(cells.length * 2);

        box.current = view.map((value, index) => value + (index % 2 ? 0 : 0.003));
        const before = asked().length;
        await context.refresh();
        const fresh = cellsOf(box.current).filter(cell => !cells.some(known => known.key === cell.key));
        expect(fresh.length).toBeGreaterThan(0);
        expect(asked().length - before).toBe(fresh.length * 2);

        box.current = view;
        await context.refresh();
        expect(asked().length - before).toBe(fresh.length * 2);
        // The panned-to cells are still in range of this view (scene.js rangeAround), so they stay drawn.
        expect(context.items).toHaveLength((cells.length + fresh.length) * 2);

        // A pan inside the same cells: same answers, nothing asked and nothing redrawn.
        box.current = view.map((value, index) => value + (index % 2 ? 0.00001 : 0.0001));
        const draws = context.drawMap.mock.calls.length;
        await context.refresh();
        expect(asked().length - before).toBe(fresh.length * 2);
        expect(context.drawMap.mock.calls.length).toBe(draws);
    });

    it('a view larger than one request allows loads every cell, drawing as they land', async () => {
        // The reported Bogotá view: 0.93 km², over the API's 0.5 km² envelope limit per request.
        const view = [-74.08870, 4.61033, -74.07900, 4.61674];
        expect(scene.bboxAreaKm2(view)).toBeGreaterThan(0.5);
        const { context, asked } = planningHarness({ view });
        await context.refresh();
        expect(asked()).toHaveLength(cellsOf(view).length * 2);
        expect(context.status).toBe('ready');
        expect(context.items).toHaveLength(cellsOf(view).length * 2);
        // The first cell, progressive batches and the end each redraw.
        expect(context.drawMap.mock.calls.length).toBeGreaterThanOrEqual(4);
    });

    it('redraws each slow cell as it lands once the redraw throttle elapses instead of waiting for 25% chunks', async () => {
        const view = [-74.08870, 4.61033, -74.07900, 4.61674];
        const { context } = planningHarness({ view });
        let fakeNow = 1000;
        const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => { fakeNow += 500; return fakeNow; });
        try {
            await context.refresh();
            expect(context.drawMap.mock.calls.length).toBe(cellsOf(view).length * 2);
        } finally { nowSpy.mockRestore(); }
    });

    it('zoomed out past 16 asks for nothing and reads as zoom in', async () => {
        const { context, loadViewport } = planningHarness({ view: [15.96, 45.80, 15.98, 45.81], zoom: 15.5 });
        await context.refresh();
        expect(loadViewport).not.toHaveBeenCalled();
        expect(context.status).toBe('zoom');
    });

    it('between zoom 15 and 16 loads zoning areas only, and says massing waits for a closer zoom', async () => {
        const view = [15.97611, 45.80381, 15.98147, 45.80519];
        const zones = { id: 'src', parcelStudy: true, capabilities: { areas: true } };
        const { context, asked } = planningHarness({ view, zoom: 15.5, descriptor: zones, zoningAreas: 'ghost' });
        await context.refresh();
        expect(asked().length).toBe(cellsOf(view).length);
        expect(asked().every(call => call.startsWith('/planning/representations '))).toBe(true);
        expect(context.status).toBe('ready');
        expect(context.massingWaits).toBe(true);
        // A source without zoning areas answers with massing, which waits for zoom 16 like envelopes.
        const massing = planningHarness({ view, zoom: 15.5, descriptor: { id: 'src', capabilities: { areas: false } }, zoningAreas: 'ghost' });
        await massing.context.refresh();
        expect(massing.loadViewport).not.toHaveBeenCalled();
        expect(massing.context.status).toBe('zoom');
        // Below zoom 15 nothing loads.
        const far = planningHarness({ view, zoom: 14.5, descriptor: zones, zoningAreas: 'ghost' });
        await far.context.refresh();
        expect(far.loadViewport).not.toHaveBeenCalled();
        expect(far.context.status).toBe('zoom');
    });

    it('in 3D between zoom 15 and 16 keeps loading zoning areas and keeps the massing it drew', async () => {
        const view = [15.97611, 45.80381, 15.98147, 45.80519];
        const zones = { id: 'src', parcelStudy: true, capabilities: { areas: true } };
        const { context, box, asked } = planningHarness({ view, zoom: 16.5, descriptor: zones, zoningAreas: 'ghost' });
        box.mode = '3d';
        await context.refresh();
        const massing = context.items.filter(item => item.id.startsWith('/planning/envelopes'));
        expect(massing.length).toBe(cellsOf(view).length);
        // The camera rises past zoom 16 over a wider area: new zoning cells load, massing does not.
        const before = asked().length;
        const [w, s, e, n] = view, dx = e - w, dy = n - s;
        box.zoom = 15.5; box.current = [w - dx, s - dy, e + dx, n + dy];
        await context.refresh();
        expect(context.frozen).toBe(false);
        const later = asked().slice(before);
        expect(later.length).toBeGreaterThan(0);
        expect(later.every(call => call.startsWith('/planning/representations '))).toBe(true);
        expect(context.massingWaits).toBe(true);
        // What it drew stays: every massing cell is still in range.
        expect(context.items.filter(item => item.id.startsWith('/planning/envelopes'))).toHaveLength(massing.length);
        // Below zoom 15 it stops loading and keeps all of it.
        const count = context.items.length, asks = asked().length;
        box.zoom = 14.5;
        await context.refresh();
        expect(context.frozen).toBe(true);
        expect(asked()).toHaveLength(asks);
        expect(context.items).toHaveLength(count);
        // A source without zoning areas freezes from zoom 16 instead of clearing what it drew.
        const plain = planningHarness({ view, zoom: 16.5, descriptor: { id: 'src', capabilities: { areas: false } }, zoningAreas: 'ghost' });
        plain.box.mode = '3d';
        await plain.context.refresh();
        const drawnItems = plain.context.items.length;
        plain.box.zoom = 15.5;
        await plain.context.refresh();
        expect(plain.context.frozen).toBe(true);
        expect(plain.context.items).toHaveLength(drawnItems);
    });

    it('a cell that fails once is asked again, alone, after the rest', async () => {
        const view = [15.97611, 45.80381, 15.98147, 45.80519];
        const broken = cellsOf(view)[1].bbox.join(',');
        let failures = 1;
        const { context, asked } = planningHarness({ view, fail: url => String(url).includes('/planning/envelopes') && new URL(url).searchParams.get('bbox') === broken && failures-- > 0
            ? Object.assign(new Error('HTTP 503'), { status: 503 }) : null });
        await context.refresh();
        expect(context.status).toBe('ready');
        expect(context.failedCells).toBe(0);
        expect(asked().at(-1)).toBe(`/planning/envelopes ${broken}`);
        expect(asked().filter(entry => entry === `/planning/envelopes ${broken}`)).toHaveLength(2);
        expect(context.items).toHaveLength(cellsOf(view).length * 2);
    });

    it('a cell that fails twice leaves the others drawn, and asking again reads only that cell', async () => {
        const view = [15.97611, 45.80381, 15.98147, 45.80519];
        const broken = cellsOf(view)[1].bbox.join(',');
        let failing = true;
        const { context, asked } = planningHarness({ view, fail: url => failing && String(url).includes('/planning/envelopes') && new URL(url).searchParams.get('bbox') === broken
            ? Object.assign(new Error('HTTP 502'), { status: 502 }) : null });
        await context.refresh();
        expect(context.status).toBe('ready');
        expect(context.failedCells).toBe(1);
        expect(context.items).toHaveLength(cellsOf(view).length * 2 - 1);
        failing = false;
        const before = asked().length;
        context.assembled = '';
        await context.refresh();
        expect(asked().slice(before)).toEqual([`/planning/envelopes ${broken}`]);
        expect(context.failedCells).toBe(0);
        expect(context.items).toHaveLength(cellsOf(view).length * 2);
    });

    it('hatches only a cell that failed after its retry, keeps it while frozen, and clears with the layer', async () => {
        const view = [15.97611, 45.80381, 15.98147, 45.80519];
        const cells = cellsOf(view), broken = cells[1];
        const { context, box } = planningHarness({ view, fail: url => String(url).includes('/planning/envelopes')
            && new URL(url).searchParams.get('bbox') === broken.bbox.join(',') ? Object.assign(new Error('HTTP 502'), { status: 502 }) : null });
        await context.refresh();
        const marked = cell => {
            const [x, y] = failedCellGrid.cellKey(cell.bbox, scene.PLANNING_CELL_DEGREES).split(',').map(Number);
            const grid = context.hatch;
            return Boolean(grid && x >= grid.x0 && x < grid.x0 + grid.cols && y >= grid.y0 && y < grid.y0 + grid.rows
                && grid.cells[(y - grid.y0) * grid.cols + x - grid.x0]);
        };
        // The failed cell alone is marked: loaded ground and ground beyond the view are not.
        expect(marked(broken)).toBe(true);
        expect(cells.filter(cell => cell !== broken).some(marked)).toBe(false);
        expect([context.hatch.cols, context.hatch.rows]).toEqual([1, 1]);
        expect(context.root.dispatchEvent.mock.calls.at(-1)[0].type).toBe('planningfailedcellschange');
        // The model view zoomed out past the gate keeps what it drew, the hatch too.
        const [w, s, e, n] = view, dx = e - w, dy = n - s;
        box.mode = '3d'; box.zoom = 15.2; box.current = [w - 3 * dx, s - 3 * dy, e + 3 * dx, n + 3 * dy];
        const near = context.hatch;
        await context.refresh();
        expect(context.frozen).toBe(true);
        expect(context.hatch).toBe(near);
        // Below the gate on the map nothing is drawn, so nothing is left to mark.
        box.mode = '2d'; box.zoom = 15;
        await context.refresh();
        expect(context.hatch).toBeNull();
        expect(context.frozen).toBe(false);
    });

    it('a source refusing every cell reads as zoom in', async () => {
        const { context } = planningHarness({ view: [15.97611, 45.80381, 15.98147, 45.80519],
            fail: () => Object.assign(new Error('HTTP 400'), { status: 400 }) });
        await context.refresh();
        expect(context.status).toBe('zoom');
        expect(context.items).toEqual([]);
    });
});

describe('local proposal bounds memo', () => {
    it('walks a record once until it changes', () => {
        let reads = 0;
        const geometry = { type: 'Polygon', coordinates: [[[16, 45.8], [16.01, 45.8], [16.01, 45.81], [16, 45.8]]] };
        const record = { id: 'p-1', updatedAt: '2026-10-01', get geometry() { reads += 1; return geometry; } };
        const view = { west: 15.99, south: 45.79, east: 16.02, north: 45.82 };
        expect(counts.proposalIntersectsBounds(record, view)).toBe(true);
        expect(counts.proposalIntersectsBounds(record, { west: 17, south: 45, east: 18, north: 46 })).toBe(false);
        expect(reads).toBe(1);
        expect(counts.proposalBounds(record)).toEqual([16, 45.8, 16.01, 45.81]);
        expect(reads).toBe(1);
        record.updatedAt = '2026-10-02';
        counts.proposalBounds(record);
        expect(reads).toBe(2);
        // A different record object under the same id is measured anew.
        const copy = { id: 'p-1', updatedAt: '2026-10-02', geometry: { type: 'Point', coordinates: [17, 46] } };
        expect(counts.proposalBounds(copy)).toEqual([17, 46, 17, 46]);
        expect(counts.proposalBounds({ id: 'empty' })).toBeNull();
    });
});

describe('explore designs by area', () => {
    const site = (lon, lat) => ({ type: 'Polygon', coordinates: [[[lon, lat], [lon + 0.0002, lat], [lon + 0.0002, lat + 0.0002], [lon, lat]]] });
    const row = (n, lon, lat) => ({ cid: Cid.cidOfObject({ schema: 'design/v1', n }), title: `Design ${n}`, goal: 'park', city: 'zagreb',
        createdAt: '2026-10-21T10:00:00.000Z', binding: { parcels: [] }, content: { site: site(lon, lat) } });
    function designs({ rows, area }) {
        const cache = { proposals: [], count: null, loading: false, error: null, lastCity: null, lastFetchedAt: 0, countRefreshedAt: 0 };
        const fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ designs: rows }) }));
        const context = vm.createContext({
            document: {}, console: { log() {}, info() {}, warn() {}, error() {} }, URLSearchParams, Cid, AbortController,
            serverProposalCache: cache, SERVER_PROPOSAL_SUMMARY_LIMIT: 250, PlanningScene: scene, __proposalCounts: counts,
            normalizeCityCodeForApi: city => city, resolveBackendBaseUrl: () => 'http://backend',
            getProposalCountAreaContext: () => area(), renderProposalListModal() {}, updateShowProposalsButton() {}, fetch
        });
        context.window = context;
        vm.runInContext(read('../../frontend/js/proposals/design-sync.js'), context);
        return { context, cache, fetch };
    }
    const explore = bbox => ({ explore: true, city: null, bbox, key: `explore:${bbox.join(',')}` });

    it('filters a stored area answer to each view instead of asking again', async () => {
        // Snaps to [15.976, 45.803, 15.983, 45.805]; the next view lies inside that.
        let area = explore([15.976, 45.8031, 15.9829, 45.8049]);
        const { context, cache, fetch } = designs({ area: () => area, rows: [row(1, 15.9765, 45.8035), row(2, 15.9815, 45.8045)] });
        await context.refreshServerProposalCount();
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(cache.count).toBe(2);
        area = explore([15.980, 45.8031, 15.9829, 45.8049]);
        await context.refreshServerProposalCount();
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(cache.proposals.map(entry => entry.title)).toEqual(['Design 2']);
        area = explore([15.976, 45.8031, 15.979, 45.8049]);
        await context.refreshServerProposalCount();
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(cache.proposals.map(entry => entry.title)).toEqual(['Design 1']);
    });

    it('asks for the exact view when the area answer was cut short by the list size', async () => {
        const area = explore([15.976, 45.803, 15.979, 45.805]);
        const full = Array.from({ length: 250 }, (_, n) => row(n, 15.9765, 45.8035));
        const { context, fetch } = designs({ area: () => area, rows: full });
        await context.refreshServerProposalCount();
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(fetch.mock.calls[1][0]).toBe('http://backend/designs?limit=250&bbox=15.976%2C45.803%2C15.979%2C45.805');
    });
});

describe('curated road ids by grid cell', () => {
    // A 0.01-degree grid in plain lon/lat, standing in for the city's dataset grid.
    const size = 0.01;
    const boundsKeysOf = bounds => {
        const sw = bounds.getSouthWest(), ne = bounds.getNorthEast();
        const keys = [];
        for (let e = Math.floor(sw.lng / size + 1e-9); e <= Math.floor(ne.lng / size - 1e-9); e += 1) {
            for (let n = Math.floor(sw.lat / size + 1e-9); n <= Math.floor(ne.lat / size - 1e-9); n += 1) keys.push(`${e},${n}`);
        }
        return keys;
    };
    const cellBoundsOf = key => { const [e, n] = key.split(',').map(Number); return [e * size, n * size, (e + 1) * size, (n + 1) * size]; };
    function repository(fetchRoadIds) {
        return createCadastralParcelRepository({
            root: { CityConfigManager: { getCurrentCityId: () => 'zagreb' } },
            transport: { supportsRoadIds: () => true, fetchRoadIds },
            convertFeatures: collection => collection, onFeatures: async () => {}, boundsKeysOf, cellBoundsOf
        });
    }

    it('asks only for cells not yet classified, as one request', async () => {
        const fetchRoadIds = vi.fn(async box => ({ status: 'ready', ids: [`road@${box.map(v => v.toFixed(2)).join(',')}`] }));
        const ground = repository(fetchRoadIds);
        const first = await ground.ensureRoadIds([15.975, 45.805, 15.985, 45.808]);
        expect(fetchRoadIds).toHaveBeenCalledTimes(1);
        expect(fetchRoadIds.mock.calls[0][0].map(v => Number(v.toFixed(4)))).toEqual([15.97, 45.8, 15.99, 45.81]);
        expect(first).toMatchObject({ requestCount: 1, cached: false });

        const inside = await ground.ensureRoadIds([15.976, 45.806, 15.984, 45.807]);
        expect(inside).toMatchObject({ requestCount: 0, cached: true, ids: first.ids });

        await ground.ensureRoadIds([15.985, 45.805, 15.995, 45.808]);
        expect(fetchRoadIds).toHaveBeenCalledTimes(2);
        expect(fetchRoadIds.mock.calls[1][0].map(v => Number(v.toFixed(4)))).toEqual([15.99, 45.8, 16, 45.81]);
        const both = await ground.ensureRoadIds([15.975, 45.805, 15.995, 45.808]);
        expect(both.requestCount).toBe(0);
        expect(both.ids).toHaveLength(2);
    });

    it('joins a request in flight for the same cells', async () => {
        const reply = deferred();
        const fetchRoadIds = vi.fn(() => reply.promise);
        const ground = repository(fetchRoadIds);
        const first = ground.ensureRoadIds([15.975, 45.805, 15.979, 45.808]);
        const second = ground.ensureRoadIds([15.976, 45.806, 15.978, 45.807]);
        reply.resolve({ status: 'ready', ids: ['HR-1'] });
        expect((await first).ids).toEqual(['HR-1']);
        expect(await second).toMatchObject({ ids: ['HR-1'], requestCount: 0 });
        expect(fetchRoadIds).toHaveBeenCalledTimes(1);
    });

    it('does not record cells whose request failed', async () => {
        const fetchRoadIds = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({ status: 'ready', ids: ['HR-2'] });
        const ground = repository(fetchRoadIds);
        await expect(ground.ensureRoadIds([15.975, 45.805, 15.979, 45.808])).rejects.toThrow('down');
        expect((await ground.ensureRoadIds([15.975, 45.805, 15.979, 45.808])).ids).toEqual(['HR-2']);
    });
});

describe('road registry writes', () => {
    function registry() {
        const writes = [], removes = [];
        const context = { console, PersistentStorage: { getItem: () => null, setItem: (key, value) => writes.push(JSON.parse(value)), removeItem: key => removes.push(key) },
            addEventListener() {} };
        context.window = context;
        vm.createContext(context);
        vm.runInContext(read('../../frontend/js/road-parcels.js'), context);
        return { context, writes, removes };
    }

    it('writes once per settled batch of marks, with every mark in it', async () => {
        const { context, writes } = registry();
        ['a', 'b', 'c'].forEach(id => context.addRoadParcel(id));
        expect(context.isRoadParcel('b')).toBe(true);
        expect(writes).toEqual([]);
        await Promise.resolve();
        expect(writes).toEqual([['a', 'b', 'c']]);
        context.removeRoadParcel('a');
        context.addRoadParcel('d');
        await Promise.resolve();
        expect(writes).toEqual([['a', 'b', 'c'], ['b', 'c', 'd']]);
    });

    it('a clear is not undone by a write still queued', async () => {
        const { context, writes, removes } = registry();
        context.addRoadParcel('a');
        context.clearAllRoadParcels();
        await Promise.resolve();
        expect(writes).toEqual([]);
        expect(removes).toEqual(['roadParcels']);
        expect(context.getRoadParcelCount()).toBe(0);
    });
});

describe('building fetch on pan', () => {
    const mapCoreSource = read('../../frontend/js/map-core.js');
    const declaration = name => {
        const node = parse(mapCoreSource, { sourceType: 'script' }).program.body.find(entry => entry.type === 'FunctionDeclaration' && entry.id.name === name);
        return mapCoreSource.slice(node.start, node.end);
    };
    function harness() {
        const handlers = new Map(), timers = new Map();
        let timerId = 0;
        const fetchBuildings = vi.fn();
        const context = vm.createContext({
            window: { __mapModeState: { desired: '2d', pending: false }, addEventListener() {}, isThreeModeActive: () => false, PlanningViews: { isBuiltVisible: () => true } },
            map: { on: (name, listener) => handlers.set(name, listener), getBounds: () => ({ view: true }) },
            isMapMoving: false, buildingFollowTimer: null, parcelFetchConfig: { getDebounce: () => 10 },
            document: { getElementById: () => null },
            fetchBuildings, fetchOutlineBuildings: () => {},
            setTimeout: callback => { const id = ++timerId; timers.set(id, callback); return id; },
            clearTimeout: id => timers.delete(id)
        });
        vm.runInContext(`${declaration('isTwoDimensionalViewportActive')}\n${declaration('setupMapEventHandlers')}\nsetupMapEventHandlers();`, context);
        handlers.get('movestart')();
        handlers.get('moveend')();
        [...timers.values()].forEach(callback => callback());
        return fetchBuildings;
    }

    // A covered view needs no test of its own: its cells answer from the cell loader's cache.
    it('asks for the view once per pan', () => {
        expect(harness()).toHaveBeenCalledTimes(1);
    });

    it('leaves buildings to map-core: the parcel controller schedules no building fetch', () => {
        const timers = [];
        const global = {
            __mapModeState: { desired: '2d', pending: false }, isThreeModeActive: () => false,
            fetchBuildings: vi.fn(), fetchParcelData: vi.fn(async () => {}), updateVisibleParcelsCount() {},
            CityConfigManager: { hasParcelData: () => true },
            document: { getElementById: () => ({ checked: true }) },
            setTimeout: callback => timers.push(callback), clearTimeout() {}
        };
        const context = vm.createContext({ window: global, document: global.document, setTimeout: global.setTimeout, clearTimeout: global.clearTimeout });
        vm.runInContext(read('../../frontend/js/parcels/controller.js'), context);
        global.ParcelFetchController.handleMoveEnd({ _loaded: true, getBounds: () => ({}) }, { isZoomWithinParcelRange: () => true });
        timers.forEach(callback => callback());
        expect(global.fetchParcelData).toHaveBeenCalledTimes(1);
        expect(global.fetchBuildings).not.toHaveBeenCalled();
    });
});
