// The EVM side of the agreement index (docs/blockchain-flows.md, EVM port step 5): the Agreement
// contract of each chain from frontend/contracts/addresses.json, the key an agreement's sponsor and CID
// derive there (Agreement.keyOf = keccak256(abi.encode(sponsor, cid))), reading its Record with the
// browser's codec (frontend/js/chain/evm-agreement.js decodeRecord) pinned to one block, and the
// `onchain` JSON consensus.agreement keeps for it: the Solana spelling (agreements/onchain.js) with
// `chainId` and `contract` for `cluster` and `programId`, the key as `account`, wei for lamports and
// the block number as `observedSlot`. POST /agreements/:cid/onchain writes it once; the lifecycle oracle
// (oracle/agreement-lifecycle.js) refreshes the fields the contract moves and reads the contract's
// terminal event logs (AgreementExecuted, AgreementCancelled, AgreementExpired) with the block times it
// dates their land events by. Like on Solana, the server records only agreements reported to it and
// never scans the chain for others.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { ethers } from 'ethers';
import { ONCHAIN_STATUSES } from './onchain.js';

const require = createRequire(import.meta.url);
export const EvmAgreement = require('../../frontend/js/chain/evm-agreement.js');
const lensCore = require('../../frontend/js/lens-core.js');

const ADDRESSES_URL = new URL('../../frontend/contracts/addresses.json', import.meta.url);
const KEY_PATTERN = /^0x[0-9a-f]{64}$/;
const TX_HASH_PATTERN = /^0x[0-9a-fA-F]{64}$/;

// What the contract can still change after `onchain` is first written, plus the observation itself.
// Everything else (chain, contract, key, sponsor, lens set and threshold, deadline, required escrow,
// funding token and target) is fixed at create; `endedAt` is the lifecycle oracle's to write.
export const EVM_MOVING_FIELDS = Object.freeze(['status', 'decision', 'lensConfirmed', 'contributed', 'fundingMet', 'escrowWei', 'executedAt', 'observedAt', 'observedSlot']);

const failure = (code, message) => Object.assign(new Error(message), { code });
const iso = seconds => (seconds ? new Date(seconds * 1000).toISOString() : null);

// Agreement.sol's events that leave an agreement terminal, by the status they leave it in.
export const EVM_TERMINAL_EVENTS = Object.freeze({ executed: 'AgreementExecuted', cancelled: 'AgreementCancelled', expired: 'AgreementExpired' });
const TERMINAL_EVENTS_ABI = Object.freeze([
    'event AgreementExecuted(bytes32 indexed key, string cid, address payout, uint256 amountWei, uint256 contributionsReleased, bytes32 decisionAttestation, uint64 executedAt)',
    'event AgreementCancelled(bytes32 indexed key, string cid, uint256 refundedWei, uint64 cancelledAt)',
    'event AgreementExpired(bytes32 indexed key, string cid, uint256 refundedWei, uint64 expiredAt)'
]);

/** The CAIP-2 name of an EVM chain, `eip155:<chainId>`: the `chain` of its land events. */
export const evmChainLabel = chainId => `eip155:${chainId}`;

/** Whether `value` is an EVM transaction hash (0x and 64 hex digits). */
export const isEvmTransactionHash = value => typeof value === 'string' && TX_HASH_PATTERN.test(value);

// An addresses.json entry that names the agreement contracts: Agreement, EAS and the decision schema.
const listsAgreement = entry => lensCore.isEvmAddress(entry?.Agreement) && lensCore.isEvmAddress(entry?.EAS)
    && KEY_PATTERN.test(String(entry?.AgreementDecisionSchema || '').toLowerCase());

let addressBookCache = null;
function loadAddressBook() {
    addressBookCache ??= JSON.parse(readFileSync(ADDRESSES_URL, 'utf8'));
    return addressBookCache;
}

