import { test, expect } from '../helpers/fixtures';
import { createSpace, openCity, openParcel, PARCEL_ID, showProposal } from '../helpers/runtime';
import { mockBuildingScene } from '../helpers/mocks/building-data';
import { mockPhotoTiles } from '../helpers/mocks/photo-data';

test('a parcel and its tab carry across Map, Model and Photo', async ({ mockApi: page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await mockBuildingScene(page);
  await mockPhotoTiles(page);
  await openCity(page);
  await openParcel(page);
  const mapParcel = page.locator('#click-stack [data-kind="parcels"].is-expanded');
  const sceneParcel = page.locator('#three-click-stack [data-kind="parcels"].is-expanded');
  await expect(mapParcel.locator('[data-page="parcel-measurements-tab"]')).toHaveAttribute('aria-selected', 'true');

  await page.locator('#mode-3d-toggle').click();
  const measurements = sceneParcel.getByRole('tab', { name: 'Measurements' });
  await expect(measurements).toHaveAttribute('aria-selected', 'true', { timeout: 25_000 });
  await expect(sceneParcel.locator('.parcel-info-id')).toHaveAccessibleName(`Copy to clipboard: ${PARCEL_ID}`);
  await sceneParcel.getByRole('tab', { name: 'Actions', exact: true }).press('Enter');
  const tiles = sceneParcel.locator('[data-parcel-tool]');
  const tileCount = await tiles.count();
  expect(tileCount).toBeGreaterThan(8);
  await expect(sceneParcel.locator('.map-action-gate:has([data-parcel-tool]) .map-action-gate__pill')).toHaveCount(tileCount);
  await expect(sceneParcel.getByRole('button', { name: 'Park', exact: true })).toBeDisabled();
  await expect(sceneParcel.getByRole('button', { name: 'Switch to 2D to use this function (Detect block)' })).toBeVisible();
  await sceneParcel.getByRole('button', { name: 'Switch to 2D to use this function (Park)' }).press('Enter');
  await expect(mapParcel.getByRole('tab', { name: 'Actions', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(mapParcel.getByRole('button', { name: 'Park', exact: true })).toBeFocused();

  await page.locator('#mode-3d-toggle').click();
  await measurements.press('Enter');
  await measurements.press('ArrowRight');
  await expect(sceneParcel.getByRole('tab', { name: 'Designs (0)' })).toHaveAttribute('aria-selected', 'true');
  await expect(sceneParcel.getByText('No designs on this parcel yet.')).toBeVisible();

  await page.locator('#mode-realistic-toggle').click();
  await expect(page.locator('body')).toHaveClass(/realistic-mode-active/, { timeout: 25_000 });
  await expect(sceneParcel.getByRole('tab', { name: 'Designs (0)' })).toHaveAttribute('aria-selected', 'true');
  await sceneParcel.getByRole('tab', { name: 'Tools', exact: true }).press('Enter');
  await expect(sceneParcel.getByRole('button', { name: 'Mint anchor', exact: true })).toBeDisabled();
  await expect(sceneParcel.getByRole('button', { name: 'Switch to 2D to use this function (Mint anchor)' })).toBeVisible();
  await sceneParcel.getByRole('button', { name: 'Switch to 2D to use this function (Vertices)' }).press('Enter');
  await expect(mapParcel.getByRole('tab', { name: 'Tools', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(mapParcel.getByRole('button', { name: 'Mint anchor' })).toBeVisible();
  await expect(mapParcel.getByRole('button', { name: 'Vertices', exact: true })).toBeFocused();
});

test('Compare, Measure, Sun and Layers show the destination when their controls need another view', async ({ mockApi: page }) => {
  test.setTimeout(90_000);
  await mockPhotoTiles(page);
  await openCity(page);

  const sun = page.locator('#sun-sheet');
  await expect(sun).toBeHidden();
  await page.locator('#sun-button').click();
  await expect(sun.locator('#sun-enabled')).toBeHidden();
  await sun.getByRole('button', { name: 'Switch to 3D Model to use this' }).press('Enter');
  await expect(sun.locator('#sun-enabled')).toBeVisible({ timeout: 25_000 });
  await sun.getByRole('button', { name: 'Close' }).click();

  await page.locator('#mode-realistic-toggle').click();
  await expect(page.locator('body')).toHaveClass(/realistic-mode-active/, { timeout: 25_000 });
  await page.locator('#compare-button').click();
  const compare = page.locator('#compare-sheet');
  await expect(compare.locator('#planning-compare-enable')).toBeHidden();
  await compare.getByRole('button', { name: 'Switch to 3D Model to use this' }).click();
  await expect(compare.locator('#planning-compare-enable')).toBeVisible();
  await compare.getByRole('button', { name: 'Close' }).click();

  await page.locator('#measurement-view-button').click();
  const measure = page.locator('#measurement-sheet');
  await expect(measure.locator('#measureButton')).toBeHidden();
  await measure.getByRole('button', { name: 'Switch to Map to use this' }).click();
  await expect(measure.locator('#measureButton')).toBeVisible();
  await measure.getByRole('button', { name: 'Close' }).click();

  await page.locator('#mode-3d-toggle').click();
  await expect(page.locator('body')).toHaveClass(/three-mode-active/);
  await page.locator('#layers-button').click();
  const parcels = page.locator('#layers-sheet details[data-section="parcels"]');
  if (!await parcels.evaluate(el => (el as HTMLDetailsElement).open)) await parcels.locator('summary').click();
  await expect(parcels.locator('#cadastre-view-toggle')).toHaveAttribute('inert', '');
  await parcels.getByRole('button', { name: 'Switch to 2D to use this function (Original cadastre)' }).press('Enter');
  await expect(parcels.locator('#cadastre-view-toggle')).toBeFocused();
});

test('Map Design Stats opens that design and tab in Model', async ({ mockApi: page }) => {
  await mockBuildingScene(page);
  await openCity(page);
  const design = await createSpace(page, 'park');
  await showProposal(page, design);
  const source = page.locator('#click-stack [data-kind="designs"].is-expanded');
  await source.getByRole('tab', { name: 'Stats', exact: true }).click();
  await source.getByRole('button', { name: 'Switch to 3D Model to use this' }).click();

  const destination = page.locator('#three-click-stack [data-kind="designs"].is-expanded');
  await expect(destination.getByRole('tab', { name: 'Stats', exact: true })).toHaveAttribute('aria-selected', 'true', { timeout: 25_000 });
  await expect(destination.locator('.parcel-panel-table').first()).toBeVisible();
  expect(await page.evaluate(() => (window as any).ThreeClickStack.current().sections.find((row: any) => row.kind === 'designs').instances[0].id)).toBe(design);
});
