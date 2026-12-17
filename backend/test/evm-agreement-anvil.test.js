// End-to-end test of frontend/js/chain/evm-agreement.js against the real contracts on a local anvil
// chain: SchemaRegistry and EAS from blockchain/lib/eas-contracts, the Agreement contract and its
// AgreementDecision-v1 schema registered as scripts/deploy-agreement.sh does. The bridge runs with an
// EIP-1193 wallet that forwards to anvil's unlocked accounts: the sponsor mints and funds, a refusal is
// named by the contract's error before any wallet is asked, the lens member's one EAS attestation
// records the decision and executes the agreement, paying the escrow out; another agreement is
// cancelled. A crowdfunding round takes USDC (TestUSDC) contributions, approved and contributed in one
// EIP-5792 batch or, from a wallet that cannot batch, in two transactions; its lens member's
// confirmation releases them to the sponsor, and a cancelled round refunds them. Needs `anvil` and the forge build (blockchain/forge-out, `forge build` in blockchain/);
// without them the suite is skipped and says why.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { ethers } = require('ethers');
const Evm = require('../../frontend/js/chain/evm-agreement.js');

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, '../../blockchain/forge-out');
const artifact = (file, name) => JSON.parse(fs.readFileSync(path.join(OUT, file, `${name}.json`), 'utf8'));
const hasAnvil = spawnSync('anvil', ['--version'], { stdio: 'ignore' }).status === 0;
const hasArtifacts = ['Agreement.sol/Agreement.json', 'EAS.sol/EAS.json', 'SchemaRegistry.sol/SchemaRegistry.json', 'TestUSDC.sol/TestUSDC.json'].every(file => fs.existsSync(path.join(OUT, file)));
const skipReason = !hasAnvil ? 'anvil is not installed' : (!hasArtifacts ? 'blockchain/forge-out is missing: run forge build in blockchain/' : null);
if (skipReason) console.warn(`[${new Date().toISOString()}] evm-agreement-anvil: skipped, ${skipReason}`);

const PORT = 18545 + (process.pid % 1000);
const RPC = `http://127.0.0.1:${PORT}`;
const CID = 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku';
const OTHER_CID = 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy';
const PLAN_CID = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq';
const ROUND_CID = 'bafkreiaxnnnb7qz2focittuqq3ya25q7rcv3bqynnczfzako47346wosmu';
const CANCELLED_ROUND_CID = 'bafkreidgvpkjawlxz6sffxzwgooowe5yt7i6wsyg236mfoks77nywkptdq';

let anvil;
let provider;
let accounts;
let addresses;

async function rpc(method, params = []) {
    const response = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    const body = await response.json();
    if (body.error) throw Object.assign(new Error(body.error.message), { code: body.error.code, data: body.error.data });
    return body.result;
}

// An EIP-1193 wallet over anvil's unlocked accounts. With `batching`, wallet_sendCalls sends each call
// in turn and wallet_getCallsStatus answers their receipts; without it the wallet does not know the
// method (4200). `requests` lists the wallet methods asked, so a test sees how many approvals it took.
function fakeWallet(account, { batching = false } = {}) {
    const state = { status: 'connected', accounts: [account], chainId: 31337 };
    const requests = [];
    const batches = new Map();
    const eip1193 = {
        async request({ method, params = [] }) {
            if (method === 'eth_requestAccounts' || method === 'eth_accounts') return state.accounts;
            if (method === 'eth_sendTransaction' || method.startsWith('wallet_')) requests.push(method);
            if (method === 'wallet_sendCalls') {
                if (!batching) throw Object.assign(new Error('The method wallet_sendCalls is not supported.'), { code: 4200 });
                const [{ from, calls }] = params;
                const hashes = [];
                for (const call of calls) hashes.push(await rpc('eth_sendTransaction', [{ from, to: call.to, data: call.data, value: call.value }]));
                const id = `0x${String(batches.size + 1).padStart(64, '0')}`;
                batches.set(id, hashes);
                return { id };
            }
            if (method === 'wallet_getCallsStatus') {
                const receipts = await Promise.all(batches.get(params[0]).map(hash => rpc('eth_getTransactionReceipt', [hash])));
                return { version: '2.0.0', status: receipts.every(Boolean) ? 200 : 100, receipts: receipts.filter(Boolean) };
            }
            return rpc(method, params);
        }
    };
    return { state, requests, manager: { getState: () => state, getProvider: () => eip1193, switchChain: async () => {} } };
}

