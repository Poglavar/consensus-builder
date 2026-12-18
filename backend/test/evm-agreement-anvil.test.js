// End-to-end test of frontend/js/chain/evm-agreement.js against the real contracts on a local anvil
// chain: SchemaRegistry and EAS from blockchain/lib/eas-contracts, the Agreement contract and its
// AgreementDecision-v1 schema registered as scripts/deploy-agreement.sh does. The bridge runs with an
// EIP-1193 wallet that forwards to anvil's unlocked accounts: the sponsor mints and funds, a refusal is
// named by the contract's error before any wallet is asked, the lens member's one EAS attestation
// records the decision and executes the agreement, paying the escrow out; another agreement is
// cancelled. A crowdfunding round takes USDC (TestUSDC) contributions, approved and contributed in one
// EIP-5792 batch or, from a wallet that cannot batch, in two transactions; its lens member's
// confirmation releases them to the sponsor, and a cancelled round refunds them. A mint anchors the
// agreement's input parcels in the ParcelAnchor registry first: in the create's batch, or as anchor
// transactions of 25 before it from a wallet that cannot batch. An agreement's market (AgreementMarkets
// on the Gnosis contracts) is opened by its sponsor, traded at lmsr.js's prices, settled YES on
// execution or NO after an expiry, redeemed by a trader and reclaimed by the sponsor. Needs `anvil`
// and the forge build (helpers/evm-anvil.js); without them the suite is skipped and says why.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { marketsSkipReason as skipReason, startAgreementChain } from './helpers/evm-anvil.js';

const require = createRequire(import.meta.url);
const { ethers } = require('ethers');
const Evm = require('../../frontend/js/chain/evm-agreement.js');
const ParcelAnchor = require('../../frontend/js/parcels/parcel-anchor.js');
const Lmsr = require('../../frontend/js/bets/lmsr.js');
const { cidOfObject } = require('../../frontend/js/cid.js');

if (skipReason) console.warn(`[${new Date().toISOString()}] evm-agreement-anvil: skipped, ${skipReason}`);

const CID = 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku';
const OTHER_CID = 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy';
const PLAN_CID = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq';
const ROUND_CID = 'bafkreiaxnnnb7qz2focittuqq3ya25q7rcv3bqynnczfzako47346wosmu';
const CANCELLED_ROUND_CID = 'bafkreidgvpkjawlxz6sffxzwgooowe5yt7i6wsyg236mfoks77nywkptdq';

let chain;
let RPC;
let provider;
let accounts;
let addresses;

async function rpc(method, params = []) {
    return chain.rpc(method, params);
}

