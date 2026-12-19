// Named snapshots survive a new client/server instance and never acquire agreement terms or unpublished members.
import { createRequire } from 'node:module';
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { canonicalBytes, cidOf } from '../cid.js';
import { setupPlansRoute } from '../routes/plans.js';
import { readSource } from './helpers/read-source.js';
const require = createRequire(import.meta.url);
const PlanRecord = require('../../frontend/js/plan-record.js');
const NamedPlans = require('../../frontend/js/named-plans.js');
const MapShare = require('../../frontend/js/map-share.js');
const Cid = require('../../frontend/js/cid.js');
const a = cidOf(Buffer.from('design a')), b = cidOf(Buffer.from('design b'));
const view = { at: '52.47935,-1.87943,18', city: 'birmingham', language: 'en', mode: 'model',
    camera: { targetLat: 52.47935, targetLng: -1.87943, headingDeg: 80, pitchRad: -0.6, range: 200 },
    settings: { existing: 'ghost', proposed: 'solid' } };
const content = PlanRecord.create('Digbeth Green Quarter', [a, b], view);
const cid = cidOf(canonicalBytes(content));

function server({ records = new Map(), designs = [a, b], failInsert = false, publishedAt = null } = {}) {
    const pool = { query: vi.fn(async (sql, params) => {
        if (sql.includes('FROM consensus.plan') && sql.includes("content->'designCids'")) {
            const matching = [...records.values()].filter(row => row.content.designCids.includes(params[0])).sort((x, y) => x.cid.localeCompare(y.cid));
            return { rows: matching.slice(params[2], params[2] + params[1]).map(row => ({ cid: row.cid, title: row.content.title, design_count: row.content.designCids.length, publishedAt: row.publishedAt })) };
        }
        if (sql.includes("content->'view'->>'city'")) {
            const matching = [...records.values()].filter(row => !params[0] || row.content.view.city === params[0]);
            if (sql.includes('ORDER BY created_at DESC, cid')) matching.sort((a, b) =>
                (Date.parse(b.publishedAt) - Date.parse(a.publishedAt)) || a.cid.localeCompare(b.cid));
            else matching.sort((a, b) => a.cid.localeCompare(b.cid));
            return { rows: matching.slice(params[2], params[2] + params[1]) };
        }
        if (sql.startsWith('SELECT cid, content')) return { rows: records.has(params[0]) ? [records.get(params[0])] : [] };
        if (sql.startsWith('SELECT cid FROM consensus.design')) return { rows: designs.map(cid => ({ cid })) };
        if (sql.startsWith('INSERT INTO consensus.plan')) { if (failInsert) throw new Error('database unavailable'); records.set(params[0], { cid: params[0], content: JSON.parse(params[1]), ...(publishedAt ? { publishedAt } : {}) }); return { rows: [] }; }
        throw new Error(`Unexpected query: ${sql}`);
    }) };
    const app = express(); app.use(express.json());
    setupPlansRoute(app, { pool, uploadRateLimiter: (_req, _res, next) => next() });
    const inserts = () => pool.query.mock.calls.filter(([sql]) => sql.startsWith('INSERT INTO consensus.plan'));
    return { app, records, pool, inserts };
}

