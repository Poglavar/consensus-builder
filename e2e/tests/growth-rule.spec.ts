// The Growth rule's entry points: the +1, +2, +3 buttons on a clicked building, the same commands on
// a parcel selection with their "Which buildings grow?" dialog, and the editor's total height in metres.
import { test, expect } from '../helpers/fixtures';
import { openCity, openParcel, setExistingBuildings, clickMapPoint, clickStack, stackSection, runSelectionCommand } from '../helpers/runtime';
import { installLayerDatasets } from '../helpers/mocks/layer-datasets';
import { selectNativeOption } from '../helpers/controls';

// The fixture parcel that carries the one fixture building (12 m), and a point inside that building.
const PARCEL_ID = 'HR-335754-1237';
const BUILDING_POINT = { lng: 15.98212, lat: 45.80036 };

// The buildings the editor has drawn, a top-level let of building-blocks.js (not a window property).
const drawn = (page: any) => page.evaluate(() => (eval('generatedBuildingFeatures') || []).map((feature: any) => feature.properties));

const growthDesigns = (page: any) => page.evaluate(() => (window as any).proposalStorage.getAllProposals()
  .filter((proposal: any) => proposal.buildingProposal?.typologyType === 'growth'));

async function openWithBuildings(page: any) {
  await installLayerDatasets(page);
  await openCity(page);
  await page.evaluate(id => (window as any).CadastralParcelRepository.ensureIds([id]), PARCEL_ID);
  await setExistingBuildings(page, 'solid');
  await expect.poll(() => page.evaluate(point => (window as any).buildingsAt(point).length, BUILDING_POINT), { timeout: 20_000 }).toBeGreaterThan(0);
}

