import { Page } from '@playwright/test';
import { test, expect } from '../helpers/fixtures';
import { openCity, createBuilding } from '../helpers/runtime';
import { openPlanningSection } from '../helpers/layers';
import { mockBuildingScene } from '../helpers/mocks/building-data';

async function enter3D(page: Page) {
  await page.locator('#mode-3d-toggle').click();
  await expect(page.locator('#three-container canvas')).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => !!(window as any).getThreeModeInternals?.()?.scene)).toBe(true);
}

async function openXray(page: Page) {
  await openPlanningSection(page, 'floor-plans');
  await page.locator('#three-mode-xray').click();
  await expect(page.locator('#planning-views')).toBeHidden();
  await expect(page.locator('#three-xray-toolbar')).toHaveAttribute('aria-label', 'X-ray');
  await page.locator('#three-xray-proposed').click();
  await expect.poll(() => page.evaluate(() => {
    const plans = (window as any).getThreeModeInternals().scene.getObjectByName('FloorPlans');
    return plans?.children.filter((group: any) => group.userData?.proposalId).length || 0;
  }), { timeout: 30_000 }).toBeGreaterThan(0);
}

async function closeSheets(page: Page) {
  for (const close of await page.locator('.map-sheet:visible [data-sheet-close]').all()) {
    await close.focus();
    await close.press('Enter');
  }
  await expect(page.locator('.map-sheet:visible')).toHaveCount(0);
}

// Use a polygon from the rendered floor plan itself, rather than a guessed canvas coordinate.
// Floor plans start hidden whenever they are (re)built, until the next frame's level-of-detail
// pass shows them, so the visible floor is found and projected in one read, polled until it exists.
async function apartmentPoint(page: Page) {
  let point = null as { x: number, y: number } | null;
  await expect.poll(async () => (point = await page.evaluate(() => {
    const w = window as any;
    const { scene, camera, renderer } = w.getThreeModeInternals();
    const visibleFloors = (group: any) => group.children.filter((item: any) => item.visible && item.userData?.cbFloorPlanFloor && item.userData.apartmentRegions?.length);
    const group = scene.getObjectByName('FloorPlans')?.children.find((item: any) => item.userData?.proposalId && visibleFloors(item).length);
    if (!group) return null;
    const floor = visibleFloors(group).at(-1);
    const ring = floor.userData.apartmentRegions[0].polygons[0][0];
    const local = new w.THREE.Vector3(
      ring.reduce((sum: number, point: number[]) => sum + point[0], 0) / ring.length,
      ring.reduce((sum: number, point: number[]) => sum + point[1], 0) / ring.length,
      (floor.userData.apartmentRegions[0].elevationM || 0) + 0.04,
    );
    floor.localToWorld(local);
    const ndc = local.project(camera), rect = renderer.domElement.getBoundingClientRect();
    return { x: rect.left + (ndc.x + 1) * rect.width / 2, y: rect.top + (1 - ndc.y) * rect.height / 2 };
  }))).not.toBeNull();
  return point!;
}

// Project a point on the rendered outer wall at the top storey. This keeps the regression tied to
// the actual façade and camera rather than to a canvas coordinate that changes with viewport size.
async function storeyDragPoints(page: Page) {
  return page.evaluate(() => {
    const w = window as any, { scene, camera, renderer } = w.getThreeModeInternals();
    const group = scene.getObjectByName('FloorPlans').children.find((item: any) => item.userData?.proposalId);
    const ring = group.userData.outlineRings[0];
    const cameraLocal = camera.position.clone();
    group.worldToLocal(cameraLocal);
    const edge = ring.slice(0, -1).map((point: number[], index: number) => {
      const next = ring[(index + 1) % (ring.length - 1)];
      const midpoint = [(point[0] + next[0]) / 2, (point[1] + next[1]) / 2];
      return { midpoint, distance: (midpoint[0] - cameraLocal.x) ** 2 + (midpoint[1] - cameraLocal.y) ** 2 };
    }).sort((a: any, b: any) => a.distance - b.distance)[0].midpoint;
    const floors = group.children.filter((item: any) => item.userData?.cbFloorPlanFloor).sort((a: any, b: any) => a.userData.level - b.userData.level);
    const rect = renderer.domElement.getBoundingClientRect();
    const project = (floor: any, fraction: number) => {
      const point = group.localToWorld(new w.THREE.Vector3(edge[0], edge[1], floor.position.z + floor.userData.heightM * fraction));
      const ndc = point.project(camera);
      return { x: rect.left + (ndc.x + 1) * rect.width / 2, y: rect.top + (1 - ndc.y) * rect.height / 2 };
    };
    const below = floors.at(-2);
    return { start: project(floors.at(-1), 0.35), end: project(below, 0.5), expectedLevel: below.userData.level };
  });
}

