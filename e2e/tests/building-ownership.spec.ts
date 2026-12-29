// A standing building's Ownership tab (js/building-ownership.js): the plots it stands on and the flats the
// offer, developer-round and holding-request indexes name for that building, with a coin on the tab
// while one of them has a live offer, and a link that opens the building in X-ray.
import { test, expect } from '../helpers/fixtures';
import { openCity, openParcel, clickMapPoint, createBuilding, expandStackSection, stackSection, setExistingBuildings, PARCEL_ID } from '../helpers/runtime';
import { mockBuildingScene, mockFootprintCells } from '../helpers/mocks/building-data';
import { fileDesign, pageIndex } from '../helpers/mocks/shared-server';
import { selectNativeOption } from '../helpers/controls';

const SELLER = '3KcgcFoHeSD7ev64Wq6G1CgmBaec6MRwzHmmqNL4s9o5';
const CLAIMANT = '5SyQkBPpcNmZeXBm46nVMR4FRDF7dRYXy8qLF5vKtcEJ';
const LISTING = 'bafkrei' + 'e'.repeat(52);

for (const hasSecondBuilding of [false, true]) {
  test(`Flats (0) in the model view ${hasSecondBuilding ? 'opens the building with a layout' : 'explains why the narrow building has no layout'}`, async ({ mockApi: page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockBuildingScene(page);
    await openCity(page);
    const footprint = (south: number, north: number) => ({
      type: 'Feature', properties: { type: 'proposedBuildingSingle', floors: 3, height: 9 },
      geometry: { type: 'Polygon', coordinates: [[[15.982, south], [15.98245, south], [15.98245, north], [15.982, north], [15.982, south]]] }
    });
    const buildings = [footprint(45.80004, 45.80006)];
    if (hasSecondBuilding) buildings.push(footprint(45.80015, 45.80038));
    const cid = fileDesign(pageIndex(page), { schema: 'design/v1', goal: 'buildings', city: 'zg', title: 'Three-storey alternative',
      description: null, author: null, site: null, toleranceM: null, origin: null, authoredAt: '2026-10-28T00:00:00.000Z',
      buildingProposal: { typologyType: 'single', parameters: { floors: 3, height: 9 } }, geometry: { buildings } });
    await page.evaluate(cid => (window as any).handleSharedDesignRoute([cid], { summary: false, enter3D: false }), cid);
    await page.locator('#mode-3d-toggle').click();
    await expect.poll(() => page.evaluate(cid => {
      const w = window as any;
      return w.showThreeModeDesign?.(w.DesignSync.localCopyOf(cid)?.proposalId);
    }, cid)).toBe(true);
    const design = page.locator('#three-click-stack .click-stack__section[data-kind="designs"]');
    await design.getByRole('tab', { name: 'Flats (0)' }).press('Enter');
    const xray = design.getByRole('button', { name: 'X-ray', exact: true });
    await expect(xray).toBeVisible();
    if (hasSecondBuilding) {
      await expect(xray).toBeEnabled();
      await xray.press('Enter');
      await expect(page.locator('#three-xray-proposed')).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(() => new URL(page.url()).searchParams.get('xrayBuilding')).toBe(`design::${cid}::1`);
      await expect(page.locator('#three-apartment-panel')).toBeVisible();
    } else {
      await expect(xray).toHaveAccessibleDescription('Too small for layout');
      await expect(xray).toBeDisabled();
    }
  });
}

test('Flats opens an uploaded model in X-ray, cut at a storey, from the 2D map', async ({ mockApi: page }) => {
  await mockBuildingScene(page);
  await page.route('**/uploads/models/flats-model.glb', route => route.fulfill({ contentType: 'model/gltf-binary', path: '../test-assets/test-building.glb' }));
  await openCity(page);
  const cid = fileDesign(pageIndex(page), { schema: 'design/v1', goal: 'single', city: 'zg', title: 'Uploaded model',
    description: null, author: null, site: null, toleranceM: null, origin: null, authoredAt: '2026-10-28T00:00:00.000Z',
    buildingProposal: { typologyType: 'single', parameters: { floors: 3, height: 9, use: 'public' } },
    geometry: { buildings: [{ type: 'Feature',
      properties: { type: 'proposedBuildingSingle', floors: 3, height: 9, use: 'public', source: 'upload', modelUrl: '/uploads/models/flats-model.glb', modelName: 'Model', rotation: 0 },
      geometry: { type: 'Polygon', coordinates: [[[15.982, 45.80015], [15.98225, 45.80015], [15.98225, 45.80033], [15.982, 45.80033], [15.982, 45.80015]]] } }] } });
  await page.evaluate(cid => (window as any).handleSharedDesignRoute([cid], { summary: false, enter3D: false }), cid);
  await expandStackSection(page, 'designs');
  const design = stackSection(page, 'designs');
  await design.getByRole('tab', { name: 'Flats (0)' }).press('Enter');
  const xray = design.getByRole('button', { name: 'X-ray', exact: true });
  await expect(xray).toBeEnabled();
  await xray.press('Enter');
  await expect(page.locator('#three-xray-proposed')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => (window as any).isThreeModeActive())).toBe(true);
  await expect(page.locator('#three-mode-floor-cutaway')).toBeVisible();
  await expect(page.locator('#three-mode-floor-cutaway')).toHaveValue('0');
  await expect(page.locator('#three-xray-zoom-note')).toBeHidden();
  await expect(page.locator('.xray-skip-label:visible')).toHaveCount(0);
  await expect.poll(() => new URL(page.url()).searchParams.get('xrayBuilding')).toBe(`design::${cid}::0`);
});

