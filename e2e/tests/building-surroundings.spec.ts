// The surroundings choice stays with each building design through editing, saving and publication.
import { test, expect } from '../helpers/fixtures';
import { placeFreeformBuilding, openCity, openParcel, showProposal, proposalState, closeParcel, showSelectionDesignTab, answerBlockScope } from '../helpers/runtime';
import { selectNativeOption } from '../helpers/controls';
import { installLayerDatasets } from '../helpers/mocks/layer-datasets';

async function finishEditor(page: any, editor: any, done: string) {
  const landStatus = editor.locator('[data-land-status]');
  if (await landStatus.count()) await expect(landStatus).toContainText('m²');
  await page.locator(done).click();
  const proceed = page.getByRole('button', { name: 'Proceed anyway' });
  await expect.poll(async () => await editor.count() === 0 || await proceed.isVisible()).toBe(true);
  if (await proceed.isVisible()) await proceed.click();
  await expect(editor).toHaveCount(0);
}

async function openBuildingEditor(page: any, tool: string, typology: string, done: string) {
    if (typology === 'parcelBased') await page.setViewportSize({ width: 375, height: 812 });
    if (typology === 'row') await installLayerDatasets(page);
    await openCity(page);
    if (typology === 'row') {
      // A row needs multiple parcels: select the fixture block through the ordinary palette flow.
      await page.evaluate(async () => { await (window as any).CadastralParcelRepository.ensureIds([
        'HR-335754-1234', 'HR-335754-1235', 'HR-335754-1236', 'HR-335754-1237', 'HR-335754-1238'
      ]); });
      await openParcel(page, 'proposals');
      await page.locator('.multi-select-detect-btn').click();
      await expect.poll(() => page.evaluate(() => (window as any).multiParcelSelection.selectedParcels.size)).toBeGreaterThan(1);
      await closeParcel(page);
      await showSelectionDesignTab(page);
    } else await openParcel(page, 'proposals');
    await page.locator(`.parcel-build-btn--${tool}`).click();
    // Every tool launched from one selected parcel asks about the whole block first; a row starts
    // from several parcels and is not asked.
    if (typology !== 'row') await answerBlockScope(page);
    if (typology === 'single') await placeFreeformBuilding(page);
    await expect(page.locator(done)).toBeEnabled({ timeout: 45_000 });
    if (typology === 'single') {
      await expect(page.locator('[data-land-status]')).toContainText('m²');
      await page.locator('[data-land-whole]').click();
      await expect(page.locator('[data-land-status]')).toContainText('m²');
    }
}

async function openOptions(parent: any) {
  const panel = parent.locator('.on-map-editor__panel');
  const handle = panel.locator(':scope > .mobile-dock-sheet-handle');
  if (await handle.isVisible() && await panel.evaluate((element: HTMLElement) => element.getBoundingClientRect().height < innerHeight * 0.75)) await handle.click();
  const summary = parent.locator('details > summary').first();
  if (await summary.count() && !(await summary.evaluate((element: HTMLElement) => (element.parentElement as HTMLDetailsElement).open))) await summary.click();
}

async function cancelEditor(parent: any) {
  const close = parent.locator('.on-map-editor__header .close-circle-btn');
  await close.focus();
  await close.press('Enter');
  // An editor with changes asks before throwing them away.
  const discard = parent.page().locator('.cb-dialog-overlay:not([hidden])').getByRole('button', { name: 'Discard', exact: true });
  await expect.poll(async () => (await discard.isVisible()) || (await parent.isHidden())).toBe(true);
  if (await discard.isVisible()) await discard.click();
}

