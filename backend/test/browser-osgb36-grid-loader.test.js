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
