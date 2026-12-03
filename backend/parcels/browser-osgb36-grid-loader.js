// Fetch the hash-bound OSTN15 asset only when a British National Grid source is actually read.
// It is served from the uk-cadastre R2 bucket next to the HMLR tile releases, named by its hash:
// the brotli-encoded copy (.gsb.br, a third of the 15 MB grid), which the browser decodes as it
// arrives. The download has no total clock: it fails only after GRID_IDLE_MS without a byte, and
// everyone waiting for it hears its progress, so a slow line reads as a download under way and not
// as a source that stopped answering (a silent 60 s cap used to end it, and each retry began again).
import { initializeOstn15, OSTN15_GRID_SHA256, OSTN15_GRID_BYTES } from './osgb36-projection.js';

export const OSTN15_GRID_URL = `https://uk-cadastre.urbangametheory.xyz/grids/${OSTN15_GRID_SHA256}.gsb.br`;
export const GRID_IDLE_MS = 60_000;

let pending, ready = false;
const listeners = new Set();

async function download() {
    const controller = new AbortController();
    let timer;
    const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => controller.abort(new Error('Official OSTN15 grid download stalled.')), GRID_IDLE_MS);
    };
    const report = loadedBytes => {
        for (const listener of listeners) {
            try { listener({ loadedBytes, totalBytes: OSTN15_GRID_BYTES }); } catch { /* A listener never stops the download. */ }
        }
    };
    arm();
    try {
        const response = await fetch(OSTN15_GRID_URL, { signal: controller.signal });
        if (!response.ok) throw new Error('Official OSTN15 grid asset is unavailable.');
        const reader = response.body?.getReader?.();
        if (!reader) { await initializeOstn15(await response.arrayBuffer()); return; }
        // The decoded grid has a known size; anything longer is not the grid.
        const grid = new Uint8Array(OSTN15_GRID_BYTES);
        let loaded = 0;
        for (;;) {
            const part = await reader.read();
            if (part.done) break;
            if (loaded + part.value.byteLength > OSTN15_GRID_BYTES) throw new Error('OSTN15 grid integrity check failed');
            grid.set(part.value, loaded);
            loaded += part.value.byteLength;
            arm();
            report(loaded);
        }
        // A short file fails the integrity check, as a wrong one does.
        await initializeOstn15(loaded === OSTN15_GRID_BYTES ? grid.buffer : grid.buffer.slice(0, loaded));
    } catch (error) {
        throw controller.signal.aborted ? controller.signal.reason : error;
    } finally { clearTimeout(timer); }
}

// `onProgress({ loadedBytes, totalBytes })` hears the download while this caller waits for it.
export function ensureOstn15(onProgress) {
    if (!pending) {
        ready = false;
        pending = download().then(() => { ready = true; listeners.clear(); },
            error => { pending = null; listeners.clear(); throw error; });
    }
    if (!ready && typeof onProgress === 'function') listeners.add(onProgress);
    return pending;
}