test('a private proposed residential building selects apartments in X-ray without a building outline', async ({ mockApi: page }) => {
  test.setTimeout(90_000);
  await mockBuildingScene(page);
  await openCity(page);
  const designId = await createBuilding(page);
  await enter3D(page);

  // This is the requested ghost-only state: proposed is visible as a ghost and existing is off.
  await page.evaluate(() => (window as any).PlanningViews.configure('proposed', 'ghost'));
  await page.evaluate(() => (window as any).PlanningViews.configure('existing', 'off'));
  await openXray(page);
  await expect(page.locator('#three-xray-proposed')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#three-xray-built')).toHaveAttribute('aria-pressed', 'false');
  await expect(page).toHaveURL(/xray=proposed/);
  await closeSheets(page);
  await page.evaluate(() => {
    const w = window as any;
    const group = w.getThreeModeInternals().scene.getObjectByName('FloorPlans').children.find((g: any) => g.userData.proposalId);
    const [targetLng, targetLat] = group.userData.footprintLatLng;
    w.applyThree3DGeoView({targetLat, targetLng, headingDeg: 0, pitchRad: -1.52, range: 75});
  });
  await expect.poll(() => page.evaluate(() => (window as any).getThreeModeInternals().scene.getObjectByName('FloorPlans').children
    .some((g: any) => g.children.some((f: any) => f.visible && f.userData.apartmentRegions?.length)))).toBe(true);

  const point = await apartmentPoint(page);
  await page.mouse.move(point.x, point.y);
  await page.mouse.click(point.x, point.y);

  const panel = page.locator('.three-apartment-panel');
  await expect(panel).toBeVisible();
  const select = panel.locator('#three-apartment-select');
  await expect.poll(() => select.locator('option').count()).toBeGreaterThan(2); // placeholder + adjacent generated apartments
  await expect(select).toHaveValue(/.+/);

  const selected = await select.inputValue();
  const sceneState = await page.evaluate(() => {
    const scene = (window as any).getThreeModeInternals().scene;
    return { selectedUnit: scene.getObjectsByProperty('isMesh', true)
      .some((object: any) => object.name.startsWith('FloorUnitSelection:')),
      outline: !!scene.getObjectByName('click-stack-focus') };
  });
  expect(sceneState.selectedUnit).toBe(true);
  expect(sceneState.outline).toBe(false);

  // Keyboard adjacent-unit selection must update the same live panel and cutaway level.
  await select.focus();
  // Native type-ahead moves to the next option labelled "Floor".
  await select.press('f');
  await expect.poll(() => select.inputValue()).not.toBe(selected);
  const cutaway = await page.evaluate(() => {
    const plans = (window as any).getThreeModeInternals().scene.getObjectByName('FloorPlans');
    const group = plans.children.find((item: any) => item.userData?.proposalId);
    return group?.userData?.cutawayLevel;
  });
  expect(cutaway).toBe(Number((await select.inputValue()).split('::')[0]));

  // Offer and holder actions were renamed with the property market UI (c582eaa31).
  const actions = panel.getByRole('button', { name: /^(Offer to buy|Put up for sale)$/ });
  await expect(actions).toHaveCount(2);
  for (const action of await actions.all()) await expect(action).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Ownership', exact: true })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Copy link', exact: true })).toBeDisabled();
  // Four equal cells, two to a row: buy and sell, then Ownership and the quiet Copy link last.
  const cells = await panel.locator('.three-apartment-actions > button').evaluateAll(buttons => buttons.map(button => {
    const box = button.getBoundingClientRect();
    return { name: button.textContent, top: Math.round(box.top), left: Math.round(box.left), width: Math.round(box.width), height: Math.round(box.height), quiet: button.classList.contains('btn-quiet') };
  }));
  expect(cells.map(cell => cell.name)).toEqual(['Offer to buy', 'Put up for sale', 'Ownership', 'Copy link']);
  expect(cells[0].top).toBe(cells[1].top);
  expect(cells[2].top).toBe(cells[3].top);
  expect(cells[2].top).toBeGreaterThan(cells[0].top);
  expect(new Set(cells.map(cell => cell.width)).size).toBe(1);
  expect(new Set(cells.map(cell => cell.height)).size).toBe(1);
  expect(cells.map(cell => cell.quiet)).toEqual([false, false, false, true]);
  await expect(panel.getByRole('status')).toContainText('Publish this design');
  // Sun and shadows opens over the docked panel, as sheets open over the right-dock panels. The
  // mock building's panel is short, so the sheet is moved onto it before reading what is on top.
  await page.locator('#sun-button').click();
  const sunSheet = page.locator('#sun-sheet');
  await expect(sunSheet).toBeVisible();
  expect(await sunSheet.evaluate(sheet => {
    const panelBox = document.getElementById('three-apartment-panel')!.getBoundingClientRect();
    sheet.style.setProperty('--sheet-top', `${panelBox.top}px`);
    sheet.style.setProperty('--sheet-bottom', 'auto');
    const sheetBox = sheet.getBoundingClientRect();
    const x = (Math.max(sheetBox.left, panelBox.left) + Math.min(sheetBox.right, panelBox.right)) / 2;
    const y = (Math.max(sheetBox.top, panelBox.top) + Math.min(sheetBox.bottom, panelBox.bottom)) / 2;
    return sheet.contains(document.elementFromPoint(x, y));
  })).toBe(true);
  await closeSheets(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const bounds = await panel.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  // The × folds the panel into the X-ray bar's apartments button, which opens it again on the same apartment.
  const chosen = await select.inputValue();
  const apartmentsButton = page.locator('#three-xray-toolbar').getByRole('button', { name: 'Estimated apartments' });
  await expect(apartmentsButton).toHaveAttribute('aria-expanded', 'true');
  await panel.getByRole('button', { name: 'Close', exact: true }).press('Enter');
  await expect(panel).toBeHidden();
  await expect(apartmentsButton).toHaveAttribute('aria-expanded', 'false');
  await expect(apartmentsButton).toBeFocused();
  await apartmentsButton.press('Enter');
  await expect(panel).toBeVisible();
  await expect(select).toHaveValue(chosen);
  await expect(select).toBeFocused();
  await page.reload({ waitUntil: 'commit' });
  await expect(page.locator('#three-mode-xray')).toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 });
  await expect(page.locator('#three-xray-proposed')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(id => !!(window as any).proposalStorage?.getProposal(id), designId)).toBe(true);
});

