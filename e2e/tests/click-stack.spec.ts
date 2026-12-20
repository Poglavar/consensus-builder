// The click stack (click-stack.md): a 2D map click shows everything under the point in one
// right-docked panel of sections, plans above designs above formed and cadastral parcels.
// Clicking the same spot again retains it, another spot switches it, Escape closes it, and every
// click selects the object drawn on top, whatever was expanded before. Peer objects share a section with
// a selector; each plan links to its agreements in a separate dialog.
import { Page } from '@playwright/test';
import { test, expect } from '../helpers/fixtures';
import { selectNativeOption } from '../helpers/controls';
import { clickDesignOnMap, clickMapPoint, clickStack, createSpace, drawCorridor, expandStackSection, openCity, openParcel, stackSection, parcelTab, PARCEL_ID } from '../helpers/runtime';
import { agreementPanel, agreementEditor, editorSave, storedAgreements, proposeOverPark } from '../helpers/agreements';

const SECOND_PARCEL_ID = 'HR-335754-1235';

async function loadSecondParcel(page: Page): Promise<void> {
  await page.evaluate(async id => (window as any).CadastralParcelRepository.ensureIds([id]), SECOND_PARCEL_ID);
  await expect.poll(() => page.evaluate(id => !!(window as any).LiveParcelFabric.get(id), SECOND_PARCEL_ID)).toBe(true);
}

// The open stack's card can cover part of the second parcel (its Info page grows as it loads), and a
// click on the card never reaches the map: click a point of the parcel the map still shows,
// looking from its southern edge, away from the card.
async function clickSecondParcel(page: Page): Promise<void> {
  const point = await page.evaluate(id => {
    const w = window as any;
    const feature = w.LiveParcelFabric.get(id);
    const [west, south, east, north] = w.turf.bbox(feature);
    const box = w.map.getContainer().getBoundingClientRect();
    for (let row = 1; row < 20; row++) {
      for (let column = 1; column < 20; column++) {
        const lng = west + (east - west) * column / 20, lat = south + (north - south) * row / 20;
        if (!w.turf.booleanPointInPolygon(w.turf.point([lng, lat]), feature)) continue;
        const at = w.map.latLngToContainerPoint([lat, lng]);
        if (document.elementFromPoint(box.left + at.x, box.top + at.y)?.closest('#map')) return { lng, lat };
      }
    }
    return null;
  }, SECOND_PARCEL_ID);
  expect(point, 'a point of the second parcel that the map shows').not.toBeNull();
  await clickMapPoint(page, point!.lng, point!.lat);
}

const sectionKinds = (page: Page) => clickStack(page).locator('.click-stack__section')
  .evaluateAll(sections => sections.map(section => (section as HTMLElement).dataset.kind));

// An agreement over a park applied here and a second, later one over the same design; the stack
// opened on the park. Returns the park's id.
async function twoAgreementsOnPark(page: Page, titles = ['First agreement', 'Second agreement']): Promise<string> {
  await openCity(page);
  const first = await proposeOverPark(page, { title: titles[0] });
  // A second agreement over the same design, proposed later (agreements list newest first).
  await page.evaluate(({ id, title }) => {
    const w = window as any;
    const stored = JSON.parse(JSON.stringify(w.AgreementStore.get(id)));
    delete stored.published;
    w.AgreementStore.save({ ...stored, id: w.AgreementRecord.newId(), title,
      createdAt: new Date(Date.parse(stored.createdAt) + 60_000).toISOString() });
  }, { id: first.id, title: titles[1] });
  await page.keyboard.press('Escape');
  await expect(clickStack(page)).toBeHidden();
  await clickDesignOnMap(page, first.parkId);
  await expect(clickStack(page)).toBeVisible();
  return first.parkId;
}

const agreementId = (page: Page, title: string) => page.evaluate(title => {
  const agreement = (window as any).AgreementStore.list().find((item: any) => item.title === title);
  if (!agreement) throw new Error(`Missing fixture agreement ${title}`);
  return String(agreement.id);
}, title);

