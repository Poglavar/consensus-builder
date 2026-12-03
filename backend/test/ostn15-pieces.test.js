// Unit tests for the OSTN15 grid by pieces (parcels/ostn15-pieces.js cuts them, osgb36-projection.js
// registers them): positions converted with pieces are bit for bit those of the whole grid, in both
// directions, and a place whose piece is not loaded gives an error, never a number.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';

let grid, cut;
beforeAll(async () => {
    grid = new Uint8Array(await readFile(new URL('../parcels/grids/ostn15/OSTN15_NTv2_OSGBtoETRS.gsb', import.meta.url)));
    const { cutOstn15Pieces } = await import('../parcels/ostn15-pieces.js');
    cut = cutOstn15Pieces(grid);
});

// proj4 keeps one grid under the grid's name, whichever copy of the projection module registered it
// last. So each comparison runs in two steps: every expected value is computed while the whole grid
// is registered, and only then is the grid registered by pieces.
async function freshProjection() {
    vi.resetModules();
    return import('../parcels/osgb36-projection.js');
}
async function withWholeGrid() {
    const whole = await freshProjection();
    await whole.initializeOstn15(grid);
    expect(whole.ostn15Mode()).toBe('whole');
    return whole;
}
async function withPieces() {
    const pieces = await freshProjection();
    pieces.beginOstn15Pieces(cut.header);
    expect(pieces.ostn15Mode()).toBe('pieces');
    const load = area => {
        const needed = pieces.ostn15PiecesFor(area);
        for (const [col, row] of needed) pieces.addOstn15Piece(col, row, cut.pieces.get(`${col}_${row}`));
        return needed;
    };
    return { pieces, load };
}
// A fixed pseudo-random sequence, so a failure names the same point every run.
function sequence(seed) {
    let state = seed >>> 0;
    return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
}
const same = (a, b) => Object.is(a[0], b[0]) && Object.is(a[1], b[1]);

