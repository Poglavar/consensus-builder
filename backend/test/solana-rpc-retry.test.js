import { describe, expect, it, vi } from 'vitest';
import { PublicKey } from '@solana/web3.js';
import { createRetryingRpcFetch, createRpcConnection, createRequestPacer, rpcMinIntervalMs } from '../solana/rpc.js';
import { createRpcMethodCounter, diffRpcCounts, sumRpcCounts } from '../solana/rpc-method-counts.js';

const rpcUrl = 'https://rpc.example.test/provider-secret-key';
const rpcRequest = (method, params = []) => JSON.stringify({ jsonrpc: '2.0', id: 7, method, params });
const response = (body, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
});

describe('bounded Solana RPC retries', () => {
    it('retries 429, 502, and 503 with capped attempts and exponential waits', async () => {
        const fetchImpl = vi.fn()
            .mockResolvedValueOnce(new Response('busy', { status: 429 }))
            .mockResolvedValueOnce(new Response('upstream', { status: 502 }))
            .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
            .mockResolvedValueOnce(response({ jsonrpc: '2.0', id: 7, result: 123 }));
        const wait = vi.fn(async () => {});
        const retry = createRetryingRpcFetch({ fetchImpl, wait, log: vi.fn() });

        const result = await retry(rpcUrl, { method: 'POST', body: rpcRequest('getBalance') });

        expect(result.status).toBe(200);
        expect(fetchImpl).toHaveBeenCalledTimes(4);
        expect(wait.mock.calls.map(([duration]) => duration)).toEqual([1000, 2000, 4000]);
    });

    it('retries a transient JSON-RPC -32005 response', async () => {
        const fetchImpl = vi.fn()
            .mockResolvedValueOnce(response({ jsonrpc: '2.0', id: 7, error: { code: -32005, message: 'node busy' } }))
            .mockResolvedValueOnce(response({ jsonrpc: '2.0', id: 7, result: 456 }));
        const wait = vi.fn(async () => {});
        const retry = createRetryingRpcFetch({ fetchImpl, wait, log: vi.fn() });

        await expect(retry(rpcUrl, { method: 'POST', body: rpcRequest('getAccountInfo') })).resolves.toMatchObject({ status: 200 });
        expect(fetchImpl).toHaveBeenCalledTimes(2);
        expect(wait.mock.calls.map(([duration]) => duration)).toEqual([1000]);
    });

    it('does not retry deterministic JSON-RPC errors or HTTP 413', async () => {
        const deterministic = response({ jsonrpc: '2.0', id: 7, error: { code: -32002, message: 'simulation failed' } });
        const fetchDeterministic = vi.fn().mockResolvedValue(deterministic);
        const retryDeterministic = createRetryingRpcFetch({ fetchImpl: fetchDeterministic, wait: vi.fn(), log: vi.fn() });
        await expect(retryDeterministic(rpcUrl, { method: 'POST', body: rpcRequest('simulateTransaction') })).resolves.toBe(deterministic);
        expect(fetchDeterministic).toHaveBeenCalledTimes(1);

        const tooLarge = new Response('too large', { status: 413 });
        const fetchTooLarge = vi.fn().mockResolvedValue(tooLarge);
        const retryTooLarge = createRetryingRpcFetch({ fetchImpl: fetchTooLarge, wait: vi.fn(), log: vi.fn() });
        await expect(retryTooLarge(rpcUrl, { method: 'POST', body: rpcRequest('getMultipleAccounts') })).resolves.toBe(tooLarge);
        expect(fetchTooLarge).toHaveBeenCalledTimes(1);
    });

    it('never retries requestAirdrop, even after a retryable HTTP response', async () => {
        const fetchImpl = vi.fn().mockResolvedValue(new Response('busy', { status: 429 }));
        const wait = vi.fn();
        const retry = createRetryingRpcFetch({ fetchImpl, wait, log: vi.fn() });

        await retry(rpcUrl, { method: 'POST', body: rpcRequest('requestAirdrop') });

        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(wait).not.toHaveBeenCalled();
    });

    it('bounds network failures to four attempts', async () => {
        const fetchImpl = vi.fn().mockRejectedValue(new TypeError('socket reset'));
        const wait = vi.fn(async () => {});
        const retry = createRetryingRpcFetch({ fetchImpl, wait, log: vi.fn() });

        await expect(retry(rpcUrl, { method: 'POST', body: rpcRequest('getBalance') })).rejects.toThrow('socket reset');
        expect(fetchImpl).toHaveBeenCalledTimes(4);
        expect(wait.mock.calls.map(([duration]) => duration)).toEqual([1000, 2000, 4000]);
    });

    it('stops when the caller aborts during a retry wait', async () => {
        const controller = new AbortController();
        const fetchImpl = vi.fn().mockResolvedValue(new Response('busy', { status: 429 }));
        const wait = vi.fn(async (_duration, _value, options) => {
            controller.abort(new Error('caller cancelled'));
            options.signal.throwIfAborted();
        });
        const retry = createRetryingRpcFetch({ fetchImpl, wait, log: vi.fn() });

        await expect(retry(rpcUrl, { method: 'POST', body: rpcRequest('getBalance'), signal: controller.signal }))
            .rejects.toMatchObject({ message: 'caller cancelled' });
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(wait).toHaveBeenCalledTimes(1);
    });

    it('replays sendTransaction with byte-identical body and keeps URL/body out of logs', async () => {
        const body = rpcRequest('sendTransaction', ['signed-transaction-bytes-secret']);
        const logs = [];
        const fetchImpl = vi.fn()
            .mockResolvedValueOnce(new Response('busy', { status: 429 }))
            .mockResolvedValueOnce(response({ jsonrpc: '2.0', id: 7, result: 'signature' }));
        const retry = createRetryingRpcFetch({ fetchImpl, wait: async () => {}, log: message => logs.push(message) });

        await retry(rpcUrl, { method: 'POST', body });

        expect(fetchImpl.mock.calls.map(([, init]) => init.body)).toEqual([body, body]);
        expect(logs).toHaveLength(1);
        expect(logs[0]).toContain('sendTransaction');
        expect(logs.join('\n')).not.toContain('provider-secret-key');
        expect(logs.join('\n')).not.toContain('signed-transaction-bytes-secret');
    });

    it('counts each JSON-RPC batch member at the transport boundary, including retries', async () => {
        const rpcCounter = createRpcMethodCounter();
        const body = JSON.stringify([
            { jsonrpc: '2.0', id: 1, method: 'getTransaction', params: [] },
            { jsonrpc: '2.0', id: 2, method: 'getBalance', params: [] }
        ]);
        const fetchImpl = vi.fn()
            .mockResolvedValueOnce(new Response('busy', { status: 429 }))
            .mockResolvedValueOnce(new Response(JSON.stringify([
                { jsonrpc: '2.0', id: 1, result: null }, { jsonrpc: '2.0', id: 2, result: null }
            ]), { status: 200, headers: { 'content-type': 'application/json' } }));
        const retry = createRetryingRpcFetch({ fetchImpl, onRpcRequest: rpcCounter.onRequest, wait: async () => {}, log: vi.fn() });

        await retry(rpcUrl, { method: 'POST', body });

        expect(rpcCounter.snapshot()).toEqual({ getTransaction: 2, getBalance: 2 });
        expect(rpcCounter.total()).toBe(4);
    });

    it('computes per-turn RPC deltas and totals via diffRpcCounts and sumRpcCounts', () => {
        const before = { getAccountInfo: 2, getMultipleAccounts: 3 };
        const after = { getAccountInfo: 2, getMultipleAccounts: 5, getBalance: 1 };
        const delta = diffRpcCounts(before, after);
        expect(delta).toEqual({ getMultipleAccounts: 2, getBalance: 1 });
        expect(sumRpcCounts(delta)).toBe(3);
        expect(sumRpcCounts(null)).toBe(0);
    });

    it('uses the configured fetch through a real web3 Connection request', async () => {
        const fetchImpl = vi.fn(async (_input, init) => {
            const request = JSON.parse(init.body);
            expect(request.method).toBe('getBalance');
            return response({ jsonrpc: '2.0', id: request.id, result: { context: { slot: 1 }, value: 9876 } });
        });
        const rpcCounter = createRpcMethodCounter();
        const connection = createRpcConnection(rpcUrl, 'confirmed', { fetchImpl, onRpcRequest: rpcCounter.onRequest, wait: vi.fn(), log: vi.fn() });

        await expect(connection.getBalance(new PublicKey('11111111111111111111111111111111'))).resolves.toBe(9876);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(rpcCounter.snapshot()).toEqual({ getBalance: 1 });
    });

    it('routes only getProgramAccounts to the configured endpoint after verifying the network once', async () => {
        const primary = 'https://primary.example.test/rpc';
        const secondary = 'https://program-accounts.example.test/rpc';
        const fetchImpl = vi.fn(async (endpoint, init) => {
            const request = JSON.parse(init.body);
            if (request.method === 'getGenesisHash') return response({ jsonrpc: '2.0', id: request.id, result: 'same-cluster' });
            expect(request.method).toBe('getProgramAccounts');
            return response({ jsonrpc: '2.0', id: request.id, result: [] });
        });
        vi.stubEnv('SOLANA_PROGRAM_ACCOUNTS_RPC_URL', secondary);
        try {
            const connection = createRpcConnection(primary, 'confirmed', { fetchImpl, wait: vi.fn(), log: vi.fn() });

            await expect(connection.getProgramAccounts(new PublicKey('11111111111111111111111111111111'))).resolves.toEqual([]);
            await expect(connection.getProgramAccounts(new PublicKey('11111111111111111111111111111111'))).resolves.toEqual([]);
        } finally {
            vi.unstubAllEnvs();
        }
        const dispatched = fetchImpl.mock.calls.map(([endpoint, init]) => [endpoint, JSON.parse(init.body).method]);
        expect(dispatched).toEqual([
            [primary, 'getGenesisHash'],
            [secondary, 'getGenesisHash'],
            [secondary, 'getProgramAccounts'],
            [secondary, 'getProgramAccounts']
        ]);
    });

    it('refuses to use a secondary program-accounts endpoint on a different network', async () => {
        const primary = 'https://primary.example.test/rpc';
        const secondary = 'https://program-accounts.example.test/rpc';
        const fetchImpl = vi.fn(async (endpoint, init) => {
            const request = JSON.parse(init.body);
            const result = endpoint === primary ? 'cluster-a' : 'cluster-b';
            return response({ jsonrpc: '2.0', id: request.id, result });
        });
        const retry = createRetryingRpcFetch({
            fetchImpl,
            primaryEndpoint: primary,
            programAccountsEndpoint: secondary,
            wait: vi.fn(),
            log: vi.fn()
        });

        await expect(retry(primary, { method: 'POST', body: rpcRequest('getProgramAccounts') }))
            .rejects.toThrow('different Solana network');
        expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it('retries secondary network verification after a transient genesis failure', async () => {
        const primary = 'https://retry-primary.example.test/rpc';
        const secondary = 'https://retry-program-accounts.example.test/rpc';
        let failedPrimaryGenesis = false;
        const fetchImpl = vi.fn(async (endpoint, init) => {
            const request = JSON.parse(init.body);
            if (request.method === 'getGenesisHash') {
                if (endpoint === primary && !failedPrimaryGenesis) {
                    failedPrimaryGenesis = true;
                    throw new TypeError('temporary network reset');
                }
                return response({ jsonrpc: '2.0', id: request.id, result: 'same-cluster' });
            }
            if (request.method === 'getBalance') {
                return response({ jsonrpc: '2.0', id: request.id, result: { context: { slot: 1 }, value: 321 } });
            }
            expect(request.method).toBe('getProgramAccounts');
            return response({ jsonrpc: '2.0', id: request.id, result: [] });
        });
        const connection = createRpcConnection(primary, 'confirmed', {
            programAccountsEndpoint: secondary,
            fetchImpl,
            attempts: 1,
            wait: vi.fn(),
            log: vi.fn()
        });
        const owner = new PublicKey('11111111111111111111111111111111');

        await expect(connection.getProgramAccounts(owner)).rejects.toThrow('temporary network reset');
        await expect(connection.getBalance(owner)).resolves.toBe(321);
        await expect(connection.getProgramAccounts(owner)).resolves.toEqual([]);

        const dispatched = fetchImpl.mock.calls.map(([endpoint, init]) => [endpoint, JSON.parse(init.body).method]);
        expect(dispatched).toEqual([
            [primary, 'getGenesisHash'],
            [secondary, 'getGenesisHash'],
            [primary, 'getBalance'],
            [primary, 'getGenesisHash'],
            [secondary, 'getGenesisHash'],
            [secondary, 'getProgramAccounts']
        ]);
    });

    it('splits a mixed JSON-RPC batch so only the list method reaches the secondary', async () => {
        const primary = 'https://primary.example.test/rpc';
        const secondary = 'https://program-accounts.example.test/rpc';
        const body = JSON.stringify([
            { jsonrpc: '2.0', id: 1, method: 'getBalance', params: [] },
            { jsonrpc: '2.0', id: 2, method: 'getProgramAccounts', params: [] }
        ]);
        const fetchImpl = vi.fn(async (endpoint, init) => {
            const payload = JSON.parse(init.body);
            if (!Array.isArray(payload) && payload.method === 'getGenesisHash') {
                return response({ jsonrpc: '2.0', id: payload.id, result: 'same-cluster' });
            }
            const rows = Array.isArray(payload) ? payload : [payload];
            const replies = rows.map(row => ({ jsonrpc: '2.0', id: row.id, result: row.method === 'getBalance' ? 12 : [] }));
            return response(Array.isArray(payload) ? replies : replies[0]);
        });
        const retry = createRetryingRpcFetch({ fetchImpl, primaryEndpoint: primary, programAccountsEndpoint: secondary, wait: vi.fn(), log: vi.fn() });

        const result = await retry(primary, { method: 'POST', body });

        expect(await result.json()).toEqual([
            { jsonrpc: '2.0', id: 1, result: 12 },
            { jsonrpc: '2.0', id: 2, result: [] }
        ]);
        const routed = fetchImpl.mock.calls.slice(2).map(([endpoint, init]) => [endpoint, JSON.parse(init.body).map(row => row.method)]);
        expect(routed).toEqual([
            [primary, ['getBalance']],
            [secondary, ['getProgramAccounts']]
        ]);
    });

    it('reads program accounts from the primary while the secondary refuses, then tries it again after the pause', async () => {
        const primary = 'https://primary.example.test/rpc';
        const secondary = 'https://spent-quota.example.test/rpc';
        let clock = 0;
        let spent = true;
        const fetchImpl = vi.fn(async (endpoint, init) => {
            const payload = JSON.parse(init.body);
            if (endpoint === secondary && spent) return response({ jsonrpc: '2.0', error: { code: -32429, message: 'max usage reached' } }, 429);
            return response({ jsonrpc: '2.0', id: payload.id, result: payload.method === 'getGenesisHash' ? 'same-cluster' : [endpoint] });
        });
        const log = vi.fn();
        const retry = createRetryingRpcFetch({ fetchImpl, primaryEndpoint: primary, programAccountsEndpoint: secondary, attempts: 1, wait: vi.fn(), log, now: () => clock });
        const list = async () => (await (await retry(primary, { method: 'POST', body: rpcRequest('getProgramAccounts') })).json()).result;

        expect(await list()).toEqual([primary]);
        expect(log).toHaveBeenCalledWith(expect.stringContaining('program-accounts endpoint refused'));
        const afterFirst = fetchImpl.mock.calls.length;
        expect(await list()).toEqual([primary]);
        expect(fetchImpl.mock.calls.slice(afterFirst).map(([endpoint]) => endpoint)).toEqual([primary]);

        spent = false;
        clock += 10 * 60 * 1000 + 1;
        expect(await list()).toEqual([secondary]);
    });
});

describe('RPC request pacing for scheduled agents', () => {
    it('spaces request starts by the minimum interval instead of bursting', async () => {
        const waits = [];
        const pacer = createRequestPacer(1000, { now: () => 0, sleep: async ms => { waits.push(ms); } });
        const fetchImpl = vi.fn(async () => response({ jsonrpc: '2.0', id: 7, result: 1 }));
        const retry = createRetryingRpcFetch({ fetchImpl, pacer, wait: vi.fn(async () => {}), log: vi.fn() });
        // Three requests issued at once: the first starts now, the next ones one and two intervals later.
        await Promise.all([1, 2, 3].map(() => retry(rpcUrl, { method: 'POST', body: rpcRequest('getBlock') })));
        expect(waits).toEqual([1000, 2000]);
        expect(fetchImpl).toHaveBeenCalledTimes(3);
    });

    it('counts every call of a JSON-RPC batch against the pace', async () => {
        const waits = [];
        const pacer = createRequestPacer(1000, { now: () => 0, sleep: async ms => { waits.push(ms); } });
        const fetchImpl = vi.fn(async (_url, init) => response(JSON.parse(init.body).map(row => ({ jsonrpc: '2.0', id: row.id, result: null }))));
        const retry = createRetryingRpcFetch({ fetchImpl, pacer, wait: vi.fn(async () => {}), log: vi.fn() });
        const batch = JSON.stringify([1, 2, 3].map(id => ({ jsonrpc: '2.0', id, method: 'getTransaction', params: [] })));
        // A batch of three getTransaction calls books three slots: the next request waits three intervals.
        await retry(rpcUrl, { method: 'POST', body: batch });
        await retry(rpcUrl, { method: 'POST', body: JSON.stringify([{ jsonrpc: '2.0', id: 4, method: 'getSlot', params: [] }]) });
        expect(waits).toEqual([3000]);
    });

    it('starts an attempt timeout only once the request has its slot, so a queued burst does not time out', async () => {
        // Real timers: five parallel reads paced 30 ms apart wait up to 120 ms in the queue, longer than the
        // 40 ms per-attempt timeout. Queue time must not count against it (no abort, no retry).
        const pacer = createRequestPacer(30);
        const fetchImpl = vi.fn(async (_url, init) => {
            if (init.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
            return response({ jsonrpc: '2.0', id: 7, result: 1 });
        });
        const log = vi.fn();
        const retry = createRetryingRpcFetch({ fetchImpl, pacer, timeoutMs: 40, wait: vi.fn(async () => {}), log });
        const results = await Promise.all([1, 2, 3, 4, 5].map(() => retry(rpcUrl, { method: 'POST', body: rpcRequest('getAccountInfo') })));
        expect(results.map(result => result.status)).toEqual([200, 200, 200, 200, 200]);
        expect(fetchImpl).toHaveBeenCalledTimes(5);
        expect(log).not.toHaveBeenCalled();
    });

    it('waits out a refusal longer than 30 s in a scheduled job, while the API still gives up after four attempts', async () => {
        // Public devnet's per-IP refusal: 429 with Retry-After 10, five times in a row, then an answer.
        const refusedFiveTimes = () => {
            const fetchImpl = vi.fn(async () => response({ jsonrpc: '2.0', id: 7, result: 5 }));
            for (let i = 0; i < 5; i += 1) {
                fetchImpl.mockResolvedValueOnce(new Response('{"jsonrpc":"2.0","error":{"code":429,"message":"Connection rate limits exceeded"}}',
                    { status: 429, headers: { 'retry-after': '10' } }));
            }
            return fetchImpl;
        };
        const jobFetch = refusedFiveTimes();
        const jobWait = vi.fn(async () => {});
        const job = createRetryingRpcFetch({ fetchImpl: jobFetch, minIntervalMs: 1250, pacer: async () => {}, wait: jobWait, log: vi.fn() });
        const answered = await job(rpcUrl, { method: 'POST', body: rpcRequest('getBalance') });
        expect(answered.status).toBe(200);
        expect(jobFetch).toHaveBeenCalledTimes(6);
        expect(jobWait.mock.calls.map(([duration]) => duration)).toEqual([10000, 10000, 20000, 40000, 60000]);

        const apiFetch = refusedFiveTimes();
        const apiWait = vi.fn(async () => {});
        const api = createRetryingRpcFetch({ fetchImpl: apiFetch, minIntervalMs: 0, wait: apiWait, log: vi.fn() });
        const refused = await api(rpcUrl, { method: 'POST', body: rpcRequest('getBalance') });
        expect(refused.status).toBe(429);
        expect(apiFetch).toHaveBeenCalledTimes(4);
        expect(apiWait.mock.calls.map(([duration]) => duration)).toEqual([10000, 10000, 10000]);
    });

    it('reads the interval from SOLANA_RPC_MIN_INTERVAL_MS, unpaced when unset, and refuses nonsense', () => {
        expect(rpcMinIntervalMs({})).toBe(0);
        expect(rpcMinIntervalMs({ SOLANA_RPC_MIN_INTERVAL_MS: '1000' })).toBe(1000);
        expect(() => rpcMinIntervalMs({ SOLANA_RPC_MIN_INTERVAL_MS: 'slow' })).toThrow(/non-negative integer/);
        expect(() => rpcMinIntervalMs({ SOLANA_RPC_MIN_INTERVAL_MS: '-5' })).toThrow(/non-negative integer/);
    });
});
