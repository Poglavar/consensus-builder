// A garden's day played from Effects on neighbours (effects-advisor.js dayControls): Play 21 March
// measures the plot's garden through the day and shows it step by step, with a time slider, the share
// of the garden in sun before and after, and its points coloured on the map; under reduced motion Play
// steps an hour, otherwise it runs on its own until paused; Stop ends it. Frames are never awaited:
// each check reads the end state (the clock's minutes, the counts, the points' classes).
import { test, expect } from '../helpers/fixtures';
import { placeFreeformBuilding, openCity, openParcel, stubBasemapTiles, answerBlockScope } from '../helpers/runtime';

test('Play 21 March steps a garden through the day, sun before and after, and Stop ends it', async ({ mockApi: page }) => {
  await stubBasemapTiles(page);
  await openCity(page);
  await page.waitForFunction(() => Boolean((window as any).NeighbourEffectsAdvisor && (window as any).NeighbourEffects));
  await page.addScriptTag({ url: '/vendor/suncalc-1.9.0/suncalc.js' });
  // The place's guides and the assessment are answered for this design (as single-building-effects
  // does); the garden's day is the real NeighbourEffects.gardenDay over a slab south of the plot.
  await page.evaluate(() => {
    const w = window as any, advisor = w.NeighbourEffectsAdvisor, effects = w.NeighbourEffects;
    const guides = { label: 'Test guides', binding: false, garden: { date: '03-21', hours: 2, share: 0.5, ratio: 0.8 } };
    const { lngLat } = effects.projector(-0.1, 51.5);
    const rect = (x0: number, y0: number, x1: number, y1: number) => ({ type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(lngLat)] });
    const lot = { id: 'n-1', status: 'fail', direction: 'n', distanceM: 2, garden: { status: 'fail', before: 0.9, after: 0.2 } };
    advisor.guidesFor = async () => guides;
    advisor.applies = () => true;
    advisor.assess = (_design: unknown, onResult: (result: unknown) => void) => Promise.resolve().then(() => onResult({
      status: 'affected', guides, geometries: new Map([['n-1', rect(0, 30, 10, 60)]]), surveys: [], lots: [lot] }));
    advisor.gardenDayOf = async () => {
      const day = effects.sunDay(w.SunCalc, '2026-03-21', 51.5, -0.1);
      const answer = effects.gardenDay({ site: [rect(-100, 0, 110, 30)], existing: [], lot: { geometry: rect(0, 30, 10, 60) }, day, guide: guides.garden,
        proposed: [{ id: 'slab', geometry: rect(-100, 2, 110, 28), heightM: 30 }] });
      return { ...answer, timeZone: 'Europe/London', date: '03-21' };
    };
  });
  await openParcel(page, 'proposals');
  await page.locator('#parcel-info-panel .parcel-build-btn--single').click();
  await answerBlockScope(page);
  await placeFreeformBuilding(page);
  await page.getByRole('tab', { name: /^Effects on neighbours/ }).click();
  const effects = page.locator('#single-building-effects');
  // Plots start collapsed; click the plot to expand its readings and garden-day controls.
  await effects.getByRole('button', { name: 'Plot to the north, 2 m away', exact: true }).click();
  const play = effects.getByRole('button', { name: /^Animate (21 March|March 21)$/ });
  await expect(play).toBeVisible();
  await expect(effects.getByRole('button', { name: 'Stop the day', exact: true })).toBeHidden();

  // Reduced motion (the city opens with ?reduceMotion=1): the first press shows sunrise, each next one an hour on.
  await play.click();
  const clock = effects.locator('.neighbour-effects__day-clock');
  await expect(clock).toHaveAttribute('data-minutes', '0');
  await expect(clock).toContainText(/(21 March|March 21), 0?6:/);
  await expect(effects.locator('.neighbour-effects__day-totals')).toContainText(/Hours of sun on (21 March|March 21), garden average: [\d.]+ h before, [\d.]+ h after/);
  // The plot played is the plot pointed at.
  await expect(effects.getByRole('button', { name: 'Plot to the north, 2 m away', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const next = effects.getByRole('button', { name: /^Next hour of (21 March|March 21)$/ });
  for (let hour = 1; hour <= 6; hour++) await next.click();
  await expect(clock).toHaveAttribute('data-minutes', '360');
  // Around noon the slab south of the garden puts most of it in shade: sun before, lost after.
  const counts = () => page.evaluate(() => {
    const day = (window as any).NeighbourEffectsAdvisor.day();
    return day.states.reduce((all: Record<string, number>, state: string) => ({ ...all, [state]: (all[state] || 0) + 1 }), {});
  });
  const noon = await counts();
  expect(noon.lost).toBeGreaterThan(noon.sun || 0);
  await expect(effects.locator('.neighbour-effects__day-status')).toContainText(/in sun: \d+% of the garden before, \d+% after/);
  await expect(page.locator('#map-container .neighbour-effect-day--lost')).toHaveCount(noon.lost);

  // The slider moves ten minutes a step, from the keyboard.
  const slider = effects.getByRole('slider', { name: /^Time on (21 March|March 21)$/ });
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(clock).toHaveAttribute('data-minutes', '370');
  await expect(slider).toHaveAttribute('aria-valuetext', /^\d\d?:\d\d( [AP]M)?$/);

  // Stop ends it: no points, no panel, no day.
  await effects.getByRole('button', { name: 'Stop the day', exact: true }).click();
  await expect(effects.locator('.neighbour-effects__day-panel')).toBeHidden();
  await expect(page.locator('#map-container .neighbour-effect-day')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).NeighbourEffectsAdvisor.day())).toBeNull();

  // Without reduced motion Play runs the day on its own until paused.
  await page.evaluate(() => {
    const w = window as any, query = window.matchMedia.bind(window);
    w.__reducedMotion = false;
    w.matchMedia = (q: string) => (q.includes('reduced-motion') ? { matches: false } : query(q));
  });
  await play.click();
  const pause = effects.getByRole('button', { name: /^Pause (21 March|March 21)$/ });
  await expect(pause).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => Number(await clock.getAttribute('data-minutes')), { timeout: 15_000 }).toBeGreaterThan(60);
  await pause.click();
  await expect(play).toHaveAttribute('aria-pressed', 'false');
  const paused = await clock.getAttribute('data-minutes');
  await expect(effects.locator('.neighbour-effects__day-status')).toContainText(/(21 March|March 21), \d/);
  await page.waitForTimeout(700); // longer than two steps of a running day: a paused one stays put
  await expect(clock).toHaveAttribute('data-minutes', paused!);
  await effects.getByRole('button', { name: 'Stop the day', exact: true }).click();
  expect(await page.evaluate(() => (window as any).NeighbourEffectsAdvisor.day())).toBeNull();
});