test('a published building design lists indexed flats in its own tab', async ({ mockApi: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/property-offers?**', route => {
    const cid = new URL(route.request().url()).searchParams.get('design');
    const propertyOffers = cid ? [{ cid: LISTING, status: 'open', content: { direction: 'sell', price: '2410000', currency: 'USDC',
      asset: { kind: 'flat', xrayBuilding: `design::${cid}::0`, unit: '4::2', at: '45.80025,15.98281,19' } } }] : [];
    return route.fulfill({ json: { propertyOffers } });
  });
  await openCity(page);
  const id = await createBuilding(page);
  const localDesign = stackSection(page, 'designs');
  await localDesign.getByRole('tab', { name: 'Flats', exact: true }).press('Enter');
  const localXray = localDesign.getByRole('button', { name: 'X-ray', exact: true });
  await expect(localXray).toBeEnabled();
  await localXray.press('Enter');
  await expect(page.locator('#three-xray-proposed')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('path.cb-xray-flat').first()).toBeVisible();
  await page.locator('#three-xray-close').click();
  const content = await page.evaluate(id => {
    const w = window as any;
    const proposal = w.proposalStorage.getProposal(id);
    return w.DesignRecord.published({ ...proposal, title: 'Published apartments' });
  }, id);
  const cid = fileDesign(pageIndex(page), content, {
    binding: { parcels: [{ parcelId: PARCEL_ID, overlapM2: 100, intrusionM: 10 }], touched: [], toleranceM: 0, coverage: 'complete', unsurveyedM2: 0, siteM2: 100, source: 'server:e2e-fixture-cadastre' },
  });
  await openCity(page);
  await openParcel(page);
  await expect(page.locator('#click-stack .click-stack__object-tab[data-kind="designs"]')).toHaveAccessibleName('Designs (2)');
  await expandStackSection(page, 'designs');
  const design = stackSection(page, 'designs');
  await expect(design.locator('.click-stack__selector option').filter({ hasText: 'Published apartments' })).toHaveCount(1);
  await selectNativeOption(design.locator('.click-stack__selector'), cid);
  const flats = design.getByRole('tab', { name: 'Flats (1)', exact: true });
  await flats.press('Enter');
  await expect(design.getByRole('tab', { name: 'Ownership', exact: true })).toHaveCount(0);
  const panel = design.locator('.building-ownership__page');
  await expect(panel.locator('.building-ownership__row')).toContainText('For sale');
  await expect(panel.getByRole('heading', { name: 'The land it stands on' })).toHaveCount(0);
  const href = await panel.getByRole('link', { name: 'View the flat in X-ray' }).getAttribute('href');
  expect(new URL(href!).searchParams.get('xrayBuilding')).toBe(`design::${cid}::0`);

  await design.getByRole('tab', { name: 'Parcels (1)', exact: true }).press('Enter');
  await expect(design.locator('.click-stack__choices[data-kind="parcels"] .click-stack__chip')).toHaveCount(1);
  await design.getByRole('tab', { name: 'Stats', exact: true }).press('Enter');
  const mapStats = design.locator('[data-design-stats]');
  const mapFloorArea = mapStats.getByRole('row', { name: /Floor area/ }).getByRole('cell').last();
  await expect(mapFloorArea).toHaveText(/[1-9].*m²/);
  const expectedFloorArea = await mapFloorArea.innerText();
  await expect(mapStats.getByRole('button', { name: 'Switch to 3D model to use this' })).toHaveCount(0);

  await page.locator('#mode-3d-toggle').click();
  await expect(page.locator('#three-container canvas')).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(cid => {
    const w = window as any;
    return w.showThreeModeDesign(w.DesignSync.localCopyOf(cid).proposalId);
  }, cid)).toBe(true);
  const modelDesign = page.locator('#three-click-stack .click-stack__section[data-kind="designs"]');
  await modelDesign.getByRole('tab', { name: 'Flats (1)', exact: true }).press('Enter');
  await expect(modelDesign.locator('.building-ownership__row')).toContainText('For sale');
  await modelDesign.getByRole('tab', { name: 'Stats', exact: true }).press('Enter');
  await expect(modelDesign.locator('[data-design-stats]').getByRole('row', { name: /Floor area/ }).getByRole('cell').last()).toHaveText(expectedFloorArea);
});