// An EIP-1193 wallet over anvil's unlocked accounts. With `batching`, wallet_sendCalls sends each call
// in turn and wallet_getCallsStatus answers their receipts; without it the wallet does not know the
// method (4200). `requests` lists the approvals asked (transactions and call batches), so a test sees how
// many approvals it took; status queries are not approvals, and repeat while a batch is pending.
function fakeWallet(account, { batching = false } = {}) {
    const state = { status: 'connected', accounts: [account], chainId: 31337 };
    const requests = [];
    const batches = new Map();
    const eip1193 = {
        async request({ method, params = [] }) {
            if (method === 'eth_requestAccounts' || method === 'eth_accounts') return state.accounts;
            if (method === 'eth_sendTransaction' || method === 'wallet_sendCalls') requests.push(method);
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

function bridgeFor(account, { book = () => addresses, ...options } = {}) {
    const wallet = fakeWallet(account, options);
    const win = {
        ethers,
        walletManager: wallet.manager,
        EVM_RPC_URLS: { 31337: RPC },
        ParcelAnchor,
        fetch: async url => {
            expect(url).toBe('/contracts/addresses.json');
            return { ok: true, json: async () => ({ 31337: book() }) };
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

function agreementOf({ cid = CID, sponsor, lens, onchain = null, parcelIds = [] }) {
    return {
        id: `ag-${cid.slice(-4)}`, deadline: null, inputs: { parcels: parcelIds.map(parcelId => ({ parcelId })) }, onchain,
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

describe.skipIf(skipReason)('the EVM agreement bridge on anvil', () => {
    beforeAll(async () => {
        chain = await startAgreementChain({ fundedAccounts: all => all.slice(6, 9), markets: true });
        ({ rpcUrl: RPC, provider, accounts, addresses } = chain);
    }, 60_000);

    afterAll(() => { chain?.stop(); });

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

    it('anchors the input parcels before the create, in its one batch or 25 a transaction, skipping what is anchored and what cannot be', async () => {
        const [, , member, , sponsor, stranger] = accounts.map(account => ethers.getAddress(account));
        const registry = new ethers.Contract(addresses.ParcelAnchor, [...Evm.PARCEL_ANCHOR_ABI, 'function anchor(string parcelId, string metadataURI) returns (bytes32)',
            'function anchorOf(string parcelId) view returns ((string parcelId, string metadataURI, uint64 anchoredAt, address anchoredBy))'], await provider.getSigner(stranger));
        await (await registry.anchor('HR-335347-1/1', 'https://example.org/earlier')).wait();
        const tooLong = `HR-${'9'.repeat(300)}`;
        const batched = bridgeFor(sponsor, { batching: true });
        const agreement = agreementOf({ cid: cidOfObject({ anchors: 'batched' }), sponsor, lens: [member], parcelIds: ['HR-335347-1/1', 'HR-335347-1/2', tooLong] });
        const minted = await batched.bridge.mint({ agreement, lenses: [member], lensThreshold: 1, payout: sponsor });
        // One wallet approval for the anchors and the create.
        expect(batched.wallet.requests).toEqual(['wallet_sendCalls']);
        expect(minted.inputAnchors).toEqual({ anchored: [{ parcelId: 'HR-335347-1/2', signature: minted.signature }], alreadyAnchored: ['HR-335347-1/1'],
            skipped: [{ parcelId: tooLong, reason: 'id-too-long' }] });
        expect(Array.from(await registry.missing(['HR-335347-1/1', 'HR-335347-1/2']))).toEqual([false, false]);
        const anchored = await registry.anchorOf('HR-335347-1/2');
        expect([anchored.metadataURI, anchored.anchoredBy]).toEqual(['https://urbangametheory.xyz/parcel/HR-335347-1/2', sponsor]);
        expect((await registry.anchorOf('HR-335347-1/1')).metadataURI).toBe('https://example.org/earlier');
        expect(await batched.bridge.read({ ...agreement, onchain: Evm.pointerOf(minted, minted.signature) })).toMatchObject({ status: 'Active' });

        // A wallet that cannot batch: two anchor transactions (25 + 5), then the create.
        const oneByOne = bridgeFor(sponsor);
        const parcelIds = Array.from({ length: 30 }, (_, index) => `HR-335348-${index + 1}`);
        const progress = [];
        const second = await oneByOne.bridge.mint({ agreement: agreementOf({ cid: cidOfObject({ anchors: 'one by one' }), sponsor, lens: [member], parcelIds }), lenses: [member], lensThreshold: 1, payout: sponsor,
            onStatus: status => { if (status.state === 'anchoring') progress.push(status.detail); } });
        expect(oneByOne.wallet.requests).toEqual(['wallet_sendCalls', 'eth_sendTransaction', 'eth_sendTransaction', 'eth_sendTransaction']);
        expect(progress).toEqual([{ done: 25, total: 30 }, { done: 30, total: 30 }]);
        expect(second.inputAnchors.anchored.map(row => row.parcelId)).toEqual(parcelIds);
        expect(Array.from(await registry.missing(parcelIds)).every(flag => flag === false)).toBe(true);

        // The browser's minted-anchors layer reads them all back.
        expect(await oneByOne.bridge.mintedParcelIds('31337')).toEqual(['HR-335347-1/1', 'HR-335347-1/2', ...parcelIds]);
        // The parcel panel's status, and an agent profile's parcels anchored with each wallet.
        expect(await oneByOne.bridge.anchoredOn('31337', ['HR-335347-1/1', 'HR-335349-1'])).toEqual([true, false]);
        expect(await oneByOne.bridge.parcelsAnchoredBy('31337', sponsor)).toEqual(['HR-335347-1/2', ...parcelIds]);
        expect(await oneByOne.bridge.parcelsAnchoredBy('31337', stranger)).toEqual(['HR-335347-1/1']);

        // The parcel panel's Mint anchor on the chain it names: the new parcel only, in its own transaction.
        const before = oneByOne.wallet.requests.length;
        const anchoredNow = await oneByOne.bridge.anchor({ parcelIds: ['HR-335347-1/1', 'HR-335349-1'], chainId: '31337' });
        expect(anchoredNow).toMatchObject({ chainId: '31337', registry: addresses.ParcelAnchor, anchored: [{ parcelId: 'HR-335349-1' }], alreadyAnchored: ['HR-335347-1/1'], skipped: [] });
        expect(oneByOne.wallet.requests.slice(before)).toEqual(['wallet_sendCalls', 'eth_sendTransaction']);
        expect(await oneByOne.bridge.anchoredOn('31337', ['HR-335349-1'])).toEqual([true]);

        // A chain that lists no registry: refused before any wallet is asked.
        const { ParcelAnchor: _registry, ...withoutRegistry } = addresses;
        const unlisted = bridgeFor(sponsor, { book: () => withoutRegistry });
        await expect(unlisted.bridge.mint({ agreement: agreementOf({ cid: cidOfObject({ anchors: 'no registry' }), sponsor, lens: [member], parcelIds: ['HR-335349-1'] }), lenses: [member], lensThreshold: 1, payout: sponsor }))
            .rejects.toMatchObject({ code: 'no-anchor-registry' });
        expect(unlisted.wallet.requests).toEqual([]);
        expect(await unlisted.bridge.mintedParcelIds('31337')).toBeNull();
        expect(await unlisted.bridge.anchoredOn('31337', ['HR-335347-1/1'])).toBeNull();
        expect(await unlisted.bridge.parcelsAnchoredBy('31337', sponsor)).toBeNull();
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
        expect(batched.wallet.requests).toEqual(['wallet_sendCalls']);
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

    it('opens, trades, settles, redeems and reclaims an agreement market, and settles NO after an expiry', async () => {
        const [, , member, , , trader, , , , sponsor] = accounts.map(account => ethers.getAddress(account));
        const usdc = new ethers.Contract(addresses.USDC, ['function mint(address to, uint256 amount)', 'function balanceOf(address) view returns (uint256)'], await provider.getSigner(accounts[0]));
        for (const holder of [sponsor, trader]) await (await usdc.mint(holder, 100_000_000n)).wait();
        const sponsorSide = bridgeFor(sponsor, { batching: true });
        const traderSide = bridgeFor(trader);
        const mintOne = async label => {
            const agreement = agreementOf({ cid: cidOfObject({ market: label }), sponsor, lens: [member] });
            const minted = await sponsorSide.bridge.mint({ agreement, lenses: [member], lensThreshold: 1, payout: sponsor });
            agreement.onchain = Evm.pointerOf(minted, minted.signature);
            return agreement;
        };
        const agreement = await mintOne('yes');
        expect(await traderSide.bridge.marketState({ agreement })).toMatchObject({ market: null, b: 0n, tradable: false, outcome: null });
        await expect(traderSide.bridge.tradeMarket({ agreement, side: 'yes', shares: 1_000_000n, limit: 1_000_000n })).rejects.toMatchObject({ code: 'market-not-open' });

        // The sponsor opens it: approve and open in one batch; funding ceil(b · ln 2).
        await expect(traderSide.bridge.openMarket({ agreement, b: 5_000_000n })).rejects.toMatchObject({ code: 'not-authority' });
        const b = 5_000_000n;
        const opened = await sponsorSide.bridge.openMarket({ agreement, b });
        expect(opened).toMatchObject({ b, funding: 3_465_736n, market: expect.stringMatching(/^0x[0-9a-fA-F]{40}$/) });
        expect(sponsorSide.wallet.requests.slice(-1)).toEqual(['wallet_sendCalls']);
        await expect(sponsorSide.bridge.openMarket({ agreement, b })).rejects.toMatchObject({ code: 'market-exists' });

        // A buy at lmsr.js's price (within one unit): refused past the limit before any wallet prompt,
        // then approve and trade as two transactions from a wallet that cannot batch.
        const shares = 1_000_000n;
        const quoted = Lmsr.buyCost(b, 0n, 0n, 'yes', shares);
        // The maker's own quote, read without a wallet, is what the trade is held to.
        const onChain = await traderSide.bridge.quoteMarket({ agreement, side: 'yes', shares });
        expect(Number(quoted - onChain.amount)).toBeGreaterThanOrEqual(0);
        expect(Number(quoted - onChain.amount)).toBeLessThanOrEqual(1);
        const before = traderSide.wallet.requests.length;
        await expect(traderSide.bridge.tradeMarket({ agreement, side: 'yes', shares, limit: quoted - 10n })).rejects.toMatchObject({ code: 'slippage' });
        expect(traderSide.wallet.requests.length).toBe(before);
        const bought = await traderSide.bridge.tradeMarket({ agreement, side: 'yes', shares, limit: quoted });
        expect(bought).toMatchObject({ side: 'yes', shares, position: shares });
        expect(Number(quoted - bought.cost)).toBeGreaterThanOrEqual(0);
        expect(Number(quoted - bought.cost)).toBeLessThanOrEqual(1);
        expect(traderSide.wallet.requests.slice(before)).toEqual(['wallet_sendCalls', 'eth_sendTransaction', 'eth_sendTransaction']);
        let state = await traderSide.bridge.marketState({ agreement });
        expect(state).toMatchObject({ market: opened.market, b, qYes: shares, qNo: 0n, tradable: true, positions: { yes: shares, no: 0n } });
        expect(Lmsr.chance(state.b, state.qYes, state.qNo, 'yes')).toBeGreaterThan(50);

        // A sale: setApprovalForAll and trade; the position drops by the shares sold.
        const sold = await traderSide.bridge.tradeMarket({ agreement, side: 'yes', shares: 400_000n, action: 'sell', limit: 1n });
        expect(sold).toMatchObject({ position: 600_000n });
        // lmsr.js never quotes a sale above what the maker pays, and is at most one unit under it.
        const sellQuote = Lmsr.sellReturn(b, shares, 0n, 'yes', 400_000n);
        expect(Number(sold.proceeds - sellQuote)).toBeGreaterThanOrEqual(0);
        expect(Number(sold.proceeds - sellQuote)).toBeLessThanOrEqual(1);
        await expect(traderSide.bridge.tradeMarket({ agreement, side: 'yes', shares: 700_000n, action: 'sell', limit: 1n })).rejects.toMatchObject({ code: 'insufficient-shares' });
        await expect(traderSide.bridge.settleMarket({ agreement })).rejects.toMatchObject({ code: 'not-ended' });

        // Executed: trading closes and the market settles YES; the trader's 600,000 YES pay 600,000.
        expect(await bridgeFor(member).bridge.confirmAsMember({ agreement })).toMatchObject({ executed: true });
        await expect(traderSide.bridge.tradeMarket({ agreement, side: 'no', shares, limit: 10_000_000n })).rejects.toMatchObject({ code: 'market-closed' });
        await expect(traderSide.bridge.redeemMarket({ agreement })).rejects.toMatchObject({ code: 'market-unsettled' });
        expect(await traderSide.bridge.settleMarket({ agreement })).toMatchObject({ outcome: 'yes', signature: expect.stringMatching(/^0x/) });
        expect(await traderSide.bridge.settleMarket({ agreement })).toMatchObject({ outcome: 'yes', signature: null });
        expect(await traderSide.bridge.redeemMarket({ agreement })).toMatchObject({ payout: 600_000n });
        await expect(traderSide.bridge.redeemMarket({ agreement })).rejects.toMatchObject({ code: 'nothing-to-redeem' });

        // The sponsor takes back the funding plus what the trader paid net, less the winners' 600,000.
        await expect(traderSide.bridge.reclaimMarket({ agreement })).rejects.toMatchObject({ code: 'not-authority' });
        expect(await sponsorSide.bridge.reclaimMarket({ agreement })).toMatchObject({ amount: opened.funding + bought.cost - sold.proceeds - 600_000n });
        await expect(sponsorSide.bridge.reclaimMarket({ agreement })).rejects.toMatchObject({ code: 'reclaimed' });
        expect(await traderSide.bridge.marketState({ agreement })).toMatchObject({ outcome: 'yes', reclaimed: true, tradable: false });

        // Past its deadline an Active agreement is expired in the settle's approval, and NO wins.
        const lapsed = await mintOne('no');
        await sponsorSide.bridge.openMarket({ agreement: lapsed, b });
        const no = await traderSide.bridge.tradeMarket({ agreement: lapsed, side: 'no', shares, limit: quoted });
        const snapshot = await rpc('evm_snapshot');
        try {
            // Past a mint's default deadline (90 days).
            await rpc('evm_increaseTime', [91 * 24 * 3600]);
            await rpc('evm_mine');
            await expect(traderSide.bridge.tradeMarket({ agreement: lapsed, side: 'no', shares, limit: quoted })).rejects.toMatchObject({ code: 'market-closed' });
            const settledBy = traderSide.wallet.requests.length;
            expect(await traderSide.bridge.settleMarket({ agreement: lapsed })).toMatchObject({ outcome: 'no' });
            expect(traderSide.wallet.requests.slice(settledBy)).toEqual(['wallet_sendCalls', 'eth_sendTransaction', 'eth_sendTransaction']);
            expect((await sponsorSide.bridge.read(lapsed)).status).toBe('Expired');
            expect(await traderSide.bridge.redeemMarket({ agreement: lapsed })).toMatchObject({ payout: no.position });
        } finally {
            await rpc('evm_revert', [snapshot]);
        }
    }, 120_000);
});
