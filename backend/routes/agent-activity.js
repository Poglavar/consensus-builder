// The public activity feeds, on agreements (plan-design-agreement.md, M3). GET /agent/activity is the
// explorer's unified actor/action envelope for humans, algorithms and LLM agents; GET /activity/recent
// the landing page's compact feed of confirmed, useful changes; GET /activity/cities the agreements each
// city holds, for the globe; GET /agent/runs and /agent/runs/:runId the agent runs behind them. Events
// come from the index (an agreement proposed, a design published: consensus.agreement, consensus.design),
// from the chain (the agreement program's instructions, decoded here by their discriminators, and the
// market and pledge instructions whose subject is an agreement account: consensus.solana_transaction)
// and from the agent runs' recorded activities (consensus.agent_run). Every event is about an agreement
// or a design, named by its CID: a chain account becomes its agreement's CID through the account index
// built from consensus.agreement (the account recorded once minted, else PDA(sponsor, CID)), and a place
// on the map comes from the site bounds of the agreement's first design, else from its city.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildAddressBook } from '../solana/address-book.js';
import { decodeBase58, decodeParsedTransaction, loadIdls } from '../solana/tx-decoder.js';
import { formatAtomicAmount } from '../utils/x402-payment.js';
import {
    AGREEMENT_PROGRAM_ID, AGREEMENT_STATUS_SQL, AgreementClient, agreementAccountOf, createAgreementChain
} from '../agreements/onchain.js';
import { getMultipleAccountsBatched } from '../solana/account-batching.js';
import { normalizeCityCode } from '../utils/city-code.js';
import { createSingleFlightMemo } from '../utils/single-flight-memo.js';

const require = createRequire(import.meta.url);
const web3 = require('@solana/web3.js');
// The market program's codec (proposal_market): its id and the market PDA of an agreement account. web3
// is injected because the codec's own require would resolve from frontend/.
const marketClient = require('../../frontend/js/solana/lmsr-client.js').configure({ web3 });

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MARKET_PROGRAM_ID = marketClient.constants.PROGRAM_ID;
const USDC_DECIMALS = 6;

// The agreement program's instructions by the hex of their discriminators (the shared codec), and the
// action each one is in the feeds. tx-decoder.js has no IDL for this program, so its instructions arrive
// as raw data and an account list whose first account is the agreement (programs/agreement/README.md).
const AGREEMENT_INSTRUCTIONS = new Map(Object.entries(AgreementClient.IX_DISCRIMINATORS)
    .map(([name, bytes]) => [Buffer.from(bytes).toString('hex'), name]));
const AGREEMENT_ACTIONS = Object.freeze({
    create: 'mint', fund: 'fund', attest: 'attest', execute: 'execute', cancel: 'cancel', expire: 'expire'
});
// The market and pledge instructions (decoded from their IDLs by tx-decoder.js) the feeds show. Their
// subject is the agreement account, in the role the programs still call `proposal`; a market instruction
// without that role names the market, whose PDA the account index maps as well.
const SUBJECT_ACTIONS = new Map([
    ['proposal_market', new Map([
        ['create_lmsr_market', 'createMarket'], ['create_lmsr_external_market', 'createMarket'], ['finalize_lmsr', 'resolve'], ['buy', 'stake'], ['sell', 'sell'], ['resolve_lmsr', 'resolve'], ['claim_lmsr', 'claim']
    ])],
    ['proposal_pledge', new Map([
        ['donate', 'donate'], ['refund_donation', 'refundMyDonations'], ['release_donations', 'releaseDonations'],
        ['set_pledge', 'pledge'], ['revoke_pledge', 'revokePledge'], ['fulfill_pledge', 'fulfillPledge'],
        ['void_pledge', 'voidPledge']
    ])]
]);
// The chain actions the landing feed shows: outcomes, bets and support. Its agreements arrive as proposed
// from the index; a mint, a fund or an attestation is detail for the explorer.
const RECENT_CHAIN_ACTIONS = new Set([
    'execute', 'cancel', 'expire', 'createMarket', 'stake', 'sell', 'resolve', 'claim', 'donate', 'pledge', 'fulfillPledge'
]);
// The bet's own actions; the landing feed keeps room for them and links them to the bet.
const BET_ACTIONS = new Set(['createMarket', 'stake', 'sell', 'resolve', 'claim']);

// Agreement rows as the feeds read them, with their author text, their status (the index's own, as
// GET /agreements answers it: the outcome once executed, cancelled or expired) and the goal and site
// bounds of the agreement's first design. consensus.design has no onchain or deadline column, so the
// status expression's bare names are the agreement's.
const AGREEMENT_ROWS = `
    SELECT a.cid, a.city, a.title, a.author, a.created_at, a.onchain, a.content->>'sponsor' AS sponsor,
           ${AGREEMENT_STATUS_SQL} AS status,
           d.goal AS design_goal, d.bounds AS design_bounds
      FROM consensus.agreement a
      LEFT JOIN consensus.design d ON d.cid = a.design_cids[1]`;
// The agreements that have a chain account, or can have one: recorded once minted, derived from a sponsor.
const WITH_ACCOUNT = `a.onchain IS NOT NULL OR a.content->>'sponsor' IS NOT NULL`;
const DESIGN_ROWS = 'SELECT cid, city, goal, title, author, bounds, created_at FROM consensus.design';
const TRANSACTION_ROWS = 'SELECT signature, slot, block_time, raw, created_at FROM consensus.solana_transaction';

const iso = value => (value instanceof Date ? value.toISOString() : value ?? null);

function readPersonas() {
    try {
        return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'agents', 'personas.json'), 'utf8'));
    } catch {
        return { personas: [] };
    }
}

function asLimit(value) {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1) return 100;
    return Math.min(parsed, 250);
}

function asOffset(value, max = ACTIVITY_SCAN_WINDOW) {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 0) return 0;
    return Math.min(parsed, max);
}

