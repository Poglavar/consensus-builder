// GET /parcels/:parcelUid/history: the permanent per-parcel log (backend/oracle/parcel-history.js).
// Read-only and uncached (no-store): a new attestation or execution must show on the next read.

import { Connection, PublicKey } from '@solana/web3.js';
import { ethers } from 'ethers';
import { loadParcelHistory, parcelAnchorAccountMatches, validParcelUid } from '../oracle/parcel-history.js';
import { DEVNET_GENESIS_HASH } from '../agreements/onchain.js';
import { EvmAgreement } from '../agreements/onchain-evm.js';

// A missing account is false; a failed or invalid observation throws and becomes unknown.
export function createAnchorReader({ connection = null } = {}) {
    return async (address, parcelUid) => {
        connection ??= new Connection(process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com', 'confirmed');
        if (await connection.getGenesisHash() !== DEVNET_GENESIS_HASH) throw new Error('Parcel anchor reads require Solana devnet.');
        const info = await connection.getAccountInfo(new PublicKey(address), 'confirmed');
        if (info === null) return false;
        if (!parcelAnchorAccountMatches(info, parcelUid)) throw new Error('Parcel anchor account does not match its program, type or parcel identity.');
        return true;
    };
}

// Whether an EVM chain's ParcelAnchor registry holds the parcel, read over EVM_RPC_URL_<chainId>, else
// the chain's public RPC; a failed read throws and becomes unknown.
export function createEvmAnchorReader({ env = process.env } = {}) {
    const providers = new Map();
    return async ({ chainId, registry }, parcelUid) => {
        if (!providers.has(chainId)) {
            const url = env[`EVM_RPC_URL_${chainId}`] || EvmAgreement.CHAINS[chainId]?.rpc;
            if (!url) throw new Error(`No RPC is configured for EVM chain ${chainId}.`);
            providers.set(chainId, new ethers.JsonRpcProvider(url, Number(chainId), { staticNetwork: true }));
        }
        const [missing] = await new ethers.Contract(registry, EvmAgreement.PARCEL_ANCHOR_ABI, providers.get(chainId)).missing([parcelUid]);
        return !missing;
    };
}

export function setupParcelHistoryRoute(app, pool, { readAnchorAccount = createAnchorReader(), readEvmAnchor = createEvmAnchorReader(), anchorRegistries } = {}) {
    app.get('/parcels/:parcelUid/history', async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const parcelUid = validParcelUid(req.params.parcelUid);
        if (!parcelUid) return res.status(400).json({ error: 'parcelUid must be 1-128 printable characters' });
        try {
            return res.json(await loadParcelHistory(pool, parcelUid, { readAnchorAccount, readEvmAnchor, ...(anchorRegistries ? { anchorRegistries } : {}) }));
        } catch (error) {
            console.error(`[${new Date().toISOString()}] GET /parcels/${parcelUid}/history failed`, error);
            return res.status(500).json({ error: 'Failed to read parcel history' });
        }
    });
}
