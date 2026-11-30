import { createCanvas, loadImage } from 'canvas';
import { describe, expect, it } from 'vitest';
import { renderAgreementViews } from '../thumbnails/agreement-model.js';
import { buildAgreementScene } from '../thumbnails/agreement-scene.js';
import { box } from './helpers/content-fixtures.js';

const bounds = [77.02, 43.61, 77.0216, 43.6116];
const site = box(...bounds);
const footprint = box(77.0205, 43.6105, 77.0211, 43.6111);
const block = (height, floors, geometry = footprint) => ({ geometry, height, floors });
const scene = { bounds, sites: [site], surfaces: [], before: [], retained: [], proposed: [], baselineComplete: true };

async function pixels(png) {
    const image = await loadImage(png);
    const ctx = createCanvas(image.width, image.height).getContext('2d');
    ctx.drawImage(image, 0, 0);
    return ctx;
}

describe('agreement model images', () => {
    it('shows different authored heights on the same footprint and keeps the camera registered', async () => {
        const low = renderAgreementViews({ ...scene, proposed: [block(3, 1)] });
        const high = renderAgreementViews({ ...scene, proposed: [block(6, 2)] });
        expect(high.before.equals(low.before)).toBe(true);
        expect(high.after.equals(low.after)).toBe(false);
        expect(high.after.equals(high.before)).toBe(false);
        const [before, after, pair] = await Promise.all([high.before, high.after, high.pair].map(pixels));
        expect([pair.canvas.width, pair.canvas.height]).toEqual([1280, 384]);
        // Each half is its view, apart from the two-pixel divider at the seam.
        for (const [left, half, from] of [[0, before, 0], [641, after, 1]]) {
            expect(Buffer.from(pair.getImageData(left, 0, 639, 384).data)
                .equals(Buffer.from(half.getImageData(from, 0, 639, 384).data))).toBe(true);
        }
        for (const x of [639, 640]) for (const y of [0, 200, 383]) {
            expect([...pair.getImageData(x, y, 1, 1).data]).toEqual([0x2f, 0x3a, 0x33, 255]);
        }
    });

    it('preserves a courtyard opening in the roof and its interior walls', () => {
        const court = box(77.02065, 43.61065, 77.02095, 43.61095);
        const hollow = { type: 'Polygon', coordinates: [...footprint.coordinates, ...court.coordinates] };
        const solid = renderAgreementViews({ ...scene, proposed: [block(6, 2)] });
        const withCourt = renderAgreementViews({ ...scene, proposed: [block(6, 2, hollow)] });
        expect(solid.before.equals(withCourt.before)).toBe(true);
        expect(solid.after.equals(withCourt.after)).toBe(false);
    });

    it('draws a mansard roof over the walls of a building raised with one', async () => {
        const house = roof => ({ type: 'Feature', geometry: footprint,
            properties: { height: 10.5, floorHeightM: 3.5, basedOnExisting: true, ...(roof ? { roof } : {}) } });
        const provider = { footprintsUnder: async regions => ({ regions: new Map(regions.map(r => [r.key, []])) }) };
        const sceneOf = roof => buildAgreementScene(null, { designs: [{ content: { goal: 'single', site,
            geometry: { buildings: [house(roof)] }, buildingProposal: { parameters: {} } } }] }, { buildingProvider: provider });
        // Roof faces are a dark red-brown, unlike the orange walls, their edges and the flat top.
        async function roofPixels(scene) {
            const ctx = await pixels(renderAgreementViews(scene).after);
            const { data } = ctx.getImageData(0, 0, 640, 384);
            let count = 0;
            for (let i = 0; i < data.length; i += 4) if (data[i] > 90 && data[i + 1] < 87 && data[i + 2] < 70 && data[i] - data[i + 1] > 45) count++;
            return count;
        }
        const [mansard, flat] = await Promise.all([sceneOf('mansard'), sceneOf(null)]);
        expect(mansard.proposed[0].roof.faces.length).toBeGreaterThan(0);
        expect(await roofPixels(flat)).toBe(0);
        expect(await roofPixels(mansard)).toBeGreaterThan(2000);
    });

    it('draws floor lines in black on existing and proposed buildings', async () => {
        async function black(views, key) {
            const { data } = (await pixels(views[key])).getImageData(0, 0, 640, 384);
            let count = 0;
            for (let i = 0; i < data.length; i += 4) if (data[i] < 60 && data[i + 1] < 60 && data[i + 2] < 60) count++;
            return count;
        }
        const storeyed = renderAgreementViews({ ...scene, before: [block(9, 3)], proposed: [block(12, 4)] });
        const single = renderAgreementViews({ ...scene, before: [block(9, 1)], proposed: [block(12, 1)] });
        expect(await black(single, 'before')).toBe(0);
        expect(await black(single, 'after')).toBe(0);
        expect(await black(storeyed, 'before')).toBeGreaterThan(50);
        expect(await black(storeyed, 'after')).toBeGreaterThan(50);
    });

    it('lays context stock flat on both sides, whatever height it has', () => {
        const near = box(77.0201, 43.6101, 77.0204, 43.6104);
        const flat = (height, context) => ({ ...block(height, 3, near), ...(context ? { context: true } : {}) });
        const views = height => renderAgreementViews({ ...scene, before: [flat(height, true)], retained: [flat(height, true)], proposed: [block(6, 2)] });
        // A tall and an unmeasured neighbour look the same: both are their footprint.
        expect(views(30).before.equals(views(0).before)).toBe(true);
        expect(views(30).after.equals(views(0).after)).toBe(true);
        const standing = renderAgreementViews({ ...scene, before: [flat(30, false)], retained: [flat(30, false)], proposed: [block(6, 2)] });
        expect(standing.before.equals(views(0).before)).toBe(false);
    });

    it('draws retained stock on both sides and only returns After for an unreadable baseline', () => {
        const existing = block(9, 3);
        const kept = renderAgreementViews({ ...scene, before: [existing], retained: [existing] });
        const cleared = renderAgreementViews({ ...scene, before: [existing] });
        expect(kept.after.equals(kept.before)).toBe(true);
        expect(cleared.before.equals(kept.before)).toBe(true);
        expect(cleared.after.equals(kept.after)).toBe(false);
        const solo = renderAgreementViews({ ...scene, baselineComplete: false, proposed: [block(6, 2)] });
        expect(solo.before).toBeNull();
        expect(solo.pair).toBeNull();
        expect(solo.after.length).toBeGreaterThan(0);
    });
});
