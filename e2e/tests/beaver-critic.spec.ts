import { test, expect } from '../helpers/fixtures';
import { createSpace, openCity, stubBasemapTiles } from '../helpers/runtime';
import { fillNativeDateTime, selectNativeOption } from '../helpers/controls';

test('the Beaver uses the saved phase dates and shows the cost of an external connection delay', async ({ mockApi: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubBasemapTiles(page);
  await openCity(page);
  const id = await createSpace(page, 'square');
  await page.keyboard.press('Escape');
  const saved = await page.evaluate(async id => {
    const w = window as any;
    const record = w.proposalStorage.getProposal(id);
    const plan = w.PlanComposition.create('Early square', [record], w.MapShare.capture(w), {
      [w.DesignRecord.cidOf(record)]: { start: '2028-04', end: '2028-10' }
    });
    w.PlanWorkspace.save(plan);
    await w.ClickStack.showPlan(plan, { draft: true, designs: [record] });
    return { cid: plan.cid, storage: w.PersistentStorage.getItem('plan:' + plan.cid) };
  }, id);
  const stack = page.locator('#click-stack');
  await stack.getByRole('tab', { name: 'Stats & analysis' }).click();
  const beaver = stack.getByRole('button', { name: 'Beaver Independent phases', exact: true });
  await beaver.press('Enter');
  const panel = page.getByRole('dialog', { name: 'Beaver · Independent phases' });
  await expect(panel.getByRole('status')).toContainText(/Checking .*Square.*2028-10/i);
  await expect(page.locator('.critic-tour-marker--beaver')).toBeVisible();
  await panel.getByRole('button', { name: 'Skip animation' }).press('Enter');
  await expect(page.locator('.critic-tour-marker--beaver')).toHaveCount(0);
  await expect(panel.getByLabel('Assess by the end of')).toHaveValue('2028-10');
  await panel.getByText('Opening assumptions', { exact: true }).press('Enter');
  await panel.getByRole('searchbox', { name: 'Find buildings and public spaces' }).fill('Square');
  await panel.getByRole('button', { name: 'Select visible' }).click();
  await selectNativeOption(panel.getByLabel('Road access'), 'requires-connection');
  await selectNativeOption(panel.getByLabel('Servicing by assessment month'), 'ready');
  await panel.getByRole('button', { name: 'Apply assumptions' }).press('Enter');
  await expect(panel.locator('[data-beaver="score"]')).toHaveText(/^[1-9][0-9,]* m² of public space ready/);
  await panel.getByRole('checkbox', { name: 'Delay the external road connection' }).check();
  await expect(panel.locator('[data-beaver="score"]')).toHaveText('0 m² of public space ready');
  await expect(panel.locator('.beaver-critic-member[data-status="blocked"]')).toContainText('Waiting for external connection');
  await expect(panel.locator('[data-beaver="impact"]')).toContainText(/and [1-9][0-9,]* m² of public space/);
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

  // An assessment month before the square's completion leaves it to a later phase.
  await fillNativeDateTime(panel.getByLabel('Assess by the end of'), '2028-09');
  await expect(panel.locator('.beaver-critic-member[data-status="later"]')).toContainText('Completes after assessment month · 2028-10');
  // Clear selection disables the assumptions; the design's own checkbox selects it again.
  const setFor = panel.locator('[data-beaver="setFor"]');
  await panel.getByRole('button', { name: 'Clear selection', exact: true }).click();
  await expect(setFor).toHaveText('Selected designs (0)');
  await expect(panel.getByLabel('Road access')).toBeDisabled();
  await panel.locator('.beaver-critic-member input[type="checkbox"]').check();
  await expect(setFor).toHaveText('Selected designs (1)');
  // A test completion month moves the design into the assessed phase.
  const testMonth = panel.getByLabel('Test completion month');
  await expect(testMonth).toBeHidden();
  await selectNativeOption(panel.getByLabel('Completion date'), 'testDates');
  await expect(testMonth).toBeVisible();
  await fillNativeDateTime(testMonth, '2028-06');
  await panel.getByRole('button', { name: 'Apply assumptions' }).click();
  await expect(panel.locator('.beaver-critic-member[data-status="blocked"]')).toContainText('Waiting for external connection · 2028-06');

  await page.keyboard.press('Escape');
  await expect(beaver).toBeFocused();
  expect(await page.evaluate(cid => (window as any).PersistentStorage.getItem('plan:' + cid), saved.cid)).toBe(saved.storage);

  // The header's close button ends the assessment as Escape does.
  await beaver.press('Enter');
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Close phase assessment', exact: true }).click();
  await expect(panel).toBeHidden();
  await expect(page.locator('.critic-tour-marker--beaver')).toHaveCount(0);
  await expect(beaver).toBeFocused();
});