/**
 * The agreement contracts of one EVM chain: { chainId, name, rpcUrl, contract, eas, decisionSchema,
 * usdc } with the RPC from EVM_RPC_URL_<chainId>, else the browser's public default. Throws code
 * 'unsupported-chain' when addresses.json has no Agreement, EAS and decision schema on that chain, and
 * 'no-rpc' without an RPC.
 */
export function evmAgreementConfig(chainId, { env = process.env, addressBook = loadAddressBook() } = {}) {
    const id = EvmAgreement.normalizeChainId(chainId);
    const entry = (id && addressBook[id]) || {};
    if (!listsAgreement(entry)) {
        throw failure('unsupported-chain', `There is no Agreement contract on EVM chain ${chainId}.`);
    }
    const rpcUrl = env[`EVM_RPC_URL_${id}`] || EvmAgreement.CHAINS[id]?.rpc;
    if (!rpcUrl) throw failure('no-rpc', `Set EVM_RPC_URL_${id} to read ${EvmAgreement.chainName(id)}.`);
    return {
        chainId: id,
        name: EvmAgreement.chainName(id),
        rpcUrl,
        contract: ethers.getAddress(entry.Agreement),
        eas: ethers.getAddress(entry.EAS),
        decisionSchema: entry.AgreementDecisionSchema.toLowerCase(),
        usdc: lensCore.isEvmAddress(entry.USDC) ? ethers.getAddress(entry.USDC) : null
    };
}

/** The chain ids whose Agreement contract addresses.json lists (evmAgreementConfig accepts them), ascending. */
export function evmAgreementChainIds({ addressBook = loadAddressBook() } = {}) {
    return Object.keys(addressBook).filter(id => /^\d+$/.test(id) && listsAgreement(addressBook[id])).sort((a, b) => Number(a) - Number(b));
}

/**
 * The ParcelAnchor registries addresses.json lists: [{ chainId, chain: 'eip155:<chainId>', name,
 * registry (checksummed) }], by chain id.
 */
export function evmParcelAnchorRegistries({ addressBook = loadAddressBook() } = {}) {
    return Object.keys(addressBook).filter(id => /^\d+$/.test(id) && lensCore.isEvmAddress(addressBook[id].ParcelAnchor))
        .sort((a, b) => Number(a) - Number(b))
        .map(chainId => ({ chainId, chain: evmChainLabel(chainId), name: EvmAgreement.chainName(chainId), registry: ethers.getAddress(addressBook[chainId].ParcelAnchor) }));
}

/**
 * The Agreement contracts addresses.json lists, as land events name them (attester, checksummed):
 * [{ chainId, chain: 'eip155:<chainId>', contract }], by chain id.
 */
export function evmAgreementContracts({ addressBook = loadAddressBook() } = {}) {
    return evmAgreementChainIds({ addressBook }).map(chainId => ({ chainId, chain: evmChainLabel(chainId), contract: ethers.getAddress(addressBook[chainId].Agreement) }));
}

const safeSeconds = (value, label) => {
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 0) throw new Error(`${label} ${value} is not a safe whole number`);
    return number;
};

/**
 * One terminal event log as ethers queryFilter returns it, as plain values: { outcome, key, cid, at
 * (the event's own Unix seconds), payout, paidWei, contributionsReleased, decisionAttestation
 * (executed) or refundedWei (cancelled, expired), transaction, block, logIndex, address, topics, data,
 * removed }. Throws on a log the ABI did not decode.
 */
