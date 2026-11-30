// Purpose: the agreement editor's links out of a street vote's checks go where they say: a covered
// house's OpenStreetMap edit page, a heritage register's entry, the changeset an author saved, and
// the street code's own source. Each link is followed for real; the other sites answer with a stub.
import type { Page } from '@playwright/test';
import { test, expect } from '../helpers/fixtures';
import { stubBasemapTiles } from '../helpers/runtime';
import { applyLayout, agreementEditor } from '../helpers/agreements';
import { followLink } from '../helpers/links';

const fact = (value: unknown) => ({ value, source: 'osm', key: 'k', raw: String(value) });
const notListed = { value: { listed: false, grade: null, register: 'National Heritage List for England', reference: null, name: null, url: 'https://www.planning.data.gov.uk/dataset/listed-building', basis: 'none' }, source: 'gb-eng-nhle', key: 'listed-building', raw: 'no entry' };
// A listed entry on the house's row that the register cannot place until its address is mapped.
const ENTRY = { reference: '1195683', name: 'NUMBERS 26 TO 50', grade: 'II', url: 'https://historicengland.org.uk/listing/the-list/list-entry/1195683' };
const rowUncertain = { heritage: { code: 'row-uncertain', message: 'A listed entry on this row may cover this house.', entries: [ENTRY] } };

// Opens the agreement editor's Rules tab on a plan of the given designs' buildings, with a code vote of two.
async function voteOn(page: Page, buildings: (footprint: unknown) => unknown[], footprintSize = 0, streetCodes: unknown[] | null = null, city: string | null = null) {
  const { layoutId } = await applyLayout(page);
  const centre = await page.evaluate(() => { const c = (window as any).map.getCenter(); return [c.lng, c.lat]; });
  const r = footprintSize, footprint = { type: 'Polygon', coordinates: [[[centre[0] - r, centre[1] - r], [centre[0] + r, centre[1] - r], [centre[0] + r, centre[1] + r], [centre[0] - r, centre[1] + r], [centre[0] - r, centre[1] - r]]] };
  await page.evaluate(({ id, list, streetCodes, city }) => {
    const w = window as any;
    const design = w.proposalStorage.getProposal(id);
    design.geometry = { ...(design.geometry || {}), buildings: list };
    const plan = w.PlanComposition.create('Linked street', [design], city ? { ...w.MapShare.capture(w), city } : w.MapShare.capture(w), null, streetCodes || undefined);
    w.PlanWorkspace.save(plan); w.PlanDialog.details(plan);
    if (city === 'london') {
      const ruleSetIds = w.PlanningRestrictionFeed.ruleSetIds;
      w.PlanningRestrictionFeed.ruleSetIds = (name: string) => (name === 'london' ? ['gb-eng-planning'] : ruleSetIds(name));
    }
  }, { id: layoutId, list: buildings(footprint), streetCodes, city });
  await page.getByRole('button', { name: 'Create agreement', exact: true }).click();
  const editor = agreementEditor(page), roster = editor.locator('[data-voting-roster]');
  await editor.getByRole('tab', { name: 'Rules', exact: true }).click();
  await editor.locator('[data-agreement-electorate][value="community"]').check();
  await roster.locator('[data-roster-count]').fill('2');
  await roster.locator('[data-roster-action="generate"]').click();
  return { editor, roster };
}

