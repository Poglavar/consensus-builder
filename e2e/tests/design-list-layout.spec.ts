import { test, expect } from '../helpers/fixtures';
import type { Page } from '@playwright/test';
import { clickSheetButton } from '../helpers/app';
import { openCity, stubBasemapTiles, PARCEL_ID } from '../helpers/runtime';

async function openDesignList(page: Page): Promise<void> {
  await stubBasemapTiles(page);
  await openCity(page);
  await page.evaluate(parcelId => {
    const storage = (window as any).proposalStorage;
    for (let index = 0; index < 15; index++) {
      storage.addProposal({
        proposalId: `e2e-design-layout-${index}`,
        title: `Neighbourhood design layout ${index} with a distinguishable suffix`,
        author: 'Neighbourhood layout fixture author',
        goal: 'park',
        lifecycleStatus: 'Active',
        applied: true,
        cadastreParcelIds: [parcelId],
      });
    }
  }, PARCEL_ID);
  await clickSheetButton(page, 'proposals-button');
  const sheet = page.locator('#proposals-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Urban rooster', exact: true })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Plan stats', exact: true })).toHaveCount(0);
  await sheet.locator('.lists-filter-toggle').click();
  await expect(sheet.locator('[data-list-filter="publication"]')).toBeVisible();
  await sheet.locator('.lists-filter-toggle').click();
}

async function assertCardsStayAligned(page: Page, viewportWidth: number): Promise<void> {
  const rows = page.locator('#proposal-list-host .lists-item');
  await expect(rows).toHaveCount(15);
  for (const row of [rows.first(), rows.last()]) {
    await row.scrollIntoViewIfNeeded();
    expect(await row.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    const title = row.locator('.lists-item__title');
    await expect(title).toBeInViewport();
    const heading = (await row.locator('.lists-item__heading').boundingBox())!;
    const titleBox = (await title.boundingBox())!;
    const idBox = (await row.locator('.record-id').boundingBox())!;
    expect(idBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height);
    expect(titleBox.x + titleBox.width).toBeCloseTo(heading.x + heading.width, 0);
    await expect(row.locator('.fa-tree')).toBeVisible();
    await expect(row.getByRole('button', { name: 'Share', exact: true })).toBeInViewport();
    await expect(row.getByRole('button', { name: 'Delete draft', exact: true })).toBeInViewport();
    const box = await row.boundingBox();
    expect(box!.x).toBeGreaterThan(0);
    expect(box!.x + box!.width).toBeLessThan(viewportWidth);
  }
}

test.describe('design list card layout @features', () => {
  test('desktop list fills the space between map chrome and keeps row controls aligned', async ({ mockApi: page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openDesignList(page);
    const sheet = page.locator('#proposals-sheet');
    const sheetBox = await sheet.boundingBox();
    // Lists shares the right-dock column with the click stack (docs/click-stack.md): it starts a
    // small gap below the top chrome and ends where the dock clears the visible bottom controls.
    const clearances = await page.evaluate(() => {
      const probe = document.createElement('div');
      Object.assign(probe.style, { position: 'absolute', visibility: 'hidden', width: '0', top: '0' });
      document.body.append(probe);
      probe.style.height = 'calc(var(--map-shell-top-clearance) + var(--cb-space-2))';
      const top = probe.getBoundingClientRect().height;
      probe.style.height = 'var(--right-dock-bottom)';
      const bottom = probe.getBoundingClientRect().height;
      probe.remove();
      return { top, bottom };
    });
    expect(sheetBox).not.toBeNull();
    expect(Math.abs(sheetBox!.y - clearances.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(900 - sheetBox!.y - sheetBox!.height - clearances.bottom)).toBeLessThanOrEqual(1);
    expect(Math.abs(sheetBox!.height - (900 - clearances.top - clearances.bottom))).toBeLessThanOrEqual(1);
    await assertCardsStayAligned(page, 1280);
  });

  test('phone list keeps row controls aligned and first and last Details reachable while scrolling', async ({ mockApi: page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDesignList(page);
    await assertCardsStayAligned(page, 390);
  });
});

test('agreement list dates share the color and badge of the event they date', async ({ mockApi: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const publishedAt = '2026-11-16T09:10:11.000Z';
  const executedAt = '2026-11-17T10:11:12.000Z';
  await page.route('**/agreements?**', route => route.fulfill({ json: { agreements: [
    { cid: 'active-agreement', title: 'Active agreement', status: 'active', createdAt: publishedAt },
    { cid: 'executed-agreement', title: 'Executed agreement', createdAt: publishedAt, onchain: { status: 'executed', executedAt } }
  ] } }));
  await stubBasemapTiles(page);
  await openCity(page);
  await clickSheetButton(page, 'proposals-button');
  const sheet = page.locator('#proposals-sheet');
  await sheet.getByRole('tab', { name: 'Agreements', exact: true }).press('Enter');
  const activeRow = sheet.locator('[data-list-id="active-agreement"]');
  const executedRow = sheet.locator('[data-list-id="executed-agreement"]');
  const published = executedRow.locator('.cb-badge--published');
  const active = activeRow.locator('.cb-badge--minted');
  const executed = executedRow.locator('.cb-badge--executed');
  await expect(active).toHaveText('Active');
  await expect(active.locator('time')).toHaveCount(0);
  await expect(published.locator('time')).toHaveAttribute('datetime', publishedAt);
  await expect(executed.locator('time')).toHaveAttribute('datetime', executedAt);
  for (const [badge, label] of [[published, 'Published'], [executed, 'Executed']] as const) {
    await expect(badge.locator('span')).toHaveText(label);
    expect(await badge.evaluate(element => {
      const [name, time] = Array.from(element.children);
      return name.nextElementSibling === time && getComputedStyle(name).color === getComputedStyle(time).color;
    })).toBe(true);
  }
  const colors = await Promise.all([published, active, executed].map(badge => badge.evaluate(element => getComputedStyle(element).color)));
  expect(new Set(colors).size).toBe(3);
  expect(await executedRow.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
});
