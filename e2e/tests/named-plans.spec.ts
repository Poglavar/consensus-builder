import { test, expect } from '../helpers/fixtures';
import { clickSheetButton } from '../helpers/app';
import { openCity, createSpace, openOnAnotherDevice, chooseProfileName, stubBasemapTiles, PARCEL_GEOMETRY } from '../helpers/runtime';
import { pageIndex, cidOfObject, fileDesign, filePlan } from '../helpers/mocks/shared-server';
import { waitForMapReady } from '../helpers/app';

const designRecords = require('../../frontend/js/design-record.js');
const planRecords = require('../../frontend/js/plan-record.js');

for (const width of [1280, 390]) {
  test(`a saved plan shares its immutable snapshot at ${width}px`, async ({ mockApi: page, browser, baseURL }) => {
    test.setTimeout(180_000); await page.setViewportSize({ width, height: 844 }); await openCity(page); await page.evaluate(()=>(window as any).guestPolicyBlocks('publish')); await chooseProfileName(page,'Plan author');
    const id=await createSpace(page,'park'); const launcher=page.locator(width < 768 ? '#map-navigation-toggle' : '#proposals-button'); if(!await launcher.isVisible())await page.keyboard.press('Escape'); await clickSheetButton(page, 'proposals-button'); await page.locator('#shareAppliedProposalsButton').click();
    // Create plan ticks the designs in Lists → Designs; Continue opens the composer listing them.
    await page.locator('#lists-actions').getByRole('button',{name:'Create plan',exact:true}).click();
    await page.locator('#proposal-list-host input[type=checkbox]').check(); await page.locator('#lists-actions [data-lists-continue]').click();
    const form=page.locator('.plan-composer'); await expect(form.locator('.plan-dialog__members li')).toHaveCount(1); await form.getByLabel('Plan name',{exact:true}).fill('Riverside Garden'); await form.getByRole('button',{name:'Create plan',exact:true}).click();
    await expect(form).toBeHidden(); await expect(page.locator('.plan-details')).toHaveCount(0);
    const section=page.locator('#click-stack .click-stack__section[data-kind="plans"]');
    await expect(section.locator('.click-stack__row')).toHaveAttribute('aria-expanded','true');
    await expect(section).toContainText('Riverside Garden');
    const plan=await page.evaluate(()=>(window as any).PlanWorkspace.list()[0]); const snapshot=structuredClone(plan.content);
    expect(await page.evaluate(()=>(window as any).ClickStack.current().sections.find((s:any)=>s.kind==='plans').instances[0].cid)).toBe(plan.cid);
    expect(pageIndex(page).requests.filter(r=>r.method==='POST'&&['/pins','/designs','/plans'].includes(r.path))).toHaveLength(0);
    await page.evaluate(id=>{const w:any=window,r=w.proposalStorage.getProposal(id);r.title='Later change';w.proposalStorage._indexProposal(r);},id);
    // A later edit to an applied member is shared as a new immutable revision; the saved snapshot stays exactly as it was.
    await section.getByRole('button',{name:'Share plan',exact:true}).click(); const share=page.locator('.plan-share');
    await expect(share.getByRole('heading',{name:'Riverside Garden'})).toBeVisible(); await expect(share).toContainText('1 changed designs are ready to publish as a new plan revision.');
    const revised=await page.evaluate(cid=>(window as any).PlanWorkspace.list().find((row:any)=>row.content.title==='Riverside Garden'&&row.cid!==cid),plan.cid);
    expect(revised.cid).not.toBe(plan.cid);
    expect(await page.evaluate(cid=>(window as any).PlanWorkspace.list().find((row:any)=>row.cid===cid)?.content,plan.cid)).toEqual(snapshot);
    await share.getByRole('button',{name:'Publish and copy link',exact:true}).click();
    const linkField=share.getByLabel('Plan link',{exact:true}); await expect(linkField).toBeVisible(); await expect(linkField).toHaveValue(new RegExp(`/plans/${revised.cid}`));
    const link=await linkField.inputValue(); const published=pageIndex(page).requests.find(r=>r.method==='POST'&&r.path==='/plans')!.body.content;
    expect(published).toEqual(revised.content); expect(cidOfObject(published)).toBe(revised.cid);
    const receiver=await openOnAnotherDevice(browser,link,pageIndex(page),baseURL);
    try { await expect.poll(()=>receiver.page.evaluate(cid=>!!(window as any).PlanWorkspace.list().find((p:any)=>p.cid===cid),revised.cid)).toBe(true); await expect(receiver.page).toHaveTitle('Riverside Garden · Consensus Builder'); }
    finally { await receiver.context.close(); }
  });
}

