// The agent tools (agents/ugt-agent-tools.js) on an agreement whose sponsor is an EVM address, signed
// with the agent's EVM key through the agreement panel's EVM bridge run in node
// (agents/evm-agent-bridge.js). The index is an injected client. First each tool's request of a fake
// bridge (which chain, which model, what is refused before anything is asked); then, on anvil, the
// real bridge and contracts: the mint with its input anchor recorded in the index, the read, a top-up
// to a target, the cancel, a lens member's EAS confirmation and a contribution that executes a round.
import { createRequire } from 'node:module';
import { Keypair } from '@solana/web3.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createUrbanGameTheoryTools } from '../agents/ugt-agent-tools.js';
import { createEvmAgentBridge, evmAgreementModel } from '../agents/evm-agent-bridge.js';
import { agreementObject, designObject, noMoney, ownersRule, parcelOutputs, planForDesigns, registryRights } from '../agents/agreement-objects.js';
import { anvilSkipReason, startAgreementChain } from './helpers/evm-anvil.js';
import { cidOfObject } from '../cid.js';

const require = createRequire(import.meta.url);
const { ethers } = require('ethers');
const Evm = require('../../frontend/js/chain/evm-agreement.js');

// Throwaway keys, made up for these tests.
const SPONSOR_KEY = `0x${'6b'.repeat(32)}`;
const sponsorWallet = new ethers.Wallet(SPONSOR_KEY);
const AGENT = sponsorWallet.address;
const memberWallet = new ethers.Wallet(`0x${'7c'.repeat(32)}`);
const LENS = memberWallet.address;
const OTHER = ethers.getAddress(`0x${'a1'.repeat(20)}`);
const CONTRACT = ethers.getAddress(`0x${'e5'.repeat(20)}`);
const REGISTRY = ethers.getAddress(`0x${'ac'.repeat(20)}`);
const PARCEL = 'HR-335550-1/1';
const LIVE = { UGT_API_BASE: 'https://api.example.test/', UGT_MCP_LIVE: '1', UGT_AGENT_EVM_PRIVATE_KEY: SPONSOR_KEY };

const box = (w, s, e, n) => ({ type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });
const design = designObject({
    goal: 'buildings', title: 'Six storeys', description: 'Infill matching the eaves.', author: 'agent-01', city: 'zagreb',
    site: null, toleranceM: null, origin: null, createdAt: '2026-10-22T09:00:00.000Z',
    geometry: { buildings: [{ type: 'Feature', geometry: box(15.9771, 45.8131, 15.9774, 45.8132), properties: { type: 'proposedBuildingSingle', height: 19.5, floors: 6, rotation: 0 } }] },
    buildingProposal: { blockName: `Parcel ${PARCEL}`, typologyType: 'single', parameters: { height: 19.5, floors: 6, rotation: 0, typology: 'single' } }
});

function agreementOf({ sponsor = AGENT, lens = [LENS], deadline = '2099-01-01T00:00:00.000Z' } = {}) {
    const rights = registryRights([{ parcelId: PARCEL, owners: [{ owner: sponsor, ownerCount: 1 }] }]);
    return agreementObject({
        title: 'Six storeys on the corner lot', author: 'agent-01', sponsor, city: 'zagreb', createdAt: '2026-10-22T09:05:00.000Z',
        plan: planForDesigns('Six storeys on the corner lot', [design], { at: '45.8132,15.97725,17', mode: '2d', city: 'zagreb' }),
        designs: [{ cid: design.cid, goal: design.content.goal, title: design.content.title }],
        parcels: [{ parcelId: PARCEL, areaM2: 612.4 }],
        outputs: parcelOutputs([{ parcelId: PARCEL, geometry: box(15.977, 45.813, 15.9775, 45.8133), areaM2: 612.4 }]),
        rule: ownersRule({ lenses: lens, rights }), deadline, money: noMoney('EUR')
    });
}

// The index as the tools' client sees it: the agreement row, pinning, and the chain record it keeps.
function fakeIndex(agreement, { onchain = null } = {}) {
    const row = { cid: agreement.cid, content: agreement.content, onchain, status: 'active' };
    const posts = [];
    return {
        posts,
        row,
        client: {
            getAgreement: async cid => (cid === row.cid ? { ...row } : null),
            pinForMint: async cid => { posts.push({ pin: cid }); },
            recordOnchain: async (cid, pointer) => {
                posts.push({ onchain: cid, pointer });
                row.onchain = { ...pointer, status: 'active' };
                return { ...row };
            }
        }
    };
}

