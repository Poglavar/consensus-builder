import { test, expect } from '../helpers/fixtures';
import { waitForMapReady, zoomToParcelLevel } from '../helpers/app';
import { selectors } from '../helpers/selectors';
import { selectNativeOption } from '../helpers/controls';
import { setExistingBuildings } from '../helpers/runtime';

// The fixture defaults to New York. Keep its normal cadastral startup deterministic without
// depending on the developer's local parcel API; the polygon sits around the configured map center.
async function mockNewYorkParcels(page: import('@playwright/test').Page): Promise<void> {
  await page.route('**/parcel-nyc**', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: { parcelId: 'US-NY-100001', parcel_id: '100001', calculatedArea: 400 },
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [-74.0062, 40.7126], [-74.0058, 40.7126],
            [-74.0058, 40.7130], [-74.0062, 40.7130],
            [-74.0062, 40.7126],
          ]],
        },
      }],
    }),
  }));
}

/**
 * Basemap selector and layer toggling — tile source switching, building layer visibility, city and
 * data-source choice. Since the sidebar became the map shell (design-language.md) the data-source
 * selects live in the Settings sheet (Data & maintenance), the base-map select and the buildings
 * toggle in the Layers sheet (base map moved there in fbe3758d), and the city select was replaced by the search box's city results; the UI tests
 * below go through those sheets the way a visitor does.
 */

