import { test, expect } from '../helpers/fixtures';
import { openCity, openParcel, createSpace, publishOn, parcelTab, stackSection, PARCEL_ID } from '../helpers/runtime';
import { mockBuildingScene } from '../helpers/mocks/building-data';

// How record labels shorten an identifier (frontend/js/ui/record-label.js): whole up to 20
// characters, otherwise its first 12 and last 6.
const shortId = (id: string) => (id.length <= 20 ? id : `${id.slice(0, 12)}…${id.slice(-6)}`);

async function openDetails(page: any) {
  await page.route('**/parcel-ownership/oss-wfs/**', (route: any) => route.fulfill({ json: {
    contract: 'parcel-ownership/1',
    sourceId: 'oss-wfs',
    parcelId: PARCEL_ID,
    attribution: 'Državna geodetska uprava, OSS Uređena zemlja public parcel information (parcel-info).',
    observedAt: '2024',
    retrievedAt: '2026-02-28T12:21:16.412Z',
    owners: [
      { name: 'Example holder', shareText: '1/3', sharePercent: 33.3333, ownerType: 'private individual' },
      { name: 'Other holder', shareText: null, sharePercent: null, ownerType: 'private individual' },
    ],
  } }));
  await openCity(page);
  await openParcel(page);
  await parcelTab(page, 'info-tab').click();
  await expect(page.locator('#measurements-tab')).toBeVisible();
}

