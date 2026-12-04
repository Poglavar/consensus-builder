#!/usr/bin/env node
// Generic runner for "society" personas: any personas.json role with a pure policy module at
// agents/policies/<role>.js (contrarian, speculator, ...). Each turn reads the agreements of the
// persona's cities from the index with their accounts' on-chain status, their markets and the persona's
// own history, asks the policy (or, explicitly, an LLM choosing among the policy's options) for ONE
// action or none, and executes it through the shared action engine with the same consensus.agent_run
// checkpoints, caps and Telegram summary as the proposer and supporter. The subject of every market,
// pledge and claim is the agreement's chain account.
// Before the role's policy, every turn first collects winnings: a claim on a settled market the
// persona is owed money from (policies/collect.js). Dry run by default; --live signs on devnet.
// --turns N plays N game days in one invocation; --slot S lets a persona run several times a day.

import 'dotenv/config';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createPool } from '../db/connection.cjs';
import { Keypair, PublicKey } from '@solana/web3.js';
import { accountsPerRequest, getMultipleAccountsBatched } from '../solana/account-batching.js';
import { fitsBudget, isOpen, isOthersOpen } from './policies/common.js';
import { societyHistory } from './policies/history.js';
import { decideTurn } from './policies/collect.js';
import { societyPolicy, societySlot, societyTurns, societyTurnSpent, societyBudget } from './run-policy.js';
import { ensurePledgeBookAndSet } from './pledger.js';
import { buyAgreementShares, sellAgreementShares, readAgreementMarket, readAgreementMarkets, readHeldPosition, usdcToAtomic } from './bettor.js';
import { claimAgreementMarket, resolveAgreementMarket, revokePledge } from './lifecycle-actions.js';
import { assertUnderCap, dailyCapUsd, dailySpendUsd, failStaleRuns, getRun, listPersonaRuns, recordCosts, STALE_RUN_HOURS, startRun, updateRun } from './ledger.js';
import { markAgentRunFailed, markAgentRunFundingShort, safeFailureDiagnostic } from './run-failure.js';
import { createAgentLlm, estimateBatchCostUsd, runPickBatch } from './llm-picker.js';
import { buildChoiceRequest, optionId, parseChoice } from './society-llm.js';
import { createRpcConnection } from '../solana/rpc.js';
import { createRpcMethodCounter, diffRpcCounts, sumRpcCounts } from '../solana/rpc-method-counts.js';
import { ensureBotSolFunding, fundBotAction, isFundingSourceShort } from './funding.js';
import { sendAndConfirmPolling } from './solana-send.js';
import { isEntrypoint } from './entrypoint.js';
import { assertNoOperatorOppositeSide, loadOperatorWallets, readOperatorOppositeCids } from './operator-positions.js';
import { discoverAgreements, isMinted, readAgreementStatuses } from './discovery.js';
import { createIndexClient } from './publication-client.js';
import { executeHomeAction, gatherHomes, HOME_ACTIONS, homeActivity, homeActivityMessage } from './homebuyer-chain.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const actionEngineApi = require('../../frontend/js/agent-action-engine.js');
const web3 = require('@solana/web3.js');
const supportClient = require('../../frontend/js/solana/pledge-client.js');
const marketClient = require('../../frontend/js/solana/lmsr-client.js');
supportClient.configure({ web3 });
marketClient.configure({ web3 });
const USDC_DEVNET = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
const { SIDE_NO, SIDE_YES } = marketClient.constants;
const CORE_ROLES = new Set(['proposer', 'supporter', 'lens-member']);
const CONTROLLERS = ['algorithm', 'llm'];
// Agreements whose designs are read for a policy that needs them (records), per turn.
const MAX_RECORDS = 40;
// Agreements read per turn: index pages (newest first) and, of those, minted ones whose market and
// positions are read. A cut is logged, never silent.
const MAX_MINTED = 500;
const PLEDGE_STATUS = ['active', 'fulfilled', 'revoked', 'voided'];