test('a building’s Ownership tab lists its plot and the flats the indexes name, with a coin while one is for sale', async ({ mockApi: page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockFootprintCells(page, () => [{ id: 'observed-house', name: 'Existing house', building: 'yes',
    geometry: { type: 'Polygon', coordinates: [[[15.98272,45.80015],[15.98290,45.80015],[15.98290,45.80035],[15.98272,45.80035],[15.98272,45.80015]]] } }]);
  const asked: Record<string, string[]> = { offers: [], rounds: [], requests: [] };
  const flat = (building: string, unit: string) => ({ kind: 'flat', xrayBuilding: building, unit, at: '45.80025,15.98281,19' });
  await page.route('**/property-offers?**', route => {
    const q = new URL(route.request().url()).searchParams;
    const building = q.get('xrayBuilding');
    if (building) asked.offers.push(building);
    const propertyOffers = building ? [{ cid: LISTING, status: 'open', onchain: null, content: { schema: 'property-offer/v2', city: 'zg', direction: 'sell', currency: 'USDC',
      price: '2410000', asset: flat(building, '4::2'), expiresAt: '2030-01-01T00:00:00.000Z', proposer: SELLER, lens: { members: [], threshold: 0 }, payouts: [{ recipient: SELLER, amount: '2410000' }] } }] : [];
    return route.fulfill({ json: { hasMore: false, propertyOffers } });
  });
  await page.route('**/agreements/apartment-offers?**', route => {
    const building = new URL(route.request().url()).searchParams.get('xrayBuilding') || '';
    asked.rounds.push(building);
    return route.fulfill({ json: { offers: [{ cid: 'round', title: 'Round', city: 'zg', unitId: 'u1', xrayBuilding: building, unit: '1::3', label: 'A-1-3', depositUsdcAtomic: '1' }] } });
  });
  await page.route('**/holding-requests?**', route => {
    const building = new URL(route.request().url()).searchParams.get('xrayBuilding') || '';
    asked.requests.push(building);
    return route.fulfill({ json: { hasMore: false, nextOffset: null, holdingRequests: [{ id: 'r1', request: { city: 'zg', asset: flat(building, '2::1'), claimant: CLAIMANT, lensMembers: [SELLER] } }] } });
  });

  await openCity(page);
  await setExistingBuildings(page);
  await page.locator('#planning-views-button').click();
  await expect.poll(() => page.evaluate(() => (window as any).buildingFeaturePool.some((f: any) => f.properties.id === 'observed-house'))).toBe(true);
  await clickMapPoint(page, 15.98281, 45.80025);
  await expect(stackSection(page, 'built')).toContainText('Existing house');

  // The page asks each index for this building's flats by its flat address, and the tab carries the coin.
  const building = await page.evaluate(() => {
    const w = window as any, feature = w.buildingFeaturePool.find((f: any) => f.properties.id === 'observed-house');
    // X-ray names a standing building by the city's id (three-mode.js nativeApartmentBuilding).
    return w.BuildingOwnership.buildingAddress(w.BuildingUnitLinks, w.CityConfigManager.getCurrentCityId(), feature.properties);
  });
  expect(building).toBeTruthy();
  await expect.poll(() => [asked.offers.includes(building), asked.rounds.includes(building), asked.requests.includes(building)]).toEqual([true, true, true]);
  const tab = page.locator('#click-stack [role="tab"][data-page="building-ownership"]');
  await expect(tab).toContainText('Ownership');
  await expect(tab.getByRole('img', { name: 'offers on chain' })).toBeVisible();

  await tab.click();
  const sheet = page.locator('#click-stack [data-stack-page-key="building-ownership"]');
  await expect(sheet.getByRole('heading', { name: 'The land it stands on' })).toBeVisible();
  await expect(sheet.locator('.building-ownership__row').first()).toContainText('Plot');
  const flats = sheet.locator('section').nth(1).locator('.building-ownership__row');
  // The flat for sale first, then by storey: the round's flat on floor 1, the asked one on floor 2.
  await expect(flats).toHaveCount(3);
  await expect(flats.nth(0)).toContainText('For sale');
  await expect(flats.nth(1)).toContainText('Developer round');
  await expect(flats.nth(2)).toContainText('Holder asked');
  const xray = new URL(await sheet.getByRole('link', { name: 'Open the building in X-ray' }).getAttribute('href') as string);
  expect([xray.searchParams.get('xrayBuilding'), xray.searchParams.has('unit')]).toEqual([building, false]);
  // Ownership opens the flat's own sheet.
  await flats.nth(0).getByRole('button', { name: /^Ownership:/ }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Offers on it' })).toBeVisible();
});

test('a page drawn before the parcels under it loaded finds its plot when its tab is opened', async ({ mockApi: page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockFootprintCells(page, () => [{ id: 'observed-house', name: 'Existing house', building: 'yes',
    geometry: { type: 'Polygon', coordinates: [[[15.98272,45.80015],[15.98290,45.80015],[15.98290,45.80035],[15.98272,45.80035],[15.98272,45.80015]]] } }]);
  await page.route('**/property-offers?**', route => route.fulfill({ json: { hasMore: false, propertyOffers: [] } }));
  await page.route('**/agreements/apartment-offers?**', route => route.fulfill({ json: { offers: [] } }));
  await page.route('**/holding-requests?**', route => route.fulfill({ json: { hasMore: false, nextOffset: null, holdingRequests: [] } }));

  await openCity(page);
  await setExistingBuildings(page);
  await page.locator('#planning-views-button').click();
  await expect.poll(() => page.evaluate(() => (window as any).buildingFeaturePool.some((f: any) => f.properties.id === 'observed-house'))).toBe(true);
  // As when a design is opened from a link: no parcel under the building has loaded when its page is drawn.
  await page.evaluate(() => { const w = window as any; w.__collectParcels = w.collectParcelsIntersectingFootprint; w.collectParcelsIntersectingFootprint = () => []; });
  await clickMapPoint(page, 15.98281, 45.80025);
  await expect(stackSection(page, 'built')).toContainText('Existing house');
  const sheet = page.locator('#click-stack [data-stack-page-key="building-ownership"]');
  await expect(sheet).toContainText('No loaded plot lies under this building');

  await page.evaluate(() => { const w = window as any; w.collectParcelsIntersectingFootprint = w.__collectParcels; });
  await page.locator('#click-stack [role="tab"][data-page="building-ownership"]').click();
  await expect(sheet.locator('.building-ownership__row').first()).toContainText('Plot');
  await expect(sheet).not.toContainText('No loaded plot lies under this building');
});

test('a page whose parcels load while its indexes are still being read finds its plot when the reads end', async ({ mockApi: page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockFootprintCells(page, () => [{ id: 'observed-house', name: 'Existing house', building: 'yes',
    geometry: { type: 'Polygon', coordinates: [[[15.98272,45.80015],[15.98290,45.80015],[15.98290,45.80035],[15.98272,45.80035],[15.98272,45.80015]]] } }]);
  let release: () => void = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/property-offers?**', route => route.fulfill({ json: { hasMore: false, propertyOffers: [] } }));
  await page.route('**/agreements/apartment-offers?**', async route => { await held; return route.fulfill({ json: { offers: [] } }); });
  await page.route('**/holding-requests?**', route => route.fulfill({ json: { hasMore: false, nextOffset: null, holdingRequests: [] } }));

  await openCity(page);
  await setExistingBuildings(page);
  await page.locator('#planning-views-button').click();
  await expect.poll(() => page.evaluate(() => (window as any).buildingFeaturePool.some((f: any) => f.properties.id === 'observed-house'))).toBe(true);
  await page.evaluate(() => { const w = window as any; w.__collectParcels = w.collectParcelsIntersectingFootprint; w.collectParcelsIntersectingFootprint = () => []; });
  await clickMapPoint(page, 15.98281, 45.80025);
  await expect(stackSection(page, 'built')).toContainText('Existing house');
  // The tab is opened while the developer-round read is still pending, then the parcels load.
  await page.locator('#click-stack [role="tab"][data-page="building-ownership"]').click();
  await page.evaluate(() => { const w = window as any; w.collectParcelsIntersectingFootprint = w.__collectParcels; });
  release();
  const sheet = page.locator('#click-stack [data-stack-page-key="building-ownership"]');
  await expect(sheet.locator('.building-ownership__row').first()).toContainText('Plot');
});