for (const [tool, typology, root, prefix, done] of [
  ['buildings', 'block', '#blockify-modal', 'blockify', '#btn-blockify-done'],
  ['row', 'row', '#rowhouse', 'rowhouse', '#btn-rowhouse-done'],
  ['parcelBased', 'parcelBased', '#parcelbased', 'parcelbased', '#btn-parcelbased-done']
]) {
  test(`${typology} surroundings preview, save, publish and reopen`, async ({ mockApi: page }) => {
    test.setTimeout(60_000);
    await openBuildingEditor(page, tool, typology, done);
    const editor = page.locator(root);
    await expect(page.locator(done)).toBeEnabled({ timeout: 20_000 });
    await openOptions(editor);
    const select = page.locator(`#${prefix}-ground-treatment`);
    await expect(select).toHaveValue('paved');
    await expect(select.locator('option')).toHaveCount(2);
    await expect.poll(() => page.evaluate(() => (window as any).OnMapEditor.getPreview()?.surroundings?.treatment)).toBe('paved');
    const preview = await page.evaluate(() => (window as any).OnMapEditor.getPreview().surroundings);
    expect(preview.polygon.type).toMatch(/Polygon/);
    await finishEditor(page, editor, done);
    const id = await page.evaluate(key => (window as any).proposalStorage.getAllProposals()
      .find((p: any) => p.buildingProposal?.typologyType === key)?.proposalId, typology);
    expect(id).toBeTruthy();
    expect((await proposalState(page, id)).geometry.surroundings).toEqual(preview);
    const published = await page.evaluate(id => {
      const w = window as any;
      const saved = w.proposalStorage.getAllProposals().find((p: any) => p.proposalId === id);
      const content = w.DesignRecord.published(saved);
      const imported = w.DesignSync.localDesignFromRow({ cid: w.Cid.cidOfObject(content), content }, { apiBase: location.origin });
      return { content: content.geometry.surroundings, imported: imported.geometry.surroundings };
    }, id);
    expect(published.content).toEqual(preview);
    expect(published.imported).toEqual(preview);

    await showProposal(page, id);
    await page.locator('#proposal-details-footer .btn-edit-geometry').click();
    await expect(page.locator(done)).toBeEnabled({ timeout: 20_000 });
    await openOptions(editor);
    await expect(select).toHaveValue('paved');
    await selectNativeOption(select, 'green');
    await finishEditor(page, editor, done);
    // The editor closes before the in-place save commits (the parcel-mutation transaction
    // publishes the edited record afterwards), so wait for the record rather than reading it once.
    await expect.poll(async () => (await proposalState(page, id)).geometry.surroundings.treatment, { timeout: 20_000 }).toBe('green');

    await showProposal(page, id);
    await page.locator('#proposal-details-footer .btn-edit-geometry').click();
    await expect(page.locator(done)).toBeEnabled({ timeout: 20_000 });
    await openOptions(editor);
    await expect(select).toHaveValue('green');
    await cancelEditor(editor);
  });
}

// Read-only geometry-to-screen lookup: choose two clear points strictly within the current surface.
async function furniturePoints(page: any, surface: any) {
  return page.evaluate((surface: any) => {
    const w = window as any;
    const ground = w.turf.feature(surface.polygon);
    const inset = w.turf.buffer(ground, -0.0002, { units: 'kilometers' }) || ground;
    const points = w.turf.coordAll(inset).concat([w.turf.pointOnFeature(inset).geometry.coordinates]);
    const box = w.map.getContainer().getBoundingClientRect();
    const clear: any[] = [];
    for (const [lng, lat] of points) {
      const pixel = w.map.latLngToContainerPoint([lat, lng]);
      const point = { x: box.left + pixel.x, y: box.top + pixel.y };
      const top = document.elementFromPoint(point.x, point.y);
      if (!top || top.closest('.on-map-editor') || !w.map.getContainer().contains(top)) continue;
      if (!w.turf.booleanPointInPolygon([lng, lat], ground)) continue;
      if (clear.every(p => Math.hypot(p.x - point.x, p.y - point.y) > 30)) clear.push(point);
      if (clear.length === 2) return clear;
    }
    throw new Error('No two clear points within the surroundings');
  }, surface);
}