// The personas by their name as an author text matches it: trimmed and ignoring case.
const authorKey = value => (typeof value === 'string' ? value.trim().toLowerCase() : '');
export function personaNameIndex(personas = []) {
    const list = Array.isArray(personas) ? personas : Array.isArray(personas?.personas) ? personas.personas : [];
    return new Map(list.filter(persona => typeof persona?.name === 'string' && persona.name.trim())
        .map(persona => [authorKey(persona.name), persona.name.trim()]));
}

/**
 * Who an index record (a design or an agreement) is by, from its author text alone: the record holds no
 * wallet signature, so the text is what its publisher declared. A text naming one of our personas
 * (personas.json) is that persona's actor, as its runs and its wallet's transactions name it (one
 * profile, not two); any other text is a name-only actor of that text. No text, no actor.
 */
export function authorActor(author, { personaNames = new Map(), book = null } = {}) {
    if (typeof author !== 'string' || !author.trim()) return null;
    const persona = personaNames.get(authorKey(author));
    if (persona) return { id: persona, name: persona, kind: 'agent', controller: 'algorithm', wallet: personaWallet(book, persona) };
    return { id: String(author), name: String(author), kind: 'unknown', controller: 'unknown' };
}

const byAuthor = author => ({ basis: 'author', author: String(author) });

function accountFor(instruction, role) {
    return instruction?.accounts?.find(account => account.role === role)?.address || null;
}

// PDAs are pure functions of their seeds, and the feeds derive the same ones on every request.
const derivedAccounts = new Map();
function derived(key, derive) {
    if (!derivedAccounts.has(key)) derivedAccounts.set(key, derive());
    return derivedAccounts.get(key);
}

/**
 * Chain accounts to the agreements they belong to: { cid, account } by the agreement account and by the
 * PDA of its market. The agreement account is the one the index recorded once minted, else the one the
 * agreement's sponsor and CID derive; an agreement with neither has no account to find. Rows are
 * consensus.agreement rows with `cid`, `onchain` and `sponsor` (content.sponsor).
 */
export function agreementAccountIndex(rows = []) {
    const index = new Map();
    for (const row of rows) {
        const account = row.onchain?.account
            || derived(`agreement:${row.sponsor}:${row.cid}`, () => agreementAccountOf(row.cid, row.sponsor ?? null));
        if (!account) continue;
        const entry = { cid: row.cid, account };
        index.set(account, entry);
    }
    return index;
}

function activityActor(decoded, instruction, book) {
    const wallet = instruction.accounts?.find(account => account.signer)?.address
        || decoded.feePayer?.address
        || null;
    const entry = wallet ? book?.entryFor?.(wallet) : null;
    const persona = entry?.persona || null;
    return {
        id: wallet || 'chain-actor',
        name: persona || decoded.feePayer?.label || wallet || 'Chain actor',
        kind: persona ? 'agent' : 'human',
        controller: persona ? 'algorithm' : 'human',
        wallet
    };
}

// What one top-level instruction does to an agreement, or null when it is none the feeds show:
// { instruction (its name), type (the action), subject (the agreement or market account), fields }.
function agreementStep(instruction) {
    if (instruction.program?.address === AGREEMENT_PROGRAM_ID) {
        const data = typeof instruction.data === 'string' ? decodeBase58(instruction.data) : null;
        const name = data && data.length >= 8 ? AGREEMENT_INSTRUCTIONS.get(data.subarray(0, 8).toString('hex')) : null;
        const type = name ? AGREEMENT_ACTIONS[name] : null;
        if (!type) return null;
        const fields = {};
        // fund(lamports: u64): what this instruction moved into the escrow.
        if (name === 'fund' && data.length >= 16) fields.lamports = data.readBigUInt64LE(8).toString();
        return { instruction: name, type, subject: instruction.accounts?.[0]?.address || null, fields };
    }
    const type = SUBJECT_ACTIONS.get(instruction.program?.name)?.get(instruction.action);
    if (!type) return null;
    const marketAddress = instruction.program?.address === MARKET_PROGRAM_ID && accountFor(instruction, 'market');
    const fields = marketAddress ? { marketAddress } : {};
    if (['buy', 'sell'].includes(instruction.action)) fields.side = Number(instruction.args?.side) === 1 ? 'yes' : 'no';
    if (instruction.action === 'buy') {
        if (instruction.args?.shares != null) fields.shares = String(instruction.args.shares);
        if (instruction.args?.max_cost != null) fields.maxCost = formatAtomicAmount(String(instruction.args.max_cost), USDC_DECIMALS);
    } else if (instruction.action === 'sell') {
        if (instruction.args?.shares != null) fields.shares = String(instruction.args.shares);
        if (instruction.args?.min_return != null) fields.minReturn = formatAtomicAmount(String(instruction.args.min_return), USDC_DECIMALS);
    } else if (instruction.args?.amount != null && ['donate', 'set_pledge'].includes(instruction.action)) {
        fields.amount = formatAtomicAmount(String(instruction.args.amount), USDC_DECIMALS);
    }
    return {
        instruction: instruction.action, type,
        subject: accountFor(instruction, 'proposal') || instruction.args?.proposal || accountFor(instruction, 'market'), fields
    };
}

/**
 * The account index extended with every market opened on one of its agreements: any wallet may open
 * one, so a market is known only from a successful market instruction naming both it and the agreement
 * (create, buy, sell, resolve). Claims and finalizes name only the market.
 */
export function marketAccountIndex(decodedTransactions = [], agreementsByAccount = new Map()) {
    const index = new Map(agreementsByAccount);
    for (const decoded of decodedTransactions) {
        if (decoded?.status !== 'success') continue;
        for (const ix of decoded.instructions || []) {
            if (ix.inner || ix.program?.address !== MARKET_PROGRAM_ID) continue;
            const address = accountFor(ix, 'market');
            const entry = agreementsByAccount.get(accountFor(ix, 'proposal') || ix.args?.proposal);
            if (entry && address) index.set(address, entry);
        }
    }
    return index;
}

