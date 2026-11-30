// Design information and parcel tools: area metrics, input references, and parcel minting. Consent, payout terms, owner offers, support and
// the design's market card left the design with M2 (plan-design-agreement.md): decisions are an
// agreement's, and only agreements are minted besides parcel anchors (M3).
import { test, expect } from '../helpers/fixtures';
import { waitForMapReady } from '../helpers/app';
import { openCity, openParcel, showProposal, PARCEL_ID, showProposalTab } from '../helpers/runtime';
import { followLink } from '../helpers/links';
import { connectWalletByConnectorId, injectMockSolanaWallet, stubSolanaParcelMint, waitForBlockchainRuntime } from '../helpers/blockchain';

const SOLANA_WALLET = '7xKXtg2CWYcy6EH8d9xvPht4JyhV46Lxgq6vN6hS9wZT';
const PARCEL_PROGRAM = '4zadC1FgWPQLv6qv66mjEBthBqTvrmxL5oDcHQzNtkV1';

async function expandProposalDetails(page: import('@playwright/test').Page): Promise<void> {
  const expand = page.locator('#proposal-details-panel').getByRole('button', { name: 'Expand', exact: true });
  if (await expand.isVisible()) await expand.click();
}

test.describe('Proposal actions @features', () => {
  test('area metrics distinguish site area, partial source sums and unknown measurements', async ({ mockApi: page }) => {
    await openCity(page);
    await page.evaluate(() => (window as any).i18n.setLanguage('en'));
    const ids = await page.evaluate(parcelId => {
      const w = window as any;
      const base = { goal: 'as-is', lifecycleStatus: 'Active' };
      const site = { type: 'Polygon', coordinates: [[[0,0],[0.001,0],[0.001,0.001],[0,0.001],[0,0]]] };
      return {
        partial: w.proposalStorage.addProposal({ ...base, title: 'Site and source areas', site, cadastreParcelIds: [parcelId, 'area-unloaded'] }),
        unknown: w.proposalStorage.addProposal({ ...base, title: 'Unknown source area', cadastreParcelIds: ['area-unloaded'] })
      };
    }, PARCEL_ID);
    const areas = await page.evaluate(({ partial, unknown }) => {
      const w = window as any;
      const partialProposal = w.proposalStorage.getProposal(partial);
      const sources = w.getProposalAreaMap(partialProposal);
      return { sourceTotal: sources.totalArea, sourceCount: sources.sourceCount, declaredCount: sources.declaredCount,
        primary: w.computeProposalMetrics(partialProposal).area,
        unknown: w.computeProposalMetrics(w.proposalStorage.getProposal(unknown)).area,
        withoutSite: w.computeProposalMetrics({ ...partialProposal, site: null }).area };
    }, ids);
    expect(areas).toMatchObject({ sourceTotal: null, sourceCount: 1, declaredCount: 2, unknown: null, withoutSite: null });
    expect(areas.primary).toBeGreaterThan(12000);
    await showProposal(page, ids.partial);
    await expandProposalDetails(page);
    // Info shows the site area, or the available source area with its coverage.
    const site = page.locator('[data-proposal-area-basis="site"]');
    const sources = page.locator('[data-proposal-area-basis="source-parcels-overview"]');
    await expect(site.locator('.metric-label')).toHaveText('Site area:');
    await expect(site.locator('.metric-value')).toContainText('m²');
    const siteArea = Number((await site.locator('.metric-value').innerText()).replace(/[^\d]/g, ''));
    expect(siteArea).toBeGreaterThan(12000);
    expect(siteArea).toBeLessThan(12500);
    await expect(sources).toHaveCount(0);
    await showProposal(page, ids.unknown);
    await expandProposalDetails(page);
    await showProposalTab(page, 'overview');
    await expect(site).toHaveCount(0);
    await expect(sources.locator('.metric-value')).toHaveText('—');
    await expect(page.locator('.proposal-area-coverage')).toHaveText('Areas available for 0 of 1 declared references.');
  });

  test('unloaded source references are not presented as removed parcels', async ({ mockApi: page }) => {
    await openCity(page);
    await page.evaluate(() => (window as any).i18n.setLanguage('en'));
    const id = await page.evaluate(parcelId => {
      const w = window as any;
      return w.proposalStorage.addProposal({ title: 'Source reference states', goal: 'parcel-layout', parcelLayout: { plots: [] }, lifecycleStatus: 'Active',
        cadastreParcelIds: [parcelId, 'source-not-loaded'] });
    }, PARCEL_ID);
    await showProposal(page, id);
    await expandProposalDetails(page);
    await showProposalTab(page, 'inputs');
    const rows = page.locator('#proposal-details-panel .proposal-parcel-row');
    const source = page.locator('#proposal-details-panel .proposal-parcel-row[data-parcel-id="source-not-loaded"]');
    await expect(source).toHaveAttribute('data-reference-state', 'unloaded');
    await expect(source.locator('.parcel-status')).toHaveText('Source geometry not loaded');
    await expect(source).not.toHaveAttribute('data-parcel-replaced', 'true');
    await expect(source).not.toContainText('Single owner');
    await expect(rows.filter({ hasText: 'Removed' })).toHaveCount(0);
    await expect(page.locator(`#proposal-details-panel .proposal-parcel-row[data-parcel-id="${PARCEL_ID}"]`))
      .toHaveAttribute('data-reference-state', 'available');
  });

  test('parcel tools keep minting unavailable until a wallet is connected', async ({ mockApi: page }) => {
    await openCity(page);
    await openParcel(page, 'tools');
    const mint = page.locator('#mintAndClaimButton');
    await expect(mint).toBeVisible();
    await expect(mint).toBeDisabled();
  });

  test('parcel anchor status retries a failed read and restores its control', async ({ mockApi: page }) => {
    await injectMockSolanaWallet(page, { publicKey: SOLANA_WALLET, providerName: 'phantom' });
    await openCity(page);
    await connectWalletByConnectorId(page, 'solana-phantom');
    await waitForBlockchainRuntime(page, ['SolanaChainDataLoader', 'SolanaParcelClient', 'solanaWeb3']);
    await stubSolanaParcelMint(page, { parcelProgramId: PARCEL_PROGRAM });
    await page.evaluate(() => {
      const w = window as any;
      w.__nftReadCalls = 0;
      w.SolanaChainDataLoader.getParcelMintStatus = async () => {
        w.__nftReadCalls++;
        if (w.__nftReadCalls === 1) throw new Error('NFT read temporarily unavailable');
        await new Promise(resolve => { w.__completeNftRead = resolve; });
        return { minted: false };
      };
    });
    await openParcel(page, 'tools');
    const retry = page.getByRole('button', { name: /Couldn’t check the anchor/ });
    await expect(retry).toBeVisible();
    await retry.click();
    await expect.poll(() => page.evaluate(() => (window as any).__nftReadCalls)).toBe(2);
    const busy = page.getByRole('button', { name: /Checking the anchor/ });
    await expect(busy).toHaveAttribute('aria-busy', 'true');
    await expect(busy).toHaveClass(/cb-busy/);
    await page.evaluate(() => (window as any).__completeNftRead());
    await expect(page.getByRole('button', { name: /No anchor minted yet/ })).toBeEnabled();
  });

  test('a connected wallet anchors the parcel from the parcel tools dialog and receives a confirmed transaction', async ({ mockApi: page }) => {
    await injectMockSolanaWallet(page, { publicKey: SOLANA_WALLET, providerName: 'phantom' });
    await openCity(page);
    await connectWalletByConnectorId(page, 'solana-phantom');
    await waitForBlockchainRuntime(page, ['SolanaChainDataLoader', 'SolanaParcelClient', 'solanaWeb3']);
    await stubSolanaParcelMint(page, { parcelProgramId: PARCEL_PROGRAM });

    // Nothing is uploaded: the anchor's URI is the parcel's page. RPC instruction creation, wallet
    // signing, sending and confirmation remain on their normal production code paths.
    const uploads: string[] = [];
    page.on('request', request => { if (/\/metadata(\?|$)/.test(new URL(request.url()).pathname)) uploads.push(request.url()); });
    await openParcel(page, 'tools');
    const mint = page.locator('#mintAndClaimButton');
    await expect(mint).toBeEnabled();
    await mint.click();
    const mintDialog = page.locator('.parcel-mint-modal');
    await expect(mintDialog).toBeVisible();
    await mintDialog.locator('.parcel-mint-close').click();
    await expect(mintDialog).toBeHidden();
    await expect(mint).toBeEnabled();
    await mint.click();
    await expect(mintDialog).toBeVisible();
    // The paying wallet opens on the chain's explorer.
    await followLink(page, mintDialog.getByRole('link', { name: new RegExp(SOLANA_WALLET) }), `https://explorer.solana.com/address/${SOLANA_WALLET}?cluster=devnet`);
    await mintDialog.getByRole('button', { name: 'Mint anchor', exact: true }).click();

    const success = page.locator('#parcel-mint-success-modal');
    await expect(success).toBeVisible({ timeout: 15000 });
    await expect(success).toContainText('The parcel’s anchor is minted');
    expect(uploads).toEqual([]);
    await followLink(page, success.getByRole('link', { name: /View on explorer/ }), 'https://explorer.solana.com/tx/5N2o4X1mockSignature?cluster=devnet');
    await success.getByRole('button', { name: 'OK', exact: true }).click();
    await expect(success).toBeHidden();
  });

  // Anchoring (solana/parcel-mint.js) asks the chain first: an anchor already there is reported with no
  // transaction, and the cached status is refreshed from what the chain said.
  test('SolanaParcelAnchors skips a parcel that is already anchored and caches the result', async ({ mockApi: page }) => {
    await injectMockSolanaWallet(page, { publicKey: SOLANA_WALLET, providerName: 'phantom' });
    await page.goto('/');
    await waitForMapReady(page);
    await connectWalletByConnectorId(page, 'solana-phantom');
    await waitForBlockchainRuntime(page, ['SolanaChainDataLoader', 'SolanaParcelClient', 'solanaWeb3']);
    await stubSolanaParcelMint(page, { alreadyMinted: true, parcelProgramId: PARCEL_PROGRAM, tokenId: PARCEL_PROGRAM });

    const result = await page.evaluate(async programId => {
      const w = window as any;
      const sends: string[] = [];
      const connection = w.SolanaChainDataLoader.getConnection('devnet');
      const send = connection.sendRawTransaction;
      connection.sendRawTransaction = async (...args: unknown[]) => { sends.push('send'); return send(...args); };
      const setCalls: unknown[][] = [];
      const originalSet = w.SolanaChainDataLoader.setParcelMintStatusCache;
      w.SolanaChainDataLoader.setParcelMintStatusCache = (...args: unknown[]) => { setCalls.push(args); return args; };
      try {
        const minted = await w.SolanaParcelAnchors.anchorParcels(['HR-335754-1234'], { programId, cluster: 'devnet' });
        return { minted, setCalls, sends };
      } finally {
        w.SolanaChainDataLoader.setParcelMintStatusCache = originalSet;
      }
    }, PARCEL_PROGRAM);

    expect(result.minted).toMatchObject({ transactions: [], alreadyAnchored: ['HR-335754-1234'], anchoredParcelIds: ['HR-335754-1234'], skipped: [] });
    // Nothing was sent: the anchor exists.
    expect(result.sends).toEqual([]);
    expect(result.setCalls).toHaveLength(1);
    expect(result.setCalls[0].slice(0, 3)).toEqual(['HR-335754-1234', PARCEL_PROGRAM, 'devnet']);
    expect(result.setCalls[0][3]).toMatchObject({ minted: true });
  });
});
