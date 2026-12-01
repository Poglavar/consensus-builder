// A street code's light planes drawn for the building picked in the agreement editor's code check
// (agreement-dialog.js renderCode, planning/light-plane-view.js): Show light planes draws, on the 2D
// map, each plane's base and the building's ground through a plane, from the planes the check judged
// it on; pressed again, they go, and closing the editor clears them.
import { test, expect } from '../helpers/fixtures';
import { stubBasemapTiles } from '../helpers/runtime';
import { applyLayout, agreementEditor } from '../helpers/agreements';

test('Show light planes draws the planes a checked building was judged on, and hides them again', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  await stubBasemapTiles(page);
  const fact = (value: unknown) => ({ value, source: 'osm', key: 'k', raw: String(value) });
  const notListed = { value: { listed: false, grade: null, register: 'National Heritage List for England', reference: null, name: null, url: 'https://www.planning.data.gov.uk/dataset/listed-building', basis: 'none' }, source: 'gb-eng-nhle', key: 'listed-building', raw: 'no entry' };
  // A raised house known to stand 3 m tall now: what it adds above that is judged against the planes.
  await page.route('https://zagreb.lol/api/building-facts*', route => {
    const ids = new URL(route.request().url()).searchParams.get('ids')!.split(',');
    route.fulfill({ json: { fields: [], sources: [], buildings: ids.map(id => ({ id, found: true, facts: { built: fact({ from: 1931, to: 1931 }), storeys: fact(1), heritage: notListed, height_m: fact(3) } })) } });
  });
  await page.route('https://www.planning.data.gov.uk/entity.json*', route => route.fulfill({ json: { entities: [], links: {} } }));
  const { layoutId } = await applyLayout(page);
  // The house fills one plot of the fixture's parcel layout to its boundaries, so the 70° plane from
  // the detached neighbour beside it (para 52) is 0 m high where it stands: a 12 m raise goes through it.
  const plot = await page.evaluate(() => {
    const w = window as any, centre = w.map.getCenter();
    // One of the layout's two plots (pieces of the laid-out parcel, side by side).
    const piece = (w.LiveParcelFabric.peekBounds(w.map.getBounds()) || []).filter((f: any) => f.geometry?.type === 'Polygon' && String(w.LiveParcelFabric.featureId(f)).includes('#'))
      .sort((a: any, b: any) => w.turf.distance(w.turf.centroid(a), [centre.lng, centre.lat]) - w.turf.distance(w.turf.centroid(b), [centre.lng, centre.lat]))[0];
    return piece.geometry;
  });
  await page.evaluate(({ id, footprint }) => {
    const w = window as any;
    const design = w.proposalStorage.getProposal(id);
    design.geometry = { ...(design.geometry || {}), buildings: [{ type: 'Feature', geometry: w.turf.transformScale(w.turf.feature(footprint), 0.98).geometry,
      properties: { type: 'proposedBuilding', basedOnExisting: true, sourceBuildingId: 'w201', height: 12, floorHeightM: 3, existingHeight: 3, roof: null } }] };
    const plan = w.PlanComposition.create('Planes street', [design], { ...w.MapShare.capture(w), city: 'london' }, null, [{ id: 'gb-strong-suburbs-street-code', version: '2021' }]);
    w.PlanWorkspace.save(plan); w.PlanDialog.details(plan);
    const ruleSetIds = w.PlanningRestrictionFeed.ruleSetIds;
    w.PlanningRestrictionFeed.ruleSetIds = (city: string) => (city === 'london' ? ['gb-eng-planning'] : ruleSetIds(city));
  }, { id: layoutId, footprint: plot });
  await page.getByRole('button', { name: 'Create agreement', exact: true }).click();
  const editor = agreementEditor(page), roster = editor.locator('[data-voting-roster]'), code = editor.locator('.voting-street-code');
  await editor.getByRole('tab', { name: 'Rules', exact: true }).click();
  await editor.locator('[data-agreement-electorate][value="community"]').check();
  await roster.locator('[data-roster-count]').fill('2');
  await roster.locator('[data-roster-action="generate"]').click();
  await roster.getByLabel('Ballot rule').selectOption({ label: 'Street vote — Strong Suburbs' });
  await expect(code).toContainText('of 1 buildings meet the code', { timeout: 60_000 });

  const show = code.getByRole('button', { name: 'Show light planes', exact: true });
  await expect(show).toHaveAttribute('aria-pressed', 'false');
  await show.click();
  await expect(show).toHaveAttribute('aria-pressed', 'true');
  const drawn = await page.evaluate(() => (window as any).LightPlaneView.current().planes.map((plane: any) => ({ name: plane.name, cite: plane.cite, status: plane.status,
    surface: plane.surface ? plane.surface.indices.length : 0, lines: plane.lines.length, breaches: plane.breaches.length })));
  // Para 52, from the detached neighbours: its plane rises from their boundaries and the raise goes through it.
  const detached = drawn.find((plane: any) => plane.name === 'detached');
  expect(detached).toMatchObject({ cite: '52', status: 'pierced' });
  expect(detached.surface).toBeGreaterThan(0);
  expect(detached.lines).toBeGreaterThan(0);
  expect(detached.breaches).toBeGreaterThan(0);
  // The verdict says the same: 52 fails, waivable by those neighbours.
  await expect(code.locator('li[data-status="fail"]', { hasText: '52 ' })).toHaveCount(1);
  await expect(code.locator('[data-voting-code-planes-status]')).toContainText(/Light planes of Building way\/201 drawn on the map: \d\. Red: where it rises through a plane \(.*52.*\)\./);
  // On the 2D map: the bases dashed, the building's ground through a plane red.
  await expect(page.locator('#map-container path.light-plane-base').first()).toBeAttached();
  await expect(page.locator('#map-container path.light-plane-breach')).not.toHaveCount(0);

  // Pressed again, they go.
  await show.click();
  await expect(show).toHaveAttribute('aria-pressed', 'false');
  await expect(code.locator('[data-voting-code-planes-status]')).toHaveText('Light planes hidden.');
  await expect(page.locator('#map-container path.light-plane-base')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).LightPlaneView.current())).toBeNull();
  // Closing the editor takes them with it.
  await show.click();
  await expect(page.locator('#map-container path.light-plane-breach')).not.toHaveCount(0);
  await editor.locator('button.btn[data-agreement-action="cancel"]').click();
  await expect(page.locator('#map-container path.light-plane-base')).toHaveCount(0);
});
