// An agreement minted on an EVM chain bets in its own market dialog, opened by the agreement panel's
// Bet action: the sponsor opens the market, a wallet buys on the maker's quote, and once the agreement
// has ended anyone settles it, holders collect and the sponsor takes back what is left. The bridge's
// chain calls are stubbed (Base Sepolia lists no agreement markets until they are deployed);
// everything between them and the panel is the app's own.
import type { Page } from '@playwright/test';
import { test, expect } from '../helpers/fixtures';
import { openCity } from '../helpers/runtime';
import { connectWalletByConnectorId, injectMockEvmWallet } from '../helpers/blockchain';
import { agreementPanel, closeAgreementPanel, openAgreementActions, openAgreementDecision, openAgreementsList, openListedAgreement, panelStatus, proposeOverPark } from '../helpers/agreements';

const SPONSOR = '0x1234567890abcdef1234567890abcdef12345678';
const CONTRACT = '0xa9A9a9a9a9A9a9a9a9A9A9a9a9a9A9a9A9a9a9A9';
const KEY = `0x${'5a'.repeat(32)}`;
const MAKER = '0xb8b8B8b8b8B8b8b8B8b8b8b8B8b8b8B8b8b8b8b8';
const TX = `0x${'cd'.repeat(32)}`;

// The bridge's chain reads and writes over one mutable market; each write is recorded with its amounts
// as strings (bigints do not cross page.evaluate).
async function stubMarketChain(page: Page, { markets = true } = {}) {
  await page.evaluate(({ key, maker, tx, markets }) => {
    const w = window as any;
    const bridge = w.EvmAgreementBridge;
    const deadline = Math.floor(Date.parse('2026-12-31T00:00:00.000Z') / 1000);
    const chain = w.__marketChain = {
      status: 0, writes: [] as any[],
      market: null as null | string, b: 0n, qYes: 0n, qNo: 0n, outcome: null as null | string, reclaimed: false, yes: 0n, no: 0n,
    };
    const record = () => bridge.decodeRecord({
      sponsor: w.ethers.getAddress('0x1234567890abcdef1234567890abcdef12345678'), payout: w.ethers.getAddress('0x1234567890abcdef1234567890abcdef12345678'),
      deadline, createdAt: deadline - 86_400 * 30, requiredWei: 0n, escrowWei: 0n, status: chain.status, decision: 1, openGround: false,
      lensThreshold: 1, lensConfirmed: 1, decisionAttestedAt: 0, decisionObservedAt: 0, decisionAttestation: `0x${'00'.repeat(32)}`, executedAt: 0,
      fundingToken: `0x${'00'.repeat(20)}`, requiredFunding: 0n, contributed: 0n, fundingMet: false, fundingMetAt: 0, planCidHash: `0x${'00'.repeat(32)}`,
      cid: 'cid', lenses: ['0x1234567890abcdef1234567890abcdef12345678'],
    }, key);
    const done = (extra: any) => ({ signature: tx, chainId: '84532', account: key, explorerUrl: `https://sepolia.basescan.org/tx/${tx}`, ...extra });
    w.EvmAgreementBridge = {
      ...bridge,
      read: async () => record(),
      marketContractsOf: async () => (markets ? { AgreementMarkets: '0x1', ConditionalTokens: '0x2', AgreementOutcomeReporter: '0x3', USDC: '0x4' } : null),
      marketState: async () => {
        const value = record();
        return {
          chainId: '84532', account: key, market: chain.market, b: chain.b, qYes: chain.qYes, qNo: chain.qNo, closesAt: deadline,
          tradable: Boolean(chain.market) && value.status === 'Active' && !chain.outcome, outcome: chain.outcome, reclaimed: chain.reclaimed,
          sponsor: value.sponsor, status: value.status, now: Math.floor(Date.now() / 1000), wallet: bridge.connectedWallet(), positions: { yes: chain.yes, no: chain.no },
        };
      },
      openMarket: async ({ b }: any) => { chain.writes.push({ open: String(b) }); Object.assign(chain, { market: maker, b }); return done({ market: maker, b }); },
      quoteMarket: async ({ side, shares, action }: any) => ({ side, shares, action, amount: w.Lmsr.buyCost(chain.b, chain.qYes, chain.qNo, side, shares) + 1n }),
      tradeMarket: async ({ side, shares, action, limit }: any) => {
        chain.writes.push({ trade: { side, shares: String(shares), action, limit: String(limit) } });
        chain.qYes += side === 'yes' ? shares : 0n; chain.qNo += side === 'no' ? shares : 0n;
        chain[side as 'yes' | 'no'] += shares;
        return done({ side, shares, cost: limit, position: chain[side as 'yes' | 'no'] });
      },
      settleMarket: async () => { chain.writes.push({ settle: true }); chain.outcome = chain.status === 1 ? 'yes' : 'no'; return done({ outcome: chain.outcome }); },
      redeemMarket: async () => { chain.writes.push({ redeem: true }); const payout = chain.yes; chain.yes = 0n; chain.no = 0n; return done({ payout }); },
      reclaimMarket: async () => { chain.writes.push({ reclaim: true }); chain.reclaimed = true; return done({ amount: 2_500_000n }); },
    };
  }, { key: KEY, maker: MAKER, tx: TX, markets });
}

