// X-ray on the 2D map (js/xray-2d.js): a proposed building's open storey drawn from above with its
// flats; a click chooses a flat, the bar steps the storey, and the model view opens the same building,
// flat and storey from the page address, and back.
import { test, expect } from '../helpers/fixtures';
import { openCity, createBuilding } from '../helpers/runtime';
import { openPlanningSection } from '../helpers/layers';
import { mockBuildingScene } from '../helpers/mocks/building-data';
import { selectNativeOption } from '../helpers/controls';

// Existing buildings for Built X-ray: E has storeys of its own (an estimated layout), M has a published
// floor model (its 3D block is marked `floorPlansAvailable`), both near the city's opening view.
const ring = (w: number, s: number, e: number, n: number) => [[w, s], [e, s], [e, n], [w, n], [w, s]];
const EXISTING = { id: 91002, box: [15.98290, 45.80020, 15.98320, 45.80036] };
const MODELLED = { id: 91003, box: [15.98330, 45.80020, 15.98360, 45.80036] };
function block(object_id: number, [w, s, e, n]: number[], extra = {}) {
  const at = (p: number[], z: number) => [p[0], p[1], z];
  const corners = ring(w, s, e, n).slice(0, 4);
  const walls = corners.map((p, i) => { const q = corners[(i + 1) % 4]; return [at(p, 0), at(q, 0), at(q, 12), at(p, 12), at(p, 0)]; });
  return { object_id, z_min: 0, z_max: 12, faces: [corners.concat([corners[0]]).map(p => at(p, 12)), ...walls]
    .map(coordinates => ({ type: 'Polygon', coordinates: [coordinates] })), ...extra };
}

test('Built X-ray replaces a pending source layout with the surveyed office layout', async ({ mockApi: page }) => {
  await mockBuildingScene(page);
  const office = { id: EXISTING.id, box: [15.98290, 45.80020, 15.98335, 45.80045] };
  let holdNextView = false, newRequests = 0, releaseNewView!: () => void;
  const newView = new Promise<void>(resolve => { releaseNewView = resolve; });
  await page.route('**/buildings/cell', async route => {
    const { kind, bbox } = route.request().postDataJSON();
    if (holdNextView && kind === 'near') { newRequests++; await newView; }
    const [w, s, e, n] = office.box;
    const items = kind === 'footprints' ? [{ id: office.id, height_m: 12, use: 'office',
      geometry: { type: 'Polygon', coordinates: [ring(w, s, e, n)] } }]
      : kind === 'near' ? [block(office.id, office.box)] : null;
    if (!items) return route.fallback();
    await route.fulfill({ json: { supported: true, kind, bbox, complete: true, items } });
  });
  await openCity(page);
  await page.evaluate(async id => {
    const w = window as any;
    await w.__ensureXrayModules();
    const service = w.EstimatedLayouts.page();
    const existing = service.existing;
    const client = w.HeightSurveyClient;
    const survey = new Map<string, number>();
    const isOffice = (key: string) => key.endsWith(`:${id}`);
    client.surveyFor = (feature: any) => String(feature.properties?.id) === String(id);
    client.peekHeight = (key: string) => survey.get(key) ?? null;
    client.measureAround = async (asks: { id: string }[]) => {
      await new Promise<void>(resolve => { w.__deliverOfficeSurvey = resolve; });
      const key = asks.find(ask => isOffice(ask.id))!.id;
      survey.set(key, 24);
      w.dispatchEvent(new CustomEvent('heightSurveyUpdated', { detail: { keys: [key] } }));
    };
    service.existing = async (feature: any, options: any) => {
      const result = await existing(feature, options);
      if (result?.request.heightM === 12) {
        options.signal.addEventListener('abort', () => { w.__sourceOfficeAborted = true; }, { once: true });
        await new Promise<void>(resolve => { w.__releaseSourceOffice = resolve; });
      } else if (result) {
        const layout = result.planned.slices[0].result;
        w.__surveyedOfficeLayout = { height: result.request.heightM, scheme: layout.summary.scheme, offices: layout.summary.officeStoreys };
      }
      return result;
    };
  }, office.id);
  await openPlanningSection(page, 'floor-plans');
  await page.evaluate(() => (window as any).map.setView([45.80032, 15.98312], 19, { animate: false }));
  await page.locator('#three-mode-xray').click();
  const toolbar = page.locator('#three-xray-toolbar');
  await toolbar.getByRole('button', { name: 'Built', exact: true }).press('Enter');
  await expect.poll(() => page.evaluate(() => !!(window as any).__releaseSourceOffice && !!(window as any).__deliverOfficeSurvey)).toBe(true);
  await expect(toolbar).toHaveAttribute('aria-busy', 'true');
  await page.evaluate(() => (window as any).__deliverOfficeSurvey());
  await expect.poll(() => page.evaluate(() => (window as any).__surveyedOfficeLayout)).toMatchObject({ height: 24, scheme: 'core', offices: 8 });
  await expect.poll(() => page.evaluate(() => (window as any).__sourceOfficeAborted)).toBe(true);
  await expect(page.locator('#three-mode-floor-cutaway option')).toHaveCount(8);
  await page.evaluate(() => (window as any).__releaseSourceOffice());
  await expect(toolbar).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('#three-mode-floor-cutaway option')).toHaveCount(8);
  holdNextView = true;
  await page.evaluate(() => (window as any).map.panTo([45.80032, 15.98912], { animate: false }));
  await expect.poll(() => newRequests).toBeGreaterThan(0);
  await expect(toolbar).toHaveAttribute('aria-busy', 'true');
  await expect(toolbar.locator('.three-xray-progress')).toBeVisible();
  holdNextView = false;
  releaseNewView();
  await expect(toolbar).toHaveAttribute('aria-busy', 'false');
});

