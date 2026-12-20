import { test, expect } from '../helpers/fixtures';
import { drawCorridor, openCity, showProposal, stackSection, stubBasemapTiles } from '../helpers/runtime';

test('market cost uses the saved track, supports keyboard sorting and prints all parcel pages', async ({ mockApi: page }) => {
  test.setTimeout(90_000);
  await stubBasemapTiles(page);
  let requests = 0;
  await page.route('https://zagreb.lol/api/ppv/blocks**', route => {
    requests++;
    return route.fulfill({ json: { type: 'FeatureCollection', metric: 'land', slot: 1, features: [{
      type: 'Feature', id: 'zone', properties: { value: 570, block_name: 'West', effective_date: '2026-01-01' },
      geometry: { type: 'Polygon', coordinates: [[[15, 45], [17, 45], [17, 47], [15, 47], [15, 45]]] }
    }] } });
  });
  await openCity(page);
  const id = await drawCorridor(page, 'track');
  await openCity(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await showProposal(page, id);
  const section = stackSection(page, 'designs');
  const market = section.locator('[data-design-market]');
  expect(requests).toBe(0);
  await section.getByRole('tab', { name: 'Market cost' }).press('Enter');
  await expect(market.locator('tbody tr')).toHaveCount(1, { timeout: 15_000 });
  await expect(market.locator('tbody td').last()).toHaveText('570');
  await expect(market.locator('dl')).toContainText('EUR');
  const amount = await market.locator('dd').last().innerText();
  const sort = market.getByRole('button', { name: /Market cost/ });
  await sort.press('Enter');
  await sort.press('Enter');
  await expect(sort).toBeFocused();
  await expect(market.locator('th[aria-sort="descending"]')).toContainText('Market cost');
  const expand = market.getByRole('button', { name: 'Expand table' });
  await expand.press('Enter');
  await expect(page.locator('.cb-dialog .design-market tbody')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.keyboard.press('Escape');
  await expect(expand).toBeFocused();

  // Stop immediately before the OS print dialog. Exercise the real print document and CSS.
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const el = document.querySelector<HTMLIFrameElement>('iframe.design-report-frame');
      if (!el) return;
      el.contentWindow!.print = () => { el.dataset.printed = 'true'; };
      observer.disconnect();
    });
    observer.observe(document.body, { childList: true });
  });
  await section.getByRole('tab', { name: 'Actions', exact: true }).press('Enter');
  await section.getByRole('button', { name: 'Download', exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Print or save as PDF' }).press('Enter');
  const frame = page.frameLocator('iframe.design-report-frame[data-printed]');
  await expect(frame.locator('article')).toHaveCount(2);
  const title = await page.evaluate(id => (window as any).proposalStorage.getProposal(id).title, id);
  await expect(frame.locator('header h1, header strong')).toHaveText([title, title]);
  await expect(frame.locator('header code')).toHaveText(['Local ID ' + id, 'Local ID ' + id]);
  await expect(frame.locator('figure svg')).toHaveCount(2);
  await expect(frame.locator('svg .rail-line').first()).toBeAttached();
  await expect(frame.locator('svg .number')).toHaveText('1');
  await expect(frame.locator('aside')).toContainText(amount);
  expect(requests).toBe(1);
  await page.evaluate(async id => {
    const w = window as any, record = w.proposalStorage.getProposal(id);
    const data = await w.DesignMarket.read(record);
    data.rows = Array.from({ length: 80 }, (_, i) => ({ ...data.rows[0], number: i + 1, id: 'HR-340057-' + (i + 1) }));
    const doc = document.querySelector<HTMLIFrameElement>('iframe.design-report-frame')!.contentDocument!;
    doc.body.replaceChildren();
    const revision = { ...record, title: 'River crossing '.repeat(10).trim(), description: 'Long description '.repeat(700) + 'End of text' };
    const cid = w.DesignRecord.cidOf(revision);
    revision.published = { cid, apiBase: w.DesignSync.apiBase() };
    w.DesignReport.render(doc, revision, data);
    const headers = Array.from(doc.querySelectorAll('header'));
    return headers.every(head => head.querySelector('code')?.textContent === 'CID ' + cid
      && head.firstElementChild?.textContent === revision.title && head.scrollWidth <= head.clientWidth);
  }, id).then(identified => expect(identified).toBe(true));
  await expect(frame.locator('tbody tr')).toHaveCount(80);
  await expect(frame.locator('p').last()).toContainText('End of text');
  expect(await frame.locator('table').count()).toBeGreaterThan(2);
  expect(await frame.locator('main').evaluateAll(nodes => nodes.every(node =>
    node.scrollHeight <= node.clientHeight && node.scrollWidth <= node.clientWidth))).toBe(true);
});