function usage(code) {
    console.log([
        'Society agent: one persona with a policy module (agents/policies/<role>.js) → one action or none per turn.', '',
        '  --persona NAME       The persona (required), e.g. preservationist-01 or speculator-01',
        '  --dry-run            (default) decide and print; no database or Solana writes',
        '  --live               Checkpoint and submit on devnet',
        '  --turns N            Play N game days (1-10): run ids <day>-<persona>-t<k>, seeds <day>:t<k>;',
        '                       the caps bound the whole invocation. Without it: run id <day>-<persona>',
        '  --slot LABEL         Run again on the same day: run ids <day>-<LABEL>-<persona>[-t<k>], seeds',
        '                       <day>:<LABEL>[:t<k>]; "auto" = h + the UTC hour (h08). The run day is unchanged',
        '  --personas FILE      Alternate personas.json (dry runs of a persona not yet configured)',
        '  --controller TYPE    algorithm (default, $0) or llm (explicit Anthropic batch choosing among the policy\'s options)',
        '  --day YYYY-MM-DD     UTC run day (default: today)',
        '  --api URL            Backend base URL',
        '  --help               This text', '',
        'Env: SOLANA_RPC_MAX_ACCOUNTS (100; 1-100 per RPC request), AGENT_SOCIETY_ACTION_CAP (4),',
        '     AGENT_SOCIETY_USDC_CAP (0.05) per invocation; AGENT_LLM_* with --controller llm.'
    ].join('\n'));
    process.exit(code);
}

function parseArgs(argv) {
    if (!argv.length) usage(0);
    const args = { controller: 'algorithm' };
    for (let index = 0; index < argv.length; index += 1) {
        const token = argv[index];
        if (token === '--help') usage(0);
        if (token === '--dry-run') { args.dryRun = true; continue; }
        if (token === '--live') { args.live = true; continue; }
        if (!token.startsWith('--') || !argv[index + 1] || argv[index + 1].startsWith('--')) usage(2);
        args[token.slice(2)] = argv[index + 1];
        index += 1;
    }
    if (args.dryRun && args.live) usage(2);
    if (!args.persona || !CONTROLLERS.includes(args.controller)) usage(2);
    if (args.turns !== undefined) {
        if (!/^\d+$/.test(args.turns)) usage(2);
        args.turns = Number(args.turns);
    }
    try { args.slot = societySlot(args.slot ?? null); } catch (_) { usage(2); }
    return args;
}

function log(message) {
    console.log(`[${new Date().toISOString()}] ${message}`);
}

function expandHome(value) {
    return value.startsWith('~/') ? path.join(os.homedir(), value.slice(2)) : value;
}

export function loadSocietyPersona(name, file = path.join(__dirname, 'personas.json')) {
    const personas = JSON.parse(fs.readFileSync(file, 'utf8')).personas || [];
    const persona = personas.find(item => item.name === name);
    if (!persona) throw new Error(`no persona named ${name} in personas.json`);
    if (!persona.role || CORE_ROLES.has(persona.role) || !/^[a-z][a-z-]*$/.test(persona.role)) {
        throw new Error(`${name} has role ${persona.role || 'proposer'}; society-run handles roles with an agents/policies/<role>.js module`);
    }
    if (!fs.existsSync(path.join(__dirname, 'policies', `${persona.role}.js`))) throw new Error(`no policy module agents/policies/${persona.role}.js for ${name}`);
    return persona;
}

function loadKeypair(persona) {
    const file = expandHome(persona.keypairPath || '');
    if (!persona.keypairPath || !fs.existsSync(file)) {
        throw new Error(`${persona.name} keypair ${persona.keypairPath || '(none)'} does not exist; generate it (solana-keygen new -o ${persona.keypairPath}) and set its wallet in personas.json`);
    }
    const keypair = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, 'utf8'))));
    if (!persona.wallet) throw new Error(`${persona.name} has wallet null in personas.json; set it to ${keypair.publicKey.toBase58()} before a live run`);
    if (persona.wallet !== keypair.publicKey.toBase58()) throw new Error(`${persona.name} keypair does not match configured wallet`);
    return keypair;
}

/**
 * The cities whose agreements a persona reads, newest first. `policy.cities: ['*']` is every city in
 * one unfiltered index read; an explicit list reads each city. Unminted and settled agreements come
 * along on purpose: the policies keep to open ones, the collect step needs the settled ones.
 */
export function discoveryCities(persona) {
    const cities = persona.policy?.cities?.length ? persona.policy.cities.map(String) : ['zagreb'];
    return cities.includes('*') ? [null] : Array.from(new Set(cities));
}

function decodeOrNull(info, decode) {
    return info?.data ? decode(info.data) : null;
}

// Batched account reads preserve address order and use the configured provider limit.
export function readAccounts(connection, addresses, env = process.env) {
    return getMultipleAccountsBatched(connection, addresses, { batchSize: accountsPerRequest(env) });
}

