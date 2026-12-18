// The network the map's on-chain layers read, the "For sale on chain" coins, and the per-chain
// minted-parcel readers (frontend/js/reading-network.js, property-offer-layer.js, minted-layer.js; an EVM
// network's ParcelAnchor registry through chain/evm-agreement.js mintedParcelIds).
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const network = require('../../frontend/js/reading-network.js');
const layer = require('../../frontend/js/property-offer-layer.js');
const { readMintedParcelIds } = require('../../frontend/js/parcels/ui/minted-layer.js');

describe('reading network', () => {
    it('spells each network one way', () => {
        expect(network.normalize('solana')).toBe('solana-devnet');
        expect(network.normalize('Solana-Devnet')).toBe('solana-devnet');
        expect(network.normalize('solana-mainnet')).toBe('solana-mainnet-beta');
        expect(network.normalize('84532')).toBe('0x14a34');
        expect(network.normalize(84532)).toBe('0x14a34');
        expect(network.normalize('0x014A34')).toBe('0x14a34');
        expect(network.normalize('none')).toBe('none');
        expect(network.normalize('')).toBeNull();
        expect(network.normalize('base sepolia')).toBeNull();
    });

    it('is Solana Devnet until the reader chooses, and a connected wallet decides over the choice', () => {
        expect(network.effective({})).toBe('solana-devnet');
        expect(network.effective({ stored: '84532' })).toBe('0x14a34');
        expect(network.effective({ stored: 'none' })).toBe('none');
        expect(network.effective({ stored: 'garbage' })).toBe('solana-devnet');
        expect(network.effective({ stored: '84532', solanaWallet: { connected: true, cluster: 'devnet' } })).toBe('solana-devnet');
        expect(network.effective({ stored: 'solana-devnet', evmWallet: { connected: true, chainId: 11155111 } })).toBe('0xaa36a7');
        expect(network.effective({ stored: 'solana-devnet', evmWallet: { connected: false, chainId: 11155111 } })).toBe('solana-devnet');
    });

    it('tells the chain kind, the Solana cluster, the EVM chain id and a name', () => {
        expect([network.kind('solana-devnet'), network.cluster('solana-devnet'), network.chainIdDecimal('solana-devnet')]).toEqual(['solana', 'devnet', null]);
        expect([network.kind('0x14a34'), network.cluster('0x14a34'), network.chainIdDecimal('0x14a34')]).toEqual(['evm', null, '84532']);
        expect(network.kind('none')).toBe('none');
        expect(network.label('0x14a34')).toBe('Base Sepolia');
        expect(network.label('solana-devnet')).toBe('Solana Devnet');
        expect(network.label('0x1f')).toBe('Chain 31');
        expect(network.label('none', { noNetwork: 'Bez mreže' })).toBe('Bez mreže');
    });

    it('marks each network with its chain\'s logo, and reads the network of an explorer link from its address', () => {
        expect(['solana-devnet', 'solana-mainnet-beta', '0x1', '0xaa36a7', '0x14a34', '0x2105', '0x7a69', 'none'].map(network.logo)).toEqual([
            'images/chains/solana.svg', 'images/chains/solana.svg', 'images/chains/ethereum.svg', 'images/chains/ethereum.svg',
            'images/chains/base.svg', 'images/chains/base.svg', null, null]);
        expect([
            'https://explorer.solana.com/tx/abc?cluster=devnet',
            'https://explorer.solana.com/address/abc',
            'https://sepolia.etherscan.io/tx/0x1',
            'https://sepolia.basescan.org/address/0x2',
            'https://basescan.org/tx/0x3',
            'https://example.org/tx/abc',
            'not a url at all ::'
        ].map(network.networkOfExplorerUrl)).toEqual(['solana-devnet', 'solana-mainnet-beta', '0xaa36a7', '0x14a34', '0x2105', null, null]);
    });
});

