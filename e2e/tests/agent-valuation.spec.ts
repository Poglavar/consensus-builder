import { test, expect } from '../helpers/fixtures';
import { openCity, PARCEL_ID } from '../helpers/runtime';

test('modeled totals require known land value and keep their ETH denomination', async ({ mockApi: page }) => {
  await openCity(page);
  const id = await page.evaluate(async parcelId => {
    const w = window as any;
    await w.i18n.setLanguage('en');
    const agent = w.createAgent();
    agent.name = 'Valuation preview';
    agent.ethBalance = 100;
    w.agentStorage.addAgent(agent);
    w.PersistentStorage.setItem(`parcel_${parcelId}_owner`, agent.id);
    w.ethUsdEstimate = 4000;
    // Exercise the dialog's handling of an unavailable calculation.
    w.calculatePortfolioValue = async () => NaN;
    await w.showAgentDialog(agent.id);
    return agent.id;
  }, PARCEL_ID);
  const dialog = page.locator('.agent-dialog-modal');
  await expect(dialog.locator('[data-agent-portfolio-value]')).toHaveText('-');
  await expect(dialog.locator('[data-agent-total-wealth]')).toHaveAttribute('data-portfolio-value', '');
  await expect(dialog.locator('[data-agent-total-wealth]')).toHaveText('-');
  await expect(dialog.locator('[data-agent-portfolio-basis]')).toHaveText('Land model: USD 200/m², converted at USD 4000 per ETH.');
  await expect(dialog).toContainText('Modeled land value');
  await expect(dialog).toContainText('Modeled total');

  await dialog.locator('.agent-dialog-modal-close').click();
  await page.evaluate(async agentId => {
    const w = window as any;
    w.calculatePortfolioValue = async () => 17;
    await w.showAgentDialog(agentId);
  }, id);
  await expect(dialog.locator('[data-agent-portfolio-value]')).toContainText('17');
  await expect(dialog.locator('[data-agent-portfolio-value]')).toContainText('ETH');
  await expect(dialog.locator('[data-agent-total-wealth]')).toContainText('117');
  await expect(dialog.locator('[data-agent-total-wealth]')).toContainText('ETH');

  await dialog.locator('[data-list-type="parcels"]').getByRole('button').press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.locator('#click-stack #parcel-info-panel')).toBeVisible();
  expect(await page.evaluate(() => (window as any).selectedParcelId)).toBe(PARCEL_ID);
});

test('agent profiles keep connected-wallet observations out of other agents', async ({ mockApi: page }) => {
  await openCity(page);
  const ids = await page.evaluate(async parcelId => {
    const w = window as any;
    await w.i18n.setLanguage('en');
    w.__profileWalletCalls = 0;
    // Wallet parcels are Solana anchors: an EVM wallet has none (the EVM ParcelNFT is retired).
    w.walletManager = { getState: () => ({ status: 'disconnected', accounts: [] }), getProvider: () => null };
    w.solanaWalletManager = { getState: () => ({ status: 'connected', accounts: ['Cp886ML2Ja4FF3SMmyUeW16rRGsLrBcRW8kfWS1VfN7W'], cluster: 'devnet' }), getCluster: () => 'devnet' };
    w.SolanaChainDataLoader.resolveProgramAddress = async (_chain: string, name: string) => name === 'ParcelNFT' ? 'parcel-program' : null;
    w.SolanaChainDataLoader.getParcelsFromChain = () => {
      w.__profileWalletCalls += 1;
      return new Promise(resolve => { w.__resolveProfileParcels = resolve; });
    };
    w.refreshUserEthBalanceDisplay = () => {};
    w.calculatePortfolioValue = async () => 3;
    const other = w.createAgent();
    other.name = 'Local model agent';
    w.agentStorage.addAgent(other);
    w.PersistentStorage.setItem(`parcel_${parcelId}_owner`, other.id);
    // A prior user-controlled role must not make this other agent inherit transient wallet data.
    w.agentWalletObservations[other.id] = { scope: { chainId: 'solana-devnet', walletAddress: 'Cp886ML2Ja4FF3SMmyUeW16rRGsLrBcRW8kfWS1VfN7W' }, contractAddress: 'parcel-program', parcelIds: ['old-wallet-parcel'] };
    const user = w.createAgent();
    user.name = 'Wallet profile';
    user.userControlled = true;
    w.agentStorage.addAgent(user);
    await w.showAgentDialog(other.id);
    return { user: user.id, other: other.id };
  }, PARCEL_ID);
  const dialog = page.locator('.agent-dialog-modal');
  await expect(dialog.locator('[data-list-type="parcels"]').getByRole('button')).toHaveCount(1);
  await expect(dialog.locator('[data-agent-parcels-basis]')).toHaveText('Parcels assigned to this agent in the local model.');
  await expect(dialog).toContainText('Linked parcels (1)');
  expect(await page.evaluate(() => (window as any).__profileWalletCalls)).toBe(0);
  await dialog.locator('.agent-dialog-modal-close').click();
  await page.evaluate(id => (window as any).showAgentDialog(id), ids.user);
  await expect.poll(() => page.evaluate(() => (window as any).__profileWalletCalls)).toBe(1);
  await expect(dialog.locator('[data-agent-parcels-basis]')).toContainText('parcels whose anchor the connected wallet minted');
  await dialog.locator('.agent-dialog-modal-close').click();
  await page.evaluate(id => (window as any).showAgentDialog(id), ids.other);
  await page.evaluate(async () => {
    const w = window as any;
    const pending = eval('Array.from(agentDialogFetchPromises.values())') as any[];
    w.__resolveProfileParcels([{ parcelId: 'viewer-wallet-parcel' }]);
    await Promise.all(pending.map(entry => entry.promise));
  });
  await expect(dialog.locator('[data-list-type="parcels"]').getByRole('button')).toHaveCount(1);
  await expect(dialog).not.toContainText('viewer-wallet-parcel');
  expect(await page.evaluate(() => (window as any).__profileWalletCalls)).toBe(1);
});

