// A real app route imports and applies an unpublished MCP object reference without pinning or indexing it.
import { test, expect } from '../helpers/fixtures';
import { waitForMapReady } from '../helpers/app';
import { stubBasemapTiles, expectStatusLogged, PARCEL_GEOMETRY, PARCEL_ID } from '../helpers/runtime';
import { pageIndex } from '../helpers/mocks/shared-server';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const builder = require('../../frontend/js/intent-design.js');
import { privatePreview } from '../helpers/private-preview';
const turf = require('../../backend/node_modules/@turf/turf');
const cid = require('../../frontend/js/cid.js');
const agreementRecord = require('../../frontend/js/agreement-record.js');
const agreementGround = require('../../frontend/js/agreement-ground.js');
const planRecord = require('../../frontend/js/plan-record.js');

test('MCP draft reference opens an applied local park with no publication @core', async ({ mockApi: page, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  await stubBasemapTiles(page);
  const design = builder.build({ kind: 'space', spaceKind: 'park', site: PARCEL_GEOMETRY, city: 'zagreb', title: 'MCP preview park', authoredAt: '2026-10-23T00:00:00.000Z' }, { turf });
  const edited = builder.modify(design, [{ type: 'set_tree_count', count: 25 }], { turf });
  const url = await privatePreview(page, baseURL!, { design: edited });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await waitForMapReady(page);
  await expect.poll(() => page.evaluate(() => {
    const w = window as any;
    const records = w.proposalStorage?.getAllProposals?.() || [];
    const record = records.find((r: any) => r.title === 'MCP preview park');
    return record ? { published: !!record.published, lifecycle: record.lifecycleStatus, cid: w.DesignRecord.cidOf(record), pieces: w.LiveParcelFabric.producedBy(record.proposalId).length } : null;
  }), { timeout: 60_000 }).toEqual({ published: false, lifecycle: 'draft', cid: cid.cidOfObject(edited), pieces: 1 });
  await expect(page.getByRole('region', { name: 'MCP preview park', exact: true })).toBeVisible();
  await expect(page.locator('.park-tree-glyph')).toHaveCount(25);
  await page.screenshot({ path: testInfo.outputPath('draft-preview.png') });
  expect(pageIndex(page).requests.filter(r => r.method === 'POST' && ['/pins', '/designs', '/plans', '/agreements'].includes(r.path))).toEqual([]);
});

test('a dated MCP plan opens the plan panel and stores the exact schedule without importing a file', async ({ mockApi: page, baseURL }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await stubBasemapTiles(page);
  const design = builder.build({ kind: 'space', spaceKind: 'park', site: PARCEL_GEOMETRY, city: 'zagreb', title: 'Dated park' }, { turf });
  const designCid = cid.cidOfObject(design);
  const schedule = { [designCid]: { start: '2028-04', end: '2028-11' } };
  const plan = planRecord.create('Dated preview', [designCid], { at: '45.80025,15.9817,18', mode: '2d', city: 'zagreb', language: 'en' }, schedule);
  const url = new URL(await privatePreview(page, baseURL!, { plan, designs: [design] }));
  url.searchParams.set('when', '2028-10');
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  await waitForMapReady(page);
  const panel = page.locator('#click-stack');
  const analysis = panel.getByRole('tab', { name: 'Stats & analysis' });
  await expect(analysis).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => (window as any).BuildoutClock.month())).toBe('2028-10');
  const saved = await page.evaluate(planCid => {
    const w = window as any;
    const row = w.PlanWorkspace.list().find((plan: any) => plan.cid === planCid);
    return row && { published: !!row.published, schedule: row.content.schedule };
  }, cid.cidOfObject(plan));
  expect(saved).toEqual({ published: false, schedule });
  await analysis.press('Enter');
  await expect(panel.getByRole('button', { name: 'Beaver Independent phases', exact: true })).toBeEnabled();
  const dog = panel.getByRole('button', { name: 'Dog Walkability', exact: true });
  await dog.press('Enter');
  const walkability = page.getByRole('dialog', { name: 'Dog · Walkability' });
  await expect(walkability.locator('[data-dog="score"]')).toHaveText('Walkability score unavailable');
  await expect(walkability.getByText('0 of 0 residential buildings link to the walking network.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dog).toBeFocused();
  await expect.poll(() => page.evaluate(() => (window as any).BuildoutClock.month())).toBe('2028-10');
  expect(pageIndex(page).requests.some(r => r.method === 'POST' && ['/pins', '/designs', '/plans', '/agreements'].includes(r.path))).toBe(false);
});

test('MCP granular height and rotation edits reach the live building renderer @core', async ({ mockApi: page, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  await stubBasemapTiles(page);
  const design = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    "import{readFileSync}from'node:fs';import{intentDesign,appTurf as turf}from'./agents/mcp-geometry.js';import{editedDesign}from'./agents/mcp-edit.js';import{cidOfObject}from'./cid.js';const d=intentDesign.build(JSON.parse(readFileSync(0,'utf8')),{turf});console.log(JSON.stringify(editedDesign(d,cidOfObject(d),[{op:'replace',path:'/geometry/buildings/0/properties/height',value:18},{op:'transform',path:'/geometry/buildings/0/geometry',degrees:-15}])));"],
    { cwd: path.resolve(__dirname, '../../backend'), encoding: 'utf8', input: JSON.stringify({ kind: 'building', site: PARCEL_GEOMETRY, city: 'zg', title: 'Edited tower', floors: 12, coverage: 0.2 }), stdio: ['pipe', 'pipe', 'pipe'] }));
  await page.goto(await privatePreview(page, baseURL!, { design }), { waitUntil: 'domcontentloaded' });
  await waitForMapReady(page);
  await expect.poll(() => page.evaluate(() => {
    const w = window as any;
    const record = w.proposalStorage?.getAllProposals?.().find((r: any) => r.title === 'Edited tower');
    const drawing = w.proposedBuildings?.find((b: any) => b.properties.proposalId === record?.proposalId);
    return record && drawing ? { published: !!record.published, cid: w.DesignRecord.cidOf(record), height: drawing.properties.height, floors: drawing.properties.floors, geometry: drawing.geometry } : null;
  }), { timeout: 60_000 }).toEqual({ published: false, cid: cid.cidOfObject(design), height: 18, floors: 6, geometry: design.geometry.buildings[0].geometry });
  await page.screenshot({ path: testInfo.outputPath('edited-tower.png') });
  expect(pageIndex(page).requests.some(r => r.method === 'POST' && ['/pins', '/designs', '/plans', '/agreements'].includes(r.path))).toBe(false);
});

