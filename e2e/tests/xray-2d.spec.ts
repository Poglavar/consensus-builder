// X-ray on the 2D map (js/xray-2d.js): a proposed building's open storey drawn from above with its
// flats; a click chooses a flat, the bar steps the storey, and the model view opens the same building,
// flat and storey from the page address, and back.
import { test, expect } from '../helpers/fixtures';
import { openCity, createBuilding } from '../helpers/runtime';
import { openPlanningSection } from '../helpers/layers';
import { mockBuildingScene } from '../helpers/mocks/building-data';

test('X-ray on the 2D map chooses a flat by a click, steps storeys, and the model view opens the same flat and storey', async ({ mockApi: page }) => {
  test.setTimeout(150_000);
  await mockBuildingScene(page);
  await openCity(page);
  const proposalId = await createBuilding(page);
  // As if published: its buildings have addresses (design::<cid>::<id>), which the page address carries
  // across views (publishing itself is covered by the design-sync specs).
  const cid = 'bafkrei' + 'b'.repeat(52);
  await page.evaluate(({ proposalId, cid }) => {
    const w = window as any;
    const proposal = w.proposalStorage.getProposal(proposalId);
    const links = w.BuildingUnitLinks, own = links.designBuildingOf;
    links.designBuildingOf = (feature: any, win: any) => (String(feature?.properties?.proposalId) === String(proposalId)
      ? links.designBuilding(cid, feature.properties.buildingIndex ?? 0) : own(feature, win));
    const find = w.getProposalByIdOrHash;
    w.getProposalByIdOrHash = (id: string) => (id === cid ? proposal : find(id));
  }, { proposalId, cid });

  await openPlanningSection(page, 'floor-plans');
  const xray = page.locator('#three-mode-xray');
  await xray.click();
  await expect(xray).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#three-xray-toolbar')).toBeVisible();
  // Built X-ray is the model view's.
  await expect(page.locator('#three-xray-built')).toBeHidden();
  await page.evaluate(proposalId => {
    const w = window as any;
    const building = w.proposedBuildings.find((item: any) => String(item.properties?.proposalId) === String(proposalId));
    const [lng, lat] = w.turf.centroid(building).geometry.coordinates;
    w.map.setView([lat, lng], 20, { animate: false });
  }, proposalId);
  const flats = page.locator('path.cb-xray-flat');
  await expect.poll(() => flats.count(), { timeout: 30_000 }).toBeGreaterThan(1);

  // Hovering names the flat; a click chooses it, opens the apartments panel and writes the address.
  const box = (await flats.nth(1).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('.cb-xray-flat-tooltip')).toContainText('Apartment');
  // What the map's own click would change: the selected design and the parcel panel.
  const underneath = () => page.evaluate(() => ({ design: (window as any).ProposalSelection?.getKey?.() ?? null,
    parcelPanel: document.getElementById('parcel-info-panel')?.className ?? null }));
  const before = await underneath();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const panel = page.locator('#three-apartment-panel');
  await expect(panel).toBeVisible();
  const select = page.locator('#three-apartment-select');
  await expect(select).not.toHaveValue('');
  const unit = await select.inputValue();
  const level = Number(unit.split('::')[0]);
  await expect.poll(() => new URL(page.url()).searchParams.get('unit')).toBe(unit);
  expect(new URL(page.url()).searchParams.get('xrayBuilding')).toBe(`design::${cid}::0`);
  await expect(page.locator('path.cb-xray-flat--chosen')).toHaveCount(1);
  await expect(panel.getByRole('button', { name: 'Copy link', exact: true })).toBeEnabled();
  // The click chose the flat; it did not also select the plot or design underneath.
  expect(await underneath()).toEqual(before);

  // The bar steps the chosen building's open storey down; the address follows.
  await page.locator('#three-xray-toolbar').getByRole('button', { name: 'One storey down' }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('storey')).toBe(String(level - 1));
  await expect(page.locator('#three-mode-floor-cutaway')).toHaveValue(String(level - 1));

  // The model view opens the same building, flat and storey.
  await page.locator('#mode-3d-toggle').click();
  await expect(page.locator('#three-container canvas')).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => select.inputValue(), { timeout: 60_000 }).toBe(unit);
  await expect(page.locator('#three-mode-floor-cutaway')).toHaveValue(String(level - 1));
  await expect.poll(() => page.evaluate(() => {
    const plans = (window as any).getThreeModeInternals().scene.getObjectByName('FloorPlans');
    return plans.children.find((group: any) => group.userData?.proposalId)?.userData?.cutawayLevel;
  })).toBe(level - 1);

  // Back on the 2D map, a storey opened in the model view is the 2D map's open storey.
  await page.locator('#three-xray-toolbar').getByRole('button', { name: 'One storey down' }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('storey')).toBe(String(level - 2));
  await page.locator('#mode-2d-toggle').click();
  await expect.poll(() => page.evaluate(() => (window as any).__xray2D.snapshot().cut)).toBe(level - 2);
  await expect(page.locator('#three-mode-floor-cutaway')).toHaveValue(String(level - 2));
  await expect(select).toHaveValue(unit);
});