/**
 * Project confirmed program instructions on indexed agreements into the same actor/action envelope as
 * agent runs. An instruction on an account the index does not map (another wallet's account for a
 * published CID, a market on something else) is not an agreement's activity and is left out.
 */
export function chainEvents(rows = [], {
    book,
    idls,
    agreementsByAccount = new Map(),
    decode = decodeParsedTransaction
} = {}) {
    const events = [];
    const projected = rows.map(row => ({ row, decoded: decode(row.raw, { book, idls }) }));
    const index = marketAccountIndex(projected.map(({ decoded }) => decoded), agreementsByAccount);
    for (const { row, decoded } of projected) {
        if (!decoded?.signature) continue;
        (decoded.instructions || []).forEach((instruction, position) => {
            if (instruction.inner) return;
            const step = agreementStep(instruction);
            const agreement = step?.subject ? index.get(step.subject) : null;
            if (!agreement) return;
            const actor = activityActor(decoded, instruction, book);
            const action = { type: step.type, agreementCid: agreement.cid, ...step.fields };
            events.push({
                id: `chain:${decoded.signature}:${instruction.index ?? position}:${action.type}`,
                source: 'live',
                actor,
                action,
                entity: { type: 'agreement', id: agreement.cid },
                agreementAccount: agreement.account,
                // How the actor is known: the transaction's signer (else its fee payer).
                attribution: { basis: 'wallet', wallet: actor.wallet },
                ok: decoded.status === 'success',
                message: `${actor.name} submitted ${action.type} for agreement ${agreement.cid}.`,
                transaction: decoded.signature,
                occurredAt: decoded.time || null,
                recordedAt: decoded.time || row.created_at || null,
                provenance: {
                    source: 'solana_transaction',
                    slot: decoded.slot,
                    program: instruction.program?.address || null,
                    instruction: step.instruction
                }
            });
        });
    }
    return events;
}

/**
 * One `propose` event per agreement row: the agreement published to the index, when it arrived there, by
 * the actor its author text names (authorActor; `context` is { personaNames, book }).
 */
export function agreementEvents(rows = [], context = {}) {
    return rows.map(row => ({
        id: `agreement:${row.cid}:proposed`, source: 'live',
        ...authorFields(row.author, context),
        action: { type: 'propose', agreementCid: row.cid },
        entity: { type: 'agreement', id: row.cid },
        ok: true, transaction: null, occurredAt: iso(row.created_at), recordedAt: iso(row.created_at),
        message: `Agreement ${row.title || row.cid} was proposed.`
    }));
}

// An index event's actor and how it is known (its record's author text), or nothing without a text.
function authorFields(author, context) {
    const actor = authorActor(author, context);
    return actor ? { actor, attribution: byAuthor(author) } : {};
}

/** One `design` event per design row: the design published to the index, when it arrived there. */
export function designEvents(rows = [], context = {}) {
    return rows.map(row => ({
        id: `design:${row.cid}:published`, source: 'live',
        ...authorFields(row.author, context),
        action: { type: 'design', designCid: row.cid },
        entity: { type: 'design', id: row.cid },
        ok: true, transaction: null, occurredAt: iso(row.created_at), recordedAt: iso(row.created_at),
        message: `Design ${row.title || row.cid} was published.`
    }));
}

// The centre of a site's bounds ({ west, south, east, north }, consensus.design.bounds), or null.
function centreOf(bounds) {
    if (!bounds || typeof bounds !== 'object') return null;
    const { west, south, east, north } = bounds;
    if (![west, south, east, north].every(value => typeof value === 'number' && Number.isFinite(value))) return null;
    if (west < -180 || east > 180 || south < -90 || north > 90 || west > east || south > north) return null;
    return { lat: (south + north) / 2, lon: (west + east) / 2 };
}

const byCid = rows => new Map(rows.map(row => [row.cid, row]));

// What a reader shows beside an event: the name of the agreement or design it is about, the goal (the
// design type) of that design or of the agreement's first design, the city, and a point on the map, the
// centre of that design's site bounds (without one the city is the place).
function withSubject(event, { agreements = new Map(), designs = new Map() } = {}) {
    const { type, id } = event.entity || {};
    if (type === 'agreement' && agreements.has(id)) {
        const row = agreements.get(id);
        const location = centreOf(row.design_bounds);
        return {
            ...event, agreementName: row.title ?? null, designGoal: row.design_goal ?? null,
            // The agreement's status now (active, executed, cancelled or expired): its outcome so far.
            ...(row.status ? { agreementStatus: row.status } : {}),
            cityId: normalizeCityCode(row.city) || normalizeCityCode(event.cityId) || null,
            ...(location ? { location } : {})
        };
    }
    if (type === 'design' && designs.has(id)) {
        const row = designs.get(id);
        const location = centreOf(row.bounds);
        return {
            ...event, designName: row.title ?? null, designGoal: row.goal ?? null,
            cityId: normalizeCityCode(row.city) || normalizeCityCode(event.cityId) || null,
            ...(location ? { location } : {})
        };
    }
    return event;
}

function controllerOf(summary = {}) {
    if (summary.controller) return summary.controller;
    if (summary.decisionResult?.controller) return summary.decisionResult.controller;
    // Runs created before controller provenance was added still carry LLM-only evidence.
    if (summary.decisionResult?.model || summary.model || summary.batchId || Number(summary.pickCostUsd) > 0) return 'llm';
    return 'algorithm';
}

function personaWallet(book, persona) {
    const name = String(persona || '');
    if (!name) return null;
    return book?.entries?.find(entry => entry.kind === 'wallet' && entry.persona === name)?.address || null;
}

function runActor(row, summary, book) {
    const wallet = summary.wallet || personaWallet(book, row.persona);
    return {
        id: String(row.persona), name: String(row.persona), kind: 'agent', controller: controllerOf(summary), wallet
    };
}

