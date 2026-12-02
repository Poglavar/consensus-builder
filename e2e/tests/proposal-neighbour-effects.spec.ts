// Effects on neighbours on a design's actions (js/proposals/details-panel.js): shown only where the
// city's rule sets state neighbour guides (England's BRE guides here), and pressing it measures the
// design's new building against the neighbouring plots and lists the outcome under the actions.
import { test, expect } from '../helpers/fixtures';
import { createBuilding, openCity, showProposal, stackSection } from '../helpers/runtime';

test('a building design measures its effects on neighbours where the city has neighbour guides', async ({ mockApi: page }) => {
  test.setTimeout(120_000);
  // England's designations are read from planning.data.gov.uk; none lies over the fixture parcel.
  await page.route(/^https:\/\/www\.planning\.data\.gov\.uk\/entity\.geojson\?/, route => route.fulfill({ json: { type: 'FeatureCollection', features: [] } }));
  await page.route(/^https:\/\/www\.planning\.data\.gov\.uk\/entity\.json\?/, route => route.fulfill({ json: { entities: [], links: {} } }));
  await openCity(page);
  await page.evaluate(() => {
    const cities = (window as any).CityConfigManager, city = cities.getCityConfig(cities.getCurrentCityId());
    city.planning = { ...city.planning, ruleSetIds: ['gb-eng-planning'] };
  });
  const id = await createBuilding(page);
  await showProposal(page, id);
  const design = stackSection(page, 'designs');
  await design.locator('[data-page="actions"]').click();
  const effects = design.locator('#proposal-details-panel [data-neighbour-effects-control]');
  await expect(effects).toBeVisible();
  await expect(effects).toHaveText('Effects on neighbours');
  await effects.click();

  const panel = page.locator('#neighbour-effects-panel');
  const section = panel.locator('[data-neighbour-effects-body]');
  await expect(panel).toBeVisible();
  await expect(section).toBeVisible();
  await expect(section).not.toHaveAttribute('aria-busy', 'true', { timeout: 60_000 });
  // The new building was measured: the standalone panel names the outcome and what the heights are based on.
  await expect(section).toHaveAttribute('data-status', /^(clear|affected|fail)$/);
  await expect(section.locator('.neighbour-effects__headline')).toBeVisible();
  await expect(section.locator('.neighbour-effects__basis').first()).toBeVisible();
  await panel.locator('[data-neighbour-effects-action="close"]').click();
  await expect(panel).toBeHidden();
});

test('effects on neighbours shows a per-plot compensation estimator for plots beyond a compensation boundary guide', async ({ mockApi: page }) => {
  test.setTimeout(120_000);
  await openCity(page);
  await page.evaluate(() => {
    const w = window as any;
    const host = document.createElement('section');
    host.id = 'test-effects-estimate-host';
    host.className = 'neighbour-effects';
    document.body.appendChild(host);
    w.NeighbourEffectsAdvisor.render(host, {
      status: 'affected',
      guides: { boundary: { degrees: 30, effect: 'compensation', cite: '54', multipleBasisPoints: 15000 } },
      lots: [{ id: 'plot-9', status: 'fail', direction: 'n', distanceM: 12,
        boundary: { status: 'fail', before: 18, after: 44, guide: 30 } }],
      surveys: [], estimated: 0, sunshine: null
    });
  });
  await page.locator('#test-effects-estimate-host .neighbour-effects__name').click();
  const estimate = page.locator('#test-effects-estimate-host [data-neighbour-estimate="plot-9"]');
  await expect(estimate).toBeVisible();
  await estimate.locator('summary').click();
  const output = estimate.locator('.neighbour-effects__estimate-output');
  await expect(output).toContainText('1.5×');
  await expect(output).toContainText('7');
  await estimate.locator('.neighbour-effects__estimate-input').fill('12000');
  await expect(output).toContainText('18');
  await estimate.locator('.neighbour-effects__estimate-slider').fill('20000');
  await expect(estimate.locator('.neighbour-effects__estimate-input')).toHaveValue('20000');
  await expect(output).toContainText('30');
});