// Everything a policy and the collect step read, gathered fresh for every turn so turn k sees what
// turn k−1 signed. Every minted agreement's on-chain status, its market and both of the persona's
// positions are read (any status); every policy input uses the freshly read chain state.
async function gatherInputs({ index, persona, needs, connection, wallet, operatorWallets = [] }) {
    const decodedAgreements = new Map();
    const agreements = await readAgreementStatuses(await discoverAgreements({ index, cities: discoveryCities(persona), log }), connection, { decodedOut: decodedAgreements });
    let minted = agreements.filter(isMinted);
    if (minted.length > MAX_MINTED) {
        log(`${persona.name}: ${minted.length} minted agreements; reading markets for the newest ${MAX_MINTED}`);
        minted = minted.slice(0, MAX_MINTED);
    }
    const accounts = minted.map(agreement => agreement.account);
    // Reuse the agreement accounts readAgreementStatuses just decoded instead of re-reading them from RPC.
    const contexts = await readAgreementMarkets(connection, accounts, { preloadedAgreements: decodedAgreements });
    const markets = {};
    accounts.forEach(account => {
        const context = contexts.get(account);
        const agreement = minted.find(item => item.account === account);
        agreement.chainStatus = context.agreement.status.toLowerCase();
        agreement.executedAt = context.agreement.executedAt;
        markets[account] = context.market;
    });
    const chainStatuses = Object.fromEntries(minted.map(agreement => [agreement.account, agreement.chainStatus]));

    const positions = {};
    const chain = { noPositionCids: [], yesPositionCids: [], operatorAgainstCids: [], operatorForCids: [], pledges: {} };
    if (wallet) {
        const owner = new PublicKey(wallet);
        const withMarket = accounts.filter(account => markets[account]);
        // Only read the position side(s) this policy trades (speculator holds none; contrarian NO; backer YES).
        const sides = [...(needs.yesPositions ? [SIDE_YES] : []), ...(needs.noPositions ? [SIDE_NO] : [])];
        if (sides.length && withMarket.length) {
            const positionPdas = withMarket.flatMap(account => {
                const market = contexts.get(account).address;
                return sides.map(side => marketClient.getPositionPda(market, owner, side)[0]);
            });
            const positionInfos = await readAccounts(connection, positionPdas);
            withMarket.forEach((account, index) => {
                const address = contexts.get(account).address;
                const entry = { yes: null, no: null };
                sides.forEach((side, offset) => {
                    const pos = marketClient.readPositionAccount(positionInfos[index * sides.length + offset], address, owner, side);
                    if (side === SIDE_YES) entry.yes = pos;
                    else entry.no = pos;
                });
                if (entry.yes || entry.no) positions[account] = entry;
            });
        }
        minted.forEach(agreement => {
            const held = positions[agreement.account];
            if (needs.noPositions && held?.no?.amount > 0n) chain.noPositionCids.push(agreement.cid);
            if (needs.yesPositions && held?.yes?.amount > 0n) chain.yesPositionCids.push(agreement.cid);
        });
        if (operatorWallets.length) {
            if (needs.yesPositions) {
                chain.operatorAgainstCids = await readOperatorOppositeCids({
                    connection, agreements: minted, markets, contexts, side: 'yes', selfWallet: wallet, operatorWallets
                });
            }
            if (needs.noPositions) {
                chain.operatorForCids = await readOperatorOppositeCids({
                    connection, agreements: minted, markets, contexts, side: 'no', selfWallet: wallet, operatorWallets
                });
            }
        }
        if (needs.pledges) {
            // One batched read of every open agreement's commitment PDA, checked as readPledgeCommitment checks it.
            const open = minted.filter(agreement => isOpen(agreement));
            const expected = open.map(agreement => {
                const book = supportClient.getPledgeBookPda(agreement.account)[0];
                return { book: book.toBase58(), proposal: agreement.account, address: supportClient.getPledgeCommitmentPda(book, owner)[0] };
            });
            const infos = await readAccounts(connection, expected.map(item => item.address));
            const programId = supportClient.constants.PROGRAM_ID;
            open.forEach((agreement, i) => {
                const info = infos[i];
                if (!info?.data) return;
                if (info.owner?.toBase58?.() !== programId) throw new Error('Support account belongs to another program.');
                const commitment = supportClient.decodePledgeCommitment(info.data);
                if (commitment.book !== expected[i].book || commitment.proposal !== expected[i].proposal || commitment.owner !== owner.toBase58()) {
                    throw new Error(`pledge commitment of ${agreement.cid} names another book, agreement or owner`);
                }
                chain.pledges[agreement.cid] = { status: PLEDGE_STATUS[commitment.status] || `status-${commitment.status}` };
            });
        }
    }
    let recordFailures = 0;
    if (needs.records) {
        // The designs of the open agreements by others: what a density policy measures.
        const others = minted.filter(agreement => isOthersOpen(agreement, { wallet, personaName: persona.name })).slice(0, MAX_RECORDS);
        try {
            const rows = await index.getDesigns(others.flatMap(agreement => agreement.designCids));
            others.forEach(agreement => {
                agreement.designContents = agreement.designCids.map(cid => rows.get(cid)?.content).filter(Boolean);
                if (agreement.designContents.length < agreement.designCids.length) recordFailures += 1;
            });
        } catch (error) {
            recordFailures = others.length;
            log(`${persona.name}: designs unavailable (${error.message}); scoring agreements from their titles`);
        }
    }
    const terminal = minted.filter(agreement => agreement.chainStatus !== 'active').length;
    const cities = discoveryCities(persona);
    const where = cities[0] === null ? 'every city' : cities.length > 3 ? `${cities.length} cities` : cities.join(', ');
    log(`${persona.name}: ${agreements.length} agreement(s) in ${where}; `
        + `${minted.length} minted on Solana (${terminal} terminal), ${Object.values(markets).filter(Boolean).length} with a market; own positions on ${Object.keys(positions).length} market(s)`);
    return { agreements, markets, positions, chainStatuses, chain, recordFailures };
}