function activityActorForRun(eventActor, runActor, persona) {
    if (!eventActor) return runActor;
    // A run can record an activity performed by another actor. Only add the run's known wallet
    // where the event explicitly identifies the run persona; never use it to relabel that actor.
    const actor = { ...eventActor };
    const isRunPersona = [actor.id, actor.name, actor.persona].some(value => String(value || '') === String(persona));
    return isRunPersona && !actor.wallet && runActor.wallet ? { ...actor, wallet: runActor.wallet } : actor;
}

// A proposer pick with what the run made of it (summary.designs, .agreements, .mints and .onchain are
// keyed by the pick's candidateId): its design, its agreement and that agreement's chain account.
function runPick(summary, pick) {
    const id = pick.candidateId;
    return {
        candidateId: id || null,
        name: pick.name || null,
        rationale: pick.rationale || null,
        designCid: summary.designs?.[id]?.cid || null,
        agreementCid: summary.agreements?.[id]?.cid || null,
        agreementAccount: summary.mints?.[id]?.account || summary.onchain?.[id]?.account || null
    };
}

// The picks of a run by the CIDs of the design and the agreement it published for each, so an activity
// about either finds the rationale it was chosen with.
function picksBySubject(summary) {
    const picks = new Map();
    for (const pick of Array.isArray(summary.picks) ? summary.picks : []) {
        const made = runPick(summary, pick);
        for (const cid of [made.designCid, made.agreementCid]) if (cid) picks.set(cid, made);
    }
    return picks;
}

// A run's events are the activities it recorded (every runner records what it did through the shared
// action engine); a run that recorded none (it chose nothing, replayed what was done, or stopped before
// acting) still shows that it ran.
function runEvents(row, book = null) {
    const summary = row.summary || {};
    const actor = runActor(row, summary, book);
    const recordedCity = normalizeCityCode(summary.city);
    const base = {
        source: 'live', actor, attribution: { basis: 'run', runId: row.run_id }, ok: row.status !== 'failed',
        occurredAt: row.updated_at || row.started_at, recordedAt: row.updated_at || row.started_at,
        runId: row.run_id,
        ...(recordedCity ? { cityId: recordedCity } : {}),
        model: summary.decisionResult?.model || summary.model || null,
        modelCostUsd: summary.decisionResult?.costUsd ?? summary.pickCostUsd ?? null,
        batchId: summary.decisionResult?.batchId || summary.batchId || null
    };
    const picks = picksBySubject(summary);
    const withRunContext = (event) => {
        const pick = picks.get(event?.entity?.id) || null;
        return {
            ...event,
            // The activity envelope remains shared. These are optional evidence fields, rather than
            // an agent-only shape, so a human or algorithmic event can carry the same provenance.
            rationale: event.rationale || pick?.rationale || null,
            provenance: event.provenance || {
                runId: row.run_id,
                stage: row.stage || null,
                mode: row.mode || null,
                transaction: event.transaction || null
            }
        };
    };
    if (Array.isArray(summary.activities) && summary.activities.length) {
        return summary.activities.map((event, index) => ({
            ...event,
            id: event.id || `activity:${row.run_id}:${index}`,
            source: 'live',
            actor: activityActorForRun(event.actor, actor, row.persona),
            // How the actor is known: the agent run that recorded the activity.
            attribution: { basis: 'run', runId: row.run_id },
            runId: row.run_id,
            ...(!event.cityId && recordedCity ? { cityId: recordedCity } : {}),
            model: event.model || base.model,
            modelCostUsd: event.modelCostUsd ?? base.modelCostUsd,
            batchId: event.batchId || base.batchId
        })).map(withRunContext);
    }
    return [withRunContext({
        ...base, id: `run:${row.run_id}:${row.stage || 'started'}`,
        action: { type: 'run_status', stage: row.stage || 'started' },
        message: `${row.persona} agent run ${row.status}: ${row.stage || 'started'}.`
    })];
}

// Scope filters for /agent/activity (actor, source, action, agreement, run, city). Chain events are decoded
// in JS, so filtering happens after projection; a filtered request scans a wider, still bounded,
// window per source and reports it, so a client can tell "none in the window" from "none at all".
// An actor filter is the exception: each source is asked for that actor's own records
// (readActorActivity), so its whole history is read, up to this many records per source.
export const ACTIVITY_SCAN_WINDOW = 1000;

// Both feeds answer every visitor alike, and each world-view visitor polls /activity/recent every
// 60 s. One read per distinct request every 20 s, shared by everyone asking meanwhile, is fresh enough
// for a feed of confirmed changes; the browser may reuse an answer for 15 s on top.
export const ACTIVITY_MEMO_TTL_MS = 20000;
const ACTIVITY_MEMO_MAX_KEYS = 50;
const RECENT_CACHE_CONTROL = 'public, max-age=15';

// How far an actor's pages can reach: its newest ACTIVITY_SCAN_WINDOW records from each of five sources.
const ACTOR_OFFSET_LIMIT = 5 * ACTIVITY_SCAN_WINDOW;

// What an actor proposed: the designs it published and the agreements it proposed.
const PROPOSAL_ACTIONS = new Set(['design', 'propose']);
const isProposal = event => PROPOSAL_ACTIONS.has(event?.action?.type);
const timeOf = event => Date.parse(event?.recordedAt || event?.occurredAt || 0) || 0;

/** An actor's events as its page lists them: its proposals first, then everything else, each newest first. */
export function actorOrder(events = []) {
    const newest = events.slice().sort((left, right) => timeOf(right) - timeOf(left));
    return [...newest.filter(isProposal), ...newest.filter(event => !isProposal(event))];
}

/**
 * What an actor's history holds, as the Actors view counts a profile: every activity, its proposals
 * (designs published, agreements proposed), the agreements its activity is about and its transactions.
 */
