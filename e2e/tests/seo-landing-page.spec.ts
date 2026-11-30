import { test, expect } from '../helpers/fixtures';

test.use({ seedCity: 'zagreb' });

test.describe('Public urban-planning landing page @core', () => {
  test('explains the product and opens the live map', async ({ mockApi: page }) => {
    await page.goto('/urban-planning.html');

    await expect(page).toHaveTitle('Free urban planning software for real parcels · Consensus Builder');
    await expect(page.getByRole('heading', { level: 1, name: 'Consensus Builder: free urban planning software' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'A focused map tool for participatory planning' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(/ArcGIS|Esri/i);
    await expect(page.locator('main')).toContainText('community zoning and development designs');
    await expect(page.locator('main')).toContainText('does not create an adopted zoning plan');
    // Link labels follow the shared destination names of a3e10dfa1 (User guide, Open the map).
    await expect(page.getByRole('link', { name: 'step-by-step guide', exact: true })).toHaveAttribute('href', '/how-to-use.html');
    const mapLinks = page.getByRole('link', { name: 'Open the map', exact: true });
    await expect(mapLinks).toHaveCount(2);
    const heroImage = page.locator('main header.intro-with-visual > img');
    await expect.poll(() => heroImage.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    let imageBox = await heroImage.boundingBox();
    expect(imageBox).toBeTruthy();
    expect(imageBox!.width / imageBox!.height).toBeCloseTo(2, 1);

    await page.screenshot({ path: '/private/tmp/urban-planning-desktop.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('heading', { level: 1, name: 'Consensus Builder: free urban planning software' })).toBeVisible();
    imageBox = await heroImage.boundingBox();
    expect(imageBox).toBeTruthy();
    expect(imageBox!.width / imageBox!.height).toBeCloseTo(2, 1);
    await page.getByRole('link', { name: 'Community planning' }).click();
    await expect(page.getByRole('heading', { name: 'Community zoning designs on real ground' })).toBeInViewport();
    const lastMapLink = mapLinks.last();
    await lastMapLink.scrollIntoViewIfNeeded();
    await expect(lastMapLink).toBeInViewport();
    await page.screenshot({ path: '/private/tmp/urban-planning-mobile.png', fullPage: true });
    await page.setViewportSize({ width: 1280, height: 900 });

    await mapLinks.first().click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('#map')).toBeVisible();
    await page.locator('#settings-button').click();
    await expect(page.locator('#settings-sheet')).toBeVisible();
    await expect(page.locator('.settings-brand-title')).toHaveText('Consensus Builder');
  });
});