// Opens the agreement's panel once its chain record reads `status` (the Decisions tab), on the Actions
// tab, where Bet is.
async function openAgreement(page: Page, id: string, status: string) {
  const list = await openAgreementsList(page);
  await openListedAgreement(list, id);
  await panelStatus(page, 'current');
  await openAgreementDecision(page);
  const panel = agreementPanel(page);
  await expect(panel.locator(`[data-agreement-chain-status="${status}"]`)).toBeVisible({ timeout: 30_000 });
  await openAgreementActions(page);
  return panel;
}

async function openMintedAgreement(page: Page, title: string) {
  const { id } = await proposeOverPark(page, { title, author: 'Market fixture', minted: { chain: 'evm', contract: CONTRACT, account: KEY, sponsor: SPONSOR } });
  return { id, panel: await openAgreement(page, id, 'Active') };
}

const writes = (page: Page) => page.evaluate(() => (window as any).__marketChain.writes);

test.describe('EVM agreement market', () => {
  test('the panel’s Bet opens the market dialog: the sponsor opens it, buys on the quote, then settles, collects and takes back the rest', async ({ mockApi: page }) => {
    test.setTimeout(180_000);
    await injectMockEvmWallet(page, { account: SPONSOR, chainIdHex: '0x14a34', walletKind: 'metamask' });
    await openCity(page);
    await connectWalletByConnectorId(page, 'metamask');
    await stubMarketChain(page);
    const title = 'Park agreement on Base';
    const { id } = await openMintedAgreement(page, title);
    const panel = agreementPanel(page);

    const bet = panel.locator('[data-agreement-action="bet"]');
    await expect(bet).toBeVisible({ timeout: 30_000 });
    await bet.click();
    const dialog = page.locator('.evm-market-dialog');
    await expect(dialog.locator('.cb-dialog__title')).toContainText(`Will ${title} execute by`);
    await expect(dialog).toContainText('Traded in USDC on Base Sepolia.');
    await expect(dialog.locator('.evm-market__standing')).toHaveText('The agreement sponsor can open one market with YES and NO shares.');
    // The sponsor opens it with b = 5 USDC, which takes ceil(5 · ln 2) from the wallet.
    await expect(dialog).toContainText('Opening takes 3.465736 USDC from your wallet.');
    await expect(dialog.locator('.evm-market__trade')).toBeHidden();
    await dialog.getByRole('button', { name: 'Open a USDC market', exact: true }).click();
    await expect(dialog.locator('.evm-market__status')).toHaveText('Market opened');
    // The Open button is gone with the market open: focus moves to the outcome, inside the dialog.
    await expect(dialog.locator('.evm-market__status')).toBeFocused();
    await expect(dialog.getByRole('link', { name: 'View on explorer' })).toHaveAttribute('href', `https://sepolia.basescan.org/tx/${TX}`);
    await expect(dialog.locator('.evm-market__standing')).toHaveText('50% chance of YES');
    expect(await writes(page)).toEqual([{ open: '5000000' }]);

    // A buy is quoted on the maker first; the quote is the trade's bound, and a new stake drops it.
    const buy = dialog.getByRole('button', { name: 'Buy shares', exact: true }).last();
    await expect(buy).toBeDisabled();
    await dialog.getByRole('button', { name: 'Get quote', exact: true }).click();
    const quote = dialog.locator('.evm-market__quote');
    await expect(quote).toHaveText(/^Buy [\d.]+ for at most 1(\.\d+)? USDC$/);
    await expect(buy).toBeEnabled();
    await dialog.getByLabel('Stake (USDC)').fill('2');
    await expect(quote).toHaveText('');
    await expect(buy).toBeDisabled();
    await dialog.getByLabel('Stake (USDC)').fill('1');
    await dialog.getByRole('button', { name: 'Get quote', exact: true }).click();
    const quoted = (await quote.textContent())!.match(/^Buy ([\d.]+) for at most ([\d.]+) USDC$/)!;
    await buy.click();
    await expect(dialog.locator('.evm-market__status')).toHaveText('Confirmed');
    const [, trade] = await writes(page);
    expect(trade.trade).toMatchObject({ side: 'yes', action: 'buy' });
    expect(Number(trade.trade.shares) / 1e6).toBe(Number(quoted[1]));
    expect(Number(trade.trade.limit) / 1e6).toBe(Number(quoted[2]));
    await expect(dialog.locator('.evm-market__position')).toHaveText(`Your position: ${quoted[1]} YES · 0 NO`);
    await expect(dialog.locator('.evm-market__standing')).not.toHaveText('50% chance of YES');
    await dialog.locator('.close-circle-btn').click();
    await expect(dialog).toHaveCount(0);

    // Executed: the panel reads it again and Bet stays for what is left to do.
    await page.evaluate(() => { (window as any).__marketChain.status = 1; });
    await closeAgreementPanel(page);
    await openAgreement(page, id, 'Executed');
    await panel.locator('[data-agreement-action="bet"]').click();
    await expect(dialog.locator('.evm-market__trade')).toBeHidden();
    await expect(dialog.getByRole('button', { name: 'Collect Yes winnings' })).toBeHidden();
    await dialog.getByRole('button', { name: 'Settle market', exact: true }).click();
    await expect(dialog.locator('.evm-market__standing')).toHaveText('Settled YES · executed by deadline');
    await dialog.getByRole('button', { name: 'Collect Yes winnings', exact: true }).click();
    await expect(dialog.locator('.evm-market__status')).toHaveText('Collected Yes winnings.');
    await expect(dialog.getByRole('button', { name: 'Collect Yes winnings' })).toBeHidden();
    await dialog.getByRole('button', { name: 'Take back the market’s funding', exact: true }).click();
    await expect(dialog.locator('.evm-market__status')).toHaveText('Took back 2.5 USDC.');
    await expect(dialog.getByRole('button', { name: 'Take back the market’s funding' })).toBeHidden();
    expect((await writes(page)).slice(2)).toEqual([{ settle: true }, { redeem: true }, { reclaim: true }]);
  });

  test('a chain without agreement markets offers no Bet', async ({ mockApi: page }) => {
    test.setTimeout(120_000);
    await injectMockEvmWallet(page, { account: SPONSOR, chainIdHex: '0x14a34', walletKind: 'metamask' });
    await openCity(page);
    await connectWalletByConnectorId(page, 'metamask');
    await stubMarketChain(page, { markets: false });
    const { panel } = await openMintedAgreement(page, 'Park agreement without markets');
    await expect(panel.locator('[data-agreement-action="plan"]')).toBeVisible();
    await expect(panel.locator('[data-agreement-action="bet"]')).toHaveCount(0);
  });
});
