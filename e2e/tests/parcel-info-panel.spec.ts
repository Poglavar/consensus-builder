import { test, expect } from '../helpers/fixtures';
import { openCity, openParcel, clickMapPoint, createSpace, parcelTab, PARCEL_ID, closeParcel } from '../helpers/runtime';

// Ownership shows the public parcel-ownership/1 record of the clicked parcel (b2dfe6f0b), not the
// owners embedded in the parcel feature, so each parcel answers with its own holder here.
const PUBLIC_OWNERS: Record<string, { name: string; ownerType: string }> = {
  [PARCEL_ID]: { name: 'Privatni vlasnik', ownerType: 'private individual' },
  'HR-335754-1235': { name: 'REPUBLIKA HRVATSKA', ownerType: 'government' },
};
async function mockPublicOwners(page: any) {
  await page.route('**/parcel-ownership/oss-wfs/**', (route: any) => {
    const parcelId = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop()!);
    const owner = PUBLIC_OWNERS[parcelId];
    if (!owner) return route.fulfill({ status: 404, json: { error: 'not found' } });
    return route.fulfill({ json: { contract: 'parcel-ownership/1', sourceId: 'oss-wfs', parcelId, observedAt: '2024',
      owners: [{ ...owner, shareText: '1/1', sharePercent: 100 }] } });
  });
}

