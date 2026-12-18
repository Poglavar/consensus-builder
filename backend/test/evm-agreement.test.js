// Unit tests for frontend/js/chain/evm-agreement.js, the wallet side of the EVM Agreement contract, and
// frontend/js/chain/agreement-chains.js, which picks an agreement's chain: the ABI against
// blockchain/contracts/Agreement.sol (the Record's field order, every error, the parameter types of
// every call), the record as the panel reads it, what the contract would accept now, amounts, refs and
// the index pointer, the lens set the contract accepts, the decision payload and decoded refusals, and
// the sponsor wallet a proposal takes when one or both chains' wallets are connected.
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { ethers } = require('ethers');
const Evm = require('../../frontend/js/chain/evm-agreement.js');
const Chains = require('../../frontend/js/chain/agreement-chains.js');

const here = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.join(here, '../../blockchain/contracts/Agreement.sol'), 'utf8');

const SPONSOR = '0x2F4cE2B5ed2a1C1aF7D0eb0B33e3Fc5EC5a1FbD0';
const LENS_A = '0x52908400098527886E0F7030069857D2E4169EE7';
const LENS_B = '0x8617E340B3D01FA5F11F306F4090FD50E238070D';
const STRANGER = '0xde709f2102306220921060314715629080e2fb77';
const KEY = `0x${'ab'.repeat(32)}`;
const SOLANA_KEY = '7v54NWdBtkjuAFJrLGsS2SXnuk8nKam81mZJeeYxVFi9';

// A Record as the contract returns it, field by field.
function record(overrides = {}) {
    return {
        sponsor: SPONSOR, payout: SPONSOR, deadline: 2_000_000_000n, createdAt: 1_900_000_000n, requiredWei: 0n, escrowWei: 0n,
        status: 0n, decision: 0n, openGround: false, lensThreshold: 1n, lensConfirmed: 0n, decisionAttestedAt: 0n, decisionObservedAt: 0n,
        decisionAttestation: `0x${'0'.repeat(64)}`, executedAt: 0n, fundingToken: '0x0000000000000000000000000000000000000000', requiredFunding: 0n,
        contributed: 0n, fundingMet: false, fundingMetAt: 0n, planCidHash: `0x${'cd'.repeat(32)}`, cid: 'bafkreiagreement', lenses: [LENS_A],
        ...overrides
    };
}
const value = overrides => Evm.decodeRecord(record(overrides), KEY);

