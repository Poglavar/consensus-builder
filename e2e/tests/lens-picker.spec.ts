import { test, expect } from '../helpers/fixtures';
import { openCity, openParcel, PARCEL_ID } from '../helpers/runtime';
import { connectWalletByConnectorId, injectMockSolanaWallet, injectMockEvmWallet } from '../helpers/blockchain';
import { followLink } from '../helpers/links';

const WALLET = '7xKXtg2CWYcy6EH8d9xvPht4JyhV46Lxgq6vN6hS9wZT';
const MEMBER = '3WsVS6LkLo4ySLaLvxKdwuD37fcCjE2Yu9fVh1nMfxbg';
const PASTED_MEMBER = '11111111111111111111111111111111';

async function establishLocalProfile(page: import('@playwright/test').Page): Promise<void> {
  await page.locator('#username-display').click();
  await expect(page.locator('#welcome-modal')).toBeVisible();
  await page.locator('#username-input').fill('Parcel Lens Owner');
  await page.locator('#welcome-submit-btn').click();
  await expect(page.locator('#welcome-modal')).toBeHidden();
}

// The Lens settings (js/lens.js for EVM, js/lens-picker.js on the Solana path): the app's trusted
// lens members, chosen from the directory or pasted.
test.describe('Lens settings @features', () => {
  test('the EVM lens adds and removes trusted addresses, opens both address links, and profile language buttons change app language', async ({ mockApi: page }) => {
    await injectMockEvmWallet(page, { chainIdHex: '0xaa36a7' });
    await openCity(page);
    await establishLocalProfile(page);
    await connectWalletByConnectorId(page, 'metamask');
    await page.locator('#username-display').click();
    const profile = page.locator('.agent-dialog-modal');
    await expect(profile).toBeVisible();
    const viewport = page.viewportSize()!;
    for (const size of [viewport, { width: 375, height: 812 }]) {
      await page.setViewportSize(size);
      const avatar = await profile.locator('.agent-avatar-large').boundingBox();
      const button = await profile.locator('.lens-pattern-button').boundingBox();
      expect(Math.abs(avatar!.width - button!.width)).toBeLessThan(1);
      expect(Math.abs(avatar!.x - button!.x)).toBeLessThan(1);
    }
    await page.setViewportSize(viewport);
    // The profile's language row is one cb-segmented picker (no toggle): exactly the chosen one is pressed.
    // Options carry the full locale; the app language is its language part.
    for (const locale of ['es-ES', 'sr-Latn-RS', 'hr-HR', 'en-GB']) {
      await profile.locator(`[data-language="${locale}"]`).click();
      await expect.poll(() => page.evaluate(() => (window as any).i18n.getLanguage())).toBe(locale.split('-')[0]);
      await expect(profile.locator('[data-language][aria-pressed="true"]')).toHaveAttribute('data-language', locale);
    }
    await profile.locator('[data-lens-pattern]').click();
    const lens = page.locator('.lens-modal-overlay');
    await expect(lens).toBeVisible();
    const initialRows = await lens.locator('.lens-address-input').count();
    await lens.locator('#lens-add-btn').click();
    await expect(lens.locator('.lens-address-input')).toHaveCount(initialRows + 1);
    const address = '0x1111111111111111111111111111111111111111';
    await lens.locator('.lens-address-input').last().fill(address);
    await lens.locator('.lens-name-input').last().fill('Test lens member');
    await expect.poll(() => page.evaluate(() => (window as any).getLensEntries().at(-1))).toMatchObject({ address, name: 'Test lens member' });

    const etherscanUrl = `https://sepolia.etherscan.io/address/${address}`;
    const newEntry = lens.locator('.lens-row').nth(initialRows);
    const links = newEntry.locator('.lens-inline-actions a.cb-link--external[target="_blank"]');
    const etherscan = links.nth(0);
    const attestify = links.nth(1);
    await expect(etherscan).toHaveAttribute('href', etherscanUrl);
    // Tokenizario's live site has wallet pages for Solana devnet keys only: an EVM address gets an
    // inert link, never one that leads nowhere.
    await expect(attestify).toHaveClass(/lens-link--disabled/);
    expect(await attestify.getAttribute('href')).toBeNull();
    await page.context().route('https://sepolia.etherscan.io/address/**', route => route.fulfill({
      status: 200, contentType: 'text/html', body: '<title>Etherscan navigation boundary</title>',
    }));
    await page.context().route('https://tokenizario.app/address/**', route => route.fulfill({
      status: 200, contentType: 'text/html', body: '<title>Tokenizario navigation boundary</title>',
    }));

    const etherscanPopup = page.waitForEvent('popup').then(async popup => {
      await expect(popup).toHaveURL(etherscanUrl);
      expect(new URL(popup.url()).hostname).toBe('sepolia.etherscan.io');
      expect(new URL(popup.url()).pathname).toBe(`/address/${address}`);
      await popup.close();
    });
    await Promise.all([etherscanPopup, etherscan.click()]);
    // A Solana key links to its wallet page on the live site, on the devnet the site serves.
    const solanaKey = 'G4R6RCCcQHN9fLoExvTBBfhbw8BgvTEqhJezG3A1HvEg';
    const tokenizarioUrl = `https://tokenizario.app/address/${solanaKey}?chain=devnet`;
    await lens.locator('.lens-address-input').last().fill(solanaKey);
    await expect(attestify).toHaveAttribute('href', tokenizarioUrl);
    await expect(attestify).not.toHaveClass(/lens-link--disabled/);
    const attestifyPopup = page.waitForEvent('popup').then(async popup => {
      await expect(popup).toHaveURL(tokenizarioUrl);
      expect(new URL(popup.url()).hostname).toBe('tokenizario.app');
      expect(new URL(popup.url()).pathname).toBe(`/address/${solanaKey}`);
      await popup.close();
    });
    await Promise.all([attestifyPopup, attestify.click()]);

    await lens.locator('.lens-remove-btn').last().click();
    await expect(lens.locator('.lens-address-input')).toHaveCount(initialRows);
    await expect.poll(() => page.evaluate(key => (window as any).getLensEntries().some((entry: any) => entry.address === key), solanaKey)).toBe(false);
    await lens.locator('.lens-close-btn').click();
    await expect(lens).toHaveCount(0);
    await expect(profile).toBeVisible();
  });

  test('selects directory members, adds and removes a pasted key, and filters parcel coverage', async ({ mockApi: page }) => {
    await page.route('**/lenses/members', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ members: [{ key: MEMBER, name: 'Parcel Lens', kind: 'owner-consent', serviceUrl: 'https://lens-picker-e2e.invalid' }] }),
    }));
    // The register (parcel-ownership/1) names owners only; the owner's wallet comes from the
    // single-owner chain-address hook the parcel panel consults.
    await page.addInitScript(wallet => { (window as any).fetchParcelNftOwnerAddress = async () => wallet; }, WALLET);
    await page.route('**/parcel-ownership/**', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ contract: 'parcel-ownership/1', owners: [{ name: 'Fixture private owner', shareText: '1/1', sharePercent: 100, ownerType: 'private individual' }] }),
    }));
    await page.route('https://lens-picker-e2e.invalid/lens/attestations**', async route => {
      const url = new URL(route.request().url());
      const attestations = [{
        address: '8opHzTAnfzRpPEx21XtnrVTX28YQuCpAjcn1PczScKh',
        kind: 'ownership', authority: MEMBER,
        parcelUid: url.searchParams.get('parcelUid'), owner: url.searchParams.get('owner'), expiry: 0,
      }];
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ attestations }) });
    });

    await injectMockSolanaWallet(page, { publicKey: WALLET, providerName: 'phantom' });
    await openCity(page);
    await establishLocalProfile(page);
    await connectWalletByConnectorId(page, 'solana-phantom');
    await openParcel(page, 'info');
    await page.locator('#username-display').click();
    const agent = page.locator('.agent-dialog-modal');
    await expect(agent).toBeVisible();
    await agent.locator('[data-lens-pattern]').click();
    const lens = page.locator('.lens-modal-overlay');
    await expect(lens).toBeVisible();
    const card = lens.locator(`[data-lens-member-card="${MEMBER}"]`);
    const member = card.getByRole('checkbox', { name: 'Parcel Lens' });
    await expect(member).toBeVisible();
    const statements = card.getByRole('link', { name: 'See issued statements' });
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(card).toHaveCSS('border-bottom-width', '1px');
    const cardBox = (await card.boundingBox())!;
    const linkBox = (await statements.boundingBox())!;
    expect(linkBox.y + linkBox.height).toBeLessThan(cardBox.y + cardBox.height);
    const kind = card.locator('summary', { hasText: 'Ownership and consent' });
    await expect(kind).toHaveAttribute('title', /wallets belong to parcel owners/);
    await kind.press('Enter');
    await expect(card.locator('.lens-picker-kind-description')).toBeVisible();
    await expect(member).not.toBeChecked();
    await kind.press('Enter');
    await expect(card.locator('.lens-picker-kind-description')).toBeHidden();
    await page.setViewportSize(viewport);
    const memberLink = new URL(await statements.getAttribute('href') as string, page.url());
    expect(memberLink.pathname).toBe('/lens.html');
    expect(memberLink.searchParams.get('member')).toBe(MEMBER);
    // It opens that lens member's page of issued statements in a new window.
    await followLink(page, statements, url => url.pathname === '/lens.html' && url.searchParams.get('member') === MEMBER);
    await expect(member).not.toBeChecked();
    await member.check();
    await expect.poll(() => page.evaluate(() => (window as any).LensPicker.getEntries().map((entry: any) => entry.address)))
      .toEqual([MEMBER]);

    await lens.locator('#lens-picker-paste-input').fill(PASTED_MEMBER);
    await lens.locator('[data-lens-paste-add]').click();
    await expect(lens.locator(`[data-lens-remove="${PASTED_MEMBER}"]`)).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as any).LensPicker.getEntries().map((entry: any) => entry.address)))
      .toEqual([MEMBER, PASTED_MEMBER]);
    await lens.locator(`[data-lens-remove="${PASTED_MEMBER}"]`).click();
    await expect.poll(() => page.evaluate(() => (window as any).LensPicker.getEntries().map((entry: any) => entry.address)))
      .toEqual([MEMBER]);

    const coverageFilter = lens.locator('[data-lens-only-covered]');
    await expect(coverageFilter).toBeVisible();
    await expect(lens.locator('.lens-picker-parcels')).toContainText(PARCEL_ID);
    await expect(lens.locator('.lens-picker-parcels')).toContainText('attested by Parcel Lens');
    await coverageFilter.check();
    await expect(lens.locator('.lens-picker-parcels')).toContainText(PARCEL_ID);
    await lens.locator('[data-lens-picker-done]').click();
    await expect(lens).toHaveCount(0);
    // The chosen members stay the profile's lens after the picker closes.
    await expect.poll(() => page.evaluate(() => (window as any).LensPicker.getEntries().map((entry: any) => entry.address)))
      .toEqual([MEMBER]);
    // A saved agreement's scoped selection can differ without overwriting defaults just by opening.
    await page.evaluate(key => { (window as any).showLensModal({ entries: [{ address: key, name: 'Saved agreement member' }],
      onChange: (entries: any[]) => { (window as any).agreementLensEdit = entries; } }); }, PASTED_MEMBER);
    await expect(lens.locator('.cb-dialog__title')).toHaveText('The lens through which I see the world');
    await expect(lens.locator(`[data-lens-remove="${PASTED_MEMBER}"]`)).toBeVisible();
    expect(await page.evaluate(() => (window as any).LensPicker.getEntries().map((entry: any) => entry.address))).toEqual([MEMBER]);
    await lens.locator(`[data-lens-remove="${PASTED_MEMBER}"]`).click();
    expect(await page.evaluate(() => (window as any).agreementLensEdit)).toEqual([]);
    expect(await page.evaluate(() => (window as any).LensPicker.getEntries())).toEqual([]);
    await lens.locator(`[data-lens-member="${MEMBER}"]`).check();
    expect(await page.evaluate(() => (window as any).agreementLensEdit.map((entry: any) => entry.address))).toEqual([MEMBER]);
    await lens.locator('[data-lens-picker-done]').click();
  });

  test('a key typed while the directory loads stays in the paste field when the directory arrives', async ({ mockApi: page }) => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/lenses/members', async route => {
      await held;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ members: [{ key: MEMBER, name: 'Parcel Lens' }] }) });
    });
    await openCity(page);
    await page.evaluate(() => (window as any).showLensModal({ chain: 'solana' }));
    const lens = page.locator('.lens-modal-overlay');
    const input = lens.locator('#lens-picker-paste-input');
    // The dialog puts its initial focus on Done one frame after opening; type after that, as a person would.
    await expect(lens.locator('[data-lens-picker-done]')).toBeFocused();
    await input.fill(PASTED_MEMBER);
    release();
    await expect(lens.locator(`[data-lens-member="${MEMBER}"]`)).toBeVisible();
    await expect(input).toHaveValue(PASTED_MEMBER);
    await expect(input).toBeFocused();
    await lens.locator('[data-lens-paste-add]').click();
    await expect(lens.locator(`[data-lens-remove="${PASTED_MEMBER}"]`)).toBeVisible();
    await expect(input).toHaveValue('');
    await lens.locator('[data-lens-picker-done]').click();
  });
});
