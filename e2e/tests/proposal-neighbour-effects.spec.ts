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

  const section = design.locator('#proposal-details-panel [data-design-effects]');
  await expect(section).toBeVisible();
  await expect(section).not.toHaveAttribute('aria-busy', 'true', { timeout: 60_000 });
  // The new building was measured: the section names the outcome and what the heights are based on.
  await expect(section).toHaveAttribute('data-status', /^(clear|affected|fail)$/);
  await expect(section.locator('.neighbour-effects__headline')).toBeVisible();
  await expect(section.locator('.neighbour-effects__basis').first()).toBeVisible();
});
