import { openPlanActions } from '../helpers/plan-actions';
import { test, expect } from '../helpers/fixtures';
import { selectNativeOption } from '../helpers/controls';
import { openCity, createBuilding, createSpace, stackSection } from '../helpers/runtime';
import { mockFootprintCells } from '../helpers/mocks/building-data';
import { agreementPanel, openAgreementContentTab, openAgreementDecision, panelStatus, proposeOverPark } from '../helpers/agreements';
import type { Page } from '@playwright/test';

// Plan stats of a saved plan from its Lists row (the first test's way in).
async function openSavedPlanStats(page: Page, title: string, ids: string[]) {
  const row = await openPlanActions(page, title, ids);
  await row.getByRole('button', { name: 'Plan stats', exact: true }).click();
  const modal = page.locator('#plan-stats-modal');
  await expect(modal.locator('[data-plan-stat="scope"]')).toContainText(title);
  return modal;
}

test.describe('Plan arithmetic @features', () => {
  test('agreement Money can load first, retry a failed download and reuse changed Plan stats prices', async ({ mockApi: page }) => {
    test.setTimeout(90_000);
    await openCity(page);
    const { id } = await proposeOverPark(page, { title: 'Garden agreement' });
    await page.evaluate(id => (window as any).AgreementPanel.open(id), id);
    await panelStatus(page, 'current');
    const measurements = page.locator('script[src*="plan-measurements.js"]');
    const dialogScript = page.locator('script[src*="plan-stats.js"]');
    await expect(measurements).toHaveCount(0);
    await expect(dialogScript).toHaveCount(0);
    await page.route('**/plan-money.js*', route => route.abort(), { times: 1 });
    await openAgreementContentTab(page, 'Money');
    const money = agreementPanel(page).locator('[data-agreement-properties-panel="money"]');
    await expect(money.locator('[data-agreement-money-status="error"]')).toBeVisible();
    await money.getByRole('button', { name: 'Measure again' }).press('Enter');
    const assumptions = money.getByRole('button', { name: 'Change assumptions' });
    await expect(assumptions).toBeVisible({ timeout: 20_000 });
    await expect(dialogScript).toHaveCount(0);
    await assumptions.press('Enter');
    const modal = page.locator('#plan-stats-modal');
    await expect(modal).toBeVisible();
    await expect(modal.locator('[data-plan-stat="scope"]')).toContainText('Garden agreement');
    await modal.locator('#plan-stats-price').fill('5432');
    await modal.locator('[data-plan-stats-close]').first().click();
    await expect(money).toContainText('5,432 EUR per m²');
    await expect(assumptions).toBeFocused();
    await expect(measurements).toHaveCount(1);
    await expect(dialogScript).toHaveCount(1);
  });

  test('a saved plan counts its unapplied building independently of an unrelated applied park', async ({ mockApi: page }) => {
    test.setTimeout(120_000);
    await openCity(page);
    const building = await createBuilding(page);
    const row = await openPlanActions(page, 'Inspection plan', [building]);
    await page.locator('#proposals-button').click();
    await page.evaluate(id => (window as any).ProposalManager.unapplyProposal(id), building);
    await createSpace(page, 'park');
    const mapState = () => page.evaluate(() => {
      const w = window as any;
      return JSON.stringify({ designs: w.proposalStorage.getAllProposals(), fabric: w.LiveParcelFabric.list(), agents: w.agentStorage.getAllAgents() });
    });
    const before = await mapState();
    await page.locator('#proposals-button').click();
    await page.locator('[data-list-tab="plans"]').click();
    await expect(page.locator('script[src*="plan-stats.js"], script[src*="plan-measurements.js"]')).toHaveCount(0);
    await row.getByRole('button', { name: 'Plan stats', exact: true }).press('Enter');
    const modal = page.locator('#plan-stats-modal');
    await expect(modal).toBeVisible();
    expect(await mapState()).toBe(before);
    await expect(modal.getByRole('heading', { name: 'Plan stats', exact: true })).toBeVisible();
    await expect(modal.locator('[data-plan-stat="scope"]')).toContainText('Inspection plan');
    await test.info().attach('saved-plan-stats', { body: await modal.screenshot(), contentType: 'image/png' });
    const value = (key: string) => modal.locator(`[data-plan-stat="${key}"]`).innerText();
    expect(await value('buildings')).toMatch(/^1 /);
    expect(await value('open-space')).toBe('0');
    const floorArea = await value('floor-area');
    expect(Number(floorArea.replace(/[^\d]/g, ''))).toBeGreaterThan(0);
    const sales = await value('sales-value');
    await modal.locator('#plan-stats-price').fill('10000');
    await modal.locator('#plan-stats-price').press('Tab');
    await expect.poll(() => value('sales-value')).not.toBe(sales);
    // The building is laid out (plan-units.js), so its apartments are the layout's: the per-m² rule's
    // housing share leaves them, and people follow people per apartment.
    await expect.poll(() => value('apartments'), { timeout: 30_000 }).toMatch(/^[\d,]+ \(1 of 1 buildings laid out\)$/);
    const apartments = await value('apartments');
    const count = (text: string) => Number(text.split(' ')[0].replace(/[^\d]/g, ''));
    expect(count(apartments)).toBeGreaterThan(0);
    await modal.locator('#plan-stats-housing-share').fill('0');
    await modal.locator('#plan-stats-housing-share').press('Tab');
    await expect(modal.locator('#plan-stats-housing-share')).toHaveValue('0');
    expect(await value('apartments')).toBe(apartments);
    await modal.locator('#plan-stats-persons').fill('4');
    await modal.locator('#plan-stats-persons').press('Tab');
    await expect.poll(async () => count(await value('people'))).toBe(count(apartments) * 4);
    expect(await value('floor-area')).toBe(floorArea);
    await modal.locator('#plan-stats-housing-share').fill('100');
    await modal.locator('#plan-stats-efficiency').fill('100');
    await modal.locator('#plan-stats-apartment-size').fill('20');
    await modal.locator('#plan-stats-persons').fill('4');
    await modal.locator('#plan-stats-persons').press('Tab');
    await expect.poll(async () => Number((await value('people')).replace(/[^\d]/g, ''))).toBeGreaterThan(0);
    // Committed assumptions must show the values the unchanged yield formulas actually use.
    for (const [id, entered, effective] of [
      ['housing-share', '150', '100'], ['housing-share', '-1', '75'], ['housing-share', '0', '0'],
      ['efficiency', '150', '100'], ['efficiency', '0', '80'],
      ['apartment-size', '0', '65'], ['apartment-size', '-5', '65'], ['apartment-size', '', '65'],
      ['persons', '0', '2.4'], ['price', '-100', '0'],
    ]) {
      const input = modal.locator(`#plan-stats-${id}`);
      await input.fill(entered);
      await input.press('Tab');
      await expect(input).toHaveValue(effective);
      expect(await input.evaluate((el: HTMLInputElement) => el.validity.rangeUnderflow || el.validity.rangeOverflow || el.validity.valueMissing)).toBe(false);
    }
    expect(await value('floor-area')).toBe(floorArea);
    await modal.getByRole('button', { name: 'Close plan stats' }).click();
    await expect(modal).toBeHidden();
  });

  // Each price is a slider over the city's range and an exact number, kept in step; the figure it
  // prices follows either (sale price → sales value, construction → construction cost, and so on).
  test('every price in Plan stats moves its figure from its slider and from its number', async ({ mockApi: page }) => {
    test.setTimeout(120_000);
    await openCity(page);
    const building = await createBuilding(page);
    const modal = await openSavedPlanStats(page, 'Priced plan', [building]);
    const figure = (key: string) => modal.locator(`[data-plan-stat="${key}"]`).evaluate(node => node.textContent || '');
    await expect.poll(() => figure('sales-value')).toMatch(/\d/);
    for (const [key, priced] of [['price', 'sales-value'], ['construction', 'cost-construction'], ['dev-charge', 'cost-dev-charge'],
      ['land', 'cost-acquisition'], ['sale-tax', 'cost-tax'], ['rent', 'annual-rent']]) {
      const slider = modal.locator(`#plan-stats-${key}-slider`);
      const input = modal.locator(`#plan-stats-${key}`);
      // By keyboard: End takes the slider to the top of the range (Home when it is there already).
      const before = await figure(priced);
      const atTop = await slider.evaluate((el: HTMLInputElement) => el.value === el.max);
      await slider.focus();
      await page.keyboard.press(atTop ? 'Home' : 'End');
      const slid = await slider.inputValue();
      await expect(input, `${key} number follows its slider`).toHaveValue(slid);
      await expect.poll(() => figure(priced), { message: `${priced} follows the ${key} slider` }).not.toBe(before);
      // The exact number moves the slider and the figure back.
      // Halfway along the range, on one of the slider's steps.
      const { typed, step } = await slider.evaluate((el: HTMLInputElement) => {
        const min = Number(el.min), step = el.step === 'any' ? 0 : Number(el.step), half = (Number(el.max) - min) / 2;
        return { typed: String(step ? min + Math.round(half / step) * step : min + half), step };
      });
      const afterSlide = await figure(priced);
      await input.fill(typed);
      await input.press('Tab');
      await expect.poll(() => figure(priced), { message: `${priced} follows the ${key} number` }).not.toBe(afterSlide);
      expect(Math.abs(Number(await slider.inputValue()) - Number(await input.inputValue()))).toBeLessThanOrEqual(step);
    }
    await modal.getByRole('button', { name: 'Close plan stats' }).click();
    await expect(modal).toBeHidden();
  });

  // A published plan can be named in a link: Plan stats copies one that opens it, and its comparison
  // with what stands today copies one that opens that comparison (stats-link.js).
  test('Plan stats and its comparison with today copy links naming the published plan', async ({ mockApi: page }) => {
    test.setTimeout(120_000);
    await page.addInitScript(() => {
      (window as any).__copied = [];
      Object.defineProperty(navigator, 'clipboard', { configurable: true,
        value: { writeText: async (text: string) => { (window as any).__copied.push(text); } } });
    });
    await openCity(page);
    const { id } = await proposeOverPark(page, { title: 'Park agreement', author: 'Stats fixture' });
    const planCid = await page.evaluate(agreementId => (window as any).AgreementStore.get(agreementId).plan.cid, id);
    await page.evaluate(agreementId => (window as any).AgreementPanel.open(agreementId), id);
    await panelStatus(page, 'current');
    await openAgreementDecision(page);
    await openAgreementContentTab(page, 'Actions');
    await agreementPanel(page).getByRole('button', { name: 'See plan', exact: true }).click();
    const plan = stackSection(page, 'plans');
    await plan.getByRole('tab', { name: 'Stats & analysis', exact: true }).click();
    await plan.getByRole('button', { name: 'Plan stats', exact: true }).click();
    const modal = page.locator('#plan-stats-modal');
    const copied = () => page.evaluate(() => (window as any).__copied as string[]);
    const statsCopy = modal.locator('[data-plan-stats-copy-link]');
    await expect(statsCopy).toBeEnabled();
    await statsCopy.click();
    await expect.poll(async () => (await copied()).length).toBe(1);
    expect(new URL((await copied())[0]).searchParams.get('planStats')).toBe(planCid);

    await modal.getByRole('button', { name: 'Compare with what stands today', exact: true }).click();
    const comparison = page.getByRole('dialog', { name: 'Compare plans', exact: true });
    await expect(comparison.locator('th.plan-compare__plan')).toHaveText(['Present state', 'Park agreement']);
    const compareCopy = comparison.locator('[data-plan-compare-copy-link]');
    await expect(compareCopy).toBeEnabled();
    await compareCopy.click();
    await expect.poll(async () => (await copied()).length).toBe(2);
    expect(new URL((await copied())[1]).searchParams.get('comparePlans')).toBe(planCid);
    const [statsUrl, compareUrl] = await copied();
    await page.goto(statsUrl, { waitUntil: 'domcontentloaded' });
    await expect(modal).toBeVisible({ timeout: 20_000 });
    await expect(modal.locator('[data-plan-stat="scope"]')).toContainText('Park agreement');
    await page.goto(compareUrl, { waitUntil: 'domcontentloaded' });
    await expect(comparison.locator('th.plan-compare__plan')).toHaveText(['Present state', 'Park agreement'], { timeout: 20_000 });
  });

  // A column a passing failure left unmeasured, and agreements that could not be read, can be asked
  // for again; Measure on narrows every column to one parcel; the table downloads and prints.
  test('a comparison measures again, reads agreements again, measures on one parcel, downloads as CSV and prints', async ({ mockApi: page }) => {
    test.setTimeout(120_000);
    await openCity(page);
    const building = await createBuilding(page);
    await page.evaluate(id => (window as any).ProposalManager.unapplyProposal(id), building);
    await openPlanActions(page, 'Houses only', [building]);
    await page.locator('#proposals-button').click();
    await openPlanActions(page, 'Houses again', [building]);
    // The first parcel binding and the first agreements lookup of the comparison fail once.
    await page.route('**/designs/binding', route => route.fulfill({ status: 503, json: { error: 'Binding unavailable' } }), { times: 1 });
    await page.route(url => url.pathname === '/agreements' && url.searchParams.has('plan'),
      route => route.fulfill({ status: 503, json: { error: 'Index unavailable' } }), { times: 1 });
    await page.getByRole('button', { name: 'Compare plans', exact: true }).click();
    for (const title of ['Houses only', 'Houses again']) await page.getByRole('checkbox', { name: new RegExp(title) }).check();
    await page.locator('[data-lists-compare]').click();
    const dialog = page.locator('.plan-compare-dialog');
    const table = dialog.locator('[data-plan-compare]');
    const row = (label: RegExp) => table.locator('tr').filter({ has: page.locator('th[scope="row"]', { hasText: label }) }).locator('td');

    const measureAgain = dialog.locator('[data-plan-compare-retry]');
    const readAgain = dialog.locator('[data-plan-compare-backing-retry]');
    await expect(measureAgain).toHaveCount(1);
    await expect(measureAgain).toHaveAccessibleName('Measure Houses only again');
    await expect(table.locator('th.plan-compare__plan').nth(1)).toContainText('Not measured');
    // Measuring a column again also reads its agreements again, so the failed lookup is retried first.
    await expect(readAgain).toHaveCount(1);
    await expect(row(/^Agreements backing the plan/).filter({ has: page.locator('[data-plan-compare-backing-retry]') })).toContainText('Not read: Membership lookup returned HTTP 503');
    await readAgain.click();
    await expect(readAgain).toHaveCount(0);
    await expect(row(/^Agreements backing the plan/).filter({ hasText: 'Not read' })).toHaveCount(0);

    await measureAgain.click();
    await expect(dialog.locator('.plan-compare__error')).toHaveCount(0);
    await expect(dialog.locator('.plan-compare__status')).toHaveCount(0, { timeout: 30_000 });
    await expect(table.locator('th.plan-compare__plan')).toHaveText(['Present state', 'Houses only', 'Houses again']);
    expect((await row(/^Buildings/).allInnerTexts()).slice(1).map(text => text.split(' ')[0])).toEqual(['1', '1']);
    await expect(row(/^Agreements backing the plan/)).toHaveText(['—', 'No agreements on this plan revision', 'No agreements on this plan revision']);

    // Measure on one parcel: every column counts only what stands on it, and says so.
    const scope = dialog.locator('[data-plan-compare-scope]');
    const scopeNote = dialog.locator('.plan-compare__scope-note');
    await expect(scope).toHaveValue('all');
    await expect(scopeNote).toBeHidden();
    await selectNativeOption(scope, 'parcel:0');
    await expect(scope).toHaveValue('parcel:0');
    await expect(scopeNote).toBeVisible();
    await expect(dialog.locator('.plan-compare__status')).toHaveCount(0, { timeout: 30_000 });
    const parcelArea = Number((await scope.locator('option:checked').innerText()).match(/\(([\d,]+) m²/)![1].replace(/,/g, ''));
    for (const text of (await row(/^Plan area/).allInnerTexts()).slice(1)) expect(Number(text.replace(/[^\d]/g, ''))).toBeLessThanOrEqual(parcelArea);

    const download = page.waitForEvent('download');
    await dialog.locator('[data-plan-compare-csv]').click();
    const csv = await download;
    expect(csv.suggestedFilename()).toMatch(/^compare-plans-\d{4}-\d{2}-\d{2}\.csv$/);
    const chunks: Buffer[] = [];
    for await (const chunk of (await csv.createReadStream())!) chunks.push(Buffer.from(chunk));
    const text = Buffer.concat(chunks).toString('utf8');
    expect(text).toContain('Present state');
    expect(text).toMatch(/Houses only \(baf[a-z2-7]+\)/);
    expect(text).toContain('Agreements backing the plan');

    // Print is the operating system's dialog: the page prints the comparison alone while it is open.
    await page.evaluate(() => {
      const w = window as any;
      w.__printed = [];
      w.print = () => { w.__printed.push(document.documentElement.classList.contains('plan-compare-printing')); w.dispatchEvent(new Event('afterprint')); };
    });
    await dialog.locator('[data-plan-compare-print]').click();
    await expect.poll(() => page.evaluate(() => (window as any).__printed)).toEqual([true]);
    expect(await page.evaluate(() => document.documentElement.classList.contains('plan-compare-printing'))).toBe(false);
  });

  test('compare designs measures saved and published designs side by side without applying or storing them', async ({ mockApi: page }) => {
    test.setTimeout(120_000);
    await openCity(page);
    const building = await createBuilding(page);
    await page.evaluate(id => (window as any).ProposalManager.unapplyProposal(id), building);
    const park = await createSpace(page, 'park');
    // A published design this browser does not hold: the park's content under another title.
    const published = await page.evaluate(id => {
      const w = window as any;
      const content = { ...w.DesignRecord.published(w.proposalStorage.getProposal(id)), title: 'Published park' };
      return { cid: w.Cid.cidOfObject(content), content, city: content.city };
    }, park);
    await page.route('**/designs?**', route => route.fulfill({ json: { designs: [{ cid: published.cid, title: 'Published park', city: published.city }], hasMore: false } }));
    await page.route(`**/designs/${published.cid}`, route => route.fulfill({ json: published }));
    const titles = await page.evaluate(ids => ids.map(id => (window as any).proposalStorage.getProposal(id).title), [building, park]);
    const stored = () => page.evaluate(() => (window as any).proposalStorage.getAllProposals().map((p: any) => `${p.proposalId}:${p.applied === true}`).sort());
    const before = await stored();

    await page.locator('#proposals-button').click();
    const sheet = page.locator('#proposals-sheet');
    // The server listing changed after the app warmed its design index during startup.
    await sheet.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(sheet.getByRole('heading', { name: 'Published park', exact: true })).toBeVisible();
    await sheet.locator('#lists-actions').getByRole('button', { name: 'Compare designs', exact: true }).click();
    const compare = sheet.locator('[data-lists-compare]');
    await expect(compare).toBeDisabled();
    await expect(sheet.getByRole('button', { name: 'Continue', exact: true })).toHaveCount(0);
    const check = (title: string) => sheet.locator('#proposal-list-host .lists-item').filter({ has: page.getByRole('heading', { name: title, exact: true }) }).locator('input[type=checkbox]').check();
    await check(titles[0]);
    await expect(compare).toBeDisabled();
    await check(titles[1]);
    await expect(compare).toBeEnabled();
    await compare.click();
    const dialog = page.locator('.plan-compare-dialog');
    await expect(dialog.getByRole('heading', { name: 'Compare designs' })).toBeVisible();
    const table = dialog.locator('[data-plan-compare]');
    await expect(table.locator('th.plan-compare__plan')).toHaveText(['Present state', ...titles]);
    await expect(dialog.locator('.plan-compare__error')).toHaveCount(0);
    await expect(dialog.locator('[data-plan-compare-basis] option').first()).toHaveText('All compared designs');
    await selectNativeOption(dialog.locator('[data-plan-compare-basis]'), 'plan:0');
    await expect(dialog.locator('[data-plan-compare-basis]')).toHaveValue('plan:0');
    await expect(dialog.locator('.plan-compare__error')).toHaveCount(0);
    await selectNativeOption(dialog.locator('[data-plan-compare-basis]'), 'compared');
    await expect(dialog.locator('[data-plan-compare-basis]')).toHaveValue('compared');
    await expect(dialog.locator('[data-plan-compare-side-by-side]')).toBeEnabled();
    expect(await stored()).toEqual(before);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // A published design is fetched for the comparison, not downloaded into this browser. The list
    // stayed open under the dialog, its selection ended.
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('#proposal-list-host input[type=checkbox]')).toHaveCount(0);
    await sheet.locator('#lists-actions').getByRole('button', { name: 'Compare designs', exact: true }).click();
    await check(titles[0]);
    await check('Published park');
    await compare.click();
    await expect(dialog.getByRole('heading', { name: 'Compare designs' })).toBeVisible();
    await expect(table.locator('th.plan-compare__plan')).toHaveText(['Present state', titles[0], 'Published park']);
    await expect(dialog.locator('.plan-compare__error')).toHaveCount(0);
    expect(await stored()).toEqual(before);
    await dialog.screenshot({ path: test.info().outputPath('design-compare.png') });
    await test.info().attach('design-compare', { path: test.info().outputPath('design-compare.png'), contentType: 'image/png' });
  });

  test('compare plans measures several saved plans side by side without applying them', async ({ mockApi: page }) => {
    test.setTimeout(120_000);
    await openCity(page);
    const building = await createBuilding(page);
    await page.evaluate(id => (window as any).ProposalManager.unapplyProposal(id), building);
    const park = await createSpace(page, 'park');
    await openPlanActions(page, 'Houses only', [building]);
    await page.locator('#proposals-button').click();
    await openPlanActions(page, 'Houses and park', [building, park]);
    // From here on the parcel carries one existing two-storey building where the block stands: both
    // plans clear it (the block takes its parcel), the present state keeps it.
    const existing = await page.evaluate(id => (window as any).proposalStorage.getProposal(id).geometry.buildings[0].geometry, building);
    await page.evaluate(() => (window as any).BuildingCellLoader.clear());
    await mockFootprintCells(page, () => [{ id: 'existing-1', geometry: existing, height_m: null, floors: 2 }]);
    const applied = () => page.evaluate(() => (window as any).proposalStorage.getAllProposals().filter((p: any) => p.applied).map((p: any) => p.proposalId));
    const before = await applied();
    await page.getByRole('button', { name: 'Compare plans', exact: true }).click();
    const compare = page.locator('[data-lists-compare]');
    await expect(compare).toBeDisabled();
    for (const title of ['Houses only', 'Houses and park']) {
      await page.getByRole('checkbox', { name: new RegExp(title) }).check();
    }
    await expect(compare).toBeEnabled();
    await expect(page.locator('script[src*="plan-stats.js"]')).toHaveCount(0);
    await compare.click();
    const dialog = page.locator('.plan-compare-dialog');
    await expect(dialog.getByRole('heading', { name: 'Compare plans' })).toBeVisible();
    const table = dialog.locator('[data-plan-compare]');
    await expect(table).toHaveAttribute('data-plan-compare', 'plans-as-columns');
    await expect(dialog.locator('.plan-compare__status')).toHaveCount(0);
    await expect(table.locator('th.plan-compare__plan')).toHaveText(['Present state', 'Houses only', 'Houses and park']);
    await expect(dialog.locator('[data-plan-compare-basis]')).toHaveValue('compared');
    const row = (label: RegExp) => table.locator('tr').filter({ has: page.locator('th[scope="row"]', { hasText: label }) }).locator('td');
    await expect(row(/^Buildings/)).toHaveCount(3);
    const buildings = await row(/^Buildings/).allInnerTexts();
    const remaining = await row(/^of which existing that remain/).allInnerTexts();
    const added = await row(/^of which new/).allInnerTexts();
    // The present state is the existing building; each plan clears it and stands with its own.
    expect([buildings[0], remaining[0], added[0]].map(text => text.split(' ')[0])).toEqual(['1', '1', '0']);
    expect(remaining.slice(1).map(text => text.split(' ')[0])).toEqual(['0', '0']);
    expect(added.slice(1).map(text => text.split(' ')[0])).toEqual(['1', '1']);
    const openSpace = await row(/^Open space/).allInnerTexts();
    expect(openSpace.filter(text => text === '0')).toHaveLength(2);
    const publicLand = await row(/^Public land/).allInnerTexts();
    expect(publicLand[0]).toBe('0');
    expect(Number(publicLand[2].replace(/[^\d]/g, ''))).toBeGreaterThan(0);
    expect(await applied()).toEqual(before);
    await dialog.screenshot({ path: test.info().outputPath('plan-compare-columns.png') });
    await test.info().attach('plan-compare-columns', { path: test.info().outputPath('plan-compare-columns.png'), contentType: 'image/png' });
    await dialog.getByRole('button', { name: 'Swap rows and columns' }).click();
    await expect(table).toHaveAttribute('data-plan-compare', 'plans-as-rows');
    await expect(table.locator('th[scope="row"]')).toHaveCount(3);
    await dialog.screenshot({ path: test.info().outputPath('plan-compare-rows.png') });
    await test.info().attach('plan-compare-rows', { path: test.info().outputPath('plan-compare-rows.png'), contentType: 'image/png' });
  });

  test('compare agreements measures each agreement through its plan under its own title, and puts them side by side on the map', async ({ mockApi: page }) => {
    test.setTimeout(120_000);
    await openCity(page);
    const building = await createBuilding(page);
    await page.evaluate(id => (window as any).ProposalManager.unapplyProposal(id), building);
    const park = await createSpace(page, 'park');
    // Two stored agreements, each over its own plan, and one whose plan is not chosen yet.
    const agreements = await page.evaluate(({ building, park }) => {
      const w = window as any;
      const agreement = (title: string, ids: string[] | null, rule: any = { electorate: 'community', binding: false, approvalConfig: null, lens: [] }, deadline: string | null = null) => {
        const records = (ids || []).map(id => w.proposalStorage.getProposal(id));
        const plan = ids ? w.PlanComposition.create(`${title} plan`, records, { city: 'zagreb', at: '45.8,15.98,17', mode: '2d', language: 'en' }) : null;
        if (plan) w.PlanWorkspace.save(plan);
        return w.AgreementStore.save({ schema: 'agreement/v1', id: w.AgreementRecord.newId(), title, city: 'zagreb', createdAt: new Date().toISOString(),
          plan: plan ? { cid: plan.cid, content: plan.content } : null,
          designs: records.map((record: any) => ({ proposalId: record.proposalId, title: record.title, goal: record.goal, cid: w.DesignRecord.cidOf(record) })),
          inputs: { parcels: [], openGroundM2: 0 }, outputs: [], allocations: [], money: { currency: 'EUR', lines: [] },
          rule, deadline }).id;
      };
      return [agreement('Houses deal', [building], { electorate: 'owners', binding: false, approvalConfig: null, lens: [] }, '2027-03-01T00:00:00.000Z'),
        agreement('Houses and park vote', [building, park]), agreement('Unplanned terms', null)];
    }, { building, park });
    const applied = () => page.evaluate(() => (window as any).proposalStorage.getAllProposals().filter((p: any) => p.applied).map((p: any) => p.proposalId).sort());
    const before = await applied();

    await page.locator('#proposals-button').click();
    const sheet = page.locator('#proposals-sheet');
    await sheet.locator('[data-list-tab="agreements"]').click();
    await sheet.locator('#lists-actions').getByRole('button', { name: 'Compare agreements', exact: true }).click();
    const compare = sheet.locator('[data-lists-compare]');
    await expect(compare).toBeDisabled();
    const check = (title: string) => sheet.getByRole('checkbox', { name: new RegExp(title) });
    // An agreement without a plan has nothing to measure: it says so and stays unticked.
    await check('Unplanned terms').click();
    await expect(page.getByText('Unplanned terms has no plan to compare.')).toBeVisible();
    await expect(check('Unplanned terms')).not.toBeChecked();
    await page.keyboard.press('Escape');
    await check('Houses deal').check();
    await expect(compare).toBeDisabled();
    await check('Houses and park vote').check();
    await expect(compare).toBeEnabled();
    await compare.click();
    const dialog = page.locator('.plan-compare-dialog');
    await expect(dialog.getByRole('heading', { name: 'Compare agreements' })).toBeVisible();
    // Their terms first, the ones they differ in marked; then what their plans build.
    const terms = dialog.locator('.plan-compare__terms-table');
    await expect(terms.locator('th.plan-compare__plan')).toHaveText(['Houses deal', 'Houses and park vote']);
    const term = (key: string) => terms.locator(`tr[data-plan-compare-term="${key}"]`);
    await expect(term('rule').locator('td')).toHaveText(['Decided by the owners · Non-binding', 'Decided by a community vote · Non-binding']);
    await expect(term('rule').locator('.plan-compare__differs')).toHaveText('Differs');
    await expect(term('plan').locator('.plan-compare__differs')).toHaveCount(1);
    await expect(term('deadline').locator('.plan-compare__differs')).toHaveCount(1);
    await expect(term('inputs').locator('.plan-compare__differs')).toHaveCount(0);
    await dialog.getByRole('checkbox', { name: 'Only what differs' }).check();
    await expect(term('inputs')).toBeHidden();
    await expect(term('rule')).toBeVisible();
    const table = dialog.locator('[data-plan-compare]');
    await expect(table.locator('th.plan-compare__plan')).toHaveText(['Present state', 'Houses deal', 'Houses and park vote']);
    await expect(dialog.locator('.plan-compare__error')).toHaveCount(0);
    await expect(dialog.locator('[data-plan-compare-basis] option').first()).toHaveText('All compared agreements');
    expect(await applied()).toEqual(before);
    await dialog.screenshot({ path: test.info().outputPath('agreement-compare.png') });
    await test.info().attach('agreement-compare', { path: test.info().outputPath('agreement-compare.png'), contentType: 'image/png' });

    // Side by side: the map's Compare opens on the two agreements, each offered as a side of its own.
    await dialog.locator('[data-plan-compare-side-by-side]').click();
    await expect(page.locator('#planning-compare-left')).toHaveValue(`agreement:${agreements[0]}`);
    await expect(page.locator('#planning-compare-right')).toHaveValue(`agreement:${agreements[1]}`);
    // The picker groups its sides (e97b5b618): an agreement is an option of the Agreements group.
    await expect(page.locator('#planning-compare-left optgroup[label="Agreements"] option', { hasText: /^Houses deal( · |$)/ })).toHaveCount(1);
    await expect(page.locator('#planning-compare-left option', { hasText: 'Unplanned terms' })).toHaveCount(0);
    expect(await applied()).toEqual(before);
  });
});
