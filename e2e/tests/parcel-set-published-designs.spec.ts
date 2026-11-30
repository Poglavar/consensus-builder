// Published designs on a parcel this browser holds no copy of (js/parcels/parcel-set-proposals.js):
// the parcel's Designs tab searches, filters by type, orders and pages them through the index
// (GET /designs?parcel=…, answered here as backend/routes/designs.js does), and the model view's
// design card shares one by its CID (js/click-stack/click-stack-relations.js).
import type { Page, Route } from '@playwright/test';
import { test, expect } from '../helpers/fixtures';
import { mockBuildingScene } from '../helpers/mocks/building-data';
import { cidOfObject, pageIndex } from '../helpers/mocks/shared-server';
import { clickMapPoint, expandStackSection, closeShareBox, openCity, stackSection, openParcel, parcelTab, PARCEL_ID, PARCEL_GEOMETRY, publishOn } from '../helpers/runtime';
import { selectNativeOption } from '../helpers/controls';

interface Row { cid: string; city: string; goal: string; title: string; author: string; binding: any; createdAt: string; screenshotUrl: null }

// 55 designs on the parcel, one an hour: every fourth a square (14), the rest parks (41).
function publishedRows(): Row[] {
  return Array.from({ length: 55 }, (_, n) => {
    const goal = n % 4 === 0 ? 'square' : 'park';
    const title = `${goal === 'square' ? 'Square' : 'Park'} ${n}`;
    const content = { schema: 'design/v1', goal, title, author: 'Index fixture', city: 'zagreb', site: PARCEL_GEOMETRY,
      toleranceM: null, geometry: null, origin: null, description: null, authoredAt: '2026-10-01T00:00:00.000Z', structureProposal: { kind: goal } };
    return {
      cid: cidOfObject(content), city: 'zagreb', goal, title, author: 'Index fixture', screenshotUrl: null,
      binding: { parcels: [{ parcelId: PARCEL_ID, overlapM2: 100, intrusionM: 10 }], touched: [], toleranceM: 0, coverage: 'complete', unsurveyedM2: 0, siteM2: 100, source: 'server:e2e-fixture-cadastre' },
      createdAt: new Date(Date.UTC(2026, 9, 1) + n * 3_600_000).toISOString(),
    };
  });
}

// The index's parcel listing: search on title or author, the goals of a type, newest or oldest
// first, a page of `limit` from `offset`, and with facets=goal the matches per goal without `goal`.
async function serveParcelIndex(page: Page, rows: Row[], asked: URLSearchParams[]): Promise<void> {
  await page.route(url => url.pathname.endsWith('/designs') && url.searchParams.has('parcel'), (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const params = new URL(route.request().url()).searchParams;
    asked.push(params);
    const q = (params.get('q') || '').toLowerCase();
    const goals = params.get('goal')?.split(',') || null;
    const searched = rows.filter(row => !q || `${row.title}\n${row.author}`.toLowerCase().includes(q));
    const matches = searched.filter(row => !goals || goals.includes(row.goal))
      .sort((a, b) => (params.get('order') === 'oldest' ? 1 : -1) * (Date.parse(a.createdAt) - Date.parse(b.createdAt)));
    const offset = Number(params.get('offset') || 0), limit = Number(params.get('limit') || 50);
    const designs = matches.slice(offset, offset + limit);
    const hasMore = offset + designs.length < matches.length;
    const facets = params.get('facets') === 'goal'
      ? { goals: searched.reduce((counts: Record<string, number>, row) => ({ ...counts, [row.goal]: (counts[row.goal] || 0) + 1 }), {}) } : {};
    return route.fulfill({ json: { designs, count: designs.length, total: matches.length, hasMore, nextOffset: hasMore ? offset + designs.length : null, ...facets } });
  });
}

test('a parcel\'s Designs tab searches, filters by type, orders and pages its published designs', async ({ mockApi: page }) => {
  const asked: URLSearchParams[] = [];
  await serveParcelIndex(page, publishedRows(), asked);
  await openCity(page);
  await openParcel(page, 'info');
  await parcelTab(page, 'proposals-tab').click();
  const tab = page.locator('#parcel-info-panel');
  const rows = tab.locator('.parcel-published-proposals [data-server-id]');
  const titles = rows.locator('.proposal-item-title');

  // The first page: the newest 50, and a Show more for the five left.
  await expect(rows).toHaveCount(50);
  await expect(titles.first()).toContainText('Park 54');
  const more = tab.getByRole('button', { name: 'Show more (5 left)', exact: true });
  await more.click();
  await expect(rows).toHaveCount(55);
  await expect(titles.last()).toContainText('Square 0');
  await expect(tab.locator('[data-parcel-set-more]')).toHaveCount(0);
  expect(asked.some(params => params.get('offset') === '50')).toBe(true);

  // Search asks the index by title or author.
  const search = tab.getByRole('searchbox', { name: 'Search by title or author' });
  await search.fill('Square 1');
  await expect(titles).toHaveCount(2);
  await expect(titles.nth(0)).toContainText('Square 16');
  await expect(titles.nth(1)).toContainText('Square 12');
  expect(asked.some(params => params.get('q') === 'Square 1')).toBe(true);
  // Clearing it shows the unfiltered list again, with the page already loaded.
  await search.fill('');
  await expect(rows).toHaveCount(55);

  // A type keeps only its designs, with the count the index reports for it.
  const type = tab.getByRole('combobox', { name: 'Type' });
  await selectNativeOption(type, { label: 'Square (14)' });
  await expect(rows).toHaveCount(14);
  await expect(titles.first()).toContainText('Square 52');
  await expect(titles.filter({ hasText: 'Park' })).toHaveCount(0);
  expect(asked.some(params => params.get('goal') === 'square')).toBe(true);

  // Oldest first turns the list round.
  await selectNativeOption(tab.getByRole('combobox', { name: 'Order' }), { label: 'Oldest first' });
  await expect(titles.first()).toContainText('Square 0');
  await expect(titles.last()).toContainText('Square 52');
  expect(asked.some(params => params.get('order') === 'oldest' && params.get('goal') === 'square')).toBe(true);
});

test('a published design selected on the map keeps its card\'s Share in the model view', async ({ mockApi: page }) => {
  test.setTimeout(120_000);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await mockBuildingScene(page);
  await openCity(page);
  const cid = await publishOn(page, PARCEL_ID);
  // A click on the parcel lists what stands on it; the published design's section opens it.
  await clickMapPoint(page, 15.9822, 45.80025);
  await expandStackSection(page, 'designs');
  await expect(stackSection(page, 'designs').locator('#proposal-details-panel')).toContainText('Published park');
  // The model view takes the selection over: the design by its CID, the one the index knows.
  await page.locator('#mode-3d-toggle').click();
  await expect(page.locator('#three-container canvas')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => (window as any).__mapModeState)).toMatchObject({ desired: 'model', pending: false });

  const designs = page.locator('#three-click-stack .click-stack__section[data-kind="designs"]');
  await expect(designs.locator('.click-stack__row')).toHaveAttribute('aria-expanded', 'true');
  // No hosted design panel carries a Share here, so the card has its own: the published link.
  await expect(designs.locator('#proposal-details-panel')).toHaveCount(0);
  const share = designs.locator('.click-stack__actions--design .btn-share-proposal');
  await expect(share).toHaveText('Share');
  await share.click();
  expect(await closeShareBox(page)).toContain(`/designs/${cid}`);
  // Sharing a published design publishes nothing again.
  expect(pageIndex(page).requests.filter(row => row.method === 'POST' && ['/pins', '/designs'].includes(row.path))).toHaveLength(0);
});
