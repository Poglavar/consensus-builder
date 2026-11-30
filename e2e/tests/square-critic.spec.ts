import { openPlanActions } from '../helpers/plan-actions';
import { test, expect } from '../helpers/fixtures';
import { createSpace, openCity, stubBasemapTiles } from '../helpers/runtime';
import { selectNativeOption } from '../helpers/controls';

const builder = require('../../frontend/js/intent-design.js');
const turf = require('../../backend/node_modules/@turf/turf');

test('the Cat explains square edges on the map without applying the saved plan', async ({ mockApi: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubBasemapTiles(page);
  await openCity(page);
  const id = await createSpace(page, 'square');
  await page.keyboard.press('Escape');
  await page.evaluate(id => (window as any).ProposalManager.unapplyProposal(id), id);
  const row = await openPlanActions(page, 'Square plan', [id]);
  await row.getByText('Choose a critic', { exact: true }).press('Enter');
  const cat = row.getByRole('button', { name: 'Cat Square enclosure', exact: true });
  const cid = await row.getAttribute('data-list-id');
  const savedState = () => page.evaluate(({ cid, id }) => {
    const w = window as any;
    return { plan: w.PersistentStorage.getItem('plan:' + cid), applied: w.isApplied(w.proposalStorage.getProposal(id)) };
  }, { cid, id });
  const before = await savedState();
  await page.evaluate(() => {
    const w = window as any;
    w.DemolitionIndex.stockUnder = async () => [];
  });
  await cat.press('Enter');
  const panel = page.getByRole('dialog', { name: 'Cat · Square enclosure', exact: true });
  await expect(panel.getByRole('button', { name: 'Close square enclosure' })).toBeFocused();
  await expect(panel.getByRole('combobox', { name: 'Public square', exact: true })).toBeVisible();
  await expect(panel.getByRole('status')).toContainText('Checking side');
  await panel.getByRole('button', { name: 'Skip animation' }).press('Enter');
  await expect(panel.locator('[data-cat="total"]')).toHaveText('0% of the perimeter defined by buildings');
  await expect(panel.locator('[data-cat="scoreCard"]')).toContainText('0/100');
  await expect(panel.locator('[data-cat="scoreCard"]')).toContainText('Mostly open');
  const gap = page.locator('.square-critic-edge-gap').first();
  await expect(gap).toHaveCSS('stroke', 'rgb(184, 104, 33)');
  expect(await gap.evaluate(path => (path as unknown as SVGPathElement).getTotalLength())).toBeGreaterThan(0);
  const side = panel.getByRole('button', { name: /^Side 1 / });
  await side.press('Enter');
  await expect(side).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByText('Pedestrian access is unverified.', { exact: false })).toBeVisible();
  expect(await savedState()).toEqual(before);
  expect(before.applied).toBe(false);
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect.poll(() => panel.evaluate(el =>
    document.querySelector('.square-critic-ground')!.getBoundingClientRect().bottom < el.getBoundingClientRect().top)).toBe(true);

  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(cat).toBeFocused();
  await expect(page.locator('.square-critic-edge-gap')).toHaveCount(0);

  await page.evaluate(() => {
    (window as any).DemolitionIndex.stockUnder = async () => { throw new Error('test building source unavailable'); };
  });
  await row.getByRole('button', { name: /^Open / }).click();
  const stack = page.locator('#click-stack');
  await stack.getByRole('tab', { name: 'Stats & analysis' }).click();
  const panelCat = stack.getByRole('button', { name: 'Cat Square enclosure' });
  await expect(stack.getByRole('button', { name: 'Plan stats', exact: true })).toBeVisible();
  await panelCat.press('Enter');
  await expect(panel.getByRole('status')).toContainText('Surrounding building data is unavailable');
  await expect(panel.locator('[data-cat="total"]')).toHaveText('At least 0% of the perimeter defined by buildings');
  await expect(panel.locator('[data-cat="scoreCard"]')).toContainText('Minimum score with available data');
  await expect(page.locator('.square-critic-edge-unknown').first()).toHaveCSS('stroke', 'rgb(111, 119, 129)');
  await expect(page.locator('.square-critic-edge-gap')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(stack.getByRole('tab', { name: 'Stats & analysis' })).toHaveAttribute('aria-selected', 'true');
  await expect(panelCat).toBeFocused();
});

test('the Cat measures the square chosen in its picker and its close button ends the walk', async ({ mockApi: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await stubBasemapTiles(page);
  await openCity(page);
  const lat = 45.80025, lng = 15.9817, authoredAt = '2026-10-23T00:00:00.000Z';
  const box = (w: number, s: number, e: number, n: number) => ({ type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });
  // An open square on its own, and a second one with a building of the plan along its north edge.
  const designs = [
    builder.build({ kind: 'space', spaceKind: 'square', site: box(lng, lat + 0.0015, lng + 0.0004, lat + 0.0017), city: 'zg', title: 'Open square', authoredAt }, { turf }),
    builder.build({ kind: 'space', spaceKind: 'square', site: box(lng, lat, lng + 0.0005, lat + 0.00027), city: 'zg', title: 'Market square', authoredAt }, { turf }),
    builder.build({ kind: 'building', site: box(lng, lat + 0.00032, lng + 0.0005, lat + 0.0005), city: 'zg', title: 'Market hall', floors: 4, authoredAt }, { turf }),
  ];
  await page.addScriptTag({ url: '/js/intent-design.js' });
  await page.evaluate(async designs => {
    const w = window as any, apiBase = w.DesignSync.apiBase();
    w.DemolitionIndex.stockUnder = async () => [];
    const members = designs.map((content: any) => w.DesignSync.localDesignFromRow({ cid: w.Cid.cidOfObject(content), content }, { apiBase }));
    const plan = w.PlanWorkspace.save(w.PlanComposition.create('Two squares', members, w.MapShare.capture(w)));
    await w.ClickStack.showPlan(plan, { designs: members, draft: true });
  }, designs);
  const stack = page.locator('#click-stack');
  await stack.getByRole('tab', { name: 'Stats & analysis' }).press('Enter');
  const cat = stack.getByRole('button', { name: 'Cat Square enclosure', exact: true });
  await cat.press('Enter');
  const panel = page.getByRole('dialog', { name: 'Cat · Square enclosure', exact: true });
  const picker = panel.getByRole('combobox', { name: 'Public square', exact: true });
  const total = panel.locator('[data-cat="total"]');
  await expect(picker.locator('option')).toHaveText(['Market square', 'Open square']);
  await expect(total).toHaveText(/^[1-9][0-9.,]*% of the perimeter defined by buildings$/);
  await expect(panel.getByRole('button', { name: /^Side \d+ [1-9][0-9.,]*% defined/ })).toHaveCount(1);
  await selectNativeOption(picker, { label: 'Open square' });
  await expect(total).toHaveText('0% of the perimeter defined by buildings');
  await expect(panel.locator('[data-cat="scoreCard"]')).toContainText('Mostly open');
  await expect(panel.getByRole('button', { name: /^Side \d+ [1-9][0-9.,]*% defined/ })).toHaveCount(0);
  // Every side of the open square is drawn as a gap.
  await expect(page.locator('.square-critic-edge-gap')).toHaveCount(4);

  await panel.getByRole('button', { name: 'Close square enclosure', exact: true }).click();
  await expect(panel).toBeHidden();
  await expect(page.locator('.square-critic-edge-gap')).toHaveCount(0);
  await expect(cat).toBeFocused();
});
