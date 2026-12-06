// In the 3D model view a junction's asphalt lies a centimetre above the footways of its arms, closer
// than the depth buffer tells apart from a distance: a footway left under it flickers through.
// Raised strips must stop where the junction paints, as the 2D map's strips do.
import { test, expect } from '../helpers/fixtures';
import { openCity, openParcel, clickMapPoint, stubBasemapTiles } from '../helpers/runtime';

test('no footway of a crossroad\'s arms lies under the junction\'s asphalt in the 3D model view', async ({ mockApi: page }) => {
  test.setTimeout(120_000);
  await stubBasemapTiles(page);
  await openCity(page);
  const draw = async (points: number[][], parcelId?: string) => {
    await openParcel(page, 'proposals', parcelId);
    await page.locator('.parcel-transport-btn--road').click();
    await expect(page.locator('#road-drawing-controls')).toBeVisible();
    for (const [lng, lat] of points) await clickMapPoint(page, lng, lat);
    await page.locator('#finishRoadButton').click();
    await expect(page.locator('#road-drawing-controls')).toBeHidden();
  };
  await draw([[15.982135, 45.80025], [15.98245, 45.80025]]);
  await page.evaluate(async () => (window as any).CadastralParcelRepository.ensureIds(['HR-335754-1235']));
  await draw([[15.9822, 45.80005], [15.9822, 45.8005]], 'HR-335754-1235');
  await expect.poll(() => page.evaluate(() => (window as any).proposalStorage.getAllProposals().filter((p: any) => p.applied && p.roadProposal).length)).toBe(2);

  await page.keyboard.press('Escape');
  await page.locator('#mode-3d-toggle').click();
  await expect(page.locator('#three-container canvas')).toBeVisible({ timeout: 20_000 });

  // Horizontal faces of the raised strips against the junction's carriageway sheet, in the scene's
  // own metres: the area of raised faces whose middle lies inside the sheet.
  const measure = () => page.evaluate(() => {
    const scene = (window as any).getThreeModeInternals?.()?.scene;
    if (!scene) return null;
    const triangles = (mesh: any) => {
      mesh.updateWorldMatrix(true, false);
      const m = mesh.matrixWorld.elements;
      const position = mesh.geometry.getAttribute('position');
      const index = mesh.geometry.getIndex();
      const at = (i: number) => {
        const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
        return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
      };
      const out: number[][][] = [];
      const count = index ? index.count : position.count;
      for (let i = 0; i + 2 < count; i += 3) out.push([0, 1, 2].map(k => at(index ? index.getX(i + k) : i + k)));
      return out;
    };
    const sheet: number[][][] = [];
    const raised: number[][][] = [];
    let sheetsWithoutOffset = 0;
    scene.traverse((object: any) => {
      if (!object.isMesh) return;
      const u = object.userData || {};
      if (u.isCorridorJunction && !u.laneType) {
        sheet.push(...triangles(object));
        // On terrain the footways run on under the sheet: its depth offset is what keeps it in front.
        if (!(object.material?.polygonOffset && object.material.polygonOffsetUnits < 0)) sheetsWithoutOffset += 1;
      }
      if (u.isCorridorStrip && !u.isCorridorEdgeFill && ['sidewalk', 'verge', 'median'].includes(u.laneType)) raised.push(...triangles(object));
    });
    const areaOf = ([a, b, c]: number[][]) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
    const side = (p: number[], a: number[], b: number[]) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    const inside = (p: number[], [a, b, c]: number[][]) => {
      const [d1, d2, d3] = [side(p, a, b), side(p, b, c), side(p, c, a)];
      return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
    };
    let underM2 = 0;
    let raisedM2 = 0;
    raised.forEach(triangle => {
      const area = areaOf(triangle);
      if (area < 1e-6) return; // a slab's vertical faces have no plan area
      raisedM2 += area;
      const middle = [0, 1].map(k => (triangle[0][k] + triangle[1][k] + triangle[2][k]) / 3);
      if (sheet.some(other => inside(middle, other))) underM2 += area;
    });
    return { sheetM2: sheet.reduce((sum, triangle) => sum + areaOf(triangle), 0), raisedM2, underM2, sheetsWithoutOffset };
  });
  await expect.poll(async () => ((await measure())?.sheetM2 || 0) > 10, { timeout: 30_000 }).toBe(true);
  const result = await measure();
  expect(result!.raisedM2).toBeGreaterThan(10);
  expect(result!.underM2).toBeLessThan(0.5);
  expect(result!.sheetsWithoutOffset).toBe(0);
});