describe('the ABI matches Agreement.sol', () => {
    const normalizeType = type => type.replace(/\bcalldata\b|\bmemory\b|\bpayable\b/g, '').replace(/\s+/g, ' ').trim().replace(/^uint$/, 'uint256');
    const solidityParams = text => text.split(',').map(part => part.trim()).filter(Boolean).map(part => normalizeType(part.split(/\s+/).slice(0, -1).join(' ')));

    it('reads Record field by field, in the struct\'s order and types', () => {
        const body = SOURCE.match(/struct Record \{([\s\S]*?)\n    \}/)[1];
        const fields = body.split('\n').map(line => line.replace(/\/\/.*$/, '').trim()).filter(Boolean)
            .map(line => line.replace(/;$/, '').split(/\s+/)).map(parts => ({ type: normalizeType(parts.slice(0, -1).join(' ')), name: parts.at(-1) }));
        const tuple = ethers.Fragment.from(Evm.AGREEMENT_ABI.find(line => line.startsWith('function get('))).outputs[0].components;
        expect(tuple.map(param => ({ type: param.type, name: param.name }))).toEqual(fields);
    });

    it('names every error the contract declares, with its parameter types', () => {
        const declared = [...SOURCE.matchAll(/^\s*error (\w+)\(([^)]*)\);/gm)].map(([, name, params]) => `${name}(${solidityParams(params).join(',')})`);
        const known = new ethers.Interface(Evm.AGREEMENT_ABI).fragments.filter(f => f.type === 'error').map(f => f.format('sighash'));
        expect(declared.length).toBeGreaterThan(20);
        expect(known.sort()).toEqual(declared.sort());
    });

    it('calls every function with the parameter types the contract declares', () => {
        const declared = new Map([...SOURCE.matchAll(/function (\w+)\(([^)]*)\)\s*(?:external|public)/g)]
            .map(([, name, params]) => [name, `${name}(${solidityParams(params).join(',')})`]));
        const used = new ethers.Interface(Evm.AGREEMENT_ABI).fragments.filter(f => f.type === 'function');
        expect(used.length).toBeGreaterThan(10);
        for (const fragment of used) {
            // contributionOf is the public mapping's getter.
            if (fragment.name === 'contributionOf') { expect(SOURCE).toMatch(/mapping\(bytes32 => mapping\(address => uint256\)\) public contributionOf/); continue; }
            if (fragment.name === 'decisionSchema') { expect(SOURCE).toMatch(/bytes32 public immutable decisionSchema/); continue; }
            if (fragment.name === 'contributorCount') { expect(SOURCE).toMatch(/mapping\(bytes32 => uint256\) public contributorCount/); continue; }
            expect(declared.get(fragment.name), fragment.name).toBe(fragment.format('sighash'));
        }
    });

    it('reads and writes the ParcelAnchor registry with the types and errors it declares', () => {
        const source = fs.readFileSync(path.join(here, '../../blockchain/contracts/ParcelAnchor.sol'), 'utf8');
        const declaredErrors = [...source.matchAll(/^\s*error (\w+)\(([^)]*)\);/gm)].map(([, name, params]) => `${name}(${solidityParams(params).join(',')})`);
        const fragments = new ethers.Interface(Evm.PARCEL_ANCHOR_ABI).fragments;
        expect(fragments.filter(f => f.type === 'error').map(f => f.format('sighash')).sort()).toEqual(declaredErrors.sort());
        const declared = new Map([...source.matchAll(/function (\w+)\(([^)]*)\)\s*(?:external|public)/g)]
            .map(([, name, params]) => [name, `${name}(${solidityParams(params).join(',')})`]));
        for (const fragment of fragments.filter(f => f.type === 'function')) expect(declared.get(fragment.name), fragment.name).toBe(fragment.format('sighash'));
    });

    it('plans the missing anchors in transactions of 25, keeping what is anchored aside', () => {
        const targets = Array.from({ length: 27 }, (_, index) => ({ anchorId: `HR-1-${index}`, metadataUri: `https://urbangametheory.xyz/parcel/HR-1-${index}` }));
        const flags = targets.map((target, index) => index !== 3);
        const { batches, alreadyAnchored } = Evm.anchorBatches(targets, flags);
        expect(alreadyAnchored).toEqual(['HR-1-3']);
        expect(batches.map(batch => batch.parcelIds.length)).toEqual([25, 1]);
        expect(batches[1]).toEqual({ parcelIds: ['HR-1-26'], metadataUris: ['https://urbangametheory.xyz/parcel/HR-1-26'] });
        expect(batches[0].parcelIds).not.toContain('HR-1-3');
        expect(Evm.anchorBatches(targets, targets.map(() => false))).toEqual({ batches: [], alreadyAnchored: targets.map(target => target.anchorId) });
        expect(() => Evm.anchorBatches(targets, flags.slice(1))).toThrow(/one missing flag per target/);
    });

    it('encodes AgreementDecision-v1 as DECISION_SCHEMA declares it', () => {
        const schema = SOURCE.match(/DECISION_SCHEMA =\s*"([^"]+)"/)[1];
        expect(schema.split(',').map(part => part.split(' ')[0])).toEqual([...Evm.DECISION_TYPES]);
        const fields = { agreementCid: 'bafkreiagreement', sponsor: SPONSOR, decision: 'satisfied', evidenceRef: 'decided-by:x', sourceObservedAt: 1_900_000_100 };
        const decoded = ethers.AbiCoder.defaultAbiCoder().decode(Evm.DECISION_TYPES, Evm.decisionData(ethers, fields));
        expect([...decoded]).toEqual(['bafkreiagreement', SPONSOR, 'satisfied', 'decided-by:x', 1_900_000_100n]);
    });
});

