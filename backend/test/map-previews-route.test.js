import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setupMapPreviewsRoute } from '../routes/map-previews.js';
import { createMapPreviewService } from '../thumbnails/map-preview.js';
import { createUploadRateLimiter, uploadDiskHasHeadroom } from '../utils/upload-guards.js';

const A = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq';
const B = 'bafkreid2zzzld3ix5ws24s3qn3ghwqsot7byya2sgrh4txbyjtwy2oabtq';
const ASSET = '/uploads/images/map-preview.png';
const ROOMY = () => ({ bavail: 1e9, bsize: 4096 });
const FULL = () => ({ bavail: 10, bsize: 4096 });

function app(service, options = {}) {
    const server = express();
    server.use(express.json());
    setupMapPreviewsRoute(server, {
        mapPreviewService: service,
        hasDiskHeadroom: () => uploadDiskHasHeadroom('/', { statfs: ROOMY }),
        ...options
    });
    return server;
}

afterEach(() => {
    vi.unstubAllEnvs();
});

describe('map preview routes', () => {
    it('prepares an ordered CID set and returns a pinned public image URL and dimensions', async () => {
        vi.stubEnv('PUBLIC_API_BASE_URL', 'https://api.example/');
        const prepare = vi.fn(async cids => ({ imagePath: ASSET, width: 1200, height: 630, cids }));
        const response = await request(app({ prepare })).post('/map-previews').send({ cids: [A, B] });

        expect(response.status).toBe(200);
        expect(response.body).toEqual({ imageUrl: `https://api.example${ASSET}`, width: 1200, height: 630 });
        expect(prepare).toHaveBeenCalledWith([A, B], { store: true });
    });

    it('returns a relative asset path when the public API base is not pinned', async () => {
        vi.stubEnv('PUBLIC_API_BASE_URL', '');
        const prepare = vi.fn(async () => ({ imagePath: ASSET, width: 1200, height: 630 }));
        const response = await request(app({ prepare })).post('/map-previews').send({ cids: [A] });

        expect(response.status).toBe(200);
        expect(response.body).toEqual({ imageUrl: ASSET, width: 1200, height: 630 });
    });

    it('redirects image GETs to the prepared asset with a public cache policy', async () => {
        vi.stubEnv('PUBLIC_API_BASE_URL', 'https://api.example');
        const prepare = vi.fn(async () => ({ imagePath: ASSET, width: 1200, height: 630 }));
        const response = await request(app({ prepare })).get(`/map-previews/${A},${B}/image.png`);

        expect(response.status).toBe(302);
        expect(response.headers.location).toBe(`https://api.example${ASSET}`);
        expect(response.headers['cache-control']).toBe('public, max-age=3600');
        expect(prepare).toHaveBeenCalledWith([A, B], { store: true });
    });

    it('returns retryable rendering failures without caching them', async () => {
        const prepare = vi.fn().mockRejectedValue(Object.assign(new Error('busy'), { status: 503 }));
        const response = await request(app({ prepare })).get(`/map-previews/${A}/image.png`);

        expect(response.status).toBe(503);
        expect(response.headers['retry-after']).toBe('15');
        expect(response.headers['cache-control']).toBe('no-store');
    });

    it('preserves missing-design 404 errors and disables caching', async () => {
        const prepare = vi.fn().mockRejectedValue(Object.assign(new Error('A shared design was not found.'), { status: 404 }));
        const response = await request(app({ prepare })).post('/map-previews').send({ cids: [A] });

        expect(response.status).toBe(404);
        expect(response.body.error).toBe('A shared design was not found.');
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.headers['retry-after']).toBeUndefined();
    });

    it('rejects malformed CIDs before loading or rendering any design', async () => {
        const load = vi.fn();
        const render = vi.fn();
        const service = createMapPreviewService({
            pool: {}, cacheDir: '/tmp/map-preview-invalid-cid-test', load, render
        });
        const response = await request(app(service)).post('/map-previews').send({ cids: [A, 'bad'] });

        expect(response.status).toBe(400);
        expect(response.headers['cache-control']).toBe('no-store');
        expect(load).not.toHaveBeenCalled();
        expect(render).not.toHaveBeenCalled();
    });

    it('enforces per-IP rate limiting across POST and GET without caching 429 responses', async () => {
        const prepare = vi.fn(async () => ({ imagePath: ASSET, width: 1200, height: 630 }));
        const server = app({ prepare }, { previewRateLimiter: createUploadRateLimiter({ limit: 1 }) });

        const first = await request(server).get(`/map-previews/${A}/image.png`);
        expect(first.status).toBe(302);

        const second = await request(server).get(`/map-previews/${B}/image.png`);
        expect(second.status).toBe(429);
        expect(second.headers['cache-control']).toBe('no-store');
        expect(second.body.code).toBe('upload-rate-limited');

        const third = await request(server).post('/map-previews').send({ cids: [A] });
        expect(third.status).toBe(429);
        expect(third.headers['cache-control']).toBe('no-store');
        expect(prepare).toHaveBeenCalledOnce();
    });

    it('below the upload disk floor serves previews rendered for the request and stores nothing', async () => {
        vi.stubEnv('PUBLIC_API_BASE_URL', 'https://api.example');
        const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
        const prepare = vi.fn(async (cids, { store }) => (store ? { imagePath: ASSET, width: 1200, height: 630 }
            : { buffer: png, cids, width: 1200, height: 630 }));
        const server = app({ prepare }, {
            hasDiskHeadroom: () => uploadDiskHasHeadroom('/', { statfs: FULL, minFreeBytes: 1024 ** 3 })
        });

        // The image itself, not a link to a stored file.
        const getRes = await request(server).get(`/map-previews/${A},${B}/image.png`).buffer(true).parse((res, done) => {
            const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('end', () => done(null, Buffer.concat(chunks)));
        });
        expect(getRes.status).toBe(200);
        expect(getRes.headers['content-type']).toMatch(/^image\/png/);
        expect(Buffer.compare(getRes.body, png)).toBe(0);
        expect(prepare).toHaveBeenLastCalledWith([A, B], { store: false });

        // A page asking for its preview is given the lazy image route, which renders on request.
        const postRes = await request(server).post('/map-previews').send({ cids: [A, B] });
        expect(postRes.status).toBe(200);
        expect(postRes.body).toEqual({ imageUrl: `https://api.example/map-previews/${A},${B}/image.png`, width: 1200, height: 630 });
        expect(prepare).toHaveBeenLastCalledWith([A, B], { store: false });
    });

    it('treats an unreadable disk as one below the floor', () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        expect(uploadDiskHasHeadroom('/', { statfs: () => { throw Object.assign(new Error('EIO'), { code: 'EIO' }); } })).toBe(false);
        expect(uploadDiskHasHeadroom('/', { statfs: ROOMY, minFreeBytes: 1024 ** 3 })).toBe(true);
        expect(uploadDiskHasHeadroom('/', { statfs: FULL, minFreeBytes: 1024 ** 3 })).toBe(false);
    });
});