describe('named plan records and API', () => {
    it('addresses the exact title, selected versions and view, excluding the backend override', () => {
        expect(PlanRecord.create(' Digbeth Green Quarter ', [b, a, b], { ...view, backend: 'https://api.example' })).toEqual(content);
        for (const changed of [PlanRecord.create('Another name', [a, b], view), PlanRecord.create(content.title, [a], view),
            PlanRecord.create(content.title, [a, b], { ...view, at: '52,-1,17' })]) expect(cidOf(canonicalBytes(changed))).not.toBe(cid);
        expect(content).not.toHaveProperty('rule');
    });
    it('saves arrival rotation in the snapshot and restores it unless the link explicitly opts out', () => {
        const rotating = PlanRecord.create(content.title, [a,b], { ...view, rotate: true });
        expect(rotating.view.rotate).toBe(true);
        expect(cidOf(canonicalBytes(rotating))).not.toBe(cid);
        expect(new URL(NamedPlans.restoreUrl(`https://app.example/plans/${cid}`, rotating.view, MapShare)).searchParams.get('rotate')).toBe('1');
        expect(new URL(NamedPlans.restoreUrl(`https://app.example/plans/${cid}?rotate=0`, rotating.view, MapShare)).searchParams.get('rotate')).toBe('0');
        expect(PlanRecord.validate({ ...rotating, view: { ...rotating.view, rotate: 'yes' } })).toBe('Invalid saved camera rotation.');
    });
    it.each([
        { ...content, title: ' ' }, { ...content, title: 'x'.repeat(161) }, { ...content, designCids: [] },
        { ...content, designCids: [a, a] }, { ...content, rule: {} },
        { ...content, view: { ...content.view, backend: 'https://api.example' } },
        { ...content, view: { ...content.view, at: '90,0,18' } },
        { ...content, view: { ...content.view, camera: { ...view.camera, range: -1 } } },
        { ...content, view: { ...content.view, settings: { backend: 'https://api.example' } } }
    ])('refuses malformed or extra data before touching the database', async bad => {
        const { app, pool } = server();
        expect((await request(app).post('/plans').send({ content: bad })).status).toBe(400);
        expect(pool.query).not.toHaveBeenCalled();
    });
    it('indexes canonical content under its CID, reads it after restart and makes repeated saves idempotent', async () => {
        const { app, records, inserts } = server();
        const first = await request(app).post('/plans').send({ content });
        expect(first.status).toBe(201); expect(first.body).toEqual({ cid, content });
        expect(inserts().map(([, params]) => params)).toEqual([[cid, JSON.stringify(content)]]);
        expect((await request(app).post('/plans').send({ content })).status).toBe(200);
        expect(inserts()).toHaveLength(1);
        expect((await request(server({ records }).app).get(`/plans/${cid}`)).body).toEqual(first.body);
    });
    it('keeps the first publication timestamp through duplicate saves and both plan listings', async () => {
        const publishedAt = '2026-11-17T09:10:11.000Z';
        const { app } = server({ publishedAt });
        const first = await request(app).post('/plans').send({ content });
        expect(first.status).toBe(201); expect(first.body.publishedAt).toBe(publishedAt);
        const repeated = await request(app).post('/plans').send({ content });
        expect(repeated.status).toBe(200); expect(repeated.body.publishedAt).toBe(publishedAt);
        expect((await request(app).get('/plans')).body.plans[0]).toMatchObject({ cid, publishedAt });
        expect((await request(app).get(`/plans?design=${a}`)).body.plans[0]).toMatchObject({ cid, publishedAt });
    });
    it('refuses missing designs and database failures without persisting a plan', async () => {
        const missing = server({ designs: [a] });
        const response = await request(missing.app).post('/plans').send({ content });
        expect(response.status).toBe(409); expect(response.body.missing).toEqual([b]);
        expect(missing.inserts()).toHaveLength(0); expect(missing.records.size).toBe(0);
        const broken = server({ failInsert: true });
        expect((await request(broken.app).post('/plans').send({ content })).status).toBe(503);
        expect(broken.records.size).toBe(0);
    });
    it('distinguishes invalid and missing links', async () => {
        const { app } = server();
        expect((await request(app).get('/plans/invalid')).status).toBe(400);
        expect((await request(app).get(`/plans/${cid}`)).status).toBe(404);
    });
    it('lists exact design membership with compact summaries and bounded pagination', async () => {
        const other = PlanRecord.create('Other design', [b], view);
        const third = PlanRecord.create('Third member', [a], view);
        const records = new Map([content, other, third].map(item => {
            const id = cidOf(canonicalBytes(item)); return [id, { cid: id, content: item }];
        }));
        const { app, pool } = server({ records });
        const first = await request(app).get(`/plans?design=${a}&limit=1&offset=0`);
        expect(first.status).toBe(200);
        expect(first.body).toEqual({ plans: [{ cid: [...records.values()].filter(row => row.content.designCids.includes(a)).map(row => row.cid).sort()[0], title: expect.any(String), designCount: expect.any(Number) }], count: 1, hasMore: true, nextOffset: 1 });
        expect(pool.query.mock.calls[0][0]).toMatch(/content->'designCids' @> jsonb_build_array\(\$1::text\)/);
        expect(pool.query.mock.calls[0][1]).toEqual([a, 2, 0]);
        const second = await request(app).get(`/plans?design=${a}&limit=1&offset=1`);
        expect(second.body).toMatchObject({ count: 1, hasMore: false, nextOffset: null });
        expect(second.body.plans[0].cid).not.toBe(first.body.plans[0].cid);
        expect((await request(app).get(`/plans?design=${b}&limit=20`)).body.count).toBe(2);
        expect((await request(app).get(`/plans?design=${cidOf(Buffer.from('no match'))}`)).body).toEqual({ plans: [], count: 0, hasMore: false, nextOffset: null });
    });
    it('browses published plans newest first across bounded pages and still filters by city', async () => {
        const other = PlanRecord.create('Another city', [b], { ...view, city: 'london' });
        const records = new Map([content, other].map(content => [Cid.cidOfObject(content), { cid: Cid.cidOfObject(content), content }]));
        const [older, newer] = [...records.keys()].sort().map(key => records.get(key));
        older.publishedAt = '2026-11-16T09:10:11.000Z';
        newer.publishedAt = '2026-11-17T09:10:11.000Z';
        const { app } = server({ records });
        const first = await request(app).get('/plans?limit=1');
        expect(first.status).toBe(200); expect(first.body).toMatchObject({ count: 1, hasMore: true, nextOffset: 1 });
        expect(first.body.plans[0].cid).toBe(newer.cid);
        const second = await request(app).get('/plans?limit=1&offset=1');
        expect(second.body).toMatchObject({ count: 1, hasMore: false });
        expect(second.body.plans[0].cid).toBe(older.cid);
        const filtered = await request(app).get('/plans?city=birmingham');
        expect(filtered.body.plans).toEqual([{ ...records.get(cid), title: content.title, designCount: 2 }]);
    });
    it('rejects malformed design and pagination before querying', async () => {
        const { app, pool } = server();
        for (const query of ['?design=bad', '?city[]=bad', `?design=${a}&limit=0`, `?design=${a}&limit=51`, `?design=${a}&limit=1.5`, `?design=${a}&offset=-1`, `?design=${a}&offset=1000001`]) {
            expect((await request(app).get(`/plans${query}`)).status).toBe(400);
        }
        expect(pool.query).not.toHaveBeenCalled();
    });
});