test('a covered house links to its OpenStreetMap edit page, its register entry and the changeset its author saved', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  await stubBasemapTiles(page);
  const georgian = { storeys: fact(3), built: fact({ from: 1828, to: 1830 }), roof_shape: fact('flat'), parapet: fact(true), height_m: null, footprint_m2: fact(45.6), row_size: fact(20), heritage: notListed };
  // No. 102 has no parapet in OpenStreetMap yet, and a listed entry on its row may cover it.
  await page.route('https://zagreb.lol/api/building-facts*', route => {
    const ids = new URL(route.request().url()).searchParams.get('ids')!.split(',');
    route.fulfill({ json: { fields: [], sources: [], buildings: ids.map(id => ({ id, found: true,
      facts: { ...georgian, parapet: id === 'osm:way/102' ? null : fact(true), heritage: id === 'osm:way/102' ? null : notListed },
      unknown_reasons: id === 'osm:way/102' ? rowUncertain : {},
      edit: { url: `https://www.openstreetmap.org/edit?editor=id&way=${id.split('/')[1]}`, source: 'OpenStreetMap', keys: { parapet: 'building:parapet' } },
      source_version: { version: 2, changed: '2026-11-27T15:00:00Z' } })) } });
  });
  // OpenStreetMap: sign-in (the popup returns to our callback page), the account, and the edit.
  const context = page.context();
  await context.route('https://www.openstreetmap.org/oauth2/authorize*', route => {
    const state = new URL(route.request().url()).searchParams.get('state');
    route.fulfill({ status: 302, headers: { location: `${new URL(page.url()).origin}/osm-callback.html?code=the-code&state=${state}` } });
  });
  await context.route('https://www.openstreetmap.org/oauth2/token', route => route.fulfill({ json: { access_token: 'tok' } }));
  await context.route('https://api.openstreetmap.org/api/0.6/**', route => {
    const path = new URL(route.request().url()).pathname.replace('/api/0.6/', '');
    if (path === 'user/details.json') return route.fulfill({ json: { user: { id: 7, display_name: 'mapper' } } });
    if (path === 'ways.json') return route.fulfill({ json: { elements: [{ type: 'way', id: 102, version: 2, nodes: [1, 2, 3, 1], tags: { building: 'terrace' } }] } });
    if (path === 'changeset/create') return route.fulfill({ body: '901' });
    if (path === 'changeset/901/upload') return route.fulfill({ body: '<diffResult><way old_id="102" new_id="102" new_version="3"/></diffResult>' });
    return route.fulfill({ body: '' });
  });
  const raised = (source: string) => ({ type: 'Feature', geometry: null, properties: { type: 'proposedBuilding', basedOnExisting: true, sourceBuildingId: source, roof: 'mansard' } });
  const { editor, roster } = await voteOn(page, () => [raised('w101'), raised('w102')]);
  await roster.getByLabel('Ballot rule').selectOption({ label: 'Street vote — Living Tradition mansards' });
  const covered = editor.locator('.voting-eligibility');
  await expect(covered).toContainText('1 of 2 covered houses eligible');
  const blocked = covered.locator('li[data-verdict="unknown"]');
  await followLink(page, blocked.getByRole('link', { name: 'Edit in OpenStreetMap' }), 'https://www.openstreetmap.org/edit?editor=id&way=102');
  const tests = blocked.getByRole('list', { name: 'Tests not passed by Building way/102' });
  await followLink(page, tests.getByRole('link', { name: 'List entry 1195683' }), ENTRY.url);
  // The author saves the missing parapet; the saved line links the changeset it made.
  const facts = covered.locator('.voting-eligibility__facts');
  await facts.getByLabel('Building way/102: Parapet').selectOption('yes');
  const popup = page.waitForEvent('popup');
  await facts.getByRole('button', { name: 'Save to OpenStreetMap' }).click();
  await (await popup).waitForEvent('close');
  await followLink(page, covered.getByRole('link', { name: 'Changeset 901' }), 'https://www.openstreetmap.org/changeset/901');
});

test('a street code check links a building\'s register entry and the code\'s source', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  await stubBasemapTiles(page);
  // The house's heritage is unknown: a listed entry on its row may cover it.
  await page.route('https://zagreb.lol/api/building-facts*', route => {
    const ids = new URL(route.request().url()).searchParams.get('ids')!.split(',');
    route.fulfill({ json: { fields: [], sources: [], buildings: ids.map(id => ({ id, found: true,
      facts: { built: fact({ from: 1931, to: 1931 }), storeys: fact(2), heritage: null }, unknown_reasons: rowUncertain })) } });
  });
  await page.route('https://www.planning.data.gov.uk/entity.json*', route => route.fulfill({ json: { entities: [], links: {} } }));
  await page.route('https://zagreb.lol/api/population/small-areas*', route => route.fulfill({ json: { areas: [], sources: [] } }));
  const { editor, roster } = await voteOn(page, footprint => [{ type: 'Feature', geometry: footprint,
    properties: { type: 'proposedBuilding', basedOnExisting: true, sourceBuildingId: 'w201', height: 12, floorHeightM: 3, roof: 'mansard' } }],
  0.0001, [{ id: 'gb-strong-suburbs-street-code', version: '2021' }], 'london');
  await roster.getByLabel('Ballot rule').selectOption({ label: 'Street vote — Strong Suburbs' });
  const code = editor.locator('.voting-street-code');
  await expect(code).toContainText('Street code: Strong Suburbs street code');
  const building = code.locator('.voting-eligibility__houses > li', { hasText: 'Building way/201' });
  await followLink(page, building.getByRole('link', { name: 'List entry 1195683' }), ENTRY.url);
  await followLink(page, code.getByRole('link', { name: /^Samuel Hughes and Ben Southwood, Strong Suburbs/ }), 'https://policyexchange.org.uk/wp-content/uploads/2022/10/Strong-Suburbs.pdf');
});
