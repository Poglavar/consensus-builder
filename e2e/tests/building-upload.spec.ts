// Exercise real glTF parsing and upload independently of the optional WebGL preview.
import { readFileSync } from 'node:fs';
import { test, expect } from '../helpers/fixtures';
import { createBuildingGlb } from '../helpers/model-fixture';

const index = readFileSync('../frontend/index.html', 'utf8');
const bootstrap = index.slice(index.indexOf('<script type="importmap">'), index.indexOf('// 2D-coupled files'));
const scripts = bootstrap.slice(0, bootstrap.lastIndexOf('<script>'));
const building = readFileSync('../test-assets/test-building.glb');
const lBuilding = createBuildingGlb('l');
const courtyardBuilding = createBuildingGlb('courtyard');

async function openImporter(page: any, failure = 'none') {
  await page.route('**/upload-test', route => route.fulfill({ contentType: 'text/html', body:
    `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/css/primitives.css"><link rel="stylesheet" href="/css/modals.css">${scripts}</head><body></body></html>` }));
  await page.goto('/upload-test');
  // The app's main bundle provides the shared busy spinner on the confirm button and the optional
  // tool loader that fetches js/model-upload.js for the upload itself.
  await page.addScriptTag({ url: '/js/ui/busy-control.js' });
  await page.addScriptTag({ url: '/js/optional-tools-loader.js' });
  await page.addScriptTag({ url: '/js/device-models.js' });
  await page.addScriptTag({ url: '/js/building-model-geometry.js' });
  await page.addScriptTag({ url: '/js/building-upload.js' });
  await page.evaluate(async (mode: string) => {
    const w = window as any;
    await w.whenThreeReady();
    if (mode === 'constructor') w.THREE.WebGLRenderer = class { constructor() { throw new Error('WebGL unavailable'); } };
    if (mode === 'render') {
      const Renderer = w.THREE.WebGLRenderer;
      w.THREE.WebGLRenderer = class extends Renderer {
        constructor(options: any) { super(options); this.render = () => { throw new Error('Draw failed'); }; }
      };
    }
    w.getBackendBase = () => location.origin;
    w.createSingleBuildingFromUpload = (data: any) => { w.importedBuilding = data; return true; };
    w.BuildingUpload.open({ blockName: 'Test block', parcelIds: ['test-parcel'] });
  }, failure);
}

for (const failure of ['none', 'constructor', 'render', 'context loss']) {
  test(`uploads a parsed GLB with preview: ${failure}`, async ({ page }) => {
    if (failure === 'constructor') await page.setViewportSize({ width: 375, height: 812 });
    let uploaded: any;
    await page.route('**/models', async route => {
      uploaded = route.request().postDataJSON();
      await route.fulfill({ json: { modelUrl: '/uploads/models/building.glb' } });
    });
    await openImporter(page, failure);
    await page.locator('#building-upload-file').setInputFiles('../test-assets/test-building.glb');
    await expect(page.locator('#building-upload-confirm')).toBeEnabled({ timeout: 20_000 });
    await expect(page.locator('#building-upload-status')).toContainText('Footprint 16m × 20m, height 16m');
    if (failure === 'context loss') {
      await page.locator('#building-upload-3d canvas').evaluate(canvas => canvas.dispatchEvent(new Event('webglcontextlost')));
    }
    if (failure !== 'none') {
      await expect(page.locator('#building-upload-3d')).toContainText('You can still use this building.');
      await expect(page.locator('#building-upload-3d canvas')).toHaveCount(0);
      const preview = await page.locator('#building-upload-3d').boundingBox();
      const dialog = await page.locator('#building-upload-container').boundingBox();
      expect(preview!.x + preview!.width).toBeLessThanOrEqual(dialog!.x + dialog!.width);
    } else {
      await expect(page.locator('#building-upload-3d canvas')).toBeVisible();
    }
    await page.locator('input[name="building-upload-storage"][value="public"]').check();
    await page.locator('#building-upload-confirm').click();
    await expect(page.locator('#building-upload-modal')).toHaveCount(0);
    expect(uploaded.fileName).toBe('test-building.glb');
    expect(Buffer.from(uploaded.modelData.split(',')[1], 'base64')).toEqual(building);
    expect(await page.evaluate(() => (window as any).importedBuilding)).toMatchObject({
      width: 16, length: 20, height: 16, modelName: 'test-building.glb',
      modelUrl: '/uploads/models/building.glb', blockName: 'Test block', parcelIds: ['test-parcel']
    });
  });
}

