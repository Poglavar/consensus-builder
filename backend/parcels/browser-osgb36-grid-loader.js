// Fetch the hash-bound OSTN15 grid only when a British National Grid source is actually read, and
// then only as much of it as the reader's area needs. It is served from the uk-cadastre R2 bucket
// next to the HMLR tile releases, under the grid's hash, brotli-encoded (the browser decodes it):
//
// - ensureOstn15Covering(area): the pieces under an area (grids/<sha256>/pieces-<nodes>/, a few
//   kilobytes each beside a manifest of their hashes). A view of a street needs one to four.
// - ensureOstn15(): the whole grid (.gsb.br, a third of the 15 MB file), for a reader that cannot
//   say where its geometry lies before reading it (a council archive).
//
// The whole grid's download has no total clock: it fails only after GRID_IDLE_MS without a byte,
// and everyone waiting for it hears its progress, so a slow line reads as a download under way and
// not as a source that stopped answering (a silent 60 s cap used to end it, and each retry began again).
import {
    initializeOstn15, beginOstn15Pieces, addOstn15Piece, ostn15PiecesFor,
    OSTN15_GRID_SHA256, OSTN15_GRID_BYTES, OSTN15_PIECE_NODES, OSTN15_PIECES_MANIFEST_SHA256
} from './osgb36-projection.js';
import { sha256Hex } from './portable-hash.js';

const GRIDS_URL = 'https://uk-cadastre.urbangametheory.xyz/grids/';
export const OSTN15_GRID_URL = `${GRIDS_URL}${OSTN15_GRID_SHA256}.gsb.br`;
export const OSTN15_PIECES_URL = `${GRIDS_URL}${OSTN15_GRID_SHA256}/pieces-${OSTN15_PIECE_NODES}/`;
export const GRID_IDLE_MS = 60_000;
const PIECE_TIMEOUT_MS = 30_000;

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

// ---- The grid by pieces ----
let manifestPending;                 // → { "col_row": sha256 } once the piece list is read and the grid begun
const piecePending = new Map();      // "col_row" → the piece's one fetch

async function smallFile(url, what) {
    const response = await fetch(url, { signal: AbortSignal.timeout(PIECE_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`${what} is unavailable.`);
    return new Uint8Array(await response.arrayBuffer());
}

function piecesManifest() {
    if (!manifestPending) {
        manifestPending = (async () => {
            const bytes = await smallFile(`${OSTN15_PIECES_URL}manifest.json`, 'The OSTN15 piece list');
            if (sha256Hex(bytes) !== OSTN15_PIECES_MANIFEST_SHA256) throw new Error('OSTN15 grid integrity check failed');
            const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
            const header = Uint8Array.from(manifest.header.match(/../g), pair => parseInt(pair, 16));
            beginOstn15Pieces(header);
            return manifest.pieces;
        })().catch(error => { manifestPending = null; throw error; });
    }
    return manifestPending;
}

function piece(pieceCol, pieceRow, hashes) {
    const key = `${pieceCol}_${pieceRow}`;
    if (!piecePending.has(key)) {
        piecePending.set(key, (async () => {
            const bytes = await smallFile(`${OSTN15_PIECES_URL}${key}.bin`, 'An OSTN15 grid piece');
            if (!hashes[key] || sha256Hex(bytes) !== hashes[key]) throw new Error('OSTN15 grid integrity check failed');
            addOstn15Piece(pieceCol, pieceRow, bytes);
        })().catch(error => { piecePending.delete(key); throw error; }));
    }
    return piecePending.get(key);
}

/**
 * The grid for one area, by pieces: `{ wgs: [west, south, east, north] }` in degrees or
 * `{ native: [minE, minN, maxE, maxN] }` in National Grid metres; no area only makes the grid ready
 * to take pieces. A whole grid that is loaded, or on its way, covers every area: it is awaited
 * instead.
 */
export async function ensureOstn15Covering(area) {
    if (pending) return pending;
    const hashes = await piecesManifest();
    if (!area) return undefined;
    await Promise.all(ostn15PiecesFor(area).map(([pieceCol, pieceRow]) => piece(pieceCol, pieceRow, hashes)));
    return undefined;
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