export function activityCounts(events = []) {
    const agreements = new Set(events.filter(event => event?.entity?.type === 'agreement' && event.entity.id).map(event => String(event.entity.id)));
    return {
        activity: events.length,
        proposals: events.filter(isProposal).length,
        agreements: agreements.size,
        transactions: events.filter(event => event?.transaction).length
    };
}

// The account index (agreementAccountIndex) used to read every agreement with an account, unbounded.
// No feed returns those rows: they only name the agreement a decoded transaction is about, so the
// bound is the scan window the explorer already reports, newest first. A chain action on an
// agreement older than the newest ACTIVITY_SCAN_WINDOW with an account is left out of the feeds, as
// an action on an unindexed account is.
const ACCOUNT_INDEX_SQL = `${AGREEMENT_ROWS} WHERE ${WITH_ACCOUNT}
     ORDER BY a.created_at DESC, a.cid LIMIT ${ACTIVITY_SCAN_WINDOW}`;

/**
 * The newest `limit` events, newest first, keeping up to half the places for bets: a burst of new
 * agreements (a whole superblock proposed at once) must not push every bet off the landing feed. Places
 * the bets do not use go to the other events, and the other way round.
 */
export function recentWithBets(events = [], limit = 12) {
    const sorted = events.slice().sort((a, b) => (Date.parse(b.occurredAt || b.recordedAt || 0) || 0)
        - (Date.parse(a.occurredAt || a.recordedAt || 0) || 0));
    const isBet = event => BET_ACTIONS.has(event.action?.type);
    const bets = sorted.filter(isBet);
    const rest = sorted.filter(event => !isBet(event));
    const betCount = Math.min(bets.length, Math.max(Math.ceil(limit / 2), limit - rest.length));
    const chosen = new Set([...bets.slice(0, betCount), ...rest.slice(0, limit - betCount)]);
    return sorted.filter(event => chosen.has(event));
}
const ACTIVITY_FILTER_FIELDS = ['actor', 'source', 'action', 'agreement', 'run', 'city'];

export function activityFilters(query = {}) {
    const filters = {};
    for (const field of ACTIVITY_FILTER_FIELDS) {
        const value = typeof query[field] === 'string' ? query[field].trim() : '';
        if (!value) continue;
        const bounded = value.slice(0, 200);
        const normalized = field === 'city' ? normalizeCityCode(bounded) : bounded;
        if (normalized) filters[field] = normalized;
    }
    return filters;
}

export function matchesActivityFilters(event, filters) {
    if (filters.actor && ![event.actor?.id, event.actor?.wallet, event.actor?.name].includes(filters.actor)) return false;
    if (filters.source && event.source !== filters.source) return false;
    if (filters.action && event.action?.type !== filters.action) return false;
    if (filters.agreement && ![event.entity?.type === 'agreement' ? event.entity.id : null, event.action?.agreementCid].includes(filters.agreement)) return false;
    if (filters.run && event.runId !== filters.run) return false;
    if (filters.city && normalizeCityCode(event.cityId) !== filters.city) return false;
    return true;
}

// A run's market opening is the same operation the decoder calls createMarket.
// Keep the run's description and the decoder's signature together before filtering and paging.
function reconcileSubmissions(chainEvents, runEvents) {
    const remaining = new Set(chainEvents);
    const bySubject = new Map();
    const matchKey = event => JSON.stringify([event.action?.type === 'release-donations' ? 'releaseDonations' : event.action?.type,
        event.action?.agreementCid || event.entity?.id, event.ok !== false]);
    for (const event of remaining) {
        const key = matchKey(event);
        if (!bySubject.has(key)) bySubject.set(key, []);
        bySubject.get(key).push(event);
    }
    // Match signed records first. For a run missing its signature, require one nearby
    // submission by the same wallet on the same agreement, with the same action and result.
    const recorded = [...runEvents]
        .sort((a, b) => Number(!!b.transaction) - Number(!!a.transaction));
    const semantic = recorded.map(original => {
        const event = original.action?.type === 'openMarket' ? { ...original, action: { ...original.action, type: 'createMarket' } } : original;
        const matches = (bySubject.get(matchKey(event)) || []).filter(chain => {
            if (!remaining.has(chain)) return false;
            if (event.transaction) return event.transaction === chain.transaction;
            const actor = event.actor?.wallet || event.actor?.id;
            const elapsed = Date.parse(event.occurredAt || event.recordedAt) - Date.parse(chain.occurredAt || chain.recordedAt);
            return actor && actor === (chain.actor?.wallet || chain.actor?.id) && Math.abs(elapsed) <= 5000;
        });
        if (matches.length !== 1) return event;
        const [chain] = matches;
        remaining.delete(chain);
        return { ...event, transaction: chain.transaction, action: { ...chain.action, ...event.action } };
    });
    return [...remaining, ...semantic];
}

function orderedEvents(events, keyOf) {
    const distinct = new Map(events.map(event => [keyOf(event), event]));
    return Array.from(distinct.values()).sort((left, right) => {
        const a = Date.parse(left.recordedAt || left.occurredAt || 0) || 0;
        const b = Date.parse(right.recordedAt || right.occurredAt || 0) || 0;
        return a - b;
    });
}

// The landing and case feeds select their preferred source by ordering the input lists.
function mergeEvents(...lists) {
    return orderedEvents(lists.flat(), event => event.entity?.id || event.transaction
        ? `${event.action?.type || ''}:${event.entity?.id || ''}:${event.transaction || ''}`
        : (event.id || `${event.recordedAt}:${event.message || ''}`));
}