test('a failed plan publish remains retryable and does not create a plan link',async({mockApi:page})=>{
  await openCity(page);await page.evaluate(()=>(window as any).guestPolicyBlocks('publish'));await chooseProfileName(page,'Plan author');await createSpace(page,'park');await page.locator('#proposals-button').click();await page.locator('#shareAppliedProposalsButton').click();
  await page.locator('#lists-actions').getByRole('button',{name:'Create plan',exact:true}).click();await page.locator('#proposal-list-host input[type=checkbox]').check();await page.locator('#lists-actions [data-lists-continue]').click();
  const form=page.locator('.plan-composer');await expect(form.locator('.plan-dialog__members li')).toHaveCount(1);await form.getByLabel('Plan name',{exact:true}).fill('Retry garden');await form.getByRole('button',{name:'Create plan',exact:true}).click();
  await page.route('**/plans',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Storage is unavailable'})}));
  await page.locator('#click-stack .click-stack__section[data-kind="plans"]').getByRole('button',{name:'Share plan',exact:true}).click();const share=page.locator('.plan-share');await share.getByRole('button',{name:'Publish and copy link',exact:true}).click();
  await expect(share.locator('[role=status]')).toContainText('Storage is unavailable');await expect(share.getByRole('button',{name:'Publish and copy link',exact:true})).toBeEnabled();await expect(share.getByLabel('Plan link',{exact:true})).toBeHidden();
});

test('a plan link whose first read fails offers Try again, which opens the plan', async ({ mockApi: page }) => {
  await stubBasemapTiles(page);
  const index = pageIndex(page);
  const park = fileDesign(index, designRecords.published({ city: 'zg', title: 'Arrival garden', goal: 'park', site: PARCEL_GEOMETRY,
    structureProposal: { kind: 'park', geometry: PARCEL_GEOMETRY }, createdAt: '2026-10-24T11:00:00Z' }));
  const planCid = filePlan(index, planRecords.create('Arrival plan', [park], { at: '45.80025,15.9822,18', mode: '2d', city: 'zagreb', language: 'en' }));
  // The plan index fails the first read of this plan, then answers.
  let reads = 0;
  await page.route(url => url.pathname === `/plans/${planCid}`, route => {
    if (route.request().resourceType() === 'document') return route.fallback();
    reads += 1;
    return reads === 1 ? route.fulfill({ status: 503, json: { error: 'Plan index unavailable' } }) : route.fallback();
  });
  await page.goto(`/plans/${planCid}?city=zg&lang=en&reduceMotion=1`, { waitUntil: 'domcontentloaded' });
  const retry = page.getByRole('button', { name: 'Try again', exact: true });
  await expect(retry).toBeVisible();
  await expect(retry).toBeFocused();
  await expect(page.locator('#plan-arrival-status')).toHaveText('Plan index unavailable');
  await retry.click();
  await waitForMapReady(page);
  await expect(page).toHaveTitle('Arrival plan · Consensus Builder');
  expect(reads).toBe(2);
});

// A plan link draws the plan and opens its panel, as See plan does on a vote: its Actions say what
// the designs propose and the code the plan claims. ?plan=<cid> keeps its own behaviour.
test('a plan link opens the plan\'s panel with what it proposes and the code it claims', async ({ mockApi: page }) => {
  test.setTimeout(120_000);
  await stubBasemapTiles(page);
  const index = pageIndex(page);
  const description = 'A small garden on the corner plot, open to the street. Example scheme; the residents and votes are made up.';
  const park = fileDesign(index, designRecords.published({ city: 'zg', title: 'Arrival garden', goal: 'park', site: PARCEL_GEOMETRY, description,
    structureProposal: { kind: 'park', geometry: PARCEL_GEOMETRY }, createdAt: '2026-10-24T11:00:00Z' }));
  const planCid = filePlan(index, planRecords.create('Arrival plan', [park], { at: '45.80025,15.9822,18', mode: '2d', city: 'zagreb', language: 'en' },
    null, [{ id: 'gb-strong-suburbs-street-code', version: '2021' }]));
  await page.goto(`/plans/${planCid}?city=zg&lang=en&reduceMotion=1`, { waitUntil: 'domcontentloaded' });
  await waitForMapReady(page);
  const section = page.locator('#click-stack.visible .click-stack__section[data-kind="plans"]');
  await expect(section.locator('.click-stack__row')).toHaveAttribute('aria-expanded', 'true', { timeout: 45_000 });
  await expect(section.locator('.click-stack__row-detail')).toHaveText('Arrival plan');
  expect(await page.evaluate(() => (window as any).ClickStack.current().sections.find((s: any) => s.kind === 'plans').instances[0].cid)).toBe(planCid);
  const about = section.locator('[data-record-about]');
  await expect(about.locator('[data-record-about-description]')).toHaveText(description, { timeout: 45_000 });
  await expect(about.locator('[data-record-about-code]')).toContainText('Rules: Strong Suburbs street code');
  await expect(section.locator('.click-stack__content-tabs [role="tab"][aria-selected="true"]')).toHaveText('Actions');
  // The plan is drawn as before.
  await expect.poll(() => page.evaluate(cid => !!(window as any).PlanWorkspace.list().find((p: any) => p.cid === cid), planCid)).toBe(true);
});