// In the click stack the parcel panel promotes its native tabs. A single parcel has no selected-
// parcels page, and the stack controls folding and closing instead of the panel's − and ×.
test.describe('Parcel info panel tabs @core', () => {
  test('a late design lookup preserves the open parcel tab and reads offers once per visit', async ({ mockApi: page }) => {
    let offers = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/property-offers?**', route => {
      offers++;
      return route.fulfill({ json: { propertyOffers: [], hasMore: false } });
    });
    await page.route('**/designs?parcel=**', async route => {
      await gate;
      await route.fulfill({ json: { designs: [], total: 0, hasMore: false, goals: {} } });
    });
    await openCity(page);
    await openParcel(page);
    await expect.poll(() => offers).toBe(1);
    const oldSection = await stackSection(page, 'parcels').elementHandle();
    release();
    await oldSection!.waitForElementState('hidden');
    await expect(page.locator('#measurements-tab')).toBeVisible();
    expect(offers).toBe(1);
    await openParcel(page);
    await expect.poll(() => offers).toBe(2);
  });

  for (const width of [1280, 350]) {
    test(`parcel Ownership pairs its actions and Measurements copies the full ID in both views at ${width}px`, async ({ mockApi: page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await mockBuildingScene(page);
      await page.route('**/property-offers?**', route => route.fulfill({ json: { propertyOffers: [] } }));
      await openDetails(page);

      const expectOwnershipGrid = async (host: ReturnType<typeof page.locator>) => {
        const owners = host.locator('.parcel-owner-section');
        const source = host.getByRole('combobox', { name: 'Ownership source' });
        await expect(source).toHaveValue('public');
        await expect(source.locator('option:checked')).toHaveText('DGU · OSS Uređena zemlja');
        const ownersHeading = owners.getByRole('heading', { name: 'Owners (2)' });
        await expect(ownersHeading).toBeVisible();
        const provenance = owners.locator('.parcel-owner-provenance');
        const publisher = provenance.locator('.parcel-owner-source');
        const date = provenance.getByText('Source observed · 2024');
        await expect(publisher).toHaveText('Državna geodetska uprava');
        await expect(date).toBeVisible();
        expect((await provenance.boundingBox())!.y).toBeGreaterThan((await source.boundingBox())!.y);
        expect((await provenance.boundingBox())!.y).toBeLessThan((await ownersHeading.boundingBox())!.y);
        if (width === 1280) expect((await publisher.boundingBox())!.y).toBeCloseTo((await date.boundingBox())!.y);
        expect(await provenance.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await expect(owners.locator('.owner-row')).toHaveText([/Example holder.*1\/3/s, /Other holder.*Share unavailable/s]);
        const headingOrder = await host.locator('.property-offer-panel h4:visible').allTextContents();
        expect(headingOrder.slice(0, 2)).toEqual(['Owners (2)', 'Offers on it']);
        const chooseLens = host.getByRole('button', { name: 'Edit lens', exact: true });
        await expect(chooseLens).toBeHidden();
        await source.selectOption('lens');
        await expect(owners).toBeHidden();
        await expect(chooseLens).toBeVisible();
        await expect(chooseLens.locator('.fa-glasses')).toBeVisible();
        const firstAction = host.getByRole('button', { name: 'Put up for sale', exact: true });
        expect((await chooseLens.boundingBox())!.width).toBeCloseTo((await firstAction.boundingBox())!.width, 0);
        await expect(host.getByRole('heading', { name: 'Offers on it' })).toBeVisible();
        await source.selectOption('public');
        await expect(owners).toBeVisible();
        const actions = host.locator('.property-offer-panel > .cb-actions--grid');
        const buttons = actions.getByRole('button');
        await expect(buttons).toHaveCount(4);
        const boxes = await buttons.evaluateAll(elements => elements.map(element => {
          const { x, y, width } = element.getBoundingClientRect();
          return { x, y, width };
        }));
        expect(boxes[0].y).toBeCloseTo(boxes[1].y);
        expect(boxes[2].y).toBeCloseTo(boxes[3].y);
        expect(boxes[2].y).toBeGreaterThan(boxes[0].y);
        expect(boxes[0].x).toBeCloseTo(boxes[2].x);
        expect(boxes[0].width).toBeCloseTo(boxes[1].width);
        expect(await actions.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

        const askDialog = page.getByRole('dialog', { name: 'Ask lens members to confirm you hold this' });
        await actions.getByRole('button', { name: 'Ask for attestation', exact: true }).press('Enter');
        await expect(askDialog).toBeVisible();
        await askDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        const makeDialog = page.getByRole('dialog', { name: 'State who holds this' });
        await actions.getByRole('button', { name: 'Make an attestation', exact: true }).press('Enter');
        await expect(makeDialog).toBeVisible();
        await makeDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      };
      const expectCopiesId = async (button: ReturnType<typeof page.locator>, key: string) => {
        await expect(button).toHaveText(PARCEL_ID);
        await page.evaluate(() => navigator.clipboard.writeText('clipboard check'));
        await button.press(key);
        await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(PARCEL_ID);
        await expect(button).toBeFocused();
      };

      const copyName = `Copy to clipboard: ${PARCEL_ID}`;
      const parcel = stackSection(page, 'parcels');
      await expect(parcel.locator('#info-content .parcel-owner-section')).toHaveCount(0);
      await expectCopiesId(parcel.getByRole('button', { name: copyName }), 'Space');
      await parcelTab(page, 'ownership-tab').press('Enter');
      await expectOwnershipGrid(parcel);

      await page.locator('#mode-3d-toggle').click();
      await expect(page.locator('#three-container canvas')).toBeVisible({ timeout: 20_000 });
      await expect.poll(() => page.evaluate(id => (window as any).showThreeModeParcel(id), PARCEL_ID)).toBe(true);
      const modelParcel = page.locator('#three-click-stack .click-stack__section[data-kind="parcels"]');
      await modelParcel.getByRole('tab', { name: 'Ownership' }).press('Enter');
      await expectOwnershipGrid(modelParcel);
      await modelParcel.getByRole('tab', { name: 'Measurements' }).press('Enter');
      await expect(modelParcel.locator('.parcel-owner-section')).toBeHidden();
      const copyInModel = modelParcel.getByRole('button', { name: copyName });
      await expectCopiesId(copyInModel, 'Enter');
      await page.evaluate(() => (window as any).ThreeClickStack.refresh());
      await expect(copyInModel).toBeFocused();
    });
  }

  test('Ownership opens the default lens editor and shows the saved lens when it closes', async ({ mockApi: page }, testInfo) => {
    await page.setViewportSize({ width: 350, height: 900 });
    await page.route('**/lenses/members', route => route.fulfill({ json: { members: [] } }));
    await page.route('**/property-offers?**', route => route.fulfill({ json: { propertyOffers: [] } }));
    await openDetails(page);
    await page.evaluate(() => {
      const runtime = window as any;
      runtime.PropertyOfferSolanaBridge = {
        ...runtime.PropertyOfferSolanaBridge,
        lensView: async (members: string[]) => ({ views: members.map(member => ({ member, holder: null })) }),
      };
    });
    await parcelTab(page, 'ownership-tab').press('Enter');
    const ownership = stackSection(page, 'parcels');
    await ownership.getByRole('combobox', { name: 'Ownership source' }).selectOption('lens');
    const choose = ownership.getByRole('button', { name: 'Edit lens', exact: true });
    const editor = page.getByRole('dialog', { name: 'The lens through which I see the world' });
    const pattern = choose.locator('.lens-edit-icon img');
    await expect(pattern).toBeHidden();

    await choose.press('Enter');
    await expect(editor).toBeVisible();
    await editor.getByRole('button', { name: 'Done' }).press('Enter');
    await expect(choose).toBeFocused();

    await choose.press('Enter');
    const member = '3WsVS6LkLo4ySLaLvxKdwuD37fcCjE2Yu9fVh1nMfxbg';
    await editor.getByRole('textbox', { name: 'Paste a key' }).fill(member);
    await editor.getByRole('button', { name: 'Add', exact: true }).press('Enter');
    await editor.getByRole('button', { name: 'Done' }).press('Enter');
    await expect(editor).toBeHidden();
    await expect(choose).toBeFocused();
    await expect(ownership.getByText('None of your lens members states who holds this.')).toBeVisible();
    await expect(pattern).toBeVisible();
    const image = await page.evaluate(key => (window as any).getLensPatternDataUrl([key]), member);
    await expect(pattern).toHaveAttribute('src', image);
    await choose.screenshot({ path: testInfo.outputPath('edit-lens-ownership.png') });

    await page.reload();
    await expect.poll(() => page.evaluate(() => (window as any).LensPicker?.getEntries().map((entry: any) => entry.address)))
      .toEqual([member]);
  });

  test('the parcel copy link opens its selected tab and reload keeps the updated tab', async ({ mockApi: page }) => {
    await page.setViewportSize({ width: 350, height: 900 });
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await openDetails(page);
    await parcelTab(page, 'ownership-tab').press('Enter');
    await stackSection(page, 'parcels').locator('.click-stack__copy-link').press('Enter');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('parcelTab=ownership');
    const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()));
    expect(copied.searchParams.get('parcel')).toBe(PARCEL_ID);
    expect(copied.searchParams.get('parcelTab')).toBe('ownership');

    await page.goto(copied.href, { waitUntil: 'domcontentloaded' });
    await expect(parcelTab(page, 'ownership-tab')).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Owners (2)' })).toBeVisible();
    await parcelTab(page, 'info-tab').press('Enter');
    expect(new URL(page.url()).searchParams.get('parcelTab')).toBe('measurements');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(parcelTab(page, 'info-tab')).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
  });

  test('Info tab ends with the collapsed History section', async ({ mockApi: page }) => {
    await openDetails(page);
    await expect(page.locator('#measurements-tab')).toBeVisible();
    for (const id of ['propose-tab', 'proposals-tab', 'tools-tab']) await expect(page.locator(`#${id}`)).toBeHidden();
    const history = page.locator(`#parcel-history-section details[data-parcel-history="${PARCEL_ID}"]`);
    await expect(history).toBeVisible();
    await expect(history).not.toHaveAttribute('open', '');
  });

  test('the stack promotes Actions, Info, Designs and Tools; its row folds and closes the panel', async ({ mockApi: page }) => {
    await openDetails(page);
    const panel = page.locator('#parcel-info-panel');
    for (const id of ['propose-tab', 'info-tab', 'proposals-tab', 'tools-tab']) await expect(parcelTab(page, id)).toBeVisible();
    await expect(panel.locator('[data-parcel-tab-id="selected-parcels-tab"]')).toBeHidden();
    await expect(panel.locator('#parcel-info-minimize')).toBeHidden();
    await expect(panel.locator('.panel-header .close-button')).toBeHidden();
    // The section's row folds the parcel; Escape closes the spot.
    await stackSection(page, 'parcels').locator('.click-stack__row').click();
    await expect(panel).toBeHidden();
    await expect(page.locator('#click-stack')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#click-stack')).toBeHidden();
  });

  test('Design holds the palette', async ({ mockApi: page }) => {
    await openDetails(page);
    await parcelTab(page, 'propose-tab').click();
    await expect(page.locator('#propose-tab')).toBeVisible();
    // 13 tools: 8 design tiles; transport Road, Road in parcel, Track, Road station, Track station.
    // Ownership has its own tab (js/parcels/ui/ownership-tab.js).
    await expect(page.locator('#propose-content .parcel-build-btn')).toHaveCount(13);
    await expect(page.locator('#propose-content .parcel-ownership-btn')).toHaveCount(0);
  });

  test('a parcel with no proposals keeps an empty Designs tab', async ({ mockApi: page }) => {
    await openDetails(page);
    await parcelTab(page, 'proposals-tab').click();
    await expect(page.locator('#proposals-content')).toContainText('No designs');
    await page.locator('.parcel-proposals-empty-btn').click();
    await expect(parcelTab(page, 'propose-tab')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.parcel-build-btn--park')).toBeVisible();
  });

  test('the native Designs tab keeps type, author and status when a proposal is on open ground', async ({ mockApi: page }) => {
    await openCity(page);
    const parkId = await createSpace(page, 'park');
    // Off the map the park stays stored and declared on the parcel, whose own layer returns.
    await page.evaluate(id => (window as any).removeProposalFromMap(id), parkId);
    await expect.poll(() => page.evaluate(id => !!(window as any).ParcelPresenter.getLayer(id), PARCEL_ID)).toBe(true);
    await expect.poll(() => page.evaluate(id => !(window as any).isProposalApplied((window as any).getProposalByIdOrHash(id)), parkId)).toBe(true);
    await page.evaluate(() => (window as any).hideProposalDetailsPanel?.(true));
    await openParcel(page);
    await parcelTab(page, 'proposals-tab').click();
    const designs = page.locator('#proposals-content');
    const row = designs.locator(`article[data-proposal-id="${parkId}"]`);
    await expect(row).toContainText('Park');
    await expect(row.locator('.proposal-author-value')).toBeVisible();
    await expect(row.locator('.proposal-item-badges')).toBeVisible();
    await expect(row.locator('.proposal-item-channel, .proposal-item-takes')).toHaveCount(0);
    await expect(designs.locator('.parcel-dossier-remainder')).toHaveCount(0);
    await expect(row.locator('.record-id')).toHaveText(shortId(parkId));
    await expect(row.locator('.record-id')).toHaveAttribute('title', parkId);
    await expect(row.locator('.proposal-item-open')).toHaveAccessibleName(new RegExp(`Open .*${shortId(parkId)}$`));
    await row.getByRole('button', { name: /Open Park/i }).click();
    await expect(page.locator('#proposal-details-panel')).toBeVisible();
  });

  test('a published proposal on the parcel is listed without being in this browser, and opening it imports it', async ({ mockApi: page }) => {
    const publishedCid = await publishOn(page, PARCEL_ID);
    await openDetails(page);
    await parcelTab(page, 'proposals-tab').click();
    const designs = page.locator('#proposals-content');
    const row = designs.locator(`[data-server-id="${publishedCid}"]`);
    await expect(row).toContainText('Published park');
    await expect(row.locator('.record-id')).toHaveText(shortId(publishedCid));
    await expect(row.locator('.record-id')).toHaveAttribute('title', publishedCid);
    await expect(row.locator('.proposal-item-open')).toHaveAccessibleName(new RegExp(`Open Published park · ${shortId(publishedCid)}$`));
    expect(await page.evaluate(() => (window as any).proposalStorage.getAllProposals().length)).toBe(0);
    await row.getByRole('button', { name: 'Open Published park' }).click();
    await expect(page.locator('#proposal-details-panel')).toContainText('Published park');
    await expect.poll(() => page.evaluate(cid => (window as any).proposalStorage.getAllProposals()
      .some((p: any) => p.published?.cid === cid), publishedCid)).toBe(true);
  });

  // Parcel anchors are ownerless (soulbound), so the Tools tab offers "Mint anchor" and no Claim.
  test('the Tools icon tab shows the anchor status and "Mint anchor", and no Claim', async ({ mockApi: page }) => {
    await openDetails(page);
    await parcelTab(page, 'tools-tab').click();
    const tools = page.locator('#tools-tab');
    await expect(tools).toBeVisible();
    // Every status names the anchor (not checked, checking, minted, none, couldn't check): the mock
    // serves no local EVM RPC, so the check here ends in "Couldn't check the anchor on localhost".
    await expect(page.locator('#parcelMintStatus')).toContainText(/anchor/i);
    await expect(page.locator('#mintAndClaimButton')).toHaveText('Mint anchor');
    await expect(page.locator('#mintAndClaimButton')).toBeDisabled();
    await expect(page.locator('#mintAndClaimButton')).toHaveClass(/\bbtn-primary\b/);
    await expect(page.locator('#claimButton')).toHaveCount(0);
    await expect(tools.getByRole('button', { name: /claim/i })).toHaveCount(0);
  });

  test('switching back restores Info content', async ({ mockApi: page }) => {
    await openDetails(page);
    await parcelTab(page, 'propose-tab').click();
    await expect(page.locator('#propose-tab')).toBeVisible();
    await parcelTab(page, 'info-tab').click();
    await expect(page.locator('#measurements-tab')).toBeVisible();
    await expect(page.locator('#info-content')).toBeVisible();
  });

  test('manual selection mode remains available above the tabs', async ({ mockApi: page }) => {
    await openDetails(page);
    await expect(page.locator('#parcel-manual-selection')).toHaveAttribute('aria-pressed', 'false');
  });
});