const ADAPTERS = { fundBotAction, buyAgreementShares, sellAgreementShares, readAgreementMarket, readHeldPosition, ensurePledgeBookAndSet, revokePledge, resolveAgreementMarket, claimAgreementMarket, assertNoOperatorOppositeSide };

/**
 * Sign one society action. `adapters` replaces the chain calls in tests. `resumed`: the action is the
 * saved selection of a run killed before it recorded completion, so its stake may already have landed.
 */
export async function execute({ action, connection, keypair, caps, pool, persona, runId, resumed = false, adapters = {}, homes = null, operatorWallets = [] }) {
    const act = { ...ADAPTERS, ...adapters };
    if (action.usdc > caps.maxUsdc + 1e-9) throw new Error(`${action.type} of ${action.amount} USDC exceeds AGENT_SOCIETY_USDC_CAP ${caps.maxUsdc}`);
    // A homebuyer's rounds and flat offers (policies/homebuyer.js, homebuyer-chain.js).
    if (HOME_ACTIONS.has(action.type)) {
        return (act.executeHomeAction || executeHomeAction)({ action, connection, keypair, pool, persona, ...homes,
            maxUsdcAtomic: usdcToAtomic(String(caps.maxUsdc)), sendAndConfirm: sendAndConfirmPolling });
    }
    if (action.type === 'stake' && (action.side === 'yes' || action.side === 'no')) {
        const side = action.side === 'yes' ? SIDE_YES : SIDE_NO;
        const context = await act.readAgreementMarket(connection, action.account);
        if (!context.market) throw Object.assign(new Error('The sponsor has not opened the canonical agreement market.'), { code: 'MARKET_NOT_OPEN' });
        // The policies never stake a side the persona already holds, so a held position on a resumed
        // stake is that stake, landed before the kill: replay it instead of buying (and funding) twice.
        if (resumed) {
            const held = await act.readHeldPosition(context, keypair.publicKey, side);
            if (held) return { marketPda: context.address.toBase58(), signature: null, shares: held.amount, replayed: true };
        }
        if (operatorWallets.length && context.address) {
            const selfWallet = typeof keypair.publicKey === 'string' ? keypair.publicKey : keypair.publicKey.toBase58();
            await act.assertNoOperatorOppositeSide({
                connection: context.connection || connection,
                marketAddress: context.address,
                side: action.side,
                selfWallet,
                operatorWallets
            });
        }
        await act.fundBotAction({ action, connection, pool, persona, runId });
        return act.buyAgreementShares({
            connection, ownerKeypair: keypair, subject: action.account, stakeMint: USDC_DEVNET,
            side, amountAtomic: usdcToAtomic(action.amount),
            ...(context?.connection ? { context } : {}),
            sendAndConfirm: sendAndConfirmPolling
        });
    }
    if (action.type === 'sell' && (action.side === 'yes' || action.side === 'no')) {
        return act.sellAgreementShares({ connection, ownerKeypair: keypair, subject: action.account, stakeMint: USDC_DEVNET,
            side: action.side === 'yes' ? SIDE_YES : SIDE_NO, sharesAtomic: BigInt(action.sharesAtomic), sendAndConfirm: sendAndConfirmPolling });
    }
    if (action.type === 'pledge') {
        return act.ensurePledgeBookAndSet({
            connection, pledgerKeypair: keypair, subject: action.account,
            amountAtomic: usdcToAtomic(action.amount), sendAndConfirm: sendAndConfirmPolling
        });
    }
    if (action.type === 'revokePledge') {
        return act.revokePledge({ connection, pledgerKeypair: keypair, subject: action.account, sendAndConfirm: sendAndConfirmPolling });
    }
    if (action.type === 'claim' && (action.side === 'yes' || action.side === 'no')) {
        // Both steps read the chain first, so a retried turn replays whatever already landed.
        let resolution = null;
        if (action.resolveFirst) {
            resolution = await act.resolveAgreementMarket({ connection, resolverKeypair: keypair, subject: action.account, sendAndConfirm: sendAndConfirmPolling });
        }
        const claim = await act.claimAgreementMarket({
            connection, claimerKeypair: keypair, subject: action.account, side: action.side, sendAndConfirm: sendAndConfirmPolling
        });
        return {
            resolveSignature: resolution?.signature || null, outcome: resolution?.outcome || null,
            signature: claim.signature || null, replayed: Boolean(claim.replayed) && !resolution?.signature
        };
    }
    throw new Error(`society-run cannot execute ${action.type}`);
}