test('invalid and empty models remain blocked without trying to create a preview', async ({ page }) => {
  await openImporter(page, 'constructor');
  await page.locator('#building-upload-file').setInputFiles({ name: 'invalid.glb', mimeType: 'model/gltf-binary', buffer: Buffer.from('invalid') });
  await expect(page.locator('#building-upload-status')).toContainText('Could not read this file');
  await expect(page.locator('#building-upload-confirm')).toBeDisabled();
  await page.locator('#building-upload-file').setInputFiles({ name: 'empty.gltf', mimeType: 'model/gltf+json',
    buffer: Buffer.from(JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [] }] })) });
  await expect(page.locator('#building-upload-status')).toContainText('no visible geometry');
  await expect(page.locator('#building-upload-confirm')).toBeDisabled();
  await expect(page.locator('#building-upload-3d')).toBeEmpty();
});

test('a failed GLB upload keeps the selected file and retries without reopening the chooser', async ({ page }) => {
  let uploads = 0;
  let successfulBody: any;
  await page.route('**/models', async route => {
    uploads += 1;
    if (uploads === 1) return route.abort('connectionrefused');
    successfulBody = route.request().postDataJSON();
    return route.fulfill({ json: { modelUrl: '/uploads/models/retried-building.glb' } });
  });
  await openImporter(page);
  const input = page.locator('#building-upload-file');
  await input.setInputFiles('../test-assets/test-building.glb');
  const confirm = page.locator('#building-upload-confirm');
  await page.locator('input[name="building-upload-storage"][value="public"]').check();
  const status = page.locator('#building-upload-status');
  await expect(confirm).toBeEnabled({ timeout: 20_000 });
  await confirm.click();

  await expect(status).toHaveText('The model could not be uploaded. Check the connection and try again; your file is still selected.');
  await expect(status).toHaveAttribute('data-tone', 'error');
  await expect(confirm).toBeEnabled();
  await expect(input).toHaveValue(/test-building\.glb/);
  await expect(page.locator('#building-upload-modal')).toBeVisible();
  expect(await page.evaluate(() => (window as any).importedBuilding)).toBeUndefined();
  await expect.poll(() => uploads).toBe(1);

  // Retry from the still-open dialog; the selected file is uploaded again without choosing it again.
  await confirm.click();
  await expect.poll(() => uploads).toBe(2);
  await expect(page.locator('#building-upload-modal')).toHaveCount(0);
  expect(successfulBody.fileName).toBe('test-building.glb');
  expect(await page.evaluate(() => (window as any).importedBuilding)).toMatchObject({
    width: 16, length: 20, height: 16, modelName: 'test-building.glb',
    modelUrl: '/uploads/models/retried-building.glb', blockName: 'Test block', parcelIds: ['test-parcel']
  });
});

test('a refused GLB upload reports 403 and retains the file for retry', async ({ page }) => {
  let uploads = 0;
  await page.route('**/models', route => {
    uploads++;
    return uploads === 1
      ? route.fulfill({ status: 403, json: { error: 'Forbidden' } })
      : route.fulfill({ json: { modelUrl: '/uploads/models/retried-building.glb' } });
  });
  await openImporter(page);
  const input = page.locator('#building-upload-file');
  await input.setInputFiles('../test-assets/test-building.glb');
  const confirm = page.locator('#building-upload-confirm');
  await page.locator('input[name="building-upload-storage"][value="public"]').check();
  await expect(confirm).toBeEnabled({ timeout: 20_000 });
  await confirm.click();
  await expect(page.locator('#building-upload-status')).toHaveText('The server refused this upload (403). Your file is still selected.');
  await expect(input).toHaveValue(/test-building\.glb/);
  await expect(confirm).toBeEnabled();
  expect(await page.evaluate(() => (window as any).importedBuilding)).toBeUndefined();
  await confirm.click();
  await expect(page.locator('#building-upload-modal')).toHaveCount(0);
  expect(uploads).toBe(2);
});

