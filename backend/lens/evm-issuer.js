// The lens member's EAS issuer for agreements minted on an EVM chain (docs/blockchain-flows.md step 5.3):
// attests AgreementDecision-v1 through the chain's EAS with the member's EVM key (LENS_EVM_PRIVATE_KEY).
// The request is the one a member confirming from its wallet sends (frontend/js/chain/evm-agreement.js
// confirmAsMember): the sponsor as recipient, no expiry, not revocable, on the chain's
// AgreementDecisionSchema, whose resolver is the Agreement contract, so this one transaction records the
// member's confirmation and executes the agreement once every condition holds. After it the issuer reads
// the attestation back from EAS and checks it carries the request: the uid comes from the receipt's
// Attested log, the issue time is the attestation's own (its block's).

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { ethers } from 'ethers';
import { evmAgreementConfig, evmChainLabel } from '../agreements/onchain-evm.js';

const require = createRequire(import.meta.url);
const Evm = require('../../frontend/js/chain/evm-agreement.js');

const ATTESTATION_TUPLE = '(bytes32 uid, bytes32 schema, uint64 time, uint64 expirationTime, uint64 revocationTime, bytes32 refUID, address recipient, address attester, bool revocable, bytes data)';
export const EAS_ISSUER_ABI = Object.freeze([
    ...Evm.EAS_ABI,
    `function getAttestation(bytes32 uid) view returns (${ATTESTATION_TUPLE})`,
    'event Attested(address indexed recipient, address indexed attester, bytes32 uid, bytes32 indexed schemaUID)'
]);
const EAS_INTERFACE = new ethers.Interface(EAS_ISSUER_ABI);

const failure = (code, message, extra = {}) => Object.assign(new Error(message), { code }, extra);

/**
 * The uid of the one Attested event `eas` logged in `receipt` for `attester` on `schema`. Throws
 * 'attestation-not-logged' when there is none and 'attestation-ambiguous' when there are several.
 */
export function attestedUidOf(receipt, { eas, attester, schema }) {
    const uids = [];
    for (const log of receipt?.logs || []) {
        if (typeof log.address !== 'string' || log.address.toLowerCase() !== eas.toLowerCase()) continue;
        let parsed = null;
        try { parsed = EAS_INTERFACE.parseLog({ topics: log.topics, data: log.data }); } catch { parsed = null; }
        if (parsed?.name !== 'Attested') continue;
        if (parsed.args.attester.toLowerCase() !== attester.toLowerCase() || parsed.args.schemaUID.toLowerCase() !== schema.toLowerCase()) continue;
        uids.push(parsed.args.uid.toLowerCase());
    }
    if (!uids.length) throw failure('attestation-not-logged', `transaction ${receipt?.hash} logged no Attested event of ${attester} on schema ${schema}`);
    if (uids.length > 1) throw failure('attestation-ambiguous', `transaction ${receipt?.hash} logged ${uids.length} Attested events of ${attester}`);
    return uids[0];
}

// sha256 over the attestation as EAS stores it, ABI-encoded: anyone re-derives it from getAttestation(uid).
function attestationHash(stored) {
    const encoded = ethers.AbiCoder.defaultAbiCoder().encode([ATTESTATION_TUPLE], [[stored.uid, stored.schema, stored.time, stored.expirationTime,
        stored.revocationTime, stored.refUID, stored.recipient, stored.attester, stored.revocable, stored.data]]);
    return createHash('sha256').update(ethers.getBytes(encoded)).digest('hex');
}

/**
 * { kind: 'eas', address, attestDecision({ chainId, fields }) → { uid, credential, schema, transaction,
 * block, issuedAt, attestationHash } }. `credential` names the EAS deployment (eip155:<chainId>:<EAS>),
 * issuedAt is the attestation's time (Unix seconds, its block's). Sends one transaction at a time, so
 * concurrent requests never race for the wallet's nonce. `providerFor(config)` and `addressBook` are
 * injectable for tests.
 */