test('X-ray keeps the grabbed storey on a tiny façade move before a larger drag changes it', async ({ mockApi: page }) => {
  test.setTimeout(90_000);
  await mockBuildingScene(page);
  await openCity(page);
  await createBuilding(page);
  await enter3D(page);
  await openXray(page);
  await closeSheets(page);
  await page.evaluate(() => {
    const w = window as any;
    const group = w.getThreeModeInternals().scene.getObjectByName('FloorPlans').children.find((g: any) => g.userData.proposalId);
    const [targetLng, targetLat] = group.userData.footprintLatLng;
    w.ThreeClickStack.close();
    w.applyThree3DGeoView({ targetLat, targetLng, headingDeg: 38, pitchRad: -0.92, range: 125 });
    w.invalidateThreeView();
  });
  await expect.poll(() => page.evaluate(() => {
    const group = (window as any).getThreeModeInternals().scene.getObjectByName('FloorPlans').children.find((g: any) => g.userData?.proposalId);
    return group?.children.some((f: any) => f.visible && f.userData?.cbFloorPlanFloor && f.userData.apartmentRegions?.length) || false;
  })).toBe(true);

  const { start, end, expectedLevel } = await storeyDragPoints(page);
  await page.mouse.move(start.x, start.y);
  await expect(page.locator('#three-container canvas')).toHaveClass(/three-storey-grab/);
  const cutaway = () => page.evaluate(() => {
    const group = (window as any).getThreeModeInternals().scene.getObjectByName('FloorPlans').children.find((g: any) => g.userData?.proposalId);
    return group?.userData.cutawayLevel ?? null;
  });
  await page.mouse.down();
  await page.mouse.move(start.x + 1, start.y + 1);
  expect(await cutaway()).toBeNull();
  await page.mouse.move(end.x, end.y);
  await expect.poll(cutaway).toBe(expectedLevel);
  await page.mouse.up();
  expect(await cutaway()).toBe(expectedLevel);
});

