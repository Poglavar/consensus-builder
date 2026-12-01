import { test, expect } from '../helpers/fixtures';
import type { Page } from '@playwright/test';
import { openCity } from '../helpers/runtime';
import { connectWalletByConnectorId, injectMockSolanaWallet, waitForBlockchainRuntime } from '../helpers/blockchain';
import { fillNativeDateTime, selectNativeOption } from '../helpers/controls';
import { followLink } from '../helpers/links';
import { marketsPayload, pageIndex, MarketFixture } from '../helpers/mocks/shared-server';
import { fileIndexedAgreement, MINTED_ACCOUNT, OPEN_POOL, selectDevnetUsdc } from '../helpers/agreements';

// The Bets sheet and the bet's own dialog (plan-design-agreement.md, M3: bets are on minted
// agreements): the map button with its "New" word, the contests GET /markets returns (published
// agreements over the same land, filtered, with pool-less rows folded away), the way from a row into
// the dialog, and from the dialog into a bet (wallet first, then the stake form with its live "to
// win", then the receipt) or back to the rivals. The contests come from the page's index
// (mocks/shared-server.ts): the agreements filed there (helpers/agreements.ts fileIndexedAgreement,
// over parcel 2311), their chain records and their pools.
const ACCOUNT = MINTED_ACCOUNT;
const SOLANA_WALLET = 'Cp886ML2Ja4FF3SMmyUeW16rRGsLrBcRW8kfWS1VfN7W';
const TITLE = 'Plan-led infill';
const SECOND_MARKET = 'G4R6RCCcQHN9fLoExvTBBfhbw8BgvTEqhJezG3A1HvEg';

// The city's contest: the minted agreement with an open pool, and an unminted rival over the same land.
function fileContest(page: Page, pool: MarketFixture = OPEN_POOL, status = 'active'): { cid: string; rival: string; contest: string } {
  const index = pageIndex(page);
  const { cid } = fileIndexedAgreement(index, { title: TITLE, minted: { status }, pool });
  const { cid: rival } = fileIndexedAgreement(index, { title: 'Rival park', author: 'someone', createdAt: '2026-10-02T00:00:00.000Z' });
  const [contest] = marketsPayload(index, 'zagreb').contests;
  expect(contest.agreements.map((entry: any) => entry.cid).sort()).toEqual([cid, rival].sort());
  return { cid, rival, contest: contest.id };
}

async function captureClipboard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as any).__copied = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => { (window as any).__copied.push(text); } }
    });
  });
}

async function connectMarketCreator(page: Page, funded = false): Promise<void> {
  const index = pageIndex(page);
  fileIndexedAgreement(index, { title: TITLE, minted: { status: 'active' }, pool: funded ? OPEN_POOL : null });
  await page.exposeFunction('__seedMarketFixture', (account: string, b: string, closesAt: number) => {
    const pool: MarketFixture = { ...OPEN_POOL, address: SECOND_MARKET, creator: SOLANA_WALLET, creatorRole: null, b, closesAt };
    index.markets.set(account, funded ? [OPEN_POOL, pool] : pool);
    return pool;
  });
  await injectMockSolanaWallet(page, { publicKey: SOLANA_WALLET, providerName: 'phantom' });
  await openCity(page);
  await connectWalletByConnectorId(page, 'solana-phantom');
  await waitForBlockchainRuntime(page, ['SolanaMarketBridge', 'solanaWeb3']);
  await page.evaluate(() => {
    const w = window as any;
    w.__marketSeedCalls = [];
    const bridge = w.SolanaMarketBridge;
    // Keep the wallet and market UI real while replacing the transaction boundary.
    bridge.readPositions = async () => ({});
    let created: MarketFixture;
    bridge.readSummary = async (_account: string, { marketAddress }: { marketAddress?: string }) => marketAddress === created?.address && created
      ? { market: created, marketAddress, chainStatus: 'active', yes: null, no: null } : null;
    bridge.createMarket = async (options: any) => {
      w.__marketSeedCalls.push({ proposal: options.proposal, wallet: w.solanaWalletManager.getState().accounts[0], b: String(options.b), closesAt: options.closesAt, ...(options.external ? { external: options.external } : {}) });
      created = await w.__seedMarketFixture(options.proposal, String(options.b), options.closesAt);
      options.onStatus?.({ state: 'confirmed', signature: 'mock-market', explorerUrl: 'https://explorer.solana.com/tx/mock-market?cluster=devnet' });
      return { marketAddress: created.address, transactionHash: 'mock-market', explorerUrl: 'https://explorer.solana.com/tx/mock-market?cluster=devnet' };
    };
  });
  await page.locator('#bets-button').click();
  await expect(page.locator(`#bets-sheet .bets-row[data-account="${ACCOUNT}"]`).first()).toBeVisible();
}

// The address follows the map as ?at=lat,lon,zoom (js/map-core.js), so the app address is compared
// without that view parameter.
const addressWithoutView = (page: Page) => page.evaluate(() => {
  const params = new URLSearchParams(location.search);
  params.delete('at');
  // The planning display settings (planning/scene.js) stand in every app address; the app's own list, so a new one needs no edit here.
  for (const key of Object.keys((window as any).PlanningScene.defaults)) params.delete(key);
  return `${location.pathname}?${params}`;
});

const expectedLink = (page: Page) => page.evaluate(({ account, market }) => `${location.origin}/bets/${account}?city=${(window as any).CityConfigManager.getCurrentCityId()}&market=${market}&asset=devnet-usdc&betTest=local-preview`, { account: ACCOUNT, market: OPEN_POOL.address });