test('late parse callbacks cannot replace a newer file or reopen a closed dialog', async ({ page }) => {
  await openImporter(page, 'constructor');
  await page.evaluate(() => {
    const w = window as any;
    const parse = w.THREE.GLTFLoader.prototype.parse;
    w.finishParsing = [];
    w.THREE.GLTFLoader.prototype.parse = function (data: any, path: any, onLoad: any, onError: any) {
      return parse.call(this, data, path, (model: any) => w.finishParsing.push(() => onLoad(model)), onError);
    };
  });
  const input = page.locator('#building-upload-file');
  await input.setInputFiles({ name: 'older.glb', mimeType: 'model/gltf-binary', buffer: building });
  await expect.poll(() => page.evaluate(() => (window as any).finishParsing.length)).toBe(1);
  await input.setInputFiles({ name: 'newer.glb', mimeType: 'model/gltf-binary', buffer: building });
  await expect.poll(() => page.evaluate(() => (window as any).finishParsing.length)).toBe(2);
  await page.evaluate(() => { const callbacks = (window as any).finishParsing; callbacks[1](); callbacks[0](); });
  await expect(page.locator('#building-upload-status')).toContainText('newer.glb');
  await expect(page.locator('#building-upload-confirm')).toBeEnabled();

  await input.setInputFiles({ name: 'closed.glb', mimeType: 'model/gltf-binary', buffer: building });
  await expect.poll(() => page.evaluate(() => (window as any).finishParsing.length)).toBe(3);
  await page.locator('#building-upload-close').click();
  await page.evaluate(() => (window as any).finishParsing[2]());
  await expect(page.locator('#building-upload-modal')).toHaveCount(0);
});

function ringArea(ring: number[][]) {
  return Math.abs(ring.reduce((sum, point, i) => {
    const next = ring[(i + 1) % ring.length];
    return sum + point[0] * next[1] - next[0] * point[1];
  }, 0)) / 2;
}

test('worker derives a concave L footprint and preserves a courtyard ring', async ({ page }) => {
  let imported: any;
  await page.route('**/models', route => route.fulfill({ json: { modelUrl: '/uploads/models/outline.glb' } }));
  await openImporter(page, 'constructor');
  await page.locator('#building-upload-file').setInputFiles({ name: 'l.glb', mimeType: 'model/gltf-binary', buffer: lBuilding });
  await expect(page.locator('#building-upload-confirm')).toBeEnabled({ timeout: 20_000 });
  await page.locator('input[name="building-upload-storage"][value="public"]').check();
  await page.locator('#building-upload-confirm').click();
  await expect(page.locator('#building-upload-modal')).toHaveCount(0);
  imported = await page.evaluate(() => (window as any).importedBuilding.footprint);
  expect(imported.type).toBe('Polygon');
  expect(imported.coordinates).toHaveLength(1);
  const ring = imported.coordinates[0] as number[][];
  expect(ringArea(ring)).toBeCloseTo(240, 3);
  const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
  expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(16, 3);
  expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(20, 3);
  expect(ring.some(p => Math.abs(p[0]) < 0.01 && Math.abs(p[1]) < 0.01)).toBe(true);
  expect(ring.some(p => Math.abs(p[0] - 4) < 0.01 && Math.abs(p[1] + 4) < 0.01)).toBe(false);

  await page.evaluate(() => (window as any).BuildingUpload.open({ parcelIds: ['test-parcel'] }));
  await page.locator('#building-upload-file').setInputFiles({ name: 'courtyard.glb', mimeType: 'model/gltf-binary', buffer: courtyardBuilding });
  await expect(page.locator('#building-upload-confirm')).toBeEnabled({ timeout: 20_000 });
  await page.locator('input[name="building-upload-storage"][value="public"]').check();
  await page.locator('#building-upload-confirm').click();
  await expect(page.locator('#building-upload-modal')).toHaveCount(0);
  const courtyard = await page.evaluate(() => (window as any).importedBuilding.footprint);
  expect(courtyard.type).toBe('Polygon');
  expect(courtyard.coordinates).toHaveLength(2);
  expect(ringArea(courtyard.coordinates[0])).toBeCloseTo(320, 3);
  expect(ringArea(courtyard.coordinates[1])).toBeCloseTo(56, 3);
});

test('disconnected projected model explains the failure and blocks confirmation', async ({ page }) => {
  await openImporter(page, 'constructor');
  await page.locator('#building-upload-file').setInputFiles({ name: 'separate.glb', mimeType: 'model/gltf-binary',
    buffer: createBuildingGlb('disconnected') });
  await expect(page.locator('#building-upload-status')).toContainText('This model contains separate parts', { timeout: 20_000 });
  await expect(page.locator('#building-upload-confirm')).toBeDisabled();
  await expect(page.locator('#building-upload-modal')).toBeVisible();
});