export function evmTerminalLogOf(log) {
    const name = log?.fragment?.name;
    const outcome = Object.keys(EVM_TERMINAL_EVENTS).find(key => EVM_TERMINAL_EVENTS[key] === name);
    if (!outcome || !log.args) throw new Error(`log ${log?.transactionHash}#${log?.index} is not a decodable Agreement terminal event`);
    const { args } = log;
    const event = { outcome, key: String(args.key).toLowerCase(), cid: String(args.cid) };
    if (outcome === 'executed') {
        Object.assign(event, {
            payout: ethers.getAddress(args.payout), paidWei: BigInt(args.amountWei).toString(), contributionsReleased: BigInt(args.contributionsReleased).toString(),
            decisionAttestation: String(args.decisionAttestation).toLowerCase(), at: safeSeconds(args.executedAt, 'executedAt')
        });
    } else {
        Object.assign(event, { refundedWei: BigInt(args.refundedWei).toString(), at: safeSeconds(outcome === 'cancelled' ? args.cancelledAt : args.expiredAt, `${outcome}At`) });
    }
    return {
        ...event,
        transaction: log.transactionHash,
        block: log.blockNumber,
        logIndex: log.index,
        address: ethers.getAddress(log.address),
        topics: [...log.topics],
        data: log.data,
        removed: Boolean(log.removed)
    };
}

/** keyOf(sponsor, cid) = keccak256(abi.encode(address sponsor, string cid)), lower-case hex; null without an EVM sponsor. */
export function evmAgreementKeyOf(cid, sponsor) {
    if (!lensCore.isEvmAddress(sponsor) || typeof cid !== 'string' || !cid) return null;
    return ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['address', 'string'], [sponsor.trim(), cid]));
}

/**
 * The index's `onchain` for a decoded Record (EvmAgreement.decodeRecord), observed at `observedAt`
 * (this server's clock when it read the contract: an observation time, never an event time) in block
 * `observedSlot`. Wei and USDC base units are decimal strings; deadline and executedAt are the
 * contract's own block times. `lenses` are the members, `lensConfirmed` those whose attestation is
 * recorded; `fundingToken` is null without a target.
 */
export function onchainFromEvmRecord(record, { chainId, contract, observedAt, observedSlot, signature = null }) {
    const status = ONCHAIN_STATUSES[record.statusCode];
    if (!status) throw new Error(`agreement ${record.key} has status ${record.statusCode}: an unknown code`);
    return {
        chain: 'evm',
        chainId: String(chainId),
        contract,
        account: record.key,
        sponsor: record.authority,
        lenses: record.lenses,
        lensThreshold: record.lensThreshold,
        lensConfirmed: record.lensConfirmed,
        fundingToken: record.fundingToken,
        requiredFunding: String(record.requiredFunding),
        contributed: String(record.contributed),
        fundingMet: record.fundingMet,
        status,
        decision: record.decisionCode === EvmAgreement.constants.DECISION_SATISFIED ? 'satisfied' : 'pending',
        deadline: iso(record.deadline),
        requiredWei: String(record.requiredWei),
        escrowWei: String(record.escrowWei),
        executedAt: iso(record.executedAt),
        observedAt,
        observedSlot,
        ...(signature ? { signature } : {})
    };
}

/** The stored EVM `onchain` with only the fields the contract moves taken from a fresh observation. */
export function refreshEvmOnchain(stored, fresh) {
    const next = { ...stored };
    for (const field of EVM_MOVING_FIELDS) next[field] = fresh[field];
    return next;
}

/** Whether a fresh observation moves anything but the observation itself. */
export function evmOnchainMoved(stored, fresh) {
    return ['status', 'decision', 'contributed', 'fundingMet', 'escrowWei', 'executedAt'].some(field => stored?.[field] !== fresh[field])
        || JSON.stringify(stored?.lensConfirmed ?? null) !== JSON.stringify(fresh.lensConfirmed);
}

/**
 * Agreements on one EVM chain, read through its Agreement contract. `provider` (an ethers JSON-RPC
 * provider) defaults to one pinned to the chain, which never asks the RPC its chain; so the first call
 * asks (eth_chainId) and fails with code 'rpc-wrong-chain' when the RPC is another chain. Throws 'unsupported-chain' / 'no-rpc'
 * at once for a chain without an Agreement (evmAgreementConfig).
 */
