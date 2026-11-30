import { test, expect } from '../helpers/fixtures';
import { openCity } from '../helpers/runtime';
import { afterFrames } from '../helpers/app';
import { followLink } from '../helpers/links';

for (const width of [1280, 390, 320]) {
  test(`settings keeps its brand and build visible while Advanced scrolls at ${width}px`, async ({ mockApi: page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 }); await openCity(page);
    await page.locator('#settings-button').click();
    const panel = page.locator('#settings-sheet'), body = panel.locator(':scope > .settings-content');
    await expect(panel).toBeVisible();
    expect(await body.locator(':scope > [data-section]').evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.section)))
      .toEqual(['appearance', 'language', 'read-source', 'assumptions', 'help', 'advanced']);
    // 26a83da58 moved the language picker from the Profile dialog to Settings, under Appearance.
    await expect(panel.locator('#settings-language-picker').getByRole('button').first()).toBeVisible();
    await expect(body.locator('details')).toHaveCount(1);
    const advanced = body.locator('details'); await expect(advanced).toHaveJSProperty('open', false);
    await body.evaluate(el => { el.scrollTop = 0; });
    await expect(panel.locator('#theme-choice-system')).toBeVisible();
    await expect(panel.locator('#economic-source-settings-button')).toBeVisible();
    const brand = panel.locator('.settings-brand');
    const rowBoxes = await brand.locator(':scope > *').evaluateAll(nodes => nodes.map(n => {
      const r = n.getBoundingClientRect(); return { middle: r.y + r.height / 2, right: r.right };
    }));
    expect(Math.max(...rowBoxes.map(b => b.middle)) - Math.min(...rowBoxes.map(b => b.middle))).toBeLessThan(2);
    expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    const footer = panel.locator('.settings-footer'); await expect(footer).toBeVisible();
    await afterFrames(page);
    const footerBefore = await footer.boundingBox(), brandBefore = await brand.boundingBox();
    await page.screenshot({ path: testInfo.outputPath('overview.png') });
    await advanced.locator('> summary').click();
    await panel.locator('#wipeLocalDataButton').scrollIntoViewIfNeeded();
    await expect(panel.locator('#wipeLocalDataButton')).toHaveText('Reset browser data');
    await expect(panel.locator('.settings-reset')).toContainText('designs, plans, agreements');
    expect(await footer.boundingBox()).toEqual(footerBefore);
    expect(await brand.boundingBox()).toEqual(brandBefore);
    await expect(panel.locator('#app-update-check')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('advanced-scrolled.png') });
    await page.keyboard.press('Escape'); await page.locator('#settings-button').click();
    await expect(advanced).toHaveJSProperty('open', false);
    await advanced.locator('> summary').click();
    await expect(panel.locator('#debugModeCheckbox')).toBeEnabled();
    await expect(panel.locator('#wipeLocalDataButton')).toBeEnabled();
    await expect(panel.locator('#run-simulation-button')).toBeEnabled();
    await advanced.locator('> summary').click();
    for (const kind of ['credits', 'contact', 'about']) {
      await panel.locator(`[data-settings-reference="${kind}"]`).click();
      const dialog = page.locator('.settings-reference-dialog'); await expect(dialog).toBeVisible();
      if (kind === 'credits') {
        await expect(dialog.locator('#map-credits-details')).toContainText('Leaflet');
        await expect(page.locator('#map-credits-details')).toHaveCount(1);
      }
      await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
      await expect(panel).toBeVisible();
    }
    await panel.locator('#economic-source-settings-button').click();
    await expect(page.locator('#economic-source-settings')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toBeVisible();
  });
}

