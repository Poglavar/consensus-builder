// Parcel anchor status (Tools tab): the anchor is read on the reading network (reading-network.js: the
// connected wallet's network, else the reader's choice, Solana Devnet by default), a Solana cluster's
// parcel_nft program or an EVM chain's ParcelAnchor registry; a failed read surfaces as "couldn't
// check", never as absence; and the Parcel Builder city gate.

import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PROGRAMS = { 'solana-devnet': 'DevnetParcelProgram1111111111111111111111', 'solana-testnet': 'TestnetParcelProgram111111111111111111111' };
const REGISTRY = '0xacACacACacACacACacACacACacACacACacACacAC';
const ReadingNetwork = require('../../frontend/js/reading-network.js');

let claim;

beforeAll(() => {
    require('../../frontend/js/parcels/blockchain.js');
    require('../../frontend/js/parcels/ui/claim.js');
    claim = globalThis.ParcelsUIClaim;
});

const saved = {};
function stub(values) {
    // The resolver reads window/self, which node lacks.
    for (const [key, value] of Object.entries({ self: globalThis, ...values })) {
        if (!(key in saved)) saved[key] = globalThis[key];
        globalThis[key] = value;
    }
}
afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete globalThis[key];
        else globalThis[key] = value;
        delete saved[key];
    }
});

// `network` is the reading network (its pure helpers are the module's; get() is what the wallets and
// the stored choice decide, tested in reading-network.test.js).
function chainStubs({ network = 'solana-devnet', solana = null, evm = null, mintStatus = async () => ({ minted: false }), anchored = async () => [false], registry = REGISTRY } = {}) {
    const getParcelMintStatus = vi.fn(mintStatus);
    const anchoredOn = vi.fn(anchored);
    stub({
        ReadingNetwork: { ...ReadingNetwork, get: () => network },
        EvmAgreementBridge: { anchorRegistryOf: async chainId => (chainId === '84532' ? registry : null), anchoredOn, CHAINS: { 84532: { explorer: 'https://sepolia.basescan.org' } } },
        fetch: async () => ({ ok: true, json: async () => ({ 'solana-devnet': { ParcelNFT: PROGRAMS['solana-devnet'] }, 'solana-testnet': { ParcelNFT: PROGRAMS['solana-testnet'] } }) }),
        solanaWalletManager: solana ? { getState: () => solana } : undefined,
        walletManager: evm ? { getState: () => evm } : undefined,
        ensureWalletVendors: async () => true,
        SolanaChainDataLoader: { getConnection: cluster => ({ cluster }), getParcelMintStatus }
    });
    getParcelMintStatus.anchoredOn = anchoredOn;
    return getParcelMintStatus;
}

describe('parcel anchor context', () => {
    it('reads Solana Devnet by default', async () => {
        chainStubs();
        const context = await globalThis.resolveParcelClaimContext();
        expect(context).toMatchObject({ chainId: 'solana', chainSlug: 'solana-devnet', chainType: 'solana', cluster: 'devnet', contractAddress: PROGRAMS['solana-devnet'], provider: { cluster: 'devnet' } });
    });

    it("reads the reading network's Solana cluster", async () => {
        chainStubs({ network: 'solana-testnet' });
        const context = await globalThis.resolveParcelClaimContext();
        expect(context).toMatchObject({ chainSlug: 'solana-testnet', contractAddress: PROGRAMS['solana-testnet'] });
    });

    it("reads an EVM reading network's ParcelAnchor registry, and names a chain that lists none", async () => {
        chainStubs({ network: '0x14a34' });
        expect(await globalThis.resolveParcelClaimContext()).toEqual({ chainId: '84532', chainSlug: 'Base Sepolia', chainType: 'evm', contractAddress: REGISTRY, provider: null });
        chainStubs({ network: '0xaa36a7' });
        expect(await globalThis.resolveParcelClaimContext()).toMatchObject({ chainId: '11155111', chainSlug: 'Sepolia', chainType: 'evm', contractAddress: null });
    });
});