test('3D X-ray shows progress for an uncached storey after the initial layout and reuses it when revisited', async ({ mockApi: page }) => {
  await mockBuildingScene(page);
  const [w, s, e, n] = MODELLED.box;
  const footprint = { type: 'Polygon', coordinates: [ring(w, s, e, n)] };
  const layout = (id: string) => ({ id, source: { url: 'https://example.test/office-model', sha256: 'fixture' }, architecture: {
    schema: 'consensus-builder.floor-architecture.v1', dimensionsM: [24, 18], wallHeightM: 2.8, slabThicknessM: .2,
    walls: [[ring(0, 0, .1, 1).slice(0, 4)]], slabs: [[ring(0, 0, 1, 1).slice(0, 4)]], landings: [], openings: [], stairs: [], railings: []
  } });
  const model = { footprint, floorPlans: { schema: 'consensus-builder.building-floor-plans.v3',
    registration: { basis: 'corners', corners: ring(w, s, e, n).slice(0, 4) }, layouts: [layout('ground'), layout('typical')],
    storeys: [0, 1, 2].map(level => ({ id: `s${level}`, level, elevationM: level * 3, elevationBasis: 'documented', layoutId: level ? 'typical' : 'ground' })) } };
  await page.route('**/buildings/cell', async route => {
    const { kind, bbox } = route.request().postDataJSON();
    const items = kind === 'footprints' ? [{ id: MODELLED.id, geometry: footprint }]
      : kind === 'near' ? [block(MODELLED.id, MODELLED.box, { floorPlansAvailable: { city: 'test-city', source: 'test-3d' } })] : null;
    if (!items) return route.fallback();
    await route.fulfill({ json: { supported: true, kind, bbox, complete: true, items } });
  });
  await page.route('**/buildings/floor-model?**', route => route.fulfill({ json: { model } }));
  await openCity(page);
  await openPlanningSection(page, 'floor-plans');
  await page.evaluate(() => (window as any).map.setView([45.80028, 15.98345], 19, { animate: false }));
  await page.locator('#three-mode-xray').click();
  await page.locator('#three-xray-built').click();
  await page.evaluate(async () => {
    const w = window as any;
    await w.__ensure3DModeStack();
    const worker = w.__threeSceneWork, forEach = worker.forEach;
    worker.forEach = async (items: any[], visit: any, options: any) => {
      if (w.__pauseXrayLayout && items[0]?.rings && items[0]?.kind === 'wall') {
        w.__pauseXrayLayout = false;
        await new Promise<void>(resolve => { w.__releaseXrayLayout = resolve; });
      }
      return forEach(items, visit, options);
    };
  });
  await page.locator('#mode-3d-toggle').click();
  await expect(page.locator('#three-container canvas')).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(([w, s, e, n]) => (window as any).applyThree3DGeoView({
    targetLat: (s + n) / 2, targetLng: (w + e) / 2, pitchRad: -1.2, range: 80 }), MODELLED.box)).toBe(true);
  const openFloor = () => page.evaluate(() => {
    const w = window as any;
    const group = w.getThreeModeInternals().scene.getObjectByName('FloorPlans')?.children.find((item: any) => item.userData.floorPlanFamily === 'existing-model');
    return group?.children.filter((storey: any) => storey.userData.cbFloorPlanFloor && storey.children.length).map((storey: any) => ({
      level: storey.userData.level, mesh: storey.children[0].uuid
    }));
  });
  await expect.poll(openFloor, { timeout: 20_000 }).toMatchObject([{ level: 2 }]);
  const top = (await openFloor())[0];
  await page.evaluate(() => {
    const w = window as any;
    const group = w.getThreeModeInternals().scene.getObjectByName('FloorPlans').children.find((item: any) => item.userData.floorPlanFamily === 'existing-model');
    return w.XrayControls.open({ scope: 'built', building: group.userData.apartmentBuilding });
  });
  const toolbar = page.locator('#three-xray-toolbar'), picker = page.getByRole('combobox', { name: 'Open storey' });
  await expect(toolbar).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(() => { (window as any).__pauseXrayLayout = true; });
  await picker.focus();
  await picker.selectOption('0');
  await expect.poll(() => page.evaluate(() => Boolean((window as any).__releaseXrayLayout))).toBe(true);
  await expect(toolbar).toHaveAttribute('aria-busy', 'true');
  await expect(toolbar.locator('.three-xray-progress')).toBeVisible();
  await expect(picker).toBeFocused();
  await page.evaluate(() => (window as any).__releaseXrayLayout());
  await expect.poll(openFloor).toMatchObject([{ level: 0 }]);
  await expect(toolbar).toHaveAttribute('aria-busy', 'false');
  await picker.selectOption('1');
  await expect.poll(openFloor).toEqual([{ level: 1, mesh: top.mesh }]);
  await expect.poll(() => new URL(page.url()).searchParams.get('storey')).toBe('1');
});

