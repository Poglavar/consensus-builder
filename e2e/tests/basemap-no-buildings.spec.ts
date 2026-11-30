import { test, expect } from '../helpers/fixtures';
import { waitForMapReady } from '../helpers/app';
import { followLink } from '../helpers/links';

// "OpenStreetMap, no buildings": OpenFreeMap's vector tiles drawn in the browser, chosen in the Layers
// sheet or through the offer that appears when a city's own buildings (New York's survey here) are
// shown over a map that draws its own. OpenFreeMap is served locally: its TileJSON names a test build
// whose tiles are empty vector tiles, so the map draws its ground colour and nothing else.
async function serveOpenFreeMap(page: import('@playwright/test').Page, { failing = false } = {}): Promise<string[]> {
  const tileRequests: string[] = [];
  await page.route('https://tiles.openfreemap.org/planet', route => failing
    ? route.fulfill({ status: 503, body: 'unavailable' })
    : route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ tilejson: '3.0.0', tiles: ['https://tiles.openfreemap.org/test-build/{z}/{x}/{y}.pbf'], maxzoom: 14 }) }));
  await page.route('https://tiles.openfreemap.org/test-build/**', route => {
    tileRequests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'application/x-protobuf', body: Buffer.alloc(0) });
  });
  return tileRequests;
}

const basemapKey = (page: import('@playwright/test').Page) => page.evaluate(() => (window as any).BasemapManager.getCurrentBasemapKey());
const drawnTiles = (page: import('@playwright/test').Page) => page.evaluate(() => document.querySelectorAll('.leaflet-tile-pane canvas').length);

test.describe('OpenStreetMap, no buildings @features', () => {
  // New York's parcel register is the local API, which the fixture leaves unanswered. A failed load
  // opens the parcel recovery dialog over the map once its retries run out, so answer it empty.
  test.beforeEach(async ({ mockApi: page }) => {
    await page.route('**/parcel-nyc?**', route => route.fulfill({ json: { type: 'FeatureCollection', features: [] } }));
  });

  test('the base-map select draws OpenFreeMap tiles and keeps the choice', async ({ mockApi: page }) => {
    const tileRequests = await serveOpenFreeMap(page);
    await page.goto('/');
    await waitForMapReady(page);
    const select = page.locator('#tile-source-select');
    await expect(select.locator('option[value="openfreemap"]')).toHaveText('OpenStreetMap, no buildings');

    await page.evaluate(() => {
      const select = document.getElementById('tile-source-select') as HTMLSelectElement;
      select.value = 'openfreemap';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect.poll(() => drawnTiles(page)).toBeGreaterThan(0);
    expect(tileRequests.length).toBeGreaterThan(0);
    expect(await basemapKey(page)).toBe('openfreemap');
    // No raster tiles remain under it.
    expect(await page.evaluate(() => document.querySelectorAll('.leaflet-tile-pane img.leaflet-tile').length)).toBe(0);
    expect(await page.evaluate(() => (window as any).BasemapManager.getCurrentAttribution())).toContain('OpenFreeMap');
    const creditsToggle = page.locator('.map-credits-control .map-credits-toggle');
    const creditsPopover = page.locator('#map-credits-popover');
    await expect(creditsToggle).toHaveText('Map data');
    await expect(creditsToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(creditsPopover).toBeHidden();
    await creditsToggle.click();
    await expect(creditsToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(creditsPopover).toBeVisible();
    await expect(creditsPopover).toContainText('OpenFreeMap');
    await expect(creditsPopover).toContainText('OpenMapTiles');
    await expect(creditsPopover).toContainText('OpenStreetMap');
    await followLink(page, creditsPopover.getByRole('link', { name: 'OpenFreeMap' }), 'https://openfreemap.org/');
    await expect(creditsPopover).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(creditsPopover).toBeHidden();
    await expect(creditsToggle).toHaveAttribute('aria-expanded', 'false');

    // waitForMapReady waits for image tiles, which a vector map has none of.
    await page.reload();
    await page.waitForFunction(() => !!(window as any).BasemapManager?.getCurrentBasemapKey());
    await expect.poll(() => basemapKey(page)).toBe('openfreemap');
    await expect.poll(() => drawnTiles(page)).toBeGreaterThan(0);
  });

  test('an OpenFreeMap outage falls back to OpenStreetMap and says so', async ({ mockApi: page }) => {
    await serveOpenFreeMap(page, { failing: true });
    await page.goto('/');
    await waitForMapReady(page);
    await page.evaluate(() => (window as any).BasemapManager.applyBasemap((window as any).map, 'openfreemap'));
    await expect.poll(() => basemapKey(page)).toBe('openstreetmap');
    await expect(page.locator('#tile-source-select')).toHaveValue('openstreetmap');
  });

  test('the offer switches the map under a city\'s own buildings and takes it back when they are hidden', async ({ mockApi: page }) => {
    await serveOpenFreeMap(page);
    // The fixture answers the offer Not now in every city; this spec is about the offer itself.
    await page.addInitScript(() => localStorage.removeItem('cb_basemap_offer_declined'));
    await page.goto('/');
    await waitForMapReady(page);
    const offer = page.locator('#basemap-offer');
    await expect(offer).toHaveCount(0);

    await page.evaluate(() => (window as any).PlanningViews.setBuiltVisible(true));
    await expect(offer).toBeVisible();
    await expect(offer).toContainText('Switch to “OpenStreetMap, no buildings”?');
    await offer.getByRole('button', { name: 'Switch map' }).click();
    await expect.poll(() => basemapKey(page)).toBe('openfreemap');
    await expect(offer).toHaveCount(0);
    await expect.poll(() => drawnTiles(page)).toBeGreaterThan(0);

    await page.evaluate(() => (window as any).PlanningViews.setBuiltVisible(false));
    await expect.poll(() => basemapKey(page)).toBe('openstreetmap');

    // Not now is remembered for the city.
    await page.evaluate(() => (window as any).PlanningViews.setBuiltVisible(true));
    await offer.getByRole('button', { name: 'Not now' }).click();
    await expect(offer).toHaveCount(0);
    await page.evaluate(() => { const views = (window as any).PlanningViews; views.setBuiltVisible(false); views.setBuiltVisible(true); });
    await page.evaluate(() => new Promise(resolve => queueMicrotask(() => resolve(null))));
    await expect(offer).toHaveCount(0);
    expect(await basemapKey(page)).toBe('openstreetmap');
  });
});
