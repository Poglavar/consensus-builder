// Bounded retries for server-side Solana RPC. Repeating sendTransaction is safe only because
// this transport reuses the exact signed request bytes; it never rebuilds or re-signs a transfer.
import { Connection } from '@solana/web3.js';
import { createRetryingFetch } from '../utils/retrying-fetch.js';

const TRANSIENT_RPC_CODES = new Set([-32603, -32004, -32005, -32016]);
const retryableMethod = method => typeof method === 'string'
    && (/^get[A-Z]/.test(method) || ['isBlockhashValid', 'simulateTransaction', 'sendTransaction'].includes(method));

function requestMethods(body) {
    try {
        const requests = JSON.parse(body);
        return (Array.isArray(requests) ? requests : [requests]).map(item => item.method);
    } catch { return []; }
}

async function transientJsonRpcResponse(response) {
    try {
        const body = await response.clone().json();
        const rows = Array.isArray(body) ? body : [body];
        const transient = rows.find(row => TRANSIENT_RPC_CODES.has(row?.error?.code));
        return transient ? `RPC ${transient.error.code}` : null;
    } catch { return 'invalid RPC response'; }
}

// Scheduled agents are not in a hurry: SOLANA_RPC_MIN_INTERVAL_MS spaces the start of every RPC call (each
// retry included) by at least that many milliseconds, so a run spreads its calls out instead of bursting into
// provider rate limits. A JSON-RPC batch of N calls takes N slots: public devnet counts each call in a batch
// against its per-method limit (x-ratelimit-method-limit: 10 per 10 s per IP, seen 2026-11-26). Unset or 0
// leaves a process unpaced (the API). One pacer per interval per process.
export function rpcMinIntervalMs(env = process.env) {
    const raw = env.SOLANA_RPC_MIN_INTERVAL_MS;
    if (raw === undefined || raw === '') return 0;
    const ms = Number(raw);
    if (!Number.isSafeInteger(ms) || ms < 0) throw new Error(`SOLANA_RPC_MIN_INTERVAL_MS must be a non-negative integer, got "${raw}"`);
    return ms;
}