const QUESTION = new RegExp(`Will ${TITLE} execute by`);

test.describe('Bets sheet @features', () => {
  test.beforeEach(async ({ mockApi: page }) => { await selectDevnetUsdc(page); });
  test('city and world scopes and the asset selector change the Bets view', async ({ mockApi: page }) => {
    const { cid } = fileContest(page);
    const worldPayload = marketsPayload(pageIndex(page), 'zagreb') as any;
    worldPayload.city = 'new_york';
    for (const contest of worldPayload.contests) {
      contest.city = 'new_york';
      for (const agreement of contest.agreements) agreement.city = 'new_york';
    }
    const worldRequests: string[] = [];
    await page.route('**/markets?*', route => {
      const url = new URL(route.request().url());
      if (url.searchParams.get('scope') !== 'other') return route.fallback();
      worldRequests.push(url.search);
      return route.fulfill({ json: worldPayload });
    });
    await page.route('**/bets/points/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/account')) return route.fulfill({ json: route.request().method() === 'POST'
        ? { id: 'fixture-account', account: 'fixture-account', alias: 'Fixture', balance: '1000000000', simulationRun: '' }
        : { id: 'fixture-account', alias: 'Fixture', balance: '1000000000', positions: {}, recent: [] } });
      if (path.endsWith('/markets')) return route.fulfill({ json: { markets: {}, subjects: {} } });
      if (path.endsWith('/leaderboard')) return route.fulfill({ json: { leaderboard: [] } });
      return route.fallback();
    });
    await openCity(page);
    await page.locator('#bets-button').click();
    const sheet = page.locator('#bets-sheet');
    const cityRow = sheet.locator(`.bets-row[data-cid="${cid}"]`);
    await expect(cityRow).toBeVisible();
    const worldTab = sheet.locator('[data-scope="world"]');
    await expect(worldTab).toHaveAttribute('role', 'tab');
    await worldTab.click();
    await expect(worldTab).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => worldRequests.length).toBeGreaterThan(0);
    const worldRow = sheet.locator(`.bets-row[data-account="${ACCOUNT}"]`);
    await expect(worldRow).toBeVisible();
    await expect(worldRow.locator('.bets-row__title')).toHaveAttribute('href', /city=new_york/);
    await sheet.locator('[data-scope="city"]').click();
    await expect(sheet.locator('[data-scope="city"]')).toHaveAttribute('aria-selected', 'true');
    await expect(cityRow).toBeVisible();

    const asset = sheet.locator('[data-bets-asset]');
    await expect(asset).toHaveValue('devnet-usdc');
    await selectNativeOption(asset, 'points');
    await expect.poll(() => page.evaluate(() => (window as any).BetsTrading.asset())).toBe('points');
    await expect(sheet.locator('[data-bets-asset]')).toHaveValue('points');
    await expect(sheet.locator('#bets-standings')).toBeVisible();
    await selectNativeOption(sheet.locator('[data-bets-asset]'), 'devnet-usdc');
    await expect.poll(() => page.evaluate(() => (window as any).BetsTrading.asset())).toBe('devnet-usdc');
    await expect(sheet.locator('#bets-standings')).toBeHidden();

    // Another city's bet is a link that opens the app in that city on the bet.
    await worldTab.click();
    await expect(worldRow).toBeVisible();
    await followLink(page, worldRow.locator('a.bets-row__title'), url => url.pathname === '/' && url.searchParams.get('city') === 'new_york'
      && url.searchParams.get('bets') === ACCOUNT && url.searchParams.get('market') === OPEN_POOL.address);
  });

  test('an unknown chain status shows no bet or settle action even after the agreement deadline', async ({ mockApi: page }) => {
    // The index never observed the account's status, and the deadline has passed: nothing settles.
    fileIndexedAgreement(pageIndex(page), { title: TITLE, minted: { status: null }, pool: OPEN_POOL, deadline: '2026-10-01T00:00:00.000Z' });
    await openCity(page);
    await page.locator('#bets-button').click();
    const sheet = page.locator('#bets-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText('Not open for bets', { timeout: 30_000 });
    const row = sheet.locator('.bets-row').filter({ hasText: TITLE });
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute('data-account', ACCOUNT);
    await expect(row.locator('.bets-row__actions')).toHaveCount(0);
    await expect(row).not.toContainText('Decided on-chain');
    await expect(row.locator('.bets-row__meta')).toContainText('Deadline');
    await expect(sheet.locator('.bets-how')).toContainText('YES if this agreement executes on-chain by');
    await row.locator('.bets-row__title').click();
    const dialog = page.locator('#proposalMarketOverlay');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.bets-dialog__facts')).toContainText('Bet deadline');
    await expect(dialog.locator('.cb-dialog__footer .btn-market-yes, .cb-dialog__footer .btn-market-no')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Settle bet', exact: true })).toHaveCount(0);
  });

  test('a bet dialog cannot use a passed deadline as evidence for chain settlement', async ({ mockApi: page }) => {
    // The city lists nothing; the dialog reads the pool and the account's status from the chain.
    await openCity(page);
    await waitForBlockchainRuntime(page, ['SolanaMarketBridge', 'solanaWeb3']);
    await page.evaluate(async (account) => {
      (window as any).SolanaMarketBridge.readSummary = async () => ({
        market: { model: 'lmsr', asset: 'devnet-usdc', b: '100000000', qYes: '1000000', qNo: '1000000',
          seed: '69314720', closesAt: 1798761600, graceSeconds: 0, maxPosition: '0', paidOut: '0',
          creator: 'sponsor', resolved: false, outcome: null },
        marketAddress: 'test-market', chainStatus: null, deadline: '2026-10-01T00:00:00Z'
      });
      await (window as any).openBetDialog({ account, title: 'Status unavailable' });
    }, ACCOUNT);
    const dialog = page.locator('#proposalMarketOverlay');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.cb-dialog__title')).toContainText('Will Status unavailable execute by');
    await expect(dialog.locator('.bets-dialog__rule')).toContainText('YES if this agreement executes on-chain by');
    await expect(dialog.getByRole('button', { name: 'Settle bet', exact: true })).toHaveCount(0);
    await expect(dialog.locator('.btn-market-yes, .btn-market-no')).toHaveCount(0);
    await expect(dialog).not.toContainText('Ready to settle');
  });

  test('the Bets sheet is marked experimental, and folds market-less rival agreements away', async ({ mockApi: page }) => {
    const { cid, rival } = fileContest(page);
    await openCity(page);
    const button = page.locator('#bets-button');
    await expect(button).toBeVisible();
    await expect(button).toHaveText('Bets');
    await button.click();
    const sheet = page.locator('#bets-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('.map-sheet-header .bets-experimental')).toHaveText('Experimental');
    await expect(sheet.locator('.bets-tagline strong')).toHaveText('Bet on cities');
    await expect(sheet.locator('#bets-sheet-filter .bets-filter__btn')).toHaveText(['All', 'Open', 'Settled', 'Mine']);
    await expect(sheet.locator('.bets-filter__btn[data-filter="all"]')).toHaveAttribute('aria-pressed', 'true');
    const contest = sheet.locator('.bets-contest');
    await expect(contest).toHaveCount(1, { timeout: 30_000 });
    // Agreements over one parcel share a contest, but their outcomes are independent.
    await expect(contest.locator('.bets-contest__title')).toHaveText('Markets for agreements over Parcel 2311');
    // (The amount and its currency are joined by a no-break space.)
    await expect(contest.locator('.bets-contest__land')).toContainText('2 agreements');
    await expect(contest.locator('.bets-contest__land')).not.toContainText('Pool');
    // The minted row has an LMSR market; the unminted rival is folded under a count.
    const rows = contest.locator('.bets-rows').first().locator('.bets-row');
    await expect(rows).toHaveCount(1);
    await expect(rows.nth(0)).toHaveAttribute('data-cid', cid);
    await expect(rows.nth(0)).toHaveAttribute('data-account', ACCOUNT);
    await expect(rows.nth(0).locator('.bets-row__chance')).toContainText('YES price');
    await expect(rows.nth(0).locator('.bets-row__who')).toContainText('densifier-01');
    await expect(rows.nth(0).locator('.btn-market-yes')).toContainText('Pays 1.');
    await expect(rows.nth(0).locator('.btn-market-no')).toContainText('Pays 1.');
    const folded = contest.locator('details.bets-more');
    await expect(folded.locator('summary')).toHaveText('Without a pool: 1');
    await folded.locator('summary').click();
    await expect(folded.locator('.bets-row')).toHaveAttribute('data-cid', rival);
    await expect(folded.locator('.bets-row')).toContainText('Agreement not minted yet');
    await expect(folded.locator('.bets-row__actions')).toHaveCount(0);
    // The filters: nothing is settled, and "Mine" without a wallet asks for one.
    await sheet.locator('.bets-filter__btn[data-filter="settled"]').click();
    await expect(sheet.locator('#bets-sheet-content')).toContainText('No bets match this filter.');
    await sheet.locator('.bets-filter__btn[data-filter="mine"]').click();
    await expect(sheet.locator('#bets-sheet-content')).toContainText('Connect a Solana wallet to see your bets.');
    await sheet.locator('.bets-filter__btn[data-filter="open"]').click();
    await expect(sheet.locator('.bets-row')).toHaveCount(1);
    // The sheet read the city's markets from the index, by the city id agreements are stored under
    // ('zagreb'), never the short link code ('zg'), which the API reads as an empty city.
    const marketReads = pageIndex(page).requests.filter(request => request.method === 'GET' && request.path.startsWith('/markets?'));
    expect(marketReads.some(request => /^\/markets\?city=zagreb\b/.test(request.path))).toBe(true);
    expect(marketReads.some(request => /[?&]city=zg\b/.test(request.path))).toBe(false);
  });

  test('a city with no minted agreement explains that a dated agreement is needed', async ({ mockApi: page }) => {
    // Proposed but never minted: a contest nobody can bet on is not a market.
    fileIndexedAgreement(pageIndex(page), { title: 'Unminted plan' });
    await openCity(page);
    await page.locator('#bets-button').click();
    await expect(page.locator('#bets-sheet-content')).toContainText('No markets in this city yet. Mint an agreement with a deadline to open the first one.', { timeout: 30_000 });
    await expect(page.locator('#bets-sheet .bets-contest')).toHaveCount(0);
  });

  // "How bets work" ends with the two devnet faucets a bettor needs for SOL and USDC.
  test('the How bets work links open the Solana and Circle faucets', async ({ mockApi: page }) => {
    await openCity(page);
    await page.locator('#bets-button').click();
    const how = page.locator('#bets-sheet .bets-how');
    await how.locator('> summary').click();
    await followLink(page, how.getByRole('link', { name: 'Solana faucet' }), 'https://faucet.solana.com/');
    await followLink(page, how.getByRole('link', { name: 'Circle USDC faucet' }), 'https://faucet.circle.com/');
  });

  // bets.open (js/ui/commands.js) is a palette-only command: it is the keyboard way into the sheet.
  test('the command palette Bets command opens the Bets sheet with its contests', async ({ mockApi: page }) => {
    fileContest(page);
    await openCity(page);
    await expect(page.locator('#bets-sheet')).toBeHidden();
    const palette = page.locator('.command-palette-backdrop');
    await page.keyboard.press('Meta+k');
    await expect(palette).toBeVisible();
    await page.locator('.command-palette__input').fill('Bets');
    const option = palette.locator('[data-command="bets.open"]');
    await expect(option.locator('.command-palette__label')).toHaveText('Bets');
    await option.click();
    await expect(palette).toBeHidden();
    const sheet = page.locator('#bets-sheet');
    await expect(sheet).toBeVisible();
    await expect(page.locator('#bets-button')).toHaveAttribute('aria-expanded', 'true');
    await expect(sheet.locator('.bets-contest')).toHaveCount(1, { timeout: 30_000 });
    await expect(sheet.locator('.bets-contest__title')).toHaveText('Markets for agreements over Parcel 2311');
    await expect(sheet.locator('.bets-row').first().locator('.bets-row__chance')).toContainText('YES price');
  });

  test('a devnet-USDC bet asks for a wallet first, then opens an LMSR buy form over the sheet', async ({ mockApi: page }) => {
    fileContest(page);
    await injectMockSolanaWallet(page, { publicKey: SOLANA_WALLET, providerName: 'phantom' });
    await openCity(page);
    await page.locator('#bets-button').click();
    const yes = page.locator('#bets-sheet .bets-row').first().locator('.btn-market-yes');
    await yes.click();
    await expect(page.locator('.wallet-modal-overlay')).toBeVisible();
    await page.locator('[data-wallet-connector="solana-phantom"]').click();
    await expect(page.locator('.wallet-modal-overlay')).toHaveCount(0);
    await waitForBlockchainRuntime(page, ['SolanaMarketBridge', 'solanaWeb3']);
    await yes.click();
    const dialog = page.locator('#proposalMarketOverlay');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.cb-dialog__title')).toHaveText('Bet yes');
    await expect(dialog.locator('.bets-dialog__lead')).toHaveText(QUESTION);
    await expect(page.locator('#bets-sheet')).toBeVisible();
    // The dialog is above the sheet, not behind it.
    const onTop = await page.evaluate(() => {
      const modal = document.querySelector('#proposalMarketOverlay .bets-dialog') as HTMLElement;
      const r = modal.getBoundingClientRect();
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + 10);
      return !!(el && modal.contains(el));
    });
    expect(onTop).toBe(true);
    // The LMSR quote prices all purchased shares at current inventory, with price impact.
    await dialog.locator('[data-market-amount]').fill('1');
    await expect(dialog.locator('[data-market-towin]')).toContainText('Buy');
    await expect(dialog.locator('[data-market-towin]')).toContainText('If yes wins');
    await dialog.locator('.bets-dialog__chip', { hasText: '5' }).first().click();
    await expect(dialog.locator('[data-market-amount]')).toHaveValue('5');
    await expect(dialog.locator('[data-market-towin]')).toContainText('If yes wins');
    // Back lands on the bet's overview (its question), the No button goes to the form again.
    await dialog.getByRole('button', { name: 'Back' }).click();
    await expect(dialog.locator('.cb-dialog__title')).toHaveText(QUESTION);
    await dialog.locator('.bets-dialog__footer .btn-market-no').click();
    await expect(dialog.locator('.cb-dialog__title')).toHaveText('Bet no');
  });

  // The trade receipt: the sheet stays open under the dialog, the dialog shows confirmed shares
  // and market data, and the row behind it is refreshed, marked and carries the
  // wallet's own bet. Before this, the first press in the dialog closed the sheet (an "outside click")
  // and the dialog removed itself 300 ms after confirming, so a bet ended on the bare map.
  test('a confirmed LMSR buy shows its receipt over the sheet and the changed row behind it', async ({ mockApi: page }) => {
    fileContest(page);
    await captureClipboard(page);
    await injectMockSolanaWallet(page, { publicKey: SOLANA_WALLET, providerName: 'phantom' });
    await openCity(page);
    await connectWalletByConnectorId(page, 'solana-phantom');
    await page.locator('#bets-button').click();
    await waitForBlockchainRuntime(page, ['SolanaMarketBridge', 'solanaWeb3']);
    await page.evaluate((account) => {
      const bridge = (window as any).SolanaMarketBridge;
      const market = { model: 'lmsr', asset: 'devnet-usdc', b: '100000000', qYes: '250000', qNo: '100000',
        seed: '69314720', closesAt: Math.floor(Date.parse('2026-12-31T00:00:00Z') / 1000), graceSeconds: 0,
        maxPosition: '0', paidOut: '0', creator: 'sponsor', resolved: false, outcome: null };
      (window as any).__buys = [];
      let noShares = 50000n;
      bridge.buy = async (options: any) => {
        (window as any).__buys.push({ proposal: options.proposal, side: options.side, shares: String(options.shares), maxCost: String(options.maxCost) });
        noShares += BigInt(options.shares);
        options.onStatus?.({ state: 'confirmed', signature: 'sig', explorerUrl: 'https://explorer.solana.com/tx/sig?cluster=devnet' });
        return { transactionHash: 'sig', explorerUrl: 'https://explorer.solana.com/tx/sig?cluster=devnet' };
      };
      bridge.readSummary = async () => ({ market, marketAddress: 'market', wallet: 'w', chainStatus: 'active', deadline: '2026-12-31T00:00:00Z', sponsor: 'sponsor', yes: null, no: { side: 0, amount: 50000n, claimed: false } });
      bridge.readPositions = async (requests: any[]) => ({ [requests[0].marketAddress]: { yes: null, no: { side: 0, amount: noShares, claimed: false } } });
      bridge.readStakeBalance = async () => 12_500_000n;
    }, ACCOUNT);
    const row = page.locator('#bets-sheet .bets-row').first();
    await row.locator('.btn-market-no').click();
    const dialog = page.locator('#proposalMarketOverlay');
    // The wallet's balance fills "Max".
    await expect(dialog.locator('.bets-dialog__chip', { hasText: 'Max' })).toContainText('12.5');
    await dialog.locator('[data-market-amount]').fill('0.05');
    await dialog.locator('[data-market-submit]').click();
    await expect(dialog.locator('.cb-dialog__title')).toHaveText('Bet placed');
    // The contract receives exact atomic share quantity and the quoted maximum cost.
    await expect.poll(() => page.evaluate(() => (window as any).__buys)).toHaveLength(1);
    const buy = await page.evaluate(() => (window as any).__buys[0]);
    expect(buy).toMatchObject({ proposal: ACCOUNT, side: 0, maxCost: '50000' });
    expect(BigInt(buy.shares)).toBeGreaterThan(0n);
    await expect(dialog.locator('.bets-dialog__facts')).toContainText('Shares');
    await expect(dialog.locator('.bets-dialog__facts')).toContainText('Maximum cost');
    await expect(dialog.locator('.bets-dialog__facts')).toContainText('Payout if this side wins');
    await expect(page.locator('#bets-sheet')).toBeVisible();
    await expect(row).toHaveClass(/is-updated/);
    await expect(row.locator('.bets-row__mine')).toContainText('Your bets: no 0.150074 shares');
    // The receipt carries the bet's link beside Done.
    await dialog.getByRole('button', { name: 'Copy link', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__copied)).toEqual([await expectedLink(page)]);
    await dialog.locator('[data-market-done]').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('#bets-sheet')).toBeVisible();
  });

  test('a connected wallet skips the wallet step', async ({ mockApi: page }) => {
    fileContest(page);
    await injectMockSolanaWallet(page, { publicKey: SOLANA_WALLET, providerName: 'phantom' });
    await openCity(page);
    await connectWalletByConnectorId(page, 'solana-phantom');
    await page.locator('#bets-button').click();
    await page.locator('#bets-sheet .bets-row').first().locator('.btn-market-no').click();
    await expect(page.locator('#proposalMarketOverlay')).toBeVisible();
    await expect(page.locator('#proposalMarketOverlay .cb-dialog__title')).toHaveText('Bet no');
  });

  test('finishing the initial page load preserves a stake form opened through the No button', async ({ mockApi: page }) => {
    // Hold an actual nonessential page resource at the network boundary: the icon font, which the
    // first paint requests (the logo image is lazy since f60ef1e39 and no longer delays load).
    // DOMContentLoaded and the map remain usable, while the browser's real window load event cannot
    // fire yet.
    let releaseImage!: () => void;
    const imageReady = new Promise<void>(resolve => { releaseImage = resolve; });
    await page.route('**/webfonts/fa-solid-900.woff2', async route => {
      await imageReady;
      await route.continue();
    });
    fileContest(page);
    await injectMockSolanaWallet(page, { publicKey: SOLANA_WALLET, providerName: 'phantom' });
    try {
      await openCity(page);
      await connectWalletByConnectorId(page, 'solana-phantom');
      await page.locator('#bets-button').click();
      await page.locator('#bets-sheet .bets-row').first().locator('.btn-market-no').click();
      const form = page.locator('#proposalMarketOverlay');
      await expect(form.locator('.cb-dialog__title')).toHaveText('Bet no');
      await form.locator('[data-market-amount]').fill('0.25');
      expect(await page.evaluate(() => document.readyState)).toBe('interactive');
      releaseImage();
      await page.waitForLoadState('load');
      await expect(form.locator('.cb-dialog__title')).toHaveText('Bet no');
      await expect(form.locator('[data-market-amount]')).toHaveValue('0.25');
    } finally {
      releaseImage();
    }
  });

  // A shared bet link opens the dated question, LMSR price and terms; the first-visit explainer stays out of
  // the way. "Copy link" there puts the same link (the shareable path form, with the city) on the
  // clipboard, and the rivals button leads back to the contest in the list.
  test('a bet link opens the bet dialog, which copies that link and leads back to its contest', async ({ mockApi: page }) => {
    const { contest } = fileContest(page);
    await captureClipboard(page);
    await page.goto(`/?city=zg&bets=${ACCOUNT}&reduceMotion=1`);
    const dialog = page.locator('#proposalMarketOverlay');
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#site-intro-modal')).toBeHidden();
    await expect(dialog.locator('.cb-dialog__title')).toHaveText(QUESTION);
    await expect(dialog.locator('.bets-dialog__eyebrow')).toContainText('Parcel 2311');
    await expect(dialog.locator('.bets-dialog__chance-word')).toContainText('YES price');
    const facts = dialog.locator('.bets-dialog__facts');
    await expect(facts).toContainText('Liquidity setting');
    await expect(facts).toContainText('Bet deadline');
    await expect(facts).toContainText('Pays');
    await expect(facts).toContainText('densifier-01');
    await expect(dialog.locator('.bets-dialog__rule')).toContainText('YES if this agreement executes on-chain by');
    // The pool's account and the agreement's account on the explorer.
    const links = dialog.locator('.bets-dialog__links a');
    await expect(links).toHaveCount(3);
    await expect(links.nth(1)).toHaveAttribute('href', `https://explorer.solana.com/address/${ACCOUNT}?cluster=devnet`);
    await expect(dialog.locator('.bets-dialog__footer .btn-market-yes')).toContainText('Pays 1.');
    await expect(dialog.locator('.bets-dialog__footer').getByRole('button', { name: 'Open agreement', exact: true })).toBeVisible();
    await dialog.locator('.bets-dialog__footer').getByRole('button', { name: 'Copy link' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__copied)).toEqual([await expectedLink(page)]);
    await expect(dialog.locator('.bets-dialog__contest')).toHaveText('2 agreements on overlapping ground');
    await dialog.locator('.bets-dialog__contest').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('#bets-sheet')).toBeVisible();
    await expect(page.locator(`#bets-sheet .bets-contest[data-contest-id="${contest}"]`)).toBeVisible();
    // The row's title opens the dialog again; while it is open the bet's own address stands in the
    // address bar (so a link copied from there unfurls like "Copy link"), and closing puts the app
    // address back.
    await expect.poll(() => page.evaluate(() => location.pathname)).toBe('/');
    await page.locator('#bets-sheet .bets-row__title').first().click();
    await expect(page.locator('#proposalMarketOverlay .cb-dialog__title')).toHaveText(QUESTION);
    await expect.poll(() => addressWithoutView(page)).toBe(`/bets/${ACCOUNT}?city=zg&reduceMotion=1&asset=devnet-usdc&market=${OPEN_POOL.address}`);
    await page.locator('#proposalMarketOverlay .close-circle-btn').click();
    await expect.poll(() => addressWithoutView(page)).toBe('/?city=zg&reduceMotion=1');
  });

  test('the path form of a bet link opens the dialog too', async ({ mockApi: page }) => {
    fileContest(page);
    await page.goto(`/bets/${ACCOUNT}?city=zg&reduceMotion=1`);
    await expect(page.locator('#proposalMarketOverlay .cb-dialog__title')).toHaveText(QUESTION, { timeout: 30_000 });
  });

  // The dialog's links leave the app: the pool and agreement accounts on the Solana explorer, the
  // oracle's settlement terms for this agreement and pool, and X's compose page with the bet's link.
  test('the bet dialog links open its accounts on the explorer, its settlement terms and a post on X', async ({ mockApi: page }) => {
    fileContest(page);
    await page.goto(`/?city=zg&bets=${ACCOUNT}&reduceMotion=1`);
    const dialog = page.locator('#proposalMarketOverlay');
    await expect(dialog.locator('.cb-dialog__title')).toHaveText(QUESTION, { timeout: 30_000 });
    const links = dialog.locator('.bets-dialog__links');
    await followLink(page, links.getByRole('link', { name: /Pool account/ }), `https://explorer.solana.com/address/${OPEN_POOL.address}?cluster=devnet`);
    await followLink(page, links.getByRole('link', { name: /Agreement account/ }), `https://explorer.solana.com/address/${ACCOUNT}?cluster=devnet`);
    await followLink(page, links.getByRole('link', { name: /Settlement terms/ }), url => url.pathname === '/oracle/recipes/agreement-execution-by-deadline-v1'
      && url.searchParams.get('agreement') === ACCOUNT && url.searchParams.get('market') === OPEN_POOL.address);
    const shared = await expectedLink(page);
    await followLink(page, dialog.getByRole('link', { name: 'Post on X' }), url => url.origin === 'https://x.com' && url.pathname === '/intent/post'
      && url.searchParams.get('url') === shared && /Will Plan-led infill execute/.test(url.searchParams.get('text') || ''));
    await expect(dialog).toBeVisible();
  });

  // LMSR prices remain defined even if no shares have yet been bought on the other side.
  test('one-sided LMSR inventory keeps a finite quote instead of implying certainty', async ({ mockApi: page }) => {
    fileContest(page, { ...OPEN_POOL, qNo: '0' });
    await page.goto(`/?city=zg&bets=${ACCOUNT}&reduceMotion=1`);
    await expect(page.locator('#proposalMarketOverlay .bets-dialog__chance-word')).toContainText('YES price', { timeout: 30_000 });
    await expect(page.locator('#proposalMarketOverlay .bets-dialog__chance-word')).not.toContainText('100');
    await page.locator('#proposalMarketOverlay .close-circle-btn').click();
    await page.locator('#bets-button').click();
    await expect(page.locator('#bets-sheet .bets-row__chance').first()).toContainText('YES price');
  });

  // A VOID resolution makes both sides eligible for half-share claims.
  test('a settled VOID market offers claims for both sides', async ({ mockApi: page }) => {
    fileContest(page, { ...OPEN_POOL, resolved: true, outcome: 'void' }, 'cancelled');
    await injectMockSolanaWallet(page, { publicKey: SOLANA_WALLET, providerName: 'phantom' });
    await openCity(page);
    await connectWalletByConnectorId(page, 'solana-phantom');
    await waitForBlockchainRuntime(page, ['SolanaMarketBridge', 'solanaWeb3']);
    await page.evaluate((account) => {
      const bridge = (window as any).SolanaMarketBridge;
      (window as any).__claims = [];
      const claimed = new Set<number>();
      bridge.readPositions = async (requests: any[]) => ({ [requests[0].marketAddress]: {
        yes: { side: 1, amount: 100000n, claimed: claimed.has(1) },
        no: { side: 0, amount: 200000n, claimed: claimed.has(0) },
      } });
      bridge.claim = async (options: any) => {
        (window as any).__claims.push([options.proposal, options.side]);
        claimed.add(options.side);
        options.onStatus?.({ state: 'confirmed', signature: 'sig', explorerUrl: 'https://explorer.solana.com/tx/sig?cluster=devnet' });
        return { transactionHash: 'sig', explorerUrl: 'https://explorer.solana.com/tx/sig?cluster=devnet' };
      };
    }, ACCOUNT);
    await page.locator('#bets-button').click();
    const row = page.locator('#bets-sheet .bets-row').first();
    await expect(row.locator('.bets-row__chance')).toHaveText('VOID · half paid per share', { timeout: 30_000 });
    await expect(row.locator('.bets-row__mine')).toContainText('Your bets: yes 0.1 shares');
    await expect(row.locator('.bets-row__collect .btn').first()).toHaveText('Collect yes winnings');
    await expect(row.locator('.bets-row__collect .btn')).toHaveCount(2);
    // "Mine" keeps the row; "Open" has nothing.
    await page.locator('#bets-sheet .bets-filter__btn[data-filter="mine"]').click();
    await expect(page.locator('#bets-sheet .bets-row')).toHaveCount(1);
    await page.locator('#bets-sheet .bets-filter__btn[data-filter="open"]').click();
    await expect(page.locator('#bets-sheet-content')).toContainText('No bets match this filter.');
    await page.locator('#bets-sheet .bets-filter__btn[data-filter="all"]').click();
    await page.locator('#bets-sheet .bets-row__title').first().click();
    const dialog = page.locator('#proposalMarketOverlay');
    await expect(dialog.locator('.bets-dialog__chance-word')).toHaveText('VOID · half paid per share');
    await expect(dialog.locator('.bets-dialog__mine')).toContainText('Your bets: yes 0.1 shares');
    const collectButtons = dialog.locator('.bets-dialog__collect .btn');
    await expect(collectButtons).toHaveCount(2);
    await collectButtons.nth(0).click();
    await expect.poll(() => page.evaluate(() => (window as any).__claims)).toHaveLength(1);
    await expect(dialog.locator('[data-market-dialog-status]')).toContainText('Collected');
    await expect(collectButtons).toHaveCount(1);
    await collectButtons.nth(0).click();
    await expect.poll(() => page.evaluate(() => (window as any).__claims)).toHaveLength(2);
    expect(await page.evaluate(() => (window as any).__claims)).toEqual([[ACCOUNT, 1], [ACCOUNT, 0]]);
  });

  // reclaim_seed: only the wallet that opened a resolved market sees "Take back my stake".
  test('the opener of a resolved market takes back what its payouts leave of the stake', async ({ mockApi: page }) => {
    fileContest(page, { ...OPEN_POOL, creator: SOLANA_WALLET, creatorRole: null, resolved: true, outcome: 'yes' }, 'executed');
    await injectMockSolanaWallet(page, { publicKey: SOLANA_WALLET, providerName: 'phantom' });
    await openCity(page);
    await connectWalletByConnectorId(page, 'solana-phantom');
    await waitForBlockchainRuntime(page, ['SolanaMarketBridge', 'solanaWeb3']);
    await page.evaluate(() => {
      const w = window as any;
      const bridge = w.SolanaMarketBridge;
      w.__reclaims = [];
      let left = 69_064_720n;
      bridge.readPositions = async () => ({});
      bridge.readReclaimableSeed = async () => ({ creator: w.solanaWalletManager.getState().accounts[0], resolved: true, amount: left });
      bridge.reclaimSeed = async (options: any) => {
        w.__reclaims.push([options.proposal, options.marketAddress]);
        const amount = left; left = 0n;
        options.onStatus?.({ state: 'confirmed', signature: 'sig', explorerUrl: 'https://explorer.solana.com/tx/sig?cluster=devnet' });
        return { transactionHash: 'sig', explorerUrl: 'https://explorer.solana.com/tx/sig?cluster=devnet', amount };
      };
    });
    await page.locator('#bets-button').click();
    await page.locator('#bets-sheet .bets-row__title').first().click();
    const dialog = page.locator('#proposalMarketOverlay');
    const reclaim = dialog.getByRole('button', { name: /Take back my stake \(69\.06472/ });
    await expect(reclaim).toBeVisible({ timeout: 30_000 });
    await reclaim.click();
    await expect.poll(() => page.evaluate(() => (window as any).__reclaims)).toEqual([[ACCOUNT, OPEN_POOL.address]]);
    await expect(dialog.locator('[data-market-dialog-status]')).toContainText('Took back 69.06472');
    await expect(dialog.getByRole('button', { name: /Take back my stake/ })).toHaveCount(0);
  });

  test('a bettor who did not open a resolved market is not offered its stake', async ({ mockApi: page }) => {
    fileContest(page, { ...OPEN_POOL, resolved: true, outcome: 'yes' }, 'executed');
    await injectMockSolanaWallet(page, { publicKey: SOLANA_WALLET, providerName: 'phantom' });
    await openCity(page);
    await connectWalletByConnectorId(page, 'solana-phantom');
    await waitForBlockchainRuntime(page, ['SolanaMarketBridge', 'solanaWeb3']);
    await page.evaluate(() => {
      const w = window as any;
      w.__seedReads = 0;
      w.SolanaMarketBridge.readPositions = async () => ({});
      w.SolanaMarketBridge.readReclaimableSeed = async () => { w.__seedReads += 1; return { amount: 5n }; };
    });
    await page.locator('#bets-button').click();
    await page.locator('#bets-sheet .bets-row__title').first().click();
    const dialog = page.locator('#proposalMarketOverlay');
    await expect(dialog.locator('.bets-dialog__chance-word')).toBeVisible();
    await expect(dialog.getByRole('button', { name: /Take back my stake/ })).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__seedReads)).toBe(0);
  });

  test('an independent wallet can open the first USDC market from the Bets row', async ({ mockApi: page }) => {
    await connectMarketCreator(page);
    const row = page.locator(`#bets-sheet .bets-row[data-account="${ACCOUNT}"]`).last();
    await row.getByRole('button', { name: 'Open a USDC market' }).click();
    const dialog = page.locator('#proposalMarketOverlay');
    await expect(dialog.getByLabel('Closes at (UTC)')).toBeFocused();
    await dialog.getByRole('button', { name: 'Open market', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__marketSeedCalls)).toHaveLength(1);
    await expect(dialog.getByRole('link', { name: /Pool account/ })).toHaveAttribute('href', new RegExp(SECOND_MARKET));
    await expect(page.locator(`#bets-sheet .bets-row[data-market="${SECOND_MARKET}"] .btn-market-yes`)).toBeAttached();
  });

  test('a creator chooses the public decision, record and verifier credentials before signing', async ({ mockApi: page }) => {
    await connectMarketCreator(page, true);
    await page.locator(`#bets-sheet .bets-row[data-market="${OPEN_POOL.address}"] .bets-row__title`).click();
    const dialog = page.locator('#proposalMarketOverlay');
    await dialog.getByRole('button', { name: 'Open another market' }).click();
    await selectNativeOption(dialog.getByLabel('Question type'), 'zagreb-gazette-v1/adopted');
    await fillNativeDateTime(dialog.getByLabel('Closes at (UTC)'), '2027-03-31');
    await dialog.getByLabel('Decision or plan identifier').fill('UPU Riverside');
    // The subject starts from the agreement and its land; the creator can name it otherwise.
    await expect(dialog.getByLabel('Subject name')).toHaveValue(TITLE);
    await expect(dialog.getByLabel('Public authority')).toHaveValue('City of Zagreb');
    await expect(dialog.getByLabel('Parcel IDs')).toHaveValue('HR-335614-2311');
    await dialog.getByLabel('Subject name').fill('Riverside block');
    await dialog.getByLabel('Public authority').fill('City Assembly of Zagreb');
    await dialog.getByLabel('Parcel IDs').fill('HR-335614-2311, HR-335614-2312');
    await expect(dialog.getByLabel('Permit number (optional)')).toBeHidden();
    await dialog.getByLabel('Credential public key').fill(OPEN_POOL.address);
    await dialog.getByLabel('Schema public key').fill(SOLANA_WALLET);
    // Enter on the select does not submit the form before Open market (every form, js/ui/form-enter.js).
    const form = dialog.locator('form');
    await form.evaluate((element: HTMLFormElement) => {
      element.dataset.submits = '0';
      element.addEventListener('submit', () => { element.dataset.submits = String(Number(element.dataset.submits) + 1); });
    });
    await dialog.getByLabel('Question type').press('Enter');
    await expect(form).toHaveAttribute('data-submits', '0');
    await expect(dialog.locator('form')).toContainText(/UPU Riverside.*2027/);
    await dialog.getByRole('button', { name: 'Open market', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__marketSeedCalls[0])).toMatchObject({
      proposal: ACCOUNT, wallet: SOLANA_WALLET, closesAt: Date.parse('2027-03-31T23:59:59Z') / 1000,
      external: { credential: OPEN_POOL.address, schema: SOLANA_WALLET, tuple: { milestone: 'adopted', deadline: '2027-03-31T23:59:59Z',
        subject: { jurisdiction: 'HR-ZAGREB', authority: 'City Assembly of Zagreb', label: 'Riverside block', parcelIds: ['HR-335614-2311', 'HR-335614-2312'] },
        evidence: { source: 'zagreb-gazette-v1', planId: 'UPU Riverside' } } }
    });
  });

  test('permissionless second market creation is keyboard reachable at narrow width', async ({ mockApi: page }) => {
    await connectMarketCreator(page, true);
    await page.setViewportSize({ width: 390, height: 844 });
    const first = page.locator(`#bets-sheet .bets-row[data-market="${OPEN_POOL.address}"]`);
    await first.locator('.bets-row__title').focus();
    await page.keyboard.press('Enter');
    const dialog = page.locator('#proposalMarketOverlay');
    const create = dialog.getByRole('button', { name: 'Open another market' });
    await create.focus();
    await page.keyboard.press('Enter');
    const deadline = dialog.getByLabel('Closes at (UTC)');
    await expect(deadline).toBeFocused();
    const closesAt = OPEN_POOL.closesAt + 86_400;
    await deadline.fill(new Date(closesAt * 1000).toISOString().slice(0, 16));
    await dialog.getByLabel('Liquidity b (USDC)').fill('200');
    await expect(dialog.locator('form')).toContainText(/138[.,]62/);
    await dialog.getByRole('button', { name: 'Open market', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => (window as any).__marketSeedCalls)).toEqual([
      { proposal: ACCOUNT, wallet: SOLANA_WALLET, b: '200000000', closesAt }
    ]);
    await expect(dialog.getByRole('link', { name: /Pool account/ })).toHaveAttribute('href', new RegExp(SECOND_MARKET));
    const dialogUrl = new URL(page.url());
    expect(dialogUrl.searchParams.get('market')).toBe(SECOND_MARKET);
    await page.keyboard.press('Escape');
    const funded = page.locator(`#bets-sheet .bets-row[data-account="${ACCOUNT}"][data-market]`);
    await expect(funded).toHaveCount(2);
    await expect(funded.first()).toHaveAttribute('data-market', SECOND_MARKET);
    await expect(funded.nth(1)).toContainText('Proposer');
  });
});
