// Download a plan or a design as a file from any surface: PlanFileUI.plan and PlanFileUI.design offer
// the editable plan, GeoJSON and CityJSON downloads and a printable report for an individual design.
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const FileUI = require('../../frontend/js/plan-file-ui.js');
const FileDownload = require('../../frontend/js/ui/file-download.js');
const DesignFileExports = require('../../frontend/js/design-file-exports.js');
const RecordLabel = require('../../frontend/js/ui/record-label.js');

class Element {
    constructor(tag) { this.tagName = tag; this.children = []; this.listeners = {}; this.attributes = {}; this.dataset = {}; this.textContent = ''; }
    appendChild(child) { this.children.push(child); return child; }
    append(...children) { this.children.push(...children); }
    prepend(...children) { this.children.unshift(...children); }
    setAttribute(key, value) { this.attributes[key] = value; }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    remove() {}
    click() { this.clicked = true; return this.listeners.click?.(); }
}

function browser() {
    const modals = [], downloads = [];
    const win = {
        document: { body: new Element('body'), createElement: tag => {
            const element = new Element(tag);
            if (tag === 'a') element.click = () => downloads.push({ name: element.download, href: element.href });
            return element;
        } },
        URL: { createObjectURL: blob => { downloads.blob = blob; return 'blob:x'; }, revokeObjectURL() {} }, Blob,
        setTimeout: callback => callback(), requestAnimationFrame: callback => queueMicrotask(callback),
        getProposalI18nHelper: () => (_key, fallback) => fallback, showStyledAlert: vi.fn(),
        BusyControl: { track: (_button, work) => work() },
        showSimpleShareModal: options => { modals.push(options); return { close() {} }; },
        PlanFile: { create: vi.fn(async (records, options) => ({ records, options })), stringify: file => JSON.stringify(file), geojsonRecords: () => ({ type: 'FeatureCollection', features: [] }) },
        PlanWorkspace: { resolve: vi.fn(async plan => ({ ...plan, designs: [{ cid: 'bafy-d' }], designSources: {} })) },
        PlanComposition: { localRecords: vi.fn(row => row.designs.map(member => ({ proposalId: `plan-member-${member.cid}` }))) },
        DesignSync: { apiBase: () => 'https://api.example' },
        MapShare: { capture: () => ({ at: '45.8,15.9,18' }) }, FileDownload, DesignFileExports,
        proj4: () => null,
        // The CityJSON exporter loads on first use, as in the page.
        ensureOptionalTool: vi.fn(async group => {
            if (group === 'cityJson') win.CityJsonExport = { fromPlanFile: vi.fn(file => ({ type: 'CityJSON', version: '2.0', title: file.options.title })) };
        })
    };
    return { win, modals, downloads };
}
const actionsOf = modal => modal.body.children.filter(child => child.tagName === 'button').map(child => child.dataset.planFileAction);
const buttonOf = (modal, action) => modal.body.children.find(child => child.dataset.planFileAction === action);

