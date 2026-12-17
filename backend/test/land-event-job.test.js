// The land-event job body (oracle/land-event-job.js) behind oracle/agreement-lifecycle-job.mjs: the RPC is
// checked to be the cluster before the agreement lifecycle pass runs, a failed check or pass fails the run
// without a result, and the per-agreement problems a finished pass reports (accounts that are not the
// agreement's, terminal accounts without their transaction, agreements whose step threw) poison the
// verdict. runLandEventJobs runs one such job per chain (the Solana cluster, then each EVM chain) and
// one chain's failure does not stop the next. The pass is a stub here except where the real chain
// reader proves the ordering.
import { describe, expect, it } from 'vitest';
import { createMockPool } from './helpers/mock-pool.js';
import { createAgreementChain } from '../agreements/onchain.js';
import { landEventProblem, mergeLandEventResults, runLandEventJob, runLandEventJobs } from '../oracle/land-event-job.js';

const CLEAN = Object.freeze({
    scanned: 3, reconciled: 3, moved: 1, terminal: 1, events: [{ id: 'e1' }, { id: 'e2' }], inserted: 2,
    invalidAccounts: [], missingEvidence: [], failed: [], dryRun: false
});

function harness({ connection = async () => ({}), result = CLEAN, throws = null } = {}) {
    const calls = [];
    const lines = [];
    return {
        calls,
        lines,
        options: {
            pool: { query: async () => ({ rows: [] }) },
            chain: { cluster: 'devnet', connection: async () => { calls.push('network'); return connection(); } },
            log: line => lines.push(line),
            sync: async options => {
                calls.push('sync');
                if (throws) throw new Error(throws);
                return { ...result, dryRun: !options.apply, received: options };
            }
        }
    };
}

describe('runLandEventJob', () => {
    it('checks the network, then runs one pass with the options it was given', async () => {
        const h = harness();
        const now = () => 1;
        const job = await runLandEventJob({ ...h.options, apply: true, now });
        expect(h.calls).toEqual(['network', 'sync']);
        expect(job).toMatchObject({ exitCode: 0, error: null, result: { inserted: 2, dryRun: false } });
        expect(job.result.received).toMatchObject({ pool: h.options.pool, chain: h.options.chain, apply: true, now });
        expect(h.lines.at(-1)).toBe('pass done: scanned 3 · onchain written 3 · moved 1 · terminal 1 · events 2 · inserted 2 · invalid 0 · missing evidence 0 · failed 0');
    });

    it('says a dry run wrote nothing', async () => {
        const h = harness();
        const job = await runLandEventJob(h.options);
        expect(job.result.dryRun).toBe(true);
        expect(h.lines.at(-1)).toMatch(/\(dry run, nothing written\)$/);
    });

    it('fails without a result, and without a pass, when the RPC is not the cluster', async () => {
        const h = harness({ connection: async () => { throw Object.assign(new Error('the RPC for devnet answers genesis X'), { code: 'rpc-wrong-cluster' }); } });
        const job = await runLandEventJob(h.options);
        expect(h.calls).toEqual(['network']);
        expect(job).toMatchObject({ result: null, exitCode: 1, error: { code: 'rpc-wrong-cluster' } });
        expect(h.lines).toEqual(['network check failed: the RPC for devnet answers genesis X']);
    });

    it('checks the genesis of the real chain reader before the pass touches the index', async () => {
        const pool = createMockPool();
        const chain = createAgreementChain({ connection: { getGenesisHash: async () => 'another-cluster' } });
        const lines = [];
        const job = await runLandEventJob({ pool, chain, apply: true, log: line => lines.push(line) });
        expect(job.exitCode).toBe(1);
        expect(job.error.code).toBe('rpc-wrong-cluster');
        expect(pool.getCalls()).toEqual([]);
    });

    it('fails without a result when the pass throws', async () => {
        const h = harness({ throws: 'database down' });
        const job = await runLandEventJob(h.options);
        expect(job).toMatchObject({ result: null, exitCode: 1, error: { message: 'database down' } });
        expect(h.lines.at(-1)).toMatch(/^agreement lifecycle pass failed: Error: database down/);
    });

    it('fails the run on per-agreement problems, keeping the result', async () => {
        const failed = [1, 2, 3, 4].map(n => ({ cid: `cid-${n}`, error: `boom ${n}` }));
        const h = harness({ result: { ...CLEAN, invalidAccounts: [{ cid: 'x' }], missingEvidence: ['acc-1', 'acc-2'], failed } });
        const job = await runLandEventJob(h.options);
        expect(job.exitCode).toBe(1);
        expect(job.result.failed).toHaveLength(4);
        expect(job.error.message).toBe('1 agreement account(s) missing or not the agreement\'s; 2 terminal agreement(s) lack their transaction; '
            + '4 agreement(s) failed: cid-1 (boom 1), cid-2 (boom 2), cid-3 (boom 3)');
    });
});

