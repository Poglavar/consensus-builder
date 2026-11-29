import { test, expect } from '../helpers/fixtures';
import { openCity } from '../helpers/runtime';
import { injectMockSolanaWallet } from '../helpers/blockchain';

for (const width of [1280, 375]) {
  test(`profile dialog focuses on identity without hackathon chrome at ${width}px`, async ({ mockApi: page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 });
    await openCity(page);
    await page.locator('#username-display').click();
    const welcome = page.locator('#welcome-modal');
    await expect(welcome).toBeVisible();
    await expect(welcome.locator('#welcome-modal-title')).toHaveText('Profile');
    await expect(welcome.locator('.welcome-identity-prompt')).toHaveCount(0);
    await expect(welcome.locator('.welcome-product')).toHaveCount(0);
    await expect(welcome.locator('.welcome-language-picker')).toHaveCount(0);
    const avatar = await welcome.locator('#selected-avatar').boundingBox();
    const username = await welcome.locator('#username-input').boundingBox();
    expect(username!.y).toBeGreaterThan(avatar!.y + avatar!.height);
    await expect(welcome.locator('#welcome-submit-btn')).toHaveText('Save profile');
    await page.screenshot({ path: testInfo.outputPath('agent-setup.png') });
  });
}

for (const control of ['inactive', 'ai'] as const) {
  test(`profile personalization persists its avatar and logout hands the actor to ${control}`, async ({ mockApi: page }) => {
    await openCity(page);
    await page.locator('#username-display').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#welcome-modal')).toBeVisible();
    await page.locator('#selected-avatar').click();
    const avatar = page.locator('.avatar-option:not(:disabled)').first();
    const avatarSrc = await avatar.locator('img').getAttribute('src');
    await avatar.click();
    await page.locator('#username-input').fill(`Test ${control} actor`);
    await page.locator('#welcome-submit-btn').click();
    await expect(page.locator('#username-text')).toHaveText(`Test ${control} actor`);
    await expect(page.locator('#username-display img')).toHaveAttribute('src', avatarSrc!);
    const actorId = await page.evaluate(() => (window as any).getCurrentUserAgent().id);
    // PersistentStorage writes to IndexedDB in the background; a reload before that transaction
    // commits drops it (the page comes back as the earlier guest). Reload once the profile is stored.
    await expect.poll(() => page.evaluate(id => new Promise(resolve => {
      const open = indexedDB.open((window as any).PersistentStorage.databaseName());
      open.onerror = () => resolve(null);
      open.onsuccess = () => {
        const db = open.result;
        const read = db.transaction('kv').objectStore('kv').get('consensus_agents');
        read.onerror = () => { db.close(); resolve(null); };
        read.onsuccess = () => {
          db.close();
          resolve(JSON.parse(read.result?.value || '[]').find((agent: any) => agent.id === id)?.name ?? null);
        };
      };
    }), actorId)).toBe(`Test ${control} actor`);
    await page.reload();
    await expect(page.locator('#username-text')).toHaveText(`Test ${control} actor`);
    await page.locator('#username-display').click();
    const dialog = page.locator('.agent-dialog-modal');
    await expect(dialog).toBeVisible();
    await dialog.locator('.logout-button').click();
    await page.locator('#logout-cancel-btn').click();
    await expect(page.locator('#username-text')).toHaveText(`Test ${control} actor`);
    await dialog.locator('.logout-button').click();
    await page.locator(`#logout-${control}-btn`).click();
    await expect(page.locator('#username-text')).not.toHaveText(`Test ${control} actor`);
    await expect.poll(() => page.evaluate((id) => {
      const agent = (window as any).agentStorage.getAgent(id);
      return { userControlled: agent.userControlled, aiControlled: agent.aiControlled, controller: agent.controller };
    }, actorId)).toEqual({ userControlled: false, aiControlled: control === 'ai', controller: control === 'ai' ? 'algorithm' : 'inactive' });
  });
}

test('Settings language picker shows native names and changes the active language', async ({ mockApi: page }) => {
  await openCity(page);
  await page.locator('#settings-button').click();
  const settings = page.locator('#settings-sheet');
  await expect(settings).toBeVisible();

  // The picker is one cb-segmented row (no toggle): exactly the chosen language is pressed.
  const languagePicker = settings.locator('#settings-language-picker');
  await expect(languagePicker.locator('[data-language="hr-HR"]')).toHaveText('🇭🇷Hrvatski');
  await expect(languagePicker.locator('[data-language="en-GB"]')).toHaveText('🇬🇧English (UK)');
  // Options carry the full locale; the app language is its language part.
  for (const locale of ['es-ES', 'sr-Latn-RS', 'hr-HR', 'en-GB']) {
    const option = languagePicker.locator(`[data-language="${locale}"]`);
    await option.click();
    await expect.poll(() => page.evaluate(() => (window as any).i18n.getLanguage())).toBe(locale.split('-')[0]);
    await expect(option).toHaveAttribute('aria-pressed', 'true');
    await expect(languagePicker.locator('[data-language][aria-pressed="true"]')).toHaveCount(1);
  }
});

test('the profile wallet button opens the connector modal and its close button returns to the profile', async ({ mockApi: page }) => {
  await openCity(page);
  await page.locator('#username-display').click();
  await expect(page.locator('#welcome-modal')).toBeVisible();
  await page.locator('#username-input').fill('Wallet test actor');
  await page.locator('#welcome-submit-btn').click();
  await expect(page.locator('#username-text')).toHaveText('Wallet test actor');

  await page.locator('#username-display').click();
  const profile = page.locator('.agent-dialog-modal');
  await expect(profile).toBeVisible();
  await profile.locator('.wallet-connect-button').click();
  const wallet = page.locator('.wallet-modal-overlay');
  await expect(wallet).toBeVisible();
  await wallet.locator('[data-wallet-modal-close]').click();
  await expect(wallet).toHaveCount(0);
  await expect(profile).toBeVisible();
  await profile.locator('.agent-dialog-modal-close').click();
  await expect(profile).toHaveCount(0);
});

test('a fresh guest can find the wallet entry on the welcome screen', async ({ mockApi: page }) => {
  await injectMockSolanaWallet(page, { publicKey: '7v54NWdBtkjuAFJrLGsS2SXnuk8nKam81mZJeeYxVFi9' });
  await page.setViewportSize({ width: 375, height: 812 });
  await openCity(page);
  await page.locator('#username-display').click();
  const welcome = page.locator('#welcome-modal');
  await expect(welcome).toBeVisible();
  const connect = welcome.locator('#welcome-wallet-connect-btn');
  await expect(connect).toBeVisible();
  await expect(connect).toContainText('Connect wallet');
  await connect.click();
  const wallet = page.locator('.wallet-modal-overlay');
  await expect(wallet).toBeVisible();
  await wallet.getByRole('button', { name: 'Close wallet modal' }).press('Enter');
  await expect(wallet).toHaveCount(0);
  await expect(welcome).toBeVisible();
  await expect(connect).toBeFocused();
  await connect.press('Enter');
  await wallet.getByRole('button', { name: /Phantom.*Solana/i }).press('Enter');
  await expect(wallet).toHaveCount(0);
  await expect(connect).toHaveAccessibleName(/7v54\.\.\.VFi9.*disconnect/i);
  await expect(connect).toBeFocused();
  await expect(welcome.locator('#welcome-submit-btn')).toBeVisible();
});
