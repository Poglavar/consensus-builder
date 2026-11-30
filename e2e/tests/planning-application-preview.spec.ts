// Download design offers "Planning application (Open Digital Planning)" where the city's jurisdiction
// has a submission target (planning-sources.json submissionTargets, js/planning/application-preview.js),
// and not elsewhere. The preview shows the red line and figures of the design and downloads the red line.
import { readFileSync } from 'node:fs';
import { test, expect } from '../helpers/fixtures';
import { openCity, openParcel, placeFreeformBuilding, showProposal, stubBasemapTiles, answerBlockScope, confirmPublish, chooseProfileName, closeShareBox } from '../helpers/runtime';
import { followLink } from '../helpers/links';

test('a design in an English jurisdiction previews its planning application @features', async ({ mockApi: page }) => {
  test.setTimeout(120_000);
  await stubBasemapTiles(page);
  await openCity(page);
  await openParcel(page, 'proposals');
  await page.locator('#parcel-info-panel .parcel-build-btn--single').click();
  await answerBlockScope(page);
  await placeFreeformBuilding(page);
  await expect(page.locator('#single-land-take [data-land-status]')).toContainText('m²', { timeout: 20_000 });
  await page.locator('#single-building-confirm').click();
  const saved = () => page.evaluate(() => (window as any).proposalStorage.getAllProposals().find((p: any) => p.goal === 'single' && p.applied) || null);
  await expect.poll(saved, { timeout: 20_000 }).not.toBeNull();
  const record = await saved();
  await showProposal(page, record.proposalId);
  const download = page.locator('#click-stack').getByRole('button', { name: 'Download', exact: true });
  const dialog = page.locator('.cb-dialog').filter({ hasText: 'Download design' });
  const entry = dialog.getByRole('button', { name: 'Planning application (Open Digital Planning)', exact: true });

  // This city has no English rule set, so no submission target and no entry.
  await download.click();
  await expect(dialog.locator('[data-plan-file-action="cityjson"]')).toBeVisible();
  await expect.poll(() => page.evaluate(async () => (window as any).PlanningRestrictionFeed.submissionTarget((window as any).CityConfigManager.getCurrentCityId()))).toBeNull();
  await expect(entry).toHaveCount(0);
  await page.keyboard.press('Escape');

  // The same city under England's rule set gets the entry.
  await page.evaluate(() => {
    const cities = (window as any).CityConfigManager;
    cities.getCityConfig(cities.getCurrentCityId()).planning = { ruleSetIds: ['gb-eng-planning'] };
  });
  await download.click();
  await expect(entry).toBeVisible({ timeout: 15_000 });
  await entry.click();
  const preview = page.locator('.cb-dialog').filter({ hasText: 'Planning application' }).filter({ has: page.locator('.plan-application') });
  await expect(preview).toContainText('Open Digital Planning format, used by PlanX, BOPS');
  await expect(preview.locator('[data-application-figure="redLine"]')).toContainText('m²');
  await expect(preview.locator('[data-application-figure="buildings"]')).toHaveText('1');
  await expect(preview.locator('[data-application-figure="tallest"]')).toContainText('storeys');
  await expect(preview.locator('.plan-application-attachments li')).toHaveText(['Proposed site plan', '3D views of the design']);
  await expect(preview).toContainText('Publish the design to give the application a permanent link.');
  await expect(preview.getByRole('link', { name: 'Ask for it for your council' })).toHaveAttribute('href', '/feedback.html');
  const origin = new URL(page.url()).origin;
  await followLink(page, preview.getByRole('link', { name: 'Ask for it for your council' }), `${origin}/feedback.html`);

  const file = page.waitForEvent('download');
  await preview.getByRole('button', { name: 'Download red line (GeoJSON)', exact: true }).click();
  const redLine = await file;
  expect(redLine.suggestedFilename()).toMatch(/\.red-line\.geojson$/);
  const feature = JSON.parse(readFileSync(await redLine.path(), 'utf8'));
  expect(feature).toMatchObject({ type: 'Feature', properties: { format: 'gb-eng-odp-application' } });
  expect(feature.geometry.type).toMatch(/Polygon$/);
  expect(feature.properties.areaM2).toBeGreaterThan(0);

  // Once the design is published, the application links the design itself.
  await preview.locator('.cb-dialog__footer').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(preview).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  const details = page.locator('#proposal-details-panel');
  await page.locator('#click-stack [data-page="actions"]').click();
  await details.locator('.btn-share-proposal').click();
  await confirmPublish(page);
  await chooseProfileName(page, 'Applicant');
  await showProposal(page, record.proposalId);
  await details.locator('.btn-share-proposal').click();
  await confirmPublish(page);
  await closeShareBox(page);
  const cid = await page.evaluate(id => { const w = window as any; return w.DesignSync.publishedCid(w.proposalStorage.getProposal(id)); }, record.proposalId);
  expect(cid).toMatch(/^bafkrei/);
  await showProposal(page, record.proposalId);
  await download.click();
  await entry.click();
  const permanent = `${origin}/designs/${cid}`;
  await followLink(page, preview.getByRole('link', { name: permanent, exact: true }), permanent);
});

// The Freeform editor's Permitted check names the English designations over the design
// (planning/restriction-feed.js, read from planning.data.gov.uk), each linked to its publisher's record.
test('a Freeform design in an English conservation area links the designation’s record @features', async ({ mockApi: page }) => {
  test.setTimeout(120_000);
  await stubBasemapTiles(page);
  const entity = 44000001, record = `https://www.planning.data.gov.uk/entity/${entity}`;
  await page.route(/^https:\/\/www\.planning\.data\.gov\.uk\/entity\.geojson\?/, route => route.fulfill({ json: { type: 'FeatureCollection', features: [] } }));
  await page.route(/^https:\/\/www\.planning\.data\.gov\.uk\/entity\.json\?/, route => {
    const asked = new URL(route.request().url()).searchParams;
    const over = asked.has('geometry') && asked.getAll('dataset').includes('conservation-area');
    return route.fulfill({ json: { entities: over ? [{ entity, dataset: 'conservation-area', name: 'Test Conservation Area', reference: 'CA1' }] : [] } });
  });
  await openCity(page);
  await page.evaluate(() => {
    const cities = (window as any).CityConfigManager, city = cities.getCityConfig(cities.getCurrentCityId());
    city.planning = { ...city.planning, ruleSetIds: ['gb-eng-planning'] };
  });
  await openParcel(page, 'proposals');
  await page.locator('#parcel-info-panel .parcel-build-btn--single').click();
  await answerBlockScope(page);
  await placeFreeformBuilding(page);
  const permitted = page.locator('#single-building-permitted');
  await expect(permitted).toContainText('Test Conservation Area', { timeout: 30_000 });
  await followLink(page, permitted.getByRole('link', { name: '(source: planning.data.gov.uk)' }), record);
});
