// The "For sale on chain" layer: a coin on each plot and flat with an offer on chain, tagged with the
// network it reads; another network chosen without a wallet empties it and says why; a link that
// names an offer arrives with the layer on and that offer's coin marked; the Market sheet's
// "Show live offers on the map" is the same switch.
import { test, expect } from '../helpers/fixtures';
import { openCity, openParcel, parcelTab } from '../helpers/runtime';
import { waitForMapReady } from '../helpers/app';
import { openLayerSection } from '../helpers/layers';

const SELLER = '3KcgcFoHeSD7ev64Wq6G1CgmBaec6MRwzHmmqNL4s9o5';
const LISTING = 'bafkrei' + 'c'.repeat(52);
const SALE = 'bafkrei' + 'd'.repeat(52);
const plot = { kind: 'parcel', sourceId: 'dgu', id: 'HR-335754-1234', at: '45.80025,15.9822,18' };
const flat = { kind: 'flat', xrayBuilding: 'zg::buildings::tower-1', unit: '4::2', at: '45.8004,15.9825,19' };
const offer = (cid: string, asset: any, status: string) => ({ cid, status, onchain: null, content: { schema: 'property-offer/v2', city: 'zg', direction: 'sell',
  currency: 'USDC', price: '2410000', asset, expiresAt: '2030-01-01T00:00:00.000Z', proposer: SELLER, lens: { members: [], threshold: 0 }, payouts: [{ recipient: SELLER, amount: '2410000' }] } });

async function routeOffers(page: any, queries: URLSearchParams[] = []) {
  await page.route('**/property-offers?**', (route: any) => {
    queries.push(new URL(route.request().url()).searchParams);
    return route.fulfill({ json: { hasMore: false, propertyOffers: [offer(LISTING, plot, 'open'), offer(SALE, flat, 'committed')] } });
  });
  return queries;
}

test('For sale on chain shows a coin per offered plot or flat, on the network it names', async ({ mockApi: page }) => {
  const queries = await routeOffers(page);
  await openCity(page);
  await page.locator('#layers-button').click();
  await openLayerSection(page, 'parcels');
  const toggle = page.locator('#showOnchainOffersCheckbox');
  const tag = page.locator('label', { has: toggle }).locator('[data-network-tag]');
  await expect(tag).toHaveAttribute('aria-label', 'Solana Devnet');
  await expect(tag.locator('img')).toHaveAttribute('src', 'images/chains/solana.svg');
  await toggle.check();
  await expect(page.locator('.property-offer-marker')).toHaveCount(2);
  await expect(page.locator('.property-offer-marker--sell')).toHaveCount(1);
  await expect(page.locator('.property-offer-marker--committed')).toHaveCount(1);
  const last = queries[queries.length - 1];
  expect([last.get('status'), !!last.get('bbox')]).toEqual(['open,committed', true]);

  // Another network, chosen without a wallet: the tags follow it, the layer empties and says why.
  await page.evaluate(() => (window as any).openChainSelectionModal());
  await page.locator('.chain-modal .chain-option', { hasText: 'Base Sepolia' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).ReadingNetwork.get())).toBe('0x14a34');
  await expect(tag).toHaveAttribute('aria-label', 'Base Sepolia');
  await expect(tag.locator('img')).toHaveAttribute('src', 'images/chains/base.svg');
  await expect(page.locator('.property-offer-marker')).toHaveCount(0);
  await expect(page.locator('#onchain-offers-note')).toContainText('Solana Devnet');
  await expect(page.locator('label', { has: page.locator('#markMintedCheckbox') }).locator('[data-network-tag]')).toHaveAttribute('aria-label', 'Base Sepolia');

  // Back on Solana Devnet the coins return; the Market sheet's switch is the same layer.
  await page.evaluate(() => (window as any).ReadingNetwork.choose('solana-devnet'));
  await expect(page.locator('.property-offer-marker')).toHaveCount(2);
  await page.locator('#market-button').click();
  const onMap = page.locator('#market-sheet').getByRole('checkbox', { name: 'Show live offers on the map' });
  await expect(onMap).toBeChecked();
  await onMap.uncheck();
  await expect(page.locator('.property-offer-marker')).toHaveCount(0);
  await expect(toggle).not.toBeChecked();
});

test('a link that names an offer arrives with the layer on and that offer marked', async ({ mockApi: page }) => {
  await routeOffers(page);
  await page.goto(`/parcel/${plot.id}?city=zg&at=${plot.at}&offer=${LISTING}&reduceMotion=1`, { waitUntil: 'domcontentloaded' });
  await waitForMapReady(page);
  await expect(page.locator('.property-offer-marker--focused')).toHaveCount(1);
  await expect(page.locator('.property-offer-marker--focused')).toHaveClass(/property-offer-marker--sell/);
  await expect(page.locator('#showOnchainOffersCheckbox')).toBeChecked();
  // Its coin opens the plot it offers, with the offers on it.
  await page.locator('.property-offer-marker--focused').click();
  const dialog = page.locator('.cb-dialog.property-offer-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(`Plot ${plot.id}`);
  await expect(dialog.getByRole('heading', { name: 'Offers on it' })).toBeVisible();
  await expect(dialog.locator('.property-market__list li').first()).toContainText('For sale');
});

test('a plot with an offer on chain shows a coin on its Ownership tab, and the tab lists the offer', async ({ mockApi: page }) => {
  const queries = await routeOffers(page);
  await openCity(page);
  await openParcel(page);
  const tab = parcelTab(page, 'ownership-tab');
  // The tab asks for this plot's live offers by its asset hash and shows a coin while there is one.
  await expect.poll(() => queries.some(q => !!q.get('asset') && q.get('status') === 'open,committed')).toBe(true);
  await expect(tab.locator('.property-offer-coin')).toBeVisible();
  await tab.click();
  const sheet = page.locator('#ownership-content');
  await expect(sheet.getByRole('heading', { name: 'Offers on it' })).toBeVisible();
  await expect(sheet.locator('.property-market__list li').first()).toContainText('For sale');
  await expect(sheet.getByRole('button', { name: 'Put up for sale' })).toBeVisible();
});