// Settings → Read published records from: Our server, Chain or Both (js/chain/read-source.js), kept in this browser.
test('Read published records from switches between our server, the chain and both, and keeps the choice', async ({ mockApi: page }) => {
  await openCity(page);
  await page.locator('#settings-button').click();
  const section = page.locator('#settings-sheet [data-section="read-source"]');
  const note = section.locator('#read-source-note');
  const choices = { server: section.locator('#read-source-server'), chain: section.locator('#read-source-chain'), both: section.locator('#read-source-both') };
  const pressed = async () => Object.fromEntries(await Promise.all(Object.entries(choices)
    .map(async ([name, button]) => [name, await button.getAttribute('aria-pressed')])));
  const kept = () => page.evaluate(() => localStorage.getItem('cb.readFrom'));
  await expect.poll(pressed).toEqual({ server: 'true', chain: 'false', both: 'false' });
  await expect(note).toContainText('come from our server’s index');

  await choices.chain.click();
  await expect.poll(pressed).toEqual({ server: 'false', chain: 'true', both: 'false' });
  await expect(note).toContainText('listed from the agreement program on Solana');
  await expect.poll(() => page.evaluate(() => (window as any).ReadSource.get())).toBe('chain');
  await expect.poll(kept).toBe('chain');

  await choices.both.click();
  await expect.poll(pressed).toEqual({ server: 'false', chain: 'false', both: 'true' });
  await expect(note).toContainText('Both are read');
  await expect.poll(kept).toBe('both');

  // The choice survives a reload, and Our server takes it back.
  await page.reload();
  await page.locator('#settings-button').click();
  await expect.poll(pressed).toEqual({ server: 'false', chain: 'false', both: 'true' });
  await choices.server.click();
  await expect.poll(pressed).toEqual({ server: 'true', chain: 'false', both: 'false' });
  await expect(note).toContainText('come from our server’s index');
  await expect.poll(kept).toBe('server');
});

// Settings → Contact and About link to the project's channels, its pages on this site and the roadmap.
test('the Contact and About links open the channels and the project pages', async ({ mockApi: page }) => {
  const openReference = async (kind: string) => {
    if (!await page.locator('#settings-sheet').isVisible()) await page.locator('#settings-button').click();
    await page.locator(`[data-settings-reference="${kind}"]`).click();
    const dialog = page.locator('.settings-reference-dialog');
    await expect(dialog).toBeVisible();
    return dialog;
  };
  await openCity(page);
  let dialog = await openReference('contact');
  await followLink(page, dialog.getByRole('link', { name: 'https://t.me/urbangametheory' }), 'https://t.me/urbangametheory');
  await followLink(page, dialog.getByRole('link', { name: '@UrbanGameTheory' }), 'https://x.com/UrbanGameTheory');
  await page.keyboard.press('Escape');
  dialog = await openReference('about');
  await followLink(page, dialog.getByRole('link', { name: 'the roadmap' }), url => url.pathname === '/roadmap.html');
  // The other three replace the app with a page of this site.
  for (const [name, path] of [['open city planning workflow', '/urban-planning.html'], ['live hackathon demo', '/hackathon-demo.html'], ['pitch deck', '/deck.html']]) {
    if (!page.url().includes('city=')) await openCity(page);
    dialog = await openReference('about');
    await followLink(page, dialog.getByRole('link', { name }), url => url.pathname === path);
  }
});

// The model view's ground cover is credited under Settings → Sources & software, never on the map
// (ui/map-credits.js reads three-mode.js's __threeModeGroundCredit while the model view shows a cover).
test('Sources & software credits the 3D ground while the model view shows it', async ({ mockApi: page }) => {
  await openCity(page);
  await page.evaluate(() => {
    (window as any).__threeModeGroundCredit = () => '© <a href="https://esa-worldcover.org/">ESA WorldCover project 2021</a> / '
      + 'Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium';
  });
  await page.locator('#settings-button').click();
  await page.locator('[data-settings-reference="credits"]').click();
  const details = page.locator('.settings-reference-dialog #map-credits-details');
  const title = details.locator('dt', { hasText: '3D ground' });
  await expect(title).toHaveCount(1);
  const credit = title.locator('xpath=following-sibling::dd[1]');
  await expect(credit).toContainText('processed by ESA WorldCover consortium');
  await expect(credit.getByRole('link', { name: 'ESA WorldCover project 2021' })).toHaveAttribute('href', 'https://esa-worldcover.org/');
  await expect(page.locator('.map-credits-control')).not.toContainText('WorldCover');
});