export function createEvmIssuer({
    wallet,
    env = process.env,
    addressBook,
    providerFor = config => {
        const network = ethers.Network.from(Number(config.chainId));
        return new ethers.JsonRpcProvider(config.rpcUrl, network, { staticNetwork: network });
    }
}) {
    if (!wallet || typeof wallet.connect !== 'function' || !ethers.isAddress(wallet.address)) throw new Error('createEvmIssuer: an ethers wallet is required');
    const address = ethers.getAddress(wallet.address);
    const providers = new Map();
    let queue = Promise.resolve();

    async function attest({ chainId, fields }) {
        const config = evmAgreementConfig(chainId, { env, ...(addressBook ? { addressBook } : {}) });
        if (!config.eas || !config.decisionSchema) throw failure('no-eas', `${config.name} lists no EAS or AgreementDecisionSchema`);
        if (!providers.has(config.chainId)) providers.set(config.chainId, providerFor(config));
        const eas = new ethers.Contract(config.eas, EAS_ISSUER_ABI, wallet.connect(providers.get(config.chainId)));
        const data = Evm.decisionData(ethers, fields);
        const request = { schema: config.decisionSchema, data: { recipient: fields.sponsor, expirationTime: 0n, revocable: false, refUID: ethers.ZeroHash, data, value: 0n } };
        let tx;
        try {
            tx = await eas.attest(request);
        } catch (error) {
            // Estimating the transaction runs the contract's checks: a refusal costs nothing.
            const revert = Evm.revertOf(ethers, error);
            if (revert) throw failure('attestation-refused', `${config.name} refuses the attestation: ${revert.name}${revert.args.length ? `(${revert.args.join(', ')})` : ''}`, { revert });
            if (error?.code === 'INSUFFICIENT_FUNDS') throw failure('insufficient-funds', `the lens member's EVM address ${address} has too little ${config.name} ETH for the attestation's gas`);
            throw error;
        }
        const receipt = await tx.wait();
        if (!receipt || receipt.status !== 1) throw failure('attest-failed', `EAS attest ${tx.hash} on ${config.name} did not succeed`);
        const uid = attestedUidOf(receipt, { eas: config.eas, attester: address, schema: config.decisionSchema });
        // The artifact, not the receipt's word for it: the attestation as EAS stores it.
        const stored = await eas.getAttestation(uid, { blockTag: receipt.blockNumber });
        if (!ethers.isAddress(stored.attester) || ethers.getAddress(stored.attester) !== address || stored.schema.toLowerCase() !== config.decisionSchema.toLowerCase()
            || stored.data.toLowerCase() !== data.toLowerCase() || ethers.getAddress(stored.recipient) !== ethers.getAddress(fields.sponsor)
            || stored.revocable !== false || BigInt(stored.expirationTime) !== 0n) {
            throw failure('attestation-mismatch', `EAS attestation ${uid} on ${config.name} does not carry this member's request`);
        }
        return {
            uid, credential: `${evmChainLabel(config.chainId)}:${ethers.getAddress(config.eas)}`, schema: config.decisionSchema.toLowerCase(),
            transaction: receipt.hash, block: receipt.blockNumber, issuedAt: Number(stored.time), attestationHash: attestationHash(stored)
        };
    }

    return {
        kind: 'eas',
        address,
        attestDecision(request) {
            const run = queue.then(() => attest(request));
            queue = run.catch(() => {});
            return run;
        }
    };
}

/**
 * A dry-run EVM issuer: uids and transaction hashes made up from the request, the clock's time. Signs
 * and sends nothing.
 */
export function createFakeEvmIssuer({ clock, address }) {
    let count = 0;
    const checked = ethers.getAddress(address);
    return {
        kind: 'fake-eas',
        address: checked,
        async attestDecision({ chainId, fields }) {
            count += 1;
            const seed = ethers.AbiCoder.defaultAbiCoder().encode(['string', 'bytes', 'uint256'], [String(chainId), Evm.decisionData(ethers, fields), BigInt(count)]);
            return { uid: ethers.keccak256(seed), credential: `${evmChainLabel(chainId)}:dry-run`, schema: ethers.ZeroHash, transaction: `dry-run:${ethers.keccak256(ethers.concat([seed, '0x01']))}`,
                block: null, issuedAt: clock.nowSeconds(), attestationHash: ethers.sha256(seed).slice(2) };
        }
    };
}