test.describe('Growth rule entry points @features', () => {
  // The other two cases below cover +2 on a building and +1 on a parcel with a shed.
  for (const [target, choice] of [
    ['building', 1], ['building', 3], ['building', 'Other'],
    ['selection', 2], ['selection', 3], ['selection', 'Other'],
  ] as const) {
    test(`${target} growth ${choice} opens at the stated limit and saves the chosen height`, async ({ mockApi: page }) => {
      await openWithBuildings(page);
      if (target === 'selection') {
        await openParcel(page, 'proposals', PARCEL_ID);
        await page.locator('#parcel-manual-selection').click();
        await runSelectionCommand(page, `selection.growth${choice}`);
      } else {
        await page.keyboard.press('Escape');
        await clickMapPoint(page, BUILDING_POINT.lng, BUILDING_POINT.lat);
        const label = choice === 'Other' ? 'Other…' : `+${choice}`;
        await stackSection(page, 'built').getByRole('button', { name: `Growth: add storeys ${label}`, exact: true }).click();
      }
      const slider = page.locator('#additional-floors-slider');
      await expect(page.getByRole('heading', { name: 'Growth', exact: true })).toBeFocused();
      await expect(page.locator('#btn-blockify-done')).toBeEnabled();
      await expect(page.locator('#blockify-rule-additional')).toBeChecked();
      await expect(slider).toHaveValue(choice === 'Other' ? '1' : String(choice));
      if (choice === 'Other') await slider.press('ArrowRight');
      const addedStoreys = choice === 'Other' ? 2 : choice;
      await expect(slider).toHaveValue(String(addedStoreys));
      await page.locator('#btn-blockify-done').click();
      await expect.poll(async () => (await growthDesigns(page)).filter((design: any) => design.applied).length).toBe(1);
      const [saved] = await growthDesigns(page);
      expect(saved.buildingProposal.parameters).toMatchObject({ limit: 'added', addedStoreys });
      expect(saved.geometry.buildings[0].properties.height).toBe(12 + 3.5 * addedStoreys);
    });
  }

  test('a clicked building grows by the storeys its button states, or up to a total height in metres', async ({ mockApi: page }) => {
    await openWithBuildings(page);
    await page.keyboard.press('Escape');
    await clickMapPoint(page, BUILDING_POINT.lng, BUILDING_POINT.lat);
    await expect(clickStack(page)).toBeVisible();
    const growth = stackSection(page, 'built').getByRole('group', { name: 'Growth: add storeys' });
    await expect(growth).toBeVisible();
    await expect(growth.getByRole('button')).toHaveText(['+1', '+2', '+3', 'Other…']);

    await growth.getByRole('button', { name: 'Growth: add storeys +2' }).click();
    await expect(page.locator('#btn-blockify-done')).toBeEnabled({ timeout: 20_000 });
    // The editor opens as Growth on the stated limit, with no way back to a Block.
    await expect(page.locator('#blockify-modal')).toContainText('Growth');
    await expect(page.locator('#blockify-existing-toggle')).toBeHidden();
    await expect(page.locator('#blockify-rule-additional')).toBeChecked();
    await expect(page.locator('#additional-floors-slider')).toHaveValue('2');
    const added = await drawn(page);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ basedOnExisting: true, existingHeight: 12, height: 19 });

    // A total height in metres: the storeys slider gives way to the metres field.
    await selectNativeOption(page.locator('#blockify-total-unit'), 'metres');
    await expect(page.locator('#blockify-rule-exact')).toBeChecked();
    await expect(page.locator('#proposed-height-slider')).toBeHidden();
    await page.locator('#total-height-m').fill('16.5');
    await expect.poll(async () => (await drawn(page)).map((properties: any) => properties.height)).toEqual([16.5]);
    // A total below the building leaves nothing to grow, and says so.
    await page.locator('#total-height-m').fill('10');
    await expect(page.locator('#btn-blockify-done')).toBeDisabled();
    await expect(page.locator('#blockify-modal')).toContainText('No building here can grow under this limit');
    await page.locator('#total-height-m').fill('16.5');
    await expect(page.locator('#btn-blockify-done')).toBeEnabled();
    await page.locator('#btn-blockify-done').click();

    await expect.poll(async () => (await growthDesigns(page)).filter((design: any) => design.applied).length).toBe(1);
    const [saved] = await growthDesigns(page);
    expect(saved.goal).toBe('buildings');
    expect(saved.typologyType).toBe('growth');
    expect(saved.buildingProposal.parameters).toMatchObject({ typology: 'growth', kind: 'max', limit: 'total', totalUnit: 'metres', totalM: 16.5 });
    expect(saved.geometry.buildings).toHaveLength(1);
    expect(saved.geometry.buildings[0].properties).toMatchObject({ basedOnExisting: true, existingHeight: 12, height: 16.5 });
    // The design's site is the building's own footprint, not its 387 m² parcel.
    const areas = await page.evaluate(design => {
      const w = window as any;
      return { site: w.turf.area(w.turf.feature(design.site)), building: w.turf.area(design.geometry.buildings[0]) };
    }, saved);
    expect(areas.site).toBeCloseTo(areas.building, 0);
    expect(areas.site).toBeLessThan(200);
    expect(await page.evaluate(design => (window as any).getProposalDisplayTypeLabel(design), saved)).toBe('Growth');
    // The building is extended by the design, not replaced.
    await expect.poll(() => page.evaluate(point => (window as any).buildingsAt(point)[0]?.demolition?.extended === true, BUILDING_POINT)).toBe(true);
  });

  test('a parcel selection asks which buildings grow where a parcel carries several', async ({ mockApi: page }) => {
    await openWithBuildings(page);
    // A shed on the same parcel, north of the fixture building, as the building sources would list it.
    await page.evaluate(id => {
      const w = window as any;
      const read = w.DemolitionIndex.stockUnder;
      const north = w.turf.bbox(w.LiveParcelFabric.get(id))[3];
      w.DemolitionIndex.stockUnder = async (geometries: any[]) => {
        const stock = await read(geometries);
        const [west, , , top] = w.turf.bbox(stock[0]);
        const south = top + (north - top) / 3, size = 0.00003;
        return [...stock, { type: 'Feature', properties: { id: 'fixture-shed', source: 'fixture', height_m: 2.5 },
          geometry: { type: 'Polygon', coordinates: [[[west, south], [west + size, south], [west + size, south + size], [west, south + size], [west, south]]] } }];
      };
    }, PARCEL_ID);
    await openParcel(page, 'proposals', PARCEL_ID);
    await page.locator('#parcel-manual-selection').click();
    await expect.poll(() => page.evaluate(id => (window as any).multiParcelSelection.selectedParcels.has(id), PARCEL_ID)).toBe(true);
    await runSelectionCommand(page, 'selection.growth1');

    const dialog = page.getByRole('dialog', { name: 'Which buildings grow?' });
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    const main = dialog.getByRole('checkbox', { name: /^Main building/ });
    const shed = dialog.getByRole('checkbox', { name: /^Outbuilding/ });
    await expect(main).toBeChecked();
    await expect(shed).not.toBeChecked();
    await expect(dialog.getByRole('status')).toHaveText('Buildings chosen: 1 of 2');
    const all = dialog.getByRole('switch', { name: 'Include outbuildings' });
    await all.check();
    await expect(shed).toBeChecked();
    await expect(dialog.getByRole('status')).toHaveText('Buildings chosen: 2 of 2');
    // Nothing chosen leaves nothing to continue with.
    await all.uncheck();
    await main.uncheck();
    await expect(dialog.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await main.check();
    await dialog.getByRole('button', { name: 'Continue' }).click();

    await expect(page.locator('#btn-blockify-done')).toBeEnabled({ timeout: 20_000 });
    await expect(page.locator('#blockify-rule-additional')).toBeChecked();
    await expect(page.locator('#additional-floors-slider')).toHaveValue('1');
    await page.locator('#btn-blockify-done').click();
    await expect.poll(async () => (await growthDesigns(page)).length).toBe(1);
    const [saved] = await growthDesigns(page);
    expect(saved.buildingProposal.parameters).toMatchObject({ typology: 'growth', limit: 'added', addedStoreys: 1 });
    // Only the ticked main building is in the design: the shed stays out.
    expect(saved.geometry.buildings.map((building: any) => building.properties.height)).toEqual([15.5]);
  });
});
