// The parcel panel's Tools tab reads the parcel's anchor on Solana (the connected Solana wallet's
// cluster, else devnet; the EVM ParcelNFT is retired) and links the anchor on the explorer; "Mint
// anchor" is off once it exists. There is no Claim: parcel anchors are ownerless, so nothing is claimed.
import { test, expect } from '../helpers/fixtures';
import { openCity, openParcel } from '../helpers/runtime';
import { followLink } from '../helpers/links';
import { connectWalletByConnectorId, injectMockEvmWallet, injectMockSolanaWallet, stubSolanaParcelMint, waitForBlockchainRuntime } from '../helpers/blockchain';

test('with only an EVM wallet, the anchor status reads the Solana anchor on devnet', async ({ mockApi: page }) => {
  const ANCHOR = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';
  await injectMockEvmWallet(page, { chainIdHex: '0x14a34', walletKind: 'metamask' });
  await openCity(page);
  await connectWalletByConnectorId(page, 'metamask');
  // Only the read is stubbed: the anchor is looked up on Solana devnet with no Solana wallet.
  await page.evaluate(anchor => {
    const w = window as any;
    w.__anchorReads = [];
    w.SolanaChainDataLoader.getParcelMintStatus = async (parcelId: string, programId: string, cluster: string) => {
      w.__anchorReads.push({ parcelId, programId, cluster });
      return { minted: true, tokenId: anchor };
    };
  }, ANCHOR);
  await openParcel(page, 'tools');
  const status = page.locator('#parcelMintStatus');
  await followLink(page, status.getByRole('link', { name: 'Anchor minted on Solana' }), `https://explorer.solana.com/address/${ANCHOR}?cluster=devnet`);
  expect(await page.evaluate(() => (window as any).__anchorReads.map((read: any) => read.cluster))).toContain('devnet');
  await expect(page.locator('#mintAndClaimButton')).toBeDisabled();
});

// A Solana wallet reads the parcel's ownerless parcel_nft anchor instead of an ERC-721 token.
test('with a Solana wallet, the anchor status links the parcel anchor account and anchoring is off', async ({ mockApi: page }) => {
  const ANCHOR = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';
  await injectMockSolanaWallet(page, { publicKey: 'Cp886ML2Ja4FF3SMmyUeW16rRGsLrBcRW8kfWS1VfN7W', providerName: 'phantom' });
  await openCity(page);
  await connectWalletByConnectorId(page, 'solana-phantom');
  await waitForBlockchainRuntime(page, ['SolanaChainDataLoader', 'SolanaParcelClient', 'solanaWeb3']);
  await stubSolanaParcelMint(page, { alreadyMinted: true, tokenId: ANCHOR });
  await openParcel(page, 'tools');
  const status = page.locator('#parcelMintStatus');
  await followLink(page, status.getByRole('link', { name: 'Anchor minted on Solana' }), `https://explorer.solana.com/address/${ANCHOR}?cluster=devnet`);
  expect(await page.evaluate(() => typeof (window as any).ethers)).toBe('undefined');
  await expect(page.locator('#mintAndClaimButton')).toBeDisabled();
  await expect(page.locator('#tools-tab').getByRole('button', { name: /claim/i })).toHaveCount(0);
});