describe('landEventProblem', () => {
    it('is null for a clean pass and names each kind of problem alone', () => {
        expect(landEventProblem(CLEAN)).toBeNull();
        expect(landEventProblem({ ...CLEAN, invalidAccounts: [{}] })).toBe('1 agreement account(s) missing or not the agreement\'s');
        expect(landEventProblem({ ...CLEAN, missingEvidence: ['a'] })).toBe('1 terminal agreement(s) lack their transaction');
        expect(landEventProblem({ ...CLEAN, failed: [{ cid: 'c', error: 'e' }] })).toBe('1 agreement(s) failed: c (e)');
    });
});

describe('runLandEventJobs', () => {
    const chainOf = (label, { family = 'solana', fails = null } = {}) => ({
        family, ...(family === 'evm' ? { name: label } : { cluster: label }),
        connection: async () => { if (fails) throw new Error(fails); return {}; }
    });

    it('runs every chain in order, prefixing its lines, and goes on past a chain that fails', async () => {
        const passed = [];
        const lines = [];
        const sync = async ({ chain }) => {
            passed.push(chain.cluster || chain.name);
            return { ...CLEAN, missingEvidence: chain.name === 'Base Sepolia' ? ['0xkey'] : [] };
        };
        const chains = [chainOf('devnet'), chainOf('Local chain', { family: 'evm', fails: 'connect ECONNREFUSED' }), chainOf('Base Sepolia', { family: 'evm' })];
        const job = await runLandEventJobs({ pool: { query: async () => ({ rows: [] }) }, chains, sync, apply: true, log: line => lines.push(line) });
        expect(passed).toEqual(['devnet', 'Base Sepolia']);
        expect(job.exitCode).toBe(1);
        expect(job.error.message).toBe('Local chain: connect ECONNREFUSED; Base Sepolia: 1 terminal agreement(s) lack their transaction');
        expect(job.result).toMatchObject({ scanned: 6, inserted: 4, missingEvidence: ['0xkey'], dryRun: false });
        expect(job.result.events).toHaveLength(4);
        expect(lines).toContain('[Local chain] network check failed: connect ECONNREFUSED');
        expect(lines.filter(line => line.startsWith('[devnet] pass done'))).toHaveLength(1);
    });

    it('is clean when every chain is, and has no result when none finished', async () => {
        const sync = async () => ({ ...CLEAN });
        expect(await runLandEventJobs({ chains: [chainOf('devnet')], sync, log: () => {} })).toMatchObject({ exitCode: 0, error: null, result: { scanned: 3 } });
        expect(await runLandEventJobs({ chains: [chainOf('devnet', { fails: 'down' })], sync, log: () => {} })).toMatchObject({ exitCode: 1, result: null });
        expect(mergeLandEventResults([{ ...CLEAN, dryRun: true }, { ...CLEAN, dryRun: false }])).toMatchObject({ scanned: 6, moved: 2, dryRun: false });
    });
});