test('X-ray on the 2D map chooses a flat by a click, steps storeys, and the model view opens the same flat and storey', async ({ mockApi: page }) => {
  test.setTimeout(150_000);
  await mockBuildingScene(page);
  await openCity(page);
  const proposalId = await createBuilding(page);
  // As if published: its buildings have addresses (design::<cid>::<id>), which the page address carries
  // across views (publishing itself is covered by the design-sync specs).
  const cid = 'bafkrei' + 'b'.repeat(52);
  await page.evaluate(({ proposalId, cid }) => {
    const w = window as any;
    const proposal = w.proposalStorage.getProposal(proposalId);
    const links = w.BuildingUnitLinks, own = links.designBuildingOf;
    links.designBuildingOf = (feature: any, win: any) => (String(feature?.properties?.proposalId) === String(proposalId)
      ? links.designBuilding(cid, feature.properties.buildingIndex ?? 0) : own(feature, win));
    const find = w.getProposalByIdOrHash;
    w.getProposalByIdOrHash = (id: string) => (id === cid ? proposal : find(id));
  }, { proposalId, cid });

  await openPlanningSection(page, 'floor-plans');
  const xray = page.locator('#three-mode-xray');
  await xray.click();
  await expect(xray).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#three-xray-toolbar')).toBeVisible();
  // Proposed is on; Built (existing buildings) is the other scope offered here too.
  await expect(page.locator('#three-xray-built')).toHaveAttribute('aria-pressed', 'false');
  await page.evaluate(proposalId => {
    const w = window as any;
    const building = w.proposedBuildings.find((item: any) => String(item.properties?.proposalId) === String(proposalId));
    const [lng, lat] = w.turf.centroid(building).geometry.coordinates;
    w.map.setView([lat, lng], 20, { animate: false });
  }, proposalId);
  const flats = page.locator('path.cb-xray-flat');
  await expect.poll(() => flats.count(), { timeout: 30_000 }).toBeGreaterThan(1);

  // Hovering names the flat; a click chooses it, opens the apartments panel and writes the address.
  const box = (await flats.nth(1).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('.cb-xray-flat-tooltip')).toContainText('Apartment');
  // What the map's own click would change: the selected design and the parcel panel.
  const underneath = () => page.evaluate(() => ({ design: (window as any).ProposalSelection?.getKey?.() ?? null,
    parcelPanel: document.getElementById('parcel-info-panel')?.className ?? null }));
  const before = await underneath();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const panel = page.locator('#three-apartment-panel');
  await expect(panel).toBeVisible();
  const select = page.locator('#three-apartment-select');
  await expect(select).not.toHaveValue('');
  const unit = await select.inputValue();
  const level = Number(unit.split('::')[0]);
  await expect.poll(() => new URL(page.url()).searchParams.get('unit')).toBe(unit);
  expect(new URL(page.url()).searchParams.get('xrayBuilding')).toBe(`design::${cid}::0`);
  await expect(page.locator('path.cb-xray-flat--chosen')).toHaveCount(1);
  await expect(panel.getByRole('button', { name: 'Copy link', exact: true })).toBeEnabled();
  // The click chose the flat; it did not also select the plot or design underneath.
  expect(await underneath()).toEqual(before);

  // The bar steps the chosen building's open storey down; the address follows.
  await page.locator('#three-xray-toolbar').getByRole('button', { name: 'One storey down' }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('storey')).toBe(String(level - 1));
  await expect(page.locator('#three-mode-floor-cutaway')).toHaveValue(String(level - 1));

  // The model view opens the same building, flat and storey.
  await page.locator('#mode-3d-toggle').click();
  await expect(page.locator('#three-container canvas')).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => select.inputValue(), { timeout: 60_000 }).toBe(unit);
  await expect(page.locator('#three-mode-floor-cutaway')).toHaveValue(String(level - 1));
  await expect.poll(() => page.evaluate(() => {
    const plans = (window as any).getThreeModeInternals().scene.getObjectByName('FloorPlans');
    return plans.children.find((group: any) => group.userData?.proposalId)?.userData?.cutawayLevel;
  })).toBe(level - 1);

  // Back on the 2D map, a storey opened in the model view is the 2D map's open storey.
  await page.locator('#three-xray-toolbar').getByRole('button', { name: 'One storey down' }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('storey')).toBe(String(level - 2));
  await page.locator('#mode-2d-toggle').click();
  await expect.poll(() => page.evaluate(() => (window as any).__xray2D.snapshot().cut)).toBe(level - 2);
  await expect(page.locator('#three-mode-floor-cutaway')).toHaveValue(String(level - 2));
  await expect(select).toHaveValue(unit);
});

