// The Activity sheet's Load more (js/ui/activity-panel.js): live activity arrives a page at a time
// from GET /agent/activity, and the button asks the next page and adds its rows under the first.
import { test, expect } from '../helpers/fixtures';
import { openCity } from '../helpers/runtime';

const PAGE = 30, EXTRA = 5;
// Newest first, as the API answers: event 0 is the newest.
const event = (n: number) => ({
  id: `e2e-page-activity-${n}`,
  occurredAt: new Date(Date.UTC(2026, 9, 20, 12, 0, 0) - n * 60_000).toISOString(),
  recordedAt: new Date(Date.UTC(2026, 9, 20, 12, 0, 0) - n * 60_000).toISOString(),
  actor: { id: 'e2e-pager', name: 'Page Steward', kind: 'agent', controller: 'algorithm' },
  action: { type: 'comment' }, entity: { type: 'agent', id: 'e2e-pager' },
  source: 'live', message: `Paged activity number ${n}`, ok: true,
});

test('Load more asks the next page of live activity and adds its rows', async ({ mockApi: page }) => {
  const offsets: number[] = [];
  await page.route('**/agent/activity**', async route => {
    const request = route.request();
    if (request.resourceType() !== 'fetch' && request.resourceType() !== 'xhr') return route.continue();
    const offset = Number(new URL(request.url()).searchParams.get('offset') || 0);
    offsets.push(offset);
    const events = offset === 0
      ? Array.from({ length: PAGE }, (_, n) => event(n))
      : Array.from({ length: EXTRA }, (_, n) => event(PAGE + n));
    return route.fulfill({ json: { events, limit: PAGE, hasMore: offset === 0, nextOffset: offset === 0 ? PAGE : null } });
  });

  await openCity(page);
  await page.evaluate(() => (window as any).openActivityPanel());
  const panel = page.locator('#activity-sheet');
  await expect(panel).toBeVisible();
  const content = panel.locator('#game-log-content');
  const rows = content.locator('.activity-entry');
  await expect(rows).toHaveCount(PAGE);
  await expect(content).toHaveAttribute('data-rendered-count', String(PAGE));
  await expect(rows.filter({ hasText: `Paged activity number ${PAGE}` })).toHaveCount(0);

  const more = content.getByRole('button', { name: 'Load more', exact: true });
  await more.click();
  await expect(rows).toHaveCount(PAGE + EXTRA);
  await expect(content).toHaveAttribute('data-rendered-count', String(PAGE + EXTRA));
  await expect(rows.last()).toContainText(`Paged activity number ${PAGE + EXTRA - 1}`);
  // The last page says there is no more: the button is gone, and the second page was asked once.
  await expect(more).toHaveCount(0);
  expect(offsets.filter(offset => offset === PAGE)).toHaveLength(1);
});