test('an IFC building converts to a GLB that stands where its georeference puts it', async ({ page }) => {
  let uploaded: any;
  await page.route('**/models', async route => {
    uploaded = route.request().postDataJSON();
    await route.fulfill({ json: { modelUrl: '/uploads/models/ifc-building.glb' } });
  });
  await openImporter(page);
  await page.addScriptTag({ url: '/vendor/proj4-2.22.0/proj4.js' });
  // web-ifc loads from the CDN on the first IFC file.
  await page.locator('#building-upload-file').setInputFiles('../test-assets/test-building.ifc');
  await expect(page.locator('#building-upload-confirm')).toBeEnabled({ timeout: 45_000 });
  await expect(page.locator('#building-upload-status')).toContainText('Footprint 12m × 8m, height 6.6m');
  await page.locator('input[name="building-upload-storage"][value="public"]').check();
  await page.locator('#building-upload-confirm').click();
  await expect(page.locator('#building-upload-modal')).toHaveCount(0);
  expect(uploaded.fileName).toBe('test-building.glb');
  expect(Buffer.from(uploaded.modelData.split(',')[1], 'base64').subarray(0, 4).toString()).toBe('glTF');
  const imported = await page.evaluate(() => (window as any).importedBuilding);
  expect(imported).toMatchObject({ width: 12, length: 8, height: 6.6, modelName: 'test-building.ifc', modelUrl: '/uploads/models/ifc-building.glb' });
  expect(imported.placement.source).toBe('map-conversion');
  expect(imported.placement.center.lng).toBeCloseTo(77.02224, 4);
  expect(imported.placement.center.lat).toBeCloseTo(43.61216, 4);
});

test('keeps the model on this device by default and uploads nothing', async ({ page }) => {
  let uploads = 0;
  await page.route('**/models', route => { uploads++; return route.fulfill({ json: { modelUrl: '/uploads/models/never.glb' } }); });
  await openImporter(page);
  const device = page.getByRole('radio', { name: /Only on this device/ });
  await expect(device).toBeChecked();
  await expect(page.getByRole('radio', { name: /Upload it now/ })).not.toBeChecked();
  await page.locator('#building-upload-file').setInputFiles('../test-assets/test-building.glb');
  await expect(page.locator('#building-upload-confirm')).toBeEnabled({ timeout: 20_000 });
  await page.locator('#building-upload-confirm').click();
  await expect(page.locator('#building-upload-modal')).toHaveCount(0);
  expect(uploads).toBe(0);
  const imported = await page.evaluate(() => (window as any).importedBuilding);
  expect(imported.modelUrl).toMatch(/^device-model:sha256-[0-9a-f]{64}$/);
  // The bytes are in this browser's IndexedDB, under their hash.
  const kept = await page.evaluate(async ref => {
    const row = await (window as any).DeviceModels.load(ref);
    return row && Array.from(new Uint8Array(await row.blob.arrayBuffer()));
  }, imported.modelUrl);
  expect(Buffer.from(kept)).toEqual(building);
});

test('choosing upload and then this device again keeps the model on this device', async ({ page }) => {
  let uploads = 0;
  await page.route('**/models', route => { uploads++; return route.fulfill({ json: { modelUrl: '/uploads/models/never.glb' } }); });
  await openImporter(page);
  const device = page.getByRole('radio', { name: /Only on this device/ });
  const upload = page.getByRole('radio', { name: /Upload it now/ });
  await upload.check();
  await expect(device).not.toBeChecked();
  await device.check();
  await expect(device).toBeChecked();
  await expect(upload).not.toBeChecked();
  await page.locator('#building-upload-file').setInputFiles('../test-assets/test-building.glb');
  await expect(page.locator('#building-upload-confirm')).toBeEnabled({ timeout: 20_000 });
  await page.locator('#building-upload-confirm').click();
  await expect(page.locator('#building-upload-modal')).toHaveCount(0);
  expect(uploads).toBe(0);
  const imported = await page.evaluate(() => (window as any).importedBuilding);
  expect(imported.modelUrl).toMatch(/^device-model:sha256-[0-9a-f]{64}$/);
});