describe('the record as the panel reads it', () => {
    it('names status and decision, lists confirmed members from the bitmask and hides a pending attestation', () => {
        const read = value({ lenses: [LENS_A, LENS_B], lensThreshold: 2n, lensConfirmed: 2n, requiredWei: 5n, escrowWei: 3n });
        expect(read).toMatchObject({ key: KEY, authority: SPONSOR, status: 'Active', decision: 'Pending', lensConfirmed: [LENS_B], lensThreshold: 2,
            requiredWei: 5n, escrowWei: 3n, decisionAttestation: null, fundingToken: null, deadline: 2_000_000_000, planCidHash: 'cd'.repeat(32) });
        expect(Evm.amountsOf(read)).toEqual({ escrow: 3n, required: 5n });
        const executed = value({ status: 1n, decision: 1n, decisionAttestation: `0x${'11'.repeat(32)}`, executedAt: 1_950_000_000n });
        expect(executed).toMatchObject({ status: 'Executed', decision: 'Satisfied', decisionAttestation: `0x${'11'.repeat(32)}`, executedAt: 1_950_000_000 });
    });
});

describe('what the contract would accept now', () => {
    const NOW = 1_950_000_000;
    it('lets the sponsor fund and cancel, a member confirm, anyone execute once satisfied and funded, anyone expire at the deadline', () => {
        const open = value({ lenses: [LENS_A, LENS_B], lensThreshold: 2n });
        expect(Evm.chainActions(open, { wallet: SPONSOR.toLowerCase(), nowSeconds: NOW })).toMatchObject({ fund: true, cancel: true, authority: true, confirmAsMember: false, execute: false, expire: false });
        // A member in any letter case, not yet confirmed.
        expect(Evm.chainActions(open, { wallet: LENS_B.toLowerCase(), nowSeconds: NOW })).toMatchObject({ member: true, confirmAsMember: true, fund: false, cancel: false });
        expect(Evm.chainActions(value({ lenses: [LENS_A, LENS_B], lensThreshold: 2n, lensConfirmed: 2n }), { wallet: LENS_B, nowSeconds: NOW }).confirmAsMember).toBe(false);
        expect(Evm.chainActions(open, { wallet: STRANGER, nowSeconds: NOW })).toMatchObject({ member: false, confirmAsMember: false, attest: false, confirmFunding: false });
        const satisfied = value({ decision: 1n, lensConfirmed: 1n, requiredWei: 10n, escrowWei: 10n });
        expect(Evm.chainActions(satisfied, { wallet: STRANGER, nowSeconds: NOW })).toMatchObject({ execute: true, funded: true, cancel: false });
        expect(Evm.chainActions(value({ decision: 1n, requiredWei: 10n, escrowWei: 9n }), { wallet: STRANGER, nowSeconds: NOW }).execute).toBe(false);
        // The contract refuses at the deadline itself (deadline <= now), so the panel offers Expire then.
        expect(Evm.chainActions(open, { wallet: STRANGER, nowSeconds: 2_000_000_000 })).toMatchObject({ expire: true, deadlinePassed: true, fund: false });
        expect(Evm.chainActions(open, { wallet: null, nowSeconds: 2_000_000_000 }).expire).toBe(false);
        expect(Evm.chainActions(value({ status: 2n }), { wallet: SPONSOR, nowSeconds: NOW })).toMatchObject({ fund: false, cancel: false, expire: false });
    });

    it('reports contributions held against a funding target', () => {
        const round = value({ requiredFunding: 100n, contributed: 40n, fundingToken: LENS_A, lenses: [], lensThreshold: 0n });
        expect(Evm.chainActions(round, { wallet: SPONSOR, nowSeconds: NOW })).toMatchObject({ credited: 40n, fundingMet: false, lensMet: true });
    });
});