export function createEvmAgreementChain({ chainId, env = process.env, provider = null, addressBook } = {}) {
    const config = evmAgreementConfig(chainId, { env, ...(addressBook ? { addressBook } : {}) });
    let rpc = provider;
    let networkCheck = null;

    async function ready() {
        if (!rpc) {
            const network = ethers.Network.from(Number(config.chainId));
            rpc = new ethers.JsonRpcProvider(config.rpcUrl, network, { staticNetwork: network });
        }
        networkCheck ??= rpc.send('eth_chainId', []).then(answer => {
            const answered = EvmAgreement.normalizeChainId(answer);
            if (answered !== config.chainId) {
                throw failure('rpc-wrong-chain', `the RPC for ${config.name} answers chain ${answered}, not ${config.chainId}`);
            }
        }).catch(error => {
            networkCheck = null;
            throw error;
        });
        await networkCheck;
        return rpc;
    }

    // One row per key, all read at one block: { address: key, slot: block, account (decoded) | null,
    // problem: null | 'missing' | 'undecodable' }.
    async function readAccounts(keys) {
        const connection = await ready();
        const contract = new ethers.Contract(config.contract, EvmAgreement.AGREEMENT_ABI, connection);
        // eth_blockNumber itself: ethers keeps getBlockNumber's answer for a moment, which would read a
        // record as it was before a transaction that just confirmed.
        const block = Number(await connection.send('eth_blockNumber', []));
        const overrides = { blockTag: block };
        const rows = [];
        for (const key of keys) {
            const row = { address: key, slot: block, account: null, problem: null };
            if (!KEY_PATTERN.test(key) || !await contract.exists(key, overrides)) row.problem = 'missing';
            else {
                try {
                    row.account = EvmAgreement.decodeRecord(await contract.get(key, overrides), key);
                } catch {
                    row.problem = 'undecodable';
                }
            }
            rows.push(row);
        }
        return rows;
    }

    return {
        family: 'evm',
        chainId: config.chainId,
        name: config.name,
        contract: config.contract,
        usdc: config.usdc,
        connection: ready,
        readAccounts,
        async readAccount(key) {
            return (await readAccounts([key]))[0];
        },
        // The `outcome` event logs of agreement `key` in blocks fromBlock..toBlock (inclusive), oldest
        // first, as evmTerminalLogOf reads them. The RPC may refuse a range it finds too wide: the caller
        // pages (oracle/agreement-lifecycle.js findEvmTerminalLog).
        async terminalLogs({ key, outcome, fromBlock, toBlock }) {
            const name = EVM_TERMINAL_EVENTS[outcome];
            if (!name) throw new Error(`${outcome} is not a terminal agreement status`);
            const events = new ethers.Contract(config.contract, TERMINAL_EVENTS_ABI, await ready());
            const logs = await events.queryFilter(events.filters[name](key), fromBlock, toBlock);
            return logs.map(evmTerminalLogOf);
        },
        // The block's own timestamp in Unix seconds, or null when the RPC does not know the block.
        async blockTime(number) {
            const block = await (await ready()).getBlock(number);
            return block ? Number(block.timestamp) : null;
        },
        // Whether a reported transaction succeeded and the Agreement contract logged an event of `key`
        // in it (every Agreement event indexes the key first, so a batched or relayed call counts too):
        // 'ok', 'not-found' (unknown to the RPC, perhaps not yet), 'failed' or 'unrelated'.
        async transactionTouches(hash, key) {
            const connection = await ready();
            const receipt = await connection.getTransactionReceipt(hash);
            if (!receipt) return 'not-found';
            if (receipt.status !== 1) return 'failed';
            return receipt.logs.some(entry => entry.address.toLowerCase() === config.contract.toLowerCase()
                && String(entry.topics[1] || '').toLowerCase() === key) ? 'ok' : 'unrelated';
        }
    };
}
