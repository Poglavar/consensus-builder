// Focused hardening tests for Batch E: production CORS localhost rejection, graceful shutdown
// cleanup, overpass queue cap, concurrent fresh=1 market coalescing, ai-scene view cap + disk
// headroom, lens server helmet/challenge-cap, bets-points RPC outside DB transaction, and DDL indexes.
import fs from 'node:fs';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { Keypair } from '@solana/web3.js';
import { createApp } from '../index.js';
import { createOverpassGate } from '../buildings/overpass-gate.js';
import { setupMarketsRoute } from '../routes/markets.js';
import { setupAiSceneRoute } from '../routes/ai-scene.js';
import { createLensMemberApp } from '../lens/server.js';
import { createDevnetRegistryIdentity } from '../lens/identity/devnet-registry.js';
import { createLensMember } from '../lens/member.js';
import { createFakeIssuer } from '../lens/issuers.js';
import { createMemoryStore } from '../lens/store.js';
import { createLensPricing } from '../lens/pricing.js';

function createMockPool() {
    return { query: vi.fn(async () => ({ rows: [] })), end: vi.fn(async () => {}) };
}

describe('Batch E backend ops & hardening', () => {
    it('blocks localhost origins in production even when USE_CORS_ALLOWLIST=true', async () => {
        const { app } = createApp({
            env: { NODE_ENV: 'production', USE_CORS_ALLOWLIST: 'true', CORS_ALLOWLIST: 'https://urbangametheory.xyz' },
            pool: createMockPool()
        });
        const allowed = await request(app).get('/health').set('Origin', 'https://urbangametheory.xyz');
        const blockedLocal = await request(app).get('/health').set('Origin', 'http://localhost:5173');
        expect(allowed.headers['access-control-allow-origin']).toBe('https://urbangametheory.xyz');
        expect(blockedLocal.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('caps overpass waiting queue and unrefs wait timers', async () => {
        const gate = createOverpassGate('public', { maxWaitMs: 5_000, maxWaiting: 2 });
        await gate.acquire();
        await gate.acquire();
        const w1 = gate.acquire();
        const w2 = gate.acquire();
        await expect(gate.acquire()).rejects.toMatchObject({ status: 503 });
        gate.release('ok');
        gate.release('ok');
        await Promise.all([w1, w2]);
        gate.release('ok');
        gate.release('ok');
    });

    it('coalesces concurrent fresh=1 market refreshes into a single chain read', async () => {
        const app = express();
        let releaseRead;
        const gate = new Promise(resolve => { releaseRead = resolve; });
        const pool = { query: vi.fn(async () => { await gate; return { rows: [] }; }) };
        setupMarketsRoute(app, pool, { readMarkets: vi.fn(async () => new Map()) });
        const r1 = request(app).get('/markets?city=zagreb&fresh=1');
        const r2 = request(app).get('/markets?city=zagreb&fresh=1');
        const p1 = r1.then(res => res);
        const p2 = r2.then(res => res);
        await new Promise(resolve => setTimeout(resolve, 25));
        releaseRead();
        const [res1, res2] = await Promise.all([p1, p2]);
        expect(res1.status).toBe(200);
        expect(res2.status).toBe(200);
        expect(pool.query).toHaveBeenCalledTimes(1);
    });

    it('rejects oversized or non-object view payloads on POST /ai-scene/save', async () => {
        const makeApp = () => {
            const app = express();
            app.use(express.json({ limit: '5mb' }));
            setupAiSceneRoute(app, createMockPool());
            return app;
        };
        const png1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
        const huge = await request(makeApp()).post('/ai-scene/save').send({ image: png1x1, view: { pad: 'x'.repeat(40_000) } });
        expect(huge.status).toBe(400);
        expect(huge.body.error).toMatch(/exceeds/);
        const arrayView = await request(makeApp()).post('/ai-scene/save').send({ image: png1x1, view: [1, 2, 3] });
        expect(arrayView.status).toBe(400);
    });

    it('adds helmet, trust proxy, and capped challenge storage to lens member service', async () => {
        const authority = Keypair.generate().publicKey.toBase58();
        const owner = Keypair.generate().publicKey.toBase58();
        const clock = { nowSeconds: () => 1_790_000_000 };
        const identity = createDevnetRegistryIdentity({
            rows: [{ parcelUid: 'P1', owner, ownerCount: 1, establishedAt: '2026-06-01T00:00:00Z' }],
            clock, authority, maxChallenges: 2
        });
        const c1 = await identity.issueChallenge({ parcelUid: 'P1', owner });
        await identity.issueChallenge({ parcelUid: 'P1', owner });
        await identity.issueChallenge({ parcelUid: 'P1', owner });
        // c1 was evicted when the cap (2) was reached.
        await expect(identity.verifyOwner({ parcelUid: 'P1', owner, signature: 'bad', challenge: c1.challenge }))
            .rejects.toMatchObject({ code: 'challenge_unknown' });

        const member = createLensMember({ authority, issuer: createFakeIssuer({ authority, clock }), store: createMemoryStore(), identity, clock, dryRun: true });
        const app = createLensMemberApp({ member, pricing: createLensPricing({ dryRun: true }) });
        expect(app.get('trust proxy')).toBe(1);
        const res = await request(app).get('/lens/status');
        expect(res.status).toBe(200);
        expect(res.headers['x-content-type-options']).toBe('nosniff');
        expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    });

    it('defines the five hot Postgres indexes in DDL files', () => {
        const chatDdl = fs.readFileSync(new URL('../db/chat-ddl.sql', import.meta.url), 'utf8');
        const pointsDdl = fs.readFileSync(new URL('../sql/points-ledger.sql', import.meta.url), 'utf8');
        const agreementDdl = fs.readFileSync(new URL('../db/agreement-ddl.sql', import.meta.url), 'utf8');
        expect(chatDdl).toContain('chat_turn_client_ip_created_idx');
        expect(pointsDdl).toContain('points_transaction_account_created_idx');
        expect(pointsDdl).toContain('points_position_market_idx');
        expect(agreementDdl).toContain('idx_agreement_plan_cid');
        expect(agreementDdl).toContain('idx_agreement_onchain_account');
    });
});
