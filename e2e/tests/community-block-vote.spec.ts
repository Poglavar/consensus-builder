// A community vote held on a block (Create Mews) names the parcel block formed on the map that holds the
// plan's land. A plan that lays out parcels turns its land into map pieces (`<parcel>#p-…`), so the block
// holds pieces while the plan and the voting record name cadastral parcels (agreement-dialog.js formedBlock).
import { test, expect } from '../helpers/fixtures';
import { stubBasemapTiles, PARCEL_ID } from '../helpers/runtime';
import { applyLayout, agreementEditor, editorSave, editorClosed, storedAgreements } from '../helpers/agreements';
import { openLayerSection } from '../helpers/layers';

// The fixture parcel beside the laid-out one (helpers/mocks/parcel-data.ts).
const NEIGHBOUR_ID = 'HR-335754-1235';
const cadastral =(ids: string[]) => [...new Set(ids.map(id => id.replace(/#.*$/, '')))].sort();

test('a Create Mews block vote names the formed block over a parcel layout and keeps its cadastral parcels', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  await stubBasemapTiles(page);
  const { layoutId } = await applyLayout(page);
  const pieces: string[] = await page.evaluate(id => (window as any).LiveParcelFabric.entriesForCadastre([id])
    .map((feature: any) => String((window as any).LiveParcelFabric.featureId(feature))).sort(), PARCEL_ID);
  expect(pieces.length).toBeGreaterThan(1);
  expect(pieces.every(id => id.startsWith(`${PARCEL_ID}#`))).toBe(true);

  // (Re)form blocks on the map: the block that holds the layout's plots holds pieces, not the parcel.
  await openLayerSection(page, 'blocks');
  await page.locator('#layers-sheet button[onclick="countBlocks()"]').click();
  const formedHolding = () => page.evaluate(ids => [...(window as any).blockStorage.blocks]
    .filter(([, block]: any) => block.parcelIds.some((id: string) => ids.includes(String(id))))
    .map(([name, block]: any) => ({ name, parcelIds: block.parcelIds.map(String).sort() })), pieces);
  await expect.poll(async () => (await formedHolding()).length, { timeout: 30_000 }).toBe(1);
  const [formed] = await formedHolding();
  expect(formed.parcelIds).toEqual(expect.arrayContaining(pieces));
  expect(formed.parcelIds).not.toContain(PARCEL_ID);
  const firstBlock = cadastral(formed.parcelIds);
  expect(firstBlock).toEqual([PARCEL_ID]);
  await page.keyboard.press('Escape');

  // The plan claims the Create Mews block plan code, which the block vote requires.
  await page.evaluate(id => {
    const w = window as any;
    const plan = w.PlanComposition.create('Mews block plan', [w.proposalStorage.getProposal(id)], w.MapShare.capture(w), null,
      [{ id: 'gb-create-mews-block-code', version: '2022' }]);
    w.PlanWorkspace.save(plan); w.PlanDialog.details(plan);
  }, layoutId);
  await page.getByRole('button', { name: 'Create agreement', exact: true }).click();
  const editor = agreementEditor(page), roster = editor.locator('[data-voting-roster]'), block = editor.locator('.voting-block');
  await editor.getByRole('tab', { name: 'Rules', exact: true }).click();
  await editor.locator('[data-agreement-electorate][value="community"]').check();
  await editor.locator('[data-agreement-title]').fill('Mews block vote');
  // Twenty households (the rule's minimum), each resident there four years (long residents).
  const chooser = page.waitForEvent('filechooser');
  await roster.getByRole('button', { name: 'Generate codes from a resident CSV' }).click();
  const rows = Array.from({ length: 20 }, (_, index) => `Resident ${index + 1},No. ${index + 1},4`);
  await (await chooser).setFiles({ name: 'residents.csv', mimeType: 'text/csv', buffer: Buffer.from(`Person,Household,Years\r\n${rows.join('\r\n')}\r\n`) });
  await expect(roster).toContainText('20 eligible codes prepared');
  await roster.getByLabel('Ballot rule').selectOption({ label: 'Block vote — Create Mews' });
  await expect(roster.locator('[data-roster-rule-block]')).toContainText('Held on a block of at least 20 households');

  // The block holding the plan's land is named, counted by its cadastral parcels.
  await expect(block.getByRole('heading', { name: 'Block' })).toBeVisible();
  await expect(block.getByRole('status')).toHaveText(`The vote covers the block of ${firstBlock.length} plots that holds the plan’s land.`);
  await expect(block.getByRole('alert')).toHaveCount(0);

  // The block on the map changes while the editor is open; Use the formed block takes the new one.
  // A neighbouring cadastral parcel joins the block (as a re-form after more ground loads does).
  const changed: string[] = await page.evaluate(({ name, neighbour }) => {
    const w = window as any, stored = w.blockStorage.blocks.get(name);
    const layers = w.ParcelPresenter.getLayers([...stored.parcelIds.map(String), neighbour]);
    if (layers.length !== stored.parcelIds.length + 1) throw new Error(`Neighbour ${neighbour} is not on the map.`);
    w.blockStorage.addBlock(name, layers);
    return w.blockStorage.blocks.get(name).parcelIds.map(String).sort();
  }, { name: formed.name, neighbour: NEIGHBOUR_ID });
  const secondBlock = cadastral(changed);
  expect(secondBlock).toEqual([...firstBlock, NEIGHBOUR_ID].sort());
  await block.getByRole('button', { name: 'Use the formed block', exact: true }).click();
  await expect(block.getByRole('status')).toHaveText(`The vote covers the block of ${secondBlock.length} plots that holds the plan’s land.`);

  // The local voter list is saved first; the agreement then keeps the block's cadastral parcels.
  const downloaded = page.waitForEvent('download');
  await roster.locator('[data-roster-action="save"]').click();
  await downloaded;
  await expect(editorSave(editor)).toBeEnabled({ timeout: 30_000 });
  await editorSave(editor).click();
  await editorClosed(page);
  const [saved] = await storedAgreements(page);
  expect(saved.consultation.voting.rule).toEqual({ id: 'gb-block-vote-create-mews', version: '2026-11-27' });
  // Create Mews para 34: neighbours not on the block are compensated as in Strong Suburbs (150% + valuation method).
  expect(saved.rule.neighbourCompensation).toMatchObject({ multipleBasisPoints: 15000, preset: { id: 'gb-strong-suburbs', version: '2026-11-27' } });
  expect(saved.rule.neighbourCompensation.method).toMatch(/RICS-nominated surveyor/);
  expect(saved.consultation.voting.block.parcelIds).toEqual(secondBlock);
  expect(saved.consultation.voting.block.parcelIds).toContain(PARCEL_ID);
  expect(saved.consultation.voting.streetCode.set).toEqual({ id: 'gb-create-mews-block-code', version: '2022' });
});