// What the tools ask of the bridge: the methods the agreement panel calls, recorded.
function fakeBridge({ contracts = { Agreement: CONTRACT, ParcelAnchor: REGISTRY }, escrow = [] } = {}) {
    const made = [];
    const calls = [];
    const step = (name, answer = () => ({ signature: `0x${name}` })) => vi.fn(async args => { calls.push(name); return answer(args); });
    const methods = {
        mint: step('mint', () => ({ signature: '0xcreate', account: `0x${'4b'.repeat(32)}`, chainId: made.at(-1).chainId, contract: CONTRACT, inputAnchors: { anchored: [], alreadyAnchored: [], skipped: [] } })),
        read: step('read', () => ({ status: 'Active', escrowWei: escrow.shift() ?? 0n })),
        fund: step('fund'), execute: step('execute'), expire: step('expire'), cancel: step('cancel'),
        confirmAsMember: step('confirmAsMember', () => ({ signature: '0xattest', executed: true })),
        refundDonations: step('refundDonations'),
        anchor: step('anchor', ({ parcelIds }) => ({ chainId: made.at(-1).chainId, registry: REGISTRY, anchored: parcelIds.map(parcelId => ({ parcelId, signature: '0xanchor' })), alreadyAnchored: [], skipped: [] }))
    };
    const create = vi.fn(options => {
        made.push({ chainId: String(options.chainId), address: options.wallet ? options.wallet.address : null });
        return { ...methods, address: options.wallet ? options.wallet.address : null, chainId: () => String(options.chainId), contracts: () => contracts };
    });
    return { create, made, calls, methods };
}

const toolsWith = ({ index, bridge, env = LIVE, dependencies = {} }) => createUrbanGameTheoryTools({
    env, fetchImpl: vi.fn(async url => { throw new Error(`no API in this test: ${url}`); }),
    dependencies: { createIndexClient: () => index.client, createEvmAgentBridge: bridge.create, ...dependencies }
});

describe('minting an EVM sponsor\'s agreement', () => {
    it('mints with the agent\'s EVM key on Base Sepolia, or the chain asked, and records the record in the index', async () => {
        const agreement = agreementOf();
        const index = fakeIndex(agreement);
        const bridge = fakeBridge();
        const result = await toolsWith({ index, bridge }).mintAgreement({ agreementCid: agreement.cid, wei: '5', confirm: true });

        expect(bridge.made).toEqual([{ chainId: '84532', address: AGENT }]);
        const [{ agreement: model, required, payout }] = bridge.methods.mint.mock.calls[0];
        expect(model).toEqual(evmAgreementModel({ cid: agreement.cid, content: agreement.content }));
        expect(model).toMatchObject({ cid: agreement.cid, onchain: null, published: { cid: agreement.cid, sponsor: AGENT }, inputs: { parcels: [{ parcelId: PARCEL }] } });
        expect({ required, payout }).toEqual({ required: 5n, payout: AGENT });
        // Pinned before anything is signed; the index then records the chain's record.
        expect(index.posts).toEqual([{ pin: agreement.cid }, {
            onchain: agreement.cid, pointer: { chain: 'evm', chainId: '84532', contract: CONTRACT, account: `0x${'4b'.repeat(32)}`, signature: '0xcreate' }
        }]);
        expect(result).toMatchObject({ agreementCid: agreement.cid, signature: '0xcreate', onchain: { chain: 'evm', chainId: '84532' } });

        const other = fakeBridge();
        await toolsWith({ index: fakeIndex(agreement), bridge: other }).mintAgreement({ agreementCid: agreement.cid, chainId: '31337', confirm: true });
        expect(other.made).toEqual([{ chainId: '31337', address: AGENT }]);
        expect(other.methods.mint.mock.calls[0][0].required).toBe(0n);
    });

    it('refuses before signing: lamports, a cap, another sponsor, a chain without the contract, no key, wei for Solana', async () => {
        const agreement = agreementOf();
        const refused = async (args, { env = LIVE, contracts, subject = agreement } = {}) => {
            const index = fakeIndex(subject);
            const bridge = fakeBridge(contracts ? { contracts } : {});
            const error = await toolsWith({ index, bridge, env }).mintAgreement({ agreementCid: subject.cid, confirm: true, ...args }).then(() => null, caught => caught);
            expect(bridge.methods.mint).not.toHaveBeenCalled();
            expect(index.posts).toEqual([]);
            return error?.message;
        };
        expect(await refused({ lamports: '5' })).toMatch(/has an EVM sponsor: give its escrow in wei, not lamports/);
        expect(await refused({ wei: '20000000000000000' })).toMatch(/wei \(20000000000000000 wei\) exceeds UGT_MCP_MAX_WEI_PER_ACTION \(10000000000000000 wei\)/);
        expect(await refused({ wei: '0.5' })).toMatch(/wei must be a whole number of wei/);
        expect(await refused({}, { subject: agreementOf({ sponsor: OTHER }) })).toMatch(new RegExp(`names sponsor ${OTHER}, not this agent's EVM wallet ${AGENT}`));
        expect(await refused({ chainId: '8453' }, { contracts: {} })).toMatch(/there is no Agreement contract on .*\(chain 8453\)/);
        const noKey = await refused({}, { env: { ...LIVE, UGT_AGENT_EVM_PRIVATE_KEY: '' } });
        expect(noKey).toMatch(/UGT_AGENT_EVM_PRIVATE_KEY is required/);
        const badKey = await refused({}, { env: { ...LIVE, UGT_AGENT_EVM_PRIVATE_KEY: '0x1234' } });
        expect(badKey).toBe('UGT_AGENT_EVM_PRIVATE_KEY is not a valid EVM private key');
        const solanaSponsor = Keypair.generate().publicKey.toBase58();
        const solana = agreementOf({ sponsor: solanaSponsor, lens: [Keypair.generate().publicKey.toBase58()] });
        expect(await refused({ wei: '0' }, { subject: solana })).toMatch(/has a Solana sponsor: give its escrow in lamports/);
        expect(await refused({ chainId: '84532', lamports: '0' }, { subject: solana })).toMatch(/has a Solana sponsor/);
    });
});

