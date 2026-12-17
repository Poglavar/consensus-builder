// The land-event oracle's job body behind oracle/agreement-lifecycle-job.mjs: for each chain the index
// records agreements on (a Solana cluster, each EVM chain with an Agreement contract) checks that the
// RPC is that chain, runs one agreement lifecycle pass (agreement-lifecycle.js: `onchain` refreshes,
// `agreement_lifecycle` and per-parcel `agreement_executed` land events) and turns the results into
// one run verdict. Every step is injectable, so the ordering and the verdict are testable without RPC
// or PostgreSQL.

import { syncAgreementLifecycle } from './agreement-lifecycle.js';

export const timestampedLog = message => console.log(`[${new Date().toISOString()}] [agreement-lifecycle] ${message}`);

/** Why a finished pass must fail the run, or null: accounts that are not the agreement's, terminal
 * accounts whose transaction was not found and agreements whose step threw are per-item failures
 * that poison the verdict. */
export function landEventProblem(result) {
    const problems = [];
    if (result.invalidAccounts.length) problems.push(`${result.invalidAccounts.length} agreement account(s) missing or not the agreement's`);
    if (result.missingEvidence.length) problems.push(`${result.missingEvidence.length} terminal agreement(s) lack their transaction`);
    if (result.failed.length) problems.push(`${result.failed.length} agreement(s) failed: ${result.failed.slice(0, 3).map(item => `${item.cid} (${item.error})`).join(', ')}`);
    return problems.length ? problems.join('; ') : null;
}

/**
 * @param {{ pool, chain, apply?: boolean, now?: () => number, log?: (message: string) => void,
 *   sync?: typeof syncAgreementLifecycle }} options  chain: agreements/onchain.js createAgreementChain
 * @returns {Promise<{ result: object|null, error: Error|null, exitCode: 0|1 }>}  result null only when
 *   the network check or the pass itself threw
 */
export async function runLandEventJob({ pool, chain, apply = false, now = () => Date.now(), log = timestampedLog, sync = syncAgreementLifecycle } = {}) {
    // Every event is labelled with the chain: check the RPC really is it before anything is written.
    try {
        await chain.connection();
    } catch (error) {
        log(`network check failed: ${error.message}`);
        return { result: null, error, exitCode: 1 };
    }
    let result;
    try {
        result = await sync({ pool, chain, apply, now, log });
    } catch (error) {
        log(`agreement lifecycle pass failed: ${error.stack || error.message}`);
        return { result: null, error, exitCode: 1 };
    }
    log(`pass done: scanned ${result.scanned} · onchain written ${result.reconciled} · moved ${result.moved} · terminal ${result.terminal} · events ${result.events.length} · inserted ${result.inserted} · invalid ${result.invalidAccounts.length} · missing evidence ${result.missingEvidence.length} · failed ${result.failed.length}${apply ? '' : ' (dry run, nothing written)'}`);
    const problem = landEventProblem(result);
    return { result, error: problem ? new Error(problem) : null, exitCode: problem ? 1 : 0 };
}

// Lists concatenated and counters summed over the passes of several chains.
const MERGED_LISTS = ['events', 'invalidAccounts', 'missingEvidence', 'failed'];
const MERGED_COUNTS = ['scanned', 'complete', 'reconciled', 'moved', 'terminal', 'inserted'];
export function mergeLandEventResults(results) {
    const merged = { dryRun: results.every(result => result.dryRun) };
    for (const key of MERGED_COUNTS) merged[key] = results.reduce((sum, result) => sum + Number(result[key] || 0), 0);
    for (const key of MERGED_LISTS) merged[key] = results.flatMap(result => result[key] || []);
    return merged;
}

/**
 * One runLandEventJob per chain, in order, its lines prefixed with the chain; one chain's failure (its
 * network check, its pass, its per-agreement problems) never stops the next. The result merges the
 * finished passes (null when none finished); the error names each chain that failed.
 * @param {{ chains: object[] } & Omit<Parameters<typeof runLandEventJob>[0], 'chain'>} options
 * @returns {Promise<{ result: object|null, error: Error|null, exitCode: 0|1 }>}
 */
export async function runLandEventJobs({ chains, log = timestampedLog, ...options }) {
    const results = [];
    const errors = [];
    for (const chain of chains) {
        const label = chain.family === 'evm' ? chain.name : chain.cluster;
        const job = await runLandEventJob({ ...options, chain, log: line => log(`[${label}] ${line}`) });
        if (job.result) results.push(job.result);
        if (job.error) errors.push(`${label}: ${job.error.message}`);
    }
    return {
        result: results.length ? mergeLandEventResults(results) : null,
        error: errors.length ? new Error(errors.join('; ')) : null,
        exitCode: errors.length ? 1 : 0
    };
}
