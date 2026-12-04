// K5 regression tests (docs/streamline.md C4 / K5):
// no two operator wallets take opposite sides (YES vs NO) of one agreement market,
// and scheduled society/supporter runs stay silent on Telegram on normal completion.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { Keypair } from '@solana/web3.js';
import * as backer from '../agents/policies/backer.js';
import * as contrarian from '../agents/policies/contrarian.js';
import { societyHistory } from '../agents/policies/history.js';
import { selectSupportAction } from '../agents/supporter-picker.js';
import { assertNoOperatorOppositeSide, loadOperatorWallets, readOperatorOppositeCids } from '../agents/operator-positions.js';
import { execute } from '../agents/society-run.mjs';

const require = createRequire(import.meta.url);
const web3 = require('@solana/web3.js');
const marketClient = require('../../frontend/js/solana/lmsr-client.js');
marketClient.configure({ web3 });

const NOW = Date.parse('2026-10-22T12:00:00Z');
const BACKER_KEY = Keypair.generate();
const CONTRARIAN_KEY = Keypair.generate();
const EXTERNAL_SPONSOR = Keypair.generate().publicKey.toBase58();
const MARKET_PUBKEY = Keypair.generate().publicKey;

function positionAccountInfo(marketAddress, owner, side, amount = 25_000n) {
    const data = Buffer.alloc(8 + 32 + 32 + 1 + 8 + 1 + 1);
    Buffer.from(marketClient.ACCOUNT_DISCRIMINATORS.Position).copy(data, 0);
    marketAddress.toBuffer().copy(data, 8);
    owner.toBuffer().copy(data, 40);
    data.writeUInt8(side, 72);
    data.writeBigUInt64LE(amount, 73);
    data.writeUInt8(0, 81);
    data.writeUInt8(255, 82);
    return { owner: new web3.PublicKey(marketClient.constants.PROGRAM_ID), data };
}

function square(side) {
    const dLat = side / 110_540;
    const dLng = side / (111_320 * Math.cos((45.8 * Math.PI) / 180));
    return { type: 'Polygon', coordinates: [[[15.97, 45.8], [15.97 + dLng, 45.8], [15.97 + dLng, 45.8 + dLat], [15.97, 45.8 + dLat], [15.97, 45.8]]] };
}

function agreement(id) {
    return {
        cid: `cid-${id}`, name: `Agreement ${id}`, author: `author-${id}`, sponsor: EXTERNAL_SPONSOR, account: `account-${id}`,
        createdAt: '2026-10-21T12:00:00Z', deadline: '2026-11-01T00:00:00Z', chainStatus: 'active',
        designContents: [{ schema: 'design/v1', goal: 'buildings', geometry: { buildings: [{ type: 'Feature', geometry: square(20), properties: { floors: 8 } }] } }]
    };
}