function bridgeFor(account, options = {}) {
    const wallet = fakeWallet(account, options);
    const win = {
        ethers,
        walletManager: wallet.manager,
        EVM_RPC_URLS: { 31337: RPC },
        fetch: async url => {
            expect(url).toBe('/contracts/addresses.json');
            return { ok: true, json: async () => ({ 31337: addresses }) };
        },
        AgreementRecord: { publishedCid: agreement => agreement.published.cid, approvalSubject: () => ({ kind: 'agreement' }) },
        ProposalApprovalRelay: { pull: async () => [] },
        // The counted rule is AgreementDecisionPlan's (its own tests); here it has passed.
        AgreementDecisionPlan: {
            ownDecision: ({ agreement, lensKey, decidedAtSeconds }) => ({ fields: { agreementCid: agreement.cid, sponsor: agreement.content.sponsor, decision: 'satisfied', evidenceRef: `decided-by:${lensKey}`, sourceObservedAt: decidedAtSeconds } }),
            countDecisions: () => ({}),
            countedDecision: ({ agreement, lensKey, nowSeconds }) => ({ fields: { agreementCid: agreement.cid, sponsor: agreement.content.sponsor, decision: 'satisfied', evidenceRef: `decided-by:${lensKey}`, sourceObservedAt: nowSeconds } })
        }
    };
    return { bridge: Evm.browser(win), wallet };
}

function agreementOf({ cid = CID, sponsor, lens, onchain = null }) {
    return {
        id: `ag-${cid.slice(-4)}`, deadline: null, inputs: {}, onchain,
        rule: { electorate: 'owners', binding: true, lens, lensThreshold: 1 },
        published: { cid, sponsor, content: { planCid: PLAN_CID, sponsor } }
    };
}

// A crowdfunding round of `target` USDC base units, its lens `lens`, open for a day.
function roundOf({ cid, sponsor, lens, target }) {
    return {
        id: `ag-${cid.slice(-4)}`, sponsor, deadline: new Date(Date.now() + 86_400_000).toISOString(), inputs: {}, onchain: null,
        rule: { electorate: 'investors', binding: true, lens, lensThreshold: 1 },
        funding: { targetUsdcAtomic: String(target) },
        published: { cid, sponsor, content: { planCid: PLAN_CID, sponsor } }
    };
}

async function deploy(signer, file, name, ...args) {
    const { abi, bytecode } = artifact(file, name);
    const contract = await new ethers.ContractFactory(abi, bytecode.object, signer).deploy(...args);
    await contract.waitForDeployment();
    return contract.getAddress();
}

