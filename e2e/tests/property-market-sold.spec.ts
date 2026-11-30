// Where people follow property sales: the Market sheet lists settled offers with who
// bought from whom and a link to the exact flat, and an Activity row about an offer opens that offer
// and links the flat it trades.
import { test, expect } from '../helpers/fixtures';
import { openCity } from '../helpers/runtime';
import { clickSheetButton } from '../helpers/app';
import { followLink } from '../helpers/links';

const BUILDING = 'zg::buildings::tower-1';
const FLAT = { kind: 'flat', xrayBuilding: BUILDING, unit: '4::2', at: '45.80025,15.9822,19' };
const OFFER = 'bafkrei' + 'b'.repeat(52);
const BUYER = '5LU4Jvke8A7YCBVT8Wwoo4Lwu2WWoUUGjPbYoMNAEbnP';
const SELLER = '3KcgcFoHeSD7ev64Wq6G1CgmBaec6MRwzHmmqNL4s9o5';
const content = { schema: 'property-offer/v2', city: 'zg', direction: 'sell', currency: 'USDC', price: '2410000', asset: FLAT,
  expiresAt: '2026-11-29T12:00:00.000Z', proposer: SELLER, lens: { members: [], threshold: 0 }, payouts: [{ recipient: SELLER, amount: '2410000' }] };

