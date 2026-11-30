// Designs docks right on desktop. On phones, navigation sheets fill the screen;
// a design row opens its context on the map and closes that sheet.
import { test, expect } from '../helpers/fixtures';
import { createSpace, openCity } from '../helpers/runtime';
import { clickSheetButton } from '../helpers/app';

const SHEETS = ['bets', 'activity', 'market'];

async function sheetBox(page: import('@playwright/test').Page, id: string) {
  const sheet = page.locator(`#${id}-sheet`);
  await clickSheetButton(page, `${id}-button`);
  await expect(sheet).toBeVisible();
  const box = await sheet.evaluate(el => {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
  });
  await sheet.locator('[data-sheet-close]').click();
  await expect(sheet).toBeHidden();
  return box;
}

test.describe('Dock sheets', () => {
  test('Designs docks beside the map while Bets stays anchored above navigation', async ({ mockApi: page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await openCity(page);
    const designs = await sheetBox(page, 'proposals');
    const bets = await sheetBox(page, 'bets');
    expect(designs.x).toBeGreaterThan(640);
    expect(designs.x + designs.w).toBeGreaterThan(1250);
    expect(designs.y).toBeLessThan(100);
    expect(bets.x).toBeLessThan(designs.x);
    expect(bets.y).toBeGreaterThan(designs.y);
  });

  test('fill a phone screen while the launcher is hidden', async ({ mockApi: page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openCity(page);
    const launcher = page.locator('#map-navigation-toggle');
    for (const id of ['proposals', ...SHEETS]) {
      await clickSheetButton(page, `${id}-button`);
      const sheet = page.locator(`#${id}-sheet`);
      await expect(sheet).toBeVisible();
      await expect(launcher).toBeHidden();
      expect(await sheet.boundingBox(), id).toMatchObject({ x: 0, y: 0, width: 390, height: 844 });
      await expect(sheet).toHaveCSS('background-color', /^rgba\(255, 255, 255, 0\.\d+\)$/);
      await sheet.locator('[data-sheet-close]').click();
      await expect(launcher).toBeVisible();
    }
  });

  test('a 320px phone restores the launcher only after a destination closes', async ({ mockApi: page }) => {
    await page.setViewportSize({ width: 320, height: 780 });
    await openCity(page);
    const launcher = page.getByRole('button', { name: 'Navigation', exact: true });
    const tray = page.locator('#map-navigation-tray');
    const activity = page.locator('#activity-sheet');
    const market = page.locator('#market-sheet');
    await expect(launcher).toHaveAttribute('aria-expanded', 'false');
    await expect(tray).toBeHidden();
    const collapsed = (await launcher.boundingBox())!;
    expect(collapsed.width).toBe(44);
    expect(collapsed.x + collapsed.width / 2).toBe(160);

    await launcher.focus();
    await page.keyboard.press('Enter');
    await expect(launcher).toHaveAttribute('aria-expanded', 'true');
    await expect(tray).toBeVisible();
    await expect(tray.locator('.map-shell-button-label')).toHaveText(['Lists', 'Activity', 'Bets', 'Market']);
    const items = await tray.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()));
    expect(items[0].top).toBe(items[1].top);
    expect(items[2].top).toBe(items[3].top);
    expect(items[2].top).toBeGreaterThan(items[0].bottom);
    await page.keyboard.press('Tab');
    await expect(tray.getByRole('button', { name: 'Lists', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(launcher).toBeFocused();
    await expect(tray).toBeHidden();

    await launcher.click();
    await tray.getByRole('button', { name: 'Activity', exact: true }).click();
    await expect(activity).toBeVisible();
    await expect(tray).toBeHidden();
    await expect(launcher).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(activity).toBeHidden();
    await expect(launcher).toBeFocused();

    await launcher.click();
    await tray.getByRole('button', { name: 'Market', exact: true }).click();
    await expect(market).toBeVisible();
    await expect(launcher).toBeHidden();
    await market.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(launcher).toBeFocused();
    await expect(market).toBeHidden();
  });

  test('a phone list tap opens the design context on the map and closes the list', async ({ mockApi: page }) => {
    await openCity(page);
    const parkId = await createSpace(page, 'park');
    const title = await page.evaluate(id => (window as any).proposalStorage.getProposal(id)?.title, parkId);
    await page.evaluate(() => (window as any).hideProposalDetailsPanel?.(true));
    await page.setViewportSize({ width: 390, height: 844 });
    // On a phone the park's sheet covers the launcher. Close it to reach Lists.
    await page.keyboard.press('Escape');
    await expect(page.locator('#click-stack')).toBeHidden();
    await clickSheetButton(page, 'proposals-button');
    // Lists rows (lists-panel.js, 01268caee) are keyed by data-list-id; Open selects (the title only shows it on the map).
    const row = page.locator(`#proposals-sheet .lists-item[data-list-id="${parkId}"]`);
    await row.locator('.lists-item__open').click();
    await expect(page.locator('#proposals-sheet')).toBeHidden();
    const panel = page.locator('#click-stack');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText(title);
    expect(await page.evaluate(() => (window as any).currentlyHighlightedProposalId)).toBe(parkId);
  });
});