describe.skipIf(skipReason)('the EVM agreement bridge on anvil', () => {
    beforeAll(async () => {
        anvil = spawn('anvil', ['--port', String(PORT)], { stdio: ['ignore', 'pipe', 'pipe'] });
        await new Promise((resolve, reject) => {
            let seen = '';
            anvil.stdout.on('data', chunk => { seen += chunk; if (seen.includes('Listening on')) resolve(); });
            anvil.once('exit', code => reject(new Error(`anvil exited with ${code}: ${seen}`)));
        });
        provider = new ethers.JsonRpcProvider(RPC, 31337, { staticNetwork: true });
        accounts = await provider.send('eth_accounts', []);
        const deployer = await provider.getSigner(accounts[0]);
        const registry = await deploy(deployer, 'SchemaRegistry.sol', 'SchemaRegistry');
        const eas = await deploy(deployer, 'EAS.sol', 'EAS', registry);
        const agreement = await deploy(deployer, 'Agreement.sol', 'Agreement', eas);
        const contract = new ethers.Contract(agreement, artifact('Agreement.sol', 'Agreement').abi, provider);
        const schema = await contract.DECISION_SCHEMA();
        const uid = await contract.decisionSchema();
        const registryContract = new ethers.Contract(registry, ['function register(string schema, address resolver, bool revocable) returns (bytes32)'], deployer);
        await (await registryContract.register(schema, agreement, false)).wait();
        const usdc = await deploy(deployer, 'TestUSDC.sol', 'TestUSDC');
        addresses = { Agreement: agreement, EAS: eas, AgreementDecisionSchema: uid, USDC: usdc };
        const token = new ethers.Contract(usdc, ['function mint(address to, uint256 amount)'], deployer);
        for (const investor of accounts.slice(6, 9)) await (await token.mint(investor, 1_000_000_000n)).wait();
    }, 60_000);

    afterAll(() => { anvil?.kill(); });

    it('mints, funds, refuses an early execute by name, and executes on the lens member\'s one attestation', async () => {
        const [, sponsor, member, payout] = accounts.map(account => ethers.getAddress(account));
        const agreement = agreementOf({ sponsor, lens: [member] });
        const sponsorSide = bridgeFor(sponsor).bridge;
        const states = [];
        const minted = await sponsorSide.mint({ agreement, lenses: [member], lensThreshold: 1, required: ethers.parseEther('1'), payout, onStatus: s => states.push(s.state) });
        expect(states).toEqual(['preparing', 'awaiting_signature', 'submitted', 'confirmed']);
        expect(minted).toMatchObject({ chainId: '31337', contract: addresses.Agreement, account: expect.stringMatching(/^0x[0-9a-f]{64}$/) });
        agreement.onchain = Evm.pointerOf(minted, minted.signature);

        let value = await sponsorSide.read(agreement);
        expect(value).toMatchObject({ status: 'Active', decision: 'Pending', authority: sponsor, payout, lenses: [member], requiredWei: ethers.parseEther('1'), escrowWei: 0n, planCidHash: ethers.sha256(ethers.toUtf8Bytes(PLAN_CID)).slice(2) });
        // Minting again finds the record instead of sending a second transaction.
        expect((await sponsorSide.mint({ agreement: { ...agreement, onchain: null }, lenses: [member], lensThreshold: 1, payout })).signature).toBeNull();

        await sponsorSide.fund({ agreement, amount: ethers.parseEther('1') });
        expect((await sponsorSide.read(agreement)).escrowWei).toBe(ethers.parseEther('1'));

        await expect(sponsorSide.execute({ agreement })).rejects.toMatchObject({ code: 'simulation-failed', revert: { name: 'DecisionPending' } });
        await expect(sponsorSide.confirmAsMember({ agreement })).rejects.toMatchObject({ code: 'not-lens-member' });

        const balanceAt = async () => BigInt(await provider.send('eth_getBalance', [payout, ethers.toQuantity(await provider.send('eth_blockNumber', []))]));
        const before = await balanceAt();
        const confirmed = await bridgeFor(member).bridge.confirmAsMember({ agreement });
        expect(confirmed).toMatchObject({ executed: true, account: minted.account });
        value = await sponsorSide.read(agreement);
        expect(value).toMatchObject({ status: 'Executed', decision: 'Satisfied', lensConfirmed: [member], escrowWei: 0n, decisionAttestation: expect.stringMatching(/^0x[0-9a-f]{64}$/) });
        expect(await balanceAt() - before).toBe(ethers.parseEther('1'));
    }, 60_000);

    it('lets only the sponsor cancel, returning the escrow', async () => {
        const [, , member, , sponsor] = accounts.map(account => ethers.getAddress(account));
        const agreement = agreementOf({ cid: OTHER_CID, sponsor, lens: [member] });
        const sponsorSide = bridgeFor(sponsor).bridge;
        const minted = await sponsorSide.mint({ agreement, lenses: [member], lensThreshold: 1, payout: sponsor });
        agreement.onchain = Evm.pointerOf(minted, minted.signature);
        await sponsorSide.fund({ agreement, amount: 5n });
        await expect(bridgeFor(member).bridge.cancel({ agreement })).rejects.toMatchObject({ code: 'not-authority' });
        await sponsorSide.cancel({ agreement });
        expect(await sponsorSide.read(agreement)).toMatchObject({ status: 'Cancelled', escrowWei: 0n });
        await expect(sponsorSide.fund({ agreement, amount: 5n })).rejects.toMatchObject({ code: 'simulation-failed', revert: { name: 'NotActive' } });
    }, 60_000);

    it('takes USDC contributions in one batched approval or two, releases them on the lens member\'s confirmation, and refunds a cancelled round', async () => {
        const [, sponsor, member] = accounts.map(account => ethers.getAddress(account));
        const [batcher, plain, refunder] = accounts.slice(6, 9).map(account => ethers.getAddress(account));
        const usdc = new ethers.Contract(addresses.USDC, ['function balanceOf(address) view returns (uint256)'], provider);
        const round = roundOf({ cid: ROUND_CID, sponsor, lens: [member], target: 30_000_000n });
        const sponsorSide = bridgeFor(sponsor).bridge;
        const minted = await sponsorSide.mint({ agreement: round });
        round.onchain = Evm.pointerOf(minted, minted.signature);
        expect(await sponsorSide.read(round)).toMatchObject({ fundingToken: addresses.USDC, requiredFunding: 30_000_000n, contributed: 0n });
        expect(await sponsorSide.donations(round, { mine: true })).toEqual({ escrow: { totalDonated: 0n, totalRefunded: 0n, donorCount: 0, released: false }, mine: [] });

        const batched = bridgeFor(batcher, { batching: true });
        const states = [];
        const first = await batched.bridge.donate({ agreement: round, amountAtomic: 20_000_000n, onStatus: s => states.push(s.state) });
        expect(batched.wallet.requests).toEqual(['wallet_sendCalls', 'wallet_getCallsStatus']);
        expect(states).toEqual(['awaiting_signature', 'submitted', 'confirmed']);
        expect(first.signature).toMatch(/^0x[0-9a-f]{64}$/);
        // The allowance it approved is spent, so the next contribution is approved again.
        const twoStep = bridgeFor(plain);
        await twoStep.bridge.donate({ agreement: round, amountAtomic: 5_000_000n });
        expect(twoStep.wallet.requests).toEqual(['wallet_sendCalls', 'eth_sendTransaction', 'eth_sendTransaction']);
        expect(await batched.bridge.donations(round, { mine: true })).toEqual({ escrow: { totalDonated: 25_000_000n, totalRefunded: 0n, donorCount: 2, released: false }, mine: [{ amount: 20_000_000n, refunded: false }] });
        await expect(twoStep.bridge.refundDonations({ agreement: round })).rejects.toMatchObject({ code: 'simulation-failed', revert: { name: 'NotActive' } });

        await bridgeFor(member).bridge.confirmAsMember({ agreement: round });
        expect((await sponsorSide.read(round)).status).toBe('Active');
        const before = await usdc.balanceOf(sponsor);
        await batched.bridge.donate({ agreement: round, amountAtomic: 5_000_000n });
        expect(await sponsorSide.read(round)).toMatchObject({ status: 'Executed', fundingMet: true, contributed: 30_000_000n });
        expect(await usdc.balanceOf(sponsor) - before).toBe(30_000_000n);
        expect((await sponsorSide.donations(round)).escrow).toEqual({ totalDonated: 30_000_000n, totalRefunded: 0n, donorCount: 2, released: true });

        const cancelled = roundOf({ cid: CANCELLED_ROUND_CID, sponsor, lens: [member], target: 30_000_000n });
        const second = await sponsorSide.mint({ agreement: cancelled });
        cancelled.onchain = Evm.pointerOf(second, second.signature);
        const refunding = bridgeFor(refunder).bridge;
        await refunding.donate({ agreement: cancelled, amountAtomic: 7_000_000n });
        await expect(refunding.donate({ agreement: cancelled, amountAtomic: 10_000_000_000n })).rejects.toMatchObject({ code: 'insufficient-balance', missingUsdc: true, missingEth: false });
        await sponsorSide.cancel({ agreement: cancelled });
        const held = await usdc.balanceOf(refunder);
        await refunding.refundDonations({ agreement: cancelled });
        expect(await usdc.balanceOf(refunder) - held).toBe(7_000_000n);
        expect(await refunding.donations(cancelled, { mine: true })).toEqual({ escrow: { totalDonated: 0n, totalRefunded: 0n, donorCount: 1, released: false }, mine: [] });
        await expect(refunding.refundDonations({ agreement: cancelled })).rejects.toMatchObject({ code: 'nothing-to-refund' });
    }, 90_000);
});