test('Market lists sold flats with buyer, seller and a link to the flat', async ({ mockApi: page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const queries: URLSearchParams[] = [];
  await page.route('**/property-offers?**', route => {
    const query = new URL(route.request().url()).searchParams; queries.push(query);
    const sold = query.get('status') === 'settled';
    return route.fulfill({ json: { hasMore: false, propertyOffers: sold
      ? [{ cid: OFFER, status: 'settled', content, onchain: { status: 'settled', buyer: BUYER, seller: SELLER } }] : [] } });
  });
  await openCity(page);
  await clickSheetButton(page, 'market-button');
  const sheet = page.locator('#market-sheet');
  await expect(sheet).toBeVisible();
  const offers = sheet.getByRole('tabpanel', { name: 'Offers' });
  await offers.getByRole('button', { name: 'Wanted' }).click();
  await expect.poll(() => queries.at(-1)?.get('direction')).toBe('buy');
  await sheet.getByRole('tab', { name: 'Offers' }).press('ArrowRight');
  const soldTab = sheet.getByRole('tab', { name: 'Completed sales' });
  await expect(soldTab).toBeFocused();
  await expect(soldTab).toHaveAttribute('aria-selected', 'true');
  const sales = sheet.getByRole('tabpanel', { name: 'Completed sales' });
  await expect(sales.getByRole('group', { name: 'Offer type' })).toHaveCount(0);
  await expect(sales.getByRole('checkbox', { name: 'Show live offers on the map' })).toHaveCount(0);
  const row = sales.locator('.property-market__row');
  await expect(row).toContainText('Sold');
  await expect(row.getByRole('button', { name: /^Sale details:/ })).toBeVisible();
  await expect(row).toContainText(`Buyer: ${BUYER.slice(0, 4)}…${BUYER.slice(-4)}`);
  await expect(row).toContainText(`Seller: ${SELLER.slice(0, 4)}…${SELLER.slice(-4)}`);
  const link = row.getByRole('link', { name: 'View the flat in X-ray' });
  const href = new URL(await link.getAttribute('href') as string);
  expect([href.searchParams.get('xrayBuilding'), href.searchParams.get('unit')]).toEqual([BUILDING, '4::2']);
  // The link names the offer, so the map arrives with the "For sale on chain" layer marking it.
  expect(href.searchParams.get('offer')).toBe(OFFER);
  // Offers are on Solana Devnet only, and the sheet says so.
  await expect(sheet.locator('[data-network-tag]')).toHaveAttribute('aria-label', 'Solana Devnet');
  // Sold reads settled offers on either side.
  const last = queries[queries.length - 1];
  expect([last.get('status'), last.get('direction')]).toEqual(['settled', null]);
  await soldTab.press('ArrowLeft');
  await expect(offers.getByRole('button', { name: 'Wanted' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => queries.at(-1)?.get('direction')).toBe('buy');
});

for (const width of [1280, 390]) {
  test(`Market keeps its frame and tabs steady at ${width}px`, async ({ mockApi: page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const offers = Array.from('abcdefghijklmnop', char => ({ cid: `bafkrei${char.repeat(52)}`, status: 'open', content }));
    await page.route('**/property-offers?**', route => {
      const settled = new URL(route.request().url()).searchParams.get('status') === 'settled';
      return route.fulfill({ json: { hasMore: false, propertyOffers: settled ? [] : offers } });
    });
    await openCity(page);
    await clickSheetButton(page, 'market-button');
    const sheet = page.locator('#market-sheet');
    const offerPanel = sheet.getByRole('tabpanel', { name: 'Offers' });
    await expect(offerPanel.locator('.property-market__row')).toHaveCount(offers.length);
    if (width === 390) {
      const height = (await sheet.boundingBox())!.height;
      await sheet.locator(':scope > .mobile-dock-sheet-handle').press('Enter');
      await expect.poll(async () => (await sheet.boundingBox())!.height).toBeLessThan(height);
    }
    const frame = await sheet.boundingBox();
    const tabs = sheet.getByRole('tablist');
    const tabsPosition = await tabs.boundingBox();
    await tabs.getByRole('tab', { name: 'Completed sales' }).click();
    await expect(sheet.getByRole('tabpanel', { name: 'Completed sales' })).toContainText('No completed sales');
    expect(await sheet.boundingBox()).toEqual(frame);
    await tabs.getByRole('tab', { name: 'Lens', exact: true }).click();
    await expect(sheet.getByRole('button', { name: 'Edit lens' })).toBeVisible();
    expect(await sheet.boundingBox()).toEqual(frame);
    await tabs.getByRole('tab', { name: 'Offers' }).click();
    await offerPanel.locator('.property-market__row').last().scrollIntoViewIfNeeded();
    expect(await offerPanel.evaluate(panel => panel.scrollTop)).toBeGreaterThan(0);
    expect(await tabs.boundingBox()).toEqual(tabsPosition);
    expect(await sheet.boundingBox()).toEqual(frame);
  });
}

test('Market Lens distinguishes editing the saved lens from reviewing requests', async ({ mockApi: page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await openCity(page);
  await clickSheetButton(page, 'market-button');
  const sheet = page.locator('#market-sheet');
  await sheet.getByRole('tab', { name: 'Offers' }).press('End');
  const lens = sheet.getByRole('tabpanel', { name: 'Lens' });
  await expect(sheet.getByRole('tab', { name: 'Lens', exact: true })).toBeFocused();
  await expect(lens.getByRole('group', { name: 'Property' })).toHaveCount(0);
  const edit = lens.getByRole('button', { name: 'Edit lens' });
  await expect(edit).toHaveAccessibleDescription(/whose statements you trust/);
  await edit.press('Enter');
  const picker = page.locator('.lens-picker');
  const input = picker.locator('#lens-picker-paste-input');
  const savedMember = picker.locator(`[data-lens-remove="${BUYER}"]`);
  await input.fill(BUYER);
  await input.press('Enter');
  await expect(savedMember).toBeVisible();
  await picker.getByRole('button', { name: 'Done' }).press('Enter');
  await expect(edit).toBeFocused();
  await edit.press('Enter');
  await expect(savedMember).toBeVisible();
  await picker.getByRole('button', { name: 'Done' }).press('Enter');

  const requests = lens.getByRole('button', { name: 'Lens requests' });
  await expect(requests).toHaveAccessibleDescription(/If you are a lens member/);
  await requests.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Lens requests' });
  await expect(dialog).toContainText('Connect the wallet of a lens member');
  await dialog.getByRole('button', { name: 'Close', exact: true }).press('Enter');
  await expect(requests).toBeFocused();
  const fits = await sheet.locator('.property-market__panel:not([hidden])').evaluate(el => el.scrollWidth <= el.clientWidth);
  expect(fits).toBe(true);
});

test('Market switches between Map area, canonical This city and World with Show more pagination', async ({ mockApi: page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const queries: URLSearchParams[] = [];
  const bogotaOffer = {
    cid: 'bafkrei' + 'c'.repeat(52),
    status: 'open',
    content: { ...content, city: 'bogota', title: 'Chapinero loft', asset: { kind: 'parcel', id: 'CO-BOG-1', source: 'bogota-catastro', at: '4.65,-74.06,18' } },
    onchain: null
  };
  const zagrebOffer = {
    cid: 'bafkrei' + 'd'.repeat(52),
    status: 'open',
    content: { ...content, city: 'zagreb', title: 'Trešnjevka plot', asset: { kind: 'parcel', id: 'HR-ZG-2', source: 'hr-cadastre', at: '45.80,15.95,18' } },
    onchain: null
  };
  await page.route('**/property-offers?**', route => {
    const query = new URL(route.request().url()).searchParams;
    queries.push(query);
    if (!query.get('city') && !query.get('bbox')) {
      const offset = Number(query.get('offset') || 0);
      return route.fulfill({ json: offset === 0
        ? { propertyOffers: [bogotaOffer], hasMore: true, nextOffset: 1 }
        : { propertyOffers: [zagrebOffer], hasMore: false, nextOffset: null } });
    }
    return route.fulfill({ json: { propertyOffers: [], hasMore: false, nextOffset: null } });
  });
  await page.goto('/?city=zg&reduceMotion=1');
  await clickSheetButton(page, 'market-button');
  const sheet = page.locator('#market-sheet');
  await expect(sheet).toBeVisible();
  // Default scope: Map area (bbox only).
  await expect(sheet.getByRole('button', { name: 'Map area' })).toHaveAttribute('aria-pressed', 'true');
  expect(queries[queries.length - 1].get('bbox')).toBeTruthy();
  expect(queries[queries.length - 1].get('city')).toBeNull();

  // The empty area can expand directly to the city, preserving keyboard focus.
  const cityBtn = sheet.getByRole('button', { name: 'This city' });
  const shortcut = sheet.getByRole('button', { name: 'Show whole city' });
  await expect(shortcut).toBeVisible();
  await shortcut.press('Enter');
  await expect(cityBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(cityBtn).toBeFocused();
  await expect(shortcut).toBeHidden();
  await expect.poll(() => queries[queries.length - 1].get('city')).toBe('zagreb');
  expect(queries[queries.length - 1].get('bbox')).toBeNull();

  // Switch to World: omits city & bbox, shows city label on rows, and paginates with Show more.
  await sheet.getByRole('button', { name: 'World' }).click();
  await expect(sheet.locator('.property-market__row')).toHaveCount(1);
  await expect(sheet.locator('.property-market__city').first()).toContainText('Bogotá');
  const more = sheet.getByRole('button', { name: 'Show more' });
  await expect(more).toBeVisible();
  await more.click();
  await expect(sheet.locator('.property-market__row')).toHaveCount(2);
  await expect(more).toBeHidden();
});

test('an Activity row about an offer opens the offer and links the flat it trades', async ({ mockApi: page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const event = { id: 'live:homebuyer-02:1', source: 'live', ok: true, actor: { id: 'homebuyer-02', name: 'homebuyer-02', controller: 'algorithm', wallet: BUYER },
    action: { type: 'take-offer', amount: '2.41' }, entity: { type: 'property-offer', id: OFFER }, asset: FLAT, cityId: 'zg',
    message: 'homebuyer-02 took the listing of Storey 4, flat 2 at 2.41 USDC; the lens member confirms.',
    occurredAt: '2026-11-27T19:55:52.425Z', recordedAt: '2026-11-27T19:55:52.425Z', transaction: 'tx1' };
  await page.route('**/agent/activity**', route => route.fulfill({ json: { events: [event], count: 1, source: 'live' } }));
  await page.route(`**/property-offers/${OFFER}`, route => route.fulfill({ json: { cid: OFFER, status: 'committed', content, onchain: null } }));
  await openCity(page);
  const opened = await page.evaluate(() => { const w = window as any; const calls: string[] = []; w.__openedOffers = calls;
    w.PropertyOfferSync = { ...w.PropertyOfferSync, importOffer: async (cid: string) => { calls.push(cid); return { id: `local-${cid}` }; } };
    w.PropertyOfferPanel = { ...w.PropertyOfferPanel, open: (id: string) => { calls.push(id); return null; } };
    w.openActivityPanel({ view: 'events' }); return true; });
  expect(opened).toBe(true);
  const panel = page.locator('#activity-sheet');
  const row = panel.locator('.activity-entry').filter({ hasText: 'took the listing' });
  const link = row.getByRole('link', { name: 'View the flat in X-ray' });
  const href = new URL(await link.getAttribute('href') as string);
  expect([href.searchParams.get('xrayBuilding'), href.searchParams.get('unit'), href.searchParams.get('offer')]).toEqual([BUILDING, '4::2', OFFER]);
  // Its explorer link carries the logo of the network it points into.
  await expect(row.locator('a.cb-link--external .cb-chain-mark')).toHaveAttribute('aria-label', 'Solana Devnet');
  await row.getByRole('button', { name: 'Open offer' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__openedOffers)).toEqual([OFFER, `local-${OFFER}`]);
});

test('an Activity row\'s Transaction link opens the explorer and its flat link opens the flat in X-ray', async ({ mockApi: page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const event = { id: 'live:homebuyer-02:2', source: 'live', ok: true, actor: { id: 'homebuyer-02', name: 'homebuyer-02', controller: 'algorithm', wallet: BUYER },
    action: { type: 'take-offer', amount: '2.41' }, entity: { type: 'property-offer', id: OFFER }, asset: FLAT, cityId: 'zg',
    message: 'homebuyer-02 took the listing of Storey 4, flat 2 at 2.41 USDC; the lens member confirms.',
    occurredAt: '2026-11-27T19:55:52.425Z', recordedAt: '2026-11-27T19:55:52.425Z', transaction: 'tx-take-offer' };
  await page.route('**/agent/activity**', route => route.fulfill({ json: { events: [event], count: 1, source: 'live' } }));
  await openCity(page);
  await page.evaluate(() => (window as any).openActivityPanel({ view: 'events' }));
  const row = page.locator('#activity-sheet .activity-entry').filter({ hasText: 'took the listing' });
  await followLink(page, row.locator('a.cb-link--external'), 'https://explorer.solana.com/tx/tx-take-offer?cluster=devnet');
  // The flat link reloads the app on that flat in X-ray, with the offer's coin shown on it.
  await followLink(page, row.getByRole('link', { name: 'View the flat in X-ray' }), url =>
    url.searchParams.get('xrayBuilding') === BUILDING && url.searchParams.get('unit') === '4::2' && url.searchParams.get('offer') === OFFER);
});
