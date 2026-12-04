// Guard enforcing the operator invariant (docs/streamline.md C4 / K5):
// no two operator wallets take opposite sides (YES vs NO) of the same agreement market.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { PublicKey } from '@solana/web3.js';
import { accountsPerRequest, getMultipleAccountsBatched } from '../solana/account-batching.js';
import { atomic } from './policies/common.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const web3 = require('@solana/web3.js');
const marketClient = require('../../frontend/js/solana/lmsr-client.js');
marketClient.configure({ web3 });
const { SIDE_NO, SIDE_YES } = marketClient.constants;

export function loadOperatorWallets(file = path.join(__dirname, 'personas.json')) {
    const config = JSON.parse(fs.readFileSync(file, 'utf8'));
    const wallets = (config.personas || [])
        .map(persona => persona?.wallet)
        .filter(wallet => typeof wallet === 'string' && wallet.length >= 32);
    return Array.from(new Set(wallets));
}

function oppositeSideOf(side) {
    const normalized = String(side || '').toLowerCase();
    if (normalized === 'yes') return SIDE_NO;
    if (normalized === 'no') return SIDE_YES;
    throw new Error(`Expected market side "yes" or "no", got ${JSON.stringify(side)}`);
}

function otherWalletsOf(operatorWallets, selfWallet) {
    return Array.from(new Set((operatorWallets || []).filter(wallet => typeof wallet === 'string' && wallet && wallet !== selfWallet)));
}

/**
 * Return agreement CIDs where another configured operator wallet holds a non-zero position on the
 * opposite side of `side` ('yes' or 'no'). Markets whose opposite pool has zero shares are skipped
 * without RPC reads.
 */
export async function readOperatorOppositeCids({
    connection, agreements = [], markets = {}, contexts = new Map(),
    side, selfWallet = null, operatorWallets = [], env = process.env
} = {}) {
    const others = otherWalletsOf(operatorWallets, selfWallet);
    if (!others.length || !agreements.length) return [];
    const oppositeSide = oppositeSideOf(side);
    const activeTargets = [];
    for (const agreement of agreements) {
        const market = markets?.[agreement.account];
        const context = contexts?.get?.(agreement.account);
        if (!market || market.resolved || !context?.address) continue;
        const oppositePool = oppositeSide === SIDE_NO ? atomic(market.qNo) : atomic(market.qYes);
        if (oppositePool !== null && oppositePool <= 0n) continue;
        activeTargets.push({ agreement, address: context.address });
    }
    if (!activeTargets.length) return [];
    const owners = others.map(wallet => ({ wallet, pubkey: new PublicKey(wallet) }));
    const lookups = [];
    for (const target of activeTargets) {
        for (const owner of owners) {
            lookups.push({
                cid: target.agreement.cid,
                address: target.address,
                owner: owner.pubkey,
                pda: marketClient.getPositionPda(target.address, owner.pubkey, oppositeSide)[0]
            });
        }
    }
    const infos = await getMultipleAccountsBatched(connection, lookups.map(item => item.pda), { batchSize: accountsPerRequest(env) });
    const opposed = new Set();
    lookups.forEach((item, index) => {
        const position = marketClient.readPositionAccount(infos[index], item.address, item.owner, oppositeSide);
        if (position && BigInt(position.amount || 0) > 0n) opposed.add(item.cid);
    });
    return Array.from(opposed);
}

/**
 * Execution-time check right before signing a market stake: refuse if another operator wallet
 * already holds a non-zero position on the opposite side of `marketAddress`.
 */
export async function assertNoOperatorOppositeSide({
    connection, marketAddress, side, selfWallet = null, operatorWallets = [], env = process.env
} = {}) {
    const others = otherWalletsOf(operatorWallets, selfWallet);
    if (!others.length || !marketAddress) return;
    const oppositeSide = oppositeSideOf(side);
    const address = typeof marketAddress === 'string' ? new PublicKey(marketAddress) : marketAddress;
    const owners = others.map(wallet => ({ wallet, pubkey: new PublicKey(wallet) }));
    const pdas = owners.map(owner => marketClient.getPositionPda(address, owner.pubkey, oppositeSide)[0]);
    const infos = await getMultipleAccountsBatched(connection, pdas, { batchSize: accountsPerRequest(env) });
    for (let index = 0; index < owners.length; index += 1) {
        const position = marketClient.readPositionAccount(infos[index], address, owners[index].pubkey, oppositeSide);
        if (position && BigInt(position.amount || 0) > 0n) {
            const marketStr = address.toBase58();
            throw Object.assign(
                new Error(`Operator wallet ${owners[index].wallet} already holds the opposite side of market ${marketStr}; refusing to take opposite sides.`),
                { code: 'OPERATOR_OPPOSITE_SIDE', conflictingWallet: owners[index].wallet, market: marketStr }
            );
        }
    }
}
