import { test, expect } from '../helpers/fixtures';
import { clickSheetButton, waitForMapReady } from '../helpers/app';
import { installAreaMonitorSpaFallback } from '../helpers/mocks/area-monitor-server';
import { followLink } from '../helpers/links';

// Watched areas (draw controls and the monitor list) live in the Activity sheet since fbe3758d.
async function openWatchedAreas(page: import('@playwright/test').Page) {
  await clickSheetButton(page, 'activity-button');
  await page.locator('#activity-watched-tab').click();
  await expect(page.locator('#activity-sheet [data-section="areaMonitor"]')).toBeVisible();
}
// The address follows the map as ?at= (map-core.js), so a route is checked by path and city only.
async function expectRoute(page: import('@playwright/test').Page, pathname: string, city: string) {
  await expect.poll(() => {
    const url = new URL(page.url());
    return { pathname: url.pathname, city: url.searchParams.get('city') };
  }).toEqual({ pathname, city });
}

test.describe('Area monitor @features', () => {
  for (const width of [1280, 390]) {
    test(`watched list fills the panel and scrolls beneath its controls at ${width}px`, async ({ mockApi: page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.route(url => url.pathname.endsWith('/area-monitors'), route => route.fulfill({ json: {
        monitors: Array.from({ length: 30 }, (_, i) => ({
          id: i + 1, name: `Watched area ${i + 1}`, parcelCount: 3, createdAt: '2026-10-23T10:00:00Z',
        })),
      } }));
      await page.goto('/?city=zg&reduceMotion=1');
      await waitForMapReady(page);
      await openWatchedAreas(page);
      const list = page.locator('#activity-watched-areas-list .area-monitor-list-items');
      await expect(list.locator('.area-monitor-list-item')).toHaveCount(30);
      const measure = () => list.evaluate(node => {
        const pane = document.querySelector('#activity-watched-pane')!;
        const filter = document.querySelector('#activity-watched-areas-list .area-monitor-list-filter')!;
        return { bottomGap: pane.getBoundingClientRect().bottom - node.getBoundingClientRect().bottom,
          height: node.clientHeight, viewport: innerHeight, content: node.scrollHeight, paneScroll: pane.scrollTop,
          filterTop: filter.getBoundingClientRect().top };
      });
      const before = await measure();
      expect(Math.abs(before.bottomGap)).toBeLessThanOrEqual(2);
      expect(before.height).toBeGreaterThan(before.viewport * 0.34);
      expect(before.content).toBeGreaterThan(before.height);
      await list.evaluate(node => { node.scrollTop = node.scrollHeight; });
      await expect(list.locator('.area-monitor-list-item').last()).toBeInViewport();
      expect((await measure()).filterTop).toBe(before.filterTop);
      expect((await measure()).paneScroll).toBe(0);
    });
  }

  // The list answers in pages of at most 200 (GET /area-monitors?limit=&offset=); the panel reads them all.
  test('the watched list reads every page of a list longer than one page', async ({ mockApi: page }) => {
    const all = Array.from({ length: 530 }, (_, i) => ({ id: i + 1, name: `Watched area ${i + 1}`, parcelCount: 1, createdAt: '2026-10-23T10:00:00Z' }));
    const asked: string[] = [];
    await page.route(url => url.pathname.endsWith('/area-monitors'), route => {
      const url = new URL(route.request().url());
      asked.push(url.search);
      const limit = Math.min(200, Number(url.searchParams.get('limit') || 100)), offset = Number(url.searchParams.get('offset') || 0);
      return route.fulfill({ json: { monitors: all.slice(offset, offset + limit) } });
    });
    await page.goto('/?city=zg&reduceMotion=1');
    await waitForMapReady(page);
    await openWatchedAreas(page);
    await expect(page.locator('#activity-watched-areas-list .area-monitor-list-item')).toHaveCount(530);
    expect(asked.slice(0, 3)).toEqual(['?limit=200&offset=0', '?limit=200&offset=200', '?limit=200&offset=400']);
  });

  test('draw control enters and Escape exits real polygon drawing mode', async ({ mockApi: page }) => {
    await page.goto('/?city=zg');
    await waitForMapReady(page);
    await openWatchedAreas(page);
    const draw = page.locator('#areaMonitorDrawButton');
    await draw.click();
    await expect(draw).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.leaflet-container').first()).toHaveCSS('cursor', 'crosshair');
    await page.keyboard.press('Escape');
    await expect(draw).toHaveAttribute('aria-pressed', 'false');
  });

  test('a monitor link opens only its detail panel, which can be minimized and closed', async ({ mockApi: page }) => {
    await installAreaMonitorSpaFallback(page);
    await page.goto('/monitors/1?city=zg');
    await waitForMapReady(page);
    const panel = page.locator('#map-container #area-monitor-detail-panel');
    await expect(panel).toBeVisible();
    await expect(page.locator('#activity-sheet')).toBeHidden();
    await expect(panel.locator('.panel-header h3')).toHaveText('Zapadni Jarunski Most');
    await expect(panel.locator('.area-monitor-detail-summary__percent')).toHaveText('33%');
    // Two measures of what is acquired: parcels and area inside the outline.
    await expect(panel.locator('.area-monitor-detail-summary__meta')).toHaveText([/1 \/ 3 parcels/, /2,000 \/ 6,000.m² of area, 33%/]);
    const cost = panel.locator('.area-monitor-detail-cost');
    await expect(cost.locator('.area-monitor-detail-cost__value')).toHaveText(/^1,234,567.EUR$/);
    await expect(cost.locator('.area-monitor-detail-cost__notes li')).toHaveText([/^2 private parcels/, /^1 buildings the outline crosses/, /^of them 1 in blocks PPV gives no flat price/]);
    await expect(cost.locator('.area-monitor-detail-cost__source')).toContainText('2025–2026');
    await expect(panel.locator('.area-monitor-detail-links a')).toHaveCount(2);
    await expect(panel.locator('#am-share')).toBeVisible();
    const minimize = panel.locator('#am-detail-minimize');
    await minimize.click();
    await expect(panel).toHaveClass(/is-minimized/);
    await expect(panel.locator('.panel-body')).toBeHidden();
    await minimize.click();
    await expect(panel.locator('.panel-body')).toBeVisible();
    await panel.locator('#am-detail-close').click();
    await expect(page.locator('#area-monitor-detail-panel')).toHaveCount(0);
    await expectRoute(page, '/', 'zg');
  });

  // The monitor's own sources (helpers/mocks/api-routes.ts sampleAreaMonitorDetail) open in a new window.
  test('a monitor\'s EOJN and SkyscraperCity links open the monitor\'s own addresses', async ({ mockApi: page }) => {
    await installAreaMonitorSpaFallback(page);
    await page.goto('/monitors/1?city=zg');
    await waitForMapReady(page);
    const links = page.locator('#map-container #area-monitor-detail-panel .area-monitor-detail-links');
    await followLink(page, links.getByRole('link', { name: 'EOJN' }), 'https://example.com/eojn/jarun');
    await followLink(page, links.getByRole('link', { name: 'SkyscraperCity' }), 'https://example.com/forum/jarun');
  });

  test('/monitors/ opens the monitor list, and a monitor opened from it is /monitors/<n>', async ({ mockApi: page }) => {
    await installAreaMonitorSpaFallback(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/monitors/?city=zg&reduceMotion=1');
    await waitForMapReady(page);
    await expect(page.locator('#activity-sheet')).toBeVisible();
    await expect(page.locator('#activity-watched-tab')).toHaveAttribute('aria-selected', 'true');
    const list = page.locator('#activity-watched-areas-list');
    await expect(list).toContainText('Zapadni Jarunski Most');
    // A known path: no "no page here" marking.
    await expect(page.locator('meta[name="robots"][content="noindex"]')).toHaveCount(0);
    await list.getByRole('button', { name: 'Open Zapadni Jarunski Most', exact: true }).click();
    // A monitor link is the path alone (routing.js buildMonitorUrl), as from any other list.
    await expect.poll(() => new URL(page.url()).pathname).toBe('/monitors/1');
    await expect(page.locator('#area-monitor-detail-panel')).toBeVisible();
    // Back returns to the list.
    await page.goBack();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/monitors/');
    await expect(page.locator('#area-monitor-detail-panel')).toHaveCount(0);
    await expect(page.locator('#activity-sheet')).toBeVisible();
    await expect(list).toContainText('Zapadni Jarunski Most');
  });

  test('list opens from Tools and an item\'s open arrow follows the actual monitor route', async ({ mockApi: page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/?city=zg');
    await waitForMapReady(page);
    await openWatchedAreas(page);
    // The list is inline in the Activity sheet now (fbe3758d), not a modal behind a List button.
    const list = page.locator('#activity-watched-areas-list');
    await expect(list).toBeVisible();
    await expect(list).toContainText('Zapadni Jarunski Most');
    await expect(list).toContainText('Vukovarska Corridor');
    // A row beside the map opens nothing itself (an object-list item); its arrow opens the area.
    const row = list.locator('.area-monitor-list-item').filter({ hasText: 'Zapadni Jarunski Most' });
    await row.locator('.cb-option__title').click();
    await expect(page).not.toHaveURL(/\/monitors\/1$/);
    await list.getByRole('button', { name: 'Open Zapadni Jarunski Most', exact: true }).click();
    await expect(page).toHaveURL(/\/monitors\/1$/);
    expect(await page.evaluate(() => (window as any).CityConfigManager.getCurrentCityId())).toBe('zagreb');
    await expect(page.locator('#area-monitor-detail-panel')).toBeVisible();
    await expect(page.locator('#area-monitor-list-modal')).toHaveCount(0);
    // On a phone the sheet folds away so the selected area has the map.
    await expect(page.locator('#activity-sheet')).toBeHidden();
  });

  test('a phone drag minimizes the monitor and leaves it open until explicitly closed', async ({ mockApi: page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installAreaMonitorSpaFallback(page);
    await page.goto('/monitors/1?city=zg&reduceMotion=1');
    await waitForMapReady(page);

    const panel = page.locator('#area-monitor-detail-panel');
    const handle = panel.locator('.mobile-dock-sheet-handle');
    await expect(handle).toHaveAccessibleName('Resize panel. Drag to the bottom to minimize.');
    const start = (await handle.boundingBox())!;
    const expandedHeight = (await panel.boundingBox())!.height;
    const point = { x: start.x + start.width / 2, y: start.y + start.height / 2 };
    const touch = await page.context().newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, y: 800 }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

    await expect(panel).toHaveClass(/is-minimized/);
    await expect(panel.getByRole('heading', { name: 'Zapadni Jarunski Most' })).toBeInViewport();
    await expect(panel.locator('.panel-body')).toBeHidden();
    await expect(handle).toBeHidden();
    await expectRoute(page, '/monitors/1', 'zg');

    const expand = panel.getByRole('button', { name: 'Expand', exact: true });
    const close = panel.getByRole('button', { name: 'Close', exact: true });
    await expect(expand).toBeInViewport();
    expect((await close.boundingBox())!.height).toBeGreaterThanOrEqual(32);
    await expect.poll(() => panel.evaluate(element => {
      const dock = document.getElementById('map-shell-bottom-right')!;
      return dock.getBoundingClientRect().top - element.getBoundingClientRect().bottom;
    })).toBeGreaterThanOrEqual(0);

    await expand.focus();
    await page.keyboard.press('Enter');
    await expect(panel.locator('.panel-body')).toBeVisible();
    await expect(panel.locator('#am-detail-minimize')).toHaveAttribute('aria-expanded', 'true');
    expect((await panel.boundingBox())!.height).toBeCloseTo(expandedHeight, 0);
    await close.click();
    await expect(panel).toHaveCount(0);
    await expectRoute(page, '/', 'zg');
  });

  test('wrong-city route can be cancelled without rendering or changing city', async ({ mockApi: page }) => {
    await installAreaMonitorSpaFallback(page);
    await page.goto('/monitors/1?city=bg');
    await waitForMapReady(page);
    const prompt = page.getByRole('alertdialog').filter({ hasText: /created for Zagreb.*current city is Belgrade/s });
    await expect(prompt).toBeVisible();
    await prompt.getByRole('button', { name: /cancel/i }).click();
    await expectRoute(page, '/', 'bg');
    await expect(page.locator('#area-monitor-detail-panel')).toHaveCount(0);
    await expect(page.locator('#area-monitor-list-modal')).toHaveCount(0);
  });
});