describe('named plan browser transport', () => {
    it('lists only canonical plan rows when an imported receipt shares the CID, in either storage order', () => {
        const snapshot = { cid, content, designs: [{ cid: a, content: { schema: 'design/v1' } }], memberIds: ['member-a'] };
        const receipt = { cid, content, memberIds: ['member-a'] };
        for (const entries of [
            [[`plan:${cid}`, snapshot], [`ugt-imported-plan:${cid}`, receipt]],
            [[`ugt-imported-plan:${cid}`, receipt], [`plan:${cid}`, snapshot]]
        ]) {
            const storage = new Map(entries.map(([key, row]) => [key, JSON.stringify(row)]));
            const api = NamedPlans.browser({ location: new URL('https://app.example/'), PlanRecord, Cid,
                console: { warn: vi.fn() }, PersistentStorage: {
                    getItem: key => storage.get(key) ?? null,
                    forEach: callback => storage.forEach((value, key) => callback(value, key))
                } });
            expect(api.list({ storedOnly: true })).toEqual([snapshot]);
        }
    });
    it('hydrates a bare link once, preserving explicit transport/view overrides', () => {
        const href = `https://app.example/plans/${cid}?backend=https%3A%2F%2Fapi.example`;
        const restored = NamedPlans.restoreUrl(href, view, MapShare);
        expect(new URL(restored).searchParams.get('city')).toBe('birmingham');
        expect(new URL(restored).searchParams.has('3d')).toBe(true);
        expect(new URL(restored).searchParams.get('backend')).toBe('https://api.example');
        expect(NamedPlans.restoreUrl(restored, view, MapShare)).toBe(restored);
        const explicit = NamedPlans.restoreUrl(href + '&at=51,0,16&photo', view, MapShare);
        expect(new URL(explicit).searchParams.get('at')).toBe('51,0,16');
        expect(new URL(explicit).searchParams.has('3d')).toBe(false);
    });
    it('restores an /agreements arrival at its plan view once, explicit settings winning', () => {
        const location = new URL(`https://app.example/agreements/${cid}?existing=ghost`);
        location.replace = vi.fn();
        const api = NamedPlans.browser({ location, PlanRecord, Cid, MapShare });
        const saved = { ...view, settings: { existing: 'solid', existingScope: 'surviving' } };
        expect(api.restoreArrival(saved, `/agreements/${cid}`)).toBe(true);
        const restored = new URL(location.replace.mock.calls[0][0]);
        expect(restored.pathname).toBe(`/agreements/${cid}`);
        expect(restored.searchParams.get('existing')).toBe('ghost');
        expect(restored.searchParams.get('existingScope')).toBe('surviving');
        const settled = new URL(restored.href);
        settled.replace = vi.fn();
        expect(NamedPlans.browser({ location: settled, PlanRecord, Cid, MapShare }).restoreArrival(saved, `/agreements/${cid}`)).toBe(false);
        expect(settled.replace).not.toHaveBeenCalled();
    });
    it('leaves the page alone when an agreement is opened from inside the app, not from its link', () => {
        const saved = { ...view, settings: { existing: 'solid' } };
        for (const href of ['https://app.example/?city=zagreb', 'https://app.example/agreements/bafyother']) {
            const location = new URL(href);
            location.replace = vi.fn();
            expect(NamedPlans.browser({ location, PlanRecord, Cid, MapShare }).restoreArrival(saved, `/agreements/${cid}`)).toBe(false);
            expect(location.replace).not.toHaveBeenCalled();
        }
    });
    const client = fetch => NamedPlans.browser({ location: new URL('https://app.example/?backend=https%3A%2F%2Fapi.example'),
        PlanRecord, Cid, MapShare, fetch, PersistentStorage: { setItem: vi.fn(), forEach() {} }, resolveBackendBaseUrl: () => 'https://api.example', resolveFrontendBaseUrl: () => 'https://app.example' });
    // Saving publishes to our server and reads it back from there, whatever the page reads from
    // (the client window has no ReadSource: the read-back must not consult it).
    it('verifies a GET of the durable record before reporting a saved link', async () => {
        const fetch = vi.fn(async () => Response.json({ cid, content }));
        const api = client(fetch);
        expect((await api.save(content)).link).toBe(`https://app.example/plans/${cid}?backend=https%3A%2F%2Fapi.example`);
        expect(fetch.mock.calls.map(([, options]) => options.method)).toEqual(['POST', 'GET']);
        expect(api.current).toEqual({ cid, content, readFrom: 'server' });
    });
    it('does not claim success when read-back fails or content differs from the CID', async () => {
        const api = client(vi.fn().mockResolvedValueOnce(Response.json({ cid, content })).mockResolvedValueOnce(Response.json({ error: 'Not found' }, { status: 404 })));
        await expect(api.save(content)).rejects.toThrow('Not found'); expect(api.current).toBeNull();
        const altered = client(async () => Response.json({ cid, content: { ...content, title: 'Changed' } }));
        await expect(altered.save(content)).rejects.toThrow('does not match');
    });
    it('opens the converted plan on a direct link and keeps explicit CID reads exact', async () => {
        const win = arrival();
        const converted = PlanRecord.create(content.title, [a], view);
        const next = Cid.cidOfObject(converted);
        win.compactPlanArrival.record.convertedCid = next;
        win.fetch = vi.fn(async () => Response.json({ cid: next, content: converted }));
        const api = NamedPlans.browser(win);
        await api.open();
        expect(win.handleSharedDesignRoute).toHaveBeenCalledWith([a], expect.anything());
        expect((await api.fetchPlan(cid)).content).toEqual(content);
        expect(win.showEphemeralMessage).toHaveBeenCalledWith(expect.stringContaining(cid.slice(-8)), 6000, 'success');
    });
    it('restores a compact arrival in place and reuses its verified record in the app', async () => {
        const location = new URL(`https://app.example/plans/${cid}`);
        const history = { state: {}, replaceState: vi.fn() };
        const win = { location, history, PlanRecord, Cid, MapShare, ReadSource: readSource('server'), fetch: vi.fn(async () => Response.json({ cid, content })) };
        const api = NamedPlans.browser(win);
        expect(win.fetch).not.toHaveBeenCalled();
        win.resolveBackendBaseUrl = () => 'https://api.example';
        win.compactPlanArrival = await api.resolveEntry();
        expect(history.replaceState).toHaveBeenCalledWith(history.state, '', expect.stringContaining('city=birmingham'));
        expect(await NamedPlans.browser(win).fetchPlan(cid)).toEqual({ cid, content, readFrom: 'server' });
        expect(win.fetch).toHaveBeenCalledTimes(1);
        win.resolveBackendBaseUrl = () => 'https://second.example';
        await NamedPlans.browser(win).fetchPlan(cid);
        expect(win.fetch).toHaveBeenCalledTimes(2);
    });
    // A /plans/<cid> link draws the plan and opens its panel, as See plan does, on the Map only and
    // never over what the inspector already shows.
    function arrival({ open = false, three = false } = {}) {
        const record = { cid, content, readFrom: 'server' };
        const win = { location: new URL(`https://app.example/plans/${cid}`), PlanRecord, Cid, MapShare, ReadSource: readSource('server'),
            resolveBackendBaseUrl: () => 'https://api.example', compactPlanArrival: { record, base: 'https://api.example', source: 'server' },
            PersistentStorage: { getItem: () => null, setItem: vi.fn(), forEach() {} },
            document: { title: '', body: { classList: { contains: name => three && name === 'three-mode-active' } } },
            getProposalI18nHelper: () => (_key, fallback) => fallback, showEphemeralMessage: vi.fn(),
            handleSharedDesignRoute: vi.fn(async () => ({ blocked: false, failed: [] })),
            PlanWorkspace: { resolve: vi.fn(async row => ({ ...row, memberIds: ['local-a', 'local-b'] })) },
            PlanComposition: { localRecords: vi.fn(() => [{ proposalId: 'local-a' }, { proposalId: 'local-b' }]) },
            DesignSync: { apiBase: () => 'https://api.example' },
            ClickStack: { isOpen: vi.fn(() => open), showPlan: vi.fn(async () => {}) }, console: { warn: vi.fn() } };
        return win;
    }
    it('opens a linked plan\'s panel once its designs are drawn', async () => {
        const win = arrival();
        await NamedPlans.browser(win).open();
        expect(win.handleSharedDesignRoute).toHaveBeenCalledWith(content.designCids, { frame: false, openDetails: false });
        expect(win.PlanWorkspace.resolve).toHaveBeenCalledWith(expect.objectContaining({ cid, published: true }));
        expect(win.ClickStack.showPlan).toHaveBeenCalledWith(expect.objectContaining({ cid, memberIds: ['local-a', 'local-b'] }),
            { designs: [{ proposalId: 'local-a' }, { proposalId: 'local-b' }], draft: false, frame: false });
        expect(win.handleSharedDesignRoute.mock.invocationCallOrder[0]).toBeLessThan(win.ClickStack.showPlan.mock.invocationCallOrder[0]);
    });
    it('leaves an inspector that already shows something, and the model and photo views, as they are', async () => {
        for (const options of [{ open: true }, { three: true }]) {
            const win = arrival(options);
            await NamedPlans.browser(win).open();
            expect(win.handleSharedDesignRoute).toHaveBeenCalled();
            expect(win.ClickStack.showPlan).not.toHaveBeenCalled();
        }
    });
});