describe('operator opposing-side guard (K5 / C4)', () => {
    it('loads configured operator wallets from personas.json', () => {
        const wallets = loadOperatorWallets();
        expect(wallets.length).toBeGreaterThanOrEqual(8);
        expect(new Set(wallets).size).toBe(wallets.length);
    });

    it('prevents backer from betting YES on a market where another operator wallet holds NO', () => {
        const a1 = agreement('opposed');
        const a2 = agreement('clear');
        const markets = {
            [a1.account]: { model: 'lmsr', b: 100_000_000n, qYes: 0n, qNo: 50_000_000n, resolved: false },
            [a2.account]: { model: 'lmsr', b: 100_000_000n, qYes: 0n, qNo: 0n, resolved: false }
        };
        const history = societyHistory({ chain: { operatorAgainstCids: [a1.cid] } });
        const decision = backer.decide({
            persona: { name: 'backer-01', role: 'backer', policy: { amountUsdc: '0.02' } },
            seed: '2026-10-22', now: NOW, wallet: BACKER_KEY.publicKey.toBase58(),
            agreements: [a1, a2], markets, history, budget: { actionsLeft: 4, usdcLeft: 0.05 }
        });
        expect(decision.action?.agreementCid).toBe(a2.cid);
        expect(decision.eligibleCids).toEqual([a2.cid]);

        const none = backer.decide({
            persona: { name: 'backer-01', role: 'backer', policy: { amountUsdc: '0.02' } },
            seed: '2026-10-22', now: NOW, wallet: BACKER_KEY.publicKey.toBase58(),
            agreements: [a1], markets, history, budget: { actionsLeft: 4, usdcLeft: 0.05 }
        });
        expect(none.action).toBeNull();
        expect(none.reason).toMatch(/opposite side of another operator wallet/);
    });

    it('prevents contrarian from betting NO on a market where another operator wallet holds YES', () => {
        const a1 = agreement('backed');
        const markets = { [a1.account]: { model: 'lmsr', b: 100_000_000n, qYes: 50_000_000n, qNo: 0n, resolved: false } };
        const history = societyHistory({ chain: { operatorForCids: [a1.cid] } });
        const decision = contrarian.decide({
            persona: { name: 'preservationist-01', role: 'contrarian', policy: { amountUsdc: '0.01' } },
            seed: '2026-10-22', now: NOW, wallet: CONTRARIAN_KEY.publicKey.toBase58(),
            agreements: [a1], markets, history, budget: { actionsLeft: 4, usdcLeft: 0.05 }
        });
        expect(decision.action).toBeNull();
        expect(decision.reason).toMatch(/opposite side of another operator wallet/);
    });

    it('prevents supporter from staking YES on a market where another operator wallet holds NO', () => {
        const a1 = agreement('opposed');
        const stakeOnly = { name: 'supporter-01', role: 'supporter', support: { actions: ['stake'], amountUsdc: '0.10' } };
        const blocked = selectSupportAction({
            day: '2026-10-22', persona: stakeOnly, agreements: [a1],
            wallet: BACKER_KEY.publicKey.toBase58(), operatorOpposedMarketCids: [a1.cid], now: NOW
        });
        expect(blocked.selected).toBeNull();

        const mixed = { name: 'supporter-01', role: 'supporter', support: { actions: ['stake', 'pledge'], amountUsdc: '0.10' } };
        const fallback = selectSupportAction({
            day: '2026-10-22', persona: mixed, agreements: [a1],
            wallet: BACKER_KEY.publicKey.toBase58(), operatorOpposedMarketCids: [a1.cid], now: NOW
        });
        expect(fallback.selected?.type).toBe('pledge');
    });

    it('reads on-chain opposite-side operator positions, skips zero-opposite-pool markets, and blocks execute()', async () => {
        const a1 = agreement('held-no');
        const a2 = agreement('empty-no');
        const [contrarianNoPda] = marketClient.getPositionPda(MARKET_PUBKEY, CONTRARIAN_KEY.publicKey, marketClient.constants.SIDE_NO);
        const accounts = new Map([[contrarianNoPda.toBase58(), positionAccountInfo(MARKET_PUBKEY, CONTRARIAN_KEY.publicKey, marketClient.constants.SIDE_NO, 10_000n)]]);
        const getMultipleAccountsInfo = vi.fn(async keys => keys.map(key => accounts.get(key.toBase58()) || null));
        const connection = { getMultipleAccountsInfo };

        const opposed = await readOperatorOppositeCids({
            connection,
            agreements: [a1, a2],
            markets: {
                [a1.account]: { qYes: 0n, qNo: 10_000n, resolved: false },
                [a2.account]: { qYes: 10_000n, qNo: 0n, resolved: false }
            },
            contexts: new Map([
                [a1.account, { address: MARKET_PUBKEY }],
                [a2.account, { address: Keypair.generate().publicKey }]
            ]),
            side: 'yes',
            selfWallet: BACKER_KEY.publicKey.toBase58(),
            operatorWallets: [BACKER_KEY.publicKey.toBase58(), CONTRARIAN_KEY.publicKey.toBase58()]
        });
        expect(opposed).toEqual([a1.cid]);
        // Only a1 (with qNo > 0) was queried, and only for the other operator wallet.
        expect(getMultipleAccountsInfo).toHaveBeenCalledTimes(1);
        expect(getMultipleAccountsInfo.mock.calls[0][0]).toHaveLength(1);

        await expect(assertNoOperatorOppositeSide({
            connection,
            marketAddress: MARKET_PUBKEY,
            side: 'yes',
            selfWallet: BACKER_KEY.publicKey.toBase58(),
            operatorWallets: [BACKER_KEY.publicKey.toBase58(), CONTRARIAN_KEY.publicKey.toBase58()]
        })).rejects.toMatchObject({ code: 'OPERATOR_OPPOSITE_SIDE' });

        const buyAgreementShares = vi.fn();
        await expect(execute({
            action: { type: 'stake', side: 'yes', amount: '0.02', usdc: 0.02, agreementCid: a1.cid, account: a1.account },
            connection,
            keypair: BACKER_KEY,
            caps: { maxActions: 4, maxUsdc: 0.05 },
            operatorWallets: [BACKER_KEY.publicKey.toBase58(), CONTRARIAN_KEY.publicKey.toBase58()],
            adapters: {
                readAgreementMarket: async () => ({ market: { qNo: 10_000n, resolved: false }, address: MARKET_PUBKEY, connection }),
                fundBotAction: vi.fn(),
                buyAgreementShares
            }
        })).rejects.toMatchObject({ code: 'OPERATOR_OPPOSITE_SIDE' });
        expect(buyAgreementShares).not.toHaveBeenCalled();
    });

    it('keeps scheduled society and supporter runs silent on Telegram on normal completion', () => {
        const society = fs.readFileSync(new URL('../agents/society-run.mjs', import.meta.url), 'utf8');
        const support = fs.readFileSync(new URL('../agents/support-run.mjs', import.meta.url), 'utf8');
        expect(society).not.toContain('sendTelegram');
        expect(support).not.toContain('sendTelegram');
    });
});
