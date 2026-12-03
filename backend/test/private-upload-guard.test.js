import express from 'express';
import request from 'supertest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, describe, expect, it } from 'vitest';
import { privateUploadGuard, PUBLIC_UPLOAD_DIRS } from '../utils/private-upload-guard.js';

describe('private uploads are never public static files', () => {
    const directory = mkdtempSync(join(tmpdir(), 'private-upload-test-'));
    mkdirSync(join(directory, 'mcp-drafts', 'shared-plans'), { recursive: true });
    mkdirSync(join(directory, 'mcp-local-review'), { recursive: true });
    mkdirSync(join(directory, 'bogota-agreement-demo'), { recursive: true });
    mkdirSync(join(directory, 'models'), { recursive: true });
    mkdirSync(join(directory, 'images'), { recursive: true });
    mkdirSync(join(directory, 'metadata'), { recursive: true });
    writeFileSync(join(directory, 'mcp-drafts', 'shared-plans', 'session.json'), '{"ownerToken":"private-test-value"}');
    writeFileSync(join(directory, 'mcp-local-review', 'draft.json'), '{"secret":"review-secret"}');
    writeFileSync(join(directory, 'bogota-agreement-demo', 'demo.json'), '{"secret":"demo-secret"}');
    writeFileSync(join(directory, 'root-secret.json'), '{"secret":"root-secret"}');
    writeFileSync(join(directory, 'models', 'public-model.glb'), 'public-model');
    writeFileSync(join(directory, 'images', 'public-image.png'), 'public-image');
    writeFileSync(join(directory, 'metadata', 'public-meta.json'), '{"ok":true}');
    const app = express();
    app.use('/uploads', privateUploadGuard);
    for (const dir of PUBLIC_UPLOAD_DIRS) {
        app.use(`/uploads/${dir}`, express.static(join(directory, dir)));
    }
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    it.each([
        '/uploads/MCP-DRAFTS/shared-plans/session.json',
        '/uploads/mcp-drafts/shared-plans/session.json',
        '/uploads/%6dcp-drafts/shared-plans/session.json',
        '/uploads/mcp-drafts%2fshared-plans%2fsession.json',
        '/uploads/a/%2e%2e/mcp-drafts/shared-plans/session.json',
        '/uploads/images/%2e%2e/mcp-local-review/draft.json',
        '/uploads/mcp-local-review/draft.json',
        '/uploads/bogota-agreement-demo/demo.json',
        '/uploads/root-secret.json'
    ])('blocks %s', async url => {
        const result = await request(app).get(url);
        expect(result.status).toBe(404);
        expect(result.text).not.toContain('private-test-value');
        expect(result.text).not.toContain('review-secret');
        expect(result.text).not.toContain('demo-secret');
        expect(result.text).not.toContain('root-secret');
    });
    it('continues serving allowlisted public uploads', async () => {
        expect((await request(app).get('/uploads/models/public-model.glb')).status).toBe(200);
        expect((await request(app).get('/uploads/images/public-image.png')).status).toBe(200);
        expect((await request(app).get('/uploads/metadata/public-meta.json')).status).toBe(200);
    });
});