test('X-ray hides the apartments panel while the camera is too far for apartments, says so, and Zoom in brings them back; X-ray goes on on the 2D map', async ({ mockApi: page }) => {
  test.setTimeout(90_000);
  await mockBuildingScene(page);
  await openCity(page);
  await createBuilding(page);
  await enter3D(page);
  await openXray(page);
  await closeSheets(page);
  const lookAt = (range: number) => page.evaluate(r => {
    const w = window as any;
    const group = w.getThreeModeInternals().scene.getObjectByName('FloorPlans').children.find((g: any) => g.userData.proposalId);
    const [targetLng, targetLat] = group.userData.footprintLatLng;
    w.applyThree3DGeoView({ targetLat, targetLng, headingDeg: 0, pitchRad: -1.52, range: r });
    w.invalidateThreeView();
  }, range);
  const note = page.locator('#three-xray-zoom-note');
  const panel = page.locator('.three-apartment-panel');

  // Up close: apartments show, a click chooses one, and there is no zoom note.
  await lookAt(75);
  await expect.poll(() => page.evaluate(() => (window as any).getThreeModeInternals().scene.getObjectByName('FloorPlans').children
    .some((g: any) => g.children.some((f: any) => f.visible && f.userData.apartmentRegions?.length)))).toBe(true);
  const point = await apartmentPoint(page);
  await page.mouse.click(point.x, point.y);
  await expect(panel).toBeVisible();
  await expect(note).toBeHidden();

  // Too far for any storey: the panel goes and the note under the X-ray toolbar says why.
  await lookAt(2500);
  await expect(note).toBeVisible();
  await expect(note).toContainText('Apartments are not visible at this zoom.');
  await expect(panel).toBeHidden();
  // Nothing to open from the X-ray bar either.
  await expect(page.locator('#three-xray-apartments')).toBeHidden();

  // Zoom in brings the camera close enough: the note goes and the chosen building's panel is back.
  await note.getByRole('button', { name: 'Zoom in' }).click();
  await expect(note).toBeHidden();
  await expect(panel).toBeVisible();

  // Leaving the model view, X-ray goes on on the 2D map with the same bar. The private design's
  // building has no address to carry across, so no panel until a flat is chosen there.
  await page.locator('#mode-2d-toggle').click();
  await expect(page.locator('#three-xray-toolbar')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__xray2D.snapshot().scope)).toBe('proposed');
  await expect(panel).toBeHidden();
  await expect(note).toBeHidden();
});

test('a selected design has no outline while X-ray is open, and has it again when X-ray closes', async ({ mockApi: page }) => {
  test.setTimeout(90_000);
  await mockBuildingScene(page);
  await openCity(page);
  const designId = await createBuilding(page);
  await enter3D(page);
  await page.evaluate(id => (window as any).selectAndHighlightProposal(id, null, true, true), designId);
  const outline = () => page.evaluate(() => (window as any).getThreeModeInternals().scene.getObjectByName('click-stack-focus')?.userData.id ?? null);
  const card = page.locator('#three-click-stack .click-stack__section[data-kind="designs"]');
  await expect.poll(outline).toBe(designId);
  await openXray(page);
  expect(await outline()).toBeNull();
  await expect(card).toHaveClass(/is-selected/);
  // Collapsing its card selects it again: still no outline over the floors.
  await card.locator('.click-stack__row').click();
  expect(await outline()).toBeNull();
  await page.locator('#three-xray-close').click();
  await expect.poll(outline).toBe(designId);
});

test('a rebuild while X-ray is open keeps the floors in view instead of drawing them again', async ({ mockApi: page }) => {
  test.setTimeout(90_000);
  await mockBuildingScene(page);
  await openCity(page);
  await createBuilding(page);
  await enter3D(page);
  await openXray(page);

  // Every floor-plan group taken out of the scene from here on is recorded.
  const before = await page.evaluate(() => {
    const w = window as any, scene = w.getThreeModeInternals().scene;
    const plans = scene.getObjectByName('FloorPlans');
    w.__removedFloorPlans = [];
    const remove = plans.remove.bind(plans);
    plans.remove = (...objects: any[]) => { objects.forEach(object => w.__removedFloorPlans.push(object.uuid)); return remove(...objects); };
    return { floors: plans.children.find((group: any) => group.userData?.proposalId).uuid, proposed: scene.getObjectByName('ProposedBuildings').uuid };
  });
  // As when more data arrives: a planning-view change rebuilds every building while X-ray is open.
  await page.evaluate(() => window.dispatchEvent(new Event('planningviewchange')));
  await expect.poll(() => page.evaluate(() => (window as any).getThreeModeInternals().scene.getObjectByName('ProposedBuildings').uuid),
    { timeout: 30_000 }).not.toBe(before.proposed);
  const after = await page.evaluate(() => {
    const w = window as any;
    return { removed: w.__removedFloorPlans, shown: w.getThreeModeInternals().scene.getObjectByName('FloorPlans').children.map((group: any) => group.uuid) };
  });
  expect(after.removed).not.toContain(before.floors);
  expect(after.shown).toContain(before.floors);
});
