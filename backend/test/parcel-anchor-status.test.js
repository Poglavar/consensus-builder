// Parcel anchor status (Tools tab): anchors live on Solana only (the EVM ParcelNFT is retired), so the
// status reads the connected Solana wallet's cluster, else devnet, whichever wallet is connected; a
// failed read surfaces as "couldn't check", never as absence; and the Parcel Builder city gate.

import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PROGRAMS = { 'solana-devnet': 'DevnetParcelProgram1111111111111111111111', 'solana-testnet': 'TestnetParcelProgram111111111111111111111' };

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

function chainStubs({ solana = null, evm = null, mintStatus = async () => ({ minted: false }) } = {}) {
    const getParcelMintStatus = vi.fn(mintStatus);
    stub({
        fetch: async () => ({ ok: true, json: async () => ({ 'solana-devnet': { ParcelNFT: PROGRAMS['solana-devnet'] }, 'solana-testnet': { ParcelNFT: PROGRAMS['solana-testnet'] } }) }),
        solanaWalletManager: solana ? { getState: () => solana } : undefined,
        walletManager: evm ? { getState: () => evm } : undefined,
        ensureWalletVendors: async () => true,
        SolanaChainDataLoader: { getConnection: cluster => ({ cluster }), getParcelMintStatus }
    });
    return getParcelMintStatus;
}

describe('parcel anchor context', () => {
    it('reads devnet when no Solana wallet is connected, an EVM wallet included', async () => {
        chainStubs({ evm: { status: 'connected', accounts: ['0x1111111111111111111111111111111111111111'], chainId: '0x14a34' } });
        const context = await globalThis.resolveParcelClaimContext();
        expect(context).toMatchObject({ chainId: 'solana', chainSlug: 'solana-devnet', cluster: 'devnet', contractAddress: PROGRAMS['solana-devnet'], provider: { cluster: 'devnet' } });
    });

    it("reads the connected Solana wallet's cluster", async () => {
        chainStubs({ solana: { status: 'connected', accounts: ['Wallet1111'], cluster: 'testnet' } });
        const context = await globalThis.resolveParcelClaimContext();
        expect(context).toMatchObject({ chainSlug: 'solana-testnet', contractAddress: PROGRAMS['solana-testnet'] });
    });
});

describe('fetchParcelMintStatus', () => {
    it("returns the anchor account of a minted parcel on the reading cluster", async () => {
        const read = chainStubs({ mintStatus: async () => ({ minted: true, tokenId: 'AnchorAccount111' }) });
        await expect(claim.fetchParcelMintStatus('HR-1-2')).resolves.toEqual({
            minted: true, tokenId: 'AnchorAccount111', chainId: 'solana', chainSlug: 'solana-devnet', contractAddress: PROGRAMS['solana-devnet']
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
        await expect(claim.fetchParcelMintStatus('HR-1-2')).rejects.toThrow('not configured');
        expect(read).not.toHaveBeenCalled();
    });
});

describe('anchor explorer link', () => {
    it('links a Solana anchor account with its cluster and nothing on an EVM chain', () => {
        expect(claim.buildParcelNftExplorerUrl({ chainId: 'solana', chainSlug: 'solana-devnet', tokenId: 'Anchor111' }))
            .toBe('https://explorer.solana.com/address/Anchor111?cluster=devnet');
        expect(claim.buildParcelNftExplorerUrl({ chainId: 'solana', chainSlug: 'solana-mainnet-beta', tokenId: 'Anchor111' }))
            .toBe('https://explorer.solana.com/address/Anchor111');
        expect(claim.buildParcelNftExplorerUrl({ chainId: '84532', chainSlug: 'base-sepolia', tokenId: '7' })).toBeNull();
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