describe('the OSTN15 grid cut into pieces', () => {
    it('is the grid the code is bound to: its header and manifest hashes are the pinned ones', async () => {
        const projection = await import('../parcels/osgb36-projection.js');
        expect(cut.headerSha256).toBe(projection.OSTN15_HEADER_SHA256);
        expect(cut.manifestSha256).toBe(projection.OSTN15_PIECES_MANIFEST_SHA256);
        expect([cut.cols, cut.rows, cut.pieces.size]).toEqual([661, 1441, 945]);
        expect(cut.manifest).toMatchObject({ schemaVersion: 1, grid: projection.OSTN15_GRID_SHA256, pieceNodes: 32, cols: 661, rows: 1441 });
        // A piece is 32 cells and their far edge: 33 × 33 nodes of two float32; the grid's last ones are smaller.
        expect(cut.pieces.get('0_0').byteLength).toBe(33 * 33 * 8);
        expect(cut.pieces.get('20_44').byteLength).toBe(21 * 33 * 8);
        // Every node of the grid is in some piece, with the grid's own float32 values.
        const view = new DataView(grid.buffer, grid.byteOffset), little = view.getInt32(8, false) !== 11;
        const random = sequence(7);
        for (let n = 0; n < 2000; n++) {
            const col = Math.floor(random() * 661), row = Math.floor(random() * 1441);
            const pieceCol = Math.min(20, Math.floor(col / 32)), pieceRow = Math.min(44, Math.floor(row / 32));
            const piece = cut.pieces.get(`${pieceCol}_${pieceRow}`), width = Math.min(32, 660 - pieceCol * 32) + 1;
            const at = ((row - pieceRow * 32) * width + (col - pieceCol * 32)) * 8, node = 352 + (row * 661 + col) * 16;
            const stored = new DataView(piece.buffer, piece.byteOffset);
            expect([stored.getFloat32(at, true), stored.getFloat32(at + 4, true)]).toEqual([view.getFloat32(node, little), view.getFloat32(node + 4, little)]);
        }
    });

    it('converts every point bit for bit as the whole grid does, both ways, with only the pieces an area needs', async () => {
        // National Grid boxes: inner London, Cornwall's tip, mid Wales, the Scottish Borders, Shetland, and
        // the whole south-east, which spans many pieces and their shared edges.
        const boxes = [[528000, 178000, 536000, 186000], [135000, 21000, 150000, 35000], [280000, 270000, 300000, 290000],
            [340000, 610000, 360000, 640000], [430000, 1130000, 450000, 1160000], [500000, 100000, 620000, 220000]];
        const natives = boxes.map((box, index) => {
            const random = sequence(100 + index);
            return Array.from({ length: 4000 }, () => [box[0] + random() * (box[2] - box[0]), box[1] + random() * (box[3] - box[1])]);
        });
        // Step one, the whole grid: each point to WGS84, and that position back.
        const whole = await withWholeGrid();
        const expected = natives.map(points => points.map(native => { const wgs = whole.toWgs84(native); return { wgs, back: whole.fromWgs84(wgs) }; }));
        // Step two, pieces. With none read, the same point has no answer: the grid now in use is the one by pieces.
        const { pieces, load } = await withPieces();
        expect(() => pieces.toWgs84(natives[0][0])).toThrow(expect.objectContaining({ code: pieces.OSTN15_PIECE_MISSING }));
        let checked = 0, piecesLoaded = 0;
        for (const [index, box] of boxes.entries()) {
            piecesLoaded += load({ native: box }).length;
            natives[index].forEach((native, n) => {
                const wgs = pieces.toWgs84(native), back = pieces.fromWgs84(expected[index][n].wgs);
                if (!same(wgs, expected[index][n].wgs)) throw new Error(`toWgs84(${native}) gave ${wgs}, the whole grid ${expected[index][n].wgs}`);
                if (!same(back, expected[index][n].back)) throw new Error(`fromWgs84(${expected[index][n].wgs}) gave ${back}, the whole grid ${expected[index][n].back}`);
                checked++;
            });
        }
        expect(checked).toBe(24000);
        // Far fewer than the grid's 945 pieces were needed.
        expect(piecesLoaded).toBeGreaterThan(5);
        expect(piecesLoaded).toBeLessThan(60);
    });

    it('covers a map view given in WGS84 degrees, corners and all', async () => {
        const random = sequence(55);
        // Views of a few hundred metres to a few kilometres anywhere over Great Britain's land.
        const views = Array.from({ length: 300 }, () => {
            const lon = -5.5 + random() * 7, lat = 50.2 + random() * 8.5, half = 0.002 + random() * 0.03;
            const box = [lon - half, lat - half / 2, lon + half, lat + half / 2];
            return { box, points: [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]], [lon, lat]] };
        });
        const whole = await withWholeGrid();
        const expected = views.map(view => view.points.map(point => { const native = whole.fromWgs84(point); return { native, wgs: whole.toWgs84(native) }; }));
        const { pieces, load } = await withPieces();
        views.forEach((view, index) => {
            load({ wgs: view.box });
            view.points.forEach((point, n) => {
                const native = pieces.fromWgs84(point);
                if (!same(native, expected[index][n].native)) throw new Error(`fromWgs84(${point}) gave ${native}, the whole grid ${expected[index][n].native}`);
                if (!same(pieces.toWgs84(native), expected[index][n].wgs)) throw new Error(`toWgs84(${native}) differs from the whole grid`);
            });
        });
    });

    it('stops at a place whose piece is not loaded, and names the pieces an area still needs', async () => {
        const { pieces, load } = await withPieces();
        const london = [530000, 180000], shetland = [440000, 1140000];
        expect(() => pieces.toWgs84(london)).toThrow(expect.objectContaining({ code: pieces.OSTN15_PIECE_MISSING }));
        const needed = pieces.ostn15PiecesFor({ native: [529000, 179000, 531000, 181000] });
        expect(needed.length).toBeGreaterThanOrEqual(1);
        expect(needed.length).toBeLessThanOrEqual(4);
        load({ native: [529000, 179000, 531000, 181000] });
        expect(pieces.ostn15PiecesFor({ native: [529000, 179000, 531000, 181000] })).toEqual([]);
        expect(pieces.toWgs84(london).every(Number.isFinite)).toBe(true);
        // Elsewhere is still unread.
        expect(() => pieces.toWgs84(shetland)).toThrow(expect.objectContaining({ code: pieces.OSTN15_PIECE_MISSING }));
        expect(() => pieces.fromWgs84([-1.2, 60.2])).toThrow(expect.objectContaining({ code: pieces.OSTN15_PIECE_MISSING }));
        // A piece of the wrong size is refused, and an area that is no area is a mistake.
        expect(() => pieces.addOstn15Piece(3, 3, new Uint8Array(16))).toThrow(/integrity/);
        expect(() => pieces.ostn15PiecesFor({ native: [1, 2, 3] })).toThrow(TypeError);
        // The whole grid, registered later, takes over: no piece is needed any more.
        await pieces.initializeOstn15(grid);
        expect(pieces.ostn15Mode()).toBe('whole');
        expect(pieces.ostn15PiecesFor({ native: [430000, 1130000, 450000, 1160000] })).toEqual([]);
        expect(pieces.toWgs84(shetland).every(Number.isFinite)).toBe(true);
    });
});
