// Cover wallet, chain, profile identity, and canonical parcel-name controls.
import { test, expect } from '../helpers/fixtures';
import { openCity, openParcel, PARCEL_ID } from '../helpers/runtime';
import { getWalletStates, injectMockEvmWallet, injectMockSolanaWallet, waitForBlockchainRuntime } from '../helpers/blockchain';
import { followLink } from '../helpers/links';

async function openProfile(page: import('@playwright/test').Page, username: string) {
  await page.locator('#username-display').click();
  const welcome = page.locator('#welcome-modal');
  if (await welcome.isVisible()) {
    await page.locator('#username-input').fill(username);
    await page.locator('#welcome-submit-btn').click();
  }
  await page.locator('#username-display').click();
  const profile = page.locator('.agent-dialog-modal');
  await expect(profile).toBeVisible();
  return profile;
}

test.describe('Supporting identity controls @core', () => {
  test('the disconnected profile network selector can close or select No network', async ({ mockApi: page }) => {
    await page.addInitScript(() => { (window as any).CANTON_ENABLED = true; });
    await openCity(page);
    const profile = await openProfile(page, 'Network chooser actor');
    const network = profile.locator('.wallet-chain-info');
    await expect(network).toHaveAttribute('role', 'button');
    // Without a wallet it names the network the map reads, Solana Devnet until the reader chooses.
    await expect(network).toContainText('Solana Devnet');

    await network.click();
    const chainModal = page.locator('.chain-modal-overlay');
    await expect(chainModal).toBeVisible();
    // Without a wallet the networks are "No network", the Solana networks and the configured EVM
    // networks; the in-app Canton mode is gone (plan-design-agreement.md, M3), even where a page
    // still sets its old flag.
    await expect(chainModal.locator('[data-chain-id="solana-devnet"]')).toHaveAttribute('aria-current', 'true');
    await expect(chainModal.locator('[data-chain-id]')).not.toHaveCount(0);
    await expect(chainModal.locator('[data-chain-id="canton"]')).toHaveCount(0);
    await chainModal.getByRole('button', { name: /No network/ }).click();
    await expect(chainModal).toHaveCount(0);
    await expect(profile).toBeVisible();
    await expect(network).toContainText('No network');
    expect((await getWalletStates(page)).evm?.status).not.toBe('connected');

    await network.click();
    await expect(chainModal).toBeVisible();
    await chainModal.locator('[data-chain-modal-close]').click();
    await expect(chainModal).toHaveCount(0);
    await expect(profile).toBeVisible();
  });

  test('a Brave Ethereum connector click connects EVM, switches chain, exposes the city token and offers no Register nickname link', async ({ mockApi: page }) => {
    await injectMockEvmWallet(page, { chainIdHex: '0xaa36a7', walletKind: 'brave' });
    await injectMockSolanaWallet(page, { providerName: 'brave' });
    await page.addInitScript(() => {
      const provider = (window as any).ethereum;
      if (!provider?.request) return;
      const request = provider.request.bind(provider);
      provider.request = async (args: any) => {
        if (args?.method === 'eth_getCode') return '0x6000';
        if (args?.method === 'eth_getBalance') return '0x0';
        if (args?.method === 'eth_blockNumber') return '0x1';
        return request(args);
      };
    });
    await page.route('**/contracts/addresses.json', route => route.fulfill({ json: {
      '84532': { CityMemeToken: '0x0000000000000000000000000000000000000001' },
    } }));
    await page.route('**/contracts/contracts.json', route => route.fulfill({ json: {
      '1337': {}, '84532': {}, '11155111': {},
    } }));
    await openCity(page);
    const profile = await openProfile(page, 'Identity controls actor');

    await profile.locator('.wallet-connect-button').click();
    const walletModal = page.locator('.wallet-modal-overlay').last();
    await expect(walletModal).toBeVisible();
    const dualWallet = walletModal.locator('[data-wallet-dual="brave"]');
    await expect(dualWallet).toBeVisible();
    await dualWallet.getByRole('button', { name: 'Ethereum' }).click();
    await expect.poll(async () => (await getWalletStates(page)).evm?.status).toBe('connected');
    await expect.poll(async () => (await getWalletStates(page)).solana?.status).not.toBe('connected');
    await expect(page.locator('.wallet-modal-overlay')).toHaveCount(0);

    const network = profile.locator('.wallet-chain-info');
    await expect(network).toHaveAttribute('role', 'button');
    await network.click();
    const chainModal = page.locator('.chain-modal-overlay');
    await expect(chainModal).toBeVisible();
    await chainModal.locator('[data-chain-id="0x14a34"]').click();
    await expect.poll(async () => (await getWalletStates(page)).evm?.chainId).toBe('0x14a34');
    await expect(chainModal).toHaveCount(0);

    // ethers loads on demand (the EVM connection starts it, the city token awaits it); the token
    // contract is replaced only once it is there.
    await waitForBlockchainRuntime(page, ['ethers']);
    await page.evaluate(() => {
      const w = window as any;
      let registered = false;
      let available = 3n;
      const tokenAddress = '0x0000000000000000000000000000000000000001';
      const originalContract = w.ethers.Contract;
      Object.defineProperty(w.ethers, 'Contract', {
        configurable: true,
        value: new Proxy(originalContract, {
          construct(target, args, newTarget) {
            if (String(args[0]).toLowerCase() !== tokenAddress) return Reflect.construct(target, args, newTarget);
            return {
              decimals: async () => 0,
              balanceOf: async () => 0n,
              availableBalance: async () => available,
              citizens: async () => [registered ? 1n : 0n, 0n],
              registerAsCitizen: async () => {
                registered = true;
                return { hash: '0xregister-identity', wait: async () => ({ hash: '0xregister-identity' }) };
              },
              withdraw: async (_amount: bigint) => {
                available = 0n;
                return { hash: '0xclaim-identity', wait: async () => ({ hash: '0xclaim-identity' }) };
              },
            };
          },
        }),
      });
    });

    await profile.getByRole('button', { name: 'City token' }).click();
    const cityToken = page.locator('.city-token-overlay');
    await expect(cityToken).toBeVisible();
    await cityToken.locator('[data-city-token-register]').click();
    await expect(cityToken.locator('[data-city-token-register]')).toHaveText('Registered');
    await expect(cityToken.locator('[data-city-token-claim]')).toBeEnabled();
    // Each confirmed action's status links its transaction on the chain's explorer (Base Sepolia here).
    const status = cityToken.locator('[data-city-token-status]');
    await expect(status).toContainText('Success! You are now a registered citizen.');
    await followLink(page, status.getByRole('link', { name: 'View transaction' }), 'https://sepolia.basescan.org/tx/0xregister-identity');
    await cityToken.locator('[data-city-token-claim]').click();
    await expect(cityToken.locator('[data-city-token-allotment]')).toHaveText(/0\.0+ CTY/);
    await expect(cityToken.locator('[data-city-token-claim]')).toBeDisabled();
    await expect(status).toContainText('Tokens claimed!');
    await followLink(page, status.getByRole('link', { name: 'View transaction' }), 'https://sepolia.basescan.org/tx/0xclaim-identity');
    // The explainer's "its own token" opens the token on the same chain's explorer.
    await followLink(page, cityToken.getByRole('link', { name: /its own token/ }),
      'https://sepolia.basescan.org/token/0x0000000000000000000000000000000000000001');
    await cityToken.locator('.city-token-close').click();
    await expect(cityToken).toHaveCount(0);
    await expect(profile).toBeVisible();
    await expect.poll(async () => (await getWalletStates(page)).evm?.status).toBe('connected');

    // Register nickname leads to the wallet's page on Tokenizario, whose live site serves Solana
    // devnet wallets only: an EVM wallet gets no button rather than a link that leads nowhere.
    await expect(profile.locator('.wallet-attest-link')).toHaveCount(0);

    // Exercise both additional EVM choices through the connected wallet's real chain-switch path.
    await network.click();
    await expect(chainModal.locator('[data-chain-id="0xaa36a7"]')).toContainText('Sepolia');
    await chainModal.locator('[data-chain-id="0xaa36a7"]').click();
    await expect.poll(async () => (await getWalletStates(page)).evm?.chainId).toBe('0xaa36a7');
    await expect(network).toContainText('Sepolia');

    await network.click();
    await expect(chainModal.locator('[data-chain-id="0x539"]')).toContainText('Localhost');
    await chainModal.locator('[data-chain-id="0x539"]').click();
    await expect.poll(async () => (await getWalletStates(page)).evm?.chainId).toBe('0x539');
    await expect(network).toContainText('Localhost');
  });

  test('the parcel ENS value button copies its full canonical name', async ({ mockApi: page }) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await openCity(page);
    await openParcel(page, 'info', PARCEL_ID);
    const copy = page.locator('#parcel-info-panel .ens-name-value');
    await expect(copy).toBeVisible();
    const fullName = await page.evaluate(id => (window as any).parcelEnsName(id), PARCEL_ID);
    await copy.click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(fullName);
  });

  test('the parcel ENS badge opens its name in the ENS app', async ({ mockApi: page }) => {
    await openCity(page);
    await openParcel(page, 'info', PARCEL_ID);
    const fullName = await page.evaluate(id => (window as any).parcelEnsName(id), PARCEL_ID);
    expect(fullName).toBeTruthy();
    await followLink(page, page.locator('#parcel-info-panel a.ens-name-chip'), `https://app.ens.domains/${encodeURIComponent(fullName)}`);
  });
});
