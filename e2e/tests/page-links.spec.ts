// Purpose: every link on the standalone pages (user guides, decks, explorers, reports) goes where it says.
// Each link is clicked for real: a link within the page must reach an element with its anchor, a link to
// another page of the site must load it without an error status, and a link to another site must navigate
// (or open a window) at exactly its address. Other sites are answered by a stub page, so no test depends
// on them. The main app's links are covered by the specs of the features that show them.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from '../helpers/fixtures';
import { openAndClosePopup } from '../helpers/controls';

const FRONTEND = path.resolve(__dirname, '../../frontend');
// Pages in subfolders (the generated vocabulary) are pages of the site too; scratch, third-party and dependency
// folders are not (the same pages the control inventory in helpers/control-source.mjs lists).
const NOT_PAGES = new Set(['tmp', 'vendor', 'node_modules']);
const pagesIn = (folder: string): string[] => fs.readdirSync(path.join(FRONTEND, folder), { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? (NOT_PAGES.has(entry.name) ? [] : pagesIn(path.posix.join(folder, entry.name)))
    : entry.name.endsWith('.html') ? [path.posix.join(folder, entry.name)] : []);
const PAGES = pagesIn('').filter(name => name !== 'index.html').sort();

type Link = { index: number; href: string; target: string; download: boolean; text: string; source: string };

// Fallback content inside <video>, <audio> or <noscript> is never shown while the browser supports them,
// and an anchor with a button role is a button (its own specs press it).
const SHOWN = 'a[href]:not(video a, audio a, noscript a, [role="button"])';

async function linksOf(page: Page): Promise<Link[]> {
  return page.locator(SHOWN).evaluateAll(anchors => anchors.map((anchor, index) => ({
    index, href: (anchor as HTMLAnchorElement).href, target: anchor.getAttribute('target') || '',
    download: anchor.hasAttribute('download'), text: (anchor.textContent || anchor.getAttribute('aria-label') || '').trim().slice(0, 60),
    // The coverage server marks each link with its source site; plain runs fall back to the address.
    source: anchor.getAttribute('data-ui-control') || (anchor as HTMLAnchorElement).href,
  })));
}

// A table of records repeats one source link per row: follow each source site (or address) once.
const oncePerSource = (links: Link[]) => links.filter((link, index) => links.findIndex(other => other.source === link.source) === index);

// Documents on other origins get a stub page; scripts, styles and data keep their normal routes.
async function stubOtherSites(page: Page, appOrigin: string) {
  await page.context().route(url => url.origin !== appOrigin && /^https?:$/.test(url.protocol), async route => {
    if (route.request().isNavigationRequest()) await route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Other site</title>' });
    else await route.fallback();
  });
}

const withoutHash = (href: string) => href.split('#')[0];

for (const file of PAGES) {
  test(`every link on ${file} goes where it says`, async ({ mockApi: page, baseURL }) => {
    test.setTimeout(300_000);
    const appOrigin = new URL(baseURL!).origin;
    await stubOtherSites(page, appOrigin);
    const pageUrl = `/${file}`;
    // Pages that read their data first (the coverage report, the source explorer) show their links once it
    // has arrived; a page that keeps polling never goes idle, so this wait is bounded.
    const open = async () => { await page.goto(pageUrl); await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {}); };
    await open();
    const links = oncePerSource(await linksOf(page));
    for (const link of links) {
      await test.step(`${link.text || link.href} → ${link.href}`, async () => {
        if (page.url() !== new URL(pageUrl, appOrigin).href) await open();
        const anchor = page.locator(SHOWN).nth(link.index);
        // A link inside a closed disclosure is reached the way a reader reaches it: by opening it.
        const closed = await anchor.evaluate(a => { const list: number[] = []; for (let d = a.closest('details'); d; d = d.parentElement?.closest('details') || null) if (!(d as HTMLDetailsElement).open) list.unshift(Array.from(document.querySelectorAll('details')).indexOf(d as HTMLDetailsElement)); return list; });
        for (const index of closed) await page.locator('details').nth(index).locator(':scope > summary').click();
        // Links the page shows only after loading or choosing something are left to the specs of that feature;
        // the control coverage gate fails if none of them follows such a link.
        if (!await anchor.isVisible()) { test.info().annotations.push({ type: 'not shown on load', description: link.href }); return; }
        await anchor.scrollIntoViewIfNeeded();
        // Keyboard activation follows the link as a reader would, also for skip links shown only on focus.
        const follow = async () => { await anchor.focus(); await page.keyboard.press('Enter'); };
        const sameDocument = withoutHash(link.href) === withoutHash(page.url()) && link.href.includes('#');
        if (sameDocument) {
          const id = decodeURIComponent(link.href.split('#')[1]);
          await follow();
          await expect(page).toHaveURL(link.href);
          if (id) expect(await page.evaluate(id => !!(document.getElementById(id) || document.getElementsByName(id)[0]), id), `#${id} exists on ${file}`).toBe(true);
          return;
        }
        if (link.download) {
          // A same-origin download link: headed Chrome under the coverage harness reports no download event
          // for it (headless does), so the link is followed and the file it names must be served.
          await follow();
          const response = await page.request.get(link.href);
          expect(response.status(), `${link.href} answers`).toBeLessThan(400);
          return;
        }
        const check = async (target: Page) => {
          // A file the browser cannot show (subtitles, data) is saved instead of opened.
          const saved = target.waitForEvent('download').then(download => download.url());
          // Chrome upgrades a plain http address to https when the site offers it.
          const same = (href: string) => href === link.href || (link.href.startsWith('http:') && href === link.href.replace(/^http:/, 'https:'));
          const opened = target.waitForURL(url => same(url.href), { waitUntil: 'commit' }).then(() => target.url());
          const reached = await Promise.any([saved, opened]).catch((error: AggregateError) => { throw new Error(`${link.href} neither opened nor saved: ${error.errors.map(e => e.message.split('\n')[0]).join(' | ')}`); });
          expect(same(reached), `${link.href} opened`).toBe(true);
          if (new URL(link.href).origin === appOrigin) {
            const response = await target.request.get(link.href);
            expect(response.status(), `${link.href} answers`).toBeLessThan(400);
          }
        };
        if (link.target === '_blank') await openAndClosePopup(page, follow, check);
        else { await follow(); await check(page); }
      });
    }
  });
}