for (const [tool, typology, root, prefix, done, treatment] of [
  ['buildings', 'block', '#blockify-modal', 'blockify', '#btn-blockify-done', 'green'],
  ['row', 'row', '#rowhouse', 'rowhouse', '#btn-rowhouse-done', 'paved'],
  ['parcelBased', 'parcelBased', '#parcelbased', 'parcelbased', '#btn-parcelbased-done', 'green'],
  ['single', 'single', '#single-building-editor', 'single', '#single-building-confirm', 'paved']
]) {
  test(`${typology} authored surroundings edit, cancel, save and upload round trip`, async ({ mockApi: page }) => {
    test.setTimeout(60_000);
    await openBuildingEditor(page, tool, typology, done);
    const parent = page.locator(root);
    await openOptions(parent);
    const edit = page.locator(`#${prefix}-ground-treatment-edit`);
    await expect(edit).toBeEnabled();
    await expect(page.locator(`#${prefix}-ground-treatment`)).toHaveValue('paved');
    await selectNativeOption(page.locator(`#${prefix}-ground-treatment`), treatment);
    await expect(edit).toBeEnabled();
    const surfaceForPoints = await page.evaluate(() => (window as any).OnMapEditor.getPreview().surroundings);
    await expect(page.locator('script[src*="structure-geometry-editor.js"]')).toHaveCount(0);
    await edit.press('Enter');
    const child = page.locator('#structure-geometry-editor');
    await expect(child.locator('.on-map-editor__panel')).toBeVisible();
    await expect(parent.locator('.on-map-editor__panel')).toBeHidden();
    await expect(page.locator('#mode-3d-toggle')).toBeDisabled();
    const points = await furniturePoints(page, surfaceForPoints);
    await expect(child.locator('[data-tool="move"]')).toHaveCount(0);
    // Paved surroundings open as a square, with pavement trees; green ones as a park, without.
    await expect(child.locator('[data-tool="pavementTree"]')).toHaveCount(treatment === 'paved' ? 1 : 0);
    await child.locator('[data-tool="tree"]').click();
    await page.mouse.click(points[0].x, points[0].y);
    await expect(page.locator('.structure-geometry-icon.is-tree')).toHaveCount(1);
    await cancelEditor(child);
    await expect(child).toHaveCount(0);
    await expect(parent.locator('.on-map-editor__panel')).toBeVisible();
    await expect(page.locator('#mode-3d-toggle')).toBeEnabled();
    expect(await page.evaluate(() => (window as any).OnMapEditor.getPreview().surroundings.decorationDesign || null)).toBeNull();

    await edit.click();
    await expect(page.locator('.structure-geometry-icon.is-tree')).toHaveCount(0);
    await child.locator(`[data-tool="${treatment === 'paved' ? 'pavementTree' : 'tree'}"]`).click();
    await page.mouse.click(points[0].x, points[0].y);
    await child.locator('[data-tool="bench"]').click();
    await page.mouse.click(points[1].x, points[1].y);
    await expect(page.locator('.structure-geometry-icon.is-bench')).toHaveCount(1);
    await child.locator('[data-action="save"]').click();
    await expect(child).toHaveCount(0);
    await expect(parent.locator('.on-map-editor__panel')).toBeVisible();
    const surface = await page.evaluate(() => (window as any).OnMapEditor.getPreview().surroundings);
    await expect(page.locator('#mode-3d-toggle')).toBeEnabled();
    expect(surface.decorationDesign.trees).toHaveLength(1);
    expect(surface.decorationDesign.trees[0].pit ?? null).toBe(treatment === 'paved' ? 'grille' : null);
    expect(surface.decorationDesign.benches).toHaveLength(1);
    expect(await page.evaluate(() => (window as any).proposalStorage.getAllProposals().length)).toBe(0);
    await finishEditor(page, parent, done);
    // A free-placed (Freeform) design binds its parcels after the editor closes, before it is stored.
    await expect.poll(() => page.evaluate(() => (window as any).proposalStorage.getAllProposals().length), { timeout: 20_000 }).toBe(1);
    const saved = await page.evaluate(() => (window as any).proposalStorage.getAllProposals().slice(-1)[0]);
    expect(saved.geometry.surroundings).toEqual(surface);
    const imported = await page.evaluate(record => {
      const w = window as any;
      const content = JSON.parse(JSON.stringify(w.DesignRecord.published(record)));
      return w.DesignSync.localDesignFromRow({ content, cid: w.Cid.cidOfObject(content) }, { apiBase: location.origin });
    }, saved);
    expect(imported.geometry.surroundings).toEqual(surface);
    expect(imported.structureProposal).toBeUndefined();
    await showProposal(page, saved.proposalId);
    await page.locator('#proposal-details-footer .btn-edit-geometry').click();
    await expect(page.locator(done)).toBeEnabled({ timeout: 20_000 });
    await openOptions(parent);
    await edit.click();
    await expect(page.locator('.structure-geometry-icon.is-tree')).toHaveCount(1);
    await expect(page.locator('.structure-geometry-icon.is-bench')).toHaveCount(1);
    await expect(page.locator('.park-tree-emoji, .square-tree-emoji')).toHaveCount(0);
    await cancelEditor(child);
    // Cancelling the entire building edit leaves the saved layout unchanged.
    await cancelEditor(parent);
    expect((await proposalState(page, saved.proposalId)).geometry.surroundings).toEqual(surface);
  });
}