test('wallet profile replaces observations across accounts, networks and disconnects', async ({ mockApi: page }) => {
  await openCity(page);
  const id = await page.evaluate(async parcelId => {
    const w = window as any;
    await w.i18n.setLanguage('en');
    w.__walletProfileState = { status: 'connected', accounts: ['Cp886ML2Ja4FF3SMmyUeW16rRGsLrBcRW8kfWS1VfN7W'], cluster: 'devnet' };
    w.__walletProfileListeners = new Set();
    w.__walletProfileRequests = [];
    w.walletManager = { getState: () => ({ status: 'disconnected', accounts: [] }), getProvider: () => null };
    w.solanaWalletManager = {
      getState: () => w.__walletProfileState, getCluster: () => w.__walletProfileState.cluster,
      on: (event: string, fn: () => void) => { if (event === 'stateChanged') w.__walletProfileListeners.add(fn); return () => w.__walletProfileListeners.delete(fn); }
    };
    w.SolanaChainDataLoader.resolveProgramAddress = async (_chain: string, name: string) => name === 'ParcelNFT' ? 'parcel-program' : null;
    w.SolanaChainDataLoader.getParcelsFromChain = (wallet: string, chain: string) => new Promise(resolve => w.__walletProfileRequests.push({ wallet, chain, resolve }));
    w.refreshUserEthBalanceDisplay = () => {};
    w.calculatePortfolioValue = async () => 3;
    const user = w.createAgent(); user.name = 'Scoped wallet profile'; user.userControlled = true;
    w.agentStorage.addAgent(user);
    w.PersistentStorage.setItem(`parcel_${parcelId}_owner`, user.id);
    await w.showAgentDialog(user.id);
    return user.id;
  }, PARCEL_ID);
  const resolveRequest = async (index: number, parcelIds: string[]) => {
    await page.evaluate(async ({ index, parcelIds }) => {
      const w = window as any;
      const pending = eval('Array.from(agentDialogFetchPromises.values())') as any[];
      w.__walletProfileRequests[index].resolve(parcelIds.map(parcelId => ({ parcelId })));
      await Promise.all(pending.map(entry => entry.promise));
    }, { index, parcelIds });
  };
  const dialog = page.locator('.agent-dialog-modal');
  const parcelItems = dialog.locator('[data-list-type="parcels"]').getByRole('button');
  await expect.poll(() => page.evaluate(() => (window as any).__walletProfileRequests.length)).toBe(1);
  await resolveRequest(0, ['wallet-a-parcel']);
  await expect(parcelItems).toHaveCount(2);
  expect(await page.evaluate(id => (window as any).agentWalletObservations[id].parcelIds, id)).toEqual(['wallet-a-parcel']);
  // Listed, never owned: an anchor (an old one's owner field included) is not a holding.
  expect(await page.evaluate(id => (window as any).getAgentOwnedParcels(id), id)).toEqual([PARCEL_ID]);
  expect(await page.evaluate(id => (window as any).buildAgentOwnedParcelIndex().get(id), id)).toEqual([PARCEL_ID]);
  const fetchedAt = await page.evaluate(id => (window as any).agentDialogCache[id].lastFetchedAt, id);
  await dialog.locator('.agent-dialog-modal-close').click();
  await page.evaluate(id => (window as any).showAgentDialog(id), id);
  expect(await page.evaluate(id => (window as any).agentDialogCache[id].lastFetchedAt, id)).toBe(fetchedAt);
  expect(await page.evaluate(() => (window as any).__walletProfileRequests.length)).toBe(1);

  // Reopening under another account must not render the old account's cached list.
  await dialog.locator('.agent-dialog-modal-close').click();
  await page.evaluate(async id => {
    const w = window as any;
    w.__walletProfileState.accounts = ['9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin'];
    await w.showAgentDialog(id);
  }, id);
  await expect.poll(() => page.evaluate(() => (window as any).__walletProfileRequests.length)).toBe(2);
  await expect(parcelItems).toHaveCount(1);
  await expect(dialog).not.toContainText('wallet-a-parcel');
  expect(await page.evaluate(id => (window as any).getAgentOwnedParcels(id), id)).toEqual([PARCEL_ID]);
  await resolveRequest(1, []);
  expect(await page.evaluate(id => (window as any).agentWalletObservations[id].parcelIds, id)).toEqual([]);
  await expect(parcelItems).toHaveCount(1);

  // A network change in the open dialog starts a new observation; a subsequent disconnect invalidates it.
  await page.evaluate(() => {
    const w = window as any;
    w.__walletProfileState.cluster = 'testnet';
    w.__walletProfileListeners.forEach((fn: () => void) => fn());
  });
  await expect.poll(() => page.evaluate(() => (window as any).__walletProfileRequests.length)).toBe(3);
  await page.evaluate(() => {
    const w = window as any;
    w.__walletProfileState = { status: 'disconnected', accounts: [], cluster: 'testnet' };
    w.__walletProfileListeners.forEach((fn: () => void) => fn());
  });
  await resolveRequest(2, ['late-network-parcel']);
  await expect(parcelItems).toHaveCount(1);
  await expect(dialog).not.toContainText('late-network-parcel');
  expect(await page.evaluate(id => (window as any).buildAgentOwnedParcelIndex().get(id), id)).toEqual([PARCEL_ID]);
  await expect(dialog.locator('[data-agent-total-wealth]')).toHaveText('-');
});
