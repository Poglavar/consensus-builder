// Unit tests for the browser's OSTN15 grid loader (parcels/browser-osgb36-grid-loader.js): one shared
// download of the brotli copy, heard by everyone waiting for it, ended only by silence.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';

let grid;
beforeAll(async () => {
    grid = new Uint8Array(await readFile(new URL('../parcels/grids/ostn15/OSTN15_NTv2_OSGBtoETRS.gsb', import.meta.url)));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

// The loader keeps its download in module state: each test loads it anew.
async function freshLoader() {
    vi.resetModules();
    return import('../parcels/browser-osgb36-grid-loader.js');
}

// A fetch whose body the test feeds by hand (push, close) and which fails as fetch does when aborted.
function handFedFetch() {
    const calls = [];
    const fetchImpl = vi.fn(async (url, { signal } = {}) => {
        let feed;
        const body = new ReadableStream({ start(controller) {
            feed = controller;
            signal?.addEventListener('abort', () => { try { controller.error(signal.reason); } catch { /* already closed */ } }, { once: true });
        } });
        calls.push({ url: String(url), push: bytes => feed.enqueue(bytes), close: () => feed.close() });
        return new Response(body, { status: 200 });
    });
    return { fetchImpl, calls };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

describe('the browser OSTN15 grid loader', () => {
    it('downloads the brotli copy once for everyone waiting and tells each how far it is', async () => {
        const { fetchImpl, calls } = handFedFetch();
        vi.stubGlobal('fetch', fetchImpl);
        const loader = await freshLoader();
        const heardA = [], heardB = [];
        const first = loader.ensureOstn15(detail => heardA.push(detail));
        await settle();
        const half = Math.floor(grid.length / 2);
        calls[0].push(grid.subarray(0, half));
        await settle();
        // A second query joins the same download and hears it from here on.
        const second = loader.ensureOstn15(detail => heardB.push(detail));
        calls[0].push(grid.subarray(half));
        calls[0].close();
        await Promise.all([first, second]);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(calls[0].url).toBe(loader.OSTN15_GRID_URL);
        expect(calls[0].url).toMatch(/\/grids\/[a-f0-9]{64}\.gsb\.br$/);
        expect(heardA).toEqual([{ loadedBytes: half, totalBytes: grid.length }, { loadedBytes: grid.length, totalBytes: grid.length }]);
        expect(heardB).toEqual([{ loadedBytes: grid.length, totalBytes: grid.length }]);
        // Loaded: a later caller waits for nothing and hears nothing.
        const late = vi.fn();
        await loader.ensureOstn15(late);
        expect(late).not.toHaveBeenCalled();
        expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('has no total clock: only a minute without a byte ends it, and the next caller starts again', async () => {
        vi.useFakeTimers();
        const { fetchImpl, calls } = handFedFetch();
        vi.stubGlobal('fetch', fetchImpl);
        const loader = await freshLoader();
        let outcome = 'waiting';
        const slow = loader.ensureOstn15(() => {});
        slow.then(() => { outcome = 'loaded'; }, error => { outcome = error.message; });
        await vi.advanceTimersByTimeAsync(0);
        // A byte every 50 seconds keeps a download alive past the old 60-second cap.
        for (let step = 0; step < 3; step++) {
            calls[0].push(grid.subarray(step, step + 1));
            await vi.advanceTimersByTimeAsync(50_000);
            expect(outcome).toBe('waiting');
        }
        // Then silence: a minute after the last byte it gives up.
        await vi.advanceTimersByTimeAsync(loader.GRID_IDLE_MS - 50_000 + 1000);
        expect(outcome).toBe('Official OSTN15 grid download stalled.');
        // The failure is not kept: the next caller downloads again, and the whole grid loads.
        vi.useRealTimers();
        const again = loader.ensureOstn15();
        await settle();
        expect(fetchImpl).toHaveBeenCalledTimes(2);
        calls[1].push(grid);
        calls[1].close();
        await again;
    });

    it('takes the grid by pieces for an area: the list and the pieces under it, each checked, each once', async () => {
        const { cutOstn15Pieces } = await import('../parcels/ostn15-pieces.js');
        const cut = cutOstn15Pieces(grid);
        const london = [528000, 178000, 536000, 186000], point = [530000, 180000];
        // What the whole grid says, before the grid is registered by pieces (proj4 keeps one grid at a time).
        vi.resetModules();
        const whole = await import('../parcels/osgb36-projection.js');
        await whole.initializeOstn15(grid);
        const expected = whole.toWgs84(point);

        let tamper = true;
        const urls = [];
        vi.stubGlobal('fetch', vi.fn(async url => {
            urls.push(String(url));
            const loader = await import('../parcels/browser-osgb36-grid-loader.js');
            const name = String(url).slice(loader.OSTN15_PIECES_URL.length);
            if (!String(url).startsWith(loader.OSTN15_PIECES_URL)) return new Response('no', { status: 404 });
            if (name === 'manifest.json') return new Response(cut.manifestBytes);
            const bytes = cut.pieces.get(name.replace(/\.bin$/, '')).slice();
            if (tamper) bytes[0] ^= 1;
            return new Response(bytes);
        }));
        const loader = await freshLoader();
        const projection = await import('../parcels/osgb36-projection.js');
        // A piece that is not the listed one is refused, and not kept.
        await expect(loader.ensureOstn15Covering({ native: london })).rejects.toThrow(/integrity/);
        expect(() => projection.toWgs84(point)).toThrow(expect.objectContaining({ code: projection.OSTN15_PIECE_MISSING }));
        tamper = false;
        urls.length = 0;
        await loader.ensureOstn15Covering({ native: london });
        expect(urls.length).toBeGreaterThanOrEqual(1);
        expect(urls.length).toBeLessThanOrEqual(4);
        expect(urls.every(url => /\/grids\/[a-f0-9]{64}\/pieces-32\/\d+_\d+\.bin$/.test(url))).toBe(true);
        const converted = projection.toWgs84(point);
        expect(Object.is(converted[0], expected[0]) && Object.is(converted[1], expected[1])).toBe(true);
        // The same area again, and a view inside it, fetch nothing more.
        urls.length = 0;
        await loader.ensureOstn15Covering({ native: london });
        await loader.ensureOstn15Covering({ wgs: [converted[0] - 0.001, converted[1] - 0.001, converted[0] + 0.001, converted[1] + 0.001] });
        await loader.ensureOstn15Covering();
        expect(urls).toEqual([]);
    });

    it('refuses a file that is not the whole grid', async () => {
        const { fetchImpl, calls } = handFedFetch();
        vi.stubGlobal('fetch', fetchImpl);
        const loader = await freshLoader();
        const short = loader.ensureOstn15();
        await settle();
        calls[0].push(grid.subarray(0, 1000));
        calls[0].close();
        await expect(short).rejects.toThrow(/integrity/);
    });
});