test.describe('Parcel inspector @core', () => {
  test('a map click exposes cadastral identity, area and private ownership', async ({ mockApi: page }) => {
    await mockPublicOwners(page);
    await openCity(page);
    await page.evaluate(() => (window as any).i18n.setLanguage('en'));
    await expect(page.locator('#parcel-info-panel')).toBeHidden();
    await openParcel(page);
    await expect(page.locator('#parcel-info-title')).toContainText(PARCEL_ID);
    await expect(page.locator('#parcel-info-title')).toContainText('Source parcel');
    await expect(page.locator('#info-content')).toContainText('m²');
    // Owner shares are in the Ownership tab since 5c83085d1, not in Measurements.
    const owners = page.locator('#ownership-content .parcel-owner-section');
    await parcelTab(page, 'ownership-tab').click();
    await expect(owners.locator('.owner-row')).toHaveText(/Privatni vlasnik.*1\/1/s);
    await expect(owners.getByRole('heading', { name: 'Owners (1)' })).toBeVisible();
    await expect(owners.locator('.parcel-ownership-type-label')).toHaveText('Individual');
    await closeParcel(page);
    await expect(page.locator('#parcel-info-panel')).toBeHidden();
    await page.evaluate(() => (window as any).i18n.setLanguage('hr'));
    await openParcel(page);
    await expect(page.locator('#parcel-info-panel')).toBeVisible();
    await parcelTab(page, 'ownership-tab').click();
    await expect(owners.getByRole('heading', { name: 'Vlasnici (1)' })).toBeVisible();
    await expect(owners.locator('.parcel-ownership-type-label')).toHaveText('Pojedinac');
    await expect(owners).not.toContainText('Individual');
    expect(await page.evaluate(() => (window as any).currentParcel.id)).toBe(PARCEL_ID);
    // Desktop: no blank phone drag handle above the panel, and the map credit stays on the bottom
    // line under the shell's button row instead of being lifted behind the panel.
    await expect(page.locator('#parcel-info-panel .mobile-dock-sheet-handle')).toBeHidden();
    // The provider credit is MapCredits' control since adf27515 (it replaced Leaflet's attribution).
    const creditsControl = page.locator('.map-credits-control');
    const panelControl = page.locator('#parcel-info-panel');
    await expect(creditsControl).toBeVisible();
    await expect(panelControl).toBeVisible();
    const credit = await creditsControl.boundingBox();
    const panel = await panelControl.boundingBox();
    const bottomRow = await page.locator('#map-shell-bottom-right').boundingBox();
    const viewport = page.viewportSize();
    expect(viewport).not.toBeNull();
    expect(credit!.x).toBeGreaterThanOrEqual(0);
    expect(credit!.y).toBeGreaterThanOrEqual(0);
    expect(credit!.x + credit!.width).toBeLessThanOrEqual(viewport!.width);
    expect(credit!.y + credit!.height).toBeLessThanOrEqual(viewport!.height);
    expect(panel!.x).toBeGreaterThanOrEqual(0);
    expect(panel!.y).toBeGreaterThanOrEqual(0);
    expect(panel!.x + panel!.width).toBeLessThanOrEqual(viewport!.width);
    expect(panel!.y + panel!.height).toBeLessThanOrEqual(viewport!.height);
    // The desktop inspector is docked on the right and attribution stays at bottom-left. Either
    // axis can provide clearance; requiring the credit below the panel rejects this valid layout.
    const separatedHorizontally = credit!.x + credit!.width <= panel!.x || panel!.x + panel!.width <= credit!.x;
    const separatedVertically = credit!.y + credit!.height <= panel!.y || panel!.y + panel!.height <= credit!.y;
    expect(separatedHorizontally || separatedVertically).toBe(true);
    // The map credit and floating action row now share the bottom band and remain separate
    // horizontally; requiring one to sit above the other rejects the current dock layout.
    const separatedFromBottomRowHorizontally = credit!.x + credit!.width <= bottomRow!.x
      || bottomRow!.x + bottomRow!.width <= credit!.x;
    const separatedFromBottomRowVertically = credit!.y + credit!.height <= bottomRow!.y
      || bottomRow!.y + bottomRow!.height <= credit!.y;
    expect(separatedFromBottomRowHorizontally || separatedFromBottomRowVertically).toBe(true);
  });
  // The click stack names formed ground in its non-expanding Formed section; its own inspector opens
  // through the parcel commands' Details runner (ParcelMenu.runAction), the palette's path.
  test('formed ground keeps its own identity in the inspector', async ({ mockApi: page }) => {
    await openCity(page);
    await page.evaluate(() => (window as any).i18n.setLanguage('en'));
    const proposalId = await createSpace(page, 'park');
    const pieceId = await page.evaluate(proposalId => {
      const w = window as any;
      const feature = w.LiveParcelFabric.producedBy(proposalId)[0];
      if (!feature) throw new Error('Applied park produced no ground piece');
      w.hideProposalDetailsPanel();
      w.ParcelMenu.runAction('details', w.ParcelMenu.factsFor(feature.properties.parcelId, feature));
      return feature.properties.parcelId;
    }, proposalId);
    await expect(page.locator('#parcel-info-title')).toHaveText(`Formed ground piece ${pieceId}`);
    await expect(page.locator('#info-content [role="note"]')).toHaveText('Ground formed by the applied design.');
    await expect(page.locator('#parcel-info-title .parcel-title-id')).toHaveAttribute('aria-label', `Copy to clipboard: ${pieceId}`);
  });
  test('government ownership follows the clicked parcel', async ({ mockApi: page }) => {
    await mockPublicOwners(page);
    await openCity(page);
    await openParcel(page, 'info', 'HR-335754-1235');
    await parcelTab(page, 'ownership-tab').click();
    const owners = page.locator('#ownership-content .parcel-owner-section');
    await expect(owners.locator('.owner-row')).toContainText('REPUBLIKA HRVATSKA');
    await expect(owners.locator('.parcel-ownership-type-label')).toHaveText('Government');
    await expect(page.locator('#parcel-info-title')).toContainText('1235');
  });
  test('Actions opens the palette and Parcel Builder is in Tools; close dismisses the inspector', async ({ mockApi: page }) => {
    await openCity(page);
    await openParcel(page);
    await parcelTab(page, 'propose-tab').click();
    await expect(page.locator('#propose-content .parcel-build-palette')).toBeVisible();
    // 13 tools: 8 design tiles; transport Road, Road in parcel, Track, Road station, Track station.
    // Ownership has its own tab (js/parcels/ui/ownership-tab.js).
    await expect(page.locator('.parcel-build-btn')).toHaveCount(13);
    await expect(page.locator('#propose-tab #parcelBuilderButton')).toHaveCount(0);
    await parcelTab(page, 'tools-tab').click();
    await expect(page.locator('#tools-tab #parcelBuilderButton')).toBeVisible();
    await expect(page.locator('#tools-tab #parcelBuilderButton')).toBeEnabled();
    await closeParcel(page);
    await expect(page.locator('#parcel-info-panel')).toBeHidden();
  });
});