// Resolves when a request of `calls` JSON-RPC calls may start, and books the slots after it. The retrying
// transport awaits it before an attempt's timeout starts, so a queue of parallel reads waits its turn
// instead of timing out in the queue and retrying (the "transport failure" bursts of 2026-11-25).
export function createRequestPacer(minIntervalMs, { now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
    let nextStartAt = 0;
    return async (calls = 1) => {
        const startAt = Math.max(now(), nextStartAt);
        nextStartAt = startAt + minIntervalMs * Math.max(1, calls);
        const delay = startAt - now();
        if (delay > 0) await sleep(delay);
    };
}

const processPacers = new Map();
function processPacer(minIntervalMs) {
    if (!processPacers.has(minIntervalMs)) processPacers.set(minIntervalMs, createRequestPacer(minIntervalMs));
    return processPacers.get(minIntervalMs);
}

const REFUSAL_PAUSE_MS = 10 * 60 * 1000;

// How long a refused call keeps trying. A process answering requests (the API) gives up after ~7 s of waits. A
// scheduled job (paced by SOLANA_RPC_MIN_INTERVAL_MS) is not in a hurry and waits out a longer refusal: public
// devnet's "Connection rate limits exceeded" 429 counts every process on the host's IP, and on 2026-12-05..12 it
// outlasted the old 30 s of waits 7 times (gentle-01, backer-01, builder-02, preservationist-01 runs failed) while
// most refusals cleared after one or two retries. Six attempts at 10, 10, 20, 40 and 60 s span ~2.3 min.
export function rpcRetryPatience(minIntervalMs) {
    return minIntervalMs > 0
        ? { attempts: 6, firstDelayMs: 5000, maxDelayMs: 60000 }
        : { attempts: 4, firstDelayMs: 1000, maxDelayMs: 10000 };
}

export function createRetryingRpcFetch({ fetchImpl = globalThis.fetch, onRpcRequest = null, attempts,
    firstDelayMs, maxDelayMs, timeoutMs = 15000, wait,
    programAccountsEndpoint = null, primaryEndpoint = null, minIntervalMs = rpcMinIntervalMs(), pacer = null, now = Date.now,
    log = message => console.warn(`[${new Date().toISOString()}] [solana-rpc] ${message}`) } = {}) {
    const patience = rpcRetryPatience(minIntervalMs);
    attempts ??= patience.attempts;
    firstDelayMs ??= patience.firstDelayMs;
    maxDelayMs ??= patience.maxDelayMs;
    if (!Number.isInteger(attempts) || attempts < 1 || attempts > 6) throw new Error('RPC attempts must be between 1 and 6');
    const pace = pacer || (minIntervalMs > 0 ? processPacer(minIntervalMs) : null);
    const retryFetch = createRetryingFetch({ fetchImpl, attempts, firstDelayMs, maxDelayMs, timeoutMs, wait, log,
        beforeAttempt: pace ? ({ init }) => pace(requestMethods(init.body).length) : null,
        shouldRetryRequest: ({ init }) => {
            const methods = requestMethods(init.body);
            return methods.length > 0 && methods.every(retryableMethod);
        },
        inspectResponse: transientJsonRpcResponse,
        requestLabel: ({ init }) => [...new Set(requestMethods(init.body))].join(',') || 'request',
        onAttempt: ({ init }) => onRpcRequest?.(requestMethods(init.body))
    });

    const secondaryEndpoint = programAccountsEndpoint || null;
    let networkCheck;
    async function genesisHash(endpoint) {
        const response = await retryFetch(endpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getGenesisHash', params: [] })
        });
        if (!response.ok) {
            const error = new Error(`could not verify program-accounts RPC network (HTTP ${response.status})`);
            error.refusedBy = endpoint;
            throw error;
        }
        let payload;
        try { payload = await response.json(); } catch { throw new Error('program-accounts RPC network check returned invalid JSON'); }
        if (payload?.error || typeof payload?.result !== 'string' || !payload.result) {
            throw new Error('program-accounts RPC network check did not return a genesis hash');
        }
        return payload.result;
    }
    function verifySecondaryNetwork(primary) {
        if (!secondaryEndpoint || secondaryEndpoint === primary) return Promise.resolve();
        if (!networkCheck) {
            const check = Promise.all([genesisHash(primary), genesisHash(secondaryEndpoint)]).then(([primaryHash, secondaryHash]) => {
                if (primaryHash !== secondaryHash) throw new Error('program-accounts RPC endpoint is on a different Solana network');
            });
            networkCheck = check.catch(error => {
                networkCheck = null;
                throw error;
            });
        }
        return networkCheck;
    }
    // When the program-accounts endpoint itself refuses (its quota spent, its key refused, any non-OK
    // answer), its requests go to the primary endpoint and it is skipped for REFUSAL_PAUSE_MS. A
    // secondary on another network or a failing primary still fails loudly.
    let refusedUntil = 0;
    function refuse(reason) {
        refusedUntil = now() + REFUSAL_PAUSE_MS;
        log(`program-accounts endpoint refused (${reason}); program accounts are read from the primary endpoint for ${REFUSAL_PAUSE_MS / 60000} min`);
    }
    // Where program-account requests go now: the verified secondary, or the primary while it refuses.
    async function accountsEndpoint(mainEndpoint) {
        if (refusedUntil > now()) return mainEndpoint;
        try {
            await verifySecondaryNetwork(mainEndpoint);
            return secondaryEndpoint;
        } catch (error) {
            if (error?.refusedBy !== secondaryEndpoint) throw error;
            refuse(error.message);
            return mainEndpoint;
        }
    }
    async function listAccounts(target, mainEndpoint, init) {
        const response = await retryFetch(target, init);
        if (response.ok || target === mainEndpoint) return response;
        refuse(`HTTP ${response.status}`);
        return retryFetch(mainEndpoint, init);
    }
    async function dispatch(input, init = {}) {
        const requests = parseJsonRequests(init.body);
        const rows = Array.isArray(requests) ? requests : (requests ? [requests] : []);
        const secondary = rows.filter(row => row?.method === 'getProgramAccounts');
        if (!secondary.length || !secondaryEndpoint) return retryFetch(input, init);

        const primary = rows.filter(row => row?.method !== 'getProgramAccounts');
        const mainEndpoint = primaryEndpoint || input;
        const target = await accountsEndpoint(mainEndpoint);
        if (!primary.length) return listAccounts(target, mainEndpoint, init);

        // A web3 batch may mix methods. Split it so only getProgramAccounts reaches the secondary,
        // then restore the original response order for the SDK.
        const [mainResponse, secondaryResponse] = await Promise.all([
            retryFetch(mainEndpoint, { ...init, body: JSON.stringify(primary) }),
            listAccounts(target, mainEndpoint, { ...init, body: JSON.stringify(secondary) })
        ]);
        if (!mainResponse.ok) return mainResponse;
        if (!secondaryResponse.ok) return secondaryResponse;
        const [mainRows, secondaryRows] = await Promise.all([mainResponse.json(), secondaryResponse.json()]);
        if (!Array.isArray(mainRows) || !Array.isArray(secondaryRows)) {
            throw new Error('split Solana RPC batch returned an invalid response');
        }
        const byId = new Map([...mainRows, ...secondaryRows].map(row => [row.id, row]));
        const ordered = rows.map(row => byId.get(row.id));
        if (ordered.some(row => !row)) throw new Error('split Solana RPC batch omitted a response');
        return new Response(JSON.stringify(ordered), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return dispatch;
}

function parseJsonRequests(body) {
    try { return typeof body === 'string' ? JSON.parse(body) : body; } catch { return null; }
}

export function createRpcConnection(endpoint, commitment = 'confirmed', retryOptions = {}) {
    const programAccountsEndpoint = Object.hasOwn(retryOptions, 'programAccountsEndpoint')
        ? retryOptions.programAccountsEndpoint
        : process.env.SOLANA_PROGRAM_ACCOUNTS_RPC_URL;
    return new Connection(endpoint, {
        commitment,
        // Use one bounded retry policy rather than multiplying it by web3's rate-limit retries.
        disableRetryOnRateLimit: true,
        fetch: createRetryingRpcFetch({ ...retryOptions, primaryEndpoint: endpoint, programAccountsEndpoint })
    });
}
