// The app's own footprint of a street (the ground its lanes cut, corridorSurfaceFootprintForDefinition in
// road-drawing.js), asked of a running app through agent-browser. fit-streets.mjs (the official plan's
// streets) and urban-blocks.mjs (the alternative's) both cut their plots against it.
import { execFileSync } from 'node:child_process';
import { canonicalRoadDefinition } from '../../backend/scripts/lib/restatement-publish.mjs';

const APP_READY_MS = 5 * 60 * 1000;
const WAIT_ERROR_MS = 5 * 1000;
const firstLine = error => String((error && error.message) || error).split('\n')[0];

/**
 * @param {Object<string, object>} definitions road definitions by key (a `polygon` on them is ignored)
 * @param {{ app: string, api?: string, session?: string, log?: (message: string) => void }} options
 * @returns {Object<string, object>} each key's footprint, a Polygon or MultiPolygon in EPSG:4326
 */
export function captureFootprints(definitions, { app, api, session = `footprints-${process.pid}`, log = () => {} }) {
    if (!app) throw new Error('capturing footprints needs the app url');
    const asked = Object.fromEntries(Object.entries(definitions).map(([key, raw]) => {
        // The street as the app holds it; the footprint comes from the lanes alone.
        const definition = canonicalRoadDefinition(raw);
        delete definition.polygon;
        return [key, definition];
    }));
    const browser = (args, options = {}) => execFileSync('agent-browser', ['--session', session, ...args],
        { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['pipe', 'pipe', 'pipe'], ...options });
    try {
        // The builder measures metres in the active city's projection (HTRS96 for Zagreb), so the app must
        // be opened in Zagreb: without a city every width came out scaled by ~0.72.
        const backend = api ? `&backend=${encodeURIComponent(api.replace(/\/+$/, ''))}` : '';
        browser(['open', `${app.replace(/\/+$/, '')}/?city=zagreb&reduceMotion=1${backend}`], { timeout: 180_000 });
        const deadline = Date.now() + APP_READY_MS;
        for (;;) {
            const since = Date.now();
            try {
                browser(['wait', '--fn', "typeof window.corridorSurfaceFootprintForDefinition === 'function'"], { timeout: 180_000 });
                break;
            } catch (error) {
                if (Date.now() - since < WAIT_ERROR_MS) throw new Error(`agent-browser wait failed: ${firstLine(error)}`);
                if (Date.now() > deadline) throw new Error(`the app did not load its road builder within ${APP_READY_MS / 60000} minutes`);
                log('waiting for the app to load its road builder');
            }
        }
        const script = `(() => {
            const definitions = ${JSON.stringify(asked)};
            return Object.fromEntries(Object.entries(definitions).map(([key, d]) => [key, window.corridorSurfaceFootprintForDefinition(d)]));
        })()`;
        const footprints = JSON.parse(browser(['eval', '--stdin'], { input: script, timeout: 120_000 }));
        for (const key of Object.keys(asked)) {
            if (!/Polygon/.test(footprints[key]?.type || '')) throw new Error(`the app gave no footprint for ${key}`);
        }
        return footprints;
    } finally {
        try { browser(['close'], { timeout: 120_000 }); } catch (error) { log(`closing session ${session} failed: ${firstLine(error)}`); }
    }
}
