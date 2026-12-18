// The browser's EVM agreement bridge (frontend/js/chain/evm-agreement.js) run in node for an agent's own
// EVM key (UGT_AGENT_EVM_PRIVATE_KEY), so an agent mints, funds, contributes, confirms, executes, cancels
// and expires an EVM agreement through the same code, checks and simulations as a person in the
// agreement panel (MCP parity), and anchors parcels as the minted-anchors registry takes them. The bridge gets the browser globals it reads: an EIP-1193 wallet that
// signs with the key over the chain's RPC (EVM_RPC_URL_<chainId>, else the chain's public RPC), the
// address book the server ships (frontend/contracts/addresses.json), and the relayed owner decisions
// a lens member counts, read from the index. The wallet cannot batch calls, so a batch goes as
// transactions one by one, each simulated first.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { ethers } from 'ethers';

const require = createRequire(import.meta.url);
const Evm = require('../../frontend/js/chain/evm-agreement.js');
const ParcelAnchor = require('../../frontend/js/parcels/parcel-anchor.js');
const AgreementDecisionPlan = require('../../frontend/js/agreement-decision-plan.js');
const AgreementRecord = require('../../frontend/js/agreement-record.js');

const ADDRESS_BOOK = new URL('../../frontend/contracts/addresses.json', import.meta.url);
const failure = (code, message) => Object.assign(new Error(message), { code });

/** The agent's EVM wallet from UGT_AGENT_EVM_PRIVATE_KEY, never naming the key in a message. */
export function agentEvmWallet(env = process.env) {
    const key = (env.UGT_AGENT_EVM_PRIVATE_KEY || '').trim();
    if (!key) throw failure('no-evm-key', 'UGT_AGENT_EVM_PRIVATE_KEY is required to sign on an EVM chain');
    try {
        return new ethers.Wallet(key);
    } catch {
        throw failure('invalid-evm-key', 'UGT_AGENT_EVM_PRIVATE_KEY is not a valid EVM private key');
    }
}

/**
 * The agreement panel's model of an indexed agreement whose content the caller has checked against its
 * CID: the published content's fields, the published object and the index's chain pointer.
 */
export function evmAgreementModel({ cid, content, onchain = null }) {
    return { ...content, cid, published: { cid, sponsor: content.sponsor, content }, onchain: onchain?.chain === 'evm' ? onchain : null };
}

/**
 * The bridge over `wallet` (an ethers Wallet, or null for a bridge that only reads), on `chainId`. `decisions(cid)` → the relayed
 * owner decisions of an agreement (GET /agreements/:cid/decisions). `providerFor(chainId)` and
 * `addressBook` are injectable for tests. → the bridge's actions, plus `address`, `chainId()` and
 * `contracts()`.
 */
export function createEvmAgentBridge({
    wallet,
    chainId = Evm.DEFAULT_CHAIN_ID,
    env = process.env,
    addressBook = null,
    decisions = async () => [],
    providerFor = null,
    log = () => {}
}) {
    if (wallet !== null && (typeof wallet?.connect !== 'function' || !ethers.isAddress(wallet.address))) throw new Error('createEvmAgentBridge: an ethers wallet, or null for reads, is required');
    const address = wallet ? ethers.getAddress(wallet.address) : null;
    const rpcUrls = {};
    for (const [name, value] of Object.entries(env)) {
        const match = /^EVM_RPC_URL_(\d+)$/.exec(name);
        if (match && String(value || '').trim()) rpcUrls[match[1]] = String(value).trim();
    }
    const providers = new Map();
    const provider = id => {
        const chain = Evm.normalizeChainId(id);
        if (!providers.has(chain)) {
            const url = rpcUrls[chain] || Evm.CHAINS[chain]?.rpc;
            if (!providerFor && !url) throw failure('no-rpc', `no RPC for chain ${chain}: set EVM_RPC_URL_${chain}`);
            // No request cache: ethers keeps an identical request's answer for 250 ms, which would sign a
            // transaction sent right after another with the same nonce.
            providers.set(chain, providerFor ? providerFor(chain) : new ethers.JsonRpcProvider(url, Number(chain), { staticNetwork: true, cacheTimeout: -1 }));
        }
        return providers.get(chain);
    };
    const state = { status: wallet ? 'connected' : 'disconnected', accounts: wallet ? [address] : [], chainId: Number(Evm.normalizeChainId(chainId)) };
    const book = () => addressBook ?? JSON.parse(fs.readFileSync(ADDRESS_BOOK, 'utf8'));

    // EIP-1193 over the key: transactions are signed here, everything else goes to the chain's RPC.
    const eip1193 = {
        async request({ method, params = [] }) {
            if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [...state.accounts];
            if (method === 'eth_chainId') return ethers.toQuantity(state.chainId);
            if (method === 'wallet_sendCalls') throw Object.assign(new Error('The method wallet_sendCalls is not supported.'), { code: 4200 });
            if (method === 'eth_sendTransaction') {
                if (!wallet) throw failure('no-evm-key', 'this bridge only reads: there is no wallet to sign with');
                const [tx] = params;
                if (!tx || String(tx.from || address).toLowerCase() !== address.toLowerCase()) throw failure('wrong-sender', `this wallet signs only as ${address}`);
                const sent = await wallet.connect(provider(state.chainId)).sendTransaction({
                    to: tx.to, data: tx.data, value: tx.value ?? 0n, ...(tx.gas ? { gasLimit: tx.gas } : {}), chainId: state.chainId
                });
                log(`sent ${sent.hash} on chain ${state.chainId}`);
                return sent.hash;
            }
            return provider(state.chainId).send(method, params);
        }
    };

    const win = {
        ethers,
        ParcelAnchor,
        AgreementDecisionPlan,
        // The model's content was checked against its CID before it reached the bridge.
        AgreementRecord: { publishedCid: agreement => agreement.published.cid, approvalSubject: agreement => AgreementRecord.approvalSubject(agreement) },
        ProposalApprovalRelay: { pull: async subject => decisions(subject.agreementCid) },
        EVM_RPC_URLS: rpcUrls,
        walletManager: {
            getState: () => ({ ...state }),
            getProvider: () => eip1193,
            switchChain: async id => { state.chainId = Number(Evm.normalizeChainId(id)); }
        },
        fetch: async url => {
            if (url !== '/contracts/addresses.json') throw new Error(`the agent bridge reads no ${url}`);
            return { ok: true, json: async () => book() };
        }
    };
    const bridge = Evm.browser(win);
    // The address book's entry for the bridge's chain (or `id`): Agreement, EAS, USDC, ParcelAnchor.
    const contracts = (id = state.chainId) => book()[Evm.normalizeChainId(id)] || {};
    return { ...bridge, address, chainId: () => String(state.chainId), contracts };
}