test.describe('Click stack @core', () => {
  test('agreements sit above Plans and their Plan button inspects the exact plan without reload or reapplication', async ({ mockApi: page }, testInfo) => {
    await twoAgreementsOnPark(page, ['Agreement action coverage']);
    await expandStackSection(page, 'plans');
    const agreements = stackSection(page, 'agreements');
    await expect(agreements).toBeVisible();
    const kinds = await sectionKinds(page); expect(kinds.indexOf('agreements')).toBeLessThan(kinds.indexOf('plans'));
    await expandStackSection(page, 'agreements');
    await selectNativeOption(agreements.locator('.click-stack__selector'), { value: await agreementId(page, 'Agreement action coverage') });
    await expect(agreements.getByRole('heading', { name: 'Allocation', exact: true })).toHaveCount(0);
    const screenshot = testInfo.outputPath('agreements-section.png');
    await clickStack(page).screenshot({ path: screenshot });
    await testInfo.attach('Agreements section', { path: screenshot, contentType: 'image/png' });
    await expect(agreements.getByRole('button', { name: 'Agreement details', exact: true })).toHaveCount(0);
    await expect(agreements.locator('#agreement-panel')).toBeVisible();
    await agreements.locator('.click-stack__content-tabs [data-page="actions"]').click();
    const before = await page.evaluate(() => { const w = window as any; w.__planNavigationToken = 'same-window'; w.__planApplyCalls = 0;
      const apply = w.handleSharedDesignRoute; w.handleSharedDesignRoute = (...args: any[]) => { w.__planApplyCalls++; return apply(...args); }; return {
      designs: JSON.stringify(w.proposalStorage.getAllProposals()), at: [w.map.getCenter().lat, w.map.getCenter().lng, w.map.getZoom()], url: location.href
    }; });
    await agreementPanel(page).locator('[data-agreement-action="plan"]').click();
    await expect(clickStack(page)).toBeVisible(); await expect(agreementPanel(page)).toBeHidden();
    await expect(stackSection(page, 'plans').locator('.click-stack__row')).toHaveAttribute('aria-expanded', 'true');
    await expect(stackSection(page, 'plans')).toContainText('Agreement action coverage');
    // The address names the selection (selection-address.js): ?agreement= gives way to the plan's CID,
    // written in place; nothing else in it changes.
    const planCid = await page.evaluate(() => (window as any).AgreementStore.list()
      .find((agreement: any) => agreement.title === 'Agreement action coverage').plan.cid);
    const expectedUrl = new URL(before.url);
    expect(expectedUrl.searchParams.get('agreement')).toBeTruthy();
    expectedUrl.searchParams.delete('agreement'); expectedUrl.searchParams.set('plan', planCid);
    expect(await page.evaluate(() => { const w = window as any; return { designs: JSON.stringify(w.proposalStorage.getAllProposals()),
      at: [w.map.getCenter().lat, w.map.getCenter().lng, w.map.getZoom()], url: location.href }; }))
      .toEqual({ ...before, url: expectedUrl.toString().replace(/([?&]at=)([^&#]*)/, (match, key, value) => key + value.replace(/%2C/gi, ',')) });
    expect(await page.evaluate(() => (window as any).__planNavigationToken)).toBe('same-window');
    expect(await page.evaluate(() => (window as any).__planApplyCalls)).toBe(0);
  });

  test('switching selected plans changes the Agreements section to that exact revision', async ({ mockApi: page }) => {
    const parkId = await twoAgreementsOnPark(page);
    const ids = await page.evaluate(id => {
      const w = window as any, original = w.AgreementStore.list()[0];
      const plan = w.PlanComposition.create('Other exact plan', [w.proposalStorage.getProposal(id)], w.MapShare.capture(w));
      w.PlanWorkspace.save(plan);
      const record = structuredClone(original); delete record.published;
      w.AgreementStore.save({ ...record, id: w.AgreementRecord.newId(), title: 'Other plan terms', plan, createdAt: new Date().toISOString() });
      w.ClickStack.close();
      return { old: original.plan.cid, other: plan.cid };
    }, parkId);
    await clickDesignOnMap(page, parkId); await expandStackSection(page, 'plans');
    const plans = stackSection(page, 'plans'), agreements = stackSection(page, 'agreements');
    await selectNativeOption(plans.locator('.click-stack__selector'), ids.other);
    await expandStackSection(page, 'agreements');
    await expect(agreements.locator('#agreement-panel-title')).toHaveText('Other plan terms');
    await expect(agreements.locator('.click-stack__row-detail')).toBeVisible();
    await expect(agreements.locator('.click-stack__selector')).toHaveCount(0);
    await expandStackSection(page, 'plans'); await selectNativeOption(plans.locator('.click-stack__selector'), ids.old);
    await expandStackSection(page, 'agreements');
    await expect(agreements.locator('.click-stack__selector option')).toHaveCount(2);
    expect(await agreements.locator('.click-stack__selector option').allTextContents()).not.toContain('Other plan terms');
  });

  test('the stack shows only the selected level and neighbours, with full agreement properties and no coordinates', async ({ mockApi: page }) => {
    await twoAgreementsOnPark(page);
    await expect.poll(() => page.evaluate(() => (window as any).ClickStack.current().sections.map((s: any) => s.kind))).toContain('agreements');
    expect(await sectionKinds(page)).toEqual(['plans', 'designs', 'formed']);
    await expandStackSection(page, 'plans'); expect(await sectionKinds(page)).toEqual(['agreements', 'plans', 'designs']);
    await expandStackSection(page, 'agreements'); expect(await sectionKinds(page)).toEqual(['agreements', 'plans']);
    const properties = stackSection(page, 'agreements').locator('#agreement-panel');
    await expect(properties).toBeVisible(); await expect(properties).toHaveClass(/is-hosted/);
    await stackSection(page, 'agreements').locator('.click-stack__content-tabs [data-page="agreement-decision"]').click();
    await expect(properties.locator('[data-agreement-properties-panel="decision"]')).toContainText('Decision rule');
    await stackSection(page, 'agreements').locator('.click-stack__content-tabs [data-page="actions"]').click();
    await expect(properties.locator('[data-agreement-action="plan"]')).toBeVisible();
    await expect(properties.locator('.panel-header')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Agreement details', exact: true })).toHaveCount(0);
    await expect(page.locator('.click-stack__coords')).toHaveCount(0);
    await expandStackSection(page, 'plans'); await expect(properties).toBeHidden();
    await expandStackSection(page, 'designs'); await expandStackSection(page, 'formed');
    expect(await sectionKinds(page)).toEqual(['designs', 'formed', 'parcels']);
    await expandStackSection(page, 'parcels'); expect(await sectionKinds(page)).toEqual(['formed', 'parcels']);
    expect(await page.evaluate(() => (window as any).ClickStack.current().sections.length)).toBe(5);
  });

  test('editing hosted agreement properties returns to the same expanded section', async ({ mockApi: page }) => {
    page.setDefaultNavigationTimeout(60000);
    await twoAgreementsOnPark(page); await expandStackSection(page, 'plans'); await expandStackSection(page, 'agreements');
    const section = stackSection(page, 'agreements');
    await selectNativeOption(section.locator('.click-stack__selector'), { value: await agreementId(page, 'Second agreement') });
    const id = await page.evaluate(() => (window as any).AgreementPanel.current());
    await section.locator('[data-agreement-action="edit"]').click();
    const editor = agreementEditor(page); await expect(editor).toBeVisible();
    await editor.locator('.panel-footer [data-agreement-action="cancel"]').click();
    await expect(editor).toBeHidden(); await expect(section.locator('#agreement-panel')).toBeVisible();
    expect(await page.evaluate(() => (window as any).AgreementPanel.current())).toBe(id);
    await expect(section.locator('.click-stack__row')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('path.click-stack-map-focus').first()).toBeVisible();
  });

  for (const width of [1280, 390]) {
    test(`plan section keeps its caller after agreement close, and creation opens the new agreement at ${width}px`, async ({ mockApi: page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await twoAgreementsOnPark(page);
      await expandStackSection(page, 'plans');
      const section = stackSection(page, 'plans');
      const trigger = section.locator('.click-stack__create-agreement');
      const share = section.locator('.click-stack__share-plan');
      const agreements = stackSection(page, 'agreements');
      await expect(width < 768 ? clickStack(page).locator('.click-stack__object-tab[data-kind="agreements"]') : agreements).toBeVisible();
      await expandStackSection(page, 'agreements');
      await expect(agreements.locator('.click-stack__selector option')).toHaveCount(2);
      await expandStackSection(page, 'plans');
      const shareBox = await share.boundingBox(), createBox = await trigger.boundingBox();
      expect(Math.abs(shareBox!.height - createBox!.height)).toBeLessThan(1);
      expect(Math.abs(shareBox!.width - createBox!.width)).toBeLessThan(1);
      // Apply to map / Unapply opens the row with Share beside it (7372dc043); Create agreement follows.
      const mapActionBox = await section.locator('.click-stack__apply-plan, .click-stack__unapply-plan').boundingBox();
      expect(Math.abs(shareBox!.y - mapActionBox!.y)).toBeLessThan(1);
      expect(mapActionBox!.x).toBeLessThan(shareBox!.x);
      expect(createBox!.y).toBeGreaterThan(shareBox!.y);
      await expect(section.locator('.click-stack__content-tabs [data-page="relation-agreements"]')).toBeVisible();
      const before = await page.evaluate(() => {
        const w = window as any, state = w.ClickStack.current(), map = w.map;
        return { selected: state.selectedKind, expanded: state.expanded, point: w.ClickStack.point(), top: state.topRef,
          center: [map.getCenter().lat, map.getCenter().lng], zoom: map.getZoom() };
      });
      for (const close of [width < 768 ? 'handle' : 'header', 'cancel', 'escape']) {
        await trigger.click(); await expect(agreementEditor(page)).toBeVisible();
        await expect(clickStack(page)).toBeVisible();
        if (close === 'header') await agreementEditor(page).locator('.panel-header [data-agreement-action="cancel"]').click();
        else if (close === 'handle') { await agreementEditor(page).locator(':scope > .mobile-dock-sheet-handle').focus(); await page.keyboard.press('Escape'); }
        else if (close === 'cancel') await agreementEditor(page).locator('.panel-footer [data-agreement-action="cancel"]').click();
        else await page.keyboard.press('Escape');
        await expect(agreementEditor(page)).toBeHidden(); await expect(clickStack(page)).toBeVisible();
        const after = await page.evaluate(() => {
          const w = window as any, state = w.ClickStack.current(), map = w.map;
          return { selected: state.selectedKind, expanded: state.expanded, point: w.ClickStack.point(), top: state.topRef,
            center: [map.getCenter().lat, map.getCenter().lng], zoom: map.getZoom() };
        });
        expect(after).toEqual(before);
        await expect(trigger).toBeFocused();
        await expect(page.locator('path.click-stack-map-focus').first()).toBeVisible();
      }
      const screenshot = testInfo.outputPath('plan-section.png');
      await section.screenshot({ path: screenshot });
      await testInfo.attach('Plan section', { path: screenshot, contentType: 'image/png' });
      const count = (await storedAgreements(page)).length;
      await trigger.click();
      await agreementEditor(page).getByRole('tab', { name: /^Output parcels \(\d+\)$/ }).click();
      await selectNativeOption(agreementEditor(page).locator('[data-agreement-allocation-mode]'), 'proposer');
      await expect(editorSave(agreementEditor(page))).toBeEnabled();
      const known = new Set((await storedAgreements(page)).map((row: any) => row.id));
      await editorSave(agreementEditor(page)).click(); await expect(agreementEditor(page)).toBeHidden();
      const stored = await storedAgreements(page);
      expect(stored.length).toBe(count + 1);
      const created = stored.find((row: any) => !known.has(row.id));
      // The stack moves to the new agreement: its Agreements section, expanded, hosting its properties.
      await expect(clickStack(page)).toBeVisible();
      await expect.poll(() => page.evaluate(() => (window as any).ClickStack.current().expanded)).toBe('agreements');
      expect(await page.evaluate(() => (window as any).AgreementPanel.current())).toBe(created.id);
      await expect(agreements.locator('#agreement-panel')).toBeVisible();
      await expect(agreements.locator('#agreement-panel')).toHaveClass(/is-hosted/);
    });
  }

  test('expanding sections retains map focus and collapsed headers keep their identity visible', async ({ mockApi: page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openCity(page);
    await createSpace(page, 'park');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const focus = page.locator('path.click-stack-map-focus');
    for (const kind of ['designs', 'formed', 'parcels']) {
      await expandStackSection(page, kind);
      await expect(focus.first()).toBeVisible();
      const selected = await page.evaluate(() => (window as any).currentlyHighlightedProposalId);
      if (kind === 'designs') {
        expect(selected).toBeTruthy();
        await stackSection(page, kind).locator('[data-page="design-overview"]').click();
        await expect(stackSection(page, kind).locator('.click-stack__body .proposal-badges-row .proposal-type-badge')).toBeVisible();
        await stackSection(page, kind).locator('.click-stack__row').click();
        expect(await page.evaluate(() => (window as any).isProposalUIActive())).toBe(true);
        await expect(focus.first()).toBeVisible();
        await expandStackSection(page, kind);
      }
      else expect(selected).toBeNull();
      const paths = await focus.evaluateAll(paths => paths.map(path => path.getAttribute('d')));
      await page.evaluate(() => (window as any).map.fire('mouseout'));
      expect(await focus.evaluateAll(paths => paths.map(path => path.getAttribute('d')))).toEqual(paths);
    }
    // The phone shows a single caption and the neighbouring object icons, joined by progression marks.
    await expect(stackSection(page, 'designs')).toHaveCount(0);
    const objectTabs = clickStack(page).locator('.click-stack__object-tab');
    expect(await objectTabs.evaluateAll(tabs => tabs.map(tab => (tab as HTMLElement).dataset.kind))).toEqual(['parcels', 'formed', 'designs']);
    await expect(objectTabs.locator('.click-stack__progression')).toHaveText(['›', '›']);
    await expect(stackSection(page, 'formed')).toBeHidden();
    await expect(focus.first()).toHaveCSS('animation-name', 'click-stack-focus-pulse');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(focus.first()).toHaveCSS('animation-name', 'none');
    await expect(focus.first()).toBeVisible();
    await stackSection(page, 'parcels').locator('.click-stack__row').click();
    await expect(focus.first()).toBeVisible();
    await expect(stackSection(page, 'parcels')).toHaveClass(/is-selected/);
    const stack = clickStack(page);
    await expect(stack.locator('.click-stack__choices')).toHaveCount(0);
    await expect(stack.locator('.click-stack__copy-reference')).toHaveCount(0);
    // Selecting Formed brings its producing design back as another object tab.
    await stack.locator('.click-stack__object-tab[data-kind="formed"]').click();
    await expect(stackSection(page, 'formed')).toHaveClass(/is-selected/);
    await stackSection(page, 'formed').locator('.click-stack__row').click();
    await expect(stackSection(page, 'formed').locator('.click-stack__row')).toHaveAttribute('aria-expanded', 'false');
    for (const kind of ['designs', 'formed', 'parcels']) {
      await expect(stack.locator(`.click-stack__object-tab[data-kind="${kind}"]`)).toBeVisible();
      const row = stackSection(page, kind).locator('.click-stack__row');
      if (kind !== 'formed') { await expect(row).toBeHidden(); continue; }
      expect((await row.boundingBox())!.height).toBeLessThanOrEqual(48);
      await expect(row.locator('.click-stack__row-title')).toHaveCSS('white-space', 'nowrap');
      await expect(row.locator('.click-stack__row-detail')).toHaveCSS('text-overflow', 'ellipsis');
    }
    await page.keyboard.press('Escape');
    await expect(stack).toBeHidden();
    await expect(focus).toHaveCount(0);
  });

  test('a parcel click opens the stack on the parcel section, a repeat click retains it, another parcel switches it', async ({ mockApi: page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openCity(page);
    await loadSecondParcel(page);
    const stack = clickStack(page);
    await expect(stack).toBeHidden();

    await clickMapPoint(page, 15.9822, 45.80025);
    await expect(stack).toBeVisible();
    expect(await sectionKinds(page)).toEqual(['parcels']);
    const parcels = stackSection(page, 'parcels');
    await expect(parcels.locator('.click-stack__row')).toHaveAttribute('aria-expanded', 'true');
    // The existing parcel panel is moved into the expanded section. Its tabs carry Propose, Proposals
    // and Tools, so the section adds no buttons that repeat them.
    const panel = parcels.locator('.click-stack__body #parcel-info-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveClass(/is-hosted/);
    await expect(parcels.locator('.click-stack__row-title')).toHaveText('Cadastral parcel');
    await expect(parcels.locator('.click-stack__row-detail')).toHaveText(PARCEL_ID.replace(/^HR-\d+-/, ''));
    await expect(parcels.locator('.click-stack__copy-reference')).toHaveCount(0);
    await expect(stack.locator('.click-stack__head')).toHaveCount(0);
    await expect(panel.locator('.panel-header')).toBeHidden();
    const tabs = parcels.locator('.click-stack__content-tabs');
    const actions = tabs.getByRole('tab', { name: 'Actions', exact: true });
    await expect(actions).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.getByRole('tab').first()).toHaveAccessibleName('Actions');
    await expect(tabs.getByRole('tab', { name: 'Measurements', exact: true })).toBeVisible();
    await expect(panel.locator('.parcel-tabs')).toBeHidden();
    await expect(panel.locator('.parcel-transport-btn--track .cb-icon-track')).toHaveCSS('mask-image', /track\.svg/);
    const selection = panel.locator('.multi-select-group');
    const customSite = panel.getByRole('button', { name: 'Custom site', exact: true });
    await expect(selection).toBeVisible();
    await expect(customSite).toHaveCount(0);
    const buttons = panel.locator('.multi-select-options > button');
    await expect(buttons).toHaveCount(2);
    const boxes = await buttons.evaluateAll(elements => elements.map(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x, y, width, height };
    }));
    expect(Math.max(...boxes.map(box=>box.y))-Math.min(...boxes.map(box=>box.y))).toBeLessThanOrEqual(1);
    expect(boxes[0].x+boxes[0].width).toBeLessThanOrEqual(boxes[1].x);
    expect((await tabs.boundingBox())!.y + (await tabs.boundingBox())!.height).toBeLessThanOrEqual(boxes[0].y);
    // A selected page belongs to this object; another parcel opens ready for work.
    await parcelTab(page, 'info-tab').click();
    await expect(page.locator('#parcel-info-title')).toContainText(PARCEL_ID);
    await expect(parcelTab(page, 'propose-tab')).toBeVisible();
    for (const id of ['parcel.propose', 'parcel.details', 'parcel.proposals', 'parcel.tools', 'parcel.history', 'parcel.selectMore', 'parcel.detectBlock']) {
      await expect(parcels.locator(`[data-command="${id}"]`)).toHaveCount(0);
    }
    await expect(stack.locator('.click-stack__coords')).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).currentParcel?.id)).toBe(PARCEL_ID);

    // A repeat click retains the selection.
    await clickMapPoint(page, 15.9821, 45.8002);
    await expect(stack).toBeVisible();
    await expect(page.locator('#parcel-info-panel')).toBeVisible();

    // Another parcel while the stack is open: it shows that parcel instead.
    await clickMapPoint(page, 15.9822, 45.80025);
    await expect(stack).toBeVisible();
    await clickSecondParcel(page);
    await expect(stack).toBeVisible();
    await expect(page.locator('#parcel-info-title')).toContainText(SECOND_PARCEL_ID);
    await expect(parcelTab(page, 'propose-tab')).toHaveAttribute('aria-selected', 'true');
    await expect(stackSection(page, 'parcels').locator('#parcel-info-panel')).toBeVisible();

    // Escape closes it, and the hosted panel with it.
    await page.keyboard.press('Escape');
    await expect(stack).toBeHidden();
    await expect(page.locator('#parcel-info-panel')).toBeHidden();
  });

  test('selection controls share one row on narrow screens and remain clean when reopening', async ({ mockApi: page }, testInfo) => {
    await openCity(page);
    for (const width of [390, 320]) {
      await page.setViewportSize({width,height:844});
      await expect.poll(() => page.evaluate(() => (window as any).map.getSize().x)).toBe(width);
      await openParcel(page, 'proposals');
      const panel=page.locator('#parcel-info-panel');
      const row=panel.locator('.multi-select-options');
      await expect(row.getByRole('button',{name:'Manual',exact:true})).toBeVisible();
      await expect(row.getByRole('button',{name:'Detect block',exact:true})).toBeVisible();
      await expect(panel.getByRole('button',{name:'Custom site',exact:true})).toHaveCount(0);
      const boxes=await row.locator('button').evaluateAll(elements=>elements.map(el=>{
        const r=el.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom};
      }));
      expect(boxes).toHaveLength(2);
      expect(Math.max(...boxes.map(b=>b.y))-Math.min(...boxes.map(b=>b.y))).toBeLessThanOrEqual(1);
      expect(boxes[1].right).toBeLessThanOrEqual(width);
      expect(boxes[0].right).toBeLessThanOrEqual(boxes[1].x);
      await page.screenshot({path:testInfo.outputPath(`selection-row-${width}.png`)});
      const tabs = page.locator('#click-stack .click-stack__content-tabs');
      expect((await tabs.boundingBox())!.width).toBeLessThanOrEqual(width);
      await parcelTab(page, 'info-tab').click();
      await page.keyboard.press('Escape');
      await expect(clickStack(page)).toBeHidden();
    }
  });

  // Corridors save through their own atomic transaction (createCorridorProposalAtomically), not
  // the building/park apply, and still open in the stack's Design section on Finish.
  for (const kind of ['road', 'track'] as const) {
    test(`a finished ${kind} opens in the stack's Design section`, async ({ mockApi: page }) => {
      await openCity(page);
      const id = await drawCorridor(page, kind);
      const designs = stackSection(page, 'designs');
      await expect(designs.locator('.click-stack__row')).toHaveAttribute('aria-expanded', 'true');
      await expect(designs.locator('#proposal-details-panel')).toBeVisible();
      await expect(designs.locator('.click-stack__content-tabs [data-page="design-overview"]')).toBeVisible();
      const key = await page.evaluate(proposalId => String((window as any).getProposalKey(
        (window as any).proposalStorage.getProposal(proposalId))), id);
      await expect(designs.locator('#proposal-details-content')).toHaveAttribute('data-proposal-id', key);
    });
  }

  test('design Info keeps its record and separate actions reachable',async({mockApi:page})=>{
    await openCity(page);
    const id=await createSpace(page,'park');
    for(const width of [1280,390]){
      await page.setViewportSize({width,height:width===1280?600:844});
      await page.keyboard.press('Escape');
      await clickDesignOnMap(page,id);
      const panel=page.locator('#click-stack #proposal-details-panel.is-hosted');
      await page.locator('#click-stack [data-page="design-overview"]').click();
      const record=panel.locator('details[data-proposal-section="record"]');
      if(!await record.evaluate(el=>(el as HTMLDetailsElement).open)) await record.locator(':scope > summary').click();
      await expect(record.locator('.proposal-id-copy')).toBeVisible();
      await expect(panel.locator('[data-proposal-section="land"]')).toHaveCount(0);
      await page.locator('#click-stack [data-page="actions"]').click();
      const actions=panel.locator('.proposal-primary-actions > button:visible');
      await actions.last().scrollIntoViewIfNeeded();
      await expect(actions.last()).toBeVisible();
    }
  });

  test('a design orders above its formed and cadastral parcels, and a click selects it whatever was expanded before', async ({ mockApi: page }) => {
    await openCity(page);
    const parkId = await createSpace(page, 'park');
    await page.keyboard.press('Escape');
    await expect(clickStack(page)).toBeHidden();

    await clickDesignOnMap(page, parkId);
    await expect(clickStack(page)).toBeVisible();
    const kinds = await sectionKinds(page);
    expect(kinds[0]).toBe('designs');
    expect(kinds).toContain('formed');
    expect(kinds).not.toContain('parcels');
    // The topmost section opens first: the design's summary in the planning inspector.
    const designs = stackSection(page, 'designs');
    await expect(designs.locator('.click-stack__row')).toHaveAttribute('aria-expanded', 'true');
    await expect(designs.locator('.click-stack__body #planning-inspector, .click-stack__body #proposal-details-panel')).toBeVisible();
    await expect(designs.locator('#proposal-details-content .proposal-type-badge')).toHaveCount(1);
    await designs.locator('[data-page="design-overview"]').click();
    const badges=designs.locator('.proposal-badges-row > .cb-badge');
    await expect(badges.nth(0)).toContainText('Park');
    await expect(badges.nth(1)).toContainText('Applied');
    await expect(badges.nth(2)).toContainText('Draft');
    await expect(badges.nth(2).locator('i')).toBeVisible();
    const badgeBoxes=await badges.evaluateAll(elements=>elements.map(el=>({y:el.getBoundingClientRect().y,height:el.getBoundingClientRect().height})));
    expect(Math.max(...badgeBoxes.map(b=>b.y))-Math.min(...badgeBoxes.map(b=>b.y))).toBeLessThanOrEqual(1);
    expect(Math.max(...badgeBoxes.map(b=>b.height))-Math.min(...badgeBoxes.map(b=>b.height))).toBeLessThanOrEqual(1);
    const fonts=await designs.evaluate(el=>{
      const font=(selector:string)=>{const style=getComputedStyle(el.querySelector(selector)!);return {family:style.fontFamily,size:style.fontSize,weight:style.fontWeight};};
      return {author:font('.proposal-author-row .metric-label'),parcel:font('.proposal-overview-facts .metric-label')};
    });
    expect(fonts.author).toEqual(fonts.parcel);
    // Add to plan heads the design card above the hosted panel; its footer does not repeat it
    // (7cc412330, docs/click-stack.md).
    await designs.locator('[data-page="actions"]').click();
    await expect(designs.locator('.click-stack__actions--design .btn-add-to-plan')).toBeVisible();
    const actions=designs.locator('.proposal-primary-actions > button:visible');
    await expect(actions).toHaveCount(5);
    const boxes=await actions.evaluateAll(buttons=>buttons.map(button=>{
      const r=button.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};
    }));
    expect(Math.max(...boxes.map(b=>b.width))-Math.min(...boxes.map(b=>b.width))).toBeLessThanOrEqual(1);
    expect(Math.max(...boxes.map(b=>b.height))-Math.min(...boxes.map(b=>b.height))).toBeLessThanOrEqual(1);
    for(let i=0;i<boxes.length;i+=2){
      if(i+1<boxes.length){
        expect(Math.abs(boxes[i].y-boxes[i+1].y)).toBeLessThanOrEqual(1);
        expect(boxes[i].x).toBeLessThan(boxes[i+1].x);
      }
      if(i)expect(boxes[i].y).toBeGreaterThan(boxes[i-2].y);
    }
    // The formed parcel is live ground the design made: it opens like a parcel, and a new design
    // can start on it.
    const formed = stackSection(page, 'formed');
    await expect(formed.locator('.click-stack__row')).toContainText('Formed parcel');
    await expandStackSection(page, 'formed');
    await expect(formed.locator('#parcel-info-panel')).toBeVisible();
    await expect(formed.locator('[data-command="parcel.useAsSite"]')).toHaveCount(0);

    // Expanding the cadastral parcel collapses the others. The original was consumed by the park:
    // it shows its record, with no actions that build on it.
    await expandStackSection(page, 'parcels');
    await expect(designs).toHaveCount(0);
    await expect(designs.locator('.click-stack__body')).toHaveCount(0);
    await expect(formed.locator('.click-stack__body')).toHaveCount(0);
    await expect(stackSection(page, 'parcels').locator('#parcel-info-panel')).toBeVisible();
    await expect(stackSection(page, 'parcels').locator('[data-command="parcel.useAsSite"]')).toHaveCount(0);

    // The next click on the park selects the park again, not the kind expanded last, also after a reload.
    await page.keyboard.press('Escape');
    await expect(clickStack(page)).toBeHidden();
    await clickDesignOnMap(page, parkId);
    await expect(designs.locator('.click-stack__row')).toHaveAttribute('aria-expanded', 'true');
    await expandStackSection(page, 'formed');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => (window as any).ProposalManager?._initialReapplyDone === true);
    await page.keyboard.press('Escape');
    await expect(clickStack(page)).toBeHidden();
    await clickDesignOnMap(page, parkId);
    await expect(designs.locator('.click-stack__row')).toHaveAttribute('aria-expanded', 'true');
  });

  test('agreements above Plans stay readable without horizontal overflow on mobile', async ({ mockApi: page }, testInfo) => {
    const titles = ['Garden neighbourhood — shared streets and public gardens', 'Garden neighbourhood — alternative housing and open spaces'];
    await twoAgreementsOnPark(page, titles);
    await page.setViewportSize({ width: 390, height: 844 });
    await expandStackSection(page, 'plans');
    await expandStackSection(page, 'agreements');
    const agreements = stackSection(page, 'agreements');
    await expect(agreements.locator('.click-stack__selector option')).toHaveCount(2);
    const size = await clickStack(page).evaluate(el => ({ width: el.clientWidth, scroll: el.scrollWidth }));
    expect(size.scroll).toBeLessThanOrEqual(size.width);
    await selectNativeOption(agreements.locator('.click-stack__selector'), { value: await agreementId(page, titles[1]) });
    await expect(agreements.locator('#agreement-panel-title')).toHaveText(titles[1]);
    const screenshot = testInfo.outputPath('phone-agreements-section.png');
    await clickStack(page).screenshot({ path: screenshot });
    await testInfo.attach('Phone Agreements section', { path: screenshot, contentType: 'image/png' });
    await expect(agreements.locator('#agreement-panel')).toBeVisible();
    await expect(agreements.getByRole('button', { name: 'Agreement details', exact: true })).toHaveCount(0);
    await expect(page.locator('#agreement-panel-title')).toHaveText(titles[1]);
    await agreements.locator('[data-page="agreement-decision"]').click();
    const lastProperty = agreements.locator('[data-agreement-properties-panel="decision"] > :last-child');
    await lastProperty.scrollIntoViewIfNeeded();
    await expect(lastProperty).toBeInViewport();
    const bottomScreenshot = testInfo.outputPath('phone-agreement-properties-bottom.png');
    await clickStack(page).screenshot({ path: bottomScreenshot });
    await testInfo.attach('Phone agreement properties scrolled', { path: bottomScreenshot, contentType: 'image/png' });
  });

  test('the pieces a road leaves of a parcel open as formed ground that a new design can start on', async ({ mockApi: page }) => {
    await openCity(page);
    // Across the test parcel, west to east, so it splits it: a rest left in one piece stays the parcel
    // under its own id (vocabulary "Remainder"); each part of a split one is named by its outline.
    const roadId = await drawCorridor(page, 'road', [[15.98185, 45.80025], [15.98255, 45.80025]]);
    await page.keyboard.press('Escape');
    // A live piece the road cut from a cadastral parcel (its id is not its cadastral parcel's) that
    // the road itself does not cover, and a point inside it.
    const piece = await page.evaluate(roadId => {
      const w = window as any;
      const road = w.proposalStorage.getProposal(roadId);
      const footprint = w.__planOrder.footprintOf(road);
      const pieces = w.LiveParcelFabric.queryBounds(w.turf.bbox(footprint).map((v: number, i: number) => v + (i < 2 ? -0.001 : 0.001)), {})
        .filter((f: any) => {
          const ids = (f.properties?.cadastreParcelIds || []).map(String);
          return ids.length > 0 && !ids.includes(String(w.LiveParcelFabric.featureId(f)));
        });
      // A point well inside the piece: on a grid over it, inside it, outside the road and every other
      // live piece, and as far from its edge as the grid allows (a click lands within a pixel of it).
      for (const feature of pieces) {
        const id = w.LiveParcelFabric.featureId(feature);
        const [west, south, east, north] = w.turf.bbox(feature);
        const edge = w.turf.polygonToLine(feature);
        let best: any = null;
        for (let i = 1; i < 20; i++) for (let j = 1; j < 20; j++) {
          const pt = [west + (east - west) * i / 20, south + (north - south) * j / 20];
          if (!w.turf.booleanPointInPolygon(pt, feature) || w.turf.booleanPointInPolygon(pt, footprint)) continue;
          const others = w.LiveParcelFabric.queryBounds([pt[0], pt[1], pt[0], pt[1]], { includeCorridors: true })
            .filter((other: any) => w.LiveParcelFabric.featureId(other) !== id && w.turf.booleanPointInPolygon(pt, other));
          if (others.length) continue;
          // The piece's rings as separate lines (a piece with holes or parts gives a multi-line).
          const lines = (edge.type === 'FeatureCollection' ? edge.features : [edge]).flatMap((line: any) => line.geometry.type === 'MultiLineString'
            ? line.geometry.coordinates.map((coords: any) => w.turf.lineString(coords)) : [line]);
          const distance = Math.min(...lines.map((line: any) => w.turf.pointToLineDistance(pt, line, { units: 'meters' })));
          if (!best || distance > best.distance) best = { id, lng: pt[0], lat: pt[1], distance };
        }
        if (best && best.distance > 2) return best;
      }
      return null;
    }, roadId);
    expect(piece, 'the road left at least one live piece beside it').not.toBeNull();
    await clickMapPoint(page, piece!.lng, piece!.lat);
    await expect(clickStack(page)).toBeVisible();
    const kinds = await sectionKinds(page);
    // No design is under the point: the road is listed above as a proposal on this ground, folded,
    // and the formed piece is what opens.
    expect(kinds).toEqual(['designs', 'formed', 'parcels']);
    await expect(stackSection(page, 'designs').locator('.click-stack__row')).toHaveAttribute('aria-expanded', 'false');
    // The cadastral parcel it was cut from is listed below it, as a record.
    const formed = stackSection(page, 'formed');
    await expect(formed.locator('.click-stack__row')).toHaveAttribute('aria-expanded', 'true');
    await expect(formed.locator('#parcel-info-panel')).toBeVisible();
    await parcelTab(page, 'propose-tab').click();
    await expect(formed.locator('.parcel-build-btn--park')).toBeVisible();
    await stackSection(page, 'parcels').locator('.click-stack__row').press('Enter');
    const parcel = stackSection(page, 'parcels');
    await parcel.locator('[data-page="relation-formed"]').press('Enter');
    const pieces = parcel.locator('.click-stack__chip[data-kind="formed"]');
    await expect(pieces).toHaveCount(3);
    const labels = await pieces.locator('.click-stack__chip-label').allTextContents();
    expect(new Set(labels.map(label => label.split(' · ')[0])).size).toBe(3);
    expect(labels.every(label => label.includes('m²'))).toBe(true);
    const road = pieces.filter({ hasText: 'Road' });
    await road.press('Enter');
    await expect(road).toHaveAttribute('aria-pressed', 'true');
  });
});
