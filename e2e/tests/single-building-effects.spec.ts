// The Freeform building editor's tabs: where a city's rule sets state neighbour guides, an Effects on
// neighbours tab lists the plots a design affects, with filters by reading and plot names that point
// at the map; the Building tab returns to the drawing tools.
import { test, expect } from '../helpers/fixtures';
import { placeFreeformBuilding, openCity, openParcel, stubBasemapTiles, answerBlockScope } from '../helpers/runtime';

test('the Effects on neighbours tab lists affected plots, filters them by reading and returns to Building', async ({ mockApi: page }) => {
  await stubBasemapTiles(page);
  await openCity(page);
  await page.waitForFunction(() => Boolean((window as any).NeighbourEffectsAdvisor && (window as any).NeighbourEffects));
  // The place's guides and the measurement itself (a worker over the map's plots and buildings,
  // unit-tested in neighbour-effects) are replaced by their answer for this design.
  await page.evaluate(() => {
    const w = window as any, advisor = w.NeighbourEffectsAdvisor;
    const guides = { label: 'Test daylight guides', binding: false, sky: { percent: 27, ratio: 0.8 } };
    const lot = (id: string, status: string, direction: string, after: number) =>
      ({ id, status, direction, distanceM: 12, sky: { status, before: 31.2, after } });
    advisor.guidesFor = async () => guides;
    advisor.applies = () => true;
    advisor.assess = (_design: unknown, onResult: (result: unknown) => void) => Promise.resolve().then(() => onResult({
      status: 'affected', guides, geometries: new Map(), surveys: [],
      lots: [lot('n-1', 'fail', 'n', 20.1), lot('n-2', 'below', 'e', 26.4)]
    }));
  });
  await openParcel(page, 'proposals');
  await page.locator('#parcel-info-panel .parcel-build-btn--single').click();
  await answerBlockScope(page);
  await placeFreeformBuilding(page);

  const buildingTab = page.getByRole('tab', { name: 'Building', exact: true });
  const effectsTab = page.getByRole('tab', { name: /^Effects on neighbours/ });
  const buildingPanel = page.locator('#single-panel-building');
  const effects = page.locator('#single-building-effects');
  await expect(buildingTab).toHaveAttribute('aria-selected', 'true');
  await expect(effectsTab).toBeVisible();
  await expect(page.locator('.single-building-effects-count')).toHaveText('2');
  await effectsTab.click();
  await expect(effectsTab).toHaveAttribute('aria-selected', 'true');
  await expect(buildingPanel).toBeHidden();
  await expect(effects).toBeVisible();
  await expect(effects).toContainText('Neighbouring plots affected: 2; beyond a guide: 1');
  await expect(effects).toContainText('The guides here: Test daylight guides.');

  // A filter keeps the plots where that reading changed and marks itself pressed.
  const all = effects.getByRole('button', { name: 'All (2)', exact: true });
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  await effects.getByRole('button', { name: 'Sky from facing wall (2)', exact: true }).click();
  await expect(effects.getByRole('button', { name: 'Sky from facing wall (2)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(effects.getByRole('button', { name: 'All (2)', exact: true })).toHaveAttribute('aria-pressed', 'false');
  // A plot's name keeps it selected; the other stays unselected.
  const north = effects.getByRole('button', { name: 'Plot to the north, 12 m away', exact: true });
  await north.click();
  await expect(north).toHaveAttribute('aria-pressed', 'true');
  await expect(effects.getByRole('button', { name: 'Plot to the east, 12 m away', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(effects.locator('.neighbour-effects__plot--fail')).toContainText('Sky seen from the facing wall: 31.2% → 20.1%');

  await buildingTab.click();
  await expect(buildingTab).toHaveAttribute('aria-selected', 'true');
  await expect(effectsTab).toHaveAttribute('aria-selected', 'false');
  await expect(buildingPanel).toBeVisible();
  await expect(effects).toBeHidden();
  await expect(page.locator('#single-height-slider')).toBeVisible();
});