export function activityMessage(persona, action) {
    if (HOME_ACTIONS.has(action.type)) return homeActivityMessage(persona, action);
    if (action.type === 'stake') return `${persona.name} bought ${String(action.side).toUpperCase()} shares with a budget of ${action.amount} USDC on agreement ${action.agreementName}.`;
    if (action.type === 'sell') return `${persona.name} sold ${String(action.side).toUpperCase()} shares on agreement ${action.agreementName}.`;
    if (action.type === 'claim') return `${persona.name} collected ${action.payout} USDC from its ${String(action.side).toUpperCase()} bet on agreement ${action.agreementName}${action.resolveFirst ? ' after settling its market' : ''}.`;
    if (action.type === 'pledge') return `${persona.name} pledged ${action.amount} USDC to agreement ${action.agreementName}.`;
    if (action.type === 'revokePledge') return `${persona.name} revoked its pledge to agreement ${action.agreementName}.`;
    return `${persona.name} ${action.type} agreement ${action.agreementName}.`;
}

// The explicit LLM controller: the model picks one of the options that fit the budget, or none.
async function llmChoose({ pool, persona, turn, decision, budget, day, dryRun, existing }) {
    const options = decision.options.filter(option => fitsBudget(option.action, budget));
    if (!options.length) return { action: null, decisionResult: { controller: 'llm', costUsd: 0, rationale: decision.reason }, skipped: true };
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    const llm = createAgentLlm({ client: new Anthropic(), meta: { runId: turn.runId } });
    const request = buildChoiceRequest({ llm, runId: turn.runId, persona, role: persona.role, seed: turn.seed, options });
    const model = request.params.model;
    const estimate = estimateBatchCostUsd([request]);
    if (dryRun) {
        log(`${persona.name}: dry run would ask ${model} to choose among ${options.length} option(s) (≤ $${estimate.toFixed(4)}): ${options.map(optionId).join(', ')}`);
        return { action: null, decisionResult: { controller: 'llm', costUsd: 0, rationale: 'dry run: model not called' }, skipped: true };
    }
    const existingBatchId = existing?.summary?.llm?.batchId || null;
    if (!existingBatchId) assertUnderCap({ spentUsd: await dailySpendUsd(pool, day), estimateUsd: estimate, capUsd: dailyCapUsd(process.env) });
    await updateRun(pool, turn.runId, { summaryPatch: { decisionInput: {
        controller: 'llm', customId: request.custom_id, model, maxTokens: request.params.max_tokens,
        systemPrompt: request.params.system, userPrompt: request.params.messages[0].content[0].text
    } } });
    const batch = await runPickBatch({ llm, requests: [request], existingBatchId });
    await updateRun(pool, turn.runId, { summaryPatch: { llm: { batchId: batch.batchId } } });
    if (!batch.done) return { pending: batch.batchId };
    const result = batch.results.find(item => item.customId === request.custom_id);
    // A refused or truncated item was still paid for: its cost reaches the daily cap either way.
    if (result && typeof result.costUsd === 'number') {
        await recordCosts(pool, turn.runId, [{ item: result.customId, provider: 'anthropic', model: result.model || model, batchId: batch.batchId, usage: result.usage, usd: result.costUsd }]);
    }
    if (!result || result.error) throw new Error(`batch ${batch.batchId} item ${result?.error ?? 'missing'}`);
    const choice = parseChoice(result.text, options);
    const action = choice.option ? { ...choice.option.action, policyRationale: choice.option.action.rationale, rationale: choice.rationale } : null;
    return {
        action,
        decisionResult: {
            controller: 'llm', model: result.model || model, batchId: batch.batchId, usage: result.usage ?? null, costUsd: result.costUsd ?? null,
            rationale: choice.rationale || decision.reason, rejected: choice.rejected
        }
    };
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const live = Boolean(args.live);
    const day = args.day || new Date().toISOString().slice(0, 10);
    const apiBase = (args.api || process.env.AGENT_API_BASE || `http://localhost:${process.env.API_PORT || 3000}`).replace(/\/$/, '');
    // The Origin a homebuyer's offer-index writes send (the API admits writes from its own sites).
    const appOrigin = process.env.AGENT_APP_ORIGIN || 'https://urbangametheory.xyz';
    const rpcCounter = createRpcMethodCounter();
    const connection = createRpcConnection(process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com', 'confirmed', { onRpcRequest: rpcCounter.onRequest });
    const index = createIndexClient({ apiBase, log });
    const personasFile = args.personas ? path.resolve(args.personas) : path.join(__dirname, 'personas.json');
    const persona = loadSocietyPersona(args.persona, personasFile);
    const operatorWallets = loadOperatorWallets(personasFile);
    const policy = await import(/* @vite-ignore */ new URL(`./policies/${persona.role}.js`, import.meta.url).href);
    if (typeof policy.decide !== 'function' || !policy.NEEDS) throw new Error(`agents/policies/${persona.role}.js must export decide() and NEEDS`);
    const turns = societyTurns({ day, personaName: persona.name, turns: args.turns ?? null, slot: args.slot });
    const caps = societyPolicy(process.env);
    const pool = live ? createPool() : null;
    let keypair = null;
    let wallet = persona.wallet || null;
    log(`${live ? 'LIVE' : 'dry run'} · ${persona.name} (${persona.role}) · day ${day}${args.slot ? ` · slot ${args.slot}` : ''} · ${turns.length} turn(s) · controller ${args.controller} · caps ${caps.maxActions} signed action(s), ${caps.maxUsdc} USDC per invocation · api ${apiBase}`);

    const spent = { actions: 0, usdc: 0 };
    const simulated = [];
    const report = [];
    try {
        if (pool) {
            const abandoned = await failStaleRuns(pool);
            if (abandoned.length) log(`failed ${abandoned.length} abandoned run(s) with no checkpoint for ${STALE_RUN_HOURS} h: ${abandoned.join(', ')}`);
        }
        for (const turn of turns) {
            const label = `${persona.name}${turn.turn ? ` t${turn.turn}` : ''}`;
            const existing = live ? await getRun(pool, turn.runId) : null;
            if (existing?.status === 'done') {
                const used = societyTurnSpent(existing.summary);
                spent.actions += used.actions; spent.usdc += used.usdc;
                report.push(`${label}: resumed ${existing.summary?.outcome || 'done'}`);
                continue;
            }
            let runStarted = false;
            const activities = [];
            const turnRpcBefore = rpcCounter.snapshot();
            try {
                if (live) {
                    await startRun(pool, { runId: turn.runId, persona: persona.name, day, mode: 'live' });
                    runStarted = true;
                    await updateRun(pool, turn.runId, { stage: 'gathering', status: 'running', summaryPatch: {
                        role: persona.role, controller: args.controller, wallet, turn: turn.turn, seed: turn.seed,
                        outcome: 'gathering'
                    } });
                    if (!keypair) {
                        keypair = loadKeypair(persona);
                        wallet = keypair.publicKey.toBase58();
                        await updateRun(pool, turn.runId, { summaryPatch: { wallet } });
                    }
                    const funding = await ensureBotSolFunding({ connection, persona });
                    if (funding.status === 'funded') await updateRun(pool, turn.runId, { summaryPatch: { funding } });
                }
                const budget = societyBudget(caps, spent);
                let action = existing?.status === 'running' ? existing.summary?.society?.action || null : null;
                const resumed = Boolean(action);
                let decisionResult = existing?.summary?.decisionResult || null;
                let decision = null;
                if (!action) {
                    const inputs = policy.NEEDS.markets === false
                        ? { agreements: [], markets: {}, positions: {}, chainStatuses: {}, chain: { noPositionCids: [], yesPositionCids: [], operatorAgainstCids: [], operatorForCids: [], pledges: {} }, recordFailures: 0 }
                        : await gatherInputs({ index, persona, needs: policy.NEEDS, connection, wallet, operatorWallets });
                    const homes = policy.NEEDS.homes ? await gatherHomes({ index, persona, connection, wallet, apiBase, appOrigin, log }) : null;
                    const runs = live ? await listPersonaRuns(pool, persona.name) : [];
                    const history = societyHistory({ runs, chain: inputs.chain, simulated });
                    // A claim the persona is owed comes first; otherwise the role's own policy decides.
                    const turnInput = {
                        persona, seed: turn.seed, now: Date.now(), wallet,
                        agreements: inputs.agreements, markets: inputs.markets, positions: inputs.positions,
                        chainStatuses: inputs.chainStatuses, history, budget, homes
                    };
                    // policy.focusCities: the persona acts on those cities' agreements first, then anywhere.
                    const focus = persona.policy?.focusCities || [];
                    const focused = focus.length ? decideTurn(policy.decide, { ...turnInput, agreements: inputs.agreements.filter(agreement => focus.includes(agreement.city)) }) : null;
                    decision = focused?.action ? focused : decideTurn(policy.decide, turnInput);
                    log(`${label}: ${decision.reason}`);
                    if (live) await updateRun(pool, turn.runId, { summaryPatch: {
                        decisionInput: { controller: args.controller, seed: turn.seed, step: decision.step, budget, eligibleCids: decision.eligibleCids, recordFailures: inputs.recordFailures }
                    } });
                    // Collecting what the persona is owed is mechanical; the model only chooses among role options.
                    if (args.controller === 'llm' && decision.step === 'role') {
                        const chosen = await llmChoose({ pool, persona, turn, decision, budget, day, dryRun: !live, existing });
                        if (chosen.pending) {
                            log(`${label}: batch ${chosen.pending} still processing — checkpointed; rerun to continue`);
                            report.push(`${label}: awaiting model batch`);
                            break;
                        }
                        action = chosen.action;
                        decisionResult = chosen.decisionResult;
                    } else {
                        action = decision.action;
                        decisionResult = { controller: decision.step === 'collect' ? 'collect' : 'algorithm', costUsd: 0, rationale: decision.reason };
                    }
                }
                if (!live) {
                    if (action) {
                        console.log(JSON.stringify(action, null, 2));
                        simulated.push(action);
                        spent.actions += action.signedActions; spent.usdc += action.usdc;
                        report.push(`${label}: would ${action.type}${action.side ? ` ${action.side.toUpperCase()}` : ''}${action.resolveFirst ? ' (resolve first)' : ''} ${action.agreementCid ?? action.asset?.id}`);
                    } else {
                        report.push(`${label}: ${decision?.capped ? 'cap reached' : 'no action'}`);
                        if (decision?.capped) break;
                    }
                    continue;
                }

                const options = (decision?.options || []).slice(0, 5).map(option => ({ agreementCid: option.agreementCid, type: option.action.type, rationale: option.action.rationale }));
                if (!action) {
                    const outcome = decision?.capped ? 'cap-reached' : 'no-action';
                    const rpcCounts = diffRpcCounts(turnRpcBefore, rpcCounter.snapshot());
                    await updateRun(pool, turn.runId, { stage: 'selected', status: 'done', summaryPatch: {
                        decisionResult, society: { action: null, acted: false, options }, rpcCounts, outcome
                    } });
                    report.push(`${label}: ${outcome}`);
                    if (decision?.capped) break;
                    continue;
                }
                await updateRun(pool, turn.runId, { stage: 'selected', status: 'running', summaryPatch: {
                    decisionResult, society: { action, acted: false, options }, outcome: 'selected'
                } });

                const runtime = actionEngineApi.createEngine({
                    decisionProviders: { algorithm: (_actor, context) => context.action, llm: (_actor, context) => context.action },
                    actionHandlers: { '*': (_actor, _action, context) => context.execute() },
                    onActivity: activity => activities.push({ ...activity, runId: turn.runId, rationale: action.rationale })
                });
                const actor = { id: persona.name, name: persona.name, controller: args.controller, wallet };
                const execution = await runtime.run(actor, {
                    source: 'live',
                    action: { type: action.type, agreementCid: action.agreementCid, account: action.account, amount: action.amount, side: action.side || null },
                    execute: async () => {
                        const done = await execute({ action, connection, keypair, caps, pool, persona, runId: turn.runId, resumed, homes: { index, apiBase, appOrigin }, operatorWallets });
                        // A homebuyer's activity also names the plot or flat it trades and, for an offer, its city.
                        return { ...done, ...(HOME_ACTIONS.has(action.type) ? homeActivity(action, done) : { entity: { type: 'agreement', id: action.agreementCid } }), message: activityMessage(persona, action) };
                    }
                });
                const { message: _message, entity: _entity, asset: _asset, cityId: _cityId, ...result } = execution.outcome;
                const acted = Boolean(result.signature || result.stakeSignature || result.resolveSignature) && result.replayed !== true;
                const rpcCounts = diffRpcCounts(turnRpcBefore, rpcCounter.snapshot());
                const summary = { society: { action, acted, options, execution: result }, activities: acted ? activities : [], rpcCounts, outcome: acted ? 'completed' : 'replayed' };
                await updateRun(pool, turn.runId, { stage: acted ? 'acted' : 'selected', status: 'done', summaryPatch: summary });
                const used = societyTurnSpent(summary);
                spent.actions += used.actions; spent.usdc += used.usdc;
                report.push(acted
                    ? `${label}: ${action.type}${action.side ? ` ${action.side.toUpperCase()}` : ''}${action.amount ? ` ${action.amount} USDC` : ''}${action.payout ? ` (${action.payout} USDC back)` : ''} on ${action.agreementCid ?? action.asset?.id}`
                    : `${label}: ${action.agreementCid ?? action.asset?.id} already in that state on-chain; no new transaction`);
            } catch (error) {
                const rpcCounts = diffRpcCounts(turnRpcBefore, rpcCounter.snapshot());
                // The shared funding wallet is short: record it and go on (a later turn may need no USDC).
                if (runStarted && isFundingSourceShort(error)) {
                    await markAgentRunFundingShort(pool, turn.runId, error, { summaryPatch: { role: persona.role, activities, rpcCounts } });
                    report.push(`${label}: skipped, funding wallet ${error.sourceWallet} is short of ${error.asset}`);
                    continue;
                }
                if (runStarted) {
                    try {
                        await markAgentRunFailed(pool, turn.runId, error, { summaryPatch: { role: persona.role, activities, rpcCounts } });
                    } catch (recordError) {
                        console.error(`[society-run] could not record failure for ${turn.runId}: ${safeFailureDiagnostic(recordError)}`);
                    }
                }
                throw error;
            }
        }
    } finally {
        const rpcCounts = rpcCounter.snapshot();
        log(`RPC methods: ${JSON.stringify(rpcCounts)} (total ${sumRpcCounts(rpcCounts)})`);
        if (pool) await pool.end();
    }
    const headline = `Society ${persona.name} (${persona.role}) ${day}${args.slot ? ` ${args.slot}` : ''}: ${report.join(' | ') || 'nothing to do'} · spent ${spent.actions}/${caps.maxActions} actions, ${spent.usdc.toFixed(2)}/${caps.maxUsdc.toFixed(2)} USDC${live ? '' : ' (dry run, nothing written)'}`;
    log(headline);
    if (live) {
        log(`AGENT SOCIETY RUN — status=completed day=${day} persona=${persona.name} turns=${turns.length}`);
    }
}

if (isEntrypoint(import.meta.url)) {
    // A failure is reported once, in bot-monitor's 06:00 UTC message, not by every run.
    main().catch(error => {
        const diagnostic = safeFailureDiagnostic(error);
        console.error(`[${new Date().toISOString()}] SOCIETY AGENT FAILED: ${diagnostic}`);
        process.exit(1);
    });
}