describe('PlanFileUI downloads from any surface', () => {
    it('keeps an imported file design CID visible in the import review', async () => {
        const { win, modals } = browser();
        win.RecordLabel = RecordLabel;
        const first = 'bafkfirst-12345678', second = 'bafksecond-12345678';
        const review = FileUI.browser(win).review({ plan: { title: 'Neighbourhood', view: { at: '45.8,15.9,17' } }, designs: [
            { cid: first, content: { title: 'Courtyard' } }, { cid: second, content: { title: 'Courtyard' } }
        ] });
        const list = modals[0].body.children[2];
        expect(list.children[0].textContent).toBe(`Courtyard · ${first}`);
        expect(list.children[0].title).toBe(first);
        modals[0].actions.find(action => action.id === 'cancel').onClick({ close() {} });
        await expect(review).resolves.toBe(false);
    });

    it('downloads a design as a one-design file named after its title, with no import offered', async () => {
        const { win, modals, downloads } = browser();
        const ui = FileUI.browser(win);
        ui.design({ proposalId: 'p1', title: 'Riverside Blocks č' });
        expect(modals[0].title).toBe('Download design');
        expect(actionsOf(modals[0])).toEqual(['json', 'geojson', 'cityjson', 'print-design']);
        win.DesignReport = { print: vi.fn() };
        await buttonOf(modals[0], 'print-design').click();
        expect(win.ensureOptionalTool).toHaveBeenCalledWith('designReport');
        expect(win.DesignReport.print).toHaveBeenCalledWith({ proposalId: 'p1', title: 'Riverside Blocks č' });
        await buttonOf(modals[0], 'json').click();
        expect(win.PlanFile.create).toHaveBeenCalledWith([{ proposalId: 'p1', title: 'Riverside Blocks č' }], expect.objectContaining({ title: 'Riverside Blocks č' }));
        expect(downloads[0].name).toBe('riverside-blocks-c.ugt.json');
        await buttonOf(modals[0], 'geojson').click();
        expect(downloads[1].name).toBe('riverside-blocks-c.geojson');
        // CityJSON is made from the same plan file the editable download is.
        expect(win.CityJsonExport).toBeUndefined();
        await buttonOf(modals[0], 'cityjson').click();
        expect(win.ensureOptionalTool).toHaveBeenCalledWith('cityJson');
        expect(downloads[2].name).toBe('riverside-blocks-c.city.json');
        expect(win.CityJsonExport.fromPlanFile).toHaveBeenCalledWith(expect.objectContaining({ records: [{ proposalId: 'p1', title: 'Riverside Blocks č' }] }), { proj4: win.proj4 });
        expect(JSON.parse(await downloads.blob.text())).toEqual({ type: 'CityJSON', version: '2.0', title: 'Riverside Blocks č' });
    });

    // A device-only model (device-models.js) is embedded from this browser's storage, not fetched.
    it('embeds a model kept on this device, and refuses one kept on another', async () => {
        const { win, modals } = browser();
        const DeviceModels = require('../../frontend/js/device-models.js');
        const glb = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0]);
        win.btoa = text => Buffer.from(text, 'binary').toString('base64');
        win.fetch = vi.fn();
        win.DeviceModels = { ...DeviceModels, load: vi.fn(async ref => (ref === 'device-model:sha256-aa' ? { blob: new Blob([glb]), bytes: glb.length } : null)) };
        win.PlanFile.MAX_BYTES = 1024;
        FileUI.browser(win).design({ proposalId: 'p1', title: 'Model' });
        await buttonOf(modals[0], 'json').click();
        const { fetchModel } = win.PlanFile.create.mock.calls[0][1];
        expect(await fetchModel('device-model:sha256-aa')).toBe(`data:model/gltf-binary;base64,${Buffer.from(glb).toString('base64')}`);
        await expect(fetchModel('device-model:sha256-bb')).rejects.toThrow('kept on another device');
        expect(win.fetch).not.toHaveBeenCalled();
    });

    it('downloads a plan revision with its members, view and schedule', async () => {
        const { win, modals, downloads } = browser();
        const ui = FileUI.browser(win);
        const plan = { cid: 'bafy-plan', content: { title: 'East quarter', view: { at: '45.8,15.9,17' }, schedule: { 'bafy-d': { start: 1 } } } };
        const members = [{ proposalId: 'm1' }];
        await ui.plan(plan, members);
        expect(win.PlanWorkspace.resolve).toHaveBeenCalledWith(plan, members);
        expect(modals[0].title).toBe('Download plan');
        expect(actionsOf(modals[0])).toEqual(['json', 'geojson', 'cityjson']);
        await buttonOf(modals[0], 'json').click();
        expect(win.PlanFile.create).toHaveBeenCalledWith([{ proposalId: 'plan-member-bafy-d' }],
            expect.objectContaining({ title: 'East quarter', view: { at: '45.8,15.9,17' }, schedule: { 'bafy-d': { start: 1 } } }));
        expect(downloads[0].name).toBe('east-quarter.ugt.json');
    });

    it('downloads the current shared revision when it changes while the dialog stays open', async () => {
        const { win, downloads } = browser();
        const original = { content: { title: 'Original', view: { at: '45.8,15.9,17' } }, designs: [{ cid: 'old-design' }] };
        let current = original;
        const modal = { body: FileUI.browser(win).planControls(original, { getRow: () => current }) };
        current = { content: { title: 'Revised', view: { at: '45.9,15.9,18' }, schedule: { 'new-design': { start: '2027-01', end: '2027-03' } } },
            designs: [{ cid: 'new-design' }], designSources: { 'new-design': { sourceId: 'test-source' } } };
        await buttonOf(modal, 'json').click();
        expect(win.PlanFile.create).toHaveBeenCalledWith([{ proposalId: 'plan-member-new-design' }],
            expect.objectContaining({ title: 'Revised', view: current.content.view, schedule: current.content.schedule, designSources: current.designSources }));
        expect(downloads[0].name).toBe('revised.ugt.json');
        expect(original.designs[0].cid).toBe('old-design');
    });

    it('names an untitled download plan', async () => {
        const { win, modals, downloads } = browser();
        FileUI.browser(win).design({ proposalId: 'p1', title: '—' });
        await buttonOf(modals[0], 'geojson').click();
        expect(downloads[0].name).toBe('plan.geojson');
    });

    it('offers local and national GIS CRS options and passes the selected CRS to GeoJSON and CityJSON exports', async () => {
        const { win, modals, downloads } = browser();
        const ExportCrs = require('../../frontend/js/export-crs.js');
        win.ExportCrs = ExportCrs;
        win.CityConfigManager = {
            getCurrentCityId: () => 'zagreb',
            getCityConfigAt: () => ({ id: 'zagreb', countryCode: 'HR', projection: { datasetCrs: 'EPSG:3765' } })
        };
        const geojsonSpy = vi.fn(() => ({ type: 'FeatureCollection', features: [] }));
        win.PlanFile.geojsonRecords = geojsonSpy;
        const zagrebSite = { type: 'Polygon', coordinates: [[[15.978, 45.804], [15.979, 45.804], [15.979, 45.805], [15.978, 45.805], [15.978, 45.804]]] };
        FileUI.browser(win).design({ proposalId: 'p1', title: 'Trg', city: 'zagreb', site: zagrebSite });
        const crsRow = modals[0].body.children.find(child => child.className === 'plan-file-crs');
        expect(crsRow).toBeTruthy();
        const select = crsRow.children.find(child => child.tagName === 'select');
        expect(select.children.map(o => o.value)).toEqual(['default', '3765', '25833', '32633']);
        expect(select.children[1].textContent).toBe('EPSG:3765 — HTRS96 / Croatia TM');

        // Selecting EPSG:3765 routes both GeoJSON and CityJSON through that CRS and tags filenames.
        select.value = '3765';
        await buttonOf(modals[0], 'geojson').click();
        expect(geojsonSpy).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({
            crs: expect.objectContaining({ code: 3765 }), proj4: win.proj4
        }));
        expect(downloads[0].name).toBe('trg-epsg3765.geojson');

        await buttonOf(modals[0], 'cityjson').click();
        expect(win.CityJsonExport.fromPlanFile).toHaveBeenCalledWith(expect.any(Object), {
            proj4: win.proj4, crs: expect.objectContaining({ code: 3765 })
        });
        expect(downloads[1].name).toBe('trg-epsg3765.city.json');
    });
});