test('MCP agreement reference imports matching ground as an unpublished local agreement @core', async ({ mockApi: page, baseURL }) => {
  test.setTimeout(120_000);
  await stubBasemapTiles(page);
  const design = builder.build({ kind: 'space', spaceKind: 'park', site: PARCEL_GEOMETRY, city: 'zagreb', title: 'Agreement park', authoredAt: '2026-10-23T00:00:00.000Z' }, { turf });
  const designCid = cid.cidOfObject(design), areaM2 = agreementGround.areaOf(PARCEL_GEOMETRY);
  const planContent = planRecord.create('MCP preview agreement', [designCid], { at: '45.80025,15.9817,18', mode: '2d', city: 'zagreb', language: 'en' });
  const plan = { cid: cid.cidOfObject(planContent), content: planContent };
  const local = { schema: 'agreement/v1', id: 'fixture-agreement', title: 'MCP preview agreement', author: 'Preview author', sponsor: '11111111111111111111111111111111', city: 'zagreb', createdAt: design.authoredAt,
    plan,
    designs: [{ proposalId: designCid, cid: designCid, goal: design.goal, title: design.title }],
    inputs: { parcels: [{ parcelId: PARCEL_ID, parcelSourceId: 'oss-wfs', areaM2 }], openGroundM2: 0 },
    outputs: [{ hash: agreementRecord.outputHash(PARCEL_GEOMETRY), pieceId: 'fixture-piece', areaM2, fromParcelIds: [PARCEL_ID], producedBy: designCid, role: 'parcel', geometry: PARCEL_GEOMETRY }],
    allocations: [], money: { currency: 'EUR', lines: [] }, rule: { electorate: 'community', binding: false, approvalConfig: null, lens: [] }, deadline: null };
  const agreement = agreementRecord.published(local, (id: string) => id);
  const url = await privatePreview(page, baseURL!, { agreement, plan, designs: [design] });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await waitForMapReady(page);
  await expect(page.locator('#agreement-panel')).toContainText('MCP preview agreement', { timeout: 60_000 });
  const actual = await page.evaluate(() => {
    const w = window as any;
    const agreement = w.AgreementStore.list().find((record: any) => record.title === 'MCP preview agreement');
    return agreement ? { published: !!agreement.published, hashes: agreement.outputs.map((output: any) => output.hash), cid: w.AgreementRecord.publishedCid(agreement, (id: string) => w.DesignRecord.cidOf(w.proposalStorage.getProposal(id))) } : null;
  });
  expect(actual).toEqual({ published: false, hashes: agreement.outputs.map((output: any) => output.hash), cid: cid.cidOfObject(agreement) });
  expect(pageIndex(page).requests.some(r => r.method === 'POST' && ['/pins', '/designs', '/plans', '/agreements'].includes(r.path))).toBe(false);
});

