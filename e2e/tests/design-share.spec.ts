// Purpose: publishing one design from the screen (plan-design-agreement.md, M2 "Browser"): Share on an
// applied design's details indexes its design/v1 object with POST /designs (nothing is pinned)
// under the CID the browser computed, the details then say Published with that CID, the
// copied /designs/<cid> link imports and applies the design on another device, and a second Share
// sends nothing again.
import { test, expect } from '../helpers/fixtures';
import { openCity, closeShareBox, createSpace, showProposal, showProposalTab, proposalState, chooseProfileName, stubBasemapTiles, openOnAnotherDevice, confirmPublish } from '../helpers/runtime';
import { canonicalJson, cidOfBytes, cidOfObject, pageIndex, SharedIndex } from '../helpers/mocks/shared-server';

test.beforeEach(async ({ mockApi: page }) => {
  await stubBasemapTiles(page);
});

// The fields of a design/v1 object besides its one payload (frontend/js/design-record.js FIELDS).
const DESIGN_FIELDS = ['schema', 'goal', 'title', 'description', 'author', 'city', 'site', 'toleranceM', 'geometry', 'origin', 'authoredAt'];

const postsOf = (index: SharedIndex) => index.requests.filter(request => request.method === 'POST');

test('Share on an applied park publishes its design object under the CID the browser computed, and its link applies it on another device @core', async ({ mockApi: page, browser, baseURL }) => {
  test.setTimeout(240_000);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await openCity(page);
  await page.evaluate(() => (window as any).i18n.setLanguage('en'));
  const proposalId = await createSpace(page, 'park');
  const index = pageIndex(page);

  await showProposal(page, proposalId);
  const details = page.locator('#proposal-details-panel');
  await showProposalTab(page, 'overview');
  await expect(details.locator('.cb-badge--draft')).toBeVisible();
  // A guest chooses a profile name first: the design carries its author, and nothing left the device.
  await page.locator('#click-stack [data-page="actions"]').click();
  await details.locator('.btn-share-proposal').click();
  await confirmPublish(page);
  await expect(page.getByRole('alertdialog', { name: 'Share design or plan?', exact: true })).toHaveCount(0);
  await chooseProfileName(page, 'Share author');
  expect(postsOf(index)).toEqual([]);

  await showProposal(page, proposalId);
  await details.locator('.btn-share-proposal').click();
  await confirmPublish(page);
  await expect(page.getByRole('alertdialog', { name: 'Share design or plan?', exact: true })).toHaveCount(0);
  await closeShareBox(page);
  await showProposalTab(page, 'overview');
  await expect(details.locator('.cb-badge--published')).toBeVisible({ timeout: 30_000 });

  // The index got the object under the CID of its canonical bytes (recomputed here with node's
  // crypto), the one the browser computes.
  const posts = postsOf(index);
  expect(posts.map(request => request.path)).toEqual(['/designs']);
  const [indexed] = posts;
  const cid = indexed.body.cid;
  expect(cid).toMatch(/^bafkrei[a-z2-7]{52}$/);
  expect(cidOfBytes(Buffer.from(canonicalJson(indexed.body.content), 'utf8'))).toBe(cid);
  expect(cidOfObject(indexed.body.content)).toBe(cid);
  expect(await page.evaluate(id => {
    const w = window as any;
    return w.Cid.cidOfObject(w.DesignRecord.published(w.proposalStorage.getProposal(id)));
  }, proposalId)).toBe(cid);

  // The design/v1 object is the drawing and its authorship: no parcels, terms, kind or local state.
  const content = indexed.body.content;
  expect(Object.keys(content).sort()).toEqual([...DESIGN_FIELDS, 'structureProposal'].sort());
  expect(content).toMatchObject({ schema: 'design/v1', goal: 'park', author: 'Share author', city: 'zagreb', origin: null });
  expect(content.structureProposal).toMatchObject({ kind: 'park' });
  expect(content.structureProposal).not.toHaveProperty('decorations');
  expect(content.structureProposal).not.toHaveProperty('applied');

  // The details say Published, with that CID; the record is marked; the link is on the clipboard.
  await expect(details.locator(`[data-proposal-published-cid="${cid}"]`)).toBeAttached();
  const sender = await proposalState(page, proposalId);
  expect(sender.published).toMatchObject({ cid });
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toBe(`${new URL(page.url()).origin}/designs/${cid}?city=zg&3d&lang=en`);

  // Sharing it again copies the same link and sends nothing: it still hashes to its published CID.
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await page.locator('#click-stack [data-page="actions"]').click();
  await details.locator('.btn-share-proposal').click();
  await expect(page.getByRole('alertdialog', { name: 'Share design or plan?', exact: true })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  expect(await closeShareBox(page)).toBe(link);
  expect(postsOf(index)).toHaveLength(1);

  // Another device opens the link (in 2D here): the design is read from the index by CID, stored as
  // design-<cid>, applied and opened.
  const receiver = await openOnAnotherDevice(browser, `/designs/${cid}?city=zg&reduceMotion=1`, index, baseURL);
  try {
    const localId = `design-${cid}`;
    await expect.poll(() => receiver.page.evaluate(id => {
      const w = window as any;
      const record = w.proposalStorage?.getProposal(id);
      return !!record && !!w.isApplied(record);
    }, localId), { timeout: 90_000 }).toBe(true);
    expect(index.requests.some(request => request.method === 'POST' && request.path === '/designs/batch')).toBe(true);
    const imported = await receiver.page.evaluate(id => {
      const w = window as any;
      const record = w.proposalStorage.getProposal(id);
      return { published: record.published, cid: w.DesignSync.publishedCid(record), author: record.author, goal: record.goal, count: w.proposalStorage.getAllProposals().length };
    }, localId);
    expect(imported).toMatchObject({ cid, author: 'Share author', goal: 'park', count: 1, published: { cid } });
    // The shared-design route opens the current design details inside the click stack.
    const receiverDetails = receiver.page.locator('#proposal-details-panel');
    await expect(receiverDetails).toBeVisible({ timeout: 30_000 });
    await showProposalTab(receiver.page, 'overview');
    await expect(receiverDetails.locator(`[data-proposal-published-cid="${cid}"]`)).toBeAttached({ timeout: 30_000 });
    await expect(receiverDetails.locator('.cb-badge--published')).toBeVisible();
    // The receiving device sent nothing to the courier or the index.
    expect(postsOf(index).filter(request => request.path !== '/designs/batch')).toHaveLength(1);
  } finally {
    await receiver.context.close();
  }
});

test('the 3D design card offers Share, which publishes the design and opens its link, as the map does', async ({ mockApi: page }) => {
  test.setTimeout(180_000);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await openCity(page);
  await page.evaluate(() => (window as any).i18n.setLanguage('en'));
  const proposalId = await createSpace(page, 'park');
  const index = pageIndex(page);
  await page.locator('#mode-3d-toggle').click();
  await expect(page.locator('#three-container canvas')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).getThreeModeInternals?.())).toBe(true);
  await page.evaluate(id => (window as any).showThreeModeDesign(id), proposalId);
  // The 3D Design section hosts the map's own details panel, whose Actions carry Share (856f23788).
  const share = page.locator('#three-click-stack .click-stack__section[data-kind="designs"] .btn-share-proposal');
  await expect(share).toBeVisible();
  await expect(share).toHaveCount(1);
  // A guest names a profile first; nothing has left the device.
  await share.click();
  await confirmPublish(page);
  await chooseProfileName(page, 'Share author');
  expect(postsOf(index)).toEqual([]);
  await share.click();
  await confirmPublish(page);
  const link = await closeShareBox(page);
  expect(link).toMatch(/\/designs\/bafkrei[a-z2-7]{52}/);
  expect(postsOf(index).map(request => request.path)).toEqual(['/designs']);
});