describe('fetchParcelMintStatus', () => {
    it("returns the anchor account of a minted parcel on the reading cluster", async () => {
        const read = chainStubs({ mintStatus: async () => ({ minted: true, tokenId: 'AnchorAccount111' }) });
        await expect(claim.fetchParcelMintStatus('HR-1-2')).resolves.toEqual({
            minted: true, tokenId: 'AnchorAccount111', chainId: 'solana', chainSlug: 'solana-devnet', chainType: 'solana', contractAddress: PROGRAMS['solana-devnet']
        });
        expect(read).toHaveBeenCalledWith('HR-1-2', PROGRAMS['solana-devnet'], 'devnet', { forceRefresh: true });
    });

    it('reports an unminted parcel only when the chain answered', async () => {
        chainStubs();
        await expect(claim.fetchParcelMintStatus('HR-1-2')).resolves.toMatchObject({ minted: false, chainSlug: 'solana-devnet' });
    });

    it('rethrows a failed read instead of calling the parcel unminted', async () => {
        const network = new Error('429 Too Many Requests');
        chainStubs({ mintStatus: async () => { throw network; } });
        await expect(claim.fetchParcelMintStatus('HR-1-2')).rejects.toBe(network);
    });

    it('refuses to read without a configured anchor program', async () => {
        const read = chainStubs();
        stub({ fetch: async () => ({ ok: true, json: async () => ({}) }) });
        await expect(claim.fetchParcelMintStatus('HR-1-2')).rejects.toMatchObject({ code: 'no-anchor-registry', message: expect.stringContaining('not configured') });
        expect(read).not.toHaveBeenCalled();
    });

    it("reads an EVM chain's registry: anchored, not anchored, and no registry to read", async () => {
        let read = chainStubs({ network: '0x14a34', anchored: async () => [true] });
        await expect(claim.fetchParcelMintStatus('HR-1-2')).resolves.toEqual({ minted: true, tokenId: null, chainId: '84532', chainSlug: 'Base Sepolia', chainType: 'evm', contractAddress: REGISTRY });
        expect(read.anchoredOn).toHaveBeenCalledWith('84532', ['HR-1-2']);
        expect(read).not.toHaveBeenCalled();
        chainStubs({ network: '0x14a34' });
        await expect(claim.fetchParcelMintStatus('HR-1-2')).resolves.toMatchObject({ minted: false, chainType: 'evm' });
        read = chainStubs({ network: '0x14a34', registry: null });
        await expect(claim.fetchParcelMintStatus('HR-1-2')).rejects.toMatchObject({ code: 'no-anchor-registry', message: expect.stringContaining('no parcel anchor registry on Base Sepolia') });
        expect(read.anchoredOn).not.toHaveBeenCalled();
    });
});

describe('anchor explorer link', () => {
    it('links a Solana anchor account with its cluster and no anchor account on an EVM chain, whose explorer the bridge names', () => {
        chainStubs();
        expect(claim.buildParcelNftExplorerUrl({ chainId: 'solana', chainSlug: 'solana-devnet', tokenId: 'Anchor111' }))
            .toBe('https://explorer.solana.com/address/Anchor111?cluster=devnet');
        expect(claim.buildParcelNftExplorerUrl({ chainId: 'solana', chainSlug: 'solana-mainnet-beta', tokenId: 'Anchor111' }))
            .toBe('https://explorer.solana.com/address/Anchor111');
        expect(claim.buildParcelNftExplorerUrl({ chainId: '84532', chainSlug: 'base-sepolia', tokenId: '7' })).toBeNull();
        expect(claim.getParcelExplorerBaseUrl('84532', 'Base Sepolia')).toBe('https://sepolia.basescan.org');
        expect(claim.getParcelExplorerBaseUrl('11155111', 'Sepolia')).toBeNull();
    });
});

describe('Parcel Builder city gate', () => {
    it('allows Zagreb and refuses every other city before opening the external tool', () => {
        const open = vi.fn();
        const updateStatus = vi.fn();
        let cityId = 'zagreb';
        stub({ CityConfigManager: { getCurrentCityId: () => cityId }, open, updateStatus });
        expect(claim.isParcelBuilderAvailable()).toBe(true);
        cityId = 'london';
        expect(claim.isParcelBuilderAvailable()).toBe(false);
        expect(claim.openParcelBuilder()).toBe(false);
        expect(open).not.toHaveBeenCalled();
        expect(updateStatus).toHaveBeenCalledWith('Not available in this city');
    });
});
