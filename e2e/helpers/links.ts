// Follow an app link the way a reader does and check the address it opens. Documents on other sites and in
// new windows are answered by a stub page while the link is followed, so no test depends on another site.
import { test, expect, Locator, Page, Route } from '@playwright/test';
import { openAndClosePopup } from './controls';

type Expected = string | RegExp | ((url: URL) => boolean);

const matches = (expected: Expected) => (url: URL) =>
  typeof expected === 'string' ? url.href === expected : expected instanceof RegExp ? expected.test(url.href) : expected(url);

/**
 * Clicks `link` (a new window for target=_blank, otherwise the page itself) and waits until that window is at
 * the expected address. A destination on this site must also answer without an error status. Returns the URL.
 */
export async function followLink(page: Page, link: Locator, expected: Expected): Promise<string> {
  const appOrigin = new URL(test.info().project.use.baseURL!).origin;
  const context = page.context();
  const stub = (route: Route) => {
    const request = route.request();
    let opener = false;
    try { opener = request.frame().page() === page; } catch { /* a worker request has no frame */ }
    if (request.isNavigationRequest() && (!opener || new URL(request.url()).origin !== appOrigin)) {
      return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Link destination</title>' });
    }
    return route.fallback();
  };
  await context.route('**/*', stub);
  // The page's own routes take precedence over the context's, and a page mock that sends requests it does not
  // answer on with route.continue() (the '**/parcels**' API mock, for example) would bypass the stub; the same
  // stub on the page itself is consulted first and falls back to them for everything but the navigation.
  await page.route('**/*', stub);
  try {
    await expect(link).toBeVisible();
    const target = await link.getAttribute('target');
    let reached = '';
    const arrive = async (destination: Page) => {
      await destination.waitForURL(matches(expected), { waitUntil: 'commit', timeout: 45_000 });
      reached = destination.url();
    };
    if (target === '_blank') await openAndClosePopup(page, () => link.click(), arrive);
    else { await link.click(); await arrive(page); }
    if (new URL(reached).origin === appOrigin) {
      const response = await page.request.get(reached);
      expect(response.status(), `${reached} answers`).toBeLessThan(400);
    }
    return reached;
  } finally {
    await page.unroute('**/*', stub);
    await context.unroute('**/*', stub);
  }
}
