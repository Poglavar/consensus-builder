// The parcel panel's Tools tab reads the parcel's anchor on the reading network (the connected wallet's
// network, else the reader's choice, Solana Devnet by default): a Solana cluster's parcel_nft program,
// or an EVM chain's ParcelAnchor registry, which "Mint anchor" then anchors in with the Ethereum
// wallet. It links the anchor on the explorer; "Mint anchor" is off once it exists. There is no
// Claim: parcel anchors are ownerless, so nothing is claimed.
import { test, expect } from '../helpers/fixtures';
import { openCity, openParcel } from '../helpers/runtime';
import { followLink } from '../helpers/links';
import { connectWalletByConnectorId, injectMockEvmWallet, injectMockSolanaWallet, stubSolanaParcelMint, waitForBlockchainRuntime } from '../helpers/blockchain';

// The bridge's registry calls are stubbed (Base Sepolia lists no ParcelAnchor until it is deployed);
// everything between them and the panel is the app's own.
const REGISTRY = '0xacACacACacACacACacACacACacACacACacACacAC';
const ANCHOR_TX = `0x${'ab'.repeat(32)}`;
async function stubAnchorRegistry(page, { anchored }) {
  await page.evaluate(({ registry, tx, anchored }) => {
    const w = window as any;
    w.__anchorReads = [];
    w.__anchorWrites = [];
    let isAnchored = anchored;
    w.EvmAgreementBridge = {
      ...w.EvmAgreementBridge,
      anchorRegistryOf: async (chainId: string) => (chainId === '84532' ? registry : null),
      anchoredOn: async (chainId: string, parcelIds: string[]) => { w.__anchorReads.push({ chainId, parcelIds }); return parcelIds.map(() => isAnchored); },
      anchor: async ({ parcelIds, chainId }: { parcelIds: string[], chainId: string }) => {
        w.__anchorWrites.push({ chainId, parcelIds });
        isAnchored = true;
        return { chainId, registry, anchored: parcelIds.map(parcelId => ({ parcelId, signature: tx })), alreadyAnchored: [], skipped: [], explorerUrl: null };
      }
    };
  }, { registry: REGISTRY, tx: ANCHOR_TX, anchored });
}

test('with an Ethereum wallet on Base Sepolia, the anchor status reads its registry and Mint anchor anchors there', async ({ mockApi: page }) => {
  await injectMockEvmWallet(page, { chainIdHex: '0x14a34', walletKind: 'metamask' });
  await openCity(page);
  await connectWalletByConnectorId(page, 'metamask');
  await stubAnchorRegistry(page, { anchored: false });
  await openParcel(page, 'tools');
  const status = page.locator('#parcelMintStatus');
  await expect(status.getByRole('button', { name: 'No anchor minted yet' })).toBeVisible();
  const reads = await page.evaluate(() => (window as any).__anchorReads);
  expect(reads.at(-1).chainId).toBe('84532');
  const parcelId = reads.at(-1).parcelIds[0];

  await page.locator('#mintAndClaimButton').click();
  const dialog = page.locator('.parcel-mint-modal');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Base Sepolia');
  await expect(dialog.getByText('Anchor registry')).toBeVisible();
  await expect(dialog.getByRole('link', { name: REGISTRY })).toHaveAttribute('href', `https://sepolia.basescan.org/address/${REGISTRY}`);
  await dialog.getByRole('button', { name: 'Mint anchor', exact: true }).click();
  const success = page.locator('#parcel-mint-success-modal');
  await expect(success).toContainText('The parcel’s anchor is minted.');
  await expect(success.getByRole('link', { name: 'View on explorer' })).toHaveAttribute('href', `https://sepolia.basescan.org/tx/${ANCHOR_TX}`);
  expect(await page.evaluate(() => (window as any).__anchorWrites)).toEqual([{ chainId: '84532', parcelIds: [parcelId] }]);
});

test('with an Ethereum wallet, an anchored parcel links its chain\'s registry and anchoring is off', async ({ mockApi: page }) => {
  await injectMockEvmWallet(page, { chainIdHex: '0x14a34', walletKind: 'metamask' });
  await openCity(page);
  await connectWalletByConnectorId(page, 'metamask');
  await stubAnchorRegistry(page, { anchored: true });
  await openParcel(page, 'tools');
  const status = page.locator('#parcelMintStatus');
  await followLink(page, status.getByRole('link', { name: 'Anchor minted on Base Sepolia' }), `https://sepolia.basescan.org/address/${REGISTRY}`);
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