function runDetail(row, costs = [], book = null) {
    const summary = row.summary || {};
    const recordedCost = costs.reduce((total, cost) => total + (Number(cost.usd) || 0), 0);
    const summaryCost = Number(summary.decisionResult?.costUsd ?? summary.pickCostUsd ?? 0);
    return {
        id: row.run_id,
        persona: row.persona,
        role: summary.role || 'proposer',
        wallet: summary.wallet || personaWallet(book, row.persona),
        mode: row.mode,
        status: row.status,
        stage: row.stage,
        startedAt: row.started_at,
        finishedAt: row.finished_at || null,
        updatedAt: row.updated_at,
        controller: controllerOf(summary),
        model: summary.decisionResult?.model || summary.model || costs[0]?.model || null,
        modelCostUsd: recordedCost || (Number.isFinite(summaryCost) ? summaryCost : 0),
        batchId: summary.decisionResult?.batchId || summary.batchId || costs[0]?.batch_id || null,
        outcome: summary.outcome || null,
        // The lens key every agreement of the run names.
        lens: summary.lens || null,
        support: summary.support || null,
        picks: Array.isArray(summary.picks) ? summary.picks.map(pick => runPick(summary, pick)) : [],
        costs: costs.map(cost => ({
            item: cost.item,
            provider: cost.provider,
            model: cost.model,
            batchId: cost.batch_id,
            inputTokens: cost.input_tokens,
            outputTokens: cost.output_tokens,
            cacheReadTokens: cost.cache_read_tokens,
            cacheCreationTokens: cost.cache_creation_tokens,
            usd: Number(cost.usd),
            recordedAt: cost.created_at
        }))
    };
}

// Agreements per city, for the globe's city markers: rows of GROUP BY city folded by the city's id
// (trimmed and lower-cased, no alias lookup: ' Zagreb ' and 'zagreb' are one city), largest first.
// Rows without a city are not a place on the globe and are left out.
export function cityAgreementCounts(rows = []) {
    const counts = new Map();
    for (const row of rows) {
        const id = normalizeCityCode(row?.city);
        const agreements = Number(row?.agreements);
        if (!id || !Number.isFinite(agreements) || agreements <= 0) continue;
        counts.set(id, (counts.get(id) || 0) + Math.floor(agreements));
    }
    return Array.from(counts, ([id, agreements]) => ({ id, agreements }))
        .sort((a, b) => b.agreements - a.agreements || a.id.localeCompare(b.id));
}