test('Built X-ray on the 2D map draws existing buildings from their own floor model or their estimated layout, the same flats as the model view', async ({ mockApi: page }) => {
  test.setTimeout(150_000);
  await mockBuildingScene(page);
  let model: any = null;
  await page.route('**/buildings/cell', async route => {
    const body = route.request().postDataJSON();
    const footprint = ({ id, box }: typeof EXISTING, extra = {}) => ({ id, floors: 4, building: 'yes', geometry: { type: 'Polygon', coordinates: [ring(box[0], box[1], box[2], box[3])] }, ...extra });
    const items = body.kind === 'footprints' ? [footprint(EXISTING), footprint(MODELLED)]
      : body.kind === 'near' ? [block(EXISTING.id, EXISTING.box), block(MODELLED.id, MODELLED.box, { floorPlansAvailable: { city: 'test-city', source: 'test-3d' } })]
      : null;
    if (!items) return route.fallback();
    await route.fulfill({ json: { supported: true, kind: body.kind, bbox: body.bbox, complete: true, items } });
  });
  const modelRequests: string[] = [];
  let releaseModel!: () => void;
  const modelGate = new Promise<void>(resolve => { releaseModel = resolve; });
  await page.route('**/buildings/floor-model?**', async route => {
    modelRequests.push(route.request().url());
    await modelGate;
    await route.fulfill({ json: { model } });
  });
  await openCity(page);
  // M's published model: a georeferenced plan of its footprint, as the floor-plan publication serves one.
  model = await page.evaluate(async ({ box, ring }) => {
    const w = window as any;
    await w.__ensureXrayModules();
    const feature = { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
    const planned = w.__defaultFloorPlanContext.planBuilding(feature, { turf: w.turf, generator: w.__defaultFloorPlans, parcels: [], neighbours: [],
      roads: null, heightM: 12, storeyFallbackM: 3, owner: feature, existing: true });
    return { footprint: feature.geometry, floorPlans: planned.slices[0].result.floorPlans };
  }, { box: MODELLED.box, ring: ring(MODELLED.box[0], MODELLED.box[1], MODELLED.box[2], MODELLED.box[3]) });
  expect(model.floorPlans.storeys.length).toBeGreaterThan(1);

  await openPlanningSection(page, 'floor-plans');
  await page.evaluate(() => (window as any).map.setView([45.80028, 15.98325], 16, { animate: false }));
  await page.locator('#three-mode-xray').click();
  const toolbar = page.locator('#three-xray-toolbar');
  const attachedNote = toolbar.locator('#three-xray-zoom-note');
  await expect(attachedNote).toBeVisible();
  await expect(attachedNote).toContainText('Apartments are not visible at this zoom.');
  expect(await attachedNote.textContent()).not.toContain('not applied to this map');
  const built = page.locator('#three-xray-built');
  await expect(built).toBeVisible();
  await built.click();
  await expect(built).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => new URL(page.url()).searchParams.get('xray')).toBe('built');
  await page.evaluate(() => (window as any).map.setView([45.80028, 15.98325], 19, { animate: false }));
  // Wait for E to draw first while M's model is still in flight, record E's SVG paths, then let M arrive:
  // M simply adds itself without clearing or redrawing E's existing DOM elements.
  await expect.poll(() => page.evaluate(() => (window as any).__xray2D.snapshot().entries), { timeout: 60_000 }).toBe(1);
  await expect(toolbar).toHaveAttribute('aria-busy', 'true');
  await expect(toolbar.locator('.three-xray-progress')).toBeVisible();
  const firstFlatsCount = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll('path.cb-xray-flat')];
    (window as any).__firstBuildingFlats = nodes;
    return nodes.length;
  });
  expect(firstFlatsCount).toBeGreaterThan(0);
  releaseModel();
  await expect.poll(() => page.evaluate(() => (window as any).__xray2D.snapshot().built), { timeout: 60_000 })
    .toMatchObject({ estimates: 1, models: 1 });
  await expect.poll(() => page.evaluate(() => (window as any).__xray2D.snapshot().entries), { timeout: 60_000 }).toBe(2);
  await expect(toolbar).toHaveAttribute('aria-busy', 'false');
  await expect(toolbar.locator('.three-xray-progress')).toBeHidden();
  expect(await page.evaluate(() => (window as any).__firstBuildingFlats.every((node: Element) => node.isConnected))).toBe(true);
  expect(modelRequests).toHaveLength(1);
  expect(new URL(modelRequests[0]).searchParams.get('buildingId')).toBe(String(MODELLED.id));
  const xrayNote2D = await page.locator('#three-mode-xray-note').textContent();
  expect(xrayNote2D).not.toMatch(/Storeys:|Heights and opening types|Estimated layouts use|buildings with estimated layouts/);

  // The centre of the first drawn flat inside a building's box, in page coordinates.
  const flatIn = (box: number[]) => page.evaluate(box => {
    const w = window as any;
    const [a, b] = [w.map.latLngToContainerPoint([box[1], box[0]]), w.map.latLngToContainerPoint([box[3], box[2]])];
    const map = w.map.getContainer().getBoundingClientRect();
    for (const path of document.querySelectorAll('path.cb-xray-flat')) {
      const r = path.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
      if (x >= map.x + Math.min(a.x, b.x) && x <= map.x + Math.max(a.x, b.x) && y >= map.y + Math.min(a.y, b.y) && y <= map.y + Math.max(a.y, b.y)) return { x, y };
    }
    return null;
  }, box);
  const panel = page.locator('#three-apartment-panel');
  const select = page.locator('#three-apartment-select');
  const address = () => Object.fromEntries(['xray', 'xrayBuilding', 'unit', 'storey'].map(key => [key, new URL(page.url()).searchParams.get(key)]));

  // M: its own flats, under its source address; the panel names them as apartments, not estimates.
  const inModel = await flatIn(MODELLED.box);
  expect(inModel).not.toBeNull();
  await page.mouse.click(inModel!.x, inModel!.y);
  await expect(panel).toBeVisible();
  await expect.poll(() => address().xrayBuilding).toMatch(new RegExp(`::${MODELLED.id}$`));
  await expect(page.locator('#three-xray-apartments')).toHaveAttribute('aria-label', 'Apartments');

  // E: its estimated flats.
  const inEstimate = await flatIn(EXISTING.box);
  expect(inEstimate).not.toBeNull();
  await page.mouse.click(inEstimate!.x, inEstimate!.y);
  await expect.poll(() => address().xrayBuilding).toMatch(new RegExp(`::${EXISTING.id}$`));
  await expect(page.locator('#three-xray-apartments')).toHaveAttribute('aria-label', 'Estimated apartments');
  const chosen = address();
  expect(chosen.xray).toBe('built');
  expect(chosen.unit).toMatch(/^\d+::\d+$/);
  expect(chosen.storey).toBe(chosen.unit!.split('::')[0]);
  const flats2D = await select.locator('option').evaluateAll(options => options.map((option: any) => option.value + '|' + option.textContent));
  expect(flats2D.length).toBeGreaterThan(2);

  // The model view, close to E: its own layout of E has the same flats, and the same one chosen.
  await page.locator('#mode-3d-toggle').click();
  await expect(page.locator('#three-container canvas')).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(([w, s, e, n]) => (window as any).applyThree3DGeoView({
    targetLat: (s + n) / 2, targetLng: (w + e) / 2, pitchRad: -1.2, range: 80 }), EXISTING.box)).toBe(true);
  const modelGroups = () => page.evaluate(building => ((window as any).getThreeModeInternals().scene.getObjectByName('FloorPlans')?.children || [])
    .filter((group: any) => group.userData?.apartmentBuilding === building).map((group: any) => group.userData.floorPlanFamily), chosen.xrayBuilding);
  await expect.poll(modelGroups, { timeout: 60_000 }).toEqual(['existing-suggested']);
  // A cached footprint fetch or existing-buildings refresh must not dispose and redraw already-shown 3D floor plans.
  const floorGroupUuids = () => page.evaluate(building => ((window as any).getThreeModeInternals().scene.getObjectByName('FloorPlans')?.children || [])
    .filter((group: any) => group.userData?.apartmentBuilding === building).map((group: any) => group.uuid), chosen.xrayBuilding);
  const uuidsBefore = await floorGroupUuids();
  expect(uuidsBefore.length).toBeGreaterThan(0);
  await page.evaluate(async ([w, s, e, n]) => {
    const win = window as any;
    await win.ensureBuildingFootprintsForBounds([[s, w], [n, e]]);
    win.dispatchEvent(new CustomEvent('buildingsLayerUpdated'));
    await new Promise(resolve => setTimeout(resolve, 250));
  }, EXISTING.box);
  expect(await floorGroupUuids()).toEqual(uuidsBefore);
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(select).toHaveValue(chosen.unit!);
  expect(await select.locator('option').evaluateAll(options => options.map((option: any) => option.value + '|' + option.textContent))).toEqual(flats2D);
  const xrayNote3D = await page.locator('#three-mode-xray-note').textContent();
  expect(xrayNote3D).not.toMatch(/Storeys:|Heights and opening types|Estimated layouts use|buildings with estimated layouts/);

  // Closing X-ray and inspecting an existing building in the click stack exposes its X-ray button,
  // which reopens Built X-ray on that building and closes the click stack.
  await page.locator('#three-xray-close').click();
  await expect(page.locator('#three-xray-toolbar')).toBeHidden();
  await page.locator('#mode-2d-toggle').click();
  await page.evaluate(({ id, box, ring }) => {
    const w = window as any;
    const feature = { type: 'Feature', properties: { id, object_id: id, source: 'test-footprints', floors: 4, building: 'yes' },
      geometry: { type: 'Polygon', coordinates: [ring] } };
    w.ClickStack.showBuilding(feature, String(id));
  }, { id: EXISTING.id, box: EXISTING.box, ring: ring(EXISTING.box[0], EXISTING.box[1], EXISTING.box[2], EXISTING.box[3]) });
  const buildingXray = page.locator('#click-stack button.planning-building-xray');
  await expect(buildingXray).toBeVisible();
  await expect(buildingXray).toHaveAccessibleName('X-ray');
  const inspectorText = await page.locator('#click-stack #planning-inspector').textContent();
  expect(inspectorText).not.toMatch(/Observed building|Missing measurements remain unknown/);
  const [badgeRowBox, xrayBox, builtBadgeBox] = await Promise.all([
    page.locator('#click-stack .planning-inspector__badges--built').boundingBox(),
    buildingXray.boundingBox(),
    page.locator('#click-stack .planning-inspector__badges--built .cb-badge').first().boundingBox(),
  ]);
  expect(xrayBox!.width).toBeLessThanOrEqual(badgeRowBox!.width * 0.55);
  expect(Math.abs((builtBadgeBox!.y + builtBadgeBox!.height / 2) - (xrayBox!.y + xrayBox!.height / 2))).toBeLessThan(6);
  await buildingXray.click();
  await expect(page.locator('#three-xray-toolbar')).toBeVisible();
  await expect(page.locator('#three-xray-built')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#click-stack')).toBeHidden();
});

