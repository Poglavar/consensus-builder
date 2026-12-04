// An isolated node host for the browser's formation handlers. Only presentation/storage effects
// are ports; parcel identity, clipping, precedence, provenance and ground derivation stay in the app.
import { createContext, runInContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { installAppGeometry } from './mcp-geometry.js';

const root = new URL('../../frontend/js/', import.meta.url);
const scripts = [
    'cid.js', 'agreement-record.js', 'agreement-ground.js', 'work-slicer.js', 'proposals/apply/route.js', 'proposals/parcel-contiguity.js',
    'proposals/footprint-parts.js', 'geometry-tolerances.js', 'polygon-topology.js', 'proposals/parcel-arrangement.js', 'proposals/plan-order.js', 'proposals/formation-edit.js',
    'parcel-layout-validation.js', 'parcel-layout-record.js', 'parcel-layout-ownership.js',
    'parcels/live-fabric.js', 'proposals/site-binding.js', 'proposals/site-hash.js', 'proposals/open-ground.js', 'proposals/apply/road.js', 'proposals/apply/buildings.js', 'proposals/apply/structures.js', 'proposals/apply/parcels.js'
].map(path => ({ path, source: readFileSync(new URL(path, root), 'utf8'), require: createRequire(new URL(path, root)) }));
const classic = ['proposal-parcel-identity.js', 'proposal-road-geometry.js', 'proposals/apply/finalize.js', 'proposal-manager.js', 'agreement-headless.js']
    .map(path => ({ path, source: readFileSync(new URL(path, root), 'utf8') }));

const OP_TIMEOUT_MS = 10_000;
let cachedContext = null;

function groundRuntime() {
    if (cachedContext) return cachedContext;
    const logger = Object.fromEntries(['log', 'debug', 'info', 'warn', 'error'].map(level => [level, (...args) => console.error(`[${new Date().toISOString()}] [mcp-ground]`, ...args)]));
    // crypto: site-hash.js names an open-ground host by the sha256 of its site (WebCrypto).
    const ctx = createContext({ console: logger, structuredClone, performance, URL, TextEncoder, Uint8Array, Buffer, crypto: globalThis.crypto });
    installAppGeometry(ctx);
    ctx.window = ctx;
    ctx.require = createRequire(new URL('proposal-manager.js', root));
    for (const script of scripts) {
        ctx.__moduleRequire = script.require;
        runInContext(`(function(require) {\n${script.source}\n})(__moduleRequire);`, ctx, { filename: script.path, timeout: OP_TIMEOUT_MS });
    }
    for (const script of classic) {
        ctx.require = createRequire(new URL(script.path, root));
        runInContext(script.source, ctx, { filename: script.path, timeout: OP_TIMEOUT_MS });
    }
    cachedContext = ctx;
    return ctx;
}

async function runGround(op, input, { timeoutMs = OP_TIMEOUT_MS } = {}) {
    const ctx = groundRuntime();
    const controller = new AbortController();
    const timeoutError = () => Object.assign(new Error('Ground formation timed out.'), { code: 'ground-timeout' });
    const timer = setTimeout(() => controller.abort(timeoutError()), timeoutMs);
    timer.unref?.();
    const forwardAbort = () => controller.abort(input.signal.reason);
    input?.signal?.addEventListener?.('abort', forwardAbort, { once: true });
    if (input?.signal?.aborted) forwardAbort();
    let promise;
    try {
        ctx.__groundInput = { ...input, signal: controller.signal };
        try {
            promise = runInContext(`AgreementHeadless.${op}(__groundInput)`, ctx, { timeout: timeoutMs });
        } finally {
            ctx.__groundInput = null;
        }
        return await Promise.race([
            promise,
            new Promise((_, reject) => {
                const onAbort = () => reject(controller.signal.reason || timeoutError());
                if (controller.signal.aborted) onAbort();
                else controller.signal.addEventListener('abort', onAbort, { once: true });
            })
        ]);
    } catch (error) {
        if (error?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' || error?.code === 'ground-timeout') {
            cachedContext = null;
            throw Object.assign(new Error('Ground formation timed out.'), { code: 'ground-timeout', cause: error });
        }
        throw error;
    } finally {
        clearTimeout(timer);
        input?.signal?.removeEventListener?.('abort', forwardAbort);
    }
}

export const deriveWithApp = (input, options) => runGround('derive', input, options);
export const materializeWithApp = (input, options) => runGround('materialize', input, options);