export function setupAgentActivityRoute(app, pool, {
    env = process.env,
    personas = readPersonas(),
    book = buildAddressBook({ env, personas }),
    idls = loadIdls(path.join(__dirname, '..', '..', 'blockchain', 'solana', 'idl')),
    decode = decodeParsedTransaction
} = {}) {
    const network = createAgreementChain({ env });
    const personaNames = personaNameIndex(personas);
    // What an index record's author text resolves to (authorActor).
    const attribution = { personaNames, book };
    async function indexedEvents(rows, agreements) {
        const index = agreementAccountIndex(agreements);
        const parsed = rows.map(row => ({ ...row, raw: decode(row.raw, { book, idls }) }));
        // Claim and finalization only name a market. Look up any bindings absent from this transaction window.
        const unknown = new Set(), bound = new Set();
        for (const { raw } of parsed) for (const ix of raw?.instructions || []) {
            if (ix.inner || ix.program?.address !== MARKET_PROGRAM_ID) continue;
            const address = accountFor(ix, 'market');
            if (!address) continue;
            if (raw.status === 'success' && (accountFor(ix, 'proposal') || ix.args?.proposal)) bound.add(address);
            else if (['claim_lmsr', 'finalize_lmsr'].includes(ix.action)) unknown.add(address);
        }
        const needed = [...unknown].filter(address => !bound.has(address));
        if (needed.length) {
            const infos = await getMultipleAccountsBatched(await network.connection(), needed.map(key => new web3.PublicKey(key)));
            infos.forEach((info, i) => {
                let market;
                try { market = marketClient.readMarketAccount(info, needed[i]); } catch { return; }
                const entry = index.get(market?.proposal);
                if (entry) index.set(needed[i], entry);
            });
        }
        return chainEvents(parsed, { book, agreementsByAccount: index, decode: value => value });
    }

    // A compact public feed of confirmed, useful changes. This deliberately reads the agreements
    // proposed to the index alongside successful confirmed transactions on indexed agreements: their
    // outcomes (execute, cancel, expire), bets and support.
    // Keyed by the normalized limit, the request's only input, so junk query parameters cannot
    // multiply the reads (and there are at most 30 keys).
    const recentMemo = createSingleFlightMemo({ ttlMs: ACTIVITY_MEMO_TTL_MS, maxKeys: ACTIVITY_MEMO_MAX_KEYS });
    app.get('/activity/recent', async (req, res) => {
        try {
            const requested = Number(req.query.limit);
            const limit = Number.isInteger(requested) && requested > 0 ? Math.min(requested, 30) : 12;
            const body = await recentMemo.get(String(limit), () => readRecentActivity(limit));
            res.set('Cache-Control', RECENT_CACHE_CONTROL);
            return res.json(body);
        } catch (error) {
            console.error(`[${new Date().toISOString()}] GET /activity/recent failed:`, error);
            res.set('Cache-Control', 'no-store');
            return res.status(500).json({ error: 'Failed to read recent activity', source: 'live' });
        }
    });

    async function readRecentActivity(limit) {
        const [proposed, withAccount, transactions, marketTransactions] = await Promise.all([
            pool.query(`${AGREEMENT_ROWS} ORDER BY a.created_at DESC, a.cid LIMIT $1`, [limit]),
            pool.query(ACCOUNT_INDEX_SQL),
            pool.query(
                `${TRANSACTION_ROWS}
                  WHERE cluster = 'devnet'
                  ORDER BY block_time DESC NULLS LAST, slot DESC
                  LIMIT $1`, [limit * 4]
            ),
            // The market program's own recent transactions, so bets reach the feed even when
            // a burst of mints fills the general window above.
            pool.query(
                `${TRANSACTION_ROWS}
                  WHERE cluster = 'devnet' AND touched_addresses @> ARRAY[$1]::text[]
                  ORDER BY block_time DESC NULLS LAST, slot DESC
                  LIMIT $2`, [MARKET_PROGRAM_ID, limit * 2]
            )
        ]);
        const transactionRows = [...new Map([...transactions.rows, ...marketTransactions.rows]
            .map(row => [row.signature, row])).values()];
        const confirmedChainEvents = (await indexedEvents(transactionRows, withAccount.rows)).filter(event => event.ok === true && RECENT_CHAIN_ACTIONS.has(event.action.type));
        const agreements = byCid([...withAccount.rows, ...proposed.rows]);
        const events = recentWithBets(mergeEvents(agreementEvents(proposed.rows, attribution), confirmedChainEvents), limit)
            .map(event => withSubject(event, { agreements }));
        return { events, source: 'live' };
    }

    // How many agreements each city holds: what the globe paints its city dots and label badges with.
    // One grouped count; a minute of caching is plenty for a globe.
    app.get('/activity/cities', async (req, res) => {
        res.set('Cache-Control', 'public, max-age=60');
        try {
            const { rows } = await pool.query(
                `SELECT city, COUNT(*)::int AS agreements
                   FROM consensus.agreement
                  WHERE city IS NOT NULL
                  GROUP BY city`
            );
            return res.json({ cities: cityAgreementCounts(rows) });
        } catch (error) {
            console.error(`[${new Date().toISOString()}] GET /activity/cities failed:`, error);
            return res.status(500).json({ error: 'Failed to count agreements per city' });
        }
    });

    // The explorer's feed: agreements proposed and designs published to the index, decoded chain actions
    // on indexed agreements and the agent runs' recorded activities, the newest `limit` of them.
    // The same memo as /activity/recent, keyed by the normalized limit and filters.
    const activityMemo = createSingleFlightMemo({ ttlMs: ACTIVITY_MEMO_TTL_MS, maxKeys: ACTIVITY_MEMO_MAX_KEYS });
    app.get('/agent/activity', async (req, res) => {
        try {
            const limit = asLimit(req.query.limit);
            const filters = activityFilters(req.query);
            // One actor's history is read whole (readActorActivity), so its pages reach further.
            const offset = asOffset(req.query.offset, filters.actor ? ACTOR_OFFSET_LIMIT : ACTIVITY_SCAN_WINDOW);
            res.json(await activityMemo.get(JSON.stringify([limit, offset, filters]), () => readAgentActivity(limit, filters, offset)));
        } catch (error) {
            console.error(`[${new Date().toISOString()}] GET /agent/activity failed:`, error);
            res.status(500).json({ error: 'Failed to read agent activity' });
        }
    });

    // Whom an ?actor= value names, as each source can be asked for it: the author texts (trimmed, lower
    // case) of its designs and agreements, the personas its runs are under and the wallets its runs and
    // transactions name. A persona is found by its name (as authorActor matches it) or its wallet;
    // any other value is taken as it is, as an author text, a run persona and a wallet at once (a source
    // where it is none of these finds nothing).
    function actorSources(value) {
        const entry = book?.entryFor?.(value);
        const persona = personaNames.get(authorKey(value)) || (entry?.kind === 'wallet' ? entry.persona : null) || null;
        if (!persona) return { authors: [authorKey(value)], personas: [value], wallets: [value] };
        const wallet = personaWallet(book, persona);
        return { authors: [authorKey(persona)], personas: [persona], wallets: wallet ? [wallet] : [] };
    }

    // The five sources' rows projected into one list of events, deduplicated and oldest first, with
    // their subjects named and the filters applied.
    async function projectActivity({ runs, transactions, withAccount, proposed, designs }, filters) {
        const chain = await indexedEvents(transactions.rows, [...withAccount.rows, ...proposed.rows]);
        const subjects = { agreements: byCid([...withAccount.rows, ...proposed.rows]), designs: byCid(designs.rows) };
        const eventsBySource = [
            ...agreementEvents(proposed.rows, attribution),
            ...designEvents(designs.rows, attribution),
            ...reconcileSubmissions(chain, runs.rows.flatMap(row => runEvents(row, book)))
        ];
        // A run can also describe an indexed publication. Every other remaining record
        // is a distinct event, even two different instructions in one transaction.
        return orderedEvents(eventsBySource, event =>
            ['propose', 'design'].includes(event.action?.type) && event.entity?.id && !event.transaction
                ? `${event.action.type}:${event.entity.id}` : event.id)
            .map(event => withSubject(event, subjects))
            .filter(event => matchesActivityFilters(event, filters));
    }

    async function readAgentActivity(limit, filters, offset = 0) {
        if (filters.actor) return readActorActivity(limit, filters, offset);
        const filtered = Object.keys(filters).length > 0;
        const window = filtered ? ACTIVITY_SCAN_WINDOW : offset > 0 ? Math.min(ACTIVITY_SCAN_WINDOW, offset + limit + 1) : limit;
        const [runs, transactions, withAccount, proposed, designs] = await Promise.all([
            pool.query(
                `SELECT run_id, persona, mode, status, stage, summary, started_at, updated_at
                   FROM consensus.agent_run
                  ORDER BY updated_at DESC
                  LIMIT $1`,
                [window]
            ),
            pool.query(
                `${TRANSACTION_ROWS}
                  WHERE cluster = 'devnet'
                  ORDER BY block_time DESC NULLS LAST, slot DESC
                  LIMIT $1`,
                [window]
            ),
            pool.query(ACCOUNT_INDEX_SQL),
            pool.query(`${AGREEMENT_ROWS} ORDER BY a.created_at DESC, a.cid LIMIT $1`, [window]),
            pool.query(`${DESIGN_ROWS} ORDER BY created_at DESC, cid LIMIT $1`, [window])
        ]);
        const matched = await projectActivity({ runs, transactions, withAccount, proposed, designs }, filters);
        const end = Math.max(0, matched.length - offset);
        const start = Math.max(0, end - limit);
        const events = matched.slice(start, end);
        const sourceHitWindow = window < ACTIVITY_SCAN_WINDOW
            && [runs.rows, transactions.rows, proposed.rows, designs.rows].some(list => list.length >= window);
        const hasMore = start > 0 || (events.length > 0 && sourceHitWindow);
        const nextOffset = hasMore ? offset + events.length : null;
        return {
            events, count: events.length, source: 'live', limit, offset, hasMore, nextOffset,
            ...(filtered ? { filters, scanWindow: ACTIVITY_SCAN_WINDOW } : {})
        };
    }

    // One actor's history: each source is asked for that actor's own records (actorSources), the newest
    // ACTIVITY_SCAN_WINDOW of them, so an actor's old proposals are not lost behind everyone's newer
    // events. The page lists its proposals first (actorOrder), `counts` covers the whole history read,
    // and `truncated` says a source held more of its records than were read. Agreements the actor's
    // author text or wallet names join the account index, so its chain actions on them are found
    // however old they are. No index helps the author and persona clauses: they scan the agreement,
    // design and run tables, as the agreement list's own filters do.
    async function readActorActivity(limit, filters, offset) {
        const scope = actorSources(filters.actor);
        const [runs, transactions, withAccount, proposed, designs] = await Promise.all([
            pool.query(
                `SELECT run_id, persona, mode, status, stage, summary, started_at, updated_at
                   FROM consensus.agent_run
                  WHERE persona = ANY($2::text[]) OR summary->>'wallet' = ANY($3::text[])
                  ORDER BY updated_at DESC
                  LIMIT $1`,
                [ACTIVITY_SCAN_WINDOW, scope.personas, scope.wallets]
            ),
            scope.wallets.length ? pool.query(
                `${TRANSACTION_ROWS}
                  WHERE cluster = 'devnet' AND touched_addresses && $2::text[]
                  ORDER BY block_time DESC NULLS LAST, slot DESC
                  LIMIT $1`,
                [ACTIVITY_SCAN_WINDOW, scope.wallets]
            ) : { rows: [] },
            pool.query(ACCOUNT_INDEX_SQL),
            pool.query(
                `${AGREEMENT_ROWS}
                  WHERE lower(btrim(a.author)) = ANY($2::text[]) OR a.content->>'sponsor' = ANY($3::text[])
                  ORDER BY a.created_at DESC, a.cid
                  LIMIT $1`,
                [ACTIVITY_SCAN_WINDOW, scope.authors, scope.wallets]
            ),
            pool.query(
                `${DESIGN_ROWS}
                  WHERE lower(btrim(author)) = ANY($2::text[])
                  ORDER BY created_at DESC, cid
                  LIMIT $1`,
                [ACTIVITY_SCAN_WINDOW, scope.authors]
            )
        ]);
        const ordered = actorOrder(await projectActivity({ runs, transactions, withAccount, proposed, designs }, filters));
        const events = ordered.slice(offset, offset + limit);
        const hasMore = offset + events.length < ordered.length;
        return {
            events, count: events.length, source: 'live', limit, offset, hasMore,
            nextOffset: hasMore ? offset + events.length : null,
            filters, order: 'proposals-first', counts: activityCounts(ordered),
            truncated: [runs.rows, transactions.rows, proposed.rows, designs.rows].some(list => list.length >= ACTIVITY_SCAN_WINDOW),
            actorWindow: ACTIVITY_SCAN_WINDOW
        };
    }

    // Bounded run index for the judge/demo surface. This is intentionally separate from the event
    // feed: a completed zero-pick run is evidence of scheduler liveness even when it produced no
    // agreement transaction. Controller filtering is applied after legacy provenance inference.
    app.get('/agent/runs', async (req, res) => {
        try {
            const limit = asLimit(req.query.limit);
            const controller = String(req.query.controller || '').trim().toLowerCase();
            if (controller && !['algorithm', 'llm'].includes(controller)) {
                return res.status(400).json({ error: 'controller must be algorithm or llm' });
            }
            const { rows } = await pool.query(
                `SELECT run_id, persona, mode, status, stage, summary, started_at, finished_at, updated_at
                   FROM consensus.agent_run
                  ORDER BY updated_at DESC
                  LIMIT $1`,
                [controller ? 250 : limit]
            );
            const runs = rows.map(row => runDetail(row, [], book))
                .filter(run => !controller || run.controller === controller)
                .slice(0, limit);
            return res.json({ runs, count: runs.length });
        } catch (error) {
            console.error(`[${new Date().toISOString()}] GET /agent/runs failed:`, error);
            return res.status(500).json({ error: 'Failed to read agent runs' });
        }
    });

    // Read-only drill-down for the explorer. Costs are taken from the immutable per-call ledger,
    // never re-estimated from an activity message or model name.
    app.get('/agent/runs/:runId', async (req, res) => {
        try {
            const runId = String(req.params.runId || '').trim();
            if (!runId) return res.status(400).json({ error: 'runId is required' });
            const { rows } = await pool.query(
                `SELECT run_id, persona, mode, status, stage, summary, started_at, finished_at, updated_at
                   FROM consensus.agent_run
                  WHERE run_id = $1
                  LIMIT 1`,
                [runId]
            );
            const row = rows[0];
            if (!row) return res.status(404).json({ error: 'Agent run not found' });
            const costs = await pool.query(
                `SELECT item, provider, model, batch_id, input_tokens, output_tokens,
                        cache_read_tokens, cache_creation_tokens, usd, created_at
                   FROM consensus.agent_cost
                  WHERE run_id = $1
                  ORDER BY created_at ASC, id ASC`,
                [runId]
            );
            return res.json({ run: runDetail(row, costs.rows, book), events: runEvents(row, book) });
        } catch (error) {
            console.error(`[${new Date().toISOString()}] GET /agent/runs/:runId failed:`, error);
            return res.status(500).json({ error: 'Failed to read agent run' });
        }
    });
}

export { asLimit, controllerOf, mergeEvents, runDetail, runEvents };