test('X-ray Access on the 2D map redraws the estimated flats with the chosen access and keeps it in the address', async ({ mockApi: page }) => {
  test.setTimeout(150_000);
  await mockBuildingScene(page);
  // One deep existing block (about 60 m by 30 m), deep enough for either a corridor or point access.
  const DEEP = { id: 91004, box: [15.98290, 45.80020, 15.98367, 45.80047] };
  await page.route('**/buildings/cell', async route => {
    const body = route.request().postDataJSON();
    const [w, s, e, n] = DEEP.box;
    const items = body.kind === 'footprints' ? [{ id: DEEP.id, floors: 5, building: 'yes', geometry: { type: 'Polygon', coordinates: [ring(w, s, e, n)] } }]
      : body.kind === 'near' ? [block(DEEP.id, DEEP.box)] : null;
    if (!items) return route.fallback();
    await route.fulfill({ json: { supported: true, kind: body.kind, bbox: body.bbox, complete: true, items } });
  });
  await openCity(page);
  await openPlanningSection(page, 'floor-plans');
  const access = page.locator('#three-mode-suggested-access');
  await expect(access).toBeHidden();
  await page.evaluate(() => (window as any).map.setView([45.800335, 15.983285], 16, { animate: false }));
  await page.locator('#three-mode-xray').click();
  await expect(page.locator('#three-mode-xray')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#three-xray-built').click();
  await expect(page.locator('#three-xray-built')).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => (window as any).map.setView([45.800335, 15.983285], 19, { animate: false }));
  const flats = page.locator('path.cb-xray-flat');
  await expect.poll(() => flats.count(), { timeout: 60_000 }).toBeGreaterThan(1);

  // With X-ray on, the Floor plans row offers the Access of estimated layouts.
  await openPlanningSection(page, 'floor-plans');
  await expect(access).toBeVisible();
  await expect(access).toHaveValue('auto');
  const shapes = () => flats.evaluateAll(nodes => nodes.map(node => node.getAttribute('d')).sort().join('|'));
  await selectNativeOption(access, 'point');
  await expect.poll(() => new URL(page.url()).searchParams.get('access')).toBe('point');
  await expect.poll(() => page.evaluate(() => (window as any).__xray2D.snapshot().built.estimates), { timeout: 60_000 }).toBe(1);
  await expect.poll(() => flats.count(), { timeout: 60_000 }).toBeGreaterThan(1);
  const pointShapes = await shapes();

  // Corridor access gives the same building another layout, and the address carries it.
  await selectNativeOption(access, 'corridor');
  await expect.poll(() => new URL(page.url()).searchParams.get('access')).toBe('corridor');
  await expect(access).toHaveValue('corridor');
  await expect.poll(shapes, { timeout: 60_000 }).not.toBe(pointShapes);
  await expect.poll(() => flats.count()).toBeGreaterThan(1);
});