describe('the panel\'s steps on a minted EVM agreement', () => {
    const agreement = agreementOf();
    const pointer = { chain: 'evm', chainId: '11155111', contract: CONTRACT, account: `0x${'4b'.repeat(32)}`, status: 'active' };

    it('tops the escrow up to a target by its shortfall, and signs nothing at the target', async () => {
        const index = fakeIndex(agreement, { onchain: pointer });
        const bridge = fakeBridge({ escrow: [3n, 10n, 10n] });
        const tools = toolsWith({ index, bridge });
        expect(await tools.fundAgreement({ agreementCid: agreement.cid, targetWei: '10', confirm: true })).toMatchObject({ signature: '0xfund', escrowWei: '10', fundedWei: '7' });
        expect(bridge.methods.fund.mock.calls[0][0]).toEqual({ agreement: evmAgreementModel(index.row), amount: 7n });
        expect(await tools.fundAgreement({ agreementCid: agreement.cid, targetWei: '10', confirm: true })).toEqual({ agreementCid: agreement.cid, signature: null, escrowWei: '10', fundedWei: '0' });
        expect(bridge.methods.fund).toHaveBeenCalledTimes(1);
        await expect(tools.fundAgreement({ agreementCid: agreement.cid, targetWei: '20000000000000000', confirm: true })).rejects.toThrow(/exceeds UGT_MCP_MAX_WEI_PER_ACTION/);
    });

    it('executes, expires, cancels, confirms as a lens member and refunds through the bridge on the recorded chain', async () => {
        const index = fakeIndex(agreement, { onchain: pointer });
        const bridge = fakeBridge();
        const tools = toolsWith({ index, bridge });
        const model = evmAgreementModel(index.row);
        expect(model.onchain).toEqual(pointer);
        expect(await tools.executeAgreement({ agreementCid: agreement.cid, confirm: true })).toEqual({ agreementCid: agreement.cid, signature: '0xexecute' });
        await tools.expireAgreement({ agreementCid: agreement.cid, confirm: true });
        await tools.cancelAgreement({ agreementCid: agreement.cid, confirm: true });
        expect(await tools.confirmAsLensMember({ agreementCid: agreement.cid, confirm: true })).toEqual({ agreementCid: agreement.cid, signature: '0xattest', executed: true });
        await tools.refundContributions({ agreementCid: agreement.cid, confirm: true });
        expect(bridge.calls).toEqual(['execute', 'expire', 'cancel', 'confirmAsMember', 'refundDonations']);
        for (const name of bridge.calls) expect(bridge.methods[name].mock.calls[0][0]).toEqual({ agreement: model });
        expect(new Set(bridge.made.map(row => `${row.chainId}:${row.address}`))).toEqual(new Set([`11155111:${AGENT}`]));
        // The contract records each EAS decision as it is attested; there is nothing to relay.
        await expect(tools.recordLensDecision({ agreementCid: agreement.cid, attestation: Keypair.generate().publicKey.toBase58(), confirm: true }))
            .rejects.toThrow(/records each EAS decision as it is attested/);
        await expect(tools.listApartments({ agreementCid: agreement.cid, confirm: true })).rejects.toMatchObject({ code: 'not-apartment-round' });
        await expect(tools.betOnAgreement({ agreementCid: agreement.cid, side: 'yes', amountUsdc: '0.05', confirm: true })).rejects.toThrow(/EVM chain, which has no agreement markets yet/);
    });

    it('asks nothing of an agreement not minted yet, and reads one that is with no key', async () => {
        const unminted = fakeIndex(agreement);
        const bridge = fakeBridge();
        await expect(toolsWith({ index: unminted, bridge }).executeAgreement({ agreementCid: agreement.cid, confirm: true })).rejects.toMatchObject({ code: 'not-minted' });
        expect(await toolsWith({ index: unminted, bridge }).getAgreement({ agreementCid: agreement.cid })).toMatchObject({ chain: 'evm', minted: false, account: null, accountState: null });
        expect(bridge.made).toEqual([]);
        const read = await toolsWith({ index: fakeIndex(agreement, { onchain: pointer }), bridge, env: { UGT_API_BASE: LIVE.UGT_API_BASE } }).getAgreement({ agreementCid: agreement.cid });
        expect(read).toMatchObject({ sponsor: AGENT, chain: 'evm', chainId: '11155111', account: pointer.account, minted: true, accountState: { status: 'Active' } });
        expect(bridge.made).toEqual([{ chainId: '11155111', address: null }]);
    });

    it('anchors parcels in an EVM chain\'s registry when asked for a chain', async () => {
        const bridge = fakeBridge();
        const parcels = vi.fn(async () => ({ features: [{ type: 'Feature', id: '123', properties: { parcelId: '123', MATICNI_BROJ_KO: '335754', BROJ_CESTICE: '1234/2' } }] }));
        const fetchImpl = vi.fn(async url => {
            if (new URL(url).pathname === '/parcels') return new Response(JSON.stringify(await parcels()), { headers: { 'content-type': 'application/json' } });
            throw new Error(`unexpected ${url}`);
        });
        const tools = createUrbanGameTheoryTools({ env: LIVE, fetchImpl, dependencies: { createEvmAgentBridge: bridge.create } });
        expect(await tools.anchorParcels({ city: 'zagreb', parcelSourceId: 'oss-wfs', parcelIds: ['123'], chainId: '84532', confirm: true }))
            .toEqual({ chainId: '84532', registry: REGISTRY, anchored: [{ parcelId: 'HR-335754-1234/2', signature: '0xanchor' }], alreadyAnchored: [], skipped: [] });
        expect(bridge.methods.anchor.mock.calls[0][0]).toEqual({ parcelIds: ['HR-335754-1234/2'] });
        const none = fakeBridge({ contracts: { Agreement: CONTRACT } });
        await expect(createUrbanGameTheoryTools({ env: LIVE, fetchImpl, dependencies: { createEvmAgentBridge: none.create } })
            .anchorParcels({ city: 'zagreb', parcelSourceId: 'oss-wfs', parcelIds: ['123'], chainId: '84532', confirm: true })).rejects.toThrow(/no parcel anchor registry on/);
        expect(none.methods.anchor).not.toHaveBeenCalled();
    });
});