test('applying a private MCP plan shows its parcel check, and Cancel stops it before anything is applied', async ({ mockApi: page, baseURL }) => {
  test.setTimeout(120_000);
  await stubBasemapTiles(page);
  const design = builder.build({ kind: 'space', spaceKind: 'park', site: PARCEL_GEOMETRY, city: 'zagreb', title: 'Cancelled park' }, { turf });
  const plan = planRecord.create('Cancelled preview', [cid.cidOfObject(design)], { at: '45.80025,15.9817,18', mode: '2d', city: 'zagreb', language: 'en' });
  const url = await privatePreview(page, baseURL!, { plan, designs: [design] });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await waitForMapReady(page);
  const applied = () => page.evaluate(() => (window as any).proposalStorage.getAllProposals()
    .filter((record: any) => record.title === 'Cancelled park' && record.applied).length);
  // The preview opens applied; Unapply takes its design off the map so it can be applied again.
  const unapply = page.locator('#click-stack .click-stack__unapply-plan');
  await expect(unapply).toBeVisible({ timeout: 60_000 });
  await expect.poll(applied).toBe(1);
  await unapply.click();
  const confirm = page.locator('.cb-dialog--confirm');
  await expect(confirm).toBeVisible();
  await confirm.locator('[data-action-id="ok"]').click();
  await expect.poll(applied).toBe(0);
  const apply = page.locator('#click-stack .click-stack__apply-plan');
  await expect(apply).toBeVisible();

  // The parcel check of the plan's private design is held, so it is still running when Cancel is pressed.
  let bindingRequests = 0;
  await page.route('**/designs/binding', () => { bindingRequests++; });
  await apply.click();
  const notice = page.locator('.private-apply-status');
  await expect(notice).toBeVisible();
  const cancel = notice.getByRole('button', { name: 'Cancel', exact: true });
  await expect(cancel).toBeFocused();
  await expect.poll(() => bindingRequests).toBeGreaterThan(0);
  await cancel.click();
  await expect(notice).toHaveCount(0);
  await expectStatusLogged(page, 'Plan application cancelled.');
  await expect(apply).toBeVisible();
  expect(await applied()).toBe(0);
});