describe('amounts, refs and the lens set', () => {
    it('reads ETH as wei to 9 decimals and back', () => {
        expect(Evm.fromNative(0.5)).toBe(500_000_000_000_000_000n);
        expect(Evm.fromNative(0.000000001)).toBe(1_000_000_000n);
        expect(Evm.fromNative(0.0000000001)).toBe(null);
        expect(Evm.fromNative(0)).toBe(null);
        expect(Evm.fromNative(0, { allowZero: true })).toBe(0n);
        expect(Evm.toNative(1_500_000_000_000_000_000n)).toBe(1.5);
    });

    it('reads a minted record\'s ref, links it on Base Sepolia, and mirrors it to the index as it was', () => {
        const onchain = { chain: 'evm', chainId: '84532', contract: LENS_A, account: KEY.toUpperCase().replace('0X', '0x'), signature: `0x${'12'.repeat(32)}` };
        const ref = Evm.onchainRef({ onchain });
        expect(ref).toEqual({ chainId: '84532', contract: LENS_A, account: KEY, tx: onchain.signature });
        expect(Evm.explorerUrl(ref)).toBe(`https://sepolia.basescan.org/tx/${onchain.signature}`);
        expect(Evm.explorerUrl({ ...ref, tx: null })).toBe(`https://sepolia.basescan.org/address/${LENS_A}`);
        expect(Evm.explorerUrl({ ...ref, chainId: '31337' })).toBe(null);
        expect(Evm.networkName(ref)).toBe('Base Sepolia');
        expect(Evm.pointerOf(ref, onchain.signature)).toEqual({ chain: 'evm', chainId: '84532', contract: LENS_A, account: KEY, signature: onchain.signature });
        expect(Evm.onchainRef({ onchain: { chain: 'solana', cluster: 'devnet', account: SOLANA_KEY } })).toBe(null);
        expect(Evm.onchainRef({ onchain: { ...onchain, account: '0x12' } })).toBe(null);
        expect(Evm.normalizeChainId('0x14a34')).toBe('84532');
    });

    it('refuses the lens sets the contract refuses', () => {
        expect(Evm.lensProblem([LENS_A, LENS_B], 2, 0n)).toBe(null);
        expect(Evm.lensProblem([LENS_A, LENS_A.toLowerCase()], 1, 0n)).toMatch(/twice/);
        expect(Evm.lensProblem([LENS_A], 2, 0n)).toMatch(/threshold/);
        expect(Evm.lensProblem([SOLANA_KEY], 1, 0n)).toMatch(/EVM address/);
        expect(Evm.lensProblem([], 0, 0n)).toMatch(/no lens member/);
        expect(Evm.lensProblem([], 0, 1n)).toBe(null);
        expect(Evm.lensProblem(Array.from({ length: 9 }, (_, i) => ethers.getAddress(`0x${String(i + 1).padStart(40, '0')}`)), 1, 0n)).toMatch(/at most 8/);
    });

    it('mints the rule\'s EVM lens', () => {
        const agreement = { rule: { electorate: 'owners', lens: [LENS_A, LENS_B], lensThreshold: 2 } };
        expect(Evm.mintLenses(agreement)).toEqual({ lenses: [LENS_A, LENS_B], lensThreshold: 2 });
        expect(Evm.mintLenses({ rule: { electorate: 'community' } }, [{ address: SOLANA_KEY }, { address: LENS_B }])).toEqual({ lenses: [LENS_B], lensThreshold: 1 });
    });

    it('names a refusal by the contract\'s or EAS\'s error', () => {
        const data = new ethers.Interface(Evm.AGREEMENT_ABI).encodeErrorResult('EscrowShort', [1n, 2n]);
        expect(Evm.revertOf(ethers, { data })).toEqual({ name: 'EscrowShort', args: [1n, 2n] });
        const eas = new ethers.Interface(Evm.EAS_ABI).encodeErrorResult('InvalidSchema', []);
        expect(Evm.revertOf(ethers, { info: { error: { data: eas } } })).toEqual({ name: 'InvalidSchema', args: [] });
        expect(Evm.revertOf(ethers, { message: 'nope' })).toBe(null);
    });
});