const skipReason = anvilSkipReason;
let chain;

describe.skipIf(skipReason)('the agent\'s EVM key on anvil', () => {
    let addresses;
    let env;
    const fund = (address, eth = '10') => chain.rpc('anvil_setBalance', [address, ethers.toQuantity(ethers.parseEther(eth))]);

    beforeAll(async () => {
        chain = await startAgreementChain({ portOffset: 7, fundedAccounts: () => [AGENT, LENS] });
        ({ addresses } = chain);
        await fund(AGENT);
        await fund(LENS);
        env = { ...LIVE, EVM_RPC_URL_31337: chain.rpcUrl };
    }, 60_000);

    afterAll(() => { chain?.stop(); });

    // The real bridge over anvil, with this test's address book.
    const realBridge = options => createEvmAgentBridge({ ...options, addressBook: { 31337: addresses } });

    it('mints with the input anchor, reads, tops up, and cancels as the sponsor', async () => {
        const agreement = agreementOf();
        const index = fakeIndex(agreement);
        const create = vi.fn(realBridge);
        const tools = createUrbanGameTheoryTools({ env, fetchImpl: vi.fn(), dependencies: { createIndexClient: () => index.client, createEvmAgentBridge: create } });

        const minted = await tools.mintAgreement({ agreementCid: agreement.cid, wei: '1000', chainId: '31337', confirm: true });
        const key = (await new ethers.Contract(addresses.Agreement, Evm.AGREEMENT_ABI, chain.provider).keyOf(AGENT, agreement.cid)).toLowerCase();
        expect(minted).toMatchObject({ chainId: '31337', contract: addresses.Agreement, account: key, signature: expect.stringMatching(/^0x[0-9a-f]{64}$/) });
        // A wallet that cannot batch: the anchor went in its own transaction before the create.
        expect(minted.inputAnchors).toMatchObject({ anchored: [{ parcelId: PARCEL }], alreadyAnchored: [], skipped: [] });
        const registry = new ethers.Contract(addresses.ParcelAnchor, Evm.PARCEL_ANCHOR_ABI, chain.provider);
        expect(Array.from(await registry.missing([PARCEL]))).toEqual([false]);
        const [entry] = await registry.anchors(0, 1);
        expect([entry.parcelId, entry.metadataURI, entry.anchoredBy]).toEqual([PARCEL, `https://urbangametheory.xyz/parcel/${PARCEL}`, AGENT]);
        expect(index.posts.at(-1).pointer).toEqual({ chain: 'evm', chainId: '31337', contract: addresses.Agreement, account: key, signature: minted.signature });

        // Asked again, it finds the record and signs nothing.
        expect((await tools.mintAgreement({ agreementCid: agreement.cid, wei: '1000', chainId: '31337', confirm: true })).signature).toBeNull();

        const read = await tools.getAgreement({ agreementCid: agreement.cid });
        expect(read).toMatchObject({ chain: 'evm', chainId: '31337', minted: true, accountState: { status: 'Active', authority: AGENT, lenses: [LENS], requiredWei: 1000n, escrowWei: 0n } });

        expect(await tools.fundAgreement({ agreementCid: agreement.cid, targetWei: '1000', confirm: true })).toMatchObject({ escrowWei: '1000', fundedWei: '1000' });
        expect((await tools.fundAgreement({ agreementCid: agreement.cid, targetWei: '600', confirm: true })).signature).toBeNull();

        await tools.cancelAgreement({ agreementCid: agreement.cid, confirm: true });
        expect((await tools.getAgreement({ agreementCid: agreement.cid })).accountState).toMatchObject({ status: 'Cancelled', escrowWei: 0n });
    });

    it('confirms as a lens member with one EAS attestation, and a contribution reaching the target executes the round', async () => {
        const sponsor = realBridge({ wallet: sponsorWallet, chainId: '31337', env });
        const member = realBridge({ wallet: memberWallet, chainId: '31337', env });
        const cid = cidOfObject({ fixture: 'an EVM crowdfunding round' });
        const round = {
            cid, sponsor: AGENT, deadline: new Date(Date.now() + 86_400_000).toISOString(), inputs: {}, onchain: null,
            rule: { electorate: 'investors', binding: true, lens: [LENS], lensThreshold: 1 }, funding: { targetUsdcAtomic: '5000000' },
            published: { cid, sponsor: AGENT, content: { planCid: design.cid, sponsor: AGENT } }
        };
        const minted = await sponsor.mint({ agreement: round });
        round.onchain = Evm.pointerOf(minted, minted.signature);

        const confirmed = await member.confirmAsMember({ agreement: round });
        expect(confirmed.executed).toBe(false);
        expect(await member.read(round)).toMatchObject({ status: 'Active', lensConfirmed: [LENS], fundingMet: false });

        // The wallet cannot batch, so the approval and the contribution go one after the other.
        await sponsor.donate({ agreement: round, amountAtomic: 5_000_000n });
        expect(await member.read(round)).toMatchObject({ status: 'Executed', fundingMet: true, contributed: 5_000_000n });
    });

    it('refuses to sign with a read-only bridge', async () => {
        const reader = realBridge({ wallet: null, chainId: '31337', env });
        await expect(reader.anchor({ parcelIds: ['HR-1-99'] })).rejects.toMatchObject({ code: 'wallet-required' });
        expect(reader.address).toBeNull();
    });
});