describe('For sale on chain coins', () => {
    const plot = (id, at = '43.61,77.02,18') => ({ kind: 'parcel', sourceId: 'kz-alatau-pkk', id, at });
    const flat = (unit, at = '43.80,77.08,19') => ({ kind: 'flat', xrayBuilding: 'design::b::0', unit, at });
    const offer = (cid, asset, { direction = 'sell', status = 'open' } = {}) => ({ cid, status, content: { city: 'alatau', direction, asset } });

    it('puts one coin on each plot or flat, showing the offer furthest along', () => {
        const coins = layer.offerMarkers([
            offer('a', plot('P1'), { direction: 'buy' }),
            offer('b', plot('P1')),
            offer('c', plot('P2'), { direction: 'buy' }),
            offer('d', flat('0::3'), { status: 'committed' }),
            offer('e', flat('0::3'))
        ]);
        expect(coins.map(c => [c.asset.id || c.asset.unit, c.state, c.offers.map(o => o.cid)])).toEqual([
            ['P1', 'sell', ['a', 'b']],
            ['P2', 'buy', ['c']],
            ['0::3', 'committed', ['d', 'e']]
        ]);
        expect(coins[0]).toMatchObject({ lat: 43.61, lng: 77.02, city: 'alatau' });
    });

    it('marks the offer a link names, sold or not, and keeps the same offer once', () => {
        const sold = offer('s', plot('P3'), { status: 'settled' });
        const coins = layer.offerMarkers([offer('a', plot('P1')), sold, sold], { focusCid: 's' });
        expect(coins.map(c => [c.asset.id, c.state, c.focused, c.offers.length])).toEqual([['P1', 'sell', false, 1], ['P3', 'settled', true, 1]]);
    });

    it('leaves out an asset without a usable map location', () => {
        const coins = layer.offerMarkers([offer('a', plot('P1', '')), offer('b', plot('P2', 'x,y,18')), offer('c', plot('P3', '91,10,18')), offer('d', plot('P4'))]);
        expect(coins.map(c => c.asset.id)).toEqual(['P4']);
    });
});

describe('minted parcels per network', () => {
    const kindOf = n => network.kind(n);

    it('reads only the chosen network, through that chain kind\'s reader', async () => {
        const calls = [];
        const readers = {
            solana: async n => { calls.push(['solana', n]); return ['A', 'B', null]; },
            evm: async n => { calls.push(['evm', n]); return ['X']; }
        };
        expect(await readMintedParcelIds('solana-devnet', { readers, kindOf })).toEqual({ status: 'read', ids: ['A', 'B'] });
        expect(await readMintedParcelIds('0x14a34', { readers, kindOf })).toEqual({ status: 'read', ids: ['X'] });
        expect(calls).toEqual([['solana', 'solana-devnet'], ['evm', '0x14a34']]);
    });

    it('lets one chain fail without touching another, and tells a network with no registry or no network', async () => {
        const readers = {
            solana: async () => { throw new Error('429 Too Many Requests'); },
            evm: async () => null
        };
        await expect(readMintedParcelIds('solana-devnet', { readers, kindOf })).rejects.toThrow('429');
        expect(await readMintedParcelIds('0x14a34', { readers, kindOf })).toEqual({ status: 'no-registry' });
        expect(await readMintedParcelIds('none', { readers, kindOf })).toEqual({ status: 'no-network' });
    });

    it('reads an EVM network\'s ParcelAnchor registry by its chain id, and finds none where none is listed', async () => {
        const asked = [];
        globalThis.ReadingNetwork = network;
        globalThis.EvmAgreementBridge = { mintedParcelIds: async (chainId, { onTotal }) => { asked.push(chainId); onTotal(1); return chainId === '84532' ? ['HR-1-2'] : null; } };
        try {
            const totals = [];
            expect(await readMintedParcelIds('0x14a34', { kindOf, onTotal: total => totals.push(total) })).toEqual({ status: 'read', ids: ['HR-1-2'] });
            expect(await readMintedParcelIds('0xaa36a7', { kindOf })).toEqual({ status: 'no-registry' });
            expect([asked, totals]).toEqual([['84532', '11155111'], [1]]);
        } finally {
            delete globalThis.EvmAgreementBridge;
            delete globalThis.ReadingNetwork;
        }
    });
});