describe('batched contributions (EIP-5792)', () => {
    it('falls back to two transactions only when the wallet cannot batch, never on a rejection', () => {
        for (const code of [4200, -32601, 5700, 5710, 5760]) expect(Evm.batchUnsupported({ code }), String(code)).toBe(true);
        expect(Evm.batchUnsupported({ message: 'The method "wallet_sendCalls" does not exist / is not available.' })).toBe(true);
        expect(Evm.batchUnsupported({ code: 4001, message: 'User rejected the request.' })).toBe(false);
        expect(Evm.batchUnsupported({ code: -32000, message: 'execution reverted' })).toBe(false);
    });

    it("builds a market maker's trade vector [NO, YES]: positive buys, negative sells", () => {
        expect(Evm.tradeAmounts('yes', 5n, 'buy')).toEqual([0n, 5n]);
        expect(Evm.tradeAmounts('no', '7', 'sell')).toEqual([-7n, 0n]);
        expect(() => Evm.tradeAmounts('maybe', 5n, 'buy')).toThrow(expect.objectContaining({ code: 'invalid-side' }));
        expect(() => Evm.tradeAmounts('yes', 5n, 'hold')).toThrow(expect.objectContaining({ code: 'invalid-action' }));
        expect(() => Evm.tradeAmounts('yes', 0n, 'buy')).toThrow(expect.objectContaining({ code: 'invalid-shares' }));
    });

    it("reads lmsr.js's quantities from the maker's NO and YES balances, by their difference", () => {
        expect(Evm.marketQuantities(10n, 4n)).toEqual({ qYes: 6n, qNo: 0n });
        expect(Evm.marketQuantities(4n, 10n)).toEqual({ qYes: 0n, qNo: 6n });
        expect(Evm.marketQuantities(3n, 3n)).toEqual({ qYes: 0n, qNo: 0n });
    });

    it('reads wallet_getCallsStatus in both its versions', () => {
        const receipt = (hash, status = '0x1') => ({ transactionHash: hash, status });
        expect(Evm.callsStatus({ status: 100 })).toEqual({ state: 'pending', hashes: [] });
        expect(Evm.callsStatus({ status: 'PENDING' }).state).toBe('pending');
        expect(Evm.callsStatus({ status: 200, receipts: [receipt('0xa'), receipt('0xb')] })).toEqual({ state: 'confirmed', hashes: ['0xa', '0xb'] });
        expect(Evm.callsStatus({ status: 'CONFIRMED', receipts: [receipt('0xa')] }).state).toBe('confirmed');
        expect(Evm.callsStatus({ status: 200, receipts: [receipt('0xa', '0x0')] }).state).toBe('failed');
        expect(Evm.callsStatus({ status: 500, receipts: [] }).state).toBe('failed');
        expect(Evm.callsStatus({ status: 'FAILED' }).state).toBe('failed');
    });
});

describe('the chain an agreement lives on', () => {
    const wallets = ({ solana = null, evm = null } = {}) => ({
        solanaWalletManager: { getState: () => (solana ? { status: 'connected', accounts: [solana] } : { status: 'disconnected', accounts: [] }) },
        walletManager: { getState: () => (evm ? { status: 'connected', accounts: [evm] } : { status: 'idle', accounts: [] }) }
    });

    it('reads the family from the chain record, else from the sponsor', () => {
        expect(Chains.familyOf({ published: { sponsor: SPONSOR } })).toBe('evm');
        expect(Chains.familyOf({ published: { sponsor: SOLANA_KEY } })).toBe('solana');
        expect(Chains.familyOf({ published: { sponsor: null }, onchain: { chain: 'evm' } })).toBe('evm');
        expect(Chains.familyOf({ published: { sponsor: null } })).toBe(null);
    });

    it('takes the one connected wallet, asks when both are, and is cancelled when the question is dismissed', async () => {
        expect(await Chains.chooseSponsor({ win: wallets() })).toBe(null);
        expect(await Chains.chooseSponsor({ win: wallets({ evm: SPONSOR }) })).toBe(SPONSOR);
        expect(await Chains.chooseSponsor({ win: wallets({ solana: SOLANA_KEY }) })).toBe(SOLANA_KEY);
        const asked = [];
        const both = wallets({ solana: SOLANA_KEY, evm: SPONSOR });
        expect(await Chains.chooseSponsor({ win: both, ask: async (message, choices) => { asked.push(choices.map(c => c.value)); return 'evm'; } })).toBe(SPONSOR);
        expect(asked).toEqual([['solana', 'evm', 'cancel']]);
        expect(await Chains.chooseSponsor({ win: both, ask: async () => 'solana' })).toBe(SOLANA_KEY);
        await expect(Chains.chooseSponsor({ win: both, ask: async () => null })).rejects.toMatchObject({ cancelled: true });
    });
});