test.describe('Basemap and layer controls @features', () => {
  test('the Layers sheet base-map select switches the tile source', async ({ mockApi: page }) => {
    await mockNewYorkParcels(page);
    await page.goto('/');
    await waitForMapReady(page);

    await page.locator(selectors.layersButton).click();
    await page.locator(`${selectors.layersSheet} [data-section="base-map"] > summary`).click();
    const select = page.locator(`${selectors.layersSheet} #tile-source-select`);
    await expect(select).toBeVisible();
    // Should have at least OpenStreetMap and MapTiler
    await expect(select.locator('option[value="openstreetmap"]')).toHaveCount(1);
    await expect(select.locator('option[value="maptiler"]')).toHaveCount(1);

    const tileUrl = () => page.evaluate(() => (window as any).baseTileLayer?._url ?? null);
    const before = await select.inputValue();
    const beforeUrl = await tileUrl();
    const next = before === 'openstreetmap' ? 'maptiler' : 'openstreetmap';

    await selectNativeOption(select, next);
    // The change handler (basemap.js initBasemapSelector) must swap the live Leaflet base layer.
    await expect.poll(tileUrl).not.toBe(beforeUrl);
    await expect(select).toHaveValue(next);
  });

  // These two used to call a bare `window.applyBasemap`, which the app has not exposed since
  // basemap.js moved behind the `BasemapManager` namespace — so they skipped themselves on every
  // run and the basemap switch was in truth untested. They now call the real entry point.
  test('switching tile source updates map tiles', async ({ mockApi: page }) => {
    await page.goto('/');
    await waitForMapReady(page);

    // Record current tile URLs
    const beforeTiles = await page.evaluate(() => {
      const imgs = document.querySelectorAll('.leaflet-tile-pane img');
      return Array.from(imgs).slice(0, 3).map((img: any) => img.src);
    });

    // Switch to a different basemap programmatically
    const switched = await page.evaluate(() => {
      const w = window as any;
      const select = document.getElementById('tile-source-select') as HTMLSelectElement | null;
      const currentVal = select?.value ?? 'openstreetmap';
      const newVal = currentVal === 'openstreetmap' ? 'maptiler' : 'openstreetmap';

      w.BasemapManager.applyBasemap(w.map, newVal);
      return { from: currentVal, to: newVal };
    });

    // Tiles for the new source have to actually reach the tile pane.
    await expect
      .poll(async () => page.evaluate(() => {
        const imgs = document.querySelectorAll('.leaflet-tile-pane img');
        return Array.from(imgs).map((img: any) => img.src);
      }), { timeout: 15_000 })
      .not.toEqual(beforeTiles);

    const afterTiles = await page.evaluate(() => {
      const imgs = document.querySelectorAll('.leaflet-tile-pane img');
      return Array.from(imgs).slice(0, 3).map((img: any) => img.src);
    });
    expect(afterTiles.length).toBeGreaterThan(0);
    expect(afterTiles[0]).not.toBe(beforeTiles[0]);
    expect(switched.to).not.toBe(switched.from);
  });

  test('phone raster tiles overlap at fractional zoom without bright seams', async ({ mockApi: page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/?city=zg&at=45.765823375,15.977967678,15.97');
    await waitForMapReady(page);
    const tile = page.locator('#map .leaflet-tile-pane img.leaflet-tile').first();

    for (const [source, gridSize] of [['openstreetmap', 256], ['maptiler', 512]] as const) {
      await page.evaluate(key => {
        const w = window as any;
        w.BasemapManager.applyBasemap(w.map, key);
      }, source);
      await expect.poll(() => tile.evaluate((image: HTMLImageElement) => {
        const style = getComputedStyle(image);
        return [image.style.width, style.width, style.height, style.mixBlendMode];
      })).toEqual([`${gridSize}px`, `${gridSize + 1}px`, `${gridSize + 1}px`, 'normal']);
    }
  });

  test('applyBasemap syncs the tile source selector back to the applied key', async ({ mockApi: page }) => {
    await page.goto('/');
    await waitForMapReady(page);

    const result = await page.evaluate(() => {
      const w = window as any;
      // Start from maptiler so the switch back to openstreetmap is a real change, not a no-op.
      w.BasemapManager.applyBasemap(w.map, 'maptiler');
      const afterMaptiler = (document.getElementById('tile-source-select') as HTMLSelectElement | null)?.value ?? '';
      w.BasemapManager.applyBasemap(w.map, 'openstreetmap');
      const afterOsm = (document.getElementById('tile-source-select') as HTMLSelectElement | null)?.value ?? '';
      return { afterMaptiler, afterOsm };
    });

    expect(result.afterMaptiler).toBe('maptiler');
    expect(result.afterOsm).toBe('openstreetmap');
  });

  // Replaces "buildings checkbox exists" and a toggle test that set `checked` itself and then
  // asserted it had changed. Zagreb: New York hides the Buildings section.
  test('the Layers sheet buildings toggle fetches the buildings layer', async ({ mockApi: page }) => {
    await page.goto('/?city=zg');
    await waitForMapReady(page);
    // The building toggles are enabled only at parcel zoom (map-controls.js updateParcelsCheckboxByZoom).
    await zoomToParcelLevel(page);

    await page.locator(selectors.layersButton).click();
    await expect(page.locator('#layers-open-buildings')).toBeVisible();

    await page.evaluate(() => {
      const w = window as any;
      w.__fetchBuildingsCalls = [];
      w.fetchBuildings = (bounds: unknown, options: unknown) => {
        w.__fetchBuildingsCalls.push(options ?? null);
        return Promise.resolve();
      };
    });

    await page.locator('#layers-open-buildings').click();
    await expect(page.locator('#planning-views')).toBeVisible();
    await setExistingBuildings(page);
    await expect.poll(() => page.evaluate(() => (window as any).__fetchBuildingsCalls.length)).toBe(1);
    const options = await page.evaluate(() => (window as any).__fetchBuildingsCalls[0]);
    expect(options).toMatchObject({ announce: true });

    // Turning it off hides the layer; it must not fetch again.
    await setExistingBuildings(page, 'off');
    expect(await page.evaluate(() => (window as any).__fetchBuildingsCalls.length)).toBe(1);
  });

  // Was "city selector exists and is populated" (#city-select, removed with the search box).
  test('the search box lists configured cities and switches to the chosen one', async ({ mockApi: page }) => {
    await mockNewYorkParcels(page);
    await page.goto('/');
    await waitForMapReady(page);
    expect(await page.evaluate(() => (window as any).CityConfigManager.getCurrentCityId())).toBe('new_york');

    await page.locator('.map-search__icon-button').click();
    await page.locator(selectors.searchInput).fill('Belgrade');
    const result = page.locator(selectors.searchCityResult).filter({ hasText: 'Belgrade' });
    await expect(result).toHaveCount(1);

    await result.click();
    await page.waitForURL(/[?&]city=belgrade\b/);
    await waitForMapReady(page);
    expect(await page.evaluate(() => (window as any).CityConfigManager.getCurrentCityId())).toBe('belgrade');
  });

  test('Settings omits the data-source switch and leaves draft and local settings intact', async ({ mockApi: page }) => {
    await mockNewYorkParcels(page);
    await page.goto('/');
    await waitForMapReady(page);
    const source = await page.evaluate(() => {
      const w = window as any;
      localStorage.setItem('e2e-source-switch-sentinel', 'preserve');
      w.proposalStorage.addProposal({
        proposalId: 'e2e-source-switch-draft', title: 'Keep this draft', goal: 'park',
        cadastreParcelIds: ['US-NY-100001'],
      });
      return w.getCurrentDataSource();
    });

    await page.locator(selectors.settingsButton).click();
    await expect(page.locator(`${selectors.settingsSheet} #data-source-select`)).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).getCurrentDataSource())).toBe(source);
    await page.reload();
    await waitForMapReady(page);
    await page.locator(selectors.settingsButton).click();
    await expect(page.locator(`${selectors.settingsSheet} #data-source-select`)).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('e2e-source-switch-sentinel'))).toBe('preserve');
    expect(await page.evaluate(() => (window as any).proposalStorage.getProposal('e2e-source-switch-draft')?.title)).toBe('Keep this draft');
    expect(await page.evaluate(() => (window as any).getCurrentDataSource())).toBe(source);
  });
});
