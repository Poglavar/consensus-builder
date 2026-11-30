import { test, expect } from '../helpers/fixtures';
import { openCity, stubBasemapTiles } from '../helpers/runtime';
import { selectNativeOption } from '../helpers/controls';

const builder = require('../../frontend/js/intent-design.js');
const turf = require('../../backend/node_modules/@turf/turf');

test('Hare separates lane grading from destination reachability and traces a chosen ride', async ({ mockApi: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubBasemapTiles(page);
  await openCity(page);

  const lat = 45.80025, lng = 15.9817;
  const site = (x: number) => ({ type: 'Polygon', coordinates: [[
    [x, lat - 0.00015], [x + 0.00008, lat - 0.00015], [x + 0.00008, lat - 0.00009], [x, lat - 0.00009], [x, lat - 0.00015]
  ]] });
  const authoredAt = '2026-10-23T00:00:00.000Z';
  const home = builder.build({ kind: 'building', site: site(lng), city: 'zg', title: 'Starter homes', floors: 3, authoredAt }, { turf });
  const park = builder.build({ kind: 'space', spaceKind: 'park', site: site(lng + 0.001), city: 'zg', title: 'Library garden', authoredAt }, { turf });
  await page.addScriptTag({ url: '/js/intent-design.js' });
  const stored = await page.evaluate(async ({ home, park, lat, lng, authoredAt }) => {
    const w = window as any, apiBase = w.DesignSync.apiBase();
    const street = w.IntentDesign.build({ kind: 'road', points: [[lng - 0.0001, lat], [lng + 0.0013, lat]], city: 'zg',
      title: 'Riding street', preset: '1+1 with cycle lanes', authoredAt });
    const members = [home, park, street].map(content => w.DesignSync.localDesignFromRow({ cid: w.Cid.cidOfObject(content), content }, { apiBase }));
    const plan = w.PlanWorkspace.save(w.PlanComposition.create('Cycling test plan', members, w.MapShare.capture(w)));
    await w.ClickStack.showPlan(plan, { designs: members, draft: true });
    return { cid: plan.cid, snapshot: w.PersistentStorage.getItem('plan:' + plan.cid) };
  }, { home, park, lat, lng, authoredAt });
  const stack = page.locator('#click-stack');
  await stack.getByRole('tab', { name: 'Stats & analysis' }).press('Enter');
  const hare = stack.getByRole('button', { name: 'Hare Cycling', exact: true });
  await hare.press('Enter');
  const panel = page.getByRole('dialog', { name: 'Hare · Cycling' });
  await expect(panel.getByRole('status')).toContainText('Cycling from Starter homes to Library garden');
  await expect(page.locator('.critic-tour-spotlight')).toHaveCount(1);
  const marker = page.locator('.critic-tour-marker--hare');
  const position = await marker.evaluate(el => (el as HTMLElement).style.transform);
  await expect.poll(() => marker.evaluate(el => (el as HTMLElement).style.transform)).not.toEqual(position);
  await expect(panel.locator('[data-hare="score"]')).toHaveText('70/100 lane quality');
  await expect(panel.getByRole('row', { name: /Parks & squares/ }).getByRole('cell')).toHaveText(['1 of 1', '1 of 1']);
  await panel.getByText('Inspect a ride', { exact: true }).press('Enter');
  await panel.getByRole('searchbox', { name: 'Find a residential building' }).fill('Starter');
  await panel.getByRole('combobox', { name: 'Destination', exact: true }).selectOption({ label: 'Library garden' });
  await expect(panel.locator('[data-hare="trip"]')).toHaveText(/min to Library garden/);
  await panel.getByRole('button', { name: 'Show on map', exact: true }).press('Enter');
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(hare).toBeFocused();
  expect(await page.evaluate(cid => (window as any).PersistentStorage.getItem('plan:' + cid), stored.cid)).toBe(stored.snapshot);
  const dog = stack.getByRole('button', { name: 'Dog Walkability' });
  await dog.press('Enter');
  const walking = page.getByRole('dialog', { name: 'Dog · Walkability' });
  await expect(walking.getByRole('status')).toContainText('Walking from Starter homes to Library garden');
  await expect(page.locator('.critic-tour-marker--dog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dog).toBeFocused();
  await expect(walking).toBeHidden();
  await expect(page.locator('.critic-tour-spotlight')).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await dog.press('Enter');
  await expect(walking.locator('[data-dog="score"]')).toBeVisible();
  await expect(walking.getByRole('button', { name: 'Skip animation' })).toHaveCount(0);
  await expect(page.locator('.critic-tour-marker--dog')).toHaveCount(0);
});

test('Hare and Dog trip pickers choose homes, destination types and places, locate an unlinked park and close', async ({ mockApi: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await stubBasemapTiles(page);
  await openCity(page);

  const lat = 45.80025, lng = 15.9817;
  const site = (x: number, y = lat - 0.00015) => ({ type: 'Polygon', coordinates: [[
    [x, y], [x + 0.00008, y], [x + 0.00008, y + 0.00006], [x, y + 0.00006], [x, y]
  ]] });
  const authoredAt = '2026-10-23T00:00:00.000Z';
  // Two homes, one with shops on its ground floor; a park by the street and one 200 m away from any path.
  const designs = [
    builder.build({ kind: 'building', site: site(lng), city: 'zg', title: 'Starter homes', floors: 3, authoredAt }, { turf }),
    builder.build({ kind: 'building', site: site(lng + 0.0005), city: 'zg', title: 'Corner shops', floors: 3, use: 'residential-shops', authoredAt }, { turf }),
    builder.build({ kind: 'space', spaceKind: 'park', site: site(lng + 0.001), city: 'zg', title: 'Library garden', authoredAt }, { turf }),
    builder.build({ kind: 'space', spaceKind: 'park', site: site(lng + 0.0005, lat + 0.0018), city: 'zg', title: 'Remote meadow', authoredAt }, { turf }),
  ];
  await page.addScriptTag({ url: '/js/intent-design.js' });
  await page.evaluate(async ({ designs, lat, lng, authoredAt }) => {
    const w = window as any, apiBase = w.DesignSync.apiBase();
    const street = w.IntentDesign.build({ kind: 'road', points: [[lng - 0.0001, lat], [lng + 0.0013, lat]], city: 'zg',
      title: 'Riding street', preset: '1+1 with cycle lanes', authoredAt });
    const members = [...designs, street].map(content => w.DesignSync.localDesignFromRow({ cid: w.Cid.cidOfObject(content), content }, { apiBase }));
    const plan = w.PlanWorkspace.save(w.PlanComposition.create('Trip picker plan', members, w.MapShare.capture(w)));
    await w.ClickStack.showPlan(plan, { designs: members, draft: true });
  }, { designs, lat, lng, authoredAt });
  const stack = page.locator('#click-stack');
  await stack.getByRole('tab', { name: 'Stats & analysis' }).press('Enter');

  const hare = stack.getByRole('button', { name: 'Hare Cycling', exact: true });
  await hare.press('Enter');
  const riding = page.getByRole('dialog', { name: 'Hare · Cycling' });
  await expect(riding.locator('[data-hare="score"]')).toBeVisible();
  await riding.getByText('Inspect a ride', { exact: true }).press('Enter');
  const rideHome = riding.getByRole('combobox', { name: 'Residential building', exact: true });
  const rideType = riding.getByRole('combobox', { name: 'Destination type', exact: true });
  const rideTarget = riding.getByRole('combobox', { name: 'Destination', exact: true });
  const rideTrip = riding.locator('[data-hare="trip"]');
  await expect(rideHome).toHaveValue(/^building:/);
  await expect(rideHome.locator('option:checked')).toHaveText('Corner shops');
  // Shops: the shops are in the first home itself, and a ride away from the other.
  await selectNativeOption(rideType, 'shops');
  await expect(rideTarget.locator('option')).toHaveText(['Nearest reachable', 'Corner shops']);
  await expect(rideTrip).toHaveText('Corner shops is in this building.');
  await selectNativeOption(rideHome, { label: 'Starter homes' });
  await expect(rideTrip).toHaveText(/^About \d+ min to Corner shops\.$/);
  // Parks: the park off the network has no ride; the one by the street has.
  await selectNativeOption(rideType, 'green');
  await expect(rideTarget.locator('option')).toHaveText(['Nearest reachable', 'Library garden', 'Remote meadow']);
  await selectNativeOption(rideTarget, { label: 'Remote meadow' });
  await expect(rideTrip).toHaveText('The plan network has no rideable route for this trip.');
  await selectNativeOption(rideTarget, { label: 'Library garden' });
  await expect(rideTrip).toHaveText(/^About \d+ min to Library garden\.$/);
  // The unreachable park's own button marks it alone on the map.
  const rideRoute = page.locator('.leaflet-overlay-pane path[stroke="#6334b8"]');
  await expect(rideRoute).toHaveCount(2);
  await riding.getByText('Network gaps', { exact: true }).press('Enter');
  await riding.getByRole('button', { name: 'Remote meadow', exact: true }).click();
  await expect(rideRoute).toHaveCount(1);
  await riding.getByRole('button', { name: 'Close cycling assessment', exact: true }).click();
  await expect(riding).toBeHidden();
  await expect(rideRoute).toHaveCount(0);
  await expect(hare).toBeFocused();

  const dog = stack.getByRole('button', { name: 'Dog Walkability', exact: true });
  await dog.press('Enter');
  const walking = page.getByRole('dialog', { name: 'Dog · Walkability' });
  await expect(walking.locator('[data-dog="score"]')).toBeVisible();
  await walking.getByText('Inspect a walk', { exact: true }).press('Enter');
  const walkHome = walking.getByRole('combobox', { name: 'Residential building', exact: true });
  const walkType = walking.getByRole('combobox', { name: 'Destination', exact: true });
  const walkTrip = walking.locator('[data-dog="trip"]');
  await expect(walkHome.locator('option')).toHaveText(['Corner shops', 'Starter homes']);
  await selectNativeOption(walkHome, { label: 'Starter homes' });
  await expect(walkTrip).toHaveText(/^About \d+ min to Library garden\.$/);
  await selectNativeOption(walkType, 'shops');
  await expect(walkTrip).toHaveText(/^About \d+ min to Corner shops\.$/);
  // Show on map brings the chosen walk back into view after the map moved away.
  await page.evaluate(() => (window as any).map.setView([45.81, 15.95], 16, { animate: false }));
  const inView = () => page.evaluate(([lat, lng]) => (window as any).map.getBounds().contains([lat, lng]), [lat - 0.00012, lng + 0.00004]);
  expect(await inView()).toBe(false);
  await walking.getByRole('button', { name: 'Show on map', exact: true }).click();
  await expect.poll(inView).toBe(true);
  // The search narrows the homes; the remaining one has the shops inside.
  await walking.getByRole('searchbox', { name: 'Find a residential building' }).fill('Corner');
  await expect(walkHome.locator('option')).toHaveText(['Corner shops']);
  await expect(walkTrip).toHaveText('Corner shops is in this building.');
  const walkRoute = page.locator('.leaflet-overlay-pane path[stroke="#6b39b1"]');
  await walking.getByText('Network gaps', { exact: true }).press('Enter');
  await walking.getByRole('button', { name: 'Remote meadow', exact: true }).click();
  await expect(walkRoute).toHaveCount(1);
  await walking.getByRole('button', { name: 'Close walkability', exact: true }).click();
  await expect(walking).toBeHidden();
  await expect(walkRoute).toHaveCount(0);
  await expect(dog).toBeFocused();
});
